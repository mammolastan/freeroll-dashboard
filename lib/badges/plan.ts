import {
  Achievement, BADGE, BIRTHDAY_DAYS_AHEAD, Mayor, RESULT_RULES, Result, VenueScore,
  addDays, birthdayText, homerEndedBy, inPlayingOrder, lastOfMonth, mayors, upcomingBirthday,
} from '@/lib/badges/rules';

/**
 * Compares the badges a league's players hold with the ones their results earn,
 * and says what should change. Pure, and only a plan: nothing carries it out yet.
 *
 * Nothing records who awarded a badge, so a badge whose rule isn't met may have
 * been given by hand on purpose. It stays. Only four kinds come off, also when
 * given by hand: The Homer, a lower Winner tier, Mayor and Happy Birthday. The
 * last two get an end date instead of being removed, so the record stays.
 */

export interface PlanPlayer {
  uid: string;
  birthday: string | null;
  results: Result[];
}

export interface HeldBadge {
  id: number;
  playerUid: string;
  badgeId: string;
  day: string;
  /** Last day it counts, if it has one. */
  until: string | null;
  description: string | null;
}

export interface PlanInput {
  /** Today in the league's time zone. */
  today: string;
  players: PlanPlayer[];
  held: HeldBadge[];
}

export interface Award extends Achievement {
  playerUid: string;
  badgeId: string;
  until: string | null;
}

export interface BadgePlan {
  award: Award[];
  remove: { held: HeldBadge; reason: string }[];
  setEnd: { held: HeldBadge; until: string }[];
  /** Kept although the results don't earn it: given by hand, or by the old scripts' mistakes. */
  keptUnearned: HeldBadge[];
}

/**
 * A new badge needs games of the last two years only, as in the old scripts. So a
 * streak that started before a long break doesn't count, and nobody suddenly gets
 * a badge for long ago. Winner counts all wins.
 */
const YEARS_BACK = 2;
const WINNER_TIERS: string[] = [BADGE.winner, BADGE.winner10, BADGE.winner30];

export function planBadges({ today, players, held }: PlanInput): BadgePlan {
  const plan: BadgePlan = { award: [], remove: [], setEnd: [], keptUnearned: [] };
  const since = `${Number(today.slice(0, 4)) - YEARS_BACK}${today.slice(4)}`;
  const heldBy = new Map<string, HeldBadge[]>();
  for (const badge of held) heldBy.set(badge.playerUid, [...(heldBy.get(badge.playerUid) ?? []), badge]);

  for (const player of players) {
    const results = inPlayingOrder(player.results);
    const recent = results.filter((r) => r.day >= since);
    const all = heldBy.get(player.uid) ?? [];
    const current = all.filter((b) => b.until === null || b.until >= today);
    const of = (badgeId: string) => current.filter((b) => b.badgeId === badgeId);
    const award = (badgeId: string, achievement: Achievement, until: string | null = null) =>
      plan.award.push({ playerUid: player.uid, badgeId, until, ...achievement });

    const earned = new Map(RESULT_RULES.map((rule) => [rule.badgeId, rule.earned(results)]));

    // Winner: only the highest tier, whether it was earned or given early by hand
    const tier = WINNER_TIERS.findLastIndex((id) => earned.get(id)!.length > 0);
    const heldTier = WINNER_TIERS.findLastIndex((id) => of(id).length > 0);
    if (tier > heldTier) award(WINNER_TIERS[tier], earned.get(WINNER_TIERS[tier])![0]);
    WINNER_TIERS.forEach((id, i) => {
      if (i >= Math.max(tier, heldTier)) return;
      for (const badge of of(id)) plan.remove.push({ held: badge, reason: 'Has a higher Winner badge' });
    });

    const homerKept = of(BADGE.homer).filter((badge) => {
      const end = homerEndedBy(results, badge.day);
      if (end) plan.remove.push({ held: badge, reason: `Placed ${end.placement} at ${end.venue} on ${end.day}` });
      return !end;
    });

    for (const { badgeId, earned: rule } of RESULT_RULES) {
      if (WINNER_TIERS.includes(badgeId)) continue;
      const holds = badgeId === BADGE.homer ? homerKept.length > 0 : of(badgeId).length > 0;
      const [first] = rule(recent);
      if (!holds && first) award(badgeId, first);
    }

    for (const badge of current) {
      const isLeaving = plan.remove.some((r) => r.held === badge);
      if (!isLeaving && earned.get(badge.badgeId)?.length === 0) plan.keptUnearned.push(badge);
    }

    // Happy Birthday. It counts through the day after, so that it is still there
    // late in the evening of the birthday: the site compares days in UTC
    const birthday = upcomingBirthday(player.birthday, today);
    const hasIt = birthday && all.some((b) => b.badgeId === BADGE.birthday && b.day >= addDays(birthday, -BIRTHDAY_DAYS_AHEAD));
    if (birthday && !hasIt) {
      award(BADGE.birthday, { day: today, description: birthdayText(player.birthday!) }, addDays(birthday, 1));
    }
    for (const badge of all.filter((b) => b.badgeId === BADGE.birthday && !b.until)) {
      // Without a known birthday, the latest it can have been when it was given
      const day = upcomingBirthday(player.birthday, badge.day) ?? addDays(badge.day, BIRTHDAY_DAYS_AHEAD);
      plan.setEnd.push({ held: badge, until: addDays(day, 1) });
    }

    for (const badge of all.filter((b) => b.badgeId === BADGE.mayor && !b.until)) {
      plan.setEnd.push({ held: badge, until: lastOfMonth(badge.day) });
    }
  }
  return plan;
}

/**
 * This month's mayors next to the ones last month's results give. Apart from
 * planBadges, as it goes by venue: one player can be mayor of several.
 */
export function planMayors(venueScores: VenueScore[], held: HeldBadge[], today: string) {
  const current = held.filter((b) => b.badgeId === BADGE.mayor && b.day.slice(0, 7) === today.slice(0, 7));
  const expected = mayors(venueScores, today);
  const isFor = (badge: HeldBadge, mayor: Mayor) =>
    badge.playerUid === mayor.playerUid && !!badge.description?.startsWith(`Mayor of ${mayor.venue} for `);
  return {
    missing: expected.filter((mayor) => !current.some((badge) => isFor(badge, mayor))),
    unearned: current.filter((badge) => !expected.some((mayor) => isFor(badge, mayor))),
  };
}
