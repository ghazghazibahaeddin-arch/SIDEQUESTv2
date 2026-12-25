'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  CheckCircle2,
  Clock,
  Cpu,
  ExternalLink,
  Filter,
  KeyRound,
  Layers,
  LayoutGrid,
  List,
  PackageOpen,
  Play,
  Search,
  ShieldCheck,
  ShoppingCart,
  Wrench,
  X,
} from 'lucide-react';
import { DevToolRunnerModal } from './DevToolRunnerModal';
import { useAuth } from '../../context/AuthContext';
import type {
  DevProductBundle,
  DevProductCategoryId,
  DevProductItem,
  DevProductTestStatus,
} from '../../lib/dev-products/types';

interface DevProductsResponse {
  summary: {
    total: number;
    built: number;
    planned: number;
    bundleCount: number;
    toolsPerBundle: number;
    categoriesCount: number;
    bundlePriceUsd: number;
    bundlePriceMinor: number;
    currency: string;
    byCategory: Record<
      string,
      { label: string; labelAr: string; total: number; built: number; bundleId: string; priceUsd: number }
    >;
  };
  bundles: DevProductBundle[];
  categories: Record<DevProductCategoryId, { en: string; ar: string; shortCode: string }>;
  separationNotice: string;
  items: DevProductItem[];
}

function TestPill({ status }: { status: DevProductTestStatus }) {
  const styles: Record<DevProductTestStatus, string> = {
    PASS: 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
    FAIL: 'border-rose-500/35 bg-rose-500/10 text-rose-700 dark:text-rose-300',
    'NEEDS REVIEW': 'border-amber-500/35 bg-amber-500/10 text-amber-700 dark:text-amber-300',
    'NOT TESTED': 'border-slate-300 dark:border-slate-700 bg-slate-500/10 text-slate-500',
  };
  return (
    <span className={`inline-flex px-2 py-0.5 rounded font-mono text-[10px] border ${styles[status]}`}>
      {status}
    </span>
  );
}

export function DeveloperProductsView({
  embedded = false,
  onNavigateStudioSection,
}: {
  embedded?: boolean;
  onNavigateStudioSection?: (section: string) => void;
}) {
  const { locale, isAuthenticated, apiFetch, openAuthModal } = useAuth();
  const isAr = locale === 'ar';

  const [data, setData] = useState<DevProductsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [viewMode, setViewMode] = useState<'bundles' | 'tools'>('bundles');
  const [category, setCategory] = useState<string>('ALL');
  const [stageFilter, setStageFilter] = useState<string>('ALL');
  const [search, setSearch] = useState('');

  const [selected, setSelected] = useState<DevProductItem | null>(null);
  const [activeRunnerTool, setActiveRunnerTool] = useState<DevProductItem | null>(null);
  const [bundleFeedback, setBundleFeedback] = useState<Record<string, { tone: 'success' | 'warning' | 'error'; text: string; url?: string }>>({});
  const [checkoutBusyId, setCheckoutBusyId] = useState<string | null>(null);
  const [modalCheckoutMessage, setModalCheckoutMessage] = useState<{ tone: 'success' | 'warning' | 'error'; text: string; url?: string } | null>(null);

  useEffect(() => {
    let active = true;
    fetch('/api/dev-products')
      .then(async (res) => {
        if (!res.ok) throw new Error('Failed to load Developer Tool Bundles catalog');
        return (await res.json()) as DevProductsResponse;
      })
      .then((json) => {
        if (active) {
          setData(json);
          setError(null);
        }
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Load error');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const filteredTools = useMemo(() => {
    if (!data) return [];
    const q = search.trim().toLowerCase();
    return data.items.filter((item) => {
      if (category !== 'ALL' && item.categoryId !== category) return false;
      if (stageFilter !== 'ALL' && item.stage !== stageFilter) return false;
      if (q) {
        return (
          item.name.toLowerCase().includes(q) ||
          item.nameAr.toLowerCase().includes(q) ||
          item.productId.toLowerCase().includes(q) ||
          item.bundleId.toLowerCase().includes(q) ||
          item.slug.toLowerCase().includes(q) ||
          item.problemStatement.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [data, category, stageFilter, search]);

  const filteredBundles = useMemo(() => {
    if (!data) return [];
    const q = search.trim().toLowerCase();
    return data.bundles.filter((b) => {
      if (category !== 'ALL' && b.categoryId !== category) return false;
      if (stageFilter === 'wave_1_built' && b.builtCount === 0) return false;
      if (stageFilter === 'planned_concept' && b.builtCount > 0) return false;
      if (q) {
        const bundleTools = data.items.filter((t) => t.bundleId === b.bundleId);
        const matchesBundle =
          b.bundleId.toLowerCase().includes(q) ||
          b.name.toLowerCase().includes(q) ||
          b.nameAr.toLowerCase().includes(q) ||
          b.tagline.toLowerCase().includes(q) ||
          b.taglineAr.toLowerCase().includes(q);
        const matchesTool = bundleTools.some(
          (t) =>
            t.name.toLowerCase().includes(q) ||
            t.nameAr.toLowerCase().includes(q) ||
            t.productId.toLowerCase().includes(q)
        );
        return matchesBundle || matchesTool;
      }
      return true;
    });
  }, [data, category, stageFilter, search]);

  const handleBundleCheckout = async (bundleId: string, source: 'card' | 'modal') => {
    if (!isAuthenticated) {
      openAuthModal('signin');
      return;
    }
    setCheckoutBusyId(bundleId);
    if (source === 'modal') setModalCheckoutMessage(null);
    try {
      const res = await apiFetch('/api/dev-products/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bundleId }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        checkoutUrl?: string | null;
        orderRef?: string;
        error?: string;
      };
      if (res.ok && json.checkoutUrl) {
        const msg = {
          tone: 'success' as const,
          text: isAr
            ? `تم تجهيز رابط الدفع عبر Whop${json.orderRef ? ` (${json.orderRef})` : ''}. سيتم فتح صفحة الدفع الآن — لا يُفعَّل الوصول إلا بعد تأكيد Webhook.`
            : `Whop checkout ready${json.orderRef ? ` (${json.orderRef})` : ''}. Redirecting — access is granted only after verified webhook confirmation.`,
          url: json.checkoutUrl,
        };
        if (source === 'modal') {
          setModalCheckoutMessage(msg);
        } else {
          setBundleFeedback((prev) => ({ ...prev, [bundleId]: msg }));
        }
        window.location.href = json.checkoutUrl;
        return;
      }
      const msg = {
        tone: (res.status === 503 ? 'warning' : 'error') as 'warning' | 'error',
        text: json.error || 'Checkout is not available yet.',
      };
      if (source === 'modal') {
        setModalCheckoutMessage(msg);
      } else {
        setBundleFeedback((prev) => ({ ...prev, [bundleId]: msg }));
      }
    } catch {
      const msg = { tone: 'error' as const, text: 'Network error contacting checkout API.' };
      if (source === 'modal') {
        setModalCheckoutMessage(msg);
      } else {
        setBundleFeedback((prev) => ({ ...prev, [bundleId]: msg }));
      }
    } finally {
      setCheckoutBusyId(null);
    }
  };

  const openStudioLink = (section: string | null) => {
    if (!section) return;
    if (onNavigateStudioSection) {
      onNavigateStudioSection(section);
      setSelected(null);
    }
  };

  return (
    <div
      dir={isAr ? 'rtl' : 'ltr'}
      className={embedded ? 'space-y-6' : 'min-h-screen bg-slate-50 dark:bg-[#0B0F17] text-slate-900 dark:text-slate-100'}
    >
      {!embedded && (
        <header className="sticky top-0 z-30 border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-[#0B0F17]/95 backdrop-blur">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <Link
                href="/fivem-studio"
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
              >
                <ArrowLeft className="w-3.5 h-3.5 rtl:rotate-180" />
                <span>FiveM Studio</span>
              </Link>
              <h1 className="font-display text-sm sm:text-base font-bold truncate">
                {isAr ? 'حزم أدوات المطورين ($100 / 6 أشهر · 10 أدوات)' : 'Developer Tool Bundles ($100 / 6 mo · 10 Tools)'}
              </h1>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <Link
                href="/resources/collection"
                className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 text-xs font-medium"
              >
                <PackageOpen className="w-3.5 h-3.5" />
                <span>{isAr ? 'موارد FiveM المجانية ($0)' : 'Free FiveM Resources ($0)'}</span>
              </Link>
              <Link
                href="/billing"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <span>{isAr ? 'الفوترة' : 'Billing'}</span>
              </Link>
            </div>
          </div>
        </header>
      )}

      <main className={embedded ? 'space-y-6' : 'max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-6'}>
        {/* Hero Banner — Clear Bundle Pricing ($100 every 6 months for ALL 10 Tools in each category) */}
        <section className="rounded-xl border border-indigo-500/35 bg-gradient-to-br from-indigo-500/[0.08] via-white to-slate-50 dark:from-indigo-500/15 dark:via-[#111827] dark:to-[#0B0F17] p-5 space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
            <div className="space-y-2 max-w-3xl">
              <div className="flex flex-wrap items-center gap-2">
                <Wrench className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                <span className="font-mono text-[11px] uppercase tracking-wider px-2 py-0.5 rounded bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border border-indigo-500/30">
                  {isAr ? '10 حزم مستقلة × 10 أدوات لكل حزمة' : '10 Category Bundles × 10 Tools Each'}
                </span>
              </div>
              <h2 className="font-display text-lg sm:text-xl font-bold">
                {isAr
                  ? '10 حزم أدوات مطورين مستقلة — $100 كل 6 أشهر لكل حزمة (10 أدوات)'
                  : '10 Independent Developer Tool Bundles — $100 every 6 months per bundle (10 Tools)'}
              </h2>
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                {isAr
                  ? 'جمعنا كل 100 أداة مطور في 10 حزم مستقلة ومترابطة مع FiveM Studio و Desktop Agent. سعر كل حزمة موحّد: $100 USD كل 6 أشهر عبر Whop لفتح جميع الـ 10 أدوات داخل الحزمة المختارة، ومفصول تماماً عن اشتراكات المساحات الشهرية وموارد FiveM المجانية.'
                  : 'All 100 developer tools are organized into 10 independent Category Bundles wired to FiveM Studio and Desktop Agent. Every bundle is a flat $100 USD every 6 months via Whop, unlocking all 10 tools in that category — strictly isolated from workspace SaaS subscriptions and free MIT FiveM resources.'}
              </p>
            </div>

            {data && (
              <div className="grid grid-cols-3 gap-2.5 shrink-0">
                <div className="rounded-lg border border-indigo-500/25 bg-white/80 dark:bg-[#0B0F17]/80 px-3.5 py-2.5 text-center">
                  <p className="font-mono text-xl font-bold text-indigo-600 dark:text-indigo-400">{data.summary.bundleCount}</p>
                  <p className="text-[11px] text-slate-500">{isAr ? 'حزم ($100 / 6 أشهر)' : 'Bundles ($100/6mo)'}</p>
                </div>
                <div className="rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-3.5 py-2.5 text-center">
                  <p className="font-mono text-xl font-bold text-emerald-600 dark:text-emerald-400">{data.summary.built}</p>
                  <p className="text-[11px] text-emerald-700 dark:text-emerald-300">{isAr ? 'أدوات جاهزة' : 'Built Tools'}</p>
                </div>
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white/80 dark:bg-[#0B0F17]/80 px-3.5 py-2.5 text-center">
                  <p className="font-mono text-xl font-bold">{data.summary.total}</p>
                  <p className="text-[11px] text-slate-500">{isAr ? 'إجمالي الأدوات' : 'Total Tools'}</p>
                </div>
              </div>
            )}
          </div>

          {/* 3-Layer Clarity Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-2 border-t border-indigo-500/20 text-[11px]">
            <Link
              href="/resources/collection"
              className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 flex items-center justify-between gap-2 hover:bg-emerald-500/15 transition-colors"
            >
              <span className="font-semibold text-emerald-800 dark:text-emerald-200">
                {isAr ? 'موارد FiveM (FXServer)' : 'FiveM Server Resources'}
              </span>
              <span className="font-mono font-bold text-emerald-700 dark:text-emerald-300">
                {isAr ? 'مجاني MIT' : 'FREE ($0)'}
              </span>
            </Link>
            <div className="rounded-lg border border-indigo-500/40 bg-indigo-500/15 px-3 py-2 flex items-center justify-between gap-2">
              <span className="font-semibold text-indigo-900 dark:text-indigo-100">
                {isAr ? 'حزم أدوات المطورين' : 'Developer Tool Bundles'}
              </span>
              <span className="font-mono font-bold text-indigo-700 dark:text-indigo-300">
                {isAr ? '$100 / 6 أشهر · 10 أدوات' : '$100 / 6 mo · 10 tools'}
              </span>
            </div>
            <Link
              href="/billing"
              className="rounded-lg border border-blue-500/30 bg-blue-500/10 px-3 py-2 flex items-center justify-between gap-2 hover:bg-blue-500/15 transition-colors"
            >
              <span className="font-semibold text-blue-800 dark:text-blue-200">
                {isAr ? 'اشتراكات المساحات' : 'Workspace SaaS Plans'}
              </span>
              <span className="font-mono font-bold text-blue-700 dark:text-blue-300">
                {isAr ? 'شهرياً حسب الدور' : 'Monthly / role'}
              </span>
            </Link>
          </div>
        </section>

        {/* Controls & Filters */}
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 space-y-3">
          <div className="flex flex-col md:flex-row gap-3">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={
                  isAr
                    ? 'ابحث عن حزمة (SQB-01) أو أداة (SQD-001) أو ميزة...'
                    : 'Search bundle (SQB-01), tool (SQD-001), or capability...'
                }
                className="w-full ps-9 pe-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17]"
              />
            </div>
            <select
              value={stageFilter}
              onChange={(e) => setStageFilter(e.target.value)}
              className="px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17]"
            >
              <option value="ALL">{isAr ? 'كل الحالات' : 'All Statuses'}</option>
              <option value="wave_1_built">{isAr ? 'يحتوي أدوات جاهزة (Wave 1)' : 'Has Built Tools (Wave 1)'}</option>
              <option value="planned_concept">{isAr ? 'مخطط بالكامل' : 'Planned Only'}</option>
            </select>
            <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17] p-0.5 shrink-0">
              <button
                type="button"
                onClick={() => setViewMode('bundles')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium ${
                  viewMode === 'bundles'
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <LayoutGrid className="w-3.5 h-3.5" />
                <span>{isAr ? 'الحزم (10)' : 'Bundles (10)'}</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode('tools')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium ${
                  viewMode === 'tools'
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <List className="w-3.5 h-3.5" />
                <span>{isAr ? 'كل الأدوات (100)' : 'All Tools (100)'}</span>
              </button>
            </div>
          </div>

          {data && (
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
              <Filter className="w-3.5 h-3.5 text-slate-400 shrink-0 me-1" />
              <button
                type="button"
                onClick={() => setCategory('ALL')}
                className={`px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap border ${
                  category === 'ALL'
                    ? 'bg-indigo-600 text-white border-indigo-600'
                    : 'border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                {isAr ? 'كل الفئات (10)' : 'All Categories (10)'}
              </button>
              {data.bundles.map((b) => (
                <button
                  key={b.bundleId}
                  type="button"
                  onClick={() => setCategory(b.categoryId)}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap border ${
                    category === b.categoryId
                      ? 'bg-indigo-600 text-white border-indigo-600'
                      : 'border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  {b.shortCode}: {isAr ? b.nameAr : b.name} ({b.builtCount}/10)
                </button>
              ))}
            </div>
          )}
        </section>

        {loading && <div className="py-12 text-center text-sm text-slate-500">Loading Developer Tool Bundles...</div>}
        {error && <div className="p-4 rounded-xl border border-rose-500/30 bg-rose-500/10 text-sm text-rose-500">{error}</div>}

        {/* BUNDLES VIEW — 10 Organized Cards, each listing all 10 interconnected tools */}
        {!loading && !error && data && viewMode === 'bundles' && (
          <section className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {filteredBundles.map((bundle) => {
              const bundleTools = data.items.filter((t) => t.bundleId === bundle.bundleId);
              const msg = bundleFeedback[bundle.bundleId];
              const hasBuilt = bundle.builtCount > 0;
              return (
                <article
                  key={bundle.bundleId}
                  className={`rounded-2xl border p-5 flex flex-col justify-between gap-4 ${
                    hasBuilt
                      ? 'border-indigo-500/45 bg-white dark:bg-[#111827] shadow-sm'
                      : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827]'
                  }`}
                >
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-xs font-bold text-indigo-600 dark:text-indigo-400">
                            {bundle.bundleId} · {bundle.shortCode}
                          </span>
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-mono border ${
                              hasBuilt
                                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                                : 'border-slate-300 dark:border-slate-700 text-slate-500'
                            }`}
                          >
                            {bundle.builtCount}/10 {isAr ? 'جاهز' : 'built'}
                          </span>
                        </div>
                        <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
                          {isAr ? bundle.nameAr : bundle.name}
                        </h3>
                        <p className="text-xs text-slate-600 dark:text-slate-400">
                          {isAr ? bundle.taglineAr : bundle.tagline}
                        </p>
                      </div>
                      <div className="text-end shrink-0">
                        <p className="font-mono text-xl font-bold text-slate-900 dark:text-white">${bundle.priceUsd}</p>
                        <p className="text-[10px] font-mono text-indigo-600 dark:text-indigo-400">
                          {isAr ? 'كل 6 أشهر · 10 أدوات' : 'Every 6 mo · 10 tools'}
                        </p>
                        <p className="text-[10px] text-slate-500">
                          {bundle.whopMappingSource === 'dedicated'
                            ? isAr ? 'معرّف Whop مخصص' : 'Dedicated Whop ID'
                            : isAr ? `بانتظار ${bundle.whopBundleEnvVar}` : `Pending ${bundle.whopBundleEnvVar}`}
                        </p>
                      </div>
                    </div>

                    {/* All 10 Tools Inside This Category Bundle */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pt-2 border-t border-slate-200/80 dark:border-slate-800">
                      {bundleTools.map((tool, idx) => {
                        const isBuilt = tool.stage === 'wave_1_built';
                        return (
                          <button
                            key={tool.productId}
                            type="button"
                            onClick={() => {
                              setSelected(tool);
                              setModalCheckoutMessage(null);
                            }}
                            className={`w-full text-start px-2.5 py-1.5 rounded-lg border text-[11px] flex items-center gap-2 transition-colors ${
                              isBuilt
                                ? 'border-emerald-500/35 bg-emerald-500/[0.06] hover:bg-emerald-500/15 text-slate-900 dark:text-slate-100'
                                : 'border-slate-200/70 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/60 text-slate-600 dark:text-slate-400'
                            }`}
                          >
                            {isBuilt ? (
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                            ) : (
                              <Clock className="w-3 h-3 text-slate-400 shrink-0" />
                            )}
                            <span className="font-mono text-[10px] opacity-60 shrink-0">{idx + 1}.</span>
                            <span className="truncate">{isAr ? tool.nameAr : tool.name}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Bundle Footer Actions */}
                  <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      {hasBuilt ? (
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              if (bundleTools[0]) setActiveRunnerTool(bundleTools[0]);
                            }}
                            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold"
                          >
                            <Play className="w-3.5 h-3.5" />
                            <span>{isAr ? 'تشغيل الأدوات' : 'Run Tools'}</span>
                          </button>
                          {bundle.studioSectionLink &&
                            (onNavigateStudioSection ? (
                              <button
                                type="button"
                                onClick={() => openStudioLink(bundle.studioSectionLink)}
                                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium"
                              >
                                <ExternalLink className="w-3.5 h-3.5" />
                                <span>Studio</span>
                              </button>
                            ) : (
                              <Link
                                href="/fivem-studio"
                                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium"
                              >
                                <ExternalLink className="w-3.5 h-3.5" />
                                <span>Studio</span>
                              </Link>
                            ))}
                        </div>
                      ) : (
                        <span className="text-[11px] text-slate-500">
                          {isAr ? 'قيد التجهيز — لا يُباع قبل التنفيذ' : 'Planned — checkout locked until built'}
                        </span>
                      )}

                      <button
                        type="button"
                        disabled={!hasBuilt || !bundle.whopProductMapping || checkoutBusyId === bundle.bundleId}
                        onClick={() => void handleBundleCheckout(bundle.bundleId, 'card')}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-xs font-semibold"
                      >
                        <ShoppingCart className="w-3.5 h-3.5" />
                        <span>
                          {!hasBuilt
                            ? isAr ? `قريباً ($${bundle.priceUsd} / 10 أدوات)` : `Planned ($${bundle.priceUsd} / 10 tools)`
                            : !bundle.whopProductMapping
                            ? isAr ? 'بانتظار ربط Whop' : 'Whop Mapping Pending'
                            : checkoutBusyId === bundle.bundleId
                            ? isAr ? 'جارٍ التحقق...' : 'Checking Whop...'
                            : isAr ? `اشتراك الحزمة ($${bundle.priceUsd} / 6 أشهر)` : `Subscribe ($${bundle.priceUsd} / 6 mo)`}
                        </span>
                      </button>
                    </div>
                    {msg && (
                      <div
                        className={`rounded-lg px-3 py-2 border text-[11px] flex flex-wrap items-center justify-between gap-2 ${
                          msg.tone === 'success'
                            ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200'
                            : msg.tone === 'warning'
                            ? 'border-amber-500/35 bg-amber-500/10 text-amber-800 dark:text-amber-200'
                            : 'border-rose-500/35 bg-rose-500/10 text-rose-700 dark:text-rose-300'
                        }`}
                      >
                        <span>{msg.text}</span>
                        {msg.url && (
                          <a
                            href={msg.url}
                            className="inline-flex items-center gap-1 underline font-semibold shrink-0"
                          >
                            {isAr ? 'فتح Whop Checkout' : 'Open Whop Checkout'}
                          </a>
                        )}
                      </div>
                    )}
                  </div>
                </article>
              );
            })}
          </section>
        )}

        {/* TOOLS LIST VIEW — All 100 individual tool specs */}
        {!loading && !error && data && viewMode === 'tools' && (
          <section className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {filteredTools.map((item) => {
              const isBuilt = item.stage === 'wave_1_built';
              return (
                <div
                  key={item.productId}
                  className={`rounded-xl border p-4 flex flex-col justify-between gap-4 ${
                    isBuilt
                      ? 'border-indigo-500/45 bg-indigo-500/[0.04] dark:bg-[#111827]'
                      : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827]'
                  }`}
                >
                  <div className="space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <span className="font-mono text-xs font-semibold text-indigo-600 dark:text-indigo-400">
                        {item.bundleId} · {item.productId}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium border ${
                          isBuilt
                            ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                            : 'border-slate-300 dark:border-slate-700 text-slate-500'
                        }`}
                      >
                        {isBuilt ? <CheckCircle2 className="w-3 h-3" /> : <Clock className="w-3 h-3" />}
                        {isBuilt ? (isAr ? 'جاهزة' : 'Built') : isAr ? 'مخططة' : 'Planned'}
                      </span>
                    </div>
                    <div>
                      <h3 className="font-display text-sm font-bold">{isAr ? item.nameAr : item.name}</h3>
                      <p className="text-[11px] text-slate-500">{isAr ? item.categoryLabelAr : item.categoryLabel}</p>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-400 line-clamp-3 leading-relaxed">
                      {item.problemStatement}
                    </p>
                  </div>

                  <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                    <div className="text-[11px]">
                      <span className="font-mono font-bold text-indigo-600 dark:text-indigo-400">${item.priceUsd}</span>
                      <span className="text-slate-500 ms-1">{isAr ? '/ 6 أشهر (10 أدوات)' : '/ 6 mo (10 tools)'}</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {isBuilt && (
                        <button
                          type="button"
                          onClick={() => setActiveRunnerTool(item)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium"
                        >
                          <Play className="w-3 h-3" />
                          <span>{isAr ? 'تشغيل' : 'Run'}</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setSelected(item);
                          setModalCheckoutMessage(null);
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium"
                      >
                        <Layers className="w-3.5 h-3.5" />
                        <span>{isAr ? 'التفاصيل' : 'Spec'}</span>
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </section>
        )}
      </main>

      {/* Tool Specification Modal (clearly tied to parent 10-tool Category Bundle) */}
      {selected && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-3xl max-h-[92vh] rounded-2xl border border-indigo-500/35 bg-white dark:bg-[#111827] shadow-2xl flex flex-col overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-4">
              <div>
                <p className="font-mono text-xs text-indigo-600 dark:text-indigo-400">
                  {selected.bundleId} · {selected.productId} · v{selected.version}
                </p>
                <h2 className="font-display text-lg font-bold mt-0.5">
                  {isAr ? selected.nameAr : selected.name}
                </h2>
              </div>
              <button
                type="button"
                aria-label="Close"
                onClick={() => setSelected(null)}
                className="p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4 text-xs">
              <div className="rounded-lg border border-indigo-500/25 bg-indigo-500/5 p-3.5 space-y-1">
                <p className="font-semibold text-indigo-800 dark:text-indigo-200">
                  {isAr ? 'المشكلة التي تحلها الأداة' : 'Problem Statement'}
                </p>
                <p className="text-slate-700 dark:text-slate-300 leading-relaxed">{selected.problemStatement}</p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3.5 space-y-1.5">
                  <p className="font-semibold">{isAr ? 'الاستخدام والجمهور' : 'Usage & Target User'}</p>
                  <p className="text-slate-600 dark:text-slate-400">{selected.usage}</p>
                  <p className="text-slate-500">
                    <strong>{isAr ? 'المستخدم المستهدف:' : 'Target:'}</strong> {selected.targetUser}
                  </p>
                </div>
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3.5 space-y-1.5">
                  <p className="font-semibold">{isAr ? 'إثبات التفرد' : 'Uniqueness Proof'}</p>
                  <p className="text-slate-600 dark:text-slate-400">{selected.uniquenessProof}</p>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3.5 space-y-1.5">
                  <p className="font-semibold flex items-center gap-1.5">
                    <Cpu className="w-3.5 h-3.5 text-indigo-500" />
                    {isAr ? 'الوظائف الأساسية' : 'Core Functions'}
                  </p>
                  <ul className="list-disc ps-4 space-y-1 text-slate-600 dark:text-slate-300">
                    {selected.functions.map((fn) => (
                      <li key={fn}>{fn}</li>
                    ))}
                  </ul>
                </div>
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3.5 space-y-1.5">
                  <p className="font-semibold flex items-center gap-1.5">
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" />
                    {isAr ? 'نتائج الاختبار الصادقة' : 'Test Plan & Honest Results'}
                  </p>
                  <p className="text-slate-600 dark:text-slate-400">{selected.testPlan}</p>
                  <div className="grid grid-cols-2 gap-2 pt-2">
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-slate-500">Unit Tests</span>
                      <TestPill status={selected.testResults.unitTests} />
                    </div>
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-slate-500">Security</span>
                      <TestPill status={selected.testResults.securityScan} />
                    </div>
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-slate-500">Win Package</span>
                      <TestPill status={selected.testResults.windowsPackaging} />
                    </div>
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-slate-500">Whop Sandbox</span>
                      <TestPill status={selected.testResults.sandboxPurchase} />
                    </div>
                  </div>
                </div>
              </div>

              {/* Bundle Purchase Box */}
              <div className="rounded-xl border border-indigo-500/35 bg-indigo-500/[0.06] p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="font-bold text-sm">
                      {isAr
                        ? `ضمن حزمة ${selected.bundleId} — $${selected.priceUsd} USD كل 6 أشهر لجميع الـ 10 أدوات`
                        : `Included in ${selected.bundleId} — $${selected.priceUsd} USD every 6 months for ALL 10 Tools`}
                    </p>
                    <p className="text-[11px] text-slate-500 flex items-center gap-1">
                      <KeyRound className="w-3 h-3" />
                      {isAr
                        ? 'اشتراك مستقل عبر Whop (كل 6 أشهر) · ليس مورد FiveM ولا يقفل الموارد المجانية.'
                        : 'Whop 6-month subscription · Standalone software only (NOT a FiveM resource).'}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {selected.stage === 'wave_1_built' && (
                      <button
                        type="button"
                        onClick={() => {
                          const toRun = selected;
                          setSelected(null);
                          setActiveRunnerTool(toRun);
                        }}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold"
                      >
                        <Play className="w-3.5 h-3.5" />
                        <span>{isAr ? 'تشغيل الأداة الآن' : 'Run Tool Now'}</span>
                      </button>
                    )}
                    {selected.stage === 'wave_1_built' && selected.studioSectionLink && (
                      onNavigateStudioSection ? (
                        <button
                          type="button"
                          onClick={() => openStudioLink(selected.studioSectionLink)}
                          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 font-medium"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          <span>{isAr ? 'جرّب في Studio' : 'Try in Studio'}</span>
                        </button>
                      ) : (
                        <Link
                          href="/fivem-studio"
                          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 font-medium"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          <span>{isAr ? 'افتح في Studio' : 'Open in Studio'}</span>
                        </Link>
                      )
                    )}
                    <button
                      type="button"
                      disabled={checkoutBusyId === selected.bundleId || selected.stage !== 'wave_1_built' || !selected.whopProductMapping}
                      onClick={() => void handleBundleCheckout(selected.bundleId, 'modal')}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white font-medium"
                    >
                      <ShoppingCart className="w-3.5 h-3.5" />
                      <span>
                        {selected.stage !== 'wave_1_built'
                          ? isAr
                            ? 'قيد التخطيط'
                            : 'Planned'
                          : !selected.whopProductMapping
                          ? isAr
                            ? 'بانتظار ربط Whop'
                            : 'Whop Mapping Pending'
                          : checkoutBusyId === selected.bundleId
                          ? isAr
                            ? 'جارٍ التحقق...'
                            : 'Checking Whop...'
                          : isAr
                          ? `اشتراك الحزمة ($${selected.priceUsd} / 6 أشهر)`
                          : `Subscribe ($${selected.priceUsd} / 6 mo)`}
                      </span>
                    </button>
                  </div>
                </div>

                {modalCheckoutMessage && (
                  <div
                    className={`rounded-lg px-3 py-2 border flex flex-wrap items-center justify-between gap-2 ${
                      modalCheckoutMessage.tone === 'success'
                        ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200'
                        : modalCheckoutMessage.tone === 'warning'
                        ? 'border-amber-500/35 bg-amber-500/10 text-amber-800 dark:text-amber-200'
                        : 'border-rose-500/35 bg-rose-500/10 text-rose-700 dark:text-rose-300'
                    }`}
                  >
                    <span>{modalCheckoutMessage.text}</span>
                    {modalCheckoutMessage.url && (
                      <a
                        href={modalCheckoutMessage.url}
                        className="inline-flex items-center gap-1 underline font-semibold shrink-0"
                      >
                        {isAr ? 'فتح Whop Checkout' : 'Open Whop Checkout'}
                      </a>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {activeRunnerTool && (
        <DevToolRunnerModal
          key={activeRunnerTool.productId}
          tool={activeRunnerTool}
          isAr={isAr}
          onClose={() => setActiveRunnerTool(null)}
        />
      )}
    </div>
  );
}
