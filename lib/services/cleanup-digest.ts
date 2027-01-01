import type { McpCleanupRun, Prisma } from '@prisma/client';
import { renderCleanupEmail } from '@/lib/cleanup-email';
import { splitDismissed, StoredFinding, toStoredFindings } from '@/lib/cleanup-findings';
import { canSendAutomaticEmail, isEmailAddress, sendEmail, wasSurelyNotSent } from '@/lib/email';
import { getLeagueConfig, parseLeagueConfig } from '@/lib/league-config';
import { adminBase, adminPageLink } from '@/lib/mcp/admin-pages';
import { getMcpLeague } from '@/lib/mcp/config';
import { checkPage, findProblemsIn, LIMITS } from '@/lib/mcp/hygiene';
import { prisma } from '@/lib/prisma';
import { loadDismissals } from '@/lib/services/cleanup-dismissals';
import { isUniqueViolation, ServiceError } from '@/lib/services/errors';

/**
 * The weekly cleanup check, for every active league: the checks of the cleanup
 * report, stored for the admin dashboard, and an email to the league's owners if
 * they turned it on (weeklyCleanupEmail, off by default).
 *
 * The week starts on Monday in the league's time zone. The check is due from
 * Monday 9:00, the email only until 21:00 that day. If the server was down, the
 * check still runs when it is back, for the current week only, and the email is
 * skipped once it is late. So there is never a pile of old emails.
 *
 * Never twice: the week is claimed in the database before the checks run, and
 * each email before it is sent. If the server stops halfway, the next one takes
 * the run over after LEASE_MINUTES. An email that may have left is not sent again:
 * a missed email is better than two.
 */

const START_HOUR = 9;
const EMAIL_UNTIL_HOUR = 21;
const LEASE_MINUTES = 20;
/** For the checks of a week, and for each email. Retries are LEASE_MINUTES apart. */
const MAX_ATTEMPTS = 3;

type Clock = () => Date;
interface League {
  id: number;
  name: string;
  slug: string;
}

const log = (event: string, details: Record<string, string | number>) =>
  console.log(`[cleanup] ${event} ${JSON.stringify(details)}`);

/** Enough to find the cause, never an email address or other text from the database. */
const errorCode = (error: unknown) =>
  String((error as { code?: unknown })?.code ?? (error as Error)?.name ?? 'unknown').slice(0, 40);

// ---------------------------------------------------------------- the calendar

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/**
 * The league's week (its Monday, YYYY-MM-DD) and how far into it the clock on the
 * wall is. Wall clock on purpose: 9:00 stays 9:00 when daylight saving changes.
 */
export function leagueWeek(now: Date, timezone: string): { week: string; hour: number } {
  const format = (timeZone: string) =>
    new Intl.DateTimeFormat('en-US', {
      timeZone, weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23',
    }).formatToParts(now);
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = format(timezone);
  } catch {
    parts = format('UTC'); // as the checks do
  }
  const part = (type: string) => parts.find((p) => p.type === type)!.value;
  const weekday = WEEKDAYS.indexOf(part('weekday'));
  const monday = new Date(Date.UTC(Number(part('year')), Number(part('month')) - 1, Number(part('day')) - weekday));
  return { week: monday.toISOString().slice(0, 10), hour: weekday * 24 + Number(part('hour')) };
}

// ---------------------------------------------------------------- the weekly run

/**
 * Runs every check that is due, one league after the other and one query at a
 * time, so a live game never notices. Safe to call as often as you like.
 */
export async function runDueCleanups(clock: Clock = () => new Date()): Promise<void> {
  const leagues = await prisma.leagues.findMany({
    where: { is_active: true },
    select: { id: true, name: true, slug: true, league_settings: true },
    orderBy: { id: 'asc' },
  });
  const due = leagues.flatMap(({ league_settings, ...league }) => {
    const { timezone } = parseLeagueConfig(league_settings, league.id);
    const { week, hour } = leagueWeek(clock(), timezone);
    return hour >= START_HOUR ? [{ league, week }] : [];
  });
  if (due.length === 0) return;

  const finished = await prisma.mcpCleanupRun.findMany({
    where: { week: { in: [...new Set(due.map((d) => d.week))] }, status: { not: 'running' } },
    select: { league_id: true, week: true },
  });
  const isFinished = new Set(finished.map((run) => `${run.league_id} ${run.week}`));
  for (const { league, week } of due) {
    if (isFinished.has(`${league.id} ${week}`)) continue;
    try {
      await runLeague(league, week, clock);
    } catch (error) {
      // Left as "running": tried again later, up to MAX_ATTEMPTS. The other leagues go on.
      log('failed', { league: league.slug, error: errorCode(error) });
    }
  }
}

/** Claims the league's week, or takes over a run that stopped. Null: it is someone else's, or over. */
async function claimWeek(league: League, week: string, now: Date): Promise<McpCleanupRun | null> {
  const id = { league_id: league.id, week };
  const run = await prisma.mcpCleanupRun.findUnique({ where: { league_id_week: id } });
  if (!run) {
    try {
      return await prisma.mcpCleanupRun.create({ data: { ...id, status: 'running', claimed_at: now } });
    } catch (error) {
      if (isUniqueViolation(error)) return null;
      throw error;
    }
  }
  if (run.status !== 'running' || run.claimed_at.getTime() > now.getTime() - LEASE_MINUTES * 60_000) return null;

  const isOver = run.attempts >= MAX_ATTEMPTS;
  const data = isOver
    ? run.findings === null
      ? { status: 'failed' }
      : { status: 'done', email_result: 'failed' }
    : { attempts: run.attempts + 1, claimed_at: now };
  // Of two servers taking it over, only one still finds the old number
  const { count } = await prisma.mcpCleanupRun.updateMany({
    where: { id: run.id, status: 'running', attempts: run.attempts },
    data,
  });
  if (count !== 1) return null;
  if (isOver) log('given up', { league: league.slug, week });
  return isOver ? null : { ...run, attempts: run.attempts + 1 };
}

/** Everything the checks find. Dismissed findings too: an owner may restore them during the week. */
const checkLeague = async (league: League) =>
  toStoredFindings(await findProblemsIn(league, { oneAtATime: true, examples: LIMITS.storedExamples }));

const withoutDismissed = async (league: League, findings: StoredFinding[]) =>
  splitDismissed(findings, await loadDismissals(league.id)).open;

async function runLeague(league: League, week: string, clock: Clock): Promise<void> {
  const run = await claimWeek(league, week, clock());
  if (!run) return;
  /** Saves progress. False when another server took the run over meanwhile: then stop. */
  const save = async (data: Prisma.McpCleanupRunUpdateManyMutationInput) =>
    (await prisma.mcpCleanupRun.updateMany({ where: { id: run.id, status: 'running', attempts: run.attempts }, data })).count === 1;

  let findings = readFindings(run.findings);
  if (!findings) {
    findings = await checkLeague(league);
    if (!(await save({ findings: JSON.stringify(findings), checked_at: clock() }))) return;
  }

  const finish = async (email_result: string) => {
    if (await save({ status: 'done', email_result })) {
      log('done', { league: league.slug, week, findings: findings.length, email: email_result });
    }
  };
  // Read now, not when the run began: turned off means off
  const config = await getLeagueConfig(league.id);
  if (config.weeklyCleanupEmail !== true) return finish('off');
  const open = await withoutDismissed(league, findings);
  if (open.length === 0) return finish('nothing_found');
  const isLate = () => {
    const local = leagueWeek(clock(), config.timezone);
    return local.week !== week || local.hour >= EMAIL_UNTIL_HOUR;
  };
  if (isLate()) return finish('too_late');
  const owners = await ownersWithEmail(league.id);
  if (owners.length === 0) return finish('no_address');

  const email = await renderFor(league, open);
  const results: EmailStatus[] = [];
  for (const owner of owners) {
    // Also shows that this run is alive, however slow the mail server is
    if (isLate() || !(await save({ claimed_at: clock() }))) break;
    results.push(await sendOnce({ league_id: league.id, week, kind: 'weekly', player_uid: owner.uid }, owner.email, email));
  }
  if (results.includes('retry')) return; // still "running": tried again after LEASE_MINUTES
  const sent = results.filter((status) => status === 'sent').length;
  if (sent === owners.length) return finish('sent');
  // "sending" is left from a server that stopped right there: it may have gone out
  await finish(sent > 0 ? 'partly_sent' : results.includes('sending') ? 'unclear' : results.length === 0 ? 'too_late' : 'failed');
}

// ---------------------------------------------------------------- sending

type EmailStatus = 'sending' | 'sent' | 'retry' | 'failed';
type EmailKey = { league_id: number; week: string; kind: 'weekly' | 'test'; player_uid: string };

/**
 * Sends one email, at most once. It is recorded before it is sent; only when the
 * mail server surely did not take it may it be tried again.
 */
async function sendOnce(key: EmailKey, to: string, content: Awaited<ReturnType<typeof renderFor>>): Promise<EmailStatus> {
  const claimed = await claimEmail(key);
  if (claimed !== 'claimed') return claimed;
  return deliver(key, to, content);
}

async function claimEmail(key: EmailKey): Promise<'claimed' | EmailStatus> {
  try {
    await prisma.mcpCleanupEmail.create({ data: { ...key, status: 'sending' } });
    return 'claimed';
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
  }
  const where = { league_id_week_kind_player_uid: key };
  const known = await prisma.mcpCleanupEmail.findUniqueOrThrow({ where });
  if (known.status !== 'retry') return known.status as EmailStatus;
  const { count } = await prisma.mcpCleanupEmail.updateMany({
    where: { id: known.id, status: 'retry', attempts: known.attempts },
    data: { status: 'sending', attempts: known.attempts + 1 },
  });
  return count === 1 ? 'claimed' : 'sending';
}

async function deliver(key: EmailKey, to: string, content: Awaited<ReturnType<typeof renderFor>>): Promise<EmailStatus> {
  let status: EmailStatus = 'sent';
  try {
    await sendEmail({ to, ...content });
  } catch (error) {
    log('email not sent', { league: key.league_id, kind: key.kind, error: errorCode(error) });
    status = wasSurelyNotSent(error) ? 'retry' : 'failed';
  }
  const where = { league_id_week_kind_player_uid: key };
  if (status === 'retry') {
    const { attempts } = await prisma.mcpCleanupEmail.findUniqueOrThrow({ where });
    if (attempts >= MAX_ATTEMPTS) status = 'failed';
  }
  await prisma.mcpCleanupEmail.update({ where, data: { status } });
  return status;
}

async function renderFor(league: League, findings: StoredFinding[], isTest = false) {
  return renderCleanupEmail({
    leagueName: league.name,
    findings,
    dashboardUrl: `${adminBase(league)}/`,
    settingsPage: adminPageLink(league, 'settings'),
    pageOf: (check) => adminPageLink(league, checkPage(check)),
    hasAssistant: (await getMcpLeague({ id: league.id })) !== null,
    isTest,
  });
}

/** The league's owners who have an email address, each address once. */
async function ownersWithEmail(leagueId: number) {
  const roles = await prisma.league_roles.findMany({
    where: { league_id: leagueId, role: 'owner' },
    select: { player_uid: true },
  });
  const players = await prisma.players_v2.findMany({
    // An owner's account belongs to the league, as everywhere (isLeagueOwner)
    where: { league_id: leagueId, uid: { in: roles.map((role) => role.player_uid) } },
    select: { uid: true, email: true },
    orderBy: { id: 'asc' },
  });
  const seen = new Set<string>();
  return players.flatMap(({ uid, email }) => {
    const address = email?.trim();
    if (!isEmailAddress(address) || seen.has(address.toLowerCase())) return [];
    seen.add(address.toLowerCase());
    return [{ uid, email: address }];
  });
}

// ---------------------------------------------------------------- what the admin pages use

function readFindings(stored: string | null): StoredFinding[] | null {
  try {
    const findings = stored === null ? null : JSON.parse(stored);
    return Array.isArray(findings) ? findings : null;
  } catch {
    return null;
  }
}

/** The last stored check of a league, or null before the first one. */
export async function latestCleanup(leagueId: number) {
  const run = await prisma.mcpCleanupRun.findFirst({
    where: { league_id: leagueId, findings: { not: null } },
    orderBy: { week: 'desc' },
    select: { checked_at: true, findings: true },
  });
  const findings = readFindings(run?.findings ?? null);
  return run?.checked_at && findings ? { checkedAt: run.checked_at, findings } : null;
}

/**
 * Sends this week's email to the owner who asks, and to nobody else, whether or
 * not the weekly email is on. Once a week per owner; the caller has checked that
 * this is an owner of the league. Throws ServiceError with a text for the owner.
 */
export async function sendTestDigest(leagueId: number, ownerUid: string, clock: Clock = () => new Date()) {
  if (!canSendAutomaticEmail()) throw new ServiceError('Emails are only sent from the live site.', 503);
  const [league, owner, config] = await Promise.all([
    prisma.leagues.findUniqueOrThrow({ where: { id: leagueId }, select: { id: true, name: true, slug: true } }),
    prisma.players_v2.findUnique({ where: { uid: ownerUid }, select: { email: true } }),
    getLeagueConfig(leagueId),
  ]);
  const address = owner?.email?.trim();
  if (!isEmailAddress(address)) throw new ServiceError('Your account has no email address to send it to.');

  const { week } = leagueWeek(clock(), config.timezone);
  const key: EmailKey = { league_id: leagueId, week, kind: 'test', player_uid: ownerUid };
  const claimed = await claimEmail(key);
  if (claimed !== 'claimed') {
    throw new ServiceError('You already sent yourself a test this week. You can send another one next week.', 429);
  }

  // This week's stored findings if there are any, so it matches the real email
  let content: Awaited<ReturnType<typeof renderFor>>;
  try {
    const run = await prisma.mcpCleanupRun.findUnique({ where: { league_id_week: { league_id: leagueId, week } } });
    const findings =
      readFindings(run?.findings ?? null) ?? (await checkLeague(league));
    content = await renderFor(league, await withoutDismissed(league, findings), true);
  } catch (error) {
    // Nothing left the server, so it may be asked for again
    await prisma.mcpCleanupEmail.update({ where: { league_id_week_kind_player_uid: key }, data: { status: 'retry' } });
    throw error;
  }
  const status = await deliver(key, address, content);
  if (status !== 'sent') throw new ServiceError('The email could not be sent. Try again later.', 502);
}

// ---------------------------------------------------------------- the schedule

const TICK_MINUTES = 10;

/**
 * Looks every few minutes for leagues whose weekly check is due. Started once,
 * by instrumentation.ts, when the server starts. Only the live site does this: a
 * copy run on a developer's computer may be using the live database.
 */
export function startWeeklyCleanups(): void {
  // Tests run it faster, with their own time and a fake email sender
  const test = (globalThis as { cleanupScheduleForTests?: { everyMs: number; clock: Clock } }).cleanupScheduleForTests;
  if (!test && !canSendAutomaticEmail()) return;
  const everyMs = test?.everyMs ?? TICK_MINUTES * 60_000;
  let lastProblem = '';

  const tick = async () => {
    try {
      await runDueCleanups(test?.clock);
      lastProblem = '';
    } catch (error) {
      // Such as a missing table. Said once, not every few minutes
      const problem = errorCode(error);
      if (problem !== lastProblem) console.error(`[cleanup] The weekly check cannot run (${problem}). The site is not affected.`);
      lastProblem = problem;
    }
    schedule();
  };
  // One after the other: a slow run never overlaps the next
  const schedule = () => void setTimeout(tick, everyMs).unref();
  schedule();
}
