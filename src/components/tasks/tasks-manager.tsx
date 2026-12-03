"use client";

import { useState, useTransition } from "react";
import { Check, CircleCheck, Pencil, Trash2, Plus, X, Link2, ListChecks, Paperclip, Repeat, AlarmClock, Star, HardHat } from "lucide-react";
import { useTranslations } from "next-intl";
import { Link, useRouter } from "@/i18n/navigation";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input, Label, Textarea } from "@/components/ui/field";
import { useConfirm } from "@/components/ui/confirm";
import { usePaged, Pager } from "@/components/ui/client-pager";
import { useRealtime } from "@/components/app/realtime-provider";
import { createTask, updateTask, toggleTask, deleteTask } from "@/app/actions/tasks";
import type { TaskRow } from "@/lib/queries/tasks";
import { tasksOfColumn, type BoardColumn } from "@/lib/tasks/board-core";
import { withCurrentOption } from "@/lib/forms/with-current-option";

type Option = { id: string; name: string };
type Fixed = { contactId?: string; companyId?: string; opportunityId?: string; obraId?: string };
type Tab = "open" | "today" | "overdue" | "upcoming" | "done";

const TYPES = ["CALL", "MEETING", "EMAIL", "WHATSAPP", "FOLLOWUP", "OTHER"] as const;
const PRIORITIES = ["LOW", "MEDIUM", "HIGH"] as const;
const STATUSES = ["TODO", "IN_PROGRESS", "DONE"] as const;
const RECURRENCES = ["NONE", "DAILY", "WEEKLY", "MONTHLY", "YEARLY"] as const;

const PRIO_CLS: Record<string, string> = {
  HIGH: "bg-red-500/15 text-red-600",
  MEDIUM: "bg-amber-500/15 text-amber-600",
  LOW: "bg-muted text-muted-foreground",
};

function reminderDue(d: Date | string | null, done: boolean) {
  return !done && d != null && new Date(d).getTime() <= Date.now();
}

const selectCls = cn(
  "h-[42px] w-full rounded-lg border border-border bg-card px-3 text-sm",
  "focus-visible:border-brand focus-visible:outline-none",
);

const toLocal = (d: Date | string | null) =>
  d ? new Date(d).toISOString().slice(0, 16) : "";

function isOverdue(d: Date | string | null, done: boolean) {
  return !done && d != null && new Date(d).getTime() < Date.now();
}

/** Whether a task belongs to one of the deadline tabs (hub / non-board lists). */
function inDeadlineTab(x: TaskRow, tab: Tab): boolean {
  const done = x.doneAt != null;
  if (tab === "done") return done;
  if (done) return false;
  if (tab === "overdue") return isOverdue(x.dueDate, false);
  if (tab === "today") {
    if (!x.dueDate) return false;
    const d = new Date(x.dueDate);
    const now = new Date();
    return d.toDateString() === now.toDateString();
  }
  if (tab === "upcoming") {
    if (!x.dueDate) return true;
    const d = new Date(x.dueDate);
    d.setHours(0, 0, 0, 0);
    const tmr = new Date();
    tmr.setHours(0, 0, 0, 0);
    tmr.setDate(tmr.getDate() + 1);
    return d.getTime() >= tmr.getTime();
  }
  return true; // open
}

export function TasksManager({
  tasks,
  members,
  contacts = [],
  opportunities = [],
  obras,
  fixed,
  currentUserId,
  showTabs = false,
  pageSize,
  hasCrm = true,
  boardColumns,
}: {
  tasks: TaskRow[];
  members: Option[];
  contacts?: Option[];
  opportunities?: Option[];
  /** The obras to link to, resolved by the server with the Obras screen; absent = no obra field nor obra link. */
  obras?: Option[];
  fixed?: Fixed;
  currentUserId: string;
  showTabs?: boolean;
  /** When set, paginate the list at this size (opt-in; default = no paging). */
  pageSize?: number;
  /** Show the CRM links (contact/opportunity) — only with the CRM module. */
  hasCrm?: boolean;
  /** With `showTabs`: use the kanban's columns as the tabs (one tab per column,
   * holding that column's tasks) instead of the deadline tabs. Only /app/tasks. */
  boardColumns?: BoardColumn[];
}) {
  const t = useTranslations("tasks");
  const tc = useTranslations("common");
  const router = useRouter();
  const confirm = useConfirm();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [formKey, setFormKey] = useState(0);
  const [tab, setTab] = useState<Tab>("open");
  // Kanban-column tabs: the first column opens, and it's the fallback when the
  // open column gets deleted on the board.
  const columnTabs = showTabs && boardColumns && boardColumns.length > 0 ? boardColumns : null;
  const [columnTab, setColumnTab] = useState<string | null>(null);
  const activeColumnId = columnTabs
    ? (columnTabs.find((c) => c.id === columnTab) ?? columnTabs[0]).id
    : null;

  const editing = editingId ? tasks.find((x) => x.id === editingId) ?? null : null;
  const formOpen = adding || editing != null;
  // The current links always among the options: a select without its value sends "" and saving would clear it
  // (a won opportunity is not in the list of open ones). A gone record shows as removed, keeping its id.
  const contactOptions = withCurrentOption(
    contacts,
    editing?.contactId ? { id: editing.contactId, name: editing.contactName ?? tc("removedRecord") } : null,
  );
  const opportunityOptions = withCurrentOption(
    opportunities,
    editing?.opportunityId ? { id: editing.opportunityId, name: editing.opportunityTitle ?? tc("removedRecord") } : null,
  );
  const obraOptions = obras
    ? withCurrentOption(
        obras,
        editing?.obraId ? { id: editing.obraId, name: editing.obraLabel ?? tc("removedRecord") } : null,
      )
    : null;
  // The link fields of the free form: the assignee, the CRM pair and the obra.
  const linkFields = 1 + (hasCrm ? 2 : 0) + (obraOptions ? 1 : 0);

  // Live task updates from other users — but don't refresh over an open form.
  useRealtime("tasks", () => {
    if (!formOpen) router.refresh();
  });

  const filtered =
    columnTabs && activeColumnId
      ? tasksOfColumn(tasks, activeColumnId, columnTabs)
      : tasks.filter((x) => inDeadlineTab(x, tab));

  // Opt-in client pagination (resets to page 1 when the tab filter changes).
  const { pageItems, page, setPage, totalPages } = usePaged(
    filtered,
    pageSize ?? Number.MAX_SAFE_INTEGER,
    activeColumnId ?? tab,
  );

  function closeForm() {
    setEditingId(null);
    setAdding(false);
    setError(null);
    setFormKey((k) => k + 1);
  }

  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    setError(null);
    start(async () => {
      const r = editing ? await updateTask(editing.id, fd) : await createTask(fd);
      if (r.ok) {
        closeForm();
        router.refresh();
      } else {
        setError(t(`error.${r.error}`));
      }
    });
  }

  function onToggle(task: TaskRow) {
    start(async () => {
      await toggleTask(task.id, task.doneAt == null);
      router.refresh();
    });
  }

  async function onDelete(task: TaskRow) {
    if (!(await confirm({ description: t("deleteConfirm", { title: task.title }), confirmLabel: t("delete"), variant: "danger" })))
      return;
    start(async () => {
      await deleteTask(task.id);
      router.refresh();
    });
  }

  const tabCls = (active: boolean) =>
    cn(
      "rounded-lg px-3 py-1.5 text-sm transition-colors max-md:min-h-11",
      active ? "bg-brand/10 font-medium text-brand" : "text-muted-foreground hover:bg-muted",
    );

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {columnTabs ? (
          // On a phone the tabs take the whole row (scrolling sideways) and "Nova tarefa" goes below.
          <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto max-md:basis-full">
            {columnTabs.map((c) => (
              <button
                key={c.id}
                type="button"
                className={cn(tabCls(activeColumnId === c.id), "inline-flex shrink-0 items-center gap-1 whitespace-nowrap")}
                aria-pressed={activeColumnId === c.id}
                onClick={() => setColumnTab(c.id)}
              >
                {c.name}
                {c.isEntrance ? <Star className="size-3 fill-amber-400 text-amber-400" aria-label={t("board.entrance")} /> : null}
                {c.isDone ? <CircleCheck className="size-3 text-emerald-600" aria-label={t("board.doneColumn")} /> : null}
              </button>
            ))}
          </div>
        ) : showTabs ? (
          <div className="flex flex-wrap items-center gap-1">
            {(["open", "today", "overdue", "upcoming", "done"] as Tab[]).map((s) => (
              <button key={s} type="button" className={tabCls(tab === s)} aria-pressed={tab === s} onClick={() => setTab(s)}>
                {t(`tab.${s}`)}
              </button>
            ))}
          </div>
        ) : (
          <h2 className="text-sm font-semibold">{t("title")}</h2>
        )}
        {!formOpen ? (
          <Button type="button" size="sm" onClick={() => setAdding(true)}>
            <Plus className="size-4" />
            {t("newTask")}
          </Button>
        ) : null}
      </div>

      {formOpen ? (
        <form
          key={formKey}
          onSubmit={onSubmit}
          className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4"
        >
          {fixed?.contactId ? <input type="hidden" name="contactId" value={fixed.contactId} /> : null}
          {fixed?.companyId ? <input type="hidden" name="companyId" value={fixed.companyId} /> : null}
          {fixed?.opportunityId ? <input type="hidden" name="opportunityId" value={fixed.opportunityId} /> : null}
          {fixed?.obraId ? <input type="hidden" name="obraId" value={fixed.obraId} /> : null}

          <div>
            <Label htmlFor="title">{t("field.title")}</Label>
            <Input id="title" name="title" defaultValue={editing?.title ?? ""} required maxLength={200} />
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <Label htmlFor="startDate">{t("field.startDate")}</Label>
              <Input id="startDate" name="startDate" type="datetime-local" defaultValue={toLocal(editing?.startDate ?? null)} />
            </div>
            <div>
              <Label htmlFor="dueDate">{t("field.dueDate")}</Label>
              <Input id="dueDate" name="dueDate" type="datetime-local" defaultValue={toLocal(editing?.dueDate ?? null)} />
            </div>
            <div>
              <Label htmlFor="reminderAt">{t("field.reminder")}</Label>
              <Input id="reminderAt" name="reminderAt" type="datetime-local" defaultValue={toLocal(editing?.reminderAt ?? null)} />
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <Label htmlFor="status">{t("field.status")}</Label>
              <select id="status" name="status" defaultValue={editing?.status ?? "TODO"} className={selectCls}>
                {STATUSES.map((s) => (
                  <option key={s} value={s}>{t(`status.${s}`)}</option>
                ))}
              </select>
            </div>
            <div>
              <Label htmlFor="type">{t("field.type")}</Label>
              <select id="type" name="type" defaultValue={editing?.type ?? "FOLLOWUP"} className={selectCls}>
                {TYPES.map((ty) => (
                  <option key={ty} value={ty}>{t(`type.${ty}`)}</option>
                ))}
              </select>
            </div>
            <div>
              <Label htmlFor="priority">{t("field.priority")}</Label>
              <select id="priority" name="priority" defaultValue={editing?.priority ?? "MEDIUM"} className={selectCls}>
                {PRIORITIES.map((p) => (
                  <option key={p} value={p}>{t(`priority.${p}`)}</option>
                ))}
              </select>
            </div>
            <div>
              <Label htmlFor="recurrence">{t("field.recurrence")}</Label>
              <select id="recurrence" name="recurrence" defaultValue={editing?.recurrence ?? "NONE"} className={selectCls}>
                {RECURRENCES.map((r) => (
                  <option key={r} value={r}>{t(`recurrence.${r}`)}</option>
                ))}
              </select>
            </div>
          </div>
          <div
            className={cn(
              "grid gap-3",
              fixed ? "sm:grid-cols-1" : linkFields === 4 ? "sm:grid-cols-2 lg:grid-cols-4" : "sm:grid-cols-3",
            )}
          >
            <div>
              <Label htmlFor="assignedToId">{t("field.assignee")}</Label>
              <select id="assignedToId" name="assignedToId" defaultValue={editing?.assignedToId ?? currentUserId} className={selectCls}>
                {members.map((m) => (
                  <option key={m.id} value={m.id}>{m.name}</option>
                ))}
              </select>
            </div>
            {!fixed && hasCrm ? (
              <>
                <div>
                  <Label htmlFor="contactId">{t("field.contact")}</Label>
                  <select id="contactId" name="contactId" defaultValue={editing?.contactId ?? ""} className={selectCls}>
                    <option value="">—</option>
                    {contactOptions.map((c) => (
                      <option key={c.id} value={c.id}>{c.name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <Label htmlFor="opportunityId">{t("field.opportunity")}</Label>
                  <select id="opportunityId" name="opportunityId" defaultValue={editing?.opportunityId ?? ""} className={selectCls}>
                    <option value="">—</option>
                    {opportunityOptions.map((o) => (
                      <option key={o.id} value={o.id}>{o.name}</option>
                    ))}
                  </select>
                </div>
              </>
            ) : null}
            {!fixed && obraOptions ? (
              <div>
                <Label htmlFor="obraId">{t("field.obra")}</Label>
                <select id="obraId" name="obraId" defaultValue={editing?.obraId ?? ""} className={selectCls}>
                  <option value="">—</option>
                  {obraOptions.map((o) => (
                    <option key={o.id} value={o.id}>{o.name}</option>
                  ))}
                </select>
              </div>
            ) : null}
          </div>

          <div>
            <Label htmlFor="description">{t("field.description")}</Label>
            <Textarea
              id="description"
              name="description"
              rows={4}
              maxLength={20000}
              defaultValue={editing?.description ?? ""}
              placeholder={t("descriptionHint")}
            />
          </div>

          {error ? <p role="alert" className="text-sm text-red-500">{error}</p> : null}
          <div className="flex gap-2">
            <Button type="submit" size="sm" disabled={pending}>
              {pending ? t("saving") : t("save")}
            </Button>
            <button
              type="button"
              onClick={closeForm}
              className="inline-flex items-center gap-1 px-2 text-sm text-muted-foreground hover:text-foreground max-md:min-h-11"
            >
              <X className="size-4" />
              {t("cancel")}
            </button>
          </div>
        </form>
      ) : null}

      {filtered.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
          {t("empty")}
        </p>
      ) : (
        <ul className="flex flex-col gap-1.5">
          {pageItems.map((task) => {
            const done = task.doneAt != null;
            const overdue = isOverdue(task.dueDate, done);
            return (
              <li
                key={task.id}
                onClick={(e) => {
                  if ((e.target as HTMLElement).closest("button, a")) return;
                  router.push(`/app/tasks/${task.id}`);
                }}
                title={t("openHint")}
                className="hover-lift flex cursor-pointer items-start gap-3 rounded-lg border border-border bg-card p-3 hover:border-brand/40"
              >
                <button
                  type="button"
                  onClick={() => onToggle(task)}
                  disabled={pending}
                  aria-label={done ? t("reopenAria", { title: task.title }) : t("completeAria", { title: task.title })}
                  // A 44px hit area around the same 20px box (the negative margin keeps the layout).
                  className="group/check -mx-3 -mb-3 -mt-2.5 shrink-0 p-3"
                >
                  <span
                    className={cn(
                      "flex size-5 items-center justify-center rounded-md border transition-colors",
                      done ? "border-green-500 bg-green-500 text-white" : "border-border group-hover/check:border-brand",
                    )}
                  >
                    {done ? <Check className="size-3.5" /> : null}
                  </span>
                </button>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    {/* A real link: the item's click is mouse-only. */}
                    <Link
                      href={`/app/tasks/${task.id}`}
                      className={cn("text-sm font-medium hover:underline", done && "text-muted-foreground line-through")}
                    >
                      {task.title}
                    </Link>
                    {!done && task.status === "IN_PROGRESS" ? (
                      <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium text-amber-600">
                        {t("status.IN_PROGRESS")}
                      </span>
                    ) : null}
                    {!done ? (
                      <span className={cn("rounded-full px-2 py-0.5 text-[10px] font-medium", PRIO_CLS[task.priority] ?? "bg-muted text-muted-foreground")}>
                        {t(`priority.${task.priority}`)}
                      </span>
                    ) : null}
                  </div>
                  {!done && task.progress > 0 ? (
                    <div className="mt-1.5 flex items-center gap-2">
                      <div className="h-1.5 w-full max-w-48 overflow-hidden rounded-full bg-muted">
                        <div className="h-full rounded-full bg-brand transition-all" style={{ width: `${task.progress}%` }} />
                      </div>
                      <span className="text-[11px] tabular-nums text-muted-foreground">{task.progress}%</span>
                    </div>
                  ) : null}
                  <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
                    {task.dueDate ? (
                      <span className={cn(overdue && "font-medium text-red-600")}>
                        {new Date(task.dueDate).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}
                      </span>
                    ) : null}
                    <span className="rounded bg-muted px-1.5 py-0.5">{t(`type.${task.type}`)}</span>
                    {task.checklistTotal > 0 ? (
                      <span className="inline-flex items-center gap-0.5">
                        <ListChecks className="size-3" />
                        {t("checklist.count", { done: task.checklistDone, total: task.checklistTotal })}
                      </span>
                    ) : null}
                    {task.attachmentCount > 0 ? (
                      <span className="inline-flex items-center gap-0.5">
                        <Paperclip className="size-3" />
                        {task.attachmentCount}
                      </span>
                    ) : null}
                    {task.recurrence !== "NONE" ? <Repeat className="size-3" aria-label={t("recurring")} /> : null}
                    {reminderDue(task.reminderAt, done) ? (
                      <span className="inline-flex items-center gap-0.5 text-amber-600">
                        <AlarmClock className="size-3" />
                      </span>
                    ) : null}
                    {task.assignedToName ? <span>· {task.assignedToName}</span> : null}
                    {!fixed && hasCrm && (task.opportunityTitle || task.contactName) ? (
                      <span className="inline-flex items-center gap-0.5">
                        <Link2 className="size-3" />
                        {task.opportunityId ? (
                          <Link href={`/app/crm/${task.opportunityId}`} className="hover:underline max-md:inline-block max-md:py-2">{task.opportunityTitle}</Link>
                        ) : task.contactId ? (
                          <Link href={`/app/contacts/${task.contactId}`} className="hover:underline max-md:inline-block max-md:py-2">{task.contactName}</Link>
                        ) : null}
                      </span>
                    ) : null}
                    {obras && !fixed?.obraId && task.obraId && task.obraLabel ? (
                      <span className="inline-flex items-center gap-0.5">
                        <HardHat className="size-3" />
                        <Link href={`/app/obras/${task.obraId}`} className="hover:underline max-md:inline-block max-md:py-2">
                          {task.obraLabel}
                        </Link>
                      </span>
                    ) : null}
                  </div>
                  {task.description ? (
                    <p className={cn("mt-1 line-clamp-2 text-xs text-muted-foreground", done && "line-through")}>
                      {task.description}
                    </p>
                  ) : null}
                  {task.checklist.length > 0 ? (
                    <ul className="mt-1.5 space-y-0.5">
                      {task.checklist.slice(0, 6).map((c, i) => (
                        <li key={i} className="flex items-center gap-1.5 text-xs">
                          <span
                            className={cn(
                              "flex size-3.5 shrink-0 items-center justify-center rounded border",
                              c.done ? "border-green-500 bg-green-500 text-white" : "border-border",
                            )}
                          >
                            {c.done ? <Check className="size-2.5" /> : null}
                          </span>
                          <span className={cn("min-w-0 truncate", c.done ? "text-muted-foreground line-through" : "text-foreground/80")}>
                            {c.text}
                          </span>
                        </li>
                      ))}
                      {task.checklist.length > 6 ? (
                        <li className="pl-5 text-[11px] text-muted-foreground">+{task.checklist.length - 6}</li>
                      ) : null}
                    </ul>
                  ) : null}
                </div>
                <div className="flex shrink-0 items-center gap-0.5">
                  <button
                    type="button"
                    onClick={() => { setEditingId(task.id); setAdding(false); setFormKey((k) => k + 1); }}
                    aria-label={t("edit")}
                    className="rounded-lg p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground max-md:inline-flex max-md:size-11 max-md:items-center max-md:justify-center"
                  >
                    <Pencil className="size-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onDelete(task)}
                    disabled={pending}
                    aria-label={t("delete")}
                    className="rounded-lg p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-red-600 disabled:opacity-50 max-md:inline-flex max-md:size-11 max-md:items-center max-md:justify-center"
                  >
                    <Trash2 className="size-4" />
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <Pager page={page} totalPages={totalPages} onPage={setPage} />
    </div>
  );
}
