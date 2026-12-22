import { getTranslations } from "next-intl/server";
import { requireOrgContext, hasRole } from "@/lib/tenant";
import { canUseScreen } from "@/lib/access";
import { getOpportunity } from "@/lib/queries/crm";
import { budgetObraPrefill } from "@/lib/queries/budget-obra";
import { guardArea } from "@/lib/page-guards";
import { obraFormOptions } from "@/lib/queries/obras";
import { EMPTY_OBRA_FORM } from "@/lib/validations/obra";
import { ObraForm } from "@/components/obras/obra-form";
import { redirect } from "@/i18n/navigation";
import { resolveLocale } from "@/i18n/routing";

export const dynamic = "force-dynamic";

/**
 * New obra: OWNER/ADMIN only (createObra checks again). `?opp=<id>` (the "Criar obra" of a won opportunity) fills
 * the form from the opportunity, read only with the CRM screen and only when it is this company's; otherwise the form
 * opens empty. `?orcamento=<versionId>&nivel=<n>` (the budget's "Criar obra a partir do orçamento", plan 7e, D7, A7)
 * fills it from an approved budget version of this company, with the budget's screen, and the obra is created with
 * the version's schedule; anything else is ignored (the form opens as without it). `?orcamento=` wins over `?opp=`.
 */
export default async function NewObraPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ opp?: string; orcamento?: string | string[]; nivel?: string | string[] }>;
}) {
  const locale = resolveLocale((await params).locale);
  const ctx = await requireOrgContext(locale);
  await guardArea(ctx, "obras", locale);
  if (!hasRole(ctx.role, "ADMIN")) redirect({ href: "/app/obras", locale });
  const t = await getTranslations("obras");
  const tb = await getTranslations("obras.fromBudget");
  const sp = await searchParams;
  // A repeated parameter comes as a list: the first one, as ?insumos= on the budget page.
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const orcamento = one(sp.orcamento);
  const prefill =
    orcamento && canUseScreen(ctx, "orcamentos") ? await budgetObraPrefill(ctx.organizationId, orcamento, one(sp.nivel)) : null;
  const fromBudget = prefill?.ok ? prefill : null;
  const oppId = sp.opp;
  const [options, opp] = await Promise.all([
    obraFormOptions(ctx.organizationId),
    !orcamento && oppId && canUseScreen(ctx, "crm") ? getOpportunity(ctx.organizationId, oppId) : Promise.resolve(null),
  ]);
  const defaults = fromBudget
    ? {
        ...EMPTY_OBRA_FORM,
        name: fromBudget.name,
        companyId: fromBudget.links.companyId ?? "",
        contactId: fromBudget.links.contactId ?? "",
        contractValue: fromBudget.priceFits ? Number(fromBudget.price) : null,
        opportunityId: fromBudget.links.opportunityId ?? "",
      }
    : opp
      ? {
          ...EMPTY_OBRA_FORM,
          name: opp.title.slice(0, 160),
          companyId: opp.companyId ?? "",
          contactId: opp.contactId ?? "",
          contractValue: opp.value > 0 ? opp.value : null,
          opportunityId: opp.id,
        }
      : EMPTY_OBRA_FORM;
  return (
    <>
      <h1 className="text-2xl font-bold tracking-tight">{t("form.newTitle")}</h1>
      {fromBudget ? (
        <div role="status" className="rounded-lg border border-border bg-muted/40 p-3 text-sm">
          <p>{tb("banner", { code: fromBudget.code, number: fromBudget.number, items: fromBudget.items })}</p>
          {fromBudget.cuts ? <p>{tb("cut")}</p> : null}
          {!fromBudget.priceFits ? <p>{tb("priceTooLarge")}</p> : null}
        </div>
      ) : prefill && !prefill.ok ? (
        <p role="alert" className="text-sm text-destructive">
          {tb("limit", { code: prefill.code, number: prefill.number })}
        </p>
      ) : null}
      <ObraForm
        defaults={defaults}
        options={options}
        fromBudget={fromBudget ? { versionId: fromBudget.versionId, level: fromBudget.level } : undefined}
      />
    </>
  );
}
