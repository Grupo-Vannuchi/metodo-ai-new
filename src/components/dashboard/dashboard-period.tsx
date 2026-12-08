"use client";

import { useTranslations } from "next-intl";
import { useSearchParams } from "next/navigation";
import { usePathname, useRouter } from "@/i18n/navigation";
import { cn } from "@/lib/utils";

const PERIODS = ["MONTH", "30D", "YEAR", "ALL"] as const;

/** Period toggle for the dashboard (the won cards, the report and the rankings). Writes `?period=` (keeping the
 * funnel) so the server component re-reads on navigation. `labelledBy` names the group (the bar's "Período"). */
export function DashboardPeriod({ value, labelledBy }: { value: string; labelledBy?: string }) {
  const t = useTranslations("app.dashboard");
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();

  function set(p: string) {
    const params = new URLSearchParams(sp.toString());
    params.set("period", p);
    router.push(`${pathname}?${params.toString()}`);
  }

  return (
    <div role="group" aria-labelledby={labelledBy} className="flex flex-wrap gap-1">
      {PERIODS.map((p) => (
        <button
          key={p}
          type="button"
          onClick={() => set(p)}
          aria-pressed={value === p}
          className={cn(
            "rounded-lg px-2.5 py-1 text-xs transition-colors max-md:min-h-11 max-md:px-3",
            value === p ? "bg-brand/10 font-medium text-brand" : "text-muted-foreground hover:bg-muted",
          )}
        >
          {t(`period.${p}`)}
        </button>
      ))}
    </div>
  );
}
