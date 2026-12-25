'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Copy, Download, Link2, Lock, QrCode, ShieldCheck, Trash2, X } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { copyTextToClipboard } from '../../lib/clipboard';
import { SMART_LINK_TYPES } from '../../lib/smart-links-shared';

interface SmartLinkRow {
  id: number;
  slug: string;
  linkType: string;
  title: string;
  description: string;
  targetUrl: string;
  isRevoked: boolean;
  hasPassword?: boolean;
  maxClicks: number | null;
  expiresAt: string | null;
  clickCount: number;
  createdAt: string;
}

export function SmartLinkStudioView() {
  const { locale, isAuthenticated, apiFetch, openAuthModal } = useAuth();
  const isAr = locale === 'ar';

  const [links, setLinks] = useState<SmartLinkRow[]>([]);
  const [totalClicks, setTotalClicks] = useState(0);
  const [byDevice, setByDevice] = useState<Record<string, number>>({});
  const [privacyNotice, setPrivacyNotice] = useState('');
  const [setupRequired, setSetupRequired] = useState(false);

  const [title, setTitle] = useState('');
  const [slug, setSlug] = useState('');
  const [linkType, setLinkType] = useState('server');
  const [targetUrl, setTargetUrl] = useState('/resources/collection');
  const [password, setPassword] = useState('');
  const [maxClicks, setMaxClicks] = useState('');
  const [feedback, setFeedback] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);
  const [qrUrl, setQrUrl] = useState<string | null>(null);

  const loadLinks = useCallback(async () => {
    if (!isAuthenticated) return;
    const res = await apiFetch('/api/smart-links');
    if (res.ok) {
      const json = (await res.json()) as {
        links: SmartLinkRow[];
        setupRequired?: boolean;
        analytics: { totalClicks: number; byDevice: Record<string, number>; privacyNotice: string };
      };
      setLinks(json.links || []);
      setSetupRequired(Boolean(json.setupRequired));
      setTotalClicks(json.analytics?.totalClicks || 0);
      setByDevice(json.analytics?.byDevice || {});
      setPrivacyNotice(json.analytics?.privacyNotice || '');
    }
  }, [apiFetch, isAuthenticated]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      void loadLinks();
    }, 0);
    return () => window.clearTimeout(t);
  }, [loadLinks]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAuthenticated) {
      openAuthModal('signin');
      return;
    }
    setFeedback(null);
    const res = await apiFetch('/api/smart-links', {
      method: 'POST',
      body: JSON.stringify({
        action: 'create',
        title,
        slug: slug.trim() || undefined,
        linkType,
        targetUrl,
        password: password.trim() || undefined,
        maxClicks: maxClicks ? Number(maxClicks) : undefined,
      }),
    });
    const json = (await res.json().catch(() => ({}))) as { error?: string; link?: SmartLinkRow };
    if (!res.ok) {
      setFeedback({ tone: 'err', text: json.error || 'Could not create Smart Link.' });
      return;
    }
    setTitle('');
    setSlug('');
    setPassword('');
    setMaxClicks('');
    setFeedback({ tone: 'ok', text: `Created /l/${json.link?.slug}` });
    await loadLinks();
  };

  const handleAction = async (action: 'revoke' | 'restore' | 'delete', id: number) => {
    const res = await apiFetch('/api/smart-links', {
      method: 'POST',
      body: JSON.stringify({ action, id }),
    });
    if (res.ok) await loadLinks();
  };

  return (
    <div dir={isAr ? 'rtl' : 'ltr'} className="min-h-screen bg-slate-50 dark:bg-[#0B0F17] text-slate-900 dark:text-slate-100">
      <header className="sticky top-0 z-30 border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-[#0B0F17]/95 backdrop-blur">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Link href="/integrations" className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800">
              <ArrowLeft className="w-3.5 h-3.5 rtl:rotate-180" />
              <span>{isAr ? 'التكاملات' : 'Integrations'}</span>
            </Link>
            <h1 className="font-display text-sm sm:text-base font-bold flex items-center gap-2">
              <Link2 className="w-4 h-4 text-blue-500" />
              <span>{isAr ? 'استوديو الروابط الذكية و QR' : 'Smart Link Studio & QR'}</span>
            </h1>
          </div>
          <Link href="/growth" className="text-xs px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800">
            {isAr ? 'محرك النمو' : 'Growth Engine'}
          </Link>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-6">
        <section className="rounded-xl border border-emerald-500/30 bg-emerald-500/[0.06] p-4 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <span>
              {isAr
                ? 'حماية Safe Redirect مفعّلة: لا يُسمح بإعادة التوجيه المفتوحة ولا بوضع أي توكن أو سر داخل الرابط أو رمز QR.'
                : 'Safe Redirect allowlist enforced: blocks open redirects, dangerous schemes, and auth tokens inside links or QR codes.'}
            </span>
          </div>
          <span className="font-mono text-[11px]">{totalClicks} clicks · {Object.entries(byDevice).map(([k, v]) => `${k}:${v}`).join(' ') || 'no clicks yet'}</span>
        </section>

        {setupRequired && (
          <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-xs text-amber-800 dark:text-amber-200">
            Run <code>supabase/migrations/0017_connect_growth_studio.sql</code> on PostgreSQL to persist Smart Links and click analytics.
          </div>
        )}

        <form onSubmit={handleCreate} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
          <div className="md:col-span-3">
            <h2 className="font-display text-base font-bold">{isAr ? 'إنشاء رابط ذكي قصير' : 'Create Smart Link'}</h2>
          </div>
          <label className="space-y-1">
            <span className="font-medium">{isAr ? 'العنوان' : 'Title'}</span>
            <input required value={title} onChange={(e) => setTitle(e.target.value)} placeholder="FiveM Launch Invite" className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent px-3 py-2" />
          </label>
          <label className="space-y-1">
            <span className="font-medium">{isAr ? 'النوع (18 نوعاً)' : 'Link Type (18 Types)'}</span>
            <select value={linkType} onChange={(e) => setLinkType(e.target.value)} className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F17] px-3 py-2">
              {SMART_LINK_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
          </label>
          <label className="space-y-1">
            <span className="font-medium">{isAr ? 'الاختصار المخصص (اختياري)' : 'Custom Slug (Optional)'}</span>
            <input value={slug} onChange={(e) => setSlug(e.target.value)} placeholder="my-server-rp" className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent px-3 py-2 font-mono" />
          </label>
          <label className="space-y-1 md:col-span-2">
            <span className="font-medium">{isAr ? 'الوجهة الآمنة (مسار داخلي أو HTTPS مسموح)' : 'Safe Target URL (Internal Path or Allowlisted HTTPS)'}</span>
            <input required value={targetUrl} onChange={(e) => setTargetUrl(e.target.value)} placeholder="/server/los-santos or https://discord.gg/..." className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent px-3 py-2 font-mono" />
          </label>
          <label className="space-y-1">
            <span className="font-medium">{isAr ? 'كلمة مرور (اختياري)' : 'Password Guard (Optional)'}</span>
            <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="min 4 chars" className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent px-3 py-2" />
          </label>
          <label className="space-y-1">
            <span className="font-medium">{isAr ? 'الحد الأقصى للنقرات' : 'Max Clicks (Optional)'}</span>
            <input type="number" min={1} value={maxClicks} onChange={(e) => setMaxClicks(e.target.value)} placeholder="1000" className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent px-3 py-2" />
          </label>
          <div className="flex items-end md:col-span-2 justify-end">
            <button type="submit" className="px-5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-semibold">
              {isAr ? 'إنشاء الرابط ورمز QR' : 'Create Smart Link'}
            </button>
          </div>
          {feedback && (
            <p className={`md:col-span-3 text-xs font-medium ${feedback.tone === 'ok' ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
              {feedback.text}
            </p>
          )}
        </form>

        <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-hidden">
          <div className="px-5 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs">
            <h2 className="font-display font-bold">{isAr ? 'روابطك الذكية' : 'Your Smart Links'} ({links.length})</h2>
            <span className="text-[11px] text-slate-500">{privacyNotice}</span>
          </div>
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {links.length === 0 ? (
              <p className="p-6 text-xs text-slate-500 text-center">
                {isAr ? 'لا توجد روابط ذكية بعد. أنشئ أول رابط أعلاه.' : 'No Smart Links created yet.'}
              </p>
            ) : (
              links.map((l) => (
                <div key={l.id} className="p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-semibold">{l.title}</span>
                      <code className="font-mono text-blue-600 dark:text-blue-400">/l/{l.slug}</code>
                      <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-mono text-[10px]">{l.linkType}</span>
                      {l.hasPassword && <Lock className="w-3.5 h-3.5 text-amber-500" />}
                      {l.isRevoked && <span className="px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-500 font-mono text-[10px]">REVOKED</span>}
                    </div>
                    <p className="text-slate-500 font-mono text-[11px] truncate">{l.targetUrl}</p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="font-mono text-[11px] text-slate-500">{l.clickCount} clicks</span>
                    <button type="button" onClick={() => void copyTextToClipboard(`${window.location.origin}/l/${l.slug}`)} className="p-1.5 rounded border border-slate-200 dark:border-slate-700" title="Copy">
                      <Copy className="w-3.5 h-3.5" />
                    </button>
                    <button type="button" onClick={() => setQrUrl(`/l/${l.slug}`)} className="p-1.5 rounded border border-blue-500/40 text-blue-500" title="QR Code">
                      <QrCode className="w-3.5 h-3.5" />
                    </button>
                    <button type="button" onClick={() => void handleAction(l.isRevoked ? 'restore' : 'revoke', l.id)} className="px-2 py-1 rounded border border-amber-500/40 text-amber-600 dark:text-amber-300 text-[11px]">
                      {l.isRevoked ? 'Restore' : 'Revoke'}
                    </button>
                    <button type="button" onClick={() => void handleAction('delete', l.id)} className="p-1.5 rounded border border-rose-500/40 text-rose-500" title="Delete">
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </section>

        {qrUrl && (
          <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4" onClick={() => setQrUrl(null)}>
            <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl p-6 max-w-sm w-full space-y-4 text-center" onClick={(e) => e.stopPropagation()}>
              <div className="flex items-center justify-between">
                <h3 className="font-display text-sm font-bold">{isAr ? 'رمز QR آمن للطباعة' : 'Printable Safe QR Code'}</h3>
                <button type="button" onClick={() => setQrUrl(null)}><X className="w-4 h-4" /></button>
              </div>
              <div className="bg-white p-4 rounded-xl inline-block">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={`/api/smart-links/qr?url=${encodeURIComponent(qrUrl)}`} alt="Smart Link QR Code" className="w-56 h-56 mx-auto" />
              </div>
              <p className="font-mono text-xs text-slate-500 break-all">{qrUrl}</p>
              <a
                href={`/api/smart-links/qr?url=${encodeURIComponent(qrUrl)}`}
                download="sidequest-qr.svg"
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold"
              >
                <Download className="w-3.5 h-3.5" />
                <span>{isAr ? 'تنزيل SVG' : 'Download SVG'}</span>
              </a>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
