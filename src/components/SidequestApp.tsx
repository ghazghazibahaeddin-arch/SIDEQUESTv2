'use client';

import React, { useEffect, useState, useCallback, useMemo } from 'react';
import { motion } from 'motion/react';
import type {
  BootstrapPayload,
  NavSection,
  TenantContext,
  TenantOption,
  WorkspaceId,
} from '../types/platform';
import { useAuth } from '../context/AuthContext';
import { AppShell } from './AppShell';
import { HomeView } from './HomeView';
import { FixloopView } from './FixloopView';
import { SocialHubView } from './SocialHubView';
import { ServersView } from './ServersView';
import { DevelopersView } from './DevelopersView';
import { DiscoverView } from './DiscoverView';
import { CommunitiesView } from './CommunitiesView';
import { CreatorsView, WorkspaceStudioView } from './CreatorsAndStudioView';
import {
  MessagesView,
  NotificationsView,
  ProfilePassView,
  SettingsView,
} from './MessagesAndProfileViews';
import { AuthPortalModal } from './AuthPortalModal';
import { MemberProfileModal } from './MemberProfileModal';
import { PlatformLandingView } from './PlatformLandingView';
import { applyIsolatedDemoWorkspace } from '../lib/demo-workspace';
import { createSupabaseBrowserClient } from '../lib/supabase/client';
import { safeReadJson } from '../lib/safe-json';
import { getWorkspaceDef, getWorkspaceEligibility, parseTenantContextFromParams } from '../lib/workspaces';

const VALID_NAVS: NavSection[] = [
  'home',
  'social',
  'discover',
  'fixloop',
  'servers',
  'developers',
  'creators',
  'communities',
  'messages',
  'notifications',
  'profile',
  'workspace',
  'settings',
];

function computeUnreadMessagesCount(
  currentUserId: number,
  conversations: { id: number }[],
  members: { conversationId: number; userId: number; archived?: boolean; lastReadAt?: string | null }[],
  messages: { conversationId: number; senderId: number; createdAt: string }[]
): number {
  const myByConv = new Map(
    members.filter((m) => m.userId === currentUserId).map((m) => [m.conversationId, m])
  );
  let count = 0;
  for (const conv of conversations) {
    const myMem = myByConv.get(conv.id);
    if (!myMem || myMem.archived) continue;
    const lastReadMs = myMem.lastReadAt ? new Date(myMem.lastReadAt).getTime() : 0;
    for (const msg of messages) {
      if (
        msg.conversationId === conv.id &&
        msg.senderId !== currentUserId &&
        new Date(msg.createdAt).getTime() > lastReadMs
      ) {
        count += 1;
      }
    }
  }
  return count;
}

export function SidequestApp({ initialNav = 'home' }: { initialNav?: NavSection }) {
  const { authReady, authUser, locale, apiFetch, pushToast, openAuthModal } = useAuth();
  const isAr = locale === 'ar';
  const [activeNav, setActiveNav] = useState<NavSection>(initialNav);
  const [activeWorkspace, setActiveWorkspace] = useState<WorkspaceId>('player');
  const [tenantContext, setTenantContext] = useState<TenantContext>({ type: 'personal', id: null });
  const [workspaceTabParam, setWorkspaceTabParam] = useState<'assets' | 'managed' | 'admin' | null>(null);
  const [fixloopInitialTab, setFixloopInitialTab] = useState<'inbox' | 'report'>('inbox');
  const [prefillServerId, setPrefillServerId] = useState<number | null>(null);
  const [deepLinkIssueRef, setDeepLinkIssueRef] = useState<string | null>(null);
  const [focusedServerId, setFocusedServerId] = useState<number | null>(null);
  const [focusedResourceId, setFocusedResourceId] = useState<number | null>(null);
  const [focusedCommunityId, setFocusedCommunityId] = useState<number | null>(null);
  const [focusedCampaignId, setFocusedCampaignId] = useState<number | null>(null);
  const [dmRecipientId, setDmRecipientId] = useState<number | null>(null);
  const [profileModalUserId, setProfileModalUserId] = useState<number | null>(null);
  const [unreadMessagesCount, setUnreadMessagesCount] = useState<number>(0);
  const [data, setData] = useState<BootstrapPayload | null>(null);
  const [demoMode, setDemoMode] = useState<boolean>(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const toggleDemoMode = useCallback((next: boolean) => {
    setDemoMode(next);
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      if (next) url.searchParams.set('demo', '1');
      else url.searchParams.delete('demo');
      window.history.replaceState({}, '', url.toString());
    }
  }, []);

  const navigateTo = useCallback((nav: NavSection, extraParams?: Record<string, string | null>) => {
    setActiveNav(nav);
    if (nav === 'fixloop') {
      if (extraParams?.report === '1') {
        setFixloopInitialTab('report');
        setPrefillServerId(extraParams.server ? Number(extraParams.server) || null : null);
        setDeepLinkIssueRef(null);
      } else if (extraParams && 'issue' in extraParams) {
        setDeepLinkIssueRef(extraParams.issue || null);
        if (extraParams.issue) {
          setFixloopInitialTab('inbox');
        }
      }
    } else {
      setDeepLinkIssueRef(null);
    }

    if (nav === 'servers') {
      setFocusedServerId(extraParams?.server ? Number(extraParams.server) || null : null);
    } else {
      setFocusedServerId(null);
    }

    if (nav === 'developers') {
      setFocusedResourceId(extraParams?.resource ? Number(extraParams.resource) || null : null);
    } else {
      setFocusedResourceId(null);
    }

    if (nav === 'communities') {
      setFocusedCommunityId(extraParams?.community ? Number(extraParams.community) || null : null);
    } else {
      setFocusedCommunityId(null);
    }

    if (nav === 'creators') {
      setFocusedCampaignId(extraParams?.campaign ? Number(extraParams.campaign) || null : null);
    } else {
      setFocusedCampaignId(null);
    }

    if (nav === 'messages') {
      setDmRecipientId(extraParams?.dm ? Number(extraParams.dm) || null : null);
    } else {
      setDmRecipientId(null);
    }

    if (nav === 'workspace') {
      const nextWsTab =
        extraParams?.tab && ['assets', 'managed', 'admin'].includes(extraParams.tab)
          ? (extraParams.tab as 'assets' | 'managed' | 'admin')
          : null;
      setWorkspaceTabParam(nextWsTab);
    } else {
      setWorkspaceTabParam(null);
    }

    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      if (nav === 'home') {
        url.pathname = '/';
        url.searchParams.delete('tab');
      } else {
        url.pathname = `/${nav}`;
        if (nav !== 'workspace') {
          url.searchParams.delete('tab');
        }
      }
      if (extraParams) {
        for (const [k, v] of Object.entries(extraParams)) {
          if (v) url.searchParams.set(k, v);
          else url.searchParams.delete(k);
        }
      }
      url.searchParams.delete('section');
      if (nav !== 'fixloop') {
        url.searchParams.delete('issue');
        url.searchParams.delete('report');
        if (nav !== 'servers') url.searchParams.delete('server');
      }
      if (nav !== 'discover') {
        url.searchParams.delete('q');
        url.searchParams.delete('category');
        url.searchParams.delete('framework');
        url.searchParams.delete('language');
        url.searchParams.delete('sort');
      }
      if (nav !== 'developers') url.searchParams.delete('resource');
      if (nav !== 'communities') url.searchParams.delete('community');
      if (nav !== 'creators') url.searchParams.delete('campaign');
      if (nav !== 'messages') url.searchParams.delete('dm');
      const nextUrlStr = url.toString();
      if (nextUrlStr !== window.location.href) {
        window.history.pushState({}, '', nextUrlStr);
      }
      const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      window.scrollTo({ top: 0, behavior: reducedMotion ? 'auto' : 'smooth' });
    }
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const syncFromUrl = () => {
      const params = new URLSearchParams(window.location.search);
      const pathSegment = window.location.pathname.replace(/^\/+|\/+$/g, '') as NavSection;
      const pathNav =
        pathSegment && VALID_NAVS.includes(pathSegment)
          ? pathSegment
          : null;
      const rawSection = params.get('section');
      const mappedSection: NavSection | null =
        rawSection === 'studio'
          ? 'workspace'
          : rawSection && VALID_NAVS.includes(rawSection as NavSection)
          ? (rawSection as NavSection)
          : null;
      const rawTab = params.get('tab');
      const navFromTab = rawTab && VALID_NAVS.includes(rawTab as NavSection) ? (rawTab as NavSection) : null;
      const tabParam = navFromTab || mappedSection || pathNav;
      const wsSubTab =
        rawTab && ['assets', 'managed', 'admin'].includes(rawTab)
          ? (rawTab as 'assets' | 'managed' | 'admin')
          : null;
      const reportParam = params.get('report');
      const serverParam = params.get('server');
      const issueParam = params.get('issue');
      const resourceParam = params.get('resource');
      const communityParam = params.get('community');
      const campaignParam = params.get('campaign');
      const dmParam = params.get('dm');
      const demoParam = params.get('demo');
      const parsedTenant = parseTenantContextFromParams(params);
      if (parsedTenant) {
        setTenantContext(parsedTenant);
      }

      setDemoMode(demoParam === '1' || demoParam === 'true');

      if (reportParam === '1') {
        setFixloopInitialTab('report');
        setPrefillServerId(serverParam ? Number(serverParam) || null : null);
        setDeepLinkIssueRef(null);
        setWorkspaceTabParam(null);
        setActiveNav('fixloop');
        return;
      }
      if (issueParam) {
        setDeepLinkIssueRef(issueParam);
        setFixloopInitialTab('inbox');
        setWorkspaceTabParam(null);
        setActiveNav('fixloop');
        return;
      }

      setDeepLinkIssueRef(null);
      if (tabParam && VALID_NAVS.includes(tabParam)) {
        setActiveNav(tabParam);
      } else {
        setActiveNav(initialNav);
      }
      setWorkspaceTabParam(tabParam === 'workspace' ? wsSubTab : null);
      setFocusedServerId(tabParam === 'servers' && serverParam ? Number(serverParam) || null : null);
      setFocusedResourceId(tabParam === 'developers' && resourceParam ? Number(resourceParam) || null : null);
      setFocusedCommunityId(tabParam === 'communities' && communityParam ? Number(communityParam) || null : null);
      setFocusedCampaignId(tabParam === 'creators' && campaignParam ? Number(campaignParam) || null : null);
      setDmRecipientId(tabParam === 'messages' && dmParam ? Number(dmParam) || null : null);
    };
    syncFromUrl();
    window.addEventListener('popstate', syncFromUrl);
    return () => window.removeEventListener('popstate', syncFromUrl);
  }, [initialNav]);

  const fetchBootstrap = useCallback(async (): Promise<BootstrapPayload> => {
    const attempt = async () => {
      const res = await apiFetch('/api/bootstrap');
      return safeReadJson<BootstrapPayload & { error?: string }>(res);
    };

    let parsed = await attempt();
    if (parsed.isHtml) {
      await new Promise((r) => setTimeout(r, 600));
      parsed = await attempt();
    }

    if (!parsed.ok || !parsed.data) {
      const detail =
        parsed.error && parsed.error.trim()
          ? parsed.error
          : `Platform state returned ${parsed.status}`;
      throw new Error(detail);
    }
    return parsed.data;
  }, [apiFetch]);

  const refreshUnreadMessages = useCallback(
    async (userId?: number | null) => {
      if (!userId) {
        setUnreadMessagesCount(0);
        return;
      }
      try {
        const res = await apiFetch('/api/messages');
        const parsed = await safeReadJson<{
          conversations?: { id: number }[];
          members?: { conversationId: number; userId: number; archived?: boolean; lastReadAt?: string | null }[];
          messages?: { conversationId: number; senderId: number; createdAt: string }[];
        }>(res);
        if (!parsed.ok || !parsed.data) return;
        setUnreadMessagesCount(
          computeUnreadMessagesCount(
            userId,
            parsed.data.conversations || [],
            parsed.data.members || [],
            parsed.data.messages || []
          )
        );
      } catch {}
    },
    [apiFetch]
  );

  const loadBootstrap = useCallback(async () => {
    setRefreshing(true);
    try {
      setError(null);
      const json = await fetchBootstrap();
      setData(json);
      if (json.currentUser?.activeWorkspace) {
        setActiveWorkspace(json.currentUser.activeWorkspace as WorkspaceId);
      }
      await refreshUnreadMessages(json.currentUser?.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load SIDEQUEST NETWORK');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [fetchBootstrap, refreshUnreadMessages]);

  useEffect(() => {
    if (!authReady) return;
    let cancelled = false;
    fetchBootstrap()
      .then((json) => {
        if (cancelled) return;
        setData(json);
        if (json.currentUser?.activeWorkspace) {
          setActiveWorkspace(json.currentUser.activeWorkspace as WorkspaceId);
        }
        setError(null);
        setLoading(false);
        void refreshUnreadMessages(json.currentUser?.id);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : 'Unable to load SIDEQUEST NETWORK');
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [authReady, fetchBootstrap, refreshUnreadMessages]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onAuthUpdated = () => {
      void loadBootstrap();
    };
    window.addEventListener('sidequest:auth-updated', onAuthUpdated);
    return () => window.removeEventListener('sidequest:auth-updated', onAuthUpdated);
  }, [loadBootstrap]);

  const currentUserId = data?.currentUser?.id ?? null;

  useEffect(() => {
    if (!currentUserId) return;
    let active = true;
    let pollInFlight = false;
    let realtimeDebounce: ReturnType<typeof setTimeout> | null = null;

    const runBootstrapSync = () => {
      if (!active || pollInFlight) return;
      pollInFlight = true;
      void fetchBootstrap()
        .then((json) => {
          if (active) setData(json);
        })
        .catch(() => {})
        .finally(() => {
          pollInFlight = false;
        });
    };

    const poll = () => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      runBootstrapSync();
      void refreshUnreadMessages(currentUserId);
    };
    const timer = window.setInterval(poll, 25_000);

    const supabase = authUser?.id ? createSupabaseBrowserClient() : null;
    const channel = supabase
      ? supabase
          .channel(`sq_live_user_${currentUserId}`)
          .on(
            'postgres_changes',
            {
              event: '*',
              schema: 'public',
              table: 'notifications',
              filter: `user_id=eq.${currentUserId}`,
            },
            () => {
              if (!active) return;
              if (realtimeDebounce) clearTimeout(realtimeDebounce);
              realtimeDebounce = setTimeout(() => {
                runBootstrapSync();
              }, 400);
            }
          )
          .on(
            'postgres_changes',
            {
              event: 'INSERT',
              schema: 'public',
              table: 'messages',
            },
            () => {
              if (active) void refreshUnreadMessages(currentUserId);
            }
          )
          .subscribe()
      : null;

    return () => {
      active = false;
      window.clearInterval(timer);
      if (realtimeDebounce) clearTimeout(realtimeDebounce);
      if (supabase && channel) {
        void supabase.removeChannel(channel);
      }
    };
  }, [currentUserId, authUser?.id, fetchBootstrap, refreshUnreadMessages]);

  const unreadCount = data ? data.notifications.filter((n) => !n.isRead).length : 0;

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const totalUnread = unreadCount + unreadMessagesCount;
    document.title = totalUnread > 0 ? `(${totalUnread}) SIDEQUEST NETWORK` : 'SIDEQUEST NETWORK';
  }, [unreadCount, unreadMessagesCount]);

  const viewData = useMemo(
    () => (data ? applyIsolatedDemoWorkspace(data, demoMode) : null),
    [data, demoMode]
  );

  const tenantOptions = useMemo<TenantOption[]>(() => {
    const user = viewData?.currentUser;
    if (!user || !viewData) return [];
    const memberOrgIds = new Set(
      (viewData.organizationMembers || [])
        .filter((m) => m.userId === user.id)
        .map((m) => m.organizationId)
    );
    const list: TenantOption[] = [
      { type: 'personal', id: user.id, name: user.displayName || 'Personal Account', isOwner: true },
    ];
    for (const org of viewData.organizations || []) {
      const isOwner = org.ownerId === user.id;
      if (isOwner || memberOrgIds.has(org.id)) {
        list.push({
          type: 'organization',
          id: org.id,
          name: org.name,
          organizationType: org.type,
          isOwner,
        });
      }
    }
    for (const srv of viewData.servers || []) {
      if (srv.ownerId === user.id) {
        list.push({ type: 'server', id: srv.id, name: srv.name, isOwner: true });
      }
    }
    for (const comm of viewData.communities || []) {
      if (comm.ownerId === user.id) {
        list.push({ type: 'community', id: comm.id, name: comm.name, isOwner: true });
      }
    }
    return list;
  }, [viewData]);

  const handleSelectTenantContext = useCallback((next: TenantContext) => {
    setTenantContext(next);
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      url.searchParams.set('tenantType', next.type);
      if (next.type !== 'personal' && next.id && next.id > 0) {
        url.searchParams.set('tenantId', String(next.id));
      } else {
        url.searchParams.delete('tenantId');
      }
      window.history.replaceState({}, '', url.toString());
    }
  }, []);

  const handleSelectWorkspace = async (ws: WorkspaceId) => {
    const prevWs = activeWorkspace;
    // Switching workspaceMode MUST NOT silently change the active tenantContext.
    setActiveWorkspace(ws);
    const wsDef = getWorkspaceDef(ws);
    navigateTo(
      wsDef.defaultNav,
      wsDef.defaultSubTab ? { tab: wsDef.defaultSubTab } : undefined
    );

    if (data?.currentUser) {
      try {
        const res = await apiFetch('/api/me', {
          method: 'PATCH',
          body: JSON.stringify({ activeWorkspace: ws }),
        });
        if (!res.ok) {
          setActiveWorkspace(prevWs);
          pushToast('Could not save workspace preference.', 'error');
        }
      } catch {
        setActiveWorkspace(prevWs);
        pushToast('Network error saving workspace preference.', 'error');
      }
    }
  };

  const handleFollowToggle = async (targetType: string, targetId: number) => {
    if (targetId < 0) {
      pushToast('Sample Mode items are isolated previews and cannot be followed in the live database.', 'info');
      return;
    }
    try {
      const res = await apiFetch('/api/social', {
        method: 'POST',
        body: JSON.stringify({ action: 'follow', targetType, targetId }),
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok) {
        pushToast(
          json.following ? `Following ${targetType}` : `Unfollowed ${targetType}`,
          'success'
        );
        await loadBootstrap();
      } else {
        pushToast(json.error || `Unable to update follow status (${res.status}).`, 'error');
      }
    } catch {
      pushToast('Network error updating follow status.', 'error');
    }
  };

  const handleMarkNotificationRead = async (notificationId?: number) => {
    try {
      const res = await apiFetch('/api/ecosystem', {
        method: 'POST',
        body: JSON.stringify({ action: 'mark_notifications_read', notificationId }),
      });
      if (res.ok) {
        await loadBootstrap();
      } else {
        const json = await res.json().catch(() => ({}));
        pushToast(json.error || 'Failed to update notification state.', 'error');
      }
    } catch {
      pushToast('Network error updating notifications.', 'error');
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen flex bg-slate-50 dark:bg-[#0B0F17]" aria-busy="true" aria-label="Loading SIDEQUEST NETWORK">
        <aside className="hidden lg:flex flex-col w-[252px] shrink-0 border-e border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0E1420] p-4 space-y-4">
          <div className="h-7 w-28 rounded-lg bg-slate-200 dark:bg-slate-800 animate-pulse" />
          <div className="h-9 w-full rounded-lg bg-slate-200 dark:bg-slate-800/70 animate-pulse" />
          <div className="space-y-2 pt-2">
            {Array.from({ length: 8 }).map((_, idx) => (
              <div key={idx} className="h-8 w-full rounded-lg bg-slate-200/80 dark:bg-slate-800/60 animate-pulse" />
            ))}
          </div>
        </aside>
        <div className="flex-1 min-w-0 flex flex-col">
          <div className="h-16 px-4 sm:px-6 flex items-center justify-between border-b border-slate-200 dark:border-slate-800/90 bg-white/95 dark:bg-[#0B0F17]/95">
            <div className="h-5 w-40 rounded bg-slate-200 dark:bg-slate-800 animate-pulse" />
            <div className="flex items-center gap-2">
              <div className="h-8 w-20 rounded-lg bg-slate-200 dark:bg-slate-800 animate-pulse" />
              <div className="h-8 w-28 rounded-lg bg-slate-200 dark:bg-slate-800 animate-pulse" />
            </div>
          </div>
          <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto space-y-6">
            <div className="h-44 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 space-y-4">
              <div className="h-4 w-40 rounded bg-slate-200 dark:bg-slate-800 animate-pulse" />
              <div className="h-7 w-2/3 rounded bg-slate-200 dark:bg-slate-800 animate-pulse" />
              <div className="h-4 w-1/2 rounded bg-slate-200 dark:bg-slate-800/80 animate-pulse" />
            </div>
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <div className="lg:col-span-8 h-64 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] animate-pulse" />
              <div className="lg:col-span-4 h-64 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] animate-pulse" />
            </div>
          </main>
        </div>
      </div>
    );
  }

  if ((error || !viewData) && !demoMode) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-[#0B0F17] flex items-center justify-center p-6">
        <div className="max-w-md w-full rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 space-y-4 text-center shadow-xl">
          <div className="space-y-1">
            <h1 className="font-display text-lg font-bold text-slate-900 dark:text-white">
              SIDEQUEST NETWORK
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Could not reach the platform database right now.
            </p>
          </div>
          <p className="text-xs text-rose-600 dark:text-rose-400 bg-rose-500/10 border border-rose-500/20 rounded-lg px-3 py-2 break-words">
            {error || 'Unable to connect to database.'}
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            <button
              type="button"
              onClick={loadBootstrap}
              disabled={refreshing}
              className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white text-xs font-semibold transition-colors"
            >
              {refreshing ? 'Retrying...' : 'Retry Connection'}
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!viewData) {
    return null;
  }

  if (!viewData.currentUser && activeNav === 'home' && !demoMode) {
    return (
      <>
        <PlatformLandingView />
        <AuthPortalModal onSuccess={loadBootstrap} />
      </>
    );
  }

  return (
    <AppShell
      activeNav={activeNav}
      onSelectNav={(nav, extraParams) => {
        if (nav === 'fixloop' && !extraParams?.issue && extraParams?.report !== '1') {
          setFixloopInitialTab('inbox');
          setDeepLinkIssueRef(null);
        }
        navigateTo(nav, extraParams);
      }}
      activeWorkspace={activeWorkspace}
      onSelectWorkspace={handleSelectWorkspace}
      tenantContext={tenantContext}
      tenantOptions={tenantOptions}
      onSelectTenantContext={handleSelectTenantContext}
      currentUser={viewData.currentUser}
      unreadNotifications={unreadCount}
      unreadMessages={unreadMessagesCount}
      notifications={viewData.notifications}
      onMarkNotificationRead={handleMarkNotificationRead}
      onRefreshData={loadBootstrap}
      refreshing={refreshing}
      onQuickReport={() => {
        setDeepLinkIssueRef(null);
        setPrefillServerId(null);
        setFixloopInitialTab('report');
        navigateTo('fixloop', { report: '1', server: null, issue: null });
      }}
      onQuickSearch={() => navigateTo('discover')}
      onOpenUserProfile={(uid) => setProfileModalUserId(uid)}
    >
      {viewData.setupRequired && !demoMode && (
        <div
          role="status"
          className="mb-6 rounded-xl border border-blue-500/40 bg-blue-500/10 px-4 py-3.5 flex flex-wrap items-center justify-between gap-3 text-xs"
        >
          <div className="space-y-1 max-w-2xl">
            <p className="font-mono font-bold text-blue-700 dark:text-blue-300 uppercase tracking-wider">
              {isAr ? 'الخدمة قيد الصيانة مؤقتاً' : 'Service Temporarily Unavailable'}
            </p>
            <p className="text-slate-700 dark:text-slate-300">
              {isAr
                ? 'تعذّر الاتصال ببيانات المنصة الحية حالياً. يمكنك تصفّح المعاينة التجريبية أو إعادة المحاولة.'
                : 'Live platform data is temporarily unavailable. You can preview Sample Mode or retry the connection.'}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => toggleDemoMode(true)}
              className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-semibold"
            >
              {isAr ? 'معاينة الوضع التجريبي' : 'Preview Sample Mode'}
            </button>
            <button
              type="button"
              onClick={loadBootstrap}
              className="px-3 py-1.5 rounded-lg border border-blue-500/40 text-blue-700 dark:text-blue-300 hover:bg-blue-500/15 font-medium"
            >
              {isAr ? 'إعادة فحص الاتصال' : 'Re-check Connection'}
            </button>
          </div>
        </div>
      )}

      {demoMode && (
        <div
          role="status"
          data-testid="sample-mode-banner"
          className="mb-6 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs"
        >
          <div className="space-y-0.5">
            <p className="font-mono font-bold text-amber-700 dark:text-amber-300 uppercase tracking-wider">
              {isAr ? 'الوضع التجريبي — معاينة معزولة' : 'SAMPLE / DEMO MODE — Isolated Preview'}
            </p>
            <p className="text-slate-700 dark:text-slate-300">
              {isAr ? (
                <>
                  تعرض هذه المعاينة بيانات تجريبية معزولة موسومة بـ <span dir="ltr" className="font-mono">[SAMPLE / DEMO]</span> ولا تؤثر على حسابك الحقيقي.
                </>
              ) : (
                <>
                  Showing isolated preview items marked <span className="font-mono">[SAMPLE / DEMO]</span>. Nothing in Sample Mode affects your live account.
                </>
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={() => toggleDemoMode(false)}
            className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-white font-semibold shrink-0"
          >
            {isAr ? 'إنهاء الوضع التجريبي' : 'Exit Sample Mode'}
          </button>
        </div>
      )}

      {!demoMode && (() => {
        const wsEligibility = getWorkspaceEligibility(activeWorkspace, viewData.currentUser?.roles, {
          isSignedIn: Boolean(viewData.currentUser),
        });
        if (wsEligibility.accessState === 'active') return null;
        const isRestricted = wsEligibility.accessState === 'restricted';
        return (
          <div
            data-testid="workspace-preview-banner"
            className={`mb-5 rounded-xl border px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs ${
              isRestricted
                ? 'border-rose-500/40 bg-rose-500/10 text-rose-800 dark:text-rose-200'
                : 'border-sky-500/40 bg-sky-500/10 text-sky-900 dark:text-sky-200'
            }`}
          >
            <div className="space-y-0.5">
              <p className="font-mono font-bold uppercase tracking-wider text-[11px]">
                {isRestricted
                  ? isAr
                    ? 'مساحة مقيدة — تتطلب صلاحية الطاقم'
                    : 'RESTRICTED WORKSPACE'
                  : isAr
                    ? 'وضع المعاينة للقراءة فقط — Preview Mode'
                    : 'PREVIEW MODE — Read-Only View'}
              </p>
              <p>
                {isAr
                  ? wsEligibility.reasonAr
                  : wsEligibility.reasonEn}
                {!isRestricted
                  ? isAr
                    ? ' قد يتم رفض عمليات الإنشاء أو التعديل (403) ما لم تكن تملك الدور أو الكيان المطلوب.'
                    : ' Mutations may be rejected (403) until you hold the required role or own a matching entity.'
                  : ''}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {!viewData.currentUser && (
                <button
                  type="button"
                  onClick={() => openAuthModal('signin')}
                  className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-semibold"
                >
                  {isAr ? 'تسجيل الدخول' : 'Sign In'}
                </button>
              )}
              <button
                type="button"
                onClick={() => void handleSelectWorkspace('player')}
                className="px-3 py-1.5 rounded-lg border border-current/30 hover:bg-white/10 font-medium"
              >
                {isAr ? 'العودة إلى Player OS' : 'Switch to Player OS'}
              </button>
            </div>
          </div>
        );
      })()}

      <motion.div
        key={activeNav}
        initial={{ opacity: 0.92, y: 3 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.1, ease: [0.16, 1, 0.3, 1] }}
      >
      {activeNav === 'home' && (
        <HomeView
          data={viewData}
          demoMode={demoMode}
          onToggleDemoMode={toggleDemoMode}
          onRefresh={loadBootstrap}
          onNavigate={navigateTo}
          onQuickReport={() => {
            setDeepLinkIssueRef(null);
            setPrefillServerId(null);
            setFixloopInitialTab('report');
            navigateTo('fixloop', { report: '1', server: null, issue: null });
          }}
          onQuickPost={() => navigateTo('social')}
          onFollowToggle={handleFollowToggle}
          onOpenUserProfile={(uid) => setProfileModalUserId(uid)}
        />
      )}

      {activeNav === 'social' && (
        <SocialHubView
          data={viewData}
          onRefresh={loadBootstrap}
          onNavigate={navigateTo}
          onFollowToggle={handleFollowToggle}
          onOpenUserProfile={(uid) => setProfileModalUserId(uid)}
        />
      )}

      {activeNav === 'discover' && (
        <DiscoverView
          data={viewData}
          onNavigate={navigateTo}
          onFollowToggle={handleFollowToggle}
          onRefresh={loadBootstrap}
          onOpenUserProfile={(uid) => setProfileModalUserId(uid)}
        />
      )}

      {activeNav === 'fixloop' && (
        <FixloopView
          key={`${fixloopInitialTab}-${prefillServerId || 'none'}-${deepLinkIssueRef || 'none'}`}
          data={viewData}
          initialTab={fixloopInitialTab}
          prefillServerId={prefillServerId}
          initialIssueRef={deepLinkIssueRef}
          onRefresh={loadBootstrap}
        />
      )}

      {(() => {
        const wsEligibility = getWorkspaceEligibility(activeWorkspace, viewData.currentUser?.roles, {
          isSignedIn: Boolean(viewData.currentUser),
        });
        const isOperationalTab =
          activeNav === 'servers' ||
          activeNav === 'developers' ||
          activeNav === 'creators' ||
          activeNav === 'communities' ||
          activeNav === 'workspace';
        const showReadOnlyPreviewShell =
          !demoMode && wsEligibility.accessState !== 'active' && isOperationalTab;
        if (showReadOnlyPreviewShell) {
          const isRestricted = wsEligibility.accessState === 'restricted';
          return (
            <section
              data-testid="workspace-readonly-preview-shell"
              className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 sm:p-8 space-y-5"
            >
              <div className="space-y-2 max-w-2xl">
                <p className={`font-mono text-[11px] font-bold uppercase tracking-wider ${isRestricted ? 'text-rose-500' : 'text-sky-500'}`}>
                  {isRestricted
                    ? isAr ? 'مساحة مقيدة — وصول للقراءة فقط' : 'RESTRICTED WORKSPACE — Read-Only'
                    : isAr ? 'معاينة آمنة — لا توجد نماذج تعديل مفعّلة' : 'SAFE PREVIEW SHELL — Mutations Disabled'}
                </p>
                <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white">
                  {isAr
                    ? 'تم إخفاء نماذج التعديل لمنع أخطاء الصلاحيات (403)'
                    : 'Operational forms are hidden until you hold the required role or entity'}
                </h2>
                <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                  {isAr ? wsEligibility.reasonAr : wsEligibility.reasonEn}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2.5">
                {!viewData.currentUser && (
                  <button
                    type="button"
                    onClick={() => openAuthModal('signin')}
                    className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold"
                  >
                    {isAr ? 'تسجيل الدخول' : 'Sign In'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => toggleDemoMode(true)}
                  className="px-4 py-2 rounded-lg border border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300 text-xs font-semibold hover:bg-amber-500/20"
                >
                  {isAr ? 'فتح المعاينة التجريبية (بيانات نموذجية)' : 'Explore Sample Preview Data'}
                </button>
                <button
                  type="button"
                  onClick={() => void handleSelectWorkspace('player')}
                  className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  {isAr ? 'العودة إلى Player OS' : 'Switch to Player OS'}
                </button>
              </div>
            </section>
          );
        }
        return (
          <>
      {activeNav === 'servers' && (
        <ServersView
          key={focusedServerId || 'default'}
          data={viewData}
          focusedServerId={focusedServerId}
          onRefresh={loadBootstrap}
          onEnableDemoMode={() => toggleDemoMode(true)}
          onOpenUserProfile={(uid) => setProfileModalUserId(uid)}
          onNavigate={navigateTo}
          onReportForServer={(srvId?: number) => {
            setPrefillServerId(srvId ?? null);
            setFixloopInitialTab('report');
            setDeepLinkIssueRef(null);
            navigateTo('fixloop', {
              report: '1',
              server: srvId ? String(srvId) : null,
              issue: null,
            });
          }}
        />
      )}

      {activeNav === 'developers' && (
        <DevelopersView
          key={focusedResourceId || 'default'}
          data={viewData}
          focusedResourceId={focusedResourceId}
          onRefresh={loadBootstrap}
          onEnableDemoMode={() => toggleDemoMode(true)}
          onFollowToggle={handleFollowToggle}
          onOpenUserProfile={(uid) => setProfileModalUserId(uid)}
          onNavigate={navigateTo}
        />
      )}

      {activeNav === 'creators' && (
        <CreatorsView
          key={focusedCampaignId || 'default'}
          data={viewData}
          focusedCampaignId={focusedCampaignId}
          onRefresh={loadBootstrap}
          onOpenUserProfile={(uid) => setProfileModalUserId(uid)}
        />
      )}

      {activeNav === 'communities' && (
        <CommunitiesView
          key={focusedCommunityId || 'default'}
          data={viewData}
          focusedCommunityId={focusedCommunityId}
          onRefresh={loadBootstrap}
          onOpenUserProfile={(uid) => setProfileModalUserId(uid)}
        />
      )}

      {activeNav === 'messages' && (
        <MessagesView
          key={dmRecipientId || 'default'}
          data={viewData}
          initialRecipientId={dmRecipientId}
          onRefresh={loadBootstrap}
        />
      )}

      {activeNav === 'notifications' && (
        <NotificationsView
          data={viewData}
          onRefresh={loadBootstrap}
          onNavigate={navigateTo}
        />
      )}

      {activeNav === 'profile' && (
        <ProfilePassView
          data={viewData}
          onRefresh={loadBootstrap}
          onNavigate={navigateTo}
        />
      )}

      {activeNav === 'workspace' && (
        <WorkspaceStudioView
          data={viewData}
          activeWorkspace={activeWorkspace}
          requestedTab={workspaceTabParam}
          onRefresh={loadBootstrap}
          onNavigate={navigateTo}
          onOpenUserProfile={(uid) => setProfileModalUserId(uid)}
        />
      )}
          </>
        );
      })()}

      {activeNav === 'settings' && (
        <SettingsView
          data={viewData}
          onRefresh={loadBootstrap}
          onNavigate={navigateTo}
          activeWorkspace={activeWorkspace}
          onSelectWorkspace={handleSelectWorkspace}
        />
      )}
      </motion.div>

      <MemberProfileModal
        userId={profileModalUserId}
        data={viewData}
        onClose={() => setProfileModalUserId(null)}
        onRefresh={loadBootstrap}
        onStartDm={(uid) => {
          setProfileModalUserId(null);
          navigateTo('messages', { dm: String(uid) });
        }}
        onNavigate={navigateTo}
      />
      <AuthPortalModal onSuccess={loadBootstrap} />
    </AppShell>
  );
}
