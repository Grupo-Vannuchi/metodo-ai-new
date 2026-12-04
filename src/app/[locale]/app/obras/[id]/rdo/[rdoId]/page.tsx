import { notFound } from "next/navigation";
import { requireOrgContext, hasRole } from "@/lib/tenant";
import { canUseScreen } from "@/lib/access";
import { guardArea } from "@/lib/page-guards";
import { getRdoView, listRdoPhotos, rdoOptions } from "@/lib/queries/rdos";
import { rdoActivityOptions } from "@/lib/queries/obra-activities";
import { movesFrom } from "@/lib/obras/rdo-status";
import { brasiliaDay } from "@/lib/obras/dates";
import { RdoEditor } from "@/components/obras/rdo-editor";
import { resolveLocale } from "@/i18n/routing";

export const dynamic = "force-dynamic";

/** One RDO: edited while DRAFT (anyone with the screen), moved by its author or ADMIN+ (the actions check again). */
export default async function RdoPage({
  params,
}: {
  params: Promise<{ locale: string; id: string; rdoId: string }>;
}) {
  const { locale: rawLocale, id, rdoId } = await params;
  const locale = resolveLocale(rawLocale);
  const ctx = await requireOrgContext(locale);
  // Repeated from the layout on purpose (it does not decide whether this page renders).
  await guardArea(ctx, "obras", locale);
  const [rdo, photos, options] = await Promise.all([
    getRdoView(ctx.organizationId, id, rdoId),
    listRdoPhotos(ctx.organizationId, id, rdoId),
    rdoOptions(ctx.organizationId, canUseScreen(ctx, "supplies")),
  ]);
  if (!rdo) notFound();
  // Spec §2: the activities this RDO may point at, with the % before its saved day. Never a value.
  const activities = await rdoActivityOptions(ctx.organizationId, rdo.obraId, rdo.values.date);
  const isAdmin = hasRole(ctx.role, "ADMIN");

  return (
    <RdoEditor
      // A refresh after a conflict brings a newer version: remount with it (the local copy decides what to show).
      key={rdo.version}
      rdo={rdo}
      photos={photos}
      options={options}
      activities={activities}
      moves={movesFrom(rdo.status, isAdmin)}
      canDelete={!rdo.submittedAt && (rdo.createdById === ctx.userId || isAdmin)}
      today={brasiliaDay()}
    />
  );
}
