/**
 * The city of a client company, from its address (Company.address, JSON with `city` and `uf`): the key that groups it
 * (the city in lower case + the UF, so "Santos" and "SANTOS" are one) and the label to show ("Santos/SP", or the city
 * alone without a UF). Null without a city. Pure: the dashboard's cities, the closed list and check:painel use it.
 */
export function companyCity(address: unknown): { key: string; label: string } | null {
  const a = (address && typeof address === "object" ? address : {}) as { city?: unknown; uf?: unknown };
  const city = typeof a.city === "string" ? a.city.trim() : "";
  if (!city) return null;
  const uf = typeof a.uf === "string" ? a.uf.trim().toUpperCase() : "";
  return { key: `${city.toLowerCase()}|${uf}`, label: uf ? `${city}/${uf}` : city };
}
