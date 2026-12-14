import "server-only";
import { tenantDb } from "@/lib/tenant-db";
import { isForeignKeyViolation, isUniqueViolation } from "@/lib/whatsapp-cloud/prisma-errors";
import { monthKey, type SinapiRegimeName, type SinapiUf } from "@/lib/sinapi/layout";
import { lockSinapiMonth } from "@/lib/sinapi/locks";

const DELETE_TX = { maxWait: 5_000, timeout: 45_000 } as const;

/**
 * Deletes a ready table (its prices go in cascade). Only when no table of the month is left, ready or not, the
 * month's catalog and recipe go too (spec §2; note b: never by the `importId` here, because the catalog of the month
 * was written by its first import and serves every table of the month). Under the month lock, the same one the
 * import's slices take, in ONE transaction, the table before the catalog and the recipe: a table a budget version
 * prices from is refused by the RESTRICT foreign key (Orçamentos 7c-1, D4), and the transaction undoes everything.
 */
export async function removeSinapiTable(
  organizationId: string,
  tableId: string,
): Promise<"deleted" | "not_found" | "in_use"> {
  const db = tenantDb(organizationId);
  const table = await db.sinapiTable.findFirst({ where: { id: tableId, ready: true }, select: { month: true } });
  if (!table) return "not_found";
  try {
    return await db.$transaction(async (tx) => {
      await lockSinapiMonth(tx, organizationId, monthKey(table.month));
      const gone = await tx.sinapiTable.deleteMany({ where: { id: tableId, ready: true } });
      if (gone.count !== 1) return "not_found" as const;
      if ((await tx.sinapiTable.count({ where: { month: table.month } })) === 0) {
        await tx.sinapiItem.deleteMany({ where: { month: table.month } });
        await tx.sinapiRecipeLine.deleteMany({ where: { month: table.month } });
      }
      return "deleted" as const;
    }, DELETE_TX);
  } catch (error) {
    if (isForeignKeyViolation(error)) return "in_use";
    throw error;
  }
}

/**
 * Remembers the states and regimes of the last upload (`BudgetSettings`, one row per company). Without `upsert`
 * (guia 03; note a): `findFirst` + `updateMany` by id, or `create`; when two uploads create at once, the loser's
 * P2002 makes it go round once more and update the row the other created.
 */
export async function saveLastChoice(
  organizationId: string,
  ufs: readonly SinapiUf[],
  regimes: readonly SinapiRegimeName[],
): Promise<void> {
  const db = tenantDb(organizationId);
  const data = { lastUfs: [...ufs], lastRegimes: [...regimes] };
  for (let attempt = 0; ; attempt++) {
    const row = await db.budgetSettings.findFirst({ select: { id: true } });
    if (row) {
      await db.budgetSettings.updateMany({ where: { id: row.id }, data });
      return;
    }
    try {
      await db.budgetSettings.create({ data: { organizationId, ...data } });
      return;
    } catch (e) {
      if (!isUniqueViolation(e) || attempt > 0) throw e;
    }
  }
}
