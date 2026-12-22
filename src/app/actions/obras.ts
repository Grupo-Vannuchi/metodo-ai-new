"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { getOrgContext, hasRole } from "@/lib/tenant";
import { canUseScreen } from "@/lib/access";
import { tenantDb } from "@/lib/tenant-db";
import { prisma } from "@/lib/prisma";
import { deleteMedia } from "@/lib/storage/blob";
import { obraSchema, type ObraInput, type ObraParsed } from "@/lib/validations/obra";
import { nextObraCode } from "@/lib/obras/code";
import { brasiliaYear2, dayToDate } from "@/lib/obras/dates";
import { geocodeAddress } from "@/lib/obras/geocode";
import { needsGeocode, sameGeoAddress, type GeoAddress } from "@/lib/obras/geo";
import { budgetScheduleSource, insertObraWithSchedule, type BudgetScheduleSource } from "@/lib/budget/obra";
import { updateObraRow } from "@/lib/obras/obra-update";

export type ObraActionResult =
  | { ok: true; id: string }
  | {
      ok: false;
      error:
        | "unauthorized"
        | "forbidden"
        | "invalid"
        | "not_found"
        | "unknown"
        | "not_approved"
        | "limit"
        | "too_large"
        | "mismatch"
        | "has_contract";
    };

const orNull = (s?: string | null) => (s && s.trim() ? s.trim() : null);

const isUniqueViolation = (e: unknown) =>
  typeof e === "object" && e !== null && "code" in e && (e as { code?: unknown }).code === "P2002";

/** Screen first (guide 04), then the role: creating and editing an obra is OWNER/ADMIN (spec §1). */
async function adminContext() {
  const ctx = await getOrgContext();
  if (!ctx || !canUseScreen(ctx, "obras")) return { error: "unauthorized" as const };
  if (!hasRole(ctx.role, "ADMIN")) return { error: "forbidden" as const };
  return { ctx };
}

type Refs = {
  companyId: string | null;
  contactId: string | null;
  opportunityId: string | null;
  technicalLeadId: string | null;
  foremanId: string | null;
};

/**
 * Every NEW id the form sends is checked against the company before saving (spec §2): client, contact and
 * opportunity through tenantDb; technical lead and foreman must be members. Null when any of them is not this
 * company's, so the action answers "invalid" without telling whether the record exists elsewhere. An id equal to the
 * one the obra already has (`stored`, on edit) passes as is: it was checked when saved, and the person may have left
 * the company or the client may have been removed since; editing anything else must not fail because of it.
 */
async function resolveRefs(organizationId: string, v: ObraParsed, stored?: Refs): Promise<Refs | null> {
  const refs: Refs = {
    companyId: orNull(v.companyId),
    contactId: orNull(v.contactId),
    opportunityId: orNull(v.opportunityId),
    technicalLeadId: orNull(v.technicalLeadId),
    foremanId: orNull(v.foremanId),
  };
  const isNew = (k: keyof Refs) => refs[k] !== null && refs[k] !== (stored?.[k] ?? null);
  const db = tenantDb(organizationId);
  const people = (["technicalLeadId", "foremanId"] as const).filter(isNew).map((k) => refs[k] as string);
  const [company, contact, opportunity, members] = await Promise.all([
    isNew("companyId") ? db.company.findFirst({ where: { id: refs.companyId! }, select: { id: true } }) : true,
    isNew("contactId") ? db.contact.findFirst({ where: { id: refs.contactId! }, select: { id: true } }) : true,
    isNew("opportunityId")
      ? db.opportunity.findFirst({ where: { id: refs.opportunityId! }, select: { id: true } })
      : true,
    people.length > 0
      ? prisma.membership.findMany({ where: { organizationId, userId: { in: people } }, select: { userId: true } })
      : [],
  ]);
  if (!company || !contact || !opportunity) return null;
  const memberIds = new Set(members.map((m) => m.userId));
  if (people.some((id) => !memberIds.has(id))) return null;
  return refs;
}

/** The fields both create and update write (the origin and the status are handled by each action). */
function toData(v: ObraParsed) {
  return {
    name: v.name.trim(),
    artNumber: orNull(v.artNumber),
    zip: orNull(v.zip),
    street: orNull(v.street),
    number: orNull(v.number),
    complement: orNull(v.complement),
    neighborhood: orNull(v.neighborhood),
    city: orNull(v.city),
    uf: orNull(v.uf)?.toUpperCase() ?? null,
    startDate: v.startDate ? dayToDate(v.startDate) : null,
    endDate: v.endDate ? dayToDate(v.endDate) : null,
    workStart: orNull(v.workStart),
    workEnd: orNull(v.workEnd),
    contractValue: v.contractValue == null ? null : Math.round(v.contractValue * 100) / 100,
    notes: orNull(v.notes),
  };
}

/** The address fields the map uses, as saved (toData already trimmed them and uppercased the UF). */
function geoOf(d: ReturnType<typeof toData>): GeoAddress {
  return { zip: d.zip, street: d.street, number: d.number, city: d.city, uf: d.uf };
}

/**
 * After the response (saving never waits for a third party, spec §7): look up the coordinates and write them only if
 * the obra still has this same address, so a save made in between wins. Any failure leaves the obra without a map;
 * the next save tries again (needsGeocode).
 */
function geocodeLater(organizationId: string, obraId: string, a: GeoAddress) {
  after(async () => {
    try {
      const p = await geocodeAddress(a);
      if (!p) return;
      await tenantDb(organizationId).obra.updateMany({
        where: { id: obraId, zip: a.zip, street: a.street, number: a.number, city: a.city, uf: a.uf },
        data: { latitude: p.lat, longitude: p.lng },
      });
    } catch (error) {
      console.error("[obras] geocode failed", error instanceof Error ? error.name : "error");
    }
  });
}

/**
 * New obra, always ACTIVE, with the next code of the Brasília year (a new try when two creations race). With
 * `fromBudget` (plan 7e, D7), from an approved budget version: the obra and its schedule in one transaction.
 */
export async function createObra(
  input: ObraInput,
  fromBudget?: { versionId: string; level: number },
): Promise<ObraActionResult> {
  const gate = await adminContext();
  if (!gate.ctx) return { ok: false, error: gate.error };
  const { ctx } = gate;
  const parsed = obraSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  // Plan 7e (D7, A6): from an approved budget version, the obra and its schedule in one transaction. The budget's
  // screen too; the version, the level and the items are read and checked here, before a code is taken (a refusal
  // makes no obra). Without it, nothing below changes.
  let schedule: BudgetScheduleSource | null = null;
  if (fromBudget !== undefined) {
    if (!canUseScreen(ctx, "orcamentos")) return { ok: false, error: "unauthorized" };
    const versionId = (fromBudget as { versionId?: unknown } | null)?.versionId;
    if (typeof versionId !== "string" || versionId.length === 0 || versionId.length > 64) return { ok: false, error: "invalid" };
    try {
      const src = await budgetScheduleSource(ctx.organizationId, versionId, (fromBudget as { level?: unknown }).level);
      if (!src.ok) return { ok: false, error: src.error };
      schedule = src.source;
    } catch (error) {
      console.error("[obras] create from budget failed", error);
      return { ok: false, error: "unknown" };
    }
  }

  try {
    const org = ctx.organizationId;
    const refs = await resolveRefs(org, parsed.data);
    if (!refs) return { ok: false, error: "invalid" };
    const db = tenantDb(org);
    const data = toData(parsed.data);
    const yy = brasiliaYear2();
    for (let attempt = 0; attempt < 3; attempt++) {
      const codes = await db.obra.findMany({ where: { code: { endsWith: `/${yy}` } }, select: { code: true } });
      try {
        const row = {
          organizationId: org,
          code: nextObraCode(
            codes.map((c) => c.code),
            yy,
          ),
          status: "ACTIVE" as const,
          createdById: ctx.userId,
          ...refs,
          ...data,
        };
        const obra = schedule
          ? await insertObraWithSchedule(org, row, schedule)
          : await db.obra.create({ data: row, select: { id: true } });
        const geo = geoOf(data);
        if (needsGeocode(null, geo)) geocodeLater(org, obra.id, geo);
        revalidatePath("/app/obras");
        if (schedule) revalidatePath(`/app/orcamentos/${schedule.budgetId}`);
        return { ok: true, id: obra.id };
      } catch (error) {
        if (!isUniqueViolation(error)) throw error;
      }
    }
    return { ok: false, error: "unknown" };
  } catch (error) {
    console.error("[obras] create failed", error);
    return { ok: false, error: "unknown" };
  }
}

/** Edit an obra (status included: archiving is status ARCHIVED; an obra is never deleted). The origin stays. */
export async function updateObra(id: string, input: ObraInput): Promise<ObraActionResult> {
  const gate = await adminContext();
  if (!gate.ctx) return { ok: false, error: gate.error };
  const { ctx } = gate;
  const parsed = obraSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };

  try {
    const org = ctx.organizationId;
    const db = tenantDb(org);
    const current = await db.obra.findFirst({
      where: { id },
      select: {
        id: true,
        companyId: true,
        contactId: true,
        opportunityId: true,
        technicalLeadId: true,
        foremanId: true,
        zip: true,
        street: true,
        number: true,
        city: true,
        uf: true,
        latitude: true,
        longitude: true,
      },
    });
    if (!current) return { ok: false, error: "not_found" };
    const refs = await resolveRefs(org, { ...parsed.data, opportunityId: undefined }, current);
    if (!refs) return { ok: false, error: "invalid" };
    const data = toData(parsed.data);
    const geo = geoOf(data);
    // A new address takes the old point off at once; the new one comes after the response.
    const moved = !sameGeoAddress(current, geo);
    // Contratos §4.2: under the contract's lock; with a contract, its value is not this form's.
    const saved = await updateObraRow(org, current.id, {
      companyId: refs.companyId,
      contactId: refs.contactId,
      technicalLeadId: refs.technicalLeadId,
      foremanId: refs.foremanId,
      ...data,
      ...(moved ? { latitude: null, longitude: null } : {}),
      ...(parsed.data.status ? { status: parsed.data.status } : {}),
    });
    if (saved !== "ok") return { ok: false, error: saved };
    if (needsGeocode(current, geo)) geocodeLater(org, id, geo);
    revalidatePath("/app/obras");
    revalidatePath(`/app/obras/${id}`);
    return { ok: true, id };
  } catch (error) {
    console.error("[obras] update failed", error);
    return { ok: false, error: "unknown" };
  }
}

/** Delete a document of an obra, for real (row first, then the file): by whoever sent it, or ADMIN+ (spec §6). */
export async function deleteObraDocument(
  fileId: string,
): Promise<{ ok: true } | { ok: false; error: "unauthorized" | "forbidden" | "not_found" | "unknown" }> {
  const ctx = await getOrgContext();
  if (!ctx || !canUseScreen(ctx, "obras")) return { ok: false, error: "unauthorized" };

  try {
    const db = tenantDb(ctx.organizationId);
    const file = await db.obraFile.findFirst({
      where: { id: fileId, kind: "DOCUMENT" },
      select: { url: true, obraId: true, uploadedById: true },
    });
    if (!file) return { ok: false, error: "not_found" };
    if (file.uploadedById !== ctx.userId && !hasRole(ctx.role, "ADMIN")) return { ok: false, error: "forbidden" };
    await db.obraFile.deleteMany({ where: { id: fileId } });
    await deleteMedia(file.url).catch(() => {});
    revalidatePath(`/app/obras/${file.obraId}`);
    return { ok: true };
  } catch (error) {
    console.error("[obras] delete document failed", error);
    return { ok: false, error: "unknown" };
  }
}
