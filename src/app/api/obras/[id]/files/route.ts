import { randomUUID } from "crypto";
import { revalidatePath } from "next/cache";
import { getOrgContext } from "@/lib/tenant";
import { tenantDb } from "@/lib/tenant-db";
import { deleteMedia, putPrivate } from "@/lib/storage/blob";
import { canUseScreen } from "@/lib/access";
import { declaredTooLarge } from "@/lib/http/upload-size";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_SIZE = 10 * 1024 * 1024; // 10 MB (spec §6)
const MAX_COUNT = 500; // documents per obra

/** Documents of an obra: PDF, Office, text and raster images (the same set as the HR documents). */
const ALLOWED = new Set([
  "application/pdf",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "text/plain",
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
]);

/**
 * Upload a document to an obra. Same gate as the Obras pages (the "obras" screen, module included); the obra must
 * be of the caller's company (tenantDb). Bytes go to PRIVATE storage; the row keeps the `private:` reference and the
 * file is served only by /api/obras/[id]/files/[fileId]. Photos (kind PHOTO, with the byte check) come in PR 2.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getOrgContext();
  if (!ctx) return new Response("Unauthorized", { status: 401 });
  if (!canUseScreen(ctx, "obras")) return Response.json({ ok: false, error: "forbidden" }, { status: 403 });

  const { id } = await params;
  const db = tenantDb(ctx.organizationId);
  const obra = await db.obra.findFirst({ where: { id }, select: { id: true } });
  if (!obra) return Response.json({ ok: false, error: "not_found" }, { status: 404 });

  const count = await db.obraFile.count({ where: { obraId: id, kind: "DOCUMENT" } });
  if (count >= MAX_COUNT) return Response.json({ ok: false, error: "count" }, { status: 400 });

  // Refused by the declared size before the body is read into memory (src/lib/http/upload-size.ts).
  if (declaredTooLarge(req, MAX_SIZE)) return Response.json({ ok: false, error: "size" }, { status: 400 });
  let file: File | null = null;
  try {
    const f = (await req.formData()).get("file");
    if (f instanceof File) file = f;
  } catch {
    /* malformed body: answered as invalid below */
  }
  if (!file) return Response.json({ ok: false, error: "invalid" }, { status: 400 });
  if (file.size > MAX_SIZE) return Response.json({ ok: false, error: "size" }, { status: 400 });

  const mime = file.type || "application/octet-stream";
  if (!ALLOWED.has(mime)) return Response.json({ ok: false, error: "type" }, { status: 400 });

  const buffer = Buffer.from(await file.arrayBuffer());
  const safeName = (file.name || "documento").replace(/[^\w.\-]+/g, "_").slice(0, 120) || "documento";
  const key = `obras/${id}/${randomUUID()}-${safeName}`;

  let storedRef: string | null = null;
  try {
    const stored = await putPrivate(key, buffer, mime);
    storedRef = stored.ref;
    const document = await db.obraFile.create({
      data: {
        organizationId: ctx.organizationId,
        obraId: id,
        kind: "DOCUMENT",
        name: (file.name || safeName).slice(0, 200),
        mime,
        size: stored.size,
        url: stored.ref,
        uploadedById: ctx.userId,
      },
      select: { id: true, name: true, mime: true, size: true, createdAt: true },
    });
    revalidatePath(`/app/obras/${id}`);
    return Response.json({ ok: true, document });
  } catch (error) {
    // The row failed after the file was stored: remove the file so it is not left orphaned in storage.
    if (storedRef) await deleteMedia(storedRef).catch(() => {});
    console.error("[obras] upload failed", error);
    return Response.json({ ok: false, error: "unknown" }, { status: 500 });
  }
}
