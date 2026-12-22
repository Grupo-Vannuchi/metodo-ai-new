# Obras 8a: o contrato do cliente por data — plano

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.
> Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** a aba Contrato da obra: o contrato do cliente **por data**, com as parcelas e, com o Financeiro ativo, as
contas a receber; o `contractValue` da obra passa a vir do contrato e fica travado (na edição da obra e no 7e); o
Financeiro recusa mudar ou apagar a conta do contrato. A migration já cria as cinco tabelas da etapa (aditivos e
medições incluídos), que o 8b e o 8c passam a usar.

**Architecture:** as regras puras (centavos, "Dividir em N", os tetos, a soma ao centavo e a decisão da trava do
Financeiro) em `src/lib/obras/contract-rules.ts`; as escritas em `src/lib/obras/contract.ts`, cada uma numa transação
sob a trava do contrato (`obra_contract:<org>:<obraId>`); a edição da obra em `src/lib/obras/obra-update.ts`, agora
numa transação com essa trava; o apagar do Financeiro em `src/lib/finance/delete-entry.ts`; as leituras em
`src/lib/queries/obra-contracts.ts`; as actions finas em `src/app/actions/obra-contract.ts`; a aba em
`src/components/obras/obra-contract.tsx`.

**Tech Stack:** Next.js 16.4.6, Prisma 6.19.3 (`tenantDb`), next-intl, zod 4; checks em `tsx`.

## Global Constraints

- Branch `feature/obras-contratos-8a`, a partir da main `a2f5416` (a spec já está nela, commit `479e5c7`). Um PR, em
  rascunho. **Com migration**, aplicada pelo responsável no SQL Editor **antes do merge**, pelos arquivos `.sql` de
  fora do repositório (`$S/8a/producao/`), com o passo 0; nunca `migrate deploy`.
- `tenantDb` em tudo; por id, `findFirst` + `updateMany`/`deleteMany`; dentro de uma transação, o `organizationId` vai
  à mão em todo `where` (guia 03); o Prisma cru só nos scripts, com o `organizationId` explícito.
- Dinheiro em centavos inteiros do formulário ao banco (`centsOf`/`moneyOf`); nenhuma soma de dinheiro em ponto
  flutuante.
- Os tetos vêm das fontes: `CONTRACT_VALUE_MAX` (`validations/obra.ts`), `FINANCE_AMOUNT_MAX` e
  `FINANCE_INSTALLMENTS_MAX` (`validations/finance.ts`, exportados agora), `SCHEDULE_FIRST_DAY`/`SCHEDULE_LAST_DAY`
  (pelo `isScheduleDay`). Nenhum número copiado.
- i18n com as mesmas chaves em pt e en (pelo `$S/add-i18n-obj.js`); o `CLAUDE.md` acompanha a contagem (4749 hoje).
- O nome do ERP de referência não aparece em nada; dados de teste sintéticos; nenhum id, nome de pessoa, telefone,
  e-mail ou nome de empresa cliente no PR nem no plano.
- **Nunca** `prisma format` (reformata o schema inteiro). O schema novo é escrito à mão, alinhado.
- Antes de cada commit, com o dev parado e `</dev/null`: `set -o pipefail; bash $S/cinco.sh && npm run check:obras &&
  npm run check:page-guards && npm run check:painel && npm run check:orcamentos && npm run check:orcamentos:db`, mais
  `npm run check:contratos` e `npm run check:contratos:db` a partir da task em que nascem.

## Decisões (a spec aprovada, `7420f58a`; as decisões (a)–(g) aceitas pelo auditor)

- **D1. O 8a oferece só "por data" (P10).** O enum nasce com `MEASUREMENT`, mas o zod só aceita `kind: "DATES"`, e a
  tela não mostra a escolha.
- **D2. As travas (§5.1).** `lockObraContract(tx, org, obraId)` é um `pg_advisory_xact_lock(hashtext('obra_contract:
  <org>:<obraId>'))`, no molde do `lockObraSchedule`; o `obraId` vem sempre do banco. Tomam a trava: criar, editar,
  apagar e "Lançar no Financeiro", o `updateObraRow` (a edição da obra) e o `budgetToObra` com `setContract`. Quem toma
  as duas (o 7e; as medições do 8c) toma a do cronograma antes. Dentro da transação: a trava, o contrato, as parcelas e
  por fim as contas.
- **D3. O version (P9).** O formulário manda o `version` lido; dentro da trava, diferente → `stale`; a escrita do
  cabeçalho é um `updateMany` guardado pelo version lido e soma 1. Criar deixa o version em 0.
- **D4. Os números das parcelas (decisão d).** `installmentSeq` guarda o último número dado (desvio 1 da tabela
  abaixo): a parcela nova recebe `installmentSeq + 1`, e um número tirado nunca volta.
- **D5. As contas (§5.4).** Os ids das contas são gerados antes (`randomUUID`), e cada parcela já nasce apontando para
  a dela: duas escritas em lote (as parcelas, depois as contas). A conta leva o cliente da obra naquele momento, sem
  categoria, método nem grupo de parcelas, e a descrição "Contrato da obra 0001/26 · parcela N", que nunca é reescrita.
- **D6. A baixa ao mesmo tempo (§5.1).** Toda mudança numa conta do contrato é `updateMany`/`deleteMany` com `status:
  "PENDING"` e `obraContractId` do contrato no `where`; a contagem diferente do esperado desfaz a transação inteira com
  `received`.
- **D7. A edição (§5.3).** A parcela recebida não muda nem sai (`received`); a pendente ou sem conta pode mudar (a conta
  acompanha) ou sair (a conta sai antes); a nova ganha número e, com o Financeiro, conta. Σ = o vigente, ao centavo
  (`sum_mismatch`). O vigente é o original + Σ dos aditivos (0 no 8a), lido sob a trava.
- **D8. Apagar (§5.6).** Só sem baixa (`has_receipts`), sem medição fechada (`has_measurements`) e sem aditivo
  (`has_amendments`); as contas pendentes saem guardadas por PENDING; o resto vai por Cascade; a obra fica com o último
  valor.
- **D9. "Lançar no Financeiro" (§5.5).** Cria as contas das parcelas sem conta e grava cada elo por `updateMany`
  guardado por `financeEntryId: null` (contagem ≠ 1 desfaz tudo). Sem o Financeiro, `no_finance`.
- **D10. A obra arquivada (decisão c).** ARCHIVED → toda escrita recusa com `closed`; DONE continua editável.
- **D11. A proposta (E8, P8).** Só com o CRM (o server resolve). Ao criar: desta empresa, `ACCEPTED` e livre (sem
  contrato), senão `proposal_invalid`; o P2002 do `proposalId` único, sob a trava, é `proposal_taken`. Preenche o
  cliente da obra só quando ela não tem nem empresa nem contato.
- **D12. A edição da obra (§4.2).** `updateObraRow` roda numa transação: a trava do contrato, a obra, o contrato. Com
  contrato, o valor enviado diferente do gravado (em centavos; null conta como diferente) → `has_contract`, sem gravar
  nada; igual → grava o resto, sem o valor.
- **D13. O 7e (§4.2).** Com `setContract`, a transação toma a trava do cronograma, depois a do contrato, e recusa com
  `has_contract` **antes** do `replaceObraSchedule` (desvio 5). A lista de destinos ganha `hasContract`, e a caixa some.
- **D14. A trava no Financeiro (§6).** `updateEntry` lê `type`, `amount`, `dueDate` e `obraContractId`; na conta do
  contrato, `contractEntryRefusal` compara os cinco campos travados com o gravado (valor em centavos, data
  aaaa-mm-dd) → `contract`; a gravação leva só os campos livres (`contractEntryFreeData`), com o `obraContractId` lido
  no `where`. `deleteFinanceEntry` lê o `obraContractId` antes de tudo (antes de soltar a compra) → `contract`, e
  guarda o `deleteMany` com `obraContractId: null`. `settleEntry` fica livre.
- **D15. A aba (§5.7).** `?tab=contrato`, só com `showValue` (ADMIN ou a tela `finance`); OWNER/ADMIN escrevem, os
  outros leem; ARCHIVED sem botões. As leituras pela DAL nova, sem N+1 (as contas numa consulta só, por `id in`).
- **Os erros** das escritas do contrato: `invalid`, `not_found`, `closed`, `exists`, `stale`, `received`,
  `sum_mismatch`, `too_large`, `dates_too_large`, `installment_too_large`, `too_many_installments`, `end_before_start`,
  `proposal_taken`, `proposal_invalid`, `has_receipts`, `has_measurements`, `has_amendments`, `no_finance`; na action,
  também `unauthorized`, `forbidden` e `unknown`; na tela, `split_invalid`.

## Mudanças fora da spec (cada uma avisada ao auditor)

| # | O quê | Por quê |
|---|---|---|
| 1 | Coluna `ObraContract.installmentSeq Int @default(0)`: o último número de parcela dado | A decisão (d): o número nunca é reusado. O "maior + 1" reusaria o número da última parcela tirada |
| 2 | `check:contratos` também no CI | Roda sem banco, rede ou segredo, como o `check:orcamentos` |
| 3 | O apagar do Financeiro sai da action para `src/lib/finance/delete-entry.ts` | O `:db` chama a função; a action fica fina, como no 7e |
| 4 | `scripts/measure-contracts.ts` (`measure:contratos`) | A medida do `updateObra` agora em transação e das escritas do contrato no pior caso (120 parcelas) |
| 5 | No 7e, a recusa `has_contract` vem **antes** do `replaceObraSchedule` (a spec diz "depois") | Com a trava do cronograma tomada antes da do contrato (a ordem do §5.1), nada é gravado, e a recusa não depende de desfazer a transação |
| 6 | O `audit` sai depois da transação, best-effort, como no Financeiro | O `audit()` de hoje grava fora da transação e nunca derruba a ação |
| 7 | A proposta só se escolhe ao criar; a edição não a muda | A spec fala da proposta só na criação (§5.2); a edição manda cabeçalho e parcelas (§5.3) |
| 8 | O teto de 1.000 parcelas do contrato somado entra no 8b | No 8a o contrato só tem as parcelas do original (≤ 120, `too_many_installments`) |
| 9 | As ações de auditoria se chamam `obra_contract.created/updated/deleted/posted`, com a entidade `ObraContract` | As chaves de i18n do `audit.actions` são um objeto plano por prefixo, e o `add-i18n-obj.js` só acrescenta objetos planos |
| 10 | `ContractHooks.afterRead` nas escritas, usado só pelos checks | Força, de forma determinística, a baixa no meio da edição (a guarda PENDING) e a corrida da proposta (`proposal_taken`) |
| 11 | As shares, o exemplo do §7.2 e os limites das linhas (do `check:contratos` no §9) entram no 8c | São o código das medições |
| 12 | O `received` não traz o número da parcela ("Uma parcela foi recebida no Financeiro agora; recarregue") | A resposta é um código só |
| 13 | "Dividir em N" na edição divide o que falta receber (o vigente − as recebidas) e troca as parcelas não recebidas | As tiradas saem com as contas pendentes; as novas ganham números novos (D4) |
| 14 | Na lista do Financeiro, o botão de apagar some na conta do contrato | O server recusa do mesmo jeito; a lista passa a mostrar o erro de quem apagar (hoje ignora o resultado) |
| 15 | Erros novos `proposal_invalid` e `no_finance`, e `split_invalid` só na tela | A spec não nomeia esses três casos |

## A conferência pedida pelo auditor (na main `a2f5416`)

**P12, todos os lugares que apagam obras, atividades e lançamentos** (`grep -rnE "\b(obra|obraActivity|financeEntry)\.delete(Many)?\(" src scripts prisma`; nenhum `DELETE FROM` cru):

| Onde | O quê | No 8a |
|---|---|---|
| `src/app/actions/finance.ts:251` | apaga um lançamento | vai para `deleteFinanceEntry`, com a recusa `contract` (Task 2) |
| `src/app/actions/obra-activities.ts:296` | apaga uma atividade | nenhuma linha de medição existe no 8a; a recusa (`has_measurements`/`measurement_draft`) é do 8c, e a FK RESTRICT é a defesa no banco |
| `src/lib/obras/schedule-replace.ts:63` | troca o cronograma | idem |
| `scripts/check-orcamentos-db.ts:323/327/328` (`wipe`) | lançamentos, atividades, obras | `obraContract.deleteMany` antes das atividades (Task 1) |
| `scripts/check-orcamentos-db.ts:2532` | um lançamento por id | nada (lançamento não tem FK) |
| `scripts/check-isolation.ts:913/933/936` (`finally`) | lançamentos, atividades, obras | `obraContract.deleteMany` antes das atividades (Task 1) |
| `scripts/measure-budget.ts:557/558` (`cleanup`) | atividades, obras | `obraContract.deleteMany` antes das atividades (Task 1) |
| `scripts/check-datas-brasilia-db.ts:112`, `scripts/check-mcp-e2e.ts:539` | só lançamentos | nada (as contas do contrato não têm FK; esses scripts não criam contrato) |

Nenhuma obra se apaga em `src/` (arquivar é `status`). Os scripts novos (`check-contratos-db.ts`,
`measure-contracts.ts`) apagam na mesma ordem: contratos, depois lançamentos, propostas, atividades e obras.

**P3, as escritas em `financeEntry`** (`grep -rnE "financeEntry\.(create|createMany|update|updateMany|upsert)\(" src`;
nenhuma escrita aninhada, porque `FinanceEntry` só tem a relação com a categoria):

| Onde | O quê | No 8a |
|---|---|---|
| `actions/finance.ts:161`, `:164` | cria (avulsa e em parcelas) | não grava `obraContractId` (o form não tem o campo) |
| `actions/finance.ts:221` | `updateEntry` | a trava (D14) |
| `actions/finance.ts:251` | `deleteEntry` | `deleteFinanceEntry` (D14) |
| `actions/finance.ts:269` | `settleEntry` | livre (§6) |
| `actions/payroll.ts:262`, `actions/purchases.ts:703`, `assistant/writes.ts:492`, `automation/engine.ts:268` | só criam | nenhum grava `obraContractId` |
| `actions/purchases.ts:634` | ajusta a conta da própria compra | o id vem de `purchaseOrder.financeEntryId`; uma conta do contrato nunca é de compra |
| `crm/merge-records.ts:134`, `:180` | troca `contactId`/`companyId` na fusão | campos livres (§6) |
| **novos:** `obras/contract.ts`, `finance/delete-entry.ts` | as contas do contrato; o apagar | D5, D6, D9; D14 |

As leituras de lançamentos pela obra (`obra-cost.ts:43`, `obra-activities.ts:185`) filtram `type: "EXPENSE"`: a
conta a receber do contrato não entra no custo nem na curva. A aba Geral (`obraLinkNumbers`) já soma as receitas da
obra por `obraId`, e passa a contar as do contrato sem mudança.

## Mapa

| Arquivo | O quê | Task |
|---|---|---|
| `prisma/schema.prisma`, `prisma/migrations/*_obras_contratos/` | 2 enums, 5 modelos, `finance_entries.obraContractId` | 1 |
| `src/lib/tenant-models.ts` | os 5 modelos | 1 |
| `src/lib/validations/finance.ts` | `FINANCE_AMOUNT_MAX`, `FINANCE_INSTALLMENTS_MAX` | 1 |
| `src/lib/obras/contract-rules.ts` (novo) | centavos, datas, "Dividir em N", zod, `checkContractInput`, a trava do Financeiro | 1 |
| `scripts/check-contratos.ts` (novo), `package.json`, `.github/workflows/ci.yml` | `check:contratos` (P1–P8) | 1 |
| `scripts/check-isolation.ts` | itens 30 e 31; a limpeza | 1 |
| `scripts/check-orcamentos-db.ts`, `scripts/measure-budget.ts` | a limpeza | 1 |
| `$S/8a/producao/0-passo0.sql`, `1-migration.sql`, `2-conferencia.sql` (fora do repositório) | a migration de produção | 1 |
| `README.md` §8; guia 06 | o bloco "Antes do merge"; o `check:contratos` | 1 |
| `src/lib/obras/contract.ts` (novo) | `lockObraContract`, `createContract`, `updateContract`, `deleteContract`, `postContractEntries` | 2 |
| `src/lib/obras/obra-update.ts` (novo), `src/app/actions/obras.ts` | `updateObraRow`; o `updateObra` chama | 2 |
| `src/lib/budget/obra.ts` | o `has_contract` do 7e | 2 |
| `src/lib/finance/delete-entry.ts` (novo), `src/app/actions/finance.ts` | `deleteFinanceEntry`; a trava do `updateEntry` | 2 |
| `src/config/audit.ts` | as 4 ações e a entidade | 2 |
| `scripts/check-contratos-db.ts` (novo), `scripts/measure-contracts.ts` (novo), `package.json` | `check:contratos:db` (C1–C12), `measure:contratos` | 2 |
| `scripts/check-orcamentos-db.ts` | o caso do 7e com contrato (89) | 2 |
| guias 03 e 06 | as travas, a DAL nova; o `:db` | 2 |
| `src/lib/queries/obra-contracts.ts` (novo) | `getObraContract`, `contractProposalOptions`, `contractEntryObra`, `obraHasContract` | 3 |
| `src/app/actions/obra-contract.ts` (novo) | as 4 actions | 3 |
| `src/components/obras/obra-contract.tsx` (novo) | a aba | 3 |
| `src/app/[locale]/app/obras/[id]/page.tsx`, `.../obras/[id]/edit/page.tsx`, `src/components/obras/obra-form.tsx` | a aba; o valor travado | 3 |
| `src/lib/queries/finance.ts`, `src/components/finance/entry-form.tsx`, `entries-table.tsx`, `.../finance/entries/page.tsx`, `.../finance/entries/[id]/page.tsx` | a trava e a etiqueta no Financeiro | 3 |
| `src/lib/queries/budget-obra.ts`, `src/components/orcamentos/budget-obra-button.tsx` | `hasContract`, a caixa some | 3 |
| `src/messages/*.json`, `CLAUDE.md` | 83 chaves (4749 → 4832) | 3 |

---

### Task 0: este plano

- [ ] **Step 1:** este arquivo, com a spec commitada (`479e5c7`) e a branch criada da main `a2f5416` (o `git ls-remote`
  conferiu a main antes).
- [ ] **Step 2:** as validações (nada de código: tudo verde, `check:orcamentos:db` 88); commit "[Obras] - Planeja o 8a
  (contrato por data)"; o md5 do plano e o hash ao auditor. **Código só depois do APROVADO.**

### Task 1: a migration, as regras puras e as limpezas

**Files:**
- Modify: `prisma/schema.prisma`, `src/lib/tenant-models.ts`, `src/lib/validations/finance.ts`, `package.json`,
  `.github/workflows/ci.yml`, `scripts/check-isolation.ts`, `scripts/check-orcamentos-db.ts`, `scripts/measure-budget.ts`,
  `README.md`, `docs/guia/06-antes-de-commitar.md`
- Create: `prisma/migrations/<carimbo>_obras_contratos/migration.sql`, `src/lib/obras/contract-rules.ts`,
  `scripts/check-contratos.ts`; fora do repositório, `$S/8a/producao/{0-passo0,1-migration,2-conferencia}.sql`

**Interfaces:**
- Produces (`src/lib/obras/contract-rules.ts`): `centsOf(v: string | number | { toFixed(dp: number): string }): number`;
  `moneyOf(cents: number): string`; `sumCents(values: readonly number[]): number`;
  `addMonthsClamped(day: string, months: number): string`; `type InstallmentDraft = { dueDate: string; amountCents:
  number }`; `splitInstallments(totalCents, n, firstDay, everyMonths): InstallmentDraft[] | null`;
  `contractCreateSchema`, `contractUpdateSchema` (zod); `type ContractInputError`; `checkContractInput(v, deltaCents =
  0): ContractInputError | null`; `contractEntryDescription(obraCode, installment): string`; `CONTRACT_ENTRY_LOCKED`;
  `type ContractEntryFields`; `contractEntryRefusal(stored, sent): "contract" | null`; `contractEntryFreeData(data)`;
  as constantes `CONTRACT_NOTES_MAX`, `SPLIT_EVERY_MAX`, `CONTRACT_INSTALLMENTS_LIST_MAX`, `FINANCE_AMOUNT_MAX_CENTS`,
  `CONTRACT_VALUE_MAX_CENTS`, `CONTRACT_DATES_VALUE_MAX_CENTS`.
- Produces (`validations/finance.ts`): `FINANCE_AMOUNT_MAX = 99_999_999.99`, `FINANCE_INSTALLMENTS_MAX = 120`.

- [ ] **Step 1: os casos (que falham)**, `scripts/check-contratos.ts`:

```ts
/**
 * Pure check of the client's contract (Obras etapa 5, plan 8a): src/lib/obras/contract-rules.ts. The cents, the
 * "Dividir em N" (the remainder on the LAST installment; the first's day, clamped to the month's last), the input
 * check (the ceilings, Q6, the sum to the cent), P10 and the Finance lock's decision (what a contract's receivable may
 * change). The shares, the §7.2 example and the line limits come with the measurement code (8c).
 *
 * Run: npm run check:contratos   (no database, no network, no secret: it runs in the CI too)
 */
import assert from "node:assert/strict";
import {
  CONTRACT_DATES_VALUE_MAX_CENTS,
  CONTRACT_ENTRY_LOCKED,
  CONTRACT_VALUE_MAX_CENTS,
  FINANCE_AMOUNT_MAX_CENTS,
  addMonthsClamped,
  centsOf,
  checkContractInput,
  contractCreateSchema,
  contractEntryDescription,
  contractEntryFreeData,
  contractEntryRefusal,
  contractUpdateSchema,
  moneyOf,
  splitInstallments,
  sumCents,
  type ContractEntryFields,
} from "@/lib/obras/contract-rules";

let passed = 0;
function check(name: string, fn: () => void) {
  try {
    fn();
  } catch (e) {
    console.error(`  ✗ ${name}`);
    throw e;
  }
  passed++;
  console.log(`  ✓ ${name}`);
}

check("P1 cents: exact both ways, from a Decimal, a string or a 2-decimal number", () => {
  assert.equal(centsOf("123.45"), 12345);
  assert.equal(centsOf("0.10"), 10);
  assert.equal(centsOf("7"), 700);
  assert.equal(centsOf("-5.5"), -550);
  assert.equal(centsOf(1234.5), 123450);
  assert.equal(centsOf({ toFixed: () => "99999999.99" }), FINANCE_AMOUNT_MAX_CENTS);
  assert.throws(() => centsOf("1.234"));
  assert.equal(moneyOf(12345), "123.45");
  assert.equal(moneyOf(5), "0.05");
  assert.equal(moneyOf(-550), "-5.50");
  assert.equal(moneyOf(CONTRACT_DATES_VALUE_MAX_CENTS), "11999999998.80");
  assert.throws(() => moneyOf(1.5));
  for (const c of [0, 1, 99, 100, 101, 999_999, 123_456_789, CONTRACT_VALUE_MAX_CENTS]) assert.equal(centsOf(moneyOf(c)), c);
});

check("P2 months: the first's day, or the month's last (31/01 → 28/02 → 31/03), always from the first", () => {
  assert.equal(addMonthsClamped("2027-01-31", 0), "2027-01-31");
  assert.equal(addMonthsClamped("2027-01-31", 1), "2027-02-28");
  assert.equal(addMonthsClamped("2027-01-31", 2), "2027-03-31");
  assert.equal(addMonthsClamped("2028-01-31", 1), "2028-02-29");
  assert.equal(addMonthsClamped("2027-11-30", 3), "2028-02-29");
  assert.equal(addMonthsClamped("2027-12-15", 1), "2028-01-15");
  assert.equal(addMonthsClamped("2027-05-31", 12), "2028-05-31");
});

check("P3 'Dividir em N': ⌊total ÷ N⌋ each, the whole remainder on the LAST one; null when it cannot split", () => {
  assert.deepEqual(splitInstallments(10_000, 3, "2027-01-31", 1), [
    { dueDate: "2027-01-31", amountCents: 3333 },
    { dueDate: "2027-02-28", amountCents: 3333 },
    { dueDate: "2027-03-31", amountCents: 3334 },
  ]);
  assert.deepEqual(
    splitInstallments(9_000, 3, "2027-01-31", 3)?.map((p) => p.dueDate),
    ["2027-01-31", "2027-04-30", "2027-07-31"],
  );
  for (const total of [1, 7, 100, 101, 99_999, 1_000_003, CONTRACT_DATES_VALUE_MAX_CENTS]) {
    for (const n of [1, 2, 3, 7, 12, 120]) {
      const parts = splitInstallments(total, n, "2027-03-31", 1);
      if (total < n) {
        assert.equal(parts, null, `${total} in ${n}: a zero installment`);
        continue;
      }
      assert.ok(parts);
      assert.equal(sumCents(parts.map((p) => p.amountCents)), total, `${total} in ${n}: the sum`);
      const per = Math.floor(total / n);
      assert.ok(parts.slice(0, -1).every((p) => p.amountCents === per), `${total} in ${n}: the floor on all but the last`);
      assert.equal(parts[n - 1].amountCents, total - per * (n - 1), `${total} in ${n}: the remainder on the last`);
    }
  }
  assert.equal(splitInstallments(100, 0, "2027-01-31", 1), null);
  assert.equal(splitInstallments(1000, 121, "2027-01-31", 1), null);
  assert.equal(splitInstallments(100, 1, "2027-01-31", 0), null);
  assert.equal(splitInstallments(100, 1, "2027-01-31", 13), null);
  assert.equal(splitInstallments(100, 1, "2027-02-30", 1), null);
  assert.equal(splitInstallments(100, 1, "1999-12-31", 1), null);
});

const ok = {
  originalCents: 10_000,
  startDate: "2027-01-01",
  endDate: "2027-12-31",
  installments: [{ amountCents: 5_000 }, { amountCents: 5_000 }],
};

check("P4 the input check: the ceilings, Q6 to the cent, the dates' order, 120 installments and Σ = the current value", () => {
  assert.equal(checkContractInput(ok), null);
  assert.equal(checkContractInput({ ...ok, installments: [{ amountCents: 5_000 }, { amountCents: 4_999 }] }), "sum_mismatch");
  assert.equal(checkContractInput({ ...ok, originalCents: 9_000 }, 1_000), null, "Σ = the original + the amendments");
  assert.equal(checkContractInput({ ...ok, endDate: "2026-12-31" }), "end_before_start");
  assert.equal(checkContractInput({ ...ok, endDate: "" }), null, "an empty date is not compared");
  const top = Array.from({ length: 120 }, () => ({ amountCents: FINANCE_AMOUNT_MAX_CENTS }));
  assert.equal(checkContractInput({ ...ok, originalCents: CONTRACT_DATES_VALUE_MAX_CENTS, installments: top }), null);
  assert.equal(
    checkContractInput({ ...ok, originalCents: CONTRACT_DATES_VALUE_MAX_CENTS + 1, installments: [...top, { amountCents: 1 }] }),
    "dates_too_large",
  );
  assert.equal(checkContractInput({ ...ok, originalCents: CONTRACT_VALUE_MAX_CENTS + 1 }), "too_large");
  assert.equal(
    checkContractInput({ ...ok, originalCents: 121, installments: Array.from({ length: 121 }, () => ({ amountCents: 1 })) }),
    "too_many_installments",
  );
  assert.equal(
    checkContractInput({
      ...ok,
      originalCents: FINANCE_AMOUNT_MAX_CENTS + 1,
      installments: [{ amountCents: FINANCE_AMOUNT_MAX_CENTS + 1 }],
    }),
    "installment_too_large",
  );
});

const created = {
  kind: "DATES",
  signedAt: "",
  startDate: "2027-01-01",
  endDate: "",
  originalCents: 10_000,
  notes: "",
  proposalId: null,
  installments: [{ dueDate: "2027-01-31", amountCents: 10_000 }],
};

check("P5 the zod: only DATES in 8a (P10), new installments on create, real days in the schedule's range, whole cents", () => {
  assert.ok(contractCreateSchema.safeParse(created).success);
  assert.ok(!contractCreateSchema.safeParse({ ...created, kind: "MEASUREMENT" }).success, "P10");
  assert.ok(!contractCreateSchema.safeParse({ ...created, installments: [{ id: "x", dueDate: "2027-01-31", amountCents: 10_000 }] }).success);
  assert.ok(!contractCreateSchema.safeParse({ ...created, installments: [{ dueDate: "2027-02-30", amountCents: 10_000 }] }).success);
  assert.ok(!contractCreateSchema.safeParse({ ...created, signedAt: "1999-12-31" }).success);
  assert.ok(!contractCreateSchema.safeParse({ ...created, installments: [{ dueDate: "2027-01-31", amountCents: 0 }] }).success);
  assert.ok(!contractCreateSchema.safeParse({ ...created, installments: [{ dueDate: "2027-01-31", amountCents: 1.5 }] }).success);
  assert.ok(!contractCreateSchema.safeParse({ ...created, installments: [] }).success);
  const { proposalId: _drop, ...head } = created;
  void _drop;
  assert.ok(!contractUpdateSchema.safeParse(head).success, "the version is required");
  assert.ok(contractUpdateSchema.safeParse({ ...head, version: 3, installments: [{ id: "x", dueDate: "2027-01-31", amountCents: 10_000 }] }).success);
});

check("P6 the receivable's description carries only the installment's number", () => {
  assert.equal(contractEntryDescription("0001/26", 2), "Contrato da obra 0001/26 · parcela 2");
});

const stored: ContractEntryFields = { type: "INCOME", amountCents: 3333, dueDay: "2027-02-28", obraId: "o1", activityId: null };

check("P7 the Finance lock: any of the five locked fields changed is 'contract'; the same values pass", () => {
  assert.equal(contractEntryRefusal(stored, { ...stored }), null);
  assert.equal(contractEntryRefusal(stored, { ...stored, type: "EXPENSE" }), "contract");
  assert.equal(contractEntryRefusal(stored, { ...stored, amountCents: 3334 }), "contract");
  assert.equal(contractEntryRefusal(stored, { ...stored, dueDay: "2027-03-01" }), "contract");
  assert.equal(contractEntryRefusal(stored, { ...stored, obraId: null }), "contract");
  assert.equal(contractEntryRefusal(stored, { ...stored, activityId: "a1" }), "contract");
});

check("P8 the write of a contract's receivable edited in Finance: only the free fields", () => {
  const full = {
    type: "INCOME",
    description: "x",
    amount: 33.33,
    status: "SETTLED",
    dueDate: new Date("2027-02-28T00:00:00Z"),
    settledAt: new Date(),
    method: "PIX",
    notes: null,
    categoryId: "c",
    contactId: null,
    companyId: "co",
    opportunityId: null,
    obraId: "o1",
    activityId: null,
  };
  const free = contractEntryFreeData(full);
  assert.deepEqual(Object.keys(free).sort(), [
    "categoryId",
    "companyId",
    "contactId",
    "description",
    "method",
    "notes",
    "opportunityId",
    "settledAt",
    "status",
  ]);
  for (const key of CONTRACT_ENTRY_LOCKED) assert.ok(!(key in free), `${key} never written`);
});

console.log(`\n✅ Contratos: ${passed} checks passed.`);
```

  E, no `package.json`, depois de `"check:orcamentos:db"`:
  `"check:contratos": "tsx --tsconfig scripts/tsconfig.server.json scripts/check-contratos.ts",`.

  Run: `npm run check:contratos` — Expected: FAIL (`Cannot find module '@/lib/obras/contract-rules'`).

- [ ] **Step 2: os tetos do Financeiro**, em `src/lib/validations/finance.ts`, depois de `financeMethodEnum`:

```ts
/** The Finance ceilings: an entry's amount and the installments of one save. The contract by dates reuses both (Obras
 *  etapa 5, spec §3.3), so the two never drift apart. */
export const FINANCE_AMOUNT_MAX = 99_999_999.99;
export const FINANCE_INSTALLMENTS_MAX = 120;
```

  e, no `entrySchema`, `.max(99_999_999.99)` → `.max(FINANCE_AMOUNT_MAX)` e `.max(120)` →
  `.max(FINANCE_INSTALLMENTS_MAX)`. Nada mais muda.

- [ ] **Step 3: `src/lib/obras/contract-rules.ts`**

```ts
/**
 * The client's contract of an obra (Obras etapa 5, spec docs/superpowers/specs/2026-12-22-obras-contratos-design.md),
 * pure (no server-only): check:contratos, the server (src/lib/obras/contract.ts), the Finance lock and the Contrato tab
 * use it. Money is whole cents everywhere: the form sends integers, the database gives Decimal strings (centsOf), and no
 * amount goes through a float sum.
 */
import { z } from "zod";
import { isScheduleDay } from "@/lib/obras/schedule";
import { CONTRACT_VALUE_MAX } from "@/lib/validations/obra";
import { FINANCE_AMOUNT_MAX, FINANCE_INSTALLMENTS_MAX } from "@/lib/validations/finance";

export const CONTRACT_NOTES_MAX = 2000;
/** "Dividir em N": at most a year between two installments (spec §5.2). */
export const SPLIT_EVERY_MAX = 12;
/** A sanity bound on the list the form sends. The 1,000 installments of a whole contract are counted with the
 *  amendments (8b); in 8a a contract has only the original's, up to FINANCE_INSTALLMENTS_MAX. */
export const CONTRACT_INSTALLMENTS_LIST_MAX = 1000;
export const FINANCE_AMOUNT_MAX_CENTS = Math.round(FINANCE_AMOUNT_MAX * 100);
export const CONTRACT_VALUE_MAX_CENTS = CONTRACT_VALUE_MAX * 100;
/** Q6: a contract by dates goes up to 120 installments at the Finance ceiling (R$ 11.999.999.998,80); above it the
 *  installments could never add up. */
export const CONTRACT_DATES_VALUE_MAX_CENTS = FINANCE_INSTALLMENTS_MAX * FINANCE_AMOUNT_MAX_CENTS;

const MONEY = /^(-?)(\d+)(?:\.(\d{1,2}))?$/;

/** Whole cents of a money value: a Decimal from the database, its string, or a number with at most 2 decimals. */
export function centsOf(v: string | number | { toFixed(dp: number): string }): number {
  const s = (typeof v === "string" ? v : v.toFixed(2)).trim();
  const m = MONEY.exec(s);
  if (!m) throw new Error(`not a money value: ${s}`);
  const cents = Number(m[2]) * 100 + Number((m[3] ?? "").padEnd(2, "0"));
  return m[1] && cents !== 0 ? -cents : cents;
}

/** The Decimal string of whole cents ("1234.56"), exact: what the database stores. */
export function moneyOf(cents: number): string {
  if (!Number.isSafeInteger(cents)) throw new Error(`not whole cents: ${cents}`);
  const abs = Math.abs(cents);
  return `${cents < 0 ? "-" : ""}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}

export function sumCents(values: readonly number[]): number {
  return values.reduce((s, v) => s + v, 0);
}

/** The day `months` after `day`, on the same day of the month, or on the month's last when it has no such day
 *  (31/01 → 28/02 → 31/03): each date comes from the first, never from the previous one. */
export function addMonthsClamped(day: string, months: number): string {
  const [y, m, d] = day.split("-").map(Number);
  const index = y * 12 + (m - 1) + months;
  const year = Math.floor(index / 12);
  const month = index - year * 12;
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const pad = (n: number, w: number) => String(n).padStart(w, "0");
  return `${pad(year, 4)}-${pad(month + 1, 2)}-${pad(Math.min(d, last), 2)}`;
}

export type InstallmentDraft = { dueDate: string; amountCents: number };

/**
 * "Dividir em N" (spec §5.2, P13): ⌊total ÷ N⌋ cents each and the whole remainder on the LAST one, as Finance splits;
 * the dates every `everyMonths` from the first. null when N, the interval or the first day is out of range, or when an
 * installment would be zero.
 */
export function splitInstallments(
  totalCents: number,
  n: number,
  firstDay: string,
  everyMonths: number,
): InstallmentDraft[] | null {
  if (!Number.isSafeInteger(totalCents) || !Number.isInteger(n) || n < 1 || n > FINANCE_INSTALLMENTS_MAX) return null;
  if (!Number.isInteger(everyMonths) || everyMonths < 1 || everyMonths > SPLIT_EVERY_MAX) return null;
  if (!isScheduleDay(firstDay) || totalCents < n) return null;
  const per = Math.floor(totalCents / n);
  const rest = totalCents - per * n;
  return Array.from({ length: n }, (_, i) => ({
    dueDate: addMonthsClamped(firstDay, i * everyMonths),
    amountCents: per + (i === n - 1 ? rest : 0),
  }));
}

const day = z.string().refine(isScheduleDay);
const optionalDay = z.union([z.literal(""), day]);
const cents = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const installment = z.object({ id: z.string().min(1).max(64).optional(), dueDate: day, amountCents: cents });

const contractFields = z.object({
  /** P10: 8a offers only the contract by dates; 8c opens MEASUREMENT. */
  kind: z.literal("DATES"),
  signedAt: optionalDay,
  startDate: optionalDay,
  endDate: optionalDay,
  originalCents: cents,
  notes: z.string().trim().max(CONTRACT_NOTES_MAX),
  installments: z.array(installment).min(1).max(CONTRACT_INSTALLMENTS_LIST_MAX),
});

/** Creating: every installment is new (no id); the accepted proposal is optional (E8). */
export const contractCreateSchema = contractFields
  .extend({ proposalId: z.string().min(1).max(64).nullable() })
  .refine((v) => v.installments.every((i) => i.id === undefined));
/** Editing: the header and the whole list (the stored with their id, the new without), with the version read (P9). */
export const contractUpdateSchema = contractFields.extend({ version: z.number().int().min(0) });

export type ContractInputError =
  | "too_large"
  | "dates_too_large"
  | "end_before_start"
  | "too_many_installments"
  | "installment_too_large"
  | "sum_mismatch";

/**
 * What zod does not express (spec §3.3, §5.2): the ceilings, the dates' order and, to the cent, Σ installments = the
 * current value (the original + `deltaCents`, the amendments' sum: 0 in 8a). The server runs it again under the lock,
 * with the delta read there; nothing is ever adjusted.
 */
export function checkContractInput(
  v: { originalCents: number; startDate: string; endDate: string; installments: readonly { amountCents: number }[] },
  deltaCents = 0,
): ContractInputError | null {
  if (v.originalCents > CONTRACT_VALUE_MAX_CENTS) return "too_large";
  if (v.originalCents > CONTRACT_DATES_VALUE_MAX_CENTS) return "dates_too_large";
  if (v.startDate && v.endDate && v.endDate < v.startDate) return "end_before_start";
  if (v.installments.length > FINANCE_INSTALLMENTS_MAX) return "too_many_installments";
  if (v.installments.some((i) => i.amountCents > FINANCE_AMOUNT_MAX_CENTS)) return "installment_too_large";
  if (sumCents(v.installments.map((i) => i.amountCents)) !== v.originalCents + deltaCents) return "sum_mismatch";
  return null;
}

/** "Contrato da obra 0001/26 · parcela 2" (spec §5.4): written once; the number never changes nor is reused. */
export function contractEntryDescription(obraCode: string, installment: number): string {
  return `Contrato da obra ${obraCode} · parcela ${installment}`;
}

/** What a contract's receivable never changes in Finance (spec §6): the contract does. */
export const CONTRACT_ENTRY_LOCKED = ["type", "amount", "dueDate", "obraId", "activityId"] as const;
type Locked = (typeof CONTRACT_ENTRY_LOCKED)[number];

export type ContractEntryFields = {
  type: "INCOME" | "EXPENSE";
  amountCents: number;
  dueDay: string;
  obraId: string | null;
  activityId: string | null;
};

/** updateEntry on a contract's receivable: "contract" when the form changes a locked field, compared with what is
 *  stored (the amount in cents, the date as AAAA-MM-DD). */
export function contractEntryRefusal(stored: ContractEntryFields, sent: ContractEntryFields): "contract" | null {
  const same =
    stored.type === sent.type &&
    stored.amountCents === sent.amountCents &&
    stored.dueDay === sent.dueDay &&
    stored.obraId === sent.obraId &&
    stored.activityId === sent.activityId;
  return same ? null : "contract";
}

/** The write of a contract's receivable edited in Finance: only the free fields, never the locked ones, so a change the
 *  contract made between the read and the write is never undone. */
export function contractEntryFreeData<T extends Record<string, unknown>>(data: T): Omit<T, Locked> {
  const out: Record<string, unknown> = { ...data };
  for (const key of CONTRACT_ENTRY_LOCKED) delete out[key];
  return out as Omit<T, Locked>;
}
```

  Run: `npm run check:contratos` — Expected: `✅ Contratos: 8 checks passed.`

- [ ] **Step 4: o schema e a migration local.** Em `prisma/schema.prisma`, escrito à mão (sem `prisma format`):
  - `model Obra`, depois de `purchaseRequests PurchaseRequest[]`: `contract ObraContract?`
  - `model Proposal`, depois de `attachments ProposalAttachment[]`: `obraContract ObraContract?`
  - `model ObraActivity`, depois de `purchaseRequests PurchaseRequest[]`: `measurementLines ObraMeasurementLine[]`
  - `model FinanceEntry`, depois de `activityId String?` (com o comentário), e o índice depois de
    `@@index([organizationId, activityId])`:

```prisma
  /// The client's contract this receivable belongs to (Obras etapa 5, spec §3.1): set only when the contract creates
  /// the entry, never changed. Only the id, no FK between modules; the installment's financeEntryId says which one owns
  /// it (§3.2). With it, Finance never changes the type, amount, due date, obra or activity, nor deletes it (§6).
  obraContractId     String?
```

    e `@@index([organizationId, obraContractId])`.
  - Depois do `model ObraFile` (antes do bloco do RDO):

```prisma
// ---------------------------------------------------------------------------
// Obras etapa 5: the client's contract (spec docs/superpowers/specs/2026-12-22-obras-contratos-design.md). One per
// obra; by dates (8a) or by measurement (8c); amendments (8b). Every write takes the contract's lock
// (src/lib/obras/contract.ts) and bumps `version`.
// ---------------------------------------------------------------------------

enum ObraContractKind {
  DATES
  MEASUREMENT
}

enum ObraMeasurementStatus {
  DRAFT
  CLOSED
}

/// The client's contract of an obra (the revenue). RESTRICT to the obra (an obra is archived, never deleted); SetNull to
/// the proposal (the CRM deletes proposals), unique: one proposal serves one contract (P8). The obra's contractValue is
/// derived from it (§4.2). `installmentSeq` is the last installment number given: a removed number is never reused.
model ObraContract {
  id             String           @id @default(cuid())
  organizationId String
  obraId         String           @unique
  kind           ObraContractKind
  signedAt       DateTime?        @db.Date
  startDate      DateTime?        @db.Date
  endDate        DateTime?        @db.Date
  originalValue  Decimal          @db.Decimal(14, 2)
  proposalId     String?          @unique
  /// By measurement only (8c): the measurement's due date = its cutoff + this many days (0 to 365).
  paymentDays    Int?
  notes          String?
  version        Int              @default(0)
  installmentSeq Int              @default(0)
  createdById    String?
  createdAt      DateTime         @default(now())
  updatedAt      DateTime         @updatedAt

  obra         Obra                      @relation(fields: [obraId], references: [id], onDelete: Restrict)
  proposal     Proposal?                 @relation(fields: [proposalId], references: [id], onDelete: SetNull)
  amendments   ObraContractAmendment[]
  installments ObraContractInstallment[]
  measurements ObraMeasurement[]

  @@map("obra_contracts")
}

/// An amendment (8b): value and/or term, valid at once. Never edited nor deleted alone: a mistake is another amendment.
model ObraContractAmendment {
  id             String    @id @default(cuid())
  organizationId String
  contractId     String
  number         Int
  date           DateTime  @db.Date
  reason         String
  valueDelta     Decimal   @default(0) @db.Decimal(14, 2)
  newEndDate     DateTime? @db.Date
  obraEndUpdated Boolean   @default(false)
  createdById    String?
  createdAt      DateTime  @default(now())

  contract     ObraContract              @relation(fields: [contractId], references: [id], onDelete: Cascade)
  installments ObraContractInstallment[]

  @@unique([contractId, number])
  @@map("obra_contract_amendments")
}

/// An installment of a contract by dates. amendmentId null = the original contract's. CASCADE to the amendment, not
/// RESTRICT: an amendment only goes with its contract, and a RESTRICT could fire midway through the cascade.
/// financeEntryId is the receivable (only the id, no FK between modules): the source of truth of which entry it owns.
model ObraContractInstallment {
  id             String   @id @default(cuid())
  organizationId String
  contractId     String
  amendmentId    String?
  number         Int
  dueDate        DateTime @db.Date
  amount         Decimal  @db.Decimal(12, 2)
  financeEntryId String?  @unique
  createdAt      DateTime @default(now())
  updatedAt      DateTime @updatedAt

  contract  ObraContract           @relation(fields: [contractId], references: [id], onDelete: Cascade)
  amendment ObraContractAmendment? @relation(fields: [amendmentId], references: [id], onDelete: Cascade)

  @@unique([contractId, number])
  @@index([amendmentId])
  @@map("obra_contract_installments")
}

/// A measurement (8c): one DRAFT per contract at a time (checked under the lock), CLOSED with its receivable.
model ObraMeasurement {
  id             String                @id @default(cuid())
  organizationId String
  contractId     String
  number         Int
  cutoffDate     DateTime              @db.Date
  status         ObraMeasurementStatus @default(DRAFT)
  total          Decimal               @default(0) @db.Decimal(12, 2)
  dueDate        DateTime?             @db.Date
  financeEntryId String?               @unique
  closedAt       DateTime?
  closedById     String?
  createdAt      DateTime              @default(now())
  updatedAt      DateTime              @updatedAt

  contract ObraContract          @relation(fields: [contractId], references: [id], onDelete: Cascade)
  lines    ObraMeasurementLine[]

  @@unique([contractId, number])
  @@map("obra_measurements")
}

/// A line of a measurement (8c): one activity. RESTRICT to the activity: a measured activity is never deleted (the
/// replaceObraSchedule and deleteActivity refusals come in 8c; the FK is the database's defense).
model ObraMeasurementLine {
  id             String  @id @default(cuid())
  organizationId String
  measurementId  String
  activityId     String
  share          Decimal @db.Decimal(14, 2)
  prevPercent    Int
  percent        Int
  amount         Decimal @db.Decimal(12, 2)
  adjusted       Boolean @default(false)

  measurement ObraMeasurement @relation(fields: [measurementId], references: [id], onDelete: Cascade)
  activity    ObraActivity    @relation(fields: [activityId], references: [id], onDelete: Restrict)

  @@unique([measurementId, activityId])
  @@index([organizationId, activityId])
  @@map("obra_measurement_lines")
}
```

  E em `src/lib/tenant-models.ts`, depois de `"BudgetInputPrice",`:

```ts
  // Obras etapa 5: the client's contract, its amendments, installments, measurements and their lines (spec §3).
  "ObraContract",
  "ObraContractAmendment",
  "ObraContractInstallment",
  "ObraMeasurement",
  "ObraMeasurementLine",
```

  Run: `npm run db:migrate -- --name obras_contratos` (se acusar drift e pedir reset: **parar** e avisar; nunca
  resetar). Conferir a migration:

```bash
M=$(ls -d prisma/migrations/*_obras_contratos)/migration.sql
grep -cE '^CREATE TYPE' "$M"           # 2
grep -cE '^CREATE TABLE' "$M"          # 5
grep -cE '^CREATE (UNIQUE )?INDEX' "$M" # 11
grep -cE 'ADD CONSTRAINT .* FOREIGN KEY' "$M" # 8
grep -E '^ALTER TABLE "finance_entries"' "$M" # só o ADD COLUMN "obraContractId" TEXT
grep -nE 'DROP|ALTER COLUMN|RENAME|DELETE|UPDATE' "$M" # nada
```

  Os 11 índices: `obra_contracts` (`obraId` e `proposalId`, únicos), `obra_contract_amendments` (`contractId, number`),
  `obra_contract_installments` (`contractId, number`; `financeEntryId`; `amendmentId`), `obra_measurements`
  (`contractId, number`; `financeEntryId`), `obra_measurement_lines` (`measurementId, activityId`; `organizationId,
  activityId`) e `finance_entries` (`organizationId, obraContractId`). As 8 FKs: obra RESTRICT, proposta SET NULL,
  aditivo → contrato CASCADE, parcela → contrato CASCADE, parcela → aditivo CASCADE, medição → contrato CASCADE,
  linha → medição CASCADE, linha → atividade RESTRICT. **Qualquer outra instrução: parar e avisar.**

- [ ] **Step 5: os arquivos de produção (fora do repositório)**

  `$S/8a/producao/0-passo0.sql`:

```sql
-- Obras 8a (contratos), passo 0. Num editor VAZIO do SQL Editor. Só lê.
-- Resultado esperado, numa linha: 1 | 1 | 1 | 1 | 0 | 0 | 0 | <número de lançamentos>
-- lancamentos: anote o número. Qualquer outro resultado: PARAR e avisar.
SELECT
  (SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'obras') AS obras,
  (SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'finance_entries') AS lancamentos_tabela,
  (SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'proposals') AS propostas,
  (SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'obra_activities') AS atividades,
  (SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_name IN
    ('obra_contracts', 'obra_contract_amendments', 'obra_contract_installments', 'obra_measurements',
     'obra_measurement_lines')) AS tabelas_novas,
  (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'finance_entries'
    AND column_name = 'obraContractId') AS coluna_contrato,
  (SELECT count(*) FROM pg_type WHERE typname IN ('ObraContractKind', 'ObraMeasurementStatus')) AS enums,
  (SELECT count(*) FROM finance_entries) AS lancamentos;
```

  `$S/8a/producao/1-migration.sql`: `BEGIN;`, o `migration.sql` do Step 4 sem mudança e `COMMIT;`:

```bash
P="$S/8a/producao"; mkdir -p "$P"
M=$(ls -d prisma/migrations/*_obras_contratos)/migration.sql
{ echo "-- Obras 8a (contratos). Num editor VAZIO, o arquivo inteiro. Cria 2 tipos, 5 tabelas novas (vazias), 1 coluna"
  echo "-- nula em finance_entries, 11 índices e 8 FKs. Não apaga nem muda dado nenhum."
  echo "BEGIN;"; cat "$M"; echo; echo "COMMIT;"; } > "$P/1-migration.sql"
diff <(sed '1,3d;$d' "$P/1-migration.sql" | sed '$d') "$M" && echo "igual ao do repositório"
```

  `$S/8a/producao/2-conferencia.sql` (o `confdeltype` no `pg_constraint`: `r` = RESTRICT, `n` = SET NULL, `c` =
  CASCADE):

```sql
-- Obras 8a (contratos), conferência. Só lê.
-- Esperado: 1 | 1 | 1 | 1 | 5 | 1 | 2 | <o número do passo 0> | 0 | 1 | r | n | c | c | c | c | c | r
SELECT
  (SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'obras') AS obras,
  (SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'finance_entries') AS lancamentos_tabela,
  (SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'proposals') AS propostas,
  (SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'obra_activities') AS atividades,
  (SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_name IN
    ('obra_contracts', 'obra_contract_amendments', 'obra_contract_installments', 'obra_measurements',
     'obra_measurement_lines')) AS tabelas_novas,
  (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'finance_entries'
    AND column_name = 'obraContractId') AS coluna_contrato,
  (SELECT count(*) FROM pg_type WHERE typname IN ('ObraContractKind', 'ObraMeasurementStatus')) AS enums,
  (SELECT count(*) FROM finance_entries) AS lancamentos,
  (SELECT count(*) FROM finance_entries WHERE "obraContractId" IS NOT NULL) AS contas_de_contrato,
  (SELECT count(*) FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'finance_entries'
    AND indexname = 'finance_entries_organizationId_obraContractId_idx') AS indice_lancamentos,
  (SELECT confdeltype FROM pg_constraint WHERE conname = 'obra_contracts_obraId_fkey') AS fk_obra,
  (SELECT confdeltype FROM pg_constraint WHERE conname = 'obra_contracts_proposalId_fkey') AS fk_proposta,
  (SELECT confdeltype FROM pg_constraint WHERE conname = 'obra_contract_amendments_contractId_fkey') AS fk_aditivo,
  (SELECT confdeltype FROM pg_constraint WHERE conname = 'obra_contract_installments_contractId_fkey') AS fk_parcela,
  (SELECT confdeltype FROM pg_constraint WHERE conname = 'obra_contract_installments_amendmentId_fkey') AS fk_parcela_aditivo,
  (SELECT confdeltype FROM pg_constraint WHERE conname = 'obra_measurements_contractId_fkey') AS fk_medicao,
  (SELECT confdeltype FROM pg_constraint WHERE conname = 'obra_measurement_lines_measurementId_fkey') AS fk_linha,
  (SELECT confdeltype FROM pg_constraint WHERE conname = 'obra_measurement_lines_activityId_fkey') AS fk_linha_atividade;
```

  O `diff` tem de imprimir "igual ao do repositório", e os nomes das 8 FKs e do índice são conferidos contra o
  `migration.sql` gerado (um nome diferente: corrigir a conferência antes do relatório). Na hora do merge, os três vão
  ao responsável pelo caminho completo (nunca colados no chat). **A janela** (a migration antes do merge, o código
  velho no ar): o código velho não conhece as tabelas nem a coluna; um lançamento criado nessa janela nasce com NULL.
  Ao contrário (o código novo sem a migration), a página da obra e o Financeiro quebram ao ler a coluna: por isso,
  antes do merge.

- [ ] **Step 6: as limpezas** (P12; as FKs RESTRICT do contrato para a obra e da linha para a atividade).
  - `scripts/check-orcamentos-db.ts`, no `wipe`, antes de `await prisma.purchaseOrder.deleteMany({ where });`:

```ts
  // The client's contracts first (Obras 8a): a contract holds its obra and a measurement line its activity (both
  // RESTRICT); amendments, installments, measurements and lines go in cascade.
  await prisma.obraContract.deleteMany({ where });
```

  - `scripts/check-isolation.ts`, no `finally`, antes do `prisma.obraActivity.updateMany` (o que corta o `parentId`):

```ts
    // The client's contracts before the schedule and the obra (Obras 8a): a contract holds its obra and a measurement
    // line its activity (both RESTRICT); amendments, installments, measurements and lines go in cascade.
    await prisma.obraContract.deleteMany({
      where: { organizationId: { in: created.orgs } },
    });
```

  - `scripts/measure-budget.ts`, no `cleanup`, antes de `await prisma.obraActivity.updateMany(...)`:
    `await prisma.obraContract.deleteMany({ where });`, com o comentário do 7e ajustado para "The contracts first
    (Obras 8a: RESTRICT to the obra), then the schedule (the parent link cut first), then the obra." O cabeçalho do
    arquivo, na frase "A run that is killed leaves it behind", ganha "its contracts first".
  - O cabeçalho de `check-orcamentos-db.ts` ("delete by hand ... their obras first") ganha "their contracts first".

- [ ] **Step 7: os itens 30 e 31 do `check:isolation`**, depois do item 29 (antes do `console.log` final):

```ts
    // 30) The client's contract (Obras etapa 5) is tenant-scoped: the contract, its amendments, installments,
    // measurements and their lines.
    const contractA = await prisma.obraContract.create({
      data: { organizationId: orgA.id, obraId: obraA.id, kind: "DATES", originalValue: "1000.00" },
    });
    const amendmentA = await prisma.obraContractAmendment.create({
      data: {
        organizationId: orgA.id,
        contractId: contractA.id,
        number: 1,
        date: new Date("2026-12-10T00:00:00Z"),
        reason: "Prazo",
      },
    });
    await prisma.obraContractInstallment.create({
      data: {
        organizationId: orgA.id,
        contractId: contractA.id,
        amendmentId: amendmentA.id,
        number: 1,
        dueDate: new Date("2026-12-20T00:00:00Z"),
        amount: "1000.00",
      },
    });
    const measurementA = await prisma.obraMeasurement.create({
      data: { organizationId: orgA.id, contractId: contractA.id, number: 1, cutoffDate: new Date("2026-12-15T00:00:00Z") },
    });
    await prisma.obraMeasurementLine.create({
      data: {
        organizationId: orgA.id,
        measurementId: measurementA.id,
        activityId: leafA.id,
        share: "1000.00",
        prevPercent: 0,
        percent: 40,
        amount: "400.00",
      },
    });
    const contractRowsB = await Promise.all([
      prisma.obraContract.count({ where: { organizationId: orgB.id } }),
      prisma.obraContractAmendment.count({ where: { organizationId: orgB.id } }),
      prisma.obraContractInstallment.count({ where: { organizationId: orgB.id } }),
      prisma.obraMeasurement.count({ where: { organizationId: orgB.id } }),
      prisma.obraMeasurementLine.count({ where: { organizationId: orgB.id } }),
    ]);
    assert(
      contractRowsB.every((n) => n === 0),
      "contracts, amendments, installments, measurements and lines scoped to org B exclude org A's",
    );
    const wrongContract = await prisma.obraContract.updateMany({
      where: { id: contractA.id, organizationId: orgB.id },
      data: { version: { increment: 1 } },
    });
    assert(wrongContract.count === 0, "editing org A's contract with org B filter affects 0 rows");
    const wrongInstallments = await prisma.obraContractInstallment.updateMany({
      where: { contractId: contractA.id, organizationId: orgB.id },
      data: { amount: "1.00" },
    });
    assert(wrongInstallments.count === 0, "editing org A's installments with org B filter affects 0 rows");

    // 31) A receivable of org A's contract is not counted with org B's filter (obraContractId is only the id).
    await prisma.financeEntry.create({
      data: {
        organizationId: orgA.id,
        type: "INCOME",
        description: "Contrato da obra 0001/26 · parcela 1",
        amount: "1000.00",
        dueDate: new Date("2026-12-20T00:00:00Z"),
        obraId: obraA.id,
        obraContractId: contractA.id,
      },
    });
    const contractEntriesB = await prisma.financeEntry.count({
      where: { organizationId: orgB.id, obraContractId: contractA.id },
    });
    assert(contractEntriesB === 0, "org A's contract receivables counted with org B filter: 0");
```

- [ ] **Step 8: o CI, o README e o guia 06.**
  - `.github/workflows/ci.yml`, depois do passo "Orcamentos (leitura do SINAPI)" (o comentário de cima passa a dizer
    "as partes puras de Obras, do Painel, dos Orcamentos e dos Contratos"):

```yaml
      - name: Contratos da obra (partes puras)
        run: npm run check:contratos
```

  - `README.md` §8, um bloco novo depois do bloco do 7e (o que começa em "**Antes do merge da branch
    `feature/orcamentos-7e`**"), com o carimbo real:

```markdown
**Antes do merge da branch `feature/obras-contratos-8a` (Obras, etapa 5, PR 8a: o contrato do cliente por data):**
- Passo 0, num editor vazio do SQL Editor, o arquivo `0-passo0.sql`. Tem de dar `1 | 1 | 1 | 1 | 0 | 0 | 0 |
  <lançamentos>`; anote os lançamentos. Outra coisa: parar.
- O arquivo `1-migration.sql`, num editor vazio: é `BEGIN;`, o
  `prisma/migrations/<carimbo>_obras_contratos/migration.sql` inteiro e `COMMIT;`. Cria os tipos
  `ObraContractKind` e `ObraMeasurementStatus`, as tabelas `obra_contracts`, `obra_contract_amendments`,
  `obra_contract_installments`, `obra_measurements` e `obra_measurement_lines` (vazias) e a coluna
  `finance_entries.obraContractId` (nula, com índice). Não apaga nem muda dado.
- Conferir com o `2-conferencia.sql`: `1 | 1 | 1 | 1 | 5 | 1 | 2 | <os mesmos lançamentos> | 0 | 1 | r | n | c | c |
  c | c | c | r`. Depois, o label `migration-aplicada` no PR.
- **Não** use `migrate deploy`. O `migrate resolve` é opcional (só registro).
- **Antes do merge, sem falta:** o código novo lê a coluna e as tabelas novas; sem elas, a obra e o Financeiro
  quebram. O código de hoje convive com a migration (não as conhece).
```

  - guia 06: na lista do CI (linhas 14–15), `check:orcamentos` → `check:contratos` → `check:obras-geo`; na frase
    seguinte, "desde o 7b-2 de Orçamentos o `check:orcamentos`" ganha ", desde o 8a de Obras o `check:contratos`"; e
    "Os cinco últimos" → "Os seis últimos". As duas listas do fim do guia (linhas ~1050 e ~1068) ganham o
    `check:contratos` depois do `check:orcamentos`. Um parágrafo novo depois do do `check:orcamentos` (o que começa em
    "`npm run check:orcamentos` testa sem banco"):

```markdown
`npm run check:contratos` testa sem banco as regras do contrato do cliente da obra (`src/lib/obras/contract-rules.ts`,
etapa 5 de Obras): os centavos exatos, o "Dividir em N" (a sobra na última parcela; a data no último dia do mês quando
ele não tem o dia da primeira), a conferência da entrada (os tetos, o teto do contrato por data, a ordem das datas e a
soma das parcelas ao centavo), o zod (só "por data" no 8a) e a decisão da trava no Financeiro (o que a conta do contrato
pode mudar). Roda no CI. Quando falha, a mensagem diz qual regra (P1–P8) e com quais números.
```

- [ ] **Step 9: as validações** (o Postgres local com a migration; `check:isolation` com os itens 30 e 31;
  `check:contratos` 8; `check:orcamentos:db` 88); commit "[Obras] - Cria as tabelas do contrato e as regras puras";
  o hash, a saída da migration (as contagens do Step 4) e o `diff` ao auditor.

- [ ] **Mutações da Task 1** (cada uma sozinha, desfeita; a tabela vai ao auditor com o caso que cai):

  | # | Mutação | Cai |
  |---|---|---|
  | M1 | a sobra na primeira parcela (`i === 0`) | P3 |
  | M2 | `addMonthsClamped` sem o `Math.min(d, last)` (com `Date.UTC(year, month, d)`) | P2 |
  | M3 | o teto Q6 com `>=` | P4 (o contrato no teto) |
  | M4 | tirar `"amount"` de `CONTRACT_ENTRY_LOCKED` | P8 |
  | M5 | `kind: z.literal("DATES")` → `z.enum(["DATES", "MEASUREMENT"])` | P5 (P10) |
  | M6 | tirar a conferência da soma | P4 |
  | M7 | tirar `"ObraContract"` de `TENANT_MODELS` | `check:isolation` (`checkTenantModels`) |
  | M8 | tirar o `obraContract.deleteMany` do `finally` do `check:isolation` | `check:isolation` (a FK RESTRICT na limpeza) |

### Task 2: as escritas no servidor

**Files:**
- Create: `src/lib/obras/contract.ts`, `src/lib/obras/obra-update.ts`, `src/lib/finance/delete-entry.ts`,
  `scripts/check-contratos-db.ts`, `scripts/measure-contracts.ts`
- Modify: `src/app/actions/obras.ts`, `src/lib/budget/obra.ts`, `src/app/actions/finance.ts`, `src/config/audit.ts`,
  `scripts/check-orcamentos-db.ts`, `package.json`, `docs/guia/03-multi-tenancy.md`, `docs/guia/06-antes-de-commitar.md`

**Interfaces:**
- Consumes: tudo de `contract-rules.ts` (Task 1).
- Produces (`src/lib/obras/contract.ts`): `lockObraContract(tx, organizationId, obraId): Promise<void>`;
  `type ContractError`; `type ContractResult = { ok: true } | { ok: false; error: ContractError }`;
  `type ContractActor = { userId: string | null; finance: boolean; crm: boolean }`;
  `type ContractHooks = { afterRead?: () => Promise<void> }`;
  `createContract(organizationId, obraId: unknown, input: unknown, actor, hooks?)`,
  `updateContract(organizationId, obraId: unknown, input: unknown, actor, hooks?)`,
  `deleteContract(organizationId, obraId: unknown, version: unknown, hooks?)`,
  `postContractEntries(organizationId, obraId: unknown, version: unknown, actor)`, todas `Promise<ContractResult>`.
- Produces: `updateObraRow(organizationId, obraId, data: ObraRowWrite): Promise<"ok" | "not_found" | "has_contract">`;
  `deleteFinanceEntry(organizationId, id): Promise<"ok" | "contract">`.

- [ ] **Step 1: os casos (que falham)**, `scripts/check-contratos-db.ts`:

```ts
/**
 * Database check of the client's contract (Obras etapa 5, plan 8a): what only the real Postgres proves. The contract by
 * dates (src/lib/obras/contract.ts): create, edit, delete and "Lançar no Financeiro" against real transactions, the
 * coherence between installment and receivable after each step (spec §3.2), Finance active and DORMANT, the double
 * click, the receipt in the middle and the proposal taken at the same time; the obra's edit under the contract's lock
 * (src/lib/obras/obra-update.ts); the Finance lock on deleting (src/lib/finance/delete-entry.ts). The 7e refusal
 * (budgetToObra) lives in check:orcamentos:db, with its budget helpers.
 *
 * Creates two companies (`CONTRATOS-DB-A/B-<stamp>`) and ALWAYS deletes them with all they hold, even when a check
 * fails. A run that is killed leaves them behind: delete by hand the organizations whose `slug` starts with
 * `contratos-db-` (their contracts first, then the finance entries, proposals, obras, contacts and companies).
 *
 * Run: npm run check:contratos:db   (local only: the local Postgres up and a valid .env)
 */
import assert from "node:assert/strict";
import { PrismaClient, type Prisma } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { assertLocalDatabase } from "./lib/local-db";
import {
  createContract,
  deleteContract,
  postContractEntries,
  updateContract,
  type ContractActor,
} from "@/lib/obras/contract";
import { updateObraRow } from "@/lib/obras/obra-update";
import { deleteFinanceEntry } from "@/lib/finance/delete-entry";
import { splitInstallments } from "@/lib/obras/contract-rules";

const connectionString = process.env.DATABASE_URL;
assertLocalDatabase("check:contratos:db", connectionString);
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });

const stamp = Date.now().toString(36);
const ctx = { orgA: "", orgB: "" };
const FIN: ContractActor = { userId: null, finance: true, crm: true };
const NOFIN: ContractActor = { ...FIN, finance: false };
let seq = 0;

function deferred() {
  let resolve: () => void = () => {};
  const promise = new Promise<void>((r) => (resolve = r));
  return { promise, resolve };
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Whether a promise is still pending after `ms`. */
async function stillPending(p: Promise<unknown>, ms = 400): Promise<boolean> {
  let settled = false;
  p.then(
    () => (settled = true),
    () => (settled = true),
  );
  await sleep(ms);
  return !settled;
}
const day = (d: Date) => d.toISOString().slice(0, 10);

async function newObra(org: string, data: Partial<Prisma.ObraUncheckedCreateInput> = {}) {
  seq++;
  return prisma.obra.create({
    data: { organizationId: org, code: `${String(seq).padStart(4, "0")}/26`, name: `Obra ${seq}`, ...data },
    select: { id: true, code: true },
  });
}

/** A create input by dates: `n` installments of `total` cents, monthly from `first`. */
function dates(totalCents: number, n: number, extra: Record<string, unknown> = {}, first = "2027-01-31") {
  return {
    kind: "DATES",
    signedAt: "",
    startDate: "2027-01-01",
    endDate: "2027-12-31",
    originalCents: totalCents,
    notes: "",
    proposalId: null,
    installments: splitInstallments(totalCents, n, first, 1),
    ...extra,
  };
}

async function contractOf(org: string, obraId: string) {
  return prisma.obraContract.findFirstOrThrow({
    where: { organizationId: org, obraId },
    select: { id: true, version: true, installmentSeq: true, originalValue: true },
  });
}
async function rowsOf(org: string, contractId: string) {
  return prisma.obraContractInstallment.findMany({ where: { organizationId: org, contractId }, orderBy: { number: "asc" } });
}
/** What is stored, as the edit form sends it: every installment with its id, and the version read. */
async function current(org: string, obraId: string) {
  const contract = await contractOf(org, obraId);
  const rows = await rowsOf(org, contract.id);
  const input = {
    kind: "DATES" as const,
    signedAt: "",
    startDate: "2027-01-01",
    endDate: "2027-12-31",
    originalCents: Math.round(Number(contract.originalValue) * 100),
    notes: "",
    version: contract.version,
    installments: rows.map((r) => ({
      id: r.id as string | undefined,
      dueDate: day(r.dueDate),
      amountCents: Math.round(Number(r.amount) * 100),
    })),
  };
  return { contract, rows, input };
}
/** Spec §3.2: every installment's receivable has this contract, the obra, INCOME, its amount and due date; every
 *  receivable of the contract is pointed at by exactly one installment. */
async function coherent(org: string, contractId: string) {
  const c = await prisma.obraContract.findFirstOrThrow({ where: { id: contractId, organizationId: org }, select: { obraId: true } });
  const rows = await rowsOf(org, contractId);
  const entries = await prisma.financeEntry.findMany({ where: { organizationId: org, obraContractId: contractId } });
  const byId = new Map(entries.map((e) => [e.id, e]));
  for (const r of rows) {
    if (!r.financeEntryId) continue;
    const e = byId.get(r.financeEntryId);
    assert.ok(e, `installment ${r.number}: its receivable carries the contract`);
    assert.equal(e.obraId, c.obraId, `installment ${r.number}: the obra`);
    assert.equal(e.type, "INCOME");
    assert.equal(e.amount.toFixed(2), r.amount.toFixed(2), `installment ${r.number}: the amount`);
    assert.equal(e.dueDate.toISOString(), r.dueDate.toISOString(), `installment ${r.number}: the due date`);
  }
  const pointed = rows.flatMap((r) => (r.financeEntryId ? [r.financeEntryId] : []));
  assert.equal(new Set(pointed).size, pointed.length, "no receivable pointed at twice");
  assert.deepEqual(entries.map((e) => e.id).sort(), [...pointed].sort(), "every receivable pointed at by one installment");
}
async function settle(id: string, settled = true) {
  await prisma.financeEntry.updateMany({
    where: { id },
    data: { status: settled ? "SETTLED" : "PENDING", settledAt: settled ? new Date() : null },
  });
}
/** Holds the contract's lock (src/lib/obras/contract.ts) in a transaction of this script's own client until release. */
async function holdingContractLock(org: string, obraId: string) {
  const taken = deferred();
  const release = deferred();
  const done = prisma.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtext(${`obra_contract:${org}:${obraId}`}))`;
      taken.resolve();
      await release.promise;
    },
    { timeout: 20_000 },
  );
  await Promise.race([taken.promise, done]);
  return { release: release.resolve, done };
}

const cases: { name: string; fn: () => Promise<void> }[] = [];
const check = (name: string, fn: () => Promise<void>) => cases.push({ name, fn });

check("C1 create by dates with Finance: the installments, the coherent receivables, the obra's value and client", async () => {
  const company = await prisma.company.create({ data: { organizationId: ctx.orgA, name: "Cliente C1" }, select: { id: true } });
  const o = await newObra(ctx.orgA, { companyId: company.id });
  assert.deepEqual(await createContract(ctx.orgA, o.id, dates(10_000, 3), FIN), { ok: true });
  const c = await contractOf(ctx.orgA, o.id);
  assert.equal(c.installmentSeq, 3);
  assert.equal(c.version, 0);
  assert.deepEqual(
    (await rowsOf(ctx.orgA, c.id)).map((r) => [r.number, day(r.dueDate), r.amount.toFixed(2)]),
    [
      [1, "2027-01-31", "33.33"],
      [2, "2027-02-28", "33.33"],
      [3, "2027-03-31", "33.34"],
    ],
  );
  await coherent(ctx.orgA, c.id);
  const entries = await prisma.financeEntry.findMany({
    where: { organizationId: ctx.orgA, obraContractId: c.id },
    orderBy: { dueDate: "asc" },
  });
  assert.deepEqual(
    entries.map((e) => [e.description, e.status, e.companyId, e.contactId, e.opportunityId, e.activityId, e.categoryId, e.method, e.installmentGroupId]),
    [1, 2, 3].map((n) => [`Contrato da obra ${o.code} · parcela ${n}`, "PENDING", company.id, null, null, null, null, null, null]),
  );
  assert.equal(entries[0].dueDate.toISOString(), "2027-01-31T00:00:00.000Z", "the due date at UTC midnight");
  const obra = await prisma.obra.findFirstOrThrow({ where: { id: o.id }, select: { contractValue: true } });
  assert.equal(obra.contractValue?.toFixed(2), "100.00");
});

check("C2 without Finance: no receivable; 'Lançar no Financeiro' creates them once; stale and no_finance", async () => {
  const o = await newObra(ctx.orgA);
  assert.deepEqual(await createContract(ctx.orgA, o.id, dates(30_000, 3), NOFIN), { ok: true });
  const c = await contractOf(ctx.orgA, o.id);
  assert.equal(await prisma.financeEntry.count({ where: { obraContractId: c.id } }), 0);
  assert.ok((await rowsOf(ctx.orgA, c.id)).every((r) => r.financeEntryId === null));
  assert.deepEqual(await postContractEntries(ctx.orgA, o.id, c.version, NOFIN), { ok: false, error: "no_finance" });
  assert.deepEqual(await postContractEntries(ctx.orgA, o.id, c.version, FIN), { ok: true });
  assert.equal(await prisma.financeEntry.count({ where: { obraContractId: c.id } }), 3);
  await coherent(ctx.orgA, c.id);
  const v = (await contractOf(ctx.orgA, o.id)).version;
  assert.equal(v, c.version + 1);
  assert.deepEqual(await postContractEntries(ctx.orgA, o.id, v, FIN), { ok: true }, "nothing left: nothing new");
  assert.equal(await prisma.financeEntry.count({ where: { obraContractId: c.id } }), 3);
  assert.deepEqual(await postContractEntries(ctx.orgA, o.id, c.version, FIN), { ok: false, error: "stale" });
});

check("C3 double click on 'Criar contrato': the second waits for the lock and gets exists; one set of receivables", async () => {
  const o = await newObra(ctx.orgA);
  const reached = deferred();
  const gate = deferred();
  const first = createContract(ctx.orgA, o.id, dates(20_000, 2), FIN, {
    afterRead: async () => {
      reached.resolve();
      await gate.promise;
    },
  });
  await reached.promise;
  const second = createContract(ctx.orgA, o.id, dates(20_000, 2), FIN);
  assert.equal(await stillPending(second), true, "the second click waits for the contract's lock");
  gate.resolve();
  assert.deepEqual(await first, { ok: true });
  assert.deepEqual(await second, { ok: false, error: "exists" });
  const c = await contractOf(ctx.orgA, o.id);
  assert.equal(await prisma.financeEntry.count({ where: { obraContractId: c.id } }), 2);
  await coherent(ctx.orgA, c.id);
});

check("C4 edit: the receivable follows, a removed one leaves with its receivable, a new number is never reused, stale", async () => {
  const o = await newObra(ctx.orgA);
  assert.deepEqual(await createContract(ctx.orgA, o.id, dates(30_000, 3), FIN), { ok: true });
  let { input, rows } = await current(ctx.orgA, o.id);
  const wrong = structuredClone(input);
  wrong.installments[0].amountCents = 5_000;
  assert.deepEqual(await updateContract(ctx.orgA, o.id, wrong, FIN), { ok: false, error: "sum_mismatch" });
  const goneEntry = rows[2].financeEntryId!;
  input.installments = [
    { ...input.installments[0], amountCents: 5_000, dueDate: "2027-01-15" },
    input.installments[1],
    { id: undefined, dueDate: "2027-04-30", amountCents: 15_000 },
  ];
  assert.deepEqual(await updateContract(ctx.orgA, o.id, input, FIN), { ok: true });
  ({ input, rows } = await current(ctx.orgA, o.id));
  assert.deepEqual(
    rows.map((r) => [r.number, day(r.dueDate), r.amount.toFixed(2)]),
    [
      [1, "2027-01-15", "50.00"],
      [2, "2027-02-28", "100.00"],
      [4, "2027-04-30", "150.00"],
    ],
    "the new one is number 4: 3 was given before",
  );
  assert.equal(await prisma.financeEntry.count({ where: { id: goneEntry } }), 0, "the removed one's receivable left");
  await coherent(ctx.orgA, (await contractOf(ctx.orgA, o.id)).id);
  const old = input.version;
  input.originalCents = 40_000;
  input.installments.push({ id: undefined, dueDate: "2027-05-31", amountCents: 10_000 });
  assert.deepEqual(await updateContract(ctx.orgA, o.id, input, FIN), { ok: true });
  const after = await current(ctx.orgA, o.id);
  assert.deepEqual(after.rows.map((r) => r.number), [1, 2, 4, 5]);
  assert.equal(after.contract.version, old + 1);
  const obra = await prisma.obra.findFirstOrThrow({ where: { id: o.id }, select: { contractValue: true } });
  assert.equal(obra.contractValue?.toFixed(2), "400.00", "the obra follows the value");
  await coherent(ctx.orgA, after.contract.id);
  assert.deepEqual(await updateContract(ctx.orgA, o.id, { ...after.input, version: old }, FIN), { ok: false, error: "stale" });
});

check("C5 a received installment neither changes nor leaves; the contract with a receipt is not deleted", async () => {
  const o = await newObra(ctx.orgA);
  assert.deepEqual(await createContract(ctx.orgA, o.id, dates(30_000, 3), FIN), { ok: true });
  const { input, rows } = await current(ctx.orgA, o.id);
  await settle(rows[0].financeEntryId!);
  const changed = structuredClone(input);
  changed.installments[0].amountCents = 5_000;
  changed.installments[1].amountCents = 15_000;
  assert.deepEqual(await updateContract(ctx.orgA, o.id, changed, FIN), { ok: false, error: "received" });
  const removed = structuredClone(input);
  removed.installments = [{ ...removed.installments[1], amountCents: 20_000 }, removed.installments[2]];
  assert.deepEqual(await updateContract(ctx.orgA, o.id, removed, FIN), { ok: false, error: "received" });
  const kept = structuredClone(input);
  kept.installments[1].amountCents = 5_000;
  kept.installments[2].amountCents = 15_000;
  assert.deepEqual(await updateContract(ctx.orgA, o.id, kept, FIN), { ok: true });
  const c = await contractOf(ctx.orgA, o.id);
  await coherent(ctx.orgA, c.id);
  assert.deepEqual(await deleteContract(ctx.orgA, o.id, c.version), { ok: false, error: "has_receipts" });
  await settle(rows[0].financeEntryId!, false);
  assert.deepEqual(await deleteContract(ctx.orgA, o.id, c.version), { ok: true });
  assert.equal(await prisma.obraContract.count({ where: { id: c.id } }), 0);
  assert.equal(await prisma.obraContractInstallment.count({ where: { contractId: c.id } }), 0, "the installments in cascade");
  assert.equal(await prisma.financeEntry.count({ where: { obraContractId: c.id } }), 0, "the pending receivables left");
  const obra = await prisma.obra.findFirstOrThrow({ where: { id: o.id }, select: { contractValue: true } });
  assert.equal(obra.contractValue?.toFixed(2), "300.00", "the obra keeps the last value");
});

check("C6 a receipt in the middle (after the reads, before the writes): received, and the whole write undone", async () => {
  const o = await newObra(ctx.orgA);
  assert.deepEqual(await createContract(ctx.orgA, o.id, dates(30_000, 3), FIN), { ok: true });
  const { input, rows } = await current(ctx.orgA, o.id);
  input.installments[0].amountCents = 5_000;
  input.installments[1].amountCents = 15_000;
  const r = await updateContract(ctx.orgA, o.id, input, FIN, { afterRead: () => settle(rows[0].financeEntryId!) });
  assert.deepEqual(r, { ok: false, error: "received" });
  const entry = await prisma.financeEntry.findFirstOrThrow({ where: { id: rows[0].financeEntryId! } });
  assert.equal(entry.amount.toFixed(2), "100.00", "the received receivable keeps its value");
  assert.equal((await contractOf(ctx.orgA, o.id)).version, 0, "the header undone too");
  await settle(rows[0].financeEntryId!, false);
  const d = await deleteContract(ctx.orgA, o.id, 0, { afterRead: () => settle(rows[1].financeEntryId!) });
  assert.deepEqual(d, { ok: false, error: "received" });
  const c = await contractOf(ctx.orgA, o.id);
  assert.equal(await prisma.financeEntry.count({ where: { obraContractId: c.id } }), 3, "nothing deleted");
  await coherent(ctx.orgA, c.id);
});

check("C7 delete refused with an amendment or a closed measurement; a draft measurement goes in cascade; stale", async () => {
  const o = await newObra(ctx.orgA);
  assert.deepEqual(await createContract(ctx.orgA, o.id, dates(10_000, 1), FIN), { ok: true });
  const c = await contractOf(ctx.orgA, o.id);
  assert.deepEqual(await deleteContract(ctx.orgA, o.id, c.version + 1), { ok: false, error: "stale" });
  const amendment = await prisma.obraContractAmendment.create({
    data: { organizationId: ctx.orgA, contractId: c.id, number: 1, date: new Date("2027-02-01T00:00:00Z"), reason: "Prazo" },
  });
  assert.deepEqual(await deleteContract(ctx.orgA, o.id, c.version), { ok: false, error: "has_amendments" });
  await prisma.obraContractAmendment.deleteMany({ where: { id: amendment.id } });
  const m = await prisma.obraMeasurement.create({
    data: { organizationId: ctx.orgA, contractId: c.id, number: 1, cutoffDate: new Date("2027-02-01T00:00:00Z"), status: "CLOSED", total: "10.00" },
  });
  assert.deepEqual(await deleteContract(ctx.orgA, o.id, c.version), { ok: false, error: "has_measurements" });
  await prisma.obraMeasurement.updateMany({ where: { id: m.id }, data: { status: "DRAFT" } });
  assert.deepEqual(await deleteContract(ctx.orgA, o.id, c.version), { ok: true });
  assert.equal(await prisma.obraMeasurement.count({ where: { id: m.id } }), 0, "the draft in cascade");
});

check("C8 an ARCHIVED obra is read-only (closed), a DONE one is not; another company's obra is not found", async () => {
  const archived = await newObra(ctx.orgA, { status: "ARCHIVED" });
  assert.deepEqual(await createContract(ctx.orgA, archived.id, dates(10_000, 1), FIN), { ok: false, error: "closed" });
  const done = await newObra(ctx.orgA, { status: "DONE" });
  assert.deepEqual(await createContract(ctx.orgA, done.id, dates(10_000, 1), FIN), { ok: true });
  const { input } = await current(ctx.orgA, done.id);
  assert.deepEqual(await createContract(ctx.orgB, done.id, dates(10_000, 1), FIN), { ok: false, error: "not_found" });
  assert.deepEqual(await updateContract(ctx.orgB, done.id, input, FIN), { ok: false, error: "not_found" });
  assert.deepEqual(await deleteContract(ctx.orgB, done.id, input.version), { ok: false, error: "not_found" });
  assert.deepEqual(await postContractEntries(ctx.orgB, done.id, input.version, FIN), { ok: false, error: "not_found" });
  assert.equal(await updateObraRow(ctx.orgB, done.id, { name: "x", contractValue: 100 }), "not_found");
  await prisma.obra.updateMany({ where: { id: done.id }, data: { status: "ARCHIVED" } });
  assert.deepEqual(await updateContract(ctx.orgA, done.id, input, FIN), { ok: false, error: "closed" });
  assert.deepEqual(await deleteContract(ctx.orgA, done.id, input.version), { ok: false, error: "closed" });
});

check("C9 the obra's edit (§4.2): has_contract with a different value, nothing written; the same value passes; it waits for the lock", async () => {
  const free = await newObra(ctx.orgA);
  assert.equal(await updateObraRow(ctx.orgA, free.id, { name: "Livre", contractValue: 1234.56 }), "ok");
  let row = await prisma.obra.findFirstOrThrow({ where: { id: free.id }, select: { name: true, contractValue: true } });
  assert.deepEqual([row.name, row.contractValue?.toFixed(2)], ["Livre", "1234.56"]);
  const o = await newObra(ctx.orgA, { contractValue: "50.00" });
  assert.deepEqual(await createContract(ctx.orgA, o.id, dates(20_000, 2), FIN), { ok: true });
  assert.equal(await updateObraRow(ctx.orgA, o.id, { name: "Outro nome", contractValue: 300 }), "has_contract");
  assert.equal(await updateObraRow(ctx.orgA, o.id, { name: "Outro nome", contractValue: null }), "has_contract");
  row = await prisma.obra.findFirstOrThrow({ where: { id: o.id }, select: { name: true, contractValue: true } });
  assert.deepEqual([row.name, row.contractValue?.toFixed(2)], [`Obra ${seq}`, "200.00"], "nothing written");
  assert.equal(await updateObraRow(ctx.orgA, o.id, { name: "Outro nome", contractValue: 200 }), "ok");
  row = await prisma.obra.findFirstOrThrow({ where: { id: o.id }, select: { name: true, contractValue: true } });
  assert.deepEqual([row.name, row.contractValue?.toFixed(2)], ["Outro nome", "200.00"]);
  const held = await holdingContractLock(ctx.orgA, o.id);
  const edit = updateObraRow(ctx.orgA, o.id, { name: "Depois", contractValue: 200 });
  assert.equal(await stillPending(edit), true, "the edit waits for the contract's lock");
  held.release();
  await held.done;
  assert.equal(await edit, "ok");
  assert.deepEqual(await deleteContract(ctx.orgA, o.id, (await contractOf(ctx.orgA, o.id)).version), { ok: true });
  assert.equal(await updateObraRow(ctx.orgA, o.id, { name: "Depois", contractValue: 999 }), "ok", "free again");
});

check("C10 Finance never deletes a contract's receivable; a plain entry goes as before", async () => {
  const o = await newObra(ctx.orgA);
  assert.deepEqual(await createContract(ctx.orgA, o.id, dates(10_000, 1), FIN), { ok: true });
  const [row] = await rowsOf(ctx.orgA, (await contractOf(ctx.orgA, o.id)).id);
  assert.equal(await deleteFinanceEntry(ctx.orgA, row.financeEntryId!), "contract");
  assert.equal(await prisma.financeEntry.count({ where: { id: row.financeEntryId! } }), 1);
  const plain = await prisma.financeEntry.create({
    data: { organizationId: ctx.orgA, type: "EXPENSE", description: "Avulsa", amount: "10.00", dueDate: new Date("2027-01-01T00:00:00Z") },
  });
  assert.equal(await deleteFinanceEntry(ctx.orgA, plain.id), "ok");
  assert.equal(await prisma.financeEntry.count({ where: { id: plain.id } }), 0);
});

check("C11 Finance DORMANT: the existing receivables still follow, a new installment has none; back, only it is posted", async () => {
  const o = await newObra(ctx.orgA);
  assert.deepEqual(await createContract(ctx.orgA, o.id, dates(30_000, 3), FIN), { ok: true });
  const { input } = await current(ctx.orgA, o.id);
  input.installments = [
    { ...input.installments[0], amountCents: 5_000 },
    input.installments[1],
    input.installments[2],
    { id: undefined, dueDate: "2027-04-30", amountCents: 5_000 },
  ];
  assert.deepEqual(await updateContract(ctx.orgA, o.id, input, NOFIN), { ok: true });
  const { rows, contract } = await current(ctx.orgA, o.id);
  const first = await prisma.financeEntry.findFirstOrThrow({ where: { id: rows[0].financeEntryId! } });
  assert.equal(first.amount.toFixed(2), "50.00", "the receivable followed");
  assert.equal(rows[3].financeEntryId, null, "the new installment has none");
  await coherent(ctx.orgA, contract.id);
  assert.deepEqual(await postContractEntries(ctx.orgA, o.id, contract.version, FIN), { ok: true });
  assert.equal(await prisma.financeEntry.count({ where: { obraContractId: contract.id } }), 4);
  await coherent(ctx.orgA, contract.id);
});

check("C12 the proposal: the client only into an obra without one; one contract per proposal; refused; taken at the same time", async () => {
  const company = await prisma.company.create({ data: { organizationId: ctx.orgA, name: "Cliente C12" }, select: { id: true } });
  const contact = await prisma.contact.create({ data: { organizationId: ctx.orgA, name: "Contato C12" }, select: { id: true } });
  const accepted = (data: Partial<Prisma.ProposalUncheckedCreateInput> = {}, org = ctx.orgA) =>
    prisma.proposal.create({
      data: { organizationId: org, title: "Proposta", status: "ACCEPTED", total: "250.00", decidedAt: new Date(), ...data },
      select: { id: true },
    });
  const p = await accepted({ companyId: company.id, contactId: contact.id });
  const bare = await newObra(ctx.orgA);
  assert.deepEqual(await createContract(ctx.orgA, bare.id, dates(25_000, 1, { proposalId: p.id }), FIN), { ok: true });
  const obra = await prisma.obra.findFirstOrThrow({ where: { id: bare.id }, select: { companyId: true, contactId: true } });
  assert.deepEqual(obra, { companyId: company.id, contactId: contact.id }, "the proposal's client");
  const [entry] = await prisma.financeEntry.findMany({ where: { obraContractId: (await contractOf(ctx.orgA, bare.id)).id } });
  assert.deepEqual([entry.companyId, entry.contactId], [company.id, contact.id], "the receivable takes the obra's client now");
  const other = await newObra(ctx.orgA);
  assert.deepEqual(await createContract(ctx.orgA, other.id, dates(25_000, 1, { proposalId: p.id }), FIN), {
    ok: false,
    error: "proposal_invalid",
  });
  const own = await prisma.company.create({ data: { organizationId: ctx.orgA, name: "Cliente da obra" }, select: { id: true } });
  const withClient = await newObra(ctx.orgA, { companyId: own.id });
  const p2 = await accepted({ companyId: company.id });
  assert.deepEqual(await createContract(ctx.orgA, withClient.id, dates(25_000, 1, { proposalId: p2.id }), FIN), { ok: true });
  const kept = await prisma.obra.findFirstOrThrow({ where: { id: withClient.id }, select: { companyId: true, contactId: true } });
  assert.deepEqual(kept, { companyId: own.id, contactId: null }, "never overwritten");
  const draft = await accepted({ status: "DRAFT" });
  const theirs = await accepted({}, ctx.orgB);
  const p3 = await accepted();
  for (const [id, actor] of [
    [draft.id, FIN],
    [theirs.id, FIN],
    [p3.id, { ...FIN, crm: false }],
  ] as const) {
    assert.deepEqual(await createContract(ctx.orgA, other.id, dates(25_000, 1, { proposalId: id }), actor), {
      ok: false,
      error: "proposal_invalid",
    });
  }
  const o1 = await newObra(ctx.orgA);
  const o2 = await newObra(ctx.orgA);
  let inner: unknown = null;
  const r = await createContract(ctx.orgA, o1.id, dates(25_000, 1, { proposalId: p3.id }), FIN, {
    afterRead: async () => {
      inner = await createContract(ctx.orgA, o2.id, dates(25_000, 1, { proposalId: p3.id }), FIN);
    },
  });
  assert.deepEqual(inner, { ok: true });
  assert.deepEqual(r, { ok: false, error: "proposal_taken" });
  assert.equal(await prisma.obraContract.count({ where: { obraId: o1.id } }), 0, "nothing of the loser");
});

async function wipe(orgs: string[]) {
  if (orgs.length === 0) return;
  const where = { organizationId: { in: orgs } };
  // The contracts first (RESTRICT to the obra); the rest of each contract goes in cascade.
  await prisma.obraContract.deleteMany({ where });
  await prisma.financeEntry.deleteMany({ where });
  await prisma.proposal.deleteMany({ where });
  await prisma.obra.deleteMany({ where });
  await prisma.contact.deleteMany({ where });
  await prisma.company.deleteMany({ where });
  await prisma.organization.deleteMany({ where: { id: { in: orgs } } });
}

async function main() {
  try {
    const a = await prisma.organization.create({ data: { name: `CONTRATOS-DB-A-${stamp}`, slug: `contratos-db-a-${stamp}` } });
    const b = await prisma.organization.create({ data: { name: `CONTRATOS-DB-B-${stamp}`, slug: `contratos-db-b-${stamp}` } });
    ctx.orgA = a.id;
    ctx.orgB = b.id;
    for (const c of cases) {
      try {
        await c.fn();
      } catch (e) {
        console.error(`  ✗ ${c.name}`);
        throw e;
      }
      console.log(`  ✓ ${c.name}`);
    }
    console.log(`\n✅ Contratos (database): ${cases.length} checks passed.`);
  } finally {
    await wipe([ctx.orgA, ctx.orgB].filter(Boolean));
  }
}

main()
  .catch((e) => {
    console.error(`\n❌ ${e instanceof Error ? e.message : e}`);
    if (e instanceof Error && e.stack) console.error(e.stack);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
```

  E, no `package.json`, depois de `"check:contratos"`:
  `"check:contratos:db": "tsx --tsconfig scripts/tsconfig.server.json --env-file=.env scripts/check-contratos-db.ts",`.

  O caso do 7e, em `scripts/check-orcamentos-db.ts`, depois do caso "the destination list" (a obra é da oportunidade do
  orçamento, para vir primeiro na lista de destinos, que a Task 3 confere):

```ts
check("7e with the obra's contract (contratos §4.2): setContract refused before anything is written; without the box it goes", async () => {
  const b = await proposalBudget();
  const obra = await rawObra("9301/26", ctx.orgA, { opportunityId: b.links!.opportunity });
  await prisma.obraContract.create({ data: { organizationId: ctx.orgA, obraId: obra.id, kind: "DATES", originalValue: "100.00" } });
  assert.deepEqual(await budgetToObra(ctx.orgA, b.versionId, obra.id, 3, { replace: false, setContract: true }), {
    ok: false,
    error: "has_contract",
  });
  assert.deepEqual(await activityIds(obra.id), [], "nothing written: not the schedule");
  assert.equal((await obraRow(obra.id)).budgetVersionId, null, "nor the link");
  assert.ok((await budgetToObra(ctx.orgA, b.versionId, obra.id, 3, NO)).ok, "without the box, the schedule goes");
  assert.equal((await obraRow(obra.id)).contractValue?.toFixed(2), "100.00");
});
```

  Run: `npm run check:contratos:db` — Expected: FAIL (`Cannot find module '@/lib/obras/contract'`).

- [ ] **Step 2: `src/lib/obras/contract.ts`**

```ts
import "server-only";
import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { tenantDb, type TenantDb } from "@/lib/tenant-db";
import { dateToDay, dayToDate } from "@/lib/obras/dates";
import {
  centsOf,
  checkContractInput,
  contractCreateSchema,
  contractEntryDescription,
  contractUpdateSchema,
  moneyOf,
  type ContractInputError,
  type InstallmentDraft,
} from "@/lib/obras/contract-rules";

/**
 * The client's contract by dates (Obras etapa 5, plan 8a; spec §5): create, edit, delete and "Lançar no Financeiro",
 * each in one transaction under the contract's lock: the lock, then the contract, then the installments, and the
 * receivables last (§5.1). Every change to a receivable is an updateMany/deleteMany guarded by `status: PENDING` and by
 * the contract; a count off by one undoes the whole transaction (`received`). The gate (OWNER/ADMIN with the obras
 * screen) and Finance/CRM are the action's (src/app/actions/obra-contract.ts); these trust the company id they get.
 */

/**
 * Serializes every write to one obra's contract (§5.1), and the obra's edit and the 7e's value with it: a per-obra
 * advisory lock held until the transaction ends. A path that also needs the schedule's lock takes that one FIRST
 * (lockObraSchedule, then this). `obraId` is the one read from the database, never the client's string.
 */
export async function lockObraContract(
  tx: Pick<Prisma.TransactionClient, "$queryRaw">,
  organizationId: string,
  obraId: string,
): Promise<void> {
  // `SELECT 1 FROM` avoids returning a void column (as lockObraSchedule).
  await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtext(${`obra_contract:${organizationId}:${obraId}`}))`;
}

export type ContractError =
  | ContractInputError
  | "invalid"
  | "not_found"
  | "closed"
  | "exists"
  | "stale"
  | "received"
  | "proposal_taken"
  | "proposal_invalid"
  | "has_receipts"
  | "has_measurements"
  | "has_amendments"
  | "no_finance";
export type ContractResult = { ok: true } | { ok: false; error: ContractError };
/** Who writes and what the company has, resolved by the action from the session (never from the client). */
export type ContractActor = { userId: string | null; finance: boolean; crm: boolean };
/** check:contratos:db only: runs after the reads under the lock and before the first write. */
export type ContractHooks = { afterRead?: () => Promise<void> };

class Refusal extends Error {
  constructor(readonly code: ContractError) {
    super(code);
  }
}

const isUniqueViolation = (e: unknown) =>
  typeof e === "object" && e !== null && "code" in e && (e as { code?: unknown }).code === "P2002";

const validVersion = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0;

/** A write that throws a Refusal inside its transaction: the transaction is undone and the refusal is the answer. */
async function refusing(run: () => Promise<unknown>): Promise<ContractResult> {
  try {
    await run();
    return { ok: true };
  } catch (e) {
    if (e instanceof Refusal) return { ok: false, error: e.code };
    throw e;
  }
}

/** The obra's id from the database: the lock's key never comes from the client (§5.1). */
async function obraIdOf(organizationId: string, obraId: unknown): Promise<string | null> {
  if (typeof obraId !== "string" || obraId.length === 0 || obraId.length > 64) return null;
  const obra = await tenantDb(organizationId).obra.findFirst({ where: { id: obraId }, select: { id: true } });
  return obra?.id ?? null;
}

type LockedObra = { id: string; code: string; companyId: string | null; contactId: string | null };

/** The obra again, after the lock: an ARCHIVED one keeps its contract read-only (decision c); a DONE one does not. */
async function lockedObra(tx: Pick<TenantDb, "obra">, organizationId: string, obraId: string): Promise<LockedObra> {
  const obra = await tx.obra.findFirst({
    where: { id: obraId, organizationId },
    select: { id: true, code: true, status: true, companyId: true, contactId: true },
  });
  if (!obra) throw new Refusal("not_found");
  if (obra.status === "ARCHIVED") throw new Refusal("closed");
  return { id: obra.id, code: obra.code, companyId: obra.companyId, contactId: obra.contactId };
}

const dayOrNull = (s: string) => (s ? dayToDate(s) : null);

function headerData(v: { signedAt: string; startDate: string; endDate: string; originalCents: number; notes: string }) {
  return {
    signedAt: dayOrNull(v.signedAt),
    startDate: dayOrNull(v.startDate),
    endDate: dayOrNull(v.endDate),
    originalValue: moneyOf(v.originalCents),
    notes: v.notes || null,
  };
}

/** An installment's receivable (§5.4): the obra's client at this moment; no category, method, opportunity nor group. */
function receivable(
  organizationId: string,
  contractId: string,
  obra: LockedObra,
  userId: string | null,
  id: string,
  number: number,
  row: InstallmentDraft,
): Prisma.FinanceEntryCreateManyInput {
  return {
    id,
    organizationId,
    type: "INCOME",
    status: "PENDING",
    description: contractEntryDescription(obra.code, number),
    amount: moneyOf(row.amountCents),
    dueDate: dayToDate(row.dueDate),
    settledAt: null,
    method: null,
    categoryId: null,
    companyId: obra.companyId,
    contactId: obra.contactId,
    opportunityId: null,
    obraId: obra.id,
    obraContractId: contractId,
    activityId: null,
    installmentGroupId: null,
    installmentNo: null,
    installmentTotal: null,
    createdById: userId,
  };
}

/** Create (§5.2): the contract, its installments, the obra's value (and client, from the proposal), the receivables. */
export async function createContract(
  organizationId: string,
  obraId: unknown,
  input: unknown,
  actor: ContractActor,
  hooks: ContractHooks = {},
): Promise<ContractResult> {
  const parsed = contractCreateSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const v = parsed.data;
  const bad = checkContractInput(v);
  if (bad) return { ok: false, error: bad };
  if (v.proposalId && !actor.crm) return { ok: false, error: "proposal_invalid" };
  const id = await obraIdOf(organizationId, obraId);
  if (!id) return { ok: false, error: "not_found" };
  try {
    return await refusing(() =>
      tenantDb(organizationId).$transaction(async (tx) => {
        await lockObraContract(tx, organizationId, id);
        const obra = await lockedObra(tx, organizationId, id);
        const existing = await tx.obraContract.findFirst({ where: { organizationId, obraId: obra.id }, select: { id: true } });
        if (existing) throw new Refusal("exists");
        // P8: this company's, ACCEPTED and free. Another obra's contract taking it at the same time trips the unique
        // proposalId at the insert below (proposal_taken).
        const proposal = v.proposalId
          ? await tx.proposal.findFirst({
              where: { id: v.proposalId, organizationId, status: "ACCEPTED", obraContract: { is: null } },
              select: { companyId: true, contactId: true },
            })
          : null;
        if (v.proposalId && !proposal) throw new Refusal("proposal_invalid");
        await hooks.afterRead?.();
        const contract = await tx.obraContract.create({
          data: {
            organizationId,
            obraId: obra.id,
            kind: "DATES",
            ...headerData(v),
            proposalId: v.proposalId,
            installmentSeq: v.installments.length,
            createdById: actor.userId,
          },
          select: { id: true },
        });
        // The receivables' ids first, so each installment is written already pointing at its own (D5).
        const entryIds = v.installments.map(() => (actor.finance ? randomUUID() : null));
        await tx.obraContractInstallment.createMany({
          data: v.installments.map((row, i) => ({
            organizationId,
            contractId: contract.id,
            number: i + 1,
            dueDate: dayToDate(row.dueDate),
            amount: moneyOf(row.amountCents),
            financeEntryId: entryIds[i],
          })),
        });
        // §4.1: the proposal's client only when the obra has neither a company nor a contact; never overwritten.
        const fill = proposal && obra.companyId === null && obra.contactId === null ? proposal : null;
        const client: LockedObra = fill ? { ...obra, companyId: fill.companyId, contactId: fill.contactId } : obra;
        await tx.obra.updateMany({
          where: { id: obra.id, organizationId },
          data: {
            contractValue: moneyOf(v.originalCents),
            ...(fill ? { companyId: fill.companyId, contactId: fill.contactId } : {}),
          },
        });
        if (actor.finance) {
          await tx.financeEntry.createMany({
            data: v.installments.map((row, i) =>
              receivable(organizationId, contract.id, client, actor.userId, entryIds[i]!, i + 1, row),
            ),
          });
        }
      }),
    );
  } catch (e) {
    // Under the lock the obra's contract was read first: a unique violation here is the proposal's (D11).
    if (v.proposalId && isUniqueViolation(e)) return { ok: false, error: "proposal_taken" };
    throw e;
  }
}

/** Edit (§5.3): the header and the whole list; a received installment is fixed; Σ = the current value to the cent. */
export async function updateContract(
  organizationId: string,
  obraId: unknown,
  input: unknown,
  actor: ContractActor,
  hooks: ContractHooks = {},
): Promise<ContractResult> {
  const parsed = contractUpdateSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const v = parsed.data;
  const sentIds = v.installments.flatMap((r) => (r.id ? [r.id] : []));
  if (new Set(sentIds).size !== sentIds.length) return { ok: false, error: "invalid" };
  const id = await obraIdOf(organizationId, obraId);
  if (!id) return { ok: false, error: "not_found" };
  return refusing(() =>
    tenantDb(organizationId).$transaction(async (tx) => {
      await lockObraContract(tx, organizationId, id);
      const obra = await lockedObra(tx, organizationId, id);
      const contract = await tx.obraContract.findFirst({
        where: { organizationId, obraId: obra.id },
        select: { id: true, version: true, installmentSeq: true },
      });
      if (!contract) throw new Refusal("not_found");
      if (contract.version !== v.version) throw new Refusal("stale");
      const amendments = await tx.obraContractAmendment.aggregate({
        where: { organizationId, contractId: contract.id },
        _sum: { valueDelta: true },
      });
      const delta = amendments._sum.valueDelta === null ? 0 : centsOf(amendments._sum.valueDelta);
      const bad = checkContractInput(v, delta);
      if (bad) throw new Refusal(bad);
      const stored = await tx.obraContractInstallment.findMany({
        where: { organizationId, contractId: contract.id },
        select: { id: true, dueDate: true, amount: true, financeEntryId: true },
      });
      const sent = new Map(v.installments.flatMap((r) => (r.id ? [[r.id, r] as const] : [])));
      if (sentIds.some((sid) => !stored.some((s) => s.id === sid))) throw new Refusal("invalid");
      const linked = stored.flatMap((s) => (s.financeEntryId ? [s.financeEntryId] : []));
      const settled = new Set(
        linked.length > 0
          ? (
              await tx.financeEntry.findMany({
                where: { organizationId, id: { in: linked }, status: "SETTLED" },
                select: { id: true },
              })
            ).map((e) => e.id)
          : [],
      );
      const removed: typeof stored = [];
      const changed: { row: (typeof stored)[number]; to: InstallmentDraft }[] = [];
      for (const s of stored) {
        const to = sent.get(s.id);
        const same = to !== undefined && to.dueDate === dateToDay(s.dueDate) && to.amountCents === centsOf(s.amount);
        if (s.financeEntryId && settled.has(s.financeEntryId)) {
          // §5.3: a received installment neither changes nor leaves.
          if (!same) throw new Refusal("received");
        } else if (!to) removed.push(s);
        else if (!same) changed.push({ row: s, to });
      }
      const added = v.installments.filter((r) => !r.id);
      await hooks.afterRead?.();
      const head = await tx.obraContract.updateMany({
        where: { id: contract.id, organizationId, version: contract.version },
        data: { ...headerData(v), version: { increment: 1 }, installmentSeq: { increment: added.length } },
      });
      if (head.count !== 1) throw new Refusal("stale");
      // A removed installment: its receivable first, guarded by PENDING (§5.3), then the installment.
      const gone = removed.flatMap((s) => (s.financeEntryId ? [s.financeEntryId] : []));
      if (gone.length > 0) {
        const out = await tx.financeEntry.deleteMany({
          where: { organizationId, id: { in: gone }, obraContractId: contract.id, status: "PENDING" },
        });
        if (out.count !== gone.length) throw new Refusal("received");
      }
      if (removed.length > 0) {
        await tx.obraContractInstallment.deleteMany({
          where: { organizationId, contractId: contract.id, id: { in: removed.map((s) => s.id) } },
        });
      }
      for (const { row, to } of changed) {
        const data = { dueDate: dayToDate(to.dueDate), amount: moneyOf(to.amountCents) };
        await tx.obraContractInstallment.updateMany({ where: { id: row.id, organizationId, contractId: contract.id }, data });
        if (row.financeEntryId) {
          const out = await tx.financeEntry.updateMany({
            where: { id: row.financeEntryId, organizationId, obraContractId: contract.id, status: "PENDING" },
            data,
          });
          if (out.count !== 1) throw new Refusal("received");
        }
      }
      if (added.length > 0) {
        // The next numbers after the last one given, never one used before (D4).
        const number = (i: number) => contract.installmentSeq + i + 1;
        const entryIds = added.map(() => (actor.finance ? randomUUID() : null));
        await tx.obraContractInstallment.createMany({
          data: added.map((row, i) => ({
            organizationId,
            contractId: contract.id,
            number: number(i),
            dueDate: dayToDate(row.dueDate),
            amount: moneyOf(row.amountCents),
            financeEntryId: entryIds[i],
          })),
        });
        if (actor.finance) {
          await tx.financeEntry.createMany({
            data: added.map((row, i) => receivable(organizationId, contract.id, obra, actor.userId, entryIds[i]!, number(i), row)),
          });
        }
      }
      // §4.2: the obra's value is the current value.
      await tx.obra.updateMany({
        where: { id: obra.id, organizationId },
        data: { contractValue: moneyOf(v.originalCents + delta) },
      });
    }),
  );
}

/** Delete (§5.6): only a contract made by mistake. The pending receivables leave; the rest goes in cascade. */
export async function deleteContract(
  organizationId: string,
  obraId: unknown,
  version: unknown,
  hooks: ContractHooks = {},
): Promise<ContractResult> {
  if (!validVersion(version)) return { ok: false, error: "invalid" };
  const id = await obraIdOf(organizationId, obraId);
  if (!id) return { ok: false, error: "not_found" };
  return refusing(() =>
    tenantDb(organizationId).$transaction(async (tx) => {
      await lockObraContract(tx, organizationId, id);
      const obra = await lockedObra(tx, organizationId, id);
      const contract = await tx.obraContract.findFirst({ where: { organizationId, obraId: obra.id }, select: { id: true, version: true } });
      if (!contract) throw new Refusal("not_found");
      if (contract.version !== version) throw new Refusal("stale");
      const rows = await tx.obraContractInstallment.findMany({
        where: { organizationId, contractId: contract.id },
        select: { financeEntryId: true },
      });
      const linked = rows.flatMap((r) => (r.financeEntryId ? [r.financeEntryId] : []));
      if (linked.length > 0 && (await tx.financeEntry.count({ where: { organizationId, id: { in: linked }, status: "SETTLED" } })) > 0) {
        throw new Refusal("has_receipts");
      }
      if ((await tx.obraMeasurement.count({ where: { organizationId, contractId: contract.id, status: "CLOSED" } })) > 0) {
        throw new Refusal("has_measurements");
      }
      if ((await tx.obraContractAmendment.count({ where: { organizationId, contractId: contract.id } })) > 0) {
        throw new Refusal("has_amendments");
      }
      await hooks.afterRead?.();
      if (linked.length > 0) {
        const out = await tx.financeEntry.deleteMany({
          where: { organizationId, id: { in: linked }, obraContractId: contract.id, status: "PENDING" },
        });
        if (out.count !== linked.length) throw new Refusal("received");
      }
      // The installments, a draft measurement and its lines go in cascade; the obra keeps the last value (§4.2).
      await tx.obraContract.deleteMany({ where: { id: contract.id, organizationId } });
    }),
  );
}

/** "Lançar no Financeiro" (§5.5): a receivable for each installment without one; each link guarded by null (§5.1). */
export async function postContractEntries(
  organizationId: string,
  obraId: unknown,
  version: unknown,
  actor: ContractActor,
): Promise<ContractResult> {
  if (!actor.finance) return { ok: false, error: "no_finance" };
  if (!validVersion(version)) return { ok: false, error: "invalid" };
  const id = await obraIdOf(organizationId, obraId);
  if (!id) return { ok: false, error: "not_found" };
  return refusing(() =>
    tenantDb(organizationId).$transaction(async (tx) => {
      await lockObraContract(tx, organizationId, id);
      const obra = await lockedObra(tx, organizationId, id);
      const contract = await tx.obraContract.findFirst({ where: { organizationId, obraId: obra.id }, select: { id: true, version: true } });
      if (!contract) throw new Refusal("not_found");
      if (contract.version !== version) throw new Refusal("stale");
      const rows = await tx.obraContractInstallment.findMany({
        where: { organizationId, contractId: contract.id, financeEntryId: null },
        orderBy: { number: "asc" },
        select: { id: true, number: true, dueDate: true, amount: true },
      });
      if (rows.length === 0) return;
      const ids = rows.map(() => randomUUID());
      await tx.financeEntry.createMany({
        data: rows.map((r, i) =>
          receivable(organizationId, contract.id, obra, actor.userId, ids[i], r.number, {
            dueDate: dateToDay(r.dueDate),
            amountCents: centsOf(r.amount),
          }),
        ),
      });
      for (let i = 0; i < rows.length; i++) {
        const out = await tx.obraContractInstallment.updateMany({
          where: { id: rows[i].id, organizationId, contractId: contract.id, financeEntryId: null },
          data: { financeEntryId: ids[i] },
        });
        // A count of 0 undoes the receivables just created (§5.1).
        if (out.count !== 1) throw new Refusal("stale");
      }
      await tx.obraContract.updateMany({ where: { id: contract.id, organizationId }, data: { version: { increment: 1 } } });
    }),
  );
}
```

- [ ] **Step 3: `src/lib/obras/obra-update.ts`** e o `updateObra`:

```ts
import "server-only";
import type { Prisma } from "@prisma/client";
import { tenantDb } from "@/lib/tenant-db";
import { lockObraContract } from "@/lib/obras/contract";
import { centsOf } from "@/lib/obras/contract-rules";

/** What updateObra writes, the contract value as the form's number (null = none). */
export type ObraRowWrite = Omit<Prisma.ObraUncheckedUpdateManyInput, "contractValue"> & { contractValue: number | null };

/**
 * The edit of an obra's row (spec contratos §4.2): one transaction under the contract's lock, so a contract created,
 * edited or deleted at the same time is seen. With a contract the value is the contract's: a different one (in cents;
 * null counts as different) is refused with has_contract before anything is written; the same one passes and is not
 * written. Without a contract, everything as before. `obraId` is the one read from the database.
 */
export async function updateObraRow(
  organizationId: string,
  obraId: string,
  data: ObraRowWrite,
): Promise<"ok" | "not_found" | "has_contract"> {
  const { contractValue, ...rest } = data;
  return tenantDb(organizationId).$transaction(async (tx) => {
    await lockObraContract(tx, organizationId, obraId);
    const obra = await tx.obra.findFirst({ where: { id: obraId, organizationId }, select: { contractValue: true } });
    if (!obra) return "not_found" as const;
    const contract = await tx.obraContract.findFirst({ where: { organizationId, obraId }, select: { id: true } });
    if (contract) {
      const stored = obra.contractValue === null ? null : centsOf(obra.contractValue);
      const sent = contractValue === null ? null : Math.round(contractValue * 100);
      if (stored !== sent) return "has_contract" as const;
    }
    const out = await tx.obra.updateMany({
      where: { id: obraId, organizationId },
      data: contract ? rest : { ...rest, contractValue },
    });
    return out.count === 1 ? ("ok" as const) : ("not_found" as const);
  });
}
```

  Em `src/app/actions/obras.ts`: o import `import { updateObraRow } from "@/lib/obras/obra-update";`; o
  `ObraActionResult` ganha `"has_contract"` na união dos erros; o `select` do `current` no `updateObra` ganha
  `id: true`; e o `db.obra.updateMany` do `updateObra` (com o `if (res.count === 0)` seguinte) vira:

```ts
    // Contratos §4.2: under the contract's lock; with a contract, its value is not this form's.
    const saved = await updateObraRow(org, current.id, {
      companyId: refs.companyId,
      contactId: refs.contactId,
      technicalLeadId: refs.technicalLeadId,
      foremanId: refs.foremanId,
      ...data,
      ...(moved ? { latitude: null, longitude: null } : {}),
      ...(parsed.data.status ? { status: parsed.data.status } : {}),
    });
    if (saved !== "ok") return { ok: false, error: saved };
```

  O resto (o `geocodeLater` e o `revalidatePath`) não muda.

- [ ] **Step 4: o 7e** (`src/lib/budget/obra.ts`): os imports `import { lockObraSchedule } from
  "@/lib/queries/obra-activities";` e `import { lockObraContract } from "@/lib/obras/contract";`; o
  `BudgetToObraResult` ganha `"has_contract"` na união dos erros; e, no `db.$transaction` do `budgetToObra`, antes do
  `replaceObraSchedule`:

```ts
    if (opts.setContract) {
      // Contratos §4.2 (plan 8a, D13): the schedule's lock, then the contract's (the order of every path that takes
      // both; replaceObraSchedule takes the schedule's again, which a transaction may). With a contract the value is
      // the contract's: refused before anything is written.
      await lockObraSchedule(tx, organizationId, obra.id);
      await lockObraContract(tx, organizationId, obra.id);
      const contract = await tx.obraContract.findFirst({ where: { organizationId, obraId: obra.id }, select: { id: true } });
      if (contract) return { ok: false, error: "has_contract" };
    }
```

  O doc do `budgetToObra` ganha "With setContract and an obra with a contract: has_contract, before anything."

- [ ] **Step 5: o Financeiro.** `src/lib/finance/delete-entry.ts`:

```ts
import "server-only";
import { tenantDb } from "@/lib/tenant-db";

/**
 * Deletes a finance entry (the action's body, here so check:contratos:db runs it). A receivable of an obra's contract
 * (obraContractId, set at creation and never changed: spec contratos §3.1, §6) is refused before anything moves, even
 * before a purchase is released: its installment owns it, and the contract deletes it. Otherwise as before: the
 * purchase posted as this entry goes back to "not posted" first (etapa 4 §1; the order of guide 03), then the entry.
 */
export async function deleteFinanceEntry(organizationId: string, id: string): Promise<"ok" | "contract"> {
  const db = tenantDb(organizationId);
  const row = await db.financeEntry.findFirst({ where: { id }, select: { obraContractId: true } });
  if (row?.obraContractId) return "contract";
  await db.$transaction(async (tx) => {
    await tx.purchaseOrder.updateMany({
      where: { organizationId, financeEntryId: id },
      data: { financeEntryId: null, version: { increment: 1 } },
    });
    // obraContractId never changes, so the read above holds; the condition keeps it true in the write too.
    await tx.financeEntry.deleteMany({ where: { id, organizationId, obraContractId: null } });
  });
  return "ok";
}
```

  Em `src/app/actions/finance.ts`:
  - os imports `import { deleteFinanceEntry } from "@/lib/finance/delete-entry";`, `import { dateToDay } from
    "@/lib/obras/dates";` e `import { centsOf, contractEntryFreeData, contractEntryRefusal } from
    "@/lib/obras/contract-rules";`;
  - o `FinanceResult` ganha `"contract"` na união dos erros;
  - o `deleteEntry`: o `await tenantDb(org).$transaction(...)` inteiro vira

```ts
    // Contratos §6: a contract's receivable is deleted only by its contract.
    if ((await deleteFinanceEntry(org, id)) === "contract") return { ok: false, error: "contract" };
```

  - o `updateEntry`: o `select` do `current` ganha `type: true, amount: true, dueDate: true, obraContractId: true`; e,
    logo depois do `const wanted = ...` (antes do `activityStep`):

```ts
    if (current.obraContractId) {
      // Contratos §6: a contract's receivable keeps its type, amount, due date, obra and activity (compared with what
      // is stored); the rest is free. The write carries only the free fields, with the contract in the where.
      const refused = contractEntryRefusal(
        {
          type: current.type,
          amountCents: centsOf(current.amount),
          dueDay: dateToDay(current.dueDate),
          obraId: current.obraId,
          activityId: current.activityId,
        },
        {
          type: parsed.data.type,
          amountCents: Math.round(parsed.data.amount * 100),
          dueDay: parsed.data.dueDate,
          obraId: links.obraId,
          activityId: wanted,
        },
      );
      if (refused) return { ok: false, error: refused };
      await db.financeEntry.updateMany({
        where: { id, organizationId: org, obraContractId: current.obraContractId },
        data: contractEntryFreeData({ ...entryData(parsed.data), ...links }),
      });
      await audit(ctx, { action: "finance.entry.updated", entity: "FinanceEntry", entityId: id });
      revalidatePath("/app/finance");
      return { ok: true, id };
    }
```

- [ ] **Step 6: a auditoria.** `src/config/audit.ts`: em `AUDIT_ACTIONS`, depois de `"finance.entry.reopened",`:
  `"obra_contract.created", "obra_contract.updated", "obra_contract.deleted", "obra_contract.posted",`; em
  `AUDIT_ENTITIES`, depois de `"FinanceEntry",`: `"ObraContract",`. Os rótulos entram no i18n da Task 3 (o typecheck
  desta task não lê o JSON; a tela de auditoria mostra o código cru até lá).

- [ ] **Step 7: a medida** (o `updateObra` agora em transação, e as escritas no pior caso do 8a: 120 parcelas).
  `scripts/measure-contracts.ts`:

```ts
/**
 * Measures the client's contract (Obras etapa 5, plan 8a): for each operation, the time, the round trips to the
 * database (every statement the `pg` driver sends, BEGIN and COMMIT included), the rows read back and the rows written.
 * The operations: the obra's edit, now in a transaction under the contract's lock (without and with a contract);
 * creating a contract of 120 installments with Finance; reading the Contrato tab; editing all 120 (the worst edit:
 * every installment and every receivable rewritten); deleting it; creating it without Finance and "Lançar no
 * Financeiro" for the 120; and the Finance list with 500 entries, half of them a contract's. Prints only numbers.
 *
 * Writes only to the local Postgres, in a temporary company (`CONTRATOS-MEDIR-<stamp>`) that is ALWAYS deleted with all
 * it holds, even when a run fails. A run that is killed leaves it behind: delete by hand the organization whose `slug`
 * starts with `contratos-medir-` (its contracts first, then its finance entries and obras).
 *
 * Run: npm run measure:contratos   (local only: the local Postgres up and a valid .env)
 */
import assert from "node:assert/strict";
import pg from "pg";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { assertLocalDatabase } from "./lib/local-db";
import {
  createContract,
  deleteContract,
  postContractEntries,
  updateContract,
  type ContractActor,
} from "@/lib/obras/contract";
import { updateObraRow } from "@/lib/obras/obra-update";
import { addMonthsClamped, splitInstallments } from "@/lib/obras/contract-rules";
import { getObraContract } from "@/lib/queries/obra-contracts";
import { listFinanceEntries } from "@/lib/queries/finance";

const connectionString = process.env.DATABASE_URL;
assertLocalDatabase("measure:contratos", connectionString);
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });

/** Every statement the pg driver sends while `on`, from both clients: the round trips, the rows read back and the rows
 *  an INSERT, UPDATE or DELETE touched (the meter of scripts/measure-budget.ts). */
const meter = { on: false, queries: 0, rows: 0, written: 0 };
const clientProto = pg.Client.prototype as unknown as { query: (...args: unknown[]) => unknown };
const sendQuery = clientProto.query;
type QueryResult = { rows?: unknown[]; command?: string; rowCount?: number | null } | undefined;
const count = (r: QueryResult) => {
  meter.rows += r?.rows?.length ?? 0;
  if (r?.command === "INSERT" || r?.command === "UPDATE" || r?.command === "DELETE") meter.written += r.rowCount ?? 0;
};
clientProto.query = function (this: unknown, ...args: unknown[]) {
  if (!meter.on) return sendQuery.apply(this, args);
  meter.queries++;
  const last = args.length - 1;
  if (typeof args[last] === "function") {
    const callback = args[last] as (this: unknown, error: unknown, r: QueryResult) => void;
    args[last] = function (this: unknown, error: unknown, r: QueryResult) {
      if (!error) count(r);
      return callback.call(this, error, r);
    };
    return sendQuery.apply(this, args);
  }
  const out = sendQuery.apply(this, args);
  if (out instanceof Promise) void out.then(count, () => undefined);
  return out;
};

type Sample = { ms: number; queries: number; rows: number; written: number };
const table: Record<string, Sample[]> = {};
async function measured<T>(name: string, fn: () => Promise<T>): Promise<T> {
  Object.assign(meter, { on: true, queries: 0, rows: 0, written: 0 });
  const t0 = performance.now();
  try {
    const value = await fn();
    (table[name] ??= []).push({ ms: performance.now() - t0, queries: meter.queries, rows: meter.rows, written: meter.written });
    return value;
  } finally {
    meter.on = false;
  }
}

const stamp = Date.now().toString(36);
const ctx = { org: "" };
const N = 120;
const ROUNDS = 3;
const TOTAL = N * 1_000_000; // R$ 10.000,00 per installment
const FIN: ContractActor = { userId: null, finance: true, crm: false };
const NOFIN: ContractActor = { ...FIN, finance: false };
const input = (first: string) => ({
  kind: "DATES",
  signedAt: "",
  startDate: "2027-01-01",
  endDate: "2036-12-31",
  originalCents: TOTAL,
  notes: "",
  proposalId: null,
  installments: splitInstallments(TOTAL, N, first, 1),
});
const ok = (r: { ok: boolean }, what: string) => assert.ok(r.ok, `${what}: ${JSON.stringify(r)}`);

async function main() {
  const org = await prisma.organization.create({
    data: { name: `CONTRATOS-MEDIR-${stamp}`, slug: `contratos-medir-${stamp}` },
  });
  ctx.org = org.id;
  const free = await prisma.obra.create({ data: { organizationId: org.id, code: "0001/26", name: "Sem contrato" } });
  const obra = await prisma.obra.create({ data: { organizationId: org.id, code: "0002/26", name: "Com contrato" } });
  for (let r = 0; r < ROUNDS; r++) {
    ok({ ok: (await measured("updateObra, sem contrato", () => updateObraRow(org.id, free.id, { name: `Sem ${r}`, contractValue: 1000 }))) === "ok" }, "edit");
    ok(await measured("criar, 120 parcelas, com o Financeiro", () => createContract(org.id, obra.id, input("2027-01-31"), FIN)), "create");
    ok({ ok: (await measured("updateObra, com contrato", () => updateObraRow(org.id, obra.id, { name: `Com ${r}`, contractValue: TOTAL / 100 }))) === "ok" }, "edit");
    await measured("ler a aba Contrato (120)", () => getObraContract(org.id, obra.id));
    const c = await prisma.obraContract.findFirstOrThrow({ where: { organizationId: org.id, obraId: obra.id } });
    const rows = await prisma.obraContractInstallment.findMany({ where: { organizationId: org.id, contractId: c.id }, orderBy: { number: "asc" } });
    const edit = {
      ...input("2027-01-31"),
      version: c.version,
      installments: rows.map((x) => ({
        id: x.id,
        dueDate: addMonthsClamped(x.dueDate.toISOString().slice(0, 10), 1),
        amountCents: Math.round(Number(x.amount) * 100),
      })),
    };
    ok(await measured("editar as 120 (data de todas)", () => updateContract(org.id, obra.id, edit, FIN)), "update");
    ok(await measured("apagar (120 contas)", () => deleteContract(org.id, obra.id, c.version + 1)), "delete");
    ok(await createContract(org.id, obra.id, input("2027-01-31"), NOFIN), "create without Finance");
    ok(await measured("Lançar no Financeiro (120)", () => postContractEntries(org.id, obra.id, 0, FIN)), "post");
    ok(await deleteContract(org.id, obra.id, 1), "delete");
  }
  ok(await createContract(org.id, obra.id, input("2027-01-31"), FIN), "create");
  await prisma.financeEntry.createMany({
    data: Array.from({ length: 380 }, (_, i) => ({
      organizationId: org.id,
      type: "EXPENSE" as const,
      description: `Avulsa ${i + 1}`,
      amount: "10.00",
      dueDate: new Date(Date.UTC(2027, i % 12, 1)),
    })),
  });
  for (let r = 0; r < ROUNDS; r++) await measured("lista do Financeiro (500, 120 do contrato)", () => listFinanceEntries(org.id));
  const n = (v: number) => Math.round(v).toLocaleString("pt-BR");
  for (const [name, samples] of Object.entries(table)) {
    const each = (f: (s: Sample) => number) => samples.map((s) => n(f(s))).join(" / ");
    console.log(`${name}: ${each((s) => s.ms)} ms · idas ao banco ${each((s) => s.queries)} · linhas lidas ${each((s) => s.rows)} · linhas gravadas ${each((s) => s.written)}`);
  }
}

async function cleanup() {
  if (!ctx.org) return;
  const where = { organizationId: ctx.org };
  await prisma.obraContract.deleteMany({ where });
  await prisma.financeEntry.deleteMany({ where });
  await prisma.obra.deleteMany({ where });
  await prisma.organization.deleteMany({ where: { id: ctx.org } });
  console.log(`sobra: ${await prisma.organization.count({ where: { slug: { startsWith: "contratos-medir-" } } })} empresa(s) contratos-medir-`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(async () => {
    await cleanup();
    await prisma.$disconnect();
  });
```

  E, no `package.json`, depois de `"measure:budget"`:
  `"measure:contratos": "tsx --tsconfig scripts/tsconfig.server.json --env-file=.env scripts/measure-contracts.ts",`.
  A medida importa `getObraContract` (Task 3): ela roda no fim da Task 3, e o número vai no relatório dela. **Qualquer
  operação acima de 3 s: parar e mandar ao auditor.** A última linha tem de dizer "sobra: 0".

- [ ] **Step 8: os guias.** Guia 03, um item novo depois do "O previsto da obra (Orçamentos 7e)":

```markdown
- **O contrato do cliente (Obras, etapa 5):** as cinco tabelas (`obra_contracts`, `obra_contract_amendments`,
  `obra_contract_installments`, `obra_measurements`, `obra_measurement_lines`) passam pelo `tenantDb`; as leituras são
  de `src/lib/queries/obra-contracts.ts` e as escritas, de `src/lib/obras/contract.ts`. Toda escrita no contrato, a
  edição da obra (`updateObraRow`, em `src/lib/obras/obra-update.ts`) e o 7e com a troca do valor tomam
  `pg_advisory_xact_lock(hashtext('obra_contract:<org>:<obraId>'))`, com o `obraId` lido do banco. Quem precisa das
  duas travas toma a do cronograma antes (o 7e; as medições do 8c), e nenhum caminho toma na ordem inversa. Dentro da
  transação: a trava, o contrato, as parcelas e por fim as contas. Toda mudança numa conta do contrato é
  `updateMany`/`deleteMany` guardado por `status: PENDING` e pelo `obraContractId`, e a contagem errada desfaz tudo
  (`received`). `obra_contracts.obraId` é FK RESTRICT para `obras`, e `obra_measurement_lines.activityId`, FK RESTRICT
  para `obra_activities`: quem limpa uma empresa apaga os contratos antes do cronograma e das obras (o `wipe` do
  `check:orcamentos:db`, o `check:isolation`, as medidas). `finance_entries.obraContractId` é só o id, gravado pelo
  contrato ao criar a conta e nunca mudado. Com ele, o Financeiro recusa mudar tipo, valor, vencimento, obra e
  atividade (`updateEntry`) e apagar (`deleteFinanceEntry`, em `src/lib/finance/delete-entry.ts`), com o erro
  `contract`; a baixa (`settleEntry`) é livre.
```

  Guia 06, um parágrafo novo depois do do `check:orcamentos:db`:

```markdown
`npm run check:contratos:db` testa no Postgres local o contrato do cliente por data (`src/lib/obras/contract.ts`,
etapa 5 de Obras): criar, editar, apagar e "Lançar no Financeiro" em transações reais, a coerência entre parcela e
conta a receber depois de cada passo, o Financeiro ativo e desinstalado, o duplo clique, a baixa no meio da edição e a
proposta tomada ao mesmo tempo; a edição da obra sob a trava do contrato (`has_contract`); e a recusa do Financeiro ao
apagar a conta do contrato. Cria as empresas `CONTRATOS-DB-A/B-<carimbo>` e sempre as apaga, contratos primeiro. Não
roda no CI (precisa do banco). A recusa do 7e (`has_contract` no `budgetToObra`) fica no `check:orcamentos:db`.
`npm run measure:contratos` mede o pior caso do 8a (120 parcelas) e a edição da obra em transação; só imprime números.
```

- [ ] **Step 9: as validações** (`check:contratos:db` com os 12 casos; `check:orcamentos:db` 89; o
  `check:isolation`); commit "[Obras] - Grava o contrato por data e trava o valor da obra e a conta no Financeiro";
  o hash e a tabela de mutações ao auditor.

- [ ] **Mutações da Task 2** (cada uma sozinha, desfeita):

  | # | Mutação | Cai |
  |---|---|---|
  | M9 | `deleteFinanceEntry` sem a recusa (`if (row?.obraContractId)`) e sem o `obraContractId: null` | C10 |
  | M10 | tirar o `status: "PENDING"` do `updateMany` da conta na edição | C6 (o valor da recebida muda) |
  | M11 | tirar o `lockObraContract` do `createContract` | C3 (o segundo não espera) |
  | M12 | tirar o `has_contract` do `updateObraRow` (grava sempre) | C9 |
  | M13 | tirar o `lockObraContract` do `updateObraRow` | C9 (a edição não espera) |
  | M14 | tirar o `status: "PENDING"` do `deleteMany` do `deleteContract` | C6 (o apagar passa) |
  | M15 | a parcela recebida pode mudar (tirar o `if (!same) throw`) | C5 |
  | M16 | criar as contas sem olhar o `actor.finance` | C2 e C11 |
  | M17 | o cliente da proposta sempre (sem o `obra.companyId === null && obra.contactId === null`) | C12 |
  | M18 | tirar a comparação do `version` no `updateContract` (e a guarda do `updateMany` do cabeçalho) | C4 (`stale`) |
  | M19 | tirar o `has_contract` do `budgetToObra` | o caso novo do `check:orcamentos:db` |
  | M20 | o número da parcela nova = o maior + 1 (no lugar do `installmentSeq`) | C4 (`[1, 2, 3]` no lugar de `[1, 2, 4]`) |
  | M21 | tirar o `has_receipts` do `deleteContract` | C5 |
  | M22 | tirar o mapeamento do P2002 para `proposal_taken` | C12 (a corrida estoura) |

  **Defesas em profundidade (nenhum caso cai, e é esperado):** o `obraContractId: null` no `deleteMany` do
  `deleteFinanceEntry` (a leitura antes já recusa; a coluna não muda); o `obraContractId` no `where` das contas (as
  contas do contrato nascem com ele); o `financeEntryId: null` no elo do "Lançar" (sob a trava, nenhum outro caminho
  grava o elo); a guarda de `version` no `updateMany` do cabeçalho (a comparação sob a trava já recusa).

### Task 3: as telas

**Files:**
- Create: `src/lib/queries/obra-contracts.ts`, `src/app/actions/obra-contract.ts`, `src/components/obras/obra-contract.tsx`
- Modify: `src/app/[locale]/app/obras/[id]/page.tsx`, `src/app/[locale]/app/obras/[id]/edit/page.tsx`,
  `src/components/obras/obra-form.tsx`, `src/lib/queries/finance.ts`, `src/components/finance/entry-form.tsx`,
  `src/components/finance/entries-table.tsx`, `src/app/[locale]/app/finance/entries/page.tsx`,
  `src/app/[locale]/app/finance/entries/[id]/page.tsx`, `src/lib/queries/budget-obra.ts`,
  `src/components/orcamentos/budget-obra-button.tsx`, `src/messages/pt.json`, `src/messages/en.json`, `CLAUDE.md`,
  `scripts/check-contratos-db.ts`, `README.md` (§7, a lista de telas de Obras)

**Interfaces:**
- Consumes: `createContract`, `updateContract`, `deleteContract`, `postContractEntries`, `ContractActor`,
  `ContractError` (Task 2); `centsOf`, `splitInstallments`, `sumCents`, `SPLIT_EVERY_MAX`, `CONTRACT_NOTES_MAX`
  (Task 1).
- Produces: `type ContractInstallmentView`, `type ObraContractView`, `type ContractProposalOption`;
  `getObraContract(org, obraId): Promise<ObraContractView | null>`; `contractProposalOptions(org, obra: {
  opportunityId: string | null; companyId: string | null }): Promise<ContractProposalOption[]>`;
  `contractEntryObra(org, obraContractId): Promise<{ obraId: string; code: string } | null>`;
  `obraHasContract(org, obraId): Promise<boolean>`; as actions `createContractAction(obraId, input)`,
  `updateContractAction(obraId, input)`, `deleteContractAction(obraId, version)`,
  `postContractEntriesAction(obraId, version)`; `ObraTarget.hasContract`; `EntryRow.contract`.

- [ ] **Step 1: os casos (que falham)** no `check:contratos:db`, com os imports
  `import { contractEntryObra, contractProposalOptions, getObraContract, obraHasContract } from
  "@/lib/queries/obra-contracts";` e `import { getFinanceEntry, listFinanceEntries } from "@/lib/queries/finance";`:

```ts
check("C13 the tab's reads: the sums, each installment's state, the proposals offered; nothing of another company", async () => {
  const company = await prisma.company.create({ data: { organizationId: ctx.orgA, name: "Cliente C13" }, select: { id: true } });
  const opp = await prisma.proposal.create({
    data: { organizationId: ctx.orgA, title: "Livre", code: "PROP-0013/26", status: "ACCEPTED", total: "300.00", companyId: company.id, decidedAt: new Date("2026-12-20T15:00:00Z") },
    select: { id: true },
  });
  await prisma.proposal.create({ data: { organizationId: ctx.orgA, title: "Rascunho", status: "DRAFT", total: "1.00", companyId: company.id } });
  const o = await newObra(ctx.orgA, { companyId: company.id });
  assert.deepEqual(
    (await contractProposalOptions(ctx.orgA, { opportunityId: null, companyId: company.id })).map((p) => [p.id, p.label, p.totalCents, p.signedAt]),
    [[opp.id, "PROP-0013/26 · Livre", 30_000, "2026-12-20"]],
  );
  assert.equal(await getObraContract(ctx.orgA, o.id), null);
  assert.equal(await obraHasContract(ctx.orgA, o.id), false);
  assert.deepEqual(await createContract(ctx.orgA, o.id, dates(30_000, 3, { proposalId: opp.id }), FIN), { ok: true });
  assert.deepEqual(await contractProposalOptions(ctx.orgA, { opportunityId: null, companyId: company.id }), [], "taken: no longer offered");
  const { rows } = await current(ctx.orgA, o.id);
  await settle(rows[0].financeEntryId!);
  const view = await getObraContract(ctx.orgA, o.id);
  assert.ok(view);
  assert.deepEqual(
    [view.originalCents, view.currentCents, view.receivedCents, view.pendingCents, view.proposal?.label],
    [30_000, 30_000, 10_000, 20_000, "PROP-0013/26 · Livre"],
  );
  assert.deepEqual(view.installments.map((i) => [i.number, i.state]), [[1, "settled"], [2, "pending"], [3, "pending"]]);
  assert.ok(view.installments[0].settledDay, "the receipt's day");
  assert.equal(await obraHasContract(ctx.orgA, o.id), true);
  const c = await contractOf(ctx.orgA, o.id);
  assert.deepEqual(await contractEntryObra(ctx.orgA, c.id), { obraId: o.id, code: o.code });
  assert.equal(await getObraContract(ctx.orgB, o.id), null);
  assert.equal(await obraHasContract(ctx.orgB, o.id), false);
  assert.equal(await contractEntryObra(ctx.orgB, c.id), null);
});

check("C14 Finance's reads: the contract's receivable carries the tag with the obra's code; a plain one does not", async () => {
  const o = await newObra(ctx.orgA);
  assert.deepEqual(await createContract(ctx.orgA, o.id, dates(10_000, 1), FIN), { ok: true });
  const [row] = await rowsOf(ctx.orgA, (await contractOf(ctx.orgA, o.id)).id);
  const list = await listFinanceEntries(ctx.orgA);
  assert.deepEqual(list.find((e) => e.id === row.financeEntryId)?.contract, { obraId: o.id, obraCode: o.code });
  assert.ok(list.filter((e) => e.id !== row.financeEntryId && !e.description.startsWith("Contrato")).every((e) => e.contract === null));
  assert.equal((await getFinanceEntry(ctx.orgA, row.financeEntryId!))?.obraContractId, (await contractOf(ctx.orgA, o.id)).id);
});
```

  Run: `npm run check:contratos:db` — Expected: FAIL (`Cannot find module '@/lib/queries/obra-contracts'`).

- [ ] **Step 2: `src/lib/queries/obra-contracts.ts`**

```ts
import "server-only";
import { tenantDb } from "@/lib/tenant-db";
import { brasiliaDay, dateToDay, paymentDay } from "@/lib/obras/dates";
import { centsOf } from "@/lib/obras/contract-rules";

export type ContractInstallmentView = {
  id: string;
  number: number;
  dueDate: string;
  amountCents: number;
  entryId: string | null;
  /** "none" = no receivable in Finance (Finance off when it was saved, spec §5.5). */
  state: "pending" | "settled" | "none";
  /** The Brasília day of the receipt (paymentDay), when settled. */
  settledDay: string | null;
};

export type ObraContractView = {
  id: string;
  version: number;
  kind: "DATES" | "MEASUREMENT";
  signedAt: string;
  startDate: string;
  endDate: string;
  notes: string;
  originalCents: number;
  /** The original + Σ of the amendments' deltas (§4.2). */
  currentCents: number;
  receivedCents: number;
  pendingCents: number;
  proposal: { id: string; label: string } | null;
  installments: ContractInstallmentView[];
};

const dayOf = (d: Date | null) => (d ? dateToDay(d) : "");
const proposalLabel = (p: { code: string | null; title: string }) => (p.code ? `${p.code} · ${p.title}` : p.title);

/**
 * The Contrato tab (spec §5.7): the contract, its installments by due date and, from Finance, each one's state; the
 * receivables in one read (`id in`), never one per installment. Only for a member with showValue (the page decides).
 */
export async function getObraContract(organizationId: string, obraId: string): Promise<ObraContractView | null> {
  const db = tenantDb(organizationId);
  const c = await db.obraContract.findFirst({
    where: { obraId },
    select: { id: true, version: true, kind: true, signedAt: true, startDate: true, endDate: true, notes: true, originalValue: true, proposalId: true },
  });
  if (!c) return null;
  const [rows, amendments, proposal] = await Promise.all([
    db.obraContractInstallment.findMany({
      where: { contractId: c.id },
      orderBy: [{ dueDate: "asc" }, { number: "asc" }],
      select: { id: true, number: true, dueDate: true, amount: true, financeEntryId: true },
    }),
    db.obraContractAmendment.aggregate({ where: { contractId: c.id }, _sum: { valueDelta: true } }),
    c.proposalId ? db.proposal.findFirst({ where: { id: c.proposalId }, select: { id: true, code: true, title: true } }) : null,
  ]);
  const ids = rows.flatMap((r) => (r.financeEntryId ? [r.financeEntryId] : []));
  const entries =
    ids.length > 0
      ? await db.financeEntry.findMany({ where: { id: { in: ids } }, select: { id: true, status: true, settledAt: true, dueDate: true } })
      : [];
  const byId = new Map(entries.map((e) => [e.id, e]));
  let receivedCents = 0;
  let totalCents = 0;
  const installments = rows.map((r): ContractInstallmentView => {
    const e = r.financeEntryId ? byId.get(r.financeEntryId) : undefined;
    const amountCents = centsOf(r.amount);
    const state = !e ? "none" : e.status === "SETTLED" ? "settled" : "pending";
    totalCents += amountCents;
    if (state === "settled") receivedCents += amountCents;
    return {
      id: r.id,
      number: r.number,
      dueDate: dateToDay(r.dueDate),
      amountCents,
      entryId: e?.id ?? null,
      state,
      settledDay: e && state === "settled" ? paymentDay(e.settledAt ?? e.dueDate) : null,
    };
  });
  const originalCents = centsOf(c.originalValue);
  return {
    id: c.id,
    version: c.version,
    kind: c.kind,
    signedAt: dayOf(c.signedAt),
    startDate: dayOf(c.startDate),
    endDate: dayOf(c.endDate),
    notes: c.notes ?? "",
    originalCents,
    currentCents: originalCents + (amendments._sum.valueDelta === null ? 0 : centsOf(amendments._sum.valueDelta)),
    receivedCents,
    pendingCents: totalCents - receivedCents,
    proposal: proposal ? { id: proposal.id, label: proposalLabel(proposal) } : null,
    installments,
  };
}

export type ContractProposalOption = { id: string; label: string; totalCents: number; signedAt: string };

/**
 * The accepted proposals a new contract may take (E8, spec §5.2): the obra's opportunity's; without one, the obra's
 * company's; never one that already serves a contract. The caller passes the obra only with the CRM (server-resolved).
 */
export async function contractProposalOptions(
  organizationId: string,
  obra: { opportunityId: string | null; companyId: string | null },
): Promise<ContractProposalOption[]> {
  const of = obra.opportunityId ? { opportunityId: obra.opportunityId } : obra.companyId ? { companyId: obra.companyId } : null;
  if (!of) return [];
  const rows = await tenantDb(organizationId).proposal.findMany({
    where: { ...of, status: "ACCEPTED", obraContract: { is: null } },
    orderBy: [{ decidedAt: "desc" }, { id: "asc" }],
    take: 50,
    select: { id: true, code: true, title: true, total: true, decidedAt: true },
  });
  return rows.map((p) => ({
    id: p.id,
    label: proposalLabel(p),
    totalCents: centsOf(p.total),
    signedAt: p.decidedAt ? brasiliaDay(p.decidedAt) : "",
  }));
}

/** The obra of a contract's receivable (Finance's form, spec §6): its id and code. */
export async function contractEntryObra(
  organizationId: string,
  obraContractId: string,
): Promise<{ obraId: string; code: string } | null> {
  const db = tenantDb(organizationId);
  const c = await db.obraContract.findFirst({ where: { id: obraContractId }, select: { obraId: true } });
  if (!c) return null;
  const obra = await db.obra.findFirst({ where: { id: c.obraId }, select: { id: true, code: true } });
  return obra ? { obraId: obra.id, code: obra.code } : null;
}

/** Whether the obra has a contract (the obra form shows the value read-only, spec §4.2). */
export async function obraHasContract(organizationId: string, obraId: string): Promise<boolean> {
  return (await tenantDb(organizationId).obraContract.findFirst({ where: { obraId }, select: { id: true } })) !== null;
}
```

- [ ] **Step 3: as leituras do Financeiro** (`src/lib/queries/finance.ts`):
  - `EntryRow` ganha `/** A contract's receivable (Obras etapa 5): the obra and its code, for the tag. */ contract:
    { obraId: string; obraCode: string } | null;`;
  - o `select` do `listFinanceEntries` ganha `obraId: true, obraContractId: true`; depois do `oppIds`:
    `const contractObraIds = uniq(entries.map((e) => (e.obraContractId ? e.obraId : null)));`; o `Promise.all` ganha
    um quarto item, `contractObraIds.length ? db.obra.findMany({ where: { id: { in: contractObraIds } }, select: { id:
    true, code: true } }) : []`, desestruturado como `obras`; `const obraCodes = new Map(obras.map((o) => [o.id,
    o.code]));`; e o `map` final ganha `contract: e.obraContractId && e.obraId ? { obraId: e.obraId, obraCode:
    obraCodes.get(e.obraId) ?? "—" } : null,`;
  - o `select` do `getFinanceEntry` ganha `obraContractId: true`.

- [ ] **Step 4: as actions** `src/app/actions/obra-contract.ts`:

```ts
"use server";

import { revalidatePath } from "next/cache";
import { getOrgContext, hasRole, type OrgContext } from "@/lib/tenant";
import { canUseScreen } from "@/lib/access";
import { hasFeatureByModules, hasModule } from "@/config/modules";
import { audit } from "@/lib/audit";
import type { AuditAction } from "@/config/audit";
import {
  createContract,
  deleteContract,
  postContractEntries,
  updateContract,
  type ContractActor,
  type ContractError,
  type ContractResult,
} from "@/lib/obras/contract";

export type ContractActionResult = { ok: true } | { ok: false; error: ContractError | "unauthorized" | "forbidden" | "unknown" };

/**
 * The contract's writes (spec contratos §5.2): the obras screen with its module (guide 04: an action is callable by its
 * id), then OWNER/ADMIN. Finance (hasFeatureByModules, as the Finance actions) and the CRM come from the company's
 * modules, resolved here, never from the client. The obra and its status are checked inside, under the lock.
 */
async function run(
  obraId: unknown,
  action: AuditAction,
  write: (organizationId: string, actor: ContractActor) => Promise<ContractResult>,
): Promise<ContractActionResult> {
  const ctx: OrgContext | null = await getOrgContext();
  if (!ctx || !canUseScreen(ctx, "obras")) return { ok: false, error: "unauthorized" };
  if (!hasRole(ctx.role, "ADMIN")) return { ok: false, error: "forbidden" };
  const actor: ContractActor = {
    userId: ctx.userId,
    finance: hasFeatureByModules(ctx.modules, "finance"),
    crm: hasModule(ctx.modules, "crm"),
  };
  try {
    const r = await write(ctx.organizationId, actor);
    if (r.ok && typeof obraId === "string") {
      await audit(ctx, { action, entity: "ObraContract", meta: { obraId } });
      revalidatePath(`/app/obras/${obraId}`);
      revalidatePath("/app/finance");
    }
    return r;
  } catch (error) {
    console.error("[obras] contract write failed", action, error);
    return { ok: false, error: "unknown" };
  }
}

export async function createContractAction(obraId: unknown, input: unknown): Promise<ContractActionResult> {
  return run(obraId, "obra_contract.created", (org, actor) => createContract(org, obraId, input, actor));
}

export async function updateContractAction(obraId: unknown, input: unknown): Promise<ContractActionResult> {
  return run(obraId, "obra_contract.updated", (org, actor) => updateContract(org, obraId, input, actor));
}

export async function deleteContractAction(obraId: unknown, version: unknown): Promise<ContractActionResult> {
  return run(obraId, "obra_contract.deleted", (org) => deleteContract(org, obraId, version));
}

export async function postContractEntriesAction(obraId: unknown, version: unknown): Promise<ContractActionResult> {
  return run(obraId, "obra_contract.posted", (org, actor) => postContractEntries(org, obraId, version, actor));
}
```

- [ ] **Step 5: o componente** `src/components/obras/obra-contract.tsx` (cliente; os tipos por `import type` da
  query, como no 7e):

```tsx
"use client";

import { useRef, useState } from "react";
import { X } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Input, Label, Textarea } from "@/components/ui/field";
import { MoneyInput } from "@/components/ui/money-input";
import { useConfirm } from "@/components/ui/confirm";
import { Link, useRouter } from "@/i18n/navigation";
import { formatBRL } from "@/lib/money";
import { formatDay } from "@/lib/obras/dates";
import { cn } from "@/lib/utils";
import { CONTRACT_NOTES_MAX, SPLIT_EVERY_MAX, splitInstallments, sumCents } from "@/lib/obras/contract-rules";
import { FINANCE_INSTALLMENTS_MAX } from "@/lib/validations/finance";
import {
  createContractAction,
  deleteContractAction,
  postContractEntriesAction,
  updateContractAction,
  type ContractActionResult,
} from "@/app/actions/obra-contract";
import type { ContractProposalOption, ObraContractView } from "@/lib/queries/obra-contracts";

const brl = (cents: number) => formatBRL(cents / 100);
const selectCls =
  "h-[42px] w-full rounded-lg border border-border bg-card px-3 text-sm focus-visible:border-brand focus-visible:outline-none";

export type ObraContractProps = {
  obraId: string;
  view: ObraContractView | null;
  /** OWNER/ADMIN, and the obra not ARCHIVED (spec §5.2, decision c). */
  canEdit: boolean;
  archived: boolean;
  /** The company's Finance is active (hasFeatureByModules, server-resolved; spec §5.5). */
  finance: boolean;
  /** The finance screen: the link to each receivable. */
  canOpenEntries: boolean;
  /** The new contract's form: the obra's value and dates. */
  prefill: { originalCents: number; startDate: string; endDate: string };
  /** The accepted proposals offered (only with the CRM, server-resolved; E8). */
  proposals: ContractProposalOption[];
  obraHasClient: boolean;
};

/** The Contrato tab (spec §5.7): the summary and the installments, or the form (create/edit) for OWNER/ADMIN. */
export function ObraContract(props: ObraContractProps) {
  const t = useTranslations("obras.contract");
  const [editing, setEditing] = useState(false);
  if (editing) return <ContractForm {...props} onClose={() => setEditing(false)} />;
  if (!props.view) {
    return (
      <div className="flex flex-col items-start gap-3 rounded-xl border border-dashed border-border p-6">
        <p className="text-muted-foreground">{t("empty")}</p>
        {props.archived ? <p className="text-sm text-muted-foreground">{t("archived")}</p> : null}
        {props.canEdit ? (
          <Button type="button" onClick={() => setEditing(true)}>
            {t("create")}
          </Button>
        ) : null}
      </div>
    );
  }
  return <ContractSummary {...props} view={props.view} onEdit={() => setEditing(true)} />;
}

function ContractSummary({
  obraId,
  view,
  canEdit,
  archived,
  finance,
  canOpenEntries,
  onEdit,
}: ObraContractProps & { view: ObraContractView; onEdit: () => void }) {
  const t = useTranslations("obras.contract");
  const router = useRouter();
  const confirm = useConfirm();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const withoutEntry = view.installments.filter((i) => i.state === "none").length;

  async function act(write: () => Promise<ContractActionResult>) {
    setError(null);
    setBusy(true);
    const r = await write();
    setBusy(false);
    if (!r.ok) {
      setError(t(`error.${r.error}`));
      return;
    }
    router.refresh();
  }
  async function onDelete() {
    if (!(await confirm({ description: t("deleteConfirm"), confirmLabel: t("delete"), variant: "danger" }))) return;
    await act(() => deleteContractAction(obraId, view.version));
  }

  const cards: [string, number][] = [
    [t("original"), view.originalCents],
    [t("current"), view.currentCents],
    [t("received"), view.receivedCents],
    [t("pending"), view.pendingCents],
  ];
  const dates: [string, string][] = [
    [t("signedAt"), view.signedAt],
    [t("startDate"), view.startDate],
    [t("endDate"), view.endDate],
  ];
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">{t("kindDates")}</p>
        {canEdit ? (
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" size="sm" disabled={busy} onClick={onEdit}>
              {t("edit")}
            </Button>
            <Button type="button" variant="outline" size="sm" disabled={busy} onClick={onDelete}>
              {t("delete")}
            </Button>
          </div>
        ) : null}
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {cards.map(([label, cents]) => (
          <div key={label} className="rounded-xl border border-border bg-card p-4">
            <p className="text-xs text-muted-foreground">{label}</p>
            <p className="mt-0.5 text-lg font-semibold tabular-nums">{brl(cents)}</p>
          </div>
        ))}
      </div>
      <dl className="grid gap-2 text-sm sm:grid-cols-3">
        {dates.map(([label, day]) => (
          <div key={label}>
            <dt className="text-muted-foreground">{label}</dt>
            <dd>{day ? formatDay(day) : "—"}</dd>
          </div>
        ))}
      </dl>
      {view.proposal ? (
        <p className="text-sm">
          <span className="text-muted-foreground">{t("proposal")}: </span>
          {view.proposal.label}
        </p>
      ) : null}
      {view.notes ? <p className="whitespace-pre-wrap text-sm">{view.notes}</p> : null}
      {archived ? <p className="text-sm text-muted-foreground">{t("archived")}</p> : null}
      {withoutEntry > 0 && !finance ? (
        <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm">{t("noFinance")}</p>
      ) : null}
      {withoutEntry > 0 && finance && canEdit ? (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-border p-3 text-sm">
          <span>{t("postHint", { count: withoutEntry })}</span>
          <Button type="button" size="sm" disabled={busy} onClick={() => act(() => postContractEntriesAction(obraId, view.version))}>
            {t("post")}
          </Button>
        </div>
      ) : null}
      {error ? (
        <p role="alert" className="text-sm text-red-500">
          {error}
        </p>
      ) : null}
      <div className="overflow-x-auto rounded-xl border border-border bg-card">
        <table className="w-full text-left text-sm">
          <caption className="sr-only">{t("installments")}</caption>
          <thead className="border-b border-border text-muted-foreground">
            <tr>
              <th className="px-4 py-3 font-medium">{t("colNumber")}</th>
              <th className="px-4 py-3 font-medium">{t("colDue")}</th>
              <th className="px-4 py-3 text-right font-medium">{t("colAmount")}</th>
              <th className="px-4 py-3 font-medium">{t("colState")}</th>
            </tr>
          </thead>
          <tbody>
            {view.installments.map((i) => (
              <tr key={i.id} className="border-b border-border last:border-0">
                <td className="px-4 py-3 tabular-nums">{i.number}</td>
                <td className="whitespace-nowrap px-4 py-3">{formatDay(i.dueDate)}</td>
                <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums">{brl(i.amountCents)}</td>
                <td className="px-4 py-3">
                  {i.state === "settled"
                    ? t("stateSettled", { day: formatDay(i.settledDay) })
                    : i.state === "pending"
                      ? t("statePending")
                      : t("stateNone")}
                  {i.entryId && canOpenEntries ? (
                    <>
                      {" · "}
                      <Link href={`/app/finance/entries/${i.entryId}`} className="text-brand hover:underline">
                        {t("openEntry")}
                      </Link>
                    </>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

type Row = { key: string; id?: string; number: number | null; dueDate: string; cents: number; locked: boolean };

function ContractForm({
  obraId,
  view,
  prefill,
  proposals,
  obraHasClient,
  onClose,
}: ObraContractProps & { onClose: () => void }) {
  const t = useTranslations("obras.contract");
  const router = useRouter();
  const nextKey = useRef(0);
  const [proposalId, setProposalId] = useState("");
  const [original, setOriginal] = useState(view ? view.originalCents : prefill.originalCents);
  const [signedAt, setSignedAt] = useState(view ? view.signedAt : "");
  const [startDate, setStartDate] = useState(view ? view.startDate : prefill.startDate);
  const [endDate, setEndDate] = useState(view ? view.endDate : prefill.endDate);
  const [notes, setNotes] = useState(view ? view.notes : "");
  const [rows, setRows] = useState<Row[]>(() =>
    (view?.installments ?? []).map((i) => ({
      key: i.id,
      id: i.id,
      number: i.number,
      dueDate: i.dueDate,
      cents: i.amountCents,
      locked: i.state === "settled",
    })),
  );
  // A split or a proposal replaces amounts the (uncontrolled) money inputs hold: a new revision remounts them.
  const [rev, setRev] = useState(0);
  const [splitN, setSplitN] = useState(1);
  const [splitFirst, setSplitFirst] = useState(view ? view.startDate : prefill.startDate);
  const [splitEvery, setSplitEvery] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const target = original + (view ? view.currentCents - view.originalCents : 0);
  const sum = sumCents(rows.map((r) => r.cents));

  function pickProposal(id: string) {
    setProposalId(id);
    const p = proposals.find((x) => x.id === id);
    if (!p) return;
    setOriginal(p.totalCents);
    if (p.signedAt) setSignedAt(p.signedAt);
    setRev((n) => n + 1);
  }
  function setRow(key: string, patch: Partial<Row>) {
    setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  }
  function addRow() {
    nextKey.current += 1;
    setRows((rs) => [...rs, { key: `n${nextKey.current}`, number: null, dueDate: "", cents: 0, locked: false }]);
  }
  /** Plan 8a, change 13: what is left to receive, over the installments not received; the received ones stay. */
  function split() {
    const locked = rows.filter((r) => r.locked);
    const parts = splitInstallments(target - sumCents(locked.map((r) => r.cents)), splitN, splitFirst, splitEvery);
    if (!parts) {
      setError(t("error.split_invalid"));
      return;
    }
    setError(null);
    setRows([
      ...locked,
      ...parts.map((p, i) => ({ key: `s${rev}-${i}`, number: null, dueDate: p.dueDate, cents: p.amountCents, locked: false })),
    ]);
    setRev((n) => n + 1);
  }
  async function save() {
    setError(null);
    setBusy(true);
    const installments = rows.map((r) => ({ ...(r.id ? { id: r.id } : {}), dueDate: r.dueDate, amountCents: r.cents }));
    const base = { kind: "DATES" as const, signedAt, startDate, endDate, originalCents: original, notes, installments };
    const r = view
      ? await updateContractAction(obraId, { ...base, version: view.version })
      : await createContractAction(obraId, { ...base, proposalId: proposalId || null });
    setBusy(false);
    if (!r.ok) {
      setError(t(`error.${r.error}`));
      return;
    }
    onClose();
    router.refresh();
  }

  return (
    <div className="flex max-w-4xl flex-col gap-5">
      {!view && proposals.length > 0 ? (
        <div>
          <Label htmlFor="contract-proposal">{t("proposal")}</Label>
          <select id="contract-proposal" value={proposalId} onChange={(e) => pickProposal(e.target.value)} className={selectCls}>
            <option value="">{t("proposalNone")}</option>
            {proposals.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
          {proposalId ? (
            <p className="mt-1 text-xs text-muted-foreground">{obraHasClient ? t("proposalClientKept") : t("proposalClientFill")}</p>
          ) : null}
        </div>
      ) : null}
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <Label htmlFor="contract-original">{t("original")}</Label>
          <MoneyInput
            key={`original-${rev}`}
            id="contract-original"
            defaultValue={original / 100}
            onValueChange={(v) => setOriginal(Math.round(v * 100))}
          />
        </div>
        <div>
          <Label htmlFor="contract-signed">{t("signedAt")}</Label>
          <Input id="contract-signed" type="date" value={signedAt} onChange={(e) => setSignedAt(e.target.value)} />
        </div>
        <div>
          <Label htmlFor="contract-start">{t("startDate")}</Label>
          <Input id="contract-start" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
        </div>
        <div>
          <Label htmlFor="contract-end">{t("endDate")}</Label>
          <Input id="contract-end" type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
        </div>
      </div>
      <div>
        <Label htmlFor="contract-notes">{t("notes")}</Label>
        <Textarea id="contract-notes" rows={3} maxLength={CONTRACT_NOTES_MAX} value={notes} onChange={(e) => setNotes(e.target.value)} />
      </div>

      <fieldset className="flex flex-col gap-3 rounded-xl border border-border p-4">
        <legend className="px-1 text-sm font-medium">{t("installments")}</legend>
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <Label htmlFor="split-n">{t("splitCount")}</Label>
            <Input
              id="split-n"
              type="number"
              min={1}
              max={FINANCE_INSTALLMENTS_MAX}
              value={splitN}
              onChange={(e) => setSplitN(Number(e.target.value))}
              className="w-24"
            />
          </div>
          <div>
            <Label htmlFor="split-first">{t("splitFirst")}</Label>
            <Input id="split-first" type="date" value={splitFirst} onChange={(e) => setSplitFirst(e.target.value)} />
          </div>
          <div>
            <Label htmlFor="split-every">{t("splitEvery")}</Label>
            <Input
              id="split-every"
              type="number"
              min={1}
              max={SPLIT_EVERY_MAX}
              value={splitEvery}
              onChange={(e) => setSplitEvery(Number(e.target.value))}
              className="w-24"
            />
          </div>
          <Button type="button" variant="outline" onClick={split}>
            {t("splitApply")}
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">{t("splitHint")}</p>
        <ul className="flex flex-col gap-2">
          {rows.map((r) => (
            <li key={r.key} className="grid items-center gap-2 sm:grid-cols-[3rem_1fr_1fr_auto]">
              <span className="text-sm tabular-nums text-muted-foreground">{r.number ?? "—"}</span>
              {r.locked ? (
                <>
                  <span className="text-sm">{formatDay(r.dueDate)}</span>
                  <span className="text-sm tabular-nums">{brl(r.cents)}</span>
                  <span className="text-xs text-muted-foreground">{t("lockedRow")}</span>
                </>
              ) : (
                <>
                  <div>
                    <Label htmlFor={`due-${r.key}`} className="sr-only">
                      {t("colDue")}
                    </Label>
                    <Input id={`due-${r.key}`} type="date" value={r.dueDate} onChange={(e) => setRow(r.key, { dueDate: e.target.value })} />
                  </div>
                  <div>
                    <Label htmlFor={`amount-${r.key}`} className="sr-only">
                      {t("colAmount")}
                    </Label>
                    <MoneyInput
                      key={`${r.key}-${rev}`}
                      id={`amount-${r.key}`}
                      defaultValue={r.cents / 100}
                      onValueChange={(v) => setRow(r.key, { cents: Math.round(v * 100) })}
                    />
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    aria-label={t("removeInstallment")}
                    onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))}
                  >
                    <X className="size-4" />
                  </Button>
                </>
              )}
            </li>
          ))}
        </ul>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Button type="button" variant="outline" size="sm" disabled={rows.length >= FINANCE_INSTALLMENTS_MAX} onClick={addRow}>
            {t("addInstallment")}
          </Button>
          <p className={cn("text-sm", sum === target ? "text-green-600" : "text-amber-600")}>
            {sum === target
              ? t("sumOk")
              : sum < target
                ? t("sumMissing", { sum: brl(sum), diff: brl(target - sum), total: brl(target) })
                : t("sumOver", { sum: brl(sum), diff: brl(sum - target), total: brl(target) })}
          </p>
        </div>
      </fieldset>
      {error ? (
        <p role="alert" className="text-sm text-red-500">
          {error}
        </p>
      ) : null}
      <div className="flex gap-2">
        <Button type="button" disabled={busy} onClick={save}>
          {busy ? t("saving") : t("save")}
        </Button>
        <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
          {t("cancel")}
        </Button>
      </div>
    </div>
  );
}
```

  Se `Label` não aceitar `className` ou o `MoneyInput` não aceitar `id`, o typecheck acusa: ajustar ao componente
  (um `<span className="sr-only">` dentro do `<label>`), e avisar na tabela.

- [ ] **Step 6: a página da obra** (`obras/[id]/page.tsx`):
  - imports: `hasFeatureByModules` junto do `hasModule` (`@/config/modules`); `import { contractProposalOptions,
    getObraContract } from "@/lib/queries/obra-contracts";`; `import { ObraContract } from
    "@/components/obras/obra-contract";`; `dateToDay` junto de `brasiliaDay, daysSince, formatDay`;
  - `TABS` ganha `"contrato"` depois de `"custos"`;
  - `const isAdmin = hasRole(ctx.role, "ADMIN");` e `const showValue = isAdmin || canUseScreen(ctx, "finance");` (com
    o comentário de hoje) sobem para antes do `const tabs = TABS.filter(...)`, e saem de onde estão;
  - o filtro ganha `&& (k !== "contrato" || showValue)`, com o comentário "The Contrato tab only with showValue
    (contratos §5.7): the money rule of the obra.";
  - depois do `const cost = ...`:

```ts
  // The Contrato tab (contratos §5.7): the contract; without one, OWNER/ADMIN get the form's proposals (CRM only).
  const contract = tab === "contrato" ? await getObraContract(ctx.organizationId, id) : null;
  const proposals =
    tab === "contrato" && !contract && isAdmin && obra.status !== "ARCHIVED" && hasModule(ctx.modules, "crm")
      ? await contractProposalOptions(ctx.organizationId, { opportunityId: obra.opportunityId, companyId: obra.companyId })
      : [];
```

  - e, no JSX, antes de `) : tab === "rdo" ? (`:

```tsx
      ) : tab === "contrato" ? (
        <ObraContract
          obraId={obra.id}
          view={contract}
          canEdit={isAdmin && obra.status !== "ARCHIVED"}
          archived={obra.status === "ARCHIVED"}
          finance={hasFeatureByModules(ctx.modules, "finance")}
          canOpenEntries={canFinance}
          prefill={{
            originalCents: obra.contractValue != null ? Math.round(obra.contractValue * 100) : 0,
            startDate: obra.startDate ? dateToDay(obra.startDate) : "",
            endDate: obra.endDate ? dateToDay(obra.endDate) : "",
          }}
          proposals={proposals}
          obraHasClient={obra.companyId !== null || obra.contactId !== null}
        />
```

- [ ] **Step 7: o formulário da obra.** `obras/[id]/edit/page.tsx`: `import { obraHasContract } from
  "@/lib/queries/obra-contracts";`, o `Promise.all` ganha `obraHasContract(ctx.organizationId, id)` (terceiro item,
  `hasContract`) e `<ObraForm id={obra.id} defaults={defaults} options={options} contractLocked={hasContract} />`.
  `obra-form.tsx`: a prop `/** The obra has a contract (contratos §4.2): the value is read-only and comes from it. */
  contractLocked?: boolean;`, os imports `Link` (`@/i18n/navigation`) e `formatBRL` (`@/lib/money`) se faltarem, e o
  bloco do valor:

```tsx
          <div>
            <Label htmlFor="contractValue">{t("form.contractValue")}</Label>
            {contractLocked ? (
              <>
                {/* Read-only, not disabled: the payload still carries the value (updateObra compares it). */}
                <Input id="contractValue" readOnly value={formatBRL(contractValue)} />
                <p className="mt-1 text-xs text-muted-foreground">
                  {t("form.contractLocked")}{" "}
                  <Link href={`/app/obras/${id}?tab=contrato`} className="text-brand hover:underline">
                    {t("form.contractLockedLink")}
                  </Link>
                </p>
              </>
            ) : (
              <>
                <MoneyInput id="contractValue" defaultValue={contractValue} onValueChange={setContractValue} />
                <p className="mt-1 text-xs text-muted-foreground">{t("form.contractValueHint")}</p>
              </>
            )}
          </div>
```

- [ ] **Step 8: o Financeiro na tela.**
  - `finance/entries/[id]/page.tsx`: `import { contractEntryObra } from "@/lib/queries/obra-contracts";`; depois do
    `options`:

```ts
  // Contratos §6: a contract's receivable shows its five locked fields read-only, with the obra's code (server-resolved).
  const contractObra = entry.obraContractId ? await contractEntryObra(ctx.organizationId, entry.obraContractId) : null;
  const contractLock = entry.obraContractId
    ? {
        obraCode: contractObra?.code ?? "—",
        href: contractObra && canUseScreen(ctx, "obras") ? `/app/obras/${contractObra.obraId}?tab=contrato` : null,
      }
    : undefined;
```

    e `<EntryForm ... contractLock={contractLock} />`.
  - `entry-form.tsx`: os imports `import { Link } from "@/i18n/navigation";` (o `useRouter` já vem dali) e `import {
    formatBRL } from "@/lib/money";`; a prop `/** A contract's receivable (contratos §6): type, amount, due date, obra
    and activity read-only (not disabled: they still go in the form). */ contractLock?: { obraCode: string; href:
    string | null };`; e:
    - no topo do `<form>`, antes do toggle:

```tsx
      {contractLock ? (
        <p className="rounded-lg border border-border bg-muted/40 p-3 text-sm">
          {t("contractLock", { code: contractLock.obraCode })}{" "}
          {contractLock.href ? (
            <Link href={contractLock.href} className="text-brand hover:underline">
              {t("contractLockLink")}
            </Link>
          ) : null}
        </p>
      ) : null}
```

    - o toggle do tipo (`<div className="flex gap-2">` com os dois botões) só sem `contractLock`; com ele,
      `<p className="text-sm font-medium">{t(\`type.${type}\`)}</p>` (o hidden `type` continua);
    - o valor: com `contractLock`, `<Input id="amount" readOnly value={formatBRL(defaults.amount)} />` e `<input
      type="hidden" name="amount" value={defaults.amount.toFixed(2)} />`; sem, o `MoneyInput` de hoje;
    - o vencimento: com `contractLock`, `<Input id="dueDate" name="dueDate" type="date" readOnly
      defaultValue={defaults.dueDate} />`, sem os atalhos; sem, o de hoje;
    - a obra (com `obras`): com `contractLock`, o select vira `<Input id="obraId-view" readOnly value={obras.find((o) =>
      o.id === obraId)?.name ?? "—"} />` com `<input type="hidden" name="obraId" value={obraId} />`, e a atividade,
      `<Input readOnly value="—" aria-label={t("field.activity")} />`; o hidden `activityId` continua.
  - `entries-table.tsx`: a prop `canObras: boolean` (`EntriesTable({ rows, canObras })`); `import { useToast } from
    "@/components/ui/toast";` e `const toast = useToast();`; o `onDelete` passa a mostrar o erro:

```ts
    start(async () => {
      const r = await deleteEntry(r0.id);
      if (!r.ok) toast(t(`error.${r.error}`), { variant: "error" });
      router.refresh();
    });
```

    (com o parâmetro renomeado para `r0` na assinatura, `async function onDelete(r0: EntryRow)`, e `r0.description` no
    `confirm`); o botão de apagar só quando `!r.contract`; e a etiqueta, depois de `<p
    className="font-medium">{r.description}</p>` nas duas vistas (cartão e tabela):

```tsx
                    {r.contract ? (
                      canObras ? (
                        <Link
                          href={`/app/obras/${r.contract.obraId}?tab=contrato`}
                          aria-label={t("contractTagAria", { code: r.contract.obraCode })}
                          className="mt-0.5 inline-flex rounded-full bg-brand/10 px-2 py-0.5 text-xs text-brand hover:underline"
                        >
                          {t("contractTag")}
                        </Link>
                      ) : (
                        <span className="mt-0.5 inline-flex rounded-full bg-brand/10 px-2 py-0.5 text-xs text-brand">
                          {t("contractTag")}
                        </span>
                      )
                    ) : null}
```

  - `finance/entries/page.tsx`: `import { canUseScreen } from "@/lib/access";` e `<EntriesTable rows={rows}
    canObras={canUseScreen(ctx, "obras")} />`.

- [ ] **Step 9: o 7e na tela.** `src/lib/queries/budget-obra.ts`: `ObraTarget` ganha `/** The obra has a contract
  (contratos §4.2): its value is the contract's; the panel hides the box. */ hasContract: boolean`; no `obraTargets`,
  antes do `row`:

```ts
  const ids = [...same, ...others].map((r) => r.id);
  const withContract = new Set(
    ids.length > 0
      ? (await db.obraContract.findMany({ where: { obraId: { in: ids } }, select: { obraId: true } })).map((c) => c.obraId)
      : [],
  );
```

  e o `row` ganha `hasContract: withContract.has(r.id),`; o doc ("At most three reads") passa a "At most four reads".
  Em `scripts/check-orcamentos-db.ts`: no caso "the destination list", o `deepEqual` da obra livre ganha
  `hasContract: false`; no caso "7e with the obra's contract" (Task 2), logo depois do `rawObra` e do contrato:

```ts
  const target = (await obraTargets(ctx.orgA, b.budgetId)).find((o) => o.id === obra.id);
  assert.equal(target?.hasContract, true, "the destination list knows the contract: the panel hides the box");
```
  `budget-obra-button.tsx`: no `submit`, `budgetToObraAction(versionId, obra.id, level, replace, setContract &&
  !obra.hasContract)`; e o `<label>` da caixa vira:

```tsx
          {obra.hasContract ? (
            <p className="mt-1 text-muted-foreground">{t("contractLocked")}</p>
          ) : (
            <label className="mt-1 flex items-center gap-2">
              <input type="checkbox" checked={setContract} onChange={(e) => setSetContract(e.target.checked)} />
              {t("setContract", { price: brl(Number(price)) })}
            </label>
          )}
```

- [ ] **Step 10: o i18n** (pt e en, pelo `$S/add-i18n-obj.js`, com os arquivos de entrada em `$S/8a/`). 83 chaves:
  - `[["obras"], "contract", {…45 textos}]` e `[["obras", "contract"], "error", {…22 erros}]`;
  - `[["obras", "tabs"], "contrato", …]`, `[["obras", "error"], "has_contract", …]`, `[["obras", "form"],
    "contractLocked", …]`, `[["obras", "form"], "contractLockedLink", …]`;
  - `[["finance", "error"], "contract", …]` e, em `finance`, `contractLock`, `contractLockLink`, `contractTag`,
    `contractTagAria`;
  - `[["orcamentos", "toObra"], "contractLocked", …]`, `[["orcamentos", "toObra", "error"], "has_contract", …]`;
  - `[["audit", "actions"], "obra_contract", { created, updated, deleted, posted }]`, `[["audit", "entities"],
    "ObraContract", …]`.

  | Chave | pt | en |
  |---|---|---|
  | `obras.contract.empty` | Esta obra ainda não tem contrato. | This site has no contract yet. |
  | `create` | Criar contrato | Create contract |
  | `edit` | Editar contrato | Edit contract |
  | `delete` | Apagar contrato | Delete contract |
  | `deleteConfirm` | Apagar o contrato? As parcelas e as contas pendentes dele saem do Financeiro. | Delete the contract? Its installments and pending receivables leave Finance. |
  | `cancel` | Cancelar | Cancel |
  | `save` | Salvar contrato | Save contract |
  | `saving` | Salvando… | Saving… |
  | `kindDates` | Recebimento por data | Paid by dates |
  | `original` | Valor original | Original value |
  | `current` | Valor vigente | Current value |
  | `received` | Recebido | Received |
  | `pending` | A receber | Receivable |
  | `signedAt` | Assinado em | Signed on |
  | `startDate` | Início | Start |
  | `endDate` | Término | End |
  | `notes` | Observações | Notes |
  | `proposal` | Proposta aceita | Accepted proposal |
  | `proposalNone` | Nenhuma | None |
  | `proposalClientFill` | A obra não tem cliente: ele vem da proposta. | The site has no client: it comes from the proposal. |
  | `proposalClientKept` | A obra já tem cliente, que fica como está. | The site already has a client, which stays as it is. |
  | `installments` | Parcelas | Installments |
  | `colNumber` | Nº | No. |
  | `colDue` | Vencimento | Due date |
  | `colAmount` | Valor | Amount |
  | `colState` | Situação | Status |
  | `statePending` | Pendente | Pending |
  | `stateSettled` | Recebida em {day} | Received on {day} |
  | `stateNone` | Sem conta no Financeiro | No receivable in Finance |
  | `openEntry` | Ver no Financeiro | View in Finance |
  | `addInstallment` | Adicionar parcela | Add installment |
  | `removeInstallment` | Tirar esta parcela | Remove this installment |
  | `splitCount` | Dividir em | Split into |
  | `splitFirst` | Primeira em | First on |
  | `splitEvery` | A cada (meses) | Every (months) |
  | `splitApply` | Dividir | Split |
  | `splitHint` | Divide o que falta receber e substitui as parcelas não recebidas. | Splits what is left to receive and replaces the installments not received. |
  | `sumOk` | As parcelas somam o valor do contrato. | The installments add up to the contract value. |
  | `sumMissing` | As parcelas somam {sum}: faltam {diff} para {total}. | The installments add up to {sum}: {diff} short of {total}. |
  | `sumOver` | As parcelas somam {sum}: passam {diff} de {total}. | The installments add up to {sum}: {diff} over {total}. |
  | `noFinance` | O Financeiro não está ativo: as parcelas ainda não são contas a receber. | Finance is not active: the installments are not receivables yet. |
  | `post` | Lançar no Financeiro | Post to Finance |
  | `postHint` | {count, plural, one {# parcela sem conta} other {# parcelas sem conta}} no Financeiro. | {count, plural, one {# installment} other {# installments}} without a receivable in Finance. |
  | `archived` | Obra arquivada: o contrato é só leitura. | Archived site: the contract is read-only. |
  | `lockedRow` | Recebida: não muda | Received: locked |
  | `obras.contract.error.unauthorized` | Sem acesso ao contrato. | No access to the contract. |
  | `forbidden` | Só o dono e os administradores mexem no contrato. | Only the owner and admins change the contract. |
  | `invalid` | Confira os campos: datas entre 2000 e 2100 e cada parcela com vencimento e valor. | Check the fields: dates between 2000 and 2100 and each installment with a due date and an amount. |
  | `not_found` | Obra ou contrato não encontrado; recarregue. | Site or contract not found; reload. |
  | `unknown` | Não foi possível salvar. Tente de novo. | Could not save. Try again. |
  | `closed` | Obra arquivada: o contrato é só leitura. | Archived site: the contract is read-only. |
  | `exists` | Esta obra já tem contrato; recarregue. | This site already has a contract; reload. |
  | `stale` | O contrato mudou; recarregue. | The contract changed; reload. |
  | `received` | Uma parcela foi recebida no Financeiro agora; recarregue. | An installment was just received in Finance; reload. |
  | `sum_mismatch` | As parcelas precisam somar o valor do contrato, ao centavo. | The installments must add up to the contract value, to the cent. |
  | `too_large` | Valor alto demais. | Value too high. |
  | `dates_too_large` | Um contrato por data vai até R$ 11.999.999.998,80: 120 parcelas de R$ 99.999.999,99, o teto do Financeiro. | A contract by dates goes up to R$ 11,999,999,998.80: 120 installments of R$ 99,999,999.99, the Finance ceiling. |
  | `installment_too_large` | Cada parcela vai até R$ 99.999.999,99, o teto do Financeiro. | Each installment goes up to R$ 99,999,999.99, the Finance ceiling. |
  | `too_many_installments` | Até 120 parcelas. | Up to 120 installments. |
  | `end_before_start` | O término fica antes do início. | The end is before the start. |
  | `proposal_taken` | Essa proposta acabou de ir para outro contrato. | That proposal just went to another contract. |
  | `proposal_invalid` | Essa proposta não serve: ela precisa estar aceita, ser desta empresa e não servir a outro contrato. | That proposal can't be used: it must be accepted, belong to this company and not serve another contract. |
  | `has_receipts` | O contrato tem parcela recebida: não pode ser apagado. | The contract has a received installment: it can't be deleted. |
  | `has_measurements` | O contrato tem medição fechada: não pode ser apagado. | The contract has a closed measurement: it can't be deleted. |
  | `has_amendments` | O contrato tem aditivo: não pode ser apagado. | The contract has an amendment: it can't be deleted. |
  | `no_finance` | O Financeiro não está ativo. | Finance is not active. |
  | `split_invalid` | Para dividir: de 1 a 120 parcelas, a data da primeira e um intervalo de 1 a 12 meses, com ao menos R$ 0,01 por parcela. | To split: 1 to 120 installments, the first one's date and an interval of 1 to 12 months, with at least R$ 0.01 each. |
  | `obras.tabs.contrato` | Contrato | Contract |
  | `obras.error.has_contract` | O valor do contrato agora vem da aba Contrato. | The contract value now comes from the Contract tab. |
  | `obras.form.contractLocked` | Vem do contrato da obra. | Comes from the site's contract. |
  | `obras.form.contractLockedLink` | Abrir o contrato | Open the contract |
  | `finance.error.contract` | Esta conta vem do contrato de uma obra: valor, vencimento, tipo, obra e atividade mudam pelo contrato, e ela não se apaga aqui. | This receivable comes from a site's contract: amount, due date, type, site and activity change through the contract, and it can't be deleted here. |
  | `finance.contractLock` | Vem do contrato da obra {code}: valor, vencimento, tipo, obra e atividade mudam pelo contrato. | Comes from the contract of site {code}: amount, due date, type, site and activity change through the contract. |
  | `finance.contractLockLink` | Abrir o contrato | Open the contract |
  | `finance.contractTag` | Contrato | Contract |
  | `finance.contractTagAria` | Conta do contrato da obra {code} | Receivable of the contract of site {code} |
  | `orcamentos.toObra.contractLocked` | Esta obra tem contrato: o valor vem da aba Contrato. | This site has a contract: its value comes from the Contract tab. |
  | `orcamentos.toObra.error.has_contract` | A obra tem contrato: o valor vem da aba Contrato. Desmarque a troca do valor. | The site has a contract: its value comes from the Contract tab. Untick the value change. |
  | `audit.actions.obra_contract.created` | Criou o contrato de uma obra | Created a site's contract |
  | `updated` | Alterou o contrato de uma obra | Changed a site's contract |
  | `deleted` | Apagou o contrato de uma obra | Deleted a site's contract |
  | `posted` | Lançou parcelas do contrato no Financeiro | Posted contract installments to Finance |
  | `audit.entities.ObraContract` | Contrato da obra | Site contract |

  A paridade: `python` conta as folhas dos dois arquivos (iguais, 4749 → 4832). `CLAUDE.md`: "(4749 hoje)" →
  "(4832 hoje)". README §7, na lista das telas de Obras: "a aba Contrato (8a: o contrato do cliente por data, com as
  parcelas e as contas a receber; só com o valor da obra à vista)".

- [ ] **Step 11:** `npm run measure:contratos` (a medida da Task 2, Step 7; acima de 3 s: parar); as validações
  (`check:contratos:db` 14); commit "[Obras] - Adiciona a aba Contrato e a trava do contrato no Financeiro"; o hash, a
  medida e as mutações ao auditor.

- [ ] **Mutações da Task 3:**

  | # | Mutação | Cai |
  |---|---|---|
  | M23 | `obraTargets` com `hasContract: false` sempre | o caso "7e with the obra's contract" do `check:orcamentos:db` (o `hasContract` da obra com contrato) |
  | M24 | `getObraContract` somando a pendente no recebido | C13 |
  | M25 | `contractProposalOptions` sem o `obraContract: { is: null }` | C13 (a tomada continua oferecida) |
  | M26 | `listFinanceEntries` sem o `contract` (sempre `null`) | C14 |
  | M27 | `contractEntryObra` sem o `tenantDb` da obra (o Prisma cru, sem o filtro) | C13 (a empresa B lê o código) |

### Task 4: a prova local e o PR em rascunho

- [ ] **Step 1: a semente** `$S/8a/seed-8a.ts` (fora do repositório; molde da do 7e, tag `TESTE-8A`), na Empresa Teste
  local, com o Financeiro e o CRM: a obra "Obra 8A" (ACTIVE, com cliente, valor do contrato e datas), a "Obra 8A
  arquivada" (ARCHIVED), uma proposta ACCEPTED da empresa da "Obra 8A sem cliente" (uma terceira obra, sem empresa nem
  contato, com a mesma oportunidade da proposta), e dois membros de teste: um MEMBER com a tela `finance` (vê a aba,
  sem botões) e um MEMBER sem `finance` (não vê a aba). E uma segunda empresa local de teste (tag `TESTE-8A`) com Obras
  e o Financeiro DORMANT, com um ADMIN de teste e uma obra. Os JWT só contra o banco local, com validade de até 2 h,
  apagados no down e nunca impressos. O `down` apaga na ordem do `wipe` (contratos primeiro) e o `info` conta 0.
- [ ] **Step 2: o roteiro** `$S/8a/8a_tela.py`, uma fase por comando (fase False ou medida acima de 3 s: PARAR e mandar
  ao auditor; nunca repetir uma fase que parou no meio):
  - **tela:** a aba Contrato na "Obra 8A" com "Esta obra ainda não tem contrato" e "Criar contrato"; o formulário com o
    valor e as datas da obra; sem a escolha "por medição";
  - **criar** (clique que grava 1): "Dividir em 3" → as três parcelas (a sobra na última) → "Salvar contrato" → o
    resumo, as parcelas "Pendente" com "Ver no Financeiro"; na lista do Financeiro, as três contas com a etiqueta
    "Contrato"; na aba Geral, o valor do contrato e o "a receber";
  - **editar** (clique 2): a parcela 1 com outro valor e data, a 3 tirada, uma nova → os números 1, 2 e 4; a soma
    errada mostra "faltam" antes de salvar;
  - **financeiro** (cliques 3–4): a conta da parcela 1 abre com o aviso, o tipo, o valor, o vencimento e a obra só
    leitura; mudar a descrição e salvar → grava; "Marcar como recebida" na lista → a aba mostra "Recebida em";
  - **obra** (clique 5): o formulário da obra com o valor só leitura e o link; salvar outro nome → grava;
  - **7e** (sem gravar): o painel "Virar previsto" de um orçamento aprovado com a "Obra 8A" escolhida → sem a caixa,
    com "Esta obra tem contrato";
  - **apagar** (cliques 6–7): "Apagar contrato" → "tem parcela recebida"; desfeita a baixa na lista, "Apagar" → a aba
    volta ao vazio, as contas saem do Financeiro, o valor da obra fica;
  - **proposta** (clique 8): na "Obra 8A sem cliente", escolher a proposta → o valor e a data vêm dela, o aviso "o
    cliente vem da proposta" → salvar → a obra com o cliente da proposta;
  - **arquivada:** a aba só leitura, sem botões;
  - **membro com `finance`:** a aba sem botões; **membro sem `finance`:** sem a aba (e `?tab=contrato` cai na Geral);
  - **sem o Financeiro** (a segunda empresa; clique 9): criar → o aviso "as parcelas ainda não são contas a receber",
    sem "Lançar no Financeiro";
  - **chamadas** (o caminho do 7e: POST com o header `Next-Action`, o id do manifesto, o cookie do arquivo direto
    para o curl por `-H @arquivo`, nunca impresso). Antes e depois, pelo banco: os contratos, as parcelas e as contas
    das duas empresas, iguais.
    - `updateEntry(<a conta da parcela 2>, <o formulário com outro valor>)` → `contract`;
    - `deleteEntry(<a conta da parcela 2>)` → `contract`;
    - `updateObra(<a "Obra 8A">, <o formulário com outro valor>)` → `has_contract`;
    - `createContractAction(<a obra arquivada>, …)`: sem sessão e com o membro sem `finance` → `unauthorized`/`forbidden`
      (o membro tem a tela `obras`: `forbidden`); com o admin → `closed`;
    - `deleteContractAction(<a "Obra 8A">, <o version>)` com o membro com `finance` → `forbidden`.
  - **Mutações das fases** (cada uma sozinha, desfeita, com o dev reiniciado se o Turbopack não pegar):

    | # | Mutação | Cai |
    |---|---|---|
    | M28 | tirar o `hasRole` do `run` das actions | chamadas (`closed` ou `ok` no lugar do `forbidden`) |
    | M29 | a aba sem o `showValue` no filtro | membro sem `finance` (a aba aparece) |
    | M30 | o `updateEntry` sem o bloco do contrato | chamadas (o valor muda) |
    | M31 | o `canEdit` sem o `isAdmin` | membro com `finance` (os botões aparecem) |
    | M32 | o formulário da obra sem o `contractLocked` | obra (o campo editável) |

  - **en:** a aba, o formulário e o aviso do Financeiro em inglês.
  - Os cliques que gravam vão à caixa do responsável (um item por clique), com o aviso ao auditor antes.
- [ ] **Step 3:** o down, o info com tudo 0, o dev parado; o corpo do PR ao auditor (**Migration em produção: SIM**,
  com os três arquivos, o passo 0 e a conferência; a tabela "Mudanças fora da spec"), sem o caminho do scratchpad; o
  push e o PR em rascunho pela caixa.

## Depois do merge: a prova em produção

Na Empresa Teste do responsável (nunca na empresa do piloto nem na empresa de teste de outra pessoa): antes, conferir
só lendo que ela tem Obras e o Financeiro instalados e uma obra ACTIVE sem contrato; senão, avisar o auditor e o
responsável. Depois, cada clique com o "pode" do auditor e a hora lida: criar um contrato de 2 parcelas → conferir as
2 contas no Financeiro (a etiqueta, o valor, o vencimento) → apagar o contrato → as contas saem, o valor da obra fica.
A caixa diz que o valor do contrato da obra fica com o último valor.

## Fora deste PR

- Os aditivos (8b); as medições, o tipo "por medição" e as recusas no cronograma (8c); o PDF do boletim (8d ou 8c).
- O teto de 1.000 parcelas do contrato somado (8b).
- A categoria das contas no contrato e reescrever as contas quando o cliente da obra muda (spec §10).
- A data da lista do Financeiro (`fmtDate` lê no fuso do navegador uma data gravada à meia-noite UTC): é de antes do
  8a e vale para toda conta; fica anotada para o auditor, sem mudança aqui.

## Autorrevisão

- **A spec:** §1 (E1–E12: E2 um por obra pelo `@unique`; E3/P10 só DATES; E6 as contas ao salvar; E8 a proposta; o
  resto é do 8b/8c); §2 (o 8a); §3 (o modelo inteiro na Task 1, as datas `@db.Date` com `dayToDate`/`dateToDay`, a
  coerência do §3.2 no `coherent`); §3.3 (os tetos do 8a no `checkContractInput` e no zod; os do 8b/8c ficam com eles);
  §4 (o cliente na obra, D11; o `contractValue` derivado e travado, D12, D13); §5.1–§5.7 (D2–D10, D15); §6 (D14, a
  tabela P3 acima); §9 (os checks, as mutações, a limpeza P12, o `check:isolation`, os guias 03 e 06; o guia 04 não
  muda, porque a aba usa a tela `obras` e o `showValue`; o guia 05 só no PR do PDF); a migration em arquivos `.sql`.
- **As mutações do §9:** tirar a recusa do `deleteEntry` (M9), o `updateEntry` gravando o valor (M4, e M30 na prova),
  a guarda PENDING na edição (M10), a trava na criação (M11), a sobra na primeira (M1), o `has_contract` do
  `updateObra` (M12).
- **Os nomes:** `lockObraContract`, `createContract`, `updateContract`, `deleteContract`, `postContractEntries`,
  `updateObraRow`, `deleteFinanceEntry`, `getObraContract`, `contractProposalOptions`, `contractEntryObra`,
  `obraHasContract`, `centsOf`, `moneyOf`, `splitInstallments`, `checkContractInput`, `contractEntryRefusal`,
  `contractEntryFreeData`, `ContractActor`, `ContractHooks`, `ObraContractView` iguais em todas as tasks.
