# Módulo Obras — PR 4a (cronograma) — plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** a ficha da obra ganha a aba **Planejamento**, com o cronograma em árvore (até 4 níveis e 500 itens),
criado e editado na tela por OWNER/ADMIN ou importado de planilha com prévia.

**Architecture:** spec em [docs/superpowers/specs/2026-12-03-obras-etapa-2-design.md](../specs/2026-12-03-obras-etapa-2-design.md)
(§1, §4, §5 e §6; commits 19f0fa5 e 1061237, aprovada pelo auditor e pelo Eduardo). Tabela nova `obra_activities` com
auto-relação por `parentId` (RESTRICT). O código "1.2.3" nunca é gravado: sai da ordem entre irmãos, calculada por
uma função pura (`buildSchedule`) que a tela, as actions e o `check:obras` usam. A planilha é lida no navegador e
lida **de novo** no servidor pelo mesmo código puro (`parseScheduleRows`). Toda mutação toma a trava da obra
(`pg_advisory_xact_lock`) e só depois lê o estado e confere. Sem avanço ainda: o % e o "aguardando" entram no 4b, a
curva S e os números do Geral no 4c.

**Tech Stack:** Next.js 16, Prisma 6 (adapter PrismaPg), zod 4, next-intl, exceljs (sob demanda no navegador), tsx.

## Global Constraints

- Tudo que já vale: `tenantDb`, `findFirst` + `updateMany`/`deleteMany` (nunca `findUnique`/`update`/`delete`/`upsert`);
  i18n pt/en com as mesmas chaves; nome do módulo "Obras"; o ERP de referência nunca aparece em código, i18n, commit ou PR.
- **Páginas:** nenhuma página nova (a aba é da ficha, que já chama `guardArea`).
- **Permissões (spec §4):** ver a aba = tela `obras`; criar, editar, mover, reordenar, apagar e importar = OWNER/ADMIN
  (`hasRole(ctx.role, "ADMIN")`, `forbidden`); o valor orçado só para OWNER/ADMIN ou tela `finance`, e **não sai do
  servidor** sem isso.
- **Obra `DONE`/`ARCHIVED`:** cronograma só leitura; toda mutação responde `closed`.
- **Limites:** 500 itens por obra, 4 níveis, nome até 160, valor até 999.999.999.999,99, datas entre 01/01/2000 e
  31/12/2100.
- **Trava:** `pg_advisory_xact_lock(hashtext('obra_schedule:<org>:<obraId>'))` no começo da transação de toda mutação;
  o `obraId` da chave é o **lido no banco**, nunca o texto mandado pelo cliente.
- **Posição só ordena:** desempate (`position`, `createdAt`, `id`); nada regrava os irmãos; quem entra num pai vai
  para o fim (maior + 1); subir e descer trocam dois.
- Migration só no Postgres local; em produção o Eduardo aplica pelo SQL Editor com `BEGIN`/`COMMIT` antes do merge e
  põe o label `migration-aplicada`. Nunca `migrate deploy`.
- Arquivos de teste da planilha **sintéticos** (repositório público).
- Commits `[Obras] - …`, cinco checagens antes de cada commit; PR em rascunho; auditor antes do ready.

## Decisões deste plano, para o auditor

1. **Branch:** o PR 4a sai da própria `feature/obras-etapa-2`, que já tem os dois commits da spec e terá o deste plano
   (como a spec da etapa 1 foi no PR 1).
2. **Sinônimos dos cabeçalhos** (proposta, fechada quando chegar a exportação de exemplo do sistema atual; a lista
   fica numa constante só, `SCHEDULE_HEADERS`). O primeiro nome de cada lista ganha dos outros, então uma planilha
   com "Item" e "Código" usa "Código":
   - código: `codigo`, `cod`, `item`, `edt`, `eap`, `wbs`;
   - nome: `nome`, `descricao`, `atividade`, `tarefa`, `servico`;
   - início: `inicio`, `datainicio`, `dtinicio`, `inicioprevisto`;
   - fim: `fim`, `termino`, `datafim`, `datatermino`, `dtfim`, `dttermino`, `fimprevisto`, `terminoprevisto`;
   - valor: `valor`, `valororcado`, `orcado`, `orcamento`, `custo`, `custoorcado`, `custoprevisto`.
   Comparados sem maiúscula, acento, espaço, ".", "-" e "_".
3. **Número numa coluna de data** (detalhe 2 do auditor): aceito como serial do Excel (dias desde 30/12/1899), e só
   vale dentro de 2000 a 2100; fora disso, `dateRange`; um número que não forma data, `dateInvalid`. Só vale para
   célula numérica de .xlsx (no .csv tudo é texto).
4. **O que viaja para o servidor na importação:** as **células** (texto, número ou vazio; datas do .xlsx já como
   "AAAA-MM-DD"), não os itens interpretados. O servidor roda o mesmo `parseScheduleRows`. Forma limitada pelo zod (até
   2000 linhas × 30 células × 500 caracteres); o conteúdo é julgado pelo parser.
5. **Ids da importação** gerados antes com `crypto.randomUUID()` (o `id` é texto; os itens criados na tela continuam com
   cuid). Um `createMany` por nível, do 1 ao 4.
6. **Substituição:** `updateMany({ parentId: null })` e depois um `deleteMany` (o pai é RESTRICT). O ponta a ponta
   prova com 4 níveis, e uma mutação sem o corte do pai tem de quebrar.
7. **"Virar grupo" pede a bandeira `convertParent`:** sem ela, o servidor responde `needs_confirm` e não mexe em nada.
   A tela pergunta antes e manda a bandeira. Vale para criar um subitem e para mover para dentro de uma atividade.
8. **Valor escondido:** a consulta lê o `budget` e o troca por `null` antes de montar a árvore, quando o membro não
   tem permissão. Nada em R$ chega ao componente (o HTML do membro é conferido no ponta a ponta).
9. **Edição sem versão:** a última gravação vale (como nas ocorrências); a trava serializa as gravações.
10. **Leitura dentro da transação:** as actions leem o cronograma com `readActivityRecords(tx, org, obraId)`, que põe
    `organizationId` no filtro à mão (defesa em profundidade dentro do `tx`).
11. **Sem "baixar modelo":** o texto da importação lista as colunas. Se o Eduardo quiser o modelo, entra depois.
12. **Celular:** lista recuada pelo nível, sem tabela; as ações de cada linha quebram para a linha de baixo.
13. **Geral sem mudança no 4a.** Sem a migration em produção, só a aba Planejamento quebraria (o Geral não lê a tabela
    nova até o 4c); mesmo assim ela vai antes do merge.
14. **Texto do módulo desatualizado:** o `overview` de Obras em `modules.ts` ainda diz que o mapa e o PDF do período
    "chegam nas próximas versões" (estão no ar desde o #335). Corrijo junto com o cronograma.

## Mapa de arquivos

| Arquivo | Papel |
|---|---|
| `prisma/schema.prisma` + migration `<data>_obras_activities` | model `ObraActivity`; `activities` em `Obra` |
| `src/lib/tenant-models.ts`, `scripts/check-isolation.ts` | `ObraActivity` no isolamento; caso 24 e limpeza da árvore |
| `src/lib/obras/schedule.ts` (novo, puro) | limites, `isScheduleDay`, `scheduleDays`, `buildSchedule`, `moveTargets` |
| `src/lib/obras/schedule-import.ts` (novo, puro) | `SCHEDULE_HEADERS`, `parseImportDay`, `parseBrlAmount`, `parseScheduleRows`, `xlsxScheduleRows` |
| `scripts/check-obras.ts` | casos do cronograma e da planilha; `checkAsync` + `main()` para o .xlsx |
| `src/lib/validations/obra-activity.ts` (novo) | `activitySchema`, `scheduleRowsSchema` |
| `src/lib/queries/obra-activities.ts` (novo) | `readActivityRecords`, `lockObraSchedule`, `listObraSchedule` |
| `src/app/actions/obra-activities.ts` (novo) | `createActivity`, `updateActivity`, `moveActivity`, `reorderActivity`, `deleteActivity`, `importSchedule` |
| `src/components/obras/schedule-view.tsx` (novo) | a aba: lista, ações por linha, mover |
| `src/components/obras/schedule-item-form.tsx` (novo) | formulário de item novo e de edição, na própria linha |
| `src/components/obras/schedule-import.tsx` (novo) | leitura do arquivo, prévia com o valor interpretado, envio |
| `src/components/obras/status-style.ts` | `SCHEDULE_SITUATION_STYLE` |
| `src/app/[locale]/app/obras/[id]/page.tsx` | aba `planejamento` entre Geral e RDO |
| `src/messages/pt.json`, `en.json` | `obras.tabs.planejamento`, `obras.schedule.*`, `obras.scheduleImport.*`, `obras.subtitle` |
| `src/config/modules.ts`, guias 03/04/06, README §1/§7/§8, `CLAUDE.md` | documentação |

---

### Task 1: modelo, migration e isolamento

**Files:** `prisma/schema.prisma`, migration nova, `src/lib/tenant-models.ts`, `scripts/check-isolation.ts`.

**Interfaces:**
- Produces: model `ObraActivity` (`prisma.obraActivity`, `Prisma.ObraActivityCreateManyInput`) com `id`,
  `organizationId`, `obraId`, `parentId`, `position`, `name`, `startDate`, `endDate`, `budget`, `createdAt`, `updatedAt`.

- [ ] **Step 1: schema.** Depois do model `ObraOccurrence`:

```prisma
/// An item of an obra's schedule (cronograma, etapa 2). Without children it is an activity (both dates) or an item
/// waiting for dates; with children it is a group, whose dates and value come from them (computed on read). The code
/// "1.2.3" is never stored: it comes from the order among siblings; `position` only orders (gaps are fine).
model ObraActivity {
  id             String    @id @default(cuid())
  organizationId String
  obraId         String
  parentId       String?
  position       Int
  name           String
  startDate      DateTime? @db.Date
  endDate        DateTime? @db.Date
  budget         Decimal?  @db.Decimal(14, 2)
  createdAt      DateTime  @default(now())
  updatedAt      DateTime  @updatedAt

  obra     Obra           @relation(fields: [obraId], references: [id], onDelete: Restrict)
  parent   ObraActivity?  @relation("ObraActivityTree", fields: [parentId], references: [id], onDelete: Restrict)
  children ObraActivity[] @relation("ObraActivityTree")

  @@index([organizationId, obraId])
  @@index([organizationId, parentId])
  @@map("obra_activities")
}
```

e, no model `Obra`, junto das outras listas: `activities  ObraActivity[]`. Sem `prisma format`.

- [ ] **Step 2: migration.** Conferir que o `DATABASE_URL` aponta para `localhost:5433` (só o host, sem imprimir a
  senha). `npx --no-install prisma migrate dev --create-only --name obras_activities`. O SQL deve ter só:
  `CREATE TABLE "obra_activities"`, `CREATE INDEX "obra_activities_organizationId_obraId_idx"`,
  `CREATE INDEX "obra_activities_organizationId_parentId_idx"` e as chaves `obra_activities_obraId_fkey` e
  `obra_activities_parentId_fkey`, as duas `ON DELETE RESTRICT`. Nada de `DROP`. `npm run db:migrate`.

- [ ] **Step 3: isolamento.** Em `src/lib/tenant-models.ts`, `"ObraActivity"` logo depois de `"ObraOccurrence"`.
  Em `scripts/check-isolation.ts`, depois do caso 23:

```ts
    // 24) The schedule of an obra (etapa 2 §5) is tenant-scoped.
    const actA = await prisma.obraActivity.create({
      data: { organizationId: orgA.id, obraId: obraA.id, position: 1, name: "Fundação" },
    });
    await prisma.obraActivity.create({
      data: {
        organizationId: orgA.id,
        obraId: obraA.id,
        parentId: actA.id,
        position: 1,
        name: "Estacas",
        startDate: new Date("2026-12-01T00:00:00Z"),
        endDate: new Date("2026-12-05T00:00:00Z"),
        budget: 10,
      },
    });
    const activitiesB = await prisma.obraActivity.count({ where: { organizationId: orgB.id } });
    assert(activitiesB === 0, "schedule items scoped to org B exclude org A's");
    const wrongActivity = await prisma.obraActivity.updateMany({
      where: { id: actA.id, organizationId: orgB.id },
      data: { name: "x" },
    });
    assert(wrongActivity.count === 0, "editing org A's schedule item with org B filter affects 0 rows");
```

e, na limpeza, **antes** do `prisma.obra.deleteMany`:

```ts
    // The schedule: the parent link is RESTRICT, so it is cut before the whole tree goes.
    await prisma.obraActivity.updateMany({
      where: { organizationId: { in: created.orgs } },
      data: { parentId: null },
    });
    await prisma.obraActivity.deleteMany({
      where: { organizationId: { in: created.orgs } },
    });
```

- [ ] **Step 4:** `npm run check:isolation` (passa com o caso 24) e as cinco checagens. Commit
  `[Obras] - Cria a tabela do cronograma da obra`.

### Task 2: núcleo puro do cronograma

**Files:** Create `src/lib/obras/schedule.ts`; Modify `scripts/check-obras.ts`.

**Interfaces:**
- Produces:
  - `SCHEDULE_MAX_ITEMS = 500`, `SCHEDULE_MAX_DEPTH = 4`, `ACTIVITY_NAME_MAX = 160`,
    `ACTIVITY_BUDGET_MAX = 999_999_999_999.99`, `SCHEDULE_FIRST_DAY = "2000-01-01"`, `SCHEDULE_LAST_DAY = "2100-12-31"`;
  - `isScheduleDay(s: string): boolean` e `scheduleDays(start: string, end: string): number`;
  - `type ActivityRecord`, `type ScheduleRow`, `type ScheduleKind`, `type ScheduleSituation` e
    `buildSchedule(records: readonly ActivityRecord[], today: string): ScheduleRow[]`;
  - `type MoveTarget = { parentId: string | null; converts: boolean }` e
    `moveTargets(rows: readonly ScheduleRow[], id: string): MoveTarget[]`.

- [ ] **Step 1: os testes primeiro.** Em `scripts/check-obras.ts`, o import:

```ts
import {
  buildSchedule,
  moveTargets,
  scheduleDays,
  isScheduleDay,
  SCHEDULE_MAX_DEPTH,
  type ActivityRecord,
} from "../src/lib/obras/schedule";
```

e, antes do `console.log` final:

```ts
const created = new Date("2026-12-01T12:00:00Z");
const act = (id: string, parentId: string | null, position: number, extra: Partial<ActivityRecord> = {}): ActivityRecord => ({
  id,
  parentId,
  position,
  createdAt: created,
  name: id.toUpperCase(),
  startDate: null,
  endDate: null,
  budget: null,
  ...extra,
});
const dd = (s: string) => new Date(`${s}T00:00:00Z`);
const dated = (start: string, end: string, budget: number | null = null) => ({ startDate: dd(start), endDate: dd(end), budget });
const treeA = [
  act("b", null, 7, dated("2026-12-01", "2026-12-10")),
  act("a", null, 3),
  act("a2", "a", 9, dated("2026-12-05", "2026-12-06", 100.1)),
  act("a1", "a", 2, dated("2026-11-01", "2026-11-30", 200.2)),
];

check("schedule: the code comes from the order among siblings, never from the stored position", () => {
  const rows = buildSchedule(treeA, "2026-12-03");
  assert.deepEqual(
    rows.map((r) => [r.id, r.code, r.depth]),
    [["a", "1", 1], ["a1", "1.1", 2], ["a2", "1.2", 2], ["b", "2", 1]],
  );
});

check("schedule: a group takes the first start, the last end, the sum of values and late if any leaf is late", () => {
  const [a] = buildSchedule(treeA, "2026-12-03");
  assert.deepEqual(
    [a.kind, a.start, a.end, a.days, a.budget, a.situation, a.height, a.childCount],
    ["group", "2026-11-01", "2026-12-06", 36, 300.3, "late", 2, 2],
  );
});

check("schedule: an activity is late only after its end day; an undated item stays out of the group values", () => {
  const rows = buildSchedule(
    [act("g", null, 1), act("x", "g", 1, dated("2026-12-01", "2026-12-03", 50)), act("u", "g", 2)],
    "2026-12-03",
  );
  const by = new Map(rows.map((r) => [r.id, r]));
  assert.equal(by.get("x")!.situation, "onTime");
  assert.deepEqual([by.get("u")!.kind, by.get("u")!.situation, by.get("u")!.budget], ["undated", "noDates", null]);
  const g = by.get("g")!;
  assert.deepEqual([g.start, g.end, g.budget, g.situation], ["2026-12-01", "2026-12-03", 50, "onTime"]);
});

check("schedule: an empty group, or one with only undated items, has no dates and asks for them", () => {
  const rows = buildSchedule([act("g", null, 1), act("h", null, 2), act("u", "h", 1)], "2026-12-03");
  assert.deepEqual(
    rows.map((r) => [r.id, r.kind, r.situation]),
    [["g", "undated", "noDates"], ["h", "group", "noDates"], ["u", "undated", "noDates"]],
  );
});

check("schedule: a tie in position falls back to the creation, then to the id", () => {
  const at = (iso: string) => ({ createdAt: new Date(iso) });
  const rows = buildSchedule(
    [act("z", null, 1, at("2026-12-01T10:00:00Z")), act("y", null, 1, at("2026-12-01T09:00:00Z")), act("c", null, 1, at("2026-12-01T10:00:00Z"))],
    "2026-12-03",
  );
  assert.deepEqual(rows.map((r) => r.id), ["y", "c", "z"]);
});

check("schedule: a cycle or an orphan never loops and never vanishes", () => {
  const rows = buildSchedule([act("x", "y", 1), act("y", "x", 2), act("o", "missing", 5), act("r", null, 1)], "2026-12-03");
  assert.equal(rows.length, 4);
  assert.deepEqual(rows.slice(0, 2).map((r) => [r.id, r.code]), [["r", "1"], ["o", "2"]]);
  assert.deepEqual(new Set(rows.slice(2).map((r) => r.id)), new Set(["x", "y"]));
});

check("schedule: days count both ends; dates only from 2000 to 2100", () => {
  assert.equal(scheduleDays("2026-12-01", "2026-12-01"), 1);
  assert.equal(scheduleDays("2026-11-30", "2026-12-01"), 2);
  assert.equal(scheduleDays("2028-02-28", "2028-03-01"), 3);
  assert.ok(isScheduleDay("2000-01-01") && isScheduleDay("2100-12-31"));
  assert.ok(!isScheduleDay("1999-12-31") && !isScheduleDay("2101-01-01"));
  assert.ok(!isScheduleDay("0226-12-01") && !isScheduleDay("2026-02-30"));
});

check("schedule: never into its own subtree nor past 4 levels; into an activity it converts it", () => {
  // 1 a > 1.1 b > 1.1.1 c (activity); 2 d (activity); 3 e > 3.1 f > 3.1.1 g > 3.1.1.1 h (activity)
  const rows = buildSchedule(
    [
      act("a", null, 1),
      act("b", "a", 1),
      act("c", "b", 1, dated("2026-12-01", "2026-12-02")),
      act("d", null, 2, dated("2026-12-01", "2026-12-02")),
      act("e", null, 3),
      act("f", "e", 1),
      act("g", "f", 1),
      act("h", "g", 1, dated("2026-12-01", "2026-12-02")),
    ],
    "2026-12-03",
  );
  const where = (id: string) => moveTargets(rows, id).map((t) => `${t.parentId ?? "root"}${t.converts ? "*" : ""}`);
  assert.deepEqual(where("a"), ["d*", "e"]); // height 3: only under a first-level item outside its own branch
  assert.deepEqual(where("c"), ["root", "a", "d*", "e", "f", "g"]); // not b (its parent), not h (5 levels)
  assert.deepEqual(where("e"), []); // height 4 and already at the root
  assert.equal(SCHEDULE_MAX_DEPTH, 4);
});
```

- [ ] **Step 2:** `npm run check:obras` → falha (`Cannot find module '../src/lib/obras/schedule'`).

- [ ] **Step 3: `src/lib/obras/schedule.ts`.**

```ts
/**
 * The schedule (cronograma) of an obra, pure (no server-only): check:obras, the actions and the screen use it. An item
 * without children is an activity when it has both dates, or an "undated" item (a group still empty, or one that lost
 * its last child); an item with children is a group, whose dates and value come from its descendants (spec etapa 2 §1).
 * The code ("1.2.3") is never stored: it comes from the order among siblings. The stored position only orders: gaps do
 * not matter, and ties fall back to createdAt, then id.
 */
import { dateToDay, isDay } from "@/lib/obras/dates";

export const SCHEDULE_MAX_ITEMS = 500;
export const SCHEDULE_MAX_DEPTH = 4;
export const ACTIVITY_NAME_MAX = 160;
export const ACTIVITY_BUDGET_MAX = 999_999_999_999.99;
/** Activity dates fall in this range, on the screen and in the spreadsheet: a mistyped year never stretches the curve. */
export const SCHEDULE_FIRST_DAY = "2000-01-01";
export const SCHEDULE_LAST_DAY = "2100-12-31";

const DAY_MS = 86_400_000;

/** A real day "AAAA-MM-DD" inside the schedule range. */
export function isScheduleDay(s: string): boolean {
  return isDay(s) && s >= SCHEDULE_FIRST_DAY && s <= SCHEDULE_LAST_DAY;
}

/** Calendar days from start to end, both included. */
export function scheduleDays(start: string, end: string): number {
  return Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / DAY_MS) + 1;
}

/** An item as stored (budget already a number, or null when the member may not see it). */
export type ActivityRecord = {
  id: string;
  parentId: string | null;
  position: number;
  createdAt: Date;
  name: string;
  startDate: Date | null;
  endDate: Date | null;
  budget: number | null;
};

export type ScheduleKind = "activity" | "group" | "undated";
export type ScheduleSituation = "late" | "onTime" | "noDates";

/** One line of the schedule, in display order. Dates as "AAAA-MM-DD" (serializable to the client). */
export type ScheduleRow = {
  id: string;
  parentId: string | null;
  position: number;
  code: string;
  depth: number;
  /** Levels of the subtree, the item included (1 for an item without children). */
  height: number;
  childCount: number;
  name: string;
  kind: ScheduleKind;
  start: string | null;
  end: string | null;
  days: number | null;
  budget: number | null;
  situation: ScheduleSituation;
};

function siblingOrder(a: ActivityRecord, b: ActivityRecord): number {
  return (
    a.position - b.position ||
    a.createdAt.getTime() - b.createdAt.getTime() ||
    (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  );
}

type Span = { start: string | null; end: string | null; budget: number | null; late: boolean; dated: number; height: number };

/**
 * The rows in display order (depth first, siblings in order), each with its code, depth and height, and the values a
 * group takes from its descendants: first start, last end, sum of values (null when none has one), late if any dated
 * leaf ends before `today` (the Brasília day). A record whose parent is not in the list shows at the root; a cycle
 * (never made by the actions, which hold the obra's lock) shows at the end of the first level instead of looping.
 */
export function buildSchedule(records: readonly ActivityRecord[], today: string): ScheduleRow[] {
  const known = new Set(records.map((r) => r.id));
  const kids = new Map<string, ActivityRecord[]>();
  const roots: ActivityRecord[] = [];
  for (const r of records) {
    if (r.parentId !== null && r.parentId !== r.id && known.has(r.parentId)) {
      const list = kids.get(r.parentId);
      if (list) list.push(r);
      else kids.set(r.parentId, [r]);
    } else roots.push(r);
  }
  for (const list of kids.values()) list.sort(siblingOrder);
  roots.sort(siblingOrder);

  const out: ScheduleRow[] = [];
  const seen = new Set<string>();

  function walk(r: ActivityRecord, code: string, depth: number): Span {
    seen.add(r.id);
    const index = out.length;
    out.push({
      id: r.id,
      parentId: r.parentId,
      position: r.position,
      code,
      depth,
      height: 1,
      childCount: 0,
      name: r.name,
      kind: "undated",
      start: null,
      end: null,
      days: null,
      budget: null,
      situation: "noDates",
    });
    const children = (kids.get(r.id) ?? []).filter((c) => !seen.has(c.id));
    if (children.length === 0) {
      if (!r.startDate || !r.endDate) return { start: null, end: null, budget: null, late: false, dated: 0, height: 1 };
      const start = dateToDay(r.startDate);
      const end = dateToDay(r.endDate);
      const late = end < today;
      out[index] = {
        ...out[index],
        kind: "activity",
        start,
        end,
        days: scheduleDays(start, end),
        budget: r.budget,
        situation: late ? "late" : "onTime",
      };
      return { start, end, budget: r.budget, late, dated: 1, height: 1 };
    }
    const span: Span = { start: null, end: null, budget: null, late: false, dated: 0, height: 0 };
    for (const [i, c] of children.entries()) {
      const s = walk(c, `${code}.${i + 1}`, depth + 1);
      if (s.start !== null && (span.start === null || s.start < span.start)) span.start = s.start;
      if (s.end !== null && (span.end === null || s.end > span.end)) span.end = s.end;
      if (s.budget !== null) span.budget = Math.round(((span.budget ?? 0) + s.budget) * 100) / 100;
      span.late ||= s.late;
      span.dated += s.dated;
      span.height = Math.max(span.height, s.height);
    }
    span.height += 1;
    out[index] = {
      ...out[index],
      kind: "group",
      height: span.height,
      childCount: children.length,
      start: span.start,
      end: span.end,
      days: span.start !== null && span.end !== null ? scheduleDays(span.start, span.end) : null,
      budget: span.budget,
      situation: span.dated === 0 ? "noDates" : span.late ? "late" : "onTime",
    };
    return span;
  }

  for (const [i, r] of roots.entries()) walk(r, String(i + 1), 1);
  let next = roots.length;
  for (const r of [...records].sort(siblingOrder)) if (!seen.has(r.id)) walk(r, String(++next), 1);
  return out;
}

export type MoveTarget = { parentId: string | null; converts: boolean };

/**
 * Where an item may go (spec §1, "Mover"): the first level (when it is not there) or any item outside its own subtree,
 * other than its current parent, as long as the moved subtree still fits in SCHEDULE_MAX_DEPTH levels. `converts` = the
 * new parent is an activity, which becomes a group (its dates and value are cleared, after a confirmation). `rows` in
 * display order, as buildSchedule returns them (parents before children: one pass finds the subtree).
 */
export function moveTargets(rows: readonly ScheduleRow[], id: string): MoveTarget[] {
  const self = rows.find((r) => r.id === id);
  if (!self) return [];
  const inside = new Set([id]);
  for (const r of rows) if (r.parentId !== null && inside.has(r.parentId)) inside.add(r.id);
  const targets: MoveTarget[] = [];
  if (self.depth > 1) targets.push({ parentId: null, converts: false });
  for (const r of rows) {
    if (inside.has(r.id) || r.id === self.parentId) continue;
    if (r.depth + self.height > SCHEDULE_MAX_DEPTH) continue;
    targets.push({ parentId: r.id, converts: r.kind === "activity" });
  }
  return targets;
}
```

- [ ] **Step 4:** `npm run check:obras` → passa (28 antigas + 8 novas). Cinco checagens. Commit
  `[Obras] - Monta o cronograma em árvore a partir da ordem dos itens`.

### Task 3: leitura da planilha

**Files:** Create `src/lib/obras/schedule-import.ts`; Modify `scripts/check-obras.ts`.

**Interfaces:**
- Consumes: `ACTIVITY_BUDGET_MAX`, `ACTIVITY_NAME_MAX`, `SCHEDULE_MAX_DEPTH`, `SCHEDULE_MAX_ITEMS`, `isScheduleDay`
  (Task 2); `dateToDay`, `isDay` de `dates.ts`.
- Produces:
  - `type ScheduleCell = string | number | null`;
  - `type ImportErrorCode`, `type ImportWarningCode`, `type ImportIssue<C>`, `type ImportItem`, `type ScheduleImport`;
  - `SCHEDULE_HEADERS`, `headerKey(text)`;
  - `parseImportDay(cell: ScheduleCell): string | null` e `parseBrlAmount(cell: ScheduleCell): number | null`;
  - `parseScheduleRows(rows: readonly (readonly ScheduleCell[])[]): ScheduleImport`;
  - `xlsxScheduleRows(excel: { Workbook: new () => Workbook }, data: ArrayBuffer): Promise<ScheduleCell[][]>`.

- [ ] **Step 1: os testes primeiro.** Em `scripts/check-obras.ts`, os imports:

```ts
import ExcelJS from "exceljs";
import { parseScheduleRows, parseImportDay, parseBrlAmount, xlsxScheduleRows } from "../src/lib/obras/schedule-import";
```

as verificações síncronas (antes do fim do arquivo):

```ts
check("schedule sheet: headers without case or accents, siblings by number, gaps renumbered with the old code kept", () => {
  const r = parseScheduleRows([
    [],
    ["Item", "Descrição", "Data Início", "Término", "Valor Orçado"],
    ["1", "Fundação", null, null, null],
    ["1.10", "Estacas", "01/12/2026", "05/12/2026", "1.234,56"],
    ["1.2", "Sapatas", "2026-12-06", "2026-12-10", 1500],
    ["3", "Estrutura", "06/12/2026 08:00", "20/12/2026", ""],
  ]);
  assert.deepEqual(r.errors, []);
  assert.deepEqual(
    r.items.map((i) => [i.original, i.code, i.group]),
    [["1", "1", true], ["1.2", "1.1", false], ["1.10", "1.2", false], ["3", "2", false]],
  );
  const estacas = r.items.find((i) => i.original === "1.10")!;
  assert.deepEqual(
    [estacas.line, estacas.start, estacas.end, estacas.budget, estacas.raw.value],
    [4, "2026-12-01", "2026-12-05", 1234.56, "1.234,56"],
  );
  assert.equal(r.items[3].start, "2026-12-06"); // the hour another system wrote is dropped
  assert.deepEqual(r.warnings, [{ line: 4, code: "renumbered", count: 3 }]);
});

check("schedule sheet: the main header name wins over a synonym in another column", () => {
  const r = parseScheduleRows([["Item", "Código", "Nome", "Início", "Fim"], ["9", "1", "A", "01/12/2026", "02/12/2026"]]);
  assert.deepEqual(r.items.map((i) => i.key), ["1"]);
});

check("schedule sheet: dates in text, an Excel serial, never a 2-digit year, only 2000 to 2100", () => {
  assert.equal(parseImportDay("3/12/2026"), "2026-12-03");
  assert.equal(parseImportDay("2026-12-03T10:00:00Z"), "2026-12-03");
  assert.equal(parseImportDay("03/12/2026 14:30:00"), "2026-12-03");
  assert.equal(parseImportDay(46359), "2026-12-03");
  assert.equal(parseImportDay("03/12/26"), null);
  assert.equal(parseImportDay("31/02/2026"), null);
  assert.equal(parseImportDay("Wed Dec 02 2026 21:00:00 GMT-0300"), null); // what cell.text gives for a date
  const r = parseScheduleRows([
    ["código", "nome", "início", "fim"],
    ["1", "A", "01/01/1999", "02/01/1999"],
    ["2", "B", 46359, 46360],
  ]);
  assert.deepEqual(r.errors, [{ line: 2, code: "dateRange" }]);
  assert.deepEqual([r.items[1].start, r.items[1].end], ["2026-12-03", "2026-12-04"]);
});

check("schedule sheet: amounts in reais, read the Brazilian way", () => {
  assert.equal(parseBrlAmount("1.234,56"), 1234.56);
  assert.equal(parseBrlAmount("1234,5"), 1234.5);
  assert.equal(parseBrlAmount("R$ 1.234"), 1234);
  assert.equal(parseBrlAmount("1.234"), 1234);
  assert.equal(parseBrlAmount("1234.56"), 1234.56);
  assert.equal(parseBrlAmount(1500.456), 1500.46);
  assert.equal(parseBrlAmount("1,234.56"), null); // English format: refused, never misread
  assert.equal(parseBrlAmount("-3"), null);
  assert.equal(parseBrlAmount(1e15), null);
  assert.equal(parseBrlAmount("abc"), null);
});

check("schedule sheet: each problem points at its line", () => {
  const r = parseScheduleRows([
    ["codigo", "nome", "inicio", "fim", "valor"],
    ["1", "A", "01/12/2026", "02/12/2026", ""],
    ["1", "Repetido", "01/12/2026", "02/12/2026", ""],
    ["1.a", "X", "", "", ""],
    ["0", "Zero", "", "", ""],
    ["1.1.1.1.1", "Fundo", "", "", ""],
    ["5.1", "Sem pai", "01/12/2026", "02/12/2026", ""],
    ["2", "", "01/12/2026", "02/12/2026", ""],
    ["3", "x".repeat(161), "01/12/2026", "02/12/2026", ""],
    ["4", "Sem fim", "01/12/2026", "", ""],
    ["6", "Invertida", "10/12/2026", "01/12/2026", ""],
    ["7", "Valor", "01/12/2026", "02/12/2026", "-5"],
    ["8", "Grupo", "01/12/2026", "02/12/2026", "10"],
    ["8.1", "Filho", "01/12/2026", "02/12/2026", ""],
  ]);
  assert.deepEqual(
    r.errors.map((e) => [e.line, e.code]),
    [
      [3, "codeRepeated"],
      [4, "codeFormat"],
      [5, "codeFormat"],
      [6, "tooDeep"],
      [7, "parentMissing"],
      [8, "nameMissing"],
      [9, "nameLong"],
      [10, "dateMissing"],
      [11, "endBeforeStart"],
      [12, "valueInvalid"],
    ],
  );
  assert.ok(r.warnings.some((w) => w.line === 13 && w.code === "groupFieldsIgnored"));
});

check("schedule sheet: no header, nothing below it, more than 500 items", () => {
  assert.deepEqual(parseScheduleRows([["nome", "inicio"], ["A", "01/12/2026"]]).errors, [{ line: 1, code: "header" }]);
  assert.deepEqual(parseScheduleRows([[], [null, ""]]).errors, [{ line: 1, code: "empty" }]);
  assert.deepEqual(parseScheduleRows([["codigo", "nome", "inicio", "fim"]]).errors, [{ line: 1, code: "empty" }]);
  const many = [
    ["codigo", "nome", "inicio", "fim"],
    ...Array.from({ length: 501 }, (_, i) => [String(i + 1), "A", "01/12/2026", "02/12/2026"]),
  ];
  assert.deepEqual(parseScheduleRows(many).errors, [{ line: 502, code: "tooMany" }]);
});
```

e o fim do arquivo passa a ser assíncrono (o `console.log` final atual sai daqui de dentro):

```ts
async function checkAsync(name: string, fn: () => Promise<void>): Promise<void> {
  await fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

async function main() {
  await checkAsync("schedule sheet: an .xlsx is read by value — a date by its UTC parts, a number stays a number", async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Cronograma");
    ws.addRow(["Código", "Nome", "Início", "Fim", "Valor"]);
    ws.addRow([]);
    ws.addRow([
      "1",
      { richText: [{ text: "Funda" }, { text: "ção" }] },
      new Date(Date.UTC(2026, 11, 3)),
      { formula: "C3+4", result: new Date(Date.UTC(2026, 11, 7)) },
      1234.5,
    ]);
    // Date cells keep a date format, so exceljs reads them back as Date (the path that must never use cell.text).
    ws.getCell("C3").numFmt = "dd/mm/yyyy";
    ws.getCell("D3").numFmt = "dd/mm/yyyy";
    ws.addRow(["2", "Serial", 46359, 46360, "1.234,56"]);
    wb.addWorksheet("Outra").addRow(["ignorada"]);
    const data = (await wb.xlsx.writeBuffer()) as ArrayBuffer;

    const rows = await xlsxScheduleRows(ExcelJS, data);
    assert.deepEqual([rows[2][0], rows[2][1], rows[2][2], rows[2][4]], ["1", "Fundação", "2026-12-03", 1234.5]);
    const r = parseScheduleRows(rows);
    assert.deepEqual(r.errors, []);
    assert.deepEqual(
      r.items.map((i) => [i.line, i.name, i.start, i.end, i.budget]),
      [
        [3, "Fundação", "2026-12-03", "2026-12-07", 1234.5],
        [4, "Serial", "2026-12-03", "2026-12-04", 1234.56],
      ],
    );
  });

  console.log(`\n${passed} verificações do módulo Obras passaram.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
```

- [ ] **Step 2:** `npm run check:obras` → falha (`Cannot find module '../src/lib/obras/schedule-import'`).

- [ ] **Step 3: `src/lib/obras/schedule-import.ts`.**

```ts
/**
 * The schedule spreadsheet (spec etapa 2 §1, "Importar planilha"), pure: the browser reads the file and shows the
 * preview with it, and importSchedule runs it again on the server over the same cells (the preview is never trusted).
 * check:obras imports it with exceljs passed in; the browser loads exceljs only when a file is chosen.
 */
import type { CellValue, Workbook } from "exceljs";
import { dateToDay, isDay } from "@/lib/obras/dates";
import {
  ACTIVITY_BUDGET_MAX,
  ACTIVITY_NAME_MAX,
  SCHEDULE_MAX_DEPTH,
  SCHEDULE_MAX_ITEMS,
  isScheduleDay,
} from "@/lib/obras/schedule";

/** A cell as it travels to the server: text, a number (an .xlsx number cell) or empty. .xlsx dates come as "AAAA-MM-DD". */
export type ScheduleCell = string | number | null;

export type ImportErrorCode =
  | "header"
  | "empty"
  | "tooMany"
  | "codeFormat"
  | "codeRepeated"
  | "tooDeep"
  | "parentMissing"
  | "nameMissing"
  | "nameLong"
  | "dateMissing"
  | "dateInvalid"
  | "dateRange"
  | "endBeforeStart"
  | "valueInvalid";
export type ImportWarningCode = "groupFieldsIgnored" | "renumbered";
/** `line` is the spreadsheet line (1 = the first line of the file); `count` only for "renumbered". */
export type ImportIssue<C extends string = ImportErrorCode | ImportWarningCode> = { line: number; code: C; count?: number };

export type ImportItem = {
  line: number;
  /** The code as typed ("01.10"). */
  original: string;
  /** Normalized ("1.10"): what the tree is built from. */
  key: string;
  /** The code it will have, from the order among siblings ("1.2" when 1.10 is the second child). */
  code: string;
  parentKey: string | null;
  depth: number;
  name: string;
  group: boolean;
  /** What the cells said, shown in the preview next to what was understood. */
  raw: { start: string; end: string; value: string };
  start: string | null;
  end: string | null;
  budget: number | null;
};

export type ScheduleImport = {
  /** In tree order (parents first, siblings by number). */
  items: ImportItem[];
  errors: ImportIssue<ImportErrorCode>[];
  warnings: ImportIssue<ImportWarningCode>[];
};

type Column = "codigo" | "nome" | "inicio" | "fim" | "valor";

/**
 * Header names of each column, compared by headerKey. The first name of a list wins over the others (a sheet with
 * "Item" and "Código" uses "Código"). The synonyms come from the export of the system in use today.
 */
export const SCHEDULE_HEADERS: Record<Column, readonly string[]> = {
  codigo: ["codigo", "cod", "item", "edt", "eap", "wbs"],
  nome: ["nome", "descricao", "atividade", "tarefa", "servico"],
  inicio: ["inicio", "datainicio", "dtinicio", "inicioprevisto"],
  fim: ["fim", "termino", "datafim", "datatermino", "dtfim", "dttermino", "fimprevisto", "terminoprevisto"],
  valor: ["valor", "valororcado", "orcado", "orcamento", "custo", "custoorcado", "custoprevisto"],
};

/** A header without case, accents, spaces, ".", "-" or "_" ("Data Início" → "datainicio"). */
export function headerKey(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[\s._-]+/g, "");
}

const cellText = (c: ScheduleCell | undefined): string => (c == null ? "" : typeof c === "number" ? String(c) : c.trim());

function columnsOf(row: readonly ScheduleCell[]): Partial<Record<Column, number>> {
  const keys = Array.from(row, (c) => headerKey(cellText(c)));
  const out: Partial<Record<Column, number>> = {};
  for (const column of Object.keys(SCHEDULE_HEADERS) as Column[]) {
    for (const name of SCHEDULE_HEADERS[column]) {
      const at = keys.indexOf(name);
      if (at !== -1) {
        out[column] = at;
        break;
      }
    }
  }
  return out;
}

const EXCEL_EPOCH = Date.UTC(1899, 11, 30);
const EXCEL_LAST_SERIAL = 2_958_465; // 31/12/9999

/**
 * A date cell: "dd/mm/aaaa" (day and month with 1 or 2 digits) or "aaaa-mm-dd", with any time after it dropped
 * ("03/12/2026 14:30"), or an Excel serial (days since 30/12/1899: an .xlsx date cell without the date format). Null
 * when it is not a real day; a 2-digit year is never read as 00xx. The 2000-2100 range is checked by the caller.
 */
export function parseImportDay(cell: ScheduleCell): string | null {
  if (typeof cell === "number") {
    if (!Number.isFinite(cell) || cell < 1 || cell > EXCEL_LAST_SERIAL) return null;
    return new Date(EXCEL_EPOCH + Math.floor(cell) * 86_400_000).toISOString().slice(0, 10);
  }
  const s = (cell ?? "").trim();
  const br = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:[ T]\d{1,2}:\d{2}(?::\d{2})?)?$/.exec(s);
  const iso = /^(\d{4})-(\d{2})-(\d{2})(?:[ T]\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/.exec(s);
  const day = br
    ? `${br[3]}-${br[2].padStart(2, "0")}-${br[1].padStart(2, "0")}`
    : iso
      ? `${iso[1]}-${iso[2]}-${iso[3]}`
      : null;
  return day !== null && isDay(day) ? day : null;
}

/**
 * An amount in reais: "1.234,56", "1234,56", "R$ 1.234", "1234.56" (a CSV with a decimal point) or an .xlsx number. A
 * point followed by exactly three digits is a thousands separator ("1.234" = 1234, the Brazilian reading; the preview
 * shows what was understood). Null when it is not a valid amount: negative, over the limit, "1,234.56" or anything else.
 */
export function parseBrlAmount(cell: ScheduleCell): number | null {
  let n: number;
  if (typeof cell === "number") n = cell;
  else {
    const s = (cell ?? "").replace(/R\$/gi, "").replace(/[\s ]/g, "");
    if (/^\d{1,3}(\.\d{3})*,\d{1,2}$|^\d+,\d{1,2}$/.test(s)) n = Number(s.replace(/\./g, "").replace(",", "."));
    else if (/^\d{1,3}(\.\d{3})+$/.test(s)) n = Number(s.replace(/\./g, ""));
    else if (/^\d+(\.\d{1,2})?$/.test(s)) n = Number(s);
    else return null;
  }
  if (!Number.isFinite(n) || n < 0 || n > ACTIVITY_BUDGET_MAX) return null;
  return Math.round(n * 100) / 100;
}

const segments = (key: string) => key.split(".").map(Number);

function byNumber(a: ImportItem, b: ImportItem): number {
  const x = segments(a.key);
  const y = segments(b.key);
  for (let i = 0; i < Math.min(x.length, y.length); i++) if (x[i] !== y[i]) return x[i] - y[i];
  return x.length - y.length;
}

/**
 * The cells of a sheet (first non-empty line = the headers) as the items to create, with every problem tied to its
 * line. Nothing is imported while `errors` is not empty. Siblings follow the NUMBER of their codes (1.2 before 1.10);
 * a gap is renumbered ("renumbered" warning, the preview shows the old code). Data or value on a group line is ignored
 * ("groupFieldsIgnored").
 */
export function parseScheduleRows(rows: readonly (readonly ScheduleCell[])[]): ScheduleImport {
  const errors: ImportIssue<ImportErrorCode>[] = [];
  const warnings: ImportIssue<ImportWarningCode>[] = [];
  const blank = (row: readonly ScheduleCell[]) => Array.from(row, cellText).every((t) => t === "");
  const first = rows.findIndex((row) => !blank(row));
  if (first === -1) return { items: [], errors: [{ line: 1, code: "empty" }], warnings };
  const col = columnsOf(rows[first]);
  if (col.codigo === undefined || col.nome === undefined || col.inicio === undefined || col.fim === undefined) {
    return { items: [], errors: [{ line: first + 1, code: "header" }], warnings };
  }
  const cell = (row: readonly ScheduleCell[], c: Column): ScheduleCell => {
    const at = col[c];
    return at === undefined ? null : (row[at] ?? null);
  };

  const items: ImportItem[] = [];
  const cells: { start: ScheduleCell; end: ScheduleCell; value: ScheduleCell }[] = [];
  const keys = new Set<string>();
  for (let i = first + 1; i < rows.length; i++) {
    const row = rows[i];
    if (blank(row)) continue;
    const line = i + 1;
    const original = cellText(cell(row, "codigo"));
    if (!/^\d+(\.\d+)*$/.test(original) || segments(original).some((s) => s < 1)) {
      errors.push({ line, code: "codeFormat" });
      continue;
    }
    const segs = segments(original);
    if (segs.length > SCHEDULE_MAX_DEPTH) {
      errors.push({ line, code: "tooDeep" });
      continue;
    }
    const key = segs.join(".");
    if (keys.has(key)) {
      errors.push({ line, code: "codeRepeated" });
      continue;
    }
    keys.add(key);
    const name = cellText(cell(row, "nome"));
    if (!name) errors.push({ line, code: "nameMissing" });
    else if (name.length > ACTIVITY_NAME_MAX) errors.push({ line, code: "nameLong" });
    const start = cell(row, "inicio");
    const end = cell(row, "fim");
    const value = cell(row, "valor");
    cells.push({ start, end, value });
    items.push({
      line,
      original,
      key,
      code: key,
      parentKey: segs.length > 1 ? segs.slice(0, -1).join(".") : null,
      depth: segs.length,
      name,
      group: false,
      raw: { start: cellText(start), end: cellText(end), value: cellText(value) },
      start: null,
      end: null,
      budget: null,
    });
  }
  if (items.length === 0 && errors.length === 0) return { items, errors: [{ line: first + 1, code: "empty" }], warnings };
  if (items.length > SCHEDULE_MAX_ITEMS) errors.push({ line: items[SCHEDULE_MAX_ITEMS].line, code: "tooMany" });

  const parents = new Set(items.flatMap((it) => (it.parentKey === null ? [] : [it.parentKey])));
  for (const [n, it] of items.entries()) {
    if (it.parentKey !== null && !keys.has(it.parentKey)) errors.push({ line: it.line, code: "parentMissing" });
    if (parents.has(it.key)) {
      it.group = true;
      if (it.raw.start || it.raw.end || it.raw.value) warnings.push({ line: it.line, code: "groupFieldsIgnored" });
      continue;
    }
    if (!it.raw.start || !it.raw.end) errors.push({ line: it.line, code: "dateMissing" });
    else {
      const start = parseImportDay(cells[n].start);
      const end = parseImportDay(cells[n].end);
      if (start === null || end === null) errors.push({ line: it.line, code: "dateInvalid" });
      else if (!isScheduleDay(start) || !isScheduleDay(end)) errors.push({ line: it.line, code: "dateRange" });
      else if (end < start) errors.push({ line: it.line, code: "endBeforeStart" });
      else {
        it.start = start;
        it.end = end;
      }
    }
    if (it.raw.value) {
      const budget = parseBrlAmount(cells[n].value);
      if (budget === null) errors.push({ line: it.line, code: "valueInvalid" });
      else it.budget = budget;
    }
  }

  items.sort(byNumber);
  const count = new Map<string | null, number>();
  const codeOf = new Map<string, string>();
  for (const it of items) {
    const n = (count.get(it.parentKey) ?? 0) + 1;
    count.set(it.parentKey, n);
    const parentCode = it.parentKey === null ? null : (codeOf.get(it.parentKey) ?? it.parentKey);
    it.code = parentCode === null ? String(n) : `${parentCode}.${n}`;
    codeOf.set(it.key, it.code);
  }
  const renumbered = items.filter((it) => it.code !== it.key);
  if (renumbered.length > 0) {
    warnings.push({ line: Math.min(...renumbered.map((it) => it.line)), code: "renumbered", count: renumbered.length });
  }
  const byLine = (a: { line: number }, b: { line: number }) => a.line - b.line;
  return { items, errors: errors.sort(byLine), warnings: warnings.sort(byLine) };
}

/** One .xlsx cell by its value, never by `cell.text` (for a date, exceljs puts Date.toString() in the browser's zone there). */
function cellValue(value: CellValue): ScheduleCell {
  const v = value !== null && typeof value === "object" && "result" in value ? value.result : value;
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : dateToDay(v); // exceljs reads Excel dates as UTC
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string") return v.trim() || null;
  if (typeof v === "boolean") return String(v);
  if (v !== null && typeof v === "object" && "richText" in v) return v.richText.map((p) => p.text).join("").trim() || null;
  if (v !== null && typeof v === "object" && "text" in v) return String(v.text).trim() || null; // a link
  return null;
}

/**
 * The first worksheet of an .xlsx as rows of cells for parseScheduleRows. Empty lines stay as empty rows, so line
 * numbers match the file. exceljs comes in as a parameter, as in xlsxSheets.
 */
export async function xlsxScheduleRows(
  excel: { Workbook: new () => Workbook },
  data: ArrayBuffer,
): Promise<ScheduleCell[][]> {
  const wb = new excel.Workbook();
  await wb.xlsx.load(data);
  const sheet = wb.worksheets[0];
  const rows: ScheduleCell[][] = [];
  sheet?.eachRow({ includeEmpty: true }, (row, rowNumber) => {
    const cells: ScheduleCell[] = [];
    row.eachCell({ includeEmpty: true }, (c, column) => {
      cells[column - 1] = cellValue(c.value);
    });
    rows[rowNumber - 1] = Array.from(cells, (c) => c ?? null);
  });
  return Array.from(rows, (r) => r ?? []);
}
```

Se o typecheck reclamar do estreitamento por `in` nos tipos do exceljs (`CellFormulaValue`, `CellRichTextValue`,
`CellHyperlinkValue`), troque cada teste por um cast local para o tipo do exceljs, sem mudar a regra.

- [ ] **Step 4:** `npm run check:obras` → passa (36 + 7 = 43). Cinco checagens. Commit
  `[Obras] - Lê a planilha do cronograma com prévia e erros por linha`.

### Task 4: validação, consultas, trava e actions

**Files:** Create `src/lib/validations/obra-activity.ts`, `src/lib/queries/obra-activities.ts`,
`src/app/actions/obra-activities.ts`.

**Interfaces:**
- Consumes: Task 2 (`buildSchedule`, `moveTargets`, limites, `isScheduleDay`), Task 3 (`parseScheduleRows`,
  `ScheduleCell`, `ImportIssue`, `ImportErrorCode`).
- Produces:
  - `activitySchema`, `type ActivityInput = { name: string; startDate?: string; endDate?: string; budget?: number | null }`,
    `scheduleRowsSchema`;
  - `readActivityRecords(client, organizationId, obraId): Promise<ActivityRecord[]>`,
    `lockObraSchedule(tx, organizationId, obraId): Promise<void>` (o 4b usa no `saveRdo`),
    `listObraSchedule(organizationId, obraId, { withBudget }): Promise<ScheduleRow[]>`;
  - `type ActivityResult = { ok: true } | { ok: false; error: ActivityError }`, com
    `ActivityError = "unauthorized" | "forbidden" | "invalid" | "not_found" | "closed" | "limit" | "needs_confirm" | "has_children" | "unknown"`;
  - `type ImportResult = { ok: true; count: number } | { ok: false; error: ActivityError; issues?: ImportIssue<ImportErrorCode>[] }`;
  - `createActivity(obraId, parentId: string | null, input, convertParent = false)`,
    `updateActivity(id, input)`, `moveActivity(id, parentId: string | null, convertParent = false)`,
    `reorderActivity(id, direction: "up" | "down")`, `deleteActivity(id)`,
    `importSchedule(obraId, rows: ScheduleCell[][], replace = false)`.

- [ ] **Step 1: `src/lib/validations/obra-activity.ts`.**

```ts
import { z } from "zod";
import { ACTIVITY_BUDGET_MAX, ACTIVITY_NAME_MAX, isScheduleDay } from "@/lib/obras/schedule";

const day = z
  .string()
  .trim()
  .refine((s) => s === "" || isScheduleDay(s))
  .optional();

/**
 * An item of the schedule (spec etapa 2 §1): both dates or none (none = a group, or an item waiting for dates), the
 * end not before the start, the value only with dates. Whether this item may have dates (a group may not; an activity
 * keeps them) is checked by the action, which knows the item.
 */
export const activitySchema = z
  .object({
    name: z.string().trim().min(1).max(ACTIVITY_NAME_MAX),
    startDate: day,
    endDate: day,
    budget: z.number().min(0).max(ACTIVITY_BUDGET_MAX).nullable().optional(),
  })
  .refine((v) => !v.startDate === !v.endDate, { path: ["endDate"] })
  .refine((v) => !v.startDate || !v.endDate || v.endDate >= v.startDate, { path: ["endDate"] })
  .refine((v) => v.budget == null || Boolean(v.startDate), { path: ["budget"] });

export type ActivityInput = z.input<typeof activitySchema>;

/** The cells the browser sends to importSchedule: a cap on the shape only; parseScheduleRows judges the content. */
export const scheduleRowsSchema = z
  .array(z.array(z.union([z.string().max(500), z.number(), z.null()])).max(30))
  .max(2000);
```

- [ ] **Step 2: `src/lib/queries/obra-activities.ts`.**

```ts
import "server-only";
import type { Prisma } from "@prisma/client";
import { tenantDb } from "@/lib/tenant-db";
import { brasiliaDay } from "@/lib/obras/dates";
import { buildSchedule, type ActivityRecord, type ScheduleRow } from "@/lib/obras/schedule";

/**
 * Every item of an obra's schedule as stored. `client` is tenantDb or a transaction of it (the actions read inside the
 * transaction, after lockObraSchedule); organizationId goes in the filter by hand, so the read never leans on the
 * extension alone inside a transaction. At most SCHEDULE_MAX_ITEMS exist (the actions refuse more).
 */
export async function readActivityRecords(
  client: Pick<Prisma.TransactionClient, "obraActivity">,
  organizationId: string,
  obraId: string,
): Promise<ActivityRecord[]> {
  const rows = await client.obraActivity.findMany({
    where: { organizationId, obraId },
    select: {
      id: true,
      parentId: true,
      position: true,
      createdAt: true,
      name: true,
      startDate: true,
      endDate: true,
      budget: true,
    },
    take: 2000,
  });
  return rows.map((r) => ({ ...r, budget: r.budget == null ? null : Number(r.budget) }));
}

/**
 * Serializes every change to one obra's schedule (spec etapa 2 §5): a per-obra advisory lock held until the surrounding
 * transaction ends. Call it first inside the transaction, then read what you decide on. `obraId` must be the one read
 * from the database (the obra found by id, or the RDO's in saveRdo), never the client's string.
 */
export async function lockObraSchedule(
  tx: Pick<Prisma.TransactionClient, "$queryRaw">,
  organizationId: string,
  obraId: string,
): Promise<void> {
  // `SELECT 1 FROM` avoids returning a void column (as lockTaskBoard).
  await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtext(${`obra_schedule:${organizationId}:${obraId}`}))`;
}

/**
 * The Planejamento tab (spec §1). Without `withBudget` (OWNER/ADMIN or the finance screen, resolved by the page) the
 * values are dropped here, before the tree is built, so no amount and no group sum reaches the client (spec §4).
 */
export async function listObraSchedule(
  organizationId: string,
  obraId: string,
  opts: { withBudget: boolean },
): Promise<ScheduleRow[]> {
  const records = await readActivityRecords(tenantDb(organizationId), organizationId, obraId);
  return buildSchedule(opts.withBudget ? records : records.map((r) => ({ ...r, budget: null })), brasiliaDay());
}
```

- [ ] **Step 3: `src/app/actions/obra-activities.ts`.**

```ts
"use server";

import { revalidatePath } from "next/cache";
import type { Prisma } from "@prisma/client";
import { getOrgContext, hasRole } from "@/lib/tenant";
import { canUseScreen } from "@/lib/access";
import { tenantDb, type TenantDb } from "@/lib/tenant-db";
import { activitySchema, scheduleRowsSchema, type ActivityInput } from "@/lib/validations/obra-activity";
import { buildSchedule, moveTargets, SCHEDULE_MAX_DEPTH, SCHEDULE_MAX_ITEMS, type ScheduleRow } from "@/lib/obras/schedule";
import { parseScheduleRows, type ImportErrorCode, type ImportIssue, type ScheduleCell } from "@/lib/obras/schedule-import";
import { lockObraSchedule, readActivityRecords } from "@/lib/queries/obra-activities";
import { brasiliaDay, dayToDate } from "@/lib/obras/dates";

export type ActivityError =
  | "unauthorized"
  | "forbidden"
  | "invalid"
  | "not_found"
  | "closed"
  | "limit"
  | "needs_confirm"
  | "has_children"
  | "unknown";
export type ActivityResult = { ok: true } | { ok: false; error: ActivityError };
export type ImportResult =
  | { ok: true; count: number }
  | { ok: false; error: ActivityError; issues?: ImportIssue<ImportErrorCode>[] };

const fail = (error: ActivityError) => ({ ok: false as const, error });
const isId = (s: unknown): s is string => typeof s === "string" && s.length > 0 && s.length <= 64;
type Tx = Pick<Prisma.TransactionClient, "obraActivity">;

/** Screen first (guide 04), then the role: the schedule is edited by OWNER/ADMIN (spec §4). */
async function adminContext() {
  const ctx = await getOrgContext();
  if (!ctx || !canUseScreen(ctx, "obras")) return { error: "unauthorized" as const };
  if (!hasRole(ctx.role, "ADMIN")) return { error: "forbidden" as const };
  return { ctx };
}

/** The obra as stored: its id is the lock key (never the client's string); DONE/ARCHIVED → closed (spec §1). */
async function openObra(db: TenantDb, obraId: unknown): Promise<{ id: string } | { error: ActivityError }> {
  if (!isId(obraId)) return { error: "invalid" };
  const obra = await db.obra.findFirst({ where: { id: obraId }, select: { id: true, status: true } });
  if (!obra) return { error: "not_found" };
  if (obra.status === "DONE" || obra.status === "ARCHIVED") return { error: "closed" };
  return { id: obra.id };
}

/** The obra of an item, as stored. */
async function obraOfActivity(db: TenantDb, id: unknown): Promise<{ id: string } | { error: ActivityError }> {
  if (!isId(id)) return { error: "invalid" };
  const item = await db.obraActivity.findFirst({ where: { id }, select: { obraId: true } });
  return item ? openObra(db, item.obraId) : { error: "not_found" };
}

/**
 * Runs `fn` in a transaction under the obra's lock, with the schedule read AFTER the lock (spec §5): two admins, or an
 * admin and an RDO saving progress (4b), never decide on the same stale state.
 */
async function underLock(
  org: string,
  obraId: string,
  fn: (tx: Tx, rows: ScheduleRow[]) => Promise<ActivityResult>,
): Promise<ActivityResult> {
  return tenantDb(org).$transaction(async (tx) => {
    await lockObraSchedule(tx, org, obraId);
    const rows = buildSchedule(await readActivityRecords(tx, org, obraId), brasiliaDay());
    return fn(tx, rows);
  });
}

/** Dates and value as stored: both dates or none; the value only with dates, and 0 counts as none. */
function datesOf(v: { startDate?: string; endDate?: string; budget?: number | null }) {
  const dated = Boolean(v.startDate && v.endDate);
  return {
    startDate: dated ? dayToDate(v.startDate!) : null,
    endDate: dated ? dayToDate(v.endDate!) : null,
    budget: dated && v.budget != null && v.budget > 0 ? Math.round(v.budget * 100) / 100 : null,
  };
}

const CLEARED = { startDate: null, endDate: null, budget: null };
const nextPosition = (rows: ScheduleRow[], parentId: string | null) =>
  Math.max(0, ...rows.filter((r) => r.parentId === parentId).map((r) => r.position)) + 1;

/**
 * A new item at the end of its parent (spec §1). With dates it is an activity; without, a group waiting for children.
 * Under an activity, that activity becomes a group and loses its dates and value: only with `convertParent`
 * (needs_confirm otherwise, nothing changed).
 */
export async function createActivity(
  obraId: string,
  parentId: string | null,
  input: ActivityInput,
  convertParent = false,
): Promise<ActivityResult> {
  const gate = await adminContext();
  if (!gate.ctx) return fail(gate.error);
  const parsed = activitySchema.safeParse(input);
  if (!parsed.success || (parentId !== null && !isId(parentId))) return fail("invalid");
  const org = gate.ctx.organizationId;
  try {
    const obra = await openObra(tenantDb(org), obraId);
    if ("error" in obra) return fail(obra.error);
    const out = await underLock(org, obra.id, async (tx, rows) => {
      if (rows.length >= SCHEDULE_MAX_ITEMS) return fail("limit");
      const parent = parentId === null ? null : rows.find((r) => r.id === parentId);
      if (parent === undefined || (parent !== null && parent.depth >= SCHEDULE_MAX_DEPTH)) return fail("invalid");
      if (parent?.kind === "activity" && !convertParent) return fail("needs_confirm");
      if (parent?.kind === "activity") {
        await tx.obraActivity.updateMany({ where: { id: parent.id, organizationId: org }, data: CLEARED });
      }
      await tx.obraActivity.create({
        data: {
          organizationId: org,
          obraId: obra.id,
          parentId: parent?.id ?? null,
          position: nextPosition(rows, parent?.id ?? null),
          name: parsed.data.name,
          ...datesOf(parsed.data),
        },
      });
      return { ok: true };
    });
    if (out.ok) revalidatePath(`/app/obras/${obra.id}`);
    return out;
  } catch (error) {
    console.error("[obras] create activity failed", error);
    return fail("unknown");
  }
}

/** Name, dates and value. A group keeps only its name; an activity keeps both dates; an undated item: both or none. */
export async function updateActivity(id: string, input: ActivityInput): Promise<ActivityResult> {
  const gate = await adminContext();
  if (!gate.ctx) return fail(gate.error);
  const parsed = activitySchema.safeParse(input);
  if (!parsed.success) return fail("invalid");
  const org = gate.ctx.organizationId;
  try {
    const obra = await obraOfActivity(tenantDb(org), id);
    if ("error" in obra) return fail(obra.error);
    const out = await underLock(org, obra.id, async (tx, rows) => {
      const row = rows.find((r) => r.id === id);
      if (!row) return fail("not_found");
      const dates = datesOf(parsed.data);
      if (row.kind === "group" && (dates.startDate !== null || dates.budget !== null)) return fail("invalid");
      if (row.kind === "activity" && dates.startDate === null) return fail("invalid");
      await tx.obraActivity.updateMany({
        where: { id, organizationId: org },
        data: row.kind === "group" ? { name: parsed.data.name } : { name: parsed.data.name, ...dates },
      });
      return { ok: true };
    });
    if (out.ok) revalidatePath(`/app/obras/${obra.id}`);
    return out;
  } catch (error) {
    console.error("[obras] update activity failed", error);
    return fail("unknown");
  }
}

/** To the end of another parent (or the first level), within the moveTargets rules; into an activity only with `convertParent`. */
export async function moveActivity(id: string, parentId: string | null, convertParent = false): Promise<ActivityResult> {
  const gate = await adminContext();
  if (!gate.ctx) return fail(gate.error);
  if (parentId !== null && !isId(parentId)) return fail("invalid");
  const org = gate.ctx.organizationId;
  try {
    const obra = await obraOfActivity(tenantDb(org), id);
    if ("error" in obra) return fail(obra.error);
    const out = await underLock(org, obra.id, async (tx, rows) => {
      if (!rows.some((r) => r.id === id)) return fail("not_found");
      const target = moveTargets(rows, id).find((t) => t.parentId === parentId);
      if (!target) return fail("invalid");
      if (target.converts && !convertParent) return fail("needs_confirm");
      if (target.converts && parentId !== null) {
        await tx.obraActivity.updateMany({ where: { id: parentId, organizationId: org }, data: CLEARED });
      }
      await tx.obraActivity.updateMany({
        where: { id, organizationId: org },
        data: { parentId, position: nextPosition(rows, parentId) },
      });
      return { ok: true };
    });
    if (out.ok) revalidatePath(`/app/obras/${obra.id}`);
    return out;
  } catch (error) {
    console.error("[obras] move activity failed", error);
    return fail("unknown");
  }
}

/**
 * Up or down among its siblings: the two positions are swapped and nothing else is written (positions only order).
 * A tie (two equal positions, never made under the lock) numbers the siblings 1..n once, in the new order.
 */
export async function reorderActivity(id: string, direction: "up" | "down"): Promise<ActivityResult> {
  const gate = await adminContext();
  if (!gate.ctx) return fail(gate.error);
  if (direction !== "up" && direction !== "down") return fail("invalid");
  const org = gate.ctx.organizationId;
  try {
    const obra = await obraOfActivity(tenantDb(org), id);
    if ("error" in obra) return fail(obra.error);
    const out = await underLock(org, obra.id, async (tx, rows) => {
      const row = rows.find((r) => r.id === id);
      if (!row) return fail("not_found");
      const siblings = rows.filter((r) => r.parentId === row.parentId);
      const i = siblings.findIndex((r) => r.id === id);
      const j = direction === "up" ? i - 1 : i + 1;
      const other = siblings[j];
      if (!other) return fail("invalid");
      if (other.position !== row.position) {
        await tx.obraActivity.updateMany({ where: { id: row.id, organizationId: org }, data: { position: other.position } });
        await tx.obraActivity.updateMany({ where: { id: other.id, organizationId: org }, data: { position: row.position } });
      } else {
        const order = siblings.map((r) => r.id);
        [order[i], order[j]] = [order[j], order[i]];
        for (const [k, sid] of order.entries()) {
          await tx.obraActivity.updateMany({ where: { id: sid, organizationId: org }, data: { position: k + 1 } });
        }
      }
      return { ok: true };
    });
    if (out.ok) revalidatePath(`/app/obras/${obra.id}`);
    return out;
  } catch (error) {
    console.error("[obras] reorder activity failed", error);
    return fail("unknown");
  }
}

/** An item without children (spec §1: a group only when empty). The siblings keep their positions. */
export async function deleteActivity(id: string): Promise<ActivityResult> {
  const gate = await adminContext();
  if (!gate.ctx) return fail(gate.error);
  const org = gate.ctx.organizationId;
  try {
    const obra = await obraOfActivity(tenantDb(org), id);
    if ("error" in obra) return fail(obra.error);
    const out = await underLock(org, obra.id, async (tx, rows) => {
      const row = rows.find((r) => r.id === id);
      if (!row) return fail("not_found");
      if (row.childCount > 0) return fail("has_children");
      await tx.obraActivity.deleteMany({ where: { id, organizationId: org } });
      return { ok: true };
    });
    if (out.ok) revalidatePath(`/app/obras/${obra.id}`);
    return out;
  } catch (error) {
    console.error("[obras] delete activity failed", error);
    return fail("unknown");
  }
}

/**
 * The spreadsheet (spec §1): the cells are parsed again here (the preview is never trusted); any error → "invalid" with
 * the issues and nothing written. An obra that already has a schedule needs `replace` (needs_confirm otherwise). The
 * old tree goes whole: the parent link is RESTRICT, so it is cut first. Ids are made before, and each level goes in
 * one createMany (at most 4 statements; never 500 creates inside the 5 s transaction).
 */
export async function importSchedule(obraId: string, rows: ScheduleCell[][], replace = false): Promise<ImportResult> {
  const gate = await adminContext();
  if (!gate.ctx) return fail(gate.error);
  const shape = scheduleRowsSchema.safeParse(rows);
  if (!shape.success) return fail("invalid");
  const parsed = parseScheduleRows(shape.data);
  if (parsed.errors.length > 0) return { ok: false, error: "invalid", issues: parsed.errors.slice(0, 100) };
  const org = gate.ctx.organizationId;
  try {
    const obra = await openObra(tenantDb(org), obraId);
    if ("error" in obra) return fail(obra.error);
    const ids = new Map(parsed.items.map((it) => [it.key, crypto.randomUUID()]));
    const position = new Map<string | null, number>();
    const levels: Prisma.ObraActivityCreateManyInput[][] = Array.from({ length: SCHEDULE_MAX_DEPTH }, () => []);
    for (const it of parsed.items) {
      const p = (position.get(it.parentKey) ?? 0) + 1;
      position.set(it.parentKey, p);
      levels[it.depth - 1].push({
        id: ids.get(it.key)!,
        organizationId: org,
        obraId: obra.id,
        parentId: it.parentKey === null ? null : ids.get(it.parentKey)!,
        position: p,
        name: it.name,
        startDate: it.start ? dayToDate(it.start) : null,
        endDate: it.end ? dayToDate(it.end) : null,
        budget: it.budget,
      });
    }
    const out = await tenantDb(org).$transaction(async (tx): Promise<ImportResult> => {
      await lockObraSchedule(tx, org, obra.id);
      const existing = await tx.obraActivity.count({ where: { organizationId: org, obraId: obra.id } });
      if (existing > 0 && !replace) return fail("needs_confirm");
      await tx.obraActivity.updateMany({ where: { organizationId: org, obraId: obra.id }, data: { parentId: null } });
      await tx.obraActivity.deleteMany({ where: { organizationId: org, obraId: obra.id } });
      for (const level of levels) if (level.length > 0) await tx.obraActivity.createMany({ data: level });
      return { ok: true, count: parsed.items.length };
    });
    if (out.ok) revalidatePath(`/app/obras/${obra.id}`);
    return out;
  } catch (error) {
    console.error("[obras] import schedule failed", error);
    return fail("unknown");
  }
}
```

Dois pontos de tipo, se o typecheck reclamar, sem mudar a regra:
- o `tx` do `tenantDb(...).$transaction` tem de caber em `Pick<Prisma.TransactionClient, "obraActivity" | "$queryRaw">`
  (o `lockTaskBoard` já recebe esse `tx` como `Pick<Prisma.TransactionClient, "$queryRaw">`). Se não couber, troque o
  `Tx` pelo tipo do parâmetro do callback de `TenantDb["$transaction"]`;
- `crypto.randomUUID()` é o global do Node 20 (como em `actions/finance.ts`).

- [ ] **Step 4:** cinco checagens (a action não tem teste puro; o ponta a ponta da Task 6 cobre). Commit
  `[Obras] - Cria, edita, move, apaga e importa itens do cronograma sob a trava da obra`.

### Task 5: a aba Planejamento e o i18n

**Files:** Create `src/components/obras/schedule-view.tsx`, `schedule-item-form.tsx`, `schedule-import.tsx`;
Modify `src/components/obras/status-style.ts`, `src/app/[locale]/app/obras/[id]/page.tsx`, `src/messages/pt.json`,
`src/messages/en.json`.

**Interfaces:**
- Consumes: Task 2 (`ScheduleRow`, `moveTargets`, limites), Task 3 (`parseScheduleRows`, `xlsxScheduleRows`,
  `ScheduleCell`, `ImportIssue`, `ScheduleImport`), Task 4 (as actions e `listObraSchedule`); de
  `@/lib/email-broadcast/spreadsheet`: `SPREADSHEET_ACCEPT`, `MAX_SPREADSHEET_BYTES`, `spreadsheetKind`, `csvRows`,
  `decodeCsv`.
- Produces: `ScheduleView({ obraId, rows, canEdit, showBudget, closed })`.

- [ ] **Step 1: `status-style.ts`.**

```ts
/** Pill colors of a schedule line's situation. */
export const SCHEDULE_SITUATION_STYLE: Record<string, string> = {
  late: "bg-red-500/10 text-red-600",
  onTime: "bg-green-500/10 text-green-600",
  noDates: "bg-amber-500/10 text-amber-600",
};
```

- [ ] **Step 2: `schedule-item-form.tsx`.**

```tsx
"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/field";
import { MoneyInput } from "@/components/ui/money-input";
import { useConfirm } from "@/components/ui/confirm";
import { createActivity, updateActivity, type ActivityResult } from "@/app/actions/obra-activities";
import {
  ACTIVITY_NAME_MAX,
  SCHEDULE_FIRST_DAY,
  SCHEDULE_LAST_DAY,
  SCHEDULE_MAX_ITEMS,
  type ScheduleRow,
} from "@/lib/obras/schedule";

export type ItemFormMode = { kind: "new"; parent: ScheduleRow | null; group: boolean } | { kind: "edit"; row: ScheduleRow };

/**
 * A new item or an edit, inline under its line (no drawer). Only OWNER/ADMIN see it, and they always see the value. A
 * group edits only its name; an activity keeps both dates; an undated item takes both or none. A sub-item of an
 * activity asks first, because the activity becomes a group and loses its dates and value (the server asks again:
 * needs_confirm without the flag).
 */
export function ScheduleItemForm({
  obraId,
  mode,
  onDone,
  onCancel,
}: {
  obraId: string;
  mode: ItemFormMode;
  onDone: () => void;
  onCancel: () => void;
}) {
  const t = useTranslations("obras.schedule");
  const confirm = useConfirm();
  const editing = mode.kind === "edit" ? mode.row : null;
  const [group, setGroup] = useState(mode.kind === "new" ? mode.group : false);
  const [name, setName] = useState(editing?.name ?? "");
  const [start, setStart] = useState(editing?.kind === "activity" ? (editing.start ?? "") : "");
  const [end, setEnd] = useState(editing?.kind === "activity" ? (editing.end ?? "") : "");
  const [budget, setBudget] = useState(editing?.kind === "activity" ? (editing.budget ?? 0) : 0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const withDates = editing ? editing.kind !== "group" : !group;
  const datesRequired = editing ? editing.kind === "activity" : !group;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const input = {
      name,
      startDate: withDates ? start : "",
      endDate: withDates ? end : "",
      budget: withDates && start && budget > 0 ? budget : null,
    };
    let convert = false;
    if (mode.kind === "new" && mode.parent?.kind === "activity") {
      convert = await confirm({
        description: t("confirmConvert", { code: mode.parent.code }),
        confirmLabel: t("confirmConvertAction"),
        variant: "danger",
      });
      if (!convert) return;
    }
    setBusy(true);
    setMessage(null);
    const r: ActivityResult =
      mode.kind === "new"
        ? await createActivity(obraId, mode.parent?.id ?? null, input, convert)
        : await updateActivity(mode.row.id, input);
    setBusy(false);
    if (r.ok) onDone();
    else setMessage(t(`errors.${r.error}`, { max: SCHEDULE_MAX_ITEMS }));
  }

  return (
    <form onSubmit={(e) => void submit(e)} className="mt-2 flex flex-col gap-3 rounded-lg border border-border bg-muted/30 p-3">
      {mode.kind === "new" ? (
        <label className="flex items-center gap-2 text-sm max-md:min-h-11">
          <input type="checkbox" checked={group} onChange={(e) => setGroup(e.target.checked)} className="size-4" />
          {t("isGroup")}
        </label>
      ) : null}
      <div>
        <Label htmlFor="activity-name">{t("name")}</Label>
        <Input
          id="activity-name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={ACTIVITY_NAME_MAX}
          required
          autoFocus
        />
      </div>
      {withDates ? (
        <div className="flex flex-wrap gap-3">
          <div>
            <Label htmlFor="activity-start">{t("start")}</Label>
            <Input
              id="activity-start"
              type="date"
              min={SCHEDULE_FIRST_DAY}
              max={SCHEDULE_LAST_DAY}
              value={start}
              onChange={(e) => setStart(e.target.value)}
              required={datesRequired || end !== ""}
            />
          </div>
          <div>
            <Label htmlFor="activity-end">{t("end")}</Label>
            <Input
              id="activity-end"
              type="date"
              min={start || SCHEDULE_FIRST_DAY}
              max={SCHEDULE_LAST_DAY}
              value={end}
              onChange={(e) => setEnd(e.target.value)}
              required={datesRequired || start !== ""}
            />
          </div>
          <div className="min-w-40">
            <Label htmlFor="activity-budget">{t("budget")}</Label>
            <MoneyInput id="activity-budget" defaultValue={budget} onValueChange={setBudget} />
          </div>
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">{t("groupHint")}</p>
      )}
      {editing?.kind === "undated" ? <p className="text-xs text-muted-foreground">{t("undatedHint")}</p> : null}
      {message ? (
        <p role="alert" className="text-sm text-red-500">
          {message}
        </p>
      ) : null}
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={busy}>
          {t("save")}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onCancel} disabled={busy}>
          {t("cancel")}
        </Button>
      </div>
    </form>
  );
}
```

- [ ] **Step 3: `schedule-import.tsx`.** A prévia mostra o valor **interpretado** e, embaixo, o texto da célula
  quando são diferentes (detalhe 1 do auditor: "1.234" virando R$ 1.234,00 aparece antes de gravar).

```tsx
"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm";
import {
  MAX_SPREADSHEET_BYTES,
  SPREADSHEET_ACCEPT,
  csvRows,
  decodeCsv,
  spreadsheetKind,
} from "@/lib/email-broadcast/spreadsheet";
import {
  parseScheduleRows,
  xlsxScheduleRows,
  type ImportIssue,
  type ScheduleCell,
  type ScheduleImport as Parsed,
} from "@/lib/obras/schedule-import";
import { ACTIVITY_NAME_MAX, SCHEDULE_MAX_DEPTH, SCHEDULE_MAX_ITEMS } from "@/lib/obras/schedule";
import { importSchedule } from "@/app/actions/obra-activities";
import { formatDay } from "@/lib/obras/dates";
import { formatBRL } from "@/lib/money";

const PREVIEW_ROWS = 200;
const ISSUES_SHOWN = 30;
const MAX_OF: Partial<Record<string, number>> = {
  tooMany: SCHEDULE_MAX_ITEMS,
  tooDeep: SCHEDULE_MAX_DEPTH,
  nameLong: ACTIVITY_NAME_MAX,
};

/** A .csv (UTF-8 or Excel's Windows-1252) or the first sheet of an .xlsx (exceljs loaded only now: it is heavy). */
async function readRows(file: File, kind: "xlsx" | "csv"): Promise<ScheduleCell[][]> {
  if (kind === "csv") return csvRows(decodeCsv(await file.arrayBuffer()));
  const excel = await import("exceljs");
  return xlsxScheduleRows(excel.default ?? excel, await file.arrayBuffer());
}

/** What was understood, with the cell's text under it when they differ; "—" on a group line (ignored). */
function Reading({ value, raw, group }: { value: string | null; raw: string; group: boolean }) {
  if (group) return <span className="text-muted-foreground">—</span>;
  return (
    <>
      <span className="tabular-nums">{value ?? "—"}</span>
      {raw && raw !== value ? <span className="block text-xs text-muted-foreground">{raw}</span> : null}
    </>
  );
}

/**
 * The spreadsheet import (spec §1): read in the browser, preview with each problem on its line, and only the cells go
 * to the server, which reads them again. Replacing a schedule asks first.
 */
export function ScheduleImport({
  obraId,
  existing,
  onDone,
  onCancel,
}: {
  obraId: string;
  existing: number;
  onDone: () => void;
  onCancel: () => void;
}) {
  const t = useTranslations("obras.scheduleImport");
  const ts = useTranslations("obras.schedule");
  const confirm = useConfirm();
  const [state, setState] = useState<{ rows: ScheduleCell[][]; parsed: Parsed } | null>(null);
  const [serverIssues, setServerIssues] = useState<ImportIssue<string>[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const issueText = (i: ImportIssue<string>) =>
    t("line", { line: i.line, message: t(`issue.${i.code}`, { max: MAX_OF[i.code] ?? 0, n: i.count ?? 0 }) });

  async function choose(file: File | undefined) {
    setState(null);
    setServerIssues(null);
    setMessage(null);
    if (!file) return;
    const kind = spreadsheetKind(file.name);
    if (kind === "xls") return setMessage(t("xls"));
    if (!kind) return setMessage(t("unreadable"));
    if (file.size > MAX_SPREADSHEET_BYTES) return setMessage(t("tooBig"));
    setBusy(true);
    try {
      const rows = await readRows(file, kind);
      setState({ rows, parsed: parseScheduleRows(rows) });
    } catch {
      setMessage(t("unreadable"));
    } finally {
      setBusy(false);
    }
  }

  async function submit() {
    if (!state) return;
    const replace = existing > 0;
    if (
      replace &&
      !(await confirm({ description: t("confirmReplace", { n: existing }), confirmLabel: t("confirmReplaceAction"), variant: "danger" }))
    ) {
      return;
    }
    setBusy(true);
    setMessage(null);
    const r = await importSchedule(obraId, state.rows, replace);
    setBusy(false);
    if (r.ok) onDone();
    else if (r.issues) setServerIssues(r.issues);
    else setMessage(ts(`errors.${r.error}`, { max: SCHEDULE_MAX_ITEMS }));
  }

  const items = state?.parsed.items ?? [];
  const issues: ImportIssue<string>[] = serverIssues ?? state?.parsed.errors ?? [];
  const warnings = state?.parsed.warnings ?? [];

  return (
    <div className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4">
      <h3 className="text-sm font-semibold">{t("title")}</h3>
      <p className="text-xs text-muted-foreground">{t("hint")}</p>
      <input
        type="file"
        accept={SPREADSHEET_ACCEPT}
        disabled={busy}
        onChange={(e) => void choose(e.target.files?.[0])}
        className="text-sm file:mr-3 file:rounded-lg file:border file:border-border file:bg-transparent file:px-3 file:py-2 max-md:file:min-h-11"
        aria-label={t("title")}
      />
      {busy && !state ? <p className="text-sm text-muted-foreground">{t("reading")}</p> : null}
      {message ? (
        <p role="alert" className="text-sm text-red-500">
          {message}
        </p>
      ) : null}
      {state ? (
        <>
          {issues.length > 0 ? (
            <div role="alert" className="rounded-lg border border-red-500/40 p-3 text-sm">
              <p className="font-medium">{t("errorsTitle")}</p>
              <ul className="mt-1 list-disc pl-5">
                {issues.slice(0, ISSUES_SHOWN).map((i, k) => (
                  <li key={k}>{issueText(i)}</li>
                ))}
              </ul>
              {issues.length > ISSUES_SHOWN ? <p className="mt-1">{t("more", { n: issues.length - ISSUES_SHOWN })}</p> : null}
            </div>
          ) : (
            <p className="text-sm">{t("ready", { n: items.length })}</p>
          )}
          {warnings.length > 0 ? (
            <div className="rounded-lg border border-amber-500/40 p-3 text-sm">
              <p className="font-medium">{t("warningsTitle")}</p>
              <ul className="mt-1 list-disc pl-5">
                {warnings.slice(0, ISSUES_SHOWN).map((w, k) => (
                  <li key={k}>{issueText(w)}</li>
                ))}
              </ul>
            </div>
          ) : null}
          {items.length > 0 ? (
            <div className="max-h-96 overflow-auto rounded-lg border border-border">
              <table className="w-full min-w-[40rem] text-left text-sm">
                <thead className="bg-muted/50 text-xs text-muted-foreground">
                  <tr>
                    <th className="px-2 py-1">{t("colCode")}</th>
                    <th className="px-2 py-1">{t("colName")}</th>
                    <th className="px-2 py-1">{t("colStart")}</th>
                    <th className="px-2 py-1">{t("colEnd")}</th>
                    <th className="px-2 py-1">{t("colValue")}</th>
                  </tr>
                </thead>
                <tbody>
                  {items.slice(0, PREVIEW_ROWS).map((it) => (
                    <tr key={it.line} className="border-t border-border align-top">
                      <td className="px-2 py-1 tabular-nums">
                        {it.code}
                        {it.code !== it.key ? (
                          <span className="block text-xs text-muted-foreground">{t("was", { code: it.original })}</span>
                        ) : null}
                      </td>
                      <td className={it.group ? "px-2 py-1 font-semibold" : "px-2 py-1"} style={{ paddingLeft: `${it.depth * 0.5}rem` }}>
                        {it.name}
                      </td>
                      <td className="px-2 py-1">
                        <Reading value={it.start ? formatDay(it.start) : null} raw={it.raw.start} group={it.group} />
                      </td>
                      <td className="px-2 py-1">
                        <Reading value={it.end ? formatDay(it.end) : null} raw={it.raw.end} group={it.group} />
                      </td>
                      <td className="px-2 py-1">
                        <Reading value={it.budget != null ? formatBRL(it.budget) : null} raw={it.raw.value} group={it.group} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
          {items.length > PREVIEW_ROWS ? (
            <p className="text-xs text-muted-foreground">{t("moreRows", { shown: PREVIEW_ROWS, n: items.length })}</p>
          ) : null}
        </>
      ) : null}
      <div className="flex gap-2">
        {state ? (
          <Button type="button" size="sm" disabled={busy || issues.length > 0 || items.length === 0} onClick={() => void submit()}>
            {t("submit", { n: items.length })}
          </Button>
        ) : null}
        <Button type="button" size="sm" variant="ghost" onClick={onCancel} disabled={busy}>
          {t("cancel")}
        </Button>
      </div>
    </div>
  );
}
```

- [ ] **Step 4: `schedule-view.tsx`.**

```tsx
"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { ArrowDown, ArrowUp, FolderInput, Pencil, Plus, Trash2, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/field";
import { useConfirm } from "@/components/ui/confirm";
import { useRouter } from "@/i18n/navigation";
import {
  deleteActivity,
  moveActivity,
  reorderActivity,
  type ActivityResult,
} from "@/app/actions/obra-activities";
import { moveTargets, SCHEDULE_MAX_DEPTH, SCHEDULE_MAX_ITEMS, type MoveTarget, type ScheduleRow } from "@/lib/obras/schedule";
import { formatDay } from "@/lib/obras/dates";
import { formatBRL } from "@/lib/money";
import { cn } from "@/lib/utils";
import { SCHEDULE_SITUATION_STYLE } from "@/components/obras/status-style";
import { ScheduleItemForm, type ItemFormMode } from "@/components/obras/schedule-item-form";
import { ScheduleImport } from "@/components/obras/schedule-import";

const ROOT = "__root__";
const selectClass =
  "h-10 w-full rounded-lg border border-border bg-card px-3 text-sm focus-visible:border-brand focus-visible:outline-none max-md:h-11";

type Open = { at: string | null; form: ItemFormMode } | { at: string; move: true } | null;

function IconButton({ label, onClick, disabled, children }: { label: string; onClick: () => void; disabled?: boolean; children: React.ReactNode }) {
  return (
    <Button type="button" size="sm" variant="ghost" aria-label={label} title={label} onClick={onClick} disabled={disabled} className="px-2 max-md:w-11">
      {children}
    </Button>
  );
}

/** Where to move one item: the first level or any item moveTargets allows; into an activity asks first. */
function MoveForm({
  row,
  rows,
  busy,
  onMove,
  onCancel,
}: {
  row: ScheduleRow;
  rows: ScheduleRow[];
  busy: boolean;
  onMove: (target: MoveTarget) => void;
  onCancel: () => void;
}) {
  const t = useTranslations("obras.schedule");
  const targets = moveTargets(rows, row.id);
  const [choice, setChoice] = useState("");
  const label = (id: string | null) => {
    if (id === null) return t("moveRoot");
    const r = rows.find((x) => x.id === id);
    return r ? `${r.code} ${r.name}` : id;
  };
  return (
    <form
      className="mt-2 flex flex-wrap items-end gap-2 rounded-lg border border-border bg-muted/30 p-3"
      onSubmit={(e) => {
        e.preventDefault();
        const target = targets.find((x) => (x.parentId ?? ROOT) === choice);
        if (target) onMove(target);
      }}
    >
      <div className="min-w-0 flex-1">
        <Label htmlFor="move-target">{t("moveTo")}</Label>
        <select id="move-target" className={selectClass} value={choice} onChange={(e) => setChoice(e.target.value)} required>
          <option value="" disabled>
            {t("moveChoose")}
          </option>
          {targets.map((x) => (
            <option key={x.parentId ?? ROOT} value={x.parentId ?? ROOT}>
              {label(x.parentId)}
            </option>
          ))}
        </select>
      </div>
      <Button type="submit" size="sm" disabled={busy || choice === ""}>
        {t("moveSubmit")}
      </Button>
      <Button type="button" size="sm" variant="ghost" onClick={onCancel} disabled={busy}>
        {t("cancel")}
      </Button>
    </form>
  );
}

/**
 * The Planejamento tab (spec etapa 2 §1): the schedule as an indented list (no table, so it reads on a phone). Values
 * only arrive when the member may see them (`showBudget`); editing is for OWNER/ADMIN in an open obra (`canEdit`, which
 * implies `showBudget`). The server checks everything again.
 */
export function ScheduleView({
  obraId,
  rows,
  canEdit,
  showBudget,
  closed,
}: {
  obraId: string;
  rows: ScheduleRow[];
  canEdit: boolean;
  showBudget: boolean;
  closed: boolean;
}) {
  const t = useTranslations("obras.schedule");
  const router = useRouter();
  const confirm = useConfirm();
  const [open, setOpen] = useState<Open>(null);
  const [importing, setImporting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const full = rows.length >= SCHEDULE_MAX_ITEMS;

  function done() {
    setOpen(null);
    setImporting(false);
    setMessage(null);
    router.refresh();
  }

  async function run(action: () => Promise<ActivityResult>) {
    setBusy(true);
    setMessage(null);
    const r = await action();
    setBusy(false);
    if (r.ok) done();
    else setMessage(t(`errors.${r.error}`, { max: SCHEDULE_MAX_ITEMS }));
  }

  async function remove(row: ScheduleRow) {
    const ok = await confirm({
      description: t("confirmDelete", { code: row.code, name: row.name }),
      confirmLabel: t("deleteAction"),
      variant: "danger",
    });
    if (ok) await run(() => deleteActivity(row.id));
  }

  async function move(row: ScheduleRow, target: MoveTarget) {
    if (target.converts) {
      const parent = rows.find((r) => r.id === target.parentId);
      const ok = await confirm({
        description: t("confirmConvert", { code: parent?.code ?? "" }),
        confirmLabel: t("confirmConvertAction"),
        variant: "danger",
      });
      if (!ok) return;
    }
    await run(() => moveActivity(row.id, target.parentId, target.converts));
  }

  return (
    <section className="flex flex-col gap-3" aria-labelledby="schedule-title">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 id="schedule-title" className="text-sm font-semibold">
            {t("title")}
          </h2>
          <p className="text-xs text-muted-foreground">{t("count", { n: rows.length })}</p>
        </div>
        {canEdit ? (
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy || full}
              onClick={() => setOpen({ at: null, form: { kind: "new", parent: null, group: false } })}
            >
              <Plus className="size-4" />
              {t("newActivity")}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy || full}
              onClick={() => setOpen({ at: null, form: { kind: "new", parent: null, group: true } })}
            >
              <Plus className="size-4" />
              {t("newGroup")}
            </Button>
            <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => setImporting(true)}>
              <Upload className="size-4" />
              {t("import")}
            </Button>
          </div>
        ) : null}
      </div>
      {closed ? <p className="text-sm text-muted-foreground">{t("readOnly")}</p> : null}
      {message ? (
        <p role="alert" className="text-sm text-red-500">
          {message}
        </p>
      ) : null}
      {canEdit && importing ? (
        <ScheduleImport obraId={obraId} existing={rows.length} onDone={done} onCancel={() => setImporting(false)} />
      ) : null}
      {canEdit && open && open.at === null && "form" in open ? (
        <ScheduleItemForm obraId={obraId} mode={open.form} onDone={done} onCancel={() => setOpen(null)} />
      ) : null}
      {rows.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
          {canEdit ? t("emptyHint") : t("empty")}
        </p>
      ) : (
        <ol className="rounded-xl border border-border bg-card px-3">
          {rows.map((row) => {
            const siblings = rows.filter((r) => r.parentId === row.parentId);
            const at = siblings.findIndex((r) => r.id === row.id);
            const here = open !== null && open.at === row.id;
            return (
              <li key={row.id} className="border-b border-border py-2 last:border-b-0">
                <div
                  className="flex flex-wrap items-center gap-x-3 gap-y-1"
                  style={{ paddingLeft: `${(row.depth - 1) * 1.25}rem` }}
                >
                  <span className="shrink-0 text-sm tabular-nums text-muted-foreground">{row.code}</span>
                  <div className="min-w-0 flex-1">
                    <p className={cn("break-words text-sm", row.kind === "group" && "font-semibold")}>{row.name}</p>
                    {row.start && row.end ? (
                      <p className="text-xs tabular-nums text-muted-foreground">
                        {formatDay(row.start)} – {formatDay(row.end)} · {t("days", { n: row.days ?? 0 })}
                        {showBudget && row.budget != null ? ` · ${formatBRL(row.budget)}` : ""}
                      </p>
                    ) : null}
                  </div>
                  <span
                    className={cn(
                      "shrink-0 rounded-full px-2 py-0.5 text-xs font-medium",
                      SCHEDULE_SITUATION_STYLE[row.situation],
                    )}
                  >
                    {t(`situation.${row.situation}`)}
                  </span>
                  {canEdit ? (
                    <div className="flex shrink-0 flex-wrap gap-1">
                      <IconButton
                        label={t("edit", { code: row.code })}
                        disabled={busy}
                        onClick={() => setOpen({ at: row.id, form: { kind: "edit", row } })}
                      >
                        <Pencil className="size-4" />
                      </IconButton>
                      {row.depth < SCHEDULE_MAX_DEPTH ? (
                        <IconButton
                          label={t("addChild", { code: row.code })}
                          disabled={busy || full}
                          onClick={() => setOpen({ at: row.id, form: { kind: "new", parent: row, group: false } })}
                        >
                          <Plus className="size-4" />
                        </IconButton>
                      ) : null}
                      <IconButton
                        label={t("moveUp", { code: row.code })}
                        disabled={busy || at <= 0}
                        onClick={() => void run(() => reorderActivity(row.id, "up"))}
                      >
                        <ArrowUp className="size-4" />
                      </IconButton>
                      <IconButton
                        label={t("moveDown", { code: row.code })}
                        disabled={busy || at >= siblings.length - 1}
                        onClick={() => void run(() => reorderActivity(row.id, "down"))}
                      >
                        <ArrowDown className="size-4" />
                      </IconButton>
                      <IconButton
                        label={t("move", { code: row.code })}
                        disabled={busy}
                        onClick={() => setOpen({ at: row.id, move: true })}
                      >
                        <FolderInput className="size-4" />
                      </IconButton>
                      {row.childCount === 0 ? (
                        <IconButton label={t("delete", { code: row.code })} disabled={busy} onClick={() => void remove(row)}>
                          <Trash2 className="size-4" />
                        </IconButton>
                      ) : null}
                    </div>
                  ) : null}
                </div>
                {canEdit && here && "form" in open ? (
                  <ScheduleItemForm obraId={obraId} mode={open.form} onDone={done} onCancel={() => setOpen(null)} />
                ) : null}
                {canEdit && here && "move" in open ? (
                  <MoveForm
                    row={row}
                    rows={rows}
                    busy={busy}
                    onMove={(target) => void move(row, target)}
                    onCancel={() => setOpen(null)}
                  />
                ) : null}
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
```

- [ ] **Step 5: a página.** Em `src/app/[locale]/app/obras/[id]/page.tsx`:
  - `const TABS = ["geral", "planejamento", "rdo", "ocorrencias", "tarefas", "documentos", "linha"] as const;`
  - import `listObraSchedule` de `@/lib/queries/obra-activities` e `ScheduleView` de `@/components/obras/schedule-view`;
  - depois do `showValue`:
    `const schedule = tab === "planejamento" ? await listObraSchedule(ctx.organizationId, id, { withBudget: showValue }) : [];`
  - no JSX, entre o ramo `geral` e o `rdo`:

```tsx
      ) : tab === "planejamento" ? (
        <ScheduleView
          obraId={obra.id}
          rows={schedule}
          canEdit={isAdmin && open}
          showBudget={showValue}
          closed={!open}
        />
```

  (`isAdmin` implica `showValue`, então quem edita sempre vê o valor que o formulário mostra.)

- [ ] **Step 6: i18n.** Com `scratchpad/add-i18n-obj.js` (mantém o fim de linha), em `pt.json` e `en.json`:
  `obras.tabs.planejamento` ("Planejamento" / "Planning") e os blocos abaixo; e o texto de `obras.subtitle` passa a
  citar o cronograma ("As obras da empresa, com cronograma, documentos, diário de obra (RDO) e ocorrências." / no en,
  o mesmo acréscimo de "schedule" ao texto atual).

`obras.schedule` (pt):

```json
{
  "title": "Cronograma",
  "count": "{n, plural, one {# item} other {# itens}}",
  "empty": "Nenhuma atividade ainda.",
  "emptyHint": "Nenhuma atividade ainda. Crie atividades e grupos aqui ou importe uma planilha.",
  "readOnly": "Obra concluída ou arquivada: o cronograma fica só para leitura.",
  "newActivity": "Nova atividade",
  "newGroup": "Novo grupo",
  "import": "Importar planilha",
  "isGroup": "É um grupo (terá subitens)",
  "addChild": "Adicionar subitem em {code}",
  "edit": "Editar {code}",
  "moveUp": "Subir {code}",
  "moveDown": "Descer {code}",
  "move": "Mover {code} para outro nível",
  "delete": "Apagar {code}",
  "deleteAction": "Apagar",
  "moveTo": "Mover para",
  "moveChoose": "Escolha o destino",
  "moveRoot": "Primeiro nível",
  "moveSubmit": "Mover",
  "name": "Nome",
  "start": "Início",
  "end": "Fim",
  "budget": "Valor orçado",
  "save": "Salvar",
  "cancel": "Cancelar",
  "days": "{n, plural, one {# dia} other {# dias}}",
  "groupHint": "As datas e o valor de um grupo vêm dos subitens.",
  "undatedHint": "Sem datas, o item fica fora das contas do cronograma até receber início e fim, ou um subitem.",
  "confirmConvert": "{code} vai virar grupo: as datas e o valor dela serão apagados. Continuar?",
  "confirmConvertAction": "Virar grupo",
  "confirmDelete": "Apagar {code} {name}?",
  "situation": { "late": "Em atraso", "onTime": "No prazo", "noDates": "Defina as datas" },
  "errors": {
    "unauthorized": "Você não tem acesso às obras.",
    "forbidden": "Só o dono e os administradores editam o cronograma.",
    "invalid": "Confira os campos: essa mudança não é permitida.",
    "not_found": "Item não encontrado. Recarregue a página.",
    "closed": "Obra concluída ou arquivada: o cronograma fica só para leitura.",
    "limit": "Limite de {max} itens por obra.",
    "needs_confirm": "Outra pessoa mudou o cronograma agora. Confira e tente de novo.",
    "has_children": "Apague ou mova os subitens antes.",
    "unknown": "Algo deu errado. Tente de novo."
  }
}
```

`obras.schedule` (en):

```json
{
  "title": "Schedule",
  "count": "{n, plural, one {# item} other {# items}}",
  "empty": "No activities yet.",
  "emptyHint": "No activities yet. Create activities and groups here or import a spreadsheet.",
  "readOnly": "Finished or archived project: the schedule is read-only.",
  "newActivity": "New activity",
  "newGroup": "New group",
  "import": "Import spreadsheet",
  "isGroup": "It is a group (it will have sub-items)",
  "addChild": "Add a sub-item to {code}",
  "edit": "Edit {code}",
  "moveUp": "Move {code} up",
  "moveDown": "Move {code} down",
  "move": "Move {code} to another level",
  "delete": "Delete {code}",
  "deleteAction": "Delete",
  "moveTo": "Move to",
  "moveChoose": "Choose where",
  "moveRoot": "Top level",
  "moveSubmit": "Move",
  "name": "Name",
  "start": "Start",
  "end": "End",
  "budget": "Budgeted amount",
  "save": "Save",
  "cancel": "Cancel",
  "days": "{n, plural, one {# day} other {# days}}",
  "groupHint": "A group's dates and amount come from its sub-items.",
  "undatedHint": "Without dates, the item stays out of the schedule's numbers until it gets a start and an end, or a sub-item.",
  "confirmConvert": "{code} will become a group: its dates and amount will be cleared. Continue?",
  "confirmConvertAction": "Make it a group",
  "confirmDelete": "Delete {code} {name}?",
  "situation": { "late": "Late", "onTime": "On schedule", "noDates": "Set the dates" },
  "errors": {
    "unauthorized": "You don't have access to projects.",
    "forbidden": "Only the owner and admins edit the schedule.",
    "invalid": "Check the fields: that change is not allowed.",
    "not_found": "Item not found. Reload the page.",
    "closed": "Finished or archived project: the schedule is read-only.",
    "limit": "Limit of {max} items per project.",
    "needs_confirm": "Someone changed the schedule just now. Check it and try again.",
    "has_children": "Delete or move the sub-items first.",
    "unknown": "Something went wrong. Try again."
  }
}
```

`obras.scheduleImport` (pt):

```json
{
  "title": "Importar planilha",
  "hint": "Arquivo .xlsx (primeira aba) ou .csv. Primeira linha com as colunas código, nome, início, fim e valor (valor é opcional). O código monta a árvore: 1, 1.1, 1.1.1… Datas em dd/mm/aaaa. No Excel, formate a coluna código como texto (senão 1.10 vira 1.1).",
  "reading": "Lendo a planilha…",
  "xls": "O formato .xls antigo não é lido. Salve como .xlsx ou .csv.",
  "tooBig": "Arquivo acima de 10 MB.",
  "unreadable": "Não deu para ler o arquivo. Confira se é um .xlsx ou .csv.",
  "ready": "{n, plural, one {# item pronto} other {# itens prontos}} para importar. Confira como cada valor foi entendido.",
  "errorsTitle": "Corrija a planilha e escolha o arquivo de novo. Nada foi gravado.",
  "warningsTitle": "Avisos",
  "line": "Linha {line}: {message}",
  "more": "e mais {n}",
  "moreRows": "A prévia mostra os {shown} primeiros de {n} itens.",
  "was": "era {code}",
  "colCode": "Código",
  "colName": "Nome",
  "colStart": "Início",
  "colEnd": "Fim",
  "colValue": "Valor",
  "submit": "Importar {n, plural, one {# item} other {# itens}}",
  "confirmReplace": "O cronograma atual ({n, plural, one {# item} other {# itens}}) será apagado e trocado pelo da planilha. Continuar?",
  "confirmReplaceAction": "Trocar o cronograma",
  "cancel": "Cancelar",
  "issue": {
    "header": "faltam as colunas código, nome, início e fim na primeira linha",
    "empty": "nenhuma atividade na planilha",
    "tooMany": "mais de {max} itens",
    "codeFormat": "código fora do formato (1, 1.1, 1.1.1…)",
    "codeRepeated": "código repetido",
    "tooDeep": "mais de {max} níveis",
    "parentMissing": "falta o item de cima (o 1 de um 1.2)",
    "nameMissing": "sem nome",
    "nameLong": "nome com mais de {max} caracteres",
    "dateMissing": "atividade sem início ou sem fim",
    "dateInvalid": "data inválida (use dd/mm/aaaa, com o ano em 4 dígitos)",
    "dateRange": "data fora de 2000 a 2100",
    "endBeforeStart": "fim antes do início",
    "valueInvalid": "valor inválido",
    "groupFieldsIgnored": "é um grupo: as datas e o valor desta linha foram ignorados (vêm dos subitens)",
    "renumbered": "{n, plural, one {# código foi renumerado} other {# códigos foram renumerados}} para seguir a sequência; a prévia mostra o código antigo"
  }
}
```

`obras.scheduleImport` (en):

```json
{
  "title": "Import spreadsheet",
  "hint": "An .xlsx file (first sheet) or a .csv. First line with the columns código, nome, início, fim and valor (valor is optional). The code builds the tree: 1, 1.1, 1.1.1… Dates as dd/mm/yyyy. In Excel, format the code column as text (otherwise 1.10 becomes 1.1).",
  "reading": "Reading the spreadsheet…",
  "xls": "The old .xls format is not read. Save it as .xlsx or .csv.",
  "tooBig": "File over 10 MB.",
  "unreadable": "The file could not be read. Check that it is an .xlsx or a .csv.",
  "ready": "{n, plural, one {# item ready} other {# items ready}} to import. Check how each value was read.",
  "errorsTitle": "Fix the spreadsheet and choose the file again. Nothing was saved.",
  "warningsTitle": "Warnings",
  "line": "Line {line}: {message}",
  "more": "and {n} more",
  "moreRows": "The preview shows the first {shown} of {n} items.",
  "was": "was {code}",
  "colCode": "Code",
  "colName": "Name",
  "colStart": "Start",
  "colEnd": "End",
  "colValue": "Amount",
  "submit": "Import {n, plural, one {# item} other {# items}}",
  "confirmReplace": "The current schedule ({n, plural, one {# item} other {# items}}) will be deleted and replaced by the spreadsheet's. Continue?",
  "confirmReplaceAction": "Replace the schedule",
  "cancel": "Cancel",
  "issue": {
    "header": "the columns código, nome, início and fim are missing from the first line",
    "empty": "no activity in the spreadsheet",
    "tooMany": "more than {max} items",
    "codeFormat": "code out of format (1, 1.1, 1.1.1…)",
    "codeRepeated": "repeated code",
    "tooDeep": "more than {max} levels",
    "parentMissing": "the item above is missing (the 1 of a 1.2)",
    "nameMissing": "no name",
    "nameLong": "name longer than {max} characters",
    "dateMissing": "activity without a start or an end",
    "dateInvalid": "invalid date (use dd/mm/yyyy with a 4-digit year)",
    "dateRange": "date outside 2000 to 2100",
    "endBeforeStart": "end before start",
    "valueInvalid": "invalid amount",
    "groupFieldsIgnored": "it is a group: this line's dates and amount were ignored (they come from the sub-items)",
    "renumbered": "{n, plural, one {# code was renumbered} other {# codes were renumbered}} to follow the sequence; the preview shows the old code"
  }
}
```

Contagem esperada: 4033 + 1 + 44 + 38 = **4116** chaves nos dois arquivos, conferida pelo script de contagem.

- [ ] **Step 7:** cinco checagens + `check:page-guards` + `check:obras`. Commit
  `[Obras] - Adiciona a aba Planejamento com o cronograma e a importação`.

### Task 6: ponta a ponta, mutações, documentação e PR

- [ ] **Step 1: `scratchpad/obras-4a-e2e.ts`**, no molde do `obras-3c-e2e.ts` (fases `criar | testar | limpar`; servidor
  local; dados só no Postgres local, apagados no fim; sessões por `sealSession`; actions pelo id do
  `server-reference-manifest.json`). Empresa A com Obras, Financeiro e o módulo em prévia liberado; empresa B. Pessoas:
  `donoA` (OWNER), `membroA` (MEMBER com a tela `obras`, sem `finance`), `financeiroA` (MEMBER com `obras` e `finance`),
  `donoB`. Obras: `A1` e `A2` (abertas) e `A3` (`DONE`) na empresa A; `B1` na B. Casos:
  1. **criar:** `donoA` cria em A1 a atividade "Fundação" (01/12 a 05/12, R$ 1.000,10), o grupo "Estrutura" e, nele,
     "Pilares" (06/12 a 20/12, R$ 2.000,20) → a aba mostra 1, 2 e 2.1, e o grupo vem com 06/12 a 20/12 e R$ 2.000,20;
  2. **virar grupo:** subitem em "Fundação" sem a bandeira → `needs_confirm`, nada mudou; com a bandeira → criado, e
     "Fundação" fica sem datas nem valor no banco; o mesmo para mover para dentro de uma atividade;
  3. **outra obra e outra empresa:** pai de A2 ao criar em A1 → `invalid`; pai de B1 → `invalid`; `updateActivity`,
     `moveActivity`, `reorderActivity` e `deleteActivity` num item de B1 pelo `donoA` → `not_found`; mover para um
     item de A2 → `invalid`;
  4. **sem ADMIN:** `membroA` em criar, editar, mover, reordenar, apagar e importar → `forbidden`; a aba abre (200) sem
     os botões de edição;
  5. **R$:** o HTML da aba para `membroA` não tem "1.000,10" nem "2.000,20"; para `financeiroA` e `donoA`, tem;
  6. **mover e reordenar:** um grupo para dentro do próprio filho → `invalid`; um ramo de 3 níveis para dentro de um
     item de nível 2 → `invalid`; subir e descer trocam os códigos; depois de apagar um irmão do meio, a ordem e os
     códigos continuam certos (buraco na posição);
  7. **apagar:** grupo com filhos → `has_children`; item sem filhos → apagado;
  8. **importar:** planilha com erros → `invalid` com as linhas, nada gravado; planilha de 4 níveis válida em obra
     vazia → `ok` e os códigos; de novo sem `replace` → `needs_confirm`; com `replace` → a árvore antiga de 4 níveis
     sai inteira e a nova entra; um serial do Excel numa coluna de data e o "1.10 depois do 1.2" vêm certos;
  9. **obra encerrada:** em A3, toda mutação → `closed`; a aba mostra o aviso de só leitura e nenhum botão;
  10. **limite:** com 499 itens criados direto no banco, o 500º entra e o 501º → `limit`; planilha com 501 → `invalid`
      com `tooMany`;
  11. **trava:** 10 rodadas de "A para dentro de B" e "B para dentro de A" ao mesmo tempo (`Promise.all`) → depois de
      cada rodada, subir pelos pais a partir de cada item sempre chega na raiz (nenhum ciclo), e no máximo uma das
      duas deu `ok`;
  12. **guarda:** membro sem a tela `obras` → a página dá `NEXT_REDIRECT`, sem dados.
- [ ] **Step 2: mutações** (cada uma tem de derrubar o caso indicado; volta ao original depois):
  - `adminContext` sem o `hasRole` → 4;
  - pai procurado com `db.obraActivity.findFirst({ where: { id: parentId } })` em vez do `rows` da obra → 3;
  - sem o `needs_confirm` (converte direto) → 2;
  - `listObraSchedule` sempre com o valor → 5;
  - `moveTargets` sem o corte da própria subárvore → 6;
  - `deleteActivity` sem o `childCount` → 7 (o RESTRICT vira `unknown`, não `has_children`);
  - `importSchedule` sem o `if (parsed.errors.length > 0)` → 8;
  - `importSchedule` sem o `needs_confirm` do `replace` → 8;
  - `importSchedule` sem o `updateMany({ parentId: null })` → 8 (o RESTRICT quebra a troca de 4 níveis);
  - `openObra` sem o `closed` → 9;
  - sem o `limit` → 10;
  - `underLock` sem o `lockObraSchedule` → 11. É corrida: se em 10 rodadas a mutação não derrubar o caso, eu digo isso
    no PR em vez de chamar de provado.
- [ ] **Step 3: documentação.**
  - **guia 03:** "94 hoje" → "95 hoje"; um item sobre a árvore com pai RESTRICT (cortar o `parentId` antes de apagar
    tudo, como `importSchedule` e o `check:isolation` fazem) e sobre a trava por obra (`lockObraSchedule`, chave do
    `obraId` lido no banco, leitura depois da trava);
  - **guia 04:** parágrafo **Cronograma** depois de Obras: quem vê (tela `obras`), quem edita e importa
    (OWNER/ADMIN, `forbidden`), `closed` em obra encerrada, o valor com a regra do valor do contrato (a consulta tira o
    valor antes da tela), `needs_confirm` para virar grupo;
  - **guia 06:** no `check:obras`, "Do cronograma: o código pela ordem entre irmãos (nunca pela posição gravada), o
    desempate, os valores dos grupos, a situação, ciclo e órfão, os dias e a faixa de 2000 a 2100, para onde um item pode
    ir. Da planilha: cabeçalhos e sinônimos, o código pelo número e a renumeração, as datas (texto, serial do Excel, nunca
    ano de 2 dígitos, nunca o `cell.text`), os valores em reais, os erros por linha e a leitura de um .xlsx de verdade",
    e `src/lib/validations/obra-activity.ts` na lista de arquivos;
  - **`src/config/modules.ts`:** `tagline` com "cronograma"; no `overview`, o cronograma ("monte o cronograma em até 4
    níveis, na tela ou por planilha") e a troca da frase "O mapa das obras e o PDF por período chegam nas próximas
    versões." por "Cada obra aparece no mapa, e o PDF do período junta os RDOs de até 31 dias."; em `features`,
    `{ title: "Cronograma", desc: "Atividades e grupos em até 4 níveis, com datas, duração e valor orçado; importação por planilha .xlsx ou .csv." }`;
  - **README:** §1 (tabela de módulos: "cronograma"), §7 (**Cronograma**: aba Planejamento, árvore, código pela ordem,
    trava, importação lida duas vezes, valor só com permissão, plano deste arquivo) e §8:

```markdown
**Antes do merge da branch `feature/obras-etapa-2` (módulo Obras, PR 4a: cronograma):**
- Aplicar `prisma/migrations/<data>_obras_activities/migration.sql` num editor vazio: `BEGIN;`, o arquivo inteiro e
  `COMMIT;` (guia 07). Ela não tem `ALTER TYPE … ADD VALUE`, então vai inteira na transação.
- Ela só **cria** a tabela `obra_activities`, os índices `obra_activities_organizationId_obraId_idx` e
  `obra_activities_organizationId_parentId_idx` e as chaves `obra_activities_obraId_fkey` e
  `obra_activities_parentId_fkey` (as duas RESTRICT). Não apaga nada. Conferir num editor separado:
  `SELECT count(*) FROM obra_activities;` (0) e
  `SELECT conname FROM pg_constraint WHERE conname IN ('obra_activities_obraId_fkey', 'obra_activities_parentId_fkey');`
  (2 linhas). Depois, o label `migration-aplicada` no PR.
- **Não** use `migrate deploy`. O `migrate resolve` é opcional (só registro).
- **Sem ela, a aba Planejamento de toda obra quebra ao abrir** (o Geral ainda não lê a tabela nova). O módulo está em
  prévia, então só as empresas de `PREVIEW_MODULES_ORG_IDS` seriam afetadas; mesmo assim ela vai **antes** do merge.
```

  - **`CLAUDE.md`:** 4033 → 4116.
- [ ] **Step 4:** cinco checagens + `check:page-guards` + `check:obras`; commit
  `[Obras] - Documenta o cronograma da obra`; push; PR em rascunho
  `[Obras] - Cronograma da obra (etapa 2, PR 4a)`, com o roteiro da migration e o resultado do ponta a ponta e das
  mutações; auditor. A tela a 360 px só com a autorização do Eduardo.
