"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { Star, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/field";
import { useRouter } from "@/i18n/navigation";
import { useConfirm } from "@/components/ui/confirm";
import {
  renamePipeline,
  setDefaultPipeline,
  deletePipeline,
} from "@/app/actions/pipelines";

export function PipelineSettings({
  id,
  name,
  isDefault,
}: {
  id: string;
  name: string;
  isDefault: boolean;
}) {
  const t = useTranslations("crm.pipelines");
  const router = useRouter();
  const confirm = useConfirm();
  const [value, setValue] = useState(name);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function run(fn: () => Promise<{ ok: boolean; error?: string }>, after?: () => void) {
    setError(null);
    start(async () => {
      const r = await fn();
      if (!r.ok && r.error) setError(t(`error.${r.error}`));
      if (r.ok) after?.();
      router.refresh();
    });
  }

  return (
    <div className="rounded-xl border border-border bg-card p-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
        <Input
          value={value}
          maxLength={120}
          aria-label={t("name")}
          onChange={(e) => setValue(e.target.value)}
          className="sm:min-w-48 sm:max-w-xs sm:flex-1"
        />
        <Button
          type="button"
          variant="outline"
          className="whitespace-nowrap"
          disabled={pending || !value.trim()}
          onClick={() => run(() => renamePipeline(id, { name: value }))}
        >
          {t("saveName")}
        </Button>
        <div className="flex flex-wrap gap-2 sm:ml-auto">
          {!isDefault ? (
            <Button
              type="button"
              variant="outline"
              className="whitespace-nowrap"
              disabled={pending}
              onClick={() => run(() => setDefaultPipeline(id))}
            >
              <Star className="size-4" />
              {t("makeDefault")}
            </Button>
          ) : (
            <span className="inline-flex items-center gap-1.5 rounded-lg bg-brand/10 px-3 py-2 text-sm font-medium text-brand">
              <Star className="size-4" />
              {t("isDefault")}
            </span>
          )}
          <Button
            type="button"
            variant="danger"
            className="whitespace-nowrap"
            disabled={pending}
            onClick={async () => {
              if (!(await confirm({ description: t("confirmDeletePipeline"), confirmLabel: t("deletePipeline"), variant: "danger" }))) return;
              run(() => deletePipeline(id), () => router.push("/app/crm/pipelines"));
            }}
          >
            <Trash2 className="size-4" />
            {t("deletePipeline")}
          </Button>
        </div>
      </div>
      {error ? <p role="alert" className="mt-2 text-sm text-red-500">{error}</p> : null}
    </div>
  );
}
