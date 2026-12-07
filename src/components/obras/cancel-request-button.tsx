"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { Ban } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm";
import { useNotify } from "@/components/ui/toast";
import { useRouter } from "@/i18n/navigation";
import { cancelPurchaseRequest } from "@/app/actions/purchase-requests";

/** Cancel a request (etapa 3 §1): the author or OWNER/ADMIN, while nothing was bought (the page decides; so does the action). */
export function CancelRequestButton({ id, version, obraId }: { id: string; version: number; obraId: string }) {
  const t = useTranslations("supplies.requests");
  const confirm = useConfirm();
  const notify = useNotify();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  async function onCancel() {
    if (!(await confirm({ description: t("cancelConfirm"), confirmLabel: t("cancel"), variant: "danger" }))) return;
    setError(null);
    start(async () => {
      const res = await cancelPurchaseRequest(id, version);
      if (res.ok) {
        notify("canceled");
        router.push(`/app/obras/${obraId}?tab=compras`);
        router.refresh();
      } else setError(t(`errors.${res.error}`));
    });
  }

  return (
    <div className="flex flex-col gap-1">
      <Button type="button" variant="outline" onClick={onCancel} disabled={pending} className="w-fit">
        <Ban className="size-4" />
        {t("cancel")}
      </Button>
      {error ? (
        <p role="alert" className="text-sm text-red-500">
          {error}
        </p>
      ) : null}
    </div>
  );
}
