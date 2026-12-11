/**
 * Measures the SINAPI import in slices with a real file (Orçamentos 7b-2, plan Task 5): the time of each slice, the
 * process's memory (RSS) during it, that exceljs never reaches a temp file, that a 5 s budget writes the same as a
 * 20 s one, how long cleaning a big import that failed near the end takes, and the disk the import takes in the
 * database (data and indexes), for the database plan's limit. Prints only numbers.
 *
 * The file is read from where it is, at every slice (`readBytes`), never copied into the storage or the repository.
 * Writes only to the local Postgres, in a temporary company (`SINAPI-MEDIR-<stamp>`) that is ALWAYS deleted with all
 * it holds, even when a run fails. A run that is killed leaves it behind: delete by hand the organization whose `slug`
 * starts with `sinapi-medir-` (its sinapi_* rows first).
 *
 * Run: npm run measure:sinapi -- <path of the .xlsx> [UFs, e.g. SP,RJ; default all 27]
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { assertLocalDatabase, assertLocalRedis, assertLocalStorage } from "./lib/local-db";
import { SINAPI_REGIMES, SINAPI_UFS, isSinapiUf, type SinapiUf } from "@/lib/sinapi/layout";
import { createImport, failImport, runSlice, type SliceDeps } from "@/lib/sinapi/import";

const connectionString = process.env.DATABASE_URL;
assertLocalDatabase("measure:sinapi", connectionString);
assertLocalRedis("measure:sinapi");
assertLocalStorage("measure:sinapi");
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });

// Any temp file exceljs would write fails the slice and is counted (plan, the finding of 11/12).
const tmp = createRequire(require.resolve("exceljs/lib/stream/xlsx/workbook-reader.js"))("tmp") as {
  file: (...args: unknown[]) => unknown;
};
let tmpCalls = 0;
tmp.file = () => {
  tmpCalls++;
  throw new Error("TMP_FILE_TRAP: exceljs tried to write a temp file");
};

const MB = 1024 * 1024;
const mb = (bytes: number) => Math.round(bytes / MB);
const s = (ms: number) => (ms / 1000).toFixed(1);

type Slice = { ms: number; peakRss: number; status: string };

/** Samples the RSS every 25 ms while `fn` runs; returns its result and the peak. */
async function sampled<T>(fn: () => Promise<T>): Promise<{ value: T; peak: number }> {
  let peak = process.memoryUsage().rss;
  const timer = setInterval(() => {
    peak = Math.max(peak, process.memoryUsage().rss);
  }, 25);
  try {
    const value = await fn();
    return { value, peak: Math.max(peak, process.memoryUsage().rss) };
  } finally {
    clearInterval(timer);
  }
}

async function counts(organizationId: string) {
  const where = { organizationId };
  return {
    tables: await prisma.sinapiTable.count({ where: { ...where, ready: true } }),
    items: await prisma.sinapiItem.count({ where }),
    lines: await prisma.sinapiRecipeLine.count({ where }),
    prices: await prisma.sinapiPrice.count({ where }),
  };
}

const SIZED = ["sinapi_prices", "sinapi_items", "sinapi_recipe_lines"] as const;
type Disk = Record<(typeof SIZED)[number], number>;

/** What the three big tables take on disk, data and indexes (`pg_total_relation_size`). The whole table, so a run
 *  measures the growth over the size before it; compact them first (`VACUUM FULL`) for a clean number. */
async function disk(): Promise<Disk> {
  const rows = await prisma.$queryRaw<{ name: string; bytes: bigint }[]>`
    SELECT c.relname::text AS name, pg_total_relation_size(c.oid) AS bytes
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = current_schema() AND c.relkind = 'r'
      AND c.relname IN ('sinapi_prices', 'sinapi_items', 'sinapi_recipe_lines')`;
  const by = new Map(rows.map((r) => [r.name, Number(r.bytes)]));
  return Object.fromEntries(SIZED.map((name) => [name, by.get(name) ?? 0])) as Disk;
}

const mb1 = (bytes: number) => (bytes / MB).toFixed(1);

async function wipe(organizationId: string) {
  const where = { organizationId };
  await prisma.sinapiPrice.deleteMany({ where });
  await prisma.sinapiTable.deleteMany({ where });
  await prisma.sinapiItem.deleteMany({ where });
  await prisma.sinapiRecipeLine.deleteMany({ where });
  await prisma.sinapiImport.deleteMany({ where });
}

/** One import to the end, printing each slice. With `failAtRows`, each slice reads that many rows instead of a time
 *  budget, and the import is failed at the first slice that stops in the last step (the Analítico): by then every
 *  price and the catalog are written, the bulk of what a cleanup removes. */
async function run(
  organizationId: string,
  file: string,
  ufs: SinapiUf[],
  budgetMs: number,
  failAtRows?: number,
): Promise<{ slices: Slice[]; cleanupMs: number | null; cleaned: Awaited<ReturnType<typeof counts>> | null }> {
  const created = await createImport(organizationId, {
    ufs,
    regimes: [...SINAPI_REGIMES],
    fileRef: "private:measure",
    createdById: "measure-sinapi",
  });
  assert.notEqual(created, "in_progress");
  const id = (created as { id: string }).id;
  const deps: SliceDeps = {
    readBytes: () => readFile(file),
    makeStop: (startedAt) => {
      if (failAtRows === undefined) return () => Date.now() - startedAt >= budgetMs;
      let rows = 0;
      return () => ++rows >= failAtRows;
    },
  };
  const slices: Slice[] = [];
  for (let n = 1; n <= 500; n++) {
    const started = Date.now();
    const { value, peak } = await sampled(() => runSlice(organizationId, id, deps));
    const slice = { ms: Date.now() - started, peakRss: peak, status: value.status };
    slices.push(slice);
    const where = value.status === "reading" && value.progress ? ` ${value.progress.sheet} ${value.progress.row}` : "";
    console.log(`  slice ${n}: ${s(slice.ms)} s, RSS peak ${mb(peak)} MB, ${value.status}${where}`);
    if (value.status === "failed") throw new Error(`the import failed: ${JSON.stringify(value.error)}`);
    if (value.status === "ready") return { slices, cleanupMs: null, cleaned: null };
    if (failAtRows !== undefined && value.status === "reading" && value.progress?.step === value.progress?.steps) {
      const before = await counts(organizationId);
      const t0 = Date.now();
      assert.equal(await failImport(organizationId, id, { code: "abandoned" }), true);
      return { slices, cleanupMs: Date.now() - t0, cleaned: before };
    }
  }
  throw new Error("more than 500 slices");
}

async function main() {
  const file = process.argv[2];
  if (!file) throw new Error("usage: npm run measure:sinapi -- <path of the .xlsx> [UFs]");
  const repo = path.resolve(process.cwd());
  if (path.resolve(file).startsWith(repo + path.sep)) throw new Error("the file must stay outside the repository");
  const ufs = process.argv[3] ? process.argv[3].split(",").filter(isSinapiUf) : [...SINAPI_UFS];
  const stamp = Date.now().toString(36);
  const org = await prisma.organization.create({
    data: { name: `SINAPI-MEDIR-${stamp}`, slug: `sinapi-medir-${stamp}` },
  });
  try {
    const diskBefore = await disk();
    console.log(`Budget 20 s, ${ufs.length} states, both regimes:`);
    const a = await run(org.id, file, ufs, 20_000);
    const countsA = await counts(org.id);
    const diskA = await disk();
    await wipe(org.id);
    console.log(`Budget 5 s:`);
    const b = await run(org.id, file, ufs, 5_000);
    const countsB = await counts(org.id);
    await wipe(org.id);
    console.log(`20,000 rows per slice, failed in the last step:`);
    const c = await run(org.id, file, ufs, 20_000, 20_000);
    const left = await counts(org.id);
    await wipe(org.id);

    const all = [...a.slices, ...b.slices];
    console.log("\nResult:");
    console.log(`  first slice (checks the file): ${s(a.slices[0].ms)} s`);
    console.log(`  longest slice: ${s(Math.max(...all.map((x) => x.ms)))} s`);
    console.log(`  RSS peak in a slice: ${mb(Math.max(...all.map((x) => x.peakRss)))} MB`);
    console.log(`  process maxRSS: ${Math.round(process.resourceUsage().maxRSS / 1024)} MB`);
    console.log(`  slices: ${a.slices.length} with 20 s, ${b.slices.length} with 5 s`);
    console.log(`  written with 20 s: ${JSON.stringify(countsA)}`);
    console.log(`  same with 5 s: ${JSON.stringify(countsA) === JSON.stringify(countsB) ? "yes" : `NO ${JSON.stringify(countsB)}`}`);
    console.log(
      `  cleaning the import failed in the last step: ${c.cleanupMs === null ? "not reached" : `${s(c.cleanupMs)} s`}, ` +
        `rows before ${JSON.stringify(c.cleaned)}, left ${JSON.stringify(left)}`,
    );
    console.log(`  temp files exceljs tried: ${tmpCalls}`);
    const grew = (name: keyof Disk) => diskA[name] - diskBefore[name];
    const before = SIZED.reduce((sum, name) => sum + diskBefore[name], 0);
    console.log(
      `  disk taken by the 20 s import (data + indexes): prices ${mb1(grew("sinapi_prices"))} MB, ` +
        `catalog ${mb1(grew("sinapi_items"))} MB, recipe ${mb1(grew("sinapi_recipe_lines"))} MB ` +
        `(the tables before it: ${mb1(before)} MB)`,
    );
    console.log(
      `  per state and regime: ${mb1(grew("sinapi_prices") / Math.max(countsA.tables, 1))} MB of prices; ` +
        `the month's catalog and recipe, once a month: ${mb1(grew("sinapi_items") + grew("sinapi_recipe_lines"))} MB`,
    );
  } finally {
    await wipe(org.id);
    await prisma.organization.deleteMany({ where: { id: org.id } });
  }
}

main()
  .catch((e) => {
    console.error(`\n❌ ${e instanceof Error ? e.message : e}`);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
