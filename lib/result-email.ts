import { escapeHtml, oneLine } from '@/lib/cleanup-email';

/** The email a player gets when a night's results are posted. Pure text work: nothing is read or sent here. */

export interface ResultEmail {
  leagueName: string;
  playerName: string | null;
  /** The game's title, or else its venue. */
  night: string;
  /** YYYY-MM-DD */
  date: string;
  result: { placement: number; players: number; points: number };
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

const STARS = [1, 2, 3, 4, 5];
const starName = (n: number) => `${n} ${n === 1 ? 'star' : 'stars'}`;

export function renderResultEmail(email: ResultEmail) {
  const { result, resultsUrl, feedbackUrl, unsubscribeUrl } = email;
  const league = oneLine(email.leagueName);
  const night = `${oneLine(email.night)} · ${longDate(email.date)}`;
  const points = result.points > 0 ? ` · +${result.points} ${result.points === 1 ? 'pt' : 'pts'}` : '';
  const finished = `finished ${ordinal(result.placement)} of ${result.players}${points}`;
  const name = email.playerName ? oneLine(email.playerName) : '';
  const headline = name ? `${name}, you ${finished}` : `You ${finished}`;
  const subject = `${league}: you ${finished}`;
  const why = `You get this email because you played in ${league} and your account has this email address.`;
  const starUrl = (n: number) => `${feedbackUrl}?r=${n}`;

  const text = [
    `${headline}\n${night}`,
    `See full results: ${resultsUrl}`,
    `How was tonight?\n${[...STARS].reverse().map((n) => `${starName(n)}: ${starUrl(n)}`).join('\n')}`,
    `Your name and your answers are shown to the owners of ${league}.`,
    `--\n${why}\nUnsubscribe: ${unsubscribeUrl}`,
  ].join('\n\n');

  const e = escapeHtml;
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${e(subject)}</title>
</head>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; line-height: 1.5; color: #1f2937; max-width: 600px; margin: 0 auto; padding: 16px;">
  <div style="background-color: #1e40af; padding: 16px 24px; border-radius: 10px 10px 0 0; text-align: center;">
    <p style="color: #ffffff; margin: 0; font-size: 18px; font-weight: 600; overflow-wrap: anywhere;">${e(league)}</p>
  </div>
  <div style="background: #ffffff; padding: 24px; border: 1px solid #e5e7eb; border-top: none; border-radius: 0 0 10px 10px; text-align: center;">
    <p style="margin: 0; color: #4b5563; font-size: 14px; overflow-wrap: anywhere;">${e(night)}</p>
    <h1 style="margin: 4px 0 20px; font-size: 22px; overflow-wrap: anywhere;">${e(headline)}</h1>
    <a href="${e(resultsUrl)}" style="display: inline-block; background-color: #1d4ed8; color: #ffffff; padding: 12px 20px; text-decoration: none; border-radius: 8px; font-weight: 600;">See full results</a>
    <h2 style="margin: 32px 0 4px; font-size: 20px;">How was tonight?</h2>
    <table role="presentation" align="center" cellpadding="0" cellspacing="0" style="margin: 0 auto; border-collapse: collapse;">
      <tr>
        ${STARS.map(
          (n) =>
            `<td><a href="${e(starUrl(n))}" aria-label="${starName(n)}" title="${starName(n)}" style="display: block; padding: 4px 8px; font-size: 38px; line-height: 44px; color: #1d4ed8; text-decoration: none;">&#9734;</a></td>`
        ).join('\n        ')}
      </tr>
    </table>
    <p style="margin: 4px 0 0; color: #4b5563; font-size: 13px;">Tap a star. No login needed. Your name and your answers are shown to the owners of ${e(league)}.</p>
    <p style="margin: 28px 0 0; padding-top: 16px; border-top: 1px solid #e5e7eb; color: #4b5563; font-size: 13px;">${e(why)} <a href="${e(unsubscribeUrl)}" style="color: #1d4ed8;">Unsubscribe</a></p>
  </div>
</body>
</html>
`;
  return { subject, text, html };
}
