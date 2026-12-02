import "server-only";
import type { Prisma, RdoStatus } from "@prisma/client";
import type { tenantDb } from "@/lib/tenant-db";

export type TransitionEntity = "Rdo";

/** The transaction client of a tenantDb transaction (an extended client), reduced to what transition() touches. */
type TenantTx = Pick<ReturnType<typeof tenantDb>, "rdo" | "statusTransition">;

/**
 * The ONE way to change an entity's status with history (spec §5). In the caller's transaction (a tenantDb
 * transaction, so the company filter applies too): a conditional updateMany — status = from, and the version when
 * given — that also adds 1 to `version`, then the StatusTransition row. count 0 = someone moved it first → false
 * (`conflict`): never a double approval, and an editor holding the old version gets `conflict` on the next save.
 */
export async function transition(
  tx: TenantTx,
  t: {
    organizationId: string;
    entity: TransitionEntity;
    id: string;
    from: RdoStatus;
    to: RdoStatus;
    userId: string;
    note?: string | null;
    snapshot?: Prisma.InputJsonValue;
    version?: number;
    data?: Prisma.RdoUpdateManyMutationInput;
  },
): Promise<boolean> {
  const res = await tx.rdo.updateMany({
    where: {
      id: t.id,
      organizationId: t.organizationId,
      status: t.from,
      ...(t.version != null ? { version: t.version } : {}),
    },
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
