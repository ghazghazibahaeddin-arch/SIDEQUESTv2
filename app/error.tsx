'use client';

import { useEffect } from 'react';
import Link from 'next/link';

export default function GlobalAppError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error('[SIDEQUEST UI] Route boundary error:', error?.message || 'Unexpected render error');
  }, [error]);

  return (
    <div className="min-h-screen bg-[#0B0F17] text-slate-100 flex items-center justify-center p-6">
      <div className="max-w-md w-full rounded-2xl border border-slate-800 bg-[#111622] p-6 space-y-4 shadow-xl">
        <div className="text-xs font-semibold uppercase tracking-wider text-amber-400">
          SIDEQUEST NETWORK
        </div>
        <h1 className="text-xl font-bold text-white">Something went wrong loading this view</h1>
        <p className="text-sm text-slate-400">
          An unexpected rendering error occurred. Your session and saved workspace data are safe.
        </p>
        <div className="flex flex-wrap gap-3 pt-2">
          <button
            type="button"
            onClick={() => reset()}
            className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-sm font-medium text-white transition"
          >
            Try Again
          </button>
          <Link
            href="/"
            className="px-4 py-2 rounded-lg border border-slate-700 hover:border-slate-500 text-sm font-medium text-slate-200 transition"
          >
            Return Home
          </Link>
        </div>
      </div>
    </div>
  );
}
