import { getTranslations } from "next-intl/server";
import { requireOrgContext } from "@/lib/tenant";
import { guardArea } from "@/lib/page-guards";
import { canUseScreen } from "@/lib/access";
import { resolveLocale } from "@/i18n/routing";
import { redirect } from "@/i18n/navigation";
import { budgetFormOptions } from "@/lib/queries/budgets";
import { formatSinapiMonth } from "@/lib/sinapi/format";
import { BudgetForm } from "@/components/orcamentos/budget-form";

export const dynamic = "force-dynamic";

/** New budget: anyone with the screen (spec §1). Without a ready SINAPI table there is nothing to price from, so the
 *  list is where the way to "Tabelas SINAPI" is shown (plan 7c-1, D8). */
export default async function NewBudgetPage({ params }: { params: Promise<{ locale: string }> }) {
  const locale = resolveLocale((await params).locale);
  const ctx = await requireOrgContext(locale);
  await guardArea(ctx, "orcamentos", locale);
  const crm = canUseScreen(ctx, "crm");
  const options = await budgetFormOptions(ctx.organizationId, crm);
  if (options.tables.length === 0) redirect({ href: "/app/orcamentos", locale });
  const t = await getTranslations("orcamentos");
  const ts = await getTranslations("sinapi");
  const tables = options.tables.map((x) => ({
    id: x.id,
    name: `${x.uf} · ${formatSinapiMonth(x.month)} · ${ts(`regime.${x.regime}`)}`,
  }));
  return (
    <>
      <h1 className="text-2xl font-bold tracking-tight">{t("form.newTitle")}</h1>
      <BudgetForm
        crm={crm}
        tables={tables}
        opportunities={options.opportunities}
        companies={options.companies}
        contacts={options.contacts}
        defaults={{
          title: "",
          opportunityId: "",
          companyId: "",
          contactId: "",
          clientName: "",
          sinapiTableId: tables[0]?.id ?? "",
          bdi: options.defaults.bdi,
          tax: options.defaults.tax,
        }}
      />
    </>
  );
}
