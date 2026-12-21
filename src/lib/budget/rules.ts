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

/** A node as the approval reads it (plan 7c-3b-1, D4): its place in the tree and what blocks. Money as text. */
export type BlockerNode = {
  id: string;
  parentId: string | null;
  position: number;
  kind: "GROUP" | "COMPOSITION" | "INPUT" | "FREE";
  name: string;
  unitCost: string | null;
  noCost: boolean;
  notFound: boolean;
};

/** What stops a draft from being approved (spec §3, "Versões"). */
export type ApprovalBlockers = {
  /** No service (a composition, an input or a free item) in the whole version. */
  noService: boolean;
  /** SINAPI lines without a unit cost ("sem custo"). */
  noCost: number;
  /** SINAPI lines not found in the version's table (marked by the month change, 7c-3b-2). */
  notFound: number;
  /** Free items whose cost is not above 0. */
  freeZero: number;
  /** Groups with no service anywhere below them; the first in the tree's order (depth first, by position). */
  empty: { count: number; first: string } | null;
};

/**
 * The approval's blockers (plan 7c-3b-1, D4; the auditor's A3): a service is a COMPOSITION, INPUT or FREE line, never a
 * GROUP; an empty stage is a GROUP without any service in its whole subtree. Pure: the page runs it over the tree it
 * already loads, and approveVersion runs it again inside the transaction.
 */
export function approvalBlockers(nodes: readonly BlockerNode[]): ApprovalBlockers {
  const children = new Map<string | null, BlockerNode[]>();
  for (const n of nodes) {
    const list = children.get(n.parentId);
    if (list) list.push(n);
    else children.set(n.parentId, [n]);
  }
  for (const list of children.values()) list.sort((a, b) => a.position - b.position);
  let services = 0;
  let noCost = 0;
  let notFound = 0;
  let freeZero = 0;
  const below = new Map<string, number>();
  const count = (parentId: string | null): number => {
    let total = 0;
    for (const n of children.get(parentId) ?? []) {
      if (n.kind === "GROUP") {
        const inside = count(n.id);
        below.set(n.id, inside);
        total += inside;
        continue;
      }
      total += 1;
      services += 1;
      if (n.kind === "FREE") {
        if (n.unitCost === null || Number(n.unitCost) <= 0) freeZero += 1;
      } else if (n.notFound) notFound += 1;
      else if (n.noCost || n.unitCost === null) noCost += 1;
    }
    return total;
  };
  count(null);
  let emptyCount = 0;
  let first: string | null = null;
  const walk = (parentId: string | null) => {
    for (const n of children.get(parentId) ?? []) {
      if (n.kind !== "GROUP") continue;
      if (below.get(n.id) === 0) {
        emptyCount += 1;
        first ??= n.name;
      }
      walk(n.id);
    }
  };
  walk(null);
  return {
    noService: services === 0,
    noCost,
    notFound,
    freeZero,
    empty: first === null ? null : { count: emptyCount, first },
  };
}

/** Any blocker stops the approval. */
export function isBlocked(b: ApprovalBlockers): boolean {
  return b.noService || b.noCost > 0 || b.notFound > 0 || b.freeZero > 0 || b.empty !== null;
}

/** ?versao=N on the budget page (plan 7c-3b-1, D8): absent is null (the usual version); a whole number from 1 to 9999
 *  is that version; anything else is "invalid", and the page answers notFound, never the usual version in silence
 *  (the auditor's A4). */
export function versionParam(raw: string | string[] | undefined): number | null | "invalid" {
  if (raw === undefined) return null;
  const s = Array.isArray(raw) ? raw[0] : raw;
  if (s === undefined || !/^[1-9]\d{0,3}$/.test(s)) return "invalid";
  return Number(s);
}

/** An input's total quantity on screen (plan 7c-3b-1, D9; the auditor's N3): up to 4 places from 1 up (and 0), 4
 *  significant digits under 1, so the tiny quantity of an equipment (a coefficient of 0,000005) never shows "0". */
export function formatInputQuantity(quantity: string, locale: string): string {
  const n = Number(quantity);
  const small = n !== 0 && Math.abs(n) < 1;
  return n.toLocaleString(locale, small ? { maximumSignificantDigits: 4 } : { maximumFractionDigits: 4 });
}

/** A SINAPI line and its code's entry in the new month's catalog (plan 7c-3b-2, D4 and D5). */
export type CatalogLine = {
  id: string;
  kind: "COMPOSITION" | "INPUT";
  code: string;
  name: string;
  unit: string | null;
  notFound: boolean;
};
export type CatalogEntry = { description: string; unit: string };
export type CatalogChange = { id: string; name: string; unit: string | null; notFound: boolean };

/** The lines whose name, unit or "não encontrado" change with the new month (C4; D5): a code of the month takes its
 *  description and unit; a missing one is "não encontrado" and keeps the old name and unit. Only what changes. */
export function catalogChanges(lines: readonly CatalogLine[], catalog: ReadonlyMap<string, CatalogEntry>): CatalogChange[] {
  const out: CatalogChange[] = [];
  for (const l of lines) {
    const item = catalog.get(`${l.kind}:${l.code}`);
    const next = item
      ? { name: item.description, unit: item.unit, notFound: false }
      : { name: l.name, unit: l.unit, notFound: true };
    if (next.name !== l.name || next.unit !== l.unit || next.notFound !== l.notFound) out.push({ id: l.id, ...next });
  }
  return out;
}

/** The version's adjusted inputs against the new month (C6): kept when the code is an input of its catalog, removed
 *  otherwise (the spec: going back to the old month does not bring them back). Sorted, for the notice. */
export function splitAdjustments(codes: readonly string[], inputsInMonth: ReadonlySet<string>): { kept: string[]; removed: string[] } {
  const sorted = [...codes].sort();
  return { kept: sorted.filter((c) => inputsInMonth.has(c)), removed: sorted.filter((c) => !inputsInMonth.has(c)) };
}

/** How many codes of the "não encontrado" the notice names (D7). */
export const NOTICE_CODES = 5;

/** `notFound` counts lines; `notFoundDistinct` counts codes, so the screen's "e mais {m}" is m = distinct − the codes
 *  shown (the auditor's B3: a code may repeat in two lines). */
export type TableNotice = { kept: string[]; removed: string[]; notFound: number; notFoundDistinct: number; notFoundCodes: string[] };

/** The notice after a month change (D7; E3: only on screen). */
export function tableNotice(kept: string[], removed: string[], notFoundCodes: readonly string[]): TableNotice {
  const codes = [...new Set(notFoundCodes)].sort();
  return {
    kept,
    removed,
    notFound: notFoundCodes.length,
    notFoundDistinct: codes.length,
    notFoundCodes: codes.slice(0, NOTICE_CODES),
  };
}
