import { z } from "zod";
import { isDay } from "@/lib/obras/dates";
import { RDO_PROGRESS_MAX_LINES } from "@/lib/obras/progress";

export const RDO_WEATHER = ["CLEAR", "CLOUDY", "RAIN", "STORM"] as const;
export type RdoWeatherKey = (typeof RDO_WEATHER)[number];

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
/** A CPF (with or without punctuation) or 11 digits in a row: the RDO records functions, never people. */
const LOOKS_LIKE_CPF = /\d{3}\.?\d{3}\.?\d{3}-?\d{2}/;
const text = z.string().trim().max(5000).optional();
const weather = z.enum(RDO_WEATHER).nullable().optional();
const workable = z.boolean().nullable().optional();
const time = z
  .string()
  .trim()
  .refine((s) => s === "" || HHMM.test(s))
  .optional();
const optId = z.string().trim().max(64).optional();

export const rdoLaborSchema = z.object({
  supplierId: optId,
  companyName: z.string().trim().max(120).optional(),
  role: z
    .string()
    .trim()
    .min(1)
    .max(80)
    .refine((s) => !LOOKS_LIKE_CPF.test(s)),
  quantity: z.number().int().min(1).max(999),
});

export const rdoEquipmentSchema = z.object({
  assetId: optId,
  name: z.string().trim().min(1).max(120),
  quantity: z.number().int().min(1).max(999),
  hours: z.number().min(0).max(24).nullable().optional(),
});

export const rdoProgressSchema = z.object({
  activityId: z.string().trim().min(1).max(64),
  percent: z.number().int().min(0).max(100),
});

/** What saveRdo accepts. `date` changes the day only while the RDO was never submitted. */
export const rdoSchema = z.object({
  date: z.string().refine(isDay).optional(),
  weatherMorning: weather,
  weatherAfternoon: weather,
  weatherNight: weather,
  workableMorning: workable,
  workableAfternoon: workable,
  workableNight: workable,
  workStart: time,
  workEnd: time,
  productiveHours: z.number().min(0).max(24).nullable().optional(),
  activitiesDone: text,
  activitiesStopped: text,
  materialsReceived: text,
  materialsUsed: text,
  visits: text,
  comments: text,
  labor: z.array(rdoLaborSchema).max(50),
  equipment: z.array(rdoEquipmentSchema).max(50),
  /** Absent = the RDO's lines stay as they are (a tab opened before this field existed); [] = none. */
  progress: z
    .array(rdoProgressSchema)
    .max(RDO_PROGRESS_MAX_LINES)
    .refine((lines) => new Set(lines.map((l) => l.activityId)).size === lines.length)
    .optional(),
});
export type RdoInput = z.input<typeof rdoSchema>;
export type RdoParsed = z.output<typeof rdoSchema>;

export type RdoLaborRow = { supplierId: string; companyName: string; role: string; quantity: number };
export type RdoEquipmentRow = { assetId: string; name: string; quantity: number; hours: number | null };
export type RdoProgressRow = { activityId: string; percent: number };

/** The editor's state: what the client keeps, saves and copies to localStorage. */
export type RdoFormValues = {
  date: string;
  weatherMorning: RdoWeatherKey | null;
  weatherAfternoon: RdoWeatherKey | null;
  weatherNight: RdoWeatherKey | null;
  workableMorning: boolean | null;
  workableAfternoon: boolean | null;
  workableNight: boolean | null;
  workStart: string;
  workEnd: string;
  productiveHours: number | null;
  activitiesDone: string;
  activitiesStopped: string;
  materialsReceived: string;
  materialsUsed: string;
  visits: string;
  comments: string;
  labor: RdoLaborRow[];
  equipment: RdoEquipmentRow[];
  progress: RdoProgressRow[];
};

export const EMPTY_RDO: RdoFormValues = {
  date: "",
  weatherMorning: null,
  weatherAfternoon: null,
  weatherNight: null,
  workableMorning: null,
  workableAfternoon: null,
  workableNight: null,
  workStart: "",
  workEnd: "",
  productiveHours: null,
  activitiesDone: "",
  activitiesStopped: "",
  materialsReceived: "",
  materialsUsed: "",
  visits: "",
  comments: "",
  labor: [],
  equipment: [],
  progress: [],
};

/** Form values → the action's input (an empty date keeps the day). */
export function toRdoInput(v: RdoFormValues): RdoInput {
  const { date, ...rest } = v;
  return { ...rest, ...(date ? { date } : {}) };
}
