/**
 * Database check of the Brasília day and month in the CRM lists and the Financeiro.
 *
 * The server runs in UTC, so from 21:00 on the last day of a month in Brasília its clock is already in the next one,
 * and its midnight is 21:00 in Brasília. This proves:
 * - the Financeiro (src/lib/queries/finance.ts): at 22:00 on 30/11 in Brasília, "this month" of the summary is still
 *   November, the cash flow window still ends in November, and November's DRE takes an entry due on 30/11 and not one
 *   due on 01/12 (dueDate is a date-only value, UTC midnight of the chosen day);
 * - a static guard on the pages and queries that can't be reached here: the CRM board reads the picker's days with
 *   brasiliaDayRange (src/app/[locale]/app/crm/page.tsx), the board and the proposals list start their period with
 *   periodStart, and the DRE and the Financeiro queries use brasiliaMonth and monthDayBounds; none of them has a
 *   `new Date(y, m, 1)`, a `setHours(0` or a `…T00:00:00` without a zone left. The Finance list
 *   (src/components/finance/entries-table.tsx, in the browser) shows the due day with formatDay and has no
 *   toLocaleDateString, which read the UTC-midnight day in Brasília's zone and showed the day before;
 * - the same guard on the other screens of stored days and on what creates them: HR, Suprimentos, the team list and the
 *   opportunity page show a day with formatDay / formatCalendarDay (never a bare toLocaleDateString or Intl format);
 *   the "today" of the Financeiro and Suprimentos forms is brasiliaDay(), never the UTC day of toISOString; the edit
 *   form shows the payment's day with paymentDay; and the purchase, the copilot and the automations store a due date or
 *   an expected close as a Brasília day (brasiliaDay / addDays), never "now + N days". Task deadlines keep their time.
 *
 * Runs with TZ=UTC, like the production server: on a machine in Brasília, a `new Date(y, m, 1)` in place of the Brasília
 * month would pass unnoticed.
 *
 * Creates one company `DATAS-BR-<stamp>` and ALWAYS deletes it, even when a check fails. If you kill the script midway,
 * delete by hand the organization whose slug starts with `datas-br-` (its finance entries first).
 *
 * Run: npm run check:datas-brasilia:db   (needs the local Postgres up and a valid .env)
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { assertLocalDatabase, assertLocalRedis } from "./lib/local-db";
import { getCashflow, getDre, getFinanceSummary } from "@/lib/queries/finance";
import { monthDayBounds } from "@/lib/obras/dates";

// The server's clock (production runs in UTC). Nothing above computes a date.
process.env.TZ = "UTC";

const connectionString = process.env.DATABASE_URL;
assertLocalDatabase("check:datas-brasilia:db", connectionString);
assertLocalRedis("check:datas-brasilia:db");
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });

const stamp = Date.now().toString(36);
/** 22:00 on 30/11/2026 in Brasília: 01:00 on 01/12 in UTC. */
const NOW = new Date("2026-12-01T01:00:00Z");

/**
 * Each file must call the Brasília helpers and keep none of the server-clock patterns, nor its own `forbid` ones. The
 * Finance list runs in the browser (Brasília's zone): its due day goes through formatDay (read in UTC), never a bare
 * toLocaleDateString, which showed the day before.
 */
const LOCALE_DATE = /toLocaleDateString\(/;
const INTL = /new Intl\.DateTimeFormat\(/;
const UTC_TODAY = /toISOString\(\)\.slice\(0, ?10\)/; // the UTC day: tomorrow in Brasília from 21:00 on
const NOW_PLUS_DAYS = [/dueDate: new Date\(Date\.now\(\)/, /expectedCloseDate: new Date\(Date\.now\(\)/];
const GUARDED: { file: string; calls: string[]; forbid?: RegExp[] }[] = [
  { file: "src/app/[locale]/app/crm/page.tsx", calls: ["brasiliaDayRange("] },
  { file: "src/lib/queries/crm.ts", calls: ["periodStart("] },
  { file: "src/lib/queries/proposals.ts", calls: ["periodStart("] },
  { file: "src/app/[locale]/app/finance/dre/page.tsx", calls: ["brasiliaMonth(", "monthDayBounds("] },
  { file: "src/lib/queries/finance.ts", calls: ["brasiliaMonth(", "monthDayBounds("] },
  { file: "src/components/finance/entries-table.tsx", calls: ["formatDay("], forbid: [/toLocaleDateString\(/] },
  // Screens of stored days (2nd PR of the dates): the day as stored, never read in the browser's zone.
  { file: "src/components/hr/time-off-list.tsx", calls: ["formatDay("], forbid: [LOCALE_DATE] },
  {
    file: "src/components/hr/employee-documents.tsx",
    calls: ["formatDay(", "formatCalendarDay("],
    forbid: [LOCALE_DATE],
  },
  {
    file: "src/components/supplies/maintenance-client.tsx",
    calls: ["formatCalendarDay(", "brasiliaDay("],
    forbid: [INTL, UTC_TODAY],
  },
  {
    file: "src/components/supplies/client-equipment-client.tsx",
    calls: ["formatCalendarDay(", "brasiliaDay("],
    forbid: [INTL, UTC_TODAY],
  },
  { file: "src/components/supplies/purchase-detail.tsx", calls: ["formatCalendarDay("], forbid: [INTL] },
  { file: "src/components/supplies/purchases-list.tsx", calls: ["formatCalendarDay("], forbid: [INTL] },
  { file: "src/components/app/members-admin.tsx", calls: ["formatCalendarDay("], forbid: [LOCALE_DATE] },
  {
    file: "src/app/[locale]/app/crm/[id]/page.tsx",
    calls: ["formatDay(", "formatCalendarDay(", "brasiliaDay("],
    forbid: [LOCALE_DATE, UTC_TODAY],
  },
  // The Financeiro form: Brasília's "today" and the payment's day.
  {
    file: "src/components/finance/entry-form.tsx",
    calls: ["brasiliaDay(", "addDays("],
    forbid: [UTC_TODAY, /Date\.now\(\)/],
  },
  { file: "src/app/[locale]/app/finance/entries/new/page.tsx", calls: ["brasiliaDay("], forbid: [UTC_TODAY] },
  {
    file: "src/app/[locale]/app/finance/entries/[id]/page.tsx",
    calls: ["paymentDay("],
    forbid: [/settledAt:\s*dateStr\(/],
  },
  // What creates a due date or an expected close: a Brasília day, never "now + N days" (task deadlines keep their
  // time, and those lines don't match).
  { file: "src/app/actions/purchases.ts", calls: ["brasiliaDay("], forbid: [/expectedAt \?\? new Date\(\)/] },
  { file: "src/lib/assistant/writes.ts", calls: ["brasiliaDay(", "addDays("], forbid: NOW_PLUS_DAYS },
  { file: "src/lib/automation/engine.ts", calls: ["brasiliaDay(", "addDays("], forbid: NOW_PLUS_DAYS },
  // The installments' months in UTC, like the stored day, whatever the server's zone.
  { file: "src/app/actions/finance.ts", calls: [], forbid: [/due\.getFullYear\(\)/] },
];
const SERVER_CLOCK = [
  /getFullYear\(\)\s*,[^;]*?getMonth\(\)[^,;]*,\s*1\s*\)/, // new Date(y, m, 1)
  /setHours\(0/, // midnight of the server's day
  /T00:00:00`|T23:59:59/, // a day read without a zone
];

let passed = 0;
async function check(name: string, fn: () => Promise<void> | void) {
  await fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

async function main() {
  let org = "";
  try {
    await check("the CRM, the Financeiro and the stored days' screens count Brasília's days (static guard)", () => {
      for (const { file, calls, forbid = [] } of GUARDED) {
        const src = readFileSync(file, "utf8");
        for (const call of calls) assert.ok(src.includes(call), `${file} calls ${call}…)`);
        for (const re of [...SERVER_CLOCK, ...forbid]) assert.ok(!re.test(src), `${file} still has ${re}`);
      }
    });

    org = (await prisma.organization.create({ data: { name: `DATAS-BR-${stamp}`, slug: `datas-br-${stamp}` } })).id;
    const entry = (type: "INCOME" | "EXPENSE", amount: number, day: string, settledAt?: string) =>
      prisma.financeEntry.create({
        data: {
          organizationId: org, type, amount, description: `${type} ${day}`, dueDate: new Date(`${day}T00:00:00Z`),
          ...(settledAt ? { status: "SETTLED" as const, settledAt: new Date(settledAt) } : {}),
        },
      });
    await entry("INCOME", 100, "2026-11-30");
    await entry("EXPENSE", 50, "2026-11-30");
    await entry("INCOME", 200, "2026-12-01");
    await entry("INCOME", 30, "2026-11-29", "2026-11-30T00:00:00Z");

    await check("at 22:00 on 30/11 in Brasília, the Financeiro's \"this month\" is still November", async () => {
      const s = await getFinanceSummary(org, NOW);
      assert.equal(s.monthIncome, 130, "November's income (due 29/11 and 30/11), not December's 200");
      assert.equal(s.monthExpense, 50);
    });
    await check("at 22:00 on 30/11 in Brasília, the cash flow window still ends in November", async () => {
      const months = await getCashflow(org, 6, {}, NOW);
      assert.deepEqual(months.map((m) => m.key), ["2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11"]);
      const nov = months[5];
      assert.equal(nov.pendingIncome, 100, "due 30/11, pending");
      assert.equal(nov.pendingExpense, 50);
      assert.equal(nov.income, 30, "settled on 30/11");
    });
    await check("November's DRE takes the entry due on 30/11 and not the one due on 01/12", async () => {
      const { start, end } = monthDayBounds("2026-11");
      const dre = await getDre(org, start, end);
      assert.equal(dre.totalIncome, 130);
      assert.equal(dre.totalExpense, 50);
      const decDre = await getDre(org, monthDayBounds("2026-12").start, monthDayBounds("2026-12").end);
      assert.equal(decDre.totalIncome, 200, "01/12 is December's");
    });

    console.log(`\n✅ Brasília days and months (database): ${passed} checks passed.`);
  } finally {
    if (org) {
      await prisma.financeEntry.deleteMany({ where: { organizationId: org } });
      await prisma.organization.deleteMany({ where: { id: org } });
    }
  }
}

main()
  .catch((e) => {
    console.error(`\n❌ ${e instanceof Error ? e.message : e}`);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
