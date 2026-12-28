import { getTranslations } from "next-intl/server";
import { requireOrgContext } from "@/lib/tenant";
import { hasModule } from "@/config/modules";
import { financeFormOptions } from "@/lib/queries/finance";
import { obraOptions } from "@/lib/queries/obras";
import { costActivityOptions } from "@/lib/queries/obra-activities";
import { canUseScreen } from "@/lib/access";
import { EntryForm, type EntryDefaults } from "@/components/finance/entry-form";
import { resolveLocale } from "@/i18n/routing";
import { guardArea } from "@/lib/page-guards";
import { brasiliaDay } from "@/lib/obras/dates";

export const dynamic = "force-dynamic";

type Prefill = {
  type?: string;
  description?: string;
  amount?: string;
  contactId?: string;
  companyId?: string;
  opportunityId?: string;
  obraId?: string;
  dueDate?: string;
};

export default async function NewEntryPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Prefill>;
}) {
  const locale = resolveLocale((await params).locale);
  const ctx = await requireOrgContext(locale);
  await guardArea(ctx, "finance", locale);
  const t = await getTranslations("finance");
  // The obra field only with the Obras screen (module + member), resolved here.
  const [options, obras] = await Promise.all([
    financeFormOptions(ctx.organizationId),
    canUseScreen(ctx, "obras") ? obraOptions(ctx.organizationId) : Promise.resolve(undefined),
  ]);
  const q = await searchParams;

  // Pre-fill (e.g. when converting a won opportunity into a finance entry).
  const defaults: EntryDefaults = {
    type: q.type === "EXPENSE" ? "EXPENSE" : "INCOME",
    description: q.description ?? "",
    amount: q.amount ? Number(q.amount) || 0 : 0,
    status: "PENDING",
    // Today in Brasília: the server runs in UTC, where it is already tomorrow from 21:00 on.
    dueDate: q.dueDate || brasiliaDay(),
    settledAt: "",
    method: "",
    categoryId: "",
    contactId: q.contactId ?? "",
    companyId: q.companyId ?? "",
    opportunityId: q.opportunityId ?? "",
    // From the obra's page; the action checks it against the company anyway.
    obraId: obras && q.obraId ? q.obraId : "",
    activityId: "",
    notes: "",
  };
  // From the obra's page: its activities (another company's obra gives none).
  const activities = obras && defaults.obraId ? await costActivityOptions(ctx.organizationId, defaults.obraId) : [];

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-2xl font-bold tracking-tight">{t("newEntry")}</h1>
      <EntryForm
        mode="create"
        defaults={defaults}
        options={options}
        obras={obras}
        activities={activities}
        hasCrm={hasModule(ctx.modules, "crm")}
      />
    </div>
  );
}
