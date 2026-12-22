import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { hasRole, requireOrgContext } from "@/lib/tenant";
import { guardArea } from "@/lib/page-guards";
import { canUseScreen } from "@/lib/access";
import { resolveLocale } from "@/i18n/routing";
import { budgetFormOptions, getBudget, type BudgetTableRef, type CrmLink } from "@/lib/queries/budgets";
import { formatSinapiMonth } from "@/lib/sinapi/format";
import { BudgetForm } from "@/components/orcamentos/budget-form";
import { getBudgetTree } from "@/lib/queries/budget-tree";
import { getBudgetInputs } from "@/lib/queries/budget-inputs";
import { BudgetTree } from "@/components/orcamentos/budget-tree";
import { BudgetVersionActions } from "@/components/orcamentos/budget-version-actions";
import { BudgetProposalButton } from "@/components/orcamentos/budget-proposal-button";
import { proposalsOfVersions } from "@/lib/queries/budget-proposal";
import { BudgetObraButton } from "@/components/orcamentos/budget-obra-button";
import { obraTargets, obrasOfVersions, versionLevelPlans } from "@/lib/queries/budget-obra";
import { buttonVariants } from "@/components/ui/button";
import { Link } from "@/i18n/navigation";
import { approvalBlockers, versionParam } from "@/lib/budget/rules";
import { memberNames } from "@/lib/queries/obras";

export const dynamic = "force-dynamic";

const brl = (s: string) => Number(s).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const kept = (l: CrmLink | null) => (l && !("removed" in l) ? l.id : "");

/** One budget: the header (editable while a draft is open, plan 7c-1, D6), its versions and the build (plan 7c-2,
 *  D9): the open draft's, or the newest version's, read only, when there is no draft; and, with ?insumos=1, its input
 *  list (plan 7c-3a). ?versao=N shows that version, read only unless it is the draft (plan 7c-3b-1, D8); a number that
 *  is not one of this budget's versions is notFound (the auditor's A4). */
export default async function BudgetPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string; id: string }>;
  searchParams: Promise<{ insumos?: string | string[]; versao?: string | string[] }>;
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
  const sp = await searchParams;
  const asked = versionParam(sp.versao);
  if (asked === "invalid") notFound();
  const chosen = asked === null ? null : (budget.versions.find((v) => v.number === asked) ?? null);
  if (asked !== null && chosen === null) notFound();
  const shown = chosen ?? budget.draft ?? budget.versions[0] ?? null;
  const showingDraft = shown !== null && shown.status === "DRAFT";
  // Reading an older version: the draft's header form and "Nova versão" (which copies the newest, not the one read)
  // would look like they act on the version shown, so they stay out (the auditor's decision on Task 4).
  const oldView = chosen !== null && !showingDraft;
  const options = budget.draft && !oldView && crm ? await budgetFormOptions(ctx.organizationId, true) : null;
  const query = chosen ? `versao=${chosen.number}` : "";
  const tree = shown ? await getBudgetTree(ctx.organizationId, shown.id) : null;
  // The input list costs a recipe explosion of the whole version: only when asked (plan 7c-3a, D6), like the
  // contact's mailbox (?caixa=1).
  const insumos = Array.isArray(sp.insumos) ? sp.insumos[0] : sp.insumos;
  const inputs = shown && insumos === "1" ? await getBudgetInputs(ctx.organizationId, shown.id) : null;
  const hasApproved = budget.versions.some((v) => v.status === "APPROVED");
  const blockers = showingDraft && tree ? approvalBlockers(tree.nodes) : null;
  const approvers = await memberNames(ctx.organizationId, budget.versions.map((v) => v.approvedById));
  // "Gerar proposta" (plan 7d): on an approved version, for whoever also has the CRM's proposals (the action checks
  // both screens again); and "Abrir proposta" when the version already has one.
  const canProposals = canUseScreen(ctx, "proposals");
  const proposals = canProposals
    ? await proposalsOfVersions(
        ctx.organizationId,
        budget.versions.filter((v) => v.status === "APPROVED").map((v) => v.id),
      )
    : null;
  // "Virar previsto da obra" (plan 7e, D9): OWNER/ADMIN with the obras screen (this page already needs orcamentos; the
  // action checks both again). "Previsto em" (E2) for whoever has the obras screen.
  const canObras = canUseScreen(ctx, "obras");
  const canToObra = canObras && hasRole(ctx.role, "ADMIN");
  const approvedIds = budget.versions.filter((v) => v.status === "APPROVED").map((v) => v.id);
  const [linkedObras, levelPlans, targets] = await Promise.all([
    canObras ? obrasOfVersions(ctx.organizationId, approvedIds) : null,
    canToObra && approvedIds.length > 0 ? versionLevelPlans(ctx.organizationId, approvedIds) : null,
    canToObra && approvedIds.length > 0 ? obraTargets(ctx.organizationId, budget.id) : null,
  ]);
  const day = new Intl.DateTimeFormat(locale, { dateStyle: "short", timeZone: "America/Sao_Paulo" });
  const base = `/app/orcamentos/${budget.id}`;
  // "Atualizar para outro mês" (plan 7c-3b-2, D8): on the draft shown, or on the last approved one when there is no
  // draft; never on an older ?versao=N. The company's ready tables, but the one of the version shown.
  const canChangeTable = !oldView && (showingDraft || budget.draft === null);
  const changeTables = canChangeTable
    ? (await budgetFormOptions(ctx.organizationId, false)).tables
        .filter((x) => x.id !== shown?.table.id)
        .map((x) => ({ id: x.id, label: tableLabel(x) }))
    : [];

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

      {budget.draft && !oldView ? <h2 className="font-semibold">{t("form.editTitle")}</h2> : null}
      {budget.draft && !oldView ? (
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
      ) : budget.draft ? null : (
        <p className="text-sm text-muted-foreground">{t("detail.noDraft")}</p>
      )}

      <section className="flex flex-col gap-2">
        <h2 className="font-semibold">{t("detail.versions")}</h2>
        <ul className="flex flex-col gap-2">
          {budget.versions.map((v) => (
            <li key={v.id} className="rounded-xl border border-border bg-card p-4 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-medium">{t("versionLabel", { number: v.number, status: t(`status.${v.status}`) })}</p>
                {shown?.id === v.id ? (
                  <span className="text-xs text-muted-foreground">{t("versions.viewing")}</span>
                ) : (
                  <Link href={`${base}?versao=${v.number}`} className={buttonVariants({ variant: "outline", size: "sm" })}>
                    {t("versions.view")}
                  </Link>
                )}
              </div>
              <p className="text-muted-foreground">
                {t("detail.table")}: {tableLabel(v.table)} · {t("detail.bdi")}: {pct.format(Number(v.bdi))}% ·{" "}
                {t("detail.tax")}: {pct.format(Number(v.tax))}% · {t("detail.cost")}:{" "}
                <span className="tabular-nums">{brl(v.totalCost)}</span> · {t("detail.price")}:{" "}
                <span className="tabular-nums">{brl(v.totalPrice)}</span>
              </p>
              {v.approvedAt ? (
                <p className="text-muted-foreground">
                  {v.approvedById && approvers.has(v.approvedById)
                    ? t("versions.approvedOn", { date: day.format(v.approvedAt), name: approvers.get(v.approvedById)! })
                    : t("versions.approvedOnNoName", { date: day.format(v.approvedAt) })}
                </p>
              ) : null}
              {v.status === "APPROVED" && proposals ? (
                <div className="mt-2">
                  <BudgetProposalButton versionId={v.id} number={v.number} proposal={proposals.get(v.id) ?? null} />
                </div>
              ) : null}
              {v.status === "APPROVED" && linkedObras?.get(v.id)?.length ? (
                <p className="mt-2 text-muted-foreground">
                  {t("toObra.linkedIn")}{" "}
                  {linkedObras.get(v.id)!.map((o, i) => (
                    <span key={o.id}>
                      {i > 0 ? ", " : null}
                      <Link href={`/app/obras/${o.id}?tab=planejamento`} className="underline">{`${o.code} · ${o.name}`}</Link>
                    </span>
                  ))}
                </p>
              ) : null}
              {v.status === "APPROVED" && levelPlans?.get(v.id) && targets ? (
                <div className="mt-2">
                  <BudgetObraButton versionId={v.id} number={v.number} plan={levelPlans.get(v.id)!} price={v.totalPrice} obras={targets} />
                </div>
              ) : null}
            </li>
          ))}
        </ul>
        <BudgetVersionActions
          budgetId={budget.id}
          code={budget.code}
          draft={showingDraft && shown ? { id: shown.id, number: shown.number, version: shown.version } : null}
          canNew={budget.draft === null && !oldView}
          canApprove={hasRole(ctx.role, "ADMIN")}
          canDeleteDraft={hasApproved}
          canDeleteBudget={!hasApproved}
          blockers={blockers}
          tables={changeTables}
          canChangeTable={canChangeTable}
          nextNumber={(budget.versions[0]?.number ?? 0) + 1}
        />
      </section>

      {chosen && !showingDraft ? (
        <p className="text-sm text-muted-foreground">
          {t("versions.readOnly", { number: chosen.number })}{" "}
          <Link href={base} className="underline">
            {t("versions.backToCurrent")}
          </Link>
        </p>
      ) : null}

      {/* The key mounts each version's own tree (D9's folding, the panels): one version's state is not the other's. */}
      {tree ? (
        <BudgetTree
          key={shown?.id}
          budgetId={budget.id}
          tree={tree}
          editable={showingDraft}
          inputs={inputs}
          query={query}
          monthLabel={shown ? formatSinapiMonth(shown.table.month) : ""}
        />
      ) : null}
    </>
  );
}
