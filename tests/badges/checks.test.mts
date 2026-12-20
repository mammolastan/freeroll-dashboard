// Awarding badges and taking them off, on a throwaway database. With the real
// site, after a game is saved and undone: tests/bonus-triggers.test.mjs.
//
//   npm run test:badges
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { after, before, beforeEach, test } from 'node:test';
import type { PrismaClient } from '@prisma/client';
import { BADGE } from '../../lib/badges/rules';
import { createTestDatabase } from '../mcp/database.mjs';

let db: PrismaClient;
let dir: string;
let checks: typeof import('../../lib/services/badge-checks');
let badges: typeof import('../../lib/services/badges');
let recent: typeof import('../../lib/mcp/recent-changes');
const NOW = new Date('2026-12-20T17:00:00Z');
const actor = { playerUid: 'u-owner', source: 'admin' as const };

before(async () => {
  ({ dir, db } = await createTestDatabase());
  (globalThis as { prisma?: PrismaClient }).prisma = db;
  checks = await import('../../lib/services/badge-checks');
  badges = await import('../../lib/services/badges');
  recent = await import('../../lib/mcp/recent-changes');
  await db.leagues.createMany({
    data: [
      { id: 1, name: 'Aces', slug: 'aces' },
      { id: 2, name: 'No badges', slug: 'none', league_settings: JSON.stringify({ badgesEnabled: false }) },
    ],
  });
  await db.venues.createMany({ data: [{ id: 1, league_id: 1, name: 'Pub' }, { id: 2, league_id: 2, name: 'Bar' }] });
  await db.badge.createMany({
    data: Object.entries(BADGE).map(([name, badge_id]) => ({
      badge_id, short_description: name, criteria: name, rarity: 1, league: name === 'birthday' ? null : 0,
      enabled: name !== 'phoenix',
    })),
  });
});

beforeEach(async () => {
  await db.badgeAutoAward.deleteMany();
  await db.playerBadge.deleteMany();
  await db.mcpChangeLog.deleteMany();
  await db.mcpPlayerMerge.deleteMany();
  await db.game_trigger_awards.deleteMany();
  await db.appearances.deleteMany();
  await db.games.deleteMany();
  await db.players_v2.deleteMany();
  await db.players_v2.createMany({
    data: ['ann', 'bob', 'cat'].flatMap((uid, i) => [
      { id: i + 1, uid, league_id: 1, first_name: uid },
      { id: i + 11, uid: `${uid}-2`, league_id: 2, first_name: uid },
    ]),
  });
});

after(async () => {
  await db?.$disconnect();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

let nextGame = 1;
/** A game with these players, the winner first. */
async function play(day: string, order: number[], league = 1) {
  const id = nextGame++;
  await db.games.create({ data: { id, uid: `g${id}`, league_id: league, venue_id: league, date: new Date(day) } });
  await db.appearances.createMany({
    data: order.map((player_id, i) => ({ game_id: id, player_id, placement: i + 1, points: 10 - i, player_score: 1 })),
  });
  return id;
}
const undo = async (game_id: number) => {
  await db.appearances.deleteMany({ where: { game_id } });
  await db.games.delete({ where: { id: game_id } });
};
const held = async (uid: string) => {
  const names = new Map(Object.entries(BADGE).map(([name, id]) => [id as string, name]));
  return (await db.playerBadge.findMany({ where: { player_uid: uid } })).map((b) => names.get(b.badge_id)!).sort();
};
const NOTHING = { awarded: 0, removed: 0, ended: 0 };

test('awards once, however often and at the same time it is checked', async () => {
  for (const day of ['2026-12-01', '2026-12-02', '2026-12-03']) await play(day, [1, 2]);
  const runs = await Promise.all([checks.checkBadges(1, undefined, NOW), checks.checkBadges(1, undefined, NOW)]);
  assert.deepEqual(runs[1], NOTHING);
  assert.deepEqual(await held('ann'), ['hatTrick', 'regular', 'winner']);
  assert.deepEqual(await held('bob'), ['bridesmaid']);
  const award = await db.playerBadge.findFirstOrThrow({ where: { badge_id: BADGE.hatTrick } });
  assert.equal(award.earned_at.toISOString(), '2026-12-03T00:00:00.000Z');
  assert.equal(await db.badgeAutoAward.count(), 4);
  // The season rankings would otherwise show the old badges for days
  const { tagsManifest } = await import('next/dist/server/lib/incremental-cache/tags-manifest.external.js');
  assert.ok(Date.now() - (tagsManifest.get('badges-batch') as number) < 10_000);
});

test('only the given players are checked', async () => {
  for (const day of ['2026-12-01', '2026-12-02', '2026-12-03']) await play(day, [1, 2]);
  await checks.checkBadges(1, ['bob'], NOW);
  assert.deepEqual([await held('ann'), await held('bob')], [[], ['bridesmaid']]);
});

test('undoing a game takes off what it earned, but nothing given by hand', async () => {
  const game = await play('2026-12-01', [1, 2]);
  await badges.awardBadge(1, { badgeId: BADGE.hatTrick, playerUid: 'ann' }, actor);
  await checks.checkBadges(1, undefined, NOW);
  assert.deepEqual(await held('ann'), ['hatTrick', 'winner']);
  await undo(game);
  assert.deepEqual(await checks.checkBadges(1, undefined, NOW), { ...NOTHING, removed: 1 });
  assert.deepEqual(await held('ann'), ['hatTrick']);
  await play('2026-12-01', [1, 2]);
  await checks.checkBadges(1, undefined, NOW);
  assert.deepEqual(await held('ann'), ['hatTrick', 'winner'], 'saved again, earned again');
});

test('a badge a person removes stays away', async () => {
  await play('2026-12-01', [1, 2]);
  await checks.checkBadges(1, undefined, NOW);
  const { id } = await db.playerBadge.findFirstOrThrow({ where: { player_uid: 'ann' } });
  await badges.removeBadge(1, id, actor);
  assert.deepEqual(await checks.checkBadges(1, undefined, NOW), NOTHING);
  // Also one from before the site awarded them itself
  const old = await db.playerBadge.create({ data: { player_uid: 'bob', badge_id: BADGE.winner, earned_at: new Date('2026-10-01') } });
  await play('2026-10-01', [2, 1]);
  await badges.removeBadge(1, old.id, actor);
  assert.deepEqual(await checks.checkBadges(1, undefined, NOW), NOTHING);
});

test('a league with badges off, and a badge that is retired, are left alone', async () => {
  await play('2026-12-01', [11, 12], 2);
  assert.deepEqual(await checks.checkBadges(2, undefined, NOW), NOTHING);
  const many = [2, 3, ...Array.from({ length: 15 }, (_, i) => 100 + i)];
  await db.players_v2.createMany({ data: many.slice(2).map((id) => ({ id, uid: `x${id}`, league_id: 1 })) });
  await play('2026-12-01', [...many, 1]);
  await play('2026-12-02', [1, 2]);
  await checks.checkBadges(1, ['ann'], NOW);
  assert.deepEqual(await held('ann'), ['winner'], 'would be a Phoenix');
});

test('Mayor counts trigger points, and follows a correction', async () => {
  const game = await play('2026-11-10', [1, 2]);
  const trigger = await db.game_trigger_awards.create({
    data: { game_id: game, player_uid: 'bob', trigger_type_id: 1, total_points: 5 },
  });
  await checks.checkBadges(1, undefined, NOW);
  const mayor = await db.playerBadge.findFirstOrThrow({ where: { badge_id: BADGE.mayor } });
  assert.deepEqual(
    [mayor.player_uid, mayor.description, mayor.expiration!.toISOString()],
    ['bob', 'Mayor of Pub for December 2026 (14 points in November)', '2026-12-31T23:59:59.000Z']
  );
  await db.game_trigger_awards.delete({ where: { id: trigger.id } });
  await checks.checkBadges(1, undefined, NOW);
  assert.deepEqual((await db.playerBadge.findMany({ where: { badge_id: BADGE.mayor } })).map((b) => b.player_uid), ['ann']);
});

test('Happy Birthday has an end, also when given by hand without one', async () => {
  await db.players_v2.update({ where: { uid: 'ann' }, data: { birthday: '12-25' } });
  await db.playerBadge.create({ data: { player_uid: 'bob', badge_id: BADGE.birthday, earned_at: new Date('2026-12-15') } });
  assert.deepEqual(await checks.checkBadges(1, undefined, NOW), { ...NOTHING, awarded: 1, ended: 1 });
  const ends = await db.playerBadge.findMany({ orderBy: { player_uid: 'asc' } });
  assert.deepEqual(ends.map((b) => b.expiration!.toISOString().slice(0, 10)), ['2026-12-26', '2026-12-23']);
  assert.deepEqual(await checks.checkBadges(1, undefined, NOW), NOTHING);
});

test('what moved in a merge stays until the merge can no longer be undone', async () => {
  for (let i = 1; i <= 10; i++) await play(`2026-11-${String(i).padStart(2, '0')}`, [1, 2, 3]);
  const low = await db.playerBadge.create({
    data: { player_uid: 'ann', badge_id: BADGE.winner, earned_at: new Date('2026-11-01'), CreatedAt: new Date('2026-11-01') },
  });
  const merge = await db.mcpPlayerMerge.create({
    data: { id: 'm', league_id: 1, kept_uid: 'ann', merged_uid: 'x', kept_name: 'a', merged_name: 'x', undo_until: new Date(Date.now() + 1e9) },
  });
  await checks.checkBadges(1, ['ann'], NOW);
  assert.ok(await db.playerBadge.findUnique({ where: { id: low.id } }));
  await db.mcpPlayerMerge.update({ where: { id: merge.id }, data: { undone_at: new Date() } });
  await checks.checkBadges(1, ['ann'], NOW);
  assert.equal(await db.playerBadge.findUnique({ where: { id: low.id } }), null);
  assert.ok((await held('ann')).includes('winner10'));
});

test('the change log says the site did it', async () => {
  await play('2026-12-01', [1, 2]);
  await checks.checkBadges(1, undefined, NOW);
  const { changes } = await recent.listRecentChanges({ id: 1, name: 'Aces', slug: 'aces' } as never, 0);
  assert.equal(changes.length, 1);
  assert.equal(changes[0].who, 'nobody, the site did it');
  assert.equal(changes[0].label, 'Badge "winner" awarded to ann');
});

test('once a day per league, from 6:00 on its own clock', async () => {
  await play('2026-12-01', [1, 2]);
  const done = new Map<number, string>();
  await checks.runDailyBadgeChecks(done, new Date('2026-12-20T10:50:00Z')); // 5:50 in New York
  assert.deepEqual([done.size, await held('ann')], [0, []]);
  await db.badgeAutoAward.create({ data: { player_uid: 'deleted', badge_id: BADGE.winner, award_key: '2026-01-01', award_id: 999 } });
  await checks.runDailyBadgeChecks(done, new Date('2026-12-20T11:00:00Z'));
  assert.deepEqual([done.get(1), await held('ann')], ['2026-12-20', ['winner']]);
  assert.equal(await db.badgeAutoAward.count({ where: { player_uid: 'deleted' } }), 0);
  await play('2026-12-19', [2, 1]);
  await checks.runDailyBadgeChecks(done, new Date('2026-12-20T20:00:00Z'));
  assert.deepEqual(await held('bob'), []);
  await checks.runDailyBadgeChecks(done, new Date('2026-12-21T12:00:00Z'));
  assert.deepEqual(await held('bob'), ['winner']);
});

test('a failed check is logged and does not reach whoever saved the game', async () => {
  const groupBy = db.appearances.groupBy;
  (db.appearances as { groupBy: unknown }).groupBy = () => Promise.reject(new Error('database away'));
  try {
    checks.checkBadgesSoon(1, ['ann', null, 'ann']);
    for (let i = 0; i < 100 && (await db.appErrorLog.count()) === 0; i++) await new Promise((r) => setTimeout(r, 20));
  } finally {
    (db.appearances as { groupBy: unknown }).groupBy = groupBy;
  }
  const [error] = await db.appErrorLog.findMany();
  assert.deepEqual([error.error_code, error.message, error.league_id], ['BADGE_CHECK_FAILED', 'database away', 1]);
});
