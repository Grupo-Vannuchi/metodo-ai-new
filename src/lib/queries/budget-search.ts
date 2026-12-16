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
 * term of digits; the exact code first, then the descriptions that start with the first word (plan 7c-3a, D1); then
 * the kind and the code in numeric order (plan 7c-3b-1, D10); the table's price by LEFT JOIN; at most 30. SQL by hand
 * (guia 03, the exceptions list): Prisma has no translate(), and the company is in every WHERE. null when the version
 * is not this company's.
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
  const exact = words.join(" ");
  // The description that starts with the first word comes right after the exact code (plan 7c-3a, D1): "escavação"
  // brings ESCAVAÇÃO ... before LOCAÇÃO DE ESCAVADEIRA. Then the kind and the code in numeric order (its length, then
  // the text: SINAPI codes are digits; plan 7c-3b-1, D10). In both ORDER BY: inside, it picks the 30; the order stays
  // total.
  const starts = Prisma.sql`(translate(lower(i."description"), ${ACCENTED}, ${PLAIN}) LIKE ${`${like(words[0])}%`} ESCAPE '\\')`;
  // The 30 items first, their prices after. Right after an import the planner's statistics are stale: it takes the
  // price table for one row and reads it whole for every item that matches (10 s with 10,678 items, the 7c-2 measure).
  // Picked first, the join is 30 lookups by the price's unique index. The same rows in the same order: the price is
  // unique by (tableId, kind, code), and the item by (organizationId, month, kind, code) makes the order total.
  const rows = await db.$queryRaw<{ kind: string; code: string; description: string; unit: string; value: string | null }[]>`
    SELECT i."kind"::text AS kind, i."code", i."description", i."unit", p."value"::text AS value
      FROM (SELECT i."kind", i."code", i."description", i."unit"
              FROM "sinapi_items" i
             WHERE i."organizationId" = ${organizationId} AND i."month" = ${month}::date
               ${kind ? Prisma.sql`AND i."kind" = ${kind}::"SinapiItemKind"` : Prisma.empty}
               AND (${code ? Prisma.sql`i."code" LIKE ${`${like(code)}%`} ESCAPE '\\' OR` : Prisma.empty} (${described}))
             ORDER BY (i."code" = ${exact}) DESC, ${starts} DESC, i."kind", length(i."code"), i."code"
             LIMIT ${SEARCH_LIMIT}) i
      LEFT JOIN "sinapi_prices" p
        ON p."organizationId" = ${organizationId} AND p."tableId" = ${v.sinapiTableId}
       AND p."kind" = i."kind" AND p."code" = i."code"
     ORDER BY (i."code" = ${exact}) DESC, ${starts} DESC, i."kind", length(i."code"), i."code"`;
  return rows.map((r) => {
    const k = r.kind === "INPUT" ? "INPUT" : "COMPOSITION";
    const noCost = r.value === null || (k === "COMPOSITION" && Number(r.value) === 0);
    return { kind: k, code: r.code, description: r.description, unit: r.unit, cost: r.value, noCost };
  });
}
