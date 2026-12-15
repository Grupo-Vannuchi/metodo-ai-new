import "server-only";
import type { TenantDb } from "@/lib/tenant-db";
import { priceBook, type PriceBook, type RawRecipeLine } from "@/lib/budget/engine";

/** The deepest a recipe is loaded (plan 7c-2, D3): the Q6 measure found 6 levels in the real file. */
export const RECIPE_MAX_LEVELS = 20;

type PricingTx = Pick<TenantDb, "sinapiRecipeLine" | "sinapiPrice" | "budgetInputPrice">;
type VersionTable = { versionId: string; tableId: string; month: Date };

/** The price book of ONE SINAPI service, only when it is added (the "photo", plan 7c-2, D1). */
export function priceBookFor(
  tx: PricingTx,
  v: VersionTable,
  root: { kind: "COMPOSITION" | "INPUT"; code: string },
): Promise<PriceBook> {
  return priceBookForCodes(
    tx,
    v,
    root.kind === "INPUT" ? { compositions: [], inputs: [root.code] } : { compositions: [root.code], inputs: [] },
  );
}

/**
 * The price book of many SINAPI codes at once (plan 7c-3a, D2): one service when it is added, the lines an adjusted
 * input touches, the input list. The month's recipes level by level from the compositions given, with a visited set
 * and RECIPE_MAX_LEVELS (a cycle or a deeper recipe never loops; what is left out has no recipe and stays "sem
 * custo"); the version's adjusted prices; the version's table prices of every composition and input reached and of
 * every adjusted input (the list shows its Caixa price). Through the company's tenantDb (or its transaction). The
 * values go to the engine as Prisma gives them: priceBook converts every one (plan 7c-2, D2; the auditor's B3).
 */
export async function priceBookForCodes(
  tx: PricingTx,
  v: VersionTable,
  roots: { compositions: Iterable<string>; inputs: Iterable<string> },
): Promise<PriceBook> {
  const lines: RawRecipeLine[] = [];
  const compositions = new Set(roots.compositions);
  const inputs = new Set(roots.inputs);
  let frontier = [...compositions];
  for (let level = 0; frontier.length > 0 && level < RECIPE_MAX_LEVELS; level++) {
    const found = await tx.sinapiRecipeLine.findMany({
      where: { month: v.month, compositionCode: { in: frontier } },
      orderBy: [{ compositionCode: "asc" }, { position: "asc" }],
      select: { compositionCode: true, kind: true, itemCode: true, coefficient: true },
    });
    const next: string[] = [];
    for (const l of found) {
      lines.push(l);
      if (l.kind === "INPUT") inputs.add(l.itemCode);
      // Visited: a composition reached at two depths (A → D and A → B → D, common with the auxiliary compositions)
      // loads once; twice would double its lines in the recipe and the cost, silently (the auditor's B5).
      else if (!compositions.has(l.itemCode)) {
        compositions.add(l.itemCode);
        next.push(l.itemCode);
      }
    }
    frontier = next;
  }
  const adjusted = await tx.budgetInputPrice.findMany({ where: { versionId: v.versionId }, select: { code: true, price: true } });
  for (const a of adjusted) inputs.add(a.code);
  const prices = await tx.sinapiPrice.findMany({
    where: {
      tableId: v.tableId,
      OR: [
        { kind: "COMPOSITION", code: { in: [...compositions] } },
        { kind: "INPUT", code: { in: [...inputs] } },
      ],
    },
    select: { kind: true, code: true, value: true },
  });
  return priceBook({
    recipes: lines,
    inputPrices: prices.filter((p) => p.kind === "INPUT"),
    compositionCosts: prices.filter((p) => p.kind === "COMPOSITION"),
    adjusted,
  });
}
