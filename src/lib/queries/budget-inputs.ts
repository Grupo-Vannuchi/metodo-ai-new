import "server-only";
import { tenantDb } from "@/lib/tenant-db";
import { toD } from "@/lib/budget/engine";
import { inputList, type InputLine, type InputRow } from "@/lib/budget/inputs";
import { priceBookForCodes } from "@/lib/budget/pricing";

export type BudgetInputRow = InputRow & { description: string; unit: string };
export type BudgetInputs = { rows: BudgetInputRow[]; unexploded: number };

/**
 * The list "Insumos do orçamento" of a version (spec §3 and §10, point 5; plan 7c-3a, D6): computed when asked (the
 * page's ?insumos=1) by the recipe of the table's month; only the adjustments and the lines' costs are stored. Only
 * through tenantDb. null when the version is not this company's.
 */
export async function getBudgetInputs(organizationId: string, versionId: string): Promise<BudgetInputs | null> {
  const db = tenantDb(organizationId);
  const v = await db.budgetVersion.findFirst({
    where: { id: versionId },
    select: { sinapiTableId: true, sinapiTable: { select: { month: true } } },
  });
  if (!v) return null;
  const month = v.sinapiTable.month;
  const nodes = await db.budgetNode.findMany({
    // A line "não encontrado" (plan 7c-3b-2, D6) does not explode in the month: it stays out of the list.
    where: { versionId, kind: { in: ["COMPOSITION", "INPUT"] }, notFound: false },
    select: { kind: true, code: true, quantity: true },
  });
  const lines: InputLine[] = [];
  for (const n of nodes) {
    if (!n.code || n.quantity === null || (n.kind !== "COMPOSITION" && n.kind !== "INPUT")) continue;
    lines.push({ kind: n.kind, code: n.code, quantity: toD(n.quantity) });
  }
  const book = await priceBookForCodes(
    db,
    { versionId, tableId: v.sinapiTableId, month },
    {
      compositions: lines.filter((l) => l.kind === "COMPOSITION").map((l) => l.code),
      inputs: lines.filter((l) => l.kind === "INPUT").map((l) => l.code),
    },
  );
  const list = inputList(book, lines);
  const items = await db.sinapiItem.findMany({
    where: { month, kind: "INPUT", code: { in: list.rows.map((r) => r.code) } },
    select: { code: true, description: true, unit: true },
  });
  const byCode = new Map(items.map((i) => [i.code, i]));
  return {
    rows: list.rows.map((r) => ({ ...r, description: byCode.get(r.code)?.description ?? "", unit: byCode.get(r.code)?.unit ?? "" })),
    unexploded: list.unexploded,
  };
}
