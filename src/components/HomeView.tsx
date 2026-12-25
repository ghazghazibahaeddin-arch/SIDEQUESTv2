'use client';

import React from 'react';
import {
  Bug,
  PenSquare,
  ArrowRight,
  CheckCircle2,
  AlertTriangle,
  Calendar,
  Users,
  Code2,
  Server,
  LogIn,
  UserPlus,
  Copy,
} from 'lucide-react';
import type { BootstrapPayload, NavSection } from '../types/platform';
import { useAuth } from '../context/AuthContext';
import { t } from '../lib/i18n';
import { copyTextToClipboard } from '../lib/clipboard';
import {
  buildIssueStatusDistribution,
  buildTimelineBuckets,
} from '../lib/analytics';
import { DistributionDonutChart, TimelineTrendChart } from './AnalyticsCharts';
import { ActivityFeed } from './ActivityFeed';
import { OnboardingAndFoundingSection } from './OnboardingAndFoundingSection';

interface HomeViewProps {
  data: BootstrapPayload;
  demoMode?: boolean;
  onToggleDemoMode?: (next: boolean) => void;
  onRefresh?: () => Promise<void>;
  onNavigate: (nav: NavSection, extraParams?: Record<string, string | null>) => void;
  onQuickReport: () => void;
  onQuickPost: () => void;
  onFollowToggle: (targetType: string, targetId: number) => Promise<void>;
  onOpenUserProfile?: (userId: number) => void;
}

export function HomeView({
  data,
  demoMode = false,
  onToggleDemoMode,
  onRefresh,
  onNavigate,
  onQuickReport,
  onQuickPost,
  onFollowToggle,
  onOpenUserProfile,
}: HomeViewProps) {
  const { locale, openAuthModal, pushToast } = useAuth();
  const userMap = new Map(data.users.map((u) => [u.id, u]));
  const followedServerIds = new Set(
    data.follows.filter((f) => f.targetType === 'server').map((f) => f.targetId)
  );
  const followedUserIds = new Set(
    data.follows.filter((f) => f.targetType === 'user').map((f) => f.targetId)
  );

  const openIssues = data.issues.filter((i) => !['Resolved', "Won't Fix", 'Duplicate'].includes(i.status));
  const resolvedIssues = data.issues.filter((i) => ['Resolved', 'Fix Released'].includes(i.status));
  const developers = data.users.filter((u) => u.roles.includes('Developer'));
  const creators = data.users.filter((u) => u.roles.includes('Creator') || u.roles.includes('Streamer'));
  const popularPosts = [...data.posts].sort((a, b) => b.reactionCount - a.reactionCount);
  const recommendedPeople = [...developers, ...creators]
    .filter((v, idx, arr) => arr.findIndex((x) => x.id === v.id) === idx)
    .slice(0, 4);

  const issueStatusSlices = buildIssueStatusDistribution(data.issues);
  const timelineBuckets = buildTimelineBuckets({
    issues: data.issues,
    verifications: data.fixVerifications,
    releases: data.releases,
    posts: data.posts,
  });

  const isAr = locale === 'ar';
  const totalServers = data.metrics?.totalServers ?? data.servers.length;
  const totalResources = data.metrics?.totalResources ?? data.resources.length;
  const totalIssues = data.metrics?.totalIssues ?? data.issues.length;
  const totalCommunities = data.metrics?.totalCommunities ?? data.communities.length;
  const openIssuesCount = data.metrics?.openIssuesCount ?? openIssues.length;
  const resolvedIssuesCount = data.metrics?.resolvedIssuesCount ?? resolvedIssues.length;

  return (
    <div className="space-y-8">
      {/* Personalized Welcome Hero */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 sm:p-8">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-6">
          <div className="max-w-2xl space-y-2.5">
            <p className="text-xs font-medium text-blue-600 dark:text-blue-400">
              {data.currentUser
                ? isAr
                  ? `مسجّل كـ ${data.currentUser.displayName} · ${data.currentUser.roles.join(' / ')}`
                  : `Signed in as ${data.currentUser.displayName} · ${data.currentUser.roles.join(' / ')}`
                : t(locale, 'tagline')}
            </p>
            <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
              {t(locale, 'welcome_title')}
            </h1>
            <p className="text-sm sm:text-base text-slate-600 dark:text-slate-400 leading-relaxed">
              {t(locale, 'welcome_subtitle')}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            {!data.currentUser && (
              <>
                <button
                  onClick={() => openAuthModal('register')}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-medium transition-colors whitespace-nowrap shrink-0"
                >
                  <UserPlus className="w-4 h-4" />
                  <span>{t(locale, 'cta_register')}</span>
                </button>
                <button
                  onClick={() => openAuthModal('signin')}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-sm font-medium transition-colors whitespace-nowrap shrink-0"
                >
                  <LogIn className="w-4 h-4" />
                  <span>{t(locale, 'cta_signin')}</span>
                </button>
              </>
            )}
            <button
              onClick={onQuickReport}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-sm font-medium transition-colors whitespace-nowrap shrink-0"
            >
              <Bug className="w-4 h-4" />
              <span>{t(locale, 'cta_report')}</span>
            </button>
            <button
              onClick={onQuickPost}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-sm font-medium transition-colors whitespace-nowrap shrink-0"
            >
              <PenSquare className="w-4 h-4" />
              <span>{t(locale, 'cta_post')}</span>
            </button>
          </div>
        </div>

        {/* Network Pulse Metrics (Real DB Counts, Tabular Numerals) */}
        <div className="mt-6 pt-6 border-t border-slate-200 dark:border-slate-800 grid grid-cols-2 sm:grid-cols-4 gap-4">
          <div>
            <p className="text-xs text-slate-500 dark:text-slate-400">{t(locale, 'metric_servers')}</p>
            <p className="mt-1 text-xl font-semibold font-mono tabular-nums text-slate-900 dark:text-white">
              {totalServers}
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-500 dark:text-slate-400">{t(locale, 'metric_resources')}</p>
            <p className="mt-1 text-xl font-semibold font-mono tabular-nums text-slate-900 dark:text-white">
              {totalResources}
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-500 dark:text-slate-400">{t(locale, 'metric_issues')}</p>
            <p className="mt-1 text-xl font-semibold font-mono tabular-nums text-slate-900 dark:text-white">
              {totalIssues}
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-500 dark:text-slate-400">{t(locale, 'metric_communities')}</p>
            <p className="mt-1 text-xl font-semibold font-mono tabular-nums text-slate-900 dark:text-white">
              {totalCommunities}
            </p>
          </div>
        </div>
      </section>

      {/* Role-Aware Onboarding Guide, Empty-Platform Orientation & Founding Members Registry */}
      <OnboardingAndFoundingSection
        data={data}
        demoMode={demoMode}
        onToggleDemoMode={(next) => onToggleDemoMode?.(next)}
        onNavigate={onNavigate}
        onRefresh={onRefresh || (async () => {})}
      />

      {/* Chart Visualizations Row */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 min-w-0">
          <TimelineTrendChart
            title={isAr ? 'مؤشر نشاط المنظومة وحل المشاكل' : 'Ecosystem Activity & Resolution Trend'}
            subtitle={
              isAr
                ? 'البلاغات اليومية في FIXLOOP، وتأكيدات الإصلاح متعددة الأطراف، ونشاط السكربتات والمجتمعات من قاعدة البيانات'
                : 'Daily FIXLOOP intake, multi-party fix verifications, and resource/community activity from live network data'
            }
            buckets={timelineBuckets}
          />
        </div>
        <div className="lg:col-span-5 min-w-0">
          <DistributionDonutChart
            title={isAr ? 'توزيع حالات بلاغات FIXLOOP' : 'FIXLOOP Lifecycle Distribution'}
            subtitle={
              isAr
                ? 'توزيع الحالات الحالية عبر كافة البلاغات العامة المتتبعة'
                : 'Current status breakdown across all tracked public issues'
            }
            slices={issueStatusSlices}
            centerLabel={isAr ? 'بلاغ' : 'Issues'}
          />
        </div>
      </section>

      {/* Main 3-Column Bento Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left & Center Column (8 cols) */}
        <div className="lg:col-span-8 min-w-0 space-y-6">
          {/* Live Activity Feed */}
          <ActivityFeed
            onNavigate={onNavigate}
            defaultLimit={10}
            refreshSignal={data.issues.length + data.posts.length + data.releases.length}
          />

          {/* Latest & Trending Discussions / Popular Posts */}
          <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 sm:p-6">
            <div className="flex items-center justify-between mb-4">
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                {t(locale, 'section_trending')}
              </h2>
              <button
                onClick={() => onNavigate('social')}
                className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap shrink-0"
              >
                <span>{t(locale, 'open_social_hub')}</span>
                <ArrowRight className="w-3.5 h-3.5 rtl:rotate-180" />
              </button>
            </div>
            {popularPosts.length === 0 ? (
              <div className="py-6 text-center space-y-2">
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  No discussions published yet. Start the first conversation in the Social Hub.
                </p>
                <button
                  onClick={onQuickPost}
                  className="px-3.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  Write First Post
                </button>
              </div>
            ) : (
              <div className="divide-y divide-slate-200 dark:divide-slate-800">
                {popularPosts.slice(0, 4).map((post) => {
                  const author = userMap.get(post.authorId);
                  return (
                    <article key={post.id} className="py-4 first:pt-0 last:pb-0">
                      <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 mb-1.5">
                        <button
                          type="button"
                          onClick={() => author && onOpenUserProfile?.(author.id)}
                          className="font-medium text-slate-800 dark:text-slate-200 hover:text-blue-500"
                        >
                          {author?.displayName || 'Community Member'}
                        </button>
                        <span aria-hidden="true">·</span>
                        <span>@{author?.handle || 'member'}</span>
                        <span aria-hidden="true">·</span>
                        <span>{post.postType.replace(/_/g, ' ')}</span>
                      </div>
                      {post.title && (
                        <h3 className="text-sm font-semibold text-slate-900 dark:text-white mb-1">
                          {post.title}
                        </h3>
                      )}
                      <p className="text-sm text-slate-600 dark:text-slate-300 line-clamp-2">
                        {post.content}
                      </p>
                      <div className="mt-2 flex items-center gap-4 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                        <span>{post.reactionCount} reactions</span>
                        <span>{post.commentCount} comments</span>
                        <span>{post.repostCount} reposts</span>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>

          {/* Open & Recently Resolved FIXLOOP Issues */}
          <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 sm:p-6">
            <div className="flex items-center justify-between mb-4">
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                {t(locale, 'section_fixloop')}
              </h2>
              <button
                onClick={() => onNavigate('fixloop')}
                className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap shrink-0"
              >
                <span>{t(locale, 'view_fixloop_console')}</span>
                <ArrowRight className="w-3.5 h-3.5 rtl:rotate-180" />
              </button>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <p className="text-xs font-medium text-amber-600 dark:text-amber-400 flex items-center gap-1.5 mb-2.5">
                  <AlertTriangle className="w-3.5 h-3.5" />
                  <span>{t(locale, 'open_issues_label')} ({openIssuesCount})</span>
                </p>
                {openIssues.length === 0 ? (
                  <div className="py-3 space-y-2">
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {isAr ? 'لا توجد بلاغات مفتوحة حالياً.' : 'No open issues reported yet.'}
                    </p>
                    <button
                      type="button"
                      onClick={onQuickReport}
                      className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
                    >
                      {isAr ? 'أبلغ عن أول مشكلة ←' : 'Report First Issue →'}
                    </button>
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {openIssues.slice(0, 3).map((issue) => (
                      <button
                        type="button"
                        key={issue.id}
                        onClick={() => onNavigate('fixloop', { issue: issue.referenceCode })}
                        className="w-full text-start p-3 rounded-lg border border-slate-200 dark:border-slate-800 hover:border-blue-500/50 cursor-pointer transition-colors"
                      >
                        <div className="flex items-center justify-between text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400 mb-1">
                          <span>{issue.referenceCode}</span>
                          <span>{issue.status}</span>
                        </div>
                        <p className="text-sm font-medium text-slate-900 dark:text-white line-clamp-1">
                          {issue.title}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                          {issue.resourceName || issue.category} · {issue.priority}
                        </p>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <p className="text-xs font-medium text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5 mb-2.5">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>{t(locale, 'resolved_issues_label')} ({resolvedIssuesCount})</span>
                </p>
                {resolvedIssues.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400 py-3">
                    {isAr ? 'ستظهر الإصلاحات الموثّقة هنا فور تأكيدها.' : 'Verified fixes will appear here once confirmed.'}
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {resolvedIssues.slice(0, 3).map((issue) => (
                      <button
                        type="button"
                        key={issue.id}
                        onClick={() => onNavigate('fixloop', { issue: issue.referenceCode })}
                        className="w-full text-start p-3 rounded-lg border border-slate-200 dark:border-slate-800 hover:border-emerald-500/50 cursor-pointer transition-colors"
                      >
                        <div className="flex items-center justify-between text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400 mb-1">
                          <span>{issue.referenceCode}</span>
                          <span className="text-emerald-600 dark:text-emerald-400">{issue.status}</span>
                        </div>
                        <p className="text-sm font-medium text-slate-900 dark:text-white line-clamp-1">
                          {issue.title}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                          Verification: {issue.fixVerificationState.replace(/_/g, ' ')}
                        </p>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </section>

          {/* New Resource Releases & Recommended Servers */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5">
              <div className="flex items-center justify-between mb-3">
                <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                  <Code2 className="w-4 h-4 text-blue-500" />
                  <span>{t(locale, 'new_releases_label')}</span>
                </h2>
                <button
                  onClick={() => onNavigate('developers')}
                  className="text-xs text-blue-600 dark:text-blue-400 hover:underline"
                >
                  {isAr ? 'كل السكربتات' : 'All Resources'}
                </button>
              </div>
              {data.resources.length === 0 ? (
                <div className="py-3 space-y-2">
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {isAr
                      ? 'لا توجد سكربتات مسجّلة بعد. يمكن للمطورين تسجيل السكربتات ومزامنة GitHub.'
                      : 'No FiveM resources registered yet. Developers can register resources and sync GitHub releases.'}
                  </p>
                  <button
                    type="button"
                    onClick={() => onNavigate('developers')}
                    className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
                  >
                    {isAr ? 'افتح ورشة المطورين ←' : 'Open Developer Workbench →'}
                  </button>
                </div>
              ) : (
                <div className="space-y-3">
                  {data.resources.slice(0, 3).map((res) => (
                    <button
                      type="button"
                      key={res.id}
                      onClick={() => onNavigate('developers', { resource: String(res.id) })}
                      className="w-full text-start pb-3 border-b border-slate-200 dark:border-slate-800 last:border-0 last:pb-0 cursor-pointer group"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-sm font-semibold font-mono text-slate-900 dark:text-white group-hover:text-blue-500">
                          {res.name}
                        </span>
                        <span className="text-xs font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                          v{res.currentVersion} · {res.releaseChannel}
                        </span>
                      </div>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 line-clamp-2">
                        {res.description}
                      </p>
                    </button>
                  ))}
                </div>
              )}
            </section>

            <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5">
              <div className="flex items-center justify-between mb-3">
                <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                  <Server className="w-4 h-4 text-blue-500" />
                  <span>{t(locale, 'recommended_servers_label')}</span>
                </h2>
                <button
                  onClick={() => onNavigate('servers')}
                  className="text-xs text-blue-600 dark:text-blue-400 hover:underline"
                >
                  Server OS
                </button>
              </div>
              {data.servers.length === 0 ? (
                <div className="py-3 space-y-2">
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {isAr
                      ? 'لا توجد سيرفرات متصلة بعد. يمكن لملاك السيرفرات تسجيل سيرفرهم وتنزيل سكربت FiveM.'
                      : 'No servers connected yet. Server Owners can register a workspace and download the FiveM resource.'}
                  </p>
                  <button
                    type="button"
                    onClick={() => onNavigate('servers')}
                    className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
                  >
                    {isAr ? 'اربط أول سيرفر ←' : 'Connect First Server →'}
                  </button>
                </div>
              ) : (
                <div className="space-y-3">
                  {data.servers.slice(0, 3).map((srv) => (
                    <div key={srv.id} className="flex items-start justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800 last:border-0 last:pb-0">
                      <div className="min-w-0">
                        <button
                          type="button"
                          onClick={() => onNavigate('servers', { server: String(srv.id) })}
                          className="text-sm font-semibold text-slate-900 dark:text-white truncate hover:text-blue-500 block text-start"
                        >
                          {srv.name}
                        </button>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          {srv.framework} · {srv.language} · {srv.availability}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {srv.cfxCode && (
                          <button
                            type="button"
                            onClick={() => {
                              const cmd = `connect cfx.re/join/${srv.cfxCode}`;
                              void copyTextToClipboard(cmd).then((ok) => {
                                pushToast(
                                  ok ? `Copied ${cmd}` : `Unable to copy automatically — use: ${cmd}`,
                                  ok ? 'info' : 'error'
                                );
                              });
                            }}
                            aria-label={`Copy join command for ${srv.name}`}
                            title={`Copy connect cfx.re/join/${srv.cfxCode}`}
                            className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 hover:text-emerald-500"
                          >
                            <Copy className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          onClick={() => onFollowToggle('server', srv.id)}
                          className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
                        >
                          {followedServerIds.has(srv.id) ? t(locale, 'following') : t(locale, 'follow')}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        </div>

        {/* Right Rail (4 cols) */}
        <div className="lg:col-span-4 min-w-0 space-y-6">
          {/* Upcoming Community Events */}
          <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5">
            <div className="flex items-center justify-between mb-3">
              <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                <Calendar className="w-4 h-4 text-blue-500" />
                <span>{t(locale, 'upcoming_events_label')}</span>
              </h2>
              <button
                onClick={() => onNavigate('communities')}
                className="text-xs text-blue-600 dark:text-blue-400 hover:underline"
              >
                Calendar
              </button>
            </div>
            {data.events.length === 0 ? (
              <div className="space-y-2">
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  No upcoming community events scheduled yet.
                </p>
                <button
                  type="button"
                  onClick={() => onNavigate('communities')}
                  className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
                >
                  Create Community Event →
                </button>
              </div>
            ) : (
              <div className="space-y-3">
                {data.events.slice(0, 3).map((ev) => (
                  <div key={ev.id} className="pb-3 border-b border-slate-200 dark:border-slate-800 last:border-0 last:pb-0">
                    <p className="text-xs font-mono text-blue-600 dark:text-blue-400">
                      {new Date(ev.startsAt).toLocaleDateString()} · {ev.eventType}
                    </p>
                    <p className="text-sm font-semibold text-slate-900 dark:text-white mt-0.5">
                      {ev.title}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                      {ev.attendeeCount} registered · {ev.locationOrLink}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Recommended Developers & Creators */}
          <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5">
            <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white mb-3">
              {t(locale, 'people_to_follow_label')}
            </h2>
            {recommendedPeople.length === 0 ? (
              <div className="space-y-2">
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Developers and Creators who sign up will be featured here.
                </p>
                <button
                  type="button"
                  onClick={() => openAuthModal('register')}
                  className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
                >
                  Create Developer / Creator Account →
                </button>
              </div>
            ) : (
              <div className="space-y-3">
                {recommendedPeople.map((person) => (
                  <div key={person.id} className="flex items-center justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => onOpenUserProfile?.(person.id)}
                      className="min-w-0 text-start group"
                    >
                      <p className="text-sm font-medium text-slate-900 dark:text-white truncate group-hover:text-blue-500">
                        {person.displayName}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                        @{person.handle} · {person.roles.slice(0, 2).join(', ')}
                      </p>
                    </button>
                    <button
                      onClick={() => onFollowToggle('user', person.id)}
                      className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
                    >
                      {followedUserIds.has(person.id) ? t(locale, 'following') : t(locale, 'follow')}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Recently Active Communities */}
          <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5">
            <div className="flex items-center justify-between mb-3">
              <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                <Users className="w-4 h-4 text-blue-500" />
                <span>{t(locale, 'active_communities_label')}</span>
              </h2>
              <button
                onClick={() => onNavigate('communities')}
                className="text-xs text-blue-600 dark:text-blue-400 hover:underline"
              >
                {isAr ? 'استكشاف' : 'Explore'}
              </button>
            </div>
            {data.communities.length === 0 ? (
              <div className="space-y-2">
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  No independent communities created yet.
                </p>
                <button
                  type="button"
                  onClick={() => onNavigate('communities')}
                  className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
                >
                  Start First Community →
                </button>
              </div>
            ) : (
              <div className="space-y-2.5">
                {data.communities.slice(0, 4).map((comm) => (
                  <button
                    type="button"
                    key={comm.id}
                    onClick={() => onNavigate('communities', { community: String(comm.id) })}
                    className="w-full text-start p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 hover:border-blue-500/50 cursor-pointer transition-colors"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-medium text-slate-900 dark:text-white">
                        {comm.name}
                      </span>
                      <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                        {comm.memberCount}
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      {comm.category} · {comm.language}
                    </p>
                  </button>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
