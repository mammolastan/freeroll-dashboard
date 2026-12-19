// Changing league settings: propose, the owner confirms, then apply; the league
// change log; and who may do it.
//
//   npm run build && npm run build:server && npm run test:mcp
//
// Starts the built site with a throwaway database. Connections are created
// directly in the database (signing in is tested in sign-in.test.mjs); the admin
// pages are used through the real login.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import path from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import bcrypt from 'bcryptjs';
import { createTestDatabase } from './database.mjs';

const ON = 'http://localhost:3113';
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

const hash = (secret) => createHash('sha256').update(secret).digest('hex');

/** An approved connection with an access token, as the sign-in would leave it. */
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
  timezone: 'America/Chicago',
  gameDefaults: { allowChat: true, allowSelfCheckIn: true, defaultStartPoints: 0, defaultBlindScheduleId: null },
  tvScreenSettings: { slideRotationSeconds: 15 },
};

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
  // A finalized game, so scoring is for the admin page (before one: onboarding.test.mjs)
  await db.venues.create({ data: { id: 1, league_id: 1, name: 'Aces Hall' } });
  await db.games.create({ data: { uid: 'g-1', league_id: 1, venue_id: 1, date: new Date('2026-01-10T00:00:00Z') } });
  const levels = JSON.stringify([{ level: 1, duration: 20, smallBlind: 100, bigBlind: 200, isbreak: false }]);
  await db.blindSchedule.createMany({
    data: [
      { id: 1, league_id: null, name: 'Standard', levels },
      { id: 2, league_id: 1, name: 'Aces Turbo', levels },
      { id: 3, league_id: 2, name: 'Kings Deep', levels },
    ],
  });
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

/** Calls a tool that must work and returns what the assistant gets. */
async function tool(who, name, args = {}, slug = 'aces') {
  const response = await callTool(who.token, name, args, slug);
  assert.equal(response.status, 200);
  const { result } = await answer(response);
  assert.ok(!result.isError, JSON.stringify(result));
  return result.structuredContent;
}

/** Calls a tool that must refuse and returns its message. */
async function toolError(who, name, args = {}, slug = 'aces') {
  const response = await callTool(who.token, name, args, slug);
  assert.equal(response.status, 200);
  const { result, error } = await answer(response);
  if (error) return error.message;
  assert.ok(result.isError, JSON.stringify(result));
  return result.content[0].text;
}

const propose = (who, changes, slug) => tool(who, 'propose_setting_change', { changes }, slug);
const apply = (who, changeId, slug) => tool(who, 'apply_change', { changeId }, slug);
const config = (who = owner, slug) => tool(who, 'get_league_config', {}, slug);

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

const adminPut = (cookie, page, body) =>
  fetch(`${ON}/api/aces/admin/${page}/`, {
    method: 'PUT',
    headers: { cookie, 'content-type': 'application/json', 'cf-connecting-ip': randomIp() },
    body: JSON.stringify(body),
  });

const logRows = (where = {}) => db.mcpChangeLog.findMany({ where, orderBy: { id: 'asc' } });

// A fresh connection for each test, so the limit on writes only bites where a test wants it
let owner, owner2;
beforeEach(async () => {
  owner = await connect('u-owner', 1);
  owner2 = await connect('u-owner', 1); // the same owner in a second chat or assistant
});

// ---------------------------------------------------------------- propose, then apply

test('the weekly cleanup email can be turned on and off, after a yes', async () => {
  const saved = async () => JSON.parse((await db.leagues.findUnique({ where: { id: 1 } })).league_settings).weeklyCleanupEmail;
  for (const value of [true, false]) {
    const { changeId, summary } = await propose(owner, [{ setting: 'weeklyCleanupEmail', value }]);
    assert.match(summary, value ? /Weekly cleanup email from Off to On/i : /from On to Off/);
    assert.notEqual(await saved(), value);
    await apply(owner, changeId);
    assert.equal(await saved(), value);
  }
  assert.match(await toolError(owner, 'propose_setting_change', { changes: [{ setting: 'weeklyCleanupEmail', value: 'yes' }] }), /./);
  await db.leagues.update({ where: { id: 1 }, data: { league_settings: JSON.stringify(SETTINGS) } });
  await db.mcpChangeLog.deleteMany({ where: { target: 'weeklyCleanupEmail' } });
});

test('propose changes nothing; apply makes the change and logs it', async () => {
  const proposal = await propose(owner, [
    { setting: 'gameDefaults.allowChat', value: false },
    { setting: 'tvScreenSettings.slideRotationSeconds', value: 30 },
  ]);
  assert.equal(proposal.status, 'waiting_for_owner');
  assert.equal(proposal.risk, 'low');
  assert.match(proposal.summary, /Allow Chat from On to Off; Slide Duration from 15 seconds to 30 seconds\./);
  assert.deepEqual(
    proposal.changes.map((c) => [c.setting, c.before, c.after, c.risk]),
    [
      ['gameDefaults.allowChat', 'On', 'Off', 'low'],
      ['tvScreenSettings.slideRotationSeconds', '15 seconds', '30 seconds', 'low'],
    ]
  );
  assert.ok(proposal.changes.every((c) => c.affects.length > 10));
  assert.match(proposal.nextStep, /Nothing has changed yet.*clear yes/);
  const minutes = (new Date(proposal.expiresAt) - Date.now()) / 60_000;
  assert.ok(minutes > 14 && minutes <= 15, `expires in ${minutes} minutes`);

  // Stored for this connection, with a fingerprint; nothing changed or logged yet
  const pending = await db.mcpPendingChange.findUnique({ where: { id: proposal.changeId } });
  assert.equal(pending.connection_id, owner.connectionId);
  assert.match(pending.fingerprint, /^[0-9a-f]{64}$/);
  assert.equal((await config()).gameDefaults.allowChat, true);
  assert.equal((await logRows({ change_id: proposal.changeId })).length, 0);

  const applied = await apply(owner, proposal.changeId);
  assert.equal(applied.applied, true);
  assert.deepEqual(applied.result.changed.map((c) => [c.label, c.now]), [
    ['Allow Chat', 'Off'],
    ['Slide Duration', '30 seconds'],
  ]);
  const now = await config();
  assert.equal(now.gameDefaults.allowChat, false);
  assert.equal(now.tvScreenSettings.slideRotationSeconds, 30);
  assert.equal(now.gameDefaults.allowSelfCheckIn, true, 'other settings keep their value');

  const rows = await logRows({ change_id: proposal.changeId });
  assert.deepEqual(
    rows.map((r) => [r.league_id, r.player_uid, r.source, r.client_name, r.kind, r.target, r.before_value, r.after_value]),
    [
      [1, 'u-owner', 'assistant', 'Claude', 'setting', 'gameDefaults.allowChat', 'true', 'false'],
      [1, 'u-owner', 'assistant', 'Claude', 'setting', 'tvScreenSettings.slideRotationSeconds', '15', '30'],
    ]
  );
});

test('medium risk, blind schedules by name, and the league name', async () => {
  const proposal = await propose(owner, [
    { setting: 'gameDefaults.allowSelfCheckIn', value: false },
    { setting: 'gameDefaults.defaultBlindScheduleId', value: 2 },
  ]);
  assert.equal(proposal.risk, 'medium');
  assert.match(proposal.summary, /Medium risk/);
  assert.match(proposal.summary, /Default Blind Schedule from Standard \(none chosen\) to Aces Turbo \(id 2\)/);
  await apply(owner, proposal.changeId);
  assert.equal((await config()).gameDefaults.defaultBlindScheduleId, 2);

  const rename = await propose(owner, [{ setting: 'leagueName', value: '  Aces Club  ' }]);
  assert.match(rename.summary, /League Name from "Aces League" to "Aces Club"/);
  await apply(owner, rename.changeId);
  assert.equal((await db.leagues.findUnique({ where: { id: 1 } })).name, 'Aces Club');
  assert.equal((await config()).leagueName, 'Aces Club');
  const stored = JSON.parse((await db.leagues.findUnique({ where: { id: 1 } })).league_settings);
  assert.notEqual(stored.leagueName, 'Aces Club', 'the name is kept in its own column only');
});

test('invalid, unknown, unavailable and unchanged values are not proposed', async () => {
  const cases = [
    [[{ setting: 'tvScreenSettings.slideRotationSeconds', value: 3 }], /Slide Duration/],
    [[{ setting: 'gameDefaults.allowChat', value: 'no' }], /Allow Chat/],
    [[{ setting: 'gameDefaults.defaultBlindScheduleId', value: 3 }], /not available to this league/],
    [[{ setting: 'leagueName', value: 'Kings League' }], /already has that name/],
    [[{ setting: 'branding.themeId', value: 'no-such-theme' }], /Color Theme/],
    [[{ setting: 'smsEnabled', value: true }, { setting: 'smsEnabled', value: false }], /listed twice/],
    [[{ setting: 'gameDefaults.allowSelfCheckIn', value: false }], /Nothing would change.*already Off/],
    [[{ setting: 'enabledBadgeIds', value: [] }], /./], // not a setting: refused by the tool's input schema
    [[], /./],
  ];
  const before = await db.mcpPendingChange.count();
  for (const [changes, message] of cases) {
    assert.match(await toolError(owner, 'propose_setting_change', { changes }), message, JSON.stringify(changes));
  }
  assert.equal(await db.mcpPendingChange.count(), before, 'nothing stored');
});

test('apply is refused without a proposal, for another connection, after expiry, twice, or after a change meanwhile', async () => {
  const refused = async (who, changeId, reason) => {
    const result = await apply(who, changeId);
    assert.equal(result.applied, false);
    assert.equal(result.reason, reason, result.message);
    assert.match(result.message, /Nothing (was|more was) changed/);
  };
  const smsOff = () => propose(owner, [{ setting: 'smsEnabled', value: true }]);

  await refused(owner, randomUUID(), 'not_found');
  await refused(owner, 'not-a-change', 'not_found');

  // The same owner in another chat cannot apply it
  const mine = await smsOff();
  await refused(owner2, mine.changeId, 'not_found');

  // Expired
  await db.mcpPendingChange.update({ where: { id: mine.changeId }, data: { expires_at: new Date(Date.now() - 1000) } });
  await refused(owner, mine.changeId, 'expired');
  assert.equal((await config()).smsEnabled, false);

  // Twice
  const once = await smsOff();
  assert.equal((await apply(owner, once.changeId)).applied, true);
  await refused(owner, once.changeId, 'already_applied');
  assert.equal((await logRows({ change_id: once.changeId })).length, 1);

  // Twice at the same moment: only one goes through
  const race = await propose(owner, [{ setting: 'smsEnabled', value: false }]);
  const results = await Promise.all([apply(owner, race.changeId), apply(owner, race.changeId)]);
  assert.deepEqual(results.map((r) => r.applied).sort(), [false, true]);
  assert.equal((await logRows({ change_id: race.changeId })).length, 1);

  // Someone changes the same setting on the admin pages in between
  const stale = await propose(owner, [{ setting: 'gameDefaults.defaultStartPoints', value: 3 }]);
  const cookie = await login(people.admin);
  assert.equal((await adminPut(cookie, 'config', { gameDefaults: { defaultStartPoints: 7 } })).status, 200);
  await refused(owner, stale.changeId, 'changed_meanwhile');
  assert.equal((await config()).gameDefaults.defaultStartPoints, 7, "the admin's value stays");
  await refused(owner, stale.changeId, 'not_found'); // used up

  // A change to another setting meanwhile does not matter
  const fine = await propose(owner, [{ setting: 'homepageTiles.statsPlus', value: true }]);
  assert.equal((await adminPut(cookie, 'config', { homepageTiles: { venues: false } })).status, 200);
  assert.equal((await apply(owner, fine.changeId)).applied, true);
});

test('high-risk settings and pictures give admin steps, never a pending change', async () => {
  const before = await db.mcpPendingChange.count();
  const steps = await propose(owner, [{ setting: 'scoringSystem.defaultPoints', value: 1 }]);
  assert.equal(steps.status, 'owner_does_it_in_admin_pages');
  assert.equal(steps.pendingChange, null);
  assert.equal(steps.changeId, undefined);
  assert.match(steps.why, /High-risk.*Nothing has changed/);
  assert.deepEqual(steps.adminPage, { name: 'Scoring', url: `${ON}/l/aces/admin/scoring/` });
  assert.deepEqual(steps.settings.map((s) => [s.label, s.before, s.after, s.risk]), [['Default Points', '0', '1', 'high']]);
  assert.match(steps.settings[0].expectedEffect, /games/);
  assert.deepEqual(steps.steps, [
    `1. Open the Scoring page in the admin area: ${ON}/l/aces/admin/scoring/`,
    '2. Change "Default Points" from 0 to 1.',
    '3. Press "Save scoring system".',
    '4. Tell the assistant when it is done, so it can check the new value.',
  ]);

  // Mixed with a low-risk setting: neither is stored, and the assistant is told to propose it alone
  const mixed = await propose(owner, [
    { setting: 'scoringSystem.rules', value: [{ placement: 2, points: 5 }, { placement: 1, points: 9 }] },
    { setting: 'badgesEnabled', value: false },
  ]);
  assert.equal(mixed.pendingChange, null);
  assert.match(mixed.steps[1], /1st: 9, 2nd: 5/);
  assert.match(mixed.otherSettings, /Display Badges.*propose_setting_change/);

  const picture = await propose(owner, [{ setting: 'pwa.logoUrl', value: 'https://evil.test/x.png' }]);
  assert.equal(picture.pendingChange, null);
  assert.match(picture.steps[1], /upload the picture/);

  assert.equal(await db.mcpPendingChange.count(), before);
  assert.equal((await config()).scoringSystem.defaultPoints, 0);
});

test('a proposal is applied only in its own league, and only by an owner', async () => {
  const kings = await connect('u-kings', 2);
  const theirs = await propose(kings, [{ setting: 'badgesEnabled', value: false }], 'kings');
  const result = await apply(owner, theirs.changeId);
  assert.deepEqual([result.applied, result.reason], [false, 'not_found']);
  // A Kings token does not work at the Aces address at all
  assert.equal((await callTool(kings.token, 'apply_change', { changeId: theirs.changeId })).status, 401);
  assert.equal((await config(kings, 'kings')).badgesEnabled, true);

  // An admin who is not the owner cannot use a connection at all
  const admin = await connect('u-admin', 1);
  assert.equal((await callTool(admin.token, 'propose_setting_change', { changes: [{ setting: 'smsEnabled', value: true }] })).status, 401);

  // The owner loses the role between propose and apply
  const ownerToo = await connect('u-owner', 1);
  const pending = await propose(ownerToo, [{ setting: 'homepageTiles.players', value: false }]);
  await db.league_roles.updateMany({ where: { player_uid: 'u-owner' }, data: { role: 'admin' } });
  try {
    assert.equal((await callTool(ownerToo.token, 'apply_change', { changeId: pending.changeId })).status, 401);
  } finally {
    await db.league_roles.updateMany({ where: { player_uid: 'u-owner' }, data: { role: 'owner' } });
  }
  assert.equal((await config()).homepageTiles.players, true);
  // That connection ended for good, so its pending change can never be applied
  assert.ok((await db.mcpConnection.findUnique({ where: { id: ownerToo.connectionId } })).revoked_at);
  assert.equal((await callTool(ownerToo.token, 'get_league_config')).status, 401);
});

test('approvals from before changes were possible must be given again', async () => {
  for (const scope of ['league:read', 'league:read/4', 'league:write/5', 'league:write/6']) {
    const old = await connect('u-owner', 1, scope);
    const response = await callTool(old.token, 'propose_setting_change', { changes: [{ setting: 'smsEnabled', value: true }] });
    assert.equal(response.status, 401);
    assert.match(response.headers.get('www-authenticate'), /scope="league:read league:write"/);
    const row = await db.mcpConnection.findUnique({ where: { id: old.connectionId } });
    assert.ok(row.revoked_at, `${scope} should be ended`);
  }
});

test('writes have their own, lower limit', async () => {
  const busy = await connect('u-owner', 1);
  const changes = [{ setting: 'homepageTiles.installApp', value: false }];
  for (let i = 0; i < 20; i++) await propose(busy, changes);
  assert.match(await toolError(busy, 'propose_setting_change', { changes }), /Too many changes/);
  await tool(busy, 'get_league_config'); // reading still works
  assert.equal(await db.mcpPendingChange.count({ where: { connection_id: busy.connectionId } }), 20);
});

// ---------------------------------------------------------------- the admin pages and the change log

test('admin page saves work as before and are logged', async () => {
  const cookie = await login(people.admin);
  const start = await db.mcpChangeLog.count();

  // Saving the whole form with nothing changed logs nothing
  const same = await adminPut(cookie, 'config', { gameDefaults: { allowChat: false } });
  assert.equal(same.status, 200);
  assert.equal((await same.json()).config.gameDefaults.allowChat, false);
  assert.equal(await db.mcpChangeLog.count(), start);

  const response = await adminPut(cookie, 'config', { badgesEnabled: false, timezone: 'America/Denver' });
  assert.equal(response.status, 200);
  const { config: saved } = await response.json();
  assert.equal(saved.badgesEnabled, false);
  const rows = await logRows({ id: { gt: 0 }, source: 'admin', target: { in: ['badgesEnabled', 'timezone'] } });
  assert.deepEqual(
    rows.map((r) => [r.player_uid, r.source, r.client_name, r.target, r.before_value, r.after_value]),
    [
      ['u-admin', 'admin', null, 'timezone', '"America/Chicago"', '"America/Denver"'],
      ['u-admin', 'admin', null, 'badgesEnabled', 'true', 'false'],
    ]
  );
  assert.equal(rows[0].change_id, rows[1].change_id, 'one save, one change id');

  // The same refusals as before, and nothing logged for them
  const count = await db.mcpChangeLog.count();
  const tooMany = await adminPut(cookie, 'config', { gameDefaults: { defaultStartPoints: 5000 } });
  assert.equal(tooMany.status, 400);
  assert.deepEqual(await tooMany.json(), { error: 'Start points must be a whole number from 0 to 1000' });
  const otherSchedule = await adminPut(cookie, 'config', { gameDefaults: { defaultBlindScheduleId: 3 } });
  assert.deepEqual(await otherSchedule.json(), { error: 'That blind schedule is not available to this league' });

  // Scoring page: validation as before, rules sorted, the table logged
  const bad = await adminPut(cookie, 'scoring', { scoringSystem: { rules: [], defaultPoints: 0 } });
  assert.equal(bad.status, 400);
  assert.equal((await bad.json()).error, 'Validation failed');
  assert.equal(await db.mcpChangeLog.count(), count);

  const scoring = await adminPut(cookie, 'scoring', {
    scoringSystem: { rules: [{ placement: 2, points: 50 }, { placement: 1, points: 100 }], defaultPoints: 0 },
  });
  assert.equal(scoring.status, 200);
  assert.deepEqual(await scoring.json(), {
    success: true,
    scoringSystem: { rules: [{ placement: 1, points: 100 }, { placement: 2, points: 50 }], defaultPoints: 0 },
  });
  const [rules] = await logRows({ target: 'scoringSystem.rules' });
  assert.equal(rules.source, 'admin');
  assert.equal(JSON.parse(rules.before_value).length, 8, 'the standard table it replaced');
  assert.deepEqual(JSON.parse(rules.after_value), [{ placement: 1, points: 100 }, { placement: 2, points: 50 }]);
});

test('list_recent_changes: newest first, by name and source, one league only', async () => {
  const { changes, total, note } = await tool(owner, 'list_recent_changes');
  assert.equal(total, await db.mcpChangeLog.count({ where: { league_id: 1 } }));
  assert.ok(changes.length > 5 && changes.length <= 20);
  assert.match(note, /UTC/);
  const times = changes.map((c) => c.when);
  assert.deepEqual(times, [...times].sort().reverse());

  const scoring = changes.find((c) => c.setting === 'scoringSystem.rules');
  assert.deepEqual(
    [scoring.who, scoring.where, scoring.label, scoring.after],
    ['Adam Admin', 'on the admin pages', 'Place and Points table', '1st: 100, 2nd: 50']
  );
  const chat = (await tool(owner, 'list_recent_changes', { offset: 0 })).changes;
  const all = [...chat];
  for (let offset = chat.length; all.length < total; ) {
    const page = await tool(owner, 'list_recent_changes', { offset });
    all.push(...page.changes);
    offset = page.nextOffset ?? total;
  }
  const allowChat = all.find((c) => c.setting === 'gameDefaults.allowChat' && c.where !== 'on the admin pages');
  assert.deepEqual([allowChat.who, allowChat.where, allowChat.before, allowChat.after], ['Olive Owner', 'through Claude', 'On', 'Off']);
  assert.ok(!JSON.stringify(all).includes('@'), 'no email addresses');

  const kings = await connect('u-kings', 2);
  const theirs = await tool(kings, 'list_recent_changes', {}, 'kings');
  assert.ok(theirs.changes.every((c) => !/Aces|Olive|Adam/.test(JSON.stringify(c))));
});
