'use client';

import { useState } from 'react';
import { Bot, Check, Copy } from 'lucide-react';
import { ConnectSteps } from '@/app/oauth/ConnectSteps';

const EXAMPLES = [
  'Which venue am I best at?',
  'Where do I finish most often?',
  'Who knocks me out the most?',
  'Am I doing better than last year?',
  'How do I do on Fridays with more than 20 players?',
];

/** Lets a player connect their own Claude or ChatGPT to their own results. */
export function AssistantConnect({ address, ownersOnly }: { address: string; ownersOnly: boolean }) {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(address);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Copying can be blocked; the address can still be selected by hand
    }
  };

  return (
    <section className="bg-theme-surface rounded-lg p-6 mt-6 border border-gray-700">
      <div className="flex items-center gap-4 mb-4">
        <div className="p-3 bg-purple-500/20 rounded-lg">
          <Bot className="w-8 h-8 text-purple-400" aria-hidden />
        </div>
        <div>
          <h2 className="text-xl font-semibold">Ask your own AI assistant</h2>
          <p className="text-gray-400 text-sm">
            Connect Claude or ChatGPT to your results and ask anything about them
          </p>
        </div>
      </div>

      {ownersOnly && (
        <p className="text-sm text-amber-300 mb-4">
          Only league owners can see and use this for now.
        </p>
      )}

      <ul className="text-sm text-gray-400 space-y-1 list-disc pl-5 mb-4">
        {EXAMPLES.map((question) => (
          <li key={question}>{question}</li>
        ))}
      </ul>

      <p className="text-sm mb-1">Your connection address:</p>
      <div className="flex flex-wrap items-center gap-2 mb-4">
        <code className="w-full sm:w-auto sm:flex-1 min-w-0 p-2 bg-black/30 rounded break-all select-all text-sm">{address}</code>
        <button
          type="button"
          onClick={copy}
          className="inline-flex items-center gap-2 min-h-11 px-4 border border-gray-600 rounded hover:bg-theme-surface-hover transition-colors text-sm font-medium"
        >
          {copied ? <Check className="w-4 h-4" aria-hidden /> : <Copy className="w-4 h-4" aria-hidden />}
          <span aria-live="polite">{copied ? 'Copied' : 'Copy address'}</span>
        </button>
      </div>

      <details className="text-gray-300">
        <summary className="cursor-pointer text-sm font-medium py-2">How to connect it</summary>
        <div className="space-y-4 mt-2">
          <ConnectSteps />
        </div>
      </details>

      <p className="text-sm text-gray-400 mt-4">
        It can only read your own results and can&apos;t change anything. What it reads is sent to the
        company that runs the assistant. You can disconnect it at any time on the{' '}
        <a href="/oauth/connections/" className="underline hover:text-white">
          connected assistants
        </a>{' '}
        page.
      </p>
    </section>
  );
}
