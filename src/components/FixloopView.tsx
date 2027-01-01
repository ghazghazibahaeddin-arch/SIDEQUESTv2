'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Bug,
  Search,
  ShieldCheck,
  GitMerge,
  CheckCircle2,
  AlertTriangle,
  BarChart3,
  Clock,
  MessageCircle,
  Send,
  ExternalLink,
  Copy,
  Check,
  ImagePlus,
  Download,
  GitBranch,
  RefreshCw,
  Terminal,
  ThumbsUp,
  Bell,
  Link2,
  X,
  Maximize2,
  Pencil,
  Box,
} from 'lucide-react';
import type {
  BootstrapPayload,
  FixVerificationItem,
  IssueCommentItem,
  IssueHistoryItem,
  IssueItem,
} from '../types/platform';
import { useAuth } from '../context/AuthContext';
import { safeReadJson } from '../lib/safe-json';
import { formatFixloopCsvExport, formatFixloopMarkdownReport } from '../lib/integration-utils';
import { parseFivemConsoleError, type ParsedFivemLog } from '../lib/fivem-parser';
import { copyTextToClipboard } from '../lib/clipboard';
import {
  buildCategoryBarRows,
  buildIssuePriorityDistribution,
  buildIssueStatusDistribution,
  buildTimelineBuckets,
} from '../lib/analytics';
import {
  DistributionDonutChart,
  GroupedBarChart,
  TimelineTrendChart,
} from './AnalyticsCharts';
import { useModalFocusTrap } from '../lib/useModalFocusTrap';
import { sanitizeHttpUrl } from '../lib/url-safety';
import { canUserTriageIssue, isGlobalModeratorOrAdmin } from '../lib/issue-access';
import { SEMVER_VALID_RE } from '../lib/semver';

const SEMVER_OPTIONAL_REGEX = SEMVER_VALID_RE;

type ReportFieldErrorKey =
  | 'title'
  | 'description'
  | 'resourceVersion'
  | 'evidenceUrl'
  | 'publicPublishConsent';

export const REPORT_CATEGORIES = [
  'UI and NUI problems',
  'Resource malfunction',
  'Script errors',
  'Gameplay bugs',
  'Map problems',
  'MLO issues',
  'Collision problems',
  'Vehicle problems',
  'Performance problems',
  'Crashes and disconnections',
  'Inventory problems',
  'Jobs and missions',
  'Other issues',
] as const;

export const ISSUE_STATUSES = [
  'New',
  'Triaged',
  'Confirmed',
  'Investigating',
  'Assigned to Developer',
  'Workaround Published',
  'Fix Released',
  'Awaiting Verification',
  'Resolved',
  'Reopened',
  'Duplicate',
  "Won't Fix",
] as const;

export const VERIFICATION_STATES = [
  { id: 'developer_says_fixed', label: 'Developer says fixed' },
  { id: 'fix_released', label: 'Fix released' },
  { id: 'server_tested', label: 'Server tested the fix' },
  { id: 'player_confirmed', label: 'Player confirmed disappeared' },
  { id: 'independently_validated', label: 'Independently validated' },
  { id: 'inconclusive', label: 'Verification inconclusive' },
] as const;

const FIXLOOP_DRAFT_KEY = 'sq_fixloop_report_draft';

function readFixloopDraft(): {
  title?: string;
  desc?: string;
  steps?: string;
  errorSig?: string;
} {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(FIXLOOP_DRAFT_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

async function compressImageFileToDataUrl(file: File): Promise<string> {
  const rawUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => (typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('Read error')));
    reader.onerror = () => reject(new Error('Failed to read image file'));
    reader.readAsDataURL(file);
  });

  if (typeof document === 'undefined') return rawUrl;

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Invalid image file'));
    el.src = rawUrl;
  });

  const maxDim = 1280;
  const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
  const targetW = Math.max(1, Math.round((img.width || 1) * scale));
  const targetH = Math.max(1, Math.round((img.height || 1) * scale));

  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return rawUrl;
  ctx.drawImage(img, 0, 0, targetW, targetH);

  let out = canvas.toDataURL('image/jpeg', 0.78);
  if (out.length > 350_000) {
    out = canvas.toDataURL('image/jpeg', 0.6);
  }
  if (out.length > 350_000) {
    out = canvas.toDataURL('image/webp', 0.55);
  }
  return out;
}

interface FixloopViewProps {
  data: BootstrapPayload;
  initialTab?: 'inbox' | 'report' | 'intelligence' | 'reports_analytics';
  prefillServerId?: number | null;
  initialIssueRef?: string | null;
  onRefresh: () => Promise<void>;
}

export function FixloopView({
  data,
  initialTab = 'inbox',
  prefillServerId = null,
  initialIssueRef = null,
  onRefresh,
}: FixloopViewProps) {
  const { apiFetch, openAuthModal, pushToast } = useAuth();
  const [subTab, setSubTab] = useState<'inbox' | 'report' | 'intelligence' | 'reports_analytics'>(initialTab);
  const [selectedIssueId, setSelectedIssueId] = useState<number | null>(() => {
    if (initialIssueRef) {
      const matched = data.issues.find(
        (i) => i.referenceCode.toUpperCase() === initialIssueRef.toUpperCase()
      );
      return matched ? matched.id : null;
    }
    return data.issues[0]?.id ?? null;
  });

  // Filters
  const [ownershipFilter, setOwnershipFilter] = useState<'all' | 'open' | 'overdue' | 'mine' | 'assigned' | 'watched'>('all');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [priorityFilter, setPriorityFilter] = useState<string>('all');
  const [resourceFilter, setResourceFilter] = useState<string>('all');
  const [assetFilter, setAssetFilter] = useState<string>('all');
  const [dateFilter, setDateFilter] = useState<'all' | '24h' | '7d' | '30d'>('all');
  const [filterNow, setFilterNow] = useState<number>(0);
  const [searchQuery, setSearchQuery] = useState<string>('');

  // Bulk Triage, Evidence Lightbox & Cluster Editor
  const [selectedIssueIds, setSelectedIssueIds] = useState<number[]>([]);
  const [bulkStatus, setBulkStatus] = useState<string>('');
  const [bulkPriority, setBulkPriority] = useState<string>('');
  const [bulkDeveloperId, setBulkDeveloperId] = useState<string>('');
  const [bulkClusterId, setBulkClusterId] = useState<string>('');
  const [bulkBusy, setBulkBusy] = useState(false);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);
  const [editingClusterId, setEditingClusterId] = useState<number | null>(null);
  const [clusterFixStatusDraft, setClusterFixStatusDraft] = useState<string>('investigating');
  const [clusterWorkaroundDraft, setClusterWorkaroundDraft] = useState<string>('');
  const [clusterSaving, setClusterSaving] = useState(false);

  // Player Report Form State (works anonymously without login + prefill + local draft recovery)
  const prefilledServer = prefillServerId
    ? data.servers.find((s) => s.id === prefillServerId)
    : data.servers[0];
  const prefilledServerRes = prefilledServer
    ? data.serverResources.find((sr) => sr.serverId === prefilledServer.id)
    : undefined;

  const [reportServerId, setReportServerId] = useState<string>(String(prefilledServer?.id || ''));
  const [reportResourceName, setReportResourceName] = useState<string>(
    prefilledServerRes?.resourceName || data.resources[0]?.name || ''
  );
  const [reportAssetProjectId, setReportAssetProjectId] = useState<string>('');
  const [reportAssetVersionId, setReportAssetVersionId] = useState<string>('');
  // SQ-006: Resource version MUST default to empty ('') unless explicitly entered by user
  const [reportResourceVersion, setReportResourceVersion] = useState<string>('');
  const [reportFramework, setReportFramework] = useState<string>(prefilledServer?.framework || 'Qbox');
  const [reportArtifact, setReportArtifact] = useState<string>(prefilledServer?.artifactVersion || '');
  const [reportCategory, setReportCategory] = useState<string>(REPORT_CATEGORIES[0]);
  const [reportTitle, setReportTitle] = useState('');
  const [reportDesc, setReportDesc] = useState('');
  const [reportSteps, setReportSteps] = useState('');
  const [reportMapLoc, setReportMapLoc] = useState('');
  const [reportEvidence, setReportEvidence] = useState('');
  const [localScreenshotName, setLocalScreenshotName] = useState<string>('');
  const [localScreenshotPreview, setLocalScreenshotPreview] = useState<string>('');
  const [reportErrorSig, setReportErrorSig] = useState('');
  const [reportPriority, setReportPriority] = useState('medium');
  const [reportAnonymous, setReportAnonymous] = useState(false);
  // SQ-005: Private-by-default issue reporting + explicit consent when publishing publicly
  const [reportPublic, setReportPublic] = useState(false);
  const [publicPublishConsent, setPublicPublishConsent] = useState(false);
  const [rawConsoleLog, setRawConsoleLog] = useState('');
  const [parsedLogPreview, setParsedLogPreview] = useState<ParsedFivemLog | null>(null);
  const [draftRestored, setDraftRestored] = useState<boolean>(false);
  const [draftHydrated, setDraftHydrated] = useState<boolean>(false);
  const [reportResult, setReportResult] = useState<{
    referenceCode: string;
    trackingToken: string;
    clusterConfidence?: number;
    isPublic?: boolean;
  } | null>(null);
  const [copiedToken, setCopiedToken] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<ReportFieldErrorKey, string>>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);

  const titleInputRef = useRef<HTMLInputElement>(null);
  const descInputRef = useRef<HTMLTextAreaElement>(null);
  const versionInputRef = useRef<HTMLInputElement>(null);
  const evidenceInputRef = useRef<HTMLInputElement>(null);
  const publicConsentRef = useRef<HTMLInputElement>(null);

  const lightboxRef = useModalFocusTrap(Boolean(lightboxUrl), () => setLightboxUrl(null));

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setFilterNow(Date.now());
      const savedDraft = readFixloopDraft();
      if (savedDraft.title) setReportTitle(savedDraft.title);
      if (savedDraft.desc) setReportDesc(savedDraft.desc);
      if (savedDraft.steps) setReportSteps(savedDraft.steps);
      if (savedDraft.errorSig) setReportErrorSig(savedDraft.errorSig);
      setDraftRestored(Boolean(savedDraft.title || savedDraft.desc));
      setDraftHydrated(true);
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (!draftHydrated) return;
    try {
      if (reportTitle || reportDesc || reportSteps || reportErrorSig) {
        window.localStorage.setItem(
          FIXLOOP_DRAFT_KEY,
          JSON.stringify({
            title: reportTitle,
            desc: reportDesc,
            steps: reportSteps,
            errorSig: reportErrorSig,
          })
        );
      } else {
        window.localStorage.removeItem(FIXLOOP_DRAFT_KEY);
      }
    } catch {}
  }, [draftHydrated, reportTitle, reportDesc, reportSteps, reportErrorSig]);

  // Lookup by Tracking Token (stores private comments/history/verifications too)
  const [lookupInput, setLookupInput] = useState('');
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [lookedUpIssue, setLookedUpIssue] = useState<IssueItem | null>(null);
  const [lookedUpDetails, setLookedUpDetails] = useState<{
    comments: IssueCommentItem[];
    history: IssueHistoryItem[];
    verifications: FixVerificationItem[];
  } | null>(null);

  // Triage fields keyed by issueId so inputs reset cleanly when switching issues
  const [deadlineDrafts, setDeadlineDrafts] = useState<Record<number, string>>({});
  const [githubDrafts, setGithubDrafts] = useState<Record<number, string>>({});
  const [escalateRepoDrafts, setEscalateRepoDrafts] = useState<Record<number, string>>({});
  const [escalatingGithub, setEscalatingGithub] = useState(false);
  const [copiedMdId, setCopiedMdId] = useState<number | null>(null);

  // Comment & Verification inputs
  const [commentBody, setCommentBody] = useState('');
  const [commentVis, setCommentVis] = useState<'public' | 'internal_note' | 'developer_channel'>('public');
  const [verifyType, setVerifyType] = useState('player_confirmed');
  const [verifyEnv, setVerifyEnv] = useState('');
  const [verifyNotes, setVerifyNotes] = useState('');
  const [feedbackMsg, setFeedbackMsg] = useState<string | null>(null);

  const uniqueResources = useMemo(() => {
    const names = new Set<string>();
    for (const i of data.issues) {
      if (i.resourceName) names.add(i.resourceName);
    }
    return Array.from(names).sort();
  }, [data.issues]);

  // Duplicate detection hint while composing a report
  const possibleDuplicates = useMemo(() => {
    const qTitle = reportTitle.trim().toLowerCase();
    const qRes = reportResourceName.trim().toLowerCase();
    if (qTitle.length < 4 && !qRes) return [];
    const tokens = qTitle.split(/\s+/).filter((t) => t.length > 3);
    return data.issues
      .filter((issue) => {
        const resMatch = qRes && (issue.resourceName || '').toLowerCase() === qRes;
        const titleLower = issue.title.toLowerCase();
        const wordMatches = tokens.filter((tk) => titleLower.includes(tk)).length;
        return (resMatch && wordMatches >= 1) || wordMatches >= 2;
      })
      .slice(0, 3);
  }, [reportTitle, reportResourceName, data.issues]);

  const watchedIssueIdSet = useMemo(() => {
    if (!data.currentUser) return new Set<number>();
    return new Set(
      (data.issueVotes || [])
        .filter((v) => v.userId === data.currentUser?.id)
        .map((v) => v.issueId)
    );
  }, [data.issueVotes, data.currentUser]);

  const userOrgIds = useMemo(() => {
    if (!data.currentUser) return new Set<number>();
    const ids = new Set<number>();
    for (const org of data.organizations) {
      if (org.ownerId === data.currentUser.id) ids.add(org.id);
    }
    for (const mem of data.organizationMembers) {
      if (mem.userId === data.currentUser.id) ids.add(mem.organizationId);
    }
    return ids;
  }, [data.currentUser, data.organizations, data.organizationMembers]);

  const issueAccessScope = useMemo(() => {
    if (!data.currentUser) {
      return {
        ownedServerIds: new Set<number>(),
        ownedResourceIds: new Set<number>(),
        managedAssetIds: new Set<number>(),
        accessibleAssetIds: new Set<number>(),
      };
    }
    const ownedServerIds = new Set<number>();
    for (const s of data.servers) {
      if (s.ownerId === data.currentUser.id || (s.organizationId && userOrgIds.has(s.organizationId))) {
        ownedServerIds.add(s.id);
      }
    }
    const ownedResourceIds = new Set<number>();
    for (const r of data.resources) {
      if (r.developerId === data.currentUser.id || (r.organizationId && userOrgIds.has(r.organizationId))) {
        ownedResourceIds.add(r.id);
      }
    }
    const managedAssetIds = new Set<number>();
    const accessibleAssetIds = new Set<number>();
    for (const a of data.assetProjects) {
      if (a.ownerId === data.currentUser.id || (a.organizationId && userOrgIds.has(a.organizationId))) {
        managedAssetIds.add(a.id);
        accessibleAssetIds.add(a.id);
      }
    }
    for (const col of data.assetCollaborators || []) {
      if (col.userId === data.currentUser.id) {
        accessibleAssetIds.add(col.assetProjectId);
        if (col.role === 'admin' || col.role === 'contributor' || col.role === 'reviewer') {
          managedAssetIds.add(col.assetProjectId);
        }
      }
    }
    return { ownedServerIds, ownedResourceIds, managedAssetIds, accessibleAssetIds };
  }, [data.currentUser, data.servers, data.resources, data.assetProjects, data.assetCollaborators, userOrgIds]);

  const triageableIssueIdSet = useMemo(() => {
    if (!data.currentUser) return new Set<number>();
    const set = new Set<number>();
    for (const iss of data.issues) {
      if (canUserTriageIssue(data.currentUser, iss, issueAccessScope)) {
        set.add(iss.id);
      }
    }
    return set;
  }, [data.currentUser, data.issues, issueAccessScope]);

  const canManageTriage = Boolean(
    data.currentUser?.roles?.some((role) =>
      [
        'Server Owner',
        'Server Administrator',
        'Server Staff',
        'Developer',
        'Developer Team Member',
        '3D Artist',
        'Asset Team Member',
        'SIDEQUEST Moderator',
        'SIDEQUEST Administrator',
      ].includes(role)
    )
  );

  const canEditClusters = Boolean(
    data.currentUser &&
      (isGlobalModeratorOrAdmin(data.currentUser.roles) ||
        issueAccessScope.ownedServerIds.size > 0 ||
        issueAccessScope.ownedResourceIds.size > 0 ||
        issueAccessScope.managedAssetIds.size > 0)
  );

  const isIssueOverdue = (issue: IssueItem) =>
    Boolean(
      issue.resolutionDeadline &&
        filterNow > 0 &&
        new Date(issue.resolutionDeadline).getTime() < filterNow &&
        !['Resolved', "Won't Fix", 'Duplicate'].includes(issue.status)
    );

  const overdueIssuesCount = useMemo(() => {
    if (filterNow <= 0) return 0;
    return data.issues.filter(
      (i) =>
        Boolean(i.resolutionDeadline) &&
        new Date(i.resolutionDeadline!).getTime() < filterNow &&
        !['Resolved', "Won't Fix", 'Duplicate'].includes(i.status)
    ).length;
  }, [data.issues, filterNow]);

  const filteredIssues = useMemo(() => {
    const cutoff =
      filterNow <= 0
        ? 0
        : dateFilter === '24h'
        ? filterNow - 86400000
        : dateFilter === '7d'
        ? filterNow - 7 * 86400000
        : dateFilter === '30d'
        ? filterNow - 30 * 86400000
        : 0;

    return data.issues.filter((i) => {
      if (ownershipFilter === 'open' && ['Resolved', "Won't Fix", 'Duplicate'].includes(i.status)) {
        return false;
      }
      if (
        ownershipFilter === 'overdue' &&
        (!i.resolutionDeadline ||
          filterNow <= 0 ||
          new Date(i.resolutionDeadline).getTime() >= filterNow ||
          ['Resolved', "Won't Fix", 'Duplicate'].includes(i.status))
      ) {
        return false;
      }
      if (ownershipFilter === 'mine' && (!data.currentUser || i.reporterUserId !== data.currentUser.id)) {
        return false;
      }
      if (
        ownershipFilter === 'assigned' &&
        (!data.currentUser ||
          (i.assignedStaffId !== data.currentUser.id && i.assignedDeveloperId !== data.currentUser.id))
      ) {
        return false;
      }
      if (ownershipFilter === 'watched' && !watchedIssueIdSet.has(i.id)) {
        return false;
      }
      if (statusFilter !== 'all' && i.status !== statusFilter) return false;
      if (categoryFilter !== 'all' && i.category !== categoryFilter) return false;
      if (priorityFilter !== 'all' && i.priority !== priorityFilter) return false;
      if (resourceFilter !== 'all' && (i.resourceName || '') !== resourceFilter) return false;
      if (assetFilter !== 'all' && String(i.assetProjectId || '') !== assetFilter) return false;
      if (cutoff && new Date(i.createdAt).getTime() < cutoff) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        if (
          !i.referenceCode.toLowerCase().includes(q) &&
          !i.title.toLowerCase().includes(q) &&
          !(i.resourceName || '').toLowerCase().includes(q) &&
          !(i.errorSignature || '').toLowerCase().includes(q)
        ) {
          return false;
        }
      }
      return true;
    });
  }, [
    data.issues,
    data.currentUser,
    ownershipFilter,
    watchedIssueIdSet,
    statusFilter,
    categoryFilter,
    priorityFilter,
    resourceFilter,
    assetFilter,
    dateFilter,
    filterNow,
    searchQuery,
  ]);

  const activeIssue =
    lookedUpIssue ||
    data.issues.find((i) => i.id === selectedIssueId) ||
    filteredIssues[0] ||
    null;

  const isDisplayingLookedUp = Boolean(lookedUpIssue && activeIssue?.id === lookedUpIssue.id);

  const activeComments = activeIssue
    ? isDisplayingLookedUp && lookedUpDetails
      ? lookedUpDetails.comments
      : data.issueComments.filter((c) => c.issueId === activeIssue.id)
    : [];
  const activeHistory = activeIssue
    ? isDisplayingLookedUp && lookedUpDetails
      ? lookedUpDetails.history
      : data.issueHistory.filter((h) => h.issueId === activeIssue.id)
    : [];
  const activeVerifications = activeIssue
    ? isDisplayingLookedUp && lookedUpDetails
      ? lookedUpDetails.verifications
      : data.fixVerifications.filter((v) => v.issueId === activeIssue.id)
    : [];

  const voteCountByIssue = useMemo(() => {
    const map = new Map<number, number>();
    for (const v of data.issueVotes || []) {
      map.set(v.issueId, (map.get(v.issueId) || 0) + 1);
    }
    return map;
  }, [data.issueVotes]);

  const activeIssueVote =
    activeIssue && data.currentUser
      ? (data.issueVotes || []).find(
          (v) => v.issueId === activeIssue.id && v.userId === data.currentUser?.id
        ) || null
      : null;

  const activeIssueWatching =
    activeIssue && data.currentUser
      ? Array.isArray(data.issueWatchers)
        ? data.issueWatchers.some(
            (w) => w.issueId === activeIssue.id && w.userId === data.currentUser?.id
          )
        : Boolean(activeIssueVote?.watchUpdates)
      : false;

  const handleToggleIssueVote = async (issueId: number, watchOnly = false) => {
    if (issueId < 0) {
      pushToast('Sample demo issues are read-only previews. Switch to live mode to submit or vote.', 'info');
      return;
    }
    const res = await apiFetch('/api/issues', {
      method: 'PATCH',
      body: JSON.stringify({ issueId, action: 'toggle_vote', watchOnly }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      setFeedbackMsg(json.error || 'Sign in to upvote issues and receive fix alerts.');
      return;
    }
    if (watchOnly) {
      pushToast(json.watchUpdates ? 'Fix alerts enabled for this issue.' : 'Fix alerts paused.', 'info');
    } else {
      pushToast(json.voted ? 'Added "+1 I have this issue too" & enabled fix alerts.' : 'Removed issue vote.', 'success');
    }
    await onRefresh();
  };

  const handleParseConsoleLog = () => {
    const parsed = parseFivemConsoleError(rawConsoleLog);
    setParsedLogPreview(parsed);
    if (parsed.resourceName) setReportResourceName(parsed.resourceName);
    if (parsed.frameworkHint) setReportFramework(parsed.frameworkHint);
    if (parsed.suggestedCategory) setReportCategory(parsed.suggestedCategory);
    if (parsed.suggestedPriority) setReportPriority(parsed.suggestedPriority);
    if (parsed.errorSignature) setReportErrorSig(parsed.errorSignature);
    if (parsed.cleanSummary && !reportTitle.trim()) setReportTitle(parsed.cleanSummary);
    if (rawConsoleLog.trim() && !reportDesc.trim()) {
      setReportDesc(`Extracted from FiveM console trace:\n${rawConsoleLog.trim().slice(0, 600)}`);
    }
    pushToast('Parsed FiveM console trace and pre-filled report fields.', 'success');
  };

  const staffCandidates = data.users.filter((u) =>
    u.roles.some((r) => ['Server Owner', 'Server Administrator', 'Server Staff', 'Community Moderator'].includes(r))
  );
  const developerCandidates = data.users.filter((u) =>
    u.roles.some((r) => ['Developer', 'Developer Team Member', '3D Artist'].includes(r))
  );

  const handleLocalFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setLocalScreenshotName(file.name);
    try {
      const compressed = await compressImageFileToDataUrl(file);
      if (compressed.length > 350_000) {
        setLocalScreenshotName('');
        setLocalScreenshotPreview('');
        pushToast('Screenshot exceeds 350KB after compression. Choose a smaller image.', 'error');
        return;
      }
      setLocalScreenshotPreview(compressed);
      pushToast(`Screenshot "${file.name}" compressed and ready to attach.`, 'success');
    } catch {
      setLocalScreenshotName('');
      setLocalScreenshotPreview('');
      pushToast('Could not read screenshot image file.', 'error');
    } finally {
      e.target.value = '';
    }
  };

  const handleBulkTriage = async () => {
    if (selectedIssueIds.length === 0) return;
    if (!bulkStatus && !bulkPriority && !bulkDeveloperId && !bulkClusterId) {
      setFeedbackMsg('Choose at least one triage field (status, priority, developer, or cluster) to apply.');
      return;
    }
    setBulkBusy(true);
    setFeedbackMsg(null);
    try {
      const res = await apiFetch('/api/issues', {
        method: 'PATCH',
        body: JSON.stringify({
          action: 'bulk_triage',
          issueIds: selectedIssueIds,
          status: bulkStatus || undefined,
          priority: bulkPriority || undefined,
          assignedDeveloperId: bulkDeveloperId ? Number(bulkDeveloperId) : undefined,
          clusterId: bulkClusterId ? Number(bulkClusterId) : undefined,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedbackMsg(json.error || 'Bulk triage failed.');
        return;
      }
      pushToast(`Updated ${json.updatedCount || selectedIssueIds.length} FIXLOOP issues.`, 'success');
      setSelectedIssueIds([]);
      setBulkStatus('');
      setBulkPriority('');
      setBulkDeveloperId('');
      setBulkClusterId('');
      await onRefresh();
    } finally {
      setBulkBusy(false);
    }
  };

  const handleSaveClusterEdit = async (clusterId: number) => {
    setClusterSaving(true);
    setFeedbackMsg(null);
    try {
      const res = await apiFetch('/api/issues', {
        method: 'PATCH',
        body: JSON.stringify({
          action: 'update_cluster',
          clusterId,
          fixStatus: clusterFixStatusDraft,
          knownWorkaround: clusterWorkaroundDraft,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedbackMsg(json.error || 'Could not update incident cluster.');
        return;
      }
      pushToast('Updated incident cluster workaround & fix status.', 'success');
      setEditingClusterId(null);
      await onRefresh();
    } finally {
      setClusterSaving(false);
    }
  };

  const validateReportForm = (): Partial<Record<ReportFieldErrorKey, string>> => {
    const errs: Partial<Record<ReportFieldErrorKey, string>> = {};
    const titleTrim = reportTitle.trim();
    const descTrim = reportDesc.trim();
    const verTrim = reportResourceVersion.trim();
    const evTrim = reportEvidence.trim();

    if (!titleTrim) {
      errs.title = 'Issue title is required (5 to 140 characters).';
    } else if (titleTrim.length < 5) {
      errs.title = 'Issue title must be at least 5 characters.';
    } else if (titleTrim.length > 140) {
      errs.title = 'Issue title must be 140 characters or fewer.';
    }

    if (!descTrim) {
      errs.description = 'Problem description is required (at least 15 characters).';
    } else if (descTrim.length < 15) {
      errs.description = 'Please describe what happened in at least 15 characters.';
    } else if (descTrim.length > 3000) {
      errs.description = 'Problem description must be 3000 characters or fewer.';
    }

    if (verTrim && !SEMVER_OPTIONAL_REGEX.test(verTrim)) {
      errs.resourceVersion = 'Use a semantic version like 1.0.0 or v2.4.1-hotfix (or leave blank).';
    }

    if (evTrim) {
      try {
        const parsed = new URL(evTrim);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
          errs.evidenceUrl = 'Evidence link must start with https:// or http://.';
        }
      } catch {
        errs.evidenceUrl = 'Enter a valid URL starting with https:// or http://.';
      }
    }

    if (reportPublic && !publicPublishConsent) {
      errs.publicPublishConsent =
        'Confirm that this report contains no private tokens or player IPs before publishing publicly.';
    }

    return errs;
  };

  const focusFirstInvalidField = (errs: Partial<Record<ReportFieldErrorKey, string>>) => {
    if (errs.title) titleInputRef.current?.focus();
    else if (errs.description) descInputRef.current?.focus();
    else if (errs.resourceVersion) versionInputRef.current?.focus();
    else if (errs.evidenceUrl) evidenceInputRef.current?.focus();
    else if (errs.publicPublishConsent) publicConsentRef.current?.focus();
  };

  const submitReportRequest = async () => {
    const clientErrors = validateReportForm();
    if (Object.keys(clientErrors).length > 0) {
      setFieldErrors(clientErrors);
      setSubmitError('Please review the highlighted fields below before submitting.');
      focusFirstInvalidField(clientErrors);
      return;
    }

    setFieldErrors({});
    setSubmitError(null);
    setSubmitting(true);
    setFeedbackMsg(null);

    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 15_000);

    try {
      const evidenceList: string[] = [];
      if (reportEvidence.trim()) {
        evidenceList.push(reportEvidence.trim());
      }
      if (localScreenshotPreview && localScreenshotPreview.startsWith('data:image/')) {
        evidenceList.push(localScreenshotPreview);
      }
      const parsedServerId = reportServerId ? Number(reportServerId) : null;
      const safeServerId = parsedServerId && parsedServerId > 0 ? parsedServerId : null;
      const parsedAssetId = reportAssetProjectId ? Number(reportAssetProjectId) : null;
      const safeAssetId = parsedAssetId && parsedAssetId > 0 ? parsedAssetId : null;
      const parsedAssetVerId = reportAssetVersionId ? Number(reportAssetVersionId) : null;
      const safeAssetVerId =
        safeAssetId && parsedAssetVerId && parsedAssetVerId > 0 ? parsedAssetVerId : null;
      const cleanResName = reportResourceName.trim();
      const matchedCatalogRes = cleanResName
        ? data.resources.find(
            (r) =>
              r.name.toLowerCase() === cleanResName.toLowerCase() ||
              r.slug.toLowerCase() === cleanResName.toLowerCase()
          )
        : undefined;

      const res = await apiFetch('/api/issues', {
        method: 'POST',
        signal: controller.signal,
        body: JSON.stringify({
          serverId: safeServerId,
          resourceId: matchedCatalogRes && matchedCatalogRes.id > 0 ? matchedCatalogRes.id : undefined,
          assetProjectId: safeAssetId ?? undefined,
          assetVersionId: safeAssetVerId ?? undefined,
          resourceName: cleanResName,
          resourceVersion: reportResourceVersion.trim(),
          framework: reportFramework,
          fivemArtifact: reportArtifact.trim(),
          category: reportCategory,
          title: reportTitle.trim(),
          description: reportDesc.trim(),
          reproductionSteps: reportSteps.trim(),
          mapLocation: reportMapLoc.trim(),
          errorSignature: reportErrorSig.trim(),
          evidenceUrls: evidenceList,
          priority: reportPriority,
          isAnonymous: reportAnonymous,
          isPublic: reportPublic,
          publicPublishConsent: reportPublic ? publicPublishConsent : false,
          sourceChannel: 'web',
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (json.fieldErrors && typeof json.fieldErrors === 'object') {
          setFieldErrors(json.fieldErrors);
          focusFirstInvalidField(json.fieldErrors);
        }
        throw new Error(json.error || `Failed to submit report (HTTP ${res.status})`);
      }

      setReportResult({
        referenceCode: json.issue.referenceCode,
        trackingToken: json.issue.trackingToken,
        clusterConfidence: json.correlation?.confidenceScore || 0,
        isPublic: Boolean(json.issue.isPublic),
      });
      setReportTitle('');
      setReportDesc('');
      setReportSteps('');
      setReportResourceVersion('');
      setReportAssetProjectId('');
      setReportAssetVersionId('');
      setReportErrorSig('');
      setReportEvidence('');
      setLocalScreenshotName('');
      setLocalScreenshotPreview('');
      setRawConsoleLog('');
      setParsedLogPreview(null);
      setReportPublic(false);
      setPublicPublishConsent(false);
      setFieldErrors({});
      setSubmitError(null);
      try {
        window.localStorage.removeItem(FIXLOOP_DRAFT_KEY);
      } catch {}
      pushToast(`Submitted ${json.issue.referenceCode} to FIXLOOP.`, 'success');
      await onRefresh();
      setSelectedIssueId(json.issue.id);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setSubmitError(
          'Submission timed out after 15 seconds. All of your entered fields are preserved — click Retry Submission.'
        );
      } else {
        setSubmitError(err instanceof Error ? err.message : 'Submission error. Your inputs have been preserved.');
      }
    } finally {
      window.clearTimeout(timeoutId);
      setSubmitting(false);
    }
  };

  const handleReportSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await submitReportRequest();
  };

  const refreshLookedUp = async (issue: IssueItem) => {
    const res = await fetch(`/api/issues?token=${encodeURIComponent(issue.trackingToken)}`);
    if (res.ok) {
      const parsed = await safeReadJson<{
        issue?: IssueItem;
        comments?: IssueCommentItem[];
        history?: IssueHistoryItem[];
        verifications?: FixVerificationItem[];
      }>(res);
      if (parsed.data?.issue) {
        setLookedUpIssue(parsed.data.issue);
        setLookedUpDetails({
          comments: parsed.data.comments || [],
          history: parsed.data.history || [],
          verifications: parsed.data.verifications || [],
        });
      }
    }
  };

  const handleLookup = async (e: React.FormEvent) => {
    e.preventDefault();
    setLookupError(null);
    const val = lookupInput.trim();
    if (!val) return;
    const param = val.toUpperCase().startsWith('SQ-')
      ? `ref=${encodeURIComponent(val)}`
      : `token=${encodeURIComponent(val)}`;
    const res = await fetch(`/api/issues?${param}`);
    const parsed = await safeReadJson<{
      error?: string;
      issue?: IssueItem;
      comments?: IssueCommentItem[];
      history?: IssueHistoryItem[];
      verifications?: FixVerificationItem[];
    }>(res);
    const json = parsed.data || {};
    if (!res.ok || !json.issue) {
      setLookupError(parsed.error || json.error || 'Not found');
      return;
    }
    setLookedUpIssue(json.issue);
    setLookedUpDetails({
      comments: json.comments || [],
      history: json.history || [],
      verifications: json.verifications || [],
    });
    setSubTab('inbox');
  };

  const handlePatchIssue = async (issueId: number, payload: Record<string, unknown>) => {
    if (issueId < 0) {
      pushToast('Sample demo issues cannot be modified. Switch to live mode to triage real issues.', 'info');
      return;
    }
    setFeedbackMsg(null);
    const res = await apiFetch('/api/issues', {
      method: 'PATCH',
      body: JSON.stringify({ issueId, ...payload }),
    });
    const parsed = await safeReadJson<{ error?: string }>(res);
    if (!res.ok) {
      setFeedbackMsg(parsed.error || 'Sign in as staff/owner/developer to update triage fields.');
      return;
    }
    await onRefresh();
    if (isDisplayingLookedUp && lookedUpIssue) {
      await refreshLookedUp(lookedUpIssue);
    }
    setFeedbackMsg('Issue triage updated and recorded in audit history.');
  };

  const handleAddComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeIssue || !commentBody.trim()) return;
    if (activeIssue.id < 0) {
      pushToast('Sample demo issues cannot receive comments. Switch to live mode to comment on real reports.', 'info');
      return;
    }
    setFeedbackMsg(null);
    const res = await apiFetch('/api/issues', {
      method: 'PATCH',
      body: JSON.stringify({
        issueId: activeIssue.id,
        action: 'comment',
        body: commentBody,
        visibility: commentVis,
        trackingToken: activeIssue.trackingToken,
      }),
    });
    if (res.ok) {
      setCommentBody('');
      await onRefresh();
      if (isDisplayingLookedUp && lookedUpIssue) {
        await refreshLookedUp(lookedUpIssue);
      }
    } else {
      const parsed = await safeReadJson<{ error?: string }>(res);
      setFeedbackMsg(parsed.error || 'Could not post comment');
    }
  };

  const handleVerifyFix = async () => {
    if (!activeIssue) return;
    if (activeIssue.id < 0) {
      pushToast('Sample demo issues are read-only previews.', 'info');
      return;
    }
    setFeedbackMsg(null);
    const res = await apiFetch('/api/issues', {
      method: 'PATCH',
      body: JSON.stringify({
        issueId: activeIssue.id,
        action: 'verify_fix',
        verificationType: verifyType,
        verifierRole: data.currentUser?.roles.includes('Developer')
          ? 'developer'
          : data.currentUser?.roles.includes('Server Owner')
          ? 'server_owner'
          : 'player',
        environment: verifyEnv || `${activeIssue.framework || 'FiveM'} / ${activeIssue.resourceVersion || 'latest'}`,
        notes: verifyNotes,
        trackingToken: activeIssue.trackingToken,
      }),
    });
    if (res.ok) {
      setVerifyNotes('');
      setVerifyEnv('');
      setFeedbackMsg('Fix verification step recorded in auditable history.');
      await onRefresh();
      if (isDisplayingLookedUp && lookedUpIssue) {
        await refreshLookedUp(lookedUpIssue);
      }
    } else {
      const parsed = await safeReadJson<{ error?: string }>(res);
      setFeedbackMsg(parsed.error || 'Could not record verification');
    }
  };

  // Analytics calculations (strictly computed from DB records, never fabricated)
  const totalIssues = data.issues.length;
  const resolvedIssues = data.issues.filter((i) => i.status === 'Resolved');
  const resolvedCount = resolvedIssues.length;
  const reopenedCount = data.issues.filter((i) => i.status === 'Reopened').length;

  const avgMttrHours = useMemo(() => {
    if (resolvedIssues.length === 0) return null;
    const totalHours = resolvedIssues.reduce((sum, item) => {
      const diffMs = Math.max(0, new Date(item.updatedAt).getTime() - new Date(item.createdAt).getTime());
      return sum + diffMs / 3600000;
    }, 0);
    return Math.round((totalHours / resolvedIssues.length) * 10) / 10;
  }, [resolvedIssues]);

  const verifiedPassCount = data.fixVerifications.filter((v) =>
    ['player_confirmed', 'independently_validated', 'server_tested'].includes(v.verificationType)
  ).length;
  const fixSuccessRate =
    data.fixVerifications.length > 0
      ? Math.round((verifiedPassCount / data.fixVerifications.length) * 100)
      : 0;

  const byCategory = Object.entries(
    data.issues.reduce<Record<string, number>>((acc, item) => {
      acc[item.category] = (acc[item.category] || 0) + 1;
      return acc;
    }, {})
  ).sort((a, b) => b[1] - a[1]);

  const byFramework = Object.entries(
    data.issues.reduce<Record<string, number>>((acc, item) => {
      const fw = item.framework || 'Unspecified';
      acc[fw] = (acc[fw] || 0) + 1;
      return acc;
    }, {})
  ).sort((a, b) => b[1] - a[1]);

  const byResource = Object.entries(
    data.issues.reduce<Record<string, number>>((acc, item) => {
      const resName = item.resourceName || 'General / Unspecified';
      acc[resName] = (acc[resName] || 0) + 1;
      return acc;
    }, {})
  ).sort((a, b) => b[1] - a[1]);

  return (
    <div className="space-y-6">
      {/* Header & Sub-Navigation */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white flex items-center gap-2.5">
            <Bug className="w-6 h-6 text-blue-500" />
            <span>FIXLOOP Issue & Fix Intelligence Network</span>
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            Cross-server issue reporting, 12-stage auditable triage, correlation signals, and multi-party fix verification.
          </p>
        </div>
        <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-200/70 dark:bg-[#111827] border border-slate-200 dark:border-slate-800 max-w-full overflow-x-auto">
          {(
            [
              { id: 'inbox', label: 'Issue Console' },
              { id: 'report', label: 'Report Problem' },
              { id: 'intelligence', label: 'Network Correlation' },
              { id: 'reports_analytics', label: 'Intelligence Reports' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              onClick={() => setSubTab(tab.id)}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                subTab === tab.id
                  ? 'bg-white dark:bg-blue-600 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {feedbackMsg && (
        <div className="px-4 py-2.5 rounded-lg border border-blue-500/30 bg-blue-500/10 text-xs text-blue-600 dark:text-blue-300 flex flex-wrap items-center justify-between gap-2">
          <span>{feedbackMsg}</span>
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

      {/* Tracking Token Lookup Bar */}
      <form
        onSubmit={handleLookup}
        className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] focus-within:ring-2 focus-within:ring-blue-500"
      >
        <div className="flex-1 flex items-center gap-2">
          <Search className="w-4 h-4 text-slate-400 shrink-0" />
          <input
            type="text"
            value={lookupInput}
            onChange={(e) => setLookupInput(e.target.value)}
            aria-label="Track report by Reference ID or Private Tracking Token"
            placeholder="Track any report by Reference (SQ-1041) or Private Tracking Token..."
            className="w-full bg-transparent text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none"
          />
        </div>
        <div className="flex items-center gap-2">
          {lookedUpIssue && (
            <button
              type="button"
              onClick={() => {
                setLookedUpIssue(null);
                setLookedUpDetails(null);
                setLookupInput('');
              }}
              className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs"
            >
              Clear Lookup
            </button>
          )}
          <button
            type="submit"
            className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium whitespace-nowrap shrink-0"
          >
            Track Report
          </button>
        </div>
        {lookupError && <span role="alert" className="text-xs text-rose-500">{lookupError}</span>}
      </form>

      {/* TAB 1: PLAYER REPORT FORM (Private-by-Default + Validated + No Account Required) */}
      {subTab === 'report' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <form
            noValidate
            onSubmit={handleReportSubmit}
            className="lg:col-span-8 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 space-y-5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
                  Submit a FiveM Problem Report
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  Reports are <strong>private by default</strong> (scoped to you, server staff, and resource maintainers). You will receive a private tracking token immediately after submitting.
                </p>
              </div>
              {draftRestored && (reportTitle || reportDesc) && (
                <button
                  type="button"
                  onClick={() => {
                    setReportTitle('');
                    setReportDesc('');
                    setReportSteps('');
                    setReportErrorSig('');
                    setFieldErrors({});
                    setSubmitError(null);
                    try {
                      window.localStorage.removeItem(FIXLOOP_DRAFT_KEY);
                    } catch {}
                  }}
                  className="text-[11px] font-mono text-blue-500 hover:underline"
                >
                  Draft auto-restored · Clear
                </button>
              )}
            </div>

            {submitError && (
              <div
                role="alert"
                className="p-3.5 rounded-lg border border-rose-500/40 bg-rose-500/10 text-xs text-rose-700 dark:text-rose-300 flex flex-wrap items-center justify-between gap-3"
              >
                <div className="flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{submitError}</span>
                </div>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={submitReportRequest}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-medium shrink-0 disabled:opacity-50"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Retry Submission</span>
                </button>
              </div>
            )}

            {/* FiveM F8 / txAdmin Console Error Parser */}
            <div className="p-4 rounded-xl bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="fixloop-console-trace"
                  className="text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5"
                >
                  <Terminal className="w-3.5 h-3.5 text-blue-500" />
                  <span>Paste F8 / txAdmin Console Trace to Auto-Fill</span>
                </label>
                <button
                  type="button"
                  onClick={handleParseConsoleLog}
                  disabled={!rawConsoleLog.trim()}
                  className="px-3 py-1 rounded-md bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white text-[11px] font-medium shrink-0"
                >
                  Parse Console Log
                </button>
              </div>
              <textarea
                id="fixloop-console-trace"
                rows={2}
                value={rawConsoleLog}
                onChange={(e) => setRawConsoleLog(e.target.value)}
                placeholder="[script:cw-inventory-grid] SCRIPT ERROR: @cw-inventory-grid/client/nui.lua:142: attempt to index a nil value..."
                className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] px-3 py-2 text-xs font-mono"
              />
              {parsedLogPreview && parsedLogPreview.errorSignature && (
                <p className="text-[11px] font-mono text-emerald-500">
                  Detected: {parsedLogPreview.resourceName || 'Unknown resource'}
                  {parsedLogPreview.lineNumber ? `:${parsedLogPreview.lineNumber}` : ''}
                  {parsedLogPreview.frameworkHint ? ` · ${parsedLogPreview.frameworkHint}` : ''}
                  {` · ${parsedLogPreview.suggestedCategory} · priority=${parsedLogPreview.suggestedPriority}`}
                </p>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label
                  htmlFor="fixloop-server-select"
                  className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1.5"
                >
                  Server (Optional)
                </label>
                <select
                  id="fixloop-server-select"
                  value={reportServerId}
                  onChange={(e) => {
                    const id = e.target.value;
                    setReportServerId(id);
                    const srv = data.servers.find((s) => String(s.id) === id);
                    if (srv) {
                      setReportFramework(srv.framework);
                      setReportArtifact(srv.artifactVersion);
                    }
                  }}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-sm"
                >
                  <option value="">General / Unspecified Server</option>
                  {data.servers.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.framework})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label
                  htmlFor="fixloop-category-select"
                  className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1.5"
                >
                  Category
                </label>
                <select
                  id="fixloop-category-select"
                  value={reportCategory}
                  onChange={(e) => setReportCategory(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-sm"
                >
                  {REPORT_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label
                htmlFor="fixloop-issue-title"
                className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1.5"
              >
                Issue Title <span className="text-rose-500">*</span>
              </label>
              <input
                ref={titleInputRef}
                id="fixloop-issue-title"
                type="text"
                required
                minLength={5}
                maxLength={140}
                value={reportTitle}
                aria-invalid={Boolean(fieldErrors.title)}
                aria-describedby={fieldErrors.title ? 'fixloop-title-error' : undefined}
                onChange={(e) => {
                  const val = e.target.value;
                  setReportTitle(val);
                  if (fieldErrors.title && val.trim().length >= 5 && val.trim().length <= 140) {
                    setFieldErrors((prev) => ({ ...prev, title: undefined }));
                  }
                }}
                placeholder="Short summary of what broke (e.g. Inventory cursor stays frozen on trunk close)"
                className={`w-full rounded-lg border bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-sm ${
                  fieldErrors.title
                    ? 'border-rose-500 ring-1 ring-rose-500/40'
                    : 'border-slate-200 dark:border-slate-800'
                }`}
              />
              {fieldErrors.title && (
                <p id="fixloop-title-error" role="alert" className="text-xs text-rose-500 mt-1">
                  {fieldErrors.title}
                </p>
              )}
            </div>

            {/* Duplicate Detection Hint */}
            {possibleDuplicates.length > 0 && (
              <div className="p-3.5 rounded-lg border border-amber-500/30 bg-amber-500/10 space-y-2">
                <p className="text-xs font-semibold text-amber-600 dark:text-amber-300">
                  Similar reports already exist on FIXLOOP — check if your issue matches before creating a duplicate:
                </p>
                <div className="space-y-1">
                  {possibleDuplicates.map((dup) => (
                    <button
                      key={dup.id}
                      type="button"
                      onClick={() => {
                        setSelectedIssueId(dup.id);
                        setLookedUpIssue(null);
                        setSubTab('inbox');
                      }}
                      className="w-full text-start text-xs text-slate-700 dark:text-slate-200 hover:underline flex items-center justify-between"
                    >
                      <span>
                        <strong className="font-mono">{dup.referenceCode}</strong> — {dup.title}
                      </span>
                      <span className="font-mono text-amber-500">{dup.status}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div>
              <label
                htmlFor="fixloop-issue-desc"
                className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1.5"
              >
                What happened? <span className="text-rose-500">*</span>
              </label>
              <textarea
                ref={descInputRef}
                id="fixloop-issue-desc"
                required
                minLength={15}
                rows={4}
                value={reportDesc}
                aria-invalid={Boolean(fieldErrors.description)}
                aria-describedby={fieldErrors.description ? 'fixloop-desc-error' : undefined}
                onChange={(e) => {
                  const val = e.target.value;
                  setReportDesc(val);
                  if (fieldErrors.description && val.trim().length >= 15 && val.trim().length <= 3000) {
                    setFieldErrors((prev) => ({ ...prev, description: undefined }));
                  }
                }}
                placeholder="Describe what you saw, expected behavior, and any visible error message (min 15 characters)."
                className={`w-full rounded-lg border bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-sm ${
                  fieldErrors.description
                    ? 'border-rose-500 ring-1 ring-rose-500/40'
                    : 'border-slate-200 dark:border-slate-800'
                }`}
              />
              {fieldErrors.description && (
                <p id="fixloop-desc-error" role="alert" className="text-xs text-rose-500 mt-1">
                  {fieldErrors.description}
                </p>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label
                  htmlFor="fixloop-resource-name"
                  className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1.5"
                >
                  Affected Resource (Optional)
                </label>
                <input
                  id="fixloop-resource-name"
                  type="text"
                  list="fixloop-catalog-resources"
                  value={reportResourceName}
                  onChange={(e) => setReportResourceName(e.target.value)}
                  placeholder="e.g. cw-inventory-grid"
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-sm font-mono"
                />
                <datalist id="fixloop-catalog-resources">
                  {data.resources.map((r) => (
                    <option key={r.id} value={r.name}>
                      {r.name} (v{r.currentVersion} · {r.category || 'Scripts'})
                    </option>
                  ))}
                </datalist>
              </div>
              <div>
                <label
                  htmlFor="fixloop-resource-version"
                  className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1.5"
                >
                  Resource Version (Optional)
                </label>
                <input
                  ref={versionInputRef}
                  id="fixloop-resource-version"
                  type="text"
                  value={reportResourceVersion}
                  aria-invalid={Boolean(fieldErrors.resourceVersion)}
                  aria-describedby={fieldErrors.resourceVersion ? 'fixloop-version-error' : undefined}
                  onChange={(e) => {
                    const val = e.target.value;
                    setReportResourceVersion(val);
                    if (
                      fieldErrors.resourceVersion &&
                      (!val.trim() || SEMVER_OPTIONAL_REGEX.test(val.trim()))
                    ) {
                      setFieldErrors((prev) => ({ ...prev, resourceVersion: undefined }));
                    }
                  }}
                  placeholder="e.g. 1.0.0"
                  className={`w-full rounded-lg border bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-sm font-mono ${
                    fieldErrors.resourceVersion
                      ? 'border-rose-500 ring-1 ring-rose-500/40'
                      : 'border-slate-200 dark:border-slate-800'
                  }`}
                />
                {(() => {
                  const matchedRes = reportResourceName.trim()
                    ? data.resources.find(
                        (r) => r.name.toLowerCase() === reportResourceName.trim().toLowerCase()
                      )
                    : undefined;
                  if (!matchedRes || reportResourceVersion.trim() === matchedRes.currentVersion) {
                    return null;
                  }
                  return (
                    <button
                      type="button"
                      onClick={() => {
                        setReportResourceVersion(matchedRes.currentVersion);
                        setFieldErrors((prev) => ({ ...prev, resourceVersion: undefined }));
                      }}
                      className="mt-1 text-[11px] font-mono text-blue-500 hover:underline"
                    >
                      Use catalog latest v{matchedRes.currentVersion}
                    </button>
                  );
                })()}
                {fieldErrors.resourceVersion && (
                  <p id="fixloop-version-error" role="alert" className="text-xs text-rose-500 mt-1">
                    {fieldErrors.resourceVersion}
                  </p>
                )}
              </div>
              <div>
                <label
                  htmlFor="fixloop-framework-select"
                  className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1.5"
                >
                  Framework / Artifact (Optional)
                </label>
                <div className="flex gap-1.5">
                  <select
                    id="fixloop-framework-select"
                    value={reportFramework}
                    onChange={(e) => setReportFramework(e.target.value)}
                    className="flex-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-2 py-2 text-xs"
                  >
                    <option value="Qbox">Qbox</option>
                    <option value="QBCore">QBCore</option>
                    <option value="ESX">ESX</option>
                    <option value="Standalone">Standalone</option>
                  </select>
                  <input
                    type="text"
                    aria-label="FiveM Artifact Build Number"
                    value={reportArtifact}
                    onChange={(e) => setReportArtifact(e.target.value)}
                    placeholder="10482"
                    className="w-20 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-2 py-2 text-xs font-mono"
                  />
                </div>
              </div>
            </div>

            {(() => {
              const linkableAssets = data.assetProjects.filter((a) => a.id > 0);
              const matchingAssetVersions = reportAssetProjectId
                ? (data.blenderAssetVersions || []).filter(
                    (v) => v.assetProjectId === Number(reportAssetProjectId)
                  )
                : [];
              return (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label
                      htmlFor="fixloop-asset-select"
                      className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1.5"
                    >
                      Linked 3D / MLO Asset (Optional)
                    </label>
                    <select
                      id="fixloop-asset-select"
                      value={reportAssetProjectId}
                      onChange={(e) => {
                        const val = e.target.value;
                        setReportAssetProjectId(val);
                        setReportAssetVersionId('');
                        const picked = linkableAssets.find((a) => String(a.id) === val);
                        if (picked) {
                          if ((picked.assetType === 'MLO' || picked.assetType === 'Map') && reportCategory === REPORT_CATEGORIES[0]) {
                            setReportCategory('MLO issues');
                          }
                        }
                      }}
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-xs"
                    >
                      <option value="">None (Script / General FiveM issue)</option>
                      {linkableAssets.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name} ({a.assetType} · v{a.currentVersion})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label
                      htmlFor="fixloop-asset-version-select"
                      className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1.5"
                    >
                      3D Asset Version (Optional)
                    </label>
                    <select
                      id="fixloop-asset-version-select"
                      value={reportAssetVersionId}
                      onChange={(e) => setReportAssetVersionId(e.target.value)}
                      disabled={!reportAssetProjectId || matchingAssetVersions.length === 0}
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-xs font-mono disabled:opacity-50"
                    >
                      <option value="">Latest / Unspecified version</option>
                      {matchingAssetVersions.map((v) => (
                        <option key={v.id} value={v.id}>
                          v{v.version} · {v.fileName}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              );
            })()}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label
                  htmlFor="fixloop-priority-select"
                  className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1.5"
                >
                  Suggested Priority
                </label>
                <select
                  id="fixloop-priority-select"
                  value={reportPriority}
                  onChange={(e) => setReportPriority(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-sm"
                >
                  <option value="low">Low</option>
                  <option value="medium">Medium</option>
                  <option value="high">High</option>
                  <option value="critical">Critical (Crash / Blocker)</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="fixloop-map-loc"
                  className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1.5"
                >
                  Map Location / Coordinates (Optional)
                </label>
                <input
                  id="fixloop-map-loc"
                  type="text"
                  value={reportMapLoc}
                  onChange={(e) => setReportMapLoc(e.target.value)}
                  placeholder="X: 215.4, Y: -810.2, Z: 30.7"
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-sm font-mono"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label
                  htmlFor="fixloop-evidence-url"
                  className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1.5"
                >
                  Screenshot / Clip URL (Optional)
                </label>
                <input
                  ref={evidenceInputRef}
                  id="fixloop-evidence-url"
                  type="url"
                  value={reportEvidence}
                  aria-invalid={Boolean(fieldErrors.evidenceUrl)}
                  aria-describedby={fieldErrors.evidenceUrl ? 'fixloop-evidence-error' : undefined}
                  onChange={(e) => {
                    const val = e.target.value;
                    setReportEvidence(val);
                    if (fieldErrors.evidenceUrl) {
                      if (!val.trim() || /^https?:\/\//i.test(val.trim())) {
                        setFieldErrors((prev) => ({ ...prev, evidenceUrl: undefined }));
                      }
                    }
                  }}
                  placeholder="https://..."
                  className={`w-full rounded-lg border bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-sm ${
                    fieldErrors.evidenceUrl
                      ? 'border-rose-500 ring-1 ring-rose-500/40'
                      : 'border-slate-200 dark:border-slate-800'
                  }`}
                />
                {fieldErrors.evidenceUrl && (
                  <p id="fixloop-evidence-error" role="alert" className="text-xs text-rose-500 mt-1">
                    {fieldErrors.evidenceUrl}
                  </p>
                )}
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1.5">
                  Or Attach Local Screenshot Preview
                </label>
                <label className="flex items-center gap-2 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-xs text-slate-500 cursor-pointer hover:border-blue-500">
                  <ImagePlus className="w-4 h-4 text-blue-500 shrink-0" />
                  <span className="truncate">{localScreenshotName || 'Choose image file...'}</span>
                  <input type="file" accept="image/*" onChange={handleLocalFileChange} className="hidden" />
                </label>
              </div>
            </div>

            {localScreenshotPreview && (
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-2.5 bg-slate-50 dark:bg-[#0B0F17] flex items-center justify-between gap-3">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={localScreenshotPreview}
                  alt="Attached bug preview"
                  className="max-h-36 rounded object-contain"
                />
                <button
                  type="button"
                  onClick={() => {
                    setLocalScreenshotName('');
                    setLocalScreenshotPreview('');
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300 hover:text-rose-500 shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>Remove</span>
                </button>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label
                  htmlFor="fixloop-repro-steps"
                  className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1.5"
                >
                  Reproduction Steps (Optional)
                </label>
                <input
                  id="fixloop-repro-steps"
                  type="text"
                  value={reportSteps}
                  onChange={(e) => setReportSteps(e.target.value)}
                  placeholder="1. Open trunk 2. Exit car..."
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label
                  htmlFor="fixloop-error-sig"
                  className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1.5"
                >
                  F8 Console / Error Signature (Optional)
                </label>
                <input
                  id="fixloop-error-sig"
                  type="text"
                  value={reportErrorSig}
                  onChange={(e) => setReportErrorSig(e.target.value)}
                  placeholder="e.g. NUI:SetNuiFocus lock"
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-sm font-mono"
                />
              </div>
            </div>

            {/* Visibility & Privacy Model (SQ-005: Private-by-Default + Separate Anonymity) */}
            <fieldset className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] space-y-3">
              <legend className="text-xs font-semibold text-slate-700 dark:text-slate-200 px-1">
                Report Privacy &amp; Identity Settings
              </legend>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <button
                  type="button"
                  onClick={() => {
                    setReportPublic(false);
                    setPublicPublishConsent(false);
                    setFieldErrors((prev) => ({ ...prev, publicPublishConsent: undefined }));
                  }}
                  aria-pressed={!reportPublic}
                  className={`p-3 rounded-lg border text-start transition-colors ${
                    !reportPublic
                      ? 'border-blue-500 bg-blue-600/10 text-slate-900 dark:text-white'
                      : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] text-slate-600 dark:text-slate-400'
                  }`}
                >
                  <p className="font-semibold">Private Report (Default)</p>
                  <p className="text-[11px] opacity-85 mt-0.5">
                    Visible only to you (tracking token), linked server Owner/Staff, assigned Developer, and SIDEQUEST moderators.
                  </p>
                </button>
                <button
                  type="button"
                  onClick={() => setReportPublic(true)}
                  aria-pressed={reportPublic}
                  className={`p-3 rounded-lg border text-start transition-colors ${
                    reportPublic
                      ? 'border-amber-500 bg-amber-500/10 text-slate-900 dark:text-white'
                      : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] text-slate-600 dark:text-slate-400'
                  }`}
                >
                  <p className="font-semibold">Public FIXLOOP Tracker</p>
                  <p className="text-[11px] opacity-85 mt-0.5">
                    Published on FIXLOOP public feeds &amp; server status pages so other players can vote &ldquo;Me Too&rdquo;.
                  </p>
                </button>
              </div>

              {reportPublic && (
                <div className="pt-1">
                  <label className="inline-flex items-start gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                    <input
                      ref={publicConsentRef}
                      type="checkbox"
                      checked={publicPublishConsent}
                      aria-invalid={Boolean(fieldErrors.publicPublishConsent)}
                      aria-describedby={fieldErrors.publicPublishConsent ? 'fixloop-consent-error' : undefined}
                      onChange={(e) => {
                        setPublicPublishConsent(e.target.checked);
                        if (e.target.checked) {
                          setFieldErrors((prev) => ({ ...prev, publicPublishConsent: undefined }));
                        }
                      }}
                      className="mt-0.5 rounded border-slate-400"
                    />
                    <span>
                      I confirm this report contains no private tokens, player IPs, or sensitive server credentials and consent to publishing it publicly.
                    </span>
                  </label>
                  {fieldErrors.publicPublishConsent && (
                    <p id="fixloop-consent-error" role="alert" className="text-xs text-rose-500 mt-1">
                      {fieldErrors.publicPublishConsent}
                    </p>
                  )}
                </div>
              )}

              <div className="pt-1 border-t border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={reportAnonymous}
                    onChange={(e) => setReportAnonymous(e.target.checked)}
                    className="rounded border-slate-400"
                  />
                  <span>Hide my handle (submit as Anonymous Player — separate from privacy level)</span>
                </label>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-5 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-sm font-medium transition-colors whitespace-nowrap shrink-0"
                >
                  {submitting ? 'Submitting...' : 'Submit Report'}
                </button>
              </div>
            </fieldset>
          </form>

          {/* Report Receipt & In-Game /sqreport Info */}
          <div className="lg:col-span-4 space-y-4">
            {reportResult && (
              <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-5 space-y-2.5">
                <p className="text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                  Report Submitted to FIXLOOP
                </p>
                <p className="text-lg font-mono font-bold text-slate-900 dark:text-white">
                  {reportResult.referenceCode}
                </p>
                <div className="flex items-center justify-between gap-2 p-2 rounded bg-slate-950/50 text-xs">
                  <code className="font-mono select-all truncate text-emerald-300">
                    {reportResult.trackingToken}
                  </code>
                  <button
                    type="button"
                    onClick={() => {
                      void copyTextToClipboard(reportResult.trackingToken).then((ok) => {
                        if (ok) {
                          setCopiedToken(true);
                          setTimeout(() => setCopiedToken(false), 2000);
                        } else {
                          pushToast('Unable to copy automatically — select the token manually.', 'error');
                        }
                      });
                    }}
                    className="p-1 text-slate-300 hover:text-white shrink-0"
                    title="Copy tracking token"
                  >
                    {copiedToken ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                  </button>
                </div>
                {reportResult.clusterConfidence ? (
                  <p className="text-xs text-blue-600 dark:text-blue-400">
                    Correlated with an active network incident ({reportResult.clusterConfidence}% signal confidence).
                  </p>
                ) : null}
              </div>
            )}

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-3">
              <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                In-Game FiveM Reporting
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                Participating servers install the lightweight <code className="font-mono">sidequest_fixloop</code> resource. Players type <code className="font-mono">/sqreport</code> in chat to send reports without leaving GTA V.
              </p>
              <div className="p-3 rounded-lg bg-slate-100 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800 font-mono text-xs text-slate-700 dark:text-slate-300">
                /sqreport UI Cursor stuck after closing trunk
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: ISSUE INBOX & LIFECYCLE CONSOLE */}
      {subTab === 'inbox' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Left: Filterable Issue List */}
          <div className="lg:col-span-5 min-w-0 space-y-4">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 space-y-2.5">
              <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800 max-w-full overflow-x-auto">
                {(
                  [
                    { id: 'all', label: `All (${data.issues.length})` },
                    { id: 'open', label: 'Open' },
                    { id: 'overdue', label: `Overdue SLA (${overdueIssuesCount})` },
                    ...(data.currentUser
                      ? ([
                          { id: 'mine', label: 'My Reports' },
                          { id: 'assigned', label: 'Assigned' },
                          { id: 'watched', label: 'Watched' },
                        ] as const)
                      : []),
                  ] as const
                ).map((qTab) => (
                  <button
                    key={qTab.id}
                    type="button"
                    onClick={() => setOwnershipFilter(qTab.id)}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-medium whitespace-nowrap shrink-0 ${
                      ownershipFilter === qTab.id
                        ? 'bg-white dark:bg-blue-600 text-slate-900 dark:text-white shadow-sm'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {qTab.label}
                  </button>
                ))}
              </div>
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter by ID, title, resource, or signature..."
                className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-xs"
              />
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <select
                  aria-label="Filter by issue status"
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-2 py-1.5 text-xs"
                >
                  <option value="all">All Statuses</option>
                  {ISSUE_STATUSES.map((s) => (
                    <option key={s} value={s}>{s}</option>
                  ))}
                </select>
                <select
                  aria-label="Filter by issue category"
                  value={categoryFilter}
                  onChange={(e) => setCategoryFilter(e.target.value)}
                  className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-2 py-1.5 text-xs"
                >
                  <option value="all">All Categories</option>
                  {REPORT_CATEGORIES.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
                <select
                  aria-label="Filter by issue priority"
                  value={priorityFilter}
                  onChange={(e) => setPriorityFilter(e.target.value)}
                  className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-2 py-1.5 text-xs"
                >
                  <option value="all">All Priorities</option>
                  <option value="low">Low</option>
                  <option value="medium">Medium</option>
                  <option value="high">High</option>
                  <option value="critical">Critical</option>
                </select>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <select
                  aria-label="Filter by affected resource"
                  value={resourceFilter}
                  onChange={(e) => setResourceFilter(e.target.value)}
                  className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-2 py-1.5 text-xs font-mono"
                >
                  <option value="all">All Resources</option>
                  {uniqueResources.map((r) => (
                    <option key={r} value={r}>{r}</option>
                  ))}
                </select>
                <select
                  aria-label="Filter by linked 3D asset"
                  value={assetFilter}
                  onChange={(e) => setAssetFilter(e.target.value)}
                  className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-2 py-1.5 text-xs"
                >
                  <option value="all">All 3D / MLO Assets</option>
                  {data.assetProjects
                    .filter((a) => a.id > 0)
                    .map((a) => (
                      <option key={a.id} value={String(a.id)}>
                        {a.name} ({a.assetType})
                      </option>
                    ))}
                </select>
                <select
                  aria-label="Filter by date range"
                  value={dateFilter}
                  onChange={(e) => {
                    setFilterNow(Date.now());
                    setDateFilter(e.target.value as 'all' | '24h' | '7d' | '30d');
                  }}
                  className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-2 py-1.5 text-xs"
                >
                  <option value="all">All Dates</option>
                  <option value="24h">Last 24 Hours</option>
                  <option value="7d">Last 7 Days</option>
                  <option value="30d">Last 30 Days</option>
                </select>
                <button
                  type="button"
                  disabled={filteredIssues.length === 0}
                  onClick={() => {
                    const csv = formatFixloopCsvExport(filteredIssues);
                    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement('a');
                    a.href = url;
                    a.download = `fixloop-issues-${filteredIssues.length}.csv`;
                    a.click();
                    URL.revokeObjectURL(url);
                    pushToast(`Exported ${filteredIssues.length} FIXLOOP issues to CSV.`, 'success');
                  }}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 px-2.5 py-1.5 text-xs font-medium"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Export CSV</span>
                </button>
              </div>
            </div>

            {canManageTriage && filteredIssues.some((fi) => triageableIssueIdSet.has(fi.id)) && (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-3 space-y-2.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <label className="inline-flex items-center gap-2 cursor-pointer font-medium text-slate-700 dark:text-slate-300">
                    <input
                      type="checkbox"
                      checked={
                        filteredIssues.some((fi) => triageableIssueIdSet.has(fi.id)) &&
                        filteredIssues
                          .filter((fi) => triageableIssueIdSet.has(fi.id))
                          .every((fi) => selectedIssueIds.includes(fi.id))
                      }
                      onChange={(e) => {
                        if (e.target.checked) {
                          setSelectedIssueIds(
                            filteredIssues
                              .filter((fi) => triageableIssueIdSet.has(fi.id))
                              .slice(0, 50)
                              .map((fi) => fi.id)
                          );
                        } else {
                          setSelectedIssueIds([]);
                        }
                      }}
                    />
                    <span>
                      Select triageable ({filteredIssues.filter((fi) => triageableIssueIdSet.has(fi.id)).length})
                    </span>
                  </label>
                  {selectedIssueIds.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setSelectedIssueIds([])}
                      className="text-slate-500 hover:text-slate-900 dark:hover:text-white font-mono"
                    >
                      Clear ({selectedIssueIds.length})
                    </button>
                  )}
                </div>

                {selectedIssueIds.length > 0 && (
                  <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                    <select
                      aria-label="Bulk triage status"
                      value={bulkStatus}
                      onChange={(e) => setBulkStatus(e.target.value)}
                      className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-2 py-1.5 text-xs"
                    >
                      <option value="">Status: Unchanged</option>
                      {ISSUE_STATUSES.map((s) => (
                        <option key={s} value={s}>{s}</option>
                      ))}
                    </select>
                    <select
                      aria-label="Bulk triage priority"
                      value={bulkPriority}
                      onChange={(e) => setBulkPriority(e.target.value)}
                      className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-2 py-1.5 text-xs"
                    >
                      <option value="">Priority: Unchanged</option>
                      <option value="low">Low</option>
                      <option value="medium">Medium</option>
                      <option value="high">High</option>
                      <option value="critical">Critical</option>
                    </select>
                    <select
                      aria-label="Bulk triage assigned developer"
                      value={bulkDeveloperId}
                      onChange={(e) => setBulkDeveloperId(e.target.value)}
                      className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-2 py-1.5 text-xs"
                    >
                      <option value="">Dev: Unchanged</option>
                      {developerCandidates.map((u) => (
                        <option key={u.id} value={u.id}>{u.displayName}</option>
                      ))}
                    </select>
                    <select
                      aria-label="Bulk triage cluster"
                      value={bulkClusterId}
                      onChange={(e) => setBulkClusterId(e.target.value)}
                      className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-2 py-1.5 text-xs"
                    >
                      <option value="">Cluster: Unchanged</option>
                      {data.clusters.map((c) => (
                        <option key={c.id} value={c.id}>{c.resourceName}: {c.title.slice(0, 28)}</option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={bulkBusy}
                      onClick={handleBulkTriage}
                      className="col-span-2 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-medium disabled:opacity-50"
                    >
                      {bulkBusy ? 'Applying...' : `Apply Bulk Triage (${selectedIssueIds.length})`}
                    </button>
                  </div>
                )}
              </div>
            )}

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] divide-y divide-slate-200 dark:divide-slate-800 max-h-[720px] overflow-y-auto">
              {filteredIssues.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
                  No issues match current filters.
                </div>
              ) : (
                filteredIssues.map((issue) => {
                  const selected = activeIssue?.id === issue.id;
                  const votes = voteCountByIssue.get(issue.id) || 0;
                  const overdue = isIssueOverdue(issue);
                  const checked = selectedIssueIds.includes(issue.id);
                  return (
                    <div
                      key={issue.id}
                      className={`flex items-start gap-2.5 p-4 transition-colors ${
                        selected
                          ? 'bg-blue-600/10 dark:bg-blue-500/10'
                          : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                      }`}
                    >
                      {canManageTriage && triageableIssueIdSet.has(issue.id) && (
                        <input
                          type="checkbox"
                          checked={checked}
                          aria-label={`Select ${issue.referenceCode} for bulk triage`}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setSelectedIssueIds((prev) =>
                                prev.includes(issue.id) ? prev : [...prev, issue.id].slice(0, 50)
                              );
                            } else {
                              setSelectedIssueIds((prev) => prev.filter((id) => id !== issue.id));
                            }
                          }}
                          className="mt-1 shrink-0"
                        />
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setLookedUpIssue(null);
                          setLookedUpDetails(null);
                          setSelectedIssueId(issue.id);
                        }}
                        className="flex-1 min-w-0 text-start"
                      >
                        <div className="flex items-center justify-between gap-2 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400 mb-1">
                          <span className="truncate">
                            {issue.referenceCode} · {issue.priority}
                            {votes > 0 ? ` · +${votes} affected` : ''}
                            {overdue && (
                              <span className="text-rose-500 font-semibold"> · SLA Overdue</span>
                            )}
                          </span>
                          <span className={`shrink-0 ${issue.status === 'Resolved' ? 'text-emerald-500' : 'text-amber-500'}`}>
                            {issue.status}
                          </span>
                        </div>
                        <p className="text-sm font-semibold text-slate-900 dark:text-white line-clamp-1">
                          {issue.title}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                          {issue.resourceName || 'General'} · {issue.category} · {issue.sourceChannel}
                        </p>
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Right: Issue Detail, Triage Controls, Auditable History & Fix Verification */}
          <div className="lg:col-span-7">
            {activeIssue ? (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 space-y-6">
                <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-4">
                  <div>
                    <div className="flex flex-wrap items-center gap-2 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400 mb-1">
                      <span>{activeIssue.referenceCode}</span>
                      <span>·</span>
                      <span>{activeIssue.category}</span>
                      <span>·</span>
                      <span>{activeIssue.reporterLabel}</span>
                      <span>·</span>
                      <span>{activeIssue.isPublic ? 'Public' : 'Private'}</span>
                      {activeIssue.trackingToken && (
                        <>
                          <span>·</span>
                          <button
                            type="button"
                            onClick={() => {
                              void copyTextToClipboard(activeIssue.trackingToken).then((ok) => {
                                pushToast(
                                  ok
                                    ? `Copied tracking token ${activeIssue.trackingToken}`
                                    : `Unable to copy automatically — token: ${activeIssue.trackingToken}`,
                                  ok ? 'info' : 'error'
                                );
                              });
                            }}
                            className="inline-flex items-center gap-1 text-blue-500 hover:underline"
                            title="Copy Tracking Token"
                          >
                            <Copy className="w-3 h-3" />
                            <span>Token</span>
                          </button>
                        </>
                      )}
                    </div>
                    <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                      {activeIssue.title}
                    </h2>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleToggleIssueVote(activeIssue.id, false)}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-2 rounded-lg border text-xs font-medium whitespace-nowrap ${
                        activeIssueVote
                          ? 'border-blue-500 bg-blue-600/15 text-blue-600 dark:text-blue-400'
                          : 'border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      <ThumbsUp className="w-3.5 h-3.5" />
                      <span>Me Too</span>
                      <span className="font-mono tabular-nums">+{voteCountByIssue.get(activeIssue.id) || 0}</span>
                    </button>
                    {data.currentUser && (
                      <button
                        type="button"
                        onClick={() => handleToggleIssueVote(activeIssue.id, true)}
                        className={`inline-flex items-center gap-1 px-2.5 py-2 rounded-lg border text-xs font-medium whitespace-nowrap ${
                          activeIssueWatching
                            ? 'border-emerald-500/40 text-emerald-500 bg-emerald-500/10'
                            : 'border-slate-200 dark:border-slate-700 text-slate-500'
                        }`}
                        title="Toggle fix release notification (does not change Me Too votes)"
                      >
                        <Bell className="w-3.5 h-3.5" />
                        <span>{activeIssueWatching ? 'Alerts On' : 'Alerts Off'}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        const url = `${window.location.origin}/?tab=fixloop&issue=${encodeURIComponent(activeIssue.referenceCode)}`;
                        void copyTextToClipboard(url).then((ok) => {
                          pushToast(
                            ok
                              ? `Copied direct link to ${activeIssue.referenceCode}.`
                              : 'Unable to copy automatically — copy URL from your address bar.',
                            ok ? 'info' : 'error'
                          );
                        });
                      }}
                      aria-label={`Copy direct link for ${activeIssue.referenceCode}`}
                      className="inline-flex items-center gap-1 px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium"
                      title="Copy Direct Issue Link"
                    >
                      <Link2 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const srv = data.servers.find((s) => s.id === activeIssue.serverId) || null;
                        const resItem =
                          data.resources.find(
                            (r) => r.id === activeIssue.resourceId || r.name === activeIssue.resourceName
                          ) || null;
                        const cluster = data.clusters.find((c) => c.id === activeIssue.clusterId) || null;
                        const md = formatFixloopMarkdownReport({
                          issue: activeIssue,
                          server: srv,
                          resource: resItem,
                          cluster,
                          comments: activeComments,
                        });
                        void copyTextToClipboard(md).then((ok) => {
                          if (ok) {
                            setCopiedMdId(activeIssue.id);
                            setTimeout(() => setCopiedMdId(null), 1800);
                          } else {
                            pushToast('Unable to copy Markdown bundle automatically.', 'error');
                          }
                        });
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium"
                      title="Copy Markdown Diagnostic Bundle"
                    >
                      {copiedMdId === activeIssue.id ? (
                        <Check className="w-3.5 h-3.5 text-emerald-500" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      <span>.MD</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const srv = data.servers.find((s) => s.id === activeIssue.serverId) || null;
                        const resItem =
                          data.resources.find(
                            (r) => r.id === activeIssue.resourceId || r.name === activeIssue.resourceName
                          ) || null;
                        const cluster = data.clusters.find((c) => c.id === activeIssue.clusterId) || null;
                        const md = formatFixloopMarkdownReport({
                          issue: activeIssue,
                          server: srv,
                          resource: resItem,
                          cluster,
                          comments: activeComments,
                        });
                        const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
                        const url = URL.createObjectURL(blob);
                        const a = document.createElement('a');
                        a.href = url;
                        a.download = `${activeIssue.referenceCode}-diagnostic.md`;
                        a.click();
                        URL.revokeObjectURL(url);
                      }}
                      aria-label={`Download Markdown diagnostic report for ${activeIssue.referenceCode}`}
                      className="inline-flex items-center gap-1 px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium"
                      title="Download Markdown Diagnostic Report"
                    >
                      <Download className="w-3.5 h-3.5" />
                    </button>
                    {triageableIssueIdSet.has(activeIssue.id) ? (
                      <select
                        aria-label={`Status for ${activeIssue.referenceCode}`}
                        value={activeIssue.status}
                        onChange={(e) => handlePatchIssue(activeIssue.id, { status: e.target.value })}
                        className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-xs font-medium"
                      >
                        {ISSUE_STATUSES.map((s) => (
                          <option key={s} value={s}>{s}</option>
                        ))}
                      </select>
                    ) : (
                      <span className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-300">
                        {activeIssue.status}
                      </span>
                    )}
                  </div>
                </div>

                {/* Server Owner & Staff Triage Matrix */}
                {triageableIssueIdSet.has(activeIssue.id) ? (
                <div className="p-4 rounded-xl bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800 space-y-3">
                  <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Triage, Assignment, Duplicate Management & GitHub Escalation
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
                    <div>
                      <span className="text-[11px] text-slate-500 block mb-1">Priority</span>
                      <select
                        aria-label="Issue priority"
                        value={activeIssue.priority}
                        onChange={(e) => handlePatchIssue(activeIssue.id, { priority: e.target.value })}
                        className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] px-2.5 py-1.5"
                      >
                        <option value="low">Low</option>
                        <option value="medium">Medium</option>
                        <option value="high">High</option>
                        <option value="critical">Critical</option>
                      </select>
                    </div>
                    <div>
                      <span className="text-[11px] text-slate-500 block mb-1">Assigned Staff</span>
                      <select
                        aria-label="Assigned staff member"
                        value={activeIssue.assignedStaffId || ''}
                        onChange={(e) =>
                          handlePatchIssue(activeIssue.id, {
                            assignedStaffId: e.target.value ? Number(e.target.value) : null,
                          })
                        }
                        className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] px-2.5 py-1.5"
                      >
                        <option value="">Unassigned</option>
                        {staffCandidates.map((u) => (
                          <option key={u.id} value={u.id}>{u.displayName}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <span className="text-[11px] text-slate-500 block mb-1">Assigned Developer</span>
                      <select
                        aria-label="Assigned developer"
                        value={activeIssue.assignedDeveloperId || ''}
                        onChange={(e) =>
                          handlePatchIssue(activeIssue.id, {
                            assignedDeveloperId: e.target.value ? Number(e.target.value) : null,
                          })
                        }
                        className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] px-2.5 py-1.5"
                      >
                        <option value="">Unassigned</option>
                        {developerCandidates.map((u) => (
                          <option key={u.id} value={u.id}>{u.displayName}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <span className="text-[11px] text-slate-500 block mb-1">Duplicate Of</span>
                      <select
                        aria-label="Duplicate of issue"
                        value={activeIssue.duplicateOfIssueId || ''}
                        onChange={(e) =>
                          handlePatchIssue(activeIssue.id, {
                            duplicateOfIssueId: e.target.value ? Number(e.target.value) : null,
                            status: e.target.value ? 'Duplicate' : activeIssue.status,
                          })
                        }
                        className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] px-2.5 py-1.5 font-mono"
                      >
                        <option value="">None</option>
                        {data.issues
                          .filter((other) => other.id !== activeIssue.id)
                          .map((other) => (
                            <option key={other.id} value={other.id}>
                              {other.referenceCode}
                            </option>
                          ))}
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1 text-xs items-end">
                    <div>
                      <span className="text-[11px] text-slate-500 block mb-1">Resolution Deadline</span>
                      <input
                        aria-label="Resolution deadline"
                        type="date"
                        value={
                          deadlineDrafts[activeIssue.id] !== undefined
                            ? deadlineDrafts[activeIssue.id]
                            : activeIssue.resolutionDeadline
                            ? new Date(activeIssue.resolutionDeadline).toISOString().slice(0, 10)
                            : ''
                        }
                        onChange={(e) =>
                          setDeadlineDrafts((prev) => ({ ...prev, [activeIssue.id]: e.target.value }))
                        }
                        onBlur={(e) => {
                          if (e.target.value) {
                            handlePatchIssue(activeIssue.id, { resolutionDeadline: e.target.value });
                          }
                        }}
                        className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] px-2.5 py-1.5 font-mono"
                      />
                    </div>
                    <div>
                      <span className="text-[11px] text-slate-500 block mb-1">GitHub Issue URL</span>
                      <div className="flex gap-1.5">
                        <input
                          type="url"
                          value={
                            githubDrafts[activeIssue.id] !== undefined
                              ? githubDrafts[activeIssue.id]
                              : activeIssue.githubIssueUrl || ''
                          }
                          onChange={(e) =>
                            setGithubDrafts((prev) => ({ ...prev, [activeIssue.id]: e.target.value }))
                          }
                          placeholder="https://github.com/..."
                          className="flex-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] px-2.5 py-1.5 font-mono"
                        />
                        <button
                          type="button"
                          disabled={escalatingGithub}
                          onClick={async () => {
                            const nextUrl = (
                              githubDrafts[activeIssue.id] !== undefined
                                ? githubDrafts[activeIssue.id]
                                : activeIssue.githubIssueUrl || ''
                            ).trim();
                            if (!nextUrl) {
                              await handlePatchIssue(activeIssue.id, { githubIssueUrl: null });
                              return;
                            }
                            setEscalatingGithub(true);
                            setFeedbackMsg(null);
                            try {
                              const res = await apiFetch('/api/integrations/github/sync', {
                                method: 'POST',
                                body: JSON.stringify({
                                  action: 'link_issue',
                                  issueId: activeIssue.id,
                                  githubIssueUrl: nextUrl,
                                }),
                              });
                              const json = await res.json().catch(() => ({}));
                              if (!res.ok) {
                                setFeedbackMsg(json.error || 'Could not verify GitHub issue URL.');
                                return;
                              }
                              setFeedbackMsg(
                                `Linked & verified GitHub issue (${String(json.githubState || 'open').toUpperCase()}).`
                              );
                              await onRefresh();
                            } finally {
                              setEscalatingGithub(false);
                            }
                          }}
                          className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-200 dark:hover:bg-slate-800 shrink-0 disabled:opacity-50"
                        >
                          {escalatingGithub ? 'Verifying...' : 'Verify & Link'}
                        </button>
                      </div>
                    </div>
                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          handlePatchIssue(activeIssue.id, {
                            isPublic: !activeIssue.isPublic,
                            publicPublishConsent: !activeIssue.isPublic ? true : undefined,
                          })
                        }
                        className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
                      >
                        {activeIssue.isPublic ? 'Make Private' : 'Publish to Status'}
                      </button>
                    </div>
                  </div>

                  {/* Escalate directly to GitHub Issue or Sync Live State */}
                  <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center gap-2 text-xs">
                    <input
                      type="text"
                      value={
                        escalateRepoDrafts[activeIssue.id] ??
                        data.resources.find((r) => r.id === activeIssue.resourceId || r.name === activeIssue.resourceName)?.githubRepo ??
                        ''
                      }
                      onChange={(e) =>
                        setEscalateRepoDrafts((prev) => ({ ...prev, [activeIssue.id]: e.target.value }))
                      }
                      placeholder="Escalate to GitHub repo (owner/repo)"
                      className="flex-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] px-2.5 py-1.5 font-mono"
                    />
                    <button
                      type="button"
                      disabled={escalatingGithub}
                      onClick={async () => {
                        const targetRepo = (
                          escalateRepoDrafts[activeIssue.id] ??
                          data.resources.find(
                            (r) => r.id === activeIssue.resourceId || r.name === activeIssue.resourceName
                          )?.githubRepo ??
                          ''
                        ).trim();
                        if (!targetRepo) {
                          setFeedbackMsg('Enter a target GitHub repository (owner/repo) to escalate this issue.');
                          return;
                        }
                        setEscalatingGithub(true);
                        setFeedbackMsg(null);
                        try {
                          const res = await apiFetch('/api/integrations/github/sync', {
                            method: 'POST',
                            body: JSON.stringify({
                              action: 'create_issue',
                              issueId: activeIssue.id,
                              githubRepo: targetRepo,
                            }),
                          });
                          const json = await res.json().catch(() => ({}));
                          if (!res.ok) {
                            setFeedbackMsg(json.error || 'Could not create GitHub issue.');
                            return;
                          }
                          setFeedbackMsg(`Escalated ${activeIssue.referenceCode} → GitHub #${json.githubIssue?.number}.`);
                          await onRefresh();
                        } finally {
                          setEscalatingGithub(false);
                        }
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-blue-600 text-white font-medium shrink-0 disabled:opacity-50"
                    >
                      <GitBranch className="w-3.5 h-3.5" />
                      <span>{escalatingGithub ? 'Escalating...' : 'Create GitHub Issue'}</span>
                    </button>
                    {activeIssue.githubIssueUrl && (
                      <button
                        type="button"
                        disabled={escalatingGithub}
                        onClick={async () => {
                          setEscalatingGithub(true);
                          setFeedbackMsg(null);
                          try {
                            const res = await apiFetch('/api/integrations/github/sync', {
                              method: 'POST',
                              body: JSON.stringify({
                                action: 'sync_issue_status',
                                issueId: activeIssue.id,
                              }),
                            });
                            const json = await res.json().catch(() => ({}));
                            if (!res.ok) {
                              setFeedbackMsg(json.error || 'Could not sync GitHub issue state.');
                              return;
                            }
                            setFeedbackMsg(`GitHub Issue live state: ${String(json.githubState).toUpperCase()}.`);
                            await onRefresh();
                          } finally {
                            setEscalatingGithub(false);
                          }
                        }}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-blue-500/40 text-blue-500 font-medium shrink-0"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${escalatingGithub ? 'animate-spin' : ''}`} />
                        <span>Sync GitHub State</span>
                      </button>
                    )}
                  </div>
                </div>
                ) : (
                <div className="px-3.5 py-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] text-xs text-slate-500">
                  Read-only view: triage, assignment, and GitHub escalation are restricted to the issue reporter, linked server/resource owners, assignees, or platform moderators.
                </div>
                )}

                <div className="space-y-3 text-sm text-slate-700 dark:text-slate-300">
                  <p>{activeIssue.description}</p>
                  {activeIssue.reproductionSteps && (
                    <div className="p-3 rounded-lg bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800 text-xs">
                      <span className="font-semibold block mb-1">Reproduction Steps:</span>
                      {activeIssue.reproductionSteps}
                    </div>
                  )}
                  <div className="flex flex-wrap gap-x-6 gap-y-1 text-xs font-mono text-slate-500 dark:text-slate-400">
                    <span>Resource: {activeIssue.resourceName || 'N/A'} {activeIssue.resourceVersion}</span>
                    <span>Framework: {activeIssue.framework || 'N/A'}</span>
                    {activeIssue.fivemArtifact && <span>Artifact: {activeIssue.fivemArtifact}</span>}
                    {activeIssue.mapLocation && <span>Coords: {activeIssue.mapLocation}</span>}
                    {activeIssue.errorSignature && <span>Sig: {activeIssue.errorSignature}</span>}
                  </div>
                  {activeIssue.assetProjectId && (() => {
                    const linkedAsset = data.assetProjects.find((a) => a.id === activeIssue.assetProjectId);
                    const linkedVer = activeIssue.assetVersionId
                      ? (data.blenderAssetVersions || []).find((v) => v.id === activeIssue.assetVersionId)
                      : null;
                    return (
                      <div className="p-2.5 rounded-lg border border-blue-500/30 bg-blue-500/5 text-xs flex flex-wrap items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 font-mono text-blue-600 dark:text-blue-400">
                          <Box className="w-3.5 h-3.5 shrink-0" />
                          <span>
                            Linked 3D Asset: {linkedAsset ? linkedAsset.name : `#${activeIssue.assetProjectId}`}
                            {linkedVer ? ` (v${linkedVer.version} · ${linkedVer.fileName})` : ''}
                          </span>
                        </span>
                        <span className="text-[11px] text-slate-500">
                          Asset team &amp; linked resource developers notified
                        </span>
                      </div>
                    );
                  })()}
                  {activeIssue.evidenceUrls && activeIssue.evidenceUrls.length > 0 && (
                    <div className="space-y-2.5">
                      <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                        Attached Evidence ({activeIssue.evidenceUrls.length})
                      </p>
                      <div className="flex flex-wrap gap-3 text-xs">
                        {activeIssue.evidenceUrls.map((url, idx) => {
                          const isImage =
                            url.startsWith('data:image/') ||
                            /\.(png|jpe?g|webp|gif)(\?.*)?$/i.test(url);
                          if (isImage) {
                            return (
                              <button
                                key={idx}
                                type="button"
                                onClick={() => setLightboxUrl(url)}
                                className="group relative rounded-lg overflow-hidden border border-slate-200 dark:border-slate-700 bg-slate-950"
                                title={`Inspect Evidence #${idx + 1}`}
                              >
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img
                                  src={url}
                                  alt={`Evidence #${idx + 1}`}
                                  referrerPolicy="no-referrer"
                                  className="h-20 w-32 object-cover group-hover:opacity-80 transition-opacity"
                                />
                                <span className="absolute bottom-1 end-1 p-1 rounded bg-black/70 text-white">
                                  <Maximize2 className="w-3 h-3" />
                                </span>
                              </button>
                            );
                          }
                          if (/^https?:\/\//i.test(url)) {
                            return (
                              <a
                                key={idx}
                                href={url}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1 font-mono text-blue-500 hover:underline"
                              >
                                <ExternalLink className="w-3 h-3" />
                                <span>Evidence #{idx + 1}</span>
                              </a>
                            );
                          }
                          return null;
                        })}
                      </div>
                    </div>
                  )}
                  {(() => {
                    const safeGithubIssueUrl = sanitizeHttpUrl(activeIssue.githubIssueUrl, 300);
                    return safeGithubIssueUrl ? (
                      <a
                        href={safeGithubIssueUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 text-xs font-mono text-blue-500 hover:underline"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        <span>Linked GitHub Issue: {safeGithubIssueUrl}</span>
                      </a>
                    ) : null;
                  })()}
                </div>

                {/* Multi-Party Fix Verification Matrix */}
                <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                      <ShieldCheck className="w-4 h-4 text-emerald-500" />
                      <span>Fix Verification Trail</span>
                    </h3>
                    <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
                      Current: {activeIssue.fixVerificationState.replace(/_/g, ' ')}
                    </span>
                  </div>

                  {activeVerifications.length > 0 && (
                    <div className="space-y-2">
                      {activeVerifications.map((v) => (
                        <div key={v.id} className="text-xs p-2.5 rounded-lg bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                          <div>
                            <span className="font-semibold text-slate-900 dark:text-white">
                              {VERIFICATION_STATES.find((s) => s.id === v.verificationType)?.label || v.verificationType}
                            </span>
                            <span className="text-slate-500 dark:text-slate-400"> · {v.verifierRole} · {v.environment}</span>
                            {v.notes && <p className="text-slate-500 dark:text-slate-400 mt-0.5">{v.notes}</p>}
                          </div>
                          <span className="font-mono text-[11px] text-slate-400 shrink-0">
                            {new Date(v.createdAt).toLocaleDateString()}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                    <select
                      aria-label="Verification outcome"
                      value={verifyType}
                      onChange={(e) => setVerifyType(e.target.value)}
                      className="sm:col-span-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-2.5 py-2 text-xs"
                    >
                      {VERIFICATION_STATES.map((v) => (
                        <option key={v.id} value={v.id}>{v.label}</option>
                      ))}
                    </select>
                    <input
                      type="text"
                      value={verifyEnv}
                      onChange={(e) => setVerifyEnv(e.target.value)}
                      placeholder="Env (e.g. Qbox v2.4.2)"
                      className="sm:col-span-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-2.5 py-2 text-xs font-mono"
                    />
                    <input
                      type="text"
                      value={verifyNotes}
                      onChange={(e) => setVerifyNotes(e.target.value)}
                      placeholder="Confirmation notes..."
                      className="sm:col-span-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-2.5 py-2 text-xs"
                    />
                    <button
                      onClick={handleVerifyFix}
                      className="sm:col-span-2 px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium whitespace-nowrap shrink-0"
                    >
                      Verify
                    </button>
                  </div>
                </div>

                {/* Discussion & Internal Staff Notes */}
                <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                    <MessageCircle className="w-4 h-4 text-blue-500" />
                    <span>Communication & Notes ({activeComments.length})</span>
                  </h3>
                  <div className="space-y-2 max-h-48 overflow-y-auto">
                    {activeComments.map((c) => (
                      <div key={c.id} className="p-3 rounded-lg bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800 text-xs">
                        <div className="flex items-center justify-between text-slate-500 dark:text-slate-400 mb-1">
                          <span className="font-semibold text-slate-800 dark:text-slate-200">
                            {c.authorLabel} · {c.visibility.replace(/_/g, ' ')}
                          </span>
                          <span className="font-mono">{new Date(c.createdAt).toLocaleString()}</span>
                        </div>
                        <p className="text-slate-700 dark:text-slate-300">{c.body}</p>
                      </div>
                    ))}
                  </div>
                  <form onSubmit={handleAddComment} className="flex flex-col sm:flex-row gap-2">
                    {(() => {
                      const canPostInternalNote = Boolean(
                        data.currentUser &&
                          (isGlobalModeratorOrAdmin(data.currentUser.roles) ||
                            activeIssue.assignedStaffId === data.currentUser.id ||
                            activeIssue.assignedDeveloperId === data.currentUser.id ||
                            (activeIssue.serverId !== null &&
                              issueAccessScope.ownedServerIds.has(activeIssue.serverId)) ||
                            (activeIssue.resourceId !== null &&
                              issueAccessScope.ownedResourceIds.has(activeIssue.resourceId)) ||
                            (activeIssue.assetProjectId != null &&
                              issueAccessScope.managedAssetIds.has(activeIssue.assetProjectId)))
                      );
                      const effectiveVis = canPostInternalNote ? commentVis : 'public';
                      return (
                        <select
                          aria-label="Comment visibility"
                          value={effectiveVis}
                          onChange={(e) => setCommentVis(e.target.value as 'public' | 'internal_note' | 'developer_channel')}
                          className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-2.5 py-2 text-xs"
                        >
                          <option value="public">Public Reply</option>
                          {canPostInternalNote && (
                            <>
                              <option value="internal_note">Internal Staff Note</option>
                              <option value="developer_channel">Developer Channel</option>
                            </>
                          )}
                        </select>
                      );
                    })()}
                    <input
                      type="text"
                      value={commentBody}
                      onChange={(e) => setCommentBody(e.target.value)}
                      placeholder="Write reply or diagnostic note..."
                      className="flex-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-xs"
                    />
                    <button
                      type="submit"
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium shrink-0"
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>Send</span>
                    </button>
                  </form>
                </div>

                {/* Auditable Status History */}
                <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2">
                  <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5" />
                    <span>Auditable Status History</span>
                  </h3>
                  <div className="space-y-1.5">
                    {activeHistory.map((h) => (
                      <div key={h.id} className="text-xs flex items-center justify-between gap-2 text-slate-600 dark:text-slate-400">
                        <span>
                          <strong className="text-slate-900 dark:text-slate-200">{h.actorLabel}</strong>: {h.fromStatus} → {h.toStatus}
                          {h.note ? ` — ${h.note}` : ''}
                        </span>
                        <span className="font-mono text-[11px] shrink-0">
                          {new Date(h.createdAt).toLocaleDateString()}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            ) : (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-8 text-center text-sm text-slate-500">
                Select an issue to inspect its lifecycle and verification history.
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: CROSS-SERVER ISSUE CORRELATION ENGINE */}
      {subTab === 'intelligence' && (
        <div className="space-y-4">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5">
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white flex items-center gap-2">
              <GitMerge className="w-4 h-4 text-blue-500" />
              <span>Cross-Server Incident Clusters (Privacy-Preserving)</span>
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Correlates reports across participating servers using resource version, framework, artifact, and error signatures without exposing private server logs or player data.
            </p>
          </div>

          {data.clusters.length === 0 ? (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-8 text-center text-xs text-slate-500">
              No cross-server incident clusters correlated yet. Clusters are created automatically when FIXLOOP ingests reports across participating servers.
            </div>
          ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {data.clusters.map((cluster) => (
              <div
                key={cluster.id}
                className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-3"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-xs font-mono text-blue-600 dark:text-blue-400">
                      {cluster.resourceName} · {cluster.framework}
                    </p>
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-white mt-0.5">
                      {cluster.title}
                    </h3>
                  </div>
                  <div className="text-end font-mono tabular-nums shrink-0">
                    <p className="text-sm font-bold text-slate-900 dark:text-white">
                      {cluster.confidenceScore}%
                    </p>
                    <p className="text-[11px] text-slate-500">confidence</p>
                  </div>
                </div>

                <div className="text-xs text-slate-600 dark:text-slate-300 space-y-1">
                  <p className="font-medium text-slate-500 dark:text-slate-400">Signals Used:</p>
                  <ul className="list-disc list-inside space-y-0.5">
                    {cluster.signalsUsed.map((sig, i) => (
                      <li key={i}>{sig}</li>
                    ))}
                  </ul>
                </div>

                <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 text-xs">
                  <span className="font-mono tabular-nums text-slate-500">
                    {cluster.reportCount} correlated reports · Fix: {cluster.fixStatus.replace(/_/g, ' ')}
                  </span>
                  <div className="flex items-center gap-3">
                    {cluster.fixReleaseRef && (
                      <span className="font-mono text-emerald-500">Ref: {cluster.fixReleaseRef}</span>
                    )}
                    {canEditClusters && editingClusterId !== cluster.id && (
                      <button
                        type="button"
                        onClick={() => {
                          setEditingClusterId(cluster.id);
                          setClusterFixStatusDraft(cluster.fixStatus || 'investigating');
                          setClusterWorkaroundDraft(cluster.knownWorkaround || '');
                        }}
                        className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 hover:underline font-medium"
                      >
                        <Pencil className="w-3 h-3" />
                        <span>Edit Workaround</span>
                      </button>
                    )}
                  </div>
                </div>
                {editingClusterId === cluster.id ? (
                  <div className="p-3 rounded-lg border border-blue-500/30 bg-slate-50 dark:bg-[#0B0F17] space-y-2.5 text-xs">
                    <select
                      aria-label="Cluster fix status"
                      value={clusterFixStatusDraft}
                      onChange={(e) => setClusterFixStatusDraft(e.target.value)}
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] px-2.5 py-1.5"
                    >
                      <option value="investigating">Investigating</option>
                      <option value="workaround_available">Workaround Available</option>
                      <option value="fix_in_progress">Fix In Progress</option>
                      <option value="fix_released">Fix Released</option>
                      <option value="resolved">Resolved</option>
                    </select>
                    <textarea
                      rows={2}
                      value={clusterWorkaroundDraft}
                      onChange={(e) => setClusterWorkaroundDraft(e.target.value)}
                      placeholder="Document known mitigation or server.cfg workaround..."
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] px-2.5 py-1.5"
                    />
                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setEditingClusterId(null)}
                        className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={clusterSaving}
                        onClick={() => handleSaveClusterEdit(cluster.id)}
                        className="px-3 py-1.5 rounded-lg bg-blue-600 text-white font-medium disabled:opacity-50"
                      >
                        {clusterSaving ? 'Saving...' : 'Save Cluster'}
                      </button>
                    </div>
                  </div>
                ) : (
                  cluster.knownWorkaround && (
                    <p className="text-xs p-2.5 rounded-lg bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300">
                      Workaround: {cluster.knownWorkaround}
                    </p>
                  )
                )}
              </div>
            ))}
          </div>
          )}
        </div>
      )}

      {/* TAB 4: ISSUE INTELLIGENCE REPORTS */}
      {subTab === 'reports_analytics' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-1.5">
              <p className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                <BarChart3 className="w-4 h-4 text-blue-500" />
                <span>Resolution Rate</span>
              </p>
              <p className="text-2xl font-mono font-bold tabular-nums text-slate-900 dark:text-white">
                {totalIssues ? Math.round((resolvedCount / totalIssues) * 100) : 0}%
              </p>
              <p className="text-xs text-slate-500">{resolvedCount} of {totalIssues} confirmed resolved</p>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-1.5">
              <p className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                <Clock className="w-4 h-4 text-blue-500" />
                <span>Average Time to Resolve</span>
              </p>
              <p className="text-2xl font-mono font-bold tabular-nums text-slate-900 dark:text-white">
                {avgMttrHours !== null ? `${avgMttrHours}h` : 'N/A'}
              </p>
              <p className="text-xs text-slate-500">Computed from resolved timestamps</p>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-1.5">
              <p className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4 text-emerald-500" />
                <span>Fix Verification Success</span>
              </p>
              <p className="text-2xl font-mono font-bold tabular-nums text-slate-900 dark:text-white">
                {fixSuccessRate}%
              </p>
              <p className="text-xs text-slate-500">{data.fixVerifications.length} recorded verifications</p>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-1.5">
              <p className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4 text-amber-500" />
                <span>Reopened Incidents</span>
              </p>
              <p className="text-2xl font-mono font-bold tabular-nums text-slate-900 dark:text-white">
                {reopenedCount}
              </p>
              <p className="text-xs text-slate-500">{data.clusters.length} correlated pattern clusters</p>
            </div>
          </div>

          {/* Interactive Data Charts */}
          <TimelineTrendChart
            title="Issue Intake vs. Fix Verification Trend"
            subtitle="Daily FIXLOOP problem reports, multi-party fix verifications, and release activity"
            buckets={buildTimelineBuckets({
              issues: data.issues,
              verifications: data.fixVerifications,
              releases: data.releases,
              posts: [],
            })}
          />

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <DistributionDonutChart
              title="Issue Lifecycle Status Distribution"
              subtitle="Across all 12 workflow stages"
              slices={buildIssueStatusDistribution(data.issues)}
              centerLabel="Tracked"
            />
            <DistributionDonutChart
              title="Incident Priority Breakdown"
              subtitle="Distribution across severity levels"
              slices={buildIssuePriorityDistribution(data.issues)}
              centerLabel="Issues"
            />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <GroupedBarChart
              title="By Category"
              subtitle="Reported incidents per FiveM problem domain"
              rows={buildCategoryBarRows(byCategory, 'Issues', '#2563EB')}
            />
            <GroupedBarChart
              title="By Framework"
              subtitle="Qbox, QBCore, ESX, and Standalone breakdown"
              rows={buildCategoryBarRows(byFramework, 'Issues', '#10B981')}
            />
            <GroupedBarChart
              title="Most Affected Resources"
              subtitle="Top scripts & assets referenced in reports"
              rows={buildCategoryBarRows(byResource, 'Issues', '#F59E0B')}
            />
          </div>
        </div>
      )}

      {/* Evidence Lightbox Modal */}
      <AnimatePresence>
        {lightboxUrl && (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="fixloop-lightbox-title"
            className="fixed inset-0 z-50 flex items-center justify-center p-4"
          >
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.16 }}
              className="fixed inset-0 bg-black/80 backdrop-blur-xs"
              onClick={() => setLightboxUrl(null)}
            />
            <motion.div
              ref={lightboxRef}
              tabIndex={-1}
              initial={{ opacity: 0, scale: 0.97 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.97 }}
              transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
              className="relative z-10 max-w-4xl max-h-[90vh] rounded-xl border border-slate-700 bg-[#0B0F17] p-3 flex flex-col gap-2"
            >
              <div className="flex items-center justify-between text-xs text-slate-300 px-1">
                <span id="fixloop-lightbox-title" className="font-mono">FIXLOOP Evidence Preview</span>
                <button
                  type="button"
                  onClick={() => setLightboxUrl(null)}
                  aria-label="Close evidence preview"
                  className="p-1.5 rounded-lg hover:bg-slate-800 text-slate-300 hover:text-white"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={lightboxUrl}
                alt="Full-size FIXLOOP evidence"
                referrerPolicy="no-referrer"
                className="max-h-[78vh] w-auto object-contain rounded-lg"
              />
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
