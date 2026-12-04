import { useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import { formatDay } from "@/lib/obras/dates";
import { cn } from "@/lib/utils";
import { SCHEDULE_SITUATION_STYLE } from "@/components/obras/status-style";
import type { PlanNumbers } from "@/lib/obras/scurve";

/** The schedule numbers of the Geral tab (spec etapa 2 §3): planned × actual today, late activities, this week's plan. */
export function ObraPlanSummary({ obraId, plan }: { obraId: string; plan: PlanNumbers }) {
  const t = useTranslations("obras");
  return (
    <section aria-labelledby="plan-title" className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="plan-title" className="text-sm font-semibold">
          {t("general.planTitle")}
        </h2>
        <Link
          href={`/app/obras/${obraId}?tab=planejamento`}
          className="inline-flex items-center text-sm text-brand hover:underline max-md:min-h-11"
        >
          {t("general.openSchedule")}
        </Link>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <p className="text-xs text-muted-foreground">{t("general.planVsActual")}</p>
          <p className="text-xl font-semibold">
            {t("general.planVsActualValue", { planned: plan.planned, actual: plan.actual })}
          </p>
        </div>
        <div>
          <p className="text-xs text-muted-foreground">{t("general.lateActivities")}</p>
          <p className="text-xl font-semibold">{plan.late}</p>
        </div>
      </div>
      <div>
        <p className="text-xs text-muted-foreground">
          {t("general.weekPlan", { from: formatDay(plan.week.monday), to: formatDay(plan.week.sunday) })}
        </p>
        {plan.week.items.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("general.weekEmpty")}</p>
        ) : (
          <ul className="mt-1 flex flex-col gap-1">
            {plan.week.items.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                <span className="tabular-nums text-muted-foreground">{a.code}</span>
                <span className="min-w-0 flex-1 break-words">{a.name}</span>
                <span className="tabular-nums">{t("schedule.percentLabel", { n: a.percent })}</span>
                <span
                  className={cn("rounded-full px-2 py-0.5 text-xs font-medium", SCHEDULE_SITUATION_STYLE[a.situation])}
                >
                  {t(`schedule.situation.${a.situation}`)}
                </span>
              </li>
            ))}
          </ul>
        )}
        {plan.week.more > 0 ? (
          <p className="mt-1 text-xs text-muted-foreground">{t("general.weekMore", { n: plan.week.more })}</p>
        ) : null}
      </div>
    </section>
  );
}
