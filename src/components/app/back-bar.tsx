"use client";

import { ArrowLeft } from "lucide-react";
import { useTranslations } from "next-intl";
import { usePathname, useRouter } from "@/i18n/navigation";

/**
 * Top-level app screens reachable from the nav — no back button on these. Any
 * other /app/* route is a screen you "entered into", so it gets a Back control.
 */
const TOP_LEVEL = new Set([
  "/app",
  "/app/my",
  "/app/feed",
  "/app/contacts",
  "/app/companies",
  "/app/crm",
  "/app/proposals",
  "/app/tasks",
  "/app/campaigns",
  "/app/email",
  "/app/prospecting",
  "/app/connections",
  "/app/inbox",
  "/app/inbox-oficial",
  "/app/finance",
  // Finance and HR tabs, like Supplies below: sections of one workspace, no Back control.
  "/app/finance/entries",
  "/app/finance/cashflow",
  "/app/finance/dre",
  "/app/hr",
  "/app/hr/employees",
  "/app/hr/payroll",
  "/app/hr/timeoff",
  "/app/hr/settings",
  "/app/settings",
  // Supplies is a single workspace: its section roots are tabs, not drill-ins,
  // so they carry no Back control (only new/edit/detail routes below them do).
  "/app/supplies",
  "/app/obras",
  "/app/supplies/items",
  "/app/supplies/purchases",
  "/app/supplies/stock",
  "/app/supplies/assets",
  "/app/supplies/maintenance",
  "/app/supplies/client-equipment",
  "/app/supplies/suppliers",
  "/app/supplies/registries",
]);

/**
 * A back control shown automatically on inner screens (detail/new/edit/nested
 * settings). Goes to the previous screen via history, falling back to the
 * parent route when there is no history (e.g. opened via a direct link).
 */
export function BackBar() {
  const pathname = usePathname();

  if (!pathname.startsWith("/app") || TOP_LEVEL.has(pathname)) return null;

  return <BackButton fallback={pathname.split("/").slice(0, -1).join("/") || "/app"} />;
}

/**
 * The standard Back control, for inner views that share a top-level path
 * (e.g. /app/email?canal=…): previous screen via history, or `fallback` when
 * there is none.
 */
export function BackButton({ fallback }: { fallback: string }) {
  const t = useTranslations("app.nav");
  const router = useRouter();

  return (
    <button
      type="button"
      onClick={() => {
        if (typeof window !== "undefined" && window.history.length > 1) router.back();
        else router.push(fallback);
      }}
      className="mb-4 inline-flex items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground max-md:mb-2 max-md:min-h-11 max-md:pr-3"
    >
      <ArrowLeft className="size-4" />
      {t("back")}
    </button>
  );
}
