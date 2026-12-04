# Módulo Obras — PR 4b (avanço no RDO) — plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** o RDO passa a informar o % acumulado de cada atividade do cronograma. A aba Planejamento mostra o % oficial
(só de RDO aprovado), o "aguardando aprovação", o % ponderado dos grupos e a situação (concluída, atrasada, no prazo).
O cronograma deixa de aceitar as mudanças que deixariam um avanço apontando para o nada.

**Architecture:** spec em [docs/superpowers/specs/2026-12-03-obras-etapa-2-design.md](../specs/2026-12-03-obras-etapa-2-design.md)
(§1 situação e bloqueios, §2, §3 pesos e % do grupo, §4, §5 e §6). Tabela nova `rdo_progress`: some com o RDO
(CASCADE) e segura a atividade (RESTRICT). O % oficial é **calculado na leitura** por função pura
(`officialProgress`, em `src/lib/obras/progress.ts`), a partir das linhas e do status e dia de cada RDO. Nada é
copiado na aprovação, então reabrir ou devolver um RDO tira o % na hora. `buildSchedule` passa a receber o avanço e
devolve, por linha, o %, o "aguardando", a trava (`locked`) e a situação. O `saveRdo` com linhas toma a trava da obra
**antes** de conferir as atividades e recusa a linha inválida apontando o número dela. O cronograma responde
`has_progress` em quatro casos: virar grupo, mover para dentro, apagar e importar.

**Tech Stack:** Next.js 16, Prisma 6 (adapter PrismaPg), zod 4, next-intl, tsx.

## Global Constraints

- Tudo que já vale:
  - `tenantDb`;
  - `findFirst` + `updateMany`/`deleteMany`, nunca `findUnique`/`update`/`delete`/`upsert`;
  - leitura aninhada com `where: { organizationId }`, gravação aninhada com o `organizationId` à mão (guia 03);
  - i18n pt/en com as mesmas chaves;
  - o nome do módulo é "Obras", e o ERP de referência nunca aparece em código, i18n, commit ou PR.
- **Páginas:** nenhuma página nova. A do RDO e a ficha já chamam `guardArea`.
- **Permissões (spec §4):**
  - quem tem a tela `obras` vê o % e informa avanço no RDO, sem precisar de ADMIN, como no resto do RDO;
  - mudar o cronograma continua com OWNER/ADMIN;
  - o RDO **nunca** mostra R$.
- **Limites:** até 50 linhas de avanço por RDO; cada atividade uma vez; % inteiro de 0 a 100. Só atividade (item sem
  filhos e com as duas datas) da **obra do RDO**.
- **% oficial:**
  - vale o `percent` do RDO `APPROVED` de dia mais recente (0 se nenhum);
  - "aguardando" = um RDO `SUBMITTED` de dia mais recente que o oficial;
  - `DRAFT` nunca conta.
- **Peso (decisão do Eduardo, 04/12/2026):** pelo valor orçado se **todas** as atividades com datas têm valor > 0;
  senão, pela duração de todas. Nunca misturado.
- **Trava:** o `saveRdo` com linhas toma `lockObraSchedule(tx, org, rdo.obraId)` **antes** de ler o cronograma, com
  o `obraId` lido do RDO no banco.
- Migration só no Postgres local. Em produção, o Eduardo aplica pelo SQL Editor com `BEGIN`/`COMMIT` **antes** do
  merge e põe o label `migration-aplicada`. Nunca `migrate deploy`.
- Commits `[Obras] - …`, com as cinco checagens antes de cada um. PR em rascunho, e o auditor revisa antes do ready.

## Decisões deste plano, para o auditor

1. **Decisão do Eduardo (04/12/2026):** os pesos ficam pelo valor, e fica aceito que quem não vê R$ deduza a
   proporção do orçamento entre as atividades (§4). Entra na spec, em "Decisões do Eduardo", item 6, no mesmo commit
   deste plano.
2. **Linha inválida (spec §2, "a mensagem é definida no plano do 4b").**
   - O erro é `progress_invalid`, com `line` contada a partir de 1, na ordem das linhas que o editor mandou.
   - Texto: "A linha {line} do avanço aponta para uma atividade que não recebe mais avanço (virou grupo, foi apagada
     ou é de outra obra). Troque ou remova essa linha: nada foi salvo, e suas mudanças continuam guardadas neste
     aparelho."
   - Nada é gravado, nem os outros campos, e a versão não muda. A cópia no aparelho fica, e a linha aparece em vermelho.
3. **O salvamento automático para de tentar quando o erro não passa sozinho.**
   - Hoje, com qualquer erro, o editor tenta de novo a cada 1,5 s.
   - Com a trava, um `progress_invalid` em laço viraria uma consulta com trava a cada 1,5 s.
   - Proposta: com erro diferente de `unknown`, o editor espera a próxima mudança (`hold`). Isso vale também para os
     erros que já existem (`invalid`, `duplicate`, `unauthorized`…), que também nunca passavam sozinhos.
   - Uma mudança feita **durante** o envio solta a espera (contador de edições).
4. **`progress` opcional no zod.**
   - Ausente = não mexe nas linhas: uma aba aberta antes do deploy, ainda com o código velho, não apaga o avanço salvo
     por outra. `[]` = sem linhas. O editor novo sempre manda.
   - A cópia antiga no aparelho, sem `progress`, ganha as linhas do servidor ao abrir, e nunca uma lista vazia.
5. **A trava só entra com linhas** (`progress.length > 0`), porque apagar linhas nunca cria referência ruim.
   - Ordem: trava da obra → linha do RDO (o `updateMany` condicional).
   - Nenhum caminho toma a linha do RDO e depois a trava da obra. Aprovar não toma a trava; apagar foto e apagar RDO
     não tocam o cronograma. Então não há deadlock.
6. **% do grupo.**
   - Fórmula: `Σw·p/Σw` arredondado **para baixo** (com 1e-9 de folga contra o erro de ponto flutuante).
   - 100 só quando **todas** as atividades descendentes estão em 100; senão, no máximo 99.
   - Sem atividade com datas, o % é `null` e a situação é `noDates`.
7. **Peso calculado sempre com o valor, até para quem não vê R$.**
   - A consulta monta a árvore com o `budget` e tira o valor de todas as linhas **depois**. No 4a tirava antes, mas o
     resultado na tela é o mesmo: nenhum R$, nem a soma do grupo.
   - O ponta a ponta repete o caso 5 do 4a (HTML do membro sem R$).
8. **Item sem datas** fica fora de pesos, situação e escolha. Atividade com datas fora do dia do RDO pode ser escolhida;
   a lista põe antes as do período e as atrasadas.
9. **"Anterior" ao lado de cada linha:**
   - é o % oficial com RDO aprovado de dia **anterior** ao dia **salvo** do RDO, e vem da página;
   - mudar o dia no editor só atualiza o anterior depois de recarregar;
   - uma linha nova começa com o anterior, para o encarregado só subir;
   - informar menos é permitido, com aviso.
10. **Ordem das linhas:** a do cronograma (pelo código) no editor depois de recarregar, no PDF e no snapshot.
11. **Selos:** "Concluída" em verde, "Atrasada" em vermelho, "No prazo" discreto (cinza) e "Defina as datas" em âmbar,
    como no 4a.
12. **"Aguardando aprovação":** mostra o % e o dia do RDO enviado mais recente, quando ele é mais novo que o oficial.
13. **Volume.**
    - A aba lê todas as linhas de avanço da obra (4 campos). Pior caso: 50 por dia, cerca de 18 mil por ano.
    - O 4c precisa da mesma leitura, porque a curva usa o % em cada data.
    - Sem `take`: um corte daria % errado em silêncio. Se pesar, troco por SQL agregado depois.
14. **Aproveito o item de baixa prioridade do #335:**
    - `getRdoView` passa a filtrar `labor`/`equipment` por `organizationId`, como o `getRdoPeriod` já faz;
    - a leitura da aprovação (`move()`) também.
15. **Célula de mais de 500 caracteres** (detalhe do auditor no #336).
    - O parse lê cada célula de texto aparada, cortada em 500 (`SCHEDULE_CELL_MAX`, a mesma constante do zod) e
      aparada de novo. A projeção manda a célula já assim.
    - Como o corte é idempotente, o parse da projeção continua igual ao do original.
    - Uma célula longa numa linha de grupo passa no zod e cai no aviso de sempre (`groupFieldsIgnored`).
16. **`has_progress` vem antes do `needs_confirm`** no virar grupo (subitem e mover para dentro) e na importação. Assim a
    tela nunca pede confirmação de algo que vai ser recusado. A tela também esconde "subitem" e a lixeira das linhas
    travadas, tira do "mover" os alvos travados e desliga "Importar" com um aviso.
17. **Sem mudança** no Geral (fica para o 4c), na lista de RDOs e no "copiar do dia anterior" (que continua sem o
    avanço).
18. **i18n:** +23 chaves (4114 → 4137).

## Mapa de arquivos

| Arquivo | Papel |
|---|---|
| `prisma/schema.prisma` + migration `<data>_obras_rdo_progress` | model `RdoProgress`; `progress` em `Rdo` e em `ObraActivity` |
| `src/lib/tenant-models.ts`, `scripts/check-isolation.ts` | `RdoProgress` no isolamento; caso 25 |
| `src/lib/obras/schedule.ts` | `SCHEDULE_CELL_MAX`, `OfficialProgress`, `ScheduleProgress`, `NO_PROGRESS`, `WeightBasis`, `activityWeights`; `ScheduleRow` com `percent`, `pending`, `locked` e a situação `done`; `buildSchedule(records, today, progress?)` |
| `src/lib/obras/progress.ts` (novo, puro) | `RDO_PROGRESS_MAX_LINES`, `ProgressEntry`, `officialProgress`, `scheduleProgress`, `invalidProgressLine`, `RdoActivityOption`, `progressChoices`, `activityLabels`, `labelProgress` |
| `src/lib/obras/schedule-import.ts`, `src/lib/validations/obra-activity.ts` | o corte de 500 no parse e na projeção; o zod com a constante |
| `src/lib/validations/rdo.ts` | `progress` no zod; `RdoProgressRow`; `RdoFormValues.progress`; `EMPTY_RDO.progress` |
| `scripts/check-obras.ts`, `scripts/check-documents.ts` | casos do avanço, dos pesos, da situação, da validação, do corte e dos PDFs |
| `src/lib/queries/obra-activities.ts` | `readProgressEntries`, `scheduleLabels`, `listObraSchedule` → `{ rows, weightsBy }`, `rdoActivityOptions` |
| `src/lib/queries/rdos.ts` | `progress` no `getRdoView` (valores e rótulos) e no `getRdoPeriod`; filtros de `organizationId` |
| `src/app/actions/rdo.ts` | `saveRdo` com a trava e `progress_invalid`; snapshot com `progress` |
| `src/app/actions/obra-activities.ts` | `has_progress` nos quatro casos; `Tx` com `rdoProgress` |
| `src/lib/obras/rdo-document.ts` | `progress` em `RdoDocumentData.rdo`; seção "Avanço das atividades" |
| `src/components/obras/rdo-progress.tsx` (novo) | a seção do editor |
| `src/components/obras/rdo-editor.tsx` | a seção, o `hold`, a linha marcada, a cópia antiga, o conflito |
| `src/app/[locale]/app/obras/[id]/rdo/[rdoId]/page.tsx` | `activities` para o editor |
| `src/components/obras/schedule-view.tsx`, `status-style.ts` | %, aguardando, selos, travas, nota do peso |
| `src/app/[locale]/app/obras/[id]/page.tsx` | `listObraSchedule` com o formato novo |
| `src/messages/pt.json`, `en.json` | +23 |
| `src/config/modules.ts`, guias 03/04/06, README §7/§8, `CLAUDE.md`, spec | documentação |

---

### Task 1: modelo, migration e isolamento

**Files:** `prisma/schema.prisma`, migration nova, `src/lib/tenant-models.ts`, `scripts/check-isolation.ts`.

**Interfaces:**
- Produces: model `RdoProgress` (`prisma.rdoProgress`) com `id`, `organizationId`, `rdoId`, `activityId`,
  `percent`; as relações `Rdo.progress` e `ObraActivity.progress`.

- [ ] **Step 1: schema.** Depois do model `RdoEquipment`:

```prisma
/// Progress of one activity in one RDO (etapa 2 §2): how far it came, accumulated, on that day. It counts only while
/// the RDO is APPROVED, computed on read (src/lib/obras/progress.ts), so a reopened RDO stops counting by itself.
model RdoProgress {
  id             String @id @default(cuid())
  organizationId String
  rdoId          String
  activityId     String
  /// Whole, 0 to 100.
  percent        Int

  rdo      Rdo          @relation(fields: [rdoId], references: [id], onDelete: Cascade)
  activity ObraActivity @relation(fields: [activityId], references: [id], onDelete: Restrict)

  @@unique([rdoId, activityId])
  @@index([organizationId, activityId])
  @@map("rdo_progress")
}
```

  No model `Rdo`, depois de `equipment RdoEquipment[]`: `progress  RdoProgress[]`. No model `ObraActivity`, depois de
  `children`: `progress RdoProgress[]`. Sem `prisma format`.

- [ ] **Step 2: migration.**
  1. Conferir que o `DATABASE_URL` e o `DIRECT_URL` apontam para `localhost:5433`, olhando só o host e sem imprimir a
     senha.
  2. Rodar `npx --no-install prisma migrate dev --create-only --name obras_rdo_progress`.
  3. O SQL deve ter só isto, e nada de `DROP`:
     - `CREATE TABLE "rdo_progress"`;
     - `CREATE INDEX "rdo_progress_organizationId_activityId_idx"`;
     - `CREATE UNIQUE INDEX "rdo_progress_rdoId_activityId_key"`;
     - a chave `rdo_progress_rdoId_fkey`, `ON DELETE CASCADE`;
     - a chave `rdo_progress_activityId_fkey`, `ON DELETE RESTRICT`.
  4. Rodar `npm run db:migrate`.
  5. Se o `migration_lock.toml` mudar, restaurar.

- [ ] **Step 3: isolamento.** Em `src/lib/tenant-models.ts`, pôr `"RdoProgress"` logo depois de `"RdoEquipment"`.
  Em `scripts/check-isolation.ts`, no caso 24, guardar a folha numa variável: trocar
  `await prisma.obraActivity.create({` (o segundo, o de "Estacas") por `const leafA = await prisma.obraActivity.create({`.
  Depois do caso 24:

```ts
    // 25) The progress lines of an RDO (etapa 2 §2) are tenant-scoped.
    await prisma.rdoProgress.create({
      data: { organizationId: orgA.id, rdoId: rdoA.id, activityId: leafA.id, percent: 40 },
    });
    const progressB = await prisma.rdoProgress.count({ where: { organizationId: orgB.id } });
    assert(progressB === 0, "RDO progress lines scoped to org B exclude org A's");
    const wrongProgress = await prisma.rdoProgress.updateMany({
      where: { rdoId: rdoA.id, organizationId: orgB.id },
      data: { percent: 100 },
    });
    assert(wrongProgress.count === 0, "changing org A's RDO progress with org B filter affects 0 rows");
```

  Na limpeza, nada novo. O `rdo.deleteMany` já vem antes das atividades, e o CASCADE leva as linhas de avanço. Isso
  fica num comentário: `// Then the occurrences and the RDOs (RDO lines and progress go with their RDO, onDelete: Cascade).`

- [ ] **Step 4:** `npm run check:isolation` (passa com 54 asserções) e as cinco checagens. Commit
  `[Obras] - Cria a tabela do avanço das atividades no RDO`.

### Task 2: núcleo puro (% oficial, pesos, situação, escolha e corte de 500)

**Files:** `src/lib/obras/schedule.ts`, `src/lib/obras/progress.ts` (novo), `src/lib/obras/schedule-import.ts`,
`src/lib/validations/obra-activity.ts`, `scripts/check-obras.ts`.

**Interfaces:**
- Produces:
  - em `schedule.ts`:
    - `SCHEDULE_CELL_MAX = 500`;
    - `type OfficialProgress = { percent: number; pending: { percent: number; day: string } | null }`;
    - `type ScheduleProgress = { official: ReadonlyMap<string, OfficialProgress>; reported: ReadonlySet<string> }`;
    - `NO_PROGRESS`;
    - `type ScheduleSituation = "done" | "late" | "onTime" | "noDates"`;
    - `ScheduleRow` com `percent: number | null`, `pending`, `locked: boolean`;
    - `type WeightBasis = "budget" | "duration"`;
    - `activityWeights(rows)` → `{ by: WeightBasis; weight: Map<string, number> }`;
    - `buildSchedule(records, today, progress = NO_PROGRESS)`.
  - em `progress.ts`:
    - `RDO_PROGRESS_MAX_LINES = 50`;
    - `type ProgressStatus`, `type ProgressEntry = { activityId; percent; day; status }`;
    - `officialProgress(entries, before?)` → `Map<string, OfficialProgress>`;
    - `scheduleProgress(entries)` → `ScheduleProgress`;
    - `invalidProgressLine(rows, lines)` → `number | null`;
    - `type RdoActivityOption = { id; code; name; start; end; previous; suggested }`;
    - `progressChoices(rows, previous, day)`;
    - `type ActivityLabels`, `activityLabels(rows)`;
    - `type ProgressLabel = { activityId; code; name; percent }`, `labelProgress(lines, labels)`.

- [ ] **Step 1: casos novos no `check:obras` (falham antes do código).** Nos imports de `../src/lib/obras/schedule`,
  somar `activityWeights`, `SCHEDULE_CELL_MAX` e `type ScheduleRow`. Somar também:

```ts
import {
  officialProgress,
  scheduleProgress,
  invalidProgressLine,
  progressChoices,
  activityLabels,
  labelProgress,
  type ProgressEntry,
} from "../src/lib/obras/progress";
```

e, depois do caso "schedule: never into its own subtree nor past 4 levels; into an activity it converts it":

```ts
const pe = (activityId: string, day: string, status: ProgressEntry["status"], percent: number): ProgressEntry => ({
  activityId,
  day,
  status,
  percent,
});

check("progress: the approved RDO of the latest day sets the %; a draft never counts", () => {
  const off = officialProgress([
    pe("x", "2026-12-01", "APPROVED", 30),
    pe("x", "2026-12-03", "APPROVED", 50),
    pe("x", "2026-12-02", "APPROVED", 90),
    pe("x", "2026-12-04", "DRAFT", 80),
    pe("y", "2026-12-04", "DRAFT", 10),
  ]);
  assert.deepEqual(off.get("x"), { percent: 50, pending: null });
  assert.equal(off.has("y"), false, "a draft alone gives no official %");
});

check("progress: a submitted RDO newer than the official one waits for approval; an older one does not", () => {
  const off = officialProgress([
    pe("x", "2026-12-03", "APPROVED", 50),
    pe("x", "2026-12-05", "SUBMITTED", 70),
    pe("x", "2026-12-04", "SUBMITTED", 60),
    pe("y", "2026-12-03", "APPROVED", 50),
    pe("y", "2026-12-02", "SUBMITTED", 40),
    pe("z", "2026-12-02", "SUBMITTED", 20),
  ]);
  assert.deepEqual(off.get("x"), { percent: 50, pending: { percent: 70, day: "2026-12-05" } });
  assert.deepEqual(off.get("y"), { percent: 50, pending: null });
  assert.deepEqual(off.get("z"), { percent: 0, pending: { percent: 20, day: "2026-12-02" } });
});

check("progress: a reopened or returned RDO leaves the count at once; the previous approved one counts again", () => {
  const lines = (status: ProgressEntry["status"]) => [pe("x", "2026-12-01", "APPROVED", 30), pe("x", "2026-12-03", status, 60)];
  assert.equal(officialProgress(lines("APPROVED")).get("x")!.percent, 60);
  assert.deepEqual(officialProgress(lines("DRAFT")).get("x"), { percent: 30, pending: null }, "reopened or returned");
  assert.deepEqual(officialProgress(lines("SUBMITTED")).get("x"), { percent: 30, pending: { percent: 60, day: "2026-12-03" } });
});

check("progress: the previous % of an RDO counts only approved RDOs of earlier days", () => {
  const entries = [pe("x", "2026-12-01", "APPROVED", 30), pe("x", "2026-12-03", "APPROVED", 60), pe("x", "2026-12-02", "SUBMITTED", 45)];
  assert.equal(officialProgress(entries, "2026-12-03").get("x")!.percent, 30, "the RDO's own day is out");
  assert.equal(officialProgress(entries, "2026-12-04").get("x")!.percent, 60);
  assert.equal(officialProgress(entries, "2026-12-01").has("x"), false);
});

// g = 1 (p = 1.1: 10 days, R$ 300; q = 1.2: 5 days, R$ 100); r = 2 (30 days, R$ 600).
const leaves3 = [
  act("g", null, 1),
  act("p", "g", 1, dated("2026-12-01", "2026-12-10", 300)),
  act("q", "g", 2, dated("2026-12-01", "2026-12-05", 100)),
  act("r", null, 2, dated("2026-11-01", "2026-11-30", 600)),
];
const approvedAt = (o: Record<string, number>) =>
  scheduleProgress(Object.entries(o).map(([id, p]) => pe(id, "2026-12-01", "APPROVED", p)));
const byId = (rows: ScheduleRow[]) => new Map(rows.map((r) => [r.id, r]));
const noQValue = leaves3.map((r) => (r.id === "q" ? { ...r, budget: null } : r));

check("schedule: weights by value only when every dated activity has one; otherwise by duration", () => {
  assert.equal(activityWeights(buildSchedule(leaves3, "2026-12-03")).by, "budget");
  const w = activityWeights(buildSchedule(noQValue, "2026-12-03"));
  assert.equal(w.by, "duration");
  assert.deepEqual([...w.weight.entries()].sort(), [["p", 10], ["q", 5], ["r", 30]]);
});

check("schedule: a group's % is the weighted mean of its activities, rounded down; 100 only when all are 100", () => {
  const rows = byId(buildSchedule(leaves3, "2026-12-03", approvedAt({ p: 50, q: 100 })));
  // By value: (300·50 + 100·100) / 400 = 62.5 → 62.
  assert.deepEqual(["g", "p", "q", "r"].map((id) => rows.get(id)!.percent), [62, 50, 100, 0]);
  // By duration: (10·50 + 5·100) / 15 = 66.7 → 66.
  assert.equal(byId(buildSchedule(noQValue, "2026-12-03", approvedAt({ p: 50, q: 100 }))).get("g")!.percent, 66);
  // (300·100 + 100·99) / 400 = 99.75: never 100 while one is below.
  assert.equal(byId(buildSchedule(leaves3, "2026-12-03", approvedAt({ p: 100, q: 99 }))).get("g")!.percent, 99);
  const all = byId(buildSchedule(leaves3, "2026-12-03", approvedAt({ p: 100, q: 100 }))).get("g")!;
  assert.deepEqual([all.percent, all.situation], [100, "done"]);
  assert.equal(buildSchedule([act("u", null, 1)], "2026-12-03")[0].percent, null, "an undated item has no %");
});

check("schedule: done at 100%, late after the end below 100%, on time otherwise; a group is late if any is", () => {
  const ok = byId(buildSchedule(leaves3, "2026-12-07", approvedAt({ q: 100, r: 100 })));
  assert.deepEqual(["p", "q", "r", "g"].map((id) => ok.get(id)!.situation), ["onTime", "done", "done", "onTime"]);
  const late = byId(buildSchedule(leaves3, "2026-12-07", approvedAt({ q: 90 })));
  assert.deepEqual(["q", "r", "g"].map((id) => late.get(id)!.situation), ["late", "late", "late"]);
});

check("schedule: waiting for approval and the lock come from the RDOs (a draft locks too); without them, nothing", () => {
  const p = scheduleProgress([pe("p", "2026-12-02", "SUBMITTED", 40), pe("q", "2026-12-02", "DRAFT", 10)]);
  const rows = byId(buildSchedule(leaves3, "2026-12-03", p));
  assert.deepEqual([rows.get("p")!.percent, rows.get("p")!.pending, rows.get("p")!.locked], [0, { percent: 40, day: "2026-12-02" }, true]);
  assert.deepEqual(["q", "r", "g"].map((id) => rows.get(id)!.locked), [true, false, false]);
  const none = buildSchedule(leaves3, "2026-12-03");
  assert.ok(none.every((x) => !x.locked && x.pending === null));
  assert.deepEqual(none.map((x) => x.percent), [0, 0, 0, 0]);
});

check("progress: only a dated activity of this schedule takes progress; the bad line is pointed at", () => {
  const rows = buildSchedule([...leaves3, act("u", null, 3)], "2026-12-03");
  assert.equal(invalidProgressLine(rows, [{ activityId: "p" }, { activityId: "r" }]), null);
  assert.equal(invalidProgressLine(rows, [{ activityId: "p" }, { activityId: "g" }]), 2, "a group");
  assert.equal(invalidProgressLine(rows, [{ activityId: "u" }]), 1, "no dates");
  assert.equal(invalidProgressLine(rows, [{ activityId: "q" }, { activityId: "p" }, { activityId: "other" }]), 3, "not here");
});

check("progress: the RDO offers the activities of the day and the late ones first, with the previous %, never a value", () => {
  // s = 1 (future), g = 2 (p = 2.1, q = 2.2), r = 3 (ended at 100%).
  const rows = buildSchedule([act("s", null, 0, dated("2027-01-04", "2027-01-08")), ...leaves3], "2026-12-07");
  const previous = officialProgress(
    [pe("r", "2026-11-28", "APPROVED", 100), pe("q", "2026-12-07", "APPROVED", 100)],
    "2026-12-07",
  );
  const choices = progressChoices(rows, previous, "2026-12-07");
  assert.deepEqual(
    choices.map((c) => [c.code, c.id, c.previous, c.suggested]),
    [
      ["2.1", "p", 0, true],
      ["2.2", "q", 0, true], // ended on 05/12 below 100% before this day (07/12 is this RDO's own day)
      ["1", "s", 0, false],
      ["3", "r", 100, false],
    ],
  );
  assert.ok(choices.every((c) => !("budget" in c)));
});

check("progress labels: in the schedule's order, with today's code and name", () => {
  const labels = activityLabels(buildSchedule(leaves3, "2026-12-03"));
  assert.deepEqual(
    labelProgress(
      [{ activityId: "r", percent: 10 }, { activityId: "p", percent: 20 }, { activityId: "gone", percent: 5 }],
      labels,
    ),
    [
      { activityId: "p", code: "1.1", name: "P", percent: 20 },
      { activityId: "r", code: "2", name: "R", percent: 10 },
      { activityId: "gone", code: "—", name: "—", percent: 5 },
    ],
  );
});
```

e, depois do caso "schedule sheet: only the five columns travel, and the projection reads exactly like the original":

```ts
check("schedule sheet: a cell over 500 characters reads as its first 500; the projection fits the server and reads the same", () => {
  const long = "x".repeat(SCHEDULE_CELL_MAX + 100);
  const rows: ScheduleCell[][] = [
    ["Código", "Nome", "Início", "Fim", "Valor"],
    ["1", "Fundação", long, long, long], // a group line: its date and value are ignored, with a warning
    ["1.1", "Estacas", "01/12/2026", "05/12/2026", "1.000,00"],
    ["2", `  Muro${" ".repeat(600)}`, "01/12/2026", "02/12/2026", null],
  ];
  const projected = projectScheduleRows(rows);
  assert.equal(scheduleRowsSchema.safeParse(projected).success, true);
  assert.deepEqual(parseScheduleRows(projected), parseScheduleRows(rows));
  const parsed = parseScheduleRows(rows);
  assert.deepEqual(parsed.errors, []);
  assert.deepEqual(parsed.warnings.map((w) => [w.line, w.code]), [[2, "groupFieldsIgnored"]]);
  assert.equal(parsed.items.find((it) => it.key === "2")!.name, "Muro");
});
```

- [ ] **Step 2:** rodar `npm run check:obras` e confirmar que **falha**: `progress.ts` ainda não existe.

- [ ] **Step 3: `src/lib/obras/schedule.ts`.**

  Os comentários de dentro dos blocos de código ficam em inglês, como no resto do repositório.
  - **Comentário do topo:** ao fim, somar "The progress (4b) comes from the RDOs (src/lib/obras/progress.ts): an
    activity's % is the one of its latest approved RDO; a group's is the weighted mean of its activities (spec etapa
    2 §3)."
  - **Constante nova, depois de `SCHEDULE_LAST_DAY`:**

```ts
/** The most of a text cell the spreadsheet import reads; the server's zod caps each projected cell at the same size. */
export const SCHEDULE_CELL_MAX = 500;
```

  - **Tipos:** trocar `ScheduleSituation` e `ScheduleRow` por:

```ts
export type ScheduleSituation = "done" | "late" | "onTime" | "noDates";

/** An activity's official progress (spec §2), as src/lib/obras/progress.ts computes it from the RDOs. */
export type OfficialProgress = {
  /** The % of the APPROVED RDO of the latest day pointing at it (0 when none). */
  percent: number;
  /** The latest SUBMITTED RDO of a later day than the official one (any day, when none is approved). */
  pending: { percent: number; day: string } | null;
};

/** What buildSchedule takes from the RDOs: the official % by activity, and every activity some RDO points at. */
export type ScheduleProgress = {
  official: ReadonlyMap<string, OfficialProgress>;
  /** Pointed at by any RDO line, a draft's too: never deleted, turned into a group nor replaced by an import. */
  reported: ReadonlySet<string>;
};
export const NO_PROGRESS: ScheduleProgress = { official: new Map(), reported: new Set() };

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
  /** Activity: its official %; group: the weighted mean of its dated activities; null without dated activities. */
  percent: number | null;
  /** Activity only: a newer submitted RDO waiting for approval. */
  pending: { percent: number; day: string } | null;
  /** Activity only: some RDO points at it (see ScheduleProgress.reported). */
  locked: boolean;
  situation: ScheduleSituation;
};

export type WeightBasis = "budget" | "duration";

/**
 * The weight of each dated activity (spec §3, accepted by Eduardo on 04/12/2026): its value when EVERY dated activity
 * has one above 0, otherwise its duration in days (never mixed). Not normalized: a group divides by its own sum.
 */
export function activityWeights(rows: readonly Pick<ScheduleRow, "id" | "kind" | "days" | "budget">[]): {
  by: WeightBasis;
  weight: Map<string, number>;
} {
  const leaves = rows.filter((r) => r.kind === "activity");
  const byBudget = leaves.length > 0 && leaves.every((r) => r.budget !== null && r.budget > 0);
  return {
    by: byBudget ? "budget" : "duration",
    weight: new Map(leaves.map((r) => [r.id, byBudget ? (r.budget ?? 0) : (r.days ?? 0)])),
  };
}
```

  - **`buildSchedule`:** trocar inteira por:

```ts
type Span = { start: string | null; end: string | null; budget: number | null; height: number };

/**
 * The rows in display order (depth first, siblings in order), each with its code, depth and height, and the values a
 * group takes from its descendants: first start, last end, sum of values (null when none has one). Then the progress
 * (spec §1, §3): an activity is done at 100%, late when it ended before `today` (the Brasília day) below 100%, on time
 * otherwise; a group has the weighted % of its dated activities (activityWeights, rounded down, 100 only when all are),
 * is done when all of them are and late when any is. A record whose parent is not in the list shows at the root; a
 * cycle (never made by the actions, which hold the obra's lock) shows at the end of the first level instead of looping.
 */
export function buildSchedule(
  records: readonly ActivityRecord[],
  today: string,
  progress: ScheduleProgress = NO_PROGRESS,
): ScheduleRow[] {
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
      percent: null,
      pending: null,
      locked: false,
      situation: "noDates",
    });
    const children = (kids.get(r.id) ?? []).filter((c) => !seen.has(c.id));
    if (children.length === 0) {
      if (!r.startDate || !r.endDate) return { start: null, end: null, budget: null, height: 1 };
      const start = dateToDay(r.startDate);
      const end = dateToDay(r.endDate);
      const official = progress.official.get(r.id);
      const percent = official?.percent ?? 0;
      out[index] = {
        ...out[index],
        kind: "activity",
        start,
        end,
        days: scheduleDays(start, end),
        budget: r.budget,
        percent,
        pending: official?.pending ?? null,
        locked: progress.reported.has(r.id),
        situation: percent >= 100 ? "done" : end < today ? "late" : "onTime",
      };
      return { start, end, budget: r.budget, height: 1 };
    }
    const span: Span = { start: null, end: null, budget: null, height: 0 };
    for (const [i, c] of children.entries()) {
      const s = walk(c, `${code}.${i + 1}`, depth + 1);
      if (s.start !== null && (span.start === null || s.start < span.start)) span.start = s.start;
      if (s.end !== null && (span.end === null || s.end > span.end)) span.end = s.end;
      if (s.budget !== null) span.budget = Math.round(((span.budget ?? 0) + s.budget) * 100) / 100;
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
    };
    return span;
  }

  for (const [i, r] of roots.entries()) walk(r, String(i + 1), 1);
  let next = roots.length;
  for (const r of [...records].sort(siblingOrder)) if (!seen.has(r.id)) walk(r, String(++next), 1);

  // A group's descendants follow it in `out` (depth first), up to the next row at its depth or above.
  const { weight } = activityWeights(out);
  for (const [i, g] of out.entries()) {
    if (g.kind !== "group") continue;
    let sum = 0;
    let weighted = 0;
    let dated = 0;
    let done = 0;
    let late = false;
    for (let j = i + 1; j < out.length && out[j].depth > g.depth; j++) {
      const a = out[j];
      if (a.kind !== "activity") continue;
      const w = weight.get(a.id) ?? 0;
      sum += w;
      weighted += w * (a.percent ?? 0);
      dated++;
      if (a.situation === "done") done++;
      else if (a.situation === "late") late = true;
    }
    if (dated === 0) continue; // percent null, "noDates"
    g.percent = done === dated ? 100 : sum > 0 ? Math.min(99, Math.floor(weighted / sum + 1e-9)) : 0;
    g.situation = done === dated ? "done" : late ? "late" : "onTime";
  }
  return out;
}
```

- [ ] **Step 4: `src/lib/obras/progress.ts` (novo).**

```ts
/**
 * The progress of the schedule's activities as the RDOs report it (spec etapa 2 §2), pure (no server-only): check:obras,
 * the queries, the actions and the RDO editor use it. Nothing is copied to the activity: the % is computed on every
 * read from the RDO lines and their RDO's status and day, so reopening or returning an approved RDO takes it out at once.
 */
import type { OfficialProgress, ScheduleProgress, ScheduleRow } from "@/lib/obras/schedule";

/** Progress lines per RDO (spec §2). */
export const RDO_PROGRESS_MAX_LINES = 50;

export type ProgressStatus = "DRAFT" | "SUBMITTED" | "APPROVED";
/** One progress line of an RDO, with the RDO's day ("AAAA-MM-DD") and status. */
export type ProgressEntry = { activityId: string; percent: number; day: string; status: ProgressStatus };

/**
 * The official % of each activity some line points at (spec §2): the APPROVED RDO of the latest day; pending = the
 * latest SUBMITTED RDO of a later day than that one (any day, when none is approved). DRAFT never counts. With `before`,
 * only RDOs of earlier days count (the "previous" next to a line of the RDO of that day). No tie: one RDO per obra and day.
 */
export function officialProgress(entries: readonly ProgressEntry[], before?: string): Map<string, OfficialProgress> {
  const approved = new Map<string, ProgressEntry>();
  const submitted = new Map<string, ProgressEntry>();
  for (const e of entries) {
    if (before !== undefined && e.day >= before) continue;
    const into = e.status === "APPROVED" ? approved : e.status === "SUBMITTED" ? submitted : null;
    if (!into) continue;
    const seen = into.get(e.activityId);
    if (!seen || e.day > seen.day) into.set(e.activityId, e);
  }
  const out = new Map<string, OfficialProgress>();
  for (const id of new Set([...approved.keys(), ...submitted.keys()])) {
    const a = approved.get(id);
    const s = submitted.get(id);
    out.set(id, {
      percent: a?.percent ?? 0,
      pending: s && (!a || s.day > a.day) ? { percent: s.percent, day: s.day } : null,
    });
  }
  return out;
}

/** What buildSchedule takes: the official % and every activity some RDO points at (a draft too). */
export function scheduleProgress(entries: readonly ProgressEntry[]): ScheduleProgress {
  return { official: officialProgress(entries), reported: new Set(entries.map((e) => e.activityId)) };
}

/**
 * The first line (1 = the first) whose activity is not a dated activity of `rows`, or null when all are: a group, an
 * item without dates, another obra's or company's item, or one that no longer exists (spec §2). `rows` = buildSchedule of
 * the RDO's obra, read under the obra's lock.
 */
export function invalidProgressLine(rows: readonly ScheduleRow[], lines: readonly { activityId: string }[]): number | null {
  const ok = new Set(rows.filter((r) => r.kind === "activity").map((r) => r.id));
  const i = lines.findIndex((l) => !ok.has(l.activityId));
  return i === -1 ? null : i + 1;
}

/** An activity the RDO may point at. Never a value: the RDO never shows R$. */
export type RdoActivityOption = {
  id: string;
  code: string;
  name: string;
  start: string;
  end: string;
  /** The official % before the RDO's day (0 when none). */
  previous: number;
  /** In its period on the RDO's day, or already ended below 100%: listed first. */
  suggested: boolean;
};

/** Every dated activity for the RDO of `day` (spec §2): the suggested first, each part in the schedule's order. */
export function progressChoices(
  rows: readonly ScheduleRow[],
  previous: ReadonlyMap<string, OfficialProgress>,
  day: string,
): RdoActivityOption[] {
  const all: RdoActivityOption[] = [];
  for (const r of rows) {
    if (r.kind !== "activity" || r.start === null || r.end === null) continue;
    const before = previous.get(r.id)?.percent ?? 0;
    all.push({
      id: r.id,
      code: r.code,
      name: r.name,
      start: r.start,
      end: r.end,
      previous: before,
      suggested: (r.start <= day && r.end >= day) || (r.end < day && before < 100),
    });
  }
  return [...all.filter((o) => o.suggested), ...all.filter((o) => !o.suggested)];
}

/** Code, name and display position of every item, from buildSchedule's rows. */
export type ActivityLabels = ReadonlyMap<string, { code: string; name: string; index: number }>;
export function activityLabels(rows: readonly ScheduleRow[]): ActivityLabels {
  return new Map(rows.map((r, index) => [r.id, { code: r.code, name: r.name, index }]));
}

/** A progress line with its activity's code and name, as the RDO, its PDFs and the approval snapshot show it. */
export type ProgressLabel = { activityId: string; code: string; name: string; percent: number };
/** The lines in the schedule's order; "—" for an activity not in `labels` (never expected: the link is RESTRICT). */
export function labelProgress(
  lines: readonly { activityId: string; percent: number }[],
  labels: ActivityLabels | null,
): ProgressLabel[] {
  const at = (id: string) => labels?.get(id)?.index ?? Number.MAX_SAFE_INTEGER;
  return [...lines]
    .sort((a, b) => at(a.activityId) - at(b.activityId))
    .map((l) => ({
      activityId: l.activityId,
      code: labels?.get(l.activityId)?.code ?? "—",
      name: labels?.get(l.activityId)?.name ?? "—",
      percent: l.percent,
    }));
}
```

- [ ] **Step 5: o corte de 500.**
  - **Em `src/lib/obras/schedule-import.ts`:**
    - pôr `SCHEDULE_CELL_MAX` no import de `@/lib/obras/schedule`;
    - logo depois de `isBlankRow`, somar:

```ts
/**
 * A cell as the import reads it: a text trimmed, cut at SCHEDULE_CELL_MAX and trimmed again; a number or an empty cell
 * as it is. Idempotent, so the projection (made of clipped cells) reads exactly like the original.
 */
const clipCell = (c: ScheduleCell | undefined): ScheduleCell =>
  c == null ? null : typeof c === "number" ? c : c.trim().slice(0, SCHEDULE_CELL_MAX).trim();
```

    - no `pick`, trocar `return at === undefined ? null : (row[at] ?? null);` por
      `return at === undefined ? null : clipCell(row[at]);`;
    - somar ao comentário do `projectScheduleRows` a frase "Each text cell travels clipped (clipCell), within the
      server's cap."

  - **Em `src/lib/validations/obra-activity.ts`:**
    - importar `SCHEDULE_CELL_MAX`;
    - trocar `z.string().max(500)` por `z.string().max(SCHEDULE_CELL_MAX)`.

- [ ] **Step 6:** `npm run check:obras` passa: os 45 casos de antes continuam e entram 12 novos, total 57. Rodar
  também as cinco checagens. Elas passam porque `ScheduleRow` só ganhou campos, e a tela ainda não os lê. Commit
  `[Obras] - Calcula o % oficial, os pesos e a situação do cronograma`.

### Task 3: o avanço no servidor do RDO (validação, consultas, `saveRdo`, snapshot e PDFs)

**Files:** `src/lib/validations/rdo.ts`, `src/lib/queries/obra-activities.ts`, `src/lib/queries/rdos.ts`,
`src/app/actions/rdo.ts`, `src/lib/obras/rdo-document.ts`, `scripts/check-obras.ts`, `scripts/check-documents.ts`.

**Interfaces:**
- Consumes: a Task 2 (`buildSchedule`, `officialProgress`, `invalidProgressLine`, `progressChoices`, `activityLabels`,
  `labelProgress`, `RDO_PROGRESS_MAX_LINES`).
- Produces:
  - `RdoProgressRow = { activityId: string; percent: number }`; `RdoFormValues.progress: RdoProgressRow[]`;
  - `readProgressEntries(client, org, obraId)` → `ProgressEntry[]`;
  - `scheduleLabels(client, org, obraId)` → `ActivityLabels`;
  - `rdoActivityOptions(org, obraId, day)` → `RdoActivityOption[]`;
  - `RdoView.progress: ProgressLabel[]`;
  - `RdoResult` com `error: "progress_invalid"` e `line?: number`;
  - `RdoDocumentData.rdo.progress: { code; name; percent }[]`.

- [ ] **Step 1: validação (`src/lib/validations/rdo.ts`).**
  - Importar `RDO_PROGRESS_MAX_LINES` de `@/lib/obras/progress`.
  - Depois do `rdoEquipmentSchema`:

```ts
export const rdoProgressSchema = z.object({
  activityId: z.string().trim().min(1).max(64),
  percent: z.number().int().min(0).max(100),
});
```

  - No `rdoSchema`, depois de `equipment`:

```ts
  /** Absent = the RDO's lines stay as they are (a tab opened before this field existed); [] = none. */
  progress: z
    .array(rdoProgressSchema)
    .max(RDO_PROGRESS_MAX_LINES)
    .refine((lines) => new Set(lines.map((l) => l.activityId)).size === lines.length)
    .optional(),
```

  - Somar `export type RdoProgressRow = { activityId: string; percent: number };`.
  - Somar `progress: RdoProgressRow[];` ao `RdoFormValues`, depois de `equipment`.
  - Somar `progress: [],` ao `EMPTY_RDO`.

- [ ] **Step 2: consultas do cronograma (`src/lib/queries/obra-activities.ts`).**
  - Imports:
    - `dateToDay` de `@/lib/obras/dates`;
    - `activityWeights` e `type WeightBasis` de `@/lib/obras/schedule`;
    - de `@/lib/obras/progress`: `officialProgress`, `scheduleProgress`, `progressChoices`, `activityLabels`,
      `type ActivityLabels`, `type ProgressEntry` e `type RdoActivityOption`.
  - Depois de `lockObraSchedule`:

```ts
/**
 * Every progress line pointing at this obra's activities, with its RDO's day and status (spec etapa 2 §2): the official
 * % is computed from them on each read. organizationId by hand, in the filter and in the relation (as
 * readActivityRecords). No `take`: a cut would give a wrong % in silence (worst case, 50 lines a day).
 */
export async function readProgressEntries(
  client: Pick<TenantDb, "rdoProgress">,
  organizationId: string,
  obraId: string,
): Promise<ProgressEntry[]> {
  const rows = await client.rdoProgress.findMany({
    // Lines of an RDO of this obra pointing at an activity of this obra (saveRdo already ensures it; defense).
    where: { organizationId, rdo: { organizationId, obraId }, activity: { organizationId, obraId } },
    select: { activityId: true, percent: true, rdo: { select: { date: true, status: true } } },
  });
  return rows.map((r) => ({
    activityId: r.activityId,
    percent: r.percent,
    day: dateToDay(r.rdo.date),
    status: r.rdo.status,
  }));
}

/** Today's code and name of every item of the obra's schedule (the RDO, its PDFs and the approval snapshot show them). */
export async function scheduleLabels(
  client: Pick<TenantDb, "obraActivity">,
  organizationId: string,
  obraId: string,
): Promise<ActivityLabels> {
  return activityLabels(buildSchedule(await readActivityRecords(client, organizationId, obraId), brasiliaDay()));
}

/** The activities an RDO of `day` may point at, with the % before that day (spec §2). Never a value. */
export async function rdoActivityOptions(
  organizationId: string,
  obraId: string,
  day: string,
): Promise<RdoActivityOption[]> {
  const db = tenantDb(organizationId);
  const [records, entries] = await Promise.all([
    readActivityRecords(db, organizationId, obraId),
    readProgressEntries(db, organizationId, obraId),
  ]);
  if (records.length === 0) return [];
  return progressChoices(buildSchedule(records, day), officialProgress(entries, day), day);
}
```

  - Trocar o `listObraSchedule` por:

```ts
export type ObraSchedule = { rows: ScheduleRow[]; weightsBy: WeightBasis | null };

/**
 * The Planejamento tab (spec §1–§4): the tree with the official %, the lines waiting for approval and the situation.
 * The weights use the values (spec §3, accepted on 04/12/2026), so the tree is built with them; without `withBudget`
 * (OWNER/ADMIN or the finance screen, resolved by the page) every value, the group sums included, is dropped right
 * after, before anything reaches the client (spec §4).
 */
export async function listObraSchedule(
  organizationId: string,
  obraId: string,
  opts: { withBudget: boolean },
): Promise<ObraSchedule> {
  const db = tenantDb(organizationId);
  const [records, entries] = await Promise.all([
    readActivityRecords(db, organizationId, obraId),
    readProgressEntries(db, organizationId, obraId),
  ]);
  const rows = buildSchedule(records, brasiliaDay(), scheduleProgress(entries));
  const weights = activityWeights(rows);
  return {
    rows: opts.withBudget ? rows : rows.map((r) => ({ ...r, budget: null })),
    weightsBy: weights.weight.size > 0 ? weights.by : null,
  };
}
```

  - A página da ficha (`src/app/[locale]/app/obras/[id]/page.tsx`), no mesmo passo, para o typecheck passar:
    - trocar `... : [];` do `schedule` por `... : null;`;
    - no `ScheduleView`, trocar `rows={schedule}` por `rows={schedule?.rows ?? []}`.
    - O comentário de cima vira "Without showValue every amount is dropped by the query itself, before anything
      reaches the client (the weights still use them, spec §3/§4)."

- [ ] **Step 3: consultas do RDO (`src/lib/queries/rdos.ts`).**
  - Imports: `scheduleLabels` de `@/lib/queries/obra-activities`, e `labelProgress` com `type ProgressLabel` de
    `@/lib/obras/progress`.
  - Trocar o tipo e o `rdoValues` por:

```ts
type RdoWithLines = Prisma.RdoGetPayload<{
  include: { labor: true; equipment: true; progress: { select: { activityId: true; percent: true } } };
}>;

/** The form values of an RDO row with its lines (the editor and the PDFs read the same shape); progress already labeled. */
function rdoValues(rdo: RdoWithLines, progress: ProgressLabel[]): RdoFormValues {
```

  - Dentro de `rdoValues`, depois de `equipment: …`, somar:
    `progress: progress.map((p) => ({ activityId: p.activityId, percent: p.percent })),`.
  - No `getRdoView`, o `include` fica:

```ts
    include: {
      labor: { where: { organizationId }, orderBy: { id: "asc" } },
      equipment: { where: { organizationId }, orderBy: { id: "asc" } },
      progress: { where: { organizationId }, select: { activityId: true, percent: true } },
      obra: { select: { id: true, code: true, name: true, status: true } },
    },
```

  - Também no `getRdoView`, trocar `const values = rdoValues(rdo);` por:

```ts
  // Spec §2: today's code and name, in the schedule's order (the RDO stores only the activity's id).
  const progress = labelProgress(
    rdo.progress,
    rdo.progress.length > 0 ? await scheduleLabels(db, organizationId, rdo.obraId) : null,
  );
  const values = rdoValues(rdo, progress);
```

    e somar `progress,` ao objeto devolvido, depois de `values,`.
  - No `getRdoPeriod`:
    - somar ao `include`: `progress: { where: { organizationId }, select: { activityId: true, percent: true } },`;
    - antes do `const items`: `const labels = rows.some((r) => r.progress.length > 0) ? await scheduleLabels(db, organizationId, obraId) : null;`;
    - dentro do `map`: `const progress = labelProgress(r.progress, labels);`;
    - no objeto `rdo`: `values: rdoValues(r, progress),` e `progress,`.
  - O comentário do `getRdoPeriod` passa a dizer "The labor, equipment and progress lines carry their own
    organizationId filter".

- [ ] **Step 4: o `saveRdo` e o snapshot (`src/app/actions/rdo.ts`).**
  - Imports:
    - `buildSchedule` de `@/lib/obras/schedule`;
    - `invalidProgressLine` de `@/lib/obras/progress`;
    - `lockObraSchedule`, `readActivityRecords` e `scheduleLabels` de `@/lib/queries/obra-activities`;
    - `labelProgress` e `type ActivityLabels` de `@/lib/obras/progress`.
  - Tipos:

```ts
type Err =
  | "unauthorized"
  | "forbidden"
  | "invalid"
  | "not_found"
  | "closed"
  | "locked"
  | "conflict"
  | "duplicate"
  | "progress_invalid"
  | "unknown";
/** `line` only with progress_invalid: the progress line refused (1 = the first, in the order sent). */
export type RdoResult = { ok: true; id: string; version: number } | { ok: false; error: Err; line?: number };
```

  - Comentário do `saveRdo`: somar "With progress lines, the obra's lock comes first and the activities are checked
    under it (spec §2/§5): a line that is not a dated activity of this RDO's obra → progress_invalid with its line,
    nothing written. Absent `progress` keeps the lines."
  - A transação do `saveRdo` e o tratamento logo depois ficam assim (labor e equipment iguais):

```ts
    const progress = v.progress;
    const outcome = await db.$transaction(async (tx): Promise<{ saved: boolean; line?: number }> => {
      if (progress && progress.length > 0) {
        // The obra's lock BEFORE reading the schedule, keyed by the obraId read from the RDO: without it, an admin
        // turning the activity into a group while this saves would leave the progress pointing at a group.
        await lockObraSchedule(tx, org, rdo.obraId);
        const rows = buildSchedule(await readActivityRecords(tx, org, rdo.obraId), brasiliaDay());
        const line = invalidProgressLine(rows, progress);
        if (line !== null) return { saved: false, line };
      }
      const res = await tx.rdo.updateMany({
        where: { id, status: "DRAFT", version },
        data: { ...fieldsOf(v), ...(date ? { date } : {}), version: { increment: 1 } },
      });
      if (res.count === 0) return { saved: false };
      // … labor and equipment exactly as before …
      if (progress !== undefined) {
        await tx.rdoProgress.deleteMany({ where: { rdoId: id, organizationId: org } });
        if (progress.length > 0) {
          await tx.rdoProgress.createMany({
            data: progress.map((p) => ({ organizationId: org, rdoId: id, activityId: p.activityId, percent: p.percent })),
          });
        }
      }
      return { saved: true };
    });

    if (outcome.line !== undefined) return { ok: false, error: "progress_invalid", line: outcome.line };
    if (!outcome.saved) {
      const now = await db.rdo.findFirst({ where: { id }, select: { status: true } });
      return fail(!now ? "not_found" : now.status !== "DRAFT" ? "locked" : "conflict");
    }
```

    O `return true` do fim da transação antiga sai, porque o `return { saved: true }` toma o lugar.
  - O `previousDayLines` fica igual. Somar ao comentário dele: "Never the progress (spec §2)".
  - **Snapshot.** O `RdoWithLines` desse arquivo passa a ser:

```ts
type RdoWithLines = Prisma.RdoGetPayload<{
  include: {
    labor: true;
    equipment: true;
    progress: { select: { activityId: true; percent: true } };
    obra: { select: { code: true } };
    photos: { select: { id: true } };
  };
}>;
```

    O `approvedSnapshot` passa a se chamar `approvedSnapshot(rdo: RdoWithLines, labels: ActivityLabels | null)` e,
    entre `equipment` e `photoIds`, ganha:

```ts
    // Spec §2: the code and the name of the day, so the history still reads after a rename or a move.
    progress: labelProgress(rdo.progress, labels),
```

  - No `move()`, o `include` fica:

```ts
      include: {
        labor: { where: { organizationId: org } },
        equipment: { where: { organizationId: org } },
        progress: { where: { organizationId: org }, select: { activityId: true, percent: true } },
        obra: { select: { code: true } },
        photos: {
          where: { organizationId: org, kind: "PHOTO", deletedAt: null },
          orderBy: { createdAt: "asc" },
          select: { id: true },
        },
      },
```

    e, antes do `db.$transaction`:

```ts
    const labels = m === "approve" && rdo.progress.length > 0 ? await scheduleLabels(db, org, rdo.obraId) : null;
```

    com `snapshot: m === "approve" ? approvedSnapshot(rdo, labels) : undefined,`.

- [ ] **Step 5: PDFs (`src/lib/obras/rdo-document.ts`).**
  - No `RdoDocumentData.rdo`, depois de `history`:

```ts
    /** Progress lines with today's code and name (spec §2), in the schedule's order. Never a value. */
    progress: { code: string; name: string; percent: number }[];
```

  - No `rdoSheet`, depois do `const equipment`:

```ts
  const progress = rdo.progress.length
    ? table(["Código", "Atividade", "%"], rdo.progress.map((p) => [esc(p.code), esc(p.name), esc(`${p.percent}%`)]))
    : null;
```

  - Ainda no `rdoSheet`, a linha `<h2>Equipamentos</h2>${equipment}` vira
    `<h2>Equipamentos</h2>${equipment}${progress ? `\n<h2>Avanço das atividades</h2>${progress}` : ""}`. Sem avanço,
    o HTML sai byte a byte igual ao de antes.
  - As duas rotas não mudam: passam o `RdoView` e os itens do `getRdoPeriod`, que já levam o `progress`.

- [ ] **Step 6: checagens.**
  - **`scripts/check-obras.ts`:**
    - o `docRdo` ganha `progress: [],` depois de `history: []`;
    - importar `RDO_PROGRESS_MAX_LINES` de `../src/lib/obras/progress`;
    - depois do caso "RDO validation: function × quantity, never a CPF; limits", somar:

```ts
check("RDO validation: progress — a whole % from 0 to 100, at most 50 lines, each activity once; absent keeps them", () => {
  const ok = (progress: unknown) => rdoSchema.safeParse({ ...toRdoInput(EMPTY_RDO), progress }).success;
  assert.equal(ok([{ activityId: "a", percent: 0 }, { activityId: "b", percent: 100 }]), true);
  assert.equal(ok([]), true);
  assert.equal(ok(undefined), true, "an old tab sends none: the lines stay");
  assert.equal(ok([{ activityId: "a", percent: 101 }]), false);
  assert.equal(ok([{ activityId: "a", percent: -1 }]), false);
  assert.equal(ok([{ activityId: "a", percent: 2.5 }]), false);
  assert.equal(ok([{ activityId: " ", percent: 5 }]), false);
  assert.equal(ok([{ activityId: "a", percent: 5 }, { activityId: "a", percent: 6 }]), false);
  assert.equal(ok(Array.from({ length: RDO_PROGRESS_MAX_LINES + 1 }, (_, i) => ({ activityId: `a${i}`, percent: 1 }))), false);
  assert.deepEqual(EMPTY_RDO.progress, []);
});
```

    - e, depois do caso "the one-RDO document keeps one sheet and its photo section":

```ts
check("the RDO documents show the progress (code, activity, %), escaped and without values; none = no section", () => {
  const rdo = { ...docRdo(3, "2026-11-03", "APPROVED"), progress: [{ code: "1.2", name: "Alvenaria <bloco>", percent: 60 }] };
  const one = renderRdoDocument({ orgName: "X", obra: docObra, rdo, photos: [] });
  assert.ok(one.includes("<h2>Avanço das atividades</h2>"));
  assert.ok(one.includes("<td>1.2</td><td>Alvenaria &lt;bloco&gt;</td><td>60%</td>"));
  assert.ok(!one.includes("R$"));
  const period = renderRdoPeriodDocument({
    orgName: "X",
    obra: docObra,
    from: "2026-11-01",
    to: "2026-11-30",
    withPhotos: false,
    drafts: 0,
    items: [{ rdo, photos: [], morePhotos: 0 }],
  });
  assert.ok(period.includes("<h2>Avanço das atividades</h2>"));
  const none = renderRdoDocument({ orgName: "X", obra: docObra, rdo: docRdo(3, "2026-11-03", "APPROVED"), photos: [] });
  assert.ok(!none.includes("Avanço das atividades"));
});
```

  - **`scripts/check-documents.ts`:** no caso do RDO, somar ao `rdo` a linha
    `progress: [{ code: "1.2", name: hostile, percent: 40 }],` e somar o escape do nome à conferência que já existe.
    O `"<img src=x"` da lista já pega o nome sem escape.
  - Rodar `npm run check:obras`, que vai a 59 casos, e `npm run check:documents`.

- [ ] **Step 7:** cinco checagens. O typecheck pega todo `RdoFormValues` sem `progress`, inclusive no editor, que já
  recebe `rdo.values` com ele. Commit `[Obras] - Grava o avanço no RDO com a trava da obra`.

### Task 4: o cronograma barra o que quebraria um avanço (`has_progress`)

**Files:** `src/app/actions/obra-activities.ts`.

**Interfaces:**
- Produces: `ActivityError` com `"has_progress"`; as quatro actions respondem com ele.

- [ ] **Step 1:** em `src/app/actions/obra-activities.ts`:
  - somar `| "has_progress"` ao `ActivityError`, depois de `"has_children"`;
  - trocar o `Tx` por `type Tx = Pick<TenantDb, "obraActivity" | "rdoProgress">;`;
  - depois do `nextPosition`, somar:

```ts
/** Some RDO line, a draft's too, points at this activity (spec §1): it is never deleted nor turned into a group. */
async function hasProgress(tx: Tx, org: string, activityId: string): Promise<boolean> {
  return (await tx.rdoProgress.count({ where: { organizationId: org, activityId } })) > 0;
}
```

- [ ] **Step 2: `createActivity`.** Trocar as linhas de `needs_confirm` e da conversão por:

```ts
      if (parent?.kind === "activity") {
        // Checked before asking, so the screen never asks to confirm something refused anyway.
        if (await hasProgress(tx, org, parent.id)) return fail("has_progress");
        if (!convert) return fail("needs_confirm");
        await tx.obraActivity.updateMany({ where: { id: parent.id, organizationId: org }, data: CLEARED });
      }
```

- [ ] **Step 3: `moveActivity`.** Trocar as duas linhas de `target.converts` por:

```ts
      if (target.converts && parentId !== null) {
        if (await hasProgress(tx, org, parentId)) return fail("has_progress");
        if (!convert) return fail("needs_confirm");
        await tx.obraActivity.updateMany({ where: { id: parentId, organizationId: org }, data: CLEARED });
      }
```

- [ ] **Step 4: `deleteActivity`.** Trocar o comentário "4b:" e o `has_children` por:

```ts
      if (row.childCount > 0) return fail("has_children");
      // Spec §1: an activity that ever took progress may be edited, never deleted (its RDO lines are RESTRICT).
      if (await hasProgress(tx, org, id)) return fail("has_progress");
```

- [ ] **Step 5: `importSchedule`.** Trocar o comentário "4b:" pela conferência, antes do `existing`:

```ts
      // Spec §1: only while no RDO pointed progress at this obra's schedule (a draft's line counts too).
      const reported = await tx.rdoProgress.count({
        where: { organizationId: org, activity: { organizationId: org, obraId: obra.id } },
      });
      if (reported > 0) return fail("has_progress");
```

  Com isso, a ordem dentro da transação é: trava → `has_progress` → `needs_confirm` → corte do pai → apagar → criar.
  O comentário da função ganha "Refused with has_progress once any RDO pointed progress at the schedule."

- [ ] **Step 6:** cinco checagens. Commit `[Obras] - Barra mudanças no cronograma com avanço informado`.

### Task 5: as telas (seção do RDO, aba Planejamento) e o i18n

**Files:** `src/components/obras/rdo-progress.tsx` (novo), `src/components/obras/rdo-editor.tsx`,
`src/app/[locale]/app/obras/[id]/rdo/[rdoId]/page.tsx`, `src/components/obras/schedule-view.tsx`,
`src/components/obras/status-style.ts`, `src/app/[locale]/app/obras/[id]/page.tsx`, `src/messages/pt.json`,
`src/messages/en.json`.

**Interfaces:**
- Consumes: `RdoActivityOption`, `ProgressLabel`, `RDO_PROGRESS_MAX_LINES` (Task 2); `RdoView.progress`,
  `rdoActivityOptions`, `RdoResult.line` (Task 3); `ObraSchedule` (Task 3); `has_progress` (Task 4).

- [ ] **Step 1: i18n (+23).** Usar `scratchpad/add-i18n-obj.js`, que insere sem reformatar o arquivo, com um arquivo
  de entradas por idioma.

  **pt:**

```json
[
  [["obras", "rdo", "section"], "progress", "Avanço das atividades"],
  [["obras", "rdo"], "progress", {
    "hint": "Escolha a atividade do cronograma e informe até onde ela chegou (% acumulado). Só conta depois que o RDO for aprovado.",
    "search": "Buscar por código ou nome",
    "add": "Adicionar atividade",
    "choose": "Adicionar atividade…",
    "suggested": "No período ou atrasadas",
    "others": "Outras atividades",
    "percent": "% acumulado",
    "previous": "Anterior aprovado: {n}%",
    "lower": "Menor que o anterior: confira (vale como correção).",
    "unavailable": "Esta atividade não recebe mais avanço (virou grupo, foi apagada ou é de outra obra). Troque ou remova a linha.",
    "max": "Limite de {max} atividades por RDO.",
    "empty": "Nenhuma atividade informada neste RDO."
  }],
  [["obras", "rdo", "error"], "progress_invalid", "A linha {line} do avanço aponta para uma atividade que não recebe mais avanço (virou grupo, foi apagada ou é de outra obra). Troque ou remova essa linha: nada foi salvo, e suas mudanças continuam guardadas neste aparelho."],
  [["obras", "schedule", "situation"], "late", "Atrasada"],
  [["obras", "schedule", "situation"], "onTime", "No prazo"],
  [["obras", "schedule", "situation"], "done", "Concluída"],
  [["obras", "schedule"], "pending", "{n}% informado em {day}, aguardando aprovação"],
  [["obras", "schedule"], "weightsBudget", "O % dos grupos é ponderado pelo valor orçado."],
  [["obras", "schedule"], "weightsDuration", "O % dos grupos é ponderado pela duração (nem toda atividade tem valor orçado)."],
  [["obras", "schedule"], "importLocked", "A importação fica desligada depois que algum RDO informou avanço nesta obra."],
  [["obras", "schedule"], "percentLabel", "{n}%"],
  [["obras", "schedule", "errors"], "has_progress", "Já há avanço informado em RDO: a atividade não pode ser apagada nem virar grupo, e o cronograma não pode ser trocado pela planilha."]
]
```

  **en:**

```json
[
  [["obras", "rdo", "section"], "progress", "Activity progress"],
  [["obras", "rdo"], "progress", {
    "hint": "Pick the schedule activity and enter how far it has come (accumulated %). It only counts once the RDO is approved.",
    "search": "Search by code or name",
    "add": "Add activity",
    "choose": "Add activity…",
    "suggested": "In progress or late",
    "others": "Other activities",
    "percent": "Accumulated %",
    "previous": "Previously approved: {n}%",
    "lower": "Lower than before: check it (it counts as a correction).",
    "unavailable": "This activity no longer takes progress (it became a group, was deleted or belongs to another site). Replace or remove the line.",
    "max": "Limit of {max} activities per RDO.",
    "empty": "No activity reported in this RDO."
  }],
  [["obras", "rdo", "error"], "progress_invalid", "Progress line {line} points to an activity that no longer takes progress (it became a group, was deleted or belongs to another site). Replace or remove that line: nothing was saved, and your changes are still kept on this device."],
  [["obras", "schedule", "situation"], "late", "Late"],
  [["obras", "schedule", "situation"], "onTime", "On time"],
  [["obras", "schedule", "situation"], "done", "Done"],
  [["obras", "schedule"], "pending", "{n}% reported on {day}, awaiting approval"],
  [["obras", "schedule"], "weightsBudget", "Group % is weighted by the budgeted value."],
  [["obras", "schedule"], "weightsDuration", "Group % is weighted by duration (not every activity has a budgeted value)."],
  [["obras", "schedule"], "importLocked", "Import is off once an RDO has reported progress on this site."],
  [["obras", "schedule"], "percentLabel", "{n}%"],
  [["obras", "schedule", "errors"], "has_progress", "Progress was already reported in an RDO: the activity cannot be deleted or become a group, and the schedule cannot be replaced by a spreadsheet."]
]
```

  Conferir, com `node`, que pt e en têm as mesmas 4137 chaves e que o arquivo só ganhou linhas (`git diff --stat`).

- [ ] **Step 2: `src/components/obras/status-style.ts`.** Trocar o `SCHEDULE_SITUATION_STYLE` e o comentário dele por:

```ts
/** Pill colors of a schedule line's situation (spec etapa 2 §1): late in red, done in green, on time discreet. */
export const SCHEDULE_SITUATION_STYLE: Record<ScheduleSituation, string> = {
  done: "bg-green-500/10 text-green-600",
  late: "bg-red-500/10 text-red-600",
  onTime: "bg-muted text-muted-foreground",
  noDates: "bg-amber-500/10 text-amber-600",
};
```

  com `import type { ScheduleSituation } from "@/lib/obras/schedule";` no topo.

- [ ] **Step 3: `src/components/obras/rdo-progress.tsx` (novo).**

```tsx
"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/field";
import { cn } from "@/lib/utils";
import { RDO_PROGRESS_MAX_LINES, type ProgressLabel, type RdoActivityOption } from "@/lib/obras/progress";
import type { RdoProgressRow } from "@/lib/validations/rdo";

const selectClass =
  "h-10 w-full rounded-lg border border-border bg-card px-3 text-sm focus-visible:border-brand focus-visible:outline-none disabled:opacity-70 max-md:h-11";

/** Compared without case or accents. */
const fold = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

/**
 * "Avanço das atividades" in the RDO editor (spec etapa 2 §2): one activity (never a group) and its accumulated % per
 * line, up to 50, each activity once. Next to each line, the official % before this RDO's day; less is allowed, with a
 * warning. A line whose activity is not offered any more (it became a group, was deleted, or is another obra's: an old
 * copy on this device) shows as unavailable, and so does `badLine` (1 = the first), the one the server refused. Never
 * a value in R$.
 */
export function RdoProgress({
  lines,
  options,
  labels,
  editable,
  badLine,
  onChange,
}: {
  lines: RdoProgressRow[];
  options: RdoActivityOption[];
  /** Code and name of the saved lines: a read-only RDO, or an activity no longer offered. */
  labels: ProgressLabel[];
  editable: boolean;
  badLine: number | null;
  onChange: (lines: RdoProgressRow[]) => void;
}) {
  const t = useTranslations("obras.rdo");
  const [query, setQuery] = useState("");
  const byId = new Map(options.map((o) => [o.id, o]));
  const saved = new Map(labels.map((l) => [l.activityId, l]));
  const chosen = new Set(lines.map((l) => l.activityId));
  const q = fold(query.trim());
  const free = options.filter((o) => !chosen.has(o.id) && (!q || fold(`${o.code} ${o.name}`).includes(q)));
  const suggested = free.filter((o) => o.suggested);
  const others = free.filter((o) => !o.suggested);
  const full = lines.length >= RDO_PROGRESS_MAX_LINES;

  function add(id: string) {
    const o = byId.get(id);
    if (!o || chosen.has(id) || full) return;
    onChange([...lines, { activityId: id, percent: o.previous }]);
    setQuery("");
  }

  const option = (o: RdoActivityOption) => (
    <option key={o.id} value={o.id}>
      {`${o.code} ${o.name}`}
    </option>
  );

  return (
    <fieldset className="rounded-xl border border-border bg-card p-4" disabled={!editable}>
      <legend className="px-1 text-sm font-medium">{t("section.progress")}</legend>
      <p className="mb-3 mt-1 text-xs text-muted-foreground">{t("progress.hint")}</p>
      <div className="flex flex-col gap-3">
        {lines.length === 0 ? <p className="text-sm text-muted-foreground">{t("progress.empty")}</p> : null}
        {lines.map((l, i) => {
          const o = byId.get(l.activityId);
          const label = o ?? saved.get(l.activityId);
          const bad = badLine === i + 1 || (editable && !o);
          const lower = o !== undefined && l.percent < o.previous;
          return (
            <div
              key={l.activityId}
              className={cn(
                "grid gap-2 rounded-lg border p-3 sm:grid-cols-[1fr_6rem_auto] sm:items-center",
                bad ? "border-red-500" : "border-border",
              )}
            >
              <div className="min-w-0">
                <p className="break-words text-sm">
                  <span className="tabular-nums text-muted-foreground">{label?.code ?? "—"}</span> {label?.name ?? "—"}
                </p>
                {o ? <p className="text-xs text-muted-foreground">{t("progress.previous", { n: o.previous })}</p> : null}
                {lower ? <p className="text-xs text-amber-600">{t("progress.lower")}</p> : null}
                {bad ? <p className="text-xs text-red-500">{t("progress.unavailable")}</p> : null}
              </div>
              <Input
                aria-label={`${t("progress.percent")} · ${label?.code ?? ""}`}
                type="number"
                inputMode="numeric"
                min={0}
                max={100}
                step={1}
                value={l.percent}
                onChange={(e) =>
                  onChange(
                    lines.map((x, j) =>
                      j === i ? { ...x, percent: Math.min(100, Math.max(0, Math.round(Number(e.target.value) || 0))) } : x,
                    ),
                  )
                }
              />
              {editable ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-label={t("remove")}
                  onClick={() => onChange(lines.filter((_, j) => j !== i))}
                >
                  <Trash2 className="size-4" />
                </Button>
              ) : null}
            </div>
          );
        })}
        {editable && full ? (
          <p className="text-xs text-muted-foreground">{t("progress.max", { max: RDO_PROGRESS_MAX_LINES })}</p>
        ) : null}
        {editable && !full ? (
          <div className="grid gap-2 sm:grid-cols-2">
            <Input
              aria-label={t("progress.search")}
              placeholder={t("progress.search")}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <select aria-label={t("progress.add")} className={selectClass} value="" onChange={(e) => add(e.target.value)}>
              <option value="">{t("progress.choose")}</option>
              {suggested.length > 0 ? <optgroup label={t("progress.suggested")}>{suggested.map(option)}</optgroup> : null}
              {others.length > 0 ? <optgroup label={t("progress.others")}>{others.map(option)}</optgroup> : null}
            </select>
          </div>
        ) : null}
      </div>
    </fieldset>
  );
}
```

- [ ] **Step 4: o editor (`src/components/obras/rdo-editor.tsx`).**
  - **Imports:**
    - `RdoProgress` de `@/components/obras/rdo-progress`;
    - `type RdoActivityOption` de `@/lib/obras/progress`;
    - `type RdoProgressRow` de `@/lib/validations/rdo`.
  - **Prop nova** `activities: RdoActivityOption[]`, com o comentário do componente ganhando "Progress lines: see
    RdoProgress."
  - **Estado novo** junto dos outros:
    `const [badLine, setBadLine] = useState<number | null>(null);`, `const hold = useRef(false);` e
    `const edits = useRef(0);`.
  - **Depois de `clearLocal`:**

```ts
/** A copy saved before the progress existed has no `progress`: it keeps the server's lines, never an empty list. */
function withProgress(copy: LocalCopy | null, server: RdoProgressRow[]): LocalCopy | null {
  return copy && !Array.isArray(copy.values.progress) ? { ...copy, values: { ...copy.values, progress: server } } : copy;
}
```

  - **`flush`:**
    - no começo do `try`, guardar `const sent = edits.current;`;
    - no `if (r.ok)`, somar `setBadLine(null);`;
    - trocar o `else` final dos erros por:

```ts
      } else {
        // Only "unknown" may pass by itself: any other refusal waits for the next change instead of a request every
        // 1.5 s (a change made while this was on its way still goes).
        dirty.current = true;
        hold.current = r.error !== "unknown" && edits.current === sent;
        setBadLine(r.error === "progress_invalid" ? (r.line ?? null) : null);
        setSaveState("error");
        setMessage(t(`error.${r.error}`, { line: r.line ?? 0 }));
      }
```

    - no `finally`, trocar a condição por `if (!paused.current && !hold.current && dirty.current) schedule(...)`.
  - **`update`:** logo depois do `if (!editable) return;`, somar `edits.current++;`, `hold.current = false;` e
    `setBadLine(null);`.
  - **Restauração no mount:** trocar `const local = readLocal(rdo.id);` por
    `const local = withProgress(readLocal(rdo.id), rdo.values.progress);`.
  - **`online`:** trocar a condição por `if (dirty.current && !paused.current && !hold.current) void flush();`.
  - **`doMove` (envio):** trocar o `setMessage(t("saveFirst"))` por:

```ts
          // A refusal (hold) already says what to fix; otherwise a save is still on its way.
          if (!hold.current) setMessage(t("saveFirst"));
```

  - **`copyPrevious`:** fica igual, com o comentário "(spec §2: never the progress)".
  - **Faixa de conflito**, dentro do `<pre>`, depois do equipamento:

```tsx
              {stale.values.progress.map((p) => `${progressName(p.activityId)} · ${p.percent}%\n`).join("")}
```

    com, junto de `setLabor`/`setEquipment`:

```ts
  const progressName = (id: string) => {
    const o = activities.find((a) => a.id === id) ?? rdo.progress.find((l) => l.activityId === id);
    return o ? `${o.code} ${o.name}` : "—";
  };
```

  - **A seção, depois do `fieldset` de Equipamentos:**

```tsx
      {activities.length > 0 || values.progress.length > 0 ? (
        <RdoProgress
          lines={values.progress}
          options={activities}
          labels={rdo.progress}
          editable={editable}
          badLine={badLine}
          onChange={(progress) => update({ progress })}
        />
      ) : null}
```

- [ ] **Step 5: a página do RDO.** Em `src/app/[locale]/app/obras/[id]/rdo/[rdoId]/page.tsx`:
  - importar `rdoActivityOptions` de `@/lib/queries/obra-activities`;
  - depois do `if (!rdo) notFound();`:

```ts
  // Spec §2: the activities this RDO may point at, with the % before its saved day. Never a value.
  const activities = await rdoActivityOptions(ctx.organizationId, rdo.obraId, rdo.values.date);
```

  - passar `activities={activities}` ao `RdoEditor`.

- [ ] **Step 6: a aba Planejamento (`src/components/obras/schedule-view.tsx`).**
  - **Imports:**
    - `type WeightBasis` de `@/lib/obras/schedule`, no import que já existe;
    - `formatDay`, que já está.
  - **Comentário do `ScheduleView`:** trocar a última frase ("Only the 'set the dates' pill…") por "Each line shows the
    official %, the one waiting for approval and the situation (spec §1). A line some RDO points at (`locked`) loses
    'add a subitem' and the bin, is never a target that would turn it into a group, and switches the import off."
  - **Props:** somar `weightsBy: WeightBasis | null`.
  - **Variável nova,** logo depois do `full`:

```ts
  const anyLocked = rows.some((r) => r.locked);
```

  - **`MoveForm`:** a linha `const targets = moveTargets(rows, row.id);` vira:

```ts
  // An activity with progress never becomes a group (spec §1): it is not offered as a parent.
  const targets = moveTargets(rows, row.id).filter((x) => !x.converts || !rows.find((r) => r.id === x.parentId)?.locked);
```

  - **Cabeçalho,** depois do `<p>` da contagem:

```tsx
          {weightsBy ? (
            <p className="text-xs text-muted-foreground">{t(weightsBy === "budget" ? "weightsBudget" : "weightsDuration")}</p>
          ) : null}
```

  - **Botão "Importar":** `disabled={busy || anyLocked}`. Logo depois da `div` dos botões, ainda no `canEdit`:

```tsx
            {anyLocked ? <p className="w-full text-xs text-muted-foreground">{t("importLocked")}</p> : null}
```

    Para o aviso ir para a linha de baixo, a `div` dos botões passa a ser `flex flex-wrap justify-end gap-2`.
  - **Cada linha.** Dentro do `<div className="min-w-0 flex-1">`, depois do `<p>` das datas:

```tsx
                    {row.pending ? (
                      <p className="text-xs text-amber-600">
                        {t("pending", { n: row.pending.percent, day: formatDay(row.pending.day) })}
                      </p>
                    ) : null}
```

    O selo de `noDates` dá lugar a:

```tsx
                  {row.percent !== null ? (
                    <span className="shrink-0 text-sm font-medium tabular-nums">{t("percentLabel", { n: row.percent })}</span>
                  ) : null}
                  <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-xs font-medium", SCHEDULE_SITUATION_STYLE[row.situation])}>
                    {t(`situation.${row.situation}`)}
                  </span>
```

  - **Botões da linha:**
    - "subitem": `row.depth < SCHEDULE_MAX_DEPTH && !row.locked ? (`;
    - lixeira: `row.childCount === 0 && !row.locked ? (`.
  - **Na página da ficha:** passar `weightsBy={schedule?.weightsBy ?? null}` ao `ScheduleView`.

- [ ] **Step 7:** as cinco checagens e o `check:page-guards`. Commit `[Obras] - Mostra o avanço no RDO e no cronograma`.

### Task 6: ponta a ponta, mutações, documentação e PR

- [ ] **Step 1: `scratchpad/obras-4b-e2e.ts`.**
  - Segue o molde do `obras-4a-e2e.ts`:
    - fases `criar | testar | limpar`;
    - servidor local, com dados só no Postgres local, apagados no fim;
    - sessões por `sealSession`;
    - actions chamadas pelo id do `server-reference-manifest.json`, postadas na página que as importa:
      `/app/obras/<id>/rdo/<rdoId>` para as do RDO e `/app/obras/<id>` para as do cronograma.
  - Empresas:
    - **A:** com Obras e Financeiro, e o módulo em prévia liberado;
    - **B.**
  - Pessoas:
    - `donoA`, OWNER;
    - `membroA`, MEMBER com a tela `obras` e sem `finance`;
    - `semTelaA`, MEMBER sem `obras`;
    - `donoB`.
  - Obras:
    - **A1**, com cronograma: grupo **G** "Estrutura", com **P** "Pilares" (01/12/2026 a 30/12/2026, 30 dias,
      R$ 300) e **Q** "Vigas" (01/12/2026 a 15/12/2026, 15 dias, R$ 100); **R** "Fundação" (01/11 a 30/11/2026,
      R$ 600); **W** "Arremates" (01/12/2026 a 20/12/2026, R$ 50), para o apagar; **U**, item sem datas;
    - **A2**, com a atividade **X**;
    - **A3**, vazia, para o corte de 500;
    - **A4**, com **Z1…Z10** (com datas e valor), para a corrida, num RDO próprio; fica fora de A1 para não mudar
      os pesos de lá;
    - **B1**, com **Y**.
  - Os RDOs são criados por `getOrCreateRdo`, nos dias 02/12 e 03/12.
  - Casos:
  1. **salvar:**
     - `membroA` (sem ADMIN) salva o RDO de 02/12 com P = 40 e Q = 100 → `ok`, a versão sobe 1, e há 2 linhas no
       banco com o `organizationId` de A;
     - a aba ainda mostra 0% (é rascunho);
     - P e Q aparecem sem lixeira e sem "subitem", e "Importar" vem desligado com o aviso.
  2. **linha inválida:**
     - [P, G] → `progress_invalid`, `line` 2;
     - [P, U] → 2;
     - [X de A2] → 1;
     - [Y de B1] → 1;
     - ["nao-existe"] → 1;
     - em todos, a versão não mudou e as linhas de antes continuam.
  3. **forma:**
     - duplicado, 51 linhas, 101 e 2,5 → `invalid`;
     - sem o campo `progress` → `ok`, e as 2 linhas ficam.
  4. **% oficial:**
     - enviar o RDO de 02/12 → a aba mostra P 0% e "40% informado em 02/12/2026, aguardando aprovação";
     - aprovar → P 40%, Q 100% "Concluída", G 55% (por valor: (300·40 + 100·100)/400), R 0% "Atrasada";
     - reabrir → P e Q voltam a 0%, sem "aguardando".
  5. **peso:**
     - aprovado de novo, `donoA` tira o valor de Q → G 60% (pela duração: (30·40 + 15·100)/45), com a nota "pela
       duração";
     - devolve o valor de Q → 55% e a nota "pelo valor".
  6. **`has_progress`:**
     - subitem em P, com e sem `convert` → `has_progress`;
     - mover R para dentro de P → `has_progress`;
     - apagar P → `has_progress`;
     - apagar W, que só tem linha no rascunho de 03/12 → `has_progress` (o rascunho também trava);
     - importar em A1 com `replace` → `has_progress`;
     - nada mudou no banco.
  7. **snapshot:** a aprovação grava `progress` com `code` e `name`. Depois, P é renomeado e G troca de lugar com R. O
     snapshot antigo guarda o código e o nome velhos, e o RDO e o PDF mostram os novos.
  8. **trava:**
     - 10 rodadas de `saveRdo` com uma linha em Zk ao mesmo tempo que `createActivity` sob Zk com `convert`
       (`Promise.all`);
     - em cada rodada, exatamente uma das duas dá `ok`, e nenhuma linha de avanço aponta para um grupo.
  9. **PDFs:** o PDF do RDO e o do período mostram "Avanço das atividades" com o código e o nome atuais de P, sem
     "R$".
  10. **R$:**
      - o HTML da aba para `membroA` não tem "300,00", "100,00", "600,00", "50,00" nem "400,00", mas tem o % de G;
      - (ajuste do auditor) o payload cru do HTML do `membroA` não tem nenhum `"budget":` seguido de número (as
        props serializadas: 300, 100, 600, 50 e o 400 do grupo), só `"budget":null`; é por aí que a M14 cai;
      - para `donoA`, tem os valores;
      - o HTML do RDO não tem R$ para ninguém.
  11. **guarda:** `semTelaA` → a página do RDO dá `NEXT_REDIRECT`, e o `saveRdo` responde `unauthorized`.
  12. **isolamento:**
      - uma linha com o `organizationId` de B, inserida direto no banco no RDO de A, não aparece no RDO, no PDF nem na
        aba;
      - P continua com o mesmo %.
  13. **corte de 500:** importar em A3 uma planilha com uma célula de data de 600 caracteres numa linha de grupo →
      `ok`. Antes dava `invalid` sem `issues`.
- [ ] **Step 2: mutações.** Cada uma tem de derrubar o caso indicado; depois, volta ao original. O roteiro é o do
  `mut-4a.sh`: `FROM=`, `/login` com 200 antes de cada rodada e "RODADA INVÁLIDA" quando falta o resumo.
  - M0: `saveRdo` sem `lockObraSchedule` → 8. É corrida: se não cair em 10 rodadas, digo isso no PR em vez de chamar
    de provado.
  - M1: `saveRdo` sem o `invalidProgressLine` → 2.
  - M2: `invalidProgressLine` aceitando grupo (`kind !== "undated"`) → 2.
  - M3: `readActivityRecords` sem o filtro `obraId` → 2 (X de A2 passa).
  - M4: troca das linhas sem o `if (progress !== undefined)` → 3.
  - M5: `officialProgress` contando `SUBMITTED` como oficial → 4.
  - M6: `officialProgress` contando `DRAFT` → 1.
  - M7: % do grupo pela média simples → 5.
  - M8: `activityWeights` sempre pela duração → 4 e 5.
  - M9: `createActivity` sem `hasProgress` → 6.
  - M10: `moveActivity` sem `hasProgress` → 6.
  - M11: `deleteActivity` sem `hasProgress` → 6. O RESTRICT vira `unknown`, não `has_progress`.
  - M12: `importSchedule` sem a conferência → 6 (`unknown` pelo RESTRICT).
  - M13: snapshot sem os rótulos (`labels` = null) → 7.
  - M14: `listObraSchedule` sem tirar o `budget` → 10 (pelo `"budget":` com número no payload cru).
  - M15: `include` do `progress` no `getRdoView` sem `where: { organizationId }` → 12.
  - M16: `pick` sem o `clipCell` → 13.
- [ ] **Step 3: documentação.**
  - **spec:** já ganhou o item 6 em "Decisões do Eduardo" no commit deste plano. Nada mais.
  - **guia 03:**
    - "95 hoje" → "96 hoje";
    - no `check:isolation`, "cronograma" → "cronograma e avanço no RDO", e 52 → 54 asserções;
    - o item da trava ganha a frase: "O `saveRdo` com linhas de avanço toma a mesma trava **antes** de conferir as
      atividades (no RDO, a trava da obra vem antes da linha do RDO; nenhum caminho faz o contrário)";
    - item novo: as linhas de avanço gravadas no `saveRdo` levam o `organizationId` à mão, e as leituras aninhadas
      (`getRdoView`, `getRdoPeriod`, aprovação) levam `where: { organizationId }`.
  - **guia 04, parágrafo Cronograma:**
    - o % e a situação são calculados na leitura, só de RDO aprovado;
    - `has_progress` no virar grupo, no mover para dentro, no apagar e no importar (antes do `needs_confirm`);
    - o peso é pelo valor (sem R$ na tela de quem não pode).
  - **guia 04, parágrafo RDO:** quem edita o RDO informa o avanço; uma linha que não é atividade com datas da obra
    volta `progress_invalid` com a linha.
  - **guia 06, no `check:obras`:** somar "Do avanço: o % oficial (o RDO aprovado de dia mais recente; o rascunho
    nunca conta; o reaberto sai na hora), o aguardando aprovação, o anterior de um RDO, os pesos (pelo valor só se
    todas têm; senão pela duração), o % do grupo (para baixo; 100 só com todas), a situação, a linha inválida, a
    escolha no RDO, a validação das linhas e a seção nos PDFs. Da planilha, também a célula de mais de 500
    caracteres". Somar também `src/lib/obras/progress.ts` à lista de arquivos.
  - **`src/config/modules.ts`:** a `desc` do "Cronograma" passa a ser "Atividades e grupos em até 4 níveis, com datas,
    duração e valor orçado; importação por planilha .xlsx ou .csv; o avanço de cada atividade vem dos RDOs
    aprovados." Conferir se o guia 04 cita essa descrição.
  - **README §7:** trocar "Ainda sem avanço: o % e a situação "em atraso" chegam no 4b, a curva S no 4c." por
    "**Avanço** (plano `docs/superpowers/plans/2026-12-04-obras-pr4b-avanco-rdo.md`): no RDO, a seção "Avanço das
    atividades" (até 50 linhas, % acumulado, tabela `rdo_progress`); o % oficial vem do RDO aprovado de dia mais
    recente, calculado na leitura (`src/lib/obras/progress.ts`), então reabrir um RDO tira o % na hora; o `saveRdo`
    com linhas toma a trava da obra; atividade com avanço não se apaga, não vira grupo, e a obra com avanço não
    importa planilha. A curva S chega no 4c."
  - **README §8:**

```markdown
**Antes do merge da branch `feature/obras-etapa-2-pr4b` (módulo Obras, PR 4b: avanço no RDO):**
- Aplicar `prisma/migrations/<data>_obras_rdo_progress/migration.sql` num editor vazio: `BEGIN;`, o arquivo inteiro e
  `COMMIT;` (guia 07). Ela não tem `ALTER TYPE … ADD VALUE`, então vai inteira na transação.
- Ela só **cria** a tabela `rdo_progress`, o índice único `rdo_progress_rdoId_activityId_key`, o índice
  `rdo_progress_organizationId_activityId_idx` e as chaves `rdo_progress_rdoId_fkey` (CASCADE) e
  `rdo_progress_activityId_fkey` (RESTRICT). Não apaga nada. Conferir num editor separado:
  `SELECT count(*) FROM rdo_progress;` (0) e
  `SELECT conname FROM pg_constraint WHERE conname IN ('rdo_progress_rdoId_fkey', 'rdo_progress_activityId_fkey');`
  (2 linhas). Depois, o label `migration-aplicada` no PR.
- **Não** use `migrate deploy`. O `migrate resolve` é opcional (só registro).
- **Sem ela, todo RDO e a aba Planejamento quebram ao abrir, e salvar RDO falha** (os três leem a tabela nova). O
  módulo está em prévia, então só as empresas de `PREVIEW_MODULES_ORG_IDS` seriam afetadas; mesmo assim ela vai
  **antes** do merge.
```

  - **`CLAUDE.md`:** 4114 → 4137.
- [ ] **Step 4: fechamento.**
  - Rodar as cinco checagens, `check:page-guards`, `check:obras`, `check:documents` e `check:isolation`.
  - Commit `[Obras] - Documenta o avanço no RDO` e push.
  - Abrir o PR em rascunho `[Obras] - Avanço das atividades no RDO (etapa 2, PR 4b)`, com o roteiro da migration e o
    resultado do ponta a ponta e das mutações, e mandar ao auditor.
  - A tela a 360 px só com a autorização do Eduardo.
