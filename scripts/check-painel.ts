/**
 * Self-check of the dashboard package's pure parts: the Brasília day (src/lib/obras/dates.ts), the period of the URL
 * (src/lib/dashboard-range.ts), who owns the opportunity's Valor (src/lib/crm/value-from-product.ts), the closed list's
 * page and address (src/lib/crm/closed-list.ts) and the client's city (src/lib/crm/company-city.ts).
 * No database, network or `.env`. Runs with TZ=UTC, like the production server.
 *
 * Run: npm run check:painel
 */
import assert from "node:assert/strict";
import { brasiliaDayEnd, brasiliaDayInterval, brasiliaDayRange } from "../src/lib/obras/dates";
import { instantFilter, presetRange, resolveDashboardPeriod } from "../src/lib/dashboard-range";
import { initialValueState, valueFromProduct, valueFromTyping } from "../src/lib/crm/value-from-product";
import { companyCity } from "../src/lib/crm/company-city";
import { CLOSED_PAGE_SIZE, closedListHref, parsePage } from "../src/lib/crm/closed-list";

process.env.TZ = "UTC";

const iso = (d: Date | undefined) => d?.toISOString();
const NOW = new Date("2026-12-09T15:00:00Z"); // 12:00 of 09/12/2026 in Brasília

const cases: { name: string; fn: () => void }[] = [
  {
    name: "a Brasília day ends at 00:00 of the next day in Brasília (03:00Z), exclusive",
    fn: () => {
      assert.equal(iso(brasiliaDayEnd("2026-12-09")), "2026-12-10T03:00:00.000Z");
      assert.equal(iso(brasiliaDayEnd("2026-12-31")), "2027-01-01T03:00:00.000Z");
      assert.throws(() => brasiliaDayEnd("2026-02-31"));
    },
  },
  {
    name: "brasiliaDayInterval: the whole 'to' day counts; null unless both days are real and from <= to",
    fn: () => {
      const r = brasiliaDayInterval("2026-12-01", "2026-12-09");
      assert.equal(iso(r?.gte), "2026-12-01T03:00:00.000Z");
      assert.equal(iso(r?.lt), "2026-12-10T03:00:00.000Z");
      const one = brasiliaDayInterval("2026-12-09", "2026-12-09");
      assert.equal(iso(one?.gte), "2026-12-09T03:00:00.000Z");
      assert.equal(iso(one?.lt), "2026-12-10T03:00:00.000Z");
      assert.equal(iso(brasiliaDayInterval("2028-02-29", "2028-02-29")?.lt), "2028-03-01T03:00:00.000Z");
      assert.equal(brasiliaDayInterval("2026-12-09", "2026-12-01"), null, "from > to");
      assert.equal(brasiliaDayInterval("2026-02-29", "2026-03-01"), null, "29/02 of a common year");
      assert.equal(brasiliaDayInterval("2026-02-01", "2026-02-31"), null, "31/02");
      assert.equal(brasiliaDayInterval("2026-12-01", null), null, "one side");
      assert.equal(brasiliaDayInterval(undefined, "2026-12-01"), null, "one side");
      assert.equal(brasiliaDayInterval("", ""), null, "empty");
      assert.equal(brasiliaDayInterval("abc", "2026-12-01"), null, "garbage");
    },
  },
  {
    name: "brasiliaDayRange (the CRM board) gives the same output as before: lte = the day's last millisecond",
    fn: () => {
      const r = brasiliaDayRange("2026-12-01", "2026-12-09");
      assert.equal(iso(r.gte), "2026-12-01T03:00:00.000Z");
      assert.equal(iso(r.lte), "2026-12-10T02:59:59.999Z");
      assert.deepEqual(Object.keys(brasiliaDayRange("2026-12-01", null)), ["gte"]);
      assert.equal(iso(brasiliaDayRange(null, "2026-12-09").lte), "2026-12-10T02:59:59.999Z");
      assert.deepEqual(brasiliaDayRange("2026-02-31", "x"), {});
    },
  },
  {
    name: "the fixed buttons keep today's rule: Brasília month and year, 30 rolling days, all time",
    fn: () => {
      assert.equal(iso(presetRange("MONTH", NOW).gte), "2026-12-01T03:00:00.000Z");
      assert.equal(iso(presetRange("YEAR", NOW).gte), "2026-01-01T03:00:00.000Z");
      assert.equal(iso(presetRange("30D", NOW).gte), "2026-11-09T15:00:00.000Z");
      assert.deepEqual(presetRange("ALL", NOW), {});
      for (const p of ["MONTH", "30D", "YEAR", "ALL"] as const) assert.equal(presetRange(p, NOW).lt, undefined);
      // 23:30 of 31/03 in Brasília is already April in UTC: still March.
      assert.equal(iso(presetRange("MONTH", new Date("2025-04-01T02:30:00Z")).gte), "2025-03-01T03:00:00.000Z");
    },
  },
  {
    name: "precedence: from/to decide when present; an invalid pair falls back to the screen's default, never to period",
    fn: () => {
      const custom = resolveDashboardPeriod({ from: "2026-12-01", to: "2026-12-09" }, "MONTH", NOW);
      assert.equal(custom.kind, "CUSTOM");
      assert.equal(custom.from, "2026-12-01");
      assert.equal(iso(custom.range.lt), "2026-12-10T03:00:00.000Z");
      const both = resolveDashboardPeriod({ period: "YEAR", from: "2026-12-01", to: "2026-12-09" }, "MONTH", NOW);
      assert.equal(both.kind, "CUSTOM", "from/to win over period");
      for (const bad of [
        { period: "YEAR", from: "2026-12-01" },
        { period: "YEAR", to: "2026-12-09" },
        { period: "YEAR", from: "2026-12-09", to: "2026-12-01" },
        { period: "YEAR", from: "2026-02-31", to: "2026-03-01" },
        { period: "YEAR", from: "", to: "" },
        { period: "YEAR", from: ["2026-12-01", "2026-12-02"], to: "2026-12-09" },
      ]) {
        const r = resolveDashboardPeriod(bad, "MONTH", NOW);
        assert.equal(r.kind, "MONTH", `invalid pair falls back to MONTH, not YEAR: ${JSON.stringify(bad)}`);
        assert.equal(r.from, null);
        assert.equal(iso(r.range.gte), "2026-12-01T03:00:00.000Z");
      }
      assert.equal(resolveDashboardPeriod({ from: "2026-12-09", to: "2026-12-01" }, "ALL", NOW).kind, "ALL");
    },
  },
  {
    name: "without from/to, period decides; unknown or missing falls back",
    fn: () => {
      assert.equal(resolveDashboardPeriod({ period: "YEAR" }, "MONTH", NOW).kind, "YEAR");
      assert.equal(resolveDashboardPeriod({ period: "30D" }, "MONTH", NOW).kind, "30D");
      assert.equal(resolveDashboardPeriod({ period: "ALL" }, "MONTH", NOW).kind, "ALL");
      assert.equal(resolveDashboardPeriod({ period: "WEEK" }, "MONTH", NOW).kind, "MONTH");
      assert.equal(resolveDashboardPeriod({}, "MONTH", NOW).kind, "MONTH");
      assert.equal(resolveDashboardPeriod({}, "ALL", NOW).kind, "ALL");
      assert.deepEqual(resolveDashboardPeriod({}, "ALL", NOW).range, {});
    },
  },
  {
    name: "instantFilter: only the sides that exist; undefined for all time",
    fn: () => {
      assert.equal(instantFilter({}), undefined);
      const gte = new Date("2026-12-01T03:00:00Z");
      const lt = new Date("2026-12-10T03:00:00Z");
      assert.deepEqual(instantFilter({ gte }), { gte });
      assert.deepEqual(instantFilter({ gte, lt }), { gte, lt });
      assert.deepEqual(Object.keys(instantFilter({ gte, lt: undefined }) ?? {}), ["gte"]);
    },
  },
  {
    name: "the Valor from the product: the spec's table (empty fills, product corrects or clears, user never changes)",
    fn: () => {
      const empty = { value: 0, owner: "empty" } as const;
      assert.deepEqual(valueFromProduct(empty, 1500), { value: 1500, owner: "product" }, "empty → fills");
      assert.deepEqual(valueFromProduct({ value: 1500, owner: "product" }, 900), { value: 900, owner: "product" }, "autofilled → another price");
      assert.deepEqual(valueFromProduct({ value: 1500, owner: "product" }, null), { value: 0, owner: "empty" }, "autofilled → product without price clears");
      assert.deepEqual(valueFromProduct({ value: 1500, owner: "product" }, 0), { value: 0, owner: "empty" }, "price 0 is no price");
      assert.deepEqual(valueFromProduct({ value: 2000, owner: "user" }, 1500), { value: 2000, owner: "user" }, "typed → kept");
      assert.deepEqual(valueFromProduct({ value: 2000, owner: "user" }, null), { value: 2000, owner: "user" }, "typed → kept on clear");
      assert.deepEqual(valueFromProduct(empty, null), empty, "empty + no price → nothing");
      assert.deepEqual(valueFromProduct(empty, Number.NaN), empty, "NaN is no price");
    },
  },
  {
    name: "typing makes the Valor the person's; erasing it makes it empty again; a saved value above 0 is the person's",
    fn: () => {
      assert.deepEqual(valueFromTyping(1200), { value: 1200, owner: "user" });
      assert.deepEqual(valueFromTyping(0), { value: 0, owner: "empty" });
      assert.deepEqual(valueFromProduct(valueFromTyping(0), 1500), { value: 1500, owner: "product" });
      assert.deepEqual(initialValueState(3000), { value: 3000, owner: "user" });
      assert.deepEqual(initialValueState(0), { value: 0, owner: "empty" });
      assert.deepEqual(initialValueState(Number.NaN), { value: 0, owner: "empty" });
    },
  },
  {
    name: "the client's city: trimmed, UF upper case, one key for any case; no city is null",
    fn: () => {
      assert.deepEqual(companyCity({ city: " Santos ", uf: "sp" }), { key: "santos|SP", label: "Santos/SP" });
      assert.deepEqual(companyCity({ city: "SANTOS", uf: "SP" })?.key, "santos|SP");
      assert.deepEqual(companyCity({ city: "Campinas" }), { key: "campinas|", label: "Campinas" });
      assert.equal(companyCity({ city: "  ", uf: "SP" }), null);
      assert.equal(companyCity({}), null);
      assert.equal(companyCity(null), null);
      assert.equal(companyCity({ city: 3, uf: "SP" }), null);
    },
  },
  {
    name: "?page= is a whole number from 1; text, 0, negative, fraction, repeated or 7+ digits are page 1",
    fn: () => {
      assert.equal(CLOSED_PAGE_SIZE, 50);
      assert.equal(parsePage("2"), 2);
      assert.equal(parsePage("999999"), 999999);
      for (const bad of [undefined, "", "abc", "0", "-3", "1.5", "2e3", " 2", "02", "1000000", ["2", "3"]]) {
        assert.equal(parsePage(bad), 1, JSON.stringify(bad));
      }
    },
  },
  {
    name: "the closed list's address keeps status, period and funnel; never page 1; 'Tudo' is the default (left out)",
    fn: () => {
      const month = resolveDashboardPeriod({ period: "MONTH" }, "ALL", NOW);
      const custom = resolveDashboardPeriod({ from: "2026-12-01", to: "2026-12-09" }, "ALL", NOW);
      const all = resolveDashboardPeriod({}, "ALL", NOW);
      assert.equal(closedListHref({ status: "WON", period: month, pipelineId: "p1" }), "/app/crm/closed?status=WON&period=MONTH&pipeline=p1");
      assert.equal(closedListHref({ status: "WON", period: custom, pipelineId: null }), "/app/crm/closed?status=WON&from=2026-12-01&to=2026-12-09");
      assert.equal(closedListHref({ status: "LOST", period: all }), "/app/crm/closed?status=LOST");
      assert.equal(closedListHref({ status: "ALL", period: null, pipelineId: null }), "/app/crm/closed?status=ALL");
      assert.equal(closedListHref({ status: "WON", period: month, page: 1 }), "/app/crm/closed?status=WON&period=MONTH");
      assert.equal(closedListHref({ status: "WON", period: month, page: 3 }), "/app/crm/closed?status=WON&period=MONTH&page=3");
    },
  },
];

for (const c of cases) {
  c.fn();
  console.log(`  ✓ ${c.name}`);
}
console.log(`\n✅ Painel (pure parts): ${cases.length} checks passed.`);
