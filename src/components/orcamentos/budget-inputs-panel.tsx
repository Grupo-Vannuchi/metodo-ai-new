"use client";

import { useState, useTransition } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/field";
import { resetInputPriceAction, setInputPriceAction, type NodeActionResult } from "@/app/actions/budget-nodes";
import { BUDGET_FREE_COST_MAX, formatInputQuantity, visibleInputs } from "@/lib/budget/rules";
import type { BudgetInputs } from "@/lib/queries/budget-inputs";

const brl = (s: string) => Number(s).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const link = "text-primary hover:underline disabled:opacity-50";

/**
 * The list "Insumos do orçamento" (spec §3; plan 7c-3a, D6 and D7): each input with its total quantity, the Caixa's
 * price, the budget's and the value; the ones without a price first, marked. Only the first rows and the adjusted ones
 * until asked for all (BUDGET_INPUTS_FIRST, the 7c-3a measure). In a draft, a price is adjusted in place or taken back
 * to the Caixa's; the answer goes to the build's `finish` (the page refreshes and the list comes recomputed).
 */
export function BudgetInputsPanel({
  budgetId,
  versionId,
  version,
  editable,
  inputs,
  onResult,
}: {
  budgetId: string;
  versionId: string;
  version: number;
  editable: boolean;
  inputs: BudgetInputs;
  onResult: (r: NodeActionResult) => void;
}) {
  const t = useTranslations("orcamentos.build.inputs");
  const tb = useTranslations("orcamentos.build");
  const locale = useLocale();
  const [editing, setEditing] = useState<{ code: string; value: string } | null>(null);
  const [all, setAll] = useState(false);
  const [pending, start] = useTransition();
  const qty = (s: string) => formatInputQuantity(s, locale);
  const shown = visibleInputs(inputs.rows, all);

  function save(e: React.FormEvent) {
    e.preventDefault();
    if (!editing) return;
    const { code, value } = editing;
    start(async () => {
      const r = await setInputPriceAction(budgetId, versionId, version, { code, price: Number(value) });
      if (r.ok || r.error === "conflict") setEditing(null);
      onResult(r);
    });
  }
  function reset(code: string) {
    start(async () => onResult(await resetInputPriceAction(budgetId, versionId, version, code)));
  }

  return (
    <section className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4">
      <div>
        <h3 className="font-semibold">{t("title")}</h3>
        <p className="text-sm text-muted-foreground">{t("hint")}</p>
      </div>
      {inputs.unexploded > 0 ? <p className="text-sm text-amber-600">{t("unexploded", { n: inputs.unexploded })}</p> : null}
      {inputs.rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("empty")}</p>
      ) : (
        <div className="max-h-[32rem] overflow-auto rounded-lg border border-border">
          <table className="w-full text-left text-sm">
            <thead className="sticky top-0 border-b border-border bg-card text-muted-foreground">
              <tr>
                <th className="px-3 py-2 font-medium">{t("col.input")}</th>
                <th className="px-3 py-2 font-medium">{t("col.unit")}</th>
                <th className="px-3 py-2 text-right font-medium">{t("col.quantity")}</th>
                <th className="px-3 py-2 text-right font-medium">{t("col.caixa")}</th>
                <th className="px-3 py-2 text-right font-medium">{t("col.price")}</th>
                <th className="px-3 py-2 text-right font-medium">{t("col.value")}</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.code} className={`border-b border-border last:border-0 ${r.price === null ? "bg-amber-500/10" : ""}`}>
                  <td className="px-3 py-2">
                    <span className="line-clamp-2" title={`${r.code} · ${r.description}`}>
                      <span className="tabular-nums text-muted-foreground">{r.code} · </span>
                      {r.description}
                    </span>
                  </td>
                  <td className="px-3 py-2">{r.unit}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{qty(r.quantity)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {r.caixa === null ? <span className="text-amber-600">{t("noPrice")}</span> : brl(r.caixa)}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {editing?.code === r.code ? (
                      <form className="flex items-center justify-end gap-1" onSubmit={save}>
                        <Input
                          aria-label={t("price", { code: r.code })}
                          placeholder={t("pricePlaceholder")}
                          className="h-8 w-32 px-2 py-1 text-right"
                          type="number"
                          step="0.01"
                          min={0.01}
                          max={BUDGET_FREE_COST_MAX}
                          value={editing.value}
                          onChange={(e) => setEditing({ code: r.code, value: e.target.value })}
                          required
                          autoFocus
                        />
                        <Button type="submit" size="sm" disabled={pending}>
                          {tb("save")}
                        </Button>
                        <Button type="button" variant="ghost" size="sm" onClick={() => setEditing(null)}>
                          {tb("cancel")}
                        </Button>
                      </form>
                    ) : (
                      <div className="flex flex-col items-end gap-1">
                        <span>
                          {r.price === null ? <span className="text-amber-600">{t("noPrice")}</span> : brl(r.price)}
                          {r.adjusted ? (
                            <>
                              {" "}
                              <span className="text-xs text-sky-600">{t("adjusted")}</span>
                            </>
                          ) : null}
                        </span>
                        {editable ? (
                          <span className="flex gap-2 text-xs">
                            <button
                              type="button"
                              className={link}
                              disabled={pending}
                              aria-label={`${t("adjust")}: ${r.code}`}
                              onClick={() => setEditing({ code: r.code, value: r.price ?? "" })}
                            >
                              {t("adjust")}
                            </button>
                            {r.adjusted ? (
                              <button
                                type="button"
                                className={link}
                                disabled={pending}
                                aria-label={`${t("reset")}: ${r.code}`}
                                onClick={() => reset(r.code)}
                              >
                                {t("reset")}
                              </button>
                            ) : null}
                          </span>
                        ) : null}
                      </div>
                    )}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">{r.value === null ? "—" : brl(r.value)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {shown.length < inputs.rows.length ? (
        <div>
          <Button type="button" variant="outline" size="sm" onClick={() => setAll(true)}>
            {t("showAll", { n: inputs.rows.length })}
          </Button>
        </div>
      ) : null}
    </section>
  );
}
