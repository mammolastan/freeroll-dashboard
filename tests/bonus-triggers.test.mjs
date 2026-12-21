// End-to-end test of giving bonus triggers to players.
//
//   npm run build && npm run build:server && npx tsx --test tests/bonus-triggers.test.mjs
//
// Starts the built site on this computer with a throwaway database and made-up
// leagues, then offers, gives and finalizes triggers the way a director does.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { rmSync } from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import bcrypt from 'bcryptjs';
import { createTestDatabase } from './mcp/database.mjs';

const ORIGIN = 'http://localhost:3109';
const root = path.resolve(import.meta.dirname, '..');

// Each league is one case of the rule "a league's own copy replaces the system trigger"
const LEAGUES = {
  plain: 1, // no copy of Bounty Chip
  custom: 2, // an active copy, in other letter case
  off: 3, // a deactivated copy, in other letter case
};
const SYSTEM = 100;
const SYSTEM_OFF = 101;
const PLAIN_OWN = 110;
const PLAIN_OWN_OFF = 111;
const CUSTOM_COPY = 120;
const OFF_COPY = 130;
const WINNER = '6e06f659-5e90-11f0-a3ab-5254008c1d2e';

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

/** What the director's screen offers; `?includeInactive=true` is the settings page. */
const offered = async (league, query = '') => {
  const { status, body } = await api(league, `/api/${league}/admin/bonus-triggers/${query}`);
  assert.equal(status, 200);
  return body.triggers.map((t) => t.id).sort();
};

// Draft id = league id; the players of draft N are N1 (winner) and N2
const give = (league, triggerTypeId, quantity = 1) =>
  api(league, `/api/tournament-drafts/${LEAGUES[league]}/triggers/`, 'POST', {
    draftPlayerId: LEAGUES[league] * 10 + 1,
    triggerTypeId,
    quantity,
  });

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

  for (const [slug, id] of Object.entries(LEAGUES)) {
    await db.leagues.create({ data: { id, name: `${slug} league`, slug } });
    await db.venues.create({ data: { id, league_id: id, name: `${slug} venue` } });
    await db.players_v2.createMany({
      data: [
        { uid: `${slug}-1`, league_id: id, first_name: 'One', email: `${slug}@example.test`, password_hash },
        { uid: `${slug}-2`, league_id: id, first_name: 'Two' },
      ],
    });
    await db.league_roles.create({ data: { league_id: id, player_uid: `${slug}-1`, role: 'admin' } });
    await db.tournamentDraft.create({
      data: {
        id,
        league_id: id,
        venue_id: id,
        venue: `${slug} venue`,
        director_name: 'Director',
        tournament_date: new Date('2030-01-01'),
        game_started: true,
      },
    });
    await db.tournamentDraftPlayer.createMany({
      data: [
        { id: id * 10 + 1, tournament_draft_id: id, player_name: 'One', player_uid: `${slug}-1`, t_assign: 1 },
        {
          id: id * 10 + 2,
          tournament_draft_id: id,
          player_name: 'Two',
          player_uid: `${slug}-2`,
          t_assign: 1,
          knockedout_at: new Date('2030-01-01T20:00:00Z'),
        },
      ],
    });
  }
  await db.bonus_trigger_types.createMany({
    data: [
      { id: SYSTEM, league_id: null, name: 'Bounty Chip', points: 500 },
      { id: SYSTEM_OFF, league_id: null, name: 'Retired Bonus', points: 900, is_active: false },
      { id: PLAIN_OWN, league_id: LEAGUES.plain, name: 'Quads', points: 30 },
      { id: PLAIN_OWN_OFF, league_id: LEAGUES.plain, name: 'Old Bonus', points: 40, is_active: false },
      { id: CUSTOM_COPY, league_id: LEAGUES.custom, name: 'BOUNTY chip', points: 70 },
      { id: OFF_COPY, league_id: LEAGUES.off, name: 'bounty CHIP', points: 80, is_active: false },
    ],
  });

  await db.badge.create({
    data: { badge_id: WINNER, short_description: 'Winner', criteria: '1+ tournaments won.', rarity: 1, league: 0 },
  });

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
      },
    }
  );
  server.stdout.on('data', (data) => (serverLog += data));
  server.stderr.on('data', (data) => (serverLog += data));
  for (let i = 0; ; i++) {
    if (await fetch(`${ORIGIN}/api/auth/csrf/`).then((r) => r.ok, () => false)) break;
    if (i === 120) throw new Error(`Server did not start:\n${serverLog}`);
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  for (const league of Object.keys(LEAGUES)) cookies[league] = await login(league);
});

after(async () => {
  server?.kill();
  await db?.$disconnect();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

test('directors are offered active triggers, and a league copy replaces the system one', async () => {
  assert.deepEqual(await offered('plain'), [SYSTEM, PLAIN_OWN]);
  assert.deepEqual(await offered('custom'), [CUSTOM_COPY]);
  assert.deepEqual(await offered('off'), []);
});

test('the settings page still lists inactive triggers', async () => {
  const all = '?includeInactive=true';
  assert.deepEqual(await offered('plain', all), [SYSTEM, SYSTEM_OFF, PLAIN_OWN, PLAIN_OWN_OFF]);
  assert.deepEqual(await offered('off', all), [SYSTEM_OFF, OFF_COPY]);
});

test('only offered triggers can be given', async () => {
  const everything = [SYSTEM, SYSTEM_OFF, PLAIN_OWN, PLAIN_OWN_OFF, CUSTOM_COPY, OFF_COPY];
  for (const league of Object.keys(LEAGUES)) {
    const allowed = await offered(league);
    for (const id of everything) {
      const { status } = await give(league, id);
      assert.equal(status, allowed.includes(id) ? 201 : 404, `trigger ${id} in league ${league}`);
    }
  }
});

test('a league cannot give triggers in the game of another league', async () => {
  const { status } = await api('custom', '/api/tournament-drafts/1/triggers/', 'POST', {
    draftPlayerId: 11,
    triggerTypeId: SYSTEM,
  });
  assert.equal(status, 403);
});

test('points are stored when the game is finalized', async () => {
  // Giving the system trigger again adds to the one given above
  const again = await give('plain', SYSTEM, 2);
  assert.equal(again.status, 200);
  assert.equal(again.body.assignment.totalPoints, 1500);

  for (const league of Object.keys(LEAGUES)) {
    const { status, body } = await api(
      league,
      `/api/tournament-drafts/${LEAGUES[league]}/integrate/`,
      'POST'
    );
    assert.equal(status, 200, `${JSON.stringify(body)}\n${serverLog}`);
  }
  const awards = await db.game_trigger_awards.findMany({
    orderBy: { trigger_type_id: 'asc' },
    select: { player_uid: true, trigger_type_id: true, quantity: true, total_points: true },
  });
  assert.deepEqual(awards, [
    { player_uid: 'plain-1', trigger_type_id: SYSTEM, quantity: 3, total_points: 1500 },
    { player_uid: 'plain-1', trigger_type_id: PLAIN_OWN, quantity: 1, total_points: 30 },
    { player_uid: 'custom-1', trigger_type_id: CUSTOM_COPY, quantity: 1, total_points: 70 },
  ]);
});

/** Badges are checked after the answer, so wait for them. */
const winners = async (expected) => {
  let uids;
  for (let i = 0; i < 100; i++) {
    uids = (await db.playerBadge.findMany({ orderBy: { player_uid: 'asc' } })).map((b) => b.player_uid);
    if (JSON.stringify(uids) === JSON.stringify(expected)) break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.deepEqual(uids, expected, serverLog);
};

test('finalizing a game awards its badges; correcting and undoing it takes them back', async () => {
  await winners(['custom-1', 'off-1', 'plain-1']);

  const { uid } = await db.games.findFirstOrThrow({ where: { league_id: LEAGUES.custom } });
  const [one, two] = await db.players_v2.findMany({ where: { league_id: LEAGUES.custom }, orderBy: { uid: 'asc' } });
  const corrected = await api('custom', `/api/games/${uid}/placements/`, 'PUT', {
    playerOrder: [{ playerId: two.id }, { playerId: one.id }],
  });
  assert.equal(corrected.status, 200, JSON.stringify(corrected.body));
  await winners(['custom-2', 'off-1', 'plain-1']);

  // With an earlier game, undoing this one doesn't delete the players
  const earlier = await db.games.create({
    data: { uid: 'earlier', league_id: LEAGUES.off, venue_id: LEAGUES.off, date: new Date('2029-12-01') },
  });
  for (const [i, player] of (await db.players_v2.findMany({ where: { league_id: LEAGUES.off }, orderBy: { uid: 'asc' } })).entries()) {
    await db.appearances.create({ data: { game_id: earlier.id, player_id: player.id, placement: i + 2, points: 1, player_score: 1 } });
  }
  const undone = await api('off', `/api/tournament-drafts/${LEAGUES.off}/revert/`, 'POST');
  assert.equal(undone.status, 200, JSON.stringify(undone.body));
  await winners(['custom-2', 'plain-1']);
  assert.equal(await db.appErrorLog.count({ where: { feature: 'automatic-badges' } }), 0);
});
