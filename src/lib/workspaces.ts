import type { BillingWorkspaceScope, PlanId } from './billing/catalog.ts';
import type {
  NavSection,
  OrganizationType,
  TenantContext,
  TenantOption,
  TenantType,
  WorkspaceId,
} from '../types/platform.ts';

export type { OrganizationType, TenantContext, TenantOption, TenantType };

export const ALLOWED_ORGANIZATION_TYPES: ReadonlyArray<OrganizationType> = [
  'server_network',
  'dev_studio',
  'asset_studio',
  'creator_team',
  'managed_provider',
  'community_org',
] as const;

export const ORGANIZATION_OWNER_ROLE_MAP: Readonly<Record<OrganizationType, string>> = {
  server_network: 'Server Owner',
  dev_studio: 'Developer',
  asset_studio: '3D Artist',
  creator_team: 'Creator',
  managed_provider: 'Managed Provider',
  community_org: 'Community Owner',
};

export function isValidOrganizationType(value: unknown): value is OrganizationType {
  return (
    typeof value === 'string' &&
    (ALLOWED_ORGANIZATION_TYPES as ReadonlyArray<string>).includes(value)
  );
}

export function getOrganizationOwnerRole(orgType: string | null | undefined): string {
  if (isValidOrganizationType(orgType)) {
    return ORGANIZATION_OWNER_ROLE_MAP[orgType];
  }
  return 'Server Owner';
}

export interface WorkspaceDefinition {
  id: WorkspaceId;
  labelEn: string;
  labelAr: string;
  shortDescEn: string;
  shortDescAr: string;
  userTypesEn: string;
  userTypesAr: string;
  billingScope: BillingWorkspaceScope;
  primaryPlanId: PlanId;
  /** Catalog reference label (NOT the caller's live subscribed plan). */
  planLabelEn: string;
  planLabelAr: string;
  /** Integration keys from `/api/integrations/status` belonging exclusively to this workspace context. */
  integrationKeys: string[];
  integrationLabelsEn: string[];
  integrationLabelsAr: string[];
  defaultNav: NavSection;
  defaultSubTab?: string;
  primaryNav: NavSection[];
}

/**
 * Single authoritative registry mapping every user category (including regular Players)
 * to its own dedicated workspace, allowed integrations, navigation, and billing plan.
 * A single user wearing multiple hats (e.g. FiveM Server Owner + YouTube Creator)
 * keeps them in separate workspaces and switches cleanly between them.
 */
export const WORKSPACE_REGISTRY: ReadonlyArray<WorkspaceDefinition> = [
  {
    id: 'player',
    labelEn: 'Player Network',
    labelAr: 'شبكة اللاعبين',
    shortDescEn: 'Regular play, Player Pass, Discover, Social & bug reporting.',
    shortDescAr: 'اللعب العادي، بطاقة اللاعب، الاستكشاف، التواصل وبلاغات المشاكل.',
    userTypesEn: 'Player',
    userTypesAr: 'لاعب عادي',
    billingScope: 'personal',
    primaryPlanId: 'player_plus',
    planLabelEn: 'Free · Player Plus $2.99/mo',
    planLabelAr: 'مجاني · Player Plus بسعر $2.99/شهر',
    integrationKeys: ['discord_oauth'],
    integrationLabelsEn: ['Discord Account (optional)'],
    integrationLabelsAr: ['حساب Discord (اختياري)'],
    defaultNav: 'home',
    primaryNav: ['home', 'social', 'discover', 'fixloop', 'communities', 'messages', 'notifications', 'profile', 'settings'],
  },
  {
    id: 'server_os',
    labelEn: 'Server OS (FiveM)',
    labelAr: 'إدارة السيرفرات (FiveM)',
    shortDescEn: 'FiveM servers, /sqreport, server keys, stack & team seats.',
    shortDescAr: 'سيرفرات FiveM، أمر /sqreport، مفاتيح السيرفر والفريق.',
    userTypesEn: 'Server Owner, Server Admin, Server Staff',
    userTypesAr: 'مالك السيرفر، مشرف السيرفر، طاقم السيرفر',
    billingScope: 'server',
    primaryPlanId: 'server',
    planLabelEn: 'Free · Server $29/mo',
    planLabelAr: 'مجاني · Server بسعر $29/شهر',
    integrationKeys: ['fivem_resource', 'discord_oauth', 'discord_bot', 'discord_webhook'],
    integrationLabelsEn: ['FiveM Resource', 'Discord Account', 'Discord Guild Bot', 'Discord Alerts'],
    integrationLabelsAr: ['إضافة FiveM', 'حساب Discord', 'بوت سيرفر Discord', 'تنبيهات Discord'],
    defaultNav: 'servers',
    primaryNav: ['home', 'servers', 'fixloop', 'discover', 'communities', 'messages', 'notifications', 'settings'],
  },
  {
    id: 'creator_hub',
    labelEn: 'Creator Hub',
    labelAr: 'مركز صنّاع المحتوى',
    shortDescEn: 'YouTube, Twitch, OBS live scenes, Clip Studio & campaigns.',
    shortDescAr: 'يوتيوب، تويتش، OBS، استوديو المقاطع والحملات.',
    userTypesEn: 'Creator, Streamer',
    userTypesAr: 'صانع محتوى، ستريمر',
    billingScope: 'personal',
    primaryPlanId: 'creator',
    planLabelEn: 'Free · Creator $9/mo',
    planLabelAr: 'مجاني · Creator بسعر $9/شهر',
    integrationKeys: ['youtube_oauth', 'twitch_oauth', 'obs_bridge', 'discord_webhook'],
    integrationLabelsEn: ['YouTube Channel', 'Twitch Channel', 'OBS Bridge', 'Discord Go-Live'],
    integrationLabelsAr: ['قناة يوتيوب', 'قناة Twitch', 'ربط OBS', 'إعلان Discord'],
    defaultNav: 'creators',
    primaryNav: ['home', 'creators', 'social', 'discover', 'messages', 'notifications', 'profile', 'settings'],
  },
  {
    id: 'developer_workbench',
    labelEn: 'Developer Workbench',
    labelAr: 'ورشة المطورين',
    shortDescEn: 'GitHub repos, script releases, SemVer & FIXLOOP triage.',
    shortDescAr: 'مستودعات GitHub، إصدارات السكربتات ومعالجة FIXLOOP.',
    userTypesEn: 'Developer, Developer Team Member',
    userTypesAr: 'مطور، عضو فريق تطوير',
    billingScope: 'organization',
    primaryPlanId: 'developer',
    planLabelEn: 'Free · Developer $19/mo',
    planLabelAr: 'مجاني · Developer بسعر $19/شهر',
    integrationKeys: ['github_oauth', 'github_app', 'discord_webhook'],
    integrationLabelsEn: ['GitHub Account', 'GitHub App (Repos)', 'Release Alerts'],
    integrationLabelsAr: ['حساب GitHub', 'تطبيق GitHub (المستودعات)', 'تنبيهات الإصدارات'],
    defaultNav: 'developers',
    primaryNav: ['home', 'developers', 'fixloop', 'discover', 'messages', 'notifications', 'profile', 'settings'],
  },
  {
    id: 'community_os',
    labelEn: 'Community OS',
    labelAr: 'إدارة المجتمعات',
    shortDescEn: 'Channels, events, tickets, applications & Discord sync.',
    shortDescAr: 'القنوات، الفعاليات، التذاكر وربط مجتمع Discord.',
    userTypesEn: 'Community Owner, Community Moderator',
    userTypesAr: 'مالك المجتمع، مشرف المجتمع',
    billingScope: 'community',
    primaryPlanId: 'community',
    planLabelEn: 'Free · Community $15/mo',
    planLabelAr: 'مجاني · Community بسعر $15/شهر',
    integrationKeys: ['discord_oauth', 'discord_bot', 'discord_webhook'],
    integrationLabelsEn: ['Discord Account', 'Discord Guild Bot', 'Discord Announcements'],
    integrationLabelsAr: ['حساب Discord', 'بوت سيرفر Discord', 'إعلانات Discord'],
    defaultNav: 'communities',
    primaryNav: ['home', 'communities', 'social', 'messages', 'notifications', 'profile', 'settings'],
  },
  {
    id: 'asset_studio',
    labelEn: '3D Asset Studio',
    labelAr: 'استوديو التصميم 3D',
    shortDescEn: 'Blender add-on, MLO/EUP/Vehicle QA & private asset review.',
    shortDescAr: 'إضافة Blender، فحص الموديلات والمشاريع الخاصة.',
    userTypesEn: '3D Artist, Asset Team Member',
    userTypesAr: 'مصمم 3D، عضو فريق تصميم',
    billingScope: 'organization',
    primaryPlanId: 'developer',
    planLabelEn: 'Free · Developer $19/mo',
    planLabelAr: 'مجاني · Developer بسعر $19/شهر',
    integrationKeys: ['blender_connect', 'github_oauth', 'github_app'],
    integrationLabelsEn: ['Blender Add-on', 'GitHub Account (optional)', 'GitHub App (optional)'],
    integrationLabelsAr: ['إضافة Blender', 'حساب GitHub (اختياري)', 'تطبيق GitHub (اختياري)'],
    defaultNav: 'workspace',
    defaultSubTab: 'assets',
    primaryNav: ['home', 'workspace', 'developers', 'discover', 'messages', 'notifications', 'profile', 'settings'],
  },
  {
    id: 'managed_ops',
    labelEn: 'Managed Ops & Business',
    labelAr: 'الاستضافة المُدارة والأعمال',
    shortDescEn: 'Multi-server operations, managed agent & support teams.',
    shortDescAr: 'إدارة عدة سيرفرات، الوكيل المُدار وفرق الدعم.',
    userTypesEn: 'Managed Provider, Support Agent, Enterprise Owner',
    userTypesAr: 'مزوّد استضافة مُدارة، دعم فني، مالك مؤسسة',
    billingScope: 'organization',
    primaryPlanId: 'business',
    planLabelEn: 'Free · Business $99/mo',
    planLabelAr: 'مجاني · Business بسعر $99/شهر',
    integrationKeys: ['fivem_resource', 'discord_webhook'],
    integrationLabelsEn: ['Managed FiveM Fleet', 'Ops Alerts'],
    integrationLabelsAr: ['سيرفرات FiveM المُدارة', 'تنبيهات العمليات'],
    defaultNav: 'workspace',
    defaultSubTab: 'managed',
    primaryNav: ['home', 'workspace', 'servers', 'fixloop', 'messages', 'notifications', 'settings'],
  },
  {
    id: 'admin',
    labelEn: 'Network Admin',
    labelAr: 'إدارة المنصة',
    shortDescEn: 'Platform moderation, verification queues & billing audit.',
    shortDescAr: 'الإشراف العام، مراجعة التوثيق وتدقيق المنصة.',
    userTypesEn: 'Platform Moderator, Platform Administrator',
    userTypesAr: 'مشرف المنصة، مدير المنصة',
    billingScope: 'personal',
    primaryPlanId: 'free',
    planLabelEn: 'Staff Access',
    planLabelAr: 'صلاحية طاقم المنصة',
    integrationKeys: ['discord_oauth', 'github_oauth', 'youtube_oauth', 'twitch_oauth', 'fivem_resource', 'obs_bridge', 'blender_connect', 'discord_webhook'],
    integrationLabelsEn: ['All Platform Connections'],
    integrationLabelsAr: ['كافة الاتصالات'],
    defaultNav: 'workspace',
    defaultSubTab: 'admin',
    primaryNav: ['home', 'workspace', 'fixloop', 'servers', 'developers', 'communities', 'notifications', 'settings'],
  },
];

export const WORKSPACE_BY_ID: Record<WorkspaceId, WorkspaceDefinition> = Object.fromEntries(
  WORKSPACE_REGISTRY.map((w) => [w.id, w])
) as Record<WorkspaceId, WorkspaceDefinition>;

export function getWorkspaceDef(ws: WorkspaceId | string | null | undefined): WorkspaceDefinition {
  if (ws && ws in WORKSPACE_BY_ID) {
    return WORKSPACE_BY_ID[ws as WorkspaceId];
  }
  return WORKSPACE_BY_ID.player;
}

export function getVisibleWorkspacesForRoles(roles: string[] | null | undefined): WorkspaceDefinition[] {
  const isStaff = Boolean(
    roles?.some((r) => r === 'SIDEQUEST Moderator' || r === 'SIDEQUEST Administrator')
  );
  return WORKSPACE_REGISTRY.filter((w) => w.id !== 'admin' || isStaff);
}

export const WORKSPACE_REQUIRED_ROLES: Readonly<Record<WorkspaceId, ReadonlyArray<string>>> = {
  player: [],
  server_os: ['Server Owner', 'Server Admin', 'Server Staff'],
  creator_hub: ['Creator', 'Streamer'],
  developer_workbench: ['Developer', 'Developer Team Member'],
  community_os: ['Community Owner', 'Community Moderator'],
  asset_studio: ['3D Artist', 'Asset Team Member'],
  managed_ops: ['Managed Provider', 'Support Agent', 'Enterprise Owner'],
  admin: ['SIDEQUEST Moderator', 'SIDEQUEST Administrator'],
};

export interface WorkspaceEligibility {
  eligible: boolean;
  accessState: 'active' | 'preview_only' | 'restricted';
  requiredRoles: ReadonlyArray<string>;
  reasonEn: string | null;
  reasonAr: string | null;
}

/**
 * Evaluates whether the caller holds a role granting full entry into a workspace mode
 * versus viewing it as preview-only (non-admin modes) or restricted (admin mode).
 * Server-side API routes remain the authoritative permission boundary.
 */
export function getWorkspaceEligibility(
  wsId: WorkspaceId,
  roles: string[] | null | undefined,
  options?: { isSignedIn?: boolean }
): WorkspaceEligibility {
  const normalizedRoles = Array.isArray(roles) ? roles : [];
  const isStaff = normalizedRoles.some(
    (r) => r === 'SIDEQUEST Moderator' || r === 'SIDEQUEST Administrator'
  );
  const requiredRoles = WORKSPACE_REQUIRED_ROLES[wsId] ?? [];

  if (wsId === 'admin') {
    if (isStaff) {
      return { eligible: true, accessState: 'active', requiredRoles, reasonEn: null, reasonAr: null };
    }
    return {
      eligible: false,
      accessState: 'restricted',
      requiredRoles,
      reasonEn: 'Staff role required (Moderator or Administrator).',
      reasonAr: 'يتطلب صلاحية طاقم المنصة (مشرف أو مدير).',
    };
  }

  if (wsId === 'player' || isStaff) {
    return { eligible: true, accessState: 'active', requiredRoles, reasonEn: null, reasonAr: null };
  }

  const hasMatchingRole = requiredRoles.some((role) => normalizedRoles.includes(role));
  if (hasMatchingRole) {
    return { eligible: true, accessState: 'active', requiredRoles, reasonEn: null, reasonAr: null };
  }

  const roleList = requiredRoles.slice(0, 2).join(' / ');
  const signedIn = options?.isSignedIn ?? normalizedRoles.length > 0;
  return {
    eligible: false,
    accessState: 'preview_only',
    requiredRoles,
    reasonEn: signedIn
      ? `Preview only — requires ${roleList} role or owned entity.`
      : `Preview only — sign in with ${roleList} access to manage.`,
    reasonAr: signedIn
      ? `معاينة فقط — يتطلب دور ${roleList} أو كياناً مملوكاً.`
      : `معاينة فقط — سجّل الدخول بصلاحية ${roleList} للإدارة.`,
  };
}

export function getWorkspacesWithEligibility(
  roles: string[] | null | undefined,
  options?: { isSignedIn?: boolean }
): Array<{ definition: WorkspaceDefinition; eligibility: WorkspaceEligibility }> {
  return getVisibleWorkspacesForRoles(roles).map((definition) => ({
    definition,
    eligibility: getWorkspaceEligibility(definition.id, roles, options),
  }));
}

export function getWorkspaceDisplayName(ws: WorkspaceId, locale: 'en' | 'ar'): string {
  const def = getWorkspaceDef(ws);
  return locale === 'ar' ? def.labelAr : def.labelEn;
}

export const VALID_TENANT_TYPES: ReadonlyArray<TenantType> = [
  'personal',
  'organization',
  'server',
  'community',
] as const;

export function isValidTenantType(value: unknown): value is TenantType {
  return typeof value === 'string' && (VALID_TENANT_TYPES as ReadonlyArray<string>).includes(value);
}

/**
 * Parses an explicit tenant context from URLSearchParams (`tenantType`/`tenantId`,
 * with backwards-compatible fallback to `workspaceType`/`workspaceId`).
 * Never auto-selects an arbitrary organization/server/community when ID is missing.
 */
export function parseTenantContextFromParams(params: URLSearchParams): TenantContext | null {
  const rawType = (params.get('tenantType') || params.get('workspaceType') || '').trim().toLowerCase();
  if (!isValidTenantType(rawType)) return null;
  if (rawType === 'personal') {
    const rawId = Number(params.get('tenantId') || params.get('workspaceId') || '');
    return { type: 'personal', id: Number.isInteger(rawId) && rawId > 0 ? rawId : null };
  }
  const rawId = Number(params.get('tenantId') || params.get('workspaceId') || '');
  const id = Number.isInteger(rawId) && rawId > 0 ? rawId : null;
  return { type: rawType, id };
}

/**
 * Resolves a tenant selection against a user's verified tenant list WITHOUT ever picking the first
 * entity automatically when multiple entities match a non-personal scope.
 */
export function resolveExplicitTenantSelection<
  T extends { workspaceType: TenantType; workspaceId: number }
>(
  tenants: ReadonlyArray<T>,
  requestedScope: TenantType,
  requestedId: number | null
): {
  status: 'resolved' | 'selection_required' | 'not_found';
  tenant: T | null;
  options: T[];
} {
  const matching = tenants.filter((t) => t.workspaceType === requestedScope);
  if (requestedScope === 'personal') {
    const personal = matching[0] ?? null;
    return personal
      ? { status: 'resolved', tenant: personal, options: matching }
      : { status: 'not_found', tenant: null, options: [] };
  }

  if (requestedId && requestedId > 0) {
    const exact = matching.find((t) => t.workspaceId === requestedId) ?? null;
    return exact
      ? { status: 'resolved', tenant: exact, options: matching }
      : { status: 'not_found', tenant: null, options: matching };
  }

  if (matching.length === 1) {
    return { status: 'resolved', tenant: matching[0], options: matching };
  }
  if (matching.length > 1) {
    return { status: 'selection_required', tenant: null, options: matching };
  }
  return { status: 'not_found', tenant: null, options: [] };
}

/**
 * Builds a `/billing` href carrying BOTH `workspace` (UX mode) AND explicit `tenantType`/`tenantId`
 * (when a specific tenant entity is selected) so Billing never guesses the tenant.
 */
export function buildBillingHref(
  workspaceMode: WorkspaceId,
  tenantContext?: TenantContext | null
): string {
  const params = new URLSearchParams();
  params.set('workspace', workspaceMode);
  if (tenantContext) {
    params.set('tenantType', tenantContext.type);
    if (tenantContext.type !== 'personal' && tenantContext.id && tenantContext.id > 0) {
      params.set('tenantId', String(tenantContext.id));
    }
  }
  return `/billing?${params.toString()}`;
}

