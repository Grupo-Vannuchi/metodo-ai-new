/**
 * Database check of the opportunity number per funnel (src/lib/crm/opportunity-code.ts): what only the real Postgres
 * proves. Runs two of the three real callers (`insertBotOpportunity` of the WhatsApp agent and `sendContactsToFunnel`,
 * the batch); `createOpportunity` is a server action that needs a session, and calls the same helper the same way.
 *
 * Covers: each funnel goes on from its own highest (not the company's); a new funnel starts at 1; a number of last year
 * does not count; the year is Brasília's at the turn of the year; 10 creations at once in one funnel take 10 different
 * numbers in a row (the funnel's lock); a batch of 3 takes 3 numbers in a row while a single creation runs at the same
 * time; and an opportunity moved to another funnel keeps its code, which the destination then counts.
 *
 * Runs with TZ=UTC, like the production server, so a `getFullYear()` in place of the Brasília year shows up here too.
 *
 * Creates one company (`OPP-CODE-<stamp>`) and ALWAYS deletes it with all it holds, even when a check fails. A run that
 * is killed leaves it behind: delete by hand the organization whose `slug` starts with `opp-code-` (its opportunities,
 * contacts, stages and funnels first).
 *
 * Run: npm run check:opp-code:db   (local only: needs the local Postgres up and a valid .env; not in CI)
 * Exits non-zero on the first failure.
 */
import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { assertLocalDatabase, assertLocalRedis } from "./lib/local-db";
import { opportunityCode, takeOpportunityNumbers } from "@/lib/crm/opportunity-code";
import { sendContactsToFunnel } from "@/lib/crm/contacts-to-funnel";
import { insertBotOpportunity } from "@/lib/whatsapp-agent/tools";
import { brasiliaYear } from "@/lib/obras/dates";

// The server runs in UTC (Node reads TZ again when it changes).
process.env.TZ = "UTC";

const connectionString = process.env.DATABASE_URL;
assertLocalDatabase("check:opp-code:db", connectionString);
assertLocalRedis("check:opp-code:db");
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });

const stamp = Date.now().toString(36);
const YEAR = brasiliaYear();
/** ownerId and createdById are plain strings: no user is needed. */
const USER = `opp-code-user-${stamp}`;

type Funnel = { pipelineId: string; stageId: string };
const ctx = { org: "", contactSeq: 0 };

async function makeFunnel(name: string, isDefault = false): Promise<Funnel> {
  const p = await prisma.pipeline.create({ data: { organizationId: ctx.org, name, isDefault } });
  const s = await prisma.stage.create({ data: { organizationId: ctx.org, pipelineId: p.id, name: "Etapa" } });
  return { pipelineId: p.id, stageId: s.id };
}

async function makeContact(): Promise<string> {
  ctx.contactSeq += 1;
  return (await prisma.contact.create({ data: { organizationId: ctx.org, name: `Contato ${ctx.contactSeq}` } })).id;
}

/** An opportunity with a given number, as an earlier creation left it. */
async function seed(f: Funnel, seqNumber: number, seqYear = YEAR): Promise<string> {
  const o = await prisma.opportunity.create({
    data: {
      organizationId: ctx.org,
      pipelineId: f.pipelineId,
      stageId: f.stageId,
      title: `Semente ${seqNumber}`,
      seqYear,
      seqNumber,
      code: opportunityCode(seqNumber, seqYear),
    },
    select: { id: true },
  });
  return o.id;
}

/** The next number of a funnel, taken as the app takes it (nothing is created). */
function next(f: Funnel, now?: Date) {
  return prisma.$transaction((tx) => takeOpportunityNumbers(tx, ctx.org, f.pipelineId, now));
}

/** One creation by the WhatsApp agent: always in the default funnel (A here). */
async function botCreate(contactId: string): Promise<string> {
  const o = await insertBotOpportunity(ctx.org, { title: "Pelo robô", value: 0, notes: null, contactId, ownerId: USER });
  assert.ok(o?.code, "the agent created no opportunity");
  return o.code;
}

/** "Enviar ao funil" of these contacts to the stage; the codes in the order the contacts were picked. */
async function sendToFunnel(f: Funnel, contactIds: string[]): Promise<string[]> {
  const r = await sendContactsToFunnel(ctx.org, USER, { contactIds, stageId: f.stageId });
  assert.deepEqual(r, { created: contactIds.length, skipped: 0 });
  const rows = await prisma.opportunity.findMany({
    where: { organizationId: ctx.org, contactId: { in: contactIds } },
    select: { contactId: true, code: true, pipelineId: true },
  });
  assert.ok(rows.every((o) => o.pipelineId === f.pipelineId));
  return contactIds.map((id) => rows.find((o) => o.contactId === id)?.code ?? "");
}

const numberOf = (code: string) => Number(code.split("/")[0]);
const inARow = (from: number, n: number) => Array.from({ length: n }, (_, i) => from + i);

const f = {} as Record<"A" | "B", Funnel>;

const cases: { name: string; fn: () => Promise<void> }[] = [];
const check = (name: string, fn: () => Promise<void>) => cases.push({ name, fn });

check("each funnel goes on from its own highest", async () => {
  await seed(f.A, 629);
  await seed(f.B, 635);
  assert.equal(await botCreate(await makeContact()), opportunityCode(630, YEAR));
  assert.deepEqual(await sendToFunnel(f.B, [await makeContact()]), [opportunityCode(636, YEAR)]);
});

check("a new funnel starts at 1", async () => {
  const c = await makeFunnel("Funil C");
  assert.deepEqual(await sendToFunnel(c, [await makeContact()]), [opportunityCode(1, YEAR)]);
});

check("a number of last year does not count", async () => {
  const d = await makeFunnel("Funil D");
  await seed(d, 900, YEAR - 1);
  assert.deepEqual(await next(d), { seqYear: YEAR, first: 1 });
});

check("the year is Brasília's at the turn of the year", async () => {
  const g = await makeFunnel("Funil G");
  await seed(g, 10, 2026);
  // 23:30 in Brasília on 31/12/2026: 02:30 of 2027 in UTC.
  assert.deepEqual(await next(g, new Date("2027-01-01T02:30:00Z")), { seqYear: 2026, first: 11 });
  assert.deepEqual(await next(g, new Date("2027-01-01T03:30:00Z")), { seqYear: 2027, first: 1 });
});

check("10 creations at once take 10 numbers in a row", async () => {
  const contact = await makeContact();
  const codes = await Promise.all(Array.from({ length: 10 }, () => botCreate(contact)));
  assert.equal(new Set(codes).size, 10, `repeated numbers: ${codes.join(", ")}`);
  assert.deepEqual(codes.map(numberOf).sort((a, b) => a - b), inARow(631, 10));
});

check("a batch of 3 and a single creation at the same time", async () => {
  const picked = [await makeContact(), await makeContact(), await makeContact()];
  const single = await makeContact();
  const [batch, alone] = await Promise.all([sendToFunnel(f.A, picked), botCreate(single)]);
  const nums = batch.map(numberOf);
  assert.equal(new Set(nums).size, 3, `the batch repeated a number: ${batch.join(", ")}`);
  assert.deepEqual(nums, inARow(nums[0], 3), `the batch is not in a row: ${batch.join(", ")}`);
  assert.ok(!batch.includes(alone), `the single creation took a number of the batch: ${alone}`);
  assert.deepEqual([...nums, numberOf(alone)].sort((a, b) => a - b), inARow(641, 4));
});

check("a moved opportunity keeps its code and the destination counts it", async () => {
  const from = await makeFunnel("Funil E");
  const to = await makeFunnel("Funil F");
  const moved = await seed(from, 635);
  await seed(to, 629);
  // What moveOpportunity writes (src/app/actions/opportunities.ts): only the stage, the funnel and the order.
  await prisma.opportunity.updateMany({ where: { id: moved, organizationId: ctx.org }, data: { stageId: to.stageId, pipelineId: to.pipelineId, order: 1 } });
  const after = await prisma.opportunity.findFirstOrThrow({ where: { id: moved }, select: { code: true, pipelineId: true } });
  assert.deepEqual(after, { code: opportunityCode(635, YEAR), pipelineId: to.pipelineId });
  assert.deepEqual(await next(to), { seqYear: YEAR, first: 636 });
});

async function main() {
  try {
    const org = await prisma.organization.create({ data: { name: `OPP-CODE-${stamp}`, slug: `opp-code-${stamp}` } });
    ctx.org = org.id;
    f.A = await makeFunnel("Funil A", true);
    f.B = await makeFunnel("Funil B");

    for (const c of cases) {
      await c.fn();
      console.log(`  ✓ ${c.name}`);
    }
    console.log(`\n✅ Opportunity number per funnel (database): ${cases.length} checks passed.`);
  } finally {
    if (ctx.org) {
      const where = { organizationId: ctx.org };
      await prisma.opportunity.deleteMany({ where });
      await prisma.contact.deleteMany({ where });
      await prisma.stage.deleteMany({ where });
      await prisma.pipeline.deleteMany({ where });
      await prisma.organization.deleteMany({ where: { id: ctx.org } });
    }
  }
}

main()
  .catch((e) => {
    console.error(`\n❌ ${e instanceof Error ? e.message : e}`);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
