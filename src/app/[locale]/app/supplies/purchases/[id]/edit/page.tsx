import { notFound, redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { requireOrgContext } from "@/lib/tenant";
import { getPurchaseOrder, purchaseFormOptions } from "@/lib/queries/purchases";
import { obraLabel, obraOptions } from "@/lib/queries/obras";
import { costActivityOptions } from "@/lib/queries/obra-activities";
import { canUseScreen } from "@/lib/access";
import { withCurrentOption } from "@/lib/forms/with-current-option";
import { PurchaseForm } from "@/components/supplies/purchase-form";
import { resolveLocale } from "@/i18n/routing";
import { guardArea } from "@/lib/page-guards";

export const dynamic = "force-dynamic";

export default async function EditPurchasePage({
  params,
}: {
  params: Promise<{ locale: string; id: string }>;
}) {
  const { locale: rawLocale, id } = await params;
  const locale = resolveLocale(rawLocale);
  const ctx = await requireOrgContext(locale);
  await guardArea(ctx, "supplies", locale);
  const t = await getTranslations("supplies.purchases");
  const tc = await getTranslations("common");
  const [order, options] = await Promise.all([
    getPurchaseOrder(ctx.organizationId, id),
    purchaseFormOptions(ctx.organizationId),
  ]);
  if (!order) notFound();
  // Only drafts are editable; otherwise send back to the detail view.
  if (order.status !== "DRAFT") redirect(`/${locale}/app/supplies/purchases/${id}`);
  // The obra field only with the Obras screen, with the purchase's obra among the options even when archived or gone.
  // Without the screen, not even the obra's id goes to the page (and saving keeps it: the form does not send it).
  const canObras = canUseScreen(ctx, "obras");
  const obras = canObras
    ? withCurrentOption(
        await obraOptions(ctx.organizationId),
        order.obraId
          ? { id: order.obraId, name: (await obraLabel(ctx.organizationId, order.obraId)) ?? tc("removedRecord") }
          : null,
      )
    : undefined;
  // Etapa 4 §1: the activities of the purchase's obra, the stored one always among them.
  const activities =
    canObras && order.obraId
      ? await costActivityOptions(ctx.organizationId, order.obraId, order.activityId, tc("removedRecord"))
      : [];

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-2xl font-bold tracking-tight">
        {t("editTitle")}
        {order.code ? <span className="ml-2 text-base font-normal text-muted-foreground">OC {order.code}</span> : null}
      </h1>
      <PurchaseForm
        options={options}
        initial={canObras ? order : { ...order, obraId: null, activityId: null }}
        obras={obras}
        activities={activities}
      />
    </div>
  );
}
