'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  CheckCircle2,
  Clock,
  Code2,
  FileCode2,
  Filter,
  PackageOpen,
  Search,
  ShieldCheck,
  Terminal,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import type {
  CollectionCategoryCode,
  ResourceCollectionItem,
  StudioProjectFile,
  VerificationStatus,
} from '../../lib/fivem-studio/types';

interface CollectionResponse {
  summary: {
    total: number;
    built: number;
    concepts: number;
    byCategory: Record<string, { label: string; labelAr: string; total: number; built: number }>;
  };
  categories: Record<CollectionCategoryCode, { en: string; ar: string; wave: number }>;
  items: ResourceCollectionItem[];
}

const SQ_BRIDGE_ITEM: ResourceCollectionItem = {
  id: 'SQ-BR01',
  slug: 'sq_bridge',
  code: 'SQ-BR01',
  name: 'SIDEQUEST FiveM Bridge (Read-Only)',
  nameAr: 'جسر SIDEQUEST المفتوح المصدر لـ FiveM',
  category: 'A',
  categoryLabel: 'Core Diagnostics & Operations',
  categoryLabelAr: 'التشخيص الأساسي والعمليات',
  summary:
    'Free open-source (MIT) read-only FXServer resource for heartbeat, server identity, basic health, resource metadata, and ACE-guarded diagnostics. Zero secrets, zero remote commands, zero Whop license locks.',
  summaryAr:
    'مورد FXServer مجاني ومفتوح المصدر (MIT) للقراءة فقط: نبض الحالة، هوية السيرفر، الصحة الأساسية، بيانات الموارد وتشخيصات محمية بـ ACE. بدون أسرار أو أوامر عن بُعد أو أقفال ترخيص.',
  priceUsd: 0,
  pricingModel: 'free_open_source',
  purchaseChannel: 'direct_open_source',
  deliveryMethod: 'open_source_mit',
  stage: 'wave_1_built',
  wave: 1,
  frameworks: ['Standalone', 'QBCore', 'Qbox', 'ESX'],
  dependencies: [],
  features: [
    'Read-only heartbeat snapshot & uptime counter',
    'Server identity (sv_hostname, maxClients, gameBuild)',
    'Non-secret resource metadata inventory',
    'ACE-guarded sq_bridge_status console command',
  ],
  securityHighlights: [
    'MIT License — 100% open-source, readable Lua 5.4',
    'Zero API keys, zero remote commands, zero remote code loading',
    'Zero Whop license dependency — runs forever standalone',
  ],
  escrowEligible: false,
  escrowNotes: 'Open-source MIT resource — intentionally unencrypted and zero obfuscation.',
  tebexProductUrl: null,
  verification: {
    staticAnalysis: 'PASS',
    securityAudit: 'PASS',
    fxServerBoot: 'NOT TESTED',
    inGameTest: 'NOT TESTED',
    escrowPackaging: 'NOT TESTED',
    tebexListing: 'NOT TESTED',
  },
  changelog: [
    {
      version: '1.0.0',
      date: '2026-12-22',
      notes: 'Initial MIT open-source release of sq_bridge (read-only heartbeat, identity, health, metadata).',
    },
  ],
  repoPackagePath: 'packages/sidequest-resources/sq_bridge',
  supportChannel: 'Open-Source Documentation & Support',
};

function StatusBadge({ status }: { status: VerificationStatus }) {
  const styles: Record<VerificationStatus, string> = {
    PASS: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
    FAIL: 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30',
    BLOCKED: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30',
    'NOT TESTED': 'bg-slate-500/10 text-slate-600 dark:text-slate-400 border-slate-300 dark:border-slate-700',
    'NEEDS REVIEW': 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/30',
  };
  return (
    <span className={`inline-flex items-center px-2 py-0.5 text-[11px] font-mono rounded border ${styles[status]}`}>
      {status}
    </span>
  );
}

export function FreeResourcesView({ embedded = false }: { embedded?: boolean }) {
  const { locale } = useAuth();
  const isAr = locale === 'ar';

  const [data, setData] = useState<CollectionResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [category, setCategory] = useState('ALL');
  const [stageFilter, setStageFilter] = useState('ALL');
  const [search, setSearch] = useState('');

  const [selected, setSelected] = useState<ResourceCollectionItem | null>(null);
  const [detailFiles, setDetailFiles] = useState<StudioProjectFile[]>([]);
  const [activeFilePath, setActiveFilePath] = useState<string | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  useEffect(() => {
    let active = true;
    fetch('/api/fivem-studio/collection')
      .then(async (res) => {
        if (!res.ok) throw new Error('Failed to load free FiveM resources');
        return (await res.json()) as CollectionResponse;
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

  const allItems = useMemo(() => {
    if (!data) return [];
    return [SQ_BRIDGE_ITEM, ...data.items];
  }, [data]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allItems.filter((item) => {
      if (category !== 'ALL' && item.category !== category) return false;
      if (stageFilter !== 'ALL' && item.stage !== stageFilter) return false;
      if (q) {
        return (
          item.name.toLowerCase().includes(q) ||
          item.nameAr.toLowerCase().includes(q) ||
          item.code.toLowerCase().includes(q) ||
          item.slug.toLowerCase().includes(q) ||
          item.summary.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [allItems, category, stageFilter, search]);

  const openDetail = async (item: ResourceCollectionItem) => {
    setSelected(item);
    setDetailFiles([]);
    setActiveFilePath(null);
    if (item.stage !== 'wave_1_built') return;

    setLoadingDetail(true);
    try {
      const res =
        item.slug === 'sq_bridge'
          ? await fetch('/api/fivem-studio/analyze', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ wave1Slug: 'sq_bridge' }),
            })
          : await fetch(`/api/fivem-studio/collection?slug=${encodeURIComponent(item.slug)}&includeFiles=1`);

      if (res.ok && item.slug !== 'sq_bridge') {
        const json = (await res.json()) as { files?: StudioProjectFile[] };
        const files = json.files || [];
        setDetailFiles(files);
        if (files.length > 0) setActiveFilePath(files[0].path);
      } else if (res.ok && item.slug === 'sq_bridge') {
        const json = (await res.json()) as { filesAnalyzed?: Array<{ path: string; sizeBytes: number }> };
        setDetailFiles(
          (json.filesAnalyzed || []).map((f) => ({
            path: f.path,
            sizeBytes: f.sizeBytes,
            content: `Open-source MIT file (${f.sizeBytes} bytes) located at packages/sidequest-resources/sq_bridge/${f.path}`,
          }))
        );
        if (json.filesAnalyzed?.[0]) setActiveFilePath(json.filesAnalyzed[0].path);
      }
    } finally {
      setLoadingDetail(false);
    }
  };

  const builtCount = allItems.filter((i) => i.stage === 'wave_1_built').length;
  const activeFile = detailFiles.find((f) => f.path === activeFilePath) || null;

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
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>FiveM Studio</span>
              </Link>
              <h1 className="font-display text-sm sm:text-base font-bold truncate">
                {isAr ? 'مجموعة موارد FiveM المجانية (MIT)' : 'Free Open-Source FiveM Resource Collection'}
              </h1>
            </div>
            <Link
              href="/developer-products"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-indigo-500/35 bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 text-xs font-medium"
            >
              <span>{isAr ? 'حزم أدوات المطورين ($100 / 6 أشهر)' : 'Tool Bundles ($100 / 6 mo · 10 tools) →'}</span>
            </Link>
          </div>
        </header>
      )}

      <main className={embedded ? 'space-y-6' : 'max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-6'}>
        {/* Distinct Emerald Free & Open-Source Banner */}
        <section className="rounded-xl border border-emerald-500/35 bg-gradient-to-br from-emerald-500/[0.08] via-white to-slate-50 dark:from-emerald-500/15 dark:via-[#111827] dark:to-[#0B0F17] p-5 space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
            <div className="space-y-2 max-w-3xl">
              <div className="flex flex-wrap items-center gap-2">
                <PackageOpen className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                <span className="font-mono text-[11px] uppercase tracking-wider px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30">
                  {isAr ? 'خط المنتج الأول · مجاني ومفتوح المصدر (MIT)' : 'Product Line 1 · FREE & Open Source (MIT)'}
                </span>
              </div>
              <h2 className="font-display text-lg sm:text-xl font-bold">
                {isAr
                  ? 'موارد FXServer مجانية بدون أقفال Whop أو تشفير أو تحميل عن بُعد'
                  : 'Installable FXServer Resources — $0 · Zero Whop Locks · Zero Obfuscation'}
              </h2>
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                {isAr
                  ? 'كل مورد في هذا الخط مجاني ومفتوح المصدر للاستخدام داخل FXServer مباشرة، بما في ذلك جسر sq_bridge الجديد. لا يحتاج أي Whop License ولا يحتوي Obfuscation أو Remote Code Loading، ولا يتوقف أبداً إذا ألغيت أداة من Developer Products.'
                  : 'Every resource in this collection is free and open-source (MIT) for FXServer — including the read-only sq_bridge resource. Zero Whop licenses, zero obfuscation, zero remote code loading, and strictly independent from paid Developer Products.'}
              </p>
            </div>
            {data && (
              <div className="grid grid-cols-3 gap-3 shrink-0">
                <div className="rounded-lg border border-emerald-500/25 bg-white/70 dark:bg-[#0B0F17]/70 px-4 py-2.5 text-center">
                  <p className="font-mono text-xl font-bold">{allItems.length}</p>
                  <p className="text-[11px] text-slate-500">{isAr ? 'الخطة الكلية' : 'Total Plan'}</p>
                </div>
                <div className="rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-4 py-2.5 text-center">
                  <p className="font-mono text-xl font-bold text-emerald-600 dark:text-emerald-400">{builtCount}</p>
                  <p className="text-[11px] text-emerald-700 dark:text-emerald-300">{isAr ? 'مبني فعلياً' : 'Built Source'}</p>
                </div>
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white/70 dark:bg-[#0B0F17]/70 px-4 py-2.5 text-center">
                  <p className="font-mono text-xl font-bold text-emerald-600 dark:text-emerald-400">$0</p>
                  <p className="text-[11px] text-slate-500">MIT Free</p>
                </div>
              </div>
            )}
          </div>
        </section>

        {/* Filters */}
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 space-y-3">
          <div className="flex flex-col md:flex-row gap-3">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={isAr ? 'ابحث باسم المورد أو الكود...' : 'Search by sq_bridge, SQ-A01, name, or summary...'}
                className="w-full ps-9 pe-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17]"
              />
            </div>
            <select
              value={stageFilter}
              onChange={(e) => setStageFilter(e.target.value)}
              className="px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17]"
            >
              <option value="ALL">{isAr ? 'كل المراحل' : 'All Stages'}</option>
              <option value="wave_1_built">{isAr ? 'مبني فعلياً (4)' : 'Built Source (4)'}</option>
              <option value="concept_researched">{isAr ? 'مخطط / قيد الإنتاج' : 'Planned Blueprints'}</option>
            </select>
          </div>
          {data && (
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
              <Filter className="w-3.5 h-3.5 text-slate-400 shrink-0 me-1" />
              <button
                type="button"
                onClick={() => setCategory('ALL')}
                className={`px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap border ${
                  category === 'ALL'
                    ? 'bg-emerald-600 text-white border-emerald-600'
                    : 'border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                All ({allItems.length})
              </button>
              {Object.entries(data.categories).map(([code, meta]) => (
                <button
                  key={code}
                  type="button"
                  onClick={() => setCategory(code)}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap border ${
                    category === code
                      ? 'bg-emerald-600 text-white border-emerald-600'
                      : 'border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  {code}: {isAr ? meta.ar : meta.en}
                </button>
              ))}
            </div>
          )}
        </section>

        {loading && <div className="py-12 text-center text-sm text-slate-500">Loading free FiveM resources...</div>}
        {error && <div className="p-4 rounded-xl border border-rose-500/30 bg-rose-500/10 text-sm text-rose-500">{error}</div>}

        {!loading && !error && (
          <section className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {filtered.map((item) => {
              const isBuilt = item.stage === 'wave_1_built';
              return (
                <div
                  key={item.id}
                  className={`rounded-xl border p-4 flex flex-col justify-between gap-4 ${
                    isBuilt
                      ? 'border-emerald-500/45 bg-emerald-500/[0.04] dark:bg-[#111827]'
                      : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827]'
                  }`}
                >
                  <div className="space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <span className="font-mono text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                        {item.code} · Wave {item.wave}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium border ${
                          isBuilt
                            ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                            : 'border-slate-300 dark:border-slate-700 text-slate-500'
                        }`}
                      >
                        {isBuilt ? <CheckCircle2 className="w-3 h-3" /> : <Clock className="w-3 h-3" />}
                        {isBuilt ? (isAr ? 'مبني · مفتوح' : 'Built · MIT') : isAr ? 'مخطط' : 'Blueprint'}
                      </span>
                    </div>
                    <div>
                      <h3 className="font-display text-sm font-bold">{isAr ? item.nameAr : item.name}</h3>
                      <p className="text-[11px] font-mono text-slate-500">{item.slug}</p>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-400 line-clamp-3 leading-relaxed">
                      {isAr ? item.summaryAr : item.summary}
                    </p>
                  </div>

                  <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                    <div className="text-xs font-mono text-emerald-600 dark:text-emerald-400 font-bold">
                      FREE · MIT · No Lock
                    </div>
                    <button
                      type="button"
                      onClick={() => void openDetail(item)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium"
                    >
                      <Code2 className="w-3.5 h-3.5" />
                      <span>{isAr ? 'التفاصيل والمصدر' : 'Inspect'}</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </section>
        )}
      </main>

      {selected && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-4xl max-h-[90vh] rounded-2xl border border-emerald-500/35 bg-white dark:bg-[#111827] shadow-2xl flex flex-col overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-4">
              <div>
                <p className="font-mono text-xs text-emerald-600 dark:text-emerald-400">
                  {selected.code} · FREE Open-Source FiveM Resource (MIT)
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
              <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
                {isAr ? selected.summaryAr : selected.summary}
              </p>

              <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-2.5">
                <h3 className="font-display text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-emerald-500" />
                  Honest Verification Matrix
                </h3>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div><p className="text-slate-500 mb-1">Static Analysis</p><StatusBadge status={selected.verification.staticAnalysis} /></div>
                  <div><p className="text-slate-500 mb-1">Security Audit</p><StatusBadge status={selected.verification.securityAudit} /></div>
                  <div><p className="text-slate-500 mb-1">FXServer Boot</p><StatusBadge status={selected.verification.fxServerBoot} /></div>
                  <div><p className="text-slate-500 mb-1">In-Game Test</p><StatusBadge status={selected.verification.inGameTest} /></div>
                </div>
              </div>

              <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/5 p-3.5 text-emerald-900 dark:text-emerald-100 space-y-1">
                <p><strong>No Whop License Required:</strong> This free resource runs forever with zero subscription or key locks.</p>
                <p><strong>No Obfuscation / No Remote Code Loading:</strong> Readable Lua 5.4 source code only.</p>
              </div>

              {selected.stage === 'wave_1_built' && (
                <div className="rounded-xl border border-slate-800 bg-slate-950 text-slate-100 overflow-hidden">
                  <div className="px-4 py-2.5 border-b border-slate-800 flex items-center justify-between">
                    <span className="font-mono flex items-center gap-1.5 text-emerald-400">
                      <Terminal className="w-3.5 h-3.5" />
                      {selected.repoPackagePath}
                    </span>
                    <span className="text-slate-400">{loadingDetail ? 'Loading…' : `${detailFiles.length} files`}</span>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-4 min-h-[200px]">
                    <div className="border-e border-slate-800 p-2 space-y-1">
                      {detailFiles.map((f) => (
                        <button
                          key={f.path}
                          type="button"
                          onClick={() => setActiveFilePath(f.path)}
                          className={`w-full text-start px-2.5 py-1.5 rounded font-mono flex items-center gap-1.5 ${
                            activeFilePath === f.path ? 'bg-emerald-600/30 text-emerald-300' : 'text-slate-400 hover:bg-slate-800'
                          }`}
                        >
                          <FileCode2 className="w-3.5 h-3.5 shrink-0" />
                          <span className="truncate">{f.path}</span>
                        </button>
                      ))}
                    </div>
                    <pre className="md:col-span-3 p-3 font-mono overflow-auto max-h-72 whitespace-pre">
                      {activeFile ? activeFile.content : loadingDetail ? 'Loading source...' : 'Select a file.'}
                    </pre>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
