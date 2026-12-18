import { prisma } from '@/lib/prisma';
import { availableToLeague } from '@/lib/blind-schedules';
import type { McpLeague } from '@/lib/mcp/config';
import { valueText } from '@/lib/mcp/setting-changes';
import { BADGE_AWARD_KIND } from '@/lib/services/badges';
import { listChanges, LoggedChange } from '@/lib/services/change-log';
import { SETTINGS_CATALOG } from '@/types/settings-catalog';

export const RECENT_CHANGES_PAGE = 20;

/** The kinds of change that are rows in a table: what to call one and how to show its fields. */
const RECORD_KINDS: Record<string, { noun: string; fields: [string, string][] }> = {
  venue: {
    noun: 'Venue',
    fields: [
      ['name', 'Name'],
      ['address', 'Address'],
      ['notes', 'Notes'],
      ['latitude', 'Latitude'],
      ['longitude', 'Longitude'],
      ['checkinRadiusMeters', 'Check-in radius (meters)'],
      ['active', 'Active'],
    ],
  },
  season: {
    noun: 'Season',
    fields: [
      ['name', 'Name'],
      ['type', 'Type'],
      ['startDate', 'Start'],
      ['endDate', 'End'],
      ['active', 'Active'],
    ],
  },
  blind_schedule: {
    noun: 'Blind schedule',
    fields: [
      ['name', 'Name'],
      ['description', 'Description'],
      ['levels', 'Levels'],
      ['selfCheckInClosesAfterLevel', 'Self check-in closes after level'],
      ['active', 'Available'],
    ],
  },
  bonus_trigger: {
    noun: 'Bonus trigger',
    fields: [
      ['name', 'Name'],
      ['points', 'Points'],
      ['description', 'Description'],
      ['icon', 'Icon'],
      ['active', 'On'],
    ],
  },
};

/** Addresses and notes can be private: the log says they changed, not what they say. */
const PRIVATE_FIELDS = new Set(['address', 'notes']);

function fieldText(key: string, value: unknown): string {
  if (value === null || value === undefined || value === '') return 'none';
  if (PRIVATE_FIELDS.has(key)) return '(set, not shown)';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (key === 'levels') return Array.isArray(value) ? `${value.length} levels` : 'levels';
  return typeof value === 'string' ? `"${value}"` : JSON.stringify(value);
}

type Record_ = Record<string, unknown> | null;

/** One changed row of a table, as the owner would say it. */
export function describeRecordChange(kind: string, before: Record_, after: Record_) {
  const { noun, fields } = RECORD_KINDS[kind];
  const name = String((after ?? before)?.name ?? '');
  const shown = (record: Record<string, unknown>, keys: [string, string][]) =>
    keys.map(([key, label]) => `${label}: ${fieldText(key, record[key])}`).join('; ');
  if (!before) return { label: `${noun} "${name}"`, before: '(did not exist)', after: shown(after!, fields) };
  if (!after) return { label: `${noun} "${name}"`, before: shown(before, fields), after: '(deleted)' };
  const changed = fields.filter(([key]) => JSON.stringify(before[key]) !== JSON.stringify(after[key]));
  const differs = changed.length ? changed : fields.slice(0, 1);
  const builtIn = kind === 'bonus_trigger' && before.builtIn && !after.builtIn ? ' (the league now has its own copy of the built-in one)' : '';
  const reset = kind === 'bonus_trigger' && !before.builtIn && after.builtIn ? ' (back to the built-in one)' : '';
  // A private value replaced by another: say that it changed
  const afterText = differs
    .map(([key, label]) =>
      PRIVATE_FIELDS.has(key) && before[key] && after[key]
        ? `${label}: changed (not shown)`
        : `${label}: ${fieldText(key, after[key])}`
    )
    .join('; ');
  return {
    label: `${noun} "${String(before.name)}"${builtIn}${reset}`,
    before: shown(before, differs),
    after: afterText,
  };
}

const labels = new Map(
  SETTINGS_CATALOG.map(({ key, meaning }) => [key, meaning.status === 'working' ? meaning.label : key])
);

/** A badge awarded (no value before) or removed (none after). A removed one's note is never shown. */
const awardIn = ({ before, after }: LoggedChange) =>
  (after ?? before) as { playerUid: string; badge: string; earnedOn: string };
const badgePlayer = (change: LoggedChange) => (change.kind === BADGE_AWARD_KIND ? [awardIn(change).playerUid] : []);

function describe(change: LoggedChange, scheduleNames: Map<number, string>, playerName: (uid: string) => string) {
  if (change.kind === BADGE_AWARD_KIND) {
    const { playerUid, badge, earnedOn } = awardIn(change);
    const earned = `Earned on ${earnedOn}`;
    const removed = change.after === null;
    return {
      what: change.kind,
      label: `Badge "${badge}" ${removed ? 'removed from' : 'awarded to'} ${playerName(playerUid)}`,
      before: removed ? earned : '(not awarded)',
      after: removed ? '(removed)' : earned,
    };
  }
  if (change.kind in RECORD_KINDS) {
    return { what: change.kind, ...describeRecordChange(change.kind, change.before as Record_, change.after as Record_) };
  }
  if (change.kind === 'season_order') {
    const order = (value: unknown) => (Array.isArray(value) ? value.map((name) => `"${name}"`).join(', ') : 'none');
    return { what: change.kind, label: 'Order of seasons', before: order(change.before), after: order(change.after) };
  }
  return {
    what: 'setting',
    setting: change.target,
    label: labels.get(change.target) ?? change.target,
    before: valueText(change.target, change.before, scheduleNames),
    after: valueText(change.target, change.after, scheduleNames),
  };
}

/**
 * The league change log for the assistant, newest first: when, who (by name),
 * from where, and each setting's value before and after. Only names are read
 * about people, never contact details.
 */
export async function listRecentChanges(league: McpLeague, offset: number, limit = RECENT_CHANGES_PAGE) {
  const { changes, total } = await listChanges(league.id, { limit, offset });

  const uids = [...new Set(changes.flatMap((change) => [change.playerUid, ...badgePlayer(change)]))];
  const [people, schedules] = await Promise.all([
    prisma.players_v2.findMany({
      where: { uid: { in: uids } },
      select: { uid: true, first_name: true, last_name: true },
    }),
    prisma.blindSchedule.findMany({ where: availableToLeague(league.id), select: { id: true, name: true } }),
  ]);
  const names = new Map(
    people.map((p) => [p.uid, [p.first_name, p.last_name].filter(Boolean).join(' ') || 'a player without a name'])
  );
  const playerName = (uid: string) => names.get(uid) ?? 'a former player';
  const scheduleNames = new Map(schedules.map((s) => [s.id, s.name]));

  return {
    total,
    changes: changes.map((change) => ({
      when: change.at.toISOString(),
      changeId: change.changeId,
      who: playerName(change.playerUid),
      where: change.source === 'assistant' ? `through ${change.clientName ?? 'an assistant'}` : 'on the admin pages',
      ...describe(change, scheduleNames, playerName),
    })),
    ...(offset + changes.length < total && { nextOffset: offset + changes.length }),
    note: 'Changes made since the change log started. Rows with the same changeId were saved together. Times are UTC.',
  };
}
