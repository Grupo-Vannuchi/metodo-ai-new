"use client";

import { useMemo, useState, useTransition } from "react";
import { useLocale, useTranslations } from "next-intl";
import {
  Pencil,
  Check,
  Send,
  SendHorizontal,
  Undo2,
  PackageCheck,
  Ban,
  Trash2,
  X,
  Landmark,
  ClipboardCheck,
} from "lucide-react";
import { useRouter, Link } from "@/i18n/navigation";
import { useConfirm } from "@/components/ui/confirm";
import { usePrompt } from "@/components/ui/prompt";
import { useNotify } from "@/components/ui/toast";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/field";
import { cn } from "@/lib/utils";
import {
  submitPurchaseOrder,
  approvePurchaseOrder,
  returnPurchaseOrder,
  orderPurchaseOrder,
  cancelPurchaseOrder,
  receivePurchaseOrder,
  deletePurchaseOrder,
  postPurchaseToFinance,
  closePartialPurchase,
  type PurchaseResult,
} from "@/app/actions/purchases";
import { statusBadgeCls } from "@/components/supplies/purchase-status";
import {
  PURCHASE_CANCELABLE_STATUSES,
  PURCHASE_POSTABLE_STATUSES,
  PURCHASE_RECEIVABLE_STATUSES,
} from "@/lib/supplies/purchase-status";
import type { PurchaseOrderDetail } from "@/lib/queries/purchases";

export function PurchaseDetail({
  order,
  obra = null,
  activity = null,
  hasFinance = true,
  approval = null,
}: {
  order: PurchaseOrderDetail;
  /** The purchase's obra, only for a member with the Obras screen (resolved by the page). */
  obra?: { id: string; label: string } | null;
  /** The purchase's activity label, only with the Obras screen (resolved by the page). */
  activity?: string | null;
  hasFinance?: boolean;
  /** Set only when the person viewing can approve this step (resolved by the page with approvalDecision()). */
  approval?: { to: "APPROVED" | "PENDING_DIRECTOR" } | null;
}) {
  const t = useTranslations("supplies.purchases");
  const locale = useLocale();
  const router = useRouter();
  const notify = useNotify();
  const confirm = useConfirm();
  const prompt = usePrompt();
  const [pending, start] = useTransition();
  const [receiving, setReceiving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const brl = useMemo(() => new Intl.NumberFormat(locale, { style: "currency", currency: "BRL" }), [locale]);
  const nf = useMemo(() => new Intl.NumberFormat(locale, { maximumFractionDigits: 3 }), [locale]);
  const df = useMemo(() => new Intl.DateTimeFormat(locale, { day: "2-digit", month: "2-digit", year: "numeric" }), [locale]);

  const st = order.status;
  const canEdit = st === "DRAFT";
  // A purchase of 0 is not sent (the action answers `nothing`): nothing to approve.
  const canSubmit = st === "DRAFT" && order.items.length > 0 && order.total > 0;
  const canApprove = approval != null;
  const canOrder = st === "APPROVED";
  const canReceive = PURCHASE_RECEIVABLE_STATUSES.includes(st);
  const canCancel = PURCHASE_CANCELABLE_STATUSES.includes(st);
  const canClose = st === "PARTIAL";
  const canDelete = st === "DRAFT" || st === "CANCELED";
  const posted = !!order.financeEntryId;
  const canPost = hasFinance && !posted && order.total > 0 && PURCHASE_POSTABLE_STATUSES.includes(st);

  // conflict/state: the purchase changed since this page opened (another person, another tab) → reload.
  const errorText = (e: string) =>
    e === "conflict" || e === "state" ? t("conflictError") : e === "forbidden" ? t("forbiddenError") : t("actionError");

  /** Every action sends the version this page showed (etapa 3 §3); a warning stays on the page (etapa 4 §5). */
  function run(call: () => Promise<PurchaseResult>, done: "statusChanged" | "posted" = "statusChanged") {
    setError(null);
    setNotice(null);
    start(async () => {
      const res = await call();
      if (res.ok) {
        notify(done);
        if (res.warning) setNotice(t(`warn.${res.warning}`));
        router.refresh();
      } else setError(errorText(res.error));
    });
  }

  function post() {
    run(() => postPurchaseToFinance(order.id, order.version), "posted");
  }

  const pendingLines = order.items.filter((i) => i.quantity - i.receivedQty > 0.0001);
  const [recv, setRecv] = useState<Record<string, string>>(() =>
    Object.fromEntries(order.items.map((i) => [i.id, String(Math.max(i.quantity - i.receivedQty, 0))])),
  );

  async function onSubmitForApproval() {
    if (!(await confirm({ description: t("submitConfirm"), confirmLabel: t("submit") }))) return;
    run(() => submitPurchaseOrder(order.id, order.version));
  }

  async function onApprove() {
    const label = approval?.to === "PENDING_DIRECTOR" ? t("approveToDirector") : t("approve");
    if (!(await confirm({ description: t("approveConfirm", { total: brl.format(order.total) }), confirmLabel: label }))) {
      return;
    }
    run(() => approvePurchaseOrder(order.id, order.version));
  }

  async function onReturn() {
    const note = await prompt({ title: t("return"), label: t("returnReason"), confirmLabel: t("return") });
    if (!note) return;
    run(() => returnPurchaseOrder(order.id, order.version, note));
  }

  async function onCancel() {
    const description = posted ? t("cancelConfirmPosted") : t("cancelConfirm");
    if (!(await confirm({ description, confirmLabel: t("cancelOrder"), variant: "danger" }))) return;
    run(() => cancelPurchaseOrder(order.id, order.version));
  }

  /** Etapa 4 §5: what it does first, then the reason (3 to 1000, checked again by the action). */
  async function onClose() {
    if (!(await confirm({ title: t("closePartial"), description: t("closeHint"), confirmLabel: t("closePartial") }))) {
      return;
    }
    const note = await prompt({ title: t("closePartial"), label: t("closeReason"), confirmLabel: t("closePartial") });
    if (!note) return;
    if (note.length < 3 || note.length > 1000) {
      setError(t("closeReasonLength"));
      return;
    }
    run(() => closePartialPurchase(order.id, order.version, note));
  }

  async function onDelete() {
    if (!(await confirm({ description: t("deleteConfirm"), confirmLabel: t("delete"), variant: "danger" }))) return;
    setError(null);
    start(async () => {
      const res = await deletePurchaseOrder(order.id);
      if (res.ok) {
        notify("deleted");
        router.push("/app/supplies/purchases");
        router.refresh();
      } else setError(t("actionError"));
    });
  }

  function submitReceive() {
    setError(null);
    const lines = order.items
      .map((i) => ({ lineId: i.id, qty: recv[i.id] ?? "0" }))
      .filter((l) => Number(l.qty) > 0);
    if (!lines.length) {
      setError(t("errNothingToReceive"));
      return;
    }
    start(async () => {
      const res = await receivePurchaseOrder(order.id, { lines }, order.version);
      if (res.ok) {
        notify("received");
        setReceiving(false);
        router.refresh();
      } else {
        setError(errorText(res.error));
      }
    });
  }

  return (
    <div className="flex flex-col gap-5">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-bold tracking-tight">{order.code ? `OC ${order.code}` : t("noCode")}</h1>
            <span className={cn("rounded-full px-2.5 py-0.5 text-xs font-medium", statusBadgeCls[st])}>
              {t(`status.${st}`)}
            </span>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            {order.supplierName ?? t("noSupplier")}
            {order.warehouseName ? ` · ${order.warehouseName}` : ""}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {canEdit ? (
            <Link href={`/app/supplies/purchases/${order.id}/edit`} className={buttonVariants({ size: "sm", variant: "outline" })}>
              <Pencil className="size-4" />
              {t("edit")}
            </Link>
          ) : null}
          {canSubmit ? (
            <Button size="sm" variant="outline" disabled={pending} onClick={onSubmitForApproval} data-move="submit">
              <SendHorizontal className="size-4" />
              {t("submit")}
            </Button>
          ) : null}
          {canApprove ? (
            <Button size="sm" disabled={pending} onClick={onApprove} data-move="approve">
              <Check className="size-4" />
              {approval?.to === "PENDING_DIRECTOR" ? t("approveToDirector") : t("approve")}
            </Button>
          ) : null}
          {canApprove ? (
            <Button size="sm" variant="outline" disabled={pending} onClick={onReturn} data-move="return">
              <Undo2 className="size-4" />
              {t("return")}
            </Button>
          ) : null}
          {canOrder ? (
            <Button
              size="sm"
              variant="outline"
              disabled={pending}
              onClick={() => run(() => orderPurchaseOrder(order.id, order.version))}
              data-move="order"
            >
              <Send className="size-4" />
              {t("order")}
            </Button>
          ) : null}
          {canReceive ? (
            <Button size="sm" disabled={pending} onClick={() => setReceiving((v) => !v)}>
              <PackageCheck className="size-4" />
              {t("receive")}
            </Button>
          ) : null}
          {canPost ? (
            <Button size="sm" variant="outline" disabled={pending} onClick={post}>
              <Landmark className="size-4" />
              {t("postFinance")}
            </Button>
          ) : null}
          {posted && hasFinance ? (
            <Link
              href="/app/finance/entries"
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500/15 px-3 py-1.5 text-sm font-medium text-emerald-600 dark:text-emerald-400"
            >
              <Landmark className="size-4" />
              {t("posted")}
            </Link>
          ) : null}
          {canClose ? (
            <Button size="sm" variant="outline" disabled={pending} onClick={onClose} data-move="close">
              <ClipboardCheck className="size-4" />
              {t("closePartial")}
            </Button>
          ) : null}
          {canCancel ? (
            <Button size="sm" variant="ghost" disabled={pending} onClick={onCancel} data-move="cancel">
              <Ban className="size-4" />
              {t("cancelOrder")}
            </Button>
          ) : null}
          {canDelete ? (
            <Button size="sm" variant="ghost" disabled={pending} onClick={onDelete}>
              <Trash2 className="size-4" />
              {t("delete")}
            </Button>
          ) : null}
        </div>
      </div>

      {error ? <p className="text-sm text-red-600">{error}</p> : null}
      {notice ? (
        <p role="status" data-notice className="rounded-lg bg-amber-500/10 px-3 py-2 text-sm text-amber-700 dark:text-amber-400">
          {notice}
        </p>
      ) : null}

      {/* Receiving panel */}
      {receiving && canReceive ? (
        <div className="flex flex-col gap-3 rounded-xl border border-brand/40 bg-brand/5 p-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold">{t("receiveTitle")}</h2>
            <button
              type="button"
              onClick={() => setReceiving(false)}
              className="rounded-lg p-1 text-muted-foreground hover:text-foreground"
              aria-label={t("cancel")}
            >
              <X className="size-4" />
            </button>
          </div>
          {pendingLines.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("allReceived")}</p>
          ) : (
            <>
              <ul className="flex flex-col gap-2">
                {pendingLines.map((i) => (
                  <li key={i.id} className="flex items-center gap-3">
                    <span className="min-w-0 flex-1 truncate text-sm">{i.description}</span>
                    <span className="shrink-0 text-xs text-muted-foreground">
                      {t("remaining")}: {nf.format(i.quantity - i.receivedQty)}
                    </span>
                    <Input
                      type="number"
                      step="0.001"
                      min="0"
                      inputMode="decimal"
                      className="w-28 shrink-0"
                      value={recv[i.id] ?? ""}
                      onChange={(e) => setRecv((p) => ({ ...p, [i.id]: e.target.value }))}
                    />
                  </li>
                ))}
              </ul>
              <div>
                <Button size="sm" disabled={pending} onClick={submitReceive}>
                  {pending ? t("saving") : t("confirmReceive")}
                </Button>
              </div>
            </>
          )}
        </div>
      ) : null}

      {/* Items */}
      <div className="overflow-x-auto rounded-xl border border-border">
        <table className="w-full min-w-[560px] text-sm">
          <thead className="bg-muted/50 text-xs text-muted-foreground">
            <tr>
              <th className="px-3 py-2 text-left font-medium">{t("description")}</th>
              <th className="px-3 py-2 text-right font-medium">{t("qty")}</th>
              <th className="px-3 py-2 text-right font-medium">{t("received")}</th>
              <th className="px-3 py-2 text-right font-medium">{t("unitPrice")}</th>
              <th className="px-3 py-2 text-right font-medium">{t("total")}</th>
            </tr>
          </thead>
          <tbody>
            {order.items.map((i) => {
              const full = i.receivedQty >= i.quantity - 0.0001;
              return (
                <tr key={i.id} className="border-t border-border">
                  <td className="px-3 py-2">{i.description}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{nf.format(i.quantity)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    <span className={cn(full ? "text-emerald-600 dark:text-emerald-400" : "text-muted-foreground")}>
                      {nf.format(i.receivedQty)}
                    </span>
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">{brl.format(i.unitPrice)}</td>
                  <td className="px-3 py-2 text-right font-medium tabular-nums">{brl.format(i.total)}</td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr className="border-t border-border bg-muted/30">
              <td className="px-3 py-2 font-medium" colSpan={4}>
                {t("total")}
              </td>
              <td className="px-3 py-2 text-right text-base font-semibold text-brand tabular-nums">{brl.format(order.total)}</td>
            </tr>
          </tfoot>
        </table>
      </div>

      {/* Meta */}
      <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
        {obra ? (
          <div className="flex justify-between gap-3 border-b border-border/60 py-1">
            <dt className="text-muted-foreground">{t("obra")}</dt>
            <dd className="min-w-0 truncate">
              <Link href={`/app/obras/${obra.id}`} className="text-brand hover:underline max-md:inline-block max-md:py-3">
                {obra.label}
              </Link>
            </dd>
          </div>
        ) : null}
        {activity ? (
          <div className="flex justify-between gap-3 border-b border-border/60 py-1" data-activity>
            <dt className="text-muted-foreground">{t("activity")}</dt>
            <dd className="min-w-0 truncate">{activity}</dd>
          </div>
        ) : null}
        {order.requests.length > 0 ? (
          <div className="flex justify-between gap-3 border-b border-border/60 py-1" data-section="requests">
            <dt className="text-muted-foreground">{t("fromRequests")}</dt>
            <dd className="flex min-w-0 flex-wrap justify-end gap-x-2">
              {order.requests.map((r) => (
                <Link
                  key={r.id}
                  href={`/app/supplies/requests/${r.id}`}
                  className="text-brand hover:underline max-md:inline-block max-md:py-3"
                >
                  {`SC ${r.code}`}
                </Link>
              ))}
            </dd>
          </div>
        ) : null}
        {order.expectedAt ? (
          <div className="flex justify-between border-b border-border/60 py-1">
            <dt className="text-muted-foreground">{t("expectedAt")}</dt>
            <dd>{df.format(order.expectedAt)}</dd>
          </div>
        ) : null}
        {order.receivedAt ? (
          <div className="flex justify-between border-b border-border/60 py-1">
            <dt className="text-muted-foreground">{t("receivedAt")}</dt>
            <dd>{df.format(order.receivedAt)}</dd>
          </div>
        ) : null}
        {order.notes ? (
          <div className="sm:col-span-2">
            <dt className="text-muted-foreground">{t("notes")}</dt>
            <dd className="mt-1 whitespace-pre-wrap">{order.notes}</dd>
          </div>
        ) : null}
      </dl>

      {order.history.length > 0 ? (
        <section className="rounded-xl border border-border bg-card p-4" data-section="history">
          <h2 className="mb-2 text-sm font-medium">{t("history.title")}</h2>
          <ol className="flex flex-col gap-2 text-sm">
            {order.history.map((h) => (
              <li key={h.id} className="flex flex-col">
                <span>
                  {t("history.line", {
                    when: new Date(h.createdAt).toLocaleString(locale, { timeZone: "America/Sao_Paulo" }),
                    from: h.from ? t(`status.${h.from}`) : "—",
                    to: t(`status.${h.to}`),
                    name: h.userName ?? "—",
                  })}
                  {h.as ? ` (${t(h.as === "manager" ? "history.asManager" : "history.asDirector")})` : ""}
                </span>
                {h.note ? (
                  <span className="text-xs text-muted-foreground">{t("history.reason", { note: h.note })}</span>
                ) : null}
              </li>
            ))}
          </ol>
        </section>
      ) : null}
    </div>
  );
}
