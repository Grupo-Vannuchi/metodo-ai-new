import "server-only";
import { safeFetch, SafeFetchError } from "@/lib/net/safe-fetch";
import { makeStrictRateLimiter, type RateLimiter } from "@/lib/ratelimit";
import {
  BRASILAPI_BASE,
  NOMINATIM_BASE,
  GEO_USER_AGENT,
  brasilApiCepUrl,
  cepDigits,
  coordsFromBrasilApi,
  coordsFromNominatim,
  nominatimSearchUrl,
  type GeoAddress,
  type LatLng,
} from "@/lib/obras/geo";

/** check:obras-geo points these at fake servers on 127.0.0.1 and injects the limiter; the app uses the defaults. */
export type GeocodeDeps = {
  brasilApiBase?: string;
  nominatimBase?: string;
  limiter?: RateLimiter | null;
  timeoutMs?: number;
};

/** The Nominatim's usage policy: at most 1 request per second for the whole app (spec §7). */
const NOMINATIM_PER_SECOND = 1;

/** Only the error's code goes to the log, never the address. */
const reason = (e: unknown) => (e instanceof SafeFetchError ? e.code : e instanceof Error ? e.name : "error");

async function getJson(url: string, timeoutMs: number): Promise<unknown> {
  const res = await safeFetch(url, {
    headers: { Accept: "application/json", "User-Agent": GEO_USER_AGENT },
    timeoutMs,
    maxBytes: 256 * 1024,
  });
  if (!res.ok) {
    await res.body?.cancel().catch(() => {});
    return null;
  }
  return res.json();
}

/**
 * Coordinates of an obra's address (spec §7): the BrasilAPI CEP v2 first, when it brings them; otherwise the
 * Nominatim, only when the app-wide limiter lets it (fail-closed: limited, Redis down or not configured = no lookup).
 * Null on any failure, never throws: the obra stays without a map and the next save tries again.
 */
export async function geocodeAddress(a: GeoAddress, deps: GeocodeDeps = {}): Promise<LatLng | null> {
  const timeoutMs = deps.timeoutMs ?? 5000;
  const cep = cepDigits(a);
  if (cep) {
    try {
      const p = coordsFromBrasilApi(
        await getJson(brasilApiCepUrl(deps.brasilApiBase ?? BRASILAPI_BASE, cep), timeoutMs),
      );
      if (p) return p;
    } catch (e) {
      console.warn(`[geocode] brasilapi: ${reason(e)}`);
    }
  }
  const url = nominatimSearchUrl(deps.nominatimBase ?? NOMINATIM_BASE, a);
  if (!url) return null;
  const limiter =
    deps.limiter !== undefined ? deps.limiter : makeStrictRateLimiter("geocode", NOMINATIM_PER_SECOND, 1);
  if (!limiter || !(await limiter.limit("all")).success) return null;
  try {
    return coordsFromNominatim(await getJson(url, timeoutMs));
  } catch (e) {
    console.warn(`[geocode] nominatim: ${reason(e)}`);
    return null;
  }
}
