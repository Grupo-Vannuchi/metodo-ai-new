"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/field";
import { addServiceAction, searchSinapiAction, type NodeActionResult } from "@/app/actions/budget-nodes";
import { BUDGET_QUANTITY_MAX } from "@/lib/budget/rules";
import type { SinapiHit } from "@/lib/queries/budget-search";

const brl = (s: string) => Number(s).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
type Kind = "COMPOSITION" | "INPUT";

/** Search the version's table and add one SINAPI service (spec §3): "sem custo" and "sem preço" show before the
 *  choice. Only the kind, the code, the quantity and the parent go to the server (plan 7c-2, P7). The search runs on
 *  the button or Enter, never on each key. */
export function BudgetSearchPanel({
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
  const t = useTranslations("orcamentos.build.search");
  const [term, setTerm] = useState("");
  const [kind, setKind] = useState<Kind | null>(null);
  const [hits, setHits] = useState<SinapiHit[] | null>(null);
  const [picked, setPicked] = useState<SinapiHit | null>(null);
  const [quantity, setQuantity] = useState("1");
  const [pending, start] = useTransition();
  const same = (a: SinapiHit | null, b: SinapiHit) => a !== null && a.kind === b.kind && a.code === b.code;

  function search(e: React.FormEvent) {
    e.preventDefault();
    setPicked(null);
    start(async () => setHits((await searchSinapiAction(versionId, term, kind)) ?? []));
  }

  function add(e: React.FormEvent) {
    e.preventDefault();
    if (!picked) return;
    const chosen = picked;
    start(async () =>
      onResult(
        await addServiceAction(budgetId, versionId, version, {
          parentId,
          kind: chosen.kind,
          code: chosen.code,
          quantity: Number(quantity),
        }),
      ),
    );
  }

  return (
    <section className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-semibold">{t("title", { parent: parentName })}</h3>
        <Button type="button" variant="ghost" size="sm" onClick={onClose}>
          {t("close")}
        </Button>
      </div>
      <form onSubmit={search} className="flex flex-wrap items-end gap-2">
        <Input
          aria-label={t("placeholder")}
          className="min-w-64 flex-1"
          placeholder={t("hint")}
          value={term}
          maxLength={100}
          onChange={(e) => setTerm(e.target.value)}
          autoFocus
        />
        <select
          aria-label={t("kind")}
          className="h-11 rounded-lg border border-border bg-card px-3 text-sm"
          value={kind ?? ""}
          onChange={(e) => setKind(e.target.value === "" ? null : (e.target.value as Kind))}
        >
          <option value="">{t("all")}</option>
          <option value="COMPOSITION">{t("compositions")}</option>
          <option value="INPUT">{t("inputs")}</option>
        </select>
        <Button type="submit" disabled={pending}>
          {t("go")}
        </Button>
      </form>
      {hits !== null && hits.length === 0 ? <p className="text-sm text-muted-foreground">{t("none")}</p> : null}
      {hits && hits.length > 0 ? (
        <ul className="flex max-h-80 flex-col divide-y divide-border overflow-y-auto rounded-lg border border-border">
          {hits.map((h) => (
            <li key={`${h.kind}:${h.code}`}>
              <button
                type="button"
                aria-pressed={same(picked, h)}
                className={`flex w-full items-center gap-3 px-3 py-2 text-left text-sm hover:bg-muted ${same(picked, h) ? "bg-muted" : ""}`}
                onClick={() => setPicked(h)}
              >
                <span className="w-20 shrink-0 tabular-nums text-muted-foreground">{h.code}</span>
                <span className="line-clamp-2 flex-1" title={h.description}>{h.description}</span>
                <span className="w-12 shrink-0 text-muted-foreground">{h.unit}</span>
                <span className="w-32 shrink-0 text-right tabular-nums">
                  {h.noCost || h.cost === null ? (
                    <span className="text-amber-600">{h.kind === "COMPOSITION" ? t("noCost") : t("noPrice")}</span>
                  ) : (
                    brl(h.cost)
                  )}
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {picked ? (
        <form onSubmit={add} className="flex flex-wrap items-end gap-2">
          <div>
            <Label htmlFor="budget-service-quantity">{t("quantityIn", { unit: picked.unit })}</Label>
            <Input
              id="budget-service-quantity"
              className="w-36 text-right"
              type="number"
              step="0.001"
              min={0.001}
              max={BUDGET_QUANTITY_MAX}
              value={quantity}
              onChange={(e) => setQuantity(e.target.value)}
              required
            />
          </div>
          <Button type="submit" disabled={pending}>
            {t("add")}
          </Button>
        </form>
      ) : null}
    </section>
  );
}
