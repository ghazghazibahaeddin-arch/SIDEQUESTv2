import type { Metadata } from 'next';
import Link from 'next/link';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'SIDEQUEST Embed Widget',
};

export default async function EmbedWidgetPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const safeToken = String(token || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32);
  return (
    <div className="min-h-screen bg-transparent flex items-center justify-center p-4">
      <div className="w-full max-w-sm rounded-xl border border-slate-700 bg-[#0B0F17]/95 text-slate-100 p-4 space-y-2 shadow-lg">
        <div className="flex items-center justify-between text-[11px] font-mono">
          <span className="text-blue-400 font-bold">SIDEQUEST NETWORK</span>
          <span className="text-slate-500">WIDGET</span>
        </div>
        <p className="text-xs text-slate-300">
          Scoped revocable embed surface (token prefix: <code>{safeToken.slice(0, 8) || 'invalid'}</code>). Zero account credentials or private logs are exposed here.
        </p>
        <Link href="/" className="inline-block text-[11px] text-blue-400 hover:underline">
          Open SIDEQUEST →
        </Link>
      </div>
    </div>
  );
}
