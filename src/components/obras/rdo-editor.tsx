"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { ArrowLeft, Copy, Plus, Send, Trash2, CheckCircle2, Undo2, RotateCcw, CloudOff, FileDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/field";
import { useConfirm } from "@/components/ui/confirm";
import { usePrompt } from "@/components/ui/prompt";
import { Link, useRouter } from "@/i18n/navigation";
import { cn } from "@/lib/utils";
import { formatDay } from "@/lib/obras/dates";
import { RDO_STATUS_STYLE } from "@/components/obras/status-style";
import { RdoProgress } from "@/components/obras/rdo-progress";
import type { RdoActivityOption } from "@/lib/obras/progress";
import {
  RDO_WEATHER,
  toRdoInput,
  type RdoFormValues,
  type RdoLaborRow,
  type RdoEquipmentRow,
  type RdoProgressRow,
} from "@/lib/validations/rdo";
import type { RdoMove } from "@/lib/obras/rdo-status";
import type { RdoView, RdoOptions } from "@/lib/queries/rdos";
import { RDO_PHOTOS_MAX, type RdoPhoto } from "@/lib/obras/photo-rules";
import { PhotoGrid } from "@/components/obras/photo-grid";
import {
  saveRdo,
  previousDayLines,
  submitRdo,
  approveRdo,
  returnRdo,
  reopenRdo,
  deleteRdo,
  removeRdoPhoto,
} from "@/app/actions/rdo";

type SaveState = "saved" | "pending" | "saving" | "offline" | "error" | "conflict";
type LocalCopy = { base: number; values: RdoFormValues };

const SAVE_DELAY_MS = 1500;
const RETRY_MS = 10_000;
const key = (rdoId: string) => `obra-rdo:${rdoId}`;
const reapplyKey = (rdoId: string) => `obra-rdo-reapply:${rdoId}`;

/** The local copy (spec §5): in localStorage until the server confirms; every access in try/catch. */
function readLocal(rdoId: string): LocalCopy | null {
  try {
    const raw = window.localStorage.getItem(key(rdoId));
    return raw ? (JSON.parse(raw) as LocalCopy) : null;
  } catch {
    return null;
  }
}
function writeLocal(rdoId: string, copy: LocalCopy) {
  try {
    window.localStorage.setItem(key(rdoId), JSON.stringify(copy));
  } catch {
    /* private window or full storage: the server save still runs */
  }
}
function clearLocal(rdoId: string) {
  try {
    window.localStorage.removeItem(key(rdoId));
  } catch {
    /* nothing to clear */
  }
}
/** A copy saved before the progress existed has no `progress`: it keeps the server's lines, never an empty list. */
function withProgress(copy: LocalCopy | null, server: RdoProgressRow[]): LocalCopy | null {
  return copy && !Array.isArray(copy.values.progress) ? { ...copy, values: { ...copy.values, progress: server } } : copy;
}
const same = (a: RdoFormValues, b: RdoFormValues) => JSON.stringify(a) === JSON.stringify(b);

/** Only complete lines go to the server (a row being typed would make the whole save invalid). */
function sendable(v: RdoFormValues) {
  return toRdoInput({
    ...v,
    labor: v.labor.filter((l) => l.role.trim()),
    equipment: v.equipment.filter((e) => e.name.trim()),
  });
}

const selectClass =
  "h-10 w-full rounded-lg border border-border bg-card px-3 text-sm focus-visible:border-brand focus-visible:outline-none disabled:opacity-70 max-md:h-11";

const PERIODS = [
  { weather: "weatherMorning", workable: "workableMorning", label: "morning" },
  { weather: "weatherAfternoon", workable: "workableAfternoon", label: "afternoon" },
  { weather: "weatherNight", workable: "workableNight", label: "night" },
] as const;

const TEXTS = ["activitiesDone", "activitiesStopped", "materialsReceived", "materialsUsed", "visits", "comments"] as const;

/**
 * The RDO editor, phone first (spec §5). A draft saves by itself: each change waits 1.5 s, one save at a time, always
 * with the version the screen holds; the newest state goes next. The local copy survives a lost signal and is never
 * thrown away on a conflict: saving pauses until the person picks "see the new version", "reapply mine" or "discard
 * mine". Outside DRAFT everything is read only. Progress lines: see RdoProgress.
 */
export function RdoEditor({
  rdo,
  photos,
  options,
  activities,
  moves,
  canDelete,
  today,
}: {
  rdo: RdoView;
  photos: RdoPhoto[];
  options: RdoOptions;
  activities: RdoActivityOption[];
  moves: RdoMove[];
  canDelete: boolean;
  today: string;
}) {
  const t = useTranslations("obras.rdo");
  const router = useRouter();
  const confirm = useConfirm();
  const prompt = usePrompt();
  const editable = rdo.status === "DRAFT";

  const [values, setValues] = useState<RdoFormValues>(rdo.values);
  const [saveState, setSaveState] = useState<SaveState>("saved");
  const [stale, setStale] = useState<LocalCopy | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [photosBusy, setPhotosBusy] = useState(false);
  const [badLine, setBadLine] = useState<number | null>(null);

  const version = useRef(rdo.version);
  const latest = useRef(rdo.values);
  const dirty = useRef(false);
  const inFlight = useRef(false);
  const paused = useRef(false);
  const hold = useRef(false);
  const edits = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  function schedule(ms = SAVE_DELAY_MS) {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush(), ms);
  }

  async function flush() {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    if (!editable || paused.current || inFlight.current || !dirty.current) return;
    inFlight.current = true;
    dirty.current = false;
    setSaveState("saving");
    let retry = false;
    try {
      const sent = edits.current;
      const r = await saveRdo(rdo.id, version.current, sendable(latest.current));
      if (r.ok) {
        setBadLine(null);
        version.current = r.version;
        if (dirty.current) writeLocal(rdo.id, { base: r.version, values: latest.current });
        else {
          clearLocal(rdo.id);
          setSaveState("saved");
        }
      } else if (r.error === "conflict") {
        // Someone saved first: keep the copy, stop saving until the person decides.
        paused.current = true;
        dirty.current = true;
        setStale({ base: version.current, values: latest.current });
        setSaveState("conflict");
      } else if (r.error === "locked" || r.error === "not_found") {
        paused.current = true;
        setMessage(t(`error.${r.error}`));
        router.refresh();
      } else {
        // Only "unknown" may pass by itself: any other refusal waits for the next change instead of a request every
        // 1.5 s (a change made while this was on its way still goes).
        dirty.current = true;
        hold.current = r.error !== "unknown" && edits.current === sent;
        setBadLine(r.error === "progress_invalid" ? (r.line ?? null) : null);
        setSaveState("error");
        setMessage(t(`error.${r.error}`, { line: r.line ?? 0 }));
      }
    } catch {
      // No signal: the copy is on this device; try again later and when the signal comes back.
      dirty.current = true;
      retry = true;
      setSaveState("offline");
    } finally {
      inFlight.current = false;
      if (!paused.current && !hold.current && dirty.current) schedule(retry ? RETRY_MS : SAVE_DELAY_MS);
    }
  }

  function update(patch: Partial<RdoFormValues>) {
    if (!editable) return;
    edits.current++;
    hold.current = false;
    setBadLine(null);
    const next = { ...latest.current, ...patch };
    latest.current = next;
    setValues(next);
    writeLocal(rdo.id, { base: version.current, values: next });
    dirty.current = true;
    if (paused.current) {
      setStale({ base: version.current, values: next });
      return;
    }
    setMessage(null);
    setSaveState("pending");
    schedule();
  }

  // On open: a local copy on the same version is work that never reached the server (apply and save it); on an
  // older version it is a conflict (show the strip, keep the copy). "Reapply" after a refresh lands here too. The
  // copy lives in localStorage (outside React): it is read after mount and applied in a callback.
  useEffect(() => {
    if (!editable) return;
    const restore = () => {
      const local = withProgress(readLocal(rdo.id), rdo.values.progress);
      if (!local) return;
      if (same(local.values, rdo.values)) {
        clearLocal(rdo.id);
        return;
      }
      let reapply = false;
      try {
        reapply = window.sessionStorage.getItem(reapplyKey(rdo.id)) === "1";
        window.sessionStorage.removeItem(reapplyKey(rdo.id));
      } catch {
        /* no session storage: show the strip instead */
      }
      if (local.base === rdo.version || reapply) {
        latest.current = local.values;
        setValues(local.values);
        writeLocal(rdo.id, { base: rdo.version, values: local.values });
        dirty.current = true;
        setSaveState("pending");
        schedule(0);
      } else {
        paused.current = true;
        setStale(local);
        setSaveState("conflict");
      }
    };
    const id = setTimeout(restore, 0);
    return () => clearTimeout(id);
    // Only on mount (the page remounts with each new version).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Back online → send; leaving with unsent changes → the browser asks.
  useEffect(() => {
    const online = () => {
      if (dirty.current && !paused.current && !hold.current) void flush();
    };
    const leave = (e: BeforeUnloadEvent) => {
      if (dirty.current || inFlight.current) e.preventDefault();
    };
    window.addEventListener("online", online);
    window.addEventListener("beforeunload", leave);
    return () => {
      window.removeEventListener("online", online);
      window.removeEventListener("beforeunload", leave);
      if (timer.current) clearTimeout(timer.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Conflict strip: see the newer version (the copy stays). */
  function seeNewVersion() {
    router.refresh();
  }

  /** Conflict strip: my values on top of the newest version. On this screen the newest version is unknown until a
   *  refresh, so a flag makes the remounted editor apply and save them right away. */
  function reapplyMine() {
    if (stale && stale.base < rdo.version) {
      latest.current = stale.values;
      setValues(stale.values);
      writeLocal(rdo.id, { base: rdo.version, values: stale.values });
      paused.current = false;
      dirty.current = true;
      setStale(null);
      setSaveState("pending");
      schedule(0);
      return;
    }
    try {
      window.sessionStorage.setItem(reapplyKey(rdo.id), "1");
    } catch {
      /* without session storage the strip shows again after the refresh */
    }
    router.refresh();
  }

  async function discardMine() {
    const ok = await confirm({ description: t("conflict.discardConfirm"), confirmLabel: t("conflict.discard"), variant: "danger" });
    if (!ok) return;
    clearLocal(rdo.id);
    paused.current = false;
    dirty.current = false;
    setStale(null);
    setSaveState("saved");
    latest.current = rdo.values;
    setValues(rdo.values);
    router.refresh();
  }

  async function copyPrevious() {
    setMessage(null);
    const r = await previousDayLines(rdo.id);
    if (!r.ok) {
      setMessage(t(`error.${r.error}`));
      return;
    }
    if (!r.day) {
      setMessage(t("copy.none"));
      return;
    }
    const ok = await confirm({ description: t("copy.confirm", { day: formatDay(r.day) }), confirmLabel: t("copy.button") });
    if (!ok) return;
    // Labor and equipment only (spec §2: never the progress).
    update({ labor: r.labor, equipment: r.equipment });
  }

  async function doMove(m: RdoMove) {
    setMessage(null);
    let note = "";
    if (m === "return" || m === "reopen") {
      const n = await prompt({ title: t(`move.${m}`), label: t("reason"), confirmLabel: t(`move.${m}`) });
      if (n == null) return;
      note = n;
    } else if (m === "approve" || m === "submit") {
      const ok = await confirm({ description: t(`confirm.${m}`), confirmLabel: t(`move.${m}`) });
      if (!ok) return;
    }
    setBusy(true);
    try {
      if (m === "submit") {
        await flush();
        if (inFlight.current || dirty.current || paused.current) {
          // A refusal (hold) already says what to fix; otherwise a save is still on its way.
          if (!hold.current) setMessage(t("saveFirst"));
          return;
        }
      }
      const r =
        m === "submit"
          ? await submitRdo(rdo.id, version.current)
          : m === "approve"
            ? await approveRdo(rdo.id)
            : m === "return"
              ? await returnRdo(rdo.id, note)
              : await reopenRdo(rdo.id, note);
      if (r.ok) {
        clearLocal(rdo.id);
        router.refresh();
      } else {
        setMessage(t(`error.${r.error}`));
      }
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    const ok = await confirm({ description: t("deleteConfirm"), confirmLabel: t("delete"), variant: "danger" });
    if (!ok) return;
    const r = await deleteRdo(rdo.id);
    if (r.ok) {
      clearLocal(rdo.id);
      router.push(`/app/obras/${rdo.obraId}?tab=rdo`);
    } else {
      setMessage(t(`error.${r.error}`));
    }
  }

  const setLabor = (i: number, patch: Partial<RdoLaborRow>) =>
    update({ labor: values.labor.map((l, j) => (j === i ? { ...l, ...patch } : l)) });
  const setEquipment = (i: number, patch: Partial<RdoEquipmentRow>) =>
    update({ equipment: values.equipment.map((e, j) => (j === i ? { ...e, ...patch } : e)) });
  const progressName = (id: string) => {
    const o = activities.find((a) => a.id === id) ?? rdo.progress.find((l) => l.activityId === id);
    return o ? `${o.code} ${o.name}` : "—";
  };
  const yesNo = (b: boolean | null) => (b === true ? "yes" : b === false ? "no" : "");
  const laborTotal = values.labor.reduce((s, l) => s + (l.role.trim() ? l.quantity : 0), 0);
  const moveIcon = { submit: Send, approve: CheckCircle2, return: Undo2, reopen: RotateCcw } as const;

  return (
    <div className="flex flex-col gap-5 pb-24">
      <div className="flex flex-col gap-1">
        <Link
          href={`/app/obras/${rdo.obraId}?tab=rdo`}
          className="inline-flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="size-4" />
          {rdo.obra.code} · {rdo.obra.name}
        </Link>
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-2xl font-bold tracking-tight">{t("title", { number: rdo.number })}</h1>
          <span className={cn("rounded-full px-2 py-0.5 text-xs font-medium", RDO_STATUS_STYLE[rdo.status])}>
            {t(`status.${rdo.status}`)}
          </span>
          <a
            href={`/api/obras/${rdo.obraId}/rdo/${rdo.id}/document?format=pdf`}
            target="_blank"
            rel="noopener noreferrer"
            className="ml-auto inline-flex items-center gap-1 rounded-lg border border-border px-2.5 py-1 text-xs font-medium hover:bg-muted"
          >
            <FileDown className="size-3.5" />
            {t("pdf")}
          </a>
        </div>
        {editable ? (
          <p className={cn("flex items-center gap-1 text-xs", saveState === "offline" || saveState === "error" ? "text-amber-600" : "text-muted-foreground")}>
            {saveState === "offline" ? <CloudOff className="size-3.5" /> : null}
            {t(`save.${saveState}`)}
          </p>
        ) : (
          <p className="text-xs text-muted-foreground">
            {rdo.submittedAt && rdo.createdByName ? t("sentBy", { name: rdo.createdByName }) : null}
            {rdo.approvedAt && rdo.approvedByName ? ` · ${t("approvedBy", { name: rdo.approvedByName, day: formatDay(rdo.approvedAt) })}` : null}
          </p>
        )}
      </div>

      {stale ? (
        <div role="alert" className="flex flex-col gap-3 rounded-xl border border-amber-500/40 bg-amber-500/10 p-4">
          <p className="text-sm font-medium">{t("conflict.title")}</p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" size="sm" onClick={seeNewVersion}>
              {t("conflict.see")}
            </Button>
            <Button type="button" size="sm" onClick={reapplyMine}>
              {t("conflict.reapply")}
            </Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => void discardMine()}>
              {t("conflict.discard")}
            </Button>
          </div>
          <details className="text-xs">
            <summary className="cursor-pointer text-muted-foreground">{t("conflict.mine")}</summary>
            <pre className="mt-2 max-h-60 overflow-auto whitespace-pre-wrap rounded-lg bg-card p-3">
              {TEXTS.map((f) => (stale.values[f] ? `${t(`text.${f}`)}:\n${stale.values[f]}\n\n` : "")).join("")}
              {stale.values.labor.map((l) => `${l.quantity} × ${l.role}${l.companyName ? ` (${l.companyName})` : ""}\n`).join("")}
              {stale.values.equipment.map((e) => `${e.quantity} × ${e.name}${e.hours != null ? ` · ${e.hours} h` : ""}\n`).join("")}
              {stale.values.progress.map((p) => `${progressName(p.activityId)} · ${p.percent}%\n`).join("")}
            </pre>
          </details>
        </div>
      ) : null}

      {message ? (
        <p role="alert" className="text-sm text-red-500">
          {message}
        </p>
      ) : null}

      <fieldset className="rounded-xl border border-border bg-card p-4" disabled={!editable}>
        <legend className="px-1 text-sm font-medium">{t("section.day")}</legend>
        <div className="mt-2 grid gap-3 sm:grid-cols-4">
          <div>
            <label htmlFor="rdo-date" className="mb-1 block text-xs text-muted-foreground">
              {t("date")}
            </label>
            <Input
              id="rdo-date"
              type="date"
              max={today}
              value={values.date}
              disabled={!editable || !!rdo.submittedAt}
              onChange={(e) => e.target.value && update({ date: e.target.value })}
            />
          </div>
          <div>
            <label htmlFor="rdo-start" className="mb-1 block text-xs text-muted-foreground">
              {t("workStart")}
            </label>
            <Input id="rdo-start" type="time" value={values.workStart} onChange={(e) => update({ workStart: e.target.value })} />
          </div>
          <div>
            <label htmlFor="rdo-end" className="mb-1 block text-xs text-muted-foreground">
              {t("workEnd")}
            </label>
            <Input id="rdo-end" type="time" value={values.workEnd} onChange={(e) => update({ workEnd: e.target.value })} />
          </div>
          <div>
            <label htmlFor="rdo-hours" className="mb-1 block text-xs text-muted-foreground">
              {t("productiveHours")}
            </label>
            <Input
              id="rdo-hours"
              type="number"
              inputMode="decimal"
              min={0}
              max={24}
              step={0.5}
              value={values.productiveHours ?? ""}
              onChange={(e) => update({ productiveHours: e.target.value === "" ? null : Math.min(24, Math.max(0, Number(e.target.value))) })}
            />
          </div>
        </div>
      </fieldset>

      <fieldset className="rounded-xl border border-border bg-card p-4" disabled={!editable}>
        <legend className="px-1 text-sm font-medium">{t("section.weather")}</legend>
        <div className="mt-2 grid gap-3 sm:grid-cols-3">
          {PERIODS.map((p) => (
            <div key={p.label} className="flex flex-col gap-2">
              <span className="text-xs font-medium text-muted-foreground">{t(`period.${p.label}`)}</span>
              <select
                aria-label={`${t(`period.${p.label}`)} · ${t("weatherLabel")}`}
                className={selectClass}
                value={values[p.weather] ?? ""}
                onChange={(e) => update({ [p.weather]: e.target.value || null } as Partial<RdoFormValues>)}
              >
                <option value="">—</option>
                {RDO_WEATHER.map((w) => (
                  <option key={w} value={w}>
                    {t(`weather.${w}`)}
                  </option>
                ))}
              </select>
              <select
                aria-label={`${t(`period.${p.label}`)} · ${t("workable")}`}
                className={selectClass}
                value={yesNo(values[p.workable])}
                onChange={(e) =>
                  update({ [p.workable]: e.target.value === "" ? null : e.target.value === "yes" } as Partial<RdoFormValues>)
                }
              >
                <option value="">{t("workable")}: —</option>
                <option value="yes">{t("workable")}: {t("yes")}</option>
                <option value="no">{t("workable")}: {t("no")}</option>
              </select>
            </div>
          ))}
        </div>
      </fieldset>

      <fieldset className="rounded-xl border border-border bg-card p-4" disabled={!editable}>
        <legend className="px-1 text-sm font-medium">
          {t("section.labor")} · {t("laborCount", { count: laborTotal })}
        </legend>
        <p className="mb-3 mt-1 text-xs text-muted-foreground">{t("labor.hint")}</p>
        <div className="flex flex-col gap-3">
          {values.labor.map((l, i) => (
            <div key={i} className="grid gap-2 rounded-lg border border-border p-3 sm:grid-cols-[2fr_6rem_2fr_auto] sm:border-0 sm:p-0">
              <Input
                aria-label={t("labor.role")}
                placeholder={t("labor.role")}
                value={l.role}
                onChange={(e) => setLabor(i, { role: e.target.value })}
              />
              <Input
                aria-label={t("quantity")}
                type="number"
                inputMode="numeric"
                min={1}
                value={l.quantity}
                onChange={(e) => setLabor(i, { quantity: Math.max(1, Math.round(Number(e.target.value) || 1)) })}
              />
              <div className="flex gap-2">
                {options.suppliers.length > 0 ? (
                  <select
                    aria-label={t("labor.company")}
                    className={selectClass}
                    value={l.supplierId}
                    onChange={(e) => setLabor(i, { supplierId: e.target.value })}
                  >
                    <option value="">{t("labor.ownOrOther")}</option>
                    {options.suppliers.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                ) : null}
                {!l.supplierId ? (
                  <Input
                    aria-label={t("labor.company")}
                    placeholder={t("labor.company")}
                    value={l.companyName}
                    onChange={(e) => setLabor(i, { companyName: e.target.value })}
                  />
                ) : null}
              </div>
              {editable ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-label={t("remove")}
                  onClick={() => update({ labor: values.labor.filter((_, j) => j !== i) })}
                >
                  <Trash2 className="size-4" />
                </Button>
              ) : null}
            </div>
          ))}
          {editable ? (
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => update({ labor: [...values.labor, { supplierId: "", companyName: "", role: "", quantity: 1 }] })}
              >
                <Plus className="size-4" />
                {t("labor.add")}
              </Button>
              <Button type="button" variant="ghost" size="sm" onClick={() => void copyPrevious()}>
                <Copy className="size-4" />
                {t("copy.button")}
              </Button>
            </div>
          ) : null}
        </div>
      </fieldset>

      <fieldset className="rounded-xl border border-border bg-card p-4" disabled={!editable}>
        <legend className="px-1 text-sm font-medium">{t("section.equipment")}</legend>
        <div className="mt-2 flex flex-col gap-3">
          {values.equipment.map((eq, i) => (
            <div key={i} className="grid gap-2 rounded-lg border border-border p-3 sm:grid-cols-[2fr_6rem_6rem_auto] sm:border-0 sm:p-0">
              <div className="flex gap-2">
                {options.assets.length > 0 ? (
                  <select
                    aria-label={t("equipment.asset")}
                    className={selectClass}
                    value={eq.assetId}
                    onChange={(e) => {
                      const asset = options.assets.find((a) => a.id === e.target.value);
                      setEquipment(i, { assetId: e.target.value, ...(asset ? { name: asset.name } : {}) });
                    }}
                  >
                    <option value="">{t("equipment.other")}</option>
                    {options.assets.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                  </select>
                ) : null}
                {!eq.assetId ? (
                  <Input
                    aria-label={t("equipment.name")}
                    placeholder={t("equipment.name")}
                    value={eq.name}
                    onChange={(e) => setEquipment(i, { name: e.target.value })}
                  />
                ) : null}
              </div>
              <Input
                aria-label={t("quantity")}
                type="number"
                inputMode="numeric"
                min={1}
                value={eq.quantity}
                onChange={(e) => setEquipment(i, { quantity: Math.max(1, Math.round(Number(e.target.value) || 1)) })}
              />
              <Input
                aria-label={t("equipment.hours")}
                placeholder={t("equipment.hours")}
                type="number"
                inputMode="decimal"
                min={0}
                max={24}
                step={0.5}
                value={eq.hours ?? ""}
                onChange={(e) =>
                  setEquipment(i, { hours: e.target.value === "" ? null : Math.min(24, Math.max(0, Number(e.target.value))) })
                }
              />
              {editable ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-label={t("remove")}
                  onClick={() => update({ equipment: values.equipment.filter((_, j) => j !== i) })}
                >
                  <Trash2 className="size-4" />
                </Button>
              ) : null}
            </div>
          ))}
          {editable ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="w-fit"
              onClick={() => update({ equipment: [...values.equipment, { assetId: "", name: "", quantity: 1, hours: null }] })}
            >
              <Plus className="size-4" />
              {t("equipment.add")}
            </Button>
          ) : null}
        </div>
      </fieldset>

      {activities.length > 0 || values.progress.length > 0 ? (
        <RdoProgress
          lines={values.progress}
          options={activities}
          labels={rdo.progress}
          editable={editable}
          badLine={badLine}
          onChange={(progress) => update({ progress })}
        />
      ) : null}

      <fieldset className="rounded-xl border border-border bg-card p-4" disabled={!editable}>
        <legend className="px-1 text-sm font-medium">{t("section.notes")}</legend>
        <div className="mt-2 grid gap-3 sm:grid-cols-2">
          {TEXTS.map((f) => (
            <div key={f}>
              <label htmlFor={`rdo-${f}`} className="mb-1 block text-xs text-muted-foreground">
                {t(`text.${f}`)}
              </label>
              <Textarea id={`rdo-${f}`} rows={3} value={values[f]} onChange={(e) => update({ [f]: e.target.value } as Partial<RdoFormValues>)} />
            </div>
          ))}
        </div>
      </fieldset>

      <PhotoGrid
        obraId={rdo.obraId}
        uploadUrl={`/api/obras/${rdo.obraId}/rdo/${rdo.id}/photos`}
        initial={photos}
        editable={editable}
        max={RDO_PHOTOS_MAX}
        remove={removeRdoPhoto}
        onBusy={setPhotosBusy}
      />

      {rdo.history.length > 0 ? (
        <section className="rounded-xl border border-border bg-card p-4">
          <h2 className="mb-2 text-sm font-medium">{t("history.title")}</h2>
          <ol className="flex flex-col gap-2 text-sm">
            {rdo.history.map((h) => (
              <li key={h.id} className="flex flex-col">
                <span>
                  {t("history.line", {
                    when: new Date(h.createdAt).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" }),
                    from: h.from ? t(`status.${h.from}`) : "—",
                    to: t(`status.${h.to}`),
                    name: h.userName ?? "—",
                  })}
                </span>
                {h.note ? <span className="text-xs text-muted-foreground">{t("history.reason", { note: h.note })}</span> : null}
              </li>
            ))}
          </ol>
        </section>
      ) : null}

      {moves.length > 0 || canDelete ? (
        <div className="sticky bottom-0 z-10 -mx-4 flex flex-wrap gap-2 border-t border-border bg-background/95 px-4 py-3 backdrop-blur sm:mx-0 sm:rounded-xl sm:border">
          {moves.map((m) => {
            const Icon = moveIcon[m];
            return (
              <Button
                key={m}
                type="button"
                variant={m === "submit" || m === "approve" ? "primary" : "outline"}
                disabled={busy || (m === "submit" && (!!stale || photosBusy))}
                onClick={() => void doMove(m)}
              >
                <Icon className="size-4" />
                {t(`move.${m}`)}
              </Button>
            );
          })}
          {canDelete ? (
            <Button type="button" variant="ghost" disabled={busy} onClick={() => void remove()}>
              <Trash2 className="size-4" />
              {t("delete")}
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
