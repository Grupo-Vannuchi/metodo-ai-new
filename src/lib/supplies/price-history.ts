/**
 * The price history of a catalog item (etapa 3 §4), without a table: the purchase lines linked to the item
 * (`itemId`) in a purchase approved onward. Pure, without "server-only": check:obras imports it, and the purchase
 * form takes its types.
 */
import type { Prisma } from "@prisma/client";
import { brasiliaDayStart, isDay } from "@/lib/obras/dates";
import { PURCHASE_PRICED_STATUSES } from "@/lib/supplies/purchase-status";

/** Lines shown on the prices screen; the summary covers the whole period. */
export const PRICE_ROWS_SHOWN = 200;
/** Prices shown under a line of the purchase form. */
export const PRICE_HINTS = 3;

const DAY_MS = 86_400_000;

/** Newest approval first; within one purchase, the newest line. The first line is "the last price". */
export const PRICE_ORDER: Prisma.PurchaseOrderItemOrderByWithRelationInput[] = [
  { purchaseOrder: { approvedAt: { sort: "desc", nulls: "last" } } },
  { id: "desc" },
];

export type PriceFilter = { itemId: string; from: string | null; to: string | null; supplierId: string | null };
export type PricePeriod = { from: string | null; to: string | null };
export type PriceSummary = { last: number; min: number; max: number; count: number };
/** One price under a line of the purchase form: the Brasília day of the approval, the supplier and the price. */
export type PriceHint = { day: string | null; supplier: string | null; unitPrice: number };

const dayOrNull = (v: unknown): string | null => (typeof v === "string" && isDay(v) ? v : null);

/** The period from `?de=&ate=`: a real day or nothing (anything else is ignored); reversed days are swapped. */
export function pricePeriod(de: unknown, ate: unknown): PricePeriod {
  const from = dayOrNull(de);
  const to = dayOrNull(ate);
  return from && to && from > to ? { from: to, to: from } : { from, to };
}

/**
 * The purchase lines that are prices paid: this item, priced above 0, in a purchase APPROVED onward, approved inside
 * the period (Brasília days, both included) and from the supplier when given. A line at 0 never counts: a gift, or a
 * price forgotten on a purchase generated from a request (5b), would be "the lowest" forever. The company goes on the
 * line and on the purchase (guia 03: a relation filter carries `organizationId` too).
 */
export function priceLinesWhere(organizationId: string, f: PriceFilter): Prisma.PurchaseOrderItemWhereInput {
  const approvedAt: Prisma.DateTimeNullableFilter = {
    ...(f.from ? { gte: brasiliaDayStart(f.from) } : {}),
    ...(f.to ? { lt: new Date(brasiliaDayStart(f.to).getTime() + DAY_MS) } : {}),
  };
  return {
    organizationId,
    itemId: f.itemId,
    unitPrice: { gt: 0 },
    purchaseOrder: {
      is: {
        organizationId,
        status: { in: PURCHASE_PRICED_STATUSES },
        ...(f.from || f.to ? { approvedAt } : {}),
        ...(f.supplierId ? { supplierId: f.supplierId } : {}),
      },
    },
  };
}

/**
 * The summary of the screen: the last price (the first line in PRICE_ORDER) and the lowest, the highest and the
 * count of the whole period (an aggregate with the same filter, so lines beyond the 200 shown count too).
 */
export function priceSummary(
  last: number | undefined,
  agg: { count: number; min: number | null; max: number | null },
): PriceSummary | null {
  if (last === undefined || agg.count === 0 || agg.min == null || agg.max == null) return null;
  return { last, min: agg.min, max: agg.max, count: agg.count };
}
