import "server-only";
import type { OrgContext } from "@/lib/tenant";
import { tenantDb } from "@/lib/tenant-db";
import { prisma } from "@/lib/prisma";
import { runAutomations } from "@/lib/automation/engine";
import { opportunityCode, takeOpportunityNumbers } from "@/lib/crm/opportunity-code";
import type { OpportunityInput } from "@/lib/validations/opportunity";

/** Verify an id exists in this org for the given model; returns it or null. */
export async function existsInOrg(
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
export async function resolveOwner(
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

export const dateOrNull = (s?: string) => (s && s.trim() ? new Date(s) : null);

export type CreateOpportunityCtx = Pick<OrgContext, "organizationId" | "userId" | "role"> & {
  user: Pick<OrgContext["user"], "name">;
};

export type CreateOpportunityResult =
  | { ok: true; id: string; code: string; title: string }
  | { ok: false; error: "stage" | "company" | "contact" | "owner" };

/**
 * Create an opportunity in the stage's funnel, with the funnel's next number (under the funnel's lock), notify the
 * owner when it is someone else and run the "opportunity_created" automations. A MEMBER is always the owner.
 *
 * `strict: false` is the "Nova oportunidade" screen: a company, contact, product or owner that is not in this company
 * is dropped (the owner falls back to the user). `strict: true` is the copilot: a company, contact or owner given and
 * not found in this company refuses the creation, so what the user confirmed on the card is what gets saved.
 *
 * Takes already-validated input (opportunitySchema). Does not revalidate paths: the caller does (revalidatePath only
 * runs inside Next). Throws on a database failure.
 */
export async function createOpportunityFor(
  ctx: CreateOpportunityCtx,
  data: OpportunityInput,
  opts: { strict: boolean },
): Promise<CreateOpportunityResult> {
  const org = ctx.organizationId;
  const db = tenantDb(org);
  const stage = await db.stage.findFirst({
    where: { id: data.stageId },
    select: { id: true, pipelineId: true },
  });
  if (!stage) return { ok: false, error: "stage" };

  const finalOwnerId = ctx.role === "MEMBER" ? ctx.userId : data.ownerId;

  const [companyId, contactId, productServiceId, resolvedOwner] = await Promise.all([
    existsInOrg(org, "company", data.companyId),
    existsInOrg(org, "contact", data.contactId),
    existsInOrg(org, "productService", data.productServiceId),
    resolveOwner(org, finalOwnerId, opts.strict ? null : ctx.userId),
  ]);
  if (opts.strict) {
    if (data.companyId && !companyId) return { ok: false, error: "company" };
    if (data.contactId && !contactId) return { ok: false, error: "contact" };
    if (finalOwnerId && !resolvedOwner) return { ok: false, error: "owner" };
  }
  const ownerId = resolvedOwner ?? ctx.userId;

  // Code generation must be atomic with the insert (per funnel and Brasília year, under the funnel's lock).
  const opp = await prisma.$transaction(async (tx) => {
    const { seqYear, first: seqNumber } = await takeOpportunityNumbers(tx, org, stage.pipelineId);
    const order = await tx.opportunity.count({
      where: { organizationId: org, stageId: stage.id },
    });
    return tx.opportunity.create({
      data: {
        organizationId: org,
        pipelineId: stage.pipelineId,
        stageId: stage.id,
        title: data.title,
        value: data.value,
        companyId,
        contactId,
        productServiceId,
        ownerId,
        createdById: ctx.userId,
        expectedCloseDate: dateOrNull(data.expectedCloseDate),
        notes: data.notes || null,
        order,
        seqYear,
        seqNumber,
        code: opportunityCode(seqNumber, seqYear),
      },
      select: { id: true, title: true, code: true },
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

  return { ok: true, id: opp.id, code: opp.code ?? "", title: opp.title };
}
