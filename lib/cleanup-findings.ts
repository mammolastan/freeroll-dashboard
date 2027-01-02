import type { CheckFindings, CheckName } from '@/lib/mcp/hygiene';
import { isDismissed } from '@/lib/services/cleanup-dismissals';

/**
 * The cleanup report as a person reads it, in the weekly email and on the admin
 * dashboard: a count and a few words per finding. No player names: for players
 * who may be the same person only the pairs' ids are kept.
 */

/** As many lines as the dashboard shows per finding. */
const SHOWN = 10;

interface StoredItem {
  /** See FoundItem in lib/mcp/hygiene.ts. */
  key: string;
  severity: 'medium' | 'low';
  /** Missing for players, and beyond the first hundred. */
  line?: string;
}

export interface StoredFinding {
  check: CheckName;
  severity: 'medium' | 'low';
  count: number;
  /** One line per example, such as "2026-12-03, Aces Bar: missing Q4 2026". */
  examples: string[];
  /** Everything found, dismissed or not. Missing in checks from before January 2027. */
  items?: StoredItem[];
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
    // The dashboard says more: it depends on who is looking (lib/services/cleanup-dashboard.ts)
    whatToDo: 'If two players are one person, they can only be merged through the AI Assistant.',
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
    const items = found.items.map(({ key, severity }, i) => ({
      key,
      severity,
      ...(line && i < found.examples.length && { line: line(found.examples[i]) }),
    }));
    return [summarize(check, items)];
  });
  return mediumFirst(found);
}

const mediumFirst = (findings: StoredFinding[]) => [
  ...findings.filter((f) => f.severity === 'medium'),
  ...findings.filter((f) => f.severity !== 'medium'),
];

const summarize = (check: CheckName, items: StoredItem[]): StoredFinding => ({
  check,
  severity: items.some((item) => item.severity === 'medium') ? 'medium' : 'low',
  count: items.length,
  examples: items.flatMap((item) => item.line ?? []).slice(0, SHOWN),
  items,
});

/** Separates what still needs attention from what an owner dismissed. */
export function splitDismissed(findings: StoredFinding[], dismissed: Set<string> | null) {
  const open: StoredFinding[] = [];
  const hidden: StoredFinding[] = [];
  for (const finding of findings) {
    const { check, items } = finding;
    const out = items?.filter((item) => isDismissed(dismissed, check, item.key)) ?? [];
    if (!items || out.length === 0) {
      open.push(finding);
      continue;
    }
    hidden.push(summarize(check, out));
    const left = items.filter((item) => !out.includes(item));
    if (left.length > 0) open.push(summarize(check, left));
  }
  return { open: mediumFirst(open), dismissed: hidden };
}
