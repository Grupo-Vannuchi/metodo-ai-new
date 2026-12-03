"use server";

import { revalidatePath } from "next/cache";
import { getOrgContext, hasRole } from "@/lib/tenant";
import { canUseScreen } from "@/lib/access";
import { tenantDb } from "@/lib/tenant-db";
import { deleteMedia } from "@/lib/storage/blob";
import { occurrenceSchema, type OccurrenceInput } from "@/lib/validations/occurrence";
import { dayToDate, isFutureDay } from "@/lib/obras/dates";

type Err = "unauthorized" | "forbidden" | "invalid" | "not_found" | "closed" | "conflict" | "unknown";
export type OccurrenceResult = { ok: true; id: string } | { ok: false; error: Err };

const fail = (error: Err) => ({ ok: false as const, error });

/** Every occurrence action needs the "obras" screen (module included); deleting also the author or ADMIN+. */
async function screenContext() {
  const ctx = await getOrgContext();
  return ctx && canUseScreen(ctx, "obras") ? ctx : null;
}

function revalidateOccurrence(obraId: string, id?: string) {
  revalidatePath(`/app/obras/${obraId}`);
  if (id) revalidatePath(`/app/obras/${obraId}/occurrences/${id}`);
}

/** The validated row data, or null (invalid fields or a future day in Brasília). */
function parse(input: OccurrenceInput) {
  const v = occurrenceSchema.safeParse(input);
  if (!v.success || isFutureDay(v.data.date)) return null;
  const d = v.data;
  return {
    date: dayToDate(d.date),
    kind: d.kind,
    description: d.description,
    impactsSchedule: d.impactsSchedule,
    impactDays: d.impactDays,
    impactsCost: d.impactsCost,
    impactValue: d.impactValue,
  };
}

/** A new occurrence, only in an open obra (spec §6; DONE/ARCHIVED → `closed`, as for a new RDO). */
export async function createOccurrence(obraId: string, input: OccurrenceInput): Promise<OccurrenceResult> {
  const ctx = await screenContext();
  if (!ctx) return fail("unauthorized");
  const data = parse(input);
  if (!data) return fail("invalid");
  const db = tenantDb(ctx.organizationId);
  try {
    const obra = await db.obra.findFirst({ where: { id: obraId }, select: { status: true } });
    if (!obra) return fail("not_found");
    if (obra.status === "DONE" || obra.status === "ARCHIVED") return fail("closed");
    const row = await db.obraOccurrence.create({
      data: { organizationId: ctx.organizationId, obraId, ...data, createdById: ctx.userId },
      select: { id: true },
    });
    revalidateOccurrence(obraId);
    return { ok: true, id: row.id };
  } catch (error) {
    console.error("[obras] create occurrence failed", error);
    return fail("unknown");
  }
}

/** Edit an occurrence, by anyone with the screen (the last save wins: a short record, one person at a time). */
export async function updateOccurrence(id: string, input: OccurrenceInput): Promise<OccurrenceResult> {
  const ctx = await screenContext();
  if (!ctx) return fail("unauthorized");
  const data = parse(input);
  if (!data) return fail("invalid");
  const db = tenantDb(ctx.organizationId);
  try {
    const occ = await db.obraOccurrence.findFirst({ where: { id }, select: { obraId: true } });
    if (!occ) return fail("not_found");
    const res = await db.obraOccurrence.updateMany({ where: { id }, data });
    if (res.count === 0) return fail("not_found");
    revalidateOccurrence(occ.obraId, id);
    return { ok: true, id };
  } catch (error) {
    console.error("[obras] update occurrence failed", error);
    return fail("unknown");
  }
}

/** Resolve or reopen: a conditional updateMany, so doing it twice is `conflict`, never a second write. */
async function setResolved(id: string, resolved: boolean): Promise<OccurrenceResult> {
  const ctx = await screenContext();
  if (!ctx) return fail("unauthorized");
  const db = tenantDb(ctx.organizationId);
  try {
    const occ = await db.obraOccurrence.findFirst({ where: { id }, select: { obraId: true } });
    if (!occ) return fail("not_found");
    const res = await db.obraOccurrence.updateMany({
      where: { id, resolvedAt: resolved ? null : { not: null } },
      data: resolved ? { resolvedAt: new Date(), resolvedById: ctx.userId } : { resolvedAt: null, resolvedById: null },
    });
    if (res.count === 0) return fail("conflict");
    revalidateOccurrence(occ.obraId, id);
    return { ok: true, id };
  } catch (error) {
    console.error("[obras] resolve occurrence failed", error);
    return fail("unknown");
  }
}

export async function resolveOccurrence(id: string): Promise<OccurrenceResult> {
  return setResolved(id, true);
}

export async function reopenOccurrence(id: string): Promise<OccurrenceResult> {
  return setResolved(id, false);
}

/**
 * Delete an occurrence, by its author or ADMIN+. Under the occurrence's row lock (an upload waiting on it finds no
 * occurrence and removes its own file): its photos stay as removed rows (deletedAt, detached: the key is RESTRICT;
 * the month's limit still counts them) and their files leave storage (no snapshot points to them).
 */
export async function deleteOccurrence(id: string): Promise<{ ok: true; obraId: string } | { ok: false; error: Err }> {
  const ctx = await screenContext();
  if (!ctx) return fail("unauthorized");
  const db = tenantDb(ctx.organizationId);
  try {
    const occ = await db.obraOccurrence.findFirst({ where: { id }, select: { obraId: true, createdById: true } });
    if (!occ) return fail("not_found");
    if (occ.createdById !== ctx.userId && !hasRole(ctx.role, "ADMIN")) return fail("forbidden");
    const now = new Date();
    const files = await db.$transaction(async (tx) => {
      const lock = await tx.obraOccurrence.updateMany({ where: { id }, data: { updatedAt: now } });
      if (lock.count === 0) return null;
      const photos = await tx.obraFile.findMany({ where: { occurrenceId: id, deletedAt: null }, select: { url: true } });
      await tx.obraFile.updateMany({ where: { occurrenceId: id, deletedAt: null }, data: { deletedAt: now } });
      await tx.obraFile.updateMany({ where: { occurrenceId: id }, data: { occurrenceId: null } });
      await tx.obraOccurrence.deleteMany({ where: { id } });
      return photos;
    });
    if (!files) return fail("not_found");
    for (const f of files) await deleteMedia(f.url).catch(() => {});
    revalidateOccurrence(occ.obraId);
    return { ok: true, obraId: occ.obraId };
  } catch (error) {
    console.error("[obras] delete occurrence failed", error);
    return fail("unknown");
  }
}

/** Remove a photo of an occurrence, by anyone with the screen: the row stays with deletedAt, the file goes. */
export async function removeOccurrencePhoto(photoId: string): Promise<{ ok: true } | { ok: false; error: Err }> {
  const ctx = await screenContext();
  if (!ctx) return fail("unauthorized");
  const db = tenantDb(ctx.organizationId);
  try {
    const photo = await db.obraFile.findFirst({
      where: { id: photoId, kind: "PHOTO", deletedAt: null, occurrenceId: { not: null } },
      select: { url: true, obraId: true, occurrenceId: true },
    });
    if (!photo?.occurrenceId) return fail("not_found");
    const gone = await db.obraFile.updateMany({
      where: { id: photoId, deletedAt: null },
      data: { deletedAt: new Date() },
    });
    if (gone.count === 0) return fail("not_found");
    await deleteMedia(photo.url).catch(() => {});
    revalidateOccurrence(photo.obraId, photo.occurrenceId);
    return { ok: true };
  } catch (error) {
    console.error("[obras] remove occurrence photo failed", error);
    return fail("unknown");
  }
}
