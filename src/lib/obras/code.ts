/**
 * Obra code "0001/26": sequential per company and Brasília year, like the purchase order. The next number is the
 * highest of the year + 1 (not a count). The @@unique([organizationId, code]) refuses a race; createObra tries again.
 * Pure: check:obras imports it.
 */
const CODE_RE = /^(\d+)\/(\d{2})$/;

export function formatObraCode(seq: number, yy: string): string {
  return `${String(seq).padStart(4, "0")}/${yy}`;
}

export function nextObraCode(existing: readonly string[], yy: string): string {
  let max = 0;
  for (const code of existing) {
    const m = CODE_RE.exec(code);
    if (m && m[2] === yy) max = Math.max(max, Number(m[1]));
  }
  return formatObraCode(max + 1, yy);
}
