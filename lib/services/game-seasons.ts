import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { revalidateRankingsCache } from '@/lib/rankings-cache';
import { ChangeActor, ChangeEntry, recordChanges } from '@/lib/services/change-log';
import { isUniqueViolation, ServiceError } from '@/lib/services/errors';

/**
 * Which seasons a game belongs to (game_periods), which decides the rankings it
 * counts in. The Tournaments admin page sets a game's seasons freely. The league
 * assistant can only add a missing season whose dates contain the game, and take
 * away a season it added itself. Both save through here, and every change lands
 * in the league change log (kind "game_seasons", target the game id).
 */

export const GAME_SEASONS_KIND = 'game_seasons';

/** game_periods.assigned_by of a season added through the assistant: the only kind it may take away. */
export const ADDED_BY_ASSISTANT = 'assistant';

export interface SeasonTag {
  gameId: number;
  seasonId: number;
}

const GAME = {
  id: true,
  date: true,
  title: true,
  venues: { select: { name: true } },
  game_periods: {
    select: {
      period_id: true,
      assigned_by: true,
      competition_periods: {
        select: { league_id: true, name: true, period_type: true, start_date: true, end_date: true },
      },
    },
    orderBy: { period_id: 'asc' },
  },
} as const;
export type GameWithSeasons = Prisma.gamesGetPayload<{ select: typeof GAME }>;

const SEASON = {
  id: true,
  name: true,
  period_type: true,
  start_date: true,
  end_date: true,
  is_active: true,
} as const;
export type TaggableSeason = Prisma.competition_periodsGetPayload<{ select: typeof SEASON }>;

/** Stored dates have no time, so the UTC day is the real day. */
const day = (date: Date) => date.toISOString().slice(0, 10);

/** "2026-12-03 at Aces Bar", with the title if it has one. */
export const gameName = (game: Pick<GameWithSeasons, 'date' | 'title' | 'venues'>) =>
  `${day(game.date)} at ${game.venues.name}${game.title ? ` ("${game.title.slice(0, 100)}")` : ''}`;

/** A game's seasons as the change log keeps them. A season of another league is never named. */
export const gameSeasonsSnapshot = (game: GameWithSeasons, leagueId: number) => ({
  date: day(game.date),
  venue: game.venues.name,
  seasons: game.game_periods.map(({ competition_periods: season }) =>
    season.league_id === leagueId ? season.name : 'a season of another league'
  ),
});

/** The games and seasons of these tags, only those of this league. */
export async function readTags(leagueId: number, tags: SeasonTag[], db: Prisma.TransactionClient = prisma) {
  const games = await db.games.findMany({
    where: { league_id: leagueId, id: { in: tags.map((tag) => tag.gameId) } },
    select: GAME,
    orderBy: [{ date: 'asc' }, { id: 'asc' }],
  });
  const seasons = await db.competition_periods.findMany({
    where: { league_id: leagueId, id: { in: tags.map((tag) => tag.seasonId) } },
    select: SEASON,
    orderBy: { id: 'asc' },
  });
  return {
    games: new Map(games.map((game) => [game.id, game])),
    seasons: new Map(seasons.map((season) => [season.id, season])),
  };
}
export type Tagged = Awaited<ReturnType<typeof readTags>>;

const covers = (season: Pick<TaggableSeason, 'start_date' | 'end_date'>, date: Date) =>
  season.start_date <= date && season.end_date >= date;

/** Why the assistant may not add or take away these tags, one line each. Empty means it may. */
export function tagProblems(action: 'add' | 'remove', tags: SeasonTag[], { games, seasons }: Tagged): string[] {
  const seen = new Set<string>();
  return tags.flatMap(({ gameId, seasonId }) => {
    const key = `${gameId}-${seasonId}`;
    if (seen.has(key)) return [`Game ${gameId} and season ${seasonId} are listed twice.`];
    seen.add(key);

    const game = games.get(gameId);
    const season = seasons.get(seasonId);
    if (!game) return [`This league has no game with id ${gameId}.`];
    if (!season) return [`This league has no season with id ${seasonId}.`];
    const name = `The game of ${gameName(game)}`;
    const tag = game.game_periods.find((p) => p.period_id === seasonId);

    if (action === 'remove') {
      if (!tag) return [`${name} is not in "${season.name}".`];
      if (tag.assigned_by !== ADDED_BY_ASSISTANT) {
        return [`${name} was not added to "${season.name}" by the assistant, so only the owner can take it out, on the Tournaments page.`];
      }
      return [];
    }

    if (tag) return [`${name} is already in "${season.name}".`];
    if (!season.is_active) return [`"${season.name}" is not an active season.`];
    if (!covers(season, game.date)) {
      return [`${name} was not played within "${season.name}" (${day(season.start_date)} to ${day(season.end_date)}).`];
    }
    // Then the game is in the wrong season, and has to move rather than count in both
    const wrong = game.game_periods.find(
      ({ competition_periods: other }) => other.period_type === season.period_type && !covers(other, game.date)
    );
    if (wrong) {
      return [`${name} is in another ${season.period_type} season that does not cover its date, so it has to be moved, which the owner does on the Tournaments page.`];
    }
    return [];
  });
}

/** Adds or takes away season tags for the assistant, all or nothing. */
export async function changeSeasonTags(
  leagueId: number,
  action: 'add' | 'remove',
  tags: SeasonTag[],
  actor: ChangeActor
) {
  const gameIds = [...new Set(tags.map((tag) => tag.gameId))];
  let changeId: string;
  try {
    changeId = await prisma.$transaction(async (tx) => {
      const before = await readTags(leagueId, tags, tx);
      const problems = tagProblems(action, tags, before);
      if (problems.length) throw new ServiceError(problems.join(' '), 409);

      const rows = tags.map(({ gameId, seasonId }) => ({ game_id: gameId, period_id: seasonId }));
      if (action === 'add') {
        await tx.game_periods.createMany({ data: rows.map((row) => ({ ...row, assigned_by: ADDED_BY_ASSISTANT })) });
      } else {
        const { count } = await tx.game_periods.deleteMany({ where: { OR: rows, assigned_by: ADDED_BY_ASSISTANT } });
        if (count !== rows.length) throw new ServiceError('The seasons of these games were just changed by someone else.', 409);
      }
      const after = await readTags(leagueId, tags, tx);
      return recordChanges(
        tx,
        leagueId,
        actor,
        gameIds.map((id) => ({
          kind: GAME_SEASONS_KIND,
          target: String(id),
          before: gameSeasonsSnapshot(before.games.get(id)!, leagueId),
          after: gameSeasonsSnapshot(after.games.get(id)!, leagueId),
        }))
      );
    });
  } catch (error) {
    if (isUniqueViolation(error)) throw new ServiceError('One of these games was just added to the season by someone else.', 409);
    throw error;
  }
  // It is saved by now, so a cache problem must not look like a failed save
  try {
    await revalidateRankingsCache(leagueId);
  } catch (error) {
    console.error('Rankings keep showing the old seasons for a while:', error);
  }
  return { changeId };
}

/**
 * The Tournaments page: sets all seasons of one game, inside the transaction that
 * saves the game. Seasons of another league are ignored. Seasons that stay keep
 * who added them. The caller refreshes the rankings.
 */
export async function setGameSeasons(
  tx: Prisma.TransactionClient,
  leagueId: number,
  gameId: number,
  seasonIds: number[],
  actor: ChangeActor
) {
  const read = () => tx.games.findFirstOrThrow({ where: { id: gameId, league_id: leagueId }, select: GAME });
  const before = await read();
  const valid = await tx.competition_periods.findMany({
    where: { id: { in: seasonIds }, league_id: leagueId },
    select: { id: true },
  });
  const wanted = new Set(valid.map((season) => season.id));
  const current = new Set(before.game_periods.map((p) => p.period_id));
  const gone = [...current].filter((id) => !wanted.has(id));
  const added = [...wanted].filter((id) => !current.has(id));
  if (gone.length === 0 && added.length === 0) return;

  await tx.game_periods.deleteMany({ where: { game_id: gameId, period_id: { in: gone } } });
  await tx.game_periods.createMany({
    data: added.map((period_id) => ({ game_id: gameId, period_id, assigned_by: 'admin' })),
  });
  const entry: ChangeEntry = {
    kind: GAME_SEASONS_KIND,
    target: String(gameId),
    before: gameSeasonsSnapshot(before, leagueId),
    after: gameSeasonsSnapshot(await read(), leagueId),
  };
  await recordChanges(tx, leagueId, actor, [entry]);
}
