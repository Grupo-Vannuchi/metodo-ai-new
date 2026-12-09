/**
 * Who the opportunity's Valor belongs to (spec 2026-12-09-painel-periodo-ganhas, §2): "empty" (blank or 0), "product"
 * (filled from the chosen product's price and not touched since) or "user" (typed). A product fills, corrects or clears
 * only a value it filled itself — so picking the wrong product and then the right one leaves the right price — and a
 * typed value never changes on its own. Pure: check:painel imports it.
 */
export type ValueOwner = "empty" | "product" | "user";
export type ValueState = { value: number; owner: ValueOwner };

/** The Valor after the product changes to one with `price` (null, 0 or NaN: no price, or the product was cleared). */
export function valueFromProduct(state: ValueState, price: number | null | undefined): ValueState {
  if (state.owner === "user") return state;
  const p = typeof price === "number" && Number.isFinite(price) && price > 0 ? price : 0;
  if (p > 0) return { value: p, owner: "product" };
  return state.owner === "product" ? { value: 0, owner: "empty" } : state;
}

/** The Valor after the person types: theirs above 0, empty again when erased (the next product fills it). */
export function valueFromTyping(value: number): ValueState {
  return Number.isFinite(value) && value > 0 ? { value, owner: "user" } : { value: 0, owner: "empty" };
}

/** The Valor of a saved opportunity when its form opens: a saved value above 0 is the person's. */
export function initialValueState(saved: number): ValueState {
  return valueFromTyping(saved);
}
