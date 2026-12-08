"use client";

import { useTranslations } from "next-intl";
import { useSearchParams } from "next/navigation";
import { usePathname, useRouter } from "@/i18n/navigation";
import { ALL_FUNNELS, DASHBOARD_FUNNEL_COOKIE } from "@/lib/dashboard-funnel";

/** The dashboard's funnel: "Geral" (every funnel) first, then the company's funnels. Writes `?funnel=` (keeping the
 * period) so the server component re-reads, and remembers it in the dashboard_funnel cookie for the next visit. */
export function DashboardFunnelSelect({
  id,
  value,
  pipelines,
}: {
  id?: string;
  /** A funnel id, or ALL_FUNNELS. */
  value: string;
  pipelines: { id: string; name: string }[];
}) {
  const t = useTranslations("app.dashboard");
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();

  function set(funnel: string) {
    document.cookie = `${DASHBOARD_FUNNEL_COOKIE}=${encodeURIComponent(funnel)}; path=/; max-age=31536000; samesite=lax`;
    const params = new URLSearchParams(sp.toString());
    params.set("funnel", funnel);
    router.push(`${pathname}?${params.toString()}`);
  }

  return (
    <select
      id={id}
      value={value}
      onChange={(e) => set(e.target.value)}
      className="h-9 max-w-56 truncate rounded-lg border border-border bg-card px-2.5 text-sm focus-visible:border-brand focus-visible:outline-none max-md:max-w-full"
    >
      <option value={ALL_FUNNELS}>{t("allFunnels")}</option>
      {pipelines.map((p) => (
        <option key={p.id} value={p.id}>
          {p.name}
        </option>
      ))}
    </select>
  );
}
