import { requireOrgContext } from "@/lib/tenant";
import { FinanceNav } from "@/components/finance/finance-nav";
import { resolveLocale } from "@/i18n/routing";
import { guardArea } from "@/lib/page-guards";

/** Guard for /app/finance: screen-access (template) + plan feature (PLUS+). */
export default async function FinanceLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const locale = resolveLocale((await params).locale);
  const ctx = await requireOrgContext(locale);
  await guardArea(ctx, "finance", locale);

  return (
    <div className="flex flex-col gap-6">
      <FinanceNav />
      {children}
    </div>
  );
}
