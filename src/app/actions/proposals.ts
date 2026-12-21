"use server";

import { revalidatePath } from "next/cache";
import { Prisma } from "@prisma/client";
import { getOrgContext } from "@/lib/tenant";
import { canUseScreen } from "@/lib/access";
import { tenantDb } from "@/lib/tenant-db";
import { prisma } from "@/lib/prisma";
import { deleteMedia } from "@/lib/storage/blob";
import { getProposalTemplate } from "@/lib/queries/proposal-templates";
import { proposalPrefillFromOpportunity } from "@/lib/queries/proposals";
import { runAutomations } from "@/lib/automation/engine";
import { takeProposalNumber } from "@/lib/crm/proposal-code";
import { computeTotals, dateOrNull, existsInOrg, saveProposal, statusTimestamps } from "@/lib/proposals/save";
import {
  proposalSchema,
  updateProposalSchema,
  PROPOSAL_STATUSES,
  type ProposalInput,
  type UpdateProposalInput,
  type ProposalItemInput,
  type ProposalStatusKey,
} from "@/lib/validations/proposal";

export type ProposalActionResult =
  | { ok: true; id: string }
  | { ok: false; error: "unauthorized" | "invalid" | "unknown" };

export async function createProposal(input: ProposalInput): Promise<ProposalActionResult> {
  const ctx = await getOrgContext();
  if (!ctx || !canUseScreen(ctx, "proposals")) return { ok: false, error: "unauthorized" };

  const parsed = proposalSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };

  try {
    const org = ctx.organizationId;
    const [companyId, contactId, opportunityId] = await Promise.all([
      existsInOrg(org, "company", parsed.data.companyId),
      existsInOrg(org, "contact", parsed.data.contactId),
      existsInOrg(org, "opportunity", parsed.data.opportunityId),
    ]);

    const { computed, subtotal, discount, total } = computeTotals(parsed.data.items, parsed.data.discount);

    // The code (company, Brasília year) is taken under the company's lock, in the same transaction as the insert.
    const proposal = await prisma.$transaction(async (tx) => {
      const { seqYear, seqNumber, code } = await takeProposalNumber(tx, org);
      return tx.proposal.create({
        data: {
          organizationId: org,
          code,
          seqYear,
          seqNumber,
          title: parsed.data.title,
          opportunityId,
          companyId,
          contactId,
          clientCompany: parsed.data.clientCompany || null,
          clientName: parsed.data.clientName || null,
          clientEmail: parsed.data.clientEmail || null,
          clientPhone: parsed.data.clientPhone || null,
          clientAddress: parsed.data.clientAddress || null,
          intro: parsed.data.intro || null,
          notes: parsed.data.notes || null,
          validUntil: dateOrNull(parsed.data.validUntil),
          discount,
          subtotal,
          total,
          ownerId: ctx.userId,
          createdById: ctx.userId,
          items: {
            create: computed.map((it) => ({ organizationId: org, ...it })),
          },
        },
        select: { id: true },
      });
    });

    revalidatePath("/app/proposals");
    return { ok: true, id: proposal.id };
  } catch (error) {
    console.error("Failed to create proposal", error);
    return { ok: false, error: "unknown" };
  }
}

/**
 * Create a draft proposal pre-filled from an org template (and, optionally, an
 * opportunity's client data). The template's rich document is copied verbatim
 * ({{variables}} intact — they resolve at export), while items/discount/validity
 * become the proposal's commercial data. Returns the new proposal to open.
 */
export async function createProposalFromTemplate(input: {
  templateId: string;
  opportunityId?: string;
}): Promise<ProposalActionResult> {
  const ctx = await getOrgContext();
  if (!ctx || !canUseScreen(ctx, "proposals")) return { ok: false, error: "unauthorized" };

  try {
    const org = ctx.organizationId;
    const template = await getProposalTemplate(org, input.templateId);
    if (!template) return { ok: false, error: "invalid" };

    const prefill = input.opportunityId
      ? await proposalPrefillFromOpportunity(org, input.opportunityId)
      : null;

    const items: ProposalItemInput[] = template.items.map((it) => ({
      productServiceId: it.productServiceId ?? "",
      name: it.name,
      description: it.description ?? "",
      quantity: it.quantity,
      unitPrice: it.unitPrice,
    }));
    const { computed, subtotal, discount, total } = computeTotals(items, template.discount);

    const now = new Date();
    const validUntil =
      template.validityDays != null ? new Date(now.getTime() + template.validityDays * 86_400_000) : null;
    const title = (prefill?.title || template.name).slice(0, 200);

    // The code (company, Brasília year) is taken under the company's lock, in the same transaction as the insert.
    const proposal = await prisma.$transaction(async (tx) => {
      const { seqYear, seqNumber, code } = await takeProposalNumber(tx, org);
      return tx.proposal.create({
        data: {
          organizationId: org,
          code,
          seqYear,
          seqNumber,
          title,
          opportunityId: prefill ? (input.opportunityId ?? null) : null,
          companyId: prefill?.companyId || null,
          contactId: prefill?.contactId || null,
          clientCompany: prefill?.clientCompany || null,
          clientName: prefill?.clientName || null,
          clientEmail: prefill?.clientEmail || null,
          clientPhone: prefill?.clientPhone || null,
          document: template.document as unknown as Prisma.InputJsonValue,
          discount,
          subtotal,
          total,
          validUntil,
          ownerId: ctx.userId,
          createdById: ctx.userId,
          items: { create: computed.map((it) => ({ organizationId: org, ...it })) },
        },
        select: { id: true },
      });
    });

    revalidatePath("/app/proposals");
    return { ok: true, id: proposal.id };
  } catch (error) {
    console.error("Failed to create proposal from template", error);
    return { ok: false, error: "unknown" };
  }
}

export async function updateProposal(id: string, input: UpdateProposalInput): Promise<ProposalActionResult> {
  const ctx = await getOrgContext();
  if (!ctx || !canUseScreen(ctx, "proposals")) return { ok: false, error: "unauthorized" };

  const parsed = updateProposalSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };

  try {
    // A proposal generated by a budget keeps its items, discount and totals (plan 7d, D5: the lock is in saveProposal).
    const saved = await saveProposal(ctx.organizationId, id, parsed.data);
    if (!saved) return { ok: false, error: "unknown" };

    revalidatePath("/app/proposals");
    revalidatePath(`/app/proposals/${id}`);
    return { ok: true, id };
  } catch (error) {
    console.error("Failed to update proposal", error);
    return { ok: false, error: "unknown" };
  }
}

/** Quick status change from the detail page (no full form). */
export async function setProposalStatus(id: string, status: ProposalStatusKey): Promise<ProposalActionResult> {
  const ctx = await getOrgContext();
  if (!ctx || !canUseScreen(ctx, "proposals")) return { ok: false, error: "unauthorized" };
  if (!PROPOSAL_STATUSES.includes(status)) return { ok: false, error: "invalid" };

  try {
    const db = tenantDb(ctx.organizationId);
    const current = await db.proposal.findFirst({ where: { id }, select: { sentAt: true, decidedAt: true, status: true, opportunityId: true } });
    if (!current) return { ok: false, error: "unknown" };

    const ts = statusTimestamps(status, current);
    const res = await db.proposal.updateMany({ where: { id }, data: { status, sentAt: ts.sentAt, decidedAt: ts.decidedAt } });
    if (res.count === 0) return { ok: false, error: "unknown" };

    // Automation: proposal accepted (on the transition), if tied to an opportunity.
    if (status === "ACCEPTED" && current.status !== "ACCEPTED" && current.opportunityId) {
      await runAutomations(ctx.organizationId, { type: "proposal_accepted", opportunityId: current.opportunityId }, ctx.user.name);
    }

    revalidatePath("/app/proposals");
    revalidatePath(`/app/proposals/${id}`);
    return { ok: true, id };
  } catch (error) {
    console.error("Failed to set proposal status", error);
    return { ok: false, error: "unknown" };
  }
}

export async function deleteProposal(id: string): Promise<{ ok: boolean }> {
  const ctx = await getOrgContext();
  if (!ctx || !canUseScreen(ctx, "proposals")) return { ok: false };

  try {
    const db = tenantDb(ctx.organizationId);
    // Drop attachment blobs before the rows cascade away (best-effort).
    const atts = await db.proposalAttachment.findMany({ where: { proposalId: id }, select: { url: true } });
    await Promise.all(atts.map((a) => deleteMedia(a.url).catch(() => {})));
    await db.proposal.deleteMany({ where: { id } });
    revalidatePath("/app/proposals");
    return { ok: true };
  } catch (error) {
    console.error("Failed to delete proposal", error);
    return { ok: false };
  }
}

/** Remove one attachment: delete the row and its blob. */
export async function deleteProposalAttachment(id: string): Promise<{ ok: boolean }> {
  const ctx = await getOrgContext();
  if (!ctx || !canUseScreen(ctx, "proposals")) return { ok: false };

  try {
    const db = tenantDb(ctx.organizationId);
    const att = await db.proposalAttachment.findFirst({ where: { id }, select: { url: true, proposalId: true } });
    if (!att) return { ok: false };
    await db.proposalAttachment.deleteMany({ where: { id } });
    await deleteMedia(att.url).catch(() => {});
    revalidatePath(`/app/proposals/${att.proposalId}`);
    return { ok: true };
  } catch (error) {
    console.error("Failed to delete proposal attachment", error);
    return { ok: false };
  }
}
