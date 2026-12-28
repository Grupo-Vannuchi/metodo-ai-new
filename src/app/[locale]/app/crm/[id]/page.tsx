import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { Pencil, Wallet, FileText, HardHat } from "lucide-react";
import { requireOrgContext, hasRole } from "@/lib/tenant";
import { canUseScreen } from "@/lib/access";
import { obraOfOpportunity } from "@/lib/queries/obras";
import { getOpportunity, listOpportunityAttachments } from "@/lib/queries/crm";
import { getOpportunityTimeline } from "@/lib/queries/timeline";
import { OpportunityTimeline } from "@/components/crm/opportunity-timeline";
import { listMembers } from "@/lib/queries/organizations";
import { listTasks } from "@/lib/queries/tasks";
import { entriesForOpportunity } from "@/lib/queries/finance";
import { hasFeatureByModules } from "@/config/modules";
import { TasksManager } from "@/components/tasks/tasks-manager";
import { OpportunityStatusBar } from "@/components/crm/opportunity-status-bar";
import { OpportunityAttachments } from "@/components/crm/opportunity-attachments";
import { DeleteOpportunityButton } from "@/components/crm/delete-opportunity-button";
import { type OppStatus } from "@/app/actions/opportunities";
import { StartChatButton } from "@/components/inbox/start-chat-button";
import { buttonVariants } from "@/components/ui/button";
import { Link } from "@/i18n/navigation";
import { formatBRL } from "@/lib/money";
import { cn } from "@/lib/utils";
import { resolveLocale } from "@/i18n/routing";
import { needsOutcomeReason } from "@/lib/crm/opportunity-status";
import { guardArea } from "@/lib/page-guards";
import { formatCalendarDay, formatDay } from "@/lib/obras/dates";

export const dynamic = "force-dynamic";

export default async function OpportunityViewPage({
  params,
}: {
  params: Promise<{ locale: string; id: string }>;
}) {
  const { locale: rawLocale, id } = await params;
  const locale = resolveLocale(rawLocale);
  const ctx = await requireOrgContext(locale);
  await guardArea(ctx, "crm", locale);
  const t = await getTranslations("crm.opportunity");
  const tf = await getTranslations("finance");
  const canFinance = hasFeatureByModules(ctx.modules, "finance");

  const [opp, rawMembers, tasks, entries, attachments, timeline] = await Promise.all([
    getOpportunity(ctx.organizationId, id),
    listMembers(ctx.organizationId),
    listTasks(ctx.organizationId, { opportunityId: id }),
    canFinance ? entriesForOpportunity(ctx.organizationId, id) : Promise.resolve([]),
    listOpportunityAttachments(ctx.organizationId, id),
    getOpportunityTimeline(ctx.organizationId, id),
  ]);
  // Anyone can assign a task to any member (users hand tasks to each other).
  const members = rawMembers;
  if (!opp) notFound();
  // A won opportunity becomes an obra: OWNER/ADMIN with the Obras screen. When it already has one, the link opens it
  // instead of offering a second "Criar obra".
  const canCreateObra = opp.status === "WON" && hasRole(ctx.role, "ADMIN") && canUseScreen(ctx, "obras");
  const existingObra = canCreateObra ? await obraOfOpportunity(ctx.organizationId, opp.id) : null;

  // The server runs in UTC: the instants (created, closed) show their Brasília day; a stored day shows that day.
  const fields: { label: string; value: string }[] = [
    { label: t("value"), value: formatBRL(opp.value) },
    { label: t("stage"), value: opp.stageName ?? "—" },
    { label: t("owner"), value: opp.ownerName ?? "—" },
    { label: t("company"), value: opp.companyName ?? "—" },
    { label: t("contact"), value: opp.contactName ?? "—" },
    { label: t("productService"), value: opp.productServiceName ?? "—" },
    { label: t("expectedCloseDate"), value: formatCalendarDay(opp.expectedCloseDate) },
    { label: t("createdAt"), value: formatCalendarDay(opp.createdAt) },
  ];
  if (opp.closedAt) fields.push({ label: t("closedAt"), value: formatCalendarDay(opp.closedAt) });

  const financeHref = (() => {
    const today = new Date().toISOString().slice(0, 10);
    const desc = `${opp.code ? `${opp.code} - ` : ""}${opp.title}`;
    const p = new URLSearchParams({
      type: "INCOME",
      description: desc,
      amount: String(opp.value),
      opportunityId: opp.id,
      dueDate: today,
    });
    if (opp.contactId) p.set("contactId", opp.contactId);
    if (opp.companyId) p.set("companyId", opp.companyId);
    return `/app/finance/entries/new?${p.toString()}`;
  })();

  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          {opp.code ? <p className="text-sm font-medium tabular-nums text-muted-foreground">{opp.code}</p> : null}
          <h1 className="text-2xl font-bold tracking-tight">{opp.title}</h1>
        </div>
        {/* Wraps instead of running off a phone's edge (it was shrink-0). */}
        <div className="flex flex-wrap items-center gap-2">
          {opp.contactPhone ? (
            <StartChatButton phone={opp.contactPhone} name={opp.contactName ?? undefined} contactId={opp.contactId ?? undefined} />
          ) : null}
          <Link
            href={`/app/proposals/new?opportunity=${opp.id}`}
            className={buttonVariants({ variant: "outline", size: "sm" })}
          >
            <FileText className="size-4" />
            {t("newProposal")}
          </Link>
          <Link href={`/app/crm/${opp.id}/edit`} className={buttonVariants({ variant: "outline", size: "sm" })}>
            <Pencil className="size-4" />
            {t("edit")}
          </Link>
          <DeleteOpportunityButton id={opp.id} />
        </div>
      </div>

      <section className="rounded-xl border border-border bg-card p-5">
        <OpportunityStatusBar id={opp.id} status={opp.status as OppStatus} />
      </section>

      {opp.status === "WON" && (canFinance || canCreateObra) ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-green-500/40 bg-green-500/5 p-4">
          <div>
            <p className="text-sm font-medium">{t("wonTitle")}</p>
            {canFinance ? <p className="text-xs text-muted-foreground">{t("wonHint")}</p> : null}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {canFinance ? (
              <Link href={financeHref} className={buttonVariants({ size: "sm" })}>
                <Wallet className="size-4" />
                {t("generateEntry")}
              </Link>
            ) : null}
            {canCreateObra ? (
              existingObra ? (
                <Link
                  href={`/app/obras/${existingObra.id}`}
                  className={buttonVariants({ size: "sm", variant: "outline" })}
                >
                  <HardHat className="size-4" />
                  {t("openObra", { code: existingObra.code })}
                </Link>
              ) : (
                <Link href={`/app/obras/new?opp=${opp.id}`} className={buttonVariants({ size: "sm", variant: "outline" })}>
                  <HardHat className="size-4" />
                  {t("createObra")}
                </Link>
              )
            ) : null}
          </div>
        </div>
      ) : null}

      {canFinance && entries.length > 0 ? (
        <section className="rounded-xl border border-border bg-card p-5">
          <h2 className="mb-3 text-sm font-semibold">{tf("linkedEntries")}</h2>
          <ul className="divide-y divide-border">
            {entries.map((e) => {
              const overdue = e.overdue;
              return (
                <li key={e.id}>
                  <Link
                    href={`/app/finance/entries/${e.id}`}
                    className="-mx-2 flex items-center justify-between gap-3 rounded-lg px-2 py-2 text-sm transition-colors hover:bg-muted"
                  >
                    <span className="min-w-0 truncate">
                      {e.description}
                      <span className="ml-2 text-xs text-muted-foreground">{formatDay(e.dueDate)}</span>
                    </span>
                    <span className="flex shrink-0 items-center gap-2">
                      <span className={cn("tabular-nums", e.type === "INCOME" ? "text-green-600" : "text-red-600")}>
                        {formatBRL(e.amount)}
                      </span>
                      <span
                        className={cn(
                          "rounded-full px-2 py-0.5 text-xs",
                          e.status === "SETTLED"
                            ? "bg-green-500/10 text-green-600"
                            : overdue
                              ? "bg-red-500/10 text-red-600"
                              : "bg-amber-500/10 text-amber-600",
                        )}
                      >
                        {tf(`status.${e.status}.${e.type}`)}
                      </span>
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      <dl className="grid gap-x-6 gap-y-4 rounded-xl border border-border bg-card p-5 sm:grid-cols-2">
        {fields.map((f) => (
          <div key={f.label}>
            <dt className="text-xs text-muted-foreground">{f.label}</dt>
            <dd className="mt-0.5 text-sm">{f.value}</dd>
          </div>
        ))}
        {needsOutcomeReason(opp.status) && opp.outcomeReason ? (
          <div className="sm:col-span-2">
            <dt className="text-xs text-muted-foreground">{t("outcomeReason")}</dt>
            <dd className="mt-0.5 text-sm">{opp.outcomeReason}</dd>
          </div>
        ) : null}
        {opp.notes ? (
          <div className="sm:col-span-2">
            <dt className="text-xs text-muted-foreground">{t("notes")}</dt>
            <dd className="mt-0.5 whitespace-pre-wrap text-sm">{opp.notes}</dd>
          </div>
        ) : null}
      </dl>

      <OpportunityAttachments opportunityId={opp.id} attachments={attachments} />

      <section className="rounded-xl border border-border bg-card p-5">
        <TasksManager
          tasks={tasks}
          members={members.map((m) => ({ id: m.userId, name: m.name }))}
          fixed={{ opportunityId: opp.id, contactId: opp.contactId ?? undefined, companyId: opp.companyId ?? undefined }}
          currentUserId={ctx.userId}
        />
      </section>

      <OpportunityTimeline events={timeline} locale={locale} />
    </div>
  );
}
