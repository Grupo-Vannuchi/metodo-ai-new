import { getOrgContext } from "@/lib/tenant";
import { canUseScreen } from "@/lib/access";
import { getObra } from "@/lib/queries/obras";
import { getRdoView, listRdoPhotos } from "@/lib/queries/rdos";
import { renderRdoDocument } from "@/lib/obras/rdo-document";
import { documentHtmlHeaders } from "@/lib/print-document";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The RDO as a print page (spec §3). `?format=pdf` opens the print dialog (Save as PDF); without it, the page only.
 * Same gate as the RDO page, checked before any read; another company's RDO is 404. No contract value in it.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string; rdoId: string }> }) {
  const ctx = await getOrgContext();
  if (!ctx) return new Response("Unauthorized", { status: 401 });
  if (!canUseScreen(ctx, "obras")) return new Response("Forbidden", { status: 403 });

  const { id, rdoId } = await params;
  const rdo = await getRdoView(ctx.organizationId, id, rdoId);
  if (!rdo) return new Response("Not found", { status: 404 });
  const [obra, photos] = await Promise.all([
    getObra(ctx.organizationId, id),
    listRdoPhotos(ctx.organizationId, id, rdoId),
  ]);
  if (!obra) return new Response("Not found", { status: 404 });

  const autoPrint = new URL(req.url).searchParams.get("format") === "pdf";
  const html = renderRdoDocument({ orgName: ctx.organization.name, obra, rdo, photos }, { autoPrint });
  return new Response(html, { headers: documentHtmlHeaders() });
}
