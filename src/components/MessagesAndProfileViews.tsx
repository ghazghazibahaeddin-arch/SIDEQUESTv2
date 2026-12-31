'use client';

import React, { useEffect, useState, useCallback, useRef } from 'react';
import {
  MessageSquare,
  Bell,
  UserCheck,
  Settings,
  Send,
  Shield,
  Plug,
  CheckCircle2,
  XCircle,
  ExternalLink,
  Archive,
  VolumeX,
  Flag,
  Reply,
  Download,
  Award,
  Trash2,
  RefreshCw,
  LogIn,
  CreditCard,
  Copy,
  Check,
  Sliders,
  Bookmark,
  Server,
  Code2,
  Bug,
  ArrowUpRight,
  Plus,
  AlertTriangle,
  Clock,
  Youtube,
  Box,
  Lock,
} from 'lucide-react';
import type {
  BootstrapPayload,
  CentralIntegrationHealthItem,
  NavSection,
  PlatformUser,
  WorkspaceId,
} from '../types/platform';
import { ALL_PLATFORM_ROLES } from '../types/platform';
import {
  getVisibleWorkspacesForRoles,
  getWorkspaceDef,
  getWorkspaceDisplayName,
} from '../lib/workspaces';
import { useAuth } from '../context/AuthContext';
import { safeReadJson } from '../lib/safe-json';
import { createSupabaseBrowserClient } from '../lib/supabase/client';
import { computeContributionLedger } from '../lib/fivem-parser';
import { copyTextToClipboard } from '../lib/clipboard';
import { sanitizeHttpUrl } from '../lib/url-safety';
import {
  DEFAULT_AUTOMATION_RULES,
  parseAutomationRules,
  type AutomationEventKey,
} from '../lib/integration-utils';
import {
  computeVerifiedPlayerAchievements,
  OAUTH_VERIFIED_PROVIDERS,
  sanitizePlayerPassPrivacy,
} from '../lib/player-pass';

interface ConversationRow {
  id: number;
  isGroup: boolean;
  title: string | null;
}
interface MessageRow {
  id: number;
  conversationId: number;
  senderId: number;
  replyToId: number | null;
  body: string;
  attachmentUrl: string | null;
  createdAt: string;
}
interface MemberRow {
  conversationId: number;
  userId: number;
  muted: boolean;
  archived: boolean;
  lastReadAt: string | null;
}

export function MessagesView({
  data,
  onRefresh,
  initialRecipientId,
}: {
  data: BootstrapPayload;
  onRefresh?: () => Promise<void>;
  initialRecipientId?: number | null;
}) {
  const { apiFetch, openAuthModal, authUser } = useAuth();
  const [conversations, setConversations] = useState<ConversationRow[]>([]);
  const [members, setMembers] = useState<MemberRow[]>([]);
  const [messages, setMessages] = useState<MessageRow[]>([]);
  const [activeConvId, setActiveConvId] = useState<number | null>(null);
  const [convSearch, setConvSearch] = useState('');
  const [showArchived, setShowArchived] = useState(false);

  // Start single or group conversation
  const [selectedParticipantIds, setSelectedParticipantIds] = useState<number[]>(
    initialRecipientId ? [initialRecipientId] : []
  );
  const [groupTitle, setGroupTitle] = useState('');

  // Compose message
  const [msgText, setMsgText] = useState('');
  const [attachmentUrl, setAttachmentUrl] = useState('');
  const [replyTo, setReplyTo] = useState<MessageRow | null>(null);
  const [sending, setSending] = useState(false);
  const [startingChat, setStartingChat] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  const userMap = new Map(data.users.map((u) => [u.id, u]));

  const loadMessages = useCallback(async () => {
    if (!data.currentUser) return;
    const res = await apiFetch('/api/messages');
    if (res.ok) {
      const parsed = await safeReadJson<{
        conversations?: ConversationRow[];
        members?: MemberRow[];
        messages?: MessageRow[];
      }>(res);
      if (!parsed.data) return;
      const json = parsed.data;
      const loadedConvs: ConversationRow[] = json.conversations || [];
      const loadedMembers: MemberRow[] = json.members || [];
      setConversations(loadedConvs);
      setMembers(loadedMembers);
      setMessages(json.messages || []);
      if (initialRecipientId) {
        const existingDm = loadedConvs.find((c) => {
          if (c.isGroup) return false;
          const mIds = loadedMembers
            .filter((m) => m.conversationId === c.id)
            .map((m) => m.userId);
          return (
            mIds.length === 2 &&
            mIds.includes(data.currentUser!.id) &&
            mIds.includes(initialRecipientId)
          );
        });
        if (existingDm) {
          setActiveConvId(existingDm.id);
          setSelectedParticipantIds([]);
          return;
        }
      }
      if (!initialRecipientId && loadedConvs.length > 0) {
        setActiveConvId((prev) => prev ?? loadedConvs[0].id);
      }
    }
  }, [apiFetch, data.currentUser, initialRecipientId]);

  useEffect(() => {
    if (!data.currentUser) return;
    let cancelled = false;
    apiFetch('/api/messages')
      .then(async (res) => {
        if (!res.ok || cancelled) return;
        const parsed = await safeReadJson<{
          conversations?: ConversationRow[];
          members?: MemberRow[];
          messages?: MessageRow[];
        }>(res);
        if (cancelled || !parsed.data) return;
        const json = parsed.data;
        const loadedConvs: ConversationRow[] = json.conversations || [];
        const loadedMembers: MemberRow[] = json.members || [];
        setConversations(loadedConvs);
        setMembers(loadedMembers);
        setMessages(json.messages || []);
        if (initialRecipientId) {
          const existingDm = loadedConvs.find((c) => {
            if (c.isGroup) return false;
            const mIds = loadedMembers
              .filter((m) => m.conversationId === c.id)
              .map((m) => m.userId);
            return (
              mIds.length === 2 &&
              mIds.includes(data.currentUser!.id) &&
              mIds.includes(initialRecipientId)
            );
          });
          if (existingDm) {
            setActiveConvId(existingDm.id);
            setSelectedParticipantIds([]);
            return;
          }
        }
        if (!initialRecipientId && loadedConvs.length > 0) {
          setActiveConvId((prev) => prev ?? loadedConvs[0].id);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [apiFetch, data.currentUser, initialRecipientId]);

  useEffect(() => {
    if (!data.currentUser || !authUser?.id) return;
    const supabase = createSupabaseBrowserClient();
    if (!supabase) return;
    const channel = supabase
      .channel(`sq_messages_live_${data.currentUser.id}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'messages',
        },
        () => {
          void loadMessages();
        }
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [data.currentUser, authUser?.id, loadMessages]);

  const activeMsgsCount = activeConvId
    ? messages.filter((m) => m.conversationId === activeConvId).length
    : 0;

  useEffect(() => {
    if (!activeConvId) return;
    const reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    messagesEndRef.current?.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'end' });
  }, [activeConvId, activeMsgsCount]);

  if (!data.currentUser) {
    return (
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-8 text-center space-y-3">
        <MessageSquare className="w-8 h-8 text-blue-500 mx-auto" />
        <h2 className="font-display text-lg font-semibold">Direct Messaging</h2>
        <p className="text-xs text-slate-500 max-w-md mx-auto">
          Sign in to send private 1-to-1 and group messages with configurable privacy controls.
        </p>
        <div className="flex items-center justify-center gap-2 pt-1">
          <button
            type="button"
            onClick={() => openAuthModal('signin')}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-medium"
          >
            <LogIn className="w-3.5 h-3.5" />
            <span>Sign In</span>
          </button>
          <button
            type="button"
            onClick={() => openAuthModal('register')}
            className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium"
          >
            Create Account
          </button>
        </div>
      </div>
    );
  }

  const myMemberByConv = new Map(
    members.filter((m) => m.userId === data.currentUser?.id).map((m) => [m.conversationId, m])
  );

  const visibleConversations = conversations.filter((c) => {
    const myMem = myMemberByConv.get(c.id);
    if (!showArchived && myMem?.archived) return false;
    if (convSearch.trim()) {
      const q = convSearch.toLowerCase();
      const others = members
        .filter((m) => m.conversationId === c.id && m.userId !== data.currentUser?.id)
        .map((m) => userMap.get(m.userId)?.displayName || '')
        .join(' ');
      if (!(c.title || '').toLowerCase().includes(q) && !others.toLowerCase().includes(q)) {
        return false;
      }
    }
    return true;
  });

  const getConvUnreadCount = (convId: number) => {
    const myMem = myMemberByConv.get(convId);
    if (!myMem || myMem.archived) return 0;
    const lastReadMs = myMem.lastReadAt ? new Date(myMem.lastReadAt).getTime() : 0;
    return messages.filter(
      (m) =>
        m.conversationId === convId &&
        m.senderId !== data.currentUser?.id &&
        new Date(m.createdAt).getTime() > lastReadMs
    ).length;
  };

  const totalUnreadMessages = conversations.reduce((sum, c) => sum + getConvUnreadCount(c.id), 0);

  const handleStartConversation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (startingChat) return;
    setErrorMsg(null);
    setStatusMsg(null);
    if (selectedParticipantIds.length === 0) {
      setErrorMsg('Select at least one member to message.');
      return;
    }
    setStartingChat(true);
    try {
      const res = await apiFetch('/api/messages', {
        method: 'POST',
        body: JSON.stringify({
          action: 'start_conversation',
          participantIds: selectedParticipantIds,
          isGroup: selectedParticipantIds.length > 1 || Boolean(groupTitle.trim()),
          title: groupTitle.trim() || undefined,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(json.error || 'Could not start conversation.');
        return;
      }
      setGroupTitle('');
      setSelectedParticipantIds([]);
      setActiveConvId(json.conversation.id);
      await loadMessages();
      if (onRefresh) await onRefresh();
    } finally {
      setStartingChat(false);
    }
  };

  const handleSelectConversation = async (convId: number) => {
    setActiveConvId(convId);
    setReplyTo(null);
    setErrorMsg(null);
    const res = await apiFetch('/api/messages', {
      method: 'POST',
      body: JSON.stringify({ action: 'mark_read', conversationId: convId }),
    });
    if (res.ok) {
      await loadMessages();
      if (onRefresh) await onRefresh();
    }
  };

  const handleMarkAllRead = async () => {
    setErrorMsg(null);
    const res = await apiFetch('/api/messages', {
      method: 'POST',
      body: JSON.stringify({ action: 'mark_all_read' }),
    });
    if (res.ok) {
      setStatusMsg('All conversations marked as read.');
      await loadMessages();
      if (onRefresh) await onRefresh();
    } else {
      setErrorMsg('Could not mark conversations as read.');
    }
  };

  const handleToggleConvFlag = async (action: 'toggle_mute' | 'toggle_archive') => {
    if (!activeConvId) return;
    setErrorMsg(null);
    const res = await apiFetch('/api/messages', {
      method: 'POST',
      body: JSON.stringify({ action, conversationId: activeConvId }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      setErrorMsg(json.error || 'Could not update conversation settings.');
      return;
    }
    await loadMessages();
  };

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeConvId || !msgText.trim() || sending) return;
    setSending(true);
    setErrorMsg(null);
    try {
      const res = await apiFetch('/api/messages', {
        method: 'POST',
        body: JSON.stringify({
          action: 'send_message',
          conversationId: activeConvId,
          body: msgText,
          replyToId: replyTo?.id ?? null,
          attachmentUrl: attachmentUrl.trim() || null,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok) {
        setMsgText('');
        setAttachmentUrl('');
        setReplyTo(null);
        await loadMessages();
        if (onRefresh) await onRefresh();
      } else {
        setErrorMsg(json.error || 'Could not send message.');
      }
    } finally {
      setSending(false);
    }
  };

  const handleReportMessage = async (msgId: number) => {
    const res = await apiFetch('/api/messages', {
      method: 'POST',
      body: JSON.stringify({
        action: 'report_message',
        messageId: msgId,
        reason: 'Reported abusive direct message',
      }),
    });
    const json = await res.json().catch(() => ({}));
    if (res.ok) {
      setStatusMsg('Message reported for moderation review.');
      if (onRefresh) await onRefresh();
    } else {
      setErrorMsg(json.error || 'Could not submit abuse report.');
    }
  };

  const activeMsgs = messages.filter((m) => m.conversationId === activeConvId);
  const activeConvMem = activeConvId ? myMemberByConv.get(activeConvId) : null;
  const msgById = new Map(activeMsgs.map((m) => [m.id, m]));

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <h1 className="font-display text-2xl font-bold flex items-center gap-2.5">
          <MessageSquare className="w-6 h-6 text-blue-500" />
          <span>Direct Messages & Group Chats</span>
        </h1>
        <div className="flex flex-wrap items-center gap-3">
          {totalUnreadMessages > 0 && (
            <button
              type="button"
              onClick={handleMarkAllRead}
              className="px-3 py-1 rounded-lg border border-blue-500/40 bg-blue-500/10 text-blue-600 dark:text-blue-400 text-xs font-medium hover:bg-blue-500/20"
            >
              Mark All Read ({totalUnreadMessages})
            </button>
          )}
          <label className="inline-flex items-center gap-2 text-xs text-slate-500 cursor-pointer">
            <input
              type="checkbox"
              checked={showArchived}
              onChange={(e) => setShowArchived(e.target.checked)}
            />
            <span>Show Archived</span>
          </label>
        </div>
      </div>

      {errorMsg && (
        <div className="px-4 py-2 rounded-lg border border-rose-500/30 bg-rose-500/10 text-xs text-rose-600 dark:text-rose-400">
          {errorMsg}
        </div>
      )}
      {statusMsg && (
        <div className="px-4 py-2 rounded-lg border border-blue-500/30 bg-blue-500/10 text-xs text-blue-600 dark:text-blue-400">
          {statusMsg}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-4 space-y-4">
          <form
            onSubmit={handleStartConversation}
            className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 space-y-2.5"
          >
            <p className="text-xs font-semibold">Start 1-to-1 or Group Chat</p>
            <div className="max-h-36 overflow-y-auto space-y-1 p-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17]">
              {data.users
                .filter((u) => u.id !== data.currentUser?.id)
                .map((u) => {
                  const checked = selectedParticipantIds.includes(u.id);
                  const privacy = u.messagePrivacy || 'everyone';
                  const isFriend = data.friendships.some(
                    (f) => f.status === 'accepted' && (f.requesterId === u.id || f.addresseeId === u.id)
                  );
                  const disabled = privacy === 'nobody' || (privacy === 'friends' && !isFriend);
                  return (
                    <label
                      key={u.id}
                      className={`flex items-center justify-between gap-2 text-xs py-0.5 ${
                        disabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'
                      }`}
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <input
                          type="checkbox"
                          disabled={disabled}
                          checked={checked}
                          onChange={() =>
                            setSelectedParticipantIds((prev) =>
                              checked ? prev.filter((id) => id !== u.id) : [...prev, u.id]
                            )
                          }
                        />
                        <span className="truncate">{u.displayName} (@{u.handle})</span>
                      </span>
                      <span className="text-[10px] font-mono text-slate-400 shrink-0">
                        {privacy === 'friends' && !isFriend ? 'friends only' : privacy}
                      </span>
                    </label>
                  );
                })}
            </div>
            <input
              type="text"
              value={groupTitle}
              onChange={(e) => setGroupTitle(e.target.value)}
              placeholder="Optional group chat title"
              className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-2.5 py-1.5 text-xs"
            />
            <button
              type="submit"
              disabled={startingChat}
              className="w-full py-2 rounded-lg bg-blue-600 disabled:opacity-50 text-white text-xs font-medium"
            >
              {startingChat ? 'Opening...' : `Open Chat (${selectedParticipantIds.length} selected)`}
            </button>
          </form>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-hidden">
            <div className="p-2.5 border-b border-slate-200 dark:border-slate-800">
              <input
                type="text"
                value={convSearch}
                onChange={(e) => setConvSearch(e.target.value)}
                placeholder="Search conversations..."
                className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-2.5 py-1.5 text-xs"
              />
            </div>
            <div className="divide-y divide-slate-200 dark:divide-slate-800">
              {visibleConversations.length === 0 ? (
                <p className="p-4 text-xs text-slate-500">No conversations match.</p>
              ) : (
                visibleConversations.map((c) => {
                  const others = members
                    .filter((m) => m.conversationId === c.id && m.userId !== data.currentUser?.id)
                    .map((m) => userMap.get(m.userId)?.displayName || `User #${m.userId}`);
                  const mem = myMemberByConv.get(c.id);
                  const unread = getConvUnreadCount(c.id);
                  return (
                    <button
                      type="button"
                      key={c.id}
                      onClick={() => handleSelectConversation(c.id)}
                      className={`w-full text-start p-3.5 text-xs flex items-center justify-between gap-2 ${
                        activeConvId === c.id ? 'bg-blue-600/10 text-blue-500 font-semibold' : ''
                      }`}
                    >
                      <span className="truncate">
                        {c.title || others.join(', ') || `Conversation #${c.id}`}
                      </span>
                      <span className="flex items-center gap-1.5 shrink-0">
                        {unread > 0 && (
                          <span className="px-1.5 py-0.5 rounded bg-blue-600 text-white text-[10px] font-mono tabular-nums">
                            {unread}
                          </span>
                        )}
                        <span className="text-[11px] font-mono text-slate-400">
                          {mem?.muted ? 'Muted' : mem?.archived ? 'Archived' : c.isGroup ? 'Group' : ''}
                        </span>
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>

        <div className="lg:col-span-8 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 flex flex-col min-h-[460px]">
          {activeConvId && (() => {
            const activeConv = conversations.find((c) => c.id === activeConvId);
            const activeConvOthers = members
              .filter((m) => m.conversationId === activeConvId && m.userId !== data.currentUser?.id)
              .map((m) => userMap.get(m.userId)?.displayName || `User #${m.userId}`);
            return (
            <div className="flex items-center justify-between pb-3 mb-3 border-b border-slate-200 dark:border-slate-800 text-xs">
              <span className="font-semibold truncate">
                {activeConv?.title || activeConvOthers.join(', ') || `Conversation #${activeConvId}`}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleToggleConvFlag('toggle_mute')}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700"
                >
                  <VolumeX className="w-3.5 h-3.5" />
                  <span>{activeConvMem?.muted ? 'Unmute' : 'Mute'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleToggleConvFlag('toggle_archive')}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700"
                >
                  <Archive className="w-3.5 h-3.5" />
                  <span>{activeConvMem?.archived ? 'Unarchive' : 'Archive'}</span>
                </button>
              </div>
            </div>
            );
          })()}

          <div className="flex-1 max-h-[52vh] space-y-3 overflow-y-auto mb-4 pe-1">
            {activeMsgs.length === 0 ? (
              <p className="text-xs text-slate-500">Select or start a conversation to exchange messages.</p>
            ) : (
              activeMsgs.map((m) => {
                const isMine = m.senderId === data.currentUser?.id;
                const sender = userMap.get(m.senderId);
                const parentMsg = m.replyToId ? msgById.get(m.replyToId) : null;
                return (
                  <div
                    key={m.id}
                    className={`max-w-[82%] rounded-xl p-3 text-xs space-y-1 ${
                      isMine
                        ? 'ms-auto bg-blue-600 text-white'
                        : 'bg-slate-100 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-4 opacity-80">
                      <span className="font-semibold">{sender?.displayName || 'Member'}</span>
                      <div className="flex items-center gap-2">
                        <button type="button" onClick={() => setReplyTo(m)} aria-label="Reply to message" title="Reply">
                          <Reply className="w-3 h-3" />
                        </button>
                        {!isMine && (
                          <button type="button" onClick={() => handleReportMessage(m.id)} aria-label="Report abusive message" title="Report abuse">
                            <Flag className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    </div>
                    {parentMsg && (
                      <div className="p-1.5 rounded bg-black/15 text-[11px] opacity-90 truncate">
                        Replying to: {parentMsg.body}
                      </div>
                    )}
                    <p>{m.body}</p>
                    {(() => {
                      const safeAttachmentUrl = sanitizeHttpUrl(m.attachmentUrl, 400);
                      return safeAttachmentUrl ? (
                        <a
                          href={safeAttachmentUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 underline text-[11px]"
                        >
                          <ExternalLink className="w-3 h-3" />
                          <span>Attachment</span>
                        </a>
                      ) : null;
                    })()}
                  </div>
                );
              })
            )}
            <div ref={messagesEndRef} />
          </div>

          {activeConvId && (
            <form onSubmit={handleSendMessage} className="space-y-2 pt-3 border-t border-slate-200 dark:border-slate-800">
              {replyTo && (
                <div className="flex items-center justify-between text-[11px] px-2.5 py-1 rounded bg-blue-500/10 text-blue-600 dark:text-blue-400">
                  <span className="truncate">Replying to: {replyTo.body}</span>
                  <button type="button" onClick={() => setReplyTo(null)}>Cancel</button>
                </div>
              )}
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  aria-label="Private message"
                  value={msgText}
                  onChange={(e) => setMsgText(e.target.value)}
                  placeholder="Write a private message..."
                  className="flex-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-xs"
                />
                <input
                  type="url"
                  aria-label="Optional clip or link URL"
                  value={attachmentUrl}
                  onChange={(e) => setAttachmentUrl(e.target.value)}
                  placeholder="Optional clip/link URL"
                  className="sm:w-44 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-xs"
                />
                <button
                  type="submit"
                  disabled={sending}
                  className="px-4 py-2 rounded-lg bg-blue-600 disabled:opacity-50 text-white text-xs font-medium inline-flex items-center gap-1.5 shrink-0"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>{sending ? 'Sending...' : 'Send'}</span>
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}

function resolveNotificationNav(type: string, linkPath?: string | null): NavSection {
  const [rawPath, queryPart] = (linkPath || '').split('?');
  const tabParam = queryPart ? new URLSearchParams(queryPart).get('tab')?.toLowerCase() : null;
  const path = `${rawPath} ${tabParam || ''}`.toLowerCase();
  if (path.includes('fixloop') || type.includes('issue')) return 'fixloop';
  if (path.includes('developers') || type.includes('release') || type.includes('linked_asset')) return 'developers';
  if (path.includes('workspace') || type.includes('asset') || type.includes('managed')) return 'workspace';
  if (path.includes('discover')) return 'discover';
  if (path.includes('servers') || type.includes('server') || type.includes('organization')) return 'servers';
  if (path.includes('messages') || type.includes('message')) return 'messages';
  if (path.includes('communities') || type.includes('event') || type.includes('community') || type.includes('ticket') || type.includes('moderation')) return 'communities';
  if (path.includes('creators') || path.includes('campaigns') || type.includes('campaign')) return 'creators';
  return 'social';
}

export function NotificationsView({
  data,
  onRefresh,
  onNavigate,
}: {
  data: BootstrapPayload;
  onRefresh: () => Promise<void>;
  onNavigate?: (nav: NavSection, extraParams?: Record<string, string | null>) => void;
}) {
  const { apiFetch, pushToast } = useAuth();
  const [filter, setFilter] = useState<'all' | 'unread' | 'issues' | 'releases' | 'social'>('all');
  const [showPrefs, setShowPrefs] = useState(false);
  const [savingPrefs, setSavingPrefs] = useState(false);
  const [prefs, setPrefs] = useState<Record<string, boolean>>({
    followers: data.currentUser?.notificationPrefs?.followers ?? true,
    friends: data.currentUser?.notificationPrefs?.friends ?? true,
    messages: data.currentUser?.notificationPrefs?.messages ?? true,
    mentions: data.currentUser?.notificationPrefs?.mentions ?? true,
    issues: data.currentUser?.notificationPrefs?.issues ?? true,
    releases: data.currentUser?.notificationPrefs?.releases ?? true,
    events: data.currentUser?.notificationPrefs?.events ?? true,
  });

  const currentNotifPrefs = data.currentUser?.notificationPrefs;
  useEffect(() => {
    if (!currentNotifPrefs) return;
    const timer = window.setTimeout(() => {
      setPrefs({
        followers: currentNotifPrefs.followers ?? true,
        friends: currentNotifPrefs.friends ?? true,
        messages: currentNotifPrefs.messages ?? true,
        mentions: currentNotifPrefs.mentions ?? true,
        issues: currentNotifPrefs.issues ?? true,
        releases: currentNotifPrefs.releases ?? true,
        events: currentNotifPrefs.events ?? true,
      });
    }, 0);
    return () => window.clearTimeout(timer);
  }, [data.currentUser?.id, currentNotifPrefs]);

  const handleMarkRead = async (notificationId?: number) => {
    await apiFetch('/api/ecosystem', {
      method: 'POST',
      body: JSON.stringify(
        notificationId
          ? { action: 'mark_notifications_read', notificationId }
          : { action: 'mark_notifications_read' }
      ),
    });
    pushToast(notificationId ? 'Notification marked as read.' : 'All notifications marked as read.', 'info');
    await onRefresh();
  };

  const handleClearRead = async () => {
    const res = await apiFetch('/api/ecosystem', {
      method: 'POST',
      body: JSON.stringify({ action: 'clear_read_notifications' }),
    });
    if (res.ok) {
      pushToast('Cleared all read notifications.', 'info');
      await onRefresh();
    }
  };

  const handleSavePrefs = async () => {
    setSavingPrefs(true);
    try {
      const res = await apiFetch('/api/me', {
        method: 'PATCH',
        body: JSON.stringify({ notificationPrefs: prefs }),
      });
      if (res.ok) {
        pushToast('Notification preferences saved.', 'success');
        await onRefresh();
      } else {
        pushToast('Sign in to save notification preferences.', 'error');
      }
    } finally {
      setSavingPrefs(false);
    }
  };

  const filteredNotifs = data.notifications.filter((n) => {
    if (filter === 'unread') return !n.isRead;
    if (filter === 'issues') return n.type.includes('issue');
    if (filter === 'releases') return n.type.includes('release') || n.type.includes('resource');
    if (filter === 'social') return !n.type.includes('issue') && !n.type.includes('release');
    return true;
  });

  return (
    <div className="space-y-6 max-w-3xl">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <h1 className="font-display text-2xl font-bold flex items-center gap-2.5">
          <Bell className="w-6 h-6 text-blue-500" />
          <span>Notifications</span>
        </h1>
        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
          {data.currentUser && (
            <button
              type="button"
              onClick={() => setShowPrefs((prev) => !prev)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium"
            >
              <Sliders className="w-3.5 h-3.5" />
              <span>Preferences</span>
            </button>
          )}
          {data.notifications.some((n) => !n.isRead) && (
            <button
              type="button"
              onClick={() => handleMarkRead()}
              className="px-3.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium"
            >
              Mark All Read
            </button>
          )}
          {data.notifications.some((n) => n.isRead) && (
            <button
              type="button"
              onClick={handleClearRead}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-rose-500/10 hover:text-rose-500 text-xs font-medium"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Clear Read</span>
            </button>
          )}
        </div>
      </div>

      {showPrefs && data.currentUser && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 space-y-3 text-xs">
          <div className="flex items-center justify-between gap-2">
            <p className="font-semibold text-slate-900 dark:text-white">
              Alert Categories Enabled for @{data.currentUser.handle}
            </p>
            <button
              type="button"
              disabled={savingPrefs}
              onClick={handleSavePrefs}
              className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-medium disabled:opacity-50"
            >
              {savingPrefs ? 'Saving...' : 'Save Preferences'}
            </button>
          </div>
          <div className="flex flex-wrap gap-4">
            {Object.entries(prefs).map(([key, enabled]) => (
              <label key={key} className="inline-flex items-center gap-1.5 cursor-pointer capitalize">
                <input
                  type="checkbox"
                  checked={enabled}
                  onChange={(e) => setPrefs((prev) => ({ ...prev, [key]: e.target.checked }))}
                />
                <span>{key}</span>
              </label>
            ))}
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-1.5">
        {(
          [
            { id: 'all', label: 'All' },
            { id: 'unread', label: 'Unread' },
            { id: 'issues', label: 'FIXLOOP Issues' },
            { id: 'releases', label: 'Resource Releases' },
            { id: 'social', label: 'Social & Communities' },
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setFilter(t.id)}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
              filter === t.id
                ? 'border-blue-500 bg-blue-600 text-white'
                : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] text-slate-600 dark:text-slate-300'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] divide-y divide-slate-200 dark:divide-slate-800">
        {filteredNotifs.length === 0 ? (
          <p className="p-6 text-xs text-slate-500">
            No notifications in this filter. Issue updates, replies, friend requests, and resource releases will appear here.
          </p>
        ) : (
          filteredNotifs.map((n) => {
            const targetNav = resolveNotificationNav(n.type, n.linkPath);
            const [, queryPart] = (n.linkPath || '').split('?');
            const sp = queryPart ? new URLSearchParams(queryPart) : null;
            const extraParams: Record<string, string | null> = {};
            if (sp) {
              for (const key of ['issue', 'server', 'resource', 'community', 'campaign', 'dm', 'tab'] as const) {
                const v = sp.get(key);
                if (v) extraParams[key] = v;
              }
            }
            const hasExtraParams = Object.keys(extraParams).length > 0;
            return (
              <div
                key={n.id}
                className={`p-4 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                  n.isRead ? 'opacity-70' : 'bg-blue-500/[0.03]'
                }`}
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-slate-900 dark:text-white">{n.title}</span>
                    <span className="font-mono tabular-nums text-[11px] text-slate-400">
                      {new Date(n.createdAt).toLocaleDateString()}
                    </span>
                  </div>
                  <p className="text-slate-600 dark:text-slate-400">{n.body}</p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {!n.isRead && (
                    <button
                      type="button"
                      onClick={() => handleMarkRead(n.id)}
                      className="px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px]"
                    >
                      Mark Read
                    </button>
                  )}
                  {onNavigate && (
                    <button
                      type="button"
                      onClick={async () => {
                        if (!n.isRead) await handleMarkRead(n.id);
                        onNavigate(targetNav, hasExtraParams ? extraParams : undefined);
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-blue-600 hover:bg-blue-500 text-white text-[11px] font-medium"
                    >
                      <span>Open</span>
                      <ArrowUpRight className="w-3 h-3" />
                    </button>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}

const AVATAR_COLOR_SWATCHES = ['#2563EB', '#059669', '#D97706', '#DC2626', '#7C3AED', '#0F766E'];

function PlayerPassEditor({
  user,
  onSave,
}: {
  user: PlatformUser;
  onSave: (payload: Record<string, unknown>) => Promise<void>;
}) {
  const [displayNameDraft, setDisplayNameDraft] = useState(user.displayName);
  const [bioDraft, setBioDraft] = useState(user.bio || '');
  const [handleDraft, setHandleDraft] = useState(user.handle);
  const [avatarColor, setAvatarColor] = useState(user.avatarColor || '#2563EB');
  const [skillsRaw, setSkillsRaw] = useState((user.skills || []).join(', '));
  const [interestsRaw, setInterestsRaw] = useState((user.interests || []).join(', '));
  const [frameworksRaw, setFrameworksRaw] = useState((user.frameworks || []).join(', '));
  const [languagesRaw, setLanguagesRaw] = useState((user.languages || []).join(', '));
  const [passPublic, setPassPublic] = useState(user.playerPassPublic);
  const [privacyPrefs, setPrivacyPrefs] = useState(() =>
    sanitizePlayerPassPrivacy(user.playerPassPrivacy)
  );
  const [portfolioLinks, setPortfolioLinks] = useState<{ label: string; url: string }[]>(
    user.portfolioLinks || []
  );
  const [newLinkLabel, setNewLinkLabel] = useState('');
  const [newLinkUrl, setNewLinkUrl] = useState('');
  const [saving, setSaving] = useState(false);

  const handleAddLink = () => {
    const label = newLinkLabel.trim();
    const url = newLinkUrl.trim();
    if (!label || !/^https?:\/\/[^\s]+$/i.test(url)) return;
    setPortfolioLinks((prev) => [...prev.slice(0, 5), { label, url }]);
    setNewLinkLabel('');
    setNewLinkUrl('');
  };

  const togglePrivacyKey = (key: keyof typeof privacyPrefs) => {
    setPrivacyPrefs((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        if (saving) return;
        setSaving(true);
        try {
          await onSave({
            displayName: displayNameDraft.trim() || user.displayName,
            bio: bioDraft.trim(),
            handle: handleDraft.trim(),
            avatarColor,
            portfolioLinks,
            skills: skillsRaw.split(',').map((s) => s.trim()).filter(Boolean),
            interests: interestsRaw.split(',').map((s) => s.trim()).filter(Boolean),
            frameworks: frameworksRaw.split(',').map((s) => s.trim()).filter(Boolean),
            languages: languagesRaw.split(',').map((s) => s.trim()).filter(Boolean),
            playerPassPublic: passPublic,
            playerPassPrivacy: privacyPrefs,
          });
        } finally {
          setSaving(false);
        }
      }}
      className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 space-y-4 text-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
          Customize Player Pass Identity, Links, Stack &amp; Privacy
        </h2>
        <label className="inline-flex items-center gap-2 cursor-pointer font-medium">
          <input
            type="checkbox"
            checked={passPublic}
            onChange={(e) => setPassPublic(e.target.checked)}
          />
          <span>Public /pass/{user.playerPassSlug} Enabled</span>
        </label>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <span className="text-slate-500 block mb-1">Display Name</span>
          <input
            type="text"
            required
            value={displayNameDraft}
            onChange={(e) => setDisplayNameDraft(e.target.value)}
            className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2"
          />
        </div>
        <div>
          <span className="text-slate-500 block mb-1">@handle (lowercase letters, numbers, _)</span>
          <input
            type="text"
            value={handleDraft}
            onChange={(e) => setHandleDraft(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, ''))}
            className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 font-mono"
          />
        </div>
      </div>

      <div>
        <span className="text-slate-500 block mb-1">Public Bio</span>
        <textarea
          rows={2}
          value={bioDraft}
          onChange={(e) => setBioDraft(e.target.value)}
          placeholder="Tell communities, server owners, and fellow builders about your focus..."
          className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2"
        />
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
        <div>
          <span className="text-slate-500 block mb-1">Player Pass Accent Color</span>
          <div className="flex items-center gap-2 py-1">
            {AVATAR_COLOR_SWATCHES.map((hex) => (
              <button
                key={hex}
                type="button"
                onClick={() => setAvatarColor(hex)}
                aria-label={`Select color ${hex}`}
                className="w-7 h-7 rounded-lg flex items-center justify-center text-white border border-white/20"
                style={{ backgroundColor: hex }}
              >
                {avatarColor.toUpperCase() === hex ? <Check className="w-3.5 h-3.5" /> : null}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <span className="text-slate-500 block mb-1">Skills (comma-separated)</span>
          <input
            type="text"
            value={skillsRaw}
            onChange={(e) => setSkillsRaw(e.target.value)}
            className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2"
          />
        </div>
        <div>
          <span className="text-slate-500 block mb-1">Interests</span>
          <input
            type="text"
            value={interestsRaw}
            onChange={(e) => setInterestsRaw(e.target.value)}
            className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2"
          />
        </div>
        <div>
          <span className="text-slate-500 block mb-1">Frameworks</span>
          <input
            type="text"
            value={frameworksRaw}
            onChange={(e) => setFrameworksRaw(e.target.value)}
            className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2"
          />
        </div>
        <div>
          <span className="text-slate-500 block mb-1">Languages</span>
          <input
            type="text"
            value={languagesRaw}
            onChange={(e) => setLanguagesRaw(e.target.value)}
            className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2"
          />
        </div>
      </div>

      {/* Granular Section Privacy Controls */}
      <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-slate-700 dark:text-slate-300 font-semibold flex items-center gap-1.5">
            <Shield className="w-3.5 h-3.5 text-blue-500" />
            <span>Granular Public Pass Privacy Controls</span>
          </span>
          <span className="text-[11px] text-slate-500">
            Choose exactly which sections visitors see on /pass/{user.playerPassSlug} and member cards
          </span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
          {(
            [
              ['showBio', 'Show Bio'],
              ['showRoles', 'Show Roles & Stack'],
              ['showOAuthAccounts', 'Show Verified OAuth'],
              ['showPortfolioLinks', 'Show Self Links'],
              ['showCommunities', 'Show Communities'],
              ['showCredentials', 'Show Credentials & Badges'],
              ['showContributionLedger', 'Show Contribution Stats'],
              ['showProjectsAndAssets', 'Show Resources & 3D Assets'],
            ] as const
          ).map(([key, label]) => (
            <label
              key={key}
              className="flex items-center gap-2 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] cursor-pointer"
            >
              <input
                type="checkbox"
                checked={privacyPrefs[key]}
                onChange={() => togglePrivacyKey(key)}
              />
              <span className="text-slate-700 dark:text-slate-300">{label}</span>
            </label>
          ))}
        </div>
      </div>

      {/* Self-Declared Portfolio & Channel Links */}
      <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
        <span className="text-slate-700 dark:text-slate-300 font-semibold block">
          Self-Declared Portfolio &amp; Channel Links ({portfolioLinks.length}/6)
        </span>
        {portfolioLinks.length > 0 && (
          <div className="space-y-1.5">
            {portfolioLinks.map((lnk, idx) => (
              <div
                key={`${lnk.url}-${idx}`}
                className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800"
              >
                <div className="min-w-0 truncate">
                  <strong className="text-slate-900 dark:text-white">{lnk.label}</strong>
                  <span className="text-slate-500 font-mono ms-2">{lnk.url}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setPortfolioLinks((prev) => prev.filter((_, i) => i !== idx))}
                  className="text-slate-400 hover:text-rose-500 shrink-0"
                  title="Remove link"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
        <div className="grid grid-cols-1 sm:grid-cols-5 gap-2">
          <input
            type="text"
            value={newLinkLabel}
            onChange={(e) => setNewLinkLabel(e.target.value)}
            placeholder="Label (GitHub / Tebex / Discord)"
            className="sm:col-span-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-1.5"
          />
          <input
            type="url"
            value={newLinkUrl}
            onChange={(e) => setNewLinkUrl(e.target.value)}
            placeholder="https://github.com/yourhandle"
            className="sm:col-span-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-1.5 font-mono"
          />
          <button
            type="button"
            onClick={handleAddLink}
            disabled={portfolioLinks.length >= 6 || !newLinkLabel.trim() || !/^https?:\/\//i.test(newLinkUrl.trim())}
            className="inline-flex items-center justify-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 px-3 py-1.5 font-medium"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add Link</span>
          </button>
        </div>
      </div>

      <button
        type="submit"
        disabled={saving}
        className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-medium disabled:opacity-50"
      >
        {saving ? 'Saving...' : 'Save Player Pass Details'}
      </button>
    </form>
  );
}

export function ProfilePassView({
  data,
  onRefresh,
  onNavigate,
}: {
  data: BootstrapPayload;
  onRefresh: () => Promise<void>;
  onNavigate?: (nav: NavSection, extraParams?: Record<string, string | null>) => void;
}) {
  const { apiFetch, openAuthModal, pushToast } = useAuth();
  const user = data.currentUser;
  const userCreds = user ? data.credentials.filter((c) => c.userId === user.id) : data.credentials;

  const [targetCredUserId, setTargetCredUserId] = useState<string>(String(data.users[0]?.id || ''));
  const resolvedCredUserId = targetCredUserId || String(user?.id || data.users[0]?.id || '');
  const [credTitle, setCredTitle] = useState('');
  const [credScope, setCredScope] = useState('Community Participation, Roleplay History');
  const [feedback, setFeedback] = useState<string | null>(null);

  const ledger = user
    ? computeContributionLedger({
        userId: user.id,
        issues: data.issues,
        fixVerifications: data.fixVerifications,
        compatibilityTests: data.compatibilityTests,
        benchmarks: data.resourceBenchmarks || [],
        resources: data.resources,
        credentials: data.credentials,
        communityCount: data.communityMemberships.length,
      })
    : null;

  const followedServerIds = new Set(
    data.follows.filter((f) => f.targetType === 'server').map((f) => f.targetId)
  );
  const watchedResourceIds = new Set(
    data.follows.filter((f) => f.targetType === 'resource').map((f) => f.targetId)
  );
  const bookmarkedPostIds = new Set(
    data.userReactions.filter((r) => r.type === 'bookmark').map((r) => r.postId)
  );
  const myVotedIssueIds = new Set(
    user ? (data.issueVotes || []).filter((v) => v.userId === user.id).map((v) => v.issueId) : []
  );

  const savedServers = data.servers.filter((s) => followedServerIds.has(s.id));
  const watchedResources = data.resources.filter((r) => watchedResourceIds.has(r.id));
  const savedPosts = data.posts.filter((p) => bookmarkedPostIds.has(p.id));
  const upvotedIssues = data.issues.filter((i) => myVotedIssueIds.has(i.id));
  const [failedPreviewIds, setFailedPreviewIds] = useState<Record<number, boolean>>({});
  const myCollabAssetIds = new Set(
    user
      ? (data.assetCollaborators || []).filter((c) => c.userId === user.id).map((c) => c.assetProjectId)
      : []
  );
  const myPortfolioAssets = user
    ? data.assetProjects.filter((a) => a.ownerId === user.id || myCollabAssetIds.has(a.id))
    : data.assetProjects.filter(
        (a) => a.visibility === 'public' && (a.reviewStatus === 'published' || a.status === 'published')
      );

  const [syncingOAuthKey, setSyncingOAuthKey] = useState<string | null>(null);
  const oauthProvidersConfig = [
    { key: 'discord_oauth', provider: 'Discord OAuth2', label: 'Discord' },
    { key: 'github_oauth', provider: 'GitHub OAuth', label: 'GitHub' },
    { key: 'twitch_oauth', provider: 'Twitch OAuth', label: 'Twitch' },
    { key: 'youtube_oauth', provider: 'YouTube OAuth', label: 'YouTube' },
  ] as const;

  const myIntegrationsMap = new Map(
    data.integrations
      .filter((i) => user && i.userId === user.id && (OAUTH_VERIFIED_PROVIDERS as readonly string[]).includes(i.provider))
      .map((i) => [i.provider, i])
  );
  const myConnectedOAuth = oauthProvidersConfig.filter(
    (p) => myIntegrationsMap.get(p.provider)?.status === 'connected'
  );
  const activeCommunities = data.communityMemberships
    .filter((m) => m.status === 'active')
    .map((m) => ({
      membership: m,
      community: data.communities.find((c) => c.id === m.communityId) || null,
    }))
    .filter((row) => row.community && row.community.visibility !== 'private');

  const myPublishedAssetsCount = myPortfolioAssets.filter(
    (a) => a.visibility === 'public' && (a.reviewStatus === 'published' || a.status === 'published')
  ).length;
  const myVerifiedSubsCount = user
    ? data.campaignSubmissions.filter((s) => s.participantUserId === user.id && s.status === 'verified').length
    : 0;
  const myAchievements = user && ledger
    ? computeVerifiedPlayerAchievements({
        fixesVerified: ledger.fixesVerified,
        issuesReported: ledger.issuesReported,
        compatTestsRun: ledger.compatTestsRun,
        resmonBenchmarksLogged: ledger.resmonBenchmarksLogged,
        resourcesMaintained: ledger.resourcesMaintained,
        publishedAssetsCount: myPublishedAssetsCount,
        verifiedCampaignEntriesCount: myVerifiedSubsCount,
        activePublicCommunityCount: activeCommunities.length,
        oauthProviders: myConnectedOAuth.map((p) => p.label),
      })
    : [];

  const handleSyncOAuthProvider = async (key: string) => {
    setSyncingOAuthKey(key);
    try {
      const res = await apiFetch('/api/integrations/status', {
        method: 'POST',
        body: JSON.stringify({ key, action: 'test' }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.ok) {
        pushToast(json.error || json.message || 'Unable to sync OAuth account.', 'error');
        return;
      }
      pushToast(json.message || 'OAuth account synced and verified.', 'success');
      await onRefresh();
    } finally {
      setSyncingOAuthKey(null);
    }
  };

  const handleToggleConsent = async (credentialId: number, revoke = false) => {
    await apiFetch('/api/ecosystem', {
      method: 'POST',
      body: JSON.stringify({ action: 'toggle_credential_consent', credentialId, revoke }),
    });
    await onRefresh();
  };

  const handleSavePass = async (payload: Record<string, unknown>) => {
    const res = await apiFetch('/api/me', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
    const json = await res.json().catch(() => ({}));
    if (res.ok) {
      setFeedback('Player Pass details updated.');
      pushToast('Player Pass updated.', 'success');
      await onRefresh();
    } else {
      setFeedback(json.error || 'Unable to update Player Pass details.');
    }
  };

  const handleIssueCredential = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!credTitle.trim() || !resolvedCredUserId) return;
    const res = await apiFetch('/api/ecosystem', {
      method: 'POST',
      body: JSON.stringify({
        action: 'issue_credential',
        targetUserId: Number(resolvedCredUserId),
        title: credTitle,
        scope: credScope.split(',').map((s) => s.trim()).filter(Boolean),
      }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      setFeedback(json.error || 'Sign in as a community, server, organization, or resource owner to issue credentials.');
      return;
    }
    setCredTitle('');
    setFeedback('Scoped credential issued.');
    await onRefresh();
  };

  const canIssueCredentials = Boolean(
    user &&
      (user.roles.some((r) => r === 'SIDEQUEST Moderator' || r === 'SIDEQUEST Administrator') ||
        data.servers.some((s) => s.ownerId === user.id) ||
        data.communities.some((c) => c.ownerId === user.id) ||
        data.organizations.some((o) => o.ownerId === user.id) ||
        data.organizationMembers.some((m) => m.userId === user.id) ||
        data.resources.some((r) => r.developerId === user.id))
  );

  return (
    <div className="space-y-6 max-w-4xl">
      {feedback && (
        <div className="px-4 py-2 rounded-lg border border-blue-500/30 bg-blue-500/10 text-xs text-blue-600 dark:text-blue-400">
          {feedback}
        </div>
      )}

      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <div
              className="w-14 h-14 rounded-xl flex items-center justify-center text-lg font-bold text-white shrink-0"
              style={{ backgroundColor: user?.avatarColor || '#2563EB' }}
            >
              {(user?.displayName || 'SQ').slice(0, 2).toUpperCase()}
            </div>
            <div>
              <h1 className="font-display text-xl font-bold text-slate-900 dark:text-white">
                {user?.displayName || 'Guest Explorer'} — Player Pass
              </h1>
              <p className="text-xs font-mono text-blue-500">
                {user ? `@${user.handle} · /pass/${user.playerPassSlug}` : 'Sign in to claim your portable Player Pass'}
              </p>
            </div>
          </div>
          {user ? (
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  const passUrl = `${window.location.origin}/pass/${user.playerPassSlug}`;
                  void copyTextToClipboard(passUrl).then((ok) => {
                    pushToast(
                      ok ? 'Copied public Player Pass link.' : 'Unable to copy link automatically.',
                      ok ? 'info' : 'error'
                    );
                  });
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium shrink-0"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>Copy Link</span>
              </button>
              <a
                href={`/pass/${user.playerPassSlug}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium shrink-0"
              >
                <span>Open Public Pass</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
          ) : (
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => openAuthModal('register')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium"
              >
                <LogIn className="w-3.5 h-3.5" />
                <span>Claim Player Pass</span>
              </button>
            </div>
          )}
        </div>
        <p className="text-sm text-slate-600 dark:text-slate-300">
          {user?.bio ||
            'One portable identity across FiveM communities. You control consent, visibility, duration, and revocation. SIDEQUEST never claims unverified Rockstar, PlayStation, or Xbox account ownership.'}
        </p>
        {user && (user.portfolioLinks || []).length > 0 && (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="text-slate-500">Self-Declared Links:</span>
            {user.portfolioLinks.map((lnk, idx) => {
              const safePortfolioUrl = sanitizeHttpUrl(lnk.url, 300);
              if (!safePortfolioUrl) return null;
              return (
                <a
                  key={`${safePortfolioUrl}-${idx}`}
                  href={safePortfolioUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 hover:border-blue-500 text-blue-600 dark:text-blue-400"
                >
                  <span>{lnk.label}</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              );
            })}
          </div>
        )}
        {user && ledger && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-3 border-t border-slate-200 dark:border-slate-800 text-xs">
            <div>
              <span className="text-slate-500 block">Fixes Verified</span>
              <span className="font-mono font-bold text-base tabular-nums text-emerald-500">{ledger.fixesVerified}</span>
            </div>
            <div>
              <span className="text-slate-500 block">Reports Submitted</span>
              <span className="font-mono font-bold text-base tabular-nums">{ledger.issuesReported}</span>
            </div>
            <div>
              <span className="text-slate-500 block">Compat &amp; Resmon Runs</span>
              <span className="font-mono font-bold text-base tabular-nums">
                {ledger.compatTestsRun + ledger.resmonBenchmarksLogged}
              </span>
            </div>
            <div>
              <span className="text-slate-500 block">Resources Maintained</span>
              <span className="font-mono font-bold text-base tabular-nums">{ledger.resourcesMaintained}</span>
            </div>
          </div>
        )}
      </div>

      {/* OAuth Connections & Live Sync */}
      {user && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 space-y-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-500" />
                <span>OAuth-Verified Accounts &amp; Live Sync</span>
              </h2>
              <p className="text-slate-500 mt-0.5">
                OAuth-verified accounts are cryptographically confirmed via provider handshakes and separated from self-declared links.
              </p>
            </div>
            {onNavigate && (
              <button
                type="button"
                onClick={() => onNavigate('settings')}
                className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 font-medium shrink-0"
              >
                Manage OAuth in Settings
              </button>
            )}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {oauthProvidersConfig.map((p) => {
              const row = myIntegrationsMap.get(p.provider);
              const connected = row?.status === 'connected' && Boolean(row.providerUsername);
              const badge = data.publicOAuthBadges?.[user.id]?.find(
                (b) => b.provider === p.provider
              );
              const isLive = Boolean(badge?.isLive || row?.config?.streamLive);
              const profileUrl = badge?.profileUrl || null;
              return (
                <div
                  key={p.key}
                  className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="font-semibold text-slate-900 dark:text-white">{p.label}</span>
                      {connected ? (
                        <span className="inline-flex items-center gap-1 text-[10px] font-mono text-emerald-500">
                          <CheckCircle2 className="w-3 h-3" />
                          Verified
                        </span>
                      ) : (
                        <span className="text-[10px] font-mono text-slate-500">Not connected</span>
                      )}
                      {isLive && (
                        <span className="px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-500 font-mono text-[10px] font-semibold">
                          LIVE
                        </span>
                      )}
                    </div>
                    {connected && profileUrl ? (
                      <a
                        href={profileUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="font-mono text-[11px] text-blue-500 hover:underline inline-flex items-center gap-1 truncate mt-0.5"
                      >
                        <span className="truncate">{badge?.label || row?.providerUsername}</span>
                        <ExternalLink className="w-3 h-3 shrink-0" />
                      </a>
                    ) : (
                      <p className="font-mono text-[11px] text-slate-500 truncate mt-0.5">
                        {connected ? row?.providerUsername : 'Connect via OAuth in Settings'}
                      </p>
                    )}
                  </div>
                  {connected ? (
                    <button
                      type="button"
                      disabled={syncingOAuthKey !== null}
                      onClick={() => handleSyncOAuthProvider(p.key)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 font-medium shrink-0 disabled:opacity-50"
                    >
                      <RefreshCw className={`w-3 h-3 ${syncingOAuthKey === p.key ? 'animate-spin' : ''}`} />
                      <span>Sync</span>
                    </button>
                  ) : onNavigate ? (
                    <button
                      type="button"
                      onClick={() => onNavigate('settings')}
                      className="px-2.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-medium shrink-0"
                    >
                      Connect
                    </button>
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Database-Verified Achievements & Active Public Communities */}
      {user && (myAchievements.length > 0 || activeCommunities.length > 0) && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-3 text-xs">
            <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
              <Award className="w-4 h-4 text-amber-500" />
              <span>Database-Verified Achievements ({myAchievements.length})</span>
            </h2>
            {myAchievements.length === 0 ? (
              <p className="text-slate-500">
                Verify fixes in FIXLOOP, log compat runs, publish assets, or connect multiple OAuth accounts to earn verified badges.
              </p>
            ) : (
              <div className="space-y-2">
                {myAchievements.map((ach) => (
                  <div key={ach.id} className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17]">
                    <p className="font-semibold text-slate-900 dark:text-white">{ach.title}</p>
                    <p className="text-[11px] text-slate-500">{ach.verificationSource}</p>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-3 text-xs">
            <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
              <UserCheck className="w-4 h-4 text-blue-500" />
              <span>Public Community Memberships ({activeCommunities.length})</span>
            </h2>
            {activeCommunities.length === 0 ? (
              <p className="text-slate-500">Join public FiveM communities to show verified memberships on your Player Pass.</p>
            ) : (
              <div className="space-y-2">
                {activeCommunities.map(({ membership, community }) => (
                  <div
                    key={membership.id}
                    className="flex items-center justify-between gap-2 py-1.5 border-b border-slate-200 dark:border-slate-800 last:border-0"
                  >
                    <span className="font-medium text-slate-900 dark:text-white truncate">{community?.name}</span>
                    <span className="font-mono text-slate-500 shrink-0">{membership.role}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* My FiveM Library & Tracked Hub */}
      {user && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white flex items-center gap-2">
              <Bookmark className="w-4 h-4 text-blue-500" />
              <span>My FiveM Library &amp; Tracked Hub</span>
            </h2>
            <span className="font-mono text-xs tabular-nums text-slate-500">
              {savedServers.length} servers · {watchedResources.length} resources · {upvotedIssues.length} issues · {savedPosts.length} bookmarks
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            <div className="p-4 rounded-xl bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800 space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-semibold flex items-center gap-1.5">
                  <Server className="w-3.5 h-3.5 text-blue-500" />
                  <span>Followed Servers ({savedServers.length})</span>
                </span>
                {onNavigate && (
                  <button type="button" onClick={() => onNavigate('servers')} className="text-blue-500 hover:underline">
                    Server OS
                  </button>
                )}
              </div>
              {savedServers.length === 0 ? (
                <p className="text-slate-500">Follow servers in Discover to keep quick-join links here.</p>
              ) : (
                savedServers.map((s) => (
                  <div key={s.id} className="flex items-center justify-between gap-2 py-1">
                    <span className="truncate font-medium">{s.name} · {s.availability}</span>
                    {s.cfxCode && (
                      <a
                        href={`https://cfx.re/join/${s.cfxCode}`}
                        target="_blank"
                        rel="noreferrer"
                        className="font-mono text-emerald-500 hover:underline shrink-0"
                      >
                        Join
                      </a>
                    )}
                  </div>
                ))
              )}
            </div>

            <div className="p-4 rounded-xl bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800 space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-semibold flex items-center gap-1.5">
                  <Code2 className="w-3.5 h-3.5 text-blue-500" />
                  <span>Watched Resources ({watchedResources.length})</span>
                </span>
                {onNavigate && (
                  <button type="button" onClick={() => onNavigate('developers')} className="text-blue-500 hover:underline">
                    Workbench
                  </button>
                )}
              </div>
              {watchedResources.length === 0 ? (
                <p className="text-slate-500">Click Watch Releases on any resource to track updates.</p>
              ) : (
                watchedResources.map((r) => (
                  <div key={r.id} className="flex items-center justify-between gap-2 py-1 font-mono">
                    <span className="truncate">{r.name}</span>
                    <span className="text-blue-500 shrink-0">v{r.currentVersion}</span>
                  </div>
                ))
              )}
            </div>

            <div className="p-4 rounded-xl bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800 space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-semibold flex items-center gap-1.5">
                  <Bug className="w-3.5 h-3.5 text-amber-500" />
                  <span>Upvoted FIXLOOP Issues ({upvotedIssues.length})</span>
                </span>
                {onNavigate && (
                  <button type="button" onClick={() => onNavigate('fixloop')} className="text-blue-500 hover:underline">
                    FIXLOOP
                  </button>
                )}
              </div>
              {upvotedIssues.length === 0 ? (
                <p className="text-slate-500">Click Me Too (+1) on any issue to track its fix release.</p>
              ) : (
                upvotedIssues.slice(0, 5).map((iss) => (
                  <button
                    key={iss.id}
                    type="button"
                    onClick={() => onNavigate?.('fixloop', { issue: iss.referenceCode })}
                    className="w-full flex items-center justify-between gap-2 py-1 text-start hover:text-blue-500"
                  >
                    <span className="truncate font-mono">{iss.referenceCode} · {iss.title}</span>
                    <span className="text-amber-500 shrink-0">{iss.status}</span>
                  </button>
                ))
              )}
            </div>

            <div className="p-4 rounded-xl bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800 space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-semibold flex items-center gap-1.5">
                  <Bookmark className="w-3.5 h-3.5 text-emerald-500" />
                  <span>Saved Social Bookmarks ({savedPosts.length})</span>
                </span>
                {onNavigate && (
                  <button type="button" onClick={() => onNavigate('social')} className="text-blue-500 hover:underline">
                    Social Hub
                  </button>
                )}
              </div>
              {savedPosts.length === 0 ? (
                <p className="text-slate-500">Bookmark guides and announcements in Social Hub.</p>
              ) : (
                savedPosts.slice(0, 5).map((p) => (
                  <p key={p.id} className="truncate text-slate-600 dark:text-slate-300 py-0.5">
                    {p.title || p.content}
                  </p>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {user && <PlayerPassEditor key={user.id} user={user} onSave={handleSavePass} />}

      {/* 3D Artist Portfolio & Blender Showcase */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white flex items-center gap-2">
              <Box className="w-4 h-4 text-blue-500" />
              <span>3D Artist Portfolio ({myPortfolioAssets.length})</span>
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {user
                ? 'Your public releases and private team drafts. Only approved Public assets appear to visitors and in 3D Discovery.'
                : 'Approved public 3D and MLO works published by community artists.'}
            </p>
          </div>
          {onNavigate && (
            <button
              type="button"
              onClick={() => onNavigate('workspace')}
              className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium whitespace-nowrap shrink-0"
            >
              Open 3D Studio
            </button>
          )}
        </div>

        {myPortfolioAssets.length === 0 ? (
          <div className="p-5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] text-xs text-slate-500 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <span>
              No 3D or MLO projects yet. Create an asset project in 3D Creator Studio or connect Blender 4.2+ to showcase verified packs here.
            </span>
            {onNavigate && (
              <button
                type="button"
                onClick={() => onNavigate('workspace')}
                className="px-3 py-1.5 rounded-lg bg-blue-600 text-white font-medium whitespace-nowrap shrink-0 self-start sm:self-auto"
              >
                Create 3D Asset
              </button>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {myPortfolioAssets.map((asset) => {
              const previewUrl = (asset.previewImages || []).find((u) => /^https?:\/\//i.test(u));
              const isPublicPublished =
                asset.visibility === 'public' &&
                (asset.reviewStatus === 'published' || asset.status === 'published');
              const pubVer =
                (asset.publishedVersionId
                  ? (data.blenderAssetVersions || []).find((v) => v.id === asset.publishedVersionId)
                  : null) ||
                (data.blenderAssetVersions || []).find(
                  (v) => v.assetProjectId === asset.id && v.visibility === 'public' && v.publishApproved
                ) ||
                null;
              return (
                <div
                  key={asset.id}
                  className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] overflow-hidden flex flex-col justify-between"
                >
                  <div>
                    <div className="h-36 bg-slate-900 relative overflow-hidden flex items-center justify-center border-b border-slate-200 dark:border-slate-800">
                      {previewUrl && !failedPreviewIds[asset.id] ? (
                        /* eslint-disable-next-line @next/next/no-img-element */
                        <img
                          src={previewUrl}
                          alt={`${asset.name} 3D asset preview`}
                          referrerPolicy="no-referrer"
                          onError={() => setFailedPreviewIds((prev) => ({ ...prev, [asset.id]: true }))}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="flex flex-col items-center gap-1.5 text-slate-400">
                          <Box className="w-7 h-7 text-blue-500/80" />
                          <span className="font-mono text-[11px]">{asset.assetType} · v{asset.currentVersion}</span>
                        </div>
                      )}
                    </div>
                    <div className="p-4 space-y-1.5 text-xs">
                      <div className="flex items-center justify-between gap-2 font-mono text-[11px] text-slate-500">
                        <span className="truncate">
                          {asset.assetType} · v{asset.currentVersion} ·{' '}
                          <span className="tabular-nums">{asset.polyCount.toLocaleString()}</span> polys
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 shrink-0 ${
                            isPublicPublished ? 'text-emerald-500' : 'text-amber-500'
                          }`}
                        >
                          {!isPublicPublished && <Lock className="w-3 h-3" />}
                          <span>
                            {isPublicPublished
                              ? 'Public'
                              : (asset.reviewStatus || asset.status).replace(/_/g, ' ')}
                          </span>
                        </span>
                      </div>
                      <h3 className="font-semibold text-sm text-slate-900 dark:text-white truncate">
                        {asset.name}
                      </h3>
                      <p className="text-slate-600 dark:text-slate-300 line-clamp-2">
                        {asset.description || `${asset.softwareUsed || 'Blender 4.2+'} · ${asset.textureInfo || 'PBR Textures'}`}
                      </p>
                      <p className="font-mono text-[11px] text-slate-500 truncate">
                        {(asset.compatibility?.fivemFrameworks || ['Standalone']).join(' / ')} ·{' '}
                        {asset.license || 'Custom'} ·{' '}
                        <span className="tabular-nums">{asset.downloadCount || 0}</span> downloads
                      </p>
                    </div>
                  </div>
                  <div className="px-4 py-2.5 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 text-xs">
                    <span className="font-mono text-[11px] text-slate-500">
                      {asset.qaSource === 'blender_bpy'
                        ? asset.lastQaReport?.passed
                          ? 'Blender QA Passed'
                          : 'Blender QA Needs Fix'
                        : 'Metadata Only'}
                    </span>
                    <div className="flex items-center gap-2 shrink-0">
                      {pubVer && pubVer.id > 0 && (
                        <a
                          href={`/api/integrations/blender/download/${pubVer.id}`}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-emerald-500/40 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/10 font-medium whitespace-nowrap"
                        >
                          <Download className="w-3 h-3" />
                          <span>Free Download</span>
                        </a>
                      )}
                      {onNavigate && (
                        <button
                          type="button"
                          onClick={() => onNavigate('workspace')}
                          className="text-blue-600 dark:text-blue-400 hover:underline font-medium whitespace-nowrap"
                        >
                          Manage →
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Scoped Participation Credentials */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 space-y-4">
        <h2 className="font-display text-base font-semibold flex items-center gap-2">
          <UserCheck className="w-4 h-4 text-emerald-500" />
          <span>Portable Participation Credentials ({userCreds.length})</span>
        </h2>
        <div className="space-y-3">
          {userCreds.length === 0 ? (
            <p className="text-xs text-slate-500">
              No portable participation credentials issued yet. Communities, servers, and event hosts can issue scoped credentials below.
            </p>
          ) : (
            userCreds.map((c) => {
              const isPendingConsent = !c.consentVisible && c.status !== 'revoked';
              return (
              <div
                key={c.id}
                className={`p-4 rounded-lg border flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs ${
                  isPendingConsent
                    ? 'border-amber-500/40 bg-amber-500/5'
                    : 'border-slate-200 dark:border-slate-800'
                }`}
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-semibold text-slate-900 dark:text-white">{c.title}</p>
                    {isPendingConsent && (
                      <span className="px-2 py-0.5 rounded bg-amber-500/15 text-amber-500 font-mono text-[10px] font-semibold">
                        Pending Consent — Hidden from Public Pass
                      </span>
                    )}
                  </div>
                  <p className="text-slate-500">
                    Issued by {c.issuedByName} · Scope: {c.scope.join(', ')} · Status: {c.status}
                  </p>
                </div>
                {user && c.userId === user.id && (
                  <div className="flex gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleToggleConsent(c.id, false)}
                      className={`px-3 py-1 rounded border font-medium ${
                        c.consentVisible
                          ? 'border-slate-200 dark:border-slate-700'
                          : 'border-emerald-500/40 bg-emerald-500/10 text-emerald-500'
                      }`}
                    >
                      {c.consentVisible ? 'Hide from Pass' : 'Accept & Show on Pass'}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleToggleConsent(c.id, true)}
                      className="px-3 py-1 rounded border border-rose-500/40 text-rose-500"
                    >
                      {isPendingConsent ? 'Decline' : 'Revoke'}
                    </button>
                  </div>
                )}
              </div>
              );
            })
          )}
        </div>

        {/* Issue Scoped Credential (Server Owners / Communities / Maintainers) */}
        {user && canIssueCredentials ? (
          <form onSubmit={handleIssueCredential} className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
            <p className="text-xs font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
              <Award className="w-3.5 h-3.5 text-blue-500" />
              <span>Issue Scoped Participation Credential</span>
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <select
                aria-label="Credential recipient user"
                value={resolvedCredUserId}
                onChange={(e) => setTargetCredUserId(e.target.value)}
                className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-2.5 py-2 text-xs"
              >
                {data.users.map((u) => (
                  <option key={u.id} value={u.id}>{u.displayName} (@{u.handle})</option>
                ))}
              </select>
              <input
                type="text"
                required
                value={credTitle}
                onChange={(e) => setCredTitle(e.target.value)}
                placeholder="Credential title (e.g. Verified Event Staff)"
                className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-xs"
              />
              <input
                type="text"
                value={credScope}
                onChange={(e) => setCredScope(e.target.value)}
                placeholder="Consent scopes..."
                className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-xs"
              />
            </div>
            <button type="submit" className="px-3.5 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-medium">
              Issue Credential
            </button>
          </form>
        ) : user ? (
          <p className="pt-3 border-t border-slate-200 dark:border-slate-800 text-xs text-slate-500">
            Issuing scoped credentials is unlocked once you own or manage a server, community, organization, or developer resource.
          </p>
        ) : null}
      </div>
    </div>
  );
}

function SettingsProfileForm({
  user,
  theme,
  locale,
  onSaveSuccess,
}: {
  user: PlatformUser | null;
  theme: 'dark' | 'light';
  locale: 'en' | 'ar';
  onSaveSuccess: (msg: string) => Promise<void>;
}) {
  const { apiFetch } = useAuth();
  const [displayName, setDisplayName] = useState(user?.displayName || '');
  const [bio, setBio] = useState(user?.bio || '');
  const [selectedRoles, setSelectedRoles] = useState<string[]>(user?.roles || ['Player']);
  const [msgPrivacy, setMsgPrivacy] = useState<'everyone' | 'friends' | 'followed' | 'nobody'>(
    user?.messagePrivacy || 'everyone'
  );
  const [twoFactorEnabled, setTwoFactorEnabled] = useState(Boolean(user?.twoFactorEnabled));
  const [saving, setSaving] = useState(false);
  const [notifPrefs, setNotifPrefs] = useState<Record<string, boolean>>({
    followers: user?.notificationPrefs?.followers ?? true,
    friends: user?.notificationPrefs?.friends ?? true,
    messages: user?.notificationPrefs?.messages ?? true,
    mentions: user?.notificationPrefs?.mentions ?? true,
    issues: user?.notificationPrefs?.issues ?? true,
    releases: user?.notificationPrefs?.releases ?? true,
    events: user?.notificationPrefs?.events ?? true,
  });

  const toggleRole = (role: string) => {
    setSelectedRoles((prev) =>
      prev.includes(role) ? (prev.length > 1 ? prev.filter((r) => r !== role) : prev) : [...prev, role]
    );
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    try {
      const res = await apiFetch('/api/me', {
        method: 'PATCH',
        body: JSON.stringify({
          displayName,
          bio,
          roles: selectedRoles.filter(
            (r) => r !== 'SIDEQUEST Administrator' && r !== 'SIDEQUEST Moderator'
          ),
          messagePrivacy: msgPrivacy,
          twoFactorEnabled,
          notificationPrefs: notifPrefs,
          theme,
          locale,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        await onSaveSuccess(json.error || 'Sign in to save account settings.');
        return;
      }
      await onSaveSuccess('Account, roles, notification preferences, and privacy settings saved.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      onSubmit={handleSaveProfile}
      className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 space-y-5"
    >
      <h2 className="font-display text-base font-semibold flex items-center gap-2">
        <Shield className="w-4 h-4 text-blue-500" />
        <span>Identity, Active Roles & Security / Privacy</span>
      </h2>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <input
          type="text"
          value={displayName}
          onChange={(e) => setDisplayName(e.target.value)}
          placeholder="Display Name"
          className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-sm"
        />
        <select
          aria-label="Direct message privacy setting"
          value={msgPrivacy}
          onChange={(e) => setMsgPrivacy(e.target.value as 'everyone' | 'friends' | 'followed' | 'nobody')}
          className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-xs"
        >
          <option value="everyone">Direct Messages: Everyone</option>
          <option value="friends">Direct Messages: Friends Only</option>
          <option value="followed">Direct Messages: Followed Users Only</option>
          <option value="nobody">Direct Messages: Nobody</option>
        </select>
      </div>
      <textarea
        rows={2}
        value={bio}
        onChange={(e) => setBio(e.target.value)}
        placeholder="Bio & technical background..."
        className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2 text-sm"
      />

      <div>
        <p className="text-xs font-medium text-slate-500 mb-2">
          Select All Roles Held Under This Single Account
        </p>
        <div className="flex flex-wrap gap-1.5">
          {ALL_PLATFORM_ROLES.filter(
            (r) => r !== 'SIDEQUEST Administrator' && r !== 'SIDEQUEST Moderator'
          ).map((role) => {
            const active = selectedRoles.includes(role);
            return (
              <button
                key={role}
                type="button"
                onClick={() => toggleRole(role)}
                className={`px-2.5 py-1 rounded-md text-xs font-medium border transition-colors ${
                  active
                    ? 'border-blue-500 bg-blue-600/15 text-blue-500'
                    : 'border-slate-200 dark:border-slate-800 text-slate-500'
                }`}
              >
                {role}
              </button>
            );
          })}
        </div>
        {(user?.roles || []).some(
          (r) => r === 'SIDEQUEST Administrator' || r === 'SIDEQUEST Moderator'
        ) && (
          <p className="text-[11px] font-mono text-emerald-500 mt-2">
            Platform Governance Role Held:{' '}
            {(user?.roles || [])
              .filter((r) => r === 'SIDEQUEST Administrator' || r === 'SIDEQUEST Moderator')
              .join(', ')}{' '}
            (assigned by platform security)
          </p>
        )}
      </div>

      <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-3 text-xs">
        <p className="font-semibold text-slate-700 dark:text-slate-300">Notification & Account Security Controls</p>
        <div className="flex flex-wrap gap-4">
          {Object.entries(notifPrefs).map(([key, enabled]) => (
            <label key={key} className="inline-flex items-center gap-1.5 cursor-pointer capitalize">
              <input
                type="checkbox"
                checked={enabled}
                onChange={(e) => setNotifPrefs((prev) => ({ ...prev, [key]: e.target.checked }))}
              />
              <span>{key}</span>
            </label>
          ))}
        </div>
        <label className="inline-flex items-center gap-2 cursor-pointer text-slate-600 dark:text-slate-300">
          <input
            type="checkbox"
            checked={twoFactorEnabled}
            onChange={(e) => setTwoFactorEnabled(e.target.checked)}
          />
          <span>Enable Sign-In Security Alerts &amp; Audit Notice (emits instant notification alerts on password sign-ins)</span>
        </label>
      </div>

      <button
        type="submit"
        disabled={saving}
        className="px-4 py-2 rounded-lg bg-blue-600 disabled:opacity-50 text-white text-xs font-medium"
      >
        {saving ? 'Saving...' : 'Save Identity, Notifications & Privacy'}
      </button>
    </form>
  );
}

interface CanonicalAdapter {
  provider: 'Discord OAuth2' | 'GitHub OAuth' | 'Twitch OAuth' | 'Discord Webhook';
  oauthId?: 'discord' | 'github' | 'twitch';
  kind: 'oauth' | 'webhook';
  defaultScopes: string[];
  disclosure: string;
}

const CANONICAL_ADAPTERS: CanonicalAdapter[] = [
  {
    provider: 'Discord OAuth2',
    oauthId: 'discord',
    kind: 'oauth',
    defaultScopes: ['identify', 'email', 'guilds'],
    disclosure:
      'Reads your Discord identity, email, and server guild list. Never stores Discord passwords or posts without explicit webhook setup.',
  },
  {
    provider: 'GitHub OAuth',
    oauthId: 'github',
    kind: 'oauth',
    defaultScopes: ['read:user', 'user:email', 'public_repo'],
    disclosure:
      'Reads your GitHub profile and syncs repository releases/issues for resources you link. Never alters code without your action.',
  },
  {
    provider: 'Twitch OAuth',
    oauthId: 'twitch',
    kind: 'oauth',
    defaultScopes: ['user:read:email'],
    disclosure:
      'Verifies your Twitch creator identity and live stream channel status for Creator Hub campaigns.',
  },
  {
    provider: 'Discord Webhook',
    kind: 'webhook',
    defaultScopes: ['webhook.incoming'],
    disclosure:
      'Dispatches explicit server status updates and release embeds to your chosen Discord channel webhook URL.',
  },
];

const SIGNED_OUT_INTEGRATION_CATALOG: {
  key: string;
  name: string;
  category: string;
  scopeLevel: 'account' | 'entity' | 'hybrid';
  scopeDisclosure: string;
  scopes: string[];
  privacyNote: string;
}[] = [
  {
    key: 'youtube_oauth',
    name: 'YouTube Channel',
    category: 'Creator Hub',
    scopeLevel: 'account',
    scopeDisclosure: 'Account-level connection shared across all workspace modes.',
    scopes: ['Read-only channel & uploads'],
    privacyNote:
      'Connects your YouTube channel and uploads to Creator Hub. Upload your own .srt/.vtt subtitle files for timestamped search.',
  },
  {
    key: 'discord_oauth',
    name: 'Discord OAuth2',
    category: 'Identity & Guild Sync',
    scopeLevel: 'account',
    scopeDisclosure: 'Account-level connection shared across all workspace modes.',
    scopes: ['identify', 'email', 'guilds'],
    privacyNote: 'Reads Discord identity and guild membership. Never stores passwords or posts messages without explicit webhook configuration.',
  },
  {
    key: 'github_oauth',
    name: 'GitHub OAuth',
    category: 'Developer Workbench',
    scopeLevel: 'account',
    scopeDisclosure: 'Account-level connection shared across all workspace modes.',
    scopes: ['read:user', 'user:email', 'public_repo'],
    privacyNote: 'Reads GitHub identity and syncs tagged releases and public issues for linked FiveM resources.',
  },
  {
    key: 'twitch_oauth',
    name: 'Twitch OAuth',
    category: 'Creator Hub',
    scopeLevel: 'account',
    scopeDisclosure: 'Account-level connection shared across all workspace modes.',
    scopes: ['user:read:email'],
    privacyNote: 'Verifies Twitch creator profile, live stream state, and channel clips.',
  },
  {
    key: 'discord_webhook',
    name: 'Discord Webhook Automation',
    category: 'Server & FIXLOOP Relay',
    scopeLevel: 'hybrid',
    scopeDisclosure: 'Stored on your account with optional server target configuration.',
    scopes: ['webhook.incoming'],
    privacyNote: 'Posts explicit embed alerts to your chosen Discord webhook URL for critical FIXLOOP issues and /sqreport events.',
  },
  {
    key: 'fivem_resource',
    name: 'FiveM Server Resource (/sqreport)',
    category: 'FXServer Runtime',
    scopeLevel: 'entity',
    scopeDisclosure: 'Entity-scoped per FiveM server you own or belong to.',
    scopes: ['heartbeat', 'report.submit', 'case.lookup'],
    privacyNote: 'HMAC/API-key authenticated server-to-server resource integration running inside FXServer.',
  },
  {
    key: 'obs_bridge',
    name: 'OBS Studio Bridge Desktop App',
    category: 'Streaming Telemetry',
    scopeLevel: 'account',
    scopeDisclosure: 'Account-level desktop pairing shared across workspace modes.',
    scopes: ['pairing.code', 'overlay.browser_source'],
    privacyNote: 'Local OBS Studio 28+ WebSocket companion pushing verified campaign standings and live overlays.',
  },
  {
    key: 'blender_connect',
    name: 'Blender 4.2+ Extension',
    category: '3D Asset Studio',
    scopeLevel: 'account',
    scopeDisclosure: 'Account-level PKCE session shared across workspace modes.',
    scopes: ['Device sign-in', 'Asset QA', 'Draft upload'],
    privacyNote: 'Pairs Blender 4.2+ to run mesh/LOD checks and upload private or approved 3D asset drafts.',
  },
];

export function SettingsView({
  data,
  onRefresh,
  onNavigate,
  activeWorkspace,
  onSelectWorkspace,
}: {
  data: BootstrapPayload;
  onRefresh: () => Promise<void>;
  onNavigate?: (nav: NavSection, extraParams?: Record<string, string | null>) => void;
  activeWorkspace?: WorkspaceId;
  onSelectWorkspace?: (ws: WorkspaceId) => void;
}) {
  const { apiFetch, theme, setTheme, locale, setLocale, openAuthModal, launchOAuthPopup, logout, pushToast } = useAuth();
  const user = data.currentUser;
  const isAr = locale === 'ar';
  const activeWsDef = getWorkspaceDef(activeWorkspace || user?.activeWorkspace);
  const effectiveWorkspace: WorkspaceId = activeWsDef.id;
  const visibleWorkspaces = getVisibleWorkspacesForRoles(user?.roles);
  const [integrationScopeMode, setIntegrationScopeMode] = useState<'workspace' | 'all'>('workspace');
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [oauthHelper, setOauthHelper] = useState<{
    provider: string;
    error: string;
    missingEnvVars?: string[];
    callbackUrls?: { development: string; shared: string; production?: string };
  } | null>(null);
  const [intConfigs, setIntConfigs] = useState<Record<string, string>>({});
  const [discordGuilds, setDiscordGuilds] = useState<
    { id: string; name: string; owner: boolean; canManageGuild?: boolean }[]
  >([]);
  const [syncingGuilds, setSyncingGuilds] = useState(false);
  const [bindTargetMap, setBindTargetMap] = useState<Record<string, string>>({});
  const [bindingGuildId, setBindingGuildId] = useState<string | null>(null);
  const [automationRules, setAutomationRules] = useState<Record<AutomationEventKey, boolean>>(() => {
    const wh = data.integrations.find((i) => i.provider === 'Discord Webhook');
    return parseAutomationRules(wh?.config);
  });
  const [webhookServerId, setWebhookServerId] = useState<string>(() => {
    const wh = data.integrations.find((i) => i.provider === 'Discord Webhook');
    return wh?.serverId ? String(wh.serverId) : '';
  });
  const [showOAuthDiag, setShowOAuthDiag] = useState(false);
  const [oauthDiagMap, setOauthDiagMap] = useState<Record<
    string,
    {
      label: string;
      configured: boolean;
      missingEnvVars: string[];
      callbackUrls: { development: string; shared: string; production?: string };
    }
  > | null>(null);
  const [oauthMissingSecrets, setOauthMissingSecrets] = useState<string[]>([]);
  const [addonEnvDiag, setAddonEnvDiag] = useState<{
    discordBot?: { configured: boolean; clientIdConfigured: boolean; missingEnvVars: string[] };
    githubApp?: {
      configured: boolean;
      slug: string | null;
      slugValid?: boolean;
      slugError?: string | null;
      keyValid?: boolean;
      keyError?: string | null;
      missingEnvVars: string[];
    };
  } | null>(null);
  const [copiedCbKey, setCopiedCbKey] = useState<string | null>(null);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [deletingAccount, setDeletingAccount] = useState(false);
  const [liveCentralHealth, setLiveCentralHealth] = useState<CentralIntegrationHealthItem[] | null>(null);
  const [testingIntegrationKey, setTestingIntegrationKey] = useState<string | null>(null);
  const [disconnectingIntegrationKey, setDisconnectingIntegrationKey] = useState<string | null>(null);
  const [refreshingHub, setRefreshingHub] = useState(false);
  const [ytBusy, setYtBusy] = useState(false);
  const [ytPopupFallbackUrl, setYtPopupFallbackUrl] = useState<string | null>(null);

  const centralIntegrations = liveCentralHealth ?? data.integrationHealth ?? [];
  const isGlobalMod = Boolean(
    user?.roles?.some((r) => ['SIDEQUEST Moderator', 'SIDEQUEST Administrator'].includes(r))
  );

  const myOrganizations = user ? data.organizations.filter((o) => o.ownerId === user.id) : [];
  const myOwnedServers = user ? data.servers.filter((s) => s.ownerId === user.id) : [];
  const myOwnedCommunities = user ? data.communities.filter((c) => c.ownerId === user.id) : [];
  const integrationAuditLogs = data.auditLogs
    .filter((l) => /^(DISCORD|GITHUB|TWITCH|OAUTH|FIVEM|OBS|BLENDER|YOUTUBE|INTEGRATION)_/.test(l.action))
    .slice(0, 12);

  const handleRefreshIntegrationHub = async () => {
    if (!user) {
      openAuthModal('signin');
      return;
    }
    setRefreshingHub(true);
    try {
      const res = await apiFetch('/api/integrations/status');
      const json = await res.json().catch(() => ({}));
      if (res.ok && Array.isArray(json.integrations)) {
        setLiveCentralHealth(json.integrations);
      }
      await onRefresh();
    } finally {
      setRefreshingHub(false);
    }
  };

  const handleTestCentralIntegration = async (key: string) => {
    if (!user) {
      openAuthModal('signin');
      return;
    }
    setTestingIntegrationKey(key);
    setSavedMsg(null);
    try {
      const res = await apiFetch('/api/integrations/status', {
        method: 'POST',
        body: JSON.stringify({ key, action: 'test' }),
      });
      const json = await res.json().catch(() => ({}));
      if (Array.isArray(json.integrations)) {
        setLiveCentralHealth(json.integrations);
      }
      setSavedMsg(json.message || json.error || (res.ok ? 'Connection verified.' : 'Connection check failed.'));
      await onRefresh();
    } finally {
      setTestingIntegrationKey(null);
    }
  };

  const handleDisconnectCentralIntegration = async (key: string, name: string) => {
    if (!user) {
      openAuthModal('signin');
      return;
    }
    setDisconnectingIntegrationKey(key);
    setSavedMsg(null);
    try {
      const res = await apiFetch('/api/integrations/status', {
        method: 'POST',
        body: JSON.stringify({ key, action: 'disconnect' }),
      });
      const json = await res.json().catch(() => ({}));
      if (Array.isArray(json.integrations)) {
        setLiveCentralHealth(json.integrations);
      }
      if (res.ok) {
        setSavedMsg(`${name} disconnected and credentials revoked.`);
        await onRefresh();
      } else {
        setSavedMsg(json.error || `Could not disconnect ${name}.`);
      }
    } finally {
      setDisconnectingIntegrationKey(null);
    }
  };

  const handleLoadOAuthDiagnostics = async () => {
    if (showOAuthDiag && oauthDiagMap) {
      setShowOAuthDiag(false);
      return;
    }
    const diagQuery =
      typeof window !== 'undefined' && window.location?.origin
        ? `?clientOrigin=${encodeURIComponent(window.location.origin)}`
        : '';
    const [oauthRes, ytRes] = await Promise.all([
      apiFetch(`/api/oauth/status/url${diagQuery}`),
      apiFetch(`/api/integrations/youtube/oauth${diagQuery}`).catch(() => null),
    ]);
    const json = await oauthRes.json().catch(() => ({}));
    const ytJson = ytRes?.ok ? await ytRes.json().catch(() => null) : null;
    if (Array.isArray(json.missingSecrets)) {
      setOauthMissingSecrets(json.missingSecrets);
    }
    const providersMap: Record<
      string,
      {
        label: string;
        configured: boolean;
        missingEnvVars: string[];
        callbackUrls: { development: string; shared: string; production?: string };
      }
    > = { ...(json.providers || {}) };
    if (ytJson?.callbackUrls) {
      providersMap.youtube = {
        label: 'YouTube Data API v3 (Google OAuth2)',
        configured: Boolean(ytJson.oauthConfigured),
        missingEnvVars: Array.isArray(ytJson.missingEnvVars) ? ytJson.missingEnvVars : [],
        callbackUrls: ytJson.callbackUrls,
      };
    }
    if (json.discordBot || json.githubApp) {
      setAddonEnvDiag({
        discordBot: json.discordBot,
        githubApp: json.githubApp,
      });
    }
    if (Object.keys(providersMap).length > 0) {
      setOauthDiagMap(providersMap);
      setShowOAuthDiag(true);
    }
  };

  const handleDisconnectIntegration = async (provider: string) => {
    const keyMap: Record<string, string> = {
      'Discord OAuth2': 'discord_oauth',
      'GitHub OAuth': 'github_oauth',
      'Twitch OAuth': 'twitch_oauth',
      'Discord Webhook': 'discord_webhook',
      'YouTube Data API v3 (Google OAuth2)': 'youtube_oauth',
      'OBS Bridge': 'obs_bridge',
      'Blender Connect': 'blender_connect',
      'FiveM Resource': 'fivem_resource',
    };
    const canonicalKey = keyMap[provider];
    if (canonicalKey) {
      const res = await apiFetch('/api/integrations/status', {
        method: 'POST',
        body: JSON.stringify({ key: canonicalKey, action: 'disconnect' }),
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok) {
        if (Array.isArray(json.integrations)) {
          setLiveCentralHealth(json.integrations);
        }
        setSavedMsg(`${provider} disconnected.`);
        if (provider === 'Discord OAuth2') setDiscordGuilds([]);
        await onRefresh();
      } else {
        setSavedMsg(json.error || `Could not disconnect ${provider}.`);
      }
      return;
    }
    const res = await apiFetch('/api/ecosystem', {
      method: 'POST',
      body: JSON.stringify({
        action: 'configure_integration',
        provider,
        revoke: true,
      }),
    });
    if (res.ok) {
      setSavedMsg(`${provider} disconnected.`);
      await onRefresh();
    } else {
      setSavedMsg('Sign in to disconnect integration adapters.');
    }
  };

  const handleConnectOAuth = async (adapter: CanonicalAdapter) => {
    if (!adapter.oauthId) return;
    setSavedMsg(null);
    setOauthHelper(null);
    if (!user) {
      openAuthModal('signin');
      return;
    }
    const result = await launchOAuthPopup({ provider: adapter.oauthId, mode: 'connect' });
    if (!result.ok) {
      setOauthHelper({
        provider: adapter.provider,
        error: result.error || `Unable to connect ${adapter.provider}.`,
        missingEnvVars: result.missingEnvVars,
        callbackUrls: result.callbackUrls,
      });
      return;
    }
    setSavedMsg(`${adapter.provider} connected and verified.`);
    await onRefresh();
  };

  const handleConnectYoutubeOAuth = async () => {
    setSavedMsg(null);
    setOauthHelper(null);
    setYtPopupFallbackUrl(null);
    if (!user) {
      openAuthModal('signin');
      return;
    }
    setYtBusy(true);
    try {
      const ytAuthQuery = new URLSearchParams({ action: 'authorize' });
      if (typeof window !== 'undefined' && window.location?.origin) {
        ytAuthQuery.set('clientOrigin', window.location.origin);
      }
      const res = await apiFetch(`/api/integrations/youtube/oauth?${ytAuthQuery.toString()}`);
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.url) {
        setOauthHelper({
          provider: 'YouTube Data API v3 (Google OAuth2)',
          error: json.error || 'YouTube OAuth is not configured on this server.',
          missingEnvVars: json.missingEnvVars,
          callbackUrls: json.callbackUrls,
        });
        return;
      }
      const popup = window.open(json.url, 'sidequest_youtube_oauth', 'width=540,height=680,menubar=no,toolbar=no');
      if (!popup) {
        setYtPopupFallbackUrl(json.url);
        setSavedMsg('Popup was blocked by browser settings. Use the fallback link below to complete Google OAuth2.');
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
            setSavedMsg('YouTube Data API v3 connected via Google OAuth2.');
            await onRefresh();
          } else {
            setSavedMsg(typeof data.payload.error === 'string' ? data.payload.error : 'YouTube OAuth cancelled.');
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
    } finally {
      setYtBusy(false);
    }
  };

  const handleDisconnectYoutubeOAuth = async () => {
    setYtBusy(true);
    setSavedMsg(null);
    try {
      const res = await apiFetch('/api/integrations/youtube/oauth', { method: 'DELETE' });
      const json = await res.json().catch(() => ({}));
      if (res.ok) {
        setSavedMsg('YouTube Data API v3 disconnected and OAuth tokens revoked.');
        await onRefresh();
      } else {
        setSavedMsg(json.error || 'Could not disconnect YouTube.');
      }
    } finally {
      setYtBusy(false);
    }
  };

  const handleSyncDiscordGuilds = async () => {
    setSyncingGuilds(true);
    setSavedMsg(null);
    try {
      const res = await apiFetch('/api/integrations/discord/sync');
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setSavedMsg(json.error || 'Could not sync Discord guilds.');
        return;
      }
      setDiscordGuilds(json.guilds || []);
      setSavedMsg(
        `Synced ${(json.guilds || []).length} Discord guilds for ${json.username || 'your account'}${json.tokenRefreshed ? ' (token auto-refreshed)' : ''}.`
      );
      await onRefresh();
    } finally {
      setSyncingGuilds(false);
    }
  };

  const handleBindDiscordGuild = async (guild: { id: string; name: string }) => {
    const rawTarget =
      bindTargetMap[guild.id] ||
      (myOwnedServers[0]
        ? `server:${myOwnedServers[0].id}`
        : myOwnedCommunities[0]
        ? `community:${myOwnedCommunities[0].id}`
        : '');
    if (!rawTarget) {
      setSavedMsg('Create a Server or Community first to bind a Discord guild.');
      return;
    }
    const [kind, idStr] = rawTarget.split(':');
    setBindingGuildId(guild.id);
    setSavedMsg(null);
    try {
      const res = await apiFetch('/api/integrations/discord/sync', {
        method: 'POST',
        body: JSON.stringify({
          action: kind === 'server' ? 'bind_server' : 'bind_community',
          guildId: guild.id,
          guildName: guild.name,
          serverId: kind === 'server' ? Number(idStr) : undefined,
          communityId: kind === 'community' ? Number(idStr) : undefined,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setSavedMsg(json.error || 'Could not bind Discord guild.');
        return;
      }
      setSavedMsg(`Bound Discord guild "${guild.name}" to your ${kind}.`);
      await onRefresh();
    } finally {
      setBindingGuildId(null);
    }
  };

  const handleTestSaveDiscordWebhook = async (useSaved = false) => {
    setSavedMsg(null);
    if (!user) {
      setSavedMsg('Sign in to connect a Discord Webhook.');
      return;
    }
    const webhookUrl = (intConfigs['Discord Webhook'] ?? '').trim();
    if (!useSaved && !webhookUrl) {
      setSavedMsg('Enter a valid Discord Webhook URL first (or click Test Saved Webhook).');
      return;
    }
    const res = await apiFetch('/api/integrations/discord/webhook', {
      method: 'POST',
      body: JSON.stringify({
        webhookUrl: useSaved ? undefined : webhookUrl,
        useSavedWebhook: useSaved,
        serverId: webhookServerId ? Number(webhookServerId) : null,
        automationRules,
        title: 'SIDEQUEST NETWORK — Settings Test',
        description: 'Live webhook verification from SIDEQUEST Settings.',
      }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      setSavedMsg(json.error || 'Discord webhook test failed.');
      return;
    }
    setIntConfigs((prev) => ({ ...prev, 'Discord Webhook': '' }));
    setSavedMsg('Discord Webhook verified, saved, and automation rules updated.');
    await onRefresh();
  };

  const handleSaveAutomationRules = async () => {
    setSavedMsg(null);
    if (!user) {
      setSavedMsg('Sign in to save automation rules.');
      return;
    }
    const res = await apiFetch('/api/integrations/discord/webhook', {
      method: 'POST',
      body: JSON.stringify({
        action: 'save_rules',
        serverId: webhookServerId ? Number(webhookServerId) : null,
        automationRules,
      }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      setSavedMsg(json.error || 'Could not save Discord automation rules.');
      return;
    }
    setSavedMsg('Cross-Platform Discord Automation Rules saved.');
    await onRefresh();
  };

  const handleSafetyUndo = async (
    action: 'block_user' | 'mute_user' | 'hide_post',
    targetId: number
  ) => {
    const res = await apiFetch('/api/social', {
      method: 'POST',
      body: JSON.stringify({ action, targetId, remove: true }),
    });
    if (res.ok) {
      setSavedMsg('Safety preference updated.');
      await onRefresh();
    }
  };

  const handleUpdateOrgPlan = async (organizationId: number, plan: 'free' | 'pro' | 'enterprise') => {
    setSavedMsg(null);
    const res = await apiFetch('/api/ecosystem', {
      method: 'POST',
      body: JSON.stringify({ action: 'update_org_plan', organizationId, plan }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      setSavedMsg(json.error || 'Could not update organization plan.');
      return;
    }
    setSavedMsg(`Organization plan updated to ${plan.toUpperCase()}.`);
    await onRefresh();
  };

  const handleDeleteMyAccount = async () => {
    setDeletingAccount(true);
    try {
      const res = await apiFetch('/api/me', { method: 'DELETE' });
      if (!res.ok) {
        const json = await res.json().catch(() => ({}));
        setSavedMsg(json.error || 'Could not delete account.');
        return;
      }
      await logout();
      setConfirmDeleteOpen(false);
      setSavedMsg('Your account and personal workspace records were deleted.');
      await onRefresh();
    } finally {
      setDeletingAccount(false);
    }
  };

  const handleExportMyData = async () => {
    const res = await apiFetch('/api/me?export=1');
    if (!res.ok) {
      setSavedMsg('Sign in to export your personal data.');
      return;
    }
    const parsed = await safeReadJson(res);
    if (!parsed.data) {
      setSavedMsg(parsed.error || 'Unable to export personal data.');
      return;
    }
    const json = parsed.data;
    const blob = new Blob([JSON.stringify(json, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `sidequest-data-export-${user?.handle || 'account'}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-8 max-w-4xl">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold flex items-center gap-2.5">
            <Settings className="w-6 h-6 text-blue-500" />
            <span>Settings, Multi-Role Identity & Integrations</span>
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            One unified identity with multiple roles, theme/RTL controls, data export, live OAuth/webhook integrations, and transparent SaaS plans.
          </p>
        </div>
        <button
          type="button"
          onClick={handleExportMyData}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium shrink-0"
        >
          <Download className="w-3.5 h-3.5" />
          <span>Export My Data (JSON)</span>
        </button>
      </div>

      {savedMsg && (
        <div className="px-4 py-2.5 rounded-lg border border-blue-500/30 bg-blue-500/10 text-xs text-blue-500 dark:text-blue-400 flex flex-wrap items-center justify-between gap-2">
          <span>{savedMsg}</span>
          {!user && (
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

      {/* Theme & Language RTL Controls */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label className="block text-xs font-medium text-slate-500 mb-2">Interface Theme</label>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setTheme('dark')}
              className={`flex-1 py-2 rounded-lg border text-xs font-medium ${
                theme === 'dark' ? 'border-blue-500 bg-blue-600 text-white' : 'border-slate-200 dark:border-slate-700'
              }`}
            >
              Deep Dark (Default)
            </button>
            <button
              type="button"
              onClick={() => setTheme('light')}
              className={`flex-1 py-2 rounded-lg border text-xs font-medium ${
                theme === 'light' ? 'border-blue-500 bg-blue-600 text-white' : 'border-slate-200 dark:border-slate-700'
              }`}
            >
              Light Mode
            </button>
          </div>
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-500 mb-2">Language & Direction</label>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setLocale('en')}
              className={`flex-1 py-2 rounded-lg border text-xs font-medium ${
                locale === 'en' ? 'border-blue-500 bg-blue-600 text-white' : 'border-slate-200 dark:border-slate-700'
              }`}
            >
              English (LTR)
            </button>
            <button
              type="button"
              onClick={() => setLocale('ar')}
              className={`flex-1 py-2 rounded-lg border text-xs font-medium ${
                locale === 'ar' ? 'border-blue-500 bg-blue-600 text-white' : 'border-slate-200 dark:border-slate-700'
              }`}
            >
              العربية (RTL)
            </button>
          </div>
        </div>
      </div>

      {/* Unified Multi-Role & Privacy Form (keyed by user.id so inputs stay synced) */}
      <SettingsProfileForm
        key={user?.id || 'guest'}
        user={user}
        theme={theme}
        locale={locale}
        onSaveSuccess={async (msg) => {
          setSavedMsg(msg);
          await onRefresh();
        }}
      />

      {/* Central SIDEQUEST Integrations Health Matrix */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-semibold flex items-center gap-2">
              <Shield className="w-4 h-4 text-blue-500" />
              <span>{isAr ? 'الحسابات والتكاملات المرتبطة' : 'Connected Accounts & Workspace Integrations'}</span>
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {isAr
                ? 'أوضاع المساحة تقوم بتصفية الواجهة فقط؛ معظم اتصالات OAuth وتطبيقات سطح المكتب تُحفظ على مستوى الحساب وتُشارك عبر الأوضاع، بينما مفاتيح FiveM والفوترة تُطبّق على مستوى الكيان (السيرفر/المؤسسة/المجتمع).'
                : 'Workspace modes filter the interface; most OAuth and desktop pairings are account-level (shared across modes), while FiveM keys and billing apply per active entity (server/organization/community).'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 p-0.5 text-[11px] font-medium">
              <button
                type="button"
                onClick={() => setIntegrationScopeMode('workspace')}
                className={`px-2.5 py-1 rounded-md transition-colors ${
                  integrationScopeMode === 'workspace'
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {isAr ? 'هذه المساحة' : 'This Workspace'}
              </button>
              <button
                type="button"
                onClick={() => setIntegrationScopeMode('all')}
                className={`px-2.5 py-1 rounded-md transition-colors ${
                  integrationScopeMode === 'all'
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {isAr ? 'كل المساحات' : 'All Workspaces'}
              </button>
            </div>
            <button
              type="button"
              onClick={handleRefreshIntegrationHub}
              disabled={refreshingHub}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium shrink-0 disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshingHub ? 'animate-spin' : ''}`} />
              <span>{isAr ? 'تحديث الحالة' : 'Refresh Status'}</span>
            </button>
          </div>
        </div>

        {/* Active Workspace Banner & Quick Switcher */}
        <div className="rounded-xl border border-blue-500/25 bg-blue-500/5 p-4 space-y-3 text-xs">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-0.5 min-w-0">
              <p className="font-semibold text-slate-900 dark:text-white flex flex-wrap items-center gap-2">
                <span>{getWorkspaceDisplayName(effectiveWorkspace, locale)}</span>
                <span className="font-mono text-[11px] font-medium text-blue-600 dark:text-blue-400">
                  {isAr ? activeWsDef.planLabelAr : activeWsDef.planLabelEn}
                </span>
              </p>
              <p className="text-[11px] text-slate-600 dark:text-slate-400">
                {isAr ? activeWsDef.userTypesAr : activeWsDef.userTypesEn} — {isAr ? activeWsDef.shortDescAr : activeWsDef.shortDescEn}
              </p>
            </div>
            <a
              href={`/billing?workspace=${effectiveWorkspace}`}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-[11px] font-medium shrink-0"
            >
              <CreditCard className="w-3.5 h-3.5" />
              <span>{isAr ? 'خطة وفوترة هذه المساحة' : 'Workspace Plan & Billing'}</span>
            </a>
          </div>
          {onSelectWorkspace && (
            <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-blue-500/15">
              <span className="text-[11px] text-slate-500 me-1">{isAr ? 'تبديل المساحة:' : 'Switch:'}</span>
              {visibleWorkspaces.map((ws) => {
                const isActiveWs = ws.id === effectiveWorkspace;
                return (
                  <button
                    key={ws.id}
                    type="button"
                    onClick={() => onSelectWorkspace(ws.id)}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-medium border transition-colors ${
                      isActiveWs
                        ? 'border-blue-500 bg-blue-600 text-white'
                        : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B0F17] text-slate-700 dark:text-slate-300 hover:border-blue-500/50'
                    }`}
                  >
                    {isAr ? ws.labelAr : ws.labelEn}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {!user ? (
          <div className="space-y-4">
            <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] text-xs text-slate-600 dark:text-slate-300 flex flex-wrap items-center justify-between gap-2">
              <span>
                {isAr
                  ? 'سجّل الدخول لربط حساباتك وتكاملاتك لكل مساحة عمل بشكل مستقل.'
                  : 'Sign in to connect and manage your integrations separately inside each workspace.'}
              </span>
              <button
                type="button"
                onClick={() => openAuthModal('signin')}
                className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-medium"
              >
                {isAr ? 'تسجيل الدخول للربط' : 'Sign In to Connect'}
              </button>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {SIGNED_OUT_INTEGRATION_CATALOG.filter(
                (item) =>
                  integrationScopeMode === 'all' ||
                  activeWsDef.integrationKeys.includes(item.key)
              ).map((item) => (
                <div
                  key={item.key}
                  className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] space-y-2 text-xs"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-semibold text-slate-900 dark:text-white truncate">{item.name}</p>
                      <p className="text-[11px] text-slate-500">
                        {item.category} ·{' '}
                        {item.scopeLevel === 'entity'
                          ? isAr ? 'نطاق الكيان' : 'Entity-scoped'
                          : item.scopeLevel === 'hybrid'
                          ? isAr ? 'حساب + هدف سيرفر' : 'Account + Target'
                          : isAr ? 'نطاق الحساب' : 'Account-level'}
                      </p>
                    </div>
                    <span className="text-[11px] font-medium text-slate-500 shrink-0">
                      {isAr ? 'يتطلب تسجيل الدخول' : 'Sign-In Required'}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">{item.scopeDisclosure}</p>
                  <p className="text-[11px] text-slate-600 dark:text-slate-400">{item.privacyNote}</p>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {centralIntegrations
              .filter(
                (item) =>
                  integrationScopeMode === 'all' ||
                  activeWsDef.integrationKeys.includes(item.key)
              )
              .map((item) => {
              const stateLabel = item.detailedState || item.state.replace(/_/g, ' ');
              const stateClass =
                item.state === 'connected'
                  ? 'text-emerald-500'
                  : item.state === 'pending'
                  ? 'text-amber-500'
                  : item.state === 'error'
                  ? 'text-rose-500'
                  : 'text-slate-500';
              return (
                <div
                  key={item.key}
                  className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] space-y-2.5 text-xs"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-semibold text-slate-900 dark:text-white truncate">{item.name}</p>
                      <p className="text-[11px] text-slate-500">
                        {item.category}
                        {item.scopeLevel
                          ? ` · ${
                              item.scopeLevel === 'entity'
                                ? isAr ? 'نطاق الكيان' : 'Entity-scoped'
                                : item.scopeLevel === 'hybrid'
                                ? isAr ? 'حساب + هدف سيرفر' : 'Account + Target'
                                : isAr ? 'نطاق الحساب' : 'Account-level'
                            }`
                          : ''}
                      </p>
                    </div>
                    <span className={`inline-flex items-center gap-1 font-mono text-[11px] font-semibold uppercase shrink-0 ${stateClass}`}>
                      {item.state === 'connected' ? (
                        <CheckCircle2 className="w-3.5 h-3.5" />
                      ) : item.state === 'error' ? (
                        <AlertTriangle className="w-3.5 h-3.5" />
                      ) : item.state === 'pending' ? (
                        <Clock className="w-3.5 h-3.5" />
                      ) : (
                        <XCircle className="w-3.5 h-3.5" />
                      )}
                      <span>{stateLabel}</span>
                    </span>
                  </div>

                  {item.statusReason && (
                    <p className="text-[11px] text-slate-700 dark:text-slate-300">
                      {item.statusReason}
                    </p>
                  )}

                  {item.connectedAccount && (
                    <p className="font-mono text-[11px] text-slate-700 dark:text-slate-300 truncate">
                      Account / Target: {item.connectedAccount}
                    </p>
                  )}

                  {item.lastSuccessfulAt && (
                    <p className="font-mono text-[11px] text-slate-500">
                      Last verified: {new Date(item.lastSuccessfulAt).toLocaleString()}
                    </p>
                  )}

                  {isGlobalMod && item.scopes.length > 0 && (
                    <p className="font-mono text-[11px] text-slate-500 truncate">
                      Scopes: {item.scopes.join(', ')}
                    </p>
                  )}

                  {item.scopeDisclosure && (
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">{item.scopeDisclosure}</p>
                  )}

                  <p className="text-[11px] text-slate-600 dark:text-slate-400">{item.privacyNote}</p>

                  {isGlobalMod && !item.envConfigured && item.missingEnvVars.length > 0 && (
                    <p className="font-mono text-[11px] text-amber-500">
                      Env Required: {item.missingEnvVars.join(', ')}
                    </p>
                  )}

                  {item.errorDetails && (
                    <p className="font-mono text-[11px] text-rose-500">
                      Error: {item.errorDetails}
                    </p>
                  )}

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    {item.key === 'fivem_resource' && (
                      <a
                        href="/api/integrations/fivem/download"
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 font-medium"
                      >
                        <Download className="w-3 h-3" />
                        <span>Download ZIP</span>
                      </a>
                    )}
                    {item.key === 'obs_bridge' && (
                      <a
                        href="/api/integrations/obs/download"
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 font-medium"
                      >
                        <Download className="w-3 h-3" />
                        <span>Download Bridge</span>
                      </a>
                    )}
                    {item.key === 'blender_connect' && (
                      <a
                        href="/api/integrations/blender/extension-download"
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 font-medium"
                      >
                        <Download className="w-3 h-3" />
                        <span>Download Extension</span>
                      </a>
                    )}
                    {onNavigate && (item.key === 'fivem_resource' || item.key === 'obs_bridge' || item.key === 'youtube_oauth' || item.key === 'blender_connect' || item.key === 'github_oauth' || item.key === 'twitch_oauth') && (
                      <button
                        type="button"
                        onClick={() => {
                          if (item.key === 'blender_connect') {
                            onNavigate('workspace', { tab: 'assets' });
                          } else if (item.key === 'fivem_resource') {
                            onNavigate('servers');
                          } else if (item.key === 'github_oauth') {
                            onNavigate('developers');
                          } else {
                            onNavigate('creators');
                          }
                        }}
                        className="px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 font-medium"
                      >
                        Setup Guide
                      </button>
                    )}
                    {item.key === 'youtube_oauth' && (item.state !== 'connected' || item.detailedState === 'Expired') && (
                      <button
                        type="button"
                        disabled={ytBusy}
                        onClick={handleConnectYoutubeOAuth}
                        className="px-2.5 py-1 rounded bg-rose-600 hover:bg-rose-500 text-white font-medium disabled:opacity-50"
                      >
                        {item.detailedState === 'Expired' ? 'Re-authorize YouTube' : 'Connect YouTube'}
                      </button>
                    )}
                    {(item.key === 'discord_oauth' || item.key === 'github_oauth' || item.key === 'twitch_oauth') &&
                      (item.state !== 'connected' || item.detailedState === 'Expired') && (
                        <button
                          type="button"
                          onClick={() => {
                            const oauthAdapter = CANONICAL_ADAPTERS.find(
                              (a) =>
                                (item.key === 'discord_oauth' && a.oauthId === 'discord') ||
                                (item.key === 'github_oauth' && a.oauthId === 'github') ||
                                (item.key === 'twitch_oauth' && a.oauthId === 'twitch')
                            );
                            if (oauthAdapter) {
                              void handleConnectOAuth(oauthAdapter);
                            }
                          }}
                          className="px-2.5 py-1 rounded bg-blue-600 hover:bg-blue-500 text-white font-medium"
                        >
                          {item.detailedState === 'Expired' ? 'Re-authorize OAuth' : 'Connect OAuth'}
                        </button>
                      )}
                    {item.canTest && item.key !== 'discord_webhook' && (
                      <button
                        type="button"
                        disabled={testingIntegrationKey === item.key}
                        onClick={() => handleTestCentralIntegration(item.key)}
                        className="px-2.5 py-1 rounded border border-blue-500/40 text-blue-500 hover:bg-blue-500/10 font-medium disabled:opacity-50"
                      >
                        {testingIntegrationKey === item.key ? 'Testing...' : 'Test Connection'}
                      </button>
                    )}
                    {item.canDisconnect && (
                      <button
                        type="button"
                        disabled={disconnectingIntegrationKey === item.key}
                        onClick={() => handleDisconnectCentralIntegration(item.key, item.name)}
                        className="px-2.5 py-1 rounded border border-rose-500/40 text-rose-500 hover:bg-rose-500/10 font-medium disabled:opacity-50"
                      >
                        {disconnectingIntegrationKey === item.key ? 'Revoking...' : 'Disconnect'}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Live Integration Ecosystem */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <h2 className="font-display text-base font-semibold flex items-center gap-2">
            <Plug className="w-4 h-4 text-blue-500" />
            <span>{isAr ? 'إدارة الحسابات المتصلة والتنبيهات' : 'Linked Accounts & Alerts'}</span>
          </h2>
          {user && isGlobalMod && (
            <button
              type="button"
              onClick={handleLoadOAuthDiagnostics}
              className="inline-flex items-center gap-1.5 text-xs font-mono text-blue-500 hover:underline w-fit"
            >
              <Sliders className="w-3.5 h-3.5" />
              <span>{showOAuthDiag ? 'Hide OAuth Callback Console' : 'Inspect OAuth Setup & Exact Callback URLs'}</span>
            </button>
          )}
        </div>

        {showOAuthDiag && oauthDiagMap && user && isGlobalMod && (
          <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] space-y-3 text-xs">
            <p className="font-semibold text-slate-700 dark:text-slate-200">
              OAuth Provider Readiness & Authorized Redirect URIs
            </p>
            {isGlobalMod && (
              <div className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 font-mono">
                <span className="font-semibold text-slate-900 dark:text-white">Signing & Encryption Secrets</span>
                <span className={oauthMissingSecrets.length === 0 ? 'text-emerald-500' : 'text-amber-500'}>
                  {oauthMissingSecrets.length === 0
                    ? 'Configured (>= 32 chars)'
                    : `Missing/Weak: ${oauthMissingSecrets.join(', ')}`}
                </span>
              </div>
            )}
            <div className="space-y-2.5">
              {Object.entries(oauthDiagMap).map(([key, item]) => (
                <div key={key} className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 space-y-1">
                  <div className="flex items-center justify-between font-mono">
                    <span className="font-semibold text-slate-900 dark:text-white">{item.label}</span>
                    <span className={item.configured ? 'text-emerald-500' : 'text-amber-500'}>
                      {item.configured
                        ? 'Provider Ready'
                        : isGlobalMod && item.missingEnvVars.length > 0
                        ? `Missing: ${item.missingEnvVars.join(', ')}`
                        : 'Not Configured on Server'}
                    </span>
                  </div>
                  {(['production', 'development'] as const).map((envKind) => {
                    const cbUrl = item.callbackUrls[envKind];
                    if (!cbUrl) return null;
                    const envLabel = envKind === 'production' ? 'Platform' : 'Dev';
                    return (
                      <div key={envKind} className="flex items-center justify-between gap-2 font-mono text-[11px] text-slate-500">
                        <span className="truncate">
                          {envLabel}: {cbUrl}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            void copyTextToClipboard(cbUrl).then((ok) => {
                              if (ok) {
                                setCopiedCbKey(`${key}_${envKind}`);
                                setTimeout(() => setCopiedCbKey(null), 1500);
                              } else {
                                pushToast('Unable to copy callback URL automatically.', 'error');
                              }
                            });
                          }}
                          aria-label={`Copy ${item.label} ${envLabel} callback URL`}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-slate-200 dark:border-slate-700 shrink-0"
                        >
                          {copiedCbKey === `${key}_${envKind}` ? (
                            <Check className="w-3 h-3 text-emerald-500" />
                          ) : (
                            <Copy className="w-3 h-3" />
                          )}
                          <span>Copy</span>
                        </button>
                      </div>
                    );
                  })}
                </div>
              ))}
              {addonEnvDiag?.discordBot && (
                <div className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 font-mono">
                  <span className="font-semibold text-slate-900 dark:text-white">
                    Discord Bot (Community OS — DISCORD_BOT_CLIENT_ID, DISCORD_BOT_TOKEN)
                  </span>
                  <span className={addonEnvDiag.discordBot.configured ? 'text-emerald-500' : 'text-amber-500'}>
                    {addonEnvDiag.discordBot.configured
                      ? 'Env Configured'
                      : `Missing: ${addonEnvDiag.discordBot.missingEnvVars.join(', ')}`}
                  </span>
                </div>
              )}
              {addonEnvDiag?.githubApp && (
                <div className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 space-y-1 font-mono">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900 dark:text-white">
                      GitHub App (Org &amp; Repo Tokens — GITHUB_APP_ID, GITHUB_APP_SLUG, GITHUB_APP_PRIVATE_KEY_BASE64)
                    </span>
                    <span className={addonEnvDiag.githubApp.configured ? 'text-emerald-500' : 'text-amber-500'}>
                      {addonEnvDiag.githubApp.configured
                        ? `Env Configured${addonEnvDiag.githubApp.slug ? ` (@${addonEnvDiag.githubApp.slug})` : ''}`
                        : `Needs Fix: ${addonEnvDiag.githubApp.missingEnvVars.join(', ')}`}
                    </span>
                  </div>
                  {(addonEnvDiag.githubApp.slugError || addonEnvDiag.githubApp.keyError) && (
                    <p className="text-[11px] text-amber-500 font-sans">
                      {[addonEnvDiag.githubApp.slugError, addonEnvDiag.githubApp.keyError].filter(Boolean).join(' • ')}
                    </p>
                  )}
                </div>
              )}
            </div>
          </div>
        )}

        {oauthHelper && (
          <div className="p-4 rounded-lg border border-amber-500/40 bg-amber-500/10 text-xs space-y-2">
            <p className="font-semibold text-amber-600 dark:text-amber-300">
              {oauthHelper.provider}: {oauthHelper.error}
            </p>
            {isGlobalMod && oauthHelper.missingEnvVars && oauthHelper.missingEnvVars.length > 0 && (
              <p className="font-mono text-[11px] text-slate-700 dark:text-slate-300">
                Missing Environment Variables: {oauthHelper.missingEnvVars.join(', ')}
              </p>
            )}
            {isGlobalMod && oauthHelper.callbackUrls && (
              <div className="font-mono text-[11px] text-slate-600 dark:text-slate-400 space-y-0.5">
                {oauthHelper.callbackUrls.production && (
                  <p>Platform Callback: {oauthHelper.callbackUrls.production}</p>
                )}
                <p>Dev Callback: {oauthHelper.callbackUrls.development}</p>
              </div>
            )}
          </div>
        )}

        {/* Dedicated YouTube Data API v3 (Google OAuth2) Adapter */}
        {(() => {
          const ytConn = (data.youtubeConnections || []).find((c) => c.status !== 'disconnected') || null;
          const ytConnected = Boolean(ytConn && ytConn.status === 'connected');
          return (
            <div className="py-4 border-b border-slate-200 dark:border-slate-800 space-y-2 text-xs">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-1 flex-1">
                  <div className="flex flex-wrap items-center gap-2 font-mono font-semibold">
                    <Youtube className="w-4 h-4 text-rose-500 shrink-0" />
                    <span>YouTube Data API v3 (Google OAuth2)</span>
                    <span>·</span>
                    {ytConnected && ytConn ? (
                      <span className="text-emerald-500 inline-flex items-center gap-1">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>Connected ({ytConn.channelTitle})</span>
                      </span>
                    ) : (
                      <span className="text-slate-500 inline-flex items-center gap-1">
                        <XCircle className="w-3.5 h-3.5" />
                        <span>{ytConn ? ytConn.status : 'disconnected'}</span>
                      </span>
                    )}
                    {ytConn?.lastSyncAt && (
                      <span className="text-[11px] text-slate-400 font-normal">
                        · Synced {new Date(ytConn.lastSyncAt).toLocaleString()}
                      </span>
                    )}
                  </div>
                  <p className="text-slate-600 dark:text-slate-400">
                    {isAr
                      ? 'يربط قناة يوتيوب الخاصة بك بمركز صنّاع المحتوى لجلب الفيديوهات والبحث فيها (قراءة فقط). يمكنك رفع ملفات الترجمة .srt أو .vtt يدوياً.'
                      : 'Connects your YouTube Creator channel to Creator Hub with read-only access to your channel and uploads. Upload .srt or .vtt files for timestamped caption search.'}
                  </p>
                  {isGlobalMod && (
                    <p className="text-slate-500 font-mono text-[11px]">
                      Scope: https://www.googleapis.com/auth/youtube.readonly
                    </p>
                  )}
                  {ytConn?.lastError && (
                    <p className="text-rose-500 font-mono text-[11px]">Last Error: {ytConn.lastError}</p>
                  )}
                  {ytPopupFallbackUrl && (
                    <a
                      href={ytPopupFallbackUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 hover:underline font-medium"
                    >
                      <span>Continue YouTube Google OAuth in New Tab</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {onNavigate && (
                    <button
                      type="button"
                      onClick={() => onNavigate('creators')}
                      className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 font-medium whitespace-nowrap"
                    >
                      Open Creator Hub
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={ytBusy}
                    onClick={handleConnectYoutubeOAuth}
                    className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-medium whitespace-nowrap disabled:opacity-50"
                  >
                    {ytBusy ? 'Connecting...' : ytConn ? 'Reconnect YouTube' : 'Connect YouTube'}
                  </button>
                  {ytConnected && (
                    <button
                      type="button"
                      disabled={ytBusy}
                      onClick={handleDisconnectYoutubeOAuth}
                      className="px-3 py-1.5 rounded-lg border border-rose-500/40 text-rose-500 font-medium disabled:opacity-50"
                    >
                      Disconnect
                    </button>
                  )}
                </div>
              </div>
            </div>
          );
        })()}

        <div className="divide-y divide-slate-200 dark:divide-slate-800">
          {CANONICAL_ADAPTERS.map((adapter) => {
            const intg = data.integrations.find((i) => i.provider === adapter.provider);
            const isConnected = intg?.status === 'connected';
            return (
              <div key={adapter.provider} className="py-4 space-y-3 text-xs">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-1 flex-1">
                    <div className="flex flex-wrap items-center gap-2 font-mono font-semibold">
                      <span>{adapter.provider}</span>
                      <span>·</span>
                      {isConnected ? (
                        <span className="text-emerald-500 inline-flex items-center gap-1">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>
                            Connected
                            {intg?.providerUsername
                              ? ` (@${intg.providerUsername})`
                              : intg?.config?.target
                              ? ` (${intg.config.target})`
                              : ''}
                          </span>
                        </span>
                      ) : (
                        <span className="text-slate-500 inline-flex items-center gap-1">
                          <XCircle className="w-3.5 h-3.5" />
                          <span>{(intg?.status || 'disconnected').replace(/_/g, ' ')}</span>
                        </span>
                      )}
                      {intg?.lastSyncAt && (
                        <span className="text-[11px] text-slate-400 font-normal">
                          · Synced {new Date(intg.lastSyncAt).toLocaleString()}
                        </span>
                      )}
                    </div>
                    {isGlobalMod && (
                      <p className="text-slate-500 font-mono text-[11px]">
                        Scopes: {(intg?.scopes?.length ? intg.scopes : adapter.defaultScopes).join(', ')}
                      </p>
                    )}
                    <p className="text-slate-600 dark:text-slate-400">{adapter.disclosure}</p>
                    {intg?.lastError && (
                      <p className="text-rose-500 font-mono text-[11px]">Last Error: {intg.lastError}</p>
                    )}
                  </div>

                  {adapter.kind === 'oauth' ? (
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {adapter.provider === 'Discord OAuth2' && isConnected && (
                        <button
                          type="button"
                          onClick={handleSyncDiscordGuilds}
                          disabled={syncingGuilds}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-blue-500/40 text-blue-500 font-medium"
                        >
                          <RefreshCw className={`w-3.5 h-3.5 ${syncingGuilds ? 'animate-spin' : ''}`} />
                          <span>Sync Discord Guilds</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleConnectOAuth(adapter)}
                        className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-medium whitespace-nowrap"
                      >
                        {isConnected ? 'Reconnect OAuth' : 'Connect OAuth'}
                      </button>
                      {isConnected && (
                        <button
                          type="button"
                          onClick={() => handleDisconnectIntegration(adapter.provider)}
                          className="px-3 py-1.5 rounded-lg border border-rose-500/40 text-rose-500 font-medium"
                        >
                          Disconnect
                        </button>
                      )}
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <input
                        type="url"
                        value={intConfigs['Discord Webhook'] ?? ''}
                        onChange={(e) =>
                          setIntConfigs((prev) => ({ ...prev, 'Discord Webhook': e.target.value }))
                        }
                        placeholder={
                          isConnected
                            ? 'Enter new webhook URL to replace...'
                            : 'https://discord.com/api/webhooks/...'
                        }
                        className="w-full sm:w-60 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-2.5 py-1.5 text-xs font-mono"
                      />
                      {isConnected && (
                        <button
                          type="button"
                          onClick={() => handleTestSaveDiscordWebhook(true)}
                          className="px-3 py-1.5 rounded-lg border border-emerald-500/40 text-emerald-500 font-medium whitespace-nowrap"
                        >
                          Test Saved Webhook
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleTestSaveDiscordWebhook(false)}
                        className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-medium whitespace-nowrap"
                      >
                        Test & Save Webhook
                      </button>
                      {isConnected && (
                        <button
                          type="button"
                          onClick={() => handleDisconnectIntegration('Discord Webhook')}
                          className="px-3 py-1.5 rounded-lg border border-rose-500/40 text-rose-500 font-medium"
                        >
                          Disconnect
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {/* Feature 4: Synced Discord Guilds with 1-Click Server/Community Binding */}
                {adapter.provider === 'Discord OAuth2' && discordGuilds.length > 0 && (
                  <div className="p-3 rounded-lg bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800 space-y-2">
                    <div className="flex items-center justify-between">
                      <p className="text-[11px] font-semibold text-slate-500">
                        Synced Discord Guilds ({discordGuilds.length})
                      </p>
                      {intg?.config?.boundGuildName && (
                        <span className="text-[11px] font-mono text-emerald-600 dark:text-emerald-400">
                          Bound: {intg.config.boundGuildName}
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-500">
                      Discord OAuth login alone does not grant server ownership or management; only guilds where you hold Owner, Administrator, or Manage Guild permissions can be bound.
                    </p>
                    <div className="grid grid-cols-1 gap-2">
                      {discordGuilds.map((g) => {
                        const isBound = intg?.config?.boundGuildId === g.id;
                        const manageable = g.canManageGuild !== undefined ? g.canManageGuild : g.owner;
                        const defaultTarget =
                          bindTargetMap[g.id] ||
                          (myOwnedServers[0]
                            ? `server:${myOwnedServers[0].id}`
                            : myOwnedCommunities[0]
                            ? `community:${myOwnedCommunities[0].id}`
                            : '');
                        return (
                          <div
                            key={g.id}
                            className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-3 py-2 rounded border border-slate-200 dark:border-slate-800 font-mono text-[11px]"
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="truncate font-semibold text-slate-900 dark:text-white">{g.name}</span>
                              <span className={manageable ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-500'}>
                                ({g.owner ? 'Owner' : manageable ? 'Manage Guild' : 'Member Only — Unauthorized'})
                              </span>
                              {isBound && (
                                <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                                  · Bound
                                </span>
                              )}
                            </div>
                            {(myOwnedServers.length > 0 || myOwnedCommunities.length > 0) && (
                              <div className="flex items-center gap-1.5 shrink-0">
                                <select
                                  aria-label={`Target server or community for guild ${g.name}`}
                                  value={defaultTarget}
                                  disabled={!manageable}
                                  onChange={(e) =>
                                    setBindTargetMap((prev) => ({ ...prev, [g.id]: e.target.value }))
                                  }
                                  className="rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] px-2 py-1 text-[11px] disabled:opacity-50"
                                >
                                  {myOwnedServers.map((s) => (
                                    <option key={`server:${s.id}`} value={`server:${s.id}`}>
                                      Server: {s.name}
                                    </option>
                                  ))}
                                  {myOwnedCommunities.map((c) => (
                                    <option key={`community:${c.id}`} value={`community:${c.id}`}>
                                      Community: {c.name}
                                    </option>
                                  ))}
                                </select>
                                <button
                                  type="button"
                                  disabled={!manageable || bindingGuildId === g.id}
                                  onClick={() => handleBindDiscordGuild(g)}
                                  className="px-2.5 py-1 rounded bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-sans font-medium disabled:opacity-40"
                                >
                                  {bindingGuildId === g.id ? 'Binding...' : manageable ? 'Bind Guild' : 'No Permission'}
                                </button>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Feature 1: Cross-Platform Automation Trigger Rules under Discord Webhook */}
                {adapter.provider === 'Discord Webhook' && isConnected && (
                  <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800 space-y-3">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <p className="text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                        Cross-Platform Automation Bridge — Event Triggers
                      </p>
                      <div className="flex items-center gap-2">
                        <select
                          aria-label="Webhook server scope"
                          value={webhookServerId}
                          onChange={(e) => setWebhookServerId(e.target.value)}
                          className="rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] px-2 py-1 text-[11px]"
                        >
                          <option value="">All Owned Servers (Default)</option>
                          {myOwnedServers.map((s) => (
                            <option key={s.id} value={String(s.id)}>
                              Scope: {s.name}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          onClick={handleSaveAutomationRules}
                          className="px-2.5 py-1 rounded bg-blue-600 hover:bg-blue-500 text-white text-[11px] font-medium"
                        >
                          Save Rules
                        </button>
                      </div>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 text-[11px]">
                      {(
                        [
                          ['fixloop_critical', 'FIXLOOP Critical / High Issues'],
                          ['fivem_ingame_report', 'FiveM /sqreport In-Game Reports'],
                          ['server_status_change', 'Server Availability Changes'],
                          ['github_release_synced', 'GitHub Releases & Escalated Issues'],
                          ['twitch_go_live', 'Twitch Creator Go-Live Relay'],
                        ] as [AutomationEventKey, string][]
                      ).map(([ruleKey, label]) => (
                        <label key={ruleKey} className="inline-flex items-center gap-2 cursor-pointer text-slate-600 dark:text-slate-300">
                          <input
                            type="checkbox"
                            checked={automationRules[ruleKey] ?? DEFAULT_AUTOMATION_RULES[ruleKey]}
                            onChange={(e) =>
                              setAutomationRules((prev) => ({ ...prev, [ruleKey]: e.target.checked }))
                            }
                          />
                          <span>{label}</span>
                        </label>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Integration Delivery & OAuth Audit Trail */}
        {integrationAuditLogs.length > 0 && (
          <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
            <p className="text-xs font-semibold text-slate-600 dark:text-slate-300">
              Recent Integration & Webhook Audit Log ({integrationAuditLogs.length})
            </p>
            <div className="space-y-1.5 text-[11px] font-mono">
              {integrationAuditLogs.map((log) => (
                <div key={log.id} className="flex items-center justify-between gap-2 text-slate-500">
                  <span>
                    <strong className="text-slate-700 dark:text-slate-300">{log.action}</strong> · {log.targetType} #{log.targetId}
                  </span>
                  <span>{new Date(log.createdAt).toLocaleString()}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Safety List Manager (Blocked / Muted / Hidden) */}
      {user &&
        ((user.safetyPrefs?.blockedUserIds?.length || 0) > 0 ||
          (user.safetyPrefs?.mutedUserIds?.length || 0) > 0 ||
          (user.safetyPrefs?.hiddenPostIds?.length || 0) > 0) && (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 space-y-3 text-xs">
            <h2 className="font-display text-sm font-semibold flex items-center gap-2">
              <Shield className="w-4 h-4 text-amber-500" />
              <span>Blocked Users, Muted Accounts & Hidden Posts</span>
            </h2>
            <div className="flex flex-wrap gap-2">
              {(user.safetyPrefs?.blockedUserIds || []).map((uid) => {
                const targetUser = data.users.find((u) => u.id === uid);
                return (
                  <button
                    key={`blk-${uid}`}
                    type="button"
                    onClick={() => handleSafetyUndo('block_user', uid)}
                    className="px-2.5 py-1 rounded border border-rose-500/30 text-rose-500 hover:bg-rose-500/10 font-mono"
                  >
                    Unblock @{targetUser?.handle || `user-${uid}`}
                  </button>
                );
              })}
              {(user.safetyPrefs?.mutedUserIds || []).map((uid) => {
                const targetUser = data.users.find((u) => u.id === uid);
                return (
                  <button
                    key={`mute-${uid}`}
                    type="button"
                    onClick={() => handleSafetyUndo('mute_user', uid)}
                    className="px-2.5 py-1 rounded border border-amber-500/30 text-amber-500 hover:bg-amber-500/10 font-mono"
                  >
                    Unmute @{targetUser?.handle || `user-${uid}`}
                  </button>
                );
              })}
              {(user.safetyPrefs?.hiddenPostIds || []).map((pid) => (
                <button
                  key={`hide-${pid}`}
                  type="button"
                  onClick={() => handleSafetyUndo('hide_post', pid)}
                  className="px-2.5 py-1 rounded border border-slate-500/30 text-slate-400 hover:bg-slate-500/10 font-mono"
                >
                  Unhide Post #{pid}
                </button>
              ))}
            </div>
          </div>
        )}

      {/* Settings > Billing (Single Whop Product, Role-Aware Pricing) */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-semibold flex items-center gap-2">
              <CreditCard className="w-4 h-4 text-blue-500" />
              <span>Billing &amp; Subscription</span>
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-2xl">
              SIDEQUEST NETWORK uses one Whop product (<span className="font-medium text-slate-700 dark:text-slate-200">SIDEQUEST NETWORK Membership</span>).
              Every account starts on Free ($0/mo), and Settings &gt; Billing only shows the plan matching your verified role or active workspace.
              Included team seats (Staff, Server Admin, Team Members, Moderators, Support Agents) are covered by the workspace Billing Owner.
            </p>
          </div>
          <a
            href="/billing"
            className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold shrink-0"
          >
            Open Settings &gt; Billing →
          </a>
        </div>

        {myOrganizations.length > 0 &&
          Boolean(user?.roles.includes('SIDEQUEST Administrator')) && (
          <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3 text-xs">
            <p className="font-semibold text-slate-700 dark:text-slate-300">
              Platform Admin Organization Override ({myOrganizations.length})
            </p>
            <div className="space-y-2">
              {myOrganizations.map((org) => (
                <div
                  key={org.id}
                  className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                >
                  <div>
                    <span className="font-semibold text-slate-900 dark:text-white">{org.name}</span>
                    <span className="font-mono text-blue-500 ms-2">Active Tier: {org.plan.toUpperCase()}</span>
                  </div>
                  <div className="flex flex-wrap gap-1.5 shrink-0">
                    {(['free', 'pro', 'enterprise'] as const).map((plan) => (
                      <button
                        key={plan}
                        type="button"
                        disabled={org.plan === plan}
                        onClick={() => handleUpdateOrgPlan(org.id, plan)}
                        className={`px-3 py-1 rounded border text-[11px] font-mono uppercase ${
                          org.plan === plan
                            ? 'border-blue-500 bg-blue-600 text-white'
                            : 'border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
                        }`}
                      >
                        {plan}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Danger Zone: Account Deletion */}
      {user && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/5 p-6 space-y-3 text-xs">
          <h2 className="font-display text-sm font-semibold text-rose-500 flex items-center gap-2">
            <Trash2 className="w-4 h-4" />
            <span>Danger Zone — Permanent Account Deletion</span>
          </h2>
          <p className="text-slate-600 dark:text-slate-400">
            Deleting your SIDEQUEST NETWORK account permanently removes your profile, connected account tokens, saved Clip Studio projects, notifications, and workspace ownership records from your account.
          </p>
          {!confirmDeleteOpen ? (
            <button
              type="button"
              onClick={() => setConfirmDeleteOpen(true)}
              className="px-4 py-2 rounded-lg border border-rose-500/50 text-rose-500 hover:bg-rose-500/10 font-medium"
            >
              Delete My Account
            </button>
          ) : (
            <div className="p-4 rounded-lg border border-rose-500/40 bg-white dark:bg-[#0B0F17] space-y-3">
              <p className="font-semibold text-rose-500">
                Confirm permanent deletion of @{user.handle}? This action cannot be undone.
              </p>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={deletingAccount}
                  onClick={handleDeleteMyAccount}
                  className="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-medium disabled:opacity-50"
                >
                  {deletingAccount ? 'Deleting...' : 'Confirm Permanent Deletion'}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDeleteOpen(false)}
                  className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
