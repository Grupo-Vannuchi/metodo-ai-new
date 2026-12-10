/**
 * Database check of the order of a funnel's stages (src/lib/crm/stages.ts): what only the real Postgres proves.
 *
 * The bug (08/12/2026): a stage was created with `order = count of the funnel's stages`, so after a stage in the middle
 * was deleted the next one took an order that already existed. With two stages on the same order the arrows broke
 * (`order lt/gt` skipped the twin or swapped with the wrong one, or said "already at the edge"), and the list could swap
 * the twins between two reads.
 *
 * Covers: a stage created after one in the middle was deleted takes the highest + 1; moving in a funnel with repeated
 * orders finds the neighbor shown on screen, swaps and leaves 0..n-1 (what fixes the funnels already broken in
 * production, with no migration); the twins are shown by creation, whatever order the rows are stored in; at the edge
 * nothing moves; a funnel created after one was deleted takes the highest + 1; and a stage or funnel of another company
 * is never touched.
 *
 * Creates two companies (`STAGES-DB-A/B-<stamp>`) and ALWAYS deletes them with all they hold, even when a check fails.
 * A run that is killed leaves them behind: delete by hand the organizations whose `slug` starts with `stages-db-` (their
 * stages and funnels first).
 *
 * Run: npm run check:stages:db   (local only: needs the local Postgres up and a valid .env; not in CI)
 * Exits non-zero on the first failure.
 */
import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { assertLocalDatabase, assertLocalRedis } from "./lib/local-db";
import { createStageInFunnel, moveStageInFunnel, nextPipelineOrder } from "@/lib/crm/stages";

const connectionString = process.env.DATABASE_URL;
assertLocalDatabase("check:stages:db", connectionString);
assertLocalRedis("check:stages:db");
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });

const stamp = Date.now().toString(36);
const ctx = { orgA: "", orgB: "" };
const T0 = new Date("2026-01-01T12:00:00Z");

async function makeFunnel(org: string, name: string, order = 0): Promise<string> {
  return (await prisma.pipeline.create({ data: { organizationId: org, name, order } })).id;
}

/** A stage as an earlier creation left it: with its order and creation time given. */
async function seedStage(org: string, pipelineId: string, name: string, order: number, minute: number): Promise<string> {
  const createdAt = new Date(T0.getTime() + minute * 60_000);
  return (await prisma.stage.create({ data: { organizationId: org, pipelineId, name, order, createdAt } })).id;
}

/** The funnel as the screen shows it: name and order, in the order of the screen (order, then creation). */
async function shown(pipelineId: string): Promise<string[]> {
  const rows = await prisma.stage.findMany({
    where: { pipelineId },
    orderBy: [{ order: "asc" }, { createdAt: "asc" }, { id: "asc" }],
    select: { name: true, order: true },
  });
  return rows.map((s) => `${s.name}:${s.order}`);
}

const cases: { name: string; fn: () => Promise<void> }[] = [];
const check = (name: string, fn: () => Promise<void>) => cases.push({ name, fn });

check("a stage created after one in the middle was deleted takes the highest + 1", async () => {
  const p = await makeFunnel(ctx.orgA, "Funil 1");
  const names = ["Novo", "Qualificado", "Proposta", "Negociação", "Ganho"];
  const ids = [];
  for (const [i, n] of names.entries()) ids.push(await seedStage(ctx.orgA, p, n, i, i));
  await prisma.stage.deleteMany({ where: { id: ids[2] } });
  const id = await createStageInFunnel(ctx.orgA, p, { name: "Fechada", probability: 0 });
  assert.ok(id);
  assert.deepEqual(await shown(p), ["Novo:0", "Qualificado:1", "Negociação:3", "Ganho:4", "Fechada:5"]);
});

check("moving in a funnel with repeated orders swaps with the neighbor on screen and leaves 0..n-1", async () => {
  const p = await makeFunnel(ctx.orgA, "Funil 2");
  // What the old createStage left: "Fechada" took the order 3 of "Negociação". It is STORED first but was created
  // later, so the screen shows it after "Negociação" only if the read breaks the tie by creation.
  await seedStage(ctx.orgA, p, "Fechada", 3, 10);
  await seedStage(ctx.orgA, p, "Novo", 0, 0);
  await seedStage(ctx.orgA, p, "Qualificado", 1, 1);
  await seedStage(ctx.orgA, p, "Proposta", 2, 2);
  const negociacao = await seedStage(ctx.orgA, p, "Negociação", 3, 3);
  // Down from "Negociação": the old `order gt 3` found nothing ("already at the edge").
  assert.equal(await moveStageInFunnel(ctx.orgA, negociacao, "down"), "moved");
  assert.deepEqual(await shown(p), ["Novo:0", "Qualificado:1", "Proposta:2", "Fechada:3", "Negociação:4"]);
});

check("up from a twin swaps with the one right above it, not two above", async () => {
  const p = await makeFunnel(ctx.orgA, "Funil 3");
  await seedStage(ctx.orgA, p, "Novo", 0, 0);
  await seedStage(ctx.orgA, p, "Proposta", 1, 1);
  await seedStage(ctx.orgA, p, "Ganho", 2, 2);
  const fechada = await seedStage(ctx.orgA, p, "Fechada", 2, 3);
  // The old `order lt 2` swapped "Fechada" with "Proposta" and left "Ganho" and "Proposta" on the same order.
  assert.equal(await moveStageInFunnel(ctx.orgA, fechada, "up"), "moved");
  assert.deepEqual(await shown(p), ["Novo:0", "Proposta:1", "Fechada:2", "Ganho:3"]);
});

check("at the edge nothing moves", async () => {
  const p = await makeFunnel(ctx.orgA, "Funil 4");
  const first = await seedStage(ctx.orgA, p, "Novo", 0, 0);
  const last = await seedStage(ctx.orgA, p, "Ganho", 1, 1);
  assert.equal(await moveStageInFunnel(ctx.orgA, first, "up"), "edge");
  assert.equal(await moveStageInFunnel(ctx.orgA, last, "down"), "edge");
  assert.deepEqual(await shown(p), ["Novo:0", "Ganho:1"]);
});

check("a funnel created after one was deleted takes the highest + 1", async () => {
  // orgB holds only funnels of this case: 0, 1 and 2, then the 1 is deleted (the count would give 2 again).
  await makeFunnel(ctx.orgB, "F0", 0);
  const middle = await makeFunnel(ctx.orgB, "F1", 1);
  await makeFunnel(ctx.orgB, "F2", 2);
  await prisma.pipeline.deleteMany({ where: { id: middle } });
  assert.equal(await nextPipelineOrder(ctx.orgB), 3);
});

check("a stage or funnel of another company is never touched", async () => {
  const p = await makeFunnel(ctx.orgA, "Funil 5");
  await seedStage(ctx.orgA, p, "Novo", 0, 0);
  const ganho = await seedStage(ctx.orgA, p, "Ganho", 1, 1);
  assert.equal(await moveStageInFunnel(ctx.orgB, ganho, "up"), "not_found");
  assert.equal(await createStageInFunnel(ctx.orgB, p, { name: "Intrusa", probability: 0 }), null);
  assert.deepEqual(await shown(p), ["Novo:0", "Ganho:1"]);
});

async function main() {
  try {
    const a = await prisma.organization.create({ data: { name: `STAGES-DB-A-${stamp}`, slug: `stages-db-a-${stamp}` } });
    const b = await prisma.organization.create({ data: { name: `STAGES-DB-B-${stamp}`, slug: `stages-db-b-${stamp}` } });
    ctx.orgA = a.id;
    ctx.orgB = b.id;

    for (const c of cases) {
      await c.fn();
      console.log(`  ✓ ${c.name}`);
    }
    console.log(`\n✅ Stage order (database): ${cases.length} checks passed.`);
  } finally {
    const orgs = [ctx.orgA, ctx.orgB].filter(Boolean);
    if (orgs.length) {
      const where = { organizationId: { in: orgs } };
      await prisma.stage.deleteMany({ where });
      await prisma.pipeline.deleteMany({ where });
      await prisma.organization.deleteMany({ where: { id: { in: orgs } } });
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
