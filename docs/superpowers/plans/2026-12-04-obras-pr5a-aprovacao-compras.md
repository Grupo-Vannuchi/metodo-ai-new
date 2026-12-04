# Obras, etapa 3, PR 5a: aprovação de compra por valor (plano de implementação)

> **Para quem executa:** SUB-SKILL OBRIGATÓRIA: superpowers:executing-plans (execução inline nesta sessão, combinada
> com o Eduardo). Os passos usam caixas (`- [ ]`) para o acompanhamento.

**Objetivo:** a compra deixa de ser aprovada por qualquer pessoa com a tela `supplies`. Ela passa por gestor e, acima
de um limite por empresa, também pela diretoria, com histórico, avisos e versão em toda mudança.

**Arquitetura:**
- **Regra pura.** Quem aprova fica numa função pura (`src/lib/supplies/approval.ts`), usada pela página (para mostrar
  o botão) e pela action (para permitir); o servidor confere de novo.
- **Mudanças de status.** Toda mudança de status da compra passa pelo `transition()`, generalizado.
- **Versão.** Editar, receber e lançar no Financeiro passam a rodar numa transação que começa por um `updateMany`
  condicional (status + versão, `version + 1`).
- **Status em aberto.** Os leitores de "compras em aberto" passam a usar uma constante só.

**Stack:** Next.js 16 (server actions), Prisma 6 com `@prisma/adapter-pg`, next-intl, Tailwind 4, zod 4, tsx nos
scripts.

**Spec:** [docs/superpowers/specs/2026-12-04-obras-etapa-3-design.md](../specs/2026-12-04-obras-etapa-3-design.md)
(commits `31acdb5` e `de38013`: os 7 ajustes do auditor e a decisão 8). Este plano cobre só o **PR 5a** da §6.

## Global Constraints

Regras que valem para todas as tarefas:

**Isolamento e dados**
- **Isolamento multi-tenant** (CLAUDE.md, regra 1):
  - toda leitura e escrita de tabela de negócio por `tenantDb(orgId)`;
  - por id, `findFirst` + `updateMany`/`deleteMany`; nunca `findUnique`/`update`/`delete`/`upsert`;
  - dentro de `$transaction`, o `organizationId` vai à mão no `where` e no `data`;
  - `Membership` não está em `TENANT_MODELS`: usar `prisma` cru com `organizationId` explícito.
- **Tabela nova** (`PurchaseApprovalPolicy`): entra em `TENANT_MODELS`, com caso no `check:isolation`.

**Permissões**
- `canUseScreen(ctx, "supplies")` em toda action nova.
- A página nova chama `guardArea(ctx, "supplies", locale)` logo depois do `requireOrgContext`.
- Editar a política: `hasRole(ctx.role, "ADMIN")`, senão `forbidden`.

**Textos e nomes**
- **i18n:** `pt.json` e `en.json` com as mesmas chaves; a contagem nova vai para o `CLAUDE.md`.
- O nome do ERP de referência nunca aparece em código, i18n, commit, PR ou spec. O módulo se chama "Obras".
- `process.env` direto nunca: nada novo aqui precisa de variável.

**Banco e migration**
- Migration de produção só pelo Eduardo, no SQL Editor com `BEGIN/COMMIT`, **antes** do merge, depois o label
  `migration-aplicada`. Nunca `migrate dev/deploy/reset` contra produção.
- Local: `npm run db:migrate` só depois de conferir que `DATABASE_URL` e `DIRECT_URL` apontam para `localhost:5433`.
  A conferência é por contagem, sem ler os valores.

**Testes**
- Ponta a ponta só no servidor local, com dados no Postgres local, apagados no fim.
- Arquivos de teste ficam no scratchpad, nunca no repositório.

**Commits e PR**
- Antes de **qualquer** commit, as cinco checagens têm de passar (`bash <scratchpad>/cinco.sh`):
  - typecheck, lint, build, `check:isolation` e `check:node`;
  - mais o `check:obras` e o `check:page-guards`, que rodam no CI.
- Commits `[Obras] - Verbo + tarefa`, terminando com `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- PR em **rascunho**. O merge é do Eduardo.
- Repositório público: nenhum id de empresa, telefone ou segredo no PR.

---

## Mapa de arquivos

**Novos**

| Arquivo | Responsabilidade |
|---|---|
| `src/lib/supplies/purchase-status.ts` | Os status da compra e os grupos (abertas, pendentes, a receber, a lançar, a cancelar). Puro. |
| `src/lib/supplies/approval.ts` | Quem aprova e para onde a compra vai; quem recebe o aviso. Puro. |
| `src/lib/validations/purchase-approval.ts` | Validação da política (limite e listas). |
| `src/lib/queries/purchase-approvals.ts` | Membros com a tela `supplies`, a política da empresa e os dados da tela de configuração. |
| `src/app/actions/purchase-approvals.ts` | Gravar a política. |
| `src/app/[locale]/app/supplies/approvals/page.tsx` | A tela de configuração. |
| `src/components/supplies/approval-policy-form.tsx` | O formulário da política (leitura para quem não é OWNER/ADMIN). |
| `prisma/migrations/<carimbo>_obras_purchase_approval/migration.sql` | Gerada pelo `prisma migrate dev` local. |

**Alterados**

Banco:
- `prisma/schema.prisma`: os 2 valores do enum, `PurchaseOrder.version` e o model `PurchaseApprovalPolicy`.
- `src/lib/tenant-models.ts`: `PurchaseApprovalPolicy`.

Compra (regras, actions e consulta):
- `src/lib/status/transition.ts`: união por `entity` ("Rdo" | "PurchaseOrder").
- `src/app/actions/purchases.ts`: o `move` substitui o `setPurchaseOrderStatus`. Editar, receber e lançar passam a
  ter transação condicionada à versão; o apagar fica atômico; entram os avisos.
- `src/lib/queries/purchases.ts`: `version` e `history` no detalhe.

Telas da compra:
- `src/app/[locale]/app/supplies/purchases/[id]/page.tsx`: calcula se quem vê pode aprovar.
- `src/components/supplies/purchase-detail.tsx`: botões novos, versão e histórico.
- `src/components/supplies/purchase-form.tsx`: manda a versão e mostra o `conflict`.
- `src/components/supplies/purchase-status.ts`: só as cores (a lista vai para `src/lib/supplies/`), com as cores dos
  2 status novos.
- `src/components/supplies/purchases-list.tsx`: importa a lista do lugar novo.
- `src/components/supplies/supplies-nav.tsx`: subabas "Ordens de compra" e "Aprovação" em Compras.
- `src/components/app/notification-bell.tsx`: os 4 tipos novos.

Leitores de "compras em aberto":
- `src/lib/queries/supply-indicators.ts`, `src/lib/queries/obras.ts`, `src/lib/assistant/tools.ts`;
- `src/lib/queries/mcp/plataforma.ts`, `src/lib/mcp/tools/suprimentos.ts`.

i18n e checagens:
- `src/messages/pt.json` e `src/messages/en.json`.
- `scripts/check-obras.ts` (casos da aprovação) e `scripts/check-isolation.ts` (caso 26).

Docs:
- `docs/guia/03-multi-tenancy.md`, `docs/guia/04-modulos-e-permissoes.md` e `docs/guia/06-antes-de-commitar.md`;
- `README.md` §7 e §8, `src/config/modules.ts` e `CLAUDE.md`.

**Sem mudança:** `src/app/actions/rdo.ts`. O `transition(tx, { entity: "Rdo", … })` dele continua válido na união.

---

### Task 1: Status da compra e regra de quem aprova (puros), com casos no `check:obras`

**Arquivos:**
- Criar: `src/lib/supplies/purchase-status.ts`, `src/lib/supplies/approval.ts`,
  `src/lib/validations/purchase-approval.ts`
- Alterar: `scripts/check-obras.ts` (imports, comentário do topo e casos novos no fim)

**Interfaces:**
- Produz:
  - `PURCHASE_STATUSES` (tupla `as const`, 8 valores) e `PurchaseStatusKey`;
  - os grupos, todos do tipo `PurchaseStatusKey[]`: `PURCHASE_PENDING_STATUSES`, `PURCHASE_OPEN_STATUSES`,
    `PURCHASE_RECEIVABLE_STATUSES`, `PURCHASE_POSTABLE_STATUSES` e `PURCHASE_CANCELABLE_STATUSES`;
  - os tipos `ApprovalRole`, `ApprovalMember` e `ApprovalPolicyRule`, e o `ApprovalDecision`
    (`{ can: false } | { can: true; as: "manager" | "director"; to: "APPROVED" | "PENDING_DIRECTOR" }`);
  - `approvalDecision(policy, members, actorId, status, total)` e
    `approversToNotify(policy, members, status): string[]`;
  - `approvalPolicySchema` e o tipo `ApprovalPolicyInput`.

- [ ] **Passo 1: escrever os casos (falham, os módulos não existem)**

Em `scripts/check-obras.ts`, junto dos outros imports:

```ts
import { PurchaseOrderStatus } from "@prisma/client";
import { approvalDecision, approversToNotify, type ApprovalMember } from "../src/lib/supplies/approval";
import {
  PURCHASE_STATUSES,
  PURCHASE_OPEN_STATUSES,
  PURCHASE_PENDING_STATUSES,
  PURCHASE_RECEIVABLE_STATUSES,
  PURCHASE_POSTABLE_STATUSES,
} from "../src/lib/supplies/purchase-status";
import { approvalPolicySchema } from "../src/lib/validations/purchase-approval";
```

No comentário do topo, acrescentar à lista do "Covers:":

> Of the purchase approval: who approves and where the purchase goes (no policy; a manager up to the limit, at it and
> above it; the board from both pending statuses; the owner always; someone who left; the wrong status), who is told,
> the policy validation, and that the status list matches the database enum.

No fim, antes do resumo final (mesmo `check()` dos outros):

```ts
const AM: ApprovalMember[] = [
  { userId: "owner", role: "OWNER" },
  { userId: "admin", role: "ADMIN" },
  { userId: "ger", role: "MEMBER" },
  { userId: "dir", role: "MEMBER" },
  { userId: "buyer", role: "MEMBER" },
];
// "gone" is listed but is not among the members with the supplies screen (left, or lost the screen).
const AP = { limit: 1000, managerIds: ["ger", "gone"], directorIds: ["dir"] };
const sorted = (a: string[]) => [...a].sort();

check("approval without a policy: OWNER and ADMIN approve any value at once; a member never", () => {
  assert.deepEqual(approvalDecision(null, AM, "admin", "PENDING_MANAGER", 1e6), { can: true, as: "director", to: "APPROVED" });
  assert.deepEqual(approvalDecision(null, AM, "owner", "PENDING_DIRECTOR", 5), { can: true, as: "director", to: "APPROVED" });
  assert.deepEqual(approvalDecision(null, AM, "buyer", "PENDING_MANAGER", 5), { can: false });
});

check("approval: a manager approves up to the limit (at it too, by the cent) and sends above it to the board", () => {
  assert.deepEqual(approvalDecision(AP, AM, "ger", "PENDING_MANAGER", 999.99), { can: true, as: "manager", to: "APPROVED" });
  assert.deepEqual(approvalDecision(AP, AM, "ger", "PENDING_MANAGER", 1000), { can: true, as: "manager", to: "APPROVED" });
  assert.deepEqual(approvalDecision(AP, AM, "ger", "PENDING_MANAGER", 1000.01), { can: true, as: "manager", to: "PENDING_DIRECTOR" });
  // 0.1 + 0.2 style sums: compared in cents, never as floats.
  assert.deepEqual(approvalDecision({ ...AP, limit: 0.3 }, AM, "ger", "PENDING_MANAGER", 0.1 + 0.2), { can: true, as: "manager", to: "APPROVED" });
  assert.deepEqual(approvalDecision(AP, AM, "ger", "PENDING_DIRECTOR", 1000.01), { can: false });
});

check("approval: the board approves from both pending statuses; the OWNER is always the board; an ADMIN off the lists is not", () => {
  for (const s of ["PENDING_MANAGER", "PENDING_DIRECTOR"]) {
    assert.deepEqual(approvalDecision(AP, AM, "dir", s, 5e5), { can: true, as: "director", to: "APPROVED" });
    assert.deepEqual(approvalDecision(AP, AM, "owner", s, 5e5), { can: true, as: "director", to: "APPROVED" });
    assert.deepEqual(approvalDecision(AP, AM, "admin", s, 5), { can: false });
    assert.deepEqual(approvalDecision(AP, AM, "buyer", s, 5), { can: false });
  }
  // Manager and board at once: the board wins (approves for good).
  assert.deepEqual(approvalDecision({ ...AP, directorIds: ["ger"] }, AM, "ger", "PENDING_MANAGER", 5e5), { can: true, as: "director", to: "APPROVED" });
});

check("approval: someone who left (or lost the supplies screen) is not among the members and never approves", () => {
  assert.deepEqual(approvalDecision(AP, AM, "gone", "PENDING_MANAGER", 5), { can: false });
  const withoutGer = AM.filter((m) => m.userId !== "ger");
  assert.deepEqual(approvalDecision(AP, withoutGer, "ger", "PENDING_MANAGER", 5), { can: false });
  const withoutDir = AM.filter((m) => m.userId !== "dir");
  assert.deepEqual(approvalDecision(AP, withoutDir, "dir", "PENDING_DIRECTOR", 5), { can: false });
});

check("approval: only from a pending status", () => {
  for (const s of ["DRAFT", "APPROVED", "ORDERED", "PARTIAL", "RECEIVED", "CANCELED", "nonsense"]) {
    assert.deepEqual(approvalDecision(AP, AM, "owner", s, 5), { can: false });
    assert.deepEqual(approvalDecision(null, AM, "admin", s, 5), { can: false });
  }
});

check("approval notices: managers on submit (the board when no manager is valid); the board after the manager; OWNER and ADMIN without a policy", () => {
  assert.deepEqual(approversToNotify(AP, AM, "PENDING_MANAGER"), ["ger"]);
  assert.deepEqual(sorted(approversToNotify({ ...AP, managerIds: ["gone"] }, AM, "PENDING_MANAGER")), ["dir", "owner"]);
  assert.deepEqual(sorted(approversToNotify(AP, AM, "PENDING_DIRECTOR")), ["dir", "owner"]);
  assert.deepEqual(sorted(approversToNotify(null, AM, "PENDING_MANAGER")), ["admin", "owner"]);
  assert.deepEqual(sorted(approversToNotify(null, AM, "PENDING_DIRECTOR")), ["admin", "owner"]);
  assert.deepEqual(approversToNotify(AP, AM, "APPROVED"), []);
});

check("approval policy validation: limit above 0 in cents, up to 20 people per list, no repeats", () => {
  const ok = approvalPolicySchema.parse({ limit: "1500.456", managerIds: ["a", "a", "b"], directorIds: [] });
  assert.equal(ok.limit, 1500.46);
  assert.deepEqual(ok.managerIds, ["a", "b"]);
  assert.equal(approvalPolicySchema.safeParse({ limit: "0", managerIds: [], directorIds: [] }).success, false);
  assert.equal(approvalPolicySchema.safeParse({ limit: "0.004", managerIds: [], directorIds: [] }).success, false);
  assert.equal(approvalPolicySchema.safeParse({ limit: "", managerIds: [], directorIds: [] }).success, false);
  assert.equal(approvalPolicySchema.safeParse({ limit: "1e13", managerIds: [], directorIds: [] }).success, false);
  const many = Array.from({ length: 21 }, (_, i) => `u${i}`);
  assert.equal(approvalPolicySchema.safeParse({ limit: 10, managerIds: many, directorIds: [] }).success, false);
  assert.equal(approvalPolicySchema.safeParse({ limit: 10, managerIds: [], directorIds: ["x".repeat(41)] }).success, false);
});

check("purchase statuses: the list matches the database enum; the open ones include both pending, never received or canceled", () => {
  assert.deepEqual(sorted([...PURCHASE_STATUSES]), sorted(Object.values(PurchaseOrderStatus)));
  for (const s of PURCHASE_PENDING_STATUSES) assert.ok(PURCHASE_OPEN_STATUSES.includes(s));
  assert.ok(!PURCHASE_OPEN_STATUSES.includes("RECEIVED") && !PURCHASE_OPEN_STATUSES.includes("CANCELED"));
  // Receiving and posting stay from APPROVED on (spec §3): never from a draft or a pending purchase.
  for (const s of ["DRAFT", ...PURCHASE_PENDING_STATUSES] as const) {
    assert.ok(!PURCHASE_RECEIVABLE_STATUSES.includes(s) && !PURCHASE_POSTABLE_STATUSES.includes(s));
  }
});
```

- [ ] **Passo 2: rodar e ver falhar**

Rodar: `npm run check:obras`
Esperado: FALHA na importação (`Cannot find module '../src/lib/supplies/approval'`).

- [ ] **Passo 3: os três módulos**

`src/lib/supplies/purchase-status.ts`:

```ts
/**
 * Purchase order statuses and the groups the readers use (Obras, etapa 3 §3). Pure, without "server-only": the
 * list and the detail, the indicators, the obra's Geral, the AI, the MCP and check:obras import it. A status added to
 * the enum goes here once and every reader follows (check:obras compares this list with the database enum).
 */
export const PURCHASE_STATUSES = [
  "DRAFT",
  "PENDING_MANAGER",
  "PENDING_DIRECTOR",
  "APPROVED",
  "ORDERED",
  "PARTIAL",
  "RECEIVED",
  "CANCELED",
] as const;
export type PurchaseStatusKey = (typeof PURCHASE_STATUSES)[number];

/** Waiting for an approval: approving and returning act here. */
export const PURCHASE_PENDING_STATUSES: PurchaseStatusKey[] = ["PENDING_MANAGER", "PENDING_DIRECTOR"];
/** "Open": neither received in full nor canceled. */
export const PURCHASE_OPEN_STATUSES: PurchaseStatusKey[] = [
  "DRAFT",
  "PENDING_MANAGER",
  "PENDING_DIRECTOR",
  "APPROVED",
  "ORDERED",
  "PARTIAL",
];
/** Receiving into stock: approved onward, until received in full. */
export const PURCHASE_RECEIVABLE_STATUSES: PurchaseStatusKey[] = ["APPROVED", "ORDERED", "PARTIAL"];
/** Posting to Finance: approved onward, received included. */
export const PURCHASE_POSTABLE_STATUSES: PurchaseStatusKey[] = ["APPROVED", "ORDERED", "PARTIAL", "RECEIVED"];
/** Canceling: any open purchase, a pending one too. */
export const PURCHASE_CANCELABLE_STATUSES: PurchaseStatusKey[] = PURCHASE_OPEN_STATUSES;
```

`src/lib/supplies/approval.ts`:

```ts
/**
 * Who approves a purchase and where it goes (Obras, etapa 3 §3). Pure: check:obras imports it. The purchase page (to
 * show the button) and the action (to allow the move) both call it; the action reads the policy and the members again.
 *
 * - No policy: OWNER and ADMIN approve any value, in one step.
 * - With a policy: a manager approves up to the limit (inclusive); above it the purchase goes to the board. The board
 *   (the listed people, and the OWNER always) approves from either pending status, straight to APPROVED.
 * - `members` holds ONLY the company's members with the supplies screen (supplyMembers() filters). Someone listed in
 *   the policy who left or lost the screen is simply not there, so never approves nor is told.
 */
export type ApprovalRole = "OWNER" | "ADMIN" | "MEMBER";
export type ApprovalMember = { userId: string; role: ApprovalRole };
export type ApprovalPolicyRule = { limit: number; managerIds: readonly string[]; directorIds: readonly string[] };
export type ApprovalDecision =
  | { can: false }
  | { can: true; as: "manager" | "director"; to: "APPROVED" | "PENDING_DIRECTOR" };

const cents = (n: number) => Math.round(n * 100);
const isBoard = (p: ApprovalPolicyRule, m: ApprovalMember) => m.role === "OWNER" || p.directorIds.includes(m.userId);
const isManager = (p: ApprovalPolicyRule, m: ApprovalMember) => p.managerIds.includes(m.userId);

export function approvalDecision(
  policy: ApprovalPolicyRule | null,
  members: readonly ApprovalMember[],
  actorId: string,
  status: string,
  total: number,
): ApprovalDecision {
  if (status !== "PENDING_MANAGER" && status !== "PENDING_DIRECTOR") return { can: false };
  const me = members.find((m) => m.userId === actorId);
  if (!me) return { can: false };
  if (!policy) return me.role === "MEMBER" ? { can: false } : { can: true, as: "director", to: "APPROVED" };
  if (isBoard(policy, me)) return { can: true, as: "director", to: "APPROVED" };
  if (status === "PENDING_MANAGER" && isManager(policy, me)) {
    return { can: true, as: "manager", to: cents(total) <= cents(policy.limit) ? "APPROVED" : "PENDING_DIRECTOR" };
  }
  return { can: false };
}

/**
 * Who is told that a purchase is waiting at `status`. The caller removes the person who acted. Waiting for a manager
 * with no valid manager listed: the board, so the purchase never waits without anyone knowing.
 */
export function approversToNotify(
  policy: ApprovalPolicyRule | null,
  members: readonly ApprovalMember[],
  status: string,
): string[] {
  if (status !== "PENDING_MANAGER" && status !== "PENDING_DIRECTOR") return [];
  if (!policy) return members.filter((m) => m.role !== "MEMBER").map((m) => m.userId);
  const board = members.filter((m) => isBoard(policy, m)).map((m) => m.userId);
  if (status === "PENDING_DIRECTOR") return board;
  const managers = members.filter((m) => isManager(policy, m)).map((m) => m.userId);
  return managers.length > 0 ? managers : board;
}
```

`src/lib/validations/purchase-approval.ts`:

```ts
import { z } from "zod";

const emptyToUndef = (v: unknown) => (v === "" || v === null || v === undefined ? undefined : v);
const ids = z
  .array(z.string().trim().min(1).max(40))
  .max(20)
  .transform((a) => [...new Set(a)]);

/** The approval policy (etapa 3 §3): the limit in reals (cents, above 0, fits Decimal(14,2)) and up to 20 per list. */
export const approvalPolicySchema = z.object({
  limit: z.preprocess(
    emptyToUndef,
    z.coerce
      .number()
      .finite()
      .transform((n) => Math.round(n * 100) / 100)
      .pipe(z.number().positive().max(999_999_999_999.99)),
  ),
  managerIds: ids.default([]),
  directorIds: ids.default([]),
});

export type ApprovalPolicyInput = z.infer<typeof approvalPolicySchema>;
```

- [ ] **Passo 4: rodar e ver falhar só o caso do enum**

Rodar: `npm run check:obras`
Esperado:
- passam todos os casos novos, menos o "purchase statuses";
- esse cai (o enum do banco ainda tem 6 valores) e passa na Task 2, depois do `prisma generate`.

- [ ] **Passo 5: sem commit ainda.** A Task 1 e a Task 2 saem num commit só, porque o caso do enum depende da migration.

---

### Task 2: Migration, schema, isolamento e `transition()` generalizado

**Arquivos:**
- Alterar: `prisma/schema.prisma:2665-2707` (enum `PurchaseOrderStatus`, model `PurchaseOrder`; model novo depois de
  `PurchaseOrderItem`)
- Criar: `prisma/migrations/<carimbo>_obras_purchase_approval/migration.sql` (pelo `migrate dev` local)
- Alterar: `src/lib/tenant-models.ts` (depois de `"PurchaseOrderItem"`)
- Alterar: `scripts/check-isolation.ts` (caso 26 depois do 25; limpeza)
- Alterar: `src/lib/status/transition.ts`

**Interfaces:**
- Consome: nada da Task 1.
- Produz:
  - `prisma.purchaseApprovalPolicy` / `tenantDb(org).purchaseApprovalPolicy`;
  - `PurchaseOrder.version: number`;
  - `transition(tx, t: TransitionInput): Promise<boolean>`, com `TransitionInput` = `{ entity: "Rdo"; from/to:
    RdoStatus; data?: Prisma.RdoUpdateManyMutationInput } | { entity: "PurchaseOrder"; from/to: PurchaseOrderStatus;
    data?: Prisma.PurchaseOrderUpdateManyMutationInput }`, mais os campos comuns (`organizationId`, `id`, `userId`,
    `note?`, `snapshot?`, `version?`).

- [ ] **Passo 1: o schema**

```prisma
/// Purchase order lifecycle. DRAFT is a request/quote; it goes for approval (PENDING_MANAGER, and PENDING_DIRECTOR
/// above the company's limit, etapa 3 §3) before APPROVED. Receiving posts each line to the stock ledger
/// (StockMovement IN). PARTIAL when some lines are pending.
enum PurchaseOrderStatus {
  DRAFT
  PENDING_MANAGER
  PENDING_DIRECTOR
  APPROVED
  ORDERED
  PARTIAL
  RECEIVED
  CANCELED
}
```

Em `model PurchaseOrder`, depois de `status`:

```prisma
  /// +1 on every edit and status change; each change is conditioned on the version the person saw (etapa 3 §3).
  version        Int                 @default(0)
```

Model novo, depois de `PurchaseOrderItem`:

```prisma
/// Who approves the company's purchases (etapa 3 §3). One row per company; none = OWNER and ADMIN approve any value in
/// one step. The ids are checked against the members with the supplies screen when saved and when read.
model PurchaseApprovalPolicy {
  id             String   @id @default(cuid())
  organizationId String   @unique
  /// Up to this total (inclusive) a manager's approval is enough; above it the board approves too.
  limit          Decimal  @db.Decimal(14, 2)
  managerIds     String[] @default([])
  directorIds    String[] @default([])
  updatedById    String?
  createdAt      DateTime @default(now())
  updatedAt      DateTime @updatedAt

  @@map("purchase_approval_policies")
}
```

- [ ] **Passo 2: conferir que o `.env` aponta para o banco local (só contagem, sem ler valores)**

Rodar: `grep -c "^DATABASE_URL=.*localhost:5433" .env; grep -c "^DIRECT_URL=.*localhost:5433" .env`
Esperado: `1` e `1`. Com qualquer outro resultado, PARAR e avisar o Eduardo.

- [ ] **Passo 3: gerar e aplicar a migration no local**

Rodar: `npm run db:migrate -- --name obras_purchase_approval`
Esperado: `migration.sql` novo. Conferir que tem **só** o que segue (ordem e comentários do Prisma podem variar):

```sql
-- AlterEnum
ALTER TYPE "PurchaseOrderStatus" ADD VALUE 'PENDING_MANAGER';
ALTER TYPE "PurchaseOrderStatus" ADD VALUE 'PENDING_DIRECTOR';

-- AlterTable
ALTER TABLE "purchase_orders" ADD COLUMN "version" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "purchase_approval_policies" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "limit" DECIMAL(14,2) NOT NULL,
    "managerIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "directorIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "purchase_approval_policies_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "purchase_approval_policies_organizationId_key" ON "purchase_approval_policies"("organizationId");
```

Qualquer `DROP` ou `ALTER` fora disso: PARAR e investigar. Sem `BEFORE`, o `ADD VALUE` põe os valores no fim do enum,
o que a spec já aceitou (§3, nada ordena por status).

- [ ] **Passo 4: `TENANT_MODELS`**

Em `src/lib/tenant-models.ts`, depois de `"PurchaseOrderItem",`:

```ts
  "PurchaseApprovalPolicy",
```

- [ ] **Passo 5: caso 26 no `check:isolation`**

Em `scripts/check-isolation.ts`, depois do caso 25 e antes do `console.log("\n✅ …")`:

```ts
    // 26) The purchase approval policy (etapa 3 §3) is tenant-scoped: one per company, invisible to another.
    await prisma.purchaseApprovalPolicy.create({
      data: { organizationId: orgA.id, limit: 1000, managerIds: [userA.id], directorIds: [] },
    });
    const policyB = await prisma.purchaseApprovalPolicy.count({ where: { organizationId: orgB.id } });
    assert(policyB === 0, "approval policy scoped to org B excludes org A's");
    const wrongPolicy = await prisma.purchaseApprovalPolicy.updateMany({
      where: { organizationId: orgB.id },
      data: { limit: 1 },
    });
    assert(wrongPolicy.count === 0, "changing the approval policy with org B filter affects 0 rows");
```

Na limpeza do `finally`, junto das compras:

```ts
    await prisma.purchaseApprovalPolicy.deleteMany({
      where: { organizationId: { in: created.orgs } },
    });
```

- [ ] **Passo 6: `transition()` generalizado**

`src/lib/status/transition.ts` inteiro:

```ts
import "server-only";
import type { Prisma, PurchaseOrderStatus, RdoStatus } from "@prisma/client";
import type { tenantDb } from "@/lib/tenant-db";

export type TransitionEntity = "Rdo" | "PurchaseOrder";

/** The transaction client of a tenantDb transaction (an extended client), reduced to what transition() touches. */
type TenantTx = Pick<ReturnType<typeof tenantDb>, "rdo" | "purchaseOrder" | "statusTransition">;

type Common = {
  organizationId: string;
  id: string;
  userId: string;
  note?: string | null;
  snapshot?: Prisma.InputJsonValue;
  version?: number;
};

export type TransitionInput =
  | (Common & { entity: "Rdo"; from: RdoStatus; to: RdoStatus; data?: Prisma.RdoUpdateManyMutationInput })
  | (Common & {
      entity: "PurchaseOrder";
      from: PurchaseOrderStatus;
      to: PurchaseOrderStatus;
      data?: Prisma.PurchaseOrderUpdateManyMutationInput;
    });

/**
 * The ONE way to change an entity's status with history (Obras: RDO, etapa 1 §5; purchase, etapa 3 §3). In the
 * caller's transaction (a tenantDb transaction, so the company filter applies too): a conditional updateMany (status =
 * from, and the version when given) that also adds 1 to `version`, then the StatusTransition row. count 0 = someone
 * moved or changed it first → false (`conflict`): never a double approval, and an editor holding the old version gets
 * `conflict` on the next save.
 */
export async function transition(tx: TenantTx, t: TransitionInput): Promise<boolean> {
  const scope = {
    id: t.id,
    organizationId: t.organizationId,
    ...(t.version != null ? { version: t.version } : {}),
  };
  const res =
    t.entity === "Rdo"
      ? await tx.rdo.updateMany({
          where: { ...scope, status: t.from },
          data: { ...t.data, status: t.to, version: { increment: 1 } },
        })
      : await tx.purchaseOrder.updateMany({
          where: { ...scope, status: t.from },
          data: { ...t.data, status: t.to, version: { increment: 1 } },
        });
  if (res.count === 0) return false;
  await tx.statusTransition.create({
    data: {
      organizationId: t.organizationId,
      entity: t.entity,
      entityId: t.id,
      from: t.from,
      to: t.to,
      userId: t.userId,
      note: t.note ?? null,
      ...(t.snapshot !== undefined ? { snapshot: t.snapshot } : {}),
    },
  });
  return true;
}
```

No schema, o comentário de `StatusTransition.entity` passa de `/// "Rdo" (and the next ones).` para
`/// "Rdo" or "PurchaseOrder" (and the next ones).`, e o de `snapshot` ganha:
`/// On a purchase approval: { as: "manager" | "director", total, limit }.` Comentário de schema não gera migration:
conferir que um segundo `npm run db:migrate` diz "Already in sync" e não cria pasta nova.

- [ ] **Passo 7: rodar**

Rodar: `npm run typecheck && npm run check:obras && npm run check:isolation`
Esperado:
- typecheck: os erros esperados ficam só em `purchases.ts` e `purchase-detail.tsx`. O
  `setPurchaseOrderStatus` ainda usa o mapa antigo; a Task 3 corrige. **Nenhum** erro pode aparecer em `rdo.ts`;
- `check:obras`: todos os casos passam, inclusive o do enum;
- `check:isolation`: "✅ Tenant isolation: all checks passed."

- [ ] **Passo 8: sem commit ainda** (o typecheck só fica verde na Task 3).

---

### Task 3: Actions da compra e da política; consultas

**Arquivos:**
- Criar: `src/lib/queries/purchase-approvals.ts`, `src/app/actions/purchase-approvals.ts`
- Alterar: `src/app/actions/purchases.ts` (inteiro a partir da linha 1; trechos abaixo), `src/lib/queries/purchases.ts`

**Interfaces:**
- Consome: `approvalDecision`, `approversToNotify`, os grupos de status e o `approvalPolicySchema` (Task 1);
  `transition` com `entity: "PurchaseOrder"` (Task 2).
- Produz (actions; todas devolvem `PurchaseResult`):
  - `submitPurchaseOrder(id, version)`, `approvePurchaseOrder(id, version)`, `returnPurchaseOrder(id, version, note)`;
  - `orderPurchaseOrder(id, version)`, `cancelPurchaseOrder(id, version)`;
  - `updatePurchaseOrder(id, input, version)`, `receivePurchaseOrder(id, input, version)`,
    `postPurchaseToFinance(id, version)`.
  - `PurchaseResult.error` ganha `"conflict" | "forbidden"`;
  - `savePurchaseApprovalPolicy(input): Promise<{ ok: true } | { ok: false; error: "unauthorized" | "forbidden" |
    "invalid" | "conflict" | "unknown" }>`.
- Produz (consultas):
  - `supplyMembers(org): Promise<SupplyMember[]>`, com `SupplyMember = ApprovalMember & { name: string }`;
  - `getApprovalPolicy(org): Promise<ApprovalPolicyRule | null>`;
  - `approvalSettings(org): Promise<ApprovalSettings>`, com `ApprovalSettings = { members: SupplyMember[];
    policy: { limit: number; managerIds: string[]; directorIds: string[]; updatedAt: Date; updatedByName: string |
    null } | null }`;
  - `PurchaseOrderDetail` ganha `version: number`, `history: PurchaseHistoryRow[]` e o tipo
    `PurchaseHistoryRow = { id; from: string | null; to: string; userName: string | null; note: string | null;
    as: "manager" | "director" | null; createdAt: Date }`.

- [ ] **Passo 1: `src/lib/queries/purchase-approvals.ts`**

```ts
import "server-only";
import { prisma } from "@/lib/prisma";
import { tenantDb } from "@/lib/tenant-db";
import { resolveAllowedScreens } from "@/lib/access";
import { memberNames } from "@/lib/queries/obras";
import type { ApprovalMember, ApprovalPolicyRule } from "@/lib/supplies/approval";

export type SupplyMember = ApprovalMember & { name: string };

/**
 * The company's members WITH the supplies screen (OWNER and ADMIN always have it; a MEMBER by the access template).
 * Only these approve, are offered on the approvals screen and are told (etapa 3 §3). Membership is not in
 * TENANT_MODELS: raw prisma with the company explicit.
 */
export async function supplyMembers(organizationId: string): Promise<SupplyMember[]> {
  const rows = await prisma.membership.findMany({
    where: { organizationId },
    orderBy: { createdAt: "asc" },
    select: {
      role: true,
      accessTemplate: { select: { screens: true } },
      user: { select: { id: true, name: true } },
    },
  });
  return rows
    .filter((r) => resolveAllowedScreens(r.role, r.accessTemplate?.screens ?? null).includes("supplies"))
    .map((r) => ({ userId: r.user.id, name: r.user.name, role: r.role }));
}

/** The company's policy, or null (then OWNER and ADMIN approve any value in one step). */
export async function getApprovalPolicy(organizationId: string): Promise<ApprovalPolicyRule | null> {
  const p = await tenantDb(organizationId).purchaseApprovalPolicy.findFirst({
    select: { limit: true, managerIds: true, directorIds: true },
  });
  return p ? { limit: Number(p.limit), managerIds: p.managerIds, directorIds: p.directorIds } : null;
}

/** The approvals screen: who can be picked, and the policy without the ids that are no longer eligible (§3). */
export async function approvalSettings(organizationId: string) {
  const [members, row] = await Promise.all([
    supplyMembers(organizationId),
    tenantDb(organizationId).purchaseApprovalPolicy.findFirst({
      select: { limit: true, managerIds: true, directorIds: true, updatedById: true, updatedAt: true },
    }),
  ]);
  const eligible = new Set(members.map((m) => m.userId));
  const names = row?.updatedById ? await memberNames(organizationId, [row.updatedById]) : new Map<string, string>();
  return {
    members,
    policy: row
      ? {
          limit: Number(row.limit),
          managerIds: row.managerIds.filter((id) => eligible.has(id)),
          directorIds: row.directorIds.filter((id) => eligible.has(id)),
          updatedAt: row.updatedAt,
          updatedByName: row.updatedById ? (names.get(row.updatedById) ?? null) : null,
        }
      : null,
  };
}

export type ApprovalSettings = Awaited<ReturnType<typeof approvalSettings>>;
```

O tipo de `r.role` é o enum `MemberRole` do Prisma (`OWNER | ADMIN | MEMBER`), igual ao `ApprovalRole`. Se o
typecheck reclamar, usar `r.role as ApprovalRole`, porque o enum tem exatamente esses três valores (conferir no
schema).

- [ ] **Passo 2: `src/app/actions/purchase-approvals.ts`**

```ts
"use server";

import { revalidatePath } from "next/cache";
import { Prisma } from "@prisma/client";
import { getOrgContext, hasRole } from "@/lib/tenant";
import { canUseScreen } from "@/lib/access";
import { tenantDb } from "@/lib/tenant-db";
import { approvalPolicySchema } from "@/lib/validations/purchase-approval";
import { supplyMembers } from "@/lib/queries/purchase-approvals";

export type PolicyResult =
  | { ok: true }
  | { ok: false; error: "unauthorized" | "forbidden" | "invalid" | "conflict" | "unknown" };

/**
 * Save the company's approval policy (etapa 3 §3). Everyone with the supplies screen sees it; only OWNER/ADMIN save.
 * Every chosen id must be a member with the supplies screen right now (`invalid` otherwise). One row per company:
 * findFirst + create/updateMany, never upsert; two first saves at once → the second hits the @unique → `conflict`.
 */
export async function savePurchaseApprovalPolicy(input: unknown): Promise<PolicyResult> {
  const ctx = await getOrgContext();
  if (!ctx || !canUseScreen(ctx, "supplies")) return { ok: false, error: "unauthorized" };
  if (!hasRole(ctx.role, "ADMIN")) return { ok: false, error: "forbidden" };
  const parsed = approvalPolicySchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const d = parsed.data;
  const org = ctx.organizationId;

  try {
    const eligible = new Set((await supplyMembers(org)).map((m) => m.userId));
    if (![...d.managerIds, ...d.directorIds].every((id) => eligible.has(id))) return { ok: false, error: "invalid" };
    const db = tenantDb(org);
    const data = { limit: d.limit, managerIds: d.managerIds, directorIds: d.directorIds, updatedById: ctx.userId };
    const current = await db.purchaseApprovalPolicy.findFirst({ select: { id: true } });
    if (current) await db.purchaseApprovalPolicy.updateMany({ where: { id: current.id }, data });
    else await db.purchaseApprovalPolicy.create({ data: { organizationId: org, ...data } });
    revalidatePath("/app/supplies/approvals");
    return { ok: true };
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") return { ok: false, error: "conflict" };
    console.error("savePurchaseApprovalPolicy failed", e);
    return { ok: false, error: "unknown" };
  }
}
```

- [ ] **Passo 3: `src/app/actions/purchases.ts`, cabeçalho e auxiliares**

Imports novos e o tipo de resultado (substitui as linhas 1–17):

```ts
"use server";

import { revalidatePath } from "next/cache";
import { Prisma, type PurchaseOrderStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { orgHasFeature } from "@/lib/queries/modules";
import { getOrgContext } from "@/lib/tenant";
import { canUseScreen } from "@/lib/access";
import { tenantDb, type TenantDb } from "@/lib/tenant-db";
import { purchaseOrderSchema, receiveSchema, type PurchaseOrderInput } from "@/lib/validations/purchase";
import { editedValue, ownRef } from "@/lib/queries/org-refs";
import { transition } from "@/lib/status/transition";
import { getApprovalPolicy, supplyMembers, type SupplyMember } from "@/lib/queries/purchase-approvals";
import { approvalDecision, approversToNotify, type ApprovalPolicyRule } from "@/lib/supplies/approval";
import {
  PURCHASE_CANCELABLE_STATUSES,
  PURCHASE_PENDING_STATUSES,
  PURCHASE_POSTABLE_STATUSES,
  PURCHASE_RECEIVABLE_STATUSES,
} from "@/lib/supplies/purchase-status";

const money = (n: number) => Math.round((Number(n) || 0) * 100) / 100;

type PurchaseError = "unauthorized" | "invalid" | "unknown" | "state" | "nothing" | "conflict" | "forbidden";
export type PurchaseResult = { ok: true; id: string } | { ok: false; error: PurchaseError };
const fail = (error: PurchaseError): PurchaseResult => ({ ok: false, error });

function revalidatePurchase(id: string) {
  revalidatePath("/app/supplies/purchases");
  revalidatePath(`/app/supplies/purchases/${id}`);
}
```

O resto do cabeçalho (`s`, `validSupplier`, `validWarehouse`, `validItemIds`, `lineRows`, `sentObra`, `orderTotal`,
`nextCode`) e o `createPurchaseOrder` ficam como estão.

- [ ] **Passo 4: `updatePurchaseOrder` com a versão (substitui as linhas 118–166)**

```ts
/**
 * Edit a draft (etapa 3 §3): the version the person saw goes with it. The header update is conditioned on DRAFT +
 * that version and adds 1, and only then are the lines swapped, in the same transaction: an edit racing a submission
 * either lands before it (the submission then gets `conflict`) or gets `conflict` itself. Never lines changed on a
 * purchase already sent.
 */
export async function updatePurchaseOrder(id: string, input: unknown, version: number): Promise<PurchaseResult> {
  const ctx = await getOrgContext();
  if (!ctx || !canUseScreen(ctx, "supplies")) return fail("unauthorized");
  const parsed = purchaseOrderSchema.safeParse(input);
  if (!parsed.success || !Number.isInteger(version)) return fail("invalid");
  const d = parsed.data;
  const org = ctx.organizationId;

  try {
    const db = tenantDb(org);
    const po = await db.purchaseOrder.findFirst({ where: { id }, select: { status: true, obraId: true, version: true } });
    if (!po) return fail("unknown");
    if (po.status !== "DRAFT") return fail("state");
    if (po.version !== version) return fail("conflict");
    // Absent (or no Obras screen) keeps the obra; "" clears it; another id is checked against the company.
    const obraId = await editedValue(org, "obra", canUseScreen(ctx, "obras") && sentObra(input), d.obraId, po.obraId);

    const [supplierId, warehouseId, validItems] = await Promise.all([
      validSupplier(db, d.supplierId),
      validWarehouse(db, d.warehouseId),
      validItemIds(db, d.items.map((i) => i.itemId ?? "")),
    ]);
    const rows = lineRows(org, d, validItems);

    const done = await db.$transaction(async (tx) => {
      const head = await tx.purchaseOrder.updateMany({
        where: { id, organizationId: org, status: "DRAFT", version },
        data: {
          supplierId,
          warehouseId,
          expectedAt: d.expectedAt ?? null,
          notes: s(d.notes),
          obraId,
          total: orderTotal(rows),
          version: { increment: 1 },
        },
      });
      if (head.count === 0) return false;
      await tx.purchaseOrderItem.deleteMany({ where: { purchaseOrderId: id, organizationId: org } });
      await tx.purchaseOrderItem.createMany({ data: rows.map((r) => ({ ...r, purchaseOrderId: id })) });
      return true;
    });
    if (!done) return fail("conflict");
    revalidatePurchase(id);
    return { ok: true, id };
  } catch (e) {
    console.error("updatePurchaseOrder failed", e);
    return fail("unknown");
  }
}
```

- [ ] **Passo 5: o `move` e os avisos (substituem `TRANSITIONS` e `setPurchaseOrderStatus`, linhas 168–201)**

```ts
type PurchaseMove = "submit" | "approve" | "return" | "order" | "cancel";

/**
 * Notices (etapa 3 §3): submitted → the managers (no valid manager: the board; no policy: OWNER and ADMIN); sent on
 * to the board → the board; approved or returned → who submitted it (the last move to PENDING_MANAGER). Only members
 * with the supplies screen (they open the link), never the person who acted. A failure here never undoes the move.
 */
async function notifyPurchaseMove(
  db: TenantDb,
  org: string,
  n: {
    m: PurchaseMove;
    to: PurchaseOrderStatus;
    id: string;
    code: string | null;
    actor: { id: string; name: string };
    reason: string;
    policy: ApprovalPolicyRule | null;
    members: SupplyMember[];
  },
) {
  try {
    let users: string[] = [];
    let type: string | null = null;
    if (n.m === "submit") {
      users = approversToNotify(n.policy, n.members, "PENDING_MANAGER");
      type = "PURCHASE_SUBMITTED";
    } else if (n.m === "approve" && n.to === "PENDING_DIRECTOR") {
      users = approversToNotify(n.policy, n.members, "PENDING_DIRECTOR");
      type = "PURCHASE_TO_DIRECTOR";
    } else if (n.m === "approve" || n.m === "return") {
      const sent = await db.statusTransition.findFirst({
        where: { entity: "PurchaseOrder", entityId: n.id, to: "PENDING_MANAGER" },
        orderBy: { createdAt: "desc" },
        select: { userId: true },
      });
      const eligible = new Set(n.members.map((x) => x.userId));
      users = sent?.userId && eligible.has(sent.userId) ? [sent.userId] : [];
      type = n.m === "approve" ? "PURCHASE_APPROVED" : "PURCHASE_RETURNED";
    }
    users = [...new Set(users)].filter((u) => u !== n.actor.id);
    if (!type || users.length === 0) return;
    await db.notification.createMany({
      data: users.map((userId) => ({
        organizationId: org,
        userId,
        type: type!,
        data: { actor: n.actor.name, title: n.code ? `OC ${n.code}` : "OC", ...(n.reason ? { name: n.reason } : {}) },
        link: `/app/supplies/purchases/${n.id}`,
      })),
    });
  } catch (error) {
    console.error("[purchases] notify failed", error);
  }
}

/**
 * Every status change of a purchase goes through transition() (etapa 3 §3), with the version the person saw. Approve
 * and return ask approvalDecision() with the policy and the members of this moment; the limit is checked against the
 * stored total, which the version pins.
 */
async function move(id: string, m: PurchaseMove, version: number, note: unknown = ""): Promise<PurchaseResult> {
  const ctx = await getOrgContext();
  if (!ctx || !canUseScreen(ctx, "supplies")) return fail("unauthorized");
  if (!Number.isInteger(version)) return fail("invalid");
  const reason = typeof note === "string" ? note.trim() : "";
  if (m === "return" && (reason.length < 3 || reason.length > 1000)) return fail("invalid");
  const org = ctx.organizationId;
  const db = tenantDb(org);

  try {
    const po = await db.purchaseOrder.findFirst({
      where: { id },
      select: {
        status: true,
        version: true,
        total: true,
        code: true,
        _count: { select: { items: { where: { organizationId: org } } } },
      },
    });
    if (!po) return fail("unknown");
    if (po.version !== version) return fail("conflict");
    const from = po.status;
    const total = Number(po.total);
    const usesPolicy = m === "submit" || m === "approve" || m === "return";
    const [policy, members] = usesPolicy
      ? await Promise.all([getApprovalPolicy(org), supplyMembers(org)])
      : [null, [] as SupplyMember[]];

    let to: PurchaseOrderStatus;
    let data: Prisma.PurchaseOrderUpdateManyMutationInput = {};
    let snapshot: Prisma.InputJsonValue | undefined;
    if (m === "submit") {
      if (from !== "DRAFT") return fail("state");
      // Nothing to approve: no lines, or a total of 0 (an approved purchase never changes price; the 5b creates them
      // at 0 from a request). Parecer do auditor sobre a789ace, nit a.
      if (po._count.items === 0 || total <= 0) return fail("nothing");
      to = "PENDING_MANAGER";
    } else if (m === "approve" || m === "return") {
      if (!PURCHASE_PENDING_STATUSES.includes(from)) return fail("state");
      const decision = approvalDecision(policy, members, ctx.userId, from, total);
      if (!decision.can) return fail("forbidden");
      if (m === "return") {
        to = "DRAFT";
      } else {
        to = decision.to;
        snapshot = { as: decision.as, total, limit: policy?.limit ?? null };
        if (to === "APPROVED") data = { approvedAt: new Date(), approvedById: ctx.userId };
      }
    } else if (m === "order") {
      if (from !== "APPROVED") return fail("state");
      to = "ORDERED";
      data = { orderedAt: new Date() };
    } else {
      if (!PURCHASE_CANCELABLE_STATUSES.includes(from)) return fail("state");
      to = "CANCELED";
    }

    const done = await db.$transaction((tx) =>
      transition(tx, {
        organizationId: org,
        entity: "PurchaseOrder",
        id,
        from,
        to,
        userId: ctx.userId,
        note: m === "return" ? reason : null,
        snapshot,
        version,
        data,
      }),
    );
    if (!done) return fail("conflict");

    await notifyPurchaseMove(db, org, {
      m,
      to,
      id,
      code: po.code,
      actor: { id: ctx.userId, name: ctx.user.name },
      reason: m === "return" ? reason : "",
      policy,
      members,
    });
    revalidatePurchase(id);
    return { ok: true, id };
  } catch (e) {
    console.error(`[purchases] ${m} failed`, e);
    return fail("unknown");
  }
}

export async function submitPurchaseOrder(id: string, version: number): Promise<PurchaseResult> {
  return move(id, "submit", version);
}
export async function approvePurchaseOrder(id: string, version: number): Promise<PurchaseResult> {
  return move(id, "approve", version);
}
export async function returnPurchaseOrder(id: string, version: number, note: string): Promise<PurchaseResult> {
  return move(id, "return", version, note);
}
export async function orderPurchaseOrder(id: string, version: number): Promise<PurchaseResult> {
  return move(id, "order", version);
}
export async function cancelPurchaseOrder(id: string, version: number): Promise<PurchaseResult> {
  return move(id, "cancel", version);
}
```

- [ ] **Passo 6: `receivePurchaseOrder` com a versão (substitui as linhas 203–297)**

O cálculo das linhas fica **igual** ao de hoje (linhas 222–283). Mudam a assinatura, a leitura, o "receivable" pela
constante e a gravação:

```ts
export async function receivePurchaseOrder(id: string, input: unknown, version: number): Promise<PurchaseResult> {
  const ctx = await getOrgContext();
  if (!ctx || !canUseScreen(ctx, "supplies")) return fail("unauthorized");
  const parsed = receiveSchema.safeParse(input);
  if (!parsed.success || !Number.isInteger(version)) return fail("invalid");
  const org = ctx.organizationId;

  try {
    const db = tenantDb(org);
    const po = await db.purchaseOrder.findFirst({
      where: { id },
      include: { items: { where: { organizationId: org } } },
    });
    if (!po) return fail("unknown");
    if (!PURCHASE_RECEIVABLE_STATUSES.includes(po.status)) return fail("state");
    if (po.version !== version) return fail("conflict");

    // … byId, stockItems, controls, movements, lineUpdates, costUpdates: as today (lines 222–265) …

    if (!lineUpdates.length) return fail("nothing");

    // … fresh, allReceived, anyReceived: as today (lines 277–282) …
    const status: PurchaseOrderStatus = allReceived ? "RECEIVED" : anyReceived ? "PARTIAL" : po.status;

    // The lines above were computed from the version read; the first statement takes the row only if it is still that
    // version (and adds 1). A second receipt with the same version waits on the row, then finds version + 1 → conflict:
    // stock never gets the same goods twice (etapa 3 §3, ajuste 2).
    const done = await db.$transaction(async (tx) => {
      const head = await tx.purchaseOrder.updateMany({
        where: { id, organizationId: org, status: po.status, version },
        data: { status, receivedAt: allReceived ? new Date() : po.receivedAt, version: { increment: 1 } },
      });
      if (head.count === 0) return false;
      if (movements.length) await tx.stockMovement.createMany({ data: movements });
      for (const u of lineUpdates) {
        await tx.purchaseOrderItem.updateMany({
          where: { id: u.lineId, organizationId: org },
          data: { receivedQty: u.newReceived },
        });
      }
      for (const c of costUpdates) {
        await tx.supplyItem.updateMany({ where: { id: c.itemId, organizationId: org }, data: { lastCost: c.cost } });
      }
      if (status !== po.status) {
        await tx.statusTransition.create({
          data: { organizationId: org, entity: "PurchaseOrder", entityId: id, from: po.status, to: status, userId: ctx.userId },
        });
      }
      return true;
    });
    if (!done) return fail("conflict");
    revalidatePurchase(id);
    revalidatePath("/app/supplies/stock");
    return { ok: true, id };
  } catch (e) {
    console.error("receivePurchaseOrder failed", e);
    return fail("unknown");
  }
}
```

Na hora de escrever, os dois trechos marcados como "as today" são copiados **literalmente** das linhas citadas. A
única troca dentro deles é `ctx.organizationId` → `org`.

- [ ] **Passo 7: `postPurchaseToFinance` com a versão (substitui as linhas 299–367)**

```ts
/**
 * Post the order to the finance ledger as a payable (EXPENSE / PENDING), once. Raw prisma with the company explicit
 * (it crosses into Finance). The transaction starts by taking the purchase only if it still has the version seen, no
 * entry yet and a postable status (and adds 1), so two clicks never create two entries (etapa 3 §3, ajuste 2).
 */
export async function postPurchaseToFinance(id: string, version: number): Promise<PurchaseResult> {
  const ctx = await getOrgContext();
  if (!ctx || !canUseScreen(ctx, "supplies")) return fail("unauthorized");
  if (!Number.isInteger(version)) return fail("invalid");
  const org = ctx.organizationId;

  try {
    const po = await prisma.purchaseOrder.findFirst({
      where: { id, organizationId: org },
      select: {
        id: true,
        code: true,
        status: true,
        total: true,
        supplierId: true,
        expectedAt: true,
        financeEntryId: true,
        obraId: true,
        version: true,
      },
    });
    if (!po) return fail("unknown");
    if (po.financeEntryId || !PURCHASE_POSTABLE_STATUSES.includes(po.status)) return fail("state");
    if (po.version !== version) return fail("conflict");
    const amount = money(Number(po.total));
    if (amount <= 0) return fail("nothing");
    if (!(await orgHasFeature(org, "finance"))) return fail("unknown");

    const supplier = po.supplierId
      ? await prisma.supplier.findFirst({ where: { id: po.supplierId, organizationId: org }, select: { name: true } })
      : null;
    const label = po.code ? `Compra OC ${po.code}` : "Compra";
    const description = supplier?.name ? `${label} — ${supplier.name}` : label;

    const done = await prisma.$transaction(async (tx) => {
      const head = await tx.purchaseOrder.updateMany({
        where: { id: po.id, organizationId: org, version, financeEntryId: null, status: { in: PURCHASE_POSTABLE_STATUSES } },
        data: { version: { increment: 1 } },
      });
      if (head.count === 0) return false;
      const entry = await tx.financeEntry.create({
        data: {
          organizationId: org,
          type: "EXPENSE",
          description,
          amount,
          status: "PENDING",
          dueDate: po.expectedAt ?? new Date(),
          purchaseOrderId: po.id,
          // The expense belongs to the purchase's obra (checked when the purchase was saved).
          obraId: po.obraId,
          createdById: ctx.userId,
        },
        select: { id: true },
      });
      await tx.purchaseOrder.updateMany({ where: { id: po.id, organizationId: org }, data: { financeEntryId: entry.id } });
      return true;
    });
    if (!done) return fail("conflict");

    revalidatePurchase(id);
    revalidatePath("/app/finance/entries");
    return { ok: true, id };
  } catch (e) {
    console.error("postPurchaseToFinance failed", e);
    return fail("unknown");
  }
}
```

- [ ] **Passo 8: `deletePurchaseOrder` atômico (substitui as linhas 369–384)**

```ts
/** Delete a draft or a canceled purchase. One conditional statement: racing a submission, only one of the two wins. */
export async function deletePurchaseOrder(id: string): Promise<{ ok: boolean }> {
  const ctx = await getOrgContext();
  if (!ctx || !canUseScreen(ctx, "supplies")) return { ok: false };
  try {
    const res = await tenantDb(ctx.organizationId).purchaseOrder.deleteMany({
      where: { id, status: { in: ["DRAFT", "CANCELED"] } },
    });
    if (res.count === 0) return { ok: false };
    revalidatePath("/app/supplies/purchases");
    return { ok: true };
  } catch (e) {
    console.error("deletePurchaseOrder failed", e);
    return { ok: false };
  }
}
```

- [ ] **Passo 9: `src/lib/queries/purchases.ts`: versão e histórico no detalhe**

Em `getPurchaseOrder`, depois de ler `supplier`/`warehouse`:

```ts
  const history = await db.statusTransition.findMany({
    where: { entity: "PurchaseOrder", entityId: o.id },
    orderBy: { createdAt: "asc" },
    select: { id: true, from: true, to: true, userId: true, note: true, snapshot: true, createdAt: true },
  });
  const names = await memberNames(organizationId, history.map((h) => h.userId));
```

No objeto devolvido, depois de `status: o.status,`: `version: o.version,`. Depois de `items`:

```ts
    history: history.map((h) => ({
      id: h.id,
      from: h.from,
      to: h.to,
      note: h.note,
      createdAt: h.createdAt,
      userName: h.userId ? (names.get(h.userId) ?? null) : null,
      as: approvedAs(h.snapshot),
    })),
```

E, no topo do arquivo:

```ts
import { memberNames } from "@/lib/queries/obras";

/** The approval step of a history row ("manager"/"director"), from the snapshot the approval stores (etapa 3 §3). */
function approvedAs(s: Prisma.JsonValue | null): "manager" | "director" | null {
  if (!s || typeof s !== "object" || Array.isArray(s)) return null;
  const v = (s as Prisma.JsonObject).as;
  return v === "manager" || v === "director" ? v : null;
}
```

Os campos `version` e `history` entram no `type PurchaseOrderDetail`, com
`history: { id: string; from: string | null; to: string; note: string | null; createdAt: Date; userName: string |
null; as: "manager" | "director" | null }[]`.

- [ ] **Passo 10: rodar o typecheck**

Rodar: `npm run typecheck`
Esperado: erros só em `purchase-detail.tsx` (ainda chama o `setPurchaseOrderStatus`) e `purchase-form.tsx` (falta a
versão). A Task 4 corrige.

---

### Task 4: Telas: configuração, botões por permissão, histórico, leitores, avisos e i18n

**Arquivos:**
- Criar: `src/app/[locale]/app/supplies/approvals/page.tsx`, `src/components/supplies/approval-policy-form.tsx`
- Alterar: `src/app/[locale]/app/supplies/purchases/[id]/page.tsx`, `src/components/supplies/purchase-detail.tsx`
- Alterar: `src/components/supplies/purchase-form.tsx:110-118`, `src/components/supplies/purchase-status.ts`,
  `src/components/supplies/purchases-list.tsx:9`, `src/components/supplies/supplies-nav.tsx`
- Alterar: `src/components/app/notification-bell.tsx:22-51`
- Alterar (leitores):
  - `src/lib/queries/supply-indicators.ts:28`, `src/lib/queries/obras.ts:236`;
  - `src/lib/assistant/tools.ts:466`, `src/lib/queries/mcp/plataforma.ts:141`;
  - `src/lib/mcp/tools/suprimentos.ts:66-69`.
- Alterar: `src/messages/pt.json`, `src/messages/en.json`

**Interfaces:**
- Consome: as actions e consultas da Task 3; os grupos de status e o `approvalDecision` da Task 1.
- Produz: o `PurchaseDetail` recebe `approval: { to: "APPROVED" | "PENDING_DIRECTOR" } | null`. Os botões têm
  `data-move="submit|approve|return|order|cancel"` (marcas para o ponta a ponta), e a tela de configuração tem
  `data-policy="none"` quando não há política.

- [ ] **Passo 1: leitores pela constante**

Os quatro leitores trocam a lista literal `["DRAFT", "APPROVED", "ORDERED", "PARTIAL"]` por `PURCHASE_OPEN_STATUSES`,
com o import `import { PURCHASE_OPEN_STATUSES } from "@/lib/supplies/purchase-status";`:
- `supply-indicators.ts:28`: `where: { status: { in: PURCHASE_OPEN_STATUSES } }`;
- `obras.ts:236`: `where: { obraId, status: { in: PURCHASE_OPEN_STATUSES }, financeEntryId: null }`;
- `plataforma.ts:141`: `db.purchaseOrder.count({ where: { status: { in: PURCHASE_OPEN_STATUSES } } })`;
- `tools.ts:466`: `const open = orders.filter((o) => PURCHASE_OPEN_STATUSES.includes(o.status));`.

`supply-indicators.ts:32` (ORDERED/PARTIAL, "a receber") **não** muda: compra pendente ainda não foi pedida.

MCP, `src/lib/mcp/tools/suprimentos.ts:66-69`:

```ts
      status: z
        .enum(PURCHASE_STATUSES)
        .optional()
        .describe(
          "DRAFT, PENDING_MANAGER (aguardando gestor), PENDING_DIRECTOR (aguardando diretoria), APPROVED, ORDERED, " +
            "PARTIAL (recebido em parte), RECEIVED ou CANCELED",
        ),
```

com `import { PURCHASE_STATUSES } from "@/lib/supplies/purchase-status";`.

Conferir que não sobrou lista literal:
`grep -rn '"DRAFT", "APPROVED"' src` → nada.

- [ ] **Passo 2: cores e lista**

`src/components/supplies/purchase-status.ts`:

```ts
/** Shared badge styling per purchase-order status. The statuses themselves live in src/lib/supplies/purchase-status.ts. */
export const statusBadgeCls: Record<string, string> = {
  DRAFT: "bg-muted text-muted-foreground",
  PENDING_MANAGER: "bg-orange-500/15 text-orange-600 dark:text-orange-400",
  PENDING_DIRECTOR: "bg-fuchsia-500/15 text-fuchsia-600 dark:text-fuchsia-400",
  APPROVED: "bg-brand/10 text-brand",
  ORDERED: "bg-violet-500/15 text-violet-600 dark:text-violet-400",
  PARTIAL: "bg-amber-500/15 text-amber-600 dark:text-amber-400",
  RECEIVED: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400",
  CANCELED: "bg-red-500/10 text-red-600 dark:text-red-400",
};
```

`purchases-list.tsx:9`:

```ts
import { statusBadgeCls } from "@/components/supplies/purchase-status";
import { PURCHASE_STATUSES } from "@/lib/supplies/purchase-status";
```

- [ ] **Passo 3: o menu de Suprimentos**

Em `supplies-nav.tsx`:
- acrescentar `"/app/supplies/approvals"` em `SECTION_ROOTS`;
- `const PURCHASE_PATHS = ["/app/supplies/purchases", "/app/supplies/approvals"];` ao lado de `ASSET_PATHS`;
- `const inPurchases = PURCHASE_PATHS.some((p) => pathname.startsWith(p));`;
- a aba de topo `purchases` fica com `active: inPurchases`;
- o bloco de subabas ganha, antes do `else if (inRegistries)`:

```ts
  } else if (inPurchases) {
    subs = [
      { href: "/app/supplies/purchases", label: t("nav.orders"), active: pathname.startsWith("/app/supplies/purchases") },
      { href: "/app/supplies/approvals", label: t("nav.approvals"), active: pathname.startsWith("/app/supplies/approvals") },
    ];
```

- [ ] **Passo 4: a tela de configuração**

`src/app/[locale]/app/supplies/approvals/page.tsx`:

```tsx
import { getTranslations } from "next-intl/server";
import { requireOrgContext, hasRole } from "@/lib/tenant";
import { approvalSettings } from "@/lib/queries/purchase-approvals";
import { ApprovalPolicyForm } from "@/components/supplies/approval-policy-form";
import { resolveLocale } from "@/i18n/routing";
import { guardArea } from "@/lib/page-guards";

export const dynamic = "force-dynamic";

/** Who approves the company's purchases (etapa 3 §3). Everyone with Suprimentos sees it; OWNER/ADMIN edit. */
export default async function PurchaseApprovalsPage({ params }: { params: Promise<{ locale: string }> }) {
  const locale = resolveLocale((await params).locale);
  const ctx = await requireOrgContext(locale);
  await guardArea(ctx, "supplies", locale);
  const t = await getTranslations("supplies.approvals");
  const data = await approvalSettings(ctx.organizationId);

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{t("title")}</h1>
        <p className="mt-1 text-muted-foreground">{t("subtitle")}</p>
      </div>
      <ApprovalPolicyForm members={data.members} policy={data.policy} canEdit={hasRole(ctx.role, "ADMIN")} />
    </div>
  );
}
```

`src/components/supplies/approval-policy-form.tsx`:

```tsx
"use client";

import { useState, useTransition } from "react";
import { useLocale, useTranslations } from "next-intl";
import { useRouter } from "@/i18n/navigation";
import { useNotify } from "@/components/ui/toast";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/field";
import { savePurchaseApprovalPolicy } from "@/app/actions/purchase-approvals";
import type { ApprovalSettings, SupplyMember } from "@/lib/queries/purchase-approvals";

function PeopleList({
  legend,
  people,
  chosen,
  onToggle,
  disabled,
  fixed,
}: {
  legend: string;
  people: SupplyMember[];
  chosen: Set<string>;
  onToggle: (id: string) => void;
  disabled: boolean;
  /** Shown checked and locked (the owner, always on the board). */
  fixed?: { name: string; note: string } | null;
}) {
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1 text-sm font-medium">{legend}</legend>
      {fixed ? (
        <label className="flex items-center gap-2 text-sm text-muted-foreground">
          <input type="checkbox" checked disabled className="size-4" />
          {fixed.name} · {fixed.note}
        </label>
      ) : null}
      {people.map((p) => (
        <label key={p.userId} className="flex items-center gap-2 text-sm max-md:min-h-11">
          <input
            type="checkbox"
            className="size-4"
            checked={chosen.has(p.userId)}
            disabled={disabled}
            onChange={() => onToggle(p.userId)}
          />
          {p.name}
        </label>
      ))}
    </fieldset>
  );
}

export function ApprovalPolicyForm({ members, policy, canEdit }: ApprovalSettings & { canEdit: boolean }) {
  const t = useTranslations("supplies.approvals");
  const locale = useLocale();
  const router = useRouter();
  const notify = useNotify();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [limit, setLimit] = useState(policy ? String(policy.limit) : "");
  const [managers, setManagers] = useState(() => new Set(policy?.managerIds ?? []));
  const [directors, setDirectors] = useState(() => new Set(policy?.directorIds ?? []));

  const owner = members.find((m) => m.role === "OWNER") ?? null;
  const others = members.filter((m) => m.role !== "OWNER");
  const toggle = (set: Set<string>, put: (s: Set<string>) => void) => (id: string) => {
    const next = new Set(set);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    put(next);
  };

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    start(async () => {
      const res = await savePurchaseApprovalPolicy({ limit, managerIds: [...managers], directorIds: [...directors] });
      if (res.ok) {
        notify("saved");
        router.refresh();
      } else {
        setError(t(res.error === "invalid" ? "invalid" : res.error === "conflict" ? "conflict" : "saveError"));
      }
    });
  }

  return (
    <form onSubmit={onSubmit} className="flex max-w-2xl flex-col gap-5">
      {!policy ? (
        <p data-policy="none" className="rounded-lg bg-muted/50 p-3 text-sm text-muted-foreground">
          {t("noPolicy")}
        </p>
      ) : null}
      {!canEdit ? <p className="text-sm text-muted-foreground">{t("readOnly")}</p> : null}
      <div>
        <Label htmlFor="limit">{t("limit")}</Label>
        <Input
          id="limit"
          type="number"
          step="0.01"
          min="0.01"
          inputMode="decimal"
          className="max-w-48"
          value={limit}
          disabled={!canEdit}
          onChange={(e) => setLimit(e.target.value)}
        />
        <p className="mt-1 text-xs text-muted-foreground">{t("limitHint")}</p>
      </div>
      <div className="grid gap-5 sm:grid-cols-2">
        <PeopleList legend={t("managers")} people={others} chosen={managers} onToggle={toggle(managers, setManagers)} disabled={!canEdit} />
        <PeopleList
          legend={t("directors")}
          people={others}
          chosen={directors}
          onToggle={toggle(directors, setDirectors)}
          disabled={!canEdit}
          fixed={owner ? { name: owner.name, note: t("ownerAlways") } : null}
        />
      </div>
      <p className="text-xs text-muted-foreground">{t("onlyWithScreen")}</p>
      {policy?.updatedByName ? (
        <p className="text-xs text-muted-foreground">
          {t("updated", {
            when: new Date(policy.updatedAt).toLocaleString(locale, { timeZone: "America/Sao_Paulo" }),
            name: policy.updatedByName,
          })}
        </p>
      ) : null}
      {error ? <p className="text-sm text-red-600">{error}</p> : null}
      {canEdit ? (
        <div>
          <Button type="submit" disabled={pending}>
            {pending ? t("saving") : t("save")}
          </Button>
        </div>
      ) : null}
    </form>
  );
}
```

O dono não entra na lista de gestores: ele já aprova tudo, como diretoria.

- [ ] **Passo 5: a página da compra calcula se quem vê pode aprovar**

Em `src/app/[locale]/app/supplies/purchases/[id]/page.tsx`, depois de `if (!order) notFound();`:

```tsx
  // Only the approver sees Approve/Return (etapa 3 §3); the action decides again on the server.
  const pending = PURCHASE_PENDING_STATUSES.includes(order.status);
  const [policy, members] = pending
    ? await Promise.all([getApprovalPolicy(ctx.organizationId), supplyMembers(ctx.organizationId)])
    : [null, []];
  const decision = pending ? approvalDecision(policy, members, ctx.userId, order.status, order.total) : null;
```

E no JSX: `approval={decision?.can ? { to: decision.to } : null}`. Imports: `PURCHASE_PENDING_STATUSES`,
`getApprovalPolicy`, `supplyMembers` e `approvalDecision`.

- [ ] **Passo 6: `purchase-detail.tsx`**

Imports:
- trocar o bloco das actions por `submitPurchaseOrder, approvePurchaseOrder, returnPurchaseOrder,
  orderPurchaseOrder, cancelPurchaseOrder, receivePurchaseOrder, deletePurchaseOrder, postPurchaseToFinance`;
- acrescentar `import { usePrompt } from "@/components/ui/prompt";`;
- acrescentar `import { PURCHASE_CANCELABLE_STATUSES, PURCHASE_RECEIVABLE_STATUSES, PURCHASE_POSTABLE_STATUSES }
  from "@/lib/supplies/purchase-status";`;
- os ícones ganham `SendHorizontal, Undo2`.

A prop nova:

```tsx
  /** Set only when the person viewing can approve this step (resolved by the page with approvalDecision()). */
  approval?: { to: "APPROVED" | "PENDING_DIRECTOR" } | null;
```

As permissões (substituem as linhas 44–52):

```tsx
  const st = order.status;
  const canEdit = st === "DRAFT";
  const canSubmit = st === "DRAFT" && order.items.length > 0;
  const canApprove = approval != null;
  const canOrder = st === "APPROVED";
  const canReceive = PURCHASE_RECEIVABLE_STATUSES.includes(st);
  const canCancel = PURCHASE_CANCELABLE_STATUSES.includes(st);
  const canDelete = st === "DRAFT" || st === "CANCELED";
  const posted = !!order.financeEntryId;
  const canPost = hasFinance && !posted && order.total > 0 && PURCHASE_POSTABLE_STATUSES.includes(st);
```

A mensagem de erro por código e as mudanças (substituem `transition()` e `onCancel()`, linhas 70–84):

```tsx
  const errorText = (e: string) =>
    e === "conflict" || e === "state" ? t("conflictError") : e === "forbidden" ? t("forbiddenError") : t("actionError");

  function run(call: () => Promise<{ ok: boolean; error?: string }>, done = "statusChanged") {
    setError(null);
    start(async () => {
      const res = await call();
      if (res.ok) {
        notify(done);
        router.refresh();
      } else setError(errorText(res.error ?? ""));
    });
  }

  async function onSubmitForApproval() {
    if (!(await confirm({ description: t("submitConfirm"), confirmLabel: t("submit") }))) return;
    run(() => submitPurchaseOrder(order.id, order.version));
  }
  async function onApprove() {
    const label = approval?.to === "PENDING_DIRECTOR" ? t("approveToDirector") : t("approve");
    if (!(await confirm({ description: t("approveConfirm", { total: brl.format(order.total) }), confirmLabel: label }))) return;
    run(() => approvePurchaseOrder(order.id, order.version));
  }
  async function onReturn() {
    const note = await prompt({ title: t("return"), label: t("returnReason"), confirmLabel: t("return") });
    if (!note) return;
    run(() => returnPurchaseOrder(order.id, order.version, note));
  }
  async function onCancel() {
    if (!(await confirm({ description: t("cancelConfirm"), confirmLabel: t("cancelOrder"), variant: "danger" }))) return;
    run(() => cancelPurchaseOrder(order.id, order.version));
  }
```

com `const prompt = usePrompt();` junto dos outros ganchos. `post()` passa a chamar
`postPurchaseToFinance(order.id, order.version)` e `submitReceive()` passa a chamar
`receivePurchaseOrder(order.id, { lines }, order.version)`, os dois com `errorText(res.error)` no erro.

Os botões (substituem os de aprovar e pedir, linhas 143–154; o de cancelar ganha o `data-move`):

```tsx
          {canSubmit ? (
            <Button size="sm" variant="outline" disabled={pending} onClick={onSubmitForApproval} data-move="submit">
              <SendHorizontal className="size-4" />
              {t("submit")}
            </Button>
          ) : null}
          {canApprove ? (
            <Button size="sm" disabled={pending} onClick={onApprove} data-move="approve">
              <Check className="size-4" />
              {approval?.to === "PENDING_DIRECTOR" ? t("approveToDirector") : t("approve")}
            </Button>
          ) : null}
          {canApprove ? (
            <Button size="sm" variant="outline" disabled={pending} onClick={onReturn} data-move="return">
              <Undo2 className="size-4" />
              {t("return")}
            </Button>
          ) : null}
          {canOrder ? (
            <Button size="sm" variant="outline" disabled={pending} onClick={() => run(() => orderPurchaseOrder(order.id, order.version))} data-move="order">
              <Send className="size-4" />
              {t("order")}
            </Button>
          ) : null}
```

O histórico, depois do `<dl>` de dados:

```tsx
      {order.history.length > 0 ? (
        <section className="rounded-xl border border-border bg-card p-4" data-section="history">
          <h2 className="mb-2 text-sm font-medium">{t("history.title")}</h2>
          <ol className="flex flex-col gap-2 text-sm">
            {order.history.map((h) => (
              <li key={h.id} className="flex flex-col">
                <span>
                  {t("history.line", {
                    when: new Date(h.createdAt).toLocaleString(locale, { timeZone: "America/Sao_Paulo" }),
                    from: h.from ? t(`status.${h.from}`) : "—",
                    to: t(`status.${h.to}`),
                    name: h.userName ?? "—",
                  })}
                  {h.as ? ` (${t(h.as === "manager" ? "history.asManager" : "history.asDirector")})` : ""}
                </span>
                {h.note ? <span className="text-xs text-muted-foreground">{t("history.reason", { note: h.note })}</span> : null}
              </li>
            ))}
          </ol>
        </section>
      ) : null}
```

- [ ] **Passo 7: o formulário manda a versão**

`purchase-form.tsx:110` passa a:
`initial ? await updatePurchaseOrder(initial.id, input, initial.version) : await createPurchaseOrder(input)`.

E o `else` do erro:
`setError(res.error === "conflict" || res.error === "state" ? t("conflictError") : t("saveError"));`.

- [ ] **Passo 8: os avisos no sino**

Em `notification-bell.tsx`:
- `ICONS` ganha `PURCHASE_SUBMITTED: ClipboardCheck`, `PURCHASE_TO_DIRECTOR: ClipboardCheck`,
  `PURCHASE_APPROVED: CheckCircle2` e `PURCHASE_RETURNED: Undo2` (importar `CheckCircle2` de `lucide-react`, se ainda
  não estiver);
- `ASSIGN_TYPES` ganha os 4 tipos.

- [ ] **Passo 9: i18n (pt e en, mesmas chaves)**

Por script de scratchpad (como nas etapas anteriores, `add-i18n-obj.js`), nunca à mão nos dois arquivos:

| Chave | pt | en |
|---|---|---|
| `supplies.nav.orders` | Ordens de compra | Purchase orders |
| `supplies.nav.approvals` | Aprovação | Approval |
| `supplies.purchases.status.PENDING_MANAGER` | Aguardando gestor | Awaiting manager |
| `supplies.purchases.status.PENDING_DIRECTOR` | Aguardando diretoria | Awaiting board |
| `supplies.purchases.submit` | Enviar para aprovação | Submit for approval |
| `supplies.purchases.submitConfirm` | Enviar esta compra para aprovação? Depois de enviada, ela só volta a ser editada se for devolvida. | Submit this purchase for approval? Once submitted, it can only be edited again if it is returned. |
| `supplies.purchases.approveToDirector` | Aprovar e enviar à diretoria | Approve and send to the board |
| `supplies.purchases.approveConfirm` | Aprovar esta compra de {total}? | Approve this {total} purchase? |
| `supplies.purchases.return` | Devolver | Return |
| `supplies.purchases.returnReason` | Motivo (quem enviou vai receber) | Reason (the person who submitted it will see it) |
| `supplies.purchases.conflictError` | Esta compra mudou desde que você abriu a página. Recarregue e tente de novo. | This purchase changed since you opened the page. Reload and try again. |
| `supplies.purchases.forbiddenError` | Você não pode aprovar esta compra. | You can't approve this purchase. |
| `supplies.purchases.history.title` | Histórico | History |
| `supplies.purchases.history.line` | {when} · {from} → {to} · {name} | {when} · {from} → {to} · {name} |
| `supplies.purchases.history.reason` | Motivo: {note} | Reason: {note} |
| `supplies.purchases.history.asManager` | como gestor | as manager |
| `supplies.purchases.history.asDirector` | como diretoria | as board |
| `supplies.approvals.title` | Aprovação de compras | Purchase approval |
| `supplies.approvals.subtitle` | Quem aprova as compras da empresa e até que valor o gestor aprova sozinho. | Who approves the company's purchases, and up to what amount a manager approves alone. |
| `supplies.approvals.limit` | Limite do gestor (R$) | Manager limit (R$) |
| `supplies.approvals.limitHint` | Até este valor, a aprovação do gestor basta. Acima dele, a compra vai também para a diretoria. | Up to this amount, the manager's approval is enough. Above it, the purchase also goes to the board. |
| `supplies.approvals.managers` | Gestores | Managers |
| `supplies.approvals.directors` | Diretoria | Board |
| `supplies.approvals.ownerAlways` | dono da empresa, sempre na diretoria | company owner, always on the board |
| `supplies.approvals.onlyWithScreen` | Só aparecem membros com acesso a Suprimentos. | Only members with access to Supplies are listed. |
| `supplies.approvals.noPolicy` | Ainda sem configuração: o dono e os administradores aprovam qualquer valor, numa aprovação só. | Not set up yet: the owner and the admins approve any amount, in a single approval. |
| `supplies.approvals.readOnly` | Só o dono e os administradores mudam esta configuração. | Only the owner and the admins can change this. |
| `supplies.approvals.save` | Salvar | Save |
| `supplies.approvals.saving` | Salvando… | Saving… |
| `supplies.approvals.saveError` | Não foi possível salvar. | Couldn't save. |
| `supplies.approvals.invalid` | Confira o limite e as pessoas escolhidas. | Check the limit and the people chosen. |
| `supplies.approvals.conflict` | Outra pessoa salvou ao mesmo tempo. Recarregue a página. | Someone else saved at the same time. Reload the page. |
| `supplies.approvals.updated` | Atualizado em {when} por {name} | Updated on {when} by {name} |
| `notifications.kind.PURCHASE_SUBMITTED` | {actor} enviou uma compra para aprovação | {actor} submitted a purchase for approval |
| `notifications.kind.PURCHASE_TO_DIRECTOR` | {actor} aprovou uma compra como gestor; falta a diretoria | {actor} approved a purchase as manager; the board is next |
| `notifications.kind.PURCHASE_APPROVED` | {actor} aprovou a compra que você enviou | {actor} approved the purchase you submitted |
| `notifications.kind.PURCHASE_RETURNED` | {actor} devolveu uma compra: {name} | {actor} returned a purchase: {name} |

São 37 chaves. A contagem real sai do script de paridade na hora do commit e vai para o `CLAUDE.md`.

- [ ] **Passo 10: rodar**

Rodar: `npm run typecheck && npm run lint && npm run check:obras && npm run check:page-guards`
Esperado: tudo verde. Conferir também `grep -rn "setPurchaseOrderStatus" src` → nada.

- [ ] **Passo 11: commit (Tasks 1 a 4)**

Rodar `bash <scratchpad>/cinco.sh`; só com tudo verde:

```bash
git add prisma/schema.prisma prisma/migrations/*_obras_purchase_approval src/lib/supplies src/lib/validations/purchase-approval.ts \
  src/lib/queries/purchase-approvals.ts src/app/actions/purchase-approvals.ts src/app/actions/purchases.ts \
  src/lib/queries/purchases.ts src/lib/status/transition.ts src/lib/tenant-models.ts "src/app/[locale]/app/supplies" \
  src/components/supplies src/components/app/notification-bell.tsx src/lib/queries/supply-indicators.ts \
  src/lib/queries/obras.ts src/lib/assistant/tools.ts src/lib/queries/mcp/plataforma.ts src/lib/mcp/tools/suprimentos.ts \
  src/messages/pt.json src/messages/en.json scripts/check-obras.ts scripts/check-isolation.ts
git commit -F <scratchpad>/commit-5a.txt
```

Mensagem: `[Obras] - Aprova compra por valor, com gestor e diretoria`. O corpo é estruturado (o quê, por quê, como
foi testado) e termina com a linha de co-autoria.

---

### Task 5: Ponta a ponta, mutações, documentação e PR

**Arquivos:**
- Criar (scratchpad, fora do repositório): `obras-5a-e2e.ts`, `mut-5a.js`, `mut-5a.sh`, `pr-5a-body.md`
- Alterar:
  - `docs/guia/03-multi-tenancy.md` (depois do parágrafo do `RdoProgress`, linha 249);
  - `docs/guia/04-modulos-e-permissoes.md` (parágrafo de Suprimentos perto da linha 209 e um parágrafo novo
    depois do RDO, por volta da linha 326);
  - `docs/guia/06-antes-de-commitar.md` (parágrafo do `check:obras`, linha 347);
  - `README.md` (§7: o item Suprimentos; §8: o bloco da migration);
  - `src/config/modules.ts` (o `tagline` de Suprimentos);
  - `CLAUDE.md` (a contagem de chaves).

- [ ] **Passo 1: o ponta a ponta**

`obras-5a-e2e.ts`, na mesma estrutura do `obras-4c-e2e.ts`:
- modos `criar` / `testar` / `limpar`;
- actions chamadas pelo id do manifest (`actionId`), com cookie de `sealSession`;
- `html()` para ler páginas e `caso(n, nome, fn)`;
- no fim, "casos que caíram:" e "de N casos".

Dados no Postgres local:
- **Empresa A** com os módulos `supplies`, `finance` e `obras`.
- **Pessoas da A:** dono (OWNER), admin (ADMIN), gestor, diretor e comprador (MEMBER com o modelo "Compras" =
  `["supplies"]`), e semTela (MEMBER com o modelo "Obra" = `["obras"]`).
- **Empresa B:** um dono e uma política própria.
- Um item de estoque com `controlsStock` e um almoxarifado na A.

| # | Caso | Esperado |
|---|---|---|
| 1 | Sem política: o comprador tenta enviar uma compra de R$ 0 (`nothing`); depois cria e envia uma compra de R$ 500. O comprador tenta aprovar. O admin vê o botão e aprova. | Envio `ok`. O comprador recebe `forbidden`, sem `data-move="approve"` no HTML dele. O admin vê o botão e a compra vai para `APPROVED`, numa aprovação só. Aviso `PURCHASE_SUBMITTED` para o dono e o admin, nunca para o comprador. |
| 2 | Política: o comprador tenta gravar; o admin grava com semTela como gestor; o admin grava limite 1000, gestor = [gestor] e diretoria = [diretor]. | Comprador: `forbidden`. Com semTela: `invalid`. A gravação válida dá `ok`, e a tela de configuração da A deixa de ter `data-policy="none"`. |
| 3 | O gestor aprova uma compra de R$ 800 e outra de R$ 1.000,00. | As duas vão para `APPROVED`, com `approvedById` = gestor. O histórico tem 2 linhas, e a aprovação vem com o snapshot `as: "manager"`. Aviso `PURCHASE_APPROVED` para quem enviou. |
| 4 | Compra de R$ 1.500: o gestor aprova, tenta de novo e o diretor aprova. | `PENDING_DIRECTOR` → aviso `PURCHASE_TO_DIRECTOR` para o diretor e o dono, nunca para o gestor. A segunda aprovação do gestor dá `forbidden`. O diretor leva a `APPROVED`. |
| 5 | Compra de R$ 5.000: o diretor aprova ainda em `PENDING_MANAGER`. | Vai direto para `APPROVED`. |
| 6 | Aprovar com a versão velha (versão − 1). | `conflict`. A compra não muda. |
| 7 | Gestor e diretor aprovam ao mesmo tempo, com a mesma versão (5 rodadas, compra nova a cada uma). | Em toda rodada, exatamente um `ok` e um `conflict`. Uma só linha de aprovação em `status_transitions`. |
| 8 | O comprador tenta devolver com motivo; o gestor devolve sem motivo; depois, com o motivo "preço alto". | Comprador: `forbidden`. Sem motivo: `invalid`. Com motivo: a compra volta a `DRAFT`, com o motivo no histórico. Aviso `PURCHASE_RETURNED` para quem enviou, com o motivo em `data.name`. |
| 9 | Editar e enviar ao mesmo tempo, com a mesma versão (5 rodadas). Depois, editar com a versão velha, após o envio. | Por rodada, exatamente um `ok`. Nunca uma compra `PENDING_*` com as linhas da edição. A edição com versão velha dá `state` ou `conflict`. |
| 10 | Dois recebimentos ao mesmo tempo, da mesma linha inteira e com a mesma versão (5 rodadas). | Um `ok` e um `conflict` por rodada. Uma `StockMovement` IN por rodada, e `receivedQty` = quantidade pedida, nunca o dobro. |
| 11 | Dois "lançar no Financeiro" ao mesmo tempo (5 rodadas). | Um `ok` e um `conflict` por rodada. Um `FinanceEntry` por compra. |
| 12 | semTela fica na lista de gestores (gravado direto no banco, porque a tela recusa). O comprador envia, e semTela tenta aprovar. | O aviso de envio não vai para semTela (vai para o gestor). semTela recebe `unauthorized` (não tem a tela). |
| 13 | Apagar uma compra pendente; cancelar uma pendente. | Apagar: `ok: false`, e a compra continua. Cancelar: vai para `CANCELED`, com a linha no histórico. |
| 14 | Leitores: com uma compra em `PENDING_DIRECTOR` ligada à obra, chamar direto `getSupplyIndicators`, `obraLinkNumbers` e `organizationSummary` (import do `src/lib`, com o shim do `server-only`). | As compras pendentes entram em "compras em aberto", no "fora do Financeiro" do Geral e na contagem do MCP. |
| 15 | Isolamento: o dono da B tenta aprovar uma compra da A; a tela de configuração da B. | `unknown` (a compra não existe para a B). A tela da B mostra a política da B, nunca a da A. |
| 16 | Receber e lançar de uma compra pendente. | `state` nos dois. |

O `limpar` apaga, nesta ordem:
- as linhas da empresa de teste em `notifications`, `status_transitions`, `stock_movements` e `finance_entries`;
- as compras e as políticas;
- itens, almoxarifado, modelos e membros;
- as empresas e os usuários.

Rodar (servidor local já de pé com `npm run dev`):
`npx --no-install tsx --tsconfig scripts/tsconfig.server.json --env-file=.env <scratchpad>/obras-5a-e2e.ts criar
<scratchpad>/obras-5a-ids.json`, depois `… testar …` e `… limpar …`.
Esperado: "16 de 16 casos", nenhum caído.

- [ ] **Passo 2: as mutações**

`mut-5a.js` (list / apply n / restore) e `mut-5a.sh` (como o `mut-4c.sh`, com rodada inválida quando o e2e não
termina):

| # | Arquivo | Mutação | Deve cair |
|---|---|---|---|
| 1 | `approval.ts` | `<=` vira `<` no limite | `check:obras` |
| 2 | `approval.ts` | o OWNER deixa de ser diretoria | `check:obras`, e2e 4 (aviso) |
| 3 | `approval.ts` | sem política, MEMBER aprova | `check:obras`, e2e 1 |
| 4 | `approval.ts` | o gestor aprova também em `PENDING_DIRECTOR` | `check:obras`, e2e 4 |
| 5 | `approval.ts` | `approversToNotify` sem a diretoria quando não há gestor válido | `check:obras` |
| 6 | `purchases.ts` | `return` sem `approvalDecision` (qualquer um devolve) | e2e 8 (o comprador devolve: o caso inclui a tentativa dele, que tem de dar `forbidden`) |
| 7 | `purchases.ts` | o aviso sem tirar quem agiu | e2e 1 |
| 8 | `purchases.ts` | `receive` sem o `updateMany` condicional (grava direto) | e2e 10 |
| 9 | `purchases.ts` | `post` sem a condição de `financeEntryId: null` e versão no `updateMany` | e2e 11 |
| 10 | `purchases.ts` | `update` sem `status`/`version` no `updateMany` do cabeçalho | e2e 9 |
| 11 | `purchases.ts` | `delete` sem o filtro de status | e2e 13 |
| 12 | `purchases.ts` | `PURCHASE_CANCELABLE_STATUSES` sem os pendentes | `check:obras`, e2e 13 |
| 13 | `purchase-approvals.ts` (query) | `supplyMembers` ignora o modelo de acesso (só o papel) | e2e 12 |
| 14 | `purchase-approvals.ts` (action) | sem a conferência dos ids elegíveis | e2e 2 |
| 15 | `purchase-approvals.ts` (action) | sem o `hasRole(…, "ADMIN")` | e2e 2 |
| 16 | `[id]/page.tsx` | `approval` sempre preenchido | e2e 1 (o HTML do comprador) |
| 17 | `purchase-status.ts` | `PURCHASE_OPEN_STATUSES` sem os pendentes | `check:obras`, e2e 14 |
| 18 | `purchases.ts` | o pré-cheque `po.version !== version` removido do `move` | — (o `transition()` segura: esperado NÃO CAIR, prova da segunda rede) |
| 19 | `transition.ts` | o `version` fora do `where` (o pré-cheque do `move` continua) | — (esperado NÃO CAIR, pelo mesmo motivo; as duas juntas caem no e2e 6) |

Esperado: 1–17 caem onde devem; 18 e 19 não caem (são as duas camadas, e cada uma basta).

**Resultado (04/12, depois da execução).** O e2e fechou 16 de 16. As 19 mutações e uma 20ª extra (a 18 e a 19
juntas, alvo no caso 6) caem todas onde devem, com quatro correções feitas no caminho:
- **M10** não caiu na primeira rodada. A edição solitária contra o envio quase nunca cai na janela entre a
  pré-leitura e o `updateMany`. O caso 9 passou a disparar **duas edições e um envio** juntos, com a mesma versão,
  e confere que as linhas vêm de uma edição só. Com isso, a M10 cai no caso 9.
- **M12** caiu só no e2e. O `check:obras` não conferia os canceláveis; o caso dos status passou a conferir que os
  dois pendentes são canceláveis e que recebida e cancelada não são.
- **M19 cai** no caso 9, e o "cada uma basta" estava errado para ela. A pré-leitura do `move` não segura uma edição
  que grava entre ela e o `transition()`: o envio passaria com linhas que quem enviou não viu. A versão no `where` do
  `transition()` é a camada que vale; a pré-leitura é atalho.
- **M18 cai** só pelo código de erro. A segurança fica (o `transition()` deixa passar uma aprovação só), mas quem
  aprova depois de outra pessoa recebe `state` no lugar de `conflict`. O caso 6 passou a conferir o `conflict`
  nesse caminho, então a M18 cai nele sempre, e não por sorte no caso 7.

- [ ] **Passo 3: documentação**

**Guia 03**, depois do item do `RdoProgress`:

> - A política de aprovação de compras (`PurchaseApprovalPolicy`) tem **uma linha por empresa** (`organizationId
>   @unique`). A gravação é `findFirst` + `create`/`updateMany`, nunca `upsert`; duas primeiras gravações ao mesmo
>   tempo esbarram no `@unique`, e a segunda recebe `conflict` (`src/app/actions/purchase-approvals.ts`). Os
>   aprovadores são `String[]` de userIds, conferidos contra os membros com a tela `supplies` na gravação e na leitura
>   (`supplyMembers`, em `src/lib/queries/purchase-approvals.ts`, com `prisma` cru porque `Membership` não está em
>   `TENANT_MODELS`).
> - As mudanças da compra rodam numa transação que começa por um `updateMany` condicional (`{ id, organizationId,
>   status, version }`, com `version + 1`): editar, receber e lançar no Financeiro. Os status passam pelo
>   `transition()` (`entity: "PurchaseOrder"`). Dentro da transação, o `organizationId` vai à mão em todo `where`.

**Guia 04**, no parágrafo de Suprimentos (linha 209), acrescentar ao fim:

> Desde a etapa 3 de Obras (PR 5a), a compra passa por aprovação: a regra fica em
> [src/lib/supplies/approval.ts](../../src/lib/supplies/approval.ts) (função pura) e a configuração em
> `/app/supplies/approvals` (todos com a tela `supplies` veem; só OWNER/ADMIN editam, `forbidden` para os demais).

Parágrafo novo depois do RDO:

> **Aprovação de compra** ([src/app/actions/purchases.ts](../../src/app/actions/purchases.ts)). O rascunho é enviado
> (`PENDING_MANAGER`) por quem tem a tela `supplies`.
>
> - **Sem configuração**, OWNER e ADMIN aprovam qualquer valor, numa aprovação só.
> - **Com configuração**, o gestor aprova até o limite (inclusive). Acima dele, a compra vai para `PENDING_DIRECTOR`,
>   e a diretoria (os escolhidos e o dono, sempre) aprova de qualquer um dos dois pendentes.
> - **Devolver** (com motivo) volta ao rascunho e é de quem pode aprovar aquele passo.
> - **Quem aprova** é decidido por `approvalDecision`, só entre os membros com a tela `supplies`: quem saiu ou perdeu
>   a tela é ignorado. A página usa essa função para mostrar o botão, e a action decide de novo.
> - **Versão:** toda mudança leva a versão vista e passa pelo `transition()`. Editar, receber e lançar no Financeiro
>   também levam a versão, numa transação condicional. Com outra versão, a resposta é `conflict`.
> - **Avisos:** enviada → gestores (sem gestor válido, a diretoria); para a diretoria → diretoria; aprovada ou
>   devolvida → quem enviou. Nunca para quem agiu.
> - **Limite mudado depois do envio:** vale o limite do momento de cada aprovação. Uma compra que já foi para
>   `PENDING_DIRECTOR` continua com a diretoria mesmo que o limite suba depois (o gestor não age nesse status).
> - **Envio:** só com linhas e total maior que zero (`nothing`).
> - **Compras em aberto:** quem conta usa `PURCHASE_OPEN_STATUSES`
>   ([src/lib/supplies/purchase-status.ts](../../src/lib/supplies/purchase-status.ts)). Os pendentes entram ali.

**Guia 06**, no parágrafo do `check:obras`, antes do "Rode sempre que mexer…":

> Da aprovação de compra
> ([src/lib/supplies/approval.ts](../../src/lib/supplies/approval.ts)): sem configuração (OWNER/ADMIN, de uma vez);
> o gestor até o limite, no limite exato e acima dele, comparando em centavos; a diretoria pelos dois pendentes; o
> dono sempre; quem saiu ou perdeu a tela; o status de origem errado; quem recebe o aviso; a validação da política; e
> que a lista de status bate com o enum do banco.

Na lista de "Rode sempre que mexer em…", acrescentar `src/lib/supplies/approval.ts`,
`src/lib/supplies/purchase-status.ts` e `src/lib/validations/purchase-approval.ts`.

**README §7**, no item de Suprimentos (ou num item novo "**Aprovação de compra**", logo depois do item de Obras):

> Plano `docs/superpowers/plans/2026-12-04-obras-pr5a-aprovacao-compras.md`.
> - A compra passa por aprovação: rascunho → `PENDING_MANAGER` → (acima do limite) `PENDING_DIRECTOR` → `APPROVED`.
> - Configuração por empresa em `/app/supplies/approvals` (`purchase_approval_policies`).
> - Sem configuração, OWNER/ADMIN aprovam de uma vez.
> - Toda mudança leva a versão (`purchase_orders.version`), com histórico em `status_transitions` e avisos no sino.

**README §8**, bloco novo no padrão dos anteriores:

> **Antes do merge da branch `feature/obras-etapa-3` (módulo Obras, PR 5a: aprovação de compra):**
> - Aplicar `prisma/migrations/<carimbo>_obras_purchase_approval/migration.sql` num editor vazio: `BEGIN;`, o arquivo
>   inteiro e `COMMIT;` (guia 07). Ela tem `ALTER TYPE … ADD VALUE`, que roda dentro da transação no Postgres 12 em
>   diante, porque nada na mesma transação usa os valores novos.
> - Ela **acrescenta** `PENDING_MANAGER` e `PENDING_DIRECTOR` ao enum `PurchaseOrderStatus` e a coluna `version` em
>   `purchase_orders` (padrão 0). Também **cria** a tabela `purchase_approval_policies` e o índice único
>   `purchase_approval_policies_organizationId_key`. Não apaga nada. Conferir num editor separado:
>   `SELECT enum_range(NULL::"PurchaseOrderStatus");` (8 valores, os dois novos no fim),
>   `SELECT count(*) FROM purchase_approval_policies;` (0) e
>   `SELECT count(*) FROM purchase_orders WHERE version <> 0;` (0). Depois, o label `migration-aplicada` no PR.
> - **Não** use `migrate deploy`. O `migrate resolve` é opcional (só registro).
> - **Sem ela, Suprimentos inteiro quebra:** lista, detalhe e actions de compra leem a coluna `version`. A
>   migration vai **antes** do merge. Com ela aplicada e o código antigo ainda no ar, nada muda: a coluna tem padrão
>   e os valores novos não são usados.

**modules.ts**, o `tagline` de Suprimentos:

```ts
    tagline: "Estoque, compras com aprovação por valor, patrimônio, manutenção e equipamentos de clientes.",
```

Conferir se esse texto aparece em mais algum lugar (README §2, tabela linha 29). Se aparecer, igualar.

**CLAUDE.md:** "(4162 hoje)" vira o número que o script de paridade der.

- [ ] **Passo 4: commit dos docs**

Rodar `bash <scratchpad>/cinco.sh`; só com tudo verde:

```bash
git add docs/guia/03-multi-tenancy.md docs/guia/04-modulos-e-permissoes.md docs/guia/06-antes-de-commitar.md \
  README.md src/config/modules.ts CLAUDE.md
git commit -F <scratchpad>/commit-5a-docs.txt
```

Mensagem: `[Obras] - Documenta a aprovação de compra`.

- [ ] **Passo 5: PR em rascunho e auditor**

- `git push -u origin feature/obras-etapa-3`.
- `gh pr create --draft --base main --title "[Obras] - Etapa 3, PR 5a: aprovação de compra por valor" --body-file
  <scratchpad>/pr-5a-body.md`. O corpo leva:
  - o resumo;
  - a migration com o passo a passo do §8;
  - os 16 casos e as 19 mutações com o resultado;
  - as cinco checagens.
  - Sem ids de empresa nem telefone.
- Mandar ao auditor `metodo-ai-new-1c` o número do PR e o resumo da validação.
- Depois do "APROVADO", do print do Eduardo com a migration aplicada e do label `migration-aplicada`: validate verde
  → `gh pr ready`. O merge é do Eduardo.

---

## Parecer do auditor sobre a789ace (04/12/2026)

Plano e spec ajustada **aprovados**; as 13 decisões abaixo, aceitas. Nits:
- (a) barrar o envio com total 0: feito no `move` e no caso 1 do e2e;
- (b) uma frase no guia 04 sobre o limite que sobe depois do envio: feita;
- (c) apagar o histórico junto com a compra: não feito, igual ao RDO (o histórico de uma compra cancelada fica).

## Decisões fora da spec, para o auditor

1. **Toda mudança da compra leva a versão vista, inclusive "pedir ao fornecedor" e "cancelar".** A spec diz isso de
   enviar, aprovar e devolver, e "cada mudança condicionada a ela" no geral. Ficou igual para todas, e quem tem a
   página velha recebe `conflict`.
2. **Envio sem gestor válido na lista:** o aviso vai para a diretoria (e o dono). Sem isso, a compra ficaria parada
   sem ninguém saber. A diretoria já pode aprovar em `PENDING_MANAGER`.
3. **Receber também grava a linha no histórico** quando muda o status (→ `PARTIAL`/`RECEIVED`). Lançar no Financeiro
   não muda status, então só soma 1 na versão, sem linha.
4. **Apagar fica atômico** (`deleteMany` com o status no `where`), fechando a corrida com o envio. Antes, a action
   conferia e apagava em duas idas.
5. **Gravar a política com alguém sem a tela `supplies` dá `invalid`** em vez de tirar a pessoa em silêncio. Quem
   grava sabe o que foi recusado. Na leitura, quem perdeu a tela depois é só ignorado (§3).
6. **A política não tem versão:** a última gravação vale. Só a primeira gravação simultânea vira `conflict` (o P2002
   da §5). É uma configuração de admin, raramente editada ao mesmo tempo.
7. **Snapshot da aprovação `{ as, total, limit }`.** O histórico mostra "(gestor)" ou "(diretoria)", e fica
   registrado com qual limite cada passo foi decidido.
8. **A lista de status saiu de `src/components/supplies/` para `src/lib/supplies/purchase-status.ts`.** Quem lê agora
   são também a IA e o MCP (código de servidor); o arquivo de componentes fica só com as cores. O `check:obras`
   compara a lista com o enum do banco, para um status novo nunca ficar de fora.
9. **Sem botão "remover configuração".** A spec não pede. Para voltar ao "OWNER/ADMIN aprovam tudo", basta pôr os
   admins na diretoria.
10. **O botão diz para onde a compra vai:** "Aprovar e enviar à diretoria" quando passa do limite.
11. **As corridas do ponta a ponta rodam em 5 rodadas.** A regra tem de valer em todas; uma rodada só poderia acertar
    a ordem por sorte.
12. **O dono não aparece na lista de gestores** (ele já aprova tudo como diretoria). Na lista da diretoria, aparece
    marcado e travado.
13. **O caso da spec "editar uma compra enquanto ela é aprovada" virou "editar enquanto ela é enviada"** (caso 9).
    Editar só existe em `DRAFT` e aprovar só nos pendentes, então a corrida real é edição × envio. A edição que chega
    depois do envio cai no `state`/`conflict`, e o resultado é o mesmo: nunca linhas trocadas numa compra já enviada.
