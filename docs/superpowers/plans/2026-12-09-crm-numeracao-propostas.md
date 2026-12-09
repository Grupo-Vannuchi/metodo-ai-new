# CRM — numeração das propostas — plano

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.
> Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** o código da proposta ("PROP-0007/26") passa a sair do ano de Brasília, sem repetir quando duas propostas
nascem ao mesmo tempo, e com um índice único no banco como segunda rede.

**Architecture:** o miolo do `takeOpportunityNumbers` (#345) vira um helper comum, `takeYearlyNumber`: a trava da
sequência, o ano de Brasília e o maior do ano + 1. As oportunidades e as propostas passam a usá-lo, cada uma com a sua
chave de trava. Os dois caminhos que criam proposta chamam `takeProposalNumber`. O Orçamentos (7a, "Gerar proposta")
vai chamar o mesmo helper dentro da transação dele.

**Tech Stack:** Next.js 16, Prisma 6 (PrismaPg), Postgres (`pg_advisory_xact_lock`, índice único).

## Pedido e decisão

- A spec do Orçamentos (§9) deixou o defeito anotado para a fila. Em 09/12/2026, o Eduardo liberou ("Pode
  corrigir"), e o auditor decidiu:
  - extrair o miolo para um helper comum (opção a);
  - índice único, condicionado à contagem de produção;
  - um script novo, `check:proposal-code:db`.
- Os códigos que já existem não mudam. A proposta nova segue do maior número do ano.

## Global Constraints

- **O formato não muda:** "PROP-NNNN/AA".
- **O ano é o de Brasília** (`brasiliaYear`), nunca o `getFullYear()` do servidor em UTC: de 21h de 31/12 em diante,
  o UTC já está no ano seguinte.
- **A trava vem antes da leitura do maior**, na transação de quem cria. A chave é `prop_code:<org>`: a proposta não
  muda de empresa, e a sequência é uma por empresa e ano.
- **Índice único** `@@unique([organizationId, seqYear, seqNumber])` no lugar do `@@index` de hoje. As linhas com
  `seqYear` NULL (propostas antigas, ou de outra origem, como as 4 "PROP-2026-00x" do banco local) não colidem: no
  Postgres, NULL nunca é igual a NULL num índice único.
- **A migration vai para a produção antes do merge**, pelo Eduardo, só com `numeros_repetidos = 0` na contagem (o
  SELECT do fim deste plano). Ela entra pelo SQL Editor com `BEGIN`/`COMMIT` e depois `migrate resolve --applied`.
- **O `takeOpportunityNumbers` não muda de assinatura nem de comportamento:** a mesma chave de trava, o mesmo
  `{ seqYear, first }`, e o lote continua `first + i` em quem chama.
- **Antes de cada commit:** `bash $S/cinco.sh && npm run check:obras && npm run check:page-guards`, mais os checks da
  numeração (`check:opp-code`, `check:opp-code:db`, `check:proposal-code:db`).

## Como é hoje

- Dois caminhos geram o código, em [actions/proposals.ts](../../../src/app/actions/proposals.ts):
  - `createProposal` (~linha 97), a "Nova proposta";
  - `createProposalFromTemplate` (~linha 173), a partir de um modelo.
- Os dois fazem a mesma conta, cada um com a sua cópia: `year = new Date().getFullYear()` e, dentro de
  `prisma.$transaction`, o maior `seqNumber` de (empresa, ano) + 1, sem trava.
- O índice `proposals_organizationId_seqYear_seqNumber_idx` é comum (migration `20260703090000_proposals`). O `code`
  também não é único.
- Nada mais cria proposta: o Copiloto, o MCP, as automações e o robô do WhatsApp não criam (git grep de
  `.proposal.create` em `src`).
- Os defeitos:
  - sem trava, a transação READ COMMITTED deixa duas criações lerem o mesmo maior e gravarem o mesmo número;
  - o ano em UTC.

---

### Task 1: o helper comum e o das propostas

**Files:**
- Create: `src/lib/crm/yearly-number.ts`.
- Modify: `src/lib/crm/opportunity-code.ts`: o `takeOpportunityNumbers` passa a usar o helper comum.
- Create: `src/lib/crm/proposal-code.ts`.
- Modify: `src/app/actions/proposals.ts`: os dois caminhos usam o `takeProposalNumber`.

- [ ] **Step 1: `takeYearlyNumber`**, com a trava, o ano e o maior + 1 tirados do `takeOpportunityNumbers` como estão:

```ts
import { brasiliaYear } from "@/lib/obras/dates";

/** What the helper needs from a transaction: the raw query, for the lock. Structural: any Prisma transaction fits. */
export type YearlyNumberTx = {
  $queryRaw: (query: TemplateStringsArray, ...values: unknown[]) => PromiseLike<unknown>;
};

/**
 * The next number of a yearly sequence (the opportunity code "0007/26", the proposal code "PROP-0007/26"): the highest
 * of the sequence in the Brasília year + 1, never a count. Runs inside the caller's transaction and first takes the
 * sequence's lock, so two creations at once read the highest one after the other and never take the same number. A
 * batch numbers first, first + 1, … in the same transaction, still holding the lock. The year is Brasília's: the server
 * runs in UTC, and from 21:00 on 31/12 it was already the next year. `now` exists for the checks; the app never passes
 * it.
 */
export async function takeYearlyNumber(
  tx: YearlyNumberTx,
  lockKey: string,
  lastInYear: (seqYear: number) => PromiseLike<number | null>,
  now: Date = new Date(),
): Promise<{ seqYear: number; first: number }> {
  await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtext(${lockKey}))`;
  const seqYear = brasiliaYear(now);
  return { seqYear, first: ((await lastInYear(seqYear)) ?? 0) + 1 };
}
```

- [ ] **Step 2: o `takeOpportunityNumbers` vira um embrulho**, com a mesma assinatura, a mesma chave
  (`opp_code:<org>:<funil>`) e o mesmo `findFirst`. O comentário longo dele fica (o funil, o "sem índice único de
  propósito", o lote); só sai o trecho da trava e do ano, que passa para o helper comum.

```ts
export async function takeOpportunityNumbers(tx: OpportunityCodeTx, organizationId: string, pipelineId: string, now: Date = new Date()) {
  return takeYearlyNumber(
    tx,
    `opp_code:${organizationId}:${pipelineId}`,
    async (seqYear) =>
      (await tx.opportunity.findFirst({ where: { organizationId, pipelineId, seqYear }, orderBy: { seqNumber: "desc" }, select: { seqNumber: true } }))
        ?.seqNumber ?? null,
    now,
  );
}
```

- [ ] **Step 3: `proposal-code.ts`**:
  - `proposalCode(seqNumber, seqYear)` puro: `PROP-${pad4}/${aa}`;
  - `takeProposalNumber(tx, organizationId, now = new Date())`, que devolve `{ seqYear, seqNumber, code }`, com a chave
    `prop_code:<org>` e o `findFirst` do maior de (empresa, ano). O tipo `ProposalCodeTx` é estrutural, como o
    `OpportunityCodeTx`: `YearlyNumberTx` + `proposal.findFirst`.
  - O comentário diz para que serve o índice único: é a segunda rede, porque a proposta não muda de empresa. E avisa o
    Orçamentos: "Gerar proposta" chama este helper dentro da transação dele.
- [ ] **Step 4: os dois caminhos de `actions/proposals.ts`**. Saem o `year`/`yy` e o `findFirst`, e dentro da transação
  fica:

```ts
const { seqYear, seqNumber, code } = await takeProposalNumber(tx, org);
return tx.proposal.create({ data: { organizationId: org, code, seqYear, seqNumber, /* … o resto igual */ } });
```

  O `now` do `createProposalFromTemplate` (validade do modelo) continua igual: ele só serve para o `validUntil`.

### Task 2: o índice único

**Files:**
- Modify: `prisma/schema.prisma`: em `Proposal`, o `@@index([organizationId, seqYear, seqNumber])` vira
  `@@unique([organizationId, seqYear, seqNumber])`.
- Create: `prisma/migrations/2026120914xxxx_proposals_code_unique/migration.sql`, gerada por
  `prisma migrate dev --create-only` no banco LOCAL (o `.env` local tem `DATABASE_URL` e `DIRECT_URL` no localhost;
  confere antes de rodar).

```sql
-- DropIndex
DROP INDEX "proposals_organizationId_seqYear_seqNumber_idx";

-- CreateIndex
CREATE UNIQUE INDEX "proposals_organizationId_seqYear_seqNumber_key" ON "proposals"("organizationId", "seqYear", "seqNumber");
```

- [ ] **Step 1:** gerar e aplicar no local; conferir o índice com o `SELECT` de conferência (abaixo).
- [ ] **Step 2:** `npm run check:isolation` e o build: o `@@unique` não muda o `tenantDb`, porque ninguém usa
  `findUnique` em proposta.

**A janela entre a migration e o merge:** com o índice já em produção e o código antigo ainda no ar, duas criações ao
mesmo tempo podem bater no índice. A segunda recebe "Não foi possível salvar" (o `catch` devolve `unknown`), e a
pessoa tenta de novo. É raro e dura só até o deploy.

### Task 3: os testes

**Files:**
- Create: `scripts/check-proposal-code-db.ts`, que vira `npm run check:proposal-code:db`, com `TZ=UTC`,
  `assertLocalDatabase` e as empresas `PROP-CODE-A/B-<carimbo>`, sempre apagadas.
- Modify: `package.json`.

- [ ] **Step 1: os casos.** A criação usa o mesmo par das actions: uma transação com `takeProposalNumber` e depois
  `tx.proposal.create`.
  - **o formato:** `proposalCode(7, 2026)` dá "PROP-0007/26", e `proposalCode(12345, 2027)` dá "PROP-12345/27";
  - **segue do maior, não da contagem:** com as propostas 0007/26 e 0012/26, a próxima é 0013/26;
  - **o ano anterior não conta:** a 0050/25 não muda a próxima de 2026;
  - **o formato antigo não atrapalha:** duas propostas com `seqYear` NULL ("PROP-2026-001") convivem no índice único e
    não entram na conta;
  - **outra empresa não conta:** a empresa B começa em 0001;
  - **o ano de Brasília na virada:** com `now` em 2027-01-01T02:30Z (23:30 de 31/12 em Brasília), sai 2026; com
    03:00Z, sai 0001/27;
  - **10 ao mesmo tempo:** 10 criações em paralelo na mesma empresa saem com 10 números seguidos, sem repetir;
  - **o índice único recusa** uma proposta repetida feita à mão (P2002);
  - **a guarda:** `actions/proposals.ts` chama `takeProposalNumber(` duas vezes, sem `getFullYear(` nem um
    `` `PROP- `` montado ali.
- [ ] **Step 2: mutações** (cada uma tem de quebrar um caso):
  - o `takeYearlyNumber` sem a trava: cai o "10 ao mesmo tempo" aqui e no `check:opp-code:db`;
  - o `takeYearlyNumber` com `new Date().getFullYear()`: cai a virada aqui e no `check:opp-code:db`;
  - o `findFirst` da proposta sem o `seqYear`: cai o "ano anterior";
  - o `findFirst` da proposta sem o `organizationId`: cai o "outra empresa";
  - um dos caminhos de `actions/proposals.ts` de volta à conta antiga: cai a guarda;
  - o índice único trocado por um comum no banco local (por SQL, com restauração): cai o "recusa";
  - as do #345 que passam pelo miolo, de novo no `check:opp-code:db`: o lote sem `first + i`
    (`contacts-to-funnel.ts`), o `where` sem o `pipelineId` e sem o `seqYear`.
- [ ] **Step 3:** `npm run check:opp-code && npm run check:opp-code:db && npm run check:proposal-code:db`.

### Task 4: docs, commit e PR

- [ ] **Guia 03:** o item da numeração ganha o helper comum (`takeYearlyNumber`, `src/lib/crm/yearly-number.ts`) e um
  item novo para a proposta: a trava `prop_code:<org>`, o ano de Brasília e o índice único.
- [ ] **Guia 06:** o parágrafo do `check:proposal-code:db` (casos, mutações e limpeza), e a frase do
  `check:opp-code:db` dizendo que ele também protege o miolo comum.
- [ ] **README §7:** uma frase nas Propostas (o código, o ano de Brasília, a trava e o índice único).
- [ ] **O commit e o PR**, em rascunho, com o rótulo de migration e o caminho do SQL Editor:
  1. a contagem (o SELECT abaixo), só com `numeros_repetidos = 0`;
  2. o `migration.sql` do GitHub entre `BEGIN;` e `COMMIT;`;
  3. a conferência:
     ```sql
     SELECT indexname, indexdef FROM pg_indexes
     WHERE tablename = 'proposals' AND indexname LIKE 'proposals_organizationId_seqYear_seqNumber%';
     ```
     Tem de sair só o `…_key`, com `UNIQUE`.
  4. `migrate resolve --applied 2026120914xxxx_proposals_code_unique`;
  5. o selo `migration-aplicada`, o validate verde, o ready e o merge do Eduardo.

## A contagem de produção (antes de tudo)

Só leitura, só contagens, no SQL Editor:

```sql
SELECT count(*) AS total,
  count(*) FILTER (WHERE "seqYear" IS NULL) AS sem_ano,
  (SELECT count(*) FROM (SELECT 1 FROM proposals WHERE "seqYear" IS NOT NULL GROUP BY "organizationId","seqYear","seqNumber" HAVING count(*) > 1) d) AS numeros_repetidos,
  (SELECT count(*) FROM (SELECT 1 FROM proposals WHERE code IS NOT NULL GROUP BY "organizationId", code HAVING count(*) > 1) d) AS codigos_repetidos,
  count(*) FILTER (WHERE "seqYear" IS NOT NULL AND "seqYear" <> extract(year FROM ("createdAt" AT TIME ZONE 'UTC') AT TIME ZONE 'America/Sao_Paulo')) AS ano_errado
FROM proposals;
```

- `numeros_repetidos > 0`: **parar**. A migration não entra sem uma renumeração antes, decidida pelo Eduardo (como no
  5b).
- `ano_errado > 0`: as propostas da noite de 31/12 que saíram com o ano seguinte. Elas ficam como estão: o código já foi
  enviado a clientes.
- `sem_ano > 0`: elas não entram na conta nem colidem no índice. Ficam como estão.

## Resultado (09/12/2026)

- **Task 1:** `yearly-number.ts` e `proposal-code.ts` criados; o `takeOpportunityNumbers` virou embrulho, com a mesma
  chave e o mesmo `findFirst`; os dois caminhos de `actions/proposals.ts` usam o `takeProposalNumber`.
- **Task 2:** a migration `20261209141715_proposals_code_unique` foi gerada pelo `prisma migrate diff` (o
  `migrate dev` não roda sem terminal interativo), aplicada no banco local e conferida: só o `…_key`, UNIQUE, e o drift
  local em 0.
- **Task 3:** `check:proposal-code:db` com 9 verificações; `check:opp-code` (2) e `check:opp-code:db` (7) seguem
  verdes. As 11 mutações caíram no alvo:
  - sem a trava, nas propostas e nas oportunidades. Nas propostas, quem pega a repetição é o índice único (P2002);
  - com o `getFullYear()`, nas duas;
  - o `where` sem o ano e sem a empresa;
  - a "Nova proposta" de volta à conta antiga (a guarda pega);
  - o índice único trocado por um comum no banco local (por SQL, com restauração);
  - as do #345: o lote sem `first + i`, o `where` sem o funil e sem o ano.
- **Fora do plano:** a branch foi atualizada sobre a `main` com o #354 (2b5965e) antes do commit do código, porque o
  README §7 do #354 mexeu no mesmo trecho.
