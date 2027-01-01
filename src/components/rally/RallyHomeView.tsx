'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Check, Copy, Plus, Share2, Trash2, Users, XCircle } from 'lucide-react';
import { useAuth } from '@/src/context/AuthContext';
import { copyTextToClipboard } from '@/src/lib/clipboard';
import { RALLY_TEMPLATE_META, RALLY_TEMPLATES, type RallyTemplate } from '@/src/lib/rally';

interface OwnerBoard {
  id: number;
  template: RallyTemplate;
  title: string;
  description: string;
  expiresAt: string;
  maxParticipants: number;
  status: string;
  joinedCount: number;
  waitlistCount: number;
}

export function RallyHomeView() {
  const { isAuthenticated, apiFetch } = useAuth();
  const [boards, setBoards] = useState<OwnerBoard[]>([]);
  const [activeCount, setActiveCount] = useState(0);
  const [maxActive, setMaxActive] = useState(3);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [template, setTemplate] = useState<RallyTemplate>('play');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [maxParticipants, setMaxParticipants] = useState(12);
  const [startsAtInput, setStartsAtInput] = useState('');
  const [expiresAtInput, setExpiresAtInput] = useState('');
  const [contextNote, setContextNote] = useState('');
  const [createdShareUrl, setCreatedShareUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const loadBoards = useCallback(async () => {
    if (!isAuthenticated) return;
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch('/api/rally');
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json.error || 'Could not load your Rally boards.');
        return;
      }
      setBoards(json.boards || []);
      setActiveCount(json.activeCount || 0);
      setMaxActive(json.maxActive || 3);
    } catch {
      setError('Network error loading Rally boards.');
    } finally {
      setLoading(false);
    }
  }, [apiFetch, isAuthenticated]);

  useEffect(() => {
    if (!isAuthenticated) return;
    const t = setTimeout(() => {
      void loadBoards();
    }, 0);
    return () => clearTimeout(t);
  }, [loadBoards, isAuthenticated]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setCreatedShareUrl(null);
    try {
      const startsAtIso = startsAtInput ? new Date(startsAtInput).toISOString() : undefined;
      const expiresAtIso = expiresAtInput ? new Date(expiresAtInput).toISOString() : undefined;
      if (startsAtInput && Number.isNaN(new Date(startsAtInput).getTime())) {
        setError('Start date is invalid.');
        return;
      }
      if (expiresAtInput && Number.isNaN(new Date(expiresAtInput).getTime())) {
        setError('Expiry date is invalid.');
        return;
      }
      if (startsAtIso && expiresAtIso && new Date(startsAtIso).getTime() >= new Date(expiresAtIso).getTime()) {
        setError('Start time must be before expiry time.');
        return;
      }
      const res = await apiFetch('/api/rally', {
        method: 'POST',
        body: JSON.stringify({
          template,
          title,
          description,
          maxParticipants,
          startsAt: startsAtIso,
          expiresAt: expiresAtIso,
          context: contextNote.trim() ? { template, notes: contextNote.trim() } : { template },
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json.error || 'Could not create Rally board.');
        return;
      }
      setTitle('');
      setDescription('');
      setStartsAtInput('');
      setExpiresAtInput('');
      setContextNote('');
      setCreatedShareUrl(json.shareUrl || null);
      await loadBoards();
    } catch {
      setError('Network error creating Rally board. Please retry.');
    } finally {
      setBusy(false);
    }
  };

  const handleClose = async (boardId: number) => {
    setBusy(true);
    setError(null);
    try {
      const res = await apiFetch('/api/rally', {
        method: 'PATCH',
        body: JSON.stringify({ boardId, action: 'close' }),
      });
      if (!res.ok) {
        const json = await res.json().catch(() => ({}));
        setError(json.error || 'Could not close Rally board.');
        return;
      }
      await loadBoards();
    } catch {
      setError('Network error closing Rally board.');
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (boardId: number) => {
    setBusy(true);
    setError(null);
    try {
      const res = await apiFetch(`/api/rally?id=${boardId}`, { method: 'DELETE' });
      if (!res.ok) {
        const json = await res.json().catch(() => ({}));
        setError(json.error || 'Could not delete Rally board.');
        return;
      }
      await loadBoards();
    } catch {
      setError('Network error deleting Rally board.');
    } finally {
      setBusy(false);
    }
  };

  const handleCopyShare = async () => {
    if (!createdShareUrl) return;
    const ok = await copyTextToClipboard(createdShareUrl);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    }
  };

  const handleWebShare = async () => {
    if (!createdShareUrl) return;
    if (typeof navigator !== 'undefined' && navigator.share) {
      try {
        await navigator.share({ title: title || 'SIDEQUEST Rally', url: createdShareUrl });
        return;
      } catch {
        // Fallback to copy
      }
    }
    await handleCopyShare();
  };

  return (
    <main className="min-h-screen bg-[#0B0F17] text-slate-100 py-10 px-4">
      <div className="max-w-4xl mx-auto space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <Link href="/" className="inline-flex items-center gap-1.5 text-xs text-blue-400 hover:underline mb-2">
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Back to SIDEQUEST</span>
            </Link>
            <h1 className="text-xl font-bold flex items-center gap-2">
              <Users className="w-5 h-5 text-blue-400" />
              <span>SIDEQUEST Rally — Free Universal Coordination Boards</span>
            </h1>
            <p className="text-xs text-slate-400 mt-1">
              Organize Play, Test a Fix, Review a Build, Watch Together, or Help sessions. Up to {maxActive} active boards per account, 50 seats each, 14-day automatic expiry.
            </p>
          </div>
          {isAuthenticated && (
            <span className="font-mono text-xs px-2.5 py-1 rounded border border-slate-700 bg-[#111827]">
              Active: {activeCount}/{maxActive}
            </span>
          )}
        </div>

        {!isAuthenticated ? (
          <div className="rounded-xl border border-slate-800 bg-[#111827] p-6 text-sm text-slate-300 space-y-3">
            <p>Sign in to create and manage a free Rally board. Guests never need an account to view or join a shared board link.</p>
            <Link href="/" className="inline-flex px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium">
              Go to Sign In
            </Link>
          </div>
        ) : (
          <>
            <form onSubmit={handleCreate} className="rounded-xl border border-slate-800 bg-[#111827] p-6 space-y-4 text-xs">
              <h2 className="text-sm font-semibold text-white flex items-center gap-1.5">
                <Plus className="w-4 h-4 text-blue-400" />
                <span>Create a Rally</span>
              </h2>
              {error && (
                <div className="p-3 rounded-lg border border-amber-500/40 bg-amber-500/10 text-amber-300">
                  {error}
                </div>
              )}
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                {RALLY_TEMPLATES.map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setTemplate(t)}
                    className={`px-3 py-2 rounded-lg border font-medium text-center ${
                      template === t
                        ? 'border-blue-500 bg-blue-600/20 text-blue-300'
                        : 'border-slate-800 bg-[#0B0F17] text-slate-300 hover:border-slate-700'
                    }`}
                  >
                    {RALLY_TEMPLATE_META[t].labelEn}
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <input
                  type="text"
                  required
                  minLength={4}
                  maxLength={90}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Rally title (4–90 chars)..."
                  className="sm:col-span-3 rounded-lg border border-slate-800 bg-[#0B0F17] px-3 py-2 text-slate-100"
                />
                <input
                  type="number"
                  min={2}
                  max={50}
                  value={maxParticipants}
                  onChange={(e) => setMaxParticipants(Number(e.target.value))}
                  className="rounded-lg border border-slate-800 bg-[#0B0F17] px-3 py-2 text-slate-100"
                  title="Max participants (2–50)"
                />
              </div>
              <textarea
                rows={3}
                maxLength={800}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Goal, steps, time, or notes (plain text, max 800 chars)..."
                className="w-full rounded-lg border border-slate-800 bg-[#0B0F17] px-3 py-2 text-slate-100"
              />
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <label className="space-y-1 text-slate-400">
                  <span>Starts at (optional)</span>
                  <input
                    type="datetime-local"
                    value={startsAtInput}
                    onChange={(e) => setStartsAtInput(e.target.value)}
                    className="w-full rounded-lg border border-slate-800 bg-[#0B0F17] px-3 py-2 text-slate-100"
                  />
                </label>
                <label className="space-y-1 text-slate-400">
                  <span>Expires at (optional, max 14d)</span>
                  <input
                    type="datetime-local"
                    value={expiresAtInput}
                    onChange={(e) => setExpiresAtInput(e.target.value)}
                    className="w-full rounded-lg border border-slate-800 bg-[#0B0F17] px-3 py-2 text-slate-100"
                  />
                </label>
                <label className="space-y-1 text-slate-400">
                  <span>Context note (optional)</span>
                  <input
                    type="text"
                    maxLength={120}
                    value={contextNote}
                    onChange={(e) => setContextNote(e.target.value)}
                    placeholder="e.g. Server EU-1 / SQ-1024"
                    className="w-full rounded-lg border border-slate-800 bg-[#0B0F17] px-3 py-2 text-slate-100"
                  />
                </label>
              </div>
              <button
                type="submit"
                disabled={busy || activeCount >= maxActive}
                className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-medium disabled:opacity-50"
              >
                {busy ? 'Creating...' : 'Create Rally Board'}
              </button>

              {createdShareUrl && (
                <div className="p-3.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-semibold text-emerald-300">Share this invite link (raw link shown once):</p>
                    <p className="font-mono text-[11px] break-all text-slate-200 mt-0.5">{createdShareUrl}</p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => void handleCopyShare()}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded bg-emerald-600 text-white"
                    >
                      {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{copied ? 'Copied' : 'Copy invite link'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleWebShare()}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-emerald-500/40 text-emerald-300"
                    >
                      <Share2 className="w-3.5 h-3.5" />
                      <span>Share</span>
                    </button>
                  </div>
                </div>
              )}
            </form>

            <div className="rounded-xl border border-slate-800 bg-[#111827] p-6 space-y-3 text-xs">
              <h2 className="text-sm font-semibold text-white">Your Rally Boards</h2>
              {loading ? (
                <p className="text-slate-400">Loading boards...</p>
              ) : boards.length === 0 ? (
                <p className="text-slate-400">No Rally boards created yet.</p>
              ) : (
                <div className="divide-y divide-slate-800">
                  {boards.map((b) => (
                    <div key={b.id} className="py-3 flex flex-wrap items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="font-semibold text-white truncate">
                          {b.title}{' '}
                          <span className="font-mono text-[10px] uppercase text-blue-400 ml-1">[{b.template}]</span>
                          <span
                            className={`font-mono text-[10px] uppercase ml-1 ${
                              b.status === 'open' ? 'text-emerald-400' : 'text-slate-500'
                            }`}
                          >
                            [{b.status}]
                          </span>
                        </p>
                        <p className="text-slate-400 font-mono text-[11px] mt-0.5">
                          {b.joinedCount}/{b.maxParticipants} joined · {b.waitlistCount} waitlist · expires{' '}
                          {new Date(b.expiresAt).toLocaleDateString()}
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {b.status === 'open' && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleClose(b.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-amber-500/40 text-amber-300"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            <span>Close</span>
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleDelete(b.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-rose-500/40 text-rose-400"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Delete</span>
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </main>
  );
}
