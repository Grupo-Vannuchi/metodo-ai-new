import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { requireOrgContext } from "@/lib/tenant";
import { hasModule } from "@/config/modules";
import { getFinanceEntry, financeFormOptions } from "@/lib/queries/finance";
import { EntryForm, type EntryDefaults } from "@/components/finance/entry-form";
import { resolveLocale } from "@/i18n/routing";
import { guardArea } from "@/lib/page-guards";

export const dynamic = "force-dynamic";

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

  const [entry, options] = await Promise.all([
    getFinanceEntry(ctx.organizationId, id),
    financeFormOptions(ctx.organizationId),
  ]);
  if (!entry) notFound();

  const defaults: EntryDefaults = {
    type: entry.type,
    description: entry.description,
    amount: entry.amount,
    status: entry.status,
    dueDate: dateStr(entry.dueDate),
    settledAt: dateStr(entry.settledAt),
    method: entry.method ?? "",
    categoryId: entry.categoryId ?? "",
    contactId: entry.contactId ?? "",
    companyId: entry.companyId ?? "",
    opportunityId: entry.opportunityId ?? "",
    notes: entry.notes ?? "",
  };

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-2xl font-bold tracking-tight">{t("editEntry")}</h1>
      <EntryForm mode="edit" entryId={entry.id} defaults={defaults} options={options} hasCrm={hasModule(ctx.modules, "crm")} />
    </div>
  );
}
