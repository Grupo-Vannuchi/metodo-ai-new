"use server";

import { revalidatePath } from "next/cache";
import { Prisma, type PurchaseOrderStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { orgHasFeature } from "@/lib/queries/modules";
import { getOrgContext } from "@/lib/tenant";
import { canUseScreen } from "@/lib/access";
import { tenantDb, type TenantDb } from "@/lib/tenant-db";
import { purchaseOrderSchema, receiveSchema, type PurchaseOrderInput } from "@/lib/validations/purchase";
import { editedValue, ownRef } from "@/lib/queries/org-refs";
import { transition } from "@/lib/status/transition";
import { getApprovalPolicy, supplyMembers, type SupplyMember } from "@/lib/queries/purchase-approvals";
import { nextPurchaseCode } from "@/lib/queries/purchases";
import { carryRequestLinks } from "@/lib/supplies/purchase-request";
import { resolveCostActivity } from "@/lib/queries/obra-activities";
import { activityStep } from "@/lib/obras/cost-activity";
import { brasiliaDay, dayToDate } from "@/lib/obras/dates";
import { closePartialPlan } from "@/lib/supplies/close-partial";
import { approvalDecision, approversToNotify, type ApprovalPolicyRule } from "@/lib/supplies/approval";
import {
  PURCHASE_CANCELABLE_STATUSES,
  PURCHASE_PENDING_STATUSES,
  PURCHASE_POSTABLE_STATUSES,
  PURCHASE_RECEIVABLE_STATUSES,
} from "@/lib/supplies/purchase-status";

const money = (n: number) => Math.round((Number(n) || 0) * 100) / 100;

type PurchaseError =
  | "unauthorized"
  | "invalid"
  | "unknown"
  | "state"
  | "nothing"
  | "conflict"
  | "forbidden"
  | "activity";
/** What the person must know after a move that worked (etapa 4 §5): the expense in Finance was left as it is. */
export type PurchaseWarning = "entry_kept" | "entry_not_adjusted";
export type PurchaseResult = { ok: true; id: string; warning?: PurchaseWarning } | { ok: false; error: PurchaseError };
const fail = (error: PurchaseError): PurchaseResult => ({ ok: false, error });

function revalidatePurchase(id: string) {
  revalidatePath("/app/supplies/purchases");
  revalidatePath(`/app/supplies/purchases/${id}`);
}

const s = (v?: string) => (v && v.trim() ? v.trim() : null);
const isUniqueViolation = (e: unknown) =>
  typeof e === "object" && e !== null && "code" in e && (e as { code?: unknown }).code === "P2002";

/** Keep only the ids that actually belong to the org, as a Set. */
async function validSupplier(db: TenantDb, id?: string): Promise<string | null> {
  const v = id?.trim();
  if (!v) return null;
  const row = await db.supplier.findFirst({ where: { id: v }, select: { id: true } });
  return row?.id ?? null;
}
async function validWarehouse(db: TenantDb, id?: string): Promise<string | null> {
  const v = id?.trim();
  if (!v) return null;
  const row = await db.warehouse.findFirst({ where: { id: v }, select: { id: true } });
  return row?.id ?? null;
}
async function validItemIds(db: TenantDb, ids: string[]): Promise<Set<string>> {
  const uniq = [...new Set(ids.filter(Boolean))];
  if (!uniq.length) return new Set();
  const rows = await db.supplyItem.findMany({ where: { id: { in: uniq } }, select: { id: true } });
  return new Set(rows.map((r) => r.id));
}

/** Build the nested line rows (org set explicitly — the extension skips nested creates). */
function lineRows(organizationId: string, input: PurchaseOrderInput, validItems: Set<string>) {
  return input.items.map((it, idx) => {
    const itemId = it.itemId && validItems.has(it.itemId) ? it.itemId : null;
    return {
      organizationId,
      itemId,
      description: it.description.trim(),
      quantity: it.quantity,
      unitPrice: it.unitPrice,
      total: Number((it.quantity * it.unitPrice).toFixed(2)),
      order: idx,
    };
  });
}

/**
 * Whether the purchase form sent a field. The form sends `obraId` and `activityId` (always strings) only when it
 * shows them (the Obras screen); a screen without them does not send the keys, and editing then keeps the stored
 * values (src/lib/queries/org-refs.ts).
 */
function sent(input: unknown, key: "obraId" | "activityId"): boolean {
  return typeof input === "object" && input !== null && Object.hasOwn(input, key);
}

function orderTotal(rows: { total: number }[]) {
  return Number(rows.reduce((sum, r) => sum + r.total, 0).toFixed(2));
}

export async function createPurchaseOrder(input: unknown): Promise<PurchaseResult> {
  const ctx = await getOrgContext();
  if (!ctx || !canUseScreen(ctx, "supplies")) return fail("unauthorized");
  const parsed = purchaseOrderSchema.safeParse(input);
  if (!parsed.success) return fail("invalid");
  const d = parsed.data;

  try {
    const db = tenantDb(ctx.organizationId);
    const [supplierId, warehouseId, validItems] = await Promise.all([
      validSupplier(db, d.supplierId),
      validWarehouse(db, d.warehouseId),
      validItemIds(db, d.items.map((i) => i.itemId ?? "")),
    ]);
    const rows = lineRows(ctx.organizationId, d, validItems);
    // The obra and its activity only with the Obras screen: without it, ids sent by hand count as absent.
    const canObras = canUseScreen(ctx, "obras");
    const obraId = canObras ? await ownRef(ctx.organizationId, "obra", d.obraId) : null;
    const wanted = canObras ? s(d.activityId) : null;
    const step = activityStep({ obraId, activityId: wanted }, null);
    if (step === "refuse") return fail("activity");

    // Etapa 3 (5b): the code is the highest of the Brasília year + 1, read under the company's code lock
    // (nextPurchaseCode, in this transaction), so two creations at once never pick the same number. The @@unique and
    // this loop stay as the second net; the retry is outside the transaction (a P2002 aborts it).
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const po = await db.$transaction(async (tx) => {
          // Etapa 4 §1: a new activity is checked under the obra's lock, taken BEFORE the code's (nextPurchaseCode).
          const activityId = await resolveCostActivity(tx, ctx.organizationId, step, obraId, wanted);
          if (activityId === false) return null;
          return tx.purchaseOrder.create({
            data: {
              organizationId: ctx.organizationId,
              code: await nextPurchaseCode(tx, ctx.organizationId),
              supplierId,
              warehouseId,
              status: "DRAFT",
              expectedAt: d.expectedAt ?? null,
              notes: s(d.notes),
              obraId,
              activityId,
              total: orderTotal(rows),
              createdById: ctx.userId,
              // lineRows already carries the organizationId (a nested create gets no injection).
              items: { create: rows },
            },
            select: { id: true },
          });
        });
        if (!po) return fail("activity");
        revalidatePath("/app/supplies/purchases");
        return { ok: true, id: po.id };
      } catch (e) {
        if (!isUniqueViolation(e)) throw e;
      }
    }
    return fail("unknown");
  } catch (e) {
    console.error("createPurchaseOrder failed", e);
    return fail("unknown");
  }
}

/**
 * Edit a draft (etapa 3 §3): the version the person saw goes with it. The header update is conditioned on DRAFT +
 * that version and adds 1, and only then are the lines swapped, in the same transaction: an edit racing a submission
 * either lands before it (the submission then gets `conflict`) or gets `conflict` itself. Never lines changed on a
 * purchase already sent. Each line keeps its request link by its own id (etapa 3 §2).
 */
export async function updatePurchaseOrder(id: string, input: unknown, version: number): Promise<PurchaseResult> {
  const ctx = await getOrgContext();
  if (!ctx || !canUseScreen(ctx, "supplies")) return fail("unauthorized");
  const parsed = purchaseOrderSchema.safeParse(input);
  if (!parsed.success || !Number.isInteger(version)) return fail("invalid");
  const d = parsed.data;
  const org = ctx.organizationId;

  try {
    const db = tenantDb(org);
    const po = await db.purchaseOrder.findFirst({
      where: { id },
      select: { status: true, obraId: true, activityId: true, version: true },
    });
    if (!po) return fail("unknown");
    if (po.status !== "DRAFT") return fail("state");
    if (po.version !== version) return fail("conflict");
    // Absent (or no Obras screen) keeps the obra; "" clears it; another id is checked against the company.
    const canObras = canUseScreen(ctx, "obras");
    const obraId = await editedValue(org, "obra", canObras && sent(input, "obraId"), d.obraId, po.obraId);
    // Etapa 4 §1: absent (or no Obras screen) keeps the activity; "" clears it.
    const wanted = canObras && sent(input, "activityId") ? s(d.activityId) : po.activityId;
    // Etapa 3 (5b) and etapa 4 §1: a purchase with lines from a request keeps the request's obra and activity (the
    // obra's Compras tab and the cost read them). Read before the transaction: outside "Gerar compra", which creates a
    // new purchase, the links only ever go away, so a purchase without them now never gains one meanwhile.
    if (obraId !== po.obraId || wanted !== po.activityId) {
      const linked = await db.purchaseOrderItem.count({
        where: { purchaseOrderId: id, organizationId: org, requestItemId: { not: null } },
      });
      if (linked > 0) return fail("invalid");
    }
    const step = activityStep({ obraId, activityId: wanted }, po);
    if (step === "refuse") return fail("activity");

    const [supplierId, warehouseId, validItems] = await Promise.all([
      validSupplier(db, d.supplierId),
      validWarehouse(db, d.warehouseId),
      validItemIds(db, d.items.map((i) => i.itemId ?? "")),
    ]);
    const rows = lineRows(org, d, validItems);

    const done = await db.$transaction(async (tx): Promise<"ok" | "conflict" | "activity"> => {
      // Etapa 4 §1: the obra's lock (only for a new activity) before the purchase's row (the update below).
      const activityId = await resolveCostActivity(tx, org, step, obraId, wanted);
      if (activityId === false) return "activity";
      const head = await tx.purchaseOrder.updateMany({
        where: { id, organizationId: org, status: "DRAFT", version },
        data: {
          supplierId,
          warehouseId,
          expectedAt: d.expectedAt ?? null,
          notes: s(d.notes),
          obraId,
          activityId,
          total: orderTotal(rows),
          version: { increment: 1 },
        },
      });
      if (head.count === 0) return "conflict";
      // Etapa 3 §2: the request links survive the edit. The old lines of THIS purchase, read here (after the
      // conditional update, so no other edit runs in between); each incoming line keeps the link of the old line with
      // its own id. A new line, or an id of another purchase, gets none: never a link from the client.
      const old = await tx.purchaseOrderItem.findMany({
        where: { purchaseOrderId: id, organizationId: org },
        select: { id: true, requestItemId: true },
      });
      const links = carryRequestLinks(old, d.items);
      await tx.purchaseOrderItem.deleteMany({ where: { purchaseOrderId: id, organizationId: org } });
      await tx.purchaseOrderItem.createMany({
        data: rows.map((r, i) => ({ ...r, purchaseOrderId: id, requestItemId: links[i] })),
      });
      return "ok";
    });
    if (done !== "ok") return fail(done);
    revalidatePurchase(id);
    return { ok: true, id };
  } catch (e) {
    console.error("updatePurchaseOrder failed", e);
    return fail("unknown");
  }
}

type PurchaseMove = "submit" | "approve" | "return" | "order" | "cancel";

/**
 * Notices (etapa 3 §3): submitted → the managers (no valid manager: the board; no policy: OWNER and ADMIN); sent on
 * to the board → the board; approved or returned → who submitted it (the last move to PENDING_MANAGER). Only members
 * with the supplies screen (they open the link), never the person who acted. A failure here never undoes the move.
 */
async function notifyPurchaseMove(
  db: TenantDb,
  org: string,
  n: {
    m: PurchaseMove;
    to: PurchaseOrderStatus;
    id: string;
    code: string | null;
    actor: { id: string; name: string };
    reason: string;
    policy: ApprovalPolicyRule | null;
    members: SupplyMember[];
  },
) {
  try {
    let users: string[] = [];
    let type: string | null = null;
    if (n.m === "submit") {
      users = approversToNotify(n.policy, n.members, "PENDING_MANAGER");
      type = "PURCHASE_SUBMITTED";
    } else if (n.m === "approve" && n.to === "PENDING_DIRECTOR") {
      users = approversToNotify(n.policy, n.members, "PENDING_DIRECTOR");
      type = "PURCHASE_TO_DIRECTOR";
    } else if (n.m === "approve" || n.m === "return") {
      const sent = await db.statusTransition.findFirst({
        where: { entity: "PurchaseOrder", entityId: n.id, to: "PENDING_MANAGER" },
        orderBy: { createdAt: "desc" },
        select: { userId: true },
      });
      const eligible = new Set(n.members.map((x) => x.userId));
      users = sent?.userId && eligible.has(sent.userId) ? [sent.userId] : [];
      type = n.m === "approve" ? "PURCHASE_APPROVED" : "PURCHASE_RETURNED";
    }
    users = [...new Set(users)].filter((u) => u !== n.actor.id);
    if (!type || users.length === 0) return;
    const kind = type;
    await db.notification.createMany({
      data: users.map((userId) => ({
        organizationId: org,
        userId,
        type: kind,
        data: { actor: n.actor.name, title: n.code ? `OC ${n.code}` : "OC", ...(n.reason ? { name: n.reason } : {}) },
        link: `/app/supplies/purchases/${n.id}`,
      })),
    });
  } catch (error) {
    console.error("[purchases] notify failed", error);
  }
}

/**
 * Every status change of a purchase goes through transition() (etapa 3 §3), with the version the person saw. Approve
 * and return ask approvalDecision() with the policy and the members of this moment; the limit is checked against the
 * stored total, which the version pins.
 */
async function move(id: string, m: PurchaseMove, version: number, note: unknown = ""): Promise<PurchaseResult> {
  const ctx = await getOrgContext();
  if (!ctx || !canUseScreen(ctx, "supplies")) return fail("unauthorized");
  if (!Number.isInteger(version)) return fail("invalid");
  const reason = typeof note === "string" ? note.trim() : "";
  if (m === "return" && (reason.length < 3 || reason.length > 1000)) return fail("invalid");
  const org = ctx.organizationId;
  const db = tenantDb(org);

  try {
    const po = await db.purchaseOrder.findFirst({
      where: { id },
      select: {
        status: true,
        version: true,
        total: true,
        code: true,
        financeEntryId: true,
        _count: { select: { items: { where: { organizationId: org } } } },
      },
    });
    if (!po) return fail("unknown");
    if (po.version !== version) return fail("conflict");
    const from = po.status;
    const total = Number(po.total);
    const usesPolicy = m === "submit" || m === "approve" || m === "return";
    const [policy, members] = usesPolicy
      ? await Promise.all([getApprovalPolicy(org), supplyMembers(org)])
      : [null, [] as SupplyMember[]];

    let to: PurchaseOrderStatus;
    let data: Prisma.PurchaseOrderUpdateManyMutationInput = {};
    let snapshot: Prisma.InputJsonValue | undefined;
    if (m === "submit") {
      if (from !== "DRAFT") return fail("state");
      // Nothing to approve: no lines, or a total of 0 (an approved purchase never changes price; the 5b creates them
      // at 0 from a request). Parecer do auditor sobre a789ace, nit a.
      if (po._count.items === 0 || total <= 0) return fail("nothing");
      to = "PENDING_MANAGER";
    } else if (m === "approve" || m === "return") {
      if (!PURCHASE_PENDING_STATUSES.includes(from)) return fail("state");
      const decision = approvalDecision(policy, members, ctx.userId, from, total);
      if (!decision.can) return fail("forbidden");
      if (m === "return") {
        to = "DRAFT";
      } else {
        to = decision.to;
        snapshot = { as: decision.as, total, limit: policy?.limit ?? null };
        if (to === "APPROVED") data = { approvedAt: new Date(), approvedById: ctx.userId };
      }
    } else if (m === "order") {
      if (from !== "APPROVED") return fail("state");
      to = "ORDERED";
      data = { orderedAt: new Date() };
    } else {
      if (!PURCHASE_CANCELABLE_STATUSES.includes(from)) return fail("state");
      to = "CANCELED";
    }

    const done = await db.$transaction(async (tx) => {
      const moved = await transition(tx, {
        organizationId: org,
        entity: "PurchaseOrder",
        id,
        from,
        to,
        userId: ctx.userId,
        note: m === "return" ? reason : null,
        snapshot,
        version,
        data,
      });
      // Etapa 3 §2: a canceled purchase gives its request lines back, in the same transaction (the request is
      // computed: it shows "Aberta" or "Em compra" again by itself).
      if (moved && to === "CANCELED") {
        await tx.purchaseOrderItem.updateMany({
          where: { purchaseOrderId: id, organizationId: org, requestItemId: { not: null } },
          data: { requestItemId: null },
        });
      }
      return moved;
    });
    if (!done) return fail("conflict");

    await notifyPurchaseMove(db, org, {
      m,
      to,
      id,
      code: po.code,
      actor: { id: ctx.userId, name: ctx.user.name },
      reason: m === "return" ? reason : "",
      policy,
      members,
    });
    revalidatePurchase(id);
    // Etapa 4 §5: a posted purchase canceled leaves its expense in Finance, where it still counts: the person is told.
    return m === "cancel" && po.financeEntryId ? { ok: true, id, warning: "entry_kept" } : { ok: true, id };
  } catch (e) {
    console.error(`[purchases] ${m} failed`, e);
    return fail("unknown");
  }
}

export async function submitPurchaseOrder(id: string, version: number): Promise<PurchaseResult> {
  return move(id, "submit", version);
}
export async function approvePurchaseOrder(id: string, version: number): Promise<PurchaseResult> {
  return move(id, "approve", version);
}
export async function returnPurchaseOrder(id: string, version: number, note: string): Promise<PurchaseResult> {
  return move(id, "return", version, note);
}
export async function orderPurchaseOrder(id: string, version: number): Promise<PurchaseResult> {
  return move(id, "order", version);
}
export async function cancelPurchaseOrder(id: string, version: number): Promise<PurchaseResult> {
  return move(id, "cancel", version);
}

/**
 * Receive quantities into stock. For each line, the received amount is clamped to
 * the remaining (ordered − already received). Lines linked to a stock-controlled
 * item post a StockMovement IN into the order's warehouse and refresh the item's
 * last cost; free lines just record the receipt. Status becomes RECEIVED when all
 * lines are complete, otherwise PARTIAL. With the version the person saw (etapa 3 §3).
 */
export async function receivePurchaseOrder(id: string, input: unknown, version: number): Promise<PurchaseResult> {
  const ctx = await getOrgContext();
  if (!ctx || !canUseScreen(ctx, "supplies")) return fail("unauthorized");
  const parsed = receiveSchema.safeParse(input);
  if (!parsed.success || !Number.isInteger(version)) return fail("invalid");
  const org = ctx.organizationId;

  try {
    const db = tenantDb(org);
    const po = await db.purchaseOrder.findFirst({
      where: { id },
      include: { items: { where: { organizationId: org } } },
    });
    if (!po) return fail("unknown");
    if (!PURCHASE_RECEIVABLE_STATUSES.includes(po.status)) return fail("state");
    if (po.version !== version) return fail("conflict");

    const byId = new Map(po.items.map((i) => [i.id, i]));
    const itemIds = po.items.map((i) => i.itemId).filter(Boolean) as string[];
    const stockItems = itemIds.length
      ? await db.supplyItem.findMany({ where: { id: { in: itemIds } }, select: { id: true, controlsStock: true } })
      : [];
    const controls = new Map(stockItems.map((s2) => [s2.id, s2.controlsStock]));

    const movements: {
      organizationId: string;
      itemId: string;
      warehouseId: string | null;
      type: "IN";
      qty: number;
      unitCost: number;
      reason: string;
      reference: string | null;
      createdById: string;
    }[] = [];
    const lineUpdates: { lineId: string; newReceived: number }[] = [];
    const costUpdates: { itemId: string; cost: number }[] = [];

    for (const { lineId, qty } of parsed.data.lines) {
      const line = byId.get(lineId);
      if (!line || qty <= 0) continue;
      const remaining = Number(line.quantity) - Number(line.receivedQty);
      const actual = Math.min(qty, Math.max(remaining, 0));
      if (actual <= 0) continue;

      lineUpdates.push({ lineId, newReceived: Number(line.receivedQty) + actual });
      if (line.itemId && controls.get(line.itemId)) {
        movements.push({
          organizationId: org,
          itemId: line.itemId,
          warehouseId: po.warehouseId,
          type: "IN",
          qty: actual,
          unitCost: Number(line.unitPrice),
          reason: "compra",
          reference: po.code,
          createdById: ctx.userId,
        });
        costUpdates.push({ itemId: line.itemId, cost: Number(line.unitPrice) });
      }
    }

    if (!lineUpdates.length) return fail("nothing");

    const fresh = po.items.map((i) => {
      const u = lineUpdates.find((x) => x.lineId === i.id);
      return { q: Number(i.quantity), r: u ? u.newReceived : Number(i.receivedQty) };
    });
    const allReceived = fresh.every((f) => f.r >= f.q);
    const anyReceived = fresh.some((f) => f.r > 0);
    const status: PurchaseOrderStatus = allReceived ? "RECEIVED" : anyReceived ? "PARTIAL" : po.status;

    // The lines above were computed from the version read; the first statement takes the row only if it is still that
    // version (and adds 1). A second receipt with the same version waits on the row, then finds version + 1 → conflict:
    // stock never gets the same goods twice (etapa 3 §3, ajuste 2).
    const done = await db.$transaction(async (tx) => {
      const head = await tx.purchaseOrder.updateMany({
        where: { id, organizationId: org, status: po.status, version },
        data: { status, receivedAt: allReceived ? new Date() : po.receivedAt, version: { increment: 1 } },
      });
      if (head.count === 0) return false;
      if (movements.length) await tx.stockMovement.createMany({ data: movements });
      for (const u of lineUpdates) {
        await tx.purchaseOrderItem.updateMany({
          where: { id: u.lineId, organizationId: org },
          data: { receivedQty: u.newReceived },
        });
      }
      for (const c of costUpdates) {
        await tx.supplyItem.updateMany({ where: { id: c.itemId, organizationId: org }, data: { lastCost: c.cost } });
      }
      if (status !== po.status) {
        await tx.statusTransition.create({
          data: {
            organizationId: org,
            entity: "PurchaseOrder",
            entityId: id,
            from: po.status,
            to: status,
            userId: ctx.userId,
          },
        });
      }
      return true;
    });
    if (!done) return fail("conflict");
    revalidatePurchase(id);
    revalidatePath("/app/supplies/stock");
    return { ok: true, id };
  } catch (e) {
    console.error("receivePurchaseOrder failed", e);
    return fail("unknown");
  }
}

/**
 * "Encerrar com o recebido" (etapa 4 §5): a PARTIAL purchase becomes RECEIVED with what arrived, by the supplies
 * screen, with a reason (3 to 1000) and the version the person saw. One transaction:
 * - the total and the lines are read first. Every change to them (receive, close) moves the version before it
 *   commits, so when the transition below takes the version given, they are still the ones of that version;
 * - transition() PARTIAL → RECEIVED, with the reason and, in the snapshot, the lines as they were;
 * - closePartialPlan: the lines with nothing received are deleted (their request lines are free again: the link lives
 *   on the purchase line), the ones received in part keep the quantity received, and the total is the sum;
 * - posted: the entry, read after the transition (the purchase's row is held), is corrected only while it is PENDING
 *   with the amount the purchase posted (the old total). Paid, or changed in Finance, it stays, with a warning: what is
 *   in Finance rules (§2). The purchase's row before the entry's, as posting and deleting the entry (guide 03).
 * Stock does not change: what arrived came in when received. No notice, as canceling.
 */
export async function closePartialPurchase(id: string, version: number, reason: unknown): Promise<PurchaseResult> {
  const ctx = await getOrgContext();
  if (!ctx || !canUseScreen(ctx, "supplies")) return fail("unauthorized");
  const note = typeof reason === "string" ? reason.trim() : "";
  if (!Number.isInteger(version) || note.length < 3 || note.length > 1000) return fail("invalid");
  const org = ctx.organizationId;
  const db = tenantDb(org);

  try {
    const po = await db.purchaseOrder.findFirst({ where: { id }, select: { status: true, version: true } });
    if (!po) return fail("unknown");
    if (po.status !== "PARTIAL") return fail("state");
    if (po.version !== version) return fail("conflict");

    const out = await db.$transaction(async (tx): Promise<PurchaseResult> => {
      const head = await tx.purchaseOrder.findFirst({ where: { id, organizationId: org }, select: { total: true } });
      if (!head) return fail("conflict");
      const lines = await tx.purchaseOrderItem.findMany({
        where: { purchaseOrderId: id, organizationId: org },
        orderBy: { order: "asc" },
        select: { id: true, quantity: true, receivedQty: true, unitPrice: true, total: true },
      });
      const before = lines.map((l) => ({
        id: l.id,
        quantity: Number(l.quantity),
        receivedQty: Number(l.receivedQty),
        unitPrice: Number(l.unitPrice),
        total: Number(l.total),
      }));
      const plan = closePartialPlan(before);
      if (!plan) return fail("state");
      const moved = await transition(tx, {
        organizationId: org,
        entity: "PurchaseOrder",
        id,
        from: "PARTIAL",
        to: "RECEIVED",
        userId: ctx.userId,
        note,
        version,
        snapshot: {
          lines: before.map((l) => ({ id: l.id, quantity: l.quantity, receivedQty: l.receivedQty, unitPrice: l.unitPrice })),
        },
        data: { total: plan.total, receivedAt: new Date() },
      });
      if (!moved) return fail("conflict");
      if (plan.drop.length > 0) {
        await tx.purchaseOrderItem.deleteMany({
          where: { id: { in: plan.drop }, purchaseOrderId: id, organizationId: org },
        });
      }
      for (const l of plan.shrink) {
        await tx.purchaseOrderItem.updateMany({
          where: { id: l.id, purchaseOrderId: id, organizationId: org },
          data: { quantity: l.quantity, total: l.total },
        });
      }
      const posted = await tx.purchaseOrder.findFirst({
        where: { id, organizationId: org },
        select: { financeEntryId: true },
      });
      if (!posted?.financeEntryId) return { ok: true, id };
      // A new total of 0 (only lines at 0 arrived) never turns the expense into 0: it stays, with the warning.
      const fixed =
        plan.total > 0
          ? await tx.financeEntry.updateMany({
              where: { id: posted.financeEntryId, organizationId: org, status: "PENDING", amount: head.total },
              data: { amount: plan.total },
            })
          : { count: 0 };
      return fixed.count > 0 ? { ok: true, id } : { ok: true, id, warning: "entry_not_adjusted" };
    });
    if (!out.ok) return out;
    revalidatePurchase(id);
    revalidatePath("/app/finance/entries");
    return out;
  } catch (e) {
    console.error("closePartialPurchase failed", e);
    return fail("unknown");
  }
}

/**
 * Post the order to the finance ledger as a payable (EXPENSE / PENDING), once. Raw prisma with the company explicit
 * (it crosses into Finance). The transaction starts by taking the purchase only if it still has the version seen, no
 * entry yet and a postable status (and adds 1), so two clicks never create two entries (etapa 3 §3, ajuste 2).
 */
export async function postPurchaseToFinance(id: string, version: number): Promise<PurchaseResult> {
  const ctx = await getOrgContext();
  if (!ctx || !canUseScreen(ctx, "supplies")) return fail("unauthorized");
  if (!Number.isInteger(version)) return fail("invalid");
  const org = ctx.organizationId;

  try {
    const po = await prisma.purchaseOrder.findFirst({
      where: { id, organizationId: org },
      select: {
        id: true,
        code: true,
        status: true,
        total: true,
        supplierId: true,
        expectedAt: true,
        financeEntryId: true,
        obraId: true,
        activityId: true,
        version: true,
      },
    });
    if (!po) return fail("unknown");
    if (po.financeEntryId || !PURCHASE_POSTABLE_STATUSES.includes(po.status)) return fail("state");
    if (po.version !== version) return fail("conflict");
    const amount = money(Number(po.total));
    if (amount <= 0) return fail("nothing");
    if (!(await orgHasFeature(org, "finance"))) return fail("unknown");

    const supplier = po.supplierId
      ? await prisma.supplier.findFirst({ where: { id: po.supplierId, organizationId: org }, select: { name: true } })
      : null;
    const label = po.code ? `Compra OC ${po.code}` : "Compra";
    const description = supplier?.name ? `${label} — ${supplier.name}` : label;

    const done = await prisma.$transaction(async (tx) => {
      const head = await tx.purchaseOrder.updateMany({
        where: {
          id: po.id,
          organizationId: org,
          version,
          financeEntryId: null,
          status: { in: PURCHASE_POSTABLE_STATUSES },
        },
        data: { version: { increment: 1 } },
      });
      if (head.count === 0) return false;
      const entry = await tx.financeEntry.create({
        data: {
          organizationId: org,
          type: "EXPENSE",
          description,
          amount,
          status: "PENDING",
          // Without an expected date: today in Brasília, stored as a day (UTC midnight) like a form's.
          dueDate: po.expectedAt ?? dayToDate(brasiliaDay()),
          purchaseOrderId: po.id,
          // The expense belongs to the purchase's obra (checked when the purchase was saved).
          obraId: po.obraId,
          // And its activity (etapa 4 §1): checked when the purchase was saved, or the request's.
          activityId: po.activityId,
          createdById: ctx.userId,
        },
        select: { id: true },
      });
      await tx.purchaseOrder.updateMany({
        where: { id: po.id, organizationId: org },
        data: { financeEntryId: entry.id },
      });
      return true;
    });
    if (!done) return fail("conflict");

    revalidatePurchase(id);
    revalidatePath("/app/finance/entries");
    return { ok: true, id };
  } catch (e) {
    console.error("postPurchaseToFinance failed", e);
    return fail("unknown");
  }
}

/** Delete a draft or a canceled purchase. One conditional statement: racing a submission, only one of the two wins. */
export async function deletePurchaseOrder(id: string): Promise<{ ok: boolean }> {
  const ctx = await getOrgContext();
  if (!ctx || !canUseScreen(ctx, "supplies")) return { ok: false };
  try {
    const res = await tenantDb(ctx.organizationId).purchaseOrder.deleteMany({
      where: { id, status: { in: ["DRAFT", "CANCELED"] } },
    });
    if (res.count === 0) return { ok: false };
    revalidatePath("/app/supplies/purchases");
    return { ok: true };
  } catch (e) {
    console.error("deletePurchaseOrder failed", e);
    return { ok: false };
  }
}
