import "server-only";
import type { Prisma, PurchaseOrderStatus, PurchaseRequestStatus, RdoStatus } from "@prisma/client";
import type { tenantDb } from "@/lib/tenant-db";

export type TransitionEntity = "Rdo" | "PurchaseOrder" | "PurchaseRequest";

/** The transaction client of a tenantDb transaction (an extended client), reduced to what transition() touches. */
type TenantTx = Pick<ReturnType<typeof tenantDb>, "rdo" | "purchaseOrder" | "purchaseRequest" | "statusTransition">;

type Common = {
  organizationId: string;
  id: string;
  userId: string;
  note?: string | null;
  snapshot?: Prisma.InputJsonValue;
  version?: number;
};

export type TransitionInput =
  | (Common & { entity: "Rdo"; from: RdoStatus; to: RdoStatus; data?: Prisma.RdoUpdateManyMutationInput })
  | (Common & {
      entity: "PurchaseOrder";
      from: PurchaseOrderStatus;
      to: PurchaseOrderStatus;
      data?: Prisma.PurchaseOrderUpdateManyMutationInput;
    })
  | (Common & {
      entity: "PurchaseRequest";
      from: PurchaseRequestStatus;
      to: PurchaseRequestStatus;
      data?: Prisma.PurchaseRequestUpdateManyMutationInput;
    });

/**
 * The ONE way to change an entity's status with history (Obras: RDO, etapa 1 §5; purchase and purchase request,
 * etapa 3). In the caller's transaction (a tenantDb transaction, so the company filter applies too): a conditional
 * updateMany (status = from, and the version when given) that also adds 1 to `version`, then the StatusTransition row.
 * count 0 = someone moved or changed it first → false (`conflict`): never a double approval, and an editor holding the
 * old version gets `conflict` on the next save.
 */
export async function transition(tx: TenantTx, t: TransitionInput): Promise<boolean> {
  const scope = {
    id: t.id,
    organizationId: t.organizationId,
    ...(t.version != null ? { version: t.version } : {}),
  };
  const res =
    t.entity === "Rdo"
      ? await tx.rdo.updateMany({
          where: { ...scope, status: t.from },
          data: { ...t.data, status: t.to, version: { increment: 1 } },
        })
      : t.entity === "PurchaseOrder"
        ? await tx.purchaseOrder.updateMany({
            where: { ...scope, status: t.from },
            data: { ...t.data, status: t.to, version: { increment: 1 } },
          })
        : await tx.purchaseRequest.updateMany({
            where: { ...scope, status: t.from },
            data: { ...t.data, status: t.to, version: { increment: 1 } },
          });
  if (res.count === 0) return false;
  await tx.statusTransition.create({
    data: {
      organizationId: t.organizationId,
      entity: t.entity,
      entityId: t.id,
      from: t.from,
      to: t.to,
      userId: t.userId,
      note: t.note ?? null,
      ...(t.snapshot !== undefined ? { snapshot: t.snapshot } : {}),
    },
  });
  return true;
}
