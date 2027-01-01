'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';

interface Finding {
  check: string;
  severity: 'medium' | 'low';
  text: string;
  whatToDo: string;
  count: number;
  examples: string[];
  /** To dismiss or restore each example. Null: stored before this was possible. */
  keys: string[] | null;
  /** Found, but not among the examples. */
  more: number;
  /** An admin page of the league, or another address. */
  page: { name: string; path: string; href?: undefined } | { name: string; href: string };
}

interface Cleanup {
  timezone: string;
  checkedAt: string | null;
  /** Only owners can. */
  canDismiss: boolean;
  findings: Finding[];
  dismissed: Finding[];
}

type Action = 'dismiss' | 'restore';
/** Without a key: the whole line. */
type Change = (action: Action, check: string, key?: string) => void;

function checkedOn({ checkedAt, timezone }: Cleanup) {
  if (!checkedAt) return 'Not checked yet. The league is checked every Monday morning.';
  const format = (timeZone?: string) =>
    new Date(checkedAt).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone });
  let when: string;
  try {
    when = format(timezone);
  } catch {
    when = format();
  }
  return `Checked ${when}. Anything you fixed since then shows after the next Monday check.`;
}

const LABEL: Record<Action, string> = { dismiss: 'Dismiss', restore: 'Restore' };

function ActionButton({ action, what, busy, onClick }: { action: Action; what: string; busy: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={busy}
      aria-label={`${LABEL[action]}: ${what}`}
      className="shrink-0 px-2 py-1 -my-1 rounded text-xs text-white/50 hover:text-white hover:bg-white/10 disabled:opacity-50"
    >
      {LABEL[action]}
    </button>
  );
}

/** The examples of a finding, each with its own button when there is more than one. */
function Examples({ finding, action, busy, change }: { finding: Finding; action: Action | null; busy: boolean; change: Change }) {
  if (finding.examples.length === 0) return null;
  return (
    <ul className="space-y-2 text-white/70 break-words">
      {finding.examples.map((example, i) => {
        const key = finding.keys?.[i];
        return (
          <li key={key ?? i} className="flex items-start gap-2">
            <span className="flex-1 min-w-0">{example}</span>
            {action && key && finding.count > 1 && (
              <ActionButton action={action} what={example} busy={busy} onClick={() => change(action, finding.check, key)} />
            )}
          </li>
        );
      })}
      {finding.more > 0 && <li>and {finding.more} more</li>}
    </ul>
  );
}

/** What the weekly check found, on the admin dashboard. */
export default function CleanupPanel({ leagueSlug }: { leagueSlug: string }) {
  const [cleanup, setCleanup] = useState<Cleanup | null>(null);
  const [showDismissed, setShowDismissed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch(`/api/${leagueSlug}/admin/cleanup/`)
      .then((res) => (res.ok ? res.json() : null))
      .then(setCleanup)
      .catch(() => setCleanup(null));
  }, [leagueSlug]);

  // Nothing to show while loading or where it isn't available
  if (!cleanup) return null;

  const change: Change = async (action, check, key) => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/${leagueSlug}/admin/cleanup/dismissals/`, {
        method: action === 'dismiss' ? 'POST' : 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ check, key, checkedAt: cleanup.checkedAt }),
      });
      const answer = await res.json();
      if (res.ok) setCleanup(answer);
      else setError(answer.error ?? 'That did not work. Try again.');
    } catch {
      setError('That did not work. Try again.');
    } finally {
      setBusy(false);
    }
  };
  const dismissedCount = cleanup.dismissed.reduce((sum, finding) => sum + finding.count, 0);

  return (
    <div className="mb-8">
      <div className="flex items-center justify-between mb-3">
        <h2 className="text-lg font-semibold text-white">Needs Cleaning Up</h2>
        <Link
          href={`/l/${leagueSlug}/admin/help/clean-up-league-data`}
          className="text-xs text-cyan-400 hover:text-cyan-300"
        >
          How to fix →
        </Link>
      </div>
      <div className="bg-white/5 border border-white/10 rounded-xl p-4">
        {cleanup.checkedAt && cleanup.findings.length === 0 && (
          <p className="text-sm text-green-400 mb-2">Nothing needs attention</p>
        )}
        {cleanup.findings.length > 0 && (
          <ul className="divide-y divide-white/5 mb-3">
            {cleanup.findings.map((finding) => (
              <li key={finding.check} className="py-2 first:pt-0 flex items-start gap-2">
                <details className="flex-1 min-w-0">
                  <summary className="flex items-start gap-2 text-sm cursor-pointer list-none [&::-webkit-details-marker]:hidden">
                    <span
                      aria-hidden
                      className={`mt-1.5 w-2 h-2 rounded-full shrink-0 ${
                        finding.severity === 'medium' ? 'bg-amber-400' : 'bg-white/30'
                      }`}
                    />
                    <span className="flex-1 min-w-0 text-white/80">
                      {finding.text}
                      {finding.severity === 'medium' && <span className="sr-only"> (look at this first)</span>}
                    </span>
                    <span className="text-xs text-cyan-400 shrink-0 mt-0.5">Details</span>
                  </summary>
                  <div className="pl-4 pt-2 text-xs text-white/50 space-y-2">
                    <p>{finding.whatToDo}</p>
                    <Examples finding={finding} action={cleanup.canDismiss ? 'dismiss' : null} busy={busy} change={change} />
                    <Link
                      href={finding.page.href ?? `/l/${leagueSlug}/admin/${finding.page.path}`}
                      className="inline-block py-1 text-cyan-400 hover:text-cyan-300"
                    >
                      Open {finding.page.name} →
                    </Link>
                  </div>
                </details>
                {cleanup.canDismiss && finding.keys && (
                  <div className="mt-0.5 flex">
                    <ActionButton action="dismiss" what={finding.text} busy={busy} onClick={() => change('dismiss', finding.check)} />
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
        {error && (
          <p role="alert" className="text-xs text-red-400 mb-2">
            {error}
          </p>
        )}
        <p className="text-xs text-white/40">{checkedOn(cleanup)}</p>
        {dismissedCount > 0 && (
          <div className="mt-2">
            <button
              type="button"
              onClick={() => setShowDismissed(!showDismissed)}
              aria-expanded={showDismissed}
              className="py-1 text-xs text-cyan-400 hover:text-cyan-300"
            >
              {showDismissed ? 'Hide' : 'Show'} dismissed ({dismissedCount})
            </button>
            {showDismissed && (
              <ul className="mt-1 divide-y divide-white/5 text-xs text-white/50">
                {cleanup.dismissed.map((finding) => (
                  <li key={finding.check} className="py-2 space-y-2">
                    <div className="flex items-start gap-2">
                      <span className="flex-1 min-w-0">{finding.text}</span>
                      {cleanup.canDismiss && (
                        <ActionButton action="restore" what={finding.text} busy={busy} onClick={() => change('restore', finding.check)} />
                      )}
                    </div>
                    <div className="pl-4">
                      <Examples finding={finding} action={cleanup.canDismiss ? 'restore' : null} busy={busy} change={change} />
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
