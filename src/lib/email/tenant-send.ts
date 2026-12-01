import "server-only";
import { tenantDb } from "@/lib/tenant-db";
import { makeRateLimiter } from "@/lib/ratelimit";
import { LIMITS } from "@/config/limits";
import { isValidEmail, normalizeEmail } from "@/lib/email-broadcast/normalize";
import { escapeHtml } from "@/lib/email-broadcast/render";
import { sendEmail, type SendEmailResult } from "@/lib/email/send";

/**
 * E-mail the platform sends ON BEHALF OF a company, through the product's own
 * sender (EMAIL_FROM, the same one as password resets and invitations): the
 * automations' "send e-mail" action and the AI assistant's send_email. The text
 * is the company's (free text), so before it leaves:
 *
 * - the address must be valid, and not in the company's suppression list
 *   (bounced, complained, unsubscribed) nor belong to an opted-out contact
 *   (LGPD) — the same exclusions as the mass e-mail;
 * - a per-company ceiling (LIMITS.tenantEmailPerHour / PerDay) holds, so a
 *   looping rule or a misused assistant can't burn the sender's reputation,
 *   which every customer's password reset depends on; and a ceiling across all
 *   companies (tenantEmailAllPerHour / PerDay), because each new account brings
 *   a new company with its own allowance: it is the sender that needs a cap.
 *   Password resets and invitations don't pass here, so the cap never blocks a
 *   sign-in. A cap that is hit is logged (`[tenant-email] limit:`, with the
 *   company id, never the address): it is the abuse signal. The mass e-mail has
 *   its own monthly quota and domain rules; this is only for these one-off
 *   sends. Like every limiter here it lets the send through when Redis is down
 *   (src/lib/ratelimit.ts);
 * - the body is plain text, escaped into HTML (one paragraph per line), so a
 *   contact name or a typed "<a href>" can't become markup in our name.
 */

export type TenantEmailResult = SendEmailResult | { ok: false; error: "invalid" | "suppressed" | "rate_limited" };

const HOUR = 3600;
const DAY = 86_400;

/** Plain text → the e-mail's HTML: escaped, one paragraph per non-empty line. */
export function textToHtml(text: string): string {
  return text
    .split(/\r?\n+/)
    .filter((line) => line.trim())
    .map((line) => `<p>${escapeHtml(line)}</p>`)
    .join("");
}

/** A subject is one line (no CR/LF) of at most 200 characters. */
function oneLine(subject: string): string {
  return subject.replace(/[\r\n]+/g, " ").trim().slice(0, 200);
}

export async function sendTenantEmail(
  organizationId: string,
  input: { to: string; subject: string; text: string },
): Promise<TenantEmailResult> {
  const to = normalizeEmail(input.to);
  if (!isValidEmail(to)) return { ok: false, error: "invalid" };

  const db = tenantDb(organizationId);
  const [suppressed, optedOut] = await Promise.all([
    db.emailSuppression.findFirst({ where: { email: to }, select: { id: true } }),
    // Contacts may hold "Fulano@…": case-insensitive. ILIKE treats "_" and "%" as wildcards, which can
    // only over-match an opted-out contact, i.e. skip a send — the safe side.
    db.contact.findFirst({ where: { optedOut: true, email: { equals: to, mode: "insensitive" } }, select: { id: true } }),
  ]);
  if (suppressed || optedOut) return { ok: false, error: "suppressed" };

  // The company's own limits first (a company over them doesn't spend the shared cap), and in each pair the
  // hour before the day (a burst doesn't spend the day's allowance).
  const limits = [
    { scope: "tenant-email:hour", limit: LIMITS.tenantEmailPerHour, window: HOUR, id: organizationId },
    { scope: "tenant-email:day", limit: LIMITS.tenantEmailPerDay, window: DAY, id: organizationId },
    { scope: "tenant-email:all-hour", limit: LIMITS.tenantEmailAllPerHour, window: HOUR, id: "all" },
    { scope: "tenant-email:all-day", limit: LIMITS.tenantEmailAllPerDay, window: DAY, id: "all" },
  ];
  for (const l of limits) {
    const limiter = makeRateLimiter(l.scope, l.limit, l.window);
    if (limiter && !(await limiter.limit(l.id)).success) {
      console.warn("[tenant-email] limit:", l.scope, organizationId);
      return { ok: false, error: "rate_limited" };
    }
  }

  return sendEmail({ to, subject: oneLine(input.subject), html: textToHtml(input.text), text: input.text });
}
