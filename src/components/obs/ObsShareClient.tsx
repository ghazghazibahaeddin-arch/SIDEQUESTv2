'use client';

import React, { useState } from 'react';
import { Check, Copy, ExternalLink, Film } from 'lucide-react';
import { copyTextToClipboard } from '@/src/lib/clipboard';

export interface PublicObsMarkerItem {
  offsetSeconds: number;
  timestamp: string;
  category: string;
  note: string;
  sceneName?: string | null;
}

export function ObsShareClient({
  title,
  durationSec,
  vodUrl,
  includeSceneNames,
  expiresAt,
  markers,
}: {
  title: string;
  durationSec: number;
  vodUrl: string | null;
  includeSceneNames: boolean;
  expiresAt: string;
  markers: PublicObsMarkerItem[];
}) {
  const [copied, setCopied] = useState<'csv' | 'text' | null>(null);

  const buildText = () =>
    markers
      .map(
        (m) =>
          `${m.timestamp} [${m.category}]${includeSceneNames && m.sceneName ? ` (${m.sceneName})` : ''} ${m.note}`.trim()
      )
      .join('\n');

  const buildCsv = () => {
    const esc = (v: string) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const header = includeSceneNames
      ? 'timestamp,offset_seconds,category,scene,note'
      : 'timestamp,offset_seconds,category,note';
    const rows = markers.map((m) =>
      includeSceneNames
        ? [esc(m.timestamp), m.offsetSeconds, esc(m.category), esc(m.sceneName || ''), esc(m.note)].join(',')
        : [esc(m.timestamp), m.offsetSeconds, esc(m.category), esc(m.note)].join(',')
    );
    return [header, ...rows].join('\n');
  };

  const handleCopy = async (kind: 'csv' | 'text') => {
    const ok = await copyTextToClipboard(kind === 'csv' ? buildCsv() : buildText());
    if (ok) {
      setCopied(kind);
      setTimeout(() => setCopied(null), 1800);
    }
  };

  return (
    <main className="min-h-screen bg-[#0B0F17] text-slate-100 py-10 px-4">
      <div className="max-w-3xl mx-auto space-y-6">
        <div className="rounded-xl border border-slate-800 bg-[#111827] p-6 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h1 className="text-lg font-semibold flex items-center gap-2">
              <Film className="w-5 h-5 text-blue-400" />
              <span>{title}</span>
            </h1>
            <span className="text-xs font-mono text-slate-400">Read-Only Editor Handoff</span>
          </div>
          <p className="text-xs text-slate-400">
            Session markers only — SIDEQUEST does not record, host, or render video clips.
            Duration: {Math.floor(durationSec / 60)}m {durationSec % 60}s · Expires:{' '}
            {new Date(expiresAt).toLocaleString()}
          </p>
          <div className="flex flex-wrap items-center gap-2 pt-2">
            <button
              type="button"
              onClick={() => handleCopy('text')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium"
            >
              {copied === 'text' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copied === 'text' ? 'Copied Text' : 'Copy Marker List'}</span>
            </button>
            <button
              type="button"
              onClick={() => handleCopy('csv')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-700 hover:bg-slate-800 text-xs font-medium"
            >
              {copied === 'csv' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copied === 'csv' ? 'Copied CSV' : 'Copy CSV'}</span>
            </button>
            {vodUrl && (
              <a
                href={vodUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-500/40 text-emerald-400 hover:bg-emerald-500/10 text-xs font-medium"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>Open Linked VOD</span>
              </a>
            )}
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-[#111827] overflow-hidden">
          {markers.length === 0 ? (
            <p className="p-6 text-xs text-slate-400">No moments were marked during this stream session.</p>
          ) : (
            <ul className="divide-y divide-slate-800">
              {markers.map((m, i) => (
                <li key={`${m.offsetSeconds}-${i}`} className="px-5 py-3 flex items-start gap-4 text-xs">
                  <span className="font-mono font-semibold text-blue-400 shrink-0">{m.timestamp}</span>
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono uppercase text-[11px] text-slate-300">{m.category}</span>
                      {includeSceneNames && m.sceneName && (
                        <span className="font-mono text-[11px] text-slate-500">Scene: {m.sceneName}</span>
                      )}
                    </div>
                    {m.note && <p className="text-slate-200 break-words">{m.note}</p>}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </main>
  );
}
