import "server-only";
import { Readable } from "node:stream";
import ExcelJS from "exceljs";
import type { Row } from "exceljs";
import type { SinapiCursor, SinapiPair, SinapiStep } from "@/lib/sinapi/cursor";
import {
  COL,
  COMPOSITION_FIRST_UF_COLUMN,
  COMPOSITION_HEADER,
  COMPOSITION_UF_ROW,
  COST_HEADER,
  HEADER_ROW,
  INPUT_FIRST_UF_COLUMN,
  INPUT_HEADER,
  LABEL_COLUMN,
  LABEL_ROW,
  MONTH_LABEL,
  MONTH_ROW,
  RECIPE_COL,
  RECIPE_HEADER,
  RECIPE_KIND,
  RECIPE_SHEET,
  REGIME_LABEL,
  REGIME_OF_SHEET,
  REQUIRED_SHEETS,
  SinapiError,
  TEXT_MAX,
  badCell,
  cellText,
  codeOf,
  decimalOf,
  isBlankCell,
  isBlankRow,
  isRequiredSheet,
  isSinapiUf,
  normalized,
  parseMonth,
  textOf,
  type PriceSheet,
  type SinapiKind,
  type SinapiRegimeName,
  type SinapiSheet,
  type SinapiUf,
} from "@/lib/sinapi/layout";
import { streamOrderParts } from "@/lib/sinapi/zip-order";

/**
 * Reading the Caixa's workbook with exceljs's streaming reader, one pass from the top each time: `validateWorkbook`
 * (the first slice) and `readSlice` (the others). No database: the rows go to a `sink` given by the caller. The
 * reader never goes back, so the steps follow the order of the sheets in the zip (plan D2), and a slice that resumes
 * in the middle of a sheet goes through the rows before it without keeping them.
 */

const READER_OPTIONS = {
  sharedStrings: "cache",
  hyperlinks: "ignore",
  styles: "ignore",
  worksheets: "emit",
  entries: "ignore",
} as const;

/** Rows of the sheet per batch handed to the sink (the sink splits them further, plan D22). */
export const SINAPI_BATCH_ROWS = 1000;

export type CatalogRow = { kind: SinapiKind; code: string; description: string; unit: string; group: string | null };
/** A price goes to the table of its state and regime in this import (the write finds it; plan D22). */
export type PriceRow = { uf: SinapiUf; regime: SinapiRegimeName; kind: SinapiKind; code: string; value: string | null };
export type RecipeLineRow = {
  compositionCode: string;
  position: number;
  kind: SinapiKind;
  itemCode: string;
  coefficient: string;
};
export type SliceBatch = {
  sheet: SinapiSheet;
  fromRow: number;
  toRow: number;
  items: CatalogRow[];
  prices: PriceRow[];
  lines: RecipeLineRow[];
};
/** The month's catalog codes already in the database, by kind (loaded before a catalog or recipe step). */
export type KnownCodes = Record<SinapiKind, ReadonlySet<string>>;

type SheetHead = { month: string; columns: Map<SinapiUf, number> };
type RecipeState = { comp: string; pos: number } | null;

function openWorkbook(bytes: Buffer): AsyncIterable<unknown> {
  const parts = streamOrderParts(bytes);
  if (!parts) throw new SinapiError({ code: "not_xlsx" });
  return new ExcelJS.stream.xlsx.WorkbookReader(Readable.from(parts, { objectMode: false }), READER_OPTIONS);
}

/** Errors from inside exceljs (a broken zip or XML) become "not the Caixa's .xlsx"; errors thrown by the loop body
 *  pass as they are. Leaving the loop early closes the source. */
async function* guarded<T>(source: AsyncIterable<T>): AsyncGenerator<T> {
  const it = source[Symbol.asyncIterator]();
  let finished = false;
  try {
    for (;;) {
      let step: IteratorResult<T>;
      try {
        step = await it.next();
      } catch (cause) {
        finished = true;
        throw cause instanceof SinapiError ? cause : new SinapiError({ code: "not_xlsx" }, { cause });
      }
      if (step.done) {
        finished = true;
        return;
      }
      yield step.value;
    }
  } finally {
    if (!finished) await it.return?.();
  }
}

/** exceljs sets the sheet's name on the reader object (its typings leave it out). */
function sheetName(ws: unknown): string {
  const name = (ws as { name?: unknown }).name;
  return typeof name === "string" ? name : "";
}

function rowsOf(ws: unknown): AsyncIterable<Row> {
  return ws as AsyncIterable<Row>;
}

function valuesOf(row: Row): readonly unknown[] {
  const v: unknown = row.values;
  return Array.isArray(v) ? v : [];
}

function textAt(values: readonly unknown[], column: number): string {
  const t = cellText(values[column]);
  return t === null ? "" : normalized(t);
}

function isPriceSheet(sheet: SinapiSheet): sheet is PriceSheet {
  return sheet !== RECIPE_SHEET;
}

function isInputSheet(sheet: PriceSheet): boolean {
  return sheet === "ISD" || sheet === "ICD";
}

/** ISD/ICD: each state is a column of row 10. */
function inputColumns(sheet: PriceSheet, header: readonly unknown[]): Map<SinapiUf, number> {
  const found = new Map<SinapiUf, number>();
  for (let c = INPUT_FIRST_UF_COLUMN; c < header.length; c++) {
    const uf = textAt(header, c);
    if (!isSinapiUf(uf)) continue;
    if (found.has(uf)) throw new SinapiError({ code: "bad_header", sheet, row: HEADER_ROW, column: c });
    found.set(uf, c);
  }
  return found;
}

/** CSD/CCD: each state is a column of row 9, with "Custo (R$)" under it in row 10 (the "%AS" columns are skipped). */
function compositionColumns(sheet: PriceSheet, ufRow: readonly unknown[], header: readonly unknown[]): Map<SinapiUf, number> {
  const found = new Map<SinapiUf, number>();
  for (let c = COMPOSITION_FIRST_UF_COLUMN; c < ufRow.length; c++) {
    const uf = textAt(ufRow, c);
    if (!isSinapiUf(uf)) continue;
    if (found.has(uf)) throw new SinapiError({ code: "bad_header", sheet, row: COMPOSITION_UF_ROW, column: c });
    if (textAt(header, c) !== COST_HEADER) throw new SinapiError({ code: "bad_header", sheet, row: HEADER_ROW, column: c });
    found.set(uf, c);
  }
  return found;
}

/** Rows 3, 4, 9 and 10 of a sheet: its month and, for the states asked, the column of each. */
function checkHead(
  sheet: SinapiSheet,
  kept: ReadonlyMap<number, readonly unknown[]>,
  header: readonly unknown[] | undefined,
  ufs: readonly SinapiUf[],
): SheetHead {
  const monthRow = kept.get(MONTH_ROW) ?? [];
  const month = textAt(monthRow, 1) === MONTH_LABEL ? parseMonth(cellText(monthRow[2])) : null;
  if (!month) throw new SinapiError({ code: "bad_month", sheet, row: MONTH_ROW });
  if (!header) throw new SinapiError({ code: "bad_header", sheet, row: HEADER_ROW, column: 1 });
  const labels: readonly string[] = !isPriceSheet(sheet)
    ? RECIPE_HEADER
    : isInputSheet(sheet)
      ? INPUT_HEADER
      : COMPOSITION_HEADER;
  labels.forEach((label, i) => {
    if (textAt(header, i + 1) !== label) throw new SinapiError({ code: "bad_header", sheet, row: HEADER_ROW, column: i + 1 });
  });
  const columns = new Map<SinapiUf, number>();
  if (!isPriceSheet(sheet)) return { month, columns };
  const labelColumn = LABEL_COLUMN[sheet];
  if (textAt(kept.get(LABEL_ROW) ?? [], labelColumn) !== REGIME_LABEL[REGIME_OF_SHEET[sheet]]) {
    throw new SinapiError({ code: "bad_label", sheet, row: LABEL_ROW, column: labelColumn });
  }
  const found = isInputSheet(sheet)
    ? inputColumns(sheet, header)
    : compositionColumns(sheet, kept.get(COMPOSITION_UF_ROW) ?? [], header);
  for (const uf of ufs) {
    const c = found.get(uf);
    if (c === undefined) throw new SinapiError({ code: "missing_uf", sheet, uf });
    columns.set(uf, c);
  }
  return { month, columns };
}

const KEPT_ROWS = new Set([MONTH_ROW, LABEL_ROW, COMPOSITION_UF_ROW]);

/**
 * Goes through one sheet. Rows 3, 4 and 9 are kept; the head is checked at row 10, or at the first row after it when
 * row 10 is missing (empty rows never come out of the reader). Then each data row after `after` that is not entirely
 * blank goes to `onRow`, until it returns false. Without `onRow`, the sheet is left right after row 10.
 */
async function scanSheet(
  sheet: SinapiSheet,
  ws: unknown,
  opts: {
    ufs: readonly SinapiUf[];
    month?: string;
    after?: number;
    onRow?: (head: SheetHead, row: number, values: readonly unknown[]) => Promise<boolean> | boolean;
  },
): Promise<SheetHead> {
  const kept = new Map<number, readonly unknown[]>();
  let head: SheetHead | null = null;
  const after = opts.after ?? 0;
  for await (const row of guarded(rowsOf(ws))) {
    const r = row.number;
    const values = valuesOf(row);
    if (r < HEADER_ROW) {
      if (KEPT_ROWS.has(r)) kept.set(r, values);
      continue;
    }
    if (!head) {
      head = checkHead(sheet, kept, r === HEADER_ROW ? values : undefined, opts.ufs);
      if (opts.month !== undefined && head.month !== opts.month) {
        throw new SinapiError({ code: "month_mismatch", sheet, row: MONTH_ROW });
      }
    }
    if (r === HEADER_ROW) {
      if (!opts.onRow) break;
      continue;
    }
    if (r <= after || isBlankRow(values)) continue;
    if (!opts.onRow || !(await opts.onRow(head, r, values))) break;
  }
  return head ?? checkHead(sheet, kept, undefined, opts.ufs);
}

type RecipeRow =
  | { head: true; comp: string }
  | {
      head: false;
      comp: string;
      kind: SinapiKind;
      item: string;
      description: string | null;
      unit: string | null;
      coefficient: string;
    };

/** One data row of the Analítico: a composition's head (no "Tipo Item", item code or coefficient) or one of its lines. */
function recipeRow(row: number, values: readonly unknown[]): RecipeRow {
  const comp = codeOf(values[RECIPE_COL.composition]);
  if (!comp) throw badCell(RECIPE_SHEET, row, RECIPE_COL.composition);
  const kindText = textAt(values, RECIPE_COL.kind);
  if (kindText === "" && isBlankCell(values[RECIPE_COL.item]) && isBlankCell(values[RECIPE_COL.coefficient])) {
    return { head: true, comp };
  }
  const kind = RECIPE_KIND.get(kindText);
  if (!kind) throw badCell(RECIPE_SHEET, row, RECIPE_COL.kind);
  const item = codeOf(values[RECIPE_COL.item]);
  if (!item) throw badCell(RECIPE_SHEET, row, RECIPE_COL.item);
  const coefficient = decimalOf(values[RECIPE_COL.coefficient], 7);
  if (coefficient === null || coefficient === undefined) throw badCell(RECIPE_SHEET, row, RECIPE_COL.coefficient);
  return {
    head: false,
    comp,
    kind,
    item,
    description: textOf(values[RECIPE_COL.description], TEXT_MAX.description),
    unit: textOf(values[RECIPE_COL.unit], TEXT_MAX.unit),
    coefficient,
  };
}

type RecipeWalk = { current: RecipeState; heads: Set<string> };

/** Follows the Analítico: a head opens a composition (a repeated head is `duplicate_row`); a line must belong to the
 *  open composition (`item_before_head` otherwise) and takes the next position. */
function walkRecipe(walk: RecipeWalk, row: number, values: readonly unknown[]) {
  const r = recipeRow(row, values);
  if (r.head) {
    if (walk.heads.has(r.comp)) throw new SinapiError({ code: "duplicate_row", sheet: RECIPE_SHEET, row });
    walk.heads.add(r.comp);
    walk.current = { comp: r.comp, pos: 0 };
    return null;
  }
  if (!walk.current || walk.current.comp !== r.comp) {
    throw new SinapiError({ code: "item_before_head", sheet: RECIPE_SHEET, row });
  }
  walk.current = { comp: r.comp, pos: walk.current.pos + 1 };
  return { line: r, position: walk.current.pos };
}

export type SinapiValidation = { month: string; recipe: { compositions: number; lines: number } };

/**
 * The first slice's check (plan D6): the five sheets, in the Caixa's order; the month of each (row 3) and the same in
 * all; the regime label (row 4) and the header (row 10); the columns of the chosen states, only in the sheets of the
 * chosen regimes; and every cell of the Analítico, with its counts (for the "republished" check). Stops after the
 * Analítico.
 */
export async function validateWorkbook(
  bytes: Buffer,
  ufs: readonly SinapiUf[],
  regimes: readonly SinapiRegimeName[],
): Promise<SinapiValidation> {
  const order: SinapiSheet[] = [];
  let month: string | null = null;
  let recipe: SinapiValidation["recipe"] | null = null;
  for await (const ws of guarded(openWorkbook(bytes))) {
    const name = sheetName(ws);
    if (!isRequiredSheet(name)) continue;
    if (order.includes(name)) throw new SinapiError({ code: "sheet_order", sheet: name });
    order.push(name);
    const wanted = isPriceSheet(name) && regimes.includes(REGIME_OF_SHEET[name]) ? ufs : [];
    if (isPriceSheet(name)) {
      const head = await scanSheet(name, ws, { ufs: wanted });
      month ??= head.month;
      if (head.month !== month) throw new SinapiError({ code: "month_mismatch", sheet: name, row: MONTH_ROW });
      continue;
    }
    const walk: RecipeWalk = { current: null, heads: new Set() };
    let lines = 0;
    const head = await scanSheet(name, ws, {
      ufs: [],
      onRow: (_head, r, values) => {
        if (walkRecipe(walk, r, values)) lines++;
        return true;
      },
    });
    month ??= head.month;
    if (head.month !== month) throw new SinapiError({ code: "month_mismatch", sheet: name, row: MONTH_ROW });
    recipe = { compositions: walk.heads.size, lines };
    if (order.length === REQUIRED_SHEETS.length) break;
  }
  const missing = REQUIRED_SHEETS.find((s) => !order.includes(s));
  if (missing) throw new SinapiError({ code: "missing_sheet", sheet: missing });
  if (order.some((s, i) => s !== REQUIRED_SHEETS[i]) || !month || !recipe) {
    throw new SinapiError({ code: "sheet_order" });
  }
  return { month, recipe };
}

export type SliceInput = {
  bytes: Buffer;
  cursor: SinapiCursor;
  known: KnownCodes;
  /** Writes one batch; awaited before the next row is read. */
  sink: (batch: SliceBatch) => Promise<void>;
  /** Asked after each data row: true ends the slice there. So a slice always moves at least one row. */
  stop: () => boolean;
  batchRows?: number;
};

function emptyBatch(sheet: SinapiSheet): SliceBatch {
  return { sheet, fromRow: 0, toRow: 0, items: [], prices: [], lines: [] };
}

/** One row of ISD/ICD or CSD/CCD into the batch. Only what is written is checked: the catalog's texts only in a
 *  catalog step, and only the chosen states' columns. */
function priceRow(
  step: Extract<SinapiStep, { kind: "INPUT" | "COMPOSITION" }>,
  head: SheetHead,
  tables: readonly SinapiPair[],
  known: KnownCodes,
  fresh: Record<SinapiKind, Set<string>>,
  seen: Set<string>,
  batch: SliceBatch,
  r: number,
  values: readonly unknown[],
): void {
  const sheet = step.sheet;
  const code = codeOf(values[COL.code]);
  if (!code) throw badCell(sheet, r, COL.code);
  if (seen.has(code) || (step.catalog && known[step.kind].has(code))) {
    throw new SinapiError({ code: "duplicate_row", sheet, row: r });
  }
  seen.add(code);
  if (step.catalog) {
    const description = textOf(values[COL.description], TEXT_MAX.description);
    if (!description) throw badCell(sheet, r, COL.description);
    const unit = textOf(values[COL.unit], TEXT_MAX.unit);
    if (!unit) throw badCell(sheet, r, COL.unit);
    batch.items.push({ kind: step.kind, code, description, unit, group: textOf(values[COL.group], TEXT_MAX.group) });
    fresh[step.kind].add(code);
  }
  for (const t of tables) {
    const column = head.columns.get(t.uf);
    if (column === undefined) throw new SinapiError({ code: "missing_uf", sheet, uf: t.uf });
    const value = decimalOf(values[column], 2);
    // An input with no price in a state is a line with no value (plan D11); a composition always has a cost.
    if (value === undefined || (value === null && step.kind === "COMPOSITION")) throw badCell(sheet, r, column);
    batch.prices.push({ uf: t.uf, regime: t.regime, kind: step.kind, code, value });
  }
}

/**
 * One slice: from the cursor, reads and hands batches to the sink until `stop()` says so or the steps end, and
 * returns the new cursor. The caller writes the batches and the cursor in the same transaction (plan D10), so a slice
 * that fails leaves nothing and the next one starts again from the saved cursor.
 */
export async function readSlice(input: SliceInput): Promise<{ cursor: SinapiCursor; done: boolean }> {
  const { bytes, cursor, known, sink, stop } = input;
  const batchRows = input.batchRows ?? SINAPI_BATCH_ROWS;
  const steps = cursor.steps;
  let at = cursor.at;
  let after = cursor.row;
  let recipe: RecipeState = cursor.recipe;
  let stopped = false;
  /** Catalog codes this slice added (not yet in `known`): the catalog steps' and the recipe-only inputs (plan D11). */
  const fresh: Record<SinapiKind, Set<string>> = { INPUT: new Set(), COMPOSITION: new Set() };

  for await (const ws of guarded(openWorkbook(bytes))) {
    if (stopped || at >= steps.length) break;
    const step = steps[at];
    if (sheetName(ws) !== step.sheet) continue;

    const tables = step.kind === "RECIPE" ? [] : cursor.pairs.filter((p) => p.regime === step.regime);
    const seen = new Set<string>();
    const walk: RecipeWalk = { current: recipe, heads: new Set(recipe ? [recipe.comp] : []) };
    let batch = emptyBatch(step.sheet);
    const flush = async () => {
      if (batch.fromRow > 0) await sink(batch);
      batch = emptyBatch(step.sheet);
    };

    await scanSheet(step.sheet, ws, {
      ufs: tables.map((t) => t.uf),
      month: cursor.month,
      after,
      onRow: async (head, r, values) => {
        if (step.kind === "RECIPE") {
          const w = walkRecipe(walk, r, values);
          if (w) {
            const { line, position } = w;
            batch.lines.push({
              compositionCode: line.comp,
              position,
              kind: line.kind,
              itemCode: line.item,
              coefficient: line.coefficient,
            });
            if (line.kind === "INPUT" && !known.INPUT.has(line.item) && !fresh.INPUT.has(line.item)) {
              if (!line.description) throw badCell(RECIPE_SHEET, r, RECIPE_COL.description);
              if (!line.unit) throw badCell(RECIPE_SHEET, r, RECIPE_COL.unit);
              fresh.INPUT.add(line.item);
              batch.items.push({ kind: "INPUT", code: line.item, description: line.description, unit: line.unit, group: null });
            }
          }
        } else {
          priceRow(step, head, tables, known, fresh, seen, batch, r, values);
        }
        if (batch.fromRow === 0) batch.fromRow = r;
        batch.toRow = r;
        after = r;
        recipe = walk.current;
        if (batch.toRow - batch.fromRow + 1 >= batchRows) await flush();
        if (stop()) {
          stopped = true;
          return false;
        }
        return true;
      },
    });
    await flush();
    if (!stopped) {
      at++;
      after = 0;
      recipe = null;
    }
  }
  if (!stopped && at < steps.length) throw new SinapiError({ code: "missing_sheet", sheet: steps[at].sheet });
  return {
    cursor: { ...cursor, at, row: after, recipe, slices: cursor.slices + 1 },
    done: at >= steps.length,
  };
}
