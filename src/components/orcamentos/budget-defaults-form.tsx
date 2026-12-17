"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/field";
import { useNotify } from "@/components/ui/toast";
import { useRouter } from "@/i18n/navigation";
import { saveBudgetDefaultsAction } from "@/app/actions/budgets";
import { BUDGET_BDI_MAX, BUDGET_TAX_MAX } from "@/lib/budget/rules";

/** The company defaults (OWNER/ADMIN; the page only renders it for them and the action checks again). */
export function BudgetDefaultsForm({ bdi, tax }: { bdi: string; tax: string }) {
  const t = useTranslations("orcamentos");
  const notify = useNotify();
  const router = useRouter();
  const [values, setValues] = useState({ bdi, tax });
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    start(async () => {
      const r = await saveBudgetDefaultsAction({
        bdi: Number(values.bdi.replace(",", ".")),
        tax: Number(values.tax.replace(",", ".")),
      });
      if (r.ok) {
        notify("saved");
        router.refresh();
      } else setError(t(`defaults.error.${r.error === "unauthorized" ? "forbidden" : r.error}`));
    });
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-3 rounded-xl border border-border bg-card p-5">
      <div>
        <h2 className="font-semibold">{t("defaults.title")}</h2>
        <p className="text-xs text-muted-foreground">{t("defaults.hint")}</p>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <div>
          <Label htmlFor="defaults-bdi">{t("form.bdi")}</Label>
          <Input
            id="defaults-bdi"
            type="number"
            inputMode="decimal"
            step="0.01"
            min={0}
            max={BUDGET_BDI_MAX}
            value={values.bdi}
            onChange={(e) => setValues((p) => ({ ...p, bdi: e.target.value }))}
            className="w-32"
            required
          />
        </div>
        <div>
          <Label htmlFor="defaults-tax">{t("form.tax")}</Label>
          <Input
            id="defaults-tax"
            type="number"
            inputMode="decimal"
            step="0.01"
            min={0}
            max={BUDGET_TAX_MAX}
            value={values.tax}
            onChange={(e) => setValues((p) => ({ ...p, tax: e.target.value }))}
            className="w-32"
            required
          />
        </div>
        <Button type="submit" variant="outline" disabled={pending}>
          {t("defaults.save")}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        {t("form.bdi")}: {t("form.bdiHint")}
      </p>
      <p className="text-xs text-muted-foreground">
        {t("form.tax")}: {t("form.taxHint")}
      </p>
      {error ? (
        <p role="alert" className="text-sm text-red-500">
          {error}
        </p>
      ) : null}
    </form>
  );
}
