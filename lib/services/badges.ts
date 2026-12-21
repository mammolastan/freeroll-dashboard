import type { Prisma } from '@prisma/client';
import { todayIn } from '@/lib/badges/load';
import { getLeagueConfig } from '@/lib/league-config';
import { prisma } from '@/lib/prisma';
import { revalidateBadgesCache } from '@/lib/rankings-cache';
import { ChangeActor, recordChanges } from '@/lib/services/change-log';
import { ServiceError } from '@/lib/services/errors';

/**
 * Awarding a badge to a player by hand, and removing one. The admin Badges page
 * and the league assistant both award through here, so both follow the same
 * rules; only the assistant can remove, the admin page has no button for it.
 * The badges the site awards by itself are in badge-checks.ts.
 * Both land in the league change log (kind "badge_award", target the id of the
 * award; a removal has no value after).
 */

export const BADGE_AWARD_KIND = 'badge_award';

/** Badges a player can earn again and again, e.g. one per quarter. */
const STACKABLE_BADGE_IDS = [
  '6a03f9eb-0849-11f0-ac35-5254008c1d2e', // Quarterly Tournament Champ
  '98581378-1a61-11f0-ac35-5254008c1d2e', // Top 'o the League
];
export const isStackableBadge = (badgeId: string) => STACKABLE_BADGE_IDS.includes(badgeId);

/** A player's awards of one badge that still count: expired ones don't stop a new one. */
export const currentAwards = (playerUid: string, badgeId: string) => ({
  player_uid: playerUid,
  badge_id: badgeId,
  OR: [{ expiration: null }, { expiration: { gte: new Date() } }],
});

export interface BadgeAwardInput {
  badgeId: string;
  playerUid: string;
  /** Shown to players in the badge details. */
  description?: string | null;
  /** Defaults to now. */
  earnedAt?: string | null;
}

export async function awardBadge(
  leagueId: number,
  { badgeId, playerUid, description, earnedAt }: BadgeAwardInput,
  actor: ChangeActor
) {
  const badge = await prisma.badge.findUnique({ where: { badge_id: badgeId } });
  if (!badge) throw new ServiceError('Badge not found', 404);
  if (badge.league !== 0 && badge.league !== leagueId) {
    throw new ServiceError('Badge not available for this league', 403);
  }

  const player = await prisma.players_v2.findUnique({ where: { uid: playerUid }, select: { league_id: true } });
  if (!player) throw new ServiceError('Player not found', 404);
  if (player.league_id !== leagueId) throw new ServiceError('Player does not belong to this league', 403);

  const result = await prisma.$transaction(async (tx) => {
    if (!isStackableBadge(badgeId)) {
      const existing = await tx.playerBadge.findFirst({ where: currentAwards(playerUid, badgeId) });
      if (existing) throw new ServiceError('Player already has this badge', 409);
    }
    const playerBadge = await tx.playerBadge.create({
      data: {
        player_uid: playerUid,
        badge_id: badgeId,
        earned_at: earnedAt ? new Date(earnedAt) : new Date(),
        description: description || null,
      },
    });
    // About the player, only who it is: not the note, which can say anything
    const changeId = await recordChanges(tx, leagueId, actor, [
      {
        kind: BADGE_AWARD_KIND,
        target: String(playerBadge.id),
        before: null,
        after: {
          playerUid,
          badgeId,
          badge: badge.short_description,
          earnedOn: playerBadge.earned_at.toISOString().slice(0, 10),
        },
      },
    ]);
    return { playerBadge, changeId };
  });
  await refreshRankings();
  return result;
}

/** The award is saved by now, so a cache problem must not look like a failed save. */
async function refreshRankings() {
  try {
    await revalidateBadgesCache();
  } catch (error) {
    console.error('Rankings keep showing the old badges for a while:', error);
  }
}

/** One award, if its player belongs to the league. Also when the badge is retired or the award expired. */
export const findLeagueAward = (leagueId: number, awardId: number, db: Prisma.TransactionClient = prisma) =>
  db.playerBadge.findFirst({
    where: { id: awardId, player: { league_id: leagueId } },
    include: { badge: { select: { short_description: true } } },
  });
export type LeagueAward = NonNullable<Awaited<ReturnType<typeof findLeagueAward>>>;

/** Everything needed to give the same award back. The note can be private: never show this as it is. */
export const awardSnapshot = (award: LeagueAward) => ({
  playerUid: award.player_uid,
  badgeId: award.badge_id,
  badge: award.badge.short_description,
  earnedOn: award.earned_at.toISOString().slice(0, 10),
  earnedAt: award.earned_at.toISOString(),
  note: award.description,
  expiresAt: award.expiration?.toISOString() ?? null,
  quarter: award.quarter,
  year: award.year,
  gameId: award.game_id,
  createdAt: award.CreatedAt?.toISOString() ?? null,
});

/** Otherwise the next automatic check would give the badge right back, for the same games. */
async function rememberRemoval(tx: Prisma.TransactionClient, award: LeagueAward, today: string) {
  const removed = { award_id: null, removed_on: today };
  const { count } = await tx.badgeAutoAward.updateMany({ where: { award_id: award.id }, data: removed });
  if (count > 0) return;
  const once = {
    player_uid: award.player_uid,
    badge_id: award.badge_id,
    award_key: award.earned_at.toISOString().slice(0, 10),
  };
  await tx.badgeAutoAward.upsert({
    where: { player_uid_badge_id_award_key: once },
    create: { ...once, ...removed },
    update: removed,
  });
}

/** Removes one award (one player_badges row) and nothing else. */
export async function removeBadge(leagueId: number, awardId: number, actor: ChangeActor) {
  const today = todayIn((await getLeagueConfig(leagueId)).timezone);
  const result = await prisma.$transaction(async (tx) => {
    const award = await findLeagueAward(leagueId, awardId, tx);
    // Of two removals at the same time, only one deletes the row
    const { count } = award ? await tx.playerBadge.deleteMany({ where: { id: award.id } }) : { count: 0 };
    if (!award || count !== 1) throw new ServiceError('This player does not have this badge anymore', 404);
    await rememberRemoval(tx, award, today);
    const changeId = await recordChanges(tx, leagueId, actor, [
      { kind: BADGE_AWARD_KIND, target: String(award.id), before: awardSnapshot(award), after: null },
    ]);
    return { award, changeId };
  });
  await refreshRankings();
  return result;
}
