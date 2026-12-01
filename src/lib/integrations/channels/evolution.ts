import "server-only";
import type { ChannelAdapter, SendResult } from "./types";
import { env } from "@/lib/env";
import { normalizeWhatsappNumber } from "@/lib/phone";
import { devGuardBlocks, parseDevAllowlist } from "@/lib/whatsapp/dev-guard";
import { safeFetch, SafeFetchError } from "@/lib/net/safe-fetch";

/**
 * A company may point at its own Evolution (an address someone typed): safeFetch never dials the platform's
 * network nor follows a redirect. The answers are a few hundred bytes of JSON.
 */
const EVO_SEND = { timeoutMs: 60_000, maxBytes: 1024 * 1024, maxRedirects: 0 } as const;

/** A refusal before anything was sent: the address isn't one we call. */
function refusedBeforeSending(e: unknown): boolean {
  return e instanceof SafeFetchError && ["bad_url", "blocked_host", "host_not_found", "host_not_allowed"].includes(e.code);
}
const REFUSED_ADDRESS = "Endereço do servidor do WhatsApp não permitido.";

type EvoResponse = { key?: { id?: string } };

/** Outside production, holds back a message whose destination is not on
 * WHATSAPP_DEV_ALLOWED_NUMBERS (rules and why: src/lib/whatsapp/dev-guard.ts).
 * Null when the message may go out. */
function heldByDevGuard(baseUrl: string, target: string): SendResult | null {
  const allowed = parseDevAllowlist(env.WHATSAPP_DEV_ALLOWED_NUMBERS);
  if (!devGuardBlocks({ nodeEnv: env.NODE_ENV, baseUrl, target, allowed })) return null;
  console.warn(`[evolution] dev guard held back a message to ${target} (not in WHATSAPP_DEV_ALLOWED_NUMBERS)`);
  return {
    ok: false,
    error: "Envio de WhatsApp bloqueado fora de produção: o número não está em WHATSAPP_DEV_ALLOWED_NUMBERS.",
  };
}

/** Evolution nests error details in different shapes across versions — dig out a
 * human-readable message (falling back to the status code). `response` comes
 * before `error`: v2 answers `{ status, error: "Bad Request", response: { message } }`,
 * and the reason is in `response.message`, not in the generic `error`. */
function evolutionError(data: unknown, status: number): string {
  const flat = (v: unknown): string | null => {
    if (typeof v === "string") return v.trim() || null;
    if (Array.isArray(v)) return v.map((x) => flat(x)).filter(Boolean).join("; ") || null;
    if (v && typeof v === "object") {
      const o = v as Record<string, unknown>;
      return flat(o.message) ?? flat(o.response) ?? flat(o.error) ?? flat(o.exception);
    }
    return null;
  };
  return flat(data) ?? `Evolution ${status}`;
}

/** WhatsApp via Evolution API. Credentials: { baseUrl, apiKey, instance }. */
const adapter: ChannelAdapter = {
  async send(creds, input) {
    if (!creds.baseUrl || !creds.apiKey || !creds.instance) {
      return { ok: false, error: "Conexão Evolution incompleta." };
    }
    const held = heldByDevGuard(creds.baseUrl, input.to);
    if (held) return held;
    // Instance names may contain spaces (e.g. "METODO AI") — encode the segment.
    const url = `${creds.baseUrl.replace(/\/$/, "")}/message/sendText/${encodeURIComponent(creds.instance)}`;
    try {
      const res = await safeFetch(url, {
        ...EVO_SEND,
        method: "POST",
        headers: { apikey: creds.apiKey, "Content-Type": "application/json" },
        body: JSON.stringify({
          number: normalizeWhatsappNumber(input.to),
          text: input.body,
          ...(input.quoted
            ? {
                quoted: {
                  key: {
                    id: input.quoted.messageId,
                    remoteJid: input.quoted.remoteJid,
                    fromMe: input.quoted.fromMe,
                  },
                  message: { conversation: input.quoted.body },
                },
              }
            : {}),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as EvoResponse & Record<string, unknown>;
      if (!res.ok) {
        const message = evolutionError(data, res.status);
        console.error(`[evolution] send ${res.status}: ${message} | to=${normalizeWhatsappNumber(input.to)}`);
        return { ok: false, error: message };
      }
      return { ok: true, providerMessageId: data.key?.id };
    } catch (e) {
      if (refusedBeforeSending(e)) return { ok: false, error: REFUSED_ADDRESS };
      return { ok: false, error: e instanceof Error ? e.message : "Erro Evolution" };
    }
  },

  async sendMedia(creds, input) {
    if (!creds.baseUrl || !creds.apiKey || !creds.instance) {
      return { ok: false, error: "Conexão Evolution incompleta." };
    }
    const held = heldByDevGuard(creds.baseUrl, input.to);
    if (held) return held;
    const base = creds.baseUrl.replace(/\/$/, "");
    const inst = encodeURIComponent(creds.instance);
    const number = normalizeWhatsappNumber(input.to);
    // Voice notes use a dedicated endpoint; everything else goes via sendMedia.
    const isAudio = input.mediatype === "audio";
    const url = isAudio
      ? `${base}/message/sendWhatsAppAudio/${inst}`
      : `${base}/message/sendMedia/${inst}`;
    const body = isAudio
      ? { number, audio: input.media }
      : {
          number,
          mediatype: input.mediatype,
          mimetype: input.mimetype,
          caption: input.caption || undefined,
          media: input.media,
          fileName: input.fileName,
        };
    try {
      const res = await safeFetch(url, {
        ...EVO_SEND,
        method: "POST",
        headers: { apikey: creds.apiKey, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = (await res.json().catch(() => ({}))) as EvoResponse & Record<string, unknown>;
      if (!res.ok) {
        const message = evolutionError(data, res.status);
        console.error(`[evolution] sendMedia ${res.status}: ${message} | to=${number}`);
        return { ok: false, error: message };
      }
      return { ok: true, providerMessageId: data.key?.id };
    } catch (e) {
      if (refusedBeforeSending(e)) return { ok: false, error: REFUSED_ADDRESS };
      // No answer from Evolution (connection dropped, reset, refused): the file
      // may have gone out, so the caller must not offer a blind retry. Logged
      // without the phone so the hPanel log shows why a send failed. The cause
      // (it may carry the VPS address) goes to the log only, never to the screen.
      const reason = e instanceof Error ? e.message : "Erro Evolution";
      const cause = e instanceof Error && e.cause instanceof Error ? ` (${e.cause.message})` : "";
      console.error(`[evolution] sendMedia no response: ${reason}${cause}`);
      return { ok: false, error: reason, uncertain: true };
    }
  },

  async sendReaction(creds, input) {
    if (!creds.baseUrl || !creds.apiKey || !creds.instance) {
      return { ok: false, error: "Conexão Evolution incompleta." };
    }
    const held = heldByDevGuard(creds.baseUrl, input.remoteJid);
    if (held) return held;
    const url = `${creds.baseUrl.replace(/\/$/, "")}/message/sendReaction/${encodeURIComponent(creds.instance)}`;
    try {
      const res = await safeFetch(url, {
        ...EVO_SEND,
        method: "POST",
        headers: { apikey: creds.apiKey, "Content-Type": "application/json" },
        body: JSON.stringify({
          key: { remoteJid: input.remoteJid, fromMe: input.fromMe, id: input.messageId },
          reaction: input.emoji,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as EvoResponse & Record<string, unknown>;
      if (!res.ok) {
        const message = evolutionError(data, res.status);
        console.error(`[evolution] sendReaction ${res.status}: ${message}`);
        return { ok: false, error: message };
      }
      return { ok: true, providerMessageId: data.key?.id };
    } catch (e) {
      if (refusedBeforeSending(e)) return { ok: false, error: REFUSED_ADDRESS };
      return { ok: false, error: e instanceof Error ? e.message : "Erro Evolution" };
    }
  },
};

export default adapter;
