# Orçamentos 7b-1: o módulo em prévia, as telas e as Tabelas SINAPI (banco e leitura) — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** o módulo Orçamentos passa a existir em prévia, com as telas `orcamentos` e `sinapi` guardadas, as seis tabelas
do SINAPI no banco (migration só aditiva) e a tela "Tabelas SINAPI" listando as tabelas prontas da empresa. Ainda sem
envio de arquivo: ele chega no 7b-2.

**Architecture:**
- **Banco:** os modelos da spec §6 que o 7b usa (`SinapiImport`, `SinapiItem`, `SinapiRecipeLine`, `SinapiTable`,
  `SinapiPrice` e `BudgetSettings`) entram numa migration só, já neste PR, para o 7b-2 sair sem migration. Todos têm
  `organizationId`, entram em `TENANT_MODELS` e ganham o caso 28 do `check:isolation`.
- **Módulo e telas:** o registro segue as três fontes de verdade (guia 04): `modules.ts` (módulo `orcamentos`,
  `preview: true`), `screens.ts` (`orcamentos` e `sinapi`) e `page-guards.ts` (as duas áreas). Cada área é uma pasta
  própria em `/app`, com layout e páginas chamando `guardArea`, porque o `check:page-guards` exige a mesma guarda em
  toda página de uma pasta.
- **Leitura:** `listSinapiTables` em [src/lib/queries/sinapi.ts](../../../src/lib/queries/sinapi.ts), pelo `tenantDb`,
  só com `ready: true`. A tela mostra estado, mês, regime, insumos, composições, "sem custo", quem enviou e quando.

**Tech Stack:** Next.js 16 (server components), Prisma 6.19 com `engineType = "client"` e o adapter `PrismaPg`,
next-intl, lucide-react. Sem dependência nova.

## Global Constraints

- Spec: [2026-12-08-orcamentos-design.md](../specs/2026-12-08-orcamentos-design.md), §1, §2, §6 e §8.
- Da spec, literal:
  - "O módulo: `orcamentos`, 'Orçamentos', em prévia (`preview: true`) como Obras. Até ficar pronto, só as empresas
    de `PREVIEW_MODULES_ORG_IDS` o veem. O preço na Loja fica para a saída da prévia." (§1)
  - "Duas telas gateáveis: `orcamentos`: a lista e o orçamento; `sinapi`: 'Tabelas SINAPI'. Cada página chama o
    `guardArea` logo depois do `requireOrgContext`." (§1)
  - "Toda tabela nova carrega `organizationId`, entra em `TENANT_MODELS` e é lida pelo `tenantDb` (guia 03). O
    `check:isolation` passa a cobri-las." (§6)
  - "A tabela é única por empresa + mês + UF + regime." (§2, Regras)
  - "Até a importação ficar pronta, as linhas gravadas ficam presas ao registro e invisíveis para o orçamento." (§2,
    item 5)
  - "As migrations de 7b a 7e são aplicadas pelo Eduardo no Supabase antes do merge (`db execute` +
    `migrate resolve --applied`, guia 07)." (§6). O caminho de hoje do guia 07 é o SQL Editor com `BEGIN;`/`COMMIT;`.
- O nome do ERP de referência não aparece em código, i18n, commit, PR nem plano.
- Sem rota nova, sem server action nova e sem gravação pela tela neste PR.
- i18n: 21 chaves novas por idioma, de 4397 para 4418, com o `CLAUDE.md` atualizado no commit que as cria
  (Task 2: 10 chaves, 4407; Task 3: 11 chaves, 4418).
- "Mexeu numa fonte de verdade, atualize o guia no mesmo commit" (CLAUDE.md): `tenant-models.ts` → guia 03 (Task 1);
  `modules.ts`, `screens.ts` e `page-guards.ts` → guia 04 (Task 2).
- Antes de cada commit, com `</dev/null`:
  `bash $S/cinco.sh && npm run check:obras && npm run check:page-guards && npm run check:painel`.
- Banco: só o Postgres local (`localhost:5433`). Nada de `migrate dev`, `migrate deploy` ou `migrate reset` contra a
  produção. A migration de produção é do Eduardo, pelo SQL Editor, antes do merge (seção "Migration em produção").
- Branch `feature/orcamentos-7b`, criada da `origin/feature/orcamentos` (`d145e0e`, que já tem a spec e o 7a, ainda
  sem merge no #362). Depois do merge do #362, a `main` entra nela por merge antes do PR.

## A divisão do 7b e o que fica para o 7b-2

O auditor sugeriu partir o 7b em dois PRs, e este plano segue a sugestão:
- **7b-1 (este plano):** o módulo em prévia, as telas com a guarda, a migration de todas as tabelas do SINAPI e a
  leitura da lista. Não grava nada pela tela.
- **7b-2 (plano próprio, depois do merge do 7b-1):** a rota de envio (guia 05, 30 MB, `.xlsx` com "PK",
  `putPrivate`), a leitura em fatias (`readPrivateBytes`, `WorkbookReader`), a validação da 1ª fatia, as travas
  (`pg_try_advisory_xact_lock(hashtext('sinapi_slice'))` global e `pg_advisory_xact_lock` por empresa + mês), a
  importação abandonada depois de 2 h (conferida ao abrir a tela e ao começar uma importação, sem cron), a exclusão de
  tabela, o `BudgetSettings` lembrando a última escolha, o `check:orcamentos` com o xlsx sintético (guia 06) e a
  medição de RSS e tempo da fatia no local.

Notas do auditor para o plano do 7b-2 (parecer de 10/12 sobre `72023a4`):
- (a) `BudgetSettings` tem `organizationId @unique`. A gravação de `lastUfs`/`lastRegimes` não usa `upsert` (guia 03):
  usa `findFirst` + `updateMany` ou `create`, com nova tentativa no P2002.
- (b) A exclusão de tabela não limpa `SinapiItem`/`SinapiRecipeLine` pelo `importId`: o cadastro e a receita do mês
  são da 1ª importação e servem às outras tabelas do mês. Pelo `importId`, só quando a importação falha.
- (c) As gravações em lote contam com os índices únicos como 2ª rede: o plano diz como o lote reage ao P2002
  (`skipDuplicates`, ou erro com a aba e a linha).

**Nota para o Eduardo (pelo auditor):** a §8 da spec dizia "Entrega em 5 PRs". Com a divisão, são 6 (7a, 7b-1, 7b-2,
7c, 7d, 7e). O commit deste plano atualiza a §8 com uma linha, e nada mais da spec muda.

## Os seis pontos do auditor

1. **Isolamento.** As seis tabelas têm `organizationId` e entram em `TENANT_MODELS` (Task 1). O `SinapiPrice` tem o
   próprio `organizationId`, e toda leitura dele passa pelo `tenantDb`, que põe o filtro: nunca só pelo `tableId`. O
   caso 28 do `check:isolation` prova isso lendo os preços da tabela de A com o filtro de B (0 linhas). O guia 03 vai
   no mesmo commit.
2. **Migration.** Gerada só no local, com `npm run db:migrate` (Task 1, passo 5, depois da conferência do host). O
   SQL exato está na seção "Migration em produção", com o passo 0, o `BEGIN;`/`COMMIT;`, a conferência num editor
   separado e o `migrate resolve --applied` opcional, sempre antes do merge.
3. **Divisão.** Seguida (seção acima).
4. **Rota pelo guia 05.** Fica no 7b-2, porque este PR não tem rota. O plano do 7b-2 traz sessão, módulo e tela
   (`sinapi`), OWNER/ADMIN, `declaredTooLarge` de 30 MB antes de ler o corpo, `putPrivate` e o guia 05 no mesmo
   commit.
5. **Abandonada sem cron.** Fica no 7b-2. O banco já nasce pronto para isso: `SinapiImport.lastSliceAt` e o índice
   `(organizationId, status)`.
6. **Fatia medida e trava global documentada.** Ficam no 7b-2, que tem as fatias. O comentário do bloco do schema e o
   guia 03 deste PR já dizem que as travas chegam lá.

## Decisões deste plano

- **D1. Todas as tabelas do 7b agora.** Assim o 7b-2 é só código, e a produção recebe uma migration a menos no meio
  da importação.
- **D2. `BudgetSettings` nasce só com `lastUfs` e `lastRegimes`.** O BDI e os impostos padrão (spec §1) entram no 7c,
  com a migration dele, que já existe pela spec (`ALTER TABLE ... ADD COLUMN`). Assim o 7b não cria coluna que ninguém
  usa.
- **D3. Entre as tabelas do SINAPI, só o id, sem FK**, exceto preço → tabela (`Cascade`, como a spec). As linhas em
  massa (cerca de 57 mil linhas de receita por mês) são gravadas em lotes e limpas pelo `importId`, com o índice
  `(organizationId, importId)`. Os índices únicos são a segunda rede contra lote gravado duas vezes:
  - item: `(organizationId, month, kind, code)`;
  - receita: `(organizationId, month, compositionCode, position)`, com `position` (a ordem da linha na composição)
    acrescentado ao esboço da §6;
  - tabela: `(organizationId, month, uf, regime)`;
  - preço: `(tableId, kind, code)`.
- **D4. `SinapiImport.month` aceita nulo.** A rota cria o registro antes de ler o arquivo, e o mês sai da linha 3 na
  1ª fatia ("O mês é lido do arquivo, nunca digitado", §2 item 4). Os demais `month` são obrigatórios.
- **D5. `SinapiImport.error` é `Json`** (`{ code, sheet?, row? }`), porque a spec pede o erro "com a aba e a linha".
- **D6. `priceMonthly: 0` durante a prévia.** A spec deixa o preço para a saída da prévia. Nas empresas da prévia, a
  Loja mostra "Grátis" até lá. Se o Eduardo preferir um valor, é uma linha.
- **D7. As duas telas são pastas no topo de `/app`:** `/app/orcamentos` e `/app/sinapi`. O `check:page-guards` cobra
  a mesma guarda em toda página da pasta, então "Tabelas SINAPI" não pode morar dentro de `/app/orcamentos` com outra
  tela. As chaves de tela, de navegação e de rota ficam iguais, como pede o comentário de `screens.ts`.
- **D8. A coluna "quantos orçamentos a usam"** (spec §2, "O que se guarda") entra no 7c, junto com o `BudgetVersion`.

## Mapa de arquivos

| Arquivo | Task | O que muda |
|---|---|---|
| `prisma/schema.prisma` | 1 | bloco novo no fim: 3 enums e 6 modelos |
| `prisma/migrations/<carimbo>_orcamentos_sinapi/migration.sql` | 1 | gerado pelo `db:migrate` |
| `src/lib/tenant-models.ts` | 1 | 6 nomes em `TENANT_MODELS` |
| `scripts/check-isolation.ts` | 1 | caso 28 e a limpeza |
| `docs/guia/03-multi-tenancy.md` | 1 | a contagem de `TENANT_MODELS` e o parágrafo do SINAPI |
| `README.md` | 1, 2 | §8: a migration (Task 1); §1, o parágrafo de abertura e §7: o módulo (Task 2) |
| `src/config/modules.ts` | 2 | `ModuleId`, o módulo e o `MODULE_DETAILS` |
| `src/config/screens.ts` | 2 | `orcamentos` e `sinapi` |
| `src/lib/page-guards.ts` | 2 | as duas áreas |
| `src/app/[locale]/app/orcamentos/layout.tsx` e `page.tsx` | 2 | novos |
| `src/app/[locale]/app/sinapi/layout.tsx` e `page.tsx` | 2, 3 | novos; a lista entra na Task 3 |
| `src/components/app/app-nav.tsx` | 2 | o grupo "Orçamentos" com as duas telas |
| `src/components/modules/module-store.tsx`, `src/components/dashboard/modules-home.tsx`, `src/components/settings/subscription-manager.tsx` | 2 | o ícone `Calculator` (e a cor, onde há) |
| `src/messages/pt.json` e `en.json` | 2, 3 | 7 + 14 chaves |
| `CLAUDE.md` | 2, 3 | a contagem do i18n |
| `docs/guia/04-modulos-e-permissoes.md` | 2 | a prévia, as telas e o parágrafo do módulo |
| `src/lib/queries/sinapi.ts` | 3 | novo: `listSinapiTables` |
| `src/lib/sinapi/format.ts` | 3 | novo: `formatSinapiMonth` |
| `docs/superpowers/specs/2026-12-08-orcamentos-design.md` | commit do plano | §8: a divisão do 7b |

---

### Task 1: as tabelas do SINAPI no banco, no isolamento e nos guias

**Files:**
- Modify: `prisma/schema.prisma` (fim do arquivo)
- Create: `prisma/migrations/<carimbo>_orcamentos_sinapi/migration.sql` (gerado)
- Modify: `src/lib/tenant-models.ts` (fim de `TENANT_MODELS`, depois de `"WhatsappGroupAddItem",`)
- Modify: `scripts/check-isolation.ts` (caso 28 depois do 27, e a limpeza no `finally`)
- Modify: `docs/guia/03-multi-tenancy.md`, `README.md` §8

**Interfaces:**
- Produces: os modelos Prisma `SinapiImport`, `SinapiItem`, `SinapiRecipeLine`, `SinapiTable`, `SinapiPrice`,
  `BudgetSettings` e os enums `SinapiRegime` (`ONERADO`, `DESONERADO`), `SinapiImportStatus` (`UPLOADED`, `READING`,
  `READY`, `FAILED`) e `SinapiItemKind` (`INPUT`, `COMPOSITION`), com os campos do bloco abaixo.

- [ ] **Step 1: conferir que o banco do `.env` é o local, sem imprimir a senha**

```bash
node -e 'require("dotenv").config(); for (const k of ["DATABASE_URL","DIRECT_URL"]) { const u = new URL(process.env[k]); console.log(k, u.hostname + ":" + u.port); }'
```
Esperado: `DATABASE_URL localhost:5433` e `DIRECT_URL localhost:5433`. Qualquer outra coisa: parar.

- [ ] **Step 2: escrever o caso 28 do `check:isolation` (o teste que ainda não compila)**

Depois do caso 27, antes do `console.log("\n✅ Tenant isolation: all checks passed.")`:

```ts
    // 28) The SINAPI tables (Orçamentos 7b) are tenant-scoped: the same month, state and regime may exist in two
    // companies, and a price is filtered by its own organizationId, not only through its table.
    const sinapiMonth = new Date("2026-10-01T00:00:00Z");
    const sinapiImportA = await prisma.sinapiImport.create({
      data: { organizationId: orgA.id, month: sinapiMonth, ufs: ["SP"], regimes: ["ONERADO"], status: "READY" },
    });
    const sinapiImportB = await prisma.sinapiImport.create({
      data: { organizationId: orgB.id, month: sinapiMonth, ufs: ["SP"], regimes: ["ONERADO"], status: "READY" },
    });
    const sinapiTableA = await prisma.sinapiTable.create({
      data: {
        organizationId: orgA.id,
        month: sinapiMonth,
        uf: "SP",
        regime: "ONERADO",
        importId: sinapiImportA.id,
        ready: true,
      },
    });
    await prisma.sinapiTable.create({
      data: {
        organizationId: orgB.id,
        month: sinapiMonth,
        uf: "SP",
        regime: "ONERADO",
        importId: sinapiImportB.id,
        ready: true,
      },
    });
    await prisma.sinapiPrice.create({
      data: { organizationId: orgA.id, tableId: sinapiTableA.id, kind: "INPUT", code: "00001", value: "10.00" },
    });
    await prisma.sinapiItem.create({
      data: {
        organizationId: orgA.id,
        month: sinapiMonth,
        kind: "INPUT",
        code: "00001",
        description: "ISO",
        unit: "UN",
        importId: sinapiImportA.id,
      },
    });
    await prisma.sinapiRecipeLine.create({
      data: {
        organizationId: orgA.id,
        month: sinapiMonth,
        compositionCode: "90000",
        position: 1,
        kind: "INPUT",
        itemCode: "00001",
        coefficient: "1.2345678",
        importId: sinapiImportA.id,
      },
    });
    await prisma.budgetSettings.create({
      data: { organizationId: orgA.id, lastUfs: ["SP"], lastRegimes: ["ONERADO"] },
    });
    const sinapiTablesB = await prisma.sinapiTable.findMany({ where: { organizationId: orgB.id } });
    assert(
      sinapiTablesB.length === 1 && sinapiTablesB[0].importId === sinapiImportB.id,
      "SINAPI table list scoped to org B excludes org A's (same month, state and regime)",
    );
    const sinapiPricesWithB = await prisma.sinapiPrice.findMany({
      where: { organizationId: orgB.id, tableId: sinapiTableA.id },
    });
    assert(sinapiPricesWithB.length === 0, "org A's SINAPI prices read with org B filter return nothing");
    const [sinapiItemsB, sinapiRecipeB, sinapiImportsB, budgetSettingsB] = await Promise.all([
      prisma.sinapiItem.count({ where: { organizationId: orgB.id, month: sinapiMonth } }),
      prisma.sinapiRecipeLine.count({ where: { organizationId: orgB.id, month: sinapiMonth } }),
      prisma.sinapiImport.count({ where: { organizationId: orgB.id } }),
      prisma.budgetSettings.count({ where: { organizationId: orgB.id } }),
    ]);
    assert(
      sinapiItemsB === 0 && sinapiRecipeB === 0 && sinapiImportsB === 1 && budgetSettingsB === 0,
      "SINAPI catalog, recipes, imports and settings scoped to org B exclude org A's",
    );
    const wrongSinapiUpdate = await prisma.sinapiTable.updateMany({
      where: { id: sinapiTableA.id, organizationId: orgB.id },
      data: { ready: false },
    });
    assert(wrongSinapiUpdate.count === 0, "updating org A's SINAPI table with org B filter affects 0 rows");
```

No `finally`, logo depois de `await prisma.statusTransition.deleteMany(...)`:

```ts
    // SINAPI (case 28): the prices first (they would go with their table, onDelete: Cascade); the rest has no FK.
    await prisma.sinapiPrice.deleteMany({ where: { organizationId: { in: created.orgs } } });
    await prisma.sinapiTable.deleteMany({ where: { organizationId: { in: created.orgs } } });
    await prisma.sinapiRecipeLine.deleteMany({ where: { organizationId: { in: created.orgs } } });
    await prisma.sinapiItem.deleteMany({ where: { organizationId: { in: created.orgs } } });
    await prisma.sinapiImport.deleteMany({ where: { organizationId: { in: created.orgs } } });
    await prisma.budgetSettings.deleteMany({ where: { organizationId: { in: created.orgs } } });
```

- [ ] **Step 3: ver o teste falhar**

Run: `npm run typecheck`
Esperado: FAIL, com `Property 'sinapiImport' does not exist on type 'PrismaClient...'` (e os outros cinco modelos).

- [ ] **Step 4: acrescentar o bloco no fim de `prisma/schema.prisma`**

```prisma
// ---------------------------------------------------------------------------
// Orçamentos 7b (spec docs/superpowers/specs/2026-12-08-orcamentos-design.md §2 and §6): the SINAPI tables each
// company uploads. All rows carry organizationId and are read through tenantDb (guide 03). Ids between these models
// are plain ids without FK, except the price → table link (Cascade): the bulk rows are written in batches and
// cleaned by importId.
// ---------------------------------------------------------------------------

enum SinapiRegime {
  /// "Onerado (sem desoneração)": sheets ISD and CSD.
  ONERADO
  /// "Desonerado (com desoneração)": sheets ICD and CCD.
  DESONERADO
}

enum SinapiImportStatus {
  UPLOADED
  READING
  READY
  FAILED
}

enum SinapiItemKind {
  INPUT
  COMPOSITION
}

/// One upload of the monthly file, processed in slices (7b-2). The file is deleted at the end, success or error.
model SinapiImport {
  id             String             @id @default(cuid())
  organizationId String
  /// First day of the reference month, UTC midnight. Read from row 3 of the file by the first slice (null before).
  month          DateTime?          @db.Date
  /// The states and regimes chosen on the screen.
  ufs            String[] @default([])
  regimes        SinapiRegime[] @default([])
  status         SinapiImportStatus @default(UPLOADED)
  /// `private:` reference of the uploaded file; null once deleted.
  fileRef        String?
  /// Where the next slice resumes. Shape owned by src/lib/sinapi (7b-2).
  cursor         Json?
  /// Why it failed: { code, sheet?, row? }, shown translated.
  error          Json?
  /// An import with no slice for 2 h becomes FAILED (abandoned), checked when the screen opens or an import starts.
  lastSliceAt    DateTime           @default(now())
  createdById    String?
  createdAt      DateTime           @default(now())
  updatedAt      DateTime           @updatedAt

  @@index([organizationId, status])
  @@index([organizationId, month])
  @@map("sinapi_imports")
}

/// The month's catalog of a company: inputs and compositions. Written once per month, by the first import of it.
model SinapiItem {
  id             String         @id @default(cuid())
  organizationId String
  month          DateTime       @db.Date
  kind           SinapiItemKind
  code           String
  description    String
  unit           String
  /// "Classificação" (inputs) or "Grupo" (compositions).
  group          String?
  /// The import that wrote it (cleanup on error).
  importId       String

  @@unique([organizationId, month, kind, code])
  @@index([organizationId, importId])
  @@map("sinapi_items")
}

/// The month's recipes (the "Analítico" sheet): each composition's lines, in file order.
model SinapiRecipeLine {
  id              String         @id @default(cuid())
  organizationId  String
  month           DateTime       @db.Date
  compositionCode String
  /// Order of the line inside its composition, from 1.
  position        Int
  kind            SinapiItemKind
  itemCode        String
  coefficient     Decimal        @db.Decimal(18, 7)
  importId        String

  @@unique([organizationId, month, compositionCode, position])
  @@index([organizationId, importId])
  @@map("sinapi_recipe_lines")
}

/// "A table" on the screen: month + state + regime. Invisible to budgets until `ready`.
model SinapiTable {
  id               String       @id @default(cuid())
  organizationId   String
  month            DateTime     @db.Date
  uf               String
  regime           SinapiRegime
  importId         String
  /// False while its import is running; set together with the import's READY.
  ready            Boolean      @default(false)
  inputCount       Int          @default(0)
  compositionCount Int          @default(0)
  /// Compositions with published cost 0 ("sem custo").
  noCostCount      Int          @default(0)
  createdById      String?
  createdAt        DateTime     @default(now())

  prices SinapiPrice[]

  @@unique([organizationId, month, uf, regime])
  @@index([organizationId, importId])
  @@map("sinapi_tables")
}

/// A price of a table. Input: the price, null = no price in this state. Composition: the published cost, 0 = "sem custo".
model SinapiPrice {
  id             String         @id @default(cuid())
  organizationId String
  tableId        String
  kind           SinapiItemKind
  code           String
  value          Decimal?       @db.Decimal(14, 2)

  table SinapiTable @relation(fields: [tableId], references: [id], onDelete: Cascade)

  @@unique([tableId, kind, code])
  @@map("sinapi_prices")
}

/// The company's settings of the Orçamentos module. 7b: the last choice on the SINAPI upload screen; 7c adds the
/// default BDI and taxes.
model BudgetSettings {
  id             String         @id @default(cuid())
  organizationId String         @unique
  lastUfs        String[] @default([])
  lastRegimes    SinapiRegime[] @default([])
  updatedAt      DateTime       @updatedAt

  @@map("budget_settings")
}
```

- [ ] **Step 5: gerar a migration no Postgres local**

Run: `npm run db:migrate -- --name orcamentos_sinapi`
Esperado: `Your database is now in sync with your schema.` e a pasta `prisma/migrations/<carimbo>_orcamentos_sinapi/`.
O `migrate dev` também roda o `prisma generate`.
**Se o `migrate dev` acusar drift no banco local e pedir reset: PARAR e avisar o auditor.** Não resetar o banco
local nem rodar `migrate reset` (ajuste do auditor, 10/12).

- [ ] **Step 6: conferir que o SQL gerado é o deste plano**

Run: `diff -u --strip-trailing-cr $S/7b/migration.sql prisma/migrations/*_orcamentos_sinapi/migration.sql`
Esperado: sem diferença. O `$S/7b/migration.sql` é o SQL da seção "Migration em produção", gerado ao escrever o plano
por `prisma migrate diff --from-schema-datamodel <schema de hoje> --to-schema-datamodel <schema com o bloco> --script`,
sem banco. Se houver diferença, vale o gerado, e o plano e o PR são corrigidos antes do commit.

- [ ] **Step 7: ver a trava do schema pegar os modelos fora de `TENANT_MODELS`**

Run: `npm run check:isolation </dev/null`
Esperado: FAIL na trava do schema, listando `SinapiImport`, `SinapiItem`, `SinapiRecipeLine`, `SinapiTable`,
`SinapiPrice` e `BudgetSettings` como modelos com `organizationId` fora das duas listas.

- [ ] **Step 8: acrescentar os seis nomes em `TENANT_MODELS`**

Em `src/lib/tenant-models.ts`, depois de `"WhatsappGroupAddItem",`:

```ts
  // Orçamentos 7b: the SINAPI tables (spec 2026-12-08 §6).
  "SinapiImport",
  "SinapiItem",
  "SinapiRecipeLine",
  "SinapiTable",
  "SinapiPrice",
  "BudgetSettings",
```

- [ ] **Step 9: ver o `check:isolation` passar**

Run: `npm run check:isolation </dev/null`
Esperado: PASS, com as quatro linhas novas do caso 28 e `✅ Tenant isolation: all checks passed.`

- [ ] **Step 10: mutação M1 (tirar o preço do isolamento)**

Apagar a linha `"SinapiPrice",` e rodar `npm run check:isolation </dev/null`. Esperado: FAIL na trava do schema,
citando `SinapiPrice`. Devolver a linha e conferir com `git diff --stat` que só ficaram as mudanças da task.

- [ ] **Step 11: guia 03**

1. A contagem de `TENANT_MODELS` ("**96 hoje**") passa ao número real. Contar com:
   `node -e 'const s=require("fs").readFileSync("src/lib/tenant-models.ts","utf8").split("export const NOT_TENANT_SCOPED")[0];console.log((s.match(/^\s+"[A-Za-z]+",/gm)||[]).length)'`
   Esperado: 105 (eram 99 antes desta task; o "96" do guia já estava atrasado e é corrigido junto).
2. Depois do parágrafo que começa com "- O custo da obra" (o do `obra-cost.ts`), um parágrafo novo:

```markdown
- As Tabelas SINAPI do módulo Orçamentos (7b; [spec](../superpowers/specs/2026-12-08-orcamentos-design.md) §2 e §6):
  `SinapiImport`, `SinapiItem`, `SinapiRecipeLine`, `SinapiTable`, `SinapiPrice` e `BudgetSettings`, todas com
  `organizationId` e em `TENANT_MODELS`. Entre elas vai só o id, sem FK: as linhas em massa (o cadastro e a receita do
  mês) são gravadas em lotes e limpas pelo `importId`. A exceção é o preço → tabela (`Cascade`: apagar a tabela leva os
  preços dela). O preço tem o próprio `organizationId` e é sempre lido pelo `tenantDb`, nunca só pelo `tableId`. A
  tabela só aparece com `ready`, que liga junto com o READY da importação; a lista é `listSinapiTables`
  ([src/lib/queries/sinapi.ts](../../src/lib/queries/sinapi.ts)). As travas da importação e da exclusão (empresa +
  mês) e a da fatia (global, só para limitar a memória) chegam com o envio, no 7b-2. Prova: caso 28 do
  `check:isolation`.
```

- [ ] **Step 12: README §8**

Depois do bloco "**Antes do merge da branch `feature/obras-etapa-4` (módulo Obras, PR 6a ...)**" (o último de
migrations, antes de "### E-mail: caixa de entrada por IMAP"), um bloco novo com o passo a passo da seção "Migration
em produção" deste plano, trocando `<carimbo>` pelo nome real da pasta:

```markdown
**Antes do merge da branch `feature/orcamentos-7b` (módulo Orçamentos, PR 7b-1: as Tabelas SINAPI):**
- Passo 0, num editor vazio do SQL Editor (confere o projeto e que nada disto existe ainda):

      SELECT
        (SELECT string_agg(table_name, ', ' ORDER BY table_name) FROM information_schema.tables
          WHERE table_schema = 'public' AND table_name IN ('proposals', 'opportunities', 'obras')) AS devem_existir,
        (SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_name IN
          ('sinapi_imports', 'sinapi_items', 'sinapi_recipe_lines', 'sinapi_tables', 'sinapi_prices',
           'budget_settings')) AS tabelas_novas,
        (SELECT count(*) FROM pg_type WHERE typname IN ('SinapiRegime', 'SinapiImportStatus', 'SinapiItemKind'))
          AS enums_novos;

  Tem de dar `obras, opportunities, proposals | 0 | 0`. Outra coisa: parar.
- Aplicar `prisma/migrations/<carimbo>_orcamentos_sinapi/migration.sql` num editor vazio: `BEGIN;`, o arquivo
  inteiro e `COMMIT;` (guia 07). Ela só **cria**: os enums `SinapiRegime`, `SinapiImportStatus` e `SinapiItemKind`, as
  tabelas `sinapi_imports`, `sinapi_items`, `sinapi_recipe_lines`, `sinapi_tables`, `sinapi_prices` e
  `budget_settings`, 10 índices e a FK do preço para a tabela. Não mexe em tabela existente nem apaga nada.
- Conferir num editor separado (a mesma consulta do passo 0): `obras, opportunities, proposals | 6 | 3`. Depois, o
  label `migration-aplicada` no PR.
- **Não** use `migrate deploy`. O `migrate resolve` é opcional (só registro).
- **Sem ela, quebra:** a tela "Tabelas SINAPI" lê `sinapi_tables`, e daria erro nas empresas da prévia que instalarem
  o módulo. A migration vai antes do merge.
```

- [ ] **Step 13: validar e commitar**

Run: `bash $S/cinco.sh </dev/null && npm run check:obras </dev/null && npm run check:page-guards </dev/null && npm run check:painel </dev/null`
Esperado: tudo verde.

```bash
git add prisma/schema.prisma prisma/migrations src/lib/tenant-models.ts scripts/check-isolation.ts docs/guia/03-multi-tenancy.md README.md
git commit -F - <<'MSG'
[Orçamentos] - Cria as tabelas do SINAPI com o isolamento por empresa

O que muda:
- schema: os enums SinapiRegime, SinapiImportStatus e SinapiItemKind e os modelos SinapiImport, SinapiItem,
  SinapiRecipeLine, SinapiTable, SinapiPrice e BudgetSettings (spec 2026-12-08 §6);
- migration só aditiva: 6 tabelas, 10 índices e a FK do preço para a tabela;
- os seis modelos em TENANT_MODELS e o caso 28 do check:isolation;
- guia 03 (a contagem e o parágrafo do SINAPI) e README §8 (o passo a passo da migration).

Por quê: o 7b-2 grava nessas tabelas; com todas aqui, ele sai sem migration.

Prova: check:isolation verde com o caso 28; sem um dos nomes em TENANT_MODELS, a trava do schema fica vermelha (M1).

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
MSG
```

---

### Task 2: o módulo em prévia, as duas telas e as guardas

**Files:**
- Modify: `src/config/modules.ts`, `src/config/screens.ts`, `src/lib/page-guards.ts`
- Create: `src/app/[locale]/app/orcamentos/layout.tsx`, `src/app/[locale]/app/orcamentos/page.tsx`
- Create: `src/app/[locale]/app/sinapi/layout.tsx`, `src/app/[locale]/app/sinapi/page.tsx`
- Modify: `src/components/app/app-nav.tsx`, `src/components/modules/module-store.tsx`,
  `src/components/dashboard/modules-home.tsx`, `src/components/settings/subscription-manager.tsx`
- Modify: `src/messages/pt.json`, `src/messages/en.json`, `CLAUDE.md`, `docs/guia/04-modulos-e-permissoes.md`,
  `README.md` (abertura, §1 e §7)

**Interfaces:**
- Consumes: nada da Task 1.
- Produces: `ModuleId` com `"orcamentos"`; `Screen` com `"orcamentos"` e `"sinapi"`; `GuardedArea` com
  `"orcamentos"` e `"sinapi"`; as rotas `/app/orcamentos` e `/app/sinapi`.

- [ ] **Step 1: o teste que falha — a página sem área registrada**

Criar `src/app/[locale]/app/sinapi/layout.tsx` (o `page.tsx` vem no passo 4):

```tsx
import { requireOrgContext } from "@/lib/tenant";
import { guardArea } from "@/lib/page-guards";
import { resolveLocale } from "@/i18n/routing";

/** Guard for /app/sinapi ("Tabelas SINAPI"): the "sinapi" screen and the Orçamentos module. Every page repeats it
 *  (src/lib/page-guards.ts, guide 04). */
export default async function SinapiLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const locale = resolveLocale((await params).locale);
  const ctx = await requireOrgContext(locale);
  await guardArea(ctx, "sinapi", locale);
  return <div className="flex flex-col gap-6">{children}</div>;
}
```

Run: `npm run typecheck`
Esperado: FAIL, `Argument of type '"sinapi"' is not assignable to parameter of type 'GuardedArea'`.

- [ ] **Step 2: registrar módulo, telas e áreas**

`src/config/modules.ts`:
- no `ModuleId`, depois de `| "obras"`: `| "orcamentos"` (o `;` passa para a linha nova);
- em `MODULES`, logo depois do objeto de `obras`:

```ts
  {
    id: "orcamentos",
    name: "Orçamentos",
    tagline: "Orçamentos de obra com as composições e os preços da tabela SINAPI de cada estado, onerada ou desonerada.",
    icon: "Calculator",
    // The price is set when the preview ends (spec 2026-12-08 §1); 0 until then.
    priceMonthly: 0,
    category: "operacao",
    dependsOn: [],
    integratesWith: ["crm", "obras"],
    unlocks: [],
    screens: ["orcamentos", "sinapi"],
    preview: true,
  },
```

- em `MODULE_DETAILS`, logo depois de `obras: { ... },`:

```ts
  orcamentos: {
    overview:
      "Orçamentos de obra a partir da tabela SINAPI. Cada empresa sobe o arquivo mensal da Caixa e escolhe os estados e os regimes, onerado ou desonerado; o sistema guarda os preços dos insumos, o custo das composições e as receitas de cada mês.",
    niche: "Construtoras e escritórios de engenharia que orçam obras com a tabela SINAPI.",
    features: [
      {
        title: "Tabelas SINAPI",
        desc: "Por mês, estado e regime, com o número de insumos e de composições e quantas estão sem custo.",
      },
    ],
  },
```

`src/config/screens.ts`, em `GATEABLE_SCREENS`, depois de `"obras",`:

```ts
  "orcamentos",
  "sinapi",
```

`src/lib/page-guards.ts`, em `AREA_GUARDS`, na ordem alfabética:

```ts
  obras: { screen: "obras", module: "obras" },
  orcamentos: { screen: "orcamentos", module: "orcamentos" },
  proposals: { screen: "proposals", module: "crm" },
  prospecting: { screen: "prospecting", module: "marketing" },
  sinapi: { screen: "sinapi", module: "orcamentos" },
  supplies: { screen: "supplies", module: "supplies" },
```

- [ ] **Step 3: ver o layout compilar**

Run: `npm run typecheck && npm run check:page-guards </dev/null`
Esperado: os dois passam. O `check:page-guards` confere o layout novo (a guarda vem antes de qualquer leitura); as
páginas vêm no passo 4, e as mutações M2, M3 e M5 (Task 4) provam que ele pega página sem guarda, com outra guarda ou
com leitura antes dela.

- [ ] **Step 4: as páginas e o layout de Orçamentos**

`src/app/[locale]/app/sinapi/page.tsx` (a lista entra na Task 3):

```tsx
import { getTranslations } from "next-intl/server";
import { requireOrgContext } from "@/lib/tenant";
import { guardArea } from "@/lib/page-guards";
import { resolveLocale } from "@/i18n/routing";

export const dynamic = "force-dynamic";

/** "Tabelas SINAPI" (spec 2026-12-08 §2). The upload arrives in 7b-2. */
export default async function SinapiPage({ params }: { params: Promise<{ locale: string }> }) {
  const locale = resolveLocale((await params).locale);
  const ctx = await requireOrgContext(locale);
  // Repeated from the layout on purpose (it does not decide whether this page renders).
  await guardArea(ctx, "sinapi", locale);
  const t = await getTranslations("sinapi");

  return (
    <>
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{t("title")}</h1>
        <p className="text-sm text-muted-foreground">{t("subtitle")}</p>
      </div>
      <p className="rounded-xl border border-dashed border-border p-10 text-center text-muted-foreground">
        {t("empty")}
      </p>
    </>
  );
}
```

`src/app/[locale]/app/orcamentos/layout.tsx`:

```tsx
import { requireOrgContext } from "@/lib/tenant";
import { guardArea } from "@/lib/page-guards";
import { resolveLocale } from "@/i18n/routing";

/** Guard for /app/orcamentos: the "orcamentos" screen and the Orçamentos module. Every page repeats it
 *  (src/lib/page-guards.ts, guide 04). */
export default async function OrcamentosLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const locale = resolveLocale((await params).locale);
  const ctx = await requireOrgContext(locale);
  await guardArea(ctx, "orcamentos", locale);
  return <div className="flex flex-col gap-6">{children}</div>;
}
```

`src/app/[locale]/app/orcamentos/page.tsx`:

```tsx
import { getTranslations } from "next-intl/server";
import { requireOrgContext } from "@/lib/tenant";
import { guardArea } from "@/lib/page-guards";
import { canUseScreen } from "@/lib/access";
import { buttonVariants } from "@/components/ui/button";
import { Link } from "@/i18n/navigation";
import { resolveLocale } from "@/i18n/routing";

export const dynamic = "force-dynamic";

/** The budget list. 7b: the empty state only; the budgets arrive in 7c (spec 2026-12-08 §3). */
export default async function OrcamentosPage({ params }: { params: Promise<{ locale: string }> }) {
  const locale = resolveLocale((await params).locale);
  const ctx = await requireOrgContext(locale);
  // Repeated from the layout on purpose (it does not decide whether this page renders).
  await guardArea(ctx, "orcamentos", locale);
  const t = await getTranslations("orcamentos");

  return (
    <>
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{t("title")}</h1>
        <p className="text-sm text-muted-foreground">{t("subtitle")}</p>
      </div>
      <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed border-border p-10 text-center text-muted-foreground">
        <p>{t("empty")}</p>
        {canUseScreen(ctx, "sinapi") ? (
          <Link href="/app/sinapi" className={buttonVariants({ variant: "outline" })}>
            {t("goSinapi")}
          </Link>
        ) : null}
      </div>
    </>
  );
}
```

- [ ] **Step 5: navegação e ícones**

`src/components/app/app-nav.tsx`:
- no import do `lucide-react`, depois de `HardHat,`: `Calculator,` e `Sheet,`;
- no `NavKey`, depois de `| "obras"`: `| "orcamentos"` e `| "sinapi"`;
- no `GroupKey`: `"general" | "crm" | "comms" | "finance" | "hr" | "supplies" | "obras" | "orcamentos" | "system"`;
- em `GROUPS`, depois do grupo `obras`:

```tsx
  {
    key: "orcamentos",
    items: [
      { href: "/app/orcamentos", key: "orcamentos", icon: Calculator },
      { href: "/app/sinapi", key: "sinapi", icon: Sheet },
    ],
  },
```

`src/components/modules/module-store.tsx` e `src/components/settings/subscription-manager.tsx`: `Calculator` no
import do `lucide-react` e no `ICONS`, e no `THEME`, depois de `obras`:

```ts
  orcamentos: "from-lime-500 to-green-600",
```

`src/components/dashboard/modules-home.tsx`: `Calculator` no import e no `ICONS`.

- [ ] **Step 6: i18n (10 chaves por idioma)**

`src/messages/pt.json`:
- em `app.nav`: `"orcamentos": "Orçamentos"`, `"sinapi": "Tabelas SINAPI"`;
- em `app.nav.group`: `"orcamentos": "Orçamentos"`;
- namespace novo `orcamentos`, depois de `obras`:

```json
  "orcamentos": {
    "title": "Orçamentos",
    "subtitle": "Orçamentos de obra com as composições e os preços da tabela SINAPI.",
    "empty": "Nenhum orçamento ainda.",
    "goSinapi": "Ver as tabelas SINAPI"
  },
```

- namespace novo `sinapi`, só com `"title": "Tabelas SINAPI"`, `"subtitle": "Os preços e as composições do SINAPI,
  por mês, estado e regime."` e `"empty": "Nenhuma tabela SINAPI ainda."` (a Task 3 completa).

São 3 + 4 + 3 = 10 chaves por idioma.

`src/messages/en.json`, as mesmas chaves:
- `app.nav`: `"orcamentos": "Budgets"`, `"sinapi": "SINAPI tables"`; `app.nav.group.orcamentos`: `"Budgets"`;
- `orcamentos`: `"title": "Budgets"`, `"subtitle": "Construction budgets with the compositions and prices of the SINAPI
  table."`, `"empty": "No budgets yet."`, `"goSinapi": "See the SINAPI tables"`;
- `sinapi`: `"title": "SINAPI tables"`, `"subtitle": "SINAPI prices and compositions, by month, state and regime."`,
  `"empty": "No SINAPI tables yet."`.

`CLAUDE.md`: `(4397 hoje)` → `(4407 hoje)`.

- [ ] **Step 7: guia 04 e README**

Guia 04:
- "Hoje só Obras." → "Hoje, Obras e Orçamentos.";
- "`GATEABLE_SCREENS`, **18** hoje (`feed`, ... `obras`, `downloader`)" → **20**, com `orcamentos` e `sinapi` depois
  de `obras`;
- antes do parágrafo "**Gating cross-módulo**", um parágrafo novo:

```markdown
**Orçamentos** (telas `orcamentos` e `sinapi`, módulo em prévia;
[spec](../superpowers/specs/2026-12-08-orcamentos-design.md)). Funciona sozinho, sem CRM e sem Obras. Cada tela é uma
pasta própria em `/app` (`/app/orcamentos` e `/app/sinapi`), e o layout e **cada página** chamam
`guardArea(ctx, "<tela>", locale)`, as duas com o módulo `orcamentos`. "Tabelas SINAPI" lista, para quem tem a tela
`sinapi`, as tabelas prontas da empresa (`ready`), por mês, estado e regime; uma tabela cuja importação não terminou
não aparece. Subir e apagar tabela serão de OWNER/ADMIN (7b-2). A tela `orcamentos` mostra só o estado vazio até o 7c.
```

README:
- abertura (linha 3): "Obras (em prévia)," → "Obras e Orçamentos (em prévia),";
- §1, linha nova na tabela, depois de `obras`:
  `| \`orcamentos\` | Orçamentos | orcamentos, sinapi | Tabelas SINAPI por mês, estado e regime; o orçamento, a proposta e o previsto da obra chegam nos PRs seguintes. **Em prévia** (ver §7) |`
- §7, depois do item "**Obras (em prévia):**", um item novo:
  `- **Orçamentos (em prévia):** telas \`orcamentos\` e \`sinapi\`; spec \`docs/superpowers/specs/2026-12-08-orcamentos-design.md\` (entrega em 6 PRs, §8). No 7b-1, as tabelas do SINAPI no banco (\`sinapi_*\` e \`budget_settings\`, guia 03) e a lista "Tabelas SINAPI" (\`listSinapiTables\`, só as prontas). Em prévia como Obras: \`preview: true\` + \`PREVIEW_MODULES_ORG_IDS\`.`

- [ ] **Step 8: validar e commitar**

Run: `bash $S/cinco.sh </dev/null && npm run check:obras </dev/null && npm run check:page-guards </dev/null && npm run check:painel </dev/null`
Esperado: tudo verde; o `check:page-guards` conta 2 páginas a mais.

```bash
git add src/config src/lib/page-guards.ts "src/app/[locale]/app/orcamentos" "src/app/[locale]/app/sinapi" src/components/app/app-nav.tsx src/components/modules/module-store.tsx src/components/dashboard/modules-home.tsx src/components/settings/subscription-manager.tsx src/messages CLAUDE.md docs/guia/04-modulos-e-permissoes.md README.md
git commit -F - <<'MSG'
[Orçamentos] - Cria o módulo em prévia com as telas Orçamentos e Tabelas SINAPI

O que muda:
- modules.ts: o módulo orcamentos em prévia, com as telas orcamentos e sinapi e o MODULE_DETAILS;
- screens.ts e page-guards.ts: as duas telas e as duas áreas;
- /app/orcamentos e /app/sinapi com o estado vazio e o guardArea no layout e na página;
- o grupo Orçamentos na barra lateral e o ícone na Loja, no início e na assinatura;
- i18n: 10 chaves (4407); guia 04 e README (abertura, §1 e §7).

Por quê: spec 2026-12-08 §1.

Prova: typecheck, lint, build e check:page-guards verdes.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
MSG
```

---

### Task 3: a lista das Tabelas SINAPI

**Files:**
- Create: `src/lib/sinapi/format.ts`, `src/lib/queries/sinapi.ts`
- Modify: `src/app/[locale]/app/sinapi/page.tsx`, `src/messages/pt.json`, `src/messages/en.json`, `CLAUDE.md`

**Interfaces:**
- Consumes: `prisma.sinapiTable` (Task 1); `memberNames(organizationId, userIds)` de
  [src/lib/queries/obras.ts](../../../src/lib/queries/obras.ts) (`Promise<Map<string, string>>`).
- Produces:
  - `formatSinapiMonth(d: Date): string` ("10/2026");
  - `SINAPI_TABLE_LIST_MAX = 1000`;
  - `listSinapiTables(organizationId: string): Promise<SinapiTableRow[]>`, com
    `SinapiTableRow = { id: string; month: Date; uf: string; regime: SinapiRegime; inputCount: number;
    compositionCount: number; noCostCount: number; createdByName: string | null; createdAt: Date }`.

- [ ] **Step 1: o mês do SINAPI**

`src/lib/sinapi/format.ts`:

```ts
/** "10/2026" of a SINAPI month (`@db.Date`, day 1 at UTC midnight), read in UTC so it never shifts a month. */
export function formatSinapiMonth(d: Date): string {
  return `${String(d.getUTCMonth() + 1).padStart(2, "0")}/${d.getUTCFullYear()}`;
}
```

Conferir na hora, sem arquivo de teste (o `check:orcamentos` nasce no 7b-2, com a leitura):
`npx --no-install tsx -e 'import { formatSinapiMonth } from "./src/lib/sinapi/format"; console.log(formatSinapiMonth(new Date("2026-10-01T00:00:00Z")), formatSinapiMonth(new Date("2027-01-01T00:00:00Z")))'`
Esperado: `10/2026 01/2027`.

- [ ] **Step 2: a consulta**

`src/lib/queries/sinapi.ts`:

```ts
import "server-only";
import type { SinapiRegime } from "@prisma/client";
import { tenantDb } from "@/lib/tenant-db";
import { memberNames } from "@/lib/queries/obras";

/** The most tables the list shows. The worst case is 27 states × 2 regimes × 12 months = 648 a year, each one a
 *  manual upload; past this, the screen says only the newest are shown. */
export const SINAPI_TABLE_LIST_MAX = 1000;

export type SinapiTableRow = {
  id: string;
  month: Date;
  uf: string;
  regime: SinapiRegime;
  inputCount: number;
  compositionCount: number;
  noCostCount: number;
  createdByName: string | null;
  createdAt: Date;
};

/** The company's ready SINAPI tables, newest month first. A table whose import is still running (`ready` false) is
 *  never listed (spec 2026-12-08 §2, item 5). */
export async function listSinapiTables(organizationId: string): Promise<SinapiTableRow[]> {
  const rows = await tenantDb(organizationId).sinapiTable.findMany({
    where: { ready: true },
    orderBy: [{ month: "desc" }, { uf: "asc" }, { regime: "asc" }],
    take: SINAPI_TABLE_LIST_MAX,
    select: {
      id: true,
      month: true,
      uf: true,
      regime: true,
      inputCount: true,
      compositionCount: true,
      noCostCount: true,
      createdById: true,
      createdAt: true,
    },
  });
  const names = await memberNames(organizationId, rows.map((r) => r.createdById));
  return rows.map(({ createdById, ...r }) => ({
    ...r,
    createdByName: createdById ? (names.get(createdById) ?? null) : null,
  }));
}
```

- [ ] **Step 3: a página com a lista**

`src/app/[locale]/app/sinapi/page.tsx` inteiro:

```tsx
import { getTranslations } from "next-intl/server";
import { requireOrgContext } from "@/lib/tenant";
import { guardArea } from "@/lib/page-guards";
import { listSinapiTables, SINAPI_TABLE_LIST_MAX } from "@/lib/queries/sinapi";
import { formatSinapiMonth } from "@/lib/sinapi/format";
import { resolveLocale } from "@/i18n/routing";

export const dynamic = "force-dynamic";

const count = (n: number) => n.toLocaleString("pt-BR");
const day = (d: Date) => d.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });

/** "Tabelas SINAPI": the company's ready tables (spec 2026-12-08 §2, "O que se guarda"). The upload arrives in
 *  7b-2; the "used by N budgets" column, in 7c. */
export default async function SinapiPage({ params }: { params: Promise<{ locale: string }> }) {
  const locale = resolveLocale((await params).locale);
  const ctx = await requireOrgContext(locale);
  // Repeated from the layout on purpose (it does not decide whether this page renders).
  await guardArea(ctx, "sinapi", locale);
  const t = await getTranslations("sinapi");
  const tables = await listSinapiTables(ctx.organizationId);

  return (
    <>
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{t("title")}</h1>
        <p className="text-sm text-muted-foreground">{t("subtitle")}</p>
      </div>

      {tables.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border p-10 text-center text-muted-foreground">
          {t("empty")}
        </p>
      ) : (
        <>
          {/* Phone: one card per table. */}
          <ul className="flex flex-col gap-2 md:hidden">
            {tables.map((r) => (
              <li key={r.id} className="rounded-xl border border-border bg-card p-4">
                <p className="font-medium">
                  {r.uf} · <span className="tabular-nums">{formatSinapiMonth(r.month)}</span> · {t(`regime.${r.regime}`)}
                </p>
                <p className="text-xs tabular-nums text-muted-foreground">
                  {t("col.inputs")}: {count(r.inputCount)} · {t("col.compositions")}: {count(r.compositionCount)} ·{" "}
                  {t("col.noCost")}: {count(r.noCostCount)}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {r.createdByName ?? "—"} · {day(r.createdAt)}
                </p>
              </li>
            ))}
          </ul>

          <div className="overflow-x-auto rounded-xl border border-border bg-card max-md:hidden">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-border text-muted-foreground">
                <tr>
                  <th className="px-5 py-3 font-medium">{t("col.uf")}</th>
                  <th className="px-5 py-3 font-medium">{t("col.month")}</th>
                  <th className="px-5 py-3 font-medium">{t("col.regime")}</th>
                  <th className="px-5 py-3 text-right font-medium">{t("col.inputs")}</th>
                  <th className="px-5 py-3 text-right font-medium">{t("col.compositions")}</th>
                  <th className="px-5 py-3 text-right font-medium">{t("col.noCost")}</th>
                  <th className="px-5 py-3 font-medium">{t("col.createdBy")}</th>
                  <th className="px-5 py-3 font-medium">{t("col.createdAt")}</th>
                </tr>
              </thead>
              <tbody>
                {tables.map((r) => (
                  <tr key={r.id} className="border-b border-border last:border-0">
                    <td className="px-5 py-3 font-medium">{r.uf}</td>
                    <td className="px-5 py-3 tabular-nums">{formatSinapiMonth(r.month)}</td>
                    <td className="px-5 py-3">{t(`regime.${r.regime}`)}</td>
                    <td className="px-5 py-3 text-right tabular-nums">{count(r.inputCount)}</td>
                    <td className="px-5 py-3 text-right tabular-nums">{count(r.compositionCount)}</td>
                    <td className="px-5 py-3 text-right tabular-nums">{count(r.noCostCount)}</td>
                    <td className="px-5 py-3">{r.createdByName ?? "—"}</td>
                    <td className="px-5 py-3 tabular-nums">{day(r.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {tables.length === SINAPI_TABLE_LIST_MAX ? (
            <p className="text-xs text-muted-foreground">{t("truncated", { n: count(SINAPI_TABLE_LIST_MAX) })}</p>
          ) : null}
        </>
      )}
    </>
  );
}
```

- [ ] **Step 4: i18n (11 chaves por idioma) e a contagem**

Em `sinapi`, nos dois idiomas:

| chave | pt | en |
|---|---|---|
| `col.uf` | Estado | State |
| `col.month` | Mês | Month |
| `col.regime` | Regime | Regime |
| `col.inputs` | Insumos | Inputs |
| `col.compositions` | Composições | Compositions |
| `col.noCost` | Sem custo | No cost |
| `col.createdBy` | Enviada por | Uploaded by |
| `col.createdAt` | Em | On |
| `regime.ONERADO` | Onerado (sem desoneração) | Standard (no payroll relief) |
| `regime.DESONERADO` | Desonerado (com desoneração) | With payroll relief |
| `truncated` | Mostrando as {n} tabelas mais recentes. | Showing the {n} most recent tables. |

`CLAUDE.md`: `(4407 hoje)` → `(4418 hoje)`.

- [ ] **Step 5: validar e commitar**

Run: `bash $S/cinco.sh </dev/null && npm run check:obras </dev/null && npm run check:page-guards </dev/null && npm run check:painel </dev/null`
Esperado: tudo verde.

```bash
git add src/lib/sinapi src/lib/queries/sinapi.ts "src/app/[locale]/app/sinapi/page.tsx" src/messages CLAUDE.md
git commit -F - <<'MSG'
[Orçamentos] - Lista as tabelas SINAPI prontas da empresa

O que muda:
- listSinapiTables (src/lib/queries/sinapi.ts): as tabelas prontas da empresa pelo tenantDb, do mês mais novo, com o
  nome de quem enviou;
- formatSinapiMonth (src/lib/sinapi/format.ts);
- a tela Tabelas SINAPI com a lista: cartões no celular, tabela no resto;
- i18n: 11 chaves (4418).

Por quê: spec 2026-12-08 §2, "O que se guarda". A tabela de uma importação em andamento não aparece (§2, item 5).

Prova: as validações verdes; a ponta a ponta vem na Task 4.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
MSG
```

---

### Task 4: prova ponta a ponta, mutações e PR em rascunho

Antes desta task: avisar o auditor e pedir ao Eduardo, pela caixa, o OK para (1) a semente no Postgres local, (2) o
Chrome de automação só lendo, (3) o push e o PR em rascunho.

**Files (só no scratchpad, nada no repositório):**
- `$S/7b/seed-7b1.js` (modos `info`, `up`, `down`)
- `$S/7b/7b1_tela.py` (fases `antes`, `depois`, `en`, `acessos`, `m4`)
- `$S/7b/7b1-mutacoes.js` (`apply|undo m2|m3|m5`)

- [ ] **Step 1: a semente (só no local)**

O `seed-7b1.js` copia a guarda do `seed-7a.js`: recusa `DATABASE_URL` fora de `localhost:5433` e nunca imprime a
URL. Roda da raiz com `NODE_PATH="$PWD/node_modules"`. Na "MétodoAI Demo", com prefixo `TESTE-7B1`:
- `up` instala o módulo `orcamentos` se faltar (ACTIVE), guarda em `7b1-state.json` o que instalou e cria:
  - a importação A, `READY`, mês 01/10/2026, `ufs: ["SP"]`, `regimes: ["ONERADO", "DESONERADO"]`, criada pelo dono
    local;
  - as tabelas prontas SP/10/2026/ONERADO (5038 insumos, 10710 composições, 2194 sem custo) e
    SP/10/2026/DESONERADO (os mesmos números);
  - a importação B, `READING`, mês 01/11/2026, com a tabela RJ/11/2026/ONERADO `ready: false`;
  - uma empresa temporária "TESTE-7B1 Outra" com uma tabela pronta MG/10/2026/ONERADO.
- `down` apaga, nesta ordem, preços, tabelas, importações e a empresa temporária, e tira só o módulo que o `up`
  instalou. Depois, o `info` tem de mostrar 0 linhas de teste.

- [ ] **Step 2: a tela (Chrome de automação, só leitura; o servidor local na 3000)**

Com `BU_CDP_URL=http://127.0.0.1:9333` e `BH_TELEMETRY=0`, a aba na frente:
- `antes` (sem o `up`): `/pt/app/sinapi` e `/pt/app/orcamentos` levam à Loja; a barra lateral não tem o grupo
  "Orçamentos".
- `depois` (com o `up`), em pt:
  - a barra lateral tem o grupo "Orçamentos" com "Orçamentos" e "Tabelas SINAPI";
  - `/pt/app/orcamentos` mostra "Nenhum orçamento ainda." e o link "Ver as tabelas SINAPI", que abre `/pt/app/sinapi`;
  - `/pt/app/sinapi` tem exatamente 2 linhas, nesta ordem: `SP | 10/2026 | Onerado (sem desoneração)` e
    `SP | 10/2026 | Desonerado (com desoneração)` (o Postgres ordena enum pela ordem da declaração), com `5.038`,
    `10.710`, `2.194`, o nome do dono e a data de hoje;
  - nenhuma linha de RJ (importação em andamento) nem de MG (outra empresa).
- `en`: as mesmas duas linhas com "Standard (no payroll relief)" e "With payroll relief", e os títulos em inglês.
- `acessos`: em Configurações → Acessos, a lista de telas tem "Orçamentos" e "Tabelas SINAPI" (só leitura, sem
  salvar).
- Prints `7b1-*.png` no scratchpad, nunca com segredo.

- [ ] **Step 3: mutações (cada uma tem de cair no caso que deveria pegá-la)**

| # | Mutação | Quem pega |
|---|---|---|
| M1 | tirar `"SinapiPrice"` de `TENANT_MODELS` | `check:isolation` (trava do schema), já feita na Task 1 |
| M2 | tirar o `guardArea` de `sinapi/page.tsx` | `check:page-guards`: "no screen check" |
| M3 | `guardArea(ctx, "orcamentos", locale)` em `sinapi/page.tsx` | `check:page-guards`: "must call guardArea(ctx, \"sinapi\", locale), like its layout" |
| M4 | `where: {}` no lugar de `where: { ready: true }` em `listSinapiTables` | a fase `m4` da tela: aparece a linha de RJ |
| M5 | `listSinapiTables(...)` antes do `guardArea` em `sinapi/page.tsx` | `check:page-guards`: a ordem |

O `7b1-mutacoes.js` aplica e desfaz cada uma, tolerante a CRLF, e no fim `git status --short` tem de mostrar só
`?? AGENTS.md`.

- [ ] **Step 4: limpar, abrir o PR em rascunho e mandar ao auditor**

1. `node $S/7b/seed-7b1.js down` e `info` com 0; o servidor da 3000 parado (netstat + taskkill, conferindo que é o
   `start-server.js` desta pasta).
2. Se o #362 já tiver merge, `git merge origin/main` e as validações de novo.
3. `git push -u origin feature/orcamentos-7b` e `gh pr create --draft --base main`, com o corpo em
   `$S/7b/pr-body-7b1.md`: o que entra, o que fica para o 7b-2, a prova, as mutações e o bloco "Migration em
   produção" (sem id de empresa, telefone ou segredo).
4. A pasta volta para a `main`.
5. O auditor revisa. `gh pr ready` só com o APROVADO dele e o validate verde. O merge e a migration são do Eduardo.

---

## Migration em produção (o Eduardo, antes do merge)

Pelo SQL Editor do Supabase, no projeto de **produção** (guia 07). Pode ser aplicada a qualquer momento antes do
merge: só cria, e o código que está no ar não lê nada disto.

**Passo 0 — num editor vazio, conferir o projeto e que nada disto existe ainda:**

```sql
SELECT
  (SELECT string_agg(table_name, ', ' ORDER BY table_name) FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name IN ('proposals', 'opportunities', 'obras')) AS devem_existir,
  (SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_name IN
    ('sinapi_imports', 'sinapi_items', 'sinapi_recipe_lines', 'sinapi_tables', 'sinapi_prices',
     'budget_settings')) AS tabelas_novas,
  (SELECT count(*) FROM pg_type WHERE typname IN ('SinapiRegime', 'SinapiImportStatus', 'SinapiItemKind'))
    AS enums_novos;
```

Tem de dar `obras, opportunities, proposals | 0 | 0`. Outra coisa: parar e avisar.

**Passo 1 — num editor vazio:** `BEGIN;`, o SQL abaixo (o `migration.sql` da pasta `<carimbo>_orcamentos_sinapi`,
copiado do GitHub) e `COMMIT;`. Run. Sem `ALTER TYPE ... ADD VALUE`, então tudo vai dentro do `BEGIN`/`COMMIT`.

```sql
-- CreateEnum
CREATE TYPE "SinapiRegime" AS ENUM ('ONERADO', 'DESONERADO');

-- CreateEnum
CREATE TYPE "SinapiImportStatus" AS ENUM ('UPLOADED', 'READING', 'READY', 'FAILED');

-- CreateEnum
CREATE TYPE "SinapiItemKind" AS ENUM ('INPUT', 'COMPOSITION');

-- CreateTable
CREATE TABLE "sinapi_imports" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "month" DATE,
    "ufs" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "regimes" "SinapiRegime"[] DEFAULT ARRAY[]::"SinapiRegime"[],
    "status" "SinapiImportStatus" NOT NULL DEFAULT 'UPLOADED',
    "fileRef" TEXT,
    "cursor" JSONB,
    "error" JSONB,
    "lastSliceAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "sinapi_imports_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sinapi_items" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "month" DATE NOT NULL,
    "kind" "SinapiItemKind" NOT NULL,
    "code" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "unit" TEXT NOT NULL,
    "group" TEXT,
    "importId" TEXT NOT NULL,

    CONSTRAINT "sinapi_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sinapi_recipe_lines" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "month" DATE NOT NULL,
    "compositionCode" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "kind" "SinapiItemKind" NOT NULL,
    "itemCode" TEXT NOT NULL,
    "coefficient" DECIMAL(18,7) NOT NULL,
    "importId" TEXT NOT NULL,

    CONSTRAINT "sinapi_recipe_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sinapi_tables" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "month" DATE NOT NULL,
    "uf" TEXT NOT NULL,
    "regime" "SinapiRegime" NOT NULL,
    "importId" TEXT NOT NULL,
    "ready" BOOLEAN NOT NULL DEFAULT false,
    "inputCount" INTEGER NOT NULL DEFAULT 0,
    "compositionCount" INTEGER NOT NULL DEFAULT 0,
    "noCostCount" INTEGER NOT NULL DEFAULT 0,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sinapi_tables_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sinapi_prices" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "tableId" TEXT NOT NULL,
    "kind" "SinapiItemKind" NOT NULL,
    "code" TEXT NOT NULL,
    "value" DECIMAL(14,2),

    CONSTRAINT "sinapi_prices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "budget_settings" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "lastUfs" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "lastRegimes" "SinapiRegime"[] DEFAULT ARRAY[]::"SinapiRegime"[],
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "budget_settings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "sinapi_imports_organizationId_status_idx" ON "sinapi_imports"("organizationId", "status");

-- CreateIndex
CREATE INDEX "sinapi_imports_organizationId_month_idx" ON "sinapi_imports"("organizationId", "month");

-- CreateIndex
CREATE INDEX "sinapi_items_organizationId_importId_idx" ON "sinapi_items"("organizationId", "importId");

-- CreateIndex
CREATE UNIQUE INDEX "sinapi_items_organizationId_month_kind_code_key" ON "sinapi_items"("organizationId", "month", "kind", "code");

-- CreateIndex
CREATE INDEX "sinapi_recipe_lines_organizationId_importId_idx" ON "sinapi_recipe_lines"("organizationId", "importId");

-- CreateIndex
CREATE UNIQUE INDEX "sinapi_recipe_lines_organizationId_month_compositionCode_po_key" ON "sinapi_recipe_lines"("organizationId", "month", "compositionCode", "position");

-- CreateIndex
CREATE INDEX "sinapi_tables_organizationId_importId_idx" ON "sinapi_tables"("organizationId", "importId");

-- CreateIndex
CREATE UNIQUE INDEX "sinapi_tables_organizationId_month_uf_regime_key" ON "sinapi_tables"("organizationId", "month", "uf", "regime");

-- CreateIndex
CREATE UNIQUE INDEX "sinapi_prices_tableId_kind_code_key" ON "sinapi_prices"("tableId", "kind", "code");

-- CreateIndex
CREATE UNIQUE INDEX "budget_settings_organizationId_key" ON "budget_settings"("organizationId");

-- AddForeignKey
ALTER TABLE "sinapi_prices" ADD CONSTRAINT "sinapi_prices_tableId_fkey" FOREIGN KEY ("tableId") REFERENCES "sinapi_tables"("id") ON DELETE CASCADE ON UPDATE CASCADE;
```

**Passo 2 — num editor separado:** a mesma consulta do passo 0. Tem de dar `obras, opportunities, proposals | 6 | 3`.
Depois, o label `migration-aplicada` no PR.

**Passo 3 (opcional):** o `migrate resolve --applied <carimbo>_orcamentos_sinapi` pelo bloco do guia 07, que só
registra. **Nunca** `migrate deploy`.

## Autorrevisão

- **Cobertura da spec:** §1 (módulo em prévia, duas telas, `guardArea`) → Task 2; §2 "O que se guarda" (a lista, com
  estado, mês, regime, contagens, quem e quando) → Task 3, menos "quantos orçamentos a usam" (D8, 7c); §2 "Regras"
  (única por empresa + mês + UF + regime) → índice único da Task 1; §2 itens 1 a 9 (envio, fatias, validação, travas,
  abandonada) → 7b-2; §6 (modelos do SINAPI, `TENANT_MODELS`, `check:isolation`, migration antes do merge) → Task 1;
  §7 (`check:orcamentos`) → 7b-2; §8 (documentação no mesmo PR) → guias 03 e 04, README §1, §7 e §8, `modules.ts` e
  `CLAUDE.md`.
- **Contagem do i18n:** 10 chaves na Task 2 (4407) e 11 na Task 3 (4418); 21 no PR, iguais nos dois idiomas.
- **Nomes conferidos entre as tasks:** `listSinapiTables`, `SINAPI_TABLE_LIST_MAX`, `SinapiTableRow`,
  `formatSinapiMonth`, `memberNames`, as áreas `orcamentos` e `sinapi`.
