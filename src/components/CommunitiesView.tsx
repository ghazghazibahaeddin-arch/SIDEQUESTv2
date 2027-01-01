'use client';

import React, { useState } from 'react';
import { Users, Calendar, Ticket, Plus, Hash, ShieldAlert, Settings2, Send, RefreshCw, ExternalLink, Copy, Bot } from 'lucide-react';
import type { BootstrapPayload, CommunityItem } from '../types/platform';
import { useAuth } from '../context/AuthContext';
import { canUserActInOrgClient } from '../lib/org-permissions';
import { sanitizeHttpUrl } from '../lib/url-safety';
import { copyTextToClipboard } from '../lib/clipboard';

interface CommunitiesViewProps {
  data: BootstrapPayload;
  onRefresh: () => Promise<void>;
  focusedCommunityId?: number | null;
  onOpenUserProfile?: (userId: number) => void;
}

function CommunitySettingsEditor({
  community,
  isOwner,
  canEdit,
  deleting,
  onSave,
  onDelete,
}: {
  community: CommunityItem;
  isOwner: boolean;
  canEdit: boolean;
  deleting: boolean;
  onSave: (payload: Record<string, unknown>) => Promise<void>;
  onDelete: () => Promise<void>;
}) {
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [name, setName] = useState(community.name);
  const [description, setDescription] = useState(community.description || '');
  const [category, setCategory] = useState(community.category || 'FiveM');
  const [language, setLanguage] = useState(community.language || 'English');
  const [visibility, setVisibility] = useState(community.visibility || 'public');
  const [rulesRaw, setRulesRaw] = useState(community.rules.join('\n'));
  const [channelsRaw, setChannelsRaw] = useState(community.channels.join(', '));
  const [welcomeMessage, setWelcomeMessage] = useState(
    community.onboardingConfig?.welcomeMessage || ''
  );
  const [requireRules, setRequireRules] = useState(
    community.onboardingConfig?.requireRules ?? true
  );
  const [collectLanguages, setCollectLanguages] = useState(
    community.onboardingConfig?.collectLanguages ?? true
  );
  const [applicationUrl, setApplicationUrl] = useState(
    community.onboardingConfig?.applicationUrl || ''
  );

  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        if (!canEdit || saving) return;
        setSaving(true);
        try {
          await onSave({
            communityId: community.id,
            ...(isOwner
              ? {
                  name,
                  description,
                  category,
                  language,
                  visibility,
                }
              : {}),
            rules: rulesRaw.split('\n').map((s) => s.trim()).filter(Boolean),
            channels: channelsRaw.split(',').map((s) => s.trim()).filter(Boolean),
            onboardingConfig: {
              welcomeMessage,
              requireRules,
              collectLanguages,
              applicationUrl,
            },
          });
        } finally {
          setSaving(false);
        }
      }}
      className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-display text-base font-semibold flex items-center gap-2">
          <Settings2 className="w-4 h-4 text-blue-500" />
          <span>Community Settings, Rules &amp; Onboarding — {community.name}</span>
        </h2>
        {!canEdit && (
          <span className="text-[11px] font-mono text-amber-500">
            Read-only — community owner or moderator required
          </span>
        )}
      </div>
      {isOwner && (
        <div className="space-y-3 p-3.5 rounded-lg bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800">
          <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">Owner Identity &amp; Access Controls</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Community name"
              className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] px-3 py-1.5 text-xs"
            />
            <select
              aria-label="Community visibility"
              value={visibility}
              onChange={(e) => setVisibility(e.target.value)}
              className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] px-3 py-1.5 text-xs"
            >
              <option value="public">Public (Instant Join)</option>
              <option value="invite_only">Invite Only (Approval Required)</option>
              <option value="private">Private (Members Only)</option>
            </select>
            <input
              type="text"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              placeholder="Category"
              className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] px-3 py-1.5 text-xs"
            />
            <input
              type="text"
              value={language}
              onChange={(e) => setLanguage(e.target.value)}
              placeholder="Primary Language"
              className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] px-3 py-1.5 text-xs"
            />
          </div>
          <textarea
            rows={2}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Community description..."
            className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] px-3 py-1.5 text-xs"
          />
        </div>
      )}
      <div>
        <label className="block text-xs text-slate-500 mb-1">Channels (comma-separated)</label>
        <input
          type="text"
          disabled={!canEdit}
          value={channelsRaw}
          onChange={(e) => setChannelsRaw(e.target.value)}
          className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-xs font-mono disabled:opacity-50"
        />
      </div>
      <div>
        <label className="block text-xs text-slate-500 mb-1">Community Rules (one per line)</label>
        <textarea
          rows={3}
          disabled={!canEdit}
          value={rulesRaw}
          onChange={(e) => setRulesRaw(e.target.value)}
          className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-xs disabled:opacity-50"
        />
      </div>
      <div className="space-y-2.5 pt-2 border-t border-slate-200 dark:border-slate-800">
        <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">Member Onboarding Configuration</p>
        <input
          type="text"
          disabled={!canEdit}
          value={welcomeMessage}
          onChange={(e) => setWelcomeMessage(e.target.value)}
          placeholder="Welcome prompt shown to joining members..."
          className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-xs disabled:opacity-50"
        />
        <input
          type="url"
          disabled={!canEdit}
          value={applicationUrl}
          onChange={(e) => setApplicationUrl(e.target.value)}
          placeholder="Optional whitelist / application form URL"
          className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-xs disabled:opacity-50"
        />
        <div className="flex flex-wrap gap-4 text-xs text-slate-500">
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input type="checkbox" disabled={!canEdit} checked={requireRules} onChange={(e) => setRequireRules(e.target.checked)} />
            <span>Require rule acknowledgment on join</span>
          </label>
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input type="checkbox" disabled={!canEdit} checked={collectLanguages} onChange={(e) => setCollectLanguages(e.target.checked)} />
            <span>Match Arabic / English language tags</span>
          </label>
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <button
          type="submit"
          disabled={!canEdit || saving}
          className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-medium"
        >
          {saving ? 'Saving...' : 'Save Community Settings'}
        </button>
        {isOwner && (
          confirmDelete ? (
            <div className="inline-flex items-center gap-2">
              <button
                type="button"
                disabled={deleting}
                onClick={onDelete}
                className="px-3 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-medium disabled:opacity-50"
              >
                {deleting ? 'Deleting...' : 'Confirm Delete'}
              </button>
              <button
                type="button"
                onClick={() => setConfirmDelete(false)}
                className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs"
              >
                Cancel
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              className="px-3 py-2 rounded-lg border border-rose-500/40 text-rose-500 hover:bg-rose-500/10 text-xs font-medium"
            >
              Delete Community
            </button>
          )
        )}
      </div>
    </form>
  );
}

export function CommunitiesView({
  data,
  onRefresh,
  focusedCommunityId,
  onOpenUserProfile,
}: CommunitiesViewProps) {
  const { apiFetch, openAuthModal, pushToast } = useAuth();
  const [selectedCommId, setSelectedCommId] = useState<number>(
    focusedCommunityId || data.communities[0]?.id || 0
  );
  const [activeChannel, setActiveChannel] = useState<string>('All');
  const [subTab, setSubTab] = useState<'space' | 'events' | 'tickets' | 'settings_mod' | 'create'>('space');
  const [feedback, setFeedback] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [onboardingCommId, setOnboardingCommId] = useState<number | null>(null);
  const [rulesAccepted, setRulesAccepted] = useState(false);
  const [ticketReplyInputs, setTicketReplyInputs] = useState<Record<number, string>>({});
  const [ticketStaffNoteFlag, setTicketStaffNoteFlag] = useState<Record<number, boolean>>({});

  // Inline community channel post
  const [postContent, setPostContent] = useState('');

  // Create community form
  const [commName, setCommName] = useState('');
  const [commDesc, setCommDesc] = useState('');
  const [commLang, setCommLang] = useState('Arabic');
  const [commCat, setCommCat] = useState('FiveM');
  const [commVisibility, setCommVisibility] = useState<'public' | 'invite_only' | 'private'>('public');
  const [confirmBanUserId, setConfirmBanUserId] = useState<number | null>(null);

  // Discord Community OS & Bot Integration state
  const [discordGuilds, setDiscordGuilds] = useState<
    { id: string; name: string; owner: boolean; canManageGuild?: boolean }[]
  >([]);
  const [selectedDiscordGuildId, setSelectedDiscordGuildId] = useState('');
  const [discordInviteDraft, setDiscordInviteDraft] = useState('');
  const [discordBotInviteUrl, setDiscordBotInviteUrl] = useState<string | null>(null);
  const [discordBotConfigured, setDiscordBotConfigured] = useState<boolean | null>(null);
  const [discordBotChannelId, setDiscordBotChannelId] = useState('');
  const [discordBotMsg, setDiscordBotMsg] = useState('');
  const [discordBusy, setDiscordBusy] = useState(false);

  // Create event form
  const [evCommId, setEvCommId] = useState<string>(String(focusedCommunityId || data.communities[0]?.id || ''));
  const resolvedEvCommId = evCommId || String(data.communities[0]?.id || '');
  const [evTitle, setEvTitle] = useState('');
  const [evType, setEvType] = useState('Community Event');
  const [evStartsAt, setEvStartsAt] = useState('');
  const [evLocation, setEvLocation] = useState('');

  // Create ticket form
  const [tCommId, setTCommId] = useState<string>(String(focusedCommunityId || data.communities[0]?.id || ''));
  const resolvedTCommId = tCommId || String(data.communities[0]?.id || '');
  const [tCat, setTCat] = useState('general');
  const [tPriority, setTPriority] = useState('normal');
  const [tResourceId, setTResourceId] = useState<string>('');
  const [tSubj, setTSubj] = useState('');
  const [tDesc, setTDesc] = useState('');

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
  const userMap = new Map(data.users.map((u) => [u.id, u]));
  const activeComm = data.communities.find((c) => c.id === selectedCommId) || data.communities[0] || null;
  const membershipByCommId = new Map(data.communityMemberships.map((m) => [m.communityId, m]));
  const activeCommMembership = activeComm ? membershipByCommId.get(activeComm.id) : undefined;
  const isActiveCommOwner = Boolean(
    currentUser && activeComm && activeComm.ownerId === currentUser.id
  );
  const canModerateActiveComm = Boolean(
    currentUser &&
      activeComm &&
      (isGlobalMod ||
        isActiveCommOwner ||
        (activeCommMembership &&
          activeCommMembership.status === 'active' &&
          ['owner', 'admin', 'moderator'].includes(activeCommMembership.role)))
  );
  const activeCommMembers = activeComm
    ? (data.communityMembers || []).filter((m) => m.communityId === activeComm.id)
    : [];
  const commPosts = activeComm
    ? data.posts.filter((p) => {
        if (p.communityId !== activeComm.id) return false;
        if (activeChannel !== 'All' && p.channel && p.channel.toLowerCase() !== activeChannel.toLowerCase()) {
          return false;
        }
        return true;
      })
    : [];

  const scopedReports = activeComm
    ? data.moderationReports.filter((r) => r.communityId === activeComm.id)
    : [];

  const handleJoinToggle = async (communityId: number, skipOnboardingPrompt = false) => {
    if (communityId < 0) {
      const msg = 'Sample Mode communities are read-only previews. Exit Sample Mode to create or join live communities.';
      setFeedback(msg);
      pushToast(msg, 'info');
      return;
    }
    if (busyAction === `join:${communityId}`) return;
    const targetComm = data.communities.find((c) => c.id === communityId);
    const membership = membershipByCommId.get(communityId);
    const isAlreadyMember = Boolean(membership);
    if (
      !skipOnboardingPrompt &&
      !isAlreadyMember &&
      targetComm &&
      (targetComm.onboardingConfig?.requireRules ?? true) &&
      targetComm.rules.length > 0
    ) {
      setSelectedCommId(communityId);
      setOnboardingCommId(communityId);
      setRulesAccepted(false);
      return;
    }
    setBusyAction(`join:${communityId}`);
    try {
      const res = await apiFetch('/api/communities', {
        method: 'POST',
        body: JSON.stringify({ action: 'join_toggle', communityId }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback(json.error || 'Please sign in or create an account to join communities.');
        return;
      }
      setOnboardingCommId(null);
      setRulesAccepted(false);
      pushToast(isAlreadyMember ? 'Left community.' : `Joined ${targetComm?.name || 'community'}.`, 'success');
      await onRefresh();
    } finally {
      setBusyAction(null);
    }
  };

  const handlePostToChannel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeComm || !postContent.trim() || busyAction === 'post_channel') return;
    if (activeComm.id < 0) {
      const msg = 'Sample Mode community channels are read-only previews. Exit Sample Mode to post in live channels.';
      setFeedback(msg);
      pushToast(msg, 'info');
      return;
    }
    setBusyAction('post_channel');
    try {
      const ch = activeChannel === 'All' ? activeComm.channels[0] || 'General' : activeChannel;
      const res = await apiFetch('/api/social', {
        method: 'POST',
        body: JSON.stringify({
          action: 'create_post',
          communityId: activeComm.id,
          channel: ch,
          postType: 'discussion',
          content: postContent,
          visibility: 'community',
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback(json.error || 'Please sign in or create an account to post in community channels.');
        return;
      }
      setPostContent('');
      await onRefresh();
    } finally {
      setBusyAction(null);
    }
  };

  const handleCreateCommunity = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busyAction === 'create_community') return;
    setBusyAction('create_community');
    try {
      const res = await apiFetch('/api/communities', {
        method: 'POST',
        body: JSON.stringify({
          action: 'create_community',
          name: commName,
          description: commDesc,
          language: commLang,
          category: commCat,
          visibility: commVisibility,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback(json.error || 'Sign in to create a community.');
        return;
      }
      setCommName('');
      setCommDesc('');
      setSelectedCommId(json.community.id);
      setSubTab('space');
      pushToast(`Community "${json.community.name}" created.`, 'success');
      await onRefresh();
    } finally {
      setBusyAction(null);
    }
  };

  const handleUpdateCommunity = async (payload: Record<string, unknown>) => {
    if (Number(payload.communityId) < 0) {
      const msg = 'Sample Mode communities cannot be modified.';
      setFeedback(msg);
      pushToast(msg, 'info');
      return;
    }
    if (busyAction === 'update_community') return;
    setBusyAction('update_community');
    try {
      const res = await apiFetch('/api/communities', {
        method: 'POST',
        body: JSON.stringify({ action: 'update_community', ...payload }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback(json.error || 'Sign in to save community rules & onboarding.');
        return;
      }
      setFeedback('Community rules, channels, and onboarding settings saved.');
      pushToast('Community settings saved.', 'success');
      await onRefresh();
    } finally {
      setBusyAction(null);
    }
  };

  const handleCreateEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busyAction === 'create_event') return;
    const targetCommId = resolvedEvCommId ? Number(resolvedEvCommId) : activeComm?.id;
    if (!targetCommId || targetCommId < 0) {
      const msg = 'Sample Mode communities cannot host live events. Exit Sample Mode to create a real community event.';
      setFeedback(msg);
      pushToast(msg, 'info');
      return;
    }
    setBusyAction('create_event');
    try {
      const res = await apiFetch('/api/communities', {
        method: 'POST',
        body: JSON.stringify({
          action: 'create_event',
          communityId: targetCommId,
          title: evTitle,
          eventType: evType,
          startsAt: evStartsAt || undefined,
          locationOrLink: evLocation,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback(json.error || 'Sign in to publish community events.');
        return;
      }
      setEvTitle('');
      setEvLocation('');
      setEvStartsAt('');
      pushToast('Community event published.', 'success');
      await onRefresh();
    } finally {
      setBusyAction(null);
    }
  };

  const handleRsvpEvent = async (eventId: number) => {
    if (eventId < 0) {
      const msg = 'Sample Mode events are read-only previews. Exit Sample Mode to RSVP to live events.';
      setFeedback(msg);
      pushToast(msg, 'info');
      return;
    }
    const res = await apiFetch('/api/communities', {
      method: 'POST',
      body: JSON.stringify({ action: 'rsvp_event', eventId }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      setFeedback(json.error || 'Sign in to RSVP to events.');
      return;
    }
    setFeedback('RSVP recorded for event.');
    await onRefresh();
  };

  const handleCreateTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busyAction === 'create_ticket') return;
    const targetCommId = resolvedTCommId ? Number(resolvedTCommId) : activeComm?.id;
    if (targetCommId !== undefined && targetCommId < 0) {
      const msg = 'Sample Mode communities cannot accept support tickets. Exit Sample Mode first.';
      setFeedback(msg);
      pushToast(msg, 'info');
      return;
    }
    setBusyAction('create_ticket');
    try {
      const res = await apiFetch('/api/communities', {
        method: 'POST',
        body: JSON.stringify({
          action: 'create_ticket',
          communityId: targetCommId,
          category: tCat,
          priority: tPriority,
          resourceId:
            (tCat === 'developer_support' || tCat === 'bug_report') && tResourceId
              ? Number(tResourceId)
              : null,
          subject: tSubj,
          description: tDesc,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback(json.error || 'Sign in to open a support ticket.');
        return;
      }
      setTSubj('');
      setTDesc('');
      setTResourceId('');
      pushToast('Support ticket submitted.', 'success');
      await onRefresh();
    } finally {
      setBusyAction(null);
    }
  };

  const handleUpdateTicket = async (ticketId: number, updates: Record<string, unknown>) => {
    if (ticketId < 0) {
      const msg = 'Sample Mode tickets cannot be modified.';
      setFeedback(msg);
      pushToast(msg, 'info');
      return;
    }
    const res = await apiFetch('/api/communities', {
      method: 'POST',
      body: JSON.stringify({ action: 'update_ticket', ticketId, ...updates }),
    });
    const json = await res.json().catch(() => ({}));
    if (res.ok) {
      setFeedback(`Ticket #${ticketId} updated.`);
      await onRefresh();
    } else {
      setFeedback(json.error || 'Sign in as staff/requester to update ticket.');
    }
  };

  const handleReplyTicket = async (ticketId: number) => {
    if (ticketId < 0) {
      const msg = 'Sample Mode tickets are read-only previews.';
      setFeedback(msg);
      pushToast(msg, 'info');
      return;
    }
    const body = (ticketReplyInputs[ticketId] || '').trim();
    if (!body || busyAction === `reply_ticket:${ticketId}`) return;
    setBusyAction(`reply_ticket:${ticketId}`);
    try {
      const res = await apiFetch('/api/communities', {
        method: 'POST',
        body: JSON.stringify({
          action: 'reply_ticket',
          ticketId,
          body,
          isStaffNote: Boolean(ticketStaffNoteFlag[ticketId]),
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback(json.error || 'Sign in to reply to this ticket.');
        return;
      }
      setTicketReplyInputs((prev) => ({ ...prev, [ticketId]: '' }));
      await onRefresh();
    } finally {
      setBusyAction(null);
    }
  };

  const handleReviewScopedReport = async (reportId: number, status: 'resolved' | 'dismissed') => {
    if (reportId < 0) {
      const msg = 'Sample Mode moderation reports are read-only previews.';
      setFeedback(msg);
      pushToast(msg, 'info');
      return;
    }
    if (busyAction === `review:${reportId}`) return;
    setBusyAction(`review:${reportId}`);
    try {
      const res = await apiFetch('/api/ecosystem', {
        method: 'POST',
        body: JSON.stringify({ action: 'review_moderation_report', reportId, status }),
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok) {
        setFeedback(`Report #${reportId} ${status}.`);
        await onRefresh();
      } else {
        setFeedback(json.error || 'Could not update moderation report.');
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleMemberAction = async (
    action: 'approve_member' | 'reject_member' | 'set_member_role' | 'moderate_member',
    userId: number,
    extra: Record<string, unknown> = {}
  ) => {
    if (!activeComm) return;
    if (activeComm.id < 0 || userId < 0) {
      const msg = 'Sample Mode memberships cannot be modified.';
      setFeedback(msg);
      pushToast(msg, 'info');
      return;
    }
    const key = `${action}:${userId}`;
    if (busyAction === key) return;
    setBusyAction(key);
    setFeedback(null);
    try {
      const res = await apiFetch('/api/communities', {
        method: 'POST',
        body: JSON.stringify({ action, communityId: activeComm.id, userId, ...extra }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback(json.error || 'Could not complete member moderation action.');
        return;
      }
      setConfirmBanUserId(null);
      setFeedback(`Updated member action (${action.replace(/_/g, ' ')}).`);
      await onRefresh();
    } finally {
      setBusyAction(null);
    }
  };

  const handleDeleteCommunity = async () => {
    if (!activeComm || busyAction === 'delete_community') return;
    if (activeComm.id < 0) {
      const msg = 'Sample Mode communities cannot be deleted.';
      setFeedback(msg);
      pushToast(msg, 'info');
      return;
    }
    setBusyAction('delete_community');
    setFeedback(null);
    try {
      const res = await apiFetch('/api/communities', {
        method: 'POST',
        body: JSON.stringify({ action: 'delete_community', communityId: activeComm.id }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback(json.error || 'Only the community owner can delete this community.');
        return;
      }
      setSelectedCommId(0);
      setSubTab('space');
      setFeedback(`Deleted community "${activeComm.name}".`);
      await onRefresh();
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white flex items-center gap-2.5">
            <Users className="w-6 h-6 text-blue-500" />
            <span>Communities & Community OS</span>
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            Independent SIDEQUEST social groups with channels, rules, onboarding, events calendar, and community-scoped tickets & moderation.
          </p>
        </div>
        <button
          onClick={() => setSubTab('create')}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium shrink-0"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>Create Community</span>
        </button>
      </div>

      {feedback && (
        <div className="px-4 py-2.5 rounded-lg border border-blue-500/30 bg-blue-500/10 text-xs text-blue-600 dark:text-blue-400 flex flex-wrap items-center justify-between gap-2">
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

      <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-200/70 dark:bg-[#111827] border border-slate-200 dark:border-slate-800 w-fit max-w-full overflow-x-auto">
        {(
          [
            { id: 'space', label: 'Community Spaces' },
            { id: 'events', label: 'Events Calendar' },
            { id: 'tickets', label: 'Ticket System' },
            { id: 'settings_mod', label: 'Rules, Onboarding & Moderation' },
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            onClick={() => setSubTab(t.id)}
            className={`px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap ${
              subTab === t.id
                ? 'bg-white dark:bg-blue-600 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {subTab === 'create' && (
        <form
          onSubmit={handleCreateCommunity}
          className="max-w-xl rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 space-y-4"
        >
          <h2 className="font-display text-base font-semibold">Create Independent SIDEQUEST Community</h2>
          <input
            type="text"
            required
            value={commName}
            onChange={(e) => setCommName(e.target.value)}
            placeholder="Community name (e.g. Qbox Performance Tuning)"
            className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-sm"
          />
          <textarea
            rows={3}
            value={commDesc}
            onChange={(e) => setCommDesc(e.target.value)}
            placeholder="Community purpose and topics..."
            className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-sm"
          />
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <input
              type="text"
              value={commCat}
              onChange={(e) => setCommCat(e.target.value)}
              placeholder="Category"
              className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-xs"
            />
            <select
              aria-label="Community language"
              value={commLang}
              onChange={(e) => setCommLang(e.target.value)}
              className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-xs"
            >
              <option value="Arabic">Arabic</option>
              <option value="English">English</option>
              <option value="Multilingual">Multilingual</option>
            </select>
            <select
              aria-label="Community visibility"
              value={commVisibility}
              onChange={(e) => setCommVisibility(e.target.value as 'public' | 'invite_only' | 'private')}
              className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-xs"
            >
              <option value="public">Public (Open Join)</option>
              <option value="invite_only">Invite Only (Approval Queue)</option>
              <option value="private">Private (Members Only)</option>
            </select>
          </div>
          <button
            type="submit"
            disabled={busyAction === 'create_community'}
            className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-medium"
          >
            {busyAction === 'create_community' ? 'Creating...' : 'Create Community'}
          </button>
        </form>
      )}

      {subTab === 'space' && (
        data.communities.length === 0 ? (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-8 text-center space-y-3">
            <Users className="w-8 h-8 text-blue-500 mx-auto" />
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              No Independent Communities Yet
            </h2>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              Launch a Community OS workspace with scoped channels, custom rules, member onboarding, event calendars, and private support tickets.
            </p>
            <button
              type="button"
              onClick={() => (data.currentUser ? setSubTab('create') : openAuthModal('register'))}
              className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium"
            >
              {data.currentUser ? 'Create First Community' : 'Register as Community Owner'}
            </button>
          </div>
        ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-4 space-y-3">
            {data.communities.map((comm) => {
              const mem = membershipByCommId.get(comm.id);
              const memLabel = mem
                ? mem.status === 'pending'
                  ? 'Pending Approval'
                  : 'Joined'
                : 'Join';
              return (
              <article
                key={comm.id}
                className={`p-4 rounded-xl border transition-colors ${
                  activeComm?.id === comm.id
                    ? 'border-blue-500 bg-blue-600/5 dark:bg-blue-500/10'
                    : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedCommId(comm.id);
                      setActiveChannel('All');
                    }}
                    className="text-start text-sm font-semibold text-slate-900 dark:text-white hover:text-blue-500 focus:outline-none focus:underline"
                  >
                    {comm.name}
                  </button>
                  <span className="text-xs font-mono tabular-nums text-slate-500">
                    {comm.memberCount}
                  </span>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 line-clamp-2">
                  {comm.description}
                </p>
                <div className="mt-3 flex items-center justify-between">
                  <span className="text-[11px] text-slate-500">
                    {comm.category} · {comm.language}
                  </span>
                  <button
                    type="button"
                    disabled={busyAction === `join:${comm.id}`}
                    onClick={() => handleJoinToggle(comm.id)}
                    className={`px-2.5 py-1 rounded-md border text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 ${
                      mem?.status === 'pending'
                        ? 'border-amber-500/40 text-amber-500'
                        : mem
                        ? 'border-emerald-500/40 text-emerald-500'
                        : 'border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    {memLabel}
                  </button>
                </div>
              </article>
              );
            })}
          </div>

          {activeComm && (
            <div className="lg:col-span-8 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 space-y-5">
              <div className="border-b border-slate-200 dark:border-slate-800 pb-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                    {activeComm.name}
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                    {activeComm.description}
                  </p>
                  {(() => {
                    const commOwner = userMap.get(activeComm.ownerId);
                    if (!commOwner) return null;
                    return (
                      <div className="flex flex-wrap items-center gap-2 mt-1.5 text-[11px] font-mono text-slate-500">
                        <span>Owner:</span>
                        <button
                          type="button"
                          onClick={() => onOpenUserProfile?.(commOwner.id)}
                          className="text-slate-700 dark:text-slate-300 hover:text-blue-500 font-semibold"
                        >
                          {commOwner.displayName} (@{commOwner.handle})
                        </button>
                        {commOwner.playerPassPublic && (
                          <a
                            href={`/pass/${commOwner.playerPassSlug}`}
                            target="_blank"
                            rel="noreferrer"
                            className="text-blue-500 hover:underline"
                          >
                            /pass/{commOwner.playerPassSlug}
                          </a>
                        )}
                      </div>
                    );
                  })()}
                </div>
                <div className="text-xs font-mono text-slate-500 shrink-0 flex flex-col sm:items-end gap-1">
                  <span>{activeComm.memberCount} members · {activeComm.channels.length} channels</span>
                  {activeComm.discordConfig?.guildName && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-indigo-500/40 bg-indigo-500/10 text-indigo-400 text-[11px]">
                      <Bot className="w-3 h-3" />
                      <span>Discord: {activeComm.discordConfig.guildName}</span>
                    </span>
                  )}
                </div>
              </div>

              {onboardingCommId === activeComm.id && !membershipByCommId.has(activeComm.id) && (
                <div className="p-4 rounded-xl border border-blue-500/40 bg-blue-500/5 space-y-3 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <p className="font-semibold text-slate-900 dark:text-white">
                      Member Onboarding Check-In — {activeComm.name}
                    </p>
                    <button
                      type="button"
                      onClick={() => setOnboardingCommId(null)}
                      className="text-slate-400 hover:text-slate-900 dark:hover:text-white"
                    >
                      Cancel
                    </button>
                  </div>
                  {activeComm.onboardingConfig?.welcomeMessage && (
                    <p className="text-slate-600 dark:text-slate-300">
                      {activeComm.onboardingConfig.welcomeMessage}
                    </p>
                  )}
                  <ol className="list-decimal list-inside space-y-1 text-slate-600 dark:text-slate-300">
                    {activeComm.rules.map((r, idx) => (
                      <li key={idx}>{r}</li>
                    ))}
                  </ol>
                  <label className="inline-flex items-center gap-2 cursor-pointer font-medium text-slate-800 dark:text-slate-200">
                    <input
                      type="checkbox"
                      checked={rulesAccepted}
                      onChange={(e) => setRulesAccepted(e.target.checked)}
                    />
                    <span>I read and agree to follow {activeComm.name}&apos;s community rules</span>
                  </label>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={!rulesAccepted}
                      onClick={() => handleJoinToggle(activeComm.id, true)}
                      className="px-4 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white font-medium"
                    >
                      Accept Rules &amp; Join
                    </button>
                    {(() => {
                      const safeAppUrl = sanitizeHttpUrl(activeComm.onboardingConfig?.applicationUrl, 300);
                      return safeAppUrl ? (
                        <a
                          href={safeAppUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                        >
                          Application Form
                        </a>
                      ) : null;
                    })()}
                  </div>
                </div>
              )}

              {activeComm.onboardingConfig?.welcomeMessage && onboardingCommId !== activeComm.id && (
                <div className="p-3 rounded-lg bg-blue-500/10 border border-blue-500/20 text-xs text-blue-600 dark:text-blue-300">
                  Onboarding: {activeComm.onboardingConfig.welcomeMessage}
                </div>
              )}

              <div className="flex flex-wrap gap-1.5">
                {['All', ...activeComm.channels].map((ch) => (
                  <button
                    key={ch}
                    onClick={() => setActiveChannel(ch)}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium ${
                      activeChannel === ch
                        ? 'bg-blue-600 text-white'
                        : 'border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    <Hash className="w-3 h-3" />
                    <span>{ch}</span>
                  </button>
                ))}
              </div>

              <form onSubmit={handlePostToChannel} className="flex gap-2">
                <input
                  type="text"
                  value={postContent}
                  onChange={(e) => setPostContent(e.target.value)}
                  placeholder={`Post to #${activeChannel === 'All' ? activeComm.channels[0] || 'General' : activeChannel}...`}
                  className="flex-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-xs"
                />
                <button type="submit" className="px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-medium shrink-0">
                  Post
                </button>
              </form>

              <div className="space-y-3">
                <h3 className="text-xs font-semibold text-slate-500">
                  Posts in #{activeChannel} ({commPosts.length})
                </h3>
                {commPosts.length === 0 ? (
                  <p className="text-xs text-slate-500 py-4">
                    No posts in this community channel yet. Use the box above to start a thread.
                  </p>
                ) : (
                  commPosts.map((p) => {
                    const postAuthor = userMap.get(p.authorId);
                    return (
                      <div key={p.id} className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 text-xs space-y-1">
                        <div className="flex items-center justify-between text-slate-500 font-mono">
                          <div className="flex items-center gap-2">
                            <span>{p.channel ? `#${p.channel}` : p.postType}</span>
                            {postAuthor && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => onOpenUserProfile?.(postAuthor.id)}
                                  className="font-sans font-semibold text-slate-700 dark:text-slate-300 hover:text-blue-500"
                                >
                                  {postAuthor.displayName}
                                </button>
                                {postAuthor.playerPassPublic && (
                                  <a
                                    href={`/pass/${postAuthor.playerPassSlug}`}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="text-blue-500 hover:underline text-[11px]"
                                  >
                                    /pass
                                  </a>
                                )}
                              </>
                            )}
                          </div>
                          <span>{new Date(p.createdAt).toLocaleDateString()}</span>
                        </div>
                        <p className="font-semibold text-slate-900 dark:text-white">{p.title || p.postType}</p>
                        <p className="text-slate-600 dark:text-slate-300">{p.content}</p>
                      </div>
                    );
                  })
                )}
              </div>

              <div className="pt-4 border-t border-slate-200 dark:border-slate-800">
                <h3 className="text-xs font-semibold text-slate-500 mb-2">
                  Community Rules (Scoped Moderation — No Shared Blacklists)
                </h3>
                <ul className="list-disc list-inside text-xs text-slate-600 dark:text-slate-400 space-y-1">
                  {activeComm.rules.map((r, i) => (
                    <li key={i}>{r}</li>
                  ))}
                </ul>
              </div>
            </div>
          )}
        </div>
        )
      )}

      {subTab === 'events' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <form
            onSubmit={handleCreateEvent}
            className="lg:col-span-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-3 h-fit"
          >
            <h2 className="font-display text-sm font-semibold flex items-center gap-2">
              <Calendar className="w-4 h-4 text-blue-500" />
              <span>Publish Community Event</span>
            </h2>
            <select
              aria-label="Community for event"
              value={resolvedEvCommId}
              onChange={(e) => setEvCommId(e.target.value)}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-xs"
            >
              {data.communities.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
            <input
              type="text"
              required
              value={evTitle}
              onChange={(e) => setEvTitle(e.target.value)}
              placeholder="Event title"
              className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-xs"
            />
            <input
              type="text"
              value={evType}
              onChange={(e) => setEvType(e.target.value)}
              placeholder="Event type (AMA, Showcase, Tournament)"
              className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-xs"
            />
            <input
              type="datetime-local"
              value={evStartsAt}
              onChange={(e) => setEvStartsAt(e.target.value)}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-xs font-mono"
            />
            <input
              type="text"
              value={evLocation}
              onChange={(e) => setEvLocation(e.target.value)}
              placeholder="Location or SIDEQUEST link"
              className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-xs"
            />
            <button
              type="submit"
              disabled={busyAction === 'create_event'}
              className="w-full py-2 rounded-lg bg-blue-600 disabled:opacity-50 text-white text-xs font-medium"
            >
              {busyAction === 'create_event' ? 'Publishing...' : 'Publish Event'}
            </button>
          </form>

          <div className="lg:col-span-8 space-y-3">
            {data.events.length === 0 ? (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-8 text-center text-xs text-slate-500">
                No community events scheduled yet. Use the form on the left to publish an event.
              </div>
            ) : (
              data.events.map((ev) => (
                <div key={ev.id} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <p className="text-xs font-mono text-blue-500">
                      {new Date(ev.startsAt).toLocaleString()} · {ev.eventType}
                    </p>
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-white mt-0.5">{ev.title}</h3>
                    <p className="text-xs text-slate-500 mt-0.5">{ev.description || ev.locationOrLink}</p>
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    <span className="text-xs font-mono tabular-nums text-slate-500">
                      {ev.attendeeCount} attending
                    </span>
                    <button
                      type="button"
                      onClick={() => handleRsvpEvent(ev.id)}
                      className="px-3 py-1.5 rounded-lg border border-blue-500/40 text-blue-500 hover:bg-blue-500/10 text-xs font-medium"
                    >
                      RSVP
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {subTab === 'tickets' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <form
            onSubmit={handleCreateTicket}
            className="lg:col-span-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-3 h-fit"
          >
            <h2 className="font-display text-sm font-semibold flex items-center gap-2">
              <Ticket className="w-4 h-4 text-blue-500" />
              <span>Open Community OS Ticket</span>
            </h2>
            <select
              aria-label="Community for ticket"
              value={resolvedTCommId}
              onChange={(e) => setTCommId(e.target.value)}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-xs"
            >
              {data.communities.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
            <div className="grid grid-cols-2 gap-2">
              <select
                aria-label="Ticket category"
                value={tCat}
                onChange={(e) => setTCat(e.target.value)}
                className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-2.5 py-2 text-xs"
              >
                <option value="general">General Support</option>
                <option value="application">Application Ticket</option>
                <option value="bug_report">Bug Report</option>
                <option value="developer_support">Developer Support</option>
                <option value="billing">Purchases & Billing</option>
                <option value="complaint">Complaint</option>
                <option value="appeal">Appeal</option>
                <option value="staff_private">Private Staff Ticket</option>
              </select>
              <select
                aria-label="Ticket priority"
                value={tPriority}
                onChange={(e) => setTPriority(e.target.value)}
                className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-2.5 py-2 text-xs"
              >
                <option value="low">Low</option>
                <option value="normal">Normal</option>
                <option value="high">High</option>
                <option value="urgent">Urgent</option>
              </select>
            </div>
            {(tCat === 'developer_support' || tCat === 'bug_report') && data.resources.length > 0 && (
              <select
                aria-label="Target FiveM resource (optional)"
                value={tResourceId}
                onChange={(e) => setTResourceId(e.target.value)}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-xs font-mono"
              >
                <option value="">Optional: Link specific resource...</option>
                {data.resources.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name} (v{r.currentVersion})
                  </option>
                ))}
              </select>
            )}
            <input
              type="text"
              required
              value={tSubj}
              onChange={(e) => setTSubj(e.target.value)}
              placeholder="Ticket subject"
              className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-xs"
            />
            <textarea
              required
              rows={3}
              value={tDesc}
              onChange={(e) => setTDesc(e.target.value)}
              placeholder="Details..."
              className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-xs"
            />
            <button
              type="submit"
              disabled={busyAction === 'create_ticket'}
              className="w-full py-2 rounded-lg bg-blue-600 disabled:opacity-50 text-white text-xs font-medium"
            >
              {busyAction === 'create_ticket' ? 'Submitting...' : 'Submit Ticket'}
            </button>
          </form>

          <div className="lg:col-span-8 space-y-3">
            {data.tickets.length === 0 ? (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-8 text-center text-xs text-slate-500">
                No support tickets submitted yet.
              </div>
            ) : (
              data.tickets.map((t) => {
                const replies = (data.ticketReplies || []).filter((r) => r.ticketId === t.id);
                const ticketComm = t.communityId ? data.communities.find((c) => c.id === t.communityId) : null;
                const ticketCommMembership = t.communityId ? membershipByCommId.get(t.communityId) : undefined;
                const isTicketCommMod = Boolean(
                  ticketCommMembership &&
                    ticketCommMembership.status === 'active' &&
                    ['owner', 'admin', 'moderator'].includes(ticketCommMembership.role)
                );
                const isTicketServerStaff = Boolean(t.serverId !== null && managedServerIds.has(t.serverId));
                const isTicketStaff = Boolean(
                  currentUser &&
                    (isGlobalMod ||
                      ticketComm?.ownerId === currentUser.id ||
                      isTicketCommMod ||
                      isTicketServerStaff ||
                      t.assignedToId === currentUser.id)
                );
                const isRequester = Boolean(currentUser && t.requesterId === currentUser.id);
                return (
                  <div key={t.id} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono">
                      <span className="text-blue-500">
                        #{t.id} · {t.category}
                        {t.resourceId
                          ? ` · ${data.resources.find((r) => r.id === t.resourceId)?.name || `Resource #${t.resourceId}`}`
                          : ''}
                      </span>
                      {isTicketStaff ? (
                        <div className="flex flex-wrap items-center gap-2">
                          <select
                            aria-label={`Assign ticket #${t.id}`}
                            value={t.assignedToId || ''}
                            onChange={(e) =>
                              handleUpdateTicket(t.id, {
                                assignedToId: e.target.value ? Number(e.target.value) : null,
                              })
                            }
                            className="rounded border border-slate-200 dark:border-slate-700 bg-transparent px-2 py-1 text-xs"
                          >
                            <option value="">Unassigned</option>
                            {data.users.map((u) => (
                              <option key={u.id} value={u.id}>@{u.handle}</option>
                            ))}
                          </select>
                          <select
                            aria-label={`Priority for ticket #${t.id}`}
                            value={t.priority}
                            onChange={(e) => handleUpdateTicket(t.id, { priority: e.target.value })}
                            className="rounded border border-slate-200 dark:border-slate-700 bg-transparent px-2 py-1 text-xs"
                          >
                            <option value="low">low</option>
                            <option value="normal">normal</option>
                            <option value="high">high</option>
                            <option value="urgent">urgent</option>
                          </select>
                          <select
                            aria-label={`Status for ticket #${t.id}`}
                            value={t.status}
                            onChange={(e) => handleUpdateTicket(t.id, { status: e.target.value })}
                            className="rounded border border-slate-200 dark:border-slate-700 bg-transparent px-2 py-1 text-xs"
                          >
                            <option value="open">open</option>
                            <option value="in_progress">in_progress</option>
                            <option value="waiting">waiting</option>
                            <option value="resolved">resolved</option>
                            <option value="closed">closed</option>
                          </select>
                        </div>
                      ) : (
                        <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
                          <span className="px-2 py-0.5 rounded border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300">
                            {t.priority}
                          </span>
                          <span className="px-2 py-0.5 rounded border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300">
                            {t.status}
                          </span>
                          {isRequester && (
                            <button
                              type="button"
                              onClick={() =>
                                handleUpdateTicket(t.id, {
                                  status: t.status === 'closed' ? 'open' : 'closed',
                                })
                              }
                              className="px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200"
                            >
                              {t.status === 'closed' ? 'Reopen Ticket' : 'Close Ticket'}
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                    <p className="text-sm font-semibold text-slate-900 dark:text-white">{t.subject}</p>
                    <p className="text-xs text-slate-600 dark:text-slate-300">{t.description}</p>
                    {t.staffNotes && isTicketStaff && (
                      <p className="text-xs font-mono text-amber-500">Staff Summary: {t.staffNotes}</p>
                    )}

                    {replies.length > 0 && (
                      <div className="space-y-1.5 pt-2 border-t border-slate-200 dark:border-slate-800 text-xs">
                        {replies
                          .filter((r) => !r.isStaffNote || isTicketStaff)
                          .map((r) => (
                            <div
                              key={r.id}
                              className={`p-2 rounded-lg ${
                                r.isStaffNote
                                  ? 'bg-amber-500/10 border border-amber-500/20'
                                  : 'bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800'
                              }`}
                            >
                              <div className="flex items-center justify-between text-[11px] font-mono text-slate-500">
                                <span>
                                  <strong className="text-slate-900 dark:text-white">{r.authorLabel}</strong>
                                  {r.isStaffNote ? ' · Internal Staff Note' : ''}
                                </span>
                                <span>{new Date(r.createdAt).toLocaleString()}</span>
                              </div>
                              <p className="text-slate-700 dark:text-slate-200 mt-0.5">{r.body}</p>
                            </div>
                          ))}
                      </div>
                    )}

                    {(isTicketStaff || isRequester) && (
                      <div className="flex flex-col sm:flex-row gap-2 pt-1">
                        <input
                          type="text"
                          value={ticketReplyInputs[t.id] || ''}
                          onChange={(e) =>
                            setTicketReplyInputs((prev) => ({ ...prev, [t.id]: e.target.value }))
                          }
                          placeholder={isTicketStaff ? 'Write ticket reply or staff note...' : 'Write ticket reply...'}
                          className="flex-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-1.5 text-xs"
                        />
                        {isTicketStaff && (
                          <label className="inline-flex items-center gap-1.5 text-xs text-slate-500 cursor-pointer px-2">
                            <input
                              type="checkbox"
                              checked={Boolean(ticketStaffNoteFlag[t.id])}
                              onChange={(e) =>
                                setTicketStaffNoteFlag((prev) => ({ ...prev, [t.id]: e.target.checked }))
                              }
                            />
                            <span>Staff Note</span>
                          </label>
                        )}
                        <button
                          type="button"
                          onClick={() => handleReplyTicket(t.id)}
                          className="px-3.5 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-medium inline-flex items-center gap-1 shrink-0"
                        >
                          <Send className="w-3 h-3" />
                          <span>Send Reply</span>
                        </button>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {subTab === 'settings_mod' && activeComm && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-7">
              <CommunitySettingsEditor
                key={activeComm.id}
                community={activeComm}
                isOwner={isActiveCommOwner}
                canEdit={canModerateActiveComm}
                deleting={busyAction === 'delete_community'}
                onSave={handleUpdateCommunity}
                onDelete={handleDeleteCommunity}
              />
            </div>
            <div className="lg:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 space-y-4">
              <h2 className="font-display text-base font-semibold flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 text-amber-500" />
                <span>Scoped Moderation Queue ({scopedReports.length})</span>
              </h2>
              <p className="text-xs text-slate-500">
                Moderation decisions stay strictly isolated inside {activeComm.name}. SIDEQUEST does not operate cross-community blacklists.
              </p>
              {scopedReports.length === 0 ? (
                <p className="text-xs text-slate-500 py-4">No moderation reports inside this community.</p>
              ) : (
                <div className="divide-y divide-slate-200 dark:divide-slate-800">
                  {scopedReports.map((rep) => (
                    <div key={rep.id} className="py-3 space-y-1.5 text-xs">
                      <div className="flex items-center justify-between font-mono">
                        <span>{rep.targetType} #{rep.targetId}</span>
                        <span className="text-amber-500">{rep.status}</span>
                      </div>
                      <p className="text-slate-700 dark:text-slate-300">{rep.reason}</p>
                      {rep.status === 'open' && canModerateActiveComm && (
                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={() => handleReviewScopedReport(rep.id, 'resolved')}
                            className="px-2.5 py-1 rounded border border-emerald-500/40 text-emerald-500"
                          >
                            Resolve
                          </button>
                          <button
                            type="button"
                            onClick={() => handleReviewScopedReport(rep.id, 'dismissed')}
                            className="px-2.5 py-1 rounded border border-slate-500/40 text-slate-600 dark:text-slate-300"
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
          </div>

          {canModerateActiveComm && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-display text-base font-semibold flex items-center gap-2">
                  <Users className="w-4 h-4 text-blue-500" />
                  <span>Member Roster, Join Requests &amp; Moderation ({activeCommMembers.length})</span>
                </h2>
                <span className="text-[11px] font-mono text-slate-500">
                  Visibility: {activeComm.visibility}
                </span>
              </div>
              {activeCommMembers.length === 0 ? (
                <p className="text-xs text-slate-500">
                  No member roster entries available in your moderation scope for {activeComm.name}.
                </p>
              ) : (
                <div className="divide-y divide-slate-200 dark:divide-slate-800">
                  {activeCommMembers.map((mem) => {
                    const u = userMap.get(mem.userId);
                    const isCommOwnerRow = mem.userId === activeComm.ownerId;
                    return (
                      <div key={mem.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="font-mono">
                          <span className="font-semibold text-slate-900 dark:text-white">
                            {u?.displayName || `User #${mem.userId}`} (@{u?.handle || mem.userId})
                          </span>
                          <span className="text-slate-500"> · {mem.role} · </span>
                          <span
                            className={
                              mem.status === 'active'
                                ? 'text-emerald-500'
                                : mem.status === 'banned'
                                ? 'text-rose-500'
                                : 'text-amber-500'
                            }
                          >
                            {mem.status}
                          </span>
                        </div>
                        {!isCommOwnerRow && (
                          <div className="flex flex-wrap items-center gap-2">
                            {mem.status === 'pending' && (
                              <>
                                <button
                                  type="button"
                                  disabled={busyAction === `approve_member:${mem.userId}`}
                                  onClick={() => handleMemberAction('approve_member', mem.userId)}
                                  className="px-2.5 py-1 rounded border border-emerald-500/40 text-emerald-500 hover:bg-emerald-500/10"
                                >
                                  Approve
                                </button>
                                <button
                                  type="button"
                                  disabled={busyAction === `reject_member:${mem.userId}`}
                                  onClick={() => handleMemberAction('reject_member', mem.userId)}
                                  className="px-2.5 py-1 rounded border border-rose-500/40 text-rose-500 hover:bg-rose-500/10"
                                >
                                  Reject
                                </button>
                              </>
                            )}
                            {isActiveCommOwner && mem.status === 'active' && (
                              <select
                                aria-label={`Community role for @${u?.handle || mem.userId}`}
                                value={mem.role === 'moderator' ? 'moderator' : 'member'}
                                disabled={busyAction === `set_member_role:${mem.userId}`}
                                onChange={(e) =>
                                  handleMemberAction('set_member_role', mem.userId, { role: e.target.value })
                                }
                                className="rounded border border-slate-200 dark:border-slate-700 bg-transparent px-2 py-1 text-xs"
                              >
                                <option value="member">member</option>
                                <option value="moderator">moderator</option>
                              </select>
                            )}
                            {mem.status === 'banned' ? (
                              <button
                                type="button"
                                disabled={busyAction === `moderate_member:${mem.userId}`}
                                onClick={() =>
                                  handleMemberAction('moderate_member', mem.userId, { decision: 'unban' })
                                }
                                className="px-2.5 py-1 rounded border border-blue-500/40 text-blue-500 hover:bg-blue-500/10"
                              >
                                Unban
                              </button>
                            ) : (
                              (isActiveCommOwner || !['owner', 'admin', 'moderator'].includes(mem.role)) && (
                                <>
                                  <button
                                    type="button"
                                    disabled={busyAction === `moderate_member:${mem.userId}`}
                                    onClick={() =>
                                      handleMemberAction('moderate_member', mem.userId, { decision: 'kick' })
                                    }
                                    className="px-2.5 py-1 rounded border border-amber-500/40 text-amber-500 hover:bg-amber-500/10"
                                  >
                                    Kick
                                  </button>
                                  {confirmBanUserId === mem.userId ? (
                                    <>
                                      <button
                                        type="button"
                                        disabled={busyAction === `moderate_member:${mem.userId}`}
                                        onClick={() =>
                                          handleMemberAction('moderate_member', mem.userId, { decision: 'ban' })
                                        }
                                        className="px-2.5 py-1 rounded bg-rose-600 text-white"
                                      >
                                        Confirm Ban
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setConfirmBanUserId(null)}
                                        className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700"
                                      >
                                        Cancel
                                      </button>
                                    </>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => setConfirmBanUserId(mem.userId)}
                                      className="px-2.5 py-1 rounded border border-rose-500/40 text-rose-500 hover:bg-rose-500/10"
                                    >
                                      Ban
                                    </button>
                                  )}
                                </>
                              )
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {canModerateActiveComm && (
            <div className="rounded-xl border border-indigo-500/30 bg-white dark:bg-[#111827] p-6 space-y-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-display text-base font-semibold flex items-center gap-2 text-slate-900 dark:text-white">
                    <Bot className="w-4 h-4 text-indigo-500" />
                    <span>Discord Community OS &amp; Bot Integration</span>
                  </h2>
                  <p className="text-slate-500 mt-0.5">
                    Bind a Discord server you manage (Owner, Administrator, or Manage Server required), invite the SIDEQUEST Bot with explicit consent, and sync channels/roles.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={discordBusy}
                  onClick={async () => {
                    setDiscordBusy(true);
                    setFeedback(null);
                    try {
                      const [syncRes, botRes] = await Promise.all([
                        apiFetch('/api/integrations/discord/sync'),
                        apiFetch(`/api/integrations/discord/bot?communityId=${activeComm.id}`),
                      ]);
                      const syncJson = await syncRes.json().catch(() => ({}));
                      const botJson = await botRes.json().catch(() => ({}));
                      if (syncRes.ok) {
                        const list = Array.isArray(syncJson.guilds) ? syncJson.guilds : [];
                        setDiscordGuilds(list);
                        const firstManageable = list.find((g: { canManageGuild?: boolean }) => g.canManageGuild);
                        if (firstManageable && !selectedDiscordGuildId) {
                          setSelectedDiscordGuildId(firstManageable.id);
                        }
                      } else if (syncJson.error) {
                        setFeedback(syncJson.error);
                      }
                      if (botRes.ok) {
                        setDiscordBotConfigured(Boolean(botJson.botConfigured));
                        setDiscordBotInviteUrl(botJson.inviteUrl || null);
                      }
                    } finally {
                      setDiscordBusy(false);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-indigo-500/40 text-indigo-500 hover:bg-indigo-500/10 font-medium disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${discordBusy ? 'animate-spin' : ''}`} />
                  <span>Load Manageable Guilds &amp; Bot Status</span>
                </button>
              </div>

              <div className="p-3 rounded-lg bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800 space-y-2.5">
                <p className="text-[11px] text-slate-500">
                  Security Rule: OAuth login alone does not authorize binding a Discord server. SIDEQUEST checks live Discord Owner / Administrator (0x8) / Manage Guild (0x20) permissions.
                </p>
                {discordGuilds.length > 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <select
                      aria-label="Manageable Discord Guild"
                      value={selectedDiscordGuildId}
                      onChange={(e) => setSelectedDiscordGuildId(e.target.value)}
                      className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] px-3 py-2 font-mono"
                    >
                      <option value="">Select Discord server...</option>
                      {discordGuilds.map((g) => (
                        <option key={g.id} value={g.id} disabled={g.canManageGuild === false}>
                          {g.name} {g.owner ? '(Owner)' : g.canManageGuild ? '(Manage Guild)' : '(Member only — Unauthorized)'}
                        </option>
                      ))}
                    </select>
                    <input
                      type="url"
                      value={discordInviteDraft}
                      onChange={(e) => setDiscordInviteDraft(e.target.value)}
                      placeholder="Optional discord.gg/invite URL"
                      className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] px-3 py-2 font-mono"
                    />
                    <button
                      type="button"
                      disabled={discordBusy || !selectedDiscordGuildId}
                      onClick={async () => {
                        const target = discordGuilds.find((g) => g.id === selectedDiscordGuildId);
                        if (!target) return;
                        setDiscordBusy(true);
                        setFeedback(null);
                        try {
                          const res = await apiFetch('/api/integrations/discord/sync', {
                            method: 'POST',
                            body: JSON.stringify({
                              action: 'bind_community',
                              communityId: activeComm.id,
                              guildId: target.id,
                              guildName: target.name,
                              discordInviteUrl: discordInviteDraft.trim() || undefined,
                            }),
                          });
                          const json = await res.json().catch(() => ({}));
                          if (!res.ok) {
                            setFeedback(json.error || 'Could not bind Discord guild.');
                            return;
                          }
                          if (json.botInviteUrl) setDiscordBotInviteUrl(json.botInviteUrl);
                          setFeedback(`Bound Discord server "${target.name}" to ${activeComm.name}.`);
                          await onRefresh();
                        } finally {
                          setDiscordBusy(false);
                        }
                      }}
                      className="px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-medium disabled:opacity-50"
                    >
                      Bind Guild to Community
                    </button>
                  </div>
                )}

                {activeComm.discordConfig?.guildId ? (
                  <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 font-mono">
                      <span>
                        Bound Guild: <strong className="text-slate-900 dark:text-white">{activeComm.discordConfig.guildName}</strong> ({activeComm.discordConfig.guildId})
                      </span>
                      <span className={activeComm.discordConfig.botPresent ? 'text-emerald-500' : 'text-amber-500'}>
                        {activeComm.discordConfig.botPresent
                          ? `Bot Active · ${activeComm.discordConfig.memberCount ?? 0} members · ${(activeComm.discordConfig.channels || []).length} channels · ${(activeComm.discordConfig.roles || []).length} roles`
                          : discordBotConfigured === false
                          ? 'DISCORD_BOT_TOKEN not configured on server'
                          : 'Bot awaiting consent / invite'}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={discordBusy}
                        onClick={async () => {
                          setDiscordBusy(true);
                          setFeedback(null);
                          try {
                            const action = activeComm.discordConfig?.botConsentGranted ? 'revoke_consent' : 'grant_consent';
                            const res = await apiFetch('/api/integrations/discord/bot', {
                              method: 'POST',
                              body: JSON.stringify({ action, communityId: activeComm.id }),
                            });
                            const json = await res.json().catch(() => ({}));
                            if (!res.ok) {
                              setFeedback(json.error || 'Could not update Bot consent.');
                              return;
                            }
                            if (json.inviteUrl) setDiscordBotInviteUrl(json.inviteUrl);
                            setFeedback(
                              action === 'grant_consent'
                                ? 'Explicit Discord Bot consent granted by guild manager.'
                                : 'Discord Bot consent revoked.'
                            );
                            await onRefresh();
                          } finally {
                            setDiscordBusy(false);
                          }
                        }}
                        className={`px-3 py-1.5 rounded-lg border font-medium ${
                          activeComm.discordConfig.botConsentGranted
                            ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-500'
                            : 'border-amber-500/40 text-amber-500 hover:bg-amber-500/10'
                        }`}
                      >
                        {activeComm.discordConfig.botConsentGranted ? 'Bot Consent Granted (Click to Revoke)' : 'Grant Explicit Bot Consent'}
                      </button>

                      {discordBotInviteUrl && activeComm.discordConfig.botConsentGranted && (
                        <>
                          <a
                            href={discordBotInviteUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-medium"
                          >
                            <span>Invite SIDEQUEST Bot</span>
                            <ExternalLink className="w-3 h-3" />
                          </a>
                          <button
                            type="button"
                            onClick={() => {
                              void copyTextToClipboard(discordBotInviteUrl).then((ok) => {
                                pushToast(
                                  ok
                                    ? 'Copied Discord Bot invite URL.'
                                    : 'Unable to copy Discord Bot invite URL automatically.',
                                  ok ? 'info' : 'error'
                                );
                              });
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700"
                          >
                            <Copy className="w-3 h-3" />
                            <span>Copy Invite</span>
                          </button>
                        </>
                      )}

                      {activeComm.discordConfig.botConsentGranted && (
                        <button
                          type="button"
                          disabled={discordBusy}
                          onClick={async () => {
                            setDiscordBusy(true);
                            setFeedback(null);
                            try {
                              const res = await apiFetch('/api/integrations/discord/bot', {
                                method: 'POST',
                                body: JSON.stringify({ action: 'sync_guild', communityId: activeComm.id }),
                              });
                              const json = await res.json().catch(() => ({}));
                              if (!res.ok) {
                                setFeedback(json.error || 'Could not sync Discord Bot channels and roles.');
                                return;
                              }
                              setFeedback(
                                `Synced ${(json.discordConfig?.channels || []).length} channels and ${(json.discordConfig?.roles || []).length} roles via Discord Bot.`
                              );
                              await onRefresh();
                            } finally {
                              setDiscordBusy(false);
                            }
                          }}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-blue-500/40 text-blue-500 hover:bg-blue-500/10 font-medium"
                        >
                          <RefreshCw className={`w-3 h-3 ${discordBusy ? 'animate-spin' : ''}`} />
                          <span>Sync Channels &amp; Roles</span>
                        </button>
                      )}
                    </div>

                    {activeComm.discordConfig.botConsentGranted &&
                      (activeComm.discordConfig.channels || []).length > 0 && (
                        <div className="pt-2 border-t border-slate-200 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-4 gap-2">
                          <select
                            aria-label="Discord announcement channel"
                            value={discordBotChannelId || activeComm.discordConfig.announcementChannelId || ''}
                            onChange={(e) => setDiscordBotChannelId(e.target.value)}
                            className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] px-2.5 py-1.5 font-mono"
                          >
                            <option value="">Select channel...</option>
                            {(activeComm.discordConfig.channels || []).map((ch) => (
                              <option key={ch.id} value={ch.id}>
                                #{ch.name}
                              </option>
                            ))}
                          </select>
                          <input
                            type="text"
                            value={discordBotMsg}
                            onChange={(e) => setDiscordBotMsg(e.target.value)}
                            placeholder="Send official announcement via Discord Bot..."
                            className="sm:col-span-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] px-3 py-1.5"
                          />
                          <button
                            type="button"
                            disabled={discordBusy || !discordBotMsg.trim()}
                            onClick={async () => {
                              setDiscordBusy(true);
                              setFeedback(null);
                              try {
                                const channelId =
                                  discordBotChannelId ||
                                  activeComm.discordConfig?.announcementChannelId ||
                                  activeComm.discordConfig?.channels?.[0]?.id ||
                                  '';
                                const res = await apiFetch('/api/integrations/discord/bot', {
                                  method: 'POST',
                                  body: JSON.stringify({
                                    action: 'post_announcement',
                                    communityId: activeComm.id,
                                    channelId,
                                    message: discordBotMsg,
                                  }),
                                });
                                const json = await res.json().catch(() => ({}));
                                if (!res.ok) {
                                  setFeedback(json.error || 'Discord Bot announcement failed.');
                                  return;
                                }
                                setDiscordBotMsg('');
                                setFeedback('Announcement dispatched to Discord channel via SIDEQUEST Bot.');
                                await onRefresh();
                              } finally {
                                setDiscordBusy(false);
                              }
                            }}
                            className="inline-flex items-center justify-center gap-1 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-medium disabled:opacity-50"
                          >
                            <Send className="w-3 h-3" />
                            <span>Post via Bot</span>
                          </button>
                        </div>
                      )}
                  </div>
                ) : (
                  <p className="text-[11px] text-slate-500">
                    No Discord Guild bound to {activeComm.name} yet. Click &quot;Load Manageable Guilds &amp; Bot Status&quot; above after connecting Discord OAuth2 in Settings.
                  </p>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
