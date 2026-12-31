'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Clock,
  RefreshCw,
  ShieldCheck,
  Terminal,
  Radio,
  Youtube,
  Share2,
  Link2,
  TrendingUp,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { INTEGRATION_CATEGORIES, SEPARATION_MATRIX } from '../../lib/integrations-truth';
import {
  DISCORD_BOT_PERMISSION_DISCLOSURE,
  DISCORD_CHANNEL_PURPOSES,
  SIDEQUEST_DISCORD_COMMANDS,
} from '../../lib/discord-commands';
import type { CentralIntegrationHealthItem } from '../../types/platform';

interface QuotaResponse {
  ok: boolean;
  dayKey: string;
  dailyBudget: number;
  usedToday: number;
  remainingToday: number;
  budgetPct: number;
  alertLevel: 'healthy' | 'warning' | 'critical';
  cacheHitsToday: number;
  setupRequired?: boolean;
}

interface EventSubResponse {
  ok: boolean;
  eventsubConfigured: boolean;
  supportedSubscriptions: string[];
  verificationMethod: string;
}

function StatusBadge({ state }: { state: string }) {
  if (state === 'connected') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded font-mono text-[10px] border border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300">
        <CheckCircle2 className="w-3 h-3" /> CONNECTED
      </span>
    );
  }
  if (state === 'pending') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded font-mono text-[10px] border border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300">
        <Clock className="w-3 h-3" /> NEEDS ACTION
      </span>
    );
  }
  if (state === 'error') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded font-mono text-[10px] border border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300">
        <XCircle className="w-3 h-3" /> ERROR
      </span>
    );
  }
  if (state === 'disconnected') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded font-mono text-[10px] border border-slate-400/40 bg-slate-500/10 text-slate-600 dark:text-slate-300">
        DISCONNECTED
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded font-mono text-[10px] border border-slate-300 dark:border-slate-700 bg-slate-500/10 text-slate-500">
      <AlertTriangle className="w-3 h-3" /> NEEDS SETUP
    </span>
  );
}

export function IntegrationsCenterView() {
  const { locale, isAuthenticated, apiFetch, openAuthModal } = useAuth();
  const isAr = locale === 'ar';

  const [items, setItems] = useState<CentralIntegrationHealthItem[]>([]);
  const [quota, setQuota] = useState<QuotaResponse | null>(null);
  const [eventsub, setEventsub] = useState<EventSubResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'overview' | 'discord' | 'streaming' | 'separation'>('overview');

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const esRes = await fetch('/api/integrations/twitch/eventsub');
      if (esRes.ok) {
        setEventsub((await esRes.json()) as EventSubResponse);
      }
      if (isAuthenticated) {
        const [stRes, qRes] = await Promise.all([
          apiFetch('/api/integrations/status'),
          apiFetch('/api/integrations/youtube/quota'),
        ]);
        if (stRes.ok) {
          const json = (await stRes.json()) as { integrations?: CentralIntegrationHealthItem[] };
          setItems(json.integrations || []);
        }
        if (qRes.ok) {
          setQuota((await qRes.json()) as QuotaResponse);
        }
      }
    } finally {
      setLoading(false);
    }
  }, [apiFetch, isAuthenticated]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      void loadAll();
    }, 0);
    return () => window.clearTimeout(t);
  }, [loadAll]);

  const handleTest = async (key: string) => {
    setBusyKey(key);
    setFeedback(null);
    try {
      const res = await apiFetch('/api/integrations/status', {
        method: 'POST',
        body: JSON.stringify({ key, action: 'test' }),
      });
      const json = (await res.json().catch(() => ({}))) as { message?: string; error?: string; integrations?: CentralIntegrationHealthItem[] };
      setFeedback(json.message || json.error || 'Connection check finished.');
      if (json.integrations) setItems(json.integrations);
    } finally {
      setBusyKey(null);
    }
  };

  const handleDisconnect = async (key: string) => {
    setBusyKey(key);
    setFeedback(null);
    try {
      const res = await apiFetch('/api/integrations/status', {
        method: 'POST',
        body: JSON.stringify({ key, action: 'disconnect' }),
      });
      const json = (await res.json().catch(() => ({}))) as { integrations?: CentralIntegrationHealthItem[]; error?: string };
      if (res.ok && json.integrations) {
        setItems(json.integrations);
        setFeedback(isAr ? 'تم فصل الربط وإلغاء الصلاحية بنجاح.' : 'Integration disconnected and revoked.');
      } else {
        setFeedback(json.error || 'Failed to disconnect.');
      }
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <div dir={isAr ? 'rtl' : 'ltr'} className="min-h-screen bg-slate-50 dark:bg-[#0B0F17] text-slate-900 dark:text-slate-100">
      <header className="sticky top-0 z-30 border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-[#0B0F17]/95 backdrop-blur">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <Link href="/" className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0">
              <ArrowLeft className="w-3.5 h-3.5 rtl:rotate-180" />
              <span>{isAr ? 'الرئيسية' : 'Home'}</span>
            </Link>
            <h1 className="font-display text-sm sm:text-base font-bold truncate">
              {isAr ? 'مركز الربط والتكاملات الموحّد' : 'Unified Integrations Center'}
            </h1>
          </div>
          <div className="flex items-center gap-2 shrink-0 text-xs">
            <Link href="/links" className="hidden sm:inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800">
              <Link2 className="w-3.5 h-3.5 text-blue-500" />
              <span>{isAr ? 'الروابط الذكية' : 'Smart Links'}</span>
            </Link>
            <Link href="/distribution" className="hidden sm:inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800">
              <Share2 className="w-3.5 h-3.5 text-emerald-500" />
              <span>{isAr ? 'مركز النشر' : 'Distribution'}</span>
            </Link>
            <Link href="/growth" className="hidden md:inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800">
              <TrendingUp className="w-3.5 h-3.5 text-indigo-500" />
              <span>{isAr ? 'النمو والإحالات' : 'Growth'}</span>
            </Link>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-6">
        {/* Hero */}
        <section className="rounded-2xl border border-blue-500/30 bg-white dark:bg-[#111827] p-6 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-1">
              <div className="inline-flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-wider text-blue-600 dark:text-blue-400">
                <ShieldCheck className="w-4 h-4" />
                <span>{isAr ? 'فحص حقيقي للحالة — صفر بيانات وهمية' : 'Live Verified Status — Zero Fabricated Connections'}</span>
              </div>
              <h2 className="font-display text-xl font-bold">
                {isAr ? 'جميع تكاملات SIDEQUEST في 7 فئات واضحة ومنفصلة الصلاحيات' : 'All SIDEQUEST Integrations Across 7 Strict-Separation Categories'}
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-400 max-w-3xl">
                {isAr
                  ? 'لا نعتبر وجود صف في قاعدة البيانات اتصالاً حياً. تسجيل الدخول عبر Google أو Discord لا يمنح تلقائياً صلاحيات YouTube أو البوت أو FXServer.'
                  : 'We never mark an integration CONNECTED from a DB row alone. Signing in via Google or Discord NEVER auto-grants YouTube Channel, Bot, or FXServer management permissions.'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => void loadAll()}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>{isAr ? 'إعادة الفحص الحي' : 'Re-verify Live'}</span>
            </button>
          </div>

          <div className="flex flex-wrap gap-2 pt-2">
            {([
              { id: 'overview', en: 'Live Integrations', ar: 'التكاملات الحية' },
              { id: 'discord', en: 'Discord Community & /sq Commands', ar: 'مجتمع Discord وأوامر /sq' },
              { id: 'streaming', en: 'Twitch EventSub & YouTube Quota', ar: 'Twitch EventSub وحصة YouTube' },
              { id: 'separation', en: 'Security Separation Matrix', ar: 'مصفوفة فصل الصلاحيات' },
            ] as const).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveTab(t.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                  activeTab === t.id
                    ? 'border-blue-500 bg-blue-600 text-white'
                    : 'border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                {isAr ? t.ar : t.en}
              </button>
            ))}
          </div>
        </section>

        {feedback && (
          <div className="rounded-xl border border-blue-500/35 bg-blue-500/10 px-4 py-3 text-xs font-medium text-blue-800 dark:text-blue-200">
            {feedback}
          </div>
        )}

        {!isAuthenticated && (
          <section className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-5 flex flex-wrap items-center justify-between gap-3 text-xs">
            <p className="text-amber-900 dark:text-amber-200">
              {isAr
                ? 'سجّل الدخول لعرض حالة الربط الفعلية لحسابك واختبار الاتصالات الحية أو فصلها.'
                : 'Sign in to inspect your real connected accounts, run live API health tests, or revoke permissions.'}
            </p>
            <button
              type="button"
              onClick={() => openAuthModal('signin')}
              className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-semibold"
            >
              {isAr ? 'تسجيل الدخول' : 'Sign In'}
            </button>
          </section>
        )}

        {activeTab === 'overview' && (
          <div className="space-y-6">
            {items.length > 0 && (
              <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {items.map((item) => (
                  <article key={item.key} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-[10px] font-mono uppercase text-slate-500">
                          {item.category}
                          {item.scopeLevel ? ` · ${item.scopeLevel === 'entity' ? (isAr ? 'نطاق الكيان' : 'Entity-scoped') : item.scopeLevel === 'hybrid' ? (isAr ? 'حساب + هدف سيرفر' : 'Account + Target') : (isAr ? 'نطاق الحساب' : 'Account-level')}` : ''}
                        </p>
                        <h3 className="font-display text-sm font-bold">{item.name}</h3>
                      </div>
                      <StatusBadge state={item.state} />
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-400">{item.statusReason}</p>
                    {item.scopeDisclosure && (
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">{item.scopeDisclosure}</p>
                    )}
                    {item.connectedAccount && (
                      <p className="text-[11px] font-mono text-blue-600 dark:text-blue-400 truncate">
                        {item.connectedAccount}
                      </p>
                    )}
                    <p className="text-[11px] text-slate-500 border-t border-slate-200/70 dark:border-slate-800 pt-2">
                      {item.privacyNote}
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {item.canTest && (
                        <button
                          type="button"
                          disabled={busyKey === item.key}
                          onClick={() => void handleTest(item.key)}
                          className="px-3 py-1.5 rounded-lg border border-blue-500/40 text-blue-600 dark:text-blue-400 text-xs font-medium hover:bg-blue-500/10 disabled:opacity-50"
                        >
                          {busyKey === item.key ? (isAr ? 'جارٍ الفحص...' : 'Testing...') : isAr ? 'اختبار حي' : 'Test Live'}
                        </button>
                      )}
                      {item.canDisconnect && (
                        <button
                          type="button"
                          disabled={busyKey === item.key}
                          onClick={() => void handleDisconnect(item.key)}
                          className="px-3 py-1.5 rounded-lg border border-rose-500/40 text-rose-600 dark:text-rose-400 text-xs font-medium hover:bg-rose-500/10 disabled:opacity-50"
                        >
                          {isAr ? 'فصل وإلغاء' : 'Disconnect'}
                        </button>
                      )}
                    </div>
                  </article>
                ))}
              </section>
            )}

            <section className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {INTEGRATION_CATEGORIES.map((cat) => (
                <div key={cat.id} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 space-y-1.5">
                  <h3 className="font-display text-sm font-bold">{isAr ? cat.labelAr : cat.labelEn}</h3>
                  <p className="text-xs text-slate-600 dark:text-slate-400">{isAr ? cat.descriptionAr : cat.descriptionEn}</p>
                </div>
              ))}
            </section>
          </div>
        )}

        {activeTab === 'discord' && (
          <div className="space-y-6">
            <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-3">
              <h3 className="font-display text-base font-bold flex items-center gap-2">
                <Terminal className="w-4 h-4 text-indigo-500" />
                <span>{isAr ? 'أوامر Slash الرسمية للبوت (/sq)' : 'Official Discord Slash Commands (/sq)'}</span>
              </h3>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {SIDEQUEST_DISCORD_COMMANDS.map((cmd) => (
                  <div key={cmd.subcommand} className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] p-3 space-y-1 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <code className="font-mono font-bold text-indigo-600 dark:text-indigo-400">/sq {cmd.subcommand}</code>
                      <div className="flex gap-1.5 font-mono text-[10px]">
                        {cmd.ephemeral && <span className="px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-800">EPHEMERAL</span>}
                        {cmd.requiresManager && <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-600 dark:text-amber-300">MANAGER</span>}
                      </div>
                    </div>
                    <p className="text-slate-600 dark:text-slate-400">{isAr ? cmd.descriptionAr : cmd.descriptionEn}</p>
                  </div>
                ))}
              </div>
              <div className="rounded-lg border border-indigo-500/30 bg-indigo-500/5 p-3.5 text-xs text-slate-600 dark:text-slate-300 space-y-1">
                <p className="font-semibold text-indigo-600 dark:text-indigo-300">
                  {isAr ? 'لوحة الثقة للمجتمع (/sq board)' : 'Community Trust Board (/sq board)'}
                </p>
                <p>
                  {isAr
                    ? 'لعرض حالة السيرفر والبلاغات العامة والإصلاحات الموثقة، يجب ربط المجتمع بسيرفر محدد صراحة عبر POST /api/communities/board (linkedServerId). لا يختار النظام أول سيرفر يملكه المستخدم تلقائيًا. الرابط العام: /community/<slug>/board.'
                    : 'To post verified server status, top public FIXLOOP reports, and player-verified fixes, link a specific FiveM server explicitly via POST /api/communities/board (linkedServerId). SIDEQUEST never falls back to the owner’s first server. Public board: /community/<slug>/board.'}
                </p>
              </div>
            </section>

            <section className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-3">
                <h3 className="font-display text-sm font-bold">{isAr ? 'وظائف القنوات السبع (Channel Mappings)' : '7 Discord Channel Mapping Purposes'}</h3>
                <ul className="space-y-1.5 text-xs">
                  {DISCORD_CHANNEL_PURPOSES.map((p) => (
                    <li key={p.key} className="flex items-center justify-between px-3 py-2 rounded-lg bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800">
                      <span>{isAr ? p.labelAr : p.labelEn}</span>
                      <code className="font-mono text-[11px] text-slate-500">{p.key}</code>
                    </li>
                  ))}
                </ul>
              </div>
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-3">
                <h3 className="font-display text-sm font-bold">{isAr ? 'إفصاح صلاحيات البوت قبل التثبيت' : 'Pre-Install Bot Permission Disclosure'}</h3>
                <ul className="space-y-2 text-xs">
                  {DISCORD_BOT_PERMISSION_DISCLOSURE.map((perm) => (
                    <li key={perm.bit} className="p-2.5 rounded-lg bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800">
                      <code className="font-mono text-[11px] font-bold text-indigo-600 dark:text-indigo-400 block">{perm.bit}</code>
                      <span className="text-slate-600 dark:text-slate-400">{isAr ? perm.ar : perm.en}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </section>
          </div>
        )}

        {activeTab === 'streaming' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <section className="rounded-xl border border-purple-500/30 bg-white dark:bg-[#111827] p-5 space-y-3 text-xs">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-sm font-bold flex items-center gap-2">
                  <Radio className="w-4 h-4 text-purple-500" />
                  <span>Twitch EventSub</span>
                </h3>
                <StatusBadge state={eventsub?.eventsubConfigured ? 'connected' : 'not_configured'} />
              </div>
              <p className="text-slate-600 dark:text-slate-400">
                {eventsub?.verificationMethod || 'HMAC-SHA256 + 10m replay window + message-id deduplication'}
              </p>
              <div className="flex flex-wrap gap-1.5">
                {(eventsub?.supportedSubscriptions || ['stream.online', 'stream.offline', 'channel.update']).map((sub) => (
                  <code key={sub} className="px-2 py-1 rounded bg-purple-500/10 text-purple-700 dark:text-purple-300 font-mono text-[11px]">
                    {sub}
                  </code>
                ))}
              </div>
              {!eventsub?.eventsubConfigured && (
                <p className="text-amber-700 dark:text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-lg p-2.5">
                  {isAr
                    ? 'يلزم ضبط متغير TWITCH_EVENTSUB_SECRET على السيرفر لتفعيل استقبال تنبيهات البث الموقعة.'
                    : 'Set TWITCH_EVENTSUB_SECRET in server environment secrets to activate live signed EventSub webhooks.'}
                </p>
              )}
            </section>

            <section className="rounded-xl border border-rose-500/30 bg-white dark:bg-[#111827] p-5 space-y-3 text-xs">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-sm font-bold flex items-center gap-2">
                  <Youtube className="w-4 h-4 text-rose-500" />
                  <span>{isAr ? 'مدير حصة YouTube Data API' : 'YouTube Quota Manager'}</span>
                </h3>
                <span className="font-mono text-[11px] text-slate-500">{quota?.dayKey || 'UTC Today'}</span>
              </div>
              <div className="space-y-1.5">
                <div className="flex justify-between font-mono text-[11px]">
                  <span>{isAr ? 'المستخدم اليوم' : 'Used Today'}: {quota?.usedToday ?? 0}</span>
                  <span>{isAr ? 'الحد اليومي' : 'Budget'}: {quota?.dailyBudget ?? 10000}</span>
                </div>
                <div className="h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                  <div className="h-full bg-rose-500" style={{ width: `${quota?.budgetPct ?? 0}%` }} />
                </div>
              </div>
              <p className="text-slate-600 dark:text-slate-400">
                {isAr
                  ? 'سياسة الترجمة: لا يوجد سحب (Scraping) أبداً — نقبل فقط ملفات SRT/VTT المرفوعة أو صلاحيات رسمية. رفع الفيديو يتم عبر قائمة تحقق تنقلك إلى YouTube Studio.'
                  : 'Caption policy: Zero scraping — only user-uploaded SRT/VTT or official API permissions. Video uploads use copy-ready checklists opening YouTube Studio.'}
              </p>
              <a
                href="https://studio.youtube.com/"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-rose-500/40 text-rose-600 dark:text-rose-400 font-medium hover:bg-rose-500/10"
              >
                {isAr ? 'فتح YouTube Studio' : 'Open YouTube Studio'}
              </a>
            </section>
          </div>
        )}

        {activeTab === 'separation' && (
          <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-start">
                <thead className="bg-slate-100 dark:bg-[#0B0F17] border-b border-slate-200 dark:border-slate-800 font-mono text-[11px]">
                  <tr>
                    <th className="p-3 text-start">{isAr ? 'نوع الربط' : 'Connection'}</th>
                    <th className="p-3 text-start">{isAr ? 'ما يمنحه فعلياً' : 'Actually Grants'}</th>
                    <th className="p-3 text-start">{isAr ? 'ما لا يمنحه أبداً' : 'NEVER Grants'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {SEPARATION_MATRIX.map((row) => (
                    <tr key={row.key}>
                      <td className="p-3 font-semibold">{isAr ? row.labelAr : row.labelEn}</td>
                      <td className="p-3 text-emerald-700 dark:text-emerald-300">{isAr ? row.grantsAr : row.grantsEn}</td>
                      <td className="p-3 text-rose-700 dark:text-rose-300">{isAr ? row.doesNotGrantAr : row.doesNotGrantEn}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}
      </main>
    </div>
  );
}
