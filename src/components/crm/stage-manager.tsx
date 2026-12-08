"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { Plus, ChevronUp, ChevronDown, Trash2, Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/field";
import { useRouter } from "@/i18n/navigation";
import { useConfirm } from "@/components/ui/confirm";
import { useNotify } from "@/components/ui/toast";
import { cn } from "@/lib/utils";
import { isStaleDeployError } from "@/lib/stale-deploy";
import {
  createStage,
  updateStage,
  deleteStage,
  moveStage,
} from "@/app/actions/pipelines";

type Stage = {
  id: string;
  name: string;
  probability: number;
  oppCount: number;
};

/** The longest stage name the server takes (`stageSchema`). */
const STAGE_NAME_MAX = 60;

type ActionResult = { ok: boolean; error?: string };

const ERROR_KEYS = ["unauthorized", "invalid", "last_pipeline", "stage_in_use", "stale", "unknown"] as const;
type ErrorKey = (typeof ERROR_KEYS)[number];

function errorKey(r: ActionResult): ErrorKey {
  return (ERROR_KEYS as readonly string[]).includes(r.error ?? "") ? (r.error as ErrorKey) : "unknown";
}

/** The message key of a failed stage action: "invalid" says what a stage accepts. */
function stageErrorKey(r: ActionResult): `error.${ErrorKey | "invalidStage"}` {
  const key = errorKey(r);
  return key === "invalid" ? "error.invalidStage" : `error.${key}`;
}

/**
 * Run a stage action and keep its result. Until 08/12/2026 the result was dropped, so a save the server refused looked
 * like a click that did nothing. A call that throws goes to the console, so the cause is never hidden: a tab left open
 * across a deploy (the action id no longer exists) counts as "stale" and asks for a reload; anything else (the
 * network) counts as "unknown".
 */
async function runAction(fn: () => Promise<ActionResult>): Promise<ActionResult> {
  try {
    return await fn();
  } catch (error) {
    console.error("Stage action failed", error);
    return { ok: false, error: isStaleDeployError(error) ? "stale" : "unknown" };
  }
}

function StageRow({
  stage,
  isFirst,
  isLast,
}: {
  stage: Stage;
  isFirst: boolean;
  isLast: boolean;
}) {
  const t = useTranslations("crm.pipelines");
  const router = useRouter();
  const confirm = useConfirm();
  const notify = useNotify();
  const [name, setName] = useState(stage.name);
  const [prob, setProb] = useState(String(stage.probability));
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  // Compared as the server stores them (trimmed name, number), so a saved row never stays "unsaved".
  const dirty = name.trim() !== stage.name || Number(prob || 0) !== stage.probability;
  // Each row has its own "Salvar" (the one at the top saves only the funnel's name): an edit not saved here is lost on
  // leaving the page, so the row says so.
  const unsaved = dirty && !pending && !error;

  function act(fn: () => Promise<ActionResult>, onOk?: () => void) {
    setError(null);
    start(async () => {
      const r = await runAction(fn);
      if (!r.ok) {
        setError(t(stageErrorKey(r)));
        return;
      }
      onOk?.();
      router.refresh();
    });
  }

  return (
    <div
      className={cn(
        "rounded-lg border bg-card p-3",
        error ? "border-red-500/50" : unsaved ? "border-amber-500/60" : "border-border",
      )}
    >
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex flex-col">
          <button
            type="button"
            disabled={isFirst || pending}
            onClick={() => act(() => moveStage(stage.id, "up"))}
            className="text-muted-foreground hover:text-foreground disabled:opacity-30"
            aria-label={t("moveUp")}
          >
            <ChevronUp className="size-4" />
          </button>
          <button
            type="button"
            disabled={isLast || pending}
            onClick={() => act(() => moveStage(stage.id, "down"))}
            className="text-muted-foreground hover:text-foreground disabled:opacity-30"
            aria-label={t("moveDown")}
          >
            <ChevronDown className="size-4" />
          </button>
        </div>

        <Input
          value={name}
          maxLength={STAGE_NAME_MAX}
          aria-label={t("stageName")}
          onChange={(e) => {
            setName(e.target.value);
            setError(null);
          }}
          className="min-w-0 flex-1"
        />
        <div className="flex items-center gap-1">
          <Input
            type="number"
            min={0}
            max={100}
            step={1}
            value={prob}
            aria-label={t("probability")}
            onChange={(e) => {
              setProb(e.target.value);
              setError(null);
            }}
            className="w-20"
          />
          <span className="text-sm text-muted-foreground">%</span>
        </div>

        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={pending || !dirty || !name.trim()}
          onClick={() =>
            act(
              () => updateStage(stage.id, { name: name.trim(), probability: Number(prob || 0) }),
              () => notify("saved"),
            )
          }
        >
          <Check className="size-4" />
          {t("save")}
        </Button>

        <button
          type="button"
          disabled={pending || stage.oppCount > 0}
          title={stage.oppCount > 0 ? t("stageInUse", { n: stage.oppCount }) : undefined}
          onClick={async () => {
            if (!(await confirm({ description: t("confirmDeleteStage"), confirmLabel: t("deleteStage"), variant: "danger" }))) return;
            act(() => deleteStage(stage.id));
          }}
          className="rounded-lg px-2 py-1 text-muted-foreground transition-colors hover:bg-muted hover:text-red-600 disabled:opacity-30"
          aria-label={t("deleteStage")}
        >
          <Trash2 className="size-4" />
        </button>
      </div>
      {error ? (
        <p role="alert" className="mt-2 text-sm text-red-500">
          {error}
        </p>
      ) : unsaved ? (
        <p className="mt-2 text-xs text-amber-600 dark:text-amber-400">{t("unsavedChanges")}</p>
      ) : null}
    </div>
  );
}

export function StageManager({
  pipelineId,
  stages,
}: {
  pipelineId: string;
  stages: Stage[];
}) {
  const t = useTranslations("crm.pipelines");
  const router = useRouter();
  const [name, setName] = useState("");
  const [prob, setProb] = useState("0");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function add(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setError(null);
    start(async () => {
      const r = await runAction(() => createStage(pipelineId, { name: name.trim(), probability: Number(prob || 0) }));
      if (!r.ok) {
        setError(t(stageErrorKey(r)));
        return;
      }
      setName("");
      setProb("0");
      router.refresh();
    });
  }

  return (
    <div className="flex flex-col gap-4">
      <h2 className="text-sm font-semibold">{t("stagesTitle")}</h2>

      <div className="flex flex-col gap-2">
        {stages.map((s, i) => (
          <StageRow
            key={s.id}
            stage={s}
            isFirst={i === 0}
            isLast={i === stages.length - 1}
          />
        ))}
      </div>

      <form onSubmit={add} className="rounded-xl border border-dashed border-border p-4">
        <div className="flex flex-wrap items-end gap-3">
          <div className="flex-1">
            <Label htmlFor="sname">{t("stageName")}</Label>
            <Input id="sname" value={name} maxLength={STAGE_NAME_MAX} onChange={(e) => setName(e.target.value)} />
          </div>
          <div>
            <Label htmlFor="sprob">{t("probability")}</Label>
            <Input id="sprob" type="number" min={0} max={100} step={1} value={prob} onChange={(e) => setProb(e.target.value)} className="w-24" />
          </div>
          <Button type="submit" disabled={pending || !name.trim()}>
            <Plus className="size-4" />
            {t("addStage")}
          </Button>
        </div>
        {error ? (
          <p role="alert" className="mt-2 text-sm text-red-500">
            {error}
          </p>
        ) : null}
      </form>
    </div>
  );
}
