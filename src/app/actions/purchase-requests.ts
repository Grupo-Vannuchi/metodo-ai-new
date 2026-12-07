"use server";

import { revalidatePath } from "next/cache";
import type { PurchaseRequestStatus } from "@prisma/client";
import { getOrgContext, hasRole } from "@/lib/tenant";
import { canUseScreen } from "@/lib/access";
import { hasModule } from "@/config/modules";
import { tenantDb, type TenantDb } from "@/lib/tenant-db";
import { transition } from "@/lib/status/transition";
import { brasiliaDay, brasiliaYear2, dateToDay, dayToDate } from "@/lib/obras/dates";
import { nextYearCode } from "@/lib/obras/code";
import { buildSchedule } from "@/lib/obras/schedule";
import { lockObraSchedule, readActivityRecords } from "@/lib/queries/obra-activities";
import { boughtLineIds, lockPurchaseRequest } from "@/lib/queries/purchase-requests";
import { nextPurchaseCode } from "@/lib/queries/purchases";
import { membersWithScreen } from "@/lib/queries/purchase-approvals";
import { purchaseLineText, requestAllows } from "@/lib/supplies/purchase-request";
import {
  generatePurchaseSchema,
  purchaseRequestSchema,
  requestReasonSchema,
  type PurchaseRequestData,
  type RequestFormValues,
} from "@/lib/validations/purchase-request";

export type RequestError =
  | "unauthorized"
  | "forbidden"
  | "invalid"
  | "not_found"
  | "closed"
  | "activity"
  | "state"
  | "conflict"
  | "unknown";
export type RequestResult = { ok: true; id: string } | { ok: false; error: RequestError };

const fail = (error: RequestError) => ({ ok: false as const, error });
const isId = (s: unknown): s is string => typeof s === "string" && s.length > 0 && s.length <= 64;
const isUniqueViolation = (e: unknown) =>
  typeof e === "object" && e !== null && "code" in e && (e as { code?: unknown }).code === "P2002";

type Ctx = NonNullable<Awaited<ReturnType<typeof getOrgContext>>>;

/** The obra side (§1): the Obras screen, with the company having Suprimentos (decision 2 of the spec). */
async function obrasSide(): Promise<Ctx | null> {
  const ctx = await getOrgContext();
  return ctx && canUseScreen(ctx, "obras") && hasModule(ctx.modules, "supplies") ? ctx : null;
}

/** The Suprimentos side (§2): the supplies screen (canUseScreen checks the module too). */
async function suppliesSide(): Promise<Ctx | null> {
  const ctx = await getOrgContext();
  return ctx && canUseScreen(ctx, "supplies") ? ctx : null;
}

const mayChange = (ctx: Ctx, createdById: string | null) => createdById === ctx.userId || hasRole(ctx.role, "ADMIN");

function revalidateRequest(obraId: string, id: string) {
  revalidatePath(`/app/obras/${obraId}`);
  revalidatePath(`/app/obras/${obraId}/requests/${id}`);
  revalidatePath("/app/supplies/requests");
  revalidatePath(`/app/supplies/requests/${id}`);
}

type Tx = Pick<TenantDb, "purchaseRequest" | "purchaseOrderItem">;

/** The request as stored, read AFTER its lock (§1), with which of its lines are in a purchase. */
async function readUnderLock(tx: Tx, org: string, id: string) {
  const r = await tx.purchaseRequest.findFirst({
    where: { id, organizationId: org },
    select: {
      id: true,
      code: true,
      title: true,
      status: true,
      version: true,
      obraId: true,
      createdById: true,
      items: {
        where: { organizationId: org },
        orderBy: { position: "asc" },
        select: { id: true, description: true, quantity: true, unit: true },
      },
    },
  });
  if (!r) return null;
  const bought = await boughtLineIds(
    tx,
    org,
    r.items.map((i) => i.id),
  );
  return { ...r, bought, counts: { bought: bought.size, total: r.items.length } };
}

/** An activity WITH dates of this obra (§1), from the schedule read under the obra's lock (as saveRdo). */
async function isRequestActivity(tx: Pick<TenantDb, "obraActivity">, org: string, obraId: string, activityId: string) {
  const rows = buildSchedule(await readActivityRecords(tx, org, obraId), brasiliaDay());
  return rows.some((r) => r.id === activityId && r.kind === "activity");
}

/** The lines as stored; organizationId by hand (nested create and createMany in a transaction, guide 03). */
function requestLines(org: string, d: PurchaseRequestData) {
  return d.items.map((it, i) => ({
    organizationId: org,
    position: i + 1,
    description: it.description,
    quantity: it.quantity,
    unit: it.unit || null,
  }));
}

type Notice =
  | "PURCHASE_REQUEST_NEW"
  | "PURCHASE_REQUEST_FULFILLED"
  | "PURCHASE_REQUEST_REFUSED"
  | "PURCHASE_REQUEST_CLOSED";

/**
 * Notices in the bell (§1): a new request → the members with the supplies screen; fulfilled, refused or closed → the
 * author, while they still have the Obras screen (the link opens the obra's page) and the company has Obras. Never the
 * person who acted. A failure here never undoes the change.
 */
async function notify(
  ctx: Ctx,
  type: Notice,
  r: { id: string; code: string; title: string; obraId: string; createdById: string | null },
  reason = "",
) {
  try {
    const org = ctx.organizationId;
    const toSupplies = type === "PURCHASE_REQUEST_NEW";
    if (!toSupplies && !hasModule(ctx.modules, "obras")) return;
    const members = await membersWithScreen(org, toSupplies ? "supplies" : "obras");
    const eligible = members.map((m) => m.userId);
    const users = (toSupplies ? eligible : eligible.filter((u) => u === r.createdById)).filter((u) => u !== ctx.userId);
    if (users.length === 0) return;
    await tenantDb(org).notification.createMany({
      data: users.map((userId) => ({
        organizationId: org,
        userId,
        type,
        data: { actor: ctx.user.name, title: `SC ${r.code} · ${r.title}`, ...(reason ? { name: reason } : {}) },
        link: toSupplies ? `/app/supplies/requests/${r.id}` : `/app/obras/${r.obraId}/requests/${r.id}`,
      })),
    });
  } catch (error) {
    console.error("[purchase-requests] notify failed", error);
  }
}

/**
 * A new request from the obra's page (§1), by anyone with the Obras screen while the obra is open. With an activity,
 * under the obra's lock (as saveRdo): the activity is checked in the schedule read after the lock, so it cannot become
 * a group or go away before the request is saved. The code is the highest of the Brasília year + 1, read under the
 * company's request-code lock (always the last lock); the @@unique and a new try outside the transaction (a P2002
 * aborts it) stay as the second net.
 */
export async function createPurchaseRequest(obraId: string, input: RequestFormValues): Promise<RequestResult> {
  const ctx = await obrasSide();
  if (!ctx) return fail("unauthorized");
  const parsed = purchaseRequestSchema.safeParse(input);
  if (!parsed.success || !isId(obraId)) return fail("invalid");
  const d = parsed.data;
  if (d.neededBy && d.neededBy < brasiliaDay()) return fail("invalid");
  const org = ctx.organizationId;
  const db = tenantDb(org);
  try {
    const obra = await db.obra.findFirst({ where: { id: obraId }, select: { id: true, status: true } });
    if (!obra) return fail("not_found");
    if (obra.status === "DONE" || obra.status === "ARCHIVED") return fail("closed");
    const yy = brasiliaYear2();
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const out = await db.$transaction(async (tx) => {
          if (d.activityId) {
            await lockObraSchedule(tx, org, obra.id);
            if (!(await isRequestActivity(tx, org, obra.id, d.activityId))) return fail("activity");
          }
          // The company's request-code lock, always LAST (after the obra's): two requests at once read the highest code
          // one after the other. The @@unique and this loop stay as the second net.
          await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtext(${`purchase_request_code:${org}`}))`;
          const codes = await tx.purchaseRequest.findMany({
            where: { organizationId: org, code: { endsWith: `/${yy}` } },
            select: { code: true },
          });
          const created = await tx.purchaseRequest.create({
            data: {
              organizationId: org,
              obraId: obra.id,
              activityId: d.activityId || null,
              code: nextYearCode(
                codes.map((c) => c.code),
                yy,
              ),
              title: d.title,
              neededBy: d.neededBy ? dayToDate(d.neededBy) : null,
              notes: d.notes || null,
              createdById: ctx.userId,
              items: { create: requestLines(org, d) },
            },
            select: { id: true, code: true },
          });
          return { ok: true as const, ...created };
        });
        if (!out.ok) return out;
        await notify(ctx, "PURCHASE_REQUEST_NEW", {
          id: out.id,
          code: out.code,
          title: d.title,
          obraId: obra.id,
          createdById: ctx.userId,
        });
        revalidateRequest(obra.id, out.id);
        return { ok: true, id: out.id };
      } catch (error) {
        if (!isUniqueViolation(error)) throw error;
      }
    }
    return fail("unknown");
  } catch (error) {
    console.error("[purchase-requests] create failed", error);
    return fail("unknown");
  }
}

/**
 * Edit (§1): the author or OWNER/ADMIN, while OPEN with no line in a purchase, and the obra open, with the version they
 * saw. The locks in the fixed order: the obra's (only with an activity) BEFORE the request's. "Preciso até" is checked
 * only when it changes: an old request still saves without touching its date. The lines are swapped whole (no line is
 * in a purchase, so no link is lost).
 */
export async function updatePurchaseRequest(
  id: string,
  input: RequestFormValues,
  version: number,
): Promise<RequestResult> {
  const ctx = await obrasSide();
  if (!ctx) return fail("unauthorized");
  const parsed = purchaseRequestSchema.safeParse(input);
  if (!parsed.success || !isId(id) || !Number.isInteger(version)) return fail("invalid");
  const d = parsed.data;
  const org = ctx.organizationId;
  const db = tenantDb(org);
  try {
    const found = await db.purchaseRequest.findFirst({
      where: { id },
      select: { obraId: true, createdById: true, neededBy: true },
    });
    if (!found) return fail("not_found");
    if (!mayChange(ctx, found.createdById)) return fail("forbidden");
    const obra = await db.obra.findFirst({ where: { id: found.obraId }, select: { status: true } });
    if (!obra || obra.status === "DONE" || obra.status === "ARCHIVED") return fail("closed");
    const before = found.neededBy ? dateToDay(found.neededBy) : "";
    if (d.neededBy && d.neededBy !== before && d.neededBy < brasiliaDay()) return fail("invalid");

    const out = await db.$transaction(async (tx) => {
      if (d.activityId) await lockObraSchedule(tx, org, found.obraId);
      await lockPurchaseRequest(tx, org, id);
      const cur = await readUnderLock(tx, org, id);
      if (!cur) return fail("not_found");
      if (!requestAllows("edit", cur.status, cur.counts)) return fail("state");
      if (cur.version !== version) return fail("conflict");
      if (d.activityId && !(await isRequestActivity(tx, org, found.obraId, d.activityId))) return fail("activity");
      const head = await tx.purchaseRequest.updateMany({
        where: { id, organizationId: org, status: "OPEN", version },
        data: {
          title: d.title,
          activityId: d.activityId || null,
          neededBy: d.neededBy ? dayToDate(d.neededBy) : null,
          notes: d.notes || null,
          version: { increment: 1 },
        },
      });
      if (head.count === 0) return fail("conflict");
      await tx.purchaseRequestItem.deleteMany({ where: { requestId: id, organizationId: org } });
      await tx.purchaseRequestItem.createMany({
        data: requestLines(org, d).map((l) => ({ ...l, requestId: id })),
      });
      return { ok: true as const, id };
    });
    if (out.ok) revalidateRequest(found.obraId, id);
    return out;
  } catch (error) {
    console.error("[purchase-requests] update failed", error);
    return fail("unknown");
  }
}

const MOVE_TO: Record<"cancel" | "refuse" | "close", PurchaseRequestStatus> = {
  cancel: "CANCELED",
  refuse: "REFUSED",
  close: "CLOSED",
};

/**
 * Cancel (the obra side: the author or OWNER/ADMIN), refuse and close (the supplies screen, with a reason): under the
 * request's lock, the state read after it, then transition() with the version the person saw (§1).
 */
async function moveRequest(
  ctx: Ctx,
  id: string,
  version: number,
  m: "cancel" | "refuse" | "close",
  reason: string | null,
): Promise<RequestResult> {
  const org = ctx.organizationId;
  const out = await tenantDb(org).$transaction(async (tx) => {
    await lockPurchaseRequest(tx, org, id);
    const cur = await readUnderLock(tx, org, id);
    if (!cur) return fail("not_found");
    if (m === "cancel" && !mayChange(ctx, cur.createdById)) return fail("forbidden");
    if (!requestAllows(m, cur.status, cur.counts)) return fail("state");
    const moved = await transition(tx, {
      organizationId: org,
      entity: "PurchaseRequest",
      id,
      from: "OPEN",
      to: MOVE_TO[m],
      userId: ctx.userId,
      note: reason,
      version,
    });
    return moved ? { ok: true as const, request: cur } : fail("conflict");
  });
  if (!out.ok) return out;
  revalidateRequest(out.request.obraId, id);
  if (m === "refuse") await notify(ctx, "PURCHASE_REQUEST_REFUSED", out.request, reason ?? "");
  if (m === "close") await notify(ctx, "PURCHASE_REQUEST_CLOSED", out.request, reason ?? "");
  return { ok: true, id };
}

/** Cancel (§1): the author or OWNER/ADMIN, while nothing was bought. Allowed with the obra closed (cleanup). */
export async function cancelPurchaseRequest(id: string, version: number): Promise<RequestResult> {
  const ctx = await obrasSide();
  if (!ctx) return fail("unauthorized");
  if (!isId(id) || !Number.isInteger(version)) return fail("invalid");
  try {
    return await moveRequest(ctx, id, version, "cancel", null);
  } catch (error) {
    console.error("[purchase-requests] cancel failed", error);
    return fail("unknown");
  }
}

/** Refuse (§1): the supplies screen, with a reason, while nothing was bought. The author is told. */
export async function refusePurchaseRequest(id: string, version: number, reason: string): Promise<RequestResult> {
  const ctx = await suppliesSide();
  if (!ctx) return fail("unauthorized");
  const note = requestReasonSchema.safeParse(reason);
  if (!note.success || !isId(id) || !Number.isInteger(version)) return fail("invalid");
  try {
    return await moveRequest(ctx, id, version, "refuse", note.data);
  } catch (error) {
    console.error("[purchase-requests] refuse failed", error);
    return fail("unknown");
  }
}

/** Close (§1, decision 8): the supplies screen, with a reason, when part of the lines was bought. The author is told. */
export async function closePurchaseRequest(id: string, version: number, reason: string): Promise<RequestResult> {
  const ctx = await suppliesSide();
  if (!ctx) return fail("unauthorized");
  const note = requestReasonSchema.safeParse(reason);
  if (!note.success || !isId(id) || !Number.isInteger(version)) return fail("invalid");
  try {
    return await moveRequest(ctx, id, version, "close", note.data);
  } catch (error) {
    console.error("[purchase-requests] close failed", error);
    return fail("unknown");
  }
}

/**
 * "Gerar compra" (§2): the marked lines of an OPEN request become a DRAFT purchase of the request's obra (copied here,
 * never from the client), price 0, each line pointing at its request line. Under the request's lock, the lines are
 * checked free AFTER it: two people at once → one wins, the other gets `conflict`; the @unique on requestItemId is the
 * second net. Returns the purchase's id (the screen opens its edit form, for the prices).
 */
export async function generatePurchaseOrder(
  requestId: string,
  input: { lineIds: string[]; supplierId: string },
): Promise<RequestResult> {
  const ctx = await suppliesSide();
  if (!ctx) return fail("unauthorized");
  const parsed = generatePurchaseSchema.safeParse(input);
  if (!parsed.success || !isId(requestId)) return fail("invalid");
  const org = ctx.organizationId;
  const db = tenantDb(org);
  try {
    let supplierId: string | null = null;
    if (parsed.data.supplierId) {
      const supplier = await db.supplier.findFirst({ where: { id: parsed.data.supplierId }, select: { id: true } });
      if (!supplier) return fail("invalid");
      supplierId = supplier.id;
    }
    const wanted = new Set(parsed.data.lineIds);
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const out = await db.$transaction(async (tx) => {
          await lockPurchaseRequest(tx, org, requestId);
          const cur = await readUnderLock(tx, org, requestId);
          if (!cur) return fail("not_found");
          if (!requestAllows("generate", cur.status, cur.counts)) return fail("state");
          const lines = cur.items.filter((i) => wanted.has(i.id));
          // A line that went away (an edit swapped the lines) or that is already in a purchase: someone acted first.
          if (lines.length !== wanted.size || lines.some((l) => cur.bought.has(l.id))) return fail("conflict");
          const po = await tx.purchaseOrder.create({
            data: {
              organizationId: org,
              code: await nextPurchaseCode(tx, org),
              supplierId,
              status: "DRAFT",
              obraId: cur.obraId,
              total: 0,
              createdById: ctx.userId,
            },
            select: { id: true },
          });
          await tx.purchaseOrderItem.createMany({
            data: lines.map((l, idx) => ({
              organizationId: org,
              purchaseOrderId: po.id,
              description: purchaseLineText(l.description, l.unit),
              quantity: l.quantity,
              unitPrice: 0,
              total: 0,
              order: idx,
              requestItemId: l.id,
            })),
          });
          return {
            ok: true as const,
            id: po.id,
            request: cur,
            fulfilled: cur.counts.bought + lines.length === cur.counts.total,
          };
        });
        if (!out.ok) return out;
        revalidateRequest(out.request.obraId, requestId);
        revalidatePath("/app/supplies/purchases");
        if (out.fulfilled) await notify(ctx, "PURCHASE_REQUEST_FULFILLED", out.request);
        return { ok: true, id: out.id };
      } catch (error) {
        // Second net only: the code lock (nextPurchaseCode) keeps two purchases from picking the same number, and the
        // request's lock keeps two generations apart. A P2002 here means one of them failed: the next try reads again.
        if (!isUniqueViolation(error)) throw error;
      }
    }
    return fail("conflict");
  } catch (error) {
    console.error("[purchase-requests] generate failed", error);
    return fail("unknown");
  }
}
