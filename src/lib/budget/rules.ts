import { z } from "zod";

/**
 * The pure rules of the budget header (Orçamentos 7c-1, spec 2026-12-08 §3): the code, the BDI and taxes limits, the
 * client. No database and no `server-only`: scripts/check-orcamentos.ts imports it.
 */

/** "0001/26": the number with 4 digits and the two-digit Brasília year (the number comes from takeYearlyNumber). */
export function budgetCode(seqNumber: number, seqYear: number): string {
  return `${String(seqNumber).padStart(4, "0")}/${String(seqYear).slice(-2)}`;
}

/** The most budgets the list shows, newest first; past it, the screen says only the newest are shown. */
export const BUDGET_LIST_MAX = 500;
/** Spec §3: 0 ≤ BDI ≤ 100% and 0 ≤ taxes ≤ 50%. With taxes at 100%, the sale price would divide by zero. */
export const BUDGET_BDI_MAX = 100;
export const BUDGET_TAX_MAX = 50;

/** A percent between 0 and `max` with at most two decimals, kept as text with two decimals for a Decimal(5,2) column.
 *  Three decimals are refused, never rounded in silence; float noise (0.1 + 0.2) is not a third decimal. */
const percent = (max: number) =>
  z
    .number()
    .min(0)
    .max(max)
    .refine((n) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-6)
    .transform((n) => (Math.round(n * 100) / 100).toFixed(2));

/** An optional id from a select; "" (nothing chosen) is null. Checked against the company in budgets.ts, not here. */
const optionalId = z
  .string()
  .trim()
  .max(64)
  .optional()
  .transform((s) => (s ? s : null));

/** The budget header the form sends (create and edit). The CRM links are checked by budgets.ts (plan 7c-1, D5). */
export const budgetHeaderSchema = z.object({
  title: z.string().trim().min(1).max(160),
  opportunityId: optionalId,
  companyId: optionalId,
  contactId: optionalId,
  clientName: z
    .string()
    .trim()
    .max(160)
    .optional()
    .transform((s) => (s ? s : null)),
  bdi: percent(BUDGET_BDI_MAX),
  tax: percent(BUDGET_TAX_MAX),
});

/** A new budget: the header and its SINAPI table (one of the company's ready tables, checked in budgets.ts). */
export const newBudgetSchema = budgetHeaderSchema.extend({
  sinapiTableId: z.string().trim().min(1).max(64),
});

/** The company's default BDI and taxes (OWNER/ADMIN). */
export const budgetDefaultsSchema = z.object({
  bdi: percent(BUDGET_BDI_MAX),
  tax: percent(BUDGET_TAX_MAX),
});

export type BudgetHeaderInput = z.input<typeof budgetHeaderSchema>;
export type BudgetHeader = z.output<typeof budgetHeaderSchema>;
export type NewBudgetInput = z.input<typeof newBudgetSchema>;
export type NewBudget = z.output<typeof newBudgetSchema>;
export type BudgetDefaultsInput = z.input<typeof budgetDefaultsSchema>;
export type BudgetDefaults = z.output<typeof budgetDefaultsSchema>;

/** True when the header points to the CRM. Without the CRM screen, any link is refused (plan 7c-1, D5). */
export function hasCrmLink(h: { opportunityId: string | null; companyId: string | null; contactId: string | null }) {
  return h.opportunityId !== null || h.companyId !== null || h.contactId !== null;
}
