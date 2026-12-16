'use client';

import { signOut } from 'next-auth/react';

export function SwitchAccountButton({ loginPath }: { loginPath: string }) {
  return (
    <button
      type="button"
      onClick={() => signOut({ callbackUrl: loginPath })}
      className="w-full py-2 px-4 bg-blue-600 hover:bg-blue-700 text-white font-medium rounded-md transition-colors"
    >
      Use a different account
    </button>
  );
}
