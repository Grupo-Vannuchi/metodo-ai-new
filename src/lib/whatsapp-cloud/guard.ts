import "server-only";
import { getOrgContext, type OrgContext } from "@/lib/tenant";
import { isWhatsappCloudEnabled } from "@/lib/whatsapp-cloud/rollout";
import { canUseScreen } from "@/lib/access";

export type CloudGuard = { ok: true; ctx: OrgContext } | { ok: false; error: "unauthorized" | "not_enabled" };

/**
 * Sessão + liberação + tela: primeira linha de toda action e rota do WhatsApp oficial (guia 05). A tela é a da
 * página que chama: `inboxOficial` (conversas e número) ou `campaigns` (campanhas oficiais). Sem a tela, a resposta
 * é "unauthorized", como nas outras actions.
 */
export async function cloudGuard(screen: "inboxOficial" | "campaigns"): Promise<CloudGuard> {
  const ctx = await getOrgContext();
  if (!ctx) return { ok: false, error: "unauthorized" };
  if (!isWhatsappCloudEnabled(ctx.organizationId)) return { ok: false, error: "not_enabled" };
  if (!canUseScreen(ctx, screen)) return { ok: false, error: "unauthorized" };
  return { ok: true, ctx };
}

/** Resposta de rota quando o guard falha. Empresa fora da lista recebe 404 (a tela "não existe"). */
export function guardResponse(error: "unauthorized" | "not_enabled"): Response {
  return error === "unauthorized"
    ? new Response("Unauthorized", { status: 401 })
    : new Response("Not found", { status: 404 });
}
