/**
 * Database check of the SINAPI import (Orçamentos 7b-2): what only the real Postgres proves. The import in slices
 * (src/lib/sinapi/import.ts) and its raw writes (bulk-insert.ts), the deletion and the last choice (tables.ts), the upload
 * panel's state (src/lib/queries/sinapi.ts), the three locks (locks.ts) and the isolation between companies, over the
 * synthetic workbook (scripts/lib/sinapi-fixture.ts); and the budget (Orçamentos 7c-1): creation with the code, the
 * header, the client links and the company defaults (src/lib/budget/budgets.ts, src/lib/queries/budgets.ts); and its
 * nodes (Orçamentos 7c-2): the price book, the writes with the version, the recompute and the tree
 * (src/lib/budget/pricing.ts, nodes.ts, src/lib/queries/budget-tree.ts); and the proposal generated from an approved
 * version (Orçamentos 7d): src/lib/budget/proposal.ts, its lock (src/lib/proposals/save.ts), the AI's stages and the
 * "Orçamento" section (src/lib/queries/budget-proposal.ts), the document (src/lib/proposals/document.ts) and the
 * Painel's most quoted (src/lib/queries/dashboard-extra.ts); and the obra's planned value from an approved version
 * (Orçamentos 7e): src/lib/budget/obra.ts, the shared schedule write (src/lib/obras/schedule-replace.ts) and the reads
 * of src/lib/queries/budget-obra.ts.
 *
 * Creates two companies (`SINAPI-DB-A/B-<stamp>`; one case a third, `SINAPI-DB-C-<stamp>`) and ALWAYS deletes them with
 * all they hold, and their files in `.media-private/sinapi/<company>/`, even when a check fails. A run that is killed
 * leaves them behind: delete by hand the organizations whose `slug` starts with `sinapi-db-` (their contracts first;
 * their obras next, after the purchases, finance entries, purchase requests, RDOs and activities that point at them;
 * then their proposals,
 * budgets, sinapi_* rows, budget_settings and the CRM rows the budget cases create) and those folders.
 *
 * Run: npm run check:orcamentos:db   (local only: the local Postgres up, a valid .env, files on the local disk)
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import path from "node:path";
import { PrismaClient, type Prisma } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { assertLocalDatabase, assertLocalRedis, assertLocalStorage } from "./lib/local-db";
import {
  FIXTURE_COMPOSITIONS,
  FIXTURE_INPUTS,
  FIXTURE_RECIPES,
  RECIPE_ONLY_INPUT,
  buildSinapiFixture,
  compositionCost,
  inputPrice,
  type FixtureOptions,
} from "./lib/sinapi-fixture";
import { deleteMedia, putPrivate, readPrivateBytes } from "@/lib/storage/blob";
import { listSinapiTables, getSinapiUploadState } from "@/lib/queries/sinapi";
import { XLSX_MIME, decimalOf, type SinapiRegimeName, type SinapiUf } from "@/lib/sinapi/layout";
import { SinapiWriteMismatch } from "@/lib/sinapi/bulk-insert";
import {
  createImport,
  expireAbandonedImports,
  failImport,
  runSlice,
  type SliceDeps,
  type SliceOutcome,
} from "@/lib/sinapi/import";
import { removeSinapiTable, saveLastChoice } from "@/lib/sinapi/tables";
import { createBudget, getBudgetDefaults, saveBudgetDefaults, updateBudgetHeader } from "@/lib/budget/budgets";
import { getBudget, listBudgets } from "@/lib/queries/budgets";
import {
  budgetHeaderSchema,
  freeItemSchema,
  groupSchema,
  inputPriceSchema,
  newBudgetSchema,
  nodeEditSchema,
  serviceSchema,
} from "@/lib/budget/rules";
import { compositionCost as costOf, inputCost, toD, lineMoney, money, rollUp, summary } from "@/lib/budget/engine";
import { priceBookFor } from "@/lib/budget/pricing";
import { resetInputPrice, setInputPrice } from "@/lib/budget/input-prices";
import { tenantDb } from "@/lib/tenant-db";
import { approveVersion, changeTable, deleteBudget, deleteDraft, newVersion } from "@/lib/budget/versions";
import {
  BudgetWriteMismatch,
  addFreeItem,
  addGroup,
  addService,
  deleteNode,
  moveNode,
  updateNode,
  writeNodeCatalog,
  writeNodeMoney,
} from "@/lib/budget/nodes";
import { getBudgetTree } from "@/lib/queries/budget-tree";
import { searchSinapi } from "@/lib/queries/budget-search";
import { getBudgetInputs } from "@/lib/queries/budget-inputs";
import { generateProposal } from "@/lib/budget/proposal";
import { proposalAiStages, proposalBudgetInfo } from "@/lib/queries/budget-proposal";
import { saveProposal } from "@/lib/proposals/save";
import { getProposal } from "@/lib/queries/proposals";
import { updateProposalSchema } from "@/lib/validations/proposal";
import { renderProposalDocument } from "@/lib/proposals/document";
import { getTopProducts } from "@/lib/queries/dashboard-extra";
import { buildSchedule } from "@/lib/obras/schedule";
import { readActivityRecords } from "@/lib/queries/obra-activities";
import { importScheduleLevels } from "@/lib/obras/schedule-replace";
import { budgetScheduleSource, budgetToObra, insertObraWithSchedule } from "@/lib/budget/obra";
import { cutName, scheduleLevels } from "@/lib/budget/obra-schedule";
import { budgetObraPrefill, obraBudgetSource, obraTargets, obrasOfVersions, versionLevelPlans } from "@/lib/queries/budget-obra";
import { OBRA_NAME_MAX } from "@/lib/validations/obra";

const connectionString = process.env.DATABASE_URL;
assertLocalDatabase("check:orcamentos:db", connectionString);
assertLocalRedis("check:orcamentos:db");
assertLocalStorage("check:orcamentos:db");
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });

const stamp = Date.now().toString(36);
const ctx = { orgA: "", orgB: "", orgC: "" };
const OCT = new Date("2026-10-01T00:00:00Z");
const NOV = new Date("2026-11-01T00:00:00Z");
const SEP = new Date("2026-09-01T00:00:00Z");
const DEC = new Date("2026-12-01T00:00:00Z");
const files: string[] = [];

function deferred() {
  let resolve: () => void = () => {};
  const promise = new Promise<void>((r) => (resolve = r));
  return { promise, resolve };
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Stops after `n` data rows: many small slices out of a small file. */
const stopEvery = (n: number): SliceDeps["makeStop"] => () => {
  let rows = 0;
  return () => ++rows >= n;
};

async function upload(
  org: string,
  ufs: SinapiUf[],
  regimes: SinapiRegimeName[],
  fixture: FixtureOptions = {},
): Promise<{ id: string; ref: string }> {
  const { ref } = await putPrivate(`sinapi/${org}/${randomUUID()}.xlsx`, await buildSinapiFixture(fixture), XLSX_MIME);
  files.push(ref);
  const created = await createImport(org, { ufs, regimes, fileRef: ref, createdById: "check-orcamentos-db" });
  if (created === "in_progress") throw new Error("upload: another import is running");
  return { id: created.id, ref };
}

/** Calls slices until the import ends, like the screen's loop. */
async function runAll(org: string, id: string, deps: SliceDeps = {}): Promise<{ last: SliceOutcome; slices: number }> {
  for (let slices = 1; slices <= 300; slices++) {
    const last = await runSlice(org, id, deps);
    if (last.status !== "reading" && last.status !== "busy") return { last, slices };
  }
  throw new Error("runAll: more than 300 slices");
}

async function tableOf(org: string, month: Date, uf: string, regime: SinapiRegimeName) {
  return prisma.sinapiTable.findFirst({ where: { organizationId: org, month, uf, regime } });
}

async function price(org: string, tableId: string, code: string): Promise<string | null | undefined> {
  const p = await prisma.sinapiPrice.findFirst({ where: { organizationId: org, tableId, code } });
  return p === null ? undefined : p.value === null ? null : p.value.toFixed(2);
}

/** What an import left in a month: tables, catalog and recipe. */
async function monthRows(org: string, month: Date) {
  const where = { organizationId: org, month };
  return {
    tables: await prisma.sinapiTable.count({ where }),
    items: await prisma.sinapiItem.count({ where }),
    lines: await prisma.sinapiRecipeLine.count({ where }),
  };
}

async function importRow(id: string) {
  const row = await prisma.sinapiImport.findFirst({ where: { id, organizationId: { in: [ctx.orgA, ctx.orgB] } } });
  assert.ok(row);
  return row;
}

/** A ready SP Onerado table of a month for the budget cases, through the real import (the synthetic file). */
async function readyTable(org: string, month: string, date: Date) {
  const { id } = await upload(org, ["SP"], ["ONERADO"], { month });
  assert.deepEqual((await runAll(org, id)).last, { status: "ready", skipped: [] });
  const table = await tableOf(org, date, "SP", "ONERADO");
  assert.ok(table?.ready);
  return table.id;
}

/** A company, a contact and an open opportunity of `org` (raw: the CRM's own actions are not under test). */
async function crmOf(org: string) {
  const company = await prisma.company.create({ data: { organizationId: org, name: `Cliente ${stamp}` } });
  const contact = await prisma.contact.create({ data: { organizationId: org, name: `Contato ${stamp}` } });
  const pipeline = await prisma.pipeline.create({
    data: { organizationId: org, name: "Funil", order: 0, isDefault: true },
  });
  const stage = await prisma.stage.create({
    data: { organizationId: org, pipelineId: pipeline.id, name: "Novo", order: 0 },
  });
  const opportunity = await prisma.opportunity.create({
    data: { organizationId: org, pipelineId: pipeline.id, stageId: stage.id, title: `Obra ${stamp}` },
  });
  return { company: company.id, contact: contact.id, opportunity: opportunity.id };
}

const header = (v: Record<string, unknown> = {}) =>
  budgetHeaderSchema.parse({ title: "Casa térrea", bdi: 25, tax: 8.65, ...v });
const newBudget = (tableId: string, v: Record<string, unknown> = {}) =>
  newBudgetSchema.parse({ title: "Casa térrea", bdi: 25, tax: 8.65, sinapiTableId: tableId, ...v });
const OWNER = { userId: "check-owner", crm: true };
const tables = { a: "", b: "" };
const AUG = new Date("2026-08-10T15:00:00Z");
const g = (parentId: string | null, name: string) => groupSchema.parse({ parentId: parentId ?? "", name });
const svc = (parentId: string, kind: "COMPOSITION" | "INPUT", code: string, quantity: number) =>
  serviceSchema.parse({ parentId, kind, code, quantity });
const free = (parentId: string, name: string, unitCost: number, quantity: number) =>
  freeItemSchema.parse({ parentId, name, unit: "un", unitCost, quantity });
const adj = (code: string, price: number) => inputPriceSchema.parse({ code, price });
/** A new budget on table A with BDI 25 and taxes 8,65, and its draft version (version 0). */
async function draftOn(tableId: string, org = ctx.orgA) {
  const made = await createBudget(org, OWNER, newBudget(tableId), AUG);
  assert.ok(made.ok);
  const v = await prisma.budgetVersion.findFirst({ where: { budgetId: made.id, organizationId: org } });
  assert.ok(v);
  return { budgetId: made.id, versionId: v.id };
}
/** The nodes of a version, by name. */
async function nodesOf(versionId: string, org = ctx.orgA) {
  const rows = await prisma.budgetNode.findMany({ where: { versionId, organizationId: org } });
  return new Map(rows.map((r) => [r.name, r]));
}
/** Plan 7c-3a, D3, the invariant: every SINAPI line's stored cost is what adding it now would give (the version's
 *  table and its adjustments), and "sem custo" exactly when that is null. Version on table A. */
async function assertPhoto(versionId: string) {
  const t = await tableA();
  const lines = await prisma.budgetNode.findMany({
    where: { versionId, organizationId: ctx.orgA, kind: { in: ["COMPOSITION", "INPUT"] } },
  });
  for (const l of lines) {
    const root = { kind: l.kind as "COMPOSITION" | "INPUT", code: l.code! };
    const book = await priceBookFor(tenantDb(ctx.orgA), { versionId, tableId: t.id, month: t.month }, root);
    const cost = root.kind === "INPUT" ? inputCost(book, root.code) : costOf(book, root.code);
    assert.equal(l.unitCost?.toFixed(2) ?? null, cost === null ? null : money(cost).toFixed(2), `${l.name}: the stored cost`);
    assert.equal(l.noCost, cost === null, `${l.name}: "sem custo"`);
  }
}
const SP = (code: string) => inputPrice(code, "SP", "ONERADO");
const SPC = (code: string) => compositionCost(code, "SP", "ONERADO");
/** Raw catalog rows in table A's month (or another month), like the fixture's import: an item, its price in table A
 *  and a recipe. Only codes the fixture does not use (3xxx, 4xxx, 5xxx, 9xxx). */
async function tableA() {
  return (await prisma.sinapiTable.findFirst({ where: { id: tables.a, organizationId: ctx.orgA } }))!;
}
async function catalogItem(code: string, description: string, kind: "COMPOSITION" | "INPUT", month?: Date) {
  const t = await tableA();
  await prisma.sinapiItem.create({
    data: { organizationId: ctx.orgA, month: month ?? t.month, kind, code, description, unit: "M3", importId: t.importId },
  });
}
async function priceInA(kind: "COMPOSITION" | "INPUT", code: string, value: string) {
  await prisma.sinapiPrice.create({ data: { organizationId: ctx.orgA, tableId: tables.a, kind, code, value } });
}
async function recipeInA(code: string, lines: ["INPUT" | "COMPOSITION", string, string][]) {
  const t = await tableA();
  await prisma.sinapiRecipeLine.createMany({
    data: lines.map(([kind, itemCode, coefficient], i) => ({
      organizationId: ctx.orgA,
      month: t.month,
      compositionCode: code,
      position: i + 1,
      kind,
      itemCode,
      coefficient,
      importId: t.importId,
    })),
  });
}

/** Holds the budget's lock (plan 7c-3b-1, D1) in a transaction of this script's own client: runs `inside` under it
 *  and commits only on `release()`. The code under test must wait for it. */
async function holdingBudgetLock(budgetId: string, inside: (tx: Prisma.TransactionClient) => Promise<unknown>) {
  const taken = deferred();
  const release = deferred();
  const done = prisma.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtext(${`budget_draft:${budgetId}`}))`;
      await inside(tx);
      taken.resolve();
      await release.promise;
    },
    { timeout: 20_000 },
  );
  // A failure inside surfaces here instead of waiting for a lock that is never taken.
  await Promise.race([taken.promise, done]);
  return { release: release.resolve, done };
}
/** Whether a promise is still pending after `ms`. */
async function stillPending(p: Promise<unknown>, ms = 400): Promise<boolean> {
  let settled = false;
  p.then(
    () => (settled = true),
    () => (settled = true),
  );
  await sleep(ms);
  return !settled;
}
/** A draft on table A with a stage, a sub-stage and one priced composition (2001): nothing blocks its approval. */
async function approvableDraft(org = ctx.orgA) {
  const d = await draftOn(tables.a, org);
  let v = 0;
  const ok = (r: { ok: true; version: number } | { ok: false; error: string }) => {
    assert.ok(r.ok, JSON.stringify(r));
    v = r.version;
  };
  ok(await addGroup(org, d.versionId, v, g(null, "Etapa")));
  const e = (await nodesOf(d.versionId, org)).get("Etapa")!.id;
  ok(await addGroup(org, d.versionId, v, g(e, "Subetapa")));
  const s = (await nodesOf(d.versionId, org)).get("Subetapa")!.id;
  ok(await addService(org, d.versionId, v, svc(s, "COMPOSITION", "2001", 1)));
  return { ...d, version: v, stage: e, sub: s };
}

/** Everything of these companies, in the order the foreign keys ask (none of these tables cascades from
 *  organizations): the obras before the budgets (obras.budgetVersionId is RESTRICT, plan 7e, A1), the proposals before
 *  the budgets (proposals.budgetVersionId is NO ACTION, plan 7d, P1), the budgets before the SINAPI tables (RESTRICT). */
async function wipe(orgs: string[]) {
  if (orgs.length === 0) return;
  const where = { organizationId: { in: orgs } };
  // The obras first (plan 7e, A1: obras.budgetVersionId is RESTRICT): what points at an obra or an activity, then the
  // schedule (the parent link cut first), then the obra. The RDOs take their progress lines in cascade.
  // The client's contracts first (Obras 8a): a contract holds its obra and a measurement line its activity (both
  // RESTRICT); amendments, installments, measurements and lines go in cascade.
  await prisma.obraContract.deleteMany({ where });
  await prisma.purchaseOrder.deleteMany({ where });
  await prisma.financeEntry.deleteMany({ where });
  await prisma.purchaseRequest.deleteMany({ where });
  await prisma.rdo.deleteMany({ where });
  await prisma.obraActivity.updateMany({ where, data: { parentId: null } });
  await prisma.obraActivity.deleteMany({ where });
  await prisma.obra.deleteMany({ where });
  // The proposals first (their items go in cascade): a generated one holds its budget version (NO ACTION).
  await prisma.proposal.deleteMany({ where });
  // Budgets next: budget_versions.sinapiTableId → sinapi_tables is RESTRICT (their versions go in cascade).
  await prisma.budget.deleteMany({ where });
  await prisma.opportunity.deleteMany({ where });
  await prisma.stage.deleteMany({ where });
  await prisma.pipeline.deleteMany({ where });
  await prisma.contact.deleteMany({ where });
  await prisma.company.deleteMany({ where });
  await prisma.sinapiPrice.deleteMany({ where });
  await prisma.sinapiTable.deleteMany({ where });
  await prisma.sinapiItem.deleteMany({ where });
  await prisma.sinapiRecipeLine.deleteMany({ where });
  await prisma.sinapiImport.deleteMany({ where });
  await prisma.budgetSettings.deleteMany({ where });
  await prisma.organization.deleteMany({ where: { id: { in: orgs } } });
}

const cases: { name: string; fn: () => Promise<void> }[] = [];
const check = (name: string, fn: () => Promise<void>) => cases.push({ name, fn });

check("an import of AC and SP in both regimes, in many slices, ends with 4 ready tables, the catalog and the recipe", async () => {
  const { id, ref } = await upload(ctx.orgA, ["SP", "AC"], ["ONERADO", "DESONERADO"]);
  const first = await runSlice(ctx.orgA, id);
  assert.equal(first.status, "reading");
  assert.deepEqual(await listSinapiTables(ctx.orgA), [], "tables of a running import never show");
  assert.equal((await monthRows(ctx.orgA, OCT)).tables, 4);
  const { last, slices } = await runAll(ctx.orgA, id, { makeStop: stopEvery(3) });
  assert.deepEqual(last, { status: "ready", skipped: [] });
  assert.ok(slices > 5, `many slices (${slices})`);
  const listed = await listSinapiTables(ctx.orgA);
  assert.deepEqual(
    listed.map((t) => `${t.uf}:${t.regime}:${t.inputCount}:${t.compositionCount}:${t.noCostCount}`),
    ["AC:ONERADO:6:4:1", "AC:DESONERADO:6:4:1", "SP:ONERADO:6:4:1", "SP:DESONERADO:6:4:1"],
  );
  const spO = await tableOf(ctx.orgA, OCT, "SP", "ONERADO");
  const acO = await tableOf(ctx.orgA, OCT, "AC", "ONERADO");
  assert.ok(spO && acO);
  assert.equal(await price(ctx.orgA, spO.id, "1001"), inputPrice("1001", "SP", "ONERADO")?.toFixed(2));
  assert.equal(await price(ctx.orgA, spO.id, "2001"), compositionCost("2001", "SP", "ONERADO").toFixed(2));
  assert.equal(await price(ctx.orgA, acO.id, "1005"), null, "no price in AC: a line with no value");
  assert.equal(await price(ctx.orgA, acO.id, "1999"), undefined, "the recipe-only input has no price line");
  assert.deepEqual(await monthRows(ctx.orgA, OCT), { tables: 4, items: 11, lines: 13 });
  // The raw INSERTs map the columns by position (plan D22): every column of the catalog and of the recipe is compared.
  const items = await prisma.sinapiItem.findMany({
    where: { organizationId: ctx.orgA, month: OCT },
    select: { kind: true, code: true, description: true, unit: true, group: true },
  });
  assert.deepEqual(
    items.map((i) => `${i.kind}|${i.code}|${i.description}|${i.unit}|${i.group ?? "-"}`).sort(),
    [
      ...FIXTURE_INPUTS.map((i) => `INPUT|${i.code}|${i.description}|${i.unit}|${i.group}`),
      `INPUT|${RECIPE_ONLY_INPUT.code}|${RECIPE_ONLY_INPUT.description}|${RECIPE_ONLY_INPUT.unit}|-`,
      ...FIXTURE_COMPOSITIONS.map((c) => `COMPOSITION|${c.code}|${c.description}|${c.unit}|${c.group}`),
    ].sort(),
    "the catalog, column by column",
  );
  const lines = await prisma.sinapiRecipeLine.findMany({
    where: { organizationId: ctx.orgA, month: OCT },
    orderBy: [{ compositionCode: "asc" }, { position: "asc" }],
    select: { compositionCode: true, position: true, kind: true, itemCode: true, coefficient: true },
  });
  assert.deepEqual(
    lines.map((l) => `${l.compositionCode}|${l.position}|${l.kind}|${l.itemCode}|${l.coefficient.toFixed(7)}`),
    FIXTURE_RECIPES.flatMap((r) =>
      r.lines.map((l, i) => `${r.comp}|${i + 1}|${l.kind === "INSUMO" ? "INPUT" : "COMPOSITION"}|${l.code}|${l.coefficient.toFixed(7)}`),
    ),
    "the recipe, column by column",
  );
  const done = await importRow(id);
  assert.equal(done.status, "READY");
  assert.equal(done.fileRef, null);
  assert.equal(await readPrivateBytes(ref), null, "the file is deleted at the end");
});

check("a second upload of the month keeps the existing pair, fills the new one and never rewrites the catalog", async () => {
  const before = await prisma.sinapiItem.findMany({ where: { organizationId: ctx.orgA, month: OCT }, select: { id: true } });
  const { id } = await upload(ctx.orgA, ["SP", "RJ"], ["ONERADO"]);
  const { last } = await runAll(ctx.orgA, id, { makeStop: stopEvery(4) });
  assert.deepEqual(last, { status: "ready", skipped: [{ uf: "SP", regime: "ONERADO" }] });
  const rj = await tableOf(ctx.orgA, OCT, "RJ", "ONERADO");
  assert.ok(rj?.ready);
  assert.equal(await price(ctx.orgA, rj.id, "1001"), "28.01");
  const after = await prisma.sinapiItem.findMany({ where: { organizationId: ctx.orgA, month: OCT }, select: { id: true } });
  assert.deepEqual(after, before, "same catalog rows");
  assert.deepEqual(await monthRows(ctx.orgA, OCT), { tables: 5, items: 11, lines: 13 });
});

check("every chosen pair already in the month: nothing_new, nothing written, the file deleted", async () => {
  const { id, ref } = await upload(ctx.orgA, ["AC"], ["ONERADO"]);
  assert.deepEqual(await runSlice(ctx.orgA, id), { status: "failed", error: { code: "nothing_new" } });
  assert.deepEqual(await monthRows(ctx.orgA, OCT), { tables: 5, items: 11, lines: 13 });
  assert.equal(await readPrivateBytes(ref), null);
});

check("the month republished with other compositions: republished, and the month untouched", async () => {
  const { id } = await upload(ctx.orgA, ["PR"], ["ONERADO"], { extraComposition: true });
  assert.deepEqual(await runSlice(ctx.orgA, id), { status: "failed", error: { code: "republished" } });
  assert.deepEqual(await monthRows(ctx.orgA, OCT), { tables: 5, items: 11, lines: 13 });
});

check("a file that disappeared: file_missing", async () => {
  const { id, ref } = await upload(ctx.orgA, ["PR"], ["ONERADO"]);
  await deleteMedia(ref);
  assert.deepEqual(await runSlice(ctx.orgA, id), { status: "failed", error: { code: "file_missing" } });
});

check("one import running per company: a second upload is in_progress; a same-month race is month_in_progress", async () => {
  const { id } = await upload(ctx.orgA, ["PR"], ["DESONERADO"]);
  const again = await createImport(ctx.orgA, {
    ufs: ["PE"],
    regimes: ["ONERADO"],
    fileRef: "private:sinapi/none.xlsx",
    createdById: "check-orcamentos-db",
  });
  assert.equal(again, "in_progress");
  // The race D3 closes, forced by hand: another import of October already reading.
  const ghost = await prisma.sinapiImport.create({
    data: { organizationId: ctx.orgA, status: "READING", month: OCT, ufs: ["PE"], regimes: ["ONERADO"] },
  });
  assert.deepEqual(await runSlice(ctx.orgA, id), { status: "failed", error: { code: "month_in_progress" } });
  await prisma.sinapiImport.deleteMany({ where: { id: ghost.id } });
});

check("another slice holding the global lock: busy, and nothing moves", async () => {
  const { id } = await upload(ctx.orgA, ["PR"], ["DESONERADO"]);
  const held = deferred();
  const release = deferred();
  const holder = prisma.$transaction(
    async (tx) => {
      const r = await tx.$queryRaw<{ locked: boolean }[]>`SELECT pg_try_advisory_xact_lock(hashtext('sinapi_slice')) AS locked`;
      assert.equal(r[0]?.locked, true);
      held.resolve();
      await release.promise;
    },
    { timeout: 30_000 },
  );
  await held.promise;
  assert.deepEqual(await runSlice(ctx.orgA, id), { status: "busy" });
  assert.equal((await importRow(id)).status, "UPLOADED");
  release.resolve();
  await holder;
  const { last } = await runAll(ctx.orgA, id);
  assert.equal(last.status, "ready");
});

check("abandoned after 2 h: cleaned on the screen's check; a recent one stays; a stale slice fails itself", async () => {
  const { id: old, ref } = await upload(ctx.orgA, ["PE"], ["ONERADO"]);
  await runSlice(ctx.orgA, old);
  await runSlice(ctx.orgA, old, { makeStop: stopEvery(2) });
  assert.equal((await tableOf(ctx.orgA, OCT, "PE", "ONERADO"))?.ready, false);
  const now = new Date();
  await prisma.sinapiImport.updateMany({ where: { id: old }, data: { lastSliceAt: new Date(now.getTime() - 3 * 3600_000) } });
  // failImport with the cutoff never kills an import that moved after it.
  assert.equal(await failImport(ctx.orgA, old, { code: "abandoned" }, { staleBefore: new Date(now.getTime() - 4 * 3600_000) }), false);
  assert.equal(await expireAbandonedImports(ctx.orgA, now), 1);
  const row = await importRow(old);
  assert.equal(row.status, "FAILED");
  assert.deepEqual(row.error, { code: "abandoned" });
  assert.equal(await tableOf(ctx.orgA, OCT, "PE", "ONERADO"), null);
  assert.equal(await readPrivateBytes(ref), null);
  assert.deepEqual(await monthRows(ctx.orgA, OCT), { tables: 6, items: 11, lines: 13 }, "the month's catalog stays");

  const { id: recent } = await upload(ctx.orgA, ["PE"], ["ONERADO"]);
  await prisma.sinapiImport.updateMany({ where: { id: recent }, data: { lastSliceAt: new Date(now.getTime() - 3600_000) } });
  assert.equal(await expireAbandonedImports(ctx.orgA, now), 0);
  const later = new Date(now.getTime() + 2 * 3600_000);
  assert.deepEqual(await runSlice(ctx.orgA, recent, { now: () => later }), { status: "failed", error: { code: "abandoned" } });
});

check("a bad cell in CSD row 14: failed with sheet, row and column, and everything of that import removed", async () => {
  const { id, ref } = await upload(ctx.orgA, ["SP"], ["ONERADO"], {
    month: "11/2026",
    cells: [{ sheet: "CSD", row: 14, column: 55, value: "abc" }],
  });
  const { last } = await runAll(ctx.orgA, id, { makeStop: stopEvery(2) });
  assert.deepEqual(last, { status: "failed", error: { code: "bad_cell", sheet: "CSD", row: 14, column: 55 } });
  assert.deepEqual(await monthRows(ctx.orgA, NOV), { tables: 0, items: 0, lines: 0 }, "removed by its importId");
  assert.equal(await readPrivateBytes(ref), null);
  assert.deepEqual(await monthRows(ctx.orgA, OCT), { tables: 6, items: 11, lines: 13 }, "October untouched");
});

check("a price code repeated across slices: the unique index stops it (duplicate_rows with the batch's rows)", async () => {
  // October has its catalog, so ICD writes only prices: the repeat reaches the index, not the reader's known codes.
  const { id } = await upload(ctx.orgA, ["MA"], ["DESONERADO"], { cells: [{ sheet: "ICD", row: 14, column: 2, value: 1001 }] });
  const { last } = await runAll(ctx.orgA, id, { makeStop: stopEvery(1) });
  assert.deepEqual(last, { status: "failed", error: { code: "duplicate_rows", sheet: "ICD", row: 14, rowTo: 14 } });
  assert.equal(await tableOf(ctx.orgA, OCT, "MA", "DESONERADO"), null);
  assert.deepEqual(await monthRows(ctx.orgA, OCT), { tables: 6, items: 11, lines: 13 });
});

check("deleting a table keeps the month's catalog while a table is left; the last one takes it", async () => {
  const { id } = await upload(ctx.orgA, ["SP", "RJ"], ["ONERADO"], { month: "11/2026" });
  await runAll(ctx.orgA, id);
  const sp = await tableOf(ctx.orgA, NOV, "SP", "ONERADO");
  const rj = await tableOf(ctx.orgA, NOV, "RJ", "ONERADO");
  assert.ok(sp && rj);
  assert.equal(await removeSinapiTable(ctx.orgA, sp.id), "deleted");
  assert.deepEqual(await monthRows(ctx.orgA, NOV), { tables: 1, items: 11, lines: 13 });
  assert.equal(await prisma.sinapiPrice.count({ where: { organizationId: ctx.orgA, tableId: sp.id } }), 0, "prices in cascade");
  assert.equal(await removeSinapiTable(ctx.orgA, sp.id), "not_found");
  assert.equal(await removeSinapiTable(ctx.orgA, rj.id), "deleted");
  assert.deepEqual(await monthRows(ctx.orgA, NOV), { tables: 0, items: 0, lines: 0 });
  assert.deepEqual(await monthRows(ctx.orgA, OCT), { tables: 6, items: 11, lines: 13 }, "October untouched");
});

check("a deletion waits for the slice that holds the month (the month lock); a table still importing is never deleted", async () => {
  const { id } = await upload(ctx.orgA, ["BA"], ["ONERADO"]);
  await runSlice(ctx.orgA, id);
  const running = await tableOf(ctx.orgA, OCT, "BA", "ONERADO");
  assert.ok(running && !running.ready, "the first slice creates the table, not ready");
  assert.equal(await removeSinapiTable(ctx.orgA, running.id), "not_found", "a table still importing is not deleted");
  assert.ok(await tableOf(ctx.orgA, OCT, "BA", "ONERADO"));
  const ac = await tableOf(ctx.orgA, OCT, "AC", "ONERADO");
  assert.ok(ac);
  const entered = deferred();
  const gate = deferred();
  const slice = runSlice(ctx.orgA, id, {
    makeStop: stopEvery(2),
    readBytes: async (ref) => {
      entered.resolve();
      await gate.promise;
      return readPrivateBytes(ref);
    },
  });
  await entered.promise;
  let finished = false;
  const deletion = removeSinapiTable(ctx.orgA, ac.id).then((r) => {
    finished = true;
    return r;
  });
  await sleep(500);
  assert.equal(finished, false, "the deletion waits for the slice's month lock");
  gate.resolve();
  assert.equal((await slice).status, "reading");
  assert.equal(await deletion, "deleted");
  const { last } = await runAll(ctx.orgA, id);
  assert.equal(last.status, "ready");
  assert.deepEqual(await monthRows(ctx.orgA, OCT), { tables: 6, items: 11, lines: 13 });
});

check("isolation: B never runs, deletes or sees A's import and tables; B's own October is independent", async () => {
  const aTable = await tableOf(ctx.orgA, OCT, "SP", "ONERADO");
  assert.ok(aTable);
  const { id: aImport } = await upload(ctx.orgA, ["TO"], ["ONERADO"]);
  assert.deepEqual(await runSlice(ctx.orgB, aImport), { status: "not_found" });
  assert.equal((await importRow(aImport)).status, "UPLOADED");
  assert.equal(await removeSinapiTable(ctx.orgB, aTable.id), "not_found");
  assert.equal(await failImport(ctx.orgB, aImport, { code: "abandoned" }), false);
  assert.equal((await getSinapiUploadState(ctx.orgB)).active, null);
  assert.deepEqual(await listSinapiTables(ctx.orgB), []);
  // B imports October in one slice per call: its own catalog, the same prices as A's.
  const { id } = await upload(ctx.orgB, ["SP"], ["ONERADO"]);
  const { last } = await runAll(ctx.orgB, id);
  assert.deepEqual(last, { status: "ready", skipped: [] });
  assert.deepEqual(await monthRows(ctx.orgB, OCT), { tables: 1, items: 11, lines: 13 });
  const bTable = await tableOf(ctx.orgB, OCT, "SP", "ONERADO");
  assert.ok(bTable);
  const prices = async (org: string, tableId: string) =>
    (await prisma.sinapiPrice.findMany({ where: { organizationId: org, tableId }, orderBy: [{ kind: "asc" }, { code: "asc" }] }))
      .map((p) => `${p.kind}:${p.code}:${p.value?.toFixed(2) ?? "-"}`);
  assert.deepEqual(await prices(ctx.orgB, bTable.id), await prices(ctx.orgA, aTable.id), "slices of 3 rows = one slice");
  await runAll(ctx.orgA, aImport);
});

check("decimals go as numeric, never through a float: 2.675 and an 8-place coefficient, as createMany writes them", async () => {
  const PRICE = 2.675; // 1001 in AC: the double is 2.67499..., toFixed(2) gives 2.67, Postgres would round 2.675 up
  const COEF = 123456789.12345678; // 2001's 1st line: 17 digits; through a float8, Postgres keeps 15 (…1234570)
  const cells = [
    { sheet: "ISD", row: 11, column: 6, value: PRICE },
    { sheet: "Analítico", row: 12, column: 7, value: COEF },
  ];
  const { id } = await upload(ctx.orgA, ["AC"], ["ONERADO"], { month: "09/2026", cells });
  assert.deepEqual((await runAll(ctx.orgA, id)).last, { status: "ready", skipped: [] });
  const table = await tableOf(ctx.orgA, SEP, "AC", "ONERADO");
  assert.ok(table);
  // The path before D22, side by side: createMany of the reader's same text.
  await prisma.sinapiPrice.createMany({
    data: [{ organizationId: ctx.orgA, tableId: table.id, kind: "INPUT", code: "EDGE", value: decimalOf(PRICE, 2) }],
  });
  const coefficient = decimalOf(COEF, 7);
  assert.ok(coefficient);
  await prisma.sinapiRecipeLine.createMany({
    data: [{ organizationId: ctx.orgA, month: SEP, compositionCode: "EDGE", position: 1, kind: "COMPOSITION", itemCode: "2002", coefficient, importId: id }],
  });
  const priceOf = async (code: string) =>
    (await prisma.sinapiPrice.findFirst({ where: { organizationId: ctx.orgA, tableId: table.id, code } }))?.value?.toString();
  const coefOf = async (compositionCode: string) =>
    (await prisma.sinapiRecipeLine.findFirst({ where: { organizationId: ctx.orgA, month: SEP, compositionCode, position: 1 } }))
      ?.coefficient.toString();
  assert.equal(await priceOf("1001"), await priceOf("EDGE"));
  assert.equal(await priceOf("1001"), "2.67");
  assert.equal(await coefOf("2001"), await coefOf("EDGE"));
  assert.equal(await coefOf("2001"), "123456789.1234568");
});

check("a price finds its table by company + import + state + regime: B's table with A's import gets none", async () => {
  const { id } = await upload(ctx.orgA, ["GO"], ["ONERADO"], { month: "12/2026" });
  // Everything as A's table but the company, made straight in the database.
  const decoy = await prisma.sinapiTable.create({
    data: { organizationId: ctx.orgB, month: DEC, uf: "GO", regime: "ONERADO", importId: id },
  });
  try {
    const { last } = await runAll(ctx.orgA, id, { makeStop: stopEvery(3) });
    assert.deepEqual(last, { status: "ready", skipped: [] });
    const go = await tableOf(ctx.orgA, DEC, "GO", "ONERADO");
    assert.ok(go?.ready);
    assert.equal(await prisma.sinapiPrice.count({ where: { tableId: go.id } }), FIXTURE_INPUTS.length + FIXTURE_COMPOSITIONS.length);
    assert.equal(await prisma.sinapiPrice.count({ where: { tableId: decoy.id } }), 0, "B's table got no price");
  } finally {
    await prisma.sinapiPrice.deleteMany({ where: { tableId: decoy.id } });
    await prisma.sinapiTable.deleteMany({ where: { id: decoy.id } });
  }
});

check("a table of the import gone between slices: the next slice throws and rolls back, nothing of it stays", async () => {
  // Imitates a table deletion running during its import. The app's deletion takes only ready tables, under the month
  // lock, so here it is one that escaped those rules (a bug in it, or a hand in the database).
  const { id } = await upload(ctx.orgA, ["MT", "MS"], ["ONERADO"], { month: "12/2026" });
  assert.equal((await runSlice(ctx.orgA, id)).status, "reading", "the 1st slice checks the file and makes the tables");
  assert.equal((await runSlice(ctx.orgA, id, { makeStop: stopEvery(2) })).status, "reading", "ISD rows 1 and 2");
  const mt = await tableOf(ctx.orgA, DEC, "MT", "ONERADO");
  assert.ok(mt);
  assert.equal((await prisma.sinapiTable.deleteMany({ where: { organizationId: ctx.orgA, importId: id, uf: "MS" } })).count, 1);
  const before = await importRow(id);
  assert.equal(await prisma.sinapiPrice.count({ where: { tableId: mt.id } }), 2);
  await assert.rejects(runSlice(ctx.orgA, id, { makeStop: stopEvery(2) }), SinapiWriteMismatch);
  assert.equal(await prisma.sinapiPrice.count({ where: { tableId: mt.id } }), 2, "no price of the failed slice stays");
  const after = await importRow(id);
  assert.deepEqual([after.status, after.cursor, after.lastSliceAt], [before.status, before.cursor, before.lastSliceAt]);
  assert.equal(await failImport(ctx.orgA, id, { code: "abandoned" }), true);
  assert.equal(await tableOf(ctx.orgA, DEC, "MT", "ONERADO"), null);
});

check("the upload panel's state: the last choice, the running import, the newest failure", async () => {
  await Promise.all([saveLastChoice(ctx.orgB, ["SP"], ["ONERADO"]), saveLastChoice(ctx.orgB, ["RJ", "SP"], ["DESONERADO"])]);
  assert.equal(await prisma.budgetSettings.count({ where: { organizationId: ctx.orgB } }), 1, "one row, no P2002 out");
  await saveLastChoice(ctx.orgB, ["MG", "SP"], ["ONERADO", "DESONERADO"]);
  const { id } = await upload(ctx.orgB, ["MG"], ["ONERADO"]);
  const state = await getSinapiUploadState(ctx.orgB);
  assert.deepEqual([state.lastUfs, state.lastRegimes], [["MG", "SP"], ["ONERADO", "DESONERADO"]]);
  assert.equal(state.active?.id, id);
  assert.equal(state.active?.progress, null, "not started: the file is still being checked");
  await runSlice(ctx.orgB, id);
  assert.deepEqual((await getSinapiUploadState(ctx.orgB)).active?.progress, { step: 1, steps: 2, sheet: "ISD", row: 0 });
  await prisma.sinapiImport.updateMany({ where: { id }, data: { lastSliceAt: new Date(Date.now() - 3 * 3600_000) } });
  await expireAbandonedImports(ctx.orgB);
  const after = await getSinapiUploadState(ctx.orgB);
  assert.equal(after.active, null);
  assert.deepEqual(after.lastFailed?.error, { code: "abandoned" });
});

check("a table in use by a budget is not deleted (in_use), and the table, its prices, the catalog and the recipe stay", async () => {
  const JUL = new Date("2026-07-01T00:00:00Z");
  const { id } = await upload(ctx.orgA, ["SP"], ["ONERADO"], { month: "07/2026" });
  assert.deepEqual((await runAll(ctx.orgA, id)).last, { status: "ready", skipped: [] });
  const table = await tableOf(ctx.orgA, JUL, "SP", "ONERADO");
  assert.ok(table?.ready);
  const budget = await prisma.budget.create({
    data: { organizationId: ctx.orgA, code: "9001/26", seqYear: 2026, seqNumber: 9001, title: "Em uso" },
  });
  await prisma.budgetVersion.create({
    data: { organizationId: ctx.orgA, budgetId: budget.id, number: 1, sinapiTableId: table.id, bdi: "0", tax: "0" },
  });
  const rows = async () => ({
    ...(await monthRows(ctx.orgA, JUL)),
    prices: await prisma.sinapiPrice.count({ where: { organizationId: ctx.orgA, tableId: table.id } }),
  });
  const before = await rows();
  assert.ok(before.tables === 1 && before.items > 0 && before.lines > 0 && before.prices > 0);
  assert.equal(await removeSinapiTable(ctx.orgA, table.id), "in_use");
  assert.deepEqual(await rows(), before, "the refused delete changed nothing (the transaction undid it all)");
  await prisma.budget.deleteMany({ where: { id: budget.id } });
  assert.equal(await removeSinapiTable(ctx.orgA, table.id), "deleted", "with the budget gone, the table goes");
  assert.deepEqual(await rows(), { tables: 0, items: 0, lines: 0, prices: 0 });
});

check("budget: five created at once take 0001/26 to 0005/26, each with version 1 in draft on its table", async () => {
  tables.a = await readyTable(ctx.orgA, "06/2026", new Date("2026-06-01T00:00:00Z"));
  const now = new Date("2026-08-10T15:00:00Z");
  const made = await Promise.all(
    [1, 2, 3, 4, 5].map((i) => createBudget(ctx.orgA, OWNER, newBudget(tables.a, { title: `Obra ${i}` }), now)),
  );
  const codes = made.map((m) => (m.ok ? m.code : m.error)).sort();
  assert.deepEqual(codes, ["0001/26", "0002/26", "0003/26", "0004/26", "0005/26"]);
  const versions = await prisma.budgetVersion.findMany({ where: { organizationId: ctx.orgA } });
  assert.equal(versions.length, 5);
  for (const v of versions) {
    assert.deepEqual(
      [v.number, v.status, v.sinapiTableId, v.bdi.toFixed(2), v.tax.toFixed(2), v.version, v.totalPrice.toFixed(2)],
      [1, "DRAFT", tables.a, "25.00", "8.65", 0, "0.00"],
    );
  }
});

check("budget: the number follows the Brasília year (23:30 of 31/12 is still the old year), never a count", async () => {
  const lastOfYear = await createBudget(ctx.orgA, OWNER, newBudget(tables.a), new Date("2027-01-01T02:30:00Z"));
  assert.deepEqual(lastOfYear.ok && lastOfYear.code, "0006/26");
  const firstOfYear = await createBudget(ctx.orgA, OWNER, newBudget(tables.a), new Date("2027-01-01T03:30:00Z"));
  assert.deepEqual(firstOfYear.ok && firstOfYear.code, "0001/27");
  await prisma.budget.deleteMany({ where: { organizationId: ctx.orgA, seqYear: 2026, seqNumber: 3 } });
  await prisma.budget.create({
    data: {
      organizationId: ctx.orgA,
      code: "0040/26",
      seqYear: 2026,
      seqNumber: 40,
      title: "Antigo",
      createdAt: new Date("2026-01-05T12:00:00Z"),
    },
  });
  const next = await createBudget(ctx.orgA, OWNER, newBudget(tables.a), new Date("2026-08-10T15:00:00Z"));
  assert.deepEqual(next.ok && next.code, "0041/26", "the highest + 1: not the count + 1, not the newest + 1");
});

check("budget client: without the CRM any link is refused; with it, another company's id is refused, never nulled", async () => {
  const mine = await crmOf(ctx.orgA);
  const theirs = await crmOf(ctx.orgB);
  const noCrm = { userId: "check-member", crm: false };
  const refused = await createBudget(ctx.orgA, noCrm, newBudget(tables.a, { companyId: mine.company }));
  assert.deepEqual(refused, { ok: false, error: "invalid_client" });
  const typed = await createBudget(ctx.orgA, noCrm, newBudget(tables.a, { clientName: "Sr. Cliente" }));
  assert.ok(typed.ok);
  const foreign = [{ companyId: theirs.company }, { contactId: theirs.contact }, { opportunityId: theirs.opportunity }];
  for (const link of foreign) {
    assert.deepEqual(await createBudget(ctx.orgA, OWNER, newBudget(tables.a, link)), {
      ok: false,
      error: "invalid_client",
    });
  }
  assert.deepEqual(await createBudget(ctx.orgA, OWNER, newBudget(tables.a, { opportunityId: "nope" })), {
    ok: false,
    error: "invalid_client",
  });
  const linked = await createBudget(
    ctx.orgA,
    OWNER,
    newBudget(tables.a, { opportunityId: mine.opportunity, companyId: mine.company, contactId: mine.contact }),
  );
  assert.ok(linked.ok);
  const row = await prisma.budget.findFirst({ where: { id: linked.id, organizationId: ctx.orgA } });
  assert.deepEqual(
    [row?.opportunityId, row?.companyId, row?.contactId],
    [mine.opportunity, mine.company, mine.contact],
  );
});

check("budget table: another company's table, or one still importing, is refused (table_not_ready)", async () => {
  tables.b = await readyTable(ctx.orgB, "06/2026", new Date("2026-06-01T00:00:00Z"));
  assert.deepEqual(await createBudget(ctx.orgA, OWNER, newBudget(tables.b)), { ok: false, error: "table_not_ready" });
  await prisma.sinapiTable.updateMany({ where: { id: tables.a, organizationId: ctx.orgA }, data: { ready: false } });
  try {
    assert.deepEqual(await createBudget(ctx.orgA, OWNER, newBudget(tables.a)), { ok: false, error: "table_not_ready" });
  } finally {
    await prisma.sinapiTable.updateMany({ where: { id: tables.a, organizationId: ctx.orgA }, data: { ready: true } });
  }
});

check("budget header: one transaction, the draft first on its version (conflict for the stale one), then title and client", async () => {
  const made = await createBudget(ctx.orgA, OWNER, newBudget(tables.a, { title: "Antes" }));
  assert.ok(made.ok);
  const first = await updateBudgetHeader(ctx.orgA, OWNER, made.id, 0, header({ title: "Depois", bdi: 30, tax: 10 }));
  assert.deepEqual(first, { ok: true, version: 1 });
  const stale = await updateBudgetHeader(ctx.orgA, OWNER, made.id, 0, header({ title: "Perdida", bdi: 1 }));
  assert.deepEqual(stale, { ok: false, error: "conflict" });
  const budget = await prisma.budget.findFirst({ where: { id: made.id, organizationId: ctx.orgA } });
  const draft = await prisma.budgetVersion.findFirst({ where: { budgetId: made.id, organizationId: ctx.orgA } });
  assert.deepEqual(
    [budget?.title, draft?.bdi.toFixed(2), draft?.tax.toFixed(2), draft?.version],
    ["Depois", "30.00", "10.00", 1],
    "the stale save wrote nothing, not even the title",
  );
  assert.deepEqual(await updateBudgetHeader(ctx.orgB, OWNER, made.id, 1, header()), { ok: false, error: "not_found" });
});

check("budget header: only with an open draft; the title and client hold for every version, the approved one too", async () => {
  const made = await createBudget(ctx.orgA, OWNER, newBudget(tables.a, { title: "V1" }));
  assert.ok(made.ok);
  await prisma.budgetVersion.updateMany({
    where: { budgetId: made.id, organizationId: ctx.orgA },
    data: { status: "APPROVED", approvedAt: new Date() },
  });
  assert.deepEqual(await updateBudgetHeader(ctx.orgA, OWNER, made.id, 0, header({ title: "X" })), {
    ok: false,
    error: "no_draft",
  });
  await prisma.budgetVersion.create({
    data: { organizationId: ctx.orgA, budgetId: made.id, number: 2, sinapiTableId: tables.a, bdi: "25", tax: "8.65" },
  });
  assert.deepEqual(await updateBudgetHeader(ctx.orgA, OWNER, made.id, 0, header({ title: "Título novo", bdi: 12 })), {
    ok: true,
    version: 1,
  });
  const detail = await getBudget(ctx.orgA, made.id, true);
  assert.equal(detail?.title, "Título novo");
  const [v2, v1] = detail?.versions ?? [];
  assert.deepEqual([v2?.number, v2?.status, v2?.bdi], [2, "DRAFT", "12.00"]);
  assert.deepEqual([v1?.number, v1?.status, v1?.bdi], [1, "APPROVED", "25.00"], "the approved version keeps its BDI");
  assert.equal(detail?.draft?.number, 2);
});

check("budget client on edit: without the CRM the stored links stay; a removed link reads 'removed', never breaks", async () => {
  const mine = await crmOf(ctx.orgA);
  const made = await createBudget(
    ctx.orgA,
    OWNER,
    newBudget(tables.a, { companyId: mine.company, opportunityId: mine.opportunity }),
  );
  assert.ok(made.ok);
  const member = { userId: "check-member", crm: false };
  assert.deepEqual(await updateBudgetHeader(ctx.orgA, member, made.id, 0, header({ companyId: mine.company })), {
    ok: false,
    error: "invalid_client",
  });
  assert.deepEqual(await updateBudgetHeader(ctx.orgA, member, made.id, 0, header({ title: "Sem CRM" })), {
    ok: true,
    version: 1,
  });
  const kept = await prisma.budget.findFirst({ where: { id: made.id, organizationId: ctx.orgA } });
  assert.deepEqual([kept?.title, kept?.companyId, kept?.opportunityId], ["Sem CRM", mine.company, mine.opportunity]);
  await prisma.opportunity.deleteMany({ where: { id: mine.opportunity, organizationId: ctx.orgA } });
  await prisma.company.deleteMany({ where: { id: mine.company, organizationId: ctx.orgA } });
  const detail = await getBudget(ctx.orgA, made.id, true);
  assert.deepEqual(detail?.opportunity, { id: mine.opportunity, removed: true });
  assert.deepEqual(detail?.company, { id: mine.company, removed: true });
  const listed = (await listBudgets(ctx.orgA, true)).find((r) => r.id === made.id);
  assert.deepEqual(listed?.client, { kind: "removed", what: "company" });
  assert.deepEqual((await listBudgets(ctx.orgA, false)).find((r) => r.id === made.id)?.client, { kind: "crm" });
  assert.equal((await getBudget(ctx.orgA, made.id, false))?.crmHidden, true);
});

check("budget defaults: 0 and 0 without a row; saved with the upload's last choice in one row, never a P2002 out", async () => {
  const org = ctx.orgB;
  await prisma.budgetSettings.deleteMany({ where: { organizationId: org } });
  assert.deepEqual(await getBudgetDefaults(org), { bdi: "0.00", tax: "0.00" });
  await Promise.all([
    saveBudgetDefaults(org, { bdi: "22.50", tax: "6.00" }),
    saveLastChoice(org, ["SP"], ["ONERADO"]),
  ]);
  assert.equal(await prisma.budgetSettings.count({ where: { organizationId: org } }), 1);
  await saveLastChoice(org, ["RJ"], ["DESONERADO"]);
  assert.deepEqual(
    await getBudgetDefaults(org),
    { bdi: "22.50", tax: "6.00" },
    "the upload's choice keeps the defaults",
  );
  await saveBudgetDefaults(org, { bdi: "0.00", tax: "50.00" });
  const row = await prisma.budgetSettings.findFirst({ where: { organizationId: org } });
  assert.deepEqual([row?.lastUfs, row?.bdi.toFixed(2), row?.tax.toFixed(2)], [["RJ"], "0.00", "50.00"]);
});

check("budget queries: the list and the detail of one company never show another's", async () => {
  const august = new Date("2026-08-10T15:00:00Z");
  const made = await createBudget(ctx.orgB, OWNER, newBudget(tables.b, { title: "Da B" }), august);
  assert.ok(made.ok);
  assert.equal(made.code, "0001/26", "the number is per company");
  assert.equal(await getBudget(ctx.orgA, made.id, true), null);
  assert.ok(!(await listBudgets(ctx.orgA, true)).some((r) => r.id === made.id));
  const listB = await listBudgets(ctx.orgB, true);
  assert.deepEqual(
    listB.map((r) => [
      r.code,
      r.title,
      r.table.uf,
      r.table.regime,
      r.latest.number,
      r.latest.status,
      r.latest.totalPrice,
    ]),
    [["0001/26", "Da B", "SP", "ONERADO", 1, "DRAFT", "0.00"]],
  );
});

check("nodes: stages and SINAPI services; name, unit and cost come from the table; the totals by group and version", async () => {
  const { versionId } = await draftOn(tables.a);
  let v = 0;
  const step = async (r: Promise<{ ok: boolean; version?: number }>) => {
    const out = await r;
    assert.ok(out.ok, JSON.stringify(out));
    v = out.version!;
  };
  await step(addGroup(ctx.orgA, versionId, v, g(null, "Fundação")));
  const fund = (await nodesOf(versionId)).get("Fundação")!;
  await step(addGroup(ctx.orgA, versionId, v, g(fund.id, "Sapatas")));
  const sap = (await nodesOf(versionId)).get("Sapatas")!;
  await step(addService(ctx.orgA, versionId, v, svc(sap.id, "COMPOSITION", "2001", 2.5)));
  await step(addService(ctx.orgA, versionId, v, svc(fund.id, "INPUT", "1005", 4)));
  await step(addService(ctx.orgA, versionId, v, svc(sap.id, "COMPOSITION", "2004", 1)));
  assert.equal(v, 5, "every write raised the version once");
  const by = await nodesOf(versionId);
  const c2001 = by.get("COMPOSICAO SINTETICA 2001")!;
  assert.deepEqual([c2001.unit, c2001.depth, c2001.unitCost?.toFixed(2), c2001.noCost], ["M2", 3, SPC("2001").toFixed(2), false]);
  assert.equal(by.get("INSUMO SINTETICO 1005")?.unitCost?.toFixed(2), SP("1005")!.toFixed(2));
  const c2004 = by.get("COMPOSICAO SINTETICA 2004 SEM CUSTO")!;
  assert.deepEqual([c2004.unitCost, c2004.noCost, c2004.unitPrice], [null, true, null], "1999 has no price: 'sem custo'");
  const l1 = lineMoney(toD("2.5"), toD(SPC("2001")), toD("25"), toD("8.65"));
  const l2 = lineMoney(toD("4"), toD(SP("1005")!), toD("25"), toD("8.65"));
  assert.equal(c2001.totalPrice.toFixed(2), l1.totalPrice.toFixed(2));
  assert.equal(by.get("Sapatas")?.totalPrice.toFixed(2), l1.totalPrice.toFixed(2), "the line without cost adds 0");
  assert.equal(by.get("Fundação")?.totalCost.toFixed(2), l1.totalCost.plus(l2.totalCost).toFixed(2));
  const version = await prisma.budgetVersion.findFirst({ where: { id: versionId, organizationId: ctx.orgA } });
  assert.equal(version?.totalPrice.toFixed(2), l1.totalPrice.plus(l2.totalPrice).toFixed(2));
  const tree = await getBudgetTree(ctx.orgA, versionId);
  assert.deepEqual(
    tree?.nodes.map((n) => `${n.depth}:${n.name}`),
    ["1:Fundação", "2:Sapatas", "3:COMPOSICAO SINTETICA 2001", "3:COMPOSICAO SINTETICA 2004 SEM CUSTO", "2:INSUMO SINTETICO 1005"],
  );
  assert.equal(tree?.nodes.find((n) => n.name === "Sapatas")?.noCostBelow, 1);
  assert.equal(tree?.summary.noCost, 1);
  assert.equal(tree?.version, 5);
});

check("nodes: groups to level 4 and services to 5, inside a group; a parent of another version or company is not_found", async () => {
  const { versionId } = await draftOn(tables.a);
  let v = 0;
  let parent: string | null = null;
  for (const name of ["L1", "L2", "L3", "L4"]) {
    const r = await addGroup(ctx.orgA, versionId, v, g(parent, name));
    assert.ok(r.ok);
    v = r.version;
    parent = (await nodesOf(versionId)).get(name)!.id;
  }
  assert.deepEqual(await addGroup(ctx.orgA, versionId, v, g(parent, "L5")), { ok: false, error: "too_deep" });
  const deep = await addService(ctx.orgA, versionId, v, svc(parent!, "COMPOSITION", "2002", 1));
  assert.ok(deep.ok, "a service at level 5");
  v = deep.version;
  const service = (await nodesOf(versionId)).get("COMPOSICAO SINTETICA 2002")!;
  assert.deepEqual(await addService(ctx.orgA, versionId, v, svc(service.id, "INPUT", "1001", 1)), {
    ok: false,
    error: "not_found",
  });
  const other = await draftOn(tables.a);
  const r1 = await addGroup(ctx.orgA, other.versionId, 0, g(null, "Outra"));
  assert.ok(r1.ok);
  const otherGroup = (await nodesOf(other.versionId)).get("Outra")!;
  assert.deepEqual(await addService(ctx.orgA, versionId, v, svc(otherGroup.id, "INPUT", "1001", 1)), {
    ok: false,
    error: "not_found",
  });
  assert.deepEqual(await addGroup(ctx.orgB, versionId, v, g(null, "Da B")), { ok: false, error: "not_found" });
  assert.deepEqual(await addService(ctx.orgA, versionId, v, svc(parent!, "COMPOSITION", "9999", 1)), {
    ok: false,
    error: "not_in_table",
  });
  const after = await prisma.budgetVersion.findFirst({ where: { id: versionId, organizationId: ctx.orgA } });
  assert.equal(after?.version, v, "the refused writes rolled the version back");
});

check("nodes: a stale version is conflict and writes nothing; an approved version is no_draft", async () => {
  const { versionId } = await draftOn(tables.a);
  assert.ok((await addGroup(ctx.orgA, versionId, 0, g(null, "A"))).ok);
  assert.deepEqual(await addGroup(ctx.orgA, versionId, 0, g(null, "B")), { ok: false, error: "conflict" });
  assert.equal((await nodesOf(versionId)).has("B"), false);
  await prisma.budgetVersion.updateMany({ where: { id: versionId, organizationId: ctx.orgA }, data: { status: "APPROVED" } });
  assert.deepEqual(await addGroup(ctx.orgA, versionId, 1, g(null, "C")), { ok: false, error: "no_draft" });
});

check("nodes: the photo — a table price changed after the line went in never moves it; only adding reads the table", async () => {
  const { versionId } = await draftOn(tables.a);
  let r = await addGroup(ctx.orgA, versionId, 0, g(null, "G"));
  assert.ok(r.ok);
  const gid = (await nodesOf(versionId)).get("G")!.id;
  r = await addService(ctx.orgA, versionId, r.version, svc(gid, "COMPOSITION", "2003", 1));
  assert.ok(r.ok);
  const where = { organizationId: ctx.orgA, tableId: tables.a, kind: "COMPOSITION" as const, code: "2003" };
  await prisma.sinapiPrice.updateMany({ where, data: { value: "999.99" } });
  try {
    const line = (await nodesOf(versionId)).get("COMPOSICAO SINTETICA 2003")!;
    r = await updateNode(ctx.orgA, versionId, r.version, line.id, nodeEditSchema.parse({ quantity: 2 }));
    assert.ok(r.ok);
    const kept = (await nodesOf(versionId)).get("COMPOSICAO SINTETICA 2003")!;
    assert.equal(kept.unitCost?.toFixed(2), SPC("2003").toFixed(2), "the stored unit cost, not the new table price");
    assert.equal(kept.totalCost.toFixed(2), money(toD(SPC("2003")).times(2)).toFixed(2));
    r = await addService(ctx.orgA, versionId, r.version, svc(gid, "COMPOSITION", "2003", 1));
    assert.ok(r.ok);
    const lines = await prisma.budgetNode.findMany({ where: { versionId, organizationId: ctx.orgA, code: "2003" } });
    assert.deepEqual(lines.map((l) => l.unitCost?.toFixed(2)).sort(), [SPC("2003").toFixed(2), "999.99"].sort());
  } finally {
    await prisma.sinapiPrice.updateMany({ where, data: { value: SPC("2003").toFixed(2) } });
  }
});

check("nodes: edits by kind; up and down swap with the sibling; deleting a group takes its children and its totals", async () => {
  const { versionId } = await draftOn(tables.a);
  let r = await addGroup(ctx.orgA, versionId, 0, g(null, "G"));
  assert.ok(r.ok);
  const gid = (await nodesOf(versionId)).get("G")!.id;
  r = await addFreeItem(ctx.orgA, versionId, r.version, free(gid, "Projeto", 0, 1));
  assert.ok(r.ok);
  r = await addService(ctx.orgA, versionId, r.version, svc(gid, "INPUT", "1001", 3));
  assert.ok(r.ok);
  const by = await nodesOf(versionId);
  const projeto = by.get("Projeto")!;
  const input = by.get("INSUMO SINTETICO 1001")!;
  assert.equal(projeto.unitCost?.toFixed(2), "0.00", "a free item at 0 stays in the draft");
  r = await updateNode(ctx.orgA, versionId, r.version, projeto.id, nodeEditSchema.parse({ unitCost: 1500, name: "Projeto executivo" }));
  assert.ok(r.ok);
  assert.deepEqual(await updateNode(ctx.orgA, versionId, r.version, input.id, nodeEditSchema.parse({ name: "x" })), {
    ok: false,
    error: "invalid",
  });
  assert.deepEqual(await updateNode(ctx.orgA, versionId, r.version, gid, nodeEditSchema.parse({ quantity: 1 })), {
    ok: false,
    error: "invalid",
  });
  r = await moveNode(ctx.orgA, versionId, r.version, input.id, "up");
  assert.ok(r.ok);
  const order = (await getBudgetTree(ctx.orgA, versionId))!.nodes.map((n) => n.name);
  assert.deepEqual(order, ["G", "INSUMO SINTETICO 1001", "Projeto executivo"]);
  const before = await prisma.budgetVersion.findFirst({ where: { id: versionId, organizationId: ctx.orgA } });
  assert.ok(before && before.totalCost.gt(0));
  r = await deleteNode(ctx.orgA, versionId, r.version, gid);
  assert.ok(r.ok);
  assert.equal(await prisma.budgetNode.count({ where: { versionId, organizationId: ctx.orgA } }), 0);
  const after = await prisma.budgetVersion.findFirst({ where: { id: versionId, organizationId: ctx.orgA } });
  assert.deepEqual([after?.totalCost.toFixed(2), after?.totalPrice.toFixed(2)], ["0.00", "0.00"]);
});

check("nodes: too_many at 5.000 and too_large past the column, both undone (version and rows)", async () => {
  const { versionId } = await draftOn(tables.a);
  await prisma.budgetNode.createMany({
    data: Array.from({ length: 4999 }, (_, i) => ({
      organizationId: ctx.orgA,
      versionId,
      position: i + 1,
      depth: 1,
      kind: "GROUP" as const,
      name: `G${i + 1}`,
    })),
  });
  const r = await addGroup(ctx.orgA, versionId, 0, g(null, "the 5.000th"));
  assert.ok(r.ok);
  assert.deepEqual(await addGroup(ctx.orgA, versionId, r.version, g(null, "the 5.001st")), { ok: false, error: "too_many" });
  const big = await draftOn(tables.a);
  const b1 = await addGroup(ctx.orgA, big.versionId, 0, g(null, "G"));
  assert.ok(b1.ok);
  const gid = (await nodesOf(big.versionId)).get("G")!.id;
  assert.deepEqual(await addFreeItem(ctx.orgA, big.versionId, b1.version, free(gid, "Grande", 999_999_999.99, 9_999_999.999)), {
    ok: false,
    error: "too_large",
  });
  assert.equal((await nodesOf(big.versionId)).has("Grande"), false);
  const v = await prisma.budgetVersion.findFirst({ where: { id: big.versionId, organizationId: ctx.orgA } });
  assert.equal(v?.version, b1.version);
});

check("header: BDI and taxes recompute every line's PU and price from the stored costs, in one statement", async () => {
  const { budgetId, versionId } = await draftOn(tables.a);
  let r = await addGroup(ctx.orgA, versionId, 0, g(null, "G"));
  assert.ok(r.ok);
  const gid = (await nodesOf(versionId)).get("G")!.id;
  for (const code of ["2001", "2002", "2003"]) {
    r = await addService(ctx.orgA, versionId, r.version, svc(gid, "COMPOSITION", code, 1.5));
    assert.ok(r.ok);
  }
  const h = await updateBudgetHeader(ctx.orgA, OWNER, budgetId, r.version, header({ bdi: 30, tax: 10 }));
  assert.ok(h.ok);
  const lines = await prisma.budgetNode.findMany({ where: { versionId, organizationId: ctx.orgA, kind: "COMPOSITION" } });
  for (const l of lines) {
    const m = lineMoney(toD("1.5"), toD(l.unitCost!), toD("30"), toD("10"));
    assert.deepEqual([l.unitPrice?.toFixed(2), l.totalPrice.toFixed(2)], [m.unitPrice?.toFixed(2), m.totalPrice.toFixed(2)]);
  }
  const sum = lines.reduce((s, l) => s.plus(toD(l.totalPrice)), toD(0));
  const version = await prisma.budgetVersion.findFirst({ where: { id: versionId, organizationId: ctx.orgA } });
  assert.equal(version?.totalPrice.toFixed(2), sum.toFixed(2));
});

check("nodes: the one-statement write counts its rows: another version's or company's node is refused, rolled back", async () => {
  const mine = await draftOn(tables.a);
  const r = await addGroup(ctx.orgA, mine.versionId, 0, g(null, "Minha"));
  assert.ok(r.ok);
  const theirs = await draftOn(tables.b, ctx.orgB);
  const rb = await addGroup(ctx.orgB, theirs.versionId, 0, g(null, "Da B"));
  assert.ok(rb.ok);
  const theirNode = (await nodesOf(theirs.versionId, ctx.orgB)).get("Da B")!;
  const row = { id: theirNode.id, unitCost: null, noCost: false, unitPrice: null, totalCost: toD("1"), totalPrice: toD("1") };
  await assert.rejects(
    prisma.$transaction((tx) => writeNodeMoney(tx, ctx.orgA, mine.versionId, [row])),
    BudgetWriteMismatch,
  );
  await assert.rejects(
    prisma.$transaction((tx) => writeNodeMoney(tx, ctx.orgB, mine.versionId, [row])),
    BudgetWriteMismatch,
    "the right company but another version",
  );
  const still = await prisma.budgetNode.findFirst({ where: { id: theirNode.id, organizationId: ctx.orgB } });
  assert.equal(still?.totalCost.toFixed(2), "0.00");
  const mineNode = (await nodesOf(mine.versionId)).get("Minha")!;
  assert.deepEqual(await deleteNode(ctx.orgA, theirs.versionId, 0, mineNode.id), { ok: false, error: "not_found" });
  assert.deepEqual(await deleteNode(ctx.orgA, mine.versionId, r.version, theirNode.id), { ok: false, error: "not_found" });
});

check("pricing: a recipe cycle in the month loads without a loop, and the line stays 'sem custo' when it is exploded", async () => {
  const { versionId } = await draftOn(tables.a);
  const month = (await prisma.sinapiTable.findFirst({ where: { id: tables.a, organizationId: ctx.orgA } }))!.month;
  const importId = (await prisma.sinapiTable.findFirst({ where: { id: tables.a, organizationId: ctx.orgA } }))!.importId;
  // 2002 → 2001, and 2001 → 2002 is already in the fixture: a cycle, only in this month of company A.
  const extra = await prisma.sinapiRecipeLine.create({
    data: { organizationId: ctx.orgA, month, compositionCode: "2002", position: 99, kind: "COMPOSITION", itemCode: "2001", coefficient: "1", importId },
  });
  try {
    await prisma.budgetInputPrice.create({ data: { organizationId: ctx.orgA, versionId, code: "1001", price: "50.00" } });
    let r = await addGroup(ctx.orgA, versionId, 0, g(null, "G"));
    assert.ok(r.ok);
    const gid = (await nodesOf(versionId)).get("G")!.id;
    r = await addService(ctx.orgA, versionId, r.version, svc(gid, "COMPOSITION", "2001", 1));
    assert.ok(r.ok, "no loop");
    const line = (await nodesOf(versionId)).get("COMPOSICAO SINTETICA 2001")!;
    assert.deepEqual([line.unitCost, line.noCost], [null, true], "the cycle, exploded for the adjustment: 'sem custo'");
  } finally {
    await prisma.sinapiRecipeLine.deleteMany({ where: { id: extra.id, organizationId: ctx.orgA } });
  }
});

check("nodes: a node of ANOTHER DRAFT of the same company is not_found for update, move and delete, and stays intact (P7)", async () => {
  const one = await draftOn(tables.a);
  const two = await draftOn(tables.a);
  const r1 = await addGroup(ctx.orgA, one.versionId, 0, g(null, "Do rascunho 1"));
  assert.ok(r1.ok);
  let r2 = await addGroup(ctx.orgA, two.versionId, 0, g(null, "Primeira"));
  assert.ok(r2.ok);
  r2 = await addGroup(ctx.orgA, two.versionId, r2.version, g(null, "Segunda"));
  assert.ok(r2.ok);
  const theirs = (await nodesOf(two.versionId)).get("Segunda")!;
  const notFound = { ok: false, error: "not_found" };
  const edit = nodeEditSchema.parse({ name: "Mudado" });
  assert.deepEqual(await updateNode(ctx.orgA, one.versionId, r1.version, theirs.id, edit), notFound);
  assert.deepEqual(await moveNode(ctx.orgA, one.versionId, r1.version, theirs.id, "up"), notFound);
  assert.deepEqual(await moveNode(ctx.orgA, one.versionId, r1.version, theirs.id, "down"), notFound);
  assert.deepEqual(await deleteNode(ctx.orgA, one.versionId, r1.version, theirs.id), notFound);
  const after = (await nodesOf(two.versionId)).get("Segunda");
  assert.deepEqual([after?.name, after?.position], ["Segunda", 2], "the other draft's node: same name, same place, still there");
  const v1 = await prisma.budgetVersion.findFirst({ where: { id: one.versionId, organizationId: ctx.orgA } });
  assert.equal(v1?.version, r1.version, "the refused writes rolled the version back");
});

check("pricing: a composition reached at two depths (A → D and A → B → D) loads once; the exploded quantity is right (P3)", async () => {
  const { versionId } = await draftOn(tables.a);
  for (const [code, name] of [["5001", "LOSANGO A"], ["5002", "LOSANGO B"], ["5003", "LOSANGO D"]] as const) {
    await catalogItem(code, name, "COMPOSITION");
  }
  await catalogItem("5101", "INSUMO DO LOSANGO X", "INPUT");
  await catalogItem("5102", "INSUMO DO LOSANGO Y", "INPUT");
  await priceInA("COMPOSITION", "5001", "100.00");
  await priceInA("COMPOSITION", "5002", "20.00");
  await priceInA("COMPOSITION", "5003", "7.00");
  await priceInA("INPUT", "5101", "10.00");
  await priceInA("INPUT", "5102", "3.00");
  await recipeInA("5001", [["COMPOSITION", "5003", "2"], ["COMPOSITION", "5002", "3"]]);
  await recipeInA("5002", [["COMPOSITION", "5003", "0.5"]]);
  await recipeInA("5003", [["INPUT", "5101", "1.5"], ["INPUT", "5102", "4"]]);
  await prisma.budgetInputPrice.create({ data: { organizationId: ctx.orgA, versionId, code: "5101", price: "12.00" } });
  let r = await addGroup(ctx.orgA, versionId, 0, g(null, "G"));
  assert.ok(r.ok);
  const gid = (await nodesOf(versionId)).get("G")!.id;
  r = await addService(ctx.orgA, versionId, r.version, svc(gid, "COMPOSITION", "5001", 1));
  assert.ok(r.ok);
  // X in one A: 2 × 1,5 (A → D) + 3 × 0,5 × 1,5 (A → B → D) = 5,25; 100 + 5,25 × (12 − 10) = 110,50. D loaded twice
  // would double its lines: 10,5 × 2 → 121,00.
  assert.equal((await nodesOf(versionId)).get("LOSANGO A")?.unitCost?.toFixed(2), "110.50");
});

check("nodes: a SINAPI unit cost past Decimal(14,2) is too_large before the create, never Postgres' 22003 (P6)", async () => {
  const { versionId } = await draftOn(tables.a);
  await catalogItem("4001", "COMPOSICAO GIGANTE", "COMPOSITION");
  await catalogItem("4101", "INSUMO DA GIGANTE", "INPUT");
  await priceInA("COMPOSITION", "4001", "999999999999.99");
  await priceInA("INPUT", "4101", "1.00");
  await recipeInA("4001", [["INPUT", "4101", "1"]]);
  await prisma.budgetInputPrice.create({ data: { organizationId: ctx.orgA, versionId, code: "4101", price: "2.00" } });
  const r = await addGroup(ctx.orgA, versionId, 0, g(null, "G"));
  assert.ok(r.ok);
  const gid = (await nodesOf(versionId)).get("G")!.id;
  // 999.999.999.999,99 + 1 × (2 − 1) = 1.000.000.000.000,99: one digit past the column.
  assert.deepEqual(await addService(ctx.orgA, versionId, r.version, svc(gid, "COMPOSITION", "4001", 1)), {
    ok: false,
    error: "too_large",
  });
  assert.equal((await nodesOf(versionId)).has("COMPOSICAO GIGANTE"), false);
  const v = await prisma.budgetVersion.findFirst({ where: { id: versionId, organizationId: ctx.orgA } });
  assert.equal(v?.version, r.version, "rolled back");
});

check("search: by words without accents ('escavacao' finds 'ESCAVAÇÃO') and by code; 'sem custo' and 'sem preço' marked", async () => {
  const { versionId } = await draftOn(tables.a);
  await catalogItem("3001", "ESCAVAÇÃO MANUAL DE VALA", "COMPOSITION");
  await prisma.sinapiPrice.create({
    data: { organizationId: ctx.orgA, tableId: tables.a, kind: "COMPOSITION", code: "3001", value: "0" },
  });
  await catalogItem("1998", "CIMENTO PORTLAND", "INPUT");
  const hit = await searchSinapi(ctx.orgA, versionId, "escavacao", null);
  assert.deepEqual(hit?.map((h) => [h.code, h.noCost]), [["3001", true]], "published 0: 'sem custo'");
  assert.equal((await searchSinapi(ctx.orgA, versionId, "Escavação  vala", null))?.length, 1);
  const cement = await searchSinapi(ctx.orgA, versionId, "cimento", "INPUT");
  assert.deepEqual(cement?.map((h) => [h.code, h.cost, h.noCost]), [["1998", null, true]], "no price row: 'sem preço'");
  const byCode = await searchSinapi(ctx.orgA, versionId, "200", null);
  assert.deepEqual(byCode?.map((h) => h.code), ["2001", "2002", "2003", "2004"]);
  assert.deepEqual(byCode?.map((h) => h.noCost), [false, false, false, true]);
  assert.equal(byCode?.[0].cost, SPC("2001").toFixed(2));
  const inputs = await searchSinapi(ctx.orgA, versionId, "sintetico", "INPUT");
  assert.ok(inputs && inputs.length > 0 && inputs.every((h) => h.kind === "INPUT"));
});

check("search: % and _ are literal; 6 words at most; the first 30 in order, the 30th with its price; the version's month only", async () => {
  const { versionId } = await draftOn(tables.a);
  assert.deepEqual(await searchSinapi(ctx.orgA, versionId, "%", null), [], "a literal %, found in no description");
  assert.deepEqual(await searchSinapi(ctx.orgA, versionId, "_", null), []);
  // Written from 35 down to 1: the 30 are picked by the order, never by how the rows happen to lie on disk.
  for (let i = 35; i >= 1; i--) await catalogItem(`9${String(i).padStart(3, "0")}`, `ITEM DE LOTE ${i}`, "INPUT");
  await priceInA("INPUT", "9030", "12.34");
  await priceInA("INPUT", "9031", "56.78");
  const lot = await searchSinapi(ctx.orgA, versionId, "lote", null);
  assert.deepEqual(
    lot?.map((h) => h.code),
    Array.from({ length: 30 }, (_, i) => `9${String(i + 1).padStart(3, "0")}`),
  );
  assert.deepEqual([lot?.[29].cost, lot?.[29].noCost], ["12.34", false], "the last one inside the limit keeps its price");
  assert.ok(lot?.slice(0, 29).every((h) => h.cost === null && h.noCost));
  assert.equal(
    (await searchSinapi(ctx.orgA, versionId, "item de lote 35 item lote naoexiste", null))?.length,
    1,
    "the 7th word ('naoexiste', in no description) is dropped",
  );
  await catalogItem("3001", "ESCAVAÇÃO MANUAL DE VALA", "COMPOSITION", new Date("2026-05-01T00:00:00Z"));
  assert.equal((await searchSinapi(ctx.orgA, versionId, "3001", null))?.length, 1, "May's catalog is not the version's");
});

check("search: the table and the month come from the company's version; another company's version is null", async () => {
  const { versionId } = await draftOn(tables.a);
  assert.equal(await searchSinapi(ctx.orgB, versionId, "sintetica", null), null);
  assert.deepEqual(await searchSinapi(ctx.orgA, versionId, "   ", null), []);
});

check("search: the description that starts with the first word comes first, before (kind, code), inside the 30 too", async () => {
  const { versionId } = await draftOn(tables.a);
  await catalogItem("3101", "LOCACAO DE ESCAVADEIRA", "COMPOSITION");
  await catalogItem("3102", "ESCAVADEIRA HIDRAULICA", "COMPOSITION");
  await catalogItem("3103", "ESCAVADEIRA SOBRE ESTEIRA", "INPUT");
  // Before (kind, code) alone: the input first (the enum's order), then 3101 and 3102.
  const hits = await searchSinapi(ctx.orgA, versionId, "Escavadeira", null);
  assert.deepEqual(hits?.map((h) => h.code), ["3103", "3102", "3101"]);
  assert.deepEqual((await searchSinapi(ctx.orgA, versionId, "3101", null))?.map((h) => h.code), ["3101"], "the exact code");
  // 30 inputs that only contain the word, and one composition that starts with it: without the rule inside the
  // subquery, the 30 inputs fill the limit and the composition is cut.
  for (let i = 1; i <= 30; i++) await catalogItem(`32${String(i).padStart(2, "0")}`, `BOMBA DE RECALQUE ${i}`, "INPUT");
  await catalogItem("3299", "RECALQUE DE FUNDACAO", "COMPOSITION");
  const lot = await searchSinapi(ctx.orgA, versionId, "recalque", null);
  assert.equal(lot?.length, 30);
  assert.equal(lot?.[0].code, "3299");
  assert.deepEqual(
    lot?.slice(1).map((h) => h.code),
    Array.from({ length: 29 }, (_, i) => `32${String(i + 1).padStart(2, "0")}`),
    "then (kind, code)",
  );
});

check("input price: only the lines that use the input are repriced, to the cent; the photo of the others stays; back undoes it", async () => {
  const { versionId } = await draftOn(tables.a);
  let v = 0;
  const step = async (r: Promise<{ ok: boolean; version?: number; error?: string }>) => {
    const out = await r;
    assert.ok(out.ok, JSON.stringify(out));
    v = out.version!;
  };
  await step(addGroup(ctx.orgA, versionId, v, g(null, "G1")));
  await step(addGroup(ctx.orgA, versionId, v, g(null, "G2")));
  const groups = await nodesOf(versionId);
  await step(addService(ctx.orgA, versionId, v, svc(groups.get("G1")!.id, "COMPOSITION", "2001", 2)));
  await step(addService(ctx.orgA, versionId, v, svc(groups.get("G1")!.id, "COMPOSITION", "2003", 1)));
  await step(addService(ctx.orgA, versionId, v, svc(groups.get("G2")!.id, "INPUT", "1005", 4)));
  const before = await nodesOf(versionId);
  // The photo: 2003 does not use 1006; its table price moves after it went in, and the adjustment must not read it.
  const where = { organizationId: ctx.orgA, tableId: tables.a, kind: "COMPOSITION" as const, code: "2003" };
  await prisma.sinapiPrice.updateMany({ where, data: { value: (SPC("2003") + 1).toFixed(2) } });
  try {
    await step(setInputPrice(ctx.orgA, "check-owner", versionId, v, adj("1006", 30)));
  } finally {
    await prisma.sinapiPrice.updateMany({ where, data: { value: SPC("2003").toFixed(2) } });
  }
  const after = await nodesOf(versionId);
  // 2001 → 1006 at 25,5 per unit (level 1): 25,5 × (30 − Caixa).
  const want = money(toD(SPC("2001")).plus(toD("25.5").times(toD(30).minus(SP("1006")!))));
  assert.notEqual(want.toFixed(2), toD(SPC("2001")).toFixed(2), "the case moves the cost");
  const c2001 = after.get("COMPOSICAO SINTETICA 2001")!;
  assert.equal(c2001.unitCost?.toFixed(2), want.toFixed(2));
  assert.equal(c2001.totalCost.toFixed(2), money(want.times(2)).toFixed(2));
  const c2003 = after.get("COMPOSICAO SINTETICA 2003")!;
  assert.equal(c2003.unitCost?.toFixed(2), toD(SPC("2003")).toFixed(2), "2003 keeps its photo");
  for (const name of ["COMPOSICAO SINTETICA 2003", "INSUMO SINTETICO 1005", "G2"]) {
    assert.equal(after.get(name)?.updatedAt.getTime(), before.get(name)?.updatedAt.getTime(), `${name}: not rewritten`);
  }
  assert.notEqual(after.get("G1")?.updatedAt.getTime(), before.get("G1")?.updatedAt.getTime(), "G1's totals moved");
  const row = await prisma.budgetInputPrice.findFirst({ where: { versionId, organizationId: ctx.orgA, code: "1006" } });
  assert.deepEqual([row?.price.toFixed(2), row?.updatedById], ["30.00", "check-owner"]);
  await assertPhoto(versionId);
  const version = await prisma.budgetVersion.findFirst({ where: { id: versionId, organizationId: ctx.orgA } });
  const lines = [...after.values()].filter((n) => n.kind !== "GROUP");
  assert.equal(version?.totalCost.toFixed(2), lines.reduce((s, n) => s.plus(toD(n.totalCost)), toD(0)).toFixed(2));

  await step(setInputPrice(ctx.orgA, "check-owner", versionId, v, adj("1006", 31.5)));
  assert.equal(await prisma.budgetInputPrice.count({ where: { versionId, organizationId: ctx.orgA } }), 1, "updated, not added");
  await step(resetInputPrice(ctx.orgA, versionId, v, "1006"));
  const back = await nodesOf(versionId);
  assert.equal(back.get("COMPOSICAO SINTETICA 2001")?.unitCost?.toFixed(2), toD(SPC("2001")).toFixed(2), "the published cost again");
  assert.equal(await prisma.budgetInputPrice.count({ where: { versionId, organizationId: ctx.orgA } }), 0);
  assert.deepEqual(await resetInputPrice(ctx.orgA, versionId, v, "1006"), { ok: false, error: "not_found" }, "nothing to undo");
  await assertPhoto(versionId);
});

check("input price: the missing price informed gives cost to the 'sem custo' composition and input; back, 'sem custo' again", async () => {
  const { versionId } = await draftOn(tables.a);
  let r = await addGroup(ctx.orgA, versionId, 0, g(null, "G"));
  assert.ok(r.ok);
  const gid = (await nodesOf(versionId)).get("G")!.id;
  r = await addService(ctx.orgA, versionId, r.version, svc(gid, "COMPOSITION", "2004", 3));
  assert.ok(r.ok);
  r = await addService(ctx.orgA, versionId, r.version, svc(gid, "INPUT", "1999", 2));
  assert.ok(r.ok, "the recipe-only input is in the catalog: it goes in 'sem custo'");
  assert.equal((await getBudgetTree(ctx.orgA, versionId))?.summary.noCost, 2);
  r = await setInputPrice(ctx.orgA, "check-owner", versionId, r.version, adj("1999", 3));
  assert.ok(r.ok, JSON.stringify(r));
  const by = await nodesOf(versionId);
  // 2004 (published 0) by its recipe: 2 × 1999 + 1 × 1004.
  const want = money(toD(2).times(3).plus(toD(SP("1004")!)));
  const c2004 = by.get("COMPOSICAO SINTETICA 2004 SEM CUSTO")!;
  assert.deepEqual([c2004.unitCost?.toFixed(2), c2004.noCost, c2004.totalCost.toFixed(2)], [want.toFixed(2), false, money(want.times(3)).toFixed(2)]);
  const i1999 = by.get("INSUMO SO DA RECEITA 1999")!;
  assert.deepEqual([i1999.unitCost?.toFixed(2), i1999.noCost, i1999.totalCost.toFixed(2)], ["3.00", false, "6.00"]);
  assert.equal((await getBudgetTree(ctx.orgA, versionId))?.summary.noCost, 0);
  await assertPhoto(versionId);
  r = await resetInputPrice(ctx.orgA, versionId, r.version, "1999");
  assert.ok(r.ok);
  const back = await nodesOf(versionId);
  for (const name of ["COMPOSICAO SINTETICA 2004 SEM CUSTO", "INSUMO SO DA RECEITA 1999"]) {
    const n = back.get(name)!;
    assert.deepEqual([n.unitCost, n.noCost, n.unitPrice, n.totalCost.toFixed(2)], [null, true, null, "0.00"], name);
  }
  assert.equal((await getBudgetTree(ctx.orgA, versionId))?.summary.noCost, 2);
});

check("input price: conflict, not_in_table, another company's version, too_large and no_draft, each refused and undone", async () => {
  const { versionId } = await draftOn(tables.a);
  let r = await addGroup(ctx.orgA, versionId, 0, g(null, "G"));
  assert.ok(r.ok);
  const gid = (await nodesOf(versionId)).get("G")!.id;
  await catalogItem("4002", "COMPOSICAO QUASE GIGANTE", "COMPOSITION");
  await catalogItem("4102", "INSUMO DA QUASE GIGANTE", "INPUT");
  await priceInA("COMPOSITION", "4002", "999999999.00");
  await priceInA("INPUT", "4102", "1.00");
  await recipeInA("4002", [["INPUT", "4102", "1000"]]);
  r = await addService(ctx.orgA, versionId, r.version, svc(gid, "COMPOSITION", "4002", 1));
  assert.ok(r.ok, JSON.stringify(r));
  const v = r.version;
  const none = async () => prisma.budgetInputPrice.count({ where: { versionId, organizationId: ctx.orgA } });
  assert.deepEqual(await setInputPrice(ctx.orgA, "u", versionId, v - 1, adj("1001", 5)), { ok: false, error: "conflict" });
  assert.deepEqual(await setInputPrice(ctx.orgA, "u", versionId, v, adj("2001", 5)), { ok: false, error: "not_in_table" }, "a composition's code");
  assert.deepEqual(await setInputPrice(ctx.orgA, "u", versionId, v, adj("8888", 5)), { ok: false, error: "not_in_table" });
  assert.deepEqual(await setInputPrice(ctx.orgB, "u", versionId, v, adj("1001", 5)), { ok: false, error: "not_found" });
  assert.deepEqual(await resetInputPrice(ctx.orgB, versionId, v, "1001"), { ok: false, error: "not_found" });
  // 999.999.999,00 + 1.000 × (999.999.999,99 − 1,00): past Decimal(14,2).
  assert.deepEqual(await setInputPrice(ctx.orgA, "u", versionId, v, adj("4102", 999_999_999.99)), { ok: false, error: "too_large" });
  assert.equal(await none(), 0, "every refusal left no adjustment");
  const line = (await nodesOf(versionId)).get("COMPOSICAO QUASE GIGANTE")!;
  assert.equal(line.unitCost?.toFixed(2), "999999999.00", "the line is untouched");
  const row = await prisma.budgetVersion.findFirst({ where: { id: versionId, organizationId: ctx.orgA } });
  assert.equal(row?.version, v, "the version rolled back");
  await prisma.budgetVersion.updateMany({ where: { id: versionId, organizationId: ctx.orgA }, data: { status: "APPROVED" } });
  assert.deepEqual(await setInputPrice(ctx.orgA, "u", versionId, v, adj("1001", 5)), { ok: false, error: "no_draft" });
  assert.deepEqual(await resetInputPrice(ctx.orgA, versionId, v, "1001"), { ok: false, error: "no_draft" });
});

check("inputs: the list sums the exploded recipes and the direct inputs; without price first; the adjusted one kept", async () => {
  const { versionId } = await draftOn(tables.a);
  let v = 0;
  const step = async (r: Promise<{ ok: boolean; version?: number; error?: string }>) => {
    const out = await r;
    assert.ok(out.ok, JSON.stringify(out));
    v = out.version!;
  };
  await step(addGroup(ctx.orgA, versionId, v, g(null, "G")));
  const gid = (await nodesOf(versionId)).get("G")!.id;
  await step(addService(ctx.orgA, versionId, v, svc(gid, "COMPOSITION", "2003", 2)));
  await step(addService(ctx.orgA, versionId, v, svc(gid, "COMPOSITION", "2004", 1)));
  await step(addService(ctx.orgA, versionId, v, svc(gid, "INPUT", "1005", 4)));
  await step(addService(ctx.orgA, versionId, v, svc(gid, "INPUT", "1003", 3)));
  await step(addFreeItem(ctx.orgA, versionId, v, free(gid, "Projeto", 100, 1)));
  await step(setInputPrice(ctx.orgA, "check-owner", versionId, v, adj("1006", 9))); // used by no line
  const list = await getBudgetInputs(ctx.orgA, versionId);
  assert.ok(list);
  const row = (code: string) => list.rows.find((r) => r.code === code)!;
  assert.deepEqual(list.rows.map((r) => r.code).sort(), ["1001", "1002", "1003", "1004", "1005", "1006", "1999"], "no free item, once each");
  assert.equal(list.rows[0].code, "1999", "without a price, first");
  assert.deepEqual(
    [row("1999").quantity, row("1999").caixa, row("1999").price, row("1999").description, row("1999").unit],
    ["2", null, null, "INSUMO SO DA RECEITA 1999", "M"],
  );
  // 1005: 2 × 0,6 (inside 2003) + 4 (the direct line).
  assert.deepEqual([row("1005").quantity, row("1005").caixa, row("1005").adjusted], ["5.2", SP("1005")!.toFixed(2), false]);
  assert.equal(row("1001").quantity, "0.10912345", "2 × 0,05 × 1,0912345 (2003 → 2002 → 1001)");
  assert.deepEqual(
    [row("1003").quantity, row("1003").caixa, row("1003").price],
    ["3", SP("1003")!.toFixed(2), SP("1003")!.toFixed(2)],
    "a direct input no recipe reaches: its Caixa price from the direct line",
  );
  assert.deepEqual(
    [row("1006").quantity, row("1006").caixa, row("1006").price, row("1006").adjusted, row("1006").value],
    ["0", SP("1006")!.toFixed(2), "9.00", true, "0.00"],
    "adjusted and unused: shown, with the Caixa's price",
  );
  const values = list.rows.filter((r) => r.value !== null).map((r) => toD(r.value!));
  assert.ok(values.every((x, i) => i === 0 || values[i - 1].gte(x)), "by value, the largest first");
  assert.equal(list.unexploded, 0);
  assert.equal(await getBudgetInputs(ctx.orgB, versionId), null, "another company's version");
});

check("versions: a new version copies the version's fields, every column of every node (the parent by the map) and the adjusted prices (A1)", async () => {
  const { budgetId, versionId, version, sub } = await approvableDraft();
  let v = version;
  const ok = (r: { ok: true; version: number } | { ok: false; error: string }) => {
    assert.ok(r.ok, JSON.stringify(r));
    v = r.version;
  };
  ok(await addService(ctx.orgA, versionId, v, svc(sub, "COMPOSITION", "2003", 2)));
  ok(await addService(ctx.orgA, versionId, v, svc(sub, "INPUT", "1003", 3)));
  ok(await addFreeItem(ctx.orgA, versionId, v, free(sub, "Projeto", 100, 1)));
  ok(await setInputPrice(ctx.orgA, "check-owner", versionId, v, adj("1001", 7.5)));
  // A true in each flag, so a column the copy forgets (and leaves at its default) shows: marked by hand, because the
  // copy reads what is stored, never the table.
  await prisma.budgetNode.updateMany({ where: { versionId, organizationId: ctx.orgA, code: "1003" }, data: { notFound: true } });
  await prisma.budgetNode.updateMany({ where: { versionId, organizationId: ctx.orgA, code: "2003" }, data: { noCost: true } });
  await prisma.budgetVersion.updateMany({
    where: { id: versionId, organizationId: ctx.orgA },
    data: { status: "APPROVED", approvedById: "check-owner", approvedAt: new Date() },
  });
  const made = await newVersion(ctx.orgA, "check-other", budgetId);
  assert.ok(made.ok, JSON.stringify(made));
  assert.equal(made.number, 2);
  const one = (id: string) => prisma.budgetVersion.findFirstOrThrow({ where: { id, organizationId: ctx.orgA } });
  const [src, dst] = [await one(versionId), await one(made.versionId)];
  for (const f of ["sinapiTableId", "bdi", "tax", "totalCost", "totalPrice", "budgetId", "organizationId"] as const) {
    assert.equal(String(dst[f]), String(src[f]), `version.${f}`);
  }
  assert.deepEqual([dst.status, dst.version, dst.approvedById, dst.approvedAt, dst.createdById], ["DRAFT", 0, null, null, "check-other"]);
  const columns = (
    await prisma.$queryRaw<{ column_name: string }[]>`
      SELECT column_name::text AS column_name FROM information_schema.columns
       WHERE table_schema = current_schema() AND table_name = 'budget_nodes'`
  ).map((c) => c.column_name);
  const compared = columns.filter((c) => !["id", "versionId", "parentId", "createdAt", "updatedAt"].includes(c));
  assert.ok(compared.includes("notFound") && compared.includes("unitPrice") && compared.includes("organizationId"), "read from the database");
  type Row = Record<string, unknown> & { id: string; parentId: string | null; position: number };
  const rows = async (id: string) =>
    (await prisma.budgetNode.findMany({ where: { versionId: id, organizationId: ctx.orgA } })) as unknown as Row[];
  // The same tree: a node's key is its parent's key and its position.
  const keyed = (list: Row[]) => {
    const byId = new Map(list.map((r) => [r.id, r]));
    const key = (r: Row): string => (r.parentId ? `${key(byId.get(r.parentId)!)}/` : "") + r.position;
    return new Map(list.map((r) => [key(r), r]));
  };
  const [a, b] = [keyed(await rows(versionId)), keyed(await rows(made.versionId))];
  assert.equal(b.size, a.size);
  assert.equal(a.size, 6, "3 levels: the stage, the sub-stage and four lines");
  const shown = (x: unknown) => (x === null || typeof x !== "object" ? x : String(x));
  for (const [k, r] of a) {
    const c = b.get(k);
    assert.ok(c, `node ${k} copied`);
    for (const col of compared) assert.equal(shown(c[col]), shown(r[col]), `${k}.${col}`);
    assert.notEqual(c.id, r.id, `${k}: a new id`);
    if (r.parentId === null) assert.equal(c.parentId, null, `${k}: a root stays a root`);
    else assert.equal(c.parentId, b.get(k.slice(0, k.lastIndexOf("/")))!.id, `${k}: the parent remapped`);
  }
  const prices = async (id: string) =>
    (await prisma.budgetInputPrice.findMany({ where: { versionId: id, organizationId: ctx.orgA }, orderBy: { code: "asc" } })).map(
      (p) => [p.code, p.price.toFixed(2)],
    );
  assert.deepEqual(await prices(made.versionId), [["1001", "7.50"]], "the adjustment goes along (the 7c-3a's N1)");
  assert.deepEqual(await prices(versionId), [["1001", "7.50"]], "and stays in the source");
  assert.equal((await rows(versionId)).length, 6, "the source is untouched");
});

check("versions: a new version only without a draft (has_draft); another company's budget is not_found", async () => {
  const { budgetId } = await draftOn(tables.a);
  assert.deepEqual(await newVersion(ctx.orgA, "check-owner", budgetId), { ok: false, error: "has_draft" });
  assert.deepEqual(await newVersion(ctx.orgB, "check-owner", budgetId), { ok: false, error: "not_found" });
  assert.equal(await prisma.budgetVersion.count({ where: { budgetId, organizationId: ctx.orgA } }), 1);
});

check("versions: a new version waits for the budget's lock and then sees the other draft: never two drafts (D1)", async () => {
  const { budgetId, versionId } = await draftOn(tables.a);
  await prisma.budgetVersion.updateMany({ where: { id: versionId, organizationId: ctx.orgA }, data: { status: "APPROVED" } });
  // Number 9, not 2: without the lock, the new version must not block on the (budgetId, number) index either.
  const held = await holdingBudgetLock(budgetId, (tx) =>
    tx.budgetVersion.create({
      data: { organizationId: ctx.orgA, budgetId, number: 9, sinapiTableId: tables.a, bdi: "25", tax: "8.65" },
    }),
  );
  const second = newVersion(ctx.orgA, "check-owner", budgetId);
  assert.equal(await stillPending(second), true, "the new version waits for the lock");
  held.release();
  await held.done;
  assert.deepEqual(await second, { ok: false, error: "has_draft" });
  assert.equal(await prisma.budgetVersion.count({ where: { budgetId, organizationId: ctx.orgA, status: "DRAFT" } }), 1);
});

check("approve: each blocker alone refuses and changes nothing; conflict; then APPROVED with who and when, and no write after (no_draft)", async () => {
  const d = await approvableDraft();
  let v = d.version;
  const ok = (r: { ok: true; version: number } | { ok: false; error: string }) => {
    assert.ok(r.ok, JSON.stringify(r));
    v = r.version;
  };
  const none = { noService: false, noCost: 0, notFound: 0, freeZero: 0, empty: null };
  const refused = async (blockers: object) => {
    assert.deepEqual(await approveVersion(ctx.orgA, "check-owner", d.budgetId, d.versionId, v), { ok: false, error: "blocked", blockers });
    const row = await prisma.budgetVersion.findFirstOrThrow({ where: { id: d.versionId, organizationId: ctx.orgA } });
    assert.deepEqual([row.status, row.version, row.approvedAt], ["DRAFT", v, null], "nothing changed");
  };
  const idOf = async (name: string) => (await nodesOf(d.versionId)).get(name)!.id;
  // The empty stage.
  ok(await addGroup(ctx.orgA, d.versionId, v, g(null, "Vazia")));
  await refused({ ...none, empty: { count: 1, first: "Vazia" } });
  ok(await deleteNode(ctx.orgA, d.versionId, v, await idOf("Vazia")));
  // "Sem custo": 2004 is published at 0 in the fixture.
  ok(await addService(ctx.orgA, d.versionId, v, svc(d.sub, "COMPOSITION", "2004", 1)));
  await refused({ ...none, noCost: 1 });
  ok(await deleteNode(ctx.orgA, d.versionId, v, await idOf("COMPOSICAO SINTETICA 2004 SEM CUSTO")));
  // The free item at 0.
  ok(await addFreeItem(ctx.orgA, d.versionId, v, free(d.sub, "Taxa", 0, 1)));
  await refused({ ...none, freeZero: 1 });
  ok(await deleteNode(ctx.orgA, d.versionId, v, await idOf("Taxa")));
  // "Não encontrado" (the 3b-2 marks it; here by hand, and back).
  const line = { versionId: d.versionId, organizationId: ctx.orgA, code: "2001" };
  const before = await prisma.budgetNode.findFirstOrThrow({ where: line });
  await prisma.budgetNode.updateMany({ where: line, data: { notFound: true, unitCost: null } });
  await refused({ ...none, notFound: 1 });
  await prisma.budgetNode.updateMany({ where: line, data: { notFound: false, unitCost: before.unitCost } });
  // A stale version, and another company.
  assert.deepEqual(await approveVersion(ctx.orgA, "check-owner", d.budgetId, d.versionId, v - 1), { ok: false, error: "conflict" });
  assert.deepEqual(await approveVersion(ctx.orgB, "check-owner", d.budgetId, d.versionId, v), { ok: false, error: "not_found" });
  // Approved: who, when, version + 1.
  assert.deepEqual(await approveVersion(ctx.orgA, "check-owner", d.budgetId, d.versionId, v), { ok: true });
  const row = await prisma.budgetVersion.findFirstOrThrow({ where: { id: d.versionId, organizationId: ctx.orgA } });
  assert.deepEqual([row.status, row.version, row.approvedById], ["APPROVED", v + 1, "check-owner"]);
  assert.ok(row.approvedAt);
  // Immutable.
  assert.deepEqual(await addGroup(ctx.orgA, d.versionId, v + 1, g(null, "Depois")), { ok: false, error: "no_draft" });
  assert.deepEqual(await approveVersion(ctx.orgA, "check-owner", d.budgetId, d.versionId, v + 1), { ok: false, error: "no_draft" });
  // No service at all: only a stage.
  const e = await draftOn(tables.a);
  assert.ok((await addGroup(ctx.orgA, e.versionId, 0, g(null, "Só etapa"))).ok);
  assert.deepEqual(await approveVersion(ctx.orgA, "check-owner", e.budgetId, e.versionId, 1), {
    ok: false,
    error: "blocked",
    blockers: { ...none, noService: true, empty: { count: 1, first: "Só etapa" } },
  });
});

check("approve and delete never cross (D1): each waits for the other's lock; the approved budget always stays", async () => {
  // A deletion holds the lock: the approval waits, then finds nothing.
  const a = await approvableDraft();
  const held = await holdingBudgetLock(a.budgetId, (tx) => tx.budget.deleteMany({ where: { id: a.budgetId, organizationId: ctx.orgA } }));
  const approving = approveVersion(ctx.orgA, "check-owner", a.budgetId, a.versionId, a.version);
  assert.equal(await stillPending(approving), true, "the approval waits for the lock");
  held.release();
  await held.done;
  assert.deepEqual(await approving, { ok: false, error: "not_found" });
  // An approval holds the lock: the deletion waits, then sees it approved and deletes nothing.
  const b = await approvableDraft();
  const held2 = await holdingBudgetLock(b.budgetId, (tx) =>
    tx.budgetVersion.updateMany({ where: { id: b.versionId, organizationId: ctx.orgA }, data: { status: "APPROVED" } }),
  );
  const deleting = deleteBudget(ctx.orgA, b.budgetId);
  assert.equal(await stillPending(deleting), true, "the deletion waits for the lock");
  held2.release();
  await held2.done;
  assert.deepEqual(await deleting, { ok: false, error: "approved" });
  assert.ok(await prisma.budget.findFirst({ where: { id: b.budgetId, organizationId: ctx.orgA } }), "the approved budget stays");
  assert.equal(await prisma.budgetNode.count({ where: { versionId: b.versionId, organizationId: ctx.orgA } }), 3);
});

check("versions: another company never waits for (nor holds) this budget's lock: each write answers not_found at once (A2)", async () => {
  // The auditor's ajuste 1: with the budget's lock held, the four writes from company B with A's budgetId answer
  // not_found without waiting. Without the findFirst before the lock, they would wait for A's lock (and, with it free,
  // hold it), and this case falls.
  const d = await approvableDraft();
  const held = await holdingBudgetLock(d.budgetId, async () => undefined);
  try {
    const calls = [
      newVersion(ctx.orgB, "check-owner", d.budgetId),
      approveVersion(ctx.orgB, "check-owner", d.budgetId, d.versionId, d.version),
      deleteDraft(ctx.orgB, d.budgetId, d.versionId, d.version),
      deleteBudget(ctx.orgB, d.budgetId),
    ];
    for (const [i, call] of calls.entries()) assert.equal(await stillPending(call), false, `write ${i} did not wait`);
    for (const call of calls) assert.deepEqual(await call, { ok: false, error: "not_found" });
  } finally {
    held.release();
    await held.done;
  }
  const row = await prisma.budgetVersion.findFirstOrThrow({ where: { id: d.versionId, organizationId: ctx.orgA } });
  assert.deepEqual([row.status, row.version], ["DRAFT", d.version], "company A's draft untouched");
});

check("delete the draft: only with an approved version (only_version), on its version (conflict), never the approved one (no_draft)", async () => {
  const d = await approvableDraft();
  assert.deepEqual(await deleteDraft(ctx.orgA, d.budgetId, d.versionId, d.version), { ok: false, error: "only_version" });
  assert.ok((await setInputPrice(ctx.orgA, "check-owner", d.versionId, d.version, adj("1001", 5))).ok);
  assert.deepEqual(await approveVersion(ctx.orgA, "check-owner", d.budgetId, d.versionId, d.version + 1), { ok: true });
  const made = await newVersion(ctx.orgA, "check-owner", d.budgetId);
  assert.ok(made.ok);
  assert.deepEqual(await deleteDraft(ctx.orgA, d.budgetId, d.versionId, d.version + 2), { ok: false, error: "no_draft" });
  assert.deepEqual(await deleteDraft(ctx.orgA, d.budgetId, made.versionId, 1), { ok: false, error: "conflict" });
  assert.deepEqual(await deleteDraft(ctx.orgB, d.budgetId, made.versionId, 0), { ok: false, error: "not_found" });
  assert.deepEqual(await deleteDraft(ctx.orgA, d.budgetId, made.versionId, 0), { ok: true });
  const where = (versionId: string) => ({ versionId, organizationId: ctx.orgA });
  assert.equal(await prisma.budgetVersion.count({ where: { id: made.versionId, organizationId: ctx.orgA } }), 0);
  assert.equal(await prisma.budgetNode.count({ where: where(made.versionId) }), 0, "its lines go");
  assert.equal(await prisma.budgetInputPrice.count({ where: where(made.versionId) }), 0, "and its adjustments");
  assert.equal(await prisma.budgetNode.count({ where: where(d.versionId) }), 3, "the approved version stays whole");
  assert.equal(await prisma.budgetInputPrice.count({ where: where(d.versionId) }), 1);
  const again = await newVersion(ctx.orgA, "check-owner", d.budgetId);
  assert.ok(again.ok);
  assert.equal(again.number, 2, "the deleted draft's number comes back");
});

check("delete a budget never approved: it leaves with its versions, lines and adjustments; approved is refused; the last number comes back, a middle one does not", async () => {
  const Y = new Date("2031-03-10T15:00:00Z");
  const make = async () => {
    const r = await createBudget(ctx.orgA, OWNER, newBudget(tables.a), Y);
    assert.ok(r.ok);
    return r;
  };
  const [first, middle, last] = [await make(), await make(), await make()];
  assert.deepEqual([first.code, middle.code, last.code], ["0001/31", "0002/31", "0003/31"]);
  const lastVersion = (await prisma.budgetVersion.findFirstOrThrow({ where: { budgetId: last.id, organizationId: ctx.orgA } })).id;
  assert.ok((await addGroup(ctx.orgA, lastVersion, 0, g(null, "Etapa"))).ok);
  assert.ok((await setInputPrice(ctx.orgA, "check-owner", lastVersion, 1, adj("1001", 5))).ok);
  assert.deepEqual(await deleteBudget(ctx.orgB, last.id), { ok: false, error: "not_found" });
  assert.deepEqual(await deleteBudget(ctx.orgA, last.id), { ok: true });
  assert.equal(await prisma.budget.count({ where: { id: last.id, organizationId: ctx.orgA } }), 0);
  assert.equal(await prisma.budgetVersion.count({ where: { id: lastVersion, organizationId: ctx.orgA } }), 0);
  assert.equal(await prisma.budgetNode.count({ where: { versionId: lastVersion, organizationId: ctx.orgA } }), 0);
  assert.equal(await prisma.budgetInputPrice.count({ where: { versionId: lastVersion, organizationId: ctx.orgA } }), 0);
  assert.ok(!(await listBudgets(ctx.orgA, false)).some((b) => b.id === last.id), "out of the list");
  assert.equal((await make()).code, "0003/31", "the last number of the year comes back");
  assert.deepEqual(await deleteBudget(ctx.orgA, middle.id), { ok: true });
  assert.equal((await make()).code, "0004/31", "a middle one stays vacant");
  const firstVersion = (await prisma.budgetVersion.findFirstOrThrow({ where: { budgetId: first.id, organizationId: ctx.orgA } })).id;
  await prisma.budgetVersion.updateMany({ where: { id: firstVersion, organizationId: ctx.orgA }, data: { status: "APPROVED" } });
  assert.deepEqual(await deleteBudget(ctx.orgA, first.id), { ok: false, error: "approved" });
  assert.equal(await prisma.budget.count({ where: { id: first.id, organizationId: ctx.orgA } }), 1);
});

check("an approved version reads as a tree (with position and notFound) and refuses every write (no_draft, A4)", async () => {
  const d = await approvableDraft();
  assert.deepEqual(await approveVersion(ctx.orgA, "check-owner", d.budgetId, d.versionId, d.version), { ok: true });
  const tree = await getBudgetTree(ctx.orgA, d.versionId);
  assert.equal(tree?.status, "APPROVED");
  assert.deepEqual(
    tree?.nodes.map((n) => [n.name, n.position, n.notFound]),
    [
      ["Etapa", 1, false],
      ["Subetapa", 1, false],
      ["COMPOSICAO SINTETICA 2001", 1, false],
    ],
  );
  const v = d.version + 1;
  const line = tree!.nodes[2].id;
  assert.deepEqual(await addService(ctx.orgA, d.versionId, v, svc(d.sub, "COMPOSITION", "2002", 1)), { ok: false, error: "no_draft" });
  assert.deepEqual(await updateNode(ctx.orgA, d.versionId, v, line, nodeEditSchema.parse({ quantity: 2 })), { ok: false, error: "no_draft" });
  assert.deepEqual(await deleteNode(ctx.orgA, d.versionId, v, line), { ok: false, error: "no_draft" });
  assert.deepEqual(await setInputPrice(ctx.orgA, "check-owner", d.versionId, v, adj("1001", 5)), { ok: false, error: "no_draft" });
});

check("search: the code in numeric order, also when picking the 30 (9000 before 10000, 10029 left out; D10)", async () => {
  const { versionId } = await draftOn(tables.a);
  // 31 items with a word no other case uses (the auditor's ajuste 2, like the 7c-3a's "lote"). As text, "10000" to
  // "10029" come before "9000" and take the 30 places; as a number, 9000 comes first and 10029 is left out. So the
  // inner ORDER BY (which 30) and the outer one (their order) each have a check that falls without length().
  for (let i = 0; i < 30; i++) await catalogItem(String(10_000 + i), `LOTEC ITEM ${i}`, "COMPOSITION");
  await catalogItem("9000", "LOTEC ITEM NOVE MIL", "COMPOSITION");
  const hits = await searchSinapi(ctx.orgA, versionId, "lotec", "COMPOSITION");
  assert.equal(hits?.length, 30);
  // The inner check first: without it, an inner mutation would fall on the outer one's message too.
  assert.ok(!hits?.some((h) => h.code === "10029"), "the largest number is the one left out (the inner ORDER BY)");
  assert.equal(hits?.[0].code, "9000", "the smallest number first (the outer ORDER BY)");
});

/** Plan 7c-3b-2: the month change. A raw ready table of company A in January 2027 (like the 7c-3a seed), its catalog,
 *  prices and recipes, and the same codes in June (table A). Codes 37xx and 47xx: only these cases use them. The
 *  compositions with a price have a recipe (of 4702): with adjustments in the version, the engine explodes it. The
 *  direct input 4701 is in no recipe, so its cost comes only from the line itself. */
const MOVE_MONTH = new Date("2027-01-01T00:00:00Z");
const MOVER = "check-owner";
let september: Promise<string> | null = null;
async function rawTable(month: Date, ready: boolean, org = ctx.orgA) {
  const imp = await prisma.sinapiImport.create({
    data: { organizationId: org, month, ufs: ["SP"], regimes: ["ONERADO"], status: "READY" },
  });
  return prisma.sinapiTable.create({
    data: { organizationId: org, month, uf: "SP", regime: "ONERADO", importId: imp.id, ready },
    select: { id: true, importId: true },
  });
}
function monthPair(): Promise<string> {
  september ??= (async () => {
    const june: ["COMPOSITION" | "INPUT", string, string, string][] = [
      ["COMPOSITION", "3701", "SERVICO 3701 JUNHO", "10.00"],
      ["COMPOSITION", "3702", "SERVICO 3702", "30.00"],
      ["COMPOSITION", "3704", "SERVICO 3704", "0.00"],
      ["COMPOSITION", "3705", "SERVICO 3705", "50.00"],
      ["INPUT", "4701", "INSUMO 4701", "5.00"],
      ["INPUT", "4702", "INSUMO 4702", "1.00"],
      ["INPUT", "4703", "INSUMO 4703", "6.00"],
      ["INPUT", "4704", "INSUMO 4704", "4.00"],
      ["COMPOSITION", "3706", "SERVICO 3706", "15.00"],
      ["INPUT", "4706", "INSUMO 4706", "2.00"],
    ];
    for (const [kind, code, description, value] of june) {
      await catalogItem(code, description, kind);
      await priceInA(kind, code, value);
    }
    for (const code of ["3701", "3702", "3705", "3706"]) await recipeInA(code, [["INPUT", "4702", "1"]]);
    const sep = await rawTable(MOVE_MONTH, true);
    const items: ["COMPOSITION" | "INPUT", string, string, string, string][] = [
      ["COMPOSITION", "3701", "SERVICO 3701 SETEMBRO", "M2", "20.00"],
      ["COMPOSITION", "3704", "SERVICO 3704", "M3", "40.00"],
      ["COMPOSITION", "3705", "SERVICO 3705", "M3", "0.00"],
      ["INPUT", "4701", "INSUMO 4701", "M3", "7.00"],
      ["INPUT", "4702", "INSUMO 4702", "M3", "1.00"],
      ["INPUT", "4703", "INSUMO 4703", "M3", "9.50"],
    ];
    for (const [kind, code, description, unit, value] of items) {
      await prisma.sinapiItem.create({
        data: { organizationId: ctx.orgA, month: MOVE_MONTH, kind, code, description, unit, importId: sep.importId },
      });
      await prisma.sinapiPrice.create({ data: { organizationId: ctx.orgA, tableId: sep.id, kind, code, value } });
    }
    for (const code of ["3701", "3704"]) {
      await prisma.sinapiRecipeLine.create({
        data: {
          organizationId: ctx.orgA,
          month: MOVE_MONTH,
          compositionCode: code,
          position: 1,
          kind: "INPUT",
          itemCode: "4702",
          coefficient: "1",
          importId: sep.importId,
        },
      });
    }
    return sep.id;
  })();
  return september;
}
/** A draft on table A (June): a stage > a sub-stage > 3701 × 2, 3702, 3704 ("sem custo" in June), 3705, the direct
 *  input 4701 × 3 and a free item; the adjustments 4703 (in January 2027 too) and 4704 (only in June). */
async function monthDraft() {
  await monthPair();
  const d = await draftOn(tables.a);
  let v = 0;
  const ok = (r: { ok: true; version: number } | { ok: false; error: string }) => {
    assert.ok(r.ok, JSON.stringify(r));
    v = r.version;
  };
  ok(await addGroup(ctx.orgA, d.versionId, v, g(null, "Etapa troca")));
  const e = (await nodesOf(d.versionId)).get("Etapa troca")!.id;
  ok(await addGroup(ctx.orgA, d.versionId, v, g(e, "Subetapa troca")));
  const s = (await nodesOf(d.versionId)).get("Subetapa troca")!.id;
  const lines: ["COMPOSITION" | "INPUT", string, number][] = [
    ["COMPOSITION", "3701", 2],
    ["COMPOSITION", "3702", 1],
    ["COMPOSITION", "3704", 1],
    ["COMPOSITION", "3705", 1],
    ["INPUT", "4701", 3],
  ];
  for (const [kind, code, q] of lines) ok(await addService(ctx.orgA, d.versionId, v, svc(s, kind, code, q)));
  ok(await addFreeItem(ctx.orgA, d.versionId, v, free(s, "Caçamba de entulho", 100, 1)));
  ok(await setInputPrice(ctx.orgA, MOVER, d.versionId, v, adj("4703", 9)));
  ok(await setInputPrice(ctx.orgA, MOVER, d.versionId, v, adj("4704", 8)));
  return { ...d, version: v };
}
/** A version's lines by code (the free item and the groups by name). */
async function linesOf(versionId: string) {
  const rows = await prisma.budgetNode.findMany({ where: { versionId, organizationId: ctx.orgA } });
  return new Map(rows.map((r) => [r.code ?? r.name, r]));
}
/** [name, unit, unit cost, "sem custo", "não encontrado"] of a line. */
function pick(lines: Awaited<ReturnType<typeof linesOf>>, key: string) {
  const n = lines.get(key);
  assert.ok(n, `no line ${key}`);
  return [n.name, n.unit, n.unitCost?.toFixed(2) ?? null, n.noCost, n.notFound];
}
/** Every line's money and the version's totals are what the engine gives from the stored lines (the auditor's A3 v). */
async function totalsMatch(versionId: string) {
  const v = await prisma.budgetVersion.findFirstOrThrow({ where: { id: versionId, organizationId: ctx.orgA } });
  const rows = await prisma.budgetNode.findMany({ where: { versionId, organizationId: ctx.orgA } });
  const r = rollUp(
    rows.map((n) => ({
      id: n.id,
      parentId: n.parentId,
      kind: n.kind,
      quantity: n.quantity === null ? null : toD(n.quantity),
      unitCost: n.unitCost === null ? null : toD(n.unitCost),
    })),
    toD(v.bdi),
    toD(v.tax),
  );
  assert.equal(v.totalCost.toFixed(2), r.totalCost.toFixed(2), "the version's cost");
  assert.equal(v.totalPrice.toFixed(2), r.totalPrice.toFixed(2), "the version's price");
  for (const n of rows) assert.equal(n.totalCost.toFixed(2), r.byId.get(n.id)!.totalCost.toFixed(2), `${n.name}: its cost`);
}
/** Everything of a version as JSON: the version, every column of every line and the adjustments. */
async function snapshot(versionId: string) {
  const v = await prisma.budgetVersion.findFirstOrThrow({ where: { id: versionId, organizationId: ctx.orgA } });
  const nodes = await prisma.budgetNode.findMany({ where: { versionId, organizationId: ctx.orgA }, orderBy: { id: "asc" } });
  const prices = await prisma.budgetInputPrice.findMany({ where: { versionId, organizationId: ctx.orgA }, orderBy: { code: "asc" } });
  return JSON.stringify({ v, nodes, prices });
}

check("month change in the draft: name, unit and cost from the new month; the missing line is 'não encontrado'; the adjustments kept and removed (C4, C6)", async () => {
  const sep = await monthPair();
  const d = await monthDraft();
  const v0 = await prisma.budgetVersion.findFirstOrThrow({ where: { id: d.versionId, organizationId: ctx.orgA } });
  const free0 = (await linesOf(d.versionId)).get("Caçamba de entulho")!;
  const r = await changeTable(ctx.orgA, MOVER, d.budgetId, sep, d.version);
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepEqual([r.created, r.versionId], [false, d.versionId]);
  assert.deepEqual(r.notice, { kept: ["4703"], removed: ["4704"], notFound: 1, notFoundDistinct: 1, notFoundCodes: ["3702"] });
  const L = await linesOf(d.versionId);
  assert.deepEqual(pick(L, "3701"), ["SERVICO 3701 SETEMBRO", "M2", "20.00", false, false], "the month's name, unit and cost (C4)");
  assert.deepEqual(pick(L, "3702"), ["SERVICO 3702", "M3", null, false, true], "not found: the old name, out of the total, not 'sem custo'");
  assert.deepEqual(pick(L, "3704"), ["SERVICO 3704", "M3", "40.00", false, false], "'sem custo' in June, priced in January 2027 (A3 iv)");
  assert.deepEqual(pick(L, "3705"), ["SERVICO 3705", "M3", null, true, false], "priced in June, 'sem custo' in January 2027 (A3 iv)");
  assert.deepEqual(pick(L, "4701"), ["INSUMO 4701", "M3", "7.00", false, false], "the direct input repriced (A3 iii)");
  const free1 = L.get("Caçamba de entulho")!;
  assert.deepEqual(
    [free1.name, free1.unit, free1.unitCost?.toFixed(2), free1.totalCost.toFixed(2)],
    [free0.name, free0.unit, free0.unitCost?.toFixed(2), free0.totalCost.toFixed(2)],
    "the free item untouched (A3 ii)",
  );
  const v1 = await prisma.budgetVersion.findFirstOrThrow({ where: { id: d.versionId, organizationId: ctx.orgA } });
  assert.deepEqual(
    [v1.sinapiTableId, v1.version, v1.bdi.toFixed(2), v1.tax.toFixed(2)],
    [sep, v0.version + 1, v0.bdi.toFixed(2), v0.tax.toFixed(2)],
    "the table, the version + 1, the BDI and the taxes the same (A3 vi)",
  );
  const adjusted = await prisma.budgetInputPrice.findMany({ where: { versionId: d.versionId, organizationId: ctx.orgA }, orderBy: { code: "asc" } });
  assert.deepEqual(adjusted.map((a) => [a.code, a.price.toFixed(2)]), [["4703", "9.00"]], "4704 removed (C6)");
  await totalsMatch(d.versionId);
});

check("without a draft: a new draft from the last approved, changed; the approved one is untouched (A3 i)", async () => {
  const sep = await monthPair();
  const a = await approvableDraft();
  assert.deepEqual(await approveVersion(ctx.orgA, MOVER, a.budgetId, a.versionId, a.version), { ok: true });
  const before = await snapshot(a.versionId);
  const r = await changeTable(ctx.orgA, MOVER, a.budgetId, sep, null);
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepEqual([r.created, r.number], [true, 2]);
  assert.equal(await snapshot(a.versionId), before, "the approved v1: every line, the money, the table and the adjustments");
  const v2 = await prisma.budgetVersion.findFirstOrThrow({ where: { id: r.versionId, organizationId: ctx.orgA } });
  assert.deepEqual([v2.status, v2.sinapiTableId, v2.number, v2.version], ["DRAFT", sep, 2, 1]);
  assert.deepEqual(r.notice, { kept: [], removed: [], notFound: 1, notFoundDistinct: 1, notFoundCodes: ["2001"] });
  assert.deepEqual(pick(await linesOf(r.versionId), "2001").slice(2), [null, false, true]);
  await totalsMatch(r.versionId);
});

check("back to the old month: the lines come back, the removed adjustments do not", async () => {
  const sep = await monthPair();
  const d = await monthDraft();
  const r1 = await changeTable(ctx.orgA, MOVER, d.budgetId, sep, d.version);
  assert.ok(r1.ok, JSON.stringify(r1));
  const r2 = await changeTable(ctx.orgA, MOVER, d.budgetId, tables.a, d.version + 1);
  assert.ok(r2.ok, JSON.stringify(r2));
  assert.deepEqual(r2.notice, { kept: ["4703"], removed: [], notFound: 0, notFoundDistinct: 0, notFoundCodes: [] });
  const L = await linesOf(d.versionId);
  assert.deepEqual(pick(L, "3702"), ["SERVICO 3702", "M3", "30.00", false, false], "found again");
  assert.deepEqual(pick(L, "3701"), ["SERVICO 3701 JUNHO", "M3", "10.00", false, false]);
  assert.deepEqual(pick(L, "3704"), ["SERVICO 3704", "M3", null, true, false]);
  assert.deepEqual(pick(L, "3705"), ["SERVICO 3705", "M3", "50.00", false, false]);
  assert.deepEqual(pick(L, "4701"), ["INSUMO 4701", "M3", "5.00", false, false]);
  const adjusted = await prisma.budgetInputPrice.findMany({ where: { versionId: d.versionId, organizationId: ctx.orgA } });
  assert.deepEqual(adjusted.map((a) => a.code), ["4703"], "4704 does not come back");
  await totalsMatch(d.versionId);
});

check("month change refusals: same_table, table_not_found (not ready, another company's), conflict, has_draft, no_draft, another company's budget; nothing written", async () => {
  const sep = await monthPair();
  const d = await monthDraft();
  const before = await snapshot(d.versionId);
  const count = (budgetId: string) => prisma.budgetVersion.count({ where: { budgetId, organizationId: ctx.orgA } });
  const dec = await rawTable(new Date("2027-02-01T00:00:00Z"), false);
  assert.deepEqual(await changeTable(ctx.orgA, MOVER, d.budgetId, tables.a, d.version), { ok: false, error: "same_table" });
  assert.deepEqual(await changeTable(ctx.orgA, MOVER, d.budgetId, dec.id, d.version), { ok: false, error: "table_not_found" });
  assert.deepEqual(await changeTable(ctx.orgA, MOVER, d.budgetId, tables.b, d.version), { ok: false, error: "table_not_found" });
  assert.deepEqual(await changeTable(ctx.orgA, MOVER, d.budgetId, sep, d.version - 1), { ok: false, error: "conflict" });
  assert.deepEqual(await changeTable(ctx.orgA, MOVER, d.budgetId, sep, null), { ok: false, error: "has_draft" });
  assert.deepEqual(await changeTable(ctx.orgB, MOVER, d.budgetId, sep, d.version), { ok: false, error: "not_found" });
  assert.equal(await snapshot(d.versionId), before, "nothing written in the draft");
  assert.equal(await count(d.budgetId), 1);
  const a = await approvableDraft();
  assert.deepEqual(await approveVersion(ctx.orgA, MOVER, a.budgetId, a.versionId, a.version), { ok: true });
  assert.deepEqual(await changeTable(ctx.orgA, MOVER, a.budgetId, sep, 0), { ok: false, error: "no_draft" });
  assert.deepEqual(await changeTable(ctx.orgA, MOVER, a.budgetId, dec.id, null), { ok: false, error: "table_not_found" });
  assert.deepEqual(await changeTable(ctx.orgA, MOVER, a.budgetId, tables.a, null), { ok: false, error: "same_table" });
  assert.equal(await count(a.budgetId), 1, "the refusals come before the copy: no new version (D2)");
});

check("writeNodeCatalog counts its rows: another version's or company's line, or a group, is refused, rolled back (A2)", async () => {
  const mine = await monthDraft();
  const theirs = await draftOn(tables.b, ctx.orgB);
  let v = 0;
  const rb = await addGroup(ctx.orgB, theirs.versionId, v, g(null, "Da B"));
  assert.ok(rb.ok);
  v = rb.version;
  const stage = (await nodesOf(theirs.versionId, ctx.orgB)).get("Da B")!.id;
  const rs = await addService(ctx.orgB, theirs.versionId, v, svc(stage, "COMPOSITION", "2001", 1));
  assert.ok(rs.ok, JSON.stringify(rs));
  const theirLine = (await prisma.budgetNode.findFirst({ where: { versionId: theirs.versionId, organizationId: ctx.orgB, kind: "COMPOSITION" } }))!;
  const row = { id: theirLine.id, name: "OUTRO", unit: "UN", notFound: true };
  await assert.rejects(prisma.$transaction((tx) => writeNodeCatalog(tx, ctx.orgA, mine.versionId, [row])), BudgetWriteMismatch);
  await assert.rejects(
    prisma.$transaction((tx) => writeNodeCatalog(tx, ctx.orgA, theirs.versionId, [row])),
    BudgetWriteMismatch,
    "the line's own version but another company: only the company filter refuses it",
  );
  await assert.rejects(
    prisma.$transaction((tx) => writeNodeCatalog(tx, ctx.orgB, mine.versionId, [row])),
    BudgetWriteMismatch,
    "the right company but another version",
  );
  const group = (await nodesOf(mine.versionId)).get("Subetapa troca")!;
  await assert.rejects(
    prisma.$transaction((tx) => writeNodeCatalog(tx, ctx.orgA, mine.versionId, [{ id: group.id, name: "OUTRO", unit: "UN", notFound: true }])),
    BudgetWriteMismatch,
    "a group is never written",
  );
  const still = await prisma.budgetNode.findFirst({ where: { id: theirLine.id, organizationId: ctx.orgB } });
  assert.deepEqual([still?.name, still?.notFound], [theirLine.name, false]);
  assert.equal((await nodesOf(mine.versionId)).get("Subetapa troca")?.notFound, false);
});

check("the month change waits for the budget's lock (D2)", async () => {
  const sep = await monthPair();
  const d = await monthDraft();
  const held = await holdingBudgetLock(d.budgetId, async () => {});
  const pending = changeTable(ctx.orgA, MOVER, d.budgetId, sep, d.version);
  assert.ok(await stillPending(pending), "the change waits for the lock");
  held.release();
  await held.done;
  const r = await pending;
  assert.ok(r.ok, JSON.stringify(r));
});

check("the tree counts 'não encontrado' apart: noCost without it, notFoundBelow and summary.notFound (plan 7c-3b-2, D6)", async () => {
  const jan = await monthPair();
  const d = await monthDraft();
  const r = await changeTable(ctx.orgA, MOVER, d.budgetId, jan, d.version);
  assert.ok(r.ok, JSON.stringify(r));
  const tree = (await getBudgetTree(ctx.orgA, d.versionId))!;
  const node = (key: string) => tree.nodes.find((n) => n.code === key || n.name === key)!;
  assert.deepEqual([node("3702").noCost, node("3702").notFound], [false, true], "not found is not 'sem custo'");
  assert.deepEqual([node("3705").noCost, node("3705").notFound], [true, false]);
  for (const group of ["Etapa troca", "Subetapa troca"]) {
    assert.deepEqual([node(group).noCostBelow, node(group).notFoundBelow], [1, 1], `${group}: the counts apart`);
  }
  assert.deepEqual([tree.summary.noCost, tree.summary.notFound], [1, 1]);
});

check("the input list skips 'não encontrado' lines (plan 7c-3b-2, D6)", async () => {
  const jan = await monthPair();
  const d = await monthDraft();
  const sub = (await nodesOf(d.versionId)).get("Subetapa troca")!.id;
  let v = d.version;
  for (const [kind, code] of [["COMPOSITION", "3706"], ["INPUT", "4706"]] as const) {
    const r = await addService(ctx.orgA, d.versionId, v, svc(sub, kind, code, 1));
    assert.ok(r.ok, JSON.stringify(r));
    v = r.version;
  }
  const r = await changeTable(ctx.orgA, MOVER, d.budgetId, jan, v);
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepEqual(r.notice.notFoundCodes, ["3702", "3706", "4706"]);
  const list = (await getBudgetInputs(ctx.orgA, d.versionId))!;
  const codes = list.rows.map((row) => row.code);
  assert.ok(!codes.includes("4706"), "the direct input not found is out of the list");
  assert.equal(list.unexploded, 1, "only the 3705 (no recipe in the month) is unexploded; the not found 3702 and 3706 are out");
});

check("an adjustment never touches a 'não encontrado' line (plan 7c-3b-2, D6)", async () => {
  const jan = await monthPair();
  const d = await monthDraft();
  const r = await changeTable(ctx.orgA, MOVER, d.budgetId, jan, d.version);
  assert.ok(r.ok, JSON.stringify(r));
  const before = (await linesOf(d.versionId)).get("3702")!;
  const a = await setInputPrice(ctx.orgA, MOVER, d.versionId, d.version + 1, adj("4703", 10));
  assert.ok(a.ok, JSON.stringify(a));
  const after = (await linesOf(d.versionId)).get("3702")!;
  assert.deepEqual(
    [after.unitCost, after.noCost, after.notFound, after.updatedAt.getTime()],
    [before.unitCost, before.noCost, before.notFound, before.updatedAt.getTime()],
    "the not found line: the same cost, flags and updatedAt",
  );
});

/** An approved budget for the proposal (plan 7d): "Fundação" (the sub-stage "Estrutura" with, on table A, the 2001
 *  composition × 1,5 and "Projeto estrutural" 1.234,56 × 1; "Mobilização" 333,33 × 3 right in the stage) and
 *  "Acabamento" ("Pintura" 12,34 × 12,345). With `crm`, a new opportunity, company and contact of `org`. */
async function proposalBudget(org = ctx.orgA, tableId = tables.a, crm = true) {
  const links = crm ? await crmOf(org) : null;
  const made = await createBudget(
    org,
    OWNER,
    newBudget(tableId, links ? { opportunityId: links.opportunity, companyId: links.company, contactId: links.contact } : { clientName: "Cliente digitado" }),
    AUG,
  );
  assert.ok(made.ok, JSON.stringify(made));
  const versionId = (await prisma.budgetVersion.findFirstOrThrow({ where: { budgetId: made.id, organizationId: org }, select: { id: true } })).id;
  let v = 0;
  const ok = (r: { ok: true; version: number } | { ok: false; error: string }) => {
    assert.ok(r.ok, JSON.stringify(r));
    v = r.version;
  };
  const id = async (name: string) => (await nodesOf(versionId, org)).get(name)!.id;
  ok(await addGroup(org, versionId, v, g(null, "Fundação")));
  ok(await addGroup(org, versionId, v, g(await id("Fundação"), "Estrutura")));
  if (tableId === tables.a) ok(await addService(org, versionId, v, svc(await id("Estrutura"), "COMPOSITION", "2001", 1.5)));
  ok(await addFreeItem(org, versionId, v, free(await id("Estrutura"), "Projeto estrutural", 1234.56, 1)));
  ok(await addFreeItem(org, versionId, v, free(await id("Fundação"), "Mobilização", 333.33, 3)));
  ok(await addGroup(org, versionId, v, g(null, "Acabamento")));
  ok(await addFreeItem(org, versionId, v, free(await id("Acabamento"), "Pintura", 12.34, 12.345)));
  assert.deepEqual(await approveVersion(org, OWNER.userId, made.id, versionId, v), { ok: true });
  return { budgetId: made.id, versionId, links };
}
/** A proposal's row and its items in order (raw, with the company). */
async function proposalRow(id: string, org = ctx.orgA) {
  const p = await prisma.proposal.findFirstOrThrow({ where: { id, organizationId: org } });
  const items = await prisma.proposalItem.findMany({ where: { proposalId: id, organizationId: org }, orderBy: { order: "asc" } });
  return { p, items };
}
const proposalCount = (org: string) => prisma.proposal.count({ where: { organizationId: org } });

check("proposal: generated from an approved version, in draft, numbered, with the links, the client and the lines at the cent in the three levels (plan 7d, D1–D3)", async () => {
  const b = await proposalBudget();
  const version = await prisma.budgetVersion.findFirstOrThrow({ where: { id: b.versionId, organizationId: ctx.orgA } });
  const nodes = await nodesOf(b.versionId);
  const composition = (await prisma.budgetNode.findFirstOrThrow({
    where: { versionId: b.versionId, organizationId: ctx.orgA, code: "2001" },
  })).name;
  const expected: Record<string, string[]> = {
    SERVICE: [`1.1.1 ${composition}`, "1.1.2 Projeto estrutural", "1.2 Mobilização", "2.1 Pintura"],
    SUBSTAGE: ["1.1 Estrutura", "1.2 Mobilização", "2.1 Pintura"],
    STAGE: ["1 Fundação", "2 Acabamento"],
  };
  for (const level of ["SERVICE", "SUBSTAGE", "STAGE"] as const) {
    const r = await generateProposal(ctx.orgA, MOVER, b.versionId, level);
    assert.ok(r.ok, JSON.stringify(r));
    assert.deepEqual([r.created, r.dropped, r.budgetId], [true, [], b.budgetId], level);
    assert.match(r.code ?? "", /^PROP-\d{4}\/\d{2}$/);
    const { p, items } = await proposalRow(r.proposalId);
    assert.deepEqual(
      [p.code, p.status, p.budgetVersionId, p.title, p.discount.toFixed(2), p.opportunityId, p.companyId, p.contactId],
      [r.code, "DRAFT", b.versionId, "Casa térrea", "0.00", b.links!.opportunity, b.links!.company, b.links!.contact],
      level,
    );
    assert.deepEqual([p.clientCompany, p.clientName], [`Cliente ${stamp}`, `Contato ${stamp}`], `${level}: the client`);
    assert.deepEqual(items.map((it) => it.name), expected[level], `${level}: the names in order`);
    assert.deepEqual(items.map((it) => it.order), items.map((_, i) => i), `${level}: the order`);
    const sum = items.reduce((s, it) => s.plus(toD(it.total)), toD(0));
    assert.deepEqual(
      [sum.toFixed(2), p.subtotal.toFixed(2), p.total.toFixed(2)],
      Array(3).fill(version.totalPrice.toFixed(2)),
      `${level}: at the cent with the version`,
    );
    for (const it of items) {
      assert.equal(money(toD(it.quantity).times(toD(it.unitPrice))).toFixed(2), it.total.toFixed(2), `${level}: ${it.name}`);
    }
    if (level === "SERVICE") {
      const paint = items.find((it) => it.name === "2.1 Pintura")!;
      assert.deepEqual([paint.unit, paint.quantity.toFixed(3), paint.description], ["un", "12.345", "2 Acabamento"]);
      const project = items.find((it) => it.name === "1.1.2 Projeto estrutural")!;
      assert.equal(project.description, "1 Fundação › 1.1 Estrutura");
    }
    if (level === "SUBSTAGE") {
      const structure = items.find((it) => it.name === "1.1 Estrutura")!;
      assert.deepEqual(
        [structure.unit, structure.quantity.toFixed(3), structure.unitPrice.toFixed(2)],
        ["vb", "1.000", nodes.get("Estrutura")!.totalPrice.toFixed(2)],
      );
    }
    await prisma.proposal.deleteMany({ where: { id: r.proposalId, organizationId: ctx.orgA } });
  }
  assert.deepEqual(await proposalAiStages(ctx.orgA, b.versionId), {
    items: [
      { name: "1 Fundação", description: "", quantity: 1 },
      { name: "2 Acabamento", description: "", quantity: 1 },
    ],
    more: 0,
  });
});

check("proposal: two clicks at once make one; the second and any later one get the first's (plan 7d, D2)", async () => {
  const b = await proposalBudget();
  const [x, y] = await Promise.all([
    generateProposal(ctx.orgA, MOVER, b.versionId, "SERVICE"),
    generateProposal(ctx.orgA, MOVER, b.versionId, "STAGE"),
  ]);
  assert.ok(x.ok && y.ok, JSON.stringify([x, y]));
  assert.equal(x.proposalId, y.proposalId);
  assert.deepEqual([x.created, y.created].sort(), [false, true]);
  assert.equal(await prisma.proposal.count({ where: { organizationId: ctx.orgA, budgetVersionId: b.versionId } }), 1);
  const z = await generateProposal(ctx.orgA, MOVER, b.versionId, "SUBSTAGE");
  assert.ok(z.ok);
  assert.deepEqual([z.created, z.proposalId], [false, x.proposalId]);
});

check("proposal: a draft is not_approved, nothing written (plan 7d)", async () => {
  const d = await approvableDraft();
  const before = await proposalCount(ctx.orgA);
  assert.deepEqual(await generateProposal(ctx.orgA, MOVER, d.versionId, "SERVICE"), { ok: false, error: "not_approved" });
  assert.equal(await proposalCount(ctx.orgA), before);
});

check("proposal: a removed CRM link goes out with the notice, never an error; without links, the typed client (spec §3)", async () => {
  const b = await proposalBudget();
  await prisma.company.deleteMany({ where: { id: b.links!.company, organizationId: ctx.orgA } });
  const r = await generateProposal(ctx.orgA, MOVER, b.versionId, "SERVICE");
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepEqual(r.dropped, ["company"]);
  const { p } = await proposalRow(r.proposalId);
  assert.deepEqual(
    [p.companyId, p.clientCompany, p.opportunityId, p.contactId, p.clientName],
    [null, null, b.links!.opportunity, b.links!.contact, `Contato ${stamp}`],
  );
  // A1: the opportunity's company takes the removed one's place, and then nothing was dropped.
  const own = await proposalBudget();
  const oppCompany = await prisma.company.create({ data: { organizationId: ctx.orgA, name: `Empresa da oportunidade ${stamp}` } });
  await prisma.opportunity.updateMany({ where: { id: own.links!.opportunity, organizationId: ctx.orgA }, data: { companyId: oppCompany.id } });
  await prisma.company.deleteMany({ where: { id: own.links!.company, organizationId: ctx.orgA } });
  const o = await generateProposal(ctx.orgA, MOVER, own.versionId, "STAGE");
  assert.ok(o.ok, JSON.stringify(o));
  assert.deepEqual(o.dropped, [], "the proposal still has a company: nothing to warn about");
  const { p: withOpp } = await proposalRow(o.proposalId);
  assert.deepEqual([withOpp.companyId, withOpp.clientCompany], [oppCompany.id, `Empresa da oportunidade ${stamp}`]);
  const typed = await proposalBudget(ctx.orgA, tables.a, false);
  const t = await generateProposal(ctx.orgA, MOVER, typed.versionId, "STAGE");
  assert.ok(t.ok, JSON.stringify(t));
  assert.deepEqual(t.dropped, []);
  const { p: q } = await proposalRow(t.proposalId);
  assert.deepEqual([q.opportunityId, q.companyId, q.contactId, q.clientName], [null, null, null, "Cliente digitado"]);
});

check("proposal: too_large past the proposal's Decimal(14,2), at any level, and nothing written (plan 7d, P2)", async () => {
  const d = await draftOn(tables.a);
  let v = 0;
  const ok = (r: { ok: true; version: number } | { ok: false; error: string }) => {
    assert.ok(r.ok, JSON.stringify(r));
    v = r.version;
  };
  ok(await addGroup(ctx.orgA, d.versionId, v, g(null, "Grande")));
  const stage = (await nodesOf(d.versionId)).get("Grande")!.id;
  // 999.999.999,99 × 2.000 with BDI 25 and taxes 8,65: past R$ 2,7 trillion, inside the version's (16,2).
  ok(await addFreeItem(ctx.orgA, d.versionId, v, free(stage, "Item caro", 999999999.99, 2000)));
  assert.deepEqual(await approveVersion(ctx.orgA, OWNER.userId, d.budgetId, d.versionId, v), { ok: true });
  const before = await proposalCount(ctx.orgA);
  for (const level of ["STAGE", "SUBSTAGE", "SERVICE"] as const) {
    assert.deepEqual(await generateProposal(ctx.orgA, MOVER, d.versionId, level), { ok: false, error: "too_large" }, level);
  }
  assert.equal(await proposalCount(ctx.orgA), before);
});

check("proposal: saving a generated proposal keeps its items, discount and totals; a proposal by hand still replaces them (plan 7d, D5)", async () => {
  const b = await proposalBudget();
  const r = await generateProposal(ctx.orgA, MOVER, b.versionId, "SERVICE");
  assert.ok(r.ok, JSON.stringify(r));
  const before = await proposalRow(r.proposalId);
  const input = updateProposalSchema.parse({
    title: "Outro título",
    status: "SENT",
    discount: 500,
    opportunityId: b.links!.opportunity,
    companyId: b.links!.company,
    contactId: b.links!.contact,
    items: [{ name: "Intruso", quantity: 1, unitPrice: 1 }],
  });
  assert.equal(await saveProposal(ctx.orgA, r.proposalId, input), true);
  const after = await proposalRow(r.proposalId);
  const shape = (rows: typeof before.items) => rows.map((it) => `${it.id}|${it.name}|${it.total.toFixed(2)}`);
  assert.deepEqual(shape(after.items), shape(before.items), "the same items, ids and totals");
  assert.deepEqual(
    [after.p.discount.toFixed(2), after.p.subtotal.toFixed(2), after.p.total.toFixed(2)],
    ["0.00", before.p.subtotal.toFixed(2), before.p.total.toFixed(2)],
  );
  assert.deepEqual([after.p.title, after.p.status], ["Outro título", "SENT"]);
  assert.ok(after.p.sentAt, "sentAt filled");
  const hand = await prisma.proposal.create({
    data: {
      organizationId: ctx.orgA,
      title: "À mão",
      subtotal: 10,
      total: 10,
      items: { create: [{ organizationId: ctx.orgA, name: "Velho", quantity: 1, unitPrice: 10, total: 10 }] },
    },
  });
  const byHand = updateProposalSchema.parse({ title: "À mão", status: "DRAFT", items: [{ name: "Novo", quantity: 2, unitPrice: 5 }] });
  assert.equal(await saveProposal(ctx.orgA, hand.id, byHand), true);
  const saved = await proposalRow(hand.id);
  assert.deepEqual(saved.items.map((it) => it.name), ["Novo"]);
  assert.equal(saved.p.total.toFixed(2), "10.00");
  assert.equal(await saveProposal(ctx.orgB, hand.id, byHand), false, "another company's proposal");
  assert.equal(await saveProposal(ctx.orgB, r.proposalId, input), false, "another company's generated proposal");
});

check("proposal: a version or a budget with a proposal is never deleted before it (the NO ACTION FK, plan 7d, P1)", async () => {
  const b = await proposalBudget();
  const r = await generateProposal(ctx.orgA, MOVER, b.versionId, "STAGE");
  assert.ok(r.ok, JSON.stringify(r));
  await assert.rejects(prisma.budgetVersion.deleteMany({ where: { id: b.versionId, organizationId: ctx.orgA } }));
  await assert.rejects(prisma.budget.deleteMany({ where: { id: b.budgetId, organizationId: ctx.orgA } }));
  assert.equal(await prisma.budgetVersion.count({ where: { id: b.versionId, organizationId: ctx.orgA } }), 1);
  assert.equal(await prisma.budget.count({ where: { id: b.budgetId, organizationId: ctx.orgA } }), 1);
  await prisma.proposal.deleteMany({ where: { id: r.proposalId, organizationId: ctx.orgA } });
  assert.equal((await prisma.budget.deleteMany({ where: { id: b.budgetId, organizationId: ctx.orgA } })).count, 1);
});

check("a company with a generated proposal is wiped whole, without an error (plan 7d, P1)", async () => {
  const c = await prisma.organization.create({ data: { name: `SINAPI-DB-C-${stamp}`, slug: `sinapi-db-c-${stamp}` } });
  ctx.orgC = c.id;
  const table = await rawTable(OCT, true, ctx.orgC);
  const b = await proposalBudget(ctx.orgC, table.id, false);
  const r = await generateProposal(ctx.orgC, MOVER, b.versionId, "SERVICE");
  assert.ok(r.ok, JSON.stringify(r));
  await wipe([ctx.orgC]);
  const where = { organizationId: ctx.orgC };
  assert.deepEqual(
    [
      await prisma.proposal.count({ where }),
      await prisma.proposalItem.count({ where }),
      await prisma.budget.count({ where }),
      await prisma.budgetVersion.count({ where }),
      await prisma.budgetNode.count({ where }),
      await prisma.organization.count({ where: { id: ctx.orgC } }),
    ],
    [0, 0, 0, 0, 0, 0],
  );
  ctx.orgC = "";
});

check("isolation: another company never generates from, reads or lists A's generated proposal (plan 7d)", async () => {
  const b = await proposalBudget();
  const r = await generateProposal(ctx.orgA, MOVER, b.versionId, "SERVICE");
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepEqual(await generateProposal(ctx.orgB, MOVER, b.versionId, "SERVICE"), { ok: false, error: "not_found" });
  assert.equal(await getProposal(ctx.orgB, r.proposalId), null);
  assert.deepEqual(await proposalAiStages(ctx.orgB, b.versionId), { items: [], more: 0 });
  assert.equal(await proposalCount(ctx.orgB), 0);
});

check("proposal document: the sale price only, 'Un.' and 3 places; a proposal by hand without 'Un.' (plan 7d, D10, P6)", async () => {
  const b = await proposalBudget();
  const r = await generateProposal(ctx.orgA, MOVER, b.versionId, "SERVICE");
  assert.ok(r.ok, JSON.stringify(r));
  const proposal = await getProposal(ctx.orgA, r.proposalId);
  assert.ok(proposal);
  const html = renderProposalDocument(proposal, { orgName: "Empresa" });
  const BRL = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
  assert.ok(html.includes("<th>Item</th><th>Un.</th>"), "the unit column");
  assert.ok(html.includes("12,345"), "three places, pt-BR");
  for (const it of proposal.items) {
    assert.ok(html.includes(BRL.format(it.unitPrice)) && html.includes(BRL.format(it.total)), `${it.name}: the sale price`);
  }
  const lines = await prisma.budgetNode.findMany({ where: { versionId: b.versionId, organizationId: ctx.orgA } });
  const version = await prisma.budgetVersion.findFirstOrThrow({ where: { id: b.versionId, organizationId: ctx.orgA } });
  const costs = [
    ...lines.flatMap((l) => [l.unitCost, l.totalCost]).filter((x): x is NonNullable<typeof x> => x !== null),
    version.totalCost,
  ];
  for (const c of costs) assert.ok(!html.includes(BRL.format(Number(c))), `no cost in the document (${c.toFixed(2)})`);
  const byHand = renderProposalDocument(
    { ...proposal, items: [{ name: "Item à mão", description: null, unit: null, quantity: 2.5, unitPrice: 10, total: 25 }] },
    { orgName: "Empresa" },
  );
  assert.ok(!byHand.includes("Un."), "no unit column without a unit");
  assert.ok(byHand.includes("<td class=\"num\">2,5</td>"));
});

check("proposal budget info: the version, its status and a newer approved one for everyone; the money only with the screen (plan 7d, D4, P6)", async () => {
  const b = await proposalBudget();
  const budget = await prisma.budget.findFirstOrThrow({ where: { id: b.budgetId, organizationId: ctx.orgA } });
  const base = { budgetId: b.budgetId, code: budget.code, number: 1, status: "APPROVED", newerApproved: null };
  assert.deepEqual(await proposalBudgetInfo(ctx.orgA, b.versionId, false), { ...base, money: null });
  const v = await prisma.budgetVersion.findFirstOrThrow({ where: { id: b.versionId, organizationId: ctx.orgA } });
  const s = summary(toD(v.totalCost), toD(v.totalPrice), toD(v.tax));
  assert.deepEqual(await proposalBudgetInfo(ctx.orgA, b.versionId, true), {
    ...base,
    money: {
      cost: s.cost.toFixed(2),
      price: s.price.toFixed(2),
      bdiPct: "25.00",
      taxPct: "8.65",
      bdi: s.bdi.toFixed(2),
      taxes: s.taxes.toFixed(2),
    },
  });
  const made = await newVersion(ctx.orgA, OWNER.userId, b.budgetId);
  assert.ok(made.ok, JSON.stringify(made));
  assert.deepEqual(await approveVersion(ctx.orgA, OWNER.userId, b.budgetId, made.versionId, 0), { ok: true });
  assert.deepEqual(await proposalBudgetInfo(ctx.orgA, b.versionId, false), { ...base, newerApproved: 2, money: null });
  assert.equal(await proposalBudgetInfo(ctx.orgB, b.versionId, true), null);
});

check("the most quoted leaves the generated proposals out (plan 7d, spec §4)", async () => {
  const b = await proposalBudget();
  const r = await generateProposal(ctx.orgA, MOVER, b.versionId, "SERVICE");
  assert.ok(r.ok, JSON.stringify(r));
  await prisma.proposal.create({
    data: {
      organizationId: ctx.orgA,
      title: "À mão",
      subtotal: 10,
      total: 10,
      items: { create: [{ organizationId: ctx.orgA, name: "Produto à mão", quantity: 1, unitPrice: 10, total: 10 }] },
    },
  });
  const names = (await getTopProducts(ctx.orgA, {}, null, 50)).map((row) => row.name);
  assert.ok(names.includes("Produto à mão"), JSON.stringify(names));
  const generated = await prisma.proposalItem.findMany({ where: { proposalId: r.proposalId, organizationId: ctx.orgA } });
  for (const it of generated) assert.ok(!names.includes(it.name), `${it.name} out of the ranking`);
});

// ---------------------------------------------------------------------------------------------------------------
// Orçamentos 7e: the obra's planned value from an approved version.

/** A raw obra of `org` (plan 7e): ACTIVE, with a contract value; `code` unique in the company. */
async function rawObra(code: string, org = ctx.orgA, v: Partial<Prisma.ObraUncheckedCreateInput> = {}) {
  return prisma.obra.create({
    data: { organizationId: org, code, name: `Obra ${code}`, status: "ACTIVE", contractValue: "100.00", ...v },
  });
}
/** An obra's schedule as the screen builds it (rows in display order). */
async function scheduleOf(obraId: string, org = ctx.orgA) {
  return buildSchedule(await readActivityRecords(tenantDb(org), org, obraId), "2026-12-21");
}
const obraRow = (id: string, org = ctx.orgA) => prisma.obra.findFirstOrThrow({ where: { id, organizationId: org } });
const activityIds = async (obraId: string, org = ctx.orgA) =>
  (
    await prisma.obraActivity.findMany({ where: { obraId, organizationId: org }, select: { id: true }, orderBy: { id: "asc" } })
  ).map((a) => a.id);
/** The screen's value of a row at the cent (a group's is a sum of numbers). */
const cents = (x: number | null) => (x === null ? null : Math.round(x * 100) / 100);
const NO = { replace: false, setContract: false };
const YES = { replace: true, setContract: false };
const RDO_DAY = new Date("2026-12-21T00:00:00Z");
/** The schedule the proposalBudget() version makes 1:1 (on table A): code, name, value, start and end of each row. */
async function oneToOne(versionId: string, org = ctx.orgA) {
  const nodes = await nodesOf(versionId, org);
  const cost = (name: string) => Number(nodes.get(name)!.totalCost);
  const sinapi = [...nodes.values()].find((x) => x.kind === "COMPOSITION")!;
  return [
    ["1", "Fundação", cost("Fundação"), null, null],
    ["1.1", "Estrutura", cost("Estrutura"), null, null],
    ["1.1.1", cutName(`${sinapi.code} ${sinapi.name}`, 160), Number(sinapi.totalCost), null, null],
    ["1.1.2", "Projeto estrutural", cost("Projeto estrutural"), null, null],
    ["1.2", "Mobilização", cost("Mobilização"), null, null],
    ["2", "Acabamento", cost("Acabamento"), null, null],
    ["2.1", "Pintura", cost("Pintura"), null, null],
  ];
}
const shownRows = async (obraId: string, org = ctx.orgA) =>
  (await scheduleOf(obraId, org)).map((x) => [x.code, x.name, cents(x.budget), x.start, x.end]);
/** A raw approved version of `org` on `tableId` (plan 7e): `nodes` as given (depth, parent, cost), its totalCost `cost`
 *  (the Σ of the leaves, or not, on purpose) and totalPrice `price`. For the cases the screen cannot make (more than
 *  500 stages, a sum that does not close, a value past the activity's ceiling). */
async function rawApproved(
  nodes: { key: string; parent: string | null; depth: number; kind: "GROUP" | "FREE"; cost: string }[],
  cost: string,
  price: string,
  org = ctx.orgA,
  tableId = tables.a,
) {
  const d = await draftOn(tableId, org);
  const ids = new Map(nodes.map((n) => [n.key, randomUUID()]));
  const place = new Map<string | null, number>();
  await prisma.budgetNode.createMany({
    data: nodes.map((n) => {
      const position = (place.get(n.parent) ?? 0) + 1;
      place.set(n.parent, position);
      return {
        id: ids.get(n.key)!,
        organizationId: org,
        versionId: d.versionId,
        parentId: n.parent === null ? null : ids.get(n.parent)!,
        position,
        depth: n.depth,
        kind: n.kind,
        name: n.key,
        totalCost: n.cost,
      };
    }),
  });
  await prisma.budgetVersion.updateMany({
    where: { id: d.versionId, organizationId: org },
    data: { status: "APPROVED", totalCost: cost, totalPrice: price },
  });
  return { ...d, ids };
}

check("obra schedule: an existing obra gets the version 1:1, undated, the cost on the leaves, the link; the contract only when asked (plan 7e, D1, D3, D6)", async () => {
  const b = await proposalBudget();
  const obra = await rawObra("9001/26");
  assert.deepEqual(await budgetToObra(ctx.orgA, b.versionId, obra.id, 3, NO), {
    ok: true,
    obraId: obra.id,
    budgetId: b.budgetId,
    count: 7,
  });
  assert.deepEqual(await shownRows(obra.id), await oneToOne(b.versionId));
  const rows = await scheduleOf(obra.id);
  const stored = new Map(
    (await prisma.obraActivity.findMany({ where: { obraId: obra.id, organizationId: ctx.orgA } })).map((a) => [a.id, a.budget]),
  );
  for (const row of rows) {
    if (row.childCount > 0) assert.equal(stored.get(row.id), null, `${row.code}: a group stores no value`);
    else assert.equal(stored.get(row.id)?.toFixed(2), row.budget?.toFixed(2), `${row.code}: the leaf's cost`);
  }
  const version = await prisma.budgetVersion.findFirstOrThrow({ where: { id: b.versionId, organizationId: ctx.orgA } });
  assert.equal(cents(rows.filter((x) => x.parentId === null).reduce((sum, x) => sum + (x.budget ?? 0), 0)), Number(version.totalCost));
  let row = await obraRow(obra.id);
  assert.equal(row.budgetVersionId, b.versionId);
  assert.equal(row.contractValue?.toFixed(2), "100.00", "the contract value untouched without the box");
  const before = await activityIds(obra.id);
  assert.deepEqual(await budgetToObra(ctx.orgA, b.versionId, obra.id, 3, NO), { ok: false, error: "needs_confirm" });
  assert.deepEqual(await activityIds(obra.id), before);
  const again = await budgetToObra(ctx.orgA, b.versionId, obra.id, 3, { replace: true, setContract: true });
  assert.ok(again.ok, JSON.stringify(again));
  const after = await activityIds(obra.id);
  assert.equal(after.length, 7);
  assert.ok(after.every((id) => !before.includes(id)), "a new schedule");
  row = await obraRow(obra.id);
  assert.equal(row.contractValue?.toFixed(2), version.totalPrice.toFixed(2), "the sale price when asked");
});

check("obra schedule: the cut at a level writes the node as a leaf with its stored Σ (plan 7e, D1, A2)", async () => {
  const b = await proposalBudget();
  const obra = await rawObra("9002/26");
  assert.deepEqual(await budgetToObra(ctx.orgA, b.versionId, obra.id, 1, NO), {
    ok: true,
    obraId: obra.id,
    budgetId: b.budgetId,
    count: 2,
  });
  const nodes = await nodesOf(b.versionId);
  assert.deepEqual(await shownRows(obra.id), [
    ["1", "Fundação", Number(nodes.get("Fundação")!.totalCost), null, null],
    ["2", "Acabamento", Number(nodes.get("Acabamento")!.totalCost), null, null],
  ]);
  const stored = await prisma.obraActivity.findMany({
    where: { obraId: obra.id, organizationId: ctx.orgA },
    orderBy: { position: "asc" },
  });
  assert.deepEqual(
    stored.map((a) => [a.parentId, a.budget?.toFixed(2) ?? null]),
    [
      [null, nodes.get("Fundação")!.totalCost.toFixed(2)],
      [null, nodes.get("Acabamento")!.totalCost.toFixed(2)],
    ],
  );
});

check("obra schedule: the three locks and needs_confirm through the shared function; nothing written on a refusal (plan 7e, A4)", async () => {
  const b = await proposalBudget();
  const obra = await rawObra("9003/26");
  assert.ok((await budgetToObra(ctx.orgA, b.versionId, obra.id, 3, NO)).ok);
  const leaf = (await scheduleOf(obra.id)).find((x) => x.childCount === 0)!.id;
  const ids = await activityIds(obra.id);
  const same = async (label: string) => {
    assert.deepEqual(await activityIds(obra.id), ids, `${label}: the schedule`);
    assert.equal((await obraRow(obra.id)).budgetVersionId, b.versionId, `${label}: the link`);
  };
  const where = { organizationId: ctx.orgA };
  assert.deepEqual(await budgetToObra(ctx.orgA, b.versionId, obra.id, 3, NO), { ok: false, error: "needs_confirm" });
  await same("needs_confirm");
  const rdo = await prisma.rdo.create({ data: { ...where, obraId: obra.id, number: 1, date: RDO_DAY } });
  await prisma.rdoProgress.create({ data: { ...where, rdoId: rdo.id, activityId: leaf, percent: 10 } });
  assert.deepEqual(await budgetToObra(ctx.orgA, b.versionId, obra.id, 3, YES), { ok: false, error: "has_progress" });
  await same("has_progress");
  await prisma.rdo.deleteMany({ where: { ...where, id: rdo.id } });
  const request = await prisma.purchaseRequest.create({
    data: { ...where, obraId: obra.id, code: "SC-7E", title: "Pedido", activityId: leaf },
  });
  assert.deepEqual(await budgetToObra(ctx.orgA, b.versionId, obra.id, 3, YES), { ok: false, error: "has_requests" });
  await same("has_requests");
  await prisma.purchaseRequest.deleteMany({ where: { ...where, id: request.id } });
  const order = await prisma.purchaseOrder.create({ data: { ...where, activityId: leaf } });
  assert.deepEqual(await budgetToObra(ctx.orgA, b.versionId, obra.id, 3, YES), { ok: false, error: "has_costs" });
  await same("has_costs (purchase)");
  await prisma.purchaseOrder.deleteMany({ where: { ...where, id: order.id } });
  const entry = await prisma.financeEntry.create({
    data: { ...where, type: "EXPENSE", description: "Despesa", amount: "1.00", dueDate: RDO_DAY, activityId: leaf },
  });
  assert.deepEqual(await budgetToObra(ctx.orgA, b.versionId, obra.id, 3, YES), { ok: false, error: "has_costs" });
  await same("has_costs (finance)");
  await prisma.financeEntry.deleteMany({ where: { ...where, id: entry.id } });
  await prisma.obra.updateMany({ where: { ...where, id: obra.id }, data: { status: "DONE" } });
  assert.deepEqual(await budgetToObra(ctx.orgA, b.versionId, obra.id, 3, YES), { ok: false, error: "closed" });
  await same("closed");
});

check("the spreadsheet after the budget clears the link; a refused spreadsheet keeps it (plan 7e, D5, A5)", async () => {
  const b = await proposalBudget();
  const obra = await rawObra("9004/26");
  assert.ok((await budgetToObra(ctx.orgA, b.versionId, obra.id, 3, NO)).ok);
  const sheet = () => [
    [
      {
        id: randomUUID(),
        organizationId: ctx.orgA,
        obraId: obra.id,
        parentId: null,
        position: 1,
        name: "Planilha",
        startDate: null,
        endDate: null,
        budget: null,
      },
    ],
    [],
    [],
    [],
  ];
  assert.deepEqual(await importScheduleLevels(ctx.orgA, obra.id, sheet(), false), { ok: false, error: "needs_confirm" });
  assert.equal((await obraRow(obra.id)).budgetVersionId, b.versionId, "needs_confirm keeps the link");
  const leaf = (await scheduleOf(obra.id)).find((x) => x.childCount === 0)!.id;
  const order = await prisma.purchaseOrder.create({ data: { organizationId: ctx.orgA, activityId: leaf } });
  assert.deepEqual(await importScheduleLevels(ctx.orgA, obra.id, sheet(), true), { ok: false, error: "has_costs" });
  assert.equal((await obraRow(obra.id)).budgetVersionId, b.versionId, "a refusal keeps the link");
  await prisma.purchaseOrder.deleteMany({ where: { id: order.id, organizationId: ctx.orgA } });
  assert.deepEqual(await importScheduleLevels(ctx.orgA, obra.id, sheet(), true), { ok: true });
  assert.equal((await obraRow(obra.id)).budgetVersionId, null, "the spreadsheet clears the link");
  assert.deepEqual((await scheduleOf(obra.id)).map((x) => x.name), ["Planilha"]);
});

check("a new obra from the budget: obra, link and schedule in one transaction; a refusal makes no obra (plan 7e, D7, A6, A7)", async () => {
  const b = await proposalBudget();
  const src = await budgetScheduleSource(ctx.orgA, b.versionId, 3);
  assert.ok(src.ok, JSON.stringify(src));
  assert.equal(src.source.read, 7, "the nodes read");
  const data = (code: string) => ({ organizationId: ctx.orgA, code, name: "Nova", status: "ACTIVE" as const, createdById: MOVER });
  const obra = await insertObraWithSchedule(ctx.orgA, data("9101/26"), src.source);
  assert.equal((await obraRow(obra.id)).budgetVersionId, b.versionId);
  assert.deepEqual(await shownRows(obra.id), await oneToOne(b.versionId));
  const counts = async () => [
    await prisma.obra.count({ where: { organizationId: ctx.orgA } }),
    await prisma.obraActivity.count({ where: { organizationId: ctx.orgA } }),
  ];
  const n0 = await counts();
  for (const bad of [5, 0, "2", 2.5, null]) {
    assert.deepEqual(await budgetScheduleSource(ctx.orgA, b.versionId, bad), { ok: false, error: "invalid" }, String(bad));
  }
  const draft = await approvableDraft();
  assert.deepEqual(await budgetScheduleSource(ctx.orgA, draft.versionId, 3), { ok: false, error: "not_approved" });
  assert.deepEqual(await budgetScheduleSource(ctx.orgA, randomUUID(), 3), { ok: false, error: "not_found" });
  const many = await rawApproved(
    Array.from({ length: 501 }, (_, i) => ({ key: `Etapa ${i + 1}`, parent: null, depth: 1, kind: "FREE" as const, cost: "1.00" })),
    "501.00",
    "600.00",
  );
  assert.deepEqual(await budgetScheduleSource(ctx.orgA, many.versionId, 1), { ok: false, error: "limit" });
  const big = await rawApproved([{ key: "Caro", parent: null, depth: 1, kind: "FREE", cost: "1000000000000.00" }], "1000000000000.00", "1000000000000.00");
  assert.deepEqual(await budgetScheduleSource(ctx.orgA, big.versionId, 1), { ok: false, error: "too_large" });
  const off = await rawApproved(
    [
      { key: "A", parent: null, depth: 1, kind: "FREE", cost: "1.00" },
      { key: "B", parent: null, depth: 1, kind: "FREE", cost: "1.00" },
    ],
    "3.00",
    "3.00",
  );
  assert.deepEqual(await budgetScheduleSource(ctx.orgA, off.versionId, 1), { ok: false, error: "mismatch" });
  assert.deepEqual(await counts(), n0, "no obra nor activity from a refusal");
  await assert.rejects(insertObraWithSchedule(ctx.orgA, data("9101/26"), src.source), (e: unknown) => {
    assert.equal((e as { code?: string }).code, "P2002");
    return true;
  });
  assert.deepEqual(await counts(), n0, "a taken code leaves nothing");
  const broken = {
    ...src.source,
    items: src.source.items.map((it, i) => (i === 2 ? { ...it, budget: "10000000000000.00" } : it)),
  };
  await assert.rejects(insertObraWithSchedule(ctx.orgA, data("9102/26"), broken));
  assert.deepEqual(await counts(), n0, "the obra never stays without its schedule");
});

check("a version that is an obra's planned value is never deleted before it (RESTRICT); a company with a linked obra is wiped whole in order (plan 7e, A1)", async () => {
  const b = await proposalBudget();
  const obra = await rawObra("9006/26");
  assert.ok((await budgetToObra(ctx.orgA, b.versionId, obra.id, 3, NO)).ok);
  await assert.rejects(prisma.budgetVersion.deleteMany({ where: { id: b.versionId, organizationId: ctx.orgA } }));
  await assert.rejects(prisma.budget.deleteMany({ where: { id: b.budgetId, organizationId: ctx.orgA } }));
  assert.equal(await prisma.budgetVersion.count({ where: { id: b.versionId, organizationId: ctx.orgA } }), 1);
  const c = await prisma.organization.create({ data: { name: `SINAPI-DB-C-${stamp}`, slug: `sinapi-db-c-${stamp}` } });
  ctx.orgC = c.id;
  const table = await rawTable(OCT, true, ctx.orgC);
  const bc = await proposalBudget(ctx.orgC, table.id, false);
  const oc = await rawObra("0001/26", ctx.orgC);
  assert.ok((await budgetToObra(ctx.orgC, bc.versionId, oc.id, 3, NO)).ok);
  const leaf = (await scheduleOf(oc.id, ctx.orgC)).find((x) => x.childCount === 0)!.id;
  const where = { organizationId: ctx.orgC };
  const rdo = await prisma.rdo.create({ data: { ...where, obraId: oc.id, number: 1, date: RDO_DAY } });
  await prisma.rdoProgress.create({ data: { ...where, rdoId: rdo.id, activityId: leaf, percent: 10 } });
  await prisma.purchaseRequest.create({ data: { ...where, obraId: oc.id, code: "SC-7E", title: "Pedido", activityId: leaf } });
  await wipe([ctx.orgC]);
  assert.deepEqual(
    [
      await prisma.obra.count({ where }),
      await prisma.obraActivity.count({ where }),
      await prisma.rdo.count({ where }),
      await prisma.rdoProgress.count({ where }),
      await prisma.purchaseRequest.count({ where }),
      await prisma.budget.count({ where }),
      await prisma.budgetVersion.count({ where }),
      await prisma.organization.count({ where: { id: ctx.orgC } }),
    ],
    [0, 0, 0, 0, 0, 0, 0, 0],
  );
  ctx.orgC = "";
});

check("isolation: another company never turns A's version into its obra nor B's version into A's obra (plan 7e, A9)", async () => {
  const b = await proposalBudget();
  const obraB = await rawObra("9007/26", ctx.orgB);
  assert.deepEqual(await budgetToObra(ctx.orgB, b.versionId, obraB.id, 3, NO), { ok: false, error: "not_found" });
  assert.deepEqual(await budgetToObra(ctx.orgA, b.versionId, obraB.id, 3, NO), { ok: false, error: "not_found" });
  assert.deepEqual(await budgetScheduleSource(ctx.orgB, b.versionId, 3), { ok: false, error: "not_found" });
  // Raw and without the company on purpose: nothing of any company was written into B's obra.
  assert.equal(await prisma.obraActivity.count({ where: { obraId: obraB.id } }), 0);
  assert.equal(await prisma.obra.count({ where: { id: obraB.id, budgetVersionId: { not: null } } }), 0);
});

check("the destination list: open obras only, the budget's opportunity's first; 'Previsto em' by version (plan 7e, D9, E2)", async () => {
  const b = await proposalBudget();
  const opp = b.links!.opportunity;
  const free = await rawObra("9201/26");
  await rawObra("9202/26", ctx.orgA, { status: "PAUSED", opportunityId: opp });
  await rawObra("9203/26", ctx.orgA, { status: "DONE", opportunityId: opp });
  const archived = await rawObra("9204/26", ctx.orgA, { status: "ARCHIVED", opportunityId: opp });
  const list = await obraTargets(ctx.orgA, b.budgetId);
  assert.equal(list[0].code, "9202/26", "the budget's opportunity's obra first");
  assert.deepEqual(
    list.filter((o) => o.sameOpportunity).map((o) => o.code),
    ["9202/26"],
  );
  const other = list.find((o) => o.code === "9201/26");
  assert.deepEqual(other, {
    id: free.id,
    code: "9201/26",
    name: "Obra 9201/26",
    sameOpportunity: false,
    contractValue: "100.00",
    hasContract: false,
  });
  assert.ok(!list.some((o) => o.code === "9203/26" || o.code === "9204/26"), "never a DONE nor an ARCHIVED obra");
  assert.deepEqual(await budgetToObra(ctx.orgA, b.versionId, free.id, 3, NO), {
    ok: true,
    obraId: free.id,
    budgetId: b.budgetId,
    count: 7,
  });
  await prisma.obra.updateMany({ where: { id: archived.id, organizationId: ctx.orgA }, data: { budgetVersionId: b.versionId } });
  const linked = await obrasOfVersions(ctx.orgA, [b.versionId]);
  assert.deepEqual(
    linked.get(b.versionId),
    [
      { id: free.id, code: "9201/26", name: "Obra 9201/26" },
      { id: archived.id, code: "9204/26", name: "Obra 9204/26" },
    ],
    "by code, the archived one too",
  );
  const plans = await versionLevelPlans(ctx.orgA, [b.versionId]);
  const plan = plans.get(b.versionId);
  assert.deepEqual(plan, scheduleLevels([{ depth: 1, count: 2 }, { depth: 2, count: 3 }, { depth: 3, count: 2 }]));
  assert.equal(plan?.defaultLevel, 3);
  assert.equal(plan?.whole, true);
});

check("7e with the obra's contract (contratos §4.2): setContract refused before anything is written; without the box it goes", async () => {
  const b = await proposalBudget();
  const obra = await rawObra("9301/26", ctx.orgA, { opportunityId: b.links!.opportunity });
  await prisma.obraContract.create({ data: { organizationId: ctx.orgA, obraId: obra.id, kind: "DATES", originalValue: "100.00" } });
  const target = (await obraTargets(ctx.orgA, b.budgetId)).find((o) => o.id === obra.id);
  assert.equal(target?.hasContract, true, "the destination list knows the contract: the panel hides the box");
  assert.deepEqual(await budgetToObra(ctx.orgA, b.versionId, obra.id, 3, { replace: false, setContract: true }), {
    ok: false,
    error: "has_contract",
  });
  assert.deepEqual(await activityIds(obra.id), [], "nothing written: not the schedule");
  assert.equal((await obraRow(obra.id)).budgetVersionId, null, "nor the link");
  assert.ok((await budgetToObra(ctx.orgA, b.versionId, obra.id, 3, NO)).ok, "without the box, the schedule goes");
  assert.equal((await obraRow(obra.id)).contractValue?.toFixed(2), "100.00");
});

check("isolation: another company never reads A's levels, destinations, 'Previsto em' nor the obra's budget (plan 7e, A9)", async () => {
  const b = await proposalBudget();
  const obra = await rawObra("9205/26");
  assert.ok((await budgetToObra(ctx.orgA, b.versionId, obra.id, 3, NO)).ok);
  assert.deepEqual((await versionLevelPlans(ctx.orgB, [b.versionId])).get(b.versionId), {
    options: [],
    defaultLevel: null,
    whole: false,
  });
  assert.deepEqual(await obraTargets(ctx.orgB, b.budgetId), []);
  assert.equal((await obrasOfVersions(ctx.orgB, [b.versionId])).size, 0);
  assert.equal(await obraBudgetSource(ctx.orgB, b.versionId), null);
  const budget = await prisma.budget.findFirstOrThrow({ where: { id: b.budgetId, organizationId: ctx.orgA } });
  assert.deepEqual(await obraBudgetSource(ctx.orgA, b.versionId), { budgetId: b.budgetId, code: budget.code, number: 1 });
});

check("the new obra form from a budget: only an approved version of the company; the level asked when it fits, else the default; the links that still exist; the price over the contract's ceiling left out (plan 7e, D7, A7)", async () => {
  const b = await proposalBudget();
  const links = b.links!;
  const budget = await prisma.budget.findFirstOrThrow({ where: { id: b.budgetId, organizationId: ctx.orgA } });
  const version = await prisma.budgetVersion.findFirstOrThrow({ where: { id: b.versionId, organizationId: ctx.orgA } });
  assert.deepEqual(await budgetObraPrefill(ctx.orgA, b.versionId, "2"), {
    ok: true,
    versionId: b.versionId,
    level: 2,
    items: 5,
    cuts: true,
    code: budget.code,
    number: 1,
    name: "Casa térrea",
    links: { opportunityId: links.opportunity, companyId: links.company, contactId: links.contact },
    price: version.totalPrice.toFixed(2),
    priceFits: true,
  });
  // B6: the title cut as the activity's name, never splitting the pair (161 code units: 158 + the pair + 1).
  const long = "a".repeat(OBRA_NAME_MAX - 2) + "\u{1F600}" + "b";
  await prisma.budget.updateMany({ where: { id: b.budgetId, organizationId: ctx.orgA }, data: { title: long } });
  const cut = await budgetObraPrefill(ctx.orgA, b.versionId, "2");
  assert.ok(cut?.ok);
  assert.equal(cut.name, "a".repeat(OBRA_NAME_MAX - 2) + "\u2026");
  for (const nivel of ["9", "x", undefined]) {
    const r = await budgetObraPrefill(ctx.orgA, b.versionId, nivel);
    assert.ok(r?.ok, String(nivel));
    assert.equal(r.level, 3, String(nivel));
    assert.equal(r.cuts, false, String(nivel));
  }
  // The budget's company removed from the CRM: the opportunity's takes its place (crmClient, as the proposal).
  const theirs = await prisma.company.create({ data: { organizationId: ctx.orgA, name: `Da oportunidade ${stamp}` } });
  await prisma.opportunity.updateMany({ where: { id: links.opportunity, organizationId: ctx.orgA }, data: { companyId: theirs.id } });
  await prisma.company.deleteMany({ where: { id: links.company, organizationId: ctx.orgA } });
  const moved = await budgetObraPrefill(ctx.orgA, b.versionId, "2");
  assert.ok(moved?.ok);
  assert.deepEqual(moved.links, { opportunityId: links.opportunity, companyId: theirs.id, contactId: links.contact });
  // Anything that is not an approved version of this company: null (the page ignores the parameter).
  const draft = await approvableDraft();
  const other = await proposalBudget(ctx.orgB, tables.b);
  for (const id of [draft.versionId, other.versionId, randomUUID(), "x".repeat(65)]) {
    assert.equal(await budgetObraPrefill(ctx.orgA, id, "2"), null, id);
  }
  // Nothing fits: ok false, without the money.
  const many = await rawApproved(
    Array.from({ length: 501 }, (_, i) => ({ key: `Etapa ${i + 1}`, parent: null, depth: 1, kind: "FREE" as const, cost: "1.00" })),
    "501.00",
    "600.00",
  );
  const manyBudget = await prisma.budget.findFirstOrThrow({ where: { id: many.budgetId, organizationId: ctx.orgA } });
  assert.deepEqual(await budgetObraPrefill(ctx.orgA, many.versionId, "1"), { ok: false, code: manyBudget.code, number: 1 });
  // The level asked that does not fit falls to the default (for the M26): 1 stage + 501 items under it.
  const deep = await rawApproved(
    [
      { key: "Etapa", parent: null, depth: 1, kind: "GROUP" as const, cost: "501.00" },
      ...Array.from({ length: 501 }, (_, i) => ({ key: `Item ${i + 1}`, parent: "Etapa", depth: 2, kind: "FREE" as const, cost: "1.00" })),
    ],
    "501.00",
    "600.00",
  );
  const fallback = await budgetObraPrefill(ctx.orgA, deep.versionId, "2");
  assert.ok(fallback?.ok);
  assert.equal(fallback.level, 1);
  assert.equal(fallback.items, 1);
  assert.equal(fallback.cuts, true);
  // The sale price past the contract's ceiling: the field opens empty.
  const big = await rawApproved([{ key: "Caro", parent: null, depth: 1, kind: "FREE", cost: "999999999999.99" }], "999999999999.99", "1000000000000.00");
  const pricey = await budgetObraPrefill(ctx.orgA, big.versionId, "1");
  assert.ok(pricey?.ok);
  assert.equal(pricey.price, "1000000000000.00");
  assert.equal(pricey.priceFits, false);
});

async function main() {
  try {
    const a = await prisma.organization.create({ data: { name: `SINAPI-DB-A-${stamp}`, slug: `sinapi-db-a-${stamp}` } });
    const b = await prisma.organization.create({ data: { name: `SINAPI-DB-B-${stamp}`, slug: `sinapi-db-b-${stamp}` } });
    ctx.orgA = a.id;
    ctx.orgB = b.id;
    for (const c of cases) {
      try {
        await c.fn();
      } catch (e) {
        console.error(`  ✗ ${c.name}`);
        throw e;
      }
      console.log(`  ✓ ${c.name}`);
    }
    console.log(`\n✅ Orçamentos (database): ${cases.length} checks passed.`);
  } finally {
    const orgs = [ctx.orgA, ctx.orgB, ctx.orgC].filter(Boolean);
    await wipe(orgs);
    for (const ref of files) await deleteMedia(ref);
    for (const org of orgs) await rm(path.join(process.cwd(), ".media-private", "sinapi", org), { recursive: true, force: true });
  }
}

main()
  .catch((e) => {
    console.error(`\n❌ ${e instanceof Error ? e.message : e}`);
    if (e instanceof Error && e.stack) console.error(e.stack);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
