import { getTranslations } from "next-intl/server";
import { LayoutGrid, List } from "lucide-react";
import { requireOrgContext } from "@/lib/tenant";
import { hasModule } from "@/config/modules";
import { listTasks } from "@/lib/queries/tasks";
import { listMembers } from "@/lib/queries/organizations";
import { contactOptions } from "@/lib/queries/contacts";
import { opportunityOptions } from "@/lib/queries/crm";
import { obraOptions } from "@/lib/queries/obras";
import { canUseScreen } from "@/lib/access";
import { listTaskBoardColumns } from "@/lib/queries/task-board";
import { ensureTaskBoard, placeNewTasks, placeTasksByDeadline } from "@/lib/tasks/board";
import { TasksManager } from "@/components/tasks/tasks-manager";
import { TasksBoard } from "@/components/tasks/tasks-board";
import { Link } from "@/i18n/navigation";
import { cn } from "@/lib/utils";
import { resolveLocale } from "@/i18n/routing";
import { guardArea } from "@/lib/page-guards";

export const dynamic = "force-dynamic";

// 44px on a phone.
const segBase = "inline-flex items-center justify-center rounded-md px-2 py-1 transition-colors max-md:size-11";
const segActive = "bg-muted text-foreground";
const segIdle = "text-muted-foreground hover:text-foreground";

export default async function TasksPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ view?: string }>;
}) {
  const locale = resolveLocale((await params).locale);
  const ctx = await requireOrgContext(locale);
  // Layouts don't stop the page from rendering (Next renders them in parallel):
  // gate here too, before the board build below writes anything.
  await guardArea(ctx, "tasks", locale);
  const t = await getTranslations("tasks");
  const view = (await searchParams)?.view === "kanban" ? "kanban" : "list";

  // The board must exist (and hold the tasks' columns) before tasks are listed —
  // both views show its columns (the list uses them as tabs).
  await ensureTaskBoard(ctx.organizationId, {
    overdue: t("board.overdue"),
    today: t("board.today"),
    upcoming: t("board.upcoming"),
    nodate: t("board.nodate"),
    done: t("board.done"),
  });
  // New tasks (no column yet, from any path) go to their date's column; then
  // the overdue ones go to the overdue column, wherever they are.
  await placeNewTasks(ctx.organizationId);
  await placeTasksByDeadline(ctx.organizationId);

  const hasCrm = hasModule(ctx.modules, "crm");
  // The obra field and the obra of each task only with the Obras screen (module + member), resolved here.
  const canObras = canUseScreen(ctx, "obras");
  const [tasks, rawMembers, contacts, opportunities, columns, obras] = await Promise.all([
    listTasks(ctx.organizationId, { scope: "all", withObra: canObras }),
    listMembers(ctx.organizationId),
    hasCrm ? contactOptions(ctx.organizationId) : Promise.resolve([]),
    hasCrm ? opportunityOptions(ctx.organizationId) : Promise.resolve([]),
    listTaskBoardColumns(ctx.organizationId),
    canObras ? obraOptions(ctx.organizationId) : Promise.resolve(undefined),
  ]);

  // Anyone can assign a task to any member (users hand tasks to each other).
  const members = rawMembers;

  const header = (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{t("pageTitle")}</h1>
        <p className="mt-1 text-muted-foreground">{t("pageSubtitle")}</p>
      </div>
      <div className="flex items-center rounded-lg border border-border p-0.5">
        <Link
          href="/app/tasks"
          aria-label={t("viewList")}
          title={t("viewList")}
          aria-current={view === "list" ? "page" : undefined}
          className={cn(segBase, view === "list" ? segActive : segIdle)}
        >
          <List className="size-4" />
        </Link>
        <Link
          href="/app/tasks?view=kanban"
          aria-label={t("viewKanban")}
          title={t("viewKanban")}
          aria-current={view === "kanban" ? "page" : undefined}
          className={cn(segBase, view === "kanban" ? segActive : segIdle)}
        >
          <LayoutGrid className="size-4" />
        </Link>
      </div>
    </div>
  );

  if (view === "kanban") {
    // Height = viewport − app header − main's padding, so the board's bottom
    // (and its horizontal bar) stays on screen. Verified in the browser (Task 5).
    return (
      <div className="flex h-[calc(100dvh-7rem)] flex-col gap-6 md:h-[calc(100dvh-7.5rem-1px)]">
        {header}
        <TasksBoard tasks={tasks} columns={columns} />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      {header}
      <TasksManager
        tasks={tasks}
        members={members.map((m) => ({ id: m.userId, name: m.name }))}
        contacts={contacts}
        opportunities={opportunities}
        obras={obras}
        currentUserId={ctx.userId}
        showTabs
        hasCrm={hasCrm}
        boardColumns={columns}
      />
    </div>
  );
}
