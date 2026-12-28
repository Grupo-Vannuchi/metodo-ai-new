/**
 * Self-check for the pure parts of the Obras module: no database, network or `.env`.
 *
 * Covers: the Brasília calendar day and year (the server runs in UTC; at 22:00 in Brasília it is already the next
 * day in UTC), the value stored for a date-only column (UTC midnight of the day) and how it is shown, the days
 * since the start, the obra code "0001/26" (highest of the year + 1), the form validation and which modules the
 * Loja offers (a preview module only to the companies allowed, never inside a package). Of the RDO photos: the type
 * by its first bytes, the size on the device, the device date and the start of the Brasília month. Of the
 * occurrences: the validation (each impact only with its switch); of the timeline: the merge of the sources, the page
 * cursor and a tie at the cut. Of the map: what is geocoded and when, the BrasilAPI and Nominatim URLs, reading their
 * answers (Brazil only) and the OpenStreetMap links. Of the period PDF: the period (up to 31 days) and the documents.
 * Of the purchase approval (etapa 3): who approves and where the purchase goes (no policy; a manager up to the limit, at
 * it and above it; the board from both pending statuses; the owner always; someone who left; the wrong status), who is
 * told, the policy validation, and that the status list matches the database enum.
 * Of the purchase request (etapa 3, 5b): the situation computed from the lines, what each action allows, the request
 * link kept by a purchase edit (by the line's own id only), the validation, and the code per Brasília year shared by
 * the obra, the request and the purchase (the highest + 1: deleting one never repeats a number).
 * Of the obra's cost (etapa 4): the purchases that may be canceled (the open ones minus PARTIAL), closing a partial
 * purchase with what arrived (the lines that leave, the ones that shrink, the totals in cents) and what a save does
 * with the activity of a purchase or an entry. And the cost itself: the purchases that commit, each real once (before
 * and after posting), "Sem atividade" (an id that is not of the schedule included), the groups, the cents, the balance
 * and the % used.
 *
 * Run: npm run check:obras
 */
import assert from "node:assert/strict";
import {
  brasiliaDay,
  brasiliaYear2,
  isDay,
  dayToDate,
  dateToDay,
  formatDay,
  daysSince,
  isFutureDay,
  brasiliaMonthStart,
  brasiliaMonth,
  isMonth,
  shiftMonth,
  monthStartInstant,
  brasiliaYearStart,
  brasiliaDayStart,
  paymentDay,
  calendarDay,
  formatCalendarDay,
  monthDayBounds,
  brasiliaDayRange,
  periodStart,
} from "../src/lib/obras/dates";
import { photoMimeFromBytes, fitWithin, takenAtFrom } from "../src/lib/obras/photo-rules";
import { occurrenceSchema, emptyOccurrence } from "../src/lib/validations/occurrence";
import { mergeTimeline, type TimelineEvent } from "../src/lib/obras/timeline";
import { formatObraCode, nextObraCode, nextYearCode } from "../src/lib/obras/code";
import { obraSchema } from "../src/lib/validations/obra";
import { MODULES, MODULE_BY_ID, MODULE_PRESETS, isModuleOffered, monthlyTotal } from "../src/config/modules";
import { RDO_MOVES, movesFrom, isEditable } from "../src/lib/obras/rdo-status";
import { rdoSchema, EMPTY_RDO, toRdoInput } from "../src/lib/validations/rdo";
import {
  BRASILAPI_BASE,
  NOMINATIM_BASE,
  brasilApiCepUrl,
  nominatimSearchUrl,
  coordsFromBrasilApi,
  coordsFromNominatim,
  inBrazil,
  isGeocodable,
  sameGeoAddress,
  needsGeocode,
  osmEmbedUrl,
  osmLinkUrl,
  type GeoAddress,
} from "../src/lib/obras/geo";
import { RDO_PERIOD_MAX_DAYS, RDO_PERIOD_PHOTOS, parseRdoPeriod, defaultRdoPeriod } from "../src/lib/obras/rdo-period";
import { renderRdoDocument, renderRdoPeriodDocument, type RdoDocumentData } from "../src/lib/obras/rdo-document";
import {
  buildSchedule,
  moveTargets,
  scheduleDays,
  isScheduleDay,
  SCHEDULE_MAX_DEPTH,
  SCHEDULE_CELL_MAX,
  activityWeights,
  activityFields,
  clearsAsParent,
  type ActivityRecord,
  type ScheduleRow,
} from "../src/lib/obras/schedule";
import {
  officialProgress,
  scheduleProgress,
  invalidProgressLine,
  progressChoices,
  activityLabels,
  labelProgress,
  RDO_PROGRESS_MAX_LINES,
  type ProgressEntry,
} from "../src/lib/obras/progress";
import {
  addDays,
  weekOf,
  monthOf,
  plannedFraction,
  curveAxis,
  approvedHistory,
  buildSCurve,
  withoutValues,
  curveToday,
  planNumbers,
  type SCurve,
} from "../src/lib/obras/scurve";
import ExcelJS from "exceljs";
import {
  parseScheduleRows,
  parseImportDay,
  parseBrlAmount,
  projectScheduleRows,
  xlsxScheduleRows,
  type ScheduleCell,
} from "../src/lib/obras/schedule-import";
import { activitySchema, scheduleRowsSchema } from "../src/lib/validations/obra-activity";
import { PurchaseOrderStatus, PurchaseRequestStatus } from "@prisma/client";
import { approvalDecision, approversToNotify, type ApprovalMember } from "../src/lib/supplies/approval";
import {
  PURCHASE_STATUSES,
  PURCHASE_OPEN_STATUSES,
  PURCHASE_PENDING_STATUSES,
  PURCHASE_RECEIVABLE_STATUSES,
  PURCHASE_POSTABLE_STATUSES,
  PURCHASE_CANCELABLE_STATUSES,
  PURCHASE_PRICED_STATUSES,
  PURCHASE_COMMITTED_STATUSES,
  type PurchaseStatusKey,
} from "../src/lib/supplies/purchase-status";
import {
  costNumbers,
  obraCost,
  toCents,
  type CostNumbers,
  type CostScheduleRow,
  type ObraCost,
} from "../src/lib/obras/cost";
import {
  PRICE_HINTS,
  PRICE_ORDER,
  PRICE_ROWS_SHOWN,
  priceLinesWhere,
  pricePeriod,
  priceSummary,
} from "../src/lib/supplies/price-history";
import { closePartialPlan } from "../src/lib/supplies/close-partial";
import { activityStep } from "../src/lib/obras/cost-activity";
import { approvalPolicySchema } from "../src/lib/validations/purchase-approval";
import {
  REQUEST_FILTERS,
  REQUEST_MAX_LINES,
  REQUEST_STATUSES,
  carryRequestLinks,
  purchaseLineText,
  requestAllows,
  requestSituation,
} from "../src/lib/supplies/purchase-request";
import {
  EMPTY_REQUEST,
  generatePurchaseSchema,
  purchaseRequestSchema,
  requestFormValues,
  requestReasonSchema,
} from "../src/lib/validations/purchase-request";
import { purchaseItemSchema } from "../src/lib/validations/purchase";

// The server's clock, like production and the CI: on a machine in Brasília, a helper that slipped back to the server's
// midnight (`setHours(0, 0, 0, 0)`) would pass unnoticed. Nothing above computes a date.
process.env.TZ = "UTC";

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
  const preview = ["obras", "orcamentos"] as const;
  for (const id of preview) {
    assert.equal(MODULE_BY_ID[id].preview, true, id);
    assert.equal(isModuleOffered(MODULE_BY_ID[id], false), false, id);
    assert.equal(isModuleOffered(MODULE_BY_ID[id], true), true, id);
  }
  for (const m of MODULES.filter((x) => !(preview as readonly string[]).includes(x.id))) {
    assert.equal(isModuleOffered(m, false), true, m.id);
  }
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

check("RDO moves: who does what, and only a draft is edited", () => {
  assert.deepEqual(movesFrom("DRAFT", false), ["submit"]);
  assert.deepEqual(movesFrom("SUBMITTED", false), []);
  assert.deepEqual(movesFrom("SUBMITTED", true), ["approve", "return"]);
  assert.deepEqual(movesFrom("APPROVED", true), ["reopen"]);
  assert.equal(RDO_MOVES.return.note && RDO_MOVES.reopen.note && !RDO_MOVES.submit.note, true);
  assert.equal(isEditable("DRAFT") && !isEditable("SUBMITTED") && !isEditable("APPROVED"), true);
});

check("a future day is refused, in Brasília (22:00 on 01/12 is still 01/12)", () => {
  const at22 = new Date("2026-12-02T01:00:00Z");
  assert.equal(isFutureDay("2026-12-01", at22), false);
  assert.equal(isFutureDay("2026-12-02", at22), true);
  assert.equal(isFutureDay("2026-11-30", at22), false);
});

check("RDO validation: function × quantity, never a CPF; limits", () => {
  const ok = (v: object) => rdoSchema.safeParse({ ...toRdoInput(EMPTY_RDO), ...v }).success;
  assert.equal(ok({}), true);
  assert.equal(ok({ labor: [{ role: "Pedreiro", quantity: 4 }] }), true);
  assert.equal(ok({ labor: [{ role: "Pedreiro", quantity: 0 }] }), false);
  assert.equal(ok({ labor: [{ role: "Servente 123.456.789-09", quantity: 1 }] }), false);
  assert.equal(ok({ labor: [{ role: "Servente 12345678909", quantity: 1 }] }), false);
  assert.equal(ok({ labor: Array.from({ length: 51 }, () => ({ role: "Servente", quantity: 1 })) }), false);
  assert.equal(ok({ equipment: [{ name: "Betoneira", quantity: 1, hours: 6.5 }] }), true);
  assert.equal(ok({ equipment: [{ name: "Betoneira", quantity: 1, hours: 25 }] }), false);
  assert.equal(ok({ weatherMorning: "RAIN", workableMorning: false }), true);
  assert.equal(ok({ weatherMorning: "SNOW" }), false);
  assert.equal(ok({ workStart: "07:00", productiveHours: 8 }), true);
  assert.equal(ok({ date: "2026-02-30" }), false);
});

check("RDO validation: progress — a whole % from 0 to 100, at most 50 lines, each activity once; absent keeps them", () => {
  const ok = (progress: unknown) => rdoSchema.safeParse({ ...toRdoInput(EMPTY_RDO), progress }).success;
  assert.equal(ok([{ activityId: "a", percent: 0 }, { activityId: "b", percent: 100 }]), true);
  assert.equal(ok([]), true);
  assert.equal(ok(undefined), true, "an old tab sends none: the lines stay");
  assert.equal(ok([{ activityId: "a", percent: 101 }]), false);
  assert.equal(ok([{ activityId: "a", percent: -1 }]), false);
  assert.equal(ok([{ activityId: "a", percent: 2.5 }]), false);
  assert.equal(ok([{ activityId: " ", percent: 5 }]), false);
  assert.equal(ok([{ activityId: "a", percent: 5 }, { activityId: "a", percent: 6 }]), false);
  assert.equal(ok(Array.from({ length: RDO_PROGRESS_MAX_LINES + 1 }, (_, i) => ({ activityId: `a${i}`, percent: 1 }))), false);
  assert.deepEqual(EMPTY_RDO.progress, []);
});

check("photo type by the first bytes: JPEG, PNG and WebP; nothing else", () => {
  const b = (...xs: number[]) => Uint8Array.from(xs);
  const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));
  assert.equal(photoMimeFromBytes(b(0xff, 0xd8, 0xff, 0xe0, 0, 0)), "image/jpeg");
  assert.equal(photoMimeFromBytes(b(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0)), "image/png");
  assert.equal(photoMimeFromBytes(b(...ascii("RIFF"), 1, 2, 3, 4, ...ascii("WEBPVP8 "))), "image/webp");
  assert.equal(photoMimeFromBytes(b(...ascii("RIFF"), 1, 2, 3, 4, ...ascii("WAVEfmt "))), null);
  assert.equal(photoMimeFromBytes(b(...ascii("GIF89a"))), null);
  assert.equal(photoMimeFromBytes(b(...ascii("<html><script>"))), null);
  assert.equal(photoMimeFromBytes(b(0xff, 0xd8)), null);
  assert.equal(photoMimeFromBytes(b(0x89, 0x50, 0x4e, 0x47)), null); // PNG needs the whole 8-byte signature
  assert.equal(photoMimeFromBytes(new Uint8Array(0)), null);
});

check("photo size on the device: longer side 1600, proportion kept, never enlarged", () => {
  assert.deepEqual(fitWithin(4000, 3000, 1600), { width: 1600, height: 1200 });
  assert.deepEqual(fitWithin(3000, 4000, 1600), { width: 1200, height: 1600 });
  assert.deepEqual(fitWithin(800, 600, 1600), { width: 800, height: 600 });
  assert.deepEqual(fitWithin(0, 0, 1600), { width: 1, height: 1 });
});

check("device date of a photo: kept when sane, null otherwise", () => {
  const now = new Date("2026-12-02T15:00:00Z");
  assert.equal(takenAtFrom(String(Date.UTC(2026, 11, 2, 12)), now)?.toISOString(), "2026-12-02T12:00:00.000Z");
  for (const raw of [null, "", "abc", "12.5", "-1", String(Date.UTC(1999, 0, 1)), String(now.getTime() + 2 * 86_400_000)]) {
    assert.equal(takenAtFrom(raw, now), null, String(raw));
  }
});

check("the Brasília month starts at 03:00 UTC of day 1 (23:30 on 30/11 in Brasília is still November)", () => {
  assert.equal(brasiliaMonthStart(new Date("2026-12-01T02:30:00Z")).toISOString(), "2026-11-01T03:00:00.000Z");
  assert.equal(brasiliaMonthStart(new Date("2026-12-01T03:00:00Z")).toISOString(), "2026-12-01T03:00:00.000Z");
  assert.equal(brasiliaMonthStart(new Date("2027-01-15T12:00:00Z")).toISOString(), "2027-01-01T03:00:00.000Z");
});

check("the Brasília month (Painel and goals): 21:30 on 31/12 and 02:59Z on 01/01 are still December; shiftMonth crosses years", () => {
  assert.equal(brasiliaMonth(new Date("2027-01-01T00:30:00Z")), "2026-12");
  assert.equal(brasiliaMonth(new Date("2027-01-01T02:59:00Z")), "2026-12");
  assert.equal(brasiliaMonth(new Date("2027-01-01T03:00:00Z")), "2027-01");
  assert.equal(shiftMonth(brasiliaMonth(new Date("2027-01-01T02:59:00Z")), -5), "2026-07");
  assert.equal(shiftMonth("2026-12", 1), "2027-01");
  assert.equal(shiftMonth("2027-01", -1), "2026-12");
  assert.equal(shiftMonth("2026-03", -15), "2024-12");
  assert.equal(shiftMonth("2026-12", 0), "2026-12");
  assert.equal(monthStartInstant("2026-12").toISOString(), "2026-12-01T03:00:00.000Z");
  assert.equal(brasiliaYearStart(new Date("2027-01-01T02:59:00Z")).toISOString(), "2026-01-01T03:00:00.000Z");
  assert.equal(brasiliaYearStart(new Date("2027-01-01T03:00:00Z")).toISOString(), "2027-01-01T03:00:00.000Z");
  assert.equal(isMonth("2026-12"), true);
  for (const bad of ["2026-13", "2026-00", "2026-1", "26-12", "2026-12-01", ""]) {
    assert.equal(isMonth(bad), false, bad);
    assert.throws(() => monthStartInstant(bad), bad);
  }
});

check("Brasília days and months for the CRM lists and the Financeiro: day ranges, period starts, date-only month bounds", () => {
  // The Financeiro's months are date-only values (UTC midnight of the day), December crossing into January.
  const dec = monthDayBounds("2026-12");
  assert.equal(dec.start.toISOString(), "2026-12-01T00:00:00.000Z");
  assert.equal(dec.end.toISOString(), "2027-01-01T00:00:00.000Z");
  assert.equal(monthDayBounds("2026-02").end.toISOString(), "2026-03-01T00:00:00.000Z");
  for (const bad of ["2026-13", "2026-00", ""]) assert.throws(() => monthDayBounds(bad), bad);
  // A picker range of Brasília days: 00:00 of the first to the last millisecond of the last, as instants.
  const r = brasiliaDayRange("2026-12-09", "2026-12-09");
  assert.equal(r.gte?.toISOString(), "2026-12-09T03:00:00.000Z");
  assert.equal(r.lte?.toISOString(), "2026-12-10T02:59:59.999Z");
  assert.ok(new Date("2026-12-10T01:00:00Z") <= r.lte!, "22:00 on 09/12 in Brasília is still 09/12");
  assert.deepEqual(brasiliaDayRange("2026-02-30", "2026-12-09").gte, undefined, "a day that doesn't exist is ignored");
  assert.deepEqual(brasiliaDayRange(undefined, null), {});
  assert.equal(brasiliaDayRange("2026-12-01").lte, undefined);
  // Period starts at 22:00 on 30/11 in Brasília (01:00 on 01/12 in UTC): still November, still the 30th.
  const now = new Date("2026-12-01T01:00:00Z");
  assert.equal(periodStart("TODAY", now)?.toISOString(), "2026-11-30T03:00:00.000Z");
  assert.equal(periodStart("MONTH", now)?.toISOString(), "2026-11-01T03:00:00.000Z");
  assert.equal(periodStart("YEAR", new Date("2027-01-01T01:00:00Z"))?.toISOString(), "2026-01-01T03:00:00.000Z");
  assert.equal(periodStart("7D", now)?.toISOString(), "2026-11-24T01:00:00.000Z");
  assert.equal(periodStart("30D", now)?.toISOString(), "2026-11-01T01:00:00.000Z");
  assert.equal(periodStart("ALL", now), null);
  assert.equal(periodStart(undefined, now), null);
});

check("occurrence validation: kind, text, and each impact only with its switch", () => {
  const base = { ...emptyOccurrence("2026-12-02"), description: "Chuva forte parou a concretagem" };
  const ok = (v: object) => occurrenceSchema.safeParse({ ...base, ...v }).success;
  assert.equal(ok({}), true);
  assert.equal(ok({ kind: "ACCIDENT" }), true);
  assert.equal(ok({ kind: "FLOOD" }), false);
  assert.equal(ok({ description: "   " }), false);
  assert.equal(ok({ description: "x".repeat(5001) }), false);
  assert.equal(ok({ date: "2026-02-30" }), false);
  assert.equal(ok({ impactsSchedule: true, impactDays: 3 }), true);
  assert.equal(ok({ impactsSchedule: true, impactDays: null }), false);
  assert.equal(ok({ impactsSchedule: false, impactDays: 3 }), false);
  assert.equal(ok({ impactsSchedule: true, impactDays: 0 }), false);
  assert.equal(ok({ impactsCost: true, impactValue: 1500.5 }), true);
  assert.equal(ok({ impactsCost: true, impactValue: null }), false);
  assert.equal(ok({ impactsCost: false, impactValue: 10 }), false);
  assert.equal(ok({ impactsCost: true, impactValue: -1 }), false);
});

const doc = (iso: string, name: string): TimelineEvent => ({ kind: "document", at: new Date(iso), userId: null, name });
const names = (events: TimelineEvent[]) => events.map((e) => (e.kind === "document" ? e.name : ""));

check("timeline: newest first across sources, cut at the page size, cursor = the last one shown", () => {
  const a = [doc("2026-12-02T15:00:00Z", "a1"), doc("2026-12-01T15:00:00Z", "a2")];
  const b = [doc("2026-12-02T16:00:00Z", "b1"), doc("2026-11-30T10:00:00Z", "b2")];
  const page = mergeTimeline([a, b], 3);
  assert.deepEqual(names(page.events), ["b1", "a1", "a2"]);
  assert.equal(page.next?.toISOString(), "2026-12-01T15:00:00.000Z");
  const last = mergeTimeline([a, b], 10);
  assert.equal(last.events.length, 4);
  assert.equal(last.next, null);
  assert.deepEqual(mergeTimeline([[], []], 30), { events: [], next: null });
});

check("timeline: a tie at the cut goes whole into the page (the next page asks for older than that instant)", () => {
  const tied = mergeTimeline(
    [
      [doc("2026-12-02T16:00:00Z", "x1"), doc("2026-12-02T15:00:00Z", "x2")],
      [doc("2026-12-02T15:00:00Z", "y1"), doc("2026-12-02T14:00:00Z", "z")],
    ],
    2,
  );
  assert.deepEqual(names(tied.events).sort(), ["x1", "x2", "y1"]);
  assert.equal(tied.next?.toISOString(), "2026-12-02T15:00:00.000Z");
});

const addr = (o: Partial<GeoAddress> = {}): GeoAddress => ({
  zip: null,
  street: null,
  number: null,
  city: null,
  uf: null,
  ...o,
});

check("geo: what is geocodable, and when a save looks it up", () => {
  assert.equal(isGeocodable(addr()), false);
  assert.equal(isGeocodable(addr({ zip: "01310-100" })), true);
  assert.equal(isGeocodable(addr({ zip: "0131" })), false);
  assert.equal(isGeocodable(addr({ street: "Av. Paulista" })), false, "a street without a city is not enough");
  assert.equal(isGeocodable(addr({ street: "Av. Paulista", city: "São Paulo" })), true);
  const a = addr({ street: "Av. Paulista", number: "1000", city: "São Paulo", uf: "SP" });
  assert.equal(sameGeoAddress(a, { ...a, street: " av. paulista " }), true, "case and spaces do not move the obra");
  assert.equal(sameGeoAddress(a, { ...a, number: "1001" }), false);
  assert.equal(needsGeocode(null, a), true, "a new obra with an address");
  assert.equal(needsGeocode({ ...a, latitude: -23.56, longitude: -46.65 }, a), false, "same address, has coordinates");
  assert.equal(needsGeocode({ ...a, latitude: null, longitude: null }, a), true, "same address, still without: try again");
  assert.equal(needsGeocode({ ...a, latitude: -23.56, longitude: -46.65 }, { ...a, number: "1001" }), true, "moved");
  assert.equal(needsGeocode({ ...a, latitude: -23.56, longitude: -46.65 }, addr()), false, "no address: nothing to look up");
});

check("geo: the BrasilAPI and Nominatim URLs (structured search, Brazil only, one result)", () => {
  assert.equal(brasilApiCepUrl(BRASILAPI_BASE, "01310100"), "https://brasilapi.com.br/api/cep/v2/01310100");
  const u = new URL(
    nominatimSearchUrl(NOMINATIM_BASE, addr({ street: "Av. Paulista", number: "1000", city: "São Paulo", uf: "sp" }))!,
  );
  assert.equal(u.origin + u.pathname, "https://nominatim.openstreetmap.org/search");
  assert.equal(u.searchParams.get("street"), "1000 Av. Paulista");
  assert.equal(u.searchParams.get("city"), "São Paulo");
  assert.equal(u.searchParams.get("state"), "São Paulo");
  assert.equal(u.searchParams.get("countrycodes"), "br");
  assert.equal(u.searchParams.get("limit"), "1");
  assert.equal(u.searchParams.get("format"), "jsonv2");
  assert.equal(u.searchParams.get("postalcode"), null, "street + city: no CEP in the query");
  const byCep = new URL(nominatimSearchUrl(NOMINATIM_BASE, addr({ zip: "01310100" }))!);
  assert.equal(byCep.searchParams.get("postalcode"), "01310-100");
  assert.equal(byCep.searchParams.get("street"), null);
  assert.equal(nominatimSearchUrl(NOMINATIM_BASE, addr({ street: "Rua Sem Cidade" })), null);
});

check("geo: reading the answers, only coordinates inside Brazil", () => {
  assert.deepEqual(
    coordsFromBrasilApi({ location: { type: "Point", coordinates: { latitude: "-23.5613", longitude: "-46.6565" } } }),
    { lat: -23.5613, lng: -46.6565 },
  );
  assert.equal(coordsFromBrasilApi({ location: { type: "Point", coordinates: {} } }), null);
  assert.equal(coordsFromBrasilApi({ location: { coordinates: { latitude: "", longitude: "" } } }), null, "empty is not 0,0");
  assert.equal(coordsFromBrasilApi({ cep: "01310100" }), null);
  assert.equal(coordsFromBrasilApi(null), null);
  assert.deepEqual(coordsFromNominatim([{ lat: "-22.9068", lon: "-43.1729" }]), { lat: -22.9068, lng: -43.1729 });
  assert.equal(coordsFromNominatim([]), null);
  assert.equal(coordsFromNominatim({ error: "x" }), null);
  assert.equal(coordsFromNominatim([{ lat: "48.85", lon: "2.35" }]), null, "Paris is not a Brazilian obra");
  assert.equal(inBrazil({ lat: -3.85, lng: -32.42 }), true, "Fernando de Noronha");
  assert.equal(inBrazil({ lat: 0, lng: 0 }), false);
});

check("geo: the OpenStreetMap embed and link carry the point", () => {
  const p = { lat: -23.5613, lng: -46.6565 };
  const embed = new URL(osmEmbedUrl(p));
  assert.equal(embed.origin + embed.pathname, "https://www.openstreetmap.org/export/embed.html");
  assert.equal(embed.searchParams.get("marker"), "-23.561300,-46.656500");
  assert.equal(embed.searchParams.get("bbox"), "-46.660500,-23.565300,-46.652500,-23.557300");
  assert.equal(
    osmLinkUrl(p),
    "https://www.openstreetmap.org/?mlat=-23.561300&mlon=-46.656500#map=17/-23.561300/-46.656500",
  );
});

check("period: up to 31 days, start not after the end, real days; the default is the Brasília month so far", () => {
  assert.equal(RDO_PERIOD_MAX_DAYS, 31);
  assert.deepEqual(parseRdoPeriod("2026-11-01", "2026-11-30"), { from: "2026-11-01", to: "2026-11-30" });
  assert.deepEqual(parseRdoPeriod("2026-11-01", "2026-12-01"), { from: "2026-11-01", to: "2026-12-01" }, "31 days");
  assert.equal(parseRdoPeriod("2026-11-01", "2026-12-02"), null, "32 days");
  assert.deepEqual(parseRdoPeriod("2026-11-05", "2026-11-05"), { from: "2026-11-05", to: "2026-11-05" });
  assert.equal(parseRdoPeriod("2026-11-06", "2026-11-05"), null);
  assert.equal(parseRdoPeriod("2026-02-29", "2026-03-01"), null);
  assert.equal(parseRdoPeriod(null, "2026-11-05"), null);
  assert.equal(parseRdoPeriod("05/11/2026", "2026-11-05"), null);
  assert.deepEqual(
    defaultRdoPeriod(new Date("2026-12-01T02:00:00Z")),
    { from: "2026-11-01", to: "2026-11-30" },
    "23:00 of 30/11 in Brasília",
  );
  assert.deepEqual(defaultRdoPeriod(new Date("2026-12-03T15:00:00Z")), { from: "2026-12-01", to: "2026-12-03" });
});

const docObra: RdoDocumentData["obra"] = {
  id: "obra1",
  code: "0001/26",
  name: "Casa <Teste>",
  artNumber: null,
  street: "Rua A",
  number: "10",
  complement: null,
  neighborhood: null,
  city: "Campinas",
  uf: "SP",
  companyName: "Cliente & Cia",
  technicalLeadName: null,
  foremanName: null,
};
const docRdo = (number: number, date: string, status: string): RdoDocumentData["rdo"] => ({
  number,
  status,
  values: { ...EMPTY_RDO, date, labor: [{ supplierId: "", companyName: "", role: "Pedreiro", quantity: 3 }] },
  approvedAt: null,
  approvedByName: null,
  history: [],
  progress: [],
});
const docPhoto = (i: number) => ({ id: `f${i}`, name: `foto${i}.jpg`, takenAt: null });
const sheets = (html: string) => html.split('<div class="sheet">').length - 1;

check("period PDF: a cover, then one page per RDO in the order given, escaped, without photos by default", () => {
  const html = renderRdoPeriodDocument({
    orgName: "Construtora <X>",
    obra: docObra,
    from: "2026-11-01",
    to: "2026-11-30",
    withPhotos: false,
    drafts: 2,
    items: [
      { rdo: docRdo(3, "2026-11-03", "APPROVED"), photos: [], morePhotos: 0 },
      { rdo: docRdo(4, "2026-11-04", "SUBMITTED"), photos: [], morePhotos: 0 },
    ],
  });
  assert.equal(sheets(html), 3, "cover + 2");
  assert.ok(html.indexOf("Relatório Diário de Obra nº 3") < html.indexOf("Relatório Diário de Obra nº 4"));
  assert.ok(html.includes("01/11/2026 a 30/11/2026"));
  assert.ok(html.includes("2 RDOs: 1 aprovado, 1 aguardando aprovação."));
  assert.ok(html.includes("2 rascunhos do período ficam fora deste PDF."));
  assert.ok(!html.includes("<h2>Fotos</h2>") && !html.includes("<img"), "no photo section without fotos=1");
  assert.ok(html.includes("Construtora &lt;X&gt;") && html.includes("Casa &lt;Teste&gt;") && !html.includes("<Teste>"));
  assert.ok(html.includes(".sheet+.sheet{break-before:page}"));
});

check("period PDF: with photos, the ones given plus how many stayed out; an empty period says so", () => {
  const html = renderRdoPeriodDocument({
    orgName: "X",
    obra: docObra,
    from: "2026-11-01",
    to: "2026-11-30",
    withPhotos: true,
    drafts: 0,
    items: [{ rdo: docRdo(3, "2026-11-03", "APPROVED"), photos: [1, 2, 3, 4].map(docPhoto), morePhotos: 2 }],
  });
  assert.equal(html.split("<img ").length - 1, 4);
  assert.ok(html.includes("Mais 2 fotos deste RDO no sistema."));
  assert.ok(html.includes(`Até ${RDO_PERIOD_PHOTOS} fotos por RDO.`));
  const empty = renderRdoPeriodDocument({
    orgName: "X",
    obra: docObra,
    from: "2026-11-01",
    to: "2026-11-30",
    withPhotos: false,
    drafts: 1,
    items: [],
  });
  assert.equal(sheets(empty), 1);
  assert.ok(empty.includes("Nenhum RDO enviado no período."));
  assert.ok(empty.includes("1 rascunho do período fica fora deste PDF."));
});

check("the one-RDO document keeps one sheet and its photo section", () => {
  const html = renderRdoDocument({ orgName: "X", obra: docObra, rdo: docRdo(3, "2026-11-03", "APPROVED"), photos: [] });
  assert.equal(sheets(html), 1);
  assert.ok(html.includes('<h2>Fotos</h2><p class="empty">Sem fotos.</p>'));
  assert.ok(!html.includes("break-before"));
});

check("the RDO documents show the progress (code, activity, %), escaped and without values; none = no section", () => {
  const rdo = { ...docRdo(3, "2026-11-03", "APPROVED"), progress: [{ code: "1.2", name: "Alvenaria <bloco>", percent: 60 }] };
  const one = renderRdoDocument({ orgName: "X", obra: docObra, rdo, photos: [] });
  assert.ok(one.includes("<h2>Avanço das atividades</h2>"));
  assert.ok(one.includes("<td>1.2</td><td>Alvenaria &lt;bloco&gt;</td><td>60%</td>"));
  assert.ok(!one.includes("R$"));
  const period = renderRdoPeriodDocument({
    orgName: "X",
    obra: docObra,
    from: "2026-11-01",
    to: "2026-11-30",
    withPhotos: false,
    drafts: 0,
    items: [{ rdo, photos: [], morePhotos: 0 }],
  });
  assert.ok(period.includes("<h2>Avanço das atividades</h2>"));
  const none = renderRdoDocument({ orgName: "X", obra: docObra, rdo: docRdo(3, "2026-11-03", "APPROVED"), photos: [] });
  assert.ok(!none.includes("Avanço das atividades"));
});

const created = new Date("2026-12-01T12:00:00Z");
const act = (id: string, parentId: string | null, position: number, extra: Partial<ActivityRecord> = {}): ActivityRecord => ({
  id,
  parentId,
  position,
  createdAt: created,
  name: id.toUpperCase(),
  startDate: null,
  endDate: null,
  budget: null,
  ...extra,
});
const dd = (s: string) => new Date(`${s}T00:00:00Z`);
const dated = (start: string, end: string, budget: number | null = null) => ({ startDate: dd(start), endDate: dd(end), budget });
const treeA = [
  act("b", null, 7, dated("2026-12-01", "2026-12-10")),
  act("a", null, 3),
  act("a2", "a", 9, dated("2026-12-05", "2026-12-06", 100.1)),
  act("a1", "a", 2, dated("2026-11-01", "2026-11-30", 200.2)),
];

check("schedule: the code comes from the order among siblings, never from the stored position", () => {
  const rows = buildSchedule(treeA, "2026-12-03");
  assert.deepEqual(
    rows.map((r) => [r.id, r.code, r.depth]),
    [["a", "1", 1], ["a1", "1.1", 2], ["a2", "1.2", 2], ["b", "2", 1]],
  );
});

check("schedule: a group takes the first start, the last end, the sum of values and late if any leaf is late", () => {
  const [a] = buildSchedule(treeA, "2026-12-03");
  assert.deepEqual(
    [a.kind, a.start, a.end, a.days, a.budget, a.situation, a.height, a.childCount],
    ["group", "2026-11-01", "2026-12-06", 36, 300.3, "late", 2, 2],
  );
});

check("schedule: an activity is late only after its end day; an undated item adds its value to the group, never its dates nor its %", () => {
  const rows = buildSchedule(
    [
      act("g", null, 1),
      act("x", "g", 1, dated("2026-12-01", "2026-12-03", 50)),
      act("u", "g", 2, { budget: 30 }),
      act("v", "g", 3),
    ],
    "2026-12-03",
  );
  const by = new Map(rows.map((r) => [r.id, r]));
  assert.equal(by.get("x")!.situation, "onTime");
  const u = by.get("u")!;
  assert.deepEqual([u.kind, u.situation, u.start, u.end, u.budget, u.percent], ["undated", "noDates", null, null, 30, null]);
  assert.deepEqual([by.get("v")!.kind, by.get("v")!.budget], ["undated", null]);
  const g = by.get("g")!;
  assert.deepEqual([g.start, g.end, g.budget, g.situation], ["2026-12-01", "2026-12-03", 80, "onTime"]);
});

check("schedule: an empty group, or one with only undated items, has no dates and asks for them", () => {
  const rows = buildSchedule([act("g", null, 1), act("h", null, 2), act("u", "h", 1)], "2026-12-03");
  assert.deepEqual(
    rows.map((r) => [r.id, r.kind, r.situation]),
    [["g", "undated", "noDates"], ["h", "group", "noDates"], ["u", "undated", "noDates"]],
  );
});

check("schedule: a tie in position falls back to the creation, then to the id", () => {
  const at = (iso: string) => ({ createdAt: new Date(iso) });
  const rows = buildSchedule(
    [act("z", null, 1, at("2026-12-01T10:00:00Z")), act("y", null, 1, at("2026-12-01T09:00:00Z")), act("c", null, 1, at("2026-12-01T10:00:00Z"))],
    "2026-12-03",
  );
  assert.deepEqual(rows.map((r) => r.id), ["y", "c", "z"]);
});

check("schedule: a cycle or an orphan never loops and never vanishes", () => {
  const rows = buildSchedule([act("x", "y", 1), act("y", "x", 2), act("o", "missing", 5), act("r", null, 1)], "2026-12-03");
  assert.equal(rows.length, 4);
  assert.deepEqual(rows.slice(0, 2).map((r) => [r.id, r.code]), [["r", "1"], ["o", "2"]]);
  assert.deepEqual(new Set(rows.slice(2).map((r) => r.id)), new Set(["x", "y"]));
});

check("schedule: days count both ends; dates only from 2000 to 2100", () => {
  assert.equal(scheduleDays("2026-12-01", "2026-12-01"), 1);
  assert.equal(scheduleDays("2026-11-30", "2026-12-01"), 2);
  assert.equal(scheduleDays("2028-02-28", "2028-03-01"), 3);
  assert.ok(isScheduleDay("2000-01-01") && isScheduleDay("2100-12-31"));
  assert.ok(!isScheduleDay("1999-12-31") && !isScheduleDay("2101-01-01"));
  assert.ok(!isScheduleDay("0226-12-01") && !isScheduleDay("2026-02-30"));
});

check("schedule: never into its own subtree nor past 4 levels; into an activity it converts it", () => {
  // 1 a > 1.1 b > 1.1.1 c (activity); 2 d (activity); 3 e > 3.1 f > 3.1.1 g > 3.1.1.1 h (activity)
  const rows = buildSchedule(
    [
      act("a", null, 1),
      act("b", "a", 1),
      act("c", "b", 1, dated("2026-12-01", "2026-12-02")),
      act("d", null, 2, dated("2026-12-01", "2026-12-02")),
      act("e", null, 3),
      act("f", "e", 1),
      act("g", "f", 1),
      act("h", "g", 1, dated("2026-12-01", "2026-12-02")),
    ],
    "2026-12-03",
  );
  const where = (id: string) => moveTargets(rows, id).map((t) => `${t.parentId ?? "root"}${t.converts ? "*" : ""}`);
  assert.deepEqual(where("a"), ["d*", "e"]); // height 3: only under a first-level item outside its own branch
  assert.deepEqual(where("c"), ["root", "a", "d*", "e", "f", "g"]); // not b (its parent), not h (5 levels)
  assert.deepEqual(where("e"), []); // height 4 and already at the root
  assert.equal(SCHEDULE_MAX_DEPTH, 4);
});

check("schedule: a move into an undated item with a value converts it (its value goes); without a value it does not", () => {
  const rows = buildSchedule(
    [act("m", null, 1, dated("2026-12-01", "2026-12-02")), act("u", null, 2, { budget: 30 }), act("w", null, 3)],
    "2026-12-03",
  );
  const where = moveTargets(rows, "m").map((t) => `${t.parentId ?? "root"}${t.converts ? "*" : ""}`);
  assert.deepEqual(where, ["u*", "w"]);
});

check("schedule: turning an item into a group clears something only for an activity or an undated item with a value", () => {
  assert.equal(clearsAsParent({ kind: "activity", budget: null }), true);
  assert.equal(clearsAsParent({ kind: "undated", budget: 30 }), true);
  assert.equal(clearsAsParent({ kind: "undated", budget: null }), false);
  assert.equal(clearsAsParent({ kind: "group", budget: 80 }), false);
});

check("schedule item: stored with both dates or none, the value with or without dates, 0 or less as no value", () => {
  assert.deepEqual(activityFields({ budget: 12.345 }), { startDate: null, endDate: null, budget: 12.35 });
  assert.equal(activityFields({ budget: 0 }).budget, null);
  assert.equal(activityFields({ budget: -5 }).budget, null);
  assert.equal(activityFields({ budget: null }).budget, null);
  assert.deepEqual(activityFields({}), { startDate: null, endDate: null, budget: null });
  assert.deepEqual(activityFields({ startDate: "2026-12-01", endDate: "2026-12-03", budget: 10 }), {
    startDate: dd("2026-12-01"),
    endDate: dd("2026-12-03"),
    budget: 10,
  });
  // Only one date never reaches here (the zod refuses it); if it did, no date is stored.
  assert.deepEqual(activityFields({ startDate: "2026-12-01", budget: 10 }), { startDate: null, endDate: null, budget: 10 });
});

const pe = (activityId: string, day: string, status: ProgressEntry["status"], percent: number): ProgressEntry => ({
  activityId,
  day,
  status,
  percent,
});

check("progress: the approved RDO of the latest day sets the %; a draft never counts", () => {
  const off = officialProgress([
    pe("x", "2026-12-01", "APPROVED", 30),
    pe("x", "2026-12-03", "APPROVED", 50),
    pe("x", "2026-12-02", "APPROVED", 90),
    pe("x", "2026-12-04", "DRAFT", 80),
    pe("y", "2026-12-04", "DRAFT", 10),
  ]);
  assert.deepEqual(off.get("x"), { percent: 50, pending: null });
  assert.equal(off.has("y"), false, "a draft alone gives no official %");
});

check("progress: a submitted RDO newer than the official one waits for approval; an older one does not", () => {
  const off = officialProgress([
    pe("x", "2026-12-03", "APPROVED", 50),
    pe("x", "2026-12-05", "SUBMITTED", 70),
    pe("x", "2026-12-04", "SUBMITTED", 60),
    pe("y", "2026-12-03", "APPROVED", 50),
    pe("y", "2026-12-02", "SUBMITTED", 40),
    pe("z", "2026-12-02", "SUBMITTED", 20),
  ]);
  assert.deepEqual(off.get("x"), { percent: 50, pending: { percent: 70, day: "2026-12-05" } });
  assert.deepEqual(off.get("y"), { percent: 50, pending: null });
  assert.deepEqual(off.get("z"), { percent: 0, pending: { percent: 20, day: "2026-12-02" } });
});

check("progress: a reopened or returned RDO leaves the count at once; the previous approved one counts again", () => {
  const lines = (status: ProgressEntry["status"]) => [pe("x", "2026-12-01", "APPROVED", 30), pe("x", "2026-12-03", status, 60)];
  assert.equal(officialProgress(lines("APPROVED")).get("x")!.percent, 60);
  assert.deepEqual(officialProgress(lines("DRAFT")).get("x"), { percent: 30, pending: null }, "reopened or returned");
  assert.deepEqual(officialProgress(lines("SUBMITTED")).get("x"), { percent: 30, pending: { percent: 60, day: "2026-12-03" } });
});

check("progress: the previous % of an RDO counts only approved RDOs of earlier days", () => {
  const entries = [pe("x", "2026-12-01", "APPROVED", 30), pe("x", "2026-12-03", "APPROVED", 60), pe("x", "2026-12-02", "SUBMITTED", 45)];
  assert.equal(officialProgress(entries, "2026-12-03").get("x")!.percent, 30, "the RDO's own day is out");
  assert.equal(officialProgress(entries, "2026-12-04").get("x")!.percent, 60);
  assert.equal(officialProgress(entries, "2026-12-01").has("x"), false);
});

// g = 1 (p = 1.1: 10 days, R$ 300; q = 1.2: 5 days, R$ 100); r = 2 (30 days, R$ 600).
const leaves3 = [
  act("g", null, 1),
  act("p", "g", 1, dated("2026-12-01", "2026-12-10", 300)),
  act("q", "g", 2, dated("2026-12-01", "2026-12-05", 100)),
  act("r", null, 2, dated("2026-11-01", "2026-11-30", 600)),
];
const approvedAt = (o: Record<string, number>) =>
  scheduleProgress(Object.entries(o).map(([id, p]) => pe(id, "2026-12-01", "APPROVED", p)));
const byId = (rows: ScheduleRow[]) => new Map(rows.map((r) => [r.id, r]));
const noQValue = leaves3.map((r) => (r.id === "q" ? { ...r, budget: null } : r));

check("schedule: weights by value only when every dated activity has one; otherwise by duration", () => {
  assert.equal(activityWeights(buildSchedule(leaves3, "2026-12-03")).by, "budget");
  const w = activityWeights(buildSchedule(noQValue, "2026-12-03"));
  assert.equal(w.by, "duration");
  assert.deepEqual([...w.weight.entries()].sort(), [["p", 10], ["q", 5], ["r", 30]]);
});

check("schedule: a group's % is the weighted mean of its activities, rounded down; 100 only when all are 100", () => {
  const rows = byId(buildSchedule(leaves3, "2026-12-03", approvedAt({ p: 50, q: 100 })));
  // By value: (300·50 + 100·100) / 400 = 62.5 → 62.
  assert.deepEqual(["g", "p", "q", "r"].map((id) => rows.get(id)!.percent), [62, 50, 100, 0]);
  // By duration: (10·50 + 5·100) / 15 = 66.7 → 66.
  assert.equal(byId(buildSchedule(noQValue, "2026-12-03", approvedAt({ p: 50, q: 100 }))).get("g")!.percent, 66);
  // (300·100 + 100·99) / 400 = 99.75: never 100 while one is below.
  assert.equal(byId(buildSchedule(leaves3, "2026-12-03", approvedAt({ p: 100, q: 99 }))).get("g")!.percent, 99);
  const all = byId(buildSchedule(leaves3, "2026-12-03", approvedAt({ p: 100, q: 100 }))).get("g")!;
  assert.deepEqual([all.percent, all.situation], [100, "done"]);
  assert.equal(buildSchedule([act("u", null, 1)], "2026-12-03")[0].percent, null, "an undated item has no %");
});

check("schedule: done at 100%, late after the end below 100%, on time otherwise; a group is late if any is", () => {
  const ok = byId(buildSchedule(leaves3, "2026-12-07", approvedAt({ q: 100, r: 100 })));
  assert.deepEqual(["p", "q", "r", "g"].map((id) => ok.get(id)!.situation), ["onTime", "done", "done", "onTime"]);
  const late = byId(buildSchedule(leaves3, "2026-12-07", approvedAt({ q: 90 })));
  assert.deepEqual(["q", "r", "g"].map((id) => late.get(id)!.situation), ["late", "late", "late"]);
});

check("schedule: waiting for approval and the lock come from the RDOs (a draft locks too); without them, nothing", () => {
  const p = scheduleProgress([pe("p", "2026-12-02", "SUBMITTED", 40), pe("q", "2026-12-02", "DRAFT", 10)]);
  const rows = byId(buildSchedule(leaves3, "2026-12-03", p));
  assert.deepEqual([rows.get("p")!.percent, rows.get("p")!.pending, rows.get("p")!.locked], [0, { percent: 40, day: "2026-12-02" }, true]);
  assert.deepEqual(["q", "r", "g"].map((id) => rows.get(id)!.locked), [true, false, false]);
  const none = buildSchedule(leaves3, "2026-12-03");
  assert.ok(none.every((x) => !x.locked && x.pending === null));
  assert.deepEqual(none.map((x) => x.percent), [0, 0, 0, 0]);
});

check("progress: only a dated activity of this schedule takes progress; the bad line is pointed at", () => {
  const rows = buildSchedule([...leaves3, act("u", null, 3)], "2026-12-03");
  assert.equal(invalidProgressLine(rows, [{ activityId: "p" }, { activityId: "r" }]), null);
  assert.equal(invalidProgressLine(rows, [{ activityId: "p" }, { activityId: "g" }]), 2, "a group");
  assert.equal(invalidProgressLine(rows, [{ activityId: "u" }]), 1, "no dates");
  assert.equal(invalidProgressLine(rows, [{ activityId: "q" }, { activityId: "p" }, { activityId: "other" }]), 3, "not here");
});

check("progress: the RDO offers the activities of the day and the late ones first, with the previous %, never a value", () => {
  // s = 1 (future), g = 2 (p = 2.1, q = 2.2), r = 3 (ended at 100%).
  const rows = buildSchedule([act("s", null, 0, dated("2027-01-04", "2027-01-08")), ...leaves3], "2026-12-07");
  const previous = officialProgress(
    [pe("r", "2026-11-28", "APPROVED", 100), pe("q", "2026-12-07", "APPROVED", 100)],
    "2026-12-07",
  );
  const choices = progressChoices(rows, previous, "2026-12-07");
  assert.deepEqual(
    choices.map((c) => [c.code, c.id, c.previous, c.suggested]),
    [
      ["2.1", "p", 0, true],
      ["2.2", "q", 0, true], // ended on 05/12 below 100% before this day (07/12 is this RDO's own day)
      ["1", "s", 0, false],
      ["3", "r", 100, false],
    ],
  );
  assert.ok(choices.every((c) => !("budget" in c)));
});

check("progress labels: in the schedule's order, with today's code and name", () => {
  const labels = activityLabels(buildSchedule(leaves3, "2026-12-03"));
  assert.deepEqual(
    labelProgress(
      [{ activityId: "r", percent: 10 }, { activityId: "p", percent: 20 }, { activityId: "gone", percent: 5 }],
      labels,
    ),
    [
      { activityId: "p", code: "1.1", name: "P", percent: 20 },
      { activityId: "r", code: "2", name: "R", percent: 10 },
      { activityId: "gone", code: "—", name: "—", percent: 5 },
    ],
  );
});

check("payment day: the form's UTC midnight is that day; any other instant is its Brasília day", () => {
  assert.equal(paymentDay(new Date("2026-11-09T00:00:00.000Z")), "2026-11-09");
  assert.equal(paymentDay(new Date("2026-11-09T02:59:59.000Z")), "2026-11-08");
  assert.equal(paymentDay(new Date("2026-11-09T03:00:00.000Z")), "2026-11-09");
  // "Mark as paid" exactly at 21:00:00.000 in Brasília on 09/11 reads as the form's 10/11 (accepted, spec §3).
  assert.equal(paymentDay(new Date("2026-11-10T00:00:00.000Z")), "2026-11-10");
});

check("curve calendar: weeks Monday to Sunday, months to their last day, days across the year", () => {
  for (const d of ["2026-11-30", "2026-12-04", "2026-12-06"]) {
    assert.deepEqual(weekOf(d), { monday: "2026-11-30", sunday: "2026-12-06" });
  }
  assert.deepEqual(monthOf("2024-02-10"), { first: "2024-02-01", last: "2024-02-29" });
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  assert.equal(addDays("2026-03-01", -1), "2026-02-28");
  // The Financeiro's due-date shortcuts: a leap day, and +30 across a month.
  assert.equal(addDays("2024-02-28", 1), "2024-02-29");
  assert.equal(addDays("2027-01-14", 30), "2027-02-13");
});

check("calendar day: a stored day (UTC midnight) is that day, any other instant its Brasília day", () => {
  assert.equal(calendarDay(new Date("2027-01-15T00:00:00.000Z")), "2027-01-15");
  assert.equal(calendarDay("2027-01-16T01:30:00.000Z"), "2027-01-15"); // 22:30 on 15/01 in Brasília
  assert.equal(calendarDay(new Date("2027-01-16T02:59:59.999Z")), "2027-01-15");
  assert.equal(calendarDay(new Date("2027-01-16T03:00:00.000Z")), "2027-01-16");
  assert.equal(paymentDay, calendarDay, "paymentDay is the same rule");
});

check("formatCalendarDay: the same text in Brasília (the browser) and in UTC (the server), in the screen's language", () => {
  const original = process.env.TZ;
  try {
    for (const [tz, offset] of [["America/Sao_Paulo", 180], ["UTC", 0]] as const) {
      process.env.TZ = tz;
      assert.equal(new Date("2027-01-15T12:00:00Z").getTimezoneOffset(), offset, `the zone really is ${tz}`);
      assert.deepEqual(
        [
          formatCalendarDay(dayToDate("2027-01-15")),
          formatCalendarDay("2027-01-16T01:30:00.000Z"),
          formatCalendarDay(dayToDate("2027-01-15"), "en"),
          formatCalendarDay(dayToDate("2027-01-15"), "pt-BR", { year: "2-digit" }),
          formatCalendarDay(null),
        ],
        ["15/01/2027", "15/01/2027", "01/15/2027", "15/01/27", "—"],
        tz,
      );
    }
  } finally {
    if (original === undefined) delete process.env.TZ;
    else process.env.TZ = original;
  }
});

check("curve: planned fraction 0 before the start, linear counting both ends, 1 from the end on", () => {
  assert.equal(plannedFraction("2026-11-02", "2026-11-08", "2026-11-01"), 0);
  assert.equal(plannedFraction("2026-11-02", "2026-11-08", "2026-11-02"), 1 / 7);
  assert.equal(plannedFraction("2026-11-02", "2026-11-08", "2026-11-05"), 4 / 7);
  assert.equal(plannedFraction("2026-11-02", "2026-11-08", "2026-11-08"), 1);
  assert.equal(plannedFraction("2026-11-02", "2026-11-08", "2026-11-20"), 1);
});

check("curve axis: a point per week up to 104, then per month up to 240, then none", () => {
  const w = curveAxis("2026-11-04", "2026-11-30");
  assert.equal(w?.step, "week");
  assert.deepEqual(w?.periods.map((p) => [p.from, p.day]), [
    ["2026-11-02", "2026-11-08"],
    ["2026-11-09", "2026-11-15"],
    ["2026-11-16", "2026-11-22"],
    ["2026-11-23", "2026-11-29"],
    ["2026-11-30", "2026-12-06"],
  ]);
  assert.equal(curveAxis("2024-01-01", "2025-12-28")?.periods.length, 104);
  const m = curveAxis("2024-01-01", "2025-12-29");
  assert.equal(m?.step, "month");
  assert.equal(m?.periods.length, 24);
  assert.deepEqual(m?.periods[0], { from: "2024-01-01", day: "2024-01-31" });
  assert.equal(m?.periods[23].day, "2025-12-31");
  assert.equal(curveAxis("2000-01-01", "2019-12-31")?.periods.length, 240);
  assert.equal(curveAxis("2000-01-01", "2020-01-01"), null);
});

const historyEntries = [
  pe("x", "2026-11-05", "APPROVED", 50),
  pe("x", "2026-11-12", "APPROVED", 80),
  pe("x", "2026-11-20", "SUBMITTED", 90),
  pe("x", "2026-11-21", "DRAFT", 95),
];

check("curve: the % on a day is the approved RDO of the latest day up to it; submitted and draft never count", () => {
  const p = approvedHistory(historyEntries);
  assert.deepEqual(
    ["2026-11-04", "2026-11-05", "2026-11-11", "2026-11-12", "2026-12-31"].map((d) => p("x", d)),
    [0, 50, 50, 80, 80],
  );
  assert.equal(p("nobody", "2026-12-31"), 0);
  // On the last day it is the official % of the schedule.
  assert.equal(p("x", "2026-12-31"), officialProgress(historyEntries).get("x")?.percent);
});

// Two one-week activities: X 02–08/11 (R$ 700) and Y 09–15/11 (R$ 300). Weights by value: 0.7 and 0.3.
const curveRecords = (yBudget: number | null = 300, xBudget: number | null = 700) => [
  act("x", null, 1, dated("2026-11-02", "2026-11-08", xBudget)),
  act("y", null, 2, dated("2026-11-09", "2026-11-15", yBudget)),
];
const curveOf = (
  entries: ProgressEntry[],
  asOf: string,
  payments: { day: string; amount: number }[] | null = null,
  records = curveRecords(),
) => buildSCurve({ rows: buildSchedule(records, asOf, scheduleProgress(entries)), entries, payments, asOf }) as SCurve;
const curveEntries = [pe("x", "2026-11-05", "APPROVED", 50), pe("y", "2026-11-10", "SUBMITTED", 100)];
const curvePayments = [
  { day: "2026-11-09", amount: 100 },
  { day: "2026-11-03", amount: 50 },
  { day: "2026-11-25", amount: 7 },
];

check("curve: physical planned by the weights, actual only from approved RDOs, up to the curve's today", () => {
  const c = curveOf(curveEntries, "2026-11-18");
  assert.equal(c.step, "week");
  assert.equal(c.weightsBy, "budget");
  assert.deepEqual(c.points.map((p) => p.day), ["2026-11-08", "2026-11-15", "2026-11-22"]);
  assert.deepEqual(c.points.map((p) => p.planned), [70, 100, 100]);
  assert.deepEqual(c.points.map((p) => p.actual), [35, 35, 35]);
  assert.deepEqual(c.now, { planned: 100, actual: 35 });
  const approved = curveOf([curveEntries[0], pe("y", "2026-11-10", "APPROVED", 100)], "2026-11-18");
  assert.deepEqual(approved.points.map((p) => p.actual), [35, 65, 65]);
});

check("curve: a period that starts after the curve's today has no actual, measured nor paid", () => {
  const c = curveOf(curveEntries, "2026-11-06", curvePayments);
  assert.deepEqual(c.points.map((p) => p.day), ["2026-11-08", "2026-11-15"]);
  // The first point is the last one with a real day: it takes every payment (decision 3), the later ones included.
  assert.deepEqual(c.points.map((p) => [p.actual, p.measuredValue, p.paidValue]), [
    [35, 350, 157],
    [null, null, null],
  ]);
});

check("curve: financial planned and measured by value; paid by day, every payment in the last point", () => {
  const c = curveOf(curveEntries, "2026-11-18", curvePayments);
  assert.equal(c.financial, true);
  assert.equal(c.paid, true);
  assert.equal(c.withoutBudget, 0);
  assert.deepEqual(c.points.map((p) => p.plannedValue), [700, 1000, 1000]);
  assert.deepEqual(c.points.map((p) => p.measuredValue), [350, 350, 350]);
  // 03/11 in the first week, the Monday 09/11 in the second, the 25/11 (after today) in the last point.
  assert.deepEqual(c.points.map((p) => p.paidValue), [50, 150, 157]);
  assert.equal(curveOf(curveEntries, "2026-11-18").paid, false);
});

check("curve: one activity without value → weights by duration; the financial counts it zero and says so", () => {
  const c = curveOf(curveEntries, "2026-11-18", null, curveRecords(null));
  assert.equal(c.weightsBy, "duration");
  assert.deepEqual(c.points.map((p) => p.planned), [50, 100, 100]);
  assert.equal(c.withoutBudget, 1);
  assert.deepEqual(c.points.map((p) => p.plannedValue), [700, 700, 700]);
  // Measured by the value, never by the weight (here the duration: 7 days).
  assert.deepEqual(c.points.map((p) => p.measuredValue), [350, 350, 350]);
  const none = curveOf(curveEntries, "2026-11-18", curvePayments, curveRecords(null, null));
  assert.equal(none.financial, false);
  assert.equal(none.paid, false);
  assert.deepEqual(none.points.map((p) => [p.plannedValue, p.measuredValue, p.paidValue]), [
    [null, null, null],
    [null, null, null],
    [null, null, null],
  ]);
});

check("curve: the actual reaches 100 only when every activity is at 100, as a group's % (nit c)", () => {
  // R$ 1 at 0% against R$ 100 million at 100%: 99.999999% is still not done.
  const records = [
    act("x", null, 1, dated("2026-11-02", "2026-11-08", 1)),
    act("y", null, 2, dated("2026-11-09", "2026-11-15", 100_000_000)),
  ];
  const entries = [pe("y", "2026-11-12", "APPROVED", 100)];
  const almost = curveOf(entries, "2026-11-18", null, records);
  assert.deepEqual(almost.now, { planned: 100, actual: 99 });
  assert.equal(almost.points[2].actual, 99.9);
  const rows = buildSchedule(records, "2026-11-18", scheduleProgress(entries));
  assert.equal(planNumbers(rows, entries, "2026-11-18", "2026-11-18")?.actual, 99);
  const all = [...entries, pe("x", "2026-11-12", "APPROVED", 100)];
  const done = curveOf(all, "2026-11-18", null, records);
  assert.deepEqual([done.now.actual, done.points[2].actual], [100, 100]);
});

check("curve: no dated activity → no curve; more than 20 years → too long", () => {
  assert.equal(
    buildSCurve({ rows: buildSchedule([act("g", null, 1)], "2026-12-04"), entries: [], payments: null, asOf: "2026-12-04" }),
    null,
  );
  const long = buildSchedule([act("l", null, 1, dated("2000-01-01", "2026-12-31"))], "2026-12-04");
  assert.deepEqual(buildSCurve({ rows: long, entries: [], payments: null, asOf: "2026-12-04" }), { tooLong: true });
});

check("curve: without permission every amount goes, the physical curve stays", () => {
  const c = withoutValues(curveOf(curveEntries, "2026-11-18", curvePayments)) as SCurve;
  assert.equal(c.financial, false);
  assert.equal(c.paid, false);
  assert.equal(c.withoutBudget, 0);
  assert.deepEqual(c.points.map((p) => [p.planned, p.actual, p.plannedValue, p.measuredValue, p.paidValue]), [
    [70, 35, null, null, null],
    [100, 35, null, null, null],
    [100, 35, null, null, null],
  ]);
  assert.equal(withoutValues(null), null);
  assert.deepEqual(withoutValues({ tooLong: true }), { tooLong: true });
});

check("curve: an undated item with a value stays out of the weights and of the curve, which tells how much is out", () => {
  const records = [...curveRecords(), act("u", null, 3, { budget: 1000 })];
  const w = activityWeights(buildSchedule(records, "2026-11-18", scheduleProgress(curveEntries)));
  assert.equal(w.by, "budget");
  assert.deepEqual([...w.weight.keys()], ["x", "y"]);
  const c = curveOf(curveEntries, "2026-11-18", curvePayments, records);
  assert.equal(c.undatedValue, 1000);
  assert.equal(c.withoutBudget, 0);
  assert.deepEqual(c.points.map((p) => p.planned), [70, 100, 100]);
  assert.deepEqual(c.points.map((p) => p.plannedValue), [700, 1000, 1000]);
  assert.equal((withoutValues(c) as SCurve).undatedValue, 0);
  assert.equal(curveOf(curveEntries, "2026-11-18").undatedValue, 0);
});

check("curve: no value on the dated activities, one only on an undated item: no financial curve, the amount still told", () => {
  const c = curveOf(curveEntries, "2026-11-18", curvePayments, [...curveRecords(null, null), act("u", null, 3, { budget: 250.5 })]);
  assert.deepEqual([c.financial, c.paid, c.weightsBy, c.undatedValue], [false, false, "duration", 250.5]);
});

check("curve today: today for an open obra; a closed one stops at its last end or last approved RDO, never after today", () => {
  const rows = buildSchedule([act("c", null, 1, dated("2025-01-06", "2025-01-12", 100))], "2026-12-04");
  assert.equal(curveToday("2026-12-04", false, null, rows), "2026-12-04");
  assert.equal(curveToday("2026-12-04", true, null, rows), "2025-01-12");
  assert.equal(curveToday("2026-12-04", true, "2025-02-03", rows), "2025-02-03");
  // Closed before its planned end (cancelled, or delivered early): the curve's today is today, never 2027.
  const early = buildSchedule([act("e", null, 1, dated("2026-11-02", "2027-03-31", 100))], "2026-12-04");
  assert.equal(curveToday("2026-12-04", true, null, early), "2026-12-04");
  const closed = buildSCurve({ rows, entries: [], payments: [{ day: "2026-11-20", amount: 10 }], asOf: "2025-01-12" }) as SCurve;
  assert.deepEqual(closed.points.map((p) => [p.day, p.paidValue]), [["2025-01-12", 10]]);
});

check("Geral: planned × actual today (whole, rounded down), late activities and this week's plan (up to 30)", () => {
  const c = buildSchedule(curveRecords(), "2026-12-04", scheduleProgress(curveEntries));
  const n = planNumbers(c, curveEntries, "2026-12-04", "2026-12-04");
  assert.deepEqual([n?.planned, n?.actual, n?.late], [100, 35, 2]);
  assert.deepEqual(n?.week, { monday: "2026-11-30", sunday: "2026-12-06", items: [], more: 0 });
  const week = [
    act("r", null, 1, dated("2026-11-01", "2026-11-30")), // ends on the Monday: in
    act("p", null, 2, dated("2026-12-06", "2026-12-30")), // starts on the Sunday: in
    act("o", null, 3, dated("2026-11-01", "2026-11-29")), // ended the Sunday before: out
    act("n", null, 4, dated("2026-12-07", "2026-12-10")), // starts the next Monday: out
    ...Array.from({ length: 30 }, (_, i) => act(`z${i}`, null, 5 + i, dated("2026-12-01", "2026-12-02"))),
  ];
  const w = planNumbers(buildSchedule(week, "2026-12-04"), [], "2026-12-04", "2026-12-04");
  assert.deepEqual(w?.week.items.slice(0, 2).map((i) => [i.code, i.name, i.percent, i.situation]), [
    ["1", "R", 0, "late"],
    ["2", "P", 0, "onTime"],
  ]);
  assert.equal(w?.week.items.length, 30);
  assert.equal(w?.week.more, 2);
  assert.equal(planNumbers(buildSchedule([act("g", null, 1)], "2026-12-04"), [], "2026-12-04", "2026-12-04"), null);
});

check("schedule sheet: headers without case or accents, siblings by number, gaps renumbered with the old code kept", () => {
  const r = parseScheduleRows([
    [],
    ["Item", "Descrição", "Data Início", "Término", "Valor Orçado"],
    ["1", "Fundação", null, null, null],
    ["1.10", "Estacas", "01/12/2026", "05/12/2026", "1.234,56"],
    ["1.2", "Sapatas", "2026-12-06", "2026-12-10", 1500],
    ["3", "Estrutura", "06/12/2026 08:00", "20/12/2026", ""],
  ]);
  assert.deepEqual(r.errors, []);
  assert.deepEqual(
    r.items.map((i) => [i.original, i.code, i.group]),
    [["1", "1", true], ["1.2", "1.1", false], ["1.10", "1.2", false], ["3", "2", false]],
  );
  const estacas = r.items.find((i) => i.original === "1.10")!;
  assert.deepEqual(
    [estacas.line, estacas.start, estacas.end, estacas.budget, estacas.raw.value],
    [4, "2026-12-01", "2026-12-05", 1234.56, "1.234,56"],
  );
  assert.equal(r.items[3].start, "2026-12-06"); // the hour another system wrote is dropped
  assert.deepEqual(r.warnings, [{ line: 4, code: "renumbered", count: 3 }]);
});

check("schedule sheet: the main header name wins over a synonym in another column", () => {
  const r = parseScheduleRows([["Item", "Código", "Nome", "Início", "Fim"], ["9", "1", "A", "01/12/2026", "02/12/2026"]]);
  assert.deepEqual(r.items.map((i) => i.key), ["1"]);
});

check("schedule sheet: dates in text, an Excel serial, never a 2-digit year, only 2000 to 2100", () => {
  assert.equal(parseImportDay("3/12/2026"), "2026-12-03");
  assert.equal(parseImportDay("2026-12-03T10:00:00Z"), "2026-12-03");
  assert.equal(parseImportDay("03/12/2026 14:30:00"), "2026-12-03");
  assert.equal(parseImportDay(46359), "2026-12-03");
  assert.equal(parseImportDay("03/12/26"), null);
  assert.equal(parseImportDay("31/02/2026"), null);
  assert.equal(parseImportDay("Wed Dec 02 2026 21:00:00 GMT-0300"), null); // what cell.text gives for a date
  const r = parseScheduleRows([
    ["código", "nome", "início", "fim"],
    ["1", "A", "01/01/1999", "02/01/1999"],
    ["2", "B", 46359, 46360],
  ]);
  assert.deepEqual(r.errors, [{ line: 2, code: "dateRange" }]);
  assert.deepEqual([r.items[1].start, r.items[1].end], ["2026-12-03", "2026-12-04"]);
});

check("schedule sheet: amounts in reais, read the Brazilian way; 0 counts as no value, as on the screen", () => {
  assert.equal(parseBrlAmount("1.234,56"), 1234.56);
  assert.equal(parseBrlAmount("1234,5"), 1234.5);
  assert.equal(parseBrlAmount("R$ 1.234"), 1234);
  assert.equal(parseBrlAmount("1.234"), 1234);
  assert.equal(parseBrlAmount("1234.56"), 1234.56);
  assert.equal(parseBrlAmount(1500.456), 1500.46);
  assert.equal(parseBrlAmount("1,234.56"), null); // English format: refused, never misread
  assert.equal(parseBrlAmount("-3"), null);
  assert.equal(parseBrlAmount(1e15), null);
  assert.equal(parseBrlAmount("abc"), null);
  const zero = parseScheduleRows([
    ["codigo", "nome", "inicio", "fim", "valor"],
    ["1", "A", "01/12/2026", "02/12/2026", "0,00"],
    ["2", "B", "01/12/2026", "02/12/2026", 0],
  ]);
  assert.deepEqual(zero.errors, []);
  assert.deepEqual(zero.items.map((i) => i.budget), [null, null]);
});

check("schedule sheet: each problem points at its line", () => {
  const r = parseScheduleRows([
    ["codigo", "nome", "inicio", "fim", "valor"],
    ["1", "A", "01/12/2026", "02/12/2026", ""],
    ["1", "Repetido", "01/12/2026", "02/12/2026", ""],
    ["1.a", "X", "", "", ""],
    ["0", "Zero", "", "", ""],
    ["1.1.1.1.1", "Fundo", "", "", ""],
    ["5.1", "Sem pai", "01/12/2026", "02/12/2026", ""],
    ["2", "", "01/12/2026", "02/12/2026", ""],
    ["3", "x".repeat(161), "01/12/2026", "02/12/2026", ""],
    ["4", "Sem fim", "01/12/2026", "", ""],
    ["6", "Invertida", "10/12/2026", "01/12/2026", ""],
    ["7", "Valor", "01/12/2026", "02/12/2026", "-5"],
    ["8", "Grupo", "01/12/2026", "02/12/2026", "10"],
    ["8.1", "Filho", "01/12/2026", "02/12/2026", ""],
  ]);
  assert.deepEqual(
    r.errors.map((e) => [e.line, e.code]),
    [
      [3, "codeRepeated"],
      [4, "codeFormat"],
      [5, "codeFormat"],
      [6, "tooDeep"],
      [7, "parentMissing"],
      [8, "nameMissing"],
      [9, "nameLong"],
      [10, "dateMissing"],
      [11, "endBeforeStart"],
      [12, "valueInvalid"],
    ],
  );
  assert.ok(r.warnings.some((w) => w.line === 13 && w.code === "groupFieldsIgnored"));
});

check("schedule sheet: a leaf with neither date is an undated item that keeps its value, with a warning; only one date is an error", () => {
  const r = parseScheduleRows([
    ["codigo", "nome", "inicio", "fim", "valor"],
    ["1", "Grupo", "", "", ""],
    ["1.1", "Sem datas", "", "", "1.000,00"],
    ["2", "Sem nada", "", "", ""],
    ["3", "Sem fim", "01/12/2026", "", "10"],
    ["4", "Sem início", "", "02/12/2026", ""],
  ]);
  assert.deepEqual(r.errors.map((e) => [e.line, e.code]), [[5, "dateMissing"], [6, "dateMissing"]]);
  assert.deepEqual(r.warnings, [{ line: 3, code: "undatedLeaf", count: 2 }]);
  const by = new Map(r.items.map((i) => [i.original, i]));
  assert.deepEqual([by.get("1.1")!.start, by.get("1.1")!.end, by.get("1.1")!.budget], [null, null, 1000]);
  assert.deepEqual([by.get("2")!.start, by.get("2")!.end, by.get("2")!.budget], [null, null, null]);
  assert.equal(by.get("1")!.group, true);
  // A whole budget sheet without dates is one warning, so the next one (here a renumbered code) is never hidden.
  const sheet = parseScheduleRows([
    ["codigo", "nome", "inicio", "fim", "valor"],
    ...Array.from({ length: 40 }, (_, i) => [String(i + 1), `Item ${i + 1}`, "", "", "10"]),
    ["42", "Último", "01/12/2026", "02/12/2026", ""],
  ]);
  assert.deepEqual(sheet.errors, []);
  assert.deepEqual(sheet.warnings, [
    { line: 2, code: "undatedLeaf", count: 40 },
    { line: 42, code: "renumbered", count: 1 },
  ]);
});

check("schedule sheet: no header, nothing below it, more than 500 items", () => {
  assert.deepEqual(parseScheduleRows([["nome", "inicio"], ["A", "01/12/2026"]]).errors, [{ line: 1, code: "header" }]);
  assert.deepEqual(parseScheduleRows([[], [null, ""]]).errors, [{ line: 1, code: "empty" }]);
  assert.deepEqual(parseScheduleRows([["codigo", "nome", "inicio", "fim"]]).errors, [{ line: 1, code: "empty" }]);
  const many = [
    ["codigo", "nome", "inicio", "fim"],
    ...Array.from({ length: 501 }, (_, i) => [String(i + 1), "A", "01/12/2026", "02/12/2026"]),
  ];
  assert.deepEqual(parseScheduleRows(many).errors, [{ line: 502, code: "tooMany" }]);
});

check("schedule sheet: only the five columns travel, and the projection reads exactly like the original", () => {
  // A wide export: 40 columns, the value in the 35th, notes in columns the import does not read.
  const wide = (cells: Record<number, ScheduleCell>): ScheduleCell[] => Array.from({ length: 40 }, (_, i) => cells[i] ?? null);
  const header = wide(
    Object.fromEntries(Array.from({ length: 40 }, (_, i) => [i, `Coluna ${i + 1}`])) as Record<number, ScheduleCell>,
  );
  Object.assign(header, { 0: "Responsável", 1: "Item", 2: "Descrição", 5: "Data Início", 9: "Término", 34: "Custo" });
  const rows: ScheduleCell[][] = [
    [],
    header,
    wide({ 0: "Ana", 1: "1", 2: "Fundação", 20: "obs" }),
    wide({ 0: "Ana", 1: "1.10", 2: "Estacas", 5: "01/12/2026", 9: "05/12/2026", 34: "1.234,56", 39: "fim" }),
    wide({}),
    wide({ 1: "1.2", 2: "Sapatas", 5: 46359, 9: 46360, 34: 1500 }),
    wide({ 20: "só uma observação" }), // a note alone is not an item, in both readings
    wide({ 1: "2", 2: "", 5: "01/12/2026", 9: "02/12/2026" }),
    wide({ 1: "3", 2: "Valor zero", 5: "01/12/2026", 9: "02/12/2026", 34: "0" }),
    ...Array.from({ length: 5 }, () => wide({ 3: "" })),
    [],
  ];
  const original = parseScheduleRows(rows);
  assert.deepEqual(original.errors, [{ line: 8, code: "nameMissing" }]);
  assert.deepEqual(original.warnings, [{ line: 4, code: "renumbered", count: 2 }]);
  assert.deepEqual(
    original.items.map((i) => [i.line, i.code, i.budget]),
    [[3, "1", null], [6, "1.1", 1500], [4, "1.2", 1234.56], [8, "2", null], [9, "3", null]],
  );

  const projected = projectScheduleRows(rows);
  assert.equal(projected.length, 9); // the blank lines at the end are cut
  assert.ok(projected.every((row) => row.length <= 5));
  assert.deepEqual(projected[0], []);
  assert.deepEqual(projected[1], ["codigo", "nome", "inicio", "fim", "valor"]);
  assert.deepEqual(projected[4], []);
  assert.deepEqual(parseScheduleRows(projected), original);

  for (const other of [[], [[], ["nome", "inicio"], ["A", "01/12/2026"]], [["codigo", "nome", "inicio", "fim"]]] as ScheduleCell[][][]) {
    assert.deepEqual(parseScheduleRows(projectScheduleRows(other)), parseScheduleRows(other));
  }
});

check("schedule sheet: a cell over 500 characters reads as its first 500; the projection fits the server and reads the same", () => {
  const long = "x".repeat(SCHEDULE_CELL_MAX + 100);
  const rows: ScheduleCell[][] = [
    ["Código", "Nome", "Início", "Fim", "Valor"],
    ["1", "Fundação", long, long, long], // a group line: its date and value are ignored, with a warning
    ["1.1", "Estacas", "01/12/2026", "05/12/2026", "1.000,00"],
    ["2", `  Muro${" ".repeat(600)}`, "01/12/2026", "02/12/2026", null],
  ];
  const projected = projectScheduleRows(rows);
  assert.equal(scheduleRowsSchema.safeParse(projected).success, true);
  assert.deepEqual(parseScheduleRows(projected), parseScheduleRows(rows));
  const parsed = parseScheduleRows(rows);
  assert.deepEqual(parsed.errors, []);
  assert.deepEqual(parsed.warnings.map((w) => [w.line, w.code]), [[2, "groupFieldsIgnored"]]);
  assert.equal(parsed.items.find((it) => it.key === "2")!.name, "Muro");
});

check("schedule item: both dates or none, end not before start, a value with or without dates; at most 5 cells travel", () => {
  const valid = (v: unknown) => activitySchema.safeParse(v).success;
  assert.ok(valid({ name: "A", startDate: "2026-12-01", endDate: "2026-12-01", budget: 10 }));
  assert.ok(valid({ name: "Grupo" }));
  assert.ok(valid({ name: "Grupo", startDate: "", endDate: "", budget: null }));
  assert.ok(!valid({ name: "A", startDate: "2026-12-01" }));
  assert.ok(!valid({ name: "A", startDate: "2026-12-02", endDate: "2026-12-01" }));
  assert.ok(valid({ name: "A", budget: 10 })); // Orçamentos §5.1: an undated item may have a value
  assert.ok(!valid({ name: "A", endDate: "2026-12-01", budget: 10 }));
  assert.ok(!valid({ name: "A", startDate: "1999-12-31", endDate: "2026-12-01" }));
  assert.ok(!valid({ name: "   " }));
  assert.ok(!valid({ name: "x".repeat(161) }));
  assert.ok(scheduleRowsSchema.safeParse([[], ["a", 1, null, "d", "e"]]).success);
  assert.ok(!scheduleRowsSchema.safeParse([["a", "b", "c", "d", "e", "f"]]).success);
});

const AM: ApprovalMember[] = [
  { userId: "owner", role: "OWNER" },
  { userId: "admin", role: "ADMIN" },
  { userId: "ger", role: "MEMBER" },
  { userId: "dir", role: "MEMBER" },
  { userId: "buyer", role: "MEMBER" },
];
// "gone" is listed but is not among the members with the supplies screen (left, or lost the screen).
const AP = { limit: 1000, managerIds: ["ger", "gone"], directorIds: ["dir"] };
const sorted = (a: string[]) => [...a].sort();

check("approval without a policy: OWNER and ADMIN approve any value at once; a member never", () => {
  assert.deepEqual(approvalDecision(null, AM, "admin", "PENDING_MANAGER", 1e6), { can: true, as: "director", to: "APPROVED" });
  assert.deepEqual(approvalDecision(null, AM, "owner", "PENDING_DIRECTOR", 5), { can: true, as: "director", to: "APPROVED" });
  assert.deepEqual(approvalDecision(null, AM, "buyer", "PENDING_MANAGER", 5), { can: false });
});

check("approval: a manager approves up to the limit (at it too, by the cent) and sends above it to the board", () => {
  assert.deepEqual(approvalDecision(AP, AM, "ger", "PENDING_MANAGER", 999.99), { can: true, as: "manager", to: "APPROVED" });
  assert.deepEqual(approvalDecision(AP, AM, "ger", "PENDING_MANAGER", 1000), { can: true, as: "manager", to: "APPROVED" });
  assert.deepEqual(approvalDecision(AP, AM, "ger", "PENDING_MANAGER", 1000.01), { can: true, as: "manager", to: "PENDING_DIRECTOR" });
  // 0.1 + 0.2 style sums: compared in cents, never as floats.
  assert.deepEqual(approvalDecision({ ...AP, limit: 0.3 }, AM, "ger", "PENDING_MANAGER", 0.1 + 0.2), { can: true, as: "manager", to: "APPROVED" });
  assert.deepEqual(approvalDecision(AP, AM, "ger", "PENDING_DIRECTOR", 1000.01), { can: false });
});

check("approval: the board approves from both pending statuses; the OWNER is always the board; an ADMIN off the lists is not", () => {
  for (const s of ["PENDING_MANAGER", "PENDING_DIRECTOR"]) {
    assert.deepEqual(approvalDecision(AP, AM, "dir", s, 5e5), { can: true, as: "director", to: "APPROVED" });
    assert.deepEqual(approvalDecision(AP, AM, "owner", s, 5e5), { can: true, as: "director", to: "APPROVED" });
    assert.deepEqual(approvalDecision(AP, AM, "admin", s, 5), { can: false });
    assert.deepEqual(approvalDecision(AP, AM, "buyer", s, 5), { can: false });
  }
  // Manager and board at once: the board wins (approves for good).
  assert.deepEqual(approvalDecision({ ...AP, directorIds: ["ger"] }, AM, "ger", "PENDING_MANAGER", 5e5), { can: true, as: "director", to: "APPROVED" });
});

check("approval: someone who left (or lost the supplies screen) is not among the members and never approves", () => {
  assert.deepEqual(approvalDecision(AP, AM, "gone", "PENDING_MANAGER", 5), { can: false });
  const withoutGer = AM.filter((m) => m.userId !== "ger");
  assert.deepEqual(approvalDecision(AP, withoutGer, "ger", "PENDING_MANAGER", 5), { can: false });
  const withoutDir = AM.filter((m) => m.userId !== "dir");
  assert.deepEqual(approvalDecision(AP, withoutDir, "dir", "PENDING_DIRECTOR", 5), { can: false });
});

check("approval: only from a pending status", () => {
  for (const s of ["DRAFT", "APPROVED", "ORDERED", "PARTIAL", "RECEIVED", "CANCELED", "nonsense"]) {
    assert.deepEqual(approvalDecision(AP, AM, "owner", s, 5), { can: false });
    assert.deepEqual(approvalDecision(null, AM, "admin", s, 5), { can: false });
  }
});

check("approval notices: managers on submit (the board when no manager is valid); the board after the manager; OWNER and ADMIN without a policy", () => {
  assert.deepEqual(approversToNotify(AP, AM, "PENDING_MANAGER"), ["ger"]);
  assert.deepEqual(sorted(approversToNotify({ ...AP, managerIds: ["gone"] }, AM, "PENDING_MANAGER")), ["dir", "owner"]);
  assert.deepEqual(sorted(approversToNotify(AP, AM, "PENDING_DIRECTOR")), ["dir", "owner"]);
  assert.deepEqual(sorted(approversToNotify(null, AM, "PENDING_MANAGER")), ["admin", "owner"]);
  assert.deepEqual(sorted(approversToNotify(null, AM, "PENDING_DIRECTOR")), ["admin", "owner"]);
  assert.deepEqual(approversToNotify(AP, AM, "APPROVED"), []);
});

check("approval policy validation: limit above 0 in cents, up to 20 people per list, no repeats", () => {
  const ok = approvalPolicySchema.parse({ limit: "1500.456", managerIds: ["a", "a", "b"], directorIds: [] });
  assert.equal(ok.limit, 1500.46);
  assert.deepEqual(ok.managerIds, ["a", "b"]);
  assert.equal(approvalPolicySchema.safeParse({ limit: "0", managerIds: [], directorIds: [] }).success, false);
  assert.equal(approvalPolicySchema.safeParse({ limit: "0.004", managerIds: [], directorIds: [] }).success, false);
  assert.equal(approvalPolicySchema.safeParse({ limit: "", managerIds: [], directorIds: [] }).success, false);
  assert.equal(approvalPolicySchema.safeParse({ limit: "1e13", managerIds: [], directorIds: [] }).success, false);
  const many = Array.from({ length: 21 }, (_, i) => `u${i}`);
  assert.equal(approvalPolicySchema.safeParse({ limit: 10, managerIds: many, directorIds: [] }).success, false);
  assert.equal(approvalPolicySchema.safeParse({ limit: 10, managerIds: [], directorIds: ["x".repeat(41)] }).success, false);
});

check("purchase statuses: the list matches the database enum; open and cancelable include both pending, never received or canceled", () => {
  assert.deepEqual(sorted([...PURCHASE_STATUSES]), sorted(Object.values(PurchaseOrderStatus)));
  for (const s of PURCHASE_PENDING_STATUSES) {
    assert.ok(PURCHASE_OPEN_STATUSES.includes(s));
    assert.ok(PURCHASE_CANCELABLE_STATUSES.includes(s));
  }
  for (const s of ["RECEIVED", "CANCELED"] as const) {
    assert.ok(!PURCHASE_OPEN_STATUSES.includes(s) && !PURCHASE_CANCELABLE_STATUSES.includes(s));
  }
  // Receiving and posting stay from APPROVED on (spec §3): never from a draft or a pending purchase.
  for (const s of ["DRAFT", ...PURCHASE_PENDING_STATUSES] as const) {
    assert.ok(!PURCHASE_RECEIVABLE_STATUSES.includes(s) && !PURCHASE_POSTABLE_STATUSES.includes(s));
  }
});

check("sequence code: obra, request and purchase take the highest of the year + 1; a deleted number never comes back", () => {
  assert.equal(nextYearCode([], "27"), "0001/27");
  // 0002 was deleted: a count would give 0003 again; the highest + 1 gives 0004.
  assert.equal(nextYearCode(["0001/26", "0003/26"], "26"), "0004/26");
  // Another year and odd codes never count.
  assert.equal(nextYearCode(["0001/26", "0009/25", "x/26", "0005/26a"], "26"), "0002/26");
  assert.equal(nextObraCode(["0001/26", "0003/26"], "26"), nextYearCode(["0001/26", "0003/26"], "26"));
});

check("purchase request: the situation — OPEN by its lines (none, part, all in a purchase); the final ones as stored", () => {
  assert.equal(requestSituation("OPEN", { bought: 0, total: 3 }), "OPEN");
  assert.equal(requestSituation("OPEN", { bought: 1, total: 3 }), "IN_PURCHASE");
  assert.equal(requestSituation("OPEN", { bought: 2, total: 3 }), "IN_PURCHASE");
  assert.equal(requestSituation("OPEN", { bought: 3, total: 3 }), "FULFILLED");
  assert.equal(requestSituation("REFUSED", { bought: 0, total: 2 }), "REFUSED");
  assert.equal(requestSituation("CLOSED", { bought: 1, total: 2 }), "CLOSED");
  assert.equal(requestSituation("CANCELED", { bought: 0, total: 1 }), "CANCELED");
  assert.deepEqual(sorted([...REQUEST_STATUSES]), sorted(Object.values(PurchaseRequestStatus)));
});

check("purchase request: edit, cancel and refuse only OPEN with nothing bought; close only partly bought; generate while a line is left; never from a final status", () => {
  const none = { bought: 0, total: 2 };
  const part = { bought: 1, total: 2 };
  const all = { bought: 2, total: 2 };
  for (const m of ["edit", "cancel", "refuse"] as const) {
    assert.ok(requestAllows(m, "OPEN", none), m);
    assert.ok(!requestAllows(m, "OPEN", part), m);
    assert.ok(!requestAllows(m, "OPEN", all), m);
  }
  assert.ok(!requestAllows("close", "OPEN", none));
  assert.ok(requestAllows("close", "OPEN", part));
  assert.ok(!requestAllows("close", "OPEN", all));
  assert.ok(requestAllows("generate", "OPEN", none));
  assert.ok(requestAllows("generate", "OPEN", part));
  assert.ok(!requestAllows("generate", "OPEN", all));
  for (const s of ["REFUSED", "CLOSED", "CANCELED"] as const) {
    for (const m of ["edit", "cancel", "refuse", "close", "generate"] as const) {
      assert.ok(!requestAllows(m, s, none) && !requestAllows(m, s, part), `${s} ${m}`);
    }
  }
});

check("purchase edit: a line keeps its request link only by its own id in this purchase; new, unknown or repeated ids get none", () => {
  const old = [
    { id: "a", requestItemId: "r1" },
    { id: "b", requestItemId: null },
    { id: "c", requestItemId: "r3" },
  ];
  // In the new order; "b" had no link; a line without id is new.
  assert.deepEqual(carryRequestLinks(old, [{ id: "c" }, { id: "a" }, { id: "b" }, {}]), ["r3", "r1", null, null]);
  // An id that is not among this purchase's old lines (another purchase's, or made up) counts as new; "" and null too.
  assert.deepEqual(carryRequestLinks(old, [{ id: "zz" }, { id: "" }, { id: null }]), [null, null, null]);
  // The same id twice: only the first keeps the link (the unique index would refuse the second).
  assert.deepEqual(carryRequestLinks(old, [{ id: "a" }, { id: "a" }]), ["r1", null]);
  // A line removed in the form just does not come back: its link goes with it.
  assert.deepEqual(carryRequestLinks(old, [{ id: "c" }]), ["r3"]);
  assert.equal(purchaseLineText("Cimento CP-II", "saco"), "Cimento CP-II (saco)");
  assert.equal(purchaseLineText("Areia", null), "Areia");
});

check("purchase request validation: title, 1 to 50 lines, quantity above 0 with up to 3 decimals (comma too), unit up to 20, a real day", () => {
  const line = { description: "Cimento", quantity: "2,5", unit: "saco" };
  const ok = purchaseRequestSchema.safeParse({ title: "  Concreto da laje ", items: [line] });
  assert.ok(ok.success);
  assert.equal(ok.data.title, "Concreto da laje");
  assert.equal(ok.data.items[0].quantity, 2.5);
  assert.equal(ok.data.neededBy, "");
  assert.equal(ok.data.activityId, "");
  const bad = (v: object) => !purchaseRequestSchema.safeParse({ title: "x", items: [line], ...v }).success;
  assert.ok(bad({ title: "   " }));
  assert.ok(bad({ title: "x".repeat(201) }));
  assert.ok(bad({ items: [] }));
  assert.ok(bad({ items: Array.from({ length: REQUEST_MAX_LINES + 1 }, () => line) }));
  assert.ok(!bad({ items: Array.from({ length: REQUEST_MAX_LINES }, () => line) }));
  assert.ok(bad({ items: [{ ...line, quantity: "0" }] }));
  assert.ok(bad({ items: [{ ...line, quantity: "-1" }] }));
  assert.ok(bad({ items: [{ ...line, quantity: "1.2345" }] }));
  assert.ok(!bad({ items: [{ ...line, quantity: "1.234" }] }));
  assert.ok(bad({ items: [{ ...line, quantity: "abc" }] }));
  assert.ok(bad({ items: [{ ...line, description: " " }] }));
  assert.ok(bad({ items: [{ ...line, description: "d".repeat(201) }] }));
  assert.ok(bad({ items: [{ ...line, unit: "u".repeat(21) }] }));
  assert.ok(bad({ neededBy: "2026-02-29" }));
  assert.ok(bad({ neededBy: "05/12/2026" }));
  assert.ok(!bad({ neededBy: "2026-12-05" }));
  assert.ok(bad({ notes: "n".repeat(1001) }));
  // The blank form is not a request: it needs a title and a line description.
  assert.ok(!purchaseRequestSchema.safeParse(EMPTY_REQUEST).success);
  // The edit form starts from what is stored, and that parses back the same.
  const values = requestFormValues({
    title: "Laje",
    activityId: null,
    neededBy: "2026-12-10",
    notes: null,
    items: [{ description: "Areia", quantity: 2.5, unit: null }],
  });
  assert.deepEqual(values, {
    title: "Laje",
    activityId: "",
    neededBy: "2026-12-10",
    notes: "",
    items: [{ description: "Areia", quantity: "2.5", unit: "" }],
  });
  assert.ok(purchaseRequestSchema.safeParse(values).success);
});

check("generate purchase and reasons: 1 to 50 distinct lines; a reason of 3 to 1000 characters; a purchase line takes its own id and never a link", () => {
  assert.ok(generatePurchaseSchema.safeParse({ lineIds: ["a", "b"] }).success);
  assert.ok(!generatePurchaseSchema.safeParse({ lineIds: [] }).success);
  assert.ok(!generatePurchaseSchema.safeParse({ lineIds: ["a", "a"] }).success);
  assert.ok(
    !generatePurchaseSchema.safeParse({ lineIds: Array.from({ length: REQUEST_MAX_LINES + 1 }, (_, i) => `l${i}`) }).success,
  );
  assert.ok(!requestReasonSchema.safeParse("  ab ").success);
  assert.ok(requestReasonSchema.safeParse("sem verba").success);
  assert.ok(!requestReasonSchema.safeParse("x".repeat(1001)).success);
  const line = purchaseItemSchema.safeParse({
    id: "line1",
    description: "Areia",
    quantity: "1",
    unitPrice: "0",
    requestItemId: "forged",
  });
  assert.ok(line.success);
  assert.equal(line.data.id, "line1");
  assert.ok(!("requestItemId" in line.data));
  assert.equal(purchaseItemSchema.parse({ description: "Brita", quantity: 1 }).id, "");
  assert.deepEqual([...REQUEST_FILTERS], ["PENDING", "FULFILLED", "REFUSED", "CLOSED", "CANCELED", "ALL"]);
});

// Written here, never imported from the code under test (the mutations change it).
const PRICED = ["APPROVED", "ORDERED", "PARTIAL", "RECEIVED"];

check("price history: only APPROVED, ORDERED, PARTIAL and RECEIVED count; draft, both pending and canceled never", () => {
  assert.deepEqual(sorted([...PURCHASE_PRICED_STATUSES]), sorted(PRICED));
  for (const s of PURCHASE_PRICED_STATUSES) assert.ok((PURCHASE_STATUSES as readonly string[]).includes(s));
  for (const s of ["DRAFT", ...PURCHASE_PENDING_STATUSES, "CANCELED"] as const) {
    assert.ok(!PURCHASE_PRICED_STATUSES.includes(s));
  }
});

check("price history: the item's lines with a price above 0, the company on the line and on the purchase, the period in Brasília days with the last day included, the supplier when given; newest approval first", () => {
  const status = { in: PRICED };
  // A line at 0 (a gift, or a price forgotten on a purchase generated from a request) is not a price paid.
  assert.deepEqual(priceLinesWhere("org1", { itemId: "it1", from: null, to: null, supplierId: null }), {
    organizationId: "org1",
    itemId: "it1",
    unitPrice: { gt: 0 },
    purchaseOrder: { is: { organizationId: "org1", status } },
  });
  assert.deepEqual(
    priceLinesWhere("org1", { itemId: "it1", from: "2026-12-01", to: "2026-12-03", supplierId: "s1" }).purchaseOrder,
    {
      is: {
        organizationId: "org1",
        status,
        approvedAt: { gte: new Date("2026-12-01T03:00:00.000Z"), lt: new Date("2026-12-04T03:00:00.000Z") },
        supplierId: "s1",
      },
    },
  );
  // 23:30 of 01/12 in Brasília is 02:30Z of 02/12: a period starting on 02/12 starts after it.
  assert.deepEqual(
    priceLinesWhere("org1", { itemId: "it1", from: "2026-12-02", to: null, supplierId: null }).purchaseOrder,
    { is: { organizationId: "org1", status, approvedAt: { gte: new Date("2026-12-02T03:00:00.000Z") } } },
  );
  // The last day of the year runs until 03:00Z of the next year's first day.
  assert.deepEqual(
    priceLinesWhere("org1", { itemId: "it1", from: null, to: "2026-12-31", supplierId: null }).purchaseOrder,
    { is: { organizationId: "org1", status, approvedAt: { lt: new Date("2027-01-01T03:00:00.000Z") } } },
  );
  assert.deepEqual(PRICE_ORDER, [{ purchaseOrder: { approvedAt: { sort: "desc", nulls: "last" } } }, { id: "desc" }]);
  assert.equal(PRICE_ROWS_SHOWN, 200);
  assert.equal(PRICE_HINTS, 3);
});

check("price period: only a real day counts; reversed days swap; a Brasília day starts at 03:00 UTC", () => {
  assert.deepEqual(pricePeriod(undefined, undefined), { from: null, to: null });
  assert.deepEqual(pricePeriod("2026-12-01", "2026-12-07"), { from: "2026-12-01", to: "2026-12-07" });
  assert.deepEqual(pricePeriod("2026-12-07", "2026-12-01"), { from: "2026-12-01", to: "2026-12-07" });
  assert.deepEqual(pricePeriod("2026-02-30", "x"), { from: null, to: null });
  assert.deepEqual(pricePeriod("", "2026-12-07"), { from: null, to: "2026-12-07" });
  assert.deepEqual(pricePeriod(["2026-12-01", "2026-12-02"], 7), { from: null, to: null });
  assert.equal(brasiliaDayStart("2026-12-07").toISOString(), "2026-12-07T03:00:00.000Z");
  assert.throws(() => brasiliaDayStart("2026-13-01"));
});

check("price summary: the last is the newest line; the lowest, the highest and the count come from the whole period; nothing without prices", () => {
  assert.equal(priceSummary(undefined, { count: 0, min: null, max: null }), null);
  assert.deepEqual(priceSummary(11, { count: 4, min: 9, max: 12.5 }), { last: 11, min: 9, max: 12.5, count: 4 });
  // The lowest and the highest may be outside the 200 lines shown: they come from the aggregate, never from the rows.
  assert.deepEqual(priceSummary(100, { count: 205, min: 1, max: 500 }), { last: 100, min: 1, max: 500, count: 205 });
  assert.equal(priceSummary(11, { count: 0, min: null, max: null }), null);
});

// Written here, never imported from the code under test (the mutations change it).
const CANCELABLE = ["DRAFT", "PENDING_MANAGER", "PENDING_DIRECTOR", "APPROVED", "ORDERED"];

check("purchase cancel: the open purchases that received nothing; PARTIAL is open but closes with what arrived instead", () => {
  assert.deepEqual(sorted([...PURCHASE_CANCELABLE_STATUSES]), sorted(CANCELABLE));
  assert.ok(PURCHASE_OPEN_STATUSES.includes("PARTIAL"));
  assert.ok(!PURCHASE_CANCELABLE_STATUSES.includes("PARTIAL"));
});

check("close with what arrived: a line with nothing received leaves (never kept at 0); one received in part keeps the quantity received; one received in full stays; the total is the sum; nothing received at all is not closable", () => {
  const plan = closePartialPlan([
    { id: "a", quantity: 10, receivedQty: 4, unitPrice: 2.5, total: 25 },
    { id: "b", quantity: 5, receivedQty: 0, unitPrice: 3, total: 15 },
    { id: "c", quantity: 2, receivedQty: 2, unitPrice: 1.99, total: 3.98 },
  ]);
  assert.deepEqual(plan, { drop: ["b"], shrink: [{ id: "a", quantity: 4, total: 10 }], total: 13.98 });
  assert.equal(closePartialPlan([{ id: "b", quantity: 5, receivedQty: 0, unitPrice: 3, total: 15 }]), null);
  assert.equal(closePartialPlan([]), null);
});

check("close with what arrived: received × price rounded half up to cents, in integers; a full line keeps its stored total; the sum in cents", () => {
  const one = (receivedQty: number, unitPrice: number) =>
    closePartialPlan([{ id: "x", quantity: 1000, receivedQty, unitPrice, total: 0 }])!.shrink[0].total;
  assert.equal(one(0.333, 10.01), 3.33); // 3.33333
  assert.equal(one(0.005, 1), 0.01); // half up
  assert.equal(one(1.5, 0.03), 0.05); // 0.045
  assert.equal(one(1.005, 1), 1.01); // 1.005 * 100 in floats is 100.4999…: integers avoid it
  assert.equal(one(4.35, 0.5), 2.18); // 4.35 * 0.5 * 100 in floats is 217.4999…
  assert.equal(one(3, 0), 0); // a line at 0 stays at 0
  const sum = closePartialPlan([
    { id: "p", quantity: 3, receivedQty: 3, unitPrice: 0.1, total: 0.3 },
    { id: "q", quantity: 3, receivedQty: 3, unitPrice: 0.2, total: 0.6 },
    { id: "r", quantity: 3, receivedQty: 0, unitPrice: 9, total: 27 },
  ]);
  assert.deepEqual(sum, { drop: ["r"], shrink: [], total: 0.9 }); // 0.3 + 0.6 in floats is 0.8999…
});

check("cost activity: none without one; a new one is checked with an obra and refused without; the stored one stays with its obra and is cleared when the obra changes or goes", () => {
  const cur = { obraId: "o1", activityId: "a1" };
  assert.equal(activityStep({ obraId: "o1", activityId: null }, cur), "none");
  assert.equal(activityStep({ obraId: null, activityId: null }, null), "none");
  assert.equal(activityStep({ obraId: "o1", activityId: "a2" }, null), "check");
  assert.equal(activityStep({ obraId: null, activityId: "a2" }, null), "refuse");
  assert.equal(activityStep({ obraId: "o1", activityId: "a1" }, cur), "keep");
  assert.equal(activityStep({ obraId: "o2", activityId: "a1" }, cur), "clear");
  assert.equal(activityStep({ obraId: null, activityId: "a1" }, cur), "clear");
  assert.equal(activityStep({ obraId: "o1", activityId: "a2" }, cur), "check");
  assert.equal(activityStep({ obraId: "o2", activityId: "a2" }, cur), "check");
  assert.equal(activityStep({ obraId: null, activityId: "a2" }, cur), "refuse");
  // Nothing stored yet (a new purchase or entry): the same id is a new activity, checked.
  assert.equal(activityStep({ obraId: "o1", activityId: "a1" }, null), "check");
});

// Written here, never imported from the code under test (the mutations change it).
const COMMITTED = ["APPROVED", "ORDERED", "PARTIAL", "RECEIVED"];
const COST_ROWS: CostScheduleRow[] = [
  { id: "g", code: "1", name: "Estrutura", depth: 1, kind: "group", budget: 1500 },
  { id: "t11", code: "1.1", name: "Fundação", depth: 2, kind: "activity", budget: 1000 },
  { id: "t12", code: "1.2", name: "Pilares", depth: 2, kind: "activity", budget: 500 },
  { id: "t2", code: "2", name: "Alvenaria", depth: 1, kind: "activity", budget: 2000 },
  { id: "u3", code: "3", name: "Sem datas", depth: 1, kind: "undated", budget: null },
];
type TP = { id: string; status: PurchaseStatusKey; financeEntryId: string | null; activityId: string | null; total: number };
type TE = { id: string; type: "INCOME" | "EXPENSE"; status: "PENDING" | "SETTLED"; activityId: string | null; amount: number };
const buy = (id: string, status: PurchaseStatusKey, activityId: string | null, total: number, financeEntryId: string | null = null): TP =>
  ({ id, status, financeEntryId, activityId, total });
const pay = (id: string, status: "PENDING" | "SETTLED", activityId: string | null, amount: number, type: "INCOME" | "EXPENSE" = "EXPENSE"): TE =>
  ({ id, type, status, activityId, amount });
/** [planned, committed, spent, balance, usedPercent] in cents, by line id, "none" and "total". */
const nums = (n: CostNumbers) => [n.planned, n.committed, n.spent, n.balance, n.usedPercent];
const costTable = (c: ObraCost<TP, TE>): Record<string, (number | null)[]> =>
  Object.fromEntries([...c.lines.map((l) => [l.id, nums(l)]), ["none", nums(c.none)], ["total", nums(c.total)]]);
const ZERO = [0, 0, 0, 0, null];

check('cost: each line in cents; a group sums every item below it; an undated item takes values; the total closes with "Sem atividade"; the items keep their order', () => {
  const c = obraCost(
    COST_ROWS,
    [buy("p1", "APPROVED", "t11", 200), buy("p2", "RECEIVED", "t11", 100), buy("p3", "ORDERED", "t12", 250), buy("p4", "PARTIAL", "t12", 200)],
    [pay("e1", "SETTLED", "t11", 100), pay("e3", "PENDING", "t11", 200), pay("e4", "SETTLED", "t2", 2500), pay("e5", "SETTLED", "u3", 80)],
  );
  assert.deepEqual(costTable(c), {
    g: [150000, 95000, 10000, 45000, 70],
    t11: [100000, 50000, 10000, 40000, 60],
    t12: [50000, 45000, 0, 5000, 90],
    t2: [200000, 0, 250000, -50000, 125],
    u3: [0, 0, 8000, -8000, null],
    none: ZERO,
    total: [350000, 95000, 268000, -13000, 104],
  });
  assert.deepEqual(c.lines.map((l) => l.id), ["g", "t11", "t12", "t2", "u3"]);
  assert.deepEqual([c.lines[1].purchases.map((p) => p.id), c.lines[1].expenses.map((e) => e.id)], [["p1", "p2"], ["e1", "e3"]]);
  assert.deepEqual([c.lines[0].purchases, c.lines[0].expenses], [[], []]); // a group lists nothing of its own
});

check("cost: purchases commit from approved on, received included (never draft, pending or canceled); a posted purchase leaves and its expense counts, once; income never counts", () => {
  assert.deepEqual(sorted([...PURCHASE_COMMITTED_STATUSES]), sorted(COMMITTED));
  const out = obraCost(
    COST_ROWS,
    [
      buy("d", "DRAFT", "t11", 9999),
      buy("m", "PENDING_MANAGER", "t11", 8888),
      buy("x", "PENDING_DIRECTOR", "t11", 7),
      buy("c", "CANCELED", "t2", 7777),
      buy("posted", "APPROVED", "t11", 400, "e9"),
    ],
    [pay("i1", "SETTLED", "t11", 5000, "INCOME"), pay("i2", "PENDING", "t11", 1, "INCOME")],
  );
  assert.deepEqual(costTable(out).total, [350000, 0, 0, 350000, 0]);
  assert.ok(out.lines.every((l) => l.purchases.length === 0 && l.expenses.length === 0));
  // The same purchase before posting, posted (its expense to pay) and paid: 400 once, on the same activity.
  const before = obraCost(COST_ROWS, [buy("p", "APPROVED", "t11", 400)], []);
  const posted = obraCost(COST_ROWS, [buy("p", "APPROVED", "t11", 400, "e9")], [pay("e9", "PENDING", "t11", 400)]);
  const paid = obraCost(COST_ROWS, [buy("p", "APPROVED", "t11", 400, "e9")], [pay("e9", "SETTLED", "t11", 400)]);
  assert.deepEqual(costTable(before).t11, [100000, 40000, 0, 60000, 40]);
  assert.deepEqual(costTable(posted).t11, [100000, 40000, 0, 60000, 40]);
  assert.deepEqual(costTable(paid).t11, [100000, 0, 40000, 60000, 40]);
  assert.deepEqual([posted.lines[1].purchases, posted.lines[1].expenses.map((e) => e.id)], [[], ["e9"]]);
});

check('cost: "Sem atividade" takes what has no activity, an id that is not of this schedule and a group\'s id; the total is the lines plus it', () => {
  const c = obraCost(
    COST_ROWS,
    [buy("n1", "APPROVED", null, 100), buy("n2", "APPROVED", "g", 50)],
    [pay("n3", "PENDING", null, 30.3), pay("n4", "SETTLED", "gone", 20)],
  );
  assert.deepEqual(costTable(c).none, [0, 18030, 2000, -20030, null]);
  assert.deepEqual(costTable(c).total, [350000, 18030, 2000, 329970, 6]);
  assert.deepEqual([c.none.purchases.map((p) => p.id), c.none.expenses.map((e) => e.id)], [["n1", "n2"], ["n3", "n4"]]);
  assert.ok(c.lines.every((l) => l.committed === 0 && l.spent === 0));
  // Without a schedule: only "Sem atividade" and the total.
  const bare = obraCost([], [buy("n1", "APPROVED", "t11", 100)], [pay("n4", "SETTLED", null, 20)]);
  assert.deepEqual([bare.lines, costTable(bare).total], [[], [0, 10000, 2000, -12000, null]]);
});

check("cost: the value of an undated item, read from the schedule, is planned on its line, its group and the total", () => {
  const rows = buildSchedule(
    [act("g", null, 1), act("x", "g", 1, dated("2026-12-01", "2026-12-03", 50)), act("u", "g", 2, { budget: 30 })],
    "2026-12-03",
  );
  const t = costTable(obraCost(rows, [], []));
  assert.deepEqual([t.u[0], t.g[0], t.total[0]], [3000, 8000, 8000]);
});

check("cost: each amount becomes cents once, as it comes in, and only integers are summed (0.29, 1.13 and 4.35 times 100 are 28.999…, 112.999… and 434.999… in floats)", () => {
  assert.deepEqual([toCents(0.29), toCents(1.13), toCents(4.35), toCents(2500)], [29, 113, 435, 250000]);
  const c = obraCost(
    COST_ROWS,
    [buy("p", "APPROVED", "t12", 1.13)],
    [pay("a", "SETTLED", "t11", 0.29), pay("b", "SETTLED", "t11", 4.35), pay("c", "PENDING", "t11", 0.1), pay("d", "PENDING", "t11", 0.2)],
  );
  assert.deepEqual(costTable(c).t11.slice(0, 3), [100000, 30, 464]);
  assert.deepEqual(costTable(c).t12.slice(0, 3), [50000, 113, 0]);
  assert.ok(Object.values(costTable(c)).flat().every((v) => v === null || Number.isInteger(v)));
});

check('cost: the balance goes negative past the planned value; % used is whole, above 100 when it overruns, and "—" (null) without a planned value, never Infinity', () => {
  assert.deepEqual(costNumbers(200000, 0, 250000), { planned: 200000, committed: 0, spent: 250000, balance: -50000, usedPercent: 125 });
  assert.deepEqual(costNumbers(0, 100, 0), { planned: 0, committed: 100, spent: 0, balance: -100, usedPercent: null });
  assert.equal(costNumbers(0, 0, 0).usedPercent, null);
  assert.equal(costNumbers(300, 100, 0).usedPercent, 33);
  assert.equal(costNumbers(300, 100, 100).usedPercent, 67);
  assert.equal(costNumbers(100000, 0, 0).usedPercent, 0);
  assert.equal(costNumbers(200, 1, 0).usedPercent, 1); // 0.5 rounds half up
});

async function checkAsync(name: string, fn: () => Promise<void>): Promise<void> {
  await fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

async function main() {
  await checkAsync("schedule sheet: an .xlsx is read by value — a date by its UTC parts, a number stays a number", async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Cronograma");
    ws.addRow(["Código", "Nome", "Início", "Fim", "Valor"]);
    ws.addRow([]);
    ws.addRow([
      "1",
      { richText: [{ text: "Funda" }, { text: "ção" }] },
      new Date(Date.UTC(2026, 11, 3)),
      { formula: "C3+4", result: new Date(Date.UTC(2026, 11, 7)) },
      1234.5,
    ]);
    // Date cells keep a date format, so exceljs reads them back as Date (the path that must never use cell.text).
    ws.getCell("C3").numFmt = "dd/mm/yyyy";
    ws.getCell("D3").numFmt = "dd/mm/yyyy";
    ws.addRow(["2", "Serial", 46359, 46360, "1.234,56"]);
    wb.addWorksheet("Outra").addRow(["ignorada"]);
    const data = (await wb.xlsx.writeBuffer()) as ArrayBuffer;

    const rows = await xlsxScheduleRows(ExcelJS, data);
    assert.deepEqual([rows[2][0], rows[2][1], rows[2][2], rows[2][4]], ["1", "Fundação", "2026-12-03", 1234.5]);
    const r = parseScheduleRows(rows);
    assert.deepEqual(r.errors, []);
    assert.deepEqual(
      r.items.map((i) => [i.line, i.name, i.start, i.end, i.budget]),
      [
        [3, "Fundação", "2026-12-03", "2026-12-07", 1234.5],
        [4, "Serial", "2026-12-03", "2026-12-04", 1234.56],
      ],
    );
  });

  console.log(`\n${passed} verificações do módulo Obras passaram.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
