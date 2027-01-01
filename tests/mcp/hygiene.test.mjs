// The cleanup report (run_hygiene_checks): what each check finds and ignores.
//
//   npm run build && npm run build:server && npm run test:mcp
//
// Starts the built site with a throwaway database. Dates are relative to today in
// the league's time zone, so the tests do not age. Signing in is tested in
// sign-in.test.mjs; here connections are created directly in the database.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { rmSync } from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { createTestDatabase } from './database.mjs';

const ON = 'http://localhost:3111';
const OFF = 'http://localhost:3112';
const root = path.resolve(import.meta.dirname, '../..');
const TIMEZONE = 'America/Chicago';
const CHECKS = [
  'missing_season_tags',
  'wrong_season_tags',
  'season_calendar_gaps',
  'season_ending_soon',
  'stuck_tournaments',
  'incomplete_results',
  'venue_data',
  'unused_bonus_triggers',
  'duplicate_players',
];

let db, dir;
let serverLog = '';
const servers = [];
const tokens = {};

// ---------------------------------------------------------------- dates

const DAY = 24 * 60 * 60 * 1000;
const today = new Date(
  `${new Intl.DateTimeFormat('en-CA', { timeZone: TIMEZONE }).format(new Date())}T00:00:00Z`
);
/** A date `n` days from today, as stored. */
const d = (n) => new Date(today.getTime() + n * DAY);
const iso = (n) => d(n).toISOString().slice(0, 10);

// ---------------------------------------------------------------- the leagues

async function addData() {
  const settings = (extra) => JSON.stringify({ timezone: TIMEZONE, ...extra });
  await db.leagues.createMany({
    data: [
      { id: 1, name: 'Aces League', slug: 'aces', league_settings: settings({ bonusPointsEnabled: true }) },
      { id: 2, name: 'Kings League', slug: 'kings', league_settings: settings({ bonusPointsEnabled: false }) },
      { id: 4, name: 'Empty League', slug: 'empty', league_settings: settings({ bonusPointsEnabled: true }) },
    ],
  });
  // Names, nicknames and photos may be shown. Anything marked SECRET never may.
  const player = (id, league_id, first_name, last_name = null, extra = {}) => ({
    id,
    uid: `u-${id}`,
    league_id,
    first_name,
    last_name,
    email: `secret${id}@example.test`,
    phone_number: '555-SECRET',
    sms_opt_in: true,
    password_hash: 'SECRET-hash',
    birthday: '99-99',
    favorite_hand: 'SECRET hand',
    ...extra,
  });
  await db.players_v2.createMany({
    data: [
      player(1, 1, 'Olive', 'Owner', { uid: 'u-owner' }),
      player(2, 1, 'Adam', 'Admin', { uid: 'u-admin' }),
      player(3, 2, 'Kenny', 'Crown', { uid: 'u-kings' }),
      player(4, 4, 'Emma', 'Empty', { uid: 'u-empty' }),
      player(5, 1, 'Pat', 'Alpha'), // 5-7 play the games below
      player(6, 1, 'Quinn', 'Beta'),
      player(7, 1, 'Ray', 'Gamma'),
      // Look-alikes the duplicate check must find
      player(10, 1, 'José', 'García', { photo_url: '/api/uploads/avatars/p10.webp?t=1' }),
      player(11, 1, 'jose', ' GARCIA ', { photo_url: 'javascript:alert(1)' }), // same name; no games
      player(12, 1, 'Michael', 'Stone'),
      player(13, 1, 'Mike', 'Stone', { nickname: 'Mikey' }), // common nickname
      player(18, 1, 'Daniel', 'Rivers'),
      player(19, 1, 'Dan', null, { nickname: 'Daniel Rivers' }), // nickname is the other's name
      player(20, 1, 'Kim'),
      player(21, 1, 'kim'), // first name only, both
      player(22, 1, 'Christopher', 'Langford'),
      player(23, 1, 'Christopher', 'Lanford'), // one letter apart
      // Similar names of different people: ignored
      player(14, 1, 'Tom', 'Stone'),
      player(15, 1, 'Tim', 'Stone'), // too short to call a typo
      player(16, 1, 'Sam', 'Lee'),
      player(17, 1, 'Sam', 'Lee'), // same name, but played in the same game
      // Fillers for paging, with no look-alikes among them
      ...Array.from({ length: 30 }, (_, i) =>
        player(100 + i, 1, `Filler${String.fromCharCode(97 + Math.floor(i / 26), 97 + (i % 26))}`)
      ),
      // Another league, with the same name as an Aces player
      player(30, 2, 'Michael', 'Stone'),
      player(31, 2, 'Zed', 'Otherleague'),
    ],
  });
  await db.league_roles.createMany({
    data: [
      { league_id: 1, player_uid: 'u-owner', role: 'owner' },
      { league_id: 1, player_uid: 'u-admin', role: 'admin' },
      { league_id: 2, player_uid: 'u-kings', role: 'owner' },
      { league_id: 4, player_uid: 'u-empty', role: 'owner' },
    ],
  });

  const old = d(-200);
  const here = { latitude: 33.7, longitude: -84.4 };
  await db.venues.createMany({
    data: [
      { id: 1, league_id: 1, name: 'Aces Bar', created: old, address: 'PRIVATE street', ...here },
      { id: 2, league_id: 1, name: 'Aces Old Pub', is_active: false, created: old }, // inactive: ignored
      { id: 3, league_id: 1, name: 'Aces Quiet', created: old, ...here }, // last game 100 days ago
      { id: 4, league_id: 1, name: 'Aces New', created: d(-5), ...here }, // too new to be quiet
      { id: 5, league_id: 1, name: 'Aces No Location', created: d(-5) }, // no weather
      { id: 6, league_id: 1, name: 'Aces Upcoming', created: old, ...here }, // has a game coming up
      { id: 7, league_id: 1, name: 'bonus', created: old }, // the old pseudo-venue: ignored
      { id: 10, league_id: 2, name: 'Kings Hall', created: old, ...here },
    ],
  });

  const season = (id, league_id, name, period_type, from, to, is_active = true) => ({
    id, league_id, name, period_type, start_date: d(from), end_date: d(to), is_active,
  });
  await db.competition_periods.createMany({
    data: [
      season(1, 1, 'Aces Quarter', 'quarterly', -60, 40),
      season(2, 1, 'Aces Month', 'monthly', -10, 10), // ends soon, nothing after it
      season(3, 1, 'Aces Cup', 'cup', -30, 20), // ends in 20 days: a gap, not "ending soon"
      season(4, 1, 'Aces Spring', 'season', -100, 100),
      season(5, 1, 'Aces Summer', 'season', 50, 200), // overlaps Aces Spring
      season(6, 1, 'Aces Old Spring', 'season', -100, 100, false), // inactive: no overlap
      season(7, 1, 'Aces Week 1', 'weekly', 0, 7), // ends soon, but the next one exists
      season(8, 1, 'Aces Week 2', 'weekly', 8, 34),
      season(9, 1, 'Aces Annual', 'annual', -800, -435, false), // a type no longer used
      season(20, 2, 'Kings Month', 'monthly', -10, 40),
    ],
  });

  const game = (id, date, venue_id = 1, extra = {}) => ({
    id, uid: `g-${id}`, league_id: 1, venue_id, date: d(date), director: 'PRIVATE director', ...extra,
  });
  await db.games.createMany({
    data: [
      game(1, -5, 1, { title: 'Aces Clean Game' }),
      game(2, -3), // missing only its monthly season
      game(3, -20), // missing the cup and season seasons; shared places
      game(4, -70), // tagged to a quarter that starts later; a player without a place
      game(5, -4), // tagged to a season of another league; places skip a number
      game(6, -400), // old game with shared places: not checked
      game(7, -2, 7), // at the "bonus" venue with no players: ignored
      game(8, -1), // no players
      game(9, -100, 3), // the quiet venue's last game
      game(30, -200), // the two Sam Lees played here
      { id: 20, uid: 'g-20', league_id: 2, venue_id: 10, date: d(-2) }, // Kings: missing its month
    ],
  });
  const covering = { 1: [1, 2, 3, 4], 2: [1, 3, 4], 3: [1], 4: [1, 4], 5: [1, 2, 3, 4, 20], 7: [1, 2, 3, 4], 8: [1, 2, 3, 4], 9: [4] };
  await db.game_periods.createMany({
    data: Object.entries(covering).flatMap(([game_id, periods]) =>
      periods.map((period_id) => ({ game_id: Number(game_id), period_id }))
    ),
  });

  const places = { 1: [1, 2, 3], 2: [1, 2], 3: [1, 2, 2], 4: [1, null], 5: [1, 2, 4], 6: [1, 1], 9: [1, 2], 20: [1] };
  await db.appearances.createMany({
    data: Object.entries(places).flatMap(([game_id, list]) =>
      list.map((placement, i) => ({ game_id: Number(game_id), player_id: game_id === '20' ? 3 : 5 + i, placement }))
    ),
  });
  await db.appearances.createMany({
    data: [
      { game_id: 9, player_id: 10, placement: 3 },
      { game_id: 30, player_id: 16, placement: 1 },
      { game_id: 30, player_id: 17, placement: 2 },
    ],
  });
  await db.badge.createMany({
    data: [
      { badge_id: 'b-aces', league: 1, short_description: 'Aces Badge', criteria: 'x', rarity: 1 },
      { badge_id: 'b-all', league: 0, short_description: 'Everyone Badge', criteria: 'x', rarity: 1 },
      { badge_id: 'b-kings', league: 2, short_description: 'Kings Badge', criteria: 'x', rarity: 1 },
    ],
  });
  await db.playerBadge.createMany({
    data: [
      { player_uid: 'u-10', badge_id: 'b-aces', earned_at: d(-50), description: 'SECRET award note' },
      { player_uid: 'u-10', badge_id: 'b-all', earned_at: d(-40) },
      { player_uid: 'u-10', badge_id: 'b-kings', earned_at: d(-30) }, // another league's badge
      { player_uid: 'u-30', badge_id: 'b-kings', earned_at: d(-30) },
    ],
  });

  const draft = (id, date, extra) => ({
    id, league_id: 1, tournament_date: d(date), director_name: 'PRIVATE director', venue: 'Aces Bar', venue_id: 1, game_started: false, ...extra,
  });
  await db.tournamentDraft.createMany({
    data: [
      draft(1, -5, { title: 'Aces Stuck Night' }), // never finalized
      draft(2, -1), // only yesterday: not stuck yet
      draft(3, -10, { status: 'finalized' }), // the old status: stuck
      draft(4, -5, { status: 'integrated', game_uid: 'g-1' }),
      draft(5, -8, { status: 'integrated', game_uid: 'no-such-game' }), // its game is missing
      draft(6, 3, { venue: 'Typed Tavern', venue_id: null }), // typed venue
      draft(7, 3, { venue: 'Aces Upcoming', venue_id: 6 }),
      { id: 20, league_id: 2, tournament_date: d(-2), director_name: 'x', venue: 'Kings Hall', venue_id: 10, game_started: false, status: 'integrated', game_uid: 'g-20' },
    ],
  });
  await db.tournamentDraftPlayer.create({
    data: { tournament_draft_id: 1, player_name: 'PRIVATE Draft Player', t_assign: 1 },
  });

  await db.bonus_trigger_types.createMany({
    data: [
      { id: 1, league_id: null, name: 'Bounty Chip', points: 5, created_at: old }, // never used by Aces
      { id: 2, league_id: 1, name: 'Aces Royal Flush', points: 25, created_at: old }, // used
      { id: 3, league_id: 1, name: 'Aces Quads', points: 10, created_at: old }, // never used
      { id: 4, league_id: 1, name: 'Aces Brand New', points: 1, created_at: d(-3) }, // too new
      { id: 5, league_id: 1, name: 'Aces Retired', points: 1, is_active: false, created_at: old },
      { id: 6, league_id: 2, name: 'Kings Quads', points: 3, created_at: old },
    ],
  });
  await db.game_trigger_awards.create({
    data: { game_id: 1, player_uid: 'u-5', trigger_type_id: 2, total_points: 25 },
  });
}

/** An approved connection with an access token, as the sign-in would leave it. */
async function connect(player_uid, league_id, scope = 'league:write/10') {
  const token = `obl_at_${randomBytes(32).toString('base64url')}`;
  const hash = (secret) => createHash('sha256').update(secret).digest('hex');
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
  return token;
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
      ...(enabledLeagues && { MCP_ENABLED_LEAGUES: enabledLeagues }),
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

before(async () => {
  ({ dir, db } = await createTestDatabase());
  await addData();
  tokens.aces = await connect('u-owner', 1);
  tokens.kings = await connect('u-kings', 2);
  tokens.empty = await connect('u-empty', 4);
  tokens.admin = await connect('u-admin', 1);
  tokens.older = await connect('u-owner', 1, 'league:read/4');
  await Promise.all([startServer(ON, 'aces,kings,empty'), startServer(OFF, undefined)]);
});

after(async () => {
  for (const server of servers) server.kill();
  await db?.$disconnect();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

// ---------------------------------------------------------------- helpers

const call = (slug, token, args = {}, origin = ON, name = 'run_hygiene_checks') =>
  fetch(`${origin}/api/mcp/${slug}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'cf-connecting-ip': `test-${randomBytes(6).toString('hex')}`,
      ...(token && { authorization: `Bearer ${token}` }),
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name, arguments: args },
    }),
  });

const answer = async (response) => JSON.parse((await response.text()).replace(/^[^{]*/, ''));

async function report(slug = 'aces', args = {}, name = 'run_hygiene_checks') {
  const response = await call(slug, tokens[slug], args, ON, name);
  assert.equal(response.status, 200);
  const { result } = await answer(response);
  assert.ok(!result.isError, JSON.stringify(result));
  return result.structuredContent;
}

const players = (slug, args) => report(slug, args, 'find_players');

/** Every field that must never reach an assistant. */
const SECRETS = ['SECRET', '@', '555', '99-99', 'sms', 'email', 'phone', 'password', 'birthday'];
const assertNoSecrets = (value, label) => {
  const text = JSON.stringify(value);
  for (const secret of SECRETS) assert.ok(!text.toLowerCase().includes(secret.toLowerCase()), `${label} contains ${secret}`);
};

const byCheck = (r) => Object.fromEntries(r.checks.map((c) => [c.check, c]));

// ---------------------------------------------------------------- the checks

test('the report runs every check and says it changes nothing', async () => {
  const r = await report();
  assert.deepEqual(r.checks.map((c) => c.check), CHECKS);
  assert.equal(r.checkedOn, iso(0));
  assert.equal(r.timezone, TIMEZONE);
  assert.match(r.howToFix, /only reads.*only after the owner confirms/);
  assert.equal(r.notChecked, undefined);
  for (const c of r.checks) {
    assert.ok(c.title && c.whatItLooksFor, c.check);
    if (c.status === 'found') {
      assert.ok(['medium', 'low'].includes(c.severity), c.check);
      assert.ok(c.examples.length > 0 && c.examples.length <= 10, c.check);
      assert.ok(c.suggestedFix.length > 20, c.check);
      assert.match(c.adminPage.url, new RegExp(`^${ON}/l/aces/admin/[\\w-]+/$`), c.check);
    }
  }
  assert.equal(r.summary.withFindings, r.checks.filter((c) => c.status === 'found').length);
});

test('games missing a season', async () => {
  const c = byCheck(await report()).missing_season_tags;
  assert.equal(c.severity, 'medium'); // every ranking, also the monthly one, counts by season
  assert.deepEqual(c.examples.map((e) => e.gameId), [2, 3]);
  const [two, three] = c.examples;
  assert.deepEqual(two.missingSeasons.map((s) => s.name), ['Aces Month']);
  assert.deepEqual(three.missingSeasons.map((s) => s.name).sort(), ['Aces Cup', 'Aces Spring']);
  assert.deepEqual(Object.keys(two).sort(), ['date', 'gameId', 'missingSeasons', 'venue']);
  assert.equal(two.date, iso(-3));
  assert.equal(two.venue, 'Aces Bar');
  assert.equal(c.adminPage.name, 'Tournaments');
});

test('games in the wrong season, including one of another league', async () => {
  const c = byCheck(await report()).wrong_season_tags;
  assert.equal(c.count, 2);
  const byGame = Object.fromEntries(c.examples.map((e) => [e.gameId, e]));
  assert.deepEqual(byGame[4].wrongSeasons.map((s) => s.name), ['Aces Quarter']);
  assert.deepEqual(byGame[5].wrongSeasons, [{ name: 'a season of another league' }]);
});

test('gaps and overlaps in the season calendar', async () => {
  const c = byCheck(await report()).season_calendar_gaps;
  assert.deepEqual(c.examples, [
    { kind: 'gap', type: 'cup', from: iso(21) },
    {
      kind: 'overlap',
      type: 'season',
      seasons: [
        { id: 4, name: 'Aces Spring', type: 'season', startDate: iso(-100), endDate: iso(100) },
        { id: 5, name: 'Aces Summer', type: 'season', startDate: iso(50), endDate: iso(200) },
      ],
    },
  ]);
  // The month that simply ends is reported once, under season_ending_soon
});

test('seasons ending soon with nothing after them', async () => {
  const c = byCheck(await report()).season_ending_soon;
  assert.deepEqual(c.examples, [
    { id: 2, name: 'Aces Month', type: 'monthly', startDate: iso(-10), endDate: iso(10), daysLeft: 10 },
  ]);
});

test('unfinished tournaments', async () => {
  const c = byCheck(await report()).stuck_tournaments;
  assert.deepEqual(
    c.examples.map((e) => [e.tournamentId, e.status, e.problem.split('.')[0]]),
    [
      [5, 'integrated', 'Marked as finalized, but its game is missing'],
      [1, 'in progress', 'Never finalized'],
      [3, 'finalized', 'Never finalized'],
    ]
  );
  assert.deepEqual(c.examples[1], {
    tournamentId: 1,
    date: iso(-5),
    venue: 'Aces Bar',
    status: 'in progress',
    title: 'Aces Stuck Night',
    problem: 'Never finalized',
  });
  assert.equal(c.adminPage.name, 'Tournament Entry');
});

test('incomplete results in the last 12 months only', async () => {
  const c = byCheck(await report()).incomplete_results;
  assert.equal(c.severity, 'medium');
  assert.deepEqual(
    c.examples.map((e) => [e.gameId, e.problem]),
    [
      [8, 'No players recorded'],
      [5, '3 players, but places run from 1 to 4'],
      [3, 'Shared places: 2'],
      [4, '1 of 2 players have no place'],
    ]
  );
});

test('venue data', async () => {
  const c = byCheck(await report()).venue_data;
  assert.equal(c.severity, 'medium'); // a tournament cannot be finalized
  assert.deepEqual(
    c.examples.map((e) => [e.kind, e.venue]),
    [
      ['typed venue', 'Typed Tavern'],
      ['quiet venue', 'Aces Quiet'],
      ['no location', 'Aces No Location'],
    ]
  );
  assert.equal(c.examples[1].lastGame, iso(-100));
});

test('findings an owner dismissed are only counted', async () => {
  const before = await report();
  assert.equal(before.summary.dismissed, undefined);
  const dismiss = (league_id, check_name, item_key) =>
    db.mcpCleanupDismissal.create({ data: { league_id, check_name, item_key, dismissed_by: 'u-owner' } });
  try {
    await dismiss(1, 'venue_data', 'draft:6:typed-venue');
    await dismiss(1, 'season_ending_soon', `season:2:${iso(10)}`);
    await dismiss(1, 'season_calendar_gaps', 'gap:cup:3:none');
    await dismiss(1, 'stuck_tournaments', 'draft:5:open'); // it had another problem then: shows again
    await dismiss(2, 'stuck_tournaments', 'draft:1:open'); // another league's
    const r = await report();
    const c = byCheck(r);
    assert.deepEqual([c.venue_data.count, c.venue_data.dismissed, c.venue_data.severity], [2, 1, 'low']);
    assert.ok(!c.venue_data.examples.some((e) => e.kind === 'typed venue'));
    assert.deepEqual([c.season_ending_soon.status, c.season_ending_soon.count, c.season_ending_soon.dismissed], ['ok', 0, 1]);
    assert.deepEqual(c.season_calendar_gaps.examples.map((e) => e.kind), ['overlap']);
    assert.deepEqual(c.stuck_tournaments, byCheck(before).stuck_tournaments);
    assert.equal(r.summary.dismissed, 3);
    assert.match(r.aboutDismissed, /dashboard/);
  } finally {
    await db.mcpCleanupDismissal.deleteMany();
  }
});

test('bonus triggers never used, only while bonus triggers are on', async () => {
  const aces = byCheck(await report()).unused_bonus_triggers;
  assert.deepEqual(
    aces.examples.map((e) => [e.name, e.providedBy]),
    [
      ['Aces Quads', 'this league'],
      ['Bounty Chip', 'Open Bar League'],
    ]
  );
  const kings = byCheck(await report('kings')).unused_bonus_triggers;
  assert.equal(kings.status, 'ok');
  assert.match(kings.note, /switched off/);
});

test('players who may be the same person', async () => {
  const c = byCheck(await report()).duplicate_players;
  assert.equal(c.severity, 'low');
  assert.equal(c.adminPage.name, 'Members');
  assert.match(c.suggestedFix, /propose_player_merge.*exact pair.*undone for 30 days/);
  const pairs = c.examples.map((e) => e.players.map((p) => p.uid));
  // Strongest reason first; Tom/Tim Stone, the two Sam Lees and the other league's Michael Stone are not here
  assert.deepEqual(pairs, [
    ['u-10', 'u-11'],
    ['u-18', 'u-19'],
    ['u-12', 'u-13'],
    ['u-22', 'u-23'],
    ['u-20', 'u-21'],
  ]);
  assert.equal(c.count, 5);
  assert.match(c.examples[0].reason, /capitals, spaces, accents/);
  assert.match(c.examples[2].reason, /common nickname/);
  assert.deepEqual(c.examples[0].players, [
    {
      uid: 'u-10',
      name: 'José García',
      nickname: null,
      photoUrl: `${ON}/api/uploads/avatars/p10.webp?t=1`,
      games: 1,
      firstGame: iso(-100),
      lastGame: iso(-100),
    },
    { uid: 'u-11', name: 'jose GARCIA', nickname: null, photoUrl: null, games: 0, firstGame: null, lastGame: null },
  ]);
});

test('find_players: names, nicknames, photos and badges, nothing private', async () => {
  const found = await players('aces', { name: 'JOSE' });
  assert.deepEqual(found.items.map((p) => p.uid), ['u-10', 'u-11']); // accents and case ignored
  const awardIds = found.items[0].badges.map((b) => b.awardId);
  assert.ok(awardIds.every(Number.isInteger) && new Set(awardIds).size === 2);
  assert.deepEqual(found.items[0], {
    uid: 'u-10',
    name: 'José García',
    nickname: null,
    photoUrl: `${ON}/api/uploads/avatars/p10.webp?t=1`,
    badges: [
      { awardId: awardIds[0], name: 'Aces Badge', earnedOn: iso(-50) },
      { awardId: awardIds[1], name: 'Everyone Badge', earnedOn: iso(-40) },
    ],
  });
  assert.equal(found.items[1].photoUrl, null); // not a site photo: left out
  assert.deepEqual((await players('aces', { name: 'mikey' })).items.map((p) => p.uid), ['u-13']);
  assert.deepEqual((await players('aces', { name: 'garc' })).items.map((p) => p.uid), ['u-10', 'u-11']);
  assert.deepEqual((await players('aces', { name: 'daniel rivers' })).items.map((p) => p.uid).sort(), ['u-18', 'u-19']);
  assert.deepEqual((await players('aces', { name: 'stone' })).items.map((p) => p.uid).sort(), ['u-12', 'u-13', 'u-14', 'u-15']);
  assert.deepEqual(await players('aces', { name: 'Otherleague' }), {
    search: 'Otherleague',
    total: 0,
    items: [],
    adminPage: { name: 'Members', url: `${ON}/l/aces/admin/members/` },
  });
});

test('find_players: everyone in pages, and only this league', async () => {
  const first = await players('aces', {});
  assert.equal(first.total, 49);
  assert.equal(first.items.length, 25);
  assert.equal(first.nextOffset, 25);
  const second = await players('aces', { offset: 25 });
  assert.equal(second.items.length, 24);
  assert.equal(second.nextOffset, undefined);
  const uids = [...first.items, ...second.items].map((p) => p.uid);
  assert.equal(new Set(uids).size, 49);
  assert.ok(!uids.includes('u-30') && !uids.includes('u-kings'));
  for (const page of [first, second]) {
    assertNoSecrets(page, 'find_players');
    assert.ok(!/Kings Badge|Otherleague|Crown/.test(JSON.stringify(page)));
  }
  const kings = await players('kings', {});
  assert.deepEqual(kings.items.map((p) => p.uid).sort(), ['u-30', 'u-31', 'u-kings']);
  assert.deepEqual(kings.items.find((p) => p.uid === 'u-30').badges.map((b) => b.name), ['Kings Badge']);
  assert.deepEqual((await players('empty', {})).items.map((p) => p.name), ['Emma Empty']);
});

test('find_players: bad input is refused', async () => {
  for (const args of [{ name: '' }, { name: '   ' }, { name: 'x'.repeat(101) }, { offset: -1 }, { name: 5 }]) {
    const { result, error } = await answer(await call('aces', tokens.aces, args, ON, 'find_players'));
    assert.ok(error || result.isError, JSON.stringify(args));
  }
});

// ---------------------------------------------------------------- boundaries

test('one league never sees another', async () => {
  const kings = await report('kings');
  const found = kings.checks.filter((c) => c.status === 'found').map((c) => c.check);
  assert.deepEqual(found, ['missing_season_tags']);
  assert.deepEqual(byCheck(kings).missing_season_tags.examples.map((e) => e.gameId), [20]);
  assert.ok(!/\baces\b/i.test(JSON.stringify(kings)));
  const aces = JSON.stringify(await report('aces'));
  assert.ok(!/\bkings\b|Otherleague|Crown|u-30\b/i.test(aces));
});

test('no contact details or other private fields in the report', async () => {
  for (const slug of ['aces', 'kings', 'empty']) {
    const r = await report(slug);
    assert.ok(JSON.stringify(r).length < 20_000, slug);
    assertNoSecrets(r, slug);
  }
});

test('an empty league', async () => {
  const r = await report('empty');
  assert.deepEqual(r.summary, { checksRun: 9, withFindings: 0, medium: 0, low: 0 });
  for (const c of r.checks) assert.deepEqual([c.status, c.count], ['ok', 0], c.check);
});

test('some checks only, and unknown names refused', async () => {
  const r = await report('aces', { checks: ['venue_data', 'season_ending_soon'] });
  assert.deepEqual(r.checks.map((c) => c.check), ['season_ending_soon', 'venue_data']);

  for (const args of [{ checks: ['badges_never_awarded'] }, { checks: [] }, { checks: 'venue_data' }, { checks: ['__proto__'] }]) {
    const { result, error } = await answer(await call('aces', tokens.aces, args));
    assert.ok(error || result.isError, JSON.stringify(args));
    assert.match(error?.message ?? result.content[0].text, /checks/);
  }
});

test('admins who are not owners, and other leagues, are refused', async () => {
  assert.equal((await call('aces', tokens.admin)).status, 401);
  assert.equal((await call('aces', tokens.kings)).status, 401);
  assert.equal((await call('aces')).status, 401);
});

test('a connection approved before players were shared must be approved again', async () => {
  assert.equal((await call('aces', tokens.older)).status, 401);
  assert.equal((await call('aces', tokens.older, {}, ON, 'find_players')).status, 401);
});

test('switched off: a 404', async () => {
  assert.equal((await call('aces', tokens.aces, {}, OFF)).status, 404);
  assert.equal((await call('queens', tokens.aces)).status, 404);
});
