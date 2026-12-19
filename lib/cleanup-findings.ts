import type { CheckFindings, CheckName } from '@/lib/mcp/hygiene';

/**
 * The cleanup report as a person reads it, in the weekly email and on the admin
 * dashboard: a count and a few words per finding. No player names: for players
 * who may be the same person only the number of pairs is kept.
 */

export interface StoredFinding {
  check: CheckName;
  severity: 'medium' | 'low';
  count: number;
  /** One line per example, such as "2026-12-03, Aces Bar: missing Q4 2026". */
  examples: string[];
}

const n = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

/** What to say about each check, and the admin page where the owner can act on it. */
export const FINDING_TEXT: Record<CheckName, { says: (count: number) => string; whatToDo: string }> = {
  missing_season_tags: {
    says: (c) => `${n(c, 'game')} missing a season`,
    whatToDo: 'They are left out of the rankings. Open each game by its date and tick the season, unless you left it out on purpose.',
  },
  wrong_season_tags: {
    says: (c) => `${n(c, 'game')} in the wrong season`,
    whatToDo: "The game's date is outside its season. Correct the date or tick the right season.",
  },
  season_calendar_gaps: {
    says: (c) => `${n(c, 'gap or overlap', 'gaps or overlaps')} in the season calendar`,
    whatToDo: 'Add the missing season, or change the dates so the seasons follow each other.',
  },
  season_ending_soon: {
    says: (c) => `${n(c, 'season')} ending soon with no next one`,
    whatToDo: 'Create the next season before its first game.',
  },
  stuck_tournaments: {
    says: (c) => `${n(c, 'tournament')} not finalized`,
    whatToDo: 'Points are missing until it is finalized. Finish it, or delete it if it was never played.',
  },
  incomplete_results: {
    says: (c) => `${n(c, 'game')} with incomplete results`,
    whatToDo: 'A place is missing, shared or skipped. Reopen the game in tournament entry if the result is clearly wrong.',
  },
  venue_data: {
    says: (c) => `${n(c, 'venue')} to check`,
    whatToDo: 'Switch off venues you left, set missing locations, and pick the venue from the list for unfinished tournaments.',
  },
  duplicate_players: {
    says: (c) => `${n(c, 'pair')} of players who may be the same person`,
    whatToDo: 'Compare them on the Members page. The AI assistant can show and merge them, if your league has it.',
  },
  unused_bonus_triggers: {
    says: (c) => `${n(c, 'bonus trigger')} never used`,
    whatToDo: 'Switch off the ones you do not need, so directors see fewer buttons.',
  },
};

/* eslint-disable @typescript-eslint/no-explicit-any -- each check has its own kind of example */
const names = (seasons: { name: string }[]) => seasons.map((season) => season.name).join(', ');
const game = (e: any) => `${e.date}, ${e.venue ?? 'no venue'}${e.title ? ` (${e.title})` : ''}`;
const EXAMPLE: Record<CheckName, ((example: any) => string) | null> = {
  missing_season_tags: (e) => `${game(e)}: missing ${names(e.missingSeasons)}`,
  wrong_season_tags: (e) => `${game(e)}: in ${names(e.wrongSeasons)}`,
  season_calendar_gaps: (e) =>
    e.kind === 'overlap'
      ? `${e.type}: ${e.seasons[0].name} and ${e.seasons[1].name} overlap`
      : `${e.type}: no season from ${e.from}${e.until ? ` to ${e.until}` : ''}`,
  season_ending_soon: (e) => `${e.name} ends on ${e.endDate}`,
  stuck_tournaments: (e) => `${game(e)}: ${e.problem}`,
  incomplete_results: (e) => `${game(e)}: ${e.problem}`,
  venue_data: (e) => `${e.venue}: ${e.problem}`,
  // Names of players are never stored
  duplicate_players: null,
  unused_bonus_triggers: (e) => e.name,
};
/* eslint-enable @typescript-eslint/no-explicit-any */

/** What to store of a run of the checks: only what was found, medium first. */
export function toStoredFindings({ results }: CheckFindings): StoredFinding[] {
  const found = results.flatMap(({ check, found }) => {
    if (!found) return [];
    const line = EXAMPLE[check];
    return [{ check, severity: found.severity, count: found.count, examples: line ? found.examples.map(line) : [] }];
  });
  return [...found.filter((f) => f.severity === 'medium'), ...found.filter((f) => f.severity !== 'medium')];
}
