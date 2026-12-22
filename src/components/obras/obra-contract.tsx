"use client";

import { useRef, useState } from "react";
import { X } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Input, Label, Textarea } from "@/components/ui/field";
import { MoneyInput } from "@/components/ui/money-input";
import { useConfirm } from "@/components/ui/confirm";
import { Link, useRouter } from "@/i18n/navigation";
import { formatBRL } from "@/lib/money";
import { formatDay } from "@/lib/obras/dates";
import { cn } from "@/lib/utils";
import { CONTRACT_NOTES_MAX, SPLIT_EVERY_MAX, splitInstallments, sumCents } from "@/lib/obras/contract-rules";
import { FINANCE_INSTALLMENTS_MAX } from "@/lib/validations/finance";
import {
  createContractAction,
  deleteContractAction,
  postContractEntriesAction,
  updateContractAction,
  type ContractActionResult,
} from "@/app/actions/obra-contract";
import type { ContractProposalOption, ObraContractView } from "@/lib/queries/obra-contracts";

const brl = (cents: number) => formatBRL(cents / 100);
const selectCls =
  "h-[42px] w-full rounded-lg border border-border bg-card px-3 text-sm focus-visible:border-brand focus-visible:outline-none";

export type ObraContractProps = {
  obraId: string;
  view: ObraContractView | null;
  /** OWNER/ADMIN, and the obra not ARCHIVED (spec §5.2, decision c). */
  canEdit: boolean;
  archived: boolean;
  /** The company's Finance is active (hasFeatureByModules, server-resolved; spec §5.5). */
  finance: boolean;
  /** The finance screen: the link to each receivable. */
  canOpenEntries: boolean;
  /** The new contract's form: the obra's value and dates. */
  prefill: { originalCents: number; startDate: string; endDate: string };
  /** The accepted proposals offered (only with the CRM, server-resolved; E8). */
  proposals: ContractProposalOption[];
  obraHasClient: boolean;
};

/** The Contrato tab (spec §5.7): the summary and the installments, or the form (create/edit) for OWNER/ADMIN. */
export function ObraContract(props: ObraContractProps) {
  const t = useTranslations("obras.contract");
  const [editing, setEditing] = useState(false);
  if (editing) return <ContractForm {...props} onClose={() => setEditing(false)} />;
  if (!props.view) {
    return (
      <div className="flex flex-col items-start gap-3 rounded-xl border border-dashed border-border p-6">
        <p className="text-muted-foreground">{t("empty")}</p>
        {props.archived ? <p className="text-sm text-muted-foreground">{t("archived")}</p> : null}
        {props.canEdit ? (
          <Button type="button" onClick={() => setEditing(true)}>
            {t("create")}
          </Button>
        ) : null}
      </div>
    );
  }
  return <ContractSummary {...props} view={props.view} onEdit={() => setEditing(true)} />;
}

function ContractSummary({
  obraId,
  view,
  canEdit,
  archived,
  finance,
  canOpenEntries,
  onEdit,
}: ObraContractProps & { view: ObraContractView; onEdit: () => void }) {
  const t = useTranslations("obras.contract");
  const router = useRouter();
  const confirm = useConfirm();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const withoutEntry = view.installments.filter((i) => i.state === "none").length;

  async function act(write: () => Promise<ContractActionResult>) {
    setError(null);
    setBusy(true);
    const r = await write();
    setBusy(false);
    if (!r.ok) {
      setError(t(`error.${r.error}`));
      return;
    }
    router.refresh();
  }
  async function onDelete() {
    if (!(await confirm({ description: t("deleteConfirm"), confirmLabel: t("delete"), variant: "danger" }))) return;
    await act(() => deleteContractAction(obraId, view.version));
  }

  const cards: [string, number][] = [
    [t("original"), view.originalCents],
    [t("current"), view.currentCents],
    [t("received"), view.receivedCents],
    [t("pending"), view.pendingCents],
  ];
  const dates: [string, string][] = [
    [t("signedAt"), view.signedAt],
    [t("startDate"), view.startDate],
    [t("endDate"), view.endDate],
  ];
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">{t("kindDates")}</p>
        {canEdit ? (
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" size="sm" disabled={busy} onClick={onEdit}>
              {t("edit")}
            </Button>
            <Button type="button" variant="outline" size="sm" disabled={busy} onClick={onDelete}>
              {t("delete")}
            </Button>
          </div>
        ) : null}
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {cards.map(([label, cents]) => (
          <div key={label} className="rounded-xl border border-border bg-card p-4">
            <p className="text-xs text-muted-foreground">{label}</p>
            <p className="mt-0.5 text-lg font-semibold tabular-nums">{brl(cents)}</p>
          </div>
        ))}
      </div>
      <dl className="grid gap-2 text-sm sm:grid-cols-3">
        {dates.map(([label, day]) => (
          <div key={label}>
            <dt className="text-muted-foreground">{label}</dt>
            <dd>{day ? formatDay(day) : "—"}</dd>
          </div>
        ))}
      </dl>
      {view.proposal ? (
        <p className="text-sm">
          <span className="text-muted-foreground">{t("proposal")}: </span>
          {view.proposal.label}
        </p>
      ) : null}
      {view.notes ? <p className="whitespace-pre-wrap text-sm">{view.notes}</p> : null}
      {archived ? <p className="text-sm text-muted-foreground">{t("archived")}</p> : null}
      {withoutEntry > 0 && !finance ? (
        <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm">{t("noFinance")}</p>
      ) : null}
      {withoutEntry > 0 && finance && canEdit ? (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-border p-3 text-sm">
          <span>{t("postHint", { count: withoutEntry })}</span>
          <Button type="button" size="sm" disabled={busy} onClick={() => act(() => postContractEntriesAction(obraId, view.version))}>
            {t("post")}
          </Button>
        </div>
      ) : null}
      {error ? (
        <p role="alert" className="text-sm text-red-500">
          {error}
        </p>
      ) : null}
      <div className="overflow-x-auto rounded-xl border border-border bg-card">
        <table className="w-full text-left text-sm">
          <caption className="sr-only">{t("installments")}</caption>
          <thead className="border-b border-border text-muted-foreground">
            <tr>
              <th className="px-4 py-3 font-medium">{t("colNumber")}</th>
              <th className="px-4 py-3 font-medium">{t("colDue")}</th>
              <th className="px-4 py-3 text-right font-medium">{t("colAmount")}</th>
              <th className="px-4 py-3 font-medium">{t("colState")}</th>
            </tr>
          </thead>
          <tbody>
            {view.installments.map((i) => (
              <tr key={i.id} className="border-b border-border last:border-0">
                <td className="px-4 py-3 tabular-nums">{i.number}</td>
                <td className="whitespace-nowrap px-4 py-3">{formatDay(i.dueDate)}</td>
                <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums">{brl(i.amountCents)}</td>
                <td className="px-4 py-3">
                  {i.state === "settled"
                    ? t("stateSettled", { day: formatDay(i.settledDay) })
                    : i.state === "pending"
                      ? t("statePending")
                      : t("stateNone")}
                  {i.entryId && canOpenEntries ? (
                    <>
                      {" · "}
                      <Link href={`/app/finance/entries/${i.entryId}`} className="text-brand hover:underline">
                        {t("openEntry")}
                      </Link>
                    </>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

type Row = { key: string; id?: string; number: number | null; dueDate: string; cents: number; locked: boolean };

function ContractForm({
  obraId,
  view,
  prefill,
  proposals,
  obraHasClient,
  onClose,
}: ObraContractProps & { onClose: () => void }) {
  const t = useTranslations("obras.contract");
  const router = useRouter();
  const nextKey = useRef(0);
  const [proposalId, setProposalId] = useState("");
  const [original, setOriginal] = useState(view ? view.originalCents : prefill.originalCents);
  const [signedAt, setSignedAt] = useState(view ? view.signedAt : "");
  const [startDate, setStartDate] = useState(view ? view.startDate : prefill.startDate);
  const [endDate, setEndDate] = useState(view ? view.endDate : prefill.endDate);
  const [notes, setNotes] = useState(view ? view.notes : "");
  const [rows, setRows] = useState<Row[]>(() =>
    (view?.installments ?? []).map((i) => ({
      key: i.id,
      id: i.id,
      number: i.number,
      dueDate: i.dueDate,
      cents: i.amountCents,
      locked: i.state === "settled",
    })),
  );
  // A split or a proposal replaces amounts the (uncontrolled) money inputs hold: a new revision remounts them.
  const [rev, setRev] = useState(0);
  const [splitN, setSplitN] = useState(1);
  const [splitFirst, setSplitFirst] = useState(view ? view.startDate : prefill.startDate);
  const [splitEvery, setSplitEvery] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const target = original + (view ? view.currentCents - view.originalCents : 0);
  const sum = sumCents(rows.map((r) => r.cents));

  function pickProposal(id: string) {
    setProposalId(id);
    const p = proposals.find((x) => x.id === id);
    if (!p) return;
    setOriginal(p.totalCents);
    if (p.signedAt) setSignedAt(p.signedAt);
    setRev((n) => n + 1);
  }
  function setRow(key: string, patch: Partial<Row>) {
    setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  }
  function addRow() {
    nextKey.current += 1;
    setRows((rs) => [...rs, { key: `n${nextKey.current}`, number: null, dueDate: "", cents: 0, locked: false }]);
  }
  /** Plan 8a, change 13: what is left to receive, over the installments not received; the received ones stay. */
  function split() {
    const locked = rows.filter((r) => r.locked);
    const parts = splitInstallments(target - sumCents(locked.map((r) => r.cents)), splitN, splitFirst, splitEvery);
    if (!parts) {
      setError(t("error.split_invalid"));
      return;
    }
    setError(null);
    setRows([
      ...locked,
      ...parts.map((p, i) => ({ key: `s${rev}-${i}`, number: null, dueDate: p.dueDate, cents: p.amountCents, locked: false })),
    ]);
    setRev((n) => n + 1);
  }
  async function save() {
    setError(null);
    setBusy(true);
    const installments = rows.map((r) => ({ ...(r.id ? { id: r.id } : {}), dueDate: r.dueDate, amountCents: r.cents }));
    const base = { kind: "DATES" as const, signedAt, startDate, endDate, originalCents: original, notes, installments };
    const r = view
      ? await updateContractAction(obraId, { ...base, version: view.version })
      : await createContractAction(obraId, { ...base, proposalId: proposalId || null });
    setBusy(false);
    if (!r.ok) {
      setError(t(`error.${r.error}`));
      return;
    }
    onClose();
    router.refresh();
  }

  return (
    <div className="flex max-w-4xl flex-col gap-5">
      {!view && proposals.length > 0 ? (
        <div>
          <Label htmlFor="contract-proposal">{t("proposal")}</Label>
          <select id="contract-proposal" value={proposalId} onChange={(e) => pickProposal(e.target.value)} className={selectCls}>
            <option value="">{t("proposalNone")}</option>
            {proposals.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
          {proposalId ? (
            <p className="mt-1 text-xs text-muted-foreground">{obraHasClient ? t("proposalClientKept") : t("proposalClientFill")}</p>
          ) : null}
        </div>
      ) : null}
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <Label htmlFor="contract-original">{t("original")}</Label>
          <MoneyInput
            key={`original-${rev}`}
            id="contract-original"
            defaultValue={original / 100}
            onValueChange={(v) => setOriginal(Math.round(v * 100))}
          />
        </div>
        <div>
          <Label htmlFor="contract-signed">{t("signedAt")}</Label>
          <Input id="contract-signed" type="date" value={signedAt} onChange={(e) => setSignedAt(e.target.value)} />
        </div>
        <div>
          <Label htmlFor="contract-start">{t("startDate")}</Label>
          <Input id="contract-start" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
        </div>
        <div>
          <Label htmlFor="contract-end">{t("endDate")}</Label>
          <Input id="contract-end" type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
        </div>
      </div>
      <div>
        <Label htmlFor="contract-notes">{t("notes")}</Label>
        <Textarea id="contract-notes" rows={3} maxLength={CONTRACT_NOTES_MAX} value={notes} onChange={(e) => setNotes(e.target.value)} />
      </div>

      <fieldset className="flex flex-col gap-3 rounded-xl border border-border p-4">
        <legend className="px-1 text-sm font-medium">{t("installments")}</legend>
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <Label htmlFor="split-n">{t("splitCount")}</Label>
            <Input
              id="split-n"
              type="number"
              min={1}
              max={FINANCE_INSTALLMENTS_MAX}
              value={splitN}
              onChange={(e) => setSplitN(Number(e.target.value))}
              className="w-24"
            />
          </div>
          <div>
            <Label htmlFor="split-first">{t("splitFirst")}</Label>
            <Input id="split-first" type="date" value={splitFirst} onChange={(e) => setSplitFirst(e.target.value)} />
          </div>
          <div>
            <Label htmlFor="split-every">{t("splitEvery")}</Label>
            <Input
              id="split-every"
              type="number"
              min={1}
              max={SPLIT_EVERY_MAX}
              value={splitEvery}
              onChange={(e) => setSplitEvery(Number(e.target.value))}
              className="w-24"
            />
          </div>
          <Button type="button" variant="outline" onClick={split}>
            {t("splitApply")}
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">{t("splitHint")}</p>
        <ul className="flex flex-col gap-2">
          {rows.map((r) => (
            <li key={r.key} className="grid items-center gap-2 sm:grid-cols-[3rem_1fr_1fr_auto]">
              <span className="text-sm tabular-nums text-muted-foreground">{r.number ?? "—"}</span>
              {r.locked ? (
                <>
                  <span className="text-sm">{formatDay(r.dueDate)}</span>
                  <span className="text-sm tabular-nums">{brl(r.cents)}</span>
                  <span className="text-xs text-muted-foreground">{t("lockedRow")}</span>
                </>
              ) : (
                <>
                  <div>
                    <Label htmlFor={`due-${r.key}`} className="sr-only">
                      {t("colDue")}
                    </Label>
                    <Input id={`due-${r.key}`} type="date" value={r.dueDate} onChange={(e) => setRow(r.key, { dueDate: e.target.value })} />
                  </div>
                  <div>
                    <Label htmlFor={`amount-${r.key}`} className="sr-only">
                      {t("colAmount")}
                    </Label>
                    <MoneyInput
                      key={`${r.key}-${rev}`}
                      id={`amount-${r.key}`}
                      defaultValue={r.cents / 100}
                      onValueChange={(v) => setRow(r.key, { cents: Math.round(v * 100) })}
                    />
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    aria-label={t("removeInstallment")}
                    onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))}
                  >
                    <X className="size-4" />
                  </Button>
                </>
              )}
            </li>
          ))}
        </ul>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Button type="button" variant="outline" size="sm" disabled={rows.length >= FINANCE_INSTALLMENTS_MAX} onClick={addRow}>
            {t("addInstallment")}
          </Button>
          <p className={cn("text-sm", sum === target ? "text-green-600" : "text-amber-600")}>
            {sum === target
              ? t("sumOk")
              : sum < target
                ? t("sumMissing", { sum: brl(sum), diff: brl(target - sum), total: brl(target) })
                : t("sumOver", { sum: brl(sum), diff: brl(sum - target), total: brl(target) })}
          </p>
        </div>
      </fieldset>
      {error ? (
        <p role="alert" className="text-sm text-red-500">
          {error}
        </p>
      ) : null}
      <div className="flex gap-2">
        <Button type="button" disabled={busy} onClick={save}>
          {busy ? t("saving") : t("save")}
        </Button>
        <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
          {t("cancel")}
        </Button>
      </div>
    </div>
  );
}
