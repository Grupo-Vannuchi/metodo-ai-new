import "server-only";
import { tenantDb } from "@/lib/tenant-db";
import { takeYearlyNumber } from "@/lib/crm/yearly-number";
import { isForeignKeyViolation, isUniqueViolation } from "@/lib/whatsapp-cloud/prisma-errors";
import { budgetCode, hasCrmLink, type BudgetDefaults, type BudgetHeader, type NewBudget } from "@/lib/budget/rules";
import { TooLarge, toD } from "@/lib/budget/engine";
import { NODE_TX, recompute } from "@/lib/budget/nodes";

/**
 * The budget's writes (Orçamentos 7c-1): create with the code, edit the header of the draft, the company defaults.
 * Everything through tenantDb (guia 03); the CRM links are ids across modules without FK, checked here (plan D5).
 */

/** Who writes, and whether they may link the CRM: `canUseScreen(ctx, "crm")`, resolved by the caller (plan D5). */
export type BudgetActor = { userId: string; crm: boolean };

type ClientLinks = { opportunityId: string | null; companyId: string | null; contactId: string | null };

/** Each CRM id given must be of this company (tenantDb): another company's or a missing one is refused, never
 *  nulled. */
async function linksAreOurs(organizationId: string, h: ClientLinks): Promise<boolean> {
  const db = tenantDb(organizationId);
  const [opportunity, company, contact] = await Promise.all([
    h.opportunityId ? db.opportunity.findFirst({ where: { id: h.opportunityId }, select: { id: true } }) : true,
    h.companyId ? db.company.findFirst({ where: { id: h.companyId }, select: { id: true } }) : true,
    h.contactId ? db.contact.findFirst({ where: { id: h.contactId }, select: { id: true } }) : true,
  ]);
  return Boolean(opportunity && company && contact);
}

/**
 * Creates a budget and its version 1, in draft, on one of the company's ready tables. The number is the company's
 * highest in the Brasília year + 1 (takeYearlyNumber, lock `budget_code:<org>`), in the transaction that creates the
 * budget; the unique indexes back it, and a P2002 retries out of the transaction (spec §3). `now` exists for the check.
 */
export async function createBudget(
  organizationId: string,
  actor: BudgetActor,
  input: NewBudget,
  now?: Date,
): Promise<{ ok: true; id: string; code: string } | { ok: false; error: "invalid_client" | "table_not_ready" }> {
  if (hasCrmLink(input) && (!actor.crm || !(await linksAreOurs(organizationId, input)))) {
    return { ok: false, error: "invalid_client" };
  }
  const db = tenantDb(organizationId);
  const table = await db.sinapiTable.findFirst({
    where: { id: input.sinapiTableId, ready: true },
    select: { id: true },
  });
  if (!table) return { ok: false, error: "table_not_ready" };
  for (let attempt = 0; ; attempt++) {
    try {
      return await db.$transaction(async (tx) => {
        const { seqYear, first } = await takeYearlyNumber(
          tx,
          `budget_code:${organizationId}`,
          async (year) =>
            (
              await tx.budget.findFirst({
                where: { seqYear: year },
                orderBy: { seqNumber: "desc" },
                select: { seqNumber: true },
              })
            )?.seqNumber ?? null,
          now,
        );
        const code = budgetCode(first, seqYear);
        const budget = await tx.budget.create({
          data: {
            organizationId,
            code,
            seqYear,
            seqNumber: first,
            title: input.title,
            opportunityId: input.opportunityId,
            companyId: input.companyId,
            contactId: input.contactId,
            clientName: input.clientName,
            createdById: actor.userId,
          },
          select: { id: true },
        });
        await tx.budgetVersion.create({
          data: {
            organizationId,
            budgetId: budget.id,
            number: 1,
            sinapiTableId: table.id,
            bdi: input.bdi,
            tax: input.tax,
            createdById: actor.userId,
          },
        });
        return { ok: true as const, id: budget.id, code };
      });
    } catch (error) {
      // The table was checked out of the transaction: deleted in between, the version's foreign key to the table
      // refuses the insert (P2003), and the answer is the same as for a table that is not ready (auditor, C1).
      if (isForeignKeyViolation(error)) return { ok: false, error: "table_not_ready" };
      if (!isUniqueViolation(error) || attempt >= 2) throw error;
    }
  }
}

/**
 * Edits the header (plan 7c-1, D6; spec §3, decision of 14/12). Only with an open draft. One transaction: the draft
 * first, on its `version` (`conflict` when someone saved before, and then nothing else is written), and only then the
 * title and the client on the budget, which hold for every version. Without the CRM, the stored links stay untouched
 * and any link given is refused.
 */
export async function updateBudgetHeader(
  organizationId: string,
  actor: BudgetActor,
  budgetId: string,
  expectedVersion: number,
  input: BudgetHeader,
): Promise<
  { ok: true; version: number } | { ok: false; error: "not_found" | "no_draft" | "conflict" | "invalid_client" | "too_large" }
> {
  const db = tenantDb(organizationId);
  const budget = await db.budget.findFirst({ where: { id: budgetId }, select: { id: true } });
  if (!budget) return { ok: false, error: "not_found" };
  if (hasCrmLink(input) && (!actor.crm || !(await linksAreOurs(organizationId, input)))) {
    return { ok: false, error: "invalid_client" };
  }
  const draft = await db.budgetVersion.findFirst({
    where: { budgetId, status: "DRAFT" },
    orderBy: { number: "desc" },
    select: { id: true },
  });
  if (!draft) return { ok: false, error: "no_draft" };
  try {
    return await db.$transaction(async (tx) => {
      const moved = await tx.budgetVersion.updateMany({
        where: { id: draft.id, status: "DRAFT", version: expectedVersion },
        data: { bdi: input.bdi, tax: input.tax, version: { increment: 1 } },
      });
      if (moved.count !== 1) return { ok: false as const, error: "conflict" as const };
      // The BDI or the taxes may have changed: every line's PU and price, from the stored costs (plan 7c-2, D1).
      await recompute(tx, organizationId, { id: draft.id, bdi: toD(input.bdi), tax: toD(input.tax) });
      const links = actor.crm
        ? { opportunityId: input.opportunityId, companyId: input.companyId, contactId: input.contactId }
        : {};
      await tx.budget.updateMany({
        where: { id: budgetId },
        data: { title: input.title, clientName: input.clientName, ...links },
      });
      return { ok: true as const, version: expectedVersion + 1 };
    }, NODE_TX);
  } catch (error) {
    if (error instanceof TooLarge) return { ok: false, error: "too_large" };
    throw error;
  }
}

/** The company's default BDI and taxes, as text with two decimals; "0.00" and "0.00" without a row (plan D7). */
export async function getBudgetDefaults(organizationId: string): Promise<{ bdi: string; tax: string }> {
  const row = await tenantDb(organizationId).budgetSettings.findFirst({ select: { bdi: true, tax: true } });
  return { bdi: row ? row.bdi.toFixed(2) : "0.00", tax: row ? row.tax.toFixed(2) : "0.00" };
}

/**
 * Saves the company defaults in the BudgetSettings row the upload's last choice also uses (src/lib/sinapi/tables.ts,
 * saveLastChoice). Without `upsert` (guia 03): `findFirst` + `updateMany` by id, or `create`; when two writes create at
 * once, the loser's P2002 makes it go round once more and update the row the other created.
 */
export async function saveBudgetDefaults(organizationId: string, d: BudgetDefaults): Promise<void> {
  const db = tenantDb(organizationId);
  const data = { bdi: d.bdi, tax: d.tax };
  for (let attempt = 0; ; attempt++) {
    const row = await db.budgetSettings.findFirst({ select: { id: true } });
    if (row) {
      await db.budgetSettings.updateMany({ where: { id: row.id }, data });
      return;
    }
    try {
      await db.budgetSettings.create({ data: { organizationId, ...data } });
      return;
    } catch (e) {
      if (!isUniqueViolation(e) || attempt > 0) throw e;
    }
  }
}
