/**
 * Database check of the SINAPI import (Orçamentos 7b-2): what only the real Postgres proves. The import in slices
 * (src/lib/sinapi/import.ts) and its raw writes (bulk-insert.ts), the deletion and the last choice (tables.ts), the upload
 * panel's state (src/lib/queries/sinapi.ts), the three locks (locks.ts) and the isolation between companies, over the
 * synthetic workbook (scripts/lib/sinapi-fixture.ts); and the budget (Orçamentos 7c-1): creation with the code, the
 * header, the client links and the company defaults (src/lib/budget/budgets.ts, src/lib/queries/budgets.ts).
 *
 * Creates two companies (`SINAPI-DB-A/B-<stamp>`) and ALWAYS deletes them with all they hold, and their files in
 * `.media-private/sinapi/<company>/`, even when a check fails. A run that is killed leaves them behind: delete by hand
 * the organizations whose `slug` starts with `sinapi-db-` (their budgets, sinapi_* rows, budget_settings and the CRM
 * rows the budget cases create first) and those folders.
 *
 * Run: npm run check:orcamentos:db   (local only: the local Postgres up, a valid .env, files on the local disk)
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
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
import { budgetHeaderSchema, newBudgetSchema } from "@/lib/budget/rules";

const connectionString = process.env.DATABASE_URL;
assertLocalDatabase("check:orcamentos:db", connectionString);
assertLocalRedis("check:orcamentos:db");
assertLocalStorage("check:orcamentos:db");
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });

const stamp = Date.now().toString(36);
const ctx = { orgA: "", orgB: "" };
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
    const orgs = [ctx.orgA, ctx.orgB].filter(Boolean);
    if (orgs.length) {
      const where = { organizationId: { in: orgs } };
      // Budgets first: budget_versions.sinapiTableId → sinapi_tables is RESTRICT (their versions go in cascade).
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
