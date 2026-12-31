'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  Bell,
  CheckCircle2,
  Clock,
  Code2,
  ExternalLink,
  FileCode2,
  Filter,
  HelpCircle,
  Lock,
  Package,
  Scale,
  Search,
  ShieldAlert,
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
import type {
  CfxPolicyGateEvaluation,
  CodeProtectionReport,
  CommerceReadinessStatus,
} from '../../lib/commerce/types';

interface CommerceCollectionItem extends ResourceCollectionItem {
  productClass?: string;
  priceMinor?: number;
  currency?: string;
  commerceReadiness?: CommerceReadinessStatus;
  purchaseAllowed?: boolean;
  cfxEntitlementStatus?: string;
}

interface CommerceCollectionResponse {
  summary: {
    total: number;
    built: number;
    concepts: number;
    uniformPriceUsd: number;
    priceMinor: number;
    currency: string;
    directWhopSaleAllowed: boolean;
    commerceStatus: 'BLOCKED_PENDING_CFX_APPROVAL' | 'APPROVED_FOR_SANDBOX_REVIEW';
    byCategory: Record<string, { label: string; labelAr: string; total: number; built: number }>;
  };
  categories: Record<CollectionCategoryCode, { en: string; ar: string; wave: number }>;
  cfxPolicyGate: {
    status: 'BLOCKED_PENDING_CFX_APPROVAL' | 'APPROVED_FOR_SANDBOX_REVIEW';
    directWhopPaymentEnvFlag: boolean;
    nonTebexDistributionEnvFlag: boolean;
    directWhopSaleAllowed: boolean;
    nonTebexEscrowDistributionAllowed: boolean;
    blockingReasons: string[];
    officialPolicySummary: string;
  };
  items: CommerceCollectionItem[];
}

interface CommerceResourceDetailResponse {
  item: CommerceCollectionItem;
  commerceReadiness: CommerceReadinessStatus;
  purchaseAllowed: boolean;
  cfxEntitlementStatus: string;
  cfxPolicyGate: CfxPolicyGateEvaluation;
  protectionReport: CodeProtectionReport | null;
}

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

function ProtectionBadge({ report }: { report: CodeProtectionReport }) {
  const tone =
    report.overallProtectionLevel === 'secret_leak_detected'
      ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30'
      : report.overallProtectionLevel === 'escrow_candidate_partial'
      ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30'
      : 'bg-slate-500/10 text-slate-600 dark:text-slate-400 border-slate-300 dark:border-slate-700';
  return (
    <span className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-mono rounded border ${tone}`}>
      <Lock className="w-3 h-3" />
      {report.badgeLabel}
    </span>
  );
}

export function ResourceCollectionView({ embedded = false }: { embedded?: boolean }) {
  const { locale, authUser, apiFetch } = useAuth();
  const isAr = locale === 'ar';

  const [data, setData] = useState<CommerceCollectionResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [category, setCategory] = useState<string>('ALL');
  const [stageFilter, setStageFilter] = useState<string>('ALL');
  const [frameworkFilter, setFrameworkFilter] = useState<string>('ALL');
  const [search, setSearch] = useState('');

  const [selectedItem, setSelectedItem] = useState<CommerceCollectionItem | null>(null);
  const [detailFiles, setDetailFiles] = useState<StudioProjectFile[]>([]);
  const [activeDetailFile, setActiveDetailFile] = useState<string | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [protectionReport, setProtectionReport] = useState<CodeProtectionReport | null>(null);
  const [detailTab, setDetailTab] = useState<'overview' | 'protection' | 'source' | 'changelog'>('overview');

  const [waitlistEmail, setWaitlistEmail] = useState('');
  const [waitlistSubmitting, setWaitlistSubmitting] = useState(false);
  const [waitlistResult, setWaitlistResult] = useState<{
    tone: 'success' | 'warning' | 'error';
    message: string;
  } | null>(null);

  useEffect(() => {
    let active = true;
    fetch('/api/commerce/resources')
      .then(async (res) => {
        if (!res.ok) throw new Error('Failed to load resource store catalog');
        return (await res.json()) as CommerceCollectionResponse;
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

  const openDetail = async (item: CommerceCollectionItem) => {
    setSelectedItem(item);
    setDetailFiles([]);
    setActiveDetailFile(null);
    setProtectionReport(null);
    setDetailTab('overview');
    setWaitlistResult(null);
    setWaitlistEmail(authUser?.email || '');
    setLoadingDetail(true);

    try {
      const requests: Promise<void>[] = [
        fetch(`/api/commerce/resources?slug=${encodeURIComponent(item.slug)}`)
          .then(async (res) => {
            if (!res.ok) return;
            const json = (await res.json()) as CommerceResourceDetailResponse;
            setProtectionReport(json.protectionReport || null);
          })
          .catch(() => undefined),
      ];

      if (item.stage === 'wave_1_built') {
        requests.push(
          fetch(`/api/fivem-studio/collection?slug=${encodeURIComponent(item.slug)}&includeFiles=1`)
            .then(async (res) => {
              if (!res.ok) return;
              const json = (await res.json()) as { files?: StudioProjectFile[] };
              const files = json.files || [];
              setDetailFiles(files);
              if (files.length > 0) setActiveDetailFile(files[0].path);
            })
            .catch(() => undefined)
        );
      }

      await Promise.all(requests);
    } finally {
      setLoadingDetail(false);
    }
  };

  const handleJoinWaitlist = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedItem) return;
    setWaitlistSubmitting(true);
    setWaitlistResult(null);
    try {
      const res = await apiFetch('/api/commerce/resources/waitlist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          resourceSlug: selectedItem.slug,
          email: waitlistEmail.trim(),
          locale: isAr ? 'ar' : 'en',
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        message?: string;
        error?: string;
        setupRequired?: boolean;
        migration?: string;
      };
      if (res.ok && json.ok) {
        setWaitlistResult({
          tone: 'success',
          message:
            isAr
              ? 'تم تسجيلك في قائمة الانتظار. سيتم إشعارك فقط بعد اكتمال الاعتماد الرسمي للتوزيع.'
              : json.message || 'Joined launch waitlist.',
        });
      } else if (json.setupRequired) {
        setWaitlistResult({
          tone: 'warning',
          message: isAr
            ? `قاعدة بيانات قائمة الانتظار تحتاج تطبيق الترحيل (${json.migration || '0015_fivem_commerce_governance.sql'}). لم يتم حفظ تسجيل وهمي.`
            : json.error || 'Waitlist storage migration has not been applied yet.',
        });
      } else {
        setWaitlistResult({
          tone: 'error',
          message: json.error || (isAr ? 'تعذر تسجيل البريد الإلكتروني.' : 'Unable to join waitlist.'),
        });
      }
    } catch {
      setWaitlistResult({
        tone: 'error',
        message: isAr ? 'خطأ في الاتصال بالخادم.' : 'Network error submitting waitlist signup.',
      });
    } finally {
      setWaitlistSubmitting(false);
    }
  };

  const filtered = useMemo(() => {
    if (!data) return [];
    const q = search.trim().toLowerCase();
    return data.items.filter((item) => {
      if (category !== 'ALL' && item.category !== category) return false;
      if (stageFilter !== 'ALL' && item.stage !== stageFilter) return false;
      if (frameworkFilter !== 'ALL' && !item.frameworks.includes(frameworkFilter as never)) return false;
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
  }, [data, category, stageFilter, frameworkFilter, search]);

  const activeFileObj = detailFiles.find((f) => f.path === activeDetailFile) || null;
  const isBlocked = data?.cfxPolicyGate.status !== 'APPROVED_FOR_SANDBOX_REVIEW';

  return (
    <div
      dir={isAr ? 'rtl' : 'ltr'}
      className={embedded ? 'space-y-6' : 'min-h-screen bg-slate-50 dark:bg-[#0B0F17] text-slate-900 dark:text-slate-100'}
    >
      {!embedded && (
        <header className="sticky top-0 z-30 border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-[#0B0F17]/95 backdrop-blur">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <Link
                href="/fivem-studio"
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>{isAr ? 'FiveM Studio' : 'FiveM Studio'}</span>
              </Link>
              <div className="min-w-0">
                <h1 className="font-display text-sm sm:text-base font-bold truncate">
                  {isAr ? 'متجر موارد SIDEQUEST (واجهة العرض والحوكمة)' : 'SIDEQUEST FiveM Resource Store'}
                </h1>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <Link
                href="/admin/commerce"
                className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <Scale className="w-3.5 h-3.5 text-amber-500" />
                <span>{isAr ? 'حوكمة التجارة' : 'Commerce Governance'}</span>
              </Link>
              <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300 text-xs font-mono">
                <Lock className="w-3.5 h-3.5" />
                <span>$15 USD · {isAr ? 'شراء لمرة واحدة' : 'One-Time'}</span>
              </div>
            </div>
          </div>
        </header>
      )}

      <main className={embedded ? 'space-y-6' : 'max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-6'}>
        {/* Direct Store + Cfx Policy Gate Banner */}
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
            <div className="space-y-2 max-w-3xl">
              <div className="flex flex-wrap items-center gap-2">
                <Package className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                <h2 className="font-display text-lg font-bold">
                  {isAr
                    ? 'متجر SIDEQUEST الداخلي لموارد FiveM — السعر الموحد $15 USD'
                    : 'SIDEQUEST Internal Resource Store — Uniform $15 USD One-Time Purchase'}
                </h2>
              </div>
              <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                {isAr
                  ? 'تُعرض موارد FiveM الأصلية داخل SIDEQUEST مع التوثيق وتقارير الاختبار وحالة حماية الملفات ومكتبة العميل والدعم. البيع المباشر عبر Whop وتوزيع Cfx Asset Escrow خارج Tebex مقفلان تقنياً وقانونياً (BLOCKED_PENDING_CFX_APPROVAL) إلى أن تصدر موافقة كتابية رسمية من Cfx.re / Rockstar تغطي كلاً منهما بشكل مستقل.'
                  : 'SIDEQUEST serves as the storefront, documentation hub, customer library, and support portal for original FiveM resources. Direct Whop checkout and non-Tebex Cfx Asset Escrow distribution remain hard-blocked (BLOCKED_PENDING_CFX_APPROVAL) until written Cfx.re / Rockstar approval covers both gates independently.'}
              </p>
            </div>
            {data && (
              <div className="grid grid-cols-3 gap-3 shrink-0">
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 px-4 py-2.5 text-center">
                  <p className="font-mono text-xl font-bold text-slate-900 dark:text-white">{data.summary.total}</p>
                  <p className="text-[11px] text-slate-500">{isAr ? 'الكتالوج الكلي' : 'Catalog Total'}</p>
                </div>
                <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/5 px-4 py-2.5 text-center">
                  <p className="font-mono text-xl font-bold text-emerald-600 dark:text-emerald-400">{data.summary.built}</p>
                  <p className="text-[11px] text-emerald-700 dark:text-emerald-300">{isAr ? 'مبني (Wave 1 — غير مختبر على FXServer)' : 'Built (Wave 1 — FXServer NOT TESTED)'}</p>
                </div>
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 px-4 py-2.5 text-center">
                  <p className="font-mono text-xl font-bold text-sky-600 dark:text-sky-400">{data.summary.concepts}</p>
                  <p className="text-[11px] text-slate-500">{isAr ? 'مفاهيم فقط (غير متاحة للشراء)' : 'Concepts Only (Not For Sale)'}</p>
                </div>
              </div>
            )}
          </div>

          {data && isBlocked && (
            <div className="rounded-lg border border-amber-500/35 bg-amber-500/10 p-3.5 text-xs space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono font-bold text-amber-800 dark:text-amber-200 flex items-center gap-1.5">
                  <ShieldAlert className="w-4 h-4" />
                  STATUS: {data.cfxPolicyGate.status}
                </span>
                <div className="flex flex-wrap gap-2 font-mono text-[11px]">
                  <span className="px-2 py-0.5 rounded border border-amber-500/30 bg-white/60 dark:bg-[#0B0F17]/60 text-amber-800 dark:text-amber-200">
                    Whop Payment Gate: {data.cfxPolicyGate.directWhopSaleAllowed ? 'OPEN' : 'BLOCKED'}
                  </span>
                  <span className="px-2 py-0.5 rounded border border-amber-500/30 bg-white/60 dark:bg-[#0B0F17]/60 text-amber-800 dark:text-amber-200">
                    Non-Tebex Escrow Gate: {data.cfxPolicyGate.nonTebexEscrowDistributionAllowed ? 'OPEN' : 'BLOCKED'}
                  </span>
                </div>
              </div>
              <p className="text-amber-900/90 dark:text-amber-100/90">
                {data.cfxPolicyGate.officialPolicySummary}
              </p>
              <p className="text-[11px] text-amber-800/80 dark:text-amber-200/80">
                {isAr
                  ? 'لا يؤثر هذا الحظر على اشتراكات SIDEQUEST SaaS الحالية عبر Whop، فهي منفصلة بالكامل عن مشتريات موارد FiveM ولا تمنح Cfx Asset Entitlements.'
                  : 'Existing SIDEQUEST SaaS subscriptions via Whop remain completely separate and unaffected. SaaS subscriptions never grant FiveM Cfx Asset Entitlements.'}
              </p>
            </div>
          )}
        </section>

        {/* Filters */}
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 space-y-4">
          <div className="flex flex-col md:flex-row gap-3">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={isAr ? 'ابحث بالكود أو الاسم أو الوصف...' : 'Search by code (SQ-A01), name, slug, or description...'}
                className="w-full ps-9 pe-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17] focus:outline-none"
              />
            </div>
            <div className="flex flex-wrap gap-2">
              <select
                value={stageFilter}
                onChange={(e) => setStageFilter(e.target.value)}
                className="px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17]"
              >
                <option value="ALL">{isAr ? 'كل المراحل' : 'All Stages'}</option>
                <option value="wave_1_built">{isAr ? 'مبني فعلياً (Wave 1)' : 'Built (Wave 1 Only)'}</option>
                <option value="concept_researched">{isAr ? 'مفهوم مدروس فقط' : 'Researched Concepts'}</option>
              </select>
              <select
                value={frameworkFilter}
                onChange={(e) => setFrameworkFilter(e.target.value)}
                className="px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17]"
              >
                <option value="ALL">{isAr ? 'كل الأطر' : 'All Frameworks'}</option>
                <option value="Standalone">Standalone</option>
                <option value="QBCore">QBCore</option>
                <option value="Qbox">Qbox</option>
                <option value="ESX">ESX</option>
              </select>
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
                    ? 'bg-blue-600 text-white border-blue-600'
                    : 'border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                {isAr ? `الكل (${data.summary.total})` : `All (${data.summary.total})`}
              </button>
              {Object.entries(data.categories).map(([code, meta]) => (
                <button
                  key={code}
                  type="button"
                  onClick={() => setCategory(code)}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap border ${
                    category === code
                      ? 'bg-blue-600 text-white border-blue-600'
                      : 'border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  {code}: {isAr ? meta.ar : meta.en}
                </button>
              ))}
            </div>
          )}
        </section>

        {loading && (
          <div className="py-12 text-center text-sm text-slate-500">
            {isAr ? 'جاري تحميل متجر الموارد...' : 'Loading SIDEQUEST Resource Store...'}
          </div>
        )}

        {error && (
          <div className="p-4 rounded-xl border border-rose-500/30 bg-rose-500/10 text-sm text-rose-700 dark:text-rose-300">
            {error}
          </div>
        )}

        {!loading && !error && (
          <section className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {filtered.map((item) => {
              const isBuilt = item.stage === 'wave_1_built';
              return (
                <div
                  key={item.id}
                  className={`rounded-xl border p-4 flex flex-col justify-between gap-4 transition-colors ${
                    isBuilt
                      ? 'border-emerald-500/40 bg-emerald-500/[0.04] dark:bg-[#111827]'
                      : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827]'
                  }`}
                >
                  <div className="space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <span className="font-mono text-xs text-blue-600 dark:text-blue-400 font-semibold">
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
                        {isBuilt ? (isAr ? 'مبني فعلياً' : 'Built Source') : isAr ? 'قيد التطوير' : 'Concept'}
                      </span>
                    </div>
                    <div>
                      <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                        {isAr ? item.nameAr : item.name}
                      </h3>
                      <p className="text-[11px] font-mono text-slate-500">{item.slug}</p>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-400 line-clamp-3 leading-relaxed">
                      {isAr ? item.summaryAr : item.summary}
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {item.frameworks.map((fw) => (
                        <span
                          key={fw}
                          className="px-2 py-0.5 text-[10px] font-mono rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300"
                        >
                          {fw}
                        </span>
                      ))}
                    </div>
                    <div className="pt-1 flex flex-wrap gap-1.5 text-[10px] font-mono">
                      <span className="px-1.5 py-0.5 rounded border border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300">
                        {isBuilt ? 'BLOCKED_PENDING_CFX_APPROVAL' : 'DEVELOPMENT'}
                      </span>
                    </div>
                  </div>

                  <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                    <div className="text-xs">
                      <span className="font-mono font-bold text-slate-900 dark:text-white">$15 USD</span>
                      <span className="text-slate-500 ms-1.5">{isAr ? 'دفعة واحدة' : 'One-Time'}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => openDetail(item)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-blue-600 hover:bg-slate-800 dark:hover:bg-blue-500 text-white text-xs font-medium"
                    >
                      <Code2 className="w-3.5 h-3.5" />
                      <span>{isAr ? 'عرض وقائمة الانتظار' : 'Inspect & Waitlist'}</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </section>
        )}

        {!loading && filtered.length === 0 && (
          <div className="py-12 text-center rounded-xl border border-dashed border-slate-300 dark:border-slate-700 text-sm text-slate-500">
            {isAr ? 'لا توجد إضافات مطابقة للفلاتر الحالية.' : 'No resources match your current filters.'}
          </div>
        )}
      </main>

      {/* Product Detail Modal */}
      {selectedItem && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-4xl max-h-[92vh] rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] shadow-2xl flex flex-col overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-4">
              <div className="space-y-1">
                <p className="font-mono text-xs text-blue-600 dark:text-blue-400">
                  {selectedItem.code} · {isAr ? selectedItem.categoryLabelAr : selectedItem.categoryLabel} · Wave {selectedItem.wave}
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                    {isAr ? selectedItem.nameAr : selectedItem.name}
                  </h2>
                  {protectionReport && <ProtectionBadge report={protectionReport} />}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedItem(null)}
                aria-label="Close"
                className="p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Modal Tabs */}
            <div className="px-5 border-b border-slate-200 dark:border-slate-800 flex gap-1 overflow-x-auto bg-slate-50/70 dark:bg-[#0B0F17]/50">
              {(
                [
                  { id: 'overview' as const, label: isAr ? 'نظرة عامة والتحقق' : 'Overview & Tests' },
                  { id: 'protection' as const, label: isAr ? 'حماية الكود و Escrow' : 'Code Protection & Escrow' },
                  ...(selectedItem.stage === 'wave_1_built'
                    ? [{ id: 'source' as const, label: isAr ? 'ملفات المصدر' : 'Source Files' }]
                    : []),
                  { id: 'changelog' as const, label: isAr ? 'التغييرات والدعم' : 'Changelog & Support' },
                ]
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setDetailTab(tab.id)}
                  className={`px-3 py-2.5 text-xs font-medium border-b-2 whitespace-nowrap ${
                    detailTab === tab.id
                      ? 'border-blue-600 text-blue-600 dark:text-blue-400'
                      : 'border-transparent text-slate-500 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="p-5 overflow-y-auto space-y-5 text-sm">
              {detailTab === 'overview' && (
                <>
                  <p className="text-slate-700 dark:text-slate-300 leading-relaxed">
                    {isAr ? selectedItem.summaryAr : selectedItem.summary}
                  </p>

                  {/* Verification Matrix */}
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
                    <h3 className="font-display text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                      <ShieldCheck className="w-4 h-4 text-emerald-500" />
                      {isAr ? 'مصفوفة التحقق الصادقة' : 'Honest Verification Matrix'}
                    </h3>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
                      <div className="space-y-1">
                        <p className="text-slate-500">Static Analysis</p>
                        <StatusBadge status={selectedItem.verification.staticAnalysis} />
                      </div>
                      <div className="space-y-1">
                        <p className="text-slate-500">Security Audit</p>
                        <StatusBadge status={selectedItem.verification.securityAudit} />
                      </div>
                      <div className="space-y-1">
                        <p className="text-slate-500">FXServer Boot</p>
                        <StatusBadge status={selectedItem.verification.fxServerBoot} />
                      </div>
                      <div className="space-y-1">
                        <p className="text-slate-500">In-Game Test</p>
                        <StatusBadge status={selectedItem.verification.inGameTest} />
                      </div>
                      <div className="space-y-1">
                        <p className="text-slate-500">Cfx Asset Escrow</p>
                        <StatusBadge status={selectedItem.verification.escrowPackaging} />
                      </div>
                      <div className="space-y-1">
                        <p className="text-slate-500">Commercial Release</p>
                        <StatusBadge status="BLOCKED" />
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-2">
                      <h4 className="font-display text-xs font-bold uppercase tracking-wider text-slate-500">
                        {isAr ? 'المميزات والتوافق' : 'Features & Compatibility'}
                      </h4>
                      <ul className="space-y-1.5 text-xs text-slate-700 dark:text-slate-300 list-disc ps-4">
                        {selectedItem.features.map((f) => (
                          <li key={f}>{f}</li>
                        ))}
                      </ul>
                      <div className="pt-2 flex flex-wrap gap-1.5">
                        {selectedItem.frameworks.map((fw) => (
                          <span
                            key={fw}
                            className="px-2 py-0.5 text-[10px] font-mono rounded bg-slate-100 dark:bg-slate-800"
                          >
                            {fw}
                          </span>
                        ))}
                      </div>
                    </div>
                    <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-2">
                      <h4 className="font-display text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                        <ShieldAlert className="w-3.5 h-3.5 text-amber-500" />
                        {isAr ? 'ملاحظات الأمان' : 'Security Highlights'}
                      </h4>
                      <ul className="space-y-1.5 text-xs text-slate-700 dark:text-slate-300 list-disc ps-4">
                        {selectedItem.securityHighlights.map((s) => (
                          <li key={s}>{s}</li>
                        ))}
                      </ul>
                    </div>
                  </div>
                </>
              )}

              {detailTab === 'protection' && (
                <div className="space-y-4">
                  {loadingDetail && (
                    <p className="text-xs text-slate-500">{isAr ? 'جاري فحص ملفات الحماية...' : 'Analyzing protection boundaries...'}</p>
                  )}
                  {!loadingDetail && !protectionReport && (
                    <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 p-4 text-xs text-slate-500 space-y-1.5">
                      <p className="font-semibold text-slate-700 dark:text-slate-300">
                        {isAr ? 'هذا المفهوم غير مبني برمجياً بعد' : 'Source not built yet'}
                      </p>
                      <p>
                        {isAr
                          ? 'عند بناء الكود سيتم تصنيف كل ملف تلقائياً بين الملفات المؤهلة لـ Cfx Asset Escrow (Lua 5.4 / YFT / YDD / YDR) وملفات NUI والإعدادات غير المشفرة.'
                          : 'Once built, every file is classified honestly between Cfx Asset Escrow eligible files (Lua 5.4, YFT, YDD, YDR) and unencrypted NUI/config/docs files.'}
                      </p>
                    </div>
                  )}
                  {protectionReport && (
                    <>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                        <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-3">
                          <p className="font-mono text-lg font-bold text-emerald-600 dark:text-emerald-400">
                            {protectionReport.escrowEligibleCount}
                          </p>
                          <p className="text-[11px] text-slate-500">Escrow Eligible</p>
                        </div>
                        <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                          <p className="font-mono text-lg font-bold">{protectionReport.ignoredEditableCount}</p>
                          <p className="text-[11px] text-slate-500">escrow_ignore</p>
                        </div>
                        <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-3">
                          <p className="font-mono text-lg font-bold text-amber-600 dark:text-amber-400">
                            {protectionReport.nuiUnencryptedCount}
                          </p>
                          <p className="text-[11px] text-slate-500">Unencrypted NUI</p>
                        </div>
                        <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                          <p
                            className={`font-mono text-lg font-bold ${
                              protectionReport.secretFindings.length > 0 ? 'text-rose-500' : 'text-emerald-500'
                            }`}
                          >
                            {protectionReport.secretFindings.length}
                          </p>
                          <p className="text-[11px] text-slate-500">Secret Leaks</p>
                        </div>
                      </div>

                      <div className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
                        <table className="w-full text-xs">
                          <thead className="bg-slate-50 dark:bg-[#0B0F17] text-slate-500">
                            <tr>
                              <th className="text-start px-3 py-2 font-medium">File</th>
                              <th className="text-start px-3 py-2 font-medium">Classification</th>
                              <th className="text-start px-3 py-2 font-medium">Escrow?</th>
                              <th className="text-start px-3 py-2 font-medium hidden sm:table-cell">Note</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                            {protectionReport.files.map((f) => (
                              <tr key={f.path}>
                                <td className="px-3 py-2 font-mono">{f.path}</td>
                                <td className="px-3 py-2 font-mono text-[11px]">{f.classification}</td>
                                <td className="px-3 py-2">
                                  <span
                                    className={`px-1.5 py-0.5 rounded font-mono text-[10px] ${
                                      f.entersAssetEscrow
                                        ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                        : 'bg-slate-500/10 text-slate-600 dark:text-slate-400'
                                    }`}
                                  >
                                    {f.entersAssetEscrow ? 'ELIGIBLE' : 'UNENCRYPTED'}
                                  </span>
                                </td>
                                <td className="px-3 py-2 text-slate-500 hidden sm:table-cell">{f.reason}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>

                      <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-3.5 text-xs space-y-1.5 text-amber-900 dark:text-amber-100">
                        {protectionReport.notes.map((n) => (
                          <p key={n}>• {n}</p>
                        ))}
                        <p className="pt-1 border-t border-amber-500/20">
                          <strong>Legacy GTA V:</strong> {protectionReport.legacySupportNote}
                        </p>
                        <p>
                          <strong>Enhanced GTA V:</strong> {protectionReport.enhancedSupportNote}
                        </p>
                      </div>
                    </>
                  )}
                </div>
              )}

              {detailTab === 'source' && selectedItem.stage === 'wave_1_built' && (
                <div className="rounded-xl border border-emerald-500/30 bg-slate-950 text-slate-100 overflow-hidden">
                  <div className="px-4 py-2.5 border-b border-slate-800 flex items-center justify-between text-xs">
                    <span className="font-mono flex items-center gap-1.5 text-emerald-400">
                      <Terminal className="w-3.5 h-3.5" />
                      {selectedItem.repoPackagePath}
                    </span>
                    <span className="text-slate-400">
                      {loadingDetail ? 'Loading files…' : `${detailFiles.length} real files`}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-4 min-h-[260px]">
                    <div className="border-e border-slate-800 p-2 space-y-1">
                      {detailFiles.map((f) => (
                        <button
                          key={f.path}
                          type="button"
                          onClick={() => setActiveDetailFile(f.path)}
                          className={`w-full text-start px-2.5 py-1.5 rounded text-xs font-mono flex items-center gap-1.5 ${
                            activeDetailFile === f.path
                              ? 'bg-blue-600/30 text-blue-300'
                              : 'text-slate-400 hover:bg-slate-800'
                          }`}
                        >
                          <FileCode2 className="w-3.5 h-3.5 shrink-0" />
                          <span className="truncate">{f.path}</span>
                        </button>
                      ))}
                    </div>
                    <pre className="md:col-span-3 p-3 text-xs font-mono overflow-auto max-h-80 leading-relaxed whitespace-pre">
                      {activeFileObj
                        ? activeFileObj.content
                        : loadingDetail
                        ? 'Loading source...'
                        : 'Select a file to view source.'}
                    </pre>
                  </div>
                </div>
              )}

              {detailTab === 'changelog' && (
                <div className="space-y-4">
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-2.5">
                    <h4 className="font-display text-xs font-bold uppercase tracking-wider text-slate-500">
                      {isAr ? 'سجل الإصدارات' : 'Changelog'}
                    </h4>
                    {selectedItem.changelog.map((entry) => (
                      <div key={entry.version} className="text-xs space-y-0.5">
                        <p className="font-mono font-semibold text-blue-600 dark:text-blue-400">
                          {entry.version} · {entry.date}
                        </p>
                        <p className="text-slate-600 dark:text-slate-400">{entry.notes}</p>
                      </div>
                    ))}
                  </div>
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 text-xs flex items-start gap-2.5">
                    <HelpCircle className="w-4 h-4 text-blue-500 shrink-0 mt-0.5" />
                    <div className="space-y-1">
                      <p className="font-semibold text-slate-900 dark:text-white">
                        {isAr ? 'الدعم الفني والتقارير' : 'Support & Troubleshooting'}
                      </p>
                      <p className="text-slate-500">
                        {selectedItem.supportChannel}. {isAr ? 'يمكنك اختبار الإضافات محلياً عبر FiveM Studio قبل أي إطلاق.' : 'Inspect static diagnostics and test lab readiness inside FiveM Studio.'}
                      </p>
                    </div>
                  </div>
                </div>
              )}

              {/* Honest Purchase Block + Real Launch Waitlist */}
              <div className="rounded-xl border border-amber-500/35 bg-amber-500/[0.06] p-4 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="space-y-0.5">
                    <p className="font-semibold text-sm text-slate-900 dark:text-white flex items-center gap-2">
                      <span>$15 USD — {isAr ? 'شراء لمرة واحدة (مقفل حالياً)' : 'One-Time Purchase (Currently Blocked)'}</span>
                    </p>
                    <p className="text-xs text-slate-600 dark:text-slate-400">
                      {isAr
                        ? 'BLOCKED_PENDING_CFX_APPROVAL: لن يتم خصم أي مبلغ أو إصدار ترخيص أو Cfx Asset Entitlement قبل موافقة Cfx.re / Rockstar الكتابية واختبار FXServer الفعلي.'
                        : 'BLOCKED_PENDING_CFX_APPROVAL: No checkout charge, license key, or Cfx Asset Entitlement is issued until written Cfx.re / Rockstar approval and live FXServer verification are completed.'}
                    </p>
                  </div>
                  <Link
                    href="/fivem-studio"
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium shrink-0"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    {isAr ? 'افتح في Studio' : 'Open in Studio'}
                  </Link>
                </div>

                <form onSubmit={handleJoinWaitlist} className="flex flex-col sm:flex-row gap-2 pt-2 border-t border-amber-500/20">
                  <input
                    type="email"
                    required
                    value={waitlistEmail}
                    onChange={(e) => setWaitlistEmail(e.target.value)}
                    placeholder={isAr ? 'بريدك الإلكتروني لإشعار الإطلاق الرسمي' : 'your@email.com for official launch notification'}
                    className="flex-1 px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F17]"
                  />
                  <button
                    type="submit"
                    disabled={waitlistSubmitting}
                    className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 dark:bg-blue-600 hover:bg-slate-800 dark:hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-medium shrink-0"
                  >
                    <Bell className="w-3.5 h-3.5" />
                    <span>
                      {waitlistSubmitting
                        ? isAr
                          ? 'جاري التسجيل...'
                          : 'Saving...'
                        : isAr
                        ? 'انضم لقائمة الانتظار'
                        : 'Join Launch Waitlist'}
                    </span>
                  </button>
                </form>

                {waitlistResult && (
                  <p
                    className={`text-xs rounded-lg px-3 py-2 border ${
                      waitlistResult.tone === 'success'
                        ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                        : waitlistResult.tone === 'warning'
                        ? 'border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-200'
                        : 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300'
                    }`}
                  >
                    {waitlistResult.message}
                  </p>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
