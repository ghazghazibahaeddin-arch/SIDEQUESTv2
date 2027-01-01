'use client';

import React, { useEffect, useState } from 'react';
import {
  Server,
  Activity,
  Package,
  Globe,
  Terminal,
  Plus,
  Download,
  CheckCircle2,
  AlertTriangle,
  Copy,
  Check,
  Building2,
  Trash2,
  ExternalLink,
  RefreshCw,
  Send,
  KeyRound,
  ShieldAlert,
  Webhook,
  Clock,
  Shield,
  FileSearch,
} from 'lucide-react';
import { ORG_TEAM_ROLES, type BootstrapPayload, type NavSection, type ServerItem } from '../types/platform';
import { useAuth } from '../context/AuthContext';
import { canUserActInOrgClient } from '../lib/org-permissions';
import { safeReadJson } from '../lib/safe-json';
import { buildServerResourceComparisonRows } from '../lib/analytics';
import { auditServerCfg, type ServerCfgAuditResult } from '../lib/fivem-parser';
import { evaluateServerStackAdvisories } from '../lib/integration-utils';
import { t } from '../lib/i18n';
import { GroupedBarChart } from './AnalyticsCharts';
import { RestartReadinessCard } from './fivem/RestartReadinessCard';
import { SquadPassCreatorCard } from './player/SquadPassCreatorCard';
import { copyTextToClipboard } from '../lib/clipboard';
import { isValidSemVer } from '../lib/semver';
import { QuotaLimitNotice } from './billing/QuotaLimitNotice';
import { PLAN_CATALOG, formatMinorUsd } from '../lib/billing/catalog';

interface ServersViewProps {
  data: BootstrapPayload;
  focusedServerId?: number | null;
  onRefresh: () => Promise<void>;
  onReportForServer: (serverId?: number) => void;
  onEnableDemoMode?: () => void;
  onOpenUserProfile?: (userId: number) => void;
  onNavigate?: (nav: NavSection) => void;
}

function StatusPageEditor({
  server,
  serverIssues,
  canManage,
  onSave,
  onReportForServer,
}: {
  server: ServerItem;
  serverIssues: BootstrapPayload['issues'];
  canManage: boolean;
  onSave: (payload: Record<string, unknown>) => Promise<void>;
  onReportForServer: (serverId?: number) => void;
}) {
  const { pushToast } = useAuth();
  const [saving, setSaving] = useState(false);
  const [maintenanceNote, setMaintenanceNote] = useState(server.maintenanceNote || '');
  const [discordUrl, setDiscordUrl] = useState(server.discordUrl || '');
  const [websiteUrl, setWebsiteUrl] = useState(server.websiteUrl || '');
  const [cfxCode, setCfxCode] = useState(server.cfxCode || '');
  const [framework, setFramework] = useState(server.framework || 'QBCore');
  const [artifactVersion, setArtifactVersion] = useState(server.artifactVersion || '10482');
  const [region, setRegion] = useState(server.region || 'EU-Central');
  const [language, setLanguage] = useState(server.language || 'English');
  const [backupStatus, setBackupStatus] = useState(server.backupStatus || 'daily');
  const [description, setDescription] = useState(server.description || '');
  const [publicStatusEnabled, setPublicStatusEnabled] = useState(server.publicStatusEnabled);
  const [publicDiagnosticsOptIn, setPublicDiagnosticsOptIn] = useState(server.publicDiagnosticsOptIn);
  const [anonymousReportingEnabled, setAnonymousReportingEnabled] = useState(server.anonymousReportingEnabled);
  const [publicIssuesEnabled, setPublicIssuesEnabled] = useState(server.publicIssuesEnabled);

  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-4">
        <div className="flex items-center gap-3">
          <Globe className="w-5 h-5 text-blue-500" />
          <div>
            <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
              {server.name} — Public Status Page
            </h2>
            <a
              href={`/status/${server.slug}`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-xs font-mono text-blue-500 hover:underline"
            >
              <span>/status/{server.slug}</span>
              <ExternalLink className="w-3 h-3" />
            </a>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {server.cfxCode && (
            <>
              <a
                href={`https://cfx.re/join/${server.cfxCode}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium whitespace-nowrap shrink-0"
              >
                <span>Join FiveM ({server.cfxCode})</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
              <button
                type="button"
                onClick={() => {
                  const cmd = `connect cfx.re/join/${server.cfxCode}`;
                  void copyTextToClipboard(cmd).then((ok) => {
                    pushToast(
                      ok ? `Copied ${cmd}` : `Unable to copy automatically — use: ${cmd}`,
                      ok ? 'info' : 'error'
                    );
                  });
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium whitespace-nowrap shrink-0"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>Copy Connect</span>
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => {
              const statusUrl = `${window.location.origin}/status/${server.slug}`;
              void copyTextToClipboard(statusUrl).then((ok) => {
                pushToast(
                  ok ? 'Copied public status page URL.' : 'Unable to copy status link automatically.',
                  ok ? 'info' : 'error'
                );
              });
            }}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium whitespace-nowrap shrink-0"
          >
            <Copy className="w-3.5 h-3.5" />
            <span>Copy Status Link</span>
          </button>
          <a
            href={`/status/${server.slug}`}
            target="_blank"
            rel="noreferrer"
            className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium whitespace-nowrap shrink-0"
          >
            Open Live Page
          </a>
          <button
            onClick={() => onReportForServer(server.id)}
            className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium whitespace-nowrap shrink-0"
          >
            Report Issue
          </button>
        </div>
      </div>

      <div className="flex items-center gap-2 text-sm font-medium">
        {server.availability === 'operational' ? (
          <CheckCircle2 className="w-4 h-4 text-emerald-500" />
        ) : (
          <AlertTriangle className="w-4 h-4 text-amber-500" />
        )}
        <span>
          Current Availability: <strong className="capitalize">{server.availability}</strong>
        </span>
      </div>

      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (!canManage || saving) return;
          setSaving(true);
          try {
            await onSave({
              maintenanceNote,
              discordUrl,
              websiteUrl,
              cfxCode,
              framework,
              artifactVersion,
              region,
              language,
              backupStatus,
              description,
              publicStatusEnabled,
              publicDiagnosticsOptIn,
              anonymousReportingEnabled,
              publicIssuesEnabled,
            });
          } finally {
            setSaving(false);
          }
        }}
        className="p-4 rounded-xl bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800 space-y-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
            Customize Public Status Page, Stack Specs &amp; Opt-In Disclosures
          </p>
          {!canManage && (
            <span className="text-[11px] font-mono text-amber-600 dark:text-amber-400">
              Read-only — server owner or organization staff required
            </span>
          )}
        </div>
        <input
          type="text"
          value={maintenanceNote}
          onChange={(e) => setMaintenanceNote(e.target.value)}
          placeholder="Public maintenance / status notice..."
          className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] px-3 py-2 text-xs"
        />
        <textarea
          rows={2}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="Server public description..."
          className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] px-3 py-2 text-xs"
        />
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <input
            type="url"
            value={discordUrl}
            onChange={(e) => setDiscordUrl(e.target.value)}
            placeholder="Discord Invite URL"
            className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] px-3 py-1.5 text-xs"
          />
          <input
            type="url"
            value={websiteUrl}
            onChange={(e) => setWebsiteUrl(e.target.value)}
            placeholder="Official Website URL"
            className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] px-3 py-1.5 text-xs"
          />
          <input
            type="text"
            value={cfxCode}
            onChange={(e) => setCfxCode(e.target.value)}
            placeholder="Cfx.re Join Code"
            className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] px-3 py-1.5 text-xs font-mono"
          />
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
          <select
            aria-label="Server framework"
            value={framework}
            onChange={(e) => setFramework(e.target.value)}
            className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] px-2.5 py-1.5 text-xs"
          >
            <option value="Qbox">Qbox</option>
            <option value="QBCore">QBCore</option>
            <option value="ESX">ESX</option>
            <option value="Standalone">Standalone</option>
          </select>
          <input
            type="text"
            value={artifactVersion}
            onChange={(e) => setArtifactVersion(e.target.value)}
            placeholder="Artifact e.g. 10482"
            className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] px-2.5 py-1.5 text-xs font-mono"
          />
          <input
            type="text"
            value={region}
            onChange={(e) => setRegion(e.target.value)}
            placeholder="Region e.g. EU-Central"
            className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] px-2.5 py-1.5 text-xs"
          />
          <input
            type="text"
            value={language}
            onChange={(e) => setLanguage(e.target.value)}
            placeholder="Language"
            className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] px-2.5 py-1.5 text-xs"
          />
          <select
            aria-label="Backup schedule"
            value={backupStatus}
            onChange={(e) => setBackupStatus(e.target.value)}
            className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] px-2.5 py-1.5 text-xs"
          >
            <option value="hourly">Backup: Hourly</option>
            <option value="daily">Backup: Daily</option>
            <option value="weekly">Backup: Weekly</option>
            <option value="manual">Backup: Manual</option>
          </select>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs text-slate-600 dark:text-slate-400">
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={publicStatusEnabled}
              onChange={(e) => setPublicStatusEnabled(e.target.checked)}
            />
            <span>Enable public status page (/status/{server.slug})</span>
          </label>
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={publicDiagnosticsOptIn}
              onChange={(e) => setPublicDiagnosticsOptIn(e.target.checked)}
            />
            <span>Opt-in to display CPU/latency on public status</span>
          </label>
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={anonymousReportingEnabled}
              onChange={(e) => setAnonymousReportingEnabled(e.target.checked)}
            />
            <span>Allow anonymous player FIXLOOP reports</span>
          </label>
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={publicIssuesEnabled}
              onChange={(e) => setPublicIssuesEnabled(e.target.checked)}
            />
            <span>Show public issues on status page</span>
          </label>
        </div>
        <button
          type="submit"
          disabled={!canManage || saving}
          className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-medium"
        >
          {saving ? 'Saving...' : 'Save Status Page & Server Settings'}
        </button>
      </form>

      <div>
        <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-2">
          Public Incidents ({serverIssues.filter((i) => i.isPublic).length})
        </h3>
        <div className="space-y-2">
          {serverIssues
            .filter((i) => i.isPublic)
            .map((issue) => (
              <div
                key={issue.id}
                className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs"
              >
                <span>
                  <strong className="font-mono">{issue.referenceCode}</strong> — {issue.title}
                </span>
                <span className="font-mono text-slate-500">{issue.status}</span>
              </div>
            ))}
        </div>
      </div>
    </div>
  );
}

export function ServersView({
  data,
  focusedServerId = null,
  onRefresh,
  onReportForServer,
  onEnableDemoMode,
  onOpenUserProfile,
  onNavigate,
}: ServersViewProps) {
  const { apiFetch, openAuthModal, pushToast, locale } = useAuth();
  const [selectedServerId, setSelectedServerId] = useState<number>(focusedServerId || data.servers[0]?.id || 0);
  const [tab, setTab] = useState<'health' | 'registry' | 'status_page' | 'fivem_resource' | 'organizations' | 'create'>('health');
  const [luaBundle, setLuaBundle] = useState<{
    fxmanifest: string;
    configLua: string;
    serverConfigLua?: string;
    clientLua: string;
    serverLua: string;
    serverCfgSnippet?: string;
    readmeMd?: string;
  } | null>(null);
  const [copiedFile, setCopiedFile] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [quotaLimitError, setQuotaLimitError] = useState<{
    metric: string;
    used: number;
    limit: number;
    workspaceType?: 'personal' | 'server' | 'organization' | 'community';
    workspaceId?: number;
  } | null>(null);
  const [oneTimeKey, setOneTimeKey] = useState<{ serverId: number; serverName: string; key: string } | null>(null);
  const [testingLiveConn, setTestingLiveConn] = useState(false);
  const [liveConnStatus, setLiveConnStatus] = useState<{ ok: boolean; state: string; message: string } | null>(null);
  const [copiedCfg, setCopiedCfg] = useState(false);
  const [creatingServer, setCreatingServer] = useState(false);
  const [addingResource, setAddingResource] = useState(false);
  const [cfgInput, setCfgInput] = useState('');
  const [cfgAudit, setCfgAudit] = useState<ServerCfgAuditResult | null>(null);
  const [importingCfg, setImportingCfg] = useState(false);
  const [nowMs, setNowMs] = useState<number>(0);
  const [confirmDeleteServerId, setConfirmDeleteServerId] = useState<number | null>(null);
  const [deletingServer, setDeletingServer] = useState(false);
  const [creatingOrg, setCreatingOrg] = useState(false);
  const [newOrgName, setNewOrgName] = useState('');
  const [newOrgType, setNewOrgType] = useState<'server_network' | 'dev_studio' | 'asset_studio' | 'managed_provider'>('server_network');
  const [newOrgDesc, setNewOrgDesc] = useState('');
  const [orgActionBusy, setOrgActionBusy] = useState<string | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => setNowMs(Date.now()), 0);
    return () => window.clearTimeout(timer);
  }, [data.fivemHeartbeats]);

  // Create server form
  const [srvName, setSrvName] = useState('');
  const [orgName, setOrgName] = useState('');
  const [srvDesc, setSrvDesc] = useState('');
  const [srvFramework, setSrvFramework] = useState('Qbox');
  const [srvLang, setSrvLang] = useState('Arabic');
  const [srvRegion, setSrvRegion] = useState('EU-Central');
  const [srvCmd, setSrvCmd] = useState('/sqreport');

  // Add resource to registry form
  const [regResName, setRegResName] = useState('');
  const [regResVer, setRegResVer] = useState('');
  const [regSource, setRegSource] = useState('Verified Registry');

  // Org invite form
  const [inviteOrgId, setInviteOrgId] = useState<string>(String(data.organizations[0]?.id || ''));
  const [inviteHandle, setInviteHandle] = useState('');
  const [inviteRole, setInviteRole] = useState('Server Staff');

  // Discord Webhook & FiveM Heartbeat state
  const [srvWebhookUrl, setSrvWebhookUrl] = useState('');
  const [testingHeartbeat, setTestingHeartbeat] = useState(false);
  const [copiedIngestKey, setCopiedIngestKey] = useState(false);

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
  const canManageOrg = (orgId: number) => {
    if (!currentUser) return false;
    if (isGlobalMod) return true;
    return canUserActInOrgClient(
      {
        userId: currentUser.id,
        organizations: data.organizations,
        organizationMembers: data.organizationMembers,
      },
      orgId,
      'manage_team'
    );
  };
  const manageableOrgs = data.organizations.filter((o) => canManageOrg(o.id));
  const resolvedInviteOrgId = manageableOrgs.some((o) => String(o.id) === inviteOrgId)
    ? inviteOrgId
    : String(manageableOrgs[0]?.id || '');

  const activeServer = data.servers.find((s) => s.id === selectedServerId) || data.servers[0] || null;
  const isActiveServerOwner = Boolean(
    currentUser && activeServer && (isGlobalMod || activeServer.ownerId === currentUser.id)
  );
  const canManageActiveServer = Boolean(
    currentUser &&
      activeServer &&
      (isActiveServerOwner ||
        canUserActInOrgClient(
          {
            userId: currentUser.id,
            organizations: data.organizations,
            organizationMembers: data.organizationMembers,
          },
          activeServer.organizationId,
          'manage_servers'
        ))
  );
  const serverRegs = activeServer
    ? data.serverResources.filter((r) => r.serverId === activeServer.id)
    : [];
  const serverIssues = activeServer
    ? data.issues.filter((i) => i.serverId === activeServer.id)
    : [];
  const openServerIssues = serverIssues.filter((i) => !['Resolved', "Won't Fix", 'Duplicate'].includes(i.status));
  const stackAdvisory = activeServer
    ? evaluateServerStackAdvisories({
        server: activeServer,
        serverResources: data.serverResources,
        resources: data.resources,
        compatibilityTests: data.compatibilityTests,
        issues: data.issues,
      })
    : null;
  const discordWebhookIntg = data.integrations.find((i) => i.provider === 'Discord Webhook');
  const discordOAuthIntg = data.integrations.find((i) => i.provider === 'Discord OAuth2');
  const userMap = new Map(data.users.map((u) => [u.id, u]));

  const handleCreateServer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (creatingServer) return;
    setCreatingServer(true);
    setFeedback(null);
    setQuotaLimitError(null);
    try {
      const res = await apiFetch('/api/servers', {
        method: 'POST',
        body: JSON.stringify({
          name: srvName,
          organizationName: orgName || undefined,
          description: srvDesc,
          framework: srvFramework,
          language: srvLang,
          region: srvRegion,
          reportCommand: srvCmd,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (json.quotaExceeded && typeof json.limit === 'number') {
          setQuotaLimitError({
            metric: String(json.metric || 'servers'),
            used: Number(json.used ?? json.limit),
            limit: Number(json.limit),
            workspaceType: json.workspaceType || 'server',
            workspaceId: typeof json.workspaceId === 'number' ? json.workspaceId : undefined,
          });
        }
        setFeedback(json.error || 'Sign in to create a server workspace.');
        return;
      }
      setSrvName('');
      setOrgName('');
      setSrvDesc('');
      setSelectedServerId(json.server.id);
      if (json.plaintextKeyOnce) {
        setOneTimeKey({
          serverId: json.server.id,
          serverName: json.server.name,
          key: json.plaintextKeyOnce,
        });
      }
      setFeedback(`Created FiveM server "${json.server.name}" (ID #${json.server.id}). Copy your one-time API key below and download sidequest.zip.`);
      setTab('fivem_resource');
      await onRefresh();
    } finally {
      setCreatingServer(false);
    }
  };

  const handlePatchServer = async (payload: Record<string, unknown>, successText?: string) => {
    if (!activeServer) return;
    if (activeServer.id < 0) {
      const msg = 'Sample Mode servers are read-only previews. Exit Sample Mode to manage live servers.';
      setFeedback(msg);
      pushToast(msg, 'info');
      return;
    }
    setFeedback(null);
    const res = await apiFetch('/api/servers', {
      method: 'PATCH',
      body: JSON.stringify({ serverId: activeServer.id, ...payload }),
    });
    const parsed = await safeReadJson<{ error?: string; plaintextKeyOnce?: string }>(res);
    const json = parsed.data || {};
    if (!res.ok) {
      setFeedback(json.error || 'Sign in as server owner to modify server settings.');
      return;
    }
    if (json.plaintextKeyOnce) {
      setOneTimeKey({
        serverId: activeServer.id,
        serverName: activeServer.name,
        key: json.plaintextKeyOnce,
      });
    }
    if (successText) setFeedback(successText);
    await onRefresh();
  };

  const handleTestLiveConnection = async () => {
    if (!activeServer) return;
    if (activeServer.id < 0) {
      const msg = 'Sample Mode server — no live FXServer heartbeat exists in preview.';
      setLiveConnStatus({ ok: false, state: 'sample_mode', message: msg });
      setFeedback(msg);
      pushToast(msg, 'info');
      return;
    }
    setTestingLiveConn(true);
    setFeedback(null);
    try {
      const res = await apiFetch('/api/integrations/fivem', {
        method: 'POST',
        body: JSON.stringify({ action: 'test_connection', serverId: activeServer.id }),
      });
      const json = await res.json().catch(() => ({}));
      setLiveConnStatus({
        ok: Boolean(json.ok),
        state: String(json.state || (json.ok ? 'connected' : 'pending')),
        message: json.message || json.error || 'Unable to verify FiveM server heartbeat.',
      });
      setFeedback(json.message || json.error || 'Connection test completed.');
    } finally {
      setTestingLiveConn(false);
    }
  };

  const handleAddServerResource = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeServer || addingResource) return;
    if (!regResName.trim()) {
      setFeedback('Resource folder name is required.');
      return;
    }
    if (!isValidSemVer(regResVer)) {
      setFeedback('Valid semantic version is required (e.g. 2.4.1 or v2.4.1-beta.1).');
      return;
    }
    setAddingResource(true);
    try {
      await handlePatchServer(
        {
          action: 'add_resource',
          resourceName: regResName.trim(),
          declaredVersion: regResVer.trim(),
          framework: activeServer.framework,
          installSource: regSource,
        },
        `Registered ${regResName.trim()} v${regResVer.trim()}.`
      );
      setRegResName('');
      setRegResVer('');
    } finally {
      setAddingResource(false);
    }
  };

  const handleAuditServerCfg = () => {
    const result = auditServerCfg(cfgInput, data.resources);
    setCfgAudit(result);
    if (result.secretsRedactedCount > 0) {
      // Scrub sensitive credential lines from textarea state immediately
      setCfgInput((prev) =>
        prev
          .split(/\r?\n/)
          .map((line) =>
            /^(?:setr?s?\s+)?(sv_licenseKey|steam_webApiKey|mysql_connection_string|rcon_password|sq_api_key)\s+/i.test(
              line.trim()
            )
              ? line.replace(/\s+.+$/, ' "[REDACTED]"')
              : line
          )
          .join('\n')
      );
      pushToast(
        `${result.secretsRedactedCount} sensitive key(s) detected and scrubbed from input.`,
        'error'
      );
    } else {
      pushToast(`Audited server.cfg (${result.resources.length} resources detected).`, 'info');
    }
  };

  const handleBatchImportFromCfg = async () => {
    if (!activeServer || !cfgAudit || cfgAudit.resources.length === 0 || importingCfg) return;
    if (activeServer.id < 0) {
      const msg = 'Sample Mode servers cannot import resources. Exit Sample Mode and create a real server first.';
      setFeedback(msg);
      pushToast(msg, 'info');
      return;
    }
    setImportingCfg(true);
    setFeedback(null);
    try {
      const res = await apiFetch('/api/servers', {
        method: 'PATCH',
        body: JSON.stringify({
          action: 'batch_add_resources',
          serverId: activeServer.id,
          resources: cfgAudit.resources.map((r) => ({
            resourceName: r.name,
            resourceId: r.matchedResourceId,
            declaredVersion: r.matchedVersion || '1.0.0',
            framework: activeServer.framework,
          })),
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback(json.error || 'Sign in as server owner/staff to batch import resources.');
        return;
      }
      const msg = `Imported ${json.importedCount ?? 0} new resource(s) from server.cfg into ${activeServer.name}.`;
      setFeedback(msg);
      pushToast(msg, 'success');
      await onRefresh();
    } finally {
      setImportingCfg(false);
    }
  };

  const handleInviteMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resolvedInviteOrgId || !inviteHandle.trim() || orgActionBusy) return;
    if (Number(resolvedInviteOrgId) < 0) {
      const msg = 'Sample Mode organizations cannot invite members.';
      setFeedback(msg);
      pushToast(msg, 'info');
      return;
    }
    setOrgActionBusy('invite');
    setFeedback(null);
    try {
      const res = await apiFetch('/api/servers', {
        method: 'PATCH',
        body: JSON.stringify({
          action: 'invite_org_member',
          organizationId: Number(resolvedInviteOrgId),
          handle: inviteHandle,
          role: inviteRole,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback(json.error || 'Could not invite member.');
        return;
      }
      setInviteHandle('');
      setFeedback(`Added member to organization as ${inviteRole}.`);
      await onRefresh();
    } finally {
      setOrgActionBusy(null);
    }
  };

  const handleCreateOrg = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newOrgName.trim() || creatingOrg) return;
    setCreatingOrg(true);
    setFeedback(null);
    try {
      const res = await apiFetch('/api/servers', {
        method: 'PATCH',
        body: JSON.stringify({
          action: 'create_organization',
          name: newOrgName.trim(),
          type: newOrgType,
          description: newOrgDesc.trim(),
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback(json.error || 'Could not create organization.');
        return;
      }
      setNewOrgName('');
      setNewOrgDesc('');
      if (json.organization?.id) setInviteOrgId(String(json.organization.id));
      setFeedback(`Created organization "${json.organization?.name || newOrgName.trim()}".`);
      await onRefresh();
    } finally {
      setCreatingOrg(false);
    }
  };

  const handleUpdateOrgMemberRole = async (organizationId: number, memberUserId: number, role: string) => {
    if (organizationId < 0 || memberUserId < 0) {
      setFeedback('Sample Mode organizations are read-only previews.');
      return;
    }
    setOrgActionBusy(`role:${organizationId}:${memberUserId}`);
    setFeedback(null);
    try {
      const res = await apiFetch('/api/servers', {
        method: 'PATCH',
        body: JSON.stringify({ action: 'update_org_member_role', organizationId, userId: memberUserId, role }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback(json.error || 'Could not update member role.');
        return;
      }
      setFeedback(`Updated team member role to ${role}.`);
      await onRefresh();
    } finally {
      setOrgActionBusy(null);
    }
  };

  const handleRemoveOrgMember = async (organizationId: number, memberUserId: number) => {
    if (organizationId < 0 || memberUserId < 0) {
      setFeedback('Sample Mode organizations are read-only previews.');
      return;
    }
    setOrgActionBusy(`remove:${organizationId}:${memberUserId}`);
    setFeedback(null);
    try {
      const res = await apiFetch('/api/servers', {
        method: 'PATCH',
        body: JSON.stringify({ action: 'remove_org_member', organizationId, userId: memberUserId }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback(json.error || 'Could not remove team member.');
        return;
      }
      setFeedback('Removed member from organization.');
      await onRefresh();
    } finally {
      setOrgActionBusy(null);
    }
  };

  const handleLeaveOrg = async (organizationId: number) => {
    if (organizationId < 0) {
      setFeedback('Sample Mode organizations are read-only previews.');
      return;
    }
    setOrgActionBusy(`leave:${organizationId}`);
    setFeedback(null);
    try {
      const res = await apiFetch('/api/servers', {
        method: 'PATCH',
        body: JSON.stringify({ action: 'leave_organization', organizationId }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback(json.error || 'Could not leave organization.');
        return;
      }
      setFeedback('Left organization team.');
      await onRefresh();
    } finally {
      setOrgActionBusy(null);
    }
  };

  const handleDeleteServer = async (serverId: number, serverName: string) => {
    if (deletingServer) return;
    if (serverId < 0) {
      setConfirmDeleteServerId(null);
      setFeedback('Sample Mode servers cannot be deleted.');
      return;
    }
    setDeletingServer(true);
    setFeedback(null);
    try {
      const res = await apiFetch('/api/servers', {
        method: 'PATCH',
        body: JSON.stringify({ action: 'delete_server', serverId }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback(json.error || 'Only the server owner can delete this server.');
        return;
      }
      setConfirmDeleteServerId(null);
      setSelectedServerId(0);
      setFeedback(`Deleted server workspace "${serverName}".`);
      await onRefresh();
    } finally {
      setDeletingServer(false);
    }
  };

  const handleLoadLuaBundle = async () => {
    if (!activeServer) return;
    if (activeServer.id < 0) {
      const msg = 'Sample Mode servers do not have a server-specific Lua bundle. Exit Sample Mode to inspect or download the FiveM resource.';
      setFeedback(msg);
      pushToast(msg, 'info');
      return;
    }
    const res = await apiFetch(`/api/servers?downloadResource=${activeServer.id}`);
    const json = await res.json().catch(() => ({}));
    if (res.ok && json.bundle) {
      setLuaBundle(json.bundle);
    } else {
      setFeedback(json.error || 'Could not load FiveM resource bundle.');
    }
  };

  const handleTestHeartbeat = async () => {
    if (!activeServer) return;
    if (activeServer.id < 0) {
      const msg = 'Sample Mode servers cannot receive live diagnostic pings.';
      setFeedback(msg);
      pushToast(msg, 'info');
      return;
    }
    setTestingHeartbeat(true);
    setFeedback(null);
    try {
      const res = await apiFetch('/api/integrations/fivem', {
        method: 'POST',
        body: JSON.stringify({
          action: 'heartbeat',
          serverId: activeServer.id,
          cpuUsage: activeServer.cpuUsage || 34,
          memoryUsage: activeServer.memoryUsage || 52,
          diskUsage: activeServer.diskUsage || 28,
          networkLatencyMs: activeServer.networkLatencyMs || 22,
          availability: activeServer.availability,
        }),
      });
      const parsed = await safeReadJson<{ error?: string; lastDiagnosticAt?: string }>(res);
      const json = parsed.data || {};
      if (!res.ok) {
        setFeedback(parsed.error || json.error || 'Only the signed-in server owner can push a test heartbeat.');
        return;
      }
      setFeedback(`Live FiveM diagnostic heartbeat accepted (${new Date(json.lastDiagnosticAt || Date.now()).toLocaleTimeString()}).`);
      await onRefresh();
    } finally {
      setTestingHeartbeat(false);
    }
  };

  const handleSendDiscordWebhookTest = async (e: React.FormEvent, useSaved = false) => {
    e.preventDefault();
    if (!activeServer) return;
    if (activeServer.id < 0) {
      const msg = 'Sample Mode servers cannot dispatch Discord webhooks.';
      setFeedback(msg);
      pushToast(msg, 'info');
      return;
    }
    if (!useSaved && !srvWebhookUrl.trim()) {
      setFeedback('Enter a Discord Webhook URL or use your saved connected webhook.');
      return;
    }
    setFeedback(null);
    const res = await apiFetch('/api/integrations/discord/webhook', {
      method: 'POST',
      body: JSON.stringify({
        webhookUrl: useSaved ? undefined : srvWebhookUrl.trim(),
        useSavedWebhook: useSaved,
        serverId: activeServer.id,
        title: `${activeServer.name} — Server OS Connected`,
        description: `Status: ${activeServer.availability} · Framework: ${activeServer.framework} · Public page: /status/${activeServer.slug}`,
      }),
    });
    const parsed = await safeReadJson<{ error?: string }>(res);
    const json = parsed.data || {};
    if (!res.ok) {
      setFeedback(parsed.error || json.error || 'Failed to dispatch Discord webhook.');
      return;
    }
    setSrvWebhookUrl('');
    setFeedback('Discord webhook verified and test embed delivered.');
    await onRefresh();
  };

  const downloadFile = (filename: string, contents: string) => {
    const blob = new Blob([contents], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white flex items-center gap-2.5">
            <Server className="w-6 h-6 text-blue-500" />
            <span>Server OS & Multi-Server Console</span>
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            Transparent component health, resource registry, customizable public status pages, organization teams, and FiveM /sqreport integration.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 min-w-0">
          <select
            aria-label="Select active server"
            value={activeServer?.id || ''}
            onChange={(e) => {
              setSelectedServerId(Number(e.target.value));
              setLuaBundle(null);
              setLiveConnStatus(null);
              setFeedback(null);
            }}
            className="min-w-0 max-w-full flex-1 sm:flex-initial rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] px-3 py-2 text-xs font-medium"
          >
            {data.servers.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
          <button
            onClick={() => setTab('create')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>New Server</span>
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

      {quotaLimitError && (() => {
        const recommended =
          PLAN_CATALOG.filter(
            (p) => (p.quotas as unknown as Record<string, number>)[quotaLimitError.metric] > quotaLimitError.limit
          ).sort((a, b) => a.monthlyPriceMinor - b.monthlyPriceMinor)[0] ||
          PLAN_CATALOG.find((p) => p.planId === 'server') ||
          PLAN_CATALOG[PLAN_CATALOG.length - 1];
        return (
          <QuotaLimitNotice
            metricLabel={quotaLimitError.metric === 'servers' ? 'Servers' : quotaLimitError.metric}
            used={quotaLimitError.used}
            limit={quotaLimitError.limit}
            recommendedPlanId={recommended.planId}
            recommendedPlanName={recommended.name}
            recommendedPlanPrice={formatMinorUsd(recommended.monthlyPriceMinor)}
            workspaceType={quotaLimitError.workspaceType || 'server'}
            workspaceId={quotaLimitError.workspaceId}
          />
        );
      })()}

      {/* Sub Tabs */}
      <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-200/70 dark:bg-[#111827] border border-slate-200 dark:border-slate-800 w-fit max-w-full overflow-x-auto">
        {(
          [
            { id: 'health', label: 'Health & Diagnostics' },
            { id: 'registry', label: 'Resource Registry' },
            { id: 'status_page', label: 'Public Status Page' },
            { id: 'fivem_resource', label: 'FiveM /sqreport Resource' },
            { id: 'organizations', label: 'Organization & Team' },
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

      {/* Create Server Form */}
      {tab === 'create' && (
        <form
          onSubmit={handleCreateServer}
          className="max-w-2xl rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 space-y-4"
        >
          <div>
            <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
              Add FiveM Server &amp; Generate Private API Key
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Creates a unique server profile, SHA-256 hashed API credential, and downloadable <span className="font-mono">sidequest.zip</span> resource package.
            </p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs text-slate-500 mb-1">Server Name</label>
              <input
                type="text"
                required
                value={srvName}
                onChange={(e) => setSrvName(e.target.value)}
                placeholder="e.g. Oasis Roleplay"
                className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-500 mb-1">Organization Name (Optional)</label>
              <input
                type="text"
                value={orgName}
                onChange={(e) => setOrgName(e.target.value)}
                placeholder="e.g. Oasis Gaming Network"
                className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-sm"
              />
            </div>
          </div>
          <textarea
            rows={3}
            value={srvDesc}
            onChange={(e) => setSrvDesc(e.target.value)}
            placeholder="Server overview, roleplay rules, and technical stack..."
            className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-sm"
          />
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <select
              aria-label="New server framework"
              value={srvFramework}
              onChange={(e) => setSrvFramework(e.target.value)}
              className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-2.5 py-2 text-xs"
            >
              <option value="Qbox">Qbox</option>
              <option value="QBCore">QBCore</option>
              <option value="ESX">ESX</option>
              <option value="Standalone">Standalone</option>
            </select>
            <select
              aria-label="New server language"
              value={srvLang}
              onChange={(e) => setSrvLang(e.target.value)}
              className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-2.5 py-2 text-xs"
            >
              <option value="Arabic">Arabic</option>
              <option value="English">English</option>
              <option value="Bilingual">Arabic / English</option>
            </select>
            <input
              type="text"
              value={srvRegion}
              onChange={(e) => setSrvRegion(e.target.value)}
              placeholder="Region"
              className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-2.5 py-2 text-xs"
            />
            <input
              type="text"
              value={srvCmd}
              onChange={(e) => setSrvCmd(e.target.value)}
              placeholder="/sqreport"
              className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-2.5 py-2 text-xs font-mono"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setTab('health')}
              className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={creatingServer}
              className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-medium"
            >
              {creatingServer ? 'Creating...' : 'Create Server Workspace'}
            </button>
          </div>
        </form>
      )}

      {!activeServer && tab !== 'create' && tab !== 'organizations' && (() => {
        const emptyCopy =
          tab === 'registry'
            ? {
                title: 'Resource Registry & server.cfg Auditor Await a Server',
                body: 'Register a FiveM server to audit server.cfg load order, track resource SemVer versions, and cross-reference Compatibility Lab advisories.',
              }
            : tab === 'status_page'
            ? {
                title: 'Public Server Status Page Needs a Workspace',
                body: 'Create your FiveM server profile to customize public maintenance notices, Discord webhook alerts, and /status/<slug> uptime pages.',
              }
            : tab === 'fivem_resource'
            ? {
                title: 'FiveM /sqreport Resource Generator',
                body: 'Create a server workspace to issue SHA-256 hashed x-sidequest-key credentials, inspect CfxLua files, and download sidequest.zip.',
              }
            : {
                title: 'No FiveM Servers Registered Yet',
                body: 'Create your Server OS workspace to generate a private x-sidequest-key, download the sidequest Lua resource, connect Discord webhooks, and publish a public status page.',
              };

        return (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-8 text-center space-y-3">
            <Server className="w-8 h-8 text-blue-500 mx-auto" />
            <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
              {emptyCopy.title}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
              {emptyCopy.body}
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              {data.currentUser ? (
                <button
                  type="button"
                  onClick={() => setTab('create')}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Create Server Workspace</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => openAuthModal('register')}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium"
                >
                  <span>Register as Server Owner</span>
                </button>
              )}
              {onEnableDemoMode && (
                <button
                  type="button"
                  onClick={onEnableDemoMode}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-amber-500/40 text-amber-600 dark:text-amber-300 hover:bg-amber-500/10 text-xs font-medium"
                >
                  <span>Preview Sample Mode</span>
                </button>
              )}
            </div>
          </div>
        );
      })()}

      {/* TAB: Health & Diagnostics (Explicit Component Breakdown) */}
      {tab === 'health' && activeServer && (
        <div className="space-y-6">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-5 border-b border-slate-200 dark:border-slate-800">
              <div>
                <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                  {activeServer.name}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 font-mono">
                  {activeServer.framework} · Artifact {activeServer.artifactVersion} · {activeServer.region} · {activeServer.language}
                </p>
                {(() => {
                  const srvOwner = data.users.find((u) => u.id === activeServer.ownerId);
                  const linkedHosting = data.managedClients.find((mc) => mc.serverId === activeServer.id);
                  return (
                    <div className="flex flex-wrap items-center gap-3 mt-1.5 text-[11px] font-mono text-slate-500">
                      {srvOwner && (
                        <span className="inline-flex items-center gap-1.5">
                          <span>Owner:</span>
                          <button
                            type="button"
                            onClick={() => onOpenUserProfile?.(srvOwner.id)}
                            className="text-slate-700 dark:text-slate-300 hover:text-blue-500 font-semibold"
                          >
                            {srvOwner.displayName} (@{srvOwner.handle})
                          </button>
                          {srvOwner.playerPassPublic && (
                            <a
                              href={`/pass/${srvOwner.playerPassSlug}`}
                              target="_blank"
                              rel="noreferrer"
                              className="text-blue-500 hover:underline"
                            >
                              /pass/{srvOwner.playerPassSlug}
                            </a>
                          )}
                        </span>
                      )}
                      {linkedHosting && (
                        <button
                          type="button"
                          onClick={() => onNavigate?.('workspace')}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 hover:underline"
                        >
                          <span>
                            Managed Host: {linkedHosting.planName} ({linkedHosting.healthStatus || linkedHosting.status})
                          </span>
                        </button>
                      )}
                    </div>
                  );
                })()}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {activeServer.cfxCode && (
                  <a
                    href={`https://cfx.re/join/${activeServer.cfxCode}`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium whitespace-nowrap shrink-0"
                  >
                    <span>Quick-Join ({activeServer.cfxCode})</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                )}
                <button
                  type="button"
                  onClick={() => onReportForServer(activeServer.id)}
                  className="px-3 py-1.5 rounded-lg border border-blue-500/40 text-blue-500 hover:bg-blue-500/10 text-xs font-medium whitespace-nowrap shrink-0"
                >
                  Report Issue
                </button>
                <span className="text-xs text-slate-500">Availability:</span>
                <select
                  aria-label="Server availability status"
                  disabled={!canManageActiveServer}
                  value={activeServer.availability}
                  onChange={(e) => handlePatchServer({ availability: e.target.value }, 'Server availability updated.')}
                  className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17] px-3 py-1.5 text-xs font-medium disabled:opacity-50"
                >
                  <option value="operational">Operational</option>
                  <option value="degraded">Degraded</option>
                  <option value="maintenance">Maintenance</option>
                  <option value="offline">Offline</option>
                </select>
                {canManageActiveServer && (
                  <button
                    type="button"
                    onClick={() =>
                      handlePatchServer(
                        { monitoringConnected: !activeServer.monitoringConnected },
                        'Monitoring opt-in updated.'
                      )
                    }
                    className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium"
                  >
                    {activeServer.monitoringConnected ? 'Disconnect Monitoring' : 'Opt-In Monitoring'}
                  </button>
                )}
                {isActiveServerOwner && (
                  confirmDeleteServerId === activeServer.id ? (
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={deletingServer}
                        onClick={() => handleDeleteServer(activeServer.id, activeServer.name)}
                        className="px-2.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-medium disabled:opacity-50"
                      >
                        {deletingServer ? 'Deleting...' : 'Confirm Delete'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteServerId(null)}
                        className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteServerId(activeServer.id)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-rose-500/40 text-rose-500 hover:bg-rose-500/10 text-xs font-medium"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Delete Server</span>
                    </button>
                  )
                )}
              </div>
            </div>

            {/* Explicit 7-Component Health Breakdown (No opaque score!) */}
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-4 pt-5">
              <div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">Connectivity</p>
                <p className="mt-1 text-sm font-mono font-semibold text-slate-900 dark:text-white">
                  {activeServer.availability} ({activeServer.networkLatencyMs}ms)
                </p>
              </div>
              <div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">CPU / Memory</p>
                <p className="mt-1 text-sm font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
                  {activeServer.cpuUsage}% / {activeServer.memoryUsage}%
                </p>
              </div>
              <div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">Disk Usage</p>
                <p className="mt-1 text-sm font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
                  {activeServer.diskUsage}%
                </p>
              </div>
              <div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">Current Incidents</p>
                <p className="mt-1 text-sm font-mono font-semibold tabular-nums text-amber-500">
                  {openServerIssues.length} open
                </p>
              </div>
              <div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">Resource Warnings</p>
                <p className="mt-1 text-sm font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
                  {serverRegs.filter((r) => r.status !== 'active').length} warnings
                </p>
              </div>
              <div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">Backup Status</p>
                <p className="mt-1 text-sm font-mono font-semibold text-emerald-500">
                  {activeServer.backupStatus.replace(/_/g, ' ')}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">Monitoring</p>
                <p className="mt-1 text-sm font-mono font-semibold text-slate-900 dark:text-white">
                  {activeServer.monitoringConnected ? 'Opted-In' : 'Disconnected'}
                </p>
              </div>
            </div>
          </div>

          <GroupedBarChart
            title="Multi-Server Resource & Latency Comparison"
            subtitle="CPU, memory, and disk utilization across tracked FiveM servers"
            rows={buildServerResourceComparisonRows(data.servers)}
            maxScale={100}
          />

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5">
            <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white mb-3 flex items-center gap-2">
              <Activity className="w-4 h-4 text-blue-500" />
              <span>Diagnostic Disclosure & Last Report</span>
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Uptime: <strong className="font-mono">{activeServer.uptimePercent}%</strong> · Last diagnostic timestamp:{' '}
              <span className="font-mono">
                {activeServer.lastDiagnosticAt
                  ? new Date(activeServer.lastDiagnosticAt).toLocaleString()
                  : 'No diagnostic pushed yet'}
              </span>
              . All operational metrics require explicit server-owner opt-in.
            </p>
          </div>
        </div>
      )}

      {/* TAB: Resource Registry */}
      {tab === 'registry' && activeServer && (
        <div className="space-y-4">
          {stackAdvisory && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                    <ShieldAlert className="w-4 h-4 text-blue-500" />
                    <span>Server Stack Compatibility Advisory Matrix</span>
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Cross-references {activeServer.name}&apos;s registered resources against Developer Workbench releases, {activeServer.framework} Compat Lab runs, and open FIXLOOP issues.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-3 font-mono text-xs tabular-nums shrink-0">
                  <span className="text-blue-600 dark:text-blue-400 font-bold">
                    Stack Score {stackAdvisory.healthScore}%
                  </span>
                  <span aria-hidden="true" className="text-slate-400">·</span>
                  <span className="text-emerald-600 dark:text-emerald-400">{stackAdvisory.healthyCount} Healthy</span>
                  <span className="text-amber-600 dark:text-amber-400">{stackAdvisory.warningCount} Warnings</span>
                  <span className="text-rose-600 dark:text-rose-400">{stackAdvisory.criticalCount} Critical</span>
                </div>
              </div>
            </div>
          )}

          {canManageActiveServer ? (
            <form
              onSubmit={handleAddServerResource}
              noValidate
              className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 flex flex-col sm:flex-row gap-3"
            >
              <input
                type="text"
                value={regResName}
                onChange={(e) => setRegResName(e.target.value)}
                placeholder="Resource folder name (e.g. cw-inventory-grid)"
                className="flex-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-xs font-mono"
              />
              <input
                type="text"
                value={regResVer}
                onChange={(e) => setRegResVer(e.target.value)}
                placeholder="e.g. 2.4.1"
                className="w-full sm:w-36 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-xs font-mono"
              />
              <input
                type="text"
                value={regSource}
                onChange={(e) => setRegSource(e.target.value)}
                placeholder="Install source"
                className="w-full sm:w-40 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-xs"
              />
              <button
                type="submit"
                disabled={addingResource}
                className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-medium whitespace-nowrap shrink-0"
              >
                {addingResource ? 'Saving...' : 'Register Resource'}
              </button>
            </form>
          ) : (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] px-4 py-3 text-xs text-slate-500">
              Viewing registered stack for <strong className="text-slate-900 dark:text-white">{activeServer.name}</strong> in read-only mode. Only the server owner or organization team can modify server resources.
            </div>
          )}

          {/* server.cfg Load-Order & Secret Auditor + 1-Click Batch Import */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-3 text-xs">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                  <FileSearch className="w-4 h-4 text-blue-500" />
                  <span>{t(locale, 'server_cfg_auditor')}</span>
                </h3>
                <p className="text-slate-500 dark:text-slate-400 mt-0.5">
                  Paste <span className="font-mono">ensure</span> / <span className="font-mono">start</span> lines from <span className="font-mono">server.cfg</span> to verify oxmysql/ox_lib/framework load order, scrub secrets locally, and batch-import resources.
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={!cfgInput.trim()}
                  onClick={handleAuditServerCfg}
                  className="px-3.5 py-2 rounded-lg border border-blue-500/40 text-blue-600 dark:text-blue-400 hover:bg-blue-500/10 font-medium disabled:opacity-40 whitespace-nowrap"
                >
                  Audit server.cfg
                </button>
                {canManageActiveServer && cfgAudit && cfgAudit.resources.length > 0 && (
                  <button
                    type="button"
                    disabled={importingCfg}
                    onClick={handleBatchImportFromCfg}
                    className="px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-medium disabled:opacity-50 whitespace-nowrap"
                  >
                    {importingCfg ? 'Importing...' : `Import ${cfgAudit.resources.length} Resources`}
                  </button>
                )}
              </div>
            </div>

            <textarea
              rows={4}
              value={cfgInput}
              onChange={(e) => setCfgInput(e.target.value)}
              placeholder={`onesync on\nensure oxmysql\nensure ox_lib\nensure qbx_core\nensure ox_inventory\nensure sidequest`}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 font-mono text-xs"
            />

            {cfgAudit && (
              <div className="space-y-3 pt-2 border-t border-slate-200 dark:border-slate-800">
                <div className="flex flex-wrap items-center gap-4 font-mono text-[11px] text-slate-600 dark:text-slate-300">
                  <span>Detected: {cfgAudit.resources.length} ensured</span>
                  {cfgAudit.onesync && <span>OneSync: {cfgAudit.onesync}</span>}
                  {cfgAudit.gameBuild && <span>Build: {cfgAudit.gameBuild}</span>}
                  {cfgAudit.maxClients && <span>Slots: {cfgAudit.maxClients}</span>}
                  <span>Catalog matches: {cfgAudit.resources.filter((r) => r.matchedResourceId).length}</span>
                </div>

                {cfgAudit.warnings.length > 0 && (
                  <div className="space-y-1.5">
                    {cfgAudit.warnings.map((w, idx) => (
                      <div
                        key={`${w.code}-${idx}`}
                        className={`p-2.5 rounded-lg border text-xs ${
                          w.severity === 'critical'
                            ? 'border-rose-500/30 bg-rose-500/10 text-rose-600 dark:text-rose-300'
                            : w.severity === 'warning'
                            ? 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                            : 'border-blue-500/30 bg-blue-500/10 text-blue-600 dark:text-blue-300'
                        }`}
                      >
                        <strong className="font-mono me-1.5">[{w.code}]</strong>
                        <span>{w.message}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-x-auto">
            <table className="w-full text-start text-xs">
              <thead className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0E1420] text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="px-4 py-3 text-start font-medium">Resource Name</th>
                  <th className="px-4 py-3 text-start font-medium">Declared Version</th>
                  <th className="px-4 py-3 text-start font-medium">Framework</th>
                  <th className="px-4 py-3 text-start font-medium">Stack Advisory & Compat</th>
                  <th className="px-4 py-3 text-start font-medium">State</th>
                  <th className="px-4 py-3 text-end font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {serverRegs.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-6 text-center text-xs text-slate-500">
                      No server resources registered yet. Add your first resource above.
                    </td>
                  </tr>
                ) : (
                serverRegs.map((reg) => {
                  const adv = stackAdvisory?.rows.find((r) => r.serverResourceId === reg.id);
                  const matchedPkgRel = adv?.linkedResourceId
                    ? data.releases.find((rel) => rel.resourceId === adv.linkedResourceId && rel.hasPackage)
                    : undefined;
                  const advTextClass =
                    adv?.advisoryLevel === 'healthy'
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : adv?.advisoryLevel === 'warning'
                      ? 'text-amber-600 dark:text-amber-400'
                      : adv?.advisoryLevel === 'critical'
                      ? 'text-rose-600 dark:text-rose-400'
                      : 'text-slate-500 dark:text-slate-400';
                  return (
                    <tr key={reg.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/30">
                      <td className="px-4 py-3 font-mono font-medium text-slate-900 dark:text-white">
                        <div className="flex items-center gap-2">
                          <Package className="w-3.5 h-3.5 text-blue-500 shrink-0" />
                          <span>{reg.resourceName}</span>
                        </div>
                      </td>
                      <td className="px-4 py-3 font-mono tabular-nums">
                        <span>{reg.declaredVersion}</span>
                        {adv?.versionOutdated && adv.latestVersion && (
                          <span className="ms-1.5 text-[10px] text-amber-600 dark:text-amber-400">(latest v{adv.latestVersion})</span>
                        )}
                      </td>
                      <td className="px-4 py-3">{reg.framework}</td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className={`text-xs font-mono font-semibold ${advTextClass}`}>
                            {adv?.latestCompatStatus || 'Untested'}
                          </span>
                          <span className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                            · {adv?.summary || reg.installSource}
                          </span>
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <select
                          aria-label={`Status for ${reg.resourceName}`}
                          disabled={!canManageActiveServer}
                          value={reg.status}
                          onChange={(e) =>
                            handlePatchServer(
                              {
                                action: 'update_resource',
                                serverResourceId: reg.id,
                                status: e.target.value,
                              },
                              `${reg.resourceName} marked ${e.target.value}.`
                            )
                          }
                          className="rounded border border-slate-200 dark:border-slate-700 bg-transparent px-2 py-1 text-xs disabled:opacity-50"
                        >
                          <option value="active">active</option>
                          <option value="warning">warning</option>
                          <option value="outdated">outdated</option>
                        </select>
                      </td>
                      <td className="px-4 py-3 text-end">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          {matchedPkgRel && (
                            <a
                              href={`/api/resources/download/${matchedPkgRel.id}`}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded border border-emerald-500/40 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/10 text-[11px] font-mono"
                              title={`Download v${matchedPkgRel.version} ZIP`}
                            >
                              <Download className="w-3 h-3" />
                              <span>v{matchedPkgRel.version}</span>
                            </a>
                          )}
                          {canManageActiveServer ? (
                            <button
                              type="button"
                              onClick={() =>
                                handlePatchServer(
                                  { action: 'remove_resource', serverResourceId: reg.id },
                                  `Removed ${reg.resourceName}.`
                                )
                              }
                              className="p-1.5 text-slate-400 hover:text-rose-500"
                              aria-label={`Remove ${reg.resourceName} from server registry`}
                              title="Remove from server registry"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          ) : (
                            !matchedPkgRel && <span className="text-[11px] font-mono text-slate-400">—</span>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
                )}
              </tbody>
            </table>
          </div>

          {(() => {
            const latestHb = (data.fivemHeartbeats || []).find((h) => h.serverId === activeServer.id) || null;
            const hbMeta = (latestHb?.metadata || {}) as {
              installedResources?: { name?: string; state?: string; version?: string }[];
              totalResourceCount?: number;
            };
            const detected = Array.isArray(hbMeta.installedResources) ? hbMeta.installedResources : [];
            return (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                      <Terminal className="w-4 h-4 text-emerald-500" />
                      <span>FXServer Connector Runtime Inventory (Read-Only Telemetry)</span>
                    </h3>
                    <p className="text-slate-500 dark:text-slate-400 mt-0.5">
                      Live resources reported directly by the <span className="font-mono">sidequest</span> FXServer connector — kept separate from your manually declared stack table above.
                    </p>
                  </div>
                  {latestHb && (
                    <span className="font-mono text-[11px] text-slate-500">
                      Last report: {new Date(latestHb.receivedAt).toLocaleString()}
                      {typeof hbMeta.totalResourceCount === 'number' ? ` · ${hbMeta.totalResourceCount} total` : ''}
                    </span>
                  )}
                </div>
                {detected.length === 0 ? (
                  <p className="text-slate-500">
                    No runtime resource inventory received yet. Install and start the <span className="font-mono">sidequest</span> FXServer connector to populate live resource states.
                  </p>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                    {detected.map((item, idx) => {
                      const resName = String(item.name || '').trim();
                      const catalogMatch = data.resources.find(
                        (r) => r.name.toLowerCase() === resName.toLowerCase()
                      );
                      return (
                        <div
                          key={`${resName}-${idx}`}
                          className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] flex items-center justify-between gap-2 font-mono text-[11px]"
                        >
                          <div className="min-w-0">
                            <p className="font-semibold text-slate-900 dark:text-white truncate">{resName}</p>
                            <p className="text-slate-500 truncate">
                              {item.version ? `v${item.version}` : 'unversioned'}
                              {catalogMatch ? ` · Catalog v${catalogMatch.currentVersion}` : ''}
                            </p>
                          </div>
                          <span
                            className={`shrink-0 ${
                              item.state === 'started'
                                ? 'text-emerald-500'
                                : item.state === 'stopped' || item.state === 'missing'
                                ? 'text-rose-500'
                                : 'text-amber-500'
                            }`}
                          >
                            {item.state || 'unknown'}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })()}
        </div>
      )}

      {/* TAB: Public Server Status Page */}
      {tab === 'status_page' && activeServer && (
        <div className="space-y-4">
          <StatusPageEditor
            key={activeServer.id}
            server={activeServer}
            serverIssues={serverIssues}
            canManage={canManageActiveServer}
            onSave={(payload) => handlePatchServer(payload, 'Public status page configuration saved.')}
            onReportForServer={onReportForServer}
          />
          {canManageActiveServer && (
            <form
              onSubmit={(e) => handleSendDiscordWebhookTest(e, false)}
              className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                  <Webhook className="w-3.5 h-3.5 text-blue-500" />
                  <span>Dispatch Status Alert to Discord Webhook</span>
                </p>
                {discordWebhookIntg?.status === 'connected' && (
                  <span className="text-[11px] font-mono text-emerald-500">
                    Saved Webhook: {discordWebhookIntg.config?.target || 'Connected'}
                  </span>
                )}
              </div>
              {discordOAuthIntg?.config?.boundGuildName && (
                <p className="text-[11px] font-mono text-indigo-600 dark:text-indigo-400">
                  Bound Discord Guild: {discordOAuthIntg.config.boundGuildName} ({discordOAuthIntg.config.boundGuildId})
                </p>
              )}
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="url"
                  value={srvWebhookUrl}
                  onChange={(e) => setSrvWebhookUrl(e.target.value)}
                  placeholder={
                    discordWebhookIntg?.status === 'connected'
                      ? 'Enter new Discord webhook URL to replace, or click Test Saved Webhook'
                      : 'https://discord.com/api/webhooks/...'
                  }
                  className="flex-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-xs font-mono"
                />
                {discordWebhookIntg?.status === 'connected' && (
                  <button
                    type="button"
                    onClick={(e) => handleSendDiscordWebhookTest(e, true)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-emerald-500/40 text-emerald-500 hover:bg-emerald-500/10 text-xs font-medium whitespace-nowrap shrink-0"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>Test Saved Webhook</span>
                  </button>
                )}
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium whitespace-nowrap shrink-0"
                >
                  Verify & Send Webhook
                </button>
              </div>
            </form>
          )}
        </div>
      )}

      {/* TAB: FiveM /sqreport Lua Resource & Server Owner Hub */}
      {tab === 'fivem_resource' && activeServer && (() => {
        const serverKeys = (data.fivemServerKeys || []).filter((k) => k.serverId === activeServer.id);
        const serverHeartbeats = (data.fivemHeartbeats || []).filter((h) => h.serverId === activeServer.id);
        const currentOneTimeKey =
          oneTimeKey && oneTimeKey.serverId === activeServer.id ? oneTimeKey.key : null;
        const origin = typeof window !== 'undefined' ? window.location.origin : 'https://YOUR_SIDEQUEST_HOST';
        const cfgSnippet = `# SIDEQUEST NETWORK FiveM Configuration (Server #${activeServer.id}: ${activeServer.slug})\nset sidequest_server_id ${activeServer.id}\nset sidequest_endpoint "${origin}/api/integrations/fivem"\nset sidequest_ingest_key "${currentOneTimeKey || 'PASTE_YOUR_ONE_TIME_SIDEQUEST_API_KEY_HERE'}"\nensure sidequest`;

        const latestServerHb = serverHeartbeats[0] || null;
        const activeKeyCount = serverKeys.filter((k) => k.status === 'active').length;
        const hbAgeMs = latestServerHb?.receivedAt && nowMs > 0
          ? nowMs - new Date(latestServerHb.receivedAt).getTime()
          : Number.POSITIVE_INFINITY;
        const isHeartbeatFresh = Boolean(
          latestServerHb &&
            ['connected', 'healthy', 'operational'].includes(latestServerHb.status) &&
            (nowMs === 0 || hbAgeMs < 300_000)
        );
        const isHeartbeatStale = Boolean(latestServerHb && nowMs > 0 && hbAgeMs >= 300_000);
        const isFiveMConnected = activeKeyCount > 0 && isHeartbeatFresh;
        const lastHeartbeatDisplay = latestServerHb?.receivedAt
          ? new Date(latestServerHb.receivedAt).toLocaleString()
          : activeServer.lastDiagnosticAt
          ? new Date(activeServer.lastDiagnosticAt).toLocaleString()
          : 'Never — awaiting real FXServer heartbeat';

        return (
          <div className="space-y-4">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 space-y-5">
              <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
                <div>
                  <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                    <Terminal className="w-4 h-4 text-blue-500" />
                    <span>sidequest FiveM Resource — {activeServer.name} (ID #{activeServer.id})</span>
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                    Official CfxLua resource with server-only API keys, optional ESX/QBCore adapters, non-blocking heartbeats, and the in-game <span className="font-mono">{activeServer.reportCommand}</span> NUI modal.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {canManageActiveServer && (
                    <>
                      <button
                        type="button"
                        onClick={handleTestLiveConnection}
                        disabled={testingLiveConn}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-blue-500/40 text-blue-500 hover:bg-blue-500/10 text-xs font-medium whitespace-nowrap disabled:opacity-50"
                      >
                        <Shield className="w-3.5 h-3.5" />
                        <span>{testingLiveConn ? 'Checking...' : 'Test Connection'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={handleTestHeartbeat}
                        disabled={testingHeartbeat}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-emerald-500/40 text-emerald-500 hover:bg-emerald-500/10 text-xs font-medium whitespace-nowrap disabled:opacity-50"
                      >
                        <Activity className="w-3.5 h-3.5" />
                        <span>{testingHeartbeat ? 'Sending...' : 'Push Owner Diagnostic Ping'}</span>
                      </button>
                    </>
                  )}
                  {activeServer.id < 0 ? (
                    <button
                      type="button"
                      onClick={() => {
                        const msg =
                          'Sample Mode servers have no live FiveM resource bundle. Exit Sample Mode to download generic sidequest-fivem.zip or create a live server.';
                        setFeedback(msg);
                        pushToast(msg, 'info');
                      }}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium whitespace-nowrap"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Download sidequest-{activeServer.slug}.zip</span>
                    </button>
                  ) : (
                    <a
                      href={`/api/integrations/fivem/download?serverId=${activeServer.id}`}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium whitespace-nowrap"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Download sidequest-{activeServer.slug}.zip</span>
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={handleLoadLuaBundle}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium whitespace-nowrap"
                  >
                    <span>{luaBundle ? 'Refresh File Preview' : 'Inspect Source Files'}</span>
                  </button>
                </div>
              </div>

              {/* Standardized Connection Status & Last Sync Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] flex items-center justify-between gap-2">
                  <span className="text-slate-500">FXServer Status</span>
                  <span className={`font-mono font-semibold uppercase ${isFiveMConnected ? 'text-emerald-500' : activeKeyCount > 0 ? 'text-amber-500' : 'text-slate-500'}`}>
                    {isFiveMConnected
                      ? 'Connected'
                      : activeKeyCount > 0 && isHeartbeatStale
                      ? 'Stale Heartbeat (>5m)'
                      : activeKeyCount > 0
                      ? 'Pending Heartbeat'
                      : 'Disconnected / No Key'}
                  </span>
                </div>
                <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] flex items-center justify-between gap-2">
                  <span className="text-slate-500">Active Ingest Keys</span>
                  <span className="font-mono font-semibold text-slate-900 dark:text-white">{activeKeyCount} active</span>
                </div>
                <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] flex items-center justify-between gap-2">
                  <span className="text-slate-500">Last Heartbeat</span>
                  <span className="font-mono text-[11px] text-slate-700 dark:text-slate-300 truncate">{lastHeartbeatDisplay}</span>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4">
                <RestartReadinessCard key={activeServer.id} serverId={activeServer.id} />
                <SquadPassCreatorCard
                  serverId={activeServer.id}
                  serverName={activeServer.name}
                  publicStatusEnabled={Boolean(activeServer.publicStatusEnabled)}
                  isDemoData={Boolean(activeServer.isDemoData)}
                />
              </div>

              {liveConnStatus && (
                <div
                  className={`p-3.5 rounded-lg border text-xs flex items-center justify-between gap-2 ${
                    liveConnStatus.ok
                      ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-300'
                      : 'border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-300'
                  }`}
                >
                  <span>
                    <strong className="font-mono uppercase me-2">[{liveConnStatus.state}]</strong>
                    {liveConnStatus.message}
                  </span>
                </div>
              )}

              {currentOneTimeKey && (
                <div className="p-4 rounded-xl border border-emerald-500/40 bg-emerald-500/10 space-y-2 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-semibold text-emerald-600 dark:text-emerald-300 flex items-center gap-1.5">
                      <KeyRound className="w-4 h-4" />
                      <span>One-Time Server API Key Generated for {oneTimeKey?.serverName}</span>
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        void copyTextToClipboard(currentOneTimeKey).then((ok) => {
                          if (ok) {
                            setCopiedIngestKey(true);
                            setTimeout(() => setCopiedIngestKey(false), 1800);
                          } else {
                            pushToast('Unable to copy secret key automatically — select and copy manually.', 'error');
                          }
                        });
                      }}
                      className="inline-flex items-center gap-1 px-3 py-1 rounded bg-emerald-600 text-white font-medium"
                    >
                      {copiedIngestKey ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{copiedIngestKey ? 'Copied!' : 'Copy Secret Key'}</span>
                    </button>
                  </div>
                  <p className="font-mono text-slate-900 dark:text-white break-all bg-white/80 dark:bg-[#0B0F17] p-2.5 rounded border border-emerald-500/30">
                    {currentOneTimeKey}
                  </p>
                  <p className="text-[11px] text-emerald-700 dark:text-emerald-300">
                    Store this in your FXServer <span className="font-mono">server.cfg</span> now. SIDEQUEST only stores its SHA-256 hash and will not display this full secret again.
                  </p>
                </div>
              )}

              {/* API Keys & Rotation Table */}
              <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] space-y-3 text-xs">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <p className="font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                      <KeyRound className="w-3.5 h-3.5 text-blue-500" />
                      <span>Hashed Server API Keys (x-sidequest-key)</span>
                    </p>
                    <p className="font-mono text-[11px] text-slate-500 mt-0.5">
                      Active prefix: {activeServer.ingestKey || 'None — rotate to generate a new SHA-256 hashed key'}
                    </p>
                  </div>
                  {isActiveServerOwner && (
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          handlePatchServer(
                            { action: 'regenerate_ingest_key', label: 'Rotated Server Key' },
                            'Generated new SHA-256 hashed API key. Copy it from the green banner above.'
                          )
                        }
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-amber-500/40 text-amber-500 hover:bg-amber-500/10 font-medium"
                      >
                        <RefreshCw className="w-3 h-3" />
                        <span>Rotate API Key</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          handlePatchServer({ action: 'revoke_ingest_key' }, 'All active API keys for this server were revoked.')
                        }
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-rose-500/40 text-rose-500 hover:bg-rose-500/10 font-medium"
                      >
                        <span>Disconnect &amp; Revoke All</span>
                      </button>
                    </div>
                  )}
                </div>

                {serverKeys.length > 0 && (
                  <div className="divide-y divide-slate-200 dark:divide-slate-800 pt-1">
                    {serverKeys.map((k) => (
                      <div key={k.id} className="py-2 flex flex-wrap items-center justify-between gap-2 font-mono text-[11px]">
                        <div className="flex items-center gap-2">
                          <span className="text-slate-900 dark:text-white font-semibold">{k.keyPrefix}...</span>
                          <span className="text-slate-500">{k.label}</span>
                          <span className={k.status === 'active' ? 'text-emerald-500' : 'text-rose-500'}>
                            · {k.status}
                          </span>
                        </div>
                        <div className="flex items-center gap-3 text-slate-500">
                          <span>
                            {k.lastUsedAt
                              ? `Last used ${new Date(k.lastUsedAt).toLocaleString()}`
                              : `Created ${new Date(k.createdAt).toLocaleDateString()}`}
                          </span>
                          {isActiveServerOwner && k.status === 'active' && (
                            <button
                              type="button"
                              onClick={() =>
                                handlePatchServer(
                                  { action: 'revoke_ingest_key', keyId: k.id },
                                  `Revoked key ${k.keyPrefix}...`
                                )
                              }
                              className="text-rose-500 hover:underline"
                            >
                              Revoke
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Exact server.cfg Configuration & Installation Steps */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
                <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-950 text-slate-200 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-blue-400 font-semibold">server.cfg Configuration</span>
                    <button
                      type="button"
                      onClick={() => {
                        void copyTextToClipboard(cfgSnippet).then((ok) => {
                          if (ok) {
                            setCopiedCfg(true);
                            setTimeout(() => setCopiedCfg(false), 1800);
                          } else {
                            pushToast('Unable to copy server.cfg snippet automatically.', 'error');
                          }
                        });
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-700 text-[11px] hover:bg-slate-800"
                    >
                      {copiedCfg ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                      <span>{copiedCfg ? 'Copied' : 'Copy server.cfg'}</span>
                    </button>
                  </div>
                  <pre className="font-mono text-[11px] text-slate-300 overflow-x-auto whitespace-pre-wrap">
                    {cfgSnippet}
                  </pre>
                </div>

                <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] space-y-2">
                  <p className="font-semibold text-slate-900 dark:text-white">
                    FXServer Installation Checklist (Server ID #{activeServer.id})
                  </p>
                  <ol className="list-decimal list-inside space-y-1 text-slate-600 dark:text-slate-300">
                    <li>Download <span className="font-mono">sidequest-{activeServer.slug}.zip</span> above and extract the <span className="font-mono">sidequest/</span> folder into <span className="font-mono">resources/[standalone]/sidequest</span>.</li>
                    <li>Paste the <span className="font-mono">server.cfg</span> snippet on the left into your FXServer config (convars keep secrets strictly server-side).</li>
                    <li>Execute <span className="font-mono">refresh</span> and <span className="font-mono">ensure sidequest</span> in your server console.</li>
                    <li>Click <strong>Test Connection</strong> above to verify real FXServer heartbeats reach <span className="font-mono">/api/integrations/fivem</span>.</li>
                    <li>Players type <span className="font-mono">{activeServer.reportCommand}</span> in-game to submit categorized reports and copy tracking links.</li>
                  </ol>
                </div>
              </div>

              {/* Prerequisites & Troubleshooting */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
                <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] space-y-1.5">
                  <p className="font-semibold text-slate-900 dark:text-white">Prerequisites</p>
                  <ul className="list-disc list-inside space-y-1 text-slate-600 dark:text-slate-400">
                    <li>FiveM FXServer artifact 5848+ with CfxLua resource support and outbound HTTPS enabled.</li>
                    <li>Extracted folder must be named <span className="font-mono">sidequest</span> (matching <span className="font-mono">ensure sidequest</span>).</li>
                    <li>Server Owner or Server Administrator role on SIDEQUEST to manage keys.</li>
                  </ul>
                </div>
                <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] space-y-1.5">
                  <p className="font-semibold text-slate-900 dark:text-white">Troubleshooting</p>
                  <ul className="list-disc list-inside space-y-1 text-slate-600 dark:text-slate-400">
                    <li><strong>401 / Invalid Key</strong>: Ensure <span className="font-mono">sidequest_ingest_key</span> matches the latest active prefix and has no trailing quotes/spaces.</li>
                    <li><strong>403 Server Mismatch</strong>: Confirm <span className="font-mono">set sidequest_server_id {activeServer.id}</span> matches your selected server ID.</li>
                    <li><strong>No Heartbeats</strong>: Check FXServer console for <span className="font-mono">[SIDEQUEST]</span> HTTP output and allow outbound port 443.</li>
                  </ul>
                </div>
              </div>

              {/* Live FXServer Heartbeat History */}
              <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] space-y-2.5 text-xs">
                <p className="font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-blue-500" />
                  <span>Recent FXServer Heartbeats ({serverHeartbeats.length})</span>
                </p>
                {serverHeartbeats.length === 0 ? (
                  <p className="text-slate-500">
                    No FXServer heartbeats received yet for {activeServer.name}. Heartbeats appear here only after your real FXServer (or owner test ping) calls <span className="font-mono">POST /api/integrations/fivem</span>.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-200 dark:divide-slate-800">
                    {serverHeartbeats.slice(0, 6).map((hb) => (
                      <div key={hb.id} className="py-2 flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] tabular-nums">
                        <span className="text-slate-900 dark:text-white">
                          <strong className={hb.status === 'error' ? 'text-rose-500' : 'text-emerald-500'}>
                            {hb.status}
                          </strong>{' '}
                          · {hb.playerCount}/{hb.maxPlayers} players · {hb.framework} · resource v{hb.resourceVersion}
                          {hb.fxServerVersion ? ` · ${hb.fxServerVersion}` : ''}
                        </span>
                        <span className="text-slate-500">{new Date(hb.receivedAt).toLocaleString()}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {(() => {
                const hbMeta = (latestServerHb?.metadata || {}) as {
                  installedResources?: { name?: string; state?: string; version?: string }[];
                  totalResourceCount?: number;
                };
                const runtimeList = Array.isArray(hbMeta.installedResources) ? hbMeta.installedResources : [];
                return (
                  <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] space-y-2 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                        <Package className="w-3.5 h-3.5 text-emerald-500" />
                        <span>Connector-Detected FXServer Resources ({runtimeList.length})</span>
                      </p>
                      {typeof hbMeta.totalResourceCount === 'number' && (
                        <span className="font-mono text-[11px] text-slate-500">
                          {hbMeta.totalResourceCount} reported on host
                        </span>
                      )}
                    </div>
                    {runtimeList.length === 0 ? (
                      <p className="text-slate-500">
                        Awaiting live FXServer heartbeat with runtime resource list.
                      </p>
                    ) : (
                      <div className="flex flex-wrap gap-1.5">
                        {runtimeList.slice(0, 36).map((resItem, idx) => (
                          <span
                            key={`${resItem.name || 'res'}-${idx}`}
                            className="px-2 py-1 rounded border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] font-mono text-[11px]"
                          >
                            {resItem.name}{' '}
                            <span className="text-slate-500">
                              {resItem.version ? `v${resItem.version}` : ''}
                            </span>{' '}
                            <span className={resItem.state === 'started' ? 'text-emerald-500' : 'text-amber-500'}>
                              ({resItem.state || 'unknown'})
                            </span>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })()}

              {luaBundle && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
                  {(
                    [
                      ['fxmanifest.lua', luaBundle.fxmanifest],
                      ['config.lua (shared - zero secrets)', luaBundle.configLua],
                      ['server_config.lua (server-only)', luaBundle.serverConfigLua || ''],
                      ['client.lua', luaBundle.clientLua],
                      ['server.lua', luaBundle.serverLua],
                      ['README.md', luaBundle.readmeMd || ''],
                    ] as const
                  )
                    .filter(([, code]) => Boolean(code))
                    .map(([filename, code]) => (
                      <div key={filename} className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-950 p-3 space-y-2">
                        <div className="flex items-center justify-between">
                          <p className="text-xs font-mono text-blue-400">{filename}</p>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                void copyTextToClipboard(code).then((ok) => {
                                  if (ok) {
                                    setCopiedFile(filename);
                                    setTimeout(() => setCopiedFile(null), 1500);
                                  } else {
                                    pushToast(`Unable to copy ${filename} automatically.`, 'error');
                                  }
                                });
                              }}
                              className="inline-flex items-center gap-1 text-[11px] text-slate-300 hover:text-white"
                            >
                              {copiedFile === filename ? (
                                <Check className="w-3 h-3 text-emerald-400" />
                              ) : (
                                <Copy className="w-3 h-3" />
                              )}
                              <span>Copy</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => downloadFile(filename.split(' ')[0], code)}
                              className="inline-flex items-center gap-1 text-[11px] text-slate-300 hover:text-white"
                            >
                              <Download className="w-3 h-3" />
                              <span>Download</span>
                            </button>
                          </div>
                        </div>
                        <pre className="text-[11px] font-mono text-slate-300 overflow-x-auto whitespace-pre-wrap max-h-64">
                          {code}
                        </pre>
                      </div>
                    ))}
                </div>
              )}
            </div>
          </div>
        );
      })()}

      {/* TAB: Organization & Multi-Server Team */}
      {tab === 'organizations' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-4 min-w-0 space-y-4">
            <form
              onSubmit={handleCreateOrg}
              className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-3"
            >
              <h2 className="font-display text-sm font-semibold flex items-center gap-2">
                <Plus className="w-4 h-4 text-blue-500" />
                <span>Create Organization / Studio</span>
              </h2>
              <input
                type="text"
                required
                value={newOrgName}
                onChange={(e) => setNewOrgName(e.target.value)}
                placeholder="Organization name (e.g. Horizon Studios)"
                className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-xs"
              />
              <select
                aria-label="Organization type"
                value={newOrgType}
                onChange={(e) =>
                  setNewOrgType(
                    e.target.value as 'server_network' | 'dev_studio' | 'asset_studio' | 'managed_provider'
                  )
                }
                className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-xs"
              >
                <option value="server_network">Server Network</option>
                <option value="dev_studio">Developer Studio</option>
                <option value="asset_studio">3D Asset Studio</option>
                <option value="managed_provider">Managed Ops Provider</option>
              </select>
              <input
                type="text"
                value={newOrgDesc}
                onChange={(e) => setNewOrgDesc(e.target.value)}
                placeholder="Short scope description (optional)"
                className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-xs"
              />
              <button
                type="submit"
                disabled={creatingOrg || !currentUser}
                className="w-full py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-medium"
              >
                {creatingOrg ? 'Creating...' : 'Create Organization'}
              </button>
            </form>

            {manageableOrgs.length > 0 && (
              <form
                onSubmit={handleInviteMember}
                className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-3"
              >
                <h2 className="font-display text-sm font-semibold flex items-center gap-2">
                  <Building2 className="w-4 h-4 text-blue-500" />
                  <span>Invite Organization Team Member</span>
                </h2>
                <select
                  aria-label="Organization"
                  value={resolvedInviteOrgId}
                  onChange={(e) => setInviteOrgId(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-xs"
                >
                  {manageableOrgs.map((o) => (
                    <option key={o.id} value={o.id}>{o.name}</option>
                  ))}
                </select>
                <input
                  type="text"
                  required
                  value={inviteHandle}
                  onChange={(e) => setInviteHandle(e.target.value)}
                  placeholder="Member @handle (e.g. tarek_qbox)"
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-xs font-mono"
                />
                <select
                  aria-label="Organization member role"
                  value={inviteRole}
                  onChange={(e) => setInviteRole(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-xs"
                >
                  {ORG_TEAM_ROLES.map((r) => (
                    <option key={r} value={r}>{r}</option>
                  ))}
                </select>
                <button
                  type="submit"
                  disabled={orgActionBusy === 'invite'}
                  className="w-full py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-medium"
                >
                  {orgActionBusy === 'invite' ? 'Adding...' : 'Add Team Member'}
                </button>
              </form>
            )}
          </div>

          <div className="lg:col-span-8 min-w-0 space-y-4">
            {data.organizations.length === 0 ? (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-8 text-center text-xs text-slate-500 space-y-3">
                <p>No server organizations created yet. Create an organization on the left or register a server with an Organization Name.</p>
                {onEnableDemoMode && (
                  <button
                    type="button"
                    onClick={onEnableDemoMode}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-amber-500/40 text-amber-600 dark:text-amber-300 hover:bg-amber-500/10 text-xs font-medium"
                  >
                    <span>Preview Sample Mode</span>
                  </button>
                )}
              </div>
            ) : (
            data.organizations.map((org) => {
              const orgServers = data.servers.filter((s) => s.organizationId === org.id);
              const orgMembers = data.organizationMembers.filter((m) => m.organizationId === org.id);
              const orgServerIds = new Set(orgServers.map((s) => s.id));
              const orgOpenIssues = data.issues.filter(
                (i) => i.serverId && orgServerIds.has(i.serverId) && !['Resolved', "Won't Fix", 'Duplicate'].includes(i.status)
              ).length;
              const orgResources = data.serverResources.filter((r) => orgServerIds.has(r.serverId)).length;
              const avgLatency = orgServers.length
                ? Math.round(orgServers.reduce((s, x) => s + x.networkLatencyMs, 0) / orgServers.length)
                : 0;
              const canAdminThisOrg = canManageOrg(org.id);
              const isOrgMemberNonOwner = Boolean(
                currentUser &&
                  org.ownerId !== currentUser.id &&
                  orgMembers.some((m) => m.userId === currentUser.id)
              );

              return (
                <div key={org.id} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
                    <div>
                      <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">{org.name}</h3>
                      <p className="text-xs font-mono text-slate-500">
                        /{org.slug} · {org.plan} {org.customDomain ? `· ${org.customDomain}` : ''}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-4 text-xs font-mono tabular-nums">
                      <span>{orgServers.length} servers</span>
                      <span>{orgResources} resources</span>
                      <span className="text-amber-500">{orgOpenIssues} open issues</span>
                      <span>{avgLatency}ms avg latency</span>
                      {isOrgMemberNonOwner && (
                        <button
                          type="button"
                          disabled={orgActionBusy === `leave:${org.id}`}
                          onClick={() => handleLeaveOrg(org.id)}
                          className="px-2.5 py-1 rounded border border-rose-500/40 text-rose-500 hover:bg-rose-500/10 font-sans font-medium"
                        >
                          Leave Org
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="space-y-2 text-xs">
                    <p className="font-semibold text-slate-500">Team Members ({orgMembers.length})</p>
                    <div className="divide-y divide-slate-200 dark:divide-slate-800">
                      {orgMembers.map((m) => {
                        const u = userMap.get(m.userId);
                        const isMemberOwner = m.userId === org.ownerId;
                        return (
                          <div key={m.id} className="py-2 flex flex-wrap items-center justify-between gap-2 font-mono">
                            <span className="text-slate-700 dark:text-slate-300">
                              <span className="font-semibold text-slate-900 dark:text-white">@{u?.handle || `user-${m.userId}`}</span>
                              <span className="text-slate-500 dark:text-slate-400"> · {m.role}{isMemberOwner ? ' (Owner)' : ''}</span>
                            </span>
                            {canAdminThisOrg && !isMemberOwner && (
                              <div className="flex items-center gap-2">
                                <select
                                  aria-label={`Role for @${u?.handle || m.userId} in ${org.name}`}
                                  value={m.role}
                                  disabled={orgActionBusy === `role:${org.id}:${m.userId}`}
                                  onChange={(e) => handleUpdateOrgMemberRole(org.id, m.userId, e.target.value)}
                                  className="rounded border border-slate-200 dark:border-slate-700 bg-transparent px-2 py-1 text-[11px] font-sans"
                                >
                                  {ORG_TEAM_ROLES.map((r) => (
                                    <option key={r} value={r}>{r}</option>
                                  ))}
                                </select>
                                <button
                                  type="button"
                                  disabled={orgActionBusy === `remove:${org.id}:${m.userId}`}
                                  onClick={() => handleRemoveOrgMember(org.id, m.userId)}
                                  className="text-rose-500 hover:underline text-[11px] font-sans"
                                >
                                  Remove
                                </button>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              );
            })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
