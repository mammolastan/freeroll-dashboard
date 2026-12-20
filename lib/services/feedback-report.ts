import { FEEDBACK_TOPICS, FeedbackTopic, isGoodRating } from '@/lib/feedback-topics';
import { getLeagueConfig } from '@/lib/league-config';
import { prisma } from '@/lib/prisma';
import { readTags } from '@/lib/services/game-feedback';

/**
 * What players said about a league's nights, with their names. For the league's
 * owners only, so whoever calls this must have checked that (the Feedback page).
 */

export const REPORT_MONTHS = 6;
const MAX_NIGHTS = 30;
const MAX_COMMENTS = 50;

export interface Score {
  /** Average stars. Null without answers. */
  average: number | null;
  answers: number;
}

const score = (ratings: number[]): Score => ({
  average: ratings.length ? ratings.reduce((sum, rating) => sum + rating, 0) / ratings.length : null,
  answers: ratings.length,
});

/** The wording the player saw: a topic is praise with 4 or 5 stars and a problem with fewer. */
const topicLabel = (key: FeedbackTopic, rating: number) => {
  const topic = FEEDBACK_TOPICS.find((t) => t.key === key)!;
  return isGoodRating(rating) ? topic.good : topic.bad;
};

/** The last months as YYYY-MM, oldest first, ending with the current one in the league's time zone. */
function lastMonths(now: Date, timeZone: string) {
  const [year, month] = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit' })
    .format(now)
    .split('-')
    .map(Number);
  return Array.from({ length: REPORT_MONTHS }, (_, i) =>
    new Date(Date.UTC(year, month - REPORT_MONTHS + i, 1)).toISOString().slice(0, 7)
  );
}

export async function getFeedbackReport(leagueId: number, now = new Date()) {
  const config = await getLeagueConfig(leagueId);
  const months = lastMonths(now, config.timezone);
  const drafts = await prisma.tournamentDraft.findMany({
    where: { league_id: leagueId, tournament_date: { gte: new Date(`${months[0]}-01T00:00:00Z`) } },
    select: { id: true, tournament_date: true, title: true, venue: true, venue_id: true },
  });
  const inDrafts = { tournament_draft_id: { in: drafts.map((draft) => draft.id) } };
  const [rows, games] = await Promise.all([
    prisma.gameFeedback.findMany({
      where: { league_id: leagueId, ...inDrafts, NOT: { email_status: { startsWith: 'test_' } }, OR: [{ rating: { not: null } }, { email_status: 'sent' }] },
      select: {
        id: true, tournament_draft_id: true, player_uid: true, rating: true, tags: true,
        comment: true, contact_ok: true, answered_at: true,
      },
    }),
    prisma.games.findMany({
      where: { league_id: leagueId, ...inDrafts },
      orderBy: { id: 'asc' },
      select: { uid: true, tournament_draft_id: true, date: true, title: true, venue_id: true, venues: { select: { name: true } } },
    }),
  ]);

  // A finalized game can have been corrected since. None while it is reopened; the newest one counts
  const gameOf = new Map(games.map((game) => [game.tournament_draft_id, game]));
  const nightOf = new Map(
    drafts.map((draft) => {
      const game = gameOf.get(draft.id);
      const venue = game?.venues.name ?? draft.venue;
      return [
        draft.id,
        {
          id: draft.id,
          gameUid: game?.uid ?? null,
          date: (game?.date ?? draft.tournament_date).toISOString().slice(0, 10),
          title: game?.title || draft.title || null,
          venue,
          venueKey: String(game?.venue_id ?? draft.venue_id ?? venue),
        },
      ];
    })
  );

  const answers = rows.flatMap((row) => (row.rating === null ? [] : [{ ...row, rating: row.rating }]));

  const nights = [...nightOf.values()]
    .flatMap((night) => {
      const emailed = rows.filter((row) => row.tournament_draft_id === night.id).length;
      if (!emailed) return [];
      const own = answers.filter((answer) => answer.tournament_draft_id === night.id);
      const counts = new Map<string, { label: string; isGood: boolean; count: number }>();
      for (const { rating, tags } of own) {
        for (const key of readTags(tags)) {
          const label = topicLabel(key, rating);
          const isGood = isGoodRating(rating);
          counts.set(label, { label, isGood, count: (counts.get(label)?.count ?? 0) + 1 });
        }
      }
      const topics = [...counts.values()].sort((a, b) => Number(a.isGood) - Number(b.isGood) || b.count - a.count);
      return [{ ...night, emailed, ...score(own.map((answer) => answer.rating)), topics }];
    })
    .sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id);

  // Every answer counts once, so a night with ten answers weighs more than one with two
  const byVenue = new Map<string, { name: string; ratings: { month: string; rating: number }[] }>();
  for (const { tournament_draft_id, rating } of answers) {
    const night = nightOf.get(tournament_draft_id)!;
    const venue = byVenue.get(night.venueKey) ?? { name: night.venue, ratings: [] };
    venue.ratings.push({ month: night.date.slice(0, 7), rating });
    byVenue.set(night.venueKey, venue);
  }
  const venues = [...byVenue]
    .map(([key, { name, ratings }]) => ({
      key,
      name,
      total: score(ratings.map((r) => r.rating)),
      months: months.map((month) => score(ratings.filter((r) => r.month === month).map((r) => r.rating))),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));

  const written = answers
    .filter((answer) => answer.comment || answer.contact_ok)
    .sort((a, b) => (b.answered_at?.getTime() ?? 0) - (a.answered_at?.getTime() ?? 0) || b.id - a.id);
  const shown = written.slice(0, MAX_COMMENTS);
  const players = await prisma.players_v2.findMany({
    where: { uid: { in: shown.map((answer) => answer.player_uid) } },
    select: { uid: true, first_name: true, last_name: true, nickname: true, email: true },
  });
  const playerOf = new Map(players.map((player) => [player.uid, player]));
  const comments = shown.map((answer) => {
    const player = playerOf.get(answer.player_uid);
    const fullName = [player?.first_name, player?.last_name].map((part) => part?.trim()).filter(Boolean).join(' ');
    const nickname = player?.nickname?.trim();
    return {
      id: answer.id,
      night: nightOf.get(answer.tournament_draft_id)!,
      player: fullName && nickname && nickname !== fullName ? `${fullName} (${nickname})` : fullName || nickname || 'Unknown player',
      rating: answer.rating,
      topics: readTags(answer.tags).map((key) => topicLabel(key, answer.rating)),
      comment: answer.comment,
      contactOk: answer.contact_ok,
      // Only for someone who said the league may contact them
      email: answer.contact_ok ? player?.email?.trim() || null : null,
    };
  });

  return {
    isOn: config.resultEmails === true,
    months,
    total: score(answers.map((answer) => answer.rating)),
    emailed: rows.length,
    nights: nights.slice(0, MAX_NIGHTS),
    moreNights: Math.max(0, nights.length - MAX_NIGHTS),
    venues,
    comments,
    moreComments: written.length - shown.length,
  };
}

export type FeedbackReport = Awaited<ReturnType<typeof getFeedbackReport>>;
