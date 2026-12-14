import { getTranslations } from "next-intl/server";
import { hasRole, requireOrgContext } from "@/lib/tenant";
import { guardArea } from "@/lib/page-guards";
import { canUseScreen } from "@/lib/access";
import { buttonVariants } from "@/components/ui/button";
import { Link } from "@/i18n/navigation";
import { resolveLocale } from "@/i18n/routing";
import { budgetFormOptions, listBudgets, type BudgetClient } from "@/lib/queries/budgets";
import { BUDGET_LIST_MAX } from "@/lib/budget/rules";
import { formatSinapiMonth } from "@/lib/sinapi/format";
import { BudgetDefaultsForm } from "@/components/orcamentos/budget-defaults-form";

export const dynamic = "force-dynamic";

const brl = (s: string) => Number(s).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const day = (d: Date) => d.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });

/** The budget list (spec 2026-12-08 §3; plan 7c-1, D10) and, for OWNER/ADMIN, the company defaults. */
export default async function OrcamentosPage({ params }: { params: Promise<{ locale: string }> }) {
  const locale = resolveLocale((await params).locale);
  const ctx = await requireOrgContext(locale);
  // Repeated from the layout on purpose (it does not decide whether this page renders).
  await guardArea(ctx, "orcamentos", locale);
  const t = await getTranslations("orcamentos");
  const ts = await getTranslations("sinapi");
  const admin = hasRole(ctx.role, "ADMIN");
  const crm = canUseScreen(ctx, "crm");
  // The ready tables and the defaults; `false`: the list needs no CRM options.
  const [rows, options] = await Promise.all([
    listBudgets(ctx.organizationId, crm),
    budgetFormOptions(ctx.organizationId, false),
  ]);
  const hasTable = options.tables.length > 0;
  const defaults = admin ? options.defaults : null;
  const client = (c: BudgetClient) =>
    c === null
      ? "—"
      : c.kind === "name"
        ? c.text
        : c.kind === "crm"
          ? t("client.crm")
          : t(`client.removed.${c.what}`);

  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">{t("title")}</h1>
          <p className="text-sm text-muted-foreground">{t("subtitle")}</p>
        </div>
        {hasTable ? (
          <Link href="/app/orcamentos/new" className={buttonVariants()}>
            {t("new")}
          </Link>
        ) : null}
      </div>

      {defaults ? <BudgetDefaultsForm bdi={defaults.bdi} tax={defaults.tax} /> : null}

      {!hasTable ? (
        <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed border-border p-6 text-center text-muted-foreground">
          <p>{t("noTables")}</p>
          {canUseScreen(ctx, "sinapi") ? (
            <Link href="/app/sinapi" className={buttonVariants({ variant: "outline" })}>
              {t("goSinapi")}
            </Link>
          ) : null}
        </div>
      ) : null}

      {rows.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border p-10 text-center text-muted-foreground">
          {t("empty")}
        </p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border bg-card">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-border text-muted-foreground">
              <tr>
                <th className="px-5 py-3 font-medium">{t("col.code")}</th>
                <th className="px-5 py-3 font-medium">{t("col.title")}</th>
                <th className="px-5 py-3 font-medium">{t("col.client")}</th>
                <th className="px-5 py-3 font-medium">{t("col.table")}</th>
                <th className="px-5 py-3 font-medium">{t("col.version")}</th>
                <th className="px-5 py-3 text-right font-medium">{t("col.total")}</th>
                <th className="px-5 py-3 font-medium">{t("col.createdAt")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-b border-border last:border-0">
                  <td className="px-5 py-3 font-medium tabular-nums">
                    <Link href={`/app/orcamentos/${r.id}`} className="hover:underline">
                      {r.code}
                    </Link>
                  </td>
                  <td className="px-5 py-3">
                    <Link href={`/app/orcamentos/${r.id}`} className="hover:underline">
                      {r.title}
                    </Link>
                  </td>
                  <td className="px-5 py-3">{client(r.client)}</td>
                  <td className="px-5 py-3 whitespace-nowrap">
                    {r.table.uf} · <span className="tabular-nums">{formatSinapiMonth(r.table.month)}</span> ·{" "}
                    {ts(`regime.${r.table.regime}`)}
                  </td>
                  <td className="px-5 py-3 whitespace-nowrap">
                    {t("versionLabel", { number: r.latest.number, status: t(`status.${r.latest.status}`) })}
                  </td>
                  <td className="px-5 py-3 text-right tabular-nums">{brl(r.latest.totalPrice)}</td>
                  <td className="px-5 py-3 tabular-nums">{day(r.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {rows.length === BUDGET_LIST_MAX ? (
        <p className="text-xs text-muted-foreground">{t("truncated", { n: BUDGET_LIST_MAX })}</p>
      ) : null}
    </>
  );
}
