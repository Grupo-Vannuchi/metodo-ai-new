/**
 * Self-check of the copilot's create_opportunity arguments (src/lib/assistant/opportunity-args.ts): no database,
 * network or `.env`.
 *
 * Covers: title and stage are required; the screen's limits (title up to 200, notes up to 2000); the value is reais as
 * a number, or a string of plain digits with up to 2 decimals ("1.500" and "1.500,00" are refused, never read as 1,5);
 * the date is a real AAAA-MM-DD; empty optional fields stay empty. What the creation does with the ids (the company's
 * own only, the MEMBER always the owner, the funnel's number) needs the real Postgres: npm run check:assistant-opp:db.
 *
 * Run: npm run check:assistant-opp
 */
import assert from "node:assert/strict";
import { isIsoDay, parseOpportunityArgs } from "../src/lib/assistant/opportunity-args";

const base = { title: "Reforma da fachada", stageId: "stage-1" };

function refused(args: Record<string, unknown>, part: string) {
  const r = parseOpportunityArgs(args);
  assert.equal(r.ok, false, `accepted ${JSON.stringify(args)}`);
  if (!r.ok) assert.ok(r.message.includes(part), `message "${r.message}" lacks "${part}"`);
}

const cases: { name: string; fn: () => void }[] = [
  {
    name: "title and stage are required",
    fn: () => {
      refused({ stageId: "stage-1" }, "título");
      refused({ title: "   ", stageId: "stage-1" }, "título");
      refused({ title: "Sem etapa" }, "etapa");
    },
  },
  {
    name: "the screen's limits: title up to 200, notes up to 2000",
    fn: () => {
      assert.equal(parseOpportunityArgs({ ...base, title: "a".repeat(200) }).ok, true);
      refused({ ...base, title: "a".repeat(201) }, "200");
      refused({ ...base, notes: "n".repeat(2001) }, "2000");
    },
  },
  {
    name: "the value is reais: a number, or plain digits with up to 2 decimals",
    fn: () => {
      const value = (v: unknown) => {
        const r = parseOpportunityArgs({ ...base, value: v });
        assert.ok(r.ok, `refused ${JSON.stringify(v)}`);
        return r.ok ? r.data.value : NaN;
      };
      assert.equal(value(1500000), 1500000);
      assert.equal(value(1500000.5), 1500000.5);
      assert.equal(value("1500000.50"), 1500000.5);
      assert.equal(value(undefined), 0);
      assert.equal(value(""), 0);
      for (const bad of ["1.500", "1.500,00", "R$ 1500", "1,5 milhão", -10, 10.555, "abc", Number.NaN, true]) {
        refused({ ...base, value: bad }, "Valor inválido");
      }
      refused({ ...base, value: 1_000_000_001 }, "Valor inválido");
    },
  },
  {
    name: "the date is a real AAAA-MM-DD",
    fn: () => {
      assert.equal(isIsoDay("2026-12-31"), true);
      assert.equal(isIsoDay("2028-02-29"), true);
      assert.equal(isIsoDay("2026-02-30"), false);
      assert.equal(isIsoDay("31/12/2026"), false);
      assert.equal(isIsoDay("2026-1-5"), false);
      const r = parseOpportunityArgs({ ...base, expectedCloseDate: "2027-03-15" });
      assert.ok(r.ok && r.data.expectedCloseDate === "2027-03-15");
      refused({ ...base, expectedCloseDate: "15/03/2027" }, "AAAA-MM-DD");
      refused({ ...base, expectedCloseDate: "2027-02-30" }, "AAAA-MM-DD");
    },
  },
  {
    name: "the fields are trimmed and empty optional fields stay empty",
    fn: () => {
      const r = parseOpportunityArgs({ title: "  Obra  ", stageId: " stage-1 ", companyId: "", contactId: "  ", notes: 42 });
      assert.ok(r.ok);
      if (!r.ok) return;
      assert.equal(r.data.title, "Obra");
      assert.equal(r.data.stageId, "stage-1");
      assert.equal(r.data.companyId, "");
      assert.equal(r.data.contactId, "");
      assert.equal(r.data.ownerId, "");
      assert.equal(r.data.notes, "");
      assert.equal(r.data.value, 0);
      assert.equal(r.data.productServiceId, undefined);
    },
  },
];

for (const c of cases) {
  c.fn();
  console.log(`  ✓ ${c.name}`);
}
console.log(`\n✅ Copilot create_opportunity arguments: ${cases.length} checks passed.`);
