import { z } from "zod";
import { isDay } from "@/lib/obras/dates";

export const OBRA_STATUSES = ["ACTIVE", "PAUSED", "DONE", "ARCHIVED"] as const;
export type ObraStatusKey = (typeof OBRA_STATUSES)[number];

/** List filter. CURRENT (the default) = everything but ARCHIVED; AWAITING = not archived, with an RDO waiting for
 * approval (the boss queue). */
export const OBRA_STATUS_FILTERS = ["CURRENT", "AWAITING", "ACTIVE", "PAUSED", "DONE", "ARCHIVED", "ALL"] as const;
export type ObraStatusFilter = (typeof OBRA_STATUS_FILTERS)[number];

/** The obra name's ceiling (the form's zod; the new obra from a budget cuts its title to it, plan 7e, B6). */
export const OBRA_NAME_MAX = 160;
/** The contract value's ceiling (the form's zod; Orçamentos 7e compares the budget's price with it). */
export const CONTRACT_VALUE_MAX = 999_999_999_999;

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const text = (max: number) => z.string().trim().max(max).optional();
const day = z
  .string()
  .trim()
  .refine((s) => s === "" || isDay(s))
  .optional();
const time = z
  .string()
  .trim()
  .refine((s) => s === "" || HHMM.test(s))
  .optional();

/**
 * The obra form. Empty strings mean "not informed". `status` is used only by updateObra (a new obra is always
 * ACTIVE); `opportunityId` only by createObra (the origin never changes). Ids are checked against the company in
 * the action, not here.
 */
export const obraSchema = z
  .object({
    name: z.string().trim().min(1).max(OBRA_NAME_MAX),
    status: z.enum(OBRA_STATUSES).optional(),
    companyId: text(64),
    contactId: text(64),
    opportunityId: text(64),
    technicalLeadId: text(64),
    foremanId: text(64),
    artNumber: text(40),
    zip: text(9),
    street: text(160),
    number: text(20),
    complement: text(80),
    neighborhood: text(80),
    city: text(80),
    uf: text(2),
    startDate: day,
    endDate: day,
    workStart: time,
    workEnd: time,
    contractValue: z.number().min(0).max(CONTRACT_VALUE_MAX).nullable().optional(),
    notes: text(5000),
  })
  .refine((v) => !v.startDate || !v.endDate || v.endDate >= v.startDate, { path: ["endDate"] });

export type ObraInput = z.input<typeof obraSchema>;
export type ObraParsed = z.output<typeof obraSchema>;

/** The form's values: inputs are strings; the contract value is a number (null = not informed). */
export type ObraFormValues = {
  name: string;
  status: ObraStatusKey;
  companyId: string;
  contactId: string;
  technicalLeadId: string;
  foremanId: string;
  artNumber: string;
  zip: string;
  street: string;
  number: string;
  complement: string;
  neighborhood: string;
  city: string;
  uf: string;
  startDate: string;
  endDate: string;
  workStart: string;
  workEnd: string;
  contractValue: number | null;
  notes: string;
  /** The won opportunity this obra comes from (only sent on create, from "Criar obra"); "" = none. */
  opportunityId: string;
};

export const EMPTY_OBRA_FORM: ObraFormValues = {
  name: "",
  status: "ACTIVE",
  companyId: "",
  contactId: "",
  technicalLeadId: "",
  foremanId: "",
  artNumber: "",
  zip: "",
  street: "",
  number: "",
  complement: "",
  neighborhood: "",
  city: "",
  uf: "",
  startDate: "",
  endDate: "",
  workStart: "",
  workEnd: "",
  contractValue: null,
  notes: "",
  opportunityId: "",
};
