"use server";

import { revalidatePath } from "next/cache";
import { randomBytes } from "crypto";
import { prisma } from "@/lib/prisma";
import { getOrgContext } from "@/lib/tenant";
import { whatsappNumbersLimitFor } from "@/lib/whatsapp/numbers-limit";
import { countWhatsappConnections } from "@/lib/queries/connections";
import { canUseScreen } from "@/lib/access";
import { tenantDb } from "@/lib/tenant-db";
import { decryptCredentials, encryptCredentials } from "@/lib/integrations/crypto";
import { resolveEvoCreds } from "@/lib/integrations/evolution-creds";
import { canManageConnection, ownsConnection } from "@/lib/integrations/connection-access";
import {
  createInstance,
  connect,
  connectionState,
  setWebhook,
  logout,
  deleteInstance,
  type EvoCreds,
  type EvoState,
} from "@/lib/integrations/evolution-client";
import { env } from "@/lib/env";

function webhookUrl(connectionId: string, token: string): string {
  return `${env.NEXT_PUBLIC_SITE_URL}/api/webhooks/evolution/${connectionId}/${token}`;
}

/**
 * Ensure the connection has a stable per-connection webhook token (stored in
 * `meta.webhookToken`) so the inbound webhook can authenticate and resolve the
 * tenant. Returns the token.
 */
async function ensureWebhookToken(connectionId: string): Promise<string> {
  const conn = await prisma.integrationConnection.findUnique({
    where: { id: connectionId },
    select: { meta: true },
  });
  const existing = (conn?.meta as { webhookToken?: string } | null)?.webhookToken;
  if (existing) return existing;

  const token = randomBytes(24).toString("hex");
  const meta = { ...((conn?.meta as Record<string, unknown> | null) ?? {}), webhookToken: token };
  await prisma.integrationConnection.update({
    where: { id: connectionId },
    data: { meta },
  });
  return token;
}

/** Load + decrypt an EVOLUTION connection's credentials, scoped to the org.
 * Platform connections resolve the base URL + key from env (see resolveEvoCreds). */
async function loadEvoCreds(
  organizationId: string,
  id: string,
): Promise<EvoCreds | null> {
  const db = tenantDb(organizationId);
  const conn = await db.integrationConnection.findFirst({
    where: { id, provider: "EVOLUTION" },
    select: { credentialsEnc: true },
  });
  if (!conn) return null;
  try {
    return resolveEvoCreds(decryptCredentials(conn.credentialsEnc));
  } catch {
    return null;
  }
}

export type ProvisionResult =
  | { ok: true; connectionId: string; qrBase64?: string; pairingCode?: string }
  | { ok: false; error: string };

/**
 * One-click "Connect WhatsApp": using the shared platform Evolution server, get
 * (or create) the current user's own WhatsApp connection — a unique instance
 * owned by them — then create the instance, wire the webhook and return a QR to
 * scan. No API keys required; each user gets an isolated number (the inbox is
 * already scoped per owner). BYO connections keep working via the advanced flow.
 */
export async function connectWhatsapp(): Promise<ProvisionResult> {
  const ctx = await getOrgContext();
  // Connecting WhatsApp happens in Conversas (quick connect) and in Conexões: either screen.
  if (!ctx || !(canUseScreen(ctx, "inbox") || canUseScreen(ctx, "connections"))) return { ok: false, error: "unauthorized" };
  if (!(env.EVOLUTION_API_URL && env.EVOLUTION_API_KEY)) return { ok: false, error: "platform_not_configured" };

  const db = tenantDb(ctx.organizationId);

  // Reuse the caller's existing WhatsApp connection, or provision a fresh one.
  let conn = await db.integrationConnection.findFirst({
    where: { provider: "EVOLUTION", ownerId: ctx.userId },
    orderBy: { createdAt: "asc" },
    select: { id: true },
  });

  if (!conn) {
    // A new number for the company: the same per-company limit as Conexões and the official number (until 01/12/2026
    // the quick connect skipped it). Checked before anything is created or sent to the Evolution.
    const numbersLimit = whatsappNumbersLimitFor(ctx.organizationId);
    if (numbersLimit !== null && (await countWhatsappConnections(ctx.organizationId)) >= numbersLimit) {
      return { ok: false, error: "limit" };
    }
    const instance = `metodoai_${randomBytes(9).toString("hex")}`;
    conn = await db.integrationConnection.create({
      data: {
        organizationId: ctx.organizationId,
        ownerId: ctx.userId,
        provider: "EVOLUTION",
        label: "WhatsApp",
        // Only the instance is stored; base URL + key come from the platform env.
        credentialsEnc: encryptCredentials({ instance }),
        status: "INACTIVE",
      },
      select: { id: true },
    });
  }

  const r = await connectEvolution(conn.id);
  if (!r.ok) return { ok: false, error: r.error ?? "unknown" };
  return { ok: true, connectionId: conn.id, qrBase64: r.qrBase64, pairingCode: r.pairingCode };
}

export type EvolutionConnectResult = {
  ok: boolean;
  qrBase64?: string;
  pairingCode?: string;
  error?: string;
};

/** Create the instance (if needed), wire the webhook and return a QR to scan. */
export async function connectEvolution(
  id: string,
): Promise<EvolutionConnectResult> {
  const ctx = await getOrgContext();
  // Conversas or Conexões, as above.
  if (!ctx || !(canUseScreen(ctx, "inbox") || canUseScreen(ctx, "connections"))) return { ok: false, error: "unauthorized" };
  // Only the number's owner asks for its QR, whatever the role (connection-access.ts).
  if (!(await ownsConnection(tenantDb(ctx.organizationId), ctx.userId, id))) return { ok: false, error: "not_found" };

  const creds = await loadEvoCreds(ctx.organizationId, id);
  if (!creds) return { ok: false, error: "not_found" };

  const token = await ensureWebhookToken(id);
  const url = webhookUrl(id, token);

  const created = await createInstance(creds, url);
  if (!created.ok) return { ok: false, error: created.error };

  // Best-effort (re)set of the webhook; ignore failures here.
  await setWebhook(creds, url);

  const result = await connect(creds);
  if (!result.ok) return { ok: false, error: result.error };

  revalidatePath(`/app/connections/${id}`);
  return { ok: true, qrBase64: result.qrBase64, pairingCode: result.pairingCode };
}

export type EvolutionStatusResult = { ok: boolean; state: EvoState };

/** Poll the connection state; mark the connection ACTIVE once it's open. */
export async function evolutionStatus(id: string): Promise<EvolutionStatusResult> {
  const ctx = await getOrgContext();
  // Conversas or Conexões, as above.
  if (!ctx || !(canUseScreen(ctx, "inbox") || canUseScreen(ctx, "connections"))) return { ok: false, state: "unknown" };
  if (!(await canManageConnection(tenantDb(ctx.organizationId), ctx, id))) return { ok: false, state: "unknown" };

  const creds = await loadEvoCreds(ctx.organizationId, id);
  if (!creds) return { ok: false, state: "unknown" };

  const { ok, state } = await connectionState(creds);
  if (!ok) return { ok: false, state: "unknown" };

  const db = tenantDb(ctx.organizationId);
  await db.integrationConnection.updateMany({
    where: { id },
    data: {
      status: state === "open" ? "ACTIVE" : "INACTIVE",
      lastTestAt: new Date(),
    },
  });
  if (state === "open") revalidatePath(`/app/connections/${id}`);
  return { ok: true, state };
}

export async function disconnectEvolution(id: string): Promise<{ ok: boolean }> {
  const ctx = await getOrgContext();
  // Conversas or Conexões, as above.
  if (!ctx || !(canUseScreen(ctx, "inbox") || canUseScreen(ctx, "connections"))) return { ok: false };
  // The owner, or an ADMIN/OWNER (e.g. a number someone left behind); never another member.
  if (!(await canManageConnection(tenantDb(ctx.organizationId), ctx, id))) return { ok: false };

  const creds = await loadEvoCreds(ctx.organizationId, id);
  if (!creds) return { ok: false };

  // Authoritative disconnect: unlink the device (logout) AND remove the instance
  // (delete) so its persisted session can't silently reconnect. Both best-effort;
  // the next connect re-creates a fresh instance. Without the delete, Baileys
  // reconnects on its own and the number "comes back" after a disconnect.
  await logout(creds);
  await deleteInstance(creds);
  const db = tenantDb(ctx.organizationId);
  await db.integrationConnection.updateMany({
    where: { id },
    data: { status: "INACTIVE" },
  });
  revalidatePath(`/app/connections/${id}`);
  return { ok: true };
}
