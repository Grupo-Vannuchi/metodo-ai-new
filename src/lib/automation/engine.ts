import "server-only";
import { tenantDb } from "@/lib/tenant-db";
import { orgHasFeature } from "@/lib/queries/modules";
import { getChannelAdapter } from "@/lib/integrations/channels";
import { loadEvoCredsById } from "@/lib/integrations/evolution-creds";
import { parseActions, parseConfig, type RuleAction } from "@/lib/automation/types";
import { sendTenantEmail } from "@/lib/email/tenant-send";
import { safeFetch } from "@/lib/net/safe-fetch";
import { addDays, brasiliaDay, dayToDate } from "@/lib/obras/dates";

/**
 * The automation engine: given a CRM event, run every enabled rule that matches.
 *
 * Rules run right after the triggering action commits, but this NEVER throws
 * into that caller — a broken rule must not stop a card from moving or a deal
 * from being won. Each action is also isolated, so one failure doesn't skip the
 * rest. WhatsApp sends are best-effort (fire and log).
 */

export type AutomationEvent =
  | { type: "opportunity_created"; opportunityId: string }
  | { type: "stage_entered"; opportunityId: string; stageId: string }
  | { type: "opportunity_won"; opportunityId: string }
  | { type: "opportunity_lost"; opportunityId: string }
  | { type: "opportunity_reopened"; opportunityId: string }
  | { type: "proposal_accepted"; opportunityId: string }
  | { type: "task_completed"; opportunityId: string };

type Db = ReturnType<typeof tenantDb>;
type Opp = {
  id: string;
  title: string;
  value: unknown;
  ownerId: string | null;
  contactId: string | null;
  companyId: string | null;
  contact: { name: string; phone: string | null; email: string | null; optedOut: boolean } | null;
};

export async function runAutomations(
  organizationId: string,
  event: AutomationEvent,
  actorName: string,
): Promise<void> {
  try {
    const db = tenantDb(organizationId);
    const rules = await db.automationRule.findMany({
      where: {
        enabled: true,
        trigger: event.type,
        ...(event.type === "stage_entered" ? { triggerStageId: event.stageId } : {}),
      },
      select: { id: true, actions: true, config: true },
    });
    if (rules.length === 0) return;

    const opp = await loadOpp(db, event.opportunityId);
    if (!opp) return;
    const oppValue = Number(opp.value ?? 0);

    for (const rule of rules) {
      // Condition: value range.
      const cfg = parseConfig(rule.config);
      if (cfg.minValue !== undefined && oppValue < cfg.minValue) continue;
      if (cfg.maxValue !== undefined && oppValue > cfg.maxValue) continue;

      await runEach(db, organizationId, opp, parseActions(rule.actions), actorName, rule.id);
    }
  } catch (e) {
    console.error("[automation] runAutomations failed", e);
  }
}

/** Run a rule's remaining actions against an opportunity it just created (the
 *  WhatsApp flow). Same isolation guarantees as runAutomations: never throws. */
export async function runActionsForOpportunity(
  organizationId: string,
  opportunityId: string,
  actions: RuleAction[],
  actorName: string,
  ruleId: string,
): Promise<void> {
  try {
    const db = tenantDb(organizationId);
    const opp = await loadOpp(db, opportunityId);
    if (!opp) return;
    await runEach(db, organizationId, opp, actions, actorName, ruleId);
  } catch (e) {
    console.error("[automation] runActionsForOpportunity failed", e);
  }
}

async function loadOpp(db: Db, opportunityId: string): Promise<Opp | null> {
  return (await db.opportunity.findFirst({
    where: { id: opportunityId },
    select: {
      id: true,
      title: true,
      value: true,
      ownerId: true,
      contactId: true,
      companyId: true,
      contact: { select: { name: true, phone: true, email: true, optedOut: true } },
    },
  })) as Opp | null;
}

async function runEach(
  db: Db,
  organizationId: string,
  opp: Opp,
  actions: RuleAction[],
  actorName: string,
  ruleId: string,
): Promise<void> {
  for (const action of actions) {
    try {
      await runAction(db, organizationId, opp, action, actorName);
    } catch (e) {
      console.error("[automation] action failed", ruleId, action.type, e);
    }
  }
}

async function runAction(
  db: Db,
  organizationId: string,
  opp: Opp,
  action: RuleAction,
  actorName: string,
): Promise<void> {
  if (action.type === "create_task") {
    const dueDate =
      action.dueInDays !== undefined ? new Date(Date.now() + action.dueInDays * 86_400_000) : null;
    await db.task.create({
      data: {
        organizationId,
        title: action.title || "Tarefa",
        description: action.description || null,
        priority: (action.priority ?? "MEDIUM") as never,
        dueDate,
        opportunityId: opp.id,
        contactId: opp.contactId,
        assignedToId: opp.ownerId,
      },
    });
    return;
  }

  if (action.type === "notify_owner") {
    if (!opp.ownerId) return;
    await db.notification.create({
      data: {
        organizationId,
        userId: opp.ownerId,
        type: "AUTOMATION",
        data: { title: opp.title, actor: actorName, message: action.message ?? null },
        link: `/app/crm/${opp.id}`,
      },
    });
    return;
  }

  if (action.type === "move_stage") {
    const stage = await db.stage.findFirst({ where: { id: action.stageId }, select: { id: true, pipelineId: true } });
    if (!stage) return;
    const order = await db.opportunity.count({ where: { stageId: stage.id } });
    await db.opportunity.updateMany({ where: { id: opp.id }, data: { stageId: stage.id, pipelineId: stage.pipelineId, order } });
    return;
  }

  if (action.type === "set_owner") {
    const member = await db.$queryRaw<{ userId: string }[]>`
      SELECT "userId" FROM memberships WHERE "organizationId" = ${organizationId} AND "userId" = ${action.userId} LIMIT 1`;
    if (!member[0]) return;
    await db.opportunity.updateMany({ where: { id: opp.id }, data: { ownerId: action.userId } });
    if (action.userId !== opp.ownerId) {
      await db.notification.create({
        data: {
          organizationId,
          userId: action.userId,
          type: "OPP_ASSIGNED",
          data: { actor: actorName, title: opp.title },
          link: `/app/crm/${opp.id}`,
        },
      });
    }
    return;
  }

  if (action.type === "send_whatsapp") {
    const phone = opp.contact?.phone;
    if (!phone || !action.templateId) return;
    // An opted-out contact (LGPD) gets no automated WhatsApp, as campaigns and the automations' e-mail already do.
    if (opp.contact?.optedOut) {
      console.warn("[automation] send_whatsapp skipped: opted_out");
      return;
    }
    const tpl = await db.messageTemplate.findFirst({
      where: { id: action.templateId },
      select: { body: true },
    });
    if (!tpl) return;

    const name = opp.contact?.name ?? "";
    const first = name.trim().split(/\s+/)[0] ?? "";
    const body = tpl.body
      .replace(/\{\s*(nome|name)\s*\}/gi, name)
      .replace(/\{\s*(primeiro[_ ]?nome|first[_ ]?name)\s*\}/gi, first);

    // Send from an active WhatsApp connection — the owner's if they have one,
    // else any active org connection.
    const conn =
      (opp.ownerId
        ? await db.integrationConnection.findFirst({
            where: { provider: "EVOLUTION", status: "ACTIVE", ownerId: opp.ownerId },
            select: { id: true },
          })
        : null) ??
      (await db.integrationConnection.findFirst({
        where: { provider: "EVOLUTION", status: "ACTIVE" },
        select: { id: true },
      }));
    if (!conn) return;

    const creds = await loadEvoCredsById(conn.id);
    if (!creds) return;
    await getChannelAdapter("WHATSAPP_EVOLUTION").send(creds, { to: phone, body });
    return;
  }

  if (action.type === "notify_user") {
    if (!(await isMember(db, organizationId, action.userId))) return;
    await notify(db, organizationId, action.userId, opp, actorName, action.message);
    return;
  }

  if (action.type === "send_email") {
    const to = opp.contact?.email;
    if (!to) return;
    // Through the platform's sender on the company's behalf: escaped, limited per company, and never to a
    // suppressed address or an opted-out contact (src/lib/email/tenant-send.ts).
    const res = await sendTenantEmail(organizationId, { to, subject: render(action.subject, opp), text: render(action.body, opp) });
    if (!res.ok) console.warn("[automation] send_email skipped:", res.error);
    return;
  }

  if (action.type === "set_expected_close") {
    await db.opportunity.updateMany({
      where: { id: opp.id },
      // A day (UTC midnight), counted from today in Brasília, like the opportunity form stores it.
      data: { expectedCloseDate: dayToDate(addDays(brasiliaDay(), Math.trunc(action.inDays))) },
    });
    return;
  }

  if (action.type === "add_tag") {
    if (!opp.contactId) return;
    const c = await db.contact.findFirst({ where: { id: opp.contactId }, select: { tags: true } });
    if (!c || c.tags.includes(action.tag)) return;
    await db.contact.updateMany({ where: { id: opp.contactId }, data: { tags: [...c.tags, action.tag] } });
    return;
  }

  if (action.type === "create_finance_entry") {
    // Skip when the org doesn't have the Financeiro module — no orphan entries.
    if (!(await orgHasFeature(organizationId, "finance"))) return;
    const amount = action.useOppValue === false && action.amount !== undefined ? action.amount : Number(opp.value ?? 0);
    if (!(amount > 0)) return;
    await db.financeEntry.create({
      data: {
        organizationId,
        type: "INCOME",
        description: action.description || opp.title,
        amount,
        // A day (UTC midnight), counted from today in Brasília, like the entry form stores it.
        dueDate: dayToDate(addDays(brasiliaDay(), Math.trunc(action.dueInDays ?? 0))),
        contactId: opp.contactId,
        companyId: opp.companyId,
        opportunityId: opp.id,
      },
    });
    return;
  }

  if (action.type === "webhook") {
    // An address a member typed: safeFetch never dials the platform's network, on every hop. Redirects are
    // followed as fetch did (a typed http:// answering 301 to https:// is common), each one checked again.
    // The answer is not read (only drained, up to a small cap); a failure goes to the log without the URL,
    // which may carry a token.
    const res = await safeFetch(action.url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        opportunityId: opp.id,
        title: opp.title,
        value: Number(opp.value ?? 0),
        contact: opp.contact ? { name: opp.contact.name, phone: opp.contact.phone, email: opp.contact.email } : null,
      }),
      timeoutMs: 8000,
      maxBytes: 64 * 1024,
      maxRedirects: 3,
    });
    await res.arrayBuffer().catch(() => undefined);
    if (!res.ok) console.warn("[automation] webhook status:", res.status);
    return;
  }
}

/** Confirm a user belongs to the org. */
async function isMember(db: Db, organizationId: string, userId: string): Promise<boolean> {
  const rows = await db.$queryRaw<{ userId: string }[]>`
    SELECT "userId" FROM memberships WHERE "organizationId" = ${organizationId} AND "userId" = ${userId} LIMIT 1`;
  return Boolean(rows[0]);
}

async function notify(db: Db, organizationId: string, userId: string, opp: Opp, actorName: string, message?: string) {
  await db.notification.create({
    data: {
      organizationId,
      userId,
      type: "AUTOMATION",
      data: { title: opp.title, actor: actorName, message: message ?? null },
      link: `/app/crm/${opp.id}`,
    },
  });
}

/** Fill {nome}/{primeiro_nome}/{titulo} against the opportunity's contact. */
function render(text: string, opp: Opp): string {
  const name = opp.contact?.name ?? "";
  const first = name.trim().split(/\s+/)[0] ?? "";
  return text
    .replace(/\{\s*(nome|name)\s*\}/gi, name)
    .replace(/\{\s*(primeiro[_ ]?nome|first[_ ]?name)\s*\}/gi, first)
    .replace(/\{\s*(titulo|title)\s*\}/gi, opp.title);
}
