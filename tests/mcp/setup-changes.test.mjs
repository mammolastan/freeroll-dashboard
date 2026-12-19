// Changing venues, seasons, blind schedules and bonus triggers, creating the next
// seasons and awarding badges: propose, the owner confirms, then apply; the high-risk ones that
// stay on the admin pages; and the change log, from the admin pages and the
// assistant.
//
//   npm run build && npm run build:server && npm run test:mcp
//
// Starts the built site with a throwaway database, like changes.test.mjs.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { existsSync, rmSync } from 'node:fs';
import path from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import bcrypt from 'bcryptjs';
import { createTestDatabase } from './database.mjs';

const ON = 'http://localhost:3114';
const root = path.resolve(import.meta.dirname, '../..');
const APPROVED = 'league:write/10';

let db, dir, password;
let serverLog = '';
const servers = [];

const people = {
  owner: { uid: 'u-owner', league_id: 1, email: 'owner@example.test', first_name: 'Olive', last_name: 'Owner' },
  admin: { uid: 'u-admin', league_id: 1, email: 'admin@example.test', first_name: 'Adam', last_name: 'Admin' },
  kings: { uid: 'u-kings', league_id: 2, email: 'kings@example.test', first_name: 'Kenny', last_name: 'Crown' },
};

// ---------------------------------------------------------------- dates, relative to today (UTC)

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const pad = (n) => String(n).padStart(2, '0');
const now = new Date();
const Y = now.getUTCFullYear();
const M = now.getUTCMonth() + 1; // 1..12
const TODAY = `${Y}-${pad(M)}-${pad(now.getUTCDate())}`;
const lastDay = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const monthAfter = (y, m, n = 1) => ({ y: y + Math.floor((m - 1 + n) / 12), m: ((m - 1 + n) % 12) + 1 });
const Q = Math.floor((M - 1) / 3) + 1;
const qStart = (Q - 1) * 3 + 1;
const nextMonth = monthAfter(Y, M);
const nextQuarterStart = monthAfter(Y, qStart, 3);
const nextQuarterEnd = monthAfter(Y, qStart, 5);

const SEASONS = {
  month: { name: `${MONTHS[M - 1]} ${Y}`, period_type: 'monthly', start: `${Y}-${pad(M)}-01`, end: `${Y}-${pad(M)}-${lastDay(Y, M)}` },
  quarter: {
    name: `Q${Q} ${Y}`,
    period_type: 'quarterly',
    start: `${Y}-${pad(qStart)}-01`,
    end: `${Y}-${pad(qStart + 2)}-${lastDay(Y, qStart + 2)}`,
  },
  // Ended long ago and inactive: never "in use", but can be continued by naming its type
  annual: { name: `Season ${Y - 2}`, period_type: 'annual', start: `${Y - 2}-01-01`, end: `${Y - 2}-12-31`, active: false },
  cup: { name: 'Cup 2025', period_type: 'cup', start: '2025-03-01', end: '2025-03-31' },
};

// ---------------------------------------------------------------- set-up (as in changes.test.mjs)

/** Players for the badge awards. Made up, like everyone here. */
const players = [
  { uid: 'u-p1', league_id: 1, email: 'p1@example.test', first_name: 'Dana', last_name: 'Deuce', nickname: 'Ducks' },
  { uid: 'u-p2', league_id: 1, email: 'p2@example.test', first_name: 'Flo', last_name: 'Flop' },
  { uid: 'u-p3', league_id: 1, email: 'p3@example.test', first_name: 'Toby', last_name: 'Turn' },
];
const QUARTERLY = '6a03f9eb-0849-11f0-ac35-5254008c1d2e'; // can be earned again
const badgeRow = (badge_id, league, short_description, more) => ({ badge_id, league, short_description, criteria: 'Win', rarity: 1, ...more });

const hash = (secret) => createHash('sha256').update(secret).digest('hex');

async function connect(player_uid, league_id, scope = APPROVED) {
  const token = `obl_at_${randomBytes(32).toString('base64url')}`;
  const connection = await db.mcpConnection.create({
    data: {
      player_uid,
      league_id,
      client_id: 'https://claude.ai/oauth/mcp-oauth-client-metadata',
      client_name: 'Claude',
      redirect_uri: 'https://claude.ai/api/mcp/auth_callback',
      scope,
      code_hash: hash(randomBytes(16).toString('hex')),
      code_challenge: 'x',
      code_expires_at: new Date(),
      code_used_at: new Date(),
    },
  });
  await db.mcpToken.create({
    data: { connection_id: connection.id, kind: 'access', token_hash: hash(token), expires_at: new Date(Date.now() + 3600_000) },
  });
  return { token, connectionId: connection.id };
}

async function startServer(origin, enabledLeagues) {
  const child = spawn(process.execPath, ['--import', path.join(root, 'tests/mcp/preload.mjs'), 'dist/server.mjs'], {
    cwd: root,
    env: {
      PATH: process.env.PATH,
      NODE_ENV: 'production',
      PORT: new URL(origin).port,
      HOSTNAME: 'localhost',
      NEXTAUTH_URL: origin,
      NEXTAUTH_SECRET: randomBytes(32).toString('hex'),
      MCP_TEST_DB: dir,
      DATABASE_URL: 'mysql://none:none@127.0.0.1:1/none', // never used; proves nothing real is
      MCP_ENABLED_LEAGUES: enabledLeagues,
    },
  });
  child.stdout.on('data', (data) => (serverLog += data));
  child.stderr.on('data', (data) => (serverLog += data));
  servers.push(child);
  for (let i = 0; i < 120; i++) {
    if (await fetch(`${origin}/api/auth/csrf/`).then((r) => r.ok, () => false)) return;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`Server did not start:\n${serverLog}`);
}

const SETTINGS = {
  timezone: 'UTC',
  bonusPointsEnabled: true,
  gameDefaults: { allowChat: true, allowSelfCheckIn: true, defaultStartPoints: 0, defaultBlindScheduleId: 2 },
};
const LEVELS = [
  { level: 1, duration: 20, smallBlind: 100, bigBlind: 200, isbreak: false },
  { level: 2, duration: 10, smallBlind: 0, bigBlind: 0, isbreak: true },
  { level: 3, duration: 20, smallBlind: 200, bigBlind: 400, isbreak: false },
];
const ids = {};

before(async () => {
  ({ dir, db } = await createTestDatabase());
  password = randomBytes(12).toString('hex');
  const password_hash = await bcrypt.hash(password, 4);
  await db.leagues.createMany({
    data: [
      { id: 1, name: 'Aces League', slug: 'aces', league_settings: JSON.stringify(SETTINGS) },
      { id: 2, name: 'Kings League', slug: 'kings', league_settings: JSON.stringify(SETTINGS) },
    ],
  });
  await db.players_v2.createMany({ data: Object.values(people).map((p) => ({ ...p, password_hash })) });
  await db.league_roles.createMany({
    data: [
      { league_id: 1, player_uid: 'u-owner', role: 'owner' },
      { league_id: 1, player_uid: 'u-admin', role: 'admin' },
      { league_id: 2, player_uid: 'u-kings', role: 'owner' },
    ],
  });
  const levels = JSON.stringify(LEVELS);
  await db.blindSchedule.createMany({
    data: [
      { id: 1, league_id: null, name: 'Standard', levels },
      { id: 2, league_id: 1, name: 'Aces Turbo', levels, self_checkin_cutoff_level: 1 },
      { id: 3, league_id: 2, name: 'Kings Deep', levels },
    ],
  });
  await db.venues.createMany({
    data: [
      { id: 1, league_id: 1, name: 'Aces Hall', address: '1 Private Lane' },
      { id: 2, league_id: 1, name: 'Old Barn', is_active: false },
      { id: 3, league_id: 1, name: 'Empty Room' },
      { id: 10, league_id: 2, name: 'Kings Den' },
    ],
  });
  for (const [key, s] of Object.entries(SEASONS)) {
    const row = await db.competition_periods.create({
      data: {
        league_id: 1,
        name: s.name,
        period_type: s.period_type,
        start_date: new Date(`${s.start}T00:00:00Z`),
        end_date: new Date(`${s.end}T00:00:00Z`),
        is_active: s.active ?? true,
      },
    });
    ids[key] = row.id;
  }
  ids.kingsSeason = (
    await db.competition_periods.create({
      data: { league_id: 2, name: 'Kings Q', period_type: 'quarterly', start_date: new Date('2025-01-01'), end_date: new Date('2025-03-31') },
    })
  ).id;
  // Cup 2025: two games in it, one game in its dates that isn't
  for (const [uid, date, tagged] of [['g1', '2025-03-10', true], ['g2', '2025-03-20', true], ['g3', '2025-03-25', false]]) {
    const game = await db.games.create({ data: { uid, league_id: 1, venue_id: 1, date: new Date(`${date}T00:00:00Z`) } });
    if (tagged) await db.game_periods.create({ data: { game_id: game.id, period_id: ids.cup } });
  }
  await db.tournamentDraft.create({
    data: {
      tournament_date: new Date(),
      director_name: 'TD',
      venue: 'Aces Hall',
      venue_id: 1,
      league_id: 1,
      blind_schedule: '2',
      game_started: false,
    },
  });
  await db.players_v2.createMany({ data: players });
  await db.badge.createMany({
    data: [
      badgeRow('b-charity', 0, 'Charity Champ'),
      badgeRow('b-aces', 1, 'Aces Hero'),
      badgeRow('b-rules', 1, 'Rule Keeper'),
      badgeRow('b-kings', 2, 'Kings Hero'),
      badgeRow('b-off', 0, 'Retired Badge', { enabled: false }),
      badgeRow('b-twin1', 0, 'Twin'),
      badgeRow('b-twin2', 1, 'Twin'),
      badgeRow(QUARTERLY, 0, 'Quarterly Champ'),
    ],
  });
  ids.royal = (await db.bonus_trigger_types.create({ data: { league_id: 1, name: 'Royal Flush', points: 200 } })).id;
  ids.bounty = (await db.bonus_trigger_types.create({ data: { league_id: null, name: 'Bounty Chip', points: 500 } })).id;
  await startServer(ON, 'aces,kings');
});

after(async () => {
  for (const server of servers) server.kill();
  await db?.$disconnect();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

// ---------------------------------------------------------------- helpers

const randomIp = () => `test-${randomBytes(6).toString('hex')}`;

const callTool = (token, name, args = {}, slug = 'aces') =>
  fetch(`${ON}/api/mcp/${slug}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'cf-connecting-ip': randomIp(),
      ...(token && { authorization: `Bearer ${token}` }),
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
  });

const answer = async (response) => JSON.parse((await response.text()).replace(/^[^{]*/, ''));

async function tool(who, name, args = {}, slug = 'aces') {
  const response = await callTool(who.token, name, args, slug);
  assert.equal(response.status, 200);
  const { result } = await answer(response);
  assert.ok(!result.isError, JSON.stringify(result));
  return result.structuredContent;
}

async function toolError(who, name, args = {}, slug = 'aces') {
  const response = await callTool(who.token, name, args, slug);
  assert.equal(response.status, 200);
  const { result, error } = await answer(response);
  if (error) return error.message;
  assert.ok(result.isError, JSON.stringify(result));
  return result.content[0].text;
}

const apply = (who, changeId, slug) => tool(who, 'apply_change', { changeId }, slug);

async function login(who) {
  const csrf = await fetch(`${ON}/api/auth/csrf/`, { headers: { 'cf-connecting-ip': randomIp() } });
  const { csrfToken } = await csrf.json();
  const cookie = csrf.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
  const response = await fetch(`${ON}/api/auth/callback/credentials/`, {
    method: 'POST',
    redirect: 'manual',
    headers: { cookie, 'content-type': 'application/x-www-form-urlencoded', 'cf-connecting-ip': randomIp() },
    body: new URLSearchParams({ csrfToken, email: who.email, password, leagueSlug: 'aces', json: 'true' }),
  });
  const session = response.headers.getSetCookie().find((c) => c.includes('session-token='));
  assert.ok(session, 'login failed');
  return session.split(';')[0];
}

/** An admin API call as the admin pages make it. */
const admin = async (method, address, body) => {
  const cookie = await login(people.admin);
  const response = await fetch(`${ON}${address}`, {
    method,
    headers: { cookie, 'content-type': 'application/json', 'cf-connecting-ip': randomIp() },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  return { status: response.status, body: await response.json() };
};

const logRows = (where = {}) => db.mcpChangeLog.findMany({ where, orderBy: { id: 'asc' } });
const json = (text) => (text === null ? null : JSON.parse(text));
const pendingCount = () => db.mcpPendingChange.count();

/** A high-risk answer: steps for the owner, nothing stored. */
async function assertAdminSteps(who, toolName, args, page, pattern) {
  const count = await pendingCount();
  const steps = await tool(who, toolName, args);
  assert.equal(steps.status, 'owner_does_it_in_admin_pages');
  assert.equal(steps.pendingChange, null);
  assert.equal(steps.changeId, undefined);
  assert.equal(steps.risk, 'high');
  assert.match(steps.why, /Nothing has changed/);
  assert.equal(steps.adminPage.url, `${ON}/l/aces/admin/${page}/`);
  assert.match(steps.steps[0], new RegExp(`^1\\. Open the .* page in the admin area: ${ON}/l/aces/admin/${page}/$`));
  assert.match(steps.steps.join(' '), pattern);
  assert.equal(await pendingCount(), count, 'nothing stored');
  return steps;
}

let owner, owner2;
beforeEach(async () => {
  owner = await connect('u-owner', 1);
  owner2 = await connect('u-owner', 1);
});

// ---------------------------------------------------------------- links to the admin pages

const link = (page, slug = 'aces') => `${ON}/l/${slug}/admin/${page ? `${page}/` : ''}`;
const adminLinks = (text) => [...text.matchAll(/https?:\/\/[^\s"')\]\\]*\/admin\/[^\s"')\]\\]*/g)].map(([url]) => url);

async function instructionsFor(who, slug) {
  const response = await fetch(`${ON}/api/mcp/${slug}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'cf-connecting-ip': randomIp(),
      authorization: `Bearer ${who.token}`,
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } },
    }),
  });
  return (await answer(response)).result.instructions;
}

test('admin links: the instructions list every page of this league only, and each one opens', async () => {
  const kings = await connect('u-kings', 2);
  const cookie = await login(people.owner);
  for (const [who, slug, other] of [[owner, 'aces', 'kings'], [kings, 'kings', 'aces']]) {
    const text = await instructionsFor(who, slug);
    assert.match(text, /name that page as a clickable link/);
    assert.match(text, /no admin page can remove a badge or merge players/);
    const urls = adminLinks(text);
    assert.ok(urls.length >= 18);
    assert.equal(new Set(urls).size, urls.length, 'each page once');
    assert.ok(urls.every((url) => url.startsWith(link('', slug))));
    assert.ok(!text.includes(`/l/${other}/`));
    assert.ok(text.includes(`[Members](${link('members', slug)})`));
    const { adminPages } = await tool(who, 'describe_settings', {}, slug);
    assert.deepEqual(adminPages.map((p) => p.url).sort(), urls.filter((url) => url !== link('', slug)).sort());
    if (slug === 'aces') {
      for (const url of urls) {
        const page = url.slice(link('').length).replace(/\/$/, '');
        const folder = path.join(root, 'app/l/[leagueSlug]/admin');
        assert.ok([page, `(fullscreen)/${page}`].some((f) => existsSync(path.join(folder, f, 'page.tsx'))), url);
        if (page === 'trends') continue; // its query only runs on MySQL
        const response = await fetch(url, { redirect: 'manual', headers: { cookie, 'cf-connecting-ip': randomIp() } });
        assert.equal(response.status, 200, url);
      }
    }
  }
});

test('admin links: lists, proposals and refusals carry the page where the owner can do it', async () => {
  for (const [name, page] of [
    ['list_venues', 'venues'],
    ['list_seasons', 'seasons'],
    ['list_blind_schedules', 'blind-schedules'],
    ['list_bonus_triggers', 'bonus-triggers'],
    ['list_badges', 'badges'],
    ['list_guides', 'help'],
    ['find_players', 'members'],
  ]) {
    const result = await tool(owner, name);
    assert.equal(result.adminPage.url, link(page), name);
    assert.ok(adminLinks(JSON.stringify(result)).every((url) => url.startsWith(link(''))), name);
  }
  const kings = await connect('u-kings', 2);
  assert.equal((await tool(kings, 'list_venues', {}, 'kings')).adminPage.url, link('venues', 'kings'));

  const venue = await tool(owner, 'propose_venue_change', { action: 'create', name: 'Link Test Hall' });
  assert.deepEqual(venue.adminPage, { name: 'Venues', url: link('venues') });
  const setting = await tool(owner, 'propose_setting_change', { changes: [{ setting: 'gameDefaults.allowChat', value: false }] });
  assert.deepEqual(setting.changes[0].adminPage, { name: 'Game Defaults', url: link('game-defaults') });
  const award = await tool(owner, 'propose_badge_award', { player_uid: 'u-p3', badge: 'b-charity', reason: 'Link test' });
  assert.equal(award.adminPage.url, link('badges'));

  // Merging: the page shows both players, and says it can't merge. Removing a badge: no page at all
  const merge = await tool(owner, 'propose_player_merge', { keep_uid: 'u-p1', merge_uid: 'u-p2' });
  assert.equal(merge.adminPage.url, link('members'));
  assert.match(merge.adminPage.note, /cannot merge/);
  const { id } = await db.playerBadge.create({ data: { player_uid: 'u-p3', badge_id: 'b-rules', earned_at: new Date() } });
  const removal = await tool(owner, 'propose_badge_removal', { player_uid: 'u-p3', award_id: id });
  assert.deepEqual(adminLinks(JSON.stringify(removal)), []);
  await db.playerBadge.delete({ where: { id } });

  // A refusal that names a page links it, once; one that names none stays as it was
  const refusal = await toolError(owner, 'propose_season_change', { action: 'edit', seasonId: ids.cup, type: 'other' });
  assert.match(refusal, /on the Seasons page/);
  assert.deepEqual(adminLinks(refusal), [link('seasons')]);
  assert.deepEqual(adminLinks(await toolError(owner, 'propose_venue_change', { action: 'create' })), []);
  const draft = await db.tournamentDraft.findFirst({ where: { league_id: 1 } });
  const entry = await db.tournamentDraftPlayer.create({ data: { tournament_draft_id: draft.id, player_uid: 'u-p1', player_name: 'Dana Deuce', is_new_player: false, t_assign: 0 } });
  const open = await toolError(owner, 'propose_player_merge', { keep_uid: 'u-p1', merge_uid: 'u-p2' });
  assert.match(open, /In Tournament Entry, finalize it/);
  assert.deepEqual(adminLinks(open), [link('tournament-entry')]);
  await db.tournamentDraftPlayer.delete({ where: { id: entry.id } });
});

// ---------------------------------------------------------------- venues

test('venues: create, then edit, through the assistant, logged as the assistant', async () => {
  const proposal = await tool(owner, 'propose_venue_change', {
    action: 'create',
    name: 'River Room',
    address: '9 Dock Street',
    latitude: 33.75,
    longitude: -84.39,
  });
  assert.equal(proposal.status, 'waiting_for_owner');
  assert.equal(proposal.risk, 'medium');
  assert.match(proposal.summary, /Add the venue "River Room" to Aces League\. Address: 9 Dock Street\. Map location: 33\.75, -84\.39\./);
  assert.match(proposal.summary, /Medium risk/);
  assert.equal(await db.venues.count({ where: { name: 'River Room' } }), 0, 'nothing yet');

  const applied = await apply(owner, proposal.changeId);
  assert.equal(applied.applied, true);
  const venue = await db.venues.findFirst({ where: { name: 'River Room' } });
  assert.deepEqual([venue.league_id, venue.address, Number(venue.latitude), venue.is_active], [1, '9 Dock Street', 33.75, true]);
  const [row] = await logRows({ change_id: proposal.changeId });
  assert.deepEqual(
    [row.league_id, row.player_uid, row.source, row.client_name, row.kind, row.target, json(row.before_value)],
    [1, 'u-owner', 'assistant', 'Claude', 'venue', String(venue.id), null]
  );
  assert.equal(json(row.after_value).name, 'River Room');

  // Rename and a new address: the saved address is never shown
  const edit = await tool(owner, 'propose_venue_change', { action: 'edit', venueId: 1, name: 'Aces Hall East', address: '2 New Road' });
  assert.match(edit.summary, /Name from "Aces Hall" to "Aces Hall East"; Address from the saved address \(not shown here\) to "2 New Road"/);
  assert.match(edit.summary, /including its 3 past game\(s\)/);
  assert.ok(!JSON.stringify(edit).includes('1 Private Lane'));
  await apply(owner, edit.changeId);
  assert.equal((await db.venues.findUnique({ where: { id: 1 } })).name, 'Aces Hall East');

  // An inactive venue made active again is medium risk
  const back = await tool(owner, 'propose_venue_change', { action: 'edit', venueId: 2, active: true });
  assert.match(back.summary, /Active from No to Yes.*can be picked for new games again/);
  await apply(owner, back.changeId);
  assert.equal((await db.venues.findUnique({ where: { id: 2 } })).is_active, true);
});

test('venues: names are unique everywhere, input is checked, and high-risk changes give steps', async () => {
  const cases = [
    [{ action: 'create', name: 'Kings Den' }, /Another venue on Open Bar League already has that name/],
    [{ action: 'create' }, /needs a name/],
    [{ action: 'create', name: 'X', latitude: 1 }, /latitude and longitude together/],
    [{ action: 'edit', venueId: 10, name: 'Mine now' }, /no venue with that id/],
    [{ action: 'edit', venueId: 3, name: 'Empty Room' }, /Nothing would change/],
    [{ action: 'edit', venueId: 3, name: 'Kings Den' }, /already has that name/],
    [{ action: 'edit', venueId: 3 }, /Say what to change/],
  ];
  const count = await pendingCount();
  for (const [args, message] of cases) {
    assert.match(await toolError(owner, 'propose_venue_change', args), message, JSON.stringify(args));
  }
  assert.equal(await pendingCount(), count);
  assert.ok(!(await toolError(owner, 'propose_venue_change', cases[0][0])).includes('Kings League'), "never says whose");

  await assertAdminSteps(owner, 'propose_venue_change', { action: 'edit', venueId: 3, active: false }, 'venues', /"Mark inactive"/);
  const used = await assertAdminSteps(owner, 'propose_venue_change', { action: 'delete', venueId: 1 }, 'venues', /"Mark inactive"/);
  assert.match(used.why, /cannot be deleted because 3 game\(s\) and 1 tournament\(s\) use it/);
  await assertAdminSteps(owner, 'propose_venue_change', { action: 'delete', venueId: 3 }, 'venues', /"Delete venue"/);
  assert.equal(await db.venues.count({ where: { id: 3, is_active: true } }), 1);
});

test('venues: the admin page saves as before and is logged as the admin page', async () => {
  const created = await admin('POST', '/api/aces/venues/', { name: '  Back Room ', isActive: true });
  assert.equal(created.status, 201);
  assert.deepEqual(Object.keys(created.body.venue), ['id', 'name', 'address', 'notes', 'isActive', 'latitude', 'longitude', 'checkinRadiusMeters']);
  assert.equal(created.body.venue.name, 'Back Room');
  const id = created.body.venue.id;
  assert.deepEqual(await admin('POST', '/api/aces/venues/', { name: 'Kings Den' }), {
    status: 409,
    body: { error: 'A venue with this name already exists' },
  });
  assert.deepEqual(await admin('POST', '/api/aces/venues/', { name: ' ' }), { status: 400, body: { error: 'Name is required' } });

  const updated = await admin('PUT', `/api/aces/venues/${id}/`, { notes: 'side door', isActive: false });
  assert.equal(updated.status, 200);
  assert.equal(updated.body.venue.isActive, false);
  assert.deepEqual(await admin('PUT', '/api/aces/venues/10/', { name: 'x' }), { status: 404, body: { error: 'Venue not found' } });
  assert.equal((await admin('DELETE', '/api/aces/venues/1/')).status, 409);
  assert.deepEqual(await admin('DELETE', `/api/aces/venues/${id}/`), { status: 200, body: { success: true } });

  const rows = await logRows({ kind: 'venue', target: String(id) });
  assert.deepEqual(
    rows.map((r) => [r.source, r.player_uid, r.client_name, json(r.before_value)?.active ?? null, json(r.after_value)?.active ?? null]),
    [
      ['admin', 'u-admin', null, null, true],
      ['admin', 'u-admin', null, true, false],
      ['admin', 'u-admin', null, false, null],
    ]
  );
});

// ---------------------------------------------------------------- seasons

test('seasons: create and edit through the assistant; overlaps and name clashes are refused', async () => {
  const create = await tool(owner, 'propose_season_change', {
    action: 'create',
    name: 'Cup 2024',
    type: 'cup',
    startDate: '2024-03-01',
    endDate: '2024-03-31',
  });
  assert.match(create.summary, /Create the cup season "Cup 2024", 2024-03-01 to 2024-03-31\. New games dated in it are added to it automatically/);
  await apply(owner, create.changeId);
  const cup2026 = await db.competition_periods.findFirst({ where: { name: 'Cup 2024' } });
  assert.deepEqual([cup2026.league_id, cup2026.period_type, cup2026.is_active], [1, 'cup', true]);
  const [row] = await logRows({ change_id: create.changeId });
  assert.deepEqual([row.source, row.kind, json(row.after_value)], [
    'assistant',
    'season',
    { name: 'Cup 2024', type: 'cup', startDate: '2024-03-01', endDate: '2024-03-31', active: true },
  ]);

  const refused = [
    [{ action: 'create', name: 'Cup 2024', type: 'cup', startDate: '2023-03-01', endDate: '2023-03-31' }, /already a cup season named "Cup 2024"/],
    [{ action: 'create', name: 'Cup B', type: 'cup', startDate: '2024-03-15', endDate: '2024-04-15' }, /overlap the active cup season "Cup 2024"/],
    [{ action: 'create', name: 'Cup C', type: 'cup', startDate: '2026-05-01', endDate: '2026-04-01' }, /ends before it starts/],
    [{ action: 'create', name: 'Cup D', type: 'cup', startDate: '2026-02-30', endDate: '2026-03-01' }, /./],
    [{ action: 'edit', seasonId: ids.kingsSeason, name: 'Mine' }, /no season with that id/],
    [{ action: 'edit', seasonId: cup2026.id, endDate: '2024-03-31' }, /Nothing would change/],
    [{ action: 'edit', seasonId: cup2026.id, type: 'monthly' }, /type is changed on the Seasons page/],
  ];
  for (const [args, message] of refused) {
    assert.match(await toolError(owner, 'propose_season_change', args), message, JSON.stringify(args));
  }
  // Overlaps with another type are fine
  const other = await tool(owner, 'propose_season_change', {
    action: 'create', name: 'Spring Cup', type: 'special', startDate: '2024-03-15', endDate: '2024-04-15',
  });
  assert.match(other.summary, /There is no special season yet/);

  // Moving dates of Cup 2025 so its games stay inside: medium, and says the untagged game stays out
  const edit = await tool(owner, 'propose_season_change', { action: 'edit', seasonId: ids.cup, name: 'Cup 25', startDate: '2025-03-05' });
  assert.match(edit.summary, /Name from "Cup 2025" to "Cup 25"; Dates from 2025-03-01 to 2025-03-31 to 2025-03-05 to 2025-03-31/);
  assert.match(edit.summary, /moves no game in or out of the season: the 2 games in it stay/);
  assert.match(edit.summary, /1 game played in its dates is not in it/);
  await apply(owner, edit.changeId);
  const cup = await db.competition_periods.findUnique({ where: { id: ids.cup } });
  assert.deepEqual([cup.name, cup.start_date.toISOString().slice(0, 10)], ['Cup 25', '2025-03-05']);
});

test('seasons: inactive, deleted, and dates that would strand games stay on the admin page', async () => {
  await assertAdminSteps(owner, 'propose_season_change', { action: 'edit', seasonId: ids.month, active: false }, 'seasons', /switch its toggle off/);
  await assertAdminSteps(owner, 'propose_season_change', { action: 'delete', seasonId: ids.month }, 'seasons', /switch its toggle off/);
  const strand = await assertAdminSteps(
    owner,
    'propose_season_change',
    { action: 'edit', seasonId: ids.cup, endDate: '2025-03-15' },
    'seasons',
    /Tournaments page/
  );
  assert.match(strand.why, /2 games are in .* played from 2025-03-10 to 2025-03-20/);
  assert.equal((await db.competition_periods.findUnique({ where: { id: ids.cup } })).end_date.toISOString().slice(0, 10), '2025-03-31');
});

test('seasons: the admin pages save as before and are logged', async () => {
  const created = await admin('POST', '/api/competition-periods/?league=aces', {
    name: 'Admin Cup',
    period_type: 'admincup',
    start_date: '2024-01-01',
    end_date: '2024-01-31',
  });
  assert.equal(created.status, 201);
  assert.deepEqual(Object.keys(created.body).sort(), ['display_order', 'end_date', 'id', 'is_active', 'name', 'period_type', 'start_date']);
  const id = created.body.id;
  assert.equal((await admin('POST', '/api/competition-periods/?league=aces', { name: 'x' })).status, 400);

  const patched = await admin('PATCH', `/api/competition-periods/${id}/`, { is_active: false });
  assert.equal(patched.status, 200);
  assert.equal(patched.body.is_active, false);
  assert.equal((await admin('PATCH', `/api/competition-periods/${ids.kingsSeason}/`, { name: 'x' })).status, 403);

  const reorder = await admin('POST', '/api/competition-periods/reorder/', {
    updates: [{ id: ids.month, display_order: 1 }, { id: ids.quarter, display_order: 2 }],
  });
  assert.deepEqual(reorder, { status: 200, body: { success: true, updated: 2 } });
  assert.deepEqual(await admin('DELETE', `/api/competition-periods/${id}/`), { status: 200, body: { success: true } });

  const rows = await logRows({ OR: [{ kind: 'season', target: String(id) }, { kind: 'season_order' }] });
  assert.deepEqual(
    rows.map((r) => [r.kind, r.source, json(r.before_value)?.active ?? null, json(r.after_value)?.active ?? null]),
    [
      ['season', 'admin', null, true],
      ['season', 'admin', true, false],
      ['season_order', 'admin', null, null],
      ['season', 'admin', false, null],
    ]
  );
  assert.deepEqual(json(rows[2].after_value), [SEASONS.quarter.name, SEASONS.month.name]);
});

test('seasons: a change on the admin page in between makes the proposal stale', async () => {
  const stale = await tool(owner, 'propose_season_change', { action: 'edit', seasonId: ids.quarter, name: 'This Quarter' });
  assert.equal((await admin('PATCH', `/api/competition-periods/${ids.quarter}/`, { name: 'Admin Name' })).status, 200);
  const result = await apply(owner, stale.changeId);
  assert.deepEqual([result.applied, result.reason], [false, 'changed_meanwhile']);
  assert.equal((await db.competition_periods.findUnique({ where: { id: ids.quarter } })).name, 'Admin Name');
  await admin('PATCH', `/api/competition-periods/${ids.quarter}/`, { name: SEASONS.quarter.name });
});

// ---------------------------------------------------------------- next seasons

test('next seasons: the next month and quarter, one change, refused once they exist', async () => {
  const proposal = await tool(owner, 'propose_next_seasons');
  const expected = [
    {
      name: `${MONTHS[nextMonth.m - 1]} ${nextMonth.y}`,
      type: 'monthly',
      startDate: `${nextMonth.y}-${pad(nextMonth.m)}-01`,
      endDate: `${nextMonth.y}-${pad(nextMonth.m)}-${lastDay(nextMonth.y, nextMonth.m)}`,
      followsOn: SEASONS.month.name,
    },
    {
      name: `Q${(Q % 4) + 1} ${nextQuarterStart.y}`,
      type: 'quarterly',
      startDate: `${nextQuarterStart.y}-${pad(nextQuarterStart.m)}-01`,
      endDate: `${nextQuarterEnd.y}-${pad(nextQuarterEnd.m)}-${lastDay(nextQuarterEnd.y, nextQuarterEnd.m)}`,
      followsOn: SEASONS.quarter.name,
    },
  ];
  assert.deepEqual(proposal.seasons, expected);
  assert.match(proposal.summary, new RegExp(`^Create 2 seasons for Aces League: "${expected[0].name}" \\(monthly, ${expected[0].startDate} to ${expected[0].endDate}\\); "${expected[1].name}"`));
  assert.equal(proposal.risk, 'medium');
  // Types not in use (annual: inactive; cup: ended long ago) are left out without a word
  assert.equal(proposal.notProposed, undefined);

  const applied = await apply(owner, proposal.changeId);
  assert.deepEqual(applied.result.created.map((s) => s.name), expected.map((s) => s.name));
  const rows = await logRows({ change_id: proposal.changeId });
  assert.deepEqual(rows.map((r) => [r.kind, r.source, json(r.after_value).name]), expected.map((s) => ['season', 'assistant', s.name]));
  for (const s of expected) {
    const row = await db.competition_periods.findFirst({ where: { league_id: 1, name: s.name } });
    assert.deepEqual([row.period_type, row.start_date.toISOString().slice(0, 10), row.is_active], [s.type, s.startDate, true]);
  }

  const again = await toolError(owner, 'propose_next_seasons');
  assert.match(again, /Nothing to propose\. monthly: The next monthly season already exists: "[^"]+".*quarterly: The next quarterly season already exists/);
  assert.match(await toolError(owner, 'propose_next_seasons', { type: 'monthly' }), /already exists/);
  assert.match(await toolError(owner, 'propose_next_seasons', { type: 'weekly' }), /no weekly seasons.*annual, cup, monthly, quarterly/);
});

test('next seasons: a type named on purpose is continued up to this year, across the year boundary', async () => {
  const proposal = await tool(owner, 'propose_next_seasons', { type: 'annual' });
  assert.deepEqual(proposal.seasons, [
    { name: `Season ${Y}`, type: 'annual', startDate: `${Y}-01-01`, endDate: `${Y}-12-31`, followsOn: `Season ${Y - 2}` },
  ]);
  assert.match(proposal.summary, new RegExp(`"Season ${Y}" started before today: games already played are not added`));
  // A name that can't be continued says why
  await db.competition_periods.create({
    data: { league_id: 1, name: 'Summer League', period_type: 'summer', start_date: new Date('2024-06-01'), end_date: new Date('2024-08-31'), is_active: false },
  });
  assert.match(await toolError(owner, 'propose_next_seasons', { type: 'summer' }), /no month, quarter or year/);
  // Someone creates it on the admin page before the owner says yes
  await admin('POST', '/api/competition-periods/?league=aces', {
    name: `Annual ${Y}`, period_type: 'annual', start_date: `${Y}-01-01`, end_date: `${Y}-12-31`,
  });
  const result = await apply(owner, proposal.changeId);
  assert.deepEqual([result.applied, result.reason], [false, 'changed_meanwhile']);
  assert.equal(await db.competition_periods.count({ where: { name: `Season ${Y}` } }), 0);
});

// ---------------------------------------------------------------- blind schedules

const PLAY = [{ minutes: 15, smallBlind: 50, bigBlind: 100 }, { break: true, minutes: 5 }, { minutes: 15, smallBlind: 100, bigBlind: 200, ante: 25 }];

test('blind schedules: create and edit through the assistant; system schedules and bad levels are refused', async () => {
  const create = await tool(owner, 'propose_blind_schedule_change', {
    action: 'create', name: 'Quick Night', levels: PLAY, selfCheckInClosesAfterLevel: 3,
  });
  assert.match(create.summary, /Create the blind schedule "Quick Night" for Aces League: 2 playing levels, 1 break\. Levels: 1: 50\/100 \(15 min\), break \(5 min\), 3: 100\/200 ante 25 \(15 min\)\. Self check-in closes after level 3\./);
  await apply(owner, create.changeId);
  const quick = await db.blindSchedule.findFirst({ where: { name: 'Quick Night' } });
  assert.deepEqual([quick.league_id, quick.created_by, quick.self_checkin_cutoff_level], [1, 'u-owner', 3]);
  assert.deepEqual(JSON.parse(quick.levels), [
    { level: 1, duration: 15, smallBlind: 50, bigBlind: 100, ante: 0, isbreak: false },
    { level: 2, duration: 5, smallBlind: 0, bigBlind: 0, isbreak: true },
    { level: 3, duration: 15, smallBlind: 100, bigBlind: 200, ante: 25, isbreak: false },
  ]);

  const edit = await tool(owner, 'propose_blind_schedule_change', { action: 'edit', scheduleId: 2, description: 'Fast', selfCheckInClosesAfterLevel: null });
  assert.match(edit.summary, /Description from \(none\) to "Fast"; Self check-in closes from after level 1 to no limit/);
  assert.match(edit.summary, /1 tournament not yet finalized uses this schedule/);
  assert.match(edit.summary, /It is the schedule new games start with/);
  await apply(owner, edit.changeId);
  const turbo = await db.blindSchedule.findUnique({ where: { id: 2 } });
  assert.deepEqual([turbo.description, turbo.self_checkin_cutoff_level], ['Fast', null]);
  const [row] = await logRows({ change_id: edit.changeId });
  assert.deepEqual([row.kind, row.target, row.source], ['blind_schedule', '2', 'assistant']);

  const refused = [
    [{ action: 'edit', scheduleId: 1, name: 'Mine' }, /provided by Open Bar League and cannot be changed/],
    [{ action: 'edit', scheduleId: 3, name: 'Mine' }, /no blind schedule with that id/],
    [{ action: 'edit', scheduleId: 2, selfCheckInClosesAfterLevel: 2 }, /level 2 is not one/],
    [{ action: 'create', name: 'Bad', levels: [{ minutes: 10, smallBlind: 200, bigBlind: 100 }] }, /big blind is smaller/],
    [{ action: 'create', name: 'Breaks', levels: [{ break: true, minutes: 10 }] }, /at least one playing level/],
    [{ action: 'create', name: 'standard', levels: PLAY }, /already use a schedule named "standard"/],
  ];
  for (const [args, message] of refused) {
    assert.match(await toolError(owner, 'propose_blind_schedule_change', args), message, JSON.stringify(args));
  }
  const steps = await assertAdminSteps(owner, 'propose_blind_schedule_change', { action: 'delete', scheduleId: 2 }, 'blind-schedules', /"Delete"/);
  assert.match(steps.expectedEffect, /new games start with/);
});

test('blind schedules: the admin page saves as before and is logged', async () => {
  const created = await admin('POST', '/api/aces/blind-schedules/', { name: ' Admin Deep ', levels: LEVELS });
  assert.equal(created.status, 201);
  assert.deepEqual(Object.keys(created.body), ['id']);
  const id = created.body.id;
  assert.deepEqual(await admin('POST', '/api/aces/blind-schedules/', { name: 'x', levels: [] }), {
    status: 400,
    body: { error: 'Levels array is required' },
  });
  assert.deepEqual(await admin('PATCH', `/api/aces/blind-schedules/${id}/`, { name: 'Admin Deeper', self_checkin_cutoff_level: 3 }), {
    status: 200,
    body: { success: true },
  });
  assert.deepEqual(await admin('PATCH', '/api/aces/blind-schedules/1/', { name: 'x' }), {
    status: 403,
    body: { error: 'System schedules cannot be edited' },
  });
  assert.deepEqual(await admin('PATCH', `/api/aces/blind-schedules/${id}/`, { name: ' ' }), { status: 400, body: { error: 'Name cannot be empty' } });
  assert.deepEqual(await admin('DELETE', '/api/aces/blind-schedules/3/'), { status: 403, body: { error: 'Forbidden' } });
  assert.deepEqual(await admin('DELETE', `/api/aces/blind-schedules/${id}/`), { status: 200, body: { success: true } });
  assert.equal((await db.blindSchedule.findUnique({ where: { id } })).is_active, false);

  const rows = await logRows({ kind: 'blind_schedule', target: String(id) });
  assert.deepEqual(
    rows.map((r) => [r.source, r.player_uid, json(r.before_value)?.name ?? null, json(r.after_value).name, json(r.after_value).active]),
    [
      ['admin', 'u-admin', null, 'Admin Deep', true],
      ['admin', 'u-admin', 'Admin Deep', 'Admin Deeper', true],
      ['admin', 'u-admin', 'Admin Deeper', 'Admin Deeper', false],
    ]
  );
});

// ---------------------------------------------------------------- bonus triggers

test('bonus triggers: create, edit, switch off, and the built-in one gets a league copy', async () => {
  const create = await tool(owner, 'propose_bonus_trigger_change', { action: 'create', name: 'Straight Flush', points: 100, description: 'Show it' });
  assert.match(create.summary, /Create the bonus trigger "Straight Flush" worth 100 points\. Description: Show it\./);
  await apply(owner, create.changeId);
  assert.equal((await db.bonus_trigger_types.findFirst({ where: { name: 'Straight Flush' } })).league_id, 1);

  const off = await tool(owner, 'propose_bonus_trigger_change', { action: 'edit', triggerId: ids.royal, points: 250, active: false });
  assert.match(off.summary, /Points from 200 to 250; On from On to Off\. Points are added when a game is finalized/);
  await apply(owner, off.changeId);
  const royal = await db.bonus_trigger_types.findUnique({ where: { id: ids.royal } });
  assert.deepEqual([royal.points, royal.is_active], [250, false]);

  // The built-in trigger: the league gets its own copy, the built-in one is untouched
  const copy = await tool(owner, 'propose_bonus_trigger_change', { action: 'edit', triggerId: ids.bounty, points: 300 });
  assert.match(copy.summary, /built into Open Bar League, so this gives Aces League its own copy/);
  await apply(owner, copy.changeId);
  const leagueCopy = await db.bonus_trigger_types.findFirst({ where: { league_id: 1, name: 'Bounty Chip' } });
  assert.equal(leagueCopy.points, 300);
  assert.equal((await db.bonus_trigger_types.findUnique({ where: { id: ids.bounty } })).points, 500);
  const [row] = await logRows({ change_id: copy.changeId });
  assert.deepEqual([row.target, json(row.before_value).builtIn, json(row.before_value).points, json(row.after_value).points], [
    String(leagueCopy.id),
    true,
    500,
    300,
  ]);
  ids.bountyCopy = leagueCopy.id;

  const refused = [
    [{ action: 'create', name: 'bounty chip', points: 5 }, /already has a trigger named "Bounty Chip"/],
    [{ action: 'edit', triggerId: ids.bounty, points: 1 }, /own copy of "Bounty Chip": use triggerId/],
    [{ action: 'edit', triggerId: leagueCopy.id, name: 'Bounty' }, /can't be renamed/],
    [{ action: 'edit', triggerId: leagueCopy.id, points: 300 }, /Nothing would change/],
    [{ action: 'delete', triggerId: ids.royal }, /switched off, not deleted/],
    [{ action: 'create', name: 'Free', points: -1 }, /./],
  ];
  for (const [args, message] of refused) {
    assert.match(await toolError(owner, 'propose_bonus_trigger_change', args), message, JSON.stringify(args));
  }
  await assertAdminSteps(owner, 'propose_bonus_trigger_change', { action: 'delete', triggerId: leagueCopy.id }, 'bonus-triggers', /"Reset to default"/);
});

test('bonus triggers: the admin page saves as before and is logged', async () => {
  const created = await admin('POST', '/api/aces/admin/bonus-triggers/', { name: 'Admin Bonus', points: 10 });
  assert.equal(created.status, 201);
  assert.deepEqual(Object.keys(created.body.trigger), ['id', 'name', 'points', 'description', 'icon', 'isActive', 'createdAt', 'updatedAt']);
  const id = created.body.trigger.id;
  assert.deepEqual(await admin('POST', '/api/aces/admin/bonus-triggers/', { name: 'Admin Bonus', points: 1 }), {
    status: 409,
    body: { error: 'A trigger with this name already exists' },
  });
  assert.deepEqual(await admin('POST', '/api/aces/admin/bonus-triggers/', { name: 'Neg', points: -1 }), {
    status: 400,
    body: { error: 'Points must be a non-negative number' },
  });
  const put = await admin('PUT', `/api/aces/admin/bonus-triggers/${id}/`, { points: 20 });
  assert.deepEqual([put.status, put.body.trigger.points, put.body.trigger.isSystemDefault], [200, 20, false]);
  assert.deepEqual(await admin('DELETE', `/api/aces/admin/bonus-triggers/${ids.bounty}/`), {
    status: 403,
    body: { error: 'System default triggers cannot be deleted' },
  });
  assert.deepEqual(await admin('DELETE', `/api/aces/admin/bonus-triggers/${id}/`), {
    status: 200,
    body: { success: true, revertedToDefault: false },
  });
  // Reset the league copy made by the assistant: the built-in one is back
  assert.deepEqual(await admin('DELETE', `/api/aces/admin/bonus-triggers/${ids.bountyCopy}/`), {
    status: 200,
    body: { success: true, revertedToDefault: true, message: 'Override removed. Trigger reverted to system default.' },
  });
  const list = await admin('GET', '/api/aces/admin/bonus-triggers/?includeInactive=true');
  assert.equal(list.body.triggers.find((t) => t.name === 'Bounty Chip').points, 500);

  const rows = await logRows({ kind: 'bonus_trigger', source: 'admin' });
  assert.deepEqual(
    rows.map((r) => [json(r.before_value)?.points ?? null, json(r.after_value).points, json(r.after_value).active, json(r.after_value).builtIn]),
    [
      [null, 10, true, false],
      [10, 20, true, false],
      [20, 20, false, false],
      [300, 500, true, true],
    ]
  );
});

// ---------------------------------------------------------------- badges

const award = (who, player_uid, badge, more) => tool(who, 'propose_badge_award', { player_uid, badge, reason: 'Spring note', ...more });
const awardsOf = (player_uid, badge_id) => db.playerBadge.findMany({ where: { player_uid, badge_id }, orderBy: { id: 'asc' } });
const assign = (body) => admin('POST', '/api/aces/badges/assign/', body);

test('badges: propose, then award, logged without the note', async () => {
  const proposal = await award(owner, 'u-p1', 'charity champ', { reason: 'Won the spring charity game', earned_on: '2026-03-07' });
  assert.deepEqual([proposal.status, proposal.risk, proposal.earnedOn], ['waiting_for_owner', 'medium', '2026-03-07']);
  assert.match(proposal.summary, /^Award the badge "Charity Champ" to Dana Deuce \("Ducks"\) in Aces League\. It is recorded as earned on March 7, 2026\./);
  assert.match(proposal.summary, /Note that players can read: "Won the spring charity game"/);
  assert.match(proposal.summary, /player's profile and in the season rankings/);
  assert.match(proposal.summary, /can be removed here in the chat.*admin pages have no button/);
  assert.ok(!/@/.test(JSON.stringify(proposal)), 'no contact details');
  assert.equal((await awardsOf('u-p1', 'b-charity')).length, 0, 'nothing yet');

  const applied = await apply(owner, proposal.changeId);
  assert.equal(applied.applied, true);
  const [row] = await awardsOf('u-p1', 'b-charity');
  assert.deepEqual(
    [row.earned_at.toISOString(), row.description, row.quarter, row.year, row.expiration],
    ['2026-03-07T00:00:00.000Z', 'Won the spring charity game', null, null, null]
  );
  const [log] = await logRows({ change_id: proposal.changeId });
  assert.deepEqual(
    [log.league_id, log.player_uid, log.source, log.client_name, log.kind, log.target, log.before_value],
    [1, 'u-owner', 'assistant', 'Claude', 'badge_award', String(row.id), null]
  );
  assert.deepEqual(json(log.after_value), { playerUid: 'u-p1', badgeId: 'b-charity', badge: 'Charity Champ', earnedOn: '2026-03-07' });

  const { changes } = await tool(owner, 'list_recent_changes');
  const shown = changes.find((c) => c.changeId === proposal.changeId);
  assert.deepEqual(
    [shown.what, shown.who, shown.where, shown.label, shown.before, shown.after],
    ['badge_award', 'Olive Owner', 'through Claude', 'Badge "Charity Champ" awarded to Dana Deuce', '(not awarded)', 'Earned on 2026-03-07']
  );
});

test('badges: several awards in one chat all apply', async () => {
  const proposals = [
    await award(owner, 'u-p2', 'Charity Champ'),
    await award(owner, 'u-p3', 'Charity Champ'),
    await award(owner, 'u-p1', 'b-aces'), // by id
    await award(owner, 'u-p2', 'Aces Hero'),
    // Can be earned again: two days for one player
    await award(owner, 'u-p1', 'Quarterly Champ', { earned_on: '2026-03-31' }),
    await award(owner, 'u-p1', 'Quarterly Champ', { earned_on: '2026-06-30' }),
  ];
  for (const { changeId } of proposals) assert.equal((await apply(owner, changeId)).applied, true);
  assert.equal((await awardsOf('u-p1', QUARTERLY)).length, 2);
  const [today] = await awardsOf('u-p2', 'b-charity');
  assert.equal(today.earned_at.toISOString(), `${proposals[0].earnedOn}T00:00:00.000Z`);
  assert.equal(today.description, 'Spring note');

  // The same award proposed twice is given once
  const twice = [
    await award(owner2, 'u-p2', 'Quarterly Champ', { earned_on: '2026-03-31' }),
    await award(owner2, 'u-p2', 'Quarterly Champ', { earned_on: '2026-03-31' }),
  ];
  assert.equal((await apply(owner2, twice[0].changeId)).applied, true);
  assert.equal((await apply(owner2, twice[1].changeId)).reason, 'changed_meanwhile');
  assert.equal((await awardsOf('u-p2', QUARTERLY)).length, 1);
});

test('badges: refusals say why and store nothing', async () => {
  const count = await pendingCount();
  const refused = (player_uid, badge, pattern, more) =>
    toolError(owner, 'propose_badge_award', { player_uid, badge, reason: 'Spring note', ...more }).then((text) => {
      assert.match(text, pattern);
      return text;
    });
  const other = await refused('u-kings', 'Charity Champ', /no player with that uid/);
  assert.ok(!other.includes('Kenny') && !other.includes('Kings'));
  await refused('u-nobody', 'Charity Champ', /no player with that uid/);
  for (const badge of ['Kings Hero', 'b-kings', 'Retired Badge', 'b-off', 'Made Up']) await refused('u-p3', badge, /cannot award a badge/);
  await refused('u-p3', 'Twin', /2 badges called "Twin".*id/);
  await refused('u-p1', 'Charity Champ', /Dana Deuce \("Ducks"\) already has the badge "Charity Champ", earned on March 7, 2026/);
  await refused('u-p1', 'Quarterly Champ', /not twice for the same day/, { earned_on: '2026-03-31' });
  await refused('u-p3', 'Aces Hero', /cannot be in the future/, { earned_on: `${Y + 1}-12-31` });
  // A note is required, and the answer tells the assistant what to ask for
  for (const reason of [undefined, '', '   '])
    await refused('u-p3', 'Aces Hero', /needs a short note.*Ask the owner.*Winner of the March charity tournament/, { reason });
  assert.equal(await pendingCount(), count);

  // An expired award does not count
  await db.playerBadge.create({ data: { player_uid: 'u-p3', badge_id: 'b-aces', earned_at: new Date('2024-01-01'), expiration: new Date('2024-06-01') } });
  assert.equal((await award(owner, 'u-p3', 'Aces Hero')).status, 'waiting_for_owner');
});

test('badges: switched off, before proposing or before applying', async () => {
  const pending = await award(owner, 'u-p3', 'b-twin1');
  const { league_settings } = await db.leagues.findUnique({ where: { id: 1 } });
  const off = JSON.stringify({ ...JSON.parse(league_settings), badgesEnabled: false });
  await db.leagues.update({ where: { id: 1 }, data: { league_settings: off } });
  try {
    assert.match(await toolError(owner, 'propose_badge_award', { player_uid: 'u-p3', badge: 'b-twin1', reason: 'Spring note' }), /switched off.*Display Badges/);
    assert.equal((await apply(owner, pending.changeId)).reason, 'changed_meanwhile');
  } finally {
    await db.leagues.update({ where: { id: 1 }, data: { league_settings } });
  }
  // The badge itself retired meanwhile
  const retired = await award(owner, 'u-p3', 'b-twin1');
  await db.badge.update({ where: { badge_id: 'b-twin1' }, data: { enabled: false } });
  assert.equal((await apply(owner, retired.changeId)).reason, 'changed_meanwhile');
  assert.equal((await awardsOf('u-p3', 'b-twin1')).length, 0);
});

test('badges: the admin page answers as before and writes the log', async () => {
  const pending = await award(owner, 'u-p1', 'Rule Keeper');
  const ok = await assign({ badgeId: 'b-rules', playerUid: 'u-p1', description: 'By hand', earnedAt: '2026-05-01' });
  const [row] = await awardsOf('u-p1', 'b-rules');
  assert.deepEqual(ok, { status: 201, body: { success: true, playerBadge: JSON.parse(JSON.stringify(row)) } });
  assert.deepEqual([row.earned_at.toISOString(), row.description], ['2026-05-01T00:00:00.000Z', 'By hand']);

  // The assistant's award of the same badge, proposed before, is refused
  const late = await apply(owner, pending.changeId);
  assert.deepEqual([late.applied, late.reason], [false, 'changed_meanwhile']);
  assert.equal((await awardsOf('u-p1', 'b-rules')).length, 1);

  const logged = await logRows({ kind: 'badge_award', source: 'admin' });
  assert.deepEqual(
    logged.map((r) => [r.player_uid, r.client_name, r.target, r.before_value, json(r.after_value)]),
    [['u-admin', null, String(row.id), null, { playerUid: 'u-p1', badgeId: 'b-rules', badge: 'Rule Keeper', earnedOn: '2026-05-01' }]]
  );

  for (const [body, status, error] of [
    [{ badgeId: 'b-rules' }, 400, 'badgeId and playerUid are required'],
    [{ badgeId: 'nope', playerUid: 'u-p1' }, 404, 'Badge not found'],
    [{ badgeId: 'b-kings', playerUid: 'u-p1' }, 403, 'Badge not available for this league'],
    [{ badgeId: 'b-rules', playerUid: 'nope' }, 404, 'Player not found'],
    [{ badgeId: 'b-rules', playerUid: 'u-kings' }, 403, 'Player does not belong to this league'],
    [{ badgeId: 'b-rules', playerUid: 'u-p1' }, 409, 'Player already has this badge'],
    [{ badgeId: 'b-aces', playerUid: 'u-admin', earnedAt: 'not a date' }, 500, 'Failed to assign badge'],
  ]) {
    assert.deepEqual(await assign(body), { status, body: { error } });
  }
  assert.equal((await logRows({ kind: 'badge_award', source: 'admin' })).length, 1, 'refusals are not logged');

  // As before: a switched-off badge, and one that can be earned again twice on a day, without a date
  for (const badgeId of ['b-off', QUARTERLY, QUARTERLY]) assert.equal((await assign({ badgeId, playerUid: 'u-admin' })).status, 201);
});

const remove = (who, player_uid, award_id) => tool(who, 'propose_badge_removal', { player_uid, award_id });
const giveRow = (player_uid, badge_id, day, more) =>
  db.playerBadge.create({ data: { player_uid, badge_id, earned_at: new Date(`${day}T00:00:00Z`), ...more } });

test('badge removal: only the chosen award goes, and the log can give it back', async () => {
  await db.players_v2.create({
    data: { uid: 'u-p4', league_id: 1, email: 'p4@example.test', first_name: 'Rita', last_name: 'River', nickname: 'Riv' },
  });
  await giveRow('u-p4', 'b-charity', '2026-02-01');
  const march = await giveRow('u-p4', QUARTERLY, '2026-03-31', {
    description: 'Secret spring note',
    quarter: 'Q1',
    year: 2026,
    game_id: 'g-9',
    expiration: new Date('2090-01-01T00:00:00Z'),
  });
  const june = await giveRow('u-p4', QUARTERLY, '2026-06-30');
  const total = await db.playerBadge.count();

  // find_players tells the two apart by date
  const [found] = (await tool(owner, 'find_players', { name: 'Rita' })).items;
  assert.deepEqual(found.badges.filter((b) => b.name === 'Quarterly Champ'), [
    { awardId: march.id, name: 'Quarterly Champ', earnedOn: '2026-03-31' },
    { awardId: june.id, name: 'Quarterly Champ', earnedOn: '2026-06-30' },
  ]);

  const proposal = await remove(owner, 'u-p4', march.id);
  assert.deepEqual([proposal.status, proposal.risk], ['waiting_for_owner', 'medium']);
  assert.match(proposal.summary, /^Remove the badge "Quarterly Champ", earned on March 31, 2026, from Rita River \("Riv"\) in Aces League\. Its note: "Secret spring note"\./);
  assert.match(proposal.summary, /disappears from the player's profile and the season rankings.*points don't change/);
  assert.match(proposal.summary, /keeps the other award of this badge, earned on June 30, 2026/);
  assert.ok(!proposal.summary.includes('@'));
  assert.equal(await db.playerBadge.count(), total, 'nothing yet');

  assert.equal((await apply(owner, proposal.changeId)).applied, true);
  assert.equal(await db.playerBadge.count(), total - 1);
  assert.deepEqual((await awardsOf('u-p4', QUARTERLY)).map((r) => r.id), [june.id]);
  assert.equal((await awardsOf('u-p4', 'b-charity')).length, 1);

  const [log] = await logRows({ change_id: proposal.changeId });
  assert.deepEqual(
    [log.league_id, log.player_uid, log.source, log.client_name, log.kind, log.target, log.after_value],
    [1, 'u-owner', 'assistant', 'Claude', 'badge_award', String(march.id), null]
  );
  assert.deepEqual(json(log.before_value), {
    playerUid: 'u-p4',
    badgeId: QUARTERLY,
    badge: 'Quarterly Champ',
    earnedOn: '2026-03-31',
    earnedAt: '2026-03-31T00:00:00.000Z',
    note: 'Secret spring note',
    expiresAt: '2090-01-01T00:00:00.000Z',
    quarter: 'Q1',
    year: 2026,
    gameId: 'g-9',
    createdAt: march.CreatedAt.toISOString(),
  });
  const recent = await tool(owner, 'list_recent_changes');
  const shown = recent.changes.find((c) => c.changeId === proposal.changeId);
  assert.deepEqual(
    [shown.label, shown.before, shown.after, shown.where],
    ['Badge "Quarterly Champ" removed from Rita River', 'Earned on 2026-03-31', '(removed)', 'through Claude']
  );
  assert.ok(!JSON.stringify(recent).includes('Secret spring note'));
});

test('badge removal: refusals change nothing', async () => {
  const [mine] = await awardsOf('u-p4', 'b-charity');
  const theirs = await giveRow('u-kings', 'b-charity', '2026-01-01');
  const pendingBefore = await pendingCount();
  const refused = async (player_uid, award_id, pattern) => {
    const text = await toolError(owner, 'propose_badge_removal', { player_uid, award_id });
    assert.match(text, pattern);
    assert.ok(!/Kenny|Crown|Kings/.test(text));
  };
  await refused('u-kings', theirs.id, /no player with that uid/);
  await refused('u-p4', theirs.id, /has no badge award with that id/);
  await refused('u-p1', mine.id, /has no badge award with that id/); // another player's
  await refused('u-p4', 999_999, /has no badge award with that id/);
  assert.equal(await pendingCount(), pendingBefore);

  // A connection of its own, so the limit on writes doesn't bite
  const me = await connect('u-owner', 1);
  const late = await remove(me, 'u-p4', mine.id);
  assert.equal((await apply(owner2, late.changeId)).reason, 'not_found');
  await db.mcpPendingChange.update({ where: { id: late.changeId }, data: { expires_at: new Date(Date.now() - 1000) } });
  assert.equal((await apply(me, late.changeId)).reason, 'expired');
  assert.equal((await awardsOf('u-p4', 'b-charity')).length, 1);

  const edited = await remove(me, 'u-p4', mine.id);
  await db.playerBadge.update({ where: { id: mine.id }, data: { description: 'New note' } });
  assert.equal((await apply(me, edited.changeId)).reason, 'changed_meanwhile');

  const first = await remove(me, 'u-p4', mine.id);
  const second = await remove(me, 'u-p4', mine.id);
  assert.equal((await apply(me, first.changeId)).applied, true);
  assert.equal((await apply(me, first.changeId)).reason, 'already_applied');
  assert.equal((await apply(me, second.changeId)).reason, 'changed_meanwhile'); // removed meanwhile
  assert.equal(await db.mcpChangeLog.count({ where: { target: String(mine.id), after_value: null } }), 1);
  assert.equal(await db.playerBadge.count({ where: { id: theirs.id } }), 1);
});

test('badge removal: award, remove and award again in one chat', async () => {
  const give = async () => {
    const { changeId } = await award(owner, 'u-p4', 'Aces Hero', { earned_on: '2026-04-04', reason: 'Again' });
    assert.equal((await apply(owner, changeId)).applied, true);
    const rows = await awardsOf('u-p4', 'b-aces');
    assert.equal(rows.length, 1);
    return rows[0];
  };
  const first = await give();
  assert.equal((await apply(owner, (await remove(owner, 'u-p4', first.id)).changeId)).applied, true);
  assert.equal((await awardsOf('u-p4', 'b-aces')).length, 0);
  const again = await give();
  assert.deepEqual([again.earned_at, again.description], [first.earned_at, 'Again']);
});

test('badge removal: works for a retired badge and while badges are switched off', async () => {
  const retired = await giveRow('u-p4', 'b-off', '2025-05-05');
  const { league_settings } = await db.leagues.findUnique({ where: { id: 1 } });
  const off = JSON.stringify({ ...JSON.parse(league_settings), badgesEnabled: false });
  await db.leagues.update({ where: { id: 1 }, data: { league_settings: off } });
  try {
    const proposal = await remove(owner, 'u-p4', retired.id);
    assert.match(proposal.summary, /It has no note\. Badges are switched off.*can no longer be awarded/);
    assert.equal((await apply(owner, proposal.changeId)).applied, true);
  } finally {
    await db.leagues.update({ where: { id: 1 }, data: { league_settings } });
  }
  assert.equal((await awardsOf('u-p4', 'b-off')).length, 0);
});

// ---------------------------------------------------------------- the same refusals for every kind

const KINDS = [
  ['propose_venue_change', { action: 'edit', venueId: 3, name: 'Quiet Room' }],
  ['propose_season_change', { action: 'edit', seasonId: ids.cup, name: 'Cup Renamed' }],
  ['propose_blind_schedule_change', { action: 'edit', scheduleId: 2, description: 'Changed again' }],
  ['propose_bonus_trigger_change', { action: 'create', name: 'Lucky Seven', points: 7 }],
  ['propose_badge_award', { player_uid: 'u-p3', badge: 'Rule Keeper', reason: 'Spring note' }],
];

test('every kind: another chat, another league, expiry and twice are refused', async () => {
  for (const [name, args] of KINDS) {
    const input = name === 'propose_season_change' ? { ...args, seasonId: ids.cup } : args;
    const refused = async (who, changeId, reason, slug) => {
      const result = await apply(who, changeId, slug);
      assert.deepEqual([result.applied, result.reason], [false, reason], `${name}: ${result.message}`);
    };
    // A connection of its own for each kind, so the limit on writes doesn't bite
    const me = await connect('u-owner', 1);
    const mine = await tool(me, name, input);
    await refused(owner2, mine.changeId, 'not_found');
    const kings = await connect('u-kings', 2);
    await refused(kings, mine.changeId, 'not_found', 'kings');
    await db.mcpPendingChange.update({ where: { id: mine.changeId }, data: { expires_at: new Date(Date.now() - 1000) } });
    await refused(me, mine.changeId, 'expired');
    assert.equal(await db.mcpChangeLog.count({ where: { change_id: mine.changeId } }), 0, name);

    const once = await tool(me, name, input);
    assert.equal((await apply(me, once.changeId)).applied, true, name);
    await refused(me, once.changeId, 'already_applied');
    await refused(me, randomUUID(), 'not_found');
  }
});

test('every kind: an admin who is not the owner cannot propose, and a lost role stops apply', async () => {
  const adminConnection = await connect('u-admin', 1);
  for (const [name, args] of [...KINDS, ['propose_badge_removal', { player_uid: 'u-p1', award_id: 1 }]]) {
    assert.equal((await callTool(adminConnection.token, name, args)).status, 401, name);
  }
  const ownerToo = await connect('u-owner', 1);
  const pending = await tool(ownerToo, 'propose_venue_change', { action: 'create', name: 'Never Built' });
  await db.league_roles.updateMany({ where: { player_uid: 'u-owner' }, data: { role: 'admin' } });
  try {
    assert.equal((await callTool(ownerToo.token, 'apply_change', { changeId: pending.changeId })).status, 401);
  } finally {
    await db.league_roles.updateMany({ where: { player_uid: 'u-owner' }, data: { role: 'owner' } });
  }
  assert.equal(await db.venues.count({ where: { name: 'Never Built' } }), 0);
  // Approvals given before these changes were possible must be given again
  for (const [scope, name, args] of [
    ['league:write/5', 'propose_next_seasons', {}],
    ['league:write/6', 'propose_badge_award', { player_uid: 'u-p1', badge: 'Charity Champ', reason: 'Spring note' }],
    ['league:write/6', 'get_league_config', {}],
  ]) {
    const old = await connect('u-owner', 1, scope);
    assert.equal((await callTool(old.token, name, args)).status, 401, `${scope} ${name}`);
  }
});

test('list_recent_changes names venues, seasons, schedules and triggers, never an address', async () => {
  const all = [];
  for (let offset = 0; offset !== undefined; ) {
    const page = await tool(owner, 'list_recent_changes', { offset });
    all.push(...page.changes);
    offset = page.nextOffset;
  }
  const kinds = new Set(all.map((c) => c.what));
  for (const kind of ['venue', 'season', 'season_order', 'blind_schedule', 'bonus_trigger']) assert.ok(kinds.has(kind), kind);

  const rename = all.find((c) => c.what === 'venue' && c.label === 'Venue "Aces Hall"');
  assert.deepEqual([rename.who, rename.where], ['Olive Owner', 'through Claude']);
  assert.equal(rename.before, 'Name: "Aces Hall"; Address: (set, not shown)');
  assert.equal(rename.after, 'Name: "Aces Hall East"; Address: changed (not shown)');
  const text = JSON.stringify(all);
  for (const secret of ['1 Private Lane', '2 New Road', '9 Dock Street', 'side door']) assert.ok(!text.includes(secret), secret);

  const next = all.find((c) => c.what === 'season' && c.before === '(did not exist)' && c.label.includes(`Q${(Q % 4) + 1}`));
  assert.match(next.after, /Type: "quarterly"; Start: "\d{4}-\d{2}-01"/);
  const copy = all.find((c) => c.what === 'bonus_trigger' && c.label.includes('own copy of the built-in one'));
  assert.deepEqual([copy.before, copy.after], ['Points: 500', 'Points: 300']);
  const reset = all.find((c) => c.what === 'bonus_trigger' && c.label.includes('back to the built-in one'));
  assert.deepEqual([reset.where, reset.before, reset.after], ['on the admin pages', 'Points: 300', 'Points: 500']);
});

// ---------------------------------------------------------------- several changes in one conversation

test('several seasons proposed one by one can all be applied, unless they would clash', async () => {
  // The owner's case: five months proposed separately, one yes for all of them
  const months = ['2023-01', '2023-02', '2023-03'].map((m, i) => ({
    action: 'create',
    name: `Side ${i + 1}`,
    type: 'side',
    startDate: `${m}-01`,
    endDate: `${m}-${['31', '28', '31'][i]}`,
  }));
  const proposals = [];
  for (const month of months) proposals.push(await tool(owner, 'propose_season_change', month));
  for (const p of proposals) assert.equal((await apply(owner, p.changeId)).applied, true);
  assert.equal(await db.competition_periods.count({ where: { period_type: 'side' } }), 3);

  // Two proposals that overlap each other: the second becomes stale once the first exists
  const a = await tool(owner, 'propose_season_change', { action: 'create', name: 'Side X', type: 'side', startDate: '2023-06-01', endDate: '2023-06-30' });
  const b = await tool(owner, 'propose_season_change', { action: 'create', name: 'Side Y', type: 'side', startDate: '2023-06-15', endDate: '2023-07-15' });
  assert.equal((await apply(owner, a.changeId)).applied, true);
  assert.deepEqual(
    [(await apply(owner, b.changeId)).reason, await db.competition_periods.count({ where: { name: 'Side Y' } })],
    ['changed_meanwhile', 0]
  );

  // An edit of one season isn't made stale by creating an unrelated one
  const side1 = await db.competition_periods.findFirst({ where: { name: 'Side 1' } });
  const rename = await tool(owner, 'propose_season_change', { action: 'edit', seasonId: side1.id, name: 'Side One' });
  const another = await tool(owner, 'propose_season_change', { action: 'create', name: 'Side 9', type: 'side', startDate: '2023-09-01', endDate: '2023-09-30' });
  assert.equal((await apply(owner, another.changeId)).applied, true);
  assert.equal((await apply(owner, rename.changeId)).applied, true);
});

test('several seasons at once: one change, one yes, checked against each other', async () => {
  const seasons = [
    { name: 'Batch Jan', type: 'batch', startDate: '2022-01-01', endDate: '2022-01-31' },
    { name: 'Batch Feb', type: 'batch', startDate: '2022-02-01', endDate: '2022-02-28' },
    { name: 'Batch Mar', type: 'batch', startDate: '2022-03-01', endDate: '2022-03-31', active: false },
  ];
  const proposal = await tool(owner, 'propose_season_change', { action: 'create', seasons });
  assert.match(proposal.summary, /^Create 3 seasons for Aces League, all at once with one yes: "Batch Jan" \(batch, 2022-01-01 to 2022-01-31\); "Batch Feb"/);
  assert.match(proposal.summary, /"Batch Mar" is inactive/);
  assert.equal(await db.competition_periods.count({ where: { period_type: 'batch' } }), 0);
  const result = await apply(owner, proposal.changeId);
  assert.deepEqual(result.result.created.map((s) => [s.name, s.active]), [['Batch Jan', true], ['Batch Feb', true], ['Batch Mar', false]]);
  const rows = await logRows({ change_id: proposal.changeId });
  assert.deepEqual(rows.map((r) => [r.source, json(r.after_value).name]), [['assistant', 'Batch Jan'], ['assistant', 'Batch Feb'], ['assistant', 'Batch Mar']]);

  const refused = [
    [{ action: 'create', seasons: [{ name: 'Batch Jan', type: 'batch', startDate: '2021-01-01', endDate: '2021-01-31' }] }, /already a batch season named "Batch Jan"/],
    [
      {
        action: 'create',
        seasons: [
          { name: 'Batch A', type: 'batch', startDate: '2021-05-01', endDate: '2021-05-31' },
          { name: 'Batch B', type: 'batch', startDate: '2021-05-20', endDate: '2021-06-20' },
        ],
      },
      /"Batch B" \(2021-05-20 to 2021-06-20\): It would overlap the active batch season "Batch A"/,
    ],
    [{ action: 'create', name: 'Mixed', seasons: [{ name: 'Batch Z', type: 'batch', startDate: '2021-08-01', endDate: '2021-08-31' }] }, /leave the single-season fields out/],
  ];
  for (const [args, message] of refused) {
    assert.match(await toolError(owner, 'propose_season_change', args), message, JSON.stringify(args));
  }
});

test('bonus triggers and blind schedules proposed side by side can both be applied', async () => {
  const t1 = await tool(owner, 'propose_bonus_trigger_change', { action: 'create', name: 'Side Bonus 1', points: 5 });
  const t2 = await tool(owner, 'propose_bonus_trigger_change', { action: 'create', name: 'Side Bonus 2', points: 7 });
  assert.equal((await apply(owner, t1.changeId)).applied, true);
  assert.equal((await apply(owner, t2.changeId)).applied, true);

  // Same name proposed twice: only the first can be applied
  const d1 = await tool(owner, 'propose_bonus_trigger_change', { action: 'create', name: 'Side Bonus 3', points: 1 });
  const d2 = await tool(owner, 'propose_bonus_trigger_change', { action: 'create', name: 'Side Bonus 3', points: 2 });
  assert.equal((await apply(owner, d1.changeId)).applied, true);
  assert.equal((await apply(owner, d2.changeId)).applied, false);

  const s1 = await tool(owner, 'propose_blind_schedule_change', { action: 'create', name: 'Side Sched 1', levels: PLAY });
  const s2 = await tool(owner, 'propose_blind_schedule_change', { action: 'create', name: 'Side Sched 2', levels: PLAY });
  assert.equal((await apply(owner, s1.changeId)).applied, true);
  assert.equal((await apply(owner, s2.changeId)).applied, true);
});
