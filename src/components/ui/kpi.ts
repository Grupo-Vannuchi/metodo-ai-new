/**
 * The KPI value recipe (Painel, PR #360). Put KPI_CARD on the card and KPI_VALUE[size] on its value.
 * - The card is a size container: the value sizes by the card's own width (cqi), and a long value can't widen its
 *   grid track (that is what made the page scroll sideways).
 * - The value keeps today's font as its ceiling and shrinks in a narrow card, down to a floor.
 * - Past the floor it wraps inside the card: formatBRL's space after "R$" is non-breaking, so without overflow-wrap a
 *   long value would leave the card. Money is never clipped and never gets an ellipsis.
 * The weight, margin and color stay with each screen. Tailwind reads these class names from this file.
 */
export const KPI_CARD = "@container";

export const KPI_VALUE = {
  /** text-2xl values, cards 4 per row: 24 px when it fits, down to 18 px. */
  "2xl": "text-[length:clamp(1.125rem,9.5cqi,1.5rem)] leading-snug tabular-nums [overflow-wrap:anywhere]",
  /** text-xl values: 20 px when it fits, down to 16 px; 12cqi keeps "R$ 1.234.567,89" in semibold on one line. */
  xl: "text-[length:clamp(1rem,12cqi,1.25rem)] leading-snug tabular-nums [overflow-wrap:anywhere]",
  /** text-lg values, mini cards 3 per row: 18 px when it fits, down to 14 px. */
  lg: "text-[length:clamp(0.875rem,12cqi,1.125rem)] leading-snug tabular-nums [overflow-wrap:anywhere]",
} as const;
