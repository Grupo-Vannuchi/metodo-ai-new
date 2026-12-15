import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { requireOrgContext } from "@/lib/tenant";
import { guardArea } from "@/lib/page-guards";
import { canUseScreen } from "@/lib/access";
import { resolveLocale } from "@/i18n/routing";
import { budgetFormOptions, getBudget, type BudgetTableRef, type CrmLink } from "@/lib/queries/budgets";
import { formatSinapiMonth } from "@/lib/sinapi/format";
import { BudgetForm } from "@/components/orcamentos/budget-form";
import { getBudgetTree } from "@/lib/queries/budget-tree";
import { getBudgetInputs } from "@/lib/queries/budget-inputs";
import { BudgetTree } from "@/components/orcamentos/budget-tree";

export const dynamic = "force-dynamic";

const brl = (s: string) => Number(s).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const kept = (l: CrmLink | null) => (l && !("removed" in l) ? l.id : "");

/** One budget: the header (editable while a draft is open, plan 7c-1, D6), its versions and the build (plan 7c-2,
 *  D9): the open draft's, or the newest version's, read only, when there is no draft; and, with ?insumos=1, its input
 *  list (plan 7c-3a). */
export default async function BudgetPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string; id: string }>;
  searchParams: Promise<{ insumos?: string | string[] }>;
}) {
  const { locale: raw, id } = await params;
  const locale = resolveLocale(raw);
  const ctx = await requireOrgContext(locale);
  await guardArea(ctx, "orcamentos", locale);
  const crm = canUseScreen(ctx, "crm");
  const budget = await getBudget(ctx.organizationId, id, crm);
  if (!budget) notFound();
  const t = await getTranslations("orcamentos");
  const ts = await getTranslations("sinapi");
  // BDI and taxes as the page's language writes a percent: "25,00" in pt, "25.00" in en.
  const pct = new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const tableLabel = (x: BudgetTableRef) => `${x.uf} · ${formatSinapiMonth(x.month)} · ${ts(`regime.${x.regime}`)}`;
  const linkText = (l: CrmLink | null, what: "opportunity" | "company" | "contact") =>
    l === null ? null : "removed" in l ? t(`client.removed.${what}`) : l.name;
  const client = [
    linkText(budget.opportunity, "opportunity"),
    linkText(budget.company, "company"),
    linkText(budget.contact, "contact"),
    budget.clientName,
    budget.crmHidden ? t("detail.crmHidden") : null,
  ].filter((x): x is string => Boolean(x));
  const options = budget.draft && crm ? await budgetFormOptions(ctx.organizationId, true) : null;
  const shown = budget.draft ?? budget.versions[0] ?? null;
  const tree = shown ? await getBudgetTree(ctx.organizationId, shown.id) : null;
  // The input list costs a recipe explosion of the whole version: only when asked (plan 7c-3a, D6), like the
  // contact's mailbox (?caixa=1).
  const insumos = (await searchParams).insumos;
  const inputs = shown && (Array.isArray(insumos) ? insumos[0] : insumos) === "1" ? await getBudgetInputs(ctx.organizationId, shown.id) : null;

  return (
    <>
      <div>
        <h1 className="text-2xl font-bold tracking-tight">
          <span className="tabular-nums">{budget.code}</span> · {budget.title}
        </h1>
        <p className="text-sm text-muted-foreground">
          {t("detail.client")}: {client.length ? client.join(" · ") : "—"}
        </p>
      </div>

      {budget.draft ? <h2 className="font-semibold">{t("form.editTitle")}</h2> : null}
      {budget.draft ? (
        <BudgetForm
          budgetId={budget.id}
          version={budget.draft.version}
          crm={crm}
          tables={[]}
          tableLabel={tableLabel(budget.draft.table)}
          opportunities={options?.opportunities ?? []}
          companies={options?.companies ?? []}
          contacts={options?.contacts ?? []}
          defaults={{
            title: budget.title,
            opportunityId: kept(budget.opportunity),
            companyId: kept(budget.company),
            contactId: kept(budget.contact),
            clientName: budget.clientName ?? "",
            sinapiTableId: budget.draft.table.id,
            bdi: budget.draft.bdi,
            tax: budget.draft.tax,
          }}
        />
      ) : (
        <p className="text-sm text-muted-foreground">{t("detail.noDraft")}</p>
      )}

      <section className="flex flex-col gap-2">
        <h2 className="font-semibold">{t("detail.versions")}</h2>
        <ul className="flex flex-col gap-2">
          {budget.versions.map((v) => (
            <li key={v.id} className="rounded-xl border border-border bg-card p-4 text-sm">
              <p className="font-medium">{t("versionLabel", { number: v.number, status: t(`status.${v.status}`) })}</p>
              <p className="text-muted-foreground">
                {t("detail.table")}: {tableLabel(v.table)} · {t("detail.bdi")}: {pct.format(Number(v.bdi))}% ·{" "}
                {t("detail.tax")}: {pct.format(Number(v.tax))}% · {t("detail.cost")}:{" "}
                <span className="tabular-nums">{brl(v.totalCost)}</span> · {t("detail.price")}:{" "}
                <span className="tabular-nums">{brl(v.totalPrice)}</span>
              </p>
            </li>
          ))}
        </ul>
      </section>

      {tree ? <BudgetTree budgetId={budget.id} tree={tree} editable={budget.draft !== null} inputs={inputs} /> : null}
    </>
  );
}
