import { createHmac, hkdfSync, timingSafeEqual } from 'node:crypto';

/**
 * The secret part of a feedback link: which row of feedback_game it is for, and a
 * signature. It lets whoever has it answer for that player and that night, and
 * nothing else; it never signs anyone in. The star rating is not in it: someone
 * with the link can pick any star anyway.
 *
 * The signature covers answer_until, so a link can't be moved to another row and
 * its end date can't be stretched.
 */
export interface FeedbackRow {
  id: number;
  answer_until: Date;
}

/** Its own key, made from the server's secret: a signature from here is useless anywhere else. */
function signingKey(): Buffer {
  const secret = process.env.NEXTAUTH_SECRET;
  if (!secret) throw new Error('NEXTAUTH_SECRET is not set');
  return Buffer.from(hkdfSync('sha256', secret, '', 'game-feedback-link/1', 32));
}

/** In whole seconds, as the database keeps it. */
const signatureOf = ({ id, answer_until }: FeedbackRow) =>
  createHmac('sha256', signingKey())
    .update(`${id}.${Math.floor(answer_until.getTime() / 1000)}`)
    .digest('base64url');

/** No dot in it: Next takes an address with one for a file, and redirects it. */
export const feedbackToken = (row: FeedbackRow) => `${row.id}-${signatureOf(row)}`;

/** The row a token claims to be for. Proves nothing: check it with isTokenFor. */
export function claimedRowId(token: string): number | null {
  const match = /^([1-9]\d{0,9})-[\w-]{43}$/.exec(token);
  const id = match ? Number(match[1]) : 0;
  return id > 0 && id <= 2_147_483_647 ? id : null;
}

export function isTokenFor(row: FeedbackRow, token: string): boolean {
  const expected = Buffer.from(feedbackToken(row));
  const given = Buffer.from(token);
  return expected.length === given.length && timingSafeEqual(expected, given);
}
