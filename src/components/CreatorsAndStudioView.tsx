'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Video,
  Trophy,
  Tv,
  Box,
  Building2,
  Shield,
  BookOpen,
  CheckCircle2,
  AlertTriangle,
  HelpCircle,
  Plus,
  ExternalLink,
  Copy,
  Check,
  Download,
  Film,
  Trash2,
  Save,
  LogIn,
  RefreshCw,
  Radio,
  Sparkles,
  Youtube,
  Search,
  Lock,
  Unlock,
  Upload,
  RotateCcw,
  Users,
  MessageSquare,
  Bug,
  Pencil,
} from 'lucide-react';
import type {
  AssetProjectItem,
  BootstrapPayload,
  ClipProjectItem,
  NavSection,
  WorkspaceId,
} from '../types/platform';
import { useAuth } from '../context/AuthContext';
import { canUserActInOrgClient } from '../lib/org-permissions';
import { BuildStoryKitPanel } from './creators/BuildStoryKitPanel';
import { BlenderStudioExtras } from './studio/BlenderStudioExtras';
import { PlatformAdminPanel } from './PlatformAdminPanel';
import { buildCampaignComparisonRows } from '../lib/analytics';
import { GroupedBarChart } from './AnalyticsCharts';
import {
  formatSrtFromCues,
  defaultCaptionsForLanguage,
  type ClipCaptionCue,
} from '../lib/clips';
import { copyTextToClipboard } from '../lib/clipboard';
import { ObsStudioPanel } from './ObsStudioPanel';
import { ManagedHostingPanel } from './ManagedHostingPanel';
import { sanitizeHttpUrl } from '../lib/url-safety';

export function CreatorsView({
  data,
  onRefresh,
  focusedCampaignId,
  onOpenUserProfile,
}: {
  data: BootstrapPayload;
  onRefresh: () => Promise<void>;
  focusedCampaignId?: number | null;
  onOpenUserProfile?: (userId: number) => void;
}) {
  const { apiFetch, openAuthModal, launchOAuthPopup, pushToast } = useAuth();
  const [selectedCampId, setSelectedCampId] = useState<number>(
    focusedCampaignId || data.campaigns[0]?.id || 0
  );
  const [tab, setTab] = useState<'campaigns' | 'live_center' | 'overlay' | 'youtube' | 'clips' | 'create'>('campaigns');
  const [obsInitialSubTab, setObsInitialSubTab] = useState<'bridge' | 'moments'>('bridge');
  const [upgradeNotice, setUpgradeNotice] = useState<string | null>(null);
  const [renderClockMs, setRenderClockMs] = useState<number>(0);

  useEffect(() => {
    const tick = () => setRenderClockMs(Date.now());
    const raf = window.requestAnimationFrame(tick);
    const timer = window.setInterval(tick, 30_000);
    return () => {
      window.cancelAnimationFrame(raf);
      window.clearInterval(timer);
    };
  }, []);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [campaignBusy, setCampaignBusy] = useState(false);
  const [ytPopupUrl, setYtPopupUrl] = useState<string | null>(null);
  const [copiedSlug, setCopiedSlug] = useState(false);

  // YouTube OAuth & Transcript Search state
  const [selectedYtConnId, setSelectedYtConnId] = useState<number>(0);
  const [ytLoading, setYtLoading] = useState(false);
  const [ytTesting, setYtTesting] = useState(false);
  const [ytTestResult, setYtTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [ytSearchQuery, setYtSearchQuery] = useState('');
  const [ytVideos, setYtVideos] = useState<
    { videoId: string; title: string; publishedAt: string; thumbnailUrl: string | null; watchUrl?: string; videoUrl?: string }[]
  >([]);
  const [ytSearchResults, setYtSearchResults] = useState<
    { videoId: string; title: string; channelTitle: string; thumbnailUrl: string | null; watchUrl?: string; videoUrl?: string }[]
  >([]);
  const [ytHelper, setYtHelper] = useState<{
    error: string;
    missingEnvVars?: string[];
    callbackUrls?: { development: string; shared: string; production?: string };
  } | null>(null);
  const [capVideoUrl, setCapVideoUrl] = useState('');
  const [capVideoTitle, setCapVideoTitle] = useState('');
  const [capLang, setCapLang] = useState('en');
  const [capText, setCapText] = useState('');
  const [capSearchQuery, setCapSearchQuery] = useState('');
  const [capMatches, setCapMatches] = useState<
    {
      transcriptId?: number;
      videoId: string;
      videoTitle: string;
      timecode: string;
      startSec: number;
      text: string;
      watchUrl?: string;
      youtubeUrl?: string;
    }[]
  >([]);
  const [capBusy, setCapBusy] = useState(false);

  // Twitch Live Telemetry & Clips state
  const [twitchSyncing, setTwitchSyncing] = useState(false);
  const [twitchLiveData, setTwitchLiveData] = useState<{
    profile: { login: string; displayName: string; broadcasterType: string; channelUrl: string };
    stream: { live: boolean; stale?: boolean; title: string; gameName: string; viewerCount: number };
    clips: { id: string; title: string; url: string; broadcasterName: string; duration: number; viewCount: number }[];
  } | null>(null);
  const [twitchAnnouncing, setTwitchAnnouncing] = useState(false);
  const [importingClipId, setImportingClipId] = useState<string | null>(null);
  const [ytLinkCampaignId, setYtLinkCampaignId] = useState<string>('');
  const [ytLinkCommunityId, setYtLinkCommunityId] = useState<string>('');
  const [linkingMediaId, setLinkingMediaId] = useState<string | null>(null);

  // New Campaign
  const [cTitle, setCTitle] = useState('');
  const [cDesc, setCDesc] = useState('');
  const [cRules, setCRules] = useState('');
  const [cPartReq, setCPartReq] = useState('Open to all verified players');
  const [cSubReq, setCSubReq] = useState('Clip URL + score/lap timestamp');

  // Submit Entry
  const [subUrl, setSubUrl] = useState('');
  const [subNotes, setSubNotes] = useState('');
  const [subScore, setSubScore] = useState('500');

  // Clip Studio (PostgreSQL-persisted clip_projects + dynamic SRT)
  const [editingClipId, setEditingClipId] = useState<number | null>(null);
  const [clipTitle, setClipTitle] = useState('');
  const [clipLang, setClipLang] = useState('Arabic & English Subtitles');
  const [clipCrop, setClipCrop] = useState('9:16 Vertical Short');
  const [clipStart, setClipStart] = useState('00:00:05');
  const [clipEnd, setClipEnd] = useState('00:00:45');
  const [localVideoName, setLocalVideoName] = useState('');
  const [localVideoUrl, setLocalVideoUrl] = useState('');
  const [clipCues, setClipCues] = useState<ClipCaptionCue[]>(() =>
    defaultCaptionsForLanguage('Arabic & English Subtitles', 'SIDEQUEST Highlight')
  );
  const [clipBusy, setClipBusy] = useState(false);

  useEffect(() => {
    return () => {
      if (localVideoUrl) {
        URL.revokeObjectURL(localVideoUrl);
      }
    };
  }, [localVideoUrl]);

  const activeCamp = data.campaigns.find((c) => c.id === selectedCampId) || data.campaigns[0] || null;
  const campSubs = activeCamp
    ? data.campaignSubmissions.filter((s) => s.campaignId === activeCamp.id)
    : [];
  const verifiedLeaderboard = campSubs
    .filter((s) => s.status === 'verified')
    .sort((a, b) => b.score - a.score);
  const creatorUser = activeCamp ? data.users.find((u) => u.id === activeCamp.creatorId) : null;
  const isGlobalMod = Boolean(
    data.currentUser?.roles?.some(
      (r) => r === 'SIDEQUEST Moderator' || r === 'SIDEQUEST Administrator'
    )
  );
  const canManageActiveCamp = Boolean(
    data.currentUser &&
      activeCamp &&
      (activeCamp.creatorId === data.currentUser.id || isGlobalMod)
  );
  const myManageableCampaigns = data.campaigns.filter(
    (c) => c.id > 0 && data.currentUser && (c.creatorId === data.currentUser.id || isGlobalMod)
  );
  const myJoinedCommunities = data.communityMemberships
    .filter((m) => m.status === 'active' && m.communityId > 0)
    .map((m) => data.communities.find((c) => c.id === m.communityId) || null)
    .filter((c): c is NonNullable<typeof c> => Boolean(c));
  const resolvedYtCampaignId = Number(ytLinkCampaignId || activeCamp?.id || myManageableCampaigns[0]?.id || 0);
  const resolvedYtCommunityId = Number(ytLinkCommunityId || myJoinedCommunities[0]?.id || 0);

  const handleLinkTwitchToCampaign = async (opts: {
    url: string;
    title: string;
    mediaType: 'stream' | 'clip';
    key: string;
  }) => {
    if (!activeCamp || activeCamp.id < 0) {
      setFeedback('Select an active live campaign first.');
      return;
    }
    setLinkingMediaId(opts.key);
    setFeedback(null);
    try {
      const res = await apiFetch('/api/integrations/twitch/sync', {
        method: 'POST',
        body: JSON.stringify({
          action: 'link_campaign',
          campaignId: activeCamp.id,
          url: opts.url,
          title: opts.title,
          mediaType: opts.mediaType,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback(json.error || 'Could not link Twitch media to campaign.');
        return;
      }
      pushToast(`Linked Twitch ${opts.mediaType} to "${activeCamp.title}".`, 'success');
      setFeedback(`Linked Twitch ${opts.mediaType} to campaign "${activeCamp.title}".`);
      await onRefresh();
    } finally {
      setLinkingMediaId(null);
    }
  };

  const handleSendYoutubeToClipStudio = async (v: {
    videoId: string;
    title: string;
    channelTitle?: string;
  }) => {
    if (!data.currentUser) {
      openAuthModal('signin');
      return;
    }
    setLinkingMediaId(`yt-clip:${v.videoId}`);
    setFeedback(null);
    try {
      const res = await apiFetch('/api/integrations/youtube', {
        method: 'POST',
        body: JSON.stringify({
          action: 'send_to_clip_studio',
          videoId: v.videoId,
          title: v.title,
          channelTitle: v.channelTitle,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (json.upgradeRequired) {
          setUpgradeNotice(json.error || 'Creator plan required for Clip Studio imports.');
        }
        setFeedback(json.error || 'Could not send YouTube video to Clip Studio.');
        return;
      }
      setUpgradeNotice(null);
      if (json.clipProject) {
        handleLoadClipIntoEditor(json.clipProject);
      }
      setTab('clips');
      pushToast(`Opened "${v.title}" in Clip Studio.`, 'success');
      await onRefresh();
    } finally {
      setLinkingMediaId(null);
    }
  };

  const handleLinkYoutubeToCampaign = async (v: {
    videoId: string;
    title: string;
    watchUrl?: string;
    videoUrl?: string;
  }) => {
    if (!data.currentUser) {
      openAuthModal('signin');
      return;
    }
    if (!resolvedYtCampaignId || resolvedYtCampaignId <= 0) {
      setFeedback('Create or select one of your campaigns first to link a YouTube video.');
      return;
    }
    setLinkingMediaId(`yt-camp:${v.videoId}`);
    setFeedback(null);
    try {
      const res = await apiFetch('/api/integrations/youtube', {
        method: 'POST',
        body: JSON.stringify({
          action: 'link_campaign',
          campaignId: resolvedYtCampaignId,
          videoId: v.videoId,
          url: v.watchUrl || v.videoUrl || `https://www.youtube.com/watch?v=${encodeURIComponent(v.videoId)}`,
          title: v.title,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback(json.error || 'Could not link YouTube video to campaign.');
        return;
      }
      pushToast('YouTube video linked to campaign.', 'success');
      setFeedback(`Linked "${v.title}" to campaign.`);
      await onRefresh();
    } finally {
      setLinkingMediaId(null);
    }
  };

  const handleLinkYoutubeToCommunity = async (v: {
    videoId: string;
    title: string;
    watchUrl?: string;
    videoUrl?: string;
  }) => {
    if (!data.currentUser) {
      openAuthModal('signin');
      return;
    }
    if (!resolvedYtCommunityId || resolvedYtCommunityId <= 0) {
      setFeedback('Join a community first to publish a YouTube video showcase post.');
      return;
    }
    setLinkingMediaId(`yt-comm:${v.videoId}`);
    setFeedback(null);
    try {
      const res = await apiFetch('/api/integrations/youtube', {
        method: 'POST',
        body: JSON.stringify({
          action: 'link_community',
          communityId: resolvedYtCommunityId,
          videoId: v.videoId,
          url: v.watchUrl || v.videoUrl || `https://www.youtube.com/watch?v=${encodeURIComponent(v.videoId)}`,
          title: v.title,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback(json.error || 'Could not share YouTube video to community.');
        return;
      }
      pushToast('Shared YouTube video to community Showcase.', 'success');
      setFeedback(`Published "${v.title}" to community Showcase.`);
      await onRefresh();
    } finally {
      setLinkingMediaId(null);
    }
  };

  const handleToggleCampaignStatus = async (campaignId: number, status: 'active' | 'closed') => {
    if (campaignId < 0) {
      const msg = 'Sample Mode campaigns cannot be modified.';
      setFeedback(msg);
      pushToast(msg, 'info');
      return;
    }
    setFeedback(null);
    const res = await apiFetch('/api/ecosystem', {
      method: 'POST',
      body: JSON.stringify({ action: 'update_campaign_status', campaignId, status }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      setFeedback(json.error || 'Could not update campaign status.');
      return;
    }
    pushToast(`Campaign marked as ${status}.`, 'success');
    await onRefresh();
  };

  const handleCreateCampaign = async (e: React.FormEvent) => {
    e.preventDefault();
    if (campaignBusy) return;
    setFeedback(null);
    setCampaignBusy(true);
    try {
      const res = await apiFetch('/api/ecosystem', {
        method: 'POST',
        body: JSON.stringify({
          action: 'create_campaign',
          title: cTitle,
          description: cDesc,
          rules: cRules,
          participationRequirements: cPartReq,
          submissionRequirements: cSubReq,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback(json.error || 'Sign in to create a creator campaign.');
        return;
      }
      setCTitle('');
      setCDesc('');
      setCRules('');
      setSelectedCampId(json.campaign.id);
      setTab('campaigns');
      pushToast(`Campaign "${json.campaign.title}" launched.`, 'success');
      await onRefresh();
    } finally {
      setCampaignBusy(false);
    }
  };

  const handleSubmitEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeCamp || campaignBusy) return;
    if (activeCamp.id < 0) {
      const msg = 'Sample Mode campaigns cannot accept live submissions. Exit Sample Mode first.';
      setFeedback(msg);
      pushToast(msg, 'info');
      return;
    }
    setFeedback(null);
    setCampaignBusy(true);
    try {
      const res = await apiFetch('/api/ecosystem', {
        method: 'POST',
        body: JSON.stringify({
          action: 'submit_campaign_entry',
          campaignId: activeCamp.id,
          evidenceUrl: subUrl,
          notes: subNotes,
          score: Number(subScore || 100),
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback(json.error || 'Sign in to submit an entry.');
        return;
      }
      setSubUrl('');
      setSubNotes('');
      pushToast('Campaign entry submitted for review.', 'success');
      await onRefresh();
    } finally {
      setCampaignBusy(false);
    }
  };

  const handleReviewSub = async (submissionId: number, status: 'verified' | 'rejected') => {
    if (submissionId < 0) {
      const msg = 'Sample Mode submissions are read-only previews.';
      setFeedback(msg);
      pushToast(msg, 'info');
      return;
    }
    const res = await apiFetch('/api/ecosystem', {
      method: 'POST',
      body: JSON.stringify({ action: 'review_submission', submissionId, status }),
    });
    const json = await res.json().catch(() => ({}));
    if (res.ok) {
      pushToast(`Submission marked as ${status}.`, 'success');
      await onRefresh();
    } else {
      setFeedback(json.error || 'Could not update submission status.');
    }
  };

  const handleCopyShareLink = async () => {
    if (!activeCamp) return;
    if (activeCamp.id < 0) {
      pushToast('Sample Mode campaign preview URL does not correspond to a live campaign.', 'info');
      return;
    }
    const url = `${window.location.origin}/campaigns/${activeCamp.slug}`;
    const ok = await copyTextToClipboard(url);
    if (ok) {
      setCopiedSlug(true);
      setTimeout(() => setCopiedSlug(false), 2000);
    } else {
      pushToast('Unable to copy share URL automatically.', 'error');
    }
    if (data.currentUser) {
      await apiFetch('/api/ecosystem', {
        method: 'POST',
        body: JSON.stringify({ action: 'record_campaign_share', campaignId: activeCamp.id }),
      });
      await onRefresh();
    }
  };

  const downloadSrtContent = (srtText: string, fileLabel: string) => {
    const blob = new Blob([srtText], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${fileLabel.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'clip'}.srt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleSaveClipProject = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    if (!data.currentUser) {
      setFeedback('Sign in to save clip projects to your Creator Studio workspace.');
      return;
    }
    const label = clipTitle.trim() || localVideoName || 'Highlight Segment';
    const cuesToSave =
      clipCues.length > 0 ? clipCues : defaultCaptionsForLanguage(clipLang, label);

    setClipBusy(true);
    try {
      const res = await apiFetch('/api/clips', {
        method: editingClipId ? 'PATCH' : 'POST',
        body: JSON.stringify(
          editingClipId
            ? {
                id: editingClipId,
                title: label,
                aspectRatio: clipCrop,
                startTime: clipStart,
                endTime: clipEnd,
                subtitleLang: clipLang,
                captions: cuesToSave,
                status: 'ready',
              }
            : {
                title: label,
                sourceFilename: localVideoName || 'local-vod.mp4',
                aspectRatio: clipCrop,
                startTime: clipStart,
                endTime: clipEnd,
                subtitleLang: clipLang,
                captions: cuesToSave,
                status: 'ready',
              }
        ),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback(json.error || 'Could not save clip project.');
        return;
      }
      setFeedback(
        editingClipId
          ? 'Clip project updated.'
          : 'Clip project saved to Creator Studio.'
      );
      setEditingClipId(json.clip?.id ?? null);
      await onRefresh();
    } finally {
      setClipBusy(false);
    }
  };

  const handleUpdateClipStatus = async (clip: ClipProjectItem, status: string) => {
    if (clip.id < 0) {
      setFeedback('Sample Mode clip projects are read-only previews.');
      return;
    }
    const res = await apiFetch('/api/clips', {
      method: 'PATCH',
      body: JSON.stringify({ id: clip.id, status }),
    });
    if (res.ok) {
      await onRefresh();
    }
  };

  const handleDeleteClip = async (clipId: number) => {
    if (clipId < 0) {
      setFeedback('Sample Mode clip projects are read-only previews.');
      return;
    }
    const res = await apiFetch(`/api/clips?id=${clipId}`, { method: 'DELETE' });
    if (res.ok) {
      if (editingClipId === clipId) setEditingClipId(null);
      setFeedback('Clip project deleted.');
      await onRefresh();
    }
  };

  const handleSyncTwitch = async () => {
    setFeedback(null);
    if (!data.currentUser) {
      openAuthModal('signin');
      return;
    }
    setTwitchSyncing(true);
    try {
      const res = await apiFetch('/api/integrations/twitch/sync');
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback(json.error || 'Could not sync Twitch channel.');
        return;
      }
      setTwitchLiveData({
        profile: json.profile,
        stream: json.stream,
        clips: json.clips || [],
      });
      setFeedback(
        `Synced Twitch channel @${json.profile.login}${json.stream?.live ? ' (LIVE)' : ''} and ${(json.clips || []).length} clips.`
      );
      await onRefresh();
    } finally {
      setTwitchSyncing(false);
    }
  };

  const handleConnectTwitch = async () => {
    setFeedback(null);
    if (!data.currentUser) {
      openAuthModal('signin');
      return;
    }
    const res = await launchOAuthPopup({ provider: 'twitch', mode: 'connect' });
    if (!res.ok) {
      setFeedback(res.error || 'Twitch OAuth connection cancelled or not configured.');
      return;
    }
    setFeedback('Twitch OAuth2 connected! Syncing channel telemetry...');
    await onRefresh();
    await handleSyncTwitch();
  };

  const handleAnnounceTwitchLive = async () => {
    setTwitchAnnouncing(true);
    setFeedback(null);
    try {
      const res = await apiFetch('/api/integrations/twitch/sync', {
        method: 'POST',
        body: JSON.stringify({
          action: 'announce_live',
          streamTitle: twitchLiveData?.stream?.title || activeCamp?.title,
          gameName: twitchLiveData?.stream?.gameName || 'Grand Theft Auto V',
          alsoPostSocial: true,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback(json.error || 'Failed to announce Twitch stream.');
        return;
      }
      setFeedback(
        `Stream announced to Social Feed${json.discordDelivered ? ' and Discord Webhook!' : ` (${json.discordSkippedReason || 'Discord webhook optional'}).`}`
      );
      await onRefresh();
    } finally {
      setTwitchAnnouncing(false);
    }
  };

  const handleImportTwitchClip = async (clip: {
    id: string;
    title: string;
    url: string;
    broadcasterName: string;
    duration: number;
  }) => {
    setImportingClipId(clip.id);
    setFeedback(null);
    try {
      const res = await apiFetch('/api/integrations/twitch/sync', {
        method: 'POST',
        body: JSON.stringify({ action: 'import_clip', clip }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (json.upgradeRequired) {
          setUpgradeNotice(json.error || 'Creator plan required for Twitch clip imports.');
        }
        setFeedback(json.error || 'Could not import Twitch clip.');
        return;
      }
      setUpgradeNotice(null);
      if (json.clipProject) {
        handleLoadClipIntoEditor(json.clipProject);
      }
      setTab('clips');
      setFeedback(`Imported "${clip.title}" into Creator Clip Studio.`);
      await onRefresh();
    } finally {
      setImportingClipId(null);
    }
  };

  const handleLoadClipIntoEditor = (clip: ClipProjectItem) => {
    const normalizedRatio =
      clip.aspectRatio === '9:16'
        ? '9:16 Vertical Short'
        : clip.aspectRatio === '16:9' || clip.aspectRatio === '16:9 Highlight Export'
        ? '16:9 Highlight Framing'
        : clip.aspectRatio === '1:1'
        ? '1:1 Square Feed Clip'
        : clip.aspectRatio;
    const normalizedLang =
      clip.subtitleLang === 'en+ar'
        ? 'Arabic & English Subtitles'
        : clip.subtitleLang === 'ar'
        ? 'Arabic RTL Captions Only'
        : clip.subtitleLang === 'en'
        ? 'English Captions Only'
        : clip.subtitleLang;
    setEditingClipId(clip.id);
    setClipTitle(clip.title);
    setClipCrop(normalizedRatio);
    setClipStart(clip.startTime);
    setClipEnd(clip.endTime);
    setClipLang(normalizedLang);
    setLocalVideoName(clip.sourceFilename);
    setClipCues(
      clip.captions && clip.captions.length > 0
        ? clip.captions
        : defaultCaptionsForLanguage(normalizedLang, clip.title)
    );
    setFeedback(`Loaded "${clip.title}" into Clip Studio editor.`);
  };

  const handleTestYoutubeConnection = async () => {
    if (!data.currentUser) {
      openAuthModal('signin');
      return;
    }
    setYtTesting(true);
    setYtTestResult(null);
    try {
      const activeYtId = selectedYtConnId || (data.youtubeConnections || []).find((c) => c.status !== 'disconnected')?.id || undefined;
      const res = await apiFetch('/api/integrations/status', {
        method: 'POST',
        body: JSON.stringify({ key: 'youtube_oauth', action: 'test', connectionId: activeYtId }),
      });
      const json = await res.json().catch(() => ({}));
      const message = json.message || json.error || 'YouTube OAuth connection check failed.';
      setYtTestResult({ ok: Boolean(res.ok && json.ok), message });
      setFeedback(message);
      await onRefresh();
    } finally {
      setYtTesting(false);
    }
  };

  // YouTube OAuth & Transcript Handlers
  const handleConnectYoutube = async () => {
    setFeedback(null);
    setYtHelper(null);
    setYtPopupUrl(null);
    if (!data.currentUser) {
      openAuthModal('signin');
      return;
    }
    const ytAuthQuery = new URLSearchParams({ action: 'authorize' });
    if (typeof window !== 'undefined' && window.location?.origin) {
      ytAuthQuery.set('clientOrigin', window.location.origin);
    }
    const res = await apiFetch(`/api/integrations/youtube/oauth?${ytAuthQuery.toString()}`);
    const json = await res.json().catch(() => ({}));
    if (!res.ok || !json.url) {
      setYtHelper({
        error: json.error || 'YouTube OAuth is not configured on this server.',
        missingEnvVars: json.missingEnvVars,
        callbackUrls: json.callbackUrls,
      });
      return;
    }
    const popup = window.open(json.url, 'sidequest_youtube_oauth', 'width=540,height=680,menubar=no,toolbar=no');
    if (!popup) {
      setYtPopupUrl(json.url);
      setFeedback('Popup was blocked by browser settings. Use the fallback link to open Google OAuth2 in a new tab.');
      return;
    }
    await new Promise<void>((resolve) => {
      let settled = false;
      let closeGraceTimer: ReturnType<typeof setTimeout> | null = null;
      let channel: BroadcastChannel | null = null;

      const cleanup = () => {
        clearInterval(timer);
        clearTimeout(maxTimeout);
        if (closeGraceTimer) clearTimeout(closeGraceTimer);
        window.removeEventListener('message', onMsg);
        if (channel) {
          try {
            channel.close();
          } catch {}
          channel = null;
        }
      };

      const handleYoutubeResult = async (data: { type?: string; payload?: Record<string, unknown> } | null | undefined) => {
        if (data?.type !== 'OAUTH_AUTH_RESULT' || data?.payload?.provider !== 'youtube') return;
        if (settled) return;
        settled = true;
        cleanup();
        if (data.payload.ok) {
          setFeedback('YouTube channel connected via Google OAuth2.');
          await onRefresh();
          await handleSyncYoutube('');
        } else {
          setFeedback(typeof data.payload.error === 'string' ? data.payload.error : 'YouTube OAuth cancelled.');
        }
        resolve();
      };

      const onMsg = (event: MessageEvent) => {
        if (event.origin !== window.location.origin) return;
        void handleYoutubeResult(event.data);
      };
      window.addEventListener('message', onMsg);

      try {
        if (typeof BroadcastChannel !== 'undefined') {
          channel = new BroadcastChannel('sidequest_oauth_result');
          channel.onmessage = (ev) => {
            void handleYoutubeResult(ev.data);
          };
        }
      } catch {}

      const maxTimeout = setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve();
      }, 10 * 60 * 1000);

      const timer = setInterval(() => {
        if (popup.closed && !settled && !closeGraceTimer) {
          closeGraceTimer = setTimeout(async () => {
            if (settled) return;
            settled = true;
            cleanup();
            await onRefresh();
            resolve();
          }, 600);
        }
      }, 400);
    });
  };

  const handleDisconnectYoutube = async (connectionIdOverride?: number) => {
    setYtLoading(true);
    setFeedback(null);
    try {
      const targetId = connectionIdOverride || selectedYtConnId || (data.youtubeConnections || []).find((c) => c.status !== 'disconnected')?.id;
      const qs = targetId ? `?connectionId=${encodeURIComponent(String(targetId))}` : '';
      const res = await apiFetch(`/api/integrations/youtube/oauth${qs}`, { method: 'DELETE' });
      const json = await res.json().catch(() => ({}));
      if (res.ok) {
        setYtVideos([]);
        setSelectedYtConnId(0);
        setFeedback('YouTube channel disconnected and Google OAuth token revoked.');
        await onRefresh();
      } else {
        setFeedback(json.error || 'Could not disconnect YouTube channel.');
      }
    } finally {
      setYtLoading(false);
    }
  };

  const handleSyncYoutube = async (queryText = ytSearchQuery, connectionIdOverride?: number) => {
    if (!data.currentUser) {
      openAuthModal('signin');
      return;
    }
    setYtLoading(true);
    setFeedback(null);
    try {
      const sp = new URLSearchParams();
      if (queryText.trim()) sp.set('q', queryText.trim());
      const targetConnId = connectionIdOverride || selectedYtConnId || 0;
      if (targetConnId > 0) sp.set('connectionId', String(targetConnId));
      const qs = sp.toString() ? `?${sp.toString()}` : '';
      const res = await apiFetch(`/api/integrations/youtube${qs}`);
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback(json.error || 'Failed to sync YouTube Data API.');
        return;
      }
      setYtVideos(json.videos || []);
      setYtSearchResults(json.searchResults || []);
      if (json.usageTelemetryDelayed) {
        pushToast('YouTube quota usage logging is temporarily delayed.', 'info');
      }
      if (json.apiError) setFeedback(json.apiError);
      else if (queryText.trim()) setFeedback(`Found ${(json.searchResults || []).length} YouTube video(s) for "${queryText.trim()}".`);
      else setFeedback(`Synced ${(json.videos || []).length} channel uploads.`);
      await onRefresh();
    } finally {
      setYtLoading(false);
    }
  };

  const handleUploadCaptions = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!data.currentUser) {
      openAuthModal('signin');
      return;
    }
    setCapBusy(true);
    setFeedback(null);
    try {
      const res = await apiFetch('/api/integrations/youtube/transcripts', {
        method: 'POST',
        body: JSON.stringify({
          videoUrl: capVideoUrl,
          videoTitle: capVideoTitle || undefined,
          language: capLang,
          captionText: capText,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback(json.error || 'Could not index SRT/WebVTT caption file.');
        return;
      }
      setCapText('');
      setCapVideoUrl('');
      setCapVideoTitle('');
      setFeedback(`Indexed ${json.cueCount} caption cues for video ${json.transcript?.videoId}.`);
      await onRefresh();
    } finally {
      setCapBusy(false);
    }
  };

  const handleSearchCaptions = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!data.currentUser) {
      openAuthModal('signin');
      return;
    }
    setCapBusy(true);
    try {
      const res = await apiFetch(
        `/api/integrations/youtube/transcripts?q=${encodeURIComponent(capSearchQuery.trim())}`
      );
      const json = await res.json().catch(() => ({}));
      if (res.ok) {
        setCapMatches(json.matches || []);
      }
    } finally {
      setCapBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white flex items-center gap-2.5">
            <Video className="w-6 h-6 text-blue-500" />
            <span>Creator Hub — Streamers & Content Creators</span>
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            Community campaigns, evidence review leaderboards, OBS browser overlays, and rights-cleared Clip Studio workflows.
          </p>
        </div>
        <button
          onClick={() => setTab('create')}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium shrink-0"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>New Campaign</span>
        </button>
      </div>

      {feedback && (
        <div className="px-4 py-2.5 rounded-lg border border-blue-500/30 bg-blue-500/10 text-xs text-blue-500 dark:text-blue-400 flex flex-wrap items-center justify-between gap-2">
          <span>{feedback}</span>
          <div className="flex flex-wrap items-center gap-2">
            {ytPopupUrl && (
              <a
                href={ytPopupUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-red-600 text-white font-medium hover:bg-red-500"
              >
                <ExternalLink className="w-3 h-3" />
                <span>Open Google OAuth2</span>
              </a>
            )}
            {!data.currentUser && (
              <button
                type="button"
                onClick={() => openAuthModal('signin')}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-blue-600 text-white font-medium"
              >
                <LogIn className="w-3 h-3" />
                <span>Sign In / Register</span>
              </button>
            )}
          </div>
        </div>
      )}

      {upgradeNotice && (
        <div role="alert" className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-xs text-amber-800 dark:text-amber-200 flex flex-wrap items-center justify-between gap-3">
          <span>{upgradeNotice}</span>
          <a
            href="/billing?workspaceType=personal&plan=creator"
            className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-white font-semibold shrink-0"
          >
            View Creator Plan ($9/mo) →
          </a>
        </div>
      )}

      <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-200/70 dark:bg-[#111827] border border-slate-200 dark:border-slate-800 w-fit max-w-full overflow-x-auto">
        {(
          [
            { id: 'campaigns', label: 'Campaigns & Leaderboard' },
            { id: 'live_center', label: 'Live Center / Streaming' },
            { id: 'overlay', label: 'OBS Bridge & Overlay' },
            { id: 'youtube', label: 'YouTube & Captions' },
            { id: 'clips', label: 'Creator Clip Studio' },
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            onClick={() => {
              if (t.id === 'overlay') setObsInitialSubTab('bridge');
              setTab(t.id);
            }}
            className={`px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap ${
              tab === t.id
                ? 'bg-white dark:bg-blue-600 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            {t.label}
          </button>
        ))}
        <button
          type="button"
          onClick={() => {
            setObsInitialSubTab('moments');
            setTab('overlay');
          }}
          className="px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap text-blue-600 dark:text-blue-400 hover:bg-blue-500/10"
        >
          Moment Desk ↗
        </button>
      </div>

      {/* Item 92: Unified Live Center / Streaming view */}
      {tab === 'live_center' && (() => {
        const twitchIntg = data.integrations.find((i) => i.provider === 'Twitch OAuth');
        const obsConn = (data.obsConnections || [])[0] || null;
        const obsFresh = Boolean(
          obsConn?.obsConnected &&
            obsConn.lastHeartbeatAt &&
            renderClockMs > 0 &&
            renderClockMs - new Date(obsConn.lastHeartbeatAt).getTime() < 300_000
        );
        const esHealth = (data.integrationHealth || []).find((h) => h.key === 'twitch_eventsub');
        const dHook = data.integrations.find((i) => i.provider === 'Discord Webhook');
        return (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
            <div className="rounded-xl border border-purple-500/30 bg-white dark:bg-[#111827] p-4 space-y-2">
              <p className="font-mono text-[10px] uppercase text-purple-500">Twitch Helix</p>
              <p className="font-display font-bold text-sm">{twitchIntg?.status === 'connected' ? `@${twitchIntg.providerUsername}` : 'Not Connected'}</p>
              <p className="text-slate-500">
                {twitchLiveData?.stream?.stale ? 'UNKNOWN / STALE — re-sync required.' : twitchLiveData?.stream?.live ? 'Verified LIVE via Helix' : 'Sync below to verify live state.'}
              </p>
            </div>
            <div className="rounded-xl border border-blue-500/30 bg-white dark:bg-[#111827] p-4 space-y-2">
              <p className="font-mono text-[10px] uppercase text-blue-500">OBS Studio Bridge</p>
              <p className="font-display font-bold text-sm">{obsFresh ? `${obsConn?.deviceName} Online` : obsConn ? `${obsConn.deviceName} (Offline/Stale)` : 'Not Paired'}</p>
              <button
                type="button"
                onClick={() => {
                  setObsInitialSubTab('moments');
                  setTab('overlay');
                }}
                className="text-blue-500 hover:underline font-medium"
              >
                Open Moment Desk →
              </button>
            </div>
            <div className="rounded-xl border border-amber-500/30 bg-white dark:bg-[#111827] p-4 space-y-2">
              <p className="font-mono text-[10px] uppercase text-amber-500">Twitch EventSub</p>
              <p className="font-display font-bold text-sm">{esHealth?.detailedState || 'Check Hub'}</p>
              <a href="/integrations" className="text-blue-500 hover:underline font-medium">
                Inspect in Integrations Center →
              </a>
            </div>
            <div className="rounded-xl border border-indigo-500/30 bg-white dark:bg-[#111827] p-4 space-y-2">
              <p className="font-mono text-[10px] uppercase text-indigo-500">Discord Destination</p>
              <p className="font-display font-bold text-sm">{dHook?.status === 'connected' ? dHook.config?.target || 'Webhook Active' : 'Optional / Not Set'}</p>
              <a href="/integrations" className="text-blue-500 hover:underline font-medium">
                Manage Webhooks →
              </a>
            </div>
          </div>
        );
      })()}

      {/* Twitch Live Telemetry, Go-Live Relay & Clip Importer */}
      {(tab === 'campaigns' || tab === 'clips' || tab === 'live_center') && (() => {
        const twitchIntg = data.integrations.find((i) => i.provider === 'Twitch OAuth');
        const twitchConnected = twitchIntg?.status === 'connected';
        const lastSyncMs = twitchIntg?.lastSyncAt ? new Date(twitchIntg.lastSyncAt).getTime() : 0;
        const isFresh = lastSyncMs > 0 && renderClockMs > 0 && renderClockMs - lastSyncMs <= 180_000;
        const isStale = Boolean(twitchLiveData?.stream?.stale) || (twitchConnected && !twitchLiveData && !isFresh);
        const isLive = !isStale && Boolean(twitchLiveData ? twitchLiveData.stream.live : isFresh && twitchIntg?.config?.streamLive === 'true');
        const channelHandle =
          twitchLiveData?.profile?.login || twitchIntg?.providerUsername || '';
        return (
          <div className="rounded-xl border border-purple-500/30 bg-white dark:bg-[#111827] p-5 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                  <Radio className={`w-4 h-4 ${isLive ? 'text-rose-600 dark:text-rose-400' : isStale ? 'text-amber-500' : 'text-purple-600 dark:text-purple-400'}`} />
                  <span>Twitch Creator Live Telemetry &amp; Clip Importer</span>
                </h2>
                {twitchConnected && (
                  <p className="text-xs font-mono tabular-nums text-purple-600 dark:text-purple-400 mt-0.5">
                    @{channelHandle} ·{' '}
                    {isStale
                      ? 'UNKNOWN / STALE (Sync to verify)'
                      : isLive
                        ? `LIVE (${twitchLiveData?.stream?.viewerCount ?? twitchIntg?.config?.viewerCount ?? 0} viewers)`
                        : 'Offline / Ready'}
                  </p>
                )}
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Sync real Twitch Helix stream status, import recent Twitch clips directly into Clip Studio, or broadcast a Go-Live alert to Discord &amp; Social Feed.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {!twitchConnected ? (
                  <button
                    type="button"
                    onClick={handleConnectTwitch}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-purple-600 hover:bg-purple-500 text-white text-xs font-medium"
                  >
                    <Tv className="w-3.5 h-3.5" />
                    <span>Connect Twitch OAuth2</span>
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={handleSyncTwitch}
                      disabled={twitchSyncing}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-purple-500/40 text-purple-600 dark:text-purple-400 hover:bg-purple-500/10 text-xs font-medium disabled:opacity-50"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${twitchSyncing ? 'animate-spin' : ''}`} />
                      <span>{twitchSyncing ? 'Syncing...' : 'Sync Twitch Clips & Live'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleAnnounceTwitchLive}
                      disabled={twitchAnnouncing}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-purple-600 hover:bg-purple-500 text-white text-xs font-medium disabled:opacity-50"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>{twitchAnnouncing ? 'Broadcasting...' : 'Broadcast Go-Live Relay'}</span>
                    </button>
                    {canManageActiveCamp && activeCamp && activeCamp.id > 0 && (
                      <button
                        type="button"
                        disabled={linkingMediaId === 'twitch-stream'}
                        onClick={() =>
                          handleLinkTwitchToCampaign({
                            key: 'twitch-stream',
                            mediaType: 'stream',
                            url:
                              twitchLiveData?.profile?.channelUrl ||
                              `https://www.twitch.tv/${encodeURIComponent(channelHandle)}`,
                            title:
                              twitchLiveData?.stream?.title ||
                              `@${channelHandle} Live Stream`,
                          })
                        }
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-blue-500/40 text-blue-600 dark:text-blue-400 hover:bg-blue-500/10 text-xs font-medium disabled:opacity-50"
                      >
                        <Trophy className="w-3.5 h-3.5" />
                        <span>
                          {linkingMediaId === 'twitch-stream' ? 'Linking...' : 'Link Stream to Campaign'}
                        </span>
                      </button>
                    )}
                  </>
                )}
              </div>
            </div>

            {twitchLiveData && twitchLiveData.clips.length > 0 && (
              <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
                <p className="text-[11px] font-semibold text-slate-500">
                  Recent Twitch Clips ({twitchLiveData.clips.length}) — Import straight into Clip Studio
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                  {twitchLiveData.clips.slice(0, 6).map((clip) => (
                    <div
                      key={clip.id}
                      className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] flex flex-col justify-between gap-2 text-xs"
                    >
                      <div>
                        <p className="font-semibold text-slate-900 dark:text-white line-clamp-1">{clip.title}</p>
                        <p className="text-[11px] font-mono text-slate-500">
                          {Math.round(clip.duration)}s · {clip.viewCount} views
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        {(() => {
                          const safeClipUrl = sanitizeHttpUrl(clip.url, 400);
                          return safeClipUrl ? (
                            <a
                              href={safeClipUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="text-[11px] text-purple-600 dark:text-purple-400 hover:underline inline-flex items-center gap-1"
                            >
                              <span>Watch</span>
                              <ExternalLink className="w-3 h-3" />
                            </a>
                          ) : null;
                        })()}
                        <div className="flex items-center gap-1.5">
                          {canManageActiveCamp && activeCamp && activeCamp.id > 0 && (
                            <button
                              type="button"
                              disabled={linkingMediaId === `twitch-clip:${clip.id}`}
                              onClick={() =>
                                handleLinkTwitchToCampaign({
                                  key: `twitch-clip:${clip.id}`,
                                  mediaType: 'clip',
                                  url: clip.url,
                                  title: clip.title,
                                })
                              }
                              className="px-2 py-1 rounded border border-purple-500/40 text-purple-600 dark:text-purple-400 hover:bg-purple-500/10 text-[11px] font-medium disabled:opacity-50"
                            >
                              {linkingMediaId === `twitch-clip:${clip.id}` ? 'Linking...' : 'Link Campaign'}
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={importingClipId === clip.id}
                            onClick={() => handleImportTwitchClip(clip)}
                            className="px-2.5 py-1 rounded bg-blue-600 hover:bg-blue-500 text-white text-[11px] font-medium disabled:opacity-50"
                          >
                            {importingClipId === clip.id ? 'Importing...' : 'Import to Clip Studio'}
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        );
      })()}

      {tab === 'create' && (
        <form
          onSubmit={handleCreateCampaign}
          className="max-w-xl rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 space-y-4"
        >
          <h2 className="font-display text-base font-semibold">Build Creator Challenge / Campaign</h2>
          <input
            type="text"
            required
            value={cTitle}
            onChange={(e) => setCTitle(e.target.value)}
            placeholder="Campaign title"
            className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-sm"
          />
          <textarea
            required
            rows={3}
            value={cDesc}
            onChange={(e) => setCDesc(e.target.value)}
            placeholder="Challenge description and participation goals..."
            className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-sm"
          />
          <input
            type="text"
            value={cRules}
            onChange={(e) => setCRules(e.target.value)}
            placeholder="Rules & evidence requirements"
            className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-xs"
          />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <input
              type="text"
              value={cPartReq}
              onChange={(e) => setCPartReq(e.target.value)}
              placeholder="Participation requirements"
              className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-xs"
            />
            <input
              type="text"
              value={cSubReq}
              onChange={(e) => setCSubReq(e.target.value)}
              placeholder="Submission format"
              className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-xs"
            />
          </div>
          <button
            type="submit"
            disabled={campaignBusy}
            className="px-4 py-2 rounded-lg bg-blue-600 disabled:opacity-50 text-white text-xs font-medium"
          >
            {campaignBusy ? 'Launching...' : 'Launch Campaign'}
          </button>
        </form>
      )}

      {tab === 'campaigns' && data.campaigns.length === 0 && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-8 text-center space-y-3">
          <Trophy className="w-8 h-8 text-blue-500 mx-auto" />
          <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
            No Creator Campaigns Yet
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
            Launch a streamer challenge, collect clip evidence submissions, verify high scores, and embed live OBS browser source standings.
          </p>
          <div className="flex items-center justify-center gap-2 pt-1">
            {data.currentUser ? (
              <button
                type="button"
                onClick={() => setTab('create')}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-medium"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Create First Campaign</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => openAuthModal('register')}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-medium"
              >
                <span>Register as Creator / Streamer</span>
              </button>
            )}
          </div>
        </div>
      )}

      {tab === 'campaigns' && data.campaigns.length > 0 && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-4 space-y-3">
            {data.campaigns.map((camp) => (
              <div
                key={camp.id}
                onClick={() => setSelectedCampId(camp.id)}
                className={`p-4 rounded-xl border cursor-pointer ${
                  activeCamp?.id === camp.id
                    ? 'border-blue-500 bg-blue-600/5 dark:bg-blue-500/10'
                    : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827]'
                }`}
              >
                <p className="text-xs font-mono text-blue-500">{camp.status} · {camp.visitCount} visits</p>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white mt-0.5">{camp.title}</h3>
                <p className="text-xs text-slate-500 mt-1 line-clamp-2">{camp.description}</p>
              </div>
            ))}
          </div>

          {activeCamp && (
            <div className="lg:col-span-8 space-y-6">
              {/* Creator Analytics Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4">
                  <p className="text-[11px] text-slate-500">Campaign Visits</p>
                  <p className="text-lg font-mono font-bold tabular-nums">{activeCamp.visitCount}</p>
                </div>
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4">
                  <p className="text-[11px] text-slate-500">Share Clicks</p>
                  <p className="text-lg font-mono font-bold tabular-nums">{activeCamp.shareCount}</p>
                </div>
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4">
                  <p className="text-[11px] text-slate-500">Total Entries</p>
                  <p className="text-lg font-mono font-bold tabular-nums">{campSubs.length}</p>
                </div>
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4">
                  <p className="text-[11px] text-slate-500">Verified Completions</p>
                  <p className="text-lg font-mono font-bold tabular-nums text-emerald-500">{verifiedLeaderboard.length}</p>
                </div>
              </div>

              <GroupedBarChart
                title="Campaign Funnel & Reach Comparison"
                subtitle="Visits, shares, submissions, and verified entries across creator campaigns"
                rows={buildCampaignComparisonRows(data.campaigns, data.campaignSubmissions)}
              />

              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
                  <div>
                    <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                      {activeCamp.title}
                    </h2>
                    <div className="flex flex-wrap items-center gap-2 text-xs font-mono text-slate-500">
                      <span>Host:</span>
                      {creatorUser ? (
                        <>
                          <button
                            type="button"
                            onClick={() => onOpenUserProfile?.(creatorUser.id)}
                            className="font-semibold text-slate-700 dark:text-slate-300 hover:text-blue-500"
                          >
                            {creatorUser.displayName} (@{creatorUser.handle})
                          </button>
                          {creatorUser.playerPassPublic && (
                            <a
                              href={`/pass/${creatorUser.playerPassSlug}`}
                              target="_blank"
                              rel="noreferrer"
                              className="text-blue-500 hover:underline"
                            >
                              /pass/{creatorUser.playerPassSlug}
                            </a>
                          )}
                        </>
                      ) : (
                        <span>Creator</span>
                      )}
                      <span>· Ends {new Date(activeCamp.endDate).toLocaleDateString()}</span>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {canManageActiveCamp && (
                      <button
                        type="button"
                        onClick={() =>
                          handleToggleCampaignStatus(
                            activeCamp.id,
                            activeCamp.status === 'active' ? 'closed' : 'active'
                          )
                        }
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-amber-500/40 text-amber-500 hover:bg-amber-500/10 text-xs font-medium"
                      >
                        {activeCamp.status === 'active' ? 'Close Campaign' : 'Reopen Campaign'}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={handleCopyShareLink}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium"
                    >
                      {copiedSlug ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>Copy Share Link</span>
                    </button>
                    <a
                      href={`/campaigns/${activeCamp.slug}`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-medium"
                    >
                      <span>Public Page</span>
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  </div>
                </div>
                <p className="text-sm text-slate-600 dark:text-slate-300">{activeCamp.description}</p>
                {activeCamp.rules && (
                  <p className="text-xs text-slate-500">Rules: {activeCamp.rules}</p>
                )}
                {(() => {
                  const safeFeaturedUrl = sanitizeHttpUrl(activeCamp.featuredMedia?.url, 400);
                  if (!activeCamp.featuredMedia || !safeFeaturedUrl) return null;
                  return (
                    <div className="p-3 rounded-lg border border-blue-500/30 bg-blue-500/5 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        <span className="font-mono text-[10px] uppercase text-blue-500 font-semibold block">
                          Featured {activeCamp.featuredMedia.provider} {activeCamp.featuredMedia.mediaType}
                        </span>
                        <p className="font-semibold text-slate-900 dark:text-white truncate">
                          {activeCamp.featuredMedia.title}
                        </p>
                      </div>
                      <a
                        href={safeFeaturedUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-medium shrink-0"
                      >
                        <span>Watch Featured Media</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    </div>
                  );
                })()}

                {/* Submit Entry */}
                {activeCamp.status === 'active' ? (
                <form onSubmit={handleSubmitEntry} className="pt-3 border-t border-slate-200 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-5 gap-2">
                  <input
                    type="url"
                    required
                    value={subUrl}
                    onChange={(e) => setSubUrl(e.target.value)}
                    placeholder="Evidence clip URL..."
                    className="sm:col-span-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-xs"
                  />
                  <input
                    type="number"
                    value={subScore}
                    onChange={(e) => setSubScore(e.target.value)}
                    placeholder="Score"
                    className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-xs font-mono"
                  />
                  <input
                    type="text"
                    value={subNotes}
                    onChange={(e) => setSubNotes(e.target.value)}
                    placeholder="Notes / time"
                    className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-xs"
                  />
                  <button
                    type="submit"
                    disabled={campaignBusy}
                    className="px-3 py-2 rounded-lg bg-blue-600 disabled:opacity-50 text-white text-xs font-medium"
                  >
                    {campaignBusy ? 'Submitting...' : 'Submit Entry'}
                  </button>
                </form>
                ) : (
                  <p className="pt-3 border-t border-slate-200 dark:border-slate-800 text-xs text-amber-500">
                    This campaign is closed and is no longer accepting new entry submissions.
                  </p>
                )}
              </div>

              {/* Leaderboard & Submission Queue */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 space-y-4">
                <h3 className="font-display text-sm font-semibold flex items-center gap-2">
                  <Trophy className="w-4 h-4 text-amber-500" />
                  <span>Submissions & Verified Leaderboard ({campSubs.length})</span>
                </h3>
                <div className="divide-y divide-slate-200 dark:divide-slate-800">
                  {campSubs.length === 0 ? (
                    <p className="py-4 text-xs text-slate-500">
                      No submissions yet. Submit an evidence clip URL above to enter this leaderboard.
                    </p>
                  ) : (
                    campSubs.map((sub) => {
                      const subUser = sub.participantUserId
                        ? data.users.find((u) => u.id === sub.participantUserId)
                        : null;
                      return (
                      <div key={sub.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            {subUser ? (
                              <>
                                <button
                                  type="button"
                                  onClick={() => onOpenUserProfile?.(subUser.id)}
                                  className="font-semibold text-slate-900 dark:text-white hover:text-blue-500"
                                >
                                  {sub.participantName}
                                </button>
                                {subUser.playerPassPublic && (
                                  <a
                                    href={`/pass/${subUser.playerPassSlug}`}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="font-mono text-[11px] text-blue-500 hover:underline"
                                  >
                                    /pass/{subUser.playerPassSlug}
                                  </a>
                                )}
                              </>
                            ) : (
                              <span className="font-semibold text-slate-900 dark:text-white">{sub.participantName}</span>
                            )}
                            <span className="font-mono text-slate-500">· {sub.score} pts · {sub.status}</span>
                          </div>
                          <p className="text-slate-500 mt-0.5">{sub.notes} ({sub.evidenceUrl})</p>
                        </div>
                        {sub.status === 'pending' && canManageActiveCamp && (
                          <div className="flex gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() => handleReviewSub(sub.id, 'verified')}
                              className="px-2.5 py-1 rounded border border-emerald-500/40 text-emerald-500"
                            >
                              Verify
                            </button>
                            <button
                              type="button"
                              onClick={() => handleReviewSub(sub.id, 'rejected')}
                              className="px-2.5 py-1 rounded border border-rose-500/40 text-rose-500"
                            >
                              Reject
                            </button>
                          </div>
                        )}
                      </div>
                      );
                    })
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {tab === 'overlay' && (
        <div className="space-y-6">
          <ObsStudioPanel
            data={data}
            activeCamp={activeCamp}
            verifiedLeaderboard={verifiedLeaderboard}
            onRefresh={onRefresh}
            openAuthModal={openAuthModal}
            pushToast={pushToast}
            setFeedback={setFeedback}
            initialSubTab={obsInitialSubTab}
          />

          {activeCamp && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <h2 className="font-display text-base font-semibold flex items-center gap-2">
                  <Tv className="w-4 h-4 text-blue-500" />
                  <span>Campaign Standalone Browser Overlay Preview</span>
                </h2>
                <a
                  href={`/overlay/campaign/${activeCamp.slug}`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 text-xs font-mono text-blue-500 hover:underline"
                >
                  <span>/overlay/campaign/{activeCamp.slug}</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              </div>
              <div className="p-6 rounded-xl bg-[#0B0F17] border border-slate-800 text-white max-w-md space-y-3">
                <p className="text-[11px] font-mono text-blue-400">LIVE CHALLENGE STANDINGS</p>
                <p className="font-display text-base font-bold">{activeCamp.title}</p>
                <div className="space-y-1.5 pt-2 border-t border-slate-800">
                  {verifiedLeaderboard.length === 0 ? (
                    <p className="text-xs text-slate-400">No verified entries yet. Verified players appear here in real time.</p>
                  ) : (
                    verifiedLeaderboard.map((entry, idx) => (
                      <div key={entry.id} className="flex items-center justify-between text-xs font-mono tabular-nums">
                        <span>#{idx + 1} {entry.participantName}</span>
                        <span className="text-emerald-400">{entry.score} pts</span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {tab === 'youtube' && (() => {
        const activeYtConns = (data.youtubeConnections || []).filter((c) => c.status !== 'disconnected');
        const ytConn =
          (selectedYtConnId > 0 ? activeYtConns.find((c) => c.id === selectedYtConnId) : null) ||
          activeYtConns[0] ||
          null;
        const ytHealth = (data.integrationHealth || []).find((h) => h.key === 'youtube_oauth');
        const ytCredsConfigured = ytHealth ? ytHealth.envConfigured : false;
        const ytVerifiedConnected = Boolean(ytConn && ytConn.status === 'connected');
        const ytNeedsReconnect = Boolean(ytConn && (ytConn.status === 'expired' || ytConn.status === 'error'));
        const isStaff = Boolean(
          data.currentUser?.roles?.some((r) => r === 'SIDEQUEST Moderator' || r === 'SIDEQUEST Administrator')
        );
        const transcripts = data.youtubeTranscripts || [];
        return (
          <div className="space-y-6">
            <div className="rounded-xl border border-indigo-500/30 bg-indigo-500/5 px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-slate-700 dark:text-slate-300">
                <strong>Build Story Kit</strong> (for 3D / MLO assets) now lives inside <strong>3D Asset Studio</strong> where approved assets and versions are managed.
              </span>
              <Link
                href="/?nav=workspace&tab=assets"
                className="text-indigo-600 dark:text-indigo-400 font-semibold hover:underline shrink-0"
              >
                Open in Asset Studio →
              </Link>
            </div>
            {activeYtConns.length > 1 && (
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <label className="font-medium text-slate-600 dark:text-slate-300">Active YouTube Channel:</label>
                <select
                  aria-label="Select active YouTube channel"
                  value={ytConn?.id || ''}
                  onChange={(e) => {
                    const id = Number(e.target.value) || 0;
                    setSelectedYtConnId(id);
                    if (id > 0) void handleSyncYoutube(ytSearchQuery, id);
                  }}
                  className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B0F17] px-2.5 py-1.5"
                >
                  {activeYtConns.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.channelTitle} ({c.channelId})
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h2 className="font-display text-base font-semibold flex items-center gap-2 text-slate-900 dark:text-white">
                    <Youtube className="w-4 h-4 text-rose-500" />
                    <span>YouTube Channel</span>
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                    Connect your YouTube channel with read-only access to view your uploads and search videos. Upload your own <span className="font-mono">.srt</span> / <span className="font-mono">.vtt</span> subtitle files below for timestamped search.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {!ytConn || ytNeedsReconnect ? (
                    <button
                      type="button"
                      onClick={handleConnectYoutube}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-medium"
                    >
                      <Youtube className="w-3.5 h-3.5" />
                      <span>{ytNeedsReconnect ? 'Reconnect YouTube' : 'Connect YouTube'}</span>
                    </button>
                  ) : null}
                  {ytConn && (
                    <>
                      <button
                        type="button"
                        disabled={ytTesting}
                        onClick={handleTestYoutubeConnection}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-emerald-500/40 text-emerald-500 text-xs font-medium disabled:opacity-50"
                      >
                        <Shield className="w-3.5 h-3.5" />
                        <span>{ytTesting ? 'Verifying...' : 'Test Connection'}</span>
                      </button>
                      {!ytNeedsReconnect && (
                        <button
                          type="button"
                          disabled={ytLoading}
                          onClick={() => handleSyncYoutube('')}
                          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-blue-500/40 text-blue-500 text-xs font-medium disabled:opacity-50"
                        >
                          <RefreshCw className={`w-3.5 h-3.5 ${ytLoading ? 'animate-spin' : ''}`} />
                          <span>{ytLoading ? 'Syncing...' : 'Sync Channel & Uploads'}</span>
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={ytLoading}
                        onClick={() => void handleDisconnectYoutube(ytConn?.id)}
                        className="px-3 py-2 rounded-lg border border-rose-500/40 text-rose-500 text-xs font-medium"
                      >
                        Disconnect
                      </button>
                    </>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] flex items-center justify-between gap-2">
                  <span className="text-slate-500">Service Availability</span>
                  <span className={`font-mono font-semibold ${ytCredsConfigured ? 'text-blue-500' : 'text-amber-500'}`}>
                    {ytCredsConfigured ? 'Available' : 'Temporarily Unavailable'}
                  </span>
                </div>
                <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] flex items-center justify-between gap-2">
                  <span className="text-slate-500">Channel Status</span>
                  <span className={`font-mono font-semibold ${ytVerifiedConnected ? 'text-emerald-500' : 'text-amber-500'}`}>
                    {ytVerifiedConnected ? 'Connected' : ytConn ? ytConn.status : 'Not Connected'}
                  </span>
                </div>
                <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] flex items-center justify-between gap-2">
                  <span className="text-slate-500">Last Synced</span>
                  <span className="font-mono text-[11px] text-slate-700 dark:text-slate-300 truncate">
                    {ytConn?.lastSyncAt ? new Date(ytConn.lastSyncAt).toLocaleString() : 'Never'}
                  </span>
                </div>
              </div>

              {ytTestResult && (
                <div
                  className={`p-3 rounded-lg border text-xs ${
                    ytTestResult.ok
                      ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-300'
                      : 'border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-300'
                  }`}
                >
                  {ytTestResult.message}
                </div>
              )}

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 text-xs">
                <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] space-y-1">
                  <p className="font-semibold text-slate-900 dark:text-white">How It Works</p>
                  <ul className="list-disc list-inside space-y-0.5 text-slate-600 dark:text-slate-400">
                    <li>Sign in with Google to link your creator channel with read-only access.</li>
                    <li>Your connection is stored securely and can be disconnected at any time.</li>
                    <li>Upload your own <span className="font-mono">.srt</span> or <span className="font-mono">.vtt</span> subtitle files below for timestamped search.</li>
                  </ul>
                </div>
                <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] space-y-1">
                  <p className="font-semibold text-slate-900 dark:text-white">Tips</p>
                  <ul className="list-disc list-inside space-y-0.5 text-slate-600 dark:text-slate-400">
                    <li>If your session expires, click <strong>Reconnect YouTube</strong> above to refresh access.</li>
                    <li>Allow popups for this site if the Google sign-in window doesn&apos;t open automatically.</li>
                    <li>Export <span className="font-mono">.srt/.vtt</span> captions from YouTube Studio to index them below.</li>
                  </ul>
                </div>
              </div>

              {ytHelper && (
                <div className="p-4 rounded-lg border border-amber-500/40 bg-amber-500/10 text-xs space-y-1.5">
                  <p className="font-semibold text-amber-600 dark:text-amber-300">{ytHelper.error}</p>
                  {isStaff && ytHelper.missingEnvVars && ytHelper.missingEnvVars.length > 0 && (
                    <p className="font-mono text-[11px]">Missing Env Vars: {ytHelper.missingEnvVars.join(', ')}</p>
                  )}
                  {isStaff && ytHelper.callbackUrls && (
                    <div className="font-mono text-[11px] text-slate-600 dark:text-slate-300 space-y-0.5">
                      {ytHelper.callbackUrls.production && (
                        <p>Platform Redirect URI: {ytHelper.callbackUrls.production}</p>
                      )}
                      <p>Dev Redirect URI: {ytHelper.callbackUrls.development}</p>
                    </div>
                  )}
                </div>
              )}

              {ytConn && (
                <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] flex flex-wrap items-center justify-between gap-3 text-xs">
                  <div>
                    <p className="font-semibold text-slate-900 dark:text-white">{ytConn.channelTitle}</p>
                    <p className="font-mono text-[11px] text-slate-500">
                      Channel ID: {ytConn.channelId} · {ytConn.subscriberCount.toLocaleString()} subscribers · {ytConn.videoCount} videos
                    </p>
                  </div>
                  <span className="font-mono text-[11px] text-emerald-500 uppercase">{ytConn.status}</span>
                </div>
              )}

              {/* Search Public YouTube Catalog */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  handleSyncYoutube(ytSearchQuery);
                }}
                className="flex flex-col sm:flex-row gap-2 text-xs"
              >
                <input
                  type="text"
                  value={ytSearchQuery}
                  onChange={(e) => setYtSearchQuery(e.target.value)}
                  placeholder="Search YouTube Data API v3 videos..."
                  className="flex-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2"
                />
                <button
                  type="submit"
                  disabled={ytLoading}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 font-medium"
                >
                  <Search className="w-3.5 h-3.5" />
                  <span>Search YouTube</span>
                </button>
              </form>

              {(ytVideos.length > 0 || ytSearchResults.length > 0) && (
                <div className="space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                    <div className="flex items-center gap-2">
                      <label className="text-slate-500 shrink-0">Target Campaign:</label>
                      <select
                        aria-label="Target campaign for YouTube linking"
                        value={resolvedYtCampaignId || ''}
                        onChange={(e) => setYtLinkCampaignId(e.target.value)}
                        className="flex-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-2.5 py-1.5"
                      >
                        {myManageableCampaigns.length === 0 ? (
                          <option value="">No manageable campaigns</option>
                        ) : (
                          myManageableCampaigns.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.title}
                            </option>
                          ))
                        )}
                      </select>
                    </div>
                    <div className="flex items-center gap-2">
                      <label className="text-slate-500 shrink-0">Target Community:</label>
                      <select
                        aria-label="Target community for YouTube Showcase sharing"
                        value={resolvedYtCommunityId || ''}
                        onChange={(e) => setYtLinkCommunityId(e.target.value)}
                        className="flex-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-2.5 py-1.5"
                      >
                        {myJoinedCommunities.length === 0 ? (
                          <option value="">Join a community first</option>
                        ) : (
                          myJoinedCommunities.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.name}
                            </option>
                          ))
                        )}
                      </select>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
                    {(ytSearchResults.length > 0 ? ytSearchResults : ytVideos).map((v) => {
                      const watchUrl =
                        v.watchUrl ||
                        v.videoUrl ||
                        `https://www.youtube.com/watch?v=${encodeURIComponent(v.videoId)}`;
                      return (
                        <div
                          key={v.videoId}
                          className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] flex flex-col justify-between gap-2.5"
                        >
                          <div>
                            <a
                              href={watchUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="font-semibold text-slate-900 dark:text-white hover:text-blue-500 line-clamp-2"
                            >
                              {v.title}
                            </a>
                            <p className="font-mono text-[11px] text-blue-500 inline-flex items-center gap-1 mt-1">
                              <span>{v.videoId}</span>
                              <ExternalLink className="w-3 h-3" />
                            </p>
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-200 dark:border-slate-800">
                            <button
                              type="button"
                              disabled={linkingMediaId === `yt-clip:${v.videoId}`}
                              onClick={() =>
                                handleSendYoutubeToClipStudio({
                                  videoId: v.videoId,
                                  title: v.title,
                                  channelTitle: 'channelTitle' in v ? v.channelTitle : ytConn?.channelTitle,
                                })
                              }
                              className="px-2 py-1 rounded bg-blue-600 hover:bg-blue-500 text-white text-[11px] font-medium disabled:opacity-50"
                            >
                              {linkingMediaId === `yt-clip:${v.videoId}` ? 'Preparing...' : 'Send to Clip Studio'}
                            </button>
                            <button
                              type="button"
                              disabled={
                                resolvedYtCampaignId <= 0 || linkingMediaId === `yt-camp:${v.videoId}`
                              }
                              onClick={() => handleLinkYoutubeToCampaign(v)}
                              className="px-2 py-1 rounded border border-blue-500/40 text-blue-600 dark:text-blue-400 hover:bg-blue-500/10 text-[11px] font-medium disabled:opacity-40"
                            >
                              {linkingMediaId === `yt-camp:${v.videoId}` ? 'Linking...' : 'Link Campaign'}
                            </button>
                            <button
                              type="button"
                              disabled={
                                resolvedYtCommunityId <= 0 || linkingMediaId === `yt-comm:${v.videoId}`
                              }
                              onClick={() => handleLinkYoutubeToCommunity(v)}
                              className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-medium disabled:opacity-40"
                            >
                              {linkingMediaId === `yt-comm:${v.videoId}` ? 'Sharing...' : 'Share Community'}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {/* SRT / WebVTT Captions Indexer & Timestamped Search */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <form
                onSubmit={handleUploadCaptions}
                className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 space-y-3 text-xs"
              >
                <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                  Upload .SRT / .VTT Captions for Timestamp Search
                </h3>
                <p className="text-slate-500">
                  Index your own subtitle files (.srt or .vtt) for instant timestamped search across your videos.
                </p>
                <input
                  type="text"
                  required
                  value={capVideoUrl}
                  onChange={(e) => setCapVideoUrl(e.target.value)}
                  placeholder="YouTube Video URL or 11-char ID"
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 font-mono"
                />
                <div className="grid grid-cols-3 gap-2">
                  <input
                    type="text"
                    value={capVideoTitle}
                    onChange={(e) => setCapVideoTitle(e.target.value)}
                    placeholder="Video title (optional)"
                    className="col-span-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2"
                  />
                  <input
                    type="text"
                    value={capLang}
                    onChange={(e) => setCapLang(e.target.value)}
                    placeholder="en / ar"
                    className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 font-mono"
                  />
                </div>
                <label className="block rounded-lg border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-center cursor-pointer hover:border-blue-500">
                  <span>Load .srt / .vtt file from computer</span>
                  <input
                    type="file"
                    accept=".srt,.vtt,text/plain"
                    className="hidden"
                    onChange={async (e) => {
                      const f = e.target.files?.[0];
                      if (!f) return;
                      const txt = await f.text();
                      setCapText(txt);
                    }}
                  />
                </label>
                <textarea
                  rows={5}
                  required
                  value={capText}
                  onChange={(e) => setCapText(e.target.value)}
                  placeholder="Paste SRT or WEBVTT caption cues..."
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 font-mono text-[11px]"
                />
                <button
                  type="submit"
                  disabled={capBusy}
                  className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-medium disabled:opacity-50"
                >
                  {capBusy ? 'Indexing...' : 'Index Caption File'}
                </button>
              </form>

              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 space-y-4 text-xs">
                <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                  Search Indexed Transcripts ({transcripts.length} files)
                </h3>
                <form onSubmit={handleSearchCaptions} className="flex gap-2">
                  <input
                    type="text"
                    value={capSearchQuery}
                    onChange={(e) => setCapSearchQuery(e.target.value)}
                    placeholder="Search spoken phrase or topic..."
                    className="flex-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2"
                  />
                  <button type="submit" disabled={capBusy} className="px-4 py-2 rounded-lg bg-blue-600 text-white font-medium">
                    Search Cues
                  </button>
                </form>

                {capMatches.length > 0 && (
                  <div className="space-y-2 max-h-64 overflow-y-auto">
                    {capMatches.map((m, idx) => (
                      <a
                        key={`${m.videoId}-${m.startSec}-${idx}`}
                        href={m.watchUrl || m.youtubeUrl || `https://www.youtube.com/watch?v=${encodeURIComponent(m.videoId)}&t=${m.startSec}s`}
                        target="_blank"
                        rel="noreferrer"
                        className="block p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] hover:border-blue-500/40"
                      >
                        <p className="font-mono text-blue-500">
                          [{m.timecode}] {m.videoTitle} · Jump to {m.startSec}s ↗
                        </p>
                        <p className="text-slate-700 dark:text-slate-200 mt-1">{m.text}</p>
                      </a>
                    ))}
                  </div>
                )}

                {transcripts.length > 0 && (
                  <div className="divide-y divide-slate-200 dark:divide-slate-800 pt-2">
                    {transcripts.map((tr) => (
                      <div key={tr.id} className="py-2 flex items-center justify-between gap-2 font-mono text-[11px]">
                        <span className="text-slate-800 dark:text-slate-200 truncate">{tr.videoTitle}</span>
                        <span className="text-slate-500 shrink-0">
                          {tr.sourceFormat.toUpperCase()} · {tr.cues.length} cues
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {tab === 'clips' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <form
            onSubmit={handleSaveClipProject}
            className="lg:col-span-7 min-w-0 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-display text-base font-semibold flex items-center gap-2">
                <Film className="w-4 h-4 text-blue-500" />
                <span>
                  {editingClipId ? 'Edit Saved Clip Project' : 'Clip Framing Guide & Bilingual SRT Subtitle Studio'}
                </span>
              </h2>
              {editingClipId && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingClipId(null);
                    setClipTitle('');
                    setClipCues(defaultCaptionsForLanguage(clipLang, 'SIDEQUEST Highlight'));
                  }}
                  className="text-xs text-blue-500 hover:underline"
                >
                  New Project
                </button>
              )}
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Preview local recordings you own in your browser, visualize 9:16 / 16:9 / 1:1 framing guides, edit timed bilingual Arabic/English SRT cues, and export <span className="font-mono">.srt</span> subtitle tracks (this studio creates framing guides and SRT files without server-side MP4 video rendering).
            </p>

            <label className="flex items-center justify-between rounded-lg border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17] px-4 py-3 text-xs cursor-pointer hover:border-blue-500">
              <span>{localVideoName || 'Select local rights-cleared MP4 / WebM recording to preview...'}</span>
              <input
                type="file"
                accept="video/*"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  setLocalVideoName(file.name);
                  setLocalVideoUrl(URL.createObjectURL(file));
                }}
                className="hidden"
              />
            </label>

            {localVideoUrl && (
              <video src={localVideoUrl} controls className="w-full max-h-64 rounded-lg bg-black" />
            )}

            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] p-3 flex flex-col sm:flex-row items-center gap-3 text-xs">
              <div
                className={`relative rounded-md border border-blue-500/40 bg-slate-950 flex items-center justify-center p-2 text-center shrink-0 overflow-hidden ${
                  clipCrop.startsWith('9:16')
                    ? 'w-20 aspect-[9/16]'
                    : clipCrop.startsWith('1:1')
                    ? 'w-24 aspect-square'
                    : 'w-40 aspect-video'
                }`}
              >
                <span className="font-mono text-[10px] text-blue-400">
                  {clipCrop.split(' ')[0]}
                </span>
                {clipCues[0]?.text && (
                  <span
                    dir={clipLang.includes('Arabic') ? 'rtl' : 'ltr'}
                    className="absolute bottom-1.5 inset-x-1 px-1.5 py-0.5 rounded bg-black/80 text-[9px] text-white line-clamp-2"
                  >
                    {clipCues[0].text}
                  </span>
                )}
              </div>
              <div className="space-y-1 min-w-0 flex-1">
                <p className="font-semibold text-slate-900 dark:text-white">
                  Framing Safe-Zone &amp; Caption Preview
                </p>
                <p className="font-mono text-[11px] text-slate-500">
                  Aspect: {clipCrop} · Trim Window: {clipStart} → {clipEnd}
                </p>
                <p className="text-[11px] text-slate-500">
                  Subtitle Track: {clipLang} ({clipCues.length} cues)
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input
                type="text"
                required
                value={clipTitle}
                onChange={(e) => setClipTitle(e.target.value)}
                placeholder="Clip title / VOD segment"
                className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-xs"
              />
              <select
                aria-label="Clip framing preset"
                value={clipCrop}
                onChange={(e) => setClipCrop(e.target.value)}
                className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-xs"
              >
                <option>9:16 Vertical Short</option>
                <option>16:9 Highlight Framing</option>
                <option>1:1 Square Feed Clip</option>
              </select>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <input
                type="text"
                value={clipStart}
                onChange={(e) => setClipStart(e.target.value)}
                placeholder="Start (00:00:05)"
                className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-xs font-mono"
              />
              <input
                type="text"
                value={clipEnd}
                onChange={(e) => setClipEnd(e.target.value)}
                placeholder="End (00:00:45)"
                className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-xs font-mono"
              />
              <select
                aria-label="Subtitle language preset"
                value={clipLang}
                onChange={(e) => {
                  const nextLang = e.target.value;
                  setClipLang(nextLang);
                  if (!editingClipId) {
                    setClipCues(defaultCaptionsForLanguage(nextLang, clipTitle));
                  }
                }}
                className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-xs"
              >
                <option>Arabic & English Subtitles</option>
                <option>Arabic RTL Captions Only</option>
                <option>English Captions Only</option>
              </select>
            </div>

            {/* Editable Timed SRT Cues */}
            <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-800">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Subtitle Timeline Cues ({clipCues.length})
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setClipCues((prev) => [
                      ...prev,
                      { start: '00:00:09,000', end: '00:00:13,500', text: 'New caption cue...' },
                    ])
                  }
                  className="text-xs text-blue-500 hover:underline inline-flex items-center gap-1"
                >
                  <Plus className="w-3 h-3" />
                  <span>Add Cue</span>
                </button>
              </div>
              <div className="space-y-2 max-h-56 overflow-y-auto">
                {clipCues.map((cue, idx) => (
                  <div key={idx} className="grid grid-cols-12 gap-1.5 items-center text-xs">
                    <input
                      type="text"
                      value={cue.start}
                      onChange={(e) =>
                        setClipCues((prev) =>
                          prev.map((c, i) => (i === idx ? { ...c, start: e.target.value } : c))
                        )
                      }
                      className="col-span-3 rounded border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-2 py-1.5 font-mono text-[11px]"
                    />
                    <input
                      type="text"
                      value={cue.end}
                      onChange={(e) =>
                        setClipCues((prev) =>
                          prev.map((c, i) => (i === idx ? { ...c, end: e.target.value } : c))
                        )
                      }
                      className="col-span-3 rounded border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-2 py-1.5 font-mono text-[11px]"
                    />
                    <input
                      type="text"
                      value={cue.text}
                      onChange={(e) =>
                        setClipCues((prev) =>
                          prev.map((c, i) => (i === idx ? { ...c, text: e.target.value } : c))
                        )
                      }
                      className="col-span-5 rounded border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-2 py-1.5 text-xs"
                    />
                    <button
                      type="button"
                      onClick={() => setClipCues((prev) => prev.filter((_, i) => i !== idx))}
                      className="col-span-1 text-rose-500 hover:text-rose-400 flex justify-center"
                      aria-label={`Remove subtitle cue ${idx + 1}`}
                      title="Remove cue"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="submit"
                disabled={clipBusy}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium disabled:opacity-50"
              >
                <Save className="w-3.5 h-3.5" />
                <span>{editingClipId ? 'Update Clip Project' : 'Save Clip Project'}</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  downloadSrtContent(
                    formatSrtFromCues(clipCues),
                    clipTitle.trim() || localVideoName || 'sidequest-clip'
                  )
                }
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Export Dynamic .SRT</span>
              </button>
            </div>
          </form>

          {/* Saved Clip Projects in PostgreSQL */}
          <div className="lg:col-span-5 min-w-0 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 space-y-4 h-fit">
            <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
              Saved Clip Projects ({data.clipProjects.length})
            </h3>
            {data.clipProjects.length === 0 ? (
              <p className="text-xs text-slate-500">
                {data.currentUser
                  ? 'No saved clip projects yet. Save a clip on the left to store timestamps and SRT cues in your account.'
                  : 'Sign in to save, edit, and export your Clip Studio projects.'}
              </p>
            ) : (
              <div className="divide-y divide-slate-200 dark:divide-slate-800">
                {data.clipProjects.map((clip) => (
                  <div key={clip.id} className="py-3 space-y-2 text-xs">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="font-semibold text-slate-900 dark:text-white">{clip.title}</p>
                        <p className="text-[11px] font-mono text-slate-500">
                          {clip.aspectRatio} · {clip.startTime} → {clip.endTime} · {clip.captions.length} cues
                        </p>
                        <p className="text-[11px] text-slate-500">{clip.sourceFilename} · {clip.subtitleLang}</p>
                      </div>
                      <select
                        aria-label={`Clip project ${clip.title} status`}
                        value={clip.status}
                        onChange={(e) => handleUpdateClipStatus(clip, e.target.value)}
                        className="rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0F17] px-2 py-1 text-[11px] font-mono"
                      >
                        <option value="draft">draft</option>
                        <option value="ready">ready</option>
                        <option value="exported">exported</option>
                      </select>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => handleLoadClipIntoEditor(clip)}
                        className="px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        Load in Editor
                      </button>
                      <button
                        type="button"
                        onClick={() => downloadSrtContent(formatSrtFromCues(clip.captions), clip.title)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-blue-500/40 text-blue-500"
                      >
                        <Download className="w-3 h-3" />
                        <span>.SRT</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteClip(clip.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-rose-500/40 text-rose-500"
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>Delete</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

const BLENDER_ASSET_ACCEPT = '.blend,.glb,.gltf,.fbx,.obj,.zip,.ydr,.yft,.ytd';
const ASSET_LICENSES = [
  'CC-BY-4.0',
  'CC0-1.0',
  'MIT',
  'Proprietary / FiveM Escrow',
  'Custom / Source-Available',
] as const;
const ASSET_FRAMEWORKS = ['Standalone', 'Qbox', 'QBCore', 'ESX', 'vRP'] as const;

export function WorkspaceStudioView({
  data,
  onRefresh,
  onNavigate,
  onOpenUserProfile,
  activeWorkspace,
  requestedTab,
}: {
  data: BootstrapPayload;
  onRefresh: () => Promise<void>;
  onNavigate?: (nav: NavSection, extraParams?: Record<string, string | null>) => void;
  onOpenUserProfile?: (userId: number) => void;
  activeWorkspace?: WorkspaceId;
  requestedTab?: 'assets' | 'managed' | 'admin' | 'docs' | null;
}) {
  const { apiFetch, openAuthModal, pushToast } = useAuth();
  const [tab, setTab] = useState<'assets' | 'managed' | 'admin' | 'docs'>(() => {
    if (requestedTab) return requestedTab;
    if (typeof window !== 'undefined') {
      const qTab = new URLSearchParams(window.location.search).get('tab');
      if (qTab === 'managed' || qTab === 'admin' || qTab === 'docs') return qTab;
    }
    if (activeWorkspace === 'managed_ops') return 'managed';
    if (activeWorkspace === 'admin') return 'admin';
    return 'assets';
  });

  useEffect(() => {
    const nextTab: 'assets' | 'managed' | 'admin' | 'docs' | null =
      requestedTab ??
      (activeWorkspace === 'managed_ops'
        ? 'managed'
        : activeWorkspace === 'admin'
        ? 'admin'
        : activeWorkspace === 'asset_studio'
        ? 'assets'
        : null);
    if (!nextTab) return;
    const timer = window.setTimeout(() => {
      setTab(nextTab);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [requestedTab, activeWorkspace]);
  const [feedback, setFeedback] = useState<string | null>(null);

  // Asset Studio form
  const [assetName, setAssetName] = useState('');
  const [assetType, setAssetType] = useState('MLO');
  const [assetSoftware, setAssetSoftware] = useState('Blender 4.2 + CodeWalker');
  const [assetDescription, setAssetDescription] = useState('');
  const [assetLicense, setAssetLicense] = useState<string>('Custom / Source-Available');
  const [assetFrameworks, setAssetFrameworks] = useState<string[]>(['Standalone', 'Qbox']);
  const [assetPreviewUrl, setAssetPreviewUrl] = useState('');
  const [assetPoly, setAssetPoly] = useState('42000');
  const [assetSize, setAssetSize] = useState('14');
  const [assetTextures, setAssetTextures] = useState('1024px YTD');
  const [assetLod, setAssetLod] = useState('LOD0-LOD2 configured');
  const [assetCollision, setAssetCollision] = useState('Embedded static YBN');
  const [assetOrgId, setAssetOrgId] = useState<string>('');
  const [newTaskInputs, setNewTaskInputs] = useState<Record<number, string>>({});

  // Rich 3D Asset Ecosystem per-project studio states
  const [editingAssetId, setEditingAssetId] = useState<number | null>(null);
  const [assetEditDrafts, setAssetEditDrafts] = useState<
    Record<
      number,
      {
        description: string;
        license: string;
        previewImageUrl: string;
        fivemFrameworks: string[];
        textureInfo: string;
        lodInfo: string;
        collisionInfo: string;
      }
    >
  >({});
  const [assetUploadFiles, setAssetUploadFiles] = useState<Record<number, File | null>>({});
  const [assetUploadVersions, setAssetUploadVersions] = useState<Record<number, string>>({});
  const [assetUploadNotes, setAssetUploadNotes] = useState<Record<number, string>>({});
  const [uploadingAssetId, setUploadingAssetId] = useState<number | null>(null);
  const [collabHandles, setCollabHandles] = useState<Record<number, string>>({});
  const [collabRoles, setCollabRoles] = useState<
    Record<number, 'viewer' | 'contributor' | 'reviewer' | 'admin'>
  >({});
  const [reviewComments, setReviewComments] = useState<Record<number, string>>({});
  const [assetBusyKey, setAssetBusyKey] = useState<string | null>(null);
  const [failedPreviewIds, setFailedPreviewIds] = useState<Record<number, boolean>>({});
  const [blenderTesting, setBlenderTesting] = useState(false);
  const [blenderTestResult, setBlenderTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [nowMs, setNowMs] = useState<number>(0);

  useEffect(() => {
    const t = window.setTimeout(() => setNowMs(Date.now()), 0);
    return () => window.clearTimeout(t);
  }, [data.blenderSessions]);

  const userOrgs = data.currentUser
    ? data.organizations.filter(
        (org) =>
          org.ownerId === data.currentUser?.id ||
          data.organizationMembers.some(
            (m) => m.organizationId === org.id && m.userId === data.currentUser?.id
          )
      )
    : [];
  const userOrgIds = new Set(userOrgs.map((o) => o.id));
  const isGlobalMod = Boolean(
    data.currentUser?.roles?.some(
      (r) => r === 'SIDEQUEST Moderator' || r === 'SIDEQUEST Administrator'
    )
  );
  const moderatedCommIds = new Set<number>();
  if (data.currentUser) {
    for (const c of data.communities) {
      if (c.ownerId === data.currentUser.id) moderatedCommIds.add(c.id);
    }
    for (const m of data.communityMemberships) {
      if (m.status === 'active' && ['owner', 'admin', 'moderator'].includes(m.role)) {
        moderatedCommIds.add(m.communityId);
      }
    }
  }
  const getAssetCollabRole = (asset: AssetProjectItem): 'owner' | 'platform_staff' | 'admin' | 'reviewer' | 'contributor' | 'viewer' | null => {
    if (!data.currentUser) return null;
    if (asset.ownerId === data.currentUser.id) return 'owner';
    if (isGlobalMod) return 'platform_staff';
    const collab = (data.assetCollaborators || []).find(
      (c) => c.assetProjectId === asset.id && c.userId === data.currentUser?.id
    );
    if (collab) return collab.role;
    if (
      canUserActInOrgClient(
        {
          userId: data.currentUser.id,
          organizations: data.organizations,
          organizationMembers: data.organizationMembers,
        },
        asset.organizationId,
        'manage_assets'
      )
    ) {
      return 'admin';
    }
    return null;
  };
  const canEditAsset = (asset: AssetProjectItem) => {
    const role = getAssetCollabRole(asset);
    return role === 'owner' || role === 'admin' || role === 'contributor' || role === 'platform_staff';
  };
  const canUploadAsset = (asset: AssetProjectItem) => {
    const role = getAssetCollabRole(asset);
    return role === 'owner' || role === 'admin' || role === 'contributor' || role === 'platform_staff';
  };
  const canReviewAsset = (asset: AssetProjectItem) => {
    const role = getAssetCollabRole(asset);
    return role === 'owner' || role === 'admin' || role === 'reviewer' || role === 'platform_staff';
  };
  const canAdminAsset = (asset: AssetProjectItem) => {
    const role = getAssetCollabRole(asset);
    return role === 'owner' || role === 'admin' || role === 'platform_staff';
  };
  const canModerateReport = (rep: { communityId: number | null }) =>
    Boolean(
      data.currentUser &&
        (isGlobalMod || (rep.communityId !== null && moderatedCommIds.has(rep.communityId)))
    );

  const handleCreateAsset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (assetOrgId && Number(assetOrgId) < 0) {
      setFeedback('Sample Mode organizations cannot own live asset projects.');
      return;
    }
    const previewTrim = assetPreviewUrl.trim();
    const res = await apiFetch('/api/integrations/blender', {
      method: 'POST',
      body: JSON.stringify({
        action: 'create_project',
        name: assetName,
        description: assetDescription.trim(),
        assetType,
        softwareUsed: assetSoftware,
        polyCount: Number(assetPoly || 0),
        fileSizeMb: Number(assetSize || 0),
        textureInfo: assetTextures,
        lodInfo: assetLod,
        collisionInfo: assetCollision,
        license: assetLicense,
        compatibility: {
          fivemFrameworks: assetFrameworks.length > 0 ? assetFrameworks : ['Standalone'],
          blenderMinVersion: '4.2',
        },
        previewImages: /^https?:\/\//i.test(previewTrim) ? [previewTrim] : [],
        organizationId: assetOrgId ? Number(assetOrgId) : undefined,
      }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      setFeedback(json.error || 'Sign in to create a 3D Asset Studio project.');
      return;
    }
    setAssetName('');
    setAssetDescription('');
    setAssetPreviewUrl('');
    setAssetOrgId('');
    setFeedback('Created private Draft 3D project. Upload an asset package from Blender or Studio to begin review.');
    pushToast('Created private Draft 3D asset project.', 'success');
    await onRefresh();
  };

  const handleRunAssetQa = async (assetId: number) => {
    if (assetId < 0) {
      setFeedback('Sample Mode asset projects are read-only previews.');
      return;
    }
    setAssetBusyKey(`qa-${assetId}`);
    try {
      const res = await apiFetch('/api/ecosystem', {
        method: 'POST',
        body: JSON.stringify({ action: 'run_asset_qa', assetId }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback(json.error || 'Sign in to run metadata & storage checks.');
        return;
      }
      const msg =
        json.note ||
        'Verified metadata & stored archive integrity. For geometric Mesh/UV checks, run Static QA inside Blender 4.2+.';
      setFeedback(msg);
      pushToast('Metadata & storage integrity check completed.', 'info');
      await onRefresh();
    } finally {
      setAssetBusyKey(null);
    }
  };

  const handleUpdateAsset = async (assetId: number, payload: Record<string, unknown>) => {
    if (assetId < 0) {
      setFeedback('Sample Mode asset projects cannot be modified.');
      return;
    }
    const res = await apiFetch('/api/integrations/blender', {
      method: 'POST',
      body: JSON.stringify({ action: 'update_project', assetProjectId: assetId, ...payload }),
    });
    const json = await res.json().catch(() => ({}));
    if (res.ok) {
      setFeedback('Asset project updated.');
      await onRefresh();
    } else {
      setFeedback(json.error || 'Sign in as an authorized editor to update asset details.');
    }
  };

  const handleUploadAssetFile = async (e: React.FormEvent, asset: AssetProjectItem) => {
    e.preventDefault();
    if (asset.id < 0) {
      setFeedback('Sample Mode projects cannot receive file uploads.');
      return;
    }
    const file = assetUploadFiles[asset.id];
    if (!file) {
      setFeedback('Select a 3D asset file (.blend, .glb, .gltf, .fbx, .obj, .zip, .ydr, .yft, or .ytd) first.');
      return;
    }
    const version = (assetUploadVersions[asset.id] || '').trim() || asset.currentVersion || '1.0.0';
    const notes = (assetUploadNotes[asset.id] || '').trim();
    const formData = new FormData();
    formData.set('assetProjectId', String(asset.id));
    formData.set('version', version);
    if (notes) formData.set('releaseNotes', notes);
    formData.set('file', file);

    setUploadingAssetId(asset.id);
    setFeedback(null);
    try {
      const res = await apiFetch('/api/integrations/blender/upload', {
        method: 'POST',
        body: formData,
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback(json.error || 'Asset upload failed.');
        pushToast(json.error || 'Asset upload failed.', 'error');
        return;
      }
      setAssetUploadFiles((prev) => ({ ...prev, [asset.id]: null }));
      setAssetUploadNotes((prev) => ({ ...prev, [asset.id]: '' }));
      const shaShort = json.version?.sha256 ? ` (SHA-256 ${String(json.version.sha256).slice(0, 12)}...)` : '';
      const okMsg = `Uploaded ${file.name} as Private Draft v${version}${shaShort}.`;
      setFeedback(okMsg);
      pushToast(okMsg, 'success');
      await onRefresh();
    } finally {
      setUploadingAssetId(null);
    }
  };

  const handleSubmitForReview = async (assetId: number) => {
    if (assetId < 0) return;
    setAssetBusyKey(`submit-${assetId}`);
    setFeedback(null);
    try {
      const res = await apiFetch('/api/integrations/blender', {
        method: 'POST',
        body: JSON.stringify({
          action: 'submit_for_review',
          assetProjectId: assetId,
          comment: (reviewComments[assetId] || '').trim() || undefined,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback(json.error || 'Unable to submit asset for review.');
        pushToast(json.error || 'Review submission blocked.', 'error');
        return;
      }
      setReviewComments((prev) => ({ ...prev, [assetId]: '' }));
      setFeedback('Submitted current version for team review.');
      pushToast('Asset submitted for team review.', 'success');
      await onRefresh();
    } finally {
      setAssetBusyKey(null);
    }
  };

  const handleReviewDecision = async (
    assetId: number,
    decision: 'comment' | 'changes_requested' | 'approved'
  ) => {
    if (assetId < 0) return;
    const comment = (reviewComments[assetId] || '').trim();
    if (decision !== 'approved' && !comment) {
      setFeedback('Enter a review note before commenting or requesting changes.');
      return;
    }
    setAssetBusyKey(`rev-${assetId}`);
    try {
      const res = await apiFetch('/api/integrations/blender', {
        method: 'POST',
        body: JSON.stringify({
          action: 'review_asset',
          assetProjectId: assetId,
          decision,
          comment,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback(json.error || 'Could not record review decision.');
        return;
      }
      setReviewComments((prev) => ({ ...prev, [assetId]: '' }));
      setFeedback(`Review recorded: ${decision.replace(/_/g, ' ')}.`);
      pushToast(`Review saved: ${decision.replace(/_/g, ' ')}`, 'success');
      await onRefresh();
    } finally {
      setAssetBusyKey(null);
    }
  };

  const handlePublishState = async (assetId: number, publish: boolean, versionId?: number) => {
    if (assetId < 0) return;
    setAssetBusyKey(`pub-${assetId}`);
    try {
      const res = await apiFetch('/api/integrations/blender', {
        method: 'POST',
        body: JSON.stringify({
          action: publish ? 'publish_asset' : 'unpublish_asset',
          assetProjectId: assetId,
          versionId,
          publishApproved: publish,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback(json.error || 'Could not change public publish status.');
        pushToast(json.error || 'Publish action failed.', 'error');
        return;
      }
      const msg = publish
        ? 'Asset approved & published to Portfolio and 3D Discovery.'
        : 'Asset returned to Private Draft visibility.';
      setFeedback(msg);
      pushToast(msg, 'success');
      await onRefresh();
    } finally {
      setAssetBusyKey(null);
    }
  };

  const handleRestoreAssetVersion = async (assetId: number, versionId: number) => {
    if (assetId < 0 || versionId < 0) return;
    setAssetBusyKey(`restore-${versionId}`);
    try {
      const res = await apiFetch('/api/integrations/blender', {
        method: 'POST',
        body: JSON.stringify({
          action: 'restore_version',
          assetProjectId: assetId,
          versionId,
          reason: 'Restored via 3D Creator Studio',
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback(json.error || 'Could not restore version.');
        return;
      }
      const msg = `Restored version as new Private Draft v${json.version?.version || ''}.`;
      setFeedback(msg);
      pushToast(msg, 'success');
      await onRefresh();
    } finally {
      setAssetBusyKey(null);
    }
  };

  const handleManageCollaborator = async (
    assetId: number,
    operation: 'add' | 'remove',
    targetUserId?: number
  ) => {
    if (assetId < 0) return;
    const handleInput = (collabHandles[assetId] || '').trim();
    const role = collabRoles[assetId] || 'contributor';
    if (operation === 'add' && !handleInput && !targetUserId) {
      setFeedback('Enter a member @handle to invite.');
      return;
    }
    setAssetBusyKey(`collab-${assetId}`);
    try {
      const res = await apiFetch('/api/integrations/blender', {
        method: 'POST',
        body: JSON.stringify({
          action: 'manage_collaborator',
          assetProjectId: assetId,
          operation,
          handle: operation === 'add' ? handleInput : undefined,
          userId: targetUserId,
          role,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback(json.error || 'Could not update project collaborators.');
        return;
      }
      if (operation === 'add') {
        setCollabHandles((prev) => ({ ...prev, [assetId]: '' }));
      }
      setFeedback(
        operation === 'remove'
          ? 'Removed collaborator from asset project.'
          : `Collaborator granted ${role} access.`
      );
      await onRefresh();
    } finally {
      setAssetBusyKey(null);
    }
  };

  const handleReviewModeration = async (reportId: number, status: 'resolved' | 'dismissed') => {
    if (reportId < 0) {
      setFeedback('Sample Mode moderation reports are read-only previews.');
      return;
    }
    const res = await apiFetch('/api/ecosystem', {
      method: 'POST',
      body: JSON.stringify({ action: 'review_moderation_report', reportId, status }),
    });
    const json = await res.json().catch(() => ({}));
    if (res.ok) {
      setFeedback(`Moderation report #${reportId} marked as ${status}.`);
      await onRefresh();
    } else {
      setFeedback(json.error || 'Could not update moderation report.');
    }
  };

  const handleReviewFoundingMember = async (
    foundingMemberId: number,
    status: 'approved' | 'rejected'
  ) => {
    if (foundingMemberId < 0) return;
    const res = await apiFetch('/api/ecosystem', {
      method: 'POST',
      body: JSON.stringify({
        action: 'review_founding_member',
        foundingMemberId,
        status,
      }),
    });
    const json = await res.json().catch(() => ({}));
    if (res.ok) {
      const msg = `Founding application #${foundingMemberId} marked as ${status}.`;
      setFeedback(msg);
      pushToast(msg, 'success');
      await onRefresh();
    } else {
      setFeedback(json.error || 'Could not review Founding Member application.');
    }
  };

  const handleRevokeBlenderSession = async (sessionId: number) => {
    if (sessionId < 0) {
      setFeedback('Sample Mode Blender sessions are read-only previews.');
      return;
    }
    const res = await apiFetch('/api/integrations/blender', {
      method: 'POST',
      body: JSON.stringify({ action: 'revoke_session', sessionId }),
    });
    if (res.ok) {
      setBlenderTestResult(null);
      setFeedback('Blender PKCE session revoked.');
      await onRefresh();
    }
  };

  const handleTestBlenderConnection = async () => {
    if (!data.currentUser) {
      openAuthModal('signin');
      return;
    }
    setBlenderTesting(true);
    setBlenderTestResult(null);
    try {
      const res = await apiFetch('/api/integrations/status', {
        method: 'POST',
        body: JSON.stringify({ key: 'blender_connect', action: 'test' }),
      });
      const json = await res.json().catch(() => ({}));
      const message = json.message || json.error || 'No active Blender PKCE session verified.';
      setBlenderTestResult({ ok: Boolean(res.ok && json.ok), message });
      setFeedback(message);
      await onRefresh();
    } finally {
      setBlenderTesting(false);
    }
  };

  const handleRevokeAllBlenderSessions = async () => {
    if (!data.currentUser) {
      openAuthModal('signin');
      return;
    }
    const res = await apiFetch('/api/integrations/status', {
      method: 'POST',
      body: JSON.stringify({ key: 'blender_connect', action: 'disconnect' }),
    });
    if (res.ok) {
      setBlenderTestResult(null);
      setFeedback('All active Blender PKCE sessions revoked.');
      await onRefresh();
    }
  };



  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
          Specialized Workspaces — 3D Studio, Managed Ops & Network Docs
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
          Asset QA for MLO/Map creators, multi-tenant managed hosting operations, audit logs, moderation queue, and full API/privacy documentation.
        </p>
      </div>

      {feedback && (
        <div className="px-4 py-2.5 rounded-lg border border-blue-500/30 bg-blue-500/10 text-xs text-blue-500 dark:text-blue-400 flex flex-wrap items-center justify-between gap-2">
          <span>{feedback}</span>
          {!data.currentUser && (
            <button
              type="button"
              onClick={() => openAuthModal('signin')}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-blue-600 text-white font-medium"
            >
              <LogIn className="w-3 h-3" />
              <span>Sign In / Register</span>
            </button>
          )}
        </div>
      )}

      <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-200/70 dark:bg-[#111827] border border-slate-200 dark:border-slate-800 w-fit max-w-full overflow-x-auto">
        {(
          [
            { id: 'assets', label: '3D Creator Studio & Map QA', icon: Box },
            { id: 'managed', label: 'Managed FiveM Ops', icon: Building2 },
            { id: 'admin', label: 'Moderation, Audit & Event Bus', icon: Shield },
            { id: 'docs', label: 'API, Backup & Privacy Docs', icon: BookOpen },
          ] as const
        ).map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap ${
                tab === t.id
                  ? 'bg-white dark:bg-blue-600 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      {/* TAB: 3D CREATOR STUDIO */}
      {tab === 'assets' && (
        <div className="space-y-6">
        <BuildStoryKitPanel pushToast={pushToast} />
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <form
            onSubmit={handleCreateAsset}
            className="lg:col-span-4 min-w-0 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-3 h-fit"
          >
            <div>
              <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                New 3D / MLO Project
              </h2>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Created as a <strong>Private Draft</strong> (Free). Upload files from Blender 4.2+ or Studio, complete review, and approve to publish.
              </p>
            </div>
            <input
              type="text"
              required
              value={assetName}
              onChange={(e) => setAssetName(e.target.value)}
              placeholder="Project name (e.g. Vinewood Police Annex)"
              className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-xs"
            />
            <textarea
              rows={2}
              value={assetDescription}
              onChange={(e) => setAssetDescription(e.target.value)}
              placeholder="Description, interior/map placement notes, textures..."
              className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-xs"
            />
            <div className="grid grid-cols-2 gap-2">
              <select
                aria-label="Asset project type"
                value={assetType}
                onChange={(e) => setAssetType(e.target.value)}
                className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-2.5 py-2 text-xs"
              >
                <option value="MLO">MLO Interior</option>
                <option value="Map">Map / YMAP</option>
                <option value="Prop">Prop / YDR</option>
                <option value="Vehicle">Vehicle Asset</option>
                <option value="Texture">Texture Pack</option>
                <option value="3D Model">3D Model</option>
              </select>
              <select
                aria-label="Asset license"
                value={assetLicense}
                onChange={(e) => setAssetLicense(e.target.value)}
                className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-2.5 py-2 text-xs"
              >
                {ASSET_LICENSES.map((lic) => (
                  <option key={lic} value={lic}>{lic}</option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <span className="text-[11px] text-slate-500 block">FiveM Framework Compatibility</span>
              <div className="flex flex-wrap gap-1.5">
                {ASSET_FRAMEWORKS.map((fw) => {
                  const selected = assetFrameworks.includes(fw);
                  return (
                    <button
                      key={fw}
                      type="button"
                      onClick={() =>
                        setAssetFrameworks((prev) =>
                          selected
                            ? prev.length > 1
                              ? prev.filter((x) => x !== fw)
                              : prev
                            : [...prev, fw]
                        )
                      }
                      className={`px-2 py-1 rounded-md border text-[11px] font-medium whitespace-nowrap ${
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
            <input
              type="text"
              value={assetSoftware}
              onChange={(e) => setAssetSoftware(e.target.value)}
              placeholder="Software pipeline (e.g. Blender 4.2 + CodeWalker)"
              className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-xs"
            />
            <div className="grid grid-cols-2 gap-2">
              <input
                type="number"
                min={0}
                value={assetPoly}
                onChange={(e) => setAssetPoly(e.target.value)}
                placeholder="Polygons"
                className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-xs font-mono tabular-nums"
              />
              <input
                type="number"
                min={0}
                value={assetSize}
                onChange={(e) => setAssetSize(e.target.value)}
                placeholder="Est. Size (MB)"
                className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-xs font-mono tabular-nums"
              />
            </div>
            <input
              type="text"
              value={assetTextures}
              onChange={(e) => setAssetTextures(e.target.value)}
              placeholder="Texture budget (e.g. 1024px YTD)"
              className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-xs"
            />
            <input
              type="text"
              value={assetLod}
              onChange={(e) => setAssetLod(e.target.value)}
              placeholder="LOD config"
              className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-xs"
            />
            <input
              type="text"
              value={assetCollision}
              onChange={(e) => setAssetCollision(e.target.value)}
              placeholder="Collision YBN details"
              className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-xs"
            />
            <input
              type="url"
              value={assetPreviewUrl}
              onChange={(e) => setAssetPreviewUrl(e.target.value)}
              placeholder="Optional preview screenshot URL (https://...)"
              className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-xs font-mono"
            />
            {userOrgs.length > 0 && (
              <select
                aria-label="Asset project studio organization"
                value={assetOrgId}
                onChange={(e) => setAssetOrgId(e.target.value)}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-xs"
              >
                <option value="">Personal Studio (Solo)</option>
                {userOrgs.map((org) => (
                  <option key={org.id} value={org.id}>Team Org: {org.name}</option>
                ))}
              </select>
            )}
            <button type="submit" className="w-full py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium whitespace-nowrap">
              Create Private Draft Project
            </button>
          </form>

          <div className="lg:col-span-8 min-w-0 space-y-5">
            {data.assetProjects.length === 0 ? (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-8 text-center space-y-2">
                <Box className="w-8 h-8 text-blue-500 mx-auto" />
                <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                  No 3D / MLO Asset Projects Yet
                </h3>
                <p className="text-xs text-slate-500 max-w-md mx-auto">
                  Register a 3D MLO, YMAP, prop, vehicle, or texture pack on the left, or create and inspect assets directly from Blender 4.2+.
                </p>
              </div>
            ) : (
              data.assetProjects.map((asset) => {
                const tasks = asset.tasks || [];
                const projectVersions = (data.blenderAssetVersions || []).filter(
                  (v) => v.assetProjectId === asset.id
                );
                const projectCollabs = (data.assetCollaborators || []).filter(
                  (c) => c.assetProjectId === asset.id
                );
                const projectReviews = (data.assetReviews || []).filter(
                  (r) => r.assetProjectId === asset.id
                );
                const projectIssues = data.issues.filter((iss) => iss.assetProjectId === asset.id);
                const ownerUser = data.users.find((u) => u.id === asset.ownerId);
                const previewUrl = (asset.previewImages || []).find((u) => /^https?:\/\//i.test(u));
                const isPublicPublished =
                  asset.visibility === 'public' &&
                  (asset.reviewStatus === 'published' || asset.status === 'published');
                const reviewLabel = isPublicPublished
                  ? 'Public · Published'
                  : (asset.reviewStatus || asset.status).replace(/_/g, ' ');
                const qaReport = asset.lastQaReport || null;
                const qaOriginLabel =
                  asset.qaSource === 'blender_bpy'
                    ? 'Blender 4.2+ bmesh QA'
                    : asset.qaSource === 'metadata_check'
                    ? 'Metadata & Storage Check Only'
                    : 'Not Inspected';

                const editDraft = assetEditDrafts[asset.id] || {
                  description: asset.description || '',
                  license: asset.license || 'Custom / Source-Available',
                  previewImageUrl: previewUrl || '',
                  fivemFrameworks: asset.compatibility?.fivemFrameworks || ['Standalone'],
                  textureInfo: asset.textureInfo || '',
                  lodInfo: asset.lodInfo || '',
                  collisionInfo: asset.collisionInfo || '',
                };

                return (
                <div key={asset.id} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-4">
                  {/* Project Header */}
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                    <div className="flex items-start gap-3.5 min-w-0">
                      <div className="w-20 h-20 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-900 overflow-hidden flex items-center justify-center shrink-0">
                        {previewUrl && !failedPreviewIds[asset.id] ? (
                          /* eslint-disable-next-line @next/next/no-img-element */
                          <img
                            src={previewUrl}
                            alt={`${asset.name} preview`}
                            referrerPolicy="no-referrer"
                            onError={() =>
                              setFailedPreviewIds((prev) => ({ ...prev, [asset.id]: true }))
                            }
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <Box className="w-6 h-6 text-blue-500/80" />
                        )}
                      </div>
                      <div className="min-w-0 space-y-1">
                        <p className="text-xs font-mono text-blue-500 truncate tabular-nums">
                          {asset.assetType} · v{asset.currentVersion} · {asset.fileSizeMb} MB ·{' '}
                          {asset.polyCount.toLocaleString()} polys · {asset.downloadCount || 0} downloads
                        </p>
                        <h3 className="text-base font-semibold text-slate-900 dark:text-white truncate">
                          {asset.name}
                        </h3>
                        <p className="text-xs text-slate-500 truncate">
                          By {ownerUser?.displayName || 'Artist'} ·{' '}
                          {(asset.compatibility?.fivemFrameworks || ['Standalone']).join(' / ')} ·{' '}
                          {asset.license || 'Custom'} · Free
                        </p>
                        <p className="text-[11px] font-mono text-slate-500">
                          Stage:{' '}
                          <span className={isPublicPublished ? 'text-emerald-500' : 'text-amber-500'}>
                            {reviewLabel}
                          </span>{' '}
                          · QA Source: {qaOriginLabel}
                        </p>
                      </div>
                    </div>
                    {canEditAsset(asset) && (
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            if (editingAssetId === asset.id) {
                              setEditingAssetId(null);
                            } else {
                              setAssetEditDrafts((prev) => ({ ...prev, [asset.id]: editDraft }));
                              setEditingAssetId(asset.id);
                            }
                          }}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium whitespace-nowrap"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                          <span>Edit Details</span>
                        </button>
                        <button
                          type="button"
                          disabled={assetBusyKey === `qa-${asset.id}`}
                          onClick={() => handleRunAssetQa(asset.id)}
                          className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-medium whitespace-nowrap"
                        >
                          {assetBusyKey === `qa-${asset.id}` ? 'Checking...' : 'Verify Metadata & Storage'}
                        </button>
                      </div>
                    )}
                  </div>

                  {asset.description && (
                    <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                      {asset.description}
                    </p>
                  )}

                  {/* Inline Metadata Editor */}
                  {editingAssetId === asset.id && canEditAsset(asset) && (
                    <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] space-y-2.5 text-xs">
                      <p className="font-semibold text-slate-900 dark:text-white">
                        Edit 3D Project Portfolio &amp; Compatibility Details
                      </p>
                      <textarea
                        rows={2}
                        value={editDraft.description}
                        onChange={(e) =>
                          setAssetEditDrafts((prev) => ({
                            ...prev,
                            [asset.id]: { ...editDraft, description: e.target.value },
                          }))
                        }
                        placeholder="Describe interiors, shaders, MLO portals, or installation details..."
                        className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] px-3 py-1.5"
                      />
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <select
                          aria-label={`License for ${asset.name}`}
                          value={editDraft.license}
                          onChange={(e) =>
                            setAssetEditDrafts((prev) => ({
                              ...prev,
                              [asset.id]: { ...editDraft, license: e.target.value },
                            }))
                          }
                          className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] px-2.5 py-1.5"
                        >
                          {ASSET_LICENSES.map((lic) => (
                            <option key={lic} value={lic}>{lic}</option>
                          ))}
                        </select>
                        <input
                          type="url"
                          value={editDraft.previewImageUrl}
                          onChange={(e) =>
                            setAssetEditDrafts((prev) => ({
                              ...prev,
                              [asset.id]: { ...editDraft, previewImageUrl: e.target.value },
                            }))
                          }
                          placeholder="Preview image URL (https://...)"
                          className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] px-2.5 py-1.5 font-mono"
                        />
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        <input
                          type="text"
                          value={editDraft.textureInfo}
                          onChange={(e) =>
                            setAssetEditDrafts((prev) => ({
                              ...prev,
                              [asset.id]: { ...editDraft, textureInfo: e.target.value },
                            }))
                          }
                          placeholder="Texture budget"
                          className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] px-2.5 py-1.5"
                        />
                        <input
                          type="text"
                          value={editDraft.lodInfo}
                          onChange={(e) =>
                            setAssetEditDrafts((prev) => ({
                              ...prev,
                              [asset.id]: { ...editDraft, lodInfo: e.target.value },
                            }))
                          }
                          placeholder="LOD details"
                          className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] px-2.5 py-1.5"
                        />
                        <input
                          type="text"
                          value={editDraft.collisionInfo}
                          onChange={(e) =>
                            setAssetEditDrafts((prev) => ({
                              ...prev,
                              [asset.id]: { ...editDraft, collisionInfo: e.target.value },
                            }))
                          }
                          placeholder="Collision details"
                          className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] px-2.5 py-1.5"
                        />
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-slate-500 me-1">Compatibility:</span>
                        {ASSET_FRAMEWORKS.map((fw) => {
                          const active = editDraft.fivemFrameworks.includes(fw);
                          return (
                            <button
                              key={fw}
                              type="button"
                              onClick={() => {
                                const next = active
                                  ? editDraft.fivemFrameworks.length > 1
                                    ? editDraft.fivemFrameworks.filter((x) => x !== fw)
                                    : editDraft.fivemFrameworks
                                  : [...editDraft.fivemFrameworks, fw];
                                setAssetEditDrafts((prev) => ({
                                  ...prev,
                                  [asset.id]: { ...editDraft, fivemFrameworks: next },
                                }));
                              }}
                              className={`px-2 py-0.5 rounded border text-[11px] ${
                                active
                                  ? 'border-blue-500 bg-blue-600/15 text-blue-600 dark:text-blue-400'
                                  : 'border-slate-200 dark:border-slate-700 text-slate-500'
                              }`}
                            >
                              {fw}
                            </button>
                          );
                        })}
                      </div>
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setEditingAssetId(null)}
                          className="px-3 py-1 rounded border border-slate-200 dark:border-slate-700"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            await handleUpdateAsset(asset.id, {
                              description: editDraft.description,
                              license: editDraft.license,
                              textureInfo: editDraft.textureInfo,
                              lodInfo: editDraft.lodInfo,
                              collisionInfo: editDraft.collisionInfo,
                              compatibility: {
                                fivemFrameworks: editDraft.fivemFrameworks,
                                blenderMinVersion: '4.2',
                              },
                              previewImages: /^https?:\/\//i.test(editDraft.previewImageUrl.trim())
                                ? [editDraft.previewImageUrl.trim()]
                                : [],
                            });
                            setEditingAssetId(null);
                          }}
                          className="px-3 py-1 rounded bg-blue-600 text-white font-medium"
                        >
                          Save Details
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Honest Asset QA Report & Explicit Matrix */}
                  <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2.5 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-slate-700 dark:text-slate-200">
                        Asset QA &amp; Verification Status ({qaOriginLabel})
                      </span>
                      {qaReport?.checkedAt && (
                        <span className="font-mono text-[11px] text-slate-500">
                          Checked {new Date(qaReport.checkedAt).toLocaleString()}
                        </span>
                      )}
                    </div>

                    {qaReport && (
                      <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] space-y-1.5 text-[11px]">
                        {qaReport.errors.length > 0 && (
                          <div className="text-rose-500 space-y-0.5">
                            <p className="font-semibold">Errors ({qaReport.errors.length})</p>
                            {qaReport.errors.map((errText, idx) => (
                              <p key={idx}>· {errText}</p>
                            ))}
                          </div>
                        )}
                        {qaReport.warnings.length > 0 && (
                          <div className="text-amber-500 space-y-0.5">
                            <p className="font-semibold">Warnings ({qaReport.warnings.length})</p>
                            {qaReport.warnings.map((warnText, idx) => (
                              <p key={idx}>· {warnText}</p>
                            ))}
                          </div>
                        )}
                        {qaReport.passedChecks.length > 0 && (
                          <div className="text-emerald-600 dark:text-emerald-400 space-y-0.5">
                            <p className="font-semibold">Passed Checks ({qaReport.passedChecks.length})</p>
                            {qaReport.passedChecks.map((okText, idx) => (
                              <p key={idx}>· {okText}</p>
                            ))}
                          </div>
                        )}
                        {qaReport.fixes.length > 0 && (
                          <div className="text-slate-600 dark:text-slate-300 space-y-0.5 pt-1 border-t border-slate-200 dark:border-slate-800">
                            <p className="font-semibold">Recommended Fixes</p>
                            {qaReport.fixes.map((fixText, idx) => (
                              <p key={idx}>· {fixText}</p>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      {Object.entries(asset.qaChecklist).map(([key, val]) => (
                        <div key={key} className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800">
                          <p className="text-[11px] text-slate-500 truncate">{key}</p>
                          <p className="mt-1 font-mono flex items-center gap-1">
                            {val === 'checked_passed' || val === 'passed' ? (
                              <>
                                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                                <span className="text-emerald-500">Passed</span>
                              </>
                            ) : val === 'checked_warning' || val === 'warning' ? (
                              <>
                                <AlertTriangle className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                                <span className="text-amber-500">Warning</span>
                              </>
                            ) : val === 'failed' ? (
                              <>
                                <AlertTriangle className="w-3.5 h-3.5 text-rose-500 shrink-0" />
                                <span className="text-rose-500">Failed</span>
                              </>
                            ) : (
                              <>
                                <HelpCircle className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                                <span className="text-slate-400">Not Checked</span>
                              </>
                            )}
                          </p>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Asset Storage Upload & Version History */}
                  <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-3 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-slate-700 dark:text-slate-200">
                        Asset Package Versions ({projectVersions.length})
                      </span>
                      <span className="font-mono text-[11px] text-slate-500">
                        Formats: .blend .glb .gltf .fbx .obj .zip .ydr .yft .ytd (max 100 MB)
                      </span>
                    </div>

                    {canUploadAsset(asset) && asset.id > 0 && (
                      <form
                        onSubmit={(e) => handleUploadAssetFile(e, asset)}
                        className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] space-y-2"
                      >
                        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
                          <input
                            type="text"
                            value={assetUploadVersions[asset.id] ?? ''}
                            onChange={(e) =>
                              setAssetUploadVersions((prev) => ({ ...prev, [asset.id]: e.target.value }))
                            }
                            placeholder={`Version (e.g. ${asset.currentVersion})`}
                            className="sm:col-span-3 rounded border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] px-2.5 py-1.5 font-mono"
                          />
                          <input
                            type="text"
                            value={assetUploadNotes[asset.id] ?? ''}
                            onChange={(e) =>
                              setAssetUploadNotes((prev) => ({ ...prev, [asset.id]: e.target.value }))
                            }
                            placeholder="Changelog for this version..."
                            className="sm:col-span-5 rounded border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] px-2.5 py-1.5"
                          />
                          <label className="sm:col-span-4 inline-flex items-center justify-center gap-1.5 rounded border border-dashed border-slate-300 dark:border-slate-700 px-2.5 py-1.5 cursor-pointer hover:border-blue-500 truncate">
                            <Upload className="w-3.5 h-3.5 text-blue-500 shrink-0" />
                            <span className="truncate">
                              {assetUploadFiles[asset.id]?.name || 'Choose 3D file...'}
                            </span>
                            <input
                              type="file"
                              accept={BLENDER_ASSET_ACCEPT}
                              onChange={(e) =>
                                setAssetUploadFiles((prev) => ({
                                  ...prev,
                                  [asset.id]: e.target.files?.[0] || null,
                                }))
                              }
                              className="hidden"
                            />
                          </label>
                        </div>
                        <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500">
                          <span>Uploads stay Private Draft with SHA-256 verification until reviewed and approved.</span>
                          <button
                            type="submit"
                            disabled={uploadingAssetId === asset.id || !assetUploadFiles[asset.id]}
                            className="px-3 py-1 rounded bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white font-medium whitespace-nowrap shrink-0"
                          >
                            {uploadingAssetId === asset.id ? 'Uploading & Hashing...' : 'Upload Version'}
                          </button>
                        </div>
                      </form>
                    )}

                    {projectVersions.length === 0 ? (
                      <p className="text-slate-500">
                        No verified files uploaded yet. Upload from Blender 4.2+ or above to unlock Review and Public publishing.
                      </p>
                    ) : (
                      <div className="divide-y divide-slate-200 dark:divide-slate-800 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17]">
                        {projectVersions.map((ver) => {
                          const isVerPublic = ver.visibility === 'public' && ver.publishApproved;
                          return (
                            <div
                              key={ver.id}
                              className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                            >
                              <div className="min-w-0 space-y-0.5">
                                <p className="font-mono font-semibold text-slate-900 dark:text-white truncate">
                                  {ver.fileName} · v{ver.version}
                                  {ver.isCurrent ? ' (Current)' : ''}
                                </p>
                                <p className="font-mono text-[11px] text-slate-500 tabular-nums">
                                  {(ver.fileSizeBytes / 1024).toFixed(1)} KB · SHA-256 {ver.sha256.slice(0, 12)}... ·{' '}
                                  <span className={isVerPublic ? 'text-emerald-500' : 'text-amber-500'}>
                                    {isVerPublic ? 'Public Approved' : (ver.reviewStatus || 'draft').replace(/_/g, ' ')}
                                  </span>{' '}
                                  · {ver.downloadCount} downloads
                                  {ver.restoredFromVersionId ? ` · Restored from #${ver.restoredFromVersionId}` : ''}
                                </p>
                                {ver.releaseNotes && (
                                  <p className="text-slate-600 dark:text-slate-300">{ver.releaseNotes}</p>
                                )}
                              </div>
                              <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                                {ver.id > 0 && (
                                  <a
                                    href={`/api/integrations/blender/download/${ver.id}`}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
                                  >
                                    <Download className="w-3 h-3" />
                                    <span>Download</span>
                                  </a>
                                )}
                                {canEditAsset(asset) && !ver.isCurrent && ver.id > 0 && (
                                  <button
                                    type="button"
                                    disabled={assetBusyKey === `restore-${ver.id}`}
                                    onClick={() => handleRestoreAssetVersion(asset.id, ver.id)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
                                  >
                                    <RotateCcw className="w-3 h-3" />
                                    <span>Restore</span>
                                  </button>
                                )}
                                {canReviewAsset(asset) && !isVerPublic && ver.id > 0 && (
                                  <button
                                    type="button"
                                    disabled={assetBusyKey === `pub-${asset.id}`}
                                    onClick={() => handlePublishState(asset.id, true, ver.id)}
                                    className="px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white font-medium whitespace-nowrap"
                                  >
                                    Approve &amp; Publish
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Draft -> Review -> Public Controls & Review Log */}
                  <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2.5 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                        <MessageSquare className="w-3.5 h-3.5 text-blue-500" />
                        <span>Publication Review Cycle ({projectReviews.length})</span>
                      </span>
                      <div className="flex flex-wrap items-center gap-2">
                        {canEditAsset(asset) && !isPublicPublished && projectVersions.length > 0 && (
                          <button
                            type="button"
                            disabled={assetBusyKey === `submit-${asset.id}`}
                            onClick={() => handleSubmitForReview(asset.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-blue-500/40 text-blue-500 hover:bg-blue-500/10 font-medium whitespace-nowrap"
                          >
                            <Unlock className="w-3 h-3" />
                            <span>Submit for Review</span>
                          </button>
                        )}
                        {canReviewAsset(asset) && isPublicPublished && (
                          <button
                            type="button"
                            disabled={assetBusyKey === `pub-${asset.id}`}
                            onClick={() => handlePublishState(asset.id, false)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-amber-500/40 text-amber-500 hover:bg-amber-500/10 font-medium whitespace-nowrap"
                          >
                            <Lock className="w-3 h-3" />
                            <span>Return to Private Draft</span>
                          </button>
                        )}
                      </div>
                    </div>

                    {canReviewAsset(asset) && (
                      <div className="flex flex-col sm:flex-row gap-2">
                        <input
                          type="text"
                          value={reviewComments[asset.id] || ''}
                          onChange={(e) =>
                            setReviewComments((prev) => ({ ...prev, [asset.id]: e.target.value }))
                          }
                          placeholder="Review note, feedback, or requested geometry/UV fix..."
                          className="flex-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-1.5"
                        />
                        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            disabled={assetBusyKey === `rev-${asset.id}`}
                            onClick={() => handleReviewDecision(asset.id, 'comment')}
                            className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                          >
                            Comment
                          </button>
                          <button
                            type="button"
                            disabled={assetBusyKey === `rev-${asset.id}`}
                            onClick={() => handleReviewDecision(asset.id, 'changes_requested')}
                            className="px-2.5 py-1.5 rounded-lg border border-amber-500/40 text-amber-500 hover:bg-amber-500/10 whitespace-nowrap"
                          >
                            Request Changes
                          </button>
                          <button
                            type="button"
                            disabled={assetBusyKey === `rev-${asset.id}`}
                            onClick={() => handleReviewDecision(asset.id, 'approved')}
                            className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-medium whitespace-nowrap"
                          >
                            Approve
                          </button>
                        </div>
                      </div>
                    )}

                    {projectReviews.length > 0 && (
                      <div className="space-y-1 max-h-36 overflow-y-auto">
                        {projectReviews.slice(0, 6).map((rev) => {
                          const author = data.users.find((u) => u.id === rev.authorId);
                          return (
                            <div
                              key={rev.id}
                              className="px-3 py-1.5 rounded bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 text-[11px]"
                            >
                              <span className="truncate">
                                <strong className="text-slate-900 dark:text-white">
                                  {author?.displayName || 'Reviewer'}
                                </strong>{' '}
                                · <span className="font-mono text-blue-500">{rev.decision}</span> · {rev.comment}
                              </span>
                              <span className="font-mono text-slate-400 shrink-0">
                                {new Date(rev.createdAt).toLocaleDateString()}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Team Collaborators Panel */}
                  <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2 text-xs">
                    <p className="font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                      <Users className="w-3.5 h-3.5 text-blue-500" />
                      <span>Project Team &amp; Permissions ({projectCollabs.length + 1})</span>
                    </p>
                    <div className="flex flex-wrap items-center gap-3 text-[11px]">
                      <span className="font-mono text-slate-700 dark:text-slate-300">
                        @{ownerUser?.handle || 'owner'} (owner)
                      </span>
                      {projectCollabs.map((c) => {
                        const cu = data.users.find((u) => u.id === c.userId);
                        return (
                          <span
                            key={c.id}
                            className="inline-flex items-center gap-1.5 font-mono text-slate-600 dark:text-slate-300"
                          >
                            <span>
                              @{cu?.handle || `user${c.userId}`} ({c.role})
                            </span>
                            {canAdminAsset(asset) && (
                              <button
                                type="button"
                                onClick={() => handleManageCollaborator(asset.id, 'remove', c.userId)}
                                className="text-rose-500 hover:underline"
                                title="Remove collaborator"
                              >
                                ×
                              </button>
                            )}
                          </span>
                        );
                      })}
                    </div>
                    {canAdminAsset(asset) && asset.id > 0 && (
                      <div className="flex flex-col sm:flex-row gap-2">
                        <input
                          type="text"
                          value={collabHandles[asset.id] || ''}
                          onChange={(e) =>
                            setCollabHandles((prev) => ({ ...prev, [asset.id]: e.target.value }))
                          }
                          placeholder="Invite team member @handle..."
                          className="flex-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-1.5 font-mono"
                        />
                        <select
                          aria-label={`Collaborator role for ${asset.name}`}
                          value={collabRoles[asset.id] || 'contributor'}
                          onChange={(e) =>
                            setCollabRoles((prev) => ({
                              ...prev,
                              [asset.id]: e.target.value as 'viewer' | 'contributor' | 'reviewer' | 'admin',
                            }))
                          }
                          className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-2.5 py-1.5"
                        >
                          <option value="viewer">Viewer (Inspect &amp; Download)</option>
                          <option value="contributor">Contributor (Edit, QA &amp; Upload)</option>
                          <option value="reviewer">Reviewer (Comment &amp; Approve)</option>
                          <option value="admin">Admin (Full Team Control)</option>
                        </select>
                        <button
                          type="button"
                          disabled={assetBusyKey === `collab-${asset.id}`}
                          onClick={() => handleManageCollaborator(asset.id, 'add')}
                          className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 font-medium whitespace-nowrap shrink-0"
                        >
                          Invite / Update
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Linked FIXLOOP Issues */}
                  <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-slate-500 flex items-center gap-1.5">
                      <Bug className="w-3.5 h-3.5 text-amber-500" />
                      <span>Linked FIXLOOP Issues ({projectIssues.length})</span>
                    </span>
                    <div className="flex flex-wrap items-center gap-3">
                      {projectIssues.slice(0, 3).map((iss) => (
                        <button
                          key={iss.id}
                          type="button"
                          onClick={() => onNavigate?.('fixloop', { issue: iss.referenceCode })}
                          className="font-mono text-blue-500 hover:underline whitespace-nowrap"
                        >
                          {iss.referenceCode} ({iss.status})
                        </button>
                      ))}
                      {onNavigate && (
                        <button
                          type="button"
                          onClick={() => onNavigate('fixloop', { report: '1' })}
                          className="text-blue-600 dark:text-blue-400 hover:underline font-medium whitespace-nowrap"
                        >
                          Report Asset Bug →
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Collaboration Task Checklist */}
                  <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2 text-xs">
                    <p className="font-semibold text-slate-500">Team Collaboration Tasks ({tasks.length})</p>
                    <div className="space-y-1">
                      {tasks.map((tk) => (
                        <label key={tk.id} className={`flex items-center gap-2 ${canEditAsset(asset) ? 'cursor-pointer' : 'cursor-default'}`}>
                          <input
                            type="checkbox"
                            disabled={!canEditAsset(asset)}
                            checked={tk.done}
                            onChange={() => {
                              const next = tasks.map((x) => (x.id === tk.id ? { ...x, done: !x.done } : x));
                              handleUpdateAsset(asset.id, { tasks: next });
                            }}
                          />
                          <span className={tk.done ? 'line-through text-slate-400' : 'text-slate-700 dark:text-slate-200'}>
                            {tk.title}
                          </span>
                        </label>
                      ))}
                    </div>
                    {canEditAsset(asset) && (
                      <div className="flex gap-2">
                        <input
                          type="text"
                          value={newTaskInputs[asset.id] || ''}
                          onChange={(e) => setNewTaskInputs((prev) => ({ ...prev, [asset.id]: e.target.value }))}
                          placeholder="Add asset QA / interior portal task..."
                          className="flex-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-1.5 text-xs"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            const title = (newTaskInputs[asset.id] || '').trim();
                            if (!title) return;
                            const next = [...tasks, { id: `t-${Date.now()}`, title, done: false }];
                            handleUpdateAsset(asset.id, { tasks: next });
                            setNewTaskInputs((prev) => ({ ...prev, [asset.id]: '' }));
                          }}
                          className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs whitespace-nowrap"
                        >
                          Add Task
                        </button>
                      </div>
                    )}
                  </div>
                </div>
                );
              })
            )}

            {/* SIDEQUEST CONNECT — Real Blender 4.2+ Extension Integration */}
            {(() => {
              const allSessions = data.blenderSessions || [];
              const activeSession = allSessions.find(
                (bs) => bs.status === 'active' && nowMs > 0 && new Date(bs.expiresAt).getTime() > nowMs
              );
              const latestSession = allSessions[0] || null;
              const blenderStatusLabel = activeSession
                ? 'Connected'
                : latestSession?.status === 'revoked'
                ? 'Disconnected'
                : 'Not Configured';
              const blenderLastSync = activeSession?.lastSeenAt || activeSession?.createdAt || latestSession?.lastSeenAt || latestSession?.createdAt;

              return (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                    <Box className="w-4 h-4 text-blue-500" />
                    <span>SIDEQUEST CONNECT — Blender 4.2+ Extension</span>
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                    Secure browser sign-in, mesh/UV/texture QA checks inside Blender, and verified draft uploads.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={blenderTesting}
                    onClick={handleTestBlenderConnection}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-blue-500/40 text-blue-500 hover:bg-blue-500/10 text-xs font-medium disabled:opacity-50 whitespace-nowrap"
                  >
                    <Shield className="w-3.5 h-3.5" />
                    <span>{blenderTesting ? 'Checking...' : 'Test Connection'}</span>
                  </button>
                  <a
                    href="/api/integrations/blender/extension-download"
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Download Extension (.zip)</span>
                  </a>
                  {activeSession && (
                    <button
                      type="button"
                      onClick={handleRevokeAllBlenderSessions}
                      className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-rose-500/40 text-rose-500 hover:bg-rose-500/10 text-xs font-medium whitespace-nowrap"
                    >
                      <span>Disconnect All</span>
                    </button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] flex items-center justify-between gap-2">
                  <span className="text-slate-500">Extension Session Status</span>
                  <span className={`font-mono font-semibold uppercase ${activeSession ? 'text-emerald-500' : 'text-amber-500'}`}>
                    {blenderStatusLabel}
                  </span>
                </div>
                <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] flex items-center justify-between gap-2">
                  <span className="text-slate-500">Sign-In Method</span>
                  <span className="font-mono text-slate-700 dark:text-slate-300">Secure Browser OAuth</span>
                </div>
                <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] flex items-center justify-between gap-2">
                  <span className="text-slate-500">Last Active Session</span>
                  <span className="font-mono text-[11px] text-slate-700 dark:text-slate-300 truncate">
                    {blenderLastSync ? new Date(blenderLastSync).toLocaleString() : 'Never'}
                  </span>
                </div>
              </div>

              {blenderTestResult && (
                <div
                  className={`p-3 rounded-lg border text-xs ${
                    blenderTestResult.ok
                      ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-300'
                      : 'border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-300'
                  }`}
                >
                  {blenderTestResult.message}
                </div>
              )}

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 text-xs">
                <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] space-y-1 text-slate-600 dark:text-slate-300">
                  <p className="font-semibold text-slate-900 dark:text-white">Prerequisites, Formats &amp; Blender 4.2+ Install Steps:</p>
                  <p className="text-[11px] font-mono text-blue-600 dark:text-blue-400">
                    Supported Formats (max 100 MB): .blend, .glb, .gltf, .fbx, .obj, .zip, .ydr, .yft, .ytd
                  </p>
                  <ol className="list-decimal list-inside space-y-0.5">
                    <li>Require <strong>Blender 4.2 or newer</strong> (<span className="font-mono">blender_manifest.toml</span>) with loopback (<span className="font-mono">127.0.0.1</span>).</li>
                    <li>Open Blender → <span className="font-mono">Edit → Preferences → Get Extensions → Install from Disk</span> and select <span className="font-mono">sidequest-blender-extension.zip</span>.</li>
                    <li>Open Viewport Sidebar (<span className="font-mono">N</span>) → <span className="font-mono">SIDEQUEST</span> tab → click <strong>Sign In to SIDEQUEST</strong>.</li>
                    <li>Create/select a Project, run <strong>Static QA Check</strong> (mesh, UV &amp; texture inspection), upload (<strong>Private Draft</strong>), and submit for team review above.</li>
                  </ol>
                </div>
                <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] space-y-1 text-slate-600 dark:text-slate-400">
                  <p className="font-semibold text-slate-900 dark:text-white">Security &amp; Troubleshooting</p>
                  <ul className="list-disc list-inside space-y-0.5">
                    <li><strong>Install Fails in Older Blender</strong>: Upgrade to Blender 4.2+ — <span className="font-mono">blender_manifest.toml</span> replaces legacy <span className="font-mono">bl_info</span>.</li>
                    <li><strong>Loopback Timeout</strong>: Permit Blender to bind <span className="font-mono">http://127.0.0.1:&lt;port&gt;/callback</span> briefly during OAuth login.</li>
                    <li><strong>Private by Default</strong>: No uploaded version is public until approved by a reviewer/owner and published via the review cycle.</li>
                  </ul>
                </div>
              </div>

              {/* Active Blender Sessions */}
              <div className="space-y-2 text-xs">
                <p className="font-semibold text-slate-700 dark:text-slate-200">
                  Authorized Blender Sessions ({(data.blenderSessions || []).length})
                </p>
                {(data.blenderSessions || []).length === 0 ? (
                  <p className="text-slate-500">No active Blender sessions linked yet.</p>
                ) : (
                  <div className="divide-y divide-slate-200 dark:divide-slate-800 rounded-lg border border-slate-200 dark:border-slate-800">
                    {(data.blenderSessions || []).map((bs) => (
                      <div key={bs.id} className="p-3 flex flex-wrap items-center justify-between gap-2 font-mono text-[11px]">
                        <span>
                          <strong className="text-slate-900 dark:text-white">{bs.machineLabel}</strong> · Blender {bs.blenderVersion} ·{' '}
                          <span className={bs.status === 'active' ? 'text-emerald-500' : 'text-rose-500'}>{bs.status}</span>
                        </span>
                        {bs.status === 'active' && (
                          <button
                            type="button"
                            onClick={() => handleRevokeBlenderSession(bs.id)}
                            className="text-rose-500 hover:underline"
                          >
                            Revoke
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
              );
            })()}
          </div>
        </div>
        <BlenderStudioExtras />
      </div>
      )}

      {/* TAB: MANAGED FIVEM OPERATIONS & HOSTING */}
      {tab === 'managed' && (
        <ManagedHostingPanel
          data={data}
          onRefresh={onRefresh}
          onNavigate={onNavigate}
          onOpenUserProfile={onOpenUserProfile}
          onFeedback={setFeedback}
        />
      )}

      {/* TAB: MODERATION, AUDIT & TYPED EVENT BUS */}
      {tab === 'admin' && (
        <div className="space-y-6">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-3">
            <h2 className="font-display text-sm font-semibold">
              Moderation Reports Queue ({data.moderationReports.length})
            </h2>
            {data.moderationReports.length === 0 ? (
              <p className="text-xs text-slate-500">No open reports in your moderation scope.</p>
            ) : (
              <div className="divide-y divide-slate-200 dark:divide-slate-800">
                {data.moderationReports.map((rep) => (
                  <div key={rep.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                    <div>
                      <span className="font-mono text-blue-500">#{rep.id} · {rep.targetType} #{rep.targetId} · {rep.status}</span>
                      <p className="text-slate-700 dark:text-slate-300">{rep.reason}</p>
                    </div>
                    {rep.status === 'open' && canModerateReport(rep) && (
                      <div className="flex gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleReviewModeration(rep.id, 'resolved')}
                          className="px-2.5 py-1 rounded border border-emerald-500/40 text-emerald-500"
                        >
                          Resolve
                        </button>
                        <button
                          type="button"
                          onClick={() => handleReviewModeration(rep.id, 'dismissed')}
                          className="px-2.5 py-1 rounded border border-slate-500/40 text-slate-400"
                        >
                          Dismiss
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {isGlobalMod && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-3">
              <h2 className="font-display text-sm font-semibold">
                Founding Program Applications Queue ({(data.foundingMembers ?? []).length})
              </h2>
              {(data.foundingMembers ?? []).length === 0 ? (
                <p className="text-xs text-slate-500">No Founding Member applications yet.</p>
              ) : (
                <div className="divide-y divide-slate-200 dark:divide-slate-800">
                  {(data.foundingMembers ?? []).map((fm) => (
                    <div key={fm.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                      <div className="space-y-0.5 min-w-0">
                        <div className="flex flex-wrap items-center gap-2 font-mono">
                          <span className="font-semibold text-slate-900 dark:text-white">{fm.entityName}</span>
                          <span className="text-blue-500">{fm.programTier}</span>
                          <span
                            className={
                              fm.status === 'approved'
                                ? 'text-emerald-500'
                                : fm.status === 'rejected'
                                ? 'text-rose-500'
                                : 'text-amber-500'
                            }
                          >
                            {fm.status}
                          </span>
                        </div>
                        <p className="text-slate-600 dark:text-slate-300">{fm.summary}</p>
                        {fm.contactHandle && (
                          <p className="font-mono text-[11px] text-slate-500">Contact: {fm.contactHandle}</p>
                        )}
                      </div>
                      {fm.status !== 'approved' && fm.status !== 'rejected' && (
                        <div className="flex gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleReviewFoundingMember(fm.id, 'approved')}
                            className="px-2.5 py-1 rounded border border-emerald-500/40 text-emerald-500 hover:bg-emerald-500/10"
                          >
                            Approve
                          </button>
                          <button
                            type="button"
                            onClick={() => handleReviewFoundingMember(fm.id, 'rejected')}
                            className="px-2.5 py-1 rounded border border-rose-500/40 text-rose-500 hover:bg-rose-500/10"
                          >
                            Decline
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {isGlobalMod && (
            <PlatformAdminPanel
              isAdmin={Boolean(data.currentUser?.roles.includes('SIDEQUEST Administrator'))}
            />
          )}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-3">
              <h2 className="font-display text-sm font-semibold">Typed Platform Event Bus</h2>
              <div className="divide-y divide-slate-200 dark:divide-slate-800 max-h-96 overflow-y-auto">
                {data.recentEvents.length === 0 ? (
                  <p className="text-xs text-slate-500 py-2">No platform events recorded yet.</p>
                ) : (
                  data.recentEvents.map((ev) => (
                    <div key={ev.id} className="py-2.5 flex items-center justify-between text-xs font-mono">
                      <span className="text-blue-500">{ev.eventType}</span>
                      <span className="text-slate-500">{ev.entityType} #{ev.entityId}</span>
                    </div>
                  ))
                )}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-3">
              <h2 className="font-display text-sm font-semibold">Security & RBAC Audit Log</h2>
              <div className="divide-y divide-slate-200 dark:divide-slate-800 max-h-96 overflow-y-auto">
                {data.auditLogs.length === 0 ? (
                  <p className="text-xs text-slate-500">Sign in to view scoped organization audit logs.</p>
                ) : (
                  data.auditLogs.map((al) => (
                    <div key={al.id} className="py-2.5 flex items-center justify-between text-xs font-mono">
                      <span>{al.action}</span>
                      <span className="text-slate-500">{al.targetType} #{al.targetId}</span>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB: API, INTEGRATION, BACKUP & PRIVACY DOCS */}
      {tab === 'docs' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-2.5 text-xs">
            <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
              REST API Documentation
            </h3>
            <ul className="space-y-1.5 font-mono text-slate-600 dark:text-slate-300">
              <li>GET /api/bootstrap — Ecosystem state (privacy-scoped)</li>
              <li>GET /api/me?export=1 — Full user JSON privacy data export</li>
              <li>POST /api/issues — Submit FIXLOOP report (anonymous or Bearer)</li>
              <li>PATCH /api/issues — Lifecycle triage & 6-tier fix verification</li>
              <li>GET /api/servers?downloadResource=id — FiveM /sqreport bundle</li>
              <li>POST /api/resources — Compatibility Lab & Release publishing</li>
              <li>POST /api/social — Posts, reactions, polls, follows, friends, safety</li>
              <li>POST /api/messages — Privacy-enforced 1-to-1 & group messaging</li>
              <li>GET /api/search?q=... — Multi-entity search with signals</li>
            </ul>
          </div>
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-2.5 text-xs text-slate-600 dark:text-slate-300">
            <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
              Privacy, Data Handling & Backup Recovery Plan
            </h3>
            <p>
              <strong>Zero-Trust Data Collection:</strong> SIDEQUEST never collects Rockstar, PlayStation, Xbox, or Discord passwords, raw player IP addresses, or unredacted server logs by default.
            </p>
            <p>
              <strong>Tenant & Moderation Isolation:</strong> Internal server notes, direct messages, and community moderation queues are strictly scoped and never shared in global blacklists.
            </p>
            <p>
              <strong>Backup & Recovery:</strong> Your workspace records and saved projects are backed by automated daily snapshots and safe, versioned recovery procedures.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
