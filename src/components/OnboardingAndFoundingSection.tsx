'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Compass,
  Play,
  Shield,
  Sparkles,
  Users,
  Server,
  Code2,
  Video,
  Box,
  ArrowRight,
  SkipForward,
  ExternalLink,
  AlertCircle,
} from 'lucide-react';
import type { BootstrapPayload, NavSection } from '../types/platform';
import { useAuth } from '../context/AuthContext';
import { sanitizeHttpUrl } from '../lib/url-safety';

export interface RoleOnboardingTrack {
  role: string;
  headline: string;
  valueProp: string;
  requiredIntegrations: string[];
  optionalIntegrations: string[];
  actions: {
    id: string;
    label: string;
    detail: string;
    nav: NavSection;
    extraParams?: Record<string, string | null>;
  }[];
}

export const ROLE_ONBOARDING_TRACKS: RoleOnboardingTrack[] = [
  {
    role: 'Player',
    headline: 'Portable Player Pass & Verified Bug Confirmation',
    valueProp:
      'Report crashes in FIXLOOP with private-by-default privacy, follow trusted servers, join communities, and verify released fixes.',
    requiredIntegrations: [],
    optionalIntegrations: ['Discord OAuth2 (portable profile sync)'],
    actions: [
      { id: 'complete_profile', label: 'Customize your Player Pass', detail: 'Set frameworks, languages & privacy in Profile', nav: 'profile' },
      { id: 'report_or_discover', label: 'Report a FiveM Issue or Browse Directory', detail: 'Private-by-default tracking token & FIXLOOP workflow', nav: 'fixloop', extraParams: { report: '1' } },
      { id: 'join_community', label: 'Join a Community or Follow a Server', detail: 'RSVP to events and receive live update alerts', nav: 'communities' },
    ],
  },
  {
    role: 'Server Owner',
    headline: 'Server OS, FXServer Resource & FIXLOOP Triage',
    valueProp:
      'Register your FiveM server, audit server.cfg load order & secrets, receive live /sqreport tickets directly from FXServer, and automate Discord alerts.',
    requiredIntegrations: ['FiveM Server Resource (sidequest-fivem.zip)'],
    optionalIntegrations: ['Discord OAuth2', 'Discord Webhook Automation'],
    actions: [
      { id: 'register_server', label: 'Register Your FiveM Server', detail: 'Create your server profile & ingest key in Server Hub', nav: 'servers' },
      { id: 'audit_cfg', label: 'Audit server.cfg Load Order & Secrets', detail: 'Detect exposed tokens and missing dependencies safely', nav: 'servers' },
      { id: 'connect_discord', label: 'Connect Discord Webhook & OAuth2', detail: 'Route critical FIXLOOP & /sqreport alerts', nav: 'settings' },
    ],
  },
  {
    role: 'Server Staff',
    headline: 'Incident Triage Queue & Ticket Desk',
    valueProp:
      'Monitor private & public FIXLOOP queues, correlate matching crash signatures across versions, and respond to player tickets.',
    requiredIntegrations: [],
    optionalIntegrations: ['FiveM Server Resource', 'Discord Webhook'],
    actions: [
      { id: 'triage_queue', label: 'Open FIXLOOP Incident Inbox', detail: 'Filter by priority, cluster, or resource', nav: 'fixloop' },
      { id: 'ticket_desk', label: 'Review Community Support Tickets', detail: 'Reply with internal staff notes or public updates', nav: 'communities' },
      { id: 'discover_servers', label: 'Inspect Ecosystem Directory', detail: 'Check known resource compatibility reports', nav: 'discover' },
    ],
  },
  {
    role: 'Developer',
    headline: 'Developer Workbench, Releases & Compatibility Lab',
    valueProp:
      'Publish FiveM scripts, link GitHub repositories, track version drift across live servers, and turn resolved bugs into verified releases.',
    requiredIntegrations: ['GitHub OAuth (repo & release sync)'],
    optionalIntegrations: ['FiveM Server Resource', 'Discord Webhook'],
    actions: [
      { id: 'publish_resource', label: 'Publish Your First Resource', detail: 'Register Qbox/QBCore/ESX scripts & version metadata', nav: 'developers' },
      { id: 'connect_github', label: 'Connect GitHub OAuth', detail: 'Sync real GitHub tags and issue links in Settings', nav: 'settings' },
      { id: 'track_fixloop', label: 'Inspect Developer FIXLOOP Clusters', detail: 'Publish workarounds and Fix Released verifications', nav: 'fixloop' },
    ],
  },
  {
    role: 'Creator',
    headline: 'Creator Hub, YouTube Transcripts & Clip Studio',
    valueProp:
      'Connect YouTube Data API v3, upload creator SRT/VTT captions for searchable timestamps, run viewer campaigns, and organize clip edits.',
    requiredIntegrations: ['YouTube Data API v3 (OAuth readonly + SRT/VTT upload)'],
    optionalIntegrations: ['OBS Studio Bridge', 'Twitch OAuth'],
    actions: [
      { id: 'connect_youtube', label: 'Connect YouTube OAuth in Settings', detail: 'Read-only channel sync & video listing', nav: 'settings' },
      { id: 'upload_transcript', label: 'Index SRT/VTT Captions & Run Campaigns', detail: 'Searchable video timestamps in Creator Hub', nav: 'creators' },
      { id: 'open_social', label: 'Share Creator Updates in Social Hub', detail: 'Post clips, polls, and campaign announcements', nav: 'social' },
    ],
  },
  {
    role: 'Streamer',
    headline: 'OBS Bridge Live Scenes & Browser Overlay',
    valueProp:
      'Pair the Windows OBS Studio Bridge via WebSocket v5, control live stream overlay alerts, and connect Twitch channel status.',
    requiredIntegrations: ['OBS Studio Bridge (OBS 28+ WebSocket v5)'],
    optionalIntegrations: ['Twitch OAuth', 'YouTube Data API v3'],
    actions: [
      { id: 'pair_obs', label: 'Pair OBS Bridge & Generate Overlay URL', detail: 'Download desktop bridge & get your private OBS overlay link', nav: 'creators' },
      { id: 'connect_twitch', label: 'Connect Twitch OAuth2', detail: 'Verify broadcaster channel status in Settings', nav: 'settings' },
      { id: 'launch_campaign', label: 'Launch Viewer Clip Challenge', detail: 'Collect verified viewer submissions in Creator Hub', nav: 'creators' },
    ],
  },
  {
    role: 'Community Owner',
    headline: 'Community OS, Events & Moderation Governance',
    valueProp:
      'Build an independent community space with custom channels, member rules, scheduled events with real RSVPs, and transparent moderation.',
    requiredIntegrations: [],
    optionalIntegrations: ['Discord OAuth2 (guild binding)', 'Discord Webhook'],
    actions: [
      { id: 'create_community', label: 'Create Your Community Hub', detail: 'Configure visibility, channels, and rules', nav: 'communities' },
      { id: 'bind_guild', label: 'Connect & Bind Discord Guild', detail: 'Link your Discord community in Settings', nav: 'settings' },
      { id: 'host_event', label: 'Schedule Community Event', detail: 'Collect real member RSVPs', nav: 'communities' },
    ],
  },
  {
    role: '3D Artist',
    headline: '3D Creator Studio & Blender 4.2+ Extension',
    valueProp:
      'Connect Blender 4.2+ via PKCE OAuth, run polygon/LOD/YTD QA diagnostics on MLOs, EUP, and vehicles, and share private or approved versions.',
    requiredIntegrations: ['Blender 4.2+ Extension (PKCE Connect)'],
    optionalIntegrations: ['GitHub OAuth'],
    actions: [
      { id: 'create_asset', label: 'Create 3D Asset Project & Run QA', detail: 'Track poly count, YTD textures, LODs & YBN collisions', nav: 'workspace' },
      { id: 'connect_blender', label: 'Download & Pair Blender 4.2+ Add-on', detail: 'Authenticate via PKCE and push versioned uploads', nav: 'workspace' },
      { id: 'discover_assets', label: 'Explore Community Showcase', detail: 'Publish approved previews to Discover', nav: 'discover' },
    ],
  },
  {
    role: 'Managed Provider',
    headline: 'Multi-Tenant Managed FiveM Ops',
    valueProp:
      'Operate client FiveM deployments with isolated agent webhooks, backup schedules, server fleet visibility, and audited operations.',
    requiredIntegrations: ['Managed Agent Webhook URL'],
    optionalIntegrations: ['FiveM Server Resource', 'Discord Webhook'],
    actions: [
      { id: 'add_client', label: 'Add Managed Client Environment', detail: 'Set CPU/RAM allocation & daily backup schedule', nav: 'workspace' },
      { id: 'review_integrations', label: 'Inspect Central Integration Health Matrix', detail: 'Audit live status & scopes in Settings', nav: 'settings' },
      { id: 'monitor_servers', label: 'Monitor Managed Server Fleet', detail: 'Inspect online status & FIXLOOP incidents', nav: 'servers' },
    ],
  },
  {
    role: 'Server Administrator',
    headline: 'Server Infrastructure, Secrets Audit & Ops Control',
    valueProp:
      'Manage server.cfg audits, rotate FiveM ingest keys, review live diagnostics, and administer FIXLOOP triage queues.',
    requiredIntegrations: ['FiveM Server Resource (sidequest-fivem.zip)'],
    optionalIntegrations: ['Discord OAuth2', 'Discord Webhook Automation'],
    actions: [
      { id: 'register_server', label: 'Manage FiveM Server Workspace', detail: 'Configure ingest keys & server settings', nav: 'servers' },
      { id: 'audit_cfg', label: 'Audit server.cfg & Resource Drift', detail: 'Detect exposed tokens and missing dependencies', nav: 'servers' },
      { id: 'triage_queue', label: 'Review FIXLOOP Triage Queue', detail: 'Respond to player crash reports and clusters', nav: 'fixloop' },
    ],
  },
  {
    role: 'Developer Team Member',
    headline: 'Collaborative Resource Releases & Issue Triage',
    valueProp:
      'Co-maintain FiveM scripts, run 7-point compatibility checks, publish verified releases, and track FIXLOOP clusters.',
    requiredIntegrations: ['GitHub OAuth (repo & release sync)'],
    optionalIntegrations: ['FiveM Server Resource', 'Discord Webhook'],
    actions: [
      { id: 'publish_resource', label: 'Inspect Developer Resource Stack', detail: 'Review compatibility checks & release notes', nav: 'developers' },
      { id: 'connect_github', label: 'Connect GitHub OAuth', detail: 'Sync repository releases and issue links', nav: 'settings' },
      { id: 'track_fixloop', label: 'Triage Resource FIXLOOP Queue', detail: 'Attach workarounds and verify fixes', nav: 'fixloop' },
    ],
  },
  {
    role: 'Community Moderator',
    headline: 'Community Governance, Tickets & Member Safety',
    valueProp:
      'Moderate community channels, triage support tickets with internal staff notes, and review safety reports.',
    requiredIntegrations: [],
    optionalIntegrations: ['Discord OAuth2', 'Discord Webhook'],
    actions: [
      { id: 'ticket_desk', label: 'Manage Community Support Tickets', detail: 'Assign, prioritize, and reply with staff notes', nav: 'communities' },
      { id: 'join_community', label: 'Moderate Community Channels', detail: 'Review posts, rules, and reported content', nav: 'communities' },
      { id: 'triage_queue', label: 'Escalate FiveM Incidents', detail: 'Coordinate issue verification in FIXLOOP', nav: 'fixloop' },
    ],
  },
  {
    role: 'Asset Team Member',
    headline: 'Collaborative 3D Asset QA & Blender Pipeline',
    valueProp:
      'Inspect MLO/EUP/vehicle poly budgets, run Blender 4.2+ QA diagnostics, and publish reviewed asset versions.',
    requiredIntegrations: ['Blender 4.2+ Extension (PKCE Connect)'],
    optionalIntegrations: ['GitHub OAuth'],
    actions: [
      { id: 'create_asset', label: 'Open 3D Creator Studio', detail: 'Track poly count, YTD textures & LOD checks', nav: 'workspace' },
      { id: 'connect_blender', label: 'Pair Blender 4.2+ Extension', detail: 'Authenticate via PKCE and push asset builds', nav: 'workspace' },
      { id: 'discover_assets', label: 'Review Public Asset Showcase', detail: 'Inspect approved assets in Discover', nav: 'discover' },
    ],
  },
  {
    role: 'Provider Support Agent',
    headline: 'Client Support Operations & Fleet Diagnostics',
    valueProp:
      'Assist managed server clients, respond to priority support tickets, and monitor FXServer health indicators.',
    requiredIntegrations: [],
    optionalIntegrations: ['FiveM Server Resource', 'Discord Webhook'],
    actions: [
      { id: 'ticket_desk', label: 'Respond to Priority Tickets', detail: 'Resolve server and integration support requests', nav: 'communities' },
      { id: 'monitor_servers', label: 'Inspect Client Server Health', detail: 'Check diagnostics and incident clusters', nav: 'servers' },
      { id: 'triage_queue', label: 'Review FIXLOOP Escalations', detail: 'Coordinate fixes with resource developers', nav: 'fixloop' },
    ],
  },
  {
    role: 'Enterprise Organization Owner',
    headline: 'Multi-Server Organization Governance & Managed Fleet',
    valueProp:
      'Oversee multi-server organizations, enforce team access roles, manage client capacity, and audit all platform integrations.',
    requiredIntegrations: ['Managed Agent Webhook URL'],
    optionalIntegrations: ['FiveM Server Resource', 'Discord OAuth2', 'GitHub OAuth'],
    actions: [
      { id: 'add_client', label: 'Configure Managed Clients & Orgs', detail: 'Manage team quotas, plans & webhooks', nav: 'workspace' },
      { id: 'monitor_servers', label: 'Govern Organization Server Fleet', detail: 'Invite staff & audit server security', nav: 'servers' },
      { id: 'review_integrations', label: 'Audit Ecosystem Integrations', detail: 'Verify OAuth scopes and integration health', nav: 'settings' },
    ],
  },
];

const LOCAL_ONBOARDING_KEY = 'sq_onboarding_v1';

interface OnboardingSectionProps {
  data: BootstrapPayload;
  demoMode: boolean;
  onToggleDemoMode: (next: boolean) => void;
  onNavigate: (nav: NavSection, extraParams?: Record<string, string | null>) => void;
  onRefresh: () => Promise<void>;
}

export function OnboardingAndFoundingSection({
  data,
  demoMode,
  onToggleDemoMode,
  onNavigate,
  onRefresh,
}: OnboardingSectionProps) {
  const { locale, apiFetch, openAuthModal, pushToast } = useAuth();
  const isAr = locale === 'ar';
  const user = data.currentUser;

  const initialRole = useMemo(() => {
    const obRole = user?.onboardingState?.primaryRole;
    if (obRole && ROLE_ONBOARDING_TRACKS.some((t) => t.role === obRole)) return obRole;
    const matched = user?.roles.find((r) => ROLE_ONBOARDING_TRACKS.some((t) => t.role === r));
    return matched || 'Player';
  }, [user]);

  const [selectedRole, setSelectedRole] = useState<string>(initialRole);
  const [skipped, setSkipped] = useState<boolean>(() => Boolean(user?.onboardingState?.skipped));
  const [completedSteps, setCompletedSteps] = useState<string[]>(() => user?.onboardingState?.completedSteps || []);
  const [savingOnboarding, setSavingOnboarding] = useState(false);

  // Founding Members form state
  const [showFoundingForm, setShowFoundingForm] = useState(false);
  const [foundingTier, setFoundingTier] = useState<string>('founding_server');
  const [foundingName, setFoundingName] = useState('');
  const [foundingSummary, setFoundingSummary] = useState('');
  const [foundingLink, setFoundingLink] = useState('');
  const [foundingSubmitting, setFoundingSubmitting] = useState(false);
  const [foundingError, setFoundingError] = useState<string | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (user?.onboardingState) {
        setSkipped(Boolean(user.onboardingState.skipped));
        setCompletedSteps(user.onboardingState.completedSteps || []);
        if (user.onboardingState.primaryRole) {
          setSelectedRole(user.onboardingState.primaryRole);
        }
        return;
      }
      if (typeof window !== 'undefined') {
        try {
          const raw = window.localStorage.getItem(LOCAL_ONBOARDING_KEY);
          if (raw) {
            const parsed = JSON.parse(raw) as { skipped?: boolean; completedSteps?: string[]; primaryRole?: string };
            if (typeof parsed.skipped === 'boolean') setSkipped(parsed.skipped);
            if (Array.isArray(parsed.completedSteps)) setCompletedSteps(parsed.completedSteps);
            if (parsed.primaryRole) setSelectedRole(parsed.primaryRole);
          }
        } catch {}
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [user]);

  // Real DB-derived automatic progress signals combined with acknowledged steps
  const liveAutoDone = useMemo(() => {
    const done = new Set<string>(completedSteps);
    if (!user) return done;
    if (user.bio?.trim() || (user.frameworks?.length || 0) > 0) done.add('complete_profile');
    if (data.servers.some((s) => s.ownerId === user.id)) done.add('register_server');
    if (data.resources.some((r) => r.developerId === user.id)) done.add('publish_resource');
    if (data.communities.some((c) => c.ownerId === user.id) || data.communityMemberships.length > 0) {
      done.add('create_community');
      done.add('join_community');
    }
    if (data.issues.some((i) => i.reporterUserId === user.id && !i.isDemoData && i.id > 0)) {
      done.add('report_or_discover');
    }
    if (data.assetProjects.some((a) => a.ownerId === user.id && a.id > 0)) {
      done.add('create_asset');
    }
    if ((data.youtubeConnections?.length || 0) > 0) {
      done.add('connect_youtube');
    }
    if ((data.youtubeTranscripts?.length || 0) > 0 || data.campaigns.some((c) => c.creatorId === user.id && c.id > 0)) {
      done.add('upload_transcript');
      done.add('launch_campaign');
    }
    if ((data.obsConnections?.length || 0) > 0) done.add('pair_obs');
    if ((data.blenderSessions?.length || 0) > 0) done.add('connect_blender');
    if (data.managedClients.some((m) => m.ownerId === user.id)) done.add('add_client');
    if (data.integrations.some((i) => i.provider === 'GitHub OAuth' && i.status === 'connected')) {
      done.add('connect_github');
    }
    if (data.integrations.some((i) => i.provider === 'Twitch OAuth' && i.status === 'connected')) {
      done.add('connect_twitch');
    }
    if (data.integrations.some((i) => i.provider === 'Discord Webhook' && i.status === 'connected')) {
      done.add('connect_discord');
      done.add('bind_guild');
    }
    return done;
  }, [user, data, completedSteps]);

  const activeTrack =
    ROLE_ONBOARDING_TRACKS.find((t) => t.role === selectedRole) || ROLE_ONBOARDING_TRACKS[0];

  const completedTrackCount = activeTrack.actions.filter((a) => liveAutoDone.has(a.id)).length;
  const progressPct = Math.round((completedTrackCount / activeTrack.actions.length) * 100);

  const persistOnboarding = async (nextState: {
    completedSteps: string[];
    skipped: boolean;
    primaryRole: string;
  }) => {
    setCompletedSteps(nextState.completedSteps);
    setSkipped(nextState.skipped);
    setSelectedRole(nextState.primaryRole);
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(LOCAL_ONBOARDING_KEY, JSON.stringify(nextState));
      } catch {}
    }
    if (user) {
      setSavingOnboarding(true);
      try {
        await apiFetch('/api/me', {
          method: 'PATCH',
          body: JSON.stringify({ onboardingState: nextState }),
        });
      } finally {
        setSavingOnboarding(false);
      }
    }
  };

  const toggleStepDone = (stepId: string) => {
    const next = completedSteps.includes(stepId)
      ? completedSteps.filter((s) => s !== stepId)
      : [...completedSteps, stepId];
    void persistOnboarding({ completedSteps: next, skipped, primaryRole: selectedRole });
  };

  const handleEnrollFounding = async (e: React.FormEvent) => {
    e.preventDefault();
    setFoundingError(null);
    if (!user) {
      openAuthModal('register');
      return;
    }
    if (foundingName.trim().length < 2) {
      setFoundingError('Enter your server, studio, creator, or community name (min 2 chars).');
      return;
    }
    setFoundingSubmitting(true);
    try {
      const res = await apiFetch('/api/ecosystem', {
        method: 'POST',
        body: JSON.stringify({
          action: 'register_founding_member',
          programTier: foundingTier,
          entityName: foundingName.trim(),
          summary: foundingSummary.trim(),
          websiteOrLink: foundingLink.trim(),
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFoundingError(json.error || 'Could not enroll in Founding Program.');
        return;
      }
      setFoundingName('');
      setFoundingSummary('');
      setFoundingLink('');
      setShowFoundingForm(false);
      const createdStatus = json.foundingMember?.status;
      pushToast(
        createdStatus === 'pending_review'
          ? isAr
            ? 'تم إرسال طلب البرنامج التأسيسي للمراجعة من المشرفين.'
            : 'Submitted to the Founding Program review queue! A moderator will review your listing.'
          : isAr
          ? 'تم اعتماد وتسجيل الكيان في سجل المؤسسين.'
          : 'Enrolled in the SIDEQUEST Founding Members directory.',
        'success'
      );
      await onRefresh();
    } finally {
      setFoundingSubmitting(false);
    }
  };

  const foundingList = data.foundingMembers || [];
  const isCleanEmptyDb =
    !data.isDemoWorkspace &&
    data.servers.length === 0 &&
    data.resources.length === 0 &&
    data.issues.length === 0 &&
    data.communities.length === 0;

  return (
    <section aria-label="Getting Started and Founding Program" className="space-y-4">
      {/* Clean First-Launch Orientation & Sample Preview Callout */}
      {isCleanEmptyDb && (
        <div className="rounded-xl border border-blue-500/30 bg-blue-500/5 p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <p className="text-xs font-mono font-semibold uppercase tracking-wider text-blue-600 dark:text-blue-400 flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5" />
              <span>
                {isAr
                  ? 'شبكة إنتاج جديدة — بدون بيانات وهمية'
                  : 'Fresh Production Network — Zero Simulated Data'}
              </span>
            </p>
            <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
              {isAr
                ? 'مرحبًا بك في SIDEQUEST NETWORK. ابدأ مساحة عملك الحقيقية أو استعرض الوضع التجريبي المعزول.'
                : 'Welcome to SIDEQUEST NETWORK. Start your real workspace or inspect an isolated Sample Preview.'}
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400 max-w-2xl">
              {isAr
                ? 'تعرض العدادات الحية سجلات قاعدة البيانات الفعلية فقط. اختر دورك بالأسفل لإنشاء أول سيرفر أو سكربت أو بلاغ أو مجتمع — أو فعّل الوضع التجريبي لاستكشاف الواجهات دون التأثير على البيانات.'
                : 'Live counters show real network activity only. Pick your ecosystem role below to launch your first server, resource, report, or community — or toggle isolated Sample Mode to inspect populated screens without changing your live account.'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onToggleDemoMode(!demoMode)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/20 text-amber-700 dark:text-amber-300 text-xs font-semibold"
            >
              <Play className="w-3.5 h-3.5" />
              <span>
                {demoMode
                  ? isAr
                    ? 'إنهاء الوضع التجريبي'
                    : 'Exit Sample / Demo Mode'
                  : isAr
                  ? 'معاينة الوضع التجريبي'
                  : 'Preview Sample / Demo Mode'}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setShowFoundingForm((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold"
            >
              <Shield className="w-3.5 h-3.5" />
              <span>{isAr ? 'انضم إلى برنامج المؤسسين' : 'Join Founding Program'}</span>
            </button>
          </div>
        </div>
      )}

      {/* Role-Based Onboarding Guide (Expandable / Skippable) */}
      {skipped ? (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="text-slate-600 dark:text-slate-400">
            Role Onboarding Guide minimized ({selectedRole} · {progressPct}% real progress).
          </span>
          <button
            type="button"
            onClick={() =>
              void persistOnboarding({ completedSteps, skipped: false, primaryRole: selectedRole })
            }
            className="text-blue-600 dark:text-blue-400 font-medium hover:underline"
          >
            Resume Setup Guide
          </button>
        </div>
      ) : (
        <div dir="ltr" className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-4 text-left">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Compass className="w-4 h-4 text-blue-500" />
                <span>Role Setup Guide — {activeTrack.headline}</span>
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">{activeTrack.valueProp}</p>
            </div>
            <div className="flex items-center gap-3 shrink-0">
              <div className="text-end">
                <p className="text-[11px] font-mono text-slate-500 tabular-nums">
                  {completedTrackCount}/{activeTrack.actions.length} steps ({progressPct}%)
                  {savingOnboarding ? ' · Saving...' : ''}
                </p>
                <div className="w-32 h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden mt-1">
                  <div
                    className="h-full bg-blue-600 transition-all"
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
              </div>
              <button
                type="button"
                onClick={() =>
                  void persistOnboarding({ completedSteps, skipped: true, primaryRole: selectedRole })
                }
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <SkipForward className="w-3.5 h-3.5" />
                <span>Skip for now</span>
              </button>
            </div>
          </div>

          {/* Role Picker Tabs */}
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Select your ecosystem role">
            {ROLE_ONBOARDING_TRACKS.map((track) => {
              const active = track.role === selectedRole;
              return (
                <button
                  key={track.role}
                  type="button"
                  aria-pressed={active}
                  onClick={() =>
                    void persistOnboarding({
                      completedSteps,
                      skipped: false,
                      primaryRole: track.role,
                    })
                  }
                  className={`px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors ${
                    active
                      ? 'border-blue-500 bg-blue-600 text-white'
                      : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] text-slate-700 dark:text-slate-300 hover:border-slate-400'
                  }`}
                >
                  {track.role}
                </button>
              );
            })}
          </div>

          {/* First 3 Action Cards */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {activeTrack.actions.map((act, idx) => {
              const done = liveAutoDone.has(act.id);
              return (
                <div
                  key={act.id}
                  className={`rounded-xl border p-4 flex flex-col justify-between gap-3 ${
                    done
                      ? 'border-emerald-500/40 bg-emerald-500/5'
                      : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17]'
                  }`}
                >
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-mono text-slate-500">Step {idx + 1}</span>
                      <button
                        type="button"
                        onClick={() => toggleStepDone(act.id)}
                        aria-label={done ? `Mark ${act.label} incomplete` : `Mark ${act.label} complete`}
                        className={`inline-flex items-center gap-1 text-[11px] font-mono ${
                          done ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-500 hover:text-blue-500'
                        }`}
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>{done ? 'Done' : 'Mark done'}</span>
                      </button>
                    </div>
                    <h3 className="text-xs font-semibold text-slate-900 dark:text-white">{act.label}</h3>
                    <p className="text-[11px] text-slate-600 dark:text-slate-400">{act.detail}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onNavigate(act.nav, act.extraParams)}
                    className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline w-fit"
                  >
                    <span>Open workspace</span>
                    <ArrowRight className="w-3.5 h-3.5 rtl:rotate-180" />
                  </button>
                </div>
              );
            })}
          </div>

          {/* Required vs Optional Integrations Summary */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-slate-200 dark:border-slate-800 text-xs">
            <div>
              <span className="font-semibold text-slate-700 dark:text-slate-300">Required Integrations: </span>
              <span className="text-slate-600 dark:text-slate-400">
                {activeTrack.requiredIntegrations.length > 0
                  ? activeTrack.requiredIntegrations.join(', ')
                  : 'None — full browser participation out of the box'}
              </span>
            </div>
            <div>
              <span className="font-semibold text-slate-700 dark:text-slate-300">Optional Enhancements: </span>
              <span className="text-slate-600 dark:text-slate-400">
                {activeTrack.optionalIntegrations.join(', ')}
              </span>
            </div>
          </div>
        </div>
      )}

      {/* Real Founding Members Program (No Fake Verification Badges) */}
      <div id="founding" className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Users className="w-4 h-4 text-blue-500" />
              <span>
                {isAr
                  ? `برنامج الأعضاء المؤسسين (${foundingList.length})`
                  : `Founding Members Program (${foundingList.length} Listed)`}
              </span>
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
              {isAr
                ? 'سجل الشركاء الأوائل للسيرفرات والمطورين وصنّاع المحتوى والمجتمعات. تخضع الطلبات الجديدة لمراجعة مشرفي المنصة قبل النشر العام.'
                : 'Early-adopter registry for Founding Servers, Developers, Creators, and Communities. New enrollments enter Moderator Review before appearing publicly.'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowFoundingForm((v) => !v)}
            className="px-3.5 py-2 rounded-lg border border-blue-500/40 bg-blue-500/10 hover:bg-blue-500/20 text-blue-600 dark:text-blue-400 text-xs font-semibold shrink-0"
          >
            {showFoundingForm
              ? isAr
                ? 'إغلاق نموذج التقديم'
                : 'Close Enrollment Form'
              : isAr
              ? 'التقديم لبرنامج المؤسسين'
              : 'Apply / Enroll as Founding Member'}
          </button>
        </div>

        {showFoundingForm && (
          <form onSubmit={handleEnrollFounding} noValidate className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] space-y-3 text-xs">
            {foundingError && (
              <p role="alert" className="text-rose-500 flex items-center gap-1.5 font-medium">
                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                <span>{foundingError}</span>
              </p>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label htmlFor="sq-founding-tier" className="block text-[11px] font-medium text-slate-500 mb-1">
                  Founding Track
                </label>
                <select
                  id="sq-founding-tier"
                  value={foundingTier}
                  onChange={(e) => setFoundingTier(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] px-3 py-2 text-xs"
                >
                  <option value="founding_server">Founding Server</option>
                  <option value="founding_developer">Founding Developer</option>
                  <option value="founding_creator">Founding Creator</option>
                  <option value="founding_community">Founding Community</option>
                </select>
              </div>
              <div>
                <label htmlFor="sq-founding-name" className="block text-[11px] font-medium text-slate-500 mb-1">
                  Server / Studio / Creator Name *
                </label>
                <input
                  id="sq-founding-name"
                  type="text"
                  value={foundingName}
                  onChange={(e) => setFoundingName(e.target.value)}
                  placeholder="e.g. Atlas Qbox RP"
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label htmlFor="sq-founding-link" className="block text-[11px] font-medium text-slate-500 mb-1">
                  Official Website or Repo URL
                </label>
                <input
                  id="sq-founding-link"
                  type="url"
                  value={foundingLink}
                  onChange={(e) => setFoundingLink(e.target.value)}
                  placeholder="https://..."
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] px-3 py-2 text-xs"
                />
              </div>
            </div>
            <div>
              <label htmlFor="sq-founding-summary" className="block text-[11px] font-medium text-slate-500 mb-1">
                What are you building on SIDEQUEST?
              </label>
              <input
                id="sq-founding-summary"
                type="text"
                value={foundingSummary}
                onChange={(e) => setFoundingSummary(e.target.value)}
                placeholder="Briefly describe your FiveM server, script, channel, or community"
                className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] px-3 py-2 text-xs"
              />
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="submit"
                disabled={foundingSubmitting}
                className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-semibold disabled:opacity-50"
              >
                {foundingSubmitting ? 'Enrolling...' : user ? 'Publish to Founding Registry' : 'Sign In & Enroll'}
              </button>
            </div>
          </form>
        )}

        {foundingList.length === 0 ? (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            {[
              { tier: 'founding_server', label: 'Founding Servers', icon: Server, desc: 'Register live servers & /sqreport workflows' },
              { tier: 'founding_developer', label: 'Founding Developers', icon: Code2, desc: 'Ship resources & verified FIXLOOP patches' },
              { tier: 'founding_creator', label: 'Founding Creators', icon: Video, desc: 'YouTube sync, OBS Bridge & campaigns' },
              { tier: 'founding_community', label: 'Founding Communities', icon: Box, desc: 'Events, support desk & moderation tools' },
            ].map((card) => {
              const Icon = card.icon;
              return (
                <button
                  key={card.tier}
                  type="button"
                  onClick={() => {
                    setFoundingTier(card.tier);
                    setShowFoundingForm(true);
                  }}
                  className="text-start p-3.5 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 hover:border-blue-500 transition-colors space-y-1"
                >
                  <p className="font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                    <Icon className="w-3.5 h-3.5 text-blue-500" />
                    <span>{card.label}</span>
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">{card.desc}</p>
                </button>
              );
            })}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
            {foundingList.map((fm) => {
              const statusTone =
                fm.status === 'pending_review'
                  ? 'text-amber-600 dark:text-amber-400 border-amber-500/40 bg-amber-500/10'
                  : fm.status === 'rejected'
                  ? 'text-rose-600 dark:text-rose-400 border-rose-500/40 bg-rose-500/10'
                  : 'text-emerald-600 dark:text-emerald-400 border-emerald-500/40 bg-emerald-500/10';
              const statusLabel =
                fm.status === 'pending_review'
                  ? isAr
                    ? 'قيد المراجعة'
                    : 'Pending Review'
                  : fm.status === 'rejected'
                  ? isAr
                    ? 'مرفوض'
                    : 'Declined'
                  : isAr
                  ? 'عضو مؤسس معتمد'
                  : 'Approved Founding Member';
              return (
              <div
                key={fm.id}
                className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] space-y-1.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-900 dark:text-white truncate">{fm.entityName}</span>
                  <span className={`px-1.5 py-0.5 rounded border text-[10px] font-mono shrink-0 ${statusTone}`}>
                    {statusLabel}
                  </span>
                </div>
                <p className="text-[10px] font-mono text-blue-600 dark:text-blue-400">
                  {fm.programTier.replace('founding_', 'Founding ')}
                </p>
                {fm.summary && <p className="text-[11px] text-slate-600 dark:text-slate-400">{fm.summary}</p>}
                <div className="flex items-center justify-between text-[11px] font-mono text-slate-500 pt-1">
                  <span>@{fm.contactHandle}</span>
                  {(() => {
                    const safeWebsiteUrl = sanitizeHttpUrl(fm.websiteOrLink, 300);
                    return safeWebsiteUrl ? (
                      <a
                        href={safeWebsiteUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-blue-500 hover:underline"
                      >
                        <span>Link</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    ) : null;
                  })()}
                </div>
              </div>
            );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
