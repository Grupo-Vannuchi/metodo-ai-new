"use server";

import { revalidatePath } from "next/cache";
import type { Prisma } from "@prisma/client";
import { getOrgContext, hasRole } from "@/lib/tenant";
import { canUseScreen } from "@/lib/access";
import { tenantDb } from "@/lib/tenant-db";
import { prisma } from "@/lib/prisma";
import {
  rdoSchema,
  type RdoInput,
  type RdoParsed,
  type RdoLaborRow,
  type RdoEquipmentRow,
} from "@/lib/validations/rdo";
import { RDO_MOVES, type RdoMove } from "@/lib/obras/rdo-status";
import { brasiliaDay, dayToDate, dateToDay, isDay, isFutureDay } from "@/lib/obras/dates";
import { buildSchedule } from "@/lib/obras/schedule";
import { invalidProgressLine, labelProgress, type ActivityLabels } from "@/lib/obras/progress";
import { lockObraSchedule, readActivityRecords, scheduleLabels } from "@/lib/queries/obra-activities";
import { transition } from "@/lib/status/transition";
import { deleteMedia } from "@/lib/storage/blob";

type Err =
  | "unauthorized"
  | "forbidden"
  | "invalid"
  | "not_found"
  | "closed"
  | "locked"
  | "conflict"
  | "duplicate"
  | "progress_invalid"
  | "unknown";
/** `line` only with progress_invalid: the progress line refused (1 = the first, in the order sent). */
export type RdoResult = { ok: true; id: string; version: number } | { ok: false; error: Err; line?: number };

const fail = (error: Err) => ({ ok: false as const, error });
const isUnique = (e: unknown) =>
  typeof e === "object" && e !== null && "code" in e && (e as { code?: unknown }).code === "P2002";
const orNull = (s?: string | null) => (s && s.trim() ? s.trim() : null);
const distinct = (ids: (string | undefined)[]) => [...new Set(ids.map((s) => orNull(s)).filter((s): s is string => !!s))];

/** Every RDO action needs the "obras" screen (module included); approving, returning and reopening also ADMIN+. */
async function screenContext() {
  const ctx = await getOrgContext();
  return ctx && canUseScreen(ctx, "obras") ? ctx : null;
}

function revalidateRdo(obraId: string, rdoId?: string) {
  revalidatePath("/app/obras");
  revalidatePath(`/app/obras/${obraId}`);
  if (rdoId) revalidatePath(`/app/obras/${obraId}/rdo/${rdoId}`);
}

/**
 * The RDO of a day for an obra (spec §5, "one per day per obra"): found by (obraId, date) or created. An existing
 * one is returned even in a closed obra (to open it); a new one only in an open obra (DONE/ARCHIVED → `closed`).
 * A race on the same day returns the RDO the other call created; a race on the number tries the next one.
 */
export async function getOrCreateRdo(obraId: string, day?: string): Promise<RdoResult> {
  const ctx = await screenContext();
  if (!ctx) return fail("unauthorized");
  const d = day ?? brasiliaDay();
  if (!isDay(d) || isFutureDay(d)) return fail("invalid");
  const date = dayToDate(d);
  const db = tenantDb(ctx.organizationId);

  try {
    const obra = await db.obra.findFirst({ where: { id: obraId }, select: { id: true, status: true } });
    if (!obra) return fail("not_found");
    const existing = await db.rdo.findFirst({ where: { obraId, date }, select: { id: true, version: true } });
    if (existing) return { ok: true, ...existing };
    if (obra.status === "DONE" || obra.status === "ARCHIVED") return fail("closed");

    for (let attempt = 0; attempt < 3; attempt++) {
      const last = await db.rdo.findFirst({
        where: { obraId },
        orderBy: { number: "desc" },
        select: { number: true },
      });
      try {
        const rdo = await db.rdo.create({
          data: {
            organizationId: ctx.organizationId,
            obraId,
            number: (last?.number ?? 0) + 1,
            date,
            createdById: ctx.userId,
          },
          select: { id: true, version: true },
        });
        revalidateRdo(obraId);
        return { ok: true, ...rdo };
      } catch (error) {
        if (!isUnique(error)) throw error;
        // Another call created this day first: that is the RDO. Otherwise only the number collided: try the next.
        const raced = await db.rdo.findFirst({ where: { obraId, date }, select: { id: true, version: true } });
        if (raced) return { ok: true, ...raced };
      }
    }
    return fail("unknown");
  } catch (error) {
    console.error("[rdo] getOrCreate failed", error);
    return fail("unknown");
  }
}

/** The RDO columns the editor writes. */
function fieldsOf(v: RdoParsed): Prisma.RdoUpdateManyMutationInput {
  return {
    weatherMorning: v.weatherMorning ?? null,
    weatherAfternoon: v.weatherAfternoon ?? null,
    weatherNight: v.weatherNight ?? null,
    workableMorning: v.workableMorning ?? null,
    workableAfternoon: v.workableAfternoon ?? null,
    workableNight: v.workableNight ?? null,
    workStart: orNull(v.workStart),
    workEnd: orNull(v.workEnd),
    productiveHours: v.productiveHours ?? null,
    activitiesDone: orNull(v.activitiesDone),
    activitiesStopped: orNull(v.activitiesStopped),
    materialsReceived: orNull(v.materialsReceived),
    materialsUsed: orNull(v.materialsUsed),
    visits: orNull(v.visits),
    comments: orNull(v.comments),
  };
}

/**
 * Save a draft (spec §5, "saved by itself, overwriting no one"). Only the version the client holds: the
 * conditional updateMany (status DRAFT + version) bumps it and the lines are replaced in the same transaction;
 * count 0 = someone saved or moved it first → `conflict` (or `locked` / `not_found`). The day changes only while the
 * RDO was never submitted. Suppliers and assets must be this company's; their names are copied from the register.
 * With progress lines, the obra's lock comes first and the activities are checked under it (spec §2/§5): a line that is
 * not a dated activity of this RDO's obra → progress_invalid with its line, nothing written. Absent `progress` keeps
 * the lines.
 */
export async function saveRdo(id: string, version: number, input: RdoInput): Promise<RdoResult> {
  const ctx = await screenContext();
  if (!ctx) return fail("unauthorized");
  const parsed = rdoSchema.safeParse(input);
  if (!parsed.success || !Number.isInteger(version)) return fail("invalid");
  const v = parsed.data;
  const org = ctx.organizationId;
  const db = tenantDb(org);

  try {
    const rdo = await db.rdo.findFirst({
      where: { id },
      select: { obraId: true, status: true, version: true, submittedAt: true, date: true },
    });
    if (!rdo) return fail("not_found");
    if (rdo.status !== "DRAFT") return fail("locked");
    if (rdo.version !== version) return fail("conflict");

    let date: Date | undefined;
    if (v.date && v.date !== dateToDay(rdo.date)) {
      if (rdo.submittedAt || isFutureDay(v.date)) return fail("invalid");
      date = dayToDate(v.date);
    }

    const supplierIds = distinct(v.labor.map((l) => l.supplierId));
    const assetIds = distinct(v.equipment.map((e) => e.assetId));
    const [suppliers, assets] = await Promise.all([
      supplierIds.length > 0
        ? db.supplier.findMany({ where: { id: { in: supplierIds } }, select: { id: true, name: true } })
        : Promise.resolve([]),
      assetIds.length > 0
        ? db.asset.findMany({ where: { id: { in: assetIds } }, select: { id: true, name: true } })
        : Promise.resolve([]),
    ]);
    if (suppliers.length !== supplierIds.length || assets.length !== assetIds.length) return fail("invalid");
    const supplierName = new Map(suppliers.map((s) => [s.id, s.name]));
    const assetName = new Map(assets.map((a) => [a.id, a.name]));

    const progress = v.progress;
    const outcome = await db.$transaction(async (tx): Promise<{ saved: boolean; line?: number }> => {
      if (progress && progress.length > 0) {
        // The obra's lock BEFORE reading the schedule, keyed by the obraId read from the RDO: without it, an admin
        // turning the activity into a group while this saves would leave the progress pointing at a group.
        await lockObraSchedule(tx, org, rdo.obraId);
        const rows = buildSchedule(await readActivityRecords(tx, org, rdo.obraId), brasiliaDay());
        const line = invalidProgressLine(rows, progress);
        if (line !== null) {
          // An RDO that left DRAFT or changed version since the read above answers locked/conflict, as it would
          // without progress: a bad line there is not the person's to fix.
          const still = await tx.rdo.count({ where: { id, organizationId: org, status: "DRAFT", version } });
          return still === 0 ? { saved: false } : { saved: false, line };
        }
      }
      const res = await tx.rdo.updateMany({
        where: { id, status: "DRAFT", version },
        data: { ...fieldsOf(v), ...(date ? { date } : {}), version: { increment: 1 } },
      });
      if (res.count === 0) return { saved: false };
      await tx.rdoLabor.deleteMany({ where: { rdoId: id } });
      await tx.rdoEquipment.deleteMany({ where: { rdoId: id } });
      if (v.labor.length > 0) {
        await tx.rdoLabor.createMany({
          data: v.labor.map((l) => {
            const supplierId = orNull(l.supplierId);
            return {
              organizationId: org,
              rdoId: id,
              supplierId,
              companyName: supplierId ? (supplierName.get(supplierId) ?? null) : orNull(l.companyName),
              role: l.role.trim(),
              quantity: l.quantity,
            };
          }),
        });
      }
      if (v.equipment.length > 0) {
        await tx.rdoEquipment.createMany({
          data: v.equipment.map((e) => {
            const assetId = orNull(e.assetId);
            return {
              organizationId: org,
              rdoId: id,
              assetId,
              name: assetId ? (assetName.get(assetId) ?? e.name.trim()) : e.name.trim(),
              quantity: e.quantity,
              hours: e.hours ?? null,
            };
          }),
        });
      }
      if (progress !== undefined) {
        await tx.rdoProgress.deleteMany({ where: { rdoId: id, organizationId: org } });
        if (progress.length > 0) {
          await tx.rdoProgress.createMany({
            data: progress.map((p) => ({ organizationId: org, rdoId: id, activityId: p.activityId, percent: p.percent })),
          });
        }
      }
      return { saved: true };
    });

    if (outcome.line !== undefined) return { ok: false, error: "progress_invalid", line: outcome.line };
    if (!outcome.saved) {
      const now = await db.rdo.findFirst({ where: { id }, select: { status: true } });
      return fail(!now ? "not_found" : now.status !== "DRAFT" ? "locked" : "conflict");
    }
    revalidateRdo(rdo.obraId, id);
    return { ok: true, id, version: version + 1 };
  } catch (error) {
    // The new day is taken by another RDO of the same obra.
    if (isUnique(error)) return fail("duplicate");
    console.error("[rdo] save failed", error);
    return fail("unknown");
  }
}

/**
 * The labor and equipment of the previous RDO of the same obra ("copy the previous day"). Read only. Never the
 * progress (spec §2).
 */
export async function previousDayLines(
  id: string,
): Promise<
  | { ok: true; day: string | null; labor: RdoLaborRow[]; equipment: RdoEquipmentRow[] }
  | { ok: false; error: Err }
> {
  const ctx = await screenContext();
  if (!ctx) return fail("unauthorized");
  const db = tenantDb(ctx.organizationId);
  try {
    const rdo = await db.rdo.findFirst({ where: { id }, select: { obraId: true, date: true } });
    if (!rdo) return fail("not_found");
    const prev = await db.rdo.findFirst({
      where: { obraId: rdo.obraId, date: { lt: rdo.date } },
      orderBy: { date: "desc" },
      select: {
        date: true,
        labor: { orderBy: { id: "asc" }, select: { supplierId: true, companyName: true, role: true, quantity: true } },
        equipment: { orderBy: { id: "asc" }, select: { assetId: true, name: true, quantity: true, hours: true } },
      },
    });
    if (!prev) return { ok: true, day: null, labor: [], equipment: [] };
    return {
      ok: true,
      day: dateToDay(prev.date),
      labor: prev.labor.map((l) => ({
        supplierId: l.supplierId ?? "",
        companyName: l.companyName ?? "",
        role: l.role,
        quantity: l.quantity,
      })),
      equipment: prev.equipment.map((e) => ({
        assetId: e.assetId ?? "",
        name: e.name,
        quantity: e.quantity,
        hours: e.hours == null ? null : Number(e.hours),
      })),
    };
  } catch (error) {
    console.error("[rdo] previous day failed", error);
    return fail("unknown");
  }
}

type RdoWithLines = Prisma.RdoGetPayload<{
  include: {
    labor: true;
    equipment: true;
    progress: { select: { activityId: true; percent: true } };
    obra: { select: { code: true } };
    photos: { select: { id: true } };
  };
}>;

/** What the approval keeps as proof (spec §5): it survives a reopening. `photoIds` are the active photos. */
function approvedSnapshot(rdo: RdoWithLines, labels: ActivityLabels | null): Prisma.InputJsonValue {
  return {
    fields: {
      number: rdo.number,
      date: dateToDay(rdo.date),
      weatherMorning: rdo.weatherMorning,
      weatherAfternoon: rdo.weatherAfternoon,
      weatherNight: rdo.weatherNight,
      workableMorning: rdo.workableMorning,
      workableAfternoon: rdo.workableAfternoon,
      workableNight: rdo.workableNight,
      workStart: rdo.workStart,
      workEnd: rdo.workEnd,
      productiveHours: rdo.productiveHours == null ? null : Number(rdo.productiveHours),
      activitiesDone: rdo.activitiesDone,
      activitiesStopped: rdo.activitiesStopped,
      materialsReceived: rdo.materialsReceived,
      materialsUsed: rdo.materialsUsed,
      visits: rdo.visits,
      comments: rdo.comments,
    },
    labor: rdo.labor.map((l) => ({
      supplierId: l.supplierId,
      companyName: l.companyName,
      role: l.role,
      quantity: l.quantity,
    })),
    equipment: rdo.equipment.map((e) => ({
      assetId: e.assetId,
      name: e.name,
      quantity: e.quantity,
      hours: e.hours == null ? null : Number(e.hours),
    })),
    // Spec §2: the code and the name of the day, so the history still reads after a rename or a move.
    progress: labelProgress(rdo.progress, labels),
    photoIds: rdo.photos.map((p) => p.id),
  };
}

/**
 * Notices (spec §5): a submission tells every OWNER/ADMIN of the company; a return or a reopening tells the author,
 * with the reason. Never the person who acted, and the author only while still a member. A failure here never
 * undoes the move (it is already recorded).
 */
async function notifyMove(
  organizationId: string,
  m: RdoMove,
  actor: { id: string; name: string },
  rdo: RdoWithLines,
  note: string,
) {
  try {
    let users: string[] = [];
    if (m === "submit") {
      const admins = await prisma.membership.findMany({
        where: { organizationId, role: { in: ["OWNER", "ADMIN"] } },
        select: { userId: true },
      });
      users = admins.map((a) => a.userId);
    } else if ((m === "return" || m === "reopen") && rdo.createdById) {
      const author = await prisma.membership.findFirst({
        where: { organizationId, userId: rdo.createdById },
        select: { userId: true },
      });
      users = author ? [author.userId] : [];
    }
    users = users.filter((u) => u !== actor.id);
    if (users.length === 0) return;
    const type = m === "submit" ? "RDO_SUBMITTED" : m === "return" ? "RDO_RETURNED" : "RDO_REOPENED";
    await tenantDb(organizationId).notification.createMany({
      data: users.map((userId) => ({
        organizationId,
        userId,
        type,
        data: { actor: actor.name, title: `${rdo.obra.code} · RDO nº ${rdo.number}`, ...(note ? { name: note } : {}) },
        link: `/app/obras/${rdo.obraId}/rdo/${rdo.id}`,
      })),
    });
  } catch (error) {
    console.error("[rdo] notify failed", error);
  }
}

/** Every status change goes through transition() (spec §5). `submit` carries the version the user saw. */
async function move(id: string, m: RdoMove, opts: { version?: number; note?: string } = {}): Promise<RdoResult> {
  const ctx = await screenContext();
  if (!ctx) return fail("unauthorized");
  const rule = RDO_MOVES[m];
  if (rule.admin && !hasRole(ctx.role, "ADMIN")) return fail("forbidden");
  const note = (opts.note ?? "").trim();
  if (rule.note && (note.length < 3 || note.length > 1000)) return fail("invalid");
  if (m === "submit" && !Number.isInteger(opts.version)) return fail("invalid");
  const org = ctx.organizationId;
  const db = tenantDb(org);

  try {
    const rdo = await db.rdo.findFirst({
      where: { id },
      include: {
        labor: { where: { organizationId: org } },
        equipment: { where: { organizationId: org } },
        progress: { where: { organizationId: org }, select: { activityId: true, percent: true } },
        obra: { select: { code: true } },
        photos: {
          where: { organizationId: org, kind: "PHOTO", deletedAt: null },
          orderBy: { createdAt: "asc" },
          select: { id: true },
        },
      },
    });
    if (!rdo) return fail("not_found");
    if (rdo.status !== rule.from) return fail("conflict");

    const now = new Date();
    const data: Prisma.RdoUpdateManyMutationInput =
      m === "submit"
        ? rdo.submittedAt
          ? {}
          : { submittedAt: now }
        : m === "approve"
          ? { approvedAt: now, approvedById: ctx.userId }
          : m === "reopen"
            ? { approvedAt: null, approvedById: null }
            : {};

    const labels = m === "approve" && rdo.progress.length > 0 ? await scheduleLabels(db, org, rdo.obraId) : null;
    const done = await db.$transaction((tx) =>
      transition(tx, {
        organizationId: org,
        entity: "Rdo",
        id,
        from: rule.from,
        to: rule.to,
        userId: ctx.userId,
        note: rule.note ? note : null,
        snapshot: m === "approve" ? approvedSnapshot(rdo, labels) : undefined,
        // submit: the version the user saw; the others: exactly the version read above (the snapshot is built from
        // it), so a return + edit + resubmit in between makes this a conflict instead of approving other content.
        version: m === "submit" ? opts.version : rdo.version,
        data,
      }),
    );
    if (!done) return fail("conflict");

    await notifyMove(org, m, { id: ctx.userId, name: ctx.user.name }, rdo, rule.note ? note : "");
    revalidateRdo(rdo.obraId, id);
    return { ok: true, id, version: rdo.version + 1 };
  } catch (error) {
    console.error(`[rdo] ${m} failed`, error);
    return fail("unknown");
  }
}

export async function submitRdo(id: string, version: number): Promise<RdoResult> {
  return move(id, "submit", { version });
}

export async function approveRdo(id: string): Promise<RdoResult> {
  return move(id, "approve");
}

export async function returnRdo(id: string, note: string): Promise<RdoResult> {
  return move(id, "return", { note });
}

export async function reopenRdo(id: string, note: string): Promise<RdoResult> {
  return move(id, "reopen", { note });
}

/**
 * Remove a photo of a DRAFT RDO (spec §5), by anyone with the screen (like editing the RDO). The row always stays,
 * with deletedAt (the month's limit still counts it, and the file route answers 404); the file leaves storage unless
 * an approval snapshot lists this photo (a photo added after the last approval and removed before the next one is in
 * no snapshot, so its file goes). Under the RDO's row lock: a submission in between makes this `locked`.
 */
export async function removeRdoPhoto(photoId: string): Promise<{ ok: true } | { ok: false; error: Err }> {
  const ctx = await screenContext();
  if (!ctx) return fail("unauthorized");
  const db = tenantDb(ctx.organizationId);
  try {
    const photo = await db.obraFile.findFirst({
      where: { id: photoId, kind: "PHOTO", deletedAt: null, rdoId: { not: null } },
      select: { rdoId: true, obraId: true, url: true },
    });
    if (!photo?.rdoId) return fail("not_found");
    const rdoId = photo.rdoId;
    const out = await db.$transaction(async (tx) => {
      const lock = await tx.rdo.updateMany({ where: { id: rdoId, status: "DRAFT" }, data: { updatedAt: new Date() } });
      if (lock.count === 0) return "locked" as const;
      const inSnapshot =
        (await tx.statusTransition.count({
          where: {
            entity: "Rdo",
            entityId: rdoId,
            to: "APPROVED",
            snapshot: { path: ["photoIds"], array_contains: [photoId] },
          },
        })) > 0;
      const gone = await tx.obraFile.updateMany({
        where: { id: photoId, deletedAt: null },
        data: { deletedAt: new Date() },
      });
      if (gone.count === 0) return "not_found" as const;
      return inSnapshot ? ("keep" as const) : ("drop" as const);
    });
    if (out === "locked" || out === "not_found") return fail(out);
    if (out === "drop") await deleteMedia(photo.url).catch(() => {});
    revalidateRdo(photo.obraId, rdoId);
    return { ok: true };
  } catch (error) {
    console.error("[rdo] remove photo failed", error);
    return fail("unknown");
  }
}

/**
 * Delete an RDO that was NEVER submitted (spec §5), by its author or ADMIN+; the lines go in cascade. Once
 * submitted, the way is returning or reopening. `submittedAt: null` is also in the delete, so a submission that
 * lands in between is never deleted. Its photos stay as removed rows (deletedAt, detached) and their files leave
 * storage.
 */
export async function deleteRdo(id: string): Promise<{ ok: true; obraId: string } | { ok: false; error: Err }> {
  const ctx = await screenContext();
  if (!ctx) return fail("unauthorized");
  const db = tenantDb(ctx.organizationId);
  try {
    const rdo = await db.rdo.findFirst({
      where: { id },
      select: { obraId: true, submittedAt: true, createdById: true },
    });
    if (!rdo) return fail("not_found");
    if (rdo.submittedAt) return fail("locked");
    if (rdo.createdById !== ctx.userId && !hasRole(ctx.role, "ADMIN")) return fail("forbidden");
    const now = new Date();
    // Under the RDO's row lock: an upload waiting on it finds no RDO and removes its own file.
    const files = await db.$transaction(async (tx) => {
      const lock = await tx.rdo.updateMany({ where: { id, submittedAt: null }, data: { updatedAt: now } });
      if (lock.count === 0) return null;
      const photos = await tx.obraFile.findMany({ where: { rdoId: id, deletedAt: null }, select: { url: true } });
      // The rows stay (the month's limit counts them), detached: obra_files.rdoId → rdos is RESTRICT.
      await tx.obraFile.updateMany({ where: { rdoId: id, deletedAt: null }, data: { deletedAt: now } });
      await tx.obraFile.updateMany({ where: { rdoId: id }, data: { rdoId: null } });
      await tx.rdo.deleteMany({ where: { id, submittedAt: null } });
      return photos;
    });
    if (!files) return fail("locked");
    // Never submitted = never approved: no snapshot points to these files.
    for (const f of files) await deleteMedia(f.url).catch(() => {});
    revalidateRdo(rdo.obraId);
    return { ok: true, obraId: rdo.obraId };
  } catch (error) {
    console.error("[rdo] delete failed", error);
    return fail("unknown");
  }
}
