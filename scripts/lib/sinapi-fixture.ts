/**
 * A synthetic SINAPI workbook in the Caixa's layout, for check:orcamentos, check:orcamentos:db, the measurement's
 * self-test and the screen test. Every code, text and number is invented. exceljs writes the same entry order as the
 * Caixa's file (the sheets before xl/sharedStrings.xml and xl/workbook.xml), so reading it goes down the same path.
 *
 * Sheets, in this order: Menu, Busca, ISD, ICD, ISE, CSD, CCD, CSE, Analítico, "Analítico com Custo". ISE, CSE and
 * "Analítico com Custo" carry text where the numbers would be: reading one of them by mistake fails a check.
 */
import ExcelJS from "exceljs";
import {
  REGIME_LABEL,
  SINAPI_UFS,
  type SinapiRegimeName,
  type SinapiUf,
} from "../../src/lib/sinapi/layout";

export const FIXTURE_SHEETS = [
  "Menu",
  "Busca",
  "ISD",
  "ICD",
  "ISE",
  "CSD",
  "CCD",
  "CSE",
  "Analítico",
  "Analítico com Custo",
] as const;

export const FIXTURE_MONTH = "10/2026";

type CatalogEntry = { code: string; group: string; description: string; unit: string };

export const FIXTURE_INPUTS: readonly CatalogEntry[] = [
  { code: "1001", group: "MATERIAL", description: "INSUMO SINTETICO 1001", unit: "KG" },
  { code: "1002", group: "MATERIAL", description: "INSUMO SINTETICO 1002", unit: "M3" },
  { code: "1003", group: "MAO DE OBRA", description: "INSUMO SINTETICO 1003", unit: "H" },
  { code: "1004", group: "MAO DE OBRA", description: "INSUMO SINTETICO 1004", unit: "H" },
  { code: "1005", group: "EQUIPAMENTO", description: "INSUMO SINTETICO 1005", unit: "CHP" },
  { code: "1006", group: "SERVIÇOS", description: "INSUMO SINTETICO 1006", unit: "UN" },
];

export const FIXTURE_COMPOSITIONS: readonly CatalogEntry[] = [
  { code: "2001", group: "Grupo sintético A", description: "COMPOSICAO SINTETICA 2001", unit: "M2" },
  { code: "2002", group: "Grupo sintético A", description: "COMPOSICAO SINTETICA 2002", unit: "M3" },
  { code: "2003", group: "Grupo sintético B", description: "COMPOSICAO SINTETICA 2003", unit: "M2" },
  { code: "2004", group: "Grupo sintético B", description: "COMPOSICAO SINTETICA 2004 SEM CUSTO", unit: "UN" },
];

/** The composition added by `extraComposition` (the "republished" case). */
export const EXTRA_COMPOSITION: CatalogEntry = {
  code: "2005",
  group: "Grupo sintético B",
  description: "COMPOSICAO SINTETICA 2005",
  unit: "UN",
};

/** An input that is only in the Analítico (in the real file, the "SEM PREÇO" ones). */
export const RECIPE_ONLY_INPUT = { code: "1999", description: "INSUMO SO DA RECEITA 1999", unit: "M" };

type RecipeLine = { kind: "INSUMO" | "COMPOSICAO"; code: string; coefficient: number };

export const FIXTURE_RECIPES: readonly { comp: string; lines: readonly RecipeLine[] }[] = [
  {
    comp: "2001",
    lines: [
      { kind: "COMPOSICAO", code: "2002", coefficient: 0.0125 },
      { kind: "INSUMO", code: "1006", coefficient: 25.5 },
      { kind: "INSUMO", code: "1003", coefficient: 0.8 },
      { kind: "INSUMO", code: "1004", coefficient: 0.4 },
    ],
  },
  {
    comp: "2002",
    lines: [
      { kind: "INSUMO", code: "1001", coefficient: 1.0912345 },
      { kind: "INSUMO", code: "1002", coefficient: 350.5 },
      { kind: "INSUMO", code: "1004", coefficient: 10 },
    ],
  },
  {
    comp: "2003",
    lines: [
      { kind: "COMPOSICAO", code: "2002", coefficient: 0.05 },
      { kind: "INSUMO", code: "1002", coefficient: 380 },
      { kind: "INSUMO", code: "1005", coefficient: 0.6 },
      { kind: "INSUMO", code: "1004", coefficient: 6 },
    ],
  },
  {
    comp: "2004",
    lines: [
      { kind: "INSUMO", code: RECIPE_ONLY_INPUT.code, coefficient: 2 },
      { kind: "INSUMO", code: "1004", coefficient: 1 },
    ],
  },
];

const EXTRA_RECIPE = { comp: EXTRA_COMPOSITION.code, lines: [{ kind: "INSUMO", code: "1001", coefficient: 1 }] } as const;

const round2 = (n: number) => Math.round(n * 100) / 100;
const ufIndex = (uf: SinapiUf) => SINAPI_UFS.indexOf(uf);

/** Input price: code/100 + the state's index; 0.25 less with payroll relief; none for 1005 in AC. */
export function inputPrice(code: string, uf: SinapiUf, regime: SinapiRegimeName): number | null {
  if (code === "1005" && uf === "AC") return null;
  return round2(Number(code) / 100 + ufIndex(uf) - (regime === "DESONERADO" ? 0.25 : 0));
}

/** Composition cost: code/10 + 2 × the state's index; 1.50 less with payroll relief; 2004 is 0 ("sem custo"). */
export function compositionCost(code: string, uf: SinapiUf, regime: SinapiRegimeName): number {
  if (code === "2004") return 0;
  return round2(Number(code) / 10 + 2 * ufIndex(uf) - (regime === "DESONERADO" ? 1.5 : 0));
}

export type FixtureOptions = {
  /** Row 3 of every sheet ("10/2026" by default). */
  month?: string;
  /** The state columns, in this order (all 27 in the Caixa's order by default). */
  ufs?: readonly SinapiUf[];
  /** The sheets, in this order (FIXTURE_SHEETS by default). */
  order?: readonly string[];
  /** Sheets left out. */
  omit?: readonly string[];
  /** Adds composition 2005 to CSD, CCD and the Analítico. */
  extraComposition?: boolean;
  /** Cells written last, over the rest. */
  cells?: readonly { sheet: string; row: number; column: number; value: ExcelJS.CellValue }[];
};

function linkFormula(code: string) {
  return { formula: `HYPERLINK("#"&CELL("address",OFFSET(Analítico!$B$1,MATCH(${code},Analítico!$B:$B,0)-1,3)),${code})` };
}

/** Writes `values` from column 1; null leaves the cell empty. */
function put(ws: ExcelJS.Worksheet, row: number, values: readonly ExcelJS.CellValue[]) {
  values.forEach((v, i) => {
    if (v !== null && v !== undefined) ws.getCell(row, 1 + i).value = v;
  });
}

function title(ws: ExcelJS.Worksheet, subtitle: string) {
  ws.getCell(1, 1).value = "SINAPI - Sistema Nacional de Pesquisa de Custos e Índices da Construção Civil";
  ws.getCell(2, 1).value = subtitle;
}

function monthRows(ws: ExcelJS.Worksheet, month: string) {
  ws.getCell(3, 1).value = "Mês de Referência:";
  ws.getCell(3, 2).value = month;
  ws.getCell(4, 1).value = "Data de emissão:";
  ws.getCell(4, 2).value = "12/11/2026";
}

function inputSheet(ws: ExcelJS.Worksheet, month: string, ufs: readonly SinapiUf[], regime: SinapiRegimeName, junk: boolean) {
  title(ws, "RELATÓRIO SINTÉTICO DE PREÇOS DE INSUMOS");
  monthRows(ws, month);
  ws.getCell(4, 5).value = junk ? "(SEM ENCARGOS)" : REGIME_LABEL[regime];
  ufs.forEach((uf, i) => (ws.getCell(4, 6 + i).value = uf));
  ["Classificação", "Código do\nInsumo", "Descrição do Insumo", "Unidade", "Origem de\nPreço"].forEach(
    (t, i) => (ws.getCell(10, 1 + i).value = t),
  );
  ufs.forEach((uf, i) => (ws.getCell(10, 6 + i).value = uf));
  FIXTURE_INPUTS.forEach((it, k) => {
    const r = 11 + k;
    ws.getCell(r, 1).value = it.group;
    ws.getCell(r, 2).value = Number(it.code);
    ws.getCell(r, 3).value = it.description;
    ws.getCell(r, 4).value = it.unit;
    ws.getCell(r, 5).value = "CR";
    ufs.forEach((uf, i) => {
      const price = junk ? "LIXO" : inputPrice(it.code, uf, regime);
      if (price !== null) ws.getCell(r, 6 + i).value = price;
    });
  });
}

function compositionSheet(
  ws: ExcelJS.Worksheet,
  month: string,
  ufs: readonly SinapiUf[],
  regime: SinapiRegimeName,
  junk: boolean,
  extra: boolean,
) {
  title(ws, "RELATÓRIO SINTÉTICO DE CUSTOS DE COMPOSIÇÕES");
  monthRows(ws, month);
  ws.getCell(4, 4).value = junk ? "(SEM ENCARGOS)" : REGIME_LABEL[regime];
  ws.getCell(9, 2).value = "indica que pelo menos um dos itens da composição não tem custo/preço.";
  ufs.forEach((uf, i) => {
    ws.getCell(4, 5 + 2 * i).value = uf;
    ws.getCell(9, 5 + 2 * i).value = uf;
    ws.getCell(10, 5 + 2 * i).value = "Custo (R$)";
    ws.getCell(10, 6 + 2 * i).value = "%AS";
  });
  ["Grupo", "Código da\nComposição", "Descrição", "Unidade"].forEach((t, i) => (ws.getCell(10, 1 + i).value = t));
  const all = extra ? [...FIXTURE_COMPOSITIONS, EXTRA_COMPOSITION] : FIXTURE_COMPOSITIONS;
  all.forEach((c, k) => {
    const r = 11 + k;
    ws.getCell(r, 1).value = c.group;
    ws.getCell(r, 2).value = linkFormula(c.code);
    ws.getCell(r, 3).value = c.description;
    ws.getCell(r, 4).value = c.unit;
    ufs.forEach((uf, i) => {
      ws.getCell(r, 5 + 2 * i).value = junk ? "LIXO" : compositionCost(c.code, uf, regime);
      ws.getCell(r, 6 + 2 * i).value = 0;
    });
  });
}

function recipeSheet(ws: ExcelJS.Worksheet, month: string, extra: boolean, junk: boolean) {
  title(ws, "RELATÓRIO SINTÉTICO ANALÍTICO DE COMPOSIÇÕES");
  monthRows(ws, month);
  ws.getCell(3, 4).value = "Situações";
  ws.getCell(4, 4).value = "COM PREÇO";
  const header = junk
    ? ["Grupo", "Código da\nComposição", "Tipo Item", "Código do\nItem", "Descrição", "Unidade", "Coeficiente", "Custo"]
    : ["Grupo", "Código da\nComposição", "Tipo Item", "Código do\nItem", "Descrição", "Unidade", "Coeficiente", "Situação"];
  header.forEach((t, i) => (ws.getCell(10, 1 + i).value = t));
  const comps = new Map([...FIXTURE_COMPOSITIONS, EXTRA_COMPOSITION].map((c) => [c.code, c]));
  const inputs = new Map(FIXTURE_INPUTS.map((c) => [c.code, c]));
  const recipes = extra ? [...FIXTURE_RECIPES, EXTRA_RECIPE] : FIXTURE_RECIPES;
  let r = 11;
  for (const recipe of recipes) {
    const comp = comps.get(recipe.comp);
    if (!comp) throw new Error(`fixture: no composition ${recipe.comp}`);
    put(ws, r, [comp.group, Number(comp.code), null, null, comp.description, comp.unit, null, "COM CUSTO"]);
    r++;
    for (const line of recipe.lines) {
      const item =
        line.kind === "COMPOSICAO"
          ? comps.get(line.code)
          : (inputs.get(line.code) ?? (line.code === RECIPE_ONLY_INPUT.code ? RECIPE_ONLY_INPUT : undefined));
      if (!item) throw new Error(`fixture: no item ${line.code}`);
      put(ws, r, [
        comp.group,
        Number(comp.code),
        line.kind,
        Number(line.code),
        item.description,
        item.unit,
        junk ? "LIXO" : line.coefficient,
        "COM PREÇO",
      ]);
      r++;
    }
  }
}

/** The synthetic workbook as the bytes of an .xlsx. */
export async function buildSinapiFixture(opts: FixtureOptions = {}): Promise<Buffer> {
  const month = opts.month ?? FIXTURE_MONTH;
  const ufs = opts.ufs ?? SINAPI_UFS;
  const extra = opts.extraComposition ?? false;
  const omit = new Set(opts.omit ?? []);
  const wb = new ExcelJS.Workbook();
  for (const name of opts.order ?? FIXTURE_SHEETS) {
    if (omit.has(name)) continue;
    const ws = wb.addWorksheet(name);
    if (name === "ISD") inputSheet(ws, month, ufs, "ONERADO", false);
    else if (name === "ICD") inputSheet(ws, month, ufs, "DESONERADO", false);
    else if (name === "ISE") inputSheet(ws, month, ufs, "ONERADO", true);
    else if (name === "CSD") compositionSheet(ws, month, ufs, "ONERADO", false, extra);
    else if (name === "CCD") compositionSheet(ws, month, ufs, "DESONERADO", false, extra);
    else if (name === "CSE") compositionSheet(ws, month, ufs, "ONERADO", true, extra);
    else if (name === "Analítico") recipeSheet(ws, month, extra, false);
    else if (name === "Analítico com Custo") recipeSheet(ws, month, extra, true);
    else ws.getCell(1, 1).value = `${name} (sintético)`;
  }
  for (const c of opts.cells ?? []) {
    const ws = wb.getWorksheet(c.sheet);
    if (!ws) throw new Error(`fixture: no sheet ${c.sheet}`);
    ws.getCell(c.row, c.column).value = c.value;
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}
