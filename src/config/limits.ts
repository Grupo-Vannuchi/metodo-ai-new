/**
 * Global usage limits — one set for every organization. The old per-plan tiers
 * (STANDARD/PLUS/GOLD/ENTERPRISE) are gone: with modularity, what an org can do
 * is decided by the modules it installs (see src/config/modules.ts), not a plan.
 * These bound abuse/cost uniformly. `null` means unlimited.
 */
export const LIMITS: {
  /** Members (seats) per org. */
  seatLimit: number;
  /** Non-WhatsApp integration connections per org. `null` = unlimited. */
  connectionsLimit: number | null;
  /** Connected WhatsApp numbers per org (one per user). `null` = unlimited. The companies in
   * WHATSAPP_UNLIMITED_NUMBERS_ORG_IDS have none: read it through whatsappNumbersLimitFor
   * (src/lib/whatsapp/numbers-limit.ts), never this field directly. */
  whatsappNumbersLimit: number | null;
  /** Campaign dispatches per Brasília month (brasiliaMonthStart, src/lib/obras/dates.ts). */
  dispatchQuotaPerMonth: number;
  /** Mass e-mails (submenu E-mail) per Brasília month — separate from Campaigns. */
  emailBroadcastQuotaPerMonth: number;
  /** Estimated e-mails per 24 h through a personal Microsoft mailbox (Outlook.com). */
  microsoftDailyPersonal: number;
  /** Estimated recipients per 24 h through a Microsoft 365 mailbox. */
  microsoftDailyWork: number;
  /** Estimated e-mails per 24 h through a connected Gmail / Google Workspace account: personal Gmail. */
  googleDailyPersonal: number;
  /** Estimated e-mails per 24 h through a connected Gmail / Google Workspace account: Google Workspace. */
  googleDailyWork: number;
  /** E-mails per hour an SMTP account sends when the company didn't give its own figure. */
  smtpHourlyDefault: number;
  /** E-mails per 24 h an SMTP account sends when the company didn't give its own figure. */
  smtpDailyDefault: number;
  /** Highest hourly limit the SMTP form accepts (one e-mail every ~2.1 s, the mailbox pace). */
  smtpHourlyMax: number;
  /** Highest daily limit the SMTP form accepts. */
  smtpDailyMax: number;
  /** Prospecting leads per Brasília month. */
  prospectingQuotaPerMonth: number;
  /** Prospecting extraction jobs per Brasília month. */
  extractionsPerMonth: number;
  /** AI copilot uses per day (org-wide). */
  assistantDailyLimit: number;
  /** WhatsApp AI agent auto-replies per day (org-wide). */
  whatsappAgentDailyLimit: number;
  /** Companies (organizations) an account owner can have. */
  companiesPerAccount: number;
  /** Columns of the Tasks kanban per org. */
  taskBoardColumnsMax: number;
  /** RDO photos per org per Brasília month, removed ones included (a backstop against an upload loop or bug). */
  obraPhotosPerMonth: number;
  /** E-mails per hour the platform's own sender sends on an org's behalf (automations, AI assistant). */
  tenantEmailPerHour: number;
  /** The same, per 24 h (sliding window). */
  tenantEmailPerDay: number;
  /** Ceiling for those e-mails across ALL orgs per hour: protects the sender itself (every new account brings a new org). */
  tenantEmailAllPerHour: number;
  /** The same ceiling, per 24 h. */
  tenantEmailAllPerDay: number;
} = {
  seatLimit: 25,
  connectionsLimit: null,
  whatsappNumbersLimit: 10,
  dispatchQuotaPerMonth: 50_000,
  emailBroadcastQuotaPerMonth: 50_000,
  microsoftDailyPersonal: 300,
  microsoftDailyWork: 10_000,
  googleDailyPersonal: 500,
  googleDailyWork: 2_000,
  smtpHourlyDefault: 100,
  smtpDailyDefault: 500,
  smtpHourlyMax: 1_700,
  smtpDailyMax: 10_000,
  prospectingQuotaPerMonth: 10_000,
  extractionsPerMonth: 500,
  assistantDailyLimit: 750,
  whatsappAgentDailyLimit: 2_000,
  companiesPerAccount: 5,
  taskBoardColumnsMax: 20,
  obraPhotosPerMonth: 3_000,
  tenantEmailPerHour: 50,
  tenantEmailPerDay: 300,
  tenantEmailAllPerHour: 200,
  tenantEmailAllPerDay: 1_000,
};
