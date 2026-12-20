import {
  Achievement, BADGE, BIRTHDAY_DAYS_AHEAD, RESULT_RULES, Result, VenueScore,
  addDays, birthdayText, firstOfMonth, homerEndedBy, inPlayingOrder, lastOfMonth, mayors, upcomingBirthday,
} from '@/lib/badges/rules';

/**
 * Compares the badges a league's players hold with the ones their results earn,
 * and says what should change. Pure: lib/services/badge-checks.ts carries it out.
 *
 * A badge the site awarded itself follows the results: when a game is undone or
 * corrected and the badge is no longer earned, it comes off. Any other badge may
 * have been given by hand on purpose and stays, except for four kinds that always
 * come off: The Homer, a lower Winner tier, Mayor and Happy Birthday. The last
 * two get an end date instead of being removed, so the record stays.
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
  /** What the site awarded it for; null when it was given by hand, or before the site did this. */
  autoKey: string | null;
  /** It moved here in a player merge that can still be undone, for which it must not be removed. */
  locked: boolean;
}

/** A badge a person removed, so that it isn't given back for the same games. */
export interface RemovedBadge {
  playerUid: string;
  badgeId: string;
  key: string;
  removedOn: string;
}

export interface PlanInput {
  /** Today in the league's time zone. */
  today: string;
  players: PlanPlayer[];
  held: HeldBadge[];
  removed: RemovedBadge[];
  /** Of last month, for the mayors. Null when only some players were loaded: leave mayors alone. */
  venueScores: VenueScore[] | null;
}

export interface Award extends Achievement {
  playerUid: string;
  badgeId: string;
  /** Unique per player and badge: the same thing is never awarded twice. */
  key: string;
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
const RESULTS_CHANGED = 'The results no longer earn it';

function groupByPlayer<T extends { playerUid: string }>(list: T[]): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of list) {
    const group = groups.get(item.playerUid);
    if (group) group.push(item);
    else groups.set(item.playerUid, [item]);
  }
  return groups;
}

export function planBadges(input: PlanInput): BadgePlan {
  const plan: BadgePlan = { award: [], remove: [], setEnd: [], keptUnearned: [] };
  const heldBy = groupByPlayer(input.held);
  const removedBy = groupByPlayer(input.removed);
  for (const player of input.players) {
    planPlayer(plan, player, heldBy.get(player.uid) ?? [], removedBy.get(player.uid) ?? [], input.today);
  }
  if (input.venueScores) planMayors(plan, input.venueScores, input);
  plan.remove = plan.remove.filter(({ held }) => !held.locked);
  return plan;
}

function planPlayer(plan: BadgePlan, player: PlanPlayer, all: HeldBadge[], removed: RemovedBadge[], today: string) {
  const results = inPlayingOrder(player.results);
  const since = `${Number(today.slice(0, 4)) - YEARS_BACK}${today.slice(4)}`;
  const earned = new Map(RESULT_RULES.map((rule) => [rule.badgeId, rule.earned(results)]));

  const award = (badgeId: string, achievement: Achievement, key = achievement.day, until: string | null = null) =>
    plan.award.push({ playerUid: player.uid, badgeId, key, until, ...achievement });
  /** Only games after this day count for a badge that a person removed. */
  const removedOn = (badgeId: string) =>
    removed.filter((r) => r.badgeId === badgeId).reduce((latest, r) => (r.removedOn > latest ? r.removedOn : latest), '');

  const leaving = new Set<HeldBadge>();
  const remove = (held: HeldBadge, reason: string) => {
    leaving.add(held);
    plan.remove.push({ held, reason });
  };
  const current = all.filter((b) => b.until === null || b.until >= today);
  const of = (badgeId: string) => current.filter((b) => b.badgeId === badgeId && !leaving.has(b));

  for (const badge of of(BADGE.homer)) {
    const end = homerEndedBy(results, badge.day);
    if (end) remove(badge, `Placed ${end.placement} at ${end.venue} on ${end.day}`);
  }
  for (const badge of current) {
    if (badge.autoKey && !leaving.has(badge) && earned.get(badge.badgeId)?.length === 0) remove(badge, RESULTS_CHANGED);
  }

  // Winner: only the highest tier, whether it was earned or given early by hand.
  // One a person removed doesn't make way for a lower one
  const tier = WINNER_TIERS.findLastIndex((id) => earned.get(id)!.length > 0);
  const heldTier = WINNER_TIERS.findLastIndex((id) => of(id).length > 0);
  if (tier > heldTier) {
    const [won] = earned.get(WINNER_TIERS[tier])!;
    if (won.day > removedOn(WINNER_TIERS[tier])) award(WINNER_TIERS[tier], won);
  }
  WINNER_TIERS.slice(0, Math.max(tier, heldTier, 0)).forEach((id) => {
    for (const badge of of(id)) remove(badge, 'Has a higher Winner badge');
  });

  for (const { badgeId, earned: rule } of RESULT_RULES) {
    if (WINNER_TIERS.includes(badgeId) || of(badgeId).length > 0) continue;
    const after = removedOn(badgeId);
    const [first] = rule(results.filter((r) => r.day >= since && r.day > after));
    if (first) award(badgeId, first);
  }

  for (const badge of current) {
    if (!leaving.has(badge) && earned.get(badge.badgeId)?.length === 0) plan.keptUnearned.push(badge);
  }

  // Happy Birthday. It counts through the day after, so that it is still there
  // late in the evening of the birthday: the site compares days in UTC
  const birthday = upcomingBirthday(player.birthday, today);
  if (birthday) {
    const from = addDays(birthday, -BIRTHDAY_DAYS_AHEAD);
    const hadIt =
      all.some((b) => b.badgeId === BADGE.birthday && b.day >= from) ||
      removed.some((r) => r.badgeId === BADGE.birthday && r.key >= from);
    if (!hadIt) {
      award(BADGE.birthday, { day: today, description: birthdayText(player.birthday!) }, birthday, addDays(birthday, 1));
    }
  }
  for (const badge of all.filter((b) => b.until === null)) {
    if (badge.badgeId === BADGE.birthday) {
      // Without a known birthday, the latest it can have been when it was given
      const day = upcomingBirthday(player.birthday, badge.day) ?? addDays(badge.day, BIRTHDAY_DAYS_AHEAD);
      plan.setEnd.push({ held: badge, until: addDays(day, 1) });
    }
    if (badge.badgeId === BADGE.mayor) plan.setEnd.push({ held: badge, until: lastOfMonth(badge.day) });
  }
}

/** By venue, not by player: one player can be mayor of several, and a venue has one. */
function planMayors(plan: BadgePlan, scores: VenueScore[], { today, held, removed }: PlanInput) {
  const month = firstOfMonth(today);
  const left = new Set(held.filter((b) => b.badgeId === BADGE.mayor && firstOfMonth(b.day) === month));
  for (const { venueId, venue, ...mayor } of mayors(scores, today)) {
    const key = `${month.slice(0, 7)} ${venueId}`;
    const ofVenue = [...left].filter((b) =>
      b.autoKey ? b.autoKey === key : b.description?.startsWith(`Mayor of ${venue} for `)
    );
    const kept = ofVenue.find((b) => b.autoKey === null || b.playerUid === mayor.playerUid);
    if (kept) left.delete(kept);
    const wasRemoved = removed.some(
      // The day is the key of one from before the site awarded them itself
      (r) => r.badgeId === BADGE.mayor && r.playerUid === mayor.playerUid && (r.key === key || r.key === month)
    );
    if (!kept && !wasRemoved) plan.award.push({ badgeId: BADGE.mayor, key, ...mayor });
  }
  for (const badge of left) if (badge.autoKey) plan.remove.push({ held: badge, reason: RESULTS_CHANGED });
}
