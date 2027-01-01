export type NavSection =
  | 'home'
  | 'social'
  | 'discover'
  | 'fixloop'
  | 'servers'
  | 'developers'
  | 'creators'
  | 'communities'
  | 'messages'
  | 'notifications'
  | 'profile'
  | 'workspace'
  | 'settings';

export type WorkspaceId =
  | 'player'
  | 'server_os'
  | 'developer_workbench'
  | 'creator_hub'
  | 'community_os'
  | 'asset_studio'
  | 'managed_ops'
  | 'admin';

export type TenantType = 'personal' | 'organization' | 'server' | 'community';

export interface TenantContext {
  type: TenantType;
  /** Positive database ID for organization/server/community, or user ID / null for personal. */
  id: number | null;
}

export interface TenantOption {
  type: TenantType;
  id: number;
  name: string;
  organizationType?: OrganizationType | string | null;
  isOwner: boolean;
}

export type OrganizationType =
  | 'server_network'
  | 'dev_studio'
  | 'asset_studio'
  | 'creator_team'
  | 'managed_provider'
  | 'community_org';


export interface PlatformUser {
  id: number;
  uid?: string;
  email?: string;
  displayName: string;
  handle: string;
  bio: string | null;
  avatarColor: string | null;
  locale?: 'en' | 'ar';
  theme?: 'dark' | 'light';
  roles: string[];
  activeWorkspace?: string;
  interests: string[];
  skills: string[];
  frameworks: string[];
  languages: string[];
  portfolioLinks: { label: string; url: string }[];
  messagePrivacy?: 'everyone' | 'friends' | 'followed' | 'nobody';
  playerPassPublic: boolean;
  playerPassSlug: string;
  playerPassPrivacy?: {
    showBio: boolean;
    showRoles: boolean;
    showOAuthAccounts: boolean;
    showPortfolioLinks: boolean;
    showCommunities: boolean;
    showCredentials: boolean;
    showContributionLedger: boolean;
    showProjectsAndAssets: boolean;
  };
  twoFactorEnabled?: boolean;
  notificationPrefs?: Record<string, boolean>;
  safetyPrefs?: {
    blockedUserIds: number[];
    mutedUserIds: number[];
    hiddenPostIds: number[];
  };
  onboardingState?: {
    completedSteps: string[];
    skipped: boolean;
    primaryRole?: string;
    updatedAt?: string;
  };
  createdAt: string;
}

export interface FoundingMemberItem {
  id: number;
  userId: number | null;
  programTier: 'founding_server' | 'founding_developer' | 'founding_creator' | 'founding_community' | string;
  entityName: string;
  slug: string;
  summary: string;
  websiteOrLink: string;
  contactHandle: string;
  status: string;
  createdAt: string;
}

export interface OrganizationItem {
  id: number;
  name: string;
  slug: string;
  type: string;
  ownerId: number;
  description: string | null;
  brandColor: string | null;
  customDomain: string | null;
  whiteLabelEnabled: boolean;
  plan: string;
  supportUrl?: string | null;
  hostingCapabilities?: {
    regions: string[];
    slaTarget: string;
    supportHours: string;
    websiteUrl: string;
  };
}

export interface ServerItem {
  id: number;
  organizationId: number | null;
  ownerId: number;
  name: string;
  slug: string;
  description: string | null;
  region: string;
  language: string;
  framework: string;
  artifactVersion: string;
  availability: 'operational' | 'degraded' | 'maintenance' | 'offline';
  publicStatusEnabled: boolean;
  publicDiagnosticsOptIn: boolean;
  discordUrl: string | null;
  websiteUrl: string | null;
  cfxCode: string | null;
  reportCommand: string;
  anonymousReportingEnabled: boolean;
  publicIssuesEnabled: boolean;
  cpuUsage: number;
  memoryUsage: number;
  diskUsage: number;
  networkLatencyMs: number;
  uptimePercent: string;
  backupStatus: string;
  monitoringConnected: boolean;
  maintenanceNote: string | null;
  ingestKey?: string | null;
  isDemoData: boolean;
  lastDiagnosticAt: string | null;
}

export interface ResourceDependencySpec {
  name: string;
  version: string;
  required: boolean;
}

export interface ResourceItem {
  id: number;
  developerId: number;
  organizationId: number | null;
  name: string;
  slug: string;
  description: string | null;
  category: string;
  license: string;
  imageUrls: string[];
  currentVersion: string;
  releaseChannel: string;
  frameworkCompatibility: string[];
  artifactCompatibility: string | null;
  dependencies: string[];
  dependencySpecs: ResourceDependencySpec[];
  requirements: string | null;
  installGuide: string | null;
  configGuide: string | null;
  officialAcquisitionUrl: string | null;
  documentationUrl: string | null;
  supportUrl: string | null;
  githubRepo: string | null;
  githubLinked: boolean;
  downloadCount: number;
  isDemoData: boolean;
  updatedAt: string;
}

export interface ReleaseItem {
  id: number;
  resourceId: number;
  version: string;
  channel: string;
  releaseNotes: string;
  linkedIssueIds: number[];
  githubTag: string | null;
  packageFileName?: string | null;
  packageSizeBytes?: number;
  packageSha256?: string | null;
  packageMimeType?: string | null;
  hasPackage?: boolean;
  downloadCount?: number;
  publishedByUserId: number;
  createdAt: string;
}

export interface CompatibilityTestItem {
  id: number;
  resourceId: number;
  testedByUserId: number;
  serverId: number | null;
  framework: string;
  frameworkVersion: string;
  fivemArtifact: string;
  databaseEngine: string;
  dependencies: string[];
  testScenario: string;
  checks: Record<string, string>;
  status: string;
  notes: string | null;
  testedAt: string;
}

export interface ServerResourceItem {
  id: number;
  serverId: number;
  resourceId: number | null;
  resourceName: string;
  declaredVersion: string;
  framework: string;
  installSource: string | null;
  status: string;
}

export interface IncidentClusterItem {
  id: number;
  title: string;
  resourceName: string;
  affectedVersions: string[];
  framework: string;
  errorSignature: string | null;
  signalsUsed: string[];
  confidenceScore: number;
  reportCount: number;
  fixStatus: string;
  knownWorkaround: string | null;
  fixReleaseRef: string | null;
  isPublic?: boolean;
  serverId?: number | null;
}

export interface IssueItem {
  id: number;
  referenceCode: string;
  trackingToken: string;
  serverId: number | null;
  resourceId: number | null;
  assetProjectId?: number | null;
  assetVersionId?: number | null;
  resourceName: string | null;
  resourceVersion: string | null;
  framework: string | null;
  fivemArtifact: string | null;
  clusterId: number | null;
  reporterUserId: number | null;
  reporterLabel: string;
  isAnonymous: boolean;
  isPublic: boolean;
  category: string;
  title: string;
  description: string;
  reproductionSteps: string | null;
  mapLocation: string | null;
  errorSignature: string | null;
  evidenceUrls: string[];
  priority: string;
  status: string;
  assignedStaffId: number | null;
  assignedDeveloperId: number | null;
  duplicateOfIssueId: number | null;
  resolutionDeadline: string | null;
  githubIssueUrl: string | null;
  fixVerificationState: string;
  sourceChannel: string;
  isDemoData: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface IssueCommentItem {
  id: number;
  issueId: number;
  authorUserId: number | null;
  authorLabel: string;
  visibility: string;
  body: string;
  createdAt: string;
}

export interface IssueHistoryItem {
  id: number;
  issueId: number;
  actorLabel: string;
  fromStatus: string;
  toStatus: string;
  note: string | null;
  createdAt: string;
}

export interface FixVerificationItem {
  id: number;
  issueId: number;
  clusterId: number | null;
  verifierUserId?: number | null;
  verifierRole: string;
  verificationType: string;
  environment: string | null;
  notes: string | null;
  createdAt: string;
}

export interface ResourceBenchmarkItem {
  id: number;
  resourceId: number;
  releaseVersion: string;
  testedByUserId: number;
  framework: string;
  playerCount: number;
  clientIdleMs: string;
  clientActiveMs: string;
  serverTickMs: string;
  sqlQueriesPerMin: number;
  memoryKb: number;
  notes: string | null;
  createdAt: string;
}

export interface IssueVoteItem {
  id: number;
  issueId: number;
  userId: number;
  watchUpdates: boolean;
  createdAt: string;
}

export interface CommunityDiscordConfig {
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
}

export interface CommunityItem {
  id: number;
  name: string;
  slug: string;
  description: string | null;
  category: string;
  language: string;
  visibility: string;
  ownerId: number;
  rules: string[];
  channels: string[];
  onboardingConfig: {
    welcomeMessage: string;
    requireRules: boolean;
    collectLanguages: boolean;
    applicationUrl: string;
  };
  discordConfig?: CommunityDiscordConfig;
  memberCount: number;
  isDemoData: boolean;
}

export interface PostItem {
  id: number;
  authorId: number;
  communityId: number | null;
  channel: string | null;
  postType: string;
  title: string | null;
  content: string;
  mediaUrl: string | null;
  hashtags: string[];
  pollOptions: { id: string; label: string; votes: number }[];
  linkedEntityType: string | null;
  linkedEntityId: string | null;
  linkedEntityLabel: string | null;
  visibility: string;
  reactionCount: number;
  commentCount: number;
  repostCount: number;
  isDemoData: boolean;
  createdAt: string;
}

export interface PostCommentItem {
  id: number;
  postId: number;
  parentCommentId: number | null;
  authorId: number;
  content: string;
  createdAt: string;
}

export interface CampaignFeaturedMedia {
  provider: 'youtube' | 'twitch';
  mediaType: 'video' | 'stream' | 'clip';
  url: string;
  title: string;
  videoId?: string;
  thumbnailUrl?: string;
  linkedByUserId: number;
  linkedAt: string;
}

export interface CampaignItem {
  id: number;
  creatorId: number;
  title: string;
  slug: string;
  description: string;
  rules: string | null;
  startDate: string;
  endDate: string;
  participationRequirements: string | null;
  submissionRequirements: string | null;
  status: string;
  featuredMedia?: CampaignFeaturedMedia | null;
  visitCount: number;
  shareCount: number;
  isDemoData: boolean;
}

export interface CampaignSubmissionItem {
  id: number;
  campaignId: number;
  participantUserId: number | null;
  participantName: string;
  evidenceUrl: string;
  notes: string | null;
  score: number;
  status: string;
}

export interface AssetCompatibilitySpec {
  fivemFrameworks: string[];
  blenderMinVersion: string;
  fivemArtifact: string;
  engines: string[];
}

export interface AssetQaReport {
  qaSource: 'blender_bpy' | 'metadata_check' | 'none';
  passed: boolean;
  checkedAt: string | null;
  blenderVersion?: string;
  fileName?: string;
  errors: string[];
  warnings: string[];
  passedChecks: string[];
  fixes: string[];
  metrics?: Record<string, unknown>;
}

export interface AssetProjectItem {
  id: number;
  ownerId: number;
  organizationId?: number | null;
  name: string;
  slug?: string;
  description?: string;
  assetType: string;
  softwareUsed: string | null;
  currentVersion: string;
  fileSizeMb: number;
  polyCount: number;
  textureInfo: string | null;
  lodInfo: string | null;
  collisionInfo: string | null;
  officialLink: string | null;
  license?: string;
  compatibility?: AssetCompatibilitySpec;
  previewImages?: string[];
  visibility?: 'private' | 'public';
  reviewStatus?: 'draft' | 'in_review' | 'changes_requested' | 'approved' | 'published';
  publishedVersionId?: number | null;
  pricingModel?: 'free';
  qaSource?: 'none' | 'blender_bpy' | 'metadata_check';
  lastQaReport?: AssetQaReport | null;
  downloadCount?: number;
  qaChecklist: Record<string, string>;
  tasks: { id: string; title: string; done: boolean }[];
  status: string;
  isDemoData: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface AssetCollaboratorItem {
  id: number;
  assetProjectId: number;
  userId: number;
  role: 'viewer' | 'contributor' | 'reviewer' | 'admin';
  invitedByUserId: number | null;
  createdAt: string;
}

export interface AssetReviewItem {
  id: number;
  assetProjectId: number;
  versionId: number | null;
  authorId: number;
  decision: string;
  comment: string;
  qaSnapshot: Record<string, unknown>;
  createdAt: string;
}

export interface ResourceAssetLinkItem {
  id: number;
  resourceId: number;
  assetProjectId: number;
  assetVersionId: number | null;
  linkedByUserId: number;
  relationship: 'required_mlo' | 'prop_pack' | 'texture_pack' | 'vehicle_pack' | 'optional_addon';
  notes: string;
  createdAt: string;
}

export interface EventItem {
  id: number;
  communityId: number | null;
  creatorId: number;
  title: string;
  description: string | null;
  eventType: string;
  startsAt: string;
  locationOrLink: string | null;
  attendeeCount: number;
  isDemoData: boolean;
}

export interface IntegrationItem {
  id: number;
  userId: number;
  serverId: number | null;
  provider: string;
  status: string;
  providerAccountId: string | null;
  providerUsername: string | null;
  scopes: string[];
  config: Record<string, string>;
  lastSyncAt: string | null;
  lastError: string | null;
  dataDisclosure: string;
}

export interface ClipProjectItem {
  id: number;
  ownerId: number;
  title: string;
  sourceFilename: string;
  aspectRatio: string;
  startTime: string;
  endTime: string;
  subtitleLang: string;
  captions: { start: string; end: string; text: string }[];
  status: string;
  createdAt: string;
  updatedAt: string;
}

export interface TicketReplyItem {
  id: number;
  ticketId: number;
  authorId: number;
  authorLabel: string;
  body: string;
  isStaffNote: boolean;
  createdAt: string;
}

export interface CredentialItem {
  id: number;
  userId: number;
  issuedByName: string;
  title: string;
  credentialType: string;
  scope: string[];
  status: string;
  consentVisible: boolean;
  createdAt: string;
}

export interface TicketItem {
  id: number;
  communityId: number | null;
  serverId: number | null;
  resourceId?: number | null;
  requesterId: number;
  assignedToId?: number | null;
  category: string;
  priority: string;
  subject: string;
  description: string;
  status: string;
  staffNotes: string | null;
  createdAt: string;
}

export interface ManagedClientItem {
  id: number;
  ownerId: number;
  providerOrgId?: number | null;
  clientUserId?: number | null;
  clientName: string;
  serverId: number | null;
  planId?: number | null;
  planName: string;
  cpuAlloc: string;
  ramGbAlloc: number;
  storageGbAlloc: number;
  backupSchedule: string;
  agentWebhookUrl: string | null;
  lastOperation: string | null;
  healthStatus?: string;
  lastHealthAt?: string | null;
  lastBackupAt?: string | null;
  lastBackupStatus?: string;
  maintenanceBanner?: string;
  status: string;
}

export interface ManagedHostingPlanItem {
  id: number;
  providerOrgId: number | null;
  ownerId: number;
  name: string;
  tier: string;
  cpuSpec: string;
  ramGb: number;
  storageGb: number;
  backupFrequency: string;
  monthlyLabel: string;
  features: string[];
  isActive: boolean;
  createdAt: string;
}

export interface ManagedOperationLogItem {
  id: number;
  clientId: number;
  serverId: number | null;
  requestedByUserId: number | null;
  operation: string;
  deliveryId: string;
  executionState: 'queued_local' | 'accepted_dry_run' | 'executed' | 'failed' | string;
  executed: boolean;
  agentMode: string;
  output: string;
  errorMessage: string;
  artifacts: Record<string, unknown>[];
  durationMs: number | null;
  createdAt: string;
  completedAt: string | null;
}

export type IntegrationStatusState =
  | 'not_configured'
  | 'pending'
  | 'connected'
  | 'error'
  | 'disconnected';

export type IntegrationDetailedState =
  | 'Not Configured'
  | 'Configuration Incomplete'
  | 'Secret Configured'
  | 'Authorized'
  | 'Awaiting Authorization'
  | 'Connected and Verified'
  | 'Connection Failed'
  | 'Expired'
  | 'Revoked'
  | 'Temporarily Unavailable'
  | 'Unsupported';

export interface FivemServerKeySummary {
  id: number;
  serverId: number;
  keyPrefix: string;
  label: string;
  status: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

export interface FivemHeartbeatItem {
  id: number;
  serverId: number;
  resourceVersion: string;
  fxServerVersion: string;
  framework: string;
  playerCount: number;
  maxPlayers: number;
  uptimeSeconds: number;
  status: string;
  errorMessage: string | null;
  metadata?: Record<string, unknown>;
  receivedAt: string;
}

export interface ObsSceneItemSnapshot {
  sceneName: string;
  sceneItemId: number;
  sourceName: string;
  inputKind: string;
  enabled: boolean;
}

export interface ObsTelemetrySummary {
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
  sceneItems: ObsSceneItemSnapshot[];
  reportedAt: string | null;
}

export interface ObsControlPermissionsSummary {
  allowSceneSwitch: boolean;
  allowSourceToggle: boolean;
  allowBrowserRefresh: boolean;
  allowedScenes: string[];
  allowedSources: string[];
}

export interface ObsOverlaySettings {
  showChallengeAlerts: boolean;
  showLeaderboard: boolean;
  showSubmissionFeed: boolean;
  campaignSlug: string | null;
  accentColor: string;
}

export interface ObsConnectionSummary {
  id: number;
  userId: number;
  deviceId: string;
  deviceName: string;
  platform: string;
  bridgeVersion: string;
  overlayToken: string;
  obsConnected: boolean;
  obsWebsocketVersion: string;
  currentScene: string;
  scenes: string[];
  isStreaming: boolean;
  isRecording: boolean;
  overlaySettings: ObsOverlaySettings;
  telemetry?: ObsTelemetrySummary;
  controlPermissions?: ObsControlPermissionsSummary;
  tokenRevokedAt?: string | null;
  activePresetId?: number | null;
  status: string;
  lastHeartbeatAt: string | null;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ObsOverlayPresetSummary {
  id: number;
  userId: number;
  connectionId: number | null;
  name: string;
  slug: string;
  presetToken: string;
  overlayUrl?: string;
  isActive: boolean;
  isRevoked: boolean;
  canvasWidth: number;
  canvasHeight: number;
  themeMode: 'dark' | 'transparent' | 'glass' | string;
  accentColor: string;
  fontFamily: string;
  elements: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface ObsControlCommandSummary {
  id: number;
  connectionId: number;
  userId: number;
  commandType: string;
  payload: Record<string, unknown>;
  status: string;
  resultMessage: string;
  createdAt: string;
  executedAt: string | null;
}

export interface ObsStreamSessionSummary {
  id: number;
  connectionId: number;
  userId: number;
  campaignId: number | null;
  startedAt: string;
  endedAt: string | null;
  durationSec: number;
  avgFps: string;
  peakDroppedFrames: number;
  avgBitrateKbps: number;
  peakCpuUsage: string;
  scenesUsed: string[];
  overlayViewsCount: number;
  campaignJoinsDuringStream: number;
  submissionsDuringStream: number;
  status: string;
  updatedAt: string;
}

export interface ObsCreatorAlertSummary {
  id: number;
  creatorUserId: number;
  eventType: string;
  title: string;
  message: string;
  actorName: string;
  metadata: Record<string, unknown>;
  triggeredAt: string;
}

export interface ObsPairingSessionSummary {
  id: number;
  pairingCode: string;
  deviceName: string;
  status: string;
  expiresAt: string;
  claimedAt: string | null;
  createdAt: string;
}

export interface BlenderSessionSummary {
  id: number;
  userId: number;
  blenderVersion: string;
  machineLabel: string;
  scopes: string[];
  status: string;
  expiresAt: string;
  lastSeenAt: string | null;
  createdAt: string;
}

export interface BlenderAssetVersionItem {
  id: number;
  assetProjectId: number;
  uploadedByUserId: number;
  version: string;
  releaseNotes: string;
  fileName: string;
  fileSizeBytes: number;
  sha256: string;
  mimeType: string;
  qaSummary: Record<string, unknown>;
  visibility: 'private' | 'public';
  publishApproved: boolean;
  isCurrent?: boolean;
  restoredFromVersionId?: number | null;
  reviewStatus?: 'draft' | 'in_review' | 'changes_requested' | 'approved' | 'rejected';
  reviewedByUserId?: number | null;
  reviewedAt?: string | null;
  reviewNote?: string;
  source: string;
  downloadCount: number;
  createdAt: string;
}

export interface YoutubeConnectionSummary {
  id: number;
  userId: number;
  channelId: string;
  channelTitle: string;
  channelCustomUrl: string | null;
  thumbnailUrl: string | null;
  subscriberCount: number;
  videoCount: number;
  uploadsPlaylistId: string | null;
  grantedScopes: string[];
  status: string;
  lastSyncAt: string | null;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface YoutubeTranscriptCue {
  index: number;
  startSec: number;
  endSec: number;
  timecode: string;
  text: string;
}

export interface YoutubeTranscriptItem {
  id: number;
  userId: number;
  videoId: string;
  videoTitle: string;
  channelTitle: string;
  sourceFormat: string;
  language: string;
  cues: YoutubeTranscriptCue[];
  createdAt: string;
}

export interface IntegrationEntityHealthItem {
  connectionId?: number;
  entityType: 'server' | 'device' | 'channel' | 'webhook' | 'session' | 'guild' | 'repo' | 'subscription';
  entityId: string | number;
  label: string;
  state: IntegrationStatusState;
  detailedState?: IntegrationDetailedState;
  statusReason: string;
  lastSeenAt?: string | null;
  verifiedAt?: string | null;
  canTest?: boolean;
  canDisconnect?: boolean;
  testEndpoint?: string;
  permissions?: string[];
  metadata?: Record<string, string | number | boolean | null>;
}

export interface CentralIntegrationHealthItem {
  key:
    | 'discord_oauth'
    | 'discord_bot'
    | 'discord_webhook'
    | 'github_oauth'
    | 'github_app'
    | 'twitch_oauth'
    | 'twitch_eventsub'
    | 'fivem_resource'
    | 'obs_bridge'
    | 'blender_connect'
    | 'youtube_oauth';
  name: string;
  category: 'Identity & Automation' | 'FiveM' | 'Creator' | '3D Studio';
  state: IntegrationStatusState;
  connectedAccount: string | null;
  lastSuccessfulAt: string | null;
  errorDetails: string | null;
  scopes: string[];
  privacyNote: string;
  canTest: boolean;
  canDisconnect: boolean;
  canRotateCredentials: boolean;
  envConfigured: boolean;
  missingEnvVars: string[];
  detailedState?: IntegrationDetailedState;
  statusReason?: string;
  /** Discloses whether this connection is stored at the user account level, per entity (server/org), or hybrid. */
  scopeLevel?: 'account' | 'entity' | 'hybrid';
  scopeDisclosure?: string;
  connectionId?: number;
  entityType?: string;
  entityId?: string | number;
  testEndpoint?: string;
  verifiedAt?: string | null;
  lastSeenAt?: string | null;
  entities?: IntegrationEntityHealthItem[];
}

export interface BootstrapPayload {
  currentUser: PlatformUser | null;
  users: PlatformUser[];
  organizations: OrganizationItem[];
  servers: ServerItem[];
  resources: ResourceItem[];
  releases: ReleaseItem[];
  compatibilityTests: CompatibilityTestItem[];
  serverResources: ServerResourceItem[];
  clusters: IncidentClusterItem[];
  issues: IssueItem[];
  issueComments: IssueCommentItem[];
  issueHistory: IssueHistoryItem[];
  fixVerifications: FixVerificationItem[];
  communities: CommunityItem[];
  posts: PostItem[];
  postComments: PostCommentItem[];
  campaigns: CampaignItem[];
  campaignSubmissions: CampaignSubmissionItem[];
  assetProjects: AssetProjectItem[];
  events: EventItem[];
  integrations: IntegrationItem[];
  credentials: CredentialItem[];
  managedClients: ManagedClientItem[];
  managedHostingPlans?: ManagedHostingPlanItem[];
  managedOperations?: ManagedOperationLogItem[];
  follows: { id: number; targetType: string; targetId: number }[];
  friendships: { id: number; requesterId: number; addresseeId: number; status: string }[];
  notifications: { id: number; type: string; title: string; body: string; linkPath: string; isRead: boolean; createdAt: string }[];
  communityMemberships: { id: number; communityId: number; role: string; status: string }[];
  communityMembers?: { id: number; communityId: number; userId: number; role: string; status: string; joinedAt: string }[];
  tickets: TicketItem[];
  ticketReplies: TicketReplyItem[];
  clipProjects: ClipProjectItem[];
  userReactions: { id: number; postId: number; type: string }[];
  moderationReports: { id: number; communityId: number | null; targetType: string; targetId: string; reason: string; details: string | null; status: string; resolutionNote: string | null; createdAt: string }[];
  organizationMembers: { id: number; organizationId: number; userId: number; role: string; permissions?: string[] }[];
  auditLogs: { id: number; action: string; targetType: string; entityId?: string; targetId: string; createdAt: string }[];
  recentEvents: { id: number; eventType: string; entityType: string; entityId: string; createdAt: string }[];
  resourceBenchmarks: ResourceBenchmarkItem[];
  issueVotes: IssueVoteItem[];
  issueWatchers?: { id: number; issueId: number; userId: number; createdAt: string }[];
  fivemServerKeys?: FivemServerKeySummary[];
  fivemHeartbeats?: FivemHeartbeatItem[];
  obsConnections?: ObsConnectionSummary[];
  obsPairingSessions?: ObsPairingSessionSummary[];
  obsOverlayPresets?: ObsOverlayPresetSummary[];
  obsControlCommands?: ObsControlCommandSummary[];
  obsStreamSessions?: ObsStreamSessionSummary[];
  obsCreatorAlerts?: ObsCreatorAlertSummary[];
  blenderSessions?: BlenderSessionSummary[];
  blenderAssetVersions?: BlenderAssetVersionItem[];
  assetCollaborators?: AssetCollaboratorItem[];
  assetReviews?: AssetReviewItem[];
  resourceAssetLinks?: ResourceAssetLinkItem[];
  youtubeConnections?: YoutubeConnectionSummary[];
  youtubeTranscripts?: YoutubeTranscriptItem[];
  integrationHealth?: CentralIntegrationHealthItem[];
  foundingMembers?: FoundingMemberItem[];
  userEventRsvps?: number[];
  publicOAuthBadges?: Record<
    number,
    { provider: string; username: string; profileUrl?: string; isLive?: boolean; label?: string }[]
  >;
  metrics?: {
    totalServers: number;
    totalResources: number;
    totalIssues: number;
    openIssuesCount: number;
    resolvedIssuesCount: number;
    totalCommunities: number;
  };
  isDemoWorkspace?: boolean;
  setupRequired?: boolean;
  setupReason?: 'database_unconfigured' | 'schema_missing' | 'database_unreachable';
  setupHint?: string | null;
  setupErrorCode?: string | null;
  missingEnvVars?: string[];
}

export const ALL_PLATFORM_ROLES = [
  'Player',
  'Creator',
  'Streamer',
  'Community Owner',
  'Community Moderator',
  'Server Owner',
  'Server Administrator',
  'Server Staff',
  'Developer',
  'Developer Team Member',
  '3D Artist',
  'Asset Team Member',
  'Managed Provider',
  'Provider Support Agent',
  'SIDEQUEST Moderator',
  'SIDEQUEST Administrator',
  'Enterprise Organization Owner',
] as const;

export const ORG_TEAM_ROLES = [
  'Server Owner',
  'Server Administrator',
  'Server Staff',
  'Developer',
  'Developer Team Member',
  'Asset Team Member',
  'Provider Support Agent',
  'Enterprise Organization Owner',
] as const;
