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
 *   which every customer's password reset depends on. The mass e-mail has its
 *   own monthly quota and domain rules; this is only for these one-off sends.
 *   Like every limiter here it lets the send through when Redis is down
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

  // The hour first: a burst is turned away without spending the day's allowance.
  const perHour = makeRateLimiter("tenant-email:hour", LIMITS.tenantEmailPerHour, HOUR);
  if (perHour && !(await perHour.limit(organizationId)).success) return { ok: false, error: "rate_limited" };
  const perDay = makeRateLimiter("tenant-email:day", LIMITS.tenantEmailPerDay, DAY);
  if (perDay && !(await perDay.limit(organizationId)).success) return { ok: false, error: "rate_limited" };

  return sendEmail({ to, subject: oneLine(input.subject), html: textToHtml(input.text), text: input.text });
}
