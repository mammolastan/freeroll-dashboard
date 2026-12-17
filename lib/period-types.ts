/** "season" -> "Season". Leagues can make up their own types, so there is no fixed list. */
export const periodTypeLabel = (type: string) => type.charAt(0).toUpperCase() + type.slice(1);

/** Seasons grouped by type for picking by hand: monthly, quarterly, then every other type. */
export function groupPeriodsByType<T>(periods: T[], typeOf: (period: T) => string) {
  const groups = new Map<string, T[]>([
    ["monthly", []],
    ["quarterly", []],
  ]);
  for (const period of periods) {
    const type = typeOf(period);
    groups.set(type, [...(groups.get(type) ?? []), period]);
  }
  return [...groups]
    .filter(([, members]) => members.length > 0)
    .map(([type, members]) => ({ type, label: periodTypeLabel(type), periods: members }));
}
