/**
 * RDO states and the moves between them (spec §5). Pure: check:obras imports it. The actions enforce it through
 * transition() (src/lib/status/transition.ts), which also refuses a move someone else already made.
 */
export const RDO_STATUSES = ["DRAFT", "SUBMITTED", "APPROVED"] as const;
export type RdoStatusKey = (typeof RDO_STATUSES)[number];
export type RdoMove = "submit" | "approve" | "return" | "reopen";

/** from → to; `admin`: OWNER/ADMIN only (otherwise the "obras" screen is enough); `note`: a reason is required. */
export const RDO_MOVES: Record<RdoMove, { from: RdoStatusKey; to: RdoStatusKey; admin: boolean; note: boolean }> = {
  submit: { from: "DRAFT", to: "SUBMITTED", admin: false, note: false },
  approve: { from: "SUBMITTED", to: "APPROVED", admin: true, note: false },
  return: { from: "SUBMITTED", to: "DRAFT", admin: true, note: true },
  reopen: { from: "APPROVED", to: "DRAFT", admin: true, note: true },
};

export function movesFrom(status: RdoStatusKey, isAdmin: boolean): RdoMove[] {
  return (Object.keys(RDO_MOVES) as RdoMove[]).filter(
    (m) => RDO_MOVES[m].from === status && (isAdmin || !RDO_MOVES[m].admin),
  );
}

/** Only a draft is edited (saving, copying the previous day). */
export const isEditable = (status: RdoStatusKey) => status === "DRAFT";
