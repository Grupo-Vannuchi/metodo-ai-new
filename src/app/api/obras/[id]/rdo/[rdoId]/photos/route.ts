import { randomUUID } from "crypto";
import { revalidatePath } from "next/cache";
import { getOrgContext } from "@/lib/tenant";
import { tenantDb } from "@/lib/tenant-db";
import { deleteMedia, putPrivate } from "@/lib/storage/blob";
import { canUseScreen } from "@/lib/access";
import { declaredTooLarge } from "@/lib/http/upload-size";
import { LIMITS } from "@/config/limits";
import { brasiliaMonthStart } from "@/lib/obras/dates";
import {
  PHOTO_EXT,
  PHOTO_MAX_BYTES,
  RDO_PHOTOS_MAX,
  photoMimeFromBytes,
  takenAtFrom,
} from "@/lib/obras/photo-rules";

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

  // Refused by the declared size before the body is read into memory (src/lib/http/upload-size.ts).
  if (declaredTooLarge(req, PHOTO_MAX_BYTES)) return json({ ok: false, error: "size" }, 400);
  let file: File | null = null;
  let rawTakenAt: unknown = null;
  try {
    const form = await req.formData();
    const f = form.get("file");
    if (f instanceof File) file = f;
    rawTakenAt = form.get("takenAt");
  } catch {
    /* malformed body: answered as invalid below */
  }
  if (!file) return json({ ok: false, error: "invalid" }, 400);
  if (file.size > PHOTO_MAX_BYTES) return json({ ok: false, error: "size" }, 400);

  const buffer = Buffer.from(await file.arrayBuffer());
  const mime = photoMimeFromBytes(buffer);
  const declared = (file.type || "").split(";")[0].trim().toLowerCase();
  if (!mime || mime !== declared) return json({ ok: false, error: "type" }, 400);

  const monthStart = brasiliaMonthStart();
  const activeWhere = { rdoId, kind: "PHOTO" as const, deletedAt: null };
  const monthWhere = { kind: "PHOTO" as const, createdAt: { gte: monthStart } };
  // Cheap checks before storing anything; the transaction checks again under the lock.
  if ((await db.obraFile.count({ where: activeWhere })) >= RDO_PHOTOS_MAX) return json({ ok: false, error: "count" }, 400);
  if ((await db.obraFile.count({ where: monthWhere })) >= LIMITS.obraPhotosPerMonth) {
    return json({ ok: false, error: "quota" }, 400);
  }

  const key = `obras/${id}/rdo/${rdoId}/${randomUUID()}.${PHOTO_EXT[mime]}`;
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
          name: (file.name || "foto.jpg").slice(0, 200),
          mime,
          size: stored.size,
          url: stored.ref,
          takenAt: takenAtFrom(rawTakenAt),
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
