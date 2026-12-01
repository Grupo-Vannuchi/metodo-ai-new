/**
 * Self-check for `safeFetch` (src/lib/net/safe-fetch.ts), the fetch for addresses someone typed. Runs small
 * HTTP servers on 127.0.0.1 and talks to them; no database, no internet and no `.env` (the required
 * variables get dummy values, only to let env.ts load).
 *
 * Covers: loopback is refused when not allowed (by IP, IPv4-mapped IPv6 and by the name "localhost") and
 * allowed when it is; private, link-local (cloud metadata) and NAT64 addresses are refused even with
 * loopback allowed, without connecting; only http/https; a redirect is followed and checked again (a hop to
 * a private address is refused, `allowHost` runs on every hop, a 303 turns a POST into a GET, credentials
 * don't follow to another host, too many redirects stop, maxRedirects 0 returns the 3xx); a name that
 * doesn't exist (a `.invalid` host, NXDOMAIN without internet); the deadline, for the whole call or, when
 * streaming, only for the headers; the body cap, also after gzip; `res.url` is where it ended up.
 *
 * Run: npm run check:safe-fetch
 */
import assert from "node:assert/strict";
import http from "node:http";
import zlib from "node:zlib";
import type { AddressInfo } from "node:net";

process.env.DATABASE_URL ??= "postgresql://check:check@127.0.0.1:1/check";
process.env.SESSION_SECRET ??= "check-safe-fetch-session-secret-00000000";
process.env.INTEGRATION_ENC_KEY ??= "0".repeat(64);
process.env.CRON_SECRET ??= "check-safe-fetch-cron-secret-0000000000";

type Seen = { method: string; url: string; headers: http.IncomingHttpHeaders; body: string };
const seen: Seen[] = [];
let base = "";
const server = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    seen.push({ method: req.method ?? "", url: req.url ?? "", headers: req.headers, body });
    const u = new URL(req.url ?? "/", base);
    switch (u.pathname) {
      case "/ok":
        return void res.end("hello");
      case "/redirect-private":
        res.writeHead(302, { location: "http://10.255.255.1/secret" });
        return void res.end();
      case "/redirect-ok":
        res.writeHead(302, { location: "/ok" });
        return void res.end();
      case "/see-other":
        res.writeHead(303, { location: "/ok" });
        return void res.end();
      case "/redirect-host":
        // Same server, another host name: credentials must not follow.
        res.writeHead(307, { location: base.replace("127.0.0.1", "localhost") + "/ok" });
        return void res.end();
      case "/loop":
        res.writeHead(302, { location: "/loop" });
        return void res.end();
      case "/slow":
        return void setTimeout(() => res.end("late"), 2_000);
      case "/drip": {
        // Headers at once, then one byte every 100 ms: 8 bytes in ~800 ms.
        res.writeHead(200, { "content-type": "text/plain" });
        let n = 0;
        const t = setInterval(() => {
          if (n++ >= 8) {
            clearInterval(t);
            return void res.end();
          }
          res.write(".");
        }, 100);
        res.on("close", () => clearInterval(t));
        return;
      }
      case "/big":
        return void res.end(Buffer.alloc(64 * 1024, 120));
      case "/gzip-bomb":
        res.writeHead(200, { "content-encoding": "gzip" });
        return void res.end(zlib.gzipSync(Buffer.alloc(5 * 1024 * 1024, 0)));
      case "/gzip-text":
        res.writeHead(200, { "content-encoding": "gzip", "content-type": "text/plain" });
        return void res.end(zlib.gzipSync("compressed hello"));
      default:
        res.writeHead(404);
        return void res.end();
    }
  });
});

let passed = 0;
async function check(name: string, fn: () => Promise<void>) {
  await fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

async function main() {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const { safeFetch, SafeFetchError, isAllowedAddress } = await import("../src/lib/net/safe-fetch");
  const local = { allowLoopback: true };
  const refused = async (p: Promise<unknown>, code: string) => {
    await assert.rejects(p, (e: unknown) => e instanceof SafeFetchError && e.code === code, `expected ${code}`);
  };

  try {
    await check("which addresses may be dialed: public yes; private, link-local, NAT64 and loopback no", async () => {
      assert.equal(isAllowedAddress("8.8.8.8", false), true);
      for (const ip of ["10.0.0.5", "172.16.1.1", "192.168.0.1", "169.254.169.254", "100.64.0.1", "64:ff9b::a00:1", "fd00::1", "127.0.0.1", "::1", "::ffff:127.0.0.1"]) {
        assert.equal(isAllowedAddress(ip, false), false, ip);
      }
      assert.equal(isAllowedAddress("127.0.0.1", true), true, "loopback when allowed");
      assert.equal(isAllowedAddress("::ffff:127.0.0.1", true), true);
      assert.equal(isAllowedAddress("10.0.0.5", true), false, "other private ranges stay refused");
    });

    await check("loopback is refused when not allowed: by IP, mapped IPv6 and the name localhost, without connecting", async () => {
      const before = seen.length;
      const port = new URL(base).port;
      await refused(safeFetch(`${base}/ok`, { allowLoopback: false }), "blocked_host");
      await refused(safeFetch(`http://[::ffff:127.0.0.1]:${port}/ok`, { allowLoopback: false }), "blocked_host");
      await refused(safeFetch(`http://localhost:${port}/ok`, { allowLoopback: false }), "blocked_host");
      assert.equal(seen.length, before, "the server never saw them");
    });

    await check("private and metadata addresses are refused even with loopback allowed", async () => {
      await refused(safeFetch("http://169.254.169.254/latest/meta-data/", local), "blocked_host");
      await refused(safeFetch("http://10.0.0.5:8080/x?.instagram.com", local), "blocked_host");
    });

    await check("only http and https", async () => {
      await refused(safeFetch("file:///etc/passwd", local), "bad_url");
      await refused(safeFetch("ftp://example.com/x", local), "bad_url");
      await refused(safeFetch("not a url", local), "bad_url");
    });

    await check("an allowed request works, and res.url is where it ended up", async () => {
      const r = await safeFetch(`${base}/redirect-ok`, local);
      assert.equal(r.status, 200);
      assert.equal(await r.text(), "hello");
      assert.equal(new URL(r.url).pathname, "/ok");
    });

    await check("a redirect to a private address is refused at that hop", async () => {
      await refused(safeFetch(`${base}/redirect-private`, local), "blocked_host");
    });

    await check("allowHost runs on every hop", async () => {
      await refused(safeFetch(`${base}/redirect-host`, { ...local, allowHost: (h) => h === "127.0.0.1" }), "host_not_allowed");
    });

    await check("a 303 turns a POST into a GET without the body", async () => {
      const r = await safeFetch(`${base}/see-other`, { ...local, method: "POST", body: '{"a":1}', headers: { "Content-Type": "application/json" } });
      assert.equal(r.status, 200);
      const last = seen[seen.length - 1];
      assert.equal(last.method, "GET");
      assert.equal(last.body, "");
    });

    await check("credentials don't follow a redirect to another host", async () => {
      await safeFetch(`${base}/redirect-host`, { ...local, headers: { apikey: "segredo", Authorization: "Bearer x" } });
      const last = seen[seen.length - 1];
      assert.equal(last.headers.host?.startsWith("localhost"), true);
      assert.equal(last.headers.apikey, undefined);
      assert.equal(last.headers.authorization, undefined);
    });

    await check("too many redirects stop; maxRedirects 0 returns the 3xx as it is", async () => {
      await refused(safeFetch(`${base}/loop`, { ...local, maxRedirects: 3 }), "too_many_redirects");
      const r = await safeFetch(`${base}/redirect-private`, { ...local, maxRedirects: 0 });
      assert.equal(r.status, 302, "not followed, so never refused");
    });

    await check("a name that doesn't exist is host_not_found (nothing to call)", async () => {
      await refused(safeFetch("http://nao-existe.invalid/x", local), "host_not_found");
    });

    await check("the deadline covers the whole call: slow headers, and a body that drips", async () => {
      await refused(safeFetch(`${base}/slow`, { ...local, timeoutMs: 300 }), "timeout");
      const drip = await safeFetch(`${base}/drip`, { ...local, timeoutMs: 300 });
      assert.equal(drip.status, 200, "the headers came in time");
      await assert.rejects(drip.text(), (e: unknown) => e instanceof SafeFetchError && e.code === "timeout", "the body didn't");
    });

    await check("a stream only bounds the headers: the dripping body completes", async () => {
      const drip = await safeFetch(`${base}/drip`, { ...local, timeoutMs: 300, streaming: true });
      assert.equal(await drip.text(), "........");
    });

    await check("the body is capped, also after decompression", async () => {
      const big = await safeFetch(`${base}/big`, { ...local, maxBytes: 1024 });
      await assert.rejects(big.arrayBuffer());
      const bomb = await safeFetch(`${base}/gzip-bomb`, { ...local, maxBytes: 1024 * 1024 });
      await assert.rejects(bomb.arrayBuffer());
      const ok = await safeFetch(`${base}/gzip-text`, local);
      assert.equal(await ok.text(), "compressed hello");
      assert.equal(ok.headers.get("content-encoding"), null, "the decoded body has no encoding header");
    });

    console.log(`\nOK: ${passed} checks passed`);
  } finally {
    server.closeAllConnections();
    server.close();
  }
}

main().catch((e) => {
  console.error("FAILED:", e instanceof Error ? e.message : e);
  process.exitCode = 1;
});
