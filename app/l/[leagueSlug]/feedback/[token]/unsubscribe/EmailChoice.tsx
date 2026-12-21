'use client';

import { useState } from 'react';

export function EmailChoice({ token, leagueName, ...initial }: { token: string; leagueName: string; isOut: boolean }) {
  const [isOut, setIsOut] = useState(initial.isOut);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState('');

  const choose = async (choice: 'in' | 'out') => {
    setIsSaving(true);
    setError('');
    try {
      const response = await fetch(`/api/feedback/${token}/unsubscribe/`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ choice }),
      });
      if (!response.ok) throw new Error();
      setIsOut(choice === 'out');
    } catch {
      setError('That could not be saved. Check your internet and try again.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <>
      <div role="status">
        <h1 className="text-2xl font-bold text-[#f1f5f9]">{isOut ? 'You are unsubscribed' : 'Unsubscribe?'}</h1>
        <p className="mt-2 text-[#94a3b8]">
          {isOut
            ? `${leagueName} will not send you result emails or other league news. Password resets still arrive.`
            : `You will no longer get your results or other league news from ${leagueName} by email. Password resets still arrive.`}
        </p>
      </div>
      <button
        type="button"
        disabled={isSaving}
        onClick={() => choose(isOut ? 'in' : 'out')}
        className="mt-6 min-h-12 w-full rounded-lg bg-[#818cf8] px-4 font-bold text-[#14123a] shadow-[0_0_18px_rgba(129,140,248,.35)] hover:bg-[#a5b4fc] disabled:bg-[#1e293b] disabled:text-[#f1f5f9] disabled:shadow-none"
      >
        {isSaving ? 'Saving…' : isOut ? 'Get the emails again' : 'Unsubscribe'}
      </button>
      {error && <p role="alert" className="mt-3 text-sm text-[#fca5a5]">{error}</p>}
    </>
  );
}
