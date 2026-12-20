import type { Prisma } from '@prisma/client';
import { loadBadgeData, todayIn } from '@/lib/badges/load';
import { Award, BadgePlan, HeldBadge, planBadges } from '@/lib/badges/plan';
import { canSendAutomaticEmail } from '@/lib/email';
import { logError } from '@/lib/error-logger';
import { getLeagueConfig } from '@/lib/league-config';
import { prisma } from '@/lib/prisma';
import { BADGES_CACHE_TAG } from '@/lib/rankings-cache';
import { refreshTagInBackground } from '@/lib/refresh-tag';
import { BADGE_AWARD_KIND, awardSnapshot, findLeagueAward } from '@/lib/services/badges';
import { ChangeActor, recordChanges } from '@/lib/services/change-log';
import { isUniqueViolation } from '@/lib/services/errors';

/**
 * Awards the automatic badges and takes them off again, by the plan of
 * lib/badges/plan.ts. After a game is saved, corrected or undone for its players,
 * and once a day for every league: for birthdays and mayors, and for anything
 * that was missed. A check only acts on differences, so running it again does no
 * harm. Leagues that have badges switched off are left alone.
 */

const ACTOR: ChangeActor = { playerUid: '', source: 'automatic' };

// One check at a time. On globalThis, because Next can load this file twice:
// once for the pages and once for instrumentation.ts
const shared = globalThis as { badgeCheckQueue?: Promise<unknown> };

function inTurn<T>(check: () => Promise<T>): Promise<T> {
  const result = (shared.badgeCheckQueue ?? Promise.resolve()).then(check);
  shared.badgeCheckQueue = result.catch(() => {});
  return result;
}

export interface CheckResult {
  awarded: number;
  removed: number;
  ended: number;
}

/** Checks a whole league, or only the given players. Returns what it changed. */
export const checkBadges = (leagueId: number, playerUids?: string[], now = new Date()): Promise<CheckResult> =>
  inTurn(async () => {
    const { badgesEnabled, timezone } = await getLeagueConfig(leagueId);
    if (!badgesEnabled) return { awarded: 0, removed: 0, ended: 0 };
    const badges = await prisma.badge.findMany({
      // Happy Birthday belongs to no league: not for awarding by hand, but automatic everywhere
      where: { enabled: true, OR: [{ league: 0 }, { league: null }, { league: leagueId }] },
      select: { badge_id: true, short_description: true },
    });
    const plan = planBadges(await loadBadgeData(prisma, leagueId, todayIn(timezone, now), playerUids));
    return carryOut(leagueId, plan, new Map(badges.map((b) => [b.badge_id, b.short_description])));
  });

/** Each change on its own, so that one that fails doesn't stop the others. */
async function carryOut(leagueId: number, plan: BadgePlan, names: Map<string, string>): Promise<CheckResult> {
  const result: CheckResult = { awarded: 0, removed: 0, ended: 0 };
  const problems: unknown[] = [];
  const attempt = async (counter: keyof CheckResult, change: () => Promise<boolean>) => {
    try {
      if (await change()) result[counter] += 1;
    } catch (error) {
      problems.push(error);
    }
  };
  for (const { held } of plan.remove) await attempt('removed', () => takeOff(leagueId, held));
  for (const award of plan.award) {
    const name = names.get(award.badgeId);
    if (name !== undefined) await attempt('awarded', () => give(leagueId, award, name));
  }
  for (const { held, until } of plan.setEnd) {
    await attempt('ended', async () => {
      const where = { id: held.id, expiration: null };
      return (await prisma.playerBadge.updateMany({ where, data: { expiration: endOf(until) } })).count === 1;
    });
  }

  if (result.awarded + result.removed + result.ended > 0) {
    console.log(`[badges] league ${leagueId}: ${JSON.stringify(result)}`);
    await refreshTagInBackground(BADGES_CACHE_TAG);
  }
  if (problems.length > 0) throw problems[0];
  return result;
}

const endOf = (day: string) => new Date(`${day}T23:59:59Z`);

/** False when the same award was already made. */
async function give(leagueId: number, award: Award, badge: string): Promise<boolean> {
  try {
    await prisma.$transaction(async (tx) => {
      const { id } = await tx.playerBadge.create({
        data: {
          player_uid: award.playerUid,
          badge_id: award.badgeId,
          earned_at: new Date(`${award.day}T00:00:00Z`),
          expiration: award.until ? endOf(award.until) : null,
          description: award.description,
        },
      });
      await tx.badgeAutoAward.create({
        data: { player_uid: award.playerUid, badge_id: award.badgeId, award_key: award.key, award_id: id },
      });
      const after = { playerUid: award.playerUid, badgeId: award.badgeId, badge, earnedOn: award.day };
      await recordChanges(tx, leagueId, ACTOR, [{ kind: BADGE_AWARD_KIND, target: String(id), before: null, after }]);
    });
    return true;
  } catch (error) {
    if (isUniqueViolation(error)) return false;
    throw error;
  }
}

/** Without a trace in badge_auto_awards, so that it can be earned again. */
const takeOff = (leagueId: number, held: HeldBadge): Promise<boolean> =>
  prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    const award = await findLeagueAward(leagueId, held.id, tx);
    if (!award || (await tx.playerBadge.deleteMany({ where: { id: held.id } })).count !== 1) return false;
    await tx.badgeAutoAward.deleteMany({ where: { award_id: held.id } });
    await recordChanges(tx, leagueId, ACTOR, [
      { kind: BADGE_AWARD_KIND, target: String(held.id), before: awardSnapshot(award), after: null },
    ]);
    return true;
  });

/** Never throws: the site goes on without the badges, and the problem is in the error log. */
async function checkSafely(leagueId: number, playerUids?: string[], now?: Date): Promise<void> {
  try {
    await checkBadges(leagueId, playerUids, now);
  } catch (error) {
    await logError({
      error_code: 'BADGE_CHECK_FAILED',
      feature: 'automatic-badges',
      message: error instanceof Error ? error.message : 'Unknown error',
      error,
      league_id: leagueId,
      context: { players: playerUids?.length ?? 'all' },
    });
  }
}

/**
 * Call after the results of these players changed. Returns right away: whoever
 * saves a game doesn't wait for the badges.
 */
export function checkBadgesSoon(leagueId: number, playerUids: (string | null)[]): void {
  const uids = [...new Set(playerUids.filter((uid): uid is string => !!uid))];
  if (uids.length > 0) void checkSafely(leagueId, uids);
}

/** As checkBadgesSoon, for everyone in a game. */
export async function checkBadgesOfGame(gameId: number): Promise<void> {
  try {
    const game = await prisma.games.findUnique({
      where: { id: gameId },
      select: { league_id: true, appearances: { select: { players_v2: { select: { uid: true } } } } },
    });
    if (game) checkBadgesSoon(game.league_id, game.appearances.map((a) => a.players_v2.uid));
  } catch (error) {
    console.error('[badges] The players of a game were not checked; the daily check will:', error);
  }
}

// ---------------------------------------------------------------- once a day

/** After the last game of the night was saved, in the league's time zone. */
const DAILY_HOUR = 6;
const TICK_MINUTES = 10;

const hourIn = (timeZone: string, now: Date): number => {
  try {
    return Number(new Intl.DateTimeFormat('en-US', { timeZone, hour: '2-digit', hourCycle: 'h23' }).format(now));
  } catch {
    return now.getUTCHours();
  }
};

/**
 * Checks every active league whose check of today is due. `done` remembers the
 * day per league. After a restart a check runs once more, which changes nothing.
 */
export async function runDailyBadgeChecks(done: Map<number, string>, now = new Date()): Promise<void> {
  const leagues = await prisma.leagues.findMany({ where: { is_active: true }, select: { id: true }, orderBy: { id: 'asc' } });
  let ran = false;
  for (const { id } of leagues) {
    const { timezone } = await getLeagueConfig(id);
    const today = todayIn(timezone, now);
    if (done.get(id) === today || hourIn(timezone, now) < DAILY_HOUR) continue;
    done.set(id, today);
    await checkSafely(id, undefined, now);
    ran = true;
  }
  if (ran) await forgetDeletedPlayers();
}

async function forgetDeletedPlayers() {
  const rows = await prisma.badgeAutoAward.findMany({ select: { player_uid: true }, distinct: ['player_uid'] });
  const uids = rows.map((row) => row.player_uid);
  const known = await prisma.players_v2.findMany({ where: { uid: { in: uids } }, select: { uid: true } });
  const exists = new Set(known.map((player) => player.uid));
  const gone = uids.filter((uid) => !exists.has(uid));
  if (gone.length > 0) await prisma.badgeAutoAward.deleteMany({ where: { player_uid: { in: gone } } });
}

/** Started once, by instrumentation.ts. Only the live site: a developer's copy can have the live database. */
export function startDailyBadgeChecks(): void {
  if (!canSendAutomaticEmail()) return;
  const done = new Map<number, string>();
  let lastProblem = '';
  const tick = async () => {
    try {
      await runDailyBadgeChecks(done);
      lastProblem = '';
    } catch (error) {
      // Such as a database that is away. Said once, not every few minutes
      const problem = String((error as { code?: unknown })?.code ?? (error as Error)?.name);
      if (problem !== lastProblem) console.error(`[badges] The daily check cannot run (${problem}). The site is not affected.`);
      lastProblem = problem;
    }
    schedule();
  };
  // One after the other: a slow check never overlaps the next
  const schedule = () => void setTimeout(tick, TICK_MINUTES * 60_000).unref();
  schedule();
}
