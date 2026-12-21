// The badge rules and the plan made from them. Needs no database.
//
//   npm run test:badges
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { todayIn } from '../../lib/badges/load';
import { HeldBadge, PlanPlayer, RemovedBadge, planBadges } from '../../lib/badges/plan';
import {
  BADGE, RESULT_RULES, Result, VenueScore, homerEndedBy, inPlayingOrder, lastOfMonth, mayors, upcomingBirthday,
} from '../../lib/badges/rules';

let nextGame = 1;
const game = (day: string, placement: number, more: Partial<Result> = {}): Result => ({
  gameId: nextGame++, day, time: null, venueId: 1, venue: 'Pub', placement, players: 20, ...more,
});
const day = (n: number) => `2026-05-${String(n).padStart(2, '0')}`;
/** One game a day from May 1. */
const row = (...placements: number[]) => placements.map((p, i) => game(day(i + 1), p));
const times = (n: number, placement: number) => Array<number>(n).fill(placement);
const earned = (badgeId: string, results: Result[]) =>
  RESULT_RULES.find((r) => r.badgeId === badgeId)!.earned(inPlayingOrder(results));

const player = (results: Result[], birthday: string | null = null): PlanPlayer => ({ uid: 'p', birthday, results });
let nextBadge = 1;
const holds = (badgeId: string, earnedOn: string, more: Partial<HeldBadge> = {}): HeldBadge => ({
  id: nextBadge++, playerUid: 'p', badgeId, day: earnedOn, until: null, description: null, autoKey: null, locked: false, ...more,
});
const plan = (
  results: Result[], held: HeldBadge[] = [], today = '2026-06-15', birthday: string | null = null, removed: RemovedBadge[] = []
) => planBadges({ today, players: [player(results, birthday)], held, removed, venueScores: null });
const removal = (badgeId: string, removedOn: string, key = removedOn): RemovedBadge => ({ playerUid: 'p', badgeId, key, removedOn });
const awarded = (p: ReturnType<typeof plan>) => p.award.map((a) => a.badgeId);

test('games of one day are sorted by start time, or as entered when one has none', () => {
  const late = game(day(1), 1, { time: '21:00:00' });
  const early = game(day(1), 2, { time: '18:00:00' });
  assert.deepEqual(inPlayingOrder([late, early]), [early, late]);
  const untimed = game(day(1), 3);
  assert.deepEqual(inPlayingOrder([untimed, early, late]), [late, early, untimed]);
});

test('a worse result later on the same day breaks a streak', () => {
  const nine = row(...times(9, 5));
  assert.equal(earned(BADGE.streaker, [...nine, game(day(10), 5)])[0].day, day(10));
  // What the old scripts missed
  assert.deepEqual(earned(BADGE.streaker, [...nine, game(day(9), 22), game(day(10), 5)]), []);
  assert.deepEqual(earned(BADGE.bubbleBoy, [...row(9, 9), game(day(2), 14), game(day(3), 9)]), []);
});

test('Streaker counts 8th place as a final table, not 9th', () => {
  assert.equal(earned(BADGE.streaker, row(...times(10, 8))).length, 1);
  assert.equal(earned(BADGE.streaker, row(...times(9, 8), 9)).length, 0);
});

test('Hat-trick needs three wins in a row', () => {
  assert.equal(earned(BADGE.hatTrick, row(1, 1, 2, 1)).length, 0);
  const [first] = earned(BADGE.hatTrick, row(2, 1, 1, 1));
  assert.equal(first.day, day(4));
  assert.equal(first.description, '3 consecutive game wins: Pub → Pub → Pub (2026-05-02 to 2026-05-04)');
});

test('The Regular looks at one venue only', () => {
  const away = { venueId: 2, venue: 'Bar' };
  assert.equal(earned(BADGE.regular, [...row(1, 1), game(day(3), 12, away), game(day(4), 1)]).length, 1);
  assert.equal(earned(BADGE.regular, [...row(1, 1), game(day(3), 1, away)]).length, 0);
  assert.equal(earned(BADGE.regular, row(1, 1, 5, 1)).length, 0);
});

test('Bridesmaid: three in a row, or five in a calendar quarter', () => {
  assert.equal(earned(BADGE.bridesmaid, row(2, 2, 2))[0].description, 'Placed 2nd 3 times in a row');
  assert.equal(earned(BADGE.bridesmaid, row(2, 5, 2, 5, 2, 5, 2, 5, 2))[0].description, 'Placed 2nd 5 times in Q2 2026');
  // October 1 is in Q4, whatever the time zone of the computer
  const overTheEdge = ['2024-08-26', '2024-09-12', '2024-09-23', '2024-09-26', '2024-10-01'].flatMap((d, i) => [
    game(d, 2), game(d, 10 + i),
  ]);
  assert.deepEqual(earned(BADGE.bridesmaid, overTheEdge), []);
});

test('Bubble Boy: nine ninths in a quarter are not enough, ten are', () => {
  const alternating = (n: number) => Array.from({ length: n }, (_, i) => [game(day(i + 1), 9), game(day(i + 1), 3)]).flat();
  assert.equal(earned(BADGE.bubbleBoy, alternating(9)).length, 0);
  assert.equal(earned(BADGE.bubbleBoy, alternating(10))[0].day, day(10));
});

test('Phoenix: a win right after a bottom-3 finish in a game of more than 16', () => {
  assert.equal(earned(BADGE.phoenix, row(18, 1))[0].description, 'Rose from 18/20 at Pub to win at Pub');
  assert.equal(earned(BADGE.phoenix, row(17, 1)).length, 0);
  assert.equal(earned(BADGE.phoenix, row(18, 4, 1)).length, 0);
  assert.equal(earned(BADGE.phoenix, [game(day(1), 16, { players: 16 }), game(day(2), 1)]).length, 0);
});

test('Triple Crown is earned on the day of the third venue, within one quarter', () => {
  const at = (d: string, venueId: number) => game(d, 1, { venueId });
  assert.deepEqual(
    earned(BADGE.tripleCrown, [at(day(1), 1), at(day(2), 1), at(day(3), 2), at(day(4), 3), at(day(5), 4)]).map((a) => a.day),
    [day(4)]
  );
  assert.equal(earned(BADGE.tripleCrown, [at('2026-06-29', 1), at('2026-06-30', 2), at('2026-07-01', 3)]).length, 0);
});

test('Winner: only the highest tier, and lower ones come off', () => {
  assert.deepEqual(awarded(plan(row(1, 5))), [BADGE.winner]);
  const ten = row(...Array.from({ length: 20 }, (_, i) => (i % 2 ? 12 : 1)));
  const low = holds(BADGE.winner, day(1));
  const upgrade = plan(ten, [low]);
  assert.ok(awarded(upgrade).includes(BADGE.winner10));
  assert.ok(!awarded(upgrade).includes(BADGE.winner));
  assert.deepEqual(upgrade.remove.map((r) => r.held), [low]);
});

test('a 10+ badge given early stays, with no 1+ badge beneath it', () => {
  const early = holds(BADGE.winner10, day(1));
  const p = plan(row(1, 5), [early]);
  assert.deepEqual(awarded(p), []);
  assert.deepEqual(p.remove, []);
  assert.deepEqual(p.keptUnearned, [early]);
});

test('The Homer is earned by ten games without a final table, and ends at the next one', () => {
  const ten = row(...times(10, 12));
  assert.deepEqual(awarded(plan(ten)), [BADGE.homer]);
  const held = holds(BADGE.homer, day(10));
  assert.deepEqual(plan(ten, [held]).remove, []);
  const after = plan([...ten, game(day(11), 8)], [held]);
  assert.deepEqual(after.remove.map((r) => r.held), [held]);
  assert.deepEqual(awarded(after), []);
});

test('The Homer given by hand also ends at a final table, but not at one before it', () => {
  assert.equal(homerEndedBy(row(3, 12, 12), day(2)), undefined);
  assert.equal(homerEndedBy(row(12, 12, 3), day(2))?.day, day(3));
  // Same day: before the tenth game it doesn't count, after it does
  const ten = row(...times(10, 12));
  assert.equal(homerEndedBy(inPlayingOrder([...ten, game(day(10), 4)]), day(10))?.placement, 4);
});

test('a badge the results do not earn stays', () => {
  const given = holds(BADGE.streaker, day(1));
  const p = plan(row(12), [given]);
  assert.deepEqual([p.remove, p.keptUnearned], [[], [given]]);
});

test('a badge is not given twice, and not for games of more than two years ago', () => {
  assert.ok(!awarded(plan(row(1, 1, 1), [holds(BADGE.hatTrick, day(3))])).includes(BADGE.hatTrick));
  assert.ok(awarded(plan(row(1, 1, 1))).includes(BADGE.hatTrick));
  assert.ok(!awarded(plan(row(1, 1, 1), [], '2028-06-15')).includes(BADGE.hatTrick));
});

test('a streak that started more than two years ago does not earn a new badge', () => {
  const old = row(...times(9, 12)).map((r) => ({ ...r, day: r.day.replace('2026', '2023') }));
  assert.deepEqual(awarded(plan([...old, game(day(1), 12)])), []);
  // One already held is still earned: it isn't listed as a mistake
  const held = holds(BADGE.homer, day(1));
  const p = plan([...old, game(day(1), 12)], [held]);
  assert.deepEqual([p.remove, p.keptUnearned], [[], []]);
});

test('a badge the site awarded comes off when the results change; one given by hand stays', () => {
  const auto = holds(BADGE.hatTrick, day(3), { autoKey: day(3) });
  assert.deepEqual(plan(row(1, 1, 1), [auto, holds(BADGE.winner, day(1))]).remove, []);
  assert.deepEqual(plan(row(1, 1, 2), [auto, holds(BADGE.winner, day(1))]).remove.map((r) => r.held), [auto]);
  // The tenth win is undone: back to the lower tier
  const nine = row(...Array.from({ length: 18 }, (_, i) => (i % 2 ? 12 : 1)));
  const back = plan(nine, [holds(BADGE.winner10, day(19), { autoKey: day(19) })]);
  assert.equal(back.remove.length, 1);
  assert.deepEqual(awarded(back), [BADGE.winner]);
});

test('a badge a person removed needs new games to be earned again', () => {
  const won = [holds(BADGE.winner, day(1)), holds(BADGE.regular, day(3))];
  const gone = [removal(BADGE.hatTrick, day(5))];
  const check = (...placements: number[]) => awarded(plan(row(...placements), won, undefined, null, gone));
  assert.deepEqual(check(1, 1, 1), []);
  assert.deepEqual(check(1, 1, 1, 5, 5, 1), [], 'the old wins do not count any more');
  assert.deepEqual(check(1, 1, 1, 5, 5, 1, 1, 1), [BADGE.hatTrick]);
  assert.deepEqual(awarded(plan(row(1), [], undefined, null, [removal(BADGE.winner, day(5))])), []);
  assert.deepEqual(plan([], [], '2026-12-27', '01-02', [removal(BADGE.birthday, '2026-12-27', '2027-01-02')]).award, []);
});

test('a badge that moved in a merge stays while the merge can be undone', () => {
  const ten = row(...times(10, 12), 1);
  assert.deepEqual(plan(ten, [holds(BADGE.homer, day(10), { locked: true })]).remove, []);
});

test('birthday: up to a week ahead, also over New Year and on February 29', () => {
  assert.equal(upcomingBirthday('12-27', '2026-12-20'), '2026-12-27');
  assert.equal(upcomingBirthday('12-28', '2026-12-20'), null);
  assert.equal(upcomingBirthday('01-02', '2026-12-27'), '2027-01-02');
  assert.equal(upcomingBirthday('02-29', '2027-02-25'), '2027-02-28');
  assert.equal(upcomingBirthday('02-29', '2028-02-25'), '2028-02-29');
  assert.equal(upcomingBirthday('', '2026-12-20'), null);
});

test('a January birthday is not celebrated twice', () => {
  const [award] = plan([], [], '2026-12-27', '01-02').award;
  assert.deepEqual([award.badgeId, award.day, award.until], [BADGE.birthday, '2026-12-27', '2027-01-03']);
  const held = holds(BADGE.birthday, '2026-12-27', { until: '2027-01-03' });
  assert.deepEqual(plan([], [held], '2027-01-01', '01-02').award, []);
  assert.equal(plan([], [held], '2027-12-27', '01-02').award.length, 1);
});

test('birthday and Mayor badges without an end date get one', () => {
  const birthday = holds(BADGE.birthday, '2026-12-15');
  const mayor = holds(BADGE.mayor, '2026-02-10');
  assert.deepEqual(plan([], [birthday, mayor], '2026-12-20', '12-18').setEnd, [
    { held: birthday, until: '2026-12-19' },
    { held: mayor, until: '2026-02-28' },
  ]);
});

test('Mayor: most points at each venue last month, then the average score', () => {
  const score = (playerUid: string, points: number, averageScore: number, venueId = 1, venue = 'Pub'): VenueScore => ({
    playerUid, points, averageScore, venueId, venue,
  });
  const list = [
    score('a', 20, 3), score('b', 25, 1), score('c', 25, 2), score('d', 5, 1, 2, 'Bar'), score('e', 90, 9, 3, 'Monthly Final'),
  ];
  const result = mayors(list, '2027-01-15');
  assert.deepEqual(result.map((m) => m.playerUid), ['c', 'd']);
  assert.equal(result[0].description, 'Mayor of Pub for January 2027 (25 points in December)');
  assert.deepEqual([result[0].day, result[0].until], ['2027-01-01', '2027-01-31']);
  assert.deepEqual(mayors([...list].reverse(), '2027-01-15').map((m) => m.playerUid).sort(), ['c', 'd']);


  const planned = (held: HeldBadge[], removed: RemovedBadge[] = []) => {
    const p = planBadges({ today: '2027-01-15', players: [], held, removed, venueScores: list });
    return { award: p.award.map((x) => `${x.playerUid} ${x.key}`), remove: p.remove.map((r) => r.held.playerUid) };
  };
  const mayor = (playerUid: string, more: Partial<HeldBadge> = {}) =>
    holds(BADGE.mayor, '2027-01-01', { playerUid, until: '2027-01-31', description: 'Mayor of Pub for January 2027', ...more });
  assert.deepEqual(planned([]), { award: ['c 2027-01 1', 'd 2027-01 2'], remove: [] });
  // One venue has one mayor: someone else's stays, unless the site awarded it and the results changed
  assert.deepEqual(planned([mayor('a')]), { award: ['d 2027-01 2'], remove: [] });
  assert.deepEqual(planned([mayor('a', { autoKey: '2027-01 1' })]), { award: ['c 2027-01 1', 'd 2027-01 2'], remove: ['a'] });
  assert.deepEqual(planned([mayor('c', { autoKey: '2027-01 1' })]), { award: ['d 2027-01 2'], remove: [] });
  // Taken away by a person: not given back, and not passed on
  const gone = { ...removal(BADGE.mayor, '2027-01-03', '2027-01 1'), playerUid: 'c' };
  assert.deepEqual(planned([], [gone]), { award: ['d 2027-01 2'], remove: [] });
});

test('calendar', () => {
  assert.equal(lastOfMonth('2028-02-10'), '2028-02-29');
  assert.equal(lastOfMonth('2026-12-31'), '2026-12-31');
  assert.equal(todayIn('America/New_York', new Date('2026-12-21T02:00:00Z')), '2026-12-20');
  assert.equal(todayIn('nowhere', new Date('2026-12-21T02:00:00Z')), '2026-12-21');
});
