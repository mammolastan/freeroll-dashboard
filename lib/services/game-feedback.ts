import type { GameFeedback } from '@prisma/client';
import { z } from 'zod';
import { COMMENT_MAX, FEEDBACK_TOPICS, FeedbackTopic, isGoodRating } from '@/lib/feedback-topics';
import { claimedRowId, isTokenFor } from '@/lib/feedback-token';
import { prisma } from '@/lib/prisma';
import { ServiceError } from '@/lib/services/errors';

/**
 * A player's answer to "How was tonight?", one per player per tournament. Rows are
 * made when the result email is queued, so only someone who played can have one.
 */

/** Days a link can be used for a first answer. */
export const ANSWER_DAYS = 7;
/** Hours an answer can be changed after it was first given. */
export const EDIT_HOURS = 48;

const HOUR = 3_600_000;
const TOPIC_KEYS = FEEDBACK_TOPICS.map((topic) => topic.key) as [FeedbackTopic, ...FeedbackTopic[]];

/** Fields that are left out stay as they are, so a tap on a star never erases a comment. */
export const feedbackAnswer = z.strictObject({
  rating: z.number().int().min(1).max(5),
  tags: z.array(z.enum(TOPIC_KEYS)).max(TOPIC_KEYS.length).optional(),
  comment: z.string().trim().max(COMMENT_MAX).optional(),
  contactOk: z.boolean().optional(),
});
export type FeedbackAnswer = z.infer<typeof feedbackAnswer>;

export interface SavedAnswer {
  rating: number | null;
  tags: FeedbackTopic[];
  comment: string;
  contactOk: boolean;
}

export const readTags = (stored: string | null) => TOPIC_KEYS.filter((key) => stored?.split(',').includes(key));

const badLink = () => new ServiceError('This feedback link does not work.', 404);

async function rowFor(token: string) {
  const id = claimedRowId(token);
  const row = id && (await prisma.gameFeedback.findUnique({ where: { id } }));
  if (!row || !isTokenFor(row, token)) throw badLink();
  return row;
}

const isOpen = (row: { answer_until: Date; answered_at: Date | null }, now: Date) =>
  row.answered_at ? now.getTime() < row.answered_at.getTime() + EDIT_HOURS * HOUR : now < row.answer_until;

/** Everything the feedback page shows. Throws a ServiceError for a link that isn't ours. */
export async function getFeedback(leagueSlug: string, token: string, now = new Date()): Promise<FeedbackView> {
  const view = await viewFeedback(await rowFor(token), now);
  if (view?.leagueSlug !== leagueSlug) throw badLink();
  return view;
}

/**
 * A test email for an owner (see result-emails.ts). Its row belongs to the owner, so
 * they can try the stars, but it shows another player's result and never counts.
 */
export const isTest = (row: { email_status: string }) => row.email_status.startsWith('test_');

/** The player a test shows: who came 4th, or last if there were fewer. */
const testPlacement = 4;

/** The night, the player's current result and their answer. Null if the league, player or tournament is gone. */
export async function viewFeedback(row: GameFeedback, now = new Date()) {
  const [league, draft, game] = await Promise.all([
    prisma.leagues.findUnique({ where: { id: row.league_id }, select: { name: true, slug: true } }),
    prisma.tournamentDraft.findUnique({
      where: { id: row.tournament_draft_id },
      select: { tournament_date: true, venue_id: true, venue: true, title: true },
    }),
    // Missing while a tournament is reopened to correct it. The tournament itself is
    // missing once it has been cleaned up, so the game comes first
    prisma.games.findFirst({
      where: row.game_id ? { id: row.game_id } : { tournament_draft_id: row.tournament_draft_id },
      orderBy: { id: 'desc' },
      select: {
        uid: true,
        date: true,
        title: true,
        bonus_points: true,
        venues: { select: { name: true } },
        appearances: { orderBy: { placement: 'asc' }, select: { player_id: true, placement: true, points: true } },
        game_trigger_awards: { select: { player_uid: true, total_points: true } },
      },
    }),
  ]);
  const shown = isTest(row) && game?.appearances.filter((a) => a.placement && a.placement <= testPlacement).at(-1);
  const player = await prisma.players_v2.findUnique({
    where: shown ? { id: shown.player_id } : { uid: row.player_uid },
    select: { id: true, uid: true, first_name: true, nickname: true },
  });
  const night = game ? { date: game.date, venue: game.venues.name } : draft && { date: draft.tournament_date, venue: draft.venue };
  if (!league || !player || !night) return null;

  // The game's bonus for everyone, plus this player's bonus triggers
  const bonus =
    (game?.bonus_points ?? 0) +
    (game?.game_trigger_awards.reduce((sum, a) => sum + (a.player_uid === player.uid ? a.total_points : 0), 0) ?? 0);
  const own = game?.appearances.find((a) => a.player_id === player.id);
  return {
    leagueName: league.name,
    leagueSlug: league.slug,
    playerUid: player.uid,
    isTest: isTest(row),
    playerName: player.nickname?.trim() || player.first_name?.trim() || null,
    date: night.date.toISOString().slice(0, 10),
    title: game?.title || draft?.title || null,
    venue: night.venue,
    result:
      game && own?.placement
        ? {
            gameUid: game.uid,
            placement: own.placement,
            players: game.appearances.length,
            // The same sum as on the results page (see "Points Calculation Reference" in CLAUDE.md)
            points: (own.points ?? 0) + bonus,
            placementPoints: own.points ?? 0,
            bonusPoints: bonus,
          }
        : null,
    answer: {
      rating: row.rating,
      tags: readTags(row.tags),
      comment: row.comment ?? '',
      contactOk: row.contact_ok,
    } satisfies SavedAnswer,
    isOpen: isOpen(row, now),
  };
}

export type FeedbackView = NonNullable<Awaited<ReturnType<typeof viewFeedback>>>;

/** Saves or changes an answer. Throws a ServiceError with a text for the player. */
export async function saveFeedback(token: string, answer: FeedbackAnswer, now = new Date()): Promise<SavedAnswer> {
  const row = await rowFor(token);
  const closed = () => new ServiceError('This feedback is closed, so it can no longer be changed.', 410);
  if (!isOpen(row, now)) throw closed();

  // The same topic means praise with 5 stars and a problem with 2, so it doesn't carry over
  const isTurned = row.rating !== null && isGoodRating(row.rating) !== isGoodRating(answer.rating);
  const tags = answer.tags ? TOPIC_KEYS.filter((key) => answer.tags!.includes(key)) : isTurned ? [] : undefined;
  const { count } = await prisma.gameFeedback.updateMany({
    // Of two first answers at once, the second finds this changed and is tried again below
    where: { id: row.id, ...(row.answered_at ? {} : { answered_at: null }) },
    data: {
      rating: answer.rating,
      ...(tags && { tags: tags.join(',') || null }),
      ...(answer.comment !== undefined && { comment: answer.comment || null }),
      ...(answer.contactOk !== undefined && { contact_ok: answer.contactOk }),
      ...(row.answered_at ? {} : { answered_at: now }),
      changed_at: now,
    },
  });
  if (count !== 1 && !row.answered_at) return saveFeedback(token, answer, now);
  const saved = await prisma.gameFeedback.findUnique({ where: { id: row.id } });
  if (!saved) throw badLink();
  return { rating: saved.rating, tags: readTags(saved.tags), comment: saved.comment ?? '', contactOk: saved.contact_ok };
}

/** Whether the player of this link gets optional emails. Works as long as the link's row exists, also after it expired. */
export async function getEmailChoice(leagueSlug: string, token: string) {
  const row = await rowFor(token);
  const [league, player] = await Promise.all([
    prisma.leagues.findUnique({ where: { id: row.league_id }, select: { name: true, slug: true } }),
    prisma.players_v2.findUnique({ where: { uid: row.player_uid }, select: { email_contact_status: true } }),
  ]);
  if (league?.slug !== leagueSlug || !player) throw badLink();
  return { leagueName: league.name, isOut: player.email_contact_status === 'out' };
}

export async function setEmailChoice(token: string, choice: 'in' | 'out') {
  const { player_uid } = await rowFor(token);
  const { count } = await prisma.players_v2.updateMany({ where: { uid: player_uid }, data: { email_contact_status: choice } });
  if (count !== 1) throw badLink();
}
