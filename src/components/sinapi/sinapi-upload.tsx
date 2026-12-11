"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Upload, Play } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { useRouter } from "@/i18n/navigation";
import { runSinapiSlice } from "@/app/actions/sinapi";
import type { SinapiPair, SinapiProgress } from "@/lib/sinapi/cursor";
import {
  SINAPI_MAX_BYTES,
  SINAPI_REGIMES,
  SINAPI_UFS,
  columnLetter,
  type SinapiErrorInfo,
  type SinapiRegimeName,
  type SinapiUf,
} from "@/lib/sinapi/layout";

/** How long the screen waits before asking again when another slice holds the server (spec §2, "aguarde"). */
const BUSY_RETRY_MS = 4_000;
const UPLOAD_ERRORS = new Set(["forbidden", "in_progress", "size", "invalid", "type", "unknown"]);

type Phase =
  | { kind: "idle" }
  | { kind: "sending" }
  | { kind: "running"; importId: string; progress: SinapiProgress | null; waiting: boolean }
  | { kind: "stalled"; importId: string }
  | { kind: "done"; skipped: SinapiPair[] };

/** `at` comes formatted by the page (the server), so the server's render and the browser's never differ. */
type Props = {
  lastUfs: SinapiUf[];
  lastRegimes: SinapiRegimeName[];
  active: { id: string; at: string; progress: SinapiProgress | null } | null;
  lastFailed: { at: string; error: SinapiErrorInfo } | null;
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * The upload panel of "Tabelas SINAPI" (OWNER/ADMIN; spec §2): the file, the states and the regimes; then the slices,
 * one call after the other, with the progress. Only one import per company (plan D3): while one runs, the panel shows
 * it with "Continuar" instead of the form (plan D15, it never continues by itself).
 */
export function SinapiUpload({ lastUfs, lastRegimes, active, lastFailed }: Props) {
  const t = useTranslations("sinapi");
  const router = useRouter();
  const alive = useRef(true);
  const [file, setFile] = useState<File | null>(null);
  const [ufs, setUfs] = useState<Set<SinapiUf>>(() => new Set(lastUfs));
  const [regimes, setRegimes] = useState<Set<SinapiRegimeName>>(() => new Set(lastRegimes));
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  function failText(e: SinapiErrorInfo): string {
    return t(`upload.fail.${e.code}`, {
      sheet: e.sheet ?? "",
      row: e.row ?? 0,
      rowTo: e.rowTo ?? 0,
      column: e.column ? columnLetter(e.column) : "",
      uf: e.uf ?? "",
    });
  }

  async function drive(importId: string, progress: SinapiProgress | null) {
    setError(null);
    setPhase({ kind: "running", importId, progress, waiting: false });
    while (alive.current) {
      const r = await runSinapiSlice(importId);
      if (!alive.current) return;
      if (r.status === "reading") {
        setPhase({ kind: "running", importId, progress: r.progress, waiting: false });
      } else if (r.status === "busy") {
        setPhase((p) => (p.kind === "running" ? { ...p, waiting: true } : p));
        await sleep(BUSY_RETRY_MS);
      } else if (r.status === "ready") {
        setPhase({ kind: "done", skipped: r.skipped });
        router.refresh();
        return;
      } else if (r.status === "failed") {
        setPhase({ kind: "idle" });
        setError(failText(r.error));
        router.refresh();
        return;
      } else if (r.status === "unknown") {
        setPhase({ kind: "stalled", importId });
        return;
      } else {
        setPhase({ kind: "idle" });
        setError(t(r.status === "not_found" ? "upload.error.not_found" : "upload.error.forbidden"));
        return;
      }
    }
  }

  async function send() {
    setError(null);
    if (!file) return setError(t("upload.pick.file"));
    if (ufs.size === 0) return setError(t("upload.pick.uf"));
    if (regimes.size === 0) return setError(t("upload.pick.regime"));
    if (file.size > SINAPI_MAX_BYTES) return setError(t("upload.error.size"));
    setPhase({ kind: "sending" });
    try {
      const fd = new FormData();
      fd.set("file", file);
      for (const uf of SINAPI_UFS) if (ufs.has(uf)) fd.append("uf", uf);
      for (const regime of SINAPI_REGIMES) if (regimes.has(regime)) fd.append("regime", regime);
      const res = await fetch("/api/sinapi/imports", { method: "POST", body: fd });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; importId?: string; error?: string };
      if (res.ok && data.ok && data.importId) return void (await drive(data.importId, null));
      setPhase({ kind: "idle" });
      if (data.error === "not_xlsx") setError(t("upload.fail.not_xlsx"));
      else setError(t(`upload.error.${data.error && UPLOAD_ERRORS.has(data.error) ? data.error : "unknown"}`));
    } catch {
      setPhase({ kind: "idle" });
      setError(t("upload.error.unknown"));
    }
  }

  const toggle = <T,>(set: Set<T>, v: T) => {
    const next = new Set(set);
    if (next.has(v)) next.delete(v);
    else next.add(v);
    return next;
  };

  const errorLine = error ? (
    <p role="alert" className="text-sm text-red-500">
      {error}
    </p>
  ) : null;

  if (phase.kind === "running" || phase.kind === "sending") {
    const p = phase.kind === "running" ? phase.progress : null;
    return (
      <section className="flex flex-col gap-2 rounded-xl border border-border bg-card p-5" aria-live="polite">
        <p className="flex items-center gap-2 text-sm font-medium">
          <Spinner className="size-4" />
          {phase.kind === "sending"
            ? t("upload.sending")
            : p
              ? t("upload.reading", { step: p.step, steps: p.steps, sheet: p.sheet ?? "", row: p.row })
              : t("upload.preparing")}
        </p>
        {phase.kind === "running" && phase.waiting ? (
          <p className="text-xs text-muted-foreground">{t("upload.waiting")}</p>
        ) : null}
        <p className="text-xs text-muted-foreground">{t("upload.keepOpen")}</p>
      </section>
    );
  }

  if (phase.kind === "stalled" || (phase.kind === "idle" && active)) {
    const id = phase.kind === "stalled" ? phase.importId : active!.id;
    return (
      <section className="flex flex-col gap-3 rounded-xl border border-border bg-card p-5">
        <p className="text-sm">
          {phase.kind === "stalled" ? t("upload.stalled") : t("upload.active", { date: active!.at })}
        </p>
        {errorLine}
        <Button
          type="button"
          size="sm"
          className="w-fit"
          onClick={() => void drive(id, phase.kind === "idle" && active ? active.progress : null)}
        >
          <Play className="size-4" />
          {t("upload.continue")}
        </Button>
      </section>
    );
  }

  return (
    <section className="flex flex-col gap-4 rounded-xl border border-border bg-card p-5">
      <div>
        <h2 className="text-sm font-semibold">{t("upload.title")}</h2>
        <p className="text-xs text-muted-foreground">{t("upload.hint")}</p>
      </div>

      {phase.kind === "done" ? (
        <p role="status" className="text-sm font-medium text-green-600">
          {t("upload.ready")}
          {phase.skipped.length > 0
            ? ` ${t("upload.skipped", {
                pairs: phase.skipped.map((s) => `${s.uf} ${t(`regime.${s.regime}`)}`).join(", "),
              })}`
            : ""}
        </p>
      ) : null}
      {lastFailed && !error && phase.kind === "idle" ? (
        <p className="text-sm text-red-500">
          {t("upload.lastFailed", { date: lastFailed.at })} {failText(lastFailed.error)}
        </p>
      ) : null}

      <label className="flex flex-col gap-1 text-sm">
        <span className="font-medium">{t("upload.file")}</span>
        <input
          type="file"
          accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          className="text-sm file:mr-3 file:h-9 file:rounded-lg file:border file:border-border file:bg-transparent file:px-3 file:text-sm"
        />
      </label>

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 flex items-center gap-3 text-sm font-medium">
          {t("upload.ufs")}
          <button type="button" className="text-xs text-muted-foreground underline" onClick={() => setUfs(new Set(SINAPI_UFS))}>
            {t("upload.all")}
          </button>
          <button type="button" className="text-xs text-muted-foreground underline" onClick={() => setUfs(new Set())}>
            {t("upload.none")}
          </button>
        </legend>
        <div className="grid grid-cols-5 gap-2 sm:grid-cols-9">
          {SINAPI_UFS.map((uf) => (
            <label key={uf} className="flex items-center gap-1.5 text-sm tabular-nums">
              <input type="checkbox" checked={ufs.has(uf)} onChange={() => setUfs((s) => toggle(s, uf))} />
              {uf}
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-medium">{t("upload.regimes")}</legend>
        {SINAPI_REGIMES.map((regime) => (
          <label key={regime} className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={regimes.has(regime)}
              onChange={() => setRegimes((s) => toggle(s, regime))}
            />
            {t(`regime.${regime}`)}
          </label>
        ))}
      </fieldset>

      {errorLine}
      <Button type="button" size="sm" className="w-fit" onClick={() => void send()}>
        <Upload className="size-4" />
        {t("upload.send")}
      </Button>
    </section>
  );
}
