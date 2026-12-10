"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm";
import {
  MAX_SPREADSHEET_BYTES,
  SPREADSHEET_ACCEPT,
  csvRows,
  decodeCsv,
  spreadsheetKind,
} from "@/lib/email-broadcast/spreadsheet";
import {
  parseScheduleRows,
  projectScheduleRows,
  xlsxScheduleRows,
  type ImportIssue,
  type ScheduleCell,
  type ScheduleImport as Parsed,
} from "@/lib/obras/schedule-import";
import { ACTIVITY_NAME_MAX, SCHEDULE_MAX_DEPTH, SCHEDULE_MAX_ITEMS } from "@/lib/obras/schedule";
import { importSchedule } from "@/app/actions/obra-activities";
import { formatDay } from "@/lib/obras/dates";
import { formatBRL } from "@/lib/money";

const PREVIEW_ROWS = 200;
const ISSUES_SHOWN = 30;
const MAX_OF: Partial<Record<string, number>> = {
  tooMany: SCHEDULE_MAX_ITEMS,
  tooDeep: SCHEDULE_MAX_DEPTH,
  nameLong: ACTIVITY_NAME_MAX,
};

/**
 * A .csv (UTF-8 or Excel's Windows-1252) or the first sheet of an .xlsx (exceljs loaded only now: it is heavy), kept to
 * the five columns the import reads: that is what the preview shows and what goes to the server.
 */
async function readRows(file: File, kind: "xlsx" | "csv"): Promise<ScheduleCell[][]> {
  if (kind === "csv") return projectScheduleRows(csvRows(decodeCsv(await file.arrayBuffer())));
  const excel = await import("exceljs");
  return projectScheduleRows(await xlsxScheduleRows(excel.default ?? excel, await file.arrayBuffer()));
}

/** What was understood, with the cell's text under it when they differ; "—" on a group line (ignored). */
function Reading({ value, raw, group }: { value: string | null; raw: string; group: boolean }) {
  if (group) return <span className="text-muted-foreground">—</span>;
  return (
    <>
      <span className="tabular-nums">{value ?? "—"}</span>
      {raw && raw !== value ? <span className="block text-xs text-muted-foreground">{raw}</span> : null}
    </>
  );
}

/**
 * The spreadsheet import (spec §1): read in the browser, preview with each problem on its line, and only the five
 * columns go to the server, which reads them again. Replacing a schedule asks first.
 */
export function ScheduleImport({
  obraId,
  existing,
  onDone,
  onCancel,
}: {
  obraId: string;
  existing: number;
  onDone: () => void;
  onCancel: () => void;
}) {
  const t = useTranslations("obras.scheduleImport");
  const ts = useTranslations("obras.schedule");
  const confirm = useConfirm();
  const [state, setState] = useState<{ rows: ScheduleCell[][]; parsed: Parsed } | null>(null);
  const [serverIssues, setServerIssues] = useState<ImportIssue<string>[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const issueText = (i: ImportIssue<string>) =>
    t("line", { line: i.line, message: t(`issue.${i.code}`, { max: MAX_OF[i.code] ?? 0, n: i.count ?? 0 }) });

  async function choose(file: File | undefined) {
    setState(null);
    setServerIssues(null);
    setMessage(null);
    if (!file) return;
    const kind = spreadsheetKind(file.name);
    if (kind === "xls") return setMessage(t("xls"));
    if (!kind) return setMessage(t("unreadable"));
    if (file.size > MAX_SPREADSHEET_BYTES) return setMessage(t("tooBig"));
    setBusy(true);
    try {
      const rows = await readRows(file, kind);
      setState({ rows, parsed: parseScheduleRows(rows) });
    } catch {
      setMessage(t("unreadable"));
    } finally {
      setBusy(false);
    }
  }

  async function submit() {
    if (!state) return;
    const replace = existing > 0;
    if (
      replace &&
      !(await confirm({ description: t("confirmReplace", { n: existing }), confirmLabel: t("confirmReplaceAction"), variant: "danger" }))
    ) {
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      const r = await importSchedule(obraId, state.rows, replace);
      if (r.ok) onDone();
      else if (r.issues) setServerIssues(r.issues);
      else setMessage(ts(`errors.${r.error}`, { max: SCHEDULE_MAX_ITEMS }));
    } catch {
      // The action threw (network down, request refused): never leave the button stuck in silence.
      setMessage(ts("errors.unknown"));
    } finally {
      setBusy(false);
    }
  }

  const items = state?.parsed.items ?? [];
  const issues: ImportIssue<string>[] = serverIssues ?? state?.parsed.errors ?? [];
  const warnings = state?.parsed.warnings ?? [];

  return (
    <div className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4">
      <h3 className="text-sm font-semibold">{t("title")}</h3>
      <p className="text-xs text-muted-foreground">{t("hint")}</p>
      <input
        type="file"
        accept={SPREADSHEET_ACCEPT}
        disabled={busy}
        onChange={(e) => void choose(e.target.files?.[0])}
        className="text-sm file:mr-3 file:rounded-lg file:border file:border-border file:bg-transparent file:px-3 file:py-2 max-md:file:min-h-11"
        aria-label={t("title")}
      />
      {busy && !state ? <p className="text-sm text-muted-foreground">{t("reading")}</p> : null}
      {message ? (
        <p role="alert" className="text-sm text-red-500">
          {message}
        </p>
      ) : null}
      {state ? (
        <>
          {issues.length > 0 ? (
            <div role="alert" className="rounded-lg border border-red-500/40 p-3 text-sm">
              <p className="font-medium">{t("errorsTitle")}</p>
              <ul className="mt-1 list-disc pl-5">
                {issues.slice(0, ISSUES_SHOWN).map((i, k) => (
                  <li key={k}>{issueText(i)}</li>
                ))}
              </ul>
              {issues.length > ISSUES_SHOWN ? <p className="mt-1">{t("more", { n: issues.length - ISSUES_SHOWN })}</p> : null}
            </div>
          ) : (
            <p className="text-sm">{t("ready", { n: items.length })}</p>
          )}
          {warnings.length > 0 ? (
            <div className="rounded-lg border border-amber-500/40 p-3 text-sm">
              <p className="font-medium">{t("warningsTitle")}</p>
              <ul className="mt-1 list-disc pl-5">
                {warnings.slice(0, ISSUES_SHOWN).map((w, k) => (
                  <li key={k}>{issueText(w)}</li>
                ))}
              </ul>
              {warnings.length > ISSUES_SHOWN ? <p className="mt-1">{t("more", { n: warnings.length - ISSUES_SHOWN })}</p> : null}
            </div>
          ) : null}
          {items.length > 0 ? (
            <div className="max-h-96 overflow-auto rounded-lg border border-border">
              <table className="w-full min-w-[40rem] text-left text-sm">
                <thead className="bg-muted/50 text-xs text-muted-foreground">
                  <tr>
                    <th className="px-2 py-1">{t("colCode")}</th>
                    <th className="px-2 py-1">{t("colName")}</th>
                    <th className="px-2 py-1">{t("colStart")}</th>
                    <th className="px-2 py-1">{t("colEnd")}</th>
                    <th className="px-2 py-1">{t("colValue")}</th>
                  </tr>
                </thead>
                <tbody>
                  {items.slice(0, PREVIEW_ROWS).map((it) => (
                    <tr key={it.line} className="border-t border-border align-top">
                      <td className="px-2 py-1 tabular-nums">
                        {it.code}
                        {it.code !== it.key ? (
                          <span className="block text-xs text-muted-foreground">{t("was", { code: it.original })}</span>
                        ) : null}
                      </td>
                      <td className={it.group ? "px-2 py-1 font-semibold" : "px-2 py-1"} style={{ paddingLeft: `${it.depth * 0.5}rem` }}>
                        {it.name}
                      </td>
                      <td className="px-2 py-1">
                        <Reading value={it.start ? formatDay(it.start) : null} raw={it.raw.start} group={it.group} />
                      </td>
                      <td className="px-2 py-1">
                        <Reading value={it.end ? formatDay(it.end) : null} raw={it.raw.end} group={it.group} />
                      </td>
                      <td className="px-2 py-1">
                        <Reading value={it.budget != null ? formatBRL(it.budget) : null} raw={it.raw.value} group={it.group} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
          {items.length > PREVIEW_ROWS ? (
            <p className="text-xs text-muted-foreground">{t("moreRows", { shown: PREVIEW_ROWS, n: items.length })}</p>
          ) : null}
        </>
      ) : null}
      <div className="flex gap-2">
        {state ? (
          <Button type="button" size="sm" disabled={busy || issues.length > 0 || items.length === 0} onClick={() => void submit()}>
            {t("submit", { n: items.length })}
          </Button>
        ) : null}
        <Button type="button" size="sm" variant="ghost" onClick={onCancel} disabled={busy}>
          {t("cancel")}
        </Button>
      </div>
    </div>
  );
}
