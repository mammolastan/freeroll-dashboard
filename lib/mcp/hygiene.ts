import { createHash } from 'node:crypto';
import { mergeBonusTriggers } from '@/lib/bonus-triggers';
import { getLeagueConfig } from '@/lib/league-config';
import { adminPageLink } from '@/lib/mcp/admin-pages';
import type { McpLeague } from '@/lib/mcp/config';
import { DUPLICATE_REASONS, findDuplicatePlayers } from '@/lib/mcp/players';
import { prisma } from '@/lib/prisma';
import { isDismissed, loadDismissals } from '@/lib/services/cleanup-dismissals';
import type { AdminPage } from '@/types/settings-catalog';

/**
 * The cleanup report: checks that find league data that has drifted, such as a
 * game missing its season. It only reads. Every query is limited to one league
 * and names its fields. Findings name games, seasons, venues and setup, never a
 * player: no names, contact details or results of a person.
 */

export const CHECK_NAMES = [
  'missing_season_tags',
  'wrong_season_tags',
  'season_calendar_gaps',
  'season_ending_soon',
  'stuck_tournaments',
  'incomplete_results',
  'venue_data',
  'unused_bonus_triggers',
  'duplicate_players',
] as const;
export type CheckName = (typeof CHECK_NAMES)[number];

/** Thresholds, calibrated against real leagues in December 2026. */
export const LIMITS = {
  examples: 10,
  /** The weekly check describes more, so that others take the place of dismissed ones. */
  storedExamples: 100,
  /** Season gaps are looked for this far ahead. */
  calendarDays: 28,
  /** A season ending this soon with nothing after it is flagged. */
  endingSoonDays: 14,
  /** A draft is stuck this many days after its date. */
  stuckAfterDays: 2,
  /** Older results come from before the current tournament tool and recorded ties on purpose. */
  resultsDays: 365,
  /** An active venue without a game for this long is flagged, unless it is this new. */
  quietVenueDays: 60,
  /** A bonus trigger is only "never used" once it has existed this long. */
  newTriggerDays: 30,
  /** A season type ended this recently still counts as one the league uses. */
  typeInUseDays: 60,
} as const;

/** Played at no venue: an old way of storing bonus points. Not a real game. */
const BONUS_VENUE = 'bonus';

/** How urgent a finding is. Where the fix is made is a separate matter. */
type Severity = 'medium' | 'low';

interface Context {
  league: McpLeague;
  /** Today in the league's time zone, as a UTC midnight like the stored dates. */
  today: Date;
  bonusPointsEnabled: boolean;
  seasons: Season[];
}

interface Season {
  id: number;
  name: string;
  period_type: string;
  start_date: Date;
  end_date: Date;
  is_active: boolean;
}

/** One thing a check found. */
export interface FoundItem {
  /**
   * Says which problem this is, the same in every run, so that an owner can dismiss
   * it. It changes when the problem does: then it is reported again.
   */
  key: string;
  severity: Severity;
}

interface Listing {
  items: FoundItem[];
  /** One example for each of these items, in the same order. */
  describe: (items: FoundItem[]) => Promise<object[]>;
}

export interface Found {
  severity: Severity;
  count: number;
  items: FoundItem[];
  /** The first items, described. */
  examples: object[];
}

interface Check {
  title: string;
  whatItLooksFor: string;
  suggestedFix: string;
  page: AdminPage;
  /** Everything it found, or null. */
  run: (context: Context) => Promise<Listing | null>;
}

// ------------------------------------------------------------- helpers

/** Keys are stored in 100 characters; a longer one is replaced by its hash. */
const makeKey = (parts: (string | number)[]) => {
  const key = parts.join(':');
  return key.length <= 100 ? key : createHash('sha256').update(key).digest('hex');
};

/** What a check returns: each thing with its key, and how to describe some of them. */
function listing<T>(
  things: T[],
  keyOf: (thing: T) => (string | number)[],
  severity: Severity | ((thing: T) => Severity),
  describe: (things: T[]) => object[] | Promise<object[]>
): Listing | null {
  if (things.length === 0) return null;
  const byKey = new Map(things.map((thing) => [makeKey(keyOf(thing)), thing]));
  return {
    items: [...byKey].map(([key, thing]) => ({
      key,
      severity: typeof severity === 'string' ? severity : severity(thing),
    })),
    describe: async (items) => describe(items.map((item) => byKey.get(item.key)!)),
  };
}

const DAY = 24 * 60 * 60 * 1000;
/** Stored dates have no time, so the UTC day is the real day. */
const day = (date: Date) => date.toISOString().slice(0, 10);
const addDays = (date: Date, days: number) => new Date(date.getTime() + days * DAY);
const daysBetween = (from: Date, to: Date) => Math.round((to.getTime() - from.getTime()) / DAY);

export function todayIn(timezone: string): Date {
  let text: string;
  try {
    text = new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format(new Date());
  } catch {
    text = new Date().toISOString().slice(0, 10);
  }
  return new Date(`${text}T00:00:00Z`);
}

const seasonRef = (season: Season) => ({
  id: season.id,
  name: season.name,
  type: season.period_type,
  startDate: day(season.start_date),
  endDate: day(season.end_date),
});

/** Games named by id, date, venue and title: never the director or players. */
async function describeGames(league: McpLeague, ids: number[]) {
  const rows = await prisma.games.findMany({
    where: { league_id: league.id, id: { in: ids } },
    select: {
      id: true,
      date: true,
      title: true,
      tournament_draft_id: true,
      venues: { select: { name: true } },
    },
  });
  const byId = new Map(
    rows.map((row) => [
      row.id,
      {
        gameId: row.id,
        date: day(row.date),
        venue: row.venues.name,
        ...(row.title && { title: row.title.slice(0, 100) }),
        // Games finalized in tournament entry can be reopened there
        ...(row.tournament_draft_id !== null && { tournamentId: row.tournament_draft_id }),
      },
    ])
  );
  return ids.map((id) => byId.get(id) ?? { gameId: id });
}

const ids = (rows: { id: number | bigint }[]) => rows.map((row) => Number(row.id));

// ------------------------------------------------------------- the checks

const CHECKS: Record<CheckName, Check> = {
  missing_season_tags: {
    title: 'Games missing a season',
    whatItLooksFor:
      'Games dated inside an active season that do not belong to it. Every ranking, monthly ones too, only counts games that belong to its season, so these games are left out of it. A game can be left out on purpose, such as a charity game.',
    suggestedFix:
      "Show the owner the games by date and venue, with the season each is missing, and ask which ones should count: one may be left out on purpose. Then call propose_season_tag_fix for the chosen games only. The owner can also do it on the Tournaments page: search for the game's date, open the game, tick the missing season under Competition Periods and click Save Changes.",
    page: 'tournaments',
    async run({ league, seasons }) {
      const active = seasons.filter((season) => season.is_active);
      if (active.length === 0) return null;
      // Portable SQL (MySQL and the SQLite used in tests): column comparisons only
      const rows = await prisma.$queryRaw<{ game_id: number; period_id: number }[]>`
        SELECT g.id AS game_id, p.id AS period_id
        FROM games g
        JOIN competition_periods p
          ON p.league_id = g.league_id AND p.is_active = 1
         AND g.date >= p.start_date AND g.date <= p.end_date
        WHERE g.league_id = ${league.id}
          AND NOT EXISTS (
            SELECT 1 FROM game_periods gp WHERE gp.game_id = g.id AND gp.period_id = p.id
          )
        ORDER BY g.date DESC, g.id DESC`;
      if (rows.length === 0) return null;

      const byId = new Map(active.map((season) => [season.id, season]));
      const missing = new Map<number, Season[]>();
      for (const row of rows) {
        const season = byId.get(Number(row.period_id));
        if (season) missing.set(Number(row.game_id), [...(missing.get(Number(row.game_id)) ?? []), season]);
      }
      return listing(
        [...missing.keys()],
        (id) => ['game', id, ...missing.get(id)!.map((season) => season.id).sort((a, b) => a - b)],
        'medium',
        async (gameIds) =>
          (await describeGames(league, gameIds)).map((game) => ({
            ...game,
            missingSeasons: missing.get(game.gameId)!.map(({ id, name, period_type }) => ({
              id,
              name,
              type: period_type,
            })),
          }))
      );
    },
  },

  wrong_season_tags: {
    title: 'Games in the wrong season',
    whatItLooksFor:
      "Games that belong to a season whose dates don't include the game's date, usually because the game's date was changed later. Such a game counts in that season's rankings although it was played outside it.",
    suggestedFix:
      "On the Tournaments page, search for each game's date and open the game. If the date is right, untick the wrong season under Competition Periods and tick the right one. If the date is wrong, correct the date instead. Then click Save Changes. Only the owner can do this, on that page.",
    page: 'tournaments',
    async run({ league, seasons }) {
      const rows = await prisma.$queryRaw<{ game_id: number; period_id: number }[]>`
        SELECT gp.game_id, gp.period_id
        FROM game_periods gp
        JOIN games g ON g.id = gp.game_id
        JOIN competition_periods p ON p.id = gp.period_id
        WHERE g.league_id = ${league.id}
          AND (g.date < p.start_date OR g.date > p.end_date OR p.league_id <> g.league_id)
        ORDER BY g.date DESC, g.id DESC`;
      if (rows.length === 0) return null;

      const byId = new Map(seasons.map((season) => [season.id, season]));
      const wrong = new Map<number, number[]>();
      for (const row of rows) {
        const id = Number(row.game_id);
        wrong.set(id, [...(wrong.get(id) ?? []), Number(row.period_id)]);
      }
      return listing(
        [...wrong.keys()],
        (id) => ['game', id, ...[...wrong.get(id)!].sort((a, b) => a - b)],
        'medium',
        async (gameIds) =>
          (await describeGames(league, gameIds)).map((game) => ({
            ...game,
            // Seasons of another league are never named
            wrongSeasons: wrong.get(game.gameId)!.map((seasonId) => {
              const season = byId.get(seasonId);
              return season ? seasonRef(season) : { name: 'a season of another league' };
            }),
          }))
      );
    },
  },

  season_calendar_gaps: {
    title: 'Gaps and overlaps in the season calendar',
    whatItLooksFor: `For each type of season the league uses, days in the next ${LIMITS.calendarDays} days that no active season covers, and active seasons of one type whose dates overlap. Games played in a gap count in no season of that type; a game in an overlap counts in both. A season that simply ends soon is reported under "Seasons ending soon" instead.`,
    suggestedFix:
      'On the Seasons page, create the missing season (New Season), or edit the dates of overlapping seasons so they follow each other. The assistant can also propose the missing season (propose_next_seasons or propose_season_change) or new dates for the owner to confirm.',
    page: 'seasons',
    async run({ seasons, today }) {
      const horizon = addDays(today, LIMITS.calendarDays - 1);
      const recent = addDays(today, -LIMITS.typeInUseDays);
      const types = new Set(
        seasons.filter((s) => s.is_active || s.end_date >= recent).map((s) => s.period_type)
      );
      const problems: { key: (string | number)[]; example: object }[] = [];

      for (const type of [...types].sort()) {
        const active = seasons
          .filter((s) => s.is_active && s.period_type === type)
          .sort((a, b) => a.start_date.getTime() - b.start_date.getTime());

        // The first uncovered day from today, then where the gap ends
        let gapStart: Date | null = null;
        for (let d = today; d <= horizon; d = addDays(d, 1)) {
          if (!active.some((s) => s.start_date <= d && s.end_date >= d)) {
            gapStart = d;
            break;
          }
        }
        if (gapStart) {
          const endingSoon = endingSoonSeasons(seasons, today).some(
            (s) => s.period_type === type && day(addDays(s.end_date, 1)) === day(gapStart!)
          );
          if (!endingSoon) {
            const next = active.find((s) => s.start_date > gapStart!);
            // Named by the seasons around it: an open gap starts a day later every day
            const previous = seasons
              .filter((s) => s.period_type === type && s.end_date < gapStart!)
              .sort((a, b) => b.end_date.getTime() - a.end_date.getTime() || b.id - a.id)[0];
            problems.push({
              key: ['gap', type, previous?.id ?? 'none', next?.id ?? 'none'],
              example: {
                kind: 'gap',
                type,
                from: day(gapStart),
                ...(next ? { until: day(addDays(next.start_date, -1)), nextSeason: seasonRef(next) } : {}),
              },
            });
          }
        }

        for (let i = 0; i < active.length; i++) {
          for (let j = i + 1; j < active.length; j++) {
            const [a, b] = [active[i], active[j]];
            if (a.start_date <= b.end_date && b.start_date <= a.end_date) {
              problems.push({
                key: ['overlap', Math.min(a.id, b.id), Math.max(a.id, b.id)],
                example: { kind: 'overlap', type, seasons: [seasonRef(a), seasonRef(b)] },
              });
            }
          }
        }
      }
      return listing(problems, (p) => p.key, 'medium', (some) => some.map((p) => p.example));
    },
  },

  season_ending_soon: {
    title: 'Seasons ending soon',
    whatItLooksFor: `Active seasons that end within ${LIMITS.endingSoonDays} days when no later season of the same type exists. Games after the end date will count in no season of that type.`,
    suggestedFix:
      'Create the next season of the same type before its first game: the assistant can propose it with propose_next_seasons for the owner to confirm, or the owner clicks New Season on the Seasons page. The guide "How to start a new season" has the steps.',
    page: 'seasons',
    async run({ seasons, today }) {
      return listing(
        endingSoonSeasons(seasons, today),
        (season) => ['season', season.id, day(season.end_date)],
        'medium',
        (soon) => soon.map((season) => ({ ...seasonRef(season), daysLeft: daysBetween(today, season.end_date) }))
      );
    },
  },

  stuck_tournaments: {
    title: 'Unfinished tournaments',
    whatItLooksFor: `Tournaments in tournament entry that were never finalized ${LIMITS.stuckAfterDays} or more days after their date, so their results, points and season rankings are missing. Also tournaments marked finalized whose game is missing.`,
    suggestedFix:
      'Open the tournament in Tournament Entry. If it was played, finish recording the knockouts and finalize it. If it never happened, delete it there.',
    page: 'tournament-entry',
    async run({ league, today }) {
      const cutoff = addDays(today, -LIMITS.stuckAfterDays);
      const [open, orphans] = await Promise.all([
        prisma.tournamentDraft.findMany({
          where: {
            league_id: league.id,
            // "finalized" is no longer set by the app, but old drafts may still have it
            status: { in: ['in_progress', 'finalized'] },
            tournament_date: { lte: cutoff },
          },
          select: { id: true },
          orderBy: [{ tournament_date: 'desc' }, { id: 'desc' }],
        }),
        prisma.$queryRaw<{ id: number }[]>`
          SELECT d.id FROM tournament_drafts d
          WHERE d.league_id = ${league.id} AND d.status = 'integrated'
            AND NOT EXISTS (
              SELECT 1 FROM games g WHERE g.uid = d.game_uid AND g.league_id = d.league_id
            )
          ORDER BY d.tournament_date DESC, d.id DESC`,
      ]);
      const orphanIds = new Set(ids(orphans));
      return listing(
        [...orphanIds, ...ids(open)],
        (id) => ['draft', id, orphanIds.has(id) ? 'no-game' : 'open'],
        'medium',
        async (stuck) =>
          (await describeDrafts(league, stuck)).map((draft) => ({
            ...draft,
            problem: orphanIds.has(draft.tournamentId)
              ? 'Marked as finalized, but its game is missing. Contact Open Bar League support.'
              : 'Never finalized',
          }))
      );
    },
  },

  incomplete_results: {
    title: 'Games with incomplete results',
    whatItLooksFor: `Finalized games from the last ${LIMITS.resultsDays} days with no players, a player without a place, two players on the same place, or places that skip a number. Points follow the place, so these games can give the wrong points. Older games are not checked: results recorded before the current tournament tool often share places on purpose.`,
    suggestedFix:
      'If the example has a tournamentId, the game was finalized in Tournament Entry: open that tournament there, click Revert to Draft, correct the knockouts and finalize it again. This recalculates the whole game, so do it only when the result is clearly wrong. Places of other games cannot be edited on the site; Open Bar League support can correct them.',
    page: 'tournaments',
    async run({ league, today }) {
      const since = addDays(today, -LIMITS.resultsDays);
      const inWindow = { league_id: league.id, date: { gte: since }, venues: { name: { not: BONUS_VENUE } } };
      const [games, totals, shared] = await Promise.all([
        prisma.games.findMany({
          where: inWindow,
          select: { id: true },
          orderBy: [{ date: 'desc' }, { id: 'desc' }],
        }),
        prisma.appearances.groupBy({
          by: ['game_id'],
          where: { games: inWindow },
          _count: { _all: true, placement: true },
          _min: { placement: true },
          _max: { placement: true },
        }),
        prisma.appearances.groupBy({
          by: ['game_id', 'placement'],
          where: { games: inWindow, placement: { not: null } },
          _count: { _all: true },
          having: { placement: { _count: { gt: 1 } } },
        }),
      ]);

      const totalOf = new Map(totals.map((row) => [row.game_id, row]));
      const sharedOf = new Map<number, number[]>();
      for (const row of shared) {
        sharedOf.set(row.game_id, [...(sharedOf.get(row.game_id) ?? []), row.placement!].sort((a, b) => a - b));
      }

      const problems = new Map<number, { problem: string; serious: boolean }>();
      for (const { id } of games) {
        const total = totalOf.get(id);
        const places = sharedOf.get(id);
        if (!total) {
          problems.set(id, { problem: 'No players recorded', serious: true });
        } else if (total._count.placement < total._count._all) {
          const missing = total._count._all - total._count.placement;
          problems.set(id, { problem: `${missing} of ${total._count._all} players have no place`, serious: true });
        } else if (places) {
          problems.set(id, { problem: `Shared places: ${places.join(', ')}`, serious: true });
        } else if (total._min.placement !== 1 || total._max.placement !== total._count._all) {
          problems.set(id, {
            problem: `${total._count._all} players, but places run from ${total._min.placement} to ${total._max.placement}`,
            serious: false,
          });
        }
      }
      return listing(
        [...problems.keys()],
        (id) => ['game', id, problems.get(id)!.problem],
        (id) => (problems.get(id)!.serious ? 'medium' : 'low'),
        async (gameIds) =>
          (await describeGames(league, gameIds)).map((game) => ({ ...game, problem: problems.get(game.gameId)!.problem }))
      );
    },
  },

  venue_data: {
    title: 'Venue data',
    whatItLooksFor: `Unfinished tournaments whose venue was typed but is not one of the league's venues (they cannot be finalized), active venues without a game in ${LIMITS.quietVenueDays} days, and active venues without a location (their TV screen shows no weather).`,
    suggestedFix:
      'For a typed venue, open the tournament in Tournament Entry and pick the venue from the list. On the Venues page, switch Active off for venues you no longer play at (past results stay), and set the Venue Location of the others. The assistant can also propose a location (propose_venue_change) for the owner to confirm.',
    page: 'venues',
    async run({ league, today }) {
      const quietSince = addDays(today, -LIMITS.quietVenueDays);
      const [unlinked, venues, lastGames, upcoming] = await Promise.all([
        prisma.tournamentDraft.findMany({
          where: { league_id: league.id, status: 'in_progress', venue_id: null, venue: { not: '' } },
          select: { id: true },
          orderBy: [{ tournament_date: 'desc' }, { id: 'desc' }],
        }),
        prisma.venues.findMany({
          where: { league_id: league.id, is_active: true, name: { not: BONUS_VENUE } },
          select: { id: true, name: true, latitude: true, longitude: true, created: true },
          orderBy: [{ name: 'asc' }, { id: 'asc' }],
        }),
        prisma.games.groupBy({
          by: ['venue_id'],
          where: { league_id: league.id },
          _max: { date: true },
        }),
        prisma.tournamentDraft.findMany({
          where: { league_id: league.id, status: 'in_progress', venue_id: { not: null } },
          select: { venue_id: true },
          distinct: ['venue_id'],
        }),
      ]);
      const lastGame = new Map(lastGames.map((row) => [row.venue_id, row._max.date]));
      const hasUpcoming = new Set(upcoming.map((row) => row.venue_id));

      const problems: { key: (string | number)[]; severity: Severity; example: object }[] = (
        await describeDrafts(league, ids(unlinked))
      ).map((draft) => ({
        key: ['draft', draft.tournamentId, 'typed-venue'],
        severity: 'medium',
        example: {
          kind: 'typed venue',
          ...draft,
          problem: 'The venue was typed and is not linked to one of your venues',
        },
      }));
      for (const venue of venues) {
        const last = lastGame.get(venue.id);
        const quiet =
          (!last || last < quietSince) && venue.created < quietSince && !hasUpcoming.has(venue.id);
        if (quiet) {
          problems.push({
            key: ['venue', venue.id, 'quiet', last ? day(last) : 'never'],
            severity: 'low',
            example: {
              kind: 'quiet venue',
              venueId: venue.id,
              venue: venue.name,
              lastGame: last ? day(last) : null,
              problem: last ? `No game since ${day(last)}` : 'No games yet',
            },
          });
        }
      }
      for (const venue of venues) {
        if (venue.latitude === null || venue.longitude === null) {
          problems.push({
            key: ['venue', venue.id, 'no-location'],
            severity: 'low',
            example: {
              kind: 'no location',
              venueId: venue.id,
              venue: venue.name,
              problem: 'No Venue Location, so the TV screen shows no weather',
            },
          });
        }
      }
      return listing(problems, (p) => p.key, (p) => p.severity, (some) => some.map((p) => p.example));
    },
  },

  duplicate_players: {
    title: 'Players who may be the same person',
    whatItLooksFor: `Pairs of this league's players with the same or nearly the same name: ${Object.values(
      DUPLICATE_REASONS
    )
      .map((reason) => reason.toLowerCase())
      .join('; ')}. Players who ever played in the same game are different people and are left out. Each player comes with their number of games and first and last game, so the owner can judge.`,
    suggestedFix:
      'Ask the owner whether each pair is one person. Show the two side by side, one pair at a time. For a pair the owner says is one person, call propose_player_merge: it shows what would move and merges only after the owner says yes to that exact pair, and it can be undone for 30 days. If they are two people, the owner can make the names easier to tell apart on the Members page. Never merge on the likeness of the names alone.',
    page: 'members',
    async run({ league }) {
      const pairs = await findDuplicatePlayers(league);
      return listing(pairs, (pair) => ['players', ...pair.ids], 'low', (some) => some.map((pair) => pair.describe()));
    },
  },

  unused_bonus_triggers: {
    title: 'Bonus triggers never used',
    whatItLooksFor: `Active bonus triggers that have never been given in a game of this league, although games were played after they were added. Triggers younger than ${LIMITS.newTriggerDays} days are skipped. Only checked when Enable Bonus Triggers is on.`,
    suggestedFix:
      'Ask the owner whether to keep each one. The assistant can propose switching off the ones the league does not use (propose_bonus_trigger_change) for the owner to confirm, or the owner does it on the Bonus Triggers page. Directors then see fewer buttons.',
    page: 'bonus-triggers',
    async run({ league, today, bonusPointsEnabled }) {
      if (!bonusPointsEnabled) return null;
      const [rows, awarded, assigned, lastGame] = await Promise.all([
        prisma.bonus_trigger_types.findMany({
          where: { OR: [{ league_id: league.id }, { league_id: null }] },
          select: { id: true, league_id: true, name: true, points: true, is_active: true, created_at: true },
        }),
        prisma.game_trigger_awards.groupBy({
          by: ['trigger_type_id'],
          where: { games: { league_id: league.id } },
        }),
        prisma.draft_trigger_assignments.groupBy({
          by: ['trigger_type_id'],
          where: { tournament_draft: { league_id: league.id } },
        }),
        prisma.games.findFirst({
          where: { league_id: league.id },
          select: { date: true },
          orderBy: { date: 'desc' },
        }),
      ]);
      if (!lastGame) return null;
      // A league's own copy of a built-in trigger shares its name, and older awards may use either
      const nameOf = new Map(rows.map((row) => [row.id, row.name.toLowerCase()]));
      const usedNames = new Set(
        [...awarded, ...assigned].map((row) => nameOf.get(row.trigger_type_id)).filter(Boolean)
      );
      const oldEnough = addDays(today, -LIMITS.newTriggerDays);
      const unused = mergeBonusTriggers(rows, league.id)
        .map(({ trigger }) => trigger)
        .filter(
          (t) =>
            t.is_active &&
            t.created_at < oldEnough &&
            // Created before the last game's day, so it could have been given
            t.created_at < lastGame.date &&
            !usedNames.has(t.name.toLowerCase())
        );
      return listing(unused, (t) => ['trigger', t.id], 'low', (some) =>
        some.map((t) => ({
          triggerId: t.id,
          name: t.name,
          points: t.points,
          providedBy: t.league_id === null ? 'Open Bar League' : 'this league',
        }))
      );
    },
  },
};

function endingSoonSeasons(seasons: Season[], today: Date) {
  const until = addDays(today, LIMITS.endingSoonDays);
  return seasons
    .filter((s) => s.is_active && s.end_date >= today && s.end_date <= until)
    .filter((s) => !seasons.some((next) => next.period_type === s.period_type && next.start_date > s.end_date))
    .sort((a, b) => a.end_date.getTime() - b.end_date.getTime());
}

/** Tournaments named by id, date, venue and title: never the director or players. */
async function describeDrafts(league: McpLeague, draftIds: number[]) {
  const rows = await prisma.tournamentDraft.findMany({
    where: { league_id: league.id, id: { in: draftIds } },
    select: { id: true, tournament_date: true, title: true, status: true, venue: true, venue_id: true },
  });
  const venueIds = rows.map((row) => row.venue_id).filter((id): id is number => id !== null);
  const venues = await prisma.venues.findMany({
    where: { league_id: league.id, id: { in: venueIds } },
    select: { id: true, name: true },
  });
  const venueName = new Map(venues.map((v) => [v.id, v.name]));
  const byId = new Map(
    rows.map((row) => [
      row.id,
      {
        tournamentId: row.id,
        date: day(row.tournament_date),
        venue: (row.venue_id !== null && venueName.get(row.venue_id)) || row.venue.slice(0, 100) || null,
        status: row.status === 'in_progress' ? 'in progress' : row.status,
        ...(row.title && { title: row.title.slice(0, 100) }),
      },
    ])
  );
  // One deleted a moment ago still gets its line
  return draftIds.map(
    (id) => byId.get(id) ?? { tournamentId: id, date: 'unknown date', venue: null, status: 'deleted' }
  );
}

// ------------------------------------------------------------- the report

/** The admin page where the owner acts on a check's findings. */
export const checkPage = (name: CheckName): AdminPage => CHECKS[name].page;

interface Result {
  check: CheckName;
  found: Found | null;
  /** Also found, but dismissed by an owner. */
  dismissedCount: number;
}

export type CheckFindings = Awaited<ReturnType<typeof findProblemsIn>>;

/**
 * Runs the checks for a league and returns what each one found. Used by the
 * assistant's report below and by the weekly check (lib/services/cleanup-digest.ts),
 * also for leagues that can't connect an assistant.
 */
export async function findProblemsIn(
  league: McpLeague,
  {
    only,
    oneAtATime = false,
    examples = LIMITS.examples,
    dismissed = null,
  }: {
    only?: CheckName[];
    /** Slower, but light on the database. */
    oneAtATime?: boolean;
    /** How many to describe per check. */
    examples?: number;
    /** Left out, and only counted. */
    dismissed?: Set<string> | null;
  } = {}
) {
  const wanted = only?.length ? CHECK_NAMES.filter((name) => only.includes(name)) : [...CHECK_NAMES];
  const [config, seasons] = await Promise.all([
    getLeagueConfig(league.id),
    prisma.competition_periods.findMany({
      where: { league_id: league.id },
      select: { id: true, name: true, period_type: true, start_date: true, end_date: true, is_active: true },
    }),
  ]);
  const context: Context = {
    league,
    today: todayIn(config.timezone),
    bonusPointsEnabled: config.bonusPointsEnabled,
    seasons,
  };
  const run = async (check: CheckName): Promise<Result> => {
    const all = await CHECKS[check].run(context);
    const items = all?.items.filter((item) => !isDismissed(dismissed, check, item.key)) ?? [];
    const dismissedCount = (all?.items.length ?? 0) - items.length;
    if (!all || items.length === 0) return { check, found: null, dismissedCount };
    return {
      check,
      dismissedCount,
      found: {
        severity: items.some((item) => item.severity === 'medium') ? 'medium' : 'low',
        count: items.length,
        items,
        examples: await all.describe(items.slice(0, examples)),
      },
    };
  };
  let results: Result[] = [];
  if (oneAtATime) for (const name of wanted) results.push(await run(name));
  else results = await Promise.all(wanted.map(run));
  return { today: context.today, timezone: config.timezone, bonusPointsEnabled: context.bonusPointsEnabled, results };
}

/** The report the assistant gets (run_hygiene_checks). */
export async function runHygieneChecks(league: McpLeague, only?: CheckName[]) {
  const { today, timezone, bonusPointsEnabled, results } = await findProblemsIn(league, {
    only,
    dismissed: await loadDismissals(league.id),
  });

  const checks = results.map(({ check: name, found, dismissedCount }) => {
    const check = CHECKS[name];
    return {
      check: name,
      title: check.title,
      whatItLooksFor: check.whatItLooksFor,
      ...(found
        ? {
            status: 'found' as const,
            severity: found.severity,
            count: found.count,
            examples: found.examples,
            suggestedFix: check.suggestedFix,
            adminPage: adminPageLink(league, check.page),
          }
        : { status: 'ok' as const, count: 0 }),
      ...(dismissedCount > 0 && { dismissed: dismissedCount }),
      ...(name === 'unused_bonus_triggers' &&
        !bonusPointsEnabled && { note: 'Bonus triggers are switched off, so this was not checked.' }),
    };
  });

  const found = checks.filter((check) => check.status === 'found');
  const dismissedTotal = results.reduce((sum, { dismissedCount }) => sum + dismissedCount, 0);
  return {
    checkedOn: day(today),
    timezone,
    summary: {
      checksRun: checks.length,
      withFindings: found.length,
      medium: found.filter((c) => c.severity === 'medium').length,
      low: found.filter((c) => c.severity === 'low').length,
      ...(dismissedTotal > 0 && { dismissed: dismissedTotal }),
    },
    ...(dismissedTotal > 0 && {
      aboutDismissed:
        'An owner dismissed some findings on the admin dashboard, so they are only counted here ("dismissed"). Mention the number, and do not press it. An owner can show and restore them on the dashboard.',
    }),
    checks,
    howToFix:
      'This report only reads. You can propose these fixes, each only after the owner confirms it: games missing a season (propose_season_tag_fix, for the games the owner chooses), seasons (propose_next_seasons, propose_season_change), a venue location (propose_venue_change), unused bonus triggers (propose_bonus_trigger_change) and duplicate players (propose_player_merge). Everything else, such as games in the wrong season, unfinished tournaments, incomplete results and making a venue inactive, is done by the owner on the admin page: give the suggested fix and the link.',
  };
}
