import { Prisma } from "@prisma/client";

/**
 * The budget engine (Orçamentos 7c-2, spec 2026-12-08 §3): the recipe explosion, the composition and input costs, a
 * line's money, the group and version totals. Pure: no database and no `server-only` (scripts/check-orcamentos.ts
 * imports it). Plan 7c-2, D1–D3, D5 and D7.
 */

/** decimal.js with 60 significant digits. Prisma's Decimal, and every value read from the database, has 20, and
 *  `a.times(b)` takes the precision of `a`: three levels of 7-place coefficients times a price can need more than 20
 *  digits, and cutting them in the middle moves the cent (plan 7c-2, "O caso de precisão do P2"). */
export const D = Prisma.Decimal.clone({ precision: 60 });
export type Dec = Prisma.Decimal;

const ZERO = new D(0);
const ONE = new D(1);
const HUNDRED = new D(100);

/** A value as the database gives it (Prisma.Decimal, 20 digits), a form value or a literal. */
export type RawValue = { toString(): string } | string | number;

/** The engine's only entry: any value as a 60-digit decimal (plan D2). */
export function toD(x: RawValue): Dec {
  return new D(x.toString());
}

/** The single rounding: two places, half up (spec §3, "arredondado a 2 casas uma vez só, no fim"). */
export function money(x: Dec): Dec {
  return x.toDecimalPlaces(2, D.ROUND_HALF_UP);
}

export type RecipeLine = { kind: "INPUT" | "COMPOSITION"; code: string; coefficient: Dec };

/** What the engine reads, by code. Built only by priceBook (below), where every value becomes a D. */
export type PriceBook = {
  /** The month's recipes by composition; missing = no recipe loaded. */
  recipes: ReadonlyMap<string, readonly RecipeLine[]>;
  /** The table's input prices; null = no price in this state and regime; missing = not in the table. */
  inputPrice: ReadonlyMap<string, Dec | null>;
  /** The table's published composition costs; 0 = "sem custo"; missing = not in the table. */
  compositionCost: ReadonlyMap<string, Dec>;
  /** The version's adjusted input prices (BudgetInputPrice, 7c-3). */
  adjusted: ReadonlyMap<string, Dec>;
};

/** A recipe line as the month's "Analítico" gives it. */
export type RawRecipeLine = { compositionCode: string; kind: "INPUT" | "COMPOSITION"; itemCode: string; coefficient: RawValue };

/** The rows src/lib/budget/pricing.ts reads, before the conversion: the recipe lines (in file order), the table's
 *  prices and the version's adjusted inputs. */
export type RawPriceBook = {
  recipes: Iterable<RawRecipeLine>;
  inputPrices: Iterable<{ code: string; value: RawValue | null }>;
  compositionCosts: Iterable<{ code: string; value: RawValue | null }>;
  adjusted: Iterable<{ code: string; price: RawValue }>;
};

/**
 * The engine's border (plan D2; the auditor's B3): EVERY value becomes a 60-digit D here, so no caller can hand the
 * engine a 20-digit Prisma.Decimal. A composition whose price row has no value is left out (not in the table).
 */
export function priceBook(raw: RawPriceBook): PriceBook {
  const recipes = new Map<string, RecipeLine[]>();
  for (const l of raw.recipes) {
    const line: RecipeLine = { kind: l.kind, code: l.itemCode, coefficient: toD(l.coefficient) };
    const list = recipes.get(l.compositionCode);
    if (list) list.push(line);
    else recipes.set(l.compositionCode, [line]);
  }
  const inputPrice = new Map<string, Dec | null>();
  for (const p of raw.inputPrices) inputPrice.set(p.code, p.value === null ? null : toD(p.value));
  const compositionCost = new Map<string, Dec>();
  for (const c of raw.compositionCosts) if (c.value !== null) compositionCost.set(c.code, toD(c.value));
  const adjusted = new Map<string, Dec>();
  for (const a of raw.adjusted) adjusted.set(a.code, toD(a.price));
  return { recipes, inputPrice, compositionCost, adjusted };
}

/**
 * The exploded quantity of each input in one unit of `code`: the product of the coefficients down the levels, never
 * rounded. null when a composition comes back on its own way down (a cycle) or has no recipe: the line stays "sem
 * custo", never a loop (plan D3).
 */
export function explode(book: PriceBook, code: string, path: ReadonlySet<string> = new Set()): Map<string, Dec> | null {
  if (path.has(code)) return null;
  const lines = book.recipes.get(code);
  if (!lines) return null;
  const down = new Set(path).add(code);
  const out = new Map<string, Dec>();
  for (const line of lines) {
    if (line.kind === "INPUT") {
      out.set(line.code, (out.get(line.code) ?? ZERO).plus(line.coefficient));
      continue;
    }
    const child = explode(book, line.code, down);
    if (!child) return null;
    for (const [input, qty] of child) out.set(input, (out.get(input) ?? ZERO).plus(qty.times(line.coefficient)));
  }
  return out;
}

/**
 * Whether an adjustment of `input` can move the cost of composition `code` (plan 7c-3a, D3): its exploded recipe has
 * the input, at any level, or the recipe cannot be exploded (a cycle, a missing or too deep recipe). The second case
 * keeps the cost of a line the same whether it was added before or after the adjustment: with any adjustment in the
 * version, such a composition costs null (plan 7c-2, P3).
 */
export function touchedBy(book: PriceBook, code: string, input: string): boolean {
  const exploded = explode(book, code);
  return exploded === null || exploded.has(input);
}

/** The budget price of an input: the adjusted one, else the Caixa's; null without either (spec §3). */
export function inputCost(book: PriceBook, code: string): Dec | null {
  return book.adjusted.get(code) ?? book.inputPrice.get(code) ?? null;
}

/**
 * The cost of one unit of a composition, never rounded (the caller rounds once, with `money`).
 * - Published > 0: the published cost plus, for each adjusted input of its exploded recipe, quantity × (budget price −
 *   Caixa price).
 * - Published 0 ("sem custo"): by the recipe, the inputs at the budget price and the child compositions by this same
 *   rule.
 * null: not in the table, a cycle, no recipe, or an input without price (plan D3).
 */
export function compositionCost(book: PriceBook, code: string, path: ReadonlySet<string> = new Set()): Dec | null {
  if (path.has(code)) return null;
  const published = book.compositionCost.get(code);
  if (published === undefined) return null;
  if (published.gt(ZERO)) {
    if (book.adjusted.size === 0) return published;
    const exploded = explode(book, code, path);
    if (!exploded) return null;
    let cost = published;
    for (const [input, qty] of exploded) {
      const adjusted = book.adjusted.get(input);
      if (adjusted === undefined) continue;
      // The Caixa price is the base of the delta; without one, 0. The Q6 measure (plan 7c-2) found no published
      // composition whose exploded recipe has an input without price, in SP with both regimes: a theoretical edge.
      const caixa = book.inputPrice.get(input) ?? ZERO;
      cost = cost.plus(qty.times(adjusted.minus(caixa)));
    }
    return cost;
  }
  const lines = book.recipes.get(code);
  if (!lines) return null;
  const down = new Set(path).add(code);
  let cost = ZERO;
  for (const line of lines) {
    const unit = line.kind === "INPUT" ? inputCost(book, line.code) : compositionCost(book, line.code, down);
    if (unit === null) return null;
    cost = cost.plus(line.coefficient.times(unit));
  }
  return cost;
}

/** The largest values the columns hold: unit cost and PU in Decimal(14,2), the totals in Decimal(16,2) (plan D5). */
export const MAX_UNIT = new D("999999999999.99");
export const MAX_TOTAL = new D("99999999999999.99");

/** A value past its column: the write is undone and the answer is "too_large", never Postgres' 22003 (plan D5). */
export class TooLarge extends Error {
  constructor() {
    super("too_large");
    this.name = "TooLarge";
  }
}

export function fits(x: Dec, max: Dec): boolean {
  return x.lte(max);
}

export type LineMoney = { unitPrice: Dec | null; totalCost: Dec; totalPrice: Dec };

/**
 * A service line (spec §3): PU = round(CU × (1 + BDI) ÷ (1 − Impostos)); cost and price = round(qty × CU) and
 * round(qty × PU). Without a unit cost ("sem custo"), no PU and 0 in both (plan D7). BDI and taxes in percent.
 * Throws TooLarge when a value does not fit its column.
 */
export function lineMoney(quantity: Dec, unitCost: Dec | null, bdi: Dec, tax: Dec): LineMoney {
  if (unitCost === null) return { unitPrice: null, totalCost: ZERO, totalPrice: ZERO };
  const unitPrice = money(unitCost.times(ONE.plus(bdi.div(HUNDRED))).div(ONE.minus(tax.div(HUNDRED))));
  const totalCost = money(quantity.times(unitCost));
  const totalPrice = money(quantity.times(unitPrice));
  if (!fits(unitCost, MAX_UNIT) || !fits(unitPrice, MAX_UNIT) || !fits(totalCost, MAX_TOTAL) || !fits(totalPrice, MAX_TOTAL)) {
    throw new TooLarge();
  }
  return { unitPrice, totalCost, totalPrice };
}

/** What the roll-up reads of a node: its place, its kind and, for a service, the stored quantity and unit cost. */
export type MoneyNode = {
  id: string;
  parentId: string | null;
  kind: "GROUP" | "COMPOSITION" | "INPUT" | "FREE";
  quantity: Dec | null;
  unitCost: Dec | null;
};
/** A node's money; `noCost` counts the lines without a unit cost at or under it. */
export type NodeMoney = LineMoney & { noCost: number };

/**
 * Every node's money from the STORED unit costs and quantities (plan D1, never the table): each service by lineMoney,
 * each group as the sum of the nodes under it, and the version's totals. Lines without cost add 0 and count apart
 * (plan D7). Throws TooLarge when a sum does not fit Decimal(16,2).
 */
export function rollUp(
  nodes: readonly MoneyNode[],
  bdi: Dec,
  tax: Dec,
): { byId: Map<string, NodeMoney>; totalCost: Dec; totalPrice: Dec; noCost: number } {
  const children = new Map<string | null, MoneyNode[]>();
  for (const n of nodes) {
    const list = children.get(n.parentId);
    if (list) list.push(n);
    else children.set(n.parentId, [n]);
  }
  const byId = new Map<string, NodeMoney>();
  const sum = (list: readonly MoneyNode[]) => {
    let totalCost = ZERO;
    let totalPrice = ZERO;
    let noCost = 0;
    for (const child of list) {
      const m = visit(child);
      totalCost = totalCost.plus(m.totalCost);
      totalPrice = totalPrice.plus(m.totalPrice);
      noCost += m.noCost;
    }
    if (!fits(totalCost, MAX_TOTAL) || !fits(totalPrice, MAX_TOTAL)) throw new TooLarge();
    return { totalCost, totalPrice, noCost };
  };
  const visit = (n: MoneyNode): NodeMoney => {
    const m: NodeMoney =
      n.kind === "GROUP"
        ? { unitPrice: null, ...sum(children.get(n.id) ?? []) }
        : { ...lineMoney(n.quantity ?? ZERO, n.unitCost, bdi, tax), noCost: n.unitCost === null ? 1 : 0 };
    byId.set(n.id, m);
    return m;
  };
  return { byId, ...sum(children.get(null) ?? []) };
}

/** The version's summary (spec §3): taxes = round(price × Impostos); BDI in R$ = price − cost − taxes. */
export function summary(totalCost: Dec, totalPrice: Dec, tax: Dec): { cost: Dec; price: Dec; taxes: Dec; bdi: Dec } {
  const taxes = money(totalPrice.times(tax).div(HUNDRED));
  return { cost: totalCost, price: totalPrice, taxes, bdi: totalPrice.minus(totalCost).minus(taxes) };
}
