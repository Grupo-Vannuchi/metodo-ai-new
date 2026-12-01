import { getOrgContext } from "@/lib/tenant";
import { tenantDb } from "@/lib/tenant-db";
import { canUseScreen } from "@/lib/access";
import { privateFileResponse } from "@/lib/storage/serve";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Download of an employee document. The HR screen links here, never to the file itself. Same gate as the
 * HR pages (session, the "hr" screen and the HR module), and the document must be of the caller's company
 * (tenantDb). The file is sent from private storage, so no link to it reaches the browser. Every HR
 * document is private (`private:` reference): production had none left on the public bucket on 01/12/2026,
 * so a row with anything else is 404, never a redirect. Always a download.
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
  return privateFileResponse(doc.url, { name: doc.name, mime: doc.mime, inline: false });
}
