import type { Metadata } from 'next';
import { ServiceError } from '@/lib/services/errors';
import { getEmailChoice } from '@/lib/services/game-feedback';
import { BadLink, Frame } from '../Frame';
import { EmailChoice } from './EmailChoice';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Emails',
  robots: { index: false, follow: false },
  referrer: 'no-referrer', // the address holds the player's private link
};

/** Asks first: mail scanners open every link, and must not unsubscribe anyone. */
export default async function UnsubscribePage({ params }: { params: Promise<{ leagueSlug: string; token: string }> }) {
  const { leagueSlug, token } = await params;
  let choice: Awaited<ReturnType<typeof getEmailChoice>>;
  try {
    choice = await getEmailChoice(leagueSlug, decodeURIComponent(token));
  } catch (error) {
    if (!(error instanceof ServiceError || error instanceof URIError)) throw error;
    return <BadLink leagueSlug={leagueSlug} />;
  }
  return (
    <Frame>
      <EmailChoice token={token} {...choice} />
    </Frame>
  );
}
