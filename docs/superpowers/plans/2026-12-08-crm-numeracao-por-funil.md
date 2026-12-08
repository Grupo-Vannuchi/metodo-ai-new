# CRM — numeração da oportunidade por funil — plano

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.
> Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** o código da oportunidade ("0007/26") passa a ser sequencial por funil, e não mais por empresa.

**Architecture:** um helper único toma a trava do funil e devolve o próximo número. Os três caminhos que criam
oportunidade passam a usá-lo. Também entra um ajuste visual nos títulos de seção dos formulários (o `<legend>`).

**Tech Stack:** Next.js 16, Prisma 6 (PrismaPg), Postgres (`pg_advisory_xact_lock`), Tailwind 4.

## Pedido e decisão

- **O pedido**, do chefe do Eduardo, repassado pelo auditor: "altera somente que cada número de oportunidade deve ser
  sequencial para cada funil por que hoje tá sequencial para todo os funis".
- **A decisão do Eduardo (08/12/2026)**, pela caixa de perguntas: "Seguir do maior; 2027 do zero (Recomendado)".
  - Os códigos que já existem não mudam.
  - Até 31/12, cada funil continua a partir do maior número dele.
  - Em 01/01/2027, cada funil começa em 0001/27.
  - Nada que já foi citado em proposta ou mensagem muda.

## Global Constraints

- **O formato não muda:** "NNNN/AA", sem a sigla do funil (o pedido diz "somente").
- **Sem migration** e sem mudança de dados.
- **Trocar de funil não renumera**, porque o código é a identidade da oportunidade. Em
  [opportunities.ts](../../../src/app/actions/opportunities.ts), isso vale ao mover para uma etapa de outro funil
  (~linha 171) e ao editar (~linha 230).
- **Sem índice único** em (empresa, funil, ano, número). Uma oportunidade movida pode levar um número que já existe no
  funil de destino, então a única proteção é a trava.
- **O ano é o de Brasília**, nunca o `getFullYear()` do servidor em UTC (de 21h de 31/12 em diante, o UTC já está no
  ano seguinte).
- **Antes de cada commit:** `bash $S/cinco.sh && npm run check:obras && npm run check:page-guards`, mais o check
  novo.

## Como é hoje

Três caminhos geram o código, cada um com a sua cópia da conta. A conta é o maior `seqNumber` da **empresa** no ano
+ 1, sem trava, com o ano em UTC:
- [actions/opportunities.ts:84-98](../../../src/app/actions/opportunities.ts): `createOpportunity`;
- [lib/crm/contacts-to-funnel.ts:61-88](../../../src/lib/crm/contacts-to-funnel.ts): em lote, `first + i`;
- [lib/whatsapp-agent/tools.ts:208](../../../src/lib/whatsapp-agent/tools.ts): a oportunidade criada pelo agente.

Os defeitos antigos que este fix fecha junto:
- sem trava, duas criações ao mesmo tempo pegam o mesmo número;
- o ano em UTC.

Nenhuma busca supõe código único: a única leitura por código é o `contains` da busca
([queries/crm.ts:71](../../../src/lib/queries/crm.ts)).

---

### Task 1: o helper e os três caminhos

**Files:**
- Modify: `src/lib/obras/dates.ts`: o novo `brasiliaYear(now): number`, e o `brasiliaYear2` passa a derivar dele.
- Create: `src/lib/crm/opportunity-code.ts`.
- Modify: `src/app/actions/opportunities.ts`, `src/lib/crm/contacts-to-funnel.ts`, `src/lib/whatsapp-agent/tools.ts`.

**Interfaces:**
- Produces:
  - `opportunityCode(seqNumber: number, seqYear: number): string`, que devolve "0007/26";
  - `takeOpportunityNumbers(tx, organizationId: string, pipelineId: string): Promise<{ seqYear: number; first: number }>`. O lote numera `first + i` dentro da mesma transação e da mesma trava.

- [ ] **Step 1: o helper**

```ts
// src/lib/crm/opportunity-code.ts
import type { Prisma } from "@prisma/client";
import { brasiliaYear } from "@/lib/obras/dates";

/** "0007/26": the number with 4 digits and the two-digit year. Pure: the check script imports it. */
export function opportunityCode(seqNumber: number, seqYear: number): string {
  return `${String(seqNumber).padStart(4, "0")}/${String(seqYear).slice(-2)}`;
}

/**
 * The next number of an opportunity in a FUNNEL (pipeline), in the Brasília year: the highest of that
 * funnel and year + 1, never a count. Runs inside the caller's transaction and first takes the funnel's lock, so two
 * creations at once read the highest one after the other and never take the same number. No unique index backs it:
 * moving an opportunity to another funnel keeps its code (it is its identity), so a funnel may hold a number of its
 * own sequence brought from outside. A funnel that already has numbers this year goes on from its highest; a new year
 * starts each funnel at 1.
 */
export async function takeOpportunityNumbers(
  tx: Pick<Prisma.TransactionClient, "$queryRaw" | "opportunity">,
  organizationId: string,
  pipelineId: string,
): Promise<{ seqYear: number; first: number }> {
  await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtext(${`opp_code:${organizationId}:${pipelineId}`}))`;
  const seqYear = brasiliaYear();
  const last = await tx.opportunity.findFirst({
    where: { organizationId, pipelineId, seqYear },
    orderBy: { seqNumber: "desc" },
    select: { seqNumber: true },
  });
  return { seqYear, first: (last?.seqNumber ?? 0) + 1 };
}
```

- O lote (`contacts-to-funnel`) usa `first + i` dentro da mesma transação, que ainda segura a trava.
- A chave da trava não leva o ano. Uma criação às 23:59 e outra às 00:00 pegam anos diferentes e não disputam
  número.

- [ ] **Step 2: o `brasiliaYear`**

```ts
// src/lib/obras/dates.ts
/** The year of `now` in Brasília (2026). */
export function brasiliaYear(now: Date = new Date()): number {
  return Number(brasiliaDay(now).slice(0, 4));
}

/** Two-digit year of `now` in Brasília ("26"), for the obra code. */
export function brasiliaYear2(now: Date = new Date()): string {
  return String(brasiliaYear(now)).slice(-2);
}
```

- [ ] **Step 3: os três caminhos**

Em cada um, o `new Date().getFullYear()` e a cópia da conta saem. Dentro da transação que já existe, antes do
`create` ou do `createMany`:

```ts
const { seqYear, first } = await takeOpportunityNumbers(tx, organizationId, stage.pipelineId);
// createOpportunity e o agente: seqYear, seqNumber: first, code: opportunityCode(first, seqYear)
// contacts-to-funnel (lote): seqYear, seqNumber: first + i, code: opportunityCode(first + i, seqYear)
```

- No `createOpportunity`, o `pipelineId` vem da etapa escolhida (`stage.pipelineId`), que hoje já vai para o
  `create`. Confiro na execução de onde ele sai.
- O comentário "per org/year sequence" de cada caminho passa a dizer "per funnel and Brasília year".

- [ ] **Step 4: conferir que não sobrou cópia**

Run: `grep -rn "getFullYear\|seqNumber: \"desc\"" src/app/actions/opportunities.ts src/lib/crm/contacts-to-funnel.ts src/lib/whatsapp-agent/tools.ts`
Expected: nenhuma linha. Só o helper ordena por `seqNumber`.

### Task 2: os testes

**Files:**
- Create: `scripts/check-opportunity-code.ts`, que vira `npm run check:opp-code`, sem banco.
- Create: `scripts/check-opportunity-code-db.ts`, que vira `npm run check:opp-code:db`, no Postgres local, com o
  `assertLocalDatabase` de `scripts/lib/local-db.ts`.
- Modify: `package.json` (os dois scripts).

- [ ] **Step 1: o check sem banco** (`check:opp-code`)
  - `opportunityCode(7, 2026)` dá "0007/26", e `opportunityCode(12345, 2027)` dá "12345/27".
  - `brasiliaYear(new Date("2026-12-31T23:30:00Z"))` dá 2026: são 20:30 em Brasília, e o UTC já estaria em 2027
    à meia-noite.
  - `brasiliaYear(new Date("2027-01-01T02:59:00Z"))` dá 2026; `brasiliaYear(new Date("2027-01-01T03:00:00Z"))` dá
    2027.
- [ ] **Step 2: o check com banco** (`check:opp-code:db`)
  - Cria uma empresa sintética (`OPP-CODE-<stamp>`) com dois funis, sempre apagada no fim, mesmo se algo falhar.
  - **Por funil:** o funil A com 0629/ano e o funil B com 0635/ano. O próximo de A é 0630, e o próximo de B é 0636.
  - **O funil novo** começa em 0001.
  - **O ano anterior não conta:** um número de 2025 no funil não muda o próximo de 2026.
  - **Ao mesmo tempo:** 10 criações em paralelo no mesmo funil (`Promise.all` de transações com o helper) saem com
    10 números diferentes e seguidos.
  - **O lote:** `takeOpportunityNumbers` + `first + i` para 3 contatos dá três números seguidos, e uma criação
    simples ao mesmo tempo não repete nenhum deles.
  - **Mover não renumera:** uma oportunidade movida de A para B mantém o código. O próximo de B passa a considerar o
    número dela (registrado).
- [ ] **Step 3: mutações** (cada uma tem de quebrar um caso)
  - tirar o `pipelineId` do `where`, que volta à sequência da empresa;
  - tirar a trava;
  - trocar o `brasiliaYear()` pelo `new Date().getFullYear()`;
  - tirar o `seqYear` do `where`.
- [ ] **Step 4: rodar** `npm run check:opp-code && npm run check:opp-code:db`.

### Task 3: o título de seção dos formulários

**O defeito**, visto pelo Eduardo na tela "Nova oportunidade": em ~40 formulários, o `<legend className="px-1 ...">`
de um `<fieldset>` com borda arredondada fica EM CIMA da borda. É o comportamento padrão do legend, e parece
quebrado. O auditor pediu uma correção só de consistência, sem decisão do Eduardo.

**Files:**
- Modify: `src/app/globals.css`, com uma regra.
- Modify: os legends com `px-1`, para tirar o `px-1`, que deixa de fazer sentido:
  - `profile-form`;
  - `campaign-form` e `campaign-edit-form`;
  - `template-form` e `template-edit-form`;
  - `company-form` e `contact-form`;
  - `new-opportunity-form` e `opportunity-form`;
  - `employee-form`, `payroll-run-form` e `time-off-form`;
  - `connection-form` e `connection-edit-form`;
  - `obra-form`, `rdo-editor` e `rdo-progress`;
  - `proposal-form` e `proposal-template-form`.

- [ ] **Step 1: a regra**

```css
/* A form section's title sits INSIDE its box, never on the border. A floated legend is laid out as content of the
   fieldset (not in its border); the next block clears it. */
fieldset > legend { float: left; width: 100%; margin-bottom: 0.75rem; }
fieldset > legend + * { clear: both; }
```

- Um legend `sr-only` não muda, porque o `position: absolute` anula o float.
- O fieldset sem borda (`asset-form`, `approval-policy-form`, `purchase-request-form`) também não muda na tela: o
  título continua em cima do conteúdo.

- [ ] **Step 2:** `grep -rn '<legend className="px-1' src` não acha nada.
- [ ] **Step 3: conferência visual** na Nova oportunidade, no Perfil e no RDO, que são um fieldset com `space-y` e um
  com grade. Pelo Chrome de automação, se o Eduardo autorizar; senão, ele confere depois do deploy, com um print.

### Task 4: docs, commit e PR

- [ ] **guia 04 (CRM):**
  - a numeração é por funil e por ano de Brasília;
  - o mesmo código pode existir em dois funis (a busca devolve os dois);
  - trocar de funil não renumera, e o funil de destino segue do maior, contando o número trazido;
  - em 2027, cada funil começa em 0001.
- [ ] **guia 06:** o `check:opp-code` e o `check:opp-code:db`.
- [ ] **Commits:**
  - `[CRM] - Numera a oportunidade por funil`;
  - `[CRM] - Põe o título de seção dentro da caixa nos formulários`.
- [ ] **O PR**, em rascunho, para a `main`: sem migration, com o resultado dos checks e das mutações. Fica em
  rascunho até o APROVADO do auditor.
