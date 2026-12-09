/**
 * Database check of the limits that need the database to be proven:
 *
 * - the e-mail the platform's own sender sends on a company's behalf (src/lib/email/tenant-send.ts, used by
 *   the automations and the AI assistant): body escaped into HTML; invalid address refused; the company's
 *   suppression list and opted-out contacts skipped, case-insensitively and only for that company; the
 *   per-company hourly limit, also through an automation (src/lib/automation/engine.ts), without touching
 *   another company; the cap across all companies; a hit limit logged with the company id, never the address;
 * - the automations' send_whatsapp (src/lib/automation/engine.ts): an opted-out contact gets nothing, any other
 *   contact gets the message, through a fake Evolution on 127.0.0.1 (a loopback address the dev guard lets
 *   through, and that reaches no one);
 * - the sign-up brakes on the social sign-in (src/lib/signup-limits.ts through src/lib/oauth/session.ts):
 *   per IP and across the site, only when an account is created, never when signing in to an existing one;
 *   and the /login message for it (src/lib/oauth/shared.ts);
 * - the monthly quotas turn at 00:00 in Brasília, not at 21:00 (UTC midnight): a dispatch, a search, a lead and a
 *   platform e-mail 30 minutes before brasiliaMonthStart() don't count this month, 30 minutes after do (the usage
 *   panel and the e-mail quota); and every quota gate, including the ones that need Evolution, Meta or Resend to run,
 *   calls brasiliaMonthStart() and has no `new Date(y, m, 1)` start left. The script runs with TZ=UTC, like the
 *   production server: on a machine in Brasília, a `new Date(y, m, 1)` start would be Brasília's and pass unnoticed.
 *
 * The limiters run against a fake Upstash REST server on 127.0.0.1 started here (the same protocol as
 * scripts/check-ratelimit.ts), and RESEND_API_KEY is emptied before the app modules load, so nothing is
 * ever e-mailed: a send that passes every check ends as `not_configured`. WhatsApp goes to a fake Evolution
 * started here too (EVOLUTION_API_URL also points at it), so nothing reaches WhatsApp.
 *
 * Creates companies `LIMITS-DB-*-<stamp>` and users `limits-db-*-<stamp>@test.local`, and ALWAYS deletes what
 * it created, even when a check fails. A run that is killed leaves them behind: delete by hand the users
 * whose e-mail starts with `limits-db-` and the organizations whose slug starts with `limits-db-`.
 *
 * Run: npm run check:limits:db   (needs the local Postgres up and a valid .env)
 * Exits non-zero on the first failure.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { assertLocalDatabase } from "./lib/local-db";

// The server's clock (production runs in UTC): the monthly-quota case below would pass in Brasília by accident.
process.env.TZ = "UTC";

/** Every gate of a monthly quota. The database case reaches two of them; the rest need a provider to run. */
const QUOTA_FILES = [
  "src/lib/dispatch.ts",
  "src/lib/whatsapp-cloud/campaign.ts",
  "src/lib/queries/usage.ts",
  "src/app/actions/extractions.ts",
  "src/lib/queries/email-broadcasts.ts",
  "src/lib/email-broadcast/dispatch.ts",
];
/** A month start in the server's time zone, the way the quotas used to count. */
const LOCAL_MONTH_START = /getFullYear\(\)\s*,[^,;]*getMonth\(\)\s*,\s*1\s*\)/;

const connectionString = process.env.DATABASE_URL;
assertLocalDatabase("check:limits:db", connectionString);
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });

const stamp = Date.now();
const mail = (who: string) => `limits-db-${who}-${stamp}@test.local`;
const made = { orgs: [] as string[], users: [] as string[] };

// ---- Fake Upstash: the sliding-window script as a plain counter per key (`[remaining, limit]`, `[-1, limit]` when full).
const used = new Map<string, number>();
function runCommand(cmd: unknown[]): { result?: unknown; error?: string } {
  const name = String(cmd[0]).toLowerCase();
  if (name !== "evalsha" && name !== "eval") return { error: `ERR unsupported command ${name}` };
  const numKeys = Number(cmd[2]);
  const key = String(cmd[3]);
  const [tokens, , , incrementBy] = cmd.slice(3 + numKeys).map(Number);
  const count = used.get(key) ?? 0;
  if (incrementBy > 0 && count >= tokens) return { result: [-1, tokens] };
  used.set(key, count + incrementBy);
  return { result: [tokens - (count + incrementBy), tokens] };
}
const server = http.createServer((req, res) => {
  let raw = "";
  req.on("data", (chunk) => (raw += chunk));
  req.on("end", () => {
    const reply = (status: number, body: unknown) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    let body: unknown[];
    try {
      body = JSON.parse(raw) as unknown[];
    } catch {
      return reply(400, { error: "ERR bad request" });
    }
    if (Array.isArray(body[0])) return reply(200, (body as unknown[][]).map(runCommand));
    const out = runCommand(body);
    return reply(out.error ? 400 : 200, out);
  });
});

// ---- Fake Evolution: records every sendText (the number it was for).
const evoSent: string[] = [];
const evo = http.createServer((req, res) => {
  let raw = "";
  req.on("data", (chunk) => (raw += chunk));
  req.on("end", () => {
    if (req.url?.includes("/message/sendText/")) {
      try {
        evoSent.push(String((JSON.parse(raw) as { number?: string }).number ?? ""));
      } catch {
        evoSent.push("?");
      }
    }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ key: { id: `fake-${evoSent.length}` }, status: "PENDING" }));
  });
});

const warnings: string[] = [];
let passed = 0;
async function check(name: string, fn: () => Promise<void> | void) {
  await fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

async function newOrg(tag: string) {
  const org = await prisma.organization.create({ data: { name: `LIMITS-DB-${tag}-${stamp}`, slug: `limits-db-${tag}-${stamp}` } });
  made.orgs.push(org.id);
  return org.id;
}

async function main() {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise<void>((resolve) => evo.listen(0, "127.0.0.1", resolve));
  const evoUrl = `http://127.0.0.1:${(evo.address() as AddressInfo).port}`;
  // Before any app module loads env.ts: the fake Redis, and no e-mail key so nothing can be sent.
  process.env.UPSTASH_REDIS_REST_URL = `http://127.0.0.1:${port}`;
  process.env.UPSTASH_REDIS_REST_TOKEN = "check-limits-db-dummy-token";
  process.env.RESEND_API_KEY = "";
  // And the Evolution: the platform's too, though the connection below carries its own (local) address.
  process.env.EVOLUTION_API_URL = evoUrl;
  process.env.EVOLUTION_API_KEY = "check-limits-db-dummy-key";

  const { sendTenantEmail, textToHtml } = await import("../src/lib/email/tenant-send");
  const { runActionsForOpportunity } = await import("../src/lib/automation/engine");
  const { resolveOAuthSession } = await import("../src/lib/oauth/session");
  const { parseOAuthError } = await import("../src/lib/oauth/shared");
  const { LIMITS } = await import("../src/config/limits");
  const { encryptCredentials } = await import("../src/lib/integrations/crypto");
  const { getUsageSummary } = await import("../src/lib/queries/usage");
  const { countEmailsSentThisMonth } = await import("../src/lib/queries/email-broadcasts");
  const { brasiliaMonthStart } = await import("../src/lib/obras/dates");

  const originalWarn = console.warn;
  console.warn = (...args: unknown[]) => void warnings.push(args.map(String).join(" "));
  const msg = { subject: "Assunto\r\nBcc: alguem@example.com", text: "Olá" };
  const send = (org: string, to = "delivered@resend.dev") => sendTenantEmail(org, { ...msg, to });

  try {
    // ---------------------------------------------------------------- platform e-mail on a company's behalf
    await check("the body is escaped into HTML, one paragraph per line", () => {
      assert.equal(textToHtml('<b>Oi</b> & "x"\n\nlinha 2'), "<p>&lt;b&gt;Oi&lt;/b&gt; &amp; &quot;x&quot;</p><p>linha 2</p>");
    });

    const orgA = await newOrg("a");
    const orgB = await newOrg("b");
    await prisma.emailSuppression.create({ data: { organizationId: orgA, email: "suprimido@example.com", reason: "BOUNCED" } });
    await prisma.contact.create({ data: { organizationId: orgA, name: "Saiu", email: "Saiu@Example.com", optedOut: true } });

    await check("an invalid address is refused", async () => {
      const r = await send(orgA, "nao-e-email");
      assert.ok(!r.ok && r.error === "invalid");
    });
    await check("the company's suppression list and its opted-out contacts are skipped, in any case", async () => {
      const s = await send(orgA, "SUPRIMIDO@example.com");
      assert.ok(!s.ok && s.error === "suppressed");
      const o = await send(orgA, "saiu@example.com");
      assert.ok(!o.ok && o.error === "suppressed");
    });
    await check("another company's suppression list doesn't apply", async () => {
      const r = await send(orgB, "suprimido@example.com");
      assert.ok(!r.ok && r.error === "not_configured", "it reached the sender");
    });

    await check(`a company sends up to ${LIMITS.tenantEmailPerHour} an hour, then it is stopped (and logged without the address)`, async () => {
      for (let i = 0; i < LIMITS.tenantEmailPerHour; i++) {
        const r = await send(orgA);
        assert.ok(!r.ok && r.error === "not_configured", `send ${i + 1} reached the sender`);
      }
      const over = await send(orgA);
      assert.ok(!over.ok && over.error === "rate_limited");
      const log = warnings.filter((w) => w.startsWith("[tenant-email] limit:"));
      assert.ok(log.some((w) => w.includes("tenant-email:hour") && w.includes(orgA)), "the limit is logged with the company id");
      assert.ok(log.every((w) => !w.includes("@")), "never the address");
    });
    await check("another company is not affected", async () => {
      const r = await send(orgB);
      assert.ok(!r.ok && r.error === "not_configured");
    });

    await check("an automation's send_email counts and is stopped the same way", async () => {
      const owner = await prisma.user.create({ data: { name: "Dono", email: mail("owner") } });
      made.users.push(owner.id);
      const orgC = await newOrg("c");
      await prisma.membership.create({ data: { organizationId: orgC, userId: owner.id, role: "OWNER" } });
      const pipe = await prisma.pipeline.create({ data: { organizationId: orgC, name: "Funil" } });
      const stage = await prisma.stage.create({ data: { organizationId: orgC, pipelineId: pipe.id, name: "Novo" } });
      const contact = await prisma.contact.create({ data: { organizationId: orgC, name: "<img src=x onerror=alert(1)>", email: "delivered@resend.dev" } });
      const opp = await prisma.opportunity.create({
        data: { organizationId: orgC, pipelineId: pipe.id, stageId: stage.id, title: "Negócio", contactId: contact.id, value: 10, createdById: owner.id },
      });
      const action = [{ type: "send_email" as const, subject: "Oi {nome}", body: "Olá {nome}" }];
      for (let i = 0; i < LIMITS.tenantEmailPerHour; i++) await runActionsForOpportunity(orgC, opp.id, action, "check", "rule");
      assert.ok(!warnings.some((w) => w.includes("send_email skipped: rate_limited")), "within the limit nothing is stopped");
      await runActionsForOpportunity(orgC, opp.id, action, "check", "rule");
      assert.ok(warnings.some((w) => w.includes("send_email skipped: rate_limited")), "over it the automation skips");
    });

    await check(`all companies together send up to ${LIMITS.tenantEmailAllPerHour} an hour, then any company is stopped`, async () => {
      // A, B and C above already used part of the cap: fill the rest from fresh companies, each within its own limit.
      let sentSoFar = LIMITS.tenantEmailPerHour * 2 + 2; // A: 50, C: 50, B: 2
      while (sentSoFar < LIMITS.tenantEmailAllPerHour) {
        const org = await newOrg(`fill-${sentSoFar}`);
        const n = Math.min(LIMITS.tenantEmailPerHour, LIMITS.tenantEmailAllPerHour - sentSoFar);
        for (let i = 0; i < n; i++) {
          const r = await send(org);
          assert.ok(!r.ok && r.error === "not_configured", `send ${sentSoFar + i + 1} reached the sender`);
        }
        sentSoFar += n;
      }
      const fresh = await newOrg("over-cap");
      const over = await send(fresh);
      assert.ok(!over.ok && over.error === "rate_limited", "a company with its own allowance intact is stopped by the cap");
      assert.ok(warnings.some((w) => w.includes("tenant-email:all-hour") && w.includes(fresh)));
    });

    // ---------------------------------------------------------------- automations' WhatsApp and the opt-out
    await check("an automation's WhatsApp skips an opted-out contact and reaches any other", async () => {
      const owner = await prisma.user.create({ data: { name: "Dono WA", email: mail("owner-wa") } });
      made.users.push(owner.id);
      const org = await newOrg("wa");
      await prisma.membership.create({ data: { organizationId: org, userId: owner.id, role: "OWNER" } });
      await prisma.integrationConnection.create({
        data: {
          organizationId: org, ownerId: owner.id, provider: "EVOLUTION", label: "WA local", status: "ACTIVE",
          credentialsEnc: encryptCredentials({ baseUrl: evoUrl, apiKey: "local", instance: "check-limits-db" }),
        },
      });
      const tpl = await prisma.messageTemplate.create({ data: { organizationId: org, channel: "WHATSAPP_EVOLUTION", name: "Oi", body: "Olá {nome}" } });
      const pipe = await prisma.pipeline.create({ data: { organizationId: org, name: "Funil" } });
      const stage = await prisma.stage.create({ data: { organizationId: org, pipelineId: pipe.id, name: "Novo" } });
      const oppFor = async (name: string, phone: string, optedOut: boolean) => {
        const contact = await prisma.contact.create({ data: { organizationId: org, name, phone, optedOut } });
        return prisma.opportunity.create({
          data: { organizationId: org, pipelineId: pipe.id, stageId: stage.id, title: name, contactId: contact.id, ownerId: owner.id, createdById: owner.id },
        });
      };
      const out = await oppFor("Saiu", "5511900000001", true);
      const stays = await oppFor("Ficou", "5511900000002", false);
      const action = [{ type: "send_whatsapp" as const, templateId: tpl.id }];

      await runActionsForOpportunity(org, out.id, action, "check", "rule");
      assert.equal(evoSent.length, 0, "nothing sent to the opted-out contact");
      assert.ok(warnings.some((w) => w.includes("send_whatsapp skipped: opted_out") && !w.includes("5511")), "logged, without the number");

      await runActionsForOpportunity(org, stays.id, action, "check", "rule");
      assert.equal(evoSent.length, 1, "the other contact gets it");
      assert.ok(evoSent[0].includes("5511900000002"));
    });

    // ---------------------------------------------------------------- sign-up brakes on the social sign-in
    const profile = (i: number) => ({ sub: `limits-db-${stamp}-${i}`, email: mail(`oauth-${i}`), emailVerified: true, name: `OAuth ${i}` });
    const keep = (r: Awaited<ReturnType<typeof resolveOAuthSession>>) => {
      if (r.ok) {
        made.users.push(r.session.userId);
        made.orgs.push(r.session.organizationId);
      }
      return r;
    };
    const ip = "203.0.113.7";
    let created = 0;

    await check("10 new accounts from one IP are created, the 11th is refused", async () => {
      for (let i = 0; i < 10; i++) {
        assert.ok(keep(await resolveOAuthSession("google", profile(i), ip)).ok, `account ${i + 1}`);
        created++;
      }
      const r = await resolveOAuthSession("google", profile(10), ip);
      assert.ok(!r.ok && r.error === "signup_limited");
    });
    await check("signing in to an existing account doesn't count", async () => {
      assert.ok((await resolveOAuthSession("google", profile(0), ip)).ok);
    });
    await check("no IP (a script, local dev) means no per-IP limit", async () => {
      assert.ok(keep(await resolveOAuthSession("google", profile(11), null)).ok);
      created++;
    });
    await check("at most 30 new accounts an hour across the site, whatever the IP", async () => {
      for (let i = 12; created < 30; i++) {
        assert.ok(keep(await resolveOAuthSession("google", profile(i), `198.51.100.${i}`)).ok, `account ${created + 1}`);
        created++;
      }
      const r = await resolveOAuthSession("google", profile(99), "192.0.2.1");
      assert.ok(!r.ok && r.error === "signup_limited");
    });
    await check("/login shows the sign-up limit message, and the older errors still map", () => {
      assert.equal(parseOAuthError("signup_limited")?.key, "signup_limited");
      assert.equal(parseOAuthError("google_unverified")?.key, "oauth_unverified");
      assert.equal(parseOAuthError("microsoft")?.key, "oauth");
    });

    // ---------------------------------------------------------------- monthly quotas turn at midnight in Brasília
    await check("every monthly-quota gate counts from brasiliaMonthStart()", () => {
      for (const file of QUOTA_FILES) {
        const src = readFileSync(file, "utf8");
        assert.ok(src.includes("brasiliaMonthStart("), `${file} calls brasiliaMonthStart()`);
        assert.ok(!LOCAL_MONTH_START.test(src), `${file} still has a new Date(y, m, 1) month start`);
      }
    });
    await check("the monthly quotas turn at 00:00 in Brasília, not at 21:00 (UTC midnight)", async () => {
      const owner = await prisma.user.create({ data: { name: "Dono cota", email: mail("owner-quota") } });
      made.users.push(owner.id);
      const org = await newOrg("quota");
      await prisma.membership.create({ data: { organizationId: org, userId: owner.id, role: "OWNER" } });
      const start = brasiliaMonthStart();
      // 30 minutes before: last month in Brasília, but already this month in UTC. 30 minutes after: this month in both.
      const moments = [new Date(start.getTime() - 30 * 60_000), new Date(start.getTime() + 30 * 60_000)];
      const campaign = await prisma.campaign.create({ data: { organizationId: org, name: "Cota", channel: "EMAIL", createdById: owner.id } });
      const broadcast = await prisma.emailBroadcast.create({
        data: { organizationId: org, subject: "Cota", html: "<p>Cota</p>", createdById: owner.id },
      });
      for (const [i, at] of moments.entries()) {
        const contact = await prisma.contact.create({ data: { organizationId: org, name: `Cota ${i}` } });
        await prisma.campaignRecipient.create({
          data: { organizationId: org, campaignId: campaign.id, contactId: contact.id, status: "SENT", sentAt: at },
        });
        const job = await prisma.extractionJob.create({ data: { organizationId: org, createdById: owner.id, createdAt: at } });
        await prisma.extractedLead.create({ data: { organizationId: org, jobId: job.id, createdAt: at } });
        await prisma.emailBroadcastRecipient.create({
          data: { organizationId: org, broadcastId: broadcast.id, email: `cota-${i}@example.com`, batchNo: 0, sentAt: at },
        });
      }
      const usage = await getUsageSummary(org);
      assert.equal(usage.dispatch.used, 1, "campaign dispatches this month");
      assert.equal(usage.prospecting.used, 1, "prospecting leads this month");
      assert.equal(usage.searches.used, 1, "prospecting searches this month");
      assert.equal(await countEmailsSentThisMonth(org), 1, "platform e-mails this month");
    });

    console.log(`\n✅ Limits (database): ${passed} checks passed.`);
  } finally {
    console.warn = originalWarn;
    server.closeAllConnections();
    server.close();
    evo.closeAllConnections();
    evo.close();
  }
}

async function cleanup() {
  const users = await prisma.user.findMany({ where: { email: { startsWith: "limits-db-", endsWith: `-${stamp}@test.local` } }, select: { id: true } });
  const userIds = [...new Set([...made.users, ...users.map((u) => u.id)])];
  const orgIds = [
    ...new Set([
      ...made.orgs,
      ...(await prisma.membership.findMany({ where: { userId: { in: userIds } }, select: { organizationId: true } })).map((m) => m.organizationId),
    ]),
  ];
  const o = { organizationId: { in: orgIds } };
  await prisma.opportunity.deleteMany({ where: o });
  // Recipients and leads go with their campaign, e-mail and search (onDelete: Cascade).
  await prisma.campaign.deleteMany({ where: o });
  await prisma.emailBroadcast.deleteMany({ where: o });
  await prisma.extractionJob.deleteMany({ where: o });
  await prisma.messageTemplate.deleteMany({ where: o });
  await prisma.integrationConnection.deleteMany({ where: o });
  await prisma.stage.deleteMany({ where: o });
  await prisma.pipeline.deleteMany({ where: o });
  await prisma.contact.deleteMany({ where: o });
  await prisma.emailSuppression.deleteMany({ where: o });
  await prisma.membership.deleteMany({ where: o });
  await prisma.organization.deleteMany({ where: { id: { in: orgIds } } });
  // Accounts go with their user (onDelete: Cascade).
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
}

main()
  .catch((e) => {
    console.error(`\n❌ ${e instanceof Error ? e.message : e}`);
    process.exitCode = 1;
  })
  .finally(async () => {
    await cleanup();
    await prisma.$disconnect();
  });
