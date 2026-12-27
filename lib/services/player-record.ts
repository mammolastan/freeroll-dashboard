import { prisma } from '@/lib/prisma';
import type { GameResult, Person } from '@/lib/player-stats';

/**
 * Everything the league recorded about one player, for that player. Every query
 * is limited to one player and one league, and names its fields: never an email,
 * phone number, birthday or login, of them or of anyone they played with.
 *
 * Total points = placement points + the game's bonus + bonus triggers, as
 * everywhere on the site (see "Points Calculation Reference" in CLAUDE.md).
 */

export interface PlayerRef {
  id: number;
  uid: string;
  leagueId: number;
}

const PERSON = { uid: true, first_name: true, last_name: true, nickname: true } as const;
type PersonRow = { uid: string; first_name: string | null; last_name: string | null; nickname: string | null };

const fullName = (p: PersonRow) =>
  [p.first_name, p.last_name].map((part) => part?.trim()).filter(Boolean).join(' ') || p.nickname || 'Unnamed player';
const person = (p: PersonRow): Person => ({ uid: p.uid, name: fullName(p) });
const day = (date: Date) => date.toISOString().slice(0, 10);

/** Old results kept extra points as a game at a venue called "bonus". Those are not games. */
const NOT_A_GAME = 'bonus';

export async function findPlayer(uid: string, leagueId: number) {
  return prisma.players_v2.findFirst({
    where: { uid, league_id: leagueId },
    select: { id: true, ...PERSON, favorite_hand: true, favorite_pro: true, created: true },
  });
}

/** Every finalized game the player was in, oldest first. */
export async function loadGames({ id, uid, leagueId }: PlayerRef): Promise<GameResult[]> {
  const inLeague = { league_id: leagueId, venues: { name: { not: NOT_A_GAME } } };
  const [rows, kills, deaths, awards, ratings] = await Promise.all([
    prisma.appearances.findMany({
      where: { player_id: id, games: inLeague },
      select: {
        game_id: true,
        placement: true,
        points: true,
        player_score: true,
        games: {
          select: {
            uid: true,
            date: true,
            time: true,
            title: true,
            director: true,
            bonus_points: true,
            venues: { select: { name: true } },
            game_periods: { select: { competition_periods: { select: { name: true, period_type: true } } } },
            _count: { select: { appearances: true } },
          },
        },
      },
    }),
    prisma.knockouts.findMany({
      where: { hitman: id, games: inLeague },
      select: { game_id: true, players_v2_knockouts_victimToplayers_v2: { select: PERSON } },
      orderBy: { id: 'asc' },
    }),
    prisma.knockouts.findMany({
      where: { victim: id, hitman: { not: null }, games: inLeague },
      select: { game_id: true, players_v2_knockouts_hitmanToplayers_v2: { select: PERSON } },
      orderBy: { id: 'asc' },
    }),
    prisma.game_trigger_awards.findMany({
      where: { player_uid: uid, games: inLeague },
      select: { game_id: true, trigger_type_id: true, quantity: true, total_points: true },
    }),
    prisma.gameFeedback.findMany({
      where: { player_uid: uid, league_id: leagueId, answered_at: { not: null }, game_id: { not: null } },
      select: { game_id: true, rating: true, comment: true },
    }),
  ]);
  const triggers = awards.length
    ? await prisma.bonus_trigger_types.findMany({
        where: { id: { in: [...new Set(awards.map((award) => award.trigger_type_id))] } },
        select: { id: true, name: true },
      })
    : [];
  const triggerName = new Map(triggers.map(({ id, name }) => [id, name]));

  const byGame = <T extends { game_id: number | null }>(items: T[]) => {
    const map = new Map<number | null, T[]>();
    for (const item of items) map.set(item.game_id, [...(map.get(item.game_id) ?? []), item]);
    return (game: number) => map.get(game) ?? [];
  };
  const [killsIn, deathsIn, awardsIn, ratingsIn] = [byGame(kills), byGame(deaths), byGame(awards), byGame(ratings)];

  const startOf = ({ date, time }: { date: Date; time: Date | null }) =>
    `${day(date)} ${time?.toISOString().slice(11, 16) ?? ''}`;
  return rows
    .sort((a, b) => startOf(a.games).localeCompare(startOf(b.games)) || a.game_id - b.game_id)
    .map(({ game_id, placement, points, player_score, games: game }) => {
      const triggerPoints = awardsIn(game_id).reduce((total, award) => total + award.total_points, 0);
      const killer = deathsIn(game_id)[0]?.players_v2_knockouts_hitmanToplayers_v2;
      const rating = ratingsIn(game_id)[0];
      return {
        gameId: game.uid,
        date: day(game.date),
        time: game.time?.toISOString().slice(11, 16) ?? null,
        title: game.title?.trim() || null,
        venue: game.venues.name,
        director: game.director?.trim() || null,
        seasons: game.game_periods.map(({ competition_periods: p }) => ({ name: p.name, type: p.period_type })),
        players: game._count.appearances,
        placement,
        points: (points ?? 0) + game.bonus_points + triggerPoints,
        placementPoints: points ?? 0,
        gameBonusPoints: game.bonus_points,
        triggerPoints,
        bonusTriggers: awardsIn(game_id).map((award) => ({
          name: triggerName.get(award.trigger_type_id) ?? 'Bonus',
          quantity: award.quantity,
          points: award.total_points,
        })),
        score: player_score,
        knockedOut: killsIn(game_id).map((kill) => person(kill.players_v2_knockouts_victimToplayers_v2)),
        knockedOutBy: killer ? person(killer) : null,
        myRating: rating ? { stars: rating.rating, comment: rating.comment } : null,
      };
    });
}

/**
 * Knockouts by the player in games that have no result for them, a gap in a few
 * old records. The site's profile counts these, so its total can be higher.
 */
export async function countKnockoutsWithoutResult({ id, leagueId }: PlayerRef): Promise<number> {
  return prisma.knockouts.count({
    where: {
      hitman: id,
      games: { league_id: leagueId, venues: { name: { not: NOT_A_GAME } }, appearances: { none: { player_id: id } } },
    },
  });
}

export interface Opponent extends Person {
  nickname: string | null;
  gamesTogether: number;
  /** Games where the player finished in a better place than them */
  iFinishedAhead: number;
  theirAveragePlacement: number | null;
}

/** Everyone the player shared one of these games with. */
export async function loadOpponents({ id }: PlayerRef, gameIds: string[]): Promise<Opponent[]> {
  if (gameIds.length === 0) return [];
  // Safe despite the name: the text is fixed and every value is passed as a parameter
  const rows = await prisma.$queryRawUnsafe<
    (PersonRow & { together: bigint; ahead: bigint | number | null; average: unknown })[]
  >(
    `SELECT p.uid, p.first_name, p.last_name, p.nickname,
      COUNT(*) AS together,
      SUM(CASE WHEN me.placement < them.placement THEN 1 ELSE 0 END) AS ahead,
      AVG(them.placement) AS average
    FROM appearances me
    JOIN games g ON g.id = me.game_id
    JOIN appearances them ON them.game_id = me.game_id AND them.player_id <> me.player_id
    JOIN players_v2 p ON p.id = them.player_id
    WHERE me.player_id = ? AND g.uid IN (${gameIds.map(() => '?').join(', ')})
    GROUP BY p.id, p.uid, p.first_name, p.last_name, p.nickname`,
    id,
    ...gameIds
  );
  return rows.map((row) => ({
    ...person(row),
    nickname: row.nickname || null,
    gamesTogether: Number(row.together),
    iFinishedAhead: Number(row.ahead ?? 0),
    theirAveragePlacement: row.average === null ? null : Number(Number(row.average).toFixed(2)),
  }));
}

/** The games of this player in which every one of these people also played. */
export async function gamesWith({ id }: PlayerRef, uids: string[]): Promise<Set<string>> {
  const games = await prisma.games.findMany({
    where: {
      appearances: { some: { player_id: id } },
      AND: uids.map((uid) => ({ appearances: { some: { players_v2: { uid } } } })),
    },
    select: { uid: true },
  });
  return new Set(games.map((game) => game.uid));
}

/** The full result of one game, only if the player was in it. The league's game page shows the same. */
export async function loadGameResult({ id, leagueId }: PlayerRef, gameId: string) {
  const game = await prisma.games.findFirst({
    where: { uid: gameId, league_id: leagueId, appearances: { some: { player_id: id } } },
    select: {
      id: true,
      bonus_points: true,
      appearances: {
        select: { placement: true, points: true, players_v2: { select: { id: true, ...PERSON } } },
        orderBy: { placement: 'asc' },
      },
      knockouts: { select: { hitman: true, victim: true } },
      game_trigger_awards: { select: { player_uid: true, total_points: true } },
    },
  });
  if (!game) return null;
  const names = new Map(game.appearances.map(({ players_v2: p }) => [p.id, fullName(p)]));
  return game.appearances.map(({ placement, points, players_v2: p }) => {
    const hitman = game.knockouts.find((knockout) => knockout.victim === p.id)?.hitman;
    return {
      placement,
      name: fullName(p),
      isMe: p.id === id,
      points:
        (points ?? 0) +
        game.bonus_points +
        game.game_trigger_awards.reduce((total, award) => total + (award.player_uid === p.uid ? award.total_points : 0), 0),
      knockouts: game.knockouts.filter((knockout) => knockout.hitman === p.id).length,
      knockedOutBy: (hitman && names.get(hitman)) || null,
    };
  });
}

export interface SeasonRanking {
  season: string;
  type: string;
  startDate: string;
  endDate: string;
  finished: boolean;
  rank: number;
  players: number;
  games: number;
  points: number;
  /** Points of the leader, to see how far off first place was */
  leaderPoints: number;
}

/** Where the player stood in every season they played in, newest first. */
export async function loadRankings({ id, leagueId }: PlayerRef, today: string): Promise<SeasonRanking[]> {
  // One pass over all seasons of the player: the league's points per season and player, then ranked
  const rows = await prisma.$queryRaw<
    { period_id: number; place: bigint; players: bigint; games: bigint; total: unknown; best: unknown }[]
  >`
    WITH awards AS (
      SELECT gta.game_id, gta.player_uid, SUM(gta.total_points) AS points
      FROM game_trigger_awards gta GROUP BY gta.game_id, gta.player_uid
    ), totals AS (
      SELECT gp.period_id, a.player_id, COUNT(*) AS games,
        SUM(COALESCE(a.points, 0) + g.bonus_points + COALESCE(w.points, 0)) AS total
      FROM game_periods gp
      JOIN games g ON g.id = gp.game_id
      JOIN venues v ON v.id = g.venue_id
      JOIN appearances a ON a.game_id = g.id
      JOIN players_v2 p ON p.id = a.player_id
      LEFT JOIN awards w ON w.game_id = g.id AND w.player_uid = p.uid
      WHERE g.league_id = ${leagueId} AND v.name <> ${NOT_A_GAME}
      AND gp.period_id IN (
        SELECT mine.period_id FROM game_periods mine
        JOIN appearances played ON played.game_id = mine.game_id
        WHERE played.player_id = ${id}
      )
      GROUP BY gp.period_id, a.player_id
    ), ranked AS (
      SELECT period_id, player_id, games, total,
        RANK() OVER (PARTITION BY period_id ORDER BY total DESC) AS place,
        COUNT(*) OVER (PARTITION BY period_id) AS players,
        MAX(total) OVER (PARTITION BY period_id) AS best
      FROM totals
    )
    SELECT period_id, place, players, games, total, best FROM ranked WHERE player_id = ${id}
  `;
  const periods = await prisma.competition_periods.findMany({
    where: { league_id: leagueId, id: { in: rows.map((row) => Number(row.period_id)) } },
    select: { id: true, name: true, period_type: true, start_date: true, end_date: true },
    orderBy: [{ end_date: 'desc' }, { start_date: 'desc' }, { id: 'desc' }],
  });
  const byPeriod = new Map(rows.map((row) => [Number(row.period_id), row]));
  return periods.map((period) => {
    const row = byPeriod.get(period.id)!;
    return {
      season: period.name,
      type: period.period_type,
      startDate: day(period.start_date),
      endDate: day(period.end_date),
      finished: day(period.end_date) < today,
      rank: Number(row.place),
      players: Number(row.players),
      games: Number(row.games),
      points: Number(row.total),
      leaderPoints: Number(row.best),
    };
  });
}

/** Badges the player earned, newest first, including ones that have expired. */
export async function loadBadges(uid: string, today: string) {
  const rows = await prisma.playerBadge.findMany({
    where: { player_uid: uid },
    select: {
      earned_at: true,
      expiration: true,
      description: true,
      badge: { select: { short_description: true, long_description: true, criteria: true } },
    },
    orderBy: [{ earned_at: 'desc' }, { id: 'desc' }],
  });
  return rows.map(({ badge, ...award }) => ({
    name: badge.short_description,
    whatItIsFor: badge.long_description || badge.criteria,
    earnedOn: day(award.earned_at),
    note: award.description,
    expired: !!award.expiration && day(award.expiration) < today,
  }));
}

/** What others wrote about the player. Everyone can read these on the player's profile. */
export async function loadReviews({ uid, leagueId }: PlayerRef) {
  const rows = await prisma.player_reviews.findMany({
    where: { reviewed_uid: uid, league_id: leagueId },
    select: { reviewer_uid: true, rating: true, review_text: true, tags: true, created_at: true },
    orderBy: { created_at: 'desc' },
    take: 50,
  });
  const reviewers = await prisma.players_v2.findMany({
    where: { uid: { in: rows.map((row) => row.reviewer_uid) } },
    select: PERSON,
  });
  const names = new Map(reviewers.map((row) => [row.uid, fullName(row)]));
  return rows.map((row) => ({
    from: names.get(row.reviewer_uid) ?? 'Unnamed player',
    stars: row.rating,
    text: row.review_text,
    tags: row.tags?.split(',').map((tag) => tag.trim()).filter(Boolean) ?? [],
    date: day(row.created_at),
  }));
}
