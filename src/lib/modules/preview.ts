import "server-only";
import { env } from "@/lib/env";

/**
 * ONLY reader of PREVIEW_MODULES_ORG_IDS: the companies (the group's own, listed in the hPanel) that see and may
 * install the modules still being built (`preview: true` in src/config/modules.ts). Everyone else does not see them
 * in the Loja and cannot install them, alone or in a package. Unset or empty = nobody.
 */
export function canUsePreviewModules(organizationId: string): boolean {
  return (env.PREVIEW_MODULES_ORG_IDS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .includes(organizationId);
}
