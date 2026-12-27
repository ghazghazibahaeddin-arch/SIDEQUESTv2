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

export async function getUserOrgIds(userId: number): Promise<Set<number>> {
  const [ownedOrgs, memberRows] = await Promise.all([
    db.select({ id: organizations.id }).from(organizations).where(eq(organizations.ownerId, userId)),
    db.select({ organizationId: organizationMembers.organizationId }).from(organizationMembers).where(eq(organizationMembers.userId, userId)),
  ]);
  return new Set([
    ...ownedOrgs.map((o) => o.id),
    ...memberRows.map((m) => m.organizationId),
  ]);
}

const ORG_MANAGER_ROLES = new Set([
  'owner',
  'admin',
  'manager',
  'Server Owner',
  'Server Administrator',
  'Server Staff',
  'Developer',
  'Developer Team Member',
  '3D Artist',
  'Asset Team Member',
  'Community Owner',
  'Community Moderator',
  'Managed Provider',
  'Provider Support Agent',
  'Enterprise Organization Owner',
]);

export async function canUserActInOrg(userId: number, organizationId: number): Promise<boolean> {
  const [org] = await db
    .select({ id: organizations.id, ownerId: organizations.ownerId })
    .from(organizations)
    .where(eq(organizations.id, organizationId))
    .limit(1);
  if (!org) return false;
  if (org.ownerId === userId) return true;
  const [mem] = await db
    .select({ id: organizationMembers.id, role: organizationMembers.role })
    .from(organizationMembers)
    .where(and(eq(organizationMembers.organizationId, organizationId), eq(organizationMembers.userId, userId)))
    .limit(1);
  if (!mem) return false;
  const cleanRole = String(mem.role || '').trim();
  if (!cleanRole) return false;
  const lower = cleanRole.toLowerCase();
  if (lower === 'viewer' || lower === 'readonly' || lower === 'read_only' || lower === 'guest' || lower === 'member') {
    return false;
  }
  return ORG_MANAGER_ROLES.has(cleanRole);
}

export async function canManageServerRow(
  userId: number,
  serverRow: { ownerId: number; organizationId: number | null }
): Promise<boolean> {
  if (serverRow.ownerId === userId) return true;
  if (serverRow.organizationId) {
    return canUserActInOrg(userId, serverRow.organizationId);
  }
  return false;
}

export async function canManageResourceRow(
  userId: number,
  resourceRow: { developerId: number; organizationId: number | null }
): Promise<boolean> {
  if (resourceRow.developerId === userId) return true;
  if (resourceRow.organizationId) {
    return canUserActInOrg(userId, resourceRow.organizationId);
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
  if (assetRow.organizationId && (await canUserActInOrg(userId, assetRow.organizationId))) {
    return 'admin';
  }
  return null;
}

export async function canManageAssetRow(
  userId: number,
  assetRow: { id?: number; ownerId: number; organizationId: number | null }
): Promise<boolean> {
  if (assetRow.ownerId === userId) return true;
  if (assetRow.organizationId && (await canUserActInOrg(userId, assetRow.organizationId))) {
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
    return canUserActInOrg(userId, clientRow.providerOrgId);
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
      ownedServerIds: new Set<number>(),
      ownedResourceIds: new Set<number>(),
      moderatedCommunityIds: new Set<number>(),
      managedAssetIds: new Set<number>(),
      accessibleAssetIds: new Set<number>(),
      managedClientIds: new Set<number>(),
    };
  }

  const orgIdsSet = await getUserOrgIds(userId);
  const orgIdsArr = Array.from(orgIdsSet);

  const [srvRows, resRows, ownedComms, modMemberships, assetRows, collabAssetRows, clientRows] = await Promise.all([
    orgIdsArr.length > 0
      ? db
          .select({ id: servers.id })
          .from(servers)
          .where(or(eq(servers.ownerId, userId), inArray(servers.organizationId, orgIdsArr)))
      : db.select({ id: servers.id }).from(servers).where(eq(servers.ownerId, userId)),
    orgIdsArr.length > 0
      ? db
          .select({ id: resources.id })
          .from(resources)
          .where(or(eq(resources.developerId, userId), inArray(resources.organizationId, orgIdsArr)))
      : db.select({ id: resources.id }).from(resources).where(eq(resources.developerId, userId)),
    db.select({ id: communities.id }).from(communities).where(eq(communities.ownerId, userId)),
    db
      .select({ communityId: communityMembers.communityId, role: communityMembers.role, status: communityMembers.status })
      .from(communityMembers)
      .where(eq(communityMembers.userId, userId)),
    orgIdsArr.length > 0
      ? db
          .select({ id: assetProjects.id })
          .from(assetProjects)
          .where(or(eq(assetProjects.ownerId, userId), inArray(assetProjects.organizationId, orgIdsArr)))
      : db.select({ id: assetProjects.id }).from(assetProjects).where(eq(assetProjects.ownerId, userId)),
    db
      .select({ assetProjectId: assetCollaborators.assetProjectId, role: assetCollaborators.role })
      .from(assetCollaborators)
      .where(eq(assetCollaborators.userId, userId)),
    orgIdsArr.length > 0
      ? db
          .select({ id: managedClients.id })
          .from(managedClients)
          .where(
            or(
              eq(managedClients.ownerId, userId),
              eq(managedClients.clientUserId, userId),
              inArray(managedClients.providerOrgId, orgIdsArr)
            )
          )
      : db
          .select({ id: managedClients.id })
          .from(managedClients)
          .where(or(eq(managedClients.ownerId, userId), eq(managedClients.clientUserId, userId))),
  ]);

  const ownedSrvIdsArr = srvRows.map((s) => s.id);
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

  const managedAssetIds = new Set(assetRows.map((a) => a.id));
  const accessibleAssetIds = new Set(assetRows.map((a) => a.id));
  for (const col of collabAssetRows) {
    accessibleAssetIds.add(col.assetProjectId);
    if (col.role === 'admin' || col.role === 'contributor' || col.role === 'reviewer') {
      managedAssetIds.add(col.assetProjectId);
    }
  }

  return {
    orgIds: orgIdsSet,
    ownedServerIds: new Set(srvRows.map((s) => s.id)),
    ownedResourceIds: new Set(resRows.map((r) => r.id)),
    moderatedCommunityIds: modCommIds,
    managedAssetIds,
    accessibleAssetIds,
    managedClientIds: new Set([
      ...clientRows.map((c) => c.id),
      ...clientServerRows.map((c) => c.id),
    ]),
  };
}
