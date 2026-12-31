'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Activity,
  ArrowLeft,
  ArrowRightLeft,
  BookOpen,
  Boxes,
  Check,
  Code2,
  CreditCard,
  Download,
  FileCode2,
  FolderGit2,
  GitBranch,
  HelpCircle,
  Home,
  KeyRound,
  Languages,
  Laptop,
  Moon,
  PackageOpen,
  Play,
  Plus,
  RefreshCw,
  Rocket,
  Settings,
  ShieldAlert,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Sun,
  Terminal,
  Upload,
  Users,
  Wrench,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import type {
  AIPatchProposal,
  CompatibilityDoctorReport,
  FiveMFramework,
  MigrationPlanReport,
  SecurityAuditReport,
  StudioProjectFile,
  TestJobSpec,
  VerificationStatus,
} from '../../lib/fivem-studio/types';
import type { PerformanceLabReport } from '../../lib/fivem-studio/performance-lab';
import type { SqlAnalysisReport } from '../../lib/fivem-studio/sql-analyzer';
import type { ReleaseReadinessReport } from '../../lib/fivem-studio/release-checker';
import { FreeResourcesView } from './FreeResourcesView';
import { DeveloperProductsView } from '../dev-products/DeveloperProductsView';

type StudioSection =
  | 'overview'
  | 'collection'
  | 'dev_products'
  | 'resources'
  | 'ai'
  | 'compatibility'
  | 'security'
  | 'performance'
  | 'test_lab'
  | 'desktop_agent'
  | 'purchases'
  | 'licenses'
  | 'downloads'
  | 'updates'
  | 'docs'
  | 'support'
  | 'workspace'
  | 'migration'
  | 'github'
  | 'releases'
  | 'team'
  | 'settings';

const NAV_ITEMS: {
  id: StudioSection;
  labelEn: string;
  labelAr: string;
  icon: React.ComponentType<{ className?: string }>;
  badge?: string;
}[] = [
  { id: 'overview', labelEn: '1. Overview', labelAr: '1. نظرة عامة', icon: Home },
  { id: 'collection', labelEn: '2. Resource Collection', labelAr: '2. موارد FiveM المجانية', icon: PackageOpen, badge: 'FREE' },
  { id: 'dev_products', labelEn: '3. Tool Bundles (10×10)', labelAr: '3. حزم أدوات المطورين', icon: Wrench, badge: '$100/6mo' },
  { id: 'resources', labelEn: '4. My Projects', labelAr: '4. مشاريعي', icon: Boxes },
  { id: 'ai', labelEn: '5. AI Builder', labelAr: '5. مساعد AI', icon: Sparkles },
  { id: 'compatibility', labelEn: '6. Compatibility Doctor', labelAr: '6. فاحص التوافق', icon: ShieldCheck },
  { id: 'security', labelEn: '7. Security Auditor', labelAr: '7. مدقق الأمان', icon: ShieldAlert },
  { id: 'performance', labelEn: '8. Performance Lab', labelAr: '8. مختبر الأداء', icon: Activity },
  { id: 'test_lab', labelEn: '9. FXServer Test Lab', labelAr: '9. مختبر FXServer', icon: Terminal },
  { id: 'desktop_agent', labelEn: '10. Desktop Agent', labelAr: '10. تطبيق سطح المكتب', icon: Laptop },
  { id: 'purchases', labelEn: '11. My Purchases', labelAr: '11. مشترياتي', icon: ShoppingBag },
  { id: 'licenses', labelEn: '12. Licenses', labelAr: '12. التراخيص', icon: KeyRound },
  { id: 'downloads', labelEn: '13. Downloads', labelAr: '13. التنزيلات', icon: Download },
  { id: 'updates', labelEn: '14. Updates', labelAr: '14. التحديثات', icon: RefreshCw },
  { id: 'docs', labelEn: '15. Documentation', labelAr: '15. التوثيق', icon: BookOpen },
  { id: 'support', labelEn: '16. Support', labelAr: '16. الدعم الفني', icon: HelpCircle },
];

const WAVE1_OPTIONS = [
  { slug: 'sq_bridge', label: 'sq_bridge (MIT Free Bridge)' },
  { slug: 'sq_startup_planner', label: 'sq_startup_planner (SQ-A01)' },
  { slug: 'sq_event_guard', label: 'sq_event_guard (SQ-B01)' },
  { slug: 'sq_inventory_audit', label: 'sq_inventory_audit (SQ-C01)' },
];

function StatusPill({ status }: { status: VerificationStatus | string }) {
  const map: Record<string, string> = {
    PASS: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
    PASSED: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
    FAIL: 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300',
    FAILED: 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300',
    BLOCKED: 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300',
    'NEEDS REVIEW': 'border-sky-500/40 bg-sky-500/10 text-sky-700 dark:text-sky-300',
    'NOT TESTED': 'border-slate-300 dark:border-slate-700 bg-slate-500/10 text-slate-600 dark:text-slate-400',
  };
  return (
    <span className={`inline-flex items-center px-2 py-0.5 text-[11px] font-mono rounded border ${map[status] || map['NOT TESTED']}`}>
      {status}
    </span>
  );
}

export function FiveMStudioView() {
  const { locale, setLocale, theme, setTheme, apiFetch, isAuthenticated, openAuthModal } = useAuth();
  const isAr = locale === 'ar';

  const [section, setSection] = useState<StudioSection>('overview');
  const [resourceName, setResourceName] = useState('sq_startup_planner');
  const [targetFramework, setTargetFramework] = useState<FiveMFramework>('Qbox');
  const [files, setFiles] = useState<StudioProjectFile[]>([]);
  const [activeFilePath, setActiveFilePath] = useState<string>('');
  const [newFileName, setNewFileName] = useState('');

  const [compatReport, setCompatReport] = useState<CompatibilityDoctorReport | null>(null);
  const [secReport, setSecReport] = useState<SecurityAuditReport | null>(null);
  const [perfReport, setPerfReport] = useState<PerformanceLabReport | null>(null);
  const [sqlReport, setSqlReport] = useState<SqlAnalysisReport | null>(null);
  const [releaseReport, setReleaseReport] = useState<ReleaseReadinessReport | null>(null);
  const [migrationReport, setMigrationReport] = useState<MigrationPlanReport | null>(null);
  const [resmonInput, setResmonInput] = useState('');
  const [testJobs, setTestJobs] = useState<TestJobSpec[]>([]);
  const [analyzing, setAnalyzing] = useState(false);
  const [analysisError, setAnalysisError] = useState<string | null>(null);

  const [purchasesState, setPurchasesState] = useState<{
    loading: boolean;
    setupRequired: boolean;
    orders: Array<{ id: number; order_ref: string; product_id: string; product_slug: string; amount_minor: number; currency: string; status: string }>;
    licenses: Array<{ id: number; product_id: string; key_prefix: string; status: string; max_devices: number; has_pending_key_reveal?: boolean; key_version?: number }>;
    devices: Array<{ id: number; license_id: number; device_label: string; os_platform: string; is_active: boolean }>;
  }>({ loading: false, setupRequired: false, orders: [], licenses: [], devices: [] });
  const [deviceResetFeedback, setDeviceResetFeedback] = useState<{ kind: 'error' | 'ok'; message: string } | null>(null);
  const [revealedKeyInfo, setRevealedKeyInfo] = useState<{ licenseId: number; productId: string; licenseKey: string; keyVersion: number } | null>(null);
  const [licenseActionBusyId, setLicenseActionBusyId] = useState<number | null>(null);

  // DB-backed Studio projects status
  const [dbProjectsStatus, setDbProjectsStatus] = useState<'idle' | 'ready' | 'setup_required' | 'unauth'>('idle');
  const [dbProjects, setDbProjects] = useState<Array<{ id: number; name: string; slug: string; version: string; framework: string; buildStatus: string }>>([]);

  // AI Assistant state
  const [aiConfigured, setAiConfigured] = useState<boolean | null>(null);
  const [aiMode, setAiMode] = useState<AIPatchProposal['mode']>('repair');
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiPatch, setAiPatch] = useState<AIPatchProposal | null>(null);
  const [patchDecision, setPatchDecision] = useState<'pending' | 'applied' | 'rejected'>('pending');

  const activeFile = files.find((f) => f.path === activeFilePath) || null;

  // Check Gemini AI availability honestly
  useEffect(() => {
    fetch('/api/fivem-studio/ai')
      .then((r) => r.json())
      .then((j: { configured?: boolean }) => setAiConfigured(Boolean(j.configured)))
      .catch(() => setAiConfigured(false));
  }, []);

  // Item #39: Auto-load purchases & license keys when opening the Purchases or Licenses section
  useEffect(() => {
    if (!isAuthenticated || (section !== 'purchases' && section !== 'licenses')) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      if (cancelled) return;
      setPurchasesState((p) => ({ ...p, loading: true }));
      apiFetch('/api/dev-products/purchases')
        .then((r) => r.json())
        .then((j) => {
          if (cancelled) return;
          setPurchasesState({
            loading: false,
            setupRequired: Boolean(j.setupRequired),
            orders: j.orders || [],
            licenses: j.licenses || [],
            devices: j.devices || [],
          });
        })
        .catch(() => {
          if (!cancelled) setPurchasesState((p) => ({ ...p, loading: false }));
        });
    }, 0);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [isAuthenticated, section, apiFetch]);

  const runAnalysis = async (
    filesToScan = files,
    nameToScan = resourceName,
    fwTarget: FiveMFramework = targetFramework
  ) => {
    if (filesToScan.length === 0) return;
    setAnalyzing(true);
    setAnalysisError(null);
    try {
      const res = await fetch('/api/fivem-studio/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          resourceName: nameToScan,
          targetFramework: fwTarget,
          resmonLog: resmonInput,
          files: filesToScan.map((f) => ({ path: f.path, content: f.content })),
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Analysis failed');
      setCompatReport(json.compatibility);
      setSecReport(json.security);
      setPerfReport(json.performance || null);
      setSqlReport(json.sql || null);
      setReleaseReport(json.release || null);
      setMigrationReport(json.migration || null);
    } catch (err) {
      setAnalysisError(err instanceof Error ? err.message : 'Analysis failed');
    } finally {
      setAnalyzing(false);
    }
  };

  // Load real Wave 1 starter resource so editor & analyzer work immediately with zero fake data
  const loadWave1 = async (slug: string, navigateToWorkspace = false) => {
    setAnalyzing(true);
    setAnalysisError(null);
    try {
      const res = await fetch(`/api/fivem-studio/collection?slug=${encodeURIComponent(slug)}&includeFiles=1`);
      if (!res.ok) throw new Error('Unable to load Wave 1 resource files.');
      const json = (await res.json()) as { files?: StudioProjectFile[] };
      const loaded = json.files || [];
      setResourceName(slug);
      setFiles(loaded);
      if (loaded.length > 0) setActiveFilePath(loaded[0].path);
      if (navigateToWorkspace) setSection('workspace');
      await runAnalysis(loaded, slug, targetFramework);
    } catch (err) {
      setAnalysisError(err instanceof Error ? err.message : 'Load error');
    } finally {
      setAnalyzing(false);
    }
  };

  useEffect(() => {
    let active = true;
    const slug = 'sq_startup_planner';
    fetch(`/api/fivem-studio/collection?slug=${encodeURIComponent(slug)}&includeFiles=1`)
      .then(async (res) => {
        if (!res.ok) throw new Error('Unable to load Wave 1 resource files.');
        return (await res.json()) as { files?: StudioProjectFile[] };
      })
      .then(async (json) => {
        if (!active) return;
        const loaded = json.files || [];
        setResourceName(slug);
        setFiles(loaded);
        if (loaded.length > 0) setActiveFilePath(loaded[0].path);
        const analyzeRes = await fetch('/api/fivem-studio/analyze', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            resourceName: slug,
            targetFramework: 'Qbox',
            files: loaded.map((f) => ({ path: f.path, content: f.content })),
          }),
        });
        if (analyzeRes.ok && active) {
          const analyzed = await analyzeRes.json();
          setCompatReport(analyzed.compatibility);
          setSecReport(analyzed.security);
          setPerfReport(analyzed.performance || null);
          setSqlReport(analyzed.sql || null);
          setReleaseReport(analyzed.release || null);
          setMigrationReport(analyzed.migration || null);
        }
      })
      .catch((err) => {
        if (active) setAnalysisError(err instanceof Error ? err.message : 'Load error');
      });
    return () => {
      active = false;
    };
  }, []);

  // Fetch DB projects honestly if authenticated
  useEffect(() => {
    if (!isAuthenticated) {
      return;
    }
    let active = true;
    apiFetch('/api/fivem-studio/projects')
      .then(async (res) => {
        if (!active) return;
        if (res.status === 401) {
          setDbProjectsStatus('unauth');
          return;
        }
        if (res.status === 503) {
          setDbProjectsStatus('setup_required');
          return;
        }
        if (res.ok) {
          const json = (await res.json()) as { projects?: typeof dbProjects };
          setDbProjects(json.projects || []);
          setDbProjectsStatus('ready');
        }
      })
      .catch(() => {
        if (active) setDbProjectsStatus('setup_required');
      });
    return () => {
      active = false;
    };
  }, [isAuthenticated, apiFetch]);

  const effectiveDbProjectsStatus = isAuthenticated ? dbProjectsStatus : 'unauth';

  const handleZipUpload = async (file: File) => {
    setAnalyzing(true);
    setAnalysisError(null);
    try {
      const form = new FormData();
      form.append('file', file);
      form.append('targetFramework', targetFramework);
      const res = await fetch('/api/fivem-studio/analyze', { method: 'POST', body: form });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'ZIP inspection failed');
      setResourceName(json.compatibility?.resourceName || file.name.replace(/\.zip$/i, ''));
      setCompatReport(json.compatibility);
      setSecReport(json.security);
      setMigrationReport(json.migration || null);
      setSection('compatibility');
    } catch (err) {
      setAnalysisError(err instanceof Error ? err.message : 'ZIP upload failed');
    } finally {
      setAnalyzing(false);
    }
  };

  const runTestLab = async () => {
    setAnalyzing(true);
    setAnalysisError(null);
    try {
      const res = await fetch('/api/fivem-studio/test-lab', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          resourceName,
          files: files.map((f) => ({ path: f.path, content: f.content })),
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Test lab run failed');
      setTestJobs(json.jobs || []);
    } catch (err) {
      setAnalysisError(err instanceof Error ? err.message : 'Test lab failed');
    } finally {
      setAnalyzing(false);
    }
  };

  const submitAiPrompt = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAuthenticated) {
      openAuthModal('signin');
      return;
    }
    setAiLoading(true);
    setAiError(null);
    setAiPatch(null);
    setPatchDecision('pending');
    try {
      const res = await apiFetch('/api/fivem-studio/ai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: aiMode,
          prompt: aiPrompt,
          framework: compatReport?.primaryFramework || 'Standalone',
          resourceName,
          files: [...files]
            .sort((a, b) => {
              const rank = (p: string) => {
                const lower = p.toLowerCase();
                if (lower.endsWith('fxmanifest.lua')) return 0;
                if (lower.includes('config')) return 1;
                if (lower.includes('server') && lower.endsWith('.lua')) return 2;
                if (lower.includes('client') && lower.endsWith('.lua')) return 3;
                if (lower.endsWith('.sql')) return 4;
                if (lower.endsWith('.lua')) return 5;
                return 6;
              };
              return rank(a.path) - rank(b.path);
            })
            .slice(0, 16),
          diagnosticsSummary: compatReport
            ? `Errors: ${compatReport.summary.errors}, Warnings: ${compatReport.summary.warnings}, Security Risk: ${secReport?.overallRisk || 'Unknown'}`
            : undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'AI request failed');
      setAiPatch(json.patch);
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'AI assistant error');
    } finally {
      setAiLoading(false);
    }
  };

  const applyAiPatch = () => {
    if (!aiPatch) return;
    setFiles((prev) => {
      const next = [...prev];
      for (const ch of aiPatch.proposedChanges) {
        if (!ch.updatedContent) continue;
        const idx = next.findIndex((f) => f.path === ch.file);
        if (idx >= 0) {
          next[idx] = { ...next[idx], content: ch.updatedContent };
        } else if (ch.action === 'create') {
          next.push({ path: ch.file, content: ch.updatedContent });
        }
      }
      return next;
    });
    setPatchDecision('applied');
  };

  const addEmptyFile = () => {
    const clean = newFileName.trim().replace(/^\/+/, '').replace(/\\/g, '/');
    if (!clean || files.some((f) => f.path === clean)) return;
    setFiles((prev) => [...prev, { path: clean, content: `-- ${clean}\n` }]);
    setActiveFilePath(clean);
    setNewFileName('');
  };

  return (
    <div dir={isAr ? 'rtl' : 'ltr'} className="min-h-screen bg-slate-50 dark:bg-[#0B0F17] text-slate-900 dark:text-slate-100 flex flex-col">
      {/* Top Header */}
      <header className="sticky top-0 z-30 h-16 px-4 sm:px-6 border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-[#0B0F17]/95 backdrop-blur flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <Link
            href="/developers"
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">SIDEQUEST</span>
          </Link>
          <div className="min-w-0">
            <h1 className="font-display text-sm sm:text-base font-bold truncate">
              {isAr ? 'استوديو تطوير FiveM' : 'FiveM Developer Studio'}
            </h1>
            <p className="text-[11px] font-mono text-slate-500 truncate">
              {resourceName} · {compatReport?.version || 'draft'} · {compatReport?.primaryFramework || 'Standalone'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <label className="hidden md:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium cursor-pointer">
            <Upload className="w-3.5 h-3.5" />
            <span>{isAr ? 'رفع ZIP للفحص' : 'Analyze ZIP'}</span>
            <input
              type="file"
              accept=".zip"
              className="sr-only"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handleZipUpload(f);
                e.currentTarget.value = '';
              }}
            />
          </label>
          <button
            type="button"
            onClick={() => runAnalysis()}
            disabled={analyzing}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white text-xs font-medium"
          >
            <Play className="w-3.5 h-3.5" />
            <span>{analyzing ? (isAr ? 'جاري الفحص...' : 'Scanning…') : isAr ? 'فحص الآن' : 'Run Checks'}</span>
          </button>
          <button
            type="button"
            onClick={() => setLocale(isAr ? 'en' : 'ar')}
            aria-label="Toggle language"
            className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <Languages className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
            aria-label="Toggle theme"
            className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            {theme === 'dark' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
          </button>
        </div>
      </header>

      <div className="flex-1 flex flex-col lg:flex-row min-h-0">
        {/* Sidebar */}
        <aside className="lg:w-60 shrink-0 border-b lg:border-b-0 lg:border-e border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0E131D] p-3">
          <div className="flex lg:flex-col gap-1 overflow-x-auto lg:overflow-visible">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = section === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSection(item.id)}
                  className={`flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-medium whitespace-nowrap transition-colors ${
                    active
                      ? 'bg-blue-600/10 text-blue-700 dark:text-blue-400 border border-blue-500/30'
                      : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60 border border-transparent'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="flex-1 text-start">{isAr ? item.labelAr : item.labelEn}</span>
                  {item.badge && (
                    <span
                      className={`px-1.5 py-0.5 rounded font-mono text-[9px] font-bold border ${
                        item.badge === 'FREE'
                          ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                          : 'border-indigo-500/40 bg-indigo-500/15 text-indigo-700 dark:text-indigo-300'
                      }`}
                    >
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </aside>

        {/* Main Panel */}
        <main className="flex-1 min-w-0 p-4 sm:p-6 space-y-6 overflow-y-auto">
          {analysisError && (
            <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-700 dark:text-rose-300">
              {analysisError}
            </div>
          )}

          {/* OVERVIEW */}
          {section === 'overview' && (
            <div className="space-y-6">
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 space-y-4">
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                  <div className="space-y-1">
                    <h2 className="font-display text-xl font-bold">
                      {isAr ? 'بيئة هندسة وتطوير إضافات FiveM' : 'FiveM Engineering & Resource Verification Studio'}
                    </h2>
                    <p className="text-sm text-slate-600 dark:text-slate-400 max-w-2xl">
                      {isAr
                        ? 'فاحص توافق ثابت حقيقي، مدقق أمان دفاعي للأحداث، مساعد AI عبر Gemini Interactions API، مخطط ترحيل أطر، ومختبر اختبار صادق يميز بين PASS و BLOCKED و NOT TESTED.'
                        : 'Real static Compatibility Doctor, defensive Secure Event Auditor, server-side Gemini AI patch assistant, Framework Migration planner, and honest FXServer Test Lab.'}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2 shrink-0">
                    <Link
                      href="/resources/collection"
                      className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium"
                    >
                      <PackageOpen className="w-4 h-4" />
                      {isAr ? 'موارد FiveM المجانية (MIT)' : 'Free FiveM Resources (MIT)'}
                    </Link>
                    <Link
                      href="/developer-products"
                      className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium"
                    >
                      <Wrench className="w-4 h-4" />
                      {isAr ? 'حزم أدوات المطورين ($100 / 6 أشهر)' : 'Tool Bundles ($100 / 6 mo)'}
                    </Link>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-2">
                  <span className="text-xs text-slate-500">{isAr ? 'حمّل أحد موارد Wave 1 المبنية:' : 'Load Wave 1 built resource:'}</span>
                  {WAVE1_OPTIONS.map((opt) => (
                    <button
                      key={opt.slug}
                      type="button"
                      onClick={() => loadWave1(opt.slug, true)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-mono border transition-colors ${
                        resourceName === opt.slug
                          ? 'border-blue-500 bg-blue-600/10 text-blue-600 dark:text-blue-400'
                          : 'border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Honest Live Scan Summary */}
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 space-y-2">
                  <p className="text-xs text-slate-500">Compatibility Doctor</p>
                  <StatusPill status={compatReport?.overallStatus || 'NOT TESTED'} />
                  <p className="text-xs font-mono text-slate-500">
                    {compatReport ? `${compatReport.summary.errors} errors · ${compatReport.summary.warnings} warnings` : 'Run scan'}
                  </p>
                </div>
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 space-y-2">
                  <p className="text-xs text-slate-500">Secure Event Auditor</p>
                  <StatusPill status={secReport?.status || 'NOT TESTED'} />
                  <p className="text-xs font-mono text-slate-500">
                    {secReport ? `${secReport.events.length} events · risk=${secReport.overallRisk}` : 'Run scan'}
                  </p>
                </div>
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 space-y-2">
                  <p className="text-xs text-slate-500">FXServer Runtime Test</p>
                  <StatusPill status="NOT TESTED" />
                  <p className="text-xs text-slate-500">No Local Test Agent connected</p>
                </div>
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 space-y-2">
                  <p className="text-xs text-slate-500">Gemini AI Patch Assistant</p>
                  <StatusPill status={aiConfigured ? 'PASS' : 'BLOCKED'} />
                  <p className="text-xs text-slate-500">
                    {aiConfigured ? 'Interactions API ready (draft-only)' : 'GEMINI_API_KEY not configured'}
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* MY RESOURCES */}
          {section === 'resources' && (
            <div className="space-y-4">
              <h2 className="font-display text-lg font-bold">{isAr ? 'مشاريع FiveM Studio' : 'My FiveM Studio Resources'}</h2>
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 space-y-3">
                <p className="text-xs font-semibold text-slate-500 uppercase tracking-wider">
                  {isAr ? 'موارد Wave 1 الجاهزة للفحص الفوري' : 'Built Wave 1 Repository Resources'}
                </p>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  {WAVE1_OPTIONS.map((opt) => (
                    <button
                      key={opt.slug}
                      type="button"
                      onClick={() => loadWave1(opt.slug, true)}
                      className="text-start p-4 rounded-xl border border-emerald-500/30 bg-emerald-500/5 hover:bg-emerald-500/10 transition-colors"
                    >
                      <p className="font-mono text-sm font-bold text-slate-900 dark:text-white">{opt.slug}</p>
                      <p className="text-xs text-slate-500 mt-1">{opt.label}</p>
                    </button>
                  ))}
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 space-y-2">
                <p className="text-xs font-semibold text-slate-500 uppercase tracking-wider">
                  {isAr ? 'المشاريع المحفوظة في قاعدة البيانات' : 'Database-Backed Studio Projects'}
                </p>
                {effectiveDbProjectsStatus === 'unauth' && (
                  <div className="flex items-center justify-between text-xs text-slate-500 py-2">
                    <span>{isAr ? 'سجّل الدخول لإدارة مشاريعك الخاصة المحفوظة.' : 'Sign in to view or create persistent Studio projects.'}</span>
                    <button
                      type="button"
                      onClick={() => openAuthModal('signin')}
                      className="px-3 py-1.5 rounded-lg bg-blue-600 text-white font-medium"
                    >
                      {isAr ? 'تسجيل الدخول' : 'Sign In'}
                    </button>
                  </div>
                )}
                {effectiveDbProjectsStatus === 'setup_required' && (
                  <p className="text-xs text-amber-700 dark:text-amber-300 py-2">
                    {isAr
                      ? 'جداول FiveM Studio لم تُطبق بعد على قاعدة البيانات. شغّل supabase/migrations/0014_fivem_studio.sql في بيئة Staging.'
                      : 'FiveM Studio DB tables are not applied yet. Run supabase/migrations/0014_fivem_studio.sql on Staging to enable persistence.'}
                  </p>
                )}
                {effectiveDbProjectsStatus === 'ready' && dbProjects.length === 0 && (
                  <p className="text-xs text-slate-500 py-2">
                    {isAr ? 'لا توجد مشاريع محفوظة بعد.' : 'No persistent Studio projects created yet.'}
                  </p>
                )}
                {effectiveDbProjectsStatus === 'ready' && dbProjects.map((p) => (
                  <div key={p.id} className="flex items-center justify-between py-2 border-t border-slate-200 dark:border-slate-800 text-xs">
                    <span className="font-mono font-semibold">{p.name} ({p.version})</span>
                    <StatusPill status={p.buildStatus} />
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* PROJECT WORKSPACE */}
          {section === 'workspace' && (
            <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 min-h-[540px]">
              {/* File Explorer */}
              <div className="xl:col-span-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] flex flex-col overflow-hidden">
                <div className="px-3 py-2.5 border-b border-slate-200 dark:border-slate-800 text-xs font-semibold flex items-center justify-between">
                  <span className="flex items-center gap-1.5">
                    <FolderGit2 className="w-3.5 h-3.5 text-blue-500" />
                    {isAr ? 'الملفات' : 'Files'} ({files.length})
                  </span>
                </div>
                <div className="p-2 flex-1 overflow-y-auto space-y-1">
                  {files.map((f) => (
                    <button
                      key={f.path}
                      type="button"
                      onClick={() => setActiveFilePath(f.path)}
                      className={`w-full text-start px-2.5 py-1.5 rounded-lg text-xs font-mono flex items-center gap-1.5 ${
                        activeFilePath === f.path
                          ? 'bg-blue-600/15 text-blue-700 dark:text-blue-300'
                          : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      <FileCode2 className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate">{f.path}</span>
                    </button>
                  ))}
                </div>
                <div className="p-2 border-t border-slate-200 dark:border-slate-800 flex gap-1.5">
                  <input
                    value={newFileName}
                    onChange={(e) => setNewFileName(e.target.value)}
                    placeholder="locales/ar.lua"
                    className="flex-1 min-w-0 px-2 py-1 text-xs font-mono rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17]"
                  />
                  <button
                    type="button"
                    onClick={addEmptyFile}
                    aria-label="Add file"
                    className="p-1.5 rounded bg-blue-600 text-white"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {/* Code Editor */}
              <div className="xl:col-span-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-950 text-slate-100 flex flex-col overflow-hidden">
                <div className="px-4 py-2.5 border-b border-slate-800 flex items-center justify-between text-xs font-mono">
                  <span className="text-blue-300">{activeFile?.path || 'No file selected'}</span>
                  <button
                    type="button"
                    onClick={() => runAnalysis()}
                    className="px-2.5 py-1 rounded bg-blue-600 hover:bg-blue-500 text-white font-sans text-[11px]"
                  >
                    {isAr ? 'تحليل الملفات' : 'Re-Scan'}
                  </button>
                </div>
                <textarea
                  value={activeFile?.content || ''}
                  onChange={(e) => {
                    const val = e.target.value;
                    setFiles((prev) =>
                      prev.map((f) => (f.path === activeFilePath ? { ...f, content: val } : f))
                    );
                  }}
                  spellCheck={false}
                  className="flex-1 min-h-[420px] p-4 bg-slate-950 text-slate-100 font-mono text-xs leading-relaxed focus:outline-none resize-none"
                />
              </div>

              {/* Live Diagnostics Panel */}
              <div className="xl:col-span-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] flex flex-col overflow-hidden">
                <div className="px-3 py-2.5 border-b border-slate-200 dark:border-slate-800 text-xs font-semibold flex items-center justify-between">
                  <span>{isAr ? 'التشخيص المباشر' : 'Diagnostics'}</span>
                  <StatusPill status={compatReport?.overallStatus || 'NOT TESTED'} />
                </div>
                <div className="p-3 flex-1 overflow-y-auto space-y-2 text-xs">
                  {compatReport?.diagnostics.length === 0 && (
                    <p className="text-emerald-600 dark:text-emerald-400">
                      {isAr ? 'لا توجد أخطاء ثابتة مكتشفة.' : 'No static issues detected.'}
                    </p>
                  )}
                  {compatReport?.diagnostics.map((d) => (
                    <div key={d.id} className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 space-y-1">
                      <p className="font-mono font-semibold text-[11px]">{d.code}</p>
                      <p className="text-slate-600 dark:text-slate-400">{d.message}</p>
                      <p className="text-[11px] text-slate-500">{d.file}{d.line ? `:${d.line}` : ''}</p>
                    </div>
                  ))}
                  <div className="pt-2 border-t border-slate-200 dark:border-slate-800">
                    <button
                      type="button"
                      onClick={() => setSection('ai')}
                      className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-blue-600 text-white font-medium"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      {isAr ? 'اطلب تعديلاً من AI' : 'Ask AI for Draft Patch'}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* AI ASSISTANT */}
          {section === 'ai' && (
            <div className="space-y-4 max-w-4xl">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-display text-lg font-bold flex items-center gap-2">
                  <Sparkles className="w-5 h-5 text-blue-500" />
                  {isAr ? 'مساعد AI لكتابة وإصلاح السكربتات (Draft Patch فقط)' : 'AI Script Builder & Repair Assistant (Draft Patches Only)'}
                </h2>
                <StatusPill status={aiConfigured ? 'PASS' : 'BLOCKED'} />
              </div>

              <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-3 text-xs text-amber-800 dark:text-amber-300">
                {isAr
                  ? 'مهم: لا يتم تطبيق أي كود AI تلقائياً ولا يُوسم بأنه Verified. كل مخرج يظهر كمسودة Diff قابلة للتطبيق أو الرفض بواسطة المطور.'
                  : 'Every AI response uses Gemini Interactions API (server-side) and produces a reviewable Draft Patch Diff. Code is never auto-applied or marked Verified.'}
              </div>

              <form onSubmit={submitAiPrompt} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 space-y-3">
                <div className="flex flex-wrap gap-2">
                  {(['build', 'repair', 'security_fix', 'migration', 'explain'] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setAiMode(m)}
                      className={`px-3 py-1 rounded-lg text-xs font-mono border ${
                        aiMode === m
                          ? 'border-blue-500 bg-blue-600/10 text-blue-600 dark:text-blue-400'
                          : 'border-slate-200 dark:border-slate-700'
                      }`}
                    >
                      {m}
                    </button>
                  ))}
                </div>
                <textarea
                  value={aiPrompt}
                  onChange={(e) => setAiPrompt(e.target.value)}
                  rows={4}
                  placeholder={isAr ? 'اشرح الميزة أو الخطأ المطلوب معالجته...' : 'Describe the FiveM feature, bug, or security hardening task...'}
                  className="w-full p-3 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17]"
                />
                <button
                  type="submit"
                  disabled={aiLoading}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white text-xs font-medium"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  {aiLoading ? (isAr ? 'جاري التوليد...' : 'Generating Patch…') : isAr ? 'إنشاء مسودة Patch' : 'Generate Draft Patch'}
                </button>
              </form>

              {aiError && (
                <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-700 dark:text-rose-300">
                  {aiError}
                </div>
              )}

              {aiPatch && (
                <div className="rounded-xl border border-blue-500/30 bg-white dark:bg-[#111827] p-5 space-y-4">
                  <div className="flex items-start justify-between gap-4">
                    <div>
                      <p className="text-xs font-mono text-blue-500">{aiPatch.id} · {aiPatch.model}</p>
                      <h3 className="font-display font-bold">{aiPatch.summary}</h3>
                    </div>
                    <StatusPill status={aiPatch.verificationStatus} />
                  </div>
                  <p className="text-sm text-slate-600 dark:text-slate-300">{aiPatch.explanation}</p>
                  {aiPatch.proposedChanges.map((ch, idx) => (
                    <div key={`${ch.file}-${idx}`} className="rounded-lg border border-slate-200 dark:border-slate-800 overflow-hidden">
                      <div className="px-3 py-2 bg-slate-100 dark:bg-slate-900 text-xs font-mono flex items-center justify-between">
                        <span>{ch.file} ({ch.action})</span>
                      </div>
                      <pre className="p-3 bg-slate-950 text-emerald-300 text-xs font-mono overflow-x-auto">{ch.unifiedDiff}</pre>
                      <p className="p-2.5 text-xs text-slate-500">{ch.rationale}</p>
                    </div>
                  ))}
                  <div className="flex flex-wrap gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                    {patchDecision === 'pending' ? (
                      <>
                        <button
                          type="button"
                          onClick={applyAiPatch}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-medium"
                        >
                          <Check className="w-3.5 h-3.5" />
                          {isAr ? 'تطبيق المسودة في المحرر' : 'Apply Draft to Editor'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setPatchDecision('rejected')}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium"
                        >
                          <X className="w-3.5 h-3.5" />
                          {isAr ? 'رفض' : 'Reject'}
                        </button>
                      </>
                    ) : (
                      <span className="text-xs font-mono text-slate-500">
                        Decision: {patchDecision.toUpperCase()} — Run Checks & FXServer test before release.
                      </span>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* COMPATIBILITY DOCTOR */}
          {section === 'compatibility' && compatReport && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-lg font-bold">Compatibility Doctor — {compatReport.resourceName}</h2>
                <StatusPill status={compatReport.overallStatus} />
              </div>

              <p className="text-xs text-slate-500">{compatReport.runtimeNotice}</p>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {compatReport.checks.map((c) => (
                  <div key={c.label} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold">{c.label}</span>
                      <StatusPill status={c.status} />
                    </div>
                    <p className="text-xs text-slate-500">{c.detail}</p>
                  </div>
                ))}
              </div>

              {/* Dependency Graph */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 space-y-3">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">Dependency Graph</h3>
                <div className="flex flex-wrap gap-2">
                  {compatReport.dependencyGraph.nodes.map((node) => (
                    <span
                      key={node.id}
                      className={`px-3 py-1.5 rounded-lg text-xs font-mono border ${
                        node.kind === 'resource'
                          ? 'border-blue-500/40 bg-blue-500/10 text-blue-600 dark:text-blue-300'
                          : node.kind === 'missing'
                          ? 'border-rose-500/40 bg-rose-500/10 text-rose-600 dark:text-rose-300'
                          : 'border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800'
                      }`}
                    >
                      {node.label} ({node.kind})
                    </span>
                  ))}
                </div>
              </div>

              {/* Cfx Escrow Assessment */}
              <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-4 space-y-2 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-semibold">Cfx.re Asset Escrow Eligibility (Static Assessment)</span>
                  <StatusPill status={compatReport.escrow.status} />
                </div>
                {compatReport.escrow.notes.map((n) => (
                  <p key={n} className="text-slate-700 dark:text-slate-300">{n}</p>
                ))}
              </div>
            </div>
          )}

          {/* SECURITY AUDITOR */}
          {section === 'security' && secReport && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-lg font-bold">Secure Event Auditor — {secReport.resourceName}</h2>
                <StatusPill status={secReport.status} />
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                {(['Critical', 'High', 'Medium', 'Low', 'Informational'] as const).map((sev) => (
                  <div key={sev} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-3 text-center">
                    <p className="font-mono text-lg font-bold">{secReport.counts[sev]}</p>
                    <p className="text-[11px] text-slate-500">{sev}</p>
                  </div>
                ))}
              </div>

              {secReport.findings.length === 0 ? (
                <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4 text-sm text-emerald-700 dark:text-emerald-300">
                  No static vulnerability patterns matched. Static analysis cannot guarantee zero runtime vulnerabilities.
                </div>
              ) : (
                <div className="space-y-3">
                  {secReport.findings.map((f) => (
                    <div key={f.id} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 space-y-2 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-sm">{f.title}</span>
                        <span className="font-mono px-2 py-0.5 rounded border border-rose-500/40 bg-rose-500/10 text-rose-600 dark:text-rose-300">
                          {f.severity} · {f.confidenceClass}
                        </span>
                      </div>
                      <p className="font-mono text-slate-500">{f.file}:{f.line}</p>
                      <p className="text-slate-600 dark:text-slate-300"><strong>Risk:</strong> {f.attackScenario}</p>
                      <p className="text-emerald-700 dark:text-emerald-400"><strong>Recommended Fix:</strong> {f.recommendedFix}</p>
                    </div>
                  ))}
                </div>
              )}

              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 space-y-1 text-xs text-slate-500">
                {secReport.limitations.map((l) => (
                  <p key={l}>• {l}</p>
                ))}
              </div>
            </div>
          )}

          {/* PERFORMANCE LAB */}
          {section === 'performance' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-display text-lg font-bold">Performance Lab &amp; Resmon Log Analyzer</h2>
                  <p className="text-xs text-slate-500">
                    Combines real static Lua tick scanning with optional pasted FXServer resmon output. Never invents FPS numbers.
                  </p>
                </div>
                {perfReport && <StatusPill status={perfReport.overallStatus} />}
              </div>

              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 space-y-3">
                <label className="text-xs font-medium block">
                  Optional FXServer resmon output (e.g. <code>sq_bridge 0.02 ms 1.4 MiB</code>)
                </label>
                <textarea
                  rows={3}
                  value={resmonInput}
                  onChange={(e) => setResmonInput(e.target.value)}
                  placeholder="my_resource   0.24 ms   4.8 MiB"
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17] p-2.5 text-xs font-mono"
                />
                <button
                  type="button"
                  onClick={() => void runAnalysis()}
                  disabled={analyzing}
                  className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium"
                >
                  {analyzing ? 'Scanning...' : 'Run Performance Scan'}
                </button>
              </div>

              {perfReport && (
                <div className="space-y-3">
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-3">
                      <p className="font-mono text-xl font-bold">{perfReport.score}/100</p>
                      <p className="text-slate-500">Static Score</p>
                    </div>
                    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-3">
                      <p className="font-mono text-xl font-bold">{perfReport.unthrottledWaits}</p>
                      <p className="text-slate-500">Wait(0) Hits</p>
                    </div>
                    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-3">
                      <p className="font-mono text-xl font-bold">{perfReport.hotLoopsDetected}</p>
                      <p className="text-slate-500">Hot Loops</p>
                    </div>
                    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-3">
                      <p className="font-mono text-xl font-bold">{perfReport.heavyPoolScans}</p>
                      <p className="text-slate-500">GetGamePool Scans</p>
                    </div>
                  </div>
                  <p className="text-xs text-slate-500">{perfReport.runtimeNote}</p>
                  {perfReport.resmonEntries.length > 0 && (
                    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 space-y-2 text-xs">
                      <p className="font-semibold">Parsed Resmon Samples</p>
                      {perfReport.resmonEntries.map((r) => (
                        <div key={r.resource} className="flex items-center justify-between font-mono">
                          <span>{r.resource}</span>
                          <span>{r.cpuMs.toFixed(2)} ms {r.memoryMb !== null ? `· ${r.memoryMb} MiB` : ''} ({r.status})</span>
                        </div>
                      ))}
                    </div>
                  )}
                  {sqlReport && (
                    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 space-y-1 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold">SQL &amp; oxmysql Static Check</span>
                        <StatusPill status={sqlReport.overallStatus} />
                      </div>
                      <p className="text-slate-500">
                        SQL files: {sqlReport.sqlFilesCount} · Lua MySQL calls: {sqlReport.luaQueryCalls} · Findings: {sqlReport.findings.length}
                      </p>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* FXSERVER TEST LAB */}
          {section === 'test_lab' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-display text-lg font-bold">FXServer Test Lab</h2>
                  <p className="text-xs text-slate-500">
                    Level 1 executes live right now. Levels 2–7 stay honestly BLOCKED until a Local Test Agent connects.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={runTestLab}
                  disabled={analyzing}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-medium"
                >
                  <Play className="w-3.5 h-3.5" />
                  {isAr ? 'تشغيل مصفوفة الاختبار' : 'Run Allowlisted Jobs'}
                </button>
              </div>

              <div className="space-y-2">
                {testJobs.length === 0 && (
                  <p className="text-xs text-slate-500 py-6 text-center rounded-xl border border-dashed border-slate-300 dark:border-slate-700">
                    Click “Run Allowlisted Jobs” to execute Level 1 checks and inspect Local Agent requirements.
                  </p>
                )}
                {testJobs.map((j) => (
                  <div key={j.id} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 space-y-1.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold">Level {j.level} · {j.label}</span>
                      <StatusPill status={j.status} />
                    </div>
                    <p className="text-slate-500">{j.detail}</p>
                    <pre className="p-2 rounded bg-slate-950 text-slate-300 font-mono text-[11px] overflow-x-auto">
                      {j.logs.join('\n')}
                    </pre>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* FRAMEWORK MIGRATION */}
          {section === 'migration' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="font-display text-lg font-bold">Framework Migration Assistant</h2>
                <div className="flex items-center gap-2">
                  <select
                    value={targetFramework}
                    onChange={(e) => {
                      const next = e.target.value as FiveMFramework;
                      setTargetFramework(next);
                      runAnalysis(files, resourceName, next);
                    }}
                    className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] text-xs"
                  >
                    <option value="Qbox">Target: Qbox</option>
                    <option value="QBCore">Target: QBCore</option>
                    <option value="ESX">Target: ESX</option>
                    <option value="Standalone">Target: Standalone</option>
                  </select>
                </div>
              </div>

              {migrationReport && (
                <div className="space-y-4">
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 flex items-center justify-between text-xs">
                    <span>Detected: <strong>{migrationReport.sourceFramework}</strong> → <strong>{migrationReport.targetFramework}</strong></span>
                    <StatusPill status={migrationReport.readiness} />
                  </div>
                  <pre className="p-4 rounded-xl bg-slate-950 text-sky-300 text-xs font-mono overflow-x-auto">
                    {migrationReport.diffPreview}
                  </pre>
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 space-y-1.5 text-xs">
                    <p className="font-semibold">Manual Review Checklist</p>
                    {migrationReport.manualReviewChecklist.map((item) => (
                      <p key={item} className="text-slate-600 dark:text-slate-400">• {item}</p>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* PRODUCT LINE 1: FREE OPEN-SOURCE FIVE M RESOURCES */}
          {section === 'collection' && <FreeResourcesView embedded />}

          {/* PRODUCT LINE 2: STANDALONE DEVELOPER PRODUCTS ($100 / 6 MONTHS WHOP) */}
          {section === 'dev_products' && (
            <DeveloperProductsView
              embedded
              onNavigateStudioSection={(target) => setSection(target as StudioSection)}
            />
          )}

          {/* DESKTOP AGENT */}
          {section === 'desktop_agent' && (
            <div className="rounded-xl border border-indigo-500/30 bg-white dark:bg-[#111827] p-6 space-y-4 text-sm max-w-3xl">
              <div className="flex items-center gap-2">
                <Laptop className="w-5 h-5 text-indigo-500" />
                <h2 className="font-display text-lg font-bold">SIDEQUEST Desktop Agent (Windows-first Foundation)</h2>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                Standalone local developer tool located at <code>packages/sidequest-desktop-agent/</code>. Performs read-only manifest, Lua performance, security scanning, local FXServer detection, and backend-verified license checks — with <strong>ZERO Whop API keys</strong> embedded and <strong>ZERO remote code loading</strong>.
              </p>
              <pre className="p-3 rounded-lg bg-slate-950 text-emerald-300 font-mono text-xs overflow-x-auto">
{`node packages/sidequest-desktop-agent/src/cli.mjs scan ./packages/sidequest-resources/sq_bridge
node packages/sidequest-desktop-agent/src/cli.mjs detect-fxserver`}
              </pre>
              <p className="text-xs text-amber-700 dark:text-amber-300">
                Windows signed installer (.exe) is not yet compiled in CI (requires Authenticode code signing certificate). No desktop binary is ever claimed un-reverse-engineerable.
              </p>
            </div>
          )}

          {/* MY PURCHASES / LICENSES */}
          {(section === 'purchases' || section === 'licenses') && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 space-y-4 text-xs max-w-4xl">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="font-display text-lg font-bold">
                    {section === 'purchases' ? 'My Developer Product Purchases' : 'License Keys & Bound Devices'}
                  </h2>
                  <p className="text-slate-500">
                    Strictly separated from SIDEQUEST SaaS plans and free open-source FiveM resources.
                  </p>
                </div>
                {isAuthenticated && (
                  <button
                    type="button"
                    onClick={() => {
                      setPurchasesState((p) => ({ ...p, loading: true }));
                      apiFetch('/api/dev-products/purchases')
                        .then((r) => r.json())
                        .then((j) =>
                          setPurchasesState({
                            loading: false,
                            setupRequired: Boolean(j.setupRequired),
                            orders: j.orders || [],
                            licenses: j.licenses || [],
                            devices: j.devices || [],
                          })
                        )
                        .catch(() => setPurchasesState((p) => ({ ...p, loading: false })));
                    }}
                    className="px-3 py-1.5 rounded-lg bg-indigo-600 text-white font-medium"
                  >
                    {purchasesState.loading ? 'Loading...' : 'Refresh from Server'}
                  </button>
                )}
              </div>
              {!isAuthenticated ? (
                <button
                  type="button"
                  onClick={() => openAuthModal('signin')}
                  className="px-4 py-2 rounded-lg bg-blue-600 text-white font-medium"
                >
                  Sign In to View Purchases &amp; Licenses
                </button>
              ) : (
                <div className="space-y-3">
                  {purchasesState.setupRequired && (
                    <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-amber-800 dark:text-amber-200">
                      Run <code>supabase/migrations/0016_dual_product_lines.sql</code> on Staging to activate persisted purchases, SHA-256 licenses, and device bindings.
                    </p>
                  )}
                  <p className="text-slate-500">
                    Orders: {purchasesState.orders.length} · Licenses: {purchasesState.licenses.length} · Bound Devices: {purchasesState.devices.length}
                  </p>
                  {deviceResetFeedback && (
                    <p
                      className={`rounded-lg border p-2.5 text-xs ${
                        deviceResetFeedback.kind === 'error'
                          ? 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-200'
                          : 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-200'
                      }`}
                    >
                      {deviceResetFeedback.message}
                    </p>
                  )}
                  {revealedKeyInfo && (
                    <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-3 space-y-2 text-xs">
                      <p className="font-semibold text-emerald-700 dark:text-emerald-200">
                        One-Time License Key ({revealedKeyInfo.productId} · v{revealedKeyInfo.keyVersion}) — Copy now, it will not be shown again:
                      </p>
                      <div className="flex flex-wrap items-center gap-2">
                        <code className="px-2 py-1 rounded bg-slate-900 text-emerald-300 font-mono break-all select-all">
                          {revealedKeyInfo.licenseKey}
                        </code>
                        <button
                          type="button"
                          onClick={() => navigator.clipboard?.writeText(revealedKeyInfo.licenseKey).catch(() => {})}
                          className="px-2.5 py-1 rounded bg-emerald-600 text-white font-medium"
                        >
                          Copy Key
                        </button>
                        <button
                          type="button"
                          onClick={() => setRevealedKeyInfo(null)}
                          className="px-2.5 py-1 rounded border border-emerald-500/40 text-emerald-700 dark:text-emerald-200"
                        >
                          Hide
                        </button>
                      </div>
                    </div>
                  )}
                  {section === 'licenses' && purchasesState.licenses.map((lic) => (
                    <div key={lic.id} className="flex flex-wrap items-center justify-between gap-2 border border-slate-200 dark:border-slate-800 rounded-lg p-3">
                      <div className="space-y-0.5">
                        <div className="font-semibold">{lic.product_id} · <span className="font-mono">{lic.key_prefix}…</span> (v{lic.key_version || 1})</div>
                        <div className="text-slate-500">Status: {lic.status.toUpperCase()} · Max devices: {lic.max_devices}</div>
                      </div>
                      {lic.status === 'active' && (
                        <div className="flex flex-wrap items-center gap-2">
                          {lic.has_pending_key_reveal && (
                            <button
                              type="button"
                              disabled={licenseActionBusyId === lic.id}
                              onClick={async () => {
                                setDeviceResetFeedback(null);
                                setLicenseActionBusyId(lic.id);
                                try {
                                  const res = await apiFetch('/api/dev-products/licenses/reveal', {
                                    method: 'POST',
                                    headers: { 'Content-Type': 'application/json' },
                                    body: JSON.stringify({ licenseId: lic.id }),
                                  });
                                  const payload = (await res.json().catch(() => ({}))) as { error?: string; licenseKey?: string; keyVersion?: number; productId?: string };
                                  if (!res.ok || !payload.licenseKey) {
                                    setDeviceResetFeedback({ kind: 'error', message: payload.error || `Failed to reveal key (HTTP ${res.status}).` });
                                    return;
                                  }
                                  setRevealedKeyInfo({
                                    licenseId: lic.id,
                                    productId: payload.productId || lic.product_id,
                                    licenseKey: payload.licenseKey,
                                    keyVersion: payload.keyVersion || lic.key_version || 1,
                                  });
                                  setPurchasesState((prev) => ({
                                    ...prev,
                                    licenses: prev.licenses.map((x) => (x.id === lic.id ? { ...x, has_pending_key_reveal: false } : x)),
                                  }));
                                } catch {
                                  setDeviceResetFeedback({ kind: 'error', message: 'Network error while revealing license key.' });
                                } finally {
                                  setLicenseActionBusyId(null);
                                }
                              }}
                              className="px-2.5 py-1 rounded bg-emerald-600 text-white font-medium disabled:opacity-50"
                            >
                              Reveal Key (Once)
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={licenseActionBusyId === lic.id}
                            onClick={async () => {
                              setDeviceResetFeedback(null);
                              setLicenseActionBusyId(lic.id);
                              try {
                                const res = await apiFetch('/api/dev-products/licenses/rotate', {
                                  method: 'POST',
                                  headers: { 'Content-Type': 'application/json' },
                                  body: JSON.stringify({ licenseId: lic.id }),
                                });
                                const payload = (await res.json().catch(() => ({}))) as { error?: string; licenseKey?: string; keyPrefix?: string; keyVersion?: number; devicesRevoked?: number; productId?: string };
                                if (!res.ok || !payload.licenseKey) {
                                  setDeviceResetFeedback({ kind: 'error', message: payload.error || `Failed to rotate key (HTTP ${res.status}).` });
                                  return;
                                }
                                setRevealedKeyInfo({
                                  licenseId: lic.id,
                                  productId: payload.productId || lic.product_id,
                                  licenseKey: payload.licenseKey,
                                  keyVersion: payload.keyVersion || (lic.key_version || 1) + 1,
                                });
                                setPurchasesState((prev) => ({
                                  ...prev,
                                  licenses: prev.licenses.map((x) =>
                                    x.id === lic.id
                                      ? { ...x, key_prefix: payload.keyPrefix || x.key_prefix, key_version: payload.keyVersion || (x.key_version || 1) + 1, has_pending_key_reveal: false }
                                      : x
                                  ),
                                  devices: prev.devices.map((d) => (d.license_id === lic.id ? { ...d, is_active: false } : d)),
                                }));
                                setDeviceResetFeedback({
                                  kind: 'ok',
                                  message: `Rotated license key to v${payload.keyVersion || (lic.key_version || 1) + 1}. Deactivated ${payload.devicesRevoked ?? 0} bound device(s).`,
                                });
                              } catch {
                                setDeviceResetFeedback({ kind: 'error', message: 'Network error while rotating license key.' });
                              } finally {
                                setLicenseActionBusyId(null);
                              }
                            }}
                            className="px-2.5 py-1 rounded border border-amber-500/40 text-amber-600 dark:text-amber-300 font-medium disabled:opacity-50"
                          >
                            Rotate Key
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                  {section === 'licenses' && purchasesState.devices.map((d) => (
                    <div key={d.id} className="flex items-center justify-between border border-slate-200 dark:border-slate-800 rounded-lg p-3">
                      <span>{d.device_label} ({d.os_platform}) — {d.is_active ? 'ACTIVE' : 'RESET'}</span>
                      {d.is_active && (
                        <button
                          type="button"
                          onClick={async () => {
                            setDeviceResetFeedback(null);
                            try {
                              const res = await apiFetch('/api/dev-products/devices/reset', {
                                method: 'POST',
                                headers: { 'Content-Type': 'application/json' },
                                body: JSON.stringify({ deviceId: d.id }),
                              });
                              const payload = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
                              if (!res.ok) {
                                setDeviceResetFeedback({
                                  kind: 'error',
                                  message: payload.error || `Failed to reset device (HTTP ${res.status}).`,
                                });
                                return;
                              }
                              setPurchasesState((prev) => ({
                                ...prev,
                                devices: prev.devices.map((x) => (x.id === d.id ? { ...x, is_active: false } : x)),
                              }));
                              setDeviceResetFeedback({
                                kind: 'ok',
                                message: payload.message || 'Device unbound cleanly.',
                              });
                            } catch {
                              setDeviceResetFeedback({
                                kind: 'error',
                                message: 'Network error while resetting device. Please retry.',
                              });
                            }
                          }}
                          className="px-2.5 py-1 rounded border border-rose-500/40 text-rose-500"
                        >
                          Reset Device
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* DOWNLOADS / UPDATES / SUPPORT / DOCS / GITHUB / RELEASES / TEAM / SETTINGS */}
          {(section === 'downloads' || section === 'updates' || section === 'support' || section === 'github' || section === 'releases' || section === 'team' || section === 'docs' || section === 'settings') && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 space-y-3 text-sm max-w-3xl">
              <h2 className="font-display text-lg font-bold capitalize">{section.replace('_', ' ')}</h2>
              {section === 'downloads' && (
                <div className="space-y-2 text-xs text-slate-600 dark:text-slate-400">
                  <p>Free Open-Source FiveM Resources (MIT, zero license required): <code>packages/sidequest-resources/sq_bridge</code>, <code>sq_startup_planner</code>, <code>sq_event_guard</code>, <code>sq_inventory_audit</code>.</p>
                  <p>Desktop Agent CLI Foundation: <code>packages/sidequest-desktop-agent/</code> (signed Windows binary pending Authenticode cert).</p>
                </div>
              )}
              {section === 'updates' && (
                <div className="space-y-2 text-xs text-slate-600 dark:text-slate-400">
                  <p>Release Readiness Check for active project ({resourceName}): {releaseReport ? `${releaseReport.overallStatus} (${releaseReport.recommendedTag || 'invalid semver'})` : 'run scan to verify'}.</p>
                </div>
              )}
              {section === 'support' && (
                <p className="text-xs text-slate-600 dark:text-slate-400">
                  Use Compatibility Doctor and FXServer Test Lab logs before filing issues. Free open-source FiveM resources and paid standalone Developer Products maintain separate support queues.
                </p>
              )}
              {section === 'github' && (
                <p className="text-slate-600 dark:text-slate-400">
                  Reuse SIDEQUEST&apos;s existing GitHub OAuth &amp; Webhook integration in Developer Workbench. Always connect test branches before enabling automatic PR patch checks.
                </p>
              )}
              {section === 'releases' && (
                <p className="text-slate-600 dark:text-slate-400">
                  Release lifecycle: <strong>Draft → Internal Test → Beta → Release Candidate → Stable → Deprecated</strong>.
                </p>
              )}
              {section === 'team' && (
                <p className="text-slate-600 dark:text-slate-400">
                  Workspace RBAC roles (Owner, Maintainer, Reviewer, Viewer) are defined in migration <code>0014_fivem_studio.sql</code>.
                </p>
              )}
              {section === 'docs' && (
                <ul className="list-disc ps-5 text-slate-600 dark:text-slate-400 space-y-1 text-xs">
                  <li>Free Open-Source Bridge: <code>packages/sidequest-resources/sq_bridge/README.md</code></li>
                  <li>Free Wave 1 Resources: <code>sq_startup_planner</code>, <code>sq_event_guard</code>, <code>sq_inventory_audit</code></li>
                  <li>Desktop Agent Foundation: <code>packages/sidequest-desktop-agent/README.md</code></li>
                  <li>Dual Product Lines SQL Migration: <code>supabase/migrations/0016_dual_product_lines.sql</code></li>
                </ul>
              )}
              {section === 'settings' && (
                <div className="space-y-3">
                  <p className="text-xs text-slate-600 dark:text-slate-400">
                    SIDEQUEST SaaS subscriptions, Standalone Developer Tool Bundles ($100 / 6 months via Whop per 10-tool category), and Free FiveM Resources (MIT) are strictly separated.
                  </p>
                  <Link
                    href="/billing"
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-blue-600 text-white text-xs font-medium"
                  >
                    <CreditCard className="w-3.5 h-3.5" />
                    {isAr ? 'فتح صفحة الفوترة' : 'Open Billing'}
                  </Link>
                </div>
              )}
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
