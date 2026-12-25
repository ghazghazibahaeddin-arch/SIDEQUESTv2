import type { BillingWorkspaceScope, PlanId } from './billing/catalog.ts';
import type { NavSection, WorkspaceId } from '../types/platform.ts';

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
    integrationKeys: ['fivem_resource', 'discord_oauth', 'discord_webhook'],
    integrationLabelsEn: ['FiveM Resource', 'Discord Server', 'Discord Alerts'],
    integrationLabelsAr: ['إضافة FiveM', 'سيرفر Discord', 'تنبيهات Discord'],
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
    integrationKeys: ['github_oauth', 'discord_webhook'],
    integrationLabelsEn: ['GitHub Account', 'Release Alerts'],
    integrationLabelsAr: ['حساب GitHub', 'تنبيهات الإصدارات'],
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
    integrationKeys: ['discord_oauth', 'discord_webhook'],
    integrationLabelsEn: ['Discord Guild', 'Discord Announcements'],
    integrationLabelsAr: ['سيرفر Discord', 'إعلانات Discord'],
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
    integrationKeys: ['blender_connect', 'github_oauth'],
    integrationLabelsEn: ['Blender Add-on', 'GitHub (optional)'],
    integrationLabelsAr: ['إضافة Blender', 'GitHub (اختياري)'],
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

export function getWorkspaceDisplayName(ws: WorkspaceId, locale: 'en' | 'ar'): string {
  const def = getWorkspaceDef(ws);
  return locale === 'ar' ? def.labelAr : def.labelEn;
}
