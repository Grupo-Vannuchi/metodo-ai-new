import { requireOrgContext } from "@/lib/tenant";
import { HrNav } from "@/components/hr/hr-nav";
import { resolveLocale } from "@/i18n/routing";
import { guardArea } from "@/lib/page-guards";

/** Guard for /app/hr: screen-access (template) + plan feature (PLUS+). */
export default async function HrLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const locale = resolveLocale((await params).locale);
  const ctx = await requireOrgContext(locale);
  await guardArea(ctx, "hr", locale);

  return (
    <div className="flex flex-col gap-6">
      <HrNav />
      {children}
    </div>
  );
}
