import { db } from '@/src/db/index.ts';
import {
  assetCollaborators,
  assetProjects,
  communities,
  communityMembers,
  managedClients,
  organizationMembers,
  organizations,
  resources,
  servers,
} from '@/src/db/schema.ts';
import { and, eq, inArray, or } from 'drizzle-orm';

export const ASSET_COLLABORATOR_ROLES = ['viewer', 'contributor', 'reviewer', 'admin'] as const;
export type AssetCollaboratorRole = (typeof ASSET_COLLABORATOR_ROLES)[number];
export type AssetEffectiveRole = 'owner' | AssetCollaboratorRole | 'platform_staff' | null;

export const FIXLOOP_STATUSES = [
  'New',
  'Triaged',
  'Confirmed',
  'Investigating',
  'Assigned to Developer',
  'Workaround Published',
  'Fix Released',
  'Awaiting Verification',
  'Resolved',
  'Reopened',
  'Duplicate',
  "Won't Fix",
] as const;

export const FIXLOOP_PRIORITIES = ['low', 'medium', 'high', 'critical'] as const;

export const FIX_VERIFICATION_TYPES = [
  'developer_says_fixed',
  'fix_released',
  'server_tested',
  'player_confirmed',
  'independently_validated',
  'inconclusive',
] as const;

import { ALL_PLATFORM_ROLES, ORG_TEAM_ROLES } from '@/src/types/platform.ts';
export { ORG_TEAM_ROLES };

/** Strictly SIDEQUEST Administrator ONLY (never Moderator or Enterprise Owner). */
export function isPlatformAdmin(roles?: string[] | null): boolean {
  return Array.isArray(roles) && roles.includes('SIDEQUEST Administrator');
}

/** Platform-level moderation staff (Moderator or Administrator). */
export function isModeratorRole(roles?: string[] | null): boolean {
  return (
    Array.isArray(roles) &&
    roles.some((r) => r === 'SIDEQUEST Moderator' || r === 'SIDEQUEST Administrator')
  );
}

/** Moderator WITHOUT Administrator privileges. */
export function isPlatformModeratorOnly(roles?: string[] | null): boolean {
  return (
    Array.isArray(roles) &&
    roles.includes('SIDEQUEST Moderator') &&
    !roles.includes('SIDEQUEST Administrator')
  );
}

export function validateAdminRoleUpdate(input: {
  actorId: number;
  actorRoles: string[];
  targetUserId: number;
  targetCurrentRoles: string[];
  nextRoles: unknown;
}): { ok: true; roles: string[] } | { ok: false; status: 400 | 403; error: string } {
  if (!isPlatformAdmin(input.actorRoles)) {
    return {
      ok: false,
      status: 403,
      error: 'Only a SIDEQUEST Administrator can assign or revoke platform roles.',
    };
  }
  if (!Array.isArray(input.nextRoles) || input.nextRoles.length === 0) {
    return { ok: false, status: 400, error: 'At least one valid role is required.' };
  }
  const allowedSet = new Set<string>(ALL_PLATFORM_ROLES as readonly string[]);
  const uniqueClean: string[] = [];
  for (const r of input.nextRoles) {
    const roleStr = String(r || '').trim();
    if (!allowedSet.has(roleStr)) {
      return { ok: false, status: 400, error: `Unknown role: ${roleStr}` };
    }
    if (!uniqueClean.includes(roleStr)) uniqueClean.push(roleStr);
  }
  // Prevent self-demotion from Administrator (avoid accidental lockout) and prevent non-admin self-escalation
  if (input.actorId === input.targetUserId) {
    const hadAdmin = input.targetCurrentRoles.includes('SIDEQUEST Administrator');
    const hasAdmin = uniqueClean.includes('SIDEQUEST Administrator');
    if (hadAdmin && !hasAdmin) {
      return {
        ok: false,
        status: 400,
        error: 'Administrators cannot remove their own SIDEQUEST Administrator role.',
      };
    }
    if (!hadAdmin && hasAdmin) {
      return {
        ok: false,
        status: 403,
        error: 'Self-elevation to SIDEQUEST Administrator is prohibited.',
      };
    }
  }
  return { ok: true, roles: uniqueClean };
}

export type OrgAction =
  | 'manage_org'
  | 'manage_servers'
  | 'manage_resources'
  | 'manage_assets'
  | 'manage_issues'
  | 'manage_team'
  | 'manage_clients'
  | 'manage_plans'
  | 'run_operations'
  | 'manage_communities'
  | 'view_secrets';

export interface OrgMembershipRecord {
  organizationId: number;
  role: string;
  permissions: string[];
  isOwner: boolean;
}

const READONLY_ORG_ROLES = new Set([
  'viewer',
  'readonly',
  'read_only',
  'guest',
  'member',
]);

const ORG_ADMIN_ROLES = new Set([
  'owner',
  'admin',
  'manager',
  'Enterprise Organization Owner',
]);

const ORG_ROLE_ACTIONS: Record<string, ReadonlySet<OrgAction>> = {
  owner: new Set<OrgAction>([
    'manage_org',
    'manage_servers',
    'manage_resources',
    'manage_assets',
    'manage_issues',
    'manage_team',
    'manage_clients',
    'manage_plans',
    'run_operations',
    'manage_communities',
    'view_secrets',
  ]),
  admin: new Set<OrgAction>([
    'manage_org',
    'manage_servers',
    'manage_resources',
    'manage_assets',
    'manage_issues',
    'manage_team',
    'manage_clients',
    'manage_plans',
    'run_operations',
    'manage_communities',
    'view_secrets',
  ]),
  manager: new Set<OrgAction>([
    'manage_servers',
    'manage_resources',
    'manage_assets',
    'manage_issues',
    'manage_team',
    'manage_clients',
    'manage_plans',
    'run_operations',
    'manage_communities',
  ]),
  'Enterprise Organization Owner': new Set<OrgAction>([
    'manage_org',
    'manage_servers',
    'manage_resources',
    'manage_assets',
    'manage_issues',
    'manage_team',
    'manage_clients',
    'manage_plans',
    'run_operations',
    'manage_communities',
    'view_secrets',
  ]),
  'Server Owner': new Set<OrgAction>([
    'manage_org',
    'manage_servers',
    'manage_issues',
    'manage_team',
    'view_secrets',
  ]),
  'Server Administrator': new Set<OrgAction>([
    'manage_servers',
    'manage_issues',
    'manage_team',
    'view_secrets',
  ]),
  'Server Staff': new Set<OrgAction>(['manage_issues']),
  Developer: new Set<OrgAction>(['manage_resources', 'manage_issues', 'manage_team', 'view_secrets']),
  'Developer Team Member': new Set<OrgAction>(['manage_resources', 'manage_issues']),
  '3D Artist': new Set<OrgAction>(['manage_assets', 'manage_issues', 'manage_team']),
  'Asset Team Member': new Set<OrgAction>(['manage_assets']),
  'Community Owner': new Set<OrgAction>(['manage_communities', 'manage_issues', 'manage_team']),
  'Community Moderator': new Set<OrgAction>(['manage_communities', 'manage_issues']),
  'Managed Provider': new Set<OrgAction>([
    'manage_org',
    'manage_clients',
    'manage_plans',
    'run_operations',
    'manage_team',
    'view_secrets',
  ]),
  'Provider Support Agent': new Set<OrgAction>(['run_operations', 'manage_issues']),
};

/**
 * Pure action-based organization RBAC check.
 * - Explicitly denies viewer/readonly/read_only/guest/member roles.
 * - Checks explicit `permissions` array on membership (e.g., `manage_servers`, `view_secrets`) first.
 * - Otherwise checks role-scoped action allowlist (`ORG_ROLE_ACTIONS`).
 * - When `action` is omitted, returns true only for roles that hold at least one mutating action.
 */
export function hasOrgPermission(
  role: string | null | undefined,
  permissions: string[] | null | undefined,
  action?: OrgAction
): boolean {
  const cleanRole = String(role || '').trim();
  const lower = cleanRole.toLowerCase();
  if (!cleanRole || READONLY_ORG_ROLES.has(lower)) {
    return false;
  }
  const perms = Array.isArray(permissions)
    ? new Set(permissions.map((p) => String(p || '').trim().toLowerCase()).filter(Boolean))
    : new Set<string>();

  if (perms.has('deny:*') || perms.has('!*')) {
    return false;
  }
  if (action && (perms.has(`deny:${action.toLowerCase()}`) || perms.has(`!${action.toLowerCase()}`))) {
    return false;
  }

  if (ORG_ADMIN_ROLES.has(cleanRole)) {
    return action === 'view_secrets' ? cleanRole !== 'manager' || perms.has('view_secrets') : true;
  }
  if (action) {
    if (perms.has(action.toLowerCase()) || perms.has('manage_org') || perms.has('*')) {
      return action === 'view_secrets' ? perms.has('view_secrets') || perms.has('manage_secrets') || perms.has('*') : true;
    }
    const allowed = ORG_ROLE_ACTIONS[cleanRole];
    return Boolean(allowed && allowed.has(action));
  }
  const allowed = ORG_ROLE_ACTIONS[cleanRole];
  return Boolean((allowed && allowed.size > 0) || perms.size > 0);
}

export async function getUserOrgMemberships(userId: number): Promise<OrgMembershipRecord[]> {
  const [ownedOrgs, memberRows] = await Promise.all([
    db.select({ id: organizations.id }).from(organizations).where(eq(organizations.ownerId, userId)),
    db
      .select({
        organizationId: organizationMembers.organizationId,
        role: organizationMembers.role,
        permissions: organizationMembers.permissions,
      })
      .from(organizationMembers)
      .where(eq(organizationMembers.userId, userId)),
  ]);
  const map = new Map<number, OrgMembershipRecord>();
  for (const o of ownedOrgs) {
    map.set(o.id, {
      organizationId: o.id,
      role: 'owner',
      permissions: ['*'],
      isOwner: true,
    });
  }
  for (const m of memberRows) {
    if (map.has(m.organizationId)) continue;
    map.set(m.organizationId, {
      organizationId: m.organizationId,
      role: String(m.role || '').trim(),
      permissions: Array.isArray(m.permissions) ? m.permissions : [],
      isOwner: false,
    });
  }
  return Array.from(map.values());
}

export async function getUserOrgIds(userId: number): Promise<Set<number>> {
  const memberships = await getUserOrgMemberships(userId);
  return new Set(memberships.map((m) => m.organizationId));
}

export async function canUserActInOrg(
  userId: number,
  organizationId: number,
  action?: OrgAction
): Promise<boolean> {
  const [org] = await db
    .select({ id: organizations.id, ownerId: organizations.ownerId })
    .from(organizations)
    .where(eq(organizations.id, organizationId))
    .limit(1);
  if (!org) return false;
  if (org.ownerId === userId) return true;
  const [mem] = await db
    .select({
      id: organizationMembers.id,
      role: organizationMembers.role,
      permissions: organizationMembers.permissions,
    })
    .from(organizationMembers)
    .where(and(eq(organizationMembers.organizationId, organizationId), eq(organizationMembers.userId, userId)))
    .limit(1);
  if (!mem) return false;
  return hasOrgPermission(mem.role, mem.permissions, action);
}

export async function canManageServerRow(
  userId: number,
  serverRow: { ownerId: number; organizationId: number | null }
): Promise<boolean> {
  if (serverRow.ownerId === userId) return true;
  if (serverRow.organizationId) {
    return canUserActInOrg(userId, serverRow.organizationId, 'manage_servers');
  }
  return false;
}

export async function canManageResourceRow(
  userId: number,
  resourceRow: { developerId: number; organizationId: number | null }
): Promise<boolean> {
  if (resourceRow.developerId === userId) return true;
  if (resourceRow.organizationId) {
    return canUserActInOrg(userId, resourceRow.organizationId, 'manage_resources');
  }
  return false;
}

export async function getAssetAccessRole(
  userId: number | null | undefined,
  assetRow: { id: number; ownerId: number; organizationId: number | null },
  userRoles?: string[] | null
): Promise<AssetEffectiveRole> {
  if (!userId) return null;
  if (assetRow.ownerId === userId) return 'owner';
  if (
    Array.isArray(userRoles) &&
    userRoles.some((r) => r === 'SIDEQUEST Moderator' || r === 'SIDEQUEST Administrator')
  ) {
    return 'platform_staff';
  }
  const [collab] = await db
    .select({ role: assetCollaborators.role })
    .from(assetCollaborators)
    .where(and(eq(assetCollaborators.assetProjectId, assetRow.id), eq(assetCollaborators.userId, userId)))
    .limit(1);
  if (collab && ASSET_COLLABORATOR_ROLES.includes(collab.role as AssetCollaboratorRole)) {
    return collab.role as AssetCollaboratorRole;
  }
  if (assetRow.organizationId && (await canUserActInOrg(userId, assetRow.organizationId, 'manage_assets'))) {
    return 'admin';
  }
  return null;
}

export async function canManageAssetRow(
  userId: number,
  assetRow: { id?: number; ownerId: number; organizationId: number | null }
): Promise<boolean> {
  if (assetRow.ownerId === userId) return true;
  if (assetRow.organizationId && (await canUserActInOrg(userId, assetRow.organizationId, 'manage_assets'))) {
    return true;
  }
  if (assetRow.id) {
    const role = await getAssetAccessRole(userId, {
      id: assetRow.id,
      ownerId: assetRow.ownerId,
      organizationId: assetRow.organizationId,
    });
    return role === 'admin' || role === 'contributor' || role === 'reviewer';
  }
  return false;
}

export async function canEditAssetMetadata(
  userId: number,
  assetRow: { id: number; ownerId: number; organizationId: number | null }
): Promise<boolean> {
  const role = await getAssetAccessRole(userId, assetRow);
  return role === 'owner' || role === 'admin' || role === 'contributor';
}

export async function canUploadAssetVersion(
  userId: number,
  assetRow: { id: number; ownerId: number; organizationId: number | null }
): Promise<boolean> {
  const role = await getAssetAccessRole(userId, assetRow);
  return role === 'owner' || role === 'admin' || role === 'contributor';
}

export async function canReviewOrApproveAsset(
  userId: number,
  assetRow: { id: number; ownerId: number; organizationId: number | null },
  userRoles?: string[] | null
): Promise<boolean> {
  const role = await getAssetAccessRole(userId, assetRow, userRoles);
  return role === 'owner' || role === 'admin' || role === 'reviewer' || role === 'platform_staff';
}

export async function canAdminAssetProject(
  userId: number,
  assetRow: { id: number; ownerId: number; organizationId: number | null },
  userRoles?: string[] | null
): Promise<boolean> {
  const role = await getAssetAccessRole(userId, assetRow, userRoles);
  return role === 'owner' || role === 'admin' || role === 'platform_staff';
}

export async function canViewAssetProject(
  userId: number | null | undefined,
  assetRow: {
    id: number;
    ownerId: number;
    organizationId: number | null;
    visibility?: string | null;
    reviewStatus?: string | null;
    status?: string | null;
  },
  userRoles?: string[] | null
): Promise<boolean> {
  const isPublicApproved =
    assetRow.visibility === 'public' &&
    (assetRow.reviewStatus === 'published' || assetRow.status === 'published');
  if (isPublicApproved) return true;
  if (!userId) return false;
  const role = await getAssetAccessRole(userId, assetRow, userRoles);
  return role !== null;
}

export async function canManageClientRow(
  userId: number,
  clientRow: { ownerId: number; providerOrgId: number | null }
): Promise<boolean> {
  if (clientRow.ownerId === userId) return true;
  if (clientRow.providerOrgId) {
    return canUserActInOrg(userId, clientRow.providerOrgId, 'manage_clients');
  }
  return false;
}

export async function canAccessManagedClientPortal(
  userId: number,
  clientRow: {
    ownerId: number;
    providerOrgId: number | null;
    clientUserId?: number | null;
    serverId?: number | null;
  }
): Promise<boolean> {
  if (await canManageClientRow(userId, clientRow)) return true;
  if (clientRow.clientUserId && clientRow.clientUserId === userId) return true;
  if (clientRow.serverId) {
    const [srv] = await db
      .select({ id: servers.id, ownerId: servers.ownerId, organizationId: servers.organizationId })
      .from(servers)
      .where(eq(servers.id, clientRow.serverId))
      .limit(1);
    if (srv && (await canManageServerRow(userId, srv))) return true;
  }
  return false;
}

export async function canModerateCommunity(
  userId: number,
  communityId: number
): Promise<{
  exists: boolean;
  isOwner: boolean;
  isModerator: boolean;
  community: typeof communities.$inferSelect | null;
}> {
  const [comm] = await db.select().from(communities).where(eq(communities.id, communityId)).limit(1);
  if (!comm) {
    return { exists: false, isOwner: false, isModerator: false, community: null };
  }
  if (comm.ownerId === userId) {
    return { exists: true, isOwner: true, isModerator: true, community: comm };
  }
  const [mem] = await db
    .select({ role: communityMembers.role, status: communityMembers.status })
    .from(communityMembers)
    .where(and(eq(communityMembers.communityId, communityId), eq(communityMembers.userId, userId)))
    .limit(1);
  const isMod = Boolean(mem && mem.status === 'active' && ['owner', 'admin', 'moderator'].includes(mem.role));
  return { exists: true, isOwner: false, isModerator: isMod, community: comm };
}

export async function resolveUserAccessScope(userId: number | null | undefined) {
  if (!userId) {
    return {
      orgIds: new Set<number>(),
      manageableOrgIds: new Set<number>(),
      secretReadableOrgIds: new Set<number>(),
      ownedServerIds: new Set<number>(),
      manageableServerIds: new Set<number>(),
      accessibleServerIds: new Set<number>(),
      ownedResourceIds: new Set<number>(),
      manageableResourceIds: new Set<number>(),
      moderatedCommunityIds: new Set<number>(),
      managedAssetIds: new Set<number>(),
      accessibleAssetIds: new Set<number>(),
      managedClientIds: new Set<number>(),
      secretReadableClientIds: new Set<number>(),
    };
  }

  const memberships = await getUserOrgMemberships(userId);
  const orgIdsSet = new Set<number>(memberships.map((m) => m.organizationId));
  const manageableOrgIds = new Set<number>(
    memberships
      .filter((m) => m.isOwner || hasOrgPermission(m.role, m.permissions))
      .map((m) => m.organizationId)
  );
  const serverManageOrgIds = memberships
    .filter((m) => m.isOwner || hasOrgPermission(m.role, m.permissions, 'manage_servers'))
    .map((m) => m.organizationId);
  const resourceManageOrgIds = memberships
    .filter((m) => m.isOwner || hasOrgPermission(m.role, m.permissions, 'manage_resources'))
    .map((m) => m.organizationId);
  const assetManageOrgIds = memberships
    .filter((m) => m.isOwner || hasOrgPermission(m.role, m.permissions, 'manage_assets'))
    .map((m) => m.organizationId);
  const clientManageOrgIds = memberships
    .filter((m) => m.isOwner || hasOrgPermission(m.role, m.permissions, 'manage_clients') || hasOrgPermission(m.role, m.permissions, 'run_operations'))
    .map((m) => m.organizationId);
  const secretReadableOrgIds = new Set<number>(
    memberships
      .filter((m) => m.isOwner || hasOrgPermission(m.role, m.permissions, 'view_secrets'))
      .map((m) => m.organizationId)
  );

  const orgIdsArr = Array.from(orgIdsSet);

  const [srvRows, resRows, ownedComms, modMemberships, assetRows, collabAssetRows, clientRows] = await Promise.all([
    serverManageOrgIds.length > 0
      ? db
          .select({ id: servers.id, ownerId: servers.ownerId, organizationId: servers.organizationId })
          .from(servers)
          .where(or(eq(servers.ownerId, userId), inArray(servers.organizationId, serverManageOrgIds)))
      : db
          .select({ id: servers.id, ownerId: servers.ownerId, organizationId: servers.organizationId })
          .from(servers)
          .where(eq(servers.ownerId, userId)),
    resourceManageOrgIds.length > 0
      ? db
          .select({ id: resources.id, developerId: resources.developerId, organizationId: resources.organizationId })
          .from(resources)
          .where(or(eq(resources.developerId, userId), inArray(resources.organizationId, resourceManageOrgIds)))
      : db
          .select({ id: resources.id, developerId: resources.developerId, organizationId: resources.organizationId })
          .from(resources)
          .where(eq(resources.developerId, userId)),
    db.select({ id: communities.id }).from(communities).where(eq(communities.ownerId, userId)),
    db
      .select({ communityId: communityMembers.communityId, role: communityMembers.role, status: communityMembers.status })
      .from(communityMembers)
      .where(eq(communityMembers.userId, userId)),
    orgIdsArr.length > 0
      ? db
          .select({ id: assetProjects.id, ownerId: assetProjects.ownerId, organizationId: assetProjects.organizationId })
          .from(assetProjects)
          .where(or(eq(assetProjects.ownerId, userId), inArray(assetProjects.organizationId, orgIdsArr)))
      : db
          .select({ id: assetProjects.id, ownerId: assetProjects.ownerId, organizationId: assetProjects.organizationId })
          .from(assetProjects)
          .where(eq(assetProjects.ownerId, userId)),
    db
      .select({ assetProjectId: assetCollaborators.assetProjectId, role: assetCollaborators.role })
      .from(assetCollaborators)
      .where(eq(assetCollaborators.userId, userId)),
    clientManageOrgIds.length > 0
      ? db
          .select({ id: managedClients.id, ownerId: managedClients.ownerId, providerOrgId: managedClients.providerOrgId })
          .from(managedClients)
          .where(
            or(
              eq(managedClients.ownerId, userId),
              eq(managedClients.clientUserId, userId),
              inArray(managedClients.providerOrgId, clientManageOrgIds)
            )
          )
      : db
          .select({ id: managedClients.id, ownerId: managedClients.ownerId, providerOrgId: managedClients.providerOrgId })
          .from(managedClients)
          .where(or(eq(managedClients.ownerId, userId), eq(managedClients.clientUserId, userId))),
  ]);

  const accessibleSrvRows =
    orgIdsArr.length > 0
      ? await db
          .select({ id: servers.id })
          .from(servers)
          .where(or(eq(servers.ownerId, userId), inArray(servers.organizationId, orgIdsArr)))
      : srvRows;

  const manageableServerIds = new Set(srvRows.map((s) => s.id));
  const accessibleServerIds = new Set([
    ...manageableServerIds,
    ...accessibleSrvRows.map((s) => s.id),
  ]);
  const ownedSrvIdsArr = Array.from(manageableServerIds);
  const clientServerRows =
    ownedSrvIdsArr.length > 0
      ? await db
          .select({ id: managedClients.id })
          .from(managedClients)
          .where(inArray(managedClients.serverId, ownedSrvIdsArr))
      : [];

  const modCommIds = new Set<number>(ownedComms.map((c) => c.id));
  for (const m of modMemberships) {
    if (m.status === 'active' && ['owner', 'admin', 'moderator'].includes(m.role)) {
      modCommIds.add(m.communityId);
    }
  }

  const assetManageOrgSet = new Set(assetManageOrgIds);
  const managedAssetIds = new Set<number>();
  const accessibleAssetIds = new Set<number>();
  for (const a of assetRows) {
    accessibleAssetIds.add(a.id);
    if (a.ownerId === userId || (a.organizationId && assetManageOrgSet.has(a.organizationId))) {
      managedAssetIds.add(a.id);
    }
  }
  for (const col of collabAssetRows) {
    accessibleAssetIds.add(col.assetProjectId);
    if (col.role === 'admin' || col.role === 'contributor' || col.role === 'reviewer') {
      managedAssetIds.add(col.assetProjectId);
    }
  }

  const secretReadableClientIds = new Set<number>();
  for (const c of clientRows) {
    if (c.ownerId === userId || (c.providerOrgId && secretReadableOrgIds.has(c.providerOrgId))) {
      secretReadableClientIds.add(c.id);
    }
  }

  const manageableResourceIds = new Set(resRows.map((r) => r.id));

  return {
    orgIds: orgIdsSet,
    manageableOrgIds,
    secretReadableOrgIds,
    ownedServerIds: manageableServerIds,
    manageableServerIds,
    accessibleServerIds,
    ownedResourceIds: manageableResourceIds,
    manageableResourceIds,
    moderatedCommunityIds: modCommIds,
    managedAssetIds,
    accessibleAssetIds,
    managedClientIds: new Set([
      ...clientRows.map((c) => c.id),
      ...clientServerRows.map((c) => c.id),
    ]),
    secretReadableClientIds,
  };
}
