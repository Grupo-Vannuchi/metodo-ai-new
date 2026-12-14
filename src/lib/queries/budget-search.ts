import "server-only";
import { Prisma } from "@prisma/client";
import { tenantDb } from "@/lib/tenant-db";
import { searchWords } from "@/lib/budget/rules";

export const SEARCH_LIMIT = 30;

/** Both cases: with the C collation, lower() does not lower "Ç" or "Ã" (plan 7c-2, P5b). */
const ACCENTED = "ÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇáàâãäéèêëíìîïóòôõöúùûüç";
const PLAIN = "aaaaaeeeeiiiiooooouuuucaaaaaeeeeiiiiooooouuuuc";

/** LIKE's wildcards and its escape character, escaped for `ESCAPE '\'` (plan P5c). */
const like = (w: string) => w.replace(/[\\%_]/g, (c) => `\\${c}`);

export type SinapiHit = {
  kind: "COMPOSITION" | "INPUT";
  code: string;
  description: string;
  unit: string;
  /** The table's published cost or price, two places; null without a price row or value. */
  cost: string | null;
  /** A composition published at 0, or an input without price: marked before it is chosen (spec §3). */
  noCost: boolean;
};

/**
 * The SINAPI search of a budget version (spec §3; plan 7c-2, D8 and P5): the table and the month come from the
 * company's version, never from the client; each word in the description without accents, or the code's start for a
 * term of digits; the table's price by LEFT JOIN; at most 30. SQL by hand (guia 03, the exceptions list): Prisma has no
 * translate(), and the company is in every WHERE. null when the version is not this company's.
 */
export async function searchSinapi(
  organizationId: string,
  versionId: string,
  term: string,
  kind: "COMPOSITION" | "INPUT" | null,
): Promise<SinapiHit[] | null> {
  const db = tenantDb(organizationId);
  const v = await db.budgetVersion.findFirst({
    where: { id: versionId },
    select: { sinapiTableId: true, sinapiTable: { select: { month: true } } },
  });
  if (!v) return null;
  const words = searchWords(term);
  if (!words) return [];
  const described = Prisma.join(
    words.map(
      (w) => Prisma.sql`translate(lower(i."description"), ${ACCENTED}, ${PLAIN}) LIKE ${`%${like(w)}%`} ESCAPE '\\'`,
    ),
    " AND ",
  );
  const code = words.length === 1 && /^\d+$/.test(words[0]) ? words[0] : null;
  // The month as text: a Date could go typed as timestamptz, and the session's time zone would move it a day (the
  // auditor's N1). Today Supabase and the local Postgres run in UTC.
  const month = v.sinapiTable.month.toISOString().slice(0, 10);
  const rows = await db.$queryRaw<{ kind: string; code: string; description: string; unit: string; value: string | null }[]>`
    SELECT i."kind"::text AS kind, i."code", i."description", i."unit", p."value"::text AS value
      FROM "sinapi_items" i
      LEFT JOIN "sinapi_prices" p
        ON p."organizationId" = ${organizationId} AND p."tableId" = ${v.sinapiTableId}
       AND p."kind" = i."kind" AND p."code" = i."code"
     WHERE i."organizationId" = ${organizationId} AND i."month" = ${month}::date
       ${kind ? Prisma.sql`AND i."kind" = ${kind}::"SinapiItemKind"` : Prisma.empty}
       AND (${code ? Prisma.sql`i."code" LIKE ${`${like(code)}%`} ESCAPE '\\' OR` : Prisma.empty} (${described}))
     ORDER BY (i."code" = ${words.join(" ")}) DESC, i."kind", i."code"
     LIMIT ${SEARCH_LIMIT}`;
  return rows.map((r) => {
    const k = r.kind === "INPUT" ? "INPUT" : "COMPOSITION";
    const noCost = r.value === null || (k === "COMPOSITION" && Number(r.value) === 0);
    return { kind: k, code: r.code, description: r.description, unit: r.unit, cost: r.value, noCost };
  });
}
