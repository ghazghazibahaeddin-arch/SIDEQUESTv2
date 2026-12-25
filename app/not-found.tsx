import Link from 'next/link';

export default function NotFoundPage() {
  return (
    <div className="min-h-screen bg-[#0B0F17] text-slate-100 flex items-center justify-center p-6">
      <div className="max-w-md w-full rounded-2xl border border-slate-800 bg-[#111622] p-6 space-y-4 shadow-xl">
        <div className="text-xs font-semibold uppercase tracking-wider text-blue-400">
          404 • SIDEQUEST NETWORK
        </div>
        <h1 className="text-xl font-bold text-white">Page not found</h1>
        <p className="text-sm text-slate-400">
          The workspace, pass, or campaign route you requested does not exist or has moved.
        </p>
        <div className="pt-2">
          <Link
            href="/"
            className="inline-flex px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-sm font-medium text-white transition"
          >
            Go to SIDEQUEST Home
          </Link>
        </div>
      </div>
    </div>
  );
}
