import { getTranslations } from "next-intl/server";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { requireOrgContext } from "@/lib/tenant";
import { getDre } from "@/lib/queries/finance";
import { companyOptions } from "@/lib/queries/companies";
import { contactOptions } from "@/lib/queries/contacts";
import { DreTable } from "@/components/finance/dre-table";
import { ClientFilter } from "@/components/finance/client-filter";
import { Link } from "@/i18n/navigation";
import { resolveLocale } from "@/i18n/routing";
import { guardArea } from "@/lib/page-guards";
import { brasiliaMonth, isMonth, monthDayBounds, shiftMonth } from "@/lib/obras/dates";

export const dynamic = "force-dynamic";

export default async function DrePage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ month?: string; contactId?: string; companyId?: string }>;
}) {
  const locale = resolveLocale((await params).locale);
  const ctx = await requireOrgContext(locale);
  await guardArea(ctx, "finance", locale);
  const t = await getTranslations("finance");
  const { month, contactId, companyId } = await searchParams;

  // Without ?month=, Brasília's month (from 21:00 on the last day the UTC server is already in the next one). The
  // bounds are date-only values, the way the Financeiro stores dueDate (UTC midnight of the day).
  const current = month && isMonth(month) ? month : brasiliaMonth();
  const { start: from, end: to } = monthDayBounds(current);
  const prev = shiftMonth(current, -1);
  const next = shiftMonth(current, 1);

  const [dre, companies, contacts] = await Promise.all([
    getDre(ctx.organizationId, from, to, { contactId, companyId }),
    companyOptions(ctx.organizationId),
    contactOptions(ctx.organizationId),
  ]);
  const label = from.toLocaleDateString("pt-BR", { month: "long", year: "numeric", timeZone: "UTC" });

  // Build the month-nav links preserving the client filter.
  const clientQs = contactId ? `&contactId=${contactId}` : companyId ? `&companyId=${companyId}` : "";
  const monthKeep: Record<string, string> = {};
  if (month) monthKeep.month = month;
  const value = contactId ? `c:${contactId}` : companyId ? `e:${companyId}` : "";

  const navCls = "rounded-lg border border-border p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground max-md:inline-flex max-md:size-11 max-md:items-center max-md:justify-center";

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-4">
          <Link href={`/app/finance/dre?month=${prev}${clientQs}`} aria-label={t("prevMonth")} className={navCls}>
            <ChevronLeft className="size-4" />
          </Link>
          <span className="min-w-40 text-center font-medium capitalize">{label}</span>
          <Link href={`/app/finance/dre?month=${next}${clientQs}`} aria-label={t("nextMonth")} className={navCls}>
            <ChevronRight className="size-4" />
          </Link>
        </div>
        <ClientFilter contacts={contacts} companies={companies} value={value} basePath="/app/finance/dre" keep={monthKeep} />
      </div>
      <DreTable dre={dre} />
    </div>
  );
}
