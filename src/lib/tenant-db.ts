import "server-only";
import { prisma } from "@/lib/prisma";

/**
 * Tenant-scoped Prisma client (the isolation safety net — PLANO.md §5).
 *
 * Wraps the shared client in a query extension that, for CRM/business models,
 * automatically:
 *   - injects `organizationId` into `data` on create / createMany;
 *   - injects `organizationId` into `where` on list/bulk/aggregate ops.
 *
 * It does NOT auto-scope `findUnique` / `update` / `delete` / `upsert` (those
 * take a *unique* selector where injecting org is invalid). The DAL must use
 * `findFirst` + `updateMany` / `deleteMany` with an explicit `{ id }` filter for
 * by-id work so the extension can add the tenant constraint. This is a backstop,
 * not a replacement for the DAL passing `organizationId` — defence in depth.
 */
const TENANT_MODELS = new Set<string>([
  "AccessTemplate",
  "OrganizationModule",
  "Company",
  "CompanyFolder",
  "Contact",
  "ContactFolder",
  "ContactFolderLink",
  "Pipeline",
  "SavedView",
  "Stage",
  "Opportunity",
  "ProductService",
  "IntegrationConnection",
  "WebhookEndpoint",
  "MessageTemplate",
  "Campaign",
  "CampaignRecipient",
  "AuditLog",
  "ExtractionJob",
  "ExtractedLead",
  "Goal",
  "AutomationRule",
  "AutomationSession",
  "Conversation",
  "ConversationFolder",
  "Message",
  "FinanceEntry",
  "Task",
  "TaskChecklistItem",
  "TaskBoardColumn",
  "TaskAttachment",
  "Notification",
  "TeamChat",
  "TeamChatParticipant",
  "TeamChatMessage",
  "TeamChatFolder",
  "FeedPost",
  "FeedPostAttachment",
  "FeedMention",
  "FeedReaction",
  "FeedComment",
  "FeedPollOption",
  "FeedPollVote",
  "PinnedItem",
  "OpportunityAttachment",
  "Proposal",
  "ProposalItem",
  "ProposalAttachment",
  "ProposalTemplate",
  "ProposalTemplateItem",
  "Department",
  "JobRole",
  "Employee",
  "EmployeeDocument",
  "Obra",
  "ObraFile",
  "Rdo",
  "RdoLabor",
  "RdoEquipment",
  "StatusTransition",
  "ObraOccurrence",
  "PayrollRun",
  "PayrollItem",
  "PayrollLine",
  "TimeOff",
  "AssistantThread",
  "AssistantMessage",
  "Supplier",
  "SupplyItem",
  "SupplyCategory",
  "SupplyUnit",
  "Warehouse",
  "StockMovement",
  "StockReservation",
  "PurchaseOrder",
  "PurchaseOrderItem",
  "Asset",
  "MaintenanceEvent",
  "ServiceTicket",
  "WhatsappAgent",
  "WhatsappCloudNumber",
  "WhatsappCloudConversation",
  "WhatsappCloudMessage",
  "WhatsappCloudTemplate",
  "WhatsappCloudCampaign",
  "EmailBroadcast",
  "EmailBroadcastRecipient",
  "EmailSuppression",
  "EmailSenderDomain",
  "EmailSignature",
  "EmailSenderAccount",
  "WhatsappGroupAddRun",
  "WhatsappGroupAddItem",
]);

const WHERE_OPS = new Set<string>([
  "findMany",
  "findFirst",
  "findFirstOrThrow",
  "count",
  "aggregate",
  "groupBy",
  "updateMany",
  "deleteMany",
]);

export function tenantDb(organizationId: string) {
  return prisma.$extends({
    query: {
      $allModels: {
        async $allOperations({ model, operation, args, query }) {
          if (!TENANT_MODELS.has(model)) return query(args);

          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const a = args as any;

          if (operation === "create") {
            a.data = { ...a.data, organizationId };
          } else if (operation === "createMany") {
            a.data = Array.isArray(a.data)
              ? a.data.map((d: unknown) => ({
                  ...(d as Record<string, unknown>),
                  organizationId,
                }))
              : { ...a.data, organizationId };
          } else if (WHERE_OPS.has(operation)) {
            a.where = { ...a.where, organizationId };
          }

          return query(a);
        },
      },
    },
  });
}

export type TenantDb = ReturnType<typeof tenantDb>;
