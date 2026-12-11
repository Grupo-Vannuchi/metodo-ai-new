/**
 * The layout of the Caixa's monthly SINAPI workbook and the parser of one cell. Pure: no exceljs, no database; the
 * screen imports the error codes and `columnLetter` from here.
 *
 * The texts below (sheet names, row labels, headers, the "Tipo Item" values) are the Caixa's. Every comparison is made
 * with the spaces collapsed: "Código do\nInsumo" in the file is "Código do Insumo" here.
 */

export const SINAPI_UFS = [
  "AC", "AL", "AM", "AP", "BA", "CE", "DF", "ES", "GO", "MA", "MG", "MS", "MT", "PA",
  "PB", "PE", "PI", "PR", "RJ", "RN", "RO", "RR", "RS", "SC", "SE", "SP", "TO",
] as const;
export type SinapiUf = (typeof SINAPI_UFS)[number];

/** Same values as the Prisma enum `SinapiRegime`, kept here so the client never imports @prisma/client. */
export const SINAPI_REGIMES = ["ONERADO", "DESONERADO"] as const;
export type SinapiRegimeName = (typeof SINAPI_REGIMES)[number];

/** Same values as the Prisma enum `SinapiItemKind`. */
export type SinapiKind = "INPUT" | "COMPOSITION";

export function isSinapiUf(v: unknown): v is SinapiUf {
  return typeof v === "string" && (SINAPI_UFS as readonly string[]).includes(v);
}

export function isSinapiRegime(v: unknown): v is SinapiRegimeName {
  return typeof v === "string" && (SINAPI_REGIMES as readonly string[]).includes(v);
}

/** The upload's ceiling (spec 2026-12-08 §2). The file of 10/2026 has 13.8 MB. */
export const SINAPI_MAX_BYTES = 30 * 1024 * 1024;
export const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

export const INPUT_SHEET = { ONERADO: "ISD", DESONERADO: "ICD" } as const;
export const COMPOSITION_SHEET = { ONERADO: "CSD", DESONERADO: "CCD" } as const;
export const RECIPE_SHEET = "Analítico";

/** The five sheets read, in the order they come out of the Caixa's zip (plan D2). The others (Menu, Busca, ISE, CSE,
 *  "Analítico com Custo") are never read. */
export const REQUIRED_SHEETS = ["ISD", "ICD", "CSD", "CCD", "Analítico"] as const;
export type SinapiSheet = (typeof REQUIRED_SHEETS)[number];
export type PriceSheet = Exclude<SinapiSheet, typeof RECIPE_SHEET>;

export function isRequiredSheet(name: string): name is SinapiSheet {
  return (REQUIRED_SHEETS as readonly string[]).includes(name);
}

export const MONTH_ROW = 3;
export const LABEL_ROW = 4;
/** In CSD/CCD the state of each cost column is in row 9; row 10 says "Custo (R$)" over it. */
export const COMPOSITION_UF_ROW = 9;
export const HEADER_ROW = 10;
export const FIRST_DATA_ROW = 11;

export const MONTH_LABEL = "Mês de Referência:";
export const REGIME_OF_SHEET: Record<PriceSheet, SinapiRegimeName> = {
  ISD: "ONERADO",
  ICD: "DESONERADO",
  CSD: "ONERADO",
  CCD: "DESONERADO",
};
export const REGIME_LABEL: Record<SinapiRegimeName, string> = {
  ONERADO: "(SEM DESONERAÇÃO)",
  DESONERADO: "(COM DESONERAÇÃO)",
};
/** The column of row 4 that carries REGIME_LABEL. */
export const LABEL_COLUMN: Record<PriceSheet, number> = { ISD: 5, ICD: 5, CSD: 4, CCD: 4 };

export const INPUT_HEADER = [
  "Classificação",
  "Código do Insumo",
  "Descrição do Insumo",
  "Unidade",
  "Origem de Preço",
] as const;
export const COMPOSITION_HEADER = ["Grupo", "Código da Composição", "Descrição", "Unidade"] as const;
export const COST_HEADER = "Custo (R$)";
export const RECIPE_HEADER = [
  "Grupo",
  "Código da Composição",
  "Tipo Item",
  "Código do Item",
  "Descrição",
  "Unidade",
  "Coeficiente",
  "Situação",
] as const;
/** Where the state columns start: ISD/ICD by row 10, CSD/CCD by row 9. They are always found by their text. */
export const INPUT_FIRST_UF_COLUMN = 6;
export const COMPOSITION_FIRST_UF_COLUMN = 5;

/** The data columns of ISD/ICD and CSD/CCD. */
export const COL = { group: 1, code: 2, description: 3, unit: 4 } as const;
/** The data columns of the Analítico. */
export const RECIPE_COL = { group: 1, composition: 2, kind: 3, item: 4, description: 5, unit: 6, coefficient: 7 } as const;
/** "Tipo Item" of the Analítico. A row with it blank (and no item code or coefficient) is a composition's head. */
export const RECIPE_KIND: ReadonlyMap<string, SinapiKind> = new Map([
  ["INSUMO", "INPUT"],
  ["COMPOSICAO", "COMPOSITION"],
]);
/** Text cuts (plan D13). The file of 10/2026 reaches 425, 6 and 91. */
export const TEXT_MAX = { description: 1000, unit: 20, group: 200 } as const;

export const SINAPI_ERROR_CODES = [
  "not_xlsx",
  "sheet_order",
  "missing_sheet",
  "bad_month",
  "month_mismatch",
  "bad_label",
  "bad_header",
  "missing_uf",
  "bad_cell",
  "item_before_head",
  "duplicate_row",
  "duplicate_rows",
  "file_missing",
  "month_in_progress",
  "nothing_new",
  "republished",
  "abandoned",
] as const;
export type SinapiErrorCode = (typeof SINAPI_ERROR_CODES)[number];

/** Why an import failed, as stored in `SinapiImport.error` and shown translated (`sinapi.upload.fail.<code>`). */
export type SinapiErrorInfo = {
  code: SinapiErrorCode;
  sheet?: string;
  row?: number;
  /** Last row of a batch (`duplicate_rows`). */
  rowTo?: number;
  column?: number;
  uf?: string;
};

export class SinapiError extends Error {
  readonly info: SinapiErrorInfo;

  constructor(info: SinapiErrorInfo, options?: { cause?: unknown }) {
    super(`SINAPI import failed: ${info.code}`, options);
    this.name = "SinapiError";
    this.info = info;
  }
}

export function badCell(sheet: string, row: number, column: number): SinapiError {
  return new SinapiError({ code: "bad_cell", sheet, row, column });
}

/** "A", "Z", "AA", "BF"... of a column counted from 1. */
export function columnLetter(column: number): string {
  let n = column;
  let s = "";
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

/** The text of a cell: a string, a number, or exceljs's rich text. Anything else (formula, date, error) is null. */
export function cellText(v: unknown): string | null {
  if (typeof v === "string") return v;
  if (typeof v === "number") return String(v);
  if (v !== null && typeof v === "object" && "richText" in v) {
    const parts = (v as { richText: unknown }).richText;
    if (!Array.isArray(parts)) return null;
    return parts.map((p: { text?: unknown }) => (typeof p?.text === "string" ? p.text : "")).join("");
  }
  return null;
}

export function normalized(s: string): string {
  return s.replace(/\s+/g, " ").trim();
}

export function isBlankCell(v: unknown): boolean {
  if (v === null || v === undefined) return true;
  const t = cellText(v);
  return t !== null && normalized(t) === "";
}

/** A row with every cell blank is ignored (plan D13). exceljs gives a sparse array; `every` skips the holes. */
export function isBlankRow(values: readonly unknown[]): boolean {
  return values.every(isBlankCell);
}

/** "10/2026" → "2026-10"; anything else is null. */
export function parseMonth(text: string | null): string | null {
  if (text === null) return null;
  const m = /^(\d{2})\/(\d{4})$/.exec(normalized(text));
  if (!m) return null;
  const month = Number(m[1]);
  const year = Number(m[2]);
  if (month < 1 || month > 12 || year < 2000 || year > 2100) return null;
  return `${m[2]}-${m[1]}`;
}

/** "2026-10" → 2026-10-01T00:00:00Z, the value of a `@db.Date` month column. */
export function monthDate(month: string): Date {
  return new Date(`${month}-01T00:00:00.000Z`);
}

/** The inverse of `monthDate`. */
export function monthKey(d: Date): string {
  return d.toISOString().slice(0, 7);
}

/** The code at the end of the Caixa's link formula: HYPERLINK("#"&CELL(...MATCH(104658,...)...),104658). */
const LINK_CODE = /,\s*(\d{1,10})\s*\)\s*$/;

/** A SINAPI code: a whole number, a string of digits, or the Caixa's link formula. Leading zeros are dropped, so the
 *  same code read as a number in one sheet and as text in another is the same string. */
export function codeOf(v: unknown): string | null {
  if (typeof v === "number") return Number.isInteger(v) && v > 0 && v < 1e10 ? String(v) : null;
  if (typeof v === "string") {
    const t = v.trim();
    return /^\d{1,10}$/.test(t) && Number(t) > 0 ? String(Number(t)) : null;
  }
  if (v !== null && typeof v === "object" && "formula" in v) {
    const f = (v as { formula: unknown }).formula;
    const m = typeof f === "string" ? LINK_CODE.exec(f) : null;
    return m && Number(m[1]) > 0 ? String(Number(m[1])) : null;
  }
  return null;
}

/**
 * A price, a cost or a coefficient (plan D12): null when the cell is blank; undefined when it is out of format (text,
 * negative, not finite, or 10^11 and up, which would not fit the columns); otherwise the number with the column's
 * places (2 for prices and costs, 7 for coefficients).
 */
export function decimalOf(v: unknown, places: 2 | 7): string | null | undefined {
  if (isBlankCell(v)) return null;
  if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || v >= 1e11) return undefined;
  return v.toFixed(places);
}

/** A text cell with the spaces collapsed and cut at `max`; null when blank or not text. */
export function textOf(v: unknown, max: number): string | null {
  const t = cellText(v);
  if (t === null) return null;
  const n = normalized(t);
  return n === "" ? null : n.slice(0, max);
}
