import Link from 'next/link';
import { classifyDatabaseSetupError, db, isDatabaseConfigured } from '@/src/db/index.ts';
import {
  users,
  credentials,
  communityMembers,
  communities,
  issues,
  fixVerifications,
  compatibilityTests,
  resourceBenchmarks,
  resources,
  integrations,
  assetProjects,
  campaignSubmissions,
} from '@/src/db/schema.ts';
import { eq } from 'drizzle-orm';
import {
  UserCheck,
  ShieldCheck,
  ArrowLeft,
  ExternalLink,
  CheckCircle2,
  Award,
  Code2,
  Box,
  Lock,
} from 'lucide-react';
import { computeContributionLedger } from '@/src/lib/fivem-parser.ts';
import { sanitizePortfolioLinks } from '@/src/lib/integration-utils.ts';
import {
  computeVerifiedPlayerAchievements,
  OAUTH_VERIFIED_PROVIDERS,
  sanitizePlayerPassPrivacy,
} from '@/src/lib/player-pass.ts';

export const dynamic = 'force-dynamic';

export default async function PublicPlayerPassPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  let user: typeof users.$inferSelect | undefined;
  if (isDatabaseConfigured()) {
    try {
      const [found] = await db.select().from(users).where(eq(users.playerPassSlug, slug)).limit(1);
      user = found;
    } catch (err) {
      if (!classifyDatabaseSetupError(err)) throw err;
    }
  }

  if (!user) {
    return (
      <main className="min-h-screen bg-[#0B0F17] text-slate-100 flex items-center justify-center p-6">
        <div className="max-w-md rounded-xl border border-slate-800 bg-[#111827] p-6 text-center space-y-3">
          <h1 className="font-display text-lg font-bold">Player Pass Not Found</h1>
          <p className="text-xs text-slate-400">No SIDEQUEST Player Pass exists for /{slug}.</p>
          <Link href="/" className="inline-flex items-center gap-1.5 text-xs text-blue-400 hover:underline">
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to SIDEQUEST NETWORK</span>
          </Link>
        </div>
      </main>
    );
  }

  if (!user.playerPassPublic) {
    return (
      <main className="min-h-screen bg-[#0B0F17] text-slate-100 flex items-center justify-center p-6">
        <div className="max-w-md rounded-xl border border-slate-800 bg-[#111827] p-6 text-center space-y-3">
          <div className="w-10 h-10 rounded-xl bg-slate-800 flex items-center justify-center mx-auto text-slate-400">
            <Lock className="w-5 h-5" />
          </div>
          <h1 className="font-display text-lg font-bold">Private Player Pass</h1>
          <p className="text-xs text-slate-400">
            This member has set their SIDEQUEST Player Pass visibility to private.
          </p>
          <Link href="/" className="inline-flex items-center gap-1.5 text-xs text-blue-400 hover:underline">
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to SIDEQUEST NETWORK</span>
          </Link>
        </div>
      </main>
    );
  }

  const privacy = sanitizePlayerPassPrivacy(user.playerPassPrivacy);

  const [
    userCreds,
    memberships,
    allComms,
    reportedIssues,
    userVerifs,
    userCompatTests,
    userBenchmarks,
    userResources,
    userIntegrations,
    userAssets,
    userCampaignSubs,
  ] = await Promise.all([
    db.select().from(credentials).where(eq(credentials.userId, user.id)),
    db.select().from(communityMembers).where(eq(communityMembers.userId, user.id)),
    db.select().from(communities),
    db.select().from(issues).where(eq(issues.reporterUserId, user.id)),
    db.select().from(fixVerifications).where(eq(fixVerifications.verifierUserId, user.id)),
    db.select().from(compatibilityTests).where(eq(compatibilityTests.testedByUserId, user.id)),
    db.select().from(resourceBenchmarks).where(eq(resourceBenchmarks.testedByUserId, user.id)),
    db.select().from(resources).where(eq(resources.developerId, user.id)),
    db.select().from(integrations).where(eq(integrations.userId, user.id)),
    db.select().from(assetProjects).where(eq(assetProjects.ownerId, user.id)),
    db.select().from(campaignSubmissions).where(eq(campaignSubmissions.participantUserId, user.id)),
  ]);

  const activeMemberships = memberships.filter((m) => m.status === 'active');
  const visibleCreds = userCreds.filter((c) => c.consentVisible && c.status === 'active');
  const commMap = new Map(allComms.map((c) => [c.id, c]));
  const activePublicMemberships = activeMemberships.filter((m) => {
    const comm = commMap.get(m.communityId);
    return comm && comm.visibility !== 'private';
  });
  const oauthVerifiedAccounts = userIntegrations.filter(
    (item) =>
      (OAUTH_VERIFIED_PROVIDERS as readonly string[]).includes(item.provider) &&
      item.status === 'connected' &&
      Boolean(item.providerUsername)
  );
  const publishedPublicAssets = userAssets.filter(
    (a) => a.visibility === 'public' && (a.reviewStatus === 'published' || a.status === 'published')
  );
  const verifiedCampaignSubs = userCampaignSubs.filter((s) => s.status === 'verified');
  const portfolioLinks = sanitizePortfolioLinks(user.portfolioLinks);

  const ledger = computeContributionLedger({
    userId: user.id,
    issues: reportedIssues,
    fixVerifications: userVerifs,
    compatibilityTests: userCompatTests,
    benchmarks: userBenchmarks,
    resources: userResources,
    credentials: userCreds,
    communityCount: activePublicMemberships.length,
  });

  const achievements = computeVerifiedPlayerAchievements({
    fixesVerified: ledger.fixesVerified,
    issuesReported: ledger.issuesReported,
    compatTestsRun: ledger.compatTestsRun,
    resmonBenchmarksLogged: ledger.resmonBenchmarksLogged,
    resourcesMaintained: ledger.resourcesMaintained,
    publishedAssetsCount: publishedPublicAssets.length,
    verifiedCampaignEntriesCount: verifiedCampaignSubs.length,
    activePublicCommunityCount: activePublicMemberships.length,
    oauthProviders: oauthVerifiedAccounts.map((acc) =>
      acc.provider.replace(' OAuth2', '').replace(' OAuth', '')
    ),
  });

  return (
    <main className="min-h-screen bg-[#0B0F17] text-slate-100 px-4 py-6 sm:p-10">
      <div className="max-w-3xl mx-auto space-y-6">
        <div className="flex items-center justify-between gap-3">
          <Link href="/" className="inline-flex items-center gap-1.5 text-xs text-blue-400 hover:underline">
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>SIDEQUEST NETWORK</span>
          </Link>
          <span className="text-[11px] font-mono text-slate-500">
            /pass/{user.playerPassSlug}
          </span>
        </div>

        {/* Identity Card */}
        <section className="rounded-xl border border-slate-800 bg-[#111827] p-5 sm:p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-4 min-w-0">
              <div
                className="w-14 h-14 rounded-xl flex items-center justify-center text-lg font-bold text-white shrink-0"
                style={{ backgroundColor: user.avatarColor || '#2563EB' }}
              >
                {user.displayName.slice(0, 2).toUpperCase()}
              </div>
              <div className="min-w-0">
                <h1 className="font-display text-xl sm:text-2xl font-bold text-white truncate">
                  {user.displayName}
                </h1>
                <p className="text-xs font-mono text-blue-400 truncate">
                  @{user.handle} · SIDEQUEST Player Pass
                </p>
              </div>
            </div>
            {privacy.showOAuthAccounts && oauthVerifiedAccounts.length > 0 && (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-emerald-500/40 bg-emerald-500/10 text-[11px] font-mono text-emerald-300 self-start sm:self-center shrink-0">
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                <span>{oauthVerifiedAccounts.length} OAuth Verified</span>
              </span>
            )}
          </div>

          {privacy.showBio && user.bio && (
            <p className="text-sm text-slate-300 leading-relaxed">{user.bio}</p>
          )}

          {(privacy.showRoles || privacy.showContributionLedger) && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-3 border-t border-slate-800 text-xs">
              {privacy.showRoles && (
                <div>
                  <span className="text-slate-400 block">Roles</span>
                  <span className="text-white font-medium">{user.roles.join(' · ')}</span>
                </div>
              )}
              {privacy.showContributionLedger && (
                <div>
                  <span className="text-slate-400 block">Verified Contribution Ledger</span>
                  <span className="font-mono text-white tabular-nums">
                    {ledger.issuesReported} reports · {ledger.fixesVerified} fixes verified · {ledger.compatTestsRun} compat tests · {ledger.resmonBenchmarksLogged} resmon logs
                  </span>
                </div>
              )}
            </div>
          )}

          {privacy.showContributionLedger && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 border-t border-slate-800 text-xs">
              <div className="p-2.5 rounded-lg bg-[#0B0F17] border border-slate-800">
                <span className="text-[11px] text-slate-400 block">Fixes Verified</span>
                <span className="font-mono font-bold text-base text-emerald-400 tabular-nums">{ledger.fixesVerified}</span>
              </div>
              <div className="p-2.5 rounded-lg bg-[#0B0F17] border border-slate-800">
                <span className="text-[11px] text-slate-400 block">Issues Reported</span>
                <span className="font-mono font-bold text-base text-blue-400 tabular-nums">{ledger.issuesReported}</span>
              </div>
              <div className="p-2.5 rounded-lg bg-[#0B0F17] border border-slate-800">
                <span className="text-[11px] text-slate-400 block">Compat / Resmon</span>
                <span className="font-mono font-bold text-base text-white tabular-nums">{ledger.compatTestsRun + ledger.resmonBenchmarksLogged}</span>
              </div>
              <div className="p-2.5 rounded-lg bg-[#0B0F17] border border-slate-800">
                <span className="text-[11px] text-slate-400 block">Resources Maintained</span>
                <span className="font-mono font-bold text-base text-white tabular-nums">{ledger.resourcesMaintained}</span>
              </div>
            </div>
          )}

          {privacy.showRoles && user.interests.length > 0 && (
            <p className="text-xs text-slate-400">Interests: {user.interests.join(' · ')}</p>
          )}

          {privacy.showRoles && (user.skills.length > 0 || user.frameworks.length > 0 || user.languages.length > 0) && (
            <div className="flex flex-wrap gap-x-6 gap-y-1 text-xs text-slate-400">
              {user.skills.length > 0 && (
                <span>
                  <strong className="text-slate-200 font-medium">Skills:</strong> {user.skills.join(' · ')}
                </span>
              )}
              {user.frameworks.length > 0 && (
                <span>
                  <strong className="text-slate-200 font-medium">Stack:</strong> {user.frameworks.join(' · ')}
                </span>
              )}
              {user.languages.length > 0 && (
                <span>
                  <strong className="text-slate-200 font-medium">Languages:</strong> {user.languages.join(' · ')}
                </span>
              )}
            </div>
          )}

          {/* OAuth-Verified Accounts (Distinct from self-declared links) */}
          {privacy.showOAuthAccounts && (
            <div className="pt-3 border-t border-slate-800 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-medium text-emerald-300 flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  <span>OAuth-Verified Connected Accounts ({oauthVerifiedAccounts.length})</span>
                </span>
                <span className="text-[10px] font-mono text-slate-500">Live OAuth Handshake Verified</span>
              </div>
              {oauthVerifiedAccounts.length === 0 ? (
                <p className="text-xs text-slate-500">
                  No OAuth accounts connected (Discord, GitHub, Twitch, YouTube).
                </p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {oauthVerifiedAccounts.map((acc) => {
                    const cleanHandle = (acc.providerUsername || '')
                      .replace(/^@/, '')
                      .replace(/[^A-Za-z0-9_.-]/g, '');
                    let href: string | null = null;
                    if (acc.provider === 'GitHub OAuth' && cleanHandle) {
                      href = `https://github.com/${cleanHandle}`;
                    } else if (acc.provider === 'Twitch OAuth' && cleanHandle) {
                      href = `https://twitch.tv/${cleanHandle}`;
                    } else if (acc.provider === 'YouTube OAuth') {
                      const channelId = acc.config?.channelId || acc.providerAccountId || '';
                      if (/^UC[A-Za-z0-9_-]+$/.test(channelId)) {
                        href = `https://www.youtube.com/channel/${channelId}`;
                      } else if (cleanHandle) {
                        href = `https://www.youtube.com/@${cleanHandle}`;
                      }
                    } else if (acc.provider === 'Discord OAuth2' && acc.providerAccountId && /^\d+$/.test(acc.providerAccountId)) {
                      href = `https://discord.com/users/${acc.providerAccountId}`;
                    }
                    const isTwitchLive = acc.provider === 'Twitch OAuth' && acc.config?.streamLive === 'true';
                    const providerShort = acc.provider.replace(' OAuth2', '').replace(' OAuth', '');
                    const labelText = `${providerShort}: ${acc.providerUsername}`;
                    if (href) {
                      return (
                        <a
                          key={acc.id}
                          href={href}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 text-xs text-emerald-300 font-mono"
                        >
                          <CheckCircle2 className="w-3 h-3 shrink-0" />
                          <span>{labelText}</span>
                          {isTwitchLive && (
                            <span className="ms-1 px-1.5 py-0.5 rounded bg-rose-500 text-white text-[9px] font-bold">
                              LIVE
                            </span>
                          )}
                        </a>
                      );
                    }
                    return (
                      <span
                        key={acc.id}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-emerald-500/40 bg-emerald-500/10 text-xs text-emerald-300 font-mono"
                      >
                        <CheckCircle2 className="w-3 h-3 shrink-0" />
                        <span>{labelText}</span>
                      </span>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Self-Declared Portfolio Links */}
          {privacy.showPortfolioLinks && portfolioLinks.length > 0 && (
            <div className="pt-3 border-t border-slate-800 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs text-slate-300 font-medium">
                  Self-Declared Portfolio &amp; Channel Links ({portfolioLinks.length})
                </span>
                <span className="text-[10px] font-mono text-slate-500">User-Provided URLs</span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {portfolioLinks.map((link, idx) => (
                  <a
                    key={`${link.url}-${idx}`}
                    href={link.url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-700 hover:border-blue-500 text-xs text-blue-400 hover:text-blue-300 transition-colors"
                  >
                    <span>{link.label}</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                ))}
              </div>
            </div>
          )}

          <p className="text-[11px] text-slate-500 pt-1">
            Verification &amp; Privacy Notice: Player Pass clearly separates OAuth-verified accounts from self-declared links and applies member section privacy settings. SIDEQUEST never fabricates Rockstar, PlayStation, or Xbox verified badges.
          </p>
        </section>

        {/* Verified Achievements */}
        {privacy.showCredentials && achievements.length > 0 && (
          <section className="rounded-xl border border-slate-800 bg-[#111827] p-5 sm:p-6 space-y-3">
            <h2 className="font-display text-base font-semibold flex items-center gap-2">
              <Award className="w-4 h-4 text-amber-400" />
              <span>Database-Verified Achievements ({achievements.length})</span>
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {achievements.map((ach) => (
                <div key={ach.id} className="p-3 rounded-lg border border-slate-800 bg-[#0B0F17] text-xs space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-white">{ach.title}</span>
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  </div>
                  <p className="text-[11px] text-slate-400">{ach.verificationSource}</p>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Consented Participation Credentials */}
        {privacy.showCredentials && (
          <section className="rounded-xl border border-slate-800 bg-[#111827] p-5 sm:p-6 space-y-3">
            <h2 className="font-display text-base font-semibold flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-400" />
              <span>Consented Participation Credentials ({visibleCreds.length})</span>
            </h2>
            {visibleCreds.length === 0 ? (
              <p className="text-xs text-slate-500">No public credentials shared.</p>
            ) : (
              <div className="space-y-2.5">
                {visibleCreds.map((c) => (
                  <div key={c.id} className="p-3.5 rounded-lg border border-slate-800 bg-[#0B0F17] text-xs">
                    <p className="font-semibold text-white">{c.title}</p>
                    <p className="text-slate-400 mt-0.5">
                      Issued by {c.issuedByName} · Type: {c.credentialType} · Scope: {c.scope.join(', ')}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {/* Projects & Published 3D Assets */}
        {privacy.showProjectsAndAssets && (userResources.length > 0 || publishedPublicAssets.length > 0) && (
          <section className="rounded-xl border border-slate-800 bg-[#111827] p-5 sm:p-6 space-y-4">
            <h2 className="font-display text-base font-semibold flex items-center gap-2">
              <Code2 className="w-4 h-4 text-blue-400" />
              <span>Published Works &amp; Maintained Resources</span>
            </h2>
            {userResources.length > 0 && (
              <div className="space-y-2">
                <p className="text-xs font-mono text-slate-400">
                  FiveM Resources ({userResources.length})
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {userResources.map((res) => (
                    <div key={res.id} className="p-3 rounded-lg border border-slate-800 bg-[#0B0F17] text-xs space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-semibold text-white truncate">{res.name}</span>
                        <span className="text-blue-400 font-mono shrink-0">v{res.currentVersion}</span>
                      </div>
                      <p className="text-[11px] text-slate-400 truncate">
                        {res.frameworkCompatibility.join(' · ')} · {res.license}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            )}
            {publishedPublicAssets.length > 0 && (
              <div className="space-y-2">
                <p className="text-xs font-mono text-slate-400 flex items-center gap-1.5">
                  <Box className="w-3.5 h-3.5 text-blue-400" />
                  <span>Published 3D / MLO Assets ({publishedPublicAssets.length})</span>
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {publishedPublicAssets.map((asset) => (
                    <div key={asset.id} className="p-3 rounded-lg border border-slate-800 bg-[#0B0F17] text-xs space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-white truncate">{asset.name}</span>
                        <span className="text-emerald-400 font-mono shrink-0">v{asset.currentVersion}</span>
                      </div>
                      <p className="text-[11px] text-slate-400 truncate">
                        {asset.assetType} · {asset.polyCount.toLocaleString()} polys · {asset.downloadCount} downloads
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </section>
        )}

        {/* Active Public Communities */}
        {privacy.showCommunities && activePublicMemberships.length > 0 && (
          <section className="rounded-xl border border-slate-800 bg-[#111827] p-5 sm:p-6 space-y-3">
            <h2 className="font-display text-base font-semibold flex items-center gap-2">
              <UserCheck className="w-4 h-4 text-blue-400" />
              <span>Active Public Communities ({activePublicMemberships.length})</span>
            </h2>
            <div className="space-y-2 text-xs">
              {activePublicMemberships.map((m) => {
                const comm = commMap.get(m.communityId);
                return (
                  <div key={m.id} className="flex items-center justify-between gap-3 py-1.5 border-b border-slate-800 last:border-0">
                    <span className="text-slate-200 truncate">{comm?.name || `Community #${m.communityId}`}</span>
                    <span className="font-mono text-slate-400 shrink-0">{m.role}</span>
                  </div>
                );
              })}
            </div>
          </section>
        )}
      </div>
    </main>
  );
}
