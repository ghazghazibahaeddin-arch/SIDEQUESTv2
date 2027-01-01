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
import type { CentralIntegrationHealthItem, IntegrationEntityHealthItem } from '../../types/platform';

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
  usageTelemetryDelayed?: boolean;
}

interface EventSubResponse {
  ok: boolean;
  eventsubConfigured: boolean;
  eventsubState?: 'not_configured' | 'secret_configured' | 'delivery_verified';
  endpointVerified?: boolean;
  lastEventReceivedAt?: string | null;
  verifiedEventsCount?: number;
  supportedSubscriptions: string[];
  verificationMethod: string;
}

function StatusBadge({ state, detailedState }: { state: string; detailedState?: string }) {
  const label = detailedState?.toUpperCase();
  if (state === 'connected') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded font-mono text-[10px] border border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300">
        <CheckCircle2 className="w-3 h-3" /> {label === 'CONNECTED AND VERIFIED' ? 'VERIFIED' : label || 'CONNECTED'}
      </span>
    );
  }
  if (state === 'secret_configured' || detailedState === 'Secret Configured') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded font-mono text-[10px] border border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300">
        <Clock className="w-3 h-3" /> SECRET CONFIGURED
      </span>
    );
  }
  if (detailedState === 'Authorized') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded font-mono text-[10px] border border-sky-500/40 bg-sky-500/10 text-sky-700 dark:text-sky-300">
        <Clock className="w-3 h-3" /> AUTHORIZED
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
  const [verifyingAll, setVerifyingAll] = useState(false);
  const [lastVerifiedAt, setLastVerifiedAt] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [confirmDisconnectAllKey, setConfirmDisconnectAllKey] = useState<string | null>(null);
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

  // Item 67: real live batch verification button with verifiedAt timestamp
  const handleReverifyLive = async () => {
    if (!isAuthenticated) {
      await loadAll();
      return;
    }
    setVerifyingAll(true);
    setFeedback(null);
    try {
      const res = await apiFetch('/api/integrations/status', {
        method: 'POST',
        body: JSON.stringify({ action: 'reverify_live' }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        message?: string;
        error?: string;
        verifiedAt?: string;
        integrations?: CentralIntegrationHealthItem[];
      };
      if (json.integrations) setItems(json.integrations);
      if (json.verifiedAt) setLastVerifiedAt(json.verifiedAt);
      setFeedback(json.message || json.error || 'Live re-verification finished.');
      await loadAll();
    } catch {
      setFeedback(isAr ? 'تعذر إتمام الفحص الحي حالياً.' : 'Could not complete live re-verification right now.');
    } finally {
      setVerifyingAll(false);
    }
  };

  // Item 65 & 69-74: route testEndpoint cards properly and scope tests to connectionId/entityId
  const handleTest = async (
    item: CentralIntegrationHealthItem,
    entity?: IntegrationEntityHealthItem
  ) => {
    const opKey = entity ? `${item.key}:${entity.entityId}` : item.key;
    setBusyKey(opKey);
    setFeedback(null);
    try {
      const targetEndpoint = entity?.testEndpoint || item.testEndpoint;
      if (targetEndpoint === '/api/integrations/discord/webhook') {
        const res = await apiFetch('/api/integrations/discord/webhook', {
          method: 'POST',
          body: JSON.stringify({
            action: 'test',
            connectionId: entity?.connectionId ?? item.connectionId,
            serverId: entity?.metadata?.serverId ? Number(entity.metadata.serverId) : undefined,
          }),
        });
        const json = (await res.json().catch(() => ({}))) as { message?: string; error?: string; ok?: boolean };
        setFeedback(json.message || json.error || (res.ok ? 'Webhook test sent.' : 'Webhook test failed.'));
        await loadAll();
        return;
      }

      const res = await apiFetch('/api/integrations/status', {
        method: 'POST',
        body: JSON.stringify({
          key: item.key,
          action: 'test',
          connectionId: entity?.connectionId ?? item.connectionId,
          entityId: entity?.entityId ?? item.entityId,
          serverId: entity?.entityType === 'server' ? Number(entity.entityId) : undefined,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        message?: string;
        error?: string;
        integrations?: CentralIntegrationHealthItem[];
      };
      setFeedback(json.message || json.error || 'Connection check finished.');
      if (json.integrations) setItems(json.integrations);
    } catch {
      setFeedback(isAr ? 'فشل طلب الاختبار الحي.' : 'Live test request failed.');
    } finally {
      setBusyKey(null);
    }
  };

  // Items 70, 73, 100: per-entity disconnect + confirm guard for multi-entity disconnect all
  const handleDisconnect = async (
    item: CentralIntegrationHealthItem,
    entity?: IntegrationEntityHealthItem,
    confirmAll = false
  ) => {
    const activeEntities = (item.entities || []).filter((e) => e.canDisconnect);
    if (!entity && activeEntities.length > 1 && !confirmAll) {
      setConfirmDisconnectAllKey(item.key);
      return;
    }
    const opKey = entity ? `${item.key}:${entity.entityId}` : item.key;
    setBusyKey(opKey);
    setConfirmDisconnectAllKey(null);
    setFeedback(null);
    try {
      const res = await apiFetch('/api/integrations/status', {
        method: 'POST',
        body: JSON.stringify({
          key: item.key,
          action: 'disconnect',
          connectionId: entity?.connectionId,
          entityId: entity?.entityId,
          serverId: entity?.entityType === 'server' ? Number(entity.entityId) : undefined,
          confirmDisconnectAll: confirmAll,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        integrations?: CentralIntegrationHealthItem[];
        error?: string;
      };
      if (res.ok && json.integrations) {
        setItems(json.integrations);
        setFeedback(
          entity
            ? isAr
              ? `تم فصل "${entity.label}" بنجاح.`
              : `Disconnected "${entity.label}".`
            : isAr
              ? 'تم فصل الربط وإلغاء الصلاحية بنجاح.'
              : 'Integration disconnected and revoked.'
        );
      } else {
        setFeedback(json.error || 'Failed to disconnect.');
      }
    } catch {
      setFeedback(isAr ? 'فشل فصل الربط.' : 'Disconnect request failed.');
    } finally {
      setBusyKey(null);
    }
  };

  const eventsubBadgeState =
    eventsub?.eventsubState === 'delivery_verified'
      ? 'connected'
      : eventsub?.eventsubState === 'secret_configured' || eventsub?.eventsubConfigured
        ? 'secret_configured'
        : 'not_configured';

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
                  : 'We never mark an integration VERIFIED from a DB row or secret alone. OAuth login NEVER auto-grants YouTube Channel, Bot, GitHub App, or FXServer management permissions.'}
              </p>
              {lastVerifiedAt && (
                <p className="text-[11px] font-mono text-emerald-600 dark:text-emerald-400">
                  {isAr ? 'آخر فحص حي:' : 'Last live verification:'} {lastVerifiedAt}
                </p>
              )}
            </div>
            <button
              type="button"
              disabled={verifyingAll || loading}
              onClick={() => void handleReverifyLive()}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${verifyingAll || loading ? 'animate-spin' : ''}`} />
              <span>{verifyingAll ? (isAr ? 'جارٍ التحقق الحي...' : 'Verifying Live...') : isAr ? 'إعادة الفحص الحي' : 'Re-verify Live'}</span>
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
                {items.map((item) => {
                  const activeEntities = (item.entities || []).filter((e) => e.canDisconnect);
                  const hasMultiEntity = (item.entities?.length || 0) > 0;
                  return (
                    <article key={item.key} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-3">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="text-[10px] font-mono uppercase text-slate-500">
                            {item.category}
                            {item.scopeLevel ? ` · ${item.scopeLevel === 'entity' ? (isAr ? 'نطاق الكيان' : 'Entity-scoped') : item.scopeLevel === 'hybrid' ? (isAr ? 'حساب + هدف سيرفر' : 'Account + Target') : (isAr ? 'نطاق الحساب' : 'Account-level')}` : ''}
                          </p>
                          <h3 className="font-display text-sm font-bold">{item.name}</h3>
                        </div>
                        <StatusBadge state={item.state} detailedState={item.detailedState} />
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
                      {item.verifiedAt && (
                        <p className="text-[10px] font-mono text-emerald-600 dark:text-emerald-400">
                          {isAr ? 'موثق في:' : 'Verified:'} {item.verifiedAt}
                        </p>
                      )}

                      {/* Per-entity list (Items 68, 69, 70, 71, 73, 74, 100) */}
                      {hasMultiEntity && item.entities && (
                        <ul className="space-y-2 border-t border-slate-200/70 dark:border-slate-800 pt-2.5">
                          {item.entities.map((ent) => {
                            const entBusy = busyKey === `${item.key}:${ent.entityId}`;
                            return (
                              <li
                                key={`${item.key}:${ent.entityId}`}
                                className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] p-2.5 text-[11px] space-y-1.5"
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <span className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                                    {ent.label}
                                  </span>
                                  <StatusBadge state={ent.state} detailedState={ent.detailedState} />
                                </div>
                                <p className="text-slate-500 dark:text-slate-400">{ent.statusReason}</p>
                                {ent.lastSeenAt && (
                                  <p className="font-mono text-[10px] text-slate-400">
                                    {isAr ? 'آخر ظهور:' : 'Last seen:'} {ent.lastSeenAt}
                                  </p>
                                )}
                                {(ent.canTest || ent.canDisconnect) && (
                                  <div className="flex flex-wrap gap-1.5 pt-1">
                                    {ent.canTest && (
                                      <button
                                        type="button"
                                        disabled={entBusy}
                                        onClick={() => void handleTest(item, ent)}
                                        className="px-2 py-1 rounded border border-blue-500/40 text-blue-600 dark:text-blue-400 hover:bg-blue-500/10 disabled:opacity-50"
                                      >
                                        {entBusy ? (isAr ? 'جارٍ...' : 'Testing...') : isAr ? 'اختبار' : 'Test'}
                                      </button>
                                    )}
                                    {ent.canDisconnect && (
                                      <button
                                        type="button"
                                        disabled={entBusy}
                                        onClick={() => void handleDisconnect(item, ent)}
                                        className="px-2 py-1 rounded border border-rose-500/40 text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 disabled:opacity-50"
                                      >
                                        {isAr ? 'فصل هذا العنصر' : 'Disconnect'}
                                      </button>
                                    )}
                                  </div>
                                )}
                              </li>
                            );
                          })}
                        </ul>
                      )}

                      <p className="text-[11px] text-slate-500 border-t border-slate-200/70 dark:border-slate-800 pt-2">
                        {item.privacyNote}
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {item.canTest && !hasMultiEntity && (
                          <button
                            type="button"
                            disabled={busyKey === item.key}
                            onClick={() => void handleTest(item)}
                            className="px-3 py-1.5 rounded-lg border border-blue-500/40 text-blue-600 dark:text-blue-400 text-xs font-medium hover:bg-blue-500/10 disabled:opacity-50"
                          >
                            {busyKey === item.key ? (isAr ? 'جارٍ الفحص...' : 'Testing...') : isAr ? 'اختبار حي' : 'Test Live'}
                          </button>
                        )}
                        {item.canDisconnect && (!hasMultiEntity || activeEntities.length > 1) && (
                          confirmDisconnectAllKey === item.key ? (
                            <div className="flex flex-wrap items-center gap-2 text-[11px] bg-rose-500/10 border border-rose-500/35 rounded-lg px-2.5 py-1.5">
                              <span className="text-rose-700 dark:text-rose-300 font-medium">
                                {isAr
                                  ? `فصل جميع (${activeEntities.length}) اتصالات؟`
                                  : `Disconnect all ${activeEntities.length}?`}
                              </span>
                              <button
                                type="button"
                                onClick={() => void handleDisconnect(item, undefined, true)}
                                className="px-2 py-0.5 rounded bg-rose-600 text-white font-semibold"
                              >
                                {isAr ? 'تأكيد' : 'Confirm All'}
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDisconnectAllKey(null)}
                                className="px-2 py-0.5 rounded border border-slate-300 dark:border-slate-700"
                              >
                                {isAr ? 'إلغاء' : 'Cancel'}
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              disabled={busyKey === item.key}
                              onClick={() => void handleDisconnect(item)}
                              className="px-3 py-1.5 rounded-lg border border-rose-500/40 text-rose-600 dark:text-rose-400 text-xs font-medium hover:bg-rose-500/10 disabled:opacity-50"
                            >
                              {activeEntities.length > 1
                                ? isAr
                                  ? `فصل الكل (${activeEntities.length})`
                                  : `Disconnect All (${activeEntities.length})`
                                : isAr
                                  ? 'فصل وإلغاء'
                                  : 'Disconnect'}
                            </button>
                          )
                        )}
                      </div>
                    </article>
                  );
                })}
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
                <StatusBadge
                  state={eventsubBadgeState}
                  detailedState={
                    eventsub?.eventsubState === 'delivery_verified'
                      ? 'Connected and Verified'
                      : eventsub?.eventsubState === 'secret_configured' || eventsub?.eventsubConfigured
                        ? 'Secret Configured'
                        : undefined
                  }
                />
              </div>
              <p className="text-slate-600 dark:text-slate-400">
                {eventsub?.verificationMethod || 'HMAC-SHA256 + 10m replay window + message-id deduplication + atomic lease'}
              </p>
              <div className="flex flex-wrap gap-1.5">
                {(eventsub?.supportedSubscriptions || ['stream.online', 'stream.offline', 'channel.update']).map((sub) => (
                  <code key={sub} className="px-2 py-1 rounded bg-purple-500/10 text-purple-700 dark:text-purple-300 font-mono text-[11px]">
                    {sub}
                  </code>
                ))}
              </div>
              {eventsub?.eventsubState === 'delivery_verified' && eventsub.lastEventReceivedAt ? (
                <p className="text-emerald-700 dark:text-emerald-300 bg-emerald-500/10 border border-emerald-500/30 rounded-lg p-2.5 font-mono text-[11px]">
                  {isAr
                    ? `تم استلام ${eventsub.verifiedEventsCount ?? 0} حدث موثّق — آخر حدث: ${eventsub.lastEventReceivedAt}`
                    : `${eventsub.verifiedEventsCount ?? 0} verified delivery(ies) received — latest: ${eventsub.lastEventReceivedAt}`}
                </p>
              ) : eventsub?.eventsubConfigured ? (
                <p className="text-amber-700 dark:text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-lg p-2.5">
                  {isAr
                    ? 'تم ضبط TWITCH_EVENTSUB_SECRET فقط — لم يتم التحقق من اشتراك أو استلام حدث موقع حي بعد.'
                    : 'Secret configured only — no live signed EventSub delivery or subscription has been verified yet.'}
                </p>
              ) : (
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
              {quota?.usageTelemetryDelayed && (
                <p className="text-amber-700 dark:text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-lg p-2">
                  {isAr
                    ? 'تنبيه: تسجيل قياس الحصة متأخر مؤقتًا — قد لا يعكس العداد آخر عملية بحث.'
                    : 'Warning: usage telemetry logging is temporarily delayed — the meter may lag behind recent API calls.'}
                </p>
              )}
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
