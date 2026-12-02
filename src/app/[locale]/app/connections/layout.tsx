import { requireOrgContext } from "@/lib/tenant";
import { resolveLocale } from "@/i18n/routing";
import { guardArea } from "@/lib/page-guards";

/** Screen-access guard for /app/connections and its sub-routes. */
export default async function ScreenLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const locale = resolveLocale((await params).locale);
  const ctx = await requireOrgContext(locale);
  await guardArea(ctx, "connections", locale);
  return <>{children}</>;
}
