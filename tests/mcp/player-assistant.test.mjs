// A player's own assistant: signing in, what it can read, and what it can't.
//
//   npm run build && npm run build:server && npm run test:mcp
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { rmSync } from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import bcrypt from 'bcryptjs';
import { createTestDatabase } from './database.mjs';

const ON = 'http://localhost:3121';
const root = path.resolve(import.meta.dirname, '../..');
const ME = `${ON}/api/mcp/aces/me`;
const OWNER = `${ON}/api/mcp/aces`;
const TRIAL = `${ON}/api/mcp/kings/me`; // enabled, but not open to players
const CLAUDE = {
  id: 'https://claude.ai/oauth/mcp-oauth-client-metadata',
  redirect: 'https://claude.ai/api/mcp/auth_callback',
};

let db, dir, password, server;
let serverLog = '';
const hash = (secret) => createHash('sha256').update(secret).digest('hex');
const request = (url, options = {}) =>
  fetch(url, {
    redirect: 'manual',
    ...options,
    headers: { 'cf-connecting-ip': `test-${randomBytes(6).toString('hex')}`, ...options.headers },
  });

const people = [
  { id: 1, uid: 'u-ann', league_id: 1, first_name: 'Ann', last_name: 'Ace', nickname: 'Rocket' },
  { id: 2, uid: 'u-bob', league_id: 1, first_name: 'Bob', last_name: 'Bluff' },
  { id: 3, uid: 'u-cat', league_id: 1, first_name: 'Cat', last_name: 'Call' },
  { id: 4, uid: 'u-cal', league_id: 1, first_name: 'Cat', last_name: 'Caller' },
  { id: 5, uid: 'u-new', league_id: 1, first_name: 'Nia', last_name: 'New' },
  { id: 6, uid: 'u-owner', league_id: 1, first_name: 'Olive', last_name: 'Owner' },
  { id: 7, uid: 'u-kplayer', league_id: 2, first_name: 'Kit', last_name: 'King' },
  { id: 8, uid: 'u-kowner', league_id: 2, first_name: 'Kim', last_name: 'Crown' },
];

async function addResults() {
  await db.venues.createMany({
    data: [
      { id: 1, league_id: 1, name: 'Corner Tap', address: 'PRIVATE street', notes: 'PRIVATE note' },
      { id: 2, league_id: 1, name: 'Old Pub' },
      { id: 3, league_id: 1, name: 'Never Played' },
      { id: 4, league_id: 1, name: 'bonus' },
      { id: 5, league_id: 2, name: 'Kings Hall' },
    ],
  });
  const period = (id, name, period_type, from, to) => ({
    id, league_id: 1, name, period_type, start_date: new Date(from), end_date: new Date(to),
  });
  await db.competition_periods.createMany({
    data: [
      period(1, 'January 2026', 'monthly', '2026-01-01', '2026-01-31'),
      period(2, 'Q1 2026', 'quarterly', '2026-01-01', '2026-03-31'),
      period(3, 'Forever', 'annual', '2026-01-01', '2099-12-31'),
    ],
  });
  const game = (id, date, venue_id, more = {}) => ({ id, uid: `g${id}`, league_id: 1, venue_id, date: new Date(date), ...more });
  await db.games.createMany({
    data: [
      game(1, '2026-01-02', 1, { title: 'Opening Night', time: new Date('1970-01-01T19:30:00Z'), director: 'Dee', bonus_points: 2 }),
      game(2, '2026-01-09', 2),
      game(3, '2026-02-06', 1),
      game(4, '2026-02-07', 2), // Ann wasn't there
      game(5, '2026-01-01', 4), // not a real game
      { ...game(6, '2026-01-02', 5), league_id: 2 },
    ],
  });
  await db.game_periods.createMany({
    data: [[1, 1], [2, 1], [1, 2], [2, 2], [3, 2], [4, 2], [1, 3], [4, 3], [5, 2]].map(([game_id, period_id]) => ({ game_id, period_id })),
  });
  const points = { 1: 10, 2: 7, 3: 5, 4: 3 };
  const seat = (game_id, ...ids) =>
    ids.map((player_id, i) => ({ game_id, player_id, placement: i + 1, points: points[i + 1], player_score: Math.log((ids.length + 1) / (i + 1)) }));
  await db.appearances.createMany({
    data: [...seat(1, 1, 2, 3, 4), ...seat(2, 2, 1, 3), ...seat(3, 2, 3, 1), ...seat(4, 2, 3), ...seat(5, 1), ...seat(6, 7, 8)],
  });
  await db.knockouts.createMany({
    data: [
      { game_id: 1, hitman: 1, victim: 2 },
      { game_id: 1, hitman: 1, victim: 3 },
      { game_id: 1, hitman: null, victim: 4 },
      { game_id: 2, hitman: 2, victim: 1 },
      { game_id: 3, hitman: 2, victim: 1 },
      { game_id: 4, hitman: 1, victim: 3 }, // Ann has no result there
    ],
  });
  await db.bonus_trigger_types.create({ data: { id: 1, league_id: 1, name: 'Royal Flush', points: 4 } });
  await db.game_trigger_awards.createMany({
    data: [
      { game_id: 1, player_uid: 'u-ann', trigger_type_id: 1, total_points: 4 },
      { game_id: 1, player_uid: 'u-bob', trigger_type_id: 1, total_points: 4 },
    ],
  });
  await db.badge.create({ data: { badge_id: 'b1', short_description: 'First Win', criteria: 'Win a game', rarity: 1, league: 1 } });
  await db.playerBadge.createMany({
    data: [
      { player_uid: 'u-ann', badge_id: 'b1', earned_at: new Date('2026-01-02'), description: 'Opening night' },
      { player_uid: 'u-bob', badge_id: 'b1', earned_at: new Date('2026-01-09'), description: 'SECRET of Bob' },
    ],
  });
  const feedback = (tournament_draft_id, player_uid, comment) => ({
    league_id: 1, game_id: 1, tournament_draft_id, player_uid, rating: 4, comment,
    email_due_at: new Date(), answer_until: new Date(), answered_at: new Date(),
  });
  await db.gameFeedback.createMany({ data: [feedback(1, 'u-ann', 'Great night'), feedback(1, 'u-bob', 'SECRET of Bob')] });
  await db.player_reviews.create({
    data: { league_id: 1, reviewed_uid: 'u-ann', reviewer_uid: 'u-bob', rating: 5, review_text: 'Tough but fun', tags: 'friendly, fast' },
  });
}

before(async () => {
  ({ dir, db } = await createTestDatabase());
  password = randomBytes(12).toString('hex');
  const password_hash = await bcrypt.hash(password, 4);
  await db.leagues.createMany({ data: [{ id: 1, name: 'Aces League', slug: 'aces' }, { id: 2, name: 'Kings League', slug: 'kings' }] });
  await db.players_v2.createMany({
    data: people.map((p) => ({ ...p, email: `${p.uid}@example.test`, phone_number: '5550000', birthday: '07-19', password_hash })),
  });
  await db.league_roles.createMany({
    data: [{ league_id: 1, player_uid: 'u-owner', role: 'owner' }, { league_id: 2, player_uid: 'u-kowner', role: 'owner' }],
  });
  await addResults();

  server = spawn(process.execPath, ['--import', path.join(root, 'tests/mcp/preload.mjs'), 'dist/server.mjs'], {
    cwd: root,
    env: {
      PATH: process.env.PATH,
      NODE_ENV: 'production',
      PORT: new URL(ON).port,
      HOSTNAME: 'localhost',
      NEXTAUTH_URL: ON,
      NEXTAUTH_SECRET: randomBytes(32).toString('hex'),
      MCP_TEST_DB: dir,
      DATABASE_URL: 'mysql://none:none@127.0.0.1:1/none', // never used; proves nothing real is
      MCP_ENABLED_LEAGUES: 'aces,kings',
      MCP_PLAYER_LEAGUES: 'aces',
    },
  });
  server.stdout.on('data', (data) => (serverLog += data));
  server.stderr.on('data', (data) => (serverLog += data));
  for (let i = 0; i < 120; i++) {
    if (await fetch(`${ON}/api/auth/csrf/`).then((r) => r.ok, () => false)) return;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`Server did not start:\n${serverLog}`);
});

after(async () => {
  server?.kill();
  await db?.$disconnect();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

// ---------------------------------------------------------------- helpers

/** An approved connection with an access token, as the sign-in would leave it. */
async function connect(player_uid, league_id = 1, scope = 'player:read/1') {
  const token = `obl_at_${randomBytes(32).toString('base64url')}`;
  const connection = await db.mcpConnection.create({
    data: {
      player_uid, league_id, scope,
      client_id: CLAUDE.id, client_name: 'Claude', redirect_uri: CLAUDE.redirect,
      code_hash: hash(randomBytes(16).toString('hex')), code_challenge: 'x', code_expires_at: new Date(), code_used_at: new Date(),
    },
  });
  await db.mcpToken.create({
    data: { connection_id: connection.id, kind: 'access', token_hash: hash(token), expires_at: new Date(Date.now() + 3600_000) },
  });
  return { token, id: connection.id };
}
const isEnded = async (id) => (await db.mcpConnection.findUnique({ where: { id } })).revoked_at !== null;

const rpc = (token, method, params, url = ME) =>
  request(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${token}` },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
const answer = async (response) => JSON.parse((await response.text()).replace(/^[^{]*/, '')).result;
async function call(token, name, args = {}) {
  const response = await rpc(token, 'tools/call', { name, arguments: args });
  assert.equal(response.status, 200);
  return answer(response);
}
let annToken;
async function ask(name, args, token) {
  annToken ??= (await connect('u-ann')).token;
  const result = await call(token ?? annToken, name, args);
  assert.ok(!result.isError, JSON.stringify(result));
  return result.structuredContent;
}
async function refused(name, args) {
  annToken ??= (await connect('u-ann')).token;
  const result = await call(annToken, name, args);
  assert.ok(result.isError, JSON.stringify(result));
  return result.content[0].text;
}

async function login(uid, leagueSlug = 'aces') {
  const csrf = await request(`${ON}/api/auth/csrf/`);
  const { csrfToken } = await csrf.json();
  const cookie = csrf.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
  const response = await request(`${ON}/api/auth/callback/credentials/`, {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ csrfToken, email: `${uid}@example.test`, password, leagueSlug, json: 'true' }),
  });
  return response.headers.getSetCookie().find((c) => c.includes('session-token=')).split(';')[0];
}
const verifier = randomBytes(32).toString('base64url');
const authorizeUrl = (resource, scope = 'player:read') =>
  `${ON}/oauth/authorize/?${new URLSearchParams({
    response_type: 'code', client_id: CLAUDE.id, redirect_uri: CLAUDE.redirect, state: 's', scope, resource,
    code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256',
  })}`;
const see = async (url, cookie) => (await request(url, { headers: { cookie } })).text();
const form = (url, fields, headers = {}) =>
  request(url, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers },
    body: new URLSearchParams(fields),
  });

// ---------------------------------------------------------------- signing in

test('a player signs in from the address alone, and gets only the player tools', async () => {
  const first = await request(ME, { method: 'POST' });
  assert.equal(first.status, 401);
  const challenge = first.headers.get('www-authenticate');
  assert.match(challenge, /scope="player:read"/);
  const metadata = await (await request(/resource_metadata="([^"]+)"/.exec(challenge)[1])).json();
  assert.equal(metadata.resource, ME);
  assert.deepEqual(metadata.scopes_supported, ['player:read']);

  const cookie = await login('u-ann');
  const html = await see(authorizeUrl(ME), cookie);
  assert.match(html, /Connect Claude to your Aces League stats\?/);
  assert.match(html, /change anything/);
  assert.ok(!html.includes('blind schedules'), 'must not show what owners approve');
  const approval = await form(
    `${ON}/api/oauth/approve/`,
    { request: /name="request" value="([^"]+)"/.exec(html)[1], decision: 'allow' },
    { cookie, origin: ON }
  );
  const code = new URL(approval.headers.get('location')).searchParams.get('code');
  const exchange = (resource) =>
    form(`${ON}/api/oauth/token/`, {
      grant_type: 'authorization_code', code, code_verifier: verifier, client_id: CLAUDE.id, redirect_uri: CLAUDE.redirect, resource,
    });
  assert.equal((await (await exchange(OWNER)).json()).error, 'invalid_target');
  const tokens = await (await exchange(ME)).json();
  assert.equal(tokens.scope, 'player:read');

  const { tools } = await answer(await rpc(tokens.access_token, 'tools/list', {}));
  assert.deepEqual(tools.map((tool) => tool.name), [
    'get_my_overview', 'analyze_my_games', 'list_my_games', 'get_my_game', 'get_my_opponents', 'get_my_rankings',
  ]);
  for (const { name, annotations, inputSchema } of tools) {
    assert.equal(annotations.readOnlyHint, true, name);
    assert.ok(!/"(uid|playerUid|player)"/.test(JSON.stringify(inputSchema)), `${name} must not take a player`);
  }
  // A refresh keeps the kind
  const refreshed = await form(`${ON}/api/oauth/token/`, { grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: CLAUDE.id });
  assert.equal((await refreshed.json()).scope, 'player:read');
});

test('player and owner connections never work at each other\'s address', async () => {
  const player = await connect('u-owner'); // an owner who also plays
  const owner = await connect('u-owner', 1, 'league:write/11');
  assert.equal((await rpc(player.token, 'tools/list', {}, ME)).status, 200);
  assert.equal((await rpc(owner.token, 'tools/list', {}, OWNER)).status, 200);
  assert.equal((await rpc(player.token, 'tools/list', {}, OWNER)).status, 401);
  assert.equal((await rpc(owner.token, 'tools/list', {}, ME)).status, 401);
  assert.equal((await rpc(player.token, 'tools/list', {}, TRIAL)).status, 401);
  assert.equal(await isEnded(player.id), false);
  assert.equal(await isEnded(owner.id), false);

  // Nor can a player get owner access by asking for the owner address
  assert.match(await see(authorizeUrl(OWNER, 'league:read'), await login('u-ann')), /Owner account needed/);
});

test('in a league that is not open to players yet, only owners can connect and see the card', async () => {
  const [player, owner] = [await login('u-kplayer', 'kings'), await login('u-kowner', 'kings')];
  assert.match(await see(authorizeUrl(TRIAL), player), /Not open yet/);
  assert.match(await see(authorizeUrl(TRIAL), owner), /your Kings League stats/);

  const waiting = await connect('u-kplayer', 2);
  assert.equal((await rpc(waiting.token, 'tools/list', {}, TRIAL)).status, 401);
  assert.equal(await isEnded(waiting.id), false, 'closing for a while must not end connections');

  assert.ok(!(await see(`${ON}/l/kings/stats/`, player)).includes('/api/mcp/'));
  const card = await see(`${ON}/l/kings/stats/`, owner);
  assert.ok(card.includes(TRIAL) && card.includes('Only league owners'));
  const open = await see(`${ON}/l/aces/stats/`, await login('u-ann'));
  assert.ok(open.includes(ME) && !open.includes('Only league owners'));
});

test('an account of another league, or one that is gone, is cut off', async () => {
  assert.match(await see(authorizeUrl(ME), await login('u-kplayer', 'kings')), /Player account needed/);
  const stranger = await connect('u-kplayer', 1);
  assert.equal((await rpc(stranger.token, 'tools/list', {})).status, 401);
  assert.equal(await isEnded(stranger.id), true);
  const gone = await connect('u-deleted', 1);
  assert.equal((await rpc(gone.token, 'tools/list', {})).status, 401);
});

test('the connected assistants page tells the two kinds apart', async () => {
  const owner = await connect('u-owner');
  await db.mcpToken.create({
    data: { connection_id: owner.id, kind: 'refresh', token_hash: hash(randomBytes(8).toString('hex')), expires_at: new Date(Date.now() + 3600_000) },
  });
  const page = await see(`${ON}/oauth/connections/`, await login('u-owner'));
  assert.ok(page.includes('Reads your own stats') && page.includes(ME));
  const player = await see(`${ON}/oauth/connections/`, await login('u-ann'));
  assert.ok(player.includes(ME) && !player.includes('Connect an assistant to'));
});

// ---------------------------------------------------------------- the answers

test('the overview: totals, names to ask about, badges and reviews', async () => {
  const me = await ask('get_my_overview');
  assert.equal(me.player.name, 'Ann Ace');
  assert.equal(me.allTime.games, 3); // not the game of the "bonus" venue
  assert.equal(me.allTime.points, 28); // 10+2+4, 7 and 5
  assert.equal(me.allTime.knockouts, 2);
  assert.equal(me.knockoutsNotCounted.count, 1);
  assert.deepEqual(me.venues, ['Corner Tap', 'Old Pub']);
  assert.deepEqual(me.seasons, { monthly: ['January 2026'], quarterly: ['Q1 2026'], annual: ['Forever'] });
  assert.deepEqual(me.gamesWithDetail, { startTime: 1, director: 1, title: 1, whoKnockedThemOut: 2 });
  assert.equal(me.badges[0].note, 'Opening night');
  assert.deepEqual([me.reviewsByOthers[0].from, me.reviewsByOthers[0].tags], ['Bob Bluff', ['friendly', 'fast']]);
});

test('free questions: filter, split and sort in any combination', async () => {
  const best = await ask('analyze_my_games', { groupBy: ['venue'], sortBy: 'averagePercentBeaten' });
  assert.deepEqual(best.groups.map((g) => [g.group.venue, g.games, g.averagePercentBeaten]), [['Corner Tap', 2, 50], ['Old Pub', 1, 50]]);
  const places = await ask('analyze_my_games', { groupBy: ['placement'], sortBy: 'averagePlacement' });
  assert.deepEqual(places.groups.map((g) => g.group.placement), [1, 2, 3]);
  const months = await ask('analyze_my_games', { filter: { venues: ['corner tap'] }, groupBy: ['month', 'weekday'], sortBy: 'firstGame', order: 'asc' });
  assert.deepEqual(months.groups.map((g) => g.group), [{ month: '2026-01', weekday: 'Friday' }, { month: '2026-02', weekday: 'Friday' }]);
  const paged = await ask('analyze_my_games', { groupBy: ['month'], limit: 1 });
  assert.deepEqual([paged.groupCount, paged.groups.length, paged.nextOffset], [2, 1, 1]);
  assert.equal((await ask('analyze_my_games', { filter: { from: '2030-01-01' } })).total.games, 0);
  // With someone in particular at the table: Cat Caller only played the first game
  assert.equal((await ask('analyze_my_games', { filter: { playedWith: ['cat caller'] } })).total.games, 1);
  assert.equal((await ask('analyze_my_games', { filter: { playedWith: ['Bob', 'u-cat'] } })).total.games, 3);
});

test('the games one by one, and one in full', async () => {
  const list = await ask('list_my_games', { columns: ['gameId', 'time', 'points', 'knockedOut', 'knockedOutBy'], limit: 2 });
  assert.equal(list.total, 3);
  assert.deepEqual(list.rows[0], ['g3', null, 5, null, 'Bob Bluff']);
  assert.equal(list.nextOffset, 2);
  const rest = await ask('list_my_games', { columns: ['gameId', 'time', 'points', 'knockedOut'], offset: 2 });
  assert.deepEqual(rest.rows, [['g1', '19:30', 16, 'Bob Bluff, Cat Call']]);
  assert.equal(rest.nextOffset, undefined);

  const game = await ask('get_my_game', { gameId: 'g1' });
  assert.deepEqual([game.placementPoints, game.gameBonusPoints, game.triggerPoints], [10, 2, 4]);
  assert.deepEqual(game.bonusTriggers, [{ name: 'Royal Flush', quantity: 1, points: 4 }]);
  assert.deepEqual(game.myRating, { stars: 4, comment: 'Great night' });
  assert.deepEqual(game.results.map((r) => [r.placement, r.name, r.isMe, r.points, r.knockedOutBy]), [
    [1, 'Ann Ace', true, 16, null], [2, 'Bob Bluff', false, 13, 'Ann Ace'], [3, 'Cat Call', false, 7, 'Ann Ace'], [4, 'Cat Caller', false, 5, null],
  ]);
});

test('against other players', async () => {
  const { items, total } = await ask('get_my_opponents', { sortBy: 'theyKnockedMeOut' });
  assert.equal(total, 3);
  assert.deepEqual(items[0], {
    id: 'u-bob', name: 'Bob Bluff', nickname: null, gamesTogether: 3, iFinishedAhead: 1, theirAveragePlacement: 1.33,
    iFinishedAheadPercent: 33.3, iKnockedThemOut: 1, theyKnockedMeOut: 2,
  });
  assert.equal((await ask('get_my_opponents', { name: 'bob', filter: { months: [1] } })).items[0].gamesTogether, 2);
});

test('rankings match the rankings page, bonus points included', async () => {
  const { items } = await ask('get_my_rankings');
  const short = (r) => [r.season, r.rank, r.players, r.games, r.points, r.leaderPoints, r.finished];
  assert.deepEqual(items.map(short), [
    ['Forever', 2, 4, 1, 16, 23, false], // Bob: 13 and 10
    ['Q1 2026', 2, 4, 3, 28, 43, true],
    ['January 2026', 1, 4, 2, 23, 23, true], // shared with Bob: 13 + 10
  ]);
  assert.equal((await ask('get_my_rankings', { type: 'Monthly' })).total, 1);
});

test('a player without games gets empty answers, not errors', async () => {
  const { token } = await connect('u-new');
  assert.equal((await ask('get_my_overview', {}, token)).allTime.games, 0);
  assert.deepEqual((await ask('analyze_my_games', { groupBy: ['venue'] }, token)).groups, []);
  assert.deepEqual((await ask('get_my_opponents', {}, token)).items, []);
  assert.deepEqual((await ask('get_my_rankings', {}, token)).items, []);
});

// ------------------------------------------------------ what it can't reach

test('mistakes are explained, not answered with zero', async () => {
  assert.match(await refused('analyze_my_games', { filter: { venues: ['Corner Pub'] } }), /Theirs are: Corner Tap, Old Pub/);
  assert.match(await refused('analyze_my_games', { filter: { playedWith: ['Zoe'] } }), /never shared a game/);
  assert.match(await refused('analyze_my_games', { filter: { playedWith: ['cat'] } }), /Several people fit.*u-cat.*u-cal/s);
  assert.match(await refused('get_my_rankings', { type: 'weekly' }), /monthly/);
  for (const filter of [{ from: '2026-02-30' }, { venue: 'Old Pub' }, { months: [13] }]) await refused('analyze_my_games', { filter });
});

test('nobody else\'s record, and no contact details, in any answer', async () => {
  // A game Ann missed, and one of another league
  for (const gameId of ['g4', 'g6', 'nope']) assert.match(await refused('get_my_game', { gameId }), /no game with that id/);
  const everything = JSON.stringify([
    await ask('get_my_overview'),
    await ask('analyze_my_games', { groupBy: ['knocked_out_by'] }),
    await ask('list_my_games'),
    await ask('get_my_game', { gameId: 'g1' }),
    await ask('get_my_opponents'),
    await ask('get_my_rankings'),
    // Naming someone else changes nothing
    (await call(annToken, 'get_my_overview', { uid: 'u-bob', playerUid: 'u-bob' })).structuredContent,
  ]);
  for (const hidden of ['@example', '5550000', '07-19', 'PRIVATE', 'SECRET', 'password', 'Kings']) {
    assert.ok(!everything.includes(hidden), `should not contain ${hidden}`);
  }
});
