'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Bookmark, Check, Copy, Link2, Trash2 } from 'lucide-react';
import { useAuth } from '@/src/context/AuthContext';
import { copyTextToClipboard } from '@/src/lib/clipboard';

interface SessionRow {
  id: number;
  connectionId: number;
  startedAt: string;
  endedAt: string | null;
  durationSec: number;
  status: string;
}

interface MarkerRow {
  id: number;
  sessionId: number;
  offsetSeconds: number;
  category: string;
  note: string;
  sceneName: string | null;
  createdAt: string;
}

interface ShareRow {
  id: number;
  sessionId: number;
  includeSceneNames: boolean;
  vodUrl: string | null;
  expiresAt: string;
  createdAt: string;
}

const CATEGORIES = [
  { id: 'highlight', label: 'Highlight' },
  { id: 'funny', label: 'Funny' },
  { id: 'bug', label: 'Bug' },
  { id: 'question', label: 'Question' },
  { id: 'sponsor', label: 'Sponsor' },
  { id: 'editor_note', label: 'Editor Note' },
] as const;

function fmtOffset(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}` : `${m}:${String(r).padStart(2, '0')}`;
}

export function ObsMomentDeskPanel({
  pushToast,
}: {
  pushToast: (msg: string, variant?: 'success' | 'info' | 'error') => void;
}) {
  const { apiFetch } = useAuth();
  const [sessions, setSessions] = useState<SessionRow[]>([]);
  const [selectedSessionId, setSelectedSessionId] = useState<number | null>(null);
  const [markers, setMarkers] = useState<MarkerRow[]>([]);
  const [shares, setShares] = useState<ShareRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const [category, setCategory] = useState<string>('highlight');
  const [note, setNote] = useState('');
  const [vodUrl, setVodUrl] = useState('');
  const [includeSceneNames, setIncludeSceneNames] = useState(false);
  const [newShareUrl, setNewShareUrl] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadData = useCallback(
    async (sessionId?: number | null) => {
      setLoading(true);
      setErrorMsg(null);
      try {
        const q = sessionId ? `?sessionId=${sessionId}` : '';
        const res = await apiFetch(`/api/integrations/obs/markers${q}`);
        const json = await res.json().catch(() => ({}));
        if (!res.ok) {
          setErrorMsg(json.error || 'Could not load Moment Desk data.');
          return;
        }
        setSessions(json.sessions || []);
        const sid = json.selectedSessionId ?? null;
        setSelectedSessionId(sid);
        setMarkers(json.markers || []);

        if (sid) {
          const shareRes = await apiFetch(`/api/integrations/obs/shares?sessionId=${sid}`);
          if (shareRes.ok) {
            const shareJson = await shareRes.json().catch(() => ({}));
            setShares(shareJson.shares || []);
          }
        } else {
          setShares([]);
        }
      } catch {
        setErrorMsg('Network error loading OBS Moment Desk.');
      } finally {
        setLoading(false);
      }
    },
    [apiFetch]
  );

  useEffect(() => {
    const t = setTimeout(() => {
      void loadData();
    }, 0);
    return () => clearTimeout(t);
  }, [loadData]);

  const handleMarkMoment = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await apiFetch('/api/integrations/obs/markers', {
        method: 'POST',
        body: JSON.stringify({ category, note }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(json.error || 'Could not save moment marker.');
        pushToast(json.error || 'No active OBS stream session.', 'error');
        return;
      }
      setNote('');
      pushToast(`Saved marker at ${fmtOffset(json.marker?.offsetSeconds || 0)}.`, 'success');
      await loadData(json.marker?.sessionId || selectedSessionId);
    } finally {
      setBusy(false);
    }
  };

  const handleCreateShare = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedSessionId) return;
    setBusy(true);
    setErrorMsg(null);
    setNewShareUrl(null);
    try {
      const res = await apiFetch('/api/integrations/obs/shares', {
        method: 'POST',
        body: JSON.stringify({
          sessionId: selectedSessionId,
          vodUrl: vodUrl.trim() || undefined,
          includeSceneNames,
          expiryDays: 7,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(json.error || 'Could not create handoff link.');
        return;
      }
      setNewShareUrl(json.shareUrl || null);
      pushToast('Read-only Editor Handoff link created (shown once).', 'success');
      await loadData(selectedSessionId);
    } finally {
      setBusy(false);
    }
  };

  const handleRevokeShare = async (id: number) => {
    setBusy(true);
    try {
      const res = await apiFetch(`/api/integrations/obs/shares?id=${id}`, { method: 'DELETE' });
      if (res.ok) {
        pushToast('Share link revoked.', 'info');
        await loadData(selectedSessionId);
      }
    } finally {
      setBusy(false);
    }
  };

  const copy = async (text: string, key: string) => {
    const ok = await copyTextToClipboard(text);
    if (ok) {
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1600);
    }
  };

  return (
    <div className="space-y-5 text-xs">
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-4">
        <div>
          <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white flex items-center gap-2">
            <Bookmark className="w-4 h-4 text-blue-500" />
            <span>OBS Moment Desk — Timestamp Bookmarks &amp; Editor Handoff</span>
          </h3>
          <p className="text-slate-500 mt-1">
            Saves lightweight bookmarks calculated from your active stream session start time on the server. No video is recorded, uploaded, or rendered by SIDEQUEST.
          </p>
        </div>

        {errorMsg && (
          <div className="p-3 rounded-lg border border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-300">
            {errorMsg}
          </div>
        )}

        <form onSubmit={handleMarkMoment} className="grid grid-cols-1 md:grid-cols-12 gap-2.5">
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            className="md:col-span-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2"
          >
            {CATEGORIES.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>
          <input
            type="text"
            maxLength={240}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Short note (max 240 chars)..."
            className="md:col-span-6 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2"
          />
          <button
            type="submit"
            disabled={busy}
            className="md:col-span-3 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-medium disabled:opacity-50"
          >
            Mark Moment
          </button>
        </form>

        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
          <span className="text-slate-500">Session:</span>
          {sessions.length === 0 ? (
            <span className="text-slate-500">{loading ? 'Loading...' : 'No OBS stream sessions recorded yet.'}</span>
          ) : (
            <select
              value={selectedSessionId ?? ''}
              onChange={(e) => {
                const sid = Number(e.target.value);
                if (sid > 0) void loadData(sid);
              }}
              className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-2.5 py-1.5 font-mono"
            >
              {sessions.map((s) => (
                <option key={s.id} value={s.id}>
                  #{s.id} · {s.status.toUpperCase()} · {new Date(s.startedAt).toLocaleString()}
                </option>
              ))}
            </select>
          )}
        </div>

        <div className="divide-y divide-slate-200 dark:divide-slate-800 rounded-lg border border-slate-200 dark:border-slate-800 max-h-64 overflow-y-auto">
          {markers.length === 0 ? (
            <p className="p-4 text-slate-500">No markers for this session yet.</p>
          ) : (
            markers.map((m) => (
              <div key={m.id} className="px-3.5 py-2.5 flex items-start gap-3">
                <span className="font-mono font-semibold text-blue-500 shrink-0">{fmtOffset(m.offsetSeconds)}</span>
                <div className="min-w-0 flex-1">
                  <span className="font-mono uppercase text-[10px] text-slate-500 mr-2">{m.category}</span>
                  {m.sceneName && <span className="font-mono text-[10px] text-slate-400">({m.sceneName})</span>}
                  {m.note && <p className="text-slate-800 dark:text-slate-200 mt-0.5 break-words">{m.note}</p>}
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      {selectedSessionId && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-4">
          <h4 className="font-semibold text-slate-900 dark:text-white flex items-center gap-2">
            <Link2 className="w-4 h-4 text-emerald-500" />
            <span>Create Read-Only Editor Handoff Link (Expires in 7 days)</span>
          </h4>
          <form onSubmit={handleCreateShare} className="space-y-3">
            <input
              type="url"
              value={vodUrl}
              onChange={(e) => setVodUrl(e.target.value)}
              placeholder="Optional VOD link (HTTPS YouTube or Twitch only)..."
              className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2"
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="flex items-center gap-2 cursor-pointer text-slate-600 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={includeSceneNames}
                  onChange={(e) => setIncludeSceneNames(e.target.checked)}
                />
                <span>Include OBS scene names in shared view</span>
              </label>
              <button
                type="submit"
                disabled={busy}
                className="px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-medium disabled:opacity-50"
              >
                Create Share Link
              </button>
            </div>
          </form>

          {newShareUrl && (
            <div className="p-3 rounded-lg border border-emerald-500/40 bg-emerald-500/10 flex flex-wrap items-center justify-between gap-2">
              <span className="font-mono text-[11px] break-all text-emerald-700 dark:text-emerald-300">
                {newShareUrl}
              </span>
              <button
                type="button"
                onClick={() => copy(newShareUrl, 'new')}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-600 text-white shrink-0"
              >
                {copiedKey === 'new' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                <span>{copiedKey === 'new' ? 'Copied' : 'Copy Once'}</span>
              </button>
            </div>
          )}

          {shares.length > 0 && (
            <div className="space-y-1.5 pt-2 border-t border-slate-200 dark:border-slate-800">
              <p className="text-slate-500 font-medium">Active Share Links ({shares.length})</p>
              {shares.map((s) => (
                <div
                  key={s.id}
                  className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800"
                >
                  <span className="font-mono text-[11px] truncate">
                    #{s.id} · expires {new Date(s.expiresAt).toLocaleDateString()} · scenes: {s.includeSceneNames ? 'yes' : 'no'}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleRevokeShare(s.id)}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded border border-rose-500/40 text-rose-500"
                  >
                    <Trash2 className="w-3 h-3" />
                    <span>Revoke</span>
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
