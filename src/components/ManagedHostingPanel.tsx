'use client';

import React, { useState } from 'react';
import {
  Building2,
  Server,
  Shield,
  Download,
  Play,
  Webhook,
  KeyRound,
  Copy,
  CheckCircle2,
  AlertTriangle,
  Clock,
  HardDrive,
  RefreshCw,
  Plus,
  ExternalLink,
  Activity,
  RotateCcw,
  Megaphone,
  Upload,
} from 'lucide-react';
import type { BootstrapPayload, NavSection } from '../types/platform';
import { useAuth } from '../context/AuthContext';
import { canUserActInOrgClient } from '../lib/org-permissions';
import { copyTextToClipboard } from '../lib/clipboard';
import { sanitizeHttpUrl } from '../lib/url-safety';

interface ManagedHostingPanelProps {
  data: BootstrapPayload;
  onRefresh: () => Promise<void>;
  onNavigate?: (nav: NavSection, extraParams?: Record<string, string | null>) => void;
  onOpenUserProfile?: (userId: number) => void;
  onFeedback?: (msg: string | null) => void;
}

export function ManagedHostingPanel({
  data,
  onRefresh,
  onNavigate,
  onOpenUserProfile,
  onFeedback,
}: ManagedHostingPanelProps) {
  const { apiFetch, pushToast } = useAuth();
  const currentUser = data.currentUser;

  const userOrgs = currentUser
    ? data.organizations.filter(
        (org) =>
          org.ownerId === currentUser.id ||
          data.organizationMembers.some(
            (m) => m.organizationId === org.id && m.userId === currentUser.id
          )
      )
    : [];
  const userOrgIds = new Set(userOrgs.map((o) => o.id));
  const rbacCtx = {
    userId: currentUser?.id,
    organizations: data.organizations,
    organizationMembers: data.organizationMembers,
  };
  const managedServers = currentUser
    ? data.servers.filter(
        (s) =>
          s.ownerId === currentUser.id ||
          canUserActInOrgClient(rbacCtx, s.organizationId, 'manage_servers')
      )
    : [];

  const canManageClient = (mc: { ownerId: number; providerOrgId?: number | null }) =>
    Boolean(
      currentUser &&
        (mc.ownerId === currentUser.id ||
          canUserActInOrgClient(rbacCtx, mc.providerOrgId, 'manage_clients'))
    );

  const clientPortalTenants = currentUser
    ? data.managedClients.filter((mc) => {
        if (canManageClient(mc)) return false;
        if (mc.clientUserId === currentUser.id) return true;
        if (mc.serverId) {
          const srv = data.servers.find((s) => s.id === mc.serverId);
          return Boolean(srv && srv.ownerId === currentUser.id);
        }
        return false;
      })
    : [];

  const providerManagedTenants = data.managedClients.filter((mc) => canManageClient(mc));

  const [hostingTab, setHostingTab] = useState<'portal' | 'provider' | 'plans' | 'audit'>(
    clientPortalTenants.length > 0 && providerManagedTenants.length === 0 ? 'portal' : 'provider'
  );
  const [localFeedback, setLocalFeedback] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  // Provider organization registration & profile state
  const [providerName, setProviderName] = useState('');
  const [providerDesc, setProviderDesc] = useState('');
  const [providerRegions, setProviderRegions] = useState('EU-Central, US-East');
  const [providerSla, setProviderSla] = useState('99.9% Monthly Uptime');
  const [providerHours, setProviderHours] = useState('24/7 Discord & Ticket Support');
  const [providerWebsite, setProviderWebsite] = useState('');
  const [providerSupportUrl, setProviderSupportUrl] = useState('');

  const [editingOrgId, setEditingOrgId] = useState<number | null>(null);
  const [orgEditRegions, setOrgEditRegions] = useState('');
  const [orgEditSla, setOrgEditSla] = useState('');
  const [orgEditHours, setOrgEditHours] = useState('');
  const [orgEditWebsite, setOrgEditWebsite] = useState('');
  const [orgEditSupport, setOrgEditSupport] = useState('');
  const [orgEditDesc, setOrgEditDesc] = useState('');

  // Hosting Plan Builder state
  const [planName, setPlanName] = useState('');
  const [planTier, setPlanTier] = useState<'starter' | 'pro' | 'enterprise' | 'dedicated'>('pro');
  const [planCpu, setPlanCpu] = useState('6 vCPU Ryzen 9');
  const [planRam, setPlanRam] = useState('24');
  const [planStorage, setPlanStorage] = useState('160');
  const [planBackupFreq, setPlanBackupFreq] = useState('Daily 04:00 UTC');
  const [planMonthlyLabel, setPlanMonthlyLabel] = useState('$49/mo SLA');
  const [planFeaturesRaw, setPlanFeaturesRaw] = useState('DDoS Protection, Automated Offsite Backups, FXServer Monitor');
  const [planOrgId, setPlanOrgId] = useState('');

  // Client Onboarding form state
  const [clientName, setClientName] = useState('');
  const [clientHandleInput, setClientHandleInput] = useState('');
  const [clientPlanId, setClientPlanId] = useState('');
  const [clientPlan, setClientPlan] = useState('Managed FiveM Pro');
  const [clientSchedule, setClientSchedule] = useState('Daily 04:00 UTC');
  const [clientWebhook, setClientWebhook] = useState('');
  const [clientOrgId, setClientOrgId] = useState('');
  const [clientServerId, setClientServerId] = useState('');

  // Per-tenant controls state
  const [webhookEdits, setWebhookEdits] = useState<Record<number, string>>({});
  const [bannerEdits, setBannerEdits] = useState<Record<number, string>>({});
  const [releaseTagInputs, setReleaseTagInputs] = useState<Record<number, string>>({});
  const [agentSecrets, setAgentSecrets] = useState<Record<number, string>>({});
  const [auditFilterClientId, setAuditFilterClientId] = useState<string>('all');

  const notify = (msg: string, isError = false) => {
    setLocalFeedback(msg);
    onFeedback?.(msg);
    pushToast(msg, isError ? 'error' : 'info');
  };

  const userMap = new Map(data.users.map((u) => [u.id, u]));
  const orgMap = new Map(data.organizations.map((o) => [o.id, o]));
  const serverMap = new Map(data.servers.map((s) => [s.id, s]));
  const plans = data.managedHostingPlans || [];
  const operations = data.managedOperations || [];

  const getLatestHeartbeat = (serverId: number | null) => {
    if (!serverId) return null;
    return (data.fivemHeartbeats || []).find((hb) => hb.serverId === serverId) || null;
  };

  const handleRegisterProvider = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyKey('register_provider');
    try {
      const res = await apiFetch('/api/ecosystem', {
        method: 'POST',
        body: JSON.stringify({
          action: 'register_managed_provider',
          name: providerName.trim(),
          description: providerDesc.trim(),
          regions: providerRegions.split(',').map((r) => r.trim()).filter(Boolean),
          slaTarget: providerSla.trim(),
          supportHours: providerHours.trim(),
          websiteUrl: providerWebsite.trim(),
          supportUrl: providerSupportUrl.trim() || undefined,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify(json.error || 'Could not register hosting provider.', true);
        return;
      }
      setProviderName('');
      setProviderDesc('');
      setProviderWebsite('');
      setProviderSupportUrl('');
      notify(`Registered Managed Provider organization "${json.organization?.name || 'Provider'}".`);
      await onRefresh();
    } finally {
      setBusyKey(null);
    }
  };

  const handleSaveProviderProfile = async (organizationId: number) => {
    setBusyKey(`org:${organizationId}`);
    try {
      const res = await apiFetch('/api/ecosystem', {
        method: 'POST',
        body: JSON.stringify({
          action: 'update_hosting_provider_profile',
          organizationId,
          description: orgEditDesc.trim(),
          supportUrl: orgEditSupport.trim() || null,
          hostingCapabilities: {
            regions: orgEditRegions.split(',').map((r) => r.trim()).filter(Boolean),
            slaTarget: orgEditSla.trim(),
            supportHours: orgEditHours.trim(),
            websiteUrl: orgEditWebsite.trim(),
          },
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify(json.error || 'Could not update provider profile.', true);
        return;
      }
      setEditingOrgId(null);
      notify('Hosting provider profile updated.');
      await onRefresh();
    } finally {
      setBusyKey(null);
    }
  };

  const handleCreatePlan = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyKey('create_plan');
    try {
      const res = await apiFetch('/api/ecosystem', {
        method: 'POST',
        body: JSON.stringify({
          action: 'create_hosting_plan',
          providerOrgId: planOrgId ? Number(planOrgId) : undefined,
          name: planName.trim(),
          tier: planTier,
          cpuSpec: planCpu.trim(),
          ramGb: Number(planRam),
          storageGb: Number(planStorage),
          backupFrequency: planBackupFreq.trim(),
          monthlyLabel: planMonthlyLabel.trim(),
          features: planFeaturesRaw.split(',').map((f) => f.trim()).filter(Boolean),
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify(json.error || 'Could not create hosting plan.', true);
        return;
      }
      setPlanName('');
      notify(`Hosting plan "${json.plan?.name}" created.`);
      await onRefresh();
    } finally {
      setBusyKey(null);
    }
  };

  const handleTogglePlan = async (planId: number) => {
    setBusyKey(`plan:${planId}`);
    try {
      const res = await apiFetch('/api/ecosystem', {
        method: 'POST',
        body: JSON.stringify({ action: 'toggle_hosting_plan', planId }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify(json.error || 'Could not toggle hosting plan.', true);
        return;
      }
      notify(`Plan status updated (${json.plan?.isActive ? 'active' : 'archived'}).`);
      await onRefresh();
    } finally {
      setBusyKey(null);
    }
  };

  const handleAddManagedClient = async (e: React.FormEvent) => {
    e.preventDefault();
    if ((clientOrgId && Number(clientOrgId) < 0) || (clientServerId && Number(clientServerId) < 0)) {
      notify('Sample Mode studios and servers cannot be attached to live managed tenants.', true);
      return;
    }
    setBusyKey('create_client');
    try {
      const chosenPlan = clientPlanId ? plans.find((p) => p.id === Number(clientPlanId)) : null;
      const res = await apiFetch('/api/ecosystem', {
        method: 'POST',
        body: JSON.stringify({
          action: 'create_managed_client',
          clientName,
          clientHandle: clientHandleInput.trim() || undefined,
          planId: chosenPlan?.id,
          planName: chosenPlan?.name || clientPlan,
          cpuAlloc: chosenPlan?.cpuSpec,
          ramGbAlloc: chosenPlan?.ramGb,
          storageGbAlloc: chosenPlan?.storageGb,
          backupSchedule: clientSchedule,
          agentWebhookUrl: clientWebhook.trim() || undefined,
          providerOrgId: clientOrgId ? Number(clientOrgId) : undefined,
          serverId: clientServerId ? Number(clientServerId) : undefined,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify(json.error || 'Sign in to add a managed client.', true);
        return;
      }
      setClientName('');
      setClientHandleInput('');
      setClientPlanId('');
      setClientWebhook('');
      setClientOrgId('');
      setClientServerId('');
      notify('Managed hosting tenant onboarded.');
      await onRefresh();
    } finally {
      setBusyKey(null);
    }
  };

  const handleUpdateManagedClient = async (clientId: number, payload: Record<string, unknown>) => {
    if (clientId < 0) {
      notify('Sample Mode managed tenants cannot be modified.', true);
      return;
    }
    setBusyKey(`update:${clientId}`);
    try {
      const res = await apiFetch('/api/ecosystem', {
        method: 'POST',
        body: JSON.stringify({ action: 'update_managed_client', clientId, ...payload }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify(json.error || 'Could not update managed client settings.', true);
        return;
      }
      notify('Managed tenant updated.');
      await onRefresh();
    } finally {
      setBusyKey(null);
    }
  };

  const handleRunManagedOperation = async (
    clientId: number,
    operation: string,
    extra: Record<string, unknown> = {}
  ) => {
    if (clientId < 0) {
      notify('Sample Mode managed tenants cannot dispatch operations.', true);
      return;
    }
    setBusyKey(`op:${clientId}:${operation}`);
    try {
      const res = await apiFetch('/api/ecosystem', {
        method: 'POST',
        body: JSON.stringify({ action: 'run_managed_operation', clientId, operation, ...extra }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify(json.error || 'Could not dispatch managed operation.', true);
        return;
      }
      if (json.executionState === 'executed') {
        notify(`Operation "${operation}" executed cleanly (${json.agentMode || 'agent'}). ${json.agentOutput || ''}`.trim());
      } else if (json.executionState === 'accepted_dry_run') {
        notify(
          `Operation "${operation}" accepted in dry-run mode (not executed on host — configure SQ_WORKSPACE_ROOT or SQ_CMD_* hooks).`
        );
      } else if (json.executionState === 'failed') {
        notify(
          `Operation "${operation}" failed at host agent: ${json.agentOutput || json.dispatchSummary || 'Check agent logs.'}`,
          true
        );
      } else {
        notify(`Operation "${operation}" queued locally (no agent webhook URL configured — not executed).`);
      }
      await onRefresh();
    } finally {
      setBusyKey(null);
    }
  };

  const handleRevealManagedSecret = async (clientId: number) => {
    if (clientId < 0) {
      notify('Sample Mode managed tenants do not have agent HMAC secrets.', true);
      return;
    }
    setBusyKey(`secret:${clientId}`);
    try {
      const res = await apiFetch('/api/ecosystem', {
        method: 'POST',
        body: JSON.stringify({ action: 'get_managed_agent_secret', clientId }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.agentSecret) {
        notify(json.error || 'Could not load tenant HMAC signing secret.', true);
        return;
      }
      setAgentSecrets((prev) => ({ ...prev, [clientId]: json.agentSecret }));
    } finally {
      setBusyKey(null);
    }
  };

  const renderExecutionBadge = (state?: string) => {
    if (state === 'executed') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/40 text-emerald-500 font-mono text-[10px]">
          <CheckCircle2 className="w-3 h-3" />
          executed
        </span>
      );
    }
    if (state === 'accepted_dry_run') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-500/10 border border-amber-500/40 text-amber-500 font-mono text-[10px]">
          <Clock className="w-3 h-3" />
          accepted_dry_run
        </span>
      );
    }
    if (state === 'failed') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-rose-500/10 border border-rose-500/40 text-rose-500 font-mono text-[10px]">
          <AlertTriangle className="w-3 h-3" />
          failed
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-500/10 border border-slate-500/30 text-slate-400 font-mono text-[10px]">
        queued_local
      </span>
    );
  };

  const filteredOperations =
    auditFilterClientId === 'all'
      ? operations
      : operations.filter((op) => op.clientId === Number(auditFilterClientId));

  const providerOrgs = data.organizations.filter(
    (o) => o.type === 'managed_provider' || data.managedClients.some((mc) => mc.providerOrgId === o.id)
  );

  return (
    <div className="space-y-6 text-xs">
      {/* Sub-Navigation */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setHostingTab('provider')}
            className={`px-3.5 py-2 rounded-lg font-medium border transition-colors ${
              hostingTab === 'provider'
                ? 'bg-blue-600 text-white border-transparent'
                : 'border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            Provider Console ({providerManagedTenants.length})
          </button>
          <button
            type="button"
            onClick={() => setHostingTab('portal')}
            className={`px-3.5 py-2 rounded-lg font-medium border transition-colors ${
              hostingTab === 'portal'
                ? 'bg-blue-600 text-white border-transparent'
                : 'border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            Client Hosting Portal ({clientPortalTenants.length})
          </button>
          <button
            type="button"
            onClick={() => setHostingTab('plans')}
            className={`px-3.5 py-2 rounded-lg font-medium border transition-colors ${
              hostingTab === 'plans'
                ? 'bg-blue-600 text-white border-transparent'
                : 'border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            Hosting Plans &amp; Providers ({plans.filter((p) => p.isActive).length})
          </button>
          <button
            type="button"
            onClick={() => setHostingTab('audit')}
            className={`px-3.5 py-2 rounded-lg font-medium border transition-colors ${
              hostingTab === 'audit'
                ? 'bg-blue-600 text-white border-transparent'
                : 'border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            Operation &amp; Backup Audit ({operations.length})
          </button>
        </div>

        <a
          href="/api/integrations/managed/agent-download"
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-medium shrink-0"
        >
          <Download className="w-3.5 h-3.5" />
          <span>Download Reference Agent (.zip)</span>
        </a>
      </div>

      {localFeedback && (
        <div className="px-4 py-2.5 rounded-lg border border-blue-500/30 bg-blue-500/10 text-blue-600 dark:text-blue-400">
          {localFeedback}
        </div>
      )}

      {/* Honest Reference Agent Architecture Callout */}
      <div className="p-4 rounded-xl border border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300 space-y-1.5">
        <p className="font-semibold flex items-center gap-1.5">
          <Shield className="w-4 h-4 shrink-0" />
          <span>Signed Reference Agent (SSRF-Hardened · HMAC-SHA256 · Replay Protected · Confined Hooks)</span>
        </p>
        <p>
          SIDEQUEST dispatches allowlisted operations (<span className="font-mono">health_check</span>,{' '}
          <span className="font-mono">restart</span>, <span className="font-mono">backup</span>,{' '}
          <span className="font-mono">deploy</span>, <span className="font-mono">rollback</span>,{' '}
          <span className="font-mono">maintenance_notice</span>) with <span className="font-mono">X-Sidequest-Signature</span>.
          Operations clearly separate <span className="font-mono">executed</span> (host hooks ran),{' '}
          <span className="font-mono">accepted_dry_run</span> (validated without host executor),{' '}
          <span className="font-mono">failed</span>, and <span className="font-mono">queued_local</span>. Set{' '}
          <span className="font-mono">SQ_ALLOWED_CLIENT_IDS</span> on your agent to pin tenant access.
        </p>
      </div>

      {/* SUB-TAB 1: CLIENT HOSTING PORTAL (SERVER OWNERS) */}
      {hostingTab === 'portal' && (
        <div className="space-y-4">
          {clientPortalTenants.length === 0 ? (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-8 text-center space-y-2">
              <Server className="w-8 h-8 text-blue-500 mx-auto" />
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                Client Hosting Portal
              </h3>
              <p className="text-slate-500 max-w-lg mx-auto">
                No managed hosting tenants are currently assigned to your account (@{currentUser?.handle || 'guest'}).
                When a Managed Provider assigns your handle or links your FiveM server, your service plan, backups,
                FXServer heartbeat status, maintenance notices, and self-service controls appear here.
              </p>
            </div>
          ) : (
            clientPortalTenants.map((mc) => {
              const providerOrg = mc.providerOrgId ? orgMap.get(mc.providerOrgId) : null;
              const providerOwner = userMap.get(mc.ownerId);
              const linkedServer = mc.serverId ? serverMap.get(mc.serverId) : null;
              const latestHb = getLatestHeartbeat(mc.serverId);
              const tenantOps = operations.filter((op) => op.clientId === mc.id);

              return (
                <div
                  key={mc.id}
                  className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-4"
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
                          {mc.clientName}
                        </h3>
                        <span className="px-2 py-0.5 rounded bg-blue-500/10 border border-blue-500/30 text-blue-500 font-mono text-[10px]">
                          {mc.planName}
                        </span>
                        <span className="px-2 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/30 text-emerald-500 font-mono text-[10px]">
                          {mc.healthStatus || mc.status}
                        </span>
                      </div>
                      <p className="text-slate-500 mt-1">
                        Provider:{' '}
                        <strong className="text-slate-700 dark:text-slate-300">
                          {providerOrg?.name || providerOwner?.displayName || 'Managed Provider'}
                        </strong>
                        {providerOrg?.hostingCapabilities?.slaTarget
                          ? ` · SLA: ${providerOrg.hostingCapabilities.slaTarget}`
                          : ''}
                        {providerOrg?.hostingCapabilities?.supportHours
                          ? ` · ${providerOrg.hostingCapabilities.supportHours}`
                          : ''}
                      </p>
                    </div>

                    {(() => {
                      const safeProviderSupport = sanitizeHttpUrl(providerOrg?.supportUrl, 240);
                      return safeProviderSupport ? (
                        <a
                          href={safeProviderSupport}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 font-medium shrink-0 self-start"
                        >
                          <span>Provider Support</span>
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      ) : null;
                    })()}
                  </div>

                  {mc.maintenanceBanner && (
                    <div className="p-3 rounded-lg border border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-300 flex items-center gap-2">
                      <Megaphone className="w-4 h-4 shrink-0" />
                      <span>
                        <strong>Maintenance Notice:</strong> {mc.maintenanceBanner}
                      </span>
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800 space-y-1">
                      <span className="text-[11px] text-slate-500 flex items-center gap-1">
                        <HardDrive className="w-3.5 h-3.5 text-blue-500" />
                        <span>Resource Allocation</span>
                      </span>
                      <p className="font-mono font-semibold text-slate-900 dark:text-white">
                        {mc.cpuAlloc} · {mc.ramGbAlloc}GB RAM · {mc.storageGbAlloc}GB SSD
                      </p>
                      <p className="text-[11px] text-slate-500">Schedule: {mc.backupSchedule}</p>
                    </div>

                    <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800 space-y-1">
                      <span className="text-[11px] text-slate-500 flex items-center gap-1">
                        <RefreshCw className="w-3.5 h-3.5 text-emerald-500" />
                        <span>Backups &amp; Health Checks</span>
                      </span>
                      <p className="font-mono font-semibold text-slate-900 dark:text-white">
                        Last Backup: {mc.lastBackupStatus || 'pending'}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        {mc.lastBackupAt
                          ? `At ${new Date(mc.lastBackupAt).toLocaleString()}`
                          : 'No completed backup logged yet'}
                      </p>
                    </div>

                    <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800 space-y-1">
                      <span className="text-[11px] text-slate-500 flex items-center gap-1">
                        <Activity className="w-3.5 h-3.5 text-blue-500" />
                        <span>Linked FiveM Server</span>
                      </span>
                      {linkedServer ? (
                        <>
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-slate-900 dark:text-white truncate">
                              {linkedServer.name}
                            </span>
                            {onNavigate && (
                              <button
                                type="button"
                                onClick={() => onNavigate('servers', { server: String(linkedServer.id) })}
                                className="text-blue-500 hover:underline shrink-0"
                              >
                                Server Hub →
                              </button>
                            )}
                          </div>
                          <p className="text-[11px] font-mono text-slate-500">
                            {latestHb
                              ? `FXServer ${latestHb.fxServerVersion} · ${latestHb.playerCount}/${latestHb.maxPlayers} players`
                              : `${linkedServer.availability} · ${linkedServer.framework}`}
                          </p>
                        </>
                      ) : (
                        <p className="text-slate-500">No FiveM server linked yet.</p>
                      )}
                    </div>
                  </div>

                  {/* Client Self-Service Actions (Strictly health_check, restart, backup) */}
                  <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-200 dark:border-slate-800">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-slate-500 font-medium">Self-Service Actions:</span>
                      <button
                        type="button"
                        disabled={busyKey !== null}
                        onClick={() => handleRunManagedOperation(mc.id, 'health_check')}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-emerald-500/40 text-emerald-500 hover:bg-emerald-500/10 font-medium disabled:opacity-50"
                      >
                        <Play className="w-3 h-3" />
                        <span>Run Health Check</span>
                      </button>
                      <button
                        type="button"
                        disabled={busyKey !== null}
                        onClick={() => handleRunManagedOperation(mc.id, 'restart')}
                        className="px-3 py-1.5 rounded-lg border border-blue-500/40 text-blue-500 hover:bg-blue-500/10 font-medium disabled:opacity-50"
                      >
                        Request Restart
                      </button>
                      <button
                        type="button"
                        disabled={busyKey !== null}
                        onClick={() => handleRunManagedOperation(mc.id, 'backup')}
                        className="px-3 py-1.5 rounded-lg border border-blue-500/40 text-blue-500 hover:bg-blue-500/10 font-medium disabled:opacity-50"
                      >
                        Trigger Backup
                      </button>
                    </div>
                    <span className="text-[11px] text-slate-500">
                      Deploy, rollback &amp; host webhook config remain provider-managed.
                    </span>
                  </div>

                  {/* Tenant Operation History */}
                  {tenantOps.length > 0 && (
                    <div className="space-y-1.5 pt-2 border-t border-slate-200 dark:border-slate-800">
                      <p className="font-semibold text-slate-700 dark:text-slate-300">
                        Recent Operations ({tenantOps.slice(0, 5).length})
                      </p>
                      <div className="space-y-1.5">
                        {tenantOps.slice(0, 5).map((op) => (
                          <div
                            key={op.id}
                            className="px-3 py-2 rounded-lg bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2"
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="font-mono font-semibold text-slate-900 dark:text-white">
                                {op.operation}
                              </span>
                              {renderExecutionBadge(op.executionState)}
                              {op.output && (
                                <span className="text-slate-500 truncate max-w-md">{op.output}</span>
                              )}
                            </div>
                            <span className="font-mono text-[11px] text-slate-500 shrink-0">
                              {new Date(op.createdAt).toLocaleString()}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}

      {/* SUB-TAB 2: PROVIDER CONSOLE */}
      {hostingTab === 'provider' && (
        <div className="space-y-4">
          <form
            onSubmit={handleAddManagedClient}
            className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-3"
          >
            <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
              <Plus className="w-4 h-4 text-blue-500" />
              <span>Onboard Client Server &amp; Assign Plan</span>
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <input
                type="text"
                required
                value={clientName}
                onChange={(e) => setClientName(e.target.value)}
                placeholder="Customer organization / server name"
                className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2"
              />
              <input
                type="text"
                value={clientHandleInput}
                onChange={(e) => setClientHandleInput(e.target.value.replace(/^@/, '').toLowerCase())}
                placeholder="Client @handle (for Portal access)"
                className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 font-mono"
              />
              {plans.length > 0 ? (
                <select
                  aria-label="Select hosting plan template"
                  value={clientPlanId}
                  onChange={(e) => {
                    const pid = e.target.value;
                    setClientPlanId(pid);
                    const p = plans.find((item) => item.id === Number(pid));
                    if (p) {
                      setClientPlan(p.name);
                      setClientSchedule(p.backupFrequency);
                    }
                  }}
                  className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2"
                >
                  <option value="">Custom Plan Specs</option>
                  {plans
                    .filter((p) => p.isActive)
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.cpuSpec} · {p.ramGb}GB)
                      </option>
                    ))}
                </select>
              ) : (
                <input
                  type="text"
                  value={clientPlan}
                  onChange={(e) => setClientPlan(e.target.value)}
                  placeholder="Service plan name"
                  className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2"
                />
              )}
              <input
                type="url"
                value={clientWebhook}
                onChange={(e) => setClientWebhook(e.target.value)}
                placeholder="https://agent.example/hook (optional)"
                className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 font-mono"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={clientSchedule}
                  onChange={(e) => setClientSchedule(e.target.value)}
                  placeholder="Backup schedule"
                  className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 font-mono"
                />
                {userOrgs.length > 0 && (
                  <select
                    aria-label="Managed provider organization"
                    value={clientOrgId}
                    onChange={(e) => setClientOrgId(e.target.value)}
                    className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2"
                  >
                    <option value="">Personal Provider Account</option>
                    {userOrgs.map((org) => (
                      <option key={org.id} value={org.id}>
                        Provider Org: {org.name}
                      </option>
                    ))}
                  </select>
                )}
                {managedServers.length > 0 && (
                  <select
                    aria-label="Linked FiveM server"
                    value={clientServerId}
                    onChange={(e) => setClientServerId(e.target.value)}
                    className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2"
                  >
                    <option value="">No Linked FiveM Server</option>
                    {managedServers.map((s) => (
                      <option key={s.id} value={s.id}>
                        Server: {s.name}
                      </option>
                    ))}
                  </select>
                )}
              </div>
              <button
                type="submit"
                disabled={busyKey !== null}
                className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-medium shrink-0 disabled:opacity-50"
              >
                Add Managed Tenant
              </button>
            </div>
          </form>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-x-auto">
            <table className="w-full text-start">
              <thead className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0E1420] text-slate-500">
                <tr>
                  <th className="px-4 py-3 text-start">Tenant, Owner &amp; Agent Webhook</th>
                  <th className="px-4 py-3 text-start">Plan &amp; Linked Server</th>
                  <th className="px-4 py-3 text-start">Backups &amp; Maintenance</th>
                  <th className="px-4 py-3 text-start">Allowlisted Operations</th>
                  <th className="px-4 py-3 text-end">State</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {providerManagedTenants.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-slate-500">
                      No managed tenants owned by your provider account or organization yet. Register a tenant above or switch to Client Hosting Portal if you are a customer.
                    </td>
                  </tr>
                ) : (
                  providerManagedTenants.map((mc) => {
                    const revealedSecret = agentSecrets[mc.id];
                    const assignedOwner = mc.clientUserId ? userMap.get(mc.clientUserId) : null;
                    const linkedServer = mc.serverId ? serverMap.get(mc.serverId) : null;
                    const latestHb = getLatestHeartbeat(mc.serverId);

                    return (
                      <tr key={mc.id} className="align-top">
                        <td className="px-4 py-3 space-y-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="font-semibold text-slate-900 dark:text-white">{mc.clientName}</p>
                            <span className="font-mono text-[10px] text-slate-500">ID #{mc.id}</span>
                          </div>

                          {assignedOwner && (
                            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                              <span className="text-slate-500">Client Owner:</span>
                              <button
                                type="button"
                                onClick={() => onOpenUserProfile?.(assignedOwner.id)}
                                className="font-semibold text-blue-500 hover:underline"
                              >
                                {assignedOwner.displayName} (@{assignedOwner.handle})
                              </button>
                              {assignedOwner.playerPassPublic && (
                                <a
                                  href={`/pass/${assignedOwner.playerPassSlug}`}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="font-mono text-slate-500 hover:text-blue-500"
                                >
                                  /pass
                                </a>
                              )}
                            </div>
                          )}

                          <div className="space-y-1.5">
                            <div className="flex items-center gap-1.5">
                              <Webhook className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                              <input
                                type="url"
                                value={webhookEdits[mc.id] ?? (mc.agentWebhookUrl || '')}
                                onChange={(e) =>
                                  setWebhookEdits((prev) => ({ ...prev, [mc.id]: e.target.value }))
                                }
                                placeholder="https://agent.example/hook"
                                className="w-48 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17] px-2 py-1 text-[11px] font-mono"
                              />
                              <button
                                type="button"
                                onClick={() =>
                                  handleUpdateManagedClient(mc.id, {
                                    agentWebhookUrl:
                                      (webhookEdits[mc.id] ?? mc.agentWebhookUrl ?? '').trim() || null,
                                  })
                                }
                                className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 text-[11px] font-medium"
                              >
                                Save
                              </button>
                            </div>

                            <div className="flex flex-wrap items-center gap-1.5">
                              <button
                                type="button"
                                disabled={busyKey === `secret:${mc.id}`}
                                onClick={() => handleRevealManagedSecret(mc.id)}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-slate-300 dark:border-slate-700 text-[11px] font-mono text-slate-600 dark:text-slate-300"
                              >
                                <KeyRound className="w-3 h-3" />
                                <span>
                                  {busyKey === `secret:${mc.id}`
                                    ? 'Loading...'
                                    : revealedSecret
                                    ? 'Refresh HMAC Secret'
                                    : 'Reveal HMAC Secret'}
                                </span>
                              </button>
                              {revealedSecret && (
                                <button
                                  type="button"
                                  onClick={async () => {
                                    await copyTextToClipboard(revealedSecret);
                                    notify(`Copied HMAC signing secret for ${mc.clientName}.`);
                                  }}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-emerald-500/40 text-emerald-500 text-[11px] font-mono"
                                >
                                  <Copy className="w-3 h-3" />
                                  <span>{revealedSecret.slice(0, 10)}...</span>
                                </button>
                              )}
                            </div>
                          </div>

                          {mc.lastOperation && (
                            <p
                              className={`text-[11px] font-mono break-all ${
                                mc.lastOperation.includes('[EXECUTED')
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : mc.lastOperation.includes('[FAILED')
                                  ? 'text-rose-500'
                                  : 'text-amber-600 dark:text-amber-400'
                              }`}
                            >
                              {mc.lastOperation}
                            </p>
                          )}
                        </td>

                        <td className="px-4 py-3 space-y-1.5">
                          <p className="font-medium text-slate-900 dark:text-white">{mc.planName}</p>
                          <p className="font-mono tabular-nums text-slate-500">
                            {mc.cpuAlloc} · {mc.ramGbAlloc}GB RAM · {mc.storageGbAlloc}GB SSD
                          </p>
                          {linkedServer && (
                            <p className="font-mono text-[11px] text-blue-500">
                              {linkedServer.name}{' '}
                              {latestHb
                                ? `(${latestHb.playerCount}/${latestHb.maxPlayers} · FX ${latestHb.fxServerVersion})`
                                : `(${linkedServer.availability})`}
                            </p>
                          )}
                        </td>

                        <td className="px-4 py-3 space-y-2">
                          <select
                            aria-label={`Backup schedule for ${mc.clientName}`}
                            value={mc.backupSchedule}
                            onChange={(e) =>
                              handleUpdateManagedClient(mc.id, { backupSchedule: e.target.value })
                            }
                            className="rounded border border-slate-200 dark:border-slate-700 bg-transparent px-2 py-1 font-mono"
                          >
                            <option value="Daily 04:00 UTC">Daily 04:00 UTC</option>
                            <option value="Every 6 Hours">Every 6 Hours</option>
                            <option value="Weekly Sunday 02:00 UTC">Weekly Sunday 02:00 UTC</option>
                          </select>
                          <p className="text-[11px] font-mono text-slate-500">
                            Last Backup: {mc.lastBackupStatus || 'pending'}
                          </p>
                          <div className="flex items-center gap-1">
                            <input
                              type="text"
                              value={bannerEdits[mc.id] ?? (mc.maintenanceBanner || '')}
                              onChange={(e) =>
                                setBannerEdits((prev) => ({ ...prev, [mc.id]: e.target.value }))
                              }
                              placeholder="Maintenance notice..."
                              className="w-36 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17] px-2 py-1 text-[11px]"
                            />
                            <button
                              type="button"
                              onClick={() =>
                                handleRunManagedOperation(mc.id, 'maintenance_notice', {
                                  message: (bannerEdits[mc.id] ?? mc.maintenanceBanner ?? '').trim(),
                                  active: Boolean((bannerEdits[mc.id] ?? mc.maintenanceBanner ?? '').trim()),
                                })
                              }
                              className="px-2 py-1 rounded border border-amber-500/40 text-amber-500 text-[11px]"
                            >
                              Broadcast
                            </button>
                          </div>
                        </td>

                        <td className="px-4 py-3 space-y-2">
                          <input
                            type="text"
                            value={releaseTagInputs[mc.id] || ''}
                            onChange={(e) =>
                              setReleaseTagInputs((prev) => ({ ...prev, [mc.id]: e.target.value }))
                            }
                            placeholder="Release tag (e.g. v2.4.1)"
                            className="w-40 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17] px-2 py-1 text-[11px] font-mono block"
                          />
                          <div className="flex flex-wrap gap-1.5">
                            <button
                              type="button"
                              disabled={busyKey !== null}
                              onClick={() => handleRunManagedOperation(mc.id, 'health_check')}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded border border-emerald-500/40 text-emerald-500 text-[11px]"
                            >
                              <Play className="w-3 h-3" />
                              <span>Health</span>
                            </button>
                            <button
                              type="button"
                              disabled={busyKey !== null}
                              onClick={() => handleRunManagedOperation(mc.id, 'restart')}
                              className="px-2 py-1 rounded border border-blue-500/40 text-blue-500 text-[11px]"
                            >
                              Restart
                            </button>
                            <button
                              type="button"
                              disabled={busyKey !== null}
                              onClick={() => handleRunManagedOperation(mc.id, 'backup')}
                              className="px-2 py-1 rounded border border-blue-500/40 text-blue-500 text-[11px]"
                            >
                              Backup
                            </button>
                            <button
                              type="button"
                              disabled={busyKey !== null}
                              onClick={() =>
                                handleRunManagedOperation(mc.id, 'deploy', {
                                  releaseTag: releaseTagInputs[mc.id]?.trim() || 'latest',
                                })
                              }
                              className="inline-flex items-center gap-1 px-2 py-1 rounded border border-indigo-500/40 text-indigo-400 text-[11px]"
                            >
                              <Upload className="w-3 h-3" />
                              <span>Deploy</span>
                            </button>
                            <button
                              type="button"
                              disabled={busyKey !== null}
                              onClick={() =>
                                handleRunManagedOperation(mc.id, 'rollback', {
                                  releaseTag: releaseTagInputs[mc.id]?.trim() || 'previous',
                                })
                              }
                              className="inline-flex items-center gap-1 px-2 py-1 rounded border border-rose-500/40 text-rose-400 text-[11px]"
                            >
                              <RotateCcw className="w-3 h-3" />
                              <span>Rollback</span>
                            </button>
                          </div>
                        </td>

                        <td className="px-4 py-3 text-end space-y-1">
                          <select
                            aria-label={`Operational state for ${mc.clientName}`}
                            value={mc.status}
                            onChange={(e) =>
                              handleUpdateManagedClient(mc.id, { status: e.target.value })
                            }
                            className="rounded border border-slate-200 dark:border-slate-700 bg-transparent px-2 py-1 text-emerald-500 font-medium"
                          >
                            <option value="active">active</option>
                            <option value="maintenance">maintenance</option>
                            <option value="paused">paused</option>
                          </select>
                          <p className="font-mono text-[10px] text-slate-500">
                            health: {mc.healthStatus || 'unknown'}
                          </p>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SUB-TAB 3: HOSTING PLANS & PROVIDER PROFILES */}
      {hostingTab === 'plans' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Register Provider Organization */}
            <form
              onSubmit={handleRegisterProvider}
              className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-3"
            >
              <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                <Building2 className="w-4 h-4 text-blue-500" />
                <span>Register Managed Hosting Provider</span>
              </h3>
              <input
                type="text"
                required
                value={providerName}
                onChange={(e) => setProviderName(e.target.value)}
                placeholder="Hosting Provider Organization Name"
                className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2"
              />
              <textarea
                rows={2}
                value={providerDesc}
                onChange={(e) => setProviderDesc(e.target.value)}
                placeholder="Infrastructure specialty (e.g., Dedicated FiveM Ryzen 9 nodes, DDoS filtering, staging clones)..."
                className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2"
              />
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <input
                  type="text"
                  value={providerRegions}
                  onChange={(e) => setProviderRegions(e.target.value)}
                  placeholder="Regions (EU-Central, US-East)"
                  className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2"
                />
                <input
                  type="text"
                  value={providerSla}
                  onChange={(e) => setProviderSla(e.target.value)}
                  placeholder="SLA Target (e.g. 99.9% Uptime)"
                  className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2"
                />
                <input
                  type="text"
                  value={providerHours}
                  onChange={(e) => setProviderHours(e.target.value)}
                  placeholder="Support Hours"
                  className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2"
                />
                <input
                  type="url"
                  value={providerSupportUrl}
                  onChange={(e) => setProviderSupportUrl(e.target.value)}
                  placeholder="Support / Discord URL"
                  className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 font-mono"
                />
              </div>
              <button
                type="submit"
                disabled={busyKey !== null}
                className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-medium disabled:opacity-50"
              >
                Register Provider Org
              </button>
            </form>

            {/* Create Hosting Plan */}
            <form
              onSubmit={handleCreatePlan}
              className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-3"
            >
              <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                <HardDrive className="w-4 h-4 text-emerald-500" />
                <span>Create Hosting Plan Template</span>
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <input
                  type="text"
                  required
                  value={planName}
                  onChange={(e) => setPlanName(e.target.value)}
                  placeholder="Plan Name (e.g. FiveM Dedicated 64GB)"
                  className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2"
                />
                <select
                  aria-label="Plan tier"
                  value={planTier}
                  onChange={(e) => setPlanTier(e.target.value as typeof planTier)}
                  className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2"
                >
                  <option value="starter">starter</option>
                  <option value="pro">pro</option>
                  <option value="enterprise">enterprise</option>
                  <option value="dedicated">dedicated</option>
                </select>
                <input
                  type="text"
                  value={planCpu}
                  onChange={(e) => setPlanCpu(e.target.value)}
                  placeholder="CPU (e.g. 8 vCPU Ryzen 9)"
                  className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2"
                />
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="number"
                    min={1}
                    value={planRam}
                    onChange={(e) => setPlanRam(e.target.value)}
                    placeholder="RAM GB"
                    className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 font-mono"
                  />
                  <input
                    type="number"
                    min={1}
                    value={planStorage}
                    onChange={(e) => setPlanStorage(e.target.value)}
                    placeholder="SSD GB"
                    className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 font-mono"
                  />
                </div>
                <input
                  type="text"
                  value={planBackupFreq}
                  onChange={(e) => setPlanBackupFreq(e.target.value)}
                  placeholder="Backup frequency"
                  className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 font-mono"
                />
                <input
                  type="text"
                  value={planMonthlyLabel}
                  onChange={(e) => setPlanMonthlyLabel(e.target.value)}
                  placeholder="Pricing / SLA label"
                  className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2"
                />
              </div>
              <input
                type="text"
                value={planFeaturesRaw}
                onChange={(e) => setPlanFeaturesRaw(e.target.value)}
                placeholder="Features (comma-separated)"
                className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2"
              />
              {userOrgs.length > 0 && (
                <select
                  aria-label="Provider org for plan"
                  value={planOrgId}
                  onChange={(e) => setPlanOrgId(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2"
                >
                  <option value="">Personal Provider Plan</option>
                  {userOrgs.map((org) => (
                    <option key={org.id} value={org.id}>
                      Org: {org.name}
                    </option>
                  ))}
                </select>
              )}
              <button
                type="submit"
                disabled={busyKey !== null}
                className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-medium disabled:opacity-50"
              >
                Publish Hosting Plan
              </button>
            </form>
          </div>

          {/* Registered Provider Organizations */}
          {providerOrgs.length > 0 && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-3">
              <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                Registered Hosting Provider Organizations ({providerOrgs.length})
              </h3>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {providerOrgs.map((org) => {
                  const canEditOrg =
                    Boolean(currentUser) &&
                    (org.ownerId === currentUser?.id ||
                      canUserActInOrgClient(rbacCtx, org.id, 'manage_org'));
                  const caps = org.hostingCapabilities;
                  const isEditing = editingOrgId === org.id;
                  return (
                    <div
                      key={org.id}
                      className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-sm text-slate-900 dark:text-white">{org.name}</span>
                        {canEditOrg && (
                          <button
                            type="button"
                            onClick={() => {
                              if (isEditing) {
                                setEditingOrgId(null);
                              } else {
                                setEditingOrgId(org.id);
                                setOrgEditDesc(org.description || '');
                                setOrgEditRegions((caps?.regions || []).join(', '));
                                setOrgEditSla(caps?.slaTarget || '');
                                setOrgEditHours(caps?.supportHours || '');
                                setOrgEditWebsite(caps?.websiteUrl || '');
                                setOrgEditSupport(org.supportUrl || '');
                              }
                            }}
                            className="text-blue-500 hover:underline font-medium"
                          >
                            {isEditing ? 'Cancel' : 'Edit Profile'}
                          </button>
                        )}
                      </div>
                      {isEditing ? (
                        <div className="space-y-2 pt-1">
                          <input
                            type="text"
                            value={orgEditDesc}
                            onChange={(e) => setOrgEditDesc(e.target.value)}
                            placeholder="Description"
                            className="w-full rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] px-2.5 py-1.5"
                          />
                          <input
                            type="text"
                            value={orgEditRegions}
                            onChange={(e) => setOrgEditRegions(e.target.value)}
                            placeholder="Regions"
                            className="w-full rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] px-2.5 py-1.5"
                          />
                          <div className="grid grid-cols-2 gap-2">
                            <input
                              type="text"
                              value={orgEditSla}
                              onChange={(e) => setOrgEditSla(e.target.value)}
                              placeholder="SLA Target"
                              className="rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] px-2.5 py-1.5"
                            />
                            <input
                              type="text"
                              value={orgEditHours}
                              onChange={(e) => setOrgEditHours(e.target.value)}
                              placeholder="Support Hours"
                              className="rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] px-2.5 py-1.5"
                            />
                          </div>
                          <input
                            type="url"
                            value={orgEditSupport}
                            onChange={(e) => setOrgEditSupport(e.target.value)}
                            placeholder="Support URL"
                            className="w-full rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] px-2.5 py-1.5 font-mono"
                          />
                          <button
                            type="button"
                            onClick={() => handleSaveProviderProfile(org.id)}
                            className="px-3 py-1.5 rounded bg-blue-600 text-white font-medium"
                          >
                            Save Provider Profile
                          </button>
                        </div>
                      ) : (
                        <>
                          <p className="text-slate-600 dark:text-slate-300">{org.description}</p>
                          <p className="font-mono text-[11px] text-slate-500">
                            Regions: {(caps?.regions || []).join(', ') || 'Global'} · SLA: {caps?.slaTarget || 'Best effort'} · {caps?.supportHours || 'Ticket queue'}
                          </p>
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Active Plans Catalog */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-3">
            <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
              Hosting Plans Catalog ({plans.length})
            </h3>
            {plans.length === 0 ? (
              <p className="text-slate-500">No reusable hosting plans created yet. Create your first service tier above.</p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {plans.map((p) => {
                  const canToggle =
                    Boolean(currentUser) &&
                    (p.ownerId === currentUser?.id ||
                      canUserActInOrgClient(rbacCtx, p.providerOrgId, 'manage_plans'));
                  return (
                    <div
                      key={p.id}
                      className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] flex flex-col justify-between gap-3"
                    >
                      <div className="space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-slate-900 dark:text-white">{p.name}</span>
                          <span className="font-mono text-[10px] px-2 py-0.5 rounded bg-blue-500/10 text-blue-500">
                            {p.tier}
                          </span>
                        </div>
                        <p className="font-mono text-slate-500">
                          {p.cpuSpec} · {p.ramGb}GB RAM · {p.storageGb}GB SSD
                        </p>
                        <p className="text-[11px] text-slate-500">
                          {p.backupFrequency} · {p.monthlyLabel}
                        </p>
                        {p.features.length > 0 && (
                          <p className="text-[11px] text-slate-600 dark:text-slate-300">
                            {p.features.join(' · ')}
                          </p>
                        )}
                      </div>
                      <div className="flex items-center justify-between pt-2 border-t border-slate-200 dark:border-slate-800">
                        <span className={`font-mono text-[11px] ${p.isActive ? 'text-emerald-500' : 'text-slate-400'}`}>
                          {p.isActive ? 'Active' : 'Archived'}
                        </span>
                        {canToggle && (
                          <button
                            type="button"
                            onClick={() => handleTogglePlan(p.id)}
                            className="text-blue-500 hover:underline font-medium"
                          >
                            {p.isActive ? 'Archive' : 'Activate'}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* SUB-TAB 4: PERSISTENT OPERATION & BACKUP AUDIT LOG */}
      {hostingTab === 'audit' && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                Persistent Operation &amp; Backup Execution Log ({filteredOperations.length})
              </h3>
              <p className="text-slate-500">
                Server-verified record distinguishing executed host hooks from dry-run acknowledgments, failures, and unconfigured queues.
              </p>
            </div>
            <select
              aria-label="Filter operations by tenant"
              value={auditFilterClientId}
              onChange={(e) => setAuditFilterClientId(e.target.value)}
              className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-1.5"
            >
              <option value="all">All Visible Tenants</option>
              {data.managedClients.map((mc) => (
                <option key={mc.id} value={mc.id}>
                  {mc.clientName}
                </option>
              ))}
            </select>
          </div>

          {filteredOperations.length === 0 ? (
            <p className="text-slate-500 py-6 text-center">
              No operations dispatched yet. Run health_check, backup, or deploy on a tenant to populate audit telemetry.
            </p>
          ) : (
            <div className="space-y-2">
              {filteredOperations.map((op) => {
                const mc = data.managedClients.find((c) => c.id === op.clientId);
                const requester = op.requestedByUserId ? userMap.get(op.requestedByUserId) : null;
                return (
                  <div
                    key={op.id}
                    className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] space-y-1.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-slate-900 dark:text-white">
                          {mc?.clientName || `Tenant #${op.clientId}`}
                        </span>
                        <span className="font-mono text-blue-500">{op.operation}</span>
                        {renderExecutionBadge(op.executionState)}
                        <span className="font-mono text-[10px] text-slate-500">
                          mode={op.agentMode}
                          {op.durationMs !== null ? ` · ${op.durationMs}ms` : ''}
                        </span>
                      </div>
                      <span className="font-mono text-[11px] text-slate-500">
                        {requester ? `@${requester.handle} · ` : ''}
                        {new Date(op.createdAt).toLocaleString()}
                      </span>
                    </div>
                    {op.output && <p className="font-mono text-[11px] text-slate-600 dark:text-slate-300 break-all">{op.output}</p>}
                    {op.errorMessage && <p className="font-mono text-[11px] text-rose-500 break-all">{op.errorMessage}</p>}
                    {op.artifacts && op.artifacts.length > 0 && (
                      <div className="flex flex-wrap gap-2 pt-1">
                        {op.artifacts.map((art, idx) => (
                          <span
                            key={idx}
                            className="px-2 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/30 font-mono text-[10px] text-emerald-500"
                          >
                            {String(art.fileName || art.type || 'artifact')}
                            {art.sha256 ? ` · sha256:${String(art.sha256).slice(0, 10)}...` : ''}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
