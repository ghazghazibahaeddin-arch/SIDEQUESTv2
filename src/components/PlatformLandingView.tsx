'use client';

import React from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  Bug,
  CheckCircle2,
  Code2,
  CreditCard,
  Layers,
  Languages,
  LogIn,
  Moon,
  PackageOpen,
  Scale,
  Server,
  ShieldCheck,
  Sun,
  UserPlus,
  Users,
  Video,
  Wrench,
  Box,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { WORKSPACE_REGISTRY } from '../lib/workspaces';
import { PLAN_CATALOG, formatMinorUsd } from '../lib/billing/catalog';
import type { WorkspaceId } from '../types/platform';

const WS_ICONS: Record<WorkspaceId, React.ComponentType<{ className?: string }>> = {
  player: Users,
  server_os: Server,
  creator_hub: Video,
  developer_workbench: Code2,
  community_os: Users,
  asset_studio: Box,
  managed_ops: Layers,
  admin: ShieldCheck,
};

export function PlatformLandingView() {
  const { locale, setLocale, theme, setTheme, openAuthModal } = useAuth();
  const isAr = locale === 'ar';

  const visibleWorkspaces = WORKSPACE_REGISTRY.filter((w) => w.id !== 'admin');

  const steps = isAr
    ? [
        {
          num: '01',
          title: 'هوية موحّدة واحدة',
          desc: 'سجّل الدخول عبر البريد الإلكتروني أو Discord أو GitHub أو Twitch.',
        },
        {
          num: '02',
          title: 'اختر دورك ومساحتك الأولى',
          desc: 'سواء كنت لاعباً أو مالك سيرفر FiveM أو صانع محتوى أو مطوراً أو مصمم 3D، تحصل على مساحة مخصصة فوراً.',
        },
        {
          num: '03',
          title: 'بدّل بين المساحات بحرية',
          desc: 'انتقل من Server OS إلى Creator Hub أو ورشة المطورين في أي وقت. كل مساحة تحتفظ بربطها ودفعها بشكل مستقل ولا يُلغى أي اشتراك عند التبديل.',
        },
        {
          num: '04',
          title: 'اربط أدواتك الحقيقية فقط',
          desc: 'اربط Twitch و YouTube و OBS داخل Creator Hub، ومورد FiveM و Discord داخل Server OS، و GitHub للمطورين، و Blender لمصممي 3D.',
        },
      ]
    : [
        {
          num: '01',
          title: 'One Unified Identity',
          desc: 'Sign in with Email, Discord, GitHub, or Twitch.',
        },
        {
          num: '02',
          title: 'Pick Your Starting Role',
          desc: 'Player, FiveM Server Owner, Creator, Developer, Community Owner, or 3D Artist — each enters its own dedicated workspace.',
        },
        {
          num: '03',
          title: 'Switch Workspaces Freely',
          desc: 'Move between Server OS, Creator Hub, Developer Workbench, and more anytime. Every workspace keeps its own integrations and independent billing.',
        },
        {
          num: '04',
          title: 'Connect Real Tools Where They Belong',
          desc: 'Twitch/YouTube/OBS inside Creator Hub, FXServer/Discord inside Server OS, GitHub in Developer Workbench, and Blender in 3D Studio.',
        },
      ];

  const fixloopStages = isAr
    ? [
        'تقديم البلاغ (F8 / /sqreport)',
        'رد المطور (يقول تم الإصلاح)',
        'إصدار التحديث (Release)',
        'اختبار السيرفر للتحديث',
        'تأكيد اللاعب اختفاء المشكلة',
        'تحقق مستقل موثّق',
      ]
    : [
        'Report submitted (F8 / /sqreport)',
        'Developer says fixed',
        'Fix released (version tag)',
        'Server tested the fix',
        'Player confirmed disappeared',
        'Independently validated',
      ];

  return (
    <div
      dir={isAr ? 'rtl' : 'ltr'}
      className="min-h-screen bg-slate-50 dark:bg-[#0B0F17] text-slate-900 dark:text-slate-100 flex flex-col"
    >
      {/* Top Bar */}
      <header className="sticky top-0 z-30 border-b border-slate-200 dark:border-slate-800/90 bg-white/95 dark:bg-[#0B0F17]/95 backdrop-blur">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <Link href="/" className="font-display font-bold tracking-tight text-sm sm:text-base flex items-center gap-2 shrink-0">
            <span className="w-2.5 h-2.5 rounded-sm bg-blue-600" />
            <span>SIDEQUEST NETWORK</span>
          </Link>

          <nav className="hidden md:flex items-center gap-5 text-xs font-medium text-slate-600 dark:text-slate-400">
            <a href="#how-it-works" className="hover:text-slate-900 dark:hover:text-white transition-colors">
              {isAr ? 'كيف تعمل' : 'How It Works'}
            </a>
            <a href="#workspaces" className="hover:text-slate-900 dark:hover:text-white transition-colors">
              {isAr ? 'الأدوار والمساحات' : 'Roles & Workspaces'}
            </a>
            <a href="#pricing-model" className="hover:text-slate-900 dark:hover:text-white transition-colors">
              {isAr ? 'نموذج الدفع' : 'Pricing'}
            </a>
            <Link href="/privacy" className="hover:text-slate-900 dark:hover:text-white transition-colors">
              {isAr ? 'الخصوصية' : 'Privacy'}
            </Link>
            <Link href="/terms" className="hover:text-slate-900 dark:hover:text-white transition-colors">
              {isAr ? 'السياسات' : 'Policies'}
            </Link>
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setLocale(isAr ? 'en' : 'ar')}
              className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium inline-flex items-center gap-1"
              aria-label="Toggle language"
            >
              <Languages className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{isAr ? 'EN' : 'AR'}</span>
            </button>
            <button
              type="button"
              onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
              className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800"
              aria-label="Toggle theme"
            >
              {theme === 'dark' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
            </button>
            <button
              type="button"
              onClick={() => openAuthModal('signin')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium"
            >
              <LogIn className="w-3.5 h-3.5" />
              <span>{isAr ? 'دخول' : 'Sign In'}</span>
            </button>
            <button
              type="button"
              onClick={() => openAuthModal('register')}
              className="hidden sm:inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold"
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>{isAr ? 'إنشاء حساب' : 'Create Account'}</span>
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1">
        {/* Hero */}
        <section className="border-b border-slate-200 dark:border-slate-800/80 bg-gradient-to-b from-blue-500/[0.06] via-transparent to-transparent">
          <div className="max-w-6xl mx-auto px-4 sm:px-6 py-16 sm:py-24 text-center space-y-6">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-md border border-blue-500/30 bg-blue-500/10 text-blue-700 dark:text-blue-300 text-xs font-mono">
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>{isAr ? 'منصة GTA V و FiveM الموحّدة — بدون وضع معاينة وهمي' : 'Unified GTA V & FiveM Operations Platform'}</span>
            </div>

            <h1 className="font-display text-3xl sm:text-5xl font-bold tracking-tight text-slate-900 dark:text-white max-w-4xl mx-auto leading-tight">
              {isAr
                ? 'منصة واحدة تجمع اللاعبين وأصحاب السيرفرات وصنّاع المحتوى والمطورين — كلٌّ في مساحته المعزولة'
                : 'One platform for Players, Server Owners, Creators, Developers & 3D Artists — each in an isolated workspace'}
            </h1>

            <p className="text-sm sm:text-base text-slate-600 dark:text-slate-400 max-w-2xl mx-auto leading-relaxed">
              {isAr
                ? 'لا نعرض بيانات معاينة وهمية عند الدخول. سجّل الدخول بحساب واحد لتختار دورك، وتبدّل بين مساحات عملك بحرية مع حفظ ربطك واشتراكاتك بشكل مستقل لكل مساحة.'
                : 'No fake preview feeds on entry. Sign in with one unified account, pick your role, and switch freely between workspaces — every workspace preserves its own integrations and billing independently.'}
            </p>

            <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
              <button
                type="button"
                onClick={() => openAuthModal('register')}
                className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-sm font-semibold shadow-sm transition-colors"
              >
                <UserPlus className="w-4 h-4" />
                <span>{isAr ? 'ابدأ وأنشئ حسابك' : 'Get Started — Create Account'}</span>
              </button>
              <button
                type="button"
                onClick={() => openAuthModal('signin')}
                className="inline-flex items-center gap-2 px-6 py-3 rounded-xl border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-sm font-semibold transition-colors"
              >
                <LogIn className="w-4 h-4" />
                <span>{isAr ? 'تسجيل الدخول' : 'Sign In'}</span>
              </button>
            </div>

            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              {isAr ? (
                <>
                  باستخدامك المنصة فإنك توافق على{' '}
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
                  By continuing you agree to our{' '}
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
        </section>

        {/* How It Works */}
        <section id="how-it-works" className="max-w-7xl mx-auto px-4 sm:px-6 py-14 sm:py-16 space-y-8">
          <div className="max-w-2xl space-y-2">
            <p className="font-mono text-xs text-blue-600 dark:text-blue-400 uppercase tracking-wider">
              {isAr ? 'كيف تعمل المنصة' : 'How It Works'}
            </p>
            <h2 className="font-display text-2xl sm:text-3xl font-bold">
              {isAr ? 'أربع خطوات واضحة من الدخول حتى إدارة مساحاتك' : 'Four clear steps from sign-in to full workspace control'}
            </h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            {steps.map((s) => (
              <div
                key={s.num}
                className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-2.5"
              >
                <span className="font-mono text-xs font-bold text-blue-600 dark:text-blue-400">{s.num}</span>
                <h3 className="font-display text-base font-bold">{s.title}</h3>
                <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">{s.desc}</p>
              </div>
            ))}
          </div>
        </section>

        {/* Roles & Workspaces (Live from WORKSPACE_REGISTRY) */}
        <section id="workspaces" className="border-y border-slate-200 dark:border-slate-800/80 bg-white/60 dark:bg-[#0E1420]/60">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 py-14 sm:py-16 space-y-8">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
              <div className="max-w-2xl space-y-2">
                <p className="font-mono text-xs text-indigo-600 dark:text-indigo-400 uppercase tracking-wider">
                  {isAr ? 'الأدوار والمساحات (7 مساحات متاحة للتبديل)' : 'Roles & Isolated Workspaces'}
                </p>
                <h2 className="font-display text-2xl sm:text-3xl font-bold">
                  {isAr
                    ? 'اختر مساحتك — وبدّل بينها في أي وقت بعد تسجيل الدخول'
                    : 'Every role gets its own workspace — switch freely anytime after sign-in'}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => openAuthModal('register')}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline shrink-0"
              >
                <span>{isAr ? 'أنشئ حساباً واختر دورك' : 'Create account & pick role'}</span>
                <ArrowRight className="w-3.5 h-3.5 rtl:rotate-180" />
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {visibleWorkspaces.map((ws) => {
                const Icon = WS_ICONS[ws.id] || Layers;
                const integrationsList = isAr ? ws.integrationLabelsAr : ws.integrationLabelsEn;
                return (
                  <article
                    key={ws.id}
                    className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 flex flex-col justify-between gap-4"
                  >
                    <div className="space-y-3">
                      <div className="flex items-start justify-between gap-3">
                        <div className="w-9 h-9 rounded-lg bg-blue-500/10 border border-blue-500/20 flex items-center justify-center shrink-0">
                          <Icon className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                        </div>
                        <span className="font-mono text-[10px] px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                          {isAr ? ws.planLabelAr : ws.planLabelEn}
                        </span>
                      </div>
                      <div className="space-y-1">
                        <h3 className="font-display text-base font-bold">{isAr ? ws.labelAr : ws.labelEn}</h3>
                        <p className="text-[11px] font-medium text-blue-600 dark:text-blue-400">
                          {isAr ? ws.userTypesAr : ws.userTypesEn}
                        </p>
                        <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                          {isAr ? ws.shortDescAr : ws.shortDescEn}
                        </p>
                      </div>
                    </div>

                    <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-1.5">
                      <p className="text-[10px] font-mono uppercase text-slate-400">
                        {isAr ? 'الربط المتاح في هذه المساحة:' : 'Integrations:'}
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {integrationsList.map((label) => (
                          <span
                            key={label}
                            className="text-[11px] px-2 py-0.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17] text-slate-700 dark:text-slate-300"
                          >
                            {label}
                          </span>
                        ))}
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          </div>
        </section>

        {/* Three-Layer Pricing Separation */}
        <section id="pricing-model" className="max-w-7xl mx-auto px-4 sm:px-6 py-14 sm:py-16 space-y-8">
          <div className="max-w-2xl space-y-2">
            <p className="font-mono text-xs text-emerald-600 dark:text-emerald-400 uppercase tracking-wider">
              {isAr ? 'شفافية كاملة في الدفع' : 'Clear Three-Layer Separation'}
            </p>
            <h2 className="font-display text-2xl sm:text-3xl font-bold">
              {isAr ? 'لا خلط بين اشتراكات المساحات وأدوات المطورين والموارد المجانية' : 'Zero overlap between SaaS plans, tool bundles, and free scripts'}
            </h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            <Link
              href="/resources/collection"
              className="rounded-xl border border-emerald-500/35 bg-emerald-500/[0.05] hover:bg-emerald-500/10 p-6 space-y-3 transition-colors"
            >
              <PackageOpen className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
              <h3 className="font-display text-lg font-bold">
                {isAr ? '1. موارد FiveM المجانية (MIT)' : '1. Free FiveM Resources (MIT)'}
              </h3>
              <p className="font-mono text-xl font-bold text-emerald-600 dark:text-emerald-400">$0</p>
              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                {isAr
                  ? '4 سكربتات FXServer مبنية ومفتوحة المصدر (من ضمن خطة 100 مورد). بدون أقفال Whop وبدون تشفير أو تحميل كود عن بُعد.'
                  : '4 built open-source FXServer scripts (out of 100 planned). Zero Whop locks, zero obfuscation, zero remote loaders.'}
              </p>
            </Link>

            <Link
              href="/developer-products"
              className="rounded-xl border border-indigo-500/35 bg-indigo-500/[0.05] hover:bg-indigo-500/10 p-6 space-y-3 transition-colors"
            >
              <Wrench className="w-5 h-5 text-indigo-600 dark:text-indigo-400" />
              <h3 className="font-display text-lg font-bold">
                {isAr ? '2. حزم أدوات المطورين' : '2. Developer Tool Bundles'}
              </h3>
              <p className="font-mono text-xl font-bold text-indigo-600 dark:text-indigo-400">
                {isAr ? '$100 / 6 أشهر' : '$100 / 6 mo'}
              </p>
              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                {isAr
                  ? '10 حزم منفصلة (10 أدوات بكل فئة) بسعر $100 كل 6 أشهر عبر Whop لكل حزمة. برامج مطورين مستقلة وليست موارد لعب FiveM.'
                  : '10 category bundles (10 tools each) at $100 USD every 6 months via Whop per bundle. Standalone software, never Cfx entitlements.'}
              </p>
            </Link>

            <Link
              href="/billing"
              className="rounded-xl border border-blue-500/35 bg-blue-500/[0.05] hover:bg-blue-500/10 p-6 space-y-3 transition-colors"
            >
              <CreditCard className="w-5 h-5 text-blue-600 dark:text-blue-400" />
              <h3 className="font-display text-lg font-bold">
                {isAr ? '3. اشتراكات المساحات (SaaS)' : '3. Workspace SaaS Plans'}
              </h3>
              <p className="font-mono text-xl font-bold text-blue-600 dark:text-blue-400">
                {formatMinorUsd(PLAN_CATALOG[0]?.monthlyPriceMinor ?? 0)} – {formatMinorUsd(PLAN_CATALOG[PLAN_CATALOG.length - 1]?.monthlyPriceMinor ?? 0)} / mo
              </p>
              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                {isAr
                  ? `كل مساحة لها اشتراكها المستقل (${PLAN_CATALOG.map((p) => `${formatMinorUsd(p.monthlyPriceMinor)} ${p.name}`).join('، ')}).`
                  : `Independent monthly billing per workspace (${PLAN_CATALOG.map((p) => `${formatMinorUsd(p.monthlyPriceMinor)} ${p.name}`).join(', ')}).`}
              </p>
            </Link>
          </div>
        </section>

        {/* FIXLOOP Summary */}
        <section className="max-w-7xl mx-auto px-4 sm:px-6 pb-16">
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 sm:p-8 space-y-5">
            <div className="flex items-start justify-between gap-4 flex-wrap">
              <div className="space-y-1.5 max-w-2xl">
                <div className="inline-flex items-center gap-1.5 text-xs font-mono text-amber-600 dark:text-amber-400">
                  <Bug className="w-4 h-4" />
                  <span>FIXLOOP</span>
                </div>
                <h2 className="font-display text-xl sm:text-2xl font-bold">
                  {isAr
                    ? 'دورة تتبّع وإثبات إصلاح المشاكل بين اللاعب والسيرفر والمطور'
                    : 'Closed-loop bug tracking & verification across Players, Servers, and Developers'}
                </h2>
                <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400">
                  {isAr
                    ? 'تحلّ FIXLOOP مشكلة ضياع بلاغات F8 في قنوات Discord: تحلّل السجلات، تربط المشكلة بالسيرفر والمورد، ولا تغلقها إلا بعد تحقق حقيقي.'
                    : 'Replaces lost Discord bug messages with structured F8 log parsing, SLA tracking, and multi-party fix verification.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => openAuthModal('signin')}
                className="px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold shrink-0"
              >
                {isAr ? 'ادخل لفتح FIXLOOP' : 'Sign In for FIXLOOP'}
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5">
              {fixloopStages.map((stage, idx) => (
                <div
                  key={stage}
                  className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] p-3 text-xs flex items-start gap-2"
                >
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0 mt-0.5" />
                  <span className="leading-snug">
                    <span className="font-mono text-[10px] text-slate-400 me-1">{idx + 1}.</span>
                    {stage}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </section>
      </main>

      {/* Footer with real Legal Links */}
      <footer className="border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0E1420]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-slate-500 dark:text-slate-400">
          <div className="flex items-center gap-2 font-medium text-slate-700 dark:text-slate-200">
            <Scale className="w-4 h-4 text-blue-500" />
            <span>SIDEQUEST NETWORK</span>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-5">
            <Link href="/privacy" className="hover:text-slate-900 dark:hover:text-white underline-offset-4 hover:underline">
              {isAr ? 'سياسة الخصوصية' : 'Privacy Policy'}
            </Link>
            <Link href="/terms" className="hover:text-slate-900 dark:hover:text-white underline-offset-4 hover:underline">
              {isAr ? 'الشروط والسياسات' : 'Terms & Policies'}
            </Link>
            <Link href="/billing" className="hover:text-slate-900 dark:hover:text-white">
              {isAr ? 'الفوترة' : 'Billing'}
            </Link>
            <Link href="/resources/collection" className="hover:text-slate-900 dark:hover:text-white">
              {isAr ? 'موارد FiveM المجانية' : 'Free Resources'}
            </Link>
            <Link href="/developer-products" className="hover:text-slate-900 dark:hover:text-white">
              {isAr ? 'أدوات المطورين' : 'Developer Bundles'}
            </Link>
            <Link href="/status" className="hover:text-slate-900 dark:hover:text-white">
              {isAr ? 'حالة النظام' : 'Status'}
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
