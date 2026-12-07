import { Suspense } from "react";
import { requireOrgContext } from "@/lib/tenant";
import { resolveLocale } from "@/i18n/routing";
import { SuppliesNav } from "@/components/supplies/supplies-nav";
import { guardArea } from "@/lib/page-guards";
import { hasModule } from "@/config/modules";

/** Guard for /app/supplies: access-template (screen "supplies") + plan feature.
 *  Renders the single-workspace tab bar shared across all sections. */
export default async function SuppliesLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const locale = resolveLocale((await params).locale);
  const ctx = await requireOrgContext(locale);
  await guardArea(ctx, "supplies", locale);
  return (
    <div className="flex flex-col gap-6">
      <Suspense fallback={null}>
        {/* A request is always of an obra: the tab only with the Obras module (resolved here, never in the client). */}
        <SuppliesNav showRequests={hasModule(ctx.modules, "obras")} />
      </Suspense>
      {children}
    </div>
  );
}
