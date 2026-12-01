import { getOrgContext } from "@/lib/tenant";
import { tenantDb } from "@/lib/tenant-db";
import { canUseScreen } from "@/lib/access";
import { privateFileResponse } from "@/lib/storage/serve";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Open or download a proposal attachment. The Proposals screen links here, never to the file. Session,
 * then the "proposals" screen BEFORE looking the row up (a caller without the screen learns nothing about the id),
 * then the row of the caller's company (tenantDb). PDF and images open in the tab; the rest downloads.
 */
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string; attachmentId: string }> },
) {
  const ctx = await getOrgContext();
  if (!ctx) return new Response("Unauthorized", { status: 401 });
  if (!canUseScreen(ctx, "proposals")) return new Response("Forbidden", { status: 403 });

  const { id, attachmentId } = await params;
  const att = await tenantDb(ctx.organizationId).proposalAttachment.findFirst({
    where: { id: attachmentId, proposalId: id },
    select: { url: true, name: true, mime: true },
  });
  if (!att) return new Response("Not found", { status: 404 });
  return privateFileResponse(att.url, { name: att.name, mime: att.mime, inline: true });
}
