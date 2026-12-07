"use server";

import { revalidatePath } from "next/cache";
import type { Prisma } from "@prisma/client";
import { getOrgContext, hasRole } from "@/lib/tenant";
import { canUseScreen } from "@/lib/access";
import { tenantDb, type TenantDb } from "@/lib/tenant-db";
import { activitySchema, scheduleRowsSchema, type ActivityInput } from "@/lib/validations/obra-activity";
import { buildSchedule, moveTargets, SCHEDULE_MAX_DEPTH, SCHEDULE_MAX_ITEMS, type ScheduleRow } from "@/lib/obras/schedule";
import { parseScheduleRows, type ImportErrorCode, type ImportIssue, type ScheduleCell } from "@/lib/obras/schedule-import";
import { lockObraSchedule, readActivityRecords } from "@/lib/queries/obra-activities";
import { brasiliaDay, dayToDate } from "@/lib/obras/dates";

export type ActivityError =
  | "unauthorized"
  | "forbidden"
  | "invalid"
  | "not_found"
  | "closed"
  | "limit"
  | "needs_confirm"
  | "has_children"
  | "has_progress"
  | "has_requests"
  | "has_costs"
  | "unknown";
export type ActivityResult = { ok: true } | { ok: false; error: ActivityError };
export type ImportResult =
  | { ok: true; count: number }
  | { ok: false; error: ActivityError; issues?: ImportIssue<ImportErrorCode>[] };

const fail = (error: ActivityError) => ({ ok: false as const, error });
const isId = (s: unknown): s is string => typeof s === "string" && s.length > 0 && s.length <= 64;
type Tx = Pick<TenantDb, "obraActivity" | "rdoProgress" | "purchaseRequest" | "purchaseOrder" | "financeEntry">;

/** Screen first (guide 04), then the role: the schedule is edited by OWNER/ADMIN (spec §4). */
async function adminContext() {
  const ctx = await getOrgContext();
  if (!ctx || !canUseScreen(ctx, "obras")) return { error: "unauthorized" as const };
  if (!hasRole(ctx.role, "ADMIN")) return { error: "forbidden" as const };
  return { ctx };
}

/** The obra as stored: its id is the lock key (never the client's string); DONE/ARCHIVED → closed (spec §1). */
async function openObra(db: TenantDb, obraId: unknown): Promise<{ id: string } | { error: ActivityError }> {
  if (!isId(obraId)) return { error: "invalid" };
  const obra = await db.obra.findFirst({ where: { id: obraId }, select: { id: true, status: true } });
  if (!obra) return { error: "not_found" };
  if (obra.status === "DONE" || obra.status === "ARCHIVED") return { error: "closed" };
  return { id: obra.id };
}

/** The obra of an item, as stored. */
async function obraOfActivity(db: TenantDb, id: unknown): Promise<{ id: string } | { error: ActivityError }> {
  if (!isId(id)) return { error: "invalid" };
  const item = await db.obraActivity.findFirst({ where: { id }, select: { obraId: true } });
  return item ? openObra(db, item.obraId) : { error: "not_found" };
}

/**
 * Runs `fn` in a transaction under the obra's lock, with the schedule read AFTER the lock (spec §5): two admins, or an
 * admin and an RDO saving progress (4b), never decide on the same stale state.
 */
async function underLock(
  org: string,
  obraId: string,
  fn: (tx: Tx, rows: ScheduleRow[]) => Promise<ActivityResult>,
): Promise<ActivityResult> {
  return tenantDb(org).$transaction(async (tx) => {
    await lockObraSchedule(tx, org, obraId);
    const rows = buildSchedule(await readActivityRecords(tx, org, obraId), brasiliaDay());
    return fn(tx, rows);
  });
}

/** Dates and value as stored: both dates or none; the value only with dates, and 0 counts as none. */
function datesOf(v: { startDate?: string; endDate?: string; budget?: number | null }) {
  const dated = Boolean(v.startDate && v.endDate);
  return {
    startDate: dated ? dayToDate(v.startDate!) : null,
    endDate: dated ? dayToDate(v.endDate!) : null,
    budget: dated && v.budget != null && v.budget > 0 ? Math.round(v.budget * 100) / 100 : null,
  };
}

const CLEARED = { startDate: null, endDate: null, budget: null };
const nextPosition = (rows: ScheduleRow[], parentId: string | null) =>
  Math.max(0, ...rows.filter((r) => r.parentId === parentId).map((r) => r.position)) + 1;

/** Some RDO line, a draft's too, points at this activity (spec §1): it is never deleted nor turned into a group. */
async function hasProgress(tx: Tx, org: string, activityId: string): Promise<boolean> {
  return (await tx.rdoProgress.count({ where: { organizationId: org, activityId } })) > 0;
}

/**
 * Some purchase request points at this activity, in any status, a canceled one too (etapa 3 §5): like an activity with
 * progress, it is never deleted nor turned into a group, so the link holds for the cost by activity of etapa 4. Its own
 * code: an admin is never told of RDO progress that does not exist. Checked after has_progress (the first cause wins).
 */
async function hasRequests(tx: Tx, org: string, activityId: string): Promise<boolean> {
  return (await tx.purchaseRequest.count({ where: { organizationId: org, activityId } })) > 0;
}

/**
 * Some purchase (any status, a canceled one too) or finance entry points at this activity (etapa 4 §1): like one with a
 * request, it is never deleted nor turned into a group, so the cost by activity holds. Checked after has_requests (the
 * first cause wins). One read after the other: one connection in the transaction.
 */
async function hasCosts(tx: Tx, org: string, activityId: string): Promise<boolean> {
  if ((await tx.purchaseOrder.count({ where: { organizationId: org, activityId } })) > 0) return true;
  return (await tx.financeEntry.count({ where: { organizationId: org, activityId } })) > 0;
}

/**
 * A new item at the end of its parent (spec §1). With dates it is an activity; without, a group waiting for children.
 * Under an activity, that activity becomes a group and loses its dates and value: only with `convertParent` exactly
 * true (needs_confirm otherwise, nothing changed).
 */
export async function createActivity(
  obraId: string,
  parentId: string | null,
  input: ActivityInput,
  convertParent = false,
): Promise<ActivityResult> {
  const gate = await adminContext();
  if (!gate.ctx) return fail(gate.error);
  const parsed = activitySchema.safeParse(input);
  if (!parsed.success || (parentId !== null && !isId(parentId))) return fail("invalid");
  const convert = convertParent === true;
  const org = gate.ctx.organizationId;
  try {
    const obra = await openObra(tenantDb(org), obraId);
    if ("error" in obra) return fail(obra.error);
    const out = await underLock(org, obra.id, async (tx, rows) => {
      if (rows.length >= SCHEDULE_MAX_ITEMS) return fail("limit");
      const parent = parentId === null ? null : rows.find((r) => r.id === parentId);
      if (parent === undefined || (parent !== null && parent.depth >= SCHEDULE_MAX_DEPTH)) return fail("invalid");
      if (parent?.kind === "activity") {
        // Checked before asking, so the screen never asks to confirm something refused anyway.
        if (await hasProgress(tx, org, parent.id)) return fail("has_progress");
        if (await hasRequests(tx, org, parent.id)) return fail("has_requests");
        if (await hasCosts(tx, org, parent.id)) return fail("has_costs");
        if (!convert) return fail("needs_confirm");
        await tx.obraActivity.updateMany({ where: { id: parent.id, organizationId: org }, data: CLEARED });
      }
      await tx.obraActivity.create({
        data: {
          organizationId: org,
          obraId: obra.id,
          parentId: parent?.id ?? null,
          position: nextPosition(rows, parent?.id ?? null),
          name: parsed.data.name,
          ...datesOf(parsed.data),
        },
      });
      return { ok: true };
    });
    if (out.ok) revalidatePath(`/app/obras/${obra.id}`);
    return out;
  } catch (error) {
    console.error("[obras] create activity failed", error);
    return fail("unknown");
  }
}

/** Name, dates and value. A group keeps only its name; an activity keeps both dates; an undated item: both or none. */
export async function updateActivity(id: string, input: ActivityInput): Promise<ActivityResult> {
  const gate = await adminContext();
  if (!gate.ctx) return fail(gate.error);
  const parsed = activitySchema.safeParse(input);
  if (!parsed.success) return fail("invalid");
  const org = gate.ctx.organizationId;
  try {
    const obra = await obraOfActivity(tenantDb(org), id);
    if ("error" in obra) return fail(obra.error);
    const out = await underLock(org, obra.id, async (tx, rows) => {
      const row = rows.find((r) => r.id === id);
      if (!row) return fail("not_found");
      const dates = datesOf(parsed.data);
      if (row.kind === "group" && (dates.startDate !== null || dates.budget !== null)) return fail("invalid");
      if (row.kind === "activity" && dates.startDate === null) return fail("invalid");
      await tx.obraActivity.updateMany({
        where: { id, organizationId: org },
        data: row.kind === "group" ? { name: parsed.data.name } : { name: parsed.data.name, ...dates },
      });
      return { ok: true };
    });
    if (out.ok) revalidatePath(`/app/obras/${obra.id}`);
    return out;
  } catch (error) {
    console.error("[obras] update activity failed", error);
    return fail("unknown");
  }
}

/**
 * To the end of another parent (or the first level), within the moveTargets rules; into an activity only with
 * `convertParent` exactly true.
 */
export async function moveActivity(id: string, parentId: string | null, convertParent = false): Promise<ActivityResult> {
  const gate = await adminContext();
  if (!gate.ctx) return fail(gate.error);
  if (parentId !== null && !isId(parentId)) return fail("invalid");
  const convert = convertParent === true;
  const org = gate.ctx.organizationId;
  try {
    const obra = await obraOfActivity(tenantDb(org), id);
    if ("error" in obra) return fail(obra.error);
    const out = await underLock(org, obra.id, async (tx, rows) => {
      if (!rows.some((r) => r.id === id)) return fail("not_found");
      const target = moveTargets(rows, id).find((t) => t.parentId === parentId);
      if (!target) return fail("invalid");
      if (target.converts && parentId !== null) {
        if (await hasProgress(tx, org, parentId)) return fail("has_progress");
        if (await hasRequests(tx, org, parentId)) return fail("has_requests");
        if (await hasCosts(tx, org, parentId)) return fail("has_costs");
        if (!convert) return fail("needs_confirm");
        await tx.obraActivity.updateMany({ where: { id: parentId, organizationId: org }, data: CLEARED });
      }
      await tx.obraActivity.updateMany({
        where: { id, organizationId: org },
        data: { parentId, position: nextPosition(rows, parentId) },
      });
      return { ok: true };
    });
    if (out.ok) revalidatePath(`/app/obras/${obra.id}`);
    return out;
  } catch (error) {
    console.error("[obras] move activity failed", error);
    return fail("unknown");
  }
}

/**
 * Up or down among its siblings: the two positions are swapped and nothing else is written (positions only order).
 * A tie (two equal positions, never made under the lock) numbers the siblings 1..n once, in the new order.
 */
export async function reorderActivity(id: string, direction: "up" | "down"): Promise<ActivityResult> {
  const gate = await adminContext();
  if (!gate.ctx) return fail(gate.error);
  if (direction !== "up" && direction !== "down") return fail("invalid");
  const org = gate.ctx.organizationId;
  try {
    const obra = await obraOfActivity(tenantDb(org), id);
    if ("error" in obra) return fail(obra.error);
    const out = await underLock(org, obra.id, async (tx, rows) => {
      const row = rows.find((r) => r.id === id);
      if (!row) return fail("not_found");
      const siblings = rows.filter((r) => r.parentId === row.parentId);
      const i = siblings.findIndex((r) => r.id === id);
      const j = direction === "up" ? i - 1 : i + 1;
      const other = siblings[j];
      if (!other) return fail("invalid");
      if (other.position !== row.position) {
        await tx.obraActivity.updateMany({ where: { id: row.id, organizationId: org }, data: { position: other.position } });
        await tx.obraActivity.updateMany({ where: { id: other.id, organizationId: org }, data: { position: row.position } });
      } else {
        const order = siblings.map((r) => r.id);
        [order[i], order[j]] = [order[j], order[i]];
        for (const [k, sid] of order.entries()) {
          await tx.obraActivity.updateMany({ where: { id: sid, organizationId: org }, data: { position: k + 1 } });
        }
      }
      return { ok: true };
    });
    if (out.ok) revalidatePath(`/app/obras/${obra.id}`);
    return out;
  } catch (error) {
    console.error("[obras] reorder activity failed", error);
    return fail("unknown");
  }
}

/** An item without children (spec §1: a group only when empty). The siblings keep their positions. */
export async function deleteActivity(id: string): Promise<ActivityResult> {
  const gate = await adminContext();
  if (!gate.ctx) return fail(gate.error);
  const org = gate.ctx.organizationId;
  try {
    const obra = await obraOfActivity(tenantDb(org), id);
    if ("error" in obra) return fail(obra.error);
    const out = await underLock(org, obra.id, async (tx, rows) => {
      const row = rows.find((r) => r.id === id);
      if (!row) return fail("not_found");
      if (row.childCount > 0) return fail("has_children");
      // Spec §1: an activity that ever took progress may be edited, never deleted (its RDO lines are RESTRICT).
      if (await hasProgress(tx, org, id)) return fail("has_progress");
      // Etapa 3 §5: nor one a purchase request points at (purchase_requests.activityId is RESTRICT too).
      if (await hasRequests(tx, org, id)) return fail("has_requests");
      // Etapa 4 §1: nor one a purchase or a finance entry points at (no FK: this check is the guard).
      if (await hasCosts(tx, org, id)) return fail("has_costs");
      await tx.obraActivity.deleteMany({ where: { id, organizationId: org } });
      return { ok: true };
    });
    if (out.ok) revalidatePath(`/app/obras/${obra.id}`);
    return out;
  } catch (error) {
    console.error("[obras] delete activity failed", error);
    return fail("unknown");
  }
}

/**
 * The spreadsheet (spec §1): the cells (projected to the five columns by the browser) are parsed again here (the
 * preview is never trusted); any error → "invalid" with the issues and nothing written. An obra that already has a
 * schedule needs `replace` exactly true (needs_confirm otherwise). The old tree goes whole in one deleteMany, which
 * Postgres accepts even with the RESTRICT parent link; the link is cut first anyway, as defense. Ids are made before,
 * and each level goes in one createMany (at most 4 statements; never 500 creates inside the 5 s transaction).
 * Refused with has_progress once any RDO pointed progress at the schedule, or with has_requests once a purchase
 * request points at an activity of it, or with has_costs once a purchase or a finance entry does.
 */
export async function importSchedule(obraId: string, rows: ScheduleCell[][], replace = false): Promise<ImportResult> {
  const gate = await adminContext();
  if (!gate.ctx) return fail(gate.error);
  const shape = scheduleRowsSchema.safeParse(rows);
  if (!shape.success) return fail("invalid");
  const parsed = parseScheduleRows(shape.data);
  if (parsed.errors.length > 0) return { ok: false, error: "invalid", issues: parsed.errors.slice(0, 100) };
  const replacing = replace === true;
  const org = gate.ctx.organizationId;
  try {
    const obra = await openObra(tenantDb(org), obraId);
    if ("error" in obra) return fail(obra.error);
    const ids = new Map(parsed.items.map((it) => [it.key, crypto.randomUUID()]));
    const position = new Map<string | null, number>();
    const levels: Prisma.ObraActivityCreateManyInput[][] = Array.from({ length: SCHEDULE_MAX_DEPTH }, () => []);
    for (const it of parsed.items) {
      const p = (position.get(it.parentKey) ?? 0) + 1;
      position.set(it.parentKey, p);
      levels[it.depth - 1].push({
        id: ids.get(it.key)!,
        organizationId: org,
        obraId: obra.id,
        parentId: it.parentKey === null ? null : ids.get(it.parentKey)!,
        position: p,
        name: it.name,
        startDate: it.start ? dayToDate(it.start) : null,
        endDate: it.end ? dayToDate(it.end) : null,
        budget: it.budget,
      });
    }
    const out = await tenantDb(org).$transaction(async (tx): Promise<ImportResult> => {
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
      return { ok: true, count: parsed.items.length };
    });
    if (out.ok) revalidatePath(`/app/obras/${obra.id}`);
    return out;
  } catch (error) {
    console.error("[obras] import schedule failed", error);
    return fail("unknown");
  }
}
