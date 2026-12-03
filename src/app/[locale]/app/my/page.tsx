import { requireOrgContext } from "@/lib/tenant";
import { canUseScreen, requireModule } from "@/lib/access";
import { hasModule } from "@/config/modules";
import { listTasks } from "@/lib/queries/tasks";
import { opportunityOptions } from "@/lib/queries/crm";
import { myOpportunities, recentNotifications, listPinned } from "@/lib/queries/hub";
import { listMembers } from "@/lib/queries/organizations";
import { contactOptions } from "@/lib/queries/contacts";
import { obraOptions } from "@/lib/queries/obras";
import { MyHub } from "@/components/hub/my-hub";
import { resolveLocale } from "@/i18n/routing";

export const dynamic = "force-dynamic";

export default async function MyItemsPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const locale = resolveLocale((await params).locale);
  const ctx = await requireOrgContext(locale);
  // "Meus itens" is the personal Tasks hub — sold with the Tasks module.
  await requireModule(ctx, "tasks", locale);

  const hasCrm = hasModule(ctx.modules, "crm");
  const hasTasks = hasModule(ctx.modules, "tasks");
  // The obra field and the obra of each task only with the Obras screen (module + member), resolved here.
  const canObras = canUseScreen(ctx, "obras");
  const [tasks, opps, notifications, pins, rawMembers, contacts, opportunities, obras] = await Promise.all([
    hasTasks
      ? listTasks(ctx.organizationId, { assignedToId: ctx.userId, scope: "all", withObra: canObras })
      : Promise.resolve([]),
    hasCrm ? myOpportunities(ctx.organizationId, ctx.userId) : Promise.resolve([]),
    recentNotifications(ctx.organizationId, ctx.userId),
    listPinned(ctx.organizationId, ctx.userId),
    listMembers(ctx.organizationId),
    contactOptions(ctx.organizationId),
    hasCrm ? opportunityOptions(ctx.organizationId) : Promise.resolve([]),
    canObras ? obraOptions(ctx.organizationId) : Promise.resolve(undefined),
  ]);

  // Anyone can assign a task to any member (users hand tasks to each other).
  const members = rawMembers;

  return (
    <MyHub
      userName={ctx.user.name.split(/\s+/)[0]}
      currentUserId={ctx.userId}
      todayISO={new Date().toISOString()}
      tasks={tasks}
      opps={opps}
      notifications={notifications}
      pins={pins}
      members={members.map((m) => ({ id: m.userId, name: m.name }))}
      contacts={contacts}
      opportunities={opportunities}
      obras={obras}
      hasCrm={hasCrm}
    />
  );
}
