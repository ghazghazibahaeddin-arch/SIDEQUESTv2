'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { Check, Copy, Flag, Share2, Users } from 'lucide-react';
import { copyTextToClipboard } from '@/src/lib/clipboard';

interface RallyParticipantDto {
  displayName: string;
  roleKey: string;
  status: string;
  joinedAt: string;
}

export function RallyBoardClient({
  token,
  initialBoard,
  initialParticipants,
  initialJoinedCount,
  initialWaitlistCount,
  initialMe,
}: {
  token: string;
  initialBoard: {
    template: string;
    title: string;
    description: string;
    actionLabel: string;
    context?: Record<string, unknown>;
    startsAt: string | null;
    expiresAt: string;
    maxParticipants: number;
    status: string;
    allowedRoles: string[];
    cta: { label: string; href: string };
  };
  initialParticipants: RallyParticipantDto[];
  initialJoinedCount: number;
  initialWaitlistCount: number;
  initialMe: { displayName: string; roleKey: string; status: string } | null;
}) {
  const [participants, setParticipants] = useState(initialParticipants);
  const [joinedCount, setJoinedCount] = useState(initialJoinedCount);
  const [waitlistCount, setWaitlistCount] = useState(initialWaitlistCount);
  const [me, setMe] = useState(initialMe);
  const [displayName, setDisplayName] = useState(initialMe?.displayName || '');
  const [roleKey, setRoleKey] = useState(initialMe?.roleKey || initialBoard.allowedRoles[0] || 'player');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [reported, setReported] = useState(false);
  const [reportNote, setReportNote] = useState<string | null>(null);

  const shareUrl = typeof window !== 'undefined' ? window.location.href : '';

  const contextEntries = Object.entries(initialBoard.context || {}).filter(
    ([k, v]) => k !== 'template' && (typeof v === 'string' || typeof v === 'number') && String(v).trim().length > 0
  );

  const refresh = async () => {
    try {
      const res = await fetch(`/api/public/rally/${encodeURIComponent(token)}`, { cache: 'no-store' });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json.error || 'Could not refresh board participants.');
        return;
      }
      setParticipants(json.participants || []);
      setJoinedCount(json.joinedCount || 0);
      setWaitlistCount(json.waitlistCount || 0);
      setMe(json.me || null);
    } catch {
      setError('Network error refreshing Rally board.');
    }
  };

  const handleJoin = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/public/rally/${encodeURIComponent(token)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'join', displayName, roleKey }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json.error || 'Could not join this Rally.');
        return;
      }
      await refresh();
    } catch {
      setError('Network error joining this Rally. Please retry.');
    } finally {
      setBusy(false);
    }
  };

  const handleLeave = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/public/rally/${encodeURIComponent(token)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'leave' }),
      });
      if (!res.ok) {
        const json = await res.json().catch(() => ({}));
        setError(json.error || 'Could not leave board.');
        return;
      }
      await refresh();
    } catch {
      setError('Network error leaving this Rally. Please retry.');
    } finally {
      setBusy(false);
    }
  };

  const handleCopy = async () => {
    if (!shareUrl) return;
    const ok = await copyTextToClipboard(shareUrl);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    }
  };

  const handleShare = async () => {
    if (typeof navigator !== 'undefined' && navigator.share && shareUrl) {
      try {
        await navigator.share({ title: initialBoard.title, url: shareUrl });
        return;
      } catch {
        // Fallback to copy
      }
    }
    await handleCopy();
  };

  const handleReport = async () => {
    setBusy(true);
    setError(null);
    setReportNote(null);
    try {
      const res = await fetch(`/api/public/rally/${encodeURIComponent(token)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'report', reason: 'user_flagged' }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json.error || 'Could not submit report. Please retry.');
        return;
      }
      setReported(true);
      setReportNote(json.reportId ? `Report recorded (#${json.reportId}).` : 'Report recorded.');
    } catch {
      setError('Network error submitting report. Please retry.');
    } finally {
      setBusy(false);
    }
  };

  const isOpen = initialBoard.status === 'open';

  return (
    <main className="min-h-screen bg-[#0B0F17] text-slate-100 py-10 px-4">
      <div className="max-w-2xl mx-auto space-y-6">
        <div className="rounded-xl border border-slate-800 bg-[#111827] p-6 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-mono text-[11px] uppercase px-2 py-0.5 rounded border border-blue-500/40 bg-blue-500/10 text-blue-300">
              {initialBoard.template}
            </span>
            <span
              className={`font-mono text-[11px] uppercase ${
                isOpen ? 'text-emerald-400' : 'text-amber-400'
              }`}
            >
              {initialBoard.status} · {joinedCount}/{initialBoard.maxParticipants} seats
              {waitlistCount > 0 ? ` · ${waitlistCount} waitlist` : ''}
            </span>
          </div>
          <h1 className="text-xl font-bold text-white break-words">{initialBoard.title}</h1>
          {initialBoard.description && (
            <p className="text-sm text-slate-300 whitespace-pre-wrap break-words">{initialBoard.description}</p>
          )}
          {contextEntries.length > 0 && (
            <dl className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-2 border-t border-slate-800/80 text-xs">
              {contextEntries.map(([key, value]) => (
                <div key={key} className="rounded-lg bg-[#0B0F17] border border-slate-800 px-3 py-2">
                  <dt className="font-mono text-[10px] uppercase text-slate-500">{key.replace(/_/g, ' ')}</dt>
                  <dd className="text-slate-200 break-words mt-0.5">{String(value)}</dd>
                </div>
              ))}
            </dl>
          )}
          {reportNote && (
            <div className="p-2.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 text-emerald-300 text-xs">
              {reportNote}
            </div>
          )}
          {error && (
            <div className="p-2.5 rounded-lg border border-rose-500/40 bg-rose-500/10 text-rose-300 text-xs flex items-center justify-between gap-2">
              <span>{error}</span>
              <button
                type="button"
                onClick={() => void refresh()}
                className="px-2 py-0.5 rounded border border-rose-400/50 hover:bg-rose-500/20 shrink-0"
              >
                Retry
              </button>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2 pt-2 text-xs">
            <button
              type="button"
              onClick={() => void handleCopy()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-700 hover:bg-slate-800"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copied ? 'Copied' : 'Copy invite link'}</span>
            </button>
            <button
              type="button"
              onClick={() => void handleShare()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-700 hover:bg-slate-800"
            >
              <Share2 className="w-3.5 h-3.5" />
              <span>Share</span>
            </button>
            <button
              type="button"
              disabled={reported || busy}
              onClick={() => void handleReport()}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-slate-400 hover:text-rose-400 disabled:opacity-60 ml-auto"
            >
              <Flag className="w-3.5 h-3.5" />
              <span>{reported ? 'Reported' : 'Report board'}</span>
            </button>
          </div>
        </div>

        {me && (
          <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-4 space-y-2 text-xs">
            <p className="font-semibold text-emerald-300">
              {me.status === 'joined' ? 'Your seat is reserved.' : 'You are on the waitlist.'} Share this board with anyone working with you.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <Link
                href={initialBoard.cta.href}
                className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-medium"
              >
                {initialBoard.cta.label}
              </Link>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleLeave()}
                className="px-3 py-1.5 rounded-lg border border-rose-500/40 text-rose-300"
              >
                Leave Board
              </button>
            </div>
          </div>
        )}

        {isOpen ? (
          <form onSubmit={handleJoin} className="rounded-xl border border-slate-800 bg-[#111827] p-5 space-y-3 text-xs">
            <h2 className="font-semibold text-sm text-white">
              {me ? 'Update your role / display name' : `${initialBoard.actionLabel} as Guest (no account needed)`}
            </h2>
            {error && (
              <div className="p-2.5 rounded-lg border border-rose-500/40 bg-rose-500/10 text-rose-300">{error}</div>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input
                type="text"
                required
                minLength={2}
                maxLength={40}
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="Display name (2–40 chars)"
                className="rounded-lg border border-slate-800 bg-[#0B0F17] px-3 py-2 text-slate-100"
              />
              <select
                value={roleKey}
                onChange={(e) => setRoleKey(e.target.value)}
                className="rounded-lg border border-slate-800 bg-[#0B0F17] px-3 py-2 text-slate-100"
              >
                {initialBoard.allowedRoles.map((r) => (
                  <option key={r} value={r}>
                    {r.replace(/_/g, ' ')}
                  </option>
                ))}
              </select>
            </div>
            <button
              type="submit"
              disabled={busy}
              className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-medium disabled:opacity-50"
            >
              {busy ? 'Saving...' : me ? 'Update Seat' : initialBoard.actionLabel}
            </button>
          </form>
        ) : (
          <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-xs text-amber-200">
            This Rally board is {initialBoard.status} and no longer accepts new participants.
          </div>
        )}

        <div className="rounded-xl border border-slate-800 bg-[#111827] p-5 space-y-3 text-xs">
          <h3 className="font-semibold text-sm text-white flex items-center gap-2">
            <Users className="w-4 h-4 text-blue-400" />
            <span>Participants ({participants.length})</span>
          </h3>
          {participants.length === 0 ? (
            <p className="text-slate-400">No one has joined yet.</p>
          ) : (
            <ul className="divide-y divide-slate-800">
              {participants.map((p, idx) => (
                <li key={`${p.displayName}-${idx}`} className="py-2 flex items-center justify-between gap-2">
                  <span className="font-medium text-slate-100 break-words">{p.displayName}</span>
                  <span className="font-mono text-[11px] text-slate-400 shrink-0">
                    {p.roleKey.replace(/_/g, ' ')} · {p.status}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <footer className="text-center text-xs text-slate-500">
          Organized with{' '}
          <Link href="/rally" className="text-blue-400 hover:underline">
            SIDEQUEST
          </Link>{' '}
          · Expires {new Date(initialBoard.expiresAt).toLocaleString()}
        </footer>
      </div>
    </main>
  );
}
