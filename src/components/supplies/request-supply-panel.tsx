"use client";

import { useState, useTransition } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Archive, Ban, ShoppingCart } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/field";
import { Link, useRouter } from "@/i18n/navigation";
import { useNotify } from "@/components/ui/toast";
import { usePrompt } from "@/components/ui/prompt";
import { closePurchaseRequest, generatePurchaseOrder, refusePurchaseRequest } from "@/app/actions/purchase-requests";
import type { RequestLineDetail } from "@/lib/queries/purchase-requests";

const selectClass =
  "h-10 w-full rounded-lg border border-border bg-card px-3 text-sm focus-visible:border-brand focus-visible:outline-none max-md:h-11";

/**
 * What Suprimentos does with a request (etapa 3 §2): mark free lines and generate a purchase (a DRAFT at price 0: its
 * edit form opens next, for the prices), refuse it (nothing bought yet) or close it (part bought), both with a reason.
 * The page passes only what `requestAllows` lets through; the action decides again under the request's lock.
 */
export function RequestSupplyPanel({
  requestId,
  version,
  items,
  suppliers,
  canGenerate,
  canRefuse,
  canClose,
}: {
  requestId: string;
  version: number;
  items: RequestLineDetail[];
  suppliers: { id: string; name: string }[];
  canGenerate: boolean;
  canRefuse: boolean;
  canClose: boolean;
}) {
  const t = useTranslations("supplies.requests");
  const locale = useLocale();
  const router = useRouter();
  const notify = useNotify();
  const prompt = usePrompt();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const free = items.filter((l) => !l.purchase);
  const [marked, setMarked] = useState<Set<string>>(() => new Set(canGenerate ? free.map((l) => l.id) : []));
  const [supplierId, setSupplierId] = useState("");
  const nf = new Intl.NumberFormat(locale, { maximumFractionDigits: 3 });
  const chosen = free.filter((l) => marked.has(l.id)).map((l) => l.id);

  const toggle = (id: string) =>
    setMarked((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  function onGenerate() {
    setError(null);
    if (chosen.length === 0) {
      setError(t("errors.generateInvalid"));
      return;
    }
    start(async () => {
      const res = await generatePurchaseOrder(requestId, { lineIds: chosen, supplierId });
      if (res.ok) router.push(`/app/supplies/purchases/${res.id}/edit`);
      else setError(res.error === "invalid" ? t("errors.generateInvalid") : t(`errors.${res.error}`));
    });
  }

  async function onReason(kind: "refuse" | "close") {
    const note = await prompt({ title: t(kind), label: t("reason"), confirmLabel: t(kind) });
    if (note === null) return;
    const reason = note.trim();
    if (reason.length < 3 || reason.length > 1000) {
      setError(t("errors.reasonInvalid"));
      return;
    }
    setError(null);
    start(async () => {
      const res =
        kind === "refuse"
          ? await refusePurchaseRequest(requestId, version, reason)
          : await closePurchaseRequest(requestId, version, reason);
      if (res.ok) {
        notify("statusChanged");
        router.refresh();
      } else setError(res.error === "invalid" ? t("errors.reasonInvalid") : t(`errors.${res.error}`));
    });
  }

  return (
    <section className="flex flex-col gap-4 rounded-xl border border-border bg-card p-4" data-section="supply">
      <p className="text-xs text-muted-foreground">{t("lines")}</p>
      <ul className="flex flex-col gap-1">
        {items.map((l) => {
          const canMark = canGenerate && !l.purchase;
          return (
            <li
              key={l.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border px-3 py-2 text-sm"
              data-bought={l.purchase ? "true" : "false"}
            >
              <label className="flex items-center gap-2 max-md:min-h-11">
                {canMark ? (
                  <input
                    type="checkbox"
                    checked={marked.has(l.id)}
                    onChange={() => toggle(l.id)}
                    className="size-4 accent-brand"
                  />
                ) : null}
                <span>
                  {l.description}{" "}
                  <span className="tabular-nums text-muted-foreground">
                    {nf.format(l.quantity)}
                    {l.unit ? ` ${l.unit}` : ""}
                  </span>
                </span>
              </label>
              {l.purchase ? (
                <Link href={`/app/supplies/purchases/${l.purchase.id}`} className="text-xs text-brand hover:underline">
                  {t("inPurchase", { code: l.purchase.code ?? "—" })}
                </Link>
              ) : null}
            </li>
          );
        })}
      </ul>

      {canGenerate ? (
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-56">
            <Label htmlFor="req-supplier">{t("supplier")}</Label>
            <select
              id="req-supplier"
              className={selectClass}
              value={supplierId}
              onChange={(e) => setSupplierId(e.target.value)}
            >
              <option value="">{t("noSupplier")}</option>
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
          <Button type="button" onClick={onGenerate} disabled={pending || chosen.length === 0} data-move="generate">
            <ShoppingCart className="size-4" />
            {t("generate", { count: chosen.length })}
          </Button>
        </div>
      ) : null}

      {canRefuse || canClose ? (
        <div className="flex flex-wrap gap-2">
          {canRefuse ? (
            <Button type="button" variant="outline" onClick={() => onReason("refuse")} disabled={pending} data-move="refuse">
              <Ban className="size-4" />
              {t("refuse")}
            </Button>
          ) : null}
          {canClose ? (
            <Button type="button" variant="outline" onClick={() => onReason("close")} disabled={pending} data-move="close">
              <Archive className="size-4" />
              {t("close")}
            </Button>
          ) : null}
        </div>
      ) : null}

      {error ? (
        <p role="alert" className="text-sm text-red-500">
          {error}
        </p>
      ) : null}
    </section>
  );
}
