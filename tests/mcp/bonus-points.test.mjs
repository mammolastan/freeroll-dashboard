// Bonus points in finalized games through the assistant: finding the games,
// giving points, taking them back, and reopening a game afterwards.
//
//   npm run build && npm run build:server && npm run test:mcp
//
// Starts the built site with a throwaway database, like changes.test.mjs.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { rmSync } from 'node:fs';
import path from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import bcrypt from 'bcryptjs';
import { createTestDatabase } from './database.mjs';

const ON = 'http://localhost:3122';
const root = path.resolve(import.meta.dirname, '../..');
const hash = (secret) => createHash('sha256').update(secret).digest('hex');
const date = (day) => new Date(`${day}T00:00:00Z`);
const password = randomBytes(12).toString('hex');

let db, dir, server, owner, kings, cookie;
let serverLog = '';

async function connect(player_uid, league_id) {
  const token = `obl_at_${randomBytes(32).toString('base64url')}`;
  const connection = await db.mcpConnection.create({
    data: {
      player_uid, league_id,
      client_id: 'https://claude.ai/oauth/mcp-oauth-client-metadata',
      client_name: 'Claude',
      redirect_uri: 'https://claude.ai/api/mcp/auth_callback',
      scope: 'league:write/11',
      code_hash: hash(randomBytes(16).toString('hex')),
      code_challenge: 'x',
      code_expires_at: new Date(),
      code_used_at: new Date(),
    },
  });
  await db.mcpToken.create({
    data: { connection_id: connection.id, kind: 'access', token_hash: hash(token), expires_at: new Date(Date.now() + 3600_000) },
  });
  return token;
}

before(async () => {
  ({ dir, db } = await createTestDatabase());
  const password_hash = await bcrypt.hash(password, 4);
  const league_settings = JSON.stringify({ timezone: 'UTC' });
  await db.leagues.createMany({
    data: [
      { id: 1, name: 'Aces League', slug: 'aces', league_settings },
      { id: 2, name: 'Kings League', slug: 'kings', league_settings },
    ],
  });
  for (const [uid, league_id, role] of [['u-owner', 1, 'owner'], ['u-admin', 1, 'admin'], ['u-kings', 2, 'owner']]) {
    await db.players_v2.create({ data: { uid, league_id, first_name: uid, email: `${uid}@example.test`, password_hash } });
    await db.league_roles.create({ data: { league_id, player_uid: uid, role } });
  }
  await db.venues.createMany({ data: [{ id: 1, league_id: 1, name: 'Aces Hall' }, { id: 2, league_id: 2, name: 'Kings Den' }] });
  await db.competition_periods.create({
    data: { id: 1, league_id: 1, name: 'Q1 2027', period_type: 'quarterly', start_date: date('2027-01-01'), end_date: date('2027-03-31') },
  });
  for (const uid of ['ann', 'bob', 'cat', 'dan', 'eve']) {
    await db.players_v2.create({ data: { uid, league_id: 1, first_name: uid[0].toUpperCase() + uid.slice(1), ...(uid === 'bob' && { nickname: 'Bobby' }) } });
  }
  server = spawn(process.execPath, ['--import', path.join(root, 'tests/mcp/preload.mjs'), 'dist/server.mjs'], {
    cwd: root,
    env: {
      PATH: process.env.PATH, NODE_ENV: 'production', PORT: new URL(ON).port, HOSTNAME: 'localhost',
      NEXTAUTH_URL: ON, NEXTAUTH_SECRET: randomBytes(32).toString('hex'), MCP_TEST_DB: dir,
      DATABASE_URL: 'mysql://none:none@127.0.0.1:1/none', // never used; proves nothing real is
      MCP_ENABLED_LEAGUES: 'aces,kings',
    },
  });
  server.stdout.on('data', (data) => (serverLog += data));
  server.stderr.on('data', (data) => (serverLog += data));
  for (let i = 0; ; i++) {
    if (await fetch(`${ON}/api/auth/csrf/`).then((r) => r.ok, () => false)) break;
    if (i > 120) throw new Error(`Server did not start:\n${serverLog}`);
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
});

after(async () => {
  server?.kill();
  await db?.$disconnect();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  owner = await connect('u-owner', 1);
  kings = await connect('u-kings', 2);
});

// ---------------------------------------------------------------- helpers

const ip = () => ({ 'cf-connecting-ip': `test-${randomBytes(6).toString('hex')}` });

/** What a tool answers, or { error } with its message. */
async function tool(token, name, args = {}, slug = 'aces') {
  const response = await fetch(`${ON}/api/mcp/${slug}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json', accept: 'application/json, text/event-stream',
      authorization: `Bearer ${token}`, ...ip(),
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
  });
  assert.equal(response.status, 200);
  const { result, error } = JSON.parse((await response.text()).replace(/^[^{]*/, ''));
  if (error) return { error: error.message };
  return result.isError ? { error: result.content[0].text } : result.structuredContent;
}

const undo = (changeId, token = owner) => tool(token, 'propose_bonus_points_undo', { changeId });
const give = (gameIds, more = {}, token = owner, slug) =>
  tool(token, 'propose_bonus_points', { gameIds, points: 5, once: true, ...more }, slug);
const apply = (changeId, token = owner) => tool(token, 'apply_change', { changeId });

const idOf = async (uid) => (await db.players_v2.findUnique({ where: { uid } })).id;
let serial = 0;
/** A finalized game with these players, first to last. */
async function game(day, uids, more = {}, results = {}) {
  const row = await db.games.create({ data: { uid: `g${++serial}`, league_id: 1, venue_id: 1, date: date(day), ...more } });
  for (const [i, uid] of uids.entries()) {
    await db.appearances.create({ data: { game_id: row.id, player_id: await idOf(uid), placement: i + 1, points: 10 - i, ...results } });
  }
  return row;
}
/** { uid: total } of the awards in a game */
const awards = async (game_id) => {
  const totals = {};
  for (const a of await db.game_trigger_awards.findMany({ where: { game_id }, orderBy: { player_uid: 'asc' } }))
    totals[a.player_uid] = (totals[a.player_uid] ?? 0) + a.total_points;
  return totals;
};
/** { uid: total points } as the public game page shows them */
const shown = async (uid) => {
  const body = await (await fetch(`${ON}/api/games/${uid}/`, { headers: ip() })).json();
  return Object.fromEntries(body.players.map((p) => [p.uid, p.totalPoints]));
};
const pending = () => db.mcpPendingChange.count({ where: { applied_at: null } });
beforeEach(() => db.games.deleteMany({ where: { tournament_draft_id: null } }).catch(() => {}));

async function login(uid) {
  const csrf = await fetch(`${ON}/api/auth/csrf/`, { headers: ip() });
  const { csrfToken } = await csrf.json();
  const cookie = csrf.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
  const response = await fetch(`${ON}/api/auth/callback/credentials/`, {
    method: 'POST', redirect: 'manual',
    headers: { cookie, 'content-type': 'application/x-www-form-urlencoded', ...ip() },
    body: new URLSearchParams({ csrfToken, email: `${uid}@example.test`, password, leagueSlug: uid === 'u-kings' ? 'kings' : 'aces', json: 'true' }),
  });
  return response.headers.getSetCookie().find((c) => c.includes('session-token=')).split(';')[0];
}

// ---------------------------------------------------------------- finding games

test('lists the latest games and who played, with the bonuses already there', async () => {
  const early = await game('2027-01-02', ['ann'], { time: new Date('1970-01-01T18:00:00Z') });
  const late = await game('2027-01-02', ['bob', 'ann'], { time: new Date('1970-01-01T20:00:00Z'), title: 'Late one', bonus_points: 5 });
  await game('2026-12-01', ['ann']);
  await db.games.create({ data: { uid: `k${++serial}`, league_id: 2, venue_id: 2, date: date('2027-01-05') } });
  const bounty = await db.bonus_trigger_types.create({ data: { league_id: 1, name: `Bounty ${serial}`, points: 50 } });
  await db.game_trigger_awards.create({ data: { game_id: late.id, player_uid: 'ann', trigger_type_id: bounty.id, total_points: 50 } });
  await db.game_periods.create({ data: { game_id: late.id, period_id: 1 } });

  const { games, total, nextOffset, adminPage } = await tool(owner, 'list_games', { limit: 2 });
  assert.deepEqual([games.map((g) => g.gameId), total, nextOffset], [[late.id, early.id], 3, 2]);
  assert.deepEqual(games[0], {
    gameId: late.id, date: '2027-01-02', time: '20:00', venue: 'Aces Hall', title: 'Late one', players: 2,
    bonusForEveryone: 5, playersGivenBonusPoints: 0, playersWithEarnedBonus: 1,
  });
  assert.match(adminPage.url, /\/admin\/tournaments\/$/);
  const ids = async (args) => (await tool(owner, 'list_games', args)).games.length;
  assert.deepEqual([await ids({ to: '2026-12-31' }), await ids({ from: '2027-01-02' }), await ids({ venue: 'Hall' }), await ids({ venue: 'Den' })], [1, 2, 3, 0]);

  const one = await tool(owner, 'get_game', { gameId: late.id });
  assert.deepEqual(one.seasons, ['Q1 2027']);
  assert.deepEqual(one.players, [
    { uid: 'bob', name: 'Bob', nickname: 'Bobby', placement: 1, bonusPointsGiven: 0, bonusEarnedInGame: 0 },
    { uid: 'ann', name: 'Ann', nickname: null, placement: 2, bonusPointsGiven: 0, bonusEarnedInGame: 50 },
  ]);
  assert.match((await tool(kings, 'get_game', { gameId: late.id }, 'kings')).error, /no finalized game/);
  // u-owner has an email address, which is never shown, nor are placement points
  const mine = await game('2027-01-06', ['u-owner']);
  const text = JSON.stringify(await tool(owner, 'get_game', { gameId: mine.id }));
  assert.ok(text.includes('u-owner') && !/@|email|phone|totalPoints/i.test(text), text);
});

// ---------------------------------------------------------------- giving

test('everyone in the last two games, only once: a bonus already there counts', async () => {
  // As in the league that asked for it: the newest game already has 5 for everyone
  const older = await game('2027-01-03', ['ann', 'bob', 'cat']);
  const newest = await game('2027-01-04', ['dan', 'ann'], { bonus_points: 5 });
  await db.game_periods.create({ data: { game_id: older.id, period_id: 1 } });

  const p = await give([older.id, newest.id]);
  assert.deepEqual([p.status, p.risk], ['waiting_for_owner', 'medium']);
  assert.match(p.summary, /^Give 5 bonus points to 2 players, once each\. That is 10 points in total\. In the game of 2027-01-03 at Aces Hall: 2 players \(Bob \("Bobby"\), Cat\)\./);
  assert.match(p.summary, /Left out, because they already have a bonus: 2 players with 5 bonus points in the game of 2027-01-04 at Aces Hall \(Dan, Ann\)/);
  assert.match(p.summary, /including "Q1 2027"/);
  assert.deepEqual(await awards(older.id), {}, 'nothing yet');

  const done = await apply(p.changeId);
  assert.equal(done.applied, true, JSON.stringify(done));
  assert.deepEqual(await awards(older.id), { bob: 5, cat: 5 });
  assert.deepEqual(await awards(newest.id), {});
  assert.deepEqual(await shown(older.uid), { ann: 10, bob: 14, cat: 13 });
  assert.equal((await apply(p.changeId)).reason, 'already_applied');

  // Asking again finds nobody left
  const before = await pending();
  assert.match((await give([older.id, newest.id])).error, /Nobody is left.*skipIfAlreadyBonus false/);
  assert.equal(await pending(), before);

  // The name of the points is never offered during a game
  const trigger = await db.bonus_trigger_types.findFirst({ where: { league_id: 1, name: 'Bonus points' } });
  assert.deepEqual([trigger.points, trigger.is_active], [1, false]);
});

test('once without earlier bonuses: who played both gets it in the newest game', async () => {
  const a = await game('2027-01-03', ['ann', 'bob']);
  const b = await game('2027-01-04', ['bob', 'cat']);
  const p = await give([a.id, b.id]);
  assert.match(p.summary, /only in the newest: Bob/);
  await apply(p.changeId);
  assert.deepEqual([await awards(a.id), await awards(b.id)], [{ ann: 5 }, { bob: 5, cat: 5 }]);
});

test('in every game, on top of a bonus, and only for chosen players', async () => {
  const a = await game('2027-01-03', ['ann', 'bob']);
  const b = await game('2027-01-04', ['bob', 'cat'], { bonus_points: 3 });
  const p = await give([a.id, b.id, a.id], { once: false, playerUids: ['bob'] });
  assert.match(p.summary, /^Give 5 bonus points to 1 player, for each of these games they played\. That is 10 points/);
  assert.match(p.summary, /Careful: these points come on top of a bonus that is already there: 1 player with 3 bonus points/);
  await apply(p.changeId);
  assert.deepEqual([await awards(a.id), await awards(b.id)], [{ bob: 5 }, { bob: 5 }]);
  assert.equal((await shown(b.uid)).bob, 10 + 3 + 5);

  // With skipping, a smaller bonus is pointed out
  const skip = await give([b.id], { skipIfAlreadyBonus: true });
  assert.match(skip.error, /2 players|1 player with 3 bonus points.*less than 5/);
});

test('a bounty earned in the game is not a bonus someone already has', async () => {
  const g = await game('2027-01-03', ['ann']);
  const bounty = await db.bonus_trigger_types.create({ data: { league_id: 1, name: `Bounty ${serial}`, points: 50 } });
  await db.game_trigger_awards.create({ data: { game_id: g.id, player_uid: 'ann', trigger_type_id: bounty.id, total_points: 50 } });
  await apply((await give([g.id])).changeId);
  assert.deepEqual(await awards(g.id), { ann: 55 });
});

test('refusals store nothing; other leagues stay out of reach', async () => {
  const mine = await game('2027-01-03', ['ann']);
  const empty = await game('2027-01-03', []);
  const theirs = await db.games.create({ data: { uid: `k${++serial}`, league_id: 2, venue_id: 2, date: date('2027-01-03') } });
  const before = await pending();
  for (const [ids, more, message] of [
    [[theirs.id], {}, /no finalized game with id/],
    [[mine.id, 999999], {}, /no finalized game with id 999999/],
    [[mine.id], { playerUids: ['bob'] }, /Not in any of these games.*bob/],
    [[empty.id], {}, /Nobody played/],
    [[mine.id], { points: 0 }, /./],
    [[mine.id], { points: -5 }, /./],
    [[mine.id], { points: 2.5 }, /./],
    [[mine.id], { once: undefined }, /./],
    [[], {}, /./],
  ]) {
    const { error } = await give(ids, more);
    assert.match(error ?? '', message, JSON.stringify([ids, more]));
    assert.ok(!error.includes('Kings'));
  }
  assert.match((await give([mine.id], {}, kings, 'kings')).error, /no finalized game/);
  assert.equal(await pending(), before);
  assert.deepEqual(await awards(mine.id), {});
});

test('a game that changed after the summary is not touched', async () => {
  for (const meanwhile of [
    (g) => db.games.update({ where: { id: g.id }, data: { bonus_points: 5 } }),
    async (g) => db.appearances.create({ data: { game_id: g.id, player_id: await idOf('eve'), placement: 2, points: 1 } }),
    (g) => db.games.delete({ where: { id: g.id } }),
  ]) {
    const g = await game('2027-01-03', ['ann']);
    const p = await give([g.id]);
    await meanwhile(g);
    const result = await apply(p.changeId);
    assert.deepEqual([result.applied, result.reason], [false, 'changed_meanwhile']);
    assert.deepEqual(await awards(g.id), {});
  }
});

test('a trigger of the league with the same name and another value is left alone', async () => {
  const k = await db.games.create({ data: { uid: `k${++serial}`, league_id: 2, venue_id: 2, date: date('2027-01-03') } });
  await db.appearances.create({ data: { game_id: k.id, player_id: await idOf('u-kings'), placement: 1, points: 1 } });
  const own = await db.bonus_trigger_types.create({ data: { league_id: 2, name: 'Bonus points', points: 20 } });
  await tool(kings, 'apply_change', { changeId: (await give([k.id], {}, kings, 'kings')).changeId }, 'kings');
  const [award] = await db.game_trigger_awards.findMany({ where: { game_id: k.id } });
  const trigger = await db.bonus_trigger_types.findUnique({ where: { id: award.trigger_type_id } });
  assert.deepEqual([trigger.name, trigger.points, award.total_points, award.quantity], ['Extra bonus points', 1, 5, 5]);
  assert.deepEqual(await db.bonus_trigger_types.findUnique({ where: { id: own.id } }), own);
});

// ---------------------------------------------------------------- the change log and taking back

test('logged by name, and taken back once, leaving other bonuses', async () => {
  const g = await game('2027-01-03', ['ann', 'bob'], { bonus_points: 2 });
  const first = await give([g.id], { skipIfAlreadyBonus: false });
  await apply(first.changeId);
  const second = await give([g.id], { once: false, playerUids: ['ann'], points: 7 });
  assert.match(second.summary, /on top of a bonus that is already there: 1 player with 7 bonus points/);
  await apply(second.changeId);
  assert.deepEqual(await awards(g.id), { ann: 12, bob: 5 });

  const find = async (id) => (await tool(owner, 'list_recent_changes')).changes.find((c) => c.changeId === id);
  const logged = await find(first.changeId);
  assert.equal(logged.label, 'Bonus points given to Ann, Bob in the game of 2027-01-03 at Aces Hall');
  assert.deepEqual([logged.before, logged.after, logged.who, logged.undo], ['(not given)', '5 bonus points each', 'u-owner', 'possible (propose_bonus_points_undo)']);

  const back = await undo(first.changeId);
  assert.match(back.summary, /^Take back 5 bonus points from 2 players\. .*Other bonuses stay/);
  assert.deepEqual(await awards(g.id), { ann: 12, bob: 5 }, 'not yet');
  assert.equal((await apply(back.changeId)).applied, true);
  assert.deepEqual(await awards(g.id), { ann: 7 });
  assert.equal((await find(first.changeId)).undo, 'already taken back');
  const row = await find(back.changeId);
  assert.deepEqual([row.before, row.after], ['5 bonus points each', '(taken back)']);

  assert.match((await undo(first.changeId)).error, /already taken back/);
  assert.match((await undo(back.changeId)).error, /no change with that id that gave/);
  assert.match((await undo('nope')).error, /no change with that id/);
  assert.match((await tool(kings, 'propose_bonus_points_undo', { changeId: second.changeId }, 'kings')).error, /no change with that id/);
  // Two proposals to take the same back: the second finds it done
  const [x, y] = [await undo(second.changeId), await undo(second.changeId)];
  assert.equal((await apply(x.changeId)).applied, true);
  assert.equal((await apply(y.changeId)).reason, 'changed_meanwhile');
});

test('taking back finds a player who was merged since, and says what is gone', async () => {
  const g = await game('2027-01-03', ['ann', 'bob', 'cat']);
  const p = await give([g.id]);
  await apply(p.changeId);
  // Bob became Dan, and Cat's result was deleted
  await db.game_trigger_awards.updateMany({ where: { game_id: g.id, player_uid: 'bob' }, data: { player_uid: 'dan' } });
  await db.appearances.updateMany({ where: { game_id: g.id, player_id: await idOf('bob') }, data: { player_id: await idOf('dan') } });
  await db.mcpPlayerMerge.create({
    data: { id: 'merge-1', league_id: 1, kept_uid: 'dan', merged_uid: 'bob', kept_name: 'Dan', merged_name: 'Bob', undo_until: new Date() },
  });
  await db.game_trigger_awards.deleteMany({ where: { game_id: g.id, player_uid: 'cat' } });
  const back = await undo(p.changeId);
  assert.match(back.summary, /from 2 players.*\(Ann, Dan\).*1 of the bonuses given then is no longer there/);
  await apply(back.changeId);
  assert.deepEqual(await awards(g.id), {});
  await db.mcpPlayerMerge.deleteMany();
});

// ---------------------------------------------------------------- reopening

const post = async (path) => {
  const response = await fetch(`${ON}${path}`, { method: 'POST', headers: { cookie, 'content-type': 'application/json', ...ip() } });
  assert.equal(response.status, 200, `${path}: ${await response.text()}\n${serverLog}`);
};

test('given points survive reopening and finalizing again, and can then still be taken back', async () => {
  cookie = await login('u-owner');
  const draft = await db.tournamentDraft.create({
    data: { league_id: 1, venue_id: 1, venue: 'Aces Hall', tournament_date: date('2027-01-03'), director_name: 'u-owner', start_points: 0, game_started: false },
  });
  for (const [uid, out] of [['ann', null], ['bob', '2027-01-03T22:00:00Z'], ['cat', '2027-01-03T21:00:00Z']]) {
    await db.tournamentDraftPlayer.create({
      data: { tournament_draft_id: draft.id, player_name: uid, player_uid: uid, t_assign: 0, knockedout_at: out && new Date(out) },
    });
  }
  const path = `/api/tournament-drafts/${draft.id}`;
  const current = () => db.games.findFirst({ where: { tournament_draft_id: draft.id } });
  await post(`${path}/integrate/`);
  const first = await current();

  const p = await give([first.id]);
  await apply(p.changeId);
  const more = await give([first.id], { once: false, playerUids: ['cat'], points: 2 });
  await apply(more.changeId);
  assert.deepEqual(await awards(first.id), { ann: 5, bob: 5, cat: 7 });

  await post(`${path}/revert/`);
  assert.equal(await current(), null);
  assert.match((await undo(p.changeId)).error, /reopened and is not finalized now.*Tournament Entry/);
  assert.match((await give([first.id])).error, /no finalized game/);

  await post(`${path}/integrate/`);
  const again = await current();
  assert.notEqual(again.id, first.id);
  assert.deepEqual(await awards(again.id), { ann: 5, bob: 5, cat: 7 });

  await apply((await undo(p.changeId)).changeId);
  assert.deepEqual(await awards(again.id), { cat: 2 });
  // Taken back for good: they don't return with the next correction
  await post(`${path}/revert/`);
  await post(`${path}/integrate/`);
  assert.deepEqual(await awards((await current()).id), { cat: 2 });
});
