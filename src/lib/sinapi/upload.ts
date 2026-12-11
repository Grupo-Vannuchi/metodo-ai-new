import { SINAPI_REGIMES, SINAPI_UFS, XLSX_MIME, isSinapiRegime, isSinapiUf } from "@/lib/sinapi/layout";
import type { SinapiRegimeName, SinapiUf } from "@/lib/sinapi/layout";

/**
 * The parts of the SINAPI upload that do not need the request (src/app/api/sinapi/imports/route.ts), so that
 * check:orcamentos tests them. Pure.
 */

/** The declared type (plan D16): the xlsx type, or none / octet-stream with a name ending in .xlsx. The real proof is
 *  the zip itself (`streamOrderParts`), checked after. */
export function acceptedSinapiType(file: { type: string; name: string }): boolean {
  if (file.type === XLSX_MIME) return true;
  return (file.type === "" || file.type === "application/octet-stream") && /\.xlsx$/i.test(file.name);
}

/** What the form marked: at least one, every value known, in the canonical order, without repeats; null otherwise. */
function marked<T extends string>(values: readonly unknown[], all: readonly T[], known: (v: unknown) => v is T): T[] | null {
  if (values.length === 0 || values.some((v) => !known(v))) return null;
  const set = new Set(values);
  return all.filter((v) => set.has(v));
}

export function markedUfs(values: readonly unknown[]): SinapiUf[] | null {
  return marked(values, SINAPI_UFS, isSinapiUf);
}

export function markedRegimes(values: readonly unknown[]): SinapiRegimeName[] | null {
  return marked(values, SINAPI_REGIMES, isSinapiRegime);
}
