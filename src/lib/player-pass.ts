export interface PlayerPassPrivacyPrefs {
  showBio: boolean;
  showRoles: boolean;
  showOAuthAccounts: boolean;
  showPortfolioLinks: boolean;
  showCommunities: boolean;
  showCredentials: boolean;
  showContributionLedger: boolean;
  showProjectsAndAssets: boolean;
}

export const DEFAULT_PLAYER_PASS_PRIVACY: PlayerPassPrivacyPrefs = {
  showBio: true,
  showRoles: true,
  showOAuthAccounts: true,
  showPortfolioLinks: true,
  showCommunities: true,
  showCredentials: true,
  showContributionLedger: true,
  showProjectsAndAssets: true,
};

export function sanitizePlayerPassPrivacy(
  input: unknown,
  current?: Partial<PlayerPassPrivacyPrefs> | null
): PlayerPassPrivacyPrefs {
  const base: PlayerPassPrivacyPrefs = {
    ...DEFAULT_PLAYER_PASS_PRIVACY,
    ...(current || {}),
  };
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return base;
  }
  const obj = input as Record<string, unknown>;
  return {
    showBio: typeof obj.showBio === 'boolean' ? obj.showBio : base.showBio,
    showRoles: typeof obj.showRoles === 'boolean' ? obj.showRoles : base.showRoles,
    showOAuthAccounts:
      typeof obj.showOAuthAccounts === 'boolean' ? obj.showOAuthAccounts : base.showOAuthAccounts,
    showPortfolioLinks:
      typeof obj.showPortfolioLinks === 'boolean' ? obj.showPortfolioLinks : base.showPortfolioLinks,
    showCommunities:
      typeof obj.showCommunities === 'boolean' ? obj.showCommunities : base.showCommunities,
    showCredentials:
      typeof obj.showCredentials === 'boolean' ? obj.showCredentials : base.showCredentials,
    showContributionLedger:
      typeof obj.showContributionLedger === 'boolean'
        ? obj.showContributionLedger
        : base.showContributionLedger,
    showProjectsAndAssets:
      typeof obj.showProjectsAndAssets === 'boolean'
        ? obj.showProjectsAndAssets
        : base.showProjectsAndAssets,
  };
}

export interface VerifiedAchievementItem {
  id: string;
  title: string;
  verificationSource: string;
  category: 'fixloop' | 'developer' | 'creator' | 'community' | 'oauth';
  verified: true;
}

/**
 * Derives Player Pass achievements strictly from real database-verified records.
 * Never fabricates Rockstar, Xbox, PlayStation, or external platform achievements.
 */
export function computeVerifiedPlayerAchievements(params: {
  fixesVerified: number;
  issuesReported: number;
  compatTestsRun: number;
  resmonBenchmarksLogged: number;
  resourcesMaintained: number;
  publishedAssetsCount: number;
  verifiedCampaignEntriesCount: number;
  activePublicCommunityCount: number;
  oauthProviders: string[];
}): VerifiedAchievementItem[] {
  const achievements: VerifiedAchievementItem[] = [];

  if (params.fixesVerified >= 1) {
    achievements.push({
      id: 'fixloop_verifier',
      title: params.fixesVerified >= 5 ? 'Senior FIXLOOP Verifier (5+ Fixes)' : 'FIXLOOP Fix Verifier',
      verificationSource: `Verified via FIXLOOP Ledger (${params.fixesVerified} confirmed)`,
      category: 'fixloop',
      verified: true,
    });
  }
  if (params.issuesReported >= 1) {
    achievements.push({
      id: 'bug_reporter',
      title: 'Diagnostic Reporter',
      verificationSource: `Verified via FIXLOOP Reports (${params.issuesReported} submitted)`,
      category: 'fixloop',
      verified: true,
    });
  }
  if (params.compatTestsRun + params.resmonBenchmarksLogged >= 1) {
    achievements.push({
      id: 'compat_lab_tester',
      title: 'FiveM Compatibility & Resmon Benchmarker',
      verificationSource: `Verified via Compat Lab (${params.compatTestsRun} tests, ${params.resmonBenchmarksLogged} resmon logs)`,
      category: 'developer',
      verified: true,
    });
  }
  if (params.resourcesMaintained >= 1) {
    achievements.push({
      id: 'fivem_maintainer',
      title: 'FiveM Resource Maintainer',
      verificationSource: `Verified via Developer Workbench (${params.resourcesMaintained} resources)`,
      category: 'developer',
      verified: true,
    });
  }
  if (params.publishedAssetsCount >= 1) {
    achievements.push({
      id: 'blender_asset_creator',
      title: '3D / MLO Published Artist',
      verificationSource: `Verified via 3D Studio Approval (${params.publishedAssetsCount} public packs)`,
      category: 'creator',
      verified: true,
    });
  }
  if (params.verifiedCampaignEntriesCount >= 1) {
    achievements.push({
      id: 'creator_challenge_verified',
      title: 'Verified Challenge Competitor',
      verificationSource: `Verified via Creator Campaigns (${params.verifiedCampaignEntriesCount} entries)`,
      category: 'creator',
      verified: true,
    });
  }
  if (params.activePublicCommunityCount >= 1) {
    achievements.push({
      id: 'community_member',
      title: 'Active Community Member',
      verificationSource: `Verified via Community OS (${params.activePublicCommunityCount} active public hubs)`,
      category: 'community',
      verified: true,
    });
  }
  if (params.oauthProviders.length >= 2) {
    achievements.push({
      id: 'multi_oauth_verified',
      title: 'Multi-Provider OAuth Verified',
      verificationSource: `Verified via Live OAuth (${params.oauthProviders.join(', ')})`,
      category: 'oauth',
      verified: true,
    });
  }

  return achievements;
}

export const OAUTH_VERIFIED_PROVIDERS = [
  'Discord OAuth2',
  'GitHub OAuth',
  'Twitch OAuth',
  'YouTube OAuth',
] as const;
