'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  Heart,
  MessageSquare,
  Repeat2,
  Bookmark,
  Flag,
  UserPlus,
  Send,
  BarChart2,
  Link2,
  Pencil,
  Trash2,
  EyeOff,
  VolumeX,
  Ban,
  Reply,
  Sparkles,
} from 'lucide-react';
import type { BootstrapPayload, NavSection, PostItem } from '../types/platform';
import { useAuth } from '../context/AuthContext';
import { safeReadJson } from '../lib/safe-json';
import { sanitizeHttpUrl } from '../lib/url-safety';

const FEED_TABS = [
  'For You',
  'Following',
  'FiveM',
  'GTA',
  'Servers',
  'Developers',
  'Creators',
  'Discussions',
  'Trending',
] as const;

const POST_TYPES = [
  { id: 'discussion', label: 'Discussion Post' },
  { id: 'text', label: 'Text Post' },
  { id: 'screenshot', label: 'Screenshot Post' },
  { id: 'image', label: 'Image Post' },
  { id: 'video', label: 'Video / Clip Link' },
  { id: 'poll', label: 'Community Poll' },
  { id: 'question', label: 'Question' },
  { id: 'technical_announcement', label: 'Technical Announcement' },
  { id: 'resource_update', label: 'Resource Update' },
  { id: 'server_announcement', label: 'Server Announcement' },
  { id: 'project_update', label: 'Project Update' },
  { id: 'bug_discussion', label: 'Bug & Issue Discussion' },
  { id: 'tutorial', label: 'Tutorial' },
  { id: 'showcase', label: 'Showcase' },
  { id: 'event_invitation', label: 'Event Invitation' },
  { id: 'creator_highlight', label: 'Creator Highlight' },
  { id: 'map_mlo_preview', label: 'Map & MLO Preview' },
  { id: 'wip_dev', label: 'Work-in-Progress Dev' },
] as const;

interface SocialHubViewProps {
  data: BootstrapPayload;
  onRefresh: () => Promise<void>;
  onNavigate: (nav: NavSection, extraParams?: Record<string, string | null>) => void;
  onFollowToggle: (targetType: string, targetId: number) => Promise<void>;
  onOpenUserProfile?: (userId: number) => void;
}

const SOCIAL_DRAFT_KEY = 'sq_social_post_draft';

function readSocialDraft(): { title?: string; content?: string; hashtags?: string; postType?: string } {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(SOCIAL_DRAFT_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

export function SocialHubView({
  data,
  onRefresh,
  onNavigate,
  onFollowToggle,
  onOpenUserProfile,
}: SocialHubViewProps) {
  const { apiFetch, openAuthModal, pushToast } = useAuth();
  const [feedTab, setFeedTab] = useState<(typeof FEED_TABS)[number]>('For You');
  const [feedSearch, setFeedSearch] = useState('');
  const [activeHashtag, setActiveHashtag] = useState<string | null>(null);
  const [bookmarkedOnly, setBookmarkedOnly] = useState(false);

  // Composer state with localStorage auto-draft recovery (hydrated on mount for SSR parity)
  const [postType, setPostType] = useState('discussion');
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [mediaUrl, setMediaUrl] = useState('');
  const [hashtagsRaw, setHashtagsRaw] = useState('');
  const [visibility, setVisibility] = useState<'public' | 'community' | 'friends' | 'private'>('public');
  const [communityId, setCommunityId] = useState<string>('');
  const [linkedRef, setLinkedRef] = useState<string>('');
  const [pollOptionsRaw, setPollOptionsRaw] = useState('');
  const [draftHydrated, setDraftHydrated] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const saved = readSocialDraft();
      if (saved.postType) setPostType(saved.postType);
      if (saved.title) setTitle(saved.title);
      if (saved.content) setContent(saved.content);
      if (saved.hashtags) setHashtagsRaw(saved.hashtags);
      setDraftHydrated(true);
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (!draftHydrated) return;
    try {
      if (title || content || hashtagsRaw) {
        window.localStorage.setItem(
          SOCIAL_DRAFT_KEY,
          JSON.stringify({ title, content, hashtags: hashtagsRaw, postType })
        );
      } else {
        window.localStorage.removeItem(SOCIAL_DRAFT_KEY);
      }
    } catch {}
  }, [draftHydrated, title, content, hashtagsRaw, postType]);

  // Edit / Delete post state
  const [editingPostId, setEditingPostId] = useState<number | null>(null);
  const [confirmDeletePostId, setConfirmDeletePostId] = useState<number | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editContent, setEditContent] = useState('');

  // Comment & reply state
  const [commentInputs, setCommentInputs] = useState<Record<number, string>>({});
  const [replyTargets, setReplyTargets] = useState<Record<number, { commentId: number; authorName: string } | null>>({});
  const [expandedComments, setExpandedComments] = useState<Record<number, boolean>>({});
  const [creatingPost, setCreatingPost] = useState(false);
  const [submittingComment, setSubmittingComment] = useState<Record<number, boolean>>({});
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const userMap = useMemo(() => new Map(data.users.map((u) => [u.id, u])), [data.users]);
  const followedUserIds = useMemo(
    () => new Set(data.follows.filter((f) => f.targetType === 'user').map((f) => f.targetId)),
    [data.follows]
  );

  const likedPostIds = new Set(data.userReactions.filter((r) => r.type === 'like').map((r) => r.postId));
  const repostedPostIds = new Set(data.userReactions.filter((r) => r.type === 'repost').map((r) => r.postId));
  const bookmarkedPostIds = useMemo(
    () => new Set(data.userReactions.filter((r) => r.type === 'bookmark').map((r) => r.postId)),
    [data.userReactions]
  );

  const sortedPosts = useMemo(() => {
    const matchesText = (p: PostItem, keywords: string[]) => {
      const hay = `${p.title || ''} ${p.content} ${p.hashtags.join(' ')} ${p.linkedEntityLabel || ''}`.toLowerCase();
      return keywords.some((kw) => hay.includes(kw));
    };

    const filtered = data.posts.filter((p) => {
      if (bookmarkedOnly && !bookmarkedPostIds.has(p.id)) return false;
      if (activeHashtag && !p.hashtags.some((h) => h.replace(/^#/, '').toLowerCase() === activeHashtag.toLowerCase())) {
        return false;
      }
      if (feedSearch.trim()) {
        const q = feedSearch.trim().toLowerCase();
        const authorName = (userMap.get(p.authorId)?.displayName || '').toLowerCase();
        if (
          !(p.title || '').toLowerCase().includes(q) &&
          !p.content.toLowerCase().includes(q) &&
          !authorName.includes(q) &&
          !p.hashtags.some((h) => h.toLowerCase().includes(q))
        ) {
          return false;
        }
      }
      if (feedTab === 'Following') return followedUserIds.has(p.authorId);
      if (feedTab === 'FiveM') {
        return matchesText(p, ['fivem', 'qbox', 'qbcore', 'esx', 'mlo', 'resource', 'lua', 'cfx', 'artifact']);
      }
      if (feedTab === 'GTA') {
        return matchesText(p, ['gta', 'roleplay', 'rp', 'los santos', 'vinewood', 'story']);
      }
      if (feedTab === 'Servers') return p.postType === 'server_announcement' || p.linkedEntityType === 'server';
      if (feedTab === 'Developers') {
        return ['resource_update', 'technical_announcement', 'wip_dev', 'tutorial'].includes(p.postType);
      }
      if (feedTab === 'Creators') {
        return ['creator_highlight', 'map_mlo_preview', 'showcase', 'video', 'screenshot', 'image'].includes(p.postType);
      }
      if (feedTab === 'Discussions') {
        return ['discussion', 'question', 'poll', 'bug_discussion'].includes(p.postType);
      }
      return true;
    });

    if (feedTab === 'Trending') {
      return [...filtered].sort(
        (a, b) => b.reactionCount + b.commentCount * 2 + b.repostCount - (a.reactionCount + a.commentCount * 2 + a.repostCount)
      );
    }

    if (feedTab === 'For You') {
      const interests = (data.currentUser?.interests || []).concat(data.currentUser?.frameworks || []).map((x) => x.toLowerCase());
      const score = (p: PostItem) => {
        let s = p.reactionCount + p.commentCount * 2;
        if (followedUserIds.has(p.authorId)) s += 15;
        const hay = `${p.title || ''} ${p.content} ${p.hashtags.join(' ')}`.toLowerCase();
        for (const int of interests) {
          if (int && hay.includes(int)) s += 8;
        }
        return s;
      };
      return [...filtered].sort((a, b) => score(b) - score(a));
    }

    return filtered;
  }, [
    data.posts,
    data.currentUser,
    bookmarkedOnly,
    bookmarkedPostIds,
    activeHashtag,
    feedSearch,
    feedTab,
    followedUserIds,
    userMap,
  ]);

  const handleCreatePost = async (e: React.FormEvent) => {
    e.preventDefault();
    if (creatingPost) return;
    setStatusMsg(null);
    if (visibility === 'community' && !communityId) {
      setStatusMsg('Select a target community group before publishing a Community Members post.');
      return;
    }
    if (communityId && Number(communityId) < 0) {
      const msg = 'Sample Mode communities are read-only previews. Exit Sample Mode and sign in to publish posts.';
      setStatusMsg(msg);
      pushToast(msg, 'info');
      return;
    }
    if (linkedRef) {
      const [, refId] = linkedRef.split(':');
      if (refId && Number(refId) < 0) {
        const msg = 'Sample Mode items cannot be linked to live posts. Exit Sample Mode and sign in first.';
        setStatusMsg(msg);
        pushToast(msg, 'info');
        return;
      }
    }
    const trimmedMedia = mediaUrl.trim();
    if (trimmedMedia && !/^https?:\/\//i.test(trimmedMedia)) {
      setStatusMsg('Attachment media URL must start with http:// or https://');
      return;
    }
    setCreatingPost(true);
    try {
      const hashtags = hashtagsRaw
        .split(/[,\s#]+/)
        .map((h) => h.trim())
        .filter(Boolean);
      const pollOptions =
        postType === 'poll'
          ? pollOptionsRaw
              .split('\n')
              .map((l) => l.trim())
              .filter(Boolean)
          : [];

      let linkedEntityType: string | null = null;
      let linkedEntityId: string | null = null;
      let linkedEntityLabel: string | null = null;
      if (linkedRef) {
        const [etype, eid, ...rest] = linkedRef.split(':');
        linkedEntityType = etype;
        linkedEntityId = eid;
        linkedEntityLabel = rest.join(':');
      }

      const res = await apiFetch('/api/social', {
        method: 'POST',
        body: JSON.stringify({
          action: 'create_post',
          postType,
          title,
          content,
          mediaUrl: mediaUrl.trim() || null,
          hashtags,
          visibility,
          communityId: communityId ? Number(communityId) : null,
          pollOptions,
          linkedEntityType,
          linkedEntityId,
          linkedEntityLabel,
        }),
      });
      const parsed = await safeReadJson<{ error?: string }>(res);
      if (!res.ok) {
        setStatusMsg(parsed.error || 'Please sign in or create an account to publish posts.');
        return;
      }
      setTitle('');
      setContent('');
      setMediaUrl('');
      setHashtagsRaw('');
      setPollOptionsRaw('');
      setLinkedRef('');
      try {
        window.localStorage.removeItem(SOCIAL_DRAFT_KEY);
      } catch {}
      pushToast('Post published to SIDEQUEST feed.', 'success');
      await onRefresh();
    } finally {
      setCreatingPost(false);
    }
  };

  const handleSaveEdit = async (postId: number) => {
    if (postId < 0) {
      const msg = 'Sample Mode preview posts cannot be edited. Exit Sample Mode to publish live posts.';
      setStatusMsg(msg);
      pushToast(msg, 'info');
      return;
    }
    const res = await apiFetch('/api/social', {
      method: 'POST',
      body: JSON.stringify({ action: 'edit_post', postId, title: editTitle, content: editContent }),
    });
    const json = await res.json().catch(() => ({}));
    if (res.ok) {
      setEditingPostId(null);
      pushToast('Post updated.', 'success');
      await onRefresh();
    } else {
      setStatusMsg(json.error || 'Could not edit post.');
    }
  };

  const handleDeletePost = async (postId: number) => {
    if (postId < 0) {
      const msg = 'Sample Mode preview posts cannot be deleted.';
      setConfirmDeletePostId(null);
      setStatusMsg(msg);
      pushToast(msg, 'info');
      return;
    }
    const res = await apiFetch('/api/social', {
      method: 'POST',
      body: JSON.stringify({ action: 'delete_post', postId }),
    });
    const json = await res.json().catch(() => ({}));
    if (res.ok) {
      setConfirmDeletePostId(null);
      setStatusMsg('Post deleted.');
      pushToast('Post deleted.', 'info');
      await onRefresh();
    } else {
      setStatusMsg(json.error || 'Could not delete post.');
    }
  };

  const handleReaction = async (postId: number, type: 'like' | 'bookmark' | 'repost') => {
    if (postId < 0) {
      const msg = 'Sample Mode preview is read-only. Exit Sample Mode and sign in to like, repost, or bookmark.';
      setStatusMsg(msg);
      pushToast(msg, 'info');
      return;
    }
    const res = await apiFetch('/api/social', {
      method: 'POST',
      body: JSON.stringify({ action: 'react', postId, type }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      setStatusMsg(json.error || 'Please sign in or create an account to react or repost.');
      return;
    }
    await onRefresh();
  };

  const handleComment = async (postId: number) => {
    if (postId < 0) {
      const msg = 'Sample Mode preview is read-only. Exit Sample Mode and sign in to comment.';
      setStatusMsg(msg);
      pushToast(msg, 'info');
      return;
    }
    const text = (commentInputs[postId] || '').trim();
    if (!text || submittingComment[postId]) return;
    setSubmittingComment((prev) => ({ ...prev, [postId]: true }));
    try {
      const reply = replyTargets[postId];
      const res = await apiFetch('/api/social', {
        method: 'POST',
        body: JSON.stringify({
          action: 'comment',
          postId,
          parentCommentId: reply?.commentId ?? null,
          content: text,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setStatusMsg(json.error || 'Please sign in or create an account to comment.');
        return;
      }
      setCommentInputs((prev) => ({ ...prev, [postId]: '' }));
      setReplyTargets((prev) => ({ ...prev, [postId]: null }));
      setExpandedComments((prev) => ({ ...prev, [postId]: true }));
      await onRefresh();
    } finally {
      setSubmittingComment((prev) => ({ ...prev, [postId]: false }));
    }
  };

  const handleFriendRequest = async (addresseeId: number) => {
    if (addresseeId < 0) {
      const msg = 'Sample Mode profile is simulated. Exit Sample Mode to friend real members.';
      setStatusMsg(msg);
      pushToast(msg, 'info');
      return;
    }
    const res = await apiFetch('/api/social', {
      method: 'POST',
      body: JSON.stringify({ action: 'friend_request', addresseeId }),
    });
    const json = await res.json().catch(() => ({}));
    if (res.ok) {
      setStatusMsg('Friend request sent.');
      pushToast('Friend request sent.', 'success');
      await onRefresh();
    } else {
      setStatusMsg(json.error || 'Sign in to send friend requests.');
    }
  };

  const handleSafetyAction = async (
    action: 'report_content' | 'hide_post' | 'mute_user' | 'block_user',
    payload: Record<string, unknown>,
    successMsg: string
  ) => {
    if (
      (typeof payload.postId === 'number' && payload.postId < 0) ||
      (typeof payload.targetUserId === 'number' && payload.targetUserId < 0) ||
      (typeof payload.targetId === 'string' && Number(payload.targetId) < 0)
    ) {
      const msg = 'Sample Mode content cannot be moderated or reported.';
      setStatusMsg(msg);
      pushToast(msg, 'info');
      return;
    }
    const res = await apiFetch('/api/social', {
      method: 'POST',
      body: JSON.stringify({ action, ...payload }),
    });
    const json = await res.json().catch(() => ({}));
    if (res.ok) {
      setStatusMsg(successMsg);
      pushToast(successMsg, 'info');
      await onRefresh();
    } else {
      setStatusMsg(json.error || 'Please sign in to manage safety and moderation actions.');
    }
  };

  const handleVotePoll = async (postId: number, optionId: string) => {
    if (postId < 0) {
      const msg = 'Sample Mode polls are read-only previews.';
      setStatusMsg(msg);
      pushToast(msg, 'info');
      return;
    }
    const res = await apiFetch('/api/social', {
      method: 'POST',
      body: JSON.stringify({ action: 'vote_poll', postId, optionId }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      setStatusMsg(json.error || 'Please sign in to vote on community polls.');
      return;
    }
    await onRefresh();
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
      {/* Main Feed Column */}
      <div className="lg:col-span-8 min-w-0 space-y-6">
        {/* Feed Switcher + Filter Controls */}
        <div className="space-y-3">
          <div className="flex items-center gap-1.5 max-w-full overflow-x-auto pb-1">
            {FEED_TABS.map((tab) => (
              <button
                key={tab}
                onClick={() => setFeedTab(tab)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  feedTab === tab
                    ? 'bg-blue-600 text-white'
                    : 'border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {tab}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={feedSearch}
              onChange={(e) => setFeedSearch(e.target.value)}
              placeholder="Search feed posts, authors, or #tags..."
              className="min-w-0 w-full sm:w-auto sm:flex-1 sm:min-w-[200px] rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] px-3 py-1.5 text-xs"
            />
            <button
              type="button"
              onClick={() => setBookmarkedOnly((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-medium whitespace-nowrap ${
                bookmarkedOnly
                  ? 'border-blue-500 bg-blue-600/15 text-blue-500'
                  : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] text-slate-500'
              }`}
            >
              <Bookmark className="w-3.5 h-3.5" />
              <span>Saved</span>
            </button>
            {activeHashtag && (
              <button
                type="button"
                onClick={() => setActiveHashtag(null)}
                className="px-2.5 py-1.5 rounded-lg border border-blue-500/40 bg-blue-500/10 text-xs text-blue-600 dark:text-blue-400"
              >
                #{activeHashtag} ×
              </button>
            )}
          </div>
        </div>

        {statusMsg && (
          <div className="px-4 py-2.5 rounded-lg border border-blue-500/30 bg-blue-500/10 text-xs text-blue-600 dark:text-blue-300 flex flex-wrap items-center justify-between gap-2">
            <span>{statusMsg}</span>
            {!data.currentUser && (
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => openAuthModal('signin')}
                  className="px-2.5 py-1 rounded bg-blue-600 text-white font-medium"
                >
                  Sign In
                </button>
                <button
                  type="button"
                  onClick={() => openAuthModal('register')}
                  className="px-2.5 py-1 rounded border border-blue-500/40 font-medium"
                >
                  Create Account
                </button>
              </div>
            )}
          </div>
        )}

        {/* Post Composer */}
        <form
          onSubmit={handleCreatePost}
          className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-3"
        >
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <select
              aria-label="Post type"
              value={postType}
              onChange={(e) => setPostType(e.target.value)}
              className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-2.5 py-2 text-xs"
            >
              {POST_TYPES.map((pt) => (
                <option key={pt.id} value={pt.id}>
                  {pt.label}
                </option>
              ))}
            </select>
            <select
              aria-label="Target community group"
              value={communityId}
              onChange={(e) => setCommunityId(e.target.value)}
              className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-2.5 py-2 text-xs"
            >
              <option value="">Global Feed (No Group)</option>
              {data.communities.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
            <select
              aria-label="Post visibility"
              value={visibility}
              onChange={(e) => setVisibility(e.target.value as 'public' | 'community' | 'friends' | 'private')}
              className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-2.5 py-2 text-xs"
            >
              <option value="public">Public</option>
              <option value="community">Community Members</option>
              <option value="friends">Friends Only</option>
              <option value="private">Private Draft</option>
            </select>
          </div>

          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Optional headline..."
            className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-sm"
          />

          <textarea
            required
            rows={3}
            value={content}
            onChange={(e) => setContent(e.target.value)}
            placeholder="Share a FiveM update, MLO preview, resource release, or start a discussion..."
            className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-sm"
          />

          {postType === 'poll' && (
            <textarea
              rows={2}
              value={pollOptionsRaw}
              onChange={(e) => setPollOptionsRaw(e.target.value)}
              placeholder="Poll options (one per line)"
              className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-xs"
            />
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <input
              type="url"
              value={mediaUrl}
              onChange={(e) => setMediaUrl(e.target.value)}
              placeholder="Optional screenshot / clip URL (https://...)"
              className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-1.5 text-xs"
            />
            <input
              type="text"
              value={hashtagsRaw}
              onChange={(e) => setHashtagsRaw(e.target.value)}
              placeholder="#Qbox #Roleplay"
              className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-1.5 text-xs"
            />
            <select
              aria-label="Link SIDEQUEST object"
              value={linkedRef}
              onChange={(e) => setLinkedRef(e.target.value)}
              className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-2.5 py-1.5 text-xs"
            >
              <option value="">Link SIDEQUEST Object...</option>
              {data.resources.map((r) => (
                <option key={`r-${r.id}`} value={`resource:${r.id}:${r.name} v${r.currentVersion}`}>
                  Resource: {r.name}
                </option>
              ))}
              {data.servers.map((s) => (
                <option key={`s-${s.id}`} value={`server:${s.id}:${s.name}`}>
                  Server: {s.name}
                </option>
              ))}
              {data.issues.slice(0, 6).map((i) => (
                <option key={`i-${i.id}`} value={`issue:${i.id}:${i.referenceCode}`}>
                  Issue: {i.referenceCode}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center justify-between gap-2">
            {(title || content || hashtagsRaw) ? (
              <button
                type="button"
                onClick={() => {
                  setTitle('');
                  setContent('');
                  setHashtagsRaw('');
                  try {
                    window.localStorage.removeItem(SOCIAL_DRAFT_KEY);
                  } catch {}
                }}
                className="text-[11px] font-mono text-slate-400 hover:text-rose-500"
              >
                Draft auto-saved · Clear
              </button>
            ) : <span />}
            <button
              type="submit"
              disabled={creatingPost}
              className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-medium whitespace-nowrap shrink-0"
            >
              {creatingPost ? 'Publishing...' : 'Publish Post'}
            </button>
          </div>
        </form>

        {/* Posts Feed */}
        <div className="space-y-4">
          {sortedPosts.length === 0 ? (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-8 text-center text-xs text-slate-500 space-y-3">
              <p className="text-slate-700 dark:text-slate-300 font-medium">
                No posts match this feed filter yet. Publish the first update using the composer above or explore the ecosystem.
              </p>
              {onNavigate && (
                <div className="flex flex-wrap justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => onNavigate('discover')}
                    className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 font-medium text-slate-700 dark:text-slate-200"
                  >
                    Discover Servers &amp; Scripts
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate('fixloop')}
                    className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-medium"
                  >
                    Open FIXLOOP Intake
                  </button>
                </div>
              )}
            </div>
          ) : (
            sortedPosts.map((post) => {
              const author = userMap.get(post.authorId);
              const allPostComments = data.postComments.filter((c) => c.postId === post.id);
              const topComments = allPostComments.filter((c) => !c.parentCommentId);
              const isExpanded = Boolean(expandedComments[post.id]);
              const isAuthor = data.currentUser?.id === post.authorId;
              const isEditing = editingPostId === post.id;
              const isLiked = likedPostIds.has(post.id);
              const isReposted = repostedPostIds.has(post.id);
              const isBookmarked = bookmarkedPostIds.has(post.id);
              const totalPollVotes = (post.pollOptions || []).reduce((acc, o) => acc + o.votes, 0);

              return (
                <article
                  key={post.id}
                  className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-3"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <button
                        type="button"
                        onClick={() => author && onOpenUserProfile?.(author.id)}
                        className="w-9 h-9 rounded-lg flex items-center justify-center text-xs font-bold text-white shrink-0 hover:opacity-90 transition-opacity"
                        style={{ backgroundColor: author?.avatarColor || '#2563EB' }}
                        title={author ? `View ${author.displayName}'s profile` : undefined}
                      >
                        {(author?.displayName || 'SQ').slice(0, 2).toUpperCase()}
                      </button>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 text-xs">
                          <button
                            type="button"
                            onClick={() => author && onOpenUserProfile?.(author.id)}
                            className="font-semibold text-slate-900 dark:text-white truncate hover:text-blue-500 transition-colors"
                          >
                            {author?.displayName || 'Member'}
                          </button>
                          <span className="text-slate-500 dark:text-slate-400">
                            @{author?.handle || 'member'}
                          </span>
                          {author?.playerPassPublic && (
                            <a
                              href={`/pass/${author.playerPassSlug}`}
                              target="_blank"
                              rel="noreferrer"
                              className="font-mono text-[10px] text-blue-500 hover:underline"
                            >
                              /pass
                            </a>
                          )}
                        </div>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          {post.postType.replace(/_/g, ' ')} · {new Date(post.createdAt).toLocaleDateString()} · {post.visibility}
                          {post.channel ? ` · #${post.channel}` : ''}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      {author && !isAuthor && (
                        <>
                          <button
                            type="button"
                            onClick={() => onFollowToggle('user', author.id)}
                            className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 text-[11px] font-medium hover:bg-slate-100 dark:hover:bg-slate-800"
                          >
                            {followedUserIds.has(author.id) ? 'Following' : 'Follow'}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleFriendRequest(author.id)}
                            aria-label={`Send friend request to ${author.displayName}`}
                            title="Send Friend Request"
                            className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-blue-500"
                          >
                            <UserPlus className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              handleSafetyAction(
                                'mute_user',
                                { targetUserId: author.id },
                                `Muted @${author.handle}.`
                              )
                            }
                            aria-label={`Mute @${author.handle}`}
                            title="Mute user"
                            className="p-1.5 rounded-md text-slate-400 hover:text-amber-500"
                          >
                            <VolumeX className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              handleSafetyAction(
                                'block_user',
                                { targetUserId: author.id },
                                `Blocked @${author.handle}.`
                              )
                            }
                            aria-label={`Block @${author.handle}`}
                            title="Block user"
                            className="p-1.5 rounded-md text-slate-400 hover:text-rose-500"
                          >
                            <Ban className="w-3.5 h-3.5" />
                          </button>
                        </>
                      )}
                      {isAuthor && (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingPostId(post.id);
                              setEditTitle(post.title || '');
                              setEditContent(post.content);
                            }}
                            aria-label="Edit post"
                            title="Edit post"
                            className="p-1.5 rounded-md text-slate-400 hover:text-blue-500"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          {confirmDeletePostId === post.id ? (
                            <span className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => handleDeletePost(post.id)}
                                className="px-2 py-1 rounded bg-rose-600 text-white text-[11px] font-medium"
                              >
                                Confirm Delete
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeletePostId(null)}
                                className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 text-[11px]"
                              >
                                Cancel
                              </button>
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeletePostId(post.id)}
                              aria-label="Delete post"
                              title="Delete post"
                              className="p-1.5 rounded-md text-slate-400 hover:text-rose-500"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </>
                      )}
                      {!isAuthor && (
                        <button
                          type="button"
                          onClick={() => handleSafetyAction('hide_post', { postId: post.id }, 'Post hidden from feed.')}
                          aria-label="Hide post from feed"
                          title="Hide post"
                          className="p-1.5 rounded-md text-slate-400 hover:text-slate-200"
                        >
                          <EyeOff className="w-3.5 h-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          handleSafetyAction(
                            'report_content',
                            {
                              targetType: 'post',
                              targetId: String(post.id),
                              communityId: post.communityId,
                              reason: 'User flagged post for review',
                            },
                            'Post flagged for moderation review.'
                          )
                        }
                        aria-label="Report post for moderation review"
                        title="Report Post"
                        className="p-1.5 rounded-md text-slate-400 hover:text-rose-500"
                      >
                        <Flag className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {isEditing ? (
                    <div className="space-y-2 p-3 rounded-lg bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800">
                      <input
                        type="text"
                        value={editTitle}
                        onChange={(e) => setEditTitle(e.target.value)}
                        placeholder="Headline"
                        className="w-full rounded border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] px-2.5 py-1.5 text-xs"
                      />
                      <textarea
                        rows={3}
                        value={editContent}
                        onChange={(e) => setEditContent(e.target.value)}
                        className="w-full rounded border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] px-2.5 py-1.5 text-xs"
                      />
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setEditingPostId(null)}
                          className="px-3 py-1 rounded border border-slate-300 dark:border-slate-700 text-xs"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={() => handleSaveEdit(post.id)}
                          className="px-3 py-1 rounded bg-blue-600 text-white text-xs"
                        >
                          Save
                        </button>
                      </div>
                    </div>
                  ) : (
                    <>
                      {post.title && (
                        <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                          {post.title}
                        </h3>
                      )}

                      <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed whitespace-pre-line">
                        {post.content}
                      </p>
                    </>
                  )}

                  {(() => {
                    const safeMediaUrl = sanitizeHttpUrl(post.mediaUrl, 500);
                    if (!safeMediaUrl) return null;
                    return (
                      <div className="rounded-lg border border-slate-200 dark:border-slate-800 overflow-hidden bg-slate-50 dark:bg-[#0B0F17]">
                        {/\.(png|jpe?g|webp|gif)(\?.*)?$/i.test(safeMediaUrl) ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={safeMediaUrl} alt={post.title || 'Post attachment'} className="max-h-80 w-full object-cover" />
                        ) : (
                          <a
                            href={safeMediaUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="block p-3 text-xs font-mono text-blue-500 hover:underline truncate"
                          >
                            Media attachment: {safeMediaUrl}
                          </a>
                        )}
                      </div>
                    );
                  })()}

                  {post.linkedEntityLabel && (
                    <button
                      type="button"
                      onClick={() => {
                        if (post.linkedEntityType === 'resource') {
                          onNavigate('developers', post.linkedEntityId ? { resource: post.linkedEntityId } : undefined);
                        } else if (post.linkedEntityType === 'server') {
                          onNavigate('servers', post.linkedEntityId ? { server: post.linkedEntityId } : undefined);
                        } else {
                          onNavigate('fixloop', post.linkedEntityLabel ? { issue: post.linkedEntityLabel } : undefined);
                        }
                      }}
                      className="inline-flex items-center gap-1.5 text-xs font-mono text-blue-600 dark:text-blue-400 hover:underline"
                    >
                      <Link2 className="w-3.5 h-3.5" />
                      <span>Linked {post.linkedEntityType}: {post.linkedEntityLabel}</span>
                    </button>
                  )}

                  {post.pollOptions && post.pollOptions.length > 0 && (
                    <div className="space-y-2 pt-1">
                      {post.pollOptions.map((opt) => {
                        const pct = totalPollVotes > 0 ? Math.round((opt.votes / totalPollVotes) * 100) : 0;
                        const votedThis = data.userReactions.some(
                          (r) => r.postId === post.id && r.type === `poll:${opt.id}`
                        );
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => handleVotePoll(post.id, opt.id)}
                            className={`w-full flex items-center justify-between px-3 py-2 rounded-lg border text-xs relative overflow-hidden transition-colors ${
                              votedThis
                                ? 'border-blue-500 bg-blue-500/5 font-semibold text-blue-600 dark:text-blue-400'
                                : 'border-slate-200 dark:border-slate-800 hover:border-blue-500/50'
                            }`}
                          >
                            <span
                              className={`absolute inset-y-0 start-0 pointer-events-none ${
                                votedThis ? 'bg-blue-500/20' : 'bg-blue-500/10'
                              }`}
                              style={{ width: `${pct}%` }}
                            />
                            <span className="relative flex items-center gap-2">
                              <BarChart2 className="w-3.5 h-3.5 text-blue-500" />
                              <span>{opt.label}{votedThis ? ' (Voted)' : ''}</span>
                            </span>
                            <span className="relative font-mono tabular-nums text-slate-500">
                              {opt.votes} ({pct}%)
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {post.hashtags && post.hashtags.length > 0 && (
                    <div className="flex flex-wrap gap-2 text-xs text-blue-600 dark:text-blue-400">
                      {post.hashtags.map((h) => {
                        const clean = h.replace(/^#/, '');
                        return (
                          <button
                            key={clean}
                            type="button"
                            onClick={() => setActiveHashtag(clean)}
                            className="hover:underline"
                          >
                            #{clean}
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {/* Actions */}
                  <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                    <div className="flex items-center gap-5 font-mono tabular-nums">
                      <button
                        onClick={() => handleReaction(post.id, 'like')}
                        className={`inline-flex items-center gap-1.5 transition-colors ${
                          isLiked ? 'text-rose-500 font-semibold' : 'hover:text-rose-500'
                        }`}
                      >
                        <Heart className="w-4 h-4" />
                        <span>{post.reactionCount}</span>
                      </button>
                      <button
                        onClick={() =>
                          setExpandedComments((prev) => ({ ...prev, [post.id]: !prev[post.id] }))
                        }
                        className="inline-flex items-center gap-1.5 hover:text-blue-500 transition-colors"
                      >
                        <MessageSquare className="w-4 h-4" />
                        <span>{allPostComments.length}</span>
                      </button>
                      <button
                        onClick={() => handleReaction(post.id, 'repost')}
                        className={`inline-flex items-center gap-1.5 transition-colors ${
                          isReposted ? 'text-emerald-500 font-semibold' : 'hover:text-emerald-500'
                        }`}
                      >
                        <Repeat2 className="w-4 h-4" />
                        <span>{post.repostCount}</span>
                      </button>
                    </div>
                    <button
                      onClick={() => handleReaction(post.id, 'bookmark')}
                      className={`inline-flex items-center gap-1 transition-colors ${
                        isBookmarked ? 'text-blue-500 font-semibold' : 'hover:text-blue-500'
                      }`}
                    >
                      <Bookmark className="w-4 h-4" />
                      <span>{isBookmarked ? 'Saved' : 'Save'}</span>
                    </button>
                  </div>

                  {/* Nested Comment Thread */}
                  {(isExpanded || allPostComments.length > 0) && (
                    <div className="pt-3 border-t border-slate-200 dark:border-slate-800/60 space-y-2.5">
                      {topComments.slice(0, isExpanded ? 50 : 2).map((c) => {
                        const cAuthor = userMap.get(c.authorId);
                        const replies = allPostComments.filter((r) => r.parentCommentId === c.id);
                        return (
                          <div key={c.id} className="space-y-1.5">
                            <div className="text-xs flex items-start justify-between gap-2">
                              <div>
                                <button
                                  type="button"
                                  onClick={() => cAuthor && onOpenUserProfile?.(cAuthor.id)}
                                  className="font-semibold text-slate-800 dark:text-slate-200 hover:text-blue-500"
                                >
                                  {cAuthor?.displayName || 'Member'}
                                </button>
                                <span>: </span>
                                <span className="text-slate-600 dark:text-slate-300">{c.content}</span>
                              </div>
                              <div className="flex items-center gap-2 shrink-0 text-[11px] text-slate-400">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setReplyTargets((prev) => ({
                                      ...prev,
                                      [post.id]: {
                                        commentId: c.id,
                                        authorName: cAuthor?.displayName || 'Member',
                                      },
                                    }))
                                  }
                                  className="inline-flex items-center gap-0.5 hover:text-blue-500"
                                >
                                  <Reply className="w-3 h-3" />
                                  <span>Reply</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleSafetyAction(
                                      'report_content',
                                      {
                                        targetType: 'comment',
                                        targetId: String(c.id),
                                        communityId: post.communityId,
                                        reason: 'Flagged comment',
                                      },
                                      'Comment flagged for moderation.'
                                    )
                                  }
                                  className="hover:text-rose-500"
                                  aria-label="Report comment for moderation"
                                  title="Report comment"
                                >
                                  <Flag className="w-3 h-3" />
                                </button>
                              </div>
                            </div>
                            {replies.map((rep) => {
                              const rAuthor = userMap.get(rep.authorId);
                              return (
                                <div key={rep.id} className="ms-5 ps-3 border-s border-slate-200 dark:border-slate-800 text-xs">
                                  <button
                                    type="button"
                                    onClick={() => rAuthor && onOpenUserProfile?.(rAuthor.id)}
                                    className="font-semibold text-slate-800 dark:text-slate-200 hover:text-blue-500"
                                  >
                                    {rAuthor?.displayName || 'Member'}
                                  </button>
                                  <span>: </span>
                                  <span className="text-slate-600 dark:text-slate-300">{rep.content}</span>
                                </div>
                              );
                            })}
                          </div>
                        );
                      })}

                      {replyTargets[post.id] && (
                        <div className="flex items-center justify-between text-[11px] text-blue-500 bg-blue-500/10 px-2.5 py-1 rounded">
                          <span>Replying to {replyTargets[post.id]?.authorName}</span>
                          <button
                            type="button"
                            onClick={() => setReplyTargets((prev) => ({ ...prev, [post.id]: null }))}
                          >
                            Cancel
                          </button>
                        </div>
                      )}

                      <div className="flex gap-2">
                        <input
                          type="text"
                          value={commentInputs[post.id] || ''}
                          onChange={(e) =>
                            setCommentInputs((prev) => ({ ...prev, [post.id]: e.target.value }))
                          }
                          placeholder={
                            replyTargets[post.id]
                              ? `Reply to ${replyTargets[post.id]?.authorName}...`
                              : 'Write a comment...'
                          }
                          className="flex-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-1.5 text-xs"
                        />
                        <button
                          type="button"
                          disabled={Boolean(submittingComment[post.id])}
                          onClick={() => handleComment(post.id)}
                          className="p-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white"
                        >
                          <Send className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  )}
                </article>
              );
            })
          )}
        </div>
      </div>

      {/* Right Rail: Quick Composer Templates, Friends & Active Servers */}
      <div className="lg:col-span-4 space-y-6">
        <div className="rounded-xl border border-blue-500/30 bg-blue-600/5 dark:bg-blue-500/10 p-5 space-y-2.5">
          <p className="text-xs font-semibold text-blue-600 dark:text-blue-400 flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5" />
            <span>Quick Technical Thread Templates</span>
          </p>
          <p className="text-xs text-slate-600 dark:text-slate-300">
            Pre-fill the post composer for FiveM optimization benchmarks, resource releases, or bug discussions.
          </p>
          <div className="flex flex-wrap gap-2 pt-1">
            <button
              type="button"
              onClick={() => {
                setPostType('discussion');
                setTitle('Server Performance & Hitch Optimization');
                setHashtagsRaw('#Qbox #Optimization');
              }}
              className="px-2.5 py-1 rounded-md border border-blue-500/40 text-xs font-medium text-blue-600 dark:text-blue-400 hover:bg-blue-500/10"
            >
              Optimization Thread
            </button>
            <button
              type="button"
              onClick={() => {
                setPostType('resource_update');
                setTitle('New FiveM Resource Release');
                setHashtagsRaw('#FiveM #Release');
              }}
              className="px-2.5 py-1 rounded-md border border-blue-500/40 text-xs font-medium text-blue-600 dark:text-blue-400 hover:bg-blue-500/10"
            >
              Resource Release
            </button>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-3">
          <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
            Friend Connections & Requests
          </h3>
          {data.friendships.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Send a friend request from any post or the Discover directory to unlock mutual connections.
            </p>
          ) : (
            <div className="space-y-2">
              {data.friendships.map((f) => {
                const otherId =
                  f.requesterId === data.currentUser?.id ? f.addresseeId : f.requesterId;
                const other = userMap.get(otherId);
                return (
                  <div key={f.id} className="flex items-center justify-between text-xs">
                    <button
                      type="button"
                      onClick={() => other && onOpenUserProfile?.(other.id)}
                      className="text-start hover:text-blue-500 font-medium"
                    >
                      {other?.displayName || `User #${otherId}`}
                    </button>
                    {f.status === 'pending' && f.addresseeId === data.currentUser?.id ? (
                      <div className="flex gap-1.5">
                        <button
                          type="button"
                          onClick={async () => {
                            const res = await apiFetch('/api/social', {
                              method: 'POST',
                              body: JSON.stringify({
                                action: 'friend_respond',
                                friendshipId: f.id,
                                status: 'accepted',
                              }),
                            });
                            const json = await res.json().catch(() => ({}));
                            if (!res.ok) {
                              setStatusMsg(json.error || 'Could not accept friend request.');
                              return;
                            }
                            pushToast('Friend request accepted.', 'success');
                            await onRefresh();
                          }}
                          className="text-emerald-500 font-medium hover:underline"
                        >
                          Accept
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            const res = await apiFetch('/api/social', {
                              method: 'POST',
                              body: JSON.stringify({
                                action: 'friend_respond',
                                friendshipId: f.id,
                                status: 'declined',
                              }),
                            });
                            const json = await res.json().catch(() => ({}));
                            if (!res.ok) {
                              setStatusMsg(json.error || 'Could not decline friend request.');
                              return;
                            }
                            pushToast('Friend request declined.', 'info');
                            await onRefresh();
                          }}
                          className="text-rose-500 font-medium hover:underline"
                        >
                          Decline
                        </button>
                      </div>
                    ) : (
                      <span className="font-mono text-slate-500">{f.status}</span>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-3">
          <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
            Active FiveM Servers
          </h3>
          {data.servers.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              No servers registered yet.
            </p>
          ) : (
            <div className="space-y-2.5">
              {data.servers.map((srv) => (
                <button
                  type="button"
                  key={srv.id}
                  onClick={() => onNavigate('servers', { server: String(srv.id) })}
                  className="w-full text-start text-xs cursor-pointer hover:text-blue-400 block"
                >
                  <p className="font-semibold text-slate-900 dark:text-white">{srv.name}</p>
                  <p className="text-slate-500 dark:text-slate-400">
                    {srv.framework} · {srv.language} · {srv.availability}
                  </p>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
