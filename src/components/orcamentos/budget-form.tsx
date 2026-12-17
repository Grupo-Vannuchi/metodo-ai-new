"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/field";
import { SearchSelect } from "@/components/ui/search-select";
import { useNotify } from "@/components/ui/toast";
import { Link, useRouter } from "@/i18n/navigation";
import { createBudgetAction, updateBudgetHeaderAction } from "@/app/actions/budgets";
import { BUDGET_BDI_MAX, BUDGET_TAX_MAX } from "@/lib/budget/rules";

type Option = { id: string; name: string };
type OpportunityOption = Option & { companyId: string | null; contactId: string | null };

export type BudgetFormValues = {
  title: string;
  opportunityId: string;
  companyId: string;
  contactId: string;
  clientName: string;
  sinapiTableId: string;
  bdi: string;
  tax: string;
};

/**
 * The budget header (spec §3): create (no `budgetId`) or edit the open draft (`budgetId` + `version`, the draft's
 * optimistic version). The CRM selects only appear with `crm` (resolved by the page: canUseScreen(ctx, "crm")); the
 * table is chosen only on create (labels built by the page). The server checks everything again.
 */
export function BudgetForm({
  budgetId,
  version,
  defaults,
  crm,
  tables,
  tableLabel,
  opportunities,
  companies,
  contacts,
}: {
  budgetId?: string;
  version?: number;
  defaults: BudgetFormValues;
  crm: boolean;
  tables: Option[];
  tableLabel?: string;
  opportunities: OpportunityOption[];
  companies: Option[];
  contacts: Option[];
}) {
  const t = useTranslations("orcamentos.form");
  const router = useRouter();
  const notify = useNotify();
  const [values, setValues] = useState(defaults);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const set = (k: keyof BudgetFormValues) => (v: string) => setValues((p) => ({ ...p, [k]: v }));

  function pickOpportunity(id: string) {
    const o = opportunities.find((x) => x.id === id);
    setValues((p) => ({
      ...p,
      opportunityId: id,
      companyId: o?.companyId ?? p.companyId,
      contactId: o?.contactId ?? p.contactId,
    }));
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const header = {
      title: values.title,
      opportunityId: crm ? values.opportunityId : "",
      companyId: crm ? values.companyId : "",
      contactId: crm ? values.contactId : "",
      clientName: values.clientName,
      bdi: Number(values.bdi.replace(",", ".")),
      tax: Number(values.tax.replace(",", ".")),
    };
    start(async () => {
      if (budgetId === undefined) {
        const r = await createBudgetAction({ ...header, sinapiTableId: values.sinapiTableId });
        if (r.ok) router.push(`/app/orcamentos/${r.id}`);
        else setError(t(`error.${r.error}`));
        return;
      }
      const r = await updateBudgetHeaderAction(budgetId, version ?? 0, header);
      if (r.ok) {
        notify("saved");
        router.refresh();
      } else setError(t(`error.${r.error}`));
    });
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4 rounded-xl border border-border bg-card p-5">
      <div>
        <Label htmlFor="budget-title">{t("title")}</Label>
        <Input
          id="budget-title"
          placeholder={t("titlePlaceholder")}
          value={values.title}
          onChange={(e) => set("title")(e.target.value)}
          maxLength={160}
          required
        />
      </div>

      {crm ? (
        <div className="grid gap-4 md:grid-cols-3">
          <div>
            <Label htmlFor="budget-opportunity">{t("opportunity")}</Label>
            <SearchSelect
              id="budget-opportunity"
              options={opportunities}
              value={values.opportunityId}
              onChange={pickOpportunity}
            />
          </div>
          <div>
            <Label htmlFor="budget-company">{t("company")}</Label>
            <SearchSelect
              id="budget-company"
              options={companies}
              value={values.companyId}
              onChange={set("companyId")}
            />
          </div>
          <div>
            <Label htmlFor="budget-contact">{t("contact")}</Label>
            <SearchSelect id="budget-contact" options={contacts} value={values.contactId} onChange={set("contactId")} />
          </div>
        </div>
      ) : null}

      <div>
        <Label htmlFor="budget-client-name">{t("clientName")}</Label>
        <Input
          id="budget-client-name"
          placeholder={t("clientNamePlaceholder")}
          value={values.clientName}
          onChange={(e) => set("clientName")(e.target.value)}
          maxLength={160}
        />
        <p className="mt-1 text-xs text-muted-foreground">{t("clientNameHint")}</p>
      </div>

      <div>
        <Label htmlFor="budget-table">{t("table")}</Label>
        {budgetId === undefined ? (
          <select
            id="budget-table"
            value={values.sinapiTableId}
            onChange={(e) => set("sinapiTableId")(e.target.value)}
            required
            className="h-10 w-full rounded-lg border border-border bg-card px-3 text-sm focus-visible:border-brand focus-visible:outline-none max-md:h-11"
          >
            {tables.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
        ) : (
          <p className="text-sm">{tableLabel}</p>
        )}
        <p className="mt-1 text-xs text-muted-foreground">{t("tableHint")}</p>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <div>
          <Label htmlFor="budget-bdi">{t("bdi")}</Label>
          <Input
            id="budget-bdi"
            type="number"
            inputMode="decimal"
            step="0.01"
            min={0}
            max={BUDGET_BDI_MAX}
            value={values.bdi}
            onChange={(e) => set("bdi")(e.target.value)}
            required
          />
          <p className="mt-1 text-xs text-muted-foreground">{t("bdiHint")}</p>
        </div>
        <div>
          <Label htmlFor="budget-tax">{t("tax")}</Label>
          <Input
            id="budget-tax"
            type="number"
            inputMode="decimal"
            step="0.01"
            min={0}
            max={BUDGET_TAX_MAX}
            value={values.tax}
            onChange={(e) => set("tax")(e.target.value)}
            required
          />
          <p className="mt-1 text-xs text-muted-foreground">{t("taxHint")}</p>
        </div>
      </div>
      <p className="text-xs text-muted-foreground">{t("limits")}</p>

      {error ? (
        <p role="alert" className="text-sm text-red-500">
          {error}
        </p>
      ) : null}

      <div className="flex gap-2">
        <Button type="submit" disabled={pending}>
          {budgetId === undefined ? t("create") : t("save")}
        </Button>
        {budgetId === undefined ? (
          <Link href="/app/orcamentos" className={buttonVariants({ variant: "outline" })}>
            {t("cancel")}
          </Link>
        ) : null}
      </div>
    </form>
  );
}
