"use client";

import { useTransition } from "react";
import { useTranslations } from "next-intl";
import { Trash2 } from "lucide-react";
import { useConfirm } from "@/components/ui/confirm";
import { useNotify, useToast } from "@/components/ui/toast";
import { Spinner } from "@/components/ui/spinner";
import { useRouter } from "@/i18n/navigation";
import { deleteSinapiTable } from "@/app/actions/sinapi";

/** Deletes one ready table (OWNER/ADMIN; spec §2). `label` is the table as the list shows it ("SP · 10/2026 · Onerado").
 *  A refusal ("em uso") is an error toast, outside the table (plan 7c-2: the 7c-1 nit). */
export function DeleteTableButton({ id, label }: { id: string; label: string }) {
  const t = useTranslations("sinapi.delete");
  const confirm = useConfirm();
  const notify = useNotify();
  const toast = useToast();
  const router = useRouter();
  const [pending, start] = useTransition();

  async function onDelete() {
    if (!(await confirm({ description: t("confirm", { table: label }), confirmLabel: t("label"), variant: "danger" }))) {
      return;
    }
    start(async () => {
      const r = await deleteSinapiTable(id);
      if (r.ok) {
        notify("deleted");
        router.refresh();
      } else toast(t(`error.${r.error === "unauthorized" ? "forbidden" : r.error}`), { variant: "error" });
    });
  }

  return (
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
  );
}
