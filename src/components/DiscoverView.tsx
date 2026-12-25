'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Search,
  Compass,
  ArrowRight,
  UserPlus,
  ExternalLink,
  X,
  Copy,
  Server,
  Code2,
  Users,
  Bug,
  Video,
  Box,
  Calendar,
  AlertTriangle,
  RefreshCw,
  Download,
  ShieldCheck,
} from 'lucide-react';
import type { BootstrapPayload, NavSection } from '../types/platform';
import type { SearchFacetCount, SearchResultItem } from '../lib/search';
import { useAuth } from '../context/AuthContext';
import { copyTextToClipboard } from '../lib/clipboard';
import { safeReadJson } from '../lib/safe-json';

interface DiscoverViewProps {
  data: BootstrapPayload;
  onNavigate: (nav: NavSection, extraParams?: Record<string, string | null>) => void;
  onFollowToggle: (targetType: string, targetId: number) => Promise<void>;
  onRefresh: () => Promise<void>;
  onOpenUserProfile?: (userId: number) => void;
}

type BrowseTab = 'all' | 'servers' | 'resources' | 'assets' | 'communities' | 'members';

const ASSET_MARKETPLACE_TYPES = ['MLO', 'Map', 'Prop', 'Vehicle', 'Texture', '3D Model'] as const;
const ASSET_MARKETPLACE_FRAMEWORKS = ['Standalone', 'Qbox', 'QBCore', 'ESX', 'vRP'] as const;
const ASSET_MARKETPLACE_LICENSES = [
  'CC-BY-4.0',
  'CC0-1.0',
  'MIT',
  'Proprietary / FiveM Escrow',
  'Custom / Source-Available',
] as const;

const VALID_CATEGORIES = new Set([
  'all',
  'servers',
  'resources',
  'issues',
  'campaigns',
  'communities',
  'people',
  'assets',
  'posts',
  'events',
]);

const DEFAULT_TRENDING = [
  'Arabic FiveM',
  'Qbox',
  'cw-inventory-grid',
  'MLO',
  'NUI',
];

const QUICK_EXPLORE_CATEGORIES: {
  id: string;
  label: string;
  desc: string;
  targetNav: NavSection;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  {
    id: 'servers',
    label: 'FiveM Servers',
    desc: 'Status pages, frameworks & /sqreport servers',
    targetNav: 'servers',
    icon: Server,
  },
  {
    id: 'resources',
    label: 'Verified Resources',
    desc: 'Scripts, fxmanifest QA & Compat Lab',
    targetNav: 'developers',
    icon: Code2,
  },
  {
    id: 'issues',
    label: 'FIXLOOP Issues',
    desc: 'Public bug tracker & correlation signals',
    targetNav: 'fixloop',
    icon: Bug,
  },
  {
    id: 'communities',
    label: 'Communities',
    desc: 'RP hubs, channels & member onboarding',
    targetNav: 'communities',
    icon: Users,
  },
  {
    id: 'campaigns',
    label: 'Creator Campaigns',
    desc: 'Live tournaments, VOD clips & OBS overlays',
    targetNav: 'creators',
    icon: Video,
  },
  {
    id: 'assets',
    label: '3D / MLO Assets',
    desc: 'Blender 4.2+ QA & versioned studio projects',
    targetNav: 'workspace',
    icon: Box,
  },
  {
    id: 'events',
    label: 'Network Events',
    desc: 'Community tournaments, dev syncs & showcases',
    targetNav: 'communities',
    icon: Calendar,
  },
  {
    id: 'people',
    label: 'Developers & Creators',
    desc: 'Player Pass portfolios & contributors',
    targetNav: 'discover',
    icon: Compass,
  },
];

function readDiscoverParamsFromUrl(): {
  q: string;
  category: string;
  framework: string;
  language: string;
  sort: 'relevance' | 'recent';
} {
  if (typeof window === 'undefined') {
    return { q: '', category: 'all', framework: 'all', language: 'all', sort: 'relevance' };
  }
  const sp = new URLSearchParams(window.location.search);
  const rawCategory = (sp.get('category') || sp.get('type') || 'all').toLowerCase();
  const category = VALID_CATEGORIES.has(rawCategory) ? rawCategory : 'all';
  const rawFw = sp.get('framework') || 'all';
  const framework = ['all', 'Qbox', 'QBCore', 'ESX', 'Standalone'].includes(rawFw) ? rawFw : 'all';
  const rawLang = sp.get('language') || 'all';
  const language = ['all', 'Arabic', 'English'].includes(rawLang) ? rawLang : 'all';
  const sort = sp.get('sort') === 'recent' ? 'recent' : 'relevance';
  return {
    q: sp.get('q') || '',
    category,
    framework,
    language,
    sort,
  };
}

export function DiscoverView({
  data,
  onNavigate,
  onFollowToggle,
  onRefresh,
  onOpenUserProfile,
}: DiscoverViewProps) {
  const { apiFetch, openAuthModal, pushToast } = useAuth();
  const [initialUrlParams] = useState(() => readDiscoverParamsFromUrl());
  const [query, setQuery] = useState(initialUrlParams.q);
  const [typeFilter, setTypeFilter] = useState(initialUrlParams.category);
  const [frameworkFilter, setFrameworkFilter] = useState(initialUrlParams.framework);
  const [languageFilter, setLanguageFilter] = useState(initialUrlParams.language);
  const [sortBy, setSortBy] = useState<'relevance' | 'recent'>(initialUrlParams.sort);
  const [browseTab, setBrowseTab] = useState<BrowseTab>('all');
  const [assetSearch, setAssetSearch] = useState('');
  const [assetTypeFilter, setAssetTypeFilter] = useState('all');
  const [assetFrameworkFilter, setAssetFrameworkFilter] = useState('all');
  const [assetLicenseFilter, setAssetLicenseFilter] = useState('all');
  const [assetArtistFilter, setAssetArtistFilter] = useState('all');
  const [failedAssetPreviewIds, setFailedAssetPreviewIds] = useState<Record<number, boolean>>({});
  const [results, setResults] = useState<SearchResultItem[] | null>(null);
  const [facets, setFacets] = useState<SearchFacetCount[]>([]);
  const [trendingTags, setTrendingTags] = useState<string[]>(DEFAULT_TRENDING);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const searchAbortRef = useRef<AbortController | null>(null);
  const searchSeqRef = useRef(0);

  const followedUsers = new Set(data.follows.filter((f) => f.targetType === 'user').map((f) => f.targetId));
  const followedServers = new Set(data.follows.filter((f) => f.targetType === 'server').map((f) => f.targetId));
  const watchedResources = new Set(data.follows.filter((f) => f.targetType === 'resource').map((f) => f.targetId));

  const syncUrlParams = useCallback(
    (
      opts: {
        q: string;
        type: string;
        framework: string;
        language: string;
        sort: 'relevance' | 'recent';
      },
      mode: 'push' | 'replace' = 'replace'
    ) => {
      if (typeof window === 'undefined') return;
      const sp = new URLSearchParams(window.location.search);
      if (opts.q.trim()) sp.set('q', opts.q.trim());
      else sp.delete('q');

      if (opts.type !== 'all') sp.set('category', opts.type);
      else sp.delete('category');
      sp.delete('type');

      if (opts.framework !== 'all') sp.set('framework', opts.framework);
      else sp.delete('framework');

      if (opts.language !== 'all') sp.set('language', opts.language);
      else sp.delete('language');

      if (opts.sort !== 'relevance') sp.set('sort', opts.sort);
      else sp.delete('sort');

      const nextQs = sp.toString();
      const nextUrl = nextQs ? `${window.location.pathname}?${nextQs}` : window.location.pathname;
      const currentFull = `${window.location.pathname}${window.location.search}`;
      if (nextUrl === currentFull) return;
      if (mode === 'push') {
        window.history.pushState(null, '', nextUrl);
      } else {
        window.history.replaceState(null, '', nextUrl);
      }
    },
    []
  );

  // Press '/' outside inputs to quickly focus Discover search
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      e.preventDefault();
      searchInputRef.current?.focus();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Keep Discover filters synced with browser Back/Forward navigation
  useEffect(() => {
    const onPopState = () => {
      const next = readDiscoverParamsFromUrl();
      setQuery(next.q);
      setTypeFilter(next.category);
      setFrameworkFilter(next.framework);
      setLanguageFilter(next.language);
      setSortBy(next.sort);
      if (
        !next.q.trim() &&
        next.category === 'all' &&
        next.framework === 'all' &&
        next.language === 'all'
      ) {
        setResults(null);
        setFacets([]);
        setSearchError(null);
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const executeSearchQuery = useCallback(
    async (
      opts: {
        q: string;
        type: string;
        framework: string;
        language: string;
        sort: 'relevance' | 'recent';
      },
      historyMode: 'push' | 'replace' = 'replace'
    ) => {
      const hasFilters =
        opts.q.trim().length > 0 ||
        opts.type !== 'all' ||
        opts.framework !== 'all' ||
        opts.language !== 'all';

      syncUrlParams(opts, historyMode);

      if (!hasFilters) {
        setResults(null);
        setFacets([]);
        setSearchError(null);
        return;
      }

      searchAbortRef.current?.abort();
      const controller = new AbortController();
      searchAbortRef.current = controller;
      const seq = ++searchSeqRef.current;

      const sp = new URLSearchParams({
        q: opts.q.trim(),
        category: opts.type,
        type: opts.type,
        framework: opts.framework,
        language: opts.language,
        sort: opts.sort,
        browse: 'true',
      });

      setSearching(true);
      setSearchError(null);
      try {
        const res = await fetch(`/api/search?${sp.toString()}`, {
          signal: controller.signal,
        });
        const json = await res.json().catch(() => ({}));
        if (seq !== searchSeqRef.current) return;
        if (!res.ok) {
          throw new Error(json.error || `Search request failed (${res.status})`);
        }
        setResults(json.results || []);
        setFacets(json.facets || []);
        if (Array.isArray(json.trendingTags) && json.trendingTags.length > 0) {
          setTrendingTags(json.trendingTags);
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        if (seq !== searchSeqRef.current) return;
        setSearchError(
          err instanceof Error
            ? err.message
            : 'Unable to reach Search API. Please check your connection and retry.'
        );
      } finally {
        if (seq === searchSeqRef.current) {
          setSearching(false);
        }
      }
    },
    [syncUrlParams]
  );

  // Load initial trending suggestions from Search API facets
  useEffect(() => {
    let cancelled = false;
    fetch('/api/search?facets=true&limit=1')
      .then((res) => safeReadJson<{ trendingTags?: string[] }>(res))
      .then((parsed) => {
        if (cancelled || !parsed.ok || !parsed.data) return;
        if (Array.isArray(parsed.data.trendingTags) && parsed.data.trendingTags.length > 0) {
          setTrendingTags(parsed.data.trendingTags);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  // Live debounced search when typing or changing filters
  useEffect(() => {
    const hasFilters =
      query.trim().length > 0 ||
      typeFilter !== 'all' ||
      frameworkFilter !== 'all' ||
      languageFilter !== 'all';

    if (!hasFilters) {
      syncUrlParams({
        q: query,
        type: typeFilter,
        framework: frameworkFilter,
        language: languageFilter,
        sort: sortBy,
      });
      const resetTimer = window.setTimeout(() => {
        setResults(null);
        setFacets([]);
        setSearchError(null);
      }, 0);
      return () => window.clearTimeout(resetTimer);
    }

    const timer = setTimeout(() => {
      executeSearchQuery({
        q: query,
        type: typeFilter,
        framework: frameworkFilter,
        language: languageFilter,
        sort: sortBy,
      });
    }, 240);

    return () => clearTimeout(timer);
  }, [query, typeFilter, frameworkFilter, languageFilter, sortBy, executeSearchQuery, syncUrlParams]);

  const handleClearSearch = () => {
    searchAbortRef.current?.abort();
    setQuery('');
    setTypeFilter('all');
    setFrameworkFilter('all');
    setLanguageFilter('all');
    setSortBy('relevance');
    setResults(null);
    setFacets([]);
    setSearchError(null);
    syncUrlParams(
      { q: '', type: 'all', framework: 'all', language: 'all', sort: 'relevance' },
      'push'
    );
  };

  const handleOpenSearchResult = (r: SearchResultItem) => {
    if (r.categoryKey === 'issues') {
      const refMatch = r.title.match(/^([A-Z]+-\d+)/i);
      onNavigate('fixloop', refMatch ? { issue: refMatch[1] } : undefined);
      return;
    }
    if (r.categoryKey === 'people' && onOpenUserProfile) {
      const uid = Number(r.id);
      if (Number.isFinite(uid) && uid > 0) {
        onOpenUserProfile(uid);
        return;
      }
    }
    if (r.categoryKey === 'servers') {
      onNavigate('servers', { server: String(r.id) });
      return;
    }
    if (r.categoryKey === 'resources') {
      onNavigate('developers', { resource: String(r.id) });
      return;
    }
    if (r.categoryKey === 'communities') {
      onNavigate('communities', { community: String(r.id) });
      return;
    }
    if (r.categoryKey === 'campaigns') {
      onNavigate('creators', { campaign: String(r.id) });
      return;
    }
    if (r.categoryKey === 'assets') {
      setBrowseTab('assets');
      setAssetSearch(r.title);
      setResults(null);
      return;
    }
    onNavigate(r.tabTarget);
  };

  const handleFriendReq = async (addresseeId: number) => {
    if (addresseeId < 0) {
      const notice = 'Sample Mode profile is simulated. Exit Sample Mode to friend real members.';
      setMsg(notice);
      pushToast(notice, 'info');
      return;
    }
    const res = await apiFetch('/api/social', {
      method: 'POST',
      body: JSON.stringify({ action: 'friend_request', addresseeId }),
    });
    const json = await res.json().catch(() => ({}));
    if (res.ok) {
      setMsg('Friend request sent.');
      pushToast('Friend request sent.', 'success');
      await onRefresh();
    } else {
      setMsg(json.error || 'Please sign in or create an account to send friend requests.');
    }
  };

  // Marketplace & public 3D discovery MUST show only published, approved public assets (never private drafts).
  const publicAssets = data.assetProjects.filter(
    (a) => a.visibility === 'public' && (a.reviewStatus === 'published' || a.status === 'published')
  );
  const publicAssetArtists = Array.from(
    new Map(
      publicAssets
        .map((a) => data.users.find((u) => u.id === a.ownerId))
        .filter((u): u is NonNullable<typeof u> => Boolean(u))
        .map((u) => [u.id, u])
    ).values()
  );
  const filteredPublicAssets = publicAssets.filter((asset) => {
    if (assetTypeFilter !== 'all' && asset.assetType !== assetTypeFilter) return false;
    if (assetLicenseFilter !== 'all' && (asset.license || 'Custom / Source-Available') !== assetLicenseFilter) {
      return false;
    }
    if (assetArtistFilter !== 'all' && String(asset.ownerId) !== assetArtistFilter) return false;
    if (assetFrameworkFilter !== 'all') {
      const fws = asset.compatibility?.fivemFrameworks || ['Standalone'];
      if (!fws.some((fw) => fw.toLowerCase() === assetFrameworkFilter.toLowerCase())) {
        return false;
      }
    }
    if (assetSearch.trim()) {
      const q = assetSearch.trim().toLowerCase();
      const owner = data.users.find((u) => u.id === asset.ownerId);
      const hay = `${asset.name} ${asset.description || ''} ${asset.assetType} ${asset.license || ''} ${owner?.displayName || ''} ${owner?.handle || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const showServers = browseTab === 'all' || browseTab === 'servers';
  const showResources = browseTab === 'all' || browseTab === 'resources';
  const showAssets = browseTab === 'all' || browseTab === 'assets';
  const showCommunities = browseTab === 'all' || browseTab === 'communities';
  const showMembers = browseTab === 'all' || browseTab === 'members';

  const hasActiveFilter =
    query.trim().length > 0 ||
    typeFilter !== 'all' ||
    frameworkFilter !== 'all' ||
    languageFilter !== 'all';

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white flex items-center gap-2.5">
          <Compass className="w-6 h-6 text-blue-500" />
          <span>Search & Discovery</span>
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
          Instant multi-entity Search API &amp; directory across servers, verified resources, FIXLOOP issues, creator campaigns, developers, 3D creators, communities, and events. Press <code className="font-mono text-xs">/</code> to focus search.
        </p>
      </div>

      {msg && (
        <div
          role="status"
          className="px-4 py-2 rounded-lg border border-blue-500/30 bg-blue-500/10 text-xs text-blue-700 dark:text-blue-400 flex flex-wrap items-center justify-between gap-2"
        >
          <span>{msg}</span>
          {!data.currentUser && (
            <button
              type="button"
              onClick={() => openAuthModal('signin')}
              className="px-2.5 py-1 rounded bg-blue-600 text-white font-medium"
            >
              Sign In
            </button>
          )}
        </div>
      )}

      {/* Search Form with Multi-Facet Filters */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          executeSearchQuery(
            {
              q: query,
              type: typeFilter,
              framework: frameworkFilter,
              language: languageFilter,
              sort: sortBy,
            },
            'push'
          );
        }}
        className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 space-y-3"
      >
        <div className="flex flex-col lg:flex-row gap-3">
          <div className="flex-1 flex items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 focus-within:ring-2 focus-within:ring-blue-500">
            <Search className="w-4 h-4 text-slate-400 shrink-0" />
            <input
              ref={searchInputRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              aria-label="Search ecosystem entities"
              placeholder="Search Arabic FiveM servers, Qbox developers, inventory resources, MLO creators, campaigns..."
              className="w-full bg-transparent text-sm focus:outline-none"
            />
            {hasActiveFilter && (
              <button
                type="button"
                onClick={handleClearSearch}
                className="p-1 text-slate-400 hover:text-slate-600 dark:hover:text-white"
                aria-label="Clear search"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
          <select
            value={typeFilter}
            aria-label="Filter by category"
            onChange={(e) => setTypeFilter(e.target.value)}
            className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-xs"
          >
            <option value="all">All Categories</option>
            <option value="servers">Servers</option>
            <option value="resources">Resources</option>
            <option value="issues">FIXLOOP Issues</option>
            <option value="campaigns">Creator Campaigns</option>
            <option value="communities">Communities</option>
            <option value="people">Developers &amp; Creators</option>
            <option value="assets">3D / MLO Assets</option>
            <option value="posts">Posts &amp; Discussions</option>
            <option value="events">Events</option>
          </select>
          <select
            value={frameworkFilter}
            aria-label="Filter by FiveM framework"
            onChange={(e) => setFrameworkFilter(e.target.value)}
            className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-xs"
          >
            <option value="all">All Frameworks</option>
            <option value="Qbox">Qbox</option>
            <option value="QBCore">QBCore</option>
            <option value="ESX">ESX</option>
            <option value="Standalone">Standalone</option>
          </select>
          <select
            value={languageFilter}
            aria-label="Filter by language"
            onChange={(e) => setLanguageFilter(e.target.value)}
            className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-xs"
          >
            <option value="all">All Languages</option>
            <option value="Arabic">Arabic</option>
            <option value="English">English</option>
          </select>
          <select
            value={sortBy}
            aria-label="Sort search results"
            onChange={(e) => setSortBy(e.target.value === 'recent' ? 'recent' : 'relevance')}
            className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-xs"
          >
            <option value="relevance">Sort: Relevance</option>
            <option value="recent">Sort: Most Recent</option>
          </select>
          <button
            type="submit"
            className="px-5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium whitespace-nowrap shrink-0"
          >
            {searching ? 'Searching...' : 'Search'}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500 dark:text-slate-400">
          <span>Trending queries:</span>
          {trendingTags.map((tag) => (
            <button
              key={tag}
              type="button"
              onClick={() => setQuery(tag)}
              className="underline hover:text-blue-500"
            >
              {tag}
            </button>
          ))}
        </div>
      </form>

      {/* Search API Error Banner with Retry */}
      {searchError && (
        <div
          role="alert"
          className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-4 flex flex-wrap items-center justify-between gap-3 text-xs text-rose-700 dark:text-rose-300"
        >
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{searchError}</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() =>
                executeSearchQuery({
                  q: query,
                  type: typeFilter,
                  framework: frameworkFilter,
                  language: languageFilter,
                  sort: sortBy,
                })
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-medium"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Retry Search</span>
            </button>
            <button
              type="button"
              onClick={handleClearSearch}
              className="px-3 py-1.5 rounded-lg border border-rose-500/30 hover:bg-rose-500/10 font-medium"
            >
              Reset
            </button>
          </div>
        </div>
      )}

      {/* Search Results with Live Facet Filter Tabs */}
      {results !== null && (
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
              Search Results (<span className="font-mono tabular-nums">{results.length}</span>) — Ranked by Match Relevance (No Paid Placement)
            </h2>
            <button
              type="button"
              onClick={handleClearSearch}
              className="text-xs text-slate-500 hover:text-slate-900 dark:hover:text-white underline self-start sm:self-auto"
            >
              Reset search
            </button>
          </div>

          {facets.length > 0 && (
            <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800 max-w-full overflow-x-auto">
              <button
                type="button"
                onClick={() => setTypeFilter('all')}
                className={`px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap shrink-0 ${
                  typeFilter === 'all'
                    ? 'bg-white dark:bg-blue-600 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                All ({facets.reduce((sum, f) => sum + f.count, 0)})
              </button>
              {facets.map((facet) => (
                <button
                  key={facet.key}
                  type="button"
                  onClick={() => setTypeFilter(facet.key)}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap shrink-0 ${
                    typeFilter === facet.key
                      ? 'bg-white dark:bg-blue-600 text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {facet.label} <span className="font-mono tabular-nums">({facet.count})</span>
                </button>
              ))}
            </div>
          )}

          {results.length === 0 ? (
            <div className="py-6 text-center space-y-3">
              <p className="text-xs text-slate-500 dark:text-slate-400">
                No verified ecosystem entities match the active query and filters yet.
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={handleClearSearch}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  Clear All Filters
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('servers')}
                  className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium"
                >
                  Register First Server
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('fixloop', { report: '1' })}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  Submit FIXLOOP Report
                </button>
              </div>
            </div>
          ) : (
            <div className="divide-y divide-slate-200 dark:divide-slate-800">
              {results.map((r, idx) => (
                <div key={`${r.entityType}-${r.id}-${idx}`} className="py-3 flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <p className="text-xs font-mono text-blue-500">
                      {r.entityType} · <span className="tabular-nums">{r.relevanceScore}%</span> relevance ·{' '}
                      {r.signals.join(', ')}
                    </p>
                    <p className="text-sm font-semibold text-slate-900 dark:text-white mt-0.5 truncate">
                      {r.title}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">{r.subtitle}</p>
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    {r.href && (
                      <a
                        href={r.href}
                        target="_blank"
                        rel="noreferrer"
                        aria-label={`Open public page for ${r.title}`}
                        className="text-slate-400 hover:text-blue-500"
                        title="Open public page"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={() => handleOpenSearchResult(r)}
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
      )}

      {/* Quick Explore Categories (Shareable URL category filters) */}
      <section className="space-y-3">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
            Quick Explore Categories
          </h2>
          {typeFilter !== 'all' && (
            <button
              type="button"
              onClick={() => setTypeFilter('all')}
              className="text-xs text-blue-600 dark:text-blue-400 hover:underline"
            >
              Show All Categories
            </button>
          )}
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {QUICK_EXPLORE_CATEGORIES.map((cat) => {
            const Icon = cat.icon;
            const active = typeFilter === cat.id;
            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => {
                  setTypeFilter(cat.id);
                  executeSearchQuery(
                    {
                      q: query,
                      type: cat.id,
                      framework: frameworkFilter,
                      language: languageFilter,
                      sort: sortBy,
                    },
                    'push'
                  );
                }}
                aria-pressed={active}
                className={`p-3.5 rounded-xl border text-start transition-colors space-y-1.5 ${
                  active
                    ? 'border-blue-500 bg-blue-600/10'
                    : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] hover:border-blue-500/40'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <Icon className="w-4 h-4 text-blue-500 shrink-0" />
                  <span className="text-[10px] font-mono text-slate-500">
                    ?category={cat.id}
                  </span>
                </div>
                <p className="text-xs font-semibold text-slate-900 dark:text-white">{cat.label}</p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-1">{cat.desc}</p>
              </button>
            );
          })}
        </div>
      </section>

      {/* Segmented Ecosystem Directory Switcher */}
      <div className="flex items-center justify-between flex-wrap gap-3">
        <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
          Browse Ecosystem Directory
        </h2>
        <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-[#0E1420] border border-slate-200 dark:border-slate-800 w-fit max-w-full overflow-x-auto">
          {(
            [
              { id: 'all', label: 'All Highlights' },
              { id: 'servers', label: `Servers (${data.servers.length})` },
              { id: 'resources', label: `Resources (${data.resources.length})` },
              { id: 'assets', label: `3D Assets (${publicAssets.length})` },
              { id: 'communities', label: `Communities (${data.communities.length})` },
              { id: 'members', label: `Members (${data.users.length})` },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setBrowseTab(tab.id)}
              className={`px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
                browseTab === tab.id
                  ? 'bg-white dark:bg-blue-600 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Servers Directory */}
      {showServers && (
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
              <Server className="w-4 h-4 text-blue-500" />
              <span>FiveM Servers ({data.servers.length})</span>
            </h3>
            <button
              type="button"
              onClick={() => onNavigate('servers')}
              className="text-xs text-blue-600 dark:text-blue-400 hover:underline"
            >
              Open Server OS
            </button>
          </div>
          {data.servers.length === 0 ? (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <p className="text-xs text-slate-500 dark:text-slate-400">
                No FiveM servers listed yet. Register your server to publish a live <code className="font-mono">/status/&lt;slug&gt;</code> page and install <code className="font-mono">sidequest_fixloop</code>.
              </p>
              <button
                type="button"
                onClick={() => onNavigate('servers')}
                className="px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium shrink-0 self-start sm:self-auto"
              >
                Register Server
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {(browseTab === 'all' ? data.servers.slice(0, 6) : data.servers).map((srv) => (
                <div
                  key={srv.id}
                  className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 flex flex-col justify-between gap-4"
                >
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2 text-[11px] font-mono">
                      <span className="text-blue-600 dark:text-blue-400">
                        {srv.framework} · {srv.region}
                      </span>
                      <span className={srv.availability === 'operational' ? 'text-emerald-500' : 'text-amber-500'}>
                        {srv.availability}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => onNavigate('servers', { server: String(srv.id) })}
                        className="text-sm font-semibold text-slate-900 dark:text-white hover:text-blue-500 text-start truncate"
                      >
                        {srv.name}
                      </button>
                      <a
                        href={`/status/${srv.slug}`}
                        target="_blank"
                        rel="noreferrer"
                        aria-label={`Open public status page for ${srv.name}`}
                        title="Public Status Page"
                        className="text-slate-400 hover:text-blue-500 shrink-0"
                      >
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-2">
                      {srv.description || `${srv.language} community server running artifact ${srv.artifactVersion}.`}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                    <button
                      type="button"
                      onClick={() => onFollowToggle('server', srv.id)}
                      className="flex-1 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      {followedServers.has(srv.id) ? 'Following' : 'Follow'}
                    </button>
                    {srv.cfxCode && (
                      <button
                        type="button"
                        onClick={() => {
                          const cmd = `connect cfx.re/join/${srv.cfxCode}`;
                          void copyTextToClipboard(cmd).then((ok) => {
                            pushToast(
                              ok ? `Copied ${cmd}` : `Unable to copy automatically — use: ${cmd}`,
                              ok ? 'info' : 'error'
                            );
                          });
                        }}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium shrink-0"
                      >
                        <Copy className="w-3 h-3" />
                        <span>Copy IP</span>
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Resources Directory */}
      {showResources && (
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
              <Code2 className="w-4 h-4 text-blue-500" />
              <span>Verified FiveM Resources ({data.resources.length})</span>
            </h3>
            <button
              type="button"
              onClick={() => onNavigate('developers')}
              className="text-xs text-blue-600 dark:text-blue-400 hover:underline"
            >
              Open Developer Workbench
            </button>
          </div>
          {data.resources.length === 0 ? (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <p className="text-xs text-slate-500 dark:text-slate-400">
                No verified FiveM resources published yet. Add your script profile in Developer Workbench to track compatibility and releases.
              </p>
              <button
                type="button"
                onClick={() => onNavigate('developers')}
                className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium shrink-0 self-start sm:self-auto"
              >
                Publish Resource
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {(browseTab === 'all' ? data.resources.slice(0, 6) : data.resources).map((res) => {
                const latestPkgRel = data.releases.find(
                  (rel) => rel.resourceId === res.id && rel.hasPackage
                );
                return (
                  <div
                    key={res.id}
                    className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 flex flex-col justify-between gap-4"
                  >
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2 text-[11px] font-mono">
                        <span className="text-emerald-600 dark:text-emerald-400">
                          v{res.currentVersion} · {res.releaseChannel}
                        </span>
                        <span className="text-slate-500 truncate">
                          {res.frameworkCompatibility.join(' / ') || 'Standalone'}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => onNavigate('developers', { resource: String(res.id) })}
                        className="text-sm font-semibold font-mono text-slate-900 dark:text-white hover:text-blue-500 truncate text-start block w-full"
                      >
                        {res.name}
                      </button>
                      <div className="flex flex-wrap items-center gap-2 text-[10px] font-mono text-slate-500 dark:text-slate-400">
                        <span>{res.category || 'Scripts'}</span>
                        <span>· {res.license || 'Proprietary'}</span>
                        {res.downloadCount > 0 && (
                          <span className="text-blue-500">· {res.downloadCount} downloads</span>
                        )}
                      </div>
                      <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-2">
                        {res.description || 'Verified FiveM resource tracked on SIDEQUEST Workbench.'}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                      <button
                        type="button"
                        onClick={() => onFollowToggle('resource', res.id)}
                        className="flex-1 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        {watchedResources.has(res.id) ? 'Watching' : 'Watch Releases'}
                      </button>
                      {latestPkgRel && (
                        <a
                          href={`/api/resources/download/${latestPkgRel.id}`}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-emerald-500/40 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/10 text-xs font-medium shrink-0"
                          title={`Download ${res.name} v${latestPkgRel.version} ZIP`}
                        >
                          <Download className="w-3 h-3" />
                          <span>ZIP</span>
                        </a>
                      )}
                      <a
                        href={`/embed/resource/${res.slug}`}
                        target="_blank"
                        rel="noreferrer"
                        aria-label={`Open embeddable card for ${res.name}`}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium shrink-0"
                      >
                        <span>Card</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* 3D & MLO Asset Discovery / Free Marketplace */}
      {showAssets && (
        <section id="asset-marketplace" className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                <Box className="w-4 h-4 text-blue-500" />
                <span>Approved 3D &amp; MLO Asset Marketplace ({publicAssets.length})</span>
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                Only team-reviewed, approved public 3D assets with verified storage archives are listed here. All marketplace listings are free downloads.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('workspace')}
              className="text-xs text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap shrink-0"
            >
              Open 3D Creator Studio
            </button>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 text-xs">
            <input
              type="text"
              value={assetSearch}
              onChange={(e) => setAssetSearch(e.target.value)}
              aria-label="Filter 3D assets by name or description"
              placeholder="Filter 3D assets, MLOs, props..."
              className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-1.5"
            />
            <select
              aria-label="Filter 3D assets by type"
              value={assetTypeFilter}
              onChange={(e) => setAssetTypeFilter(e.target.value)}
              className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-2.5 py-1.5"
            >
              <option value="all">All Asset Types</option>
              {ASSET_MARKETPLACE_TYPES.map((t) => (
                <option key={t} value={t}>{t}</option>
              ))}
            </select>
            <select
              aria-label="Filter 3D assets by FiveM compatibility"
              value={assetFrameworkFilter}
              onChange={(e) => setAssetFrameworkFilter(e.target.value)}
              className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-2.5 py-1.5"
            >
              <option value="all">All FiveM Frameworks</option>
              {ASSET_MARKETPLACE_FRAMEWORKS.map((fw) => (
                <option key={fw} value={fw}>{fw}</option>
              ))}
            </select>
            <select
              aria-label="Filter 3D assets by license"
              value={assetLicenseFilter}
              onChange={(e) => setAssetLicenseFilter(e.target.value)}
              className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-2.5 py-1.5"
            >
              <option value="all">All Licenses</option>
              {ASSET_MARKETPLACE_LICENSES.map((lic) => (
                <option key={lic} value={lic}>{lic}</option>
              ))}
            </select>
            <select
              aria-label="Filter 3D assets by artist"
              value={assetArtistFilter}
              onChange={(e) => setAssetArtistFilter(e.target.value)}
              className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-2.5 py-1.5"
            >
              <option value="all">All 3D Artists</option>
              {publicAssetArtists.map((artist) => (
                <option key={artist.id} value={String(artist.id)}>
                  {artist.displayName} (@{artist.handle})
                </option>
              ))}
            </select>
          </div>

          {filteredPublicAssets.length === 0 ? (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {publicAssets.length === 0
                  ? 'No approved public 3D assets published yet. Upload a version in 3D Creator Studio or Blender 4.2+, complete team review, and approve to publish.'
                  : 'No published 3D assets match your active marketplace filters.'}
              </p>
              <button
                type="button"
                onClick={() => {
                  if (publicAssets.length === 0) {
                    onNavigate('workspace');
                  } else {
                    setAssetSearch('');
                    setAssetTypeFilter('all');
                    setAssetFrameworkFilter('all');
                    setAssetLicenseFilter('all');
                    setAssetArtistFilter('all');
                  }
                }}
                className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium shrink-0 self-start sm:self-auto"
              >
                {publicAssets.length === 0 ? 'Publish 3D Asset' : 'Reset Asset Filters'}
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {(browseTab === 'all' ? filteredPublicAssets.slice(0, 6) : filteredPublicAssets).map((asset) => {
                const artist = data.users.find((u) => u.id === asset.ownerId);
                const versions = (data.blenderAssetVersions || []).filter(
                  (v) => v.assetProjectId === asset.id
                );
                const pubVer =
                  versions.find((v) => v.id === asset.publishedVersionId) ||
                  versions.find((v) => v.visibility === 'public' && v.publishApproved) ||
                  versions[0];
                const previewSrc = !failedAssetPreviewIds[asset.id] ? asset.previewImages?.[0] : undefined;
                const qaLabel =
                  asset.qaSource === 'blender_bpy'
                    ? 'Blender 4.2+ bmesh QA'
                    : asset.qaSource === 'metadata_check'
                    ? 'Metadata Verified'
                    : 'Archive Stored';
                const frameworks = asset.compatibility?.fivemFrameworks?.join(' · ') || 'Standalone';

                return (
                  <div
                    key={asset.id}
                    className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-hidden flex flex-col justify-between"
                  >
                    <div>
                      <div className="h-36 bg-slate-100 dark:bg-[#0B0F17] border-b border-slate-200 dark:border-slate-800 flex items-center justify-center overflow-hidden">
                        {previewSrc ? (
                          /* eslint-disable-next-line @next/next/no-img-element */
                          <img
                            src={previewSrc}
                            alt={asset.name}
                            referrerPolicy="no-referrer"
                            onError={() =>
                              setFailedAssetPreviewIds((prev) => ({ ...prev, [asset.id]: true }))
                            }
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <div className="flex flex-col items-center gap-1.5 text-slate-400">
                            <Box className="w-7 h-7" />
                            <span className="text-[11px] font-mono">{asset.assetType}</span>
                          </div>
                        )}
                      </div>
                      <div className="p-4 space-y-2">
                        <div className="flex items-center justify-between gap-2 text-[11px] font-mono tabular-nums">
                          <span className="text-blue-600 dark:text-blue-400">
                            {asset.assetType} · v{asset.currentVersion}
                          </span>
                          <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                            Free Download
                          </span>
                        </div>
                        <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                          {asset.name}
                        </p>
                        <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-2">
                          {asset.description || `${asset.softwareUsed || 'Blender 4.2+'} · ${asset.textureInfo || 'Verified FiveM 3D pack'}.`}
                        </p>
                        <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 space-y-0.5 pt-1">
                          <p>
                            {asset.polyCount.toLocaleString()} tris · {asset.fileSizeMb} MB · {asset.downloadCount || 0} downloads
                          </p>
                          <p className="truncate">
                            Compat: {frameworks} · {asset.license || 'Custom / Source-Available'}
                          </p>
                          <p className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
                            <ShieldCheck className="w-3 h-3 shrink-0" />
                            <span>{qaLabel}</span>
                          </p>
                        </div>
                      </div>
                    </div>

                    <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 text-xs">
                      <button
                        type="button"
                        onClick={() => artist && onOpenUserProfile?.(artist.id)}
                        className="text-slate-600 dark:text-slate-300 hover:text-blue-500 truncate text-start"
                      >
                        {artist ? `${artist.displayName} (@${artist.handle})` : '3D Artist'}
                      </button>
                      {pubVer && pubVer.id > 0 ? (
                        <a
                          href={`/api/integrations/blender/download/${pubVer.id}`}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium whitespace-nowrap shrink-0"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>Free Download</span>
                        </a>
                      ) : (
                        <button
                          type="button"
                          onClick={() => onNavigate('workspace')}
                          className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium whitespace-nowrap shrink-0"
                        >
                          Inspect Details
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Communities Directory */}
      {showCommunities && (
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
              <Users className="w-4 h-4 text-blue-500" />
              <span>Independent Communities ({data.communities.length})</span>
            </h3>
            <button
              type="button"
              onClick={() => onNavigate('communities')}
              className="text-xs text-blue-600 dark:text-blue-400 hover:underline"
            >
              Open Communities
            </button>
          </div>
          {data.communities.length === 0 ? (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <p className="text-xs text-slate-500 dark:text-slate-400">
                No communities launched yet. Create a roleplay, developer, or creator community hub.
              </p>
              <button
                type="button"
                onClick={() => onNavigate('communities')}
                className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium shrink-0 self-start sm:self-auto"
              >
                Create Community
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {(browseTab === 'all' ? data.communities.slice(0, 6) : data.communities).map((comm) => (
                <button
                  key={comm.id}
                  type="button"
                  onClick={() => onNavigate('communities', { community: String(comm.id) })}
                  className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 hover:border-blue-500/50 transition-colors space-y-2 text-start w-full"
                >
                  <div className="flex items-center justify-between gap-2 text-[11px] font-mono">
                    <span className="text-blue-600 dark:text-blue-400">{comm.category} · {comm.language}</span>
                    <span className="text-slate-500 tabular-nums">{comm.memberCount} members</span>
                  </div>
                  <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">{comm.name}</p>
                  <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-2">
                    {comm.description || 'Independent GTA & FiveM community space.'}
                  </p>
                </button>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Member & Creator Directory */}
      {showMembers && (
      <section className="space-y-4">
        <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
          Players, Developers, Server Owners &amp; 3D Artists ({data.users.length})
        </h3>
        {data.users.length === 0 ? (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-8 text-center space-y-3">
            <p className="text-xs text-slate-500 dark:text-slate-400">
              No member profiles registered yet. Create an account as a Player, Server Owner, Developer, or Creator to join the directory.
            </p>
            <button
              type="button"
              onClick={() => openAuthModal('register')}
              className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium"
            >
              Create Account by Role
            </button>
          </div>
        ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {data.users.map((u) => (
            <div
              key={u.id}
              className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 flex flex-col justify-between gap-4"
            >
              <div className="space-y-2">
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    aria-label={`Open profile of ${u.displayName}`}
                    onClick={() => onOpenUserProfile?.(u.id)}
                    className="w-10 h-10 rounded-lg flex items-center justify-center text-xs font-bold text-white shrink-0 hover:opacity-90"
                    style={{ backgroundColor: u.avatarColor || '#2563EB' }}
                  >
                    {u.displayName.slice(0, 2).toUpperCase()}
                  </button>
                  <div className="min-w-0">
                    <button
                      type="button"
                      onClick={() => onOpenUserProfile?.(u.id)}
                      className="text-sm font-semibold text-slate-900 dark:text-white truncate hover:text-blue-500 block text-start"
                    >
                      {u.displayName}
                    </button>
                    <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                      @{u.handle}
                      {u.playerPassPublic && (
                        <>
                          {' · '}
                          <a
                            href={`/pass/${u.playerPassSlug}`}
                            target="_blank"
                            rel="noreferrer"
                            className="text-blue-500 hover:underline font-mono"
                          >
                            Pass
                          </a>
                        </>
                      )}
                    </p>
                  </div>
                </div>
                <p className="text-xs text-blue-600 dark:text-blue-400 font-medium">
                  {u.roles.join(' · ')}
                </p>
                <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-2">
                  {u.bio || 'SIDEQUEST ecosystem participant.'}
                </p>
                {u.skills.length > 0 && (
                  <p className="text-[11px] font-mono text-slate-500">
                    Skills: {u.skills.slice(0, 4).join(' · ')}
                  </p>
                )}
              </div>

              {data.currentUser?.id !== u.id && (
                <div className="flex items-center gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                  <button
                    type="button"
                    onClick={() => onFollowToggle('user', u.id)}
                    className="flex-1 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    {followedUsers.has(u.id) ? 'Following' : 'Follow'}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleFriendReq(u.id)}
                    className="inline-flex items-center justify-center gap-1 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium"
                  >
                    <UserPlus className="w-3.5 h-3.5" />
                    <span>Add Friend</span>
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
        )}
      </section>
      )}
    </div>
  );
}
