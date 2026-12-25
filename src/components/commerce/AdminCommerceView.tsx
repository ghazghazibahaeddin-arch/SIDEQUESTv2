'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  CheckCircle2,
  Lock,
  RefreshCw,
  Scale,
  ShieldAlert,
  ShieldCheck,
  Store,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import type { CfxApprovalRecord, CfxPolicyGateEvaluation, FutureWhopLicensePolicy } from '../../lib/commerce/types';

interface GovernanceProductRow {
  code: string;
  slug: string;
  name: string;
  category: string;
  wave: number;
  stage: string;
  productClass: string;
  priceMinor: number;
  currency: string;
  readinessStatus: string;
  paymentPolicyStatus: string;
  distributionStatus: string;
  escrowStatus: string;
  cfxAssetStatus: string;
  protectionBadge: string;
  escrowEligibleFiles: number;
  unencryptedFiles: number;
  nuiUnencryptedFiles: number;
  secretLeaks: number;
}

interface AdminCommercePayload {
  policyGate: CfxPolicyGateEvaluation;
  futureWhopLicensePolicy: FutureWhopLicensePolicy;
  approvalRecords: CfxApprovalRecord[];
  migrationRequired: string;
  totals: {
    products: number;
    builtWave1: number;
    blockedPendingApproval: number;
    published: number;
    orders: number;
    refunds: number;
    disputes: number;
  };
  products: GovernanceProductRow[];
}

export function AdminCommerceView() {
  const { isAuthenticated, authReady, apiFetch, openAuthModal, locale } = useAuth();
  const isAr = locale === 'ar';

  const [payload, setPayload] = useState<AdminCommercePayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [statusCode, setStatusCode] = useState<number | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [filterMode, setFilterMode] = useState<'ALL' | 'BUILT'>('BUILT');

  const loadGovernance = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await apiFetch('/api/admin/commerce', { cache: 'no-store' });
      setStatusCode(res.status);
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setPayload(null);
        setErrorMsg((json as { error?: string }).error || 'Unable to load commerce governance data.');
        return;
      }
      setPayload(json as AdminCommercePayload);
    } catch {
      setErrorMsg('Network error loading commerce governance dashboard.');
    } finally {
      setLoading(false);
    }
  }, [apiFetch]);

  useEffect(() => {
    if (!authReady || !isAuthenticated) return;
    const id = window.setTimeout(() => {
      void loadGovernance();
    }, 0);
    return () => window.clearTimeout(id);
  }, [authReady, isAuthenticated, loadGovernance]);

  const displayedProducts = payload
    ? filterMode === 'BUILT'
      ? payload.products.filter((p) => p.stage === 'wave_1_built')
      : payload.products
    : [];

  return (
    <div
      dir={isAr ? 'rtl' : 'ltr'}
      className="min-h-screen bg-slate-50 dark:bg-[#0B0F17] text-slate-900 dark:text-slate-100"
    >
      <header className="sticky top-0 z-30 border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-[#0B0F17]/95 backdrop-blur">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <Link
              href="/resources/collection"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>{isAr ? 'المتجر' : 'Resource Store'}</span>
            </Link>
            <div className="flex items-center gap-2 min-w-0">
              <Scale className="w-4 h-4 text-amber-500 shrink-0" />
              <h1 className="font-display text-sm sm:text-base font-bold truncate">
                {isAr ? 'لوحة حوكمة تجارة موارد FiveM' : 'FiveM Commerce Governance'}
              </h1>
            </div>
          </div>
          {isAuthenticated && (
            <button
              type="button"
              onClick={() => void loadGovernance()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>{isAr ? 'تحديث' : 'Refresh'}</span>
            </button>
          )}
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-6">
        {!authReady && (
          <p className="text-sm text-slate-500">{isAr ? 'جاري التحقق من الجلسة...' : 'Verifying session...'}</p>
        )}

        {authReady && !isAuthenticated && (
          <section className="max-w-lg mx-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 text-center space-y-4">
            <Lock className="w-8 h-8 text-amber-500 mx-auto" />
            <h2 className="font-display text-lg font-bold">
              {isAr ? 'صلاحية مسؤول SIDEQUEST مطلوبة' : 'SIDEQUEST Administrator Sign-In Required'}
            </h2>
            <p className="text-xs text-slate-500">
              {isAr
                ? 'هذه اللوحة خاصة بمراجعة بوابات Cfx.re / Rockstar وسجلات الموافقة الكتابية وحالة حماية المنتجات.'
                : 'This governance console is restricted to SIDEQUEST Administrators reviewing Cfx.re / Rockstar gates, written approvals, and product readiness.'}
            </p>
            <button
              type="button"
              onClick={() => openAuthModal('signin')}
              className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium"
            >
              {isAr ? 'تسجيل الدخول' : 'Sign In'}
            </button>
          </section>
        )}

        {isAuthenticated && errorMsg && (
          <section className="rounded-xl border border-rose-500/35 bg-rose-500/10 p-5 text-sm text-rose-700 dark:text-rose-300 space-y-1">
            <p className="font-semibold">
              {statusCode === 403
                ? isAr
                  ? 'غير مصرح (403)'
                  : 'Access Denied (403)'
                : isAr
                ? 'تعذر تحميل البيانات'
                : 'Governance Load Error'}
            </p>
            <p className="text-xs">{errorMsg}</p>
          </section>
        )}

        {isAuthenticated && payload && (
          <>
            {/* Policy Gate Status */}
            <section className="rounded-xl border border-amber-500/35 bg-amber-500/[0.06] p-5 space-y-4">
              <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
                <div className="space-y-1.5 max-w-3xl">
                  <h2 className="font-display text-base font-bold flex items-center gap-2 text-amber-900 dark:text-amber-200">
                    <ShieldAlert className="w-5 h-5" />
                    Cfx.re / Rockstar Policy Gate — {payload.policyGate.status}
                  </h2>
                  <p className="text-xs text-amber-900/90 dark:text-amber-100/80 leading-relaxed">
                    {payload.policyGate.officialPolicySummary}
                  </p>
                </div>
                <div className="text-[11px] font-mono px-3 py-1.5 rounded-lg border border-amber-500/30 bg-white/70 dark:bg-[#0B0F17]/70 text-amber-800 dark:text-amber-200 shrink-0">
                  Browser override: DISABLED (403)
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-3.5 space-y-1">
                  <p className="font-mono text-[11px] text-slate-500">FIVEM_DIRECT_WHOP_PAYMENT_APPROVED</p>
                  <p className="font-mono font-bold text-rose-600 dark:text-rose-400">
                    ENV: {String(payload.policyGate.directWhopPaymentEnvFlag).toUpperCase()} · Written Record:{' '}
                    {String(payload.policyGate.hasValidWhopPaymentApproval).toUpperCase()}
                  </p>
                </div>
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-3.5 space-y-1">
                  <p className="font-mono text-[11px] text-slate-500">FIVEM_NON_TEBEX_ESCROW_DISTRIBUTION_APPROVED</p>
                  <p className="font-mono font-bold text-rose-600 dark:text-rose-400">
                    ENV: {String(payload.policyGate.nonTebexDistributionEnvFlag).toUpperCase()} · Written Record:{' '}
                    {String(payload.policyGate.hasValidEscrowDistributionApproval).toUpperCase()}
                  </p>
                </div>
              </div>

              <div className="space-y-1 text-xs text-amber-900 dark:text-amber-100">
                <p className="font-semibold">Blocking Reasons:</p>
                {payload.policyGate.blockingReasons.map((reason) => (
                  <p key={reason} className="font-mono text-[11px]">
                    • {reason}
                  </p>
                ))}
              </div>
            </section>

            {/* Lifecycle KPIs */}
            <section className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
              {[
                { label: 'Catalog Total', value: payload.totals.products },
                { label: 'Built (Wave 1)', value: payload.totals.builtWave1 },
                { label: 'Blocked Gate', value: payload.totals.blockedPendingApproval },
                { label: 'Published', value: payload.totals.published },
                { label: 'FiveM Orders', value: payload.totals.orders },
                { label: 'Refunds', value: payload.totals.refunds },
                { label: 'Disputes', value: payload.totals.disputes },
              ].map((stat) => (
                <div
                  key={stat.label}
                  className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-3.5"
                >
                  <p className="font-mono text-xl font-bold">{stat.value}</p>
                  <p className="text-[11px] text-slate-500">{stat.label}</p>
                </div>
              ))}
            </section>

            {/* Written Approvals + Future Whop License Policy */}
            <section className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-3">
                <h3 className="font-display text-sm font-bold flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-blue-500" />
                  Written Cfx.re / Rockstar Approval Records
                </h3>
                {payload.approvalRecords.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-slate-300 dark:border-slate-700 p-4 text-xs text-slate-500 space-y-1">
                    <p className="font-medium text-slate-700 dark:text-slate-300">No approval records logged.</p>
                    <p>
                      Even if environment flags were set to true, checkout stays locked until a complete, non-expired
                      written record exists in <span className="font-mono">public.cfx_approval_records</span> (migration{' '}
                      <span className="font-mono">{payload.migrationRequired}</span>).
                    </p>
                  </div>
                ) : null}
              </div>

              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-3">
                <h3 className="font-display text-sm font-bold flex items-center gap-2">
                  <Lock className="w-4 h-4 text-amber-500" />
                  Future Supplementary Whop License Policy
                </h3>
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-2.5">
                    <p className="text-slate-500 text-[11px]">Active</p>
                    <p className="font-mono font-bold text-rose-500">
                      {String(payload.futureWhopLicensePolicy.active).toUpperCase()}
                    </p>
                  </div>
                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-2.5">
                    <p className="text-slate-500 text-[11px]">Replaces Cfx Entitlement</p>
                    <p className="font-mono font-bold">FALSE</p>
                  </div>
                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-2.5">
                    <p className="text-slate-500 text-[11px]">Raw Key Stored at Rest</p>
                    <p className="font-mono font-bold">FALSE (SHA-256)</p>
                  </div>
                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-2.5">
                    <p className="text-slate-500 text-[11px]">VPS Transfer Reset</p>
                    <p className="font-mono font-bold text-emerald-500 flex items-center gap-1">
                      <CheckCircle2 className="w-3.5 h-3.5" /> SUPPORTED
                    </p>
                  </div>
                </div>
                <p className="text-[11px] text-slate-500">{payload.futureWhopLicensePolicy.blockedReason}</p>
              </div>
            </section>

            {/* Product Governance Table */}
            <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <Store className="w-4 h-4 text-blue-500" />
                  <h3 className="font-display text-sm font-bold">
                    Product Readiness, Escrow &amp; Protection Matrix
                  </h3>
                </div>
                <div className="flex gap-1.5 text-xs">
                  <button
                    type="button"
                    onClick={() => setFilterMode('BUILT')}
                    className={`px-2.5 py-1 rounded-md border ${
                      filterMode === 'BUILT'
                        ? 'bg-blue-600 text-white border-blue-600'
                        : 'border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    Built Wave 1 ({payload.totals.builtWave1})
                  </button>
                  <button
                    type="button"
                    onClick={() => setFilterMode('ALL')}
                    className={`px-2.5 py-1 rounded-md border ${
                      filterMode === 'ALL'
                        ? 'bg-blue-600 text-white border-blue-600'
                        : 'border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    All Catalog ({payload.totals.products})
                  </button>
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 dark:bg-[#0B0F17] text-slate-500">
                    <tr>
                      <th className="text-start px-3 py-2.5 font-medium">Code</th>
                      <th className="text-start px-3 py-2.5 font-medium">Product</th>
                      <th className="text-start px-3 py-2.5 font-medium">Readiness</th>
                      <th className="text-start px-3 py-2.5 font-medium">Escrow</th>
                      <th className="text-start px-3 py-2.5 font-medium">Cfx Asset</th>
                      <th className="text-start px-3 py-2.5 font-medium">Protection</th>
                      <th className="text-start px-3 py-2.5 font-medium">Files (E/U/NUI)</th>
                      <th className="text-start px-3 py-2.5 font-medium">Leaks</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {displayedProducts.map((p) => (
                      <tr key={p.slug}>
                        <td className="px-3 py-2.5 font-mono text-blue-600 dark:text-blue-400">{p.code}</td>
                        <td className="px-3 py-2.5">
                          <p className="font-medium">{p.name}</p>
                          <p className="font-mono text-[10px] text-slate-500">
                            {p.slug} · ${(p.priceMinor / 100).toFixed(2)} {p.currency}
                          </p>
                        </td>
                        <td className="px-3 py-2.5 font-mono text-[11px]">{p.readinessStatus}</td>
                        <td className="px-3 py-2.5 font-mono text-[11px]">{p.escrowStatus}</td>
                        <td className="px-3 py-2.5 font-mono text-[11px]">{p.cfxAssetStatus}</td>
                        <td className="px-3 py-2.5">{p.protectionBadge}</td>
                        <td className="px-3 py-2.5 font-mono">
                          {p.escrowEligibleFiles}/{p.unencryptedFiles}/{p.nuiUnencryptedFiles}
                        </td>
                        <td className="px-3 py-2.5 font-mono">
                          <span className={p.secretLeaks > 0 ? 'text-rose-500 font-bold' : 'text-emerald-500'}>
                            {p.secretLeaks}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </>
        )}
      </main>
    </div>
  );
}
