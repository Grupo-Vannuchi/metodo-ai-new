import type { ReactNode } from "react";
import { getTranslations } from "next-intl/server";
import { ChevronRight } from "lucide-react";
import { Link } from "@/i18n/navigation";
import { formatDay } from "@/lib/obras/dates";
import { formatBRL } from "@/lib/money";
import { cn } from "@/lib/utils";
import { statusBadgeCls } from "@/components/supplies/purchase-status";
import type { CostItems, CostNumbers } from "@/lib/obras/cost";
import type { CostExpenseRow, CostPurchaseRow, ObraCostView } from "@/lib/queries/obra-cost";

/** At most this many expenses and purchases listed under a line; its numbers always count every one. */
const LIST_MAX = 100;
const GRID = "grid grid-cols-[minmax(13rem,1fr)_repeat(5,7.5rem)] items-center gap-x-3";
const OVER = "font-semibold text-red-600 dark:text-red-400";
const brl = (cents: number) => formatBRL(cents / 100);
type Items = CostItems<CostPurchaseRow, CostExpenseRow>;

/**
 * The Custos tab of the obra (etapa 4 §3): the schedule's tree with planned, committed, spent, balance and % used,
 * then "Sem atividade" and the total. A line with expenses or purchases opens (a native <details>, no client code) on
 * what makes it up: each expense links to its entry; a purchase links only with the supplies screen
 * (`canOpenPurchases`). Rendered only for whoever has the finance screen: without it the page does not even read the
 * cost. Amounts arrive in cents; the data-* attributes are for the e2e.
 */
export async function ObraCosts({ cost, canOpenPurchases }: { cost: ObraCostView; canOpenPurchases: boolean }) {
  const t = await getTranslations("obras.costs");
  const tp = await getTranslations("supplies.purchases");
  const tf = await getTranslations("finance.status");

  const cells = (n: CostNumbers) =>
    (
      [
        [t("planned"), brl(n.planned)],
        [t("committed"), brl(n.committed)],
        [t("spent"), brl(n.spent)],
        [t("balance"), brl(n.balance), n.balance < 0 ? OVER : ""],
        [t("used"), n.usedPercent === null ? "—" : `${n.usedPercent}%`, (n.usedPercent ?? 0) > 100 ? OVER : ""],
      ] as [string, string, string?][]
    ).map(([label, value, cls]) => (
      <span key={label} className={cn("text-right tabular-nums", cls)}>
        <span className="sr-only">{label}: </span>
        {value}
      </span>
    ));

  const items = ({ expenses, purchases }: Items) => (
    <div className="flex flex-col gap-3 px-3 pb-3 pl-9">
      {expenses.length > 0 ? (
        <div className="flex flex-col gap-1">
          <p className="text-xs font-medium text-muted-foreground">{t("expenses")}</p>
          <ul className="flex flex-col">
            {expenses.slice(0, LIST_MAX).map((e) => (
              <li key={e.id}>
                <Link
                  href={`/app/finance/entries/${e.id}`}
                  data-cost-expense={e.id}
                  className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md px-2 py-1.5 text-sm hover:bg-muted/40 max-md:min-h-11"
                >
                  <span className="min-w-0 flex-1 truncate">{e.description}</span>
                  <span className="text-xs text-muted-foreground">{t("due", { day: formatDay(e.dueDate) })}</span>
                  <span
                    className={cn(
                      "rounded-full px-2 py-0.5 text-[10px] font-medium",
                      e.status === "SETTLED" ? "bg-green-500/10 text-green-600" : "bg-amber-500/10 text-amber-600",
                    )}
                  >
                    {tf(`${e.status}.EXPENSE`)}
                  </span>
                  <span className="font-semibold tabular-nums">{formatBRL(e.amount)}</span>
                </Link>
              </li>
            ))}
          </ul>
          {expenses.length > LIST_MAX ? (
            <p className="text-xs text-muted-foreground">{t("more", { n: expenses.length - LIST_MAX })}</p>
          ) : null}
        </div>
      ) : null}
      {purchases.length > 0 ? (
        <div className="flex flex-col gap-1">
          <p className="text-xs font-medium text-muted-foreground">{t("purchases")}</p>
          <ul className="flex flex-col">
            {purchases.slice(0, LIST_MAX).map((p) => {
              const body = (
                <>
                  <span className="font-medium">{p.code ? `OC ${p.code}` : tp("noCode")}</span>
                  <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
                    {p.supplierName ?? tp("noSupplier")}
                  </span>
                  <span className={cn("rounded-full px-2 py-0.5 text-[10px] font-medium", statusBadgeCls[p.status])}>
                    {tp(`status.${p.status}`)}
                  </span>
                  <span className="font-semibold tabular-nums">{formatBRL(p.total)}</span>
                </>
              );
              const cls = "flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md px-2 py-1.5 text-sm";
              return (
                <li key={p.id}>
                  {canOpenPurchases ? (
                    <Link
                      href={`/app/supplies/purchases/${p.id}`}
                      data-cost-purchase={p.id}
                      className={cn(cls, "hover:bg-muted/40 max-md:min-h-11")}
                    >
                      {body}
                    </Link>
                  ) : (
                    <div data-cost-purchase={p.id} className={cls}>
                      {body}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
          {purchases.length > LIST_MAX ? (
            <p className="text-xs text-muted-foreground">{t("more", { n: purchases.length - LIST_MAX })}</p>
          ) : null}
        </div>
      ) : null}
    </div>
  );

  const line = (key: string, n: CostNumbers, name: ReactNode, opts: { depth?: number; strong?: boolean; items?: Items }) => {
    const list = opts.items && opts.items.expenses.length + opts.items.purchases.length > 0 ? opts.items : null;
    const opens = list !== null;
    const head = (
      <>
        <span
          className="flex min-w-0 items-center gap-1.5"
          style={{ paddingLeft: `${((opts.depth ?? 1) - 1) * 1.25}rem` }}
        >
          {opens ? (
            <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-90" />
          ) : (
            <span aria-hidden className="size-4 shrink-0" />
          )}
          {name}
        </span>
        {cells(n)}
      </>
    );
    return (
      <li
        key={key}
        data-cost-line={key}
        data-planned={n.planned}
        data-committed={n.committed}
        data-spent={n.spent}
        data-balance={n.balance}
        data-used={n.usedPercent ?? ""}
        className={cn("border-b border-border last:border-b-0", opts.strong && "font-semibold")}
      >
        {list ? (
          <details className="group">
            <summary
              className={cn(GRID, "cursor-pointer list-none px-3 py-2 text-sm hover:bg-muted/40 [&::-webkit-details-marker]:hidden")}
            >
              {head}
            </summary>
            {items(list)}
          </details>
        ) : (
          <div className={cn(GRID, "px-3 py-2 text-sm")}>{head}</div>
        )}
      </li>
    );
  };

  return (
    <section className="flex flex-col gap-3" data-section="costs">
      <p className="text-xs text-muted-foreground">{t("hint")}</p>
      {cost.hasSchedule ? null : (
        <p className="rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground" data-cost-no-schedule>
          {t("noSchedule")}
        </p>
      )}
      <div className="overflow-x-auto rounded-xl border border-border bg-card">
        <div className="min-w-[52rem]">
          <div aria-hidden className={cn(GRID, "border-b border-border px-3 py-2 text-xs text-muted-foreground")}>
            <span className="pl-6">{t("activity")}</span>
            {[t("planned"), t("committed"), t("spent"), t("balance"), t("used")].map((h) => (
              <span key={h} className="text-right">
                {h}
              </span>
            ))}
          </div>
          <ul aria-label={t("label")}>
            {cost.lines.map((l) =>
              line(
                l.id,
                l,
                <>
                  <span className="tabular-nums text-muted-foreground">{l.code}</span>
                  <span className="truncate">{l.name}</span>
                </>,
                { depth: l.depth, strong: l.kind === "group", items: l.kind === "group" ? undefined : l },
              ),
            )}
            {line("none", cost.none, <span>{t("none")}</span>, { items: cost.none })}
            {line("total", cost.total, <span>{t("total")}</span>, { strong: true })}
          </ul>
        </div>
      </div>
    </section>
  );
}
