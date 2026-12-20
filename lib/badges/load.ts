import type { PrismaClient } from '@prisma/client';
import type { HeldBadge, PlanInput, PlanPlayer, RemovedBadge } from '@/lib/badges/plan';
import { VenueScore, addDays, firstOfMonth } from '@/lib/badges/rules';

/** What the badge rules need to know about one league. Only reads. */

const dayOf = (date: Date) => date.toISOString().slice(0, 10);
const midnight = (day: string) => new Date(`${day}T00:00:00Z`);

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

/** The whole league, or only the given players, for instance those of one game. */
export async function loadBadgeData(
  db: PrismaClient,
  leagueId: number,
  today: string,
  playerUids?: string[]
): Promise<PlanInput> {
  const ofPlayers = { league_id: leagueId, ...(playerUids && { uid: { in: playerUids } }) };

  // One query after the other, so a live game never notices
  const players = await db.players_v2.findMany({
    where: ofPlayers,
    select: { id: true, uid: true, birthday: true },
    orderBy: { id: 'asc' },
  });
  const appearances = await db.appearances.findMany({
    where: { games: { league_id: leagueId }, ...(playerUids && { player_id: { in: players.map((p) => p.id) } }) },
    select: { game_id: true, player_id: true, placement: true, points: true, player_score: true },
  });
  const ofGames = playerUids
    ? { id: { in: [...new Set(appearances.map((a) => a.game_id))] } }
    : { league_id: leagueId };
  const games = await db.games.findMany({
    where: ofGames,
    select: { id: true, date: true, time: true, bonus_points: true, venue_id: true, venues: { select: { name: true } } },
  });
  const counts = await db.appearances.groupBy({ by: ['game_id'], where: { games: ofGames }, _count: { _all: true } });
  const awards = await db.playerBadge.findMany({ where: { player: ofPlayers }, orderBy: { id: 'asc' } });

  const gameById = new Map(games.map((game) => [game.id, game]));
  const playersIn = new Map(counts.map((c) => [c.game_id, c._count._all]));
  const byId = new Map<number, PlanPlayer>(players.map((p) => [p.id, { uid: p.uid, birthday: p.birthday, results: [] }]));
  for (const a of appearances) {
    const game = gameById.get(a.game_id);
    if (!game || a.placement === null) continue;
    byId.get(a.player_id)?.results.push({
      gameId: game.id,
      day: dayOf(game.date),
      time: game.time?.toISOString().slice(11, 19) ?? null,
      venueId: game.venue_id,
      venue: game.venues.name,
      placement: a.placement,
      players: playersIn.get(game.id) ?? 0,
    });
  }

  const { autoKeys, removed } = await loadAutoAwards(db, players.map((p) => p.uid), playerUids !== undefined);
  // A merge can't be undone once a badge that moved with it is gone
  const merges = await db.mcpPlayerMerge.findMany({
    where: { league_id: leagueId, undone_at: null, undo_until: { gt: new Date() } },
    select: { kept_uid: true, created_at: true },
  });
  const held: HeldBadge[] = awards.map((b) => ({
    id: b.id,
    playerUid: b.player_uid,
    badgeId: b.badge_id,
    day: dayOf(b.earned_at),
    until: b.expiration ? dayOf(b.expiration) : null,
    description: b.description,
    autoKey: autoKeys.get(b.id) ?? null,
    locked: merges.some((m) => m.kept_uid === b.player_uid && (b.CreatedAt === null || b.CreatedAt <= m.created_at)),
  }));

  let venueScores: VenueScore[] | null = null;
  if (!playerUids) {
    const thisMonth = firstOfMonth(today);
    const lastMonth = firstOfMonth(addDays(thisMonth, -1));
    const triggers = await db.game_trigger_awards.findMany({
      where: { games: { league_id: leagueId, date: { gte: midnight(lastMonth), lt: midnight(thisMonth) } } },
      select: { game_id: true, player_uid: true, total_points: true },
    });
    const triggerPoints = new Map<string, number>();
    for (const t of triggers) {
      const key = `${t.game_id} ${t.player_uid}`;
      triggerPoints.set(key, (triggerPoints.get(key) ?? 0) + t.total_points);
    }
    const scores = new Map<string, { score: VenueScore; games: number; sum: number }>();
    for (const a of appearances) {
      const game = gameById.get(a.game_id);
      const uid = byId.get(a.player_id)?.uid;
      if (!game || !uid || a.points === null || a.player_score === null) continue;
      const day = dayOf(game.date);
      if (day < lastMonth || day >= thisMonth) continue;
      const key = `${game.venue_id} ${uid}`;
      const entry = scores.get(key) ?? {
        score: { playerUid: uid, venueId: game.venue_id, venue: game.venues.name, points: 0, averageScore: 0 },
        games: 0,
        sum: 0,
      };
      // The points formula of CLAUDE.md: placement, game bonus and trigger points
      entry.score.points += a.points + game.bonus_points + (triggerPoints.get(`${game.id} ${uid}`) ?? 0);
      entry.games += 1;
      entry.sum += a.player_score;
      entry.score.averageScore = entry.sum / entry.games;
      scores.set(key, entry);
    }
    venueScores = [...scores.values()].map((entry) => entry.score);
  }

  return { today, players: [...byId.values()], held, removed, venueScores };
}

async function loadAutoAwards(db: PrismaClient, uids: string[], onlySome: boolean) {
  const rows = await db.badgeAutoAward.findMany(onlySome ? { where: { player_uid: { in: uids } } } : undefined);
  const inLeague = new Set(uids);
  const autoKeys = new Map<number, string>();
  const removed: RemovedBadge[] = [];
  for (const row of rows) {
    if (!inLeague.has(row.player_uid)) continue;
    if (row.award_id !== null) autoKeys.set(row.award_id, row.award_key);
    if (row.removed_on) {
      removed.push({ playerUid: row.player_uid, badgeId: row.badge_id, key: row.award_key, removedOn: row.removed_on });
    }
  }
  return { autoKeys, removed };
}
