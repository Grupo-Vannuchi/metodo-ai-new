import { requireOrgContext } from "@/lib/tenant";
import { requireModule, requireScreen } from "@/lib/access";
import { resolveLocale } from "@/i18n/routing";

/** Guard for /app/obras: the "obras" screen (access template) and the Obras module. Not enough on its own: a layout
 *  does not re-run on navigation nor decide whether the page renders (Next docs, "Layouts and auth checks"), so
 *  every page repeats requireScreen + requireModule, and every action and route checks canUseScreen(ctx, "obras")
 *  (guides 04 and 05). */
export default async function ObrasLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const locale = resolveLocale((await params).locale);
  const ctx = await requireOrgContext(locale);
  await requireScreen(ctx, "obras", locale);
  await requireModule(ctx, "obras", locale);
  return <div className="flex flex-col gap-6">{children}</div>;
}
