"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Camera, ImagePlus, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm";
import { compressPhoto, PhotoError } from "@/lib/obras/compress-photo";
import type { RdoPhoto } from "@/lib/obras/photo-rules";

type Sent = { ok: true; photo: RdoPhoto } | { ok: false; error: string; retry: boolean };
type Failed = { key: number; name: string; error: string; blob: Blob | null; takenAt: number | null };

const RETRY_WAIT_MS = [2000, 5000];
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const jpgName = (name: string) => `${(name || "foto").replace(/\.[^.]+$/, "").slice(0, 100) || "foto"}.jpg`;
const shortWhen = (iso: string) =>
  new Date(iso).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" });

async function sendOnce(url: string, blob: Blob, name: string, takenAt: number | null): Promise<Sent> {
  const fd = new FormData();
  fd.append("file", new File([blob], name, { type: blob.type }));
  if (takenAt != null) fd.append("takenAt", String(takenAt));
  try {
    const res = await fetch(url, { method: "POST", body: fd });
    const data = (await res.json().catch(() => null)) as { ok?: boolean; photo?: RdoPhoto; error?: string } | null;
    if (res.ok && data?.ok && data.photo) return { ok: true, photo: data.photo };
    return {
      ok: false,
      error: data?.error ?? (res.status === 401 ? "unauthorized" : "unknown"),
      retry: res.status >= 500,
    };
  } catch {
    return { ok: false, error: "network", retry: true };
  }
}

/** One photo, with two more tries when the network or the server failed (never after a refusal). */
async function send(url: string, blob: Blob, name: string, takenAt: number | null): Promise<Sent> {
  let r = await sendOnce(url, blob, name, takenAt);
  for (const ms of RETRY_WAIT_MS) {
    if (r.ok || !r.retry) return r;
    await wait(ms);
    r = await sendOnce(url, blob, name, takenAt);
  }
  return r;
}

/**
 * The photos of an RDO or an occurrence (spec §5 and §6): reduced on the device and sent one at a time, apart from
 * any form save. Two ways in, the same queue: "Take photo" opens the camera (`capture`, one at a time; some Android
 * versions show only the system photo picker for a plain `multiple` input) and "From gallery" picks several. A photo
 * that failed on the network keeps its reduced copy in memory for "Try again", and leaving the page while photos are
 * going up or waiting for that asks first. The server decides what can change (an RDO only while DRAFT). `onBusy`
 * lets the RDO editor hold the submission while photos are still going up.
 */
export function PhotoGrid({
  obraId,
  uploadUrl,
  initial,
  editable,
  max,
  remove,
  onBusy,
}: {
  obraId: string;
  uploadUrl: string;
  initial: RdoPhoto[];
  editable: boolean;
  max: number;
  remove: (photoId: string) => Promise<{ ok: true } | { ok: false; error: string }>;
  onBusy?: (busy: boolean) => void;
}) {
  const t = useTranslations("obras.photos");
  const confirm = useConfirm();
  const camera = useRef<HTMLInputElement>(null);
  const gallery = useRef<HTMLInputElement>(null);
  const seq = useRef(0);
  const active = useRef(initial.length);
  const [photos, setPhotos] = useState(initial);
  const [failed, setFailed] = useState<Failed[]>([]);
  const [progress, setProgress] = useState<{ current: number; total: number } | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const fileUrl = (id: string) => `/api/obras/${obraId}/files/${id}`;

  useEffect(() => onBusy?.(progress !== null), [progress, onBusy]);

  // Photos going up or waiting for "Try again" would be lost on leaving: ask first.
  const unsent = progress !== null || failed.some((f) => f.blob);
  useEffect(() => {
    if (!unsent) return;
    const leave = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", leave);
    return () => window.removeEventListener("beforeunload", leave);
  }, [unsent]);

  function fail(name: string, error: string, blob: Blob | null = null, takenAt: number | null = null) {
    setFailed((f) => [...f, { key: ++seq.current, name, error, blob, takenAt }]);
  }

  async function upload(blob: Blob, name: string, takenAt: number | null) {
    const r = await send(uploadUrl, blob, name, takenAt);
    if (r.ok) {
      active.current += 1;
      setPhotos((p) => [...p, r.photo]);
    } else {
      fail(name, r.error, r.retry ? blob : null, takenAt);
    }
  }

  async function onPick(el: HTMLInputElement) {
    const files = Array.from(el.files ?? []);
    el.value = ""; // the same file can be picked again
    if (files.length === 0 || progress) return;
    setMessage(null);
    for (const [i, file] of files.entries()) {
      setProgress({ current: i + 1, total: files.length });
      if (active.current >= max) {
        fail(file.name, "count");
        continue;
      }
      let blob: Blob;
      try {
        blob = await compressPhoto(file);
      } catch (error) {
        fail(file.name, error instanceof PhotoError ? error.code : "decode");
        continue;
      }
      await upload(blob, jpgName(file.name), Number.isFinite(file.lastModified) ? file.lastModified : null);
    }
    setProgress(null);
  }

  async function retry(f: Failed) {
    if (!f.blob || progress) return;
    setFailed((x) => x.filter((y) => y.key !== f.key));
    setProgress({ current: 1, total: 1 });
    await upload(f.blob, f.name, f.takenAt);
    setProgress(null);
  }

  async function removePhoto(id: string) {
    const ok = await confirm({ description: t("removeConfirm"), confirmLabel: t("remove"), variant: "danger" });
    if (!ok) return;
    const r = await remove(id);
    if (r.ok) {
      active.current -= 1;
      setPhotos((p) => p.filter((x) => x.id !== id));
    } else {
      setMessage(t(`error.${r.error}`, { max }));
    }
  }

  const full = photos.length >= max;

  return (
    <section className="rounded-xl border border-border bg-card p-4">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-medium">
          {t("title")} · {photos.length}/{max}
        </h2>
        {editable ? (
          <div className="flex flex-wrap gap-2">
            <input
              ref={camera}
              type="file"
              accept="image/*"
              capture="environment"
              hidden
              onChange={(e) => void onPick(e.currentTarget)}
            />
            <input
              ref={gallery}
              type="file"
              accept="image/*"
              multiple
              hidden
              onChange={(e) => void onPick(e.currentTarget)}
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={progress !== null || full}
              onClick={() => camera.current?.click()}
            >
              <Camera className="size-4" />
              {t("camera")}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={progress !== null || full}
              onClick={() => gallery.current?.click()}
            >
              <ImagePlus className="size-4" />
              {t("gallery")}
            </Button>
          </div>
        ) : null}
      </div>
      {editable ? <p className="mb-3 text-xs text-muted-foreground">{t("hint", { max })}</p> : null}
      {progress ? (
        <p role="status" className="mb-2 text-xs text-muted-foreground">
          {t("sending", progress)}
        </p>
      ) : null}
      {message ? (
        <p role="alert" className="mb-2 text-xs text-destructive">
          {message}
        </p>
      ) : null}
      {failed.length > 0 ? (
        <ul className="mb-3 flex flex-col gap-1">
          {failed.map((f) => (
            <li key={f.key} className="flex flex-wrap items-center gap-2 text-xs text-amber-600">
              <span>{t("failed", { name: f.name, reason: t(`error.${f.error}`, { max }) })}</span>
              {f.blob ? (
                <button type="button" className="underline" disabled={progress !== null} onClick={() => void retry(f)}>
                  {t("retry")}
                </button>
              ) : null}
              <button
                type="button"
                aria-label={t("dismiss")}
                onClick={() => setFailed((x) => x.filter((y) => y.key !== f.key))}
              >
                <X className="size-3.5" />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {photos.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("empty")}</p>
      ) : (
        <ul className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {photos.map((p) => (
            <li key={p.id} className="relative overflow-hidden rounded-lg border border-border">
              <a href={fileUrl(p.id)} target="_blank" rel="noopener noreferrer">
                {/* eslint-disable-next-line @next/next/no-img-element -- private file behind the authenticated route */}
                <img src={fileUrl(p.id)} alt={p.name} loading="lazy" className="aspect-square w-full object-cover" />
              </a>
              {p.takenAt ? (
                <span className="absolute inset-x-0 bottom-0 bg-black/50 px-1.5 py-0.5 text-[10px] text-white">
                  {t("takenAt", { when: shortWhen(p.takenAt) })}
                </span>
              ) : null}
              {editable ? (
                <button
                  type="button"
                  aria-label={t("remove")}
                  onClick={() => void removePhoto(p.id)}
                  className="absolute right-1 top-1 rounded-full bg-black/60 p-1.5 text-white"
                >
                  <Trash2 className="size-3.5" />
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
