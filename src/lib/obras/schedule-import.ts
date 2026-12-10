/**
 * The schedule spreadsheet (spec etapa 2 §1, "Importar planilha"), pure: the browser reads the file, keeps only the
 * columns the import reads (projectScheduleRows) and shows the preview with it; importSchedule runs the same parse again
 * on the server over the same cells (the preview is never trusted). check:obras imports it with exceljs passed in; the
 * browser loads exceljs only when a file is chosen.
 */
import type { CellValue, Workbook } from "exceljs";
import { dateToDay, isDay } from "@/lib/obras/dates";
import {
  ACTIVITY_BUDGET_MAX,
  ACTIVITY_NAME_MAX,
  SCHEDULE_MAX_DEPTH,
  SCHEDULE_MAX_ITEMS,
  SCHEDULE_CELL_MAX,
  isScheduleDay,
} from "@/lib/obras/schedule";

/** A cell as it travels to the server: text, a number (an .xlsx number cell) or empty. .xlsx dates come as "AAAA-MM-DD". */
export type ScheduleCell = string | number | null;

export type ImportErrorCode =
  | "header"
  | "empty"
  | "tooMany"
  | "codeFormat"
  | "codeRepeated"
  | "tooDeep"
  | "parentMissing"
  | "nameMissing"
  | "nameLong"
  | "dateMissing"
  | "dateInvalid"
  | "dateRange"
  | "endBeforeStart"
  | "valueInvalid";
export type ImportWarningCode = "groupFieldsIgnored" | "renumbered" | "undatedLeaf";
/** `line` is the spreadsheet line (1 = the first line of the file); `count` only for "renumbered". */
export type ImportIssue<C extends string = ImportErrorCode | ImportWarningCode> = { line: number; code: C; count?: number };

export type ImportItem = {
  line: number;
  /** The code as typed ("01.10"). */
  original: string;
  /** Normalized ("1.10"): what the tree is built from. */
  key: string;
  /** The code it will have, from the order among siblings ("1.2" when 1.10 is the second child). */
  code: string;
  parentKey: string | null;
  depth: number;
  name: string;
  group: boolean;
  /** What the cells said, shown in the preview next to what was understood. */
  raw: { start: string; end: string; value: string };
  start: string | null;
  end: string | null;
  budget: number | null;
};

export type ScheduleImport = {
  /** In tree order (parents first, siblings by number). */
  items: ImportItem[];
  errors: ImportIssue<ImportErrorCode>[];
  warnings: ImportIssue<ImportWarningCode>[];
};

type Column = "codigo" | "nome" | "inicio" | "fim" | "valor";

/**
 * Header names of each column, compared by headerKey. The first name of a list wins over the others (a sheet with
 * "Item" and "Código" uses "Código"). The synonyms come from the export of the system in use today.
 */
export const SCHEDULE_HEADERS: Record<Column, readonly string[]> = {
  codigo: ["codigo", "cod", "item", "edt", "eap", "wbs"],
  nome: ["nome", "descricao", "atividade", "tarefa", "servico"],
  inicio: ["inicio", "datainicio", "dtinicio", "inicioprevisto"],
  fim: ["fim", "termino", "datafim", "datatermino", "dtfim", "dttermino", "fimprevisto", "terminoprevisto"],
  valor: ["valor", "valororcado", "orcado", "orcamento", "custo", "custoorcado", "custoprevisto"],
};

/** The five columns, in the order the projection sends them. */
const COLUMNS = Object.keys(SCHEDULE_HEADERS) as Column[];

/** A header without case, accents, spaces, ".", "-" or "_" ("Data Início" → "datainicio"). */
export function headerKey(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[\s._-]+/g, "");
}

const cellText = (c: ScheduleCell | undefined): string => (c == null ? "" : typeof c === "number" ? String(c) : c.trim());
const isBlankRow = (row: readonly ScheduleCell[]) => Array.from(row, cellText).every((t) => t === "");
/**
 * A cell as the import reads it: a text trimmed, cut at SCHEDULE_CELL_MAX and trimmed again; a number or an empty cell
 * as it is. Idempotent, so the projection (made of clipped cells) reads exactly like the original.
 */
const clipCell = (c: ScheduleCell | undefined): ScheduleCell =>
  c == null ? null : typeof c === "number" ? c : c.trim().slice(0, SCHEDULE_CELL_MAX).trim();

type Columns = Partial<Record<Column, number>>;

function columnsOf(row: readonly ScheduleCell[]): Columns {
  const keys = Array.from(row, (c) => headerKey(cellText(c)));
  const out: Columns = {};
  for (const column of COLUMNS) {
    for (const name of SCHEDULE_HEADERS[column]) {
      const at = keys.indexOf(name);
      if (at !== -1) {
        out[column] = at;
        break;
      }
    }
  }
  return out;
}

/** The value is optional; the other four columns are required. */
const hasRequiredColumns = (col: Columns) =>
  col.codigo !== undefined && col.nome !== undefined && col.inicio !== undefined && col.fim !== undefined;

/** The five cells of a line, in COLUMNS order (null where the sheet has no such column). */
const pick = (row: readonly ScheduleCell[], col: Columns): ScheduleCell[] =>
  COLUMNS.map((c) => {
    const at = col[c];
    return at === undefined ? null : clipCell(row[at]);
  });

const EXCEL_EPOCH = Date.UTC(1899, 11, 30);
const EXCEL_LAST_SERIAL = 2_958_465; // 31/12/9999

/**
 * A date cell: "dd/mm/aaaa" (day and month with 1 or 2 digits) or "aaaa-mm-dd", with any time after it dropped
 * ("03/12/2026 14:30"), or an Excel serial (days since 30/12/1899: an .xlsx date cell without the date format). Null
 * when it is not a real day; a 2-digit year is never read as 00xx. The 2000-2100 range is checked by the caller.
 */
export function parseImportDay(cell: ScheduleCell): string | null {
  if (typeof cell === "number") {
    if (!Number.isFinite(cell) || cell < 1 || cell > EXCEL_LAST_SERIAL) return null;
    return new Date(EXCEL_EPOCH + Math.floor(cell) * 86_400_000).toISOString().slice(0, 10);
  }
  const s = (cell ?? "").trim();
  const br = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:[ T]\d{1,2}:\d{2}(?::\d{2})?)?$/.exec(s);
  const iso = /^(\d{4})-(\d{2})-(\d{2})(?:[ T]\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/.exec(s);
  const day = br
    ? `${br[3]}-${br[2].padStart(2, "0")}-${br[1].padStart(2, "0")}`
    : iso
      ? `${iso[1]}-${iso[2]}-${iso[3]}`
      : null;
  return day !== null && isDay(day) ? day : null;
}

/**
 * An amount in reais: "1.234,56", "1234,56", "R$ 1.234", "1234.56" (a CSV with a decimal point) or an .xlsx number. A
 * point followed by exactly three digits is a thousands separator ("1.234" = 1234, the Brazilian reading; the preview
 * shows what was understood). Null when it is not a valid amount: negative, over the limit, "1,234.56" or anything else.
 */
export function parseBrlAmount(cell: ScheduleCell): number | null {
  let n: number;
  if (typeof cell === "number") n = cell;
  else {
    const s = (cell ?? "").replace(/R\$/gi, "").replace(/[\s ]/g, "");
    if (/^\d{1,3}(\.\d{3})*,\d{1,2}$|^\d+,\d{1,2}$/.test(s)) n = Number(s.replace(/\./g, "").replace(",", "."));
    else if (/^\d{1,3}(\.\d{3})+$/.test(s)) n = Number(s.replace(/\./g, ""));
    else if (/^\d+(\.\d{1,2})?$/.test(s)) n = Number(s);
    else return null;
  }
  if (!Number.isFinite(n) || n < 0 || n > ACTIVITY_BUDGET_MAX) return null;
  return Math.round(n * 100) / 100;
}

const segments = (key: string) => key.split(".").map(Number);

function byNumber(a: ImportItem, b: ImportItem): number {
  const x = segments(a.key);
  const y = segments(b.key);
  for (let i = 0; i < Math.min(x.length, y.length); i++) if (x[i] !== y[i]) return x[i] - y[i];
  return x.length - y.length;
}

/**
 * The cells of a sheet (first non-empty line = the headers) as the items to create, with every problem tied to its
 * line. Nothing is imported while `errors` is not empty. A line with nothing in the five columns is skipped (a note in
 * another column is not an item). Siblings follow the NUMBER of their codes (1.2 before 1.10); a gap is renumbered
 * ("renumbered" warning, the preview shows the old code). Data or value on a group line is ignored
 * ("groupFieldsIgnored"). A value of 0 is no value, as on the screen.
 */
export function parseScheduleRows(rows: readonly (readonly ScheduleCell[])[]): ScheduleImport {
  const errors: ImportIssue<ImportErrorCode>[] = [];
  const warnings: ImportIssue<ImportWarningCode>[] = [];
  const first = rows.findIndex((row) => !isBlankRow(row));
  if (first === -1) return { items: [], errors: [{ line: 1, code: "empty" }], warnings };
  const col = columnsOf(rows[first]);
  if (!hasRequiredColumns(col)) return { items: [], errors: [{ line: first + 1, code: "header" }], warnings };

  const items: ImportItem[] = [];
  const cells: { start: ScheduleCell; end: ScheduleCell; value: ScheduleCell }[] = [];
  const keys = new Set<string>();
  for (let i = first + 1; i < rows.length; i++) {
    const [code, nameCell, start, end, value] = pick(rows[i], col);
    if (isBlankRow([code, nameCell, start, end, value])) continue;
    const line = i + 1;
    const original = cellText(code);
    if (!/^\d+(\.\d+)*$/.test(original) || segments(original).some((s) => s < 1)) {
      errors.push({ line, code: "codeFormat" });
      continue;
    }
    const segs = segments(original);
    if (segs.length > SCHEDULE_MAX_DEPTH) {
      errors.push({ line, code: "tooDeep" });
      continue;
    }
    const key = segs.join(".");
    if (keys.has(key)) {
      errors.push({ line, code: "codeRepeated" });
      continue;
    }
    keys.add(key);
    const name = cellText(nameCell);
    if (!name) errors.push({ line, code: "nameMissing" });
    else if (name.length > ACTIVITY_NAME_MAX) errors.push({ line, code: "nameLong" });
    cells.push({ start, end, value });
    items.push({
      line,
      original,
      key,
      code: key,
      parentKey: segs.length > 1 ? segs.slice(0, -1).join(".") : null,
      depth: segs.length,
      name,
      group: false,
      raw: { start: cellText(start), end: cellText(end), value: cellText(value) },
      start: null,
      end: null,
      budget: null,
    });
  }
  if (items.length === 0 && errors.length === 0) return { items, errors: [{ line: first + 1, code: "empty" }], warnings };
  if (items.length > SCHEDULE_MAX_ITEMS) errors.push({ line: items[SCHEDULE_MAX_ITEMS].line, code: "tooMany" });

  const parents = new Set(items.flatMap((it) => (it.parentKey === null ? [] : [it.parentKey])));
  const undated: number[] = [];
  for (const [n, it] of items.entries()) {
    if (it.parentKey !== null && !keys.has(it.parentKey)) errors.push({ line: it.line, code: "parentMissing" });
    if (parents.has(it.key)) {
      it.group = true;
      if (it.raw.start || it.raw.end || it.raw.value) warnings.push({ line: it.line, code: "groupFieldsIgnored" });
      continue;
    }
    // Orçamentos §5.1: a leaf with neither date is an undated item (it may have a value); with only one, an error.
    if (!it.raw.start && !it.raw.end) undated.push(it.line);
    else if (!it.raw.start || !it.raw.end) errors.push({ line: it.line, code: "dateMissing" });
    else {
      const start = parseImportDay(cells[n].start);
      const end = parseImportDay(cells[n].end);
      if (start === null || end === null) errors.push({ line: it.line, code: "dateInvalid" });
      else if (!isScheduleDay(start) || !isScheduleDay(end)) errors.push({ line: it.line, code: "dateRange" });
      else if (end < start) errors.push({ line: it.line, code: "endBeforeStart" });
      else {
        it.start = start;
        it.end = end;
      }
    }
    if (it.raw.value) {
      const budget = parseBrlAmount(cells[n].value);
      if (budget === null) errors.push({ line: it.line, code: "valueInvalid" });
      else it.budget = budget > 0 ? budget : null;
    }
  }

  // One warning for all of them, like "renumbered": a budget sheet may have hundreds, and the screen lists a few.
  if (undated.length > 0) warnings.push({ line: Math.min(...undated), code: "undatedLeaf", count: undated.length });

  items.sort(byNumber);
  const count = new Map<string | null, number>();
  const codeOf = new Map<string, string>();
  for (const it of items) {
    const n = (count.get(it.parentKey) ?? 0) + 1;
    count.set(it.parentKey, n);
    const parentCode = it.parentKey === null ? null : (codeOf.get(it.parentKey) ?? it.parentKey);
    it.code = parentCode === null ? String(n) : `${parentCode}.${n}`;
    codeOf.set(it.key, it.code);
  }
  const renumbered = items.filter((it) => it.code !== it.key);
  if (renumbered.length > 0) {
    warnings.push({ line: Math.min(...renumbered.map((it) => it.line)), code: "renumbered", count: renumbered.length });
  }
  const byLine = (a: { line: number }, b: { line: number }) => a.line - b.line;
  return { items, errors: errors.sort(byLine), warnings: warnings.sort(byLine) };
}

/**
 * Only what the import reads, for the trip to the server (a wide export would pass the cell cap and the 1 MB body
 * limit of a server action): the header rewritten with the main names, the five columns in COLUMNS order, the blank
 * lines before and between kept as empty rows (line numbers do not change) and the blank lines at the end cut.
 * parseScheduleRows reads the projection exactly as it reads the original rows: same items, errors and warnings, on the
 * same lines (check:obras proves it on a 40-column sheet). Each text cell travels clipped (clipCell), within the
 * server's cap.
 */
export function projectScheduleRows(rows: readonly (readonly ScheduleCell[])[]): ScheduleCell[][] {
  const first = rows.findIndex((row) => !isBlankRow(row));
  if (first === -1) return [];
  const lead: ScheduleCell[][] = Array.from({ length: first }, () => []);
  const col = columnsOf(rows[first]);
  if (!hasRequiredColumns(col)) {
    // All the parse says is "header" on this line: one cell of the header keeps it there (one cell names one column
    // at most, never the four required).
    const text = Array.from(rows[first], cellText).find((t) => t !== "") ?? "";
    return [...lead, [text.slice(0, 200)]];
  }
  const out: ScheduleCell[][] = [...lead, COLUMNS.map((c) => (col[c] === undefined ? null : SCHEDULE_HEADERS[c][0]))];
  for (let i = first + 1; i < rows.length; i++) {
    const cells = pick(rows[i], col);
    out.push(isBlankRow(cells) ? [] : cells);
  }
  let end = out.length;
  while (end > first + 1 && out[end - 1].length === 0) end--;
  return out.slice(0, end);
}

/** One .xlsx cell by its value, never by `cell.text` (for a date, exceljs puts Date.toString() in the browser's zone there). */
function cellValue(value: CellValue): ScheduleCell {
  const v = value !== null && typeof value === "object" && "result" in value ? value.result : value;
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : dateToDay(v); // exceljs reads Excel dates as UTC
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string") return v.trim() || null;
  if (typeof v === "boolean") return String(v);
  if (v !== null && typeof v === "object" && "richText" in v) return v.richText.map((p) => p.text).join("").trim() || null;
  if (v !== null && typeof v === "object" && "text" in v) return String(v.text).trim() || null; // a link
  return null;
}

/**
 * The first worksheet of an .xlsx as rows of cells for parseScheduleRows. Empty lines stay as empty rows, so line
 * numbers match the file. exceljs comes in as a parameter, as in xlsxSheets.
 */
export async function xlsxScheduleRows(
  excel: { Workbook: new () => Workbook },
  data: ArrayBuffer,
): Promise<ScheduleCell[][]> {
  const wb = new excel.Workbook();
  await wb.xlsx.load(data);
  const sheet = wb.worksheets[0];
  const rows: ScheduleCell[][] = [];
  sheet?.eachRow({ includeEmpty: true }, (row, rowNumber) => {
    const cells: ScheduleCell[] = [];
    row.eachCell({ includeEmpty: true }, (c, column) => {
      cells[column - 1] = cellValue(c.value);
    });
    rows[rowNumber - 1] = Array.from(cells, (c) => c ?? null);
  });
  return Array.from(rows, (r) => r ?? []);
}
