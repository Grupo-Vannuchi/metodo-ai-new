import { z } from "zod";
import { isDay } from "@/lib/obras/dates";
import { REQUEST_MAX_LINES } from "@/lib/supplies/purchase-request";

/** Typed on a phone: "2,5" or "2.5"; above 0, at most 3 decimals (the column is Decimal(14,3)). */
const quantity = z.preprocess(
  (v) => (typeof v === "string" ? v.trim().replace(",", ".") : v),
  z.coerce
    .number()
    .finite()
    .positive()
    .max(1_000_000_000)
    .refine((n) => Math.round(n * 1000) / 1000 === n),
);

export const requestLineSchema = z.object({
  description: z.string().trim().min(1).max(200),
  quantity,
  unit: z.string().trim().max(20).optional().default(""),
});

/** The request (§1). "From today on" for neededBy is the action's (it is checked only when the date changes). */
export const purchaseRequestSchema = z.object({
  title: z.string().trim().min(1).max(200),
  /** "" = no activity. */
  activityId: z.string().trim().max(64).optional().default(""),
  /** "" or a real day "AAAA-MM-DD". */
  neededBy: z
    .string()
    .trim()
    .refine((s) => s === "" || isDay(s))
    .optional()
    .default(""),
  notes: z.string().trim().max(1000).optional().default(""),
  items: z.array(requestLineSchema).min(1).max(REQUEST_MAX_LINES),
});

export type PurchaseRequestData = z.output<typeof purchaseRequestSchema>;

/** What the form holds and sends (the quantity as typed). */
export type RequestFormValues = {
  title: string;
  activityId: string;
  neededBy: string;
  notes: string;
  items: { description: string; quantity: string; unit: string }[];
};

export const EMPTY_REQUEST: RequestFormValues = {
  title: "",
  activityId: "",
  neededBy: "",
  notes: "",
  items: [{ description: "", quantity: "1", unit: "" }],
};

/** The edit form from what is stored. */
export function requestFormValues(r: {
  title: string;
  activityId: string | null;
  neededBy: string | null;
  notes: string | null;
  items: { description: string; quantity: number; unit: string | null }[];
}): RequestFormValues {
  return {
    title: r.title,
    activityId: r.activityId ?? "",
    neededBy: r.neededBy ?? "",
    notes: r.notes ?? "",
    items: r.items.map((i) => ({ description: i.description, quantity: String(i.quantity), unit: i.unit ?? "" })),
  };
}

/** "Gerar compra" (§2): the marked lines, no repeats, and the supplier (optional, as today). */
export const generatePurchaseSchema = z.object({
  lineIds: z
    .array(z.string().trim().min(1).max(64))
    .min(1)
    .max(REQUEST_MAX_LINES)
    .refine((ids) => new Set(ids).size === ids.length),
  supplierId: z.string().trim().max(64).optional().default(""),
});

/** The reason of a refusal or a closing (§1). */
export const requestReasonSchema = z.string().trim().min(3).max(1000);
