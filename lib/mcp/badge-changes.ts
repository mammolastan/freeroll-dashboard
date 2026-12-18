import { z } from 'zod';
import { badgesForLeague } from '@/lib/league-badges';
import { getLeagueConfig } from '@/lib/league-config';
import { ChangeContext, registerChangeKind } from '@/lib/mcp/changes';
import type { McpLeague } from '@/lib/mcp/config';
import { findLeaguePlayer } from '@/lib/mcp/players';
import {
  assistantActor,
  ChangeInputError,
  quoted,
  refusedIfRulesSayNo,
  RISK_TEXT,
  waitForOwner,
} from '@/lib/mcp/setup-changes';
import { prisma } from '@/lib/prisma';
import { awardBadge, BADGE_AWARD_KIND, currentAwards, isStackableBadge } from '@/lib/services/badges';

/**
 * Awarding a badge by hand through the assistant, as on the admin Badges page:
 * medium risk, one award per change. Taking a badge back is not offered: the
 * admin pages can't do it either, only the platform operator can.
 *
 * Stricter than the admin page: the badge must be switched on, and so must
 * Display Badges, because otherwise nobody would see the award.
 */

export const badgeAwardInput = z.object({
  player_uid: z.string().trim().min(1).max(50).describe("The player's uid from find_players."),
  badge: z.string().trim().min(1).max(100).describe('The name or id of the badge, from list_badges.'),
  reason: z
    .string()
    .trim()
    .max(300)
    .optional()
    .describe(
      'A short note in the owner\'s words, for example "Winner of the March charity tournament". Players see it in the badge details. Leave out if the owner gave none.'
    ),
  earned_on: z.iso
    .date()
    .optional()
    .describe('The day it was earned, YYYY-MM-DD, for example the date of the tournament. Leave out for today.'),
});
export type BadgeAwardToolInput = z.infer<typeof badgeAwardInput>;

type Payload = { playerUid: string; badgeId: string; earnedOn: string; reason: string | null };

/** Today in the league's own time zone. */
const leagueToday = (timeZone: string) => new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date());

const longDate = (day: string) =>
  new Intl.DateTimeFormat('en-US', { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(day));

async function readBadge(league: McpLeague, wanted: string) {
  const badges = await prisma.badge.findMany({
    where: badgesForLeague(league.id),
    select: { badge_id: true, short_description: true, criteria: true },
  });
  const name = wanted.toLowerCase();
  const byId = badges.filter((b) => b.badge_id === wanted);
  const matches = byId.length ? byId : badges.filter((b) => b.short_description.trim().toLowerCase() === name);
  if (matches.length === 0) {
    throw new ChangeInputError(
      `Not proposed. ${league.name} cannot award a badge called "${wanted}". Call list_badges for the ones it can award; leagues cannot create their own.`
    );
  }
  if (matches.length > 1) {
    throw new ChangeInputError(
      `Not proposed. ${league.name} can award ${matches.length} badges called "${wanted}". Ask the owner which one, and give its id from list_badges.`
    );
  }
  return matches[0];
}

/**
 * The awards that would make this one a duplicate: any current one, or for a
 * badge that can be earned again, one for the same day.
 */
const sameAward = (playerUid: string, badgeId: string, earnedOn: string) =>
  prisma.playerBadge.findMany({
    where: {
      ...currentAwards(playerUid, badgeId),
      ...(isStackableBadge(badgeId) && {
        earned_at: { gte: new Date(earnedOn), lte: new Date(`${earnedOn}T23:59:59Z`) },
      }),
    },
    select: { id: true, earned_at: true },
    orderBy: { id: 'asc' },
  });

export async function proposeBadgeAward(context: ChangeContext, input: BadgeAwardToolInput) {
  const { league } = context;
  const config = await getLeagueConfig(league.id);
  if (!config.badgesEnabled) {
    throw new ChangeInputError(
      `Not proposed. Badges are switched off for ${league.name} ("Display Badges"), so nobody would see the award. If the owner wants badges, propose switching on badgesEnabled with propose_setting_change first.`
    );
  }

  const player = await findLeaguePlayer(league, input.player_uid);
  if (!player) {
    throw new ChangeInputError(`Not proposed. ${league.name} has no player with that uid. Call find_players.`);
  }
  const who = `${player.name || 'a player without a name'}${player.nickname ? ` ("${player.nickname}")` : ''}`;
  const badge = await readBadge(league, input.badge);

  const today = leagueToday(config.timezone);
  const earnedOn = input.earned_on ?? today;
  if (earnedOn > today) throw new ChangeInputError('Not proposed. The day a badge was earned cannot be in the future.');

  const [same] = await sameAward(player.uid, badge.badge_id, earnedOn);
  if (same) {
    const since = longDate(same.earned_at.toISOString().slice(0, 10));
    throw new ChangeInputError(
      isStackableBadge(badge.badge_id)
        ? `Not proposed. ${who} already has the badge "${badge.short_description}" for ${since}. It can be earned more than once, but not twice for the same day: ask the owner which day this one is for, and give earned_on.`
        : `Not proposed. ${who} already has the badge "${badge.short_description}", earned on ${since}. A player can have it only once.`
    );
  }

  const reason = input.reason || null;
  const onTv = config.tvScreenSettings.featuredModules.recentBadges;
  const affects = [
    `It shows on the player's profile and in the season rankings${
      onTv ? ', and on the Recent Badges slide of the TV screen while it is one of the latest' : ''
    }. It never changes points.`,
    'It cannot be taken back here or on the admin pages: only the platform operator can remove it.',
  ].join(' ');

  const payload: Payload = { playerUid: player.uid, badgeId: badge.badge_id, earnedOn, reason };
  return waitForOwner(context, BADGE_AWARD_KIND, payload, 'medium', {
    summary: [
      `Award the badge "${badge.short_description}" to ${who} in ${league.name}.`,
      `It is recorded as earned on ${longDate(earnedOn)}.`,
      reason ? `Note that players can read: ${quoted(reason)}.` : 'No note.',
      affects,
      RISK_TEXT.medium,
    ].join(' '),
    player: { uid: player.uid, name: player.name, nickname: player.nickname },
    badge: { id: badge.badge_id, name: badge.short_description, howToEarn: badge.criteria },
    earnedOn,
    note: reason,
    affects,
    risk: 'medium',
  });
}

registerChangeKind<Payload>(BADGE_AWARD_KIND, {
  // Only this award: whether the badge can still be given to this player, and
  // whether they got it meanwhile. Other players, other badges and (for a badge
  // that can be earned again) other days don't make it stale.
  async currentValues({ league }, { playerUid, badgeId, earnedOn }) {
    const [{ badgesEnabled }, badge, player, awards] = await Promise.all([
      getLeagueConfig(league.id),
      prisma.badge.findFirst({
        where: { badge_id: badgeId, ...badgesForLeague(league.id) },
        select: { short_description: true },
      }),
      findLeaguePlayer(league, playerUid),
      sameAward(playerUid, badgeId, earnedOn),
    ]);
    return {
      badgesEnabled,
      badge: badge?.short_description ?? null,
      player: player?.uid ?? null,
      awards: awards.map((award) => award.id),
    };
  },

  async apply(context, { playerUid, badgeId, earnedOn, reason }, changeId) {
    await refusedIfRulesSayNo(() =>
      awardBadge(
        context.league.id,
        { playerUid, badgeId, description: reason, earnedAt: earnedOn },
        assistantActor(context, changeId)
      )
    );
    return {
      awarded: { playerUid, badgeId, earnedOn },
      nextStep: 'Tell the owner the badge was awarded. The award is in the league change log (list_recent_changes).',
    };
  },
});
