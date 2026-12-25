'use client';

import React, { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  X,
  UserPlus,
  UserCheck,
  MessageSquare,
  ExternalLink,
  Award,
  Code2,
  ShieldAlert,
  Clock,
  Box,
  Download,
  Lock,
  CheckCircle2,
} from 'lucide-react';
import type { BootstrapPayload, NavSection } from '../types/platform';
import { useAuth } from '../context/AuthContext';
import { computeContributionLedger } from '../lib/fivem-parser';
import { sanitizePortfolioLinks } from '../lib/integration-utils';
import { computeVerifiedPlayerAchievements, sanitizePlayerPassPrivacy } from '../lib/player-pass';
import { t } from '../lib/i18n';
import { useModalFocusTrap } from '../lib/useModalFocusTrap';
import { sanitizeHttpUrl } from '../lib/url-safety';

interface MemberProfileModalProps {
  userId: number | null;
  data: BootstrapPayload;
  onClose: () => void;
  onRefresh: () => Promise<void>;
  onStartDm: (recipientUserId: number) => void;
  onNavigate?: (nav: NavSection, extraParams?: Record<string, string | null>) => void;
}

export function MemberProfileModal({
  userId,
  data,
  onClose,
  onRefresh,
  onStartDm,
  onNavigate,
}: MemberProfileModalProps) {
  const { apiFetch, openAuthModal, pushToast, locale } = useAuth();
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const modalRef = useModalFocusTrap(Boolean(userId), onClose);

  const member = userId ? data.users.find((u) => u.id === userId) || null : null;

  const currentUser = data.currentUser;
  const isSelf = member ? currentUser?.id === member.id : false;
  const isFollowing = member
    ? data.follows.some((f) => f.targetType === 'user' && f.targetId === member.id)
    : false;
  const friendship =
    currentUser && member
      ? data.friendships.find(
          (fr) =>
            (fr.requesterId === currentUser.id && fr.addresseeId === member.id) ||
            (fr.requesterId === member.id && fr.addresseeId === currentUser.id)
        ) || null
      : null;

  const isBlocked = member
    ? Boolean(currentUser?.safetyPrefs?.blockedUserIds?.includes(member.id))
    : false;
  const [failedPreviewIds, setFailedPreviewIds] = useState<Record<number, boolean>>({});
  const memberResources = member ? data.resources.filter((r) => r.developerId === member.id) : [];
  const collaboratorAssetIds = new Set(
    currentUser
      ? (data.assetCollaborators || [])
          .filter((c) => c.userId === currentUser.id)
          .map((c) => c.assetProjectId)
      : []
  );
  const memberAssets = member
    ? data.assetProjects.filter((a) => {
        if (a.ownerId !== member.id) return false;
        const isPublicPublished =
          a.visibility === 'public' && (a.reviewStatus === 'published' || a.status === 'published');
        if (isPublicPublished) return true;
        return Boolean(currentUser && (currentUser.id === a.ownerId || collaboratorAssetIds.has(a.id)));
      })
    : [];
  const privacy = member ? sanitizePlayerPassPrivacy(member.playerPassPrivacy) : sanitizePlayerPassPrivacy(null);
  const canViewSection = (flag: boolean) => isSelf || (Boolean(member?.playerPassPublic) && flag);

  const memberCreds =
    member && canViewSection(privacy.showCredentials)
      ? data.credentials.filter((c) => c.userId === member.id && c.consentVisible && c.status === 'active')
      : [];
  const portfolioLinks =
    member && canViewSection(privacy.showPortfolioLinks) ? sanitizePortfolioLinks(member.portfolioLinks) : [];
  const oauthBadges =
    member && canViewSection(privacy.showOAuthAccounts)
      ? data.publicOAuthBadges?.[member.id] || []
      : [];

  const ledger = member
    ? computeContributionLedger({
        userId: member.id,
        issues: data.issues,
        fixVerifications: data.fixVerifications,
        compatibilityTests: data.compatibilityTests,
        benchmarks: data.resourceBenchmarks || [],
        resources: data.resources,
        credentials: data.credentials,
        communityCount: 0,
      })
    : {
        issuesReported: 0,
        fixesVerified: 0,
        compatTestsRun: 0,
        resmonBenchmarksLogged: 0,
        resourcesMaintained: 0,
      };

  const memberVerifiedSubsCount = member
    ? data.campaignSubmissions.filter((s) => s.participantUserId === member.id && s.status === 'verified').length
    : 0;
  const memberPublishedAssetsCount = memberAssets.filter(
    (a) => a.visibility === 'public' && (a.reviewStatus === 'published' || a.status === 'published')
  ).length;
  const memberAchievements =
    member && canViewSection(privacy.showCredentials)
      ? computeVerifiedPlayerAchievements({
          fixesVerified: ledger.fixesVerified,
          issuesReported: ledger.issuesReported,
          compatTestsRun: ledger.compatTestsRun,
          resmonBenchmarksLogged: ledger.resmonBenchmarksLogged,
          resourcesMaintained: ledger.resourcesMaintained,
          publishedAssetsCount: memberPublishedAssetsCount,
          verifiedCampaignEntriesCount: memberVerifiedSubsCount,
          activePublicCommunityCount: 0,
          oauthProviders: oauthBadges.map((b) =>
            b.provider.replace(' OAuth2', '').replace(' OAuth', '')
          ),
        })
      : [];

  const handleFollow = async () => {
    if (!member) return;
    if (!currentUser) {
      openAuthModal('signin');
      return;
    }
    setBusyAction('follow');
    try {
      const res = await apiFetch('/api/social', {
        method: 'POST',
        body: JSON.stringify({ action: 'follow', targetType: 'user', targetId: member.id }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        pushToast(json.error || 'Could not update follow status.', 'error');
        return;
      }
      pushToast(
        json.following ? `Following ${member.displayName}` : `Unfollowed ${member.displayName}`,
        'success'
      );
      await onRefresh();
    } finally {
      setBusyAction(null);
    }
  };

  const handleFriendAction = async () => {
    if (!member) return;
    if (!currentUser) {
      openAuthModal('signin');
      return;
    }
    setBusyAction('friend');
    try {
      if (friendship && friendship.status === 'pending' && friendship.addresseeId === currentUser.id) {
        const res = await apiFetch('/api/social', {
          method: 'POST',
          body: JSON.stringify({
            action: 'respond_friend',
            friendshipId: friendship.id,
            decision: 'accepted',
          }),
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) {
          pushToast(json.error || 'Could not accept friend request.', 'error');
          return;
        }
        pushToast(`Connected with ${member.displayName}.`, 'success');
      } else {
        const res = await apiFetch('/api/social', {
          method: 'POST',
          body: JSON.stringify({ action: 'friend_request', addresseeId: member.id }),
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) {
          pushToast(json.error || 'Could not send friend request.', 'error');
          return;
        }
        pushToast(`Friend request sent to ${member.displayName}.`, 'success');
      }
      await onRefresh();
    } finally {
      setBusyAction(null);
    }
  };

  const dmBlockedByPrivacy = member
    ? member.messagePrivacy === 'nobody' ||
      (member.messagePrivacy === 'friends' && friendship?.status !== 'accepted')
    : false;

  return (
    <AnimatePresence>
      {member && (
        <div
          ref={modalRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby="member-profile-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            className="fixed inset-0 bg-black/70 backdrop-blur-xs"
            onClick={onClose}
          />
          <motion.div
            initial={{ opacity: 0, y: 10, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.98 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
            className="relative z-10 w-full max-w-2xl rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0E1420] shadow-2xl overflow-hidden"
          >
        {/* Header */}
        <div className="px-6 py-5 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-4">
          <div className="flex items-center gap-4 min-w-0">
            <div
              className="w-12 h-12 rounded-xl flex items-center justify-center text-base font-bold text-white shrink-0"
              style={{ backgroundColor: member.avatarColor || '#2563EB' }}
            >
              {member.displayName.slice(0, 2).toUpperCase()}
            </div>
            <div className="min-w-0">
              <h2
                id="member-profile-modal-title"
                className="font-display text-lg font-bold text-slate-900 dark:text-white truncate"
              >
                {member.displayName}
              </h2>
              <p className="text-xs font-mono text-blue-600 dark:text-blue-400 truncate">
                @{member.handle} · {(member.roles || ['Player']).slice(0, 3).join(' · ')}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t(locale, 'close_label')}
            className="p-2 rounded-lg text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-6 space-y-5 max-h-[75vh] overflow-y-auto text-xs">
          {!member.playerPassPublic && !isSelf && (
            <div className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] flex items-center gap-2 text-slate-500">
              <Lock className="w-3.5 h-3.5 shrink-0" />
              <span>This member set their Player Pass to private. Restricted sections are hidden.</span>
            </div>
          )}

          {canViewSection(privacy.showBio) && member.bio && (
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">{member.bio}</p>
          )}

          {oauthBadges.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                OAuth Verified:
              </span>
              {oauthBadges.map((badge) => {
                const label = `${badge.provider.replace(' OAuth2', '').replace(' OAuth', '')}: ${badge.username}`;
                const safeProfileUrl = sanitizeHttpUrl(badge.profileUrl, 300);
                if (safeProfileUrl) {
                  return (
                    <a
                      key={`${badge.provider}-${badge.username}`}
                      href={safeProfileUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 text-[11px] font-mono text-emerald-600 dark:text-emerald-300"
                    >
                      <CheckCircle2 className="w-3 h-3 shrink-0" />
                      <span>{label}</span>
                      {badge.isLive && (
                        <span className="ms-1 px-1 py-0.2 rounded bg-rose-500 text-white text-[9px] font-bold">
                          LIVE
                        </span>
                      )}
                    </a>
                  );
                }
                return (
                  <span
                    key={`${badge.provider}-${badge.username}`}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-emerald-500/40 bg-emerald-500/10 text-[11px] font-mono text-emerald-600 dark:text-emerald-300"
                  >
                    <CheckCircle2 className="w-3 h-3 shrink-0" />
                    <span>{label}</span>
                  </span>
                );
              })}
            </div>
          )}

          {/* Action Bar */}
          {!isSelf && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={handleFollow}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap shrink-0 disabled:opacity-50 ${
                  isFollowing
                    ? 'border-blue-500 bg-blue-600/10 text-blue-600 dark:text-blue-400'
                    : 'bg-blue-600 hover:bg-blue-500 border-transparent text-white'
                }`}
              >
                {isFollowing ? <UserCheck className="w-3.5 h-3.5" /> : <UserPlus className="w-3.5 h-3.5" />}
                <span>{isFollowing ? t(locale, 'following') : t(locale, 'follow')}</span>
              </button>

              {friendship?.status === 'accepted' ? (
                <span className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 font-medium">
                  <UserCheck className="w-3.5 h-3.5" />
                  <span>{t(locale, 'friends_connected')}</span>
                </span>
              ) : friendship?.status === 'pending' && friendship.requesterId === currentUser?.id ? (
                <span className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500">
                  <Clock className="w-3.5 h-3.5" />
                  <span>{t(locale, 'friend_pending')}</span>
                </span>
              ) : (
                <button
                  type="button"
                  disabled={busyAction !== null || isBlocked}
                  onClick={handleFriendAction}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 font-medium whitespace-nowrap shrink-0 disabled:opacity-50"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  <span>
                    {friendship?.status === 'pending' ? 'Accept Friend Request' : t(locale, 'add_friend')}
                  </span>
                </button>
              )}

              <button
                type="button"
                disabled={isBlocked || dmBlockedByPrivacy}
                onClick={() => {
                  onClose();
                  onStartDm(member.id);
                }}
                title={
                  isBlocked
                    ? 'Member is blocked'
                    : dmBlockedByPrivacy
                    ? `DM privacy: ${member.messagePrivacy}`
                    : 'Open Direct Message'
                }
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 font-medium whitespace-nowrap shrink-0 disabled:opacity-40"
              >
                <MessageSquare className="w-3.5 h-3.5 text-blue-500" />
                <span>{t(locale, 'send_message')}</span>
              </button>

              {member.playerPassPublic && (
                <a
                  href={`/pass/${member.playerPassSlug}`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 font-mono text-[11px] ms-auto"
                >
                  <span>/pass/{member.playerPassSlug}</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              )}
            </div>
          )}

          {dmBlockedByPrivacy && !isSelf && (
            <div className="flex items-center gap-2 text-[11px] text-amber-600 dark:text-amber-400">
              <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
              <span>Direct message privacy set to: {member.messagePrivacy}</span>
            </div>
          )}

          {/* Verified Contribution Ledger */}
          {canViewSection(privacy.showContributionLedger) && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 py-3 border-y border-slate-200 dark:border-slate-800">
              <div>
                <p className="text-[11px] text-slate-500">Issues Reported</p>
                <p className="text-base font-mono font-bold tabular-nums text-slate-900 dark:text-white">
                  {ledger.issuesReported}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-slate-500">Fixes Verified</p>
                <p className="text-base font-mono font-bold tabular-nums text-emerald-500">
                  {ledger.fixesVerified}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-slate-500">Compat Lab Runs</p>
                <p className="text-base font-mono font-bold tabular-nums text-blue-500">
                  {ledger.compatTestsRun}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-slate-500">Resources</p>
                <p className="text-base font-mono font-bold tabular-nums text-slate-900 dark:text-white">
                  {ledger.resourcesMaintained}
                </p>
              </div>
            </div>
          )}

          {/* Stack & Skills */}
          {canViewSection(privacy.showRoles) && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <p className="text-[11px] font-mono text-slate-500 mb-1">Frameworks &amp; Languages</p>
                <p className="text-slate-700 dark:text-slate-300">
                  {[...(member.frameworks || []), ...(member.languages || [])].join(' · ') || 'Not specified'}
                </p>
              </div>
              <div>
                <p className="text-[11px] font-mono text-slate-500 mb-1">Skills</p>
                <p className="text-slate-700 dark:text-slate-300">
                  {(member.skills || []).join(' · ') || 'Not listed'}
                </p>
              </div>
            </div>
          )}

          {/* Maintained Resources */}
          {canViewSection(privacy.showProjectsAndAssets) && memberResources.length > 0 && (
            <div className="space-y-2">
              <p className="font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                <Code2 className="w-3.5 h-3.5 text-blue-500" />
                <span>Maintained FiveM Resources ({memberResources.length})</span>
              </p>
              <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl">
                {memberResources.map((res) => (
                  <div key={res.id} className="px-3.5 py-2.5 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-mono font-semibold text-slate-900 dark:text-white truncate">
                        {res.name} v{res.currentVersion}
                      </p>
                      <p className="text-[11px] text-slate-500 truncate">
                        {res.frameworkCompatibility.join(', ')} · {res.releaseChannel}
                      </p>
                    </div>
                    {onNavigate && (
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onNavigate('developers', { resource: String(res.id) });
                        }}
                        className="text-blue-600 dark:text-blue-400 hover:underline font-medium shrink-0"
                      >
                        Inspect →
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 3D Asset Portfolio (Public Published + Collaborator/Self Private Drafts) */}
          {canViewSection(privacy.showProjectsAndAssets) && memberAssets.length > 0 && (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <p className="font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                  <Box className="w-3.5 h-3.5 text-blue-500" />
                  <span>3D Asset Portfolio ({memberAssets.length})</span>
                </p>
                {onNavigate && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onNavigate('discover', { category: 'assets' });
                    }}
                    className="text-blue-600 dark:text-blue-400 hover:underline font-medium"
                  >
                    Browse 3D Assets →
                  </button>
                )}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {memberAssets.map((asset) => {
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
                        <div className="h-24 bg-slate-900 flex items-center justify-center border-b border-slate-200 dark:border-slate-800">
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
                            <Box className="w-5 h-5 text-blue-500/80" />
                          )}
                        </div>
                        <div className="p-3 space-y-1">
                          <div className="flex items-center justify-between gap-2 font-mono text-[10px] text-slate-500">
                            <span className="truncate">
                              {asset.assetType} · v{asset.currentVersion}
                            </span>
                            <span
                              className={`inline-flex items-center gap-0.5 shrink-0 ${
                                isPublicPublished ? 'text-emerald-500' : 'text-amber-500'
                              }`}
                            >
                              {!isPublicPublished && <Lock className="w-2.5 h-2.5" />}
                              <span>{isPublicPublished ? 'Public' : 'Private'}</span>
                            </span>
                          </div>
                          <p className="font-semibold text-slate-900 dark:text-white truncate">
                            {asset.name}
                          </p>
                          <p className="text-[11px] text-slate-500 line-clamp-2">
                            {asset.description ||
                              `${(asset.compatibility?.fivemFrameworks || ['Standalone']).join(' / ')} · ${asset.license || 'Custom'}`}
                          </p>
                        </div>
                      </div>
                      <div className="px-3 py-2 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 text-[11px]">
                        <span className="font-mono tabular-nums text-slate-500">
                          {asset.downloadCount || 0} downloads
                        </span>
                        {pubVer && pubVer.id > 0 ? (
                          <a
                            href={`/api/integrations/blender/download/${pubVer.id}`}
                            className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400 hover:underline font-medium whitespace-nowrap"
                          >
                            <Download className="w-3 h-3" />
                            <span>Free Download</span>
                          </a>
                        ) : onNavigate ? (
                          <button
                            type="button"
                            onClick={() => {
                              onClose();
                              onNavigate('workspace');
                            }}
                            className="text-blue-600 dark:text-blue-400 hover:underline font-medium"
                          >
                            Studio →
                          </button>
                        ) : null}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Verified Achievements & Active Consented Credentials */}
          {memberAchievements.length > 0 && (
            <div className="space-y-2">
              <p className="font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                <Award className="w-3.5 h-3.5 text-amber-500" />
                <span>Database-Verified Achievements ({memberAchievements.length})</span>
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {memberAchievements.map((ach) => (
                  <div
                    key={ach.id}
                    className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17]"
                  >
                    <p className="font-semibold text-slate-900 dark:text-white">{ach.title}</p>
                    <p className="text-[11px] text-slate-500">{ach.verificationSource}</p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {memberCreds.length > 0 && (
            <div className="space-y-2">
              <p className="font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                <Award className="w-3.5 h-3.5 text-emerald-500" />
                <span>Verified Consented Credentials ({memberCreds.length})</span>
              </p>
              <div className="space-y-1.5">
                {memberCreds.map((c) => (
                  <div
                    key={c.id}
                    className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17]"
                  >
                    <p className="font-semibold text-slate-900 dark:text-white">{c.title}</p>
                    <p className="text-[11px] text-slate-500">
                      Issued by {c.issuedByName} · {c.scope.join(', ')}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Self-Declared Portfolio Links */}
          {portfolioLinks.length > 0 && (
            <div className="flex flex-wrap items-center gap-3 pt-1">
              <span className="text-[11px] text-slate-500">Self-Declared Links:</span>
              {portfolioLinks.map((lnk, idx) => {
                const safePortfolioUrl = sanitizeHttpUrl(lnk.url, 300);
                if (!safePortfolioUrl) return null;
                return (
                  <a
                    key={`${safePortfolioUrl}-${idx}`}
                    href={safePortfolioUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 hover:underline font-mono"
                  >
                    <span>{lnk.label}</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                );
              })}
            </div>
          )}
        </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
