import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { revalidateRankingsCache } from '@/lib/rankings-cache';
import { checkBadgesSoon } from '@/lib/services/badge-checks';
import { ChangeActor, recordChanges } from '@/lib/services/change-log';
import { ServiceError } from '@/lib/services/errors';
import { gameName } from '@/lib/services/game-seasons';

/**
 * Bonus points for players in games that are already finalized, given by the
 * league assistant and taken back the same way.
 *
 * They are ordinary trigger awards (game_trigger_awards), so every total and
 * ranking counts them already. The trigger is the league's own "Bonus points",
 * worth 1 each and switched off, so it is never offered during a game: 5 points
 * is that trigger 5 times.
 *
 * Reopening a game deletes it with its awards, and finalizing copies them again
 * from the tournament (draft_trigger_assignments). So each award is stored there
 * too, and survives a correction of the game.
 *
 * Every change lands in the league change log (kind "game_bonus", target the
 * game id): given has no value before, taken back has none after.
 */

export const GAME_BONUS_KIND = 'game_bonus';

/** The second is for a league that already has a trigger called "Bonus points" with another value. */
const TRIGGER_NAMES = ['Bonus points', 'Extra bonus points'];

type Db = Prisma.TransactionClient;

const PERSON = { uid: true, first_name: true, last_name: true, nickname: true } as const;
const GAME = {
  id: true,
  date: true,
  time: true,
  title: true,
  bonus_points: true,
  tournament_draft_id: true,
  venues: { select: { name: true } },
  game_periods: { select: { competition_periods: { select: { league_id: true, name: true } } }, orderBy: { period_id: 'asc' } },
  appearances: {
    select: { placement: true, players_v2: { select: PERSON } },
    orderBy: [{ placement: 'asc' }, { player_id: 'asc' }],
  },
  game_trigger_awards: { select: { id: true, player_uid: true, trigger_type_id: true, total_points: true }, orderBy: { id: 'asc' } },
} satisfies Prisma.gamesSelect;
export type BonusGame = Prisma.gamesGetPayload<{ select: typeof GAME }>;
export type Person = { uid: string; name: string; nickname: string | null };

const personOf = (p: BonusGame['appearances'][number]['players_v2']): Person => ({
  uid: p.uid,
  name: [p.first_name, p.last_name].filter(Boolean).join(' ') || 'a player without a name',
  nickname: p.nickname,
});

export const startTime = (time: Date | null) => time?.toISOString().slice(11, 16) ?? null;

/** "2026-12-30 at Aces Bar, 20:00": a venue can have two games on one day. */
export const gameLabel = (game: Pick<BonusGame, 'date' | 'time' | 'title' | 'venues'>) =>
  gameName(game) + (game.time ? `, ${startTime(game.time)}` : '');

/** Newest first. */
export const NEWEST_FIRST = [{ date: 'desc' }, { time: 'desc' }, { id: 'desc' }] satisfies Prisma.gamesOrderByWithRelationInput[];

export const readBonusGames = (leagueId: number, ids: number[], db: Db = prisma) =>
  db.games.findMany({ where: { league_id: leagueId, id: { in: ids } }, select: GAME, orderBy: NEWEST_FIRST });

/** The ids of the league's "Bonus points" triggers, to tell these points from earned bonuses such as a bounty. */
export async function bonusTriggerIds(leagueId: number, db: Db = prisma) {
  const rows = await db.bonus_trigger_types.findMany({
    where: { league_id: leagueId, name: { in: TRIGGER_NAMES }, points: 1 },
    select: { id: true },
  });
  return new Set(rows.map((row) => row.id));
}

/** A player's bonus in one game: for everyone, given on top, and earned with a bonus trigger. */
export function bonusOf(game: BonusGame, uid: string, given: Set<number>) {
  const sum = (isGiven: boolean) =>
    game.game_trigger_awards
      .filter((award) => award.player_uid === uid && given.has(award.trigger_type_id) === isGiven)
      .reduce((total, award) => total + award.total_points, 0);
  return { forEveryone: game.bonus_points, bonusPoints: sum(true), earnedInGame: sum(false) };
}

// ---------------------------------------------------------------- giving

export interface BonusRequest {
  gameIds: number[];
  points: number;
  /** Only these players. Undefined means everyone who played. */
  playerUids?: string[];
  /** One time per player across all the games, instead of once in each game. */
  once: boolean;
  /** Leave out players who already have a bonus: with `once` in any of the games, else in that game. */
  skipIfAlreadyBonus: boolean;
}

export interface BonusPlan {
  games: { game: BonusGame; players: Person[] }[];
  skipped: { person: Person; game: BonusGame; has: number }[];
  /** Get these points on top of a bonus they already have in that game. */
  onTop: { person: Person; game: BonusGame; has: number }[];
  /** With `once`: played in several of the games, so the points go into the newest. */
  inSeveral: Person[];
}

/** Who gets the points in which game. Throws when the request cannot be carried out. */
export async function planBonus(leagueId: number, request: BonusRequest, db: Db = prisma): Promise<BonusPlan> {
  const { gameIds, playerUids, once, skipIfAlreadyBonus } = request;
  const games = await readBonusGames(leagueId, gameIds, db);
  const missing = gameIds.filter((id) => !games.some((game) => game.id === id));
  if (missing.length) throw new ServiceError(`This league has no finalized game with id ${missing.join(', ')}.`);

  const given = await bonusTriggerIds(leagueId, db);
  const wanted = playerUids && new Set(playerUids);
  const played = new Map<string, { person: Person; games: BonusGame[] }>();
  for (const game of games) {
    for (const { players_v2 } of game.appearances) {
      if (wanted && !wanted.has(players_v2.uid)) continue;
      const entry = played.get(players_v2.uid) ?? { person: personOf(players_v2), games: [] };
      entry.games.push(game);
      played.set(players_v2.uid, entry);
    }
  }
  const absent = (playerUids ?? []).filter((uid) => !played.has(uid));
  if (absent.length) throw new ServiceError(`Not in any of these games: the players with uid ${absent.join(', ')}.`);

  const plan: BonusPlan = { games: games.map((game) => ({ game, players: [] })), skipped: [], onTop: [], inSeveral: [] };
  const give = (person: Person, game: BonusGame) => plan.games.find((g) => g.game === game)!.players.push(person);
  const has = (person: Person, game: BonusGame) => {
    const { forEveryone, bonusPoints } = bonusOf(game, person.uid, given);
    return forEveryone + bonusPoints;
  };
  for (const { person, games: theirs } of played.values()) {
    const already = theirs.map((game) => ({ person, game, has: has(person, game) })).filter((bonus) => bonus.has > 0);
    if (once && skipIfAlreadyBonus && already.length) {
      plan.skipped.push(already.reduce((most, bonus) => (bonus.has > most.has ? bonus : most)));
      continue;
    }
    if (once && theirs.length > 1) plan.inSeveral.push(person);
    for (const game of once ? theirs.slice(0, 1) : theirs) {
      const bonus = already.find((b) => b.game === game);
      if (bonus && skipIfAlreadyBonus) {
        plan.skipped.push(bonus);
        continue;
      }
      if (bonus) plan.onTop.push(bonus);
      give(person, game);
    }
  }
  return plan;
}

/** The league's trigger for these points, made the first time it is needed. */
async function bonusTrigger(tx: Db, leagueId: number): Promise<number> {
  const existing = await tx.bonus_trigger_types.findMany({
    where: { league_id: leagueId, name: { in: TRIGGER_NAMES } },
    select: { id: true, name: true, points: true },
  });
  const usable = existing.find((trigger) => trigger.points === 1);
  if (usable) return usable.id;
  const taken = new Set(existing.map((trigger) => trigger.name.toLowerCase()));
  const name = TRIGGER_NAMES.find((candidate) => !taken.has(candidate.toLowerCase()));
  if (!name) {
    throw new ServiceError(
      `The league already has bonus triggers called ${TRIGGER_NAMES.map((n) => `"${n}"`).join(' and ')} that are not worth 1 point. Rename one of them on the Bonus Triggers page first.`,
      409
    );
  }
  const created = await tx.bonus_trigger_types.create({
    data: {
      league_id: leagueId,
      name,
      points: 1,
      icon: '🎁',
      description: 'Points given to players after a game. Used by the league assistant; keep it at 1 point.',
      is_active: false,
    },
  });
  return created.id;
}

/** What the change log keeps for one game. */
export interface LoggedBonus {
  date: string;
  game: string;
  points: number;
  players: string[];
  triggerId: number;
  /** A reopened game comes back with another id, but from the same tournament. */
  draftId: number | null;
  /** Only when taken back: the change that gave the points. */
  givenBy?: string;
}

/** The rows of these players in the tournaments behind the games, by "tournament uid". */
async function draftPlayers(tx: Db, games: { draftId: number | null; uids: string[] }[]) {
  const inDraft = games.filter((game) => game.draftId !== null);
  const rows = await tx.tournamentDraftPlayer.findMany({
    where: { OR: inDraft.map(({ draftId, uids }) => ({ tournament_draft_id: draftId!, player_uid: { in: uids } })) },
    select: { id: true, tournament_draft_id: true, player_uid: true },
  });
  return new Map(rows.map((row) => [`${row.tournament_draft_id} ${row.player_uid}`, row.id]));
}

/** It is saved by now, so a cache problem must not look like a failed save. */
async function pointsChanged(leagueId: number, uids: string[]) {
  try {
    await revalidateRankingsCache(leagueId);
  } catch (error) {
    console.error('Rankings keep showing the old points for a while:', error);
  }
  checkBadgesSoon(leagueId, uids);
}

const IN_ONE_GO = { timeout: 30_000 };

/** Gives the points, all or nothing. */
export async function giveBonus(leagueId: number, request: BonusRequest, actor: ChangeActor) {
  const plan = await prisma.$transaction(async (tx) => {
    const plan = await planBonus(leagueId, request, tx);
    const games = plan.games
      .filter(({ players }) => players.length > 0)
      .map(({ game, players }) => ({ game, draftId: game.tournament_draft_id, uids: players.map((p) => p.uid) }));
    if (games.length === 0) throw new ServiceError('Nobody is left to give points to.', 409);

    const triggerId = await bonusTrigger(tx, leagueId);
    const award = { trigger_type_id: triggerId, quantity: request.points };
    await tx.game_trigger_awards.createMany({
      data: games.flatMap(({ game, uids }) =>
        uids.map((player_uid) => ({ ...award, game_id: game.id, player_uid, total_points: request.points }))
      ),
    });
    const entries = await draftPlayers(tx, games);
    await tx.draft_trigger_assignments.createMany({
      data: games.flatMap(({ draftId, uids }) =>
        uids.flatMap((uid) => {
          const draft_player_id = entries.get(`${draftId} ${uid}`);
          return draft_player_id === undefined
            ? []
            : [{ ...award, tournament_draft_id: draftId!, draft_player_id, assigned_by: actor.playerUid }];
        })
      ),
    });
    await recordChanges(
      tx,
      leagueId,
      actor,
      games.map(({ game, draftId, uids }) => ({
        kind: GAME_BONUS_KIND,
        target: String(game.id),
        before: null,
        after: {
          date: game.date.toISOString().slice(0, 10),
          game: gameLabel(game),
          points: request.points,
          players: uids,
          triggerId,
          draftId,
        } satisfies LoggedBonus,
      }))
    );
    return plan;
  }, IN_ONE_GO);
  await pointsChanged(leagueId, plan.games.flatMap(({ players }) => players.map((p) => p.uid)));
  return plan;
}

// ---------------------------------------------------------------- taking back

/** Which changes that gave points were taken back since. */
export async function takenBack(leagueId: number, db: Db = prisma): Promise<Set<string>> {
  const rows = await db.mcpChangeLog.findMany({
    where: { league_id: leagueId, kind: GAME_BONUS_KIND, after_value: null },
    select: { before_value: true },
  });
  return new Set(rows.map((row) => (JSON.parse(row.before_value!) as LoggedBonus).givenBy!));
}

/** Who a player is now: someone merged into another player since is that other player. */
async function currentUids(db: Db, leagueId: number, uids: string[]) {
  const merges = await db.mcpPlayerMerge.findMany({
    where: { league_id: leagueId, undone_at: null },
    select: { merged_uid: true, kept_uid: true },
  });
  const into = new Map(merges.map((merge) => [merge.merged_uid, merge.kept_uid]));
  const now = (uid: string) => {
    for (let hops = 0; into.has(uid) && hops < 20; hops++) uid = into.get(uid)!;
    return uid;
  };
  return new Map(uids.map((uid) => [uid, now(uid)]));
}

export interface TakeBackPlan {
  games: { game: BonusGame; given: LoggedBonus; awards: { id: number; person: Person }[] }[];
  /** Points that are no longer there, for example because the game or the player's result was deleted. */
  gone: number;
}

/** Which awards of one change can still be taken back. Throws when it cannot be done. */
export async function planTakeBack(leagueId: number, changeId: string, db: Db = prisma): Promise<TakeBackPlan> {
  const rows = await db.mcpChangeLog.findMany({
    where: { league_id: leagueId, change_id: changeId, kind: GAME_BONUS_KIND, after_value: { not: null } },
    orderBy: { id: 'asc' },
  });
  if (rows.length === 0) throw new ServiceError('There is no change with that id that gave bonus points in this league.', 404);
  if ((await takenBack(leagueId, db)).has(changeId)) throw new ServiceError('These bonus points were already taken back.', 409);

  const plan: TakeBackPlan = { games: [], gone: 0 };
  for (const row of rows) {
    const given = JSON.parse(row.after_value!) as LoggedBonus;
    const [game] = await db.games.findMany({
      where: {
        league_id: leagueId,
        ...(given.draftId === null ? { id: Number(row.target) } : { tournament_draft_id: given.draftId }),
      },
      select: GAME,
      take: 1,
    });
    if (!game) {
      const reopened =
        given.draftId !== null && (await db.tournamentDraft.count({ where: { id: given.draftId, status: 'in_progress' } })) > 0;
      if (reopened) {
        throw new ServiceError(
          `The game of ${given.game} was reopened and is not finalized now. Finalize it again on the Tournament Entry page first; its bonus points come back with it and can be taken back then.`,
          409
        );
      }
      plan.gone += given.players.length;
      continue;
    }
    const people = new Map(game.appearances.map(({ players_v2: p }) => [p.uid, personOf(p)]));
    const uids = await currentUids(db, leagueId, given.players);
    const awards = [...new Set(uids.values())].flatMap((uid) => {
      // All awards of this size are alike, so any one of them will do
      const award = game.game_trigger_awards.findLast(
        (a) => a.player_uid === uid && a.trigger_type_id === given.triggerId && a.total_points === given.points
      );
      const person = people.get(uid);
      return award && person ? [{ id: award.id, person }] : [];
    });
    plan.gone += given.players.length - awards.length;
    if (awards.length) plan.games.push({ game, given, awards });
  }
  if (plan.games.length === 0) throw new ServiceError('None of these bonus points are there any more, so there is nothing to take back.', 409);
  return plan;
}

/** Takes back the points one change gave, all or nothing. */
export async function takeBackBonus(leagueId: number, changeId: string, actor: ChangeActor) {
  const plan = await prisma.$transaction(async (tx) => {
    const plan = await planTakeBack(leagueId, changeId, tx);
    const ids = plan.games.flatMap(({ awards }) => awards.map((award) => award.id));
    const { count } = await tx.game_trigger_awards.deleteMany({ where: { id: { in: ids } } });
    if (count !== ids.length) throw new ServiceError('These bonus points were just changed by someone else.', 409);

    // And from the tournaments, or they would return when a game is reopened
    const games = plan.games.map(({ game, given, awards }) => ({
      given,
      draftId: game.tournament_draft_id,
      uids: awards.map((award) => award.person.uid),
    }));
    const entries = await draftPlayers(tx, games);
    const assignments: number[] = [];
    for (const { given, draftId, uids } of games) {
      if (draftId === null) continue;
      const stored = await tx.draft_trigger_assignments.findMany({
        where: { tournament_draft_id: draftId, trigger_type_id: given.triggerId, quantity: given.points },
        select: { id: true, draft_player_id: true },
      });
      for (const uid of uids) {
        const assignment = stored.findLast((a) => a.draft_player_id === entries.get(`${draftId} ${uid}`));
        if (assignment) assignments.push(assignment.id);
      }
    }
    await tx.draft_trigger_assignments.deleteMany({ where: { id: { in: assignments } } });
    await recordChanges(
      tx,
      leagueId,
      actor,
      plan.games.map(({ game, given, awards }) => ({
        kind: GAME_BONUS_KIND,
        target: String(game.id),
        before: { ...given, players: awards.map((award) => award.person.uid), givenBy: changeId } satisfies LoggedBonus,
        after: null,
      }))
    );
    return plan;
  }, IN_ONE_GO);
  await pointsChanged(leagueId, plan.games.flatMap(({ awards }) => awards.map((award) => award.person.uid)));
  return plan;
}
