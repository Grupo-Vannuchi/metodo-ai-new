import { cookies } from "next/headers";
import { getTranslations } from "next-intl/server";
import { Settings2, Plus, Package, Archive, X } from "lucide-react";
import { requireOrgContext } from "@/lib/tenant";
import {
  getBoard,
  BOARD_STATUS_FILTERS,
  BOARD_PERIOD_FILTERS,
  type BoardStatusFilter,
  type BoardPeriodFilter,
} from "@/lib/queries/crm";
import { pipelineOptions } from "@/lib/queries/pipelines";
import { listSavedViews } from "@/lib/queries/saved-views";
import { Board } from "@/components/crm/board";
import { BoardToolbar } from "@/components/crm/board-toolbar";
import { BoardMoreMenu } from "@/components/crm/board-more-menu";
import { SavedViews } from "@/components/crm/saved-views";
import { OpportunityList, type OpportunityRow } from "@/components/crm/opportunity-list";
import { buttonVariants } from "@/components/ui/button";
import { Link } from "@/i18n/navigation";
import { resolveLocale } from "@/i18n/routing";
import { cn } from "@/lib/utils";
import { guardArea } from "@/lib/page-guards";
import { brasiliaDayRange } from "@/lib/obras/dates";

export const dynamic = "force-dynamic";

export default async function CrmPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ pipeline?: string; owner?: string; status?: string; period?: string; view?: string; q?: string; from?: string; to?: string; stage?: string }>;
}) {
  const locale = resolveLocale((await params).locale);
  const ctx = await requireOrgContext(locale);
  await guardArea(ctx, "crm", locale);
  const t = await getTranslations("crm.board");

  const sp = await searchParams;
  const mine = sp?.owner === "me";
  const status = (BOARD_STATUS_FILTERS.includes(sp?.status as BoardStatusFilter) ? sp!.status : "ACTIVE") as BoardStatusFilter;
  const period = (BOARD_PERIOD_FILTERS.includes(sp?.period as BoardPeriodFilter) ? sp!.period : "ALL") as BoardPeriodFilter;
  const view = sp?.view === "list" ? "list" : "kanban";
  const search = (sp?.q ?? "").trim().slice(0, 100);
  // Calendar date range (Brasília days "YYYY-MM-DD" from the picker). Takes precedence over the legacy `period`.
  // The server runs in UTC: the instants come from brasiliaDayRange, never from `new Date("…T00:00:00")`.
  const range = brasiliaDayRange(sp?.from, sp?.to);
  const fromStr = range.gte ? sp!.from! : "";
  const toStr = range.lte ? sp!.to! : "";

  // Fall back to the last-opened funnel (cookie) when no explicit ?pipeline.
  const cookiePid = (await cookies()).get("crm_pipeline")?.value;
  const requestedPid = sp?.pipeline || cookiePid || undefined;

  const [board, pipelines, savedViews] = await Promise.all([
    getBoard(ctx.organizationId, requestedPid, mine ? ctx.userId : undefined, { status, period, search, from: range.gte, to: range.lte }),
    pipelineOptions(ctx.organizationId),
    listSavedViews(ctx.organizationId, ctx.userId, "crm"),
  ]);

  if (!board) {
    return (
      <div className="flex flex-col gap-4">
        <h1 className="text-2xl font-bold tracking-tight">{t("title")}</h1>
        <div className="rounded-xl border border-dashed border-border p-10 text-center">
          <p className="text-muted-foreground">{t("noPipeline")}</p>
          <Link href="/app/crm/pipelines" className={cn("mt-4", buttonVariants())}>
            {t("createFunnel")}
          </Link>
        </div>
      </div>
    );
  }

  // `?stage=` narrows the list to one column (the dashboard's funnel chart links here). Only a stage of
  // the funnel on screen counts; anything else is ignored.
  const stageFilter = view === "list" ? board.columns.find((c) => c.id === sp?.stage) : undefined;
  const rows: OpportunityRow[] =
    view === "list"
      ? board.columns
          .filter((c) => !stageFilter || c.id === stageFilter.id)
          .flatMap((c) => c.cards.map((card) => ({ ...card, stageName: c.name })))
      : [];

  // The querystring for the filters currently in effect — what "save view" stores.
  const currentQuery = (() => {
    const p = new URLSearchParams();
    if (board.pipelineId) p.set("pipeline", board.pipelineId);
    if (mine) p.set("owner", "me");
    if (status !== "ACTIVE") p.set("status", status);
    if (fromStr) p.set("from", fromStr);
    if (toStr) p.set("to", toStr);
    else if (period !== "ALL") p.set("period", period);
    if (view !== "kanban") p.set("view", view);
    if (search) p.set("q", search);
    if (stageFilter) p.set("stage", stageFilter.id);
    return p.toString();
  })();
  const withoutStage = (() => {
    const p = new URLSearchParams(currentQuery);
    p.delete("stage");
    return `/app/crm?${p.toString()}`;
  })();

  return (
    // Desktop: fixed-height page so the board fills the viewport and its horizontal
    // scrollbar stays pinned at the bottom (instead of being pushed off-screen when
    // columns grow); offset ≈ the app shell's padding. Phone: the page scrolls and
    // the board gets its own height (board.tsx), since the header and filters
    // would leave it only the leftover bottom of the screen.
    <div className="flex flex-col gap-4 md:h-[calc(100dvh-4.5rem)] md:gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold tracking-tight">{t("title")}</h1>
          <p className="mt-1 text-muted-foreground">{board.pipelineName}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {/* On a phone these three live in the "⋯" menu (BoardMoreMenu). */}
          <Link href="/app/crm/closed" className={buttonVariants({ variant: "outline", className: "max-md:hidden" })}>
            <Archive className="size-4" />
            {t("closedLink")}
          </Link>
          <Link href="/app/crm/products" className={buttonVariants({ variant: "outline", className: "max-md:hidden" })}>
            <Package className="size-4" />
            {t("productsLink")}
          </Link>
          <Link href="/app/crm/pipelines" className={buttonVariants({ variant: "outline", className: "max-md:hidden" })}>
            <Settings2 className="size-4" />
            {t("managePipelines")}
          </Link>
          <Link href={`/app/crm/new?pipeline=${board.pipelineId}`} className={buttonVariants()}>
            <Plus className="size-4" />
            {t("newOpportunity")}
          </Link>
          <BoardMoreMenu />
        </div>
      </div>

      <BoardToolbar
        pipelines={pipelines}
        current={{ pipelineId: board.pipelineId, owner: mine ? "me" : "all", status, from: fromStr, to: toStr, view, search }}
        extra={<SavedViews current={currentQuery} views={savedViews} />}
      />

      {stageFilter ? (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="rounded-full bg-brand/10 px-3 py-1 font-medium text-brand">
            {t("stageFilter", { name: stageFilter.name })}
          </span>
          <Link href={withoutStage} className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground">
            <X className="size-3.5" />
            {t("clearStage")}
          </Link>
        </div>
      ) : null}

      {view === "list" ? <OpportunityList rows={rows} /> : <Board columns={board.columns} />}
    </div>
  );
}
