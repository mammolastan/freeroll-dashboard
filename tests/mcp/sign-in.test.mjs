// End-to-end test of connecting Claude or ChatGPT to a league, and of what they can read.
//
//   npm run build && npm run build:server && npm run test:mcp
//
// Starts the built site twice on this computer (feature on, feature off) with a
// throwaway database and made-up accounts. Needs internet access: the site reads
// the identity documents Claude and ChatGPT really publish.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { rmSync } from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import bcrypt from 'bcryptjs';
import { createTestDatabase } from './database.mjs';

const ON = 'http://localhost:3107';
const OFF = 'http://localhost:3108';
const root = path.resolve(import.meta.dirname, '../..');

const CLAUDE = {
  id: 'https://claude.ai/oauth/mcp-oauth-client-metadata',
  redirect: 'https://claude.ai/api/mcp/auth_callback',
};
const CHATGPT = {
  id: 'https://chatgpt.com/oauth/client.json',
  redirect: 'https://chatgpt.com/connector_platform_oauth_redirect',
};
const ACES = `${ON}/api/mcp/aces`;
const KINGS = `${ON}/api/mcp/kings`;

let db, dir, password;
let serverLog = '';
const servers = [];

// Every request gets its own address so the rate limits only bite when a test wants them to
const randomIp = () => `test-${randomBytes(6).toString('hex')}`;
const request = (url, options = {}) =>
  fetch(url, {
    redirect: 'manual',
    ...options,
    headers: { 'cf-connecting-ip': randomIp(), ...options.headers },
  });

async function startServer(origin, enabledLeagues) {
  const child = spawn(
    process.execPath,
    ['--import', path.join(root, 'tests/mcp/preload.mjs'), 'dist/server.mjs'],
    {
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
        ...(enabledLeagues && { MCP_ENABLED_LEAGUES: enabledLeagues }),
      },
    }
  );
  child.stdout.on('data', (data) => (serverLog += data));
  child.stderr.on('data', (data) => (serverLog += data));
  servers.push(child);
  for (let i = 0; i < 120; i++) {
    if (await fetch(`${origin}/api/auth/csrf/`).then((r) => r.ok, () => false)) return;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`Server did not start:\n${serverLog}`);
}

const people = {
  owner: { uid: 'u-owner', league_id: 1, email: 'owner@example.test' },
  admin: { uid: 'u-admin', league_id: 1, email: 'admin@example.test' },
  player: { uid: 'u-player', league_id: 1, email: 'player@example.test' },
  kingsOwner: { uid: 'u-kings', league_id: 2, email: 'kings@example.test' },
  // Holds an owner role in league 1 but the account belongs to league 2
  outsider: { uid: 'u-outsider', league_id: 2, email: 'outsider@example.test' },
  emptyOwner: { uid: 'u-empty', league_id: 4, email: 'empty@example.test' },
};

/** Setup for two leagues. Anything containing "PRIVATE" must never reach an assistant. */
async function addLeagueSetup() {
  const levels = JSON.stringify([
    { level: 1, duration: 20, smallBlind: 100, bigBlind: 200, isbreak: false, secret: 'PRIVATE level' },
    { level: 2, duration: 10, smallBlind: 0, bigBlind: 0, isbreak: true },
    { level: 3, duration: 15, smallBlind: 200, bigBlind: 400, ante: 50, isbreak: false },
  ]);
  const year = { start_date: new Date('2026-01-01'), end_date: new Date('2026-12-31') };

  await db.venues.createMany({
    data: [
      { id: 1, league_id: 1, name: 'Aces Bar', address: 'PRIVATE street', notes: 'PRIVATE phone' },
      { id: 2, league_id: 1, name: 'Aces Old Pub', is_active: false },
      ...Array.from({ length: 60 }, (_, i) => ({ id: 10 + i, league_id: 2, name: `Kings Venue ${i}` })),
    ],
  });
  await db.competition_periods.createMany({
    data: [
      { league_id: 1, name: 'Aces Season', period_type: 'season', ...year },
      { league_id: 1, name: 'Aces Past', period_type: 'season', is_active: false, ...year },
      { league_id: 2, name: 'Kings Season', period_type: 'season', ...year },
    ],
  });
  await db.blindSchedule.createMany({
    data: [
      { id: 1, league_id: null, name: 'Standard', levels, created_by: 'PRIVATE creator' },
      { id: 2, league_id: 1, name: 'Aces Turbo', levels, self_checkin_cutoff_level: 3 },
      { id: 3, league_id: 1, name: 'Aces Deleted', levels, is_active: false },
      { id: 4, league_id: 2, name: 'Kings Deep', levels },
      { id: 5, league_id: 2, name: 'Kings Broken', levels: 'not json' },
    ],
  });
  await db.bonus_trigger_types.createMany({
    data: [
      { league_id: null, name: 'Bounty Chip', points: 500 },
      { league_id: 1, name: 'Aces Royal Flush', points: 25 },
      { league_id: 2, name: 'BOUNTY CHIP', points: 7 },
      { league_id: 2, name: 'Kings Quads', points: 3 },
    ],
  });
  const badge = { criteria: 'Win something', rarity: 1 };
  await db.badge.createMany({
    data: [
      { ...badge, badge_id: 'b-all', league: 0, short_description: 'Everyone Badge' },
      { ...badge, badge_id: 'b-aces', league: 1, short_description: 'Aces Badge' },
      { ...badge, badge_id: 'b-kings', league: 2, short_description: 'Kings Badge' },
      { ...badge, badge_id: 'b-off', league: 0, enabled: false, short_description: 'Retired Badge' },
    ],
  });
  await db.playerBadge.create({
    data: {
      player_uid: 'u-player',
      badge_id: 'b-aces',
      earned_at: new Date(),
      description: 'PRIVATE award',
    },
  });
}

before(async () => {
  ({ dir, db } = await createTestDatabase());
  password = randomBytes(12).toString('hex');
  const password_hash = await bcrypt.hash(password, 4);

  await db.leagues.createMany({
    data: [
      {
        id: 1,
        name: 'Aces League',
        slug: 'aces',
        league_settings: JSON.stringify({
          timezone: 'America/Chicago',
          leagueName: 'stale name',
          enabledBadgeIds: ['hidden-badge'],
          retiredSecretKey: 'retired-value',
          gameDefaults: { defaultStartPoints: 5, retiredGameKey: 'retired-value' },
          tvScreenSettings: { tdChatRotationSeconds: 99 },
        }),
      },
      { id: 2, name: 'Kings League', slug: 'kings' },
      { id: 3, name: 'Not Enabled', slug: 'queens' },
      { id: 4, name: 'Empty League', slug: 'empty' },
    ],
  });
  await db.players_v2.createMany({
    data: Object.values(people).map((p) => ({ ...p, first_name: p.uid, password_hash })),
  });
  await db.league_roles.createMany({
    data: [
      { league_id: 1, player_uid: 'u-owner', role: 'owner' },
      { league_id: 1, player_uid: 'u-admin', role: 'admin' },
      { league_id: 1, player_uid: 'u-outsider', role: 'owner' },
      { league_id: 2, player_uid: 'u-kings', role: 'owner' },
      { league_id: 4, player_uid: 'u-empty', role: 'owner' },
    ],
  });
  await addLeagueSetup();
  await Promise.all([startServer(ON, 'aces, kings,empty,no-such-league'), startServer(OFF, undefined)]);
});

after(async () => {
  for (const server of servers) server.kill();
  await db?.$disconnect();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

// ---------------------------------------------------------------- helpers

/** Signs in through the site's real login and returns the session cookie. */
async function login(who, leagueSlug = 'aces') {
  const csrf = await request(`${ON}/api/auth/csrf/`);
  const { csrfToken } = await csrf.json();
  const cookie = csrf.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
  const response = await request(`${ON}/api/auth/callback/credentials/`, {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ csrfToken, email: who.email, password, leagueSlug, json: 'true' }),
  });
  const session = response.headers.getSetCookie().find((c) => c.includes('session-token='));
  assert.ok(session, 'login failed');
  return session.split(';')[0];
}

function newPkce() {
  const verifier = randomBytes(32).toString('base64url');
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') };
}

function authorizeUrl(challenge, { client = CLAUDE, resource = ACES, ...overrides } = {}) {
  const params = {
    response_type: 'code',
    client_id: client.id,
    redirect_uri: client.redirect,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    scope: 'league:read',
    state: 'state +/=&?',
    resource,
    ...overrides,
  };
  for (const key of Object.keys(params)) if (params[key] === undefined) delete params[key];
  return `${ON}/oauth/authorize/?${new URLSearchParams(params)}`;
}

const hiddenValue = (html) => /name="request" value="([^"]+)"/.exec(html)?.[1];

const submit = (action, cookie, fields, headers = { origin: ON }) =>
  request(`${ON}/api/oauth/${action}/`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', cookie, ...headers },
    body: new URLSearchParams(fields),
  });

/** Opens the consent page as `cookie` and clicks Allow. */
async function approve(cookie, challenge, options) {
  const page = await request(authorizeUrl(challenge, options), { headers: { cookie } });
  assert.equal(page.status, 200);
  const value = hiddenValue(await page.text());
  assert.ok(value, 'no approval form on the page');
  const response = await submit('approve', cookie, { request: value, decision: 'allow' });
  assert.equal(response.status, 303);
  return new URL(response.headers.get('location'));
}

const tokenRequest = (fields) =>
  request(`${ON}/api/oauth/token/`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(fields),
  });

const exchange = (code, verifier, { client = CLAUDE, resource = ACES, ...overrides } = {}) =>
  tokenRequest({
    grant_type: 'authorization_code',
    code,
    code_verifier: verifier,
    client_id: client.id,
    redirect_uri: client.redirect,
    resource,
    ...overrides,
  });

const refresh = (refresh_token, overrides = {}) =>
  tokenRequest({ grant_type: 'refresh_token', refresh_token, client_id: CLAUDE.id, ...overrides });

/** The whole sign-in, ending with tokens. */
async function connect(who = people.owner, options = {}, leagueSlug = 'aces') {
  const { verifier, challenge } = newPkce();
  const callback = await approve(await login(who, leagueSlug), challenge, options);
  const response = await exchange(callback.searchParams.get('code'), verifier, options);
  assert.equal(response.status, 200);
  return response.json();
}

const callTool = (url, token, headers = {}, name = 'get_league_config', args = {}) =>
  request(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      ...(token && { authorization: `Bearer ${token}` }),
      ...headers,
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name, arguments: args },
    }),
  });

/** The JSON-RPC answer, which the older protocol wraps in an event stream. */
const answer = async (response) => JSON.parse((await response.text()).replace(/^[^{]*/, ''));

/** Calls one tool and returns what the assistant gets. */
async function read(token, name, args, url = ACES) {
  const response = await callTool(url, token, {}, name, args);
  assert.equal(response.status, 200);
  const { result } = await answer(response);
  assert.ok(!result.isError, JSON.stringify(result));
  assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
  return result.structuredContent;
}

const LISTS = [
  'list_venues',
  'list_seasons',
  'list_blind_schedules',
  'list_bonus_triggers',
  'list_badges',
];
const TOOLS = ['get_league_config', 'describe_settings', 'list_guides', 'get_guide', ...LISTS, 'find_players', 'list_games', 'get_game', 'run_hygiene_checks', 'list_recent_changes', 'get_onboarding_status'];
/** Tested in tests/mcp/changes.test.mjs and tests/mcp/setup-changes.test.mjs */
const WRITE_TOOLS = [
  'propose_setting_change',
  'propose_venue_change',
  'propose_season_change',
  'propose_next_seasons',
  'propose_season_tag_fix',
  'propose_blind_schedule_change',
  'propose_bonus_trigger_change',
  'propose_bonus_points',
  'propose_bonus_points_undo',
  'propose_badge_award',
  'propose_badge_removal',
  'propose_player_merge',
  'propose_merge_undo',
  'save_onboarding_answer',
  'apply_change',
];
const names = ({ items }) => items.map((item) => item.name);

async function assertRefused(response, error) {
  assert.equal(response.status, 400);
  assert.equal((await response.json()).error, error);
}

async function assertSignInRequired(response) {
  assert.equal(response.status, 401);
  assert.match(response.headers.get('www-authenticate'), /^Bearer .*resource_metadata="http/);
}

// ------------------------------------------------------------- it works

for (const [name, client, mode] of [
  ['Claude (older protocol)', CLAUDE, 'legacy'],
  ['ChatGPT (2026-07-28 protocol)', CHATGPT, { pin: '2026-07-28' }],
]) {
  test(`${name}: the official MCP client signs in and calls the tool`, async () => {
    const cookie = await login(people.owner);
    const saved = {};
    const provider = {
      redirectUrl: client.redirect,
      clientMetadataUrl: client.id,
      clientMetadata: { client_name: name, redirect_uris: [client.redirect] },
      state: () => 'abc123',
      clientInformation: () => saved.client,
      saveClientInformation: (value) => void (saved.client = value),
      tokens: () => saved.tokens,
      saveTokens: (value) => void (saved.tokens = value),
      saveCodeVerifier: (value) => void (saved.verifier = value),
      codeVerifier: () => saved.verifier,
      redirectToAuthorization: (url) => void (saved.authorizeUrl = url),
    };
    const newClient = () =>
      new Client({ name: 'test', version: '1' }, { versionNegotiation: { mode } });

    // Starting from only the league address, as an owner pasting it would
    const transport = new StreamableHTTPClientTransport(new URL(ACES), { authProvider: provider });
    await assert.rejects(newClient().connect(transport), { name: 'UnauthorizedError' });
    assert.equal(saved.client.client_id, client.id, 'should use its published identity');
    assert.equal(saved.authorizeUrl.searchParams.get('resource'), ACES);

    const page = await request(saved.authorizeUrl, { headers: { cookie } });
    const html = await page.text();
    assert.match(html, new RegExp(`Connect ${name.split(' ')[0]} to Aces League\\?`));
    const approval = await submit('approve', cookie, {
      request: hiddenValue(html),
      decision: 'allow',
    });
    const callback = new URL(approval.headers.get('location'));
    assert.equal(callback.origin + callback.pathname, client.redirect);
    await transport.finishAuth(callback.searchParams);

    const mcp = newClient();
    await mcp.connect(
      new StreamableHTTPClientTransport(new URL(ACES), { authProvider: provider })
    );
    const { tools } = await mcp.listTools();
    assert.deepEqual(tools.map((t) => t.name), [...TOOLS, ...WRITE_TOOLS]);
    for (const { name, annotations } of tools) {
      assert.equal(annotations.readOnlyHint, TOOLS.includes(name), name);
      assert.equal(annotations.destructiveHint, name === 'apply_change', name);
    }
    assert.match(mcp.getInstructions(), /wait for a clear yes/i);

    const result = await mcp.callTool({ name: 'get_league_config', arguments: {} });
    assert.equal(result.structuredContent.leagueName, 'Aces League');
    assert.equal(result.structuredContent.timezone, 'America/Chicago');
    assert.equal(result.structuredContent.gameDefaults.defaultStartPoints, 5);
    await mcp.close();
  });
}

test('settings leave out retired keys, inactive settings and player data', async () => {
  const { access_token } = await connect();
  const text = await (await callTool(ACES, access_token)).text();
  for (const hidden of ['retired', 'hidden-badge', 'enabledBadge', 'stale name', 'tdChat', 'u-owner', '@'])
    assert.ok(!text.includes(hidden), `should not contain ${hidden}`);
});

// -------------------------------------------------------- what it can read

test('settings say which values are the default', async () => {
  const { access_token } = await connect();
  const { valueSources } = await read(access_token, 'get_league_config');
  assert.deepEqual(valueSources.setByLeague, [
    'leagueName',
    'timezone',
    'gameDefaults.defaultStartPoints',
  ]);
  assert.ok(valueSources.default.includes('scoringSystem.rules'));
  assert.ok(valueSources.default.includes('smsEnabled'));
});

test('describe_settings: overview, every area, and the admin pages it names', async () => {
  const { access_token } = await connect();
  const overview = await read(access_token, 'describe_settings');
  const config = await read(access_token, 'get_league_config');
  const described = [];
  const cookie = await login(people.owner);
  const pages = new Set();

  for (const { area, settings, setup } of overview.areas) {
    const details = await read(access_token, 'describe_settings', { area });
    assert.deepEqual(details.settings.map((s) => s.key), settings.map((s) => s.key));
    assert.deepEqual(details.setup.map((s) => s.key), setup.map((s) => s.key));
    assert.ok(settings.length + setup.length > 0, `${area} is empty`);
    described.push(...settings.map((s) => s.key));
    for (const entry of [...details.settings, ...details.setup]) pages.add(entry.adminPage.url);
    for (const { listTool } of setup) assert.ok(LISTS.includes(listTool));
  }
  // The same settings are readable and explained
  const { valueSources } = config;
  assert.deepEqual(described.sort(), [...valueSources.default, ...valueSources.setByLeague].sort());
  for (const hidden of ['enabledBadgeIds', 'tdChatRotationSeconds', 'featuredRotationSeconds'])
    assert.ok(!described.includes(hidden));

  for (const url of pages) {
    assert.ok(url.startsWith(`${ON}/l/aces/admin/`));
    assert.equal((await request(url, { headers: { cookie } })).status, 200, url);
  }
});

test('guides: the list, each guide, and the pages they link to', async () => {
  const { access_token } = await connect();
  const { guides } = await read(access_token, 'list_guides');
  assert.ok(guides.length >= 6);
  const cookie = await login(people.owner);
  const links = new Set();
  for (const { slug } of guides) {
    const guide = await read(access_token, 'get_guide', { slug });
    assert.ok(!guide.body.includes('{{admin}}') && !guide.body.includes('!['), slug);
    links.add(guide.url);
    for (const [, url] of guide.body.matchAll(/\]\(([^)]+)\)/g)) links.add(url);
  }
  for (const link of links) {
    assert.ok(link.startsWith(`${ON}/l/aces/admin`), link);
    const url = link.endsWith('/') ? link : `${link}/`;
    assert.equal((await request(url, { headers: { cookie } })).status, 200, url);
  }
});

test('venues, seasons, blind schedules, bonus triggers and badges of one league', async () => {
  const { access_token } = await connect();
  assert.deepEqual((await read(access_token, 'list_venues')).items, [
    { id: 1, name: 'Aces Bar', active: true },
    { id: 2, name: 'Aces Old Pub', active: false },
  ]);

  const seasons = await read(access_token, 'list_seasons');
  assert.deepEqual(names(seasons), ['Aces Season', 'Aces Past']);
  assert.deepEqual(seasons.items[0], {
    id: seasons.items[0].id,
    name: 'Aces Season',
    type: 'season',
    startDate: '2026-01-01',
    endDate: '2026-12-31',
    active: true,
  });

  const schedules = (await read(access_token, 'list_blind_schedules')).items;
  assert.deepEqual(schedules.map((s) => [s.name, s.providedBy, s.usedForNewGames]), [
    ['Standard', 'Open Bar League', true],
    ['Aces Turbo', 'this league', false],
  ]);
  assert.equal(schedules[1].selfCheckInClosesAfterLevel, 3);
  assert.deepEqual(schedules[1].levels, [
    { level: 1, minutes: 20, smallBlind: 100, bigBlind: 200, ante: 0 },
    { level: 2, minutes: 10, break: true },
    { level: 3, minutes: 15, smallBlind: 200, bigBlind: 400, ante: 50 },
  ]);

  const triggers = await read(access_token, 'list_bonus_triggers');
  assert.equal(triggers.bonusTriggersEnabled, false);
  assert.deepEqual(names(triggers), ['Aces Royal Flush', 'Bounty Chip']);

  const badges = await read(access_token, 'list_badges');
  assert.deepEqual(badges.items.map((b) => [b.name, b.providedBy]), [
    ['Aces Badge', 'this league'],
    ['Everyone Badge', 'Open Bar League'],
  ]);
});

test('long lists come in pages, and one league never sees another', async () => {
  const { access_token } = await connect(people.kingsOwner, { resource: KINGS }, 'kings');
  const first = await read(access_token, 'list_venues', {}, KINGS);
  assert.equal(first.total, 60);
  assert.equal(first.items.length, first.nextOffset);
  const second = await read(access_token, 'list_venues', { offset: first.nextOffset }, KINGS);
  assert.equal(second.nextOffset, undefined);
  assert.equal(new Set([...names(first), ...names(second)]).size, 60);
  assert.deepEqual((await read(access_token, 'list_venues', { offset: 500 }, KINGS)).items, []);

  // Its own copy of a system trigger replaces the system one
  const triggers = await read(access_token, 'list_bonus_triggers', {}, KINGS);
  assert.deepEqual(triggers.items.map((t) => [t.name, t.points]), [['BOUNTY CHIP', 7], ['Kings Quads', 3]]);
  const schedules = await read(access_token, 'list_blind_schedules', {}, KINGS);
  assert.deepEqual(names(schedules), ['Standard', 'Kings Deep', 'Kings Broken']);
  assert.equal(schedules.items[2].levels, null);

  // get_game needs a game: tests/mcp/bonus-points.test.mjs checks the same for it
  for (const name of TOOLS.filter((tool) => tool !== 'get_game')) {
    const args = name === 'get_guide' ? { slug: 'start-a-new-season' } : {};
    const text = JSON.stringify(await read(access_token, name, args, KINGS));
    assert.ok(!/\baces\b/i.test(text), `${name} mentions the other league`);
  }
});

test('no tool gives player data or private notes', async () => {
  const { access_token } = await connect();
  // find_players shows names on purpose; tests/mcp/hygiene.test.mjs checks what it leaves out
  // and get_game who played, which tests/mcp/bonus-points.test.mjs checks
  for (const name of TOOLS.filter((tool) => !['find_players', 'get_game'].includes(tool))) {
    const args = name === 'get_guide' ? { slug: 'award-charity-champ-badge' } : {};
    const text = JSON.stringify(await read(access_token, name, args));
    assert.ok(text.length < 20_000, `${name} is too long: ${text.length}`);
    assert.ok(!/\bkings\b/i.test(text), `${name} mentions the other league`);
    for (const hidden of ['PRIVATE', '@', ...Object.values(people).map((p) => p.uid)])
      assert.ok(!text.includes(hidden), `${name} contains ${hidden}`);
  }
});

test('a league without any setup', async () => {
  const url = `${ON}/api/mcp/empty`;
  const { access_token } = await connect(people.emptyOwner, { resource: url }, 'empty');
  for (const [name, page] of [['list_venues', 'Venues'], ['list_seasons', 'Seasons']]) {
    const adminPage = { name: page, url: `${ON}/l/empty/admin/${page.toLowerCase()}/` };
    assert.deepEqual(await read(access_token, name, {}, url), { total: 0, items: [], adminPage });
  }
  assert.deepEqual(names(await read(access_token, 'list_blind_schedules', {}, url)), ['Standard']);
  assert.deepEqual(names(await read(access_token, 'list_badges', {}, url)), ['Everyone Badge']);
  assert.deepEqual(names(await read(access_token, 'list_bonus_triggers', {}, url)), ['Bounty Chip']);
  const { valueSources } = await read(access_token, 'get_league_config', {}, url);
  assert.deepEqual(valueSources.setByLeague, ['leagueName']);
});

test('unknown areas, guides, pages and tools are refused', async () => {
  const { access_token } = await connect();
  for (const [name, args, message] of [
    ['describe_settings', { area: 'players' }, /area/],
    ['describe_settings', { area: '__proto__' }, /area/],
    ['get_guide', { slug: 'no-such-guide' }, /list_guides/],
    ['get_guide', { slug: '../../etc/passwd' }, /list_guides/],
    ['get_guide', {}, /slug/],
    ['list_venues', { offset: -1 }, /offset/],
    ['list_venues', { offset: 'all' }, /offset/],
    ['update_settings', {}, /update_settings/],
  ]) {
    const { result, error } = await answer(await callTool(ACES, access_token, {}, name, args));
    assert.ok(error || result.isError, `${name} ${JSON.stringify(args)}`);
    assert.match(error?.message ?? result.content[0].text, message);
  }
});

test('asking for another league in the arguments changes nothing', async () => {
  const { access_token } = await connect();
  const normal = await read(access_token, 'list_venues');
  for (const args of [{ league_id: 2 }, { leagueSlug: 'kings' }]) {
    const { result } = await answer(await callTool(ACES, access_token, {}, 'list_venues', args));
    if (!result.isError) assert.deepEqual(result.structuredContent, normal);
  }
});

// ------------------------------------------- consent and the admin pages

test('the consent page names everything that is shared', async () => {
  const cookie = await login(people.owner);
  const page = await request(authorizeUrl(newPkce().challenge), { headers: { cookie } });
  const html = await page.text();
  for (const word of ['scoring', 'the scoring only until your first game is', 'steps of the first setup', 'venues', 'seasons', 'blind schedules', 'bonus triggers', 'badges', 'cleanup report', 'names, nicknames and profile photos', 'only after you confirm the change', 'create its next seasons', 'award a badge to a player and remove one, after you', 'anything else, make a venue', 'merge two players who are the same person', 'undo it for 30 days', 'whether', 'they have a login', 'Every change is recorded'])
    assert.ok(html.includes(word), word);
});

test('a connection approved before more was shared has to be approved again', async () => {
  await db.mcpConnection.deleteMany();
  const old = await connect();
  const makeOld = () => db.mcpConnection.updateMany({ data: { scope: 'league:read' } });
  await makeOld();
  const cookie = await login(people.owner);
  const page = await request(`${ON}/oauth/connections/`, { headers: { cookie } });
  assert.match(await page.text(), /Needs your approval again/);
  await assertSignInRequired(await callTool(ACES, old.access_token));
  await assertRefused(await refresh(old.refresh_token), 'invalid_grant');

  // Also when the access token had run out and only a refresh is tried
  const other = await connect();
  await makeOld();
  await assertRefused(await refresh(other.refresh_token), 'invalid_grant');

  const { access_token, scope } = await connect();
  assert.equal(scope, 'league:read league:write');
  assert.equal((await callTool(ACES, access_token)).status, 200);
});

test('only owners, and only where it is switched on, see the link and the address', async () => {
  const see = async (origin, who, slug, address) => {
    const cookie = await login(who, slug);
    return (await request(origin + address, { headers: { cookie } })).text();
  };
  const link = 'href="/oauth/connections/"';
  assert.ok((await see(ON, people.owner, 'aces', '/l/aces/admin/venues/')).includes(link));
  const adminView = await see(ON, people.admin, 'aces', '/l/aces/admin/venues/');
  assert.ok(adminView.includes('League Admin') && !adminView.includes(link));

  assert.ok((await see(ON, people.owner, 'aces', '/oauth/connections/')).includes(ACES));
  for (const who of [people.admin, people.player])
    assert.ok(!(await see(ON, who, 'aces', '/oauth/connections/')).includes('/api/mcp/'));
});

// --------------------------------------------------------- sign-in details

test('browsers check for a new version of every page, but may keep files', async () => {
  const kept = async (path, cookie) => {
    const response = await request(`${ON}${path}`, cookie && { headers: { cookie } });
    await response.arrayBuffer();
    return [response.status, response.headers.get('cache-control')];
  };
  const PAGE = 'private, no-cache, must-revalidate';
  const owner = await login(people.owner);
  // The same address is a redirect when signed out and a page when signed in: neither may be kept
  for (const page of ['/l/aces/admin/', '/l/aces/admin/settings/']) {
    assert.deepEqual(await kept(page), [307, PAGE], page);
    assert.deepEqual(await kept(page, owner), [200, PAGE], page);
  }
  assert.deepEqual(await kept('/l/aces/login/'), [200, PAGE]);
  assert.deepEqual(await kept('/aces/'), [301, PAGE], 'an old league address');
  assert.match((await kept('/api/auth/session/'))[1], /no-store/);
  assert.match((await kept('/sw.js'))[1], /no-store/);

  const html = await (await request(`${ON}/l/aces/login/`)).text();
  const css = html.match(/\/_next\/static\/[^"\\]+\.css/)[0];
  assert.deepEqual(await kept(css), [200, 'public, max-age=31536000, immutable']);
  for (const file of ['/favicon.ico', '/globe.svg', '/images/sad-bubble.png'])
    assert.deepEqual(await kept(file), [200, 'public, max-age=86400, must-revalidate'], file);
});

test('advertised addresses answer directly, agree with each other and are never cached', async () => {
  const challenge = (await callTool(ACES)).headers.get('www-authenticate');
  const metadataUrl = /resource_metadata="([^"]+)"/.exec(challenge)[1];
  assert.match(challenge, /scope="league:read league:write"/);

  const resource = await request(metadataUrl);
  assert.equal(resource.status, 200);
  assert.equal(resource.headers.get('cache-control'), 'no-store');
  const resourceBody = await resource.json();
  assert.equal(resourceBody.resource, ACES);
  assert.deepEqual(resourceBody.authorization_servers, [ON]);

  const server = await request(`${ON}/.well-known/oauth-authorization-server`);
  assert.equal(server.status, 200);
  assert.equal(server.headers.get('cache-control'), 'no-store');
  const metadata = await server.json();
  assert.equal(metadata.issuer, ON);
  assert.deepEqual(metadata.code_challenge_methods_supported, ['S256']);
  assert.equal(metadata.client_id_metadata_document_supported, true);

  const { challenge: pkce } = newPkce();
  const page = await request(authorizeUrl(pkce), { headers: { cookie: await login(people.owner) } });
  assert.ok(authorizeUrl(pkce).startsWith(metadata.authorization_endpoint));
  assert.match(page.headers.get('cache-control'), /no-store/);
  assert.equal(page.headers.get('x-frame-options'), 'DENY');
  assert.equal(page.headers.get('content-security-policy'), "frame-ancestors 'none'");

  for (const url of [metadata.token_endpoint, metadata.revocation_endpoint]) {
    const response = await request(url, { method: 'POST' });
    assert.equal(response.status, 400);
    assert.match(response.headers.get('cache-control'), /no-store/);
  }
  for (const url of [ACES, `${ACES}/`]) {
    const response = await callTool(url);
    assert.equal(response.status, 401, 'must not redirect');
    assert.match(response.headers.get('cache-control'), /no-store/);
  }
});

test('refresh tokens rotate, and reusing an old one ends the connection', async () => {
  const first = await connect();
  assert.equal(first.token_type, 'Bearer');
  assert.equal(first.scope, 'league:read league:write');
  const second = await (await refresh(first.refresh_token)).json();
  assert.notEqual(second.refresh_token, first.refresh_token);
  assert.equal((await callTool(ACES, second.access_token)).status, 200);

  await assertRefused(await refresh(first.refresh_token), 'invalid_grant');
  await assertSignInRequired(await callTool(ACES, second.access_token));
  await assertRefused(await refresh(second.refresh_token), 'invalid_grant');
});

test('a refresh token sent twice at the same moment is only accepted once', async () => {
  const { refresh_token } = await connect();
  const statuses = await Promise.all([1, 2, 3].map(() => refresh(refresh_token).then((r) => r.status)));
  assert.ok(statuses.filter((s) => s === 200).length <= 1, statuses.join());
});

test('codes and tokens are stored only as hashes and never logged', async () => {
  const { verifier, challenge } = newPkce();
  const code = (await approve(await login(people.owner), challenge)).searchParams.get('code');
  const tokens = await (await exchange(code, verifier)).json();
  const stored = JSON.stringify([await db.mcpConnection.findMany(), await db.mcpToken.findMany()]);
  for (const secret of [code, verifier, tokens.access_token, tokens.refresh_token, 'state +/=&?']) {
    assert.ok(!stored.includes(secret), 'secret found in the database');
    assert.ok(!serverLog.includes(secret), 'secret found in the log');
  }
});

// ------------------------------------------------------------- refusals

test('no token, or a made-up one', async () => {
  await assertSignInRequired(await callTool(ACES));
  const response = await callTool(ACES, 'obl_at_made-up');
  await assertSignInRequired(response);
  assert.match(response.headers.get('www-authenticate'), /error="invalid_token"/);
});

test('expired access and refresh tokens', async () => {
  const { access_token, refresh_token } = await connect();
  const id = (await db.mcpConnection.findFirst({ orderBy: { created_at: 'desc' } })).id;
  await db.mcpToken.updateMany({
    where: { connection_id: id },
    data: { expires_at: new Date(Date.now() - 1000) },
  });
  await assertSignInRequired(await callTool(ACES, access_token));
  await assertRefused(await refresh(refresh_token), 'invalid_grant');
});

test('a refresh token does not work as an access token', async () => {
  const { refresh_token } = await connect();
  await assertSignInRequired(await callTool(ACES, refresh_token));
});

test('revoked by the assistant', async () => {
  const { access_token, refresh_token } = await connect();
  const revoke = (client_id) =>
    request(`${ON}/api/oauth/revoke/`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token: refresh_token, client_id }),
    });
  await revoke(CHATGPT.id); // another assistant cannot end this connection
  assert.equal((await callTool(ACES, access_token)).status, 200);
  assert.equal((await revoke(CLAUDE.id)).status, 200);
  await assertSignInRequired(await callTool(ACES, access_token));
  await assertRefused(await refresh(refresh_token), 'invalid_grant');
});

test('disconnected by the owner on the connected assistants page', async () => {
  await db.mcpConnection.deleteMany();
  const { access_token } = await connect();
  const cookie = await login(people.owner);
  const page = await request(`${ON}/oauth/connections/`, { headers: { cookie } });
  const value = hiddenValue(await page.text());
  assert.equal((await submit('disconnect', await login(people.admin), { request: value })).status, 403);
  assert.equal((await submit('disconnect', cookie, { request: value }, { origin: 'https://evil.test' })).status, 403);
  assert.equal((await callTool(ACES, access_token)).status, 200);
  assert.equal((await submit('disconnect', cookie, { request: value })).status, 303);
  await assertSignInRequired(await callTool(ACES, access_token));
});

test("another league's token", async () => {
  const { access_token } = await connect();
  await assertSignInRequired(await callTool(KINGS, access_token));
  const kings = await connect(people.kingsOwner, { resource: KINGS }, 'kings');
  await assertSignInRequired(await callTool(ACES, kings.access_token));
  assert.equal((await callTool(KINGS, kings.access_token)).status, 200);
});

test('a code cannot be exchanged for a different league', async () => {
  const { verifier, challenge } = newPkce();
  const callback = await approve(await login(people.owner), challenge);
  await assertRefused(
    await exchange(callback.searchParams.get('code'), verifier, { resource: KINGS }),
    'invalid_target'
  );
});

test('anyone who is not an owner in that league sees no Allow button', async () => {
  for (const who of [people.admin, people.player, people.kingsOwner, people.outsider]) {
    const cookie = await login(who, who.league_id === 1 ? 'aces' : 'kings');
    const page = await request(authorizeUrl(newPkce().challenge), { headers: { cookie } });
    const html = await page.text();
    assert.match(html, /Owner account needed/, who.uid);
    assert.equal(hiddenValue(html), undefined, who.uid);
  }
});

test('an owner whose role is removed loses access, and must reconnect if it returns', async () => {
  const { access_token, refresh_token } = await connect();
  const cookie = await login(people.owner);
  const { challenge } = newPkce();
  const html = await (await request(authorizeUrl(challenge), { headers: { cookie } })).text();
  const where = { unique_member: { league_id: 1, player_uid: 'u-owner' } };

  await db.league_roles.update({ where, data: { role: 'admin' } });
  try {
    await assertSignInRequired(await callTool(ACES, access_token));
    await assertRefused(await refresh(refresh_token), 'invalid_grant');
    // Even with the Allow button already on screen
    const response = await submit('approve', cookie, { request: hiddenValue(html), decision: 'allow' });
    assert.match(response.headers.get('location'), /error=access_denied/);
  } finally {
    await db.league_roles.update({ where, data: { role: 'owner' } });
  }
  await assertSignInRequired(await callTool(ACES, access_token));
});

test('role removed between approval and the code exchange', async () => {
  const { verifier, challenge } = newPkce();
  const callback = await approve(await login(people.owner), challenge);
  const where = { unique_member: { league_id: 1, player_uid: 'u-owner' } };
  await db.league_roles.delete({ where });
  try {
    await assertRefused(await exchange(callback.searchParams.get('code'), verifier), 'invalid_grant');
  } finally {
    await db.league_roles.create({ data: { league_id: 1, player_uid: 'u-owner', role: 'owner' } });
  }
});

test('a reused code is refused and ends the connection it created', async () => {
  const { verifier, challenge } = newPkce();
  const code = (await approve(await login(people.owner), challenge)).searchParams.get('code');
  const { access_token } = await (await exchange(code, verifier)).json();
  assert.equal((await callTool(ACES, access_token)).status, 200);
  await assertRefused(await exchange(code, verifier), 'invalid_grant');
  await assertSignInRequired(await callTool(ACES, access_token));
});

test('an expired code, another client, or another return address', async () => {
  const cookie = await login(people.owner);
  const newCode = async () => {
    const { verifier, challenge } = newPkce();
    return [(await approve(cookie, challenge)).searchParams.get('code'), verifier];
  };
  const [late, lateVerifier] = await newCode();
  await db.mcpConnection.updateMany({
    where: { code_used_at: null },
    data: { code_expires_at: new Date(Date.now() - 1000) },
  });
  await assertRefused(await exchange(late, lateVerifier), 'invalid_grant');
  await assertRefused(await exchange(...(await newCode()), { client_id: CHATGPT.id }), 'invalid_grant');
  const moved = await exchange(...(await newCode()), { redirect_uri: CHATGPT.redirect });
  assert.equal(moved.status, 400);
});

test('a wrong or missing PKCE verifier, which also burns the code', async () => {
  const cookie = await login(people.owner);
  const { verifier, challenge } = newPkce();
  const code = (await approve(cookie, challenge)).searchParams.get('code');
  await assertRefused(await exchange(code, newPkce().verifier), 'invalid_grant');
  await assertRefused(await exchange(code, verifier), 'invalid_grant');

  const second = (await approve(cookie, newPkce().challenge)).searchParams.get('code');
  const response = await tokenRequest({
    grant_type: 'authorization_code',
    code: second,
    client_id: CLAUDE.id,
    redirect_uri: CLAUDE.redirect,
  });
  assert.equal(response.status, 400);
});

test('requests without S256 PKCE, or for an unknown league, go back with an error', async () => {
  const cookie = await login(people.owner);
  for (const [overrides, error] of [
    [{ code_challenge: undefined }, 'invalid_request'],
    [{ code_challenge_method: 'plain' }, 'invalid_request'],
    [{ response_type: 'token' }, 'unsupported_response_type'],
    [{ scope: 'league:admin' }, 'invalid_scope'],
    [{ resource: '' }, 'invalid_target'],
    [{ resource: `${ON}/api/mcp/queens` }, 'invalid_target'],
    [{ resource: 'https://evil.test/api/mcp/aces' }, 'invalid_target'],
  ]) {
    const response = await request(authorizeUrl(newPkce().challenge, overrides), { headers: { cookie } });
    const location = new URL(response.headers.get('location'));
    assert.equal(location.origin + location.pathname, CLAUDE.redirect);
    assert.equal(location.searchParams.get('error'), error);
    assert.equal(location.searchParams.get('iss'), ON);
    assert.equal(location.searchParams.get('state'), 'state +/=&?');
  }
});

test('unregistered return addresses and unknown assistants are never redirected to', async () => {
  const cookie = await login(people.owner);
  for (const overrides of [
    { redirect_uri: 'https://evil.test/callback' },
    { redirect_uri: `${CLAUDE.redirect}/` },
    { redirect_uri: `${CLAUDE.redirect}?x=1` },
    { redirect_uri: CHATGPT.redirect },
    { redirect_uri: undefined },
    { client_id: 'https://evil.test/oauth/client.json' },
    { client_id: 'https://claude.ai.evil.test/oauth/client' },
    { client_id: 'https://claude.ai/oauth/../redirect' },
    { client_id: undefined },
    // Claude Code returns to localhost, so it is deliberately not accepted
    {
      client_id: 'https://claude.ai/oauth/claude-code-client-metadata',
      redirect_uri: 'http://localhost/callback',
    },
  ]) {
    const response = await request(authorizeUrl(newPkce().challenge, overrides), { headers: { cookie } });
    assert.equal(response.status, 200, JSON.stringify(overrides));
    assert.match(await response.text(), /Can&#x27;t connect/);
  }
});

test('forged, altered or borrowed approvals', async () => {
  const cookie = await login(people.owner);
  const page = await request(authorizeUrl(newPkce().challenge), { headers: { cookie } });
  const value = hiddenValue(await page.text());
  const allow = { request: value, decision: 'allow' };

  assert.equal((await submit('approve', cookie, allow, { origin: 'https://evil.test' })).status, 403);
  assert.equal((await submit('approve', cookie, allow, {})).status, 403);
  assert.equal((await submit('approve', cookie, { decision: 'allow' })).status, 403);
  assert.equal((await submit('approve', '', allow)).status, 403);
  assert.equal((await submit('approve', await login(people.admin), allow)).status, 403);

  const [payload, signature] = value.split('.');
  const data = JSON.parse(Buffer.from(payload, 'base64url'));
  data.data.leagueId = 2;
  const altered = `${Buffer.from(JSON.stringify(data)).toString('base64url')}.${signature}`;
  assert.equal((await submit('approve', cookie, { ...allow, request: altered })).status, 403);

  const cancelled = await submit('approve', cookie, { request: value, decision: 'cancel' });
  assert.match(cancelled.headers.get('location'), /error=access_denied/);
});

test('signed-out owners go to their league login and come back', async () => {
  const url = authorizeUrl(newPkce().challenge);
  const response = await request(url);
  const location = new URL(response.headers.get('location'), ON);
  assert.equal(location.origin, ON);
  assert.equal(location.pathname, '/l/aces/login/');
  assert.equal(new URL(location.searchParams.get('callbackUrl'), ON).href, url);
});

test('rate limits and unexpected websites', async () => {
  const headers = { 'cf-connecting-ip': 'same-visitor', 'content-type': 'application/x-www-form-urlencoded' };
  let last;
  for (let i = 0; i < 61; i++) last = await request(`${ON}/api/oauth/token/`, { method: 'POST', headers });
  assert.equal(last.status, 429);

  const { access_token } = await connect();
  assert.equal((await callTool(ACES, access_token, { origin: 'https://evil.test' })).status, 403);
  assert.equal((await callTool(ACES, access_token, { origin: 'https://claude.ai' })).status, 200);
  for (let i = 0; i < 61; i++) last = await callTool(ACES, access_token);
  assert.equal(last.status, 429);
});

test('switched off: every address is a 404', async () => {
  const cookie = await login(people.owner);
  for (const [method, address] of [
    ['GET', '/.well-known/oauth-authorization-server'],
    ['GET', '/.well-known/oauth-protected-resource/api/mcp/aces'],
    ['POST', '/api/mcp/aces'],
    ['GET', '/api/mcp/aces'],
    ['POST', '/api/oauth/token/'],
    ['POST', '/api/oauth/revoke/'],
    ['POST', '/api/oauth/approve/'],
    ['POST', '/api/oauth/disconnect/'],
    ['GET', '/oauth/authorize/'],
    ['GET', '/oauth/connections/'],
  ]) {
    const response = await request(OFF + address, { method, headers: { cookie } });
    assert.equal(response.status, 404, `${method} ${address}`);
  }
  // A league that isn't listed looks exactly the same while the feature is on
  assert.equal((await callTool(`${ON}/api/mcp/queens`)).status, 404);
  assert.equal((await callTool(`${ON}/api/mcp/no-such-league`)).status, 404);
  assert.equal((await request(`${ON}/.well-known/oauth-protected-resource/api/mcp/queens`)).status, 404);
});
