import { opportunitySchema, type OpportunityInput } from "@/lib/validations/opportunity";

/**
 * The copilot's `create_opportunity` arguments, read with the same limits as the "Nova oportunidade" screen
 * (opportunitySchema) and stricter where the model could get it wrong: the value is a number in reais (a string only
 * as plain digits with up to 2 decimals, so "1.500" never becomes 1,5) and the date must be a real AAAA-MM-DD.
 * Pure: no database (scripts/check-assistant-opp.ts).
 */
export type OpportunityArgs = { ok: true; data: OpportunityInput } | { ok: false; message: string };

const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");

const VALUE_HINT = "use um número em reais, sem símbolo nem separador de milhar (ex.: 1500000 ou 1500000.50)";

/** Reais with at most 2 decimals, or null when it is not one. */
function readValue(v: unknown): number | null {
  if (v === undefined || v === null || v === "") return 0;
  let n: number;
  if (typeof v === "number") n = v;
  else if (typeof v === "string" && /^\d+(\.\d{1,2})?$/.test(v.trim())) n = Number(v.trim());
  else return null;
  if (!Number.isFinite(n) || n < 0) return null;
  if (Math.abs(n * 100 - Math.round(n * 100)) > 1e-6) return null;
  return n;
}

/** A real calendar day as AAAA-MM-DD (2026-02-30 is not). */
export function isIsoDay(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

const FIELD_MESSAGES: Record<string, string> = {
  title: "Informe o título da oportunidade (até 200 caracteres).",
  stageId: "Informe a etapa (o id vem de list_pipeline_stages).",
  value: `Valor inválido: ${VALUE_HINT}.`,
  notes: "As notas passam de 2000 caracteres.",
};

export function parseOpportunityArgs(args: Record<string, unknown>): OpportunityArgs {
  const value = readValue(args.value);
  if (value === null) return { ok: false, message: `Valor inválido: ${VALUE_HINT}.` };
  const expectedCloseDate = text(args.expectedCloseDate);
  if (expectedCloseDate && !isIsoDay(expectedCloseDate))
    return { ok: false, message: "Previsão de fechamento inválida: use uma data AAAA-MM-DD." };

  const parsed = opportunitySchema.safeParse({
    title: text(args.title),
    value,
    stageId: text(args.stageId),
    companyId: text(args.companyId),
    contactId: text(args.contactId),
    ownerId: text(args.ownerId),
    expectedCloseDate,
    notes: text(args.notes),
  });
  if (!parsed.success) {
    const field = String(parsed.error.issues[0]?.path[0] ?? "");
    return { ok: false, message: FIELD_MESSAGES[field] ?? "Dados da oportunidade inválidos." };
  }
  return { ok: true, data: parsed.data };
}
