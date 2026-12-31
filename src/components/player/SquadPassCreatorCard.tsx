'use client';

import React, { useState } from 'react';
import { Check, Copy, Users } from 'lucide-react';
import { useAuth } from '@/src/context/AuthContext';
import { copyTextToClipboard } from '@/src/lib/clipboard';

export function SquadPassCreatorCard({
  serverId,
  serverName,
  publicStatusEnabled,
  isDemoData,
}: {
  serverId: number;
  serverName: string;
  publicStatusEnabled: boolean;
  isDemoData: boolean;
}) {
  const { isAuthenticated, apiFetch } = useAuth();
  const [title, setTitle] = useState(`Play together on ${serverName}`.slice(0, 80));
  const [maxMembers, setMaxMembers] = useState(4);
  const [busy, setBusy] = useState(false);
  const [shareUrl, setShareUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  if (!publicStatusEnabled || isDemoData) {
    return null;
  }

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAuthenticated) {
      setError('Sign in to create a free Squad Ready Pass.');
      return;
    }
    setBusy(true);
    setError(null);
    setShareUrl(null);
    try {
      const res = await apiFetch('/api/player/squads', {
        method: 'POST',
        body: JSON.stringify({ serverId, title, maxMembers, expiryHours: 12 }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json.error || 'Could not create Squad Pass.');
        return;
      }
      setShareUrl(json.shareUrl || null);
    } finally {
      setBusy(false);
    }
  };

  const handleCopy = async () => {
    if (!shareUrl) return;
    const ok = await copyTextToClipboard(shareUrl);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    }
  };

  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-3 text-xs">
      <div>
        <h4 className="font-display text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
          <Users className="w-4 h-4 text-emerald-500" />
          <span>Squad Ready Pass (Free Player Invite Card)</span>
        </h4>
        <p className="text-slate-500 mt-0.5">
          Create a 12-hour group invite card showing real heartbeat freshness, CFX code (if public), and top 3 public FIXLOOP reports.
        </p>
      </div>
      {error && (
        <div className="p-2.5 rounded-lg border border-amber-500/40 bg-amber-500/10 text-amber-500">{error}</div>
      )}
      <form onSubmit={handleCreate} className="flex flex-col sm:flex-row gap-2">
        <input
          type="text"
          required
          minLength={2}
          maxLength={80}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          className="flex-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2"
        />
        <select
          value={maxMembers}
          onChange={(e) => setMaxMembers(Number(e.target.value))}
          className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2"
        >
          {[2, 3, 4, 5, 6, 7, 8].map((n) => (
            <option key={n} value={n}>
              Max {n} players
            </option>
          ))}
        </select>
        <button
          type="submit"
          disabled={busy}
          className="px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-medium disabled:opacity-50 shrink-0"
        >
          {busy ? 'Creating...' : 'Create Squad Pass'}
        </button>
      </form>
      {shareUrl && (
        <div className="p-3 rounded-lg border border-emerald-500/40 bg-emerald-500/10 flex items-center justify-between gap-2">
          <span className="font-mono text-[11px] truncate text-emerald-700 dark:text-emerald-300">{shareUrl}</span>
          <button
            type="button"
            onClick={() => void handleCopy()}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-600 text-white shrink-0"
          >
            {copied ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
            <span>{copied ? 'Copied' : 'Copy'}</span>
          </button>
        </div>
      )}
    </div>
  );
}
