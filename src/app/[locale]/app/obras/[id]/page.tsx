import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { Pencil, Plus } from "lucide-react";
import { requireOrgContext, hasRole } from "@/lib/tenant";
import { hasFeatureByModules, hasModule } from "@/config/modules";
import { canUseScreen } from "@/lib/access";
import { guardArea } from "@/lib/page-guards";
import { getObra, listObraDocuments, obraLinkNumbers } from "@/lib/queries/obras";
import { listTasks } from "@/lib/queries/tasks";
import { listMembers } from "@/lib/queries/organizations";
import { listRdos, obraRdoStats } from "@/lib/queries/rdos";
import { listOccurrences, openOccurrenceCount } from "@/lib/queries/occurrences";
import { listObraTimeline } from "@/lib/queries/obra-timeline";
import { listObraSchedule, obraPlanNumbers } from "@/lib/queries/obra-activities";
import { obraBudgetSource } from "@/lib/queries/budget-obra";
import { countOpenObraRequests, listObraRequests, obraPurchases } from "@/lib/queries/purchase-requests";
import { obraCostTotal, obraCostView } from "@/lib/queries/obra-cost";
import { contractProposalOptions, getObraContract } from "@/lib/queries/obra-contracts";
import { brasiliaDay, dateToDay, daysSince, formatDay } from "@/lib/obras/dates";
import { defaultRdoPeriod } from "@/lib/obras/rdo-period";
import { ObraDocuments } from "@/components/obras/obra-documents";
import { RdoList } from "@/components/obras/rdo-list";
import { RdoNew } from "@/components/obras/rdo-new";
import { OccurrenceList } from "@/components/obras/occurrence-list";
import { ObraTimeline } from "@/components/obras/obra-timeline";
import { ScheduleView } from "@/components/obras/schedule-view";
import { ObraCurves } from "@/components/obras/obra-curves";
import { ObraPlanSummary } from "@/components/obras/obra-plan-summary";
import { ObraPurchases } from "@/components/obras/obra-purchases";
import { ObraCosts } from "@/components/obras/obra-costs";
import { ObraContract } from "@/components/obras/obra-contract";
import { ObraTabs } from "@/components/obras/obra-tabs";
import { ObraMap } from "@/components/obras/obra-map";
import { RdoPeriodPdf } from "@/components/obras/rdo-period-pdf";
import { TasksManager } from "@/components/tasks/tasks-manager";
import { OBRA_STATUS_STYLE } from "@/components/obras/status-style";
import { buttonVariants } from "@/components/ui/button";
import { KPI_CARD, KPI_VALUE } from "@/components/ui/kpi";
import { Link } from "@/i18n/navigation";
import { formatBRL } from "@/lib/money";
import { cn } from "@/lib/utils";
import { resolveLocale } from "@/i18n/routing";

export const dynamic = "force-dynamic";

const TABS = ["geral", "planejamento", "custos", "contrato", "rdo", "ocorrencias", "compras", "tarefas", "documentos", "linha"] as const;
type Tab = (typeof TABS)[number];

export default async function ObraPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string; id: string }>;
  searchParams: Promise<{ tab?: string; antes?: string }>;
}) {
  const { locale: rawLocale, id } = await params;
  const locale = resolveLocale(rawLocale);
  const ctx = await requireOrgContext(locale);
  // Repeated from the layout on purpose (it does not decide whether this page renders).
  await guardArea(ctx, "obras", locale);
  const t = await getTranslations("obras");
  const sp = await searchParams;
  // Each link block needs its own screen (resolved here, never in the client).
  const canTasks = canUseScreen(ctx, "tasks");
  const canFinance = canUseScreen(ctx, "finance");
  const canSupplies = canUseScreen(ctx, "supplies");
  // The Compras tab only when the company has Suprimentos (etapa 3 §1): resolved here, never in the client.
  const hasSupplies = hasModule(ctx.modules, "supplies");
  const isAdmin = hasRole(ctx.role, "ADMIN");
  // The contract value is for OWNER/ADMIN and whoever has the finance screen (spec §4).
  const showValue = isAdmin || canUseScreen(ctx, "finance");
  // The Custos tab only with the finance screen (etapa 4 §4), even for OWNER/ADMIN: the spent lives in Finance.
  // The Contrato tab only with showValue (contratos §5.7): the money rule of the obra.
  const tabs = TABS.filter(
    (k) =>
      (k !== "tarefas" || canTasks) &&
      (k !== "compras" || hasSupplies) &&
      (k !== "custos" || canFinance) &&
      (k !== "contrato" || showValue),
  );
  const tab: Tab = (tabs as readonly string[]).includes(sp.tab ?? "") ? (sp.tab as Tab) : "geral";

  const obra = await getObra(ctx.organizationId, id);
  if (!obra) notFound();
  const open = obra.status !== "DONE" && obra.status !== "ARCHIVED";
  // A purchase's total only for supplies or OWNER/ADMIN (etapa 3 §2): for the others the query drops the field.
  const [requests, purchases] =
    tab === "compras"
      ? await Promise.all([
          listObraRequests(ctx.organizationId, id),
          obraPurchases(ctx.organizationId, id, { withTotal: canSupplies || isAdmin }),
        ])
      : [[], []];
  // Without showValue every amount is dropped by the query itself, before anything reaches the client (the weights
  // and the financial curve still use them, spec §3/§4); the expenses are read only with the finance screen.
  const schedule =
    tab === "planejamento"
      ? await listObraSchedule(ctx.organizationId, id, { withBudget: showValue, withPaid: canFinance, closed: !open })
      : null;
  // Plan 7e (D10): where the schedule's planned values came from; the link only with the budget's screen.
  const budgetSource =
    tab === "planejamento" && obra.budgetVersionId ? await obraBudgetSource(ctx.organizationId, obra.budgetVersionId) : null;
  const canBudgets = canUseScreen(ctx, "orcamentos");
  const plan = tab === "geral" ? await obraPlanNumbers(ctx.organizationId, id, !open) : null;
  // The obra's cost (etapa 4 §3/§4) only with the finance screen: without it the query does not even run.
  const cost = tab === "custos" && canFinance ? await obraCostView(ctx.organizationId, id) : null;
  // The Contrato tab (contratos §5.7): the contract; without one, OWNER/ADMIN get the form's proposals (CRM only).
  const contract = tab === "contrato" ? await getObraContract(ctx.organizationId, id) : null;
  const proposals =
    tab === "contrato" && !contract && isAdmin && obra.status !== "ARCHIVED" && hasModule(ctx.modules, "crm")
      ? await contractProposalOptions(ctx.organizationId, { opportunityId: obra.opportunityId, companyId: obra.companyId })
      : [];
  const costTotal = tab === "geral" && canFinance ? await obraCostTotal(ctx.organizationId, id) : null;
  const documents = tab === "documentos" ? await listObraDocuments(ctx.organizationId, id) : [];
  const rdos = tab === "rdo" ? await listRdos(ctx.organizationId, id) : [];
  const stats = tab === "geral" ? await obraRdoStats(ctx.organizationId, id) : null;
  const occurrences = tab === "ocorrencias" ? await listOccurrences(ctx.organizationId, id) : [];
  const before = sp.antes && !Number.isNaN(Date.parse(sp.antes)) ? new Date(sp.antes) : null;
  const timeline = tab === "linha" ? await listObraTimeline(ctx.organizationId, id, before) : null;
  const openOccurrences = tab === "geral" ? await openOccurrenceCount(ctx.organizationId, id) : 0;
  const links =
    tab === "geral"
      ? await obraLinkNumbers(ctx.organizationId, id, { finance: canFinance, supplies: canSupplies, tasks: canTasks })
      : null;
  // Open purchase requests (etapa 3 §4): only with the company having Suprimentos; DORMANT hides it, the data stays.
  const openRequests = tab === "geral" && hasSupplies ? await countOpenObraRequests(ctx.organizationId, id) : null;
  const [obraTasks, members] =
    tab === "tarefas"
      ? await Promise.all([listTasks(ctx.organizationId, { obraId: id, withObra: true }), listMembers(ctx.organizationId)])
      : [[], []];

  const days = daysSince(obra.startDate);
  const address = [
    [obra.street, obra.number].filter(Boolean).join(", "),
    obra.complement,
    obra.neighborhood,
    [obra.city, obra.uf].filter(Boolean).join("/"),
    obra.zip,
  ]
    .filter(Boolean)
    .join(" · ");
  const general: [string, string | null][] = [
    [t("general.client"), obra.companyName],
    [t("general.contact"), obra.contactName],
    [t("general.technicalLead"), obra.technicalLeadName],
    [t("general.foreman"), obra.foremanName],
    [t("general.art"), obra.artNumber],
    [t("general.address"), address || null],
    [
      t("general.period"),
      obra.startDate || obra.endDate ? `${formatDay(obra.startDate)} – ${formatDay(obra.endDate)}` : null,
    ],
    [t("general.workHours"), obra.workStart || obra.workEnd ? `${obra.workStart ?? "—"} – ${obra.workEnd ?? "—"}` : null],
  ];
  if (showValue) {
    general.push([t("general.contractValue"), obra.contractValue != null ? formatBRL(obra.contractValue) : null]);
  }

  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm tabular-nums text-muted-foreground">{obra.code}</p>
          <h1 className="text-2xl font-bold tracking-tight">{obra.name}</h1>
          <span
            className={cn("mt-1 inline-block rounded-full px-2 py-0.5 text-xs font-medium", OBRA_STATUS_STYLE[obra.status])}
          >
            {t(`status.${obra.status}`)}
          </span>
        </div>
        {isAdmin ? (
          <Link href={`/app/obras/${obra.id}/edit`} className={buttonVariants({ variant: "outline" })}>
            <Pencil className="size-4" />
            {t("edit")}
          </Link>
        ) : null}
      </div>

      <ObraTabs
        label={t("tabs.label")}
        active={tab}
        tabs={tabs.map((k) => ({
          key: k,
          href: k === "geral" ? `/app/obras/${obra.id}` : `/app/obras/${obra.id}?tab=${k}`,
          label: t(`tabs.${k}`),
        }))}
      />

      {tab === "geral" ? (
        <div className="flex flex-col gap-4">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
            {(
              [
                [t("general.daysElapsed"), days != null ? String(days) : t("general.notStarted")],
                [t("general.rdoTotal"), String(stats?.total ?? 0)],
                [t("general.rdoAwaiting"), String(stats?.awaiting ?? 0)],
                [
                  t("general.rdoLabor"),
                  stats?.lastLabor != null
                    ? t("general.rdoLaborValue", { last: stats.lastLabor, avg: stats.avgLabor7 ?? 0 })
                    : "—",
                ],
                [t("general.occurrencesOpen"), String(openOccurrences)],
              ] as [string, string][]
            ).map(([label, value]) => (
              <div key={label} className="rounded-xl border border-border bg-card p-4">
                <p className="text-xs text-muted-foreground">{label}</p>
                <p className="text-xl font-semibold tabular-nums">{value}</p>
              </div>
            ))}
          </div>
          {plan ? <ObraPlanSummary obraId={obra.id} plan={plan} /> : null}
          {costTotal || links?.finance || links?.purchases || links?.openTasks != null || openRequests != null ? (
            <div className="flex flex-col gap-2">
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
                {costTotal ? (
                  <Link
                    href={`/app/obras/${obra.id}?tab=custos`}
                    data-card="cost"
                    className={cn(
                      KPI_CARD,
                      "flex flex-col rounded-xl border border-border bg-card p-4 hover:bg-muted/40",
                    )}
                  >
                    <span className="text-xs text-muted-foreground">{t("general.cost")}</span>
                    <span className={cn("font-semibold", KPI_VALUE.xl)}>
                      {formatBRL((costTotal.committed + costTotal.spent) / 100)}
                    </span>
                    {costTotal.usedPercent !== null ? (
                      <span
                        className={cn(
                          "text-xs tabular-nums",
                          costTotal.usedPercent > 100
                            ? "font-semibold text-red-600 dark:text-red-400"
                            : "text-muted-foreground",
                        )}
                      >
                        {t("general.costOf", {
                          planned: formatBRL(costTotal.planned / 100),
                          percent: costTotal.usedPercent,
                        })}
                      </span>
                    ) : null}
                  </Link>
                ) : null}
                {(
                  [
                    ...(links?.finance
                      ? [
                          [t("general.received"), formatBRL(links.finance.received)],
                          [t("general.receivable"), formatBRL(links.finance.receivable)],
                          [t("general.paid"), formatBRL(links.finance.paid)],
                          [t("general.payable"), formatBRL(links.finance.payable)],
                        ]
                      : []),
                    ...(links?.purchases
                      ? [
                          [
                            t("general.purchasesOpen"),
                            t("general.purchasesOpenValue", {
                              count: links.purchases.count,
                              total: formatBRL(links.purchases.total),
                            }),
                          ],
                        ]
                      : []),
                    ...(openRequests != null ? [[t("general.requestsOpen"), String(openRequests)]] : []),
                    ...(links?.openTasks != null ? [[t("general.tasksOpen"), String(links.openTasks)]] : []),
                  ] as [string, string][]
                ).map(([label, value]) => (
                  <div key={label} className={cn(KPI_CARD, "rounded-xl border border-border bg-card p-4")}>
                    <p className="text-xs text-muted-foreground">{label}</p>
                    <p className={cn("font-semibold", KPI_VALUE.xl)}>{value}</p>
                  </div>
                ))}
              </div>
              {links?.finance ? (
                <Link
                  href={`/app/finance/entries/new?obraId=${obra.id}`}
                  className="inline-flex items-center gap-1 self-start text-sm text-brand hover:underline max-md:min-h-11"
                >
                  <Plus className="size-4" />
                  {t("general.newEntry")}
                </Link>
              ) : null}
            </div>
          ) : null}
          {stats?.lastDate ? (
            <p className="text-xs text-muted-foreground">
              {t("general.rdoLast", { day: formatDay(stats.lastDate) })}
            </p>
          ) : null}
          <dl className="grid gap-x-6 gap-y-3 rounded-xl border border-border bg-card p-5 sm:grid-cols-2">
            {general.map(([label, value]) => (
              <div key={label}>
                <dt className="text-xs text-muted-foreground">{label}</dt>
                <dd className="text-sm">{value ?? "—"}</dd>
              </div>
            ))}
          </dl>
          {obra.latitude != null && obra.longitude != null ? <ObraMap lat={obra.latitude} lng={obra.longitude} /> : null}
          {obra.notes ? (
            <div className="rounded-xl border border-border bg-card p-5">
              <p className="mb-1 text-xs text-muted-foreground">{t("general.notes")}</p>
              <p className="whitespace-pre-wrap text-sm">{obra.notes}</p>
            </div>
          ) : null}
        </div>
      ) : tab === "planejamento" ? (
        <div className="flex flex-col gap-4">
          {budgetSource ? (
            <p className="text-sm text-muted-foreground">
              {canBudgets ? (
                <Link href={`/app/orcamentos/${budgetSource.budgetId}?versao=${budgetSource.number}`} className="underline">
                  {t("schedule.fromBudget", { code: budgetSource.code, number: budgetSource.number })}
                </Link>
              ) : (
                t("schedule.fromBudget", { code: budgetSource.code, number: budgetSource.number })
              )}
            </p>
          ) : null}
          {schedule ? <ObraCurves curve={schedule.curve} closed={!open} /> : null}
          <ScheduleView
            obraId={obra.id}
            rows={schedule?.rows ?? []}
            weightsBy={schedule?.weightsBy ?? null}
            canEdit={isAdmin && open}
            showBudget={showValue}
            closed={!open}
          />
        </div>
      ) : tab === "custos" ? (
        cost ? <ObraCosts cost={cost} canOpenPurchases={canSupplies} /> : null
      ) : tab === "contrato" ? (
        <ObraContract
          obraId={obra.id}
          view={contract}
          canEdit={isAdmin && obra.status !== "ARCHIVED"}
          archived={obra.status === "ARCHIVED"}
          finance={hasFeatureByModules(ctx.modules, "finance")}
          canOpenEntries={canFinance}
          prefill={{
            originalCents: obra.contractValue != null ? Math.round(obra.contractValue * 100) : 0,
            startDate: obra.startDate ? dateToDay(obra.startDate) : "",
            endDate: obra.endDate ? dateToDay(obra.endDate) : "",
          }}
          proposals={proposals}
          obraHasClient={obra.companyId !== null || obra.contactId !== null}
        />
      ) : tab === "rdo" ? (
        <div className="flex flex-col gap-4">
          <RdoNew obraId={obra.id} today={brasiliaDay()} canCreate={open} />
          {rdos.length > 0 ? <RdoPeriodPdf obraId={obra.id} {...defaultRdoPeriod()} today={brasiliaDay()} /> : null}
          <RdoList obraId={obra.id} rows={rdos} />
        </div>
      ) : tab === "ocorrencias" ? (
        <OccurrenceList obraId={obra.id} rows={occurrences} canCreate={open} />
      ) : tab === "compras" ? (
        <ObraPurchases
          obraId={obra.id}
          requests={requests}
          purchases={purchases}
          canCreate={open}
          canOpenPurchases={canSupplies}
        />
      ) : tab === "tarefas" ? (
        <TasksManager
          tasks={obraTasks}
          members={members.map((m) => ({ id: m.userId, name: m.name }))}
          fixed={{ obraId: obra.id }}
          currentUserId={ctx.userId}
          showTabs
        />
      ) : tab === "linha" ? (
        <ObraTimeline obraId={obra.id} events={timeline?.events ?? []} next={timeline?.next ?? null} />
      ) : (
        <ObraDocuments
          obraId={obra.id}
          documents={documents.map((d) => ({
            id: d.id,
            name: d.name,
            size: d.size,
            createdAt: d.createdAt,
            uploadedByName: d.uploadedByName,
            canDelete: d.uploadedById === ctx.userId || isAdmin,
          }))}
        />
      )}
    </>
  );
}
