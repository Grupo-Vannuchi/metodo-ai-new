/**
 * Database check of the proposal number (src/lib/crm/proposal-code.ts, on the shared src/lib/crm/yearly-number.ts):
 * what only the real Postgres proves. The creation here is the same pair the server actions run (createProposal and
 * createProposalFromTemplate in src/app/actions/proposals.ts, which need a session): a transaction that takes the number
 * with takeProposalNumber and then creates the proposal.
 *
 * Covers: the "PROP-0007/26" format; the company's highest of the year + 1, not a count; a number of last year does not
 * count; old proposals without a year (seqYear NULL) neither count nor collide in the unique index; another company
 * has its own sequence; the year is Brasília's at the turn of the year; 10 creations at once take 10 numbers in a row
 * (the company's lock); the unique index refuses a repeated number made by hand; and a static guard: both actions take
 * the number from takeProposalNumber, with no getFullYear() and no code assembled there.
 *
 * Runs with TZ=UTC, like the production server, so a `getFullYear()` in place of the Brasília year shows up here.
 *
 * Creates three companies (`PROP-CODE-A/B/C-<stamp>`) and ALWAYS deletes them, even when a check fails. A run that is
 * killed leaves them behind: delete by hand the organizations whose `slug` starts with `prop-code-` (their proposals
 * first).
 *
 * Run: npm run check:proposal-code:db   (local only: needs the local Postgres up, migrated, and a valid .env; not in CI)
 * Exits non-zero on the first failure.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { assertLocalDatabase, assertLocalRedis } from "./lib/local-db";
import { proposalCode, takeProposalNumber } from "@/lib/crm/proposal-code";
import { brasiliaYear } from "@/lib/obras/dates";

// The server runs in UTC (Node reads TZ again when it changes). Nothing above computes a date.
process.env.TZ = "UTC";

const connectionString = process.env.DATABASE_URL;
assertLocalDatabase("check:proposal-code:db", connectionString);
assertLocalRedis("check:proposal-code:db");
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });

const stamp = Date.now().toString(36);
const YEAR = brasiliaYear();
const org = { A: "", B: "", C: "" };

/** A proposal with a given number, as an earlier creation left it (or, with no year, as an old one). */
function seed(organizationId: string, seqNumber: number | null, seqYear: number | null, code?: string) {
  return prisma.proposal.create({
    data: {
      organizationId,
      title: `Semente ${seqNumber ?? code}`,
      seqYear,
      seqNumber,
      code: code ?? (seqNumber != null && seqYear != null ? proposalCode(seqNumber, seqYear) : null),
    },
    select: { id: true },
  });
}

/** One creation as the server actions do it; its code. */
async function create(organizationId: string): Promise<string> {
  const p = await prisma.$transaction(async (tx) => {
    const { seqYear, seqNumber, code } = await takeProposalNumber(tx, organizationId);
    return tx.proposal.create({
      data: { organizationId, title: "Proposta", code, seqYear, seqNumber },
      select: { code: true },
    });
  });
  assert.ok(p.code, "no code");
  return p.code;
}

/** The next number of a company, taken as the app takes it (nothing is created). */
function next(organizationId: string, now?: Date) {
  return prisma.$transaction((tx) => takeProposalNumber(tx, organizationId, now));
}

const numberOf = (code: string) => Number(code.slice("PROP-".length).split("/")[0]);
const inARow = (from: number, n: number) => Array.from({ length: n }, (_, i) => from + i);

const cases: { name: string; fn: () => Promise<void> | void }[] = [];
const check = (name: string, fn: () => Promise<void> | void) => cases.push({ name, fn });

check("the code is PROP-NNNN/AA", () => {
  assert.equal(proposalCode(7, 2026), "PROP-0007/26");
  assert.equal(proposalCode(12345, 2027), "PROP-12345/27");
});

check("it goes on from the company's highest of the year, not from a count", async () => {
  await seed(org.A, 7, YEAR);
  await seed(org.A, 12, YEAR);
  assert.equal(await create(org.A), proposalCode(13, YEAR));
});

check("a number of last year does not count", async () => {
  await seed(org.A, 50, YEAR - 1);
  assert.deepEqual(await next(org.A), { seqYear: YEAR, seqNumber: 14, code: proposalCode(14, YEAR) });
});

check("old proposals without a year neither count nor collide", async () => {
  // Two rows with seqYear NULL live together in the unique index (NULL never equals NULL).
  await seed(org.A, null, null, `PROP-${YEAR}-001`);
  await seed(org.A, null, null, `PROP-${YEAR}-002`);
  assert.equal((await next(org.A)).seqNumber, 14);
});

check("another company has its own sequence", async () => {
  assert.equal(await create(org.B), proposalCode(1, YEAR));
});

check("the year is Brasília's at the turn of the year", async () => {
  await seed(org.C, 10, 2026);
  // 23:30 in Brasília on 31/12/2026: 02:30 of 2027 in UTC.
  assert.deepEqual(await next(org.C, new Date("2027-01-01T02:30:00Z")), { seqYear: 2026, seqNumber: 11, code: "PROP-0011/26" });
  assert.deepEqual(await next(org.C, new Date("2027-01-01T03:00:00Z")), { seqYear: 2027, seqNumber: 1, code: "PROP-0001/27" });
});

check("10 creations at once take 10 numbers in a row", async () => {
  const codes = await Promise.all(Array.from({ length: 10 }, () => create(org.A)));
  assert.equal(new Set(codes).size, 10, `repeated numbers: ${codes.join(", ")}`);
  assert.deepEqual(codes.map(numberOf).sort((a, b) => a - b), inARow(14, 10));
});

check("the unique index refuses a repeated number made by hand", async () => {
  await assert.rejects(seed(org.A, 13, YEAR), (e: unknown) => (e as { code?: string }).code === "P2002");
});

check("both actions take the number from takeProposalNumber (static guard)", () => {
  const src = readFileSync("src/app/actions/proposals.ts", "utf8");
  assert.equal(src.split("takeProposalNumber(tx, org)").length - 1, 2, "both creations call takeProposalNumber");
  assert.ok(!src.includes("getFullYear("), "no getFullYear() left in the actions");
  assert.ok(!src.includes("`PROP-"), "no code assembled in the actions");
});

async function main() {
  try {
    for (const k of ["A", "B", "C"] as const) {
      org[k] = (await prisma.organization.create({ data: { name: `PROP-CODE-${k}-${stamp}`, slug: `prop-code-${k.toLowerCase()}-${stamp}` } })).id;
    }
    for (const c of cases) {
      await c.fn();
      console.log(`  ✓ ${c.name}`);
    }
    console.log(`\n✅ Proposal number (database): ${cases.length} checks passed.`);
  } finally {
    const ids = Object.values(org).filter(Boolean);
    if (ids.length) {
      await prisma.proposal.deleteMany({ where: { organizationId: { in: ids } } });
      await prisma.organization.deleteMany({ where: { id: { in: ids } } });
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
