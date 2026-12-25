'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  CheckCircle2,
  Download,
  Lock,
  Scale,
  ShieldCheck,
  Trash2,
  Unlink,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import {
  CURRENT_POLICY_VERSION,
  PRIVACY_SECTIONS,
  TERMS_SECTIONS,
} from '../../lib/legal';
import { AuthPortalModal } from '../AuthPortalModal';

interface PrivacyApiState {
  policyVersion: string;
  authenticated: boolean;
  setupRequired?: boolean;
  acceptance: { version: string | null; acceptedAt: string; current: boolean } | null;
  privacy: {
    messagePrivacy: string;
    playerPassPublic: boolean;
    playerPassPrivacy: Record<string, boolean>;
  } | null;
  connections: Array<{
    kind: 'integration' | 'youtube' | 'obs' | 'blender';
    id: number;
    label: string;
    detail: string;
    status: string;
  }>;
}

const PASS_FIELDS: Array<{ key: string; en: string; ar: string }> = [
  { key: 'showBio', en: 'Bio', ar: 'النبذة' },
  { key: 'showRoles', en: 'Roles', ar: 'الأدوار' },
  { key: 'showOAuthAccounts', en: 'Linked Accounts', ar: 'الحسابات المربوطة' },
  { key: 'showPortfolioLinks', en: 'Portfolio Links', ar: 'روابط الأعمال' },
  { key: 'showCommunities', en: 'Communities', ar: 'المجتمعات' },
  { key: 'showCredentials', en: 'Credentials', ar: 'الشهادات' },
  { key: 'showContributionLedger', en: 'Contribution Ledger', ar: 'سجل المساهمات' },
  { key: 'showProjectsAndAssets', en: 'Projects & Assets', ar: 'المشاريع والأصول' },
];

export function PrivacyPoliciesView({ initialTab }: { initialTab: 'privacy' | 'terms' }) {
  const { locale, isAuthenticated, authReady, apiFetch, openAuthModal, logout, pushToast } = useAuth();
  const isAr = locale === 'ar';
  const [tab, setTab] = useState<'privacy' | 'terms'>(initialTab);
  const [state, setState] = useState<PrivacyApiState | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);
  const [acceptPrivacy, setAcceptPrivacy] = useState(false);
  const [acceptTerms, setAcceptTerms] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState('');

  const loadState = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch('/api/privacy', { cache: 'no-store' });
      const json = (await res.json().catch(() => null)) as PrivacyApiState | null;
      if (res.ok && json) setState(json);
    } finally {
      setLoading(false);
    }
  }, [apiFetch]);

  useEffect(() => {
    if (!authReady) return;
    const id = window.setTimeout(() => {
      void loadState();
    }, 0);
    return () => window.clearTimeout(id);
  }, [authReady, isAuthenticated, loadState]);

  const handleAcceptPolicies = async () => {
    if (!isAuthenticated) {
      openAuthModal('signin');
      return;
    }
    setBusy('accept');
    setFeedback(null);
    try {
      const res = await apiFetch('/api/privacy', {
        method: 'POST',
        body: JSON.stringify({
          action: 'accept_policies',
          privacyAccepted: acceptPrivacy,
          termsAccepted: acceptTerms,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ tone: 'error', text: json.error || 'Could not record consent.' });
        return;
      }
      setFeedback({
        tone: 'success',
        text: isAr
          ? `تم توثيق موافقتك على إصدار السياسات ${CURRENT_POLICY_VERSION} في قاعدة البيانات.`
          : `Policy consent recorded in the database for version ${CURRENT_POLICY_VERSION}.`,
      });
      await loadState();
    } finally {
      setBusy(null);
    }
  };

  const handleUpdatePrivacy = async (patch: Record<string, unknown>) => {
    setBusy('privacy');
    setFeedback(null);
    try {
      const res = await apiFetch('/api/privacy', {
        method: 'POST',
        body: JSON.stringify({ action: 'update_privacy', ...patch }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ tone: 'error', text: json.error || 'Failed to save privacy setting.' });
        return;
      }
      setState((prev) => (prev ? { ...prev, privacy: json.privacy } : prev));
      pushToast(isAr ? 'تم حفظ إعداد الخصوصية' : 'Privacy setting saved', 'success');
    } finally {
      setBusy(null);
    }
  };

  const handleDisconnect = async (kind: string, id: number) => {
    setBusy(`${kind}-${id}`);
    setFeedback(null);
    try {
      const res = await apiFetch('/api/privacy', {
        method: 'POST',
        body: JSON.stringify({ action: 'disconnect_connection', kind, id }),
      });
      if (!res.ok) {
        const json = await res.json().catch(() => ({}));
        setFeedback({ tone: 'error', text: json.error || 'Failed to revoke connection.' });
        return;
      }
      pushToast(isAr ? 'تم فصل الربط الخارجي' : 'Connection revoked', 'success');
      await loadState();
    } finally {
      setBusy(null);
    }
  };

  const handleExport = async () => {
    setBusy('export');
    try {
      const res = await apiFetch('/api/me?export=1');
      if (!res.ok) {
        setFeedback({ tone: 'error', text: isAr ? 'سجّل الدخول لتصدير بياناتك.' : 'Sign in to export your data.' });
        return;
      }
      const blob = new Blob([await res.text()], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `sidequest-data-export-${CURRENT_POLICY_VERSION}.json`;
      a.click();
      URL.revokeObjectURL(url);
      pushToast(isAr ? 'تم تنزيل نسخة بياناتك' : 'Data export downloaded', 'success');
    } finally {
      setBusy(null);
    }
  };

  const handleDeleteAccount = async () => {
    if (deleteConfirm.trim().toUpperCase() !== 'DELETE') {
      setFeedback({
        tone: 'error',
        text: isAr ? 'اكتب كلمة DELETE للتأكيد قبل الحذف.' : 'Type DELETE exactly to confirm permanent account deletion.',
      });
      return;
    }
    setBusy('delete');
    setFeedback(null);
    try {
      const res = await apiFetch('/api/me', { method: 'DELETE' });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ tone: 'error', text: json.error || 'Account deletion failed.' });
        return;
      }
      await logout();
      setDeleteConfirm('');
      setFeedback({
        tone: 'success',
        text: isAr ? 'تم حذف حسابك وإبطال جلساتك بنجاح.' : 'Your account has been deleted and active sessions revoked.',
      });
    } finally {
      setBusy(null);
    }
  };

  const sections = tab === 'privacy' ? PRIVACY_SECTIONS : TERMS_SECTIONS;

  return (
    <div
      dir={isAr ? 'rtl' : 'ltr'}
      className="min-h-screen bg-slate-50 dark:bg-[#0B0F17] text-slate-900 dark:text-slate-100"
    >
      <header className="sticky top-0 z-30 border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-[#0B0F17]/95 backdrop-blur">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <Link
              href="/"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
            >
              <ArrowLeft className="w-3.5 h-3.5 rtl:rotate-180" />
              <span>{isAr ? 'الرئيسية' : 'Home'}</span>
            </Link>
            <div className="min-w-0">
              <h1 className="font-display text-sm sm:text-base font-bold truncate flex items-center gap-2">
                <Scale className="w-4 h-4 text-blue-500 shrink-0" />
                <span>{isAr ? 'الخصوصية وسياسات المنصة' : 'Privacy & Platform Policies'}</span>
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2 text-xs shrink-0">
            <span className="hidden sm:inline font-mono text-[10px] px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-500">
              v{CURRENT_POLICY_VERSION}
            </span>
            {!isAuthenticated && (
              <button
                type="button"
                onClick={() => openAuthModal('signin')}
                className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-medium"
              >
                {isAr ? 'تسجيل الدخول' : 'Sign In'}
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-4 sm:px-6 py-8 space-y-6">
        {/* Tabs */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setTab('privacy')}
            className={`px-4 py-2 rounded-lg text-xs font-semibold border transition-colors ${
              tab === 'privacy'
                ? 'bg-blue-600 text-white border-blue-600'
                : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            {isAr ? 'سياسة الخصوصية والتحكم بالبيانات' : 'Privacy Policy & Controls'}
          </button>
          <button
            type="button"
            onClick={() => setTab('terms')}
            className={`px-4 py-2 rounded-lg text-xs font-semibold border transition-colors ${
              tab === 'terms'
                ? 'bg-blue-600 text-white border-blue-600'
                : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            {isAr ? 'الشروط وسياسات الاستخدام والامتثال' : 'Terms, Billing & Cfx Policies'}
          </button>
        </div>

        {feedback && (
          <div
            role="status"
            className={`rounded-xl border px-4 py-3 text-xs ${
              feedback.tone === 'success'
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                : 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300'
            }`}
          >
            {feedback.text}
          </div>
        )}

        {/* Policy Consent Record Box (real PostgreSQL audit_logs verification) */}
        <section className="rounded-xl border border-blue-500/35 bg-blue-500/[0.06] p-5 space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 font-semibold text-blue-900 dark:text-blue-200">
              <ShieldCheck className="w-4 h-4 text-blue-500 shrink-0" />
              <span>
                {isAr
                  ? `سجل الموافقة الفعلي على السياسات (الإصدار ${CURRENT_POLICY_VERSION})`
                  : `Server-Recorded Policy Consent (Version ${CURRENT_POLICY_VERSION})`}
              </span>
            </div>
            {state?.acceptance?.current && (
              <span className="inline-flex items-center gap-1 font-mono text-[11px] px-2.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 text-emerald-700 dark:text-emerald-300">
                <CheckCircle2 className="w-3.5 h-3.5" />
                {isAr ? 'موافق ومسجّل' : 'Accepted'} · {state.acceptance.acceptedAt.slice(0, 10)}
              </span>
            )}
          </div>

          {!isAuthenticated ? (
            <p className="text-slate-600 dark:text-slate-300">
              {isAr
                ? 'سجّل الدخول لتسجيل موافقتك فعلياً وإدارة إعدادات الخصوصية وتصدير أو حذف بياناتك.'
                : 'Sign in to record policy acceptance, manage live privacy toggles, revoke connections, export your data, or delete your account.'}
            </p>
          ) : state?.acceptance?.current ? (
            <p className="text-emerald-800 dark:text-emerald-200">
              {isAr
                ? 'موافقتك على سياسة الخصوصية والشروط محفوظة في سجل التدقيق على الخادم.'
                : 'Your acceptance of the current Privacy Policy and Terms & Policies is recorded in our server audit log.'}
            </p>
          ) : (
            <div className="space-y-3 pt-1">
              <label className="flex items-start gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={acceptPrivacy}
                  onChange={(e) => setAcceptPrivacy(e.target.checked)}
                  className="mt-0.5"
                />
                <span>
                  {isAr ? 'قرأتُ وأوافق على سياسة الخصوصية ومعالجة البيانات.' : 'I have read and accept the Privacy Policy.'}
                </span>
              </label>
              <label className="flex items-start gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={acceptTerms}
                  onChange={(e) => setAcceptTerms(e.target.checked)}
                  className="mt-0.5"
                />
                <span>
                  {isAr
                    ? 'قرأتُ وأوافق على الشروط وسياسات الدفع وامتثال Cfx.re / FIXLOOP.'
                    : 'I have read and accept the Terms, Whop Billing, Cfx.re, and FIXLOOP Policies.'}
                </span>
              </label>
              <button
                type="button"
                disabled={!acceptPrivacy || !acceptTerms || busy === 'accept'}
                onClick={() => void handleAcceptPolicies()}
                className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white font-semibold"
              >
                {busy === 'accept'
                  ? isAr ? 'جارٍ الحفظ...' : 'Recording...'
                  : isAr ? 'تأكيد وتسجيل الموافقة' : 'Record Policy Acceptance'}
              </button>
            </div>
          )}
        </section>

        {/* Policy Content Sections */}
        <section className="space-y-4">
          {sections.map((sec) => (
            <article
              key={sec.id}
              id={sec.id}
              className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-2.5"
            >
              <h2 className="font-display text-base font-bold">{isAr ? sec.titleAr : sec.titleEn}</h2>
              <ul className="space-y-1.5 text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed list-disc ps-5">
                {(isAr ? sec.bodyAr : sec.bodyEn).map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </article>
          ))}
        </section>

        {/* Interactive Real Privacy Controls (Authenticated Users) */}
        {isAuthenticated && !loading && state?.privacy && (
          <section className="space-y-4 pt-2">
            <h2 className="font-display text-lg font-bold flex items-center gap-2">
              <Lock className="w-5 h-5 text-blue-500" />
              <span>{isAr ? 'أدوات الخصوصية الفعلية لحسابك' : 'Live Account Privacy Controls'}</span>
            </h2>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* DM & Player Pass Visibility */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-4 text-xs">
                <div className="space-y-1.5">
                  <label htmlFor="dm-privacy-sel" className="font-semibold block">
                    {isAr ? 'من يمكنه مراسلتك مباشرة (DM)؟' : 'Who can send you direct messages?'}
                  </label>
                  <select
                    id="dm-privacy-sel"
                    disabled={busy === 'privacy'}
                    value={state.privacy.messagePrivacy}
                    onChange={(e) => void handleUpdatePrivacy({ messagePrivacy: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17]"
                  >
                    <option value="everyone">{isAr ? 'الجميع' : 'Everyone'}</option>
                    <option value="friends">{isAr ? 'الأصدقاء فقط' : 'Friends only'}</option>
                    <option value="followed">{isAr ? 'المتابَعون فقط' : 'People I follow'}</option>
                    <option value="nobody">{isAr ? 'لا أحد' : 'Nobody'}</option>
                  </select>
                </div>

                <label className="flex items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-slate-800 cursor-pointer">
                  <span className="font-semibold">
                    {isAr ? 'إظهار بطاقة اللاعب (Player Pass) للعامة' : 'Public Player Pass profile'}
                  </span>
                  <input
                    type="checkbox"
                    disabled={busy === 'privacy'}
                    checked={state.privacy.playerPassPublic}
                    onChange={(e) => void handleUpdatePrivacy({ playerPassPublic: e.target.checked })}
                  />
                </label>

                <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                  {PASS_FIELDS.map((f) => (
                    <label key={f.key} className="flex items-center gap-2 cursor-pointer text-[11px]">
                      <input
                        type="checkbox"
                        disabled={busy === 'privacy'}
                        checked={Boolean(state.privacy?.playerPassPrivacy?.[f.key])}
                        onChange={(e) =>
                          void handleUpdatePrivacy({
                            playerPassPrivacy: {
                              ...state.privacy!.playerPassPrivacy,
                              [f.key]: e.target.checked,
                            },
                          })
                        }
                      />
                      <span>{isAr ? f.ar : f.en}</span>
                    </label>
                  ))}
                </div>
              </div>

              {/* Linked Accounts & Data Export */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-4 text-xs">
                <div className="space-y-2">
                  <h3 className="font-semibold">
                    {isAr
                      ? `الحسابات والجسور المربوطة (${state.connections.length})`
                      : `Connected Accounts & Bridges (${state.connections.length})`}
                  </h3>
                  {state.connections.length === 0 ? (
                    <p className="text-slate-500">
                      {isAr ? 'لا توجد حسابات خارجية مربوطة حالياً.' : 'No active external integrations linked.'}
                    </p>
                  ) : (
                    <div className="space-y-2 max-h-40 overflow-y-auto">
                      {state.connections.map((c) => (
                        <div
                          key={`${c.kind}-${c.id}`}
                          className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 dark:border-slate-800 px-3 py-2"
                        >
                          <div className="min-w-0">
                            <p className="font-medium truncate">{c.label}</p>
                            <p className="text-[10px] font-mono text-slate-500 truncate">{c.detail}</p>
                          </div>
                          <button
                            type="button"
                            disabled={busy === `${c.kind}-${c.id}`}
                            onClick={() => void handleDisconnect(c.kind, c.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-rose-500/40 text-rose-500 hover:bg-rose-500/10 shrink-0"
                          >
                            <Unlink className="w-3 h-3" />
                            <span>{isAr ? 'فصل' : 'Revoke'}</span>
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
                  <h3 className="font-semibold">{isAr ? 'تصدير بياناتك' : 'Export Your Data'}</h3>
                  <button
                    type="button"
                    disabled={busy === 'export'}
                    onClick={() => void handleExport()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 font-medium"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>{isAr ? 'تنزيل نسخة JSON من بياناتي' : 'Download JSON Data Export'}</span>
                  </button>
                </div>
              </div>
            </div>

            {/* Danger Zone: Real Account Deletion */}
            <div className="rounded-xl border border-rose-500/40 bg-rose-500/[0.06] p-5 space-y-3 text-xs">
              <h3 className="font-display text-sm font-bold text-rose-600 dark:text-rose-400 flex items-center gap-2">
                <Trash2 className="w-4 h-4" />
                <span>{isAr ? 'حذف الحساب نهائياً' : 'Permanent Account Deletion'}</span>
              </h3>
              <p className="text-slate-600 dark:text-slate-300">
                {isAr
                  ? 'هذا الإجراء حقيقي ولا يمكن التراجع عنه: يبطل جلساتك، يحذف ارتباطات OAuth و OBS و Blender و YouTube، ويزيل أو يخفي هويتك في قاعدة البيانات.'
                  : 'This permanently revokes your sessions, removes OAuth/OBS/Blender/YouTube connections, and deletes or anonymizes your records in PostgreSQL.'}
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  value={deleteConfirm}
                  onChange={(e) => setDeleteConfirm(e.target.value)}
                  placeholder={isAr ? 'اكتب DELETE للتأكيد' : 'Type DELETE to confirm'}
                  className="px-3 py-2 rounded-lg border border-rose-500/40 bg-white dark:bg-[#0B0F17] font-mono text-xs"
                />
                <button
                  type="button"
                  disabled={busy === 'delete' || deleteConfirm.trim().toUpperCase() !== 'DELETE'}
                  onClick={() => void handleDeleteAccount()}
                  className="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white font-semibold"
                >
                  {busy === 'delete'
                    ? isAr ? 'جارٍ الحذف...' : 'Deleting...'
                    : isAr ? 'حذف حسابي الآن' : 'Delete My Account'}
                </button>
              </div>
            </div>
          </section>
        )}
      </main>
      <AuthPortalModal onSuccess={loadState} />
    </div>
  );
}
