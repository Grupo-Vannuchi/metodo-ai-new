/**
 * Who approves a purchase and where it goes (Obras, etapa 3 §3). Pure: check:obras imports it. The purchase page (to
 * show the button) and the action (to allow the move) both call it; the action reads the policy and the members again.
 *
 * - No policy: OWNER and ADMIN approve any value, in one step.
 * - With a policy: a manager approves up to the limit (inclusive); above it the purchase goes to the board. The board
 *   (the listed people, and the OWNER always) approves from either pending status, straight to APPROVED.
 * - `members` holds ONLY the company's members with the supplies screen (supplyMembers() filters). Someone listed in
 *   the policy who left or lost the screen is simply not there, so never approves nor is told.
 */
export type ApprovalRole = "OWNER" | "ADMIN" | "MEMBER";
export type ApprovalMember = { userId: string; role: ApprovalRole };
export type ApprovalPolicyRule = { limit: number; managerIds: readonly string[]; directorIds: readonly string[] };
export type ApprovalDecision =
  | { can: false }
  | { can: true; as: "manager" | "director"; to: "APPROVED" | "PENDING_DIRECTOR" };

const cents = (n: number) => Math.round(n * 100);
const isBoard = (p: ApprovalPolicyRule, m: ApprovalMember) => m.role === "OWNER" || p.directorIds.includes(m.userId);
const isManager = (p: ApprovalPolicyRule, m: ApprovalMember) => p.managerIds.includes(m.userId);

export function approvalDecision(
  policy: ApprovalPolicyRule | null,
  members: readonly ApprovalMember[],
  actorId: string,
  status: string,
  total: number,
): ApprovalDecision {
  if (status !== "PENDING_MANAGER" && status !== "PENDING_DIRECTOR") return { can: false };
  const me = members.find((m) => m.userId === actorId);
  if (!me) return { can: false };
  if (!policy) return me.role === "MEMBER" ? { can: false } : { can: true, as: "director", to: "APPROVED" };
  if (isBoard(policy, me)) return { can: true, as: "director", to: "APPROVED" };
  if (status === "PENDING_MANAGER" && isManager(policy, me)) {
    return { can: true, as: "manager", to: cents(total) <= cents(policy.limit) ? "APPROVED" : "PENDING_DIRECTOR" };
  }
  return { can: false };
}

/**
 * Who is told that a purchase is waiting at `status`. The caller removes the person who acted. Waiting for a manager
 * with no valid manager listed: the board, so the purchase never waits without anyone knowing.
 */
export function approversToNotify(
  policy: ApprovalPolicyRule | null,
  members: readonly ApprovalMember[],
  status: string,
): string[] {
  if (status !== "PENDING_MANAGER" && status !== "PENDING_DIRECTOR") return [];
  if (!policy) return members.filter((m) => m.role !== "MEMBER").map((m) => m.userId);
  const board = members.filter((m) => isBoard(policy, m)).map((m) => m.userId);
  if (status === "PENDING_DIRECTOR") return board;
  const managers = members.filter((m) => isManager(policy, m)).map((m) => m.userId);
  return managers.length > 0 ? managers : board;
}
