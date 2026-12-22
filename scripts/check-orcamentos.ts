/**
 * Self-check of the SINAPI reading (Orçamentos 7b-2), with no database, network or `.env`: the cell parser
 * (src/lib/sinapi/layout.ts), the zip reordering (zip-order.ts), the steps and the cursor (cursor.ts), and the check
 * and the slices over a synthetic workbook in the Caixa's layout (read.ts, scripts/lib/sinapi-fixture.ts), and the
 * pure parts of the upload (upload.ts); the pure rules of the budget header and nodes (src/lib/budget/rules.ts: the
 * code, BDI and taxes, the client, quantities and free items); the budget engine (src/lib/budget/engine.ts); and the
 * outline numbers and the lines of a generated proposal (src/lib/budget/outline.ts, proposal-lines.ts; plan 7d); and
 * the schedule an approved version makes for an obra (src/lib/budget/obra-schedule.ts; plan 7e).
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
import { Prisma } from "@prisma/client";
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
  BUDGET_INPUTS_FIRST,
  BUDGET_MAX_NODES,
  BUDGET_TAX_MAX,
  approvalBlockers,
  budgetCode,
  catalogChanges,
  budgetDefaultsSchema,
  budgetHeaderSchema,
  formatInputQuantity,
  freeItemSchema,
  groupSchema,
  hasCrmLink,
  initiallyCollapsed,
  inputCodeSchema,
  inputPriceSchema,
  isBlocked,
  newBudgetSchema,
  nodeEditSchema,
  searchWords,
  serviceSchema,
  splitAdjustments,
  tableNotice,
  versionParam,
  visibleInputs,
  type BlockerNode,
  type CatalogLine,
} from "../src/lib/budget/rules";
import {
  D,
  MAX_TOTAL,
  MAX_UNIT,
  TooLarge,
  compositionCost,
  explode,
  fits,
  inputCost,
  lineMoney,
  money,
  priceBook,
  rollUp,
  summary,
  toD,
  touchedBy,
  type MoneyNode,
  type PriceBook,
} from "../src/lib/budget/engine";
import { inputList } from "../src/lib/budget/inputs";
import { outline } from "../src/lib/budget/outline";
import {
  ProposalMismatch,
  aiStageItems,
  proposalLines,
  type LineNode,
} from "../src/lib/budget/proposal-lines";
import {
  ScheduleMismatch,
  budgetSchedule,
  cutName,
  isScheduleLevel,
  scheduleLevels,
  scheduleName,
  type ScheduleSourceNode,
} from "../src/lib/budget/obra-schedule";
import { ACTIVITY_NAME_MAX, SCHEDULE_MAX_ITEMS } from "../src/lib/obras/schedule";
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
  compositionCost as fixtureCompositionCost,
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
      value: fixtureCompositionCost(c.code, p.uf, p.regime).toFixed(2),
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

type RecipeSpec = Record<string, ["INPUT" | "COMPOSITION", string, string][]>;

/** A price book for the engine cases, from plain strings, through the engine's own border (priceBook), like the rows
 *  pricing.ts reads. */
function book(v: {
  recipes?: RecipeSpec;
  inputs?: Record<string, string | null>;
  comps?: Record<string, string>;
  adjusted?: Record<string, string>;
}): PriceBook {
  return priceBook({
    recipes: Object.entries(v.recipes ?? {}).flatMap(([compositionCode, lines]) =>
      lines.map(([kind, itemCode, coefficient]) => ({ compositionCode, kind, itemCode, coefficient })),
    ),
    inputPrices: Object.entries(v.inputs ?? {}).map(([code, value]) => ({ code, value })),
    compositionCosts: Object.entries(v.comps ?? {}).map(([code, value]) => ({ code, value })),
    adjusted: Object.entries(v.adjusted ?? {}).map(([code, price]) => ({ code, price })),
  });
}

/** P → Q (2,5) and x (0,1234567); Q → R (0,3) and x (1,5); R → x (0,0000001) and y (4). */
const THREE_LEVELS: RecipeSpec = {
  P: [
    ["COMPOSITION", "Q", "2.5"],
    ["INPUT", "x", "0.1234567"],
  ],
  Q: [
    ["COMPOSITION", "R", "0.3"],
    ["INPUT", "x", "1.5"],
  ],
  R: [
    ["INPUT", "x", "0.0000001"],
    ["INPUT", "y", "4"],
  ],
};

// Plan 7d: a tree in depth-first order (getBudgetTree's), with money as text.
const LINES_TREE: LineNode[] = [
  { id: "f", parentId: null, depth: 1, kind: "GROUP", name: "Fundação", unit: null, quantity: null, unitPrice: null, totalPrice: "1300.00" },
  { id: "e", parentId: "f", depth: 2, kind: "GROUP", name: "Estrutura", unit: null, quantity: null, unitPrice: null, totalPrice: "1000.00" },
  { id: "c", parentId: "e", depth: 3, kind: "COMPOSITION", name: "CONCRETO", unit: "M3", quantity: "1.500", unitPrice: "400.00", totalPrice: "600.00" },
  { id: "p", parentId: "e", depth: 3, kind: "FREE", name: "Projeto", unit: "un", quantity: "1.000", unitPrice: "400.00", totalPrice: "400.00" },
  { id: "m", parentId: "f", depth: 2, kind: "FREE", name: "Mobilização", unit: "un", quantity: "3.000", unitPrice: "100.00", totalPrice: "300.00" },
  { id: "a", parentId: null, depth: 1, kind: "GROUP", name: "Acabamento", unit: null, quantity: null, unitPrice: null, totalPrice: "152.34" },
  { id: "t", parentId: "a", depth: 2, kind: "FREE", name: "Pintura", unit: "m2", quantity: "12.345", unitPrice: "12.34", totalPrice: "152.34" },
];

// ---- cases -----------------------------------------------------------------------------------------------------
// Plan 7e: an approved version's nodes, OUT of order on purpose (the function orders by depth-first and position),
// money as text. Costs: CONCRETO 600.00 + Projeto 400.00 = Estrutura 1000.00; + Mobilização 300.00 = Fundação
// 1300.00; SERVENTE 0.00 (rounded) = Acabamento 0.00; the version 1300.00.
const OBRA_TREE: ScheduleSourceNode[] = [
  { id: "t", parentId: "a", position: 1, depth: 2, kind: "INPUT", code: "88316", name: "SERVENTE", totalCost: "0.00" },
  { id: "p", parentId: "e", position: 2, depth: 3, kind: "FREE", code: null, name: "Projeto", totalCost: "400.00" },
  { id: "a", parentId: null, position: 2, depth: 1, kind: "GROUP", code: null, name: "Acabamento", totalCost: "0.00" },
  { id: "c", parentId: "e", position: 1, depth: 3, kind: "COMPOSITION", code: "100564", name: "CONCRETO", totalCost: "600.00" },
  { id: "m", parentId: "f", position: 2, depth: 2, kind: "FREE", code: null, name: "Mobilização", totalCost: "300.00" },
  { id: "e", parentId: "f", position: 1, depth: 2, kind: "GROUP", code: null, name: "Estrutura", totalCost: "1000.00" },
  { id: "f", parentId: null, position: 1, depth: 1, kind: "GROUP", code: null, name: "Fundação", totalCost: "1300.00" },
];
const item = (key: string, parentKey: string | null, depth: number, position: number, name: string, budget: string | null) => ({
  key,
  parentKey,
  depth,
  position,
  name,
  budget,
});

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
  {
    name: "budget engine: explode multiplies the coefficients down three levels, never rounding; a cycle or no recipe is null",
    fn: () => {
      const b = book({ recipes: { ...THREE_LEVELS, S: [["COMPOSITION", "T", "1"]], T: [["COMPOSITION", "S", "1"]] } });
      const p = explode(b, "P");
      assert.ok(p);
      assert.equal(p.get("x")?.toString(), "3.873456775", "0,1234567 + 2,5 × (1,5 + 0,3 × 0,0000001)");
      assert.equal(p.get("y")?.toString(), "3", "2,5 × 0,3 × 4");
      assert.equal(explode(b, "S"), null, "S → T → S is a cycle: null, never a loop");
      assert.equal(explode(b, "Z"), null, "a composition without a recipe");
      assert.equal(explode(book({ recipes: { P: [["COMPOSITION", "Z", "1"]] } }), "P"), null, "a child without a recipe");
    },
  },
  {
    name: "budget engine: a published composition plus its adjusted inputs; 60 digits keep the cent (1,00, not 1,01)",
    fn: () => {
      const base = { recipes: THREE_LEVELS, inputs: { x: "10.00", y: "20.00" }, comps: { P: "100.00", Q: "5", R: "1" } };
      assert.equal(compositionCost(book(base), "P")?.toString(), "100", "no adjustment: the published cost");
      assert.equal(compositionCost(book({ comps: { L: "7.50" } }), "L")?.toString(), "7.5", "no adjustment, no recipe needed");
      const adjusted = compositionCost(book({ ...base, adjusted: { x: "12.00" } }), "P");
      assert.equal(adjusted?.toString(), "107.74691355", "100 + 3,873456775 × (12 − 10), not rounded");
      assert.equal(money(adjusted!).toFixed(2), "107.75");
      // Plan 7c-2, "O caso de precisão do P2": the exact value is 1,00499999999999999999997. The values come as the
      // database gives them, Prisma.Decimal with 20 digits: priceBook converts them at the border (the auditor's B3).
      const db = (s: string) => new Prisma.Decimal(s);
      const precise = compositionCost(
        priceBook({
          recipes: [
            { compositionCode: "A", kind: "COMPOSITION", itemCode: "B", coefficient: db("1.3244467") },
            { compositionCode: "B", kind: "COMPOSITION", itemCode: "C", coefficient: db("0.0028147") },
            { compositionCode: "C", kind: "INPUT", itemCode: "X", coefficient: db("0.7410113") },
          ],
          inputPrices: [{ code: "X", value: db("10.00") }],
          compositionCosts: [
            { code: "A", value: db("1.00") },
            { code: "B", value: db("5.00") },
            { code: "C", value: db("5.00") },
          ],
          adjusted: [{ code: "X", price: db("11.81") }],
        }),
        "A",
      );
      assert.equal(precise?.toString(), "1.00499999999999999999997");
      assert.equal(money(precise!).toFixed(2), "1.00", "with 20 digits this would be 1,01");
      assert.equal(new D("0.1").precision(), 1);
      assert.equal(D.precision, 60);
    },
  },
  {
    name: "budget engine: 'sem custo' by the recipe, recursively; a missing price keeps it null; cycles are null; base 0",
    fn: () => {
      const recipes: RecipeSpec = {
        ...THREE_LEVELS,
        N: [["INPUT", "x", "2"], ["COMPOSITION", "P", "0.5"], ["COMPOSITION", "M", "1"]],
        M: [["INPUT", "y", "3"]],
        U: [["INPUT", "nopr", "1"]],
        C1: [["COMPOSITION", "C2", "1"]],
        C2: [["COMPOSITION", "C1", "1"]],
        S: [["COMPOSITION", "T", "1"]],
        T: [["COMPOSITION", "S", "1"]],
        G: [["INPUT", "semcaixa", "2"]],
      };
      const comps = { P: "100.00", Q: "5", R: "1", N: "0", M: "0", U: "0", C1: "0", C2: "0", S: "10.00", T: "10.00", G: "50.00" };
      const inputs = { x: "10.00", y: "20.00", nopr: null, semcaixa: null };
      assert.equal(compositionCost(book({ recipes, comps, inputs }), "N")?.toString(), "130", "2 × 10 + 0,5 × 100 + 3 × 20");
      const adj = book({ recipes, comps, inputs, adjusted: { x: "12.00" } });
      assert.equal(compositionCost(adj, "N")?.toString(), "137.873456775", "the child P with its adjustment");
      assert.equal(compositionCost(adj, "U"), null, "an input without price: still 'sem custo'");
      assert.equal(compositionCost(book({ recipes, comps, inputs, adjusted: { nopr: "5" } }), "U")?.toString(), "5");
      assert.equal(compositionCost(adj, "C1"), null, "a cycle between 'sem custo' compositions");
      assert.equal(compositionCost(adj, "S"), null, "a cycle in a published one, once it is exploded (P3)");
      // The base 0 (Q6): the adjusted input without a Caixa price counts its whole price; measured 0 times in SP.
      assert.equal(compositionCost(book({ recipes, comps, inputs, adjusted: { semcaixa: "3" } }), "G")?.toString(), "56");
      assert.equal(compositionCost(adj, "NOPE"), null, "not in the table");
    },
  },
  {
    name: "budget engine: input cost; a line to the cent (PU 4 × CU at BDI 100 and taxes 50); too_large past the column",
    fn: () => {
      const b = book({ inputs: { x: "10.00", nopr: null }, adjusted: { x: "12.00" } });
      assert.equal(inputCost(b, "x")?.toString(), "12");
      assert.equal(inputCost(book({ inputs: { x: "10.00" } }), "x")?.toString(), "10");
      assert.equal(inputCost(b, "nopr"), null);
      assert.equal(inputCost(b, "absent"), null);
      const s1 = lineMoney(toD("2.5"), toD("107.75"), toD("25"), toD("8.65"));
      assert.deepEqual(
        [s1.unitPrice?.toFixed(2), s1.totalCost.toFixed(2), s1.totalPrice.toFixed(2)],
        ["147.44", "269.38", "368.60"],
        "PU = round(107,75 × 1,25 ÷ 0,9135); cost round(269,375) half up",
      );
      const four = lineMoney(toD("1"), toD("10.00"), toD("100"), toD("50"));
      assert.equal(four.unitPrice?.toFixed(2), "40.00");
      const none = lineMoney(toD("3"), null, toD("25"), toD("8.65"));
      assert.deepEqual([none.unitPrice, none.totalCost.toFixed(2), none.totalPrice.toFixed(2)], [null, "0.00", "0.00"]);
      assert.equal(fits(MAX_UNIT, MAX_UNIT), true);
      assert.equal(fits(MAX_UNIT.plus("0.01"), MAX_UNIT), false);
      assert.equal(fits(MAX_TOTAL, MAX_TOTAL), true);
      assert.equal(fits(MAX_TOTAL.plus("0.01"), MAX_TOTAL), false);
      assert.doesNotThrow(() => lineMoney(toD("1"), MAX_UNIT, toD("0"), toD("0")));
      assert.throws(() => lineMoney(toD("1"), MAX_UNIT.plus("0.01"), toD("0"), toD("0")), TooLarge);
      assert.throws(() => lineMoney(toD("100.001"), MAX_UNIT, toD("0"), toD("0")), TooLarge, "the line's total past (16,2)");
    },
  },
  {
    name: "budget engine: roll-up from the stored costs; lines without cost add 0 and count apart; the summary",
    fn: () => {
      const n = (id: string, parentId: string | null, kind: MoneyNode["kind"], quantity?: string, unitCost?: string | null) => ({
        id,
        parentId,
        kind,
        quantity: quantity === undefined ? null : toD(quantity),
        unitCost: unitCost === undefined || unitCost === null ? null : toD(unitCost),
      });
      const nodes: MoneyNode[] = [
        n("G1", null, "GROUP"),
        n("G2", "G1", "GROUP"),
        n("S1", "G2", "COMPOSITION", "2.5", "107.75"),
        n("S2", "G2", "INPUT", "1", null),
        n("S3", "G1", "COMPOSITION", "3", "10.00"),
        n("F", "G1", "FREE", "1", "0"),
      ];
      const r = rollUp(nodes, toD("25"), toD("8.65"));
      const show = (id: string) => {
        const m = r.byId.get(id)!;
        return [m.totalCost.toFixed(2), m.totalPrice.toFixed(2), m.noCost];
      };
      assert.deepEqual(show("G2"), ["269.38", "368.60", 1]);
      assert.deepEqual(show("G1"), ["299.38", "409.64", 1], "S1 + S3; S2 out of the total; F at 0 is not 'sem custo'");
      assert.deepEqual(show("S2"), ["0.00", "0.00", 1]);
      assert.deepEqual([r.totalCost.toFixed(2), r.totalPrice.toFixed(2), r.noCost], ["299.38", "409.64", 1]);
      const s = summary(r.totalCost, r.totalPrice, toD("8.65"));
      assert.deepEqual([s.taxes.toFixed(2), s.bdi.toFixed(2)], ["35.43", "74.83"], "taxes round(409,64 × 8,65%); BDI the rest");
      // 100 × MAX_UNIT = 99.999.999.999.999,00 fits; + 1,00 = 100.000.000.000.000,00 does not (the auditor's B1).
      const big = [n("G", null, "GROUP"), n("a", "G", "FREE", "100", MAX_UNIT.toFixed(2)), n("b", "G", "FREE", "1", "1.00")];
      assert.throws(() => rollUp(big, toD("0"), toD("0")), TooLarge, "a group past (16,2)");
    },
  },
  {
    name: "budget engine: an adjusted input touches the compositions whose exploded recipe has it, and those it cannot explode",
    fn: () => {
      const b = book({
        recipes: { ...THREE_LEVELS, S: [["COMPOSITION", "T", "1"]], T: [["COMPOSITION", "S", "1"]], W: [["INPUT", "z", "1"]] },
      });
      assert.equal(touchedBy(b, "P", "y"), true, "y three levels down (P → Q → R → y)");
      assert.equal(touchedBy(b, "R", "x"), true);
      assert.equal(touchedBy(b, "W", "x"), false);
      assert.equal(touchedBy(b, "P", "z"), false);
      // Plan 7c-3a, D3: with an adjustment, a composition that does not explode is null (P3 of 7c-2): it is touched,
      // so adding it after the adjustment and repricing it give the same cost.
      assert.equal(touchedBy(b, "S", "x"), true, "a cycle");
      assert.equal(touchedBy(b, "NOREC", "x"), true, "no recipe");
    },
  },
  {
    name: "budget input list: the exploded recipes and the direct inputs summed; without price first, then by value and code",
    fn: () => {
      const b = book({
        recipes: { ...THREE_LEVELS, M: [["INPUT", "w", "2"]], S: [["COMPOSITION", "T", "1"]], T: [["COMPOSITION", "S", "1"]] },
        inputs: { x: "10.00", y: "20.00", w: null, u: "5.00", t: "10.00", v: "1.00" },
        adjusted: { x: "12.00", v: "2.00" },
      });
      const line = (kind: "COMPOSITION" | "INPUT", code: string, quantity: string) => ({ kind, code, quantity: toD(quantity) });
      const list = inputList(b, [
        line("COMPOSITION", "P", "2"), // x 3,873456775 × 2 and y 3 × 2
        line("INPUT", "x", "1"),
        line("INPUT", "u", "4"),
        line("INPUT", "t", "2"),
        line("COMPOSITION", "M", "1"), // w 2, without a price
        line("COMPOSITION", "S", "1"), // a cycle: left out, counted
      ]);
      assert.deepEqual(
        list.rows.map((r) => [r.code, r.quantity, r.caixa, r.price, r.adjusted, r.value]),
        [
          ["w", "2", null, null, false, null],
          ["y", "6", "20.00", "20.00", false, "120.00"],
          ["x", "8.74691355", "10.00", "12.00", true, "104.96"], // 8,74691355 × 12 = 104,9629626
          ["t", "2", "10.00", "10.00", false, "20.00"], // ties with u: by code
          ["u", "4", "5.00", "5.00", false, "20.00"],
          ["v", "0", "1.00", "2.00", true, "0.00"], // adjusted, no line uses it: shown
        ],
      );
      assert.equal(list.unexploded, 1);
      assert.deepEqual(inputList(book({}), []), { rows: [], unexploded: 0 });
    },
  },
  {
    name: "budget rules: the adjusted price (above 0, 2 places, up to 999.999.999,99) and the input code",
    fn: () => {
      const p = (v: object) => inputPriceSchema.safeParse({ code: "1001", price: 12.5, ...v });
      assert.deepEqual(p({}).data, { code: "1001", price: "12.50" });
      assert.equal(p({ price: 0 }).success, false, "0 is refused: a missing price stays missing");
      assert.equal(p({ price: -1 }).success, false);
      assert.equal(p({ price: 0.001 }).success, false, "three places are refused");
      assert.equal(p({ price: 0.01 }).data?.price, "0.01");
      assert.equal(p({ price: 999_999_999.99 }).data?.price, "999999999.99");
      assert.equal(p({ price: 1_000_000_000 }).success, false);
      assert.equal(p({ code: "10 01" }).success, false);
      assert.equal(p({ code: "" }).success, false);
      assert.equal(inputCodeSchema.safeParse({ code: " 1001 " }).data?.code, "1001");
      assert.equal(inputCodeSchema.safeParse({ code: "%" }).success, false);
    },
  },
  {
    name: "budget input list on screen: the first 200 in the list's order, every adjusted one, and all on request",
    fn: () => {
      assert.equal(BUDGET_INPUTS_FIRST, 200);
      const rows = Array.from({ length: 205 }, (_, i) => ({ code: String(i), adjusted: i === 203 }));
      const shown = visibleInputs(rows, false);
      assert.equal(shown.length, 201, "the first 200 and the adjusted one past them");
      assert.deepEqual(
        shown.map((r) => r.code),
        [...Array.from({ length: 200 }, (_, i) => String(i)), "203"],
        "in the list's order: an adjusted price (and its way back) is never hidden",
      );
      assert.equal(visibleInputs(rows, true).length, 205, "all on request");
      assert.deepEqual(visibleInputs(rows.slice(0, 10), false), rows.slice(0, 10), "under the cut, all of them");
    },
  },
  {
    name: "budget rules: the nodes (quantity above 0 with 3 places and its cap, the free item's cost, names, codes)",
    fn: () => {
      assert.equal(BUDGET_MAX_NODES, 5000);
      const svc = (v: object) => serviceSchema.safeParse({ parentId: "g1", kind: "COMPOSITION", code: "2001", quantity: 1, ...v });
      assert.equal(svc({}).data?.quantity, "1.000");
      assert.equal(svc({ quantity: 0 }).success, false, "zero is refused");
      assert.equal(svc({ quantity: -1 }).success, false);
      assert.equal(svc({ quantity: 1.0005 }).success, false, "four places are refused");
      assert.equal(svc({ quantity: 0.001 }).data?.quantity, "0.001");
      assert.equal(svc({ quantity: 9_999_999.999 }).data?.quantity, "9999999.999");
      assert.equal(svc({ quantity: 10_000_000 }).success, false);
      assert.equal(svc({ code: "20 01" }).success, false);
      assert.equal(svc({ kind: "FREE" }).success, false, "a free item goes through freeItemSchema");
      const free = (v: object) =>
        freeItemSchema.safeParse({ parentId: "g1", name: "Projeto", unit: "un", unitCost: 0, quantity: 1, ...v });
      assert.equal(free({}).data?.unitCost, "0.00", "0 stays in the draft (Q5)");
      assert.equal(free({ unitCost: -0.01 }).success, false);
      assert.equal(free({ unitCost: 999_999_999.99 }).data?.unitCost, "999999999.99");
      assert.equal(free({ unitCost: 343_065_156.54 }).data?.unitCost, "343065156.54", "decided on the text (B2)");
      assert.equal(free({ unitCost: 1.005 }).success, false, "three places in a cost are refused");
      assert.equal(free({ unitCost: 1_000_000_000 }).success, false);
      assert.equal(free({ name: " " }).success, false);
      assert.equal(free({ unit: "x".repeat(21) }).success, false);
      assert.equal(groupSchema.safeParse({ parentId: null, name: "x".repeat(161) }).success, false);
      assert.equal(groupSchema.parse({ parentId: "", name: " Fundação " }).parentId, null);
      assert.equal(nodeEditSchema.safeParse({}).success, false, "an edit changes something");
      assert.equal(nodeEditSchema.parse({ quantity: 2 }).quantity, "2.000");
    },
  },
  {
    name: "budget search term: no accents, lower case, at most 100 characters and 6 words; empty is null",
    fn: () => {
      assert.deepEqual(searchWords("  ESCAVAÇÃO   Manual "), ["escavacao", "manual"]);
      assert.deepEqual(searchWords("a b c d e f g h"), ["a", "b", "c", "d", "e", "f"]);
      assert.equal(searchWords("x".repeat(150))?.[0].length, 100);
      assert.equal(searchWords("   "), null);
      assert.deepEqual(searchWords("50%_\\"), ["50%_\\"], "the wildcards are escaped in the query, not dropped here");
    },
  },
  {
    name: "budget build: up to 500 lines it opens all open; at 501 the level-1 stages open folded (plan D9)",
    fn: () => {
      // Two stages, a sub-stage in the first and services after them: the lines a version holds, in the tree's order.
      const lines = (n: number) => [
        { id: "s1", depth: 1, kind: "GROUP" },
        { id: "s1.1", depth: 2, kind: "GROUP" },
        { id: "s2", depth: 1, kind: "GROUP" },
        ...Array.from({ length: n - 3 }, (_, i) => ({ id: `l${i}`, depth: 3, kind: "COMPOSITION" })),
      ];
      assert.deepEqual(initiallyCollapsed(lines(500)), []);
      assert.deepEqual(initiallyCollapsed(lines(501)), ["s1", "s2"], "only level 1: the sub-stage opens with its stage");
      assert.deepEqual(initiallyCollapsed([]), []);
    },
  },
  {
    name: "budget approval: the blockers (no service, 'sem custo', 'não encontrado', free item at 0, the empty stage)",
    fn: () => {
      let id = 0;
      const node = (
        parentId: string | null,
        position: number,
        kind: BlockerNode["kind"],
        name: string,
        v: Partial<BlockerNode> = {},
      ): BlockerNode => ({
        id: `n${++id}`,
        parentId,
        position,
        kind,
        name,
        unitCost: kind === "GROUP" ? null : "10.00",
        noCost: false,
        notFound: false,
        ...v,
      });
      const none = { noService: false, noCost: 0, notFound: 0, freeZero: 0, empty: null };
      // A stage > sub-stage > service: nothing blocks (the service three levels down counts for both groups).
      const e1 = node(null, 1, "GROUP", "Etapa 1");
      const s1 = node(e1.id, 1, "GROUP", "Subetapa 1.1");
      const ok = [e1, s1, node(s1.id, 1, "COMPOSITION", "Serviço")];
      assert.deepEqual(approvalBlockers(ok), none);
      assert.equal(isBlocked(approvalBlockers(ok)), false);
      // An empty sub-stage inside a stage that has a service blocks.
      const emptySub = node(e1.id, 2, "GROUP", "Subetapa vazia");
      assert.deepEqual(approvalBlockers([...ok, emptySub]), { ...none, empty: { count: 1, first: "Subetapa vazia" } });
      // A stage with only empty sub-stages: it and its sub-stages, the stage first (the tree's order).
      const e2 = node(null, 2, "GROUP", "Etapa 2");
      const subs = [node(e2.id, 1, "GROUP", "Sub 2.1"), node(e2.id, 2, "GROUP", "Sub 2.2")];
      assert.deepEqual(approvalBlockers([...ok, e2, ...subs]), { ...none, empty: { count: 3, first: "Etapa 2" } });
      // The first by the tree's order, never by the array's: given in reverse, position 3 still comes first.
      const late = node(null, 4, "GROUP", "Etapa 4");
      const early = node(null, 3, "GROUP", "Etapa 3");
      assert.deepEqual(approvalBlockers([...ok, late, early]).empty, { count: 2, first: "Etapa 3" });
      // No service at all: nothing, or only groups.
      assert.deepEqual(approvalBlockers([]), { ...none, noService: true });
      assert.deepEqual(approvalBlockers([node(null, 1, "GROUP", "Só etapa")]), {
        ...none,
        noService: true,
        empty: { count: 1, first: "Só etapa" },
      });
      // "Sem custo": the flag, or a SINAPI line without a unit cost.
      assert.equal(approvalBlockers([...ok, node(s1.id, 2, "COMPOSITION", "C", { noCost: true, unitCost: null })]).noCost, 1);
      assert.equal(approvalBlockers([...ok, node(s1.id, 2, "INPUT", "I", { unitCost: null })]).noCost, 1);
      // "Não encontrado" (7c-3b-2): its own count, never "sem custo" too.
      const lost = approvalBlockers([...ok, node(s1.id, 2, "COMPOSITION", "N", { notFound: true, unitCost: null })]);
      assert.deepEqual([lost.notFound, lost.noCost], [1, 0]);
      // The free item: at 0 it blocks; at 0,01 it does not.
      assert.equal(approvalBlockers([...ok, node(s1.id, 2, "FREE", "Taxa", { unitCost: "0.00" })]).freeZero, 1);
      assert.equal(approvalBlockers([...ok, node(s1.id, 2, "FREE", "Taxa", { unitCost: "0.01" })]).freeZero, 0);
      // Each blocker alone blocks.
      for (const b of [
        { ...none, noService: true },
        { ...none, noCost: 1 },
        { ...none, notFound: 1 },
        { ...none, freeZero: 1 },
        { ...none, empty: { count: 1, first: "X" } },
      ]) {
        assert.equal(isBlocked(b), true, JSON.stringify(b));
      }
    },
  },
  {
    name: "budget page: ?versao=N (absent, 1 to 9999, anything else invalid)",
    fn: () => {
      assert.equal(versionParam(undefined), null);
      assert.equal(versionParam("1"), 1);
      assert.equal(versionParam("12"), 12);
      assert.equal(versionParam("9999"), 9999);
      assert.equal(versionParam(["3", "4"]), 3);
      for (const bad of ["", "0", "01", "10000", "-1", "1.5", "1e2", " 2", "abc"]) {
        assert.equal(versionParam(bad), "invalid", bad);
      }
      assert.equal(versionParam([]), "invalid");
    },
  },
  {
    name: "budget input quantity on screen: 4 places from 1 up and 0; 4 significant digits under 1 (N3)",
    fn: () => {
      assert.equal(formatInputQuantity("0", "pt-BR"), "0");
      assert.equal(formatInputQuantity("0.0000050067", "pt-BR"), "0,000005007");
      assert.equal(formatInputQuantity("0.0000050067", "en"), "0.000005007");
      assert.equal(formatInputQuantity("2.063", "pt-BR"), "2,063");
      assert.equal(formatInputQuantity("0.105", "pt-BR"), "0,105");
      assert.equal(formatInputQuantity("8.74691355", "pt-BR"), "8,7469");
      assert.equal(formatInputQuantity("1922", "pt-BR"), "1.922");
    },
  },
  {
    name: "month change: the catalog changes, the adjustments split and the notice (plan 7c-3b-2, Task 1)",
    fn: () => {
      const line = (id: string, kind: "COMPOSITION" | "INPUT", code: string, name: string, unit: string | null, notFound = false): CatalogLine =>
        ({ id, kind, code, name, unit, notFound });
      const catalog = new Map([
        ["COMPOSITION:3101", { description: "SERVICO 3101 JULHO", unit: "M2" }],
        ["INPUT:4101", { description: "INSUMO 4101", unit: "H" }],
        ["COMPOSITION:3106", { description: "SERVICO 3106", unit: "M3" }],
      ]);
      assert.deepEqual(
        catalogChanges(
          [
            line("a", "COMPOSITION", "3101", "SERVICO 3101 JUNHO", "M3"),
            line("b", "INPUT", "4101", "INSUMO 4101", "H"),
            line("c", "COMPOSITION", "3102", "SERVICO 3102", "M3"),
            line("d", "COMPOSITION", "3106", "SERVICO 3106 ANTIGO", "M3", true),
            line("e", "INPUT", "3101", "INSUMO COM O CODIGO DE UMA COMPOSICAO", "UN"),
          ],
          catalog,
        ),
        [
          { id: "a", name: "SERVICO 3101 JULHO", unit: "M2", notFound: false },
          { id: "c", name: "SERVICO 3102", unit: "M3", notFound: true },
          { id: "d", name: "SERVICO 3106", unit: "M3", notFound: false },
          { id: "e", name: "INSUMO COM O CODIGO DE UMA COMPOSICAO", unit: "UN", notFound: true },
        ],
        "found: the month's name and unit; the same: left out; missing: not found with the old name; back: found; the kind counts",
      );
      assert.deepEqual(splitAdjustments(["4103", "4104", "4101"], new Set(["4101", "4103"])), {
        kept: ["4101", "4103"],
        removed: ["4104"],
      });
      assert.deepEqual(tableNotice(["4101"], ["4104"], ["3107", "3102", "3105", "3104", "3103", "3106", "3102"]), {
        kept: ["4101"],
        removed: ["4104"],
        notFound: 7,
        notFoundDistinct: 6,
        notFoundCodes: ["3102", "3103", "3104", "3105", "3106"],
      });
    },
  },
  {
    name: "budget outline: 1, 1.1, 1.1.1 by the place among siblings, counted per parent (plan 7d, D1)",
    fn: () => {
      assert.deepEqual(Object.fromEntries(outline(LINES_TREE)), {
        f: "1",
        e: "1.1",
        c: "1.1.1",
        p: "1.1.2",
        m: "1.2",
        a: "2",
        t: "2.1",
      });
      assert.equal(outline([]).size, 0);
    },
  },
  {
    name: "proposal lines: the three levels, 'vb' on groups, the path, the shallower service as it is, at the cent (plan 7d, D1, E2, E3)",
    fn: () => {
      const stage = proposalLines(LINES_TREE, "STAGE", "1452.34");
      assert.deepEqual(stage, {
        items: [
          { name: "1 Fundação", description: null, unit: "vb", quantity: "1", unitPrice: "1300.00", total: "1300.00" },
          { name: "2 Acabamento", description: null, unit: "vb", quantity: "1", unitPrice: "152.34", total: "152.34" },
        ],
        total: "1452.34",
      });
      const sub = proposalLines(LINES_TREE, "SUBSTAGE", "1452.34");
      assert.deepEqual(sub, {
        items: [
          { name: "1.1 Estrutura", description: "1 Fundação", unit: "vb", quantity: "1", unitPrice: "1000.00", total: "1000.00" },
          { name: "1.2 Mobilização", description: "1 Fundação", unit: "un", quantity: "3.000", unitPrice: "100.00", total: "300.00" },
          { name: "2.1 Pintura", description: "2 Acabamento", unit: "m2", quantity: "12.345", unitPrice: "12.34", total: "152.34" },
        ],
        total: "1452.34",
      });
      const service = proposalLines(LINES_TREE, "SERVICE", "1452.34");
      assert.deepEqual(service, {
        items: [
          {
            name: "1.1.1 CONCRETO",
            description: "1 Fundação › 1.1 Estrutura",
            unit: "M3",
            quantity: "1.500",
            unitPrice: "400.00",
            total: "600.00",
          },
          {
            name: "1.1.2 Projeto",
            description: "1 Fundação › 1.1 Estrutura",
            unit: "un",
            quantity: "1.000",
            unitPrice: "400.00",
            total: "400.00",
          },
          { name: "1.2 Mobilização", description: "1 Fundação", unit: "un", quantity: "3.000", unitPrice: "100.00", total: "300.00" },
          { name: "2.1 Pintura", description: "2 Acabamento", unit: "m2", quantity: "12.345", unitPrice: "12.34", total: "152.34" },
        ],
        total: "1452.34",
      });
      for (const line of [...stage.items, ...sub.items, ...service.items]) {
        assert.deepEqual(Object.keys(line), ["name", "description", "unit", "quantity", "unitPrice", "total"], "no cost key (P6)");
      }
    },
  },
  {
    name: "proposal lines: too_large past Decimal(14,2) and a sum that does not close throws (plan 7d, P2)",
    fn: () => {
      const big: LineNode[] = [
        { id: "g", parentId: null, depth: 1, kind: "GROUP", name: "Grande", unit: null, quantity: null, unitPrice: null, totalPrice: "1000000000000.00" },
        { id: "s1", parentId: "g", depth: 2, kind: "FREE", name: "Metade 1", unit: "vb", quantity: "1.000", unitPrice: "500000000000.00", totalPrice: "500000000000.00" },
        { id: "s2", parentId: "g", depth: 2, kind: "FREE", name: "Metade 2", unit: "vb", quantity: "1.000", unitPrice: "500000000000.00", totalPrice: "500000000000.00" },
      ];
      assert.throws(() => proposalLines(big, "STAGE", "1000000000000.00"), TooLarge, "the stage's PU past (14,2)");
      assert.throws(() => proposalLines(big, "SERVICE", "1000000000000.00"), TooLarge, "the lines fit, the total does not");
      const twice: LineNode[] = [
        { id: "g", parentId: null, depth: 1, kind: "GROUP", name: "Etapa", unit: null, quantity: null, unitPrice: null, totalPrice: "1200000000000.00" },
        { id: "s", parentId: "g", depth: 2, kind: "FREE", name: "Dobro", unit: "un", quantity: "2.000", unitPrice: "600000000000.00", totalPrice: "1200000000000.00" },
      ];
      assert.throws(() => proposalLines(twice, "SERVICE", "1200000000000.00"), TooLarge, "the line's total past (14,2)");
      assert.throws(() => proposalLines(LINES_TREE, "SERVICE", "1452.35"), ProposalMismatch);
    },
  },
  {
    name: "proposal AI stages: names and a quantity only, at most 50, and how many more (plan 7d, D7, P6)",
    fn: () => {
      assert.deepEqual(aiStageItems([{ name: "Fundação" }, { name: "Acabamento" }], 2), {
        items: [
          { name: "1 Fundação", description: "", quantity: 1 },
          { name: "2 Acabamento", description: "", quantity: 1 },
        ],
        more: 0,
      });
      const sixty = Array.from({ length: 60 }, (_, i) => ({ name: `Etapa ${i + 1}` }));
      const r = aiStageItems(sixty, 60);
      assert.equal(r.items.length, 50);
      assert.deepEqual(r.items[49], { name: "50 Etapa 50", description: "", quantity: 1 });
      assert.equal(r.more, 10);
    },
  },
  {
    name: "obra schedule levels: items per level, the deepest that fits by default, 1:1 when nothing is cut, none past 500 (plan 7e, D1)",
    fn: () => {
      assert.deepEqual(
        scheduleLevels([
          { depth: 1, count: 10 },
          { depth: 2, count: 100 },
          { depth: 3, count: 4887 },
        ]),
        {
          options: [
            { level: 1, items: 10, cuts: true, fits: true },
            { level: 2, items: 110, cuts: true, fits: true },
            { level: 3, items: 4997, cuts: false, fits: false },
          ],
          defaultLevel: 2,
          whole: false,
        },
      );
      assert.deepEqual(
        scheduleLevels([
          { depth: 1, count: 2 },
          { depth: 2, count: 3 },
          { depth: 3, count: 2 },
        ]),
        {
          options: [
            { level: 1, items: 2, cuts: true, fits: true },
            { level: 2, items: 5, cuts: true, fits: true },
            { level: 3, items: 7, cuts: false, fits: true },
          ],
          defaultLevel: 3,
          whole: true,
        },
      );
      const five = scheduleLevels([1, 2, 3, 4, 5].map((depth) => ({ depth, count: 1 })));
      assert.deepEqual(
        five.options.map((o) => [o.level, o.items, o.cuts]),
        [
          [1, 1, true],
          [2, 2, true],
          [3, 3, true],
          [4, 4, true],
        ],
        "a node at depth 5 is always cut at 4",
      );
      assert.equal(five.defaultLevel, 4);
      assert.equal(five.whole, false);
      const flat = scheduleLevels([{ depth: 1, count: SCHEDULE_MAX_ITEMS }]);
      assert.equal(flat.defaultLevel, 1);
      assert.equal(flat.whole, true);
      const over = scheduleLevels([{ depth: 1, count: SCHEDULE_MAX_ITEMS + 1 }]);
      assert.equal(over.defaultLevel, null);
      assert.equal(over.whole, false);
      assert.deepEqual(scheduleLevels([]), { options: [], defaultLevel: null, whole: false });
      for (const ok of [1, 4]) assert.equal(isScheduleLevel(ok), true, `level ${ok}`);
      for (const bad of [0, 5, 2.5, "2", Number.NaN, null]) assert.equal(isScheduleLevel(bad), false, `level ${String(bad)}`);
    },
  },
  {
    name: "obra schedule: 1:1 in the budget's order, the cost on the leaves, null on groups and at 0, the code before a SINAPI name (plan 7e, D1, D3, A2)",
    fn: () => {
      assert.deepEqual(budgetSchedule(OBRA_TREE, 3, "1300.00"), [
        item("f", null, 1, 1, "Fundação", null),
        item("e", "f", 2, 1, "Estrutura", null),
        item("c", "e", 3, 1, "100564 CONCRETO", "600.00"),
        item("p", "e", 3, 2, "Projeto", "400.00"),
        item("m", "f", 2, 2, "Mobilização", "300.00"),
        item("a", null, 1, 2, "Acabamento", null),
        item("t", "a", 2, 1, "88316 SERVENTE", null),
      ]);
    },
  },
  {
    name: "obra schedule: the cut makes the node at the level a leaf with its stored Σ; nodes deeper than the level are never used (plan 7e, D1, A2)",
    fn: () => {
      assert.deepEqual(budgetSchedule(OBRA_TREE, 2, "1300.00"), [
        item("f", null, 1, 1, "Fundação", null),
        item("e", "f", 2, 1, "Estrutura", "1000.00"),
        item("m", "f", 2, 2, "Mobilização", "300.00"),
        item("a", null, 1, 2, "Acabamento", null),
        item("t", "a", 2, 1, "88316 SERVENTE", null),
      ]);
      assert.deepEqual(budgetSchedule(OBRA_TREE, 1, "1300.00"), [
        item("f", null, 1, 1, "Fundação", "1300.00"),
        item("a", null, 1, 2, "Acabamento", null),
      ]);
    },
  },
  {
    name: "obra schedule: the name cut at 160 by .length, '…' inside, a surrogate pair never split (plan 7e, A3, B6)",
    fn: () => {
      const exact = "a".repeat(ACTIVITY_NAME_MAX);
      assert.equal(scheduleName({ kind: "FREE", code: null, name: exact }), exact);
      const long = scheduleName({ kind: "FREE", code: null, name: "a".repeat(ACTIVITY_NAME_MAX + 1) });
      assert.equal(long, "a".repeat(ACTIVITY_NAME_MAX - 1) + "…");
      assert.equal(long.length, ACTIVITY_NAME_MAX);
      const pair = scheduleName({ kind: "FREE", code: null, name: "a".repeat(ACTIVITY_NAME_MAX - 2) + "😀" + "b" });
      assert.equal(pair, "a".repeat(ACTIVITY_NAME_MAX - 2) + "…");
      assert.equal(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/.test(pair), false, "a lone surrogate");
      const sinapi = scheduleName({ kind: "COMPOSITION", code: "100564", name: "B".repeat(ACTIVITY_NAME_MAX) });
      assert.ok(sinapi.startsWith("100564 B"), sinapi.slice(0, 10));
      assert.ok(sinapi.endsWith("…"));
      assert.equal(sinapi.length, ACTIVITY_NAME_MAX);
      assert.equal(scheduleName({ kind: "GROUP", code: "9", name: "Etapa" }), "Etapa");
      assert.equal(cutName("abcd", 4), "abcd");
      assert.equal(cutName("abcde", 4), "abc…");
      assert.equal(cutName("ab😀c", 4), "ab…");
    },
  },
  {
    name: "obra schedule: too_large past the activity's Decimal(14,2), a sum that does not close, a bad level (plan 7e, D1, D2, A2)",
    fn: () => {
      const one = (cost: string): ScheduleSourceNode[] => [
        { id: "g", parentId: null, position: 1, depth: 1, kind: "FREE", code: null, name: "Caro", totalCost: cost },
      ];
      assert.throws(() => budgetSchedule(one("1000000000000.00"), 1, "1000000000000.00"), TooLarge);
      assert.deepEqual(budgetSchedule(one("999999999999.99"), 1, "999999999999.99"), [
        item("g", null, 1, 1, "Caro", "999999999999.99"),
      ]);
      assert.throws(() => budgetSchedule(OBRA_TREE, 3, "1300.01"), ScheduleMismatch);
      assert.throws(() => budgetSchedule(OBRA_TREE, 1, "1299.99"), ScheduleMismatch);
      assert.throws(() => budgetSchedule(OBRA_TREE, 0, "1300.00"), RangeError);
      assert.throws(() => budgetSchedule(OBRA_TREE, 5, "1300.00"), RangeError);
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
