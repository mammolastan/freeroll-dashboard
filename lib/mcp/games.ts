import { z } from 'zod';
import type { McpLeague } from '@/lib/mcp/config';
import { ChangeInputError } from '@/lib/mcp/setup-changes';
import { prisma } from '@/lib/prisma';
import { bonusOf, bonusTriggerIds, NEWEST_FIRST, readBonusGames, startTime } from '@/lib/services/game-bonuses';

/** Finalized games for the assistant: which there are, who played and the bonus points in them. */

const PAGE = 10;
const MAX_PAGE = 30;
const gameId = z.int().positive().max(2_147_483_647);

export const listGamesInput = z.object({
  from: z.iso.date().optional().describe('Only games on or after this day, YYYY-MM-DD.'),
  to: z.iso.date().optional().describe('Only games on or before this day, YYYY-MM-DD.'),
  venue: z.string().trim().min(1).max(100).optional().describe('All or part of the name of the venue.'),
  limit: z.int().min(1).max(MAX_PAGE).optional().describe(`How many games, ${PAGE} if left out. For "my last two games": 2.`),
  offset: z.int().min(0).max(100_000).optional().describe('Where to start. Leave out first, then use nextOffset.'),
});

export async function listGames(league: McpLeague, input: z.infer<typeof listGamesInput>) {
  const { from, to, venue, limit = PAGE, offset = 0 } = input;
  const where = {
    league_id: league.id,
    ...((from || to) && { date: { ...(from && { gte: new Date(from) }), ...(to && { lte: new Date(to) }) } }),
    ...(venue && { venues: { name: { contains: venue } } }),
  };
  const [total, rows, given] = await Promise.all([
    prisma.games.count({ where }),
    prisma.games.findMany({
      where,
      orderBy: NEWEST_FIRST,
      skip: offset,
      take: limit,
      select: {
        id: true,
        date: true,
        time: true,
        title: true,
        bonus_points: true,
        venues: { select: { name: true } },
        _count: { select: { appearances: true } },
        game_trigger_awards: { select: { player_uid: true, trigger_type_id: true } },
      },
    }),
    bonusTriggerIds(league.id),
  ]);
  return {
    total,
    games: rows.map((game) => {
      const players = (isGiven: boolean) =>
        new Set(game.game_trigger_awards.filter((a) => given.has(a.trigger_type_id) === isGiven).map((a) => a.player_uid)).size;
      return {
        gameId: game.id,
        date: game.date.toISOString().slice(0, 10),
        time: startTime(game.time),
        venue: game.venues.name,
        title: game.title,
        players: game._count.appearances,
        bonusForEveryone: game.bonus_points,
        playersGivenBonusPoints: players(true),
        playersWithEarnedBonus: players(false),
      };
    }),
    ...(offset + rows.length < total && { nextOffset: offset + rows.length }),
    note: 'Newest first. Only finalized games: a tournament that is running or not finalized is not here. bonusForEveryone is set on the Tournaments page and counts for every player of that game.',
  };
}

export const getGameInput = z.object({ gameId: gameId.describe('The gameId from list_games.') });

export async function getGame(league: McpLeague, { gameId }: z.infer<typeof getGameInput>) {
  const [[game], given] = await Promise.all([readBonusGames(league.id, [gameId]), bonusTriggerIds(league.id)]);
  if (!game) throw new ChangeInputError('This league has no finalized game with that id. Call list_games.');
  return {
    gameId: game.id,
    date: game.date.toISOString().slice(0, 10),
    time: startTime(game.time),
    venue: game.venues.name,
    title: game.title,
    seasons: game.game_periods
      .filter(({ competition_periods: season }) => season.league_id === league.id)
      .map(({ competition_periods: season }) => season.name),
    bonusForEveryone: game.bonus_points,
    players: game.appearances.map(({ placement, players_v2: p }) => {
      const { bonusPoints, earnedInGame } = bonusOf(game, p.uid, given);
      return {
        uid: p.uid,
        name: [p.first_name, p.last_name].filter(Boolean).join(' '),
        nickname: p.nickname,
        placement,
        bonusPointsGiven: bonusPoints,
        bonusEarnedInGame: earnedInGame,
      };
    }),
  };
}
