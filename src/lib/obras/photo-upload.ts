import "server-only";
import { randomUUID } from "crypto";
import { declaredTooLarge } from "@/lib/http/upload-size";
import { brasiliaMonthStart } from "@/lib/obras/dates";
import { PHOTO_EXT, PHOTO_MAX_BYTES, photoMimeFromBytes, takenAtFrom, type PhotoMime } from "@/lib/obras/photo-rules";

export type PhotoUpload = { buffer: Buffer; mime: PhotoMime; name: string; takenAt: Date | null };

/**
 * Reads and checks one photo upload (spec §5), the same for RDO and occurrence photos: the declared size before the
 * body is read, the real size, and the type by the first bytes, which must match the declared one.
 */
export async function readPhotoUpload(
  req: Request,
): Promise<{ ok: true; photo: PhotoUpload } | { ok: false; error: "size" | "invalid" | "type" }> {
  if (declaredTooLarge(req, PHOTO_MAX_BYTES)) return { ok: false, error: "size" };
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
  if (!file) return { ok: false, error: "invalid" };
  if (file.size > PHOTO_MAX_BYTES) return { ok: false, error: "size" };
  const buffer = Buffer.from(await file.arrayBuffer());
  const mime = photoMimeFromBytes(buffer);
  const declared = (file.type || "").split(";")[0].trim().toLowerCase();
  if (!mime || mime !== declared) return { ok: false, error: "type" };
  return {
    ok: true,
    photo: { buffer, mime, name: (file.name || "foto.jpg").slice(0, 200), takenAt: takenAtFrom(rawTakenAt) },
  };
}

/** The storage key of a photo: obras/<obra>/<folder>/<uuid>.<ext>. */
export function photoKey(obraId: string, folder: string, mime: PhotoMime): string {
  return `obras/${obraId}/${folder}/${randomUUID()}.${PHOTO_EXT[mime]}`;
}

/** Every photo the company sent in this Brasília month, removed ones included (the obraPhotosPerMonth count). */
export function monthPhotoWhere() {
  return { kind: "PHOTO" as const, createdAt: { gte: brasiliaMonthStart() } };
}
