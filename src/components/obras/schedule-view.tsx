"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { ArrowDown, ArrowUp, FolderInput, Pencil, Plus, Trash2, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/field";
import { useConfirm } from "@/components/ui/confirm";
import { useRouter } from "@/i18n/navigation";
import { deleteActivity, moveActivity, reorderActivity, type ActivityResult } from "@/app/actions/obra-activities";
import {
  moveTargets,
  SCHEDULE_MAX_DEPTH,
  SCHEDULE_MAX_ITEMS,
  type MoveTarget,
  type ScheduleRow,
  type WeightBasis,
} from "@/lib/obras/schedule";
import { formatDay } from "@/lib/obras/dates";
import { formatBRL } from "@/lib/money";
import { cn } from "@/lib/utils";
import { SCHEDULE_SITUATION_STYLE } from "@/components/obras/status-style";
import { ScheduleItemForm, type ItemFormMode } from "@/components/obras/schedule-item-form";
import { ScheduleImport } from "@/components/obras/schedule-import";

const ROOT = "__root__";
const selectClass =
  "h-10 w-full rounded-lg border border-border bg-card px-3 text-sm focus-visible:border-brand focus-visible:outline-none max-md:h-11";

type Open = { at: string | null; form: ItemFormMode } | { at: string; move: true } | null;

function IconButton({
  label,
  onClick,
  disabled,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  children: React.ReactNode;
}) {
  return (
    <Button
      type="button"
      size="sm"
      variant="ghost"
      aria-label={label}
      title={label}
      onClick={onClick}
      disabled={disabled}
      className="px-2 max-md:w-11"
    >
      {children}
    </Button>
  );
}

/** Where to move one item: the first level or any item moveTargets allows; into an activity asks first. */
function MoveForm({
  row,
  rows,
  busy,
  onMove,
  onCancel,
}: {
  row: ScheduleRow;
  rows: ScheduleRow[];
  busy: boolean;
  onMove: (target: MoveTarget) => void;
  onCancel: () => void;
}) {
  const t = useTranslations("obras.schedule");
  // An activity with progress never becomes a group (spec §1): it is not offered as a parent.
  const targets = moveTargets(rows, row.id).filter((x) => !x.converts || !rows.find((r) => r.id === x.parentId)?.locked);
  const [choice, setChoice] = useState("");
  const label = (id: string | null) => {
    if (id === null) return t("moveRoot");
    const r = rows.find((x) => x.id === id);
    return r ? `${r.code} ${r.name}` : id;
  };
  return (
    <form
      className="mt-2 flex flex-wrap items-end gap-2 rounded-lg border border-border bg-muted/30 p-3"
      onSubmit={(e) => {
        e.preventDefault();
        const target = targets.find((x) => (x.parentId ?? ROOT) === choice);
        if (target) onMove(target);
      }}
    >
      <div className="min-w-0 flex-1">
        <Label htmlFor="move-target">{t("moveTo")}</Label>
        <select id="move-target" className={selectClass} value={choice} onChange={(e) => setChoice(e.target.value)} required>
          <option value="" disabled>
            {t("moveChoose")}
          </option>
          {targets.map((x) => (
            <option key={x.parentId ?? ROOT} value={x.parentId ?? ROOT}>
              {label(x.parentId)}
            </option>
          ))}
        </select>
      </div>
      <Button type="submit" size="sm" disabled={busy || choice === ""}>
        {t("moveSubmit")}
      </Button>
      <Button type="button" size="sm" variant="ghost" onClick={onCancel} disabled={busy}>
        {t("cancel")}
      </Button>
    </form>
  );
}

/**
 * The Planejamento tab (spec etapa 2 §1): the schedule as an indented list (no table, so it reads on a phone). Values
 * only arrive when the member may see them (`showBudget`); editing is for OWNER/ADMIN in an open obra (`canEdit`, which
 * implies `showBudget`). The server checks everything again. Each line shows the official %, the one waiting for
 * approval and the situation (spec §1). A line some RDO points at (`locked`) loses "add a subitem" and the bin, is never
 * a target that would turn it into a group, and switches the import off.
 */
export function ScheduleView({
  obraId,
  rows,
  weightsBy,
  canEdit,
  showBudget,
  closed,
}: {
  obraId: string;
  rows: ScheduleRow[];
  weightsBy: WeightBasis | null;
  canEdit: boolean;
  showBudget: boolean;
  closed: boolean;
}) {
  const t = useTranslations("obras.schedule");
  const router = useRouter();
  const confirm = useConfirm();
  const [open, setOpen] = useState<Open>(null);
  const [importing, setImporting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const full = rows.length >= SCHEDULE_MAX_ITEMS;
  const anyLocked = rows.some((r) => r.locked);

  function done() {
    setOpen(null);
    setImporting(false);
    setMessage(null);
    router.refresh();
  }

  async function run(action: () => Promise<ActivityResult>) {
    setBusy(true);
    setMessage(null);
    try {
      const r = await action();
      if (r.ok) done();
      else setMessage(t(`errors.${r.error}`, { max: SCHEDULE_MAX_ITEMS }));
    } catch {
      // The action threw (network down, request refused): never leave the buttons stuck in silence.
      setMessage(t("errors.unknown"));
    } finally {
      setBusy(false);
    }
  }

  async function remove(row: ScheduleRow) {
    const ok = await confirm({
      description: t("confirmDelete", { code: row.code, name: row.name }),
      confirmLabel: t("deleteAction"),
      variant: "danger",
    });
    if (ok) await run(() => deleteActivity(row.id));
  }

  async function move(row: ScheduleRow, target: MoveTarget) {
    if (target.converts) {
      const parent = rows.find((r) => r.id === target.parentId);
      const ok = await confirm({
        // An activity loses dates and value; an undated item with a value, the value (clearsAsParent).
        description: t(parent?.kind === "activity" ? "confirmConvert" : "confirmConvertValue", { code: parent?.code ?? "" }),
        confirmLabel: t("confirmConvertAction"),
        variant: "danger",
      });
      if (!ok) return;
    }
    await run(() => moveActivity(row.id, target.parentId, target.converts));
  }

  return (
    <section className="flex flex-col gap-3" aria-labelledby="schedule-title">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 id="schedule-title" className="text-sm font-semibold">
            {t("title")}
          </h2>
          <p className="text-xs text-muted-foreground">{t("count", { n: rows.length })}</p>
          {weightsBy ? (
            <p className="text-xs text-muted-foreground">{t(weightsBy === "budget" ? "weightsBudget" : "weightsDuration")}</p>
          ) : null}
        </div>
        {canEdit ? (
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy || full}
              onClick={() => setOpen({ at: null, form: { kind: "new", parent: null, group: false } })}
            >
              <Plus className="size-4" />
              {t("newActivity")}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy || full}
              onClick={() => setOpen({ at: null, form: { kind: "new", parent: null, group: true } })}
            >
              <Plus className="size-4" />
              {t("newGroup")}
            </Button>
            <Button type="button" size="sm" variant="outline" disabled={busy || anyLocked} onClick={() => setImporting(true)}>
              <Upload className="size-4" />
              {t("import")}
            </Button>
            {anyLocked ? <p className="w-full text-xs text-muted-foreground">{t("importLocked")}</p> : null}
          </div>
        ) : null}
      </div>
      {closed ? <p className="text-sm text-muted-foreground">{t("readOnly")}</p> : null}
      {message ? (
        <p role="alert" className="text-sm text-red-500">
          {message}
        </p>
      ) : null}
      {canEdit && importing ? (
        <ScheduleImport obraId={obraId} existing={rows.length} onDone={done} onCancel={() => setImporting(false)} />
      ) : null}
      {canEdit && open && open.at === null && "form" in open ? (
        <ScheduleItemForm obraId={obraId} mode={open.form} onDone={done} onCancel={() => setOpen(null)} />
      ) : null}
      {rows.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
          {canEdit ? t("emptyHint") : t("empty")}
        </p>
      ) : (
        <ol className="rounded-xl border border-border bg-card px-3">
          {rows.map((row) => {
            const siblings = rows.filter((r) => r.parentId === row.parentId);
            const at = siblings.findIndex((r) => r.id === row.id);
            const here = open !== null && open.at === row.id;
            return (
              <li key={row.id} className="border-b border-border py-2 last:border-b-0">
                <div
                  className="flex flex-wrap items-center gap-x-3 gap-y-1"
                  style={{ paddingLeft: `${(row.depth - 1) * 1.25}rem` }}
                >
                  <span className="shrink-0 text-sm tabular-nums text-muted-foreground">{row.code}</span>
                  <div className="min-w-0 flex-1">
                    <p className={cn("break-words text-sm", row.kind === "group" && "font-semibold")}>{row.name}</p>
                    {row.start && row.end ? (
                      <p className="text-xs tabular-nums text-muted-foreground">
                        {formatDay(row.start)} – {formatDay(row.end)} · {t("days", { n: row.days ?? 0 })}
                        {showBudget && row.budget != null ? ` · ${formatBRL(row.budget)}` : ""}
                      </p>
                    ) : showBudget && row.budget != null ? (
                      // Orçamentos §5.1: an undated item with a value, or a group whose items are all undated.
                      <p className="text-xs tabular-nums text-muted-foreground">{formatBRL(row.budget)}</p>
                    ) : null}
                    {row.pending ? (
                      <p className="text-xs text-amber-600">
                        {t("pending", { n: row.pending.percent, day: formatDay(row.pending.day) })}
                      </p>
                    ) : null}
                  </div>
                  {row.percent !== null ? (
                    <span className="shrink-0 text-sm font-medium tabular-nums">{t("percentLabel", { n: row.percent })}</span>
                  ) : null}
                  <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-xs font-medium", SCHEDULE_SITUATION_STYLE[row.situation])}>
                    {t(`situation.${row.situation}`)}
                  </span>
                  {canEdit ? (
                    <div className="flex shrink-0 flex-wrap gap-1">
                      <IconButton
                        label={t("edit", { code: row.code })}
                        disabled={busy}
                        onClick={() => setOpen({ at: row.id, form: { kind: "edit", row } })}
                      >
                        <Pencil className="size-4" />
                      </IconButton>
                      {row.depth < SCHEDULE_MAX_DEPTH && !row.locked ? (
                        <IconButton
                          label={t("addChild", { code: row.code })}
                          disabled={busy || full}
                          onClick={() => setOpen({ at: row.id, form: { kind: "new", parent: row, group: false } })}
                        >
                          <Plus className="size-4" />
                        </IconButton>
                      ) : null}
                      <IconButton
                        label={t("moveUp", { code: row.code })}
                        disabled={busy || at <= 0}
                        onClick={() => void run(() => reorderActivity(row.id, "up"))}
                      >
                        <ArrowUp className="size-4" />
                      </IconButton>
                      <IconButton
                        label={t("moveDown", { code: row.code })}
                        disabled={busy || at >= siblings.length - 1}
                        onClick={() => void run(() => reorderActivity(row.id, "down"))}
                      >
                        <ArrowDown className="size-4" />
                      </IconButton>
                      <IconButton
                        label={t("move", { code: row.code })}
                        disabled={busy}
                        onClick={() => setOpen({ at: row.id, move: true })}
                      >
                        <FolderInput className="size-4" />
                      </IconButton>
                      {row.childCount === 0 && !row.locked ? (
                        <IconButton label={t("delete", { code: row.code })} disabled={busy} onClick={() => void remove(row)}>
                          <Trash2 className="size-4" />
                        </IconButton>
                      ) : null}
                    </div>
                  ) : null}
                </div>
                {canEdit && here && "form" in open ? (
                  <ScheduleItemForm obraId={obraId} mode={open.form} onDone={done} onCancel={() => setOpen(null)} />
                ) : null}
                {canEdit && here && "move" in open ? (
                  <MoveForm
                    row={row}
                    rows={rows}
                    busy={busy}
                    onMove={(target) => void move(row, target)}
                    onCancel={() => setOpen(null)}
                  />
                ) : null}
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
