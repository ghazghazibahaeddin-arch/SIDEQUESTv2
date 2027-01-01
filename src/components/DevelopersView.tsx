'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  Code2,
  FlaskConical,
  Tag,
  ExternalLink,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Plus,
  LifeBuoy,
  Pencil,
  GitBranch,
  Send,
  RefreshCw,
  Copy,
  Check,
  Download,
  Activity,
  Bell,
  BellOff,
  FileCode2,
  Sparkles,
  TrendingUp,
  Upload,
  ShieldCheck,
  Package,
  Box,
  Link2,
  Trash2,
} from 'lucide-react';
import type { BootstrapPayload, NavSection, ResourceItem } from '../types/platform';
import { useAuth } from '../context/AuthContext';
import { canUserActInOrgClient } from '../lib/org-permissions';
import { safeReadJson } from '../lib/safe-json';
import { buildDeveloperResourceVelocityRows } from '../lib/analytics';
import {
  compileKeepAChangelog,
  evaluateDependencyDrift,
  evaluateResmonRegression,
  generateFxManifestAndVersionCheck,
} from '../lib/fivem-parser';
import { GroupedBarChart } from './AnalyticsCharts';
import { copyTextToClipboard } from '../lib/clipboard';
import { sanitizeHttpUrl } from '../lib/url-safety';
import { isValidSemVer } from '../lib/semver';

interface DevelopersViewProps {
  data: BootstrapPayload;
  focusedResourceId?: number | null;
  onRefresh: () => Promise<void>;
  onEnableDemoMode?: () => void;
  onFollowToggle?: (targetType: string, targetId: number) => Promise<void>;
  onOpenUserProfile?: (userId: number) => void;
  onNavigate?: (nav: NavSection, extraParams?: Record<string, string | null>) => void;
}

const CHECK_FIELDS = [
  { key: 'startupErrors', label: 'Startup Errors' },
  { key: 'missingDeps', label: 'Missing Dependencies' },
  { key: 'configErrors', label: 'Config Errors' },
  { key: 'luaErrors', label: 'Lua Errors' },
  { key: 'nuiErrors', label: 'NUI Errors' },
  { key: 'dbConnection', label: 'Database Connection' },
  { key: 'perfWarnings', label: 'Performance Warnings' },
] as const;

const RESOURCE_CATEGORIES = [
  'Scripts',
  'UI / NUI',
  'Inventory & Items',
  'Jobs & Economy',
  'Vehicles & Handling',
  'Anticheat & Security',
  'Admin & Tooling',
  'Framework Core',
  'Maps / MLO',
] as const;

const RESOURCE_LICENSES = [
  'MIT',
  'GPL-3.0',
  'Apache-2.0',
  'CC-BY-4.0',
  'Tebex / Cfx Escrow',
  'Proprietary',
] as const;

const FIVEM_FRAMEWORKS = ['Qbox', 'QBCore', 'ESX', 'Standalone'] as const;

function parseDependencyInput(raw: string): {
  dependencies: string[];
  dependencySpecs: { name: string; version: string; required: boolean }[];
} {
  const tokens = raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const dependencies: string[] = [];
  const dependencySpecs: { name: string; version: string; required: boolean }[] = [];
  for (const token of tokens) {
    const atIdx = token.indexOf('@');
    if (atIdx > 0) {
      const name = token.slice(0, atIdx).trim();
      const version = token.slice(atIdx + 1).trim() || '*';
      if (name) {
        dependencies.push(name);
        dependencySpecs.push({ name, version, required: true });
      }
    } else {
      dependencies.push(token);
      dependencySpecs.push({ name: token, version: '*', required: true });
    }
  }
  return { dependencies, dependencySpecs };
}

function formatBytesCompact(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function EditResourceGuidesForm({
  resource,
  onSave,
  onCancel,
}: {
  resource: ResourceItem;
  onSave: (payload: Record<string, unknown>) => Promise<void>;
  onCancel: () => void;
}) {
  const [category, setCategory] = useState(resource.category || 'Scripts');
  const [license, setLicense] = useState(resource.license || 'MIT');
  const [installGuide, setInstallGuide] = useState(resource.installGuide || '');
  const [configGuide, setConfigGuide] = useState(resource.configGuide || '');
  const [requirements, setRequirements] = useState(resource.requirements || '');
  const [officialUrl, setOfficialUrl] = useState(resource.officialAcquisitionUrl || '');
  const [docsUrl, setDocsUrl] = useState(resource.documentationUrl || '');
  const [supportUrl, setSupportUrl] = useState(resource.supportUrl || '');
  const [githubRepo, setGithubRepo] = useState(resource.githubRepo || '');
  const [imageUrlsText, setImageUrlsText] = useState((resource.imageUrls || []).join('\n'));

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSave({
          category,
          license,
          installGuide,
          configGuide,
          requirements,
          officialAcquisitionUrl: officialUrl,
          documentationUrl: docsUrl,
          supportUrl,
          githubRepo,
          imageUrls: imageUrlsText
            .split(/[\n,]+/)
            .map((s) => s.trim())
            .filter(Boolean),
        });
      }}
      className="p-4 rounded-xl bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800 space-y-3 text-xs"
    >
      <p className="font-semibold text-slate-900 dark:text-white">
        Edit Resource Guides, Classification &amp; Verified Links
      </p>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <select
          aria-label="Resource category"
          value={category}
          onChange={(e) => setCategory(e.target.value)}
          className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] px-3 py-1.5"
        >
          {RESOURCE_CATEGORIES.map((c) => (
            <option key={c} value={c}>{c}</option>
          ))}
        </select>
        <select
          aria-label="Resource license"
          value={license}
          onChange={(e) => setLicense(e.target.value)}
          className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] px-3 py-1.5"
        >
          {RESOURCE_LICENSES.map((l) => (
            <option key={l} value={l}>{l}</option>
          ))}
        </select>
      </div>
      <textarea
        rows={2}
        value={installGuide}
        onChange={(e) => setInstallGuide(e.target.value)}
        placeholder="Installation guide..."
        className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] px-3 py-2"
      />
      <textarea
        rows={2}
        value={configGuide}
        onChange={(e) => setConfigGuide(e.target.value)}
        placeholder="Configuration snippet / convars..."
        className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] px-3 py-2 font-mono"
      />
      <input
        type="text"
        value={requirements}
        onChange={(e) => setRequirements(e.target.value)}
        placeholder="Server / SQL / Artifact requirements..."
        className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] px-3 py-2"
      />
      <textarea
        rows={2}
        value={imageUrlsText}
        onChange={(e) => setImageUrlsText(e.target.value)}
        placeholder="Preview screenshot URLs (https://..., one per line)"
        className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] px-3 py-2 font-mono"
      />
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <input
          type="url"
          value={officialUrl}
          onChange={(e) => setOfficialUrl(e.target.value)}
          placeholder="Official Tebex / Cfx.re URL"
          className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] px-3 py-1.5"
        />
        <input
          type="text"
          value={githubRepo}
          onChange={(e) => setGithubRepo(e.target.value)}
          placeholder="GitHub repo (org/repo)"
          className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] px-3 py-1.5 font-mono"
        />
        <input
          type="url"
          value={docsUrl}
          onChange={(e) => setDocsUrl(e.target.value)}
          placeholder="Documentation URL"
          className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] px-3 py-1.5"
        />
        <input
          type="url"
          value={supportUrl}
          onChange={(e) => setSupportUrl(e.target.value)}
          placeholder="Official Support URL"
          className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] px-3 py-1.5"
        />
      </div>
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onCancel} className="px-3 py-1.5 rounded border border-slate-300 dark:border-slate-700">
          Cancel
        </button>
        <button type="submit" className="px-3.5 py-1.5 rounded bg-blue-600 text-white font-medium">
          Save Guides
        </button>
      </div>
    </form>
  );
}

export function DevelopersView({
  data,
  focusedResourceId = null,
  onRefresh,
  onEnableDemoMode,
  onFollowToggle,
  onOpenUserProfile,
  onNavigate,
}: DevelopersViewProps) {
  const { apiFetch, openAuthModal, pushToast } = useAuth();
  const [selectedResId, setSelectedResId] = useState<number>(focusedResourceId || data.resources[0]?.id || 0);
  const [tab, setTab] = useState<'stack' | 'compat' | 'releases' | 'resmon' | 'manifest' | 'support' | 'register'>('stack');

  useEffect(() => {
    if (!focusedResourceId) return;
    const timer = window.setTimeout(() => {
      setSelectedResId(focusedResourceId);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [focusedResourceId]);
  const [editingGuides, setEditingGuides] = useState(false);
  const [busyAction, setBusyAction] = useState<'register' | 'publish' | 'compat' | 'benchmark' | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [ghRepoDrafts, setGhRepoDrafts] = useState<Record<number, string>>({});
  const [ghSyncing, setGhSyncing] = useState(false);
  const [loadingRepos, setLoadingRepos] = useState(false);
  const [myGhRepos, setMyGhRepos] = useState<
    {
      id: number;
      fullName: string;
      stars: number;
      isPrivate: boolean;
      canWrite?: boolean;
      source?: 'github_app' | 'oauth';
      installationId?: number | null;
      permissions?: { admin: boolean; maintain: boolean; push: boolean; pull: boolean };
    }[]
  >([]);
  const [githubAppStatus, setGithubAppStatus] = useState<{ configured: boolean; slug: string | null }>({
    configured: false,
    slug: null,
  });
  const [ghResult, setGhResult] = useState<{
    repo: {
      fullName: string;
      stars: number;
      defaultBranch: string;
      htmlUrl: string;
      openIssuesCount: number;
      canWrite?: boolean;
    };
    authSource?: string;
    latestRelease: { tagName: string; name: string; htmlUrl: string } | null;
    tags?: { name: string; semver: string; isSemVer: boolean }[];
    openIssues: { number: number; title: string; url: string }[];
    fixedIssueCodes?: string[];
    notifiedServerOwners?: number;
  } | null>(null);
  const [ticketReplyInputs, setTicketReplyInputs] = useState<Record<number, string>>({});
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [linkAssetProjectId, setLinkAssetProjectId] = useState<string>('');
  const [linkAssetVersionId, setLinkAssetVersionId] = useState<string>('');
  const [linkAssetRelationship, setLinkAssetRelationship] = useState<
    'required_mlo' | 'prop_pack' | 'texture_pack' | 'vehicle_pack' | 'optional_addon'
  >('required_mlo');
  const [linkAssetNotes, setLinkAssetNotes] = useState<string>('');
  const [linkingAssetBusy, setLinkingAssetBusy] = useState(false);

  // Register Resource form
  const [resName, setResName] = useState('');
  const [resDesc, setResDesc] = useState('');
  const [resVersion, setResVersion] = useState('');
  const [resOrgId, setResOrgId] = useState('');
  const [resCategory, setResCategory] = useState<string>('Scripts');
  const [resLicense, setResLicense] = useState<string>('MIT');
  const [resDeps, setResDeps] = useState('ox_lib@>=3.20.0, oxmysql@>=2.9.0');
  const [resSelectedFrameworks, setResSelectedFrameworks] = useState<string[]>(['Qbox', 'QBCore']);
  const [resImageUrls, setResImageUrls] = useState('');
  const [resOfficialUrl, setResOfficialUrl] = useState('');
  const [resInstallGuide, setResInstallGuide] = useState('');

  // Release form
  const [relVersion, setRelVersion] = useState('');
  const [relChannel, setRelChannel] = useState<'stable' | 'beta' | 'deprecated'>('stable');
  const [relNotes, setRelNotes] = useState('');
  const [relGithubTag, setRelGithubTag] = useState('');
  const [relLinkedIssues, setRelLinkedIssues] = useState<number[]>([]);
  const [relBreakingNote, setRelBreakingNote] = useState('');
  const [relAutoCloseIssues, setRelAutoCloseIssues] = useState(true);
  const [relPackageFile, setRelPackageFile] = useState<File | null>(null);
  const relFileInputRef = useRef<HTMLInputElement | null>(null);

  // Resmon Benchmark form
  const [bmVersion, setBmVersion] = useState('');
  const [bmFramework, setBmFramework] = useState('Qbox');
  const [bmPlayers, setBmPlayers] = useState('64');
  const [bmIdleMs, setBmIdleMs] = useState('0.01');
  const [bmActiveMs, setBmActiveMs] = useState('0.04');
  const [bmServerMs, setBmServerMs] = useState('0.02');
  const [bmSqlPerMin, setBmSqlPerMin] = useState('12');
  const [bmMemoryKb, setBmMemoryKb] = useState('1840');
  const [bmNotes, setBmNotes] = useState('');

  // Compatibility Lab Test form (7 explicit checks)
  const [testFramework, setTestFramework] = useState('Qbox');
  const [testFrameworkVer, setTestFrameworkVer] = useState('1.18.0');
  const [testArtifact, setTestArtifact] = useState('10482');
  const [testDbEngine, setTestDbEngine] = useState('oxmysql 2.9');
  const [testScenario, setTestScenario] = useState('');
  const [testStatus, setTestStatus] = useState('Tested and Passed');
  const [testNotes, setTestNotes] = useState('');
  const [testChecks, setTestChecks] = useState<Record<string, string>>({
    startupErrors: 'pass',
    missingDeps: 'pass',
    configErrors: 'pass',
    luaErrors: 'pass',
    nuiErrors: 'pass',
    dbConnection: 'pass',
    perfWarnings: 'pass',
  });

  const currentUser = data.currentUser;
  const isGlobalMod = Boolean(
    currentUser?.roles?.some((r) => ['SIDEQUEST Moderator', 'SIDEQUEST Administrator'].includes(r))
  );
  const userOrgIds = new Set<number>();
  if (currentUser) {
    for (const org of data.organizations) {
      if (org.ownerId === currentUser.id) userOrgIds.add(org.id);
    }
    for (const m of data.organizationMembers) {
      if (m.userId === currentUser.id) userOrgIds.add(m.organizationId);
    }
  }
  const userOrgs = data.organizations.filter((o) => isGlobalMod || userOrgIds.has(o.id));
  const managedServerIds = new Set<number>(
    data.servers
      .filter(
        (s) =>
          currentUser &&
          (s.ownerId === currentUser.id ||
            canUserActInOrgClient(
              {
                userId: currentUser.id,
                organizations: data.organizations,
                organizationMembers: data.organizationMembers,
              },
              s.organizationId,
              'manage_servers'
            ))
      )
      .map((s) => s.id)
  );

  const activeRes = data.resources.find((r) => r.id === selectedResId) || data.resources[0] || null;
  const canMaintainActiveRes = Boolean(
    currentUser &&
      activeRes &&
      (isGlobalMod ||
        activeRes.developerId === currentUser.id ||
        canUserActInOrgClient(
          {
            userId: currentUser.id,
            organizations: data.organizations,
            organizationMembers: data.organizationMembers,
          },
          activeRes.organizationId,
          'manage_resources'
        ))
  );
  const resReleases = activeRes ? data.releases.filter((r) => r.resourceId === activeRes.id) : [];
  const resTests = activeRes ? data.compatibilityTests.filter((t) => t.resourceId === activeRes.id) : [];
  const resBenchmarks = activeRes
    ? (data.resourceBenchmarks || []).filter((b) => b.resourceId === activeRes.id)
    : [];
  const resmonEval = evaluateResmonRegression(resBenchmarks);
  const isWatchingRes = activeRes
    ? data.follows.some((f) => f.targetType === 'resource' && f.targetId === activeRes.id)
    : false;
  const watcherCount = activeRes
    ? data.follows.filter((f) => f.targetType === 'resource' && f.targetId === activeRes.id).length
    : 0;
  const resIssues = activeRes
    ? data.issues.filter((i) => i.resourceName === activeRes.name || i.resourceId === activeRes.id)
    : [];
  const devUser = activeRes ? data.users.find((u) => u.id === activeRes.developerId) : null;
  const devTickets = data.tickets.filter((t) => {
    if (t.category !== 'developer_support' && t.category !== 'bug_report') return false;
    if (!activeRes) return true;
    if (t.resourceId !== null && t.resourceId !== undefined) {
      return t.resourceId === activeRes.id;
    }
    return Boolean(
      currentUser &&
        (isGlobalMod ||
          canMaintainActiveRes ||
          t.requesterId === currentUser.id ||
          t.assignedToId === currentUser.id)
    );
  });
  const resAssetLinks = activeRes
    ? (data.resourceAssetLinks || []).filter((l) => l.resourceId === activeRes.id)
    : [];

  const handleRegisterResource = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busyAction) return;
    setFeedback(null);
    if (!resName.trim() || resName.trim().length < 2) {
      setFeedback('Resource slug is required (minimum 2 characters).');
      return;
    }
    if (!resVersion.trim() || !isValidSemVer(resVersion)) {
      setFeedback('Explicit semantic version is required (e.g. 1.0.0 or v2.1.0).');
      return;
    }
    if (!resDesc.trim() || resDesc.trim().length < 10) {
      setFeedback('Technical description is required (minimum 10 characters).');
      return;
    }
    if (resOrgId && Number(resOrgId) < 0) {
      const msg = 'Sample Mode organizations cannot register live resources. Exit Sample Mode first.';
      setFeedback(msg);
      pushToast(msg, 'info');
      return;
    }
    setBusyAction('register');
    try {
      const parsedDeps = parseDependencyInput(resDeps);
      const imageUrls = resImageUrls
        .split(/[\n,]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await apiFetch('/api/resources', {
        method: 'POST',
        body: JSON.stringify({
          name: resName.trim(),
          description: resDesc.trim(),
          currentVersion: resVersion.trim(),
          organizationId: resOrgId ? Number(resOrgId) : null,
          category: resCategory,
          license: resLicense,
          dependencies: parsedDeps.dependencies,
          dependencySpecs: parsedDeps.dependencySpecs,
          frameworkCompatibility: resSelectedFrameworks.length > 0 ? resSelectedFrameworks : ['Standalone'],
          imageUrls,
          officialAcquisitionUrl: resOfficialUrl || null,
          installGuide: resInstallGuide,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback(json.error || 'Sign in to register a resource.');
        return;
      }
      setResName('');
      setResVersion('');
      setResOrgId('');
      setResDesc('');
      setResImageUrls('');
      setResInstallGuide('');
      setSelectedResId(json.resource.id);
      setTab('stack');
      await onRefresh();
    } finally {
      setBusyAction(null);
    }
  };

  const handleUpdateGuides = async (payload: Record<string, unknown>) => {
    if (!activeRes) return;
    if (activeRes.id < 0) {
      const msg = 'Sample Mode resources are read-only previews.';
      setFeedback(msg);
      pushToast(msg, 'info');
      return;
    }
    setFeedback(null);
    const res = await apiFetch('/api/resources', {
      method: 'POST',
      body: JSON.stringify({ action: 'update_resource', resourceId: activeRes.id, ...payload }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      setFeedback(json.error || 'Sign in as resource developer or studio member to update resource guides.');
      return;
    }
    setEditingGuides(false);
    setFeedback('Resource guides and links updated.');
    await onRefresh();
  };

  const handlePublishRelease = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeRes || busyAction) return;
    if (activeRes.id < 0) {
      const msg = 'Sample Mode resources cannot publish releases. Exit Sample Mode to publish live releases.';
      setFeedback(msg);
      pushToast(msg, 'info');
      return;
    }
    setFeedback(null);
    if (!relVersion.trim() || !isValidSemVer(relVersion)) {
      setFeedback('Explicit semantic version is required (e.g. 2.4.2 or v2.4.2-beta.1).');
      return;
    }
    if (!relNotes.trim()) {
      setFeedback('Release changelog notes are required.');
      return;
    }
    if (relPackageFile && !relPackageFile.name.toLowerCase().endsWith('.zip')) {
      setFeedback('FiveM resource release package must be a .zip archive.');
      return;
    }
    setBusyAction('publish');
    try {
      let res: Response;
      if (relPackageFile) {
        const formData = new FormData();
        formData.set('resourceId', String(activeRes.id));
        formData.set('version', relVersion.trim());
        formData.set('channel', relChannel);
        formData.set('releaseNotes', relNotes);
        if (relGithubTag.trim()) formData.set('githubTag', relGithubTag.trim());
        formData.set('linkedIssueIds', JSON.stringify(relLinkedIssues));
        formData.set('autoCloseIssues', String(relAutoCloseIssues));
        formData.set('file', relPackageFile);
        res = await apiFetch('/api/resources/upload', {
          method: 'POST',
          body: formData,
        });
      } else {
        res = await apiFetch('/api/resources', {
          method: 'POST',
          body: JSON.stringify({
            action: 'publish_release',
            resourceId: activeRes.id,
            version: relVersion.trim(),
            channel: relChannel,
            releaseNotes: relNotes,
            githubTag: relGithubTag || null,
            linkedIssueIds: relLinkedIssues,
            autoCloseIssues: relAutoCloseIssues,
          }),
        });
      }
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback(json.error || 'Sign in to publish releases.');
        return;
      }
      setRelVersion('');
      setRelNotes('');
      setRelGithubTag('');
      setRelBreakingNote('');
      setRelLinkedIssues([]);
      setRelPackageFile(null);
      if (relFileInputRef.current) {
        relFileInputRef.current.value = '';
      }
      const closedMsg =
        json.closedIssueCount > 0 ? ` · ${json.closedIssueCount} FIXLOOP issue(s) marked Fix Released` : '';
      const pkgMsg = json.package?.sha256
        ? ` · ZIP verified (SHA-256 ${String(json.package.sha256).slice(0, 12)}...)`
        : '';
      const msg = `Release published, affected servers & watchers notified${closedMsg}${pkgMsg}.`;
      setFeedback(msg);
      pushToast(msg, 'success');
      await onRefresh();
    } finally {
      setBusyAction(null);
    }
  };

  const handleLogBenchmark = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeRes || busyAction) return;
    if (activeRes.id < 0) {
      const msg = 'Sample Mode resources cannot log Resmon benchmarks.';
      setFeedback(msg);
      pushToast(msg, 'info');
      return;
    }
    setFeedback(null);
    const ver = (bmVersion || activeRes.currentVersion).trim();
    if (!isValidSemVer(ver)) {
      setFeedback('Explicit semantic version is required (e.g. 1.0.0).');
      return;
    }
    setBusyAction('benchmark');
    try {
      const res = await apiFetch('/api/resources', {
        method: 'POST',
        body: JSON.stringify({
          action: 'log_benchmark',
          resourceId: activeRes.id,
          releaseVersion: ver,
          framework: bmFramework,
          playerCount: Number(bmPlayers || 0),
          clientIdleMs: bmIdleMs,
          clientActiveMs: bmActiveMs,
          serverTickMs: bmServerMs,
          sqlQueriesPerMin: Number(bmSqlPerMin || 0),
          memoryKb: Number(bmMemoryKb || 0),
          notes: bmNotes,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback(json.error || 'Sign in to log a Resmon performance benchmark.');
        return;
      }
      setBmNotes('');
      const msg = `Logged resmon benchmark for ${activeRes.name} v${ver}.`;
      setFeedback(msg);
      pushToast(msg, 'success');
      await onRefresh();
    } finally {
      setBusyAction(null);
    }
  };

  const handleCopyText = (key: string, text: string, label: string) => {
    void copyTextToClipboard(text).then((ok) => {
      if (ok) {
        setCopiedKey(key);
        pushToast(`Copied ${label} to clipboard.`, 'info');
        setTimeout(() => setCopiedKey(null), 1800);
      } else {
        pushToast(`Unable to copy ${label} automatically.`, 'error');
      }
    });
  };

  const handleDownloadText = (filename: string, contents: string) => {
    const blob = new Blob([contents], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleRunCompatTest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeRes || busyAction) return;
    if (activeRes.id < 0) {
      const msg = 'Sample Mode resources cannot record Compatibility Lab tests.';
      setFeedback(msg);
      pushToast(msg, 'info');
      return;
    }
    setBusyAction('compat');
    setFeedback(null);
    try {
      const res = await apiFetch('/api/resources', {
        method: 'POST',
        body: JSON.stringify({
          action: 'run_compat_test',
          resourceId: activeRes.id,
          framework: testFramework,
          frameworkVersion: testFrameworkVer,
          fivemArtifact: testArtifact,
          databaseEngine: testDbEngine,
          checks: testChecks,
          testScenario,
          status: testStatus,
          notes: testNotes,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback(json.error || 'Sign in to record a Compatibility Lab test.');
        return;
      }
      setTestScenario('');
      setTestNotes('');
      setFeedback('Compatibility test recorded with all 7 check signals, environment, and timestamp.');
      await onRefresh();
    } finally {
      setBusyAction(null);
    }
  };

  const activeGhRepoValue = activeRes
    ? ghRepoDrafts[activeRes.id] !== undefined
      ? ghRepoDrafts[activeRes.id]
      : activeRes.githubRepo || ''
    : '';

  const handleLoadMyRepos = async () => {
    setLoadingRepos(true);
    setFeedback(null);
    try {
      const res = await apiFetch('/api/integrations/github/sync');
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback(json.error || 'Connect GitHub OAuth in Settings to load your repositories.');
        return;
      }
      setMyGhRepos(json.repos || []);
      const ghConfigured = Boolean(json.githubApp?.configured ?? json.githubAppConfigured);
      const ghSlug =
        typeof json.githubApp?.slug === 'string'
          ? json.githubApp.slug
          : typeof json.githubAppSlug === 'string'
          ? json.githubAppSlug
          : null;
      setGithubAppStatus({
        configured: ghConfigured,
        slug: ghSlug,
      });
      setFeedback(`Loaded ${(json.repos || []).length} repositories from GitHub (@${json.username}).`);
    } finally {
      setLoadingRepos(false);
    }
  };

  const handleSyncGithub = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeRes) return;
    if (activeRes.id < 0) {
      const msg = 'Sample Mode resources cannot sync GitHub repositories.';
      setFeedback(msg);
      pushToast(msg, 'info');
      return;
    }
    const repo = activeGhRepoValue.trim();
    if (!repo) {
      setFeedback('Enter a GitHub repository (owner/repo) first.');
      return;
    }
    setGhSyncing(true);
    setFeedback(null);
    try {
      const res = await apiFetch('/api/integrations/github/sync', {
        method: 'POST',
        body: JSON.stringify({
          resourceId: activeRes.id,
          githubRepo: repo,
          resolvedIssueIds: relLinkedIssues,
        }),
      });
      const parsed = await safeReadJson<
        NonNullable<typeof ghResult> & {
          error?: string;
          importedRelease?: { githubTag?: string } | null;
        }
      >(res);
      const json = parsed.data;
      if (!res.ok || !json?.repo) {
        setFeedback(parsed.error || json?.error || 'GitHub sync failed.');
        return;
      }
      const notifiedCount = Number(json.notifiedServerOwners || 0);
      setGhResult({
        repo: json.repo,
        authSource: json.authSource || 'github',
        latestRelease: json.latestRelease ?? null,
        tags: json.tags || [],
        openIssues: json.openIssues || [],
        fixedIssueCodes: json.fixedIssueCodes || [],
        notifiedServerOwners: notifiedCount,
      });
      const fixMsg =
        Array.isArray(json.fixedIssueCodes) && json.fixedIssueCodes.length > 0
          ? ` Marked ${json.fixedIssueCodes.join(', ')} Fix Released${
              notifiedCount > 0 ? ` & notified ${notifiedCount} server owner(s)` : ''
            }.`
          : '';
      setFeedback(
        `Synced ${json.repo.fullName} (${json.repo.stars} stars)${
          json.importedRelease?.githubTag ? ` & imported release ${json.importedRelease.githubTag}` : ''
        }.${fixMsg}`
      );
      await onRefresh();
    } finally {
      setGhSyncing(false);
    }
  };

  const handleReplySupportTicket = async (ticketId: number) => {
    if (ticketId < 0) {
      const msg = 'Sample Mode tickets are read-only previews.';
      setFeedback(msg);
      pushToast(msg, 'info');
      return;
    }
    const body = (ticketReplyInputs[ticketId] || '').trim();
    if (!body) return;
    const res = await apiFetch('/api/communities', {
      method: 'POST',
      body: JSON.stringify({ action: 'reply_ticket', ticketId, body, isStaffNote: false }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      setFeedback(json.error || 'Please sign in to reply to support tickets.');
      return;
    }
    setTicketReplyInputs((prev) => ({ ...prev, [ticketId]: '' }));
    await onRefresh();
  };

  const handleUpdateSupportTicketStatus = async (ticketId: number, status: string) => {
    if (ticketId < 0) {
      const msg = 'Sample Mode tickets cannot be modified.';
      setFeedback(msg);
      pushToast(msg, 'info');
      return;
    }
    const res = await apiFetch('/api/communities', {
      method: 'POST',
      body: JSON.stringify({ action: 'update_ticket', ticketId, status }),
    });
    const json = await res.json().catch(() => ({}));
    if (res.ok) await onRefresh();
    else setFeedback(json.error || 'Only staff or ticket requester can update ticket status.');
  };

  const handleLinkAsset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeRes || linkingAssetBusy) return;
    if (activeRes.id < 0) {
      const msg = 'Sample Mode resources cannot link 3D assets. Exit Sample Mode to link real assets.';
      setFeedback(msg);
      pushToast(msg, 'info');
      return;
    }
    const assetProjectId = Number(linkAssetProjectId);
    if (!assetProjectId || assetProjectId < 0) {
      setFeedback('Select a real 3D / MLO asset project to link.');
      return;
    }
    setLinkingAssetBusy(true);
    setFeedback(null);
    try {
      const res = await apiFetch('/api/resources', {
        method: 'POST',
        body: JSON.stringify({
          action: 'link_asset',
          resourceId: activeRes.id,
          assetProjectId,
          assetVersionId: linkAssetVersionId ? Number(linkAssetVersionId) : null,
          relationship: linkAssetRelationship,
          notes: linkAssetNotes.trim(),
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback(json.error || 'Could not link 3D asset to this resource.');
        return;
      }
      setLinkAssetProjectId('');
      setLinkAssetVersionId('');
      setLinkAssetNotes('');
      const okMsg = `Linked 3D asset to ${activeRes.name}.`;
      setFeedback(okMsg);
      pushToast(okMsg, 'success');
      await onRefresh();
    } finally {
      setLinkingAssetBusy(false);
    }
  };

  const handleUnlinkAsset = async (assetProjectId: number) => {
    if (!activeRes || activeRes.id < 0 || linkingAssetBusy) return;
    setLinkingAssetBusy(true);
    setFeedback(null);
    try {
      const res = await apiFetch('/api/resources', {
        method: 'POST',
        body: JSON.stringify({
          action: 'unlink_asset',
          resourceId: activeRes.id,
          assetProjectId,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback(json.error || 'Could not unlink 3D asset.');
        return;
      }
      setFeedback('Unlinked 3D asset dependency.');
      pushToast('Unlinked 3D asset.', 'info');
      await onRefresh();
    } finally {
      setLinkingAssetBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white flex items-center gap-2.5">
            <Code2 className="w-6 h-6 text-blue-500" />
            <span>Developer Workbench & Verified Resource Stack</span>
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            Resource technical profiles, evidence-backed 7-signal compatibility lab tests, release notes, and developer support queues.
          </p>
          <div className="flex flex-wrap items-center gap-2 mt-3">
            <Link
              href="/fivem-studio"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium transition-colors"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>Open FiveM Developer Studio</span>
            </Link>
            <Link
              href="/resources/collection"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-500/35 bg-emerald-500/10 hover:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-xs font-medium transition-colors"
            >
              <Package className="w-3.5 h-3.5" />
              <span>Free FiveM Resources (MIT · $0)</span>
            </Link>
            <Link
              href="/developer-products"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-indigo-500/35 bg-indigo-500/10 hover:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 text-xs font-medium transition-colors"
            >
              <Code2 className="w-3.5 h-3.5" />
              <span>Developer Tool Bundles ($100 / 6 mo)</span>
            </Link>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 min-w-0">
          <select
            aria-label="Select FiveM resource"
            value={activeRes?.id || ''}
            onChange={(e) => {
              setSelectedResId(Number(e.target.value));
              setEditingGuides(false);
              setGhResult(null);
              setFeedback(null);
            }}
            className="min-w-0 max-w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] px-3 py-2 text-xs font-mono font-medium"
          >
            {data.resources.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name} (v{r.currentVersion})
              </option>
            ))}
          </select>
          {activeRes && onFollowToggle && (
            <button
              type="button"
              onClick={() => onFollowToggle('resource', activeRes.id)}
              className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border text-xs font-medium whitespace-nowrap shrink-0 ${
                isWatchingRes
                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                  : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              {isWatchingRes ? <Bell className="w-3.5 h-3.5" /> : <BellOff className="w-3.5 h-3.5" />}
              <span>{isWatchingRes ? 'Watching Releases' : 'Watch Releases'}</span>
              <span className="font-mono tabular-nums opacity-75">({watcherCount})</span>
            </button>
          )}
          <button
            onClick={() => setTab('register')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Register Resource</span>
          </button>
        </div>
      </div>

      {feedback && (
        <div className="px-4 py-2.5 rounded-lg border border-blue-500/30 bg-blue-500/10 text-xs text-blue-600 dark:text-blue-300 flex flex-wrap items-center justify-between gap-2">
          <span>{feedback}</span>
          {!data.currentUser && (
            <button
              type="button"
              onClick={() => openAuthModal('signin')}
              className="px-2.5 py-1 rounded bg-blue-600 text-white font-medium"
            >
              Sign In
            </button>
          )}
        </div>
      )}

      <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-200/70 dark:bg-[#111827] border border-slate-200 dark:border-slate-800 w-fit overflow-x-auto max-w-full">
        {(
          [
            { id: 'stack', label: 'Verified Resource Profile' },
            { id: 'compat', label: 'Compatibility Lab' },
            { id: 'releases', label: 'Release Management' },
            { id: 'resmon', label: 'Resmon Profiler' },
            { id: 'manifest', label: 'Manifest & Drift Graph' },
            { id: 'support', label: 'Developer Support Center' },
          ] as const
        ).map((item) => (
          <button
            key={item.id}
            onClick={() => setTab(item.id)}
            className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              tab === item.id
                ? 'bg-white dark:bg-blue-600 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {tab === 'register' && (
        <form
          onSubmit={handleRegisterResource}
          noValidate
          className="max-w-2xl rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 space-y-4"
        >
          <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
            Register FiveM Resource
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <input
              type="text"
              value={resName}
              onChange={(e) => setResName(e.target.value)}
              placeholder="Resource slug (e.g. sq-garage)"
              className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-sm font-mono"
            />
            <input
              type="text"
              value={resVersion}
              onChange={(e) => setResVersion(e.target.value)}
              placeholder="e.g. 1.0.0"
              className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-sm font-mono"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <select
              aria-label="Resource category"
              value={resCategory}
              onChange={(e) => setResCategory(e.target.value)}
              className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-xs"
            >
              {RESOURCE_CATEGORIES.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
            <select
              aria-label="Resource license"
              value={resLicense}
              onChange={(e) => setResLicense(e.target.value)}
              className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-xs"
            >
              {RESOURCE_LICENSES.map((l) => (
                <option key={l} value={l}>License: {l}</option>
              ))}
            </select>
          </div>
          <textarea
            rows={3}
            required
            value={resDesc}
            onChange={(e) => setResDesc(e.target.value)}
            placeholder="Technical description, architecture, and features..."
            className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-sm"
          />
          <div className="space-y-1.5">
            <span className="block text-[11px] font-medium text-slate-500">
              Supported FiveM Frameworks
            </span>
            <div className="flex flex-wrap gap-2">
              {FIVEM_FRAMEWORKS.map((fw) => {
                const selected = resSelectedFrameworks.includes(fw);
                return (
                  <button
                    key={fw}
                    type="button"
                    onClick={() =>
                      setResSelectedFrameworks((prev) =>
                        selected ? prev.filter((item) => item !== fw) : [...prev, fw]
                      )
                    }
                    className={`px-3 py-1.5 rounded-lg border text-xs font-medium ${
                      selected
                        ? 'border-blue-500 bg-blue-600/15 text-blue-600 dark:text-blue-400'
                        : 'border-slate-200 dark:border-slate-800 text-slate-500'
                    }`}
                  >
                    {fw}
                  </button>
                );
              })}
            </div>
          </div>
          <div>
            <label className="block text-[11px] text-slate-500 mb-1">
              Dependencies with optional version constraints (comma-separated, e.g. ox_lib@&gt;=3.20.0, oxmysql@&gt;=2.9.0)
            </label>
            <input
              type="text"
              value={resDeps}
              onChange={(e) => setResDeps(e.target.value)}
              placeholder="ox_lib@>=3.20.0, oxmysql@>=2.9.0"
              className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-xs font-mono"
            />
          </div>
          <input
            type="text"
            value={resInstallGuide}
            onChange={(e) => setResInstallGuide(e.target.value)}
            placeholder="Installation instructions (e.g. ensure ox_lib then sq-garage)"
            className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-xs"
          />
          <textarea
            rows={2}
            value={resImageUrls}
            onChange={(e) => setResImageUrls(e.target.value)}
            placeholder="Optional preview screenshot URLs (https://..., one per line)"
            className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-xs font-mono"
          />
          <input
            type="url"
            value={resOfficialUrl}
            onChange={(e) => setResOfficialUrl(e.target.value)}
            placeholder="Official Cfx.re / Tebex / GitHub distribution URL"
            className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-xs"
          />
          {userOrgs.length > 0 && (
            <div>
              <label className="block text-[11px] text-slate-500 mb-1">
                Developer Studio / Organization (Optional — grants studio team members maintainer access)
              </label>
              <select
                aria-label="Resource organization"
                value={resOrgId}
                onChange={(e) => setResOrgId(e.target.value)}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-xs"
              >
                <option value="">Personal Developer Ownership Only</option>
                {userOrgs.map((o) => (
                  <option key={o.id} value={o.id}>{o.name}</option>
                ))}
              </select>
            </div>
          )}
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setTab('stack')}
              className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busyAction === 'register'}
              className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-medium"
            >
              {busyAction === 'register' ? 'Registering...' : 'Register Resource'}
            </button>
          </div>
        </form>
      )}

      {!activeRes && tab !== 'register' && tab !== 'support' && (() => {
        const emptyMeta: Record<'stack' | 'compat' | 'releases' | 'resmon' | 'manifest', { title: string; body: string }> = {
          stack: {
            title: 'No FiveM Resources Registered Yet',
            body: 'Register a resource to publish technical stack guides, sync GitHub repositories, embed live status widgets, and unlock the Compatibility Lab.',
          },
          compat: {
            title: 'Compatibility Lab — Ready for First Resource',
            body: 'Register a FiveM resource first to run 7-point framework, artifact, Lua/NUI, and SQL compatibility checks.',
          },
          releases: {
            title: 'Release Management — No Resources Published Yet',
            body: 'Register a resource to publish SemVer releases, generate Keep-a-Changelog notes, and auto-notify watching servers.',
          },
          resmon: {
            title: 'Resmon Profiler & Regression Analyzer',
            body: 'Register a resource to log client idle/active ms, server tick ms, SQL queries/min, and memory KB benchmarks across releases.',
          },
          manifest: {
            title: 'Manifest & Dependency Drift Graph',
            body: 'Register a resource to generate fxmanifest.lua, server/versioncheck.lua, and track cross-server version drift.',
          },
        };
        const copy = emptyMeta[tab] || emptyMeta.stack;
        return (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 sm:p-8 text-center space-y-3">
            <Code2 className="w-8 h-8 text-blue-500 mx-auto" />
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              {copy.title}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
              {copy.body}
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => (data.currentUser ? setTab('register') : openAuthModal('register'))}
                className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium"
              >
                {data.currentUser ? 'Register First Resource' : 'Register as Developer'}
              </button>
              {onEnableDemoMode && (
                <button
                  type="button"
                  onClick={onEnableDemoMode}
                  className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium"
                >
                  Preview Sample Mode
                </button>
              )}
            </div>
          </div>
        );
      })()}

      {tab === 'stack' && activeRes && (() => {
        const latestPkgRel = resReleases.find((r) => r.hasPackage);
        const adoptingServersCount = data.serverResources.filter(
          (sr) => sr.resourceName.toLowerCase() === activeRes.name.toLowerCase()
        ).length;
        return (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-8 min-w-0 space-y-6">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
                <div>
                  <p className="text-xs font-mono text-blue-600 dark:text-blue-400">
                    v{activeRes.currentVersion} · {activeRes.releaseChannel} · {activeRes.category || 'Scripts'} · {activeRes.license || 'Proprietary'} · Maintained by {devUser?.displayName || 'Developer'}
                  </p>
                  <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white mt-1 font-mono">
                    {activeRes.name}
                  </h2>
                  <p className="text-[11px] font-mono text-slate-500 mt-1">
                    {activeRes.downloadCount || 0} package downloads · {adoptingServersCount} registered servers · {watcherCount} watchers
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {latestPkgRel && (
                    <a
                      href={`/api/resources/download/${latestPkgRel.id}`}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Download v{latestPkgRel.version} ZIP</span>
                    </a>
                  )}
                  {canMaintainActiveRes && (
                    <button
                      type="button"
                      onClick={() => setEditingGuides((v) => !v)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                      <span>Edit Guides</span>
                    </button>
                  )}
                  {(() => {
                    const safeAcqUrl = sanitizeHttpUrl(activeRes.officialAcquisitionUrl, 300);
                    return safeAcqUrl ? (
                      <a
                        href={safeAcqUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium"
                      >
                        <span>Official Channel</span>
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    ) : null;
                  })()}
                </div>
              </div>

              {latestPkgRel?.packageSha256 && (
                <div className="p-2.5 rounded-lg border border-emerald-500/30 bg-emerald-500/5 text-[11px] font-mono flex flex-wrap items-center justify-between gap-2 text-emerald-700 dark:text-emerald-300">
                  <span className="inline-flex items-center gap-1.5">
                    <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      Verified Archive: {latestPkgRel.packageFileName || `${activeRes.slug}.zip`} ({formatBytesCompact(latestPkgRel.packageSizeBytes)})
                    </span>
                  </span>
                  <span className="truncate">SHA-256: {latestPkgRel.packageSha256}</span>
                </div>
              )}

              {editingGuides && canMaintainActiveRes && (
                <EditResourceGuidesForm
                  key={activeRes.id}
                  resource={activeRes}
                  onSave={handleUpdateGuides}
                  onCancel={() => setEditingGuides(false)}
                />
              )}

              <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                {activeRes.description}
              </p>

              {activeRes.imageUrls && activeRes.imageUrls.length > 0 && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {activeRes.imageUrls.slice(0, 4).map((rawImgUrl, idx) => {
                    const imgUrl = sanitizeHttpUrl(rawImgUrl, 500);
                    if (!imgUrl) return null;
                    return (
                      <a
                        key={`${imgUrl}-${idx}`}
                        href={imgUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="block rounded-lg overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-950"
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={imgUrl}
                          alt={`${activeRes.name} preview ${idx + 1}`}
                          className="w-full h-36 object-cover"
                        />
                      </a>
                    );
                  })}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-3 border-t border-slate-200 dark:border-slate-800 text-xs">
                <div>
                  <span className="text-slate-500 block">Frameworks</span>
                  <span className="font-medium text-slate-900 dark:text-white">
                    {activeRes.frameworkCompatibility.join(' / ')}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block">Versioned Dependencies</span>
                  <span className="font-mono text-slate-900 dark:text-white">
                    {activeRes.dependencySpecs && activeRes.dependencySpecs.length > 0
                      ? activeRes.dependencySpecs
                          .map((d) => `${d.name}${d.version && d.version !== '*' && d.version !== 'latest' ? ` (${d.version})` : ''}`)
                          .join(', ')
                      : activeRes.dependencies.join(', ') || 'None'}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block">Artifact &amp; License</span>
                  <span className="font-mono text-slate-900 dark:text-white">
                    {activeRes.artifactCompatibility} · {activeRes.license || 'Proprietary'}
                  </span>
                </div>
              </div>

              {(activeRes.installGuide || activeRes.requirements || activeRes.configGuide) && (
                <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800 text-xs space-y-1">
                  <p className="font-semibold text-slate-900 dark:text-white">Installation, Requirements &amp; Configuration</p>
                  {activeRes.requirements && <p className="text-slate-500">Requires: {activeRes.requirements}</p>}
                  {activeRes.installGuide && <p className="text-slate-600 dark:text-slate-400">{activeRes.installGuide}</p>}
                  {activeRes.configGuide && <p className="font-mono text-slate-500">{activeRes.configGuide}</p>}
                </div>
              )}

              <div className="flex flex-wrap gap-4 text-xs text-blue-500">
                {(() => {
                  const safeDocUrl = sanitizeHttpUrl(activeRes.documentationUrl, 300);
                  return safeDocUrl ? (
                    <a href={safeDocUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 hover:underline">
                      <span>Documentation</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  ) : null;
                })()}
                {(() => {
                  const safeSupUrl = sanitizeHttpUrl(activeRes.supportUrl, 300);
                  return safeSupUrl ? (
                    <a href={safeSupUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 hover:underline">
                      <span>Official Support</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  ) : null;
                })()}
                {activeRes.githubRepo && (
                  <span className="font-mono text-slate-500">GitHub: {activeRes.githubRepo}</span>
                )}
              </div>
            </div>

            {/* Live GitHub Repository Sync */}
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                  <GitBranch className="w-4 h-4 text-blue-500" />
                  <span>Live GitHub Release & Issues Sync</span>
                </h3>
                <div className="flex items-center gap-2">
                  {canMaintainActiveRes && (
                    <button
                      type="button"
                      onClick={handleLoadMyRepos}
                      disabled={loadingRepos}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-medium"
                    >
                      <RefreshCw className={`w-3 h-3 ${loadingRepos ? 'animate-spin' : ''}`} />
                      <span>{loadingRepos ? 'Loading...' : 'Pick from My GitHub'}</span>
                    </button>
                  )}
                  {activeRes.githubLinked && (
                    <span className="text-xs font-mono text-emerald-500">Linked</span>
                  )}
                </div>
              </div>

              {canMaintainActiveRes ? (
                <>
                  {myGhRepos.length > 0 && (
                    <select
                      aria-label="Select GitHub repository"
                      value=""
                      onChange={(e) => {
                        if (e.target.value) {
                          setGhRepoDrafts((prev) => ({ ...prev, [activeRes.id]: e.target.value }));
                        }
                      }}
                      className="w-full rounded-lg border border-blue-500/30 bg-blue-500/5 px-3 py-2 text-xs font-mono"
                    >
                      <option value="">Select from your synced GitHub repositories ({myGhRepos.length})...</option>
                      {myGhRepos.map((r) => (
                        <option key={r.id} value={r.fullName} disabled={r.canWrite === false}>
                          {r.fullName} ({r.stars} stars{r.isPrivate ? ' · private' : ''}) [{r.source === 'github_app' ? 'GitHub App' : 'OAuth'}]{r.canWrite === false ? ' — Read-only (Unauthorized)' : ''}
                        </option>
                      ))}
                    </select>
                  )}
                  {githubAppStatus.configured && githubAppStatus.slug ? (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/5 px-3 py-2 text-[11px] text-emerald-700 dark:text-emerald-300">
                      <span>GitHub App ready ({githubAppStatus.slug}) — install on an organization or repo for scoped installation tokens.</span>
                      <a
                        href={`https://github.com/apps/${encodeURIComponent(githubAppStatus.slug)}/installations/new`}
                        target="_blank"
                        rel="noreferrer"
                        className="text-blue-500 hover:underline font-mono shrink-0"
                      >
                        Manage GitHub App Installations ↗
                      </a>
                    </div>
                  ) : (
                    <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-[11px] text-amber-800 dark:text-amber-300">
                      GitHub App installation tokens are not yet configured on this server (separate from GitHub OAuth sign-in). Repository links fall back to user OAuth scope until <span className="font-mono">GITHUB_APP_ID</span> / <span className="font-mono">GITHUB_APP_SLUG</span> / private key are set.
                    </div>
                  )}

                  <form onSubmit={handleSyncGithub} className="flex flex-col sm:flex-row gap-2">
                    <input
                      type="text"
                      value={activeGhRepoValue}
                      onChange={(e) =>
                        setGhRepoDrafts((prev) => ({ ...prev, [activeRes.id]: e.target.value }))
                      }
                      placeholder="owner/repo (e.g. Qbox-project/qbx_core)"
                      className="flex-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-xs font-mono"
                    />
                    <button
                      type="submit"
                      disabled={ghSyncing}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium shrink-0"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${ghSyncing ? 'animate-spin' : ''}`} />
                      <span>{ghSyncing ? 'Syncing...' : 'Sync GitHub'}</span>
                    </button>
                  </form>
                </>
              ) : (
                <p className="text-xs text-slate-500">
                  {activeRes.githubRepo
                    ? `Linked repository: ${activeRes.githubRepo}. Only the resource developer or studio team can run GitHub sync.`
                    : 'No GitHub repository linked yet. Resource developer or studio team can link a repository.'}
                </p>
              )}
              {ghResult && (
                <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800 space-y-2 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2 font-mono">
                    <a href={ghResult.repo.htmlUrl} target="_blank" rel="noreferrer" className="text-blue-500 hover:underline font-semibold">
                      {ghResult.repo.fullName}
                    </a>
                    <span className="text-slate-500">
                      {ghResult.repo.stars} stars · branch {ghResult.repo.defaultBranch} · {ghResult.repo.openIssuesCount} open issues
                      {ghResult.authSource ? ` · ${ghResult.authSource}` : ''}
                    </span>
                  </div>
                  {ghResult.latestRelease && (
                    <p className="text-emerald-500 font-mono">
                      Latest release: {ghResult.latestRelease.tagName}
                    </p>
                  )}
                  {ghResult.tags && ghResult.tags.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px]">
                      <span className="text-slate-500">Tags:</span>
                      {ghResult.tags.slice(0, 6).map((t) => (
                        <button
                          key={t.name}
                          type="button"
                          onClick={() => {
                            setRelGithubTag(t.name);
                            setRelVersion(t.semver);
                          }}
                          className="px-1.5 py-0.5 rounded border border-slate-200 dark:border-slate-700 hover:border-blue-500 text-slate-700 dark:text-slate-300"
                        >
                          {t.name}{t.isSemVer ? '' : ' (tag)'}
                        </button>
                      ))}
                    </div>
                  )}
                  {ghResult.fixedIssueCodes && ghResult.fixedIssueCodes.length > 0 && (
                    <p className="text-emerald-500 font-mono text-[11px]">
                      FIXLOOP Updated to Fix Released: {ghResult.fixedIssueCodes.join(', ')}
                      {ghResult.notifiedServerOwners && ghResult.notifiedServerOwners > 0
                        ? ` · Notified ${ghResult.notifiedServerOwners} FiveM server owner(s)`
                        : ''}
                    </p>
                  )}
                  {ghResult.openIssues.length > 0 && (
                    <div className="space-y-1 pt-1 border-t border-slate-200 dark:border-slate-800">
                      {ghResult.openIssues.map((gi) => (
                        <a
                          key={gi.number}
                          href={gi.url}
                          target="_blank"
                          rel="noreferrer"
                          className="block text-slate-600 dark:text-slate-300 hover:text-blue-500 truncate"
                        >
                          #{gi.number} {gi.title}
                        </a>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Linked Blender / 3D & MLO Asset Dependencies */}
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                    <Box className="w-4 h-4 text-blue-500" />
                    <span>Linked 3D &amp; MLO Assets ({resAssetLinks.length})</span>
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                    Pin approved 3D Studio assets, MLO interiors, prop packs, or textures required by {activeRes.name}.
                  </p>
                </div>
                {onNavigate && (
                  <button
                    type="button"
                    onClick={() => onNavigate('workspace')}
                    className="text-xs text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap shrink-0"
                  >
                    Open 3D Studio
                  </button>
                )}
              </div>

              {resAssetLinks.length === 0 ? (
                <p className="text-xs text-slate-500">
                  No 3D / MLO assets linked to {activeRes.name} yet.
                </p>
              ) : (
                <div className="divide-y divide-slate-200 dark:divide-slate-800">
                  {resAssetLinks.map((link) => {
                    const asset = data.assetProjects.find((a) => a.id === link.assetProjectId);
                    const versions = (data.blenderAssetVersions || []).filter(
                      (v) => v.assetProjectId === link.assetProjectId
                    );
                    const pinnedVer =
                      (link.assetVersionId ? versions.find((v) => v.id === link.assetVersionId) : null) ||
                      (asset?.publishedVersionId ? versions.find((v) => v.id === asset.publishedVersionId) : null) ||
                      versions[0] ||
                      null;
                    return (
                      <div key={link.id} className="py-3 first:pt-0 last:pb-0 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2 font-mono tabular-nums">
                            <span className="font-semibold text-slate-900 dark:text-white">
                              {asset ? asset.name : `3D Asset #${link.assetProjectId}`}
                            </span>
                            {asset && <span className="text-blue-500">· {asset.assetType}</span>}
                            <span className="text-slate-500">· {link.relationship.replace(/_/g, ' ')}</span>
                            {pinnedVer && (
                              <span className="text-emerald-600 dark:text-emerald-400">
                                · v{pinnedVer.version}
                              </span>
                            )}
                          </div>
                          {pinnedVer && (
                            <p className="text-[11px] font-mono text-slate-500 truncate">
                              {pinnedVer.fileName} · SHA-256 {pinnedVer.sha256.slice(0, 12)}...
                            </p>
                          )}
                          {link.notes && (
                            <p className="text-slate-600 dark:text-slate-300">{link.notes}</p>
                          )}
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          {pinnedVer && pinnedVer.id > 0 && (
                            <a
                              href={`/api/integrations/blender/download/${pinnedVer.id}`}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-emerald-500/40 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/10 font-medium whitespace-nowrap"
                            >
                              <Download className="w-3 h-3" />
                              <span>Download</span>
                            </a>
                          )}
                          {canMaintainActiveRes && (
                            <button
                              type="button"
                              disabled={linkingAssetBusy}
                              onClick={() => handleUnlinkAsset(link.assetProjectId)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-rose-500/40 text-rose-500 hover:bg-rose-500/10 font-medium whitespace-nowrap disabled:opacity-50"
                            >
                              <Trash2 className="w-3 h-3" />
                              <span>Unlink</span>
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {canMaintainActiveRes && activeRes.id > 0 && (() => {
                const linkableAssets = data.assetProjects.filter((a) => a.id > 0);
                const selectedAssetVersions = linkAssetProjectId
                  ? (data.blenderAssetVersions || []).filter(
                      (v) => v.assetProjectId === Number(linkAssetProjectId)
                    )
                  : [];
                return (
                  <form
                    onSubmit={handleLinkAsset}
                    className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2.5 text-xs"
                  >
                    <p className="font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                      <Link2 className="w-3.5 h-3.5 text-blue-500" />
                      <span>Link 3D Asset to {activeRes.name}</span>
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <select
                        aria-label="Select 3D asset to link"
                        value={linkAssetProjectId}
                        onChange={(e) => {
                          setLinkAssetProjectId(e.target.value);
                          setLinkAssetVersionId('');
                        }}
                        className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-2.5 py-1.5"
                      >
                        <option value="">Choose approved or team 3D asset...</option>
                        {linkableAssets.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.name} ({a.assetType} · v{a.currentVersion})
                          </option>
                        ))}
                      </select>
                      <select
                        aria-label="Select pinned 3D asset version"
                        value={linkAssetVersionId}
                        onChange={(e) => setLinkAssetVersionId(e.target.value)}
                        disabled={!linkAssetProjectId || selectedAssetVersions.length === 0}
                        className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-2.5 py-1.5 font-mono disabled:opacity-50"
                      >
                        <option value="">Latest published / current version</option>
                        {selectedAssetVersions.map((v) => (
                          <option key={v.id} value={v.id}>
                            v{v.version} · {v.fileName}
                          </option>
                        ))}
                      </select>
                      <select
                        aria-label="Select 3D asset relationship"
                        value={linkAssetRelationship}
                        onChange={(e) =>
                          setLinkAssetRelationship(
                            e.target.value as
                              | 'required_mlo'
                              | 'prop_pack'
                              | 'texture_pack'
                              | 'vehicle_pack'
                              | 'optional_addon'
                          )
                        }
                        className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-2.5 py-1.5"
                      >
                        <option value="required_mlo">Required MLO</option>
                        <option value="prop_pack">Prop Pack</option>
                        <option value="texture_pack">Texture Pack</option>
                        <option value="vehicle_pack">Vehicle Pack</option>
                        <option value="optional_addon">Optional Add-on</option>
                      </select>
                    </div>
                    <div className="flex flex-col sm:flex-row gap-2">
                      <input
                        type="text"
                        value={linkAssetNotes}
                        onChange={(e) => setLinkAssetNotes(e.target.value)}
                        placeholder="Integration note (e.g. Stream MLO ymap alongside server config)"
                        className="flex-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-1.5"
                      />
                      <button
                        type="submit"
                        disabled={linkingAssetBusy || !linkAssetProjectId}
                        className="inline-flex items-center justify-center gap-1.5 px-4 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white font-medium whitespace-nowrap shrink-0"
                      >
                        <Link2 className="w-3.5 h-3.5" />
                        <span>{linkingAssetBusy ? 'Linking...' : 'Link 3D Asset'}</span>
                      </button>
                    </div>
                  </form>
                );
              })()}
            </div>

            {/* Recorded Compatibility Evidence */}
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 space-y-3">
              <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                Verified Compatibility Tests ({resTests.length})
              </h3>
              {resTests.length === 0 ? (
                <p className="text-xs text-slate-500">
                  Not Tested yet. Run a Compatibility Lab verification to publish environment evidence.
                </p>
              ) : (
                <div className="space-y-3">
                  {resTests.map((t) => (
                    <div
                      key={t.id}
                      className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] text-xs space-y-2"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-semibold flex items-center gap-1.5">
                          {t.status === 'Tested and Passed' ? (
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                          ) : t.status === 'Failed' ? (
                            <XCircle className="w-3.5 h-3.5 text-rose-500" />
                          ) : (
                            <AlertTriangle className="w-3.5 h-3.5 text-amber-500" />
                          )}
                          <span>{t.status}</span>
                        </span>
                        <span className="font-mono text-slate-500">
                          {new Date(t.testedAt).toLocaleDateString()}
                        </span>
                      </div>
                      <p className="font-mono text-slate-600 dark:text-slate-300">
                        {t.framework} {t.frameworkVersion} · Artifact {t.fivemArtifact} · {t.databaseEngine}
                      </p>
                      <p className="text-slate-500 dark:text-slate-400">
                        Scenario: {t.testScenario} {t.notes ? `— ${t.notes}` : ''}
                      </p>
                      {t.checks && Object.keys(t.checks).length > 0 && (
                        <div className="flex flex-wrap gap-x-3 gap-y-1 pt-1 border-t border-slate-200 dark:border-slate-800 text-[11px] font-mono">
                          {Object.entries(t.checks).map(([ck, val]) => (
                            <span
                              key={ck}
                              className={
                                val === 'pass' || val === 'passed'
                                  ? 'text-emerald-500'
                                  : val === 'fail' || val === 'failed'
                                  ? 'text-rose-500'
                                  : val === 'warning'
                                  ? 'text-amber-500'
                                  : 'text-slate-400'
                              }
                            >
                              {ck}: {val}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {data.resources.length > 0 && (
              <GroupedBarChart
                title="Developer Resource Release Velocity & Issue Load"
                subtitle="Published releases, passed Compatibility Lab checks, and open FIXLOOP issues per resource"
                rows={buildDeveloperResourceVelocityRows({
                  resources: data.resources,
                  releases: data.releases,
                  compatibilityTests: data.compatibilityTests,
                  issues: data.issues,
                })}
              />
            )}
          </div>

          {/* Right: Developer Profile, Embeddable Resource Status Widget & Linked Issues */}
          <div className="lg:col-span-4 min-w-0 space-y-6">
            {devUser && (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-2.5">
                <p className="text-xs font-mono text-blue-500">Maintainer Profile</p>
                <button
                  type="button"
                  onClick={() => onOpenUserProfile?.(devUser.id)}
                  className="w-full text-start flex items-center gap-3 hover:opacity-85 transition-opacity"
                >
                  <div
                    className="w-10 h-10 rounded-lg flex items-center justify-center text-xs font-bold text-white shrink-0"
                    style={{ backgroundColor: devUser.avatarColor || '#2563EB' }}
                  >
                    {devUser.displayName.slice(0, 2).toUpperCase()}
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-slate-900 dark:text-white hover:underline truncate">
                      {devUser.displayName}
                    </p>
                    <p className="text-xs text-slate-500 truncate">
                      @{devUser.handle} · {devUser.languages.join(', ')}
                    </p>
                  </div>
                </button>
                {devUser.bio && <p className="text-xs text-slate-500">{devUser.bio}</p>}
                {devUser.playerPassPublic && (
                  <a
                    href={`/pass/${devUser.playerPassSlug}`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-xs font-mono text-blue-500 hover:underline pt-1"
                  >
                    <span>Player Pass (/pass/{devUser.playerPassSlug})</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </div>
            )}

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                  Docs Status Widget Embed
                </h3>
                <a
                  href={`/embed/resource/${activeRes.slug}`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-xs font-mono text-blue-500 hover:underline"
                >
                  <span>Preview</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Embed this verified stack snippet in your documentation. Reflects live Compatibility Lab records only.
              </p>
              <pre className="p-3 rounded-lg bg-slate-950 text-[11px] font-mono text-slate-300 overflow-x-auto">
{`<iframe
  src="${typeof window !== 'undefined' ? window.location.origin : 'https://networkofgta.ai.studio'}/embed/resource/${activeRes.slug}"
  title="${activeRes.name} Verified Stack"
  width="100%" height="140">
</iframe>`}
              </pre>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-3">
              <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                Known & Resolved Issues ({resIssues.length})
              </h3>
              <div className="space-y-2">
                {resIssues.map((i) => (
                  <button
                    key={i.id}
                    type="button"
                    onClick={() => onNavigate?.('fixloop', { issue: i.referenceCode })}
                    className="w-full text-start text-xs pb-2 border-b border-slate-200 dark:border-slate-800 last:border-0 hover:text-blue-500"
                  >
                    <span className="font-mono text-blue-500">{i.referenceCode}</span> · {i.status}
                    <p className="text-slate-700 dark:text-slate-300 mt-0.5 line-clamp-1">{i.title}</p>
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
        );
      })()}

      {tab === 'compat' && activeRes && (
        <form
          onSubmit={handleRunCompatTest}
          className="max-w-3xl rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 space-y-4"
        >
          <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white flex items-center gap-2">
            <FlaskConical className="w-4 h-4 text-blue-500" />
            <span>Record Compatibility Lab Run — {activeRes.name}</span>
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <input
              type="text"
              required
              value={testFramework}
              onChange={(e) => setTestFramework(e.target.value)}
              placeholder="Framework (Qbox)"
              className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-xs"
            />
            <input
              type="text"
              required
              value={testFrameworkVer}
              onChange={(e) => setTestFrameworkVer(e.target.value)}
              placeholder="Framework Version"
              className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-xs font-mono"
            />
            <input
              type="text"
              required
              value={testArtifact}
              onChange={(e) => setTestArtifact(e.target.value)}
              placeholder="FiveM Artifact (10482)"
              className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-xs font-mono"
            />
            <input
              type="text"
              value={testDbEngine}
              onChange={(e) => setTestDbEngine(e.target.value)}
              placeholder="Database Engine"
              className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-xs font-mono"
            />
          </div>

          <div>
            <p className="text-xs font-medium text-slate-500 mb-2">7-Point Verification Checklist</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-2.5 text-xs">
              {CHECK_FIELDS.map(({ key, label }) => (
                <div key={key} className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] space-y-1">
                  <span className="text-[11px] text-slate-500 block">{label}</span>
                  <select
                    aria-label={`${label} verification status`}
                    value={testChecks[key]}
                    onChange={(e) => setTestChecks((prev) => ({ ...prev, [key]: e.target.value }))}
                    className="w-full rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] px-2 py-1 text-xs"
                  >
                    <option value="pass">Pass</option>
                    <option value="warning">Warning</option>
                    <option value="fail">Fail</option>
                    <option value="not_checked">Not Checked</option>
                  </select>
                </div>
              ))}
            </div>
          </div>

          <input
            type="text"
            required
            value={testScenario}
            onChange={(e) => setTestScenario(e.target.value)}
            placeholder="Test scenario (e.g. Clean boot + 100 inventory transfers + SQL migration)"
            className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-xs"
          />
          <select
            aria-label="Overall compatibility test status"
            value={testStatus}
            onChange={(e) => setTestStatus(e.target.value)}
            className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-xs"
          >
            <option value="Tested and Passed">Tested and Passed</option>
            <option value="Tested with Warnings">Tested with Warnings</option>
            <option value="Failed">Failed</option>
            <option value="Not Tested">Not Tested</option>
            <option value="Inconclusive">Inconclusive</option>
          </select>
          <textarea
            rows={2}
            value={testNotes}
            onChange={(e) => setTestNotes(e.target.value)}
            placeholder="Lua/NUI error output, tick ms observations, or dependency notes..."
            className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-xs"
          />
          <button
            type="submit"
            disabled={busyAction === 'compat'}
            className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-medium"
          >
            {busyAction === 'compat' ? 'Recording...' : 'Submit Test Result'}
          </button>
        </form>
      )}

      {tab === 'releases' && activeRes && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {canMaintainActiveRes ? (
            <form
              onSubmit={handlePublishRelease}
              noValidate
              className="lg:col-span-5 min-w-0 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 space-y-4 h-fit"
            >
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                <Tag className="w-4 h-4 text-blue-500" />
                <span>Publish New Release</span>
              </h2>
              {ghResult?.tags && ghResult.tags.length > 0 && (
                <select
                  aria-label="Prefill release version from synced GitHub tags"
                  value=""
                  onChange={(e) => {
                    const chosen = ghResult.tags?.find((t) => t.name === e.target.value);
                    if (chosen) {
                      setRelGithubTag(chosen.name);
                      setRelVersion(chosen.semver);
                    }
                  }}
                  className="w-full rounded-lg border border-blue-500/30 bg-blue-500/5 px-3 py-2 text-xs font-mono"
                >
                  <option value="">Prefill version from synced GitHub SemVer tags...</option>
                  {ghResult.tags.map((t) => (
                    <option key={t.name} value={t.name}>
                      {t.name} → v{t.semver}
                    </option>
                  ))}
                </select>
              )}
              <div className="grid grid-cols-3 gap-2">
                <input
                  type="text"
                  required
                  value={relVersion}
                  onChange={(e) => setRelVersion(e.target.value)}
                  placeholder="2.4.2"
                  className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-xs font-mono"
                />
                <select
                  aria-label="Release channel"
                  value={relChannel}
                  onChange={(e) => setRelChannel(e.target.value as 'stable' | 'beta' | 'deprecated')}
                  className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-2.5 py-2 text-xs"
                >
                  <option value="stable">Stable</option>
                  <option value="beta">Beta</option>
                  <option value="deprecated">Deprecated</option>
                </select>
                <input
                  type="text"
                  value={relGithubTag}
                  onChange={(e) => setRelGithubTag(e.target.value)}
                  placeholder="v2.4.2 tag"
                  className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-2.5 py-2 text-xs font-mono"
                />
              </div>

              {resIssues.length > 0 && (
                <div className="space-y-1.5">
                  <p className="text-[11px] font-medium text-slate-500">Link Fixed FIXLOOP Issues:</p>
                  <div className="flex flex-wrap gap-1.5">
                    {resIssues.map((iss) => {
                      const checked = relLinkedIssues.includes(iss.id);
                      return (
                        <button
                          key={iss.id}
                          type="button"
                          onClick={() =>
                            setRelLinkedIssues((prev) =>
                              checked ? prev.filter((id) => id !== iss.id) : [...prev, iss.id]
                            )
                          }
                          className={`px-2 py-1 rounded border text-[11px] font-mono ${
                            checked
                              ? 'border-blue-500 bg-blue-600/15 text-blue-500'
                              : 'border-slate-200 dark:border-slate-800 text-slate-500'
                          }`}
                        >
                          {iss.referenceCode}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] font-medium text-slate-500">Release Changelog (Markdown)</span>
                  <button
                    type="button"
                    onClick={() => {
                      const selected = resIssues.filter((i) => relLinkedIssues.includes(i.id));
                      const compiled = compileKeepAChangelog({
                        resourceName: activeRes.name,
                        version: relVersion || activeRes.currentVersion,
                        channel: relChannel,
                        fixedIssues: selected.map((i) => ({
                          referenceCode: i.referenceCode,
                          title: i.title,
                          category: i.category,
                        })),
                        breakingNote: relBreakingNote,
                      });
                      setRelNotes(compiled);
                      pushToast('Compiled Keep-a-Changelog Markdown draft.', 'info');
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-blue-500/40 text-blue-500 hover:bg-blue-500/10 text-[11px] font-medium"
                  >
                    <Sparkles className="w-3 h-3" />
                    <span>Auto-Build Changelog</span>
                  </button>
                </div>
                <input
                  type="text"
                  value={relBreakingNote}
                  onChange={(e) => setRelBreakingNote(e.target.value)}
                  placeholder="Optional breaking change or SQL migration note..."
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-1.5 text-xs"
                />
                <textarea
                  required
                  rows={5}
                  value={relNotes}
                  onChange={(e) => setRelNotes(e.target.value)}
                  placeholder="Changelog & linked FIXLOOP issue fixes..."
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-xs font-mono"
                />
              </div>

              <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] space-y-1.5 text-xs">
                <label className="font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                  <Upload className="w-3.5 h-3.5 text-blue-500" />
                  <span>Resource Package Archive (.zip, Optional)</span>
                </label>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Must include <span className="font-mono">fxmanifest.lua</span> or <span className="font-mono">__resource.lua</span>. Validated for path traversal &amp; unsafe binaries, hashed with SHA-256, and stored privately.
                </p>
                <input
                  ref={relFileInputRef}
                  type="file"
                  accept=".zip,application/zip"
                  onChange={(e) => setRelPackageFile(e.target.files?.[0] || null)}
                  className="block w-full text-xs text-slate-500 file:me-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:bg-blue-600 file:text-white file:text-xs file:font-medium hover:file:bg-blue-500 cursor-pointer"
                />
                {relPackageFile && (
                  <div className="flex items-center justify-between text-[11px] font-mono text-emerald-600 dark:text-emerald-400 pt-1">
                    <span className="truncate">Selected: {relPackageFile.name} ({formatBytesCompact(relPackageFile.size)})</span>
                    <button
                      type="button"
                      onClick={() => {
                        setRelPackageFile(null);
                        if (relFileInputRef.current) relFileInputRef.current.value = '';
                      }}
                      className="text-rose-500 hover:underline ms-2 shrink-0"
                    >
                      Clear
                    </button>
                  </div>
                )}
              </div>

              <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400 cursor-pointer">
                <input
                  type="checkbox"
                  checked={relAutoCloseIssues}
                  onChange={(e) => setRelAutoCloseIssues(e.target.checked)}
                />
                <span>Auto-transition linked FIXLOOP issues to Fix Released &amp; alert watchers</span>
              </label>

              <button
                type="submit"
                disabled={busyAction === 'publish'}
                className="w-full py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-medium"
              >
                {busyAction === 'publish'
                  ? relPackageFile
                    ? 'Uploading ZIP & Publishing...'
                    : 'Publishing...'
                  : 'Publish Release & Notify Servers'}
              </button>
            </form>
          ) : (
            <div className="lg:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 space-y-2 h-fit text-xs text-slate-500">
              <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                <Tag className="w-4 h-4 text-blue-500" />
                <span>Release Publishing Restricted</span>
              </h2>
              <p>
                Only the developer of <strong className="font-mono text-slate-900 dark:text-white">{activeRes.name}</strong> or its studio organization members can publish new releases.
              </p>
            </div>
          )}

          <div className="lg:col-span-7 min-w-0 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 space-y-4">
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Version History ({resReleases.length})
            </h3>
            {resReleases.length === 0 ? (
              <p className="text-xs text-slate-500">No releases published yet for {activeRes.name}.</p>
            ) : (
              <div className="divide-y divide-slate-200 dark:divide-slate-800">
                {resReleases.map((rel) => (
                  <div key={rel.id} className="py-3.5 first:pt-0 last:pb-0 space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono tabular-nums">
                      <span className="font-bold text-slate-900 dark:text-white">
                        v{rel.version} · {rel.channel} {rel.githubTag ? `· ${rel.githubTag}` : ''}
                      </span>
                      <div className="flex items-center gap-2.5">
                        {rel.hasPackage && (
                          <a
                            href={`/api/resources/download/${rel.id}`}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-emerald-500/40 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/10 text-[11px] font-medium"
                          >
                            <Download className="w-3 h-3" />
                            <span>Download ZIP</span>
                          </a>
                        )}
                        <span className="text-slate-500">
                          {new Date(rel.createdAt).toLocaleDateString()}
                        </span>
                      </div>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-300 whitespace-pre-line">{rel.releaseNotes}</p>
                    {rel.hasPackage && (
                      <p className="text-[11px] font-mono text-slate-500 flex flex-wrap items-center gap-2">
                        <Package className="w-3 h-3 text-emerald-500" />
                        <span>{rel.packageFileName || `${activeRes.slug}-${rel.version}.zip`}</span>
                        <span>· {formatBytesCompact(rel.packageSizeBytes)}</span>
                        <span>· {rel.downloadCount || 0} downloads</span>
                        {rel.packageSha256 && <span>· SHA-256 {rel.packageSha256.slice(0, 16)}...</span>}
                      </p>
                    )}
                    {rel.linkedIssueIds && rel.linkedIssueIds.length > 0 && (
                      <p className="text-[11px] font-mono text-emerald-500">
                        Linked Issues: #{rel.linkedIssueIds.join(', #')}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Resmon Profiler & Regression Tracker */}
      {tab === 'resmon' && activeRes && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <form
            onSubmit={handleLogBenchmark}
            noValidate
            className="lg:col-span-5 min-w-0 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 space-y-4 h-fit"
          >
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white flex items-center gap-2">
              <Activity className="w-4 h-4 text-blue-500" />
              <span>Log Resmon Profiler Sample</span>
            </h2>
            <div className="grid grid-cols-3 gap-2">
              <div>
                <span className="text-[11px] text-slate-500 block mb-1">Version</span>
                <input
                  type="text"
                  value={bmVersion}
                  onChange={(e) => setBmVersion(e.target.value)}
                  placeholder={activeRes.currentVersion}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-2.5 py-1.5 text-xs font-mono"
                />
              </div>
              <div>
                <span className="text-[11px] text-slate-500 block mb-1">Framework</span>
                <select
                  aria-label="Benchmark framework"
                  value={bmFramework}
                  onChange={(e) => setBmFramework(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-2 py-1.5 text-xs"
                >
                  <option value="Qbox">Qbox</option>
                  <option value="QBCore">QBCore</option>
                  <option value="ESX">ESX</option>
                  <option value="Standalone">Standalone</option>
                </select>
              </div>
              <div>
                <span className="text-[11px] text-slate-500 block mb-1">Players</span>
                <input
                  type="number"
                  min={0}
                  value={bmPlayers}
                  onChange={(e) => setBmPlayers(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-2.5 py-1.5 text-xs font-mono"
                />
              </div>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div>
                <span className="text-[11px] text-slate-500 block mb-1">Client Idle (ms)</span>
                <input
                  type="text"
                  required
                  value={bmIdleMs}
                  onChange={(e) => setBmIdleMs(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-2.5 py-1.5 text-xs font-mono"
                />
              </div>
              <div>
                <span className="text-[11px] text-slate-500 block mb-1">Client Active (ms)</span>
                <input
                  type="text"
                  required
                  value={bmActiveMs}
                  onChange={(e) => setBmActiveMs(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-2.5 py-1.5 text-xs font-mono"
                />
              </div>
              <div>
                <span className="text-[11px] text-slate-500 block mb-1">Server Tick (ms)</span>
                <input
                  type="text"
                  required
                  value={bmServerMs}
                  onChange={(e) => setBmServerMs(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-2.5 py-1.5 text-xs font-mono"
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <span className="text-[11px] text-slate-500 block mb-1">SQL Queries / min</span>
                <input
                  type="number"
                  min={0}
                  value={bmSqlPerMin}
                  onChange={(e) => setBmSqlPerMin(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-2.5 py-1.5 text-xs font-mono"
                />
              </div>
              <div>
                <span className="text-[11px] text-slate-500 block mb-1">Memory (KB)</span>
                <input
                  type="number"
                  min={0}
                  value={bmMemoryKb}
                  onChange={(e) => setBmMemoryKb(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-2.5 py-1.5 text-xs font-mono"
                />
              </div>
            </div>
            <input
              type="text"
              value={bmNotes}
              onChange={(e) => setBmNotes(e.target.value)}
              placeholder="Profiler scenario notes (e.g. Legion Square 64p stress test)"
              className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-xs"
            />
            <button
              type="submit"
              disabled={busyAction === 'benchmark'}
              className="w-full py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-medium"
            >
              {busyAction === 'benchmark' ? 'Recording...' : 'Record Benchmark Sample'}
            </button>
          </form>

          <div className="lg:col-span-7 min-w-0 space-y-4">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-2">
              <div className="flex items-center justify-between gap-3">
                <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                  <TrendingUp className="w-4 h-4 text-blue-500" />
                  <span>Regression Analyzer — {activeRes.name}</span>
                </h3>
                <span
                  className={`text-xs font-mono font-semibold uppercase ${
                    resmonEval.status === 'optimal'
                      ? 'text-emerald-500'
                      : resmonEval.status === 'warning'
                      ? 'text-amber-500'
                      : 'text-rose-500'
                  }`}
                >
                  {resmonEval.status}
                  {resmonEval.idleDeltaPercent !== null ? ` (${resmonEval.idleDeltaPercent > 0 ? '+' : ''}${resmonEval.idleDeltaPercent}%)` : ''}
                </span>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-300">{resmonEval.summary}</p>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-x-auto">
              <table className="w-full text-start text-xs">
                <thead className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0E1420] text-slate-500 dark:text-slate-400">
                  <tr>
                    <th className="px-4 py-3 text-start font-medium">Release</th>
                    <th className="px-4 py-3 text-start font-medium">Env</th>
                    <th className="px-4 py-3 text-start font-medium">Idle / Active</th>
                    <th className="px-4 py-3 text-start font-medium">Server Tick</th>
                    <th className="px-4 py-3 text-start font-medium">SQL / Mem</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800 font-mono tabular-nums">
                  {resBenchmarks.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-4 py-6 text-center font-sans text-slate-500">
                        No Resmon profiler benchmarks logged yet for {activeRes.name}.
                      </td>
                    </tr>
                  ) : (
                    resBenchmarks.map((b) => (
                      <tr key={b.id}>
                        <td className="px-4 py-3 font-semibold text-slate-900 dark:text-white">
                          v{b.releaseVersion}
                        </td>
                        <td className="px-4 py-3 font-sans text-slate-600 dark:text-slate-300">
                          {b.framework} · {b.playerCount}p
                        </td>
                        <td className="px-4 py-3">
                          {b.clientIdleMs}ms / {b.clientActiveMs}ms
                        </td>
                        <td className="px-4 py-3">{b.serverTickMs}ms</td>
                        <td className="px-4 py-3 text-slate-500">
                          {b.sqlQueriesPerMin}/m · {b.memoryKb}KB
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* fxmanifest.lua, versioncheck.lua & Cross-Server Dependency Drift Graph */}
      {tab === 'manifest' && activeRes && (() => {
        const origin = typeof window !== 'undefined' ? window.location.origin : 'https://networkofgta.ai.studio';
        const { fxmanifest, versionCheckLua } = generateFxManifestAndVersionCheck({
          name: activeRes.name,
          slug: activeRes.slug,
          version: activeRes.currentVersion,
          description: activeRes.description,
          dependencies: activeRes.dependencies,
          manifestApiOrigin: origin,
        });
        const drift = evaluateDependencyDrift({
          resourceName: activeRes.name,
          latestVersion: activeRes.currentVersion,
          serverResources: data.serverResources,
          servers: data.servers,
        });
        const manifestUrl = `/api/resources?manifest=${encodeURIComponent(activeRes.slug)}`;
        return (
          <div className="space-y-6">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                  <FileCode2 className="w-4 h-4 text-blue-500" />
                  <span>FiveM Manifest &amp; Auto-Versioncheck Generator — {activeRes.name}</span>
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  Live FiveM JSON manifest endpoint:{' '}
                  <a
                    href={manifestUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="font-mono text-blue-500 hover:underline"
                  >
                    {manifestUrl}
                  </a>
                </p>
              </div>
              <button
                type="button"
                onClick={() => handleCopyText('manifest-url', `${origin}${manifestUrl}`, 'Manifest Endpoint URL')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium shrink-0"
              >
                {copiedKey === 'manifest-url' ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                <span>Copy Endpoint</span>
              </button>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {(
                [
                  { id: 'fxmanifest', filename: 'fxmanifest.lua', code: fxmanifest },
                  { id: 'versioncheck', filename: 'server/versioncheck.lua', code: versionCheckLua },
                ] as const
              ).map((file) => (
                <div key={file.id} className="min-w-0 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-950 p-4 space-y-2.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-mono text-blue-400 font-semibold">{file.filename}</span>
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() => handleCopyText(file.id, file.code, file.filename)}
                        className="inline-flex items-center gap-1 text-slate-300 hover:text-white"
                      >
                        {copiedKey === file.id ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                        <span>Copy</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDownloadText(file.filename.replace('/', '_'), file.code)}
                        className="inline-flex items-center gap-1 text-slate-300 hover:text-white"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Download</span>
                      </button>
                    </div>
                  </div>
                  <pre className="text-[11px] font-mono text-slate-300 overflow-x-auto whitespace-pre-wrap leading-relaxed">
                    {file.code}
                  </pre>
                </div>
              ))}
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                    Cross-Server Dependency Adoption &amp; Version Drift
                  </h3>
                  <p className="text-xs text-slate-500">
                    Servers declaring {activeRes.name} in Server OS vs latest v{activeRes.currentVersion}
                  </p>
                </div>
                <span className="font-mono text-xs tabular-nums text-amber-500">
                  {drift.outdatedCount} outdated of {drift.rows.length} servers
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-start text-xs">
                  <thead className="bg-slate-50 dark:bg-[#0E1420] text-slate-500 border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="px-4 py-2.5 text-start font-medium">Server</th>
                      <th className="px-4 py-2.5 text-start font-medium">Framework</th>
                      <th className="px-4 py-2.5 text-start font-medium">Running</th>
                      <th className="px-4 py-2.5 text-start font-medium">Latest</th>
                      <th className="px-4 py-2.5 text-start font-medium">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {drift.rows.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="px-4 py-6 text-center text-slate-500">
                          No participating servers currently register {activeRes.name} in Server OS.
                        </td>
                      </tr>
                    ) : (
                      drift.rows.map((row) => (
                        <tr key={`${row.serverId}-${row.declaredVersion}`}>
                          <td className="px-4 py-2.5 font-medium text-slate-900 dark:text-white">{row.serverName}</td>
                          <td className="px-4 py-2.5 text-slate-500">{row.framework}</td>
                          <td className="px-4 py-2.5 font-mono tabular-nums">v{row.declaredVersion}</td>
                          <td className="px-4 py-2.5 font-mono tabular-nums">v{row.latestVersion}</td>
                          <td className={`px-4 py-2.5 font-mono ${row.outdated ? 'text-amber-500' : 'text-emerald-500'}`}>
                            {row.outdated ? 'Update Recommended' : 'Up to Date'}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Developer Support Center */}
      {tab === 'support' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 space-y-4">
            <h2 className="font-display text-base font-semibold flex items-center gap-2">
              <LifeBuoy className="w-4 h-4 text-blue-500" />
              <span>Assigned & Resource FIXLOOP Reproduction Queue ({resIssues.length})</span>
            </h2>
            {resIssues.length === 0 ? (
              <p className="text-xs text-slate-500">No FIXLOOP issues linked to this resource yet.</p>
            ) : (
              <div className="divide-y divide-slate-200 dark:divide-slate-800">
                {resIssues.map((iss) => (
                  <div key={iss.id} className="py-3 space-y-1 text-xs">
                    <div className="flex items-center justify-between font-mono">
                      <span className="text-blue-500 font-semibold">{iss.referenceCode} · {iss.priority}</span>
                      <span>{iss.status}</span>
                    </div>
                    <p className="font-semibold text-slate-900 dark:text-white">{iss.title}</p>
                    {iss.reproductionSteps && (
                      <p className="text-slate-500">Steps: {iss.reproductionSteps}</p>
                    )}
                    {iss.errorSignature && (
                      <p className="font-mono text-amber-500">Signature: {iss.errorSignature}</p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 space-y-4">
            <h2 className="font-display text-base font-semibold">
              Developer Support Tickets ({devTickets.length})
            </h2>
            {devTickets.length === 0 ? (
              <p className="text-xs text-slate-500">No developer support tickets open.</p>
            ) : (
              <div className="divide-y divide-slate-200 dark:divide-slate-800">
                {devTickets.map((t) => {
                  const replies = (data.ticketReplies || []).filter((r) => r.ticketId === t.id);
                  const linkedRes = t.resourceId
                    ? data.resources.find((r) => r.id === t.resourceId) || null
                    : null;
                  const canMaintainTicketRes = Boolean(
                    currentUser &&
                      linkedRes &&
                      (linkedRes.developerId === currentUser.id ||
                        (linkedRes.organizationId !== null && userOrgIds.has(linkedRes.organizationId)))
                  );
                  const isRequester = Boolean(currentUser && t.requesterId === currentUser.id);
                  const canTriageTicket = Boolean(
                    currentUser &&
                      (isGlobalMod ||
                        t.assignedToId === currentUser.id ||
                        canMaintainTicketRes ||
                        (t.serverId !== null && managedServerIds.has(t.serverId)))
                  );
                  const canUpdateStatus = canTriageTicket || isRequester;
                  return (
                    <div key={t.id} className="py-3.5 text-xs space-y-2">
                      <div className="flex items-center justify-between font-mono gap-2">
                        <span className="text-blue-500">
                          #{t.id} · {t.category}
                          {linkedRes ? ` · ${linkedRes.name}` : ''}
                        </span>
                        <select
                          aria-label={`Ticket #${t.id} status`}
                          disabled={!canUpdateStatus}
                          value={t.status}
                          onChange={(e) => handleUpdateSupportTicketStatus(t.id, e.target.value)}
                          className="rounded border border-slate-200 dark:border-slate-700 bg-transparent px-2 py-0.5 text-xs disabled:opacity-50"
                        >
                          <option value="open">open</option>
                          <option value="in_progress">in_progress</option>
                          <option value="waiting">waiting</option>
                          <option value="resolved">resolved</option>
                          <option value="closed">closed</option>
                        </select>
                      </div>
                      <p className="font-semibold text-slate-900 dark:text-white">{t.subject}</p>
                      <p className="text-slate-500">{t.description}</p>
                      {replies.length > 0 && (
                        <div className="space-y-1 ps-3 border-s border-slate-200 dark:border-slate-800">
                          {replies.map((r) => (
                            <p key={r.id} className="text-slate-600 dark:text-slate-300">
                              <strong className="text-slate-900 dark:text-white">{r.authorLabel}:</strong> {r.body}
                            </p>
                          ))}
                        </div>
                      )}
                      {canUpdateStatus && (
                        <div className="flex gap-1.5 pt-1">
                          <input
                            type="text"
                            value={ticketReplyInputs[t.id] || ''}
                            onChange={(e) =>
                              setTicketReplyInputs((prev) => ({ ...prev, [t.id]: e.target.value }))
                            }
                            placeholder="Reply to ticket..."
                            className="flex-1 rounded border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-2.5 py-1 text-xs"
                          />
                          <button
                            type="button"
                            onClick={() => handleReplySupportTicket(t.id)}
                            className="px-2.5 py-1 rounded bg-blue-600 text-white inline-flex items-center gap-1"
                          >
                            <Send className="w-3 h-3" />
                            <span>Reply</span>
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
