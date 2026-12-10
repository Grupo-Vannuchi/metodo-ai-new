import { betterCityLabel, companyCity } from "./company-city";

/** A won deal as the ranking reads it: its value, the client company's address and its catalog item. */
export type WonDeal = { value: number; address: unknown; serviceId: string | null; serviceName: string | null };

export type RegionService = {
  /** The catalog item's id, or "none" for the deals without one ("Sem serviço"). */
  key: string;
  /** The catalog name (an inactive item keeps its name); null = "Sem serviço". */
  name: string | null;
  value: number;
  count: number;
};

export type RegionRow = {
  /** companyCity's key: one row for the same city typed in different cases. */
  key: string;
  label: string;
  value: number;
  count: number;
  /** The top services of this city by won value. */
  services: RegionService[];
};

export type WonByRegion = {
  /** The cities with the largest won value. */
  regions: RegionRow[];
  /** The deals without a company or a city: apart, never taking a city's place; null when there is none. */
  noCity: { value: number; count: number } | null;
};

export const REGION_LIMIT = 6;
export const REGION_SERVICE_LIMIT = 3;

const cents = (n: number) => Math.round(n * 100) / 100;

/** Value desc, then count desc, then the key: the same order on every visit. */
function byValue(a: { value: number; count: number; key: string }, b: { value: number; count: number; key: string }) {
  return b.value - a.value || b.count - a.count || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
}

/**
 * The won deals by region (spec §4): grouped by the client's city (companyCity, the dashboard's cities rule), and
 * inside each city by the deal's catalog item. The REGION_LIMIT cities with the largest won value, each with its
 * REGION_SERVICE_LIMIT services of largest value. The deals without a city are summed apart.
 */
export function rankWonByRegion(deals: WonDeal[]): WonByRegion {
  type City = { label: string; value: number; count: number; services: Map<string, RegionService> };
  const cities = new Map<string, City>();
  let noCityValue = 0;
  let noCityCount = 0;

  for (const d of deals) {
    const c = companyCity(d.address);
    if (!c) {
      noCityValue += d.value;
      noCityCount += 1;
      continue;
    }
    const city = cities.get(c.key) ?? {
      label: c.label,
      value: 0,
      count: 0,
      services: new Map<string, RegionService>(),
    };
    city.label = betterCityLabel(city.label, c.label);
    city.value += d.value;
    city.count += 1;
    const key = d.serviceId ?? "none";
    const service = city.services.get(key) ?? { key, name: d.serviceId ? d.serviceName : null, value: 0, count: 0 };
    service.value += d.value;
    service.count += 1;
    city.services.set(key, service);
    cities.set(c.key, city);
  }

  const regions = [...cities.entries()]
    .map(([key, c]) => ({
      key,
      label: c.label,
      value: cents(c.value),
      count: c.count,
      services: [...c.services.values()]
        .map((s) => ({ ...s, value: cents(s.value) }))
        .sort(byValue)
        .slice(0, REGION_SERVICE_LIMIT),
    }))
    .sort(byValue)
    .slice(0, REGION_LIMIT);
  return { regions, noCity: noCityCount ? { value: cents(noCityValue), count: noCityCount } : null };
}
