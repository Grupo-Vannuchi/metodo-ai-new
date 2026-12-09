"use client";

import { useTranslations } from "next-intl";
import { useSearchParams } from "next/navigation";
import { usePathname, useRouter } from "@/i18n/navigation";
import { cn } from "@/lib/utils";
import { DateRangePicker } from "@/components/crm/date-range-picker";
import { DASHBOARD_PRESETS, type DashboardPreset } from "@/lib/dashboard-range";

/**
 * Period of the dashboard: the fixed buttons write `?period=` and drop the custom interval; the calendar writes
 * `?from=&to=` and drops `period` (from/to win anyway: resolveDashboardPeriod). The funnel stays. `labelledBy` names the
 * group (the bar's "Período").
 */
export function DashboardPeriod({
  value,
  from,
  to,
  labelledBy,
}: {
  value: DashboardPreset | "CUSTOM";
  from: string | null;
  to: string | null;
  labelledBy?: string;
}) {
  const t = useTranslations("app.dashboard");
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();

  function go(change: (p: URLSearchParams) => void) {
    const params = new URLSearchParams(sp.toString());
    change(params);
    router.push(`${pathname}?${params.toString()}`);
  }
  function setPreset(p: DashboardPreset) {
    go((params) => {
      params.set("period", p);
      params.delete("from");
      params.delete("to");
    });
  }
  function setRange(f: string | null, tt: string | null) {
    go((params) => {
      params.delete("period");
      if (f && tt) {
        params.set("from", f);
        params.set("to", tt);
      } else {
        params.delete("from");
        params.delete("to");
      }
    });
  }

  return (
    <div role="group" aria-labelledby={labelledBy} className="flex flex-wrap items-center gap-1">
      {DASHBOARD_PRESETS.map((p) => (
        <button
          key={p}
          type="button"
          onClick={() => setPreset(p)}
          aria-pressed={value === p}
          className={cn(
            "rounded-lg px-2.5 py-1 text-xs transition-colors max-md:min-h-11 max-md:px-3",
            value === p ? "bg-brand/10 font-medium text-brand" : "text-muted-foreground hover:bg-muted",
          )}
        >
          {t(`period.${p}`)}
        </button>
      ))}
      <DateRangePicker
        from={from ?? ""}
        to={to ?? ""}
        onApply={setRange}
        presets={false}
        emptyLabel={t("periodCustom")}
        clearLabel={t("periodClear")}
      />
    </div>
  );
}
