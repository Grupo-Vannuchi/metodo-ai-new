# Módulo Obras — PR 2a (RDO sem fotos) — plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** o diário de obra (RDO): um por dia por obra, editado no celular com salvamento automático e versão,
enviado, aprovado, devolvido e reaberto, com histórico, snapshot da versão aprovada e avisos.

**Architecture:** spec em [docs/superpowers/specs/2026-12-01-obras-etapa-1-design.md](../specs/2026-12-01-obras-etapa-1-design.md)
(§5 e §11, item 2). **O PR 2 da spec vira 2a + 2b**, para a revisão caber:
- 2a (este plano): `Rdo`, `RdoLabor`, `RdoEquipment`, `StatusTransition` + `transition()`, `getOrCreateRdo`,
  salvamento com versão, cópia local e conflito, "copiar do dia anterior", estados com snapshot, excluir só o nunca
  enviado, avisos, aba RDO e números no painel Geral, filtro "Aguardando aprovação" e Obras no `AREA_GUARDS`;
- 2b (plano próprio, depois): fotos (bytes conferidos, 20 ativas, `obraPhotosPerMonth`, remoção com `deletedAt`,
  ids no snapshot) e o PDF do RDO.

**Tech Stack:** Next.js 16 (Server Actions), Prisma 6 + PrismaPg, zod 4, next-intl, lucide-react, tsx.

## Global Constraints

- Tudo da spec que já vale: `tenantDb`, `findFirst` + `updateMany`/`deleteMany`, sem `upsert`; `Membership` pelo
  `prisma` cru com `organizationId`; nada de `process.env` fora de `env.ts`; i18n pt/en com as mesmas chaves; nome
  "Obras" e nunca o do ERP de referência.
- **Páginas:** a guarda vem logo depois do `requireOrgContext` e antes de qualquer leitura. Obras passa a usar
  `guardArea(ctx, "obras", locale)` (nota 3 do auditor no #327); o `check:page-guards` confere.
- **Actions:** `canUseScreen(ctx, "obras")` primeiro (`unauthorized`); aprovar, devolver e reabrir pedem
  `hasRole(ctx.role, "ADMIN")` (`forbidden`).
- **Fuso:** "hoje" e a `date` do RDO em America/Sao_Paulo; `date` gravada como meia-noite UTC do dia
  (`dayToDate`); data futura recusada; a data só muda enquanto `submittedAt == null`.
- **Versão:** todo salvamento é `updateMany({ where: { id, status: "DRAFT", version } })` com `version + 1`; toda
  mudança de status passa por `transition()`, que também soma 1 na `version`.
- **LGPD/trabalhista:** mão de obra é função × quantidade (+ empresa); nunca nome, CPF ou conta; não é ponto.
- Migration só no Postgres local; em produção, o Eduardo aplica pelo **SQL Editor com BEGIN/COMMIT** (guia 07), antes
  do merge.
- Commits `[Obras] - …` com corpo e `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`; PR em rascunho.

## Mapa de arquivos

| Arquivo | Papel |
|---|---|
| `prisma/schema.prisma` + migration `<data>_obras_rdo` | `Rdo`, `RdoLabor`, `RdoEquipment`, `StatusTransition`, enums; `Obra.rdos` |
| `src/lib/tenant-db.ts` | +4 em `TENANT_MODELS` (92) |
| `scripts/check-isolation.ts` | caso 20 |
| `src/lib/obras/rdo-status.ts` (novo) | movimentos permitidos (puro) |
| `src/lib/obras/dates.ts` | `isFutureDay` |
| `src/lib/validations/rdo.ts` (novo) | `rdoSchema`, `RdoFormValues`, `EMPTY_RDO` |
| `src/lib/status/transition.ts` (novo) | `transition()` genérico |
| `src/app/actions/rdo.ts` (novo) | `getOrCreateRdo`, `saveRdo`, `previousDayLines`, `submitRdo`, `approveRdo`, `returnRdo`, `reopenRdo`, `deleteRdo` |
| `src/lib/queries/rdos.ts` (novo) | lista, ficha do RDO, números do painel, opções |
| `src/lib/validations/obra.ts`, `src/lib/queries/obras.ts` | filtro `AWAITING` |
| `src/lib/page-guards.ts` + layout/páginas de Obras | Obras no `AREA_GUARDS` |
| `src/app/[locale]/app/obras/[id]/page.tsx` | aba RDO, números no Geral |
| `src/app/[locale]/app/obras/[id]/rdo/[rdoId]/page.tsx` (novo) | o RDO |
| `src/components/obras/rdo-list.tsx`, `rdo-new.tsx`, `rdo-editor.tsx` (novos) | lista, "RDO de hoje", editor |
| `src/components/app/notification-bell.tsx` | ícones dos 3 avisos novos |
| `src/messages/*.json` | `obras.rdo.*`, `notifications.kind.RDO_*` |
| `scripts/check-obras.ts` | movimentos, data futura às 22h, validação |
| guias 03/04/06, README §7/§8, `CLAUDE.md` | documentação |

---

### Task 1: Puras — movimentos, data futura, validação (`check:obras`)

**Files:** Create `src/lib/obras/rdo-status.ts`, `src/lib/validations/rdo.ts`; Modify `src/lib/obras/dates.ts`,
`scripts/check-obras.ts`.

**Interfaces — Produces:** `RDO_STATUSES`, `RdoStatusKey`, `RdoMove`, `RDO_MOVES`, `movesFrom(status, isAdmin)`,
`isEditable(status)`; `isFutureDay(day, now?)`; `RDO_WEATHER`, `rdoSchema`, `RdoInput`, `RdoParsed`,
`RdoFormValues`, `EMPTY_RDO`, `toRdoInput(values)`.

- [ ] **Step 1: Testes (falham)** — em `scripts/check-obras.ts`, imports
`import { RDO_MOVES, movesFrom, isEditable } from "../src/lib/obras/rdo-status";`,
`import { rdoSchema, EMPTY_RDO, toRdoInput } from "../src/lib/validations/rdo";` e `isFutureDay` no import de
`dates`; antes do `console.log` final:

```ts
check("RDO moves: who does what, and only a draft is edited", () => {
  assert.deepEqual(movesFrom("DRAFT", false), ["submit"]);
  assert.deepEqual(movesFrom("SUBMITTED", false), []);
  assert.deepEqual(movesFrom("SUBMITTED", true), ["approve", "return"]);
  assert.deepEqual(movesFrom("APPROVED", true), ["reopen"]);
  assert.equal(RDO_MOVES.return.note && RDO_MOVES.reopen.note && !RDO_MOVES.submit.note, true);
  assert.equal(isEditable("DRAFT") && !isEditable("SUBMITTED") && !isEditable("APPROVED"), true);
});

check("a future day is refused, in Brasília (22:00 on 01/12 is still 01/12)", () => {
  const at22 = new Date("2026-12-02T01:00:00Z");
  assert.equal(isFutureDay("2026-12-01", at22), false);
  assert.equal(isFutureDay("2026-12-02", at22), true);
  assert.equal(isFutureDay("2026-11-30", at22), false);
});

check("RDO validation: function × quantity, never a CPF; limits", () => {
  const ok = (v: object) => rdoSchema.safeParse({ ...toRdoInput(EMPTY_RDO), ...v }).success;
  assert.equal(ok({}), true);
  assert.equal(ok({ labor: [{ role: "Pedreiro", quantity: 4 }] }), true);
  assert.equal(ok({ labor: [{ role: "Pedreiro", quantity: 0 }] }), false);
  assert.equal(ok({ labor: [{ role: "João 123.456.789-09", quantity: 1 }] }), false);
  assert.equal(ok({ labor: [{ role: "Servente 12345678909", quantity: 1 }] }), false);
  assert.equal(ok({ labor: Array.from({ length: 51 }, () => ({ role: "Servente", quantity: 1 })) }), false);
  assert.equal(ok({ equipment: [{ name: "Betoneira", quantity: 1, hours: 6.5 }] }), true);
  assert.equal(ok({ equipment: [{ name: "Betoneira", quantity: 1, hours: 25 }] }), false);
  assert.equal(ok({ weatherMorning: "RAIN", workableMorning: false }), true);
  assert.equal(ok({ weatherMorning: "SNOW" }), false);
  assert.equal(ok({ workStart: "07:00", productiveHours: 8 }), true);
  assert.equal(ok({ date: "2026-02-30" }), false);
});
```

Run `npm run check:obras` → FAIL (módulos não existem).

- [ ] **Step 2: Implementar**

`src/lib/obras/dates.ts`, no fim:

```ts
/** True when day "AAAA-MM-DD" is after today in Brasília (an RDO never has a future date). */
export function isFutureDay(day: string, now: Date = new Date()): boolean {
  return day > brasiliaDay(now);
}
```

`src/lib/obras/rdo-status.ts`:

```ts
/**
 * RDO states and the moves between them (spec §5). Pure: check:obras imports it. The actions enforce it through
 * transition() (src/lib/status/transition.ts), which also refuses a move someone else already made.
 */
export const RDO_STATUSES = ["DRAFT", "SUBMITTED", "APPROVED"] as const;
export type RdoStatusKey = (typeof RDO_STATUSES)[number];
export type RdoMove = "submit" | "approve" | "return" | "reopen";

/** from → to; `admin`: OWNER/ADMIN only (otherwise the "obras" screen is enough); `note`: a reason is required. */
export const RDO_MOVES: Record<RdoMove, { from: RdoStatusKey; to: RdoStatusKey; admin: boolean; note: boolean }> = {
  submit: { from: "DRAFT", to: "SUBMITTED", admin: false, note: false },
  approve: { from: "SUBMITTED", to: "APPROVED", admin: true, note: false },
  return: { from: "SUBMITTED", to: "DRAFT", admin: true, note: true },
  reopen: { from: "APPROVED", to: "DRAFT", admin: true, note: true },
};

export function movesFrom(status: RdoStatusKey, isAdmin: boolean): RdoMove[] {
  return (Object.keys(RDO_MOVES) as RdoMove[]).filter(
    (m) => RDO_MOVES[m].from === status && (isAdmin || !RDO_MOVES[m].admin),
  );
}

/** Only a draft is edited (saving, copying the previous day). */
export const isEditable = (status: RdoStatusKey) => status === "DRAFT";
```

`src/lib/validations/rdo.ts`:

```ts
import { z } from "zod";
import { isDay } from "@/lib/obras/dates";

export const RDO_WEATHER = ["CLEAR", "CLOUDY", "RAIN", "STORM"] as const;
export type RdoWeatherKey = (typeof RDO_WEATHER)[number];

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
/** A CPF (with or without punctuation) or 11 digits in a row: the RDO records functions, never people. */
const LOOKS_LIKE_CPF = /\d{3}\.?\d{3}\.?\d{3}-?\d{2}/;
const text = z.string().trim().max(5000).optional();
const weather = z.enum(RDO_WEATHER).nullable().optional();
const workable = z.boolean().nullable().optional();
const time = z.string().trim().refine((s) => s === "" || HHMM.test(s)).optional();
const optId = z.string().trim().max(64).optional();

export const rdoLaborSchema = z.object({
  supplierId: optId,
  companyName: z.string().trim().max(120).optional(),
  role: z.string().trim().min(1).max(80).refine((s) => !LOOKS_LIKE_CPF.test(s)),
  quantity: z.number().int().min(1).max(999),
});

export const rdoEquipmentSchema = z.object({
  assetId: optId,
  name: z.string().trim().min(1).max(120),
  quantity: z.number().int().min(1).max(999),
  hours: z.number().min(0).max(24).nullable().optional(),
});

/** What saveRdo accepts. `date` changes the day only while the RDO was never submitted. */
export const rdoSchema = z.object({
  date: z.string().refine(isDay).optional(),
  weatherMorning: weather,
  weatherAfternoon: weather,
  weatherNight: weather,
  workableMorning: workable,
  workableAfternoon: workable,
  workableNight: workable,
  workStart: time,
  workEnd: time,
  productiveHours: z.number().min(0).max(24).nullable().optional(),
  activitiesDone: text,
  activitiesStopped: text,
  materialsReceived: text,
  materialsUsed: text,
  visits: text,
  comments: text,
  labor: z.array(rdoLaborSchema).max(50),
  equipment: z.array(rdoEquipmentSchema).max(50),
});
export type RdoInput = z.input<typeof rdoSchema>;
export type RdoParsed = z.output<typeof rdoSchema>;

export type RdoLaborRow = { supplierId: string; companyName: string; role: string; quantity: number };
export type RdoEquipmentRow = { assetId: string; name: string; quantity: number; hours: number | null };

/** The editor's state: what the client keeps, saves and copies to localStorage. */
export type RdoFormValues = {
  date: string;
  weatherMorning: RdoWeatherKey | null;
  weatherAfternoon: RdoWeatherKey | null;
  weatherNight: RdoWeatherKey | null;
  workableMorning: boolean | null;
  workableAfternoon: boolean | null;
  workableNight: boolean | null;
  workStart: string;
  workEnd: string;
  productiveHours: number | null;
  activitiesDone: string;
  activitiesStopped: string;
  materialsReceived: string;
  materialsUsed: string;
  visits: string;
  comments: string;
  labor: RdoLaborRow[];
  equipment: RdoEquipmentRow[];
};

export const EMPTY_RDO: RdoFormValues = {
  date: "",
  weatherMorning: null,
  weatherAfternoon: null,
  weatherNight: null,
  workableMorning: null,
  workableAfternoon: null,
  workableNight: null,
  workStart: "",
  workEnd: "",
  productiveHours: null,
  activitiesDone: "",
  activitiesStopped: "",
  materialsReceived: "",
  materialsUsed: "",
  visits: "",
  comments: "",
  labor: [],
  equipment: [],
};

/** Form values → the action's input (empty date = keep the day). */
export function toRdoInput(v: RdoFormValues): RdoInput {
  const { date, ...rest } = v;
  return { ...rest, ...(date ? { date } : {}) };
}
```

- [ ] **Step 3:** `npm run check:obras` → 13 `✓`. Commit `[Obras] - Adiciona os estados e a validação do RDO`.

---

### Task 2: Tabelas, migration, isolamento

**Files:** Modify `prisma/schema.prisma`, `src/lib/tenant-db.ts`, `scripts/check-isolation.ts`,
`docs/guia/03-multi-tenancy.md`; Create `prisma/migrations/<data>_obras_rdo/migration.sql`.

- [ ] **Step 1: caso 20 no `check:isolation` (falha)**, antes do `console.log` final:

```ts
    // 20) RDOs, their lines and the status history are tenant-scoped too.
    const rdoA = await prisma.rdo.create({
      data: { organizationId: orgA.id, obraId: obraA.id, number: 1, date: new Date("2026-12-01T00:00:00Z") },
    });
    await prisma.rdoLabor.create({ data: { organizationId: orgA.id, rdoId: rdoA.id, role: "Pedreiro", quantity: 3 } });
    await prisma.rdoEquipment.create({ data: { organizationId: orgA.id, rdoId: rdoA.id, name: "Betoneira", quantity: 1 } });
    await prisma.statusTransition.create({
      data: { organizationId: orgA.id, entity: "Rdo", entityId: rdoA.id, from: "DRAFT", to: "SUBMITTED" },
    });
    for (const [label, count] of [
      ["RDO", await prisma.rdo.count({ where: { organizationId: orgB.id } })],
      ["RDO labor", await prisma.rdoLabor.count({ where: { organizationId: orgB.id } })],
      ["RDO equipment", await prisma.rdoEquipment.count({ where: { organizationId: orgB.id } })],
      ["status transition", await prisma.statusTransition.count({ where: { organizationId: orgB.id } })],
    ] as const) {
      assert(count === 0, `${label} list scoped to org B excludes org A's rows`);
    }
    const wrongRdo = await prisma.rdo.updateMany({
      where: { id: rdoA.id, organizationId: orgB.id },
      data: { status: "APPROVED" },
    });
    assert(wrongRdo.count === 0, "approving org A's RDO with org B filter affects 0 rows");
```

Limpeza, antes das linhas de `obraFile`/`obra`: `statusTransition`, `rdo` (as linhas saem em cascata) com
`organizationId: { in: created.orgs }`.

- [ ] **Step 2: schema** — no fim de `prisma/schema.prisma` (CRLF), os enums e models da spec §2 (`RdoStatus`,
`RdoWeather`, `Rdo`, `RdoLabor`, `RdoEquipment`, `StatusTransition`), com estas relações:

```prisma
  // Rdo
  obra      Obra           @relation(fields: [obraId], references: [id], onDelete: Restrict)
  labor     RdoLabor[]
  equipment RdoEquipment[]
  // RdoLabor e RdoEquipment
  rdo Rdo @relation(fields: [rdoId], references: [id], onDelete: Cascade)
```

e `rdos Rdo[]` em `Obra`. `StatusTransition` sem relação (genérico).

`TENANT_MODELS`, depois de `"ObraFile",`: `"Rdo", "RdoLabor", "RdoEquipment", "StatusTransition"`.

- [ ] **Step 3: migration local** — host do `.env` = `localhost:5433` (conferir), depois
`npx --no-install prisma migrate dev --create-only --name obras_rdo`. O SQL deve ter só `CREATE TYPE` ×2,
`CREATE TABLE` ×4, os índices e as FKs `rdos_obraId_fkey` (RESTRICT), `rdo_labor_rdoId_fkey` e
`rdo_equipment_rdoId_fkey` (CASCADE). Se pedir reset ou tiver `DROP`/`ALTER` de tabela existente: PARAR.
`npm run db:migrate`; restaurar o `migration_lock.toml` se só a quebra de linha mudar.

- [ ] **Step 4:** `npm run typecheck && npm run check:isolation` → caso 20 com 5 `✓`. Guia 03: "88 hoje" → "92 hoje".
Commit `[Obras] - Cria as tabelas do RDO e do histórico de status`.

---

### Task 3: `transition()`, actions e consultas

**Files:** Create `src/lib/status/transition.ts`, `src/app/actions/rdo.ts`, `src/lib/queries/rdos.ts`.

**Interfaces — Produces:**
- `transition(tx, { organizationId, entity: "Rdo", id, from, to, userId, note?, snapshot?, version?, data? }): Promise<boolean>`
- `RdoResult = { ok: true; id: string; version: number } | { ok: false; error: "unauthorized" | "forbidden" | "invalid" | "not_found" | "closed" | "locked" | "conflict" | "duplicate" | "unknown" }`
- `getOrCreateRdo(obraId, day?)`, `saveRdo(id, version, input)`, `submitRdo(id, version)`, `approveRdo(id)`,
  `returnRdo(id, note)`, `reopenRdo(id, note)`, `deleteRdo(id)`: `Promise<RdoResult>` (o `deleteRdo` devolve
  `{ ok: true; obraId }` no sucesso); `previousDayLines(id): Promise<{ ok: true; day: string | null; labor; equipment } | { ok: false; error }>`
- `listRdos(org, obraId)`, `getRdoView(org, obraId, rdoId)`, `obraRdoStats(org, obraId)`, `rdoOptions(org, canSupplies)`

- [ ] **Step 1: `src/lib/status/transition.ts`**

```ts
import "server-only";
import type { Prisma, RdoStatus } from "@prisma/client";

export type TransitionEntity = "Rdo";

/**
 * The ONE way to change an entity's status with history (spec §5). In the caller's transaction (a tenantDb
 * transaction, so the company filter applies): a conditional updateMany — status = from, and the version when given
 * — that also adds 1 to `version`, then the StatusTransition row. count 0 = someone moved it first → false
 * (`conflict`): never a double approval, and an editor holding the old version gets `conflict` on the next save.
 */
export async function transition(
  tx: Prisma.TransactionClient,
  t: {
    organizationId: string;
    entity: TransitionEntity;
    id: string;
    from: RdoStatus;
    to: RdoStatus;
    userId: string;
    note?: string | null;
    snapshot?: Prisma.InputJsonValue;
    version?: number;
    data?: Prisma.RdoUpdateManyMutationInput;
  },
): Promise<boolean> {
  const res = await tx.rdo.updateMany({
    where: { id: t.id, organizationId: t.organizationId, status: t.from, ...(t.version != null ? { version: t.version } : {}) },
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

(O `organizationId` vai explícito mesmo dentro da transação do `tenantDb`: se o `tx` do cliente estendido não casar
com `Prisma.TransactionClient` no typecheck, tipar o parâmetro estruturalmente com `rdo.updateMany` e
`statusTransition.create`, sem `any`.)

- [ ] **Step 2: `src/app/actions/rdo.ts`** — escrever com estas regras (código completo no commit):

```ts
"use server";
// imports: revalidatePath; Prisma (type); getOrgContext, hasRole; canUseScreen; tenantDb; prisma;
// rdoSchema/RdoInput; RDO_MOVES/RdoMove; brasiliaDay, dayToDate, dateToDay, isDay, isFutureDay; transition.

type Err = "unauthorized" | "forbidden" | "invalid" | "not_found" | "closed" | "locked" | "conflict" | "duplicate" | "unknown";
export type RdoResult = { ok: true; id: string; version: number } | { ok: false; error: Err };
const fail = (error: Err) => ({ ok: false as const, error });
const isUnique = (e: unknown) => typeof e === "object" && e !== null && "code" in e && (e as { code?: unknown }).code === "P2002";
const orNull = (s?: string | null) => (s && s.trim() ? s.trim() : null);

async function screenContext() {
  const ctx = await getOrgContext();
  return ctx && canUseScreen(ctx, "obras") ? ctx : null;
}
function revalidateRdo(obraId: string, rdoId?: string) {
  revalidatePath("/app/obras");
  revalidatePath(`/app/obras/${obraId}`);
  if (rdoId) revalidatePath(`/app/obras/${obraId}/rdo/${rdoId}`);
}
```

`getOrCreateRdo(obraId, day = brasiliaDay())`:
1. sem tela → `unauthorized`; `!isDay(day) || isFutureDay(day)` → `invalid`;
2. obra pelo `tenantDb` (`findFirst`), senão `not_found`;
3. RDO de `(obraId, dayToDate(day))` já existe → devolve `{ id, version }` (mesmo em obra fechada: só abrir);
4. obra `DONE`/`ARCHIVED` → `closed`;
5. até 3 tentativas: `number` = maior da obra + 1; `create` com `createdById`; no P2002, `findFirst` pelo par
   `(obraId, date)`: achou → devolve esse (a outra chamada criou o mesmo dia); senão tenta o próximo número.

`saveRdo(id, version, input)`:
1. tela; `rdoSchema.safeParse` → `invalid`;
2. RDO pelo `tenantDb` com `obraId, status, version, submittedAt, date` → `not_found`; `status !== "DRAFT"` →
   `locked`; `version` diferente → `conflict`;
3. `date` diferente da atual: só com `submittedAt == null` e sem `isFutureDay`, senão `invalid`;
4. `supplierId`s e `assetId`s conferidos por `tenantDb` (`supplier.findMany`/`asset.findMany` com `id in`); se algum
   não voltar → `invalid`; o `companyName` da linha com fornecedor e o `name` do equipamento com ativo são copiados
   do cadastro (o texto do cliente é ignorado nesses casos);
5. `tenantDb.$transaction`: `rdo.updateMany({ where: { id, status: "DRAFT", version }, data: { …campos, date?, version: { increment: 1 } } })`;
   `count === 0` → sai sem tocar nas linhas; senão `rdoLabor.deleteMany`/`rdoEquipment.deleteMany` do `rdoId` e
   `createMany` das novas (com `organizationId`);
6. se `count === 0`: relê e responde `not_found` / `locked` / `conflict`; P2002 (data já usada por outro RDO da
   obra) → `duplicate`; sucesso → `{ ok: true, id, version: version + 1 }` e `revalidateRdo`.

`previousDayLines(id)`: tela; RDO atual pelo `tenantDb`; o RDO anterior da mesma obra (`date < atual`,
`orderBy date desc`) com `labor` e `equipment`; devolve `{ day: dateToDay(prev.date) | null, labor, equipment }`
no formato `RdoLaborRow`/`RdoEquipmentRow` (só leitura; o editor junta e salva pelo `saveRdo`).

`move(id, m: RdoMove, opts: { version?: number; note?: string })` (interno) e os 4 exports:
1. tela; `RDO_MOVES[m].admin && !hasRole(ctx.role, "ADMIN")` → `forbidden`;
2. `note` exigida (`return`, `reopen`): de 3 a 1.000 caracteres, senão `invalid`;
3. RDO com `labor`, `equipment` e `obra { code, name }` pelo `tenantDb` → `not_found`; `status !== from` → `conflict`;
4. `data`: `submit` → `submittedAt: new Date()` só se ainda for null; `approve` → `approvedAt`, `approvedById`;
   `reopen` → `approvedAt: null, approvedById: null`;
5. `snapshot` só no `approve`: `{ fields: { date, weather*, workable*, workStart, workEnd, productiveHours, activities…, visits, comments }, labor: [...], equipment: [...], photoIds: [] }` (o 2b preenche as fotos);
6. `tenantDb.$transaction((tx) => transition(tx, { …, version: m === "submit" ? opts.version : undefined }))`;
   `false` → `conflict`;
7. avisos (tabela `notifications`, pelo `tenantDb`), sem avisar quem fez a ação:
   - `submit` → cada OWNER/ADMIN da empresa: `type: "RDO_SUBMITTED"`, `data: { actor: ctx.user.name, title: "<código> · RDO nº <n>" }`;
   - `return` → o autor (`createdById`): `RDO_RETURNED`, `data: { actor, title, name: <motivo> }`;
   - `reopen` → o autor: `RDO_REOPENED`, igual;
   - `link: /app/obras/<obraId>/rdo/<id>`;
8. `revalidateRdo`; `{ ok: true, id, version: rdo.version + 1 }`.

`deleteRdo(id)`: tela; RDO → `not_found`; `submittedAt` → `locked`; nem autor nem ADMIN+ → `forbidden`;
`deleteMany({ where: { id, submittedAt: null } })` (as linhas saem em cascata); `count === 0` → `locked`; `revalidateRdo`.

- [ ] **Step 3: `src/lib/queries/rdos.ts`** (`server-only`, `tenantDb`):
- `listRdos(org, obraId)`: `{ id, number, date, status, laborTotal, createdByName }[]`, `orderBy date desc`, `take 400`;
- `getRdoView(org, obraId, rdoId)`: o RDO com `obraId` igual (senão null), linhas, obra `{ id, code, name, status }`,
  histórico (`statusTransition` `entity: "Rdo"`, `entityId`, `orderBy createdAt asc`, sem o `snapshot`) e nomes de
  autor, aprovador e de cada transição (pelos membros);
- `obraRdoStats(org, obraId)`: total, `SUBMITTED`, data do último, efetivo do último (soma das quantidades) e média
  dos 7 últimos;
- `rdoOptions(org, canSupplies)`: com `canSupplies`, fornecedores e ativos `{ id, name }` em ordem; senão listas vazias
  (o servidor decide pela tela `supplies` e passa por prop).

- [ ] **Step 4:** `npm run typecheck && npm run lint` limpos; `grep -nE "findUnique|\.update\(|\.delete\(|upsert"`
nos três arquivos → nada. Commit `[Obras] - Adiciona o salvamento com versão, os estados e os avisos do RDO`.

---

### Task 4: Telas — Obras no `AREA_GUARDS`, aba RDO, editor, avisos, filtro

**Files:** Modify `src/lib/page-guards.ts`, `src/app/[locale]/app/obras/layout.tsx`, as 4 páginas de Obras,
`src/lib/validations/obra.ts`, `src/lib/queries/obras.ts`, `src/components/app/notification-bell.tsx`,
`src/messages/*.json`; Create `src/app/[locale]/app/obras/[id]/rdo/[rdoId]/page.tsx`,
`src/components/obras/rdo-list.tsx`, `rdo-new.tsx`, `rdo-editor.tsx`.

- [ ] **Step 1: Obras no `AREA_GUARDS`** — `obras: { screen: "obras", module: "obras" }`; no layout e nas 4 páginas,
trocar as duas linhas `requireScreen`/`requireModule` por `await guardArea(ctx, "obras", locale);` (e os imports).
`npm run check:page-guards` passa com a guarda nova.

- [ ] **Step 2: filtro "Aguardando aprovação"** — `OBRA_STATUS_FILTERS` ganha `"AWAITING"` depois de `"CURRENT"`;
em `statusWhere`: `if (filter === "AWAITING") return { status: { not: "ARCHIVED" as const }, rdos: { some: { status: "SUBMITTED" as const } } };`;
textos `obras.statusFilter.AWAITING` ("Aguardando aprovação" / "Awaiting approval").

- [ ] **Step 3: ficha** — `TABS = ["geral", "rdo", "documentos"]`. Geral ganha 4 números de `obraRdoStats` (RDOs,
aguardando aprovação, último RDO, efetivo do último e média de 7). A aba RDO mostra `RdoNew` (botão "RDO de hoje" e
"RDO de outro dia" com `<input type="date" max={hoje de Brasília}>`, que chamam `getOrCreateRdo` e navegam para o
RDO) e `RdoList` (número, data com `formatDay`, situação com cor, efetivo e autor; a linha leva ao RDO). Sem RDO
novo em obra `DONE`/`ARCHIVED` (o botão some e a action responde `closed`).

- [ ] **Step 4: página do RDO** (`[id]/rdo/[rdoId]/page.tsx`): `requireOrgContext` → `guardArea(ctx, "obras", locale)`
→ `getRdoView` (null → `notFound()`), `rdoOptions(ctx.organizationId, canUseScreen(ctx, "supplies"))`; passa ao
`RdoEditor` com `key={rdo.version}` (um `router.refresh()` depois de um conflito remonta com a versão nova),
`isAdmin`, `canDelete` (nunca enviado e autor ou ADMIN+) e os `movesFrom(status, isAdmin)`.

- [ ] **Step 5: `rdo-editor.tsx`** (cliente, celular primeiro):
- **campos:** clima de manhã, tarde e noite (claro, nublado, chuva, tempestade, "—") + "praticável" (sim, não, "—");
  início e fim do expediente; horas produtivas; mão de obra (função, quantidade e empresa: com fornecedores, um
  select "Própria/outra" + fornecedores, e um texto livre quando "outra"; o rótulo diz "Função (ex.: pedreiro) — não
  ponha nomes"); equipamentos (nome ou ativo, quantidade, horas); os 6 textos;
- **salvamento automático:** cada mudança marca "pendente" e agenda `flush` em 1,5 s. **Um salvamento por vez**: se
  um está em voo, o próximo espera e manda o estado mais novo. Sucesso → guarda a `version` nova. `locked` → recarrega.
  Erro de rede → "Sem conexão: suas mudanças estão guardadas neste aparelho" e tenta de novo no evento `online`.
  Aviso de saída (`beforeunload`) enquanto houver pendência;
- **cópia local:** a cada mudança, `localStorage["obra-rdo:" + obraId + ":" + data] = { base: version, values }`
  (com try/catch); só sai depois que o servidor confirma um salvamento sem pendência nova. Ao abrir: cópia com
  `base === version` e diferente → reaplica e salva (edições feitas sem sinal); com `base < version` → **conflito**;
- **conflito** (`conflict` no salvamento, ou cópia velha ao abrir): a cópia **não** é descartada. Faixa "Alguém
  editou este RDO. Há alterações suas não enviadas." com **"Ver a versão nova"** (`router.refresh()`), **"Reaplicar as
  minhas"** (os valores locais sobre a versão nova e salva) e **"Descartar as minhas"** (apaga a cópia, com
  confirmação). Um `<details>` mostra os textos locais para copiar à mão;
- **"Copiar do dia anterior"** (só rascunho): `previousDayLines` → confirmação "Substituir a mão de obra e os
  equipamentos pelos do RDO de dd/mm?" → junta e salva; sem RDO anterior → aviso;
- **ações:** Enviar (força o `flush` e chama `submitRdo(id, version)`); para ADMIN+, Aprovar, Devolver e Reabrir
  (`usePrompt` pede o motivo); Excluir com `canDelete` (confirmação e volta para a aba RDO). Erros pelo texto de
  `obras.rdo.error.*`;
- **somente leitura** fora de `DRAFT`: o mesmo layout, sem campos editáveis, com quem enviou e aprovou;
- **histórico:** cada transição com data e hora, "de → para", quem fez e o motivo.

- [ ] **Step 6: avisos no sino** — `ICONS`: `RDO_SUBMITTED: ClipboardCheck`, `RDO_RETURNED: Undo2`,
`RDO_REOPENED: RotateCcw`; os três em `ASSIGN_TYPES` (mostram o `title`); textos
`notifications.kind.RDO_SUBMITTED` = "{actor} enviou um RDO para aprovação", `RDO_RETURNED` = "{actor} devolveu um
RDO: {name}", `RDO_REOPENED` = "{actor} reabriu um RDO: {name}" (e em inglês).

- [ ] **Step 7: textos** — namespace `obras.rdo` (pt e en, as mesmas chaves): títulos, campos, clima, praticável,
mão de obra, equipamentos, estados (`status.DRAFT` "Rascunho", `SUBMITTED` "Aguardando aprovação", `APPROVED`
"Aprovado"), botões, faixa de conflito, avisos de salvamento, histórico e `error.*` para cada código do `RdoResult`.
Inserção como no PR 1 (script que insere o bloco e confere a paridade).

- [ ] **Step 8:** `npm run typecheck && npm run lint && npm run build && npm run check:page-guards`. Commit
`[Obras] - Adiciona o RDO na ficha da obra, com editor, envio e aprovação`.

---

### Task 5: Ponta a ponta local, mutações, documentação, PR

- [ ] **Step 1: `scratchpad/obras-rdo-e2e.ts`** (no molde do `obras-pr1-e2e.ts`: empresa A com id fixo na prévia,
empresa B, dono, membro, membro restrito e dono de B; dados só no Postgres local, apagados no fim). Verificações:
1. o membro abre o RDO de hoje duas vezes (e duas chamadas **simultâneas**) → o mesmo id e uma linha só;
2. data futura → `invalid`; obra arquivada → `closed`; obra de outra empresa → `not_found`;
3. o membro salva (versão 0 → 1); outra sessão salva com a versão 0 → `conflict`, e o banco segue com o primeiro;
4. fornecedor de outra empresa na mão de obra → `invalid`; o `companyName` vem do cadastro;
5. "copiar do dia anterior" traz as linhas do RDO de ontem;
6. o membro envia → `SUBMITTED`, `submittedAt` gravado, um aviso `RDO_SUBMITTED` para cada ADMIN+ e nenhum para o
   membro; salvar depois → `locked`;
7. o membro tenta aprovar → `forbidden`; o dono aprova → `APPROVED`, transição com `snapshot` (os campos e a mão de
   obra salvos); aprovar de novo → `conflict`;
8. o dono reabre com motivo → `DRAFT`, `approvedAt` null, aviso `RDO_REOPENED` para o autor; a transição de aprovação
   continua com o snapshot; reabrir sem motivo → `invalid`;
9. devolver um RDO enviado → `DRAFT` com o motivo no histórico e aviso `RDO_RETURNED`;
10. excluir um RDO já enviado → `locked`; um nunca enviado, por outro membro → `forbidden`; pelo autor → apagado;
11. o filtro "Aguardando aprovação" mostra a obra com RDO enviado e não mostra a outra;
12. a página do RDO: o membro sem a tela não recebe nada (marcador `NEXT_REDIRECT` e nenhum dado), e outra empresa
    recebe o marcador de 404, sem dados.

- [ ] **Step 2: mutações** (uma por vez, `git checkout --` depois): sem `version` no `where` do `saveRdo` → falha o 3;
sem o `hasRole` do `move` → falha o 7; sem o `submittedAt` no `deleteRdo` → falha o 10; sem o `closed` no
`getOrCreateRdo` → falha o 2; sem o `refetch` do P2002 → falha o 1 (as duas chamadas simultâneas).

- [ ] **Step 3: documentação** — guia 04 (permissões do RDO: quem envia, quem aprova, quem exclui; a regra da
versão), README §7 (RDO) e §8 (migration `obras_rdo`: o que cria, SQL Editor com BEGIN/COMMIT, conferir com
`SELECT count(*) FROM rdos;`), guia 06 (`check:obras` com os casos novos), `CLAUDE.md` (contagem de i18n).

- [ ] **Step 4:** as cinco checagens + `check:obras` + `check:page-guards`; push; PR em rascunho com a lista do que a
migration cria e a contagem de chaves; auditor.

---

## Ajustes do auditor (aprovação de 091620c)

1. A chave da cópia local é `obra-rdo:<rdoId>` (a data pode mudar enquanto o RDO nunca foi enviado).
2. No `conflict`, o salvamento automático **pausa** até a pessoa escolher uma das três opções da faixa.
3. No ponta a ponta, mais dois casos: MEMBER sem a tela `obras` → `unauthorized` nas actions; RDO de outra empresa →
   `not_found` no `saveRdo` e no `approveRdo`.
4. Aviso do envio: destinatários pelos memberships OWNER/ADMIN (prisma cru, com `organizationId`), menos quem enviou;
   no teste, um autor ADMIN não recebe o próprio aviso.

## Autorrevisão

- **Pontos que o auditor vai cobrar:**
  - getOrCreate por `(obraId, date)` com P2002 resolvido (Task 3, testes 1 e mutação 5);
  - `version` no `updateMany` e `transition()` somando 1 (Task 3, teste 3, mutação 1);
  - snapshot na aprovação, que sobrevive à reabertura (teste 8);
  - excluir só com `submittedAt == null` (teste 10, mutação 3);
  - fuso com o caso das 22h (Task 1);
  - avisos (testes 6, 8 e 9);
  - "copiar do dia anterior" (teste 5);
  - cópia local que não se perde no `conflict` (Task 4, Step 5);
  - função × quantidade, sem nome nem CPF (Task 1, validação);
  - `tenantDb` e caso de isolamento para os 4 models (Task 2);
  - guarda antes de qualquer leitura nas páginas (Task 4, Steps 1 e 4; `check:page-guards`).
- **Fica para o 2b:** fotos (`ObraFile` `PHOTO`, bytes conferidos, 20 ativas, `obraPhotosPerMonth`, remoção com
  `deletedAt` quando o RDO já foi aprovado, `photoIds` no snapshot, apagar as fotos ao excluir um RDO nunca enviado) e
  o PDF do RDO.
- **Decisão deste plano, para o auditor:** dividir o PR 2 da spec em 2a e 2b.
