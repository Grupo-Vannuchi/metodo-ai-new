/**
 * The pure part of the obra map (spec §7): which address is looked up and when, the BrasilAPI and Nominatim URLs,
 * reading their answers (only points inside Brazil) and the OpenStreetMap links. No server-only: check:obras imports it.
 */
export type GeoAddress = {
  zip: string | null;
  street: string | null;
  number: string | null;
  city: string | null;
  uf: string | null;
};
export type LatLng = { lat: number; lng: number };

/** Identifies the app to both services (the Nominatim's policy asks for it), without any user data. */
export const GEO_USER_AGENT = "MetodoAI/1.0 (+https://metodotia.com)";
export const BRASILAPI_BASE = "https://brasilapi.com.br";
export const NOMINATIM_BASE = "https://nominatim.openstreetmap.org";

const UF_NAMES: Record<string, string> = {
  AC: "Acre",
  AL: "Alagoas",
  AP: "Amapá",
  AM: "Amazonas",
  BA: "Bahia",
  CE: "Ceará",
  DF: "Distrito Federal",
  ES: "Espírito Santo",
  GO: "Goiás",
  MA: "Maranhão",
  MT: "Mato Grosso",
  MS: "Mato Grosso do Sul",
  MG: "Minas Gerais",
  PA: "Pará",
  PB: "Paraíba",
  PR: "Paraná",
  PE: "Pernambuco",
  PI: "Piauí",
  RJ: "Rio de Janeiro",
  RN: "Rio Grande do Norte",
  RS: "Rio Grande do Sul",
  RO: "Rondônia",
  RR: "Roraima",
  SC: "Santa Catarina",
  SP: "São Paulo",
  SE: "Sergipe",
  TO: "Tocantins",
};
const FIELDS = ["zip", "street", "number", "city", "uf"] as const;
const clean = (s: string | null) => (s ?? "").trim();

/** The CEP's 8 digits, or null. */
export function cepDigits(a: GeoAddress): string | null {
  const d = clean(a.zip).replace(/\D/g, "");
  return d.length === 8 ? d : null;
}

/** Something to look up: a full CEP, or a street and a city. */
export function isGeocodable(a: GeoAddress): boolean {
  return cepDigits(a) !== null || (clean(a.street) !== "" && clean(a.city) !== "");
}

/** Same point on the map: the fields the lookup uses, ignoring case and spaces (neighborhood and complement don't move it). */
export function sameGeoAddress(a: GeoAddress, b: GeoAddress): boolean {
  return FIELDS.every((k) => clean(a[k]).toLowerCase() === clean(b[k]).toLowerCase());
}

/** Whether saving `after` looks up coordinates: a geocodable address that moved, or that still has none. */
export function needsGeocode(
  before: (GeoAddress & { latitude: number | null; longitude: number | null }) | null,
  after: GeoAddress,
): boolean {
  if (!isGeocodable(after)) return false;
  if (!before) return true;
  return !sameGeoAddress(before, after) || before.latitude == null || before.longitude == null;
}

export function brasilApiCepUrl(base: string, cep: string): string {
  return `${base.replace(/\/+$/, "")}/api/cep/v2/${encodeURIComponent(cep)}`;
}

/** Structured search, Brazil only, one result: street + city when there are, the CEP alone otherwise. */
export function nominatimSearchUrl(base: string, a: GeoAddress): string | null {
  const u = new URL("/search", base);
  const p = u.searchParams;
  p.set("format", "jsonv2");
  p.set("limit", "1");
  p.set("countrycodes", "br");
  const street = clean(a.street);
  const city = clean(a.city);
  if (street && city) {
    p.set("street", [clean(a.number), street].filter(Boolean).join(" "));
    p.set("city", city);
    const state = UF_NAMES[clean(a.uf).toUpperCase()];
    if (state) p.set("state", state);
  } else {
    const cep = cepDigits(a);
    if (!cep) return null;
    p.set("postalcode", `${cep.slice(0, 5)}-${cep.slice(5)}`);
  }
  p.set("country", "Brasil");
  return u.toString();
}

/** Brazil's bounding box, the oceanic islands included: anything outside is a wrong answer, not an obra. */
export function inBrazil(p: LatLng): boolean {
  return p.lat >= -34 && p.lat <= 5.5 && p.lng >= -74.5 && p.lng <= -28.5;
}

const toNumber = (v: unknown) => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
};

function point(lat: unknown, lng: unknown): LatLng | null {
  const la = toNumber(lat);
  const ln = toNumber(lng);
  if (la == null || ln == null) return null;
  const p = { lat: la, lng: ln };
  return inBrazil(p) ? p : null;
}

/** BrasilAPI CEP v2: `location.coordinates.{latitude, longitude}`, as strings, often missing or empty. */
export function coordsFromBrasilApi(json: unknown): LatLng | null {
  const c = (json as { location?: { coordinates?: { latitude?: unknown; longitude?: unknown } } } | null)?.location
    ?.coordinates;
  return c ? point(c.latitude, c.longitude) : null;
}

/** Nominatim jsonv2: an array; the first item's `lat`/`lon`, as strings. */
export function coordsFromNominatim(json: unknown): LatLng | null {
  if (!Array.isArray(json) || json.length === 0) return null;
  const first = json[0] as { lat?: unknown; lon?: unknown } | null;
  return point(first?.lat, first?.lon);
}

const fixed = (n: number) => n.toFixed(6);

/** The OpenStreetMap embed around the point, with its marker (loaded only on click). */
export function osmEmbedUrl(p: LatLng, delta = 0.004): string {
  const bbox = [p.lng - delta, p.lat - delta, p.lng + delta, p.lat + delta].map(fixed).join(",");
  const marker = `${fixed(p.lat)},${fixed(p.lng)}`;
  return `https://www.openstreetmap.org/export/embed.html?bbox=${encodeURIComponent(bbox)}&layer=mapnik&marker=${encodeURIComponent(marker)}`;
}

/** "Open in the map": the point on openstreetmap.org. */
export function osmLinkUrl(p: LatLng): string {
  const lat = fixed(p.lat);
  const lng = fixed(p.lng);
  return `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=17/${lat}/${lng}`;
}
