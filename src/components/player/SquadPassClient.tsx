'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { Check, Copy, ExternalLink, Share2, Users } from 'lucide-react';
import { useAuth } from '@/src/context/AuthContext';
import { copyTextToClipboard } from '@/src/lib/clipboard';

export interface PublicSquadDto {
  title: string;
  expiresAt: string;
  expired: boolean;
  memberCount: number;
  maxMembers: number;
  seatsRemaining: number;
  joinLabel: string;
  server: {
    name: string;
    slug: string;
    region: string;
    language: string;
    framework: string;
    publicStatusUrl: string;
    cfxCode: string | null;
    discordUrl: string | null;
  };
  runtime: {
    state: string;
    lastHeartbeatAt: string | null;
    ageSeconds: number | null;
    playerCountAtLastHeartbeat: number | null;
  };
  publicIssues: Array<{
    referenceCode: string;
    title: string;
    status: string;
    priority: string;
  }>;
}

export function SquadPassClient({
  token,
  initialSquad,
}: {
  token: string;
  initialSquad: PublicSquadDto;
}) {
  const { isAuthenticated, apiFetch } = useAuth();
  const [squad, setSquad] = useState(initialSquad);
  const [busy, setBusy] = useState(false);
  const [joinedMessage, setJoinedMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const shareUrl = typeof window !== 'undefined' ? window.location.href : '';

  const handleJoin = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await apiFetch(`/api/player/squads/${encodeURIComponent(token)}/join`, {
        method: 'POST',
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json.error || 'Could not join squad.');
        return;
      }
      setJoinedMessage('Joined the squad (RSVP recorded — does not confirm FXServer connection).');
      const refreshRes = await fetch(`/api/player/squads/${encodeURIComponent(token)}`, { cache: 'no-store' });
      if (refreshRes.ok) {
        const refreshed = await refreshRes.json().catch(() => ({}));
        if (refreshed.squad) setSquad(refreshed.squad);
      }
    } catch {
      setError('Network error while joining squad. Please retry.');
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
        await navigator.share({ title: squad.title, url: shareUrl });
        return;
      } catch {
        // Fallback to copy
      }
    }
    await handleCopy();
  };

  const runtimeLabel =
    squad.runtime.state === 'RECENT_HEARTBEAT'
      ? `Recent FXServer heartbeat (${squad.runtime.ageSeconds}s ago)`
      : squad.runtime.state === 'STALE'
        ? `Unknown / Last seen ${squad.runtime.ageSeconds}s ago`
        : squad.runtime.state === 'DEGRADED'
          ? 'Degraded (latest heartbeat reported an error)'
          : 'Unknown (no FXServer heartbeat received)';

  return (
    <main className="min-h-screen bg-[#0B0F17] text-slate-100 py-10 px-4">
      <div className="max-w-2xl mx-auto space-y-6">
        <div className="rounded-xl border border-slate-800 bg-[#111827] p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-mono text-[11px] uppercase text-blue-400">Squad Ready Pass</span>
            <span className="font-mono text-[11px] text-slate-400">
              {squad.memberCount}/{squad.maxMembers} joined · {squad.seatsRemaining} seat(s) left
            </span>
          </div>
          <h1 className="text-xl font-bold text-white break-words">{squad.title}</h1>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div className="p-3 rounded-lg bg-[#0B0F17] border border-slate-800">
              <span className="text-slate-500 block">Server</span>
              <Link href={squad.server.publicStatusUrl} className="font-semibold text-blue-400 hover:underline">
                {squad.server.name}
              </Link>
              <span className="block text-slate-400 mt-0.5">
                {squad.server.framework} · {squad.server.region} · {squad.server.language}
              </span>
            </div>
            <div className="p-3 rounded-lg bg-[#0B0F17] border border-slate-800">
              <span className="text-slate-500 block">FXServer Status</span>
              <span className="font-mono font-semibold text-slate-200">{runtimeLabel}</span>
              {squad.runtime.playerCountAtLastHeartbeat !== null && (
                <span className="block text-slate-400 mt-0.5">
                  Players at last heartbeat: {squad.runtime.playerCountAtLastHeartbeat}
                </span>
              )}
            </div>
          </div>

          {squad.server.cfxCode && (
            <div className="p-3 rounded-lg bg-[#0B0F17] border border-slate-800 text-xs font-mono">
              CFX Join Code: <span className="text-emerald-400">{squad.server.cfxCode}</span>
            </div>
          )}

          {error && (
            <div className="p-3 rounded-lg border border-rose-500/40 bg-rose-500/10 text-rose-300 text-xs">{error}</div>
          )}
          {joinedMessage && (
            <div className="p-3 rounded-lg border border-emerald-500/40 bg-emerald-500/10 text-emerald-300 text-xs">
              {joinedMessage}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2 text-xs">
            {squad.expired ? (
              <span className="px-3 py-2 rounded-lg bg-slate-800 text-slate-400 font-medium">
                This Squad Pass has expired or closed
              </span>
            ) : !isAuthenticated ? (
              <Link
                href={`/?returnTo=${encodeURIComponent(`/squad/${token}`)}`}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-medium"
              >
                <Users className="w-3.5 h-3.5" />
                <span>Sign in to Join the squad</span>
              </Link>
            ) : (
              <button
                type="button"
                disabled={busy || squad.seatsRemaining <= 0}
                onClick={() => void handleJoin()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-medium disabled:opacity-50"
              >
                <Users className="w-3.5 h-3.5" />
                <span>{busy ? 'Joining...' : squad.seatsRemaining <= 0 ? 'Squad is full' : "I'm joining"}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => void handleCopy()}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-700 hover:bg-slate-800"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copied ? 'Copied' : 'Copy Link'}</span>
            </button>
            <button
              type="button"
              onClick={() => void handleShare()}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-700 hover:bg-slate-800"
            >
              <Share2 className="w-3.5 h-3.5" />
              <span>Share</span>
            </button>
            {squad.server.discordUrl && (
              <a
                href={squad.server.discordUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-indigo-500/40 text-indigo-300"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>Discord</span>
              </a>
            )}
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-[#111827] p-5 space-y-3 text-xs">
          <h2 className="font-semibold text-sm text-white">Top Public FIXLOOP Reports</h2>
          {squad.publicIssues.length === 0 ? (
            <p className="text-slate-400">No public FIXLOOP reports for this server right now.</p>
          ) : (
            <ul className="divide-y divide-slate-800">
              {squad.publicIssues.map((iss) => (
                <li key={iss.referenceCode} className="py-2 flex items-center justify-between gap-2">
                  <span className="truncate">
                    <span className="font-mono text-blue-400 mr-2">{iss.referenceCode}</span>
                    {iss.title}
                  </span>
                  <span className="font-mono text-[10px] uppercase text-slate-400 shrink-0">
                    {iss.status} · {iss.priority}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </main>
  );
}
