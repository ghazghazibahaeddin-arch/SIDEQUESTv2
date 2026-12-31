'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, CheckCircle2, AlertTriangle, XCircle, Send, Share2 } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import {
  DISTRIBUTION_PLATFORM_META,
  type DeliveryStatus,
  type DistributionDeliveryResult,
  type DistributionPlatform,
} from '../../lib/distribution';

function DeliveryBadge({ status }: { status: DeliveryStatus }) {
  const cls =
    status === 'Published'
      ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
      : status === 'Failed'
      ? 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300'
      : 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300';
  return <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded font-mono text-[10px] border ${cls}`}>{status}</span>;
}

export function DistributionCenterView() {
  const { locale, isAuthenticated, apiFetch, openAuthModal } = useAuth();
  const isAr = locale === 'ar';

  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [shareUrl, setShareUrl] = useState('/resources/collection');
  const [targets, setTargets] = useState<DistributionPlatform[]>(['sidequest_feed', 'youtube_checklist']);
  const [results, setResults] = useState<DistributionDeliveryResult[] | null>(null);
  const [dispatchError, setDispatchError] = useState<string | null>(null);
  const [overallStatus, setOverallStatus] = useState<string | null>(null);
  const [history, setHistory] = useState<Array<{ id: number; title: string; overallStatus: string; createdAt: string; deliveries: DistributionDeliveryResult[] }>>([]);
  const [busy, setBusy] = useState(false);

  const loadHistory = useCallback(async () => {
    if (!isAuthenticated) return;
    const res = await apiFetch('/api/distribution');
    if (res.ok) {
      const json = (await res.json()) as { posts?: typeof history };
      setHistory(json.posts || []);
    }
  }, [apiFetch, isAuthenticated]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      void loadHistory();
    }, 0);
    return () => window.clearTimeout(t);
  }, [loadHistory]);

  const toggleTarget = (p: DistributionPlatform) => {
    setTargets((prev) => (prev.includes(p) ? prev.filter((x) => x !== p) : [...prev, p]));
  };

  const handleDispatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAuthenticated) {
      openAuthModal('signin');
      return;
    }
    setBusy(true);
    setResults(null);
    setDispatchError(null);
    try {
      const res = await apiFetch('/api/distribution', {
        method: 'POST',
        body: JSON.stringify({ title, body, shareUrl: shareUrl.trim() || undefined, targets }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        overallStatus?: string;
        deliveries?: DistributionDeliveryResult[];
        error?: string;
      };
      if (json.deliveries) {
        setResults(json.deliveries);
        setOverallStatus(json.overallStatus || 'partial');
        await loadHistory();
      } else if (!res.ok || json.error) {
        setDispatchError(
          json.error || (isAr ? 'فشل إرسال طلب النشر متعدد المنصات.' : 'Failed to dispatch cross-platform post.')
        );
        setOverallStatus('failed');
      }
    } catch (err) {
      setDispatchError(
        err instanceof Error
          ? err.message
          : isAr
            ? 'تعذّر الاتصال بخادم النشر.'
            : 'Unable to reach distribution service.'
      );
      setOverallStatus('failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div dir={isAr ? 'rtl' : 'ltr'} className="min-h-screen bg-slate-50 dark:bg-[#0B0F17] text-slate-900 dark:text-slate-100">
      <header className="sticky top-0 z-30 border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-[#0B0F17]/95 backdrop-blur">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <Link href="/integrations" className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 text-xs font-medium">
              <ArrowLeft className="w-3.5 h-3.5 rtl:rotate-180" />
              <span>{isAr ? 'التكاملات' : 'Integrations'}</span>
            </Link>
            <h1 className="font-display text-sm sm:text-base font-bold flex items-center gap-2">
              <Share2 className="w-4 h-4 text-emerald-500" />
              <span>{isAr ? 'مركز النشر متعدد المنصات' : 'Cross-Platform Distribution Center'}</span>
            </h1>
          </div>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-4 sm:px-6 py-8 space-y-6">
        {dispatchError && (
          <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-700 dark:text-rose-300 flex items-center gap-2">
            <XCircle className="w-4 h-4 shrink-0" />
            <span>{dispatchError}</span>
          </div>
        )}
        <form onSubmit={handleDispatch} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 space-y-4 text-xs">
          <div>
            <h2 className="font-display text-base font-bold">{isAr ? 'مؤلف نشر واحد بنتائج مستقلة لكل منصة' : 'Single Composer, Independent Per-Target Results'}</h2>
            <p className="text-slate-500 mt-0.5">
              {isAr
                ? 'لا نعلن نجاح النشر الشامل أبداً إذا فشل أو توقّف هدف واحد — كل منصة تُظهر نتيجتها الدقيقة.'
                : 'Partial failures are never reported as global success. Every target reports its exact independent delivery status.'}
            </p>
          </div>
          <label className="block space-y-1">
            <span className="font-medium">{isAr ? 'العنوان' : 'Headline'}</span>
            <input required value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Server Wipe & Season 2 Launch" className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent px-3 py-2" />
          </label>
          <label className="block space-y-1">
            <span className="font-medium">{isAr ? 'النص' : 'Message Body'}</span>
            <textarea required rows={4} value={body} onChange={(e) => setBody(e.target.value)} placeholder="Join tonight at 20:00 UTC..." className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent px-3 py-2" />
          </label>
          <label className="block space-y-1">
            <span className="font-medium">{isAr ? 'رابط المشاركة الآمن (اختياري)' : 'Allowlisted Share URL (Optional)'}</span>
            <input value={shareUrl} onChange={(e) => setShareUrl(e.target.value)} className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent px-3 py-2 font-mono" />
          </label>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {(Object.keys(DISTRIBUTION_PLATFORM_META) as DistributionPlatform[]).map((p) => {
              const meta = DISTRIBUTION_PLATFORM_META[p];
              const checked = targets.includes(p);
              return (
                <label key={p} className={`flex items-start gap-2.5 p-3 rounded-xl border cursor-pointer ${checked ? 'border-blue-500 bg-blue-500/[0.06]' : 'border-slate-200 dark:border-slate-800'}`}>
                  <input type="checkbox" checked={checked} onChange={() => toggleTarget(p)} className="mt-0.5" />
                  <div>
                    <p className="font-semibold">{isAr ? meta.labelAr : meta.labelEn}</p>
                    <p className="text-[11px] text-slate-500">{isAr ? meta.capabilityNoteAr : meta.capabilityNoteEn}</p>
                  </div>
                </label>
              );
            })}
          </div>

          <button type="submit" disabled={busy} className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-semibold disabled:opacity-50">
            <Send className="w-3.5 h-3.5" />
            <span>{busy ? (isAr ? 'جارٍ الإرسال...' : 'Dispatching...') : isAr ? 'نشر على المنصات المختارة' : 'Publish to Selected Targets'}</span>
          </button>
        </form>

        {results && (
          <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-3 text-xs">
            <div className="flex items-center gap-2 font-display text-sm font-bold">
              {overallStatus === 'published' ? <CheckCircle2 className="w-4 h-4 text-emerald-500" /> : overallStatus === 'failed' ? <XCircle className="w-4 h-4 text-rose-500" /> : <AlertTriangle className="w-4 h-4 text-amber-500" />}
              <span>{isAr ? `النتيجة الإجمالية: ${overallStatus}` : `Overall Result: ${overallStatus}`}</span>
            </div>
            <div className="space-y-2">
              {results.map((r, i) => (
                <div key={`${r.platform}-${i}`} className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-lg bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800">
                  <div>
                    <p className="font-semibold">{DISTRIBUTION_PLATFORM_META[r.platform]?.labelEn || r.platform}</p>
                    <p className="text-slate-500">{r.message}</p>
                  </div>
                  <DeliveryBadge status={r.status} />
                </div>
              ))}
            </div>
          </section>
        )}

        {history.length > 0 && (
          <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-3 text-xs">
            <h3 className="font-display font-bold">{isAr ? 'سجل النشر' : 'Distribution History'}</h3>
            <div className="space-y-2">
              {history.map((h) => (
                <div key={h.id} className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                  <div>
                    <p className="font-semibold">{h.title}</p>
                    <p className="text-[11px] text-slate-500 font-mono">{h.deliveries.length} targets · {h.overallStatus}</p>
                  </div>
                  <span className="font-mono text-[11px] text-slate-500">{new Date(h.createdAt).toLocaleDateString()}</span>
                </div>
              ))}
            </div>
          </section>
        )}
      </main>
    </div>
  );
}
