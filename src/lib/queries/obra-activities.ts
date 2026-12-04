import "server-only";
import type { Prisma } from "@prisma/client";
import { tenantDb, type TenantDb } from "@/lib/tenant-db";
import { brasiliaDay } from "@/lib/obras/dates";
import { buildSchedule, type ActivityRecord, type ScheduleRow } from "@/lib/obras/schedule";

/**
 * Every item of an obra's schedule as stored. `client` is tenantDb or a transaction of it (the actions read inside the
 * transaction, after lockObraSchedule); organizationId goes in the filter by hand, so the read never leans on the
 * extension alone inside a transaction. At most SCHEDULE_MAX_ITEMS exist (the actions refuse more).
 */
export async function readActivityRecords(
  client: Pick<TenantDb, "obraActivity">,
  organizationId: string,
  obraId: string,
): Promise<ActivityRecord[]> {
  const rows = await client.obraActivity.findMany({
    where: { organizationId, obraId },
    select: {
      id: true,
      parentId: true,
      position: true,
      createdAt: true,
      name: true,
      startDate: true,
      endDate: true,
      budget: true,
    },
    take: 2000,
  });
  return rows.map((r) => ({ ...r, budget: r.budget == null ? null : Number(r.budget) }));
}

/**
 * Serializes every change to one obra's schedule (spec etapa 2 §5): a per-obra advisory lock held until the surrounding
 * transaction ends. Call it first inside the transaction, then read what you decide on. `obraId` must be the one read
 * from the database (the obra found by id, or the RDO's in saveRdo), never the client's string.
 */
export async function lockObraSchedule(
  tx: Pick<Prisma.TransactionClient, "$queryRaw">,
  organizationId: string,
  obraId: string,
): Promise<void> {
  // `SELECT 1 FROM` avoids returning a void column (as lockTaskBoard).
  await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtext(${`obra_schedule:${organizationId}:${obraId}`}))`;
}

/**
 * The Planejamento tab (spec §1). Without `withBudget` (OWNER/ADMIN or the finance screen, resolved by the page) the
 * values are dropped here, before the tree is built, so no amount and no group sum reaches the client (spec §4).
 */
export async function listObraSchedule(
  organizationId: string,
  obraId: string,
  opts: { withBudget: boolean },
): Promise<ScheduleRow[]> {
  const records = await readActivityRecords(tenantDb(organizationId), organizationId, obraId);
  return buildSchedule(opts.withBudget ? records : records.map((r) => ({ ...r, budget: null })), brasiliaDay());
}
