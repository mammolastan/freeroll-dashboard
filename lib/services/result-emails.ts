import type { GameFeedback, Prisma } from '@prisma/client';
import { canSendAutomaticEmail, isEmailAddress, sendEmail, wasSurelyNotSent } from '@/lib/email';
import { feedbackToken } from '@/lib/feedback-token';
import { getLeagueConfig, parseLeagueConfig } from '@/lib/league-config';
import { isLeagueOwner, issuer } from '@/lib/mcp/config';
import { prisma } from '@/lib/prisma';
import { fetchPeriodRankingsInternal } from '@/lib/rankings-data';
import { renderResultEmail } from '@/lib/result-email';
import { isUniqueViolation } from '@/lib/services/errors';
import { ANSWER_DAYS, isTest, viewFeedback } from '@/lib/services/game-feedback';

/**
 * The email "your result is live", with stars to rate the night. Off for a league
 * until an owner turns it on (resultEmails).
 *
 * Finalizing a tournament queues one email per player who has an address and did
 * not unsubscribe. They go out DELAY_MINUTES later, so a quick correction is in.
 *
 * One email a night for people who play two games: a player who is also checked in
 * to another active game gets none for this one. Checked when the email is queued
 * and again before it is sent, because players often join the next game in between.
 * Once their last game of the night is finalized they get the email for the game
 * they placed best in, whichever game was finalized first (see bestOfNight).
 *
 * Trial: while it is off, one owner can get a test email per game (resultEmailTestFor),
 * as the player in 4th place would see it. No player gets anything. Its status has
 * "test_" in front, which keeps it out of the feedback numbers.
 *
 * Never twice: a row is claimed before its email is sent, and an email that may
 * have left is not sent again. A missed email is better than two.
 */

export const DELAY_MINUTES = 15;
/** Results posted later than this are old news, such as a game entered afterwards. */
const MAX_AGE_DAYS = 3;
/** An email that could not go out for this long, because the server was down, is dropped. */
const MAX_LATE_HOURS = 24;
const RETRY_MINUTES = 10;
const MAX_ATTEMPTS = 3;
const BATCH = 50;

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

/**
 * feedback_game.email_status. Waiting: queued, sending. Final: sent, failed (tried),
 * and not sent because of other_game, no_email (unsubscribed or no address), off
 * (the league turned it off) or too_late.
 */
type Status = 'queued' | 'sending' | 'sent' | 'failed' | 'other_game' | 'no_email' | 'off' | 'too_late';
const WAITING = ['queued', 'test_queued'];

const log = (event: string, details: Record<string, string | number>) =>
  console.log(`[result-email] ${event} ${JSON.stringify(details)}`);

/** Enough to find the cause, never an email address or other text from the database. */
const errorCode = (error: unknown) =>
  String((error as { code?: unknown })?.code ?? (error as Error)?.name ?? 'unknown').slice(0, 40);

const calendarDay = (now: Date, timeZone: string) =>
  new Date(`${new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)}T00:00:00Z`);

/**
 * Which of these players are checked in to another active game now. Being knocked
 * out there already counts too: that game's result is still to come. Only games of
 * yesterday and today, so one that was never finalized doesn't silence its players
 * for good, and neither does one prepared for next week.
 */
async function inAnotherGame(draftId: number, playerUids: string[], now: Date, timezone: string): Promise<Set<string>> {
  const today = calendarDay(now, timezone);
  const rows = await prisma.tournamentDraftPlayer.findMany({
    where: {
      player_uid: { in: playerUids },
      checked_in_at: { not: null },
      tournament_draft_id: { not: draftId },
      tournament_draft: { status: 'in_progress', tournament_date: { gte: new Date(today.getTime() - DAY), lte: today } },
    },
    select: { player_uid: true },
  });
  return new Set(rows.map((row) => row.player_uid!));
}

// ---------------------------------------------------------------- queueing

/** Call after a tournament is finalized. Never throws: the results are already saved. */
export async function queueResultEmails(draftId: number, now = new Date()): Promise<void> {
  try {
    await linkToGame(draftId);
    if (canSendAutomaticEmail()) await queue(draftId, now);
  } catch (error) {
    console.error(`[result-email] Could not queue the emails of tournament ${draftId} (${errorCode(error)})`);
  }
}

/** Finalizing again after a correction makes a new game: what players said before belongs to that one now. */
async function linkToGame(draftId: number) {
  const game = await prisma.games.findFirst({ where: { tournament_draft_id: draftId }, orderBy: { id: 'desc' }, select: { id: true } });
  if (game) await prisma.gameFeedback.updateMany({ where: { tournament_draft_id: draftId }, data: { game_id: game.id } });
}

async function queue(draftId: number, now: Date) {
  const game = await prisma.games.findFirst({
    where: { tournament_draft_id: draftId },
    orderBy: { id: 'desc' },
    select: {
      id: true,
      date: true,
      league_id: true,
      leagues: { select: { slug: true, league_settings: true } },
      appearances: { select: { players_v2: { select: { uid: true, email: true, email_contact_status: true } } } },
    },
  });
  if (!game) return;
  const config = parseLeagueConfig(game.leagues.league_settings, game.league_id);
  if (now.getTime() - game.date.getTime() > (MAX_AGE_DAYS + 1) * DAY) return;
  const due = new Date(Math.floor(now.getTime() / 1000) * 1000 + DELAY_MINUTES * MINUTE);
  const times = { email_due_at: due, answer_until: new Date(due.getTime() + ANSWER_DAYS * DAY) };
  if (config.resultEmails !== true) {
    const player_uid = config.resultEmailTestFor;
    if (!player_uid || !(await isLeagueOwner(player_uid, game.league_id))) return;
    try {
      await prisma.gameFeedback.create({
        data: { league_id: game.league_id, game_id: game.id, tournament_draft_id: draftId, player_uid, email_status: 'test_queued', ...times },
      });
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      return; // Posted again after a correction
    }
    log('test queued', { league: game.leagues.slug, tournament: draftId });
    return;
  }

  const players = game.appearances.map((a) => a.players_v2).filter(wantsEmail);
  const elsewhere = await inAnotherGame(draftId, players.map((p) => p.uid), now, config.timezone);
  const counts = { queued: 0, other_game: 0 };
  for (const { uid } of players) {
    const email_status = elsewhere.has(uid) ? 'other_game' : 'queued';
    const key = { tournament_draft_id: draftId, player_uid: uid };
    try {
      await prisma.gameFeedback.create({
        data: { ...key, league_id: game.league_id, game_id: game.id, email_status, ...times },
      });
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      // Posted again after a correction: whoever had the email doesn't get a second one
      if (!(await requeue(key, email_status, due))) continue;
    }
    counts[email_status]++;
  }
  log('queued', { league: game.leagues.slug, tournament: draftId, ...counts });
}

/** Someone skipped for another game the first time gets their email now, unless that other game's email came. */
async function requeue(key: { tournament_draft_id: number; player_uid: string }, email_status: Status, due: Date) {
  const row = await prisma.gameFeedback.findUnique({ where: { draft_player: key } });
  if (row?.email_status !== 'other_game' || email_status !== 'queued') return false;
  const later = await prisma.gameFeedback.findFirst({
    where: { player_uid: key.player_uid, id: { gt: row.id }, email_status: { in: ['queued', 'sending', 'sent'] } },
    select: { id: true },
  });
  if (later) return false;
  // The email can also be for an earlier game of the night, where they placed better
  if ((await sameNight(row)).some((other) => HAD_EMAIL.includes(other.email_status))) return false;
  const { count } = await prisma.gameFeedback.updateMany({
    where: { id: row.id, email_status: 'other_game' },
    data: { email_status, email_due_at: due, email_attempts: 0 },
  });
  return count === 1;
}

/** Call after a tournament is reopened: emails still waiting are not sent. Never throws. */
export async function cancelResultEmails(draftId: number): Promise<void> {
  try {
    await prisma.gameFeedback.deleteMany({ where: { tournament_draft_id: draftId, email_status: { in: WAITING }, rating: null } });
  } catch (error) {
    console.error(`[result-email] Could not cancel the emails of tournament ${draftId} (${errorCode(error)})`);
  }
}

const wantsEmail = (player: { email: string | null; email_contact_status: 'in' | 'out' | null }) =>
  isEmailAddress(player.email?.trim()) && player.email_contact_status !== 'out';

// ---------------------------------------------------------------- two games in a night

/** They have this email, may have it, or it is on its way. */
const HAD_EMAIL = ['queued', 'sending', 'sent', 'failed'];

/** The player's rows for the other finalized games of the same date. */
async function sameNight(row: GameFeedback) {
  const own = await prisma.tournamentDraft.findUnique({ where: { id: row.tournament_draft_id }, select: { tournament_date: true } });
  if (!own) return [];
  const others = await prisma.gameFeedback.findMany({ where: { player_uid: row.player_uid, league_id: row.league_id, id: { not: row.id } } });
  const drafts = await prisma.tournamentDraft.findMany({
    where: { id: { in: others.map((other) => other.tournament_draft_id) }, tournament_date: own.tournament_date, status: 'integrated' },
    select: { id: true },
  });
  return others.filter((other) => drafts.some((draft) => draft.id === other.tournament_draft_id));
}

/**
 * The game of the night to write about: where the player placed best, then where they
 * got the most points, then the one finalized last. Only games they were skipped for
 * can take the place of this one, and only if no email of that night went out before.
 */
async function bestOfNight(row: GameFeedback, now: Date): Promise<GameFeedback> {
  const others = await sameNight(row);
  if (others.some((other) => HAD_EMAIL.includes(other.email_status))) return row;
  const skipped = others.filter((other) => other.email_status === 'other_game' && !isTooLate(other, now));
  if (!skipped.length) return row;
  const games = await Promise.all(
    [row, ...skipped].map(async (game) => ({ game, result: (await viewFeedback(game, now))?.result }))
  );
  const [best] = games
    .flatMap(({ game, result }) => (result ? [{ game, result }] : []))
    .sort((a, b) => a.result.placement - b.result.placement || b.result.points - a.result.points || b.game.id - a.game.id);
  return best?.game ?? row;
}

// ---------------------------------------------------------------- sending

/** By season, and by season and game for the rankings without that game. Everyone of a game needs the same lists, so each is read once per round. */
type Rankings = Map<string, ReturnType<typeof fetchPeriodRankingsInternal>>;

async function rankOf(playerUid: string, rankings: Rankings, leagueId: number, periodId: number, withoutGameId?: number) {
  const key = `${periodId}/${withoutGameId ?? ''}`;
  if (!rankings.has(key)) rankings.set(key, fetchPeriodRankingsInternal(leagueId, periodId, withoutGameId));
  const list = await rankings.get(key)!;
  if (!('rankings' in list)) return null;
  const own = list.rankings.find((player) => player.uid === playerUid);
  return own ? { rank: own.ranking, players: list.rankings.length, points: own.totalPoints } : null;
}

/**
 * How many places this game won the player: their rank without it, minus their rank
 * now. 0 if they dropped, had no rank without it, or it can't be read: then the
 * email just doesn't mention it.
 */
async function placesWon(rank: number, playerUid: string, rankings: Rankings, leagueId: number, periodId: number, gameId: number) {
  try {
    const before = await rankOf(playerUid, rankings, leagueId, periodId, gameId);
    return before ? Math.max(0, before.rank - rank) : 0;
  } catch (error) {
    log('no earlier ranking', { league: leagueId, error: errorCode(error) });
    return 0;
  }
}

/**
 * Where a player stands in the season a game counts in: the same numbers as the
 * rankings page, but read now, so the points of this game are in. A quarter first,
 * else a league's own kind of season; never just a month. Null if there is none,
 * and also if it can't be read: that must not hold up the email.
 */
async function standingIn(leagueId: number, gameUid: string, playerUid: string, rankings: Rankings) {
  try {
    const periods = await prisma.competition_periods.findMany({
      where: { league_id: leagueId, is_active: true, period_type: { not: 'monthly' }, game_periods: { some: { games: { uid: gameUid } } } },
      orderBy: { start_date: 'desc' },
      select: { id: true, name: true, period_type: true, game_periods: { where: { games: { uid: gameUid } }, select: { game_id: true } } },
    });
    const period = periods.find((p) => p.period_type === 'quarterly') ?? periods[0];
    if (!period) return null;
    const own = await rankOf(playerUid, rankings, leagueId, period.id);
    if (!own) return null;
    const movedUp = await placesWon(own.rank, playerUid, rankings, leagueId, period.id, period.game_periods[0].game_id);
    return { ...own, movedUp, season: period.name, period };
  } catch (error) {
    log('no ranking', { league: leagueId, error: errorCode(error) });
    return null;
  }
}

/** Sends what is due, one after the other. Safe to call as often as you like. */
export async function sendDueResultEmails(clock: () => Date = () => new Date()): Promise<void> {
  const due = await prisma.gameFeedback.findMany({
    where: { email_status: { in: WAITING }, email_due_at: { lte: clock() } },
    orderBy: { email_due_at: 'asc' },
    take: BATCH,
  });
  const rankings: Rankings = new Map();
  for (const row of due) {
    const stored = (status: Status) => (isTest(row) ? `test_${status}` : status);
    // Of two servers, only one still finds it waiting
    const { count } = await prisma.gameFeedback.updateMany({
      where: { id: row.id, email_status: row.email_status, email_attempts: row.email_attempts },
      data: { email_status: stored('sending'), email_attempts: row.email_attempts + 1, email_claimed_at: clock() },
    });
    if (count !== 1) continue;
    const save = (data: Prisma.GameFeedbackUpdateManyMutationInput & { email_status: Status }) =>
      prisma.gameFeedback.updateMany({ where: { id: row.id }, data: { ...data, email_status: stored(data.email_status) } });

    let email: Awaited<ReturnType<typeof prepare>>;
    try {
      email = await prepare(row, clock(), rankings);
    } catch (error) {
      // Nothing left the server yet, so it can be tried again
      log('not prepared', { row: row.id, error: errorCode(error) });
      await save(retryOrFail(row.email_attempts + 1, clock()));
      continue;
    }
    if (email === 'reopened') {
      await prisma.gameFeedback.deleteMany({ where: { id: row.id, rating: null } });
      continue;
    }
    if (typeof email === 'string') {
      await save({ email_status: email });
      continue;
    }
    if ('instead' in email) {
      if (email.instead) due.push(email.instead); // In this same round
      continue;
    }
    try {
      await sendEmail(email);
    } catch (error) {
      log('not sent', { row: row.id, error: errorCode(error) });
      await save(wasSurelyNotSent(error) ? retryOrFail(row.email_attempts + 1, clock()) : { email_status: 'failed' });
      continue;
    }
    await save({ email_status: 'sent' });
  }
}

const retryOrFail = (attempts: number, now: Date): { email_status: Status; email_due_at?: Date } =>
  attempts >= MAX_ATTEMPTS
    ? { email_status: 'failed' }
    : { email_status: 'queued', email_due_at: new Date(now.getTime() + RETRY_MINUTES * MINUTE) };

/** Counted from when it was queued: a retry moves email_due_at. */
const isTooLate = (row: GameFeedback, now: Date) =>
  now.getTime() - row.answer_until.getTime() + ANSWER_DAYS * DAY > MAX_LATE_HOURS * 60 * MINUTE;

/** The email as things are now, the reason there is none, or the row of the game to write about instead. */
async function prepare(row: GameFeedback, now: Date, rankings: Rankings) {
  if (isTooLate(row, now)) return 'too_late';
  const [config, player, draft] = await Promise.all([
    getLeagueConfig(row.league_id),
    prisma.players_v2.findUnique({ where: { uid: row.player_uid }, select: { uid: true, email: true, email_contact_status: true } }),
    prisma.tournamentDraft.findUnique({ where: { id: row.tournament_draft_id }, select: { status: true } }),
  ]);
  const test = isTest(row);
  if (test) {
    // Once players get their own, or the owner stopped it or is no owner any more
    const isWanted = config.resultEmails !== true && config.resultEmailTestFor === row.player_uid;
    if (!isWanted || !(await isLeagueOwner(row.player_uid, row.league_id))) return 'off';
  } else if (config.resultEmails !== true) return 'off';
  if (draft?.status !== 'integrated') return 'reopened';
  if (!player || !wantsEmail(player)) return 'no_email';
  if (!test && (await inAnotherGame(row.tournament_draft_id, [player.uid], now, config.timezone)).size > 0) return 'other_game';
  const best = test ? row : await bestOfNight(row, now);
  if (best.id !== row.id) {
    // The two change places, so the ratings and the Feedback page stay with the right game
    await prisma.$transaction([
      prisma.gameFeedback.updateMany({ where: { id: row.id }, data: { email_status: 'other_game' } }),
      prisma.gameFeedback.updateMany({
        where: { id: best.id, email_status: 'other_game' },
        data: { email_status: 'queued', email_due_at: now, email_attempts: 0 },
      }),
    ]);
    return { instead: await prisma.gameFeedback.findFirst({ where: { id: best.id, email_status: 'queued' } }) };
  }
  const view = await viewFeedback(row, now);
  if (!view?.result) return 'reopened';

  const site = `${issuer()}/l/${view.leagueSlug}`;
  const token = feedbackToken(row);
  const standing = await standingIn(row.league_id, view.result.gameUid, view.playerUid, rankings);
  const content = renderResultEmail({
    ...view,
    result: view.result,
    standing: standing && {
      ...standing,
      url: `${site}/rankings/${encodeURIComponent(standing.period.period_type)}/?period_id=${standing.period.id}`,
    },
    resultsUrl: `${site}/games/${view.result.gameUid}/`,
    feedbackUrl: `${site}/feedback/${token}/`,
    unsubscribeUrl: `${site}/feedback/${token}/unsubscribe/`,
  });
  return {
    to: player.email!.trim(),
    ...content,
    // The unsubscribe button that Gmail, Outlook and others show themselves
    headers: {
      'List-Unsubscribe': `<${issuer()}/api/feedback/${token}/unsubscribe/>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    },
  };
}

// ---------------------------------------------------------------- the schedule

/** Looks every minute for emails that are due. Started once, by instrumentation.ts; only the live site sends. */
export function startResultEmails(): void {
  if (!canSendAutomaticEmail()) return;
  let lastProblem = '';
  const tick = async () => {
    try {
      await sendDueResultEmails();
      lastProblem = '';
    } catch (error) {
      // Such as a missing table. Said once, not every minute
      const problem = errorCode(error);
      if (problem !== lastProblem) console.error(`[result-email] Cannot send (${problem}). The site is not affected.`);
      lastProblem = problem;
    }
    schedule();
  };
  // One after the other: a slow round never overlaps the next
  const schedule = () => void setTimeout(tick, MINUTE).unref();
  schedule();
}
