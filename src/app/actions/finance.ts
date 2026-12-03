"use server";

import { revalidatePath } from "next/cache";
import { getOrgContext, type OrgContext } from "@/lib/tenant";
import { tenantDb } from "@/lib/tenant-db";
import { canAccessScreen, canUseScreen } from "@/lib/access";
import { hasFeatureByModules } from "@/config/modules";
import { audit } from "@/lib/audit";
import { entrySchema, categorySchema, type EntryInput } from "@/lib/validations/finance";
import { editedLink, editedValue, ownRef } from "@/lib/queries/org-refs";

export type FinanceResult =
  | { ok: true; id?: string }
  | { ok: false; error: "unauthorized" | "forbidden" | "invalid" | "unknown" };

/** Finance is plan-gated (PLUS+) and screen-gated (access template). */
function denyReason(ctx: OrgContext): "forbidden" | null {
  if (!hasFeatureByModules(ctx.modules, "finance")) return "forbidden";
  if (!canAccessScreen(ctx, "finance")) return "forbidden";
  return null;
}

/** Map a validated entry form into Prisma write data. */
function entryData(input: EntryInput) {
  const settledAt =
    input.status === "SETTLED"
      ? input.settledAt
        ? new Date(input.settledAt)
        : new Date()
      : null; // pending entries are not realized
  return {
    type: input.type,
    description: input.description,
    amount: input.amount,
    status: input.status,
    dueDate: new Date(input.dueDate),
    settledAt,
    method: input.method || null,
    notes: input.notes || null,
  };
}

type EntryLinks = {
  categoryId: string | null;
  contactId: string | null;
  companyId: string | null;
  opportunityId: string | null;
  obraId: string | null;
};

/**
 * The links of a NEW entry: absent = null, another company's id = null (src/lib/queries/org-refs.ts). The obra
 * only with the Obras screen (`canObras`): without it, an obraId sent by hand counts as absent.
 */
async function newEntryLinks(organizationId: string, input: EntryInput, canObras: boolean): Promise<EntryLinks> {
  const [categoryId, contactId, companyId, opportunityId, obraId] = await Promise.all([
    ownRef(organizationId, "financeCategory", input.categoryId),
    ownRef(organizationId, "contact", input.contactId),
    ownRef(organizationId, "company", input.companyId),
    ownRef(organizationId, "opportunity", input.opportunityId),
    canObras ? ownRef(organizationId, "obra", input.obraId) : null,
  ]);
  return { categoryId, contactId, companyId, opportunityId, obraId };
}

/**
 * The links of an EDITED entry: the CRM fields are not in the form without the CRM module, and must stay; the
 * obra stays as it is without the Obras screen, whatever the form sends.
 */
async function editedEntryLinks(
  organizationId: string,
  formData: FormData,
  current: EntryLinks,
  canObras: boolean,
): Promise<EntryLinks> {
  const [categoryId, contactId, companyId, opportunityId, obraId] = await Promise.all([
    editedLink(organizationId, "financeCategory", formData, "categoryId", current.categoryId),
    editedLink(organizationId, "contact", formData, "contactId", current.contactId),
    editedLink(organizationId, "company", formData, "companyId", current.companyId),
    editedLink(organizationId, "opportunity", formData, "opportunityId", current.opportunityId),
    editedValue(organizationId, "obra", canObras && formData.has("obraId"), formData.get("obraId"), current.obraId),
  ]);
  return { categoryId, contactId, companyId, opportunityId, obraId };
}

function parse(formData: FormData) {
  return entrySchema.safeParse({
    type: formData.get("type"),
    description: formData.get("description"),
    amount: formData.get("amount"),
    status: formData.get("status") ?? "PENDING",
    dueDate: formData.get("dueDate"),
    // A field the form does not render (the CRM ones without the CRM module) arrives as null, which the optional
    // fields refuse: absent = undefined.
    settledAt: formData.get("settledAt") ?? undefined,
    method: formData.get("method") ?? undefined,
    categoryId: formData.get("categoryId") ?? undefined,
    contactId: formData.get("contactId") ?? undefined,
    companyId: formData.get("companyId") ?? undefined,
    opportunityId: formData.get("opportunityId") ?? undefined,
    obraId: formData.get("obraId") ?? undefined,
    notes: formData.get("notes") ?? undefined,
    // Absent when editing or for a settled entry; null breaks the numeric coerce.
    installments: formData.get("installments") ?? undefined,
  });
}

export async function createEntry(formData: FormData): Promise<FinanceResult> {
  const ctx = await getOrgContext();
  if (!ctx) return { ok: false, error: "unauthorized" };
  if (denyReason(ctx)) return { ok: false, error: "forbidden" };

  const parsed = parse(formData);
  if (!parsed.success) return { ok: false, error: "invalid" };

  const n = parsed.data.installments ?? 1;

  try {
    const base = {
      ...entryData(parsed.data),
      ...(await newEntryLinks(ctx.organizationId, parsed.data, canUseScreen(ctx, "obras"))),
    };

    // Installments: split the total into N monthly pending entries.
    if (n > 1) {
      const cents = Math.round(parsed.data.amount * 100);
      const per = Math.floor(cents / n);
      const remainder = cents - per * n;
      const groupId = crypto.randomUUID();
      const due = new Date(parsed.data.dueDate);
      const rows = Array.from({ length: n }, (_, i) => ({
        organizationId: ctx.organizationId,
        createdById: ctx.userId,
        type: base.type,
        description: `${base.description} (${i + 1}/${n})`,
        amount: (per + (i === n - 1 ? remainder : 0)) / 100,
        status: "PENDING" as const,
        dueDate: new Date(due.getFullYear(), due.getMonth() + i, due.getDate()),
        settledAt: null,
        method: base.method,
        categoryId: base.categoryId,
        contactId: base.contactId,
        companyId: base.companyId,
        opportunityId: base.opportunityId,
        obraId: base.obraId,
        notes: base.notes,
        installmentGroupId: groupId,
        installmentNo: i + 1,
        installmentTotal: n,
      }));
      await tenantDb(ctx.organizationId).financeEntry.createMany({ data: rows });
      await audit(ctx, {
        action: "finance.entry.created",
        entity: "FinanceEntry",
        meta: { type: parsed.data.type, amount: parsed.data.amount, installments: n },
      });
      revalidatePath("/app/finance");
      return { ok: true };
    }

    const e = await tenantDb(ctx.organizationId).financeEntry.create({
      data: { organizationId: ctx.organizationId, createdById: ctx.userId, ...base },
      select: { id: true },
    });
    await audit(ctx, {
      action: "finance.entry.created",
      entity: "FinanceEntry",
      entityId: e.id,
      meta: { type: parsed.data.type, amount: parsed.data.amount, status: parsed.data.status },
    });
    revalidatePath("/app/finance");
    return { ok: true, id: e.id };
  } catch (error) {
    console.error("Failed to create entry", error);
    return { ok: false, error: "unknown" };
  }
}

export async function updateEntry(id: string, formData: FormData): Promise<FinanceResult> {
  const ctx = await getOrgContext();
  if (!ctx) return { ok: false, error: "unauthorized" };
  if (denyReason(ctx)) return { ok: false, error: "forbidden" };

  const parsed = parse(formData);
  if (!parsed.success) return { ok: false, error: "invalid" };

  try {
    const db = tenantDb(ctx.organizationId);
    const current = await db.financeEntry.findFirst({
      where: { id },
      select: { categoryId: true, contactId: true, companyId: true, opportunityId: true, obraId: true },
    });
    if (!current) return { ok: false, error: "invalid" };
    // A link the form does not carry stays (the screen did not show it); see src/lib/queries/org-refs.ts.
    const data = {
      ...entryData(parsed.data),
      ...(await editedEntryLinks(ctx.organizationId, formData, current, canUseScreen(ctx, "obras"))),
    };
    await db.financeEntry.updateMany({ where: { id }, data });
    await audit(ctx, { action: "finance.entry.updated", entity: "FinanceEntry", entityId: id });
    revalidatePath("/app/finance");
    return { ok: true, id };
  } catch (error) {
    console.error("Failed to update entry", error);
    return { ok: false, error: "unknown" };
  }
}

export async function deleteEntry(id: string): Promise<FinanceResult> {
  const ctx = await getOrgContext();
  if (!ctx) return { ok: false, error: "unauthorized" };
  if (denyReason(ctx)) return { ok: false, error: "forbidden" };
  try {
    await tenantDb(ctx.organizationId).financeEntry.deleteMany({ where: { id } });
    await audit(ctx, { action: "finance.entry.deleted", entity: "FinanceEntry", entityId: id });
    revalidatePath("/app/finance");
    return { ok: true };
  } catch (error) {
    console.error("Failed to delete entry", error);
    return { ok: false, error: "unknown" };
  }
}

/** Quick toggle realized/pending from the list. */
export async function settleEntry(id: string, settled: boolean): Promise<FinanceResult> {
  const ctx = await getOrgContext();
  if (!ctx) return { ok: false, error: "unauthorized" };
  if (denyReason(ctx)) return { ok: false, error: "forbidden" };
  try {
    await tenantDb(ctx.organizationId).financeEntry.updateMany({
      where: { id },
      data: { status: settled ? "SETTLED" : "PENDING", settledAt: settled ? new Date() : null },
    });
    await audit(ctx, {
      action: settled ? "finance.entry.settled" : "finance.entry.reopened",
      entity: "FinanceEntry",
      entityId: id,
    });
    revalidatePath("/app/finance");
    return { ok: true };
  } catch (error) {
    console.error("Failed to settle entry", error);
    return { ok: false, error: "unknown" };
  }
}

export async function createFinanceCategory(name: string, type: string): Promise<FinanceResult> {
  const ctx = await getOrgContext();
  if (!ctx) return { ok: false, error: "unauthorized" };
  if (denyReason(ctx)) return { ok: false, error: "forbidden" };

  const parsed = categorySchema.safeParse({ name, type });
  if (!parsed.success) return { ok: false, error: "invalid" };
  try {
    const c = await tenantDb(ctx.organizationId).financeCategory.create({
      data: { organizationId: ctx.organizationId, name: parsed.data.name, type: parsed.data.type },
      select: { id: true },
    });
    revalidatePath("/app/finance");
    return { ok: true, id: c.id };
  } catch (error) {
    // Unique (org,type,name) collision → treat as invalid (already exists).
    console.error("Failed to create category", error);
    return { ok: false, error: "invalid" };
  }
}
