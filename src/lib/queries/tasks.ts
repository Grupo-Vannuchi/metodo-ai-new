import "server-only";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { tenantDb } from "@/lib/tenant-db";

export type TaskScope = "all" | "open" | "today" | "overdue" | "upcoming" | "done";

export type TaskRow = {
  id: string;
  title: string;
  description: string | null;
  type: string;
  priority: string;
  status: string;
  progress: number;
  recurrence: string;
  startDate: Date | null;
  dueDate: Date | null;
  reminderAt: Date | null;
  doneAt: Date | null;
  assignedToId: string | null;
  assignedToName: string | null;
  contactId: string | null;
  contactName: string | null;
  companyId: string | null;
  opportunityId: string | null;
  opportunityTitle: string | null;
  /** The obra and its "code · name"; both null unless listed with `withObra` (the member has the Obras screen). */
  obraId: string | null;
  obraLabel: string | null;
  checklistTotal: number;
  checklistDone: number;
  checklist: { text: string; done: boolean }[];
  attachmentCount: number;
  /** Kanban column (null = the entrance) and position inside it. */
  boardColumnId: string | null;
  boardOrder: number;
  createdAt: Date;
};

function startOfToday() {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
}
function startOfTomorrow() {
  const d = startOfToday();
  d.setDate(d.getDate() + 1);
  return d;
}

function scopeWhere(scope: TaskScope): Prisma.TaskWhereInput {
  const today = startOfToday();
  const tomorrow = startOfTomorrow();
  switch (scope) {
    case "done":
      return { doneAt: { not: null } };
    case "open":
      return { doneAt: null };
    case "overdue":
      return { doneAt: null, dueDate: { lt: today } };
    case "today":
      return { doneAt: null, dueDate: { gte: today, lt: tomorrow } };
    case "upcoming":
      return { doneAt: null, dueDate: { gte: tomorrow } };
    default:
      return {};
  }
}

export async function listTasks(
  organizationId: string,
  opts: {
    scope?: TaskScope;
    assignedToId?: string;
    contactId?: string;
    opportunityId?: string;
    obraId?: string;
    /** Bring the obra of each task (id and label): only for a member with the Obras screen. */
    withObra?: boolean;
  } = {},
): Promise<TaskRow[]> {
  const db = tenantDb(organizationId);
  const where: Prisma.TaskWhereInput = { ...scopeWhere(opts.scope ?? "all") };
  if (opts.assignedToId) where.assignedToId = opts.assignedToId;
  if (opts.contactId) where.contactId = opts.contactId;
  if (opts.opportunityId) where.opportunityId = opts.opportunityId;
  if (opts.obraId) where.obraId = opts.obraId;

  const tasks = await db.task.findMany({
    where,
    orderBy: [{ doneAt: { sort: "desc", nulls: "first" } }, { dueDate: "asc" }, { createdAt: "desc" }],
    take: 500,
    select: {
      id: true,
      title: true,
      description: true,
      type: true,
      priority: true,
      status: true,
      progress: true,
      recurrence: true,
      startDate: true,
      dueDate: true,
      reminderAt: true,
      doneAt: true,
      assignedToId: true,
      contactId: true,
      companyId: true,
      opportunityId: true,
      obraId: true,
      boardColumnId: true,
      boardOrder: true,
      createdAt: true,
      checklist: { select: { text: true, done: true }, orderBy: { order: "asc" } },
      _count: { select: { attachments: true } },
    },
  });

  const uniq = (xs: (string | null)[]) => [...new Set(xs.filter(Boolean))] as string[];
  const userIds = uniq(tasks.map((t) => t.assignedToId));
  const contactIds = uniq(tasks.map((t) => t.contactId));
  const oppIds = uniq(tasks.map((t) => t.opportunityId));
  const obraIds = opts.withObra ? uniq(tasks.map((t) => t.obraId)) : [];

  const [users, contacts, opps, obras] = await Promise.all([
    userIds.length
      ? prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } })
      : [],
    contactIds.length
      ? db.contact.findMany({ where: { id: { in: contactIds } }, select: { id: true, name: true } })
      : [],
    oppIds.length
      ? db.opportunity.findMany({ where: { id: { in: oppIds } }, select: { id: true, title: true } })
      : [],
    obraIds.length
      ? db.obra.findMany({ where: { id: { in: obraIds } }, select: { id: true, code: true, name: true } })
      : [],
  ]);
  const uMap = new Map(users.map((u) => [u.id, u.name]));
  const cMap = new Map(contacts.map((c) => [c.id, c.name]));
  const oMap = new Map(opps.map((o) => [o.id, o.title]));
  const obraMap = new Map(obras.map((o) => [o.id, `${o.code} · ${o.name}`]));

  return tasks.map((t) => {
    const { checklist, _count, obraId, ...rest } = t;
    return {
      ...rest,
      // Without the Obras screen, not even the id goes to the page.
      obraId: opts.withObra ? obraId : null,
      obraLabel: opts.withObra && obraId ? (obraMap.get(obraId) ?? null) : null,
      assignedToName: t.assignedToId ? uMap.get(t.assignedToId) ?? null : null,
      contactName: t.contactId ? cMap.get(t.contactId) ?? null : null,
      opportunityTitle: t.opportunityId ? oMap.get(t.opportunityId) ?? null : null,
      checklistTotal: checklist.length,
      checklistDone: checklist.filter((c) => c.done).length,
      checklist: checklist.map((c) => ({ text: c.text, done: c.done })),
      attachmentCount: _count.attachments,
    };
  });
}

/** Open-task counters for a user (nav badge + notification digest). `reminders`
 * counts open tasks whose reminder time has arrived. */
export async function taskCounts(
  organizationId: string,
  userId: string,
): Promise<{ overdue: number; today: number; open: number; reminders: number }> {
  const db = tenantDb(organizationId);
  const now = new Date();
  const today = startOfToday();
  const tomorrow = startOfTomorrow();
  const [overdue, todayCount, open, reminders] = await Promise.all([
    db.task.count({ where: { assignedToId: userId, doneAt: null, dueDate: { lt: today } } }),
    db.task.count({ where: { assignedToId: userId, doneAt: null, dueDate: { gte: today, lt: tomorrow } } }),
    db.task.count({ where: { assignedToId: userId, doneAt: null } }),
    db.task.count({ where: { assignedToId: userId, doneAt: null, reminderAt: { not: null, lte: now } } }),
  ]);
  return { overdue, today: todayCount, open, reminders };
}

/** A single task with resolved names, checklist and attachments. */
export async function getTask(organizationId: string, id: string) {
  const db = tenantDb(organizationId);
  const task = await db.task.findFirst({
    where: { id },
    select: {
      id: true,
      title: true,
      description: true,
      type: true,
      priority: true,
      status: true,
      progress: true,
      recurrence: true,
      startDate: true,
      dueDate: true,
      reminderAt: true,
      doneAt: true,
      createdAt: true,
      assignedToId: true,
      createdById: true,
      contactId: true,
      companyId: true,
      opportunityId: true,
      obraId: true,
      checklist: { orderBy: [{ order: "asc" }, { createdAt: "asc" }], select: { id: true, text: true, done: true } },
      attachments: {
        orderBy: { createdAt: "desc" },
        select: { id: true, name: true, mime: true, size: true, createdAt: true },
      },
    },
  });
  if (!task) return null;

  const userIds = [task.assignedToId, task.createdById].filter(Boolean) as string[];
  const [users, contact, company, opp] = await Promise.all([
    userIds.length
      ? prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } })
      : [],
    task.contactId ? db.contact.findFirst({ where: { id: task.contactId }, select: { name: true } }) : null,
    task.companyId ? db.company.findFirst({ where: { id: task.companyId }, select: { name: true } }) : null,
    task.opportunityId
      ? db.opportunity.findFirst({ where: { id: task.opportunityId }, select: { title: true, code: true } })
      : null,
  ]);
  const uMap = new Map(users.map((u) => [u.id, u.name]));
  const done = task.doneAt != null;

  return {
    ...task,
    done,
    overdue: !done && task.dueDate != null && task.dueDate.getTime() < Date.now(),
    reminderDue: !done && task.reminderAt != null && task.reminderAt.getTime() <= Date.now(),
    assignedToName: task.assignedToId ? uMap.get(task.assignedToId) ?? null : null,
    createdByName: task.createdById ? uMap.get(task.createdById) ?? null : null,
    contactName: contact?.name ?? null,
    companyName: company?.name ?? null,
    opportunityTitle: opp?.title ?? null,
    opportunityCode: opp?.code ?? null,
    checklistTotal: task.checklist.length,
    checklistDone: task.checklist.filter((c) => c.done).length,
  };
}
