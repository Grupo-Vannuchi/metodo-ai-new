"use client";

import { useEffect, useRef, useState } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { formatDay } from "@/lib/obras/dates";
import { formatBRL } from "@/lib/money";
import { cn } from "@/lib/utils";
import type { SCurve, SCurvePoint, SCurveResult } from "@/lib/obras/scurve";

/**
 * Series colours: the first three slots of the validated categorical palette, light and dark (dataviz validator against
 * #ffffff and #111113: every pair passes; orange and aqua sit below 3:1 on white, so the legend and the table carry
 * them). The colour follows the entity in both charts: planned blue, actual/measured orange, paid aqua.
 */
const TONES = {
  planned: {
    line: "stroke-[#257de0] dark:stroke-[#338ced]",
    dot: "fill-[#257de0] dark:fill-[#338ced]",
    key: "bg-[#257de0] dark:bg-[#338ced]",
  },
  actual: {
    line: "stroke-[#f47230] dark:stroke-[#e76624]",
    dot: "fill-[#f47230] dark:fill-[#e76624]",
    key: "bg-[#f47230] dark:bg-[#e76624]",
  },
  paid: {
    line: "stroke-[#00b894] dark:stroke-[#00a888]",
    dot: "fill-[#00b894] dark:fill-[#00a888]",
    key: "bg-[#00b894] dark:bg-[#00a888]",
  },
} as const;
type Tone = keyof typeof TONES;
/** `realized` lines (actual, measured, paid) stop at the curve's today: their point of the current week sits there. */
type Line = { tone: Tone; label: string; values: (number | null)[]; realized: boolean };

const H = 220;
const PAD = { left: 64, right: 12, top: 18, bottom: 24 };
const ms = (day: string) => Date.parse(`${day}T00:00:00Z`);
const brlCompact = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
  notation: "compact",
  maximumFractionDigits: 1,
});

/** A clean top for a value axis: 1, 2, 2.5, 5 or 10 × 10^k, at least `v`. */
function niceMax(v: number): number {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  return [1, 2, 2.5, 5, 10].map((m) => m * p).find((m) => m >= v) ?? 10 * p;
}

function Legend({ lines }: { lines: Line[] }) {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
      {lines.map((l) => (
        <li key={l.tone} className="flex items-center gap-1.5">
          <span aria-hidden className={cn("h-0.5 w-4 rounded-full", TONES[l.tone].key)} />
          {l.label}
        </li>
      ))}
    </ul>
  );
}

/**
 * One line chart in plain SVG, drawn at the box's real width (the text keeps 11px on a phone). One value axis, a
 * hairline at the curve's "today" ("Fim" on a closed obra); the realized lines stop there, the planned one runs to
 * each Sunday. The crosshair snaps to the nearest point on hover and with the arrow keys, and one tooltip lists every
 * line there, in full (`valueFormat`; the axis may be compact, `tickFormat`). Every value is also in "Ver em tabela".
 */
function LineChart({
  points,
  lines,
  max,
  tickFormat,
  valueFormat,
  asOf,
  asOfLabel,
  step,
  label,
  periodLabel,
}: {
  points: SCurvePoint[];
  lines: Line[];
  max: number;
  tickFormat: (v: number) => string;
  valueFormat: (v: number) => string;
  asOf: string;
  asOfLabel: string;
  step: SCurve["step"];
  label: string;
  periodLabel: (p: SCurvePoint) => string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);
  const [hover, setHover] = useState<number | null>(null);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(280, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const first = ms(points[0].day);
  const span = ms(points[points.length - 1].day) - first;
  const plotW = width - PAD.left - PAD.right;
  const x = (day: string) => PAD.left + (span > 0 ? Math.min(1, Math.max(0, (ms(day) - first) / span)) : 0.5) * plotW;
  const y = (v: number) => PAD.top + (1 - Math.min(1, v / max)) * (H - PAD.top - PAD.bottom);
  const xs = points.map((p) => x(p.day));
  const xsReal = points.map((p) => x(p.day < asOf ? p.day : asOf));
  const xOf = (l: Line, i: number) => (l.realized ? xsReal[i] : xs[i]);
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => f * max);
  const every = Math.max(1, Math.ceil(points.length / Math.max(2, Math.floor(plotW / 72))));
  const nearest = (px: number) => xs.reduce((best, v, i) => (Math.abs(v - px) < Math.abs(xs[best] - px) ? i : best), 0);
  const tick = (day: string) =>
    step === "week" ? `${day.slice(8, 10)}/${day.slice(5, 7)}` : `${day.slice(5, 7)}/${day.slice(2, 4)}`;
  const xNow = x(asOf);
  const nowRight = xNow > width / 2;

  return (
    <div ref={box} className="relative">
      <svg
        width={width}
        height={H}
        viewBox={`0 0 ${width} ${H}`}
        role="img"
        aria-label={label}
        tabIndex={0}
        className="block touch-pan-y rounded-md focus-visible:outline-2 focus-visible:outline-brand"
        onPointerMove={(e) => setHover(nearest(e.clientX - e.currentTarget.getBoundingClientRect().left))}
        onPointerLeave={() => setHover(null)}
        onFocus={() => setHover(points.length - 1)}
        onBlur={() => setHover(null)}
        onKeyDown={(e) => {
          if (e.key === "ArrowLeft") setHover((h) => Math.max(0, (h ?? points.length) - 1));
          else if (e.key === "ArrowRight") setHover((h) => Math.min(points.length - 1, (h ?? -1) + 1));
          else return;
          e.preventDefault();
        }}
      >
        {ticks.map((v) => (
          <g key={v}>
            <line x1={PAD.left} x2={width - PAD.right} y1={y(v)} y2={y(v)} strokeWidth={1} className="stroke-border" />
            <text
              x={PAD.left - 6}
              y={y(v)}
              dy="0.32em"
              textAnchor="end"
              className="fill-muted-foreground text-[11px] tabular-nums"
            >
              {tickFormat(v)}
            </text>
          </g>
        ))}
        {points.map((p, i) =>
          i % every === 0 || i === points.length - 1 ? (
            <text
              key={p.day}
              x={xs[i]}
              y={H - 6}
              textAnchor="middle"
              className="fill-muted-foreground text-[11px] tabular-nums"
            >
              {tick(p.day)}
            </text>
          ) : null,
        )}
        <line x1={xNow} x2={xNow} y1={PAD.top} y2={H - PAD.bottom} strokeWidth={1} className="stroke-foreground/40" />
        <text
          x={nowRight ? xNow - 4 : xNow + 4}
          y={PAD.top - 6}
          textAnchor={nowRight ? "end" : "start"}
          className="fill-muted-foreground text-[11px]"
        >
          {asOfLabel}
        </text>
        {lines.map((l) => {
          const drawn = l.values.flatMap((v, i) => (v === null ? [] : [[xOf(l, i), y(v)] as const]));
          if (drawn.length === 0) return null;
          const [ex, ey] = drawn[drawn.length - 1];
          return (
            <g key={l.tone}>
              <polyline
                points={drawn.map(([px, py]) => `${px},${py}`).join(" ")}
                fill="none"
                strokeWidth={2}
                strokeLinejoin="round"
                strokeLinecap="round"
                className={TONES[l.tone].line}
              />
              <circle cx={ex} cy={ey} r={4} strokeWidth={2} className={cn(TONES[l.tone].dot, "stroke-card")} />
            </g>
          );
        })}
        {hover !== null ? (
          <g>
            <line
              x1={xs[hover]}
              x2={xs[hover]}
              y1={PAD.top}
              y2={H - PAD.bottom}
              strokeWidth={1}
              className="stroke-muted-foreground"
            />
            {lines.map((l) => {
              const v = l.values[hover];
              return v === null ? null : (
                <circle
                  key={l.tone}
                  cx={xOf(l, hover)}
                  cy={y(v)}
                  r={4}
                  strokeWidth={2}
                  className={cn(TONES[l.tone].dot, "stroke-card")}
                />
              );
            })}
          </g>
        ) : null}
      </svg>
      {hover !== null ? (
        <div
          className="pointer-events-none absolute top-1 z-10 rounded-lg border border-border bg-card px-3 py-2 text-xs shadow-sm"
          style={xs[hover] > width / 2 ? { right: width - xs[hover] + 8 } : { left: xs[hover] + 8 }}
        >
          <p className="mb-1 text-muted-foreground">{periodLabel(points[hover])}</p>
          {lines.map((l) => {
            const v = l.values[hover];
            return (
              <p key={l.tone} className="flex items-center gap-2">
                <span aria-hidden className={cn("h-0.5 w-3 rounded-full", TONES[l.tone].key)} />
                <span className="font-semibold tabular-nums">{v === null ? "—" : valueFormat(v)}</span>
                <span className="text-muted-foreground">{l.label}</span>
              </p>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

/**
 * The S curves of the Planejamento tab (spec etapa 2 §3): physical (planned × actual, %) and, when some activity has a
 * value and the member may see values, financial (planned × measured, and paid with the finance screen, R$). Two
 * charts, never two axes on one. The amounts only arrive when allowed: the query drops them (spec §4). `closed` = a
 * DONE or ARCHIVED obra, whose curve stops at its end ("Fim" instead of "Hoje").
 */
export function ObraCurves({ curve, closed }: { curve: SCurveResult; closed: boolean }) {
  const t = useTranslations("obras.curve");
  const format = useFormatter();
  if (curve === null) return null;
  if ("tooLong" in curve) {
    return <p className="rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground">{t("tooLong")}</p>;
  }
  const pct = (v: number) => `${format.number(v, { maximumFractionDigits: 1 })}%`;
  const money = (v: number | null) => (v === null ? "—" : formatBRL(v));
  const period = (p: SCurvePoint) =>
    curve.step === "week"
      ? t("period", { from: formatDay(p.from), to: formatDay(p.day) })
      : `${p.day.slice(5, 7)}/${p.day.slice(0, 4)}`;
  const range = { from: formatDay(curve.points[0].from), to: formatDay(curve.points[curve.points.length - 1].day) };
  const asOfLabel = t(closed ? "end" : "today");

  const physical: Line[] = [
    { tone: "planned", label: t("planned"), values: curve.points.map((p) => p.planned), realized: false },
    { tone: "actual", label: t("actual"), values: curve.points.map((p) => p.actual), realized: true },
  ];
  const financial: Line[] = curve.financial
    ? [
        { tone: "planned", label: t("plannedValue"), values: curve.points.map((p) => p.plannedValue), realized: false },
        { tone: "actual", label: t("measured"), values: curve.points.map((p) => p.measuredValue), realized: true },
        ...(curve.paid
          ? [{ tone: "paid" as const, label: t("paid"), values: curve.points.map((p) => p.paidValue), realized: true }]
          : []),
      ]
    : [];
  const top = niceMax(Math.max(0, ...financial.flatMap((l) => l.values.filter((v): v is number => v !== null))));
  // Orçamentos §5.1: the value of undated items stays out of both curves; in the financial section when there is one,
  // otherwise under the physical "Previsto hoje". 0 without permission (withoutValues).
  const undated =
    curve.undatedValue > 0 ? (
      <p className="text-xs text-muted-foreground">{t("undatedValue", { value: formatBRL(curve.undatedValue) })}</p>
    ) : null;

  return (
    <div className="flex flex-col gap-4">
      <section aria-labelledby="curve-physical" className="flex flex-col gap-2 rounded-xl border border-border bg-card p-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="curve-physical" className="text-sm font-semibold">
            {t("physicalTitle")}
          </h2>
          <p className="text-xs text-muted-foreground">{t("now", curve.now)}</p>
        </div>
        {curve.financial ? null : undated}
        <Legend lines={physical} />
        <LineChart
          points={curve.points}
          lines={physical}
          max={100}
          tickFormat={(v) => `${Math.round(v)}%`}
          valueFormat={pct}
          asOf={curve.asOf}
          asOfLabel={asOfLabel}
          step={curve.step}
          label={t("chartLabel", { title: t("physicalTitle"), ...range })}
          periodLabel={period}
        />
      </section>
      {curve.financial ? (
        <section aria-labelledby="curve-financial" className="flex flex-col gap-2 rounded-xl border border-border bg-card p-4">
          <h2 id="curve-financial" className="text-sm font-semibold">
            {t("financialTitle")}
          </h2>
          {curve.withoutBudget > 0 ? (
            <p className="text-xs text-muted-foreground">{t("withoutBudget", { n: curve.withoutBudget })}</p>
          ) : null}
          {undated}
          <Legend lines={financial} />
          <LineChart
            points={curve.points}
            lines={financial}
            max={top}
            tickFormat={(v) => brlCompact.format(v)}
            valueFormat={formatBRL}
            asOf={curve.asOf}
            asOfLabel={asOfLabel}
            step={curve.step}
            label={t("chartLabel", { title: t("financialTitle"), ...range })}
            periodLabel={period}
          />
        </section>
      ) : null}
      <details className="rounded-xl border border-border bg-card p-4">
        <summary className="cursor-pointer text-sm font-medium max-md:min-h-11">{t("table")}</summary>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-xs tabular-nums">
            <thead>
              <tr className="text-left text-muted-foreground">
                <th scope="col" className="py-1 pr-3 font-medium">
                  {t(curve.step)}
                </th>
                <th scope="col" className="py-1 pr-3 text-right font-medium">
                  {t("planned")}
                </th>
                <th scope="col" className="py-1 pr-3 text-right font-medium">
                  {t("actual")}
                </th>
                {curve.financial ? (
                  <>
                    <th scope="col" className="py-1 pr-3 text-right font-medium">
                      {t("plannedValue")}
                    </th>
                    <th scope="col" className="py-1 pr-3 text-right font-medium">
                      {t("measured")}
                    </th>
                    {curve.paid ? (
                      <th scope="col" className="py-1 pr-3 text-right font-medium">
                        {t("paid")}
                      </th>
                    ) : null}
                  </>
                ) : null}
              </tr>
            </thead>
            <tbody>
              {curve.points.map((p) => (
                <tr key={p.day} data-day={p.day} className="border-t border-border">
                  <th scope="row" className="py-1 pr-3 text-left font-normal">
                    {period(p)}
                  </th>
                  <td className="py-1 pr-3 text-right">{pct(p.planned)}</td>
                  <td className="py-1 pr-3 text-right">{p.actual === null ? "—" : pct(p.actual)}</td>
                  {curve.financial ? (
                    <>
                      <td className="py-1 pr-3 text-right">{money(p.plannedValue)}</td>
                      <td className="py-1 pr-3 text-right">{money(p.measuredValue)}</td>
                      {curve.paid ? <td className="py-1 pr-3 text-right">{money(p.paidValue)}</td> : null}
                    </>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}
