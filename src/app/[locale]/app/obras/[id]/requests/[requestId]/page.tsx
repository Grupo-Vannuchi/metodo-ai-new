import { notFound } from "next/navigation";
import { requireOrgContext, hasRole } from "@/lib/tenant";
import { canUseScreen } from "@/lib/access";
import { guardArea } from "@/lib/page-guards";
import { hasModule } from "@/config/modules";
import { getObra } from "@/lib/queries/obras";
import { getPurchaseRequest, requestActivityOptions } from "@/lib/queries/purchase-requests";
import { requestAllows } from "@/lib/supplies/purchase-request";
import { requestFormValues } from "@/lib/validations/purchase-request";
import { brasiliaDay } from "@/lib/obras/dates";
import { PurchaseRequestForm } from "@/components/obras/purchase-request-form";
import { CancelRequestButton } from "@/components/obras/cancel-request-button";
import { RequestHistory, RequestSummary } from "@/components/supplies/request-summary";
import { resolveLocale } from "@/i18n/routing";

export const dynamic = "force-dynamic";

/**
 * A purchase request on the obra's side (etapa 3 §1): the edit form for the author or OWNER/ADMIN while it can still
 * change (OPEN, nothing bought, the obra open); read-only otherwise, with each line's purchase. Cancel for the same
 * people while nothing was bought (a closed obra too).
 */
export default async function ObraPurchaseRequestPage({
  params,
}: {
  params: Promise<{ locale: string; id: string; requestId: string }>;
}) {
  const { locale: rawLocale, id, requestId } = await params;
  const locale = resolveLocale(rawLocale);
  const ctx = await requireOrgContext(locale);
  // Repeated from the layout on purpose (it does not decide whether this page renders).
  await guardArea(ctx, "obras", locale);
  if (!hasModule(ctx.modules, "supplies")) notFound();
  const [obra, request] = await Promise.all([
    getObra(ctx.organizationId, id),
    getPurchaseRequest(ctx.organizationId, requestId, { withObra: true }),
  ]);
  // The request must be of the obra in the URL: another obra's id is a 404, never a mixed page.
  if (!obra || !request || request.obraId !== obra.id) notFound();
  const open = obra.status !== "DONE" && obra.status !== "ARCHIVED";
  const mine = request.createdById === ctx.userId || hasRole(ctx.role, "ADMIN");
  const counts = { bought: request.bought, total: request.total };
  const canEdit = mine && open && requestAllows("edit", request.status, counts);
  const canCancel = mine && requestAllows("cancel", request.status, counts);
  const activities = canEdit ? await requestActivityOptions(ctx.organizationId, obra.id) : [];
  return (
    <>
      <p className="text-sm text-muted-foreground">
        {obra.code} · {obra.name}
      </p>
      <h1 className="text-2xl font-bold tracking-tight">{`SC ${request.code}`}</h1>
      {canEdit ? (
        <PurchaseRequestForm
          obraId={obra.id}
          id={request.id}
          version={request.version}
          defaults={requestFormValues(request)}
          activities={activities}
          today={brasiliaDay()}
        />
      ) : (
        <RequestSummary request={request} showLines purchaseLinks={canUseScreen(ctx, "supplies")} />
      )}
      {canCancel ? <CancelRequestButton id={request.id} version={request.version} obraId={obra.id} /> : null}
      <RequestHistory history={request.history} />
    </>
  );
}
