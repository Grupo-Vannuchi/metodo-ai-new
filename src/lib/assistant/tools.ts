import "server-only";
import type Anthropic from "@anthropic-ai/sdk";
import type { OrgContext } from "@/lib/tenant";
import { prisma } from "@/lib/prisma";
import { canAccessScreen, canUseScreen, resolveAllowedScreens } from "@/lib/access";
import { hasFeatureByModules, hasModule } from "@/config/modules";
import { listAccountCompanies } from "@/lib/queries/accounts";
import { orgModuleIds } from "@/lib/queries/modules";
import { formatBRL } from "@/lib/money";
import { globalSearch } from "@/lib/queries/search";
import { getSalesReport } from "@/lib/queries/sales-report";
import { isDashboardPreset, presetRange, type DashboardPreset } from "@/lib/dashboard-range";
import { getOpportunity } from "@/lib/queries/crm";
import { listPipelinesWithStages } from "@/lib/queries/pipelines";
import { memberRoster } from "@/lib/queries/organizations";
import { listTasks, type TaskScope } from "@/lib/queries/tasks";
import { listQuickReplies } from "@/lib/queries/quick-replies";
import { getContact } from "@/lib/queries/contacts";
import { getCompany } from "@/lib/queries/companies";
import { listTeamChats, listTeamChatMessages } from "@/lib/queries/team-chat";
import { getSupplyIndicators } from "@/lib/queries/supply-indicators";
import { listSupplyItems } from "@/lib/queries/supply-items";
import { listPurchaseOrders } from "@/lib/queries/purchases";
import { listMaintenanceEvents } from "@/lib/queries/maintenance";
import { PURCHASE_OPEN_STATUSES } from "@/lib/supplies/purchase-status";

/**
 * Read-only tool set (phases 0–1). Every tool executes under the caller's org
 * context (tenant-scoped) and respects the same screen access the UI enforces.
 * Write tools (create task, move opportunity, draft/send message…) arrive in
 * later phases behind explicit confirmation.
 */
export const assistantTools: Anthropic.Tool[] = [
  {
    name: "search_crm",
    description:
      "Busca no CRM por contatos, empresas, oportunidades, conversas do WhatsApp e lançamentos financeiros a partir de um termo. Retorna itens com tipo, id, título, subtítulo, detalhes e link. Use para localizar registros reais antes de responder, e o id para get_contact/get_company/get_opportunity ou para criar uma oportunidade com create_opportunity.",
    input_schema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "Termo de busca — nome, empresa, telefone, código da oportunidade, etc.",
        },
      },
      required: ["query"],
    },
  },
  {
    name: "get_pipeline_summary",
    description:
      "Resumo do funil de vendas no período: ganhos, perdidos, taxa de conversão, valor ganho, ticket médio, ciclo médio, principais motivos de perda e o funil aberto por etapa (quantidade e valor). Use para responder sobre desempenho e sobre onde estão os negócios.",
    input_schema: {
      type: "object",
      properties: {
        period: {
          type: "string",
          enum: ["30D", "MONTH", "YEAR", "ALL"],
          description: "Período: 30D (últimos 30 dias), MONTH (mês atual), YEAR (ano), ALL (tudo). Padrão MONTH.",
        },
      },
    },
  },
  {
    name: "get_opportunity",
    description:
      "Detalhes de uma oportunidade específica pelo id (obtido do link retornado por search_crm, ex.: /app/crm/<id>, ou do contexto da tela quando o usuário está numa oportunidade). Retorna código, título, valor, etapa, status, empresa, contato, responsável, previsão de fechamento e notas.",
    input_schema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Id da oportunidade." },
      },
      required: ["id"],
    },
  },
  {
    name: "list_my_tasks",
    description:
      "Lista as tarefas atribuídas ao próprio usuário, filtradas por situação. Use para responder 'o que preciso fazer', tarefas de hoje, atrasadas, etc.",
    input_schema: {
      type: "object",
      properties: {
        scope: {
          type: "string",
          enum: ["open", "today", "overdue", "upcoming", "done", "all"],
          description: "Filtro: open (abertas), today (hoje), overdue (atrasadas), upcoming (futuras), done (concluídas), all. Padrão open.",
        },
      },
    },
  },
  {
    name: "list_message_templates",
    description:
      "Lista os modelos de mensagem de WhatsApp da organização (nome + texto). Use como referência de tom e estilo ao RASCUNHAR uma mensagem, ou para responder quais modelos existem.",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "list_pipeline_stages",
    description:
      "Lista os funis da empresa (o padrão marcado) e as etapas de cada um (id + nome), na ordem. Use para obter o id de uma etapa antes de criar ou mover uma oportunidade ou de criar automações por etapa (stage_entered / move_stage). Se mais de um funil servir para o pedido, ou o funil não estiver claro, pergunte ao usuário qual antes de propor.",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "list_members",
    description:
      "Lista os membros (usuários) desta empresa: id, nome, papel e voce=true no próprio usuário. Use para obter o id do responsável de uma oportunidade (ex.: 'coloca comigo', 'deixa com a Ana'). Se dois nomes servirem, pergunte ao usuário.",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "get_contact",
    description:
      "Detalhes de um contato pelo id (obtido via search_crm): nome, e-mail, telefone, cargo, empresa, tags.",
    input_schema: {
      type: "object",
      properties: { id: { type: "string", description: "Id do contato." } },
      required: ["id"],
    },
  },
  {
    name: "get_company",
    description: "Detalhes de uma empresa pelo id (obtido via search_crm).",
    input_schema: {
      type: "object",
      properties: { id: { type: "string", description: "Id da empresa." } },
      required: ["id"],
    },
  },
  {
    name: "list_team_chats",
    description:
      "Lista as conversas de equipe (chat interno) das quais o usuário participa: canais e conversas diretas, com id, nome, não lidas e prévia da última mensagem.",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "read_team_chat",
    description:
      "Lê as mensagens recentes de uma conversa de equipe pelo id (via list_team_chats), com autor e horário. Use para resumir, filtrar ou dar feedback sobre o que foi conversado. Filtro opcional por texto.",
    input_schema: {
      type: "object",
      properties: {
        chatId: { type: "string", description: "Id da conversa de equipe." },
        search: { type: "string", description: "Filtro opcional: só mensagens que contêm este texto." },
      },
      required: ["chatId"],
    },
  },
  {
    name: "get_supplies_overview",
    description:
      "Panorama do módulo Suprimentos: itens abaixo do estoque mínimo, valor total em estoque, reservas ativas, ordens de compra abertas (e valor), patrimônio (total/em uso/disponível/valor) e manutenções/calibrações vencidas e a vencer em 30 dias, além de equipamentos de clientes em custódia. Use para responder 'como está o suprimentos' e o que precisa de atenção.",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "search_supply_items",
    description:
      "Busca itens do cadastro de Suprimentos por termo (descrição, código, código de barras, marca). Retorna código, descrição, tipo, unidade, categoria, preço de venda e fornecedor. Use para responder se um item existe, seu preço ou seus dados.",
    input_schema: {
      type: "object",
      properties: { query: { type: "string", description: "Termo de busca do item." } },
      required: ["query"],
    },
  },
  {
    name: "list_open_purchases",
    description:
      "Lista as ordens de compra em aberto (rascunho, aprovada, pedida ou recebida em parte), com código, fornecedor, status, valor total, nº de itens e previsão de entrega. Use para responder o que está em compra ou a receber.",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "list_maintenance_due",
    description:
      "Lista manutenções e calibrações agendadas dos ativos, com destaque para as vencidas: ativo, tipo (manutenção/calibração), data prevista e se está vencida. Use para responder o que está vencido ou próximo do vencimento.",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "list_companies",
    description:
      "Lista as empresas da conta (o dono pode ter várias). Retorna id, nome e nº de módulos ativos de cada. Use para descobrir os ids e então passar 'companyId' nas outras ferramentas para consultar os dados de uma empresa específica sem sair da empresa atual.",
    input_schema: { type: "object", properties: {} },
  },
];

// Cross-company reads: every tool (except list_companies) accepts an optional
// `companyId` to target another company of the account. The dispatcher rebuilds
// the org context for that company before running the tool.
const COMPANY_PARAM = {
  type: "string",
  description:
    "Opcional. Id de outra empresa da sua conta (obtido de list_companies) para consultar os dados dela em vez da empresa atual. Só o dono da conta pode consultar outras empresas.",
} as const;
for (const tool of assistantTools) {
  if (tool.name === "list_companies") continue;
  (tool.input_schema.properties as Record<string, unknown>).companyId = COMPANY_PARAM;
}

const ROLE_LABEL: Record<string, string> = { OWNER: "dono", ADMIN: "administrador", MEMBER: "membro" };

function asPeriod(v: unknown): DashboardPreset {
  return isDashboardPreset(v) ? v : "MONTH";
}
function asTaskScope(v: unknown): TaskScope {
  return v === "today" || v === "overdue" || v === "upcoming" || v === "done" || v === "all"
    ? v
    : "open";
}

/**
 * Build an org context for ANOTHER company of the account (cross-company reads).
 * Owner-only: returns null unless the caller is the account owner and the target
 * is one of their companies. The owner has full access in each of their
 * companies, so gating reduces to the target company's installed modules.
 */
async function resolveAccountCompanyCtx(base: OrgContext, targetOrgId: string): Promise<OrgContext | null> {
  if (!base.isAccountOwner || base.accountOwnerId !== base.userId) return null;
  const org = await prisma.organization.findFirst({
    where: { id: targetOrgId, ownerId: base.userId },
    select: { id: true, name: true, slug: true },
  });
  if (!org) return null;
  const modules = await orgModuleIds(org.id);
  return {
    ...base,
    organizationId: org.id,
    role: "OWNER",
    organization: { id: org.id, name: org.name, slug: org.slug },
    accountOwnerId: base.userId,
    isAccountOwner: true,
    accessTemplateId: null,
    allowedScreens: resolveAllowedScreens("OWNER", null),
    modules,
    onboarded: true,
  };
}

/** Execute a tool call under the caller's org context. Never throws. A read tool
 *  may target another company of the account via `input.companyId` (owner-only). */
export async function runAssistantTool(
  baseCtx: OrgContext,
  name: string,
  input: Record<string, unknown>,
): Promise<string> {
  try {
    // Resolve the effective company context (cross-company reads, owner-only).
    let ctx = baseCtx;
    const companyId = typeof input.companyId === "string" ? input.companyId.trim() : "";
    if (name !== "list_companies" && companyId && companyId !== baseCtx.organizationId) {
      const eff = await resolveAccountCompanyCtx(baseCtx, companyId);
      if (!eff) return "Empresa não encontrada na sua conta, ou você não é o dono da conta.";
      ctx = eff;
    }

    if (name === "list_companies") {
      const owner = baseCtx.accountOwnerId ?? baseCtx.userId;
      const companies = baseCtx.isAccountOwner ? await listAccountCompanies(owner) : [];
      const list =
        companies.length > 0
          ? companies
          : [{ id: baseCtx.organizationId, name: baseCtx.organization.name, slug: baseCtx.organization.slug, activeModules: baseCtx.modules.length }];
      return JSON.stringify(
        list.map((c) => ({ id: c.id, nome: c.name, atual: c.id === baseCtx.organizationId, modulosAtivos: c.activeModules })),
      );
    }

    if (name === "search_crm") {
      const query = typeof input.query === "string" ? input.query : "";
      if (query.trim().length < 2) return "Informe um termo de busca com pelo menos 2 caracteres.";
      const canFinance =
        hasFeatureByModules(ctx.modules, "finance") && canAccessScreen(ctx, "finance");
      const results = await globalSearch(ctx.organizationId, query, {
        allowed: (screen) => canAccessScreen(ctx, screen),
        canFinance,
        viewer: { userId: ctx.userId, role: ctx.role },
      });
      if (results.length === 0) return "Nenhum resultado encontrado.";
      return JSON.stringify(
        results.slice(0, 8).map((r) => ({
          tipo: r.type,
          id: r.id,
          titulo: r.title,
          subtitulo: r.subtitle,
          detalhes: r.meta,
          link: r.href,
        })),
      );
    }

    if (name === "get_pipeline_summary") {
      if (!canAccessScreen(ctx, "crm") || !hasModule(ctx.modules, "crm")) return "Você não tem acesso ao CRM.";
      const period = asPeriod(input.period);
      const r = await getSalesReport(ctx.organizationId, presetRange(period));
      return JSON.stringify({
        periodo: period,
        ganhos: r.won,
        perdidos: r.lost,
        cancelados: r.canceled,
        declinados: r.declined,
        taxaConversao: `${Math.round(r.winRate * 100)}%`,
        valorGanho: formatBRL(r.wonValue),
        ticketMedio: formatBRL(r.avgTicket),
        cicloMedioDias: r.avgCycleDays,
        motivosPerda: r.lossReasons.slice(0, 5),
        funil: r.funnel.map((f) => ({ etapa: f.name, quantidade: f.count, valor: formatBRL(f.value) })),
      });
    }

    if (name === "get_opportunity") {
      if (!canAccessScreen(ctx, "crm") || !hasModule(ctx.modules, "crm")) return "Você não tem acesso ao CRM.";
      const id = typeof input.id === "string" ? input.id.trim() : "";
      if (!id) return "Informe o id da oportunidade (do link retornado pela busca).";
      const o = await getOpportunity(ctx.organizationId, id);
      if (!o) return "Oportunidade não encontrada.";
      return JSON.stringify({
        codigo: o.code,
        titulo: o.title,
        valor: formatBRL(o.value),
        etapa: o.stageName,
        status: o.status,
        empresa: o.companyName,
        contato: o.contactName,
        telefone: o.contactPhone,
        produto: o.productServiceName,
        responsavel: o.ownerName,
        previsaoFechamento: o.expectedCloseDate,
        motivoEncerramento: o.outcomeReason,
        notas: o.notes,
      });
    }

    if (name === "list_my_tasks") {
      if (!canAccessScreen(ctx, "tasks") || !hasModule(ctx.modules, "tasks")) return "Você não tem acesso às Tarefas.";
      const scope = asTaskScope(input.scope);
      const rows = await listTasks(ctx.organizationId, { assignedToId: ctx.userId, scope });
      if (rows.length === 0) return "Nenhuma tarefa encontrada nesse filtro.";
      return JSON.stringify(
        rows.slice(0, 25).map((t) => ({
          titulo: t.title,
          status: t.status,
          prioridade: t.priority,
          vencimento: t.dueDate,
          oportunidade: t.opportunityTitle,
          contato: t.contactName,
        })),
      );
    }

    if (name === "list_message_templates") {
      if (!canAccessScreen(ctx, "inbox") && !canAccessScreen(ctx, "campaigns")) {
        return "Você não tem acesso aos modelos de mensagem.";
      }
      const rows = await listQuickReplies(ctx.organizationId);
      if (rows.length === 0) return "Nenhum modelo de mensagem cadastrado ainda.";
      return JSON.stringify(rows.slice(0, 30).map((r) => ({ nome: r.name, texto: r.body })));
    }

    if (name === "list_pipeline_stages") {
      if (!canAccessScreen(ctx, "crm") || !hasModule(ctx.modules, "crm")) return "Você não tem acesso ao CRM.";
      const pipelines = await listPipelinesWithStages(ctx.organizationId);
      if (pipelines.length === 0) return "Nenhum funil encontrado.";
      return JSON.stringify(
        pipelines.map((p) => ({
          funil: p.name,
          padrao: p.isDefault,
          etapas: p.stages.map((s) => ({ id: s.id, etapa: s.name })),
        })),
      );
    }

    if (name === "list_members") {
      if (!canUseScreen(ctx, "crm")) return "Você não tem acesso ao CRM.";
      const members = await memberRoster(ctx.organizationId);
      return JSON.stringify(
        members.map((m) => ({ id: m.id, nome: m.name, papel: ROLE_LABEL[m.role] ?? m.role, voce: m.id === ctx.userId })),
      );
    }

    if (name === "get_contact") {
      if (!canAccessScreen(ctx, "contacts")) return "Você não tem acesso aos contatos.";
      const id = typeof input.id === "string" ? input.id.trim() : "";
      if (!id) return "Informe o id do contato.";
      const c = await getContact(ctx.organizationId, id);
      if (!c) return "Contato não encontrado.";
      return JSON.stringify({
        nome: c.name,
        email: c.email,
        telefone: c.phone,
        cargo: c.role,
        empresa: c.company?.name ?? null,
        tags: c.tags,
      });
    }

    if (name === "get_company") {
      if (!canAccessScreen(ctx, "companies")) return "Você não tem acesso às empresas.";
      const id = typeof input.id === "string" ? input.id.trim() : "";
      if (!id) return "Informe o id da empresa.";
      const c = await getCompany(ctx.organizationId, id);
      if (!c) return "Empresa não encontrada.";
      return JSON.stringify(c);
    }

    if (name === "list_team_chats") {
      const chats = await listTeamChats(ctx.organizationId, ctx.userId);
      if (chats.length === 0) return "Você não participa de nenhuma conversa de equipe.";
      return JSON.stringify(
        chats.slice(0, 30).map((c) => ({
          id: c.id,
          nome: c.name || (c.isGroup ? "Canal" : "Conversa direta"),
          tipo: c.isGroup ? "canal" : "direta",
          naoLidas: c.unreadCount,
          ultima: c.lastMessagePreview,
        })),
      );
    }

    if (name === "read_team_chat") {
      const chatId = typeof input.chatId === "string" ? input.chatId.trim() : "";
      if (!chatId) return "Informe o id da conversa (via list_team_chats).";
      const search = typeof input.search === "string" ? input.search.trim().toLowerCase() : "";
      const msgs = await listTeamChatMessages(ctx.organizationId, chatId, ctx.userId);
      if (msgs.length === 0) return "Conversa vazia ou você não participa dela.";
      let rows = msgs.filter((m) => !m.deletedAt && m.body);
      if (search) rows = rows.filter((m) => (m.body ?? "").toLowerCase().includes(search));
      rows = rows.slice(-50);
      const ids = [...new Set(rows.map((m) => m.senderId))];
      const users = ids.length
        ? await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })
        : [];
      const nameOf = new Map(users.map((u) => [u.id, u.name]));
      return JSON.stringify(
        rows.map((m) => ({ autor: nameOf.get(m.senderId) ?? "—", texto: m.body, quando: m.createdAt })),
      );
    }

    // --- Suprimentos (leitura) — gate único no acesso à tela + feature do plano.
    const supplyTools = new Set([
      "get_supplies_overview",
      "search_supply_items",
      "list_open_purchases",
      "list_maintenance_due",
    ]);
    if (
      supplyTools.has(name) &&
      (!canAccessScreen(ctx, "supplies") || !hasFeatureByModules(ctx.modules, "supplies"))
    ) {
      return "Você não tem acesso a Suprimentos.";
    }

    if (name === "get_supplies_overview") {
      const ind = await getSupplyIndicators(ctx.organizationId);
      return JSON.stringify({
        estoque: {
          itensAbaixoDoMinimo: ind.stock.belowMin,
          valorEmEstoque: formatBRL(ind.stock.totalValue),
          reservasAtivas: ind.stock.reservations,
        },
        compras: {
          abertas: ind.purchases.openCount,
          valorAberto: formatBRL(ind.purchases.openValue),
          aReceber: ind.purchases.receivableCount,
        },
        patrimonio: {
          total: ind.assets.total,
          emUso: ind.assets.inUse,
          disponiveis: ind.assets.available,
          valorAquisicao: formatBRL(ind.assets.totalValue),
        },
        manutencao: { vencidas: ind.maintenance.overdue, aVencerEm30Dias: ind.maintenance.upcoming30 },
        equipamentosDeClientes: { emCustodia: ind.clientEquipment.inHouse },
      });
    }

    if (name === "search_supply_items") {
      const query = typeof input.query === "string" ? input.query.trim() : "";
      if (query.length < 2) return "Informe um termo de busca com pelo menos 2 caracteres.";
      const items = await listSupplyItems(ctx.organizationId, query);
      if (items.length === 0) return "Nenhum item encontrado.";
      return JSON.stringify(
        items.slice(0, 10).map((i) => ({
          codigo: i.code,
          descricao: i.description,
          tipo: i.type,
          unidade: i.unit,
          categoria: i.category,
          precoVenda: i.salePrice == null ? null : formatBRL(i.salePrice),
          fornecedor: i.supplierName,
          ativo: i.active,
        })),
      );
    }

    if (name === "list_open_purchases") {
      const orders = await listPurchaseOrders(ctx.organizationId);
      const open = orders.filter((o) => PURCHASE_OPEN_STATUSES.includes(o.status));
      if (open.length === 0) return "Nenhuma ordem de compra em aberto.";
      return JSON.stringify(
        open.slice(0, 15).map((o) => ({
          codigo: o.code,
          fornecedor: o.supplierName,
          status: o.status,
          valor: formatBRL(o.total),
          itens: o.itemCount,
          previsaoEntrega: o.expectedAt,
        })),
      );
    }

    if (name === "list_maintenance_due") {
      const events = await listMaintenanceEvents(ctx.organizationId, { status: "SCHEDULED" });
      if (events.length === 0) return "Nenhuma manutenção ou calibração agendada.";
      return JSON.stringify(
        events.slice(0, 20).map((e) => ({
          ativo: e.assetName,
          tipo: e.type,
          dataPrevista: e.dueDate,
          vencida: e.overdue,
        })),
      );
    }

    return `Ferramenta desconhecida: ${name}`;
  } catch (e) {
    console.error(`[assistant] tool ${name} failed`, e);
    return "A ferramenta falhou ao executar. Tente novamente.";
  }
}
