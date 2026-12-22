"use client";

import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/field";
import { useConfirm } from "@/components/ui/confirm";
import { useRouter } from "@/i18n/navigation";
import { budgetToObraAction } from "@/app/actions/budget-obra";
import type { ScheduleLevelPlan } from "@/lib/budget/obra-schedule";
import type { ObraTarget } from "@/lib/queries/budget-obra";

const NEW = "new";
const selectClass =
  "h-9 w-full rounded-lg border border-border bg-card px-3 text-sm focus-visible:border-brand focus-visible:outline-none max-md:h-11";

/**
 * "Virar previsto da obra" on an approved version (spec §5.2; plan 7e, D9): a panel in the version (never a drawer)
 * with the destination (the open obras, the budget's opportunity's first, or a new obra through the obra form, E1),
 * the level when the version does not fit 1:1, the contract value against the price for an existing obra, and
 * "Substituir" when the obra already has a schedule. Shown only to whoever may do it (the action checks again).
 */
export function BudgetObraButton({
  versionId,
  number,
  plan,
  price,
  obras,
}: {
  versionId: string;
  number: number;
  plan: ScheduleLevelPlan;
  /** The version's sale price, as text. */
  price: string;
  obras: ObraTarget[];
}) {
  const t = useTranslations("orcamentos.toObra");
  const locale = useLocale();
  const router = useRouter();
  const confirm = useConfirm();
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState("");
  const [level, setLevel] = useState<number | null>(plan.defaultLevel);
  const [setContract, setSetContract] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const brl = (n: number) => n.toLocaleString(locale, { style: "currency", currency: "BRL" });
  const option = plan.options.find((o) => o.level === level) ?? null;
  const obra = obras.find((o) => o.id === target) ?? null;

  if (plan.defaultLevel === null) return <p className="text-sm text-muted-foreground">{t("noFit")}</p>;
  if (!open) {
    return (
      <Button type="button" size="sm" variant="outline" onClick={() => setOpen(true)}>
        {t("button")}
      </Button>
    );
  }

  async function submit(replace: boolean) {
    if (!obra || level === null) return;
    setError(null);
    setBusy(true);
    const r = await budgetToObraAction(versionId, obra.id, level, replace, setContract && !obra.hasContract);
    setBusy(false);
    if (r.ok) {
      router.push(`/app/obras/${r.obraId}?tab=planejamento`);
      return;
    }
    if (r.error === "needs_confirm" && !replace) {
      const ok = await confirm({ description: t("confirmReplace", { code: obra.code }), confirmLabel: t("replace") });
      if (ok) await submit(true);
      return;
    }
    setError(t(`error.${r.error}`));
  }

  const contract = obra?.contractValue == null ? null : Number(obra.contractValue);
  return (
    <div className="flex flex-col gap-3 rounded-lg border border-border p-3">
      <p className="font-medium">{t("title", { number })}</p>
      <div>
        <Label htmlFor={`obra-target-${versionId}`}>{t("destination")}</Label>
        <select
          id={`obra-target-${versionId}`}
          value={target}
          onChange={(e) => {
            setTarget(e.target.value);
            setSetContract(false);
            setError(null);
          }}
          className={selectClass}
        >
          <option value="">{t("choose")}</option>
          {obras.some((o) => o.sameOpportunity) ? (
            <optgroup label={t("sameOpportunity")}>
              {obras
                .filter((o) => o.sameOpportunity)
                .map((o) => (
                  <option key={o.id} value={o.id}>{`${o.code} · ${o.name}`}</option>
                ))}
            </optgroup>
          ) : null}
          {obras.some((o) => !o.sameOpportunity) ? (
            <optgroup label={t("otherObras")}>
              {obras
                .filter((o) => !o.sameOpportunity)
                .map((o) => (
                  <option key={o.id} value={o.id}>{`${o.code} · ${o.name}`}</option>
                ))}
            </optgroup>
          ) : null}
          <option value={NEW}>{t("newObra")}</option>
        </select>
      </div>
      {plan.whole ? (
        <p className="text-sm text-muted-foreground">{t("whole", { items: option?.items ?? 0 })}</p>
      ) : (
        <div>
          <Label htmlFor={`obra-level-${versionId}`}>{t("level")}</Label>
          <select
            id={`obra-level-${versionId}`}
            value={level ?? ""}
            onChange={(e) => setLevel(Number(e.target.value))}
            className={selectClass}
          >
            {plan.options
              .filter((o) => o.fits)
              .map((o) => (
                <option key={o.level} value={o.level}>
                  {t("levelOption", { level: t(`levels.${o.level}`), items: o.items })}
                </option>
              ))}
          </select>
          {option?.cuts ? <p className="mt-1 text-xs text-muted-foreground">{t("cut")}</p> : null}
        </div>
      )}
      {obra ? (
        <div className="text-sm">
          <p>
            {contract === null
              ? t("contractNone", { price: brl(Number(price)) })
              : t("contractDiff", {
                  contract: brl(contract),
                  price: brl(Number(price)),
                  diff: brl(Math.round((Number(price) - contract) * 100) / 100),
                })}
          </p>
          {obra.hasContract ? (
            <p className="mt-1 text-muted-foreground">{t("contractLocked")}</p>
          ) : (
            <label className="mt-1 flex items-center gap-2">
              <input type="checkbox" checked={setContract} onChange={(e) => setSetContract(e.target.checked)} />
              {t("setContract", { price: brl(Number(price)) })}
            </label>
          )}
        </div>
      ) : null}
      <p className="text-xs text-muted-foreground">{t("costNote")}</p>
      <div className="flex flex-wrap gap-2">
        {target === NEW ? (
          <Button type="button" size="sm" onClick={() => router.push(`/app/obras/new?orcamento=${versionId}&nivel=${level}`)}>
            {t("continue")}
          </Button>
        ) : (
          <Button type="button" size="sm" disabled={!obra || busy} onClick={() => void submit(false)}>
            {t("submit")}
          </Button>
        )}
        <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(false)}>
          {t("cancel")}
        </Button>
      </div>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}
