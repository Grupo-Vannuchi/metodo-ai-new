"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Plus, Trash2, X } from "lucide-react";
import { useRouter } from "@/i18n/navigation";
import { Button } from "@/components/ui/button";
import { Input, Label, Textarea } from "@/components/ui/field";
import { cn } from "@/lib/utils";
import { useNotify } from "@/components/ui/toast";
import { createPurchaseOrder, updatePurchaseOrder } from "@/app/actions/purchases";
import { itemRecentPrices } from "@/app/actions/purchase-prices";
import { formatDay } from "@/lib/obras/dates";
import type { PriceHint } from "@/lib/supplies/price-history";
import type { PurchaseFormOptions, PurchaseOrderDetail } from "@/lib/queries/purchases";
import { ActivityField, useObraActivities } from "@/components/obras/activity-field";
import type { ActivityOption } from "@/lib/queries/obra-activities";

/** `id`: the existing line's id ("" for a new one). The server copies the request link by it (etapa 3 §2). */
type Row = { key: number; id: string; itemId: string; description: string; quantity: string; unitPrice: string };

const selectCls = cn(
  "w-full rounded-lg border border-border bg-card px-3 py-2 text-sm",
  "focus-visible:border-brand focus-visible:outline-none",
);

type HintMap = Record<string, PriceHint[] | "loading" | "error">;

/** Asks the last prices of one item and stores the answer (etapa 3 §4); the caller marks it "loading" first. */
function askHints(itemId: string, setHints: React.Dispatch<React.SetStateAction<HintMap>>) {
  itemRecentPrices(itemId).then(
    (res) => setHints((h) => ({ ...h, [itemId]: res.ok ? res.hints : "error" })),
    () => setHints((h) => ({ ...h, [itemId]: "error" })),
  );
}

export function PurchaseForm({
  options,
  initial,
  obras,
  activities,
  onDone,
  onCancel,
}: {
  options: PurchaseFormOptions;
  initial?: PurchaseOrderDetail;
  /** The obras to link to (server-resolved with the Obras screen, the current one included); absent = no field. */
  obras?: { id: string; name: string }[];
  /** The activities with dates of the purchase's obra, the stored one included (with the Obras screen only). */
  activities?: ActivityOption[];
  onDone?: () => void;
  onCancel?: () => void;
}) {
  const t = useTranslations("supplies.purchases");
  const locale = useLocale();
  const router = useRouter();
  const notify = useNotify();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const brl = useMemo(() => new Intl.NumberFormat(locale, { style: "currency", currency: "BRL" }), [locale]);

  const itemById = useMemo(() => new Map(options.items.map((i) => [i.id, i])), [options.items]);

  // The last 3 prices paid for each item (etapa 3 §4): asked once per item while the form is open (again only after
  // an error), keyed by item, so two lines with the same item share one answer. The items already on the lines of an
  // edited purchase are asked on mount, marked "loading" from the first render (no setState inside the effect).
  const initialItemIds = useMemo(
    () => [...new Set((initial?.items ?? []).flatMap((i) => (i.itemId ? [i.itemId] : [])))],
    [initial],
  );
  const [hints, setHints] = useState<HintMap>(() =>
    Object.fromEntries(initialItemIds.map((id) => [id, "loading" as const])),
  );
  useEffect(() => {
    for (const id of initialItemIds) askHints(id, setHints);
  }, [initialItemIds]);
  function loadHints(itemId: string) {
    const known = hints[itemId];
    if (known !== undefined && known !== "error") return;
    setHints((h) => ({ ...h, [itemId]: "loading" }));
    askHints(itemId, setHints);
  }

  const [supplierId, setSupplierId] = useState(initial?.supplierId ?? "");
  const [warehouseId, setWarehouseId] = useState(initial?.warehouseId ?? "");
  const [expectedAt, setExpectedAt] = useState(
    initial?.expectedAt ? new Date(initial.expectedAt).toISOString().slice(0, 10) : "",
  );
  const [notes, setNotes] = useState(initial?.notes ?? "");
  const [obraId, setObraId] = useState(initial?.obraId ?? "");
  // Etapa 3 (5b): a purchase with lines from a request keeps the request's obra.
  const obraLocked = (initial?.requests.length ?? 0) > 0;
  const [activityId, setActivityId] = useState(initial?.activityId ?? "");
  const acts = useObraActivities(initial?.obraId ?? "", activities ?? []);
  function pickObra(next: string) {
    // Etapa 4 §1: another obra, another schedule: the activity is cleared and the new obra's list asked.
    setObraId(next);
    setActivityId("");
    acts.load(next);
  }
  const [rows, setRows] = useState<Row[]>(() =>
    initial && initial.items.length
      ? initial.items.map((i, idx) => ({
          key: idx,
          id: i.id,
          itemId: i.itemId ?? "",
          description: i.description,
          quantity: String(i.quantity),
          unitPrice: String(i.unitPrice),
        }))
      : [{ key: 0, id: "", itemId: "", description: "", quantity: "1", unitPrice: "" }],
  );
  // Next stable key for rows added after mount (initial rows use their index).
  const keyRef = useRef(initial && initial.items.length ? initial.items.length : 1);

  const grandTotal = rows.reduce((sum, r) => sum + (Number(r.quantity) || 0) * (Number(r.unitPrice) || 0), 0);

  function addRow() {
    setRows((rs) => [...rs, { key: keyRef.current++, id: "", itemId: "", description: "", quantity: "1", unitPrice: "" }]);
  }
  function removeRow(key: number) {
    setRows((rs) => (rs.length > 1 ? rs.filter((r) => r.key !== key) : rs));
  }
  function patchRow(key: number, patch: Partial<Row>) {
    setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  }
  function pickItem(key: number, itemId: string) {
    const it = itemId ? itemById.get(itemId) : null;
    patchRow(key, {
      itemId,
      ...(it
        ? {
            description: it.description,
            unitPrice: it.lastCost != null && it.lastCost > 0 ? String(it.lastCost) : undefined,
          }
        : {}),
    });
    if (itemId) loadHints(itemId);
  }

  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    const items = rows
      .filter((r) => r.description.trim() && Number(r.quantity) > 0)
      .map((r) => ({
        id: r.id,
        itemId: r.itemId,
        description: r.description.trim(),
        quantity: r.quantity,
        unitPrice: r.unitPrice || "0",
      }));
    if (!items.length) {
      setError(t("errNoItems"));
      return;
    }
    // The obra and its activity go only when the fields are shown, and always as strings ("" clears them): without
    // the keys, the action keeps the purchase's obra and activity (src/lib/queries/org-refs.ts).
    const base = { supplierId, warehouseId, expectedAt, notes, items };
    const input = obras ? { ...base, obraId: String(obraId), activityId: String(activityId) } : base;
    start(async () => {
      const res = initial
        ? await updatePurchaseOrder(initial.id, input, initial.version)
        : await createPurchaseOrder(input);
      if (res.ok) {
        notify("saved");
        if (onDone) onDone();
        else router.push(`/app/supplies/purchases/${res.id}`);
        router.refresh();
      } else {
        // conflict/state: someone else changed or sent the purchase since this page opened (etapa 3 §3).
        setError(
          res.error === "conflict" || res.error === "state"
            ? t("conflictError")
            : res.error === "activity"
              ? t("activityError")
              : t("saveError"),
        );
      }
    });
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-5">
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <Label htmlFor="supplierId">{t("supplier")}</Label>
          <select
            id="supplierId"
            className={selectCls}
            value={supplierId}
            onChange={(e) => setSupplierId(e.target.value)}
          >
            <option value="">{t("noSupplier")}</option>
            {options.suppliers.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <Label htmlFor="warehouseId">{t("warehouse")}</Label>
          <select
            id="warehouseId"
            className={selectCls}
            value={warehouseId}
            onChange={(e) => setWarehouseId(e.target.value)}
          >
            <option value="">{t("noWarehouse")}</option>
            {options.warehouses.map((w) => (
              <option key={w.id} value={w.id}>
                {w.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <Label htmlFor="expectedAt">{t("expectedAt")}</Label>
          <Input id="expectedAt" type="date" value={expectedAt} onChange={(e) => setExpectedAt(e.target.value)} />
        </div>
        {obras ? (
          <>
            <div>
              <Label htmlFor="obraId">{t("obra")}</Label>
              <select
                id="obraId"
                className={selectCls}
                value={obraId}
                disabled={obraLocked}
                onChange={(e) => pickObra(e.target.value)}
              >
                <option value="">—</option>
                {obras.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </select>
              {obraLocked ? <p className="mt-1 text-xs text-muted-foreground">{t("obraFromRequest")}</p> : null}
            </div>
            <ActivityField
              id="activityId"
              label={t("activity")}
              obraId={obraId}
              value={activityId}
              state={acts.of(obraId)}
              disabled={obraLocked}
              className={selectCls}
              onChange={setActivityId}
            />
          </>
        ) : null}
      </div>

      {/* Line items */}
      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold">{t("items")}</h2>
          <Button type="button" size="sm" variant="outline" onClick={addRow}>
            <Plus className="size-4" />
            {t("addLine")}
          </Button>
        </div>

        <div className="flex flex-col gap-2">
          {rows.map((r) => {
            const unit = r.itemId ? itemById.get(r.itemId)?.unit : null;
            const lineTotal = (Number(r.quantity) || 0) * (Number(r.unitPrice) || 0);
            const hint = r.itemId ? hints[r.itemId] : undefined;
            return (
              <div key={r.key} className="grid gap-2 rounded-lg border border-border bg-card p-3 sm:grid-cols-12">
                <div className="sm:col-span-5">
                  <select className={selectCls} value={r.itemId} onChange={(e) => pickItem(r.key, e.target.value)}>
                    <option value="">{t("freeLine")}</option>
                    {options.items.map((i) => (
                      <option key={i.id} value={i.id}>
                        {i.label}
                      </option>
                    ))}
                  </select>
                  <Input
                    className="mt-2"
                    placeholder={t("description")}
                    value={r.description}
                    maxLength={240}
                    onChange={(e) => patchRow(r.key, { description: e.target.value })}
                  />
                </div>
                <div className="sm:col-span-2">
                  <Input
                    type="number"
                    step="0.001"
                    min="0"
                    inputMode="decimal"
                    placeholder={t("qty")}
                    value={r.quantity}
                    onChange={(e) => patchRow(r.key, { quantity: e.target.value })}
                  />
                  {unit ? <span className="mt-1 block text-center text-[10px] text-muted-foreground">{unit}</span> : null}
                </div>
                <div className="sm:col-span-2">
                  <Input
                    type="number"
                    step="0.01"
                    min="0"
                    inputMode="decimal"
                    placeholder={t("unitPrice")}
                    value={r.unitPrice}
                    onChange={(e) => patchRow(r.key, { unitPrice: e.target.value })}
                  />
                </div>
                <div className="flex items-center justify-between gap-2 sm:col-span-3">
                  <span className="text-sm font-medium tabular-nums">{brl.format(lineTotal)}</span>
                  <button
                    type="button"
                    onClick={() => removeRow(r.key)}
                    aria-label={t("removeLine")}
                    className="rounded-lg p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-red-600 disabled:opacity-50 max-md:inline-flex max-md:size-11 max-md:items-center max-md:justify-center"
                    disabled={rows.length <= 1}
                  >
                    <Trash2 className="size-4" />
                  </button>
                </div>
                {hint !== undefined ? (
                  <p className="text-xs text-muted-foreground sm:col-span-12" data-price-hints={r.itemId}>
                    {hint === "loading"
                      ? t("hintsLoading")
                      : hint === "error"
                        ? t("hintsError")
                        : hint.length === 0
                          ? t("hintsNone")
                          : `${t("hintsLabel")} ${hint
                              .map(
                                (p) =>
                                  `${p.day ? formatDay(p.day) : "—"} · ${p.supplier ?? t("noSupplier")} · ${brl.format(p.unitPrice)}`,
                              )
                              .join("; ")}`}
                  </p>
                ) : null}
              </div>
            );
          })}
        </div>

        <div className="flex justify-end pt-1">
          <span className="text-sm text-muted-foreground">
            {t("total")}: <span className="ml-1 text-base font-semibold text-foreground tabular-nums">{brl.format(grandTotal)}</span>
          </span>
        </div>
      </div>

      <div>
        <Label htmlFor="notes">{t("notes")}</Label>
        <Textarea id="notes" rows={2} maxLength={2000} value={notes} onChange={(e) => setNotes(e.target.value)} />
      </div>

      {error ? <p className="text-sm text-red-600">{error}</p> : null}

      <div className="flex gap-2">
        <Button type="submit" disabled={pending}>
          {pending ? t("saving") : t("save")}
        </Button>
        <button
          type="button"
          onClick={() => (onCancel ? onCancel() : router.back())}
          className="inline-flex items-center gap-1 px-2 text-sm text-muted-foreground hover:text-foreground"
        >
          <X className="size-4" />
          {t("cancel")}
        </button>
      </div>
    </form>
  );
}
