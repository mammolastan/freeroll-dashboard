'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Star } from 'lucide-react';
import { COMMENT_MAX, FEEDBACK_TOPICS, FeedbackTopic, isGoodRating } from '@/lib/feedback-topics';
import type { FeedbackAnswer, SavedAnswer } from '@/lib/services/game-feedback';

interface Props {
  token: string;
  leagueName: string;
  saved: SavedAnswer;
  isOpen: boolean;
  /** The star tapped in the email, saved as soon as the page is seen. */
  tapped: number | null;
}

const RATING_TEXT = ['', 'It was a bad night', 'It could have been better', 'It was okay', 'I had a good night', 'I had a great night'];

type Status = 'idle' | 'saving' | 'rated' | 'sent' | 'failed';

export function FeedbackForm({ token, leagueName, saved, isOpen, tapped }: Props) {
  const [rating, setRating] = useState(isOpen ? (tapped ?? saved.rating) : saved.rating);
  const [isPicking, setIsPicking] = useState(false);
  const [tags, setTags] = useState<FeedbackTopic[]>(
    tapped && saved.rating && isGoodRating(tapped) !== isGoodRating(saved.rating) ? [] : saved.tags
  );
  const [comment, setComment] = useState(saved.comment);
  const [contactOk, setContactOk] = useState(saved.contactOk);
  const [status, setStatus] = useState<Status>('idle');
  const [error, setError] = useState('');
  // One after the other, so an earlier tap never arrives after a later one
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const latest = useRef(0);

  const save = useCallback(
    (answer: FeedbackAnswer, done: Status) => {
      const turn = ++latest.current;
      setStatus('saving');
      setError('');
      const run = async () => {
        let problem = '';
        try {
          const response = await fetch(`/api/feedback/${token}/`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(answer),
            keepalive: true, // finishes even if the player closes the page at once
          });
          if (!response.ok) {
            problem = (await response.json().catch(() => null))?.error ?? 'Your feedback could not be saved. Try again in a moment.';
          }
        } catch {
          problem = 'No connection. Check your internet and try again.';
        }
        if (turn !== latest.current) return;
        setStatus(problem ? 'failed' : done);
        setError(problem);
      };
      queue.current = queue.current.then(run);
    },
    [token]
  );

  // The tap in the email. Not saved by just opening the link: mail scanners do that
  // too. They rarely run a page's code, and never bring it into view.
  const isTapSaved = useRef(false);
  useEffect(() => {
    if (!isOpen || !tapped) return;
    const saveTap = () => {
      if (isTapSaved.current || document.visibilityState !== 'visible') return;
      isTapSaved.current = true;
      save({ rating: tapped }, 'rated');
      // Reloading must not bring this rating back after the player changed it
      window.history.replaceState(window.history.state, '', window.location.pathname);
    };
    saveTap();
    document.addEventListener('visibilitychange', saveTap);
    return () => document.removeEventListener('visibilitychange', saveTap);
  }, [isOpen, tapped, save]);

  const pick = (stars: number) => {
    if (rating && isGoodRating(rating) !== isGoodRating(stars)) setTags([]);
    setRating(stars);
    setIsPicking(false);
    save({ rating: stars }, 'rated');
  };
  const toggle = (topic: FeedbackTopic) => {
    setTags((now) => (now.includes(topic) ? now.filter((t) => t !== topic) : [...now, topic]));
    if (status === 'sent') setStatus('idle');
  };

  if (!isOpen) {
    return (
      <section className="mt-6 border-t border-[#334155] pt-6">
        {rating && <Stars rating={rating} />}
        <h1 className="mt-3 text-xl font-bold text-[#f1f5f9]">{rating ? 'Thanks for your feedback' : 'Feedback is closed'}</h1>
        <p className="mt-1 text-[#94a3b8]">
          {rating ? 'It can no longer be changed.' : 'This link was for rating the night, and it has expired.'}
        </p>
      </section>
    );
  }

  const isAsking = rating === null || isPicking;
  const isGood = rating !== null && isGoodRating(rating);
  return (
    <section className="mt-6 border-t border-[#334155] pt-6">
      {isAsking ? (
        <>
          <h1 className="text-2xl font-bold text-[#f1f5f9]">How was tonight?</h1>
          <Stars rating={0} onPick={pick} />
        </>
      ) : (
        <>
          <Stars rating={rating} />
          <p className="mt-2 text-[#f1f5f9]">{RATING_TEXT[rating]}</p>
          <p role="status" className="min-h-5 text-sm text-[#f1f5f9]">
            {status === 'rated' && 'Your rating is saved.'}
          </p>
          <button type="button" onClick={() => setIsPicking(true)} className="min-h-11 px-3 text-sm text-[#94a3b8] underline">
            I changed my mind
          </button>

          <form
            className="mt-4"
            onSubmit={(event) => {
              event.preventDefault();
              save({ rating, tags, comment, contactOk }, 'sent');
            }}
          >
            <fieldset>
              <legend className="w-full">
                <span className="block text-2xl font-bold text-[#f1f5f9]">{isGood ? 'Glad to hear!' : 'Sorry to hear that'}</span>
                <span className="mt-1 block text-[#94a3b8]">{isGood ? 'What made it great?' : 'What went wrong?'}</span>
              </legend>
              <div className="mt-4 flex flex-wrap justify-center gap-2">
                {FEEDBACK_TOPICS.map((topic) => {
                  const isOn = tags.includes(topic.key);
                  return (
                    <button
                      key={topic.key}
                      type="button"
                      aria-pressed={isOn}
                      onClick={() => toggle(topic.key)}
                      className={`min-h-11 rounded-lg border px-4 py-2 text-sm ${
                        isOn ? 'border-[#818cf8] bg-[#818cf8] font-semibold text-[#14123a]' : 'border-[#334155] bg-transparent text-[#f1f5f9] hover:border-[#818cf8]'
                      }`}
                    >
                      {isGood ? topic.good : topic.bad}
                    </button>
                  );
                })}
              </div>
            </fieldset>

            <label htmlFor="comment" className="sr-only">
              Tell us a bit more
            </label>
            <textarea
              id="comment"
              rows={4}
              maxLength={COMMENT_MAX}
              value={comment}
              onChange={(event) => {
                setComment(event.target.value);
                if (status === 'sent') setStatus('idle');
              }}
              placeholder="Tell us a bit more (optional)"
              className="mt-6 w-full rounded-lg border border-[#334155] bg-[#0b1120] p-3 text-base text-[#f1f5f9] placeholder:text-[#94a3b8] focus:border-[#818cf8] focus:outline-none"
            />
            <p className="text-left text-xs text-[#94a3b8]">
              {comment.length} / {COMMENT_MAX} characters
            </p>

            <label className="mt-4 flex min-h-11 items-center gap-3 text-left text-sm text-[#f1f5f9]">
              <input
                type="checkbox"
                checked={contactOk}
                onChange={(event) => {
                  setContactOk(event.target.checked);
                  if (status === 'sent') setStatus('idle');
                }}
                className="h-5 w-5 shrink-0 accent-[#818cf8]"
              />
              OK for the league to contact me about this
            </label>

            <button
              type="submit"
              disabled={status === 'saving' || status === 'sent'}
              className="mt-4 min-h-12 w-full rounded-lg bg-[#818cf8] px-4 font-bold text-[#14123a] shadow-[0_0_18px_rgba(129,140,248,.35)] hover:bg-[#a5b4fc] disabled:bg-[#1e293b] disabled:text-[#f1f5f9] disabled:shadow-none"
            >
              {status === 'sent' ? 'Sent' : 'Send feedback'}
            </button>
          </form>
        </>
      )}

      <p role="status" className="mt-3 min-h-6 text-sm text-[#94a3b8]">
        {status === 'saving' && 'Saving…'}
        {status === 'sent' && 'Thank you! You can change your answers up to two days after you first rated.'}
      </p>
      {error && (
        <div role="alert" className="text-sm text-[#fca5a5]">
          {error}{' '}
          {rating !== null && (
            <button type="button" className="min-h-11 font-medium underline" onClick={() => save({ rating, tags, comment, contactOk }, 'sent')}>
              Try again
            </button>
          )}
        </div>
      )}
      <p className="mt-2 text-xs text-[#94a3b8]">Your name and your answers are shown to the owners of {leagueName}.</p>
    </section>
  );
}

function Stars({ rating, onPick }: { rating: number; onPick?: (stars: number) => void }) {
  const star = (n: number) => (
    <Star
      aria-hidden
      className={`h-10 w-10 ${n <= rating ? 'fill-[#818cf8] text-[#818cf8]' : 'fill-transparent text-[#94a3b8]'}`}
      strokeWidth={1.5}
    />
  );
  if (!onPick) {
    return (
      <div role="img" aria-label={`${rating} of 5 stars`} className="flex justify-center gap-1">
        {[1, 2, 3, 4, 5].map((n) => <span key={n}>{star(n)}</span>)}
      </div>
    );
  }
  return (
    <div className="mt-3 flex justify-center">
      {[1, 2, 3, 4, 5].map((n) => (
        <button key={n} type="button" aria-label={`${n} ${n === 1 ? 'star' : 'stars'}`} onClick={() => onPick(n)} className="rounded p-1.5 hover:bg-[#1c1d3f]">
          {star(n)}
        </button>
      ))}
    </div>
  );
}
