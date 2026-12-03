import { getOrgContext } from "@/lib/tenant";
import { tenantDb } from "@/lib/tenant-db";
import { canUseScreen } from "@/lib/access";
import { privateFileResponse } from "@/lib/storage/serve";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * A file of an obra: a document or an RDO photo (occurrence photos come with PR 3). Same gate as the Obras pages;
 * the file must be of this obra and of the caller's company (tenantDb). A row with `deletedAt` is always 404 (spec
 * §3: the approved snapshot only keeps it as proof). PDF and images open inline (privateFileHeaders sandboxes the
 * rest).
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string; fileId: string }> }) {
  const ctx = await getOrgContext();
  if (!ctx) return new Response("Unauthorized", { status: 401 });
  if (!canUseScreen(ctx, "obras")) return new Response("Forbidden", { status: 403 });

  const { id, fileId } = await params;
  const file = await tenantDb(ctx.organizationId).obraFile.findFirst({
    where: { id: fileId, obraId: id, deletedAt: null },
    select: { url: true, name: true, mime: true },
  });
  if (!file) return new Response("Not found", { status: 404 });
  const inline = file.mime === "application/pdf" || file.mime.startsWith("image/");
  return privateFileResponse(file.url, { name: file.name, mime: file.mime, inline });
}
