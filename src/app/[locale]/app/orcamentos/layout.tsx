import { requireOrgContext } from "@/lib/tenant";
import { guardArea } from "@/lib/page-guards";
import { resolveLocale } from "@/i18n/routing";

/** Guard for /app/orcamentos: the "orcamentos" screen and the Orçamentos module. Every page repeats it
 *  (src/lib/page-guards.ts, guide 04). */
export default async function OrcamentosLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const locale = resolveLocale((await params).locale);
  const ctx = await requireOrgContext(locale);
  await guardArea(ctx, "orcamentos", locale);
  return <div className="flex flex-col gap-6">{children}</div>;
}
