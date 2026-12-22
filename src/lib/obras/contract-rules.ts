/**
 * The client's contract of an obra (Obras etapa 5, spec docs/superpowers/specs/2026-12-22-obras-contratos-design.md),
 * pure (no server-only): check:contratos, the server (src/lib/obras/contract.ts), the Finance lock and the Contrato tab
 * use it. Money is whole cents everywhere: the form sends integers, the database gives Decimal strings (centsOf), and no
 * amount goes through a float sum.
 */
import { z } from "zod";
import { isScheduleDay } from "@/lib/obras/schedule";
import { CONTRACT_VALUE_MAX } from "@/lib/validations/obra";
import { FINANCE_AMOUNT_MAX, FINANCE_INSTALLMENTS_MAX } from "@/lib/validations/finance";

export const CONTRACT_NOTES_MAX = 2000;
/** "Dividir em N": at most a year between two installments (spec §5.2). */
export const SPLIT_EVERY_MAX = 12;
/** A sanity bound on the list the form sends. The 1,000 installments of a whole contract are counted with the
 *  amendments (8b); in 8a a contract has only the original's, up to FINANCE_INSTALLMENTS_MAX. */
export const CONTRACT_INSTALLMENTS_LIST_MAX = 1000;
export const FINANCE_AMOUNT_MAX_CENTS = Math.round(FINANCE_AMOUNT_MAX * 100);
export const CONTRACT_VALUE_MAX_CENTS = CONTRACT_VALUE_MAX * 100;
/** Q6: a contract by dates goes up to 120 installments at the Finance ceiling (R$ 11.999.999.998,80); above it the
 *  installments could never add up. */
export const CONTRACT_DATES_VALUE_MAX_CENTS = FINANCE_INSTALLMENTS_MAX * FINANCE_AMOUNT_MAX_CENTS;

const MONEY = /^(-?)(\d+)(?:\.(\d{1,2}))?$/;

/** Whole cents of a money value: a Decimal from the database, its string, or a number with at most 2 decimals. */
export function centsOf(v: string | number | { toFixed(dp: number): string }): number {
  const s = (typeof v === "string" ? v : v.toFixed(2)).trim();
  const m = MONEY.exec(s);
  if (!m) throw new Error(`not a money value: ${s}`);
  const cents = Number(m[2]) * 100 + Number((m[3] ?? "").padEnd(2, "0"));
  return m[1] && cents !== 0 ? -cents : cents;
}

/** The Decimal string of whole cents ("1234.56"), exact: what the database stores. */
export function moneyOf(cents: number): string {
  if (!Number.isSafeInteger(cents)) throw new Error(`not whole cents: ${cents}`);
  const abs = Math.abs(cents);
  return `${cents < 0 ? "-" : ""}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}

export function sumCents(values: readonly number[]): number {
  return values.reduce((s, v) => s + v, 0);
}

/** The day `months` after `day`, on the same day of the month, or on the month's last when it has no such day
 *  (31/01 → 28/02 → 31/03): each date comes from the first, never from the previous one. */
export function addMonthsClamped(day: string, months: number): string {
  const [y, m, d] = day.split("-").map(Number);
  const index = y * 12 + (m - 1) + months;
  const year = Math.floor(index / 12);
  const month = index - year * 12;
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const pad = (n: number, w: number) => String(n).padStart(w, "0");
  return `${pad(year, 4)}-${pad(month + 1, 2)}-${pad(Math.min(d, last), 2)}`;
}

export type InstallmentDraft = { dueDate: string; amountCents: number };

/**
 * "Dividir em N" (spec §5.2, P13): ⌊total ÷ N⌋ cents each and the whole remainder on the LAST one, as Finance splits;
 * the dates every `everyMonths` from the first. null when N, the interval or the first day is out of range, or when an
 * installment would be zero.
 */
export function splitInstallments(
  totalCents: number,
  n: number,
  firstDay: string,
  everyMonths: number,
): InstallmentDraft[] | null {
  if (!Number.isSafeInteger(totalCents) || !Number.isInteger(n) || n < 1 || n > FINANCE_INSTALLMENTS_MAX) return null;
  if (!Number.isInteger(everyMonths) || everyMonths < 1 || everyMonths > SPLIT_EVERY_MAX) return null;
  if (!isScheduleDay(firstDay) || totalCents < n) return null;
  const per = Math.floor(totalCents / n);
  const rest = totalCents - per * n;
  return Array.from({ length: n }, (_, i) => ({
    dueDate: addMonthsClamped(firstDay, i * everyMonths),
    amountCents: per + (i === n - 1 ? rest : 0),
  }));
}

const day = z.string().refine(isScheduleDay);
const optionalDay = z.union([z.literal(""), day]);
const cents = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const installment = z.object({ id: z.string().min(1).max(64).optional(), dueDate: day, amountCents: cents });

const contractFields = z.object({
  /** P10: 8a offers only the contract by dates; 8c opens MEASUREMENT. */
  kind: z.literal("DATES"),
  signedAt: optionalDay,
  startDate: optionalDay,
  endDate: optionalDay,
  originalCents: cents,
  notes: z.string().trim().max(CONTRACT_NOTES_MAX),
  installments: z.array(installment).min(1).max(CONTRACT_INSTALLMENTS_LIST_MAX),
});

/** Creating: every installment is new (no id); the accepted proposal is optional (E8). */
export const contractCreateSchema = contractFields
  .extend({ proposalId: z.string().min(1).max(64).nullable() })
  .refine((v) => v.installments.every((i) => i.id === undefined));
/** Editing: the header and the whole list (the stored with their id, the new without), with the version read (P9). */
export const contractUpdateSchema = contractFields.extend({ version: z.number().int().min(0) });

export type ContractInputError =
  | "too_large"
  | "dates_too_large"
  | "end_before_start"
  | "too_many_installments"
  | "installment_too_large"
  | "sum_mismatch";

/**
 * What zod does not express (spec §3.3, §5.2): the ceilings, the dates' order and, to the cent, Σ installments = the
 * current value (the original + `deltaCents`, the amendments' sum: 0 in 8a). The server runs it again under the lock,
 * with the delta read there; nothing is ever adjusted.
 */
export function checkContractInput(
  v: { originalCents: number; startDate: string; endDate: string; installments: readonly { amountCents: number }[] },
  deltaCents = 0,
): ContractInputError | null {
  if (v.originalCents > CONTRACT_VALUE_MAX_CENTS) return "too_large";
  if (v.originalCents > CONTRACT_DATES_VALUE_MAX_CENTS) return "dates_too_large";
  if (v.startDate && v.endDate && v.endDate < v.startDate) return "end_before_start";
  if (v.installments.length > FINANCE_INSTALLMENTS_MAX) return "too_many_installments";
  if (v.installments.some((i) => i.amountCents > FINANCE_AMOUNT_MAX_CENTS)) return "installment_too_large";
  if (sumCents(v.installments.map((i) => i.amountCents)) !== v.originalCents + deltaCents) return "sum_mismatch";
  return null;
}

/** "Contrato da obra 0001/26 · parcela 2" (spec §5.4): written once; the number never changes nor is reused. */
export function contractEntryDescription(obraCode: string, installment: number): string {
  return `Contrato da obra ${obraCode} · parcela ${installment}`;
}

/** What a contract's receivable never changes in Finance (spec §6): the contract does. */
export const CONTRACT_ENTRY_LOCKED = ["type", "amount", "dueDate", "obraId", "activityId"] as const;
type Locked = (typeof CONTRACT_ENTRY_LOCKED)[number];

export type ContractEntryFields = {
  type: "INCOME" | "EXPENSE";
  amountCents: number;
  dueDay: string;
  obraId: string | null;
  activityId: string | null;
};

/** updateEntry on a contract's receivable: "contract" when the form changes a locked field, compared with what is
 *  stored (the amount in cents, the date as AAAA-MM-DD). */
export function contractEntryRefusal(stored: ContractEntryFields, sent: ContractEntryFields): "contract" | null {
  const same =
    stored.type === sent.type &&
    stored.amountCents === sent.amountCents &&
    stored.dueDay === sent.dueDay &&
    stored.obraId === sent.obraId &&
    stored.activityId === sent.activityId;
  return same ? null : "contract";
}

/** The write of a contract's receivable edited in Finance: only the free fields, never the locked ones, so a change the
 *  contract made between the read and the write is never undone. */
export function contractEntryFreeData<T extends Record<string, unknown>>(data: T): Omit<T, Locked> {
  const out: Record<string, unknown> = { ...data };
  for (const key of CONTRACT_ENTRY_LOCKED) delete out[key];
  return out as Omit<T, Locked>;
}
