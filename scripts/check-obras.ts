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
 * answers (Brazil only) and the OpenStreetMap links.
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
} from "../src/lib/obras/dates";
import { photoMimeFromBytes, fitWithin, takenAtFrom } from "../src/lib/obras/photo-rules";
import { occurrenceSchema, emptyOccurrence } from "../src/lib/validations/occurrence";
import { mergeTimeline, type TimelineEvent } from "../src/lib/obras/timeline";
import { formatObraCode, nextObraCode } from "../src/lib/obras/code";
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

console.log(`\n${passed} verificações do módulo Obras passaram.`);
