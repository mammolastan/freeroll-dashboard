// The result emails: who gets one, when, and who doesn't. On a throwaway database
// with a fake mail server.
//
//   npm run build && npm run build:server && npm run test:feedback
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { rmSync } from 'node:fs';
import path from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import type { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { createTestDatabase } from '../mcp/database.mjs';

const ON = 'http://localhost:3119';
const root = path.resolve(import.meta.dirname, '../..');
const MINUTE = 60_000;
/** 9:30 in the evening of the game, in New York. In UTC it is already the next day. */
const EVENING = new Date('2026-12-19T02:30:00Z');
const at = (minutes: number) => new Date(EVENING.getTime() + minutes * MINUTE);

type Email = { to: string; subject: string; text: string; html: string; headers: Record<string, string> };
let db: PrismaClient;
let dir: string;
let service: typeof import('../../lib/services/result-emails');
let server: ChildProcess;
let emails: Email[] = [];
let mailServer: (email: Email) => Promise<void>;
let log = '';

before(async () => {
  process.env.NEXTAUTH_SECRET = 'only-for-this-test';
  process.env.NEXTAUTH_URL = ON;
  ({ dir, db } = await createTestDatabase());
  Object.assign(globalThis, { prisma: db, sendEmailForTests: (email: Email) => mailServer(email) });
  service = await import('../../lib/services/result-emails');
  await db.leagues.create({ data: { id: 1, name: 'Aces & <Kings>', slug: 'aces' } });
  await db.venues.create({ data: { id: 1, league_id: 1, name: 'Aces Hall' } });
  server = spawn(process.execPath, ['--import', path.join(root, 'tests/mcp/preload.mjs'), 'dist/server.mjs'], {
    cwd: root,
    env: {
      PATH: process.env.PATH, NODE_ENV: 'production', PORT: '3119', HOSTNAME: 'localhost', NEXTAUTH_URL: ON,
      NEXTAUTH_SECRET: process.env.NEXTAUTH_SECRET, MCP_TEST_DB: dir, TEST_NOW: EVENING.toISOString(), DATABASE_URL: 'mysql://none:none@127.0.0.1:1/none',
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
beforeEach(async () => {
  emails = [];
  mailServer = async (email) => void emails.push(email);
  await db.gameFeedback.deleteMany();
  await db.games.deleteMany();
  await db.competition_periods.deleteMany({ where: { id: 9 } });
  await db.tournamentDraft.deleteMany();
  await db.league_roles.deleteMany();
  await db.players_v2.deleteMany();
  await turn(true);
});

/** Badges are off because the rankings page looks them up with a MySQL date function. */
const turn = (resultEmails: unknown, resultEmailTestFor: string | null = null) =>
  db.leagues.update({ where: { id: 1 }, data: { league_settings: JSON.stringify({ timezone: 'America/New_York', badgesEnabled: false, resultEmails, resultEmailTestFor }) } });
const person = (uid: string, fields: object = {}) =>
  db.players_v2.create({ data: { uid, league_id: 1, first_name: uid, email: `${uid}@players.test`, ...fields } });
/** A game in progress with these players checked in. */
async function play(uids: string[], date = '2026-12-18', fields: object = {}) {
  const draft = await db.tournamentDraft.create({
    data: { tournament_date: new Date(date), director_name: 'TD', venue: 'Aces Hall', venue_id: 1, league_id: 1, game_started: true, ...fields },
  });
  for (const uid of uids) await join(draft.id, uid);
  return draft.id;
}
const join = (tournament_draft_id: number, player_uid: string, fields: object = {}) =>
  db.tournamentDraftPlayer.create({ data: { tournament_draft_id, player_uid, player_name: player_uid, t_assign: 1, checked_in_at: EVENING, ...fields } });
/** What finalizing leaves in the database, then what it calls. */
async function finalize(draftId: number, now: Date) {
  const entries = await db.tournamentDraftPlayer.findMany({ where: { tournament_draft_id: draftId }, orderBy: { id: 'asc' } });
  const draft = await db.tournamentDraft.update({ where: { id: draftId }, data: { status: 'integrated' } });
  const game = await db.games.create({ data: { uid: `g-${draftId}-${now.getTime()}`, league_id: 1, venue_id: 1, date: draft.tournament_date, tournament_draft_id: draftId } });
  for (const [i, { player_uid }] of entries.entries()) {
    const { id } = await db.players_v2.findUniqueOrThrow({ where: { uid: player_uid! } });
    await db.appearances.create({ data: { game_id: game.id, player_id: id, placement: i + 1, points: 10 - i } });
  }
  await service.queueResultEmails(draftId, now);
}
async function reopen(draftId: number) {
  await db.appearances.deleteMany({ where: { games: { tournament_draft_id: draftId } } });
  await db.games.deleteMany({ where: { tournament_draft_id: draftId } });
  await db.tournamentDraft.update({ where: { id: draftId }, data: { status: 'in_progress' } });
  await service.cancelResultEmails(draftId);
}
const send = (minutes: number) => service.sendDueResultEmails(() => at(minutes));
const sentTo = () => emails.map((e) => e.to.split('@')[0]).sort();
const statuses = async () =>
  Object.fromEntries((await db.gameFeedback.findMany()).map((r) => [`${r.player_uid}`, r.email_status]));

test('off by default, and it can be turned off before anything leaves', async () => {
  await person('ann');
  await turn(undefined);
  await finalize(await play(['ann']), EVENING);
  assert.equal(await db.gameFeedback.count(), 0);
  await turn(true);
  await finalize(await play(['ann']), EVENING);
  await turn(false);
  await send(15);
  assert.deepEqual([emails.length, await statuses()], [0, { ann: 'off' }]);
});

test('15 minutes after finalizing, everyone with an address who did not unsubscribe, once', async () => {
  await person('ann');
  await person('bob', { email_contact_status: 'in' });
  await person('out', { email_contact_status: 'out' });
  await person('none', { email: null });
  await person('two', { email: 'a@x.test,b@x.test' });
  await finalize(await play(['ann', 'bob', 'out', 'none', 'two']), EVENING);
  await send(14);
  assert.equal(emails.length, 0);
  await Promise.all([send(15), send(15)]);
  await send(60);
  assert.deepEqual(sentTo(), ['ann', 'bob']);

  const { subject, text, html, headers } = emails.find((e) => e.to.startsWith('bob'))!;
  assert.equal(subject, 'Aces & <Kings>: you finished 2nd of 5 · +9 pts');
  assert.match(text, /bob, you finished 2nd of 5 · \+9 pts\nAces Hall · Friday, December 18/);
  assert.ok(html.includes('Aces &amp; &lt;Kings&gt;') && !html.includes('<Kings>'));
  const link = /http\S+\/feedback\/[\w.-]+\//.exec(text)![0];
  for (const n of [1, 2, 3, 4, 5]) assert.ok(html.includes(`${link}?r=${n}"`) && text.includes(`${link}?r=${n}`));
  // The links work on the real site, without being sent on to another address
  for (const url of [`${link}?r=5`, `${link}unsubscribe/`, /http\S+\/games\/\S+/.exec(text)![0]]) {
    assert.equal((await fetch(url, { redirect: 'manual' })).status, 200, url);
  }
  // Opening the link asks; the mail program's own button unsubscribes
  const choice = async () => (await db.players_v2.findUniqueOrThrow({ where: { uid: 'bob' } })).email_contact_status;
  assert.equal(await choice(), 'in');
  assert.equal(headers['List-Unsubscribe-Post'], 'List-Unsubscribe=One-Click');
  const button = headers['List-Unsubscribe'].slice(1, -1);
  const pressed = await fetch(button, { method: 'POST', redirect: 'manual', body: new URLSearchParams({ 'List-Unsubscribe': 'One-Click' }) });
  assert.deepEqual([pressed.status, await choice()], [200, 'out']);
  await fetch(button, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ choice: 'in' }) });
  assert.equal(await choice(), 'in');
  const forged = await fetch(button.replace(/-[\w-]{43}\//, `-${'A'.repeat(43)}/`), { method: 'POST' });
  assert.deepEqual([forged.status, await choice()], [404, 'in']);
});

test('a game with a title also names its venue, in the email and on the rating page', async () => {
  await person('ann');
  await finalize(await play(['ann'], '2026-12-18', { title: 'Friday Deepstack' }), EVENING);
  await send(15);
  const line = 'Friday Deepstack · Friday, December 18 · Aces Hall';
  assert.ok(emails[0].text.includes(line) && emails[0].html.includes(line));
  const page = await fetch(/http\S+\/feedback\/[\w.-]+\//.exec(emails[0].text)![0]);
  assert.ok((await page.text()).includes(line));
});

test('the ranking in the season, with the new points, as the rankings page has it', async () => {
  for (const uid of ['ann', 'bob', 'cat']) await person(uid);
  const period = (id: number, name: string, period_type: string, is_active = true) =>
    db.competition_periods.create({ data: { id, league_id: 1, name, period_type, is_active, start_date: new Date('2026-10-01'), end_date: new Date('2026-12-31') } });
  await period(1, 'December 2026', 'monthly');
  await period(2, 'Q4 <2026>', 'quarterly');
  await period(3, 'Hidden', 'season', false);
  const counted = async (uids: string[], date: string, periods: number[]) => {
    const id = await play(uids, date);
    await finalize(id, EVENING);
    const game = await db.games.findFirstOrThrow({ where: { tournament_draft_id: id } });
    await db.game_periods.createMany({ data: periods.map((period_id) => ({ game_id: game.id, period_id })) });
  };
  await counted(['bob', 'cat'], '2026-12-01', [2]); // too old for an email: bob 10, cat 9
  await counted(['ann', 'cat'], '2026-12-18', [1, 2, 3]); // ann 10, cat 9
  await send(15);
  const cat = emails.find((e) => e.to.startsWith('cat'))!;
  assert.ok(cat.text.includes('Your Q4 <2026> ranking, with these points: 1st place · 18 points\n'));
  assert.ok(cat.html.includes('Your Q4 &lt;2026&gt; ranking') && cat.html.includes('1st place · <span style="color: #818cf8;">18 points</span>'));
  const url = /http\S+\/rankings\/\S+/.exec(cat.text)![0];
  assert.ok(url.endsWith('/l/aces/rankings/quarterly/?period_id=2'));
  const page = await fetch(url, { redirect: 'manual' });
  assert.equal(page.status, 200, log.slice(-1500));

  // A game that counts in no season, or only in a month
  emails = [];
  await db.gameFeedback.deleteMany();
  await counted(['ann'], '2026-12-18', [1]);
  await send(15);
  assert.ok(emails.length === 1 && !/ranking/.test(emails[0].text + emails[0].html));
});

/** Finalizes a game with these points, that counts in season 9. Best result first. */
async function scored(points: Record<string, number>, date: string, id?: number) {
  id ??= await play(Object.keys(points), date);
  await finalize(id, EVENING);
  const game = await db.games.findFirstOrThrow({ where: { tournament_draft_id: id } });
  await db.game_periods.create({ data: { game_id: game.id, period_id: 9 } });
  for (const [uid, value] of Object.entries(points)) {
    await db.appearances.updateMany({ where: { game_id: game.id, players_v2: { uid } }, data: { points: value } });
  }
  return { id, game };
}
const quarter = () =>
  db.competition_periods.create({ data: { id: 9, league_id: 1, name: 'Q4', period_type: 'quarterly', is_active: true, start_date: new Date('2026-10-01'), end_date: new Date('2026-12-31') } });
/** What each email says about moving up, if anything. The two versions must agree. */
const moves = () =>
  Object.fromEntries(emails.map(({ to, text, html }) => {
    const said = [text, html].map((body) => /You moved up [^<\n]*|moved/.exec(body)?.[0] ?? null);
    assert.equal(said[0], said[1]);
    return [to.split('@')[0], said[0]];
  }));

test('places won in the rankings: only when a game moved the player up', async () => {
  await quarter();
  for (const uid of ['ivy', 'ann', 'bob', 'cat', 'eve', 'fay', 'gus', 'hal', 'new']) await person(uid);
  // 1 ann, 2 bob, 3 cat, 4 eve, 5 fay, 6 gus (as many points as fay), 7 hal, 8 ivy
  await scored({ ann: 50, bob: 40, cat: 30, eve: 10, fay: 5, gus: 5, hal: 3, ivy: 2 }, '2026-12-01');
  // 1 eve 55, 2 ann 50, 3 cat 45, 4 bob 40, 5 gus 6, then with 5 points each: 6 ivy, 7 fay, 8 hal, and 9 new
  const { game } = await scored({ eve: 45, cat: 15, new: 4, ivy: 3, hal: 2, gus: 1, bob: 0 }, '2026-12-18');
  await send(15);
  assert.deepEqual(moves(), {
    eve: 'You moved up 3 spots in the rankings.', // 4th to 1st
    gus: 'You moved up 1 spot in the rankings.', // was tied
    ivy: 'You moved up 2 spots in the rankings.', // into a tie, listed first
    hal: null, // into the same tie, listed last: 7th to 8th
    cat: null, // passed bob but was passed by eve
    bob: null, // 2nd to 4th
    new: null, // first game ever
  });
  assert.match(emails.find((e) => e.to.startsWith('eve'))!.text, /1st place · 55 points\nYou moved up 3 spots in the rankings\.\nhttp/);
  // Bonus points of the game itself are left out of the standings before it as well
  const { fetchPeriodRankingsInternal } = await import('../../lib/rankings-data');
  await db.game_trigger_awards.create({ data: { game_id: game.id, player_uid: 'bob', trigger_type_id: 1, total_points: 100 } });
  const totals = async (without?: number) => {
    const list = await fetchPeriodRankingsInternal(1, 9, without);
    assert.ok('rankings' in list);
    return list.rankings.map((p) => `${p.uid} ${p.totalPoints}`);
  };
  assert.deepEqual(await totals(game.id), ['ann 50', 'bob 40', 'cat 30', 'eve 10', 'fay 5', 'gus 5', 'hal 3', 'ivy 2']);
  assert.equal((await totals())[0], 'bob 140');
  await db.game_trigger_awards.deleteMany();
});

test('places won: with two games in a night, those of the game the email is about', async () => {
  await quarter();
  for (const uid of ['ann', 'bob', 'pat']) await person(uid);
  await scored({ ann: 20, bob: 10, pat: 5 }, '2026-12-01');
  const [first, second] = [await play(['pat']), await play(['ann', 'pat'])];
  await scored({ pat: 10 }, '', first); // the better one: without it 14 points and 2nd
  await scored({ ann: 0, pat: 9 }, '', second); // without both 3rd
  await send(15);
  assert.deepEqual([moves().pat, sentTo()], ['You moved up 1 spot in the rankings.', ['ann', 'pat']]);
});

test('trial: one email per game, only to the owner, about the player in 4th place', async () => {
  const uids = ['one', 'two', 'three', 'four', 'five'];
  for (const uid of [...uids, 'boss']) await person(uid);
  await person('helper');
  await db.league_roles.createMany({ data: [{ league_id: 1, player_uid: 'boss', role: 'owner' }, { league_id: 1, player_uid: 'helper', role: 'admin' }] });
  await turn(false, 'boss');
  const game = await play(uids);
  await play(['four', 'boss']); // the two-games rule is not for tests
  await finalize(game, EVENING);
  await finalize(await play(['one', 'two']), EVENING); // fewer than 4: the last one
  await send(14);
  assert.equal(emails.length, 0);
  await send(15);
  await send(30);
  assert.deepEqual(sentTo(), ['boss', 'boss']);
  assert.equal(emails[0].subject, '[Test] Aces & <Kings>: you finished 4th of 5 · +7 pts');
  assert.match(emails[0].text, /^Test: this is the email four would get[^]*four, you finished 4th of 5/);
  assert.match(emails[1].text, /two, you finished 2nd of 2/);

  // The owner can try the links: nothing is counted, and no player is unsubscribed
  const link = /http\S+\/feedback\/([\w.-]+)\//.exec(emails[0].text)!;
  assert.ok((await (await fetch(link[0])).text()).includes('is not counted'));
  const answered = await fetch(`${ON}/api/feedback/${link[1]}/`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"rating":1}' });
  assert.equal(answered.status, 200);
  const { getFeedbackReport } = await import('../../lib/services/feedback-report');
  const { total, emailed } = await getFeedbackReport(1, at(60));
  assert.deepEqual([total.answers, emailed], [0, 0]);
  await fetch(`${ON}/api/feedback/${link[1]}/unsubscribe/`, { method: 'POST' });
  assert.deepEqual((await db.players_v2.findMany({ where: { email_contact_status: 'out' } })).map((p) => p.uid), ['boss']);
  await db.players_v2.updateMany({ data: { email_contact_status: null } });

  // Reopened and posted again: no second one
  await reopen(game);
  await finalize(game, at(60));
  await send(75);
  assert.equal(emails.length, 2);

  // Not for someone who is no owner, and stopped before it leaves
  emails = [];
  await turn(false, 'helper');
  await finalize(await play(uids), EVENING);
  await turn(false, 'boss');
  await finalize(await play(uids), EVENING);
  await turn(false);
  await send(15);
  assert.equal(emails.length, 0);

  // Players get theirs: no test any more
  await turn(true, 'boss');
  await finalize(await play(['one']), EVENING);
  await send(15);
  assert.deepEqual(sentTo(), ['one']);
});

test('bonus points are shown apart, quietly, and only when there are some', async () => {
  for (const uid of ['ann', 'bob', 'cat']) await person(uid);
  await db.appearances.deleteMany();
  const id = await play(['ann', 'bob', 'cat']);
  await finalize(id, EVENING);
  await db.games.updateMany({ where: { tournament_draft_id: id }, data: { bonus_points: 5 } });
  await db.appearances.updateMany({ where: { placement: 3 }, data: { points: 0 } });
  await send(15);
  const of = (uid: string) => emails.find((e) => e.to.startsWith(uid))!;
  assert.match(of('ann').text, /^ann, you finished 1st of 3 · \+15 pts\nPlacement points: 10 · Bonus points: 5\n/);
  assert.ok(of('ann').html.includes('>Placement points: 10 · Bonus points: 5</p>'));
  assert.match(of('cat').text, /^cat, you finished 3rd of 3 · \+5 pts\nBonus points: 5\n/);
  // The rating page says the same
  const page = async (uid: string) => (await fetch(/http\S+\/feedback\/[\w.-]+\//.exec(of(uid).text)![0])).text();
  assert.ok((await page('ann')).includes('Placement points: 10 · Bonus points: 5'));
  assert.ok((await page('cat')).includes('>Bonus points: 5<'));

  // Without a bonus the total says it all
  emails = [];
  await db.gameFeedback.deleteMany();
  await finalize(await play(['ann']), EVENING);
  await send(15);
  assert.ok(!/Bonus points|Placement points/.test(emails[0].text + emails[0].html));
  assert.ok(!/Bonus points/.test(await (await fetch(/http\S+\/feedback\/[\w.-]+\//.exec(emails[0].text)![0])).text()));
});

test('two games in a night: one email, when the last one is finalized', async () => {
  await person('ann');
  await person('bob');
  const early = await play(['ann', 'bob']);
  const late = await play(['ann']); // 1st in both, more points in neither: the last one
  await finalize(early, EVENING);
  await send(15);
  assert.deepEqual(sentTo(), ['bob']);
  await finalize(late, at(120));
  await send(135);
  assert.deepEqual(sentTo(), ['ann', 'bob']);
  assert.match(emails[1].subject, /1st of 1/);
});

test('two games in a night: the email is for the better place, whichever was finalized first', async () => {
  for (const uid of ['ann', 'bob', 'cat']) await person(uid);
  const good = await play(['ann', 'bob', 'cat']); // ann 1st, bob 2nd, cat 3rd
  const bad = await play(['cat', 'bob', 'ann']); // cat 1st, bob 2nd, ann 3rd
  await finalize(good, EVENING);
  await send(15);
  assert.equal(emails.length, 0);
  await finalize(bad, at(60));
  await db.games.updateMany({ where: { tournament_draft_id: good }, data: { bonus_points: 5 } });
  await Promise.all([send(75), send(75)]);
  await send(90);
  const subjects = Object.fromEntries(emails.map((e) => [e.to.split('@')[0], e.subject.split(': ')[1]]));
  // bob came 2nd in both, so the points decide
  assert.deepEqual(subjects, { ann: 'you finished 1st of 3 · +15 pts', bob: 'you finished 2nd of 3 · +14 pts', cat: 'you finished 1st of 3 · +10 pts' });
  assert.equal(emails.length, 3);
  const sent = await db.gameFeedback.findMany({ where: { email_status: 'sent' } });
  assert.deepEqual(Object.fromEntries(sent.map((r) => [r.player_uid, r.tournament_draft_id])), { ann: good, bob: good, cat: bad });
  assert.equal(await db.gameFeedback.count({ where: { email_status: 'other_game' } }), 3);
  // The stars in the email rate that game
  const link = /http\S+\/feedback\/([\w.-]+)\//.exec(emails.find((e) => e.to.startsWith('ann'))!.text)![1];
  await fetch(`${ON}/api/feedback/${link}/`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"rating":5}' });
  assert.equal((await db.gameFeedback.findFirstOrThrow({ where: { rating: 5 } })).tournament_draft_id, good);

  // Each row names its game, also after a correction, and that sends nobody a second email
  for (const [id, minutes] of [[bad, 120], [good, 150]]) {
    await reopen(id);
    await finalize(id, at(minutes));
    await send(minutes + 15);
  }
  assert.equal(emails.length, 3);
  for (const row of await db.gameFeedback.findMany({ include: { games: true } })) assert.equal(row.games?.tournament_draft_id, row.tournament_draft_id);
});

test('two games in a night: three games, another night, and a result that is too old', async () => {
  await person('ann');
  await person('bob');
  await person('cat');
  const games = [await play(['bob', 'ann']), await play(['ann']), await play(['cat', 'bob', 'ann'])];
  for (const [i, id] of games.entries()) await finalize(id, at(i * 10));
  await send(60);
  assert.match(emails.find((e) => e.to.startsWith('ann'))!.subject, /1st of 1/);
  assert.equal(emails.length, 3);

  // Skipped the night before and never sent: that is not this night
  emails = [];
  await db.gameFeedback.deleteMany();
  const before = await play(['ann'], '2026-12-17');
  const open = await play(['ann'], '2026-12-17');
  await finalize(before, EVENING);
  await db.tournamentDraft.delete({ where: { id: open } });
  await finalize(await play(['bob', 'ann']), at(30));
  await send(45);
  assert.match(emails.find((e) => e.to.startsWith('ann'))!.subject, /2nd of 2/);

  // The better result has waited for more than a day: the other one rather than none
  emails = [];
  await db.gameFeedback.deleteMany();
  const [early, late] = [await play(['ann']), await play(['bob', 'ann'])];
  await finalize(early, EVENING);
  await finalize(late, at(25 * 60));
  await send(25 * 60 + 15);
  assert.match(emails.find((e) => e.to.startsWith('ann'))!.subject, /2nd of 2/);
});

test('both games finalized within the 15 minutes: still one email', async () => {
  await person('ann');
  const [early, late] = [await play(['ann']), await play(['ann'])];
  await finalize(early, EVENING);
  await finalize(late, at(5));
  await send(30);
  assert.equal(emails.length, 1);
});

test('joining the next game before the email leaves counts, and so does being knocked out there', async () => {
  await person('ann');
  await person('bob');
  const early = await play(['ann', 'bob']);
  const late = await play([]);
  await join(late, 'bob', { knockedout_at: EVENING, ko_position: 1 });
  await finalize(early, EVENING);
  await join(late, 'ann');
  await send(15);
  assert.deepEqual([emails.length, await statuses()], [0, { ann: 'other_game', bob: 'other_game' }]);
});

test('games that do not count as active: finished, forgotten, next week, or taken out of it again', async () => {
  await person('ann');
  await play(['ann'], '2026-12-18', { status: 'integrated' });
  await play(['ann'], '2026-12-10');
  await play(['ann'], '2026-12-25');
  const left = await play(['ann']);
  await db.tournamentDraftPlayer.deleteMany({ where: { tournament_draft_id: left } });
  await finalize(await play(['ann']), EVENING);
  await send(15);
  assert.deepEqual(sentTo(), ['ann']);
});

test('reopening: waiting emails stop, and posting again never sends a second one', async () => {
  await person('ann');
  const game = await play(['ann']);
  await finalize(game, EVENING);
  await reopen(game);
  await send(20);
  assert.equal(emails.length, 0);
  await finalize(game, at(30));
  await send(44);
  assert.equal(emails.length, 0, 'the 15 minutes start again');
  await send(45);
  assert.equal(emails.length, 1);
  await reopen(game);
  await finalize(game, at(60));
  await send(90);
  assert.equal(emails.length, 1);
});

test('reopening after a skip: the email comes if the other game sent none, and not if it did', async () => {
  for (const otherFirst of [true, false]) {
    await db.gameFeedback.deleteMany();
    await db.players_v2.deleteMany({ where: { appearances: { none: {} } } });
    const uid = `p-${otherFirst}`;
    emails = [];
    await person(uid);
    const [a, b] = [await play([uid]), await play([uid])];
    await finalize(a, EVENING); // skipped: also in b
    if (otherFirst) {
      await finalize(b, at(60));
      await send(75);
      await reopen(a);
    } else {
      await reopen(a);
      await finalize(b, at(60)); // skipped: also in a, which is open again
      await send(75);
    }
    await finalize(a, at(90));
    await send(105);
    assert.equal(emails.length, 1, `other game first: ${otherFirst}`);
  }
});

test('old games, and emails that waited too long, send nothing', async () => {
  await person('ann');
  await finalize(await play(['ann'], '2026-12-10'), EVENING);
  assert.equal(await db.gameFeedback.count(), 0);
  await finalize(await play(['ann']), EVENING);
  await send(25 * 60);
  assert.deepEqual([emails.length, await statuses()], [0, { ann: 'too_late' }]);
});

test('mail trouble: tried again only if nothing can have left', async () => {
  await person('ann');
  await finalize(await play(['ann']), EVENING);
  let tries = 0;
  mailServer = async () => { tries++; throw Object.assign(new Error('no'), { code: 'EAUTH' }); };
  for (const minutes of [15, 16, 25, 35, 45, 90]) await send(minutes);
  assert.deepEqual([tries, await statuses()], [3, { ann: 'failed' }]);

  await db.gameFeedback.deleteMany();
  tries = 0;
  await finalize(await play(['ann']), EVENING);
  mailServer = async () => { tries++; throw new Error('connection lost'); };
  for (const minutes of [15, 30, 60]) await send(minutes);
  assert.deepEqual([tries, await statuses()], [1, { ann: 'failed' }]);
});

/** The owner, signed in on the site. */
async function signIn() {
  const jar = new Map<string, string>();
  const call = async (url: string, init: RequestInit = {}) => {
    const response = await fetch(ON + url, { redirect: 'manual', ...init, headers: { ...init.headers, cookie: [...jar].map((c) => c.join('=')).join('; ') } });
    for (const cookie of response.headers.getSetCookie()) {
      const [, key, value] = /^([^=]+)=([^;]*)/.exec(cookie)!;
      jar.set(key, value);
    }
    return response;
  };
  const { csrfToken } = await (await call('/api/auth/csrf/')).json();
  await call('/api/auth/callback/credentials/', {
    method: 'POST', body: new URLSearchParams({ csrfToken, email: 'boss@players.test', password: 'only-a-test', leagueSlug: 'aces', json: 'true' }),
  });
  const post = async (url: string) => {
    const response = await call(url, { method: 'POST' });
    assert.equal(response.status, 200, `${url}: ${await response.clone().text()}`);
  };
  return { call, post };
}

test('on the site: finalizing and reopening a real tournament, and the profile switch', async () => {
  const password_hash = await bcrypt.hash('only-a-test', 4);
  await person('boss', { password_hash });
  await person('ann');
  await person('bob');
  await db.league_roles.create({ data: { league_id: 1, player_uid: 'boss', role: 'owner' } });
  const today = '2026-12-18'; // on the server's clock
  const game = await play(['ann'], today);
  await join(game, 'bob', { knockedout_at: new Date(), hitman_name: 'ann', hitman_uid: 'ann' });
  await play(['bob'], today);

  const { call, post } = await signIn();
  await post(`/api/tournament-drafts/${game}/integrate/`);
  assert.deepEqual(await statuses(), { ann: 'queued', bob: 'other_game' });
  await post(`/api/tournament-drafts/${game}/revert/`);
  assert.deepEqual(await statuses(), { bob: 'other_game' });
  // Reopening deletes the game, so its id is gone; finalizing again fills in the new one
  const gameIds = async () => (await db.gameFeedback.findMany()).map((r) => r.game_id);
  assert.deepEqual(await gameIds(), [null]);
  await post(`/api/tournament-drafts/${game}/integrate/`);
  const { id } = await db.games.findFirstOrThrow({ where: { tournament_draft_id: game } });
  assert.deepEqual(await gameIds(), [id, id]);

  const patch = (body: object) => call('/api/profile/', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const choice = async () => (await (await call('/api/profile/')).json()).email_contact_status;
  assert.equal((await patch({ nickname: 'Boss' })).status, 200);
  assert.equal(await choice(), null, 'saving a profile is not a choice');
  await patch({ nickname: 'Boss', email_contact_status: 'out' });
  assert.equal(await choice(), 'out');
  await patch({ nickname: 'Boss' });
  assert.equal(await choice(), 'out');
  assert.equal((await patch({ email_contact_status: 'maybe' })).status, 400);
  assert.ok(!/@players\.test/.test(log.split('\n').filter((l) => l.includes('[result-email]')).join()));
});

test('on the site: reopening keeps every player, and finalizing again uses the same ones', async () => {
  await person('boss', { password_hash: await bcrypt.hash('only-a-test', 4) });
  await db.league_roles.create({ data: { league_id: 1, player_uid: 'boss', role: 'owner' } });
  await person('registered', { password_hash: 'theirs' });
  await person('existing', { email: null });
  await person('regular', { email: null });
  // Checking in as a new player already creates the player (lib/tournament/addPlayer.ts)
  await person('walkin', { email: null });
  await person('claimed', { password_hash: 'theirs' }); // was new, has registered since
  await finalize(await play(['regular']), EVENING);
  const game = await play(['registered', 'existing', 'regular']);
  const out = (minutes: number) => ({ knockedout_at: at(minutes), hitman_name: 'registered', hitman_uid: 'registered' });
  await db.tournamentDraftPlayer.updateMany({ where: { tournament_draft_id: game, player_uid: { not: 'registered' } }, data: out(1) });
  await join(game, 'walkin', { is_new_player: true, ...out(2) });
  await join(game, 'claimed', { is_new_player: true, ...out(3) });
  // An entry without a player yet: finalizing creates that one
  await db.tournamentDraftPlayer.create({ data: { tournament_draft_id: game, player_name: 'Late Larry', is_new_player: true, t_assign: 1, ...out(4) } });
  const other = await play(['existing', 'walkin']);

  const players = () => db.players_v2.findMany({ orderBy: { id: 'asc' }, select: { id: true, uid: true, first_name: true, email: true, password_hash: true } });
  const entries = (id: number) => db.tournamentDraftPlayer.findMany({ where: { tournament_draft_id: id }, orderBy: { id: 'asc' }, select: { player_name: true, player_uid: true, is_new_player: true } });
  const results = async () => (await db.appearances.findMany({ where: { games: { tournament_draft_id: game } }, orderBy: { placement: 'asc' } })).map((a) => [a.player_id, a.placement, a.points]);
  const knockouts = async () => (await db.knockouts.findMany({ where: { games: { tournament_draft_id: game } }, orderBy: { id: 'asc' } })).map((k) => [k.hitman, k.victim]);

  const before = await players();
  const { post } = await signIn();
  await post(`/api/tournament-drafts/${game}/integrate/`);
  const finalized = { players: await players(), entries: await entries(game), other: await entries(other), results: await results(), knockouts: await knockouts() };
  assert.equal(finalized.players.length, before.length + 1, 'only Larry is created');
  assert.deepEqual([finalized.results.length, finalized.knockouts.length], [6, 5]);

  for (let round = 0; round < 2; round++) {
    await post(`/api/tournament-drafts/${game}/revert/`);
    assert.deepEqual(await players(), finalized.players);
    assert.deepEqual([await entries(game), await entries(other)], [finalized.entries, finalized.other]);
    assert.deepEqual([await results(), await knockouts()], [[], []]);
    assert.equal(await db.games.count({ where: { tournament_draft_id: game } }), 0);
    await post(`/api/tournament-drafts/${game}/integrate/`);
    assert.deepEqual(
      { players: await players(), entries: await entries(game), other: await entries(other), results: await results(), knockouts: await knockouts() },
      finalized
    );
  }
});
