/**
 * ─────────────────────────────────────────────────────────────────────────
 *  AUDIT TRAIL — the actions and entities we record
 * ─────────────────────────────────────────────────────────────────────────
 * Single source of truth. `audit()` only accepts these keys, and each one has a
 * human label under `audit.actions.*` / `audit.entities.*` in the messages — so
 * a new action can't ship without a label (the typecheck fails first).
 *
 * The stored rows are historical: a log written before a key was renamed may no
 * longer be in these lists. The screen falls back to showing the raw code, which
 * is why the narrowing helpers below return null instead of throwing.
 */

export const AUDIT_ACTIONS = [
  "access_template.created",
  "access_template.updated",
  "access_template.deleted",
  "campaign.created",
  "campaign.updated",
  "campaign.started",
  "email_broadcast.started",
  "email_sender.connected",
  "email_sender.replaced",
  "email_sender.disconnected",
  "email_sender.replied",
  "connection.created",
  "connection.updated",
  "connection.deleted",
  "extraction.started",
  "extraction.imported",
  "extraction.toFunnel",
  "contacts.toFunnel",
  "finance.entry.created",
  "finance.entry.updated",
  "finance.entry.deleted",
  "finance.entry.settled",
  "finance.entry.reopened",
  "obra_contract.created",
  "obra_contract.updated",
  "obra_contract.deleted",
  "obra_contract.posted",
  "member.invited",
  "member.invite_revoked",
  "member.removed",
  "member.left",
  "member.role_changed",
  "member.template_set",
  "task.created",
  "task.updated",
  "task.deleted",
  "task_board.entrance_changed",
  "task_board.column_deleted",
  "whatsapp_group_add.started",
  "whatsapp_group_add.paused",
  "whatsapp_group_add.resumed",
  "whatsapp_group_add.canceled",
  "assistant.task_created",
  "assistant.opportunity_created",
  "assistant.opportunity_moved",
  "assistant.opportunity_updated",
  "assistant.finance_created",
  "assistant.whatsapp_sent",
  "assistant.email_sent",
  "assistant.automation_created",
  "assistant.contact_tagged",
  "assistant.team_message_sent",
  "assistant.proposal_scope",
  "whatsapp_cloud.connected",
  "whatsapp_cloud.token_updated",
  "whatsapp_cloud.disconnected",
  "whatsapp_cloud.removed",
] as const;

export const AUDIT_ENTITIES = [
  "AccessTemplate",
  "Campaign",
  "EmailBroadcast",
  "EmailSenderAccount",
  "ExtractionJob",
  "FinanceEntry",
  "ObraContract",
  "IntegrationConnection",
  "Invitation",
  "Membership",
  "Task",
  "TaskBoardColumn",
  "WhatsappGroupAddRun",
  "Opportunity",
  "Proposal",
  "AutomationRule",
  "TeamChat",
  "companies",
  "contacts",
  "WhatsappCloudNumber",
] as const;

export type AuditAction = (typeof AUDIT_ACTIONS)[number];
export type AuditEntity = (typeof AUDIT_ENTITIES)[number];

/** Narrow a stored action to a known key (null = legacy/unknown code). */
export function toAuditAction(value: string): AuditAction | null {
  return (AUDIT_ACTIONS as readonly string[]).includes(value) ? (value as AuditAction) : null;
}

/** Narrow a stored entity to a known key (null = legacy/unknown code). */
export function toAuditEntity(value: string): AuditEntity | null {
  return (AUDIT_ENTITIES as readonly string[]).includes(value) ? (value as AuditEntity) : null;
}
