import { z } from "zod";
import { isDay } from "@/lib/obras/dates";

export const OCCURRENCE_KINDS = ["WEATHER", "NONCONFORMITY", "ACCIDENT", "OTHER"] as const;
export type OccurrenceKindKey = (typeof OCCURRENCE_KINDS)[number];

/**
 * What createOccurrence/updateOccurrence accept (spec §6). Each impact goes with its switch: days only when the
 * schedule is affected, a value only when the cost is (the form sends null when the switch is off). The future date
 * is refused in the action (it depends on "now").
 */
export const occurrenceSchema = z
  .object({
    date: z.string().refine(isDay),
    kind: z.enum(OCCURRENCE_KINDS),
    description: z.string().trim().min(1).max(5000),
    impactsSchedule: z.boolean(),
    impactDays: z.number().int().min(1).max(3650).nullable(),
    impactsCost: z.boolean(),
    impactValue: z.number().positive().max(999_999_999_999).nullable(),
  })
  .refine((v) => (v.impactsSchedule ? v.impactDays != null : v.impactDays == null), { path: ["impactDays"] })
  .refine((v) => (v.impactsCost ? v.impactValue != null : v.impactValue == null), { path: ["impactValue"] });
export type OccurrenceInput = z.input<typeof occurrenceSchema>;

export type OccurrenceFormValues = {
  date: string;
  kind: OccurrenceKindKey;
  description: string;
  impactsSchedule: boolean;
  impactDays: number | null;
  impactsCost: boolean;
  impactValue: number | null;
};

export function emptyOccurrence(day: string): OccurrenceFormValues {
  return {
    date: day,
    kind: "OTHER",
    description: "",
    impactsSchedule: false,
    impactDays: null,
    impactsCost: false,
    impactValue: null,
  };
}
