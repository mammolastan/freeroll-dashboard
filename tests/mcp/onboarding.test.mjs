// The setup interview for a new league: its sections, their state, the progress
// saved between chats, and scoring in the chat until the first finalized game.
//
//   npm run build && npm run build:server && npm run test:mcp
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { rmSync } from 'node:fs';
import path from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import { createTestDatabase } from './database.mjs';

const ON = 'http://localhost:3119';
const root = path.resolve(import.meta.dirname, '../..');
const APPROVED = 'league:write/10';

let db, dir, owner;
let serverLog = '';
const servers = [];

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


before(async () => {
  ({ dir, db } = await createTestDatabase());
  await db.leagues.createMany({
    data: [
      { id: 1, name: 'New League', slug: 'fresh' }, // nothing set at all
      { id: 2, name: 'Kings League', slug: 'kings' },
    ],
  });
  await db.players_v2.createMany({
    data: [
      { uid: 'u-owner', league_id: 1, email: 'owner@example.test', first_name: 'Olive', last_name: 'Owner' },
      { uid: 'u-kings', league_id: 2, email: 'kings@example.test', first_name: 'Kenny', last_name: 'Crown' },
    ],
  });
  await db.league_roles.createMany({
    data: [
      { league_id: 1, player_uid: 'u-owner', role: 'owner' },
      { league_id: 2, player_uid: 'u-kings', role: 'owner' },
    ],
  });
  const levels = JSON.stringify([{ level: 1, duration: 20, smallBlind: 100, bigBlind: 200, isbreak: false }]);
  await db.blindSchedule.create({ data: { id: 1, league_id: null, name: 'Standard', levels } });
  await startServer(ON, 'fresh,kings');
});

// A fresh connection for each test, so the limit on changes per minute is never reached
beforeEach(async () => {
  owner = await connect('u-owner', 1);
});

after(async () => {
  for (const server of servers) server.kill();
  await db?.$disconnect();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

const rpc = async (who, method, params, slug = 'fresh') => {
  const response = await fetch(`${ON}/api/mcp/${slug}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'cf-connecting-ip': `test-${randomBytes(6).toString('hex')}`,
      authorization: `Bearer ${who.token}`,
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  assert.equal(response.status, 200);
  return JSON.parse((await response.text()).replace(/^[^{]*/, '')).result;
};
async function tool(who, name, args = {}, slug) {
  const result = await rpc(who, 'tools/call', { name, arguments: args }, slug);
  assert.ok(!result.isError, JSON.stringify(result));
  return result.structuredContent;
}
async function toolError(who, name, args = {}) {
  const result = await rpc(who, 'tools/call', { name, arguments: args });
  assert.ok(result.isError, JSON.stringify(result));
  return result.content[0].text;
}
const status = (args) => tool(owner, 'get_onboarding_status', args);
const save = (section, answer, who = owner) => tool(who, 'save_onboarding_answer', { section, answer });
const apply = async (proposal) => {
  assert.equal(proposal.status, 'waiting_for_owner', JSON.stringify(proposal));
  const result = await tool(owner, 'apply_change', { changeId: proposal.changeId });
  assert.equal(result.applied, true, JSON.stringify(result));
};
const set = (setting, value) => tool(owner, 'propose_setting_change', { changes: [{ setting, value }] });
const states = ({ sections }) => Object.fromEntries(sections.map((s) => [s.section, s.state]));
const RULES = [{ placement: 1, points: 20 }, { placement: 2, points: 10 }];

test('a new league starts at the first section, and reading changes nothing', async () => {
  const now = await status();
  assert.equal(now.sections.length, 8);
  assert.ok(now.sections.every((s) => s.state === 'not_started'));
  assert.equal(now.progress, '0 of 8 sections answered');
  assert.equal(now.finished, false);
  assert.equal(now.alreadyRunning, undefined);
  assert.equal(now.firstGame.ready, false);
  assert.equal(now.firstGame.missing.length, 2);
  assert.equal(now.current.section, 'basics');
  assert.deepEqual(now.current.settings.map((s) => [s.key, s.now]), [['leagueName', '"New League"'], ['timezone', '"America/New_York"']]);
  assert.deepEqual(now.current.adminPages.map((p) => p.url), [`${ON}/l/fresh/admin/settings/`]);
  assert.equal(await db.mcpChangeLog.count(), 0);

  // Every section has questions, and its settings exist
  for (const { section } of now.sections) {
    const { current } = await status({ section });
    assert.equal(current.section, section);
    assert.ok(current.questions.length > 0 && current.ifSkipped, section);
    assert.ok(current.adminPages.every((p) => p.name && p.usedFor), section);
    assert.equal(current.settings === undefined, ['venues', 'seasons'].includes(section), section);
  }
  const { current } = await status({ section: 'branding_and_screens' });
  assert.equal(current.settings.length, 9, 'a misspelled setting would be missing');
});

test('a section links every page where its answers can be changed', async () => {
  const pages = async (section) => (await status({ section })).current.adminPages.map((p) => p.name);
  assert.deepEqual(await pages('game_format'), ['Game Defaults', 'Blind Schedules']);
  assert.deepEqual(await pages('extras'), ['Bonus Triggers', 'Badges']);
  assert.deepEqual(await pages('branding_and_screens'), ['Branding', 'Identity', 'TV screen layout']);
});

test('every tool a section names exists', async () => {
  const { tools } = await rpc(owner, 'tools/list', {});
  const known = tools.map((t) => t.name);
  for (const { section } of (await status()).sections) {
    for (const name of (await status({ section })).current.tools) assert.ok(known.includes(name), name);
  }
});

test('the whole interview, in two chats', async () => {
  // Nothing to keep for venues, and not done without one
  assert.match(await toolError(owner, 'save_onboarding_answer', { section: 'venues', answer: 'defaults' }), /no standard answer/);
  assert.match(await toolError(owner, 'save_onboarding_answer', { section: 'venues', answer: 'done' }), /no active venue/);
  assert.match(await toolError(owner, 'save_onboarding_answer', { section: 'seasons', answer: 'done' }), /no active season/);

  await apply(await set('timezone', 'America/Chicago'));
  assert.equal(states(await status()).basics, 'started');
  assert.equal((await save('basics', 'done')).current.section, 'venues');

  await apply(await tool(owner, 'propose_venue_change', { action: 'create', name: 'The Fresh Bar', address: '1 Secret Street' }));
  assert.equal(states(await status()).venues, 'started');
  const afterVenues = await save('venues', 'done');
  assert.equal(afterVenues.current.section, 'game_format');
  assert.ok(!JSON.stringify(afterVenues).includes('Secret Street'), 'no addresses');

  // Standard settings can be kept, unless something else is set
  assert.equal((await save('game_format', 'defaults')).current.section, 'scoring');
  await apply(await set('scoringSystem.rules', RULES));
  assert.match(await toolError(owner, 'save_onboarding_answer', { section: 'scoring', answer: 'defaults' }), /scoringSystem\.rules/);
  await save('scoring', 'done');

  // A second chat goes on where the first one stopped
  const second = await connect('u-owner', 1);
  assert.equal((await tool(second, 'get_onboarding_status')).current.section, 'seasons');
  const year = new Date().getUTCFullYear();
  await apply(
    await tool(owner, 'propose_season_change', {
      action: 'create', name: 'First Season', type: 'season', startDate: `${year + 1}-01-01`, endDate: `${year + 1}-12-31`,
    })
  );
  const afterSeasons = await save('seasons', 'done', second);
  assert.equal(afterSeasons.firstGame.ready, true);
  assert.match(afterSeasons.firstGame.note, /"First Season", starts on/);

  await save('check_in_and_chat', 'defaults');
  await save('extras', 'skipped');
  const end = await save('branding_and_screens', 'skipped');
  assert.equal(end.finished, true);
  assert.equal(end.current, null);
  assert.deepEqual(end.leftForLater, ['Extras', 'Branding and screens']);
  assert.match(end.nextStep, /finished/);

  // Reopened
  const again = await save('extras', 'open');
  assert.equal(again.finished, false);
  assert.equal(again.current.section, 'extras');
});

test('a section kept at the standard settings is done once something in it changes', async () => {
  assert.equal(states(await status()).game_format, 'defaults');
  await apply(await set('gameDefaults.defaultStartPoints', 5));
  assert.equal(states(await status()).game_format, 'done');
});

test('progress is in the change log, once, and belongs to one league', async () => {
  const count = () => db.mcpChangeLog.count({ where: { kind: 'onboarding' } });
  const before = await count();
  await save('basics', 'done');
  assert.equal(await count(), before, 'the same answer is not logged twice');
  const { changes } = await tool(owner, 'list_recent_changes');
  const shown = changes.find((c) => c.what === 'onboarding' && c.label.includes('branding and screens'));
  assert.deepEqual([shown.who, shown.before, shown.after], ['Olive Owner', 'not finished', 'left for later']);

  const kings = await connect('u-kings', 2);
  const theirs = await tool(kings, 'get_onboarding_status', {}, 'kings');
  assert.ok(theirs.sections.every((s) => s.state === 'not_started'));
});

test('scoring in the chat stops with the first finalized game, also for a waiting change', async () => {
  const waiting = await set('scoringSystem.defaultPoints', 1);
  assert.equal(waiting.status, 'waiting_for_owner');
  assert.equal(waiting.risk, 'medium');

  const venue = await db.venues.findFirst({ where: { league_id: 1 } });
  await db.games.create({ data: { uid: 'g-1', league_id: 1, venue_id: venue.id, date: new Date() } });

  const refused = await tool(owner, 'apply_change', { changeId: waiting.changeId });
  assert.equal(refused.applied, false);
  assert.equal(refused.reason, 'refused');
  const { scoringSystem } = await tool(owner, 'get_league_config');
  assert.deepEqual(scoringSystem, { rules: RULES, defaultPoints: 0 });

  const steps = await set('scoringSystem.defaultPoints', 1);
  assert.equal(steps.status, 'owner_does_it_in_admin_pages');
  const now = await status({ section: 'scoring' });
  assert.match(now.alreadyRunning, /not new/);
  assert.match(now.current.goodToKnow[0], /already finalized/);
});

test('the shortcut for assistants that show prompts', async () => {
  const { prompts } = await rpc(owner, 'prompts/list', {});
  assert.deepEqual(prompts.map((p) => p.name), ['onboard_my_league']);
  const { messages } = await rpc(owner, 'prompts/get', { name: 'onboard_my_league' });
  assert.match(messages[0].content.text, /get_onboarding_status/);
});
