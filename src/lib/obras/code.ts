/**
 * Codes "0001/26": sequential per company and Brasília year. The next number is the highest of the year + 1, never a
 * count: a deleted row (a purchase draft, say) must not make a number come back. The obra, the purchase request and
 * the purchase use it; each table has @@unique([organizationId, code]), and its action tries again on a race.
 * Pure: check:obras imports it.
 */
const CODE_RE = /^(\d+)\/(\d{2})$/;

export function formatObraCode(seq: number, yy: string): string {
  return `${String(seq).padStart(4, "0")}/${yy}`;
}

/** The next code of year `yy` among `existing`; other years and odd codes are ignored. */
export function nextYearCode(existing: readonly string[], yy: string): string {
  let max = 0;
  for (const code of existing) {
    const m = CODE_RE.exec(code);
    if (m && m[2] === yy) max = Math.max(max, Number(m[1]));
  }
  return formatObraCode(max + 1, yy);
}

/** The obra's code (the name its callers already use). */
export function nextObraCode(existing: readonly string[], yy: string): string {
  return nextYearCode(existing, yy);
}
