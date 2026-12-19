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
import {
  awardBadge,
  awardSnapshot,
  BADGE_AWARD_KIND,
  currentAwards,
  findLeagueAward,
  isStackableBadge,
  removeBadge,
} from '@/lib/services/badges';

/**
 * Awarding a badge by hand through the assistant, as on the admin Badges page,
 * and removing one: medium risk, one award per change. Removing is an exception
 * to "deleting is done on the admin pages", because no admin page can do it. The
 * change log keeps what was removed.
 *
 * Awarding is stricter than the admin page: the badge must be switched on, and so must
 * Display Badges, because otherwise nobody would see the award. It also needs a
 * note, which is optional on the admin page.
 */

const NOTE_NEEDED =
  'Every badge needs a short note that says what it was earned for; players see it in the badge details. Ask the owner for one and give an example that fits the badge, such as "Winner of the March charity tournament". Do not make one up.';

export const badgeAwardInput = z.object({
  player_uid: z.string().trim().min(1).max(50).describe("The player's uid from find_players."),
  badge: z.string().trim().min(1).max(100).describe('The name or id of the badge, from list_badges.'),
  reason: z
    .string({ error: NOTE_NEEDED })
    .trim()
    .min(1, { error: NOTE_NEEDED })
    .max(300)
    .describe(
      'Required: a short note saying what the badge was earned for, for example "Winner of the March charity tournament". Players see it in the badge details. Use the owner\'s words, or wording they agreed to; if they gave none, ask for it and never fill one in yourself.'
    ),
  earned_on: z.iso
    .date()
    .optional()
    .describe('The day it was earned, YYYY-MM-DD, for example the date of the tournament. Leave out for today.'),
});
export type BadgeAwardToolInput = z.infer<typeof badgeAwardInput>;

type Payload = { playerUid: string; badgeId: string; earnedOn: string; reason: string };

/** Today in the league's own time zone. */
const leagueToday = (timeZone: string) => new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date());

const longDate = (day: string) =>
  new Intl.DateTimeFormat('en-US', { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(day));

const nameOf = ({ name, nickname }: { name: string; nickname: string | null }) =>
  `${name || 'a player without a name'}${nickname ? ` ("${nickname}")` : ''}`;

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
      `Not proposed. Badges are switched off for ${league.name} ("Display Badges"), so nobody would see the award. If the owner wants badges, propose switching on badgesEnabled with propose_setting_change first, or the owner does it on the Badges page.`
    );
  }

  const player = await findLeaguePlayer(league, input.player_uid);
  if (!player) {
    throw new ChangeInputError(`Not proposed. ${league.name} has no player with that uid. Call find_players.`);
  }
  const who = nameOf(player);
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

  const { reason } = input;
  const onTv = config.tvScreenSettings.featuredModules.recentBadges;
  const affects = [
    `It shows on the player's profile and in the season rankings${
      onTv ? ', and on the Recent Badges slide of the TV screen while it is one of the latest' : ''
    }. It never changes points.`,
    'If it turns out to be a mistake, it can be removed here in the chat (propose_badge_removal). The admin pages have no button for that.',
  ].join(' ');

  const payload: Payload = { playerUid: player.uid, badgeId: badge.badge_id, earnedOn, reason };
  return waitForOwner(context, BADGE_AWARD_KIND, payload, 'medium', {
    summary: [
      `Award the badge "${badge.short_description}" to ${who} in ${league.name}.`,
      `It is recorded as earned on ${longDate(earnedOn)}.`,
      `Note that players can read: ${quoted(reason)}.`,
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

// ---------------------------------------------------------------- removing one

const BADGE_REMOVAL_KIND = 'badge_removal';

export const badgeRemovalInput = z.object({
  player_uid: z.string().trim().min(1).max(50).describe("The player's uid from find_players."),
  award_id: z
    .int()
    .positive()
    .max(2_147_483_647)
    .describe('The awardId of the exact award, from the badges of that player in find_players.'),
});
type Removal = z.infer<typeof badgeRemovalInput>;

const dayOf = (date: Date) => longDate(date.toISOString().slice(0, 10));

/** The award, only if it is this player's and the player is in the league. */
async function readAward(league: McpLeague, { player_uid, award_id }: Removal) {
  const award = await findLeagueAward(league.id, award_id);
  return award?.player_uid === player_uid ? award : null;
}

export async function proposeBadgeRemoval(context: ChangeContext, input: Removal) {
  const { league } = context;
  const player = await findLeaguePlayer(league, input.player_uid);
  if (!player) {
    throw new ChangeInputError(`Not proposed. ${league.name} has no player with that uid. Call find_players.`);
  }
  const who = nameOf(player);
  const award = await readAward(league, input);
  if (!award) {
    throw new ChangeInputError(
      `Not proposed. ${who} has no badge award with that id. Call find_players for the badges they have now, each with its awardId and date.`
    );
  }

  const badge = award.badge.short_description;
  const [config, awardable, others] = await Promise.all([
    getLeagueConfig(league.id),
    prisma.badge.count({ where: { badge_id: award.badge_id, ...badgesForLeague(league.id) } }),
    prisma.playerBadge.findMany({
      where: { player_uid: player.uid, badge_id: award.badge_id, NOT: { id: award.id } },
      select: { earned_at: true },
      orderBy: [{ earned_at: 'asc' }, { id: 'asc' }],
    }),
  ]);

  const expired = award.expiration !== null && award.expiration < new Date();
  const onTv = config.tvScreenSettings.featuredModules.recentBadges;
  const affects = [
    !config.badgesEnabled
      ? 'Badges are switched off for the league, so players do not see it now; once it is removed it will not come back when badges are switched on again.'
      : expired
        ? `It has expired, so it no longer shows on the player's profile or in the season rankings${onTv ? '; it also goes from the Recent Badges slide of the TV screen, if it is there' : ''}.`
        : `It disappears from the player's profile and the season rankings${onTv ? ', and from the Recent Badges slide of the TV screen if it is there' : ''}.`,
    "The player's points don't change.",
    others.length > 0 &&
      `${who} keeps ${others.length === 1 ? 'the other award' : `the ${others.length} other awards`} of this badge, earned on ${others.map((o) => dayOf(o.earned_at)).join(', ')}.`,
    awardable > 0
      ? 'If it turns out to be a mistake, it can be awarded again.'
      : 'This badge can no longer be awarded, so the league cannot give it again.',
  ]
    .filter(Boolean)
    .join(' ');

  const payload: Removal = { player_uid: player.uid, award_id: award.id };
  return waitForOwner(context, BADGE_REMOVAL_KIND, payload, 'medium', {
    summary: [
      `Remove the badge "${badge}", earned on ${dayOf(award.earned_at)}, from ${who} in ${league.name}.`,
      award.description ? `Its note: ${quoted(award.description)}.` : 'It has no note.',
      affects,
      RISK_TEXT.medium,
    ].join(' '),
    player: { uid: player.uid, name: player.name, nickname: player.nickname },
    badge: { id: award.badge_id, name: badge },
    awardId: award.id,
    earnedOn: award.earned_at.toISOString().slice(0, 10),
    note: award.description,
    affects,
    risk: 'medium',
  });
}

registerChangeKind<Removal>(BADGE_REMOVAL_KIND, {
  // Only this award, as the owner saw it. Not whether badges are on or the badge
  // can still be given: a removal has to work then too.
  async currentValues({ league }, removal) {
    const award = await readAward(league, removal);
    return award && awardSnapshot(award);
  },

  async apply(context, { award_id }, changeId) {
    const { award } = await refusedIfRulesSayNo(() =>
      removeBadge(context.league.id, award_id, assistantActor(context, changeId))
    );
    return {
      removed: { playerUid: award.player_uid, badgeId: award.badge_id, awardId: award.id },
      nextStep:
        'Tell the owner the badge was removed. The removal is in the league change log (list_recent_changes). A browser that already had the rankings open may show it until the page is refreshed.',
    };
  },
});
