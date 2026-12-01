import { canUseScreen } from "@/lib/access";
import type { AttachKind } from "@/lib/queries/team-chat";

type Ctx = Parameters<typeof canUseScreen>[0];

/**
 * Which entities a member may search and attach in the team chat (Conversas) and on the feed: each kind needs the
 * screen where that entity lives. The two pages offer exactly these kinds, and /api/team-chat/attach refuses the
 * rest, so a member outside the CRM can't list opportunity titles through the picker (guide 05: the page and the
 * route read the same function).
 */
export function attachKindsFor(ctx: Ctx): AttachKind[] {
  const kinds: AttachKind[] = [];
  if (canUseScreen(ctx, "tasks")) kinds.push("TASK");
  if (canUseScreen(ctx, "crm")) kinds.push("OPP");
  if (canUseScreen(ctx, "contacts")) kinds.push("CONTACT");
  if (canUseScreen(ctx, "companies")) kinds.push("COMPANY");
  if (canUseScreen(ctx, "prospecting")) kinds.push("LEAD");
  return kinds;
}
