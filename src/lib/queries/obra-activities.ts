import "server-only";
import type { Prisma } from "@prisma/client";
import { tenantDb, type TenantDb } from "@/lib/tenant-db";
import { brasiliaDay, dateToDay, paymentDay } from "@/lib/obras/dates";
import {
  activityWeights,
  buildSchedule,
  type ActivityRecord,
  type ScheduleRow,
  type WeightBasis,
} from "@/lib/obras/schedule";
import {
  activityLabels,
  officialProgress,
  progressChoices,
  scheduleProgress,
  type ActivityLabels,
  type ProgressEntry,
  type RdoActivityOption,
} from "@/lib/obras/progress";
import {
  buildSCurve,
  curveToday,
  planNumbers,
  withoutValues,
  type Payment,
  type PlanNumbers,
  type SCurveResult,
} from "@/lib/obras/scurve";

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
 * Every progress line pointing at this obra's activities, with its RDO's day and status (spec etapa 2 §2): the official
 * % is computed from them on each read. organizationId by hand, in the filter and in the relation (as
 * readActivityRecords). No `take`: a cut would give a wrong % in silence (worst case, 50 lines a day).
 */
export async function readProgressEntries(
  client: Pick<TenantDb, "rdoProgress">,
  organizationId: string,
  obraId: string,
): Promise<ProgressEntry[]> {
  const rows = await client.rdoProgress.findMany({
    // Lines of an RDO of this obra pointing at an activity of this obra (saveRdo already ensures it; defense).
    where: { organizationId, rdo: { organizationId, obraId }, activity: { organizationId, obraId } },
    select: { activityId: true, percent: true, rdo: { select: { date: true, status: true } } },
  });
  return rows.map((r) => ({
    activityId: r.activityId,
    percent: r.percent,
    day: dateToDay(r.rdo.date),
    status: r.rdo.status,
  }));
}

/** Today's code and name of every item of the obra's schedule (the RDO, its PDFs and the approval snapshot show them). */
export async function scheduleLabels(
  client: Pick<TenantDb, "obraActivity">,
  organizationId: string,
  obraId: string,
): Promise<ActivityLabels> {
  return activityLabels(buildSchedule(await readActivityRecords(client, organizationId, obraId), brasiliaDay()));
}

/** The activities an RDO of `day` may point at, with the % before that day (spec §2). Never a value. */
export async function rdoActivityOptions(
  organizationId: string,
  obraId: string,
  day: string,
): Promise<RdoActivityOption[]> {
  const db = tenantDb(organizationId);
  const [records, entries] = await Promise.all([
    readActivityRecords(db, organizationId, obraId),
    readProgressEntries(db, organizationId, obraId),
  ]);
  if (records.length === 0) return [];
  return progressChoices(buildSchedule(records, day), officialProgress(entries, day), day);
}

/**
 * The obra's settled expenses on their payment day (spec §3, the paid line). Only for whoever has the finance screen
 * (the page decides). tenantDb filters the company. No `take`: a cut would give a wrong total in silence. A settled
 * entry without settledAt (old data only) counts on its due date, so the line still ends at the Geral's "Pago".
 */
async function readPayments(db: TenantDb, obraId: string): Promise<Payment[]> {
  const rows = await db.financeEntry.findMany({
    where: { obraId, type: "EXPENSE", status: "SETTLED" },
    select: { amount: true, settledAt: true, dueDate: true },
  });
  return rows.map((r) => ({ day: paymentDay(r.settledAt ?? r.dueDate), amount: Number(r.amount) }));
}

/** The day of the obra's last approved RDO (the end of a closed obra's curve, spec §3). */
async function lastApprovedDay(db: TenantDb, obraId: string): Promise<string | null> {
  const last = await db.rdo.findFirst({
    where: { obraId, status: "APPROVED" },
    orderBy: { date: "desc" },
    select: { date: true },
  });
  return last ? dateToDay(last.date) : null;
}

export type ObraSchedule = { rows: ScheduleRow[]; weightsBy: WeightBasis | null; curve: SCurveResult };

/**
 * The Planejamento tab (spec §1–§4): the tree with the official %, the lines waiting for approval, the situation and
 * the S curve. The weights and the financial curve use the values, so both are built with them; without `withBudget`
 * (OWNER/ADMIN or the finance screen, resolved by the page) every value, the group sums and the curve's amounts
 * included, is dropped right after, before anything reaches the client (spec §4). The expenses are only read with
 * `withPaid` (the finance screen).
 */
export async function listObraSchedule(
  organizationId: string,
  obraId: string,
  opts: { withBudget: boolean; withPaid: boolean; closed: boolean },
): Promise<ObraSchedule> {
  const db = tenantDb(organizationId);
  const [records, entries, payments, lastApproved] = await Promise.all([
    readActivityRecords(db, organizationId, obraId),
    readProgressEntries(db, organizationId, obraId),
    opts.withPaid ? readPayments(db, obraId) : Promise.resolve(null),
    opts.closed ? lastApprovedDay(db, obraId) : Promise.resolve(null),
  ]);
  const today = brasiliaDay();
  const rows = buildSchedule(records, today, scheduleProgress(entries));
  const weights = activityWeights(rows);
  const curve = buildSCurve({ rows, entries, payments, asOf: curveToday(today, opts.closed, lastApproved, rows) });
  return {
    rows: opts.withBudget ? rows : rows.map((r) => ({ ...r, budget: null })),
    weightsBy: weights.weight.size > 0 ? weights.by : null,
    curve: opts.withBudget ? curve : withoutValues(curve),
  };
}

/** The Geral tab's schedule numbers (spec §3): null without a dated activity. Never a value. */
export async function obraPlanNumbers(
  organizationId: string,
  obraId: string,
  closed: boolean,
): Promise<PlanNumbers | null> {
  const db = tenantDb(organizationId);
  const [records, entries, lastApproved] = await Promise.all([
    readActivityRecords(db, organizationId, obraId),
    readProgressEntries(db, organizationId, obraId),
    closed ? lastApprovedDay(db, obraId) : Promise.resolve(null),
  ]);
  if (records.length === 0) return null;
  const today = brasiliaDay();
  const rows = buildSchedule(records, today, scheduleProgress(entries));
  return planNumbers(rows, entries, curveToday(today, closed, lastApproved, rows), today);
}
