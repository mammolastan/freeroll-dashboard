// Games missing a season, fixed through the assistant (propose_season_tag_fix),
// and the Tournaments admin page that shares its service.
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

const ON = 'http://localhost:3116';
const root = path.resolve(import.meta.dirname, '../..');
const hash = (secret) => createHash('sha256').update(secret).digest('hex');
const date = (day) => new Date(`${day}T00:00:00Z`);
const password = randomBytes(12).toString('hex');

let db, dir, server, owner, chat2, kings;
let serverLog = '';

// Seasons of Aces: 1 quarter, 2 month, 3 the quarter before, 4 an inactive cup, 5 a cup, 6 a cup overlapping it
const [QUARTER, MONTH, OLD_QUARTER, OFF, CUP, CUP2, KINGS] = [1, 2, 3, 4, 5, 6, 20];

async function connect(player_uid, league_id) {
  const token = `obl_at_${randomBytes(32).toString('base64url')}`;
  const connection = await db.mcpConnection.create({
    data: {
      player_uid, league_id,
      client_id: 'https://claude.ai/oauth/mcp-oauth-client-metadata',
      client_name: 'Claude',
      redirect_uri: 'https://claude.ai/api/mcp/auth_callback',
      scope: 'league:write/10',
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
  const season = (id, league_id, name, period_type, from, to, is_active = true) => ({
    id, league_id, name, period_type, start_date: date(from), end_date: date(to), is_active,
  });
  await db.competition_periods.createMany({
    data: [
      season(QUARTER, 1, 'Q2 2025', 'quarterly', '2025-04-01', '2025-06-30'),
      season(MONTH, 1, 'April 2025', 'monthly', '2025-04-01', '2025-04-30'),
      season(OLD_QUARTER, 1, 'Q1 2025', 'quarterly', '2025-01-01', '2025-03-31'),
      season(OFF, 1, 'Old Cup', 'other', '2025-01-01', '2025-12-31', false),
      season(CUP, 1, 'Spring Cup', 'cup', '2025-05-01', '2025-05-31'),
      season(CUP2, 1, 'Long Cup', 'cup', '2025-05-01', '2025-06-30'),
      season(KINGS, 2, 'Kings Q2', 'quarterly', '2025-04-01', '2025-06-30'),
    ],
  });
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
  chat2 = await connect('u-owner', 1);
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

const propose = (games, action = 'add', token = owner, slug) =>
  tool(token, 'propose_season_tag_fix', { action, games: games.map(([gameId, seasonId]) => ({ gameId, seasonId })) }, slug);
const apply = (changeId, token = owner) => tool(token, 'apply_change', { changeId });

let serial = 0;
async function game(day, seasons = [], more = {}) {
  const row = await db.games.create({ data: { uid: `g${++serial}`, league_id: 1, venue_id: 1, date: date(day), ...more } });
  await db.game_periods.createMany({ data: seasons.map((period_id) => ({ game_id: row.id, period_id })) });
  return row;
}
const tags = async (id) =>
  (await db.game_periods.findMany({ where: { game_id: id }, orderBy: { period_id: 'asc' } })).map((t) => [t.period_id, t.assigned_by]);
const pending = () => db.mcpPendingChange.count();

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
const patch = async (cookie, id, body) => {
  const response = await fetch(`${ON}/api/aces/admin/tournaments/${id}/`, {
    method: 'PATCH', headers: { cookie, 'content-type': 'application/json', ...ip() }, body: JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() };
};

// ---------------------------------------------------------------- adding

test('several chosen games in one change; the one left out stays out', async () => {
  const a = await game('2025-04-10');
  const b = await game('2025-06-05', [], { title: 'Summer Opener' });
  const charity = await game('2025-04-12', [], { title: 'Charity Night' });

  const p = await propose([[b.id, QUARTER], [a.id, QUARTER], [a.id, MONTH]]);
  assert.equal(p.status, 'waiting_for_owner');
  assert.equal(p.risk, 'medium');
  assert.match(p.summary, /^Add 2 games to the season played in: 2025-04-10 at Aces Hall: "Q2 2025", "April 2025"; 2025-06-05 at Aces Hall \("Summer Opener"\): "Q2 2025"\./);
  assert.match(p.summary, /rankings of "Q2 2025", "April 2025" will include these games/);
  assert.match(p.summary, /left out on purpose, such as a charity game/);
  assert.ok(!p.summary.includes('Charity Night'));
  assert.deepEqual(await tags(a.id), [], 'nothing yet');

  assert.equal((await apply(p.changeId)).applied, true);
  assert.deepEqual(await tags(a.id), [[QUARTER, 'assistant'], [MONTH, 'assistant']]);
  assert.deepEqual(await tags(b.id), [[QUARTER, 'assistant']]);
  assert.deepEqual(await tags(charity.id), []);
  assert.equal((await apply(p.changeId)).reason, 'already_applied');

  const rows = await db.mcpChangeLog.findMany({ where: { change_id: p.changeId }, orderBy: { id: 'asc' } });
  assert.equal(rows.length, 2);
  const row = rows.find((r) => r.target === String(a.id));
  assert.deepEqual([row.kind, row.source, row.client_name, row.player_uid], ['game_seasons', 'assistant', 'Claude', 'u-owner']);
  assert.deepEqual(JSON.parse(row.before_value), { date: '2025-04-10', venue: 'Aces Hall', seasons: [] });
  assert.deepEqual(JSON.parse(row.after_value).seasons, ['Q2 2025', 'April 2025']);

  const { changes } = await tool(owner, 'list_recent_changes');
  const shown = changes.find((c) => c.changeId === p.changeId && c.label.includes('2025-04-10'));
  assert.deepEqual([shown.label, shown.before, shown.after], ['Seasons of the game of 2025-04-10 at Aces Hall', 'no season', '"Q2 2025", "April 2025"']);

  // The report still lists the charity game, and only what the others still miss
  const report = await tool(owner, 'run_hygiene_checks', { checks: ['missing_season_tags'] });
  const missing = new Map(report.checks[0].examples.map((e) => [e.gameId, e.missingSeasons.map((s) => s.name).sort()]));
  assert.deepEqual([a, b, charity].map((g) => missing.get(g.id)), [undefined, ['Long Cup'], ['April 2025', 'Q2 2025']]);
  assert.match(report.checks[0].suggestedFix, /ask which ones should count.*propose_season_tag_fix/);
});

test('refusals name the reason and store nothing', async () => {
  const mine = await game('2025-04-20');
  const tagged = await game('2025-04-21', [QUARTER]);
  const wrong = await game('2025-04-22', [OLD_QUARTER]);
  const theirs = await db.games.create({ data: { uid: 'kings-1', league_id: 2, venue_id: 2, date: date('2025-04-20') } });
  const before = await pending();
  for (const [games, message, action] of [
    [[[theirs.id, QUARTER]], /no game with id/],
    [[[mine.id, KINGS]], /no season with id/],
    [[[mine.id, 999999]], /no season with id/],
    [[[tagged.id, QUARTER]], /already in "Q2 2025"/],
    [[[mine.id, OLD_QUARTER]], /not played within "Q1 2025"/],
    [[[mine.id, OFF]], /not an active season/],
    [[[wrong.id, QUARTER]], /another quarterly season.*moved.*Tournaments page/],
    [[[mine.id, QUARTER], [mine.id, QUARTER]], /listed twice/],
    [[[mine.id, QUARTER], [tagged.id, QUARTER]], /already in/], // one bad game stops them all
    [[], /./],
    [[[mine.id, QUARTER]], /is not in "Q2 2025"/, 'remove'],
  ]) {
    const { error } = await propose(games, action);
    assert.match(error ?? '', message, JSON.stringify(games));
    assert.ok(!error.includes('Kings'), 'nothing of the other league is named');
  }
  // Another league's owner cannot reach an Aces game either
  assert.match((await propose([[mine.id, KINGS]], 'add', kings, 'kings')).error, /no game with id/);
  assert.equal(await pending(), before);
  assert.deepEqual(await tags(mine.id), []);
  assert.deepEqual(await tags(wrong.id), [[OLD_QUARTER, 'auto']]);
});

test('a game in two overlapping seasons of one type is pointed out', async () => {
  const g = await game('2025-05-10', [CUP]);
  assert.match((await propose([[g.id, CUP2]])).summary, /Careful: 2025-05-10 at Aces Hall will count in two seasons of the same type/);
});

test('stale, expired and other-chat proposals change nothing', async () => {
  const cookie = await login('u-admin');
  for (const meanwhile of [
    (g) => patch(cookie, g.id, { periodIds: [QUARTER] }), // tagged by an admin
    (g) => patch(cookie, g.id, { date: '2025-07-04' }), // moved out of the season
    () => db.competition_periods.update({ where: { id: QUARTER }, data: { end_date: date('2025-06-29') } }),
    (g) => db.games.delete({ where: { id: g.id } }),
  ]) {
    const g = await game('2025-04-25');
    const p = await propose([[g.id, QUARTER]]);
    await meanwhile(g);
    const result = await apply(p.changeId);
    assert.deepEqual([result.applied, result.reason], [false, 'changed_meanwhile']);
    assert.ok((await tags(g.id)).every(([, by]) => by !== 'assistant'));
  }
  await db.competition_periods.update({ where: { id: QUARTER }, data: { end_date: date('2025-06-30') } });

  const g = await game('2025-04-26');
  const p = await propose([[g.id, QUARTER]]);
  assert.equal((await apply(p.changeId, chat2)).reason, 'not_found');
  await db.mcpPendingChange.update({ where: { id: p.changeId }, data: { expires_at: new Date(Date.now() - 1000) } });
  assert.equal((await apply(p.changeId)).reason, 'expired');
  assert.deepEqual(await tags(g.id), []);
});

// ---------------------------------------------------------------- taking away

test('takes away only a season it added, logged both ways', async () => {
  const g = await game('2025-04-14', [MONTH]);
  const added = await propose([[g.id, QUARTER]]);
  await apply(added.changeId);

  assert.match((await propose([[g.id, MONTH]], 'remove')).error, /was not added to "April 2025" by the assistant.*Tournaments page/);
  const p = await propose([[g.id, QUARTER]], 'remove');
  assert.match(p.summary, /^Take 1 game out of a season: 2025-04-14 at Aces Hall: "Q2 2025"\. The rankings of "Q2 2025" will leave this game out again/);
  assert.equal((await apply(p.changeId)).applied, true);
  assert.deepEqual(await tags(g.id), [[MONTH, 'auto']]);
  const row = await db.mcpChangeLog.findFirst({ where: { change_id: p.changeId } });
  assert.deepEqual([JSON.parse(row.before_value).seasons, JSON.parse(row.after_value).seasons], [['Q2 2025', 'April 2025'], ['April 2025']]);
});

test('the admin page still sets any season, logs it, and keeps who added the others', async () => {
  const g = await game('2025-04-15', [MONTH]);
  await apply((await propose([[g.id, QUARTER]])).changeId);
  const cookie = await login('u-admin');

  // Saving another field changes no season and logs nothing about seasons
  const logs = () => db.mcpChangeLog.count({ where: { kind: 'game_seasons', target: String(g.id) } });
  const count = await logs();
  assert.equal((await patch(cookie, g.id, { title: 'Renamed', periodIds: [MONTH, QUARTER] })).status, 200);
  assert.deepEqual(await tags(g.id), [[QUARTER, 'assistant'], [MONTH, 'auto']]);
  assert.equal(await logs(), count);

  // Seasons of another league are ignored, as before
  const saved = await patch(cookie, g.id, { periodIds: [OLD_QUARTER, KINGS] });
  assert.deepEqual(saved.body.game.periods.map((p) => p.name), ['Q1 2025']);
  assert.deepEqual(await tags(g.id), [[OLD_QUARTER, 'admin']]);
  const row = await db.mcpChangeLog.findFirst({ where: { target: String(g.id), source: 'admin' } });
  assert.deepEqual([row.player_uid, JSON.parse(row.after_value).seasons], ['u-admin', ['Q1 2025']]);

  assert.equal((await patch(await login('u-kings'), g.id, { periodIds: [] })).status, 403);
  assert.deepEqual(await tags(g.id), [[OLD_QUARTER, 'admin']]);
});

test('the cached games page shows the new season right away, every time', async () => {
  const cookie = await login('u-admin');
  await fetch(`${ON}/api/aces/admin/cache/`, { method: 'POST', headers: { cookie, ...ip() } });
  const g = await game('2025-06-30');
  // The ranking pages use MySQL-only queries; recent games is cached under the same refresh
  const seasonsShown = async () => {
    const response = await fetch(`${ON}/api/games/recent/?league=aces`, { headers: ip() });
    assert.equal(response.status, 200);
    return JSON.stringify((await response.json()).games.find((x) => x.game_uid === g.uid));
  };
  assert.ok(!(await seasonsShown()).includes('Q2 2025'));
  for (let round = 0; round < 2; round++) {
    serverLog = '';
    await apply((await propose([[g.id, QUARTER]])).changeId);
    assert.match(serverLog, /Rankings cache invalidated \(all\): rankings-all-1/);
    assert.ok((await seasonsShown()).includes('Q2 2025'), `added, round ${round}`);
    await apply((await propose([[g.id, QUARTER]], 'remove')).changeId);
    assert.ok(!(await seasonsShown()).includes('Q2 2025'), `removed, round ${round}`);
  }
});
