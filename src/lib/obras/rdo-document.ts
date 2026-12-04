import "server-only";
import { AUTO_PRINT_SCRIPT } from "@/lib/print-document";
import { formatDay } from "@/lib/obras/dates";
import type { RdoFormValues } from "@/lib/validations/rdo";
import type { RdoPhoto } from "@/lib/obras/photo-rules";
import { RDO_PERIOD_PHOTOS } from "@/lib/obras/rdo-period";

/**
 * Print-ready HTML of one RDO (A4), served by /api/obras/[id]/rdo/[rdoId]/document with DOCUMENT_CSP. Portuguese
 * only, like the proposal and the payslip. Every value is escaped; the photos load from the private-file route of
 * the obra (same origin, `img-src 'self'`). The fields are a subset of getObra + getRdoView, so a check builds one.
 * The period PDF (/api/obras/[id]/rdo/document) uses the same sheet, one per page.
 */
export type RdoDocumentData = {
  orgName: string;
  obra: {
    id: string;
    code: string;
    name: string;
    artNumber: string | null;
    street: string | null;
    number: string | null;
    complement: string | null;
    neighborhood: string | null;
    city: string | null;
    uf: string | null;
    companyName: string | null;
    technicalLeadName: string | null;
    foremanName: string | null;
  };
  rdo: {
    number: number;
    status: string;
    values: RdoFormValues;
    approvedAt: Date | null;
    approvedByName: string | null;
    history: { to: string; createdAt: Date; userName: string | null }[];
    /** Progress lines with today's code and name (spec §2), in the schedule's order. Never a value. */
    progress: { code: string; name: string; percent: number }[];
  };
  photos: RdoPhoto[];
};

const WEATHER: Record<string, string> = { CLEAR: "Claro", CLOUDY: "Nublado", RAIN: "Chuva", STORM: "Tempestade" };
const STATUS: Record<string, string> = { DRAFT: "Rascunho", SUBMITTED: "Aguardando aprovação", APPROVED: "Aprovado" };
const PERIODS = [
  ["Manhã", "weatherMorning", "workableMorning"],
  ["Tarde", "weatherAfternoon", "workableAfternoon"],
  ["Noite", "weatherNight", "workableNight"],
] as const;
const TEXTS = [
  ["activitiesDone", "Atividades executadas"],
  ["activitiesStopped", "Atividades paralisadas"],
  ["materialsReceived", "Materiais recebidos"],
  ["materialsUsed", "Materiais utilizados"],
  ["visits", "Visitas"],
  ["comments", "Comentários"],
] as const;

function esc(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
const multiline = (s: string) => esc(s).replace(/\r?\n/g, "<br>");
const when = (d: Date | string) =>
  new Date(d).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" });
const yesNo = (b: boolean | null) => (b == null ? "—" : b ? "Sim" : "Não");
const num = (n: number | null) => (n == null ? "—" : n.toLocaleString("pt-BR"));

function table(head: string[], rows: string[][]): string {
  const th = head.map((h) => `<th>${esc(h)}</th>`).join("");
  const body = rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join("")}</tr>`).join("");
  return `<table><thead><tr>${th}</tr></thead><tbody>${body}</tbody></table>`;
}

/** The period PDF (spec §3): a cover, then the obra's sent and approved RDOs of the period, one per page. */
export type RdoPeriodDocumentData = {
  orgName: string;
  obra: RdoDocumentData["obra"];
  from: string;
  to: string;
  withPhotos: boolean;
  /** Drafts of the period, only counted on the cover. */
  drafts: number;
  items: { rdo: RdoDocumentData["rdo"]; photos: RdoPhoto[]; morePhotos: number }[];
};

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

const STYLE = `*{box-sizing:border-box}body{margin:0;font:13px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:#1a1a1a;background:#f4f4f5}
.sheet{max-width:820px;margin:24px auto;background:#fff;padding:28px 32px;box-shadow:0 1px 3px rgba(0,0,0,.08)}
header{display:flex;justify-content:space-between;gap:16px;border-bottom:2px solid #1a1a1a;padding-bottom:12px;margin-bottom:16px}
header h1{font-size:20px;margin:0}.sub{font-size:12px;color:#555}
.status{font-size:12px;font-weight:600;padding:2px 8px;border-radius:999px;background:#eee;white-space:nowrap;align-self:flex-start}
dl{display:grid;grid-template-columns:max-content 1fr;gap:2px 12px;margin:0 0 12px}dt{color:#555}dd{margin:0}
h2{font-size:14px;margin:18px 0 6px;border-bottom:1px solid #ddd;padding-bottom:3px}h3{font-size:12px;margin:10px 0 2px;color:#333}
table{width:100%;border-collapse:collapse}th,td{border:1px solid #ddd;padding:4px 6px;text-align:left;vertical-align:top}th{background:#f4f4f5;font-weight:600}
.total{text-align:right;font-weight:600;margin:4px 0 0}.empty{color:#777;margin:2px 0}.line{margin:6px 0}
.photos{display:grid;grid-template-columns:1fr 1fr;gap:10px}figure{margin:0;break-inside:avoid}figure img{width:100%;height:auto;display:block;border:1px solid #ddd}
figcaption{font-size:11px;color:#555;margin-top:2px}footer{margin-top:24px;font-size:12px;color:#333}
@media print{@page{size:A4;margin:12mm}body{background:#fff}.sheet{max-width:none;margin:0;padding:0;box-shadow:none}}`;
/** Only the period PDF: each RDO starts a new page. */
const PERIOD_STYLE = `\n@media print{.sheet+.sheet{break-before:page}}`;

/** The HTML around the sheets (the same head and style for both documents). */
function page(title: string, body: string, autoPrint: boolean | undefined, extraStyle = ""): string {
  return `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title>
<style>
${STYLE}${extraStyle}
</style></head><body>${body}${autoPrint ? AUTO_PRINT_SCRIPT : ""}</body></html>`;
}

function obraInfo(o: RdoDocumentData["obra"]): [string, string | null][] {
  const address = [
    [o.street, o.number].filter(Boolean).join(", "),
    o.complement,
    o.neighborhood,
    [o.city, o.uf].filter(Boolean).join("/"),
  ]
    .filter((s) => s && s.trim())
    .join(" · ");
  return (
    [
      ["Obra", `${o.code} · ${o.name}`],
      ["Cliente", o.companyName],
      ["Endereço", address],
      ["ART", o.artNumber],
      ["Responsável técnico", o.technicalLeadName],
      ["Encarregado", o.foremanName],
    ] as [string, string | null][]
  ).filter(([, x]) => x && x.trim());
}

function photosHtml(obraId: string, photos: RdoPhoto[]): string {
  return photos.length
    ? `<div class="photos">${photos
        .map(
          (p) =>
            `<figure><img src="/api/obras/${esc(encodeURIComponent(obraId))}/files/${esc(encodeURIComponent(p.id))}"` +
            ` alt="${esc(p.name)}"><figcaption>${esc(p.takenAt ? `Do aparelho: ${when(p.takenAt)}` : p.name)}</figcaption></figure>`,
        )
        .join("")}</div>`
    : `<p class="empty">Sem fotos.</p>`;
}

/** One RDO as a sheet. `photos` is the Fotos section's content; null leaves the section out. */
function rdoSheet(d: Omit<RdoDocumentData, "photos">, photos: string | null): string {
  const { obra: o, rdo } = d;
  const v = rdo.values;
  const info = obraInfo(o);
  const sent = [...rdo.history].reverse().find((h) => h.to === "SUBMITTED");
  const laborTotal = v.labor.reduce((s, l) => s + l.quantity, 0);
  const none = `<p class="empty">Sem registro.</p>`;

  const weather = table(
    ["Período", "Clima", "Praticável"],
    PERIODS.map(([label, w, k]) => [esc(label), esc(v[w] ? WEATHER[v[w]!] : "—"), esc(yesNo(v[k]))]),
  );
  const hours =
    `<p class="line"><b>Início:</b> ${esc(v.workStart || "—")} · <b>Fim:</b> ${esc(v.workEnd || "—")}` +
    ` · <b>Horas produtivas:</b> ${esc(num(v.productiveHours))}</p>`;
  const labor = v.labor.length
    ? table(
        ["Empresa", "Função", "Qtd."],
        v.labor.map((l) => [esc(l.companyName || "—"), esc(l.role), esc(l.quantity)]),
      ) + `<p class="total">Total: ${laborTotal}</p>`
    : none;
  const equipment = v.equipment.length
    ? table(
        ["Equipamento", "Qtd.", "Horas"],
        v.equipment.map((e) => [esc(e.name), esc(e.quantity), esc(num(e.hours))]),
      )
    : none;
  const progress = rdo.progress.length
    ? table(["Código", "Atividade", "%"], rdo.progress.map((p) => [esc(p.code), esc(p.name), esc(`${p.percent}%`)]))
    : null;
  const texts = TEXTS.filter(([k]) => v[k].trim())
    .map(([k, label]) => `<h3>${esc(label)}</h3><p>${multiline(v[k])}</p>`)
    .join("");
  const signatures = [
    sent ? `Enviado por ${esc(sent.userName ?? "—")} em ${esc(when(sent.createdAt))}` : null,
    rdo.approvedAt ? `Aprovado por ${esc(rdo.approvedByName ?? "—")} em ${esc(when(rdo.approvedAt))}` : null,
  ]
    .filter(Boolean)
    .join("<br>");

  return `<div class="sheet">
<header><div><div class="sub">${esc(d.orgName)}</div><h1>Relatório Diário de Obra nº ${esc(rdo.number)}</h1><div class="sub">${esc(formatDay(v.date))}</div></div><span class="status">${esc(STATUS[rdo.status] ?? rdo.status)}</span></header>
<dl>${info.map(([k, x]) => `<dt>${esc(k)}</dt><dd>${esc(x)}</dd>`).join("")}</dl>
<h2>Clima e horário</h2>${weather}${hours}
<h2>Mão de obra</h2>${labor}
<h2>Equipamentos</h2>${equipment}${progress ? `\n<h2>Avanço das atividades</h2>${progress}` : ""}
${texts ? `<h2>Atividades e registros</h2>${texts}` : ""}
${photos === null ? "" : `<h2>Fotos</h2>${photos}\n`}${signatures ? `<footer>${signatures}</footer>` : ""}
</div>`;
}

export function renderRdoDocument(d: RdoDocumentData, opts: { autoPrint?: boolean } = {}): string {
  const title = `RDO nº ${esc(d.rdo.number)} · ${esc(d.obra.code)} · ${esc(formatDay(d.rdo.values.date))}`;
  return page(title, rdoSheet(d, photosHtml(d.obra.id, d.photos)), opts.autoPrint);
}

const morePhotos = (n: number) =>
  n === 0 ? "" : `<p class="empty">${n === 1 ? "Mais 1 foto deste RDO no sistema." : `Mais ${n} fotos deste RDO no sistema.`}</p>`;

export function renderRdoPeriodDocument(d: RdoPeriodDocumentData, opts: { autoPrint?: boolean } = {}): string {
  const o = d.obra;
  const range = `${formatDay(d.from)} a ${formatDay(d.to)}`;
  const approved = d.items.filter((i) => i.rdo.status === "APPROVED").length;
  const notes = [
    `${plural(d.items.length, "RDO", "RDOs")}: ${plural(approved, "aprovado", "aprovados")}, ${d.items.length - approved} aguardando aprovação.`,
    d.drafts === 0
      ? null
      : d.drafts === 1
        ? "1 rascunho do período fica fora deste PDF."
        : `${d.drafts} rascunhos do período ficam fora deste PDF.`,
    d.withPhotos ? `Até ${RDO_PERIOD_PHOTOS} fotos por RDO.` : "Sem fotos.",
  ]
    .filter((s): s is string => s !== null)
    .map((s) => `<p class="line">${esc(s)}</p>`)
    .join("");
  const index = d.items.length
    ? table(
        ["RDO", "Data", "Situação", "Mão de obra"],
        d.items.map(({ rdo }) => [
          esc(`nº ${rdo.number}`),
          esc(formatDay(rdo.values.date)),
          esc(STATUS[rdo.status] ?? rdo.status),
          esc(rdo.values.labor.reduce((s, l) => s + l.quantity, 0)),
        ]),
      )
    : `<p class="empty">Nenhum RDO enviado no período.</p>`;
  const cover = `<div class="sheet">
<header><div><div class="sub">${esc(d.orgName)}</div><h1>Relatórios Diários de Obra</h1><div class="sub">${esc(range)}</div></div></header>
<dl>${obraInfo(o).map(([k, x]) => `<dt>${esc(k)}</dt><dd>${esc(x)}</dd>`).join("")}</dl>
${notes}
<h2>RDOs do período</h2>${index}
</div>`;
  const pages = d.items.map((i) =>
    rdoSheet(
      { orgName: d.orgName, obra: o, rdo: i.rdo },
      d.withPhotos ? photosHtml(o.id, i.photos) + morePhotos(i.morePhotos) : null,
    ),
  );
  return page(`RDOs · ${esc(o.code)} · ${esc(range)}`, [cover, ...pages].join("\n"), opts.autoPrint, PERIOD_STYLE);
}
