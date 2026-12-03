import { getOrgContext } from "@/lib/tenant";
import { canUseScreen } from "@/lib/access";
import { getObra } from "@/lib/queries/obras";
import { getRdoPeriod } from "@/lib/queries/rdos";
import { parseRdoPeriod, RDO_PERIOD_MAX_DAYS, RDO_PERIOD_PHOTOS } from "@/lib/obras/rdo-period";
import { renderRdoPeriodDocument } from "@/lib/obras/rdo-document";
import { documentHtmlHeaders } from "@/lib/print-document";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The RDOs of a period as one print page (spec §3, "a medição do mês"): `?from=&to=` (Brasília days, up to 31),
 * `fotos=1` for the first photos of each RDO, `format=pdf` to open the print dialog. Same gate as the one-RDO PDF,
 * checked before any read; another company's obra is 404. Only the URL's obra, only sent and approved RDOs.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getOrgContext();
  if (!ctx) return new Response("Unauthorized", { status: 401 });
  if (!canUseScreen(ctx, "obras")) return new Response("Forbidden", { status: 403 });

  const sp = new URL(req.url).searchParams;
  const period = parseRdoPeriod(sp.get("from"), sp.get("to"));
  if (!period) {
    return new Response(`Período inválido: até ${RDO_PERIOD_MAX_DAYS} dias, com o início antes do fim.`, {
      status: 400,
      headers: { "content-type": "text/plain; charset=utf-8" },
    });
  }
  const { id } = await params;
  const obra = await getObra(ctx.organizationId, id);
  if (!obra) return new Response("Not found", { status: 404 });

  const withPhotos = sp.get("fotos") === "1";
  const { items, drafts } = await getRdoPeriod(
    ctx.organizationId,
    id,
    period.from,
    period.to,
    withPhotos ? RDO_PERIOD_PHOTOS : 0,
  );
  const html = renderRdoPeriodDocument(
    { orgName: ctx.organization.name, obra, from: period.from, to: period.to, withPhotos, drafts, items },
    { autoPrint: sp.get("format") === "pdf" },
  );
  return new Response(html, { headers: documentHtmlHeaders() });
}
