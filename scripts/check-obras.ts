/**
 * Self-check for the pure parts of the Obras module: no database, network or `.env`.
 *
 * Covers: the Brasília calendar day and year (the server runs in UTC; at 22:00 in Brasília it is already the next
 * day in UTC), the value stored for a date-only column (UTC midnight of the day) and how it is shown, the days
 * since the start, the obra code "0001/26" (highest of the year + 1), the form validation and which modules the
 * Loja offers (a preview module only to the companies allowed, never inside a package).
 *
 * Run: npm run check:obras
 */
import assert from "node:assert/strict";
import { brasiliaDay, brasiliaYear2, isDay, dayToDate, dateToDay, formatDay, daysSince } from "../src/lib/obras/dates";
import { formatObraCode, nextObraCode } from "../src/lib/obras/code";
import { obraSchema } from "../src/lib/validations/obra";
import { MODULES, MODULE_BY_ID, MODULE_PRESETS, isModuleOffered, monthlyTotal } from "../src/config/modules";

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

check("22:00 in Brasília on 01/12 is still 01/12 (already 02/12 in UTC)", () => {
  const now = new Date("2026-12-02T01:00:00Z");
  assert.equal(brasiliaDay(now), "2026-12-01");
  assert.equal(dayToDate(brasiliaDay(now)).toISOString(), "2026-12-01T00:00:00.000Z");
});

check("the year of the code follows Brasília on New Year's Eve", () => {
  assert.equal(brasiliaYear2(new Date("2027-01-01T02:30:00Z")), "26");
  assert.equal(brasiliaYear2(new Date("2027-01-01T03:00:00Z")), "27");
});

check("isDay accepts real calendar days only", () => {
  assert.equal(isDay("2026-12-01"), true);
  assert.equal(isDay("2028-02-29"), true);
  assert.equal(isDay("2026-02-29"), false);
  assert.equal(isDay("2026-13-01"), false);
  assert.equal(isDay("01/12/2026"), false);
  assert.equal(isDay(""), false);
  assert.throws(() => dayToDate("2026-02-30"));
});

check("a stored day reads back and shows without shifting a day", () => {
  const d = dayToDate("2026-12-01");
  assert.equal(dateToDay(d), "2026-12-01");
  assert.equal(formatDay(d), "01/12/2026");
  assert.equal(formatDay(null), "—");
});

check("days since the start are counted in Brasília", () => {
  assert.equal(daysSince(dayToDate("2026-11-28"), new Date("2026-12-02T01:00:00Z")), 3);
  assert.equal(daysSince(dayToDate("2026-12-01"), new Date("2026-12-01T12:00:00Z")), 0);
  assert.equal(daysSince(dayToDate("2026-12-05"), new Date("2026-12-01T12:00:00Z")), null);
  assert.equal(daysSince(null), null);
});

check("obra code: highest of the year + 1; other years and odd codes are ignored", () => {
  assert.equal(formatObraCode(1, "26"), "0001/26");
  assert.equal(nextObraCode([], "26"), "0001/26");
  assert.equal(nextObraCode(["0001/26", "0003/26", "0007/25", "abc", "12/26x"], "26"), "0004/26");
  assert.equal(nextObraCode(["9999/26"], "26"), "10000/26");
});

check("validation: the name is the only required field", () => {
  assert.equal(obraSchema.safeParse({ name: "Residencial Aurora" }).success, true);
  assert.equal(obraSchema.safeParse({ name: "   " }).success, false);
  assert.equal(obraSchema.safeParse({ name: "x".repeat(161) }).success, false);
});

check("validation: dates, hours, UF, value and status", () => {
  const ok = (v: object) => obraSchema.safeParse({ name: "Obra", ...v }).success;
  assert.equal(ok({ startDate: "2026-12-01", endDate: "2027-06-30" }), true);
  assert.equal(ok({ startDate: "2026-12-01", endDate: "2026-12-01" }), true);
  assert.equal(ok({ startDate: "2026-12-01", endDate: "2026-11-30" }), false);
  assert.equal(ok({ startDate: "2026-02-30" }), false);
  assert.equal(ok({ startDate: "", endDate: "" }), true);
  assert.equal(ok({ workStart: "07:00", workEnd: "17:00" }), true);
  assert.equal(ok({ workStart: "25:00" }), false);
  assert.equal(ok({ uf: "SP" }), true);
  assert.equal(ok({ uf: "SPX" }), false);
  assert.equal(ok({ contractValue: 1500000.5 }), true);
  assert.equal(ok({ contractValue: -1 }), false);
  assert.equal(ok({ contractValue: null }), true);
  assert.equal(ok({ status: "ARCHIVED" }), true);
  assert.equal(ok({ status: "DELETED" }), false);
});

check("a preview module is offered only to the companies allowed; the others to everyone", () => {
  assert.equal(MODULE_BY_ID.obras.preview, true);
  assert.equal(isModuleOffered(MODULE_BY_ID.obras, false), false);
  assert.equal(isModuleOffered(MODULE_BY_ID.obras, true), true);
  for (const m of MODULES.filter((x) => x.id !== "obras")) assert.equal(isModuleOffered(m, false), true, m.id);
});

check("no package carries a preview module; Completo = every finished module, at the same price", () => {
  for (const p of MODULE_PRESETS) {
    for (const id of p.modules) assert.notEqual(MODULE_BY_ID[id].preview, true, `${p.id}: ${id}`);
  }
  const completo = MODULE_PRESETS.find((p) => p.id === "completo")!;
  const finished = MODULES.filter((m) => !m.preview);
  assert.deepEqual([...completo.modules].sort(), finished.map((m) => m.id).sort());
  // R$ 602 on 01/12/2026 (the 9 finished modules): Obras must not raise it on the site, the Loja or the onboarding.
  assert.equal(monthlyTotal(completo.modules), finished.reduce((sum, m) => sum + m.priceMonthly, 0));
});

console.log(`\n${passed} verificações do módulo Obras passaram.`);
