import type { PrismaClient } from '@prisma/client';
import type { HeldBadge, PlanPlayer } from '@/lib/badges/plan';
import { VenueScore, addDays, firstOfMonth } from '@/lib/badges/rules';
import { parseLeagueConfig } from '@/lib/league-config';

/** What the badge rules need to know about one league. Only reads. */

const dayOf = (date: Date) => date.toISOString().slice(0, 10);

/** Today on the league's own calendar: at 8 PM in Atlanta it is already tomorrow in UTC. */
export function todayIn(timezone: string, now = new Date()): string {
  const format = (timeZone: string) =>
    new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  try {
    return format(timezone);
  } catch {
    return format('UTC');
  }
}

export async function loadBadgeData(
  db: PrismaClient,
  league: { id: number; league_settings: string | null },
  now = new Date()
) {
  const { timezone, badgesEnabled } = parseLeagueConfig(league.league_settings, league.id);
  const today = todayIn(timezone, now);
  const thisMonth = firstOfMonth(today);
  const lastMonth = firstOfMonth(addDays(thisMonth, -1));

  // One after the other, so a live game never notices
  const players = await db.players_v2.findMany({
    where: { league_id: league.id },
    select: { id: true, uid: true, birthday: true },
    orderBy: { id: 'asc' },
  });
  const games = await db.games.findMany({
    where: { league_id: league.id },
    select: {
      id: true, date: true, time: true, bonus_points: true, venue_id: true,
      venues: { select: { name: true } },
      appearances: { select: { player_id: true, placement: true, points: true, player_score: true } },
    },
  });
  const triggers = await db.game_trigger_awards.findMany({
    where: {
      games: {
        league_id: league.id,
        date: { gte: new Date(`${lastMonth}T00:00:00Z`), lt: new Date(`${thisMonth}T00:00:00Z`) },
      },
    },
    select: { game_id: true, player_uid: true, total_points: true },
  });
  const awards = await db.playerBadge.findMany({ where: { player: { league_id: league.id } }, orderBy: { id: 'asc' } });

  const byId = new Map<number, PlanPlayer>(
    players.map((p) => [p.id, { uid: p.uid, birthday: p.birthday, results: [] }])
  );
  const scores = new Map<string, VenueScore & { scoreSum: number; games: number }>();
  for (const game of games) {
    const day = dayOf(game.date);
    const venue = game.venues.name;
    for (const a of game.appearances) {
      const player = byId.get(a.player_id);
      if (!player) continue;
      if (a.placement !== null) {
        player.results.push({
          gameId: game.id,
          day,
          time: game.time?.toISOString().slice(11, 19) ?? null,
          venueId: game.venue_id,
          venue,
          placement: a.placement,
          players: game.appearances.length,
        });
      }
      if (day < lastMonth || day >= thisMonth || a.points === null || a.player_score === null) continue;
      const key = `${game.venue_id} ${player.uid}`;
      const score = scores.get(key) ?? {
        playerUid: player.uid, venueId: game.venue_id, venue, points: 0, averageScore: 0, scoreSum: 0, games: 0,
      };
      // The points formula of CLAUDE.md: placement, game bonus and trigger points
      score.points += a.points + game.bonus_points;
      for (const t of triggers) if (t.game_id === game.id && t.player_uid === player.uid) score.points += t.total_points;
      score.games += 1;
      score.scoreSum += a.player_score;
      score.averageScore = score.scoreSum / score.games;
      scores.set(key, score);
    }
  }

  const held: HeldBadge[] = awards.map((b) => ({
    id: b.id,
    playerUid: b.player_uid,
    badgeId: b.badge_id,
    day: dayOf(b.earned_at),
    until: b.expiration ? dayOf(b.expiration) : null,
    description: b.description,
  }));
  return { today, badgesEnabled, players: [...byId.values()], held, venueScores: [...scores.values()] };
}
