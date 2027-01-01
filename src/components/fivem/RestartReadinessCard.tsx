'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, HelpCircle, RefreshCw, ShieldAlert } from 'lucide-react';
import { useAuth } from '@/src/context/AuthContext';

interface OpsCheck {
  kind: 'resource' | 'convar_presence';
  name: string;
  required: boolean;
  passed: boolean;
  state?: string;
}

interface OpsSnapshotRow {
  id: number;
  serverId: number;
  status: 'ready' | 'warning' | 'blocked' | 'incomplete' | 'unknown';
  blockerCount: number;
  warningCount: number;
  checks: OpsCheck[];
  snapshotValid?: boolean;
  checksExpected?: number;
  checksReceived?: number;
  truncated?: boolean;
  sourceVersion?: string;
  resourceVersion: string;
  fxServerVersion: string;
  framework: string;
  playerCount: number;
  maxPlayers: number;
  reportedAt: string;
}

const STALE_AFTER_MS = 10 * 60 * 1000;

export function RestartReadinessCard({ serverId }: { serverId: number }) {
  const { apiFetch } = useAuth();
  const [latest, setLatest] = useState<OpsSnapshotRow | null>(null);
  const [previous, setPrevious] = useState<OpsSnapshotRow | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState<number | null>(null);

  const loadSnapshots = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch(`/api/integrations/fivem?serverId=${serverId}`);
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json.error || 'Could not load readiness snapshot.');
        return;
      }
      setLatest(json.latestOpsSnapshot || null);
      setPrevious(json.previousOpsSnapshot || null);
      setNowMs(Date.now());
    } catch {
      setError('Network error loading readiness status.');
    } finally {
      setLoading(false);
    }
  }, [apiFetch, serverId]);

  useEffect(() => {
    const t = setTimeout(() => {
      void loadSnapshots();
    }, 0);
    const interval = setInterval(() => {
      setNowMs(Date.now());
    }, 30_000);
    return () => {
      clearTimeout(t);
      clearInterval(interval);
    };
  }, [loadSnapshots]);

  const ageMs =
    latest && nowMs !== null ? Math.max(0, nowMs - new Date(latest.reportedAt).getTime()) : null;
  const isStale = ageMs !== null && ageMs > STALE_AFTER_MS;
  const ageLabel =
    ageMs === null ? 'unknown age' : ageMs < 60_000 ? `${Math.round(ageMs / 1000)}s ago` : `${Math.round(ageMs / 60_000)}m ago`;

  const displayStatus: 'ready' | 'warning' | 'blocked' | 'incomplete' | 'unknown' =
    !latest || isStale
      ? 'unknown'
      : latest.truncated || latest.snapshotValid === false || latest.checks.length === 0
        ? 'incomplete'
        : latest.status;

  // Short diff against previous snapshot
  const diffs: string[] = [];
  if (latest && previous) {
    const prevMap = new Map(previous.checks.map((c) => [`${c.kind}:${c.name}`, c]));
    for (const c of latest.checks) {
      const p = prevMap.get(`${c.kind}:${c.name}`);
      if (!p) {
        diffs.push(`Added check: ${c.name}`);
      } else if (p.passed !== c.passed || (c.kind === 'resource' && p.state !== c.state)) {
        if (c.kind === 'resource') {
          diffs.push(`${c.name}: ${p.state || 'unknown'} → ${c.state || 'unknown'}`);
        } else {
          diffs.push(`Convar ${c.name}: ${p.passed ? 'present' : 'missing'} → ${c.passed ? 'present' : 'missing'}`);
        }
      }
    }
  }

  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-4 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h4 className="font-display text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
            {displayStatus === 'ready' && <CheckCircle2 className="w-4 h-4 text-emerald-500" />}
            {displayStatus === 'warning' && <AlertTriangle className="w-4 h-4 text-amber-500" />}
            {displayStatus === 'blocked' && <ShieldAlert className="w-4 h-4 text-rose-500" />}
            {displayStatus === 'unknown' && <HelpCircle className="w-4 h-4 text-slate-400" />}
            <span>Restart Readiness (Preflight Snapshot)</span>
          </h4>
          <p className="text-slate-500 mt-0.5">
            Source: <span className="font-mono">FXServer resource (/sqready)</span>. Does not execute restarts or inspect source code.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadSnapshots()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 font-medium disabled:opacity-50"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Refresh Snapshot</span>
        </button>
      </div>

      {error && (
        <div className="p-2.5 rounded-lg border border-rose-500/40 bg-rose-500/10 text-rose-500">{error}</div>
      )}

      {!latest ? (
        <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] text-slate-500">
          Unknown — run <span className="font-mono text-slate-300">/sqready</span> from the FXServer console (or as an ACE <span className="font-mono">sidequest.ops</span> admin) to record a preflight snapshot. Browser diagnostics cannot write FXServer snapshots.
        </div>
      ) : (
        <div className="space-y-3">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <div className="p-3 rounded-lg bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800">
              <span className="text-slate-500 block">Current Status</span>
              <span
                className={`font-mono font-semibold uppercase ${
                  displayStatus === 'ready'
                    ? 'text-emerald-500'
                    : displayStatus === 'warning'
                      ? 'text-amber-500'
                      : displayStatus === 'blocked'
                        ? 'text-rose-500'
                        : displayStatus === 'incomplete'
                          ? 'text-amber-400'
                          : 'text-slate-400'
                }`}
              >
                {isStale
                  ? 'Unknown — stale'
                  : displayStatus === 'incomplete'
                    ? 'Incomplete check'
                    : displayStatus}
              </span>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800">
              <span className="text-slate-500 block">{isStale ? 'Last Known Blockers' : 'Blockers'}</span>
              <span className={`font-mono font-semibold ${isStale ? 'text-slate-400' : ''}`}>
                {isStale ? '—' : latest.blockerCount}
              </span>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800">
              <span className="text-slate-500 block">{isStale ? 'Last Known Warnings' : 'Warnings'}</span>
              <span className={`font-mono font-semibold ${isStale ? 'text-slate-400' : ''}`}>
                {isStale ? '—' : latest.warningCount}
              </span>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800">
              <span className="text-slate-500 block">Freshness / Source</span>
              <span className="font-mono text-[11px]">
                {ageLabel} · v{latest.sourceVersion || latest.resourceVersion}
              </span>
            </div>
          </div>

          {isStale && (
            <div className="p-3 rounded-lg border border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-300">
              Last known snapshot ({new Date(latest.reportedAt).toLocaleString()}, {ageLabel}) is stale and NOT a current readiness verdict.
              Previous counts: {latest.blockerCount} blocker(s), {latest.warningCount} warning(s). Re-run <span className="font-mono">/sqready</span> on FXServer.
            </div>
          )}

          {!isStale && (latest.truncated || latest.snapshotValid === false) && (
            <div className="p-3 rounded-lg border border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-300">
              Incomplete snapshot: received {latest.checksReceived ?? latest.checks.length} of {latest.checksExpected ?? latest.checks.length} expected checks. Readiness cannot be marked READY.
            </div>
          )}

          {diffs.length > 0 && (
            <div className="p-3 rounded-lg border border-blue-500/30 bg-blue-500/5 space-y-1">
              <p className="font-semibold text-blue-500">Changes since previous snapshot</p>
              <ul className="list-disc list-inside font-mono text-[11px] text-slate-600 dark:text-slate-300">
                {diffs.slice(0, 6).map((d, i) => (
                  <li key={i}>{d}</li>
                ))}
              </ul>
            </div>
          )}

          <div className="divide-y divide-slate-200 dark:divide-slate-800 rounded-lg border border-slate-200 dark:border-slate-800 max-h-48 overflow-y-auto">
            {latest.checks.map((c, idx) => (
              <div key={`${c.kind}-${c.name}-${idx}`} className="px-3 py-2 flex items-center justify-between gap-2">
                <span className="font-mono truncate">
                  {c.name}{' '}
                  <span className="text-slate-500">
                    ({c.kind === 'convar_presence' ? 'convar presence only' : c.required ? 'required resource' : 'optional resource'})
                  </span>
                </span>
                <span
                  className={`font-mono uppercase shrink-0 ${
                    c.passed ? 'text-emerald-500' : c.required ? 'text-rose-500' : 'text-amber-500'
                  }`}
                >
                  {c.kind === 'resource' ? c.state || 'unknown' : c.passed ? 'present' : 'missing'}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
