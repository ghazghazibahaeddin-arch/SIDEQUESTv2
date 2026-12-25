import type { User as SupabaseUser } from '@supabase/supabase-js';
import { db } from '@/src/db/index.ts';
import {
  communities,
  communityMembers,
  fivemServerKeys,
  organizationMembers,
  organizations,
  servers,
  users,
} from '@/src/db/schema.ts';
import { ALL_PLATFORM_ROLES, getOrCreateUserFromSupabase } from '@/src/lib/auth.ts';
import { generatePrefixedSecret } from '@/src/lib/crypto-vault.ts';
import { and, eq, ne } from 'drizzle-orm';

export const WORKSPACE_BY_ROLE: Record<string, string> = {
  Player: 'player',
  'Server Owner': 'server_os',
  'Server Administrator': 'server_os',
  'Server Staff': 'server_os',
  Developer: 'developer_workbench',
  'Developer Team Member': 'developer_workbench',
  Creator: 'creator_hub',
  Streamer: 'creator_hub',
  'Community Owner': 'community_os',
  'Community Moderator': 'community_os',
  '3D Artist': 'asset_studio',
  'Asset Team Member': 'asset_studio',
  'Managed Provider': 'managed_ops',
  'Provider Support Agent': 'managed_ops',
  'Enterprise Organization Owner': 'managed_ops',
};

export const ALLOWED_WORKSPACES = new Set([
  'player',
  'server_os',
  'developer_workbench',
  'creator_hub',
  'community_os',
  'asset_studio',
  'managed_ops',
]);

export async function applyOnboardingToUser(params: {
  sbUser: SupabaseUser;
  reg: Record<string, unknown>;
}) {
  const dbUser = await getOrCreateUserFromSupabase(params.sbUser);
  const reg = params.reg;

  const heldPriv = dbUser.roles.filter(
    (r) => r === 'SIDEQUEST Administrator' || r === 'SIDEQUEST Moderator'
  );
  const validRoles = Array.isArray(reg.roles)
    ? Array.from(
        new Set([
          ...heldPriv,
          ...reg.roles
            .map((r) => String(r))
            .filter(
              (r) =>
                (ALL_PLATFORM_ROLES as readonly string[]).includes(r) &&
                r !== 'SIDEQUEST Administrator' &&
                r !== 'SIDEQUEST Moderator'
            ),
        ])
      )
    : [];

  const rolesToSet = validRoles.length > 0 ? validRoles : dbUser.roles;
  const primaryRole = String(reg.primaryRole || rolesToSet[0] || 'Player');
  const activeWorkspace =
    typeof reg.activeWorkspace === 'string' && ALLOWED_WORKSPACES.has(reg.activeWorkspace)
      ? reg.activeWorkspace
      : WORKSPACE_BY_ROLE[primaryRole] || dbUser.activeWorkspace || 'player';

  const displayName =
    typeof reg.displayName === 'string' && reg.displayName.trim()
      ? reg.displayName.trim().slice(0, 60)
      : dbUser.displayName;

  let nextHandle = dbUser.handle;
  if (typeof reg.handle === 'string' && reg.handle.trim()) {
    const cleaned = reg.handle
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_]+/g, '')
      .slice(0, 24);
    if (cleaned.length >= 3) {
      const taken = await db
        .select({ id: users.id })
        .from(users)
        .where(and(eq(users.handle, cleaned), ne(users.id, dbUser.id)))
        .limit(1);
      if (taken.length === 0) {
        nextHandle = cleaned;
      }
    }
  }

  const [updatedUser] = await db
    .update(users)
    .set({
      displayName,
      handle: nextHandle,
      playerPassSlug: `pass-${nextHandle}`,
      roles: rolesToSet,
      activeWorkspace,
      locale: reg.locale === 'ar' || reg.locale === 'en' ? reg.locale : dbUser.locale,
      frameworks: Array.isArray(reg.frameworks)
        ? reg.frameworks.map(String).slice(0, 10)
        : dbUser.frameworks,
      languages: Array.isArray(reg.languages)
        ? reg.languages.map(String).slice(0, 8)
        : dbUser.languages,
      updatedAt: new Date(),
    })
    .where(eq(users.id, dbUser.id))
    .returning();

  const starterName =
    typeof reg.starterWorkspaceName === 'string' ? reg.starterWorkspaceName.trim() : '';
  let starterEntity: Record<string, unknown> | null = null;

  if (starterName) {
    const slugBase =
      starterName.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 30) || 'workspace';
    const suffix = Date.now().toString().slice(-4);
    if (rolesToSet.includes('Server Owner')) {
      const existingServer = await db
        .select({ id: servers.id })
        .from(servers)
        .where(eq(servers.ownerId, updatedUser.id))
        .limit(1);
      if (existingServer.length === 0) {
        const [org] = await db
          .insert(organizations)
          .values({
            name: `${starterName} Network`,
            slug: `${slugBase}-net-${suffix}`,
            type: 'server_network',
            ownerId: updatedUser.id,
            description: 'Registered via Server Owner onboarding.',
          })
          .returning();
        await db.insert(organizationMembers).values({
          organizationId: org.id,
          userId: updatedUser.id,
          role: 'Server Owner',
          permissions: ['manage_servers', 'manage_issues', 'manage_team'],
        });
        const generated = generatePrefixedSecret('sq_srv', 24);
        const [srv] = await db
          .insert(servers)
          .values({
            organizationId: org.id,
            ownerId: updatedUser.id,
            name: starterName.slice(0, 80),
            slug: `${slugBase}-${suffix}`,
            framework:
              Array.isArray(reg.frameworks) && reg.frameworks[0] ? String(reg.frameworks[0]) : 'Qbox',
            language:
              Array.isArray(reg.languages) && reg.languages[0] ? String(reg.languages[0]) : 'English',
            ingestKey: `${generated.keyPrefix}...`,
          })
          .returning();
        await db.insert(fivemServerKeys).values({
          serverId: srv.id,
          keyPrefix: generated.keyPrefix,
          keyHash: generated.keyHash,
          label: 'Primary Server Key',
          status: 'active',
          createdByUserId: updatedUser.id,
        });
        starterEntity = { server: srv, organization: org };
      }
    } else if (rolesToSet.includes('Community Owner')) {
      const existingComm = await db
        .select({ id: communities.id })
        .from(communities)
        .where(eq(communities.ownerId, updatedUser.id))
        .limit(1);
      if (existingComm.length === 0) {
        const [comm] = await db
          .insert(communities)
          .values({
            name: starterName.slice(0, 80),
            slug: `${slugBase}-${suffix}`,
            ownerId: updatedUser.id,
            language:
              Array.isArray(reg.languages) && reg.languages[0] ? String(reg.languages[0]) : 'English',
            category: 'FiveM',
            memberCount: 1,
          })
          .returning();
        await db.insert(communityMembers).values({
          communityId: comm.id,
          userId: updatedUser.id,
          role: 'owner',
          status: 'active',
        });
        starterEntity = { community: comm };
      }
    }
  }

  return { user: updatedUser, starterEntity };
}
