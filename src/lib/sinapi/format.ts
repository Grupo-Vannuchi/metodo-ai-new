/** "10/2026" of a SINAPI month (`@db.Date`, day 1 at UTC midnight), read in UTC so it never shifts a month. */
export function formatSinapiMonth(d: Date): string {
  return `${String(d.getUTCMonth() + 1).padStart(2, "0")}/${d.getUTCFullYear()}`;
}
