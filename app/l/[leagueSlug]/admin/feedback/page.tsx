import { ChevronRight } from 'lucide-react';
import type { Metadata } from 'next';
import { getServerSession } from 'next-auth';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { authOptions } from '@/lib/auth';
import { canManageRoles, getLeagueRole } from '@/lib/league-auth';
import { getLeagueIdBySlug } from '@/lib/league-utils';
import { gameLine, longDate } from '@/lib/result-email';
import { FeedbackReport, getFeedbackReport, REPORT_MONTHS, Score } from '@/lib/services/feedback-report';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: 'Feedback' };

/** Owners only: players are told that their name and answers go to the owners, not to other admins. */
export default async function FeedbackPage({ params }: { params: Promise<{ leagueSlug: string }> }) {
  const { leagueSlug } = await params;
  const [session, leagueId] = await Promise.all([getServerSession(authOptions), getLeagueIdBySlug(leagueSlug)]);
  if (!session?.user?.uid || !leagueId) redirect(`/l/${leagueSlug}`);
  if (!canManageRoles(await getLeagueRole(session.user.uid, leagueId))) redirect(`/l/${leagueSlug}/admin`);

  const report = await getFeedbackReport(leagueId);
  const { total, emailed } = report;
  return (
    <div className="max-w-4xl">
      <h2 className="text-xl font-bold text-white mb-1">Feedback</h2>
      <p className="text-white/60 text-sm mb-6">
        What players say about their nights, over the last {REPORT_MONTHS} months. Only league owners can see this page.
      </p>

      {!report.isOn && (
        <p className="mb-6 rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm text-amber-100">
          Result emails are off, so players are not being asked. Turn on <b>Result emails to players</b> on{' '}
          <Link href={`/l/${leagueSlug}/admin/settings`} className="underline">Identity</Link>.
        </p>
      )}

      {emailed === 0 ? (
        <Card title="No feedback yet">
          <p className="text-sm text-white/60">
            Players are asked by email about 15 minutes after a tournament is finalized. Their answers show up here.
          </p>
        </Card>
      ) : (
        <>
          <p className="mb-6 text-white/80">
            <span className="text-3xl font-bold text-white">{total.average === null ? '–' : total.average.toFixed(1)}</span>{' '}
            out of 5 from {count(total.answers, 'answer')} to {count(emailed, 'email')}
          </p>
          <Nights report={report} />
          <Venues report={report} />
          <Comments report={report} />
        </>
      )}
    </div>
  );
}

const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`;

const monthName = (month: string) =>
  new Date(`${month}-01T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', year: '2-digit', timeZone: 'UTC' });

function Card({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) {
  return (
    <section className="bg-white/5 border border-white/10 rounded-xl p-5 mb-6">
      <h3 className="text-lg font-semibold text-white">{title}</h3>
      {note && <p className="text-white/60 text-sm mt-1">{note}</p>}
      <div className="mt-4">{children}</div>
    </section>
  );
}

const Stars = ({ rating }: { rating: number }) => (
  <span role="img" aria-label={`${rating} out of 5 stars`} className="whitespace-nowrap text-amber-400">
    {'★'.repeat(rating)}
    <span className="text-white/30">{'★'.repeat(5 - rating)}</span>
  </span>
);

type Night = FeedbackReport['nights'][number];

function NightLine({ night }: { night: Night }) {
  return (
    <div className="flex min-w-0 flex-1 items-start justify-between gap-4">
      <div className="min-w-0">
        <p className="break-words font-medium text-white">
          {[...new Set([night.venue, night.title ?? night.venue])].join(' · ')}
        </p>
        <p className="text-sm text-white/60">{longDate(night.date)}</p>
        {night.topics.length > 0 && (
          <ul className="mt-2 flex flex-wrap gap-1.5 text-xs">
            {night.topics.map(({ label, isGood, count: times }) => (
              <li
                key={label}
                className={`rounded-full px-2 py-0.5 ${isGood ? 'bg-emerald-500/15 text-emerald-200' : 'bg-red-500/20 text-red-200'}`}
              >
                {label}
                {times > 1 && ` × ${times}`}
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="shrink-0 text-right">
        <p className="text-xl font-bold text-white">
          {night.average === null ? <span className="text-white/60">–</span> : <>{night.average.toFixed(1)} <span aria-hidden className="text-base text-amber-400">★</span></>}
        </p>
        <p className="text-xs text-white/60">{night.answers} of {night.emailed} answered</p>
      </div>
    </div>
  );
}

function Nights({ report }: { report: FeedbackReport }) {
  return (
    <Card title="Nights" note="Click a night to see who rated it.">
      <ul className="divide-y divide-white/10">
        {report.nights.map((night) => (
          <li key={night.id}>
            {night.ratings.length === 0 ? (
              // Nothing to open; as far in as the nights with an arrow
              <div className="flex py-3 pl-6"><NightLine night={night} /></div>
            ) : (
              <details className="group">
                <summary className="flex cursor-pointer list-none items-start gap-2 rounded-lg py-3 hover:bg-white/5 [&::-webkit-details-marker]:hidden">
                  <ChevronRight aria-hidden className="mt-1 h-4 w-4 shrink-0 text-white/60 transition-transform group-open:rotate-90" />
                  <NightLine night={night} />
                </summary>
                <ul className="mb-3 ml-6 space-y-2 rounded-lg bg-white/5 p-3 text-sm">
                  {night.ratings.map(({ id, player, rating }) => (
                    <li key={id} className="flex items-baseline justify-between gap-4">
                      <span className="min-w-0 break-words text-white/90">{player}</span>
                      <Stars rating={rating} />
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </li>
        ))}
      </ul>
      {report.moreNights > 0 && <p className="mt-4 text-sm text-white/60">Plus {count(report.moreNights, 'older night')}.</p>}
    </Card>
  );
}

const ScoreCell = ({ average, answers }: Score) =>
  average === null ? (
    <span className="text-white/40"><span aria-hidden>–</span><span className="sr-only">no answers</span></span>
  ) : (
    <>
      <span className="font-semibold text-white">{average.toFixed(1)}</span>{' '}
      <span className="text-xs text-white/60">({answers})</span>
    </>
  );

function Venues({ report }: { report: FeedbackReport }) {
  return (
    <Card title="Venues by month" note="Average stars, with the number of answers in brackets.">
      {report.venues.length === 0 ? (
        <p className="text-sm text-white/60">No answers yet.</p>
      ) : (
        <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Venues by month">
          <table className="w-full text-sm text-white/80">
            <thead>
              <tr className="border-b border-white/10 text-right text-xs text-white/60">
                <th scope="col" className="py-2 pr-3 text-left font-medium">Venue</th>
                <th scope="col" className="px-2 py-2 font-medium">All</th>
                {/* Newest first, so a phone shows the latest months without scrolling */}
                {[...report.months].reverse().map((month) => (
                  <th key={month} scope="col" className="whitespace-nowrap px-2 py-2 font-medium">{monthName(month)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {report.venues.map((venue) => (
                <tr key={venue.key} className="border-b border-white/5 text-right last:border-0">
                  <th scope="row" className="min-w-28 break-words py-2 pr-3 text-left font-medium text-white">{venue.name}</th>
                  <td className="whitespace-nowrap px-2 py-2"><ScoreCell {...venue.total} /></td>
                  {venue.months
                    .map((score, i) => (
                      <td key={report.months[i]} className="whitespace-nowrap px-2 py-2"><ScoreCell {...score} /></td>
                    ))
                    .reverse()}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

function Comments({ report }: { report: FeedbackReport }) {
  return (
    <Card title="Recent comments" note="Newest first. Also lists players who said you may contact them.">
      {report.comments.length === 0 ? (
        <p className="text-sm text-white/60">No comments yet.</p>
      ) : (
        <ul className="divide-y divide-white/10">
          {report.comments.map((item) => (
            <li key={item.id} className="py-4 first:pt-0 last:pb-0">
              <div className="flex flex-wrap items-baseline justify-between gap-x-4">
                <p className="min-w-0 break-words font-medium text-white">{item.player}</p>
                <Stars rating={item.rating} />
              </div>
              <p className="break-words text-sm text-white/60">{gameLine(item.night)}</p>
              {item.comment && <p className="mt-2 whitespace-pre-line break-words text-white/90">{item.comment}</p>}
              {item.topics.length > 0 && <p className="mt-2 text-sm text-white/60">{item.topics.join(' · ')}</p>}
              {item.contactOk && (
                <p className="mt-2 break-words text-sm text-cyan-300">
                  You may contact them{item.email && <>: <a href={`mailto:${item.email}`} className="underline">{item.email}</a></>}
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
      {report.moreComments > 0 && <p className="mt-4 text-sm text-white/60">Plus {count(report.moreComments, 'older comment')}.</p>}
    </Card>
  );
}
