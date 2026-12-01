import path from "node:path";

/**
 * Where a local-disk media request (`/api/media/whatsapp/<orgId>/<file>`, dev
 * only) points, kept inside the caller's own company folder. Another company's
 * id is 403; a "..", ".", empty or slashed segment (a decoded "%2F" or "%5C")
 * is 400, so `whatsapp/<orgId>/../<otherOrg>/x` can't climb out. Pure: the check
 * script imports it.
 */
export type LocalMediaTarget = { ok: true; file: string } | { ok: false; status: 400 | 403 };

export function resolveLocalMedia(baseDir: string, orgId: string, parts: string[]): LocalMediaTarget {
  if (parts[0] !== "whatsapp" || parts[1] !== orgId) return { ok: false, status: 403 };
  const rest = parts.slice(2);
  if (rest.length === 0 || rest.some((p) => !p || p === "." || p === ".." || /[\\/]/.test(p))) {
    return { ok: false, status: 400 };
  }
  const orgDir = path.join(baseDir, "whatsapp", orgId) + path.sep;
  const file = path.resolve(orgDir, ...rest);
  if (!file.startsWith(orgDir)) return { ok: false, status: 400 };
  return { ok: true, file };
}
