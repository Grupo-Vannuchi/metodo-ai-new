import { explode, inputCost, money, toD, type Dec, type PriceBook } from "@/lib/budget/engine";

/**
 * The list "Insumos do orçamento" (spec §3; plan 7c-3a, D6), pure: no database and no `server-only`
 * (scripts/check-orcamentos.ts imports it). src/lib/queries/budget-inputs.ts loads the rows and adds the description.
 */

/** A SINAPI line of the version as the list reads it: a composition or an input, with its quantity. */
export type InputLine = { kind: "COMPOSITION" | "INPUT"; code: string; quantity: Dec };

/** One input of the list. Quantities and money as text. */
export type InputRow = {
  code: string;
  /** Σ line quantity × exploded quantity, plus the input lines; up to 12 significant digits, without trailing zeros
   *  (the screen rounds it: formatInputQuantity, plan 7c-3b-1, D9). */
  quantity: string;
  /** The table's price; null without one in the version's state and regime. */
  caixa: string | null;
  /** The budget price: the adjusted one, else the Caixa's; null without either ("sem preço"). */
  price: string | null;
  adjusted: boolean;
  /** round(quantity × price, 2): the order and a reference, not the budget's total; null without a price. */
  value: string | null;
};

const ZERO = toD(0);
const byCode = (a: string, b: string) => a.localeCompare(b, "en", { numeric: true });

/**
 * Each input the version's SINAPI lines use (a composition line by its exploded recipe × its quantity, an input line
 * by its quantity) and each adjusted input, used or not, so an adjustment never hides. The ones without a price
 * first, by code; then by value, the largest first, and by code on a tie: a total order. `unexploded` counts the
 * composition lines whose recipe cannot be exploded: their inputs are unknown and left out.
 */
export function inputList(book: PriceBook, lines: readonly InputLine[]): { rows: InputRow[]; unexploded: number } {
  const totals = new Map<string, Dec>();
  const add = (code: string, qty: Dec) => totals.set(code, (totals.get(code) ?? ZERO).plus(qty));
  const exploded = new Map<string, Map<string, Dec> | null>();
  let unexploded = 0;
  for (const l of lines) {
    if (l.kind === "INPUT") {
      add(l.code, l.quantity);
      continue;
    }
    if (!exploded.has(l.code)) exploded.set(l.code, explode(book, l.code));
    const recipe = exploded.get(l.code)!;
    if (recipe === null) {
      unexploded++;
      continue;
    }
    for (const [code, qty] of recipe) add(code, qty.times(l.quantity));
  }
  for (const code of book.adjusted.keys()) if (!totals.has(code)) totals.set(code, ZERO);
  const rows = [...totals].map(([code, qty]) => {
    const caixa = book.inputPrice.get(code) ?? null;
    const price = inputCost(book, code);
    const value = price === null ? null : money(qty.times(price));
    return { code, qty, caixa, price, value };
  });
  rows.sort((a, b) => {
    if (a.value === null || b.value === null) return a.value === b.value ? byCode(a.code, b.code) : a.value === null ? -1 : 1;
    return b.value.cmp(a.value) || byCode(a.code, b.code);
  });
  return {
    rows: rows.map((r) => ({
      code: r.code,
      quantity: r.qty.toSignificantDigits(12).toFixed(),
      caixa: r.caixa === null ? null : r.caixa.toFixed(2),
      price: r.price === null ? null : r.price.toFixed(2),
      adjusted: book.adjusted.has(r.code),
      value: r.value === null ? null : r.value.toFixed(2),
    })),
    unexploded,
  };
}
