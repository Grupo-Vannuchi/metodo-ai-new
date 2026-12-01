"use server";

import { revalidatePath } from "next/cache";
import { getOrgContext } from "@/lib/tenant";
import { canUseScreen } from "@/lib/access";
import { tenantDb } from "@/lib/tenant-db";
import { assertFeatureByModules } from "@/config/modules";
import { enqueue, isQueueConfigured } from "@/lib/queue";
import {
  resolveChannelCredentials,
  dispatchCampaignToCompletion,
} from "@/lib/dispatch";
import { CHANNEL_META, CHANNEL_KEYS, type ChannelKey } from "@/lib/integrations/channels/meta";
import {
  clearCloudPauseReason,
  cloudCampaignStartProblem,
  findCloudCampaign,
} from "@/lib/whatsapp-cloud/campaign";
import { audienceWhere, type AudienceFilter } from "@/lib/queries/campaigns";
import { audit } from "@/lib/audit";
import {
  templateSchema,
  campaignSchema,
  campaignUpdateSchema,
  type TemplateInput,
  type CampaignInput,
  type CampaignUpdateInput,
} from "@/lib/validations/campaign";

export type CampaignActionResult =
  | { ok: true; id: string }
  | {
      ok: false;
      error: "unauthorized" | "invalid" | "forbidden" | "no_connection" | "unknown";
    };

function assertChannel(modules: readonly string[], channel: ChannelKey): boolean {
  try {
    assertFeatureByModules(modules, CHANNEL_META[channel].feature);
    return true;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------- Templates

export async function createTemplate(
  input: TemplateInput,
): Promise<CampaignActionResult> {
  const ctx = await getOrgContext();
  if (!ctx || !canUseScreen(ctx, "campaigns")) return { ok: false, error: "unauthorized" };

  const parsed = templateSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };

  const channel = parsed.data.channel as ChannelKey;
  if (!assertChannel(ctx.modules, channel)) {
    return { ok: false, error: "forbidden" };
  }

  try {
    const db = tenantDb(ctx.organizationId);
    const tpl = await db.messageTemplate.create({
      data: {
        organizationId: ctx.organizationId,
        channel,
        name: parsed.data.name,
        subject: parsed.data.subject || null,
        body: parsed.data.body,
      },
    });
    revalidatePath("/app/campaigns/templates");
    return { ok: true, id: tpl.id };
  } catch (error) {
    console.error("Failed to create template", error);
    return { ok: false, error: "unknown" };
  }
}

export async function updateTemplate(
  id: string,
  input: TemplateInput,
): Promise<CampaignActionResult> {
  const ctx = await getOrgContext();
  if (!ctx || !canUseScreen(ctx, "campaigns")) return { ok: false, error: "unauthorized" };

  const parsed = templateSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };

  const channel = parsed.data.channel as ChannelKey;
  if (!assertChannel(ctx.modules, channel)) {
    return { ok: false, error: "forbidden" };
  }

  try {
    const db = tenantDb(ctx.organizationId);
    const existing = await db.messageTemplate.findFirst({
      where: { id },
      select: { id: true },
    });
    if (!existing) return { ok: false, error: "invalid" };

    await db.messageTemplate.updateMany({
      where: { id },
      data: {
        channel,
        name: parsed.data.name,
        subject: parsed.data.subject || null,
        body: parsed.data.body,
      },
    });
    revalidatePath("/app/campaigns/templates");
    return { ok: true, id };
  } catch (error) {
    console.error("Failed to update template", error);
    return { ok: false, error: "unknown" };
  }
}

export async function deleteTemplate(id: string): Promise<{ ok: boolean }> {
  const ctx = await getOrgContext();
  if (!ctx || !canUseScreen(ctx, "campaigns")) return { ok: false };
  try {
    const db = tenantDb(ctx.organizationId);
    await db.messageTemplate.deleteMany({ where: { id } });
    revalidatePath("/app/campaigns/templates");
    return { ok: true };
  } catch (error) {
    console.error("Failed to delete template", error);
    return { ok: false };
  }
}

// ---------------------------------------------------------------- Campaigns

export async function createCampaign(
  input: CampaignInput,
): Promise<CampaignActionResult> {
  const ctx = await getOrgContext();
  if (!ctx || !canUseScreen(ctx, "campaigns")) return { ok: false, error: "unauthorized" };

  const parsed = campaignSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };

  const channel = parsed.data.channel as ChannelKey;
  if (!assertChannel(ctx.modules, channel)) {
    return { ok: false, error: "forbidden" };
  }

  try {
    const db = tenantDb(ctx.organizationId);
    const template = await db.messageTemplate.findFirst({
      where: { id: parsed.data.templateId, channel },
      select: { id: true },
    });
    if (!template) return { ok: false, error: "invalid" };

    // Audience: reachable, non-opted-out contacts narrowed by the segmentation
    // filters (audienceWhere also enforces the LGPD opt-out exclusion).
    const filter: AudienceFilter = {
      tags: parsed.data.tags,
      folderId: parsed.data.folderId || undefined,
      source: parsed.data.source || undefined,
      stageId: parsed.data.stageId || undefined,
      oppStatus: parsed.data.oppStatus || undefined,
      ownerId: parsed.data.ownerId || undefined,
    };
    const contacts = await db.contact.findMany({
      where: audienceWhere(channel, filter),
      select: { id: true },
    });

    const campaign = await db.campaign.create({
      data: {
        organizationId: ctx.organizationId,
        name: parsed.data.name,
        channel,
        templateId: template.id,
        status: "DRAFT",
        createdById: ctx.userId,
      },
    });

    if (contacts.length > 0) {
      await db.campaignRecipient.createMany({
        data: contacts.map((c) => ({
          organizationId: ctx.organizationId,
          campaignId: campaign.id,
          contactId: c.id,
        })),
        skipDuplicates: true,
      });
    }

    await audit(ctx, {
      action: "campaign.created",
      entity: "Campaign",
      entityId: campaign.id,
      meta: { channel, recipients: contacts.length },
    });
    revalidatePath("/app/campaigns");
    return { ok: true, id: campaign.id };
  } catch (error) {
    console.error("Failed to create campaign", error);
    return { ok: false, error: "unknown" };
  }
}

/** Live recipient count for the audience filters — drives the create form. */
export async function countAudience(
  channel: string,
  filter: AudienceFilter,
): Promise<number> {
  const ctx = await getOrgContext();
  if (!ctx || !canUseScreen(ctx, "campaigns") || !CHANNEL_KEYS.includes(channel as ChannelKey)) return 0;
  try {
    const db = tenantDb(ctx.organizationId);
    return await db.contact.count({ where: audienceWhere(channel as ChannelKey, filter) });
  } catch (error) {
    console.error("Failed to count audience", error);
    return 0;
  }
}

/** Campanha oficial com disparo carimbado há menos disto tem uma cadeia viva. */
const CLOUD_ACTIVE_CHAIN_MS = 2 * 60 * 1000;

/** Start (or resume) sending a campaign. */
export async function startCampaign(id: string): Promise<{ ok: boolean; error?: string }> {
  const ctx = await getOrgContext();
  if (!ctx || !canUseScreen(ctx, "campaigns")) return { ok: false, error: "unauthorized" };

  try {
    const db = tenantDb(ctx.organizationId);
    const campaign = await db.campaign.findFirst({
      where: { id },
      select: { id: true, channel: true, status: true, lastDispatchAt: true },
    });
    if (!campaign) return { ok: false, error: "invalid" };

    const channel = campaign.channel as ChannelKey;
    // Campanha oficial (vínculo WhatsappCloudCampaign): número do criador + modelo aprovado.
    const cloudLink = channel === "WHATSAPP_CLOUD" ? await findCloudCampaign(ctx.organizationId, id) : null;
    if (cloudLink) {
      // Piloto, número ativo, dono do número, modelo aprovado e alguém na fila
      // (uma campanha oficial já enviada não recomeça: cada modelo é cobrado).
      const problem = await cloudCampaignStartProblem(cloudLink, ctx.userId);
      if (problem) return { ok: false, error: problem };
      // Já disparando agora (clique duplo, duas abas): não abre uma segunda cadeia
      // nem reinicia destinatários — cada envio de modelo é cobrado pela Meta.
      if (
        campaign.status === "RUNNING" &&
        campaign.lastDispatchAt &&
        Date.now() - campaign.lastDispatchAt.getTime() < CLOUD_ACTIVE_CHAIN_MS
      ) {
        return { ok: true };
      }
      await clearCloudPauseReason(ctx.organizationId, id);
    } else {
      const creds = await resolveChannelCredentials(ctx.organizationId, channel);
      if (!creds) return { ok: false, error: "no_connection" };
    }

    // Re-dispatch: when every recipient was already processed (a finished
    // campaign), reset them all to PENDING so the whole campaign sends again.
    // A campaign still mid-flight (some PENDING left) just resumes the rest.
    // Never for an official campaign: every template sent again is charged by the
    // Meta, and a slow live chain may send its last person between the check of
    // cloudCampaignStartProblem and this count (already_sent covers the rest).
    const pending = await db.campaignRecipient.count({
      where: { campaignId: id, status: "PENDING" },
    });
    if (pending === 0 && !cloudLink) {
      await db.campaignRecipient.updateMany({
        where: { campaignId: id },
        data: {
          status: "PENDING",
          error: null,
          providerMessageId: null,
          sentAt: null,
        },
      });
    }

    // Stamp lastDispatchAt so the per-minute cron doesn't also enqueue a job
    // (we enqueue the first one right here).
    await db.campaign.updateMany({
      where: { id },
      data: { status: "RUNNING", lastDispatchAt: new Date() },
    });

    await audit(ctx, { action: "campaign.started", entity: "Campaign", entityId: id });

    if (isQueueConfigured()) {
      await enqueue("dispatch-campaign", { campaignId: id });
    } else {
      // Dev/no-queue: run in the background so the request isn't blocked while
      // the campaign paces itself out.
      void dispatchCampaignToCompletion(id).catch((e) => console.error("dispatch failed", e));
    }

    revalidatePath(`/app/campaigns/${id}`);
    revalidatePath("/app/campaigns");
    return { ok: true };
  } catch (error) {
    console.error("Failed to start campaign", error);
    return { ok: false, error: "unknown" };
  }
}

/** Edit a campaign's name and message template (channel/audience stay fixed). */
export async function updateCampaign(
  id: string,
  input: CampaignUpdateInput,
): Promise<CampaignActionResult> {
  const ctx = await getOrgContext();
  if (!ctx || !canUseScreen(ctx, "campaigns")) return { ok: false, error: "unauthorized" };

  const parsed = campaignUpdateSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };

  try {
    const db = tenantDb(ctx.organizationId);
    const campaign = await db.campaign.findFirst({
      where: { id },
      select: { id: true, channel: true },
    });
    if (!campaign) return { ok: false, error: "invalid" };

    // The new template must exist and match the campaign's channel.
    const template = await db.messageTemplate.findFirst({
      where: { id: parsed.data.templateId, channel: campaign.channel },
      select: { id: true },
    });
    if (!template) return { ok: false, error: "invalid" };

    await db.campaign.updateMany({
      where: { id },
      data: { name: parsed.data.name, templateId: template.id },
    });
    await audit(ctx, { action: "campaign.updated", entity: "Campaign", entityId: id });
    revalidatePath(`/app/campaigns/${id}`);
    revalidatePath("/app/campaigns");
    return { ok: true, id };
  } catch (error) {
    console.error("Failed to update campaign", error);
    return { ok: false, error: "unknown" };
  }
}

export async function deleteCampaign(id: string): Promise<{ ok: boolean }> {
  const ctx = await getOrgContext();
  if (!ctx || !canUseScreen(ctx, "campaigns")) return { ok: false };
  try {
    const db = tenantDb(ctx.organizationId);
    await db.campaign.deleteMany({ where: { id } });
    // Vínculo da campanha oficial (sem FK para campaigns, de propósito). Apagado
    // depois da campanha: uma falha entre os dois deixa só um vínculo órfão
    // inofensivo, nunca uma campanha oficial sem vínculo (cairia no disparo antigo).
    await db.whatsappCloudCampaign.deleteMany({ where: { campaignId: id } });
    revalidatePath("/app/campaigns");
    return { ok: true };
  } catch (error) {
    console.error("Failed to delete campaign", error);
    return { ok: false };
  }
}
