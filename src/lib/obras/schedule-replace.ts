import "server-only";
import type { ObraStatus, Prisma } from "@prisma/client";
import { tenantDb, type TenantDb } from "@/lib/tenant-db";
import { lockObraSchedule } from "@/lib/queries/obra-activities";

/** DONE or ARCHIVED: the schedule is read only (spec etapa 2 §1). One rule for the spreadsheet, the edits by hand
 *  (openObra) and the budget (budgetToObra) (plan 7e, B5). */
export function isObraClosed(status: ObraStatus): boolean {
  return status === "DONE" || status === "ARCHIVED";
}

/** What the schedule write uses of a tenantDb transaction. */
export type ScheduleTx = Pick<TenantDb, "obraActivity" | "rdoProgress" | "purchaseRequest" | "purchaseOrder" | "financeEntry"> &
  Pick<Prisma.TransactionClient, "$queryRaw">;
export type ReplaceScheduleError = "has_progress" | "has_requests" | "has_costs" | "needs_confirm";
export type ReplaceScheduleResult = { ok: true } | { ok: false; error: ReplaceScheduleError };

const fail = (error: ReplaceScheduleError) => ({ ok: false as const, error });

/**
 * Replaces an obra's whole schedule with `levels` (spec etapa 2 §1; moved from importSchedule without a change, plan
 * 7e, D4): under the obra's lock, refused with has_progress once any RDO pointed progress at the schedule, with
 * has_requests once a purchase request points at an activity of it, with has_costs once a purchase or a finance
 * entry does; an obra that already has a schedule needs `replacing` (needs_confirm otherwise). The old tree goes whole
 * in one deleteMany, which Postgres accepts even with the RESTRICT parent link; the link is cut first anyway, as
 * defense. Each level goes in one createMany (at most 4 statements). `obraId` is the one read from the database.
 * Call it inside a transaction of tenantDb(org): the spreadsheet (importScheduleLevels) and the budget
 * (src/lib/budget/obra.ts) share it.
 */
export async function replaceObraSchedule(
  tx: ScheduleTx,
  org: string,
  obraId: string,
  levels: Prisma.ObraActivityCreateManyInput[][],
  replacing: boolean,
): Promise<ReplaceScheduleResult> {
  const obra = { id: obraId };
  await lockObraSchedule(tx, org, obra.id);
  // Spec §1: only while no RDO pointed progress at this obra's schedule (a draft's line counts too).
  const reported = await tx.rdoProgress.count({
    where: { organizationId: org, activity: { organizationId: org, obraId: obra.id } },
  });
  if (reported > 0) return fail("has_progress");
  // Etapa 3 §5: nor while a purchase request of this obra points at an activity (any status).
  const requested = await tx.purchaseRequest.count({
    where: { organizationId: org, obraId: obra.id, activityId: { not: null } },
  });
  if (requested > 0) return fail("has_requests");
  // Etapa 4 §1: nor while a purchase or a finance entry points at one of its activities. By `activityId in` (the
  // ids the import deletes), never by the obraId of the purchase or the entry: one whose obra changed would escape.
  const activityIds = (
    await tx.obraActivity.findMany({ where: { organizationId: org, obraId: obra.id }, select: { id: true } })
  ).map((a) => a.id);
  if (activityIds.length > 0) {
    const linked =
      (await tx.purchaseOrder.count({ where: { organizationId: org, activityId: { in: activityIds } } })) +
      (await tx.financeEntry.count({ where: { organizationId: org, activityId: { in: activityIds } } }));
    if (linked > 0) return fail("has_costs");
  }
  const existing = await tx.obraActivity.count({ where: { organizationId: org, obraId: obra.id } });
  if (existing > 0 && !replacing) return fail("needs_confirm");
  await tx.obraActivity.updateMany({ where: { organizationId: org, obraId: obra.id }, data: { parentId: null } });
  await tx.obraActivity.deleteMany({ where: { organizationId: org, obraId: obra.id } });
  for (const level of levels) if (level.length > 0) await tx.obraActivity.createMany({ data: level });
  return { ok: true };
}

/**
 * importSchedule's transaction (plan 7e, D5, A5): the schedule replaced and, only on success, the obra's link to a
 * budget version cleared (the schedule no longer comes from it), both or neither.
 */
export async function importScheduleLevels(
  org: string,
  obraId: string,
  levels: Prisma.ObraActivityCreateManyInput[][],
  replacing: boolean,
): Promise<ReplaceScheduleResult> {
  return tenantDb(org).$transaction(async (tx) => {
    const out = await replaceObraSchedule(tx, org, obraId, levels, replacing);
    if (!out.ok) return out;
    await tx.obra.updateMany({ where: { id: obraId, organizationId: org }, data: { budgetVersionId: null } });
    return out;
  });
}
