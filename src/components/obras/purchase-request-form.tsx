"use client";

import { useRef, useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { Plus, Trash2 } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input, Label, Textarea } from "@/components/ui/field";
import { Link, useRouter } from "@/i18n/navigation";
import { useNotify } from "@/components/ui/toast";
import { createPurchaseRequest, updatePurchaseRequest } from "@/app/actions/purchase-requests";
import { REQUEST_MAX_LINES } from "@/lib/supplies/purchase-request";
import type { RequestFormValues } from "@/lib/validations/purchase-request";

const selectClass =
  "h-10 w-full rounded-lg border border-border bg-card px-3 text-sm focus-visible:border-brand focus-visible:outline-none max-md:h-11";

type Line = RequestFormValues["items"][number] & { key: number };

/**
 * Create or edit a purchase request (etapa 3 §1), made for the phone: free-text lines, never a price nor the catalog
 * (whoever buys does that). A new one opens its page; an edit sends the version it showed (`conflict` when someone
 * saved first) and stays, with the page refreshed.
 */
export function PurchaseRequestForm({
  obraId,
  id,
  version,
  defaults,
  activities,
  today,
}: {
  obraId: string;
  id?: string;
  version?: number;
  defaults: RequestFormValues;
  activities: { id: string; label: string }[];
  today: string;
}) {
  const t = useTranslations("supplies.requests");
  const router = useRouter();
  const notify = useNotify();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [title, setTitle] = useState(defaults.title);
  const [activityId, setActivityId] = useState(defaults.activityId);
  const [neededBy, setNeededBy] = useState(defaults.neededBy);
  const [notes, setNotes] = useState(defaults.notes);
  const keyRef = useRef(defaults.items.length);
  const [lines, setLines] = useState<Line[]>(() => defaults.items.map((l, key) => ({ ...l, key })));

  const patch = (key: number, p: Partial<Line>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...p } : l)));
  const add = () => setLines((ls) => [...ls, { key: keyRef.current++, description: "", quantity: "1", unit: "" }]);
  const remove = (key: number) => setLines((ls) => (ls.length > 1 ? ls.filter((l) => l.key !== key) : ls));

  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    const items = lines
      .filter((l) => l.description.trim())
      .map(({ description, quantity, unit }) => ({ description, quantity, unit }));
    if (!title.trim()) {
      setError(t("errors.titleRequired"));
      return;
    }
    if (items.length === 0) {
      setError(t("errors.noLines"));
      return;
    }
    const values: RequestFormValues = { title, activityId, neededBy, notes, items };
    start(async () => {
      const res =
        id && version !== undefined
          ? await updatePurchaseRequest(id, values, version)
          : await createPurchaseRequest(obraId, values);
      if (!res.ok) {
        setError(t(`errors.${res.error}`));
        return;
      }
      if (id) {
        notify("saved");
        router.refresh();
      } else {
        router.push(`/app/obras/${obraId}/requests/${res.id}`);
      }
    });
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4 rounded-xl border border-border bg-card p-4" noValidate>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <Label htmlFor="req-title">{t("title")}</Label>
          <Input id="req-title" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} />
        </div>
        <div>
          <Label htmlFor="req-activity">{t("activity")}</Label>
          <select
            id="req-activity"
            className={selectClass}
            value={activityId}
            onChange={(e) => setActivityId(e.target.value)}
          >
            <option value="">{t("noActivity")}</option>
            {activities.map((a) => (
              <option key={a.id} value={a.id}>
                {a.label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <Label htmlFor="req-needed">{t("neededBy")}</Label>
          <Input
            id="req-needed"
            type="date"
            min={today}
            value={neededBy}
            onChange={(e) => setNeededBy(e.target.value)}
          />
        </div>
      </div>

      <fieldset className="flex flex-col gap-3">
        <legend className="mb-1 text-sm font-medium">{t("lines")}</legend>
        {lines.map((l, i) => (
          <div
            key={l.key}
            className="grid grid-cols-2 gap-2 rounded-lg border border-border p-3 sm:grid-cols-[1fr_7rem_6rem_auto]"
          >
            <div className="col-span-2 sm:col-span-1">
              <Label htmlFor={`req-line-${l.key}`}>{t("lineDescription", { n: i + 1 })}</Label>
              <Input
                id={`req-line-${l.key}`}
                value={l.description}
                maxLength={200}
                onChange={(e) => patch(l.key, { description: e.target.value })}
              />
            </div>
            <div>
              <Label htmlFor={`req-qty-${l.key}`}>{t("quantity")}</Label>
              <Input
                id={`req-qty-${l.key}`}
                inputMode="decimal"
                value={l.quantity}
                onChange={(e) => patch(l.key, { quantity: e.target.value })}
              />
            </div>
            <div>
              <Label htmlFor={`req-unit-${l.key}`}>{t("unit")}</Label>
              <Input
                id={`req-unit-${l.key}`}
                value={l.unit}
                maxLength={20}
                placeholder={t("unitHint")}
                onChange={(e) => patch(l.key, { unit: e.target.value })}
              />
            </div>
            <div className="col-span-2 flex justify-end sm:col-span-1 sm:items-end">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => remove(l.key)}
                disabled={lines.length === 1}
                aria-label={t("removeLine", { n: i + 1 })}
                className="max-md:min-h-11"
              >
                <Trash2 className="size-4" />
              </Button>
            </div>
          </div>
        ))}
        {lines.length < REQUEST_MAX_LINES ? (
          <Button type="button" variant="outline" size="sm" onClick={add} className="w-fit max-md:min-h-11">
            <Plus className="size-4" />
            {t("addLine")}
          </Button>
        ) : null}
      </fieldset>

      <div>
        <Label htmlFor="req-notes">{t("notes")}</Label>
        <Textarea id="req-notes" rows={3} maxLength={1000} value={notes} onChange={(e) => setNotes(e.target.value)} />
      </div>
      <p className="text-xs text-muted-foreground">{t("noPriceHint")}</p>
      {error ? (
        <p role="alert" className="text-sm text-red-500">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={pending}>
          {id ? t("save") : t("create")}
        </Button>
        <Link href={`/app/obras/${obraId}?tab=compras`} className={buttonVariants({ variant: "ghost" })}>
          {t("back")}
        </Link>
      </div>
    </form>
  );
}
