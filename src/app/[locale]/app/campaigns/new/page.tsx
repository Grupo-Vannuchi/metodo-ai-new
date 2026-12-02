import { getTranslations } from "next-intl/server";
import { requireOrgContext } from "@/lib/tenant";
import { hasModule } from "@/config/modules";
import { templateOptions, audienceFacets } from "@/lib/queries/campaigns";
import { contactFolderOptions } from "@/lib/queries/contact-folders";
import { stageOptions } from "@/lib/queries/crm";
import { listMembers } from "@/lib/queries/organizations";
import { cloudCampaignSetup } from "@/lib/whatsapp-cloud/campaign-setup";
import { CampaignForm } from "@/components/campaigns/campaign-form";
import { Link } from "@/i18n/navigation";
import { resolveLocale } from "@/i18n/routing";
import { guardArea } from "@/lib/page-guards";

export const dynamic = "force-dynamic";

export default async function NewCampaignPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const locale = resolveLocale((await params).locale);
  const ctx = await requireOrgContext(locale);
  await guardArea(ctx, "campaigns", locale);
  const t = await getTranslations("campaigns");

  const [templates, folders, facets, { stages }, members, cloud] = await Promise.all([
    templateOptions(ctx.organizationId),
    contactFolderOptions(ctx.organizationId),
    audienceFacets(ctx.organizationId),
    stageOptions(ctx.organizationId),
    listMembers(ctx.organizationId),
    cloudCampaignSetup(ctx),
  ]);

  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-6">
      <h1 className="text-2xl font-bold tracking-tight">{t("newTitle")}</h1>
      {templates.length === 0 && !cloud ? (
        <p className="rounded-xl border border-dashed border-border p-6 text-center text-muted-foreground">
          {t("needTemplateFirst")}{" "}
          <Link href="/app/campaigns/templates/new" className="font-medium text-brand underline underline-offset-4">
            {t("createTemplate")}
          </Link>
        </p>
      ) : (
        <CampaignForm
          templates={templates}
          folders={folders}
          facets={facets}
          stages={stages}
          hasCrm={hasModule(ctx.modules, "crm")}
          members={members.map((m) => ({ id: m.userId, name: m.name }))}
          cloud={cloud}
        />
      )}
    </div>
  );
}
