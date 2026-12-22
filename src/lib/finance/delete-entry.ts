import "server-only";
import { tenantDb } from "@/lib/tenant-db";

/**
 * Deletes a finance entry (the action's body, here so check:contratos:db runs it). A receivable of an obra's contract
 * (obraContractId, set at creation and never changed: spec contratos §3.1, §6) is refused before anything moves, even
 * before a purchase is released: its installment owns it, and the contract deletes it. Otherwise as before: the
 * purchase posted as this entry goes back to "not posted" first (etapa 4 §1; the order of guide 03), then the entry.
 */
export async function deleteFinanceEntry(organizationId: string, id: string): Promise<"ok" | "contract"> {
  const db = tenantDb(organizationId);
  const row = await db.financeEntry.findFirst({ where: { id }, select: { obraContractId: true } });
  if (row?.obraContractId) return "contract";
  await db.$transaction(async (tx) => {
    await tx.purchaseOrder.updateMany({
      where: { organizationId, financeEntryId: id },
      data: { financeEntryId: null, version: { increment: 1 } },
    });
    // obraContractId never changes, so the read above holds; the condition keeps it true in the write too.
    await tx.financeEntry.deleteMany({ where: { id, organizationId, obraContractId: null } });
  });
  return "ok";
}
