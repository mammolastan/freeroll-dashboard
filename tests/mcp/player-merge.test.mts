// Merging two duplicate players and undoing it: the service on its own, then
// through the assistant and the site.
//
//   npm run build && npm run build:server && npm run test:mcp
//
// Uses a throwaway database whose foreign keys refuse deletes like the live one.
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { rmSync } from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { Prisma } from '@prisma/client';
import type { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { io } from 'socket.io-client';
import { LINK_TABLES, NOT_PLAYER_LINKS, PLAYER_LINKS } from '../../lib/services/player-links';
import { createTestDatabase } from './database.mjs';

const ON = 'http://localhost:3115';
const root = path.resolve(import.meta.dirname, '../..');
const APPROVED = 'league:write/10';
const actor = { playerUid: 'u-owner', source: 'admin' as const };

let db: PrismaClient;
let dir: string;
let service: typeof import('../../lib/services/player-merge');
let server: ChildProcess | undefined;
let serverLog = '';
const password = randomBytes(12).toString('hex');
let passwordHash: string;
/** Everything any tool answered, and every error the service threw. */
const said: string[] = [];

before(async () => {
  ({ dir, db } = await createTestDatabase((schema: string) =>
    schema.replace(/(model (?:PasswordReset|bonus_points) \{[\s\S]*?)onDelete: Cascade/g, '$1onDelete: Restrict')
  ));
  (globalThis as { prisma?: PrismaClient }).prisma = db;
  service = await import('../../lib/services/player-merge');
  passwordHash = await bcrypt.hash(password, 4);

  const settings = JSON.stringify({ timezone: 'UTC', bonusPointsEnabled: true });
  await db.leagues.createMany({
    data: [
      { id: 1, name: 'Aces League', slug: 'aces', league_settings: settings },
      { id: 2, name: 'Kings League', slug: 'kings', league_settings: settings },
    ],
  });
  for (const [uid, league_id] of [['u-owner', 1], ['u-admin', 1], ['u-kings', 2]] as const) {
    await db.players_v2.create({
      data: { uid, league_id, first_name: uid.slice(2), last_name: 'Boss', email: `${uid}@boss.test`, password_hash: passwordHash },
    });
    await db.league_roles.create({ data: { league_id, player_uid: uid, role: uid === 'u-admin' ? 'admin' : 'owner' } });
  }
  await db.venues.createMany({ data: [{ id: 1, league_id: 1, name: 'Aces Hall' }, { id: 2, league_id: 2, name: 'Kings Den' }] });
  await db.badge.createMany({
    data: ['b-one', 'b-two', 'b-period', 'b-old', '6a03f9eb-0849-11f0-ac35-5254008c1d2e'].map((badge_id) => ({
      badge_id, league: 0, short_description: `Badge ${badge_id}`, criteria: 'Win', rarity: 1,
    })),
  });

  const child = spawn(process.execPath, ['--import', path.join(root, 'tests/mcp/preload.mjs'), 'dist/server.mjs'], {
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
    },
  });
  server = child;
  child.stdout.on('data', (data) => (serverLog += data));
  child.stderr.on('data', (data) => (serverLog += data));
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

// ---------------------------------------------------------------- made-up data

let serial = 0;
const at = (day: string) => new Date(`${day}T18:30:00Z`);
const date = (day: string) => new Date(`${day}T00:00:00Z`);

interface Person { id: number; uid: string }
async function player(uid: string, fields: object = {}): Promise<Person> {
  return db.players_v2.create({ data: { uid, league_id: 1, first_name: uid, created: at('2024-01-01'), modified: at('2024-01-02'), ...fields } });
}

/** A finished game with these players, placed in this order; each knocks out the next. */
async function game(day: string, players: Person[], league_id = 1) {
  const n = ++serial;
  const draft = await db.tournamentDraft.create({
    data: { tournament_date: date(day), director_name: 'TD', venue: 'Aces Hall', venue_id: league_id, league_id, status: 'integrated', game_started: false, game_uid: `g${n}` },
  });
  const row = await db.games.create({ data: { uid: `g${n}`, league_id, venue_id: league_id, date: date(day), bonus_points: 2, tournament_draft_id: draft.id } });
  for (const [i, p] of players.entries()) {
    await db.appearances.create({ data: { game_id: row.id, player_id: p.id, placement: i + 1, points: 10 - i, modified: at('2024-02-02') } });
    const hitman = i > 0 ? players[i - 1] : null;
    await db.tournamentDraftPlayer.create({
      data: {
        tournament_draft_id: draft.id, player_name: `Player ${p.id} then`, player_uid: p.uid, t_assign: 1, placement: i + 1,
        hitman_uid: hitman?.uid, hitman_claim_uid: hitman?.uid, ko_report_hitman_uid: hitman?.uid, ko_reporter_uid: hitman?.uid,
        updated_at: at('2024-02-03'),
      },
    });
    if (hitman) await db.knockouts.create({ data: { game_id: row.id, hitman: hitman.id, victim: p.id } });
  }
  return { id: row.id, draftId: draft.id, uid: row.uid };
}

/** Two players who are one person, and others, with something in every table that points at a player. */
async function pair() {
  const n = ++serial;
  const keep = await player(`SYS-P-keep-${n}`, { first_name: 'Mike', last_name: null, email: `keep${n}@private.test`, password_hash: passwordHash, phone_number: `555-01${n}`, sms_opt_in: true });
  const dup = await player(`SYS-P-dup-${n}`, {
    first_name: 'Mike', last_name: `Stone${n}`, nickname: 'Rocky', photo_url: `/api/uploads/avatars/SYS-P-dup-${n}.webp?t=1`,
    email: `dup${n}@private.test`, password_hash: passwordHash, phone_number: `555-02${n}`, sms_opt_in: true, sms_opted_in_at: at('2024-01-05'),
    last_login_at: at('2024-06-01'), birthday: '04-01', favorite_hand: 'AKs',
  });
  const other = await player(`SYS-P-other-${n}`, { first_name: 'Otto' });
  const g1 = await game('2024-03-01', [keep, other]);
  const g2 = await game('2024-04-01', [dup, other]);
  const g3 = await game('2024-05-01', [other, dup]);
  const award = (game_id: number, player_uid: string) => db.game_trigger_awards.create({ data: { game_id, player_uid, trigger_type_id: 1, total_points: 5 } });
  await award(g1.id, keep.uid);
  await award(g2.id, dup.uid);
  await db.bonus_points.createMany({ data: [
    { player_uid: dup.uid, points: 7, reason: 'Charity' },
    { player_uid: other.uid, points: 1, reason: 'Given by the duplicate', awarded_by: dup.uid },
  ] });
  const badge = (player_uid: string, badge_id: string, day: string, more = {}) => ({ player_uid, badge_id, earned_at: at(day), ...more });
  await db.playerBadge.createMany({ data: [
    badge(keep.uid, 'b-one', '2024-03-01'),
    badge(dup.uid, 'b-one', '2024-04-01', { description: 'private note' }), // only once: dropped
    badge(dup.uid, 'b-two', '2024-04-02'), // moves
    badge(keep.uid, 'b-period', '2024-03-05', { quarter: 'Q1', year: 2024, expiration: at('2024-06-01') }),
    badge(dup.uid, 'b-period', '2024-03-09', { quarter: 'Q1', year: 2024, expiration: at('2024-06-01') }), // same period: dropped
    badge(keep.uid, 'b-old', '2023-03-05', { expiration: at('2023-06-01') }),
    badge(dup.uid, 'b-old', '2024-03-05', { expiration: at('2024-06-01') }), // another time, expired: moves
    badge(keep.uid, '6a03f9eb-0849-11f0-ac35-5254008c1d2e', '2024-03-31'),
    badge(dup.uid, '6a03f9eb-0849-11f0-ac35-5254008c1d2e', '2024-06-30'), // can be won again: moves
  ] });
  const review = (reviewed_uid: string, reviewer_uid: string) => ({ league_id: 1, reviewed_uid, reviewer_uid, rating: 4, review_text: 'x' });
  await db.player_reviews.createMany({ data: [
    review(dup.uid, keep.uid), review(keep.uid, dup.uid), // would review themselves: dropped
    review(keep.uid, other.uid), review(dup.uid, other.uid), // other reviewed both: one dropped
    review(other.uid, dup.uid), // moves
  ] });
  const answer = (tournament_draft_id: number, player_uid: string) => ({
    league_id: 1, tournament_draft_id, player_uid, email_due_at: at('2024-04-02'), answer_until: at('2024-04-09'), rating: 4, answered_at: at('2024-04-03'),
  });
  const auto = (player_uid: string, award_key: string) => ({ player_uid, badge_id: 'b-one', award_key, removed_on: '2024-05-01' });
  await db.badgeAutoAward.createMany({ data: [
    auto(keep.uid, '2024-03-01'),
    auto(dup.uid, '2024-03-01'), // the same award: dropped
    auto(dup.uid, '2024-04-01'), // moves
  ] });
  await db.gameFeedback.createMany({ data: [
    answer(g1.draftId, keep.uid),
    answer(g1.draftId, dup.uid), // left from before a correction, and the kept player has one: dropped
    answer(g2.draftId, dup.uid), // moves
  ] });
  const feed = await db.tournament_feed_items.create({ data: { tournament_draft_id: g2.draftId, item_type: 'message', author_uid: dup.uid, author_name: 'Mike' } });
  const reaction = (user_uid: string, reaction_type: 'heart' | 'club') => ({ feed_item_id: String(feed.id), tournament_draft_id: g2.draftId, user_uid, reaction_type, count: 3 });
  await db.feed_item_reactions.createMany({ data: [reaction(keep.uid, 'heart'), reaction(dup.uid, 'heart'), reaction(dup.uid, 'club')] });
  const text = JSON.stringify({ player_uid: dup.uid, hitman_uid: other.uid });
  await db.tournament_draft_action_log.create({ data: {
    game_uid: g2.uid, sequence_num: 1, action_type: 'PLAYER_REMOVED', description: 'x', actor_uid: dup.uid, undone_by: dup.uid, payload: text, reverse_payload: text,
  } });
  await db.tournamentDraft.update({ where: { id: g2.draftId }, data: { tournament_director_uid: dup.uid, created_by: dup.uid, updated_at: at('2024-04-02') } });
  await db.draft_trigger_assignments.create({ data: { tournament_draft_id: g2.draftId, draft_player_id: 1, trigger_type_id: (await trigger()).id, assigned_by: dup.uid } });
  await db.blindSchedule.create({ data: { name: 'S', levels: '[]', created_by: dup.uid, updated_at: at('2024-01-01') } });
  await db.league_roles.create({ data: { league_id: 1, player_uid: `former-${n}`, role: 'admin', assigned_by: dup.uid } });
  await db.push_subscriptions.create({ data: { player_uid: dup.uid, league_id: 1, endpoint: `https://push.test/${n}`, p256dh: 'x', auth: 'x' } });
  await db.appErrorLog.create({ data: { error_code: 'X', feature: 'x', message: 'x', player_uid: dup.uid } });
  await db.passwordReset.create({ data: { player_uid: dup.uid, token_hash: `reset-${n}`, expires_at: new Date(Date.now() + 3600_000) } });
  await db.mcpConnection.create({ data: connectionRow(dup.uid, 1, { revoked_at: at('2024-01-01') }) });
  return { n, keep, dup, other, g1, g2, g3 };
}
const trigger = () => db.bonus_trigger_types.create({ data: { league_id: 1, name: `T${++serial}`, points: 5 } });

const hash = (secret: string) => createHash('sha256').update(secret).digest('hex');
const connectionRow = (player_uid: string, league_id: number, more = {}) => ({
  player_uid, league_id, client_id: 'https://claude.ai/oauth/mcp-oauth-client-metadata', client_name: 'Claude',
  redirect_uri: 'https://claude.ai/api/mcp/auth_callback', scope: APPROVED, code_hash: hash(randomBytes(16).toString('hex')),
  code_challenge: 'x', code_expires_at: new Date(), code_used_at: new Date(), ...more,
});

// ---------------------------------------------------------------- looking at the database

type Dump = Record<string, Record<string, unknown>[]>;
const HISTORY = ['mcp_player_merges', 'mcp_change_log', 'mcp_pending_changes', 'mcp_tokens'];
/** Every row of every table, except the merge's own records. */
async function dump(): Promise<Dump> {
  const tables = await db.$queryRawUnsafe<{ name: string }[]>(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name`);
  const all: Dump = {};
  for (const { name } of tables) {
    if (HISTORY.includes(name)) continue;
    const rows = await db.$queryRawUnsafe<Record<string, unknown>[]>(`SELECT * FROM "${name}"`);
    // Set by every call an assistant makes
    if (name === 'mcp_connections') for (const row of rows) delete row.last_used_at;
    all[name] = rows.sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1));
  }
  return all;
}

async function assertGone(dup: Person) {
  const all = await dump();
  for (const [table, rows] of Object.entries(all)) {
    // The photo file keeps the name it was uploaded with
    const text = JSON.stringify(rows).replaceAll(`/avatars/${dup.uid}.webp`, '');
    assert.ok(!text.includes(dup.uid), `${table} still names the removed player`);
  }
  for (const { table, column } of PLAYER_LINKS.filter((l) => l.holds === 'id')) {
    assert.equal(all[table].filter((row) => row[column] === dup.id).length, 0, `${table}.${column}`);
  }
}

const refused = async (run: () => Promise<unknown>, pattern: RegExp) => {
  const before = await dump();
  await assert.rejects(run, (error: Error) => {
    said.push(error.message);
    assert.equal(error.constructor.name, 'ServiceError', error.message);
    assert.match(error.message, pattern);
    return true;
  });
  assert.deepEqual(await dump(), before, 'nothing changed');
};
const merge = (keep: Person, dup: Person) => service.mergePlayers(1, { keepUid: keep.uid, mergeUid: dup.uid }, actor);
const undo = (mergeId: string) => service.undoMerge(1, { mergeId }, actor);

// ---------------------------------------------------------------- the list of links

test('every column that can hold a player is on the list', () => {
  const looksLikePlayer = /uid|player|user|author|actor|hitman|victim|director|owner|member|person|review(er|ed)|_by$/i;
  const known = new Set([...PLAYER_LINKS.map((l) => `${l.table}.${l.column}`), ...Object.keys(NOT_PLAYER_LINKS)]);
  const found = new Set<string>();
  for (const model of Prisma.dmmf.datamodel.models) {
    const table = model.dbName ?? model.name;
    const relations = model.fields.filter((f) => f.type === 'players_v2').flatMap((f) => f.relationFromFields ?? []);
    for (const field of model.fields.filter((f) => f.kind !== 'object')) {
      const column = `${table}.${field.dbName ?? field.name}`;
      if (looksLikePlayer.test(field.name) || relations.includes(field.name)) found.add(column);
    }
    const times = model.fields.filter((f) => f.type === 'DateTime' && !['Date', 'Time'].includes(f.nativeType?.[0] ?? '')).map((f) => f.dbName ?? f.name);
    if (LINK_TABLES[table]) assert.deepEqual([...LINK_TABLES[table].times].sort(), times.sort(), `times of ${table}`);
  }
  const missing = [...found].filter((column) => !known.has(column));
  assert.deepEqual(missing, [], 'add these to lib/services/player-links.ts');
  for (const link of PLAYER_LINKS) assert.ok(found.has(`${link.table}.${link.column}`), `${link.table}.${link.column} does not exist`);
});

// ---------------------------------------------------------------- merging and undoing

test('a merge moves everything, drops only clashes, and leaves nothing behind', async () => {
  const { keep, dup } = await pair();
  const before = await dump();
  const keptBefore = await db.players_v2.findUniqueOrThrow({ where: { uid: keep.uid } });
  // Every link a merge acts on has data, so none is tested by accident only
  for (const link of PLAYER_LINKS.filter((l) => l.on === 'move' || l.on === 'drop')) {
    const value = link.holds === 'id' ? dup.id : dup.uid;
    assert.ok(before[link.table].some((row) => row[link.column] === value), `no test data in ${link.table}.${link.column}`);
  }
  const { mergeId } = await merge(keep, dup);
  await assertGone(dup);

  const now = await dump();
  const fewer = Object.fromEntries(Object.keys(before).map((t) => [t, before[t].length - now[t].length]).filter(([, n]) => n));
  assert.deepEqual(fewer, { players_v2: 1, player_badges: 2, player_reviews: 3, feed_item_reactions: 1, password_resets: 1, feedback_game: 1, badge_auto_awards: 1 });
  const sum = (d: Dump, table: string, column: string) => d[table].reduce((total, row) => total + Number(row[column] ?? 0), 0);
  for (const [table, column] of [['appearances', 'points'], ['game_trigger_awards', 'total_points'], ['bonus_points', 'points']])
    assert.equal(sum(now, table, column), sum(before, table, column), table);
  assert.equal(await db.appearances.count({ where: { player_id: keep.id } }), 3);

  // The account stays exactly as it was; only empty profile fields are filled
  const kept = await db.players_v2.findUniqueOrThrow({ where: { uid: keep.uid } });
  assert.deepEqual(kept, { ...keptBefore, last_name: kept.last_name, nickname: 'Rocky', photo_url: `/api/uploads/avatars/${dup.uid}.webp?t=1` });
  assert.match(kept.last_name!, /^Stone/);
  const log = await db.tournament_draft_action_log.findFirstOrThrow({ where: { actor_uid: keep.uid } });
  assert.equal(JSON.parse(log.payload).player_uid, keep.uid);
  assert.ok((await db.mcpPlayerMerge.findUniqueOrThrow({ where: { id: mergeId } })).restore_record);
});

test('merge then undo: every table is as before, row by row', async () => {
  const { keep, dup } = await pair();
  const before = await dump();
  const { mergeId } = await merge(keep, dup);
  await undo(mergeId);
  assert.deepEqual(await dump(), before);
  const row = await db.mcpPlayerMerge.findUniqueOrThrow({ where: { id: mergeId } });
  assert.equal(row.restore_record, null, 'the private part goes at once');
  assert.ok(row.undone_at);
  await refused(() => undo(mergeId), /already undone/);
  // And the same two can be merged and separated again
  await undo((await merge(keep, dup)).mergeId);
  assert.deepEqual(await dump(), before);
});

test('whoever unsubscribed as either player stays unsubscribed', async () => {
  const status = async (p: Person) => (await db.players_v2.findUniqueOrThrow({ where: { uid: p.uid } })).email_contact_status;
  const set = (p: Person, email_contact_status: 'in' | 'out' | null) => db.players_v2.update({ where: { uid: p.uid }, data: { email_contact_status } });
  for (const [kept, merged, after] of [[null, 'out', 'out'], ['in', 'out', 'out'], ['out', 'in', 'out'], [null, 'in', null]] as const) {
    const { keep, dup } = await pair();
    await set(keep, kept);
    await set(dup, merged);
    const { mergeId } = await merge(keep, dup);
    assert.equal(await status(keep), after);
    await undo(mergeId);
    assert.deepEqual([await status(keep), await status(dup)], [kept, merged]);
  }
});

test('undo after the kept player played on: the new game stays with them', async () => {
  const { keep, dup, other } = await pair();
  const { mergeId } = await merge(keep, dup);
  const later = await game('2024-09-01', [other, keep]);
  await db.playerBadge.create({ data: { player_uid: keep.uid, badge_id: 'b-two', earned_at: at('2024-09-01'), expiration: at('2024-09-02') } });
  // The kept player chose a nickname of their own since
  await db.players_v2.update({ where: { uid: keep.uid }, data: { nickname: 'New' } });
  await undo(mergeId);
  const games = async (p: Person) => (await db.appearances.findMany({ where: { player_id: p.id }, orderBy: { game_id: 'asc' } })).map((a) => a.game_id);
  assert.equal((await games(keep)).length, 2);
  assert.ok((await games(keep)).includes(later.id));
  assert.equal((await games(dup)).length, 2);
  assert.equal(await db.knockouts.count({ where: { victim: keep.id } }), 1);
  const kept = await db.players_v2.findUniqueOrThrow({ where: { uid: keep.uid } });
  assert.deepEqual([kept.nickname, kept.last_name, kept.photo_url], ['New', null, null]);
});

test('merges into one player, and merges of a merged player, undo one by one', async () => {
  const a = await pair();
  const c = await player('chain', { first_name: 'Mike', email: 'chain@private.test' });
  const start = await dump();
  const first = await merge(a.keep, a.dup);
  const between = await dump();
  const second = await merge(c, a.keep);
  await assertGone(a.keep);
  await refused(() => undo(first.mergeId), /itself merged into .* later\. Undo that merge first/);
  await undo(second.mergeId);
  assert.deepEqual(await dump(), between);
  await undo(first.mergeId);
  assert.deepEqual(await dump(), start);
});

test('a failure halfway leaves everything as it was, and its message is not passed on', async () => {
  const { keep, dup, n } = await pair();
  const before = await dump();
  const secret = `dup${n}@private.test`;
  const fails = async (on: string, run: () => Promise<unknown>, state: Dump) => {
    await db.$executeRawUnsafe(`CREATE TRIGGER boom BEFORE ${on} BEGIN SELECT RAISE(ABORT, 'Duplicate entry ${secret}'); END`);
    try {
      await assert.rejects(run, (error: Error) => {
        said.push(`${error.message} ${error.stack}`);
        assert.ok(!error.message.includes('private'), error.message);
        return true;
      });
    } finally {
      await db.$executeRawUnsafe('DROP TRIGGER boom');
    }
    assert.deepEqual(await dump(), state, on);
  };
  for (const on of ['DELETE ON players_v2', 'UPDATE ON knockouts', 'UPDATE ON push_subscriptions', 'DELETE ON player_reviews', 'INSERT ON mcp_change_log'])
    await fails(on, () => merge(keep, dup), before);
  assert.equal(await db.mcpPlayerMerge.count({ where: { merged_uid: dup.uid } }), 0);

  const { mergeId } = await merge(keep, dup);
  const merged = await dump();
  for (const on of ['INSERT ON players_v2', 'INSERT ON player_badges', 'UPDATE ON appearances', 'INSERT ON mcp_change_log'])
    await fails(on, () => undo(mergeId), merged);
  await undo(mergeId);
  assert.deepEqual(await dump(), before);
});

// ---------------------------------------------------------------- refusals

test('refused: the same player, another league, people who met', async () => {
  const a = await player('r-a');
  const b = await player('r-b');
  const kings = await player('r-kings', { league_id: 2 });
  await refused(() => merge(a, a), /same player/);
  await refused(() => merge(a, kings), /not both in this league/);
  await refused(() => merge(kings, a), /not both in this league/);
  await refused(() => merge(a, { id: 0, uid: 'nobody' }), /not both in this league/);
  const g = await game('2024-03-01', [a, b]);
  await refused(() => merge(a, b), /same game, so they are two different people/);
  // Only the tournament is left, without its game
  await db.games.delete({ where: { id: g.id } });
  await refused(() => merge(a, b), /same tournament, so they are two different people/);
});

test('refused: an unfinished tournament, of either, also as director', async () => {
  const a = await player('t-a');
  const b = await player('t-b');
  const draft = await db.tournamentDraft.create({ data: { tournament_date: date('2024-07-01'), director_name: 'x', venue: 'Aces Hall', league_id: 1, game_started: false } });
  const entry = await db.tournamentDraftPlayer.create({ data: { tournament_draft_id: draft.id, player_name: 'x', player_uid: a.uid, t_assign: 1 } });
  await refused(() => merge(a, b), /2024-07-01 at Aces Hall, which is not finalized/);
  await refused(() => merge(b, a), /not finalized/);
  await db.tournamentDraftPlayer.delete({ where: { id: entry.id } });
  await db.tournamentDraft.update({ where: { id: draft.id }, data: { tournament_director_uid: b.uid } });
  await refused(() => merge(a, b), /is the director/);
  await db.tournamentDraft.delete({ where: { id: draft.id } });
  await merge(a, b);
});

test('refused: a duplicate with a role, a connection or the only login', async () => {
  const plain = await player('p-plain');
  const role = await player('p-role');
  // A role in any league counts
  const { id } = await db.league_roles.create({ data: { league_id: 2, player_uid: role.uid, role: 'admin' } });
  await refused(() => merge(plain, role), /is an owner or admin of a league.*Keep p-role/);
  const boss = await player('p-boss', { isAdmin: true });
  await refused(() => merge(plain, boss), /administrator of Open Bar League.*Keep p-boss/);
  await refused(() => merge(role, boss), /Both players hold a special role.*support/);
  await db.league_roles.delete({ where: { id } });

  const linked = await player('p-linked');
  await db.mcpConnection.create({ data: connectionRow(linked.uid, 1) });
  await refused(() => merge(plain, linked), /has an assistant connected/);

  const login = await player('p-login', { email: 'login@private.test', password_hash: passwordHash });
  const mailOnly = await player('p-mail', { email: 'mail@private.test' });
  await refused(() => merge(plain, login), /has a login and p-plain does not.*Keep p-login/);
  await refused(() => merge(plain, mailOnly), /has a login/);
  // The other way round is fine, and the account is untouched
  await merge(login, plain);
  const kept = await db.players_v2.findUniqueOrThrow({ where: { uid: login.uid } });
  assert.deepEqual([kept.email, kept.password_hash], ['login@private.test', passwordHash]);
});

test('a phone number or text consent of the duplicate is never copied', async () => {
  const keep = await player('c-keep');
  const dup = await player('c-dup', { phone_number: '555-0777', sms_opt_in: true, sms_opted_in_at: at('2024-01-01'), birthday: '01-01' });
  await merge(keep, dup);
  const kept = await db.players_v2.findUniqueOrThrow({ where: { uid: keep.uid } });
  assert.deepEqual([kept.phone_number, kept.sms_opt_in, kept.sms_opted_in_at, kept.birthday, kept.email], [null, false, null, null, null]);
});

test('names that contradict each other are not mixed', async () => {
  const keep = await player('n-keep', { first_name: 'Al', last_name: null });
  await merge(keep, await player('n-dup', { first_name: 'Bo', last_name: 'Stone' }));
  assert.equal((await db.players_v2.findUniqueOrThrow({ where: { uid: keep.uid } })).last_name, null);
});

test('undo is refused when the history changed, the login is taken, or it is too late', async () => {
  const { keep, dup, g2, n } = await pair();
  const { mergeId } = await merge(keep, dup);
  const key = { game_id_player_id: { game_id: g2.id, player_id: keep.id } };
  const result = await db.appearances.delete({ where: key });
  await refused(() => undo(mergeId), /changed or deleted since the merge/);
  await db.appearances.create({ data: result });
  const thief = await player('thief', { email: `dup${n}@private.test` });
  await refused(() => undo(mergeId), /Another player now signs in/);
  await db.players_v2.delete({ where: { id: thief.id } });
  await assert.rejects(service.undoMerge(2, { mergeId }, actor), /no such merge/);

  // Withdrawn reviews don't stand in the way
  await db.player_reviews.deleteMany({ where: { reviewer_uid: keep.uid } });
  assert.equal((await service.previewUndo(1, mergeId)).gone, 1);

  await db.mcpPlayerMerge.update({ where: { id: mergeId }, data: { undo_until: new Date(Date.now() - 1000) } });
  await refused(() => undo(mergeId), /for 30 days/);
  await service.clearExpiredMerges();
  assert.equal((await db.mcpPlayerMerge.findUniqueOrThrow({ where: { id: mergeId } })).restore_record, null);
  await refused(() => undo(mergeId), /for 30 days/);
});

// ---------------------------------------------------------------- through the assistant

interface Who { token: string }
async function connect(player_uid: string, league_id = 1, scope = APPROVED): Promise<Who> {
  const token = `obl_at_${randomBytes(32).toString('base64url')}`;
  const connection = await db.mcpConnection.create({ data: connectionRow(player_uid, league_id, { scope }) });
  await db.mcpToken.create({ data: { connection_id: connection.id, kind: 'access', token_hash: hash(token), expires_at: new Date(Date.now() + 3600_000) } });
  return { token };
}
const ip = () => ({ 'cf-connecting-ip': `test-${randomBytes(6).toString('hex')}` });
const callTool = (who: Who, name: string, args: object, slug = 'aces') =>
  fetch(`${ON}/api/mcp/${slug}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${who.token}`, ...ip() },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
  });
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function tool(who: Who, name: string, args: object = {}, slug = 'aces'): Promise<any> {
  const response = await callTool(who, name, args, slug);
  assert.equal(response.status, 200);
  const text = await response.text();
  said.push(text);
  const { result } = JSON.parse(text.replace(/^[^{]*/, ''));
  return result.isError ? { error: result.content[0].text } : result.structuredContent;
}
const propose = (who: Who, keep: Person, dup: Person, slug?: string) =>
  tool(who, 'propose_player_merge', { keep_uid: keep.uid, merge_uid: dup.uid }, slug);
const apply = (who: Who, changeId: string, slug?: string) => tool(who, 'apply_change', { changeId }, slug);

async function login(email: string) {
  const csrf = await fetch(`${ON}/api/auth/csrf/`, { headers: ip() });
  const { csrfToken } = (await csrf.json()) as { csrfToken: string };
  const cookie = csrf.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
  const response = await fetch(`${ON}/api/auth/callback/credentials/`, {
    method: 'POST',
    redirect: 'manual',
    headers: { cookie, 'content-type': 'application/x-www-form-urlencoded', ...ip() },
    body: new URLSearchParams({ csrfToken, email, password, leagueSlug: 'aces', json: 'true' }),
  });
  return response.headers.getSetCookie().find((c) => c.includes('session-token='))?.split(';')[0];
}

test('propose, yes, merge, undo: what the owner sees, and the log', async () => {
  const me = await connect('u-owner');
  const { keep, dup, n } = await pair();
  // A change logged about the duplicate before the merge
  await db.mcpChangeLog.create({ data: {
    league_id: 1, change_id: 'old', player_uid: dup.uid, source: 'admin', kind: 'badge_award', target: '1',
    after_value: JSON.stringify({ playerUid: dup.uid, badge: 'Old One', earnedOn: '2024-01-01' }),
  } });
  const start = await dump();
  const p = await propose(me, keep, dup);
  assert.equal(p.risk, 'high');
  assert.deepEqual([p.keep.games, p.merge.games, p.merge.firstGame, p.merge.lastGame], [1, 2, '2024-04-01', '2024-05-01']);
  assert.equal(p.merge.photoUrl, `${ON}/api/uploads/avatars/${dup.uid}.webp?t=1`);
  for (const part of [
    /KEEP: Mike, nickname \(none\), no photo, 1 game, on March 1, 2024, 4 badges, has a login/,
    /MERGE AND REMOVE: Mike Stone\d+, nickname "Rocky", with a photo, 2 games, from April 1, 2024 to May 1, 2024, 5 badges, has a login/,
    /2 game results/, /1 knockout made/, /1 time knocked out/, /3 badges/,
    /only once/, /same period/, /2 reviews the two wrote about each other/,
    /name \(it becomes "Mike Stone\d+"\), nickname and photo/,
    /stay exactly as they are/, /login stops working at once/, /Points already earned do not change/, /added together/,
    /undone here in the chat for 30 days/, /Suggestion: keep the other one instead\. Mike Stone\d+ has more games \(2 against 1\)/, /High risk/,
  ]) assert.match(p.summary, part);
  assert.deepEqual(await dump(), start, 'proposing changes nothing');

  const done = await apply(me, p.changeId);
  assert.equal(done.applied, true, JSON.stringify(done));
  await assertGone(dup);
  assert.equal((await apply(me, p.changeId)).reason, 'already_applied');

  const { changes } = await tool(me, 'list_recent_changes');
  assert.equal(changes[0].label, `Mike Stone${n} merged into Mike`);
  assert.equal(changes[0].mergeId, done.result.merged.mergeId);
  assert.match(changes[0].undo, /possible until/);
  const older = changes.find((c: { changeId: string }) => c.changeId === 'old');
  assert.equal(older.label, `Badge "Old One" awarded to Mike Stone${n} (since merged into Mike)`);

  const u = await tool(me, 'propose_merge_undo', { merge_id: done.result.merged.mergeId });
  assert.match(u.summary, /comes back as a separate player.*Goes back to them: 2 game results/);
  assert.match(u.summary, /2 badges and 3 reviews.*keeps everything else.*1 game\./);
  assert.equal((await apply(me, u.changeId)).applied, true);
  assert.deepEqual(await dump(), start);
  const after = (await tool(me, 'list_recent_changes')).changes;
  assert.match(after[0].label, /^Merge undone/);
  assert.equal(after[1].undo, 'already undone');
  assert.equal(after.find((c: { changeId: string }) => c.changeId === 'old').label, `Badge "Old One" awarded to Mike Stone${n}`);
  assert.match((await tool(me, 'propose_merge_undo', { merge_id: done.result.merged.mergeId })).error, /already undone/);
});

test('a game played meanwhile, by either, makes the proposal stale; unrelated pairs both apply', async () => {
  const me = await connect('u-owner');
  const one = await pair();
  const two = await pair();
  for (const who of [one.keep, one.dup]) {
    const stale = await propose(me, one.keep, one.dup);
    await game('2024-08-01', [who, one.other]);
    assert.equal((await apply(me, stale.changeId)).reason, 'changed_meanwhile');
  }
  await assert.rejects(service.mergePlayers(1, { keepUid: one.keep.uid, mergeUid: one.dup.uid, fingerprint: 'old' }, actor), /changed in the meantime/);
  const [p, q] = [await propose(me, one.keep, one.dup), await propose(me, two.keep, two.dup)];
  assert.equal((await apply(me, p.changeId)).applied, true);
  assert.equal((await apply(me, q.changeId)).applied, true);
});

test('another league, another chat, a non-owner, an old approval and expiry are refused', async () => {
  const { keep, dup } = await pair();
  const [me, chat2, kings] = [await connect('u-owner'), await connect('u-owner'), await connect('u-kings', 2)];
  assert.match((await propose(kings, keep, dup, 'kings')).error, /not both in this league/);
  assert.equal((await callTool(await connect('u-admin'), 'propose_player_merge', { keep_uid: keep.uid, merge_uid: dup.uid })).status, 401);
  assert.equal((await callTool(await connect('u-owner', 1, 'league:write/7'), 'get_league_config', {})).status, 401);
  const before = await dump();
  const p = await propose(me, keep, dup);
  assert.equal((await apply(chat2, p.changeId)).reason, 'not_found');
  assert.equal((await apply(kings, p.changeId, 'kings')).reason, 'not_found');
  await db.mcpPendingChange.update({ where: { id: p.changeId }, data: { expires_at: new Date(Date.now() - 1000) } });
  assert.equal((await apply(me, p.changeId)).reason, 'expired');
  assert.deepEqual(await dump(), before);

  const { mergeId } = await merge(keep, dup);
  assert.match((await tool(kings, 'propose_merge_undo', { merge_id: mergeId }, 'kings')).error, /no such merge/);
});

test("the duplicate's sign-in ends, also where they are signed in, and works again after an undo", async () => {
  const me = await connect('u-owner');
  const { keep, dup, n } = await pair();
  const cookie = (await login(`dup${n}@private.test`))!;
  const keptCookie = (await login(`keep${n}@private.test`))!;
  const session = async (c: string) => (await fetch(`${ON}/api/auth/session/`, { headers: { cookie: c, ...ip() } })).json();
  const profile = async (c: string) => (await fetch(`${ON}/api/profile/`, { headers: { cookie: c, ...ip() } })).status;
  const socketSignsIn = async (c: string) => {
    const from = serverLog.length;
    const socket = io(ON, { extraHeaders: { cookie: c }, transports: ['websocket'] });
    await new Promise((resolve) => setTimeout(resolve, 1500));
    socket.close();
    return serverLog.slice(from).includes('authenticated as');
  };
  assert.equal((await session(cookie)).user.uid, dup.uid);
  assert.equal(await profile(cookie), 200);
  const socketBefore = await socketSignsIn(cookie);

  const p = await propose(me, keep, dup);
  const done = await apply(me, p.changeId);
  assert.equal(done.applied, true);
  assert.deepEqual(await session(cookie), {});
  assert.equal(await profile(cookie), 401);
  assert.equal(await socketSignsIn(cookie), false);
  assert.equal(socketBefore, true, 'the socket check itself works');
  assert.equal(await login(`dup${n}@private.test`), undefined);
  assert.equal((await session(keptCookie)).user.uid, keep.uid);

  const u = await tool(me, 'propose_merge_undo', { merge_id: done.result.merged.mergeId });
  assert.match(u.summary, /The login of .* works again/);
  assert.equal((await apply(me, u.changeId)).applied, true);
  assert.ok(await login(`dup${n}@private.test`));
});

test('ranking history, games and reviews agree after a merge and after an undo', async () => {
  // Only pages whose MySQL queries also run on SQLite. Recent games is a cached page,
  // and Next keeps its cache on disk between runs: start from an empty one
  const cookie = (await login('u-owner@boss.test'))!;
  const cleared = await fetch(`${ON}/api/aces/admin/cache/`, { method: 'POST', headers: { cookie, ...ip() } });
  assert.equal(cleared.status, 200);
  const me = await connect('u-owner');
  const { keep, dup, other, g1, g2, g3 } = await pair();
  await game(new Date().toISOString().slice(0, 10), [dup, other]);
  const { id: quarterly } = await db.competition_periods.create({ data: { league_id: 1, name: 'Pages', period_type: 'quarterly', start_date: date('2024-03-01'), end_date: date('2024-06-30') } });
  await db.game_periods.createMany({ data: [g1, g2, g3].map((g) => ({ game_id: g.id, period_id: quarterly })) });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const read = async (address: string): Promise<any> => {
    const response = await fetch(`${ON}${address}`, { headers: ip() });
    return response.status === 200 ? response.json() : response.status;
  };
  const look = async () => {
    const history = async (p: Person) => {
      const answer = await read(`/api/players/${p.uid}/ranking-history/`);
      const period = answer.periods?.find((x: { period_id: number }) => x.period_id === quarterly);
      return period ? [period.totalPoints, period.gamesPlayed] : answer;
    };
    const texts: Record<string, string> = {};
    for (const address of ['/api/games/recent/?league=aces', `/api/games/${g2.uid}/`, `/api/games/${g2.uid}/players/`, `/api/player-reviews/?reviewed_uid=${other.uid}`])
      texts[address] = JSON.stringify(await read(address));
    const names = (p: Person) => Object.fromEntries(Object.entries(texts).map(([address, text]) => [address, text.includes(`"${p.uid}"`)]));
    return { keep: await history(keep), dup: await history(dup), texts, keepOn: names(keep), dupOn: names(dup) };
  };

  const start = await look();
  assert.equal(Object.values(start.dupOn).filter(Boolean).length, 4, JSON.stringify(start.dupOn));
  const p = await propose(me, keep, dup);
  const done = await apply(me, p.changeId);
  assert.equal(done.applied, true, JSON.stringify(done));

  const merged = await look();
  assert.deepEqual(merged.keep, [start.keep[0] + start.dup[0], start.keep[1] + start.dup[1]], 'points and games are added up');
  assert.equal(merged.dup, 404);
  assert.ok(Object.values(merged.dupOn).every((on) => !on), JSON.stringify(merged.dupOn));
  assert.ok(Object.values(merged.keepOn).every(Boolean), JSON.stringify(merged.keepOn));

  const u = await tool(me, 'propose_merge_undo', { merge_id: done.result.merged.mergeId });
  assert.equal((await apply(me, u.changeId)).applied, true);
  assert.deepEqual(await look(), start);
});

test('no email, phone number or password hash in any answer, log line or change log entry', async () => {
  const stored = JSON.stringify([await db.mcpChangeLog.findMany(), await db.mcpPendingChange.findMany()]);
  const texts = { answers: said.join('\n'), log: serverLog, stored };
  assert.ok(texts.answers.length > 5000 && serverLog.includes('[mcp] change applied'));
  for (const [where, text] of Object.entries(texts)) {
    for (const secret of ['@private.test', passwordHash, '$2b$', '555-0', 'restore_record', 'private note', 'reset-'])
      assert.ok(!text.includes(secret), `${secret} in ${where}`);
  }
});
