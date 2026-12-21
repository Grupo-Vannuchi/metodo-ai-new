import "server-only";
import { MAX_UNIT, TooLarge, compositionCost, fits, inputCost, money, touchedBy, type Dec } from "@/lib/budget/engine";
import { priceBookForCodes } from "@/lib/budget/pricing";
import { NodeRefused, inDraft, type Draft, type NodeTx, type Repriced } from "@/lib/budget/nodes";
import type { InputPriceData } from "@/lib/budget/rules";

/**
 * The adjusted price of an input in a draft (spec §3, "Ajustar o preço de um insumo"; plan 7c-3a, D3 and D4): one
 * transaction through inDraft (the version first), the BudgetInputPrice written, and only the lines that use the
 * input repriced; the recompute writes their cost and money in one statement. The table's catalog never changes.
 */
export async function setInputPrice(
  organizationId: string,
  userId: string,
  versionId: string,
  expectedVersion: number,
  data: InputPriceData,
) {
  return inDraft(organizationId, versionId, expectedVersion, async (tx, d) => {
    const item = await tx.sinapiItem.findFirst({
      where: { month: d.month, kind: "INPUT", code: data.code },
      select: { id: true },
    });
    if (!item) throw new NodeRefused("not_in_table");
    const found = await tx.budgetInputPrice.findFirst({ where: { versionId: d.id, code: data.code }, select: { id: true } });
    if (found) {
      const done = await tx.budgetInputPrice.updateMany({
        where: { id: found.id, versionId: d.id },
        data: { price: data.price, updatedById: userId },
      });
      if (done.count !== 1) throw new NodeRefused("not_found");
    } else {
      await tx.budgetInputPrice.create({
        data: { organizationId, versionId: d.id, code: data.code, price: data.price, updatedById: userId },
      });
    }
    return repriceLines(tx, d, data.code);
  });
}

/** Back to the Caixa's price: the adjustment goes away and the lines that use the input are repriced (plan 7c-3a,
 *  D4). not_found when the input is not adjusted in this version. */
export async function resetInputPrice(organizationId: string, versionId: string, expectedVersion: number, code: string) {
  return inDraft(organizationId, versionId, expectedVersion, async (tx, d) => {
    const gone = await tx.budgetInputPrice.deleteMany({ where: { versionId: d.id, code } });
    if (gone.count !== 1) throw new NodeRefused("not_found");
    return repriceLines(tx, d, code);
  });
}

/**
 * The new unit cost of each SINAPI line an adjustment of `code` touches (plan 7c-3a, D3), by the version's table and
 * its adjustments AFTER the write: the input lines of that code, and the composition lines whose recipe has it or
 * cannot be exploded. Every other line keeps its stored cost (the photo). Throws TooLarge past Decimal(14,2), before
 * anything of the lines is written.
 */
async function repriceLines(tx: NodeTx, d: Draft, code: string): Promise<Repriced> {
  const lines = await tx.budgetNode.findMany({
    // A line "não encontrado" (plan 7c-3b-2, D6) is never repriced by an adjustment.
    where: { versionId: d.id, kind: { in: ["COMPOSITION", "INPUT"] }, notFound: false },
    select: { id: true, kind: true, code: true },
  });
  const compositions = new Set<string>();
  for (const l of lines) if (l.kind === "COMPOSITION" && l.code) compositions.add(l.code);
  const book = await priceBookForCodes(tx, { versionId: d.id, tableId: d.tableId, month: d.month }, { compositions, inputs: [code] });
  const byComposition = new Map<string, Dec | null | "untouched">();
  const repriced = new Map<string, Dec | null>();
  for (const l of lines) {
    if (!l.code) continue;
    let cost: Dec | null | "untouched";
    if (l.kind === "INPUT") cost = l.code === code ? inputCost(book, code) : "untouched";
    else {
      if (!byComposition.has(l.code)) {
        byComposition.set(l.code, touchedBy(book, l.code, code) ? compositionCost(book, l.code) : "untouched");
      }
      cost = byComposition.get(l.code)!;
    }
    if (cost === "untouched") continue;
    const unitCost = cost === null ? null : money(cost);
    if (unitCost !== null && !fits(unitCost, MAX_UNIT)) throw new TooLarge();
    repriced.set(l.id, unitCost);
  }
  return repriced;
}
