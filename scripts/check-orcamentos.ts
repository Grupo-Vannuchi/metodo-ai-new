/**
 * Self-check of the SINAPI reading (Orçamentos 7b-2), with no database, network or `.env`: the cell parser
 * (src/lib/sinapi/layout.ts), the zip reordering (zip-order.ts), the steps and the cursor (cursor.ts), and the check
 * and the slices over a synthetic workbook in the Caixa's layout (read.ts, scripts/lib/sinapi-fixture.ts), and the
 * pure parts of the upload (upload.ts); and the pure rules of the budget header (src/lib/budget/rules.ts: the code,
 * BDI and taxes, the client).
 *
 * THE TRAP: `tmp.file`, from the same `tmp` module exceljs loads, is swapped for one that throws, for the whole run.
 * exceljs 4.4.0 writes a worksheet to a temp file when the sheet comes before xl/sharedStrings.xml and
 * xl/_rels/workbook.xml.rels in the zip (the `this.sharedStrings && this.workbookRels` test in
 * lib/stream/xlsx/workbook-reader.js), and removes it only when the process exits. zip-order.ts exists to avoid
 * that; this check is what notices an exceljs upgrade that changes it. Only the case that reads WITHOUT the
 * reordering may reach the trap, and it must.
 *
 * THE GUARD: unzipper 0.10.14 (the zip parser exceljs 4.4.0 pulls in) ends the zip while entries still wait unread,
 * whenever the reader waits on someone else (the database) and the rest of the file fits in the stream buffers.
 * zip-order.ts puts a 1 MiB guard entry before the central directory; the case with a slow sink is what notices an
 * upgrade that changes this.
 *
 * Run: npm run check:orcamentos
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import { Readable } from "node:stream";
import ExcelJS from "exceljs";
import {
  buildSteps,
  newCursor,
  pairsOf,
  parseCursor,
  parseSinapiError,
  progressOf,
  type SinapiCursor,
  type SinapiTablePair,
} from "../src/lib/sinapi/cursor";
import {
  SINAPI_UFS,
  SinapiError,
  XLSX_MIME,
  codeOf,
  columnLetter,
  decimalOf,
  isBlankRow,
  monthDate,
  monthKey,
  normalized,
  parseMonth,
  textOf,
  type SinapiErrorInfo,
  type SinapiUf,
} from "../src/lib/sinapi/layout";
import {
  readSlice,
  validateWorkbook,
  type CatalogRow,
  type KnownCodes,
  type PriceRow,
  type RecipeLineRow,
  type SliceBatch,
} from "../src/lib/sinapi/read";
import { acceptedSinapiType, markedRegimes, markedUfs } from "../src/lib/sinapi/upload";
import {
  BUDGET_BDI_MAX,
  BUDGET_TAX_MAX,
  budgetCode,
  budgetDefaultsSchema,
  budgetHeaderSchema,
  hasCrmLink,
  newBudgetSchema,
} from "../src/lib/budget/rules";
import {
  STREAM_FIRST,
  STREAM_GUARD_BYTES,
  STREAM_GUARD_NAME,
  localEntryName,
  looksLikeZip,
  streamOrderParts,
} from "../src/lib/sinapi/zip-order";
import {
  FIXTURE_COMPOSITIONS,
  FIXTURE_INPUTS,
  FIXTURE_RECIPES,
  RECIPE_ONLY_INPUT,
  buildSinapiFixture,
  compositionCost,
  inputPrice,
  type FixtureOptions,
} from "./lib/sinapi-fixture";

// ---- the trap ------------------------------------------------------------------------------------------------
const exceljsReader = path.join(
  path.dirname(createRequire(__filename).resolve("exceljs/package.json")),
  "lib/stream/xlsx/workbook-reader.js",
);
const tmpModule = createRequire(exceljsReader)("tmp") as { file: (...args: unknown[]) => unknown };
const trap = { calls: 0, expected: 0 };
tmpModule.file = () => {
  trap.calls++;
  throw new Error("TMP_FILE_TRAP: exceljs tried to write a worksheet to a temp file");
};

// ---- helpers ---------------------------------------------------------------------------------------------------
const PAIRS: SinapiTablePair[] = [
  { uf: "AC", regime: "ONERADO", tableId: "t-ac-o" },
  { uf: "SP", regime: "ONERADO", tableId: "t-sp-o" },
  { uf: "SP", regime: "DESONERADO", tableId: "t-sp-d" },
];

const fixtures = new Map<string, Promise<Buffer>>();
function fixture(opts: FixtureOptions = {}): Promise<Buffer> {
  const key = JSON.stringify(opts);
  let f = fixtures.get(key);
  if (!f) {
    f = buildSinapiFixture(opts);
    fixtures.set(key, f);
  }
  return f;
}

async function rejectsWith(p: Promise<unknown>, info: SinapiErrorInfo): Promise<void> {
  await assert.rejects(p, (e: unknown) => {
    assert.ok(e instanceof SinapiError, `expected a SinapiError, got ${String(e)}`);
    assert.deepEqual(e.info, info);
    return true;
  });
}

const sortRows = <T>(rows: readonly T[]) => [...rows].map((r) => JSON.stringify(r)).sort();

type Collected = { items: CatalogRow[]; prices: PriceRow[]; lines: RecipeLineRow[]; batches: SliceBatch[] };

/** Reads every slice to the end, as runSlice will: `known` comes from what was "written" before each slice. */
async function readAll(
  bytes: Buffer,
  start: SinapiCursor,
  opts: { stopAfter?: number; batchRows?: number; known?: KnownCodes; sinkDelayMs?: number } = {},
): Promise<Collected & { slices: number; cursors: SinapiCursor[] }> {
  const got: Collected = { items: [], prices: [], lines: [], batches: [] };
  const cursors: SinapiCursor[] = [];
  let cursor = start;
  for (let n = 1; n <= 500; n++) {
    const known: KnownCodes = {
      INPUT: new Set([...(opts.known?.INPUT ?? []), ...got.items.filter((i) => i.kind === "INPUT").map((i) => i.code)]),
      COMPOSITION: new Set([
        ...(opts.known?.COMPOSITION ?? []),
        ...got.items.filter((i) => i.kind === "COMPOSITION").map((i) => i.code),
      ]),
    };
    let rows = 0;
    const r = await readSlice({
      bytes,
      cursor,
      known,
      batchRows: opts.batchRows,
      sink: async (b) => {
        if (opts.sinkDelayMs) await new Promise((r) => setTimeout(r, opts.sinkDelayMs));
        got.batches.push(b);
        got.items.push(...b.items);
        got.prices.push(...b.prices);
        got.lines.push(...b.lines);
      },
      stop: () => opts.stopAfter !== undefined && ++rows >= opts.stopAfter,
    });
    cursors.push(r.cursor);
    cursor = r.cursor;
    if (r.done) return { ...got, slices: n, cursors };
  }
  throw new Error("readAll: more than 500 slices");
}

function expectedPrices(pairs: readonly SinapiTablePair[]): PriceRow[] {
  return pairs.flatMap((p) => [
    ...FIXTURE_INPUTS.map((it): PriceRow => ({
      uf: p.uf,
      regime: p.regime,
      kind: "INPUT",
      code: it.code,
      value: inputPrice(it.code, p.uf, p.regime)?.toFixed(2) ?? null,
    })),
    ...FIXTURE_COMPOSITIONS.map((c): PriceRow => ({
      uf: p.uf,
      regime: p.regime,
      kind: "COMPOSITION",
      code: c.code,
      value: compositionCost(c.code, p.uf, p.regime).toFixed(2),
    })),
  ]);
}

const EXPECTED_ITEMS: CatalogRow[] = [
  ...FIXTURE_INPUTS.map((i): CatalogRow => ({ kind: "INPUT", code: i.code, description: i.description, unit: i.unit, group: i.group })),
  { kind: "INPUT", code: RECIPE_ONLY_INPUT.code, description: RECIPE_ONLY_INPUT.description, unit: RECIPE_ONLY_INPUT.unit, group: null },
  ...FIXTURE_COMPOSITIONS.map((c): CatalogRow => ({ kind: "COMPOSITION", code: c.code, description: c.description, unit: c.unit, group: c.group })),
];

const EXPECTED_LINES: RecipeLineRow[] = FIXTURE_RECIPES.flatMap((r) =>
  r.lines.map((l, i): RecipeLineRow => ({
    compositionCode: r.comp,
    position: i + 1,
    kind: l.kind === "INSUMO" ? "INPUT" : "COMPOSITION",
    itemCode: l.code,
    coefficient: l.coefficient.toFixed(7),
  })),
);

const startCursor = (catalog = true, pairs = PAIRS) =>
  newCursor({ month: "2026-10", pairs, skipped: [], catalog });

/** ISD column of a state in the default fixture (row 10 starts the states at column 6). */
const inputCol = (uf: SinapiUf) => 6 + SINAPI_UFS.indexOf(uf);
/** CSD column of a state's cost in the default fixture (row 9 starts at column 5, every other column). */
const costCol = (uf: SinapiUf) => 5 + 2 * SINAPI_UFS.indexOf(uf);

/** Test-side walk of the central directory (independent of zip-order.ts), to break one thing at a time. */
function zipEntries(b: Buffer) {
  let eocd = -1;
  for (let i = b.length - 22; i >= 0; i--) {
    if (b.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  assert.ok(eocd > 0, "test zip: no end record");
  const entries: { name: string; cd: number; local: number }[] = [];
  let p = b.readUInt32LE(eocd + 16);
  for (let n = b.readUInt16LE(eocd + 10); n > 0; n--) {
    const nameLen = b.readUInt16LE(p + 28);
    entries.push({ name: b.toString("utf8", p + 46, p + 46 + nameLen), cd: p, local: b.readUInt32LE(p + 42) });
    p += 46 + nameLen + b.readUInt16LE(p + 30) + b.readUInt16LE(p + 32);
  }
  return { eocd, entries };
}

function patched(buf: Buffer, change: (b: Buffer, z: ReturnType<typeof zipEntries>) => void): Buffer {
  const b = Buffer.from(buf);
  change(b, zipEntries(b));
  return b;
}

function entry(z: ReturnType<typeof zipEntries>, name: string) {
  const e = z.entries.find((x) => x.name === name);
  assert.ok(e, `test zip: no ${name}`);
  return e;
}

/** Renames an entry in the directory AND in its local header (same length). */
function rename(b: Buffer, z: ReturnType<typeof zipEntries>, from: string, to: string) {
  assert.equal(Buffer.byteLength(from), Buffer.byteLength(to));
  const e = entry(z, from);
  b.write(to, e.cd + 46, "utf8");
  b.write(to, e.local + 30, "utf8");
}

// ---- cases -----------------------------------------------------------------------------------------------------
const cases: { name: string; fn: () => Promise<void> | void }[] = [
  {
    name: "cell parsers: month, code (number, text, the Caixa's link formula), decimals, texts, blank rows, columns",
    fn: () => {
      assert.equal(parseMonth("10/2026"), "2026-10");
      assert.equal(parseMonth(" 01/2027 "), "2027-01");
      for (const bad of ["13/2026", "00/2026", "1/2026", "10/26", "2026-10", "10/2026x", ""]) {
        assert.equal(parseMonth(bad), null, bad);
      }
      assert.equal(parseMonth(null), null);
      assert.equal(monthDate("2026-10").toISOString(), "2026-10-01T00:00:00.000Z");
      assert.equal(monthKey(monthDate("2026-10")), "2026-10");

      assert.equal(codeOf(45333), "45333");
      assert.equal(codeOf(" 0123 "), "123");
      for (const bad of [0, -5, 1.5, 1e10, "12a", "", null, undefined, { formula: "SUM(A1:A3)" }]) {
        assert.equal(codeOf(bad), null, JSON.stringify(bad));
      }
      const link = 'HYPERLINK("#"&CELL("address",OFFSET(Analítico!$B$1,MATCH(104658,Analítico!$B:$B,0)-1,3)),104658)';
      assert.equal(codeOf({ formula: link }), "104658");

      assert.equal(decimalOf(302.08, 2), "302.08");
      assert.equal(decimalOf(0, 2), "0.00");
      assert.equal(decimalOf(1.0912345, 7), "1.0912345");
      assert.equal(decimalOf(99999999999.99, 2), "99999999999.99");
      for (const blank of [null, undefined, "", "   ", { richText: [{ text: " " }] }]) {
        assert.equal(decimalOf(blank, 2), null, JSON.stringify(blank));
      }
      for (const bad of ["12", "abc", -0.01, Infinity, NaN, 1e11, { formula: "A1*2" }]) {
        assert.equal(decimalOf(bad, 2), undefined, String(bad));
      }

      assert.equal(normalized("Código do\nInsumo"), "Código do Insumo");
      assert.equal(textOf({ richText: [{ text: "AB" }, { text: " C " }] }, 10), "AB C");
      assert.equal(textOf("x".repeat(30), 20), "x".repeat(20));
      assert.equal(textOf("   ", 20), null);
      assert.equal(textOf(12, 20), "12");
      assert.equal(isBlankRow([undefined, null, "", "  "]), true);
      assert.equal(isBlankRow([undefined, 0]), false);
      assert.equal(columnLetter(1), "A");
      assert.equal(columnLetter(26), "Z");
      assert.equal(columnLetter(27), "AA");
      assert.equal(columnLetter(58), "BF");
    },
  },
  {
    name: "zip: workbook.xml, workbook.xml.rels and sharedStrings.xml first, the guard before the directory; no copy",
    fn: async () => {
      const buf = await fixture();
      assert.equal(looksLikeZip(buf), true);
      const parts = streamOrderParts(buf);
      assert.ok(parts);
      assert.deepEqual(parts.slice(0, 3).map(localEntryName), [...STREAM_FIRST]);
      const guard = parts[parts.length - 2];
      assert.equal(localEntryName(guard), STREAM_GUARD_NAME);
      assert.equal(guard.readUInt32LE(18), STREAM_GUARD_BYTES, "the guard is 1 MiB, stored");
      assert.equal(guard.readUInt16LE(8), 0, "stored: no inflating");
      assert.equal(parts[parts.length - 1].readUInt32LE(0), 0x02014b50, "the central directory comes last");
      const own = parts.filter((p) => p !== guard);
      assert.equal(own.reduce((n, p) => n + p.length, 0), buf.length);
      for (const p of own) assert.equal(p.buffer, buf.buffer, "a part is a view of the same memory, not a copy");
      // The fixture really has the bad order: sheets before sharedStrings.xml and workbook.xml.
      const order = zipEntries(buf).entries.sort((a, b) => a.local - b.local).map((e) => e.name);
      assert.ok(order.indexOf("xl/worksheets/sheet1.xml") < order.indexOf("xl/sharedStrings.xml"));
      assert.ok(order.indexOf("xl/worksheets/sheet1.xml") < order.indexOf("xl/workbook.xml"));
    },
  },
  {
    name: "zip: refused (null) when it is not a zip, cut, or breaks a rule of the central directory",
    fn: async () => {
      const buf = await fixture();
      const refused: [string, Buffer][] = [
        ["not a zip", Buffer.from("hello, this is not a spreadsheet")],
        ["cut at the end", buf.subarray(0, buf.length - 1)],
        ["no sharedStrings.xml", patched(buf, (b, z) => rename(b, z, "xl/sharedStrings.xml", "xl/sharedStrinGs.xml"))],
        ["no workbook.xml", patched(buf, (b, z) => rename(b, z, "xl/workbook.xml", "xl/workbooK.xml"))],
        [
          "no workbook.xml.rels",
          patched(buf, (b, z) => rename(b, z, "xl/_rels/workbook.xml.rels", "xl/_rels/workbooK.xml.rels")),
        ],
        ["repeated name", patched(buf, (b, z) => rename(b, z, "xl/theme/theme1.xml", "[Content_Types].xml"))],
        ["encrypted (bit 0)", patched(buf, (b, z) => b.writeUInt16LE(b.readUInt16LE(entry(z, "xl/styles.xml").cd + 8) | 1, entry(z, "xl/styles.xml").cd + 8))],
        ["data descriptor (bit 3)", patched(buf, (b, z) => b.writeUInt16LE(b.readUInt16LE(entry(z, "xl/styles.xml").cd + 8) | 8, entry(z, "xl/styles.xml").cd + 8))],
        ["zip64 marker", patched(buf, (b, z) => b.writeUInt16LE(0xffff, z.eocd + 10))],
        ["second disk", patched(buf, (b, z) => b.writeUInt16LE(1, z.eocd + 4))],
        ["directory not ending at the end record", patched(buf, (b, z) => b.writeUInt32LE(b.readUInt32LE(z.eocd + 12) + 1, z.eocd + 12))],
        [
          "local header not where the directory says (workbook.xml and sharedStrings.xml swapped)",
          patched(buf, (b, z) => {
            const w = entry(z, "xl/workbook.xml");
            const s = entry(z, "xl/sharedStrings.xml");
            b.writeUInt32LE(s.local, w.cd + 42);
            b.writeUInt32LE(w.local, s.cd + 42);
          }),
        ],
        [
          "local header named differently from the directory (styles.xml)",
          patched(buf, (b, z) => b.write("xl/stylez.xml", entry(z, "xl/styles.xml").local + 30, "utf8")),
        ],
        [
          "local header named differently from the directory (sharedStrings.xml, one of the three in front)",
          patched(buf, (b, z) => b.write("xl/sharedStrinGs.xml", entry(z, "xl/sharedStrings.xml").local + 30, "utf8")),
        ],
        ["wrong compressed size", patched(buf, (b, z) => b.writeUInt32LE(b.readUInt32LE(entry(z, "xl/styles.xml").cd + 20) + 1, entry(z, "xl/styles.xml").cd + 20))],
      ];
      for (const [label, b] of refused) assert.equal(streamOrderParts(b), null, label);
    },
  },
  {
    name: "the trap works: WITHOUT the reordering, exceljs reaches tmp.file and the read fails",
    fn: async () => {
      const buf = await fixture();
      const before = trap.calls;
      const reader = new ExcelJS.stream.xlsx.WorkbookReader(Readable.from([buf]), {
        sharedStrings: "cache",
        hyperlinks: "ignore",
        styles: "ignore",
        worksheets: "emit",
      });
      await assert.rejects(
        (async () => {
          for await (const ws of reader) for await (const row of ws) void row;
        })(),
        /TMP_FILE_TRAP/,
      );
      assert.ok(trap.calls > before, "tmp.file was called");
      trap.expected += trap.calls - before;
    },
  },
  {
    name: "validate: the synthetic file passes, with its month and the Analítico's counts",
    fn: async () => {
      const buf = await fixture();
      const expected = { month: "2026-10", recipe: { compositions: 4, lines: 13 } };
      assert.deepEqual(await validateWorkbook(buf, [...SINAPI_UFS], ["ONERADO", "DESONERADO"]), expected);
      assert.deepEqual(await validateWorkbook(buf, ["SP"], ["ONERADO"]), expected);
      assert.deepEqual(await validateWorkbook(await fixture({ extraComposition: true }), ["SP"], ["ONERADO"]), {
        month: "2026-10",
        recipe: { compositions: 5, lines: 14 },
      });
    },
  },
  {
    name: "validate: each refusal names the sheet, the row and the column",
    fn: async () => {
      const both = ["ONERADO", "DESONERADO"] as const;
      const refusals: [string, FixtureOptions | Buffer, SinapiUf[], readonly ("ONERADO" | "DESONERADO")[], SinapiErrorInfo][] = [
        ["not an xlsx", Buffer.from("hello"), ["SP"], both, { code: "not_xlsx" }],
        ["no Analítico", { omit: ["Analítico"] }, ["SP"], both, { code: "missing_sheet", sheet: "Analítico" }],
        ["no ICD", { omit: ["ICD"] }, ["SP"], both, { code: "missing_sheet", sheet: "ICD" }],
        [
          "CSD before ICD",
          { order: ["Menu", "ISD", "CSD", "ICD", "CCD", "Analítico"] },
          ["SP"],
          both,
          { code: "sheet_order" },
        ],
        ["bad month", { cells: [{ sheet: "ISD", row: 3, column: 2, value: "2026-10" }] }, ["SP"], both, { code: "bad_month", sheet: "ISD", row: 3 }],
        [
          "another month in CCD",
          { cells: [{ sheet: "CCD", row: 3, column: 2, value: "09/2026" }] },
          ["SP"],
          both,
          { code: "month_mismatch", sheet: "CCD", row: 3 },
        ],
        [
          "ICD with the other regime's label",
          { cells: [{ sheet: "ICD", row: 4, column: 5, value: "(SEM DESONERAÇÃO)" }] },
          ["SP"],
          both,
          { code: "bad_label", sheet: "ICD", row: 4, column: 5 },
        ],
        [
          "CSD header changed",
          { cells: [{ sheet: "CSD", row: 10, column: 2, value: "Código" }] },
          ["SP"],
          both,
          { code: "bad_header", sheet: "CSD", row: 10, column: 2 },
        ],
        [
          "CSD cost column of SP not 'Custo (R$)'",
          { cells: [{ sheet: "CSD", row: 10, column: costCol("SP"), value: "%AS" }] },
          ["SP"],
          both,
          { code: "bad_header", sheet: "CSD", row: 10, column: costCol("SP") },
        ],
        [
          "no SP column",
          { ufs: SINAPI_UFS.filter((u) => u !== "SP") },
          ["SP"],
          both,
          { code: "missing_uf", sheet: "ISD", uf: "SP" },
        ],
        [
          "no SP column, payroll relief only: ISD is not asked",
          { ufs: SINAPI_UFS.filter((u) => u !== "SP") },
          ["SP"],
          ["DESONERADO"],
          { code: "missing_uf", sheet: "ICD", uf: "SP" },
        ],
        [
          "Analítico line before any head",
          { cells: [{ sheet: "Analítico", row: 11, column: 3, value: "INSUMO" }, { sheet: "Analítico", row: 11, column: 4, value: 1001 }, { sheet: "Analítico", row: 11, column: 7, value: 1 }] },
          ["SP"],
          both,
          { code: "item_before_head", sheet: "Analítico", row: 11 },
        ],
        [
          "Analítico line under another composition's head",
          { cells: [{ sheet: "Analítico", row: 13, column: 2, value: 2003 }] },
          ["SP"],
          both,
          { code: "item_before_head", sheet: "Analítico", row: 13 },
        ],
        [
          "Analítico coefficient as text",
          { cells: [{ sheet: "Analítico", row: 13, column: 7, value: "abc" }] },
          ["SP"],
          both,
          { code: "bad_cell", sheet: "Analítico", row: 13, column: 7 },
        ],
        [
          "Analítico unknown 'Tipo Item'",
          { cells: [{ sheet: "Analítico", row: 12, column: 3, value: "SERVICO" }] },
          ["SP"],
          both,
          { code: "bad_cell", sheet: "Analítico", row: 12, column: 3 },
        ],
        [
          "Analítico repeated head",
          { cells: [{ sheet: "Analítico", row: 16, column: 2, value: 2001 }] },
          ["SP"],
          both,
          { code: "duplicate_row", sheet: "Analítico", row: 16 },
        ],
      ];
      for (const [label, src, ufs, regimes, info] of refusals) {
        const buf = Buffer.isBuffer(src) ? src : await fixture(src);
        await rejectsWith(validateWorkbook(buf, ufs, regimes), info).catch((e: unknown) => {
          throw new Error(`${label}: ${String(e)}`);
        });
      }
    },
  },
  {
    name: "read: one slice reads every step, with the exact prices, the catalog once and the 13 recipe lines",
    fn: async () => {
      const r = await readAll(await fixture(), startCursor());
      assert.equal(r.slices, 1);
      assert.deepEqual(sortRows(r.prices), sortRows(expectedPrices(PAIRS)));
      assert.deepEqual(sortRows(r.items), sortRows(EXPECTED_ITEMS));
      assert.deepEqual(r.lines, EXPECTED_LINES);
      const price = (uf: string, regime: string, code: string) =>
        r.prices.find((p) => p.uf === uf && p.regime === regime && p.code === code)?.value;
      assert.equal(price("AC", "ONERADO", "1001"), "10.01");
      assert.equal(price("AC", "ONERADO", "1005"), null, "no price in AC: a line with no value");
      assert.equal(price("SP", "ONERADO", "1001"), "35.01");
      assert.equal(price("SP", "DESONERADO", "1001"), "34.76");
      assert.equal(price("SP", "ONERADO", "2001"), "250.10");
      assert.equal(price("SP", "DESONERADO", "2004"), "0.00");
      assert.equal(r.prices.some((p) => p.code === RECIPE_ONLY_INPUT.code), false, "the recipe-only input has no price");
      assert.equal(r.lines[4].coefficient, "1.0912345");
      assert.deepEqual(r.cursors[0].at, r.cursors[0].steps.length);
    },
  },
  {
    name: "read: a slow sink (the database) loses no sheet: the guard holds the zip parser back",
    fn: async () => {
      // Without the guard, unzipper ends the zip while the reader waits on the sink, and the slice fails with
      // missing_sheet on CSD (10 runs in 10 at 20 ms, 8 in 10 at 5 ms, before the fix).
      for (const [sinkDelayMs, batchRows] of [[50, 1000], [20, 2], [5, 1]] as const) {
        const r = await readAll(await fixture(), startCursor(), { sinkDelayMs, batchRows });
        assert.equal(r.slices, 1, `${sinkDelayMs} ms, ${batchRows} rows`);
        assert.deepEqual(sortRows(r.prices), sortRows(expectedPrices(PAIRS)));
        assert.deepEqual(sortRows(r.items), sortRows(EXPECTED_ITEMS));
        assert.deepEqual(r.lines, EXPECTED_LINES);
      }
    },
  },
  {
    name: "steps: catalog on the first sheet of each kind; without catalog, only prices and no Analítico",
    fn: async () => {
      assert.deepEqual(buildSteps(["DESONERADO", "ONERADO"], true), [
        { kind: "INPUT", sheet: "ISD", regime: "ONERADO", catalog: true },
        { kind: "INPUT", sheet: "ICD", regime: "DESONERADO", catalog: false },
        { kind: "COMPOSITION", sheet: "CSD", regime: "ONERADO", catalog: true },
        { kind: "COMPOSITION", sheet: "CCD", regime: "DESONERADO", catalog: false },
        { kind: "RECIPE", sheet: "Analítico" },
      ]);
      assert.deepEqual(buildSteps(["DESONERADO"], true), [
        { kind: "INPUT", sheet: "ICD", regime: "DESONERADO", catalog: true },
        { kind: "COMPOSITION", sheet: "CCD", regime: "DESONERADO", catalog: true },
        { kind: "RECIPE", sheet: "Analítico" },
      ]);
      assert.deepEqual(pairsOf(["SP", "AC"], ["DESONERADO", "ONERADO"]), [
        { uf: "AC", regime: "ONERADO" },
        { uf: "AC", regime: "DESONERADO" },
        { uf: "SP", regime: "ONERADO" },
        { uf: "SP", regime: "DESONERADO" },
      ]);
      const r = await readAll(await fixture(), startCursor(false));
      assert.deepEqual(r.items, []);
      assert.deepEqual(r.lines, []);
      assert.deepEqual(sortRows(r.prices), sortRows(expectedPrices(PAIRS)));
      const des: SinapiTablePair[] = [{ uf: "RJ", regime: "DESONERADO", tableId: "t-rj-d" }];
      const d = await readAll(await fixture(), startCursor(true, des));
      assert.deepEqual(sortRows(d.items), sortRows(EXPECTED_ITEMS));
      assert.equal(d.prices.find((p) => p.code === "1001")?.value, "27.76");
    },
  },
  {
    name: "read: stopping after 1, 2, 3, 5 and 8 rows and resuming from the cursor gives the same rows as one slice",
    fn: async () => {
      const whole = await readAll(await fixture(), startCursor());
      for (const stopAfter of [1, 2, 3, 5, 8]) {
        for (const batchRows of [1, 2, 1000]) {
          const r = await readAll(await fixture(), startCursor(), { stopAfter, batchRows });
          assert.ok(r.slices > 1, `stopAfter ${stopAfter}: more than one slice`);
          assert.deepEqual(sortRows(r.prices), sortRows(whole.prices), `prices, stopAfter ${stopAfter}`);
          assert.deepEqual(sortRows(r.items), sortRows(whole.items), `items, stopAfter ${stopAfter}`);
          assert.deepEqual(r.lines, whole.lines, `lines, stopAfter ${stopAfter}`);
          for (let i = 1; i < r.cursors.length; i++) {
            const [a, b] = [r.cursors[i - 1], r.cursors[i]];
            assert.ok(b.at > a.at || (b.at === a.at && b.row > a.row), "every slice moves");
          }
          for (const b of r.batches) assert.ok(b.toRow - b.fromRow + 1 <= batchRows, "a batch never passes batchRows");
        }
      }
    },
  },
  {
    name: "read: stopping in the middle with the trap armed never reaches tmp.file",
    fn: async () => {
      const before = trap.calls;
      const r = await readSlice({
        bytes: await fixture(),
        cursor: startCursor(),
        known: { INPUT: new Set(), COMPOSITION: new Set() },
        sink: async () => {},
        stop: () => true,
      });
      assert.equal(r.done, false);
      assert.deepEqual([r.cursor.at, r.cursor.row], [0, 11]);
      assert.equal(trap.calls, before);
    },
  },
  {
    name: "read: a bad cell is an error with the sheet, row and column; a state not chosen is never read",
    fn: async () => {
      const bad: [FixtureOptions, SinapiErrorInfo][] = [
        [{ cells: [{ sheet: "ISD", row: 13, column: inputCol("SP"), value: "abc" }] }, { code: "bad_cell", sheet: "ISD", row: 13, column: inputCol("SP") }],
        [{ cells: [{ sheet: "ICD", row: 12, column: inputCol("SP"), value: -1 }] }, { code: "bad_cell", sheet: "ICD", row: 12, column: inputCol("SP") }],
        [{ cells: [{ sheet: "CSD", row: 14, column: costCol("SP"), value: null }] }, { code: "bad_cell", sheet: "CSD", row: 14, column: costCol("SP") }],
        [{ cells: [{ sheet: "ISD", row: 15, column: 2, value: "x" }] }, { code: "bad_cell", sheet: "ISD", row: 15, column: 2 }],
        [{ cells: [{ sheet: "CSD", row: 12, column: 3, value: null }] }, { code: "bad_cell", sheet: "CSD", row: 12, column: 3 }],
      ];
      for (const [opts, info] of bad) await rejectsWith(readAll(await fixture(opts), startCursor()), info);
      const junk = await readAll(
        await fixture({ cells: [{ sheet: "ISD", row: 13, column: inputCol("RJ"), value: "abc" }] }),
        startCursor(),
      );
      assert.equal(junk.prices.length, expectedPrices(PAIRS).length);
    },
  },
  {
    name: "read: a repeated code is duplicate_row, inside the slice and against the catalog already written",
    fn: async () => {
      await rejectsWith(
        readAll(await fixture({ cells: [{ sheet: "ISD", row: 12, column: 2, value: 1001 }] }), startCursor()),
        { code: "duplicate_row", sheet: "ISD", row: 12 },
      );
      await rejectsWith(
        readAll(await fixture(), startCursor(), { known: { INPUT: new Set(["1003"]), COMPOSITION: new Set() } }),
        { code: "duplicate_row", sheet: "ISD", row: 13 },
      );
    },
  },
  {
    name: "read: the state columns come from the header (states in reverse order give the same prices)",
    fn: async () => {
      const reversed = await readAll(await fixture({ ufs: [...SINAPI_UFS].reverse() }), startCursor());
      assert.deepEqual(sortRows(reversed.prices), sortRows(expectedPrices(PAIRS)));
    },
  },
  {
    name: "read: a sheet of another month than the cursor's is month_mismatch",
    fn: async () => {
      await rejectsWith(readAll(await fixture(), { ...startCursor(), month: "2026-09" }), {
        code: "month_mismatch",
        sheet: "ISD",
        row: 3,
      });
    },
  },
  {
    name: "cursor and error: the round trip through JSON; anything else is refused; progress",
    fn: () => {
      const c = startCursor();
      assert.deepEqual(parseCursor(JSON.parse(JSON.stringify(c))), c);
      assert.equal(parseCursor({ ...c, v: 2 }), null);
      assert.equal(parseCursor({ ...c, at: c.steps.length + 1 }), null);
      assert.equal(parseCursor({ ...c, pairs: [{ uf: "XX", regime: "ONERADO", tableId: "t" }] }), null);
      assert.equal(parseCursor("garbage"), null);
      assert.deepEqual(parseSinapiError({ code: "bad_cell", sheet: "ISD", row: 13, column: 31 }), {
        code: "bad_cell",
        sheet: "ISD",
        row: 13,
        column: 31,
      });
      assert.equal(parseSinapiError({ code: "nope" }), null);
      assert.equal(progressOf(null), null);
      assert.deepEqual(progressOf({ ...c, at: 2, row: 120 }), { step: 3, steps: 5, sheet: "CSD", row: 120 });
      assert.deepEqual(progressOf({ ...c, at: 5, row: 0 }), { step: 5, steps: 5, sheet: null, row: 0 });
    },
  },
  {
    name: "upload: the declared type, and the states and regimes marked (known, canonical order, no repeats)",
    fn: () => {
      assert.equal(acceptedSinapiType({ type: XLSX_MIME, name: "tabela.bin" }), true);
      assert.equal(acceptedSinapiType({ type: "", name: "SINAPI_2026_10.XLSX" }), true);
      assert.equal(acceptedSinapiType({ type: "application/octet-stream", name: "a.xlsx" }), true);
      assert.equal(acceptedSinapiType({ type: "application/octet-stream", name: "a.xls" }), false);
      assert.equal(acceptedSinapiType({ type: "", name: "a.xlsx.exe" }), false);
      assert.equal(acceptedSinapiType({ type: "application/vnd.ms-excel", name: "a.xlsx" }), false);
      assert.equal(acceptedSinapiType({ type: "text/html", name: "a.xlsx" }), false);
      assert.deepEqual(markedUfs(["SP", "AC", "SP"]), ["AC", "SP"]);
      assert.equal(markedUfs([]), null);
      assert.equal(markedUfs(["SP", "XX"]), null);
      assert.equal(markedUfs(["sp"]), null);
      assert.deepEqual(markedRegimes(["DESONERADO", "ONERADO"]), ["ONERADO", "DESONERADO"]);
      assert.equal(markedRegimes(["ONERADO", "OUTRO"]), null);
      assert.equal(markedRegimes([]), null);
    },
  },
  {
    name: "budget code: 4 digits and the two-digit year; past 9999 it just grows",
    fn: () => {
      assert.equal(budgetCode(1, 2026), "0001/26");
      assert.equal(budgetCode(12, 2027), "0012/27");
      assert.equal(budgetCode(9999, 2026), "9999/26");
      assert.equal(budgetCode(10000, 2026), "10000/26");
    },
  },
  {
    name: "budget header: BDI 0–100 and taxes 0–50, two decimals at most, kept as text for the Decimal",
    fn: () => {
      const base = { title: "Casa", bdi: 25, tax: 8.65 };
      const ok = (v: object) => budgetHeaderSchema.safeParse({ ...base, ...v });
      assert.equal(BUDGET_BDI_MAX, 100);
      assert.equal(BUDGET_TAX_MAX, 50);
      assert.deepEqual([ok({}).data?.bdi, ok({}).data?.tax], ["25.00", "8.65"]);
      assert.equal(ok({ bdi: 0, tax: 0 }).success, true);
      assert.equal(ok({ bdi: 100 }).data?.bdi, "100.00");
      assert.equal(ok({ tax: 50 }).data?.tax, "50.00");
      assert.equal(ok({ tax: 50.01 }).success, false, "taxes above 50% are refused");
      assert.equal(ok({ tax: 100 }).success, false, "100% of taxes would divide by zero");
      assert.equal(ok({ bdi: 100.01 }).success, false);
      assert.equal(ok({ bdi: -0.01 }).success, false);
      assert.equal(ok({ tax: 8.655 }).success, false, "three decimals are refused, never rounded in silence");
      assert.equal(ok({ bdi: 0.1 + 0.2 }).data?.bdi, "0.30", "float noise is not a third decimal");
      assert.equal(ok({ bdi: Number.NaN }).success, false);
      assert.equal(ok({ bdi: Number.POSITIVE_INFINITY }).success, false);
      assert.equal(ok({ bdi: "25" }).success, false, "a number, never a string");
      assert.deepEqual(budgetDefaultsSchema.parse({ bdi: 22.5, tax: 0 }), { bdi: "22.50", tax: "0.00" });
      assert.equal(budgetDefaultsSchema.safeParse({ bdi: 22.5, tax: 51 }).success, false);
    },
  },
  {
    name: "budget header: the title, the client (empty is null) and the CRM link; a new budget needs its table",
    fn: () => {
      const h = budgetHeaderSchema.parse({
        title: "  Casa térrea  ",
        clientName: "   ",
        companyId: "",
        bdi: 0,
        tax: 0,
      });
      assert.deepEqual(
        [h.title, h.clientName, h.opportunityId, h.companyId, h.contactId],
        ["Casa térrea", null, null, null, null],
      );
      assert.equal(budgetHeaderSchema.safeParse({ title: "  ", bdi: 0, tax: 0 }).success, false, "a title is required");
      assert.equal(budgetHeaderSchema.safeParse({ title: "x".repeat(161), bdi: 0, tax: 0 }).success, false);
      assert.equal(budgetHeaderSchema.safeParse({ title: "x".repeat(160), bdi: 0, tax: 0 }).success, true);
      const long = { title: "x", bdi: 0, tax: 0 };
      assert.equal(budgetHeaderSchema.safeParse({ ...long, clientName: "y".repeat(161) }).success, false);
      assert.equal(budgetHeaderSchema.safeParse({ ...long, companyId: "c".repeat(65) }).success, false);
      assert.equal(hasCrmLink(h), false);
      assert.equal(hasCrmLink({ ...h, contactId: "c1" }), true);
      assert.equal(hasCrmLink({ ...h, opportunityId: "o1" }), true);
      assert.equal(newBudgetSchema.safeParse({ title: "x", bdi: 0, tax: 0 }).success, false, "the table is required");
      assert.equal(newBudgetSchema.parse({ title: "x", bdi: 0, tax: 0, sinapiTableId: " t1 " }).sinapiTableId, "t1");
    },
  },
];

async function main() {
  for (const c of cases) {
    try {
      await c.fn();
    } catch (e) {
      console.error(`  ✗ ${c.name}`);
      const cause = e instanceof Error ? e.cause : undefined;
      if (cause) console.error("    cause:", cause);
      throw e;
    }
    console.log(`  ✓ ${c.name}`);
  }
  assert.equal(trap.calls, trap.expected, "tmp.file was reached outside the case that reads without the reordering");
  console.log(
    `\n✅ Orçamentos (leitura do SINAPI e regras do orçamento): ${cases.length} checks passed, ` +
      "tmp.file never reached by the reader.",
  );
}

main().catch((e: unknown) => {
  console.error(e);
  process.exit(1);
});
