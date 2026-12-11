/**
 * The steps of a SINAPI import and the cursor where the next slice resumes (`SinapiImport.cursor`), checked with zod
 * every time it is read back. Pure: the screen imports `progressOf` and `parseSinapiError` from here.
 */
import { z } from "zod";
import {
  COMPOSITION_SHEET,
  INPUT_SHEET,
  RECIPE_SHEET,
  SINAPI_ERROR_CODES,
  SINAPI_REGIMES,
  SINAPI_UFS,
  type SinapiErrorInfo,
  type SinapiRegimeName,
  type SinapiUf,
} from "@/lib/sinapi/layout";

const regimeSchema = z.enum(SINAPI_REGIMES);
const ufSchema = z.enum(SINAPI_UFS);

const stepSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("INPUT"), sheet: z.enum(["ISD", "ICD"]), regime: regimeSchema, catalog: z.boolean() }),
  z.object({
    kind: z.literal("COMPOSITION"),
    sheet: z.enum(["CSD", "CCD"]),
    regime: regimeSchema,
    catalog: z.boolean(),
  }),
  z.object({ kind: z.literal("RECIPE"), sheet: z.literal(RECIPE_SHEET) }),
]);
export type SinapiStep = z.infer<typeof stepSchema>;

const pairSchema = z.object({ uf: ufSchema, regime: regimeSchema });
export type SinapiPair = z.infer<typeof pairSchema>;

const tablePairSchema = pairSchema.extend({ tableId: z.string().min(1).max(64) });
export type SinapiTablePair = z.infer<typeof tablePairSchema>;

const cursorSchema = z.object({
  v: z.literal(1),
  /** "AAAA-MM", read from row 3 by the first slice. */
  month: z.string().regex(/^\d{4}-\d{2}$/),
  /** The tables this import fills. */
  pairs: z.array(tablePairSchema).min(1).max(SINAPI_UFS.length * SINAPI_REGIMES.length),
  /** Chosen pairs that already existed in the month and were kept (plan D4). */
  skipped: z.array(pairSchema).max(SINAPI_UFS.length * SINAPI_REGIMES.length),
  /** True when this import writes the month's catalog and recipe (the first import of the month). */
  catalog: z.boolean(),
  steps: z.array(stepSchema).min(1).max(5),
  /** Index of the current step; equal to steps.length when every step is done. */
  at: z.number().int().min(0),
  /** Last data row of the current step already written (0 = none). */
  row: z.number().int().min(0),
  /** In the recipe step: the composition being read and its last line position. */
  recipe: z.object({ comp: z.string().min(1).max(10), pos: z.number().int().min(0) }).nullable(),
  slices: z.number().int().min(0),
});
export type SinapiCursor = z.infer<typeof cursorSchema>;

/** The steps, in the order of the Caixa's zip (plan D2): the input sheets, the composition sheets, then the recipe.
 *  With `catalog`, the first input step, the first composition step and the recipe step also write the month's
 *  catalog; the other steps write only prices. */
export function buildSteps(regimes: readonly SinapiRegimeName[], catalog: boolean): SinapiStep[] {
  const chosen = SINAPI_REGIMES.filter((r) => regimes.includes(r));
  const steps: SinapiStep[] = [];
  chosen.forEach((regime, i) => {
    steps.push({ kind: "INPUT", sheet: INPUT_SHEET[regime], regime, catalog: catalog && i === 0 });
  });
  chosen.forEach((regime, i) => {
    steps.push({ kind: "COMPOSITION", sheet: COMPOSITION_SHEET[regime], regime, catalog: catalog && i === 0 });
  });
  if (catalog) steps.push({ kind: "RECIPE", sheet: RECIPE_SHEET });
  return steps;
}

/** Every chosen state × regime, by state (in SINAPI_UFS order) then regime. */
export function pairsOf(ufs: readonly SinapiUf[], regimes: readonly SinapiRegimeName[]): SinapiPair[] {
  const rs = SINAPI_REGIMES.filter((r) => regimes.includes(r));
  return SINAPI_UFS.filter((u) => ufs.includes(u)).flatMap((uf) => rs.map((regime) => ({ uf, regime })));
}

export function newCursor(input: {
  month: string;
  pairs: SinapiTablePair[];
  skipped: SinapiPair[];
  catalog: boolean;
}): SinapiCursor {
  const regimes = SINAPI_REGIMES.filter((r) => input.pairs.some((p) => p.regime === r));
  return {
    v: 1,
    month: input.month,
    pairs: input.pairs,
    skipped: input.skipped,
    catalog: input.catalog,
    steps: buildSteps(regimes, input.catalog),
    at: 0,
    row: 0,
    recipe: null,
    slices: 0,
  };
}

export function parseCursor(json: unknown): SinapiCursor | null {
  const r = cursorSchema.safeParse(json);
  return r.success && r.data.at <= r.data.steps.length ? r.data : null;
}

const errorSchema = z.object({
  code: z.enum(SINAPI_ERROR_CODES),
  sheet: z.string().max(40).optional(),
  row: z.number().int().optional(),
  rowTo: z.number().int().optional(),
  column: z.number().int().optional(),
  uf: z.string().max(2).optional(),
});

export function parseSinapiError(json: unknown): SinapiErrorInfo | null {
  const r = errorSchema.safeParse(json);
  return r.success ? r.data : null;
}

export type SinapiProgress = { step: number; steps: number; sheet: string | null; row: number };

/** What the screen shows of a running import; null before the first slice (the file is still being checked). */
export function progressOf(cursor: SinapiCursor | null): SinapiProgress | null {
  if (!cursor) return null;
  const steps = cursor.steps.length;
  return {
    step: Math.min(cursor.at + 1, steps),
    steps,
    sheet: cursor.steps[cursor.at]?.sheet ?? null,
    row: cursor.row,
  };
}
