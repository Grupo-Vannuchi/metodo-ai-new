import "server-only";
import type { Prisma } from "@prisma/client";
import { tenantDb } from "@/lib/tenant-db";
import { lockObraContract } from "@/lib/obras/contract";
import { centsOf } from "@/lib/obras/contract-rules";

/** What updateObra writes, the contract value as the form's number (null = none). */
export type ObraRowWrite = Omit<Prisma.ObraUncheckedUpdateManyInput, "contractValue"> & { contractValue: number | null };

/**
 * The edit of an obra's row (spec contratos §4.2): one transaction under the contract's lock, so a contract created,
 * edited or deleted at the same time is seen. With a contract the value is the contract's: a different one (in cents;
 * null counts as different) is refused with has_contract before anything is written; the same one passes and is not
 * written. Without a contract, everything as before. `obraId` is the one read from the database.
 */
export async function updateObraRow(
  organizationId: string,
  obraId: string,
  data: ObraRowWrite,
): Promise<"ok" | "not_found" | "has_contract"> {
  const { contractValue, ...rest } = data;
  return tenantDb(organizationId).$transaction(async (tx) => {
    await lockObraContract(tx, organizationId, obraId);
    const obra = await tx.obra.findFirst({ where: { id: obraId, organizationId }, select: { contractValue: true } });
    if (!obra) return "not_found" as const;
    const contract = await tx.obraContract.findFirst({ where: { organizationId, obraId }, select: { id: true } });
    if (contract) {
      const stored = obra.contractValue === null ? null : centsOf(obra.contractValue);
      const sent = contractValue === null ? null : Math.round(contractValue * 100);
      if (stored !== sent) return "has_contract" as const;
    }
    const out = await tx.obra.updateMany({
      where: { id: obraId, organizationId },
      data: contract ? rest : { ...rest, contractValue },
    });
    return out.count === 1 ? ("ok" as const) : ("not_found" as const);
  });
}
