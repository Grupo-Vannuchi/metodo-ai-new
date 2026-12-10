import "server-only";
import { requireModule, requireScreen } from "@/lib/access";
import type { ModuleId } from "@/config/modules";
import type { Screen } from "@/config/screens";
import type { Locale } from "@/i18n/routing";

/**
 * The screen and module each area of /app checks, in ONE place: the area's layout.tsx AND every page.tsx under it
 * call `guardArea(ctx, area, locale)`.
 *
 * Why the pages too: a layout does not decide whether the page renders. Next renders the page in parallel with the
 * layout, so a page that reads data before (or without) its own check sends that data in the RSC payload even when
 * the layout redirects; and on a client navigation the layout may not run at all (the router state the browser
 * sends says it already has it). Proven on 02/12/2026 with a MEMBER restricted from "finance" reading
 * /app/finance/entries. So every page calls the guard right after requireOrgContext and BEFORE any data read
 * (`npm run check:page-guards` enforces both). See guide 04.
 */
export const AREA_GUARDS = {
  campaigns: { screen: "campaigns", module: "marketing" },
  companies: { screen: "companies", module: "crm" },
  connections: { screen: "connections", module: "inbox" },
  contacts: { screen: "contacts", module: "crm" },
  crm: { screen: "crm", module: "crm" },
  email: { screen: "email", module: "marketing" },
  finance: { screen: "finance", module: "finance" },
  hr: { screen: "hr", module: "hr" },
  obras: { screen: "obras", module: "obras" },
  orcamentos: { screen: "orcamentos", module: "orcamentos" },
  proposals: { screen: "proposals", module: "crm" },
  prospecting: { screen: "prospecting", module: "marketing" },
  sinapi: { screen: "sinapi", module: "orcamentos" },
  supplies: { screen: "supplies", module: "supplies" },
  tasks: { screen: "tasks", module: "tasks" },
} as const satisfies Record<string, { screen: Screen; module: ModuleId }>;

export type GuardedArea = keyof typeof AREA_GUARDS;

/** Redirects to the dashboard without the screen and to the Loja without the module (same as the layouts did). */
export async function guardArea(
  ctx: { allowedScreens: string[]; modules: string[] },
  area: GuardedArea,
  locale: Locale,
): Promise<void> {
  const { screen, module } = AREA_GUARDS[area];
  await requireScreen(ctx, screen, locale);
  await requireModule(ctx, module, locale);
}
