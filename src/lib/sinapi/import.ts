import "server-only";
import type { Prisma, SinapiImportStatus } from "@prisma/client";
import { tenantDb, type TenantDb } from "@/lib/tenant-db";
import { deleteMedia, readPrivateBytes } from "@/lib/storage/blob";
import {
  newCursor,
  pairsOf,
  parseCursor,
  parseSinapiError,
  progressOf,
  type SinapiPair,
  type SinapiProgress,
  type SinapiTablePair,
} from "@/lib/sinapi/cursor";
import {
  SinapiError,
  isSinapiUf,
  monthDate,
  monthKey,
  type SinapiErrorInfo,
  type SinapiRegimeName,
  type SinapiUf,
} from "@/lib/sinapi/layout";
import {
  insertSinapiItems,
  insertSinapiPrices,
  insertSinapiRecipeLines,
  isDuplicateRow,
  type SinapiWriteScope,
} from "@/lib/sinapi/bulk-insert";
import { lockSinapiMonth, lockSinapiUpload, tryLockSinapiSlice } from "@/lib/sinapi/locks";
import { readSlice, validateWorkbook, type KnownCodes, type SliceBatch } from "@/lib/sinapi/read";

/**
 * The SINAPI import in slices (spec 2026-12-08 §2; plan D3–D14). One call of `runSlice` = one slice, in one
 * transaction: the batches and the cursor are written together (D10), so a slice that fails leaves nothing behind
 * and the next one starts again from the saved cursor. The rows of the file (catalog, prices, recipe) go through
 * `bulk-insert.ts` (plan D22) and the stored recipe's counts through `$queryRaw`, both with the `organizationId` by
 * hand; every other query goes through `tenantDb`.
 */

/** A slice stops reading after this long, counted from the start of the call (download included; plan D7). The
 *  Hostinger proxy cuts a request at about 60 s. Confirmed by the measurement (scripts/measure-sinapi-slice.ts). */
export const SINAPI_SLICE_BUDGET_MS = 20_000;
/** An import with no slice for this long is abandoned (spec §2), checked when the screen opens and on upload. */
export const SINAPI_ABANDON_MS = 2 * 60 * 60 * 1000;
const SLICE_TX = { maxWait: 5_000, timeout: 50_000 } as const;
const CLEANUP_TX = { maxWait: 5_000, timeout: 45_000 } as const;
const ACTIVE: SinapiImportStatus[] = ["UPLOADED", "READING"];

export type SliceOutcome =
  | { status: "busy" }
  | { status: "not_found" }
  | { status: "reading"; progress: SinapiProgress | null }
  | { status: "ready"; skipped: SinapiPair[] }
  | { status: "failed"; error: SinapiErrorInfo };

/** For the checks and the measurement only; the app never passes them. */
export type SliceDeps = {
  /** Reads the uploaded file (default: readPrivateBytes). */
  readBytes?: (fileRef: string) => Promise<Buffer | null>;
  /** The slice's clock (default: SINAPI_SLICE_BUDGET_MS from the start of the call). */
  makeStop?: (startedAt: number) => () => boolean;
  /** "Now", for the abandonment (default: the clock). */
  now?: () => Date;
};

type SliceTx = Pick<Prisma.TransactionClient, "$queryRaw" | "$executeRaw"> &
  Pick<TenantDb, "sinapiImport" | "sinapiItem" | "sinapiTable" | "sinapiPrice">;

/** The import changed under the slice (failed, finished or claimed by another call): roll back and report it as it is. */
class SliceGone extends Error {}

function budgetStop(startedAt: number): () => boolean {
  return () => Date.now() - startedAt >= SINAPI_SLICE_BUDGET_MS;
}

/**
 * The batch's rows, in the caller's transaction, by `bulk-insert.ts` (plan D22). Nothing skips duplicates: a repeated
 * row is a failed import, with the sheet and the rows of the batch (`duplicate_rows`, D9).
 */
async function writeBatch(tx: SliceTx, scope: SinapiWriteScope, b: SliceBatch) {
  try {
    await insertSinapiItems(tx, scope, b.items);
    await insertSinapiPrices(tx, scope, b.prices);
    await insertSinapiRecipeLines(tx, scope, b.lines);
  } catch (cause) {
    if (isDuplicateRow(cause)) {
      throw new SinapiError({ code: "duplicate_rows", sheet: b.sheet, row: b.fromRow, rowTo: b.toRow }, { cause });
    }
    throw cause;
  }
}

/** The month's catalog codes already written (by earlier slices of this import). */
async function loadKnown(tx: SliceTx, month: Date): Promise<KnownCodes> {
  const rows = await tx.sinapiItem.findMany({ where: { month }, select: { kind: true, code: true } });
  const known = { INPUT: new Set<string>(), COMPOSITION: new Set<string>() };
  for (const r of rows) known[r.kind].add(r.code);
  return known;
}

const NO_CODES: KnownCodes = { INPUT: new Set(), COMPOSITION: new Set() };

type ImportRow = {
  id: string;
  status: SinapiImportStatus;
  month: Date | null;
  ufs: string[];
  regimes: SinapiRegimeName[];
  fileRef: string | null;
  cursor: Prisma.JsonValue;
  createdById: string | null;
};

/** The first slice (plan D6): checks the whole file, takes the month, decides the pairs, the catalog and the
 *  "republished" case, creates the tables (not ready) and saves the cursor. No price yet. */
async function firstSlice(
  tx: SliceTx,
  organizationId: string,
  imp: ImportRow,
  readBytes: (ref: string) => Promise<Buffer | null>,
): Promise<SliceOutcome> {
  const bytes = imp.fileRef ? await readBytes(imp.fileRef) : null;
  if (!bytes) throw new SinapiError({ code: "file_missing" });
  const ufs = imp.ufs.filter(isSinapiUf);
  const check = await validateWorkbook(bytes, ufs, imp.regimes);
  const month = monthDate(check.month);

  await lockSinapiMonth(tx, organizationId, check.month);
  const running = await tx.sinapiImport.count({
    where: { id: { not: imp.id }, month, status: { in: ACTIVE } },
  });
  if (running > 0) throw new SinapiError({ code: "month_in_progress" });

  const existing = await tx.sinapiTable.findMany({ where: { month }, select: { uf: true, regime: true } });
  const taken = new Set(existing.map((t) => `${t.uf}:${t.regime}`));
  const chosen = pairsOf(ufs, imp.regimes);
  const skipped = chosen.filter((p) => taken.has(`${p.uf}:${p.regime}`));
  const fresh = chosen.filter((p) => !taken.has(`${p.uf}:${p.regime}`));
  if (fresh.length === 0) throw new SinapiError({ code: "nothing_new" });

  const catalog = (await tx.sinapiItem.count({ where: { month } })) === 0;
  if (!catalog) {
    const [stored] = await tx.$queryRaw<{ compositions: number; lines: number }[]>`
      SELECT COUNT(DISTINCT "compositionCode")::int AS compositions, COUNT(*)::int AS lines
      FROM "sinapi_recipe_lines"
      WHERE "organizationId" = ${organizationId} AND "month" = ${month}::date`;
    if (stored?.compositions !== check.recipe.compositions || stored?.lines !== check.recipe.lines) {
      throw new SinapiError({ code: "republished" });
    }
  }

  const pairs: SinapiTablePair[] = [];
  for (const p of fresh) {
    const t = await tx.sinapiTable.create({
      data: { organizationId, month, uf: p.uf, regime: p.regime, importId: imp.id, createdById: imp.createdById },
      select: { id: true },
    });
    pairs.push({ ...p, tableId: t.id });
  }
  const cursor = newCursor({ month: check.month, pairs, skipped, catalog });
  const moved = await tx.sinapiImport.updateMany({
    where: { id: imp.id, status: "UPLOADED" },
    data: { status: "READING", month, cursor, lastSliceAt: new Date() },
  });
  if (moved.count !== 1) throw new SliceGone();
  return { status: "reading", progress: progressOf(cursor) };
}

/** Any later slice: reads from the cursor until the budget ends; the last one counts each table and turns the tables
 *  and the import ready together. */
async function nextSlice(
  tx: SliceTx,
  organizationId: string,
  imp: ImportRow,
  deps: { readBytes: (ref: string) => Promise<Buffer | null>; stop: () => boolean },
): Promise<{ outcome: SliceOutcome; fileToDelete: string | null }> {
  const cursor = parseCursor(imp.cursor);
  if (!cursor || !imp.month) throw new Error(`SINAPI import ${imp.id}: unreadable cursor`);
  const month = imp.month;
  await lockSinapiMonth(tx, organizationId, cursor.month);
  // The claim: under the month lock, the import must still be running (a cleanup may have just failed it).
  const claim = await tx.sinapiImport.updateMany({
    where: { id: imp.id, status: "READING" },
    data: { lastSliceAt: new Date() },
  });
  if (claim.count !== 1) throw new SliceGone();

  const bytes = imp.fileRef ? await deps.readBytes(imp.fileRef) : null;
  if (!bytes) throw new SinapiError({ code: "file_missing" });
  const known = cursor.catalog ? await loadKnown(tx, month) : NO_CODES;
  const result = await readSlice({
    bytes,
    cursor,
    known,
    stop: deps.stop,
    sink: (b) => writeBatch(tx, { organizationId, importId: imp.id, month }, b),
  });

  // Every write below must hit its row (nothing goes missing in silence): a zero rolls the whole slice back. Under the
  // month lock and after the claim a zero cannot happen today; the check keeps it that way if that ever changes.
  if (!result.done) {
    const saved = await tx.sinapiImport.updateMany({
      where: { id: imp.id, status: "READING" },
      data: { cursor: result.cursor, lastSliceAt: new Date() },
    });
    if (saved.count !== 1) throw new SliceGone();
    return { outcome: { status: "reading", progress: progressOf(result.cursor) }, fileToDelete: null };
  }

  const tableIds = cursor.pairs.map((p) => p.tableId);
  const [byKind, noCost] = await Promise.all([
    tx.sinapiPrice.groupBy({ by: ["tableId", "kind"], where: { tableId: { in: tableIds } }, _count: { _all: true } }),
    tx.sinapiPrice.groupBy({
      by: ["tableId"],
      where: { tableId: { in: tableIds }, kind: "COMPOSITION", value: 0 },
      _count: { _all: true },
    }),
  ]);
  for (const id of tableIds) {
    const count = (kind: "INPUT" | "COMPOSITION") =>
      byKind.find((g) => g.tableId === id && g.kind === kind)?._count._all ?? 0;
    const table = await tx.sinapiTable.updateMany({
      where: { id, importId: imp.id },
      data: {
        ready: true,
        inputCount: count("INPUT"),
        compositionCount: count("COMPOSITION"),
        noCostCount: noCost.find((g) => g.tableId === id)?._count._all ?? 0,
      },
    });
    if (table.count !== 1) throw new SliceGone();
  }
  const done = await tx.sinapiImport.updateMany({
    where: { id: imp.id, status: "READING" },
    data: { status: "READY", cursor: result.cursor, fileRef: null, lastSliceAt: new Date() },
  });
  if (done.count !== 1) throw new SliceGone();
  return { outcome: { status: "ready", skipped: cursor.skipped }, fileToDelete: imp.fileRef };
}

/** What a call reports when the slice did not run: the import as it is now. */
async function currentOutcome(organizationId: string, importId: string): Promise<SliceOutcome> {
  const imp = await tenantDb(organizationId).sinapiImport.findFirst({
    where: { id: importId },
    select: { status: true, cursor: true, error: true },
  });
  if (!imp) return { status: "not_found" };
  if (imp.status === "READY") return { status: "ready", skipped: parseCursor(imp.cursor)?.skipped ?? [] };
  // failImport always writes a valid error; "abandoned" only covers a row edited by hand.
  if (imp.status === "FAILED") return { status: "failed", error: parseSinapiError(imp.error) ?? { code: "abandoned" } };
  return { status: "reading", progress: progressOf(parseCursor(imp.cursor)) };
}

/**
 * One slice of the import. "busy" when another slice holds the global lock (the screen waits and calls again). A
 * SinapiError (a cell out of format, a missing file, the abandonment...) fails the import and cleans it.
 */
export async function runSlice(organizationId: string, importId: string, deps: SliceDeps = {}): Promise<SliceOutcome> {
  const startedAt = Date.now();
  const now = deps.now ?? (() => new Date());
  const staleBefore = new Date(now().getTime() - SINAPI_ABANDON_MS);
  const readBytes = deps.readBytes ?? readPrivateBytes;
  const stop = (deps.makeStop ?? budgetStop)(startedAt);
  let fileToDelete: string | null = null;
  try {
    const outcome = await tenantDb(organizationId).$transaction(async (tx): Promise<SliceOutcome> => {
      if (!(await tryLockSinapiSlice(tx))) return { status: "busy" };
      const imp = await tx.sinapiImport.findFirst({
        where: { id: importId },
        select: {
          id: true,
          status: true,
          month: true,
          ufs: true,
          regimes: true,
          fileRef: true,
          cursor: true,
          createdById: true,
          lastSliceAt: true,
        },
      });
      if (!imp) return { status: "not_found" };
      if (!ACTIVE.includes(imp.status)) throw new SliceGone();
      if (imp.lastSliceAt < staleBefore) throw new SinapiError({ code: "abandoned" });
      if (imp.status === "UPLOADED") return firstSlice(tx, organizationId, imp, readBytes);
      const next = await nextSlice(tx, organizationId, imp, { readBytes, stop });
      fileToDelete = next.fileToDelete;
      return next.outcome;
    }, SLICE_TX);
    if (fileToDelete) await deleteMedia(fileToDelete);
    return outcome;
  } catch (e) {
    if (e instanceof SliceGone) return currentOutcome(organizationId, importId);
    if (e instanceof SinapiError) {
      if (e.info.code !== "abandoned") console.error("[sinapi] import failed", importId, e.info, e.cause ?? "");
      await failImport(organizationId, importId, e.info, e.info.code === "abandoned" ? { staleBefore } : {});
      return currentOutcome(organizationId, importId);
    }
    throw e;
  }
}

/**
 * Fails a running import and removes everything it wrote, by its `importId` (note b: only here): its tables (the
 * prices go in cascade), the catalog and the recipe it wrote, and the file. Under the month lock, so an import of
 * the same month that starts next sees the month without them. With `staleBefore`, only if no slice ran since then
 * (the abandonment never kills an import that just moved). True when this call failed it.
 */
export async function failImport(
  organizationId: string,
  importId: string,
  error: SinapiErrorInfo,
  opts: { staleBefore?: Date } = {},
): Promise<boolean> {
  const db = tenantDb(organizationId);
  const imp = await db.sinapiImport.findFirst({
    where: { id: importId, status: { in: ACTIVE } },
    select: { month: true, fileRef: true },
  });
  if (!imp) return false;
  const failed = await db.$transaction(async (tx) => {
    if (imp.month) await lockSinapiMonth(tx, organizationId, monthKey(imp.month));
    const moved = await tx.sinapiImport.updateMany({
      where: {
        id: importId,
        status: { in: ACTIVE },
        ...(opts.staleBefore ? { lastSliceAt: { lt: opts.staleBefore } } : {}),
      },
      data: { status: "FAILED", error, fileRef: null },
    });
    if (moved.count !== 1) return false;
    await tx.sinapiTable.deleteMany({ where: { importId } });
    await tx.sinapiItem.deleteMany({ where: { importId } });
    await tx.sinapiRecipeLine.deleteMany({ where: { importId } });
    return true;
  }, CLEANUP_TX);
  if (failed && imp.fileRef) await deleteMedia(imp.fileRef);
  return failed;
}

/** The abandonment without a cron (spec §2): called when the screen opens and before an upload. */
export async function expireAbandonedImports(organizationId: string, now: Date = new Date()): Promise<number> {
  const staleBefore = new Date(now.getTime() - SINAPI_ABANDON_MS);
  const stale = await tenantDb(organizationId).sinapiImport.findMany({
    where: { status: { in: ACTIVE }, lastSliceAt: { lt: staleBefore } },
    select: { id: true },
    take: 10,
  });
  let expired = 0;
  for (const s of stale) {
    if (await failImport(organizationId, s.id, { code: "abandoned" }, { staleBefore })) expired++;
  }
  return expired;
}

export async function hasActiveImport(organizationId: string): Promise<boolean> {
  return (await tenantDb(organizationId).sinapiImport.count({ where: { status: { in: ACTIVE } } })) > 0;
}

/** Creates the import of an uploaded file, unless one is already running in the company (plan D3): the check and the
 *  creation under the company's upload lock. */
export async function createImport(
  organizationId: string,
  input: { ufs: SinapiUf[]; regimes: SinapiRegimeName[]; fileRef: string; createdById: string },
): Promise<{ id: string } | "in_progress"> {
  return tenantDb(organizationId).$transaction(async (tx) => {
    await lockSinapiUpload(tx, organizationId);
    if ((await tx.sinapiImport.count({ where: { status: { in: ACTIVE } } })) > 0) return "in_progress";
    const created = await tx.sinapiImport.create({
      data: { organizationId, ufs: input.ufs, regimes: input.regimes, fileRef: input.fileRef, createdById: input.createdById },
      select: { id: true },
    });
    return { id: created.id };
  });
}
