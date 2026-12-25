'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Copy, ShieldCheck, TrendingUp, Bug, UserPlus } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { copyTextToClipboard } from '../../lib/clipboard';

interface InviteRow {
  id: number;
  code: string;
  inviteType: string;
  label: string;
  usesCount: number;
  conversionsCount: number;
  isActive: boolean;
}

export function GrowthEngineView() {
  const { locale, isAuthenticated, apiFetch, openAuthModal } = useAuth();
  const isAr = locale === 'ar';

  const [invites, setInvites] = useState<InviteRow[]>([]);
  const [inviteLabel, setInviteLabel] = useState('');
  const [inviteType, setInviteType] = useState('server_invite');
  const [rewardsPolicy, setRewardsPolicy] = useState('');

  // Link-in-Bio state
  const [bioSlug, setBioSlug] = useState('');
  const [bioTitle, setBioTitle] = useState('');
  const [bioSubtitle, setBioSubtitle] = useState('');
  const [bioLinkLabel, setBioLinkLabel] = useState('Discord Server');
  const [bioLinkUrl, setBioLinkUrl] = useState('https://discord.gg/');
  const [bioFeedback, setBioFeedback] = useState<string | null>(null);

  // Public FIXLOOP Resolution publisher
  const [resTitle, setResTitle] = useState('');
  const [resSummary, setResSummary] = useState('');
  const [resSteps, setResSteps] = useState('');
  const [resFeedback, setResFeedback] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    if (!isAuthenticated) return;
    const [rRes, bRes] = await Promise.all([
      apiFetch('/api/growth/referrals'),
      apiFetch('/api/growth/bio'),
    ]);
    if (rRes.ok) {
      const rJson = (await rRes.json()) as { invites?: InviteRow[]; rewardsPolicy?: string };
      setInvites(rJson.invites || []);
      setRewardsPolicy(rJson.rewardsPolicy || '');
    }
    if (bRes.ok) {
      const bJson = (await bRes.json()) as { bio?: { slug: string; displayTitle: string; subtitle: string } | null };
      if (bJson.bio) {
        setBioSlug(bJson.bio.slug);
        setBioTitle(bJson.bio.displayTitle);
        setBioSubtitle(bJson.bio.subtitle);
      }
    }
  }, [apiFetch, isAuthenticated]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      void loadData();
    }, 0);
    return () => window.clearTimeout(t);
  }, [loadData]);

  const handleCreateInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAuthenticated) { openAuthModal('signin'); return; }
    const res = await apiFetch('/api/growth/referrals', {
      method: 'POST',
      body: JSON.stringify({ action: 'create', label: inviteLabel, inviteType }),
    });
    if (res.ok) {
      setInviteLabel('');
      await loadData();
    }
  };

  const handleSaveBio = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAuthenticated) { openAuthModal('signin'); return; }
    setBioFeedback(null);
    const res = await apiFetch('/api/growth/bio', {
      method: 'POST',
      body: JSON.stringify({
        slug: bioSlug,
        displayTitle: bioTitle,
        subtitle: bioSubtitle,
        links: [{ label: bioLinkLabel, url: bioLinkUrl, kind: 'external' }],
      }),
    });
    const json = (await res.json().catch(() => ({}))) as { error?: string; bio?: { slug: string } };
    setBioFeedback(res.ok ? `Saved! Share /creator/${json.bio?.slug}` : json.error || 'Failed to save Link-in-Bio.');
  };

  const handlePublishResolution = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAuthenticated) { openAuthModal('signin'); return; }
    setResFeedback(null);
    const res = await apiFetch('/api/resolutions', {
      method: 'POST',
      body: JSON.stringify({
        title: resTitle,
        summary: resSummary,
        resolutionSteps: resSteps,
        verificationStatus: 'NOT TESTED',
      }),
    });
    const json = (await res.json().catch(() => ({}))) as { error?: string; resolution?: { slug: string } };
    if (res.ok && json.resolution?.slug) {
      setResTitle('');
      setResSummary('');
      setResSteps('');
      setResFeedback(`Published sanitized page: /resolution/${json.resolution.slug}`);
    } else {
      setResFeedback(json.error || 'Failed to publish.');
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
              <TrendingUp className="w-4 h-4 text-indigo-500" />
              <span>{isAr ? 'محرك النمو، الإحالات و Link-in-Bio' : 'Viral Growth Engine, Referrals & Link-in-Bio'}</span>
            </h1>
          </div>
          <Link href="/links" className="text-xs px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700">
            {isAr ? 'الروابط الذكية' : 'Smart Links'}
          </Link>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-6 text-xs">
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/[0.06] p-4 flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-emerald-500 shrink-0" />
          <span>{rewardsPolicy || (isAr ? 'المكافآت تُمنح فقط على إجراءات منصة حقيقية وموثقة — صفر مكافآت لمشاهدات أو لايكات أو اشتراكات مزيفة.' : 'Zero rewards for fake views, likes, comments, or subscriptions. Anti-self-referral & deduplication enforced.')}</span>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Invite & Referral Generator */}
          <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-4">
            <h2 className="font-display text-sm font-bold flex items-center gap-2">
              <UserPlus className="w-4 h-4 text-blue-500" />
              <span>{isAr ? 'إنشاء رابط دعوة / إحالة' : 'Invite & Referral Links'}</span>
            </h2>
            <form onSubmit={handleCreateInvite} className="flex flex-col sm:flex-row gap-2">
              <input required value={inviteLabel} onChange={(e) => setInviteLabel(e.target.value)} placeholder="RP Launch Wave 1" className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent px-3 py-2" />
              <select value={inviteType} onChange={(e) => setInviteType(e.target.value)} className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F17] px-2.5 py-2">
                {['platform_invite','server_invite','community_invite','creator_invite','developer_invite','campaign_invite','event_invite','beta_tester_invite'].map((t) => (
                  <option key={t} value={t}>{t}</option>
                ))}
              </select>
              <button type="submit" className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-semibold shrink-0">
                {isAr ? 'إنشاء' : 'Create'}
              </button>
            </form>
            <div className="space-y-2">
              {invites.map((inv) => (
                <div key={inv.id} className="p-3 rounded-lg bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                  <div>
                    <p className="font-semibold">{inv.label}</p>
                    <code className="font-mono text-[11px] text-blue-600 dark:text-blue-400">/invite/{inv.code}</code>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-[11px] text-slate-500">{inv.conversionsCount} verified</span>
                    <button type="button" onClick={() => void copyTextToClipboard(`${window.location.origin}/invite/${inv.code}`)} className="p-1.5 rounded border border-slate-300 dark:border-slate-700">
                      <Copy className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Link-in-Bio Builder */}
          <form onSubmit={handleSaveBio} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-3">
            <h2 className="font-display text-sm font-bold">{isAr ? 'منشئ صفحة Link-in-Bio لصناع المحتوى' : 'Creator Link-in-Bio Builder'}</h2>
            <input required value={bioSlug} onChange={(e) => setBioSlug(e.target.value)} placeholder="slug (e.g. ali-rp)" className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent px-3 py-2 font-mono" />
            <input required value={bioTitle} onChange={(e) => setBioTitle(e.target.value)} placeholder="Display Title" className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent px-3 py-2" />
            <input value={bioSubtitle} onChange={(e) => setBioSubtitle(e.target.value)} placeholder="Short bio subtitle" className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent px-3 py-2" />
            <div className="grid grid-cols-2 gap-2">
              <input value={bioLinkLabel} onChange={(e) => setBioLinkLabel(e.target.value)} placeholder="Link Label" className="rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent px-3 py-2" />
              <input value={bioLinkUrl} onChange={(e) => setBioLinkUrl(e.target.value)} placeholder="https://discord.gg/..." className="rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent px-3 py-2 font-mono" />
            </div>
            <button type="submit" className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-semibold">
              {isAr ? 'حفظ ونشر الصفحة' : 'Save Link-in-Bio'}
            </button>
            {bioFeedback && <p className="text-emerald-600 dark:text-emerald-400 font-mono text-[11px]">{bioFeedback}</p>}
          </form>
        </div>

        {/* Shareable Sanitized FIXLOOP Resolution Publisher */}
        <form onSubmit={handlePublishResolution} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-3">
          <h2 className="font-display text-sm font-bold flex items-center gap-2">
            <Bug className="w-4 h-4 text-emerald-500" />
            <span>{isAr ? 'نشر صفحة حل FIXLOOP عامة ومنقّاة من الأسرار' : 'Publish Sanitized Shareable FIXLOOP Resolution'}</span>
          </h2>
          <p className="text-slate-500">
            {isAr
              ? 'تُزال تلقائياً روابط الويب هوك والإيميلات وعناوين IP والتوكنات ومسارات المستخدمين قبل النشر العام.'
              : 'Webhooks, emails, IP addresses, API tokens, DB URLs, and Windows user paths are automatically redacted before storing.'}
          </p>
          <input required value={resTitle} onChange={(e) => setResTitle(e.target.value)} placeholder="Fix: oxmysql pool timeout under high FiveM load" className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent px-3 py-2" />
          <textarea required rows={2} value={resSummary} onChange={(e) => setResSummary(e.target.value)} placeholder="Concise public summary..." className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent px-3 py-2" />
          <textarea rows={3} value={resSteps} onChange={(e) => setResSteps(e.target.value)} placeholder="Step-by-step fix instructions..." className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent px-3 py-2" />
          <button type="submit" className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold">
            {isAr ? 'نشر صفحة الحل الآمنة' : 'Publish Resolution Page'}
          </button>
          {resFeedback && <p className="text-emerald-600 dark:text-emerald-400 font-mono text-[11px]">{resFeedback}</p>}
        </form>
      </main>
    </div>
  );
}
