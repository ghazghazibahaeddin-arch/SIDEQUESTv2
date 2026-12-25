'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { safeReadJson } from '../lib/safe-json';
import {
  Activity,
  Bug,
  CheckCircle2,
  Code2,
  Flame,
  RefreshCw,
  Search,
  Server,
  Video,
  ArrowRight,
  ExternalLink,
} from 'lucide-react';
import type { NavSection } from '../types/platform';
import {
  formatRelativeTimestamp,
  type ActivityCategory,
  type ActivityFeedItem,
} from '../lib/activity';

interface ActivityFeedProps {
  onNavigate: (nav: NavSection) => void;
  compact?: boolean;
  defaultLimit?: number;
  refreshSignal?: number;
}

const CATEGORY_TABS: { id: ActivityCategory; label: string }[] = [
  { id: 'all', label: 'All Activity' },
  { id: 'issues', label: 'Issues & Fixes' },
  { id: 'releases', label: 'Releases & QA' },
  { id: 'social', label: 'Social & Events' },
  { id: 'servers', label: 'Servers' },
  { id: 'campaigns', label: 'Campaigns' },
];

function getCategoryIcon(category: ActivityFeedItem['category'], eventType: string) {
  if (eventType === 'fix_verified') return <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />;
  if (category === 'issues') return <Bug className="w-4 h-4 text-amber-500 shrink-0" />;
  if (category === 'releases') return <Code2 className="w-4 h-4 text-blue-500 shrink-0" />;
  if (category === 'servers') return <Server className="w-4 h-4 text-cyan-500 shrink-0" />;
  if (category === 'campaigns') return <Video className="w-4 h-4 text-violet-500 shrink-0" />;
  return <Flame className="w-4 h-4 text-blue-500 shrink-0" />;
}

export function ActivityFeed({
  onNavigate,
  compact = false,
  defaultLimit = 18,
  refreshSignal = 0,
}: ActivityFeedProps) {
  const [category, setCategory] = useState<ActivityCategory>('all');
  const [query, setQuery] = useState('');
  const [items, setItems] = useState<ActivityFeedItem[]>([]);
  const [counts, setCounts] = useState<Record<ActivityCategory, number>>({
    all: 0,
    issues: 0,
    releases: 0,
    social: 0,
    servers: 0,
    campaigns: 0,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState<number>(0);

  const loadFeed = useCallback(
    async (cat: ActivityCategory, q: string) => {
      const sp = new URLSearchParams({
        category: cat,
        limit: String(defaultLimit),
      });
      if (q.trim()) sp.set('q', q.trim());

      const res = await fetch(`/api/activity?${sp.toString()}`);
      if (!res.ok) {
        throw new Error(`Activity API returned ${res.status}`);
      }
      const parsed = await safeReadJson<{
        items?: ActivityFeedItem[];
        counts?: Record<ActivityCategory, number>;
      }>(res);
      if (!parsed.data) {
        throw new Error(parsed.error || `Activity API returned invalid payload (${res.status})`);
      }
      const json = parsed.data;
      return {
        items: (json.items || []) as ActivityFeedItem[],
        counts: (json.counts || {
          all: 0,
          issues: 0,
          releases: 0,
          social: 0,
          servers: 0,
          campaigns: 0,
        }) as Record<ActivityCategory, number>,
      };
    },
    [defaultLimit]
  );

  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(() => {
      loadFeed(category, query)
        .then((payload) => {
          if (cancelled) return;
          setItems(payload.items);
          setCounts(payload.counts);
          setNowMs(Date.now());
          setError(null);
          setLoading(false);
        })
        .catch((err) => {
          if (cancelled) return;
          setError(err instanceof Error ? err.message : 'Unable to load activity feed');
          setLoading(false);
        });
    }, query ? 220 : 0);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [category, query, refreshSignal, loadFeed]);

  const handleManualRefresh = async () => {
    setLoading(true);
    try {
      const payload = await loadFeed(category, query);
      setItems(payload.items);
      setCounts(payload.counts);
      setNowMs(Date.now());
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to refresh activity feed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 sm:p-6 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white flex items-center gap-2">
            <Activity className="w-4 h-4 text-blue-500" />
            <span>Live Ecosystem Activity Feed</span>
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Chronological stream across FIXLOOP issues, verifications, resource releases, servers, and community activity.
          </p>
        </div>

        <button
          type="button"
          onClick={handleManualRefresh}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium whitespace-nowrap shrink-0 self-start sm:self-auto"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh Stream</span>
        </button>
      </div>

      {/* Category Filter Tabs & Inline Search */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800 overflow-x-auto">
          {CATEGORY_TABS.map((tab) => {
            const active = category === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setCategory(tab.id)}
                className={`px-2.5 py-1.5 rounded-md text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                  active
                    ? 'bg-white dark:bg-blue-600 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {tab.label}{' '}
                <span className="font-mono tabular-nums opacity-75">({counts[tab.id] || 0})</span>
              </button>
            );
          })}
        </div>

        {!compact && (
          <div className="flex items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-1.5 w-full md:w-64 focus-within:ring-2 focus-within:ring-blue-500">
            <Search className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              aria-label="Filter ecosystem activity stream"
              placeholder="Filter stream..."
              className="w-full bg-transparent text-xs text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none"
            />
          </div>
        )}
      </div>

      {/* States: Error / Loading Skeleton / Empty / Populated */}
      {error ? (
        <div className="py-6 text-center space-y-2">
          <p className="text-xs text-rose-500">{error}</p>
          <button
            type="button"
            onClick={handleManualRefresh}
            className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium"
          >
            Retry Feed
          </button>
        </div>
      ) : loading && items.length === 0 ? (
        <div className="space-y-3">
          {[1, 2, 3, 4].map((row) => (
            <div key={row} className="h-12 rounded-lg bg-slate-100 dark:bg-slate-800/60 animate-pulse" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className="py-8 text-center space-y-2.5 border border-dashed border-slate-200 dark:border-slate-800 rounded-lg">
          <p className="text-xs text-slate-500 dark:text-slate-400">
            No activity matches the selected category or filter.
          </p>
          <button
            type="button"
            onClick={() => {
              setCategory('all');
              setQuery('');
            }}
            className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium"
          >
            Reset Activity Filters
          </button>
        </div>
      ) : (
        <div className="divide-y divide-slate-200 dark:divide-slate-800">
          {items.map((item) => (
            <div
              key={item.id}
              className="py-3 first:pt-0 last:pb-0 flex items-start justify-between gap-4 hover:bg-slate-50/70 dark:hover:bg-slate-800/20 -mx-2 px-2 rounded-lg transition-colors"
            >
              <div className="flex items-start gap-3 min-w-0">
                <div className="mt-0.5">{getCategoryIcon(item.category, item.eventType)}</div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] font-mono text-slate-500 dark:text-slate-400">
                    <span className="text-blue-600 dark:text-blue-400 font-medium">{item.entityType}</span>
                    <span aria-hidden="true">·</span>
                    <span>{item.actorLabel}</span>
                    {item.statusBadge && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-slate-700 dark:text-slate-300">{item.statusBadge}</span>
                      </>
                    )}
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums" title={new Date(item.createdAt).toISOString()}>
                      {nowMs > 0 ? formatRelativeTimestamp(item.createdAt, nowMs) : new Date(item.createdAt).toISOString().slice(0, 10)}
                    </span>
                  </div>
                  <p className="text-sm font-medium text-slate-900 dark:text-white mt-0.5 truncate">
                    {item.title}
                  </p>
                  <p className="text-xs text-slate-600 dark:text-slate-400 line-clamp-1 mt-0.5">
                    {item.summary}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0 mt-1">
                {item.href && (
                  <a
                    href={item.href}
                    target="_blank"
                    rel="noreferrer"
                    aria-label={`Open public page for ${item.title}`}
                    className="p-1.5 rounded-md text-slate-400 hover:text-blue-500"
                    title="Open public route"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                )}
                <button
                  type="button"
                  onClick={() => onNavigate(item.tabTarget)}
                  className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap shrink-0"
                >
                  <span>Open</span>
                  <ArrowRight className="w-3.5 h-3.5 rtl:rotate-180" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
