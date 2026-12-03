/**
 * The options of a link select with the current value always among them. A <select defaultValue=X> without an
 * option X falls back to the first option ("—", value ""), and saving would clear a link the screen never showed
 * (a task of a won opportunity, when the list brings only open ones; the 1001st contact of a list cut at 1000).
 * Returns `options` itself when there is no current value or it is already listed; else the current one first.
 */
export function withCurrentOption<T extends { id: string }>(options: T[], current: T | null): T[] {
  if (!current?.id || options.some((o) => o.id === current.id)) return options;
  return [current, ...options];
}
