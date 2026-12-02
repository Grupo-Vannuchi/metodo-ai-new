"use client";

import { useRef, useState } from "react";
import { Paperclip, ExternalLink, Trash2, FileText } from "lucide-react";
import { useTranslations } from "next-intl";
import { useRouter } from "@/i18n/navigation";
import { useConfirm } from "@/components/ui/confirm";
import { Spinner } from "@/components/ui/spinner";
import { deleteObraDocument } from "@/app/actions/obras";

type Doc = {
  id: string;
  name: string;
  size: number;
  createdAt: Date | string;
  uploadedByName: string | null;
  canDelete: boolean;
};

const fmtSize = (bytes: number) =>
  bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;

/** Documents of an obra: upload (anyone with the screen), open, and delete (who sent it, or ADMIN+). */
export function ObraDocuments({ obraId, documents }: { obraId: string; documents: Doc[] }) {
  const t = useTranslations("obras");
  const router = useRouter();
  const confirm = useConfirm();
  const fileRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function upload(file: File) {
    setError(null);
    setUploading(true);
    try {
      const fd = new FormData();
      fd.set("file", file);
      const r = await fetch(`/api/obras/${obraId}/files`, { method: "POST", body: fd });
      const data = (await r.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (r.ok && data.ok) router.refresh();
      else setError(t(`documents.error.${data.error ?? "unknown"}`));
    } catch {
      setError(t("documents.error.unknown"));
    } finally {
      setUploading(false);
    }
  }

  async function remove(doc: Doc) {
    const ok = await confirm({
      description: t("documents.confirmDelete", { name: doc.name }),
      confirmLabel: t("documents.delete"),
      variant: "danger",
    });
    if (!ok) return;
    const r = await deleteObraDocument(doc.id);
    if (r.ok) router.refresh();
    else setError(t(`documents.error.${r.error}`));
  }

  return (
    <section className="rounded-xl border border-border bg-card p-5">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold">{t("documents.title")}</h2>
          <p className="text-xs text-muted-foreground">{t("documents.hint")}</p>
        </div>
        <input
          ref={fileRef}
          type="file"
          accept=".pdf,.doc,.docx,.xls,.xlsx,.txt,image/png,image/jpeg,image/gif,image/webp"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) void upload(f);
          }}
        />
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          disabled={uploading}
          className="inline-flex h-11 items-center gap-2 rounded-lg border border-border px-4 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-50"
        >
          {uploading ? <Spinner className="size-4" /> : <Paperclip className="size-4" />}
          {t("documents.add")}
        </button>
      </div>

      {error ? (
        <p role="alert" className="mb-3 text-sm text-red-500">
          {error}
        </p>
      ) : null}

      {documents.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border px-3 py-6 text-center text-sm text-muted-foreground">
          {t("documents.empty")}
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {documents.map((doc) => (
            <li key={doc.id} className="flex items-center gap-3 rounded-lg border border-border bg-muted/20 px-3 py-2">
              <FileText className="size-4 shrink-0 text-muted-foreground" />
              <div className="min-w-0 flex-1">
                <a
                  href={`/api/obras/${obraId}/files/${doc.id}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="block truncate text-sm font-medium hover:underline"
                >
                  {doc.name}
                </a>
                <p className="text-xs text-muted-foreground">
                  {fmtSize(doc.size)} · {new Date(doc.createdAt).toLocaleDateString("pt-BR")}
                  {doc.uploadedByName ? ` · ${t("documents.by", { name: doc.uploadedByName })}` : ""}
                </p>
              </div>
              <a
                href={`/api/obras/${obraId}/files/${doc.id}`}
                target="_blank"
                rel="noopener noreferrer"
                title={t("documents.open")}
                aria-label={t("documents.open")}
                className="shrink-0 rounded-md p-2 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              >
                <ExternalLink className="size-4" />
              </a>
              {doc.canDelete ? (
                <button
                  type="button"
                  onClick={() => void remove(doc)}
                  title={t("documents.delete")}
                  aria-label={t("documents.delete")}
                  className="shrink-0 rounded-md p-2 text-muted-foreground transition-colors hover:bg-muted hover:text-red-600"
                >
                  <Trash2 className="size-4" />
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
