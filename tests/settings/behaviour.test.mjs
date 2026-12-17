// League settings do what their label says, checked against the running site.
//
//   npm run build && npm run build:server && npx tsx --test tests/settings/behaviour.test.mjs
//
// Starts the built site on this computer with a throwaway database and made-up
// leagues. SQLite lacks some MySQL functions, so a message that is allowed still
// fails when it is stored; what counts here is whether the site refuses it.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { rmSync } from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import bcrypt from 'bcryptjs';
import { groupPeriodsByType } from '../../lib/period-types.ts';
import { weatherLocation } from '../../lib/weather-location.mjs';
import { createTestDatabase } from '../mcp/database.mjs';

const ORIGIN = 'http://localhost:3110';
const root = path.resolve(import.meta.dirname, '../..');

// "on" has every switch on, "off" has them off, "old" has settings saved long ago
const LEAGUES = {
  on: { id: 1, settings: { badgesEnabled: true, smsEnabled: true } },
  off: {
    id: 2,
    settings: { badgesEnabled: false, smsEnabled: false, gameDefaults: { allowChat: false } },
  },
  old: {
    id: 3,
    settings: {
      enabledBadgeIds: ['b-all'],
      tvScreenSettings: { tdChatRotationSeconds: 40, featuredRotationSeconds: 50 },
    },
  },
};
// Draft id = league id * 10 + one of these
const CHAT = { leagueDefault: 0, on: 1, off: 2 };

let db, dir, password, server;
let serverLog = '';
const cookies = {};

const api = async (league, url, method = 'GET', body) => {
  const response = await fetch(`${ORIGIN}${url}`, {
    method,
    headers: { 'content-type': 'application/json', cookie: cookies[league] ?? '' },
    ...(body && { body: JSON.stringify(body) }),
  });
  return { status: response.status, body: await response.json() };
};

async function login(league) {
  const csrf = await fetch(`${ORIGIN}/api/auth/csrf/`);
  const { csrfToken } = await csrf.json();
  const response = await fetch(`${ORIGIN}/api/auth/callback/credentials/`, {
    method: 'POST',
    redirect: 'manual',
    headers: {
      cookie: csrf.headers.getSetCookie().map((c) => c.split(';')[0]).join('; '),
      'content-type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({
      csrfToken,
      email: `${league}@example.test`,
      password,
      leagueSlug: league,
      json: 'true',
    }),
  });
  const session = response.headers.getSetCookie().find((c) => c.includes('session-token='));
  assert.ok(session, 'login failed');
  return session.split(';')[0];
}

before(async () => {
  ({ dir, db } = await createTestDatabase());
  password = randomBytes(12).toString('hex');
  const password_hash = await bcrypt.hash(password, 4);
  const badge = { criteria: 'Win something', rarity: 1 };

  await db.badge.createMany({
    data: [
      { ...badge, badge_id: 'b-all', league: 0, short_description: 'Everyone Badge' },
      { ...badge, badge_id: 'b-on', league: 1, short_description: 'On League Badge' },
      { ...badge, badge_id: 'b-old', league: 3, short_description: 'Old League Badge' },
      { ...badge, badge_id: 'b-retired', league: 0, enabled: false, short_description: 'Retired Badge' },
    ],
  });
  for (const [slug, { id, settings }] of Object.entries(LEAGUES)) {
    const uid = `u-${slug}`;
    await db.leagues.create({
      data: { id, name: `${slug} league`, slug, league_settings: JSON.stringify(settings) },
    });
    await db.players_v2.create({
      data: { uid, league_id: id, email: `${slug}@example.test`, first_name: slug, password_hash },
    });
    await db.league_roles.create({ data: { league_id: id, player_uid: uid, role: 'owner' } });
    await db.playerBadge.create({ data: { player_uid: uid, badge_id: 'b-all', earned_at: new Date() } });
    for (const [choice, allow_chat] of [['leagueDefault', null], ['on', true], ['off', false]]) {
      await db.tournamentDraft.create({
        data: {
          id: id * 10 + CHAT[choice],
          league_id: id,
          tournament_date: new Date('2026-01-01'),
          director_name: 'Director',
          venue: 'Venue',
          game_started: true,
          allow_chat,
          featured_settings: JSON.stringify({ recentBadges: true }),
        },
      });
    }
  }

  server = spawn(
    process.execPath,
    ['--import', path.join(root, 'tests/mcp/preload.mjs'), 'dist/server.mjs'],
    {
      cwd: root,
      env: {
        PATH: process.env.PATH,
        NODE_ENV: 'production',
        PORT: new URL(ORIGIN).port,
        HOSTNAME: 'localhost',
        NEXTAUTH_URL: ORIGIN,
        NEXTAUTH_SECRET: randomBytes(32).toString('hex'),
        MCP_TEST_DB: dir,
        DATABASE_URL: 'mysql://none:none@127.0.0.1:1/none', // never used; proves nothing real is
        // Set to nothing, so a .env file cannot fill them in: no test may ever send a text
        TWILIO_ACCOUNT_SID: '',
        TWILIO_AUTH_TOKEN: '',
        TWILIO_PHONE_NUMBER: '',
      },
    }
  );
  server.stdout.on('data', (data) => (serverLog += data));
  server.stderr.on('data', (data) => (serverLog += data));
  for (let i = 0; i < 120; i++) {
    if (await fetch(`${ORIGIN}/api/auth/csrf/`).then((r) => r.ok, () => false)) break;
    if (i === 119) throw new Error(`Server did not start:\n${serverLog}`);
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  for (const league of Object.keys(LEAGUES)) cookies[league] = await login(league);
});

after(async () => {
  server?.kill();
  await db?.$disconnect();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

const badgePage = async (league) =>
  (await api(null, `/api/badges/all/?league=${league}`)).body.map((b) => b.name).sort();

test('the public Badges page lists only enabled badges the league can award', async () => {
  assert.deepEqual(await badgePage('on'), ['Everyone Badge', 'On League Badge']);
  assert.deepEqual(await badgePage('old'), ['Everyone Badge', 'Old League Badge']);
});

test('Display Badges off hides badges in every public place', async () => {
  for (const [league, shown] of [['on', true], ['off', false]]) {
    const { body: config } = await api(null, `/api/${league}/config/`);
    assert.equal(config.homepageTiles.badges, shown);
    assert.equal(config.homepageTiles.players, true);
    assert.equal(config.tvScreenSettings.featuredModules.recentBadges, shown);

    const { body: recent } = await api(null, `/api/${league}/recent-badges/`);
    assert.equal(recent.badges.length, shown ? 1 : 0);

    // The director asked for the slide in this game; the league switch still wins
    const game = LEAGUES[league].id * 10;
    const { body: tv } = await api(null, `/api/tournament-drafts/${game}/featured-settings/`);
    assert.equal(tv.gameOverrides.recentBadges, true);
    assert.equal(tv.effectiveSettings.recentBadges, shown);
  }
  assert.deepEqual(await badgePage('off'), []);
});

test('the switches for single places are remembered while Display Badges is off', async () => {
  const { body } = await api('off', '/api/off/admin/config/');
  assert.equal(body.config.homepageTiles.badges, true);
  assert.equal(body.config.tvScreenSettings.featuredModules.recentBadges, true);
});

test('player messages are refused when chat is off for the game', async () => {
  const post = (league, choice, kind = 'feed') =>
    api(league, `/api/tournament-drafts/${LEAGUES[league].id * 10 + CHAT[choice]}/${kind}/`, 'POST', {
      message: 'Hello',
    });

  for (const [league, choice, allowed] of [
    ['on', 'leagueDefault', true],
    ['on', 'on', true],
    ['on', 'off', false],
    ['off', 'leagueDefault', false],
    ['off', 'on', true], // the game's own choice wins
    ['off', 'off', false],
  ]) {
    const { status, body } = await post(league, choice);
    if (allowed) assert.notEqual(status, 403, `${league} league, chat ${choice}`);
    else {
      assert.equal(status, 403, `${league} league, chat ${choice}`);
      assert.match(body.error, /Chat is switched off/);
    }
  }
  // The director's own messages are announcements, not chat
  assert.notEqual((await post('off', 'off', 'td-message')).status, 403);
});

test('text messages are refused when SMS Notifications is off', async () => {
  const send = (league, cookie = league) =>
    api(cookie, `/api/${league}/admin/sms/broadcast/`, 'POST', { message: 'Hello' });

  const off = await send('off');
  assert.equal(off.status, 403);
  assert.match(off.body.error, /switched off/);
  assert.equal((await send('on')).status, 503); // allowed, but this server has no SMS account
  assert.equal((await send('on', null)).status, 401);
  assert.equal((await send('on', 'off')).status, 403);
});

test('settings saved before they were retired are ignored and do no harm', async () => {
  const { body } = await api(null, '/api/old/config/');
  assert.deepEqual(body.tvScreenSettings, {
    slideRotationSeconds: 15,
    featuredModules: { otherActiveGames: true, recentBadges: true },
  });
  const saved = await api('old', '/api/old/admin/config/', 'PUT', {
    tvScreenSettings: { slideRotationSeconds: 20 },
  });
  assert.equal(saved.status, 200);
  assert.equal(saved.body.config.tvScreenSettings.slideRotationSeconds, 20);
});

test('TV weather uses a rough venue location, never the exact one', () => {
  assert.deepEqual(weatherLocation('41.87811300', '-87.62979800'), { latitude: 41.9, longitude: -87.6 });
  assert.deepEqual(weatherLocation(0, 0), { latitude: 0, longitude: 0 });
  assert.equal(weatherLocation(null, null), null);
  assert.equal(weatherLocation('41.9', null), null);
});

test('seasons of every type can be picked, monthly and quarterly first', () => {
  const periods = ['season', 'bar wars', 'quarterly', 'monthly', 'season'].map((type, id) => ({ id, type }));
  assert.deepEqual(
    groupPeriodsByType(periods, (p) => p.type).map((g) => [g.label, g.periods.map((p) => p.id)]),
    [['Monthly', [3]], ['Quarterly', [2]], ['Season', [0, 4]], ['Bar wars', [1]]]
  );
});
