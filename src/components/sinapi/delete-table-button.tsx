"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { Trash2 } from "lucide-react";
import { useConfirm } from "@/components/ui/confirm";
import { useNotify } from "@/components/ui/toast";
import { Spinner } from "@/components/ui/spinner";
import { useRouter } from "@/i18n/navigation";
import { deleteSinapiTable } from "@/app/actions/sinapi";

/** Deletes one ready table (OWNER/ADMIN; spec §2). `label` is the table as the list shows it ("SP · 10/2026 · Onerado"). */
export function DeleteTableButton({ id, label }: { id: string; label: string }) {
  const t = useTranslations("sinapi.delete");
  const confirm = useConfirm();
  const notify = useNotify();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  async function onDelete() {
    if (!(await confirm({ description: t("confirm", { table: label }), confirmLabel: t("label"), variant: "danger" }))) {
      return;
    }
    setError(null);
    start(async () => {
      const r = await deleteSinapiTable(id);
      if (r.ok) {
        notify("deleted");
        router.refresh();
      } else setError(t(`error.${r.error === "unauthorized" ? "forbidden" : r.error}`));
    });
  }

  return (
    <span className="inline-flex flex-col items-end gap-1">
      <button
        type="button"
        onClick={() => void onDelete()}
        disabled={pending}
        title={t("label")}
        aria-label={`${t("label")}: ${label}`}
        className="rounded-md p-2 text-muted-foreground transition-colors hover:bg-muted hover:text-red-600 disabled:opacity-50"
      >
        {pending ? <Spinner className="size-4" /> : <Trash2 className="size-4" />}
      </button>
      {error ? (
        <span role="alert" className="text-xs text-red-500">
          {error}
        </span>
      ) : null}
    </span>
  );
}
