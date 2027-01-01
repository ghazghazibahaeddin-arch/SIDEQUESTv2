import {
  pgTable,
  serial,
  bigserial,
  bigint,
  smallint,
  text,
  char,
  integer,
  doublePrecision,
  boolean,
  timestamp,
  jsonb,
  uuid,
  index,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

// 1. Identity & Organizations
export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  supabaseUserId: uuid('supabase_user_id').unique(),
  email: text('email').notNull(),
  emailVerified: boolean('email_verified').default(false).notNull(),
  displayName: text('display_name').notNull(),
  handle: text('handle').notNull().unique(),
  bio: text('bio').default(''),
  avatarColor: text('avatar_color').default('#3B82F6'),
  locale: text('locale').default('en').notNull(), // 'en' | 'ar'
  theme: text('theme').default('dark').notNull(), // 'dark' | 'light'
  roles: jsonb('roles').$type<string[]>().default(['Player']).notNull(),
  activeWorkspace: text('active_workspace').default('player').notNull(),
  interests: jsonb('interests').$type<string[]>().default([]).notNull(),
  skills: jsonb('skills').$type<string[]>().default([]).notNull(),
  frameworks: jsonb('frameworks').$type<string[]>().default([]).notNull(),
  languages: jsonb('languages').$type<string[]>().default(['English']).notNull(),
  portfolioLinks: jsonb('portfolio_links').$type<{ label: string; url: string }[]>().default([]).notNull(),
  messagePrivacy: text('message_privacy').default('everyone').notNull(), // 'everyone' | 'friends' | 'followed' | 'nobody'
  playerPassPublic: boolean('player_pass_public').default(true).notNull(),
  playerPassSlug: text('player_pass_slug').notNull().unique(),
  playerPassPrivacy: jsonb('player_pass_privacy').$type<{
    showBio: boolean;
    showRoles: boolean;
    showOAuthAccounts: boolean;
    showPortfolioLinks: boolean;
    showCommunities: boolean;
    showCredentials: boolean;
    showContributionLedger: boolean;
    showProjectsAndAssets: boolean;
  }>().default({
    showBio: true,
    showRoles: true,
    showOAuthAccounts: true,
    showPortfolioLinks: true,
    showCommunities: true,
    showCredentials: true,
    showContributionLedger: true,
    showProjectsAndAssets: true,
  }).notNull(),
  twoFactorEnabled: boolean('two_factor_enabled').default(false).notNull(),
  notificationPrefs: jsonb('notification_prefs').$type<Record<string, boolean>>().default({
    followers: true,
    friends: true,
    messages: true,
    mentions: true,
    issues: true,
    releases: true,
    events: true,
  }).notNull(),
  safetyPrefs: jsonb('safety_prefs').$type<{
    blockedUserIds: number[];
    mutedUserIds: number[];
    hiddenPostIds: number[];
  }>().default({
    blockedUserIds: [],
    mutedUserIds: [],
    hiddenPostIds: [],
  }).notNull(),
  onboardingState: jsonb('onboarding_state').$type<{
    completedSteps: string[];
    skipped: boolean;
    primaryRole?: string;
    updatedAt?: string;
  }>().default({
    completedSteps: [],
    skipped: false,
  }).notNull(),
  accountStatus: text('account_status').default('active').notNull(), // 'active' | 'suspended' | 'banned'
  statusReason: text('status_reason'),
  statusUpdatedAt: timestamp('status_updated_at'),
  statusUpdatedByUserId: integer('status_updated_by_user_id'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const authCredentials = pgTable('auth_credentials', {
  id: serial('id').primaryKey(),
  userId: integer('user_id').references(() => users.id).notNull().unique(),
  emailLower: text('email_lower').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const organizations = pgTable('organizations', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  slug: text('slug').notNull().unique(),
  type: text('type').notNull(), // 'server_network' | 'dev_studio' | 'asset_studio' | 'creator_team' | 'managed_provider' | 'community_org'
  ownerId: integer('owner_id').references(() => users.id).notNull(),
  description: text('description').default(''),
  brandColor: text('brand_color').default('#0EA5E9'),
  customDomain: text('custom_domain'),
  whiteLabelEnabled: boolean('white_label_enabled').default(false).notNull(),
  plan: text('plan').default('free').notNull(), // 'free' | 'pro' | 'enterprise'
  supportUrl: text('support_url'),
  hostingCapabilities: jsonb('hosting_capabilities').$type<{
    regions: string[];
    slaTarget: string;
    supportHours: string;
    websiteUrl: string;
  }>().default({
    regions: [],
    slaTarget: '',
    supportHours: '',
    websiteUrl: '',
  }).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const organizationMembers = pgTable('organization_members', {
  id: serial('id').primaryKey(),
  organizationId: integer('organization_id').references(() => organizations.id).notNull(),
  userId: integer('user_id').references(() => users.id).notNull(),
  role: text('role').notNull(),
  permissions: jsonb('permissions').$type<string[]>().default([]).notNull(),
  joinedAt: timestamp('joined_at').defaultNow().notNull(),
});

export const credentials = pgTable('credentials', {
  id: serial('id').primaryKey(),
  userId: integer('user_id').references(() => users.id).notNull(),
  issuedByOrgId: integer('issued_by_org_id').references(() => organizations.id),
  issuedByName: text('issued_by_name').notNull(),
  title: text('title').notNull(),
  credentialType: text('credential_type').notNull(), // 'verified_contributor' | 'server_staff' | 'developer_verified' | 'challenge_winner'
  scope: jsonb('scope').$type<string[]>().default([]).notNull(),
  status: text('status').default('active').notNull(), // 'active' | 'revoked' | 'expired'
  consentVisible: boolean('consent_visible').default(true).notNull(),
  expiresAt: timestamp('expires_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const auditLogs = pgTable('audit_logs', {
  id: serial('id').primaryKey(),
  actorUserId: integer('actor_user_id').references(() => users.id),
  organizationId: integer('organization_id').references(() => organizations.id),
  action: text('action').notNull(),
  targetType: text('target_type').notNull(),
  targetId: text('target_id').notNull(),
  metadata: jsonb('metadata').$type<Record<string, unknown>>().default({}).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 2. Servers, Resources, Compatibility & Diagnostics
export const servers = pgTable('servers', {
  id: serial('id').primaryKey(),
  organizationId: integer('organization_id').references(() => organizations.id),
  ownerId: integer('owner_id').references(() => users.id).notNull(),
  name: text('name').notNull(),
  slug: text('slug').notNull().unique(),
  description: text('description').default(''),
  region: text('region').default('EU').notNull(),
  language: text('language').default('English').notNull(),
  framework: text('framework').default('QBCore').notNull(),
  artifactVersion: text('artifact_version').default('10214').notNull(),
  availability: text('availability').default('operational').notNull(), // 'operational' | 'degraded' | 'maintenance' | 'offline'
  publicStatusEnabled: boolean('public_status_enabled').default(true).notNull(),
  publicDiagnosticsOptIn: boolean('public_diagnostics_opt_in').default(false).notNull(),
  discordUrl: text('discord_url'),
  websiteUrl: text('website_url'),
  cfxCode: text('cfx_code'),
  reportCommand: text('report_command').default('/sqreport').notNull(),
  anonymousReportingEnabled: boolean('anonymous_reporting_enabled').default(true).notNull(),
  publicIssuesEnabled: boolean('public_issues_enabled').default(true).notNull(),
  cpuUsage: integer('cpu_usage').default(0).notNull(),
  memoryUsage: integer('memory_usage').default(0).notNull(),
  diskUsage: integer('disk_usage').default(0).notNull(),
  networkLatencyMs: integer('network_latency_ms').default(0).notNull(),
  uptimePercent: text('uptime_percent').default('99.9').notNull(),
  backupStatus: text('backup_status').default('not_configured').notNull(),
  monitoringConnected: boolean('monitoring_connected').default(false).notNull(),
  maintenanceNote: text('maintenance_note'),
  ingestKey: text('ingest_key'),
  isDemoData: boolean('is_demo_data').default(false).notNull(),
  lastDiagnosticAt: timestamp('last_diagnostic_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const resources = pgTable('resources', {
  id: serial('id').primaryKey(),
  developerId: integer('developer_id').references(() => users.id).notNull(),
  organizationId: integer('organization_id').references(() => organizations.id),
  name: text('name').notNull(),
  slug: text('slug').notNull().unique(),
  description: text('description').default(''),
  category: text('category').default('Scripts').notNull(),
  license: text('license').default('MIT').notNull(),
  imageUrls: jsonb('image_urls').$type<string[]>().default([]).notNull(),
  currentVersion: text('current_version').default('1.0.0').notNull(),
  releaseChannel: text('release_channel').default('stable').notNull(), // 'stable' | 'beta' | 'deprecated'
  frameworkCompatibility: jsonb('framework_compatibility').$type<string[]>().default([]).notNull(),
  artifactCompatibility: text('artifact_compatibility').default('>= 7290'),
  dependencies: jsonb('dependencies').$type<string[]>().default([]).notNull(),
  dependencySpecs: jsonb('dependency_specs')
    .$type<{ name: string; version: string; required: boolean }[]>()
    .default([])
    .notNull(),
  requirements: text('requirements').default(''),
  installGuide: text('install_guide').default(''),
  configGuide: text('config_guide').default(''),
  officialAcquisitionUrl: text('official_acquisition_url'),
  documentationUrl: text('documentation_url'),
  supportUrl: text('support_url'),
  githubRepo: text('github_repo'),
  githubLinked: boolean('github_linked').default(false).notNull(),
  downloadCount: integer('download_count').default(0).notNull(),
  visibility: text('visibility').default('public').notNull(), // 'public' | 'private' | 'paid'
  requiresEntitlement: boolean('requires_entitlement').default(false).notNull(),
  priceMinor: integer('price_minor').default(0).notNull(),
  priceCurrency: text('price_currency').default('USD').notNull(),
  planTierRequired: text('plan_tier_required'),
  isDemoData: boolean('is_demo_data').default(false).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const resourceReleases = pgTable('resource_releases', {
  id: serial('id').primaryKey(),
  resourceId: integer('resource_id').references(() => resources.id).notNull(),
  version: text('version').notNull(),
  channel: text('channel').default('stable').notNull(), // 'stable' | 'beta' | 'deprecated'
  releaseNotes: text('release_notes').notNull(),
  linkedIssueIds: jsonb('linked_issue_ids').$type<number[]>().default([]).notNull(),
  githubTag: text('github_tag'),
  packageFileName: text('package_file_name'),
  packageSizeBytes: integer('package_size_bytes').default(0).notNull(),
  packageSha256: text('package_sha256'),
  packageStoragePath: text('package_storage_path'),
  packageMimeType: text('package_mime_type'),
  downloadCount: integer('download_count').default(0).notNull(),
  publishedByUserId: integer('published_by_user_id').references(() => users.id).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const compatibilityTests = pgTable('compatibility_tests', {
  id: serial('id').primaryKey(),
  resourceId: integer('resource_id').references(() => resources.id).notNull(),
  testedByUserId: integer('tested_by_user_id').references(() => users.id).notNull(),
  serverId: integer('server_id').references(() => servers.id),
  framework: text('framework').notNull(),
  frameworkVersion: text('framework_version').notNull(),
  fivemArtifact: text('fivem_artifact').notNull(),
  databaseEngine: text('database_engine').default('oxmysql / MariaDB 10.11').notNull(),
  dependencies: jsonb('dependencies').$type<string[]>().default([]).notNull(),
  testScenario: text('test_scenario').notNull(),
  checks: jsonb('checks').$type<Record<string, 'passed' | 'warning' | 'failed' | 'not_tested'>>().default({}).notNull(),
  status: text('status').notNull(), // 'Tested and Passed' | 'Tested with Warnings' | 'Failed' | 'Not Tested' | 'Inconclusive'
  notes: text('notes').default(''),
  testedAt: timestamp('tested_at').defaultNow().notNull(),
});

export const serverResources = pgTable('server_resources', {
  id: serial('id').primaryKey(),
  serverId: integer('server_id').references(() => servers.id).notNull(),
  resourceId: integer('resource_id').references(() => resources.id),
  resourceName: text('resource_name').notNull(),
  declaredVersion: text('declared_version').notNull(),
  framework: text('framework').default('QBCore').notNull(),
  installSource: text('install_source').default('official_cfx'),
  status: text('status').default('active').notNull(), // 'active' | 'warning' | 'outdated'
  lastUpdatedAt: timestamp('last_updated_at').defaultNow().notNull(),
});

// 3. FIXLOOP — Issues, Correlation & Fix Verification
export const incidentClusters = pgTable(
  'incident_clusters',
  {
    id: serial('id').primaryKey(),
    title: text('title').notNull(),
    resourceName: text('resource_name').notNull(),
    affectedVersions: jsonb('affected_versions').$type<string[]>().default([]).notNull(),
    framework: text('framework').default('QBCore').notNull(),
    errorSignature: text('error_signature').default(''),
    signalsUsed: jsonb('signals_used').$type<string[]>().default([]).notNull(),
    confidenceScore: integer('confidence_score').default(0).notNull(),
    reportCount: integer('report_count').default(1).notNull(),
    fixStatus: text('fix_status').default('investigating').notNull(),
    knownWorkaround: text('known_workaround').default(''),
    fixReleaseRef: text('fix_release_ref'),
    isPublic: boolean('is_public').default(true).notNull(),
    serverId: integer('server_id').references(() => servers.id),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [index('idx_incident_clusters_public_server').on(table.isPublic, table.serverId)]
);

export const issues = pgTable('issues', {
  id: serial('id').primaryKey(),
  referenceCode: text('reference_code').notNull().unique(),
  trackingToken: text('tracking_token').notNull().unique(),
  clientEventId: text('client_event_id'),
  serverId: integer('server_id').references(() => servers.id),
  resourceId: integer('resource_id').references(() => resources.id),
  assetProjectId: integer('asset_project_id'),
  assetVersionId: integer('asset_version_id'),
  resourceName: text('resource_name').default(''),
  resourceVersion: text('resource_version').default(''),
  framework: text('framework').default('QBCore'),
  fivemArtifact: text('fivem_artifact').default(''),
  clusterId: integer('cluster_id').references(() => incidentClusters.id),
  reporterUserId: integer('reporter_user_id').references(() => users.id),
  reporterLabel: text('reporter_label').default('Anonymous Player').notNull(),
  isAnonymous: boolean('is_anonymous').default(false).notNull(),
  isPublic: boolean('is_public').default(false).notNull(),
  publicPublishConsentAt: timestamp('public_publish_consent_at'),
  category: text('category').notNull(),
  title: text('title').notNull(),
  description: text('description').notNull(),
  reproductionSteps: text('reproduction_steps').default(''),
  mapLocation: text('map_location').default(''),
  errorSignature: text('error_signature').default(''),
  evidenceUrls: jsonb('evidence_urls').$type<string[]>().default([]).notNull(),
  priority: text('priority').default('medium').notNull(), // 'low' | 'medium' | 'high' | 'critical'
  status: text('status').default('New').notNull(),
  assignedStaffId: integer('assigned_staff_id').references(() => users.id),
  assignedDeveloperId: integer('assigned_developer_id').references(() => users.id),
  duplicateOfIssueId: integer('duplicate_of_issue_id'),
  resolutionDeadline: timestamp('resolution_deadline'),
  githubIssueUrl: text('github_issue_url'),
  fixVerificationState: text('fix_verification_state').default('none').notNull(),
  sourceChannel: text('source_channel').default('web').notNull(), // 'web' | 'fivem_ingame' | 'discord'
  isDemoData: boolean('is_demo_data').default(false).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const issueComments = pgTable('issue_comments', {
  id: serial('id').primaryKey(),
  issueId: integer('issue_id').references(() => issues.id).notNull(),
  authorUserId: integer('author_user_id').references(() => users.id),
  authorLabel: text('author_label').notNull(),
  visibility: text('visibility').default('public').notNull(), // 'public' | 'internal_note' | 'developer_channel'
  body: text('body').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const issueHistory = pgTable('issue_history', {
  id: serial('id').primaryKey(),
  issueId: integer('issue_id').references(() => issues.id).notNull(),
  actorUserId: integer('actor_user_id').references(() => users.id),
  actorLabel: text('actor_label').notNull(),
  fromStatus: text('from_status').notNull(),
  toStatus: text('to_status').notNull(),
  note: text('note').default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const fixVerifications = pgTable('fix_verifications', {
  id: serial('id').primaryKey(),
  issueId: integer('issue_id').references(() => issues.id).notNull(),
  clusterId: integer('cluster_id').references(() => incidentClusters.id),
  verifierUserId: integer('verifier_user_id').references(() => users.id),
  verifierRole: text('verifier_role').notNull(), // 'developer' | 'server_owner' | 'player' | 'independent'
  serverId: integer('server_id').references(() => servers.id),
  verificationType: text('verification_type').notNull(), // 'developer_says_fixed' | 'fix_released' | 'server_tested' | 'player_confirmed' | 'independently_validated' | 'inconclusive'
  environment: text('environment').default(''),
  notes: text('notes').default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 4. Social Hub, Friends, Messages & Communities
export const communities = pgTable('communities', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  slug: text('slug').notNull().unique(),
  description: text('description').default(''),
  category: text('category').default('FiveM').notNull(),
  language: text('language').default('English').notNull(),
  visibility: text('visibility').default('public').notNull(), // 'public' | 'private' | 'invite_only'
  ownerId: integer('owner_id').references(() => users.id).notNull(),
  rules: jsonb('rules').$type<string[]>().default([]).notNull(),
  channels: jsonb('channels').$type<string[]>().default(['General', 'Help', 'Questions', 'Resources', 'Showcase', 'Announcements', 'Events']).notNull(),
  onboardingConfig: jsonb('onboarding_config').$type<{
    welcomeMessage: string;
    requireRules: boolean;
    collectLanguages: boolean;
    applicationUrl: string;
  }>().default({
    welcomeMessage: 'Welcome to our community! Review the rules and connect your Player Pass.',
    requireRules: true,
    collectLanguages: true,
    applicationUrl: '',
  }).notNull(),
  discordConfig: jsonb('discord_config').$type<{
    guildId?: string | null;
    guildName?: string | null;
    inviteUrl?: string | null;
    botConsentGranted?: boolean;
    botConsentByUserId?: number | null;
    botConsentAt?: string | null;
    botPresent?: boolean;
    announcementChannelId?: string | null;
    announcementChannelName?: string | null;
    channels?: { id: string; name: string }[];
    roles?: { id: string; name: string }[];
    memberCount?: number | null;
    lastBotSyncAt?: string | null;
    linkedServerId?: number | null;
    boardEnabled?: boolean;
    boardUpdatedAt?: string | null;
  }>().default({}).notNull(),
  memberCount: integer('member_count').default(1).notNull(),
  isDemoData: boolean('is_demo_data').default(false).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const communityMembers = pgTable('community_members', {
  id: serial('id').primaryKey(),
  communityId: integer('community_id').references(() => communities.id).notNull(),
  userId: integer('user_id').references(() => users.id).notNull(),
  role: text('role').default('member').notNull(), // 'owner' | 'moderator' | 'member'
  status: text('status').default('active').notNull(), // 'active' | 'pending' | 'banned'
  joinedAt: timestamp('joined_at').defaultNow().notNull(),
});

export const posts = pgTable('posts', {
  id: serial('id').primaryKey(),
  authorId: integer('author_id').references(() => users.id).notNull(),
  communityId: integer('community_id').references(() => communities.id),
  channel: text('channel').default('General'),
  postType: text('post_type').default('discussion').notNull(),
  title: text('title').default(''),
  content: text('content').notNull(),
  mediaUrl: text('media_url'),
  hashtags: jsonb('hashtags').$type<string[]>().default([]).notNull(),
  pollOptions: jsonb('poll_options').$type<{ id: string; label: string; votes: number }[]>().default([]).notNull(),
  linkedEntityType: text('linked_entity_type'),
  linkedEntityId: text('linked_entity_id'),
  linkedEntityLabel: text('linked_entity_label'),
  visibility: text('visibility').default('public').notNull(), // 'public' | 'community' | 'friends' | 'private'
  reactionCount: integer('reaction_count').default(0).notNull(),
  commentCount: integer('comment_count').default(0).notNull(),
  repostCount: integer('repost_count').default(0).notNull(),
  isDemoData: boolean('is_demo_data').default(false).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const postComments = pgTable('post_comments', {
  id: serial('id').primaryKey(),
  postId: integer('post_id').references(() => posts.id).notNull(),
  parentCommentId: integer('parent_comment_id'),
  authorId: integer('author_id').references(() => users.id).notNull(),
  content: text('content').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const postReactions = pgTable('post_reactions', {
  id: serial('id').primaryKey(),
  postId: integer('post_id').references(() => posts.id).notNull(),
  userId: integer('user_id').references(() => users.id).notNull(),
  type: text('type').notNull(), // 'like' | 'bookmark' | 'repost'
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const follows = pgTable('follows', {
  id: serial('id').primaryKey(),
  followerId: integer('follower_id').references(() => users.id).notNull(),
  targetType: text('target_type').notNull(), // 'user' | 'server' | 'resource' | 'community' | 'organization'
  targetId: integer('target_id').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const friendships = pgTable('friendships', {
  id: serial('id').primaryKey(),
  requesterId: integer('requester_id').references(() => users.id).notNull(),
  addresseeId: integer('addressee_id').references(() => users.id).notNull(),
  status: text('status').default('pending').notNull(), // 'pending' | 'accepted' | 'declined' | 'blocked'
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const conversations = pgTable('conversations', {
  id: serial('id').primaryKey(),
  isGroup: boolean('is_group').default(false).notNull(),
  title: text('title'),
  creatorId: integer('creator_id').references(() => users.id).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const conversationMembers = pgTable('conversation_members', {
  id: serial('id').primaryKey(),
  conversationId: integer('conversation_id').references(() => conversations.id).notNull(),
  userId: integer('user_id').references(() => users.id).notNull(),
  muted: boolean('muted').default(false).notNull(),
  archived: boolean('archived').default(false).notNull(),
  lastReadAt: timestamp('last_read_at').defaultNow().notNull(),
});

export const messages = pgTable('messages', {
  id: serial('id').primaryKey(),
  conversationId: integer('conversation_id').references(() => conversations.id).notNull(),
  senderId: integer('sender_id').references(() => users.id).notNull(),
  replyToId: integer('reply_to_id'),
  body: text('body').notNull(),
  attachmentType: text('attachment_type'),
  attachmentUrl: text('attachment_url'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const notifications = pgTable('notifications', {
  id: serial('id').primaryKey(),
  userId: integer('user_id').references(() => users.id).notNull(),
  type: text('type').notNull(),
  title: text('title').notNull(),
  body: text('body').notNull(),
  linkPath: text('link_path').default('/'),
  isRead: boolean('is_read').default(false).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const moderationReports = pgTable('moderation_reports', {
  id: serial('id').primaryKey(),
  reporterId: integer('reporter_id').references(() => users.id).notNull(),
  communityId: integer('community_id').references(() => communities.id),
  targetType: text('target_type').notNull(),
  targetId: text('target_id').notNull(),
  reason: text('reason').notNull(),
  details: text('details').default(''),
  status: text('status').default('open').notNull(),
  reviewerId: integer('reviewer_id').references(() => users.id),
  resolutionNote: text('resolution_note'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 5. Creator Hub, 3D Studio, Community OS, Managed Ops & Integrations
export const campaigns = pgTable('campaigns', {
  id: serial('id').primaryKey(),
  creatorId: integer('creator_id').references(() => users.id).notNull(),
  title: text('title').notNull(),
  slug: text('slug').notNull().unique(),
  description: text('description').notNull(),
  rules: text('rules').default(''),
  startDate: timestamp('start_date').defaultNow().notNull(),
  endDate: timestamp('end_date').notNull(),
  participationRequirements: text('participation_requirements').default(''),
  submissionRequirements: text('submission_requirements').default(''),
  status: text('status').default('active').notNull(),
  featuredMedia: jsonb('featured_media').$type<{
    provider: 'youtube' | 'twitch';
    mediaType: 'video' | 'stream' | 'clip';
    url: string;
    title: string;
    videoId?: string;
    thumbnailUrl?: string;
    linkedByUserId: number;
    linkedAt: string;
  } | null>().default(null),
  visitCount: integer('visit_count').default(0).notNull(),
  shareCount: integer('share_count').default(0).notNull(),
  isDemoData: boolean('is_demo_data').default(false).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const campaignSubmissions = pgTable('campaign_submissions', {
  id: serial('id').primaryKey(),
  campaignId: integer('campaign_id').references(() => campaigns.id).notNull(),
  participantUserId: integer('participant_user_id').references(() => users.id),
  participantName: text('participant_name').notNull(),
  evidenceUrl: text('evidence_url').notNull(),
  notes: text('notes').default(''),
  score: integer('score').default(0).notNull(),
  status: text('status').default('pending').notNull(), // 'pending' | 'verified' | 'rejected'
  reviewedBy: integer('reviewed_by').references(() => users.id),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const assetProjects = pgTable('asset_projects', {
  id: serial('id').primaryKey(),
  ownerId: integer('owner_id').references(() => users.id).notNull(),
  organizationId: integer('organization_id').references(() => organizations.id),
  name: text('name').notNull(),
  slug: text('slug').default('').notNull(),
  description: text('description').default('').notNull(),
  assetType: text('asset_type').notNull(), // 'MLO' | 'Map' | 'Prop' | 'Vehicle' | 'Texture' | 'Environment'
  softwareUsed: text('software_used').default('Blender 4.2 + CodeWalker'),
  currentVersion: text('current_version').default('1.0.0').notNull(),
  fileSizeMb: integer('file_size_mb').default(0).notNull(),
  polyCount: integer('poly_count').default(0).notNull(),
  textureInfo: text('texture_info').default(''),
  lodInfo: text('lod_info').default(''),
  collisionInfo: text('collision_info').default(''),
  officialLink: text('official_link'),
  license: text('license').default('Custom / Source-Available').notNull(),
  compatibility: jsonb('compatibility').$type<{
    fivemFrameworks: string[];
    blenderMinVersion: string;
    fivemArtifact: string;
    engines: string[];
  }>().default({
    fivemFrameworks: ['Standalone'],
    blenderMinVersion: '4.2',
    fivemArtifact: 'Latest Recommended',
    engines: ['FiveM', 'Blender'],
  }).notNull(),
  previewImages: jsonb('preview_images').$type<string[]>().default([]).notNull(),
  visibility: text('visibility').default('private').notNull(), // 'private' | 'public'
  reviewStatus: text('review_status').default('draft').notNull(), // 'draft' | 'in_review' | 'changes_requested' | 'approved' | 'published'
  publishedVersionId: integer('published_version_id'),
  pricingModel: text('pricing_model').default('free').notNull(),
  qaSource: text('qa_source').default('none').notNull(), // 'none' | 'blender_bpy' | 'metadata_check'
  lastQaReport: jsonb('last_qa_report').$type<{
    qaSource: 'blender_bpy' | 'metadata_check' | 'none';
    attestationLevel?: 'client_reported_unverified' | 'server_verified' | 'none';
    artifactSha256?: string;
    passed: boolean;
    checkedAt: string | null;
    blenderVersion?: string;
    fileName?: string;
    errors: string[];
    warnings: string[];
    passedChecks: string[];
    fixes: string[];
    metrics?: Record<string, unknown>;
  } | null>().default(null),
  downloadCount: integer('download_count').default(0).notNull(),
  qaChecklist: jsonb('qa_checklist').$type<{
    fileIntegrity: string;
    missingFiles: string;
    textureSizes: string;
    polygonCount: string;
    lodValidation: string;
    collisionValidation: string;
    materialValidation: string;
    interiorPortals: string;
  }>().default({
    fileIntegrity: 'not_checked',
    missingFiles: 'not_checked',
    textureSizes: 'not_checked',
    polygonCount: 'not_checked',
    lodValidation: 'not_checked',
    collisionValidation: 'not_checked',
    materialValidation: 'not_checked',
    interiorPortals: 'not_checked',
  }).notNull(),
  tasks: jsonb('tasks').$type<{ id: string; title: string; done: boolean }[]>().default([]).notNull(),
  status: text('status').default('wip').notNull(),
  isDemoData: boolean('is_demo_data').default(false).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const communityEvents = pgTable('community_events', {
  id: serial('id').primaryKey(),
  communityId: integer('community_id').references(() => communities.id),
  creatorId: integer('creator_id').references(() => users.id).notNull(),
  title: text('title').notNull(),
  description: text('description').default(''),
  eventType: text('event_type').default('Community Event').notNull(),
  startsAt: timestamp('starts_at').notNull(),
  locationOrLink: text('location_or_link').default(''),
  attendeeCount: integer('attendee_count').default(0).notNull(),
  isPublished: boolean('is_published').default(true).notNull(),
  isDemoData: boolean('is_demo_data').default(false).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const tickets = pgTable(
  'tickets',
  {
    id: serial('id').primaryKey(),
    communityId: integer('community_id').references(() => communities.id),
    serverId: integer('server_id').references(() => servers.id),
    resourceId: integer('resource_id').references(() => resources.id),
    requesterId: integer('requester_id').references(() => users.id).notNull(),
    category: text('category').notNull(),
    priority: text('priority').default('normal').notNull(),
    subject: text('subject').notNull(),
    description: text('description').notNull(),
    status: text('status').default('open').notNull(),
    assignedToId: integer('assigned_to_id').references(() => users.id),
    staffNotes: text('staff_notes').default(''),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('idx_tickets_community_server_resource').on(
      table.communityId,
      table.serverId,
      table.resourceId
    ),
  ]
);

export const ticketReplies = pgTable('ticket_replies', {
  id: serial('id').primaryKey(),
  ticketId: integer('ticket_id').references(() => tickets.id).notNull(),
  authorId: integer('author_id').references(() => users.id).notNull(),
  authorLabel: text('author_label').notNull(),
  body: text('body').notNull(),
  isStaffNote: boolean('is_staff_note').default(false).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const clipProjects = pgTable('clip_projects', {
  id: serial('id').primaryKey(),
  ownerId: integer('owner_id').references(() => users.id).notNull(),
  title: text('title').notNull(),
  sourceFilename: text('source_filename').default('').notNull(),
  aspectRatio: text('aspect_ratio').default('9:16 Vertical Short').notNull(),
  startTime: text('start_time').default('00:00:05').notNull(),
  endTime: text('end_time').default('00:00:45').notNull(),
  subtitleLang: text('subtitle_lang').default('Arabic & English Subtitles').notNull(),
  captions: jsonb('captions').$type<{ start: string; end: string; text: string }[]>().default([]).notNull(),
  status: text('status').default('ready').notNull(), // 'draft' | 'ready' | 'exported'
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const integrations = pgTable('integrations', {
  id: serial('id').primaryKey(),
  userId: integer('user_id').references(() => users.id).notNull(),
  organizationId: integer('organization_id').references(() => organizations.id),
  serverId: integer('server_id').references(() => servers.id),
  provider: text('provider').notNull(),
  status: text('status').default('disconnected').notNull(), // 'disconnected' | 'configured_pending_auth' | 'connected' | 'error'
  providerAccountId: text('provider_account_id'),
  providerUsername: text('provider_username'),
  accessToken: text('access_token'),
  refreshToken: text('refresh_token'),
  tokenExpiresAt: timestamp('token_expires_at'),
  scopes: jsonb('scopes').$type<string[]>().default([]).notNull(),
  config: jsonb('config').$type<Record<string, string>>().default({}).notNull(),
  lastSyncAt: timestamp('last_sync_at'),
  lastError: text('last_error'),
  dataDisclosure: text('data_disclosure').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const managedClients = pgTable('managed_clients', {
  id: serial('id').primaryKey(),
  providerOrgId: integer('provider_org_id').references(() => organizations.id),
  ownerId: integer('owner_id').references(() => users.id).notNull(),
  clientUserId: integer('client_user_id').references(() => users.id),
  clientName: text('client_name').notNull(),
  serverId: integer('server_id').references(() => servers.id),
  planId: integer('plan_id'),
  planName: text('plan_name').default('Managed FiveM Pro').notNull(),
  cpuAlloc: text('cpu_alloc').default('4 vCPU').notNull(),
  ramGbAlloc: integer('ram_gb_alloc').default(16).notNull(),
  storageGbAlloc: integer('storage_gb_alloc').default(120).notNull(),
  backupSchedule: text('backup_schedule').default('Daily 04:00 UTC').notNull(),
  agentWebhookUrl: text('agent_webhook_url'),
  lastOperation: text('last_operation'),
  healthStatus: text('health_status').default('unknown').notNull(), // 'unknown' | 'healthy' | 'degraded' | 'offline' | 'maintenance'
  lastHealthAt: timestamp('last_health_at'),
  lastBackupAt: timestamp('last_backup_at'),
  lastBackupStatus: text('last_backup_status').default('').notNull(),
  maintenanceBanner: text('maintenance_banner').default('').notNull(),
  status: text('status').default('active').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const managedHostingPlans = pgTable('managed_hosting_plans', {
  id: serial('id').primaryKey(),
  providerOrgId: integer('provider_org_id').references(() => organizations.id),
  ownerId: integer('owner_id').references(() => users.id).notNull(),
  name: text('name').notNull(),
  tier: text('tier').default('pro').notNull(),
  cpuSpec: text('cpu_spec').default('4 vCPU').notNull(),
  ramGb: integer('ram_gb').default(16).notNull(),
  storageGb: integer('storage_gb').default(120).notNull(),
  backupFrequency: text('backup_frequency').default('Daily 04:00 UTC').notNull(),
  monthlyLabel: text('monthly_label').default('Custom SLA').notNull(),
  features: jsonb('features').$type<string[]>().default([]).notNull(),
  isActive: boolean('is_active').default(true).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const managedOperations = pgTable('managed_operations', {
  id: serial('id').primaryKey(),
  clientId: integer('client_id').references(() => managedClients.id).notNull(),
  serverId: integer('server_id').references(() => servers.id),
  requestedByUserId: integer('requested_by_user_id').references(() => users.id),
  operation: text('operation').notNull(),
  deliveryId: text('delivery_id').default('').notNull(),
  executionState: text('execution_state').default('queued_local').notNull(), // 'queued_local' | 'accepted_dry_run' | 'executed' | 'failed'
  executed: boolean('executed').default(false).notNull(),
  agentMode: text('agent_mode').default('unconfigured').notNull(),
  output: text('output').default('').notNull(),
  errorMessage: text('error_message').default('').notNull(),
  artifacts: jsonb('artifacts').$type<Record<string, unknown>[]>().default([]).notNull(),
  durationMs: integer('duration_ms'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  completedAt: timestamp('completed_at'),
});

export const eventsLog = pgTable('events_log', {
  id: serial('id').primaryKey(),
  eventType: text('event_type').notNull(),
  actorId: integer('actor_id').references(() => users.id),
  entityType: text('entity_type').notNull(),
  entityId: text('entity_id').notNull(),
  payload: jsonb('payload').$type<Record<string, unknown>>().default({}).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 6. Developer Resmon Profiling & Player Issue Impact Voting
export const resourceBenchmarks = pgTable('resource_benchmarks', {
  id: serial('id').primaryKey(),
  resourceId: integer('resource_id').references(() => resources.id).notNull(),
  releaseVersion: text('release_version').notNull(),
  testedByUserId: integer('tested_by_user_id').references(() => users.id).notNull(),
  framework: text('framework').default('Qbox').notNull(),
  playerCount: integer('player_count').default(0).notNull(),
  clientIdleMs: text('client_idle_ms').default('0.01').notNull(),
  clientActiveMs: text('client_active_ms').default('0.03').notNull(),
  serverTickMs: text('server_tick_ms').default('0.02').notNull(),
  sqlQueriesPerMin: integer('sql_queries_per_min').default(0).notNull(),
  memoryKb: integer('memory_kb').default(0).notNull(),
  notes: text('notes').default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const issueVotes = pgTable('issue_votes', {
  id: serial('id').primaryKey(),
  issueId: integer('issue_id').references(() => issues.id).notNull(),
  userId: integer('user_id').references(() => users.id).notNull(),
  watchUpdates: boolean('watch_updates').default(true).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const issueWatchers = pgTable(
  'issue_watchers',
  {
    id: serial('id').primaryKey(),
    issueId: integer('issue_id').references(() => issues.id, { onDelete: 'cascade' }).notNull(),
    userId: integer('user_id').references(() => users.id, { onDelete: 'cascade' }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex('ux_issue_watchers_issue_user').on(table.issueId, table.userId)]
);

// 7. FiveM Hashed Server API Keys & Persistent Heartbeat Telemetry
export const fivemServerKeys = pgTable('fivem_server_keys', {
  id: serial('id').primaryKey(),
  serverId: integer('server_id').references(() => servers.id).notNull(),
  keyPrefix: text('key_prefix').notNull(),
  keyHash: text('key_hash').notNull().unique(),
  label: text('label').default('Primary Server Key').notNull(),
  status: text('status').default('active').notNull(), // 'active' | 'rotated' | 'revoked'
  createdByUserId: integer('created_by_user_id').references(() => users.id).notNull(),
  lastUsedAt: timestamp('last_used_at'),
  revokedAt: timestamp('revoked_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const fivemHeartbeats = pgTable('fivem_heartbeats', {
  id: serial('id').primaryKey(),
  serverId: integer('server_id').references(() => servers.id).notNull(),
  resourceVersion: text('resource_version').default('1.2.0').notNull(),
  fxServerVersion: text('fx_server_version').default('').notNull(),
  framework: text('framework').default('').notNull(),
  playerCount: integer('player_count').default(0).notNull(),
  maxPlayers: integer('max_players').default(64).notNull(),
  uptimeSeconds: integer('uptime_seconds').default(0).notNull(),
  status: text('status').default('operational').notNull(),
  errorMessage: text('error_message'),
  metadata: jsonb('metadata').$type<Record<string, unknown>>().default({}).notNull(),
  receivedAt: timestamp('received_at').defaultNow().notNull(),
});

// 8. OBS Studio Desktop Bridge & Revocable Browser Source Overlays
export const obsPairingSessions = pgTable('obs_pairing_sessions', {
  id: serial('id').primaryKey(),
  userId: integer('user_id').references(() => users.id).notNull(),
  pairingCode: text('pairing_code').notNull().unique(),
  deviceName: text('device_name').default('SIDEQUEST OBS Bridge').notNull(),
  status: text('status').default('pending').notNull(), // 'pending' | 'claimed' | 'expired' | 'revoked'
  expiresAt: timestamp('expires_at').notNull(),
  claimedAt: timestamp('claimed_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const obsConnections = pgTable('obs_connections', {
  id: serial('id').primaryKey(),
  userId: integer('user_id').references(() => users.id).notNull(),
  deviceId: text('device_id').notNull().unique(),
  deviceName: text('device_name').notNull(),
  platform: text('platform').default('win32').notNull(),
  bridgeVersion: text('bridge_version').default('1.0.0').notNull(),
  bridgeTokenHash: text('bridge_token_hash').notNull().unique(),
  overlayToken: text('overlay_token').notNull().unique(),
  obsConnected: boolean('obs_connected').default(false).notNull(),
  obsWebsocketVersion: text('obs_websocket_version').default('5.x').notNull(),
  currentScene: text('current_scene').default('').notNull(),
  scenes: jsonb('scenes').$type<string[]>().default([]).notNull(),
  isStreaming: boolean('is_streaming').default(false).notNull(),
  isRecording: boolean('is_recording').default(false).notNull(),
  overlaySettings: jsonb('overlay_settings').$type<{
    showChallengeAlerts: boolean;
    showLeaderboard: boolean;
    showSubmissionFeed: boolean;
    campaignSlug: string | null;
    accentColor: string;
  }>().default({
    showChallengeAlerts: true,
    showLeaderboard: true,
    showSubmissionFeed: true,
    campaignSlug: null,
    accentColor: '#3B82F6',
  }).notNull(),
  telemetry: jsonb('telemetry').$type<{
    fps: number | null;
    cpuUsage: number | null;
    memoryUsageMb: number | null;
    renderSkippedFrames: number | null;
    renderTotalFrames: number | null;
    outputSkippedFrames: number | null;
    outputTotalFrames: number | null;
    streamDurationSec: number | null;
    streamBitrateKbps: number | null;
    recordDurationSec: number | null;
    sceneItems: { sceneName: string; sceneItemId: number; sourceName: string; inputKind: string; enabled: boolean }[];
    reportedAt: string | null;
  }>().default({
    fps: null,
    cpuUsage: null,
    memoryUsageMb: null,
    renderSkippedFrames: null,
    renderTotalFrames: null,
    outputSkippedFrames: null,
    outputTotalFrames: null,
    streamDurationSec: null,
    streamBitrateKbps: null,
    recordDurationSec: null,
    sceneItems: [],
    reportedAt: null,
  }).notNull(),
  controlPermissions: jsonb('control_permissions').$type<{
    allowSceneSwitch: boolean;
    allowSourceToggle: boolean;
    allowBrowserRefresh: boolean;
    allowedScenes: string[];
    allowedSources: string[];
  }>().default({
    allowSceneSwitch: false,
    allowSourceToggle: false,
    allowBrowserRefresh: false,
    allowedScenes: [],
    allowedSources: [],
  }).notNull(),
  tokenRevokedAt: timestamp('token_revoked_at'),
  activePresetId: integer('active_preset_id'),
  status: text('status').default('pending').notNull(), // 'pending' | 'connected' | 'disconnected' | 'error'
  lastHeartbeatAt: timestamp('last_heartbeat_at'),
  lastError: text('last_error'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const obsOverlayPresets = pgTable('obs_overlay_presets', {
  id: serial('id').primaryKey(),
  userId: integer('user_id').references(() => users.id).notNull(),
  connectionId: integer('connection_id').references(() => obsConnections.id),
  name: text('name').notNull(),
  slug: text('slug').notNull(),
  presetToken: text('preset_token').notNull().unique(),
  isActive: boolean('is_active').default(false).notNull(),
  isRevoked: boolean('is_revoked').default(false).notNull(),
  canvasWidth: integer('canvas_width').default(1920).notNull(),
  canvasHeight: integer('canvas_height').default(1080).notNull(),
  themeMode: text('theme_mode').default('dark').notNull(), // 'dark' | 'transparent' | 'glass'
  accentColor: text('accent_color').default('#3B82F6').notNull(),
  fontFamily: text('font_family').default('Plus Jakarta Sans').notNull(),
  elements: jsonb('elements').$type<Record<string, unknown>>().default({}).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const obsControlCommands = pgTable('obs_control_commands', {
  id: serial('id').primaryKey(),
  connectionId: integer('connection_id').references(() => obsConnections.id).notNull(),
  userId: integer('user_id').references(() => users.id).notNull(),
  commandType: text('command_type').notNull(), // 'switch_scene' | 'set_source_visibility' | 'refresh_browser_source'
  payload: jsonb('payload').$type<Record<string, unknown>>().default({}).notNull(),
  status: text('status').default('pending').notNull(), // 'pending' | 'executed' | 'rejected' | 'failed' | 'expired'
  resultMessage: text('result_message').default('').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  executedAt: timestamp('executed_at'),
});

export const obsStreamSessions = pgTable('obs_stream_sessions', {
  id: serial('id').primaryKey(),
  connectionId: integer('connection_id').references(() => obsConnections.id).notNull(),
  userId: integer('user_id').references(() => users.id).notNull(),
  campaignId: integer('campaign_id').references(() => campaigns.id),
  sessionUuid: text('session_uuid'),
  startedAt: timestamp('started_at').defaultNow().notNull(),
  endedAt: timestamp('ended_at'),
  durationSec: integer('duration_sec').default(0).notNull(),
  avgFps: text('avg_fps').default('0').notNull(),
  fpsSampleSum: doublePrecision('fps_sample_sum').default(0).notNull(),
  fpsSampleCount: integer('fps_sample_count').default(0).notNull(),
  peakDroppedFrames: integer('peak_dropped_frames').default(0).notNull(),
  avgBitrateKbps: integer('avg_bitrate_kbps').default(0).notNull(),
  bitrateSampleSum: bigint('bitrate_sample_sum', { mode: 'number' }).default(0).notNull(),
  bitrateSampleCount: integer('bitrate_sample_count').default(0).notNull(),
  peakCpuUsage: text('peak_cpu_usage').default('0').notNull(),
  scenesUsed: jsonb('scenes_used').$type<string[]>().default([]).notNull(),
  overlayViewsCount: integer('overlay_views_count').default(0).notNull(),
  campaignJoinsDuringStream: integer('campaign_joins_during_stream').default(0).notNull(),
  submissionsDuringStream: integer('submissions_during_stream').default(0).notNull(),
  status: text('status').default('live').notNull(), // 'live' | 'ended'
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const obsCreatorAlerts = pgTable('obs_creator_alerts', {
  id: serial('id').primaryKey(),
  creatorUserId: integer('creator_user_id').references(() => users.id).notNull(),
  eventType: text('event_type').notNull(),
  title: text('title').notNull(),
  message: text('message').notNull(),
  actorName: text('actor_name').default('').notNull(),
  metadata: jsonb('metadata').$type<Record<string, unknown>>().default({}).notNull(),
  triggeredAt: timestamp('triggered_at').defaultNow().notNull(),
});

// 9. Blender Extension PKCE OAuth & Signed Asset Version Pipeline
export const blenderOauthCodes = pgTable('blender_oauth_codes', {
  id: serial('id').primaryKey(),
  codeHash: text('code_hash').notNull().unique(),
  userId: integer('user_id').references(() => users.id).notNull(),
  codeChallenge: text('code_challenge').notNull(),
  codeChallengeMethod: text('code_challenge_method').default('S256').notNull(),
  redirectUri: text('redirect_uri').notNull(),
  scope: text('scope').default('projects:read assets:write qa:write').notNull(),
  expiresAt: timestamp('expires_at').notNull(),
  usedAt: timestamp('used_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const blenderSessions = pgTable('blender_sessions', {
  id: serial('id').primaryKey(),
  userId: integer('user_id').references(() => users.id).notNull(),
  accessTokenHash: text('access_token_hash').notNull().unique(),
  blenderVersion: text('blender_version').default('4.2').notNull(),
  machineLabel: text('machine_label').default('Blender Workstation').notNull(),
  scopes: jsonb('scopes').$type<string[]>().default(['projects:read', 'assets:write', 'qa:write']).notNull(),
  status: text('status').default('active').notNull(), // 'active' | 'revoked' | 'expired'
  expiresAt: timestamp('expires_at').notNull(),
  lastSeenAt: timestamp('last_seen_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const blenderAssetVersions = pgTable('blender_asset_versions', {
  id: serial('id').primaryKey(),
  assetProjectId: integer('asset_project_id').references(() => assetProjects.id).notNull(),
  uploadedByUserId: integer('uploaded_by_user_id').references(() => users.id).notNull(),
  version: text('version').notNull(),
  releaseNotes: text('release_notes').default('').notNull(),
  fileName: text('file_name').notNull(),
  fileSizeBytes: integer('file_size_bytes').default(0).notNull(),
  sha256: text('sha256').notNull(),
  storagePath: text('storage_path').notNull(),
  mimeType: text('mime_type').default('application/octet-stream').notNull(),
  qaSummary: jsonb('qa_summary').$type<Record<string, unknown>>().default({}).notNull(),
  visibility: text('visibility').default('private').notNull(), // 'private' | 'public'
  publishApproved: boolean('publish_approved').default(false).notNull(),
  isCurrent: boolean('is_current').default(true).notNull(),
  restoredFromVersionId: integer('restored_from_version_id'),
  reviewStatus: text('review_status').default('draft').notNull(), // 'draft' | 'in_review' | 'changes_requested' | 'approved' | 'rejected'
  reviewedByUserId: integer('reviewed_by_user_id').references(() => users.id),
  reviewedAt: timestamp('reviewed_at'),
  reviewNote: text('review_note').default('').notNull(),
  source: text('source').default('blender_extension').notNull(),
  downloadCount: integer('download_count').default(0).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const assetCollaborators = pgTable('asset_collaborators', {
  id: serial('id').primaryKey(),
  assetProjectId: integer('asset_project_id').references(() => assetProjects.id).notNull(),
  userId: integer('user_id').references(() => users.id).notNull(),
  role: text('role').default('contributor').notNull(), // 'viewer' | 'contributor' | 'reviewer' | 'admin'
  invitedByUserId: integer('invited_by_user_id').references(() => users.id),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const assetReviews = pgTable('asset_reviews', {
  id: serial('id').primaryKey(),
  assetProjectId: integer('asset_project_id').references(() => assetProjects.id).notNull(),
  versionId: integer('version_id').references(() => blenderAssetVersions.id),
  authorId: integer('author_id').references(() => users.id).notNull(),
  decision: text('decision').default('comment').notNull(), // 'comment' | 'submitted_for_review' | 'changes_requested' | 'approved' | 'published' | 'restored' | 'unpublished' | 'version_uploaded'
  comment: text('comment').default('').notNull(),
  qaSnapshot: jsonb('qa_snapshot').$type<Record<string, unknown>>().default({}).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const resourceAssetLinks = pgTable('resource_asset_links', {
  id: serial('id').primaryKey(),
  resourceId: integer('resource_id').references(() => resources.id).notNull(),
  assetProjectId: integer('asset_project_id').references(() => assetProjects.id).notNull(),
  assetVersionId: integer('asset_version_id').references(() => blenderAssetVersions.id),
  linkedByUserId: integer('linked_by_user_id').references(() => users.id).notNull(),
  relationship: text('relationship').default('required_mlo').notNull(), // 'required_mlo' | 'prop_pack' | 'texture_pack' | 'vehicle_pack' | 'optional_addon'
  notes: text('notes').default('').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 10. YouTube Official Google OAuth2 & Creator-Supplied Captions Index
export const youtubeConnections = pgTable('youtube_connections', {
  id: serial('id').primaryKey(),
  userId: integer('user_id').references(() => users.id).notNull(),
  channelId: text('channel_id').notNull(),
  channelTitle: text('channel_title').notNull(),
  channelCustomUrl: text('channel_custom_url'),
  thumbnailUrl: text('thumbnail_url'),
  subscriberCount: integer('subscriber_count').default(0).notNull(),
  videoCount: integer('video_count').default(0).notNull(),
  uploadsPlaylistId: text('uploads_playlist_id'),
  encryptedAccessToken: text('encrypted_access_token').notNull(),
  encryptedRefreshToken: text('encrypted_refresh_token'),
  tokenExpiresAt: timestamp('token_expires_at'),
  grantedScopes: jsonb('granted_scopes').$type<string[]>().default([]).notNull(),
  status: text('status').default('connected').notNull(), // 'connected' | 'disconnected' | 'error' | 'expired'
  lastSyncAt: timestamp('last_sync_at'),
  lastError: text('last_error'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const youtubeTranscripts = pgTable('youtube_transcripts', {
  id: serial('id').primaryKey(),
  userId: integer('user_id').references(() => users.id).notNull(),
  videoId: text('video_id').notNull(),
  videoTitle: text('video_title').notNull(),
  channelTitle: text('channel_title').default('').notNull(),
  sourceFormat: text('source_format').default('srt').notNull(), // 'srt' | 'vtt'
  language: text('language').default('en').notNull(),
  cues: jsonb('cues').$type<{
    index: number;
    startSec: number;
    endSec: number;
    timecode: string;
    text: string;
  }[]>().default([]).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 11. Founding Members Program & Idempotent Event RSVPs
export const foundingMembers = pgTable('founding_members', {
  id: serial('id').primaryKey(),
  userId: integer('user_id').references(() => users.id),
  programTier: text('program_tier').notNull(), // 'founding_server' | 'founding_developer' | 'founding_creator' | 'founding_community'
  entityName: text('entity_name').notNull(),
  slug: text('slug').notNull().unique(),
  summary: text('summary').default('').notNull(),
  websiteOrLink: text('website_or_link').default('').notNull(),
  contactHandle: text('contact_handle').default('').notNull(),
  status: text('status').default('active').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const eventRsvps = pgTable('event_rsvps', {
  id: serial('id').primaryKey(),
  eventId: integer('event_id').references(() => communityEvents.id).notNull(),
  userId: integer('user_id').references(() => users.id).notNull(),
  status: text('status').default('attending').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 12. Centralized Supabase PostgreSQL Rate Limiting Counters (Server-only; blocked via RLS)
export const rateLimitCounters = pgTable('rate_limit_counters', {
  bucketKey: text('bucket_key').primaryKey(),
  operation: text('operation').notNull(),
  subjectType: text('subject_type').notNull(),
  subjectHash: text('subject_hash').notNull(),
  hitCount: integer('hit_count').default(1).notNull(),
  windowStartedAt: timestamp('window_started_at', { withTimezone: true }).defaultNow().notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

// 13. Billing, Subscriptions, Entitlements & Atomic Quota Engine (Migration 0011)
export const billingCatalogItems = pgTable('billing_catalog_items', {
  priceId: text('price_id').primaryKey(),
  userType: text('user_type').notNull(),
  tier: text('tier').notNull(), // 'starter' | 'pro' | 'business'
  priceVersion: integer('price_version').default(1).notNull(),
  amountMinor: integer('amount_minor').notNull(),
  currency: text('currency').default('USD').notNull(),
  billingInterval: text('billing_interval').default('month').notNull(),
  isPerSeat: boolean('is_per_seat').default(false).notNull(),
  workspaceScope: text('workspace_scope').notNull(), // 'personal' | 'server' | 'organization' | 'community' | 'provider'
  quotasJson: jsonb('quotas_json').$type<Record<string, number>>().default({}).notNull(),
  active: boolean('active').default(true).notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const billingSubscriptions = pgTable('billing_subscriptions', {
  id: serial('id').primaryKey(),
  ownerUserId: integer('owner_user_id').references(() => users.id).notNull(),
  workspaceType: text('workspace_type').notNull(),
  workspaceId: integer('workspace_id').notNull(),
  catalogPriceId: text('catalog_price_id').notNull(),
  priceVersion: integer('price_version').default(1).notNull(),
  userType: text('user_type').notNull(),
  tier: text('tier').notNull(),
  status: text('status').default('pending').notNull(),
  provider: text('provider').default('whop').notNull(),
  providerSubscriptionRef: text('provider_subscription_ref'),
  currency: text('currency').default('USD').notNull(),
  amountMinor: integer('amount_minor').default(0).notNull(),
  billingInterval: text('billing_interval').default('month').notNull(),
  seatCount: integer('seat_count').default(1).notNull(),
  currentPeriodStart: timestamp('current_period_start'),
  currentPeriodEnd: timestamp('current_period_end'),
  cancelAtPeriodEnd: boolean('cancel_at_period_end').default(false).notNull(),
  canceledAt: timestamp('canceled_at'),
  autoTopupEnabled: boolean('auto_topup_enabled').default(false).notNull(),
  autoTopupMonthlyCapMinor: integer('auto_topup_monthly_cap_minor').default(0).notNull(),
  autoTopupSpentMinor: integer('auto_topup_spent_minor').default(0).notNull(),
  metadata: jsonb('metadata').$type<Record<string, unknown>>().default({}).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const billingOrders = pgTable('billing_orders', {
  id: serial('id').primaryKey(),
  orderRef: text('order_ref').notNull().unique(),
  ownerUserId: integer('owner_user_id').references(() => users.id).notNull(),
  subscriptionId: integer('subscription_id').references(() => billingSubscriptions.id),
  workspaceType: text('workspace_type').notNull(),
  workspaceId: integer('workspace_id').notNull(),
  orderType: text('order_type').notNull(),
  changeKind: text('change_kind'),
  effectiveTiming: text('effective_timing'),
  effectiveAt: timestamp('effective_at', { withTimezone: true }),
  catalogPriceId: text('catalog_price_id').notNull(),
  priceVersion: integer('price_version').default(1).notNull(),
  quantity: integer('quantity').default(1).notNull(),
  amountMinor: integer('amount_minor').notNull(),
  currency: text('currency').default('USD').notNull(),
  provider: text('provider').default('whop').notNull(),
  providerPaymentRef: text('provider_payment_ref').unique(),
  status: text('status').default('pending').notNull(),
  fulfillmentStatus: text('fulfillment_status').default('pending').notNull(),
  idempotencyKey: text('idempotency_key'),
  failureReason: text('failure_reason'),
  verifiedAt: timestamp('verified_at'),
  metadata: jsonb('metadata').$type<Record<string, unknown>>().default({}).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const billingWebhookEvents = pgTable('billing_webhook_events', {
  id: serial('id').primaryKey(),
  provider: text('provider').notNull(),
  eventKey: text('event_key').notNull().unique(),
  paymentRef: text('payment_ref'),
  eventType: text('event_type').notNull(),
  processingStatus: text('processing_status').default('received').notNull(),
  attemptCount: integer('attempt_count').default(0).notNull(),
  leaseOwner: text('lease_owner'),
  leaseGeneration: integer('lease_generation').default(1).notNull(),
  leaseExpiresAt: timestamp('lease_expires_at'),
  nextRetryAt: timestamp('next_retry_at'),
  lastErrorCode: text('last_error_code'),
  payload: jsonb('payload').$type<Record<string, unknown>>().default({}).notNull(),
  errorMessage: text('error_message'),
  receivedAt: timestamp('received_at').defaultNow().notNull(),
  processedAt: timestamp('processed_at'),
});

export const billingInvoices = pgTable('billing_invoices', {
  id: serial('id').primaryKey(),
  invoiceNumber: text('invoice_number').notNull().unique(),
  orderId: integer('order_id').references(() => billingOrders.id).notNull(),
  ownerUserId: integer('owner_user_id').references(() => users.id).notNull(),
  workspaceType: text('workspace_type').notNull(),
  workspaceId: integer('workspace_id').notNull(),
  amountMinor: integer('amount_minor').notNull(),
  currency: text('currency').notNull(),
  status: text('status').notNull(),
  lineItems: jsonb('line_items').$type<Array<{ description: string; quantity: number; unitAmountMinor: number; totalAmountMinor: number }>>().default([]).notNull(),
  issuedAt: timestamp('issued_at').defaultNow().notNull(),
  paidAt: timestamp('paid_at'),
  refundedAt: timestamp('refunded_at'),
});

export const resourceEntitlements = pgTable('resource_entitlements', {
  id: serial('id').primaryKey(),
  resourceId: integer('resource_id').references(() => resources.id).notNull(),
  userId: integer('user_id').references(() => users.id),
  organizationId: integer('organization_id').references(() => organizations.id),
  source: text('source').notNull(),
  status: text('status').default('active').notNull(),
  billingOrderId: integer('billing_order_id').references(() => billingOrders.id),
  grantedByUserId: integer('granted_by_user_id').references(() => users.id),
  reason: text('reason').default(''),
  expiresAt: timestamp('expires_at'),
  revokedAt: timestamp('revoked_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const quotaBalances = pgTable('quota_balances', {
  id: serial('id').primaryKey(),
  workspaceType: text('workspace_type').notNull(),
  workspaceId: integer('workspace_id').notNull(),
  metric: text('metric').notNull(),
  cycleStart: timestamp('cycle_start').notNull(),
  cycleEnd: timestamp('cycle_end').notNull(),
  limitValue: integer('limit_value').default(0).notNull(),
  topupValue: integer('topup_value').default(0).notNull(),
  usedValue: integer('used_value').default(0).notNull(),
  alert80Sent: boolean('alert_80_sent').default(false).notNull(),
  alert95Sent: boolean('alert_95_sent').default(false).notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const usageLedger = pgTable('usage_ledger', {
  id: serial('id').primaryKey(),
  operationId: text('operation_id').notNull().unique(),
  workspaceType: text('workspace_type').notNull(),
  workspaceId: integer('workspace_id').notNull(),
  actorUserId: integer('actor_user_id').references(() => users.id),
  metric: text('metric').notNull(),
  delta: integer('delta').notNull(),
  balanceAfter: integer('balance_after').notNull(),
  reason: text('reason').notNull(),
  metadata: jsonb('metadata').$type<Record<string, unknown>>().default({}).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 14. FiveM Developer Studio (migration 0014_fivem_studio.sql)
export const fivemStudioProjects = pgTable('fivem_studio_projects', {
  id: serial('id').primaryKey(),
  ownerUserId: integer('owner_user_id').references(() => users.id).notNull(),
  organizationId: integer('organization_id').references(() => organizations.id),
  name: text('name').notNull(),
  slug: text('slug').notNull(),
  description: text('description').default('').notNull(),
  framework: text('framework').default('Standalone').notNull(),
  version: text('version').default('0.1.0').notNull(),
  githubRepo: text('github_repo'),
  githubBranch: text('github_branch').default('main'),
  buildStatus: text('build_status').default('NOT TESTED').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const fivemStudioFiles = pgTable('fivem_studio_files', {
  id: serial('id').primaryKey(),
  projectId: integer('project_id').references(() => fivemStudioProjects.id).notNull(),
  filePath: text('file_path').notNull(),
  fileKind: text('file_kind').default('other').notNull(),
  content: text('content').default('').notNull(),
  sizeBytes: integer('size_bytes').default(0).notNull(),
  updatedByUserId: integer('updated_by_user_id').references(() => users.id),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const fivemStudioScans = pgTable('fivem_studio_scans', {
  id: serial('id').primaryKey(),
  projectId: integer('project_id').references(() => fivemStudioProjects.id).notNull(),
  triggeredByUserId: integer('triggered_by_user_id').references(() => users.id),
  scanType: text('scan_type').default('compatibility').notNull(),
  overallStatus: text('overall_status').default('NOT TESTED').notNull(),
  summary: jsonb('summary').$type<Record<string, unknown>>().default({}).notNull(),
  report: jsonb('report').$type<Record<string, unknown>>().default({}).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const fivemStudioFindings = pgTable('fivem_studio_findings', {
  id: serial('id').primaryKey(),
  scanId: integer('scan_id').references(() => fivemStudioScans.id).notNull(),
  projectId: integer('project_id').references(() => fivemStudioProjects.id).notNull(),
  ruleId: text('rule_id').notNull(),
  severity: text('severity').notNull(),
  confidenceClass: text('confidence_class').notNull(),
  filePath: text('file_path'),
  lineNumber: integer('line_number'),
  title: text('title').notNull(),
  recommendedFix: text('recommended_fix').default('').notNull(),
  status: text('status').default('open').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const fivemStudioPatches = pgTable('fivem_studio_patches', {
  id: serial('id').primaryKey(),
  projectId: integer('project_id').references(() => fivemStudioProjects.id).notNull(),
  authorUserId: integer('author_user_id').references(() => users.id),
  patchRef: text('patch_ref').notNull().unique(),
  mode: text('mode').default('repair').notNull(),
  model: text('model').notNull(),
  summary: text('summary').notNull(),
  explanation: text('explanation').default('').notNull(),
  proposedChanges: jsonb('proposed_changes').$type<Record<string, unknown>[]>().default([]).notNull(),
  testsRequired: jsonb('tests_required').$type<string[]>().default([]).notNull(),
  risks: jsonb('risks').$type<string[]>().default([]).notNull(),
  status: text('status').default('draft').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  decidedAt: timestamp('decided_at'),
});

export const fivemStudioTestJobs = pgTable('fivem_studio_test_jobs', {
  id: serial('id').primaryKey(),
  projectId: integer('project_id').references(() => fivemStudioProjects.id),
  requestedByUserId: integer('requested_by_user_id').references(() => users.id),
  jobType: text('job_type').notNull(),
  level: integer('level').default(1).notNull(),
  status: text('status').default('QUEUED').notNull(),
  detail: text('detail').default('').notNull(),
  logs: jsonb('logs').$type<string[]>().default([]).notNull(),
  resourceHash: text('resource_hash'),
  startedAt: timestamp('started_at'),
  completedAt: timestamp('completed_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const fivemStudioReleases = pgTable('fivem_studio_releases', {
  id: serial('id').primaryKey(),
  projectId: integer('project_id').references(() => fivemStudioProjects.id).notNull(),
  publishedByUserId: integer('published_by_user_id').references(() => users.id),
  version: text('version').notNull(),
  channel: text('channel').default('draft').notNull(),
  releaseNotes: text('release_notes').default('').notNull(),
  escrowStatus: text('escrow_status').default('NOT TESTED').notNull(),
  tebexProductUrl: text('tebex_product_url'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const fivemStudioMembers = pgTable('fivem_studio_members', {
  id: serial('id').primaryKey(),
  projectId: integer('project_id').references(() => fivemStudioProjects.id).notNull(),
  userId: integer('user_id').references(() => users.id).notNull(),
  role: text('role').default('viewer').notNull(),
  addedAt: timestamp('added_at').defaultNow().notNull(),
});

// ---------------------------------------------------------------------------
// 0017_connect_growth_studio: Smart Links, Growth, Distribution & Studios
// ---------------------------------------------------------------------------

export const smartLinks = pgTable('smart_links', {
  id: serial('id').primaryKey(),
  slug: text('slug').notNull().unique(),
  ownerUserId: integer('owner_user_id').references(() => users.id).notNull(),
  workspaceId: text('workspace_id').default('creator_hub').notNull(),
  linkType: text('link_type').default('custom').notNull(),
  title: text('title').notNull(),
  description: text('description').default('').notNull(),
  targetUrl: text('target_url').notNull(),
  mobileTargetUrl: text('mobile_target_url'),
  desktopTargetUrl: text('desktop_target_url'),
  ogImageUrl: text('og_image_url'),
  campaignId: integer('campaign_id'),
  entityType: text('entity_type'),
  entitySlug: text('entity_slug'),
  requiresPasswordHash: text('requires_password_hash'),
  maxClicks: integer('max_clicks'),
  expiresAt: timestamp('expires_at'),
  isRevoked: boolean('is_revoked').default(false).notNull(),
  clickCount: integer('click_count').default(0).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const smartLinkEvents = pgTable('smart_link_events', {
  id: serial('id').primaryKey(),
  smartLinkId: integer('smart_link_id').references(() => smartLinks.id).notNull(),
  eventType: text('event_type').default('click').notNull(),
  deviceClass: text('device_class').default('unknown').notNull(),
  referrerHost: text('referrer_host'),
  utmSource: text('utm_source'),
  utmCampaign: text('utm_campaign'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const referralInvites = pgTable('referral_invites', {
  id: serial('id').primaryKey(),
  code: text('code').notNull().unique(),
  ownerUserId: integer('owner_user_id').references(() => users.id).notNull(),
  workspaceId: text('workspace_id').default('player').notNull(),
  inviteType: text('invite_type').default('platform_invite').notNull(),
  targetEntityType: text('target_entity_type'),
  targetEntitySlug: text('target_entity_slug'),
  label: text('label').notNull(),
  maxUses: integer('max_uses'),
  usesCount: integer('uses_count').default(0).notNull(),
  conversionsCount: integer('conversions_count').default(0).notNull(),
  expiresAt: timestamp('expires_at'),
  isActive: boolean('is_active').default(true).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const referralConversions = pgTable('referral_conversions', {
  id: serial('id').primaryKey(),
  inviteId: integer('invite_id').references(() => referralInvites.id).notNull(),
  referredUserId: integer('referred_user_id').references(() => users.id),
  actionType: text('action_type').notNull(),
  dedupeKey: text('dedupe_key').notNull().unique(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const creatorLinkInBio = pgTable('creator_link_in_bio', {
  id: serial('id').primaryKey(),
  userId: integer('user_id').references(() => users.id).notNull().unique(),
  slug: text('slug').notNull().unique(),
  displayTitle: text('display_title').notNull(),
  subtitle: text('subtitle').default('').notNull(),
  accentColor: text('accent_color').default('#3B82F6').notNull(),
  themeMode: text('theme_mode').default('dark').notNull(),
  isPublic: boolean('is_public').default(true).notNull(),
  linksJson: jsonb('links_json').$type<Array<{ label: string; url: string; kind: string }>>().default([]).notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const fixloopPublicResolutions = pgTable('fixloop_public_resolutions', {
  id: serial('id').primaryKey(),
  slug: text('slug').notNull().unique(),
  issueId: integer('issue_id').references(() => issues.id),
  publishedByUserId: integer('published_by_user_id').references(() => users.id).notNull(),
  title: text('title').notNull(),
  summary: text('summary').notNull(),
  rootCause: text('root_cause').default('').notNull(),
  resolutionSteps: text('resolution_steps').default('').notNull(),
  framework: text('framework').default('Standalone').notNull(),
  resourceName: text('resource_name').default('').notNull(),
  verificationStatus: text('verification_status').default('NOT TESTED').notNull(),
  isPublic: boolean('is_public').default(true).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const distributionPosts = pgTable('distribution_posts', {
  id: serial('id').primaryKey(),
  authorUserId: integer('author_user_id').references(() => users.id).notNull(),
  workspaceId: text('workspace_id').default('creator_hub').notNull(),
  title: text('title').notNull(),
  body: text('body').notNull(),
  shareUrl: text('share_url'),
  mediaUrl: text('media_url'),
  hashtags: jsonb('hashtags').$type<string[]>().default([]).notNull(),
  targetPlatforms: jsonb('target_platforms').$type<string[]>().default([]).notNull(),
  overallStatus: text('overall_status').default('partial').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const distributionDeliveries = pgTable('distribution_deliveries', {
  id: serial('id').primaryKey(),
  postId: integer('post_id').references(() => distributionPosts.id).notNull(),
  platform: text('platform').notNull(),
  status: text('status').notNull(),
  message: text('message').default('').notNull(),
  externalUrl: text('external_url'),
  externalId: text('external_id'),
  deliveredAt: timestamp('delivered_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const discordChannelMappings = pgTable('discord_channel_mappings', {
  id: serial('id').primaryKey(),
  communityId: integer('community_id').references(() => communities.id).notNull(),
  guildId: text('guild_id').notNull(),
  purpose: text('purpose').notNull(),
  channelId: text('channel_id').notNull(),
  channelName: text('channel_name').default('').notNull(),
  enabled: boolean('enabled').default(true).notNull(),
  updatedByUserId: integer('updated_by_user_id').references(() => users.id).notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const twitchEventSubEvents = pgTable('twitch_eventsub_events', {
  id: serial('id').primaryKey(),
  messageId: text('message_id').notNull().unique(),
  subscriptionType: text('subscription_type').notNull(),
  broadcasterUserId: text('broadcaster_user_id'),
  payload: jsonb('payload').$type<Record<string, unknown>>().default({}).notNull(),
  status: text('status').default('processed').notNull(),
  leaseOwner: text('lease_owner'),
  leaseGeneration: integer('lease_generation').default(1).notNull(),
  leaseExpiresAt: timestamp('lease_expires_at', { withTimezone: true }),
  receivedAt: timestamp('received_at').defaultNow().notNull(),
});

export const youtubeQuotaLogs = pgTable('youtube_quota_logs', {
  id: serial('id').primaryKey(),
  userId: integer('user_id').references(() => users.id),
  endpoint: text('endpoint').notNull(),
  unitsUsed: integer('units_used').default(1).notNull(),
  dayKey: text('day_key').notNull(),
  cachedHit: boolean('cached_hit').default(false).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const obsProductionProfiles = pgTable('obs_production_profiles', {
  id: serial('id').primaryKey(),
  userId: integer('user_id').references(() => users.id).notNull(),
  connectionId: integer('connection_id').references(() => obsConnections.id),
  name: text('name').notNull(),
  presetType: text('preset_type').default('fivem_rp').notNull(),
  targetPlatform: text('target_platform').default('twitch').notNull(),
  resolution: text('resolution').default('1920x1080').notNull(),
  fps: integer('fps').default(60).notNull(),
  bitrateKbps: integer('bitrate_kbps').default(6000).notNull(),
  defaultScene: text('default_scene').default('').notNull(),
  notes: text('notes').default('').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const obsAutomationRules = pgTable('obs_automation_rules', {
  id: serial('id').primaryKey(),
  userId: integer('user_id').references(() => users.id).notNull(),
  name: text('name').notNull(),
  triggerEvent: text('trigger_event').notNull(),
  actionType: text('action_type').notNull(),
  actionTarget: text('action_target').default('').notNull(),
  cooldownSec: integer('cooldown_sec').default(30).notNull(),
  enabled: boolean('enabled').default(true).notNull(),
  lastTriggeredAt: timestamp('last_triggered_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const obsClipMarkers = pgTable('obs_clip_markers', {
  id: serial('id').primaryKey(),
  userId: integer('user_id').references(() => users.id).notNull(),
  markerKind: text('marker_kind').default('recording_marker').notNull(),
  title: text('title').notNull(),
  timestampSec: integer('timestamp_sec').default(0).notNull(),
  sourceUrl: text('source_url'),
  notes: text('notes').default('').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const obsProductionTasks = pgTable('obs_production_tasks', {
  id: serial('id').primaryKey(),
  userId: integer('user_id').references(() => users.id).notNull(),
  title: text('title').notNull(),
  assigneeLabel: text('assignee_label').default('').notNull(),
  status: text('status').default('todo').notNull(),
  priority: text('priority').default('normal').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const assetRequests = pgTable('asset_requests', {
  id: serial('id').primaryKey(),
  requesterUserId: integer('requester_user_id').references(() => users.id).notNull(),
  serverId: integer('server_id').references(() => servers.id),
  title: text('title').notNull(),
  assetType: text('asset_type').default('MLO').notNull(),
  framework: text('framework').default('Qbox').notNull(),
  budgetNote: text('budget_note').default('').notNull(),
  brief: text('brief').notNull(),
  status: text('status').default('open').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const assetTasks = pgTable('asset_tasks', {
  id: serial('id').primaryKey(),
  assetProjectId: integer('asset_project_id').references(() => assetProjects.id).notNull(),
  createdByUserId: integer('created_by_user_id').references(() => users.id).notNull(),
  title: text('title').notNull(),
  assigneeLabel: text('assignee_label').default('').notNull(),
  status: text('status').default('todo').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const billingMembershipCancellations = pgTable('billing_membership_cancellations', {
  id: serial('id').primaryKey(),
  orderId: integer('order_id').references(() => billingOrders.id),
  subscriptionId: integer('subscription_id').references(() => billingSubscriptions.id),
  ownerUserId: integer('owner_user_id').references(() => users.id).notNull(),
  workspaceType: text('workspace_type').notNull(),
  workspaceId: integer('workspace_id').notNull(),
  oldMembershipId: text('old_membership_id').notNull(),
  newMembershipId: text('new_membership_id'),
  status: text('status').default('pending').notNull(),
  attemptCount: integer('attempt_count').default(0).notNull(),
  leaseOwner: text('lease_owner'),
  leaseExpiresAt: timestamp('lease_expires_at'),
  nextRetryAt: timestamp('next_retry_at').defaultNow().notNull(),
  lastError: text('last_error'),
  completedAt: timestamp('completed_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const workspaceUpgradeRequests = pgTable('workspace_upgrade_requests', {
  id: serial('id').primaryKey(),
  workspaceType: text('workspace_type').notNull(),
  workspaceId: integer('workspace_id').notNull(),
  requesterUserId: integer('requester_user_id').references(() => users.id).notNull(),
  ownerUserId: integer('owner_user_id').references(() => users.id).notNull(),
  targetPlanId: text('target_plan_id').notNull(),
  reason: text('reason').default('').notNull(),
  status: text('status').default('pending').notNull(),
  decidedByUserId: integer('decided_by_user_id').references(() => users.id),
  decidedAt: timestamp('decided_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const policyConsents = pgTable('policy_consents', {
  id: serial('id').primaryKey(),
  userId: integer('user_id').references(() => users.id).notNull(),
  policyVersion: text('policy_version').notNull(),
  privacyAccepted: boolean('privacy_accepted').default(true).notNull(),
  termsAccepted: boolean('terms_accepted').default(true).notNull(),
  acceptedAt: timestamp('accepted_at').defaultNow().notNull(),
});

export const accountDeletionJobs = pgTable('account_deletion_jobs', {
  id: serial('id').primaryKey(),
  userId: integer('user_id').notNull(),
  supabaseUserId: text('supabase_user_id'),
  status: text('status').default('requested').notNull(),
  currentStep: text('current_step').default('requested').notNull(),
  preflightSummary: jsonb('preflight_summary').$type<Record<string, unknown>>().default({}).notNull(),
  errorMessage: text('error_message'),
  requestedAt: timestamp('requested_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
  completedAt: timestamp('completed_at'),
});

export const webhookDeliveries = pgTable('webhook_deliveries', {
  deliveryHash: text('delivery_hash').primaryKey(),
  provider: text('provider').notNull(),
  eventType: text('event_type').default('unknown').notNull(),
  expiresAt: timestamp('expires_at').notNull(),
  receivedAt: timestamp('received_at').defaultNow().notNull(),
});

// 9. Universal & Organic Growth Features (Migrations 0025–0029)
export const obsSessionMarkers = pgTable(
  'obs_session_markers',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    sessionId: integer('session_id')
      .references(() => obsStreamSessions.id, { onDelete: 'cascade' })
      .notNull(),
    connectionId: integer('connection_id')
      .references(() => obsConnections.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    idempotencyKey: text('idempotency_key').notNull(),
    offsetSeconds: integer('offset_seconds').notNull(),
    category: text('category').notNull(),
    note: text('note').default('').notNull(),
    sceneName: text('scene_name'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('uq_obs_markers_connection_idempotency').on(table.connectionId, table.idempotencyKey),
    index('idx_obs_markers_session_offset').on(table.sessionId, table.offsetSeconds),
    index('idx_obs_markers_user_created').on(table.userId, table.createdAt),
  ]
);

export const obsSessionShares = pgTable(
  'obs_session_shares',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    sessionId: integer('session_id')
      .references(() => obsStreamSessions.id, { onDelete: 'cascade' })
      .notNull(),
    ownerUserId: integer('owner_user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    tokenHash: text('token_hash').notNull().unique(),
    includeSceneNames: boolean('include_scene_names').default(false).notNull(),
    vodUrl: text('vod_url'),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('idx_obs_session_shares_session').on(table.sessionId)]
);

export const fivemOpsSnapshots = pgTable(
  'fivem_ops_snapshots',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    serverId: integer('server_id')
      .references(() => servers.id, { onDelete: 'cascade' })
      .notNull(),
    requestId: text('request_id').notNull(),
    status: text('status').notNull(), // 'ready' | 'warning' | 'blocked'
    blockerCount: integer('blocker_count').default(0).notNull(),
    warningCount: integer('warning_count').default(0).notNull(),
    checks: jsonb('checks')
      .$type<
        Array<{
          kind: 'resource' | 'convar_presence';
          name: string;
          required: boolean;
          passed: boolean;
          state?: string;
        }>
      >()
      .default([])
      .notNull(),
    resourceVersion: text('resource_version').default('unknown').notNull(),
    fxServerVersion: text('fx_server_version').default('').notNull(),
    framework: text('framework').default('').notNull(),
    playerCount: integer('player_count').default(0).notNull(),
    maxPlayers: integer('max_players').default(64).notNull(),
    snapshotValid: boolean('snapshot_valid').default(true).notNull(),
    checksExpected: integer('checks_expected').default(0).notNull(),
    checksReceived: integer('checks_received').default(0).notNull(),
    truncated: boolean('truncated').default(false).notNull(),
    sourceVersion: text('source_version'),
    reportedAt: timestamp('reported_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('uq_fivem_ops_snapshots_server_request').on(table.serverId, table.requestId),
    index('idx_fivem_ops_snapshots_server_time').on(table.serverId, table.reportedAt),
  ]
);

export const rallyBoards = pgTable(
  'rally_boards',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    ownerUserId: integer('owner_user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    publicTokenHash: text('public_token_hash').notNull().unique(),
    template: text('template').notNull(), // 'play' | 'test' | 'build' | 'watch' | 'help'
    templateVersion: integer('template_version').default(1).notNull(),
    title: text('title').notNull(),
    description: text('description').default('').notNull(),
    actionLabel: text('action_label').default('Join').notNull(),
    context: jsonb('context').$type<Record<string, unknown>>().default({}).notNull(),
    startsAt: timestamp('starts_at', { withTimezone: true }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    maxParticipants: integer('max_participants').default(12).notNull(),
    status: text('status').default('open').notNull(), // 'open' | 'closed' | 'expired'
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_rally_boards_owner_status').on(table.ownerUserId, table.status, table.createdAt),
    index('idx_rally_boards_expiry').on(table.expiresAt),
  ]
);

export const rallyParticipants = pgTable(
  'rally_participants',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    boardId: bigint('board_id', { mode: 'number' })
      .references(() => rallyBoards.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
    guestTokenHash: text('guest_token_hash'),
    displayName: text('display_name').notNull(),
    roleKey: text('role_key').notNull(),
    status: text('status').default('joined').notNull(), // 'joined' | 'waitlist' | 'left'
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('idx_rally_participants_board').on(table.boardId, table.status, table.createdAt)]
);

export const rallyReports = pgTable(
  'rally_reports',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    boardId: bigint('board_id', { mode: 'number' })
      .references(() => rallyBoards.id, { onDelete: 'cascade' })
      .notNull(),
    participantId: bigint('participant_id', { mode: 'number' }).references(() => rallyParticipants.id, {
      onDelete: 'set null',
    }),
    reporterUserId: integer('reporter_user_id').references(() => users.id, { onDelete: 'set null' }),
    reporterGuestHash: text('reporter_guest_hash'),
    reason: text('reason').notNull(),
    status: text('status').default('open').notNull(), // 'open' | 'reviewed' | 'dismissed' | 'actioned'
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('idx_rally_reports_board_status').on(table.boardId, table.status, table.createdAt)]
);

export const playerSquadInvites = pgTable(
  'player_squad_invites',
  {
    id: serial('id').primaryKey(),
    tokenHash: char('token_hash', { length: 64 }).notNull().unique(),
    serverId: integer('server_id')
      .references(() => servers.id, { onDelete: 'cascade' })
      .notNull(),
    hostUserId: integer('host_user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    title: text('title').notNull(),
    maxMembers: smallint('max_members').default(4).notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    closedAt: timestamp('closed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('idx_player_squad_invites_server_expiry').on(table.serverId, table.expiresAt)]
);

export const playerSquadMembers = pgTable(
  'player_squad_members',
  {
    id: serial('id').primaryKey(),
    squadId: integer('squad_id')
      .references(() => playerSquadInvites.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    joinedAt: timestamp('joined_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('uq_player_squad_members_squad_user').on(table.squadId, table.userId),
    index('idx_player_squad_members_user').on(table.userId, table.joinedAt),
  ]
);

export const creatorBuildStories = pgTable(
  'creator_build_stories',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    slug: text('slug').notNull().unique(),
    ownerUserId: integer('owner_user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    assetProjectId: integer('asset_project_id')
      .references(() => assetProjects.id, { onDelete: 'cascade' })
      .notNull(),
    assetVersionId: integer('asset_version_id')
      .references(() => blenderAssetVersions.id, { onDelete: 'cascade' })
      .notNull(),
    youtubeVideoId: text('youtube_video_id'),
    youtubeVideoVerified: boolean('youtube_video_verified').default(false).notNull(),
    title: text('title').notNull(),
    summary: text('summary').default('').notNull(),
    chapters: jsonb('chapters')
      .$type<Array<{ startSeconds: number; title: string }>>()
      .default([])
      .notNull(),
    status: text('status').default('draft').notNull(), // 'draft' | 'published' | 'unpublished' | 'revoked'
    license: text('license'),
    framework: text('framework'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
    publishedAt: timestamp('published_at', { withTimezone: true }),
    unpublishedAt: timestamp('unpublished_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
  },
  (table) => [
    uniqueIndex('uq_creator_build_stories_project_version').on(table.assetProjectId, table.assetVersionId),
    index('idx_creator_build_stories_owner_updated').on(table.ownerUserId, table.updatedAt),
  ]
);
