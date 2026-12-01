import { getOrgContext } from "@/lib/tenant";
import { tenantDb } from "@/lib/tenant-db";
import { canUseScreen } from "@/lib/access";
import { readPrivate } from "@/lib/storage/blob";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** `attachment` with the original name: an ASCII fallback plus the UTF-8 form (RFC 6266 / 5987). */
function contentDisposition(name: string): string {
  const ascii = name.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_") || "documento";
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

/**
 * Download of an employee document. The HR screen links here, never to the file itself. Same gate as the
 * HR pages (session, the "hr" screen and the HR module), and the document must be of the caller's company
 * (tenantDb). The file is sent from private storage, so no link to it reaches the browser. Every HR
 * document is private (`private:` reference): production had none left on the public bucket on 01/12/2026,
 * so a row with anything else is 404, never a redirect.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getOrgContext();
  if (!ctx) return new Response("Unauthorized", { status: 401 });
  if (!canUseScreen(ctx, "hr")) {
    return new Response("Forbidden", { status: 403 });
  }

  const { id } = await params;
  const doc = await tenantDb(ctx.organizationId).employeeDocument.findFirst({
    where: { id },
    select: { url: true, name: true, mime: true },
  });
  if (!doc) return new Response("Not found", { status: 404 });

  // readPrivate answers null for anything that isn't a `private:` reference.
  const file = await readPrivate(doc.url);
  if (!file) return new Response("Not found", { status: 404 });
  return new Response(file.body, {
    headers: {
      "Content-Type": doc.mime || "application/octet-stream",
      "Content-Disposition": contentDisposition(doc.name),
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
    },
  });
}
