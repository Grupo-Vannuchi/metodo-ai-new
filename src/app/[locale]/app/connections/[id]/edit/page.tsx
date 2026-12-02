import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { requireOrgContext } from "@/lib/tenant";
import { getConnectionForEdit } from "@/lib/queries/connections";
import { ConnectionEditForm } from "@/components/integrations/connection-edit-form";
import { resolveLocale } from "@/i18n/routing";
import { guardArea } from "@/lib/page-guards";

export const dynamic = "force-dynamic";

export default async function EditConnectionPage({
  params,
}: {
  params: Promise<{ locale: string; id: string }>;
}) {
  const { locale: rawLocale, id } = await params;
  const locale = resolveLocale(rawLocale);
  const ctx = await requireOrgContext(locale);
  await guardArea(ctx, "connections", locale);
  const t = await getTranslations("connections");

  const conn = await getConnectionForEdit(ctx.organizationId, id);
  if (!conn) notFound();

  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{t("editTitle")}</h1>
      </div>

      <ConnectionEditForm
        id={conn.id}
        provider={conn.provider}
        label={conn.label}
        credentials={conn.credentials}
      />
    </div>
  );
}
