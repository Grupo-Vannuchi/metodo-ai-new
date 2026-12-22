import { requireOrgContext } from "@/lib/tenant";
import { listFinanceEntries } from "@/lib/queries/finance";
import { EntriesTable } from "@/components/finance/entries-table";
import { resolveLocale } from "@/i18n/routing";
import { guardArea } from "@/lib/page-guards";
import { canUseScreen } from "@/lib/access";

export const dynamic = "force-dynamic";

export default async function EntriesPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const locale = resolveLocale((await params).locale);
  const ctx = await requireOrgContext(locale);
  await guardArea(ctx, "finance", locale);
  const rows = await listFinanceEntries(ctx.organizationId);
  return <EntriesTable rows={rows} canObras={canUseScreen(ctx, "obras")} />;
}
