"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { CheckCircle2, RotateCcw, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm";
import { useRouter } from "@/i18n/navigation";
import { deleteOccurrence, reopenOccurrence, resolveOccurrence } from "@/app/actions/occurrences";

/** Resolve / reopen (anyone with the screen) and delete (author or ADMIN+; the server checks again). */
export function OccurrenceActions({
  id,
  obraId,
  resolved,
  canDelete,
}: {
  id: string;
  obraId: string;
  resolved: boolean;
  canDelete: boolean;
}) {
  const t = useTranslations("obras.occurrences");
  const router = useRouter();
  const confirm = useConfirm();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function toggle() {
    setBusy(true);
    setMessage(null);
    const r = resolved ? await reopenOccurrence(id) : await resolveOccurrence(id);
    setBusy(false);
    if (r.ok || r.error === "conflict") router.refresh();
    if (!r.ok) setMessage(t(`error.${r.error}`));
  }

  async function remove() {
    const ok = await confirm({ description: t("deleteConfirm"), confirmLabel: t("delete"), variant: "danger" });
    if (!ok) return;
    setBusy(true);
    const r = await deleteOccurrence(id);
    setBusy(false);
    if (r.ok) router.push(`/app/obras/${obraId}?tab=ocorrencias`);
    else setMessage(t(`error.${r.error}`));
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant={resolved ? "outline" : "primary"} disabled={busy} onClick={() => void toggle()}>
          {resolved ? <RotateCcw className="size-4" /> : <CheckCircle2 className="size-4" />}
          {resolved ? t("reopen") : t("resolve")}
        </Button>
        {canDelete ? (
          <Button type="button" variant="ghost" disabled={busy} onClick={() => void remove()}>
            <Trash2 className="size-4" />
            {t("delete")}
          </Button>
        ) : null}
      </div>
      {message ? (
        <p role="alert" className="text-xs text-red-500">
          {message}
        </p>
      ) : null}
    </div>
  );
}
