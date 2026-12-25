'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { AnimatePresence, motion } from 'motion/react';
import {
  X,
  LogIn,
  UserPlus,
  Server,
  Code2,
  Gamepad2,
  Video,
  Box,
  Users,
  ShieldCheck,
  Mail,
  KeyRound,
  AlertCircle,
  CheckCircle2,
} from 'lucide-react';
import { useAuth, type OAuthLaunchResult, type RegistrationOnboardingPayload } from '../context/AuthContext';
import { useModalFocusTrap } from '../lib/useModalFocusTrap';

interface RoleOption {
  role: string;
  workspace: string;
  titleEn: string;
  titleAr: string;
  descEn: string;
  descAr: string;
  starterPlaceholder?: string;
  starterPlaceholderAr?: string;
  icon: React.ComponentType<{ className?: string }>;
}

const ROLE_CARDS: RoleOption[] = [
  {
    role: 'Player',
    workspace: 'player',
    titleEn: 'Regular Player',
    titleAr: 'لاعب عادي',
    descEn: 'Portable Player Pass, report server bugs, confirm fixes, and join communities.',
    descAr: 'بطاقة لاعب متنقلة، الإبلاغ عن أخطاء السيرفرات، تأكيد الإصلاحات، والانضمام للمجتمعات.',
    icon: Gamepad2,
  },
  {
    role: 'Server Owner',
    workspace: 'server_os',
    titleEn: 'Server Owner / Admin',
    titleAr: 'صاحب سيرفر / إدارة',
    descEn: 'Server OS diagnostics, public status pages, /sqreport FiveM resource, and team RBAC.',
    descAr: 'تشخيصات Server OS، صفحات الحالة العامة، سكربت /sqreport لـ FiveM، وصلاحيات الفريق.',
    starterPlaceholder: 'Your FiveM Server Name (optional)',
    starterPlaceholderAr: 'اسم سيرفر FiveM الخاص بك (اختياري)',
    icon: Server,
  },
  {
    role: 'Developer',
    workspace: 'developer_workbench',
    titleEn: 'Script / Resource Developer',
    titleAr: 'مطور سكربتات',
    descEn: 'Resource profiles, 7-signal Compatibility Lab, GitHub release sync, and FIXLOOP triage.',
    descAr: 'ملفات السكربتات، مختبر التوافق، مزامنة إصدارات GitHub، وفرز بلاغات FIXLOOP.',
    icon: Code2,
  },
  {
    role: 'Creator',
    workspace: 'creator_hub',
    titleEn: 'Creator / Streamer',
    titleAr: 'صانع محتوى / ستريمر',
    descEn: 'Public campaigns, OBS standings overlay, Twitch link, and Clip Studio.',
    descAr: 'حملات عامة، أوفرلاي OBS مباشر، ربط Twitch و YouTube، واستوديو المقاطع.',
    icon: Video,
  },
  {
    role: '3D Artist',
    workspace: 'asset_studio',
    titleEn: '3D / MLO Artist',
    titleAr: 'مصمم ثلاثي الأبعاد / MLO',
    descEn: 'Asset QA checklists, polygon/LOD specs, and collaboration task boards.',
    descAr: 'فحص جودة الأصول ثلاثية الأبعاد، مواصفات المضلعات و LOD، ولوحات مهام الفريق.',
    icon: Box,
  },
  {
    role: 'Community Owner',
    workspace: 'community_os',
    titleEn: 'Community Owner',
    titleAr: 'مدير مجتمع',
    descEn: 'Community channels, member onboarding, events calendar, and scoped ticket system.',
    descAr: 'قنوات المجتمع، تهيئة الأعضاء، تقويم الفعاليات، ونظام تذاكر الدعم.',
    starterPlaceholder: 'Your Community Name (optional)',
    starterPlaceholderAr: 'اسم مجتمعك (اختياري)',
    icon: Users,
  },
  {
    role: 'Managed Provider',
    workspace: 'managed_ops',
    titleEn: 'Managed Hosting Provider',
    titleAr: 'مزود استضافة مُدارة',
    descEn: 'Multi-tenant client server tracking, backup schedules, and authorized agent webhooks.',
    descAr: 'إدارة سيرفرات العملاء، جداول النسخ الاحتياطي، وربط وكلاء التشغيل المعتمدين.',
    icon: ShieldCheck,
  },
];

export function AuthPortalPanel({
  initialTab = 'signin',
  isModal = false,
  onClose,
  onSuccess,
}: {
  initialTab?: 'signin' | 'register';
  isModal?: boolean;
  onClose?: () => void;
  onSuccess?: () => Promise<void> | void;
}) {
  const {
    locale,
    signInWithEmail,
    registerWithEmail,
    sendPasswordReset,
    resendConfirmationEmail,
    launchOAuthPopup,
    pushToast,
  } = useAuth();

  const [tab, setTab] = useState<'signin' | 'register'>(initialTab);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [handle, setHandle] = useState('');
  const [primaryRole, setPrimaryRole] = useState<string>('Player');
  const [extraRoles, setExtraRoles] = useState<string[]>(['Player']);
  const [framework, setFramework] = useState('Qbox');
  const [language, setLanguage] = useState(locale === 'ar' ? 'Arabic' : 'English');
  const [starterName, setStarterName] = useState('');

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<'email' | 'password' | 'displayName', boolean>>>({});
  const [oauthDiagnostic, setOauthDiagnostic] = useState<OAuthLaunchResult | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);
  const [pendingConfirmationEmail, setPendingConfirmationEmail] = useState<string | null>(null);
  const isAr = locale === 'ar';

  const selectedRoleCard = ROLE_CARDS.find((r) => r.role === primaryRole) || ROLE_CARDS[0];

  const selectPrimaryRole = (role: string) => {
    setPrimaryRole(role);
    setExtraRoles((prev) => (prev.includes(role) ? prev : [role, ...prev]));
  };

  const toggleExtraRole = (role: string) => {
    setExtraRoles((prev) => {
      if (prev.includes(role)) {
        if (role === primaryRole || prev.length === 1) return prev;
        return prev.filter((r) => r !== role);
      }
      return [...prev, role];
    });
  };

  const buildRegistrationPayload = (): RegistrationOnboardingPayload => ({
    displayName: displayName.trim() || undefined,
    handle: handle.trim() || undefined,
    primaryRole,
    roles: extraRoles.includes(primaryRole) ? extraRoles : [primaryRole, ...extraRoles],
    activeWorkspace: selectedRoleCard.workspace,
    frameworks: [framework],
    languages: [language],
    starterWorkspaceName: starterName.trim() || undefined,
    locale,
  });

  const finishSuccess = async () => {
    if (onSuccess) await onSuccess();
    if (onClose) onClose();
  };

  const handleEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfoMsg(null);
    setOauthDiagnostic(null);
    setFieldErrors({});

    const nextFieldErrors: Partial<Record<'email' | 'password' | 'displayName', boolean>> = {};
    const cleanEmail = email.trim();
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      nextFieldErrors.email = true;
    }
    if (!password || password.length < 6) {
      nextFieldErrors.password = true;
    }
    if (tab === 'register' && !displayName.trim()) {
      nextFieldErrors.displayName = true;
    }
    if (Object.keys(nextFieldErrors).length > 0) {
      setFieldErrors(nextFieldErrors);
      if (nextFieldErrors.displayName) {
        setError(
          isAr
            ? 'الاسم الظاهر مطلوب لإنشاء هويتك على SIDEQUEST.'
            : 'Display Name is required to create your SIDEQUEST identity.'
        );
      } else if (nextFieldErrors.email) {
        setError(isAr ? 'أدخل عنوان بريد إلكتروني صحيح.' : 'Enter a valid email address.');
      } else {
        setError(
          isAr
            ? 'يجب أن تتكون كلمة المرور من 6 أحرف على الأقل.'
            : 'Password must be at least 6 characters.'
        );
      }
      return;
    }

    setBusy(true);
    try {
      if (tab === 'signin') {
        await signInWithEmail(cleanEmail, password);
        await finishSuccess();
      } else {
        const regResult = await registerWithEmail({
          email: cleanEmail,
          password,
          registration: buildRegistrationPayload(),
        });
        if (regResult.requiresEmailConfirmation) {
          setPendingConfirmationEmail(cleanEmail);
          setInfoMsg(
            regResult.message ||
              `Confirmation email sent to ${cleanEmail}. Open the link in your inbox to activate your SIDEQUEST account.`
          );
        } else {
          await finishSuccess();
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setBusy(false);
    }
  };

  const handleResendConfirmation = async () => {
    const targetEmail = (pendingConfirmationEmail || email).trim();
    if (!targetEmail) return;
    setError(null);
    setBusy(true);
    try {
      const msg = await resendConfirmationEmail(targetEmail);
      setInfoMsg(msg);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to resend confirmation email.');
    } finally {
      setBusy(false);
    }
  };

  const handlePasswordReset = async () => {
    if (!email.trim()) {
      setError(
        isAr
          ? 'أدخل بريدك الإلكتروني أولاً لاستلام رابط إعادة تعيين كلمة المرور.'
          : 'Enter your account email address first to receive a password reset link.'
      );
      return;
    }
    setError(null);
    setPendingConfirmationEmail(null);
    setBusy(true);
    try {
      await sendPasswordReset(email);
      setInfoMsg(
        isAr
          ? `تم إرسال رابط إعادة تعيين كلمة المرور إلى ${email.trim()}. تفقد بريدك الوارد.`
          : `Password reset email sent to ${email.trim()}. Check your inbox to set a new password.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : isAr ? 'تعذّر إرسال رسالة إعادة التعيين' : 'Unable to send reset email');
    } finally {
      setBusy(false);
    }
  };

  const handleCustomOAuth = async (provider: 'discord' | 'github' | 'twitch') => {
    setError(null);
    setOauthDiagnostic(null);
    setBusy(true);
    try {
      const res = await launchOAuthPopup({
        provider,
        mode: 'signin',
        registration: tab === 'register' ? buildRegistrationPayload() : undefined,
      });
      if (!res.ok) {
        if (res.configured === false || res.popupBlocked) {
          setOauthDiagnostic(res);
        }
        setError(res.error || `${provider} OAuth failed`);
      } else {
        await finishSuccess();
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="w-full max-w-3xl rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0E1420] shadow-2xl overflow-hidden">
      {/* Header */}
      <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
        <div>
          <p className="text-[11px] font-mono text-blue-600 dark:text-blue-400">
            SIDEQUEST NETWORK IDENTITY
          </p>
          <h2 id="auth-portal-title" className="font-display text-lg font-bold text-slate-900 dark:text-white">
            {tab === 'signin'
              ? locale === 'ar'
                ? 'تسجيل الدخول إلى حسابك'
                : 'Sign In to SIDEQUEST NETWORK'
              : locale === 'ar'
              ? 'إنشاء حساب واختيار دورك على المنصة'
              : 'Create Account & Choose Your Role'}
          </h2>
        </div>
        {isModal && onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close authentication portal"
            className="p-2 rounded-lg text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* Mode Switcher */}
      <div className="px-6 pt-4">
        <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-[#131B2B] border border-slate-200 dark:border-slate-800">
          <button
            type="button"
            onClick={() => {
              setTab('signin');
              setError(null);
              setInfoMsg(null);
              setPendingConfirmationEmail(null);
              setFieldErrors({});
              setOauthDiagnostic(null);
            }}
            className={`py-2 rounded-lg text-xs font-semibold flex items-center justify-center gap-2 transition-colors ${
              tab === 'signin'
                ? 'bg-white dark:bg-blue-600 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            <LogIn className="w-3.5 h-3.5" />
            <span>{locale === 'ar' ? 'تسجيل الدخول' : 'Sign In'}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setTab('register');
              setError(null);
              setInfoMsg(null);
              setPendingConfirmationEmail(null);
              setFieldErrors({});
              setOauthDiagnostic(null);
            }}
            className={`py-2 rounded-lg text-xs font-semibold flex items-center justify-center gap-2 transition-colors ${
              tab === 'register'
                ? 'bg-white dark:bg-blue-600 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            <UserPlus className="w-3.5 h-3.5" />
            <span>{locale === 'ar' ? 'حساب جديد (حسب دورك)' : 'Create Account (Pick Role)'}</span>
          </button>
        </div>
      </div>

      <div className="p-6 space-y-5 max-h-[80vh] overflow-y-auto">
        {error && (
          <div className="p-3 rounded-lg border border-rose-500/40 bg-rose-500/10 text-xs text-rose-600 dark:text-rose-400 flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <div className="space-y-1.5">
              <p className="font-medium">{error}</p>
              {oauthDiagnostic?.popupUrl && (
                <a
                  href={oauthDiagnostic.popupUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-medium"
                >
                  <span>{isAr ? 'متابعة التسجيل في نافذة جديدة ←' : 'Continue OAuth in New Tab →'}</span>
                </a>
              )}
            </div>
          </div>
        )}

        {infoMsg && (
          <div className="p-3 rounded-lg border border-emerald-500/40 bg-emerald-500/10 text-xs text-emerald-700 dark:text-emerald-400 flex items-start justify-between gap-3">
            <div className="flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{infoMsg}</span>
            </div>
            {pendingConfirmationEmail && (
              <button
                type="button"
                disabled={busy}
                onClick={handleResendConfirmation}
                className="px-2.5 py-1 rounded-md border border-emerald-500/40 hover:bg-emerald-500/20 font-medium whitespace-nowrap shrink-0"
              >
                {isAr ? 'إعادة إرسال البريد' : 'Resend Email'}
              </button>
            )}
          </div>
        )}

        {/* Role Selection Grid for Account Creation */}
        {tab === 'register' && (
          <div className="space-y-4">
            <div>
              <p className="text-xs font-semibold text-slate-700 dark:text-slate-200 mb-2">
                {locale === 'ar'
                  ? '1. اختر دورك الرئيسي (يمكنك الجمع بين عدة أدوار بحساب واحد)'
                  : '1. Select Your Primary Role (you can hold multiple roles under one account)'}
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {ROLE_CARDS.map((card) => {
                  const Icon = card.icon;
                  const isPrimary = primaryRole === card.role;
                  const isSelected = extraRoles.includes(card.role);
                  return (
                    <div
                      key={card.role}
                      className={`p-3 rounded-xl border transition-colors ${
                        isPrimary
                          ? 'border-blue-500 bg-blue-600/10'
                          : isSelected
                          ? 'border-blue-500/40 bg-slate-50 dark:bg-[#111827]'
                          : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <button
                          type="button"
                          onClick={() => selectPrimaryRole(card.role)}
                          aria-pressed={isPrimary}
                          className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-white text-start hover:underline"
                        >
                          <Icon className="w-3.5 h-3.5 text-blue-500 shrink-0" />
                          <span>{locale === 'ar' ? card.titleAr : card.titleEn}</span>
                        </button>
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => toggleExtraRole(card.role)}
                          aria-label={`Include ${card.titleEn} role`}
                        />
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
                        {isAr ? card.descAr : card.descEn}
                      </p>
                    </div>
                  );
                })}
              </div>
              <p className="mt-2.5 text-[11px] text-slate-500 dark:text-slate-400">
                {isAr
                  ? 'كل دور يفتح لك مساحة عمل مستقلة (مع زر Switch Workspace للتبديل بينها دون تداخل). جميع الحسابات تبدأ مجاناً ($0/شهرياً) ولا يُفتح الدفع تلقائياً أبداً عند التسجيل.'
                  : 'Each role unlocks its own isolated workspace (switch cleanly anytime with Switch Workspace). All new accounts start on Free ($0/mo) with zero automatic charges.'}
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="sq-auth-display-name" className="block text-[11px] text-slate-500 mb-1">
                  {isAr ? 'الاسم الظاهر *' : 'Display Name *'}
                </label>
                <input
                  id="sq-auth-display-name"
                  type="text"
                  aria-invalid={Boolean(fieldErrors.displayName)}
                  value={displayName}
                  onChange={(e) => {
                    setDisplayName(e.target.value);
                    if (fieldErrors.displayName) setFieldErrors((f) => ({ ...f, displayName: false }));
                  }}
                  placeholder={isAr ? 'مثال: طارق منصور' : 'e.g. Tarek Mansour'}
                  className={`w-full rounded-lg border bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-xs transition-colors ${
                    fieldErrors.displayName
                      ? 'border-rose-500 focus:outline-none focus:ring-2 focus:ring-rose-500/40'
                      : 'border-slate-200 dark:border-slate-800'
                  }`}
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">
                  {isAr ? 'المعرّف الفريد (اختياري)' : 'Unique Handle (optional)'}
                </label>
                <input
                  type="text"
                  value={handle}
                  onChange={(e) => setHandle(e.target.value)}
                  placeholder="tarek_qbox"
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">
                  {isAr ? 'الإطار الأساسي' : 'Primary Framework'}
                </label>
                <select
                  aria-label="Primary FiveM framework"
                  value={framework}
                  onChange={(e) => setFramework(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-xs"
                >
                  <option value="Qbox">Qbox</option>
                  <option value="QBCore">QBCore</option>
                  <option value="ESX">ESX</option>
                  <option value="Standalone">Standalone</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">
                  {isAr ? 'اللغة الأساسية' : 'Primary Language'}
                </label>
                <select
                  aria-label="Primary language"
                  value={language}
                  onChange={(e) => setLanguage(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-xs"
                >
                  <option value="English">English</option>
                  <option value="Arabic">Arabic (العربية)</option>
                  <option value="Bilingual">English + Arabic</option>
                </select>
              </div>
            </div>

            {selectedRoleCard.starterPlaceholder && (
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">
                  {isAr
                    ? `إنشاء سريع لمساحة ${selectedRoleCard.titleAr}`
                    : `Quick Launch ${selectedRoleCard.titleEn} Space`}
                </label>
                <input
                  type="text"
                  value={starterName}
                  onChange={(e) => setStarterName(e.target.value)}
                  placeholder={isAr ? selectedRoleCard.starterPlaceholderAr : selectedRoleCard.starterPlaceholder}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-xs"
                />
              </div>
            )}
          </div>
        )}

        {/* Email & Password Auth Form */}
        <form onSubmit={handleEmailSubmit} noValidate className="space-y-3 pt-1">
          <p className="text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
            <Mail className="w-3.5 h-3.5 text-blue-500" />
            <span>
              {tab === 'signin'
                ? isAr
                  ? 'تسجيل الدخول بالبريد الإلكتروني وكلمة المرور'
                  : 'Email & Password Sign In'
                : isAr
                ? '2. التسجيل بالبريد الإلكتروني وكلمة المرور'
                : '2. Register with Email & Password'}
            </span>
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="sq-auth-email" className="block text-[11px] text-slate-500 mb-1">
                {isAr ? 'البريد الإلكتروني *' : 'Email Address *'}
              </label>
              <input
                id="sq-auth-email"
                type="email"
                aria-invalid={Boolean(fieldErrors.email)}
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
                  if (fieldErrors.email) setFieldErrors((f) => ({ ...f, email: false }));
                }}
                placeholder="you@domain.com"
                className={`w-full rounded-lg border bg-slate-50 dark:bg-[#0B0F17] px-3 py-2.5 text-xs transition-colors ${
                  fieldErrors.email
                    ? 'border-rose-500 focus:outline-none focus:ring-2 focus:ring-rose-500/40'
                    : 'border-slate-200 dark:border-slate-800'
                }`}
              />
            </div>
            <div>
              <label htmlFor="sq-auth-password" className="block text-[11px] text-slate-500 mb-1">
                {isAr ? 'كلمة المرور (6 أحرف على الأقل) *' : 'Password (min 6 characters) *'}
              </label>
              <input
                id="sq-auth-password"
                type="password"
                aria-invalid={Boolean(fieldErrors.password)}
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  if (fieldErrors.password) setFieldErrors((f) => ({ ...f, password: false }));
                }}
                placeholder={isAr ? '6 أحرف على الأقل' : 'Password (min 6 characters)'}
                className={`w-full rounded-lg border bg-slate-50 dark:bg-[#0B0F17] px-3 py-2.5 text-xs transition-colors ${
                  fieldErrors.password
                    ? 'border-rose-500 focus:outline-none focus:ring-2 focus:ring-rose-500/40'
                    : 'border-slate-200 dark:border-slate-800'
                }`}
              />
            </div>
          </div>
          <div className="flex items-center justify-between gap-3">
            {tab === 'signin' ? (
              <button
                type="button"
                onClick={handlePasswordReset}
                className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-blue-500"
              >
                <KeyRound className="w-3 h-3" />
                <span>{isAr ? 'نسيت كلمة المرور؟' : 'Forgot password?'}</span>
              </button>
            ) : (
              <span className="text-[11px] text-slate-500">
                {isAr
                  ? 'أو تابع باستخدام GitHub أو Discord أو Twitch أدناه'
                  : 'Or continue with GitHub, Discord, or Twitch below'}
              </span>
            )}
            <button
              type="submit"
              disabled={busy}
              className="px-5 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-semibold whitespace-nowrap shrink-0"
            >
              {busy
                ? isAr
                  ? 'جارٍ المعالجة...'
                  : 'Processing...'
                : tab === 'signin'
                ? isAr
                  ? 'تسجيل الدخول بالبريد'
                  : 'Sign In with Email'
                : isAr
                ? 'إنشاء الحساب'
                : 'Create Account'}
            </button>
          </div>
        </form>

        {/* Platform OAuth Providers */}
        <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
          <p className="text-xs font-semibold text-slate-500">
            {tab === 'signin'
              ? isAr
                ? 'أو سجّل الدخول باستخدام حساب منصة موثّق'
                : 'Or sign in using a verified platform account'
              : isAr
              ? 'أو أنشئ حسابك مع الدور المختار عبر منصة خارجية'
              : 'Or register your chosen role with a platform account'}
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <button
              type="button"
              disabled={busy}
              onClick={() => handleCustomOAuth('github')}
              className="px-3 py-2.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium text-center"
            >
              GitHub OAuth2
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => handleCustomOAuth('discord')}
              className="px-3 py-2.5 rounded-lg border border-indigo-500/40 text-indigo-600 dark:text-indigo-400 hover:bg-indigo-500/10 text-xs font-medium text-center"
            >
              Discord OAuth2
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => handleCustomOAuth('twitch')}
              className="px-3 py-2.5 rounded-lg border border-purple-500/40 text-purple-600 dark:text-purple-400 hover:bg-purple-500/10 text-xs font-medium text-center"
            >
              Twitch OAuth2
            </button>
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 text-center pt-1">
            {isAr ? (
              <>
                بتسجيل الدخول أو إنشاء حساب فإنك توافق على{' '}
                <Link href="/privacy" className="text-blue-600 dark:text-blue-400 underline">
                  سياسة الخصوصية
                </Link>{' '}
                و{' '}
                <Link href="/terms" className="text-blue-600 dark:text-blue-400 underline">
                  الشروط والسياسات
                </Link>
                .
              </>
            ) : (
              <>
                By continuing, you agree to our{' '}
                <Link href="/privacy" className="text-blue-600 dark:text-blue-400 underline">
                  Privacy Policy
                </Link>{' '}
                and{' '}
                <Link href="/terms" className="text-blue-600 dark:text-blue-400 underline">
                  Terms &amp; Policies
                </Link>
                .
              </>
            )}
          </p>
        </div>
      </div>
    </div>
  );
}

export function AuthPortalModal({
  onSuccess,
}: {
  onSuccess: () => Promise<void> | void;
}) {
  const { authModalOpen, authModalTab, closeAuthModal } = useAuth();
  const modalRef = useModalFocusTrap(authModalOpen, closeAuthModal);

  return (
    <AnimatePresence>
      {authModalOpen && (
        <div
          ref={modalRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby="auth-portal-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            className="fixed inset-0 bg-black/70 backdrop-blur-xs"
            onClick={closeAuthModal}
          />
          <motion.div
            initial={{ opacity: 0, y: 10, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.98 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
            className="relative z-10 w-full max-w-3xl"
          >
            <AuthPortalPanel
              key={authModalTab}
              initialTab={authModalTab}
              isModal
              onClose={closeAuthModal}
              onSuccess={onSuccess}
            />
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
