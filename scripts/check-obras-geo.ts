/**
 * Self-check of the obra geocoding (src/lib/obras/geocode.ts) against a fake BrasilAPI and a fake Nominatim on
 * 127.0.0.1: no real network, no database, no `.env` (dummy values only let env.ts load). The limiter is injected
 * here; its fail-closed behavior against a fake Upstash is in check:ratelimit. Run: npm run check:obras-geo
 */
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";

type Reply = { status: number; body: unknown; delayMs?: number };
const hits: { path: string; ua: string }[] = [];
let brasil: Reply = { status: 200, body: {} };
let nominatim: Reply = { status: 200, body: [] };

const server = http.createServer((req, res) => {
  const path = req.url ?? "";
  hits.push({ path, ua: String(req.headers["user-agent"] ?? "") });
  const r: Reply = path.startsWith("/api/cep/v2/")
    ? brasil
    : path.startsWith("/search")
      ? nominatim
      : { status: 404, body: {} };
  const send = () => {
    if (res.destroyed) return;
    res.writeHead(r.status, { "content-type": "application/json" });
    res.end(JSON.stringify(r.body));
  };
  if (r.delayMs) setTimeout(send, r.delayMs);
  else send();
});

let passed = 0;
async function check(name: string, fn: () => Promise<void>) {
  hits.length = 0;
  await fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

async function main() {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    await run(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  } finally {
    // Closed on any failure too, or the listening server keeps the process alive.
    server.closeAllConnections();
    server.close();
  }
  console.log(`\nOK: ${passed} checks passed`);
}

async function run(base: string) {
  process.env.DATABASE_URL ??= "postgresql://check:check@127.0.0.1:1/check";
  process.env.SESSION_SECRET ??= "check-obras-geo-session-secret-000000000";
  process.env.INTEGRATION_ENC_KEY ??= "0".repeat(64);
  process.env.CRON_SECRET ??= "check-obras-geo-cron-secret-0000000000000";
  delete process.env.UPSTASH_REDIS_REST_URL;
  delete process.env.UPSTASH_REDIS_REST_TOKEN;

  const { geocodeAddress } = await import("../src/lib/obras/geocode");
  const { GEO_USER_AGENT } = await import("../src/lib/obras/geo");
  type Limiter = { limit: (id: string) => Promise<{ success: boolean }> };
  const allow: Limiter = { limit: async () => ({ success: true }) };
  const deny: Limiter = { limit: async () => ({ success: false }) };
  const deps = (limiter: Limiter | null = allow, timeoutMs = 2000) => ({
    brasilApiBase: base,
    nominatimBase: base,
    limiter,
    timeoutMs,
  });
  const withCep = { zip: "01310-100", street: "Av. Paulista", number: "1000", city: "São Paulo", uf: "SP" };
  const noCep = { ...withCep, zip: null };
  const at = (lat: string, lon: string) => [{ lat, lon }];
  const brasilAt = (latitude: string, longitude: string): Reply => ({
    status: 200,
    body: { cep: "01310100", location: { type: "Point", coordinates: { latitude, longitude } } },
  });
  const paths = () => hits.map((h) => h.path.split("?")[0]);

  await check("the CEP's coordinates from the BrasilAPI win, and the Nominatim is not asked", async () => {
    brasil = brasilAt("-23.5613", "-46.6565");
    nominatim = { status: 200, body: at("-1", "-50") };
    assert.deepEqual(await geocodeAddress(withCep, deps()), { lat: -23.5613, lng: -46.6565 });
    assert.deepEqual(paths(), ["/api/cep/v2/01310100"]);
    assert.equal(hits[0].ua, GEO_USER_AGENT);
  });

  await check("BrasilAPI without coordinates, 404 or outside Brazil: the Nominatim answers", async () => {
    nominatim = { status: 200, body: at("-23.5614", "-46.6559") };
    const answers: Reply[] = [
      { status: 200, body: { cep: "01310100", location: { type: "Point", coordinates: {} } } },
      { status: 404, body: { message: "não encontrado" } },
      brasilAt("40.7", "-74.0"),
    ];
    for (const b of answers) {
      brasil = b;
      hits.length = 0;
      assert.deepEqual(await geocodeAddress(withCep, deps()), { lat: -23.5614, lng: -46.6559 });
      assert.deepEqual(paths(), ["/api/cep/v2/01310100", "/search"]);
    }
    const q = new URL(hits[1].path, base).searchParams;
    assert.equal(q.get("street"), "1000 Av. Paulista");
    assert.equal(q.get("state"), "São Paulo");
    assert.equal(hits[1].ua, GEO_USER_AGENT, "identifies the app, no user data");
  });

  await check("without a CEP, only the Nominatim", async () => {
    nominatim = { status: 200, body: at("-23.5614", "-46.6559") };
    assert.deepEqual(await geocodeAddress(noCep, deps()), { lat: -23.5614, lng: -46.6559 });
    assert.deepEqual(paths(), ["/search"]);
  });

  await check("limited, or Redis not configured: no Nominatim at all (fail-closed)", async () => {
    assert.equal(await geocodeAddress(noCep, deps(deny)), null);
    assert.equal(await geocodeAddress(noCep, deps(null)), null);
    // The app's own limiter: no Upstash here, so it is null and nothing goes out.
    assert.equal(await geocodeAddress(noCep, { brasilApiBase: base, nominatimBase: base }), null);
    assert.deepEqual(hits, []);
  });

  await check("Nominatim with nothing, an error or no answer in time: null, without throwing", async () => {
    nominatim = { status: 200, body: [] };
    assert.equal(await geocodeAddress(noCep, deps()), null);
    nominatim = { status: 500, body: { error: "x" } };
    assert.equal(await geocodeAddress(noCep, deps()), null);
    nominatim = { status: 200, body: at("-23.5", "-46.6"), delayMs: 1500 };
    const start = Date.now();
    assert.equal(await geocodeAddress(noCep, deps(allow, 300)), null);
    assert.ok(Date.now() - start < 1200, "gives up at the deadline");
  });

  await check("nothing to look up: no request", async () => {
    const nothing = { zip: null, street: "Rua Sem Cidade", number: null, city: null, uf: null };
    assert.equal(await geocodeAddress(nothing, deps()), null);
    assert.deepEqual(hits, []);
  });
}

main().catch((e) => {
  console.error("FAILED:", e instanceof Error ? e.message : e);
  process.exitCode = 1;
});
