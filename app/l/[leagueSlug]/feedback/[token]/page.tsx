import type { Metadata } from 'next';
import Link from 'next/link';
import { isRating } from '@/lib/feedback-topics';
import { gameLine, ordinal, pointsBreakdown } from '@/lib/result-email';
import { ServiceError } from '@/lib/services/errors';
import { FeedbackView, getFeedback } from '@/lib/services/game-feedback';
import { FeedbackForm } from './FeedbackForm';
import { BadLink, Frame } from './Frame';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'How was your night?',
  robots: { index: false, follow: false },
  referrer: 'no-referrer', // the address holds the player's private link
};

interface PageProps {
  params: Promise<{ leagueSlug: string; token: string }>;
  searchParams: Promise<{ r?: string | string[] }>;
}

/** Where a star in the result email leads: /l/<league>/feedback/<token>/?r=4 */
export default async function FeedbackPage({ params, searchParams }: PageProps) {
  const { leagueSlug, token } = await params;
  const tapped = Number((await searchParams).r);

  let view: FeedbackView;
  try {
    view = await getFeedback(leagueSlug, decodeURIComponent(token));
  } catch (error) {
    if (!(error instanceof ServiceError || error instanceof URIError)) throw error;
    return <BadLink leagueSlug={leagueSlug} />;
  }

  const { result } = view;
  return (
    <Frame>
      {view.isTest && (
        <p className="mb-4 rounded-lg bg-[#3a2a06] px-3 py-2 text-sm text-[#fcd34d]">Test: what you answer here is not counted.</p>
      )}
      <p className="text-sm text-[#94a3b8]">{gameLine(view)}</p>
      {result ? (
        <>
          <p className="mt-1 text-lg font-semibold text-[#f1f5f9]">
            {view.playerName ? `${view.playerName}, you` : 'You'} finished{' '}
            <span className="whitespace-nowrap">
              <span className="text-[#818cf8]">{ordinal(result.placement)}</span> of {result.players}
            </span>
            {result.points > 0 && (
              <>
                {' · '}
                <span className="whitespace-nowrap text-[#818cf8]">
                  +{result.points} {result.points === 1 ? 'pt' : 'pts'}
                </span>
              </>
            )}
          </p>
          {pointsBreakdown(result) && <p className="text-sm text-[#94a3b8]">{pointsBreakdown(result)}</p>}
          <Link href={`/l/${leagueSlug}/games/${result.gameUid}`} className="text-sm font-medium text-[#818cf8] underline">
            See full results
          </Link>
        </>
      ) : (
        <p className="mt-1 text-[#94a3b8]">The results of this night are being corrected.</p>
      )}
      <FeedbackForm
        token={token}
        leagueName={view.leagueName}
        saved={view.answer}
        isOpen={view.isOpen}
        tapped={isRating(tapped) ? tapped : null}
      />
    </Frame>
  );
}
