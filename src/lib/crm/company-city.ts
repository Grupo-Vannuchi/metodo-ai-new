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

/** True when the text starts with a lowercase letter (accents included). */
function startsLower(text: string): boolean {
  const first = text.charAt(0);
  return first !== first.toUpperCase() && first === first.toLowerCase();
}

/**
 * The same city typed in different cases is one row (companyCity's key): keep a spelling that starts with a capital.
 * The dashboard's cities and the won deals by region show the same label.
 */
export function betterCityLabel(current: string, candidate: string): string {
  return startsLower(current) && !startsLower(candidate) ? candidate : current;
}
