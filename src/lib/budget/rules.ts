import { z } from "zod";

/**
 * The pure rules of the budget header (Orçamentos 7c-1, spec 2026-12-08 §3): the code, the BDI and taxes limits, the
 * client. No database and no `server-only`: scripts/check-orcamentos.ts imports it.
 */

/** "0001/26": the number with 4 digits and the two-digit Brasília year (the number comes from takeYearlyNumber). */
export function budgetCode(seqNumber: number, seqYear: number): string {
  return `${String(seqNumber).padStart(4, "0")}/${String(seqYear).slice(-2)}`;
}

/** The most budgets the list shows, newest first; past it, the screen says only the newest are shown. */
export const BUDGET_LIST_MAX = 500;
/** Spec §3: 0 ≤ BDI ≤ 100% and 0 ≤ taxes ≤ 50%. With taxes at 100%, the sale price would divide by zero. */
export const BUDGET_BDI_MAX = 100;
export const BUDGET_TAX_MAX = 50;

/** A percent between 0 and `max` with at most two decimals, kept as text with two decimals for a Decimal(5,2) column.
 *  Three decimals are refused, never rounded in silence; float noise (0.1 + 0.2) is not a third decimal. */
const percent = (max: number) =>
  z
    .number()
    .min(0)
    .max(max)
    .refine((n) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-6)
    .transform((n) => (Math.round(n * 100) / 100).toFixed(2));

/** An optional id from a select; "" (nothing chosen) is null. Checked against the company in budgets.ts, not here. */
const optionalId = z
  .string()
  .trim()
  .max(64)
  .optional()
  .transform((s) => (s ? s : null));

/** The budget header the form sends (create and edit). The CRM links are checked by budgets.ts (plan 7c-1, D5). */
export const budgetHeaderSchema = z.object({
  title: z.string().trim().min(1).max(160),
  opportunityId: optionalId,
  companyId: optionalId,
  contactId: optionalId,
  clientName: z
    .string()
    .trim()
    .max(160)
    .optional()
    .transform((s) => (s ? s : null)),
  bdi: percent(BUDGET_BDI_MAX),
  tax: percent(BUDGET_TAX_MAX),
});

/** A new budget: the header and its SINAPI table (one of the company's ready tables, checked in budgets.ts). */
export const newBudgetSchema = budgetHeaderSchema.extend({
  sinapiTableId: z.string().trim().min(1).max(64),
});

/** The company's default BDI and taxes (OWNER/ADMIN). */
export const budgetDefaultsSchema = z.object({
  bdi: percent(BUDGET_BDI_MAX),
  tax: percent(BUDGET_TAX_MAX),
});

export type BudgetHeaderInput = z.input<typeof budgetHeaderSchema>;
export type BudgetHeader = z.output<typeof budgetHeaderSchema>;
export type NewBudgetInput = z.input<typeof newBudgetSchema>;
export type NewBudget = z.output<typeof newBudgetSchema>;
export type BudgetDefaultsInput = z.input<typeof budgetDefaultsSchema>;
export type BudgetDefaults = z.output<typeof budgetDefaultsSchema>;

/** True when the header points to the CRM. Without the CRM screen, any link is refused (plan 7c-1, D5). */
export function hasCrmLink(h: { opportunityId: string | null; companyId: string | null; contactId: string | null }) {
  return h.opportunityId !== null || h.companyId !== null || h.contactId !== null;
}

/** Spec §3 (decision 15): the most nodes (stages, sub-stages and services) one version holds. */
export const BUDGET_MAX_NODES = 5000;
/** Groups go from level 1 to 4; a service sits inside a group, from level 2 to 5 (spec §3; plan 7c-2, D4). */
export const BUDGET_GROUP_MAX_DEPTH = 4;
export const BUDGET_SERVICE_MAX_DEPTH = 5;
/** Plan 7c-2, D5: a quantity fits Decimal(14,3) with room; the free item's unit cost fits Decimal(14,2) with room
 *  for a PU of 4 × CU (BDI 100% and taxes 50%). The totals are checked by the engine before every write. */
export const BUDGET_QUANTITY_MAX = 9_999_999.999;
export const BUDGET_FREE_COST_MAX = 999_999_999.99;

/**
 * Plan 7c-2, the D9 rule: above this many lines the build opens with its level-1 stages folded. Measured on 14/12/2026
 * in dev with 5,000 lines all open: 4.8 to 5.1 s to load, 15.5 to 16.2 s to hydrate and a 12.9 MB document (135
 * thousand elements), past the rule's 5 s and 5 MB.
 */
export const BUDGET_OPEN_COLLAPSED_OVER = 500;

/**
 * Plan 7c-3a, D7: the input list shows its first rows (its own order: without a price first, then the largest values)
 * until asked for all. Measured on 15/12/2026 in dev, 5,000 lines and 1,922 inputs: the page ready in 3.7 s with the
 * whole list against 1.0 s without it, ~1.3 s of it the hydration of the rows, past the rule's 3 s.
 */
export const BUDGET_INPUTS_FIRST = 200;

/** The list's rows on screen: the first BUDGET_INPUTS_FIRST and every adjusted one (an adjustment and its way back
 *  are never hidden), or all of them. */
export function visibleInputs<T extends { adjusted: boolean }>(rows: readonly T[], all: boolean): T[] {
  return rows.filter((r, i) => all || i < BUDGET_INPUTS_FIRST || r.adjusted);
}

/** The groups folded when the build opens: none up to BUDGET_OPEN_COLLAPSED_OVER lines, the level-1 ones above it. */
export function initiallyCollapsed(nodes: readonly { id: string; depth: number; kind: string }[]): string[] {
  if (nodes.length <= BUDGET_OPEN_COLLAPSED_OVER) return [];
  return nodes.filter((n) => n.kind === "GROUP" && n.depth === 1).map((n) => n.id);
}

/**
 * The number as text with exactly `p` places, or null when it has more (plan 7c-2, the auditor's B2). Decided on
 * `String(n)`, the shortest text that reads back as n: `n × 10^p` drifts above ~R$ 100 million (343.065.156,54 would be
 * refused). No sign and no exponent: the callers check the range first, and 1e-7 has more places than allowed anyway.
 */
function decimalText(n: number, p: number): string | null {
  const s = String(n);
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const [whole, frac = ""] = s.split(".");
  return frac.length <= p ? `${whole}.${frac.padEnd(p, "0")}` : null;
}

/** Spec §3: above 0, up to 3 places; kept as text with 3 places for the Decimal. */
const quantity = z
  .number()
  .gt(0)
  .max(BUDGET_QUANTITY_MAX)
  .refine((n) => decimalText(n, 3) !== null)
  .transform((n) => decimalText(n, 3)!);

/** The free item's unit cost: 0 stays in the draft (it only blocks the approval, 7c-3); a negative one is refused. */
const freeCost = z
  .number()
  .min(0)
  .max(BUDGET_FREE_COST_MAX)
  .refine((n) => decimalText(n, 2) !== null)
  .transform((n) => decimalText(n, 2)!);

const parentId = z.string().trim().min(1).max(64);

/** A stage or sub-stage: at the root (no parent) or inside a group. */
export const groupSchema = z.object({ parentId: optionalId, name: z.string().trim().min(1).max(160) });

/** A SINAPI code as the client sends it (a service, an adjusted input). */
const sinapiCode = z
  .string()
  .trim()
  .regex(/^[0-9A-Za-z.-]{1,20}$/);

/** A SINAPI service: the client sends only these four (plan 7c-2, P7); name, unit and unit cost come from the table. */
export const serviceSchema = z.object({
  parentId,
  kind: z.enum(["COMPOSITION", "INPUT"]),
  code: sinapiCode,
  quantity,
});

/** A free item (spec §3: projects, fees, mobilization, special equipment). */
export const freeItemSchema = z.object({
  parentId,
  name: z.string().trim().min(1).max(500),
  unit: z.string().trim().min(1).max(20),
  unitCost: freeCost,
  quantity,
});

/** An edit: a group's name; a service's quantity; a free item's name, unit, cost or quantity (nodes.ts checks which
 *  fields the node's kind takes). At least one field. */
export const nodeEditSchema = z
  .object({
    name: z.string().trim().min(1).max(500).optional(),
    unit: z.string().trim().min(1).max(20).optional(),
    unitCost: freeCost.optional(),
    quantity: quantity.optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined));

export const moveSchema = z.enum(["up", "down"]);

/** Plan 7c-3a, D4: an adjusted input price, above 0 (a missing price stays missing) with 2 places, up to the free
 *  item's cap; the engine checks each repriced line against its column. */
const inputPrice = z
  .number()
  .gt(0)
  .max(BUDGET_FREE_COST_MAX)
  .refine((n) => decimalText(n, 2) !== null)
  .transform((n) => decimalText(n, 2)!);

export const inputPriceSchema = z.object({ code: sinapiCode, price: inputPrice });
export const inputCodeSchema = z.object({ code: sinapiCode });

export type GroupInput = z.input<typeof groupSchema>;
export type GroupData = z.output<typeof groupSchema>;
export type ServiceInput = z.input<typeof serviceSchema>;
export type ServiceData = z.output<typeof serviceSchema>;
export type FreeItemInput = z.input<typeof freeItemSchema>;
export type FreeItemData = z.output<typeof freeItemSchema>;
export type NodeEditInput = z.input<typeof nodeEditSchema>;
export type NodeEditData = z.output<typeof nodeEditSchema>;
export type InputPriceInput = z.input<typeof inputPriceSchema>;
export type InputPriceData = z.output<typeof inputPriceSchema>;

export const SEARCH_MAX_CHARS = 100;
export const SEARCH_MAX_WORDS = 6;

/** The search term as the query compares it (plan 7c-2, P5): at most 100 characters, no accents, lower case, at most 6
 *  words. null when nothing is left. The LIKE wildcards stay here and are escaped by the query. */
export function searchWords(term: string): string[] | null {
  const plain = term
    .slice(0, SEARCH_MAX_CHARS)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
  const words = plain.split(/\s+/).filter(Boolean).slice(0, SEARCH_MAX_WORDS);
  return words.length > 0 ? words : null;
}
