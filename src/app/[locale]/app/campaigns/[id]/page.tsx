import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { Pencil } from "lucide-react";
import { requireOrgContext } from "@/lib/tenant";
import { getCampaign } from "@/lib/queries/campaigns";
import { getCloudCampaignInfo } from "@/lib/queries/whatsapp-cloud-campaigns";
import { isWhatsappCloudEnabled } from "@/lib/whatsapp-cloud/rollout";
import { StartButton } from "@/components/campaigns/start-button";
import { CHANNEL_META, type ChannelKey } from "@/lib/integrations/channels/meta";
import { buttonVariants } from "@/components/ui/button";
import { Link } from "@/i18n/navigation";
import { resolveLocale } from "@/i18n/routing";
import { cn } from "@/lib/utils";
import { guardArea } from "@/lib/page-guards";

export const dynamic = "force-dynamic";

const campaignStatusStyles: Record<string, string> = {
  DRAFT: "bg-muted text-muted-foreground",
  SCHEDULED: "bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300",
  RUNNING: "bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300",
  PAUSED: "bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300",
  DONE: "bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300",
  CANCELED: "bg-muted text-muted-foreground",
};

const recipientStatusStyles: Record<string, string> = {
  PENDING: "text-muted-foreground",
  SENT: "text-blue-600",
  DELIVERED: "text-green-600",
  READ: "text-green-700",
  FAILED: "text-red-600",
};

const COUNT_KEYS = ["PENDING", "SENT", "DELIVERED", "READ", "FAILED"] as const;

export default async function CampaignDetailPage({
  params,
}: {
  params: Promise<{ locale: string; id: string }>;
}) {
  const { locale: rawLocale, id } = await params;
  const locale = resolveLocale(rawLocale);
  const ctx = await requireOrgContext(locale);
  await guardArea(ctx, "campaigns", locale);
  const t = await getTranslations("campaigns");

  const data = await getCampaign(ctx.organizationId, id);
  if (!data) notFound();
  const { campaign, counts, recipients } = data;
  const cloudInfo = await getCloudCampaignInfo(ctx.organizationId, campaign.id);
  // Campanha oficial: só o dono do número dispara, e uma já enviada não recomeça
  // (startCampaign confere de novo; aqui só troca o botão por um aviso).
  const cloudBlocked = !cloudInfo
    ? null
    : !isWhatsappCloudEnabled(ctx.organizationId)
      ? "not_enabled"
      : cloudInfo.numberOwnerId !== ctx.userId
        ? "not_owner"
        : (counts.PENDING ?? 0) === 0
          ? "already_sent"
          : null;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-start justify-between">
        <div>
          <div className="flex items-center gap-3">
            <h1 className="text-2xl font-bold tracking-tight">{campaign.name}</h1>
            <span className={cn("rounded-full px-2 py-0.5 text-xs font-medium", campaignStatusStyles[campaign.status])}>
              {t(`statusLabel.${campaign.status}`)}
            </span>
          </div>
          <p className="mt-1 text-muted-foreground">
            {CHANNEL_META[campaign.channel as ChannelKey]?.label ?? campaign.channel}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Link
            href={`/app/campaigns/${campaign.id}/edit`}
            className={buttonVariants({ variant: "outline", size: "sm" })}
          >
            <Pencil className="size-4" />
            {t("edit")}
          </Link>
          {cloudBlocked ? (
            <p className="max-w-xs text-right text-sm text-muted-foreground">{t(`cloud.blocked.${cloudBlocked}`)}</p>
          ) : (
            <StartButton id={campaign.id} status={campaign.status} resume={!!cloudInfo && campaign.status === "PAUSED"} />
          )}
        </div>
      </div>

      {cloudInfo ? (
        <div className="flex flex-col gap-2 text-sm">
          {cloudInfo.templateName ? (
            <p className="text-muted-foreground">{t("cloud.templateUsed", { name: cloudInfo.templateName })}</p>
          ) : null}
          {campaign.status === "PAUSED" && cloudInfo.pausedReason ? (
            <p className="rounded-lg bg-amber-50 px-3 py-2 text-amber-800 dark:bg-amber-900/20 dark:text-amber-300">
              {t("cloud.pausedReason", { reason: cloudInfo.pausedReason })}
            </p>
          ) : null}
        </div>
      ) : null}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        {COUNT_KEYS.map((key) => (
          <div key={key} className="rounded-xl border border-border bg-card p-4">
            <p className="text-xs text-muted-foreground">{t(`recipientStatus.${key}`)}</p>
            <p className="mt-1 text-xl font-semibold">{counts[key] ?? 0}</p>
          </div>
        ))}
      </div>

      <div className="overflow-x-auto rounded-xl border border-border bg-card">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-border text-muted-foreground">
            <tr>
              <th className="px-5 py-3 font-medium">{t("colContact")}</th>
              <th className="px-5 py-3 font-medium">{t("colDestination")}</th>
              <th className="px-5 py-3 font-medium">{t("colStatus")}</th>
            </tr>
          </thead>
          <tbody>
            {recipients.map((r) => (
              <tr key={r.id} className="border-b border-border last:border-0">
                <td className="px-5 py-3 font-medium">{r.name}</td>
                <td className="px-5 py-3 text-muted-foreground">{r.destination}</td>
                <td className="px-5 py-3">
                  <span className={cn("text-xs font-medium", recipientStatusStyles[r.status])}>
                    {t(`recipientStatus.${r.status}`)}
                  </span>
                  {r.error ? <span className="ml-2 text-xs text-red-500">{r.error}</span> : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
