import { requireOrgContext } from "@/lib/tenant";
import { resolveLocale } from "@/i18n/routing";
import { guardArea } from "@/lib/page-guards";

/** Screen-access guard for /app/email and its sub-routes. */
export default async function EmailLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const locale = resolveLocale((await params).locale);
  const ctx = await requireOrgContext(locale);
  await guardArea(ctx, "email", locale);
  return <>{children}</>;
}
