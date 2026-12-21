"use client";

import { useMemo, useState, useTransition } from "react";
import { useLocale, useTranslations } from "next-intl";
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, Trash2 } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/field";
import { useConfirm } from "@/components/ui/confirm";
import { Link, useRouter } from "@/i18n/navigation";
import {
  addGroupAction,
  deleteNodeAction,
  moveNodeAction,
  updateNodeAction,
  type NodeActionResult,
} from "@/app/actions/budget-nodes";
import { BUDGET_GROUP_MAX_DEPTH, BUDGET_QUANTITY_MAX, initiallyCollapsed } from "@/lib/budget/rules";
import { outline } from "@/lib/budget/outline";
import type { BudgetTree as Tree, TreeNode } from "@/lib/queries/budget-tree";
import type { BudgetInputs } from "@/lib/queries/budget-inputs";
import { BudgetSearchPanel } from "@/components/orcamentos/budget-search-panel";
import { BudgetInputsPanel } from "@/components/orcamentos/budget-inputs-panel";
import { BudgetFreeItemForm } from "@/components/orcamentos/budget-free-item-form";

const brl = (s: string | null) =>
  s === null ? "—" : Number(s).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

type Panel =
  | { kind: "group"; parentId: string | null; parentName: string }
  | { kind: "service" | "free"; parentId: string; parentName: string }
  | null;

const iconButton = "rounded p-1 text-muted-foreground hover:bg-muted disabled:opacity-50";

/**
 * The budget build (spec §3; plan 7c-2, D9): the tree with each group's totals, the add panels, the quantity edited in
 * place, up/down, delete and the summary; the input list with ?insumos=1 (plan 7c-3a). Read only unless the version
 * shown is the draft (plan 7c-3b-1, D8).
 * Every write sends the version it loaded; on a conflict the screen refreshes to the newest tree and says so.
 */
export function BudgetTree({
  budgetId,
  tree,
  editable,
  inputs,
  query,
  monthLabel,
}: {
  budgetId: string;
  tree: Tree;
  editable: boolean;
  inputs: BudgetInputs | null;
  /** The page's ?versao=N, kept in the input list's links (plan 7c-3b-1, D8). */
  query: string;
  /** The month of the version's table, for the "não encontrado em <mês>" seal (plan 7c-3b-2, D5). */
  monthLabel: string;
}) {
  const t = useTranslations("orcamentos.build");
  const locale = useLocale();
  const router = useRouter();
  const confirm = useConfirm();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  // A big version opens with its stages folded (plan D9), on the server render too: only the visible rows become HTML.
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set(initiallyCollapsed(tree.nodes)));
  const [panel, setPanel] = useState<Panel>(null);
  const [groupName, setGroupName] = useState("");
  const [editing, setEditing] = useState<{ id: string; value: string } | null>(null);
  // The version the screen writes with: each answer's, until a refresh brings a newer tree (React's "adjust state
  // while rendering": no effect, no extra render pass after paint).
  const [loaded, setLoaded] = useState(tree.version);
  const [version, setVersion] = useState(tree.version);
  if (tree.version !== loaded) {
    setLoaded(tree.version);
    setVersion(tree.version);
  }
  const qty = (s: string | null) =>
    s === null ? "" : Number(s).toLocaleString(locale, { maximumFractionDigits: 3 });
  // The outline numbers, the same as the generated proposal's (plan 7d, E4).
  const numbers = useMemo(() => outline(tree.nodes), [tree.nodes]);

  /** One answer from any write of this screen (the panels call it too). */
  function finish(r: NodeActionResult, after?: () => void) {
    if (r.ok) {
      // A write that worked clears the warning of the one before (the auditor's B2).
      setError(null);
      setVersion(r.version);
      after?.();
    } else setError(t(`error.${r.error}`));
    // A conflict brings the newest tree: an open quantity form would keep the old value (the 7c-2 prova, item 3).
    if (!r.ok && r.error === "conflict") setEditing(null);
    if (r.ok || r.error === "conflict") router.refresh();
  }
  function act(write: () => Promise<NodeActionResult>, after?: () => void) {
    setError(null);
    start(async () => finish(await write(), after));
  }

  const visible: TreeNode[] = [];
  let hiddenUnder: number | null = null;
  for (const n of tree.nodes) {
    if (hiddenUnder !== null && n.depth > hiddenUnder) continue;
    hiddenUnder = null;
    visible.push(n);
    if (n.kind === "GROUP" && collapsed.has(n.id)) hiddenUnder = n.depth;
  }
  const toggle = (id: string) =>
    setCollapsed((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const open = (p: Exclude<Panel, null>) => {
    setError(null);
    setPanel(p);
  };

  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">{t("title")}</h2>
        <div className="flex flex-wrap items-center gap-2">
          <Link
            href={inputs ? `/app/orcamentos/${budgetId}${query ? `?${query}` : ""}` : `/app/orcamentos/${budgetId}?${query ? `${query}&` : ""}insumos=1`}
            scroll={false}
            className={buttonVariants({ variant: "outline", size: "sm" })}
          >
            {inputs ? t("inputs.close") : t("inputs.open")}
          </Link>
          {editable ? (
            <Button type="button" variant="outline" size="sm" onClick={() => open({ kind: "group", parentId: null, parentName: "" })}>
              {t("addStage")}
            </Button>
          ) : null}
          {/* Reading ?versao=N: the page's notice already says read only, and with a draft open this note would be false. */}
          {!editable && !query ? <p className="text-sm text-muted-foreground">{t("readOnly")}</p> : null}
        </div>
      </div>

      {error ? (
        <p role="alert" className="text-sm text-red-500">
          {error}
        </p>
      ) : null}

      {inputs ? (
        <BudgetInputsPanel
          budgetId={budgetId}
          versionId={tree.versionId}
          version={version}
          editable={editable}
          inputs={inputs}
          onResult={(r) => finish(r)}
        />
      ) : null}

      {panel?.kind === "group" ? (
        <form
          className="flex flex-wrap items-end gap-2 rounded-xl border border-border bg-card p-4"
          onSubmit={(e) => {
            e.preventDefault();
            act(
              () => addGroupAction(budgetId, tree.versionId, version, { parentId: panel.parentId ?? undefined, name: groupName }),
              () => {
                setGroupName("");
                setPanel(null);
              },
            );
          }}
        >
          <label className="flex min-w-64 flex-1 flex-col gap-1 text-sm">
            {panel.parentName ? `${t("groupName")} (${panel.parentName})` : t("groupName")}
            <Input value={groupName} onChange={(e) => setGroupName(e.target.value)} placeholder={t("groupNamePlaceholder")} maxLength={160} required />
          </label>
          <Button type="submit" disabled={pending}>
            {t("save")}
          </Button>
          <Button type="button" variant="ghost" onClick={() => setPanel(null)}>
            {t("cancel")}
          </Button>
        </form>
      ) : null}
      {panel?.kind === "service" ? (
        <BudgetSearchPanel
          budgetId={budgetId}
          versionId={tree.versionId}
          version={version}
          parentId={panel.parentId}
          parentName={panel.parentName}
          onResult={(r) => finish(r, () => setPanel(null))}
          onClose={() => setPanel(null)}
        />
      ) : null}
      {panel?.kind === "free" ? (
        <BudgetFreeItemForm
          budgetId={budgetId}
          versionId={tree.versionId}
          version={version}
          parentId={panel.parentId}
          parentName={panel.parentName}
          onResult={(r) => finish(r, () => setPanel(null))}
          onClose={() => setPanel(null)}
        />
      ) : null}

      {tree.nodes.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border p-8 text-center text-muted-foreground">{t("empty")}</p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border bg-card">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-border text-muted-foreground">
              <tr>
                <th className="px-3 py-2 font-medium">{t("col.item")}</th>
                <th className="px-3 py-2 font-medium">{t("col.unit")}</th>
                <th className="px-3 py-2 text-right font-medium">{t("col.quantity")}</th>
                <th className="px-3 py-2 text-right font-medium">{t("col.unitCost")}</th>
                <th className="px-3 py-2 text-right font-medium">{t("col.unitPrice")}</th>
                <th className="px-3 py-2 text-right font-medium">{t("col.totalCost")}</th>
                <th className="px-3 py-2 text-right font-medium">{t("col.totalPrice")}</th>
                {editable ? <th className="px-3 py-2" /> : null}
              </tr>
            </thead>
            <tbody>
              {visible.map((n) => (
                <tr
                  key={n.id}
                  className={`border-b border-border last:border-0 ${n.kind === "GROUP" ? "bg-muted/40 font-medium" : ""}`}
                >
                  <td className="px-3 py-2" style={{ paddingLeft: `${(n.depth - 1) * 16 + 12}px` }}>
                    {n.kind === "GROUP" ? (
                      <button
                        type="button"
                        className="inline-flex items-center gap-1 text-left"
                        onClick={() => toggle(n.id)}
                        aria-expanded={!collapsed.has(n.id)}
                        title={collapsed.has(n.id) ? t("expand") : t("collapse")}
                      >
                        {collapsed.has(n.id) ? <ChevronRight className="size-4" /> : <ChevronDown className="size-4" />}
                        <span className="tabular-nums text-muted-foreground">{numbers.get(n.id)} </span>
                        {n.name}
                      </button>
                    ) : (
                      <span className="line-clamp-2" title={n.code ? `${n.code} · ${n.name}` : n.name}>
                        <span className="tabular-nums text-muted-foreground">{numbers.get(n.id)} </span>
                        {n.code ? <span className="tabular-nums text-muted-foreground">{n.code} · </span> : null}
                        {n.name}
                      </span>
                    )}
                    {n.kind === "GROUP" && n.noCostBelow > 0 ? (
                      <>
                        {" "}
                        <span className="ml-2 text-xs font-normal text-amber-600">{t("noCostBelow", { n: n.noCostBelow })}</span>
                      </>
                    ) : null}
                    {n.kind === "GROUP" && n.notFoundBelow > 0 ? (
                      <>
                        {" "}
                        <span className="ml-2 text-xs font-normal text-amber-600">{t("notFoundBelow", { n: n.notFoundBelow })}</span>
                      </>
                    ) : null}
                    {n.noCost ? (
                      <>
                        {" "}
                        <span className="ml-2 text-xs text-amber-600">{t("noCost")}</span>
                      </>
                    ) : null}
                    {n.notFound ? (
                      <>
                        {" "}
                        <span className="ml-2 text-xs text-amber-600">{t("notFound", { month: monthLabel })}</span>
                      </>
                    ) : null}
                  </td>
                  <td className="px-3 py-2">{n.unit ?? ""}</td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {editing?.id === n.id ? (
                      <form
                        className="flex items-center justify-end gap-1"
                        onSubmit={(e) => {
                          e.preventDefault();
                          act(
                            () => updateNodeAction(budgetId, tree.versionId, version, n.id, { quantity: Number(editing.value) }),
                            () => setEditing(null),
                          );
                        }}
                      >
                        <Input
                          aria-label={`${t("col.quantity")}: ${n.name}`}
                          className="h-8 w-32 px-2 py-1 text-right"
                          type="number"
                          step="0.001"
                          min={0.001}
                          max={BUDGET_QUANTITY_MAX}
                          value={editing.value}
                          onChange={(e) => setEditing({ id: n.id, value: e.target.value })}
                          required
                          autoFocus
                        />
                        <Button type="submit" size="sm" disabled={pending}>
                          {t("save")}
                        </Button>
                        <Button type="button" variant="ghost" size="sm" onClick={() => setEditing(null)}>
                          {t("cancel")}
                        </Button>
                      </form>
                    ) : n.kind !== "GROUP" && editable ? (
                      <button
                        type="button"
                        className="tabular-nums hover:underline"
                        title={t("edit")}
                        aria-label={`${t("edit")}: ${n.name}`}
                        onClick={() => setEditing({ id: n.id, value: n.quantity ?? "" })}
                      >
                        {qty(n.quantity)}
                      </button>
                    ) : (
                      qty(n.quantity)
                    )}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">{n.kind === "GROUP" ? "" : brl(n.unitCost)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{n.kind === "GROUP" ? "" : brl(n.unitPrice)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{brl(n.totalCost)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{brl(n.totalPrice)}</td>
                  {editable ? (
                    <td className="whitespace-nowrap px-3 py-1 text-right">
                      {n.kind === "GROUP" ? (
                        <>
                          {n.depth < BUDGET_GROUP_MAX_DEPTH ? (
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={() => open({ kind: "group", parentId: n.id, parentName: n.name })}
                            >
                              {t("addSubstage")}
                            </Button>
                          ) : null}
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => open({ kind: "service", parentId: n.id, parentName: n.name })}
                          >
                            {t("addService")}
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => open({ kind: "free", parentId: n.id, parentName: n.name })}
                          >
                            {t("addFree")}
                          </Button>
                        </>
                      ) : null}
                      <button
                        type="button"
                        title={t("up")}
                        aria-label={`${t("up")}: ${n.name}`}
                        className={iconButton}
                        disabled={pending}
                        onClick={() => act(() => moveNodeAction(budgetId, tree.versionId, version, n.id, "up"))}
                      >
                        <ArrowUp className="size-4" />
                      </button>
                      <button
                        type="button"
                        title={t("down")}
                        aria-label={`${t("down")}: ${n.name}`}
                        className={iconButton}
                        disabled={pending}
                        onClick={() => act(() => moveNodeAction(budgetId, tree.versionId, version, n.id, "down"))}
                      >
                        <ArrowDown className="size-4" />
                      </button>
                      <button
                        type="button"
                        title={t("remove")}
                        aria-label={`${t("remove")}: ${n.name}`}
                        className={`${iconButton} hover:text-red-600`}
                        disabled={pending}
                        onClick={async () => {
                          const ok = await confirm({
                            description:
                              n.kind === "GROUP"
                                ? t("confirmRemoveGroup", { name: n.name })
                                : t("confirmRemoveLine", { name: n.name }),
                            confirmLabel: t("remove"),
                            variant: "danger",
                          });
                          if (ok) act(() => deleteNodeAction(budgetId, tree.versionId, version, n.id));
                        }}
                      >
                        <Trash2 className="size-4" />
                      </button>
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <dl className="grid gap-3 rounded-xl border border-border bg-card p-4 text-sm sm:grid-cols-4">
        <div>
          <dt className="text-muted-foreground">{t("summary.cost")}</dt>
          <dd className="text-lg font-semibold tabular-nums">{brl(tree.summary.cost)}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">{t("summary.bdi")}</dt>
          <dd className="text-lg font-semibold tabular-nums">{brl(tree.summary.bdi)}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">{t("summary.taxes")}</dt>
          <dd className="text-lg font-semibold tabular-nums">{brl(tree.summary.taxes)}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">{t("summary.price")}</dt>
          <dd className="text-lg font-semibold tabular-nums">{brl(tree.summary.price)}</dd>
        </div>
        {tree.summary.noCost > 0 ? (
          <p className="text-xs text-amber-600 sm:col-span-4">{t("noCostBelow", { n: tree.summary.noCost })}</p>
        ) : null}
        {tree.summary.notFound > 0 ? (
          <p className="text-xs text-amber-600 sm:col-span-4">{t("notFoundBelow", { n: tree.summary.notFound })}</p>
        ) : null}
      </dl>
    </section>
  );
}
