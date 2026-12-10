/**
 * Self-check of the opportunity code (src/lib/crm/opportunity-code.ts): no database, network or `.env`.
 *
 * Covers: the code "0007/26" (4 digits, more when the number passes 9999, and the two-digit year) and the Brasília
 * year that numbers it (the server runs in UTC: from 21:00 on 31/12 it is already the next year in UTC). The numbering
 * per funnel, the lock and the batch need the real Postgres: npm run check:opp-code:db.
 *
 * Run: npm run check:opp-code
 */
import assert from "node:assert/strict";
import { opportunityCode } from "../src/lib/crm/opportunity-code";
import { brasiliaYear } from "../src/lib/obras/dates";

const cases: { name: string; fn: () => void }[] = [
  {
    name: "the code has 4 digits and the two-digit year",
    fn: () => {
      assert.equal(opportunityCode(7, 2026), "0007/26");
      assert.equal(opportunityCode(629, 2026), "0629/26");
      assert.equal(opportunityCode(12345, 2027), "12345/27");
    },
  },
  {
    name: "the year is Brasília's, not UTC's",
    fn: () => {
      // 20:30 in Brasília on 31/12: still 2026, though UTC is past midnight.
      assert.equal(brasiliaYear(new Date("2026-12-31T23:30:00Z")), 2026);
      assert.equal(brasiliaYear(new Date("2027-01-01T02:59:00Z")), 2026);
      assert.equal(brasiliaYear(new Date("2027-01-01T03:00:00Z")), 2027);
    },
  },
];

for (const c of cases) {
  c.fn();
  console.log(`  ✓ ${c.name}`);
}
console.log(`\n✅ Opportunity code: ${cases.length} checks passed.`);
