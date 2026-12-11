import { randomUUID } from "crypto";
import { getOrgContext, hasRole } from "@/lib/tenant";
import { canUseScreen } from "@/lib/access";
import { declaredTooLarge } from "@/lib/http/upload-size";
import { deleteMedia, putPrivate } from "@/lib/storage/blob";
import { SINAPI_MAX_BYTES, XLSX_MIME } from "@/lib/sinapi/layout";
import { acceptedSinapiType, markedRegimes, markedUfs } from "@/lib/sinapi/upload";
import { streamOrderParts } from "@/lib/sinapi/zip-order";
import { createImport, expireAbandonedImports, hasActiveImport } from "@/lib/sinapi/import";
import { saveLastChoice } from "@/lib/sinapi/tables";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export type SinapiUploadError = "forbidden" | "in_progress" | "size" | "invalid" | "type" | "not_xlsx" | "unknown";

const fail = (error: SinapiUploadError, status: number) => Response.json({ ok: false, error }, { status });

/**
 * The upload of the Caixa's monthly SINAPI file (spec 2026-12-08 §2; guide 05, "Rota chamada pelo usuário logado").
 * Only creates the import: the reading happens in slices, one per call of the `runSinapiSlice` action. In order:
 * session (401); the `sinapi` screen with its module, then OWNER/ADMIN (403); the abandoned imports expire and one
 * still running refuses (409, plan D3) before the body is read; the declared size, then the real one (30 MB); the
 * marked states and regimes; the declared type; "PK" and the zip's rules (plan D1); then `putPrivate` and the import
 * row, under the company's upload lock. If the row is not created, the stored file is removed.
 */
export async function POST(req: Request) {
  const ctx = await getOrgContext();
  if (!ctx) return new Response("Unauthorized", { status: 401 });
  if (!canUseScreen(ctx, "sinapi") || !hasRole(ctx.role, "ADMIN")) return fail("forbidden", 403);

  await expireAbandonedImports(ctx.organizationId);
  if (await hasActiveImport(ctx.organizationId)) return fail("in_progress", 409);

  // Refused by the declared size before the body is read into memory (src/lib/http/upload-size.ts).
  if (declaredTooLarge(req, SINAPI_MAX_BYTES)) return fail("size", 400);
  let form: FormData | null = null;
  try {
    form = await req.formData();
  } catch {
    /* malformed body: answered as invalid below */
  }
  const file = form?.get("file");
  if (!form || !(file instanceof File)) return fail("invalid", 400);
  if (file.size > SINAPI_MAX_BYTES) return fail("size", 400);
  const ufs = markedUfs(form.getAll("uf"));
  const regimes = markedRegimes(form.getAll("regime"));
  if (!ufs || !regimes) return fail("invalid", 400);
  if (!acceptedSinapiType(file)) return fail("type", 400);

  const bytes = Buffer.from(await file.arrayBuffer());
  if (!streamOrderParts(bytes)) return fail("not_xlsx", 400);

  let fileRef: string | null = null;
  try {
    fileRef = (await putPrivate(`sinapi/${ctx.organizationId}/${randomUUID()}.xlsx`, bytes, XLSX_MIME)).ref;
    const created = await createImport(ctx.organizationId, { ufs, regimes, fileRef, createdById: ctx.userId });
    if (created === "in_progress") {
      await deleteMedia(fileRef);
      return fail("in_progress", 409);
    }
    // Only a convenience for the next upload: it never fails the upload.
    await saveLastChoice(ctx.organizationId, ufs, regimes).catch((e: unknown) => {
      console.error("[sinapi] last choice not saved", e);
    });
    return Response.json({ ok: true, importId: created.id });
  } catch (error) {
    // The row failed after the file was stored: remove the file so it is not left orphaned in storage.
    if (fileRef) await deleteMedia(fileRef);
    console.error("[sinapi] upload failed", error);
    return fail("unknown", 500);
  }
}
