import { revalidatePath } from "next/cache";
import { getOrgContext } from "@/lib/tenant";
import { tenantDb } from "@/lib/tenant-db";
import { deleteMedia, putPrivate } from "@/lib/storage/blob";
import { canUseScreen } from "@/lib/access";
import { LIMITS } from "@/config/limits";
import { RDO_PHOTOS_MAX } from "@/lib/obras/photo-rules";
import { monthPhotoWhere, photoKey, readPhotoUpload } from "@/lib/obras/photo-upload";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const json = (body: object, status = 200) => Response.json(body, { status });

/**
 * Upload one photo to a DRAFT RDO (spec §5). Same gate as the Obras pages; the RDO must be of this obra and of the
 * caller's company. The type comes from the first bytes (JPEG, PNG or WebP) and must match the declared one. The row
 * is written under the RDO's row lock (an updateMany that only matches a DRAFT, without touching `version`): a
 * submission in between makes this `locked`, and two uploads to the same RDO count the 20 one after the other. The
 * month's limit counts every photo sent in the Brasília month, removed ones included (they stay with deletedAt).
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string; rdoId: string }> }) {
  const ctx = await getOrgContext();
  if (!ctx) return new Response("Unauthorized", { status: 401 });
  if (!canUseScreen(ctx, "obras")) return json({ ok: false, error: "forbidden" }, 403);

  const { id, rdoId } = await params;
  const db = tenantDb(ctx.organizationId);
  const rdo = await db.rdo.findFirst({ where: { id: rdoId, obraId: id }, select: { status: true } });
  if (!rdo) return json({ ok: false, error: "not_found" }, 404);
  if (rdo.status !== "DRAFT") return json({ ok: false, error: "locked" }, 409);

  // Size (declared and real), the type by the first bytes and the device date (src/lib/obras/photo-upload.ts).
  const read = await readPhotoUpload(req);
  if (!read.ok) return json({ ok: false, error: read.error }, 400);
  const { buffer, mime, name, takenAt } = read.photo;

  const activeWhere = { rdoId, kind: "PHOTO" as const, deletedAt: null };
  const monthWhere = monthPhotoWhere();
  // Cheap checks before storing anything; the transaction checks again under the lock.
  if ((await db.obraFile.count({ where: activeWhere })) >= RDO_PHOTOS_MAX) return json({ ok: false, error: "count" }, 400);
  if ((await db.obraFile.count({ where: monthWhere })) >= LIMITS.obraPhotosPerMonth) {
    return json({ ok: false, error: "quota" }, 400);
  }

  const key = photoKey(id, `rdo/${rdoId}`, mime);
  let storedRef: string | null = null;
  try {
    const stored = await putPrivate(key, buffer, mime);
    storedRef = stored.ref;
    const out = await db.$transaction(async (tx) => {
      const lock = await tx.rdo.updateMany({
        where: { id: rdoId, obraId: id, status: "DRAFT" },
        data: { updatedAt: new Date() },
      });
      if (lock.count === 0) return "locked" as const;
      if ((await tx.obraFile.count({ where: activeWhere })) >= RDO_PHOTOS_MAX) return "count" as const;
      if ((await tx.obraFile.count({ where: monthWhere })) >= LIMITS.obraPhotosPerMonth) return "quota" as const;
      return tx.obraFile.create({
        data: {
          organizationId: ctx.organizationId,
          obraId: id,
          rdoId,
          kind: "PHOTO",
          name,
          mime,
          size: stored.size,
          url: stored.ref,
          takenAt,
          uploadedById: ctx.userId,
        },
        select: { id: true, name: true, takenAt: true },
      });
    });
    if (typeof out === "string") {
      await deleteMedia(stored.ref).catch(() => {});
      return json({ ok: false, error: out }, out === "locked" ? 409 : 400);
    }
    revalidatePath(`/app/obras/${id}/rdo/${rdoId}`);
    return json({ ok: true, photo: { id: out.id, name: out.name, takenAt: out.takenAt?.toISOString() ?? null } });
  } catch (error) {
    // The row failed after the file was stored: remove the file so it is not left orphaned in storage.
    if (storedRef) await deleteMedia(storedRef).catch(() => {});
    console.error("[obras] photo upload failed", error);
    return json({ ok: false, error: "unknown" }, 500);
  }
}
