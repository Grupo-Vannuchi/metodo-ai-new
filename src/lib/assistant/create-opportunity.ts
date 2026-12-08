import "server-only";
import type { OrgContext } from "@/lib/tenant";
import { tenantDb } from "@/lib/tenant-db";
import { canUseScreen } from "@/lib/access";
import { audit } from "@/lib/audit";
import { formatBRL } from "@/lib/money";
import { memberName } from "@/lib/queries/organizations";
import { createOpportunityFor, type CreateOpportunityResult } from "@/lib/crm/create-opportunity";
import { parseOpportunityArgs } from "@/lib/assistant/opportunity-args";

/**
 * The copilot's `create_opportunity`: the confirmation card (with names, read from this company) and the executor,
 * which runs only after the user's click (/api/assistant/execute). That route accepts any write tool with the
 * client's args, so the executor is the real barrier: it checks the CRM screen and module itself and creates in
 * strict mode (a company, contact or owner not in this company refuses the creation).
 */

const NOT_FOUND = "(não encontrado nesta empresa)";
const NO_CRM = "Você não tem acesso ao CRM.";

const REFUSED: Record<Extract<CreateOpportunityResult, { ok: false }>["error"], string> = {
  stage: "Etapa não encontrada nesta empresa.",
  company: "Empresa não encontrada no CRM desta empresa.",
  contact: "Contato não encontrado no CRM desta empresa.",
  owner: "O responsável não é membro desta empresa.",
};

/** AAAA-MM-DD → DD/MM/AAAA. */
const brDay = (iso: string) => iso.split("-").reverse().join("/");

/** The card the user confirms: every id shown by its name in this company, so a wrong id is visible before saving. */
export async function describeCreateOpportunity(ctx: OrgContext, args: Record<string, unknown>): Promise<string> {
  if (!canUseScreen(ctx, "crm")) return `Criar oportunidade: ${NO_CRM}`;
  const parsed = parseOpportunityArgs(args);
  if (!parsed.ok) return `Criar oportunidade: não vai dar certo. ${parsed.message}`;
  const d = parsed.data;
  const db = tenantDb(ctx.organizationId);
  // The owner the creation will really use (a MEMBER is always the owner; nobody given = the user).
  const ownerId = ctx.role === "MEMBER" ? ctx.userId : d.ownerId || ctx.userId;
  const [stage, company, contact, owner] = await Promise.all([
    db.stage.findFirst({ where: { id: d.stageId }, select: { name: true, pipeline: { select: { name: true } } } }),
    d.companyId ? db.company.findFirst({ where: { id: d.companyId }, select: { name: true } }) : null,
    d.contactId ? db.contact.findFirst({ where: { id: d.contactId }, select: { name: true } }) : null,
    memberName(ctx.organizationId, ownerId),
  ]);
  const lines = [
    `Criar oportunidade: "${d.title}"`,
    `Funil › Etapa: ${stage ? `${stage.pipeline.name} › ${stage.name}` : NOT_FOUND}`,
    `Valor: ${formatBRL(d.value)}`,
  ];
  if (d.companyId) lines.push(`Empresa: ${company?.name ?? NOT_FOUND}`);
  if (d.contactId) lines.push(`Contato: ${contact?.name ?? NOT_FOUND}`);
  lines.push(`Responsável: ${owner ? (ownerId === ctx.userId ? `${owner} (você)` : owner) : NOT_FOUND}`);
  if (d.expectedCloseDate) lines.push(`Previsão de fechamento: ${brDay(d.expectedCloseDate)}`);
  if (d.notes) lines.push(`Notas: ${d.notes}`);
  return lines.join("\n");
}

/** Create the confirmed opportunity. Audited; the message carries the new code. */
export async function createOpportunityFromAssistant(
  ctx: OrgContext,
  args: Record<string, unknown>,
): Promise<{ ok: boolean; message: string }> {
  if (!canUseScreen(ctx, "crm")) return { ok: false, message: NO_CRM };
  const parsed = parseOpportunityArgs(args);
  if (!parsed.ok) return { ok: false, message: parsed.message };
  const created = await createOpportunityFor(ctx, parsed.data, { strict: true });
  if (!created.ok) return { ok: false, message: REFUSED[created.error] };
  await audit(ctx, {
    action: "assistant.opportunity_created",
    entity: "Opportunity",
    entityId: created.id,
    meta: { code: created.code },
  });
  return { ok: true, message: `Oportunidade ${created.code} "${created.title}" criada.` };
}
