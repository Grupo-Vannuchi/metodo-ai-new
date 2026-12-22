/**
 * Pure check of the client's contract (Obras etapa 5, plan 8a): src/lib/obras/contract-rules.ts. The cents, the
 * "Dividir em N" (the remainder on the LAST installment; the first's day, clamped to the month's last), the input
 * check (the ceilings, Q6, the sum to the cent), P10 and the Finance lock's decision (what a contract's receivable may
 * change). The shares, the §7.2 example and the line limits come with the measurement code (8c).
 *
 * Run: npm run check:contratos   (no database, no network, no secret: it runs in the CI too)
 */
import assert from "node:assert/strict";
import {
  CONTRACT_DATES_VALUE_MAX_CENTS,
  CONTRACT_ENTRY_LOCKED,
  CONTRACT_VALUE_MAX_CENTS,
  FINANCE_AMOUNT_MAX_CENTS,
  addMonthsClamped,
  centsOf,
  checkContractInput,
  contractCreateSchema,
  contractEntryDescription,
  contractEntryFreeData,
  contractEntryRefusal,
  contractUpdateSchema,
  moneyOf,
  splitInstallments,
  sumCents,
  type ContractEntryFields,
} from "@/lib/obras/contract-rules";

let passed = 0;
function check(name: string, fn: () => void) {
  try {
    fn();
  } catch (e) {
    console.error(`  ✗ ${name}`);
    throw e;
  }
  passed++;
  console.log(`  ✓ ${name}`);
}

check("P1 cents: exact both ways, from a Decimal, a string or a 2-decimal number", () => {
  assert.equal(centsOf("123.45"), 12345);
  assert.equal(centsOf("0.10"), 10);
  assert.equal(centsOf("7"), 700);
  assert.equal(centsOf("-5.5"), -550);
  assert.equal(centsOf(1234.5), 123450);
  assert.equal(centsOf({ toFixed: () => "99999999.99" }), FINANCE_AMOUNT_MAX_CENTS);
  assert.throws(() => centsOf("1.234"));
  assert.equal(moneyOf(12345), "123.45");
  assert.equal(moneyOf(5), "0.05");
  assert.equal(moneyOf(-550), "-5.50");
  assert.equal(moneyOf(CONTRACT_DATES_VALUE_MAX_CENTS), "11999999998.80");
  assert.throws(() => moneyOf(1.5));
  for (const c of [0, 1, 99, 100, 101, 999_999, 123_456_789, CONTRACT_VALUE_MAX_CENTS]) assert.equal(centsOf(moneyOf(c)), c);
});

check("P2 months: the first's day, or the month's last (31/01 → 28/02 → 31/03), always from the first", () => {
  assert.equal(addMonthsClamped("2027-01-31", 0), "2027-01-31");
  assert.equal(addMonthsClamped("2027-01-31", 1), "2027-02-28");
  assert.equal(addMonthsClamped("2027-01-31", 2), "2027-03-31");
  assert.equal(addMonthsClamped("2028-01-31", 1), "2028-02-29");
  assert.equal(addMonthsClamped("2027-11-30", 3), "2028-02-29");
  assert.equal(addMonthsClamped("2027-12-15", 1), "2028-01-15");
  assert.equal(addMonthsClamped("2027-05-31", 12), "2028-05-31");
});

check("P3 'Dividir em N': ⌊total ÷ N⌋ each, the whole remainder on the LAST one; null when it cannot split", () => {
  assert.deepEqual(splitInstallments(10_000, 3, "2027-01-31", 1), [
    { dueDate: "2027-01-31", amountCents: 3333 },
    { dueDate: "2027-02-28", amountCents: 3333 },
    { dueDate: "2027-03-31", amountCents: 3334 },
  ]);
  assert.deepEqual(
    splitInstallments(9_000, 3, "2027-01-31", 3)?.map((p) => p.dueDate),
    ["2027-01-31", "2027-04-30", "2027-07-31"],
  );
  for (const total of [1, 7, 100, 101, 99_999, 1_000_003, CONTRACT_DATES_VALUE_MAX_CENTS]) {
    for (const n of [1, 2, 3, 7, 12, 120]) {
      const parts = splitInstallments(total, n, "2027-03-31", 1);
      if (total < n) {
        assert.equal(parts, null, `${total} in ${n}: a zero installment`);
        continue;
      }
      assert.ok(parts);
      assert.equal(sumCents(parts.map((p) => p.amountCents)), total, `${total} in ${n}: the sum`);
      const per = Math.floor(total / n);
      assert.ok(parts.slice(0, -1).every((p) => p.amountCents === per), `${total} in ${n}: the floor on all but the last`);
      assert.equal(parts[n - 1].amountCents, total - per * (n - 1), `${total} in ${n}: the remainder on the last`);
    }
  }
  assert.equal(splitInstallments(100, 0, "2027-01-31", 1), null);
  assert.equal(splitInstallments(1000, 121, "2027-01-31", 1), null);
  assert.equal(splitInstallments(100, 1, "2027-01-31", 0), null);
  assert.equal(splitInstallments(100, 1, "2027-01-31", 13), null);
  assert.equal(splitInstallments(100, 1, "2027-02-30", 1), null);
  assert.equal(splitInstallments(100, 1, "1999-12-31", 1), null);
});

const ok = {
  originalCents: 10_000,
  startDate: "2027-01-01",
  endDate: "2027-12-31",
  installments: [{ amountCents: 5_000 }, { amountCents: 5_000 }],
};

check("P4 the input check: the ceilings, Q6 to the cent, the dates' order, 120 installments and Σ = the current value", () => {
  assert.equal(checkContractInput(ok), null);
  assert.equal(checkContractInput({ ...ok, installments: [{ amountCents: 5_000 }, { amountCents: 4_999 }] }), "sum_mismatch");
  assert.equal(checkContractInput({ ...ok, originalCents: 9_000 }, 1_000), null, "Σ = the original + the amendments");
  assert.equal(checkContractInput({ ...ok, endDate: "2026-12-31" }), "end_before_start");
  assert.equal(checkContractInput({ ...ok, endDate: "" }), null, "an empty date is not compared");
  const top = Array.from({ length: 120 }, () => ({ amountCents: FINANCE_AMOUNT_MAX_CENTS }));
  assert.equal(checkContractInput({ ...ok, originalCents: CONTRACT_DATES_VALUE_MAX_CENTS, installments: top }), null);
  assert.equal(
    checkContractInput({ ...ok, originalCents: CONTRACT_DATES_VALUE_MAX_CENTS + 1, installments: [...top, { amountCents: 1 }] }),
    "dates_too_large",
  );
  assert.equal(checkContractInput({ ...ok, originalCents: CONTRACT_VALUE_MAX_CENTS + 1 }), "too_large");
  assert.equal(
    checkContractInput({ ...ok, originalCents: 121, installments: Array.from({ length: 121 }, () => ({ amountCents: 1 })) }),
    "too_many_installments",
  );
  assert.equal(
    checkContractInput({
      ...ok,
      originalCents: FINANCE_AMOUNT_MAX_CENTS + 1,
      installments: [{ amountCents: FINANCE_AMOUNT_MAX_CENTS + 1 }],
    }),
    "installment_too_large",
  );
});

const created = {
  kind: "DATES",
  signedAt: "",
  startDate: "2027-01-01",
  endDate: "",
  originalCents: 10_000,
  notes: "",
  proposalId: null,
  installments: [{ dueDate: "2027-01-31", amountCents: 10_000 }],
};

check("P5 the zod: only DATES in 8a (P10), new installments on create, real days in the schedule's range, whole cents", () => {
  assert.ok(contractCreateSchema.safeParse(created).success);
  assert.ok(!contractCreateSchema.safeParse({ ...created, kind: "MEASUREMENT" }).success, "P10");
  assert.ok(!contractCreateSchema.safeParse({ ...created, installments: [{ id: "x", dueDate: "2027-01-31", amountCents: 10_000 }] }).success);
  assert.ok(!contractCreateSchema.safeParse({ ...created, installments: [{ dueDate: "2027-02-30", amountCents: 10_000 }] }).success);
  assert.ok(!contractCreateSchema.safeParse({ ...created, signedAt: "1999-12-31" }).success);
  assert.ok(!contractCreateSchema.safeParse({ ...created, installments: [{ dueDate: "2027-01-31", amountCents: 0 }] }).success);
  assert.ok(!contractCreateSchema.safeParse({ ...created, installments: [{ dueDate: "2027-01-31", amountCents: 1.5 }] }).success);
  assert.ok(!contractCreateSchema.safeParse({ ...created, installments: [] }).success);
  const { proposalId: _drop, ...head } = created;
  void _drop;
  assert.ok(!contractUpdateSchema.safeParse(head).success, "the version is required");
  assert.ok(contractUpdateSchema.safeParse({ ...head, version: 3, installments: [{ id: "x", dueDate: "2027-01-31", amountCents: 10_000 }] }).success);
});

check("P6 the receivable's description carries only the installment's number", () => {
  assert.equal(contractEntryDescription("0001/26", 2), "Contrato da obra 0001/26 · parcela 2");
});

const stored: ContractEntryFields = { type: "INCOME", amountCents: 3333, dueDay: "2027-02-28", obraId: "o1", activityId: null };

check("P7 the Finance lock: any of the five locked fields changed is 'contract'; the same values pass", () => {
  assert.equal(contractEntryRefusal(stored, { ...stored }), null);
  assert.equal(contractEntryRefusal(stored, { ...stored, type: "EXPENSE" }), "contract");
  assert.equal(contractEntryRefusal(stored, { ...stored, amountCents: 3334 }), "contract");
  assert.equal(contractEntryRefusal(stored, { ...stored, dueDay: "2027-03-01" }), "contract");
  assert.equal(contractEntryRefusal(stored, { ...stored, obraId: null }), "contract");
  assert.equal(contractEntryRefusal(stored, { ...stored, activityId: "a1" }), "contract");
});

check("P8 the write of a contract's receivable edited in Finance: only the free fields", () => {
  const full = {
    type: "INCOME",
    description: "x",
    amount: 33.33,
    status: "SETTLED",
    dueDate: new Date("2027-02-28T00:00:00Z"),
    settledAt: new Date(),
    method: "PIX",
    notes: null,
    categoryId: "c",
    contactId: null,
    companyId: "co",
    opportunityId: null,
    obraId: "o1",
    activityId: null,
  };
  const free = contractEntryFreeData(full);
  assert.deepEqual(Object.keys(free).sort(), [
    "categoryId",
    "companyId",
    "contactId",
    "description",
    "method",
    "notes",
    "opportunityId",
    "settledAt",
    "status",
  ]);
  for (const key of CONTRACT_ENTRY_LOCKED) assert.ok(!(key in free), `${key} never written`);
});

console.log(`\n✅ Contratos: ${passed} checks passed.`);
