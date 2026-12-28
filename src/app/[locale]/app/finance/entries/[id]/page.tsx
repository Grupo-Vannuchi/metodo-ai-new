import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { requireOrgContext } from "@/lib/tenant";
import { hasModule } from "@/config/modules";
import { getFinanceEntry, financeEditOptions } from "@/lib/queries/finance";
import { obraLabel, obraOptions } from "@/lib/queries/obras";
import { costActivityOptions } from "@/lib/queries/obra-activities";
import { contractEntryObra } from "@/lib/queries/obra-contracts";
import { canUseScreen } from "@/lib/access";
import { withCurrentOption } from "@/lib/forms/with-current-option";
import { EntryForm, type EntryDefaults } from "@/components/finance/entry-form";
import { resolveLocale } from "@/i18n/routing";
import { guardArea } from "@/lib/page-guards";
import { paymentDay } from "@/lib/obras/dates";

export const dynamic = "force-dynamic";

/** The due date is a stored day (UTC midnight): its UTC day, as the list shows it (formatDay). */
const dateStr = (d: Date | null) => (d ? new Date(d).toISOString().slice(0, 10) : "");

export default async function EditEntryPage({
  params,
}: {
  params: Promise<{ locale: string; id: string }>;
}) {
  const { locale: raw, id } = await params;
  const locale = resolveLocale(raw);
  const ctx = await requireOrgContext(locale);
  await guardArea(ctx, "finance", locale);
  const t = await getTranslations("finance");
  const tc = await getTranslations("common");

  const entry = await getFinanceEntry(ctx.organizationId, id);
  if (!entry) notFound();
  // The entry's current links always among the options (a select without its value would clear it on save).
  const options = await financeEditOptions(ctx.organizationId, entry, tc("removedRecord"));
  // Contratos §6: a contract's receivable shows its five locked fields read-only, with the obra's code (server-resolved).
  const contractObra = entry.obraContractId ? await contractEntryObra(ctx.organizationId, entry.obraContractId) : null;
  const contractLock = entry.obraContractId
    ? {
        obraCode: contractObra?.code ?? "—",
        href: contractObra && canUseScreen(ctx, "obras") ? `/app/obras/${contractObra.obraId}?tab=contrato` : null,
      }
    : undefined;
  // The obra field only with the Obras screen, with the entry's obra among the options even when archived or gone.
  const obras = canUseScreen(ctx, "obras")
    ? withCurrentOption(
        await obraOptions(ctx.organizationId),
        entry.obraId
          ? { id: entry.obraId, name: (await obraLabel(ctx.organizationId, entry.obraId)) ?? tc("removedRecord") }
          : null,
      )
    : undefined;

  const defaults: EntryDefaults = {
    type: entry.type,
    description: entry.description,
    amount: entry.amount,
    status: entry.status,
    dueDate: dateStr(entry.dueDate),
    // The day the payment counts on (a form's day, or the Brasília day of "mark as paid"), so saving the form keeps it.
    settledAt: entry.settledAt ? paymentDay(entry.settledAt) : "",
    method: entry.method ?? "",
    categoryId: entry.categoryId ?? "",
    contactId: entry.contactId ?? "",
    companyId: entry.companyId ?? "",
    opportunityId: entry.opportunityId ?? "",
    // Without the Obras screen, not even the obra's id goes to the page (and saving keeps it: no field, no key).
    obraId: obras ? (entry.obraId ?? "") : "",
    // As the obra: without the Obras screen, not even the id goes to the page.
    activityId: obras ? (entry.activityId ?? "") : "",
    notes: entry.notes ?? "",
  };
  const activities =
    obras && entry.obraId
      ? await costActivityOptions(ctx.organizationId, entry.obraId, entry.activityId, tc("removedRecord"))
      : [];

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-2xl font-bold tracking-tight">{t("editEntry")}</h1>
      <EntryForm
        mode="edit"
        entryId={entry.id}
        defaults={defaults}
        options={options}
        obras={obras}
        activities={activities}
        hasCrm={hasModule(ctx.modules, "crm")}
        contractLock={contractLock}
      />
    </div>
  );
}
