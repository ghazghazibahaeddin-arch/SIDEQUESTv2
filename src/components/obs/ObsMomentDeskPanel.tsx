'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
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
  revokedAt?: string | null;
  status?: 'active' | 'expired' | 'revoked';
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

function makeIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `web_${crypto.randomUUID()}`;
  }
  return `web_${Date.now()}_${Math.random().toString(36).slice(2, 12)}`;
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
  const [activeShares, setActiveShares] = useState<ShareRow[]>([]);
  const [expiredShares, setExpiredShares] = useState<ShareRow[]>([]);
  const [revokedShares, setRevokedShares] = useState<ShareRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<'mark' | 'share' | 'revoke' | null>(null);

  const [category, setCategory] = useState<string>('highlight');
  const [note, setNote] = useState('');
  const [vodUrl, setVodUrl] = useState('');
  const [includeSceneNames, setIncludeSceneNames] = useState(false);
  const [newShareUrl, setNewShareUrl] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Item 8: Keep stable client-generated idempotency key across retries for the same logical marker attempt
  const pendingMarkerKeyRef = useRef<{ fingerprint: string; key: string } | null>(null);
  const reqSeqRef = useRef(0);

  const loadData = useCallback(
    async (sessionId?: number | null) => {
      const seq = ++reqSeqRef.current;
      setLoading(true);
      setErrorMsg(null);
      // Item 39: Isolate/clear stale shares whenever switching sessions
      if (sessionId !== undefined) {
        setActiveShares([]);
        setExpiredShares([]);
        setRevokedShares([]);
      }
      try {
        const q = sessionId ? `?sessionId=${sessionId}` : '';
        const res = await apiFetch(`/api/integrations/obs/markers${q}`);
        const json = await res.json().catch(() => ({}));
        if (seq !== reqSeqRef.current) return;
        if (!res.ok) {
          setErrorMsg(json.error || 'Could not load Moment Desk data.');
          setActiveShares([]);
          setExpiredShares([]);
          setRevokedShares([]);
          return;
        }
        setSessions(json.sessions || []);
        const sid = json.selectedSessionId ?? null;
        setSelectedSessionId(sid);
        setMarkers(json.markers || []);

        if (sid) {
          const shareRes = await apiFetch(`/api/integrations/obs/shares?sessionId=${sid}`);
          if (seq !== reqSeqRef.current) return;
          if (shareRes.ok) {
            const shareJson = await shareRes.json().catch(() => ({}));
            setActiveShares(shareJson.activeShares || shareJson.shares || []);
            setExpiredShares(shareJson.expiredShares || []);
            setRevokedShares(shareJson.revokedShares || []);
          } else {
            // Item 39: Never leave previous session's share links visible on error
            setActiveShares([]);
            setExpiredShares([]);
            setRevokedShares([]);
            setErrorMsg('Could not load share links for the selected session.');
          }
        } else {
          setActiveShares([]);
          setExpiredShares([]);
          setRevokedShares([]);
        }
      } catch {
        if (seq !== reqSeqRef.current) return;
        setActiveShares([]);
        setExpiredShares([]);
        setRevokedShares([]);
        setErrorMsg('Network error loading OBS Moment Desk.');
      } finally {
        if (seq === reqSeqRef.current) setLoading(false);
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

  const selectedSession = sessions.find((s) => s.id === selectedSessionId) || null;

  const handleMarkMoment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busyAction) return;
    setBusyAction('mark');
    setErrorMsg(null);

    const fingerprint = `${selectedSession?.id ?? 'auto'}|${selectedSession?.connectionId ?? 'auto'}|${category}|${note.trim()}`;
    if (!pendingMarkerKeyRef.current || pendingMarkerKeyRef.current.fingerprint !== fingerprint) {
      pendingMarkerKeyRef.current = { fingerprint, key: makeIdempotencyKey() };
    }
    const idempotencyKey = pendingMarkerKeyRef.current.key;

    try {
      const res = await apiFetch('/api/integrations/obs/markers', {
        method: 'POST',
        body: JSON.stringify({
          category,
          note,
          sessionId: selectedSession?.id,
          connectionId: selectedSession?.connectionId,
          idempotencyKey,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        const msg = json.error || 'Could not save moment marker.';
        setErrorMsg(msg);
        pushToast(msg, 'error');
        return;
      }
      pendingMarkerKeyRef.current = null;
      setNote('');
      pushToast(
        json.deduplicated
          ? `Marker already saved at ${fmtOffset(json.marker?.offsetSeconds || 0)} (deduplicated).`
          : `Saved marker at ${fmtOffset(json.marker?.offsetSeconds || 0)}.`,
        'success'
      );
      await loadData(json.marker?.sessionId || selectedSessionId);
    } catch {
      const msg = 'Network error saving marker. Retry safely — your idempotency key is preserved.';
      setErrorMsg(msg);
      pushToast(msg, 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleCreateShare = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedSessionId || busyAction) return;
    setBusyAction('share');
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
        const msg = json.error || 'Could not create handoff link.';
        setErrorMsg(msg);
        pushToast(msg, 'error');
        return;
      }
      setNewShareUrl(json.shareUrl || null);
      pushToast('Read-only Editor Handoff link created (shown once).', 'success');
      await loadData(selectedSessionId);
    } catch {
      const msg = 'Network error creating share link.';
      setErrorMsg(msg);
      pushToast(msg, 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRevokeShare = async (id: number) => {
    if (busyAction) return;
    setBusyAction('revoke');
    setErrorMsg(null);
    try {
      const res = await apiFetch(`/api/integrations/obs/shares?id=${id}`, { method: 'DELETE' });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        const msg = json.error || 'Failed to revoke share link.';
        setErrorMsg(msg);
        pushToast(msg, 'error');
        return;
      }
      pushToast('Share link revoked.', 'info');
      await loadData(selectedSessionId);
    } catch {
      const msg = 'Network error revoking share link.';
      setErrorMsg(msg);
      pushToast(msg, 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const copy = async (text: string, key: string) => {
    const ok = await copyTextToClipboard(text);
    if (ok) {
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1600);
    }
  };

  const isSelectedSessionEnded = Boolean(selectedSession && selectedSession.status !== 'live');

  return (
    <div className="space-y-5 text-xs">
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-4">
        <div>
          <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white flex items-center gap-2">
            <Bookmark className="w-4 h-4 text-blue-500" />
            <span>OBS Moment Desk — Timestamp Bookmarks &amp; Editor Handoff</span>
          </h3>
          <p className="text-slate-500 mt-1">
            Saves lightweight bookmarks calculated from your selected live stream session start time on the server. No video is recorded, uploaded, or rendered by SIDEQUEST.
          </p>
        </div>

        {errorMsg && (
          <div className="p-3 rounded-lg border border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-300">
            {errorMsg}
          </div>
        )}

        {isSelectedSessionEnded && (
          <div className="p-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17] text-slate-500">
            Viewing ended session #{selectedSession?.id}. New live markers require an active live session — switch back to a LIVE session to mark moments.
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
            disabled={busyAction !== null || isSelectedSessionEnded}
            className="md:col-span-3 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-medium disabled:opacity-50"
          >
            {busyAction === 'mark' ? 'Saving...' : 'Mark Moment'}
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
                  #{s.id} · Device #{s.connectionId} · {s.status.toUpperCase()} · {new Date(s.startedAt).toLocaleString()}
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
                disabled={busyAction !== null}
                className="px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-medium disabled:opacity-50"
              >
                {busyAction === 'share' ? 'Creating...' : 'Create Share Link'}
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

          {activeShares.length > 0 && (
            <div className="space-y-1.5 pt-2 border-t border-slate-200 dark:border-slate-800">
              <p className="text-emerald-600 dark:text-emerald-400 font-medium">
                Active Share Links ({activeShares.length})
              </p>
              {activeShares.map((s) => (
                <div
                  key={s.id}
                  className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800"
                >
                  <span className="font-mono text-[11px] truncate">
                    #{s.id} · expires {new Date(s.expiresAt).toLocaleDateString()} · scenes: {s.includeSceneNames ? 'yes' : 'no'}
                  </span>
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => handleRevokeShare(s.id)}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded border border-rose-500/40 text-rose-500 disabled:opacity-50"
                  >
                    <Trash2 className="w-3 h-3" />
                    <span>Revoke</span>
                  </button>
                </div>
              ))}
            </div>
          )}

          {expiredShares.length > 0 && (
            <div className="space-y-1.5 pt-2 border-t border-slate-200 dark:border-slate-800">
              <p className="text-amber-600 dark:text-amber-400 font-medium">
                Expired Share Links ({expiredShares.length})
              </p>
              {expiredShares.map((s) => (
                <div
                  key={s.id}
                  className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-amber-500/5 border border-amber-500/20 text-slate-500"
                >
                  <span className="font-mono text-[11px] truncate">
                    #{s.id} · expired {new Date(s.expiresAt).toLocaleDateString()}
                  </span>
                  <span className="font-mono text-[10px] uppercase text-amber-600 dark:text-amber-400">Expired</span>
                </div>
              ))}
            </div>
          )}

          {revokedShares.length > 0 && (
            <div className="space-y-1.5 pt-2 border-t border-slate-200 dark:border-slate-800">
              <p className="text-slate-500 font-medium">
                Revoked Share Links ({revokedShares.length})
              </p>
              {revokedShares.map((s) => (
                <div
                  key={s.id}
                  className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800 text-slate-500"
                >
                  <span className="font-mono text-[11px] truncate">
                    #{s.id} · revoked {s.revokedAt ? new Date(s.revokedAt).toLocaleDateString() : ''}
                  </span>
                  <span className="font-mono text-[10px] uppercase text-rose-500">Revoked</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
