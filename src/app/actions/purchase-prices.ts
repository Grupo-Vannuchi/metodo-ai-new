"use server";

import { getOrgContext } from "@/lib/tenant";
import { canUseScreen } from "@/lib/access";
import { recentItemPrices } from "@/lib/queries/purchase-prices";
import type { PriceHint } from "@/lib/supplies/price-history";

export type PriceHintsResult = { ok: true; hints: PriceHint[] } | { ok: false; error: "unauthorized" | "invalid" };

const isId = (s: unknown): s is string => typeof s === "string" && s.length > 0 && s.length <= 64;

/**
 * The last 3 prices paid for a catalog item (etapa 3 §4), shown under a line of the purchase form. Read only, for the
 * supplies screen (canUseScreen checks the module too). Another company's item reads as no price at all.
 */
export async function itemRecentPrices(itemId: string): Promise<PriceHintsResult> {
  const ctx = await getOrgContext();
  if (!ctx || !canUseScreen(ctx, "supplies")) return { ok: false, error: "unauthorized" };
  if (!isId(itemId)) return { ok: false, error: "invalid" };
  return { ok: true, hints: await recentItemPrices(ctx.organizationId, itemId) };
}
