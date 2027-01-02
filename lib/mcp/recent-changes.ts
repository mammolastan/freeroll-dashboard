import { prisma } from '@/lib/prisma';
import { availableToLeague } from '@/lib/blind-schedules';
import type { McpLeague } from '@/lib/mcp/config';
import { valueText } from '@/lib/mcp/setting-changes';
import { BADGE_AWARD_KIND } from '@/lib/services/badges';
import { listChanges, LoggedChange } from '@/lib/services/change-log';
import { GAME_BONUS_KIND, LoggedBonus, takenBack } from '@/lib/services/game-bonuses';
import { GAME_SEASONS_KIND } from '@/lib/services/game-seasons';
import { LoggedMerge, PLAYER_MERGE_KIND } from '@/lib/services/player-merge';
import { ONBOARDING_KIND, SectionAnswer } from '@/lib/services/onboarding';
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
/** Bonus points given (no value before) or taken back (none after). Named only when they are few. */
const bonusIn = ({ before, after }: LoggedChange) => (after ?? before) as LoggedBonus;
const NAMED_PLAYERS = 5;
const playersIn = (change: LoggedChange) => {
  if (change.kind === BADGE_AWARD_KIND) return [awardIn(change).playerUid];
  if (change.kind !== GAME_BONUS_KIND) return [];
  const { players } = bonusIn(change);
  return players.length <= NAMED_PLAYERS ? players : [];
};

function describe(change: LoggedChange, scheduleNames: Map<number, string>, playerName: (uid: string) => string) {
  if (change.kind === PLAYER_MERGE_KIND) {
    const { kept, merged } = (change.after ?? change.before) as LoggedMerge;
    const undone = change.after === null;
    const [two, one] = ['two players', `one player, ${kept.name}`];
    return {
      what: change.kind,
      label: undone
        ? `Merge undone: ${merged.name} is separate from ${kept.name} again`
        : `${merged.name} merged into ${kept.name}`,
      before: undone ? one : two,
      after: undone ? two : one,
    };
  }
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
  if (change.kind === GAME_BONUS_KIND) {
    const { game, points, players } = bonusIn(change);
    const back = change.after === null;
    const who = players.length <= NAMED_PLAYERS ? players.map(playerName).join(', ') : `${players.length} players`;
    const has = `${points} bonus point${points === 1 ? '' : 's'}${players.length === 1 ? '' : ' each'}`;
    return {
      what: change.kind,
      label: `Bonus points ${back ? 'taken back from' : 'given to'} ${who} in the game of ${game}`,
      before: back ? has : '(not given)',
      after: back ? '(taken back)' : has,
    };
  }
  if (change.kind in RECORD_KINDS) {
    return { what: change.kind, ...describeRecordChange(change.kind, change.before as Record_, change.after as Record_) };
  }
  if (change.kind === GAME_SEASONS_KIND) {
    type Game = { date: string; venue: string; seasons: string[] };
    const [before, after] = [change.before as Game, change.after as Game];
    const seasons = (game: Game) => game.seasons.map((name) => `"${name}"`).join(', ') || 'no season';
    return {
      what: change.kind,
      label: `Seasons of the game of ${after.date} at ${after.venue}`,
      before: seasons(before),
      after: seasons(after),
    };
  }
  if (change.kind === ONBOARDING_KIND) {
    const words: Record<SectionAnswer, string> = {
      done: 'finished',
      defaults: 'standard settings kept',
      skipped: 'left for later',
      open: 'not finished',
    };
    return {
      what: change.kind,
      label: `First setup, section "${change.target.replace(/_/g, ' ')}"`,
      before: words[change.before as SectionAnswer],
      after: words[change.after as SectionAnswer],
    };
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

  const uids = [...new Set(changes.flatMap((change) => [change.playerUid, ...playersIn(change)]))];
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
  // Players who were merged into another one since: their row is gone, their name is in the merge
  const gone = uids.filter((uid) => uid && !names.has(uid));
  const mergeIds = changes.filter((c) => c.kind === PLAYER_MERGE_KIND && c.after !== null).map((c) => c.target);
  const merges = await prisma.mcpPlayerMerge.findMany({
    where: { league_id: league.id, OR: [{ merged_uid: { in: gone } }, { id: { in: mergeIds } }] },
    // Never restore_record, which is private
    select: { id: true, merged_uid: true, merged_name: true, kept_name: true, undone_at: true, undo_until: true },
    orderBy: { created_at: 'asc' },
  });
  for (const merge of merges) {
    if (merge.undone_at === null && gone.includes(merge.merged_uid)) {
      names.set(merge.merged_uid, `${merge.merged_name} (since merged into ${merge.kept_name})`);
    }
  }
  const mergeById = new Map(merges.map((merge) => [merge.id, merge]));
  const bonusesTakenBack = changes.some((c) => c.kind === GAME_BONUS_KIND) ? await takenBack(league.id) : new Set<string>();
  const undoOf = (change: LoggedChange) => {
    if (change.kind === GAME_BONUS_KIND && change.after !== null) {
      return { undo: bonusesTakenBack.has(change.changeId) ? 'already taken back' : 'possible (propose_bonus_points_undo)' };
    }
    const merge = change.kind === PLAYER_MERGE_KIND && change.after !== null && mergeById.get(change.target);
    if (!merge) return {};
    return {
      mergeId: merge.id,
      undo: merge.undone_at
        ? 'already undone'
        : merge.undo_until > new Date()
          ? `possible until ${merge.undo_until.toISOString().slice(0, 10)} (propose_merge_undo)`
          : 'no longer possible',
    };
  };
  const playerName = (uid: string) => names.get(uid) ?? 'a former player';
  const scheduleNames = new Map(schedules.map((s) => [s.id, s.name]));

  return {
    total,
    changes: changes.map((change) => ({
      when: change.at.toISOString(),
      changeId: change.changeId,
      who: change.source === 'automatic' ? 'nobody, the site did it' : playerName(change.playerUid),
      where:
        change.source === 'assistant'
          ? `through ${change.clientName ?? 'an assistant'}`
          : change.source === 'automatic'
            ? 'automatically, from the badge rules'
            : 'on the admin pages',
      ...describe(change, scheduleNames, playerName),
      ...undoOf(change),
    })),
    ...(offset + changes.length < total && { nextOffset: offset + changes.length }),
    note: 'Changes made since the change log started. Rows with the same changeId were saved together. Times are UTC.',
  };
}
