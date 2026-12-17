"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/field";
import { addFreeItemAction, type NodeActionResult } from "@/app/actions/budget-nodes";
import { BUDGET_FREE_COST_MAX, BUDGET_QUANTITY_MAX } from "@/lib/budget/rules";

/** A free item (spec §3: projects, fees, mobilization, special equipment): description, unit and cost are typed. */
export function BudgetFreeItemForm({
  budgetId,
  versionId,
  version,
  parentId,
  parentName,
  onResult,
  onClose,
}: {
  budgetId: string;
  versionId: string;
  version: number;
  parentId: string;
  parentName: string;
  onResult: (r: NodeActionResult) => void;
  onClose: () => void;
}) {
  const t = useTranslations("orcamentos.build");
  const [v, setV] = useState({ name: "", unit: "un", unitCost: "0", quantity: "1" });
  const [pending, start] = useTransition();

  return (
    <form
      className="flex flex-wrap items-end gap-3 rounded-xl border border-border bg-card p-4"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () =>
          onResult(
            await addFreeItemAction(budgetId, versionId, version, {
              parentId,
              name: v.name,
              unit: v.unit,
              unitCost: Number(v.unitCost),
              quantity: Number(v.quantity),
            }),
          ),
        );
      }}
    >
      <h3 className="w-full font-semibold">{t("free.title", { parent: parentName })}</h3>
      <div className="min-w-64 flex-1">
        <Label htmlFor="budget-free-name">{t("free.name")}</Label>
        <Input
          id="budget-free-name"
          placeholder={t("free.namePlaceholder")}
          value={v.name}
          maxLength={500}
          required
          autoFocus
          onChange={(e) => setV({ ...v, name: e.target.value })}
        />
      </div>
      <div>
        <Label htmlFor="budget-free-unit">{t("free.unit")}</Label>
        <Input
          id="budget-free-unit"
          placeholder={t("free.unitPlaceholder")}
          className="w-24"
          value={v.unit}
          maxLength={20}
          required
          onChange={(e) => setV({ ...v, unit: e.target.value })}
        />
      </div>
      <div>
        <Label htmlFor="budget-free-cost">{t("free.unitCost")}</Label>
        <Input
          id="budget-free-cost"
          className="w-36 text-right"
          type="number"
          step="0.01"
          min={0}
          max={BUDGET_FREE_COST_MAX}
          value={v.unitCost}
          required
          onChange={(e) => setV({ ...v, unitCost: e.target.value })}
        />
      </div>
      <div>
        <Label htmlFor="budget-free-quantity">{t("free.quantity")}</Label>
        <Input
          id="budget-free-quantity"
          className="w-32 text-right"
          type="number"
          step="0.001"
          min={0.001}
          max={BUDGET_QUANTITY_MAX}
          value={v.quantity}
          required
          onChange={(e) => setV({ ...v, quantity: e.target.value })}
        />
      </div>
      <Button type="submit" disabled={pending}>
        {t("free.add")}
      </Button>
      <Button type="button" variant="ghost" onClick={onClose}>
        {t("cancel")}
      </Button>
      <p className="w-full text-xs text-muted-foreground">{t("free.unitCostHint")}</p>
    </form>
  );
}
