import type { ReactNode } from 'react';

/** Same look as the login page, so signing in and approving feel like one flow. */
export function AssistantCard({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="min-h-screen flex items-center justify-center bg-gray-100 p-4">
      <main className="bg-white p-8 rounded-lg shadow-md w-full max-w-md space-y-4 text-gray-700">
        <h1 className="text-2xl font-bold text-center text-gray-800">{title}</h1>
        {children}
      </main>
    </div>
  );
}
