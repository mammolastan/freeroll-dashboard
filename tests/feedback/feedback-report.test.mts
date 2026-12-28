// The owners' Feedback page: the numbers, and who can open it.
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { rmSync } from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import type { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { createTestDatabase } from '../mcp/database.mjs';

const ON = 'http://localhost:3120';
const root = path.resolve(import.meta.dirname, '../..');
const NOW = new Date('2026-12-19T15:00:00Z');
let db: PrismaClient;
let dir: string;
let report: typeof import('../../lib/services/feedback-report').getFeedbackReport;
let server: ChildProcess | undefined;

before(async () => {
  ({ dir, db } = await createTestDatabase());
  Object.assign(globalThis, { prisma: db });
  ({ getFeedbackReport: report } = await import('../../lib/services/feedback-report'));
  for (const [id, slug] of [[1, 'aces'], [2, 'kings']] as const) {
    await db.leagues.create({ data: { id, name: slug, slug, league_settings: JSON.stringify({ timezone: 'America/New_York' }) } });
    await db.venues.createMany({ data: [{ id, league_id: id, name: `${slug} hall` }] });
  }
  await db.venues.create({ data: { id: 3, league_id: 1, name: 'Moved to' } });
  const password_hash = await bcrypt.hash('only-a-test', 4);
  for (const [uid, league_id, role] of [['owner', 1, 'owner'], ['admin', 1, 'admin'], ['ann', 1, null], ['bob', 1, null], ['king', 2, 'owner']] as const) {
    await db.players_v2.create({ data: { uid, league_id, first_name: uid, email: `${uid}@players.test`, password_hash } });
    if (role) await db.league_roles.create({ data: { league_id, player_uid: uid, role } });
  }
});
after(async () => {
  server?.kill();
  await db?.$disconnect();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

const night = async (date: string, league_id = 1, gameVenue: number | null = league_id) => {
  const { id } = await db.tournamentDraft.create({
    data: { tournament_date: new Date(date), director_name: 'TD', venue: `${league_id === 1 ? 'aces' : 'kings'} hall`, venue_id: league_id, league_id, game_started: true },
  });
  if (gameVenue) await db.games.create({ data: { uid: `g${id}`, league_id, venue_id: gameVenue, date: new Date(date), tournament_draft_id: id } });
  return id;
};
const row = async (tournament_draft_id: number, player_uid: string, rating: number | null, fields: object = {}, league_id = 1) =>
  db.gameFeedback.create({
    data: { league_id, game_id: (await db.games.findFirst({ where: { tournament_draft_id } }))?.id, tournament_draft_id, player_uid, rating, email_status: 'sent', email_due_at: NOW, answer_until: NOW, answered_at: rating ? NOW : null, ...fields },
  });

test('averages per night and per venue and month, and only this league', async () => {
  assert.deepEqual((await report(1, NOW)).nights, []);
  const dec = await night('2026-12-18');
  await row(dec, 'ann', 5, { tags: 'venue,host', comment: 'Great <b>night</b>' });
  await row(dec, 'bob', 2, { tags: 'venue', contact_ok: true });
  await row(dec, 'owner', null);
  await row(dec, 'admin', null, { email_status: 'other_game' }); // never asked
  const july = await night('2026-07-01', 1, 3); // the venue was corrected after the night
  await row(july, 'ann', 4);
  await row(await night('2026-06-30'), 'ann', 1); // before the six months
  await row(await night('2026-12-10', 1, null), 'bob', 3); // reopened at the moment
  await row(await night('2026-12-18', 2), 'king', 1, { comment: 'secret' }, 2);

  await row(await night('2026-12-17'), 'ann', null); // nobody answered: not in the list, but counted as an email

  const r = await report(1, NOW);
  assert.deepEqual(r.months, ['2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12']);
  assert.deepEqual([r.total, r.emailed, r.isOn], [{ average: 3.5, answers: 4 }, 6, false]);
  assert.deepEqual(r.nights.map((n) => [n.date, n.average, n.answers, n.emailed]), [
    ['2026-12-18', 3.5, 2, 3], ['2026-12-10', 3, 1, 1], ['2026-07-01', 4, 1, 1],
  ]);
  assert.deepEqual(r.nights[0].topics.map((t) => [t.label, t.count]), [['Venue problems', 1], ['Venue', 1], ['Host / dealer', 1]]);
  // Everyone who rated the night, best first; not those who were asked and said nothing
  assert.deepEqual(r.nights.map((n) => n.ratings.map((a) => [a.player, a.rating])), [[['ann', 5], ['bob', 2]], [['bob', 3]], [['ann', 4]]]);
  assert.deepEqual(r.venues.map((v) => [v.name, v.total.answers, v.months[5].answers, v.months[0].average]), [['aces hall', 3, 3, null], ['Moved to', 1, 0, 4]]);
  // Someone's address only if they said the league may contact them
  assert.deepEqual(r.comments.map((c) => [c.player, c.comment, c.email]), [['bob', null, 'bob@players.test'], ['ann', 'Great <b>night</b>', null]]);
});

test('old tournaments are cleaned up: the feedback stays', async () => {
  const now = await report(1, NOW);
  const open = await db.tournamentDraft.findFirstOrThrow({ where: { tournament_date: new Date('2026-12-10') } });
  await db.tournamentDraft.deleteMany({ where: { league_id: 1, id: { not: open.id } } });
  assert.deepEqual(await report(1, NOW), now);
});

test('the month is the one in the league, not in UTC', async () => {
  assert.equal((await report(1, new Date('2027-01-01T03:00:00Z'))).months.at(-1), '2026-12');
});

test('on the site: owners see it, other admins, players and other leagues do not', async () => {
  server = spawn(process.execPath, ['--import', path.join(root, 'tests/mcp/preload.mjs'), 'dist/server.mjs'], {
    cwd: root, stdio: 'ignore',
    env: {
      PATH: process.env.PATH, NODE_ENV: 'production', PORT: '3120', HOSTNAME: 'localhost', NEXTAUTH_URL: ON,
      NEXTAUTH_SECRET: 'only-for-this-test', MCP_TEST_DB: dir, DATABASE_URL: 'mysql://none:none@127.0.0.1:1/none',
    },
  });
  for (let i = 0; !(await fetch(`${ON}/api/auth/csrf/`).then((r) => r.ok, () => false)); i++) {
    if (i > 120) throw new Error('Server did not start');
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  const open = async (uid: string | null, slug: string, page = 'aces') => {
    let cookie = '';
    if (uid) {
      const csrf = await fetch(`${ON}/api/auth/csrf/`);
      const { csrfToken } = await csrf.json();
      const login = await fetch(`${ON}/api/auth/callback/credentials/`, {
        method: 'POST', redirect: 'manual',
        headers: { cookie: csrf.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ') },
        body: new URLSearchParams({ csrfToken, email: `${uid}@players.test`, password: 'only-a-test', leagueSlug: slug, json: 'true' }),
      });
      cookie = login.headers.getSetCookie().find((c) => c.includes('session-token='))!.split(';')[0];
    }
    const texts = await Promise.all([{}, { RSC: '1' }].map(async (extra) =>
      (await fetch(`${ON}/l/${page}/admin/feedback/`, { headers: { cookie, ...extra } as HeadersInit })).text()));
    return texts.join('');
  };
  const own = await open('owner', 'aces');
  assert.ok(own.includes('Great &lt;b&gt;night') && own.includes('Recent comments') && !own.includes('secret'));
  for (const [uid, slug] of [['admin', 'aces'], ['ann', 'aces'], ['king', 'kings'], [null, '']] as const) {
    const html = await open(uid, slug);
    assert.ok(!/Great|Recent comments|bob@players/.test(html), String(uid));
  }
});
