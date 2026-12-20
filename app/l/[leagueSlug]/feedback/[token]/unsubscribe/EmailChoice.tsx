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
        <h1 className="text-2xl font-bold text-gray-900">{isOut ? 'You are unsubscribed' : 'Unsubscribe?'}</h1>
        <p className="mt-2 text-gray-700">
          {isOut
            ? `${leagueName} will not send you result emails or other league news. Password resets still arrive.`
            : `You will no longer get your results or other league news from ${leagueName} by email. Password resets still arrive.`}
        </p>
      </div>
      <button
        type="button"
        disabled={isSaving}
        onClick={() => choose(isOut ? 'in' : 'out')}
        className="mt-6 min-h-12 w-full rounded-lg bg-blue-700 px-4 font-semibold text-white hover:bg-blue-800 disabled:bg-gray-300 disabled:text-gray-700"
      >
        {isSaving ? 'Saving…' : isOut ? 'Get the emails again' : 'Unsubscribe'}
      </button>
      {error && <p role="alert" className="mt-3 text-sm text-red-700">{error}</p>}
    </>
  );
}
