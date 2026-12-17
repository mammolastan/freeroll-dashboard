/** What merging needs to know about a row of bonus_trigger_types. */
interface TriggerRow {
  league_id: number | null;
  name: string;
}

const nameOf = (trigger: TriggerRow) => trigger.name.toLowerCase();

/**
 * Combines a league's own triggers with the system ones (league_id = null). A
 * league that edits a system trigger gets its own copy with the same name, which
 * then replaces the system one. Sorted by name.
 */
export function mergeBonusTriggers<T extends TriggerRow>(rows: T[], leagueId: number) {
  const own = rows.filter((row) => row.league_id === leagueId);
  const system = rows.filter((row) => row.league_id === null);
  const ownNames = new Set(own.map(nameOf));
  const systemNames = new Set(system.map(nameOf));

  return [
    ...own.map((trigger) => ({
      trigger,
      isSystemDefault: systemNames.has(nameOf(trigger)), // based on a system trigger
      isOverride: systemNames.has(nameOf(trigger)), // and customized by this league
    })),
    ...system
      .filter((trigger) => !ownNames.has(nameOf(trigger)))
      .map((trigger) => ({ trigger, isSystemDefault: true, isOverride: false })),
  ].sort((a, b) => a.trigger.name.localeCompare(b.trigger.name));
}
