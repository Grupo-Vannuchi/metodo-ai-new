import "server-only";
import { env } from "@/lib/env";
import { LIMITS } from "@/config/limits";

/**
 * How many WhatsApp numbers (Evolution + official) a company may connect. ONLY place that reads
 * WHATSAPP_UNLIMITED_NUMBERS_ORG_IDS: the companies listed there (the Vannuchi group, chosen in the hPanel) have no
 * limit; every other company gets LIMITS.whatsappNumbersLimit. The three ways to connect a number ask here: the quick
 * connect in Conversas (connectWhatsapp), Conexões (createConnection) and the official number (connectCloudNumber).
 * Numbers already connected never drop; only new ones above the limit are refused.
 */
export function whatsappNumbersLimitFor(organizationId: string): number | null {
  const unlimited = (env.WHATSAPP_UNLIMITED_NUMBERS_ORG_IDS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return unlimited.includes(organizationId) ? null : LIMITS.whatsappNumbersLimit;
}
