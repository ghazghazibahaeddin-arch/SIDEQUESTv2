'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Clock,
  CreditCard,
  FileText,
  Layers,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import {
  getWorkspaceDef,
  parseTenantContextFromParams,
  resolveExplicitTenantSelection,
} from '../lib/workspaces';
import { UpgradeModal, type UpgradeModalContext } from './UpgradeModal';
import { PLAN_CATALOG, formatMinorUsd } from '../lib/billing/catalog';

type WorkspaceScope = 'personal' | 'server' | 'organization' | 'community';

interface PlanCard {
  planId: string;
  name: string;
  tagline: string;
  monthlyPriceMinor: number;
  monthlyPriceFormatted: string;
  currency: string;
  billingInterval: string;
  isFree: boolean;
  workspaceScope: WorkspaceScope;
  allowedWorkspaceScopes: WorkspaceScope[];
  rank: number;
  whopPlanEnvVar: string | null;
  whopConfigured: boolean;
  whopVariantMapped?: boolean;
  quotasProvisional: boolean;
  quotas: Record<string, number>;
  includedRoles: string[];
  highlights: string[];
}

interface RoleMappingRow {
  userType: string;
  label: string;
  allowedPlanIds: string[];
  defaultPlanId: string;
  isSeatRole: boolean;
  workspaceScope: WorkspaceScope;
  billingNote: string;
}

interface WorkspaceOption {
  workspaceType: WorkspaceScope;
  workspaceId: number;
  name: string;
  isOwner: boolean;
}

interface ProviderState {
  name: string;
  configured: boolean;
  productConfigured?: boolean;
  mode: string;
  missingConfigVars?: string[];
  missingPlanMappings?: string[];
  freePlanVariantOptional?: boolean;
  freePlanVariantConfigured?: boolean;
  supportsAutomatedRecurring: boolean;
  supportsProgrammaticRefund: boolean;
}

interface RoleAwarePricingPayload {
  mode: 'personal' | 'owner' | 'included_seat';
  headline: string;
  description: string;
  seatMessage: string | null;
  canCheckout: boolean;
  allowedPlanIds: string[];
  visiblePlans: PlanCard[];
}

interface BillingAccountState {
  activeWorkspace: WorkspaceOption & { isSeatMember?: boolean };
  workspaceSelectionRequired?: boolean;
  workspaceSelectionOptions?: WorkspaceOption[];
  userRoles?: string[];
  workspaces: WorkspaceOption[];
  currentPlan: {
    planId: string;
    name: string;
    monthlyPriceMinor: number;
    monthlyPriceFormatted?: string;
    status: string;
    cancelAtPeriodEnd: boolean;
    billingCycleStart: string;
    renewalDate: string;
    subscriptionId: number | null;
  };
  roleAwarePricing?: RoleAwarePricingPayload;
  recommendedPlans: PlanCard[];
  subscriptions: Array<{
    id: number;
    workspaceType: string;
    workspaceId: number;
    catalogPriceId: string;
    status: string;
    cancelAtPeriodEnd: boolean;
    amountMinor: number;
    currentPeriodEnd: string | null;
  }>;
  coveredByTeamSubscriptions: Array<{
    id: number;
    workspaceType: string;
    workspaceId: number;
    catalogPriceId: string;
    status: string;
  }>;
  orders: Array<{
    id: number;
    orderRef: string;
    catalogPriceId: string;
    amountMinor: number;
    currency: string;
    status: string;
    createdAt: string;
  }>;
  invoices: Array<{
    id: number;
    invoiceNumber: string;
    amountMinor: number;
    currency: string;
    status: string;
    issuedAt: string;
  }>;
  quotas: Array<{
    metric: string;
    used: number;
    limit: number;
    remaining: number;
    percent: number;
  }>;
}

const METRIC_LABELS: Record<string, string> = {
  servers: 'Servers',
  resources: 'Resources',
  releases: 'Releases / mo',
  downloads: 'Downloads / mo',
  team_seats: 'Included Team Seats',
  storage_bytes: 'Storage',
  asset_projects: '3D Projects',
  campaigns: 'Campaigns / mo',
  obs_sessions: 'OBS Sessions / mo',
  communities: 'Communities',
  community_members: 'Community Members',
  community_events: 'Events / mo',
  tickets: 'FIXLOOP Tickets / mo',
  managed_ops: 'Managed Agent Ops / mo',
  api_calls: 'API Calls / mo (planned — not yet metered)',
};

function formatUsd(minor: number) {
  if (!minor) return '$0';
  const d = Math.floor(minor / 100);
  const c = Math.abs(minor % 100);
  return c === 0 ? `$${d}` : `$${d}.${String(c).padStart(2, '0')}`;
}

function formatMetricValue(metric: string, val: number) {
  if (metric === 'storage_bytes') {
    const gb = val / (1024 * 1024 * 1024);
    if (gb >= 1) return `${gb % 1 === 0 ? gb : gb.toFixed(1)} GB`;
    return `${Math.round(val / (1024 * 1024))} MB`;
  }
  return val.toLocaleString('en-US');
}

const SCOPE_LABELS: Record<WorkspaceScope, string> = {
  personal: 'Personal / Creator',
  server: 'Server OS (FiveM)',
  organization: 'Organization / Studio',
  community: 'Community OS',
};

const STATUS_BADGE_CLASSES: Record<string, string> = {
  active: 'text-emerald-300',
  trialing: 'text-blue-300',
  past_due: 'text-amber-300',
  incomplete: 'text-amber-300',
  paused: 'text-slate-300',
  canceled: 'text-rose-300',
  free: 'text-slate-300',
};

function formatDate(iso: string | null | undefined, locale: 'en' | 'ar' = 'en') {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString(locale === 'ar' ? 'ar' : 'en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

export function BillingView() {
  const { isAuthenticated, authReady, apiFetch } = useAuth();
  const [plans, setPlans] = useState<PlanCard[]>([]);
  const [roleMappings, setRoleMappings] = useState<RoleMappingRow[]>([]);
  const [whopProductName, setWhopProductName] = useState<string>('SIDEQUEST NETWORK Membership');
  const [provider, setProvider] = useState<ProviderState | null>(null);
  const [account, setAccount] = useState<BillingAccountState | null>(null);
  const [previewRole, setPreviewRole] = useState<string>('Player');
  const [selectedWs, setSelectedWs] = useState<{ workspaceType: WorkspaceScope; workspaceId: number }>({
    workspaceType: 'personal',
    workspaceId: 0,
  });
  const [upgradeModal, setUpgradeModal] = useState<UpgradeModalContext | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [busyPlanId, setBusyPlanId] = useState<string | null>(null);
  const [verifyingWhop, setVerifyingWhop] = useState<boolean>(false);
  const [meRoles, setMeRoles] = useState<string[]>([]);
  const [whopVerifyResult, setWhopVerifyResult] = useState<{
    ok: boolean;
    blocked: boolean;
    checkedCount: number;
    discoveredProductIds?: string[];
    variants?: Array<{
      planId: string;
      whopPlanId: string | null;
      productId: string | null;
      expectedPriceMinor: number;
      actualPriceMinor: number | null;
      currency: string | null;
      billingType: string | null;
      billingPeriodDays: number | null;
      ok: boolean;
      reason: string | null;
    }>;
    issues: Array<{ planId: string; whopPlanId: string | null; reason: string }>;
    missingConfigVars?: string[];
  } | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [requestedWsId, setRequestedWsId] = useState<string | null>(null);
  const [explicitTenantId, setExplicitTenantId] = useState<number | null>(null);
  const [appliedInitialWs, setAppliedInitialWs] = useState<boolean>(false);
  const [returnOrderRef, setReturnOrderRef] = useState<string | null>(null);
  const [returnedFromWhop, setReturnedFromWhop] = useState<boolean>(false);
  const [returnPollCount, setReturnPollCount] = useState<number>(0);
  const [resumePortalUrl, setResumePortalUrl] = useState<string | null>(null);
  const [uiLocale, setUiLocale] = useState<'en' | 'ar'>('en');
  const loadSeqRef = useRef<number>(0);
  const abortRef = useRef<AbortController | null>(null);
  const authed = isAuthenticated;
  const isPlatformAdmin = Boolean(
    account?.userRoles?.includes('SIDEQUEST Administrator') ||
      meRoles.includes('SIDEQUEST Administrator')
  );

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const raf = window.requestAnimationFrame(() => {
      const lang = (document.documentElement.lang || '').toLowerCase();
      if (lang.startsWith('ar') || document.documentElement.dir === 'rtl') {
        setUiLocale('ar');
      }
    });
    return () => window.cancelAnimationFrame(raf);
  }, []);

  const loadBilling = useCallback(async () => {
    // Sequence token + AbortController prevent stale responses from Tenant A overwriting Tenant B (Item 51).
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const seq = ++loadSeqRef.current;

    setLoading(true);
    try {
      const catRes = await fetch('/api/billing/catalog', { cache: 'no-store', signal: controller.signal });
      const catJson = await catRes.json().catch(() => ({}));
      if (seq !== loadSeqRef.current) return;
      if (catRes.ok) {
        setPlans(Array.isArray(catJson.plans) ? catJson.plans : []);
        setRoleMappings(Array.isArray(catJson.roleMappings) ? catJson.roleMappings : []);
        if (typeof catJson.whopProductName === 'string') {
          setWhopProductName(catJson.whopProductName);
        }
        setProvider(catJson.provider || null);
      }

      if (!isAuthenticated) {
        setAccount(null);
        setMeRoles([]);
        return;
      }

      const meRes = await apiFetch('/api/me', { cache: 'no-store', signal: controller.signal }).catch(() => null);
      if (seq !== loadSeqRef.current) return;
      if (meRes?.ok) {
        const meJson = await meRes.json().catch(() => ({}));
        if (Array.isArray(meJson?.user?.roles)) {
          setMeRoles(meJson.user.roles);
        }
      }

      const params = new URLSearchParams();
      params.set('workspaceType', selectedWs.workspaceType);
      if (selectedWs.workspaceType !== 'personal' && selectedWs.workspaceId > 0) {
        params.set('workspaceId', String(selectedWs.workspaceId));
      }
      const accRes = await apiFetch(`/api/billing?${params.toString()}`, {
        cache: 'no-store',
        signal: controller.signal,
      });
      if (seq !== loadSeqRef.current) return;
      if (accRes.ok) {
        const accJson = (await accRes.json()) as BillingAccountState;
        if (seq !== loadSeqRef.current) return;
        setAccount(accJson);
      } else if (accRes.status !== 401) {
        const errJson = await accRes.json().catch(() => ({}));
        setErrorMsg(
          isPlatformAdmin
            ? errJson.error || 'Billing tables are not ready on this database.'
            : 'Billing details are temporarily unavailable. The Free ($0) plan remains active.'
        );
      }
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError' || seq !== loadSeqRef.current) return;
      setErrorMsg('Failed to load Whop billing catalog.');
    } finally {
      if (seq === loadSeqRef.current) {
        setLoading(false);
      }
    }
  }, [apiFetch, isAuthenticated, isPlatformAdmin, selectedWs.workspaceId, selectedWs.workspaceType]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const sp = new URLSearchParams(window.location.search);
    const ord = sp.get('order')?.trim() || null;
    const ret = sp.get('returned') === '1';
    const wsParam = sp.get('workspace')?.trim() || null;
    const parsedTenant = parseTenantContextFromParams(sp);
    if (!ord && !ret && !wsParam && !parsedTenant) return;
    const id = window.setTimeout(() => {
      if (ord) setReturnOrderRef(ord);
      if (ret) setReturnedFromWhop(true);
      if (parsedTenant) {
        setSelectedWs({
          workspaceType: parsedTenant.type,
          workspaceId: parsedTenant.type === 'personal' ? 0 : parsedTenant.id ?? 0,
        });
        if (parsedTenant.type !== 'personal' && parsedTenant.id && parsedTenant.id > 0) {
          setExplicitTenantId(parsedTenant.id);
          setAppliedInitialWs(true);
        }
      }
      if (wsParam) {
        setRequestedWsId(wsParam);
        const def = getWorkspaceDef(wsParam);
        if (def && !parsedTenant) {
          setSelectedWs({ workspaceType: def.billingScope, workspaceId: 0 });
        }
        const defaultRoleByWs: Record<string, string> = {
          player: 'Player',
          server_os: 'Server Owner',
          creator_hub: 'Creator',
          developer_workbench: 'Developer',
          community_os: 'Community Owner',
          asset_studio: '3D Artist',
          managed_ops: 'Managed Provider',
        };
        if (defaultRoleByWs[wsParam]) {
          setPreviewRole(defaultRoleByWs[wsParam]);
        }
      }
    }, 0);
    return () => window.clearTimeout(id);
  }, []);

  useEffect(() => {
    if (!requestedWsId || appliedInitialWs || !account || account.workspaces.length === 0) return;
    const def = getWorkspaceDef(requestedWsId);
    const targetScope = selectedWs.workspaceType || def.billingScope;
    const resolution = resolveExplicitTenantSelection(
      account.workspaces,
      targetScope,
      explicitTenantId
    );
    const id = window.setTimeout(() => {
      setAppliedInitialWs(true);
      // Only auto-bind when unambiguous (single match or exact ID). Never silently pick first of many!
      if (resolution.status === 'resolved' && resolution.tenant) {
        setSelectedWs({
          workspaceType: resolution.tenant.workspaceType,
          workspaceId: resolution.tenant.workspaceId,
        });
      }
    }, 0);
    return () => window.clearTimeout(id);
  }, [requestedWsId, appliedInitialWs, account, selectedWs.workspaceType, explicitTenantId]);

  useEffect(() => {
    if (!authReady) return;
    const id = window.setTimeout(() => {
      void loadBilling();
    }, 0);
    return () => window.clearTimeout(id);
  }, [authReady, loadBilling]);

  const matchedReturnOrder = returnOrderRef
    ? account?.orders.find((o) => o.orderRef === returnOrderRef) ?? null
    : null;
  const terminalOrderStatuses = ['succeeded', 'failed', 'canceled', 'refunded', 'disputed', 'amount_mismatch', 'currency_mismatch'];
  const returnOrderIsTerminal = matchedReturnOrder
    ? terminalOrderStatuses.includes(matchedReturnOrder.status)
    : false;

  // Bounded polling ONLY to observe server-side Whop webhook verification (NEVER grants access from URL)
  useEffect(() => {
    if (!isAuthenticated || !returnedFromWhop || !returnOrderRef || returnOrderIsTerminal || returnPollCount >= 10) {
      return;
    }
    const timer = window.setTimeout(() => {
      setReturnPollCount((c) => c + 1);
      void loadBilling();
    }, 3000);
    return () => window.clearTimeout(timer);
  }, [isAuthenticated, returnedFromWhop, returnOrderRef, returnOrderIsTerminal, returnPollCount, loadBilling]);

  const handleSelectPlan = async (plan: PlanCard) => {
    setBusyPlanId(plan.planId);
    setErrorMsg(null);
    setFeedback(null);
    try {
      const targetScope: WorkspaceScope =
        account && plan.allowedWorkspaceScopes.includes(account.activeWorkspace.workspaceType)
          ? account.activeWorkspace.workspaceType
          : plan.workspaceScope;
      const targetWorkspaceId =
        targetScope === 'personal'
          ? undefined
          : account?.activeWorkspace.workspaceType === targetScope && account.activeWorkspace.workspaceId > 0
          ? account.activeWorkspace.workspaceId
          : undefined;

      if (targetScope !== 'personal' && !targetWorkspaceId) {
        setErrorMsg(
          `Select a specific ${SCOPE_LABELS[targetScope] || targetScope} entity before starting checkout.`
        );
        setBusyPlanId(null);
        return;
      }

      const res = await apiFetch('/api/billing', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'create_checkout',
          planId: plan.planId,
          workspaceType: targetScope,
          workspaceId: targetWorkspaceId,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(json.error || 'Unable to start Whop checkout.');
        return;
      }
      if (res.status === 202 || json.scheduledDowngrade) {
        const effectiveLabel = json.effectiveAt
          ? new Date(json.effectiveAt).toLocaleDateString()
          : 'the end of your current paid period';
        setFeedback(`Downgrade to Free scheduled for ${effectiveLabel}. Your paid access remains active until then.`);
        setUpgradeModal(null);
        void loadBilling();
      } else if (json.freePlanActivated) {
        setFeedback(`Activated ${plan.name} ($0/mo).`);
        setUpgradeModal(null);
        void loadBilling();
      } else if (typeof json.checkoutUrl === 'string' && /^https?:\/\//i.test(json.checkoutUrl.trim())) {
        window.location.assign(json.checkoutUrl.trim());
      } else {
        setErrorMsg('Received an invalid checkout redirect URL from the server.');
      }
    } catch {
      setErrorMsg('Network error while starting checkout. Please check your connection and retry.');
    } finally {
      setBusyPlanId(null);
    }
  };

  const handleCancelRenewal = async (subscriptionId: number) => {
    setErrorMsg(null);
    setFeedback(null);
    setResumePortalUrl(null);
    try {
      const res = await apiFetch('/api/billing', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'cancel_subscription', subscriptionId }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(json.error || 'Could not cancel renewal.');
        return;
      }
      setFeedback('Auto-renewal canceled. Your paid access remains active until the end of the current paid period.');
      void loadBilling();
    } catch {
      setErrorMsg('Network error while canceling renewal. Please retry.');
    }
  };

  const handleResumeRenewal = async (subscriptionId: number) => {
    setErrorMsg(null);
    setFeedback(null);
    setResumePortalUrl(null);
    try {
      const res = await apiFetch('/api/billing', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'resume_subscription', subscriptionId }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (typeof json.portalUrl === 'string' && /^https:\/\//i.test(json.portalUrl)) {
          setResumePortalUrl(json.portalUrl);
        }
        setErrorMsg(json.error || 'Could not resume renewal automatically.');
        return;
      }
      setFeedback('Auto-renewal resumed for this workspace subscription.');
      void loadBilling();
    } catch {
      setErrorMsg('Network error while resuming renewal. Please retry.');
    }
  };

  const handleVerifyWhopCatalog = async () => {
    setVerifyingWhop(true);
    setErrorMsg(null);
    setWhopVerifyResult(null);
    try {
      const res = await apiFetch('/api/billing', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'verify_whop_catalog' }),
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok || res.status === 503) {
        if (typeof json.checkedCount === 'number') {
          setWhopVerifyResult(json);
        } else {
          setErrorMsg(json.error || 'Whop verification unavailable.');
        }
      } else {
        setErrorMsg(json.error || 'Whop verification failed.');
      }
    } catch {
      setErrorMsg('Network error while verifying Whop catalog. Please retry.');
    } finally {
      setVerifyingWhop(false);
    }
  };

  // Strict role-aware pricing resolution:
  // - Authenticated users with loaded account: use ONLY server-computed `roleAwarePricing` from DB roles + workspace membership.
  // - Signed-out visitors OR signed-in users while billing DB migration is pending (account === null): show read-only role preview.
  const activeRoleMapping = roleMappings.find((m) => m.userType === previewRole) || roleMappings[0] || null;
  const serverRolePricing = authed && account ? account.roleAwarePricing ?? null : null;
  const usePreviewFallback = !authed || !account;

  const previewPrimaryPaidPlanId = activeRoleMapping && !activeRoleMapping.isSeatRole
    ? activeRoleMapping.defaultPlanId !== 'free'
      ? activeRoleMapping.defaultPlanId
      : activeRoleMapping.allowedPlanIds.find((id) => id !== 'free') || null
    : null;

  const displayedPlans: PlanCard[] = !usePreviewFallback
    ? serverRolePricing
      ? serverRolePricing.visiblePlans.map((vp) => plans.find((p) => p.planId === vp.planId) || vp)
      : account?.recommendedPlans?.map((rec) => plans.find((p) => p.planId === rec.planId) || rec) || []
    : activeRoleMapping && activeRoleMapping.isSeatRole
    ? []
    : activeRoleMapping
    ? plans.filter((p) => p.planId === 'free' || (previewPrimaryPaidPlanId && p.planId === previewPrimaryPaidPlanId))
    : [];

  const isSeatPreview = usePreviewFallback && Boolean(activeRoleMapping?.isSeatRole);
  const isIncludedSeatMode =
    (!usePreviewFallback && serverRolePricing?.mode === 'included_seat') || isSeatPreview;
  const hideCheckoutForSeat =
    (!usePreviewFallback && serverRolePricing?.mode === 'included_seat' && !serverRolePricing.canCheckout) ||
    isSeatPreview;

  const openQuotaUpgradeModal = (q: BillingAccountState['quotas'][number]) => {
    const scope = account?.activeWorkspace.workspaceType || 'personal';
    const currentRank = plans.find((p) => p.planId === account?.currentPlan.planId)?.rank ?? 0;
    const raisingCandidates = [...plans]
      .filter(
        (p) =>
          !p.isFree &&
          p.allowedWorkspaceScopes.includes(scope) &&
          p.rank >= currentRank &&
          Number(p.quotas?.[q.metric] ?? 0) > q.limit
      )
      .sort((a, b) => a.monthlyPriceMinor - b.monthlyPriceMinor);
    const paidPlan =
      raisingCandidates[0] ||
      displayedPlans.find((p) => !p.isFree && Number(p.quotas?.[q.metric] ?? 0) > q.limit) ||
      displayedPlans.find((p) => !p.isFree && p.planId !== account?.currentPlan.planId) ||
      displayedPlans.find((p) => !p.isFree) ||
      null;
    const severity: '80' | '95' | '100' =
      q.limit <= 0 ? '100' : q.percent >= 100 ? '100' : q.percent >= 95 ? '95' : '80';
    const targetLimit = paidPlan ? Number(paidPlan.quotas?.[q.metric] ?? 0) : 0;
    setUpgradeModal({
      featureName: METRIC_LABELS[q.metric] || q.metric,
      reason:
        q.limit <= 0
          ? `${METRIC_LABELS[q.metric] || q.metric} is not included on ${account?.currentPlan.name || 'Free'}.${paidPlan && targetLimit > 0 ? ` ${paidPlan.name} unlocks ${formatMetricValue(q.metric, targetLimit)}.` : ''}`
          : severity === '100'
          ? `You reached 100% of your monthly ${METRIC_LABELS[q.metric] || q.metric} limit.${paidPlan && targetLimit > q.limit ? ` ${paidPlan.name} raises this limit to ${formatMetricValue(q.metric, targetLimit)}.` : ''} New operations for this quota are paused without deleting data or surprise overages.`
          : `You used ${q.percent}% of your monthly ${METRIC_LABELS[q.metric] || q.metric} allowance.${paidPlan && targetLimit > q.limit ? ` ${paidPlan.name} raises this limit to ${formatMetricValue(q.metric, targetLimit)}.` : ''}`,
      currentPlanName: account?.currentPlan.name || 'Free',
      requiredPlanId: paidPlan?.planId || 'player_plus',
      requiredPlanName: paidPlan?.name || 'Higher Plan',
      requiredPlanPriceFormatted: paidPlan?.monthlyPriceFormatted || '$2.99',
      usageSeverity: severity,
      usageSummary:
        q.limit <= 0 ? 'Not included' : `${formatMetricValue(q.metric, q.used)} / ${formatMetricValue(q.metric, q.limit)}`,
      isIncludedSeat: hideCheckoutForSeat,
      checkoutBlocked: paidPlan ? !provider?.configured || !paidPlan.whopConfigured : false,
      workspaceType: account?.activeWorkspace.workspaceType,
      workspaceId: account?.activeWorkspace.workspaceId,
      locale: uiLocale,
    });
  };

  const missingVars = Array.from(
    new Set([...(provider?.missingConfigVars || []), ...(provider?.missingPlanMappings || [])])
  );

  return (
    <div dir={uiLocale === 'ar' ? 'rtl' : 'ltr'} className="min-h-screen bg-[#0B1120] text-slate-100">
      <div className="max-w-5xl mx-auto px-4 sm:px-6 py-8 space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-3 mb-2">
              <Link href="/workspace" className="inline-flex items-center gap-1.5 text-xs text-blue-400 hover:underline">
                <ArrowLeft className="w-3.5 h-3.5" /> Back to Workspace
              </Link>
              <Link href="/settings" className="inline-flex items-center gap-1.5 text-xs text-slate-400 hover:text-slate-200 hover:underline">
                Settings
              </Link>
            </div>
            <h1 className="font-display text-2xl font-bold flex items-center gap-2">
              <CreditCard className="w-6 h-6 text-blue-500 shrink-0" />
              Settings &gt; Billing
            </h1>
            <p className="text-xs text-slate-400 mt-1 max-w-2xl">
              Powered by one Whop product (<span className="text-slate-200 font-medium">{whopProductName}</span>).
              You only see the plan relevant to your verified role or selected workspace. Team members, staff, and moderators never pay separately for included seats.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {isPlatformAdmin && (
              <button
                type="button"
                disabled={verifyingWhop}
                onClick={() => void handleVerifyWhopCatalog()}
                className="px-3.5 py-2 rounded-lg border border-blue-500/40 bg-blue-500/10 text-blue-200 text-xs font-medium hover:bg-blue-500/20 disabled:opacity-50"
              >
                {verifyingWhop ? 'Verifying Whop...' : 'Verify Whop Variants'}
              </button>
            )}
            {!authed && (
              <Link href="/auth" className="px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-medium hover:bg-blue-500">
                Sign in to manage billing
              </Link>
            )}
          </div>
        </div>

        {/* 3-Layer Separation Strip: eliminates confusion between SaaS, Free Resources, and $15/10-tool Bundles */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <div className="rounded-xl border border-blue-500/40 bg-blue-500/10 p-3.5 space-y-1">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-white">1. Workspace SaaS Plans</span>
              <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-blue-500/20 text-blue-200">MONTHLY</span>
            </div>
            <p className="text-[11px] text-slate-300 leading-snug">
              Per-workspace subscriptions ({PLAN_CATALOG.map((p) => `${formatMinorUsd(p.monthlyPriceMinor)} ${p.name}`).join(', ')}). Managed on this page.
            </p>
          </div>
          <Link
            href="/resources/collection"
            className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 hover:bg-emerald-500/15 p-3.5 space-y-1 transition-colors"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-emerald-100">2. FiveM Server Resources</span>
              <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-200">FREE MIT</span>
            </div>
            <p className="text-[11px] text-emerald-100/80 leading-snug">
              Open-source FXServer scripts ($0). Zero Whop locks, zero obfuscation, no Cfx entitlement required.
            </p>
          </Link>
          <Link
            href="/developer-products"
            className="rounded-xl border border-indigo-500/35 bg-indigo-500/10 hover:bg-indigo-500/15 p-3.5 space-y-1 transition-colors"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-indigo-100">3. Developer Tool Bundles</span>
              <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-indigo-500/20 text-indigo-200">$100 / 6 MO</span>
            </div>
            <p className="text-[11px] text-indigo-100/80 leading-snug">
              10 standalone category bundles (10 tools each). $100 USD every 6 months via Whop per category bundle.
            </p>
          </Link>
        </div>

        {whopVerifyResult && (
          <div
            role="status"
            className={`rounded-xl border p-4 text-xs space-y-2.5 ${
              whopVerifyResult.ok
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
                : 'border-amber-500/40 bg-amber-500/10 text-amber-200'
            }`}
          >
            <p className="font-semibold">
              {whopVerifyResult.ok
                ? `Whop Single-Product Integrity Verified (${whopVerifyResult.checkedCount} paid/configured variants matched)`
                : whopVerifyResult.blocked
                ? `Whop Variants Inspected (${whopVerifyResult.checkedCount}) — Missing Server Env Vars`
                : `Whop Variant Issues Found (${whopVerifyResult.issues.length})`}
            </p>
            {whopVerifyResult.discoveredProductIds && whopVerifyResult.discoveredProductIds.length > 0 && (
              <p className="font-mono text-[11px] text-slate-200">
                Discovered <span className="font-semibold">WHOP_PRODUCT_ID</span>:{' '}
                {whopVerifyResult.discoveredProductIds.join(', ')}
              </p>
            )}
            {whopVerifyResult.missingConfigVars && whopVerifyResult.missingConfigVars.length > 0 && (
              <p className="font-mono text-[11px]">
                Missing: {whopVerifyResult.missingConfigVars.join(', ')}
              </p>
            )}
            {whopVerifyResult.variants && whopVerifyResult.variants.length > 0 && (
              <div className="overflow-x-auto rounded-lg border border-slate-700/70 bg-[#0B1120]/70">
                <table className="w-full text-[11px] font-mono text-left">
                  <thead className="border-b border-slate-800 text-slate-400">
                    <tr>
                      <th className="px-2.5 py-1.5">Plan</th>
                      <th className="px-2.5 py-1.5">Variant ID</th>
                      <th className="px-2.5 py-1.5">Product ID</th>
                      <th className="px-2.5 py-1.5">Price (Actual / Expected)</th>
                      <th className="px-2.5 py-1.5">Period</th>
                      <th className="px-2.5 py-1.5">Check</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {whopVerifyResult.variants.map((v) => (
                      <tr key={v.planId}>
                        <td className="px-2.5 py-1.5 text-white">{v.planId}</td>
                        <td className="px-2.5 py-1.5 text-slate-300">{v.whopPlanId || '—'}</td>
                        <td className="px-2.5 py-1.5 text-slate-300">{v.productId || '—'}</td>
                        <td className="px-2.5 py-1.5">
                          {v.actualPriceMinor === null ? '—' : formatUsd(v.actualPriceMinor)}{' '}
                          {v.currency || ''} / {formatUsd(v.expectedPriceMinor)} USD
                        </td>
                        <td className="px-2.5 py-1.5">
                          {v.billingType || '—'} {v.billingPeriodDays ? `(${v.billingPeriodDays}d)` : ''}
                        </td>
                        <td className={`px-2.5 py-1.5 font-semibold ${v.ok ? 'text-emerald-400' : 'text-rose-400'}`}>
                          {v.ok ? 'OK' : 'ISSUE'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {whopVerifyResult.issues.length > 0 && (
              <ul className="list-disc pl-5 space-y-1">
                {whopVerifyResult.issues.map((issue, idx) => (
                  <li key={`${issue.planId}-${idx}`}>
                    <span className="font-mono">{issue.planId}</span>: {issue.reason}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {provider && !provider.configured && (
          <div role="alert" className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-xs text-amber-200 flex items-start gap-3">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-400" />
            <div className="space-y-1">
              {isPlatformAdmin ? (
                <>
                  <p className="font-semibold">Whop Payment Gateway: Awaiting Product &amp; Variant IDs</p>
                  <p className="text-amber-200/80">
                    Missing server configuration:{' '}
                    <span className="inline-flex flex-wrap gap-1.5 align-middle my-1">
                      {missingVars.map((v) => (
                        <span key={v} className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-500/30 whitespace-nowrap">
                          {v}
                        </span>
                      ))}
                    </span>{' '}
                    Free ($0) remains active until configured.
                  </p>
                </>
              ) : (
                <>
                  <p className="font-semibold">Paid Checkout Temporarily Unavailable</p>
                  <p className="text-amber-200/80">
                    Online upgrades are currently being finalized. Your Free ($0) plan remains active with no charges.
                  </p>
                </>
              )}
            </div>
          </div>
        )}

        {(returnedFromWhop || returnOrderRef) && (
          <div
            role="status"
            data-testid="whop-return-banner"
            className={`rounded-xl border p-4 text-xs flex items-start justify-between gap-3 ${
              matchedReturnOrder?.status === 'succeeded'
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
                : matchedReturnOrder && ['failed', 'canceled', 'refunded', 'disputed', 'amount_mismatch', 'currency_mismatch'].includes(matchedReturnOrder.status)
                ? 'border-rose-500/40 bg-rose-500/10 text-rose-200'
                : 'border-blue-500/40 bg-blue-500/10 text-blue-200'
            }`}
          >
            <div className="flex items-start gap-2.5">
              {matchedReturnOrder?.status === 'succeeded' ? (
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-400" />
              ) : matchedReturnOrder && returnOrderIsTerminal ? (
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
              ) : (
                <Clock className="w-4 h-4 shrink-0 mt-0.5 text-blue-400" />
              )}
              <div className="space-y-1">
                <p className="font-semibold">
                  {matchedReturnOrder?.status === 'succeeded'
                    ? 'Payment Confirmed by Server & Whop Webhook'
                    : matchedReturnOrder?.status === 'canceled'
                    ? 'Checkout Canceled — No Charge Was Confirmed'
                    : matchedReturnOrder?.status === 'failed'
                    ? 'Payment Failed — Plan Was Not Activated'
                    : matchedReturnOrder && returnOrderIsTerminal
                    ? `Order Status: ${matchedReturnOrder.status.toUpperCase()} — Plan Not Activated`
                    : 'Payment Return Received — Awaiting Verified Whop Confirmation'}
                </p>
                <p className="opacity-90 leading-relaxed">
                  {returnOrderRef ? (
                    <>Order <span className="font-mono">{returnOrderRef}</span>. </>
                  ) : null}
                  {matchedReturnOrder?.status === 'succeeded'
                    ? `Your ${matchedReturnOrder.catalogPriceId} plan is now active and verified server-side.`
                    : matchedReturnOrder && returnOrderIsTerminal
                    ? 'No features were granted for this order. Contact support or retry checkout if needed.'
                    : 'Access is NEVER granted from the return URL alone. We are checking for the signed Whop webhook confirmation.'}
                </p>
                {!returnOrderIsTerminal && returnOrderRef && isAuthenticated && (
                  <p className="text-[11px] font-mono opacity-80">
                    {returnPollCount < 10
                      ? `Checking server status (${returnPollCount}/10)...`
                      : 'Stopped auto-checking. Refresh manually once Whop finishes processing.'}
                  </p>
                )}
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {!returnOrderIsTerminal && isAuthenticated && (
                <button
                  type="button"
                  onClick={() => {
                    setReturnPollCount(0);
                    void loadBilling();
                  }}
                  className="px-2.5 py-1 rounded-md border border-current/30 text-[11px] font-medium hover:bg-white/10"
                >
                  Refresh Status
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setReturnOrderRef(null);
                  setReturnedFromWhop(false);
                }}
                className="px-2 py-1 rounded-md text-[11px] opacity-75 hover:opacity-100"
                aria-label="Dismiss payment status banner"
              >
                Dismiss
              </button>
            </div>
          </div>
        )}

        {errorMsg && (
          <div role="alert" className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-300">
            {errorMsg}
          </div>
        )}
        {feedback && (
          <div role="status" className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-300 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" /> {feedback}
          </div>
        )}

        {authed && account && (
          <div className="space-y-4">
            <div className="rounded-xl border border-slate-800 bg-[#111827] p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-display text-sm font-semibold flex items-center gap-2">
                    <ShieldCheck className="w-4 h-4 text-emerald-400" />
                    Current Plan — {account.activeWorkspace.name}
                  </h2>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Period: {formatDate(account.currentPlan.billingCycleStart, uiLocale)} → {formatDate(account.currentPlan.renewalDate, uiLocale)} (UTC)
                  </p>
                </div>
                {account.workspaces.length > 1 && (
                  <select
                    aria-label="Select billing workspace"
                    value={
                      account.workspaceSelectionRequired
                        ? ''
                        : `${account.activeWorkspace.workspaceType}:${account.activeWorkspace.workspaceId}`
                    }
                    onChange={(e) => {
                      if (!e.target.value) return;
                      const [wsType, wsId] = e.target.value.split(':');
                      const nextId = Number(wsId) || 0;
                      setExplicitTenantId(nextId > 0 ? nextId : null);
                      setSelectedWs({ workspaceType: wsType as WorkspaceScope, workspaceId: nextId });
                    }}
                    className="px-3 py-1.5 rounded-lg border border-slate-700 bg-[#0B1120] text-xs text-slate-100"
                  >
                    {account.workspaceSelectionRequired && (
                      <option value="">Choose an entity to manage billing...</option>
                    )}
                    {account.workspaces.map((ws) => (
                      <option key={`${ws.workspaceType}:${ws.workspaceId}`} value={`${ws.workspaceType}:${ws.workspaceId}`}>
                        {ws.name} — {SCOPE_LABELS[ws.workspaceType] || ws.workspaceType}
                      </option>
                    ))}
                  </select>
                )}
              </div>

              {account.workspaceSelectionRequired && (
                <div role="alert" className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-200 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-400" />
                  <p>
                    Multiple entities match this billing scope. Select the exact organization, server, or community above before viewing quotas or starting checkout.
                  </p>
                </div>
              )}

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                <div className="rounded-lg border border-slate-800 bg-[#0B1120]/60 p-3">
                  <div className="text-[10px] uppercase text-slate-400">Plan</div>
                  <div className="font-display text-base font-bold text-white mt-0.5">{account.currentPlan.name}</div>
                </div>
                <div className="rounded-lg border border-slate-800 bg-[#0B1120]/60 p-3">
                  <div className="text-[10px] uppercase text-slate-400">Monthly Price</div>
                  <div className="font-mono text-base font-bold text-white mt-0.5">{formatUsd(account.currentPlan.monthlyPriceMinor)}/mo</div>
                </div>
                <div className="rounded-lg border border-slate-800 bg-[#0B1120]/60 p-3">
                  <div className="text-[10px] uppercase text-slate-400">Status</div>
                  <div className={`font-mono text-xs font-semibold uppercase mt-1 ${STATUS_BADGE_CLASSES[account.currentPlan.status] || 'text-slate-300'}`}>
                    {account.currentPlan.status}{account.currentPlan.cancelAtPeriodEnd ? ' (ends period)' : ''}
                  </div>
                </div>
                <div className="rounded-lg border border-slate-800 bg-[#0B1120]/60 p-3">
                  <div className="text-[10px] uppercase text-slate-400">
                    {account.currentPlan.cancelAtPeriodEnd ? 'Ends On (UTC)' : 'Next Renewal (UTC)'}
                  </div>
                  <div className="font-mono text-sm font-semibold text-white mt-1">{formatDate(account.currentPlan.renewalDate, uiLocale)}</div>
                </div>
              </div>

              {account.currentPlan.subscriptionId && account.currentPlan.monthlyPriceMinor > 0 && account.activeWorkspace.isOwner && (
                <div className="flex flex-wrap items-center gap-2">
                  {!account.currentPlan.cancelAtPeriodEnd ? (
                    <button
                      type="button"
                      onClick={() => void handleCancelRenewal(account.currentPlan.subscriptionId!)}
                      className="px-3 py-1.5 rounded-lg border border-rose-500/40 text-xs text-rose-300 hover:bg-rose-500/10"
                    >
                      Cancel Renewal
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void handleResumeRenewal(account.currentPlan.subscriptionId!)}
                      className="px-3 py-1.5 rounded-lg border border-emerald-500/40 text-xs text-emerald-300 hover:bg-emerald-500/10"
                    >
                      Resume Renewal
                    </button>
                  )}
                  {resumePortalUrl && (
                    <a
                      href={resumePortalUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-3 py-1.5 rounded-lg border border-blue-500/40 text-xs text-blue-300 hover:bg-blue-500/10"
                    >
                      Open Whop Billing Portal
                    </a>
                  )}
                </div>
              )}

              {account.coveredByTeamSubscriptions.length > 0 && !hideCheckoutForSeat && (
                <div className="rounded-lg border border-blue-500/30 bg-blue-500/10 p-3 text-xs text-blue-200 flex items-start gap-2">
                  <Users className="w-4 h-4 shrink-0 mt-0.5" />
                  <p>
                    You are covered as an included team seat in {account.coveredByTeamSubscriptions.length} workspace(s).
                    Switch the workspace selector above to view included seat status.
                  </p>
                </div>
              )}

              {account.subscriptions.length > 0 && (
                <div className="rounded-lg border border-slate-800 bg-[#0B1120]/50 p-3 space-y-2 text-xs">
                  <p className="text-[11px] font-semibold text-slate-300">
                    Persisted Workspace Subscriptions ({account.subscriptions.length}) — switching workspaces never cancels or merges these plans:
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {account.subscriptions.map((sub) => {
                      const matchedWs = account.workspaces.find(
                        (w) => w.workspaceType === sub.workspaceType && w.workspaceId === sub.workspaceId
                      );
                      const isActiveSelection =
                        account.activeWorkspace.workspaceType === sub.workspaceType &&
                        account.activeWorkspace.workspaceId === sub.workspaceId;
                      return (
                        <button
                          key={sub.id}
                          type="button"
                          onClick={() =>
                            setSelectedWs({
                              workspaceType: sub.workspaceType as WorkspaceScope,
                              workspaceId: sub.workspaceId,
                            })
                          }
                          className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-mono transition-colors ${
                            isActiveSelection
                              ? 'border-blue-500 bg-blue-500/20 text-white'
                              : 'border-slate-700 bg-[#111827] text-slate-300 hover:border-blue-500/50'
                          }`}
                        >
                          {matchedWs ? matchedWs.name : `${sub.workspaceType} #${sub.workspaceId}`}: {sub.catalogPriceId} ({sub.status})
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="rounded-xl border border-slate-800 bg-[#111827] p-5 space-y-3">
                <h2 className="font-display text-sm font-semibold flex items-center gap-2">
                  <Layers className="w-4 h-4 text-blue-400" /> Usage &amp; Remaining Quota
                </h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-h-[340px] overflow-y-auto pr-1">
                  {account.quotas.map((q) => {
                    const isNotIncluded = q.limit <= 0;
                    const isPlannedMetering = q.metric === 'api_calls';
                    const warnState =
                      isNotIncluded || isPlannedMetering
                        ? null
                        : q.percent >= 100
                        ? '100'
                        : q.percent >= 95
                        ? '95'
                        : q.percent >= 80
                        ? '80'
                        : null;
                    return (
                      <div key={q.metric} className="space-y-1 text-xs">
                        <div className="flex justify-between gap-2 text-[11px]">
                          <span className="text-slate-300 truncate">{METRIC_LABELS[q.metric] || q.metric}</span>
                          <span className="font-mono text-slate-400 shrink-0">
                            {isNotIncluded
                              ? 'Not included'
                              : `${formatMetricValue(q.metric, q.used)} / ${formatMetricValue(q.metric, q.limit)}`}
                          </span>
                        </div>
                        <div className="h-1.5 rounded-full bg-slate-800 overflow-hidden">
                          <div
                            className={`h-full ${
                              isNotIncluded
                                ? 'bg-slate-700'
                                : isPlannedMetering
                                ? 'bg-slate-500'
                                : warnState === '100'
                                ? 'bg-rose-500'
                                : warnState === '95' || warnState === '80'
                                ? 'bg-amber-400'
                                : 'bg-blue-500'
                            }`}
                            style={{ width: `${isNotIncluded ? 0 : Math.min(100, q.percent)}%` }}
                          />
                        </div>
                        <div className="flex items-center justify-between gap-2 text-[10px]">
                          <span className="text-slate-500 font-mono">
                            {isNotIncluded
                              ? 'Upgrade to unlock'
                              : isPlannedMetering
                              ? 'Planned metering — not hard-capped yet'
                              : `Remaining: ${formatMetricValue(q.metric, q.remaining)}`}
                          </span>
                          {(warnState || isNotIncluded) && (
                            <button
                              type="button"
                              onClick={() => openQuotaUpgradeModal(q)}
                              className={`font-semibold underline ${
                                warnState === '100' ? 'text-rose-400' : 'text-amber-300'
                              }`}
                            >
                              {isNotIncluded
                                ? 'Unlock'
                                : warnState === '100'
                                ? 'Limit reached'
                                : `${warnState}% warning`}
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
                <p className="text-[10px] text-slate-500 pt-1">
                  Launch quotas are provisional and subject to unit-cost adjustment with advance notice. Warnings trigger at 80% and 95%. At 100%, only new quota-consuming actions pause — no surprise overages and no data deletion.
                </p>
              </div>

              <div className="rounded-xl border border-slate-800 bg-[#111827] p-5 space-y-4">
                <div className="space-y-2.5">
                  <h2 className="font-display text-sm font-semibold flex items-center gap-2">
                    <FileText className="w-4 h-4 text-blue-400" /> Payment History ({account.orders.length})
                  </h2>
                  {account.orders.length === 0 ? (
                    <p className="text-xs text-slate-400">No Whop payment records yet for this account.</p>
                  ) : (
                    <div className="space-y-2 max-h-44 overflow-y-auto pr-1">
                      {account.orders.map((ord) => (
                        <div key={ord.id} className="rounded-lg border border-slate-800 px-3 py-2 flex items-center justify-between gap-2 text-xs">
                          <div className="min-w-0">
                            <p className="font-mono text-[11px] text-white truncate">{ord.orderRef}</p>
                            <p className="text-[10px] text-slate-400">
                              {ord.catalogPriceId} · {account.activeWorkspace.name} · {formatDate(ord.createdAt, uiLocale)}
                            </p>
                          </div>
                          <div className="text-right shrink-0">
                            <p className="font-mono font-semibold text-white">{formatUsd(ord.amountMinor)}</p>
                            <p className="font-mono text-[10px] uppercase text-slate-400">{ord.status}</p>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {account.invoices.length > 0 && (
                  <div className="space-y-2 pt-3 border-t border-slate-800">
                    <h3 className="text-xs font-semibold text-slate-300">Invoices ({account.invoices.length})</h3>
                    <div className="space-y-1.5 max-h-32 overflow-y-auto pr-1">
                      {account.invoices.map((inv) => (
                        <div key={inv.id} className="flex items-center justify-between gap-2 text-[11px] px-2.5 py-1.5 rounded bg-[#0B1120] border border-slate-800">
                          <span className="font-mono text-slate-200">{inv.invoiceNumber}</span>
                          <span className="text-slate-400">{formatDate(inv.issuedAt, uiLocale)}</span>
                          <span className="font-mono text-white">{formatUsd(inv.amountMinor)}</span>
                          <span className="font-mono uppercase text-[10px] text-slate-400">{inv.status}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        <div className="rounded-xl border border-slate-800 bg-[#111827] p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <h2 className="font-display text-base font-semibold">
                {authed && serverRolePricing
                  ? serverRolePricing.headline
                  : `Pricing for ${activeRoleMapping?.label || 'Player'}`}
              </h2>
              <p className="text-xs text-slate-400 max-w-2xl">
                {authed && serverRolePricing
                  ? serverRolePricing.description
                  : activeRoleMapping?.billingNote ||
                    'Only the Free tier and the single paid plan matching your selected role are displayed.'}
              </p>
            </div>
            {usePreviewFallback && roleMappings.length > 0 && (
              <div className="flex flex-col gap-1">
                <label htmlFor="sq-role-preview" className="text-[10px] uppercase text-slate-400">
                  {authed ? 'Read-only preview by role' : 'Preview by role'}
                </label>
                <select
                  id="sq-role-preview"
                  value={previewRole}
                  onChange={(e) => setPreviewRole(e.target.value)}
                  className="px-3 py-1.5 rounded-lg border border-slate-700 bg-[#0B1120] text-xs text-slate-100"
                >
                  {roleMappings.map((m) => (
                    <option key={m.userType} value={m.userType}>
                      {m.label}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          {isIncludedSeatMode && (
            <div className="rounded-xl border border-blue-500/40 bg-blue-500/10 p-4 flex items-start gap-3 text-xs text-blue-100">
              <Users className="w-5 h-5 text-blue-400 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="font-semibold text-white">Access Included in Workspace Subscription</p>
                <p className="text-blue-100/90 leading-relaxed">
                  {authed && serverRolePricing?.seatMessage
                    ? serverRolePricing.seatMessage
                    : activeRoleMapping?.billingNote ||
                      'Your team seat is covered by the workspace Billing Owner. No independent subscription is required.'}
                </p>
              </div>
            </div>
          )}

          <div className="rounded-lg border border-slate-700/70 bg-slate-900/50 px-3.5 py-2.5 text-[11px] text-slate-300 leading-relaxed">
            Personal plans (Player Plus, Creator) cover your personal account only and do not unlock organization/server workspaces. Workspace plans (Community, Developer, Server, Business) cover the single selected entity only and do not automatically grant personal Clip Studio outside that entity.
          </div>

          {loading ? (
            <p className="text-xs text-slate-400 py-4">Loading your role pricing...</p>
          ) : hideCheckoutForSeat ? (
            <p className="text-xs text-slate-400">
              No independent checkout is shown for this included workspace seat role. Ask your workspace Billing Owner to manage plan upgrades.
            </p>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {displayedPlans.map((plan) => {
                const isCurrent = authed && account?.currentPlan.planId === plan.planId;
                const checkoutBlocked = !plan.isFree && (!provider?.configured || !plan.whopConfigured);
                return (
                  <div
                    key={plan.planId}
                    className={`rounded-xl border p-4 flex flex-col justify-between gap-4 ${
                      isCurrent
                        ? 'border-blue-500 bg-blue-500/10'
                        : 'border-slate-800 bg-[#0B1120]/70'
                    }`}
                  >
                    <div className="space-y-2.5">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <h3 className="font-display text-base font-bold text-white">{plan.name}</h3>
                          <p className="font-mono text-[10px] uppercase text-slate-400">{plan.workspaceScope}</p>
                        </div>
                        <span className="font-mono text-lg font-bold text-white shrink-0">
                          {plan.monthlyPriceFormatted}
                          <span className="text-[10px] font-normal text-slate-400">/mo</span>
                        </span>
                      </div>
                      <p className="text-xs text-slate-300 leading-relaxed">{plan.tagline}</p>
                      <ul className="space-y-1 text-[11px] text-slate-400">
                        {plan.highlights.map((h) => (
                          <li key={h} className="flex items-start gap-1.5">
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                            <span>{h}</span>
                          </li>
                        ))}
                      </ul>
                    </div>

                    <div className="space-y-1.5 pt-2 border-t border-slate-800">
                      <p className="text-[10px] text-slate-500">
                        Seats included: {plan.quotas.team_seats} · Monthly USD billing
                        {plan.quotasProvisional ? ' · Provisional launch quotas' : ''}
                      </p>
                      {authed && account ? (
                        <button
                          type="button"
                          disabled={isCurrent || busyPlanId === plan.planId || checkoutBlocked}
                          onClick={() => void handleSelectPlan(plan)}
                          className={`w-full py-2 rounded-lg text-xs font-semibold transition ${
                            isCurrent
                              ? 'border border-blue-500/40 text-blue-300 cursor-default'
                              : checkoutBlocked
                              ? 'border border-slate-700 text-slate-500 cursor-not-allowed'
                              : 'bg-blue-600 text-white hover:bg-blue-500'
                          }`}
                        >
                          {isCurrent
                            ? 'Current Plan'
                            : busyPlanId === plan.planId
                            ? 'Preparing checkout...'
                            : plan.isFree
                            ? account.currentPlan.planId !== 'free'
                              ? 'Schedule Downgrade to Free'
                              : 'Activate Free'
                            : checkoutBlocked
                            ? 'Whop Setup Pending'
                            : (() => {
                                if (account.currentPlan.monthlyPriceMinor > plan.monthlyPriceMinor) {
                                  return `Downgrade to ${plan.name}`;
                                }
                                if (
                                  account.currentPlan.planId !== 'free' &&
                                  account.currentPlan.monthlyPriceMinor === plan.monthlyPriceMinor
                                ) {
                                  return `Switch to ${plan.name}`;
                                }
                                return `Upgrade to ${plan.name}`;
                              })()}
                        </button>
                      ) : authed ? (
                        <button
                          type="button"
                          disabled
                          className="w-full py-2 rounded-lg border border-slate-700 text-center text-xs text-slate-400 cursor-not-allowed"
                        >
                          Temporarily Unavailable
                        </button>
                      ) : (
                        <Link
                          href="/auth"
                          className="block w-full py-2 rounded-lg border border-slate-700 text-center text-xs text-slate-200 hover:border-blue-500"
                        >
                          {plan.isFree ? 'Start on Free' : `Sign in to choose ${plan.name}`}
                        </Link>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      <UpgradeModal
        open={Boolean(upgradeModal)}
        context={upgradeModal}
        busy={Boolean(busyPlanId)}
        onClose={() => setUpgradeModal(null)}
        onStartUpgrade={(planId) => {
          const target = displayedPlans.find((p) => p.planId === planId);
          if (target) void handleSelectPlan(target);
        }}
      />
    </div>
  );
}
