"use server";

import { revalidatePath } from "next/cache";
import { getOrgContext } from "@/lib/tenant";
import { canUseScreen } from "@/lib/access";
import { tenantDb } from "@/lib/tenant-db";
import { prisma } from "@/lib/prisma";
import { deleteMedia } from "@/lib/storage/blob";
import { runAutomations } from "@/lib/automation/engine";
import { OPPORTUNITY_STATUSES, isClosedStatus, needsOutcomeReason, type OpportunityStatusValue } from "@/lib/crm/opportunity-status";
import {
  opportunitySchema,
  moveOpportunitySchema,
  updateOpportunitySchema,
  type OpportunityInput,
  type MoveOpportunityInput,
  type UpdateOpportunityInput,
} from "@/lib/validations/opportunity";

export type OpportunityActionResult =
  | { ok: true; id: string }
  | { ok: false; error: "unauthorized" | "invalid" | "unknown" };

/** Verify an id exists in this org for the given model; returns it or null. */
async function existsInOrg(
  organizationId: string,
  model: "company" | "contact" | "productService",
  id: string | undefined,
): Promise<string | null> {
  if (!id) return null;
  const db = tenantDb(organizationId);
  const found =
    model === "company"
      ? await db.company.findFirst({ where: { id }, select: { id: true } })
      : model === "contact"
        ? await db.contact.findFirst({ where: { id }, select: { id: true } })
        : await db.productService.findFirst({ where: { id }, select: { id: true } });
  return found?.id ?? null;
}

/** Resolve the responsible member (must belong to the org); else the fallback. */
async function resolveOwner(
  organizationId: string,
  ownerId: string | null | undefined,
  fallback: string | null,
): Promise<string | null> {
  if (!ownerId) return fallback;
  const m = await prisma.membership.findFirst({
    where: { organizationId, userId: ownerId },
    select: { userId: true },
  });
  return m?.userId ?? fallback;
}

const dateOrNull = (s?: string) => (s && s.trim() ? new Date(s) : null);

export async function createOpportunity(
  input: OpportunityInput,
): Promise<OpportunityActionResult> {
  const ctx = await getOrgContext();
  if (!ctx || !canUseScreen(ctx, "crm")) return { ok: false, error: "unauthorized" };

  const parsed = opportunitySchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };

  try {
    const org = ctx.organizationId;
    const db = tenantDb(org);
    const stage = await db.stage.findFirst({
      where: { id: parsed.data.stageId },
      select: { id: true, pipelineId: true },
    });
    if (!stage) return { ok: false, error: "invalid" };

    const finalOwnerId = ctx.role === "MEMBER" ? ctx.userId : parsed.data.ownerId;

    const [companyId, contactId, productServiceId, ownerId] = await Promise.all([
      existsInOrg(org, "company", parsed.data.companyId),
      existsInOrg(org, "contact", parsed.data.contactId),
      existsInOrg(org, "productService", parsed.data.productServiceId),
      resolveOwner(org, finalOwnerId, ctx.userId),
    ]);

    const year = new Date().getFullYear();
    const yy = String(year).slice(-2);

    // Code generation must be atomic with the insert (per org/year sequence).
    const opp = await prisma.$transaction(async (tx) => {
      const order = await tx.opportunity.count({
        where: { organizationId: org, stageId: stage.id },
      });
      const last = await tx.opportunity.findFirst({
        where: { organizationId: org, seqYear: year },
        orderBy: { seqNumber: "desc" },
        select: { seqNumber: true },
      });
      const seqNumber = (last?.seqNumber ?? 0) + 1;
      const code = `${String(seqNumber).padStart(4, "0")}/${yy}`;
      return tx.opportunity.create({
        data: {
          organizationId: org,
          pipelineId: stage.pipelineId,
          stageId: stage.id,
          title: parsed.data.title,
          value: parsed.data.value,
          companyId,
          contactId,
          productServiceId,
          ownerId,
          createdById: ctx.userId,
          expectedCloseDate: dateOrNull(parsed.data.expectedCloseDate),
          notes: parsed.data.notes || null,
          order,
          seqYear: year,
          seqNumber,
          code,
        },
        select: { id: true, title: true },
      });
    });

    if (ownerId && ownerId !== ctx.userId) {
      await tenantDb(org).notification.create({
        data: {
          organizationId: org,
          userId: ownerId,
          type: "OPP_ASSIGNED",
          data: { actor: ctx.user.name, title: opp.title },
          link: `/app/crm/${opp.id}`,
        },
      });
    }

    await runAutomations(org, { type: "opportunity_created", opportunityId: opp.id }, ctx.user.name);

    revalidatePath("/app/crm");
    return { ok: true, id: opp.id };
  } catch (error) {
    console.error("Failed to create opportunity", error);
    return { ok: false, error: "unknown" };
  }
}

/** Move a card to another stage (appended to the end of the destination column). */
export async function moveOpportunity(
  input: MoveOpportunityInput,
): Promise<{ ok: boolean }> {
  const ctx = await getOrgContext();
  if (!ctx || !canUseScreen(ctx, "crm")) return { ok: false };

  const parsed = moveOpportunitySchema.safeParse(input);
  if (!parsed.success) return { ok: false };

  try {
    const db = tenantDb(ctx.organizationId);
    const [opp, stage] = await Promise.all([
      db.opportunity.findFirst({
        where: { id: parsed.data.opportunityId },
        select: { id: true, stageId: true },
      }),
      db.stage.findFirst({
        where: { id: parsed.data.toStageId },
        select: { id: true, pipelineId: true },
      }),
    ]);
    if (!opp || !stage) return { ok: false };

    const order = await db.opportunity.count({ where: { stageId: stage.id } });
    await db.opportunity.updateMany({
      where: { id: opp.id },
      data: { stageId: stage.id, pipelineId: stage.pipelineId, order },
    });
    // Automations: fire only when the stage actually changed (not on reorder).
    if (opp.stageId !== stage.id) {
      await runAutomations(ctx.organizationId, { type: "stage_entered", opportunityId: opp.id, stageId: stage.id }, ctx.user.name);
    }
    revalidatePath("/app/crm");
    return { ok: true };
  } catch (error) {
    console.error("Failed to move opportunity", error);
    return { ok: false };
  }
}

/** Edit an opportunity (fields + status lifecycle). */
export async function updateOpportunity(
  id: string,
  input: UpdateOpportunityInput,
): Promise<OpportunityActionResult> {
  const ctx = await getOrgContext();
  if (!ctx || !canUseScreen(ctx, "crm")) return { ok: false, error: "unauthorized" };

  const parsed = updateOpportunitySchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };

  try {
    const org = ctx.organizationId;
    const db = tenantDb(org);
    const [stage, current] = await Promise.all([
      db.stage.findFirst({ where: { id: parsed.data.stageId }, select: { id: true, pipelineId: true } }),
      db.opportunity.findFirst({ where: { id }, select: { closedAt: true, ownerId: true, status: true, stageId: true } }),
    ]);
    if (!stage || !current) return { ok: false, error: "invalid" };

    const finalOwnerId = ctx.role === "MEMBER" ? current.ownerId : parsed.data.ownerId;

    const [companyId, contactId, productServiceId, ownerId] = await Promise.all([
      existsInOrg(org, "company", parsed.data.companyId),
      existsInOrg(org, "contact", parsed.data.contactId),
      existsInOrg(org, "productService", parsed.data.productServiceId),
      resolveOwner(org, finalOwnerId, null),
    ]);

    const status = parsed.data.status;
    // OPEN and ON_HOLD are active (not closed) — no closedAt.
    const closedAt = status === "OPEN" || status === "ON_HOLD" ? null : (current.closedAt ?? new Date());
    const outcomeReason =
      needsOutcomeReason(status) ? parsed.data.outcomeReason || null : null;
    // A new stage (possibly in another pipeline) appends the card to the end of
    // that column, like a drag on the board; otherwise it keeps its position.
    const stageChanged = stage.id !== current.stageId;
    const order = stageChanged ? await db.opportunity.count({ where: { stageId: stage.id } }) : undefined;

    const res = await db.opportunity.updateMany({
      where: { id },
      data: {
        title: parsed.data.title,
        value: parsed.data.value,
        stageId: stage.id,
        pipelineId: stage.pipelineId,
        order,
        status,
        companyId,
        contactId,
        productServiceId,
        ownerId,
        expectedCloseDate: dateOrNull(parsed.data.expectedCloseDate),
        notes: parsed.data.notes || null,
        closedAt,
        outcomeReason,
      },
    });
    if (res.count === 0) return { ok: false, error: "unknown" };

    if (ownerId && ownerId !== current.ownerId && ownerId !== ctx.userId) {
      await db.notification.create({
        data: {
          organizationId: org,
          userId: ownerId,
          type: "OPP_ASSIGNED",
          data: { actor: ctx.user.name, title: parsed.data.title },
          link: `/app/crm/${id}`,
        },
      });
    }

    // Automations: won/lost transitions, reopening, or moving between open stages.
    const wasClosed = isClosedStatus(current.status);
    if (status === "WON" && current.status !== "WON") {
      await runAutomations(org, { type: "opportunity_won", opportunityId: id }, ctx.user.name);
    } else if (status === "LOST" && current.status !== "LOST") {
      await runAutomations(org, { type: "opportunity_lost", opportunityId: id }, ctx.user.name);
    } else if ((status === "OPEN" || status === "ON_HOLD") && wasClosed) {
      await runAutomations(org, { type: "opportunity_reopened", opportunityId: id }, ctx.user.name);
    } else if (stageChanged && (status === "OPEN" || status === "ON_HOLD")) {
      await runAutomations(org, { type: "stage_entered", opportunityId: id, stageId: stage.id }, ctx.user.name);
    }

    revalidatePath("/app/crm");
    return { ok: true, id };
  } catch (error) {
    console.error("Failed to update opportunity", error);
    return { ok: false, error: "unknown" };
  }
}

const STATUSES = OPPORTUNITY_STATUSES;
export type OppStatus = OpportunityStatusValue;

/**
 * Quick status change from the opportunity detail (status bar) — no full form.
 * OPEN/ON_HOLD are active (no closedAt); LOST/CANCELED/DECLINED require a reason.
 */
export async function setOpportunityStatus(
  id: string,
  status: OppStatus,
  outcomeReason?: string,
): Promise<OpportunityActionResult> {
  const ctx = await getOrgContext();
  if (!ctx || !canUseScreen(ctx, "crm")) return { ok: false, error: "unauthorized" };
  if (!STATUSES.includes(status)) return { ok: false, error: "invalid" };

  const reason = (outcomeReason ?? "").trim();
  if (needsOutcomeReason(status) && !reason) {
    return { ok: false, error: "invalid" };
  }

  try {
    const db = tenantDb(ctx.organizationId);
    const current = await db.opportunity.findFirst({ where: { id }, select: { closedAt: true, status: true } });
    if (!current) return { ok: false, error: "unknown" };

    const closedAt = status === "OPEN" || status === "ON_HOLD" ? null : (current.closedAt ?? new Date());
    const finalReason = needsOutcomeReason(status) ? reason : null;

    const res = await db.opportunity.updateMany({
      where: { id },
      data: { status, closedAt, outcomeReason: finalReason },
    });
    if (res.count === 0) return { ok: false, error: "unknown" };

    // Automations: fire on the transition into WON / LOST, or reopening.
    const wasClosed = isClosedStatus(current.status);
    if (status === "WON" && current.status !== "WON") {
      await runAutomations(ctx.organizationId, { type: "opportunity_won", opportunityId: id }, ctx.user.name);
    } else if (status === "LOST" && current.status !== "LOST") {
      await runAutomations(ctx.organizationId, { type: "opportunity_lost", opportunityId: id }, ctx.user.name);
    } else if ((status === "OPEN" || status === "ON_HOLD") && wasClosed) {
      await runAutomations(ctx.organizationId, { type: "opportunity_reopened", opportunityId: id }, ctx.user.name);
    }

    revalidatePath("/app/crm");
    revalidatePath(`/app/crm/${id}`);
    return { ok: true, id };
  } catch (error) {
    console.error("Failed to set opportunity status", error);
    return { ok: false, error: "unknown" };
  }
}

export async function deleteOpportunity(id: string): Promise<{ ok: boolean }> {
  const ctx = await getOrgContext();
  if (!ctx || !canUseScreen(ctx, "crm")) return { ok: false };

  try {
    const db = tenantDb(ctx.organizationId);
    // Drop attachment blobs before the rows cascade away (best-effort).
    const atts = await db.opportunityAttachment.findMany({ where: { opportunityId: id }, select: { url: true } });
    await Promise.all(atts.map((a) => deleteMedia(a.url).catch(() => {})));
    await db.opportunity.deleteMany({ where: { id } });
    revalidatePath("/app/crm");
    return { ok: true };
  } catch (error) {
    console.error("Failed to delete opportunity", error);
    return { ok: false };
  }
}

/** Remove one attachment: delete the row and its blob. */
export async function deleteOpportunityAttachment(id: string): Promise<{ ok: boolean }> {
  const ctx = await getOrgContext();
  if (!ctx || !canUseScreen(ctx, "crm")) return { ok: false };

  try {
    const db = tenantDb(ctx.organizationId);
    const att = await db.opportunityAttachment.findFirst({
      where: { id },
      select: { url: true, opportunityId: true },
    });
    if (!att) return { ok: false };
    await db.opportunityAttachment.deleteMany({ where: { id } });
    await deleteMedia(att.url).catch(() => {});
    revalidatePath(`/app/crm/${att.opportunityId}`);
    return { ok: true };
  } catch (error) {
    console.error("Failed to delete attachment", error);
    return { ok: false };
  }
}
