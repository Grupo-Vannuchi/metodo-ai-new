import { z } from "zod";

/**
 * Centralised, validated access to environment variables.
 *
 * Importing `env` anywhere guarantees the required variables exist and have the
 * right shape — the process fails fast at boot instead of throwing deep inside a
 * request. Only `NEXT_PUBLIC_*` values are safe to read in the browser; the rest
 * are server-only and must never be imported into a Client Component.
 *
 * Later phases extend this schema (QStash/Redis in P4, integration keys in
 * P5/P6). Add a field here the moment code starts reading it — never read
 * `process.env.X` directly.
 */
const serverSchema = z.object({
  DATABASE_URL: z.string().url("DATABASE_URL must be a valid connection string"),
  // Direct (non-pooled) connection for Prisma Migrate. Only used by the Prisma
  // CLI, not at runtime — optional so the app still boots without it.
  DIRECT_URL: z
    .string()
    .url("DIRECT_URL must be a valid connection string")
    .optional(),
  SESSION_SECRET: z
    .string()
    .min(32, "SESSION_SECRET must be at least 32 characters for HS256 signing"),
  // AES-256-GCM key for encrypting integration credentials. 32 bytes as 64 hex.
  INTEGRATION_ENC_KEY: z
    .string()
    .regex(/^[0-9a-fA-F]{64}$/, "INTEGRATION_ENC_KEY must be 64 hex chars (32 bytes)"),
  // Background jobs (Upstash QStash) — optional until campaign dispatch runs.
  QSTASH_TOKEN: z.string().optional(),
  // Region endpoint for the QStash account (e.g. https://qstash-us-east-1
  // .upstash.io). Required when the account isn't in the SDK's default region.
  QSTASH_URL: z.string().url().optional(),
  QSTASH_CURRENT_SIGNING_KEY: z.string().optional(),
  QSTASH_NEXT_SIGNING_KEY: z.string().optional(),
  // Object storage (Vercel Blob) — optional until inbox media storage runs.
  BLOB_READ_WRITE_TOKEN: z.string().optional(),
  // Object storage (Supabase Storage) — production media backend on Hostinger.
  SUPABASE_URL: z.string().url().optional(),
  SUPABASE_SERVICE_ROLE_KEY: z.string().optional(),
  // Secret guarding the /api/cron/* endpoints (sent as `Authorization: Bearer`).
  CRON_SECRET: z
    .string()
    .min(32, "CRON_SECRET must be at least 32 characters")
    .optional(),
  // Key of the read-only MCP server (/api/mcp): `Authorization: Bearer` or the last path segment.
  // No min length here on purpose: a key under 32 chars just closes the MCP (keysMatch in
  // src/lib/mcp/core.ts), instead of failing validation and taking the whole site down.
  MCP_API_KEY: z.string().optional(),
  // Transactional email (Resend, platform key) — verification, invites, reset.
  // Optional so the app boots without it; `sendEmail` no-ops with a warning.
  RESEND_API_KEY: z.string().optional(),
  // Verified sender, e.g. `MétodoAI <nao-responda@metodotia.com>`.
  EMAIL_FROM: z.string().optional(),
  // Signing secret of the platform's Resend webhook (dashboard → Webhooks →
  // https://<site>/api/email/webhook). Optional: without it the mass e-mail
  // still sends, but delivery statuses stay "Sent".
  RESEND_WEBHOOK_SECRET: z.string().optional(),
  // Social sign-in. Each provider is independent: the button only shows up once
  // its id + secret are present, so you can enable them one at a time. The
  // redirect URI to register is `${NEXT_PUBLIC_SITE_URL}/api/auth/<provider>/callback`.
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  MICROSOFT_CLIENT_ID: z.string().optional(),
  MICROSOFT_CLIENT_SECRET: z.string().optional(),
  // Entra tenant: "common" (work/school + personal), "organizations" (work only),
  // or a specific tenant id. Defaults to "common".
  MICROSOFT_TENANT_ID: z.string().optional(),
  // Mass e-mail through the company's own Microsoft mailbox (spec 2026-10-15):
  // the "MetodoIA" Entra app (any tenant + personal accounts), delegated
  // Mail.Send + Mail.ReadWrite. Separate from the sign-in app above. Optional:
  // without both, the "Pela conta Microsoft" option doesn't show up.
  MICROSOFT_MAIL_CLIENT_ID: z.string().optional(),
  MICROSOFT_MAIL_CLIENT_SECRET: z.string().optional(),
  // Mass e-mail through the company's own Google account (spec 2026-10-19):
  // a Google Cloud project separate from the sign-in one above, with the
  // gmail.send scope. PILOT_ORG_IDS (comma-separated organization ids) keeps the
  // option to those companies until Google approves the app; empty = everyone.
  GOOGLE_MAIL_CLIENT_ID: z.string().optional(),
  GOOGLE_MAIL_CLIENT_SECRET: z.string().optional(),
  GOOGLE_MAIL_PILOT_ORG_IDS: z.string().optional(),
  LINKEDIN_CLIENT_ID: z.string().optional(),
  LINKEDIN_CLIENT_SECRET: z.string().optional(),
  // Platform WhatsApp (Evolution API) — one shared server used by every tenant,
  // with a unique per-user instance. Lets users connect via QR without their own
  // keys. Optional so the app boots without it; the one-click flow no-ops.
  EVOLUTION_API_URL: z.string().url().optional(),
  EVOLUTION_API_KEY: z.string().optional(),
  // Legacy single default instance (pre-multi-user); no longer required.
  EVOLUTION_INSTANCE: z.string().optional(),
  // WhatsApp Cloud API direto na Meta — tela "Conversas (Oficial)". O App Secret
  // confere a assinatura do webhook (X-Hub-Signature-256) e o verify token
  // responde ao GET de verificação. Opcionais: sem eles o webhook recusa tudo
  // (fail-closed). Ver docs/superpowers/specs/2026-09-28-whatsapp-cloud-inbox-design.md.
  META_APP_SECRET: z.string().optional(),
  META_WEBHOOK_VERIFY_TOKEN: z.string().optional(),
  // Versão da Graph API (ex.: "v26.0"). Validada no uso (graph.ts) e não aqui,
  // para um valor vazio no hPanel não derrubar o boot.
  META_GRAPH_VERSION: z.string().optional(),
  // Ids de Organization liberados para a tela oficial durante o piloto,
  // separados por vírgula. Vazio = ninguém vê.
  WHATSAPP_CLOUD_ORG_IDS: z.string().optional(),
  // Outside production, the only numbers (or group JIDs) a WhatsApp message may
  // go to, comma-separated. Unset or empty = nothing goes out. Ignored in
  // production. Guard: src/lib/whatsapp/dev-guard.ts.
  WHATSAPP_DEV_ALLOWED_NUMBERS: z.string().optional(),
  // Organization ids, comma-separated, that see "Adicionar a grupo do WhatsApp" while it is a pilot. Unset or empty =
  // no organization (the opposite of GOOGLE_MAIL_PILOT_ORG_IDS). Gate: src/lib/whatsapp/group-add/pilot.ts.
  WHATSAPP_GROUP_ADD_ORG_IDS: z.string().optional(),
  // Organization ids, comma-separated, with NO limit of connected WhatsApp numbers (the Vannuchi group). Every other
  // company keeps LIMITS.whatsappNumbersLimit. Unset or empty = nobody. Reader: src/lib/whatsapp/numbers-limit.ts.
  WHATSAPP_UNLIMITED_NUMBERS_ORG_IDS: z.string().optional(),
  // Organization ids, comma-separated, that see and may install the modules still being built (`preview: true` in
  // src/config/modules.ts; today, Obras): the group's own companies. Unset or empty = nobody. Reader:
  // src/lib/modules/preview.ts.
  PREVIEW_MODULES_ORG_IDS: z.string().optional(),
  // Platform Google Places key (prospecting) — a single shared key so tenants
  // don't have to bring their own. Falls back to a per-tenant key when unset.
  GOOGLE_PLACES_API_KEY: z.string().optional(),
  // Cache / rate-limit (Upstash Redis) — optional until dispatch throttling runs.
  UPSTASH_REDIS_REST_URL: z.string().url().optional(),
  UPSTASH_REDIS_REST_TOKEN: z.string().optional(),
  // AI copilot (Anthropic Claude). Server-only. Optional so the app boots
  // without it; the assistant endpoint reports "not configured" and the widget
  // stays dormant until the key is present.
  ANTHROPIC_API_KEY: z.string().optional(),
  // Override the assistant model (defaults to a strong Opus model in code). Set
  // e.g. ASSISTANT_MODEL=claude-sonnet-5 to trade some quality for cost/latency
  // on a high-volume chat copilot.
  ASSISTANT_MODEL: z.string().optional(),
  // Image generation for the copilot (OpenAI gpt-image-1). Server-only, optional
  // — the generate_image tool only appears when this is set.
  OPENAI_API_KEY: z.string().optional(),
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
});

const clientSchema = z.object({
  NEXT_PUBLIC_SITE_URL: z
    .string()
    .url("NEXT_PUBLIC_SITE_URL must be an absolute URL")
    .default("http://localhost:3000"),
});

function formatErrors(error: z.ZodError): string {
  return error.issues
    .map((issue) => `  - ${issue.path.join(".") || "(root)"}: ${issue.message}`)
    .join("\n");
}

const isServer = typeof window === "undefined";

function parseServerEnv(): z.infer<typeof serverSchema> {
  const parsed = serverSchema.safeParse(process.env);
  if (!parsed.success) {
    // `next build` (page-data collection) imports this module before the host
    // injects runtime env vars — Hostinger provides them only at runtime. Don't
    // fail the build; the real validation runs when the server boots (NEXT_PHASE
    // is unset then). SKIP_ENV_VALIDATION is an explicit manual escape hatch.
    if (
      process.env.NEXT_PHASE === "phase-production-build" ||
      process.env.SKIP_ENV_VALIDATION === "1"
    ) {
      return process.env as unknown as z.infer<typeof serverSchema>;
    }
    throw new Error(
      `Invalid server environment variables:\n${formatErrors(parsed.error)}`,
    );
  }
  return parsed.data;
}

function parseClientEnv() {
  // NEXT_PUBLIC_* values are statically inlined by Next, so reference them directly.
  const parsed = clientSchema.safeParse({
    NEXT_PUBLIC_SITE_URL: process.env.NEXT_PUBLIC_SITE_URL,
  });
  if (!parsed.success) {
    throw new Error(
      `Invalid public environment variables:\n${formatErrors(parsed.error)}`,
    );
  }
  return parsed.data;
}

const clientEnv = parseClientEnv();

/**
 * Server env is only validated on the server. On the client the server fields
 * are left undefined (and must never be accessed there).
 */
export const env = {
  ...clientEnv,
  ...(isServer ? parseServerEnv() : ({} as ReturnType<typeof parseServerEnv>)),
};
