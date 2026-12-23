// Feedback links, the rules for saving an answer, and the page, on a throwaway database.
//
//   npm run build && npm run build:server && npm run test:feedback
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { rmSync } from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import type { PrismaClient } from '@prisma/client';
import { createTestDatabase } from '../mcp/database.mjs';
import { claimedRowId, feedbackToken, isTokenFor } from '../../lib/feedback-token';

const ON = 'http://localhost:3117';
const root = path.resolve(import.meta.dirname, '../..');
const HOUR = 3_600_000;
process.env.NEXTAUTH_SECRET = 'only-for-this-test';

let db: PrismaClient;
let dir: string;
let service: typeof import('../../lib/services/game-feedback');
let server: ChildProcess | undefined;
let log = '';

before(async () => {
  ({ dir, db } = await createTestDatabase());
  (globalThis as { prisma?: PrismaClient }).prisma = db;
  service = await import('../../lib/services/game-feedback');
  await db.leagues.createMany({ data: [{ id: 1, name: 'Aces League', slug: 'aces' }, { id: 2, name: 'Kings League', slug: 'kings' }] });
  await db.venues.create({ data: { id: 1, league_id: 1, name: 'Aces Hall' } });
  await db.players_v2.createMany({ data: Array.from({ length: 12 }, (_, i) => ({ id: i + 1, uid: `p${i + 1}`, league_id: 1, first_name: `Pat${i + 1}` })) });
  server = spawn(process.execPath, ['--import', path.join(root, 'tests/mcp/preload.mjs'), 'dist/server.mjs'], {
    cwd: root,
    env: {
      PATH: process.env.PATH, NODE_ENV: 'production', PORT: '3117', HOSTNAME: 'localhost', NEXTAUTH_URL: ON,
      NEXTAUTH_SECRET: process.env.NEXTAUTH_SECRET, MCP_TEST_DB: dir, DATABASE_URL: 'mysql://none:none@127.0.0.1:1/none',
    },
  });
  server.stdout!.on('data', (d) => (log += d));
  server.stderr!.on('data', (d) => (log += d));
  for (let i = 0; !(await fetch(`${ON}/api/auth/csrf/`).then((r) => r.ok, () => false)); i++) {
    if (i > 120) throw new Error(`Server did not start:\n${log}`);
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
});
after(async () => {
  server?.kill();
  await db?.$disconnect();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

let serial = 0;
/** A finalized night of 12 players; p4 came fourth, with 5 + 2 + 5 points. Returns p4's feedback row. */
async function night(fields: object = {}) {
  const n = ++serial;
  const draft = await db.tournamentDraft.create({
    data: { tournament_date: new Date('2026-12-18'), director_name: 'TD', venue: 'Aces Hall', venue_id: 1, league_id: 1, status: 'integrated', game_started: false },
  });
  const game = await db.games.create({ data: { uid: `g${n}`, league_id: 1, venue_id: 1, date: new Date('2026-12-18'), bonus_points: 2, tournament_draft_id: draft.id } });
  await db.appearances.createMany({ data: Array.from({ length: 12 }, (_, i) => ({ game_id: game.id, player_id: i + 1, placement: i + 1, points: i === 3 ? 5 : 0 })) });
  await db.game_trigger_awards.create({ data: { game_id: game.id, player_uid: 'p4', trigger_type_id: 1, total_points: 5 } });
  const row = await db.gameFeedback.create({
    data: { league_id: 1, game_id: game.id, tournament_draft_id: draft.id, player_uid: 'p4', email_due_at: new Date(), answer_until: new Date(Date.now() + 7 * 24 * HOUR), ...fields },
  });
  return { row, game, token: feedbackToken(row) };
}
const stored = (id: number) => db.gameFeedback.findUniqueOrThrow({ where: { id } });
const fails = (run: Promise<unknown>, status: number) =>
  assert.rejects(run, (e: Error & { status?: number }) => e.constructor.name === 'ServiceError' && e.status === status);
const post = (token: string, body: unknown) =>
  fetch(`${ON}/api/feedback/${token}/`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

test('a link works for its own row only, and cannot be forged or stretched', async () => {
  const a = await night();
  const b = await night();
  assert.ok(isTokenFor(a.row, a.token));
  assert.ok(!isTokenFor(b.row, a.token));
  const signature = a.token.slice(a.token.indexOf('-') + 1);
  for (const bad of [`${b.row.id}-${signature}`, `${a.row.id}-${'A'.repeat(43)}`, a.token.slice(0, -1), `${a.token}x`, `0${a.token}`, `${a.row.id}`, '', '../x', `99999999999-${signature}`]) {
    await fails(service.saveFeedback(bad, { rating: 5 }), 404);
  }
  assert.equal(claimedRowId(`9999999999-${signature}`), null, 'larger than the database can hold');
  await db.gameFeedback.update({ where: { id: a.row.id }, data: { answer_until: new Date(a.row.answer_until.getTime() + HOUR) } });
  await fails(service.saveFeedback(a.token, { rating: 5 }), 404);
  assert.equal((await stored(b.row.id)).rating, null);

  const secret = process.env.NEXTAUTH_SECRET;
  process.env.NEXTAUTH_SECRET = 'another';
  assert.ok(!isTokenFor(b.row, b.token));
  process.env.NEXTAUTH_SECRET = secret;
});

test('one answer per player per night, changed in place; a star never erases a comment', async () => {
  const { row, token } = await night();
  await service.saveFeedback(token, { rating: 5, tags: ['food', 'venue', 'venue'], comment: 'Nice\nnight', contactOk: true });
  const first = await stored(row.id);
  assert.deepEqual([first.rating, first.tags, first.comment, first.contact_ok], [5, 'venue,food', 'Nice\nnight', true]);
  assert.deepEqual(await service.saveFeedback(token, { rating: 4 }), { rating: 4, tags: ['venue', 'food'], comment: 'Nice\nnight', contactOk: true });
  // From praise to a problem: the topics no longer mean the same
  assert.deepEqual(await service.saveFeedback(token, { rating: 2 }), { rating: 2, tags: [], comment: 'Nice\nnight', contactOk: true });
  assert.equal((await stored(row.id)).answered_at!.getTime(), first.answered_at!.getTime(), 'the 48 hours do not start again');
  await assert.rejects(db.gameFeedback.create({ data: { league_id: 1, tournament_draft_id: row.tournament_draft_id, player_uid: 'p4', email_due_at: new Date(), answer_until: new Date() } }));
  // Two first answers at the same moment both arrive, and neither fails
  const other = await night();
  await Promise.all([service.saveFeedback(other.token, { rating: 1 }), service.saveFeedback(other.token, { rating: 5 })]);
  assert.ok([1, 5].includes((await stored(other.row.id)).rating!));
});

test('7 days to answer, then 48 hours to change it', async () => {
  const { row, token } = await night();
  const end = row.answer_until.getTime();
  await fails(service.saveFeedback(token, { rating: 5 }, new Date(end)), 410);
  const late = new Date(end - 1000);
  await service.saveFeedback(token, { rating: 5 }, late);
  await service.saveFeedback(token, { rating: 4 }, new Date(late.getTime() + 47 * HOUR));
  await fails(service.saveFeedback(token, { rating: 1 }, new Date(late.getTime() + 48 * HOUR)), 410);
  assert.equal((await stored(row.id)).rating, 4);
  assert.equal((await service.getFeedback('aces', token, new Date(late.getTime() + 48 * HOUR))).isOpen, false);
});

test('the result shown is the current one, also after a tournament is reopened and posted again', async () => {
  const { row, game, token } = await night();
  assert.deepEqual((await service.getFeedback('aces', token)).result, { gameUid: game.uid, placement: 4, players: 12, points: 12, placementPoints: 5, bonusPoints: 7 });
  await fails(service.getFeedback('kings', token), 404);
  await db.game_trigger_awards.deleteMany({ where: { game_id: game.id } });
  await db.appearances.deleteMany({ where: { game_id: game.id } });
  await db.games.delete({ where: { id: game.id } });
  assert.equal((await service.getFeedback('aces', token)).result, null);
  await service.saveFeedback(token, { rating: 3 });
  const again = await db.games.create({ data: { uid: 'again', league_id: 1, venue_id: 1, date: new Date('2026-12-18'), tournament_draft_id: row.tournament_draft_id } });
  await db.appearances.create({ data: { game_id: again.id, player_id: 4, placement: 1, points: 10 } });
  const view = await service.getFeedback('aces', token);
  assert.deepEqual([view.result!.gameUid, view.result!.placement, view.answer.rating], ['again', 1, 3]);
  // The tournament is cleaned up later: the link still shows the night
  await db.gameFeedback.update({ where: { id: row.id }, data: { game_id: again.id } });
  await db.tournamentDraft.delete({ where: { id: row.tournament_draft_id } });
  assert.deepEqual((await service.getFeedback('aces', token)).result, view.result);
});

test('on the site: opening a link saves nothing, posting does, and bad input is refused', async () => {
  const { row, token } = await night();
  const page = await fetch(`${ON}/l/aces/feedback/${token}/?r=4`);
  const html = await page.text();
  assert.equal(page.status, 200);
  assert.match(html.replaceAll(/<!-- -->|<\/?span[^>]*>/g, ''), /Pat4, you finished 4th of 12 · \+12 pts/);
  assert.match(page.headers.get('cache-control')!, /no-store/);
  assert.equal(page.headers.get('referrer-policy'), 'no-referrer');
  assert.match(html, /noindex/);
  await fetch(`${ON}/api/feedback/${token}/`);
  assert.equal((await stored(row.id)).rating, null, 'mail scanners open links');

  for (const body of [null, {}, { rating: 0 }, { rating: 6 }, { rating: 4.5 }, { rating: '5' }, { rating: 5, tags: ['nope'] }, { rating: 5, comment: 'x'.repeat(251) }, { rating: 5, player_uid: 'p1' }]) {
    assert.equal((await post(token, body)).status, 400, JSON.stringify(body));
  }
  assert.equal((await stored(row.id)).rating, null);
  assert.equal((await post(token, { rating: 5, comment: '  <b>hi</b>\n' })).status, 200);
  assert.deepEqual([(await stored(row.id)).rating, (await stored(row.id)).comment], [5, '<b>hi</b>']);
  assert.ok(!(await (await fetch(`${ON}/l/aces/feedback/${token}/`)).text()).includes('<b>hi</b>'));
  assert.equal((await post(`${row.id}-${'A'.repeat(43)}`, { rating: 1 })).status, 404);
  for (const bad of [`/l/aces/feedback/nonsense/`, `/l/kings/feedback/${token}/`]) {
    assert.match(await (await fetch(ON + bad)).text(), /This link doesn/);
  }
  assert.ok(!log.includes(token.slice(token.indexOf('-') + 1)), 'links are not written to the log');
});
