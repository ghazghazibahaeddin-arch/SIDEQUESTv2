'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { AnimatePresence, motion } from 'motion/react';
import {
  Home,
  Flame,
  Compass,
  Bug,
  Server,
  Code2,
  Video,
  Users,
  MessageSquare,
  Bell,
  UserCheck,
  Layers,
  Settings,
  PanelLeftClose,
  PanelLeftOpen,
  Menu,
  X,
  Plus,
  LogIn,
  LogOut,
  UserPlus,
  Search,
  ArrowRight,
  Sun,
  Moon,
  Languages,
  RefreshCw,
  Check,
  Command,
  CreditCard,
  HelpCircle,
  ArrowLeftRight,
  ChevronDown,
  Link2,
  Share2,
  TrendingUp,
  PlugZap,
  Flag,
} from 'lucide-react';
import type {
  BootstrapPayload,
  NavSection,
  PlatformUser,
  TenantContext,
  TenantOption,
  WorkspaceId,
} from '../types/platform';
import type { SearchResultItem } from '../lib/search';
import { useAuth } from '../context/AuthContext';
import { t } from '../lib/i18n';
import { useModalFocusTrap } from '../lib/useModalFocusTrap';
import { safeReadJson } from '../lib/safe-json';
import {
  buildBillingHref,
  getVisibleWorkspacesForRoles,
  getWorkspaceDef,
  getWorkspaceDisplayName,
  getWorkspaceEligibility,
} from '../lib/workspaces';

interface AppShellProps {
  activeNav: NavSection;
  onSelectNav: (nav: NavSection, extraParams?: Record<string, string | null>) => void;
  activeWorkspace: WorkspaceId;
  onSelectWorkspace: (ws: WorkspaceId) => void;
  tenantContext?: TenantContext;
  tenantOptions?: TenantOption[];
  onSelectTenantContext?: (ctx: TenantContext) => void;
  currentUser: PlatformUser | null;
  unreadNotifications: number;
  unreadMessages?: number;
  notifications?: BootstrapPayload['notifications'];
  onMarkNotificationRead?: (notificationId?: number) => Promise<void>;
  onRefreshData?: () => Promise<void>;
  refreshing?: boolean;
  onQuickReport: () => void;
  onQuickSearch: () => void;
  onOpenUserProfile?: (userId: number) => void;
  children: React.ReactNode;
}

const NAV_ITEMS: { id: NavSection; labelKey: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: 'home', labelKey: 'nav_home', icon: Home },
  { id: 'social', labelKey: 'nav_social', icon: Flame },
  { id: 'discover', labelKey: 'nav_discover', icon: Compass },
  { id: 'fixloop', labelKey: 'nav_fixloop', icon: Bug },
  { id: 'servers', labelKey: 'nav_servers', icon: Server },
  { id: 'developers', labelKey: 'nav_developers', icon: Code2 },
  { id: 'creators', labelKey: 'nav_creators', icon: Video },
  { id: 'communities', labelKey: 'nav_communities', icon: Users },
  { id: 'messages', labelKey: 'nav_messages', icon: MessageSquare },
  { id: 'notifications', labelKey: 'nav_notifications', icon: Bell },
  { id: 'profile', labelKey: 'nav_profile', icon: UserCheck },
  { id: 'workspace', labelKey: 'nav_workspace', icon: Layers },
  { id: 'settings', labelKey: 'nav_settings', icon: Settings },
];

export function getWorkspaceLabel(ws: WorkspaceId, locale: 'en' | 'ar'): string {
  return getWorkspaceDisplayName(ws, locale);
}

export function AppShell({
  activeNav,
  onSelectNav,
  activeWorkspace,
  onSelectWorkspace,
  tenantContext,
  tenantOptions = [],
  onSelectTenantContext,
  currentUser,
  unreadNotifications,
  unreadMessages = 0,
  notifications = [],
  onMarkNotificationRead,
  onRefreshData,
  refreshing = false,
  onQuickReport,
  onQuickSearch,
  onOpenUserProfile,
  children,
}: AppShellProps) {
  const { locale, setLocale, theme, setTheme, apiFetch, pushToast, openAuthModal, logout, authUser } = useAuth();
  const [collapsed, setCollapsed] = useState<boolean>(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [quickSearchOpen, setQuickSearchOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [quickQuery, setQuickQuery] = useState('');
  const [quickResults, setQuickResults] = useState<SearchResultItem[]>([]);
  const [quickSearching, setQuickSearching] = useState(false);
  const [paletteIndex, setPaletteIndex] = useState(0);
  const [notifPopoverOpen, setNotifPopoverOpen] = useState(false);
  const [wsPopoverOpen, setWsPopoverOpen] = useState(false);
  const [showOtherTools, setShowOtherTools] = useState(false);
  const notifContainerRef = useRef<HTMLDivElement>(null);
  const wsSwitcherRef = useRef<HTMLDivElement>(null);
  const mobileDrawerRef = useModalFocusTrap(mobileMenuOpen, () => setMobileMenuOpen(false));
  const paletteRef = useModalFocusTrap(quickSearchOpen, () => setQuickSearchOpen(false));
  const shortcutsRef = useModalFocusTrap(shortcutsOpen, () => setShortcutsOpen(false));

  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        if (window.localStorage.getItem('sq_sidebar_collapsed') === '1') {
          setCollapsed(true);
        }
      } catch {}
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (!notifPopoverOpen && !wsPopoverOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (notifPopoverOpen && notifContainerRef.current && !notifContainerRef.current.contains(e.target as Node)) {
        setNotifPopoverOpen(false);
      }
      if (wsPopoverOpen && wsSwitcherRef.current && !wsSwitcherRef.current.contains(e.target as Node)) {
        setWsPopoverOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [notifPopoverOpen, wsPopoverOpen]);

  const toggleCollapsed = () => {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem('sq_sidebar_collapsed', next ? '1' : '0');
      } catch {}
      return next;
    });
  };

  const handleToggleTheme = async () => {
    const next = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    pushToast(next === 'dark' ? 'Dark workspace active' : 'Light workspace active', 'info');
    if (currentUser) {
      await apiFetch('/api/me', {
        method: 'PATCH',
        body: JSON.stringify({ theme: next }),
      }).catch(() => {});
    }
  };

  const handleToggleLocale = async () => {
    const next = locale === 'en' ? 'ar' : 'en';
    setLocale(next);
    pushToast(next === 'ar' ? 'تم التبديل إلى العربية (RTL)' : 'Switched to English (LTR)', 'info');
    if (currentUser) {
      await apiFetch('/api/me', {
        method: 'PATCH',
        body: JSON.stringify({ locale: next }),
      }).catch(() => {});
    }
  };

  const isAr = locale === 'ar';
  const activeWsDef = getWorkspaceDef(activeWorkspace);
  const visibleWorkspaces = getVisibleWorkspacesForRoles(currentUser?.roles);
  const effectiveTenantContext: TenantContext = tenantContext ?? { type: 'personal', id: currentUser?.id ?? null };
  const billingHref = buildBillingHref(activeWorkspace, effectiveTenantContext);
  const activeTenantValue =
    effectiveTenantContext.type === 'personal'
      ? `personal:${currentUser?.id ?? 0}`
      : `${effectiveTenantContext.type}:${effectiveTenantContext.id ?? 0}`;
  const formatTenantType = (type: TenantContext['type']) => {
    if (isAr) {
      if (type === 'organization') return 'مؤسسة';
      if (type === 'server') return 'سيرفر';
      if (type === 'community') return 'مجتمع';
      return 'شخصي';
    }
    if (type === 'organization') return 'Org';
    if (type === 'server') return 'Server';
    if (type === 'community') return 'Community';
    return 'Personal';
  };

  const quickCommands = [
    {
      id: 'cmd-report',
      label: isAr ? 'بلاغ خطأ جديد في FIXLOOP' : 'New FIXLOOP Bug Report',
      hint: isAr ? 'إرسال بلاغ أو تحليل سجل أخطاء F8' : 'Submit report or parse F8 console error',
      run: () => {
        setQuickSearchOpen(false);
        onQuickReport();
      },
    },
    {
      id: 'cmd-dev',
      label: isAr ? 'فتح ورشة المطورين' : 'Open Developer Workbench',
      hint: isAr ? 'fxmanifest.lua، محلل Resmon والإصدارات' : 'fxmanifest.lua, Resmon Profiler & Releases',
      run: () => {
        setQuickSearchOpen(false);
        onSelectNav('developers');
      },
    },
    {
      id: 'cmd-srv',
      label: isAr ? 'فتح وحدة تحكم Server OS' : 'Open Server OS Console',
      hint: isAr ? 'تشخيص الأداء، مصفوفة السكربتات و /sqreport' : 'Health diagnostics, stack matrix & /sqreport',
      run: () => {
        setQuickSearchOpen(false);
        onSelectNav('servers');
      },
    },
    {
      id: 'cmd-pass',
      label: isAr ? 'ملفي، المحفوظات وبطاقة اللاعب' : 'Open My Profile, Saved Library & Pass',
      hint: isAr ? 'المحفوظات، الخصوصية والبطاقة العامة' : 'Bookmarks, privacy controls & public Player Pass',
      run: () => {
        setQuickSearchOpen(false);
        onSelectNav('profile');
      },
    },
    {
      id: 'cmd-creators',
      label: isAr ? 'مركز صنّاع المحتوى و OBS Studio' : 'Open Creator Hub & OBS Overlay Studio',
      hint: isAr ? 'الحملات، ربط Twitch/YouTube وجسر OBS' : 'Campaigns, Twitch/YouTube sync & OBS Bridge',
      run: () => {
        setQuickSearchOpen(false);
        onSelectNav('creators');
      },
    },
    {
      id: 'cmd-communities',
      label: isAr ? 'فتح المجتمعات والفعاليات' : 'Open Communities & Events',
      hint: isAr ? 'المجموعات، التذاكر وتأكيد الحضور' : 'Groups, discussions & RSVPs',
      run: () => {
        setQuickSearchOpen(false);
        onSelectNav('communities');
      },
    },
    {
      id: 'cmd-workspace',
      label: isAr ? 'استوديو 3D والاستضافة المُدارة' : 'Open 3D Asset Studio & Managed Hosting',
      hint: isAr ? 'أصول Blender 4.2+، فحص QA وبوابة العملاء' : 'Blender 4.2+ assets, QA & Client Hosting Portal',
      run: () => {
        setQuickSearchOpen(false);
        onSelectNav('workspace');
      },
    },
    {
      id: 'cmd-theme',
      label: isAr
        ? `التبديل إلى الوضع ${theme === 'dark' ? 'الفاتح' : 'الداكن'}`
        : `Switch to ${theme === 'dark' ? 'Light' : 'Dark'} Theme`,
      hint: isAr ? 'تبديل فوري لمظهر الواجهة' : 'Instant contrast mode toggle',
      run: () => {
        setQuickSearchOpen(false);
        handleToggleTheme();
      },
    },
    {
      id: 'cmd-locale',
      label: locale === 'en' ? 'التبديل إلى العربية (RTL)' : 'Switch Language to English (LTR)',
      hint: isAr ? 'تبديل اللغة والاتجاه' : 'Bilingual RTL / LTR workspace toggle',
      run: () => {
        setQuickSearchOpen(false);
        handleToggleLocale();
      },
    },
    {
      id: 'cmd-billing',
      label: isAr ? 'الفوترة والاشتراكات' : 'Workspace Plan & Billing',
      hint: isAr ? 'عرض خطة المساحة الحالية والحصص الشهرية المتبقية' : 'View the active workspace plan & monthly quotas',
      run: () => {
        setQuickSearchOpen(false);
        window.location.assign(billingHref);
      },
    },
    {
      id: 'cmd-settings',
      label: isAr ? 'إعدادات التكاملات و OAuth' : 'Integrations & OAuth Settings',
      hint: isAr ? 'ربط Discord و GitHub و Twitch' : 'Discord, GitHub & Twitch connections',
      run: () => {
        setQuickSearchOpen(false);
        onSelectNav('settings');
      },
    },
  ];

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isEditing =
        target &&
        (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable);

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setShortcutsOpen(false);
        setPaletteIndex(0);
        setQuickSearchOpen((prev) => !prev);
      } else if (e.key === '?' && !e.metaKey && !e.ctrlKey && !e.altKey && !isEditing) {
        e.preventDefault();
        setQuickSearchOpen(false);
        setNotifPopoverOpen(false);
        setShortcutsOpen((prev) => !prev);
      } else if (e.key === 'Escape') {
        setQuickSearchOpen(false);
        setNotifPopoverOpen(false);
        setShortcutsOpen(false);
        setMobileMenuOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    if (!quickSearchOpen) return;
    const trimmed = quickQuery.trim();
    if (!trimmed) return;
    let cancelled = false;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      setQuickSearching(true);
      fetch(`/api/search?q=${encodeURIComponent(trimmed)}&limit=10`, { signal: controller.signal })
        .then((res) => safeReadJson<{ results?: SearchResultItem[] }>(res))
        .then((parsed) => {
          if (cancelled) return;
          setQuickResults(parsed.ok && parsed.data?.results ? parsed.data.results : []);
          setPaletteIndex(0);
          setQuickSearching(false);
        })
        .catch(() => {
          if (cancelled) return;
          setQuickSearching(false);
        });
    }, 180);

    return () => {
      cancelled = true;
      clearTimeout(timer);
      controller.abort();
    };
  }, [quickQuery, quickSearchOpen]);

  const openSearchResult = (item: SearchResultItem) => {
    setQuickSearchOpen(false);
    if (item.categoryKey === 'issues') {
      const refMatch = item.title.match(/^([A-Z]+-\d+)/i);
      if (refMatch) {
        onSelectNav('fixloop', { issue: refMatch[1] });
        return;
      }
    }
    if (item.categoryKey === 'servers' && item.id) {
      onSelectNav('servers', { server: String(item.id) });
      return;
    }
    if (item.categoryKey === 'resources' && item.id) {
      onSelectNav('developers', { resource: String(item.id) });
      return;
    }
    if (item.categoryKey === 'communities' && item.id) {
      onSelectNav('communities', { community: String(item.id) });
      return;
    }
    if (item.categoryKey === 'campaigns' && item.id) {
      onSelectNav('creators', { campaign: String(item.id) });
      return;
    }
    if (item.categoryKey === 'people' && onOpenUserProfile && Number(item.id) > 0) {
      onOpenUserProfile(Number(item.id));
      return;
    }
    onSelectNav(item.tabTarget);
  };

  const activePaletteItemsCount = !quickQuery.trim() ? quickCommands.length : quickResults.length;

  const handlePaletteKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (activePaletteItemsCount === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setPaletteIndex((prev) => (prev + 1) % activePaletteItemsCount);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setPaletteIndex((prev) => (prev - 1 + activePaletteItemsCount) % activePaletteItemsCount);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (!quickQuery.trim()) {
        quickCommands[paletteIndex]?.run();
      } else {
        const hit = quickResults[paletteIndex];
        if (hit) {
          openSearchResult(hit);
        }
      }
    }
  };

  const unreadList = notifications.filter((n) => !n.isRead).slice(0, 5);

  return (
    <div className="min-h-screen flex bg-slate-50 dark:bg-[#0B0F17] text-slate-900 dark:text-slate-100">
      {/* Desktop Collapsible Sidebar */}
      <aside
        className={`hidden lg:flex flex-col shrink-0 border-e border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0E1420] transition-[width] duration-200 ${
          collapsed ? 'w-[72px]' : 'w-[252px]'
        }`}
      >
        <div className="h-16 px-4 flex items-center justify-between border-b border-slate-200 dark:border-slate-800/90">
          {!collapsed && (
            <button
              onClick={() => onSelectNav('home')}
              className="font-display font-bold tracking-tight text-sm text-slate-900 dark:text-white whitespace-nowrap shrink-0"
            >
              SIDEQUEST
            </button>
          )}
          <button
            onClick={toggleCollapsed}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className="p-2 rounded-lg text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800/60 transition-colors"
          >
            {collapsed ? <PanelLeftOpen className="w-4 h-4" /> : <PanelLeftClose className="w-4 h-4" />}
          </button>
        </div>

        {/* Dedicated Workspace Switcher */}
        {!collapsed && (
          <div ref={wsSwitcherRef} className="relative px-3 py-3 border-b border-slate-200 dark:border-slate-800/90">
            <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1.5">
              {t(locale, 'active_workspace')}
            </label>
            <button
              type="button"
              onClick={() => setWsPopoverOpen((o) => !o)}
              aria-expanded={wsPopoverOpen}
              aria-label="Switch workspace"
              className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#131B2B] hover:border-blue-500/50 px-2.5 py-2 text-start transition-colors flex items-center justify-between gap-2"
            >
              <div className="min-w-0">
                <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                  {getWorkspaceDisplayName(activeWorkspace, locale)}
                </p>
                <p className="text-[10px] font-mono text-slate-500 dark:text-slate-400 truncate">
                  {isAr ? `الكتالوج: ${activeWsDef.planLabelAr}` : `Catalog: ${activeWsDef.planLabelEn}`}
                </p>
              </div>
              <ChevronDown className={`w-3.5 h-3.5 text-slate-400 shrink-0 transition-transform ${wsPopoverOpen ? 'rotate-180' : ''}`} />
            </button>
            {tenantOptions.length > 0 && onSelectTenantContext && (
              <div className="mt-2 space-y-1">
                <label className="block text-[10px] font-medium text-slate-500 dark:text-slate-400">
                  {isAr ? 'الكيان النشط (الفوترة والصلاحيات)' : 'Active Entity (Billing & Access)'}
                </label>
                <select
                  aria-label="Active tenant entity"
                  value={activeTenantValue}
                  onChange={(e) => {
                    const [rawType, rawId] = e.target.value.split(':');
                    const parsedId = Number(rawId);
                    onSelectTenantContext({
                      type: rawType as TenantContext['type'],
                      id: Number.isInteger(parsedId) && parsedId > 0 ? parsedId : null,
                    });
                  }}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B0F17] px-2 py-1.5 text-[11px] font-medium text-slate-700 dark:text-slate-200"
                >
                  {tenantOptions.map((opt) => (
                    <option key={`${opt.type}:${opt.id}`} value={`${opt.type}:${opt.id}`}>
                      {opt.name} · {formatTenantType(opt.type)}{opt.isOwner ? '' : isAr ? ' (عضو)' : ' (Seat)'}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div className="mt-1.5 flex items-center justify-between gap-2 text-[10px]">
              <button
                type="button"
                onClick={() => setWsPopoverOpen((o) => !o)}
                className="inline-flex items-center gap-1 font-medium text-blue-600 dark:text-blue-400 hover:underline"
              >
                <ArrowLeftRight className="w-3 h-3" />
                <span>{isAr ? 'تبديل الوضع' : 'Switch Mode'}</span>
              </button>
              <Link
                href={billingHref}
                className="text-slate-500 hover:text-slate-900 dark:hover:text-white hover:underline truncate"
              >
                {isAr ? 'خطة الكيان' : 'Entity Plan'}
              </Link>
            </div>

            {wsPopoverOpen && (
              <div className="absolute start-3 end-3 top-full mt-1 z-50 w-72 max-w-[calc(100vw-2rem)] rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] shadow-2xl overflow-hidden">
                <div className="px-3 py-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-slate-900 dark:text-white">
                    {isAr ? 'اختر مساحة العمل' : 'Switch Workspace'}
                  </span>
                  <span className="text-[10px] text-slate-500">
                    {isAr ? 'ربط وخطة منفصلة لكل مساحة' : 'Separate billing & links'}
                  </span>
                </div>
                <div className="max-h-80 overflow-y-auto p-1.5 space-y-1">
                  {visibleWorkspaces.map((ws) => {
                    const selected = ws.id === activeWorkspace;
                    const elig = getWorkspaceEligibility(ws.id, currentUser?.roles, {
                      isSignedIn: Boolean(currentUser),
                    });
                    return (
                      <button
                        key={ws.id}
                        type="button"
                        onClick={() => {
                          onSelectWorkspace(ws.id);
                          setWsPopoverOpen(false);
                        }}
                        className={`w-full text-start px-2.5 py-2 rounded-lg transition-colors flex items-start justify-between gap-2 ${
                          selected
                            ? 'bg-blue-600/10 border border-blue-500/40'
                            : 'border border-transparent hover:bg-slate-100 dark:hover:bg-slate-800/70'
                        }`}
                      >
                        <div className="min-w-0 space-y-0.5">
                          <p className="text-xs font-semibold text-slate-900 dark:text-white flex items-center gap-1.5 min-w-0">
                            <span className="truncate">{isAr ? ws.labelAr : ws.labelEn}</span>
                            {!elig.eligible && (
                              <span className="text-[9px] font-mono uppercase tracking-wide text-amber-600 dark:text-amber-400 shrink-0">
                                {isAr ? 'معاينة' : 'Preview'}
                              </span>
                            )}
                          </p>
                          <p className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                            {isAr ? ws.userTypesAr : ws.userTypesEn}
                          </p>
                          <p className="text-[10px] font-mono text-slate-500 dark:text-slate-400 truncate">
                            {isAr ? `الكتالوج: ${ws.planLabelAr}` : `Catalog: ${ws.planLabelEn}`}
                          </p>
                          {!elig.eligible && (
                            <p className="text-[10px] text-amber-600 dark:text-amber-400 truncate">
                              {isAr ? elig.reasonAr : elig.reasonEn}
                            </p>
                          )}
                        </div>
                        {selected && <Check className="w-3.5 h-3.5 text-blue-500 shrink-0 mt-0.5" />}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Workspace-Focused Navigation Links */}
        <nav className="flex-1 overflow-y-auto px-2.5 py-3 space-y-0.5">
          {(() => {
            const primaryIds = new Set(activeWsDef.primaryNav || NAV_ITEMS.map((i) => i.id));
            primaryIds.add(activeNav);
            const primaryItems = NAV_ITEMS.filter((item) => primaryIds.has(item.id));
            const secondaryItems = NAV_ITEMS.filter((item) => !primaryIds.has(item.id));
            const renderNavButton = (item: (typeof NAV_ITEMS)[number]) => {
              const Icon = item.icon;
              const active = activeNav === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => onSelectNav(item.id)}
                  aria-current={active ? 'page' : undefined}
                  title={collapsed ? t(locale, item.labelKey) : undefined}
                  className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-blue-600/10 text-blue-600 dark:bg-blue-500/15 dark:text-blue-400'
                      : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/50 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  {!collapsed && (
                    <span className="flex-1 text-start truncate">{t(locale, item.labelKey)}</span>
                  )}
                  {!collapsed && item.id === 'notifications' && unreadNotifications > 0 && (
                    <span className="text-xs font-mono tabular-nums text-blue-600 dark:text-blue-400">
                      {unreadNotifications}
                    </span>
                  )}
                  {!collapsed && item.id === 'messages' && unreadMessages > 0 && (
                    <span className="text-xs font-mono tabular-nums text-blue-600 dark:text-blue-400">
                      {unreadMessages}
                    </span>
                  )}
                </button>
              );
            };
            return (
              <>
                {primaryItems.map(renderNavButton)}
                {secondaryItems.length > 0 && !collapsed && (
                  <div className="pt-2 mt-2 border-t border-slate-200/70 dark:border-slate-800/70">
                    <button
                      type="button"
                      onClick={() => setShowOtherTools((prev) => !prev)}
                      aria-expanded={showOtherTools}
                      className="w-full flex items-center justify-between px-3 py-1.5 rounded-lg text-[11px] font-medium text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 transition-colors"
                    >
                      <span>{isAr ? 'أقسام أخرى' : 'Other Tools'}</span>
                      <span className="font-mono text-[10px]">
                        {showOtherTools ? '−' : `+${secondaryItems.length}`}
                      </span>
                    </button>
                    {showOtherTools && (
                      <div className="mt-0.5 space-y-0.5">{secondaryItems.map(renderNavButton)}</div>
                    )}
                  </div>
                )}
                {secondaryItems.length > 0 && collapsed && secondaryItems.map(renderNavButton)}
                <Link
                  href="/rally"
                  title={collapsed ? 'Rally' : undefined}
                  aria-label="Rally"
                  className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap shrink-0 text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/50 hover:text-slate-900 dark:hover:text-slate-100 ${
                    collapsed ? 'justify-center' : ''
                  }`}
                >
                  <Flag className="w-4 h-4 shrink-0 text-blue-500" />
                  {!collapsed && <span className="flex-1 text-start truncate">{isAr ? 'رالي' : 'Rally'}</span>}
                </Link>
              </>
            );
          })()}
        </nav>

        {/* Quick Ecosystem Links + Billing + Theme & Language Controls + Account Footer */}
        <div className="p-3 border-t border-slate-200 dark:border-slate-800/90 space-y-2.5">
          {!collapsed ? (
            <div className="grid grid-cols-2 gap-1.5">
              <Link
                href="/integrations"
                className="flex items-center gap-1.5 px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 truncate"
              >
                <PlugZap className="w-3 h-3 text-blue-500 shrink-0" />
                <span className="truncate">{isAr ? 'التكاملات' : 'Integrations'}</span>
              </Link>
              <Link
                href="/links"
                className="flex items-center gap-1.5 px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 truncate"
              >
                <Link2 className="w-3 h-3 text-indigo-500 shrink-0" />
                <span className="truncate">{isAr ? 'الروابط و QR' : 'Smart Links'}</span>
              </Link>
              <Link
                href="/distribution"
                className="flex items-center gap-1.5 px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 truncate"
              >
                <Share2 className="w-3 h-3 text-emerald-500 shrink-0" />
                <span className="truncate">{isAr ? 'النشر' : 'Distribute'}</span>
              </Link>
              <Link
                href="/growth"
                className="flex items-center gap-1.5 px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 truncate"
              >
                <TrendingUp className="w-3 h-3 text-amber-500 shrink-0" />
                <span className="truncate">{isAr ? 'النمو' : 'Growth'}</span>
              </Link>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-1.5">
              <Link
                href="/integrations"
                title={isAr ? 'التكاملات' : 'Integrations'}
                aria-label={isAr ? 'التكاملات' : 'Integrations'}
                className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 text-blue-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <PlugZap className="w-3.5 h-3.5" />
              </Link>
              <Link
                href="/links"
                title={isAr ? 'الروابط الذكية و QR' : 'Smart Links & QR'}
                aria-label={isAr ? 'الروابط الذكية و QR' : 'Smart Links & QR'}
                className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 text-indigo-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <Link2 className="w-3.5 h-3.5" />
              </Link>
              <Link
                href="/distribution"
                title={isAr ? 'مركز النشر' : 'Distribution'}
                aria-label={isAr ? 'مركز النشر' : 'Distribution'}
                className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 text-emerald-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <Share2 className="w-3.5 h-3.5" />
              </Link>
              <Link
                href="/growth"
                title={isAr ? 'النمو والإحالات' : 'Growth'}
                aria-label={isAr ? 'النمو والإحالات' : 'Growth'}
                className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 text-amber-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <TrendingUp className="w-3.5 h-3.5" />
              </Link>
            </div>
          )}
          <Link
            href={billingHref}
            title={collapsed ? t(locale, 'nav_billing') : undefined}
            className={`w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white transition-colors ${
              collapsed ? 'justify-center' : ''
            }`}
          >
            <CreditCard className="w-3.5 h-3.5 text-blue-500 shrink-0" />
            {!collapsed && <span className="truncate">{t(locale, 'nav_billing')}</span>}
          </Link>
          {!collapsed ? (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={handleToggleTheme}
                className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-medium whitespace-nowrap shrink-0"
              >
                {theme === 'dark' ? <Sun className="w-3.5 h-3.5 text-amber-400" /> : <Moon className="w-3.5 h-3.5 text-blue-500" />}
                <span>{theme === 'dark' ? t(locale, 'theme_light') : t(locale, 'theme_dark')}</span>
              </button>
              <button
                type="button"
                onClick={handleToggleLocale}
                className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-mono font-medium whitespace-nowrap shrink-0"
              >
                <Languages className="w-3.5 h-3.5 text-blue-500" />
                <span>{locale === 'en' ? 'عربي' : 'EN'}</span>
              </button>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-1.5">
              <button
                type="button"
                onClick={handleToggleTheme}
                aria-label="Toggle Dark or Light Theme"
                title="Toggle Dark / Light Theme"
                className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 text-slate-500 hover:text-slate-900 dark:hover:text-white"
              >
                {theme === 'dark' ? <Sun className="w-3.5 h-3.5 text-amber-400" /> : <Moon className="w-3.5 h-3.5 text-blue-500" />}
              </button>
              <button
                type="button"
                onClick={handleToggleLocale}
                aria-label="Switch Language English or Arabic"
                title="Switch EN / AR"
                className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 text-slate-500 hover:text-slate-900 dark:hover:text-white"
              >
                <Languages className="w-3.5 h-3.5 text-blue-500" />
              </button>
            </div>
          )}

          {currentUser || authUser ? (
            <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-200/70 dark:border-slate-800/70">
              {!collapsed && (
                <button
                  type="button"
                  onClick={() => onSelectNav('profile')}
                  className="min-w-0 text-start hover:opacity-80"
                >
                  <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                    {currentUser?.displayName ||
                      (typeof authUser?.user_metadata?.display_name === 'string'
                        ? authUser.user_metadata.display_name
                        : undefined) ||
                      authUser?.email ||
                      'Member'}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    @{currentUser?.handle || 'member'} · {currentUser?.roles?.[0] || 'Player'}
                  </p>
                </button>
              )}
              <button
                type="button"
                onClick={logout}
                aria-label={t(locale, 'cta_signout')}
                title={t(locale, 'cta_signout')}
                className="p-2 rounded-lg text-slate-500 hover:text-rose-500 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors shrink-0"
              >
                <LogOut className="w-4 h-4" />
              </button>
            </div>
          ) : (
            <div className="space-y-1.5">
              <button
                type="button"
                onClick={() => openAuthModal('signin')}
                className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium transition-colors whitespace-nowrap shrink-0"
              >
                <LogIn className="w-3.5 h-3.5 shrink-0" />
                {!collapsed && <span>{t(locale, 'cta_signin')}</span>}
              </button>
              {!collapsed && (
                <button
                  type="button"
                  onClick={() => openAuthModal('register')}
                  className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium transition-colors whitespace-nowrap shrink-0"
                >
                  <UserPlus className="w-3.5 h-3.5 shrink-0" />
                  <span>{t(locale, 'cta_register')}</span>
                </button>
              )}
            </div>
          )}
        </div>
      </aside>

      {/* Main Column */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Clean 3-Zone Top Header */}
        <header className="sticky top-0 z-30 h-16 px-2.5 sm:px-6 flex items-center justify-between gap-2 sm:gap-4 border-b border-slate-200 dark:border-slate-800/90 bg-white/95 dark:bg-[#0B0F17]/95 backdrop-blur-sm">
          {/* Zone 1: Brand Title + Mobile Menu Trigger */}
          <div className="flex items-center gap-1.5 sm:gap-3 min-w-0">
            <button
              onClick={() => setMobileMenuOpen((prev) => !prev)}
              aria-label="Open navigation menu"
              aria-expanded={mobileMenuOpen}
              aria-controls="mobile-nav-drawer"
              className="lg:hidden p-1.5 sm:p-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
            >
              <Menu className="w-5 h-5" />
            </button>
            <button
              onClick={() => onSelectNav('home')}
              className="font-display text-sm sm:text-base font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap truncate"
            >
              <span className="sm:hidden">SIDEQUEST</span>
              <span className="hidden sm:inline">SIDEQUEST NETWORK</span>
            </button>
            <button
              type="button"
              onClick={() => {
                if (collapsed) {
                  setCollapsed(false);
                  try {
                    window.localStorage.setItem('sq_sidebar_collapsed', '0');
                  } catch {}
                  setWsPopoverOpen(true);
                } else if (window.innerWidth < 1024) {
                  setMobileMenuOpen(true);
                } else {
                  setWsPopoverOpen((o) => !o);
                }
              }}
              aria-label={isAr ? 'تبديل مساحة العمل' : 'Switch workspace'}
              className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#131B2B] hover:border-blue-500/50 text-[11px] font-medium text-slate-700 dark:text-slate-200 whitespace-nowrap shrink-0 transition-colors ${
                collapsed ? 'flex' : 'lg:hidden'
              }`}
            >
              <ArrowLeftRight className="w-3 h-3 text-blue-500 shrink-0" />
              <span className="hidden sm:inline truncate max-w-[130px]">
                {getWorkspaceDisplayName(activeWorkspace, locale)}
              </span>
              <span className="sm:hidden">{isAr ? 'مساحة' : 'Switch'}</span>
            </button>
          </div>

          {/* Zone 2: Concise Single-Line Section Links */}
          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600 dark:text-slate-400">
            <button
              onClick={() => onSelectNav('social')}
              aria-current={activeNav === 'social' ? 'page' : undefined}
              className={`hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0 ${
                activeNav === 'social' ? 'text-slate-900 dark:text-white underline underline-offset-8 decoration-blue-500' : ''
              }`}
            >
              {t(locale, 'nav_social')}
            </button>
            <button
              onClick={() => onSelectNav('fixloop')}
              aria-current={activeNav === 'fixloop' ? 'page' : undefined}
              className={`hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0 ${
                activeNav === 'fixloop' ? 'text-slate-900 dark:text-white underline underline-offset-8 decoration-blue-500' : ''
              }`}
            >
              FIXLOOP
            </button>
            <button
              onClick={() => onSelectNav('servers')}
              aria-current={activeNav === 'servers' ? 'page' : undefined}
              className={`hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0 ${
                activeNav === 'servers' ? 'text-slate-900 dark:text-white underline underline-offset-8 decoration-blue-500' : ''
              }`}
            >
              {t(locale, 'nav_servers')}
            </button>
            <button
              onClick={() => onSelectNav('developers')}
              aria-current={activeNav === 'developers' ? 'page' : undefined}
              className={`hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0 ${
                activeNav === 'developers' ? 'text-slate-900 dark:text-white underline underline-offset-8 decoration-blue-500' : ''
              }`}
            >
              {t(locale, 'nav_developers')}
            </button>
            <button
              onClick={() => onSelectNav('discover')}
              aria-current={activeNav === 'discover' ? 'page' : undefined}
              className={`flex items-center gap-1.5 hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0 ${
                activeNav === 'discover' ? 'text-slate-900 dark:text-white underline underline-offset-8 decoration-blue-500' : ''
              }`}
            >
              <Compass className="w-3.5 h-3.5" />
              <span>{t(locale, 'nav_discover')}</span>
            </button>
            <a
              href="/rally"
              className="hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              Rally
            </a>
          </nav>

          {/* Zone 3: Quick Search, Refresh, Notifications Popover, Auth Entry & Primary Report Action */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0 relative">
            <button
              type="button"
              onClick={() => {
                setQuickQuery('');
                setQuickResults([]);
                setPaletteIndex(0);
                setQuickSearchOpen(true);
              }}
              aria-label="Quick search and command palette (Ctrl+K)"
              title="Command & Search Palette (Ctrl+K)"
              className="inline-flex items-center gap-1.5 p-1.5 sm:p-2 xl:px-2.5 xl:py-2 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white transition-colors shrink-0"
            >
              <Search className="w-3.5 h-3.5" />
              <span className="hidden xl:inline text-[10px] font-mono text-slate-400">⌘K</span>
            </button>

            {onRefreshData && (
              <button
                type="button"
                onClick={async () => {
                  await onRefreshData();
                  pushToast('Live platform data synced', 'success');
                }}
                aria-label={t(locale, 'refresh_data')}
                title={t(locale, 'refresh_data')}
                className="hidden sm:inline-flex p-2 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white transition-colors shrink-0"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin text-blue-500' : ''}`} />
              </button>
            )}

            {currentUser && (
              <div className="relative" ref={notifContainerRef}>
                <button
                  type="button"
                  onClick={() => setNotifPopoverOpen((o) => !o)}
                  aria-label={t(locale, 'nav_notifications')}
                  title={t(locale, 'nav_notifications')}
                  className="relative p-2 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white transition-colors shrink-0"
                >
                  <Bell className="w-3.5 h-3.5" />
                  {unreadNotifications > 0 && (
                    <span className="absolute -top-1 -end-1 min-w-[16px] h-4 px-1 rounded-full bg-blue-600 text-white text-[10px] font-mono tabular-nums flex items-center justify-center">
                      {unreadNotifications > 9 ? '9+' : unreadNotifications}
                    </span>
                  )}
                </button>

                <AnimatePresence>
                  {notifPopoverOpen && (
                    <motion.div
                      initial={{ opacity: 0, y: -6, scale: 0.98 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: -4, scale: 0.98 }}
                      transition={{ duration: 0.15, ease: [0.16, 1, 0.3, 1] }}
                      className="fixed sm:absolute top-18 sm:top-auto end-4 sm:end-0 sm:mt-2 w-[min(21rem,calc(100vw-2rem))] rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] shadow-2xl z-50 overflow-hidden origin-top"
                    >
                    <div className="px-3.5 py-2.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs">
                      <span className="font-semibold text-slate-900 dark:text-white">
                        {t(locale, 'unread_alerts')} ({unreadNotifications})
                      </span>
                      <div className="flex items-center gap-2">
                        {unreadNotifications > 0 && onMarkNotificationRead && (
                          <button
                            type="button"
                            onClick={async () => {
                              await onMarkNotificationRead();
                              setNotifPopoverOpen(false);
                            }}
                            className="text-blue-600 dark:text-blue-400 hover:underline font-medium"
                          >
                            {t(locale, 'mark_all_read')}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setNotifPopoverOpen(false);
                            onSelectNav('notifications');
                          }}
                          className="text-slate-500 hover:text-slate-900 dark:hover:text-white"
                        >
                          {t(locale, 'view_all')}
                        </button>
                      </div>
                    </div>
                    <div className="max-h-72 overflow-y-auto divide-y divide-slate-200 dark:divide-slate-800">
                      {unreadList.length === 0 ? (
                        <p className="p-4 text-xs text-slate-500 text-center">
                          {t(locale, 'all_caught_up')}
                        </p>
                      ) : (
                        unreadList.map((n) => (
                          <div key={n.id} className="p-3 text-xs space-y-1 hover:bg-slate-50 dark:hover:bg-slate-800/40">
                            <div className="flex items-start justify-between gap-2">
                              <span className="font-semibold text-slate-900 dark:text-white">{n.title}</span>
                              {onMarkNotificationRead && (
                                <button
                                  type="button"
                                  onClick={() => onMarkNotificationRead(n.id)}
                                  aria-label={`Mark notification "${n.title}" read`}
                                  title="Mark read"
                                  className="p-1 text-slate-400 hover:text-emerald-500 shrink-0"
                                >
                                  <Check className="w-3 h-3" />
                                </button>
                              )}
                            </div>
                            <p className="text-slate-500 dark:text-slate-400 line-clamp-2">{n.body}</p>
                            <button
                              type="button"
                              onClick={() => {
                                setNotifPopoverOpen(false);
                                const [rawPath, queryPart] = (n.linkPath || '/').split('?');
                                const sp = new URLSearchParams(queryPart || '');
                                const issueRef = sp.get('issue');
                                const serverRef = sp.get('server');
                                const resourceRef = sp.get('resource');
                                const communityRef = sp.get('community');
                                const campaignRef = sp.get('campaign');
                                const dmRef = sp.get('dm');
                                const rawTab = sp.get('tab');
                                const tabParam = rawTab as NavSection | null;
                                const path = rawPath.replace(/^\//, '');
                                if (path.startsWith('pass/')) {
                                  window.location.assign(n.linkPath || '/');
                                  return;
                                }
                                if (path === 'billing') {
                                  window.location.assign(queryPart ? `/billing?${queryPart}` : billingHref);
                                  return;
                                }
                                const validNav =
                                  (tabParam && NAV_ITEMS.find((i) => i.id === tabParam)?.id) ||
                                  NAV_ITEMS.find((i) => i.id === path)?.id ||
                                  (n.type.includes('issue')
                                    ? 'fixloop'
                                    : n.type.includes('managed') || n.type.includes('asset')
                                    ? 'workspace'
                                    : 'notifications');
                                const extra: Record<string, string | null> = {};
                                if (issueRef) extra.issue = issueRef;
                                if (serverRef) extra.server = serverRef;
                                if (resourceRef) extra.resource = resourceRef;
                                if (communityRef) extra.community = communityRef;
                                if (campaignRef) extra.campaign = campaignRef;
                                if (dmRef) extra.dm = dmRef;
                                if (
                                  validNav === 'workspace' &&
                                  rawTab &&
                                  ['assets', 'managed', 'admin'].includes(rawTab)
                                ) {
                                  extra.tab = rawTab;
                                }
                                onSelectNav(validNav, Object.keys(extra).length > 0 ? extra : undefined);
                              }}
                              className="text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline"
                            >
                              {isAr ? 'فتح ←' : 'Open →'}
                            </button>
                          </div>
                        ))
                      )}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
              </div>
            )}

            {!(currentUser || authUser) ? (
              <>
                <button
                  type="button"
                  onClick={() => openAuthModal('signin')}
                  className="inline-flex items-center gap-1.5 px-2 sm:px-3 py-1.5 sm:py-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] sm:text-xs font-medium transition-colors whitespace-nowrap shrink-0"
                >
                  <LogIn className="w-3.5 h-3.5 hidden sm:inline" />
                  <span>{t(locale, 'cta_signin')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => openAuthModal('register')}
                  className="hidden sm:inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 dark:hover:bg-slate-700 text-white text-xs font-medium transition-colors whitespace-nowrap shrink-0"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  <span>{t(locale, 'cta_register')}</span>
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => onSelectNav('profile')}
                className="hidden sm:inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium whitespace-nowrap shrink-0"
              >
                <span>@{currentUser?.handle || authUser?.email?.split('@')[0] || 'profile'}</span>
              </button>
            )}
            <button
              onClick={onQuickReport}
              className="inline-flex items-center gap-1.5 px-2.5 sm:px-4 py-1.5 sm:py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-[11px] sm:text-xs font-medium transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5 hidden sm:inline" />
              <span>{t(locale, 'cta_report')}</span>
            </button>
          </div>
        </header>

        {/* Viewport Content */}
        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto pb-24 lg:pb-10">
          {children}
        </main>
      </div>

      {/* Mobile Compact Bottom Bar (<= 15% height) */}
      <nav className="lg:hidden fixed bottom-0 inset-x-0 z-30 h-14 px-2 flex items-center justify-around border-t border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-[#0E1420]/95 backdrop-blur-sm">
        {(
          [
            { id: 'home', label: t(locale, 'nav_home'), icon: Home },
            { id: 'social', label: t(locale, 'nav_social'), icon: Flame },
            { id: 'fixloop', label: 'FIXLOOP', icon: Bug },
            { id: 'messages', label: t(locale, 'nav_messages'), icon: MessageSquare },
            { id: 'profile', label: t(locale, 'nav_profile'), icon: UserCheck },
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          const active = activeNav === item.id;
          return (
            <button
              key={item.id}
              onClick={() => onSelectNav(item.id)}
              aria-current={active ? 'page' : undefined}
              className={`relative flex flex-col items-center justify-center gap-0.5 px-2 py-1 text-[11px] font-medium ${
                active ? 'text-blue-600 dark:text-blue-400' : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              <Icon className="w-4 h-4" />
              {item.id === 'messages' && unreadMessages > 0 && (
                <span className="absolute top-0.5 end-1.5 min-w-[14px] h-3.5 px-1 rounded-full bg-blue-600 text-white text-[9px] font-mono tabular-nums flex items-center justify-center">
                  {unreadMessages > 9 ? '9+' : unreadMessages}
                </span>
              )}
              <span className="truncate max-w-[64px]">{item.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Mobile Full Navigation Drawer */}
      <AnimatePresence>
        {mobileMenuOpen && (
          <div
            id="mobile-nav-drawer"
            ref={mobileDrawerRef}
            role="dialog"
            aria-modal="true"
            aria-label="Mobile navigation drawer"
            className="lg:hidden fixed inset-0 z-50 flex"
          >
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.14 }}
              className="fixed inset-0 z-0 bg-black/60 backdrop-blur-xs"
              aria-hidden="true"
              onClick={() => setMobileMenuOpen(false)}
            />
            <motion.div
              initial={{ x: locale === 'ar' ? '100%' : '-100%' }}
              animate={{ x: 0 }}
              exit={{ x: locale === 'ar' ? '100%' : '-100%' }}
              transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
              className="relative z-10 w-72 max-w-[85vw] bg-white dark:bg-[#0E1420] border-e border-slate-200 dark:border-slate-800 flex flex-col h-full shadow-2xl"
            >
            <div className="h-16 px-4 flex items-center justify-between border-b border-slate-200 dark:border-slate-800">
              <span className="font-display font-bold text-sm">SIDEQUEST NETWORK</span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Close navigation menu"
                className="p-2 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-3 border-b border-slate-200 dark:border-slate-800 space-y-2">
              <div className="space-y-1.5">
                <label className="flex items-center justify-between text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  <span>{isAr ? 'تبديل المساحة' : 'Switch Workspace'}</span>
                  <Link
                    href={billingHref}
                    onClick={() => setMobileMenuOpen(false)}
                    className="text-blue-600 dark:text-blue-400 hover:underline"
                  >
                    {isAr ? 'الخطة' : 'Plan'}
                  </Link>
                </label>
                <select
                  value={activeWorkspace}
                  aria-label="Active workspace"
                  onChange={(e) => {
                    onSelectWorkspace(e.target.value as WorkspaceId);
                    setMobileMenuOpen(false);
                  }}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#131B2B] px-2.5 py-2 text-xs font-medium"
                >
                  {visibleWorkspaces.map((ws) => {
                    const elig = getWorkspaceEligibility(ws.id, currentUser?.roles, {
                      isSignedIn: Boolean(currentUser),
                    });
                    const suffix = elig.eligible ? '' : isAr ? ' · معاينة' : ' · Preview';
                    return (
                      <option key={ws.id} value={ws.id}>
                        {isAr ? `${ws.labelAr}${suffix} (كتالوج: ${ws.planLabelAr})` : `${ws.labelEn}${suffix} (Catalog: ${ws.planLabelEn})`}
                      </option>
                    );
                  })}
                </select>
                {tenantOptions.length > 0 && onSelectTenantContext && (
                  <select
                    aria-label="Active tenant entity"
                    value={activeTenantValue}
                    onChange={(e) => {
                      const [rawType, rawId] = e.target.value.split(':');
                      const parsedId = Number(rawId);
                      onSelectTenantContext({
                        type: rawType as TenantContext['type'],
                        id: Number.isInteger(parsedId) && parsedId > 0 ? parsedId : null,
                      });
                      setMobileMenuOpen(false);
                    }}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B0F17] px-2.5 py-1.5 text-xs font-medium"
                  >
                    {tenantOptions.map((opt) => (
                      <option key={`${opt.type}:${opt.id}`} value={`${opt.type}:${opt.id}`}>
                        {opt.name} · {formatTenantType(opt.type)}{opt.isOwner ? '' : isAr ? ' (عضو)' : ' (Seat)'}
                      </option>
                    ))}
                  </select>
                )}
                <p className="text-[10px] text-slate-500 truncate">
                  {isAr ? activeWsDef.userTypesAr : activeWsDef.userTypesEn}
                </p>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={handleToggleTheme}
                  className="flex-1 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 text-xs font-medium inline-flex items-center justify-center gap-1"
                >
                  {theme === 'dark' ? <Sun className="w-3.5 h-3.5 text-amber-400" /> : <Moon className="w-3.5 h-3.5 text-blue-500" />}
                  <span>{theme === 'dark' ? t(locale, 'theme_light') : t(locale, 'theme_dark')}</span>
                </button>
                <button
                  type="button"
                  onClick={handleToggleLocale}
                  className="flex-1 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 text-xs font-mono font-medium inline-flex items-center justify-center gap-1"
                >
                  <Languages className="w-3.5 h-3.5 text-blue-500" />
                  <span>{locale === 'en' ? 'عربي' : 'EN'}</span>
                </button>
              </div>
            </div>
            <div className="flex-1 overflow-y-auto p-2.5 space-y-1">
              {(() => {
                const mobilePrimaryIds = new Set(activeWsDef.primaryNav || NAV_ITEMS.map((i) => i.id));
                mobilePrimaryIds.add(activeNav);
                const mobilePrimary = NAV_ITEMS.filter((item) => mobilePrimaryIds.has(item.id));
                const mobileSecondary = NAV_ITEMS.filter((item) => !mobilePrimaryIds.has(item.id));
                const renderMobileItem = (item: (typeof NAV_ITEMS)[number]) => {
                  const Icon = item.icon;
                  const active = activeNav === item.id;
                  return (
                    <button
                      key={item.id}
                      aria-current={active ? 'page' : undefined}
                      onClick={() => {
                        onSelectNav(item.id);
                        setMobileMenuOpen(false);
                      }}
                      className={`w-full flex items-center justify-between gap-3 px-3 py-2.5 rounded-lg text-sm font-medium ${
                        active
                          ? 'bg-blue-600/10 text-blue-500'
                          : 'text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      <span className="flex items-center gap-3">
                        <Icon className="w-4 h-4" />
                        <span>{t(locale, item.labelKey)}</span>
                      </span>
                      {item.id === 'messages' && unreadMessages > 0 && (
                        <span className="text-xs font-mono tabular-nums text-blue-500">{unreadMessages}</span>
                      )}
                      {item.id === 'notifications' && unreadNotifications > 0 && (
                        <span className="text-xs font-mono tabular-nums text-blue-500">{unreadNotifications}</span>
                      )}
                    </button>
                  );
                };
                return (
                  <>
                    {mobilePrimary.map(renderMobileItem)}
                    <Link
                      href="/rally"
                      onClick={() => setMobileMenuOpen(false)}
                      className="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/60"
                    >
                      <Flag className="w-4 h-4 text-blue-500" />
                      <span>{isAr ? 'رالي (Rally)' : 'Rally'}</span>
                    </Link>
                    {mobileSecondary.length > 0 && (
                      <div className="pt-2 mt-2 border-t border-slate-200/70 dark:border-slate-800/70">
                        <button
                          type="button"
                          onClick={() => setShowOtherTools((prev) => !prev)}
                          aria-expanded={showOtherTools}
                          className="w-full flex items-center justify-between px-3 py-1.5 rounded-lg text-xs font-medium text-slate-500 dark:text-slate-400"
                        >
                          <span>{isAr ? 'أقسام أخرى' : 'Other Tools'}</span>
                          <span className="font-mono text-[10px]">
                            {showOtherTools ? '−' : `+${mobileSecondary.length}`}
                          </span>
                        </button>
                        {showOtherTools && (
                          <div className="mt-0.5 space-y-0.5">{mobileSecondary.map(renderMobileItem)}</div>
                        )}
                      </div>
                    )}
                  </>
                );
              })()}
              <Link
                href={billingHref}
                onClick={() => setMobileMenuOpen(false)}
                className="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/60"
              >
                <CreditCard className="w-4 h-4 text-blue-500" />
                <span>{t(locale, 'nav_billing')}</span>
              </Link>
            </div>
            <div className="p-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
              {currentUser || authUser ? (
                <button
                  onClick={logout}
                  className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>{t(locale, 'cta_signout')}</span>
                </button>
              ) : (
                <>
                  <button
                    onClick={() => {
                      setMobileMenuOpen(false);
                      openAuthModal('signin');
                    }}
                    className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-lg bg-blue-600 text-white text-xs font-medium"
                  >
                    <LogIn className="w-3.5 h-3.5" />
                    <span>{t(locale, 'cta_signin')}</span>
                  </button>
                  <button
                    onClick={() => {
                      setMobileMenuOpen(false);
                      openAuthModal('register');
                    }}
                    className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium"
                  >
                    <UserPlus className="w-3.5 h-3.5" />
                    <span>{t(locale, 'cta_register')}</span>
                  </button>
                </>
              )}
            </div>
          </motion.div>
        </div>
        )}
      </AnimatePresence>

      {/* Command Palette 2.0 & Global Quick Search (Ctrl+K) */}
      <AnimatePresence>
        {quickSearchOpen && (
          <div
            ref={paletteRef}
            role="dialog"
            aria-modal="true"
            aria-label="Command and quick search palette"
            className="fixed inset-0 z-50 flex items-start justify-center pt-16 sm:pt-24 px-4"
          >
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.15 }}
              className="fixed inset-0 bg-black/60 backdrop-blur-xs"
              onClick={() => setQuickSearchOpen(false)}
            />
            <motion.div
              initial={{ opacity: 0, y: -8, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -6, scale: 0.98 }}
              transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
              className="relative w-full max-w-2xl rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0E1420] shadow-2xl overflow-hidden"
            >
              <div className="flex items-center gap-3 px-4 py-3 border-b border-slate-200 dark:border-slate-800 focus-within:ring-2 focus-within:ring-inset focus-within:ring-blue-500">
                <Command className="w-4 h-4 text-blue-500 shrink-0" />
                <input
                  type="text"
                  autoFocus
                  value={quickQuery}
                  aria-label="Search commands and ecosystem entities"
                  onKeyDown={handlePaletteKeyDown}
                  onChange={(e) => {
                    const val = e.target.value;
                    setQuickQuery(val);
                    setPaletteIndex(0);
                    if (!val.trim()) setQuickResults([]);
                  }}
                  placeholder={
                    isAr
                      ? 'اكتب أمراً أو ابحث عن السيرفرات، السكربتات، بلاغات SQ-1041...'
                      : 'Type a command or search servers, scripts, SQ-1041 issues, campaigns...'
                  }
                  className="flex-1 bg-transparent text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none"
                />
                {quickQuery && (
                  <button
                    type="button"
                    onClick={() => {
                      setQuickQuery('');
                      setQuickResults([]);
                      setPaletteIndex(0);
                    }}
                    className="px-2 py-0.5 rounded text-[11px] font-mono text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800"
                    aria-label="Clear search query"
                  >
                    {isAr ? 'مسح' : 'Clear'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setQuickSearchOpen(false)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-900 dark:hover:text-white"
                  aria-label="Close command palette"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

            <div className="max-h-80 overflow-y-auto divide-y divide-slate-200 dark:divide-slate-800">
              {!quickQuery.trim() ? (
                <div>
                  <div className="px-4 py-2 text-[11px] font-mono text-slate-500 bg-slate-50 dark:bg-[#0B0F17]">
                    {t(locale, 'quick_commands')}
                  </div>
                  {quickCommands.map((cmd, idx) => (
                    <button
                      key={cmd.id}
                      type="button"
                      onClick={cmd.run}
                      onMouseEnter={() => setPaletteIndex(idx)}
                      className={`w-full text-start px-4 py-2.5 flex items-center justify-between gap-4 transition-colors ${
                        paletteIndex === idx ? 'bg-blue-600/10 text-blue-600 dark:text-blue-400' : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                      }`}
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-slate-900 dark:text-white">{cmd.label}</p>
                        <p className="text-[11px] text-slate-500 truncate">{cmd.hint}</p>
                      </div>
                      <ArrowRight className="w-3.5 h-3.5 text-slate-400 shrink-0 rtl:rotate-180" />
                    </button>
                  ))}
                </div>
              ) : quickSearching ? (
                <div className="p-5 text-xs text-slate-500">{t(locale, 'searching_label')}</div>
              ) : quickResults.length === 0 ? (
                <div className="p-5 text-xs text-slate-500">
                  {isAr ? `لا توجد نتائج مطابقة لـ "${quickQuery}".` : `No matching results for "${quickQuery}".`}
                </div>
              ) : (
                quickResults.map((item, idx) => (
                  <button
                    key={`${item.entityType}-${item.id}-${idx}`}
                    type="button"
                    onMouseEnter={() => setPaletteIndex(idx)}
                    onClick={() => openSearchResult(item)}
                    className={`w-full text-start px-4 py-3 flex items-center justify-between gap-4 transition-colors ${
                      paletteIndex === idx ? 'bg-blue-600/10' : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="text-[11px] font-mono text-blue-500">
                        {item.entityType} · {item.relevanceScore}% {isAr ? 'تطابق' : 'match'}
                      </p>
                      <p className="text-sm font-medium text-slate-900 dark:text-white truncate">
                        {item.title}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                        {item.subtitle}
                      </p>
                    </div>
                    <ArrowRight className="w-4 h-4 text-slate-400 shrink-0 rtl:rotate-180" />
                  </button>
                ))
              )}
            </div>

            <div className="px-4 py-2.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] flex items-center justify-between gap-3 text-[11px] text-slate-500">
              <span>{isAr ? 'لوحة الأوامر · ↑↓ Enter · Esc' : 'Command Palette · ↑↓ Enter · Esc'}</span>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setQuickSearchOpen(false);
                    setShortcutsOpen(true);
                  }}
                  className="inline-flex items-center gap-1 text-slate-500 hover:text-slate-900 dark:hover:text-white font-mono"
                >
                  <HelpCircle className="w-3 h-3" />
                  <span>{isAr ? '؟ الاختصارات' : '? Shortcuts'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setQuickSearchOpen(false);
                    onQuickSearch();
                  }}
                  className="text-blue-600 dark:text-blue-400 font-medium hover:underline"
                >
                  {t(locale, 'open_full_search')}
                </button>
              </div>
            </div>
          </motion.div>
        </div>
        )}
      </AnimatePresence>

      {/* Keyboard Shortcuts Modal (?) */}
      <AnimatePresence>
        {shortcutsOpen && (
          <div
            ref={shortcutsRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="shortcuts-modal-title"
            className="fixed inset-0 z-50 flex items-center justify-center p-4"
          >
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.15 }}
              className="fixed inset-0 bg-black/60 backdrop-blur-xs"
              onClick={() => setShortcutsOpen(false)}
            />
            <motion.div
              initial={{ opacity: 0, y: 8, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 6, scale: 0.98 }}
              transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
              className="relative z-10 w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0E1420] shadow-2xl overflow-hidden"
            >
              <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                <h2
                  id="shortcuts-modal-title"
                  className="font-display text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2"
                >
                  <HelpCircle className="w-4 h-4 text-blue-500" />
                  <span>{t(locale, 'keyboard_shortcuts')}</span>
                </h2>
                <button
                  type="button"
                  onClick={() => setShortcutsOpen(false)}
                  aria-label={t(locale, 'close_label')}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-900 dark:hover:text-white"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="p-5 divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                {[
                  {
                    keyCombo: '⌘K / Ctrl+K',
                    desc: isAr ? 'فتح لوحة الأوامر والبحث الشامل' : 'Open Command & Global Search Palette',
                  },
                  {
                    keyCombo: '↑ / ↓ · Enter',
                    desc: isAr ? 'التنقل وفتح نتائج البحث السريع' : 'Navigate and launch palette results',
                  },
                  {
                    keyCombo: '?',
                    desc: isAr ? 'عرض أو إخفاء مرجع اختصارات لوحة المفاتيح' : 'Toggle this Keyboard Shortcuts reference',
                  },
                  {
                    keyCombo: 'Esc',
                    desc: isAr ? 'إغلاق اللوحة أو القائمة المفتوحة' : 'Close active palette, popover, or modal',
                  },
                ].map((row) => (
                  <div key={row.keyCombo} className="py-2.5 flex items-center justify-between gap-4">
                    <span className="text-slate-600 dark:text-slate-300">{row.desc}</span>
                    <kbd className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17] font-mono text-[11px] text-slate-900 dark:text-white shrink-0">
                      {row.keyCombo}
                    </kbd>
                  </div>
                ))}
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}

