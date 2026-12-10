"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/field";
import { MoneyInput } from "@/components/ui/money-input";
import { useConfirm } from "@/components/ui/confirm";
import { createActivity, updateActivity, type ActivityResult } from "@/app/actions/obra-activities";
import {
  ACTIVITY_NAME_MAX,
  SCHEDULE_FIRST_DAY,
  SCHEDULE_LAST_DAY,
  SCHEDULE_MAX_ITEMS,
  clearsAsParent,
  type ScheduleRow,
} from "@/lib/obras/schedule";

export type ItemFormMode = { kind: "new"; parent: ScheduleRow | null; group: boolean } | { kind: "edit"; row: ScheduleRow };

/**
 * A new item or an edit, inline under its line (no drawer). Only OWNER/ADMIN see it, and they always see the value. A
 * group edits only its name; an activity keeps both dates; an undated item takes both or none, and a value with or
 * without them (Orçamentos §5.1). A sub-item of an activity, or of an undated item with a value, asks first
 * (clearsAsParent), because the parent becomes a group and loses its dates and value (the server asks again:
 * needs_confirm without the flag).
 */
export function ScheduleItemForm({
  obraId,
  mode,
  onDone,
  onCancel,
}: {
  obraId: string;
  mode: ItemFormMode;
  onDone: () => void;
  onCancel: () => void;
}) {
  const t = useTranslations("obras.schedule");
  const confirm = useConfirm();
  const editing = mode.kind === "edit" ? mode.row : null;
  const [group, setGroup] = useState(mode.kind === "new" ? mode.group : false);
  const [name, setName] = useState(editing?.name ?? "");
  const [start, setStart] = useState(editing?.kind === "activity" ? (editing.start ?? "") : "");
  const [end, setEnd] = useState(editing?.kind === "activity" ? (editing.end ?? "") : "");
  const [budget, setBudget] = useState(editing && editing.kind !== "group" ? (editing.budget ?? 0) : 0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const withDates = editing ? editing.kind !== "group" : !group;
  // A new item that is not a group takes both dates or none (none = an undated item, which may have a value).
  const datesRequired = editing ? editing.kind === "activity" : false;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const input = {
      name,
      startDate: withDates ? start : "",
      endDate: withDates ? end : "",
      budget: withDates && budget > 0 ? budget : null,
    };
    let convert = false;
    if (mode.kind === "new" && mode.parent && clearsAsParent(mode.parent)) {
      convert = await confirm({
        description: t(mode.parent.kind === "activity" ? "confirmConvert" : "confirmConvertValue", {
          code: mode.parent.code,
        }),
        confirmLabel: t("confirmConvertAction"),
        variant: "danger",
      });
      if (!convert) return;
    }
    setBusy(true);
    setMessage(null);
    try {
      const r: ActivityResult =
        mode.kind === "new"
          ? await createActivity(obraId, mode.parent?.id ?? null, input, convert)
          : await updateActivity(mode.row.id, input);
      if (r.ok) onDone();
      else setMessage(t(`errors.${r.error}`, { max: SCHEDULE_MAX_ITEMS }));
    } catch {
      // The action threw (network down, request refused): never leave the button stuck in silence.
      setMessage(t("errors.unknown"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={(e) => void submit(e)} className="mt-2 flex flex-col gap-3 rounded-lg border border-border bg-muted/30 p-3">
      {mode.kind === "new" ? (
        <label className="flex items-center gap-2 text-sm max-md:min-h-11">
          <input type="checkbox" checked={group} onChange={(e) => setGroup(e.target.checked)} className="size-4" />
          {t("isGroup")}
        </label>
      ) : null}
      <div>
        <Label htmlFor="activity-name">{t("name")}</Label>
        <Input
          id="activity-name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={ACTIVITY_NAME_MAX}
          required
          autoFocus
        />
      </div>
      {withDates ? (
        <div className="flex flex-wrap gap-3">
          <div>
            <Label htmlFor="activity-start">{t("start")}</Label>
            <Input
              id="activity-start"
              type="date"
              min={SCHEDULE_FIRST_DAY}
              max={SCHEDULE_LAST_DAY}
              value={start}
              onChange={(e) => setStart(e.target.value)}
              required={datesRequired || end !== ""}
            />
          </div>
          <div>
            <Label htmlFor="activity-end">{t("end")}</Label>
            <Input
              id="activity-end"
              type="date"
              min={start || SCHEDULE_FIRST_DAY}
              max={SCHEDULE_LAST_DAY}
              value={end}
              onChange={(e) => setEnd(e.target.value)}
              required={datesRequired || start !== ""}
            />
          </div>
          <div className="min-w-40">
            <Label htmlFor="activity-budget">{t("budget")}</Label>
            <MoneyInput id="activity-budget" defaultValue={budget} onValueChange={setBudget} />
          </div>
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">{t("groupHint")}</p>
      )}
      {editing?.kind === "undated" || (mode.kind === "new" && !group && !start && !end) ? (
        <p className="text-xs text-muted-foreground">{t("undatedHint")}</p>
      ) : null}
      {message ? (
        <p role="alert" className="text-sm text-red-500">
          {message}
        </p>
      ) : null}
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={busy}>
          {t("save")}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onCancel} disabled={busy}>
          {t("cancel")}
        </Button>
      </div>
    </form>
  );
}
