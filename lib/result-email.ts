import { button, COLORS, emailLayout, escapeHtml, footer, oneLine, panel, textLink } from '@/lib/email-layout';

/** The email a player gets when a night's results are posted. Pure text work: nothing is read or sent here. */

export interface ResultEmail {
  leagueName: string;
  playerName: string | null;
  /** For an owner who tries it out: what this player would get. */
  isTest: boolean;
  title: string | null;
  venue: string;
  /** YYYY-MM-DD */
  date: string;
  /** points = placementPoints + bonusPoints (the game's bonus and the player's bonus triggers) */
  result: { placement: number; players: number; points: number; placementPoints: number; bonusPoints: number };
  /** Where the player now stands in the season this game counts in, if it counts in one. */
  standing: { rank: number; players: number; points: number; season: string; url: string; /** Places won with this game; 0 for none, or if not known. */ movedUp: number } | null;
  resultsUrl: string;
  /** Ends in a slash. A star adds ?r=1 to ?r=5. */
  feedbackUrl: string;
  unsubscribeUrl: string;
}

export function ordinal(n: number) {
  const ending = n % 100 >= 11 && n % 100 <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] ?? 'th');
  return `${n}${ending}`;
}

/** A calendar date as players read it: "Friday, December 18". */
export const longDate = (date: string) =>
  new Date(`${date}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' });

/** Which game it was: "Friday Deepstack · Friday, December 18 · Corner Tap", or without a title "Corner Tap · Friday, December 18". */
export function gameLine({ title, venue, date }: { title: string | null; venue: string; date: string }) {
  const name = oneLine(title ?? '');
  const place = oneLine(venue);
  return [name || place, longDate(date), ...(name && name !== place ? [place] : [])].filter(Boolean).join(' · ');
}

/**
 * "Placement points: 5 · Bonus points: 5", for the email and the rating page. Empty
 * without a bonus, where it would only repeat the total.
 */
export function pointsBreakdown({ placementPoints, bonusPoints }: { placementPoints: number; bonusPoints: number }) {
  if (bonusPoints <= 0) return '';
  return [...(placementPoints > 0 ? [`Placement points: ${placementPoints}`] : []), `Bonus points: ${bonusPoints}`].join(' · ');
}

const STARS = [1, 2, 3, 4, 5];
const starName = (n: number) => `${n} ${n === 1 ? 'star' : 'stars'}`;

export function renderResultEmail(email: ResultEmail) {
  const { result, standing, resultsUrl, feedbackUrl, unsubscribeUrl } = email;
  const league = oneLine(email.leagueName);
  const game = gameLine(email);
  const points = result.points > 0 ? ` · +${result.points} ${result.points === 1 ? 'pt' : 'pts'}` : '';
  const finished = `finished ${ordinal(result.placement)} of ${result.players}${points}`;
  const name = email.playerName ? oneLine(email.playerName) : '';
  const breakdown = pointsBreakdown(result);
  const headline = name ? `${name}, you ${finished}` : `You ${finished}`;
  const season = oneLine(standing?.season ?? '');
  const rank = standing && `${ordinal(standing.rank)} place`;
  const total = standing && `${standing.points} ${standing.points === 1 ? 'point' : 'points'}`;
  const moved = standing && standing.movedUp > 0 ? `You moved up ${standing.movedUp} ${standing.movedUp === 1 ? 'spot' : 'spots'} in the rankings.` : '';
  const subject = `${email.isTest ? '[Test] ' : ''}${league}: you ${finished}`;
  const testNote = `Test: this is the email ${name || 'a player'} would get. It went only to you. Stars you tap here are not counted.`;
  const why = `You get this email because you played in ${league} and your account has this email address.`;
  const starUrl = (n: number) => `${feedbackUrl}?r=${n}`;

  const text = [
    ...(email.isTest ? [testNote] : []),
    [headline, breakdown, game].filter(Boolean).join('\n'),
    `See full results: ${resultsUrl}`,
    ...(standing ? [`Your ${season} ranking, with these points: ${rank} · ${total}\n${moved && `${moved}\n`}${standing.url}`] : []),
    `How was tonight?\n${[...STARS].reverse().map((n) => `${starName(n)}: ${starUrl(n)}`).join('\n')}`,
    `Your name and your answers are shown to the owners of ${league}.`,
    `--\n${why}\nUnsubscribe: ${unsubscribeUrl}`,
  ].join('\n\n');

  const e = escapeHtml;
  const { indigo, muted } = COLORS;
  const strong = (html: string, style = '') => `<span style="color: ${indigo};${style}">${html}</span>`;
  const muteLine = (text: string, margin: string, size = 14) =>
    `<p style="margin: ${margin}; color: ${muted}; font-size: ${size}px; overflow-wrap: anywhere;">${e(text)}</p>`;
  const html = emailLayout({
    title: subject,
    header: league,
    align: 'center',
    testNote: email.isTest ? testNote : null,
    body: `${muteLine(game, '0')}
    <h1 style="margin: 4px 0 0; font-size: 26px; font-weight: 700; line-height: 1.25; overflow-wrap: anywhere;">${e(name ? `${name}, you` : 'You')} finished <span style="white-space: nowrap;">${strong(e(ordinal(result.placement)))} of ${result.players}</span></h1>${
      result.points > 0 ? `\n    <p style="margin: 6px 0 0; color: ${indigo}; font-size: 16px; font-weight: 700;">+${result.points} ${result.points === 1 ? 'pt' : 'pts'}</p>` : ''
    }${breakdown ? `\n    ${muteLine(breakdown, '2px 0 0', 13)}` : ''}
    <p style="margin: 24px 0 0;">${button('See full results', resultsUrl)}</p>${
      standing
        ? `
    ${panel(`<p style="margin: 0; color: ${muted}; font-size: 14px; overflow-wrap: anywhere;">Your ${e(season)} ranking, with these points</p>
      <p style="margin: 2px 0; font-size: 20px; font-weight: 700;">${e(rank!)} · ${strong(e(total!))}</p>${moved && `
      <p style="margin: 0 0 4px; font-size: 14px;">${e(moved)}</p>`}
      ${textLink('See the rankings', standing.url, ' font-size: 14px;')}`)}`
        : ''
    }
    <h2 style="margin: 32px 0 4px; font-size: 20px; font-weight: 700;">How was tonight?</h2>
    <table role="presentation" align="center" cellpadding="0" cellspacing="0" style="margin: 0 auto; border-collapse: collapse;">
      <tr>
        ${STARS.map(
          (n) =>
            `<td bgcolor="${COLORS.card}" style="background-color: ${COLORS.card};"><a href="${e(starUrl(n))}" aria-label="${starName(n)}" title="${starName(n)}" style="display: block; padding: 4px 8px; font-size: 38px; line-height: 44px; color: ${indigo}; text-decoration: none;">&#9734;</a></td>`
        ).join('\n        ')}
      </tr>
    </table>
    ${muteLine(`Tap a star. No login needed. Your name and your answers are shown to the owners of ${league}.`, '4px 0 0', 13)}
    ${footer(`${e(why)} ${textLink('Unsubscribe', unsubscribeUrl)}`)}`,
  });
  return { subject, text, html };
}
