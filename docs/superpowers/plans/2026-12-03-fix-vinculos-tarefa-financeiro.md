# Vínculos de tarefa e lançamento — plano curto (PR B)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** editar tarefa ou lançamento nunca apaga um vínculo que a tela não mostra; todo id de vínculo é conferido
contra a empresa; o financeiro funciona sem o módulo CRM.

**Architecture:** um ajudante compartilhado, `src/lib/queries/org-refs.ts`, com `ownRef` (o id só se for da empresa) e
`editedLink` (a regra da edição). `tasks.ts` e `finance.ts` passam a usá-lo; o `existsInOrg` das tarefas e o
`ownCategoryId` do #332 saem. O 3b reaproveita o ajudante para `obraId`. Sem migration e sem mudança de tela.

**Tech Stack:** Next.js 16 (Server Actions com `FormData`), Prisma 6, zod 4, tsx.

## Os defeitos (todos em produção hoje)

1. **Editar tarefa apaga vínculo.** `updateTask` grava os três vínculos com o que veio no `FormData`. O `TasksManager`
   só manda o vínculo fixo da página (`fixed`) e os seletores de contato e oportunidade só com `!fixed && hasCrm`; não
   existe seletor de empresa. Editar em /app/tasks uma tarefa criada na página da empresa perde a empresa; editar na
   página do contato uma tarefa com oportunidade perde a oportunidade; empresa sem CRM (ou com o CRM `DORMANT`) perde os
   três em toda edição, o que fere a regra de que desinstalar nunca apaga dado.
2. **Financeiro não confere os ids de contato, empresa e oportunidade** contra a empresa (a categoria já é conferida
   desde o #332).
3. **Sem o módulo CRM, criar ou editar lançamento dá `invalid`**: o formulário não manda os três campos, o
   `formData.get` devolve `null` e o `optionalId` recusa `null`.

## Regras (pedido do auditor, itens a–h)

- **a) Edição:** campo de vínculo **ausente** do formulário → mantém o valor atual; **presente e vazio** → limpa;
  **presente com id** → conferido na empresa. A presença é `formData.has(key)`, nunca o resultado do zod (lá ausente e
  vazio viram a mesma coisa).
- **b) Criação:** ausente = `null`, como hoje.
- **c) Id que não é da empresa → `null`** (o que a tarefa já faz), nos quatro campos do financeiro e nos três da
  tarefa. Nunca `invalid` por isso.
- **d)** `existsInOrg` sai de `tasks.ts` para `src/lib/queries/org-refs.ts`, cobrindo a categoria; nota no guia 03 no
  mesmo commit.
- **e)** `parse` do financeiro com `?? undefined` nos campos opcionais.
- **f)** Sem migration, sem tela.
- **g)** Testes locais relatados (Task 4).
- **h)** Texto de PR e de commit neutro: "preserva vínculos ao editar" e "confere ids contra a empresa".
- Mais a nota do #332: `Object.hasOwn(NOT_TENANT_SCOPED, m)` no `check:isolation`.

---

### Task 1: o ajudante compartilhado

**Files:** Create `src/lib/queries/org-refs.ts`; Modify `docs/guia/03-multi-tenancy.md`, `scripts/check-isolation.ts`.

- [ ] **Step 1:** `src/lib/queries/org-refs.ts`

```ts
import "server-only";
import { tenantDb } from "@/lib/tenant-db";

/** The models a form may link by id. Each one is in TENANT_MODELS, so findFirst on tenantDb filters by company. */
export type OrgRefModel = "contact" | "company" | "opportunity" | "financeCategory";

/** The id, only when it is a row of this company; another company's, missing or empty → null. */
export async function ownRef(
  organizationId: string,
  model: OrgRefModel,
  id: string | null | undefined,
): Promise<string | null> {
  const value = id?.trim();
  if (!value) return null;
  const db = tenantDb(organizationId);
  const where = { id: value };
  const select = { id: true } as const;
  const found =
    model === "contact"
      ? await db.contact.findFirst({ where, select })
      : model === "company"
        ? await db.company.findFirst({ where, select })
        : model === "opportunity"
          ? await db.opportunity.findFirst({ where, select })
          : await db.financeCategory.findFirst({ where, select });
  return found?.id ?? null;
}

/**
 * A link field of an EDIT form: absent from the form → keep `current` (a screen that does not show the field must
 * not erase it); present and empty → null (cleared on purpose); present with an id → ownRef.
 */
export async function editedLink(
  organizationId: string,
  model: OrgRefModel,
  formData: FormData,
  key: string,
  current: string | null,
): Promise<string | null> {
  if (!formData.has(key)) return current;
  const raw = formData.get(key);
  const value = typeof raw === "string" ? raw.trim() : "";
  if (!value) return null;
  // The value already stored passes as it is, without a lookup: it was checked when it was saved, and an old link
  // whose record is gone must not turn into null just because the screen sent it back.
  if (value === current) return current;
  return ownRef(organizationId, model, value);
}
```

- [ ] **Step 1b: o valor atual sempre entre as opções** (ajuste do auditor). `src/lib/forms/with-current-option.ts`,
puro, sem `server-only`:

```ts
/**
 * The options of a link select with the current value always among them. A <select defaultValue=X> without an
 * option X falls back to the first option ("—", value ""), and saving would clear a link the screen never showed
 * (a task of a won opportunity, when the list brings only open ones; the 1001st contact of a list cut at 1000).
 * Returns `options` itself when there is no current value or it is already listed; else the current one first.
 */
export function withCurrentOption<T extends { id: string }>(options: T[], current: T | null): T[] {
  if (!current?.id || options.some((o) => o.id === current.id)) return options;
  return [current, ...options];
}
```

- [ ] **Step 2:** guia 03, na lista de "Regras práticas", depois de "Model de negócio novo":

```markdown
- Id de vínculo vindo de formulário (contato, empresa, oportunidade, categoria; `obraId` no 3b): confira com `ownRef`
  de [src/lib/queries/org-refs.ts](../../src/lib/queries/org-refs.ts) (id de outra empresa vira `null`). Na
  **edição**, use `editedLink`: campo ausente do formulário mantém o valor atual, presente e vazio limpa. Uma tela que
  não mostra o campo nunca apaga o vínculo.
```

- [ ] **Step 3:** `check:isolation`: `!(m in NOT_TENANT_SCOPED)` → `!Object.hasOwn(NOT_TENANT_SCOPED, m)` e
`.filter((m) => TENANT_MODELS.has(m))` sobre `Object.keys` continua igual.

### Task 2: tarefas

**Files:** Modify `src/app/actions/tasks.ts`.

- [ ] **Step 1:** sai `existsInOrg`; entra `import { editedLink, ownRef } from "@/lib/queries/org-refs";`.
- [ ] **Step 2:** `buildData` deixa de resolver os vínculos e recebe-os prontos:

```ts
type Links = { contactId: string | null; companyId: string | null; opportunityId: string | null };

/** The links of a NEW task: absent = null, another company's id = null. */
async function newLinks(organizationId: string, input: ReturnType<typeof taskSchema.parse>): Promise<Links> {
  const [contactId, companyId, opportunityId] = await Promise.all([
    ownRef(organizationId, "contact", input.contactId),
    ownRef(organizationId, "company", input.companyId),
    ownRef(organizationId, "opportunity", input.opportunityId),
  ]);
  return { contactId, companyId, opportunityId };
}

/** The links of an EDITED task: what the form does not carry stays as it is (src/lib/queries/org-refs.ts). */
async function editedLinks(organizationId: string, formData: FormData, current: Links): Promise<Links> {
  const [contactId, companyId, opportunityId] = await Promise.all([
    editedLink(organizationId, "contact", formData, "contactId", current.contactId),
    editedLink(organizationId, "company", formData, "companyId", current.companyId),
    editedLink(organizationId, "opportunity", formData, "opportunityId", current.opportunityId),
  ]);
  return { contactId, companyId, opportunityId };
}
```

`buildData(organizationId, userId, input, links: Links, current?)`: o `Promise.all` passa a resolver só o
`assignedToId`, e o retorno usa `...links` no lugar dos três campos.

- [ ] **Step 3:** `createTask`: `buildData(org, user, parsed.data, await newLinks(org, parsed.data))`.
`updateTask`: `buildData(org, user, parsed.data, await editedLinks(org, formData, current), { … })` (o `current` já
traz os três vínculos pelo `SPAWN_SELECT`).

- [ ] **Step 4: TasksManager** (`src/components/tasks/tasks-manager.tsx`): na edição, o contato e a oportunidade atuais
entram nas opções pelo `withCurrentOption` (o `TaskRow` já traz `contactName` e `opportunityTitle`; sem nome, o
registro foi apagado: rótulo "—", value do id, e o `editedLink` mantém o id sem consultar):

```tsx
  const contactOptions = withCurrentOption(
    contacts,
    editing?.contactId ? { id: editing.contactId, name: editing.contactName ?? "—" } : null,
  );
  const opportunityOptions = withCurrentOption(
    opportunities,
    editing?.opportunityId ? { id: editing.opportunityId, name: editing.opportunityTitle ?? "—" } : null,
  );
```

e os dois `select` passam a mapear `contactOptions` e `opportunityOptions`.

### Task 3: financeiro

**Files:** Modify `src/app/actions/finance.ts`.

- [ ] **Step 1:** sai `ownCategoryId`; entra o import de `ownRef`/`editedLink`.
- [ ] **Step 2:** `parse` com `?? undefined` em `settledAt`, `method`, `categoryId`, `contactId`, `companyId`,
`opportunityId` e `notes` (o comentário do `installments` passa a valer para todos: "null breaks the optional
fields").
- [ ] **Step 3:** os vínculos:

```ts
type EntryLinks = { categoryId: string | null; contactId: string | null; companyId: string | null; opportunityId: string | null };

/** The links of a NEW entry: absent = null, another company's id = null. */
async function newEntryLinks(organizationId: string, input: EntryInput): Promise<EntryLinks> {
  const [categoryId, contactId, companyId, opportunityId] = await Promise.all([
    ownRef(organizationId, "financeCategory", input.categoryId),
    ownRef(organizationId, "contact", input.contactId),
    ownRef(organizationId, "company", input.companyId),
    ownRef(organizationId, "opportunity", input.opportunityId),
  ]);
  return { categoryId, contactId, companyId, opportunityId };
}

/** The links of an EDITED entry: the CRM fields are not in the form without the CRM module, and must stay. */
async function editedEntryLinks(organizationId: string, formData: FormData, current: EntryLinks): Promise<EntryLinks> {
  const [categoryId, contactId, companyId, opportunityId] = await Promise.all([
    editedLink(organizationId, "financeCategory", formData, "categoryId", current.categoryId),
    editedLink(organizationId, "contact", formData, "contactId", current.contactId),
    editedLink(organizationId, "company", formData, "companyId", current.companyId),
    editedLink(organizationId, "opportunity", formData, "opportunityId", current.opportunityId),
  ]);
  return { categoryId, contactId, companyId, opportunityId };
}
```

`entryData` deixa de montar os quatro vínculos. `createEntry`: `const base = { ...entryData(d), ...(await
newEntryLinks(org, d)) }` (as parcelas herdam do `base`). `updateEntry`: lê o atual com
`findFirst({ where: { id }, select: { categoryId, contactId, companyId, opportunityId } })` (não achou → `invalid`)
e grava `{ ...entryData(d), ...(await editedEntryLinks(org, formData, current)) }`.

- [ ] **Step 4: opções da edição do lançamento com os vínculos atuais.** Em `src/lib/queries/finance.ts` (a DAL),
`financeEditOptions(organizationId, current: { contactId; companyId; opportunityId })`: chama `financeFormOptions` e,
para cada vínculo atual que não está na lista (cortada em 1000), busca o registro pelo `tenantDb` e o acrescenta com
`withCurrentOption` (registro apagado: rótulo "—", value do id). A categoria fica como está: o select é controlado e
filtrado pelo tipo, e trocar o tipo limpa a categoria de propósito.

```ts
export async function financeEditOptions(
  organizationId: string,
  current: { contactId: string | null; companyId: string | null; opportunityId: string | null },
) {
  const options = await financeFormOptions(organizationId);
  const db = tenantDb(organizationId);
  const missing = (list: { id: string }[], id: string | null): id is string => !!id && !list.some((o) => o.id === id);
  const [contact, company, opportunity] = await Promise.all([
    missing(options.contacts, current.contactId)
      ? db.contact.findFirst({ where: { id: current.contactId }, select: { id: true, name: true } })
      : null,
    missing(options.companies, current.companyId)
      ? db.company.findFirst({ where: { id: current.companyId }, select: { id: true, name: true } })
      : null,
    missing(options.opportunities, current.opportunityId)
      ? db.opportunity.findFirst({ where: { id: current.opportunityId }, select: { id: true, title: true } })
      : null,
  ]);
  return {
    ...options,
    contacts: withCurrentOption(options.contacts, current.contactId ? (contact ?? { id: current.contactId, name: "—" }) : null),
    companies: withCurrentOption(options.companies, current.companyId ? (company ?? { id: current.companyId, name: "—" }) : null),
    opportunities: withCurrentOption(
      options.opportunities,
      current.opportunityId ? (opportunity ?? { id: current.opportunityId, title: "—" }) : null,
    ),
  };
}
```

A página `src/app/[locale]/app/finance/entries/[id]/page.tsx` troca `financeFormOptions(org)` por
`financeEditOptions(org, entry)` (o `getFinanceEntry` já traz os três ids). A guarda da página continua antes de ler.

- [ ] **Step 5:** typecheck, lint; commit `[Financeiro] - Preserva vínculos ao editar e confere ids contra a empresa`
(tarefas e financeiro no mesmo commit, com o ajudante, o `withCurrentOption` e o guia 03).

### Task 4: testes, mutações, PR

- [ ] **Step 1: `scratchpad/vinculos-e2e.ts`** contra o servidor local (dados só no Postgres local, apagados no fim;
as actions recebem `FormData`, então o corpo vai como o React manda: `0 = ["<id>","$K1"]` e os campos como `1_<nome>`).
Empresa A (com CRM e financeiro), empresa A2 (só financeiro, sem CRM) e empresa B. Casos:
  1. tarefa com empresa, editada pelo formulário de /app/tasks (sem `companyId`) → continua com a empresa;
  2. tarefa com contato e oportunidade, editada pelo formulário da página do contato (só `contactId`) → continua com a
     oportunidade; o mesmo formulário com `opportunityId=""` → limpa (presente e vazio);
  3. empresa sem CRM: cria lançamento sem os três campos → `ok`; edita um lançamento que tem os três vínculos (gravados
     direto no banco) → `ok`, e os vínculos ficam;
  4. categoria de outra empresa no create → gravada `null`; a própria → gravada; contato de outra empresa no create e
     no update → `null`;
  5. tarefa: contato de outra empresa no update → `null`;
  6. tarefa ligada a uma oportunidade **GANHA**, editada pelo formulário de /app/tasks mandando
     `opportunityId=<id atual>` → continua; e uma tarefa cujo registro de oportunidade foi apagado, mandando o id antigo
     → continua com o id (passa sem consultar);
  7. `withCurrentOption` (puro, importado no script): o atual que falta entra na frente; o que já está não duplica;
     sem valor atual, a lista volta igual;
  8. `financeEditOptions` (importada no script): com 1000 contatos de nome "A0000" a "A0999" e o lançamento ligado ao
     contato "ZZZ" (fora do corte de 1000 da lista, ordenada por nome), o contato do lançamento aparece nas opções, na
     frente; num lançamento ligado a um contato da lista, as opções não mudam.
- [ ] **Step 2: mutações** (uma por vez, `git checkout --` depois): `editedLink` devolvendo `null` quando o campo não
vem → falham 1, 2 e 3; `parse` do financeiro sem o `?? undefined` → falha 3; `ownRef` sem conferir (devolve o id) →
falham 4 e 5; `editedLink` sem o atalho do valor atual → falha o 6 (registro apagado); `withCurrentOption` devolvendo
a lista sem mexer → falham o 7 e o 8.
- [ ] **Step 3:** as cinco checagens; push; PR em rascunho com o texto neutro, o relato dos casos e das mutações;
auditor. A conferência no navegador (a edição de uma tarefa com oportunidade ganha, vendo o select) só com a
autorização do Eduardo.

## Ajuste do auditor (aprovação de f800516)

O valor atual de um vínculo sempre entre as opções do select (`withCurrentOption`, Steps 1b, 2.4 e 3.4): sem isso,
um `<select defaultValue=X>` sem a option X manda "" e a regra "presente e vazio → limpa" apagaria a oportunidade
ganha de toda tarefa editada em /app/tasks, e o contato 1001 de um lançamento. E o `editedLink` deixa passar, sem
consultar, o id igual ao atual (cobre o vínculo antigo cujo registro foi apagado). "Sem mudança de tela" vira "sem
mudança visual": a option extra só aparece na edição de um registro cujo vínculo está fora da lista.
