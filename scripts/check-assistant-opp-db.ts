/**
 * Database check of the copilot's create_opportunity (src/lib/assistant/create-opportunity.ts, on top of
 * src/lib/crm/create-opportunity.ts) and of the reads it relies on (list_pipeline_stages, list_members): what only
 * the real Postgres proves.
 *
 * Calls the executor the /api/assistant/execute route reaches after the user's click (createOpportunityFromAssistant;
 * executeWrite only adds revalidatePath, which runs only inside Next), the card (describeWrite) and the read tools
 * (runAssistantTool). The screen's action shares createOpportunityFor with strict: false, called here directly.
 *
 * Covers:
 *  1. the opportunity lands in the chosen funnel (not the default one) with the company, contact and value asked, the
 *     funnel's next number, the code in the message and in the audit;
 *  2. a MEMBER is always the owner, whatever ownerId the model sends;
 *  3. a company of another company is refused and nothing is created;
 *  4. a contact of another company is refused;
 *  5. an owner who is not a member of this company is refused (an ADMIN asking);
 *  6. a valid owner chosen by an ADMIN is saved and notified (OPP_ASSIGNED);
 *  7. list_pipeline_stages lists every funnel in order, with its stages and ids; list_members lists this company's
 *     members by name with "voce", without e-mail;
 *  8. the screen (strict: false) still drops what is not in this company, as before;
 *  9. the card shows funnel › stage, the value in BRL, the names, and "(não encontrado nesta empresa)" for an unknown id;
 * 10. without the CRM screen (or module) the tool is not offered, list_members refuses and the executor creates nothing.
 *
 * Creates two companies (`ASSISTANT-OPP-A/B-<stamp>`) and three users, and ALWAYS deletes them with all they hold, even
 * when a check fails. A run that is killed leaves them behind: delete by hand the organizations whose `slug` starts
 * with `assistant-opp-` (notifications, audit logs, opportunities, contacts, companies, stages, funnels and
 * memberships first) and the users whose e-mail starts with `assistant-opp-`.
 *
 * Run: npm run check:assistant-opp:db   (local only: needs the local Postgres up and a valid .env; not in CI)
 * Exits non-zero on the first failure.
 */
import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { assertLocalDatabase } from "./lib/local-db";
import type { OrgContext } from "@/lib/tenant";
import { opportunityCode } from "@/lib/crm/opportunity-code";
import { brasiliaYear } from "@/lib/obras/dates";
import { createOpportunityFor } from "@/lib/crm/create-opportunity";
import { createOpportunityFromAssistant } from "@/lib/assistant/create-opportunity";
import { describeWrite, writeToolsFor } from "@/lib/assistant/writes";
import { runAssistantTool } from "@/lib/assistant/tools";

process.env.TZ = "UTC";

const connectionString = process.env.DATABASE_URL;
assertLocalDatabase("check:assistant-opp:db", connectionString);
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });

const stamp = Date.now().toString(36);
const YEAR = brasiliaYear();
const NOT_FOUND = "(não encontrado nesta empresa)";

const ids = {
  A: "", B: "",
  admin: "", member: "", outsider: "",
  defaultFunnel: "", worksFunnel: "", bFunnel: "",
  novo: "", proposta: "", orcamento: "", fechamento: "", bStage: "",
  companyA: "", contactA: "", companyB: "", contactB: "",
};
const users: { id: string; name: string; email: string }[] = [];

function ctxFor(
  userId: string,
  role: OrgContext["role"],
  opts: { screens?: string[]; modules?: string[] } = {},
): OrgContext {
  const user = users.find((u) => u.id === userId);
  assert.ok(user, "unknown test user");
  return {
    userId,
    organizationId: ids.A,
    role,
    user: { id: user.id, name: user.name, email: user.email },
    organization: { id: ids.A, name: `ASSISTANT-OPP-A-${stamp}`, slug: `assistant-opp-a-${stamp}` },
    accountOwnerId: null,
    isAccountOwner: false,
    accessTemplateId: null,
    allowedScreens: opts.screens ?? ["crm", "contacts", "companies", "proposals"],
    modules: opts.modules ?? ["crm"],
    onboarded: true,
  };
}

const countA = () => prisma.opportunity.count({ where: { organizationId: ids.A } });
const oneLine = (s: string) => s.replace(/\s/g, " ");

async function opp(id: string) {
  return prisma.opportunity.findFirstOrThrow({
    where: { id, organizationId: ids.A },
    select: {
      pipelineId: true, stageId: true, companyId: true, contactId: true, ownerId: true, createdById: true,
      value: true, code: true, expectedCloseDate: true, notes: true, title: true,
    },
  });
}

/** The id of the opportunity the executor just created, found by its code in the message. */
async function createdId(message: string): Promise<string> {
  const code = message.match(/Oportunidade (\S+) /)?.[1];
  assert.ok(code, `no code in "${message}"`);
  const o = await prisma.opportunity.findFirstOrThrow({ where: { organizationId: ids.A, code }, select: { id: true } });
  return o.id;
}

async function refusedWithNothingCreated(ctx: OrgContext, args: Record<string, unknown>, part: string) {
  const before = await countA();
  const r = await createOpportunityFromAssistant(ctx, args);
  assert.equal(r.ok, false, `created: ${r.message}`);
  assert.ok(r.message.includes(part), `message "${r.message}" lacks "${part}"`);
  assert.equal(await countA(), before, "an opportunity was created anyway");
}

const cases: { name: string; fn: () => Promise<void> }[] = [];
const check = (name: string, fn: () => Promise<void>) => cases.push({ name, fn });

check("1. lands in the chosen funnel with company, contact, value and the funnel's number", async () => {
  const r = await createOpportunityFromAssistant(ctxFor(ids.admin, "ADMIN"), {
    title: "Reforma da sede",
    stageId: ids.fechamento,
    value: 1500000.5,
    companyId: ids.companyA,
    contactId: ids.contactA,
    expectedCloseDate: "2027-03-15",
    notes: "Pedido pelo Copiloto",
  });
  assert.ok(r.ok, r.message);
  const code = opportunityCode(42, YEAR);
  assert.equal(r.message, `Oportunidade ${code} "Reforma da sede" criada.`);
  const id = await createdId(r.message);
  const o = await opp(id);
  assert.equal(o.pipelineId, ids.worksFunnel);
  assert.equal(o.stageId, ids.fechamento);
  assert.equal(o.companyId, ids.companyA);
  assert.equal(o.contactId, ids.contactA);
  assert.equal(o.ownerId, ids.admin);
  assert.equal(o.createdById, ids.admin);
  assert.equal(Number(o.value), 1500000.5);
  assert.equal(o.code, code);
  assert.equal(o.expectedCloseDate?.toISOString(), "2027-03-15T00:00:00.000Z");
  assert.equal(o.notes, "Pedido pelo Copiloto");
  const log = await prisma.auditLog.findFirst({
    where: { organizationId: ids.A, action: "assistant.opportunity_created", entityId: id },
    select: { userId: true, meta: true },
  });
  assert.deepEqual(log, { userId: ids.admin, meta: { code } });
  assert.equal(await prisma.notification.count({ where: { organizationId: ids.A, link: `/app/crm/${id}` } }), 0);
});

check("2. a MEMBER is always the owner", async () => {
  const r = await createOpportunityFromAssistant(ctxFor(ids.member, "MEMBER"), {
    title: "Do membro", stageId: ids.novo, ownerId: ids.admin,
  });
  assert.ok(r.ok, r.message);
  const o = await opp(await createdId(r.message));
  assert.equal(o.ownerId, ids.member);
  assert.equal(o.pipelineId, ids.defaultFunnel);
});

check("3. a company of another company is refused", async () => {
  await refusedWithNothingCreated(
    ctxFor(ids.admin, "ADMIN"),
    { title: "Empresa errada", stageId: ids.novo, companyId: ids.companyB },
    "Empresa não encontrada",
  );
});

check("4. a contact of another company is refused", async () => {
  await refusedWithNothingCreated(
    ctxFor(ids.admin, "ADMIN"),
    { title: "Contato errado", stageId: ids.novo, contactId: ids.contactB },
    "Contato não encontrado",
  );
});

check("5. an owner who is not a member of this company is refused", async () => {
  await refusedWithNothingCreated(
    ctxFor(ids.admin, "ADMIN"),
    { title: "Dono de fora", stageId: ids.novo, ownerId: ids.outsider },
    "não é membro desta empresa",
  );
  await refusedWithNothingCreated(
    ctxFor(ids.admin, "ADMIN"),
    { title: "Etapa de fora", stageId: ids.bStage },
    "Etapa não encontrada",
  );
});

check("6. a valid owner chosen by an ADMIN is saved and notified", async () => {
  const r = await createOpportunityFromAssistant(ctxFor(ids.admin, "ADMIN"), {
    title: "Para o membro", stageId: ids.proposta, ownerId: ids.member,
  });
  assert.ok(r.ok, r.message);
  const id = await createdId(r.message);
  assert.equal((await opp(id)).ownerId, ids.member);
  const n = await prisma.notification.findFirst({
    where: { organizationId: ids.A, userId: ids.member, type: "OPP_ASSIGNED", link: `/app/crm/${id}` },
    select: { data: true },
  });
  assert.deepEqual(n?.data, { actor: "Ana Admin", title: "Para o membro" });
});

check("7. list_pipeline_stages lists every funnel; list_members lists this company's members", async () => {
  const ctx = ctxFor(ids.admin, "ADMIN");
  const stages = JSON.parse(await runAssistantTool(ctx, "list_pipeline_stages", {}));
  assert.deepEqual(stages, [
    { funil: "Funil Padrão", padrao: true, etapas: [{ id: ids.novo, etapa: "Novo" }, { id: ids.proposta, etapa: "Proposta" }] },
    { funil: "Funil Obras", padrao: false, etapas: [{ id: ids.orcamento, etapa: "Orçamento" }, { id: ids.fechamento, etapa: "Fechamento" }] },
  ]);
  const raw = await runAssistantTool(ctx, "list_members", {});
  assert.deepEqual(JSON.parse(raw), [
    { id: ids.admin, nome: "Ana Admin", papel: "administrador", voce: true },
    { id: ids.member, nome: "Bruno Membro", papel: "membro", voce: false },
  ]);
  assert.ok(!raw.includes("@"), "list_members leaked an e-mail");
  const mine = JSON.parse(await runAssistantTool(ctxFor(ids.member, "MEMBER"), "list_members", {}));
  assert.deepEqual(mine.map((m: { voce: boolean }) => m.voce), [false, true]);
});

check("8. the screen (strict: false) still drops what is not in this company", async () => {
  const admin = users.find((u) => u.id === ids.admin)!;
  const r = await createOpportunityFor(
    { organizationId: ids.A, userId: ids.admin, role: "ADMIN", user: { name: admin.name } },
    {
      title: "Pela tela", value: 0, stageId: ids.novo,
      companyId: ids.companyB, contactId: ids.contactB, ownerId: ids.outsider, productServiceId: "", expectedCloseDate: "", notes: "",
    },
    { strict: false },
  );
  assert.ok(r.ok);
  if (!r.ok) return;
  const o = await opp(r.id);
  assert.equal(o.companyId, null);
  assert.equal(o.contactId, null);
  assert.equal(o.ownerId, ids.admin);
});

check("9. the card shows the funnel, the value in BRL and the names", async () => {
  const card = oneLine(
    await describeWrite(ctxFor(ids.admin, "ADMIN"), "create_opportunity", {
      title: "Cartão", stageId: ids.fechamento, value: 1500000.5, companyId: ids.companyA, contactId: ids.contactB,
      ownerId: ids.member, expectedCloseDate: "2027-03-15",
    }),
  );
  for (const part of [
    'Criar oportunidade: "Cartão"',
    "Funil › Etapa: Funil Obras › Fechamento",
    "Valor: R$ 1.500.000,50",
    "Empresa: Construtora Alfa",
    `Contato: ${NOT_FOUND}`,
    "Responsável: Bruno Membro",
    "Previsão de fechamento: 15/03/2027",
  ]) {
    assert.ok(card.includes(part), `card lacks "${part}": ${card}`);
  }
  const memberCard = oneLine(
    await describeWrite(ctxFor(ids.member, "MEMBER"), "create_opportunity", { title: "X", stageId: ids.bStage, ownerId: ids.admin }),
  );
  assert.ok(memberCard.includes("Responsável: Bruno Membro (você)"), memberCard);
  assert.ok(memberCard.includes(`Funil › Etapa: ${NOT_FOUND}`), memberCard);
  assert.ok(memberCard.includes("Valor: R$ 0,00"), memberCard);
  const owner = await describeWrite(ctxFor(ids.admin, "ADMIN"), "set_owner", { opportunityId: "x", userId: ids.member });
  assert.equal(owner, "Definir Bruno Membro como responsável da oportunidade");
  const stranger = await describeWrite(ctxFor(ids.admin, "ADMIN"), "set_owner", { opportunityId: "x", userId: ids.outsider });
  assert.ok(stranger.includes("não encontrado nesta empresa"), stranger);
});

check("10. without the CRM screen or module the copilot cannot create", async () => {
  const valid = { title: "Sem CRM", stageId: ids.novo };
  for (const ctx of [
    ctxFor(ids.member, "MEMBER", { screens: ["tasks"] }),
    ctxFor(ids.admin, "ADMIN", { modules: ["tasks"] }),
  ]) {
    assert.ok(!writeToolsFor(ctx).some((t) => t.name === "create_opportunity"), "create_opportunity offered without CRM");
    assert.equal(await runAssistantTool(ctx, "list_members", {}), "Você não tem acesso ao CRM.");
    await refusedWithNothingCreated(ctx, valid, "Você não tem acesso ao CRM.");
  }
  assert.ok(writeToolsFor(ctxFor(ids.member, "MEMBER")).some((t) => t.name === "create_opportunity"));
});

async function seedOpp(pipelineId: string, stageId: string, seqNumber: number) {
  await prisma.opportunity.create({
    data: {
      organizationId: ids.A, pipelineId, stageId, title: `Semente ${seqNumber}`,
      seqYear: YEAR, seqNumber, code: opportunityCode(seqNumber, YEAR),
    },
  });
}

async function main() {
  try {
    const A = await prisma.organization.create({ data: { name: `ASSISTANT-OPP-A-${stamp}`, slug: `assistant-opp-a-${stamp}` } });
    const B = await prisma.organization.create({ data: { name: `ASSISTANT-OPP-B-${stamp}`, slug: `assistant-opp-b-${stamp}` } });
    ids.A = A.id;
    ids.B = B.id;
    for (const [key, name] of [["admin", "Ana Admin"], ["member", "Bruno Membro"], ["outsider", "Carla de Fora"]] as const) {
      const u = await prisma.user.create({ data: { name, email: `assistant-opp-${stamp}-${key}@example.test` } });
      ids[key] = u.id;
      users.push({ id: u.id, name, email: u.email });
    }
    await prisma.membership.createMany({
      data: [
        { organizationId: ids.A, userId: ids.admin, role: "ADMIN" },
        { organizationId: ids.A, userId: ids.member, role: "MEMBER" },
        { organizationId: ids.B, userId: ids.outsider, role: "ADMIN" },
      ],
    });

    const funnel = async (org: string, name: string, order: number, isDefault: boolean, stages: string[]) => {
      const p = await prisma.pipeline.create({ data: { organizationId: org, name, order, isDefault } });
      const out: string[] = [];
      for (const [i, s] of stages.entries()) {
        out.push((await prisma.stage.create({ data: { organizationId: org, pipelineId: p.id, name: s, order: i } })).id);
      }
      return { id: p.id, stages: out };
    };
    const d = await funnel(ids.A, "Funil Padrão", 0, true, ["Novo", "Proposta"]);
    const w = await funnel(ids.A, "Funil Obras", 1, false, ["Orçamento", "Fechamento"]);
    const b = await funnel(ids.B, "Funil B", 0, true, ["Etapa B"]);
    [ids.defaultFunnel, ids.novo, ids.proposta] = [d.id, d.stages[0], d.stages[1]];
    [ids.worksFunnel, ids.orcamento, ids.fechamento] = [w.id, w.stages[0], w.stages[1]];
    [ids.bFunnel, ids.bStage] = [b.id, b.stages[0]];

    ids.companyA = (await prisma.company.create({ data: { organizationId: ids.A, name: "Construtora Alfa" } })).id;
    ids.contactA = (await prisma.contact.create({ data: { organizationId: ids.A, name: "Diego Cliente" } })).id;
    ids.companyB = (await prisma.company.create({ data: { organizationId: ids.B, name: "Empresa Beta" } })).id;
    ids.contactB = (await prisma.contact.create({ data: { organizationId: ids.B, name: "Elisa de Fora" } })).id;

    // The default funnel is far ahead: the works funnel must go on from its own 41, never from the company's 700.
    await seedOpp(ids.defaultFunnel, ids.novo, 700);
    await seedOpp(ids.worksFunnel, ids.orcamento, 41);

    for (const c of cases) {
      await c.fn();
      console.log(`  ✓ ${c.name}`);
    }
    console.log(`\n✅ Copilot create_opportunity (database): ${cases.length} checks passed.`);
  } finally {
    const orgs = [ids.A, ids.B].filter(Boolean);
    if (orgs.length) {
      const where = { organizationId: { in: orgs } };
      await prisma.notification.deleteMany({ where });
      await prisma.auditLog.deleteMany({ where });
      await prisma.opportunity.deleteMany({ where });
      await prisma.contact.deleteMany({ where });
      await prisma.company.deleteMany({ where });
      await prisma.stage.deleteMany({ where });
      await prisma.pipeline.deleteMany({ where });
      await prisma.membership.deleteMany({ where });
      await prisma.organization.deleteMany({ where: { id: { in: orgs } } });
    }
    const userIds = users.map((u) => u.id);
    if (userIds.length) await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  }
}

main()
  .catch((e) => {
    console.error(`\n❌ ${e instanceof Error ? e.message : e}`);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
