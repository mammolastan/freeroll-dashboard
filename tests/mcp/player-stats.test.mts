// The question engine behind a player's own assistant, without a database.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { filterGames, GameResult, groupGames, sortBy, streaks, summarize } from '../../lib/player-stats';

const ann = { uid: 'a', name: 'Ann' };
const game = (gameId: string, date: string, placement: number | null, more: Partial<GameResult> = {}): GameResult => ({
  gameId, date, placement, time: null, title: null, venue: 'Corner Tap', director: null, seasons: [], players: 11,
  points: 0, placementPoints: 0, gameBonusPoints: 0, triggerPoints: 0, bonusTriggers: [], score: 1,
  knockedOut: [], knockedOutBy: null, myRating: null, ...more,
});
const games = [
  game('1', '2025-12-31', 1, { points: 10, placementPoints: 10 }),
  game('2', '2026-01-01', 1, { points: 13, placementPoints: 10, gameBonusPoints: 1, triggerPoints: 2, knockedOut: [ann, ann] }),
  game('3', '2026-01-02', 9, { venue: 'Old Pub', knockedOutBy: ann, title: 'Big Night' }),
  game('4', '2026-02-06', 3, { venue: 'Old Pub', points: 5, placementPoints: 5, players: 21 }),
  game('5', '2026-02-07', null, { venue: 'Old Pub' }),
];
const ids = (list: GameResult[]) => list.map((g) => g.gameId).join('');

test('adds up games', () => {
  const total = summarize(games);
  assert.deepEqual(
    [total.games, total.wins, total.top3, total.finalTables, total.winPercent],
    [5, 2, 3, 3, 40]
  );
  assert.equal(total.averagePlacement, 3.5); // the game without a placement doesn't count here
  assert.equal(total.medianPlacement, 2);
  assert.deepEqual([total.mostCommonPlacements, total.timesAtMostCommonPlacement], [[1], 2]);
  assert.equal(total.averagePercentBeaten, 77.5); // 100, 100, 20 and 90
  assert.deepEqual([total.points, total.placementPoints, total.bonusPoints], [28, 25, 3]);
  assert.deepEqual([total.knockouts, total.mostKnockoutsInAGame], [2, 2]);
  assert.deepEqual([total.firstGame, total.lastGame], ['2025-12-31', '2026-02-07']);
});

test('no games gives empty numbers, never NaN or Infinity', () => {
  const total = summarize([]);
  assert.deepEqual(JSON.parse(JSON.stringify(total)), total);
  assert.deepEqual([total.games, total.averagePlacement, total.mostPointsInAGame, total.winPercent], [0, null, null, null]);
  assert.deepEqual(total.mostCommonPlacements, []);
  assert.equal(streaks([]).wins.longest, 0);
});

test('every filter, alone and together', () => {
  const season = { name: 'Q1 2026', type: 'quarterly' };
  const list = games.map((g) => (g.date >= '2026' ? { ...g, seasons: [season] } : g));
  for (const [filter, expected] of [
    [{ from: '2026-01-01', to: '2026-01-02' }, '23'],
    [{ years: [2026] }, '2345'],
    [{ months: [12, 2] }, '145'],
    [{ weekdays: ['Friday' as const] }, '34'],
    [{ venues: ['old pub '] }, '345'],
    [{ seasons: ['q1 2026'] }, '2345'],
    [{ titleContains: 'big' }, '3'],
    [{ maxPlacement: 1 }, '12'],
    [{ minPlacement: 2 }, '34'],
    [{ minPlayers: 20 }, '4'],
    [{ minKnockouts: 1 }, '2'],
    [{ maxKnockouts: 0 }, '1345'],
    [{ lastGames: 2 }, '45'],
    [{ venues: ['Corner Tap'], lastGames: 1 }, '2'], // the last one there, not one of the last
    [{}, '12345'],
  ] as const) {
    assert.equal(ids(filterGames(list, filter as object)), expected, JSON.stringify(filter));
  }
  assert.equal(ids(filterGames(list, { years: [2026] }, new Set(['1', '3']))), '3');
});

test('groups by one thing or several, and by season more than once', () => {
  const venues = groupGames(games, ['venue']);
  assert.deepEqual(venues.map((g) => [g.group.venue, g.games]), [['Corner Tap', 2], ['Old Pub', 3]]);
  const both = groupGames(games, ['year', 'venue']).map((g) => [g.group.year, g.group.venue, g.games]);
  assert.deepEqual(both, [['2025', 'Corner Tap', 1], ['2026', 'Corner Tap', 1], ['2026', 'Old Pub', 3]]);
  const inTwo = game('6', '2026-01-05', 1, { seasons: [{ name: 'Jan', type: 'monthly' }, { name: 'Q1', type: 'quarterly' }] });
  assert.deepEqual(groupGames([inTwo], ['season']).map((g) => g.group.season), ['Jan (monthly)', 'Q1 (quarterly)']);
  assert.deepEqual(groupGames([game('7', '2026-01-05', 1, { players: 20 })], ['field_size'])[0].group, { field_size: '11-20 players' });
});

test('missing values sort last both ways', () => {
  const place = (order: 'asc' | 'desc') => ids(sortBy(games, (g) => g.placement, order));
  assert.equal(place('asc'), '12435');
  assert.equal(place('desc'), '34125');
});

test('streaks', () => {
  const found = streaks(games);
  assert.deepEqual(found.wins, { longest: 2, from: '2025-12-31', to: '2026-01-01', current: 0 });
  assert.equal(found.finalTables.longest, 2);
  assert.equal(found.withoutFinalTable.current, 1);
});
