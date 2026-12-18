import { prisma } from '@/lib/prisma';
import { ChangeActor, recordChanges } from '@/lib/services/change-log';
import { ServiceError } from '@/lib/services/errors';

/**
 * Awarding a badge to a player by hand. The admin Badges page and the league
 * assistant both award through here, so both follow the same rules and every
 * award lands in the league change log (kind "badge_award", target the id of
 * the award). There is no way to take a badge back yet.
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

  return prisma.$transaction(async (tx) => {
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
}
