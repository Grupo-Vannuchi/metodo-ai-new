import "server-only";
import { Prisma } from "@prisma/client";
import type { CatalogRow, PriceRow, RecipeLineRow } from "@/lib/sinapi/read";

/**
 * The only raw writes of the SINAPI import (plan D22; guia 03, "exceções de SQL cru"): the rows of the file go as
 * `INSERT ... SELECT FROM unnest(...)`, one array per column, not by `createMany`. Prisma 6.19.3 keeps its last 100
 * debug entries even with the log off, each with the whole query plan, and a `createMany` plan carries every row: 1,000
 * rows held about 150 MB (plan, "O achado de 11/12"). These statements keep nothing of the rows.
 *
 * The guarantees, each one proved by `npm run check:orcamentos:db`:
 * - `organizationId`, `importId` and `month` are scalar parameters of the SELECT, never a column of the arrays: no row
 *   can carry another company. The caller passes the company of the import it read through `tenantDb`.
 * - A price's table comes from a JOIN on `sinapi_tables` by company + import + state + regime, never an id from the
 *   caller.
 * - Every statement must write exactly the rows it was given (`SinapiWriteMismatch` otherwise): the JOIN never drops a
 *   row in silence, and the caller's transaction rolls the whole slice back.
 * - Decimals go as `numeric[]` from the reader's text (`toFixed`, plan D12), never through a float.
 * - Only tagged templates (`$executeRaw\`...\``): never `$executeRawUnsafe` nor `Prisma.raw` with data.
 */

/** Rows per statement. Each column is one array parameter, so Postgres's 65,535 parameters never limit it. */
export const SINAPI_INSERT_ROWS = 2000;

/** The company, import and month every row of the slice belongs to. */
export type SinapiWriteScope = { organizationId: string; importId: string; month: Date };

type RawTx = Pick<Prisma.TransactionClient, "$executeRaw">;

/** A statement wrote a different number of rows than it was given (a price whose table is gone). Not a file error:
 *  the slice fails and rolls back, and the import stays where it was. */
export class SinapiWriteMismatch extends Error {
  constructor(what: string, sent: number, written: number) {
    super(`SINAPI ${what}: ${written} rows written of ${sent}`);
    this.name = "SinapiWriteMismatch";
  }
}

/** A unique index refused a row. Through `$executeRaw`, Prisma reports it as P2010 with the driver's code. */
export function isDuplicateRow(e: unknown): boolean {
  if (!(e instanceof Prisma.PrismaClientKnownRequestError) || e.code !== "P2010") return false;
  const meta = e.meta as { driverAdapterError?: { cause?: { originalCode?: unknown } } } | undefined;
  return meta?.driverAdapterError?.cause?.originalCode === "23505";
}

function chunks<T>(rows: readonly T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < rows.length; i += SINAPI_INSERT_ROWS) out.push(rows.slice(i, i + SINAPI_INSERT_ROWS));
  return out;
}

function expectAll(what: string, sent: number, written: number) {
  if (written !== sent) throw new SinapiWriteMismatch(what, sent, written);
}

/** The month's catalog (`sinapi_items`). */
export async function insertSinapiItems(tx: RawTx, s: SinapiWriteScope, rows: readonly CatalogRow[]): Promise<void> {
  for (const part of chunks(rows)) {
    const written = await tx.$executeRaw`
      INSERT INTO "sinapi_items" ("id", "organizationId", "month", "kind", "code", "description", "unit", "group", "importId")
      SELECT gen_random_uuid()::text, ${s.organizationId}, ${s.month}::date, r.kind, r.code, r.description, r.unit, r.grp,
             ${s.importId}
      FROM unnest(${part.map((i) => i.kind)}::"SinapiItemKind"[], ${part.map((i) => i.code)}::text[],
                  ${part.map((i) => i.description)}::text[], ${part.map((i) => i.unit)}::text[],
                  ${part.map((i) => i.group)}::text[]) AS r(kind, code, description, unit, grp)`;
    expectAll("items", part.length, written);
  }
}

/** The prices (`sinapi_prices`), each one in the table of its state and regime of this import and company. */
export async function insertSinapiPrices(tx: RawTx, s: SinapiWriteScope, rows: readonly PriceRow[]): Promise<void> {
  for (const part of chunks(rows)) {
    const written = await tx.$executeRaw`
      INSERT INTO "sinapi_prices" ("id", "organizationId", "tableId", "kind", "code", "value")
      SELECT gen_random_uuid()::text, ${s.organizationId}, t."id", r.kind, r.code, r.value
      FROM unnest(${part.map((p) => p.uf)}::text[], ${part.map((p) => p.regime)}::"SinapiRegime"[],
                  ${part.map((p) => p.kind)}::"SinapiItemKind"[], ${part.map((p) => p.code)}::text[],
                  ${part.map((p) => p.value)}::numeric[]) AS r(uf, regime, kind, code, value)
      JOIN "sinapi_tables" t ON t."organizationId" = ${s.organizationId} AND t."importId" = ${s.importId}
                            AND t."uf" = r.uf AND t."regime" = r.regime`;
    expectAll("prices", part.length, written);
  }
}

/** The month's recipe (`sinapi_recipe_lines`). */
export async function insertSinapiRecipeLines(
  tx: RawTx,
  s: SinapiWriteScope,
  rows: readonly RecipeLineRow[],
): Promise<void> {
  for (const part of chunks(rows)) {
    const written = await tx.$executeRaw`
      INSERT INTO "sinapi_recipe_lines"
        ("id", "organizationId", "month", "compositionCode", "position", "kind", "itemCode", "coefficient", "importId")
      SELECT gen_random_uuid()::text, ${s.organizationId}, ${s.month}::date, r.comp, r.pos, r.kind, r.item, r.coef,
             ${s.importId}
      FROM unnest(${part.map((l) => l.compositionCode)}::text[], ${part.map((l) => l.position)}::int[],
                  ${part.map((l) => l.kind)}::"SinapiItemKind"[], ${part.map((l) => l.itemCode)}::text[],
                  ${part.map((l) => l.coefficient)}::numeric[]) AS r(comp, pos, kind, item, coef)`;
    expectAll("recipe lines", part.length, written);
  }
}
