// The weekly cleanup check, its email, and the dashboard that shows the findings:
// the service on its own with a made-up time, then the real server.
//
//   npm run build && npm run build:server && npm run test:mcp
//
// Uses a throwaway database and a fake mail server. SMTP points at a local port
// that counts connections, which proves that nothing uses the real mail settings.
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import type { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { createTestDatabase } from './database.mjs';

const root = path.resolve(import.meta.dirname, '../..');
const SITE = 'https://site.test';
const password = randomBytes(12).toString('hex');
interface Email { to: string; subject: string; text: string; html: string }

let db: PrismaClient;
let dir: string;
let digest: typeof import('../../lib/services/cleanup-digest');
let mail: typeof import('../../lib/email');
let render: typeof import('../../lib/cleanup-email').renderCleanupEmail;
let smtp: net.Server;
let smtpConnections = 0;
const servers: ChildProcess[] = [];

let emails: Email[] = [];
/** What the fake mail server does with an email. */
let onSend: (email: Email) => Promise<void> | void = () => {};
const fakeSender = async (email: Email) => {
  await onSend(email);
  emails.push(email);
};
const globals = globalThis as {
  prisma?: PrismaClient;
  sendEmailForTests?: typeof fakeSender;
  cleanupScheduleForTests?: { everyMs: number; clock: () => Date };
};

const HTML_NAME = `Aces <b>"Bold"</b> & 'Co'`;
const OWNERS = [
  ['u-owner', 1, 'owner', 'olive@aces.test'],
  ['u-owner2', 1, 'owner', 'oscar@aces.test'],
  ['u-owner3', 1, 'owner', 'OLIVE@aces.test'], // the same address: one email
  ['u-owner4', 1, 'owner', null],
  ['u-owner5', 1, 'owner', 'a@aces.test, b@elsewhere.test'], // not one address: never used
  ['u-admin', 1, 'admin', 'adam@aces.test'],
  ['u-kings', 2, 'owner', 'kenny@kings.test'],
  ['u-clean', 3, 'owner', 'cleo@clean.test'],
] as const;

before(async () => {
  smtp = net.createServer((socket) => {
    smtpConnections++;
    socket.on('error', () => {});
    socket.end();
  });
  await new Promise<void>((resolve) => smtp.listen(0, '127.0.0.1', resolve));
  Object.assign(process.env, {
    SMTP_HOST: '127.0.0.1', SMTP_PORT: String((smtp.address() as net.AddressInfo).port),
    SMTP_USER: 'real-user', SMTP_PASSWORD: 'real-password', NEXTAUTH_URL: SITE, MCP_ENABLED_LEAGUES: 'aces',
  });
  ({ dir, db } = await createTestDatabase());
  globals.prisma = db;
  digest = await import('../../lib/services/cleanup-digest');
  mail = await import('../../lib/email');
  render = (await import('../../lib/cleanup-email')).renderCleanupEmail;

  await db.leagues.createMany({
    data: [{ id: 1, name: HTML_NAME, slug: 'aces' }, { id: 2, name: 'Kings League', slug: 'kings' }, { id: 3, name: 'Clean League', slug: 'clean' }],
  });
  const password_hash = await bcrypt.hash(password, 4);
  for (const [i, [uid, league_id, role, email]] of OWNERS.entries()) {
    const first_name = ['Olive', 'Oscar', 'Petra', 'Quentin', 'Rosa', 'Adam', 'Kenny', 'Cleo'][i];
    await db.players_v2.create({ data: { uid, league_id, first_name, last_name: `Boss${first_name}`, email, password_hash } });
    await db.league_roles.create({ data: { league_id, player_uid: uid, role } });
  }
  // Owner of Kings by role, but the account is in Clean League: not an owner anywhere else on the site either
  await db.league_roles.create({ data: { league_id: 2, player_uid: 'u-clean', role: 'owner' } });

  // Something to clean up in Aces and Kings: an unfinished tournament, a venue without a location
  const days = (n: number) => new Date(new Date(Date.now() + n * 86400_000).toISOString().slice(0, 10));
  for (const league_id of [1, 2]) {
    await db.venues.create({ data: { id: league_id, league_id, name: `<i>Hall ${league_id}</i>` } });
    await db.tournamentDraft.create({
      data: { league_id, venue_id: league_id, venue: 'x', director_name: 'PRIVATE director', tournament_date: days(-5), game_started: false, status: 'in_progress' },
    });
  }
  await db.players_v2.createMany({
    data: ['Doppel', 'doppel'].map((first_name, i) => ({ uid: `u-dup${i}`, league_id: 1, first_name, last_name: 'Ganger' })),
  });
});

after(async () => {
  for (const server of servers) server.kill();
  smtp?.close();
  await db?.$disconnect();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await db.mcpCleanupRun.deleteMany();
  await db.mcpCleanupEmail.deleteMany();
  await db.mcpCleanupDismissal.deleteMany();
  await setEmail(1, true);
  await setEmail(2, true);
  await setEmail(3, true);
  emails = [];
  onSend = () => {};
  globals.sendEmailForTests = fakeSender;
});

// ---------------------------------------------------------------- helpers

const setEmail = (id: number, weeklyCleanupEmail: unknown, timezone = 'America/New_York') =>
  db.leagues.update({ where: { id }, data: { league_settings: JSON.stringify({ timezone, weeklyCleanupEmail }) } });
/** Monday, December 14, 2026 in New York (UTC-5) at this time. */
const monday = (time: string, week = '2026-12-14') => new Date(`${week}T${time}:00-05:00`);
const runAt = (now: Date) => digest.runDueCleanups(() => now);
const runs = async () =>
  (await db.mcpCleanupRun.findMany({ orderBy: [{ week: 'asc' }, { league_id: 'asc' }] })).map((r) => [r.league_id, r.week, r.status, r.email_result]);
const sentTo = () => emails.map((email) => email.to).sort();
const failure = (code: string, more = {}) => Object.assign(new Error('mail problem'), { code, ...more });

/** Keeps what is printed during `run`, so tests can look at it. */
async function printed(run: () => Promise<unknown>) {
  const { log, error } = console;
  const lines: string[] = [];
  console.log = console.error = (...args: unknown[]) => void lines.push(args.map(String).join(' '));
  try {
    await run();
  } finally {
    Object.assign(console, { log, error });
  }
  return lines;
}

// ---------------------------------------------------------------- who gets what

test('off by default: the check is stored, no email is sent', async () => {
  const { DEFAULT_LEAGUE_CONFIG } = await import('../../types/league-config');
  assert.equal(DEFAULT_LEAGUE_CONFIG.weeklyCleanupEmail, false);
  await db.leagues.updateMany({ data: { league_settings: null } }); // a league that never chose anything
  await runAt(monday('09:00'));
  assert.deepEqual(emails, []);
  assert.equal(await db.mcpCleanupEmail.count(), 0);
  assert.deepEqual(await runs(), [[1, '2026-12-14', 'done', 'off'], [2, '2026-12-14', 'done', 'off'], [3, '2026-12-14', 'done', 'off']]);
  const stored = await digest.latestCleanup(1);
  assert.ok(stored!.findings.some((f) => f.check === 'stuck_tournaments'));

  // Only exactly "true" counts as on
  await db.mcpCleanupRun.deleteMany();
  for (const value of ['true', 1, 'false', null]) {
    await setEmail(1, value);
    await runAt(monday('09:00'));
    await db.mcpCleanupRun.deleteMany();
  }
  assert.deepEqual(emails, []);
});

test('only owners with one valid address get it, each address once, and nothing to report sends nothing', async () => {
  await runAt(monday('09:00'));
  assert.deepEqual(sentTo(), ['kenny@kings.test', 'olive@aces.test', 'oscar@aces.test']);
  assert.deepEqual((await runs()).map((r) => r[3]), ['sent', 'sent', 'nothing_found']);
  assert.ok(emails.filter((e) => e.to.endsWith('kings.test')).every((e) => !e.html.includes('Aces')));

  await db.mcpCleanupRun.deleteMany();
  await db.mcpCleanupEmail.deleteMany();
  await db.players_v2.updateMany({ where: { uid: 'u-kings' }, data: { email: null } });
  await runAt(monday('09:00'));
  assert.equal((await runs())[1][3], 'no_address');
  await db.players_v2.updateMany({ where: { uid: 'u-kings' }, data: { email: 'kenny@kings.test' } });
});

test('the email: medium first, counts and links, escaped, and no player names', async () => {
  await runAt(monday('09:00'));
  const { subject, text, html } = emails.find((e) => e.to === 'olive@aces.test')!;
  assert.equal(subject, `${HTML_NAME}: 3 things to clean up this week`);
  assert.ok(text.indexOf('1 tournament not finalized') < text.indexOf('When you have time:'));
  assert.ok(text.indexOf('When you have time:') < text.indexOf('1 pair of players who may be the same person'));
  assert.match(text, /1 tournament not finalized\n {2}Tournament Entry: https:\/\/site\.test\/l\/aces\/admin\/tournament-entry\/\n/);
  assert.match(text, /ask your connected AI assistant "What needs cleaning up\?"/);
  assert.match(text, /turn that off on the Identity page:\nhttps:\/\/site\.test\/l\/aces\/admin\/settings\//);
  assert.match(html, /turn that off on the <a href="https:\/\/site\.test\/l\/aces\/admin\/settings\/"[^>]*>Identity page<\/a>\./);
  assert.ok(html.includes('Aces &lt;b&gt;&quot;Bold&quot;&lt;/b&gt; &amp; &#39;Co&#39;'));
  assert.ok(!html.includes('<b>') && !html.includes('<i>'));
  for (const secret of ['oppel', 'Ganger', 'Boss', 'u-', 'PRIVATE', '@']) {
    assert.ok(!`${text}${html}`.includes(secret), `contains ${secret}`);
  }
  // Kings can't connect an assistant, so it isn't told to ask one
  assert.ok(!emails.find((e) => e.to === 'kenny@kings.test')!.text.includes('assistant'));
  // What is stored has no names either
  const stored = (await db.mcpCleanupRun.findFirst({ where: { league_id: 1 } }))!.findings!;
  assert.ok(stored.includes('duplicate_players') && !/oppel|Ganger|Boss|PRIVATE/.test(stored));

  const odd = render({
    leagueName: 'A\r\nBcc: x@y.test\u0007 "><script>', findings: [], dashboardUrl: 'https://s.test/a/', settingsPage: { name: 'Identity', url: 'https://s.test/a/settings/' }, pageOf: () => ({ name: '', url: '' }), hasAssistant: false, isTest: true,
  });
  assert.equal(odd.subject, '[Test] A Bcc: x@y.test "><script>: nothing to clean up');
  assert.ok(!odd.html.includes('<script') && !odd.text.includes('\nBcc'));
});

// ---------------------------------------------------------------- when

test('the week and the hour follow the wall clock of the league, also when daylight saving changes', () => {
  const at = (iso: string, zone: string) => digest.leagueWeek(new Date(iso), zone);
  // Before and after the clocks change (Sunday, March 8 and November 1, 2026), 9:00 is another UTC hour
  assert.deepEqual(at('2026-03-02T14:00:00Z', 'America/New_York'), { week: '2026-03-02', hour: 9 });
  assert.deepEqual(at('2026-03-09T13:00:00Z', 'America/New_York'), { week: '2026-03-09', hour: 9 });
  assert.deepEqual(at('2026-03-09T12:59:00Z', 'America/New_York').hour, 8);
  assert.deepEqual(at('2026-11-02T14:00:00Z', 'America/New_York'), { week: '2026-11-02', hour: 9 });
  // Phoenix has no daylight saving
  assert.deepEqual(at('2026-07-06T16:00:00Z', 'America/Phoenix'), { week: '2026-07-06', hour: 9 });
  // Monday in New York, still Sunday in Honolulu; and across the new year
  assert.deepEqual(at('2026-12-14T06:00:00Z', 'America/New_York'), { week: '2026-12-14', hour: 1 });
  assert.deepEqual(at('2026-12-14T06:00:00Z', 'Pacific/Honolulu'), { week: '2026-12-07', hour: 6 * 24 + 20 });
  assert.equal(at('2027-01-01T18:00:00Z', 'America/Chicago').week, '2026-12-28');
  assert.deepEqual(at('2026-12-14T09:00:00Z', 'Not/AZone'), { week: '2026-12-14', hour: 9 });
});

test('each league at its own 9:00, not before', async () => {
  await setEmail(2, true, 'America/Los_Angeles');
  await runAt(monday('08:59'));
  assert.deepEqual(await runs(), []);
  await runAt(monday('09:00'));
  assert.ok(!sentTo().includes('kenny@kings.test'));
  await runAt(monday('11:59'));
  assert.ok(!sentTo().includes('kenny@kings.test'));
  await runAt(monday('12:00'));
  assert.deepEqual(sentTo(), ['kenny@kings.test', 'olive@aces.test', 'oscar@aces.test']);
});

test('once a week: run after run, two at the same time, and the next week again', async () => {
  await Promise.all([runAt(monday('09:00')), runAt(monday('09:00')), runAt(monday('09:00'))]);
  for (const time of ['09:10', '12:00', '20:50']) await runAt(monday(time));
  await runAt(monday('09:00', '2026-12-16'));
  assert.equal(emails.length, 3);
  // A new time zone in the same week doesn't bring a second one
  await setEmail(1, true, 'Pacific/Honolulu');
  await runAt(monday('15:00'));
  assert.equal(emails.length, 3);
  await setEmail(1, true);

  await runAt(monday('09:00', '2026-12-21'));
  assert.equal(emails.length, 6);
});

test('after a long downtime: one check for this week, no late email, no catching up', async () => {
  await runAt(monday('09:00', '2026-11-16'));
  emails = [];
  await runAt(monday('21:00')); // Monday evening, four weeks later
  assert.deepEqual(emails, []);
  assert.deepEqual((await runs()).filter((r) => r[1] !== '2026-11-16').map((r) => [r[1], r[3]]), [
    ['2026-12-14', 'too_late'], ['2026-12-14', 'too_late'], ['2026-12-14', 'nothing_found'],
  ]);
  assert.equal((await digest.latestCleanup(1))!.checkedAt.getTime(), monday('21:00').getTime());
  // Turned on or deployed on a Thursday: the dashboard is filled, the email waits for Monday
  await db.mcpCleanupRun.deleteMany();
  await runAt(monday('10:00', '2026-12-17'));
  assert.equal((await runs()).length, 3);
  assert.deepEqual(emails, []);
  // Back within the day: not lost
  await db.mcpCleanupRun.deleteMany();
  await runAt(monday('20:59'));
  assert.equal(emails.length, 3);
});

// ---------------------------------------------------------------- when things go wrong

test('a server that stops halfway: the next one finishes the week, without a second email', async () => {
  // Stopped during the checks: nothing was sent yet
  const claimed = { week: '2026-12-14', status: 'running', claimed_at: monday('09:00') };
  await db.mcpCleanupRun.create({ data: { ...claimed, league_id: 1 } });
  await runAt(monday('09:10'));
  assert.deepEqual(sentTo(), ['kenny@kings.test'], 'the first one may still be busy');
  await runAt(monday('09:20'));
  assert.deepEqual(sentTo(), ['kenny@kings.test', 'olive@aces.test', 'oscar@aces.test']);

  // Stopped while sending to Olive: hers may have gone out, so only Oscar gets one
  emails = [];
  await db.mcpCleanupRun.deleteMany();
  await db.mcpCleanupEmail.deleteMany();
  const findings = JSON.stringify([{ check: 'stuck_tournaments', severity: 'medium', count: 7, examples: [] }]);
  await db.mcpCleanupRun.create({ data: { ...claimed, league_id: 1, findings, checked_at: monday('09:00') } });
  await db.mcpCleanupEmail.create({ data: { league_id: 1, week: '2026-12-14', kind: 'weekly', player_uid: 'u-owner', status: 'sending' } });
  await Promise.all([runAt(monday('09:30')), runAt(monday('09:30'))]);
  assert.deepEqual(emails.filter((e) => e.to.endsWith('aces.test')).map((e) => [e.to, e.text.includes('7 tournaments not finalized')]), [['oscar@aces.test', true]]);
  assert.equal((await runs())[0][3], 'partly_sent');
});

test('a run that was taken over stops, however slow it was', async () => {
  onSend = async (email) => {
    if (email.to !== 'olive@aces.test') return;
    // Meanwhile another server takes the run over and sends the rest
    onSend = () => {};
    await runAt(monday('09:30'));
  };
  await runAt(monday('09:00'));
  assert.deepEqual(sentTo(), ['kenny@kings.test', 'olive@aces.test', 'oscar@aces.test']);
});

test('one league that fails does not stop the others, and is tried three times', async () => {
  const real = db.tournamentDraft.findMany;
  let tries = 0;
  // The first query that belongs to Aces alone
  (db.tournamentDraft as { findMany: unknown }).findMany = (args: { where?: { league_id?: number } }) => {
    if (args.where?.league_id !== 1) return real.call(db.tournamentDraft, args as never);
    tries++;
    throw Object.assign(new Error('SECRET olive@aces.test'), { code: 'P9999' });
  };
  try {
    const lines = await printed(async () => {
      for (const time of ['09:00', '09:05', '09:30', '10:00', '10:30', '11:00', '11:30']) await runAt(monday(time));
    });
    assert.equal(tries, 3);
    assert.deepEqual(sentTo(), ['kenny@kings.test']);
    assert.deepEqual((await runs())[0], [1, '2026-12-14', 'failed', null]);
    assert.ok(lines.some((l) => l.includes('P9999')) && !lines.join().includes('SECRET'));
  } finally {
    (db.tournamentDraft as { findMany: unknown }).findMany = real;
  }
});

test('a mail server that is down is tried three times; an email that may have left is not sent again', async () => {
  await setEmail(2, false);
  let tries = 0;
  onSend = () => {
    tries++;
    throw failure('ESOCKET', { syscall: 'connect' });
  };
  const lines = await printed(async () => {
    for (const time of ['09:00', '09:05', '09:20', '09:40', '10:00', '10:20', '12:00']) await runAt(monday(time));
  });
  assert.equal(tries, 2 * 3, 'two owners, three times');
  assert.deepEqual((await runs())[0], [1, '2026-12-14', 'done', 'failed']);
  assert.ok(!lines.join().includes('@'), 'no address in the log');

  // Down for a moment: the second try arrives, once
  await db.mcpCleanupRun.deleteMany();
  await db.mcpCleanupEmail.deleteMany();
  onSend = (email) => {
    if (email.to.startsWith('oscar') && emails.length < 2) {
      onSend = () => {};
      throw failure('EAUTH');
    }
  };
  for (const time of ['09:00', '09:20', '09:40']) await runAt(monday(time));
  assert.deepEqual(sentTo(), ['olive@aces.test', 'oscar@aces.test']);
  assert.equal((await runs())[0][3], 'sent');

  // The connection broke after the message was handed over
  await db.mcpCleanupRun.deleteMany();
  await db.mcpCleanupEmail.deleteMany();
  tries = 0;
  onSend = () => {
    tries++;
    throw failure('ETIMEDOUT');
  };
  for (const time of ['09:00', '09:20', '09:40']) await runAt(monday(time));
  assert.equal(tries, 2, 'one try for each owner');
});

test('turned off while a retry waits: nothing more is sent', async () => {
  onSend = () => {
    throw failure('EAUTH');
  };
  await runAt(monday('09:00'));
  onSend = () => {};
  await setEmail(1, false);
  await setEmail(2, false);
  await runAt(monday('09:20'));
  assert.deepEqual(emails, []);
});

test('without the tables the check says so once and the rest goes on', async () => {
  const real = db.mcpCleanupRun.findMany;
  (db.mcpCleanupRun as { findMany: unknown }).findMany = async () => {
    throw Object.assign(new Error('no such table'), { code: 'P2021' });
  };
  let now = monday('09:00');
  globals.cleanupScheduleForTests = { everyMs: 5, clock: () => now };
  try {
    const lines = await printed(async () => {
      digest.startWeeklyCleanups();
      await new Promise((resolve) => setTimeout(resolve, 200));
    });
    assert.deepEqual(lines, ['[cleanup] The weekly check cannot run (P2021). The site is not affected.']);
  } finally {
    now = monday('00:00'); // the timer goes on, with nothing due
    await wait(100);
    (db.mcpCleanupRun as { findMany: unknown }).findMany = real;
    globals.cleanupScheduleForTests = undefined;
  }
});

// ---------------------------------------------------------------- the test email

test('a test email goes only to the owner who asks, once a week, also when the weekly one is off', async () => {
  await setEmail(1, false);
  const ask = (uid = 'u-owner', league = 1, now = monday('15:00')) => digest.sendTestDigest(league, uid, () => now);
  await Promise.allSettled([ask(), ask(), ask()]);
  assert.deepEqual(sentTo(), ['olive@aces.test']);
  assert.match(emails[0].subject, /^\[Test\] /);
  assert.match(emails[0].text, /^This is the test email you asked for\. It was sent only to you\./);
  await assert.rejects(ask(), /already sent yourself a test this week/);
  await assert.rejects(ask('u-owner4'), /no email address/);
  await assert.rejects(ask('u-owner5'), /no email address/);
  await ask('u-owner', 1, monday('15:00', '2026-12-21'));
  assert.equal(emails.length, 2);

  // It doesn't use up the weekly email
  await setEmail(1, true);
  emails = [];
  await runAt(monday('09:00', '2026-12-21'));
  assert.ok(sentTo().includes('olive@aces.test'));

  // Nothing to report: says so, so the owner still sees that email works
  await ask('u-clean', 3);
  assert.match(emails.at(-1)!.text, /found nothing that needs attention\. In a week like this, no email is sent/);

  // A failure can be tried again, three times in all
  let tries = 0;
  onSend = () => {
    tries++;
    throw failure('EAUTH');
  };
  for (let i = 0; i < 3; i++) await assert.rejects(ask('u-owner2'), /could not be sent/);
  await assert.rejects(ask('u-owner2'), /already/);
  assert.equal(tries, 3);
});

// ---------------------------------------------------------------- dismissed findings

test('dismissed findings: out of the dashboard and the email, back when restored or when the problem is new', async () => {
  const { changeDismissal, getCleanupDashboard } = await import('../../lib/services/cleanup-dashboard');
  const box = () => getCleanupDashboard(1, true);
  const at = (now: Date) => ({ checkedAt: now.toISOString() });
  const first = monday('09:00');
  const more = [];
  for (const title of ['Second', 'Third']) {
    more.push(await db.tournamentDraft.create({
      data: { league_id: 1, venue_id: 1, venue: 'x', director_name: 'x', title, tournament_date: new Date('2026-06-01'), game_started: false, status: 'in_progress' },
    }));
  }
  try {
    await runAt(first);
    const stuck = async () => (await box()).findings.find((f) => f.check === 'stuck_tournaments');
    const before = (await stuck())!;
    assert.deepEqual([before.count, before.keys!.length, (await box()).dismissed], [3, 3, []]);

    // One item, twice at the same moment: the others stay
    const one = { check: 'stuck_tournaments', key: before.keys![0], ...at(first) };
    await Promise.all([changeDismissal('dismiss', 1, 'u-owner', one), changeDismissal('dismiss', 1, 'u-owner2', one)]);
    assert.equal(await db.mcpCleanupDismissal.count(), 1);
    assert.equal((await stuck())!.text, '2 tournaments not finalized');
    assert.ok(!(await stuck())!.keys!.includes(one.key));
    const hidden = (await box()).dismissed;
    assert.deepEqual([hidden.length, hidden[0].keys, hidden[0].examples], [1, [one.key], [before.examples[0]]]);

    // The rest of the line, then a check with a new one: only the new one shows
    await changeDismissal('dismiss', 1, 'u-owner', { check: 'stuck_tournaments', ...at(first) });
    assert.equal(await stuck(), undefined);
    more.push(await db.tournamentDraft.create({
      data: { league_id: 1, venue_id: 1, venue: 'x', director_name: 'x', title: 'Brand new', tournament_date: new Date('2026-06-02'), game_started: false, status: 'in_progress' },
    }));
    const second = monday('09:00', '2026-12-21');
    emails = [];
    await runAt(second);
    assert.equal((await stuck())!.text, '1 tournament not finalized');
    assert.match((await stuck())!.examples[0], /Brand new/);
    assert.match(emails.find((e) => e.to === 'olive@aces.test')!.text, /- 1 tournament not finalized\n/);

    // A page opened before this check can't dismiss what it never showed
    await assert.rejects(changeDismissal('dismiss', 1, 'u-owner', { check: 'stuck_tournaments', ...at(first) }), /checked again/);
    await assert.rejects(changeDismissal('dismiss', 1, 'u-owner', { check: 'stuck_tournaments', key: 'draft:999:open', ...at(second) }), /no longer in the list/);
    await assert.rejects(changeDismissal('dismiss', 1, 'u-owner', { check: 'nonsense', ...at(second) }), /no longer in the list/);

    // Everything dismissed: no email. Another league notices nothing
    for (const { check } of (await box()).findings) await changeDismissal('dismiss', 1, 'u-owner', { check, ...at(second) });
    assert.deepEqual((await box()).findings, []);
    assert.ok((await getCleanupDashboard(2, true)).findings.length > 0);
    emails = [];
    await runAt(monday('09:00', '2026-12-28'));
    assert.deepEqual(sentTo(), ['kenny@kings.test']);
    assert.equal((await runs()).find((r) => r[0] === 1 && r[1] === '2026-12-28')![3], 'nothing_found');

    // Restored: one, then all
    const third = monday('09:00', '2026-12-28');
    await changeDismissal('restore', 1, 'u-owner', { ...one, ...at(third) });
    assert.deepEqual((await stuck())!.keys, [one.key]);
    await changeDismissal('restore', 1, 'u-owner', { check: 'stuck_tournaments', ...at(third) });
    assert.equal((await stuck())!.count, 4);
    // Players are never named, here either
    assert.ok(!/oppel|Ganger|Boss/.test(JSON.stringify(await box())));
  } finally {
    await db.tournamentDraft.deleteMany({ where: { id: { in: more.map((d) => d.id) } } });
  }
});

test('a check stored before findings could be dismissed still shows, without buttons', async () => {
  const { changeDismissal, getCleanupDashboard } = await import('../../lib/services/cleanup-dashboard');
  const findings = JSON.stringify([{ check: 'stuck_tournaments', severity: 'medium', count: 7, examples: ['a', 'b'] }]);
  const checked_at = monday('09:00');
  await db.mcpCleanupRun.create({ data: { league_id: 1, week: '2026-12-14', status: 'done', claimed_at: checked_at, checked_at, findings } });
  const { findings: [finding] } = await getCleanupDashboard(1, true);
  assert.deepEqual([finding.count, finding.examples, finding.more, finding.keys], [7, ['a', 'b'], 5, null]);
  // Kings can't connect an assistant, so it isn't told to ask one
  const two = JSON.stringify([{ check: 'duplicate_players', severity: 'low', count: 2, examples: [] }]);
  await db.mcpCleanupRun.create({ data: { league_id: 2, week: '2026-12-14', status: 'done', claimed_at: checked_at, checked_at, findings: two } });
  const { findings: [kings] } = await getCleanupDashboard(2, true);
  assert.ok(!/assistant/i.test(kings.whatToDo) && /can't merge players yet/.test(kings.whatToDo));
  await assert.rejects(changeDismissal('dismiss', 1, 'u-owner', { check: 'stuck_tournaments', checkedAt: checked_at.toISOString() }), /no longer/);
});

// ---------------------------------------------------------------- the real mail server is out of reach

test('without the fake, a copy that is not the live site sends nothing and starts no schedule', async () => {
  globals.sendEmailForTests = undefined;
  const env = process.env as Record<string, string | undefined>;
  const { NODE_ENV } = env;
  const allowed = (nodeEnv: string | undefined, url: string | undefined) => {
    if (url === undefined) delete env.NEXTAUTH_URL;
    else env.NEXTAUTH_URL = url;
    env.NODE_ENV = nodeEnv;
    return mail.canSendAutomaticEmail();
  };
  try {
    assert.equal(allowed('production', 'http://localhost:3000'), false);
    assert.equal(allowed('production', 'https://localhost:3000'), false);
    assert.equal(allowed('production', undefined), false);
    assert.equal(allowed('development', SITE), false);
    assert.equal(allowed('production', SITE), true);

    allowed('production', 'http://localhost:3000');
    await assert.rejects(digest.sendTestDigest(1, 'u-owner'), /only sent from the live site/);
    const before = setTimeout;
    let timers = 0;
    globalThis.setTimeout = ((...args: Parameters<typeof setTimeout>) => (timers++, before(...args))) as typeof setTimeout;
    digest.startWeeklyCleanups();
    globalThis.setTimeout = before;
    assert.equal(timers, 0);
    assert.equal(smtpConnections, 0, 'no test so far reached the mail server of the settings');

    // The counter works: without the fake, sendEmail itself does connect
    await assert.rejects(mail.sendEmail({ to: 'x@y.test', subject: 's', text: 't', html: 'h' }));
    assert.equal(smtpConnections, 1);
  } finally {
    env.NODE_ENV = NODE_ENV;
    env.NEXTAUTH_URL = SITE;
  }
});

// ---------------------------------------------------------------- the real server

async function startServer(port: number, env: Record<string, string> = {}) {
  let output = '';
  const child = spawn(process.execPath, ['--import', path.join(root, 'tests/mcp/preload.mjs'), 'dist/server.mjs'], {
    cwd: root,
    env: {
      PATH: process.env.PATH, NODE_ENV: 'production', PORT: String(port), HOSTNAME: 'localhost',
      NEXTAUTH_URL: `http://localhost:${port}`, NEXTAUTH_SECRET: 'test-secret', MCP_TEST_DB: dir, MCP_ENABLED_LEAGUES: 'aces',
      DATABASE_URL: 'mysql://none:none@127.0.0.1:1/none', // never used; proves nothing real is
      SMTP_HOST: process.env.SMTP_HOST, SMTP_PORT: process.env.SMTP_PORT, SMTP_USER: 'real-user', SMTP_PASSWORD: 'real-password',
      ...env,
    } as NodeJS.ProcessEnv,
  });
  child.stdout.on('data', (data) => (output += data));
  child.stderr.on('data', (data) => (output += data));
  servers.push(child);
  for (let i = 0; ; i++) {
    if (await fetch(`http://localhost:${port}/api/auth/csrf/`).then((r) => r.ok, () => false)) break;
    if (i > 120) throw new Error(`Server did not start:\n${output}`);
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return { child, output: () => output };
}
const stop = (child: ChildProcess) =>
  new Promise<void>((resolve) => {
    child.once('exit', () => resolve());
    child.kill();
  });
const serverEmails = (): Email[] => {
  const file = path.join(dir, 'emails.jsonl');
  return existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line)) : [];
};
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const ip = () => ({ 'cf-connecting-ip': `test-${randomBytes(6).toString('hex')}` });

async function login(origin: string, email: string, leagueSlug: string) {
  const csrf = await fetch(`${origin}/api/auth/csrf/`, { headers: ip() });
  const { csrfToken } = await csrf.json();
  const cookie = csrf.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
  const response = await fetch(`${origin}/api/auth/callback/credentials/`, {
    method: 'POST', redirect: 'manual',
    headers: { cookie, 'content-type': 'application/x-www-form-urlencoded', ...ip() },
    body: new URLSearchParams({ csrfToken, email, password, leagueSlug, json: 'true' }),
  });
  return response.headers.getSetCookie().find((c) => c.includes('session-token='))!.split(';')[0];
}

test('the real server: two at once and a restart still send each owner one email', async () => {
  const now = { TEST_CLEANUP_NOW: monday('09:00').toISOString() };
  const [a, b] = await Promise.all([startServer(3117, now), startServer(3118, now)]);
  for (let i = 0; i < 60 && (await db.mcpCleanupRun.count({ where: { status: 'done' } })) < 3; i++) await wait(250);
  assert.deepEqual(serverEmails().map((e) => e.to).sort(), ['kenny@kings.test', 'olive@aces.test', 'oscar@aces.test'], a.output() + b.output());
  await Promise.all([stop(a.child), stop(b.child)]);
  const again = await startServer(3117, now);
  await wait(1500);
  assert.equal(serverEmails().length, 3);
  await stop(again.child);
  assert.equal(smtpConnections, 1, 'only the deliberate connection of the test above');
});

test('the dashboard and the test email: only this league, only its owners and admins', async () => {
  await runAt(monday('09:00'));
  const { child, output } = await startServer(3117);
  const origin = 'http://localhost:3117';
  const [owner, admin, kings] = await Promise.all([
    login(origin, 'olive@aces.test', 'aces'), login(origin, 'adam@aces.test', 'aces'), login(origin, 'kenny@kings.test', 'kings'),
  ]);
  const call = async (slug: string, cookie?: string, method = 'GET') => {
    const address = `${origin}/api/${slug}/admin/cleanup/${method === 'POST' ? 'test-email/' : ''}`;
    const response = await fetch(address, { method, headers: { ...ip(), ...(cookie && { cookie }) } });
    return { status: response.status, body: await response.json(), cache: response.headers.get('cache-control') };
  };

  assert.equal((await call('aces')).status, 401);
  assert.equal((await call('aces', kings)).status, 403);
  assert.equal((await call('kings', owner)).status, 403);
  assert.equal((await call('nowhere', owner)).status, 404);
  for (const cookie of [owner, admin]) {
    const { status, body, cache } = await call('aces', cookie);
    assert.equal(status, 200);
    assert.match(cache!, /no-store/);
    assert.equal(body.checkedAt, monday('09:00').toISOString());
    assert.equal(body.findings[0].severity, 'medium');
    const stuck = body.findings.find((f: { check: string }) => f.check === 'stuck_tournaments');
    assert.deepEqual([stuck.text, stuck.page.path, stuck.examples.length], ['1 tournament not finalized', 'tournament-entry', 1]);
    assert.ok(!/oppel|Ganger|Boss|PRIVATE|@/.test(JSON.stringify(body)));
  }

  // Dismissing: owners of this league only, and every admin sees the result
  const dismissal = async (slug: string, cookie: string | undefined, method: string, body: unknown) => {
    const response = await fetch(`${origin}/api/${slug}/admin/cleanup/dismissals/`, {
      method, headers: { 'content-type': 'application/json', ...ip(), ...(cookie && { cookie }) }, body: JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  };
  const line = { check: 'stuck_tournaments', checkedAt: monday('09:00').toISOString() };
  assert.deepEqual([(await call('aces', owner)).body.canDismiss, (await call('aces', admin)).body.canDismiss], [true, false]);
  for (const method of ['POST', 'DELETE']) {
    assert.equal((await dismissal('aces', undefined, method, line)).status, 401);
    assert.equal((await dismissal('aces', admin, method, line)).status, 403);
    assert.equal((await dismissal('aces', kings, method, line)).status, 403);
    assert.equal((await dismissal('aces', owner, method, { check: 1 })).status, 400);
  }
  assert.equal((await dismissal('aces', owner, 'POST', { ...line, checkedAt: monday('08:00').toISOString() })).status, 409);
  assert.equal(await db.mcpCleanupDismissal.count(), 0);
  const isStuck = (f: { check: string }) => f.check === 'stuck_tournaments';
  const after = await dismissal('aces', owner, 'POST', line);
  assert.deepEqual([after.status, after.body.findings.some(isStuck), after.body.dismissed.some(isStuck)], [200, false, true]);
  assert.equal((await db.mcpCleanupDismissal.findFirst())!.dismissed_by, 'u-owner');
  assert.ok(!(await call('aces', admin)).body.findings.some(isStuck));
  assert.ok((await dismissal('aces', owner, 'DELETE', line)).body.findings.some(isStuck));

  // Without its table: everything as before, only no buttons
  await db.$executeRawUnsafe('ALTER TABLE mcp_cleanup_dismissals RENAME TO gone_dismissals');
  try {
    const { status, body } = await call('aces', owner);
    assert.deepEqual([status, body.canDismiss, body.findings.some(isStuck)], [200, false, true]);
    assert.equal((await dismissal('aces', owner, 'POST', line)).status, 503);
  } finally {
    await db.$executeRawUnsafe('ALTER TABLE gone_dismissals RENAME TO mcp_cleanup_dismissals');
  }

  // Players who may be one person: what to do depends on who is looking
  const pairs = async (slug: string, cookie: string) =>
    (await call(slug, cookie)).body.findings.find((f: { check: string }) => f.check === 'duplicate_players');
  const forOwner = await pairs('aces', owner);
  assert.match(forOwner.whatToDo, /only be merged by chatting with your AI Assistant/);
  assert.deepEqual(forOwner.page, { name: 'AI Assistant', href: '/oauth/connections/' });
  const forAdmin = await pairs('aces', admin);
  assert.match(forAdmin.whatToDo, /Only a league owner/);
  assert.deepEqual(forAdmin.page, { name: 'Players', path: 'members' });

  // The test email: no one but an owner of this league, to their own address, once
  const before = serverEmails().length;
  assert.equal((await call('aces', undefined, 'POST')).status, 401);
  assert.equal((await call('aces', admin, 'POST')).status, 403);
  assert.equal((await call('aces', kings, 'POST')).status, 403);
  assert.equal(serverEmails().length, before);
  assert.deepEqual((await call('aces', owner, 'POST')).body, { sent: true });
  assert.equal((await call('aces', owner, 'POST')).status, 429);
  assert.deepEqual(serverEmails().slice(before).map((e) => e.to), ['olive@aces.test']);

  // Switched on and off like any other setting on the Identity page, and logged
  const save = await fetch(`${origin}/api/aces/admin/config/`, {
    method: 'PUT', headers: { cookie: owner, 'content-type': 'application/json', ...ip() }, body: JSON.stringify({ weeklyCleanupEmail: false }),
  });
  assert.equal((await save.json()).config.weeklyCleanupEmail, false);
  assert.ok(await db.mcpChangeLog.findFirst({ where: { target: 'weeklyCleanupEmail', after_value: 'false' } }));

  // Without the tables: the site works, the dashboard leaves the box out, the test email says no
  await db.$executeRawUnsafe('ALTER TABLE mcp_cleanup_runs RENAME TO gone_runs');
  await db.$executeRawUnsafe('ALTER TABLE mcp_cleanup_emails RENAME TO gone_emails');
  try {
    await stop(child);
    const bare = await startServer(3117, { TEST_CLEANUP_NOW: monday('09:00').toISOString() });
    await wait(1000);
    assert.equal((await call('aces', owner)).status, 503);
    assert.equal((await call('aces', owner, 'POST')).status, 503);
    assert.equal((await fetch(`${origin}/l/aces/`)).status, 200);
    assert.equal(bare.output().split('The weekly check cannot run').length - 1, 1);
    await stop(bare.child);
  } finally {
    await db.$executeRawUnsafe('ALTER TABLE gone_runs RENAME TO mcp_cleanup_runs');
    await db.$executeRawUnsafe('ALTER TABLE gone_emails RENAME TO mcp_cleanup_emails');
  }
  assert.ok(!output().includes('@aces.test'), 'no address in the log');
});
