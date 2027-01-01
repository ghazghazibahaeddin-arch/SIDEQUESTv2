import { NextRequest, NextResponse } from 'next/server';
import { classifyDatabaseSetupError, db, isDatabaseConfigured } from '@/src/db/index.ts';
import {
  fivemHeartbeats,
  fivemServerKeys,
  integrations,
  issues,
  managedClients,
  notifications,
  organizationMembers,
  organizations,
  serverResources,
  servers,
  tickets,
  users,
} from '@/src/db/schema.ts';
import { verifyBearerUser, recordAuditLog, emitPlatformEvent } from '@/src/lib/auth.ts';
import { generatePrefixedSecret } from '@/src/lib/crypto-vault.ts';
import { generateFiveMResourceBundle } from '@/src/lib/fivem-resource.ts';
import { isGlobalModeratorOrAdmin } from '@/src/lib/issue-access.ts';
import { resolveRequestOrigin } from '@/src/lib/oauth.ts';
import { dispatchDiscordAutomationWebhook } from '@/src/lib/integrations.ts';
import { canManageServerRow, canUserActInOrg, ORG_TEAM_ROLES, resolveUserAccessScope } from '@/src/lib/rbac.ts';
import { parseJsonBody, parsePositiveInt, sanitizeHttpUrl, SEMVER_VALID_RE } from '@/src/lib/validation.ts';
import { resolveWorkspaceEntitlement } from '@/src/lib/billing/entitlements.ts';
import { enforceQuotaGate, releaseWorkspaceQuotaAtomic } from '@/src/lib/billing/quota-store.ts';
import { logRouteError } from '@/src/lib/safe-log.ts';
import {
  ALLOWED_ORGANIZATION_TYPES,
  getOrganizationOwnerRole,
  isValidOrganizationType,
} from '@/src/lib/workspaces.ts';
import { and, desc, eq } from 'drizzle-orm';

export const dynamic = 'force-dynamic';

async function canManageServer(userId: number, serverRow: typeof servers.$inferSelect): Promise<boolean> {
  return canManageServerRow(userId, serverRow);
}

export async function GET(req: NextRequest) {
  const downloadId = req.nextUrl.searchParams.get('downloadResource');
  if (!isDatabaseConfigured()) {
    if (downloadId) {
      return NextResponse.json(
        { error: 'Supabase PostgreSQL setup is pending.', setupRequired: true },
        { status: 503 }
      );
    }
    return NextResponse.json({ servers: [], serverResources: [], setupRequired: true });
  }

  try {
    if (downloadId) {
      const parsedId = parsePositiveInt(downloadId);
      if (!parsedId) {
        return NextResponse.json({ error: 'Invalid server id' }, { status: 400 });
      }
      const matched = await db.select().from(servers).where(eq(servers.id, parsedId)).limit(1);
      if (matched.length === 0) {
        return NextResponse.json({ error: 'Server not found' }, { status: 404 });
      }
      const srv = matched[0];
      const caller = await verifyBearerUser(req);
      const canManageBundle = caller ? await canManageServer(caller.id, srv) : false;
      const isGlobalModBundle = Boolean(caller && isGlobalModeratorOrAdmin(caller.roles));
      if (srv.publicStatusEnabled === false && !canManageBundle && !isGlobalModBundle) {
        return NextResponse.json({ error: 'Server not found' }, { status: 404 });
      }
      // Key rotation is strictly prohibited on GET to prevent CSRF link-triggered key revocation.
      if (req.nextUrl.searchParams.get('rotateKey') === '1') {
        return NextResponse.json(
          { error: 'Ingest key rotation requires an authenticated PATCH request (action: regenerate_ingest_key).' },
          { status: 405 }
        );
      }

      const origin = resolveRequestOrigin(req);
      const bundle = generateFiveMResourceBundle({
        serverSlug: srv.slug,
        serverId: srv.id,
        command: srv.reportCommand,
        endpointUrl: origin,
        framework: srv.framework,
        ingestKey: null,
      });
      return NextResponse.json({
        server: srv.name,
        includesIngestKey: false,
        bundle,
      });
    }

    const caller = await verifyBearerUser(req);
    const scope = await resolveUserAccessScope(caller?.id);
    const isGlobalMod = Boolean(caller && isGlobalModeratorOrAdmin(caller.roles));
    const [allServers, allRegs] = await Promise.all([
      db.select().from(servers).orderBy(desc(servers.createdAt)),
      db.select().from(serverResources),
    ]);
    const visibleServers = allServers.filter(
      (s) => s.publicStatusEnabled !== false || (caller && (scope.ownedServerIds.has(s.id) || isGlobalMod))
    );
    const diagnosticsVisibleServerIds = new Set(
      visibleServers
        .filter((s) => s.publicDiagnosticsOptIn === true || (caller && (scope.ownedServerIds.has(s.id) || isGlobalMod)))
        .map((s) => s.id)
    );
    return NextResponse.json({
      servers: visibleServers.map((s) => ({ ...s, ingestKey: undefined })),
      serverResources: allRegs.filter((sr) => diagnosticsVisibleServerIds.has(sr.serverId)),
    });
  } catch (err) {
    if (classifyDatabaseSetupError(err)) {
      if (downloadId) {
        return NextResponse.json(
          { error: 'Supabase PostgreSQL setup is pending.', setupRequired: true },
          { status: 503 }
        );
      }
      return NextResponse.json({ servers: [], serverResources: [], setupRequired: true });
    }
    logRouteError('Servers GET failed', err);
    return NextResponse.json({ error: 'Failed to load servers' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(
      { error: 'Supabase PostgreSQL setup is pending.', setupRequired: true },
      { status: 503 }
    );
  }
  const user = await verifyBearerUser(req);
  if (!user) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  }

  try {
    const body = await parseJsonBody(req);
    if (!body) {
      return NextResponse.json({ error: 'Invalid JSON payload' }, { status: 400 });
    }
    const name = String(body.name || '').trim();
    if (!name) {
      return NextResponse.json({ error: 'Server name is required' }, { status: 400 });
    }

    const slug = `${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 32)}-${Date.now().toString().slice(-4)}`;

    let organizationId: number | null = body.organizationId ? parsePositiveInt(body.organizationId) : null;
    if (body.organizationId && !organizationId) {
      return NextResponse.json({ error: 'Invalid organizationId' }, { status: 400 });
    }
    if (organizationId) {
      const [existingOrg] = await db.select().from(organizations).where(eq(organizations.id, organizationId)).limit(1);
      if (!existingOrg || !(await canUserActInOrg(user.id, existingOrg.id, 'manage_servers'))) {
        return NextResponse.json({ error: 'Organization not found or unauthorized' }, { status: 403 });
      }
      const entitlement = await resolveWorkspaceEntitlement({
        workspaceType: 'organization',
        workspaceId: organizationId,
        actorUserId: user.id,
      }).catch(() => null);
      const limit = entitlement ? entitlement.serverLimit : (({ free: 1, pro: 5, enterprise: 25 } as Record<string, number>)[existingOrg.plan] ?? 1);
      const planLabel = entitlement ? entitlement.planId.toUpperCase() : existingOrg.plan.toUpperCase();
      const existingOrgServers = await db.select({ id: servers.id }).from(servers).where(eq(servers.organizationId, organizationId));
      if (existingOrgServers.length >= limit) {
        return NextResponse.json(
          {
            error: `Organization plan (${planLabel}) allows up to ${limit} servers. Upgrade in Settings > Billing to add more.`,
            quotaExceeded: true,
            metric: 'servers',
            upgradeUrl: '/billing',
          },
          { status: 402 }
        );
      }
    }
    if (!organizationId && body.organizationName) {
      const orgSlug = `${String(body.organizationName).toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 30)}-${Date.now().toString().slice(-4)}`;
      const [org] = await db
        .insert(organizations)
        .values({
          name: String(body.organizationName).trim(),
          slug: orgSlug,
          type: 'server_network',
          ownerId: user.id,
          description: 'FiveM Server Network Organization',
        })
        .returning();
      organizationId = org.id;
      await db.insert(organizationMembers).values({
        organizationId: org.id,
        userId: user.id,
        role: 'Server Owner',
        permissions: ['manage_servers', 'manage_issues', 'manage_team'],
      });
    }

    const discordUrl = body.discordUrl ? sanitizeHttpUrl(body.discordUrl, 300) : null;
    const websiteUrl = body.websiteUrl ? sanitizeHttpUrl(body.websiteUrl, 300) : null;
    if (body.discordUrl && String(body.discordUrl).trim() && !discordUrl) {
      return NextResponse.json({ error: 'Discord URL must start with http:// or https://' }, { status: 400 });
    }
    if (body.websiteUrl && String(body.websiteUrl).trim() && !websiteUrl) {
      return NextResponse.json({ error: 'Website URL must start with http:// or https://' }, { status: 400 });
    }

    const serverQuota = await enforceQuotaGate({
      workspaceType: organizationId ? 'organization' : 'personal',
      workspaceId: organizationId ?? user.id,
      actorUserId: user.id,
      metric: 'servers',
      delta: 1,
      operationId: `server_create:${user.id}:${slug}`,
      reason: `Create server "${name.slice(0, 60)}"`,
      notifyUserId: user.id,
      metadata: { slug, organizationId },
    });
    if (!serverQuota.allowed) {
      return NextResponse.json(serverQuota.body, { status: serverQuota.status });
    }

    const generated = generatePrefixedSecret('sq_srv', 24);
    const maskedPrefix = `${generated.keyPrefix}...`;
    const [created] = await db
      .insert(servers)
      .values({
        organizationId,
        ownerId: user.id,
        name: name.slice(0, 80),
        slug,
        description: String(body.description || '').slice(0, 600),
        region: String(body.region || 'EU-Central'),
        language: String(body.language || 'English'),
        framework: String(body.framework || 'QBCore'),
        artifactVersion: String(body.artifactVersion || '10482'),
        availability: 'operational',
        publicStatusEnabled: body.publicStatusEnabled !== false,
        publicDiagnosticsOptIn: Boolean(body.publicDiagnosticsOptIn),
        discordUrl,
        websiteUrl,
        reportCommand: String(body.reportCommand || '/sqreport'),
        anonymousReportingEnabled: body.anonymousReportingEnabled !== false,
        ingestKey: maskedPrefix,
      })
      .returning();

    const [keyRecord] = await db
      .insert(fivemServerKeys)
      .values({
        serverId: created.id,
        keyPrefix: generated.keyPrefix,
        keyHash: generated.keyHash,
        label: 'Primary Server Key',
        status: 'active',
        createdByUserId: user.id,
      })
      .returning();

    await recordAuditLog({
      actorUserId: user.id,
      organizationId,
      action: 'FIVEM_SERVER_CREATED',
      targetType: 'server',
      targetId: String(created.id),
      metadata: { name: created.name, framework: created.framework, keyPrefix: generated.keyPrefix },
    });

    return NextResponse.json(
      {
        server: created,
        plaintextKeyOnce: generated.plaintext,
        serverKey: {
          id: keyRecord.id,
          serverId: keyRecord.serverId,
          keyPrefix: keyRecord.keyPrefix,
          label: keyRecord.label,
          status: keyRecord.status,
          lastUsedAt: null,
          revokedAt: null,
          createdAt: keyRecord.createdAt,
        },
      },
      { status: 201 }
    );
  } catch (err) {
    if (classifyDatabaseSetupError(err)) {
      return NextResponse.json(
        { error: 'Supabase PostgreSQL setup is pending.', setupRequired: true },
        { status: 503 }
      );
    }
    logRouteError('Create server failed', err);
    return NextResponse.json({ error: 'Failed to create server' }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(
      { error: 'Supabase PostgreSQL setup is pending.', setupRequired: true },
      { status: 503 }
    );
  }
  const user = await verifyBearerUser(req);
  if (!user) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  }

  try {
    const body = await parseJsonBody(req);
    if (!body) {
      return NextResponse.json({ error: 'Invalid JSON payload' }, { status: 400 });
    }

    if (body.action === 'create_organization') {
      const orgName = String(body.name || '').trim();
      if (orgName.length < 2) {
        return NextResponse.json({ error: 'Organization name must be at least 2 characters' }, { status: 400 });
      }
      const rawOrgType = body.type === undefined || body.type === null || body.type === ''
        ? 'server_network'
        : String(body.type).trim();
      if (!isValidOrganizationType(rawOrgType)) {
        return NextResponse.json(
          {
            error: `Invalid organization type "${rawOrgType}". Allowed types: ${ALLOWED_ORGANIZATION_TYPES.join(', ')}.`,
          },
          { status: 400 }
        );
      }
      const orgType = rawOrgType;
      const ownerRole = getOrganizationOwnerRole(orgType);
      const orgSlug = `${orgName.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 30) || 'org'}-${Date.now().toString().slice(-4)}`;
      const [createdOrg] = await db
        .insert(organizations)
        .values({
          name: orgName.slice(0, 80),
          slug: orgSlug,
          type: orgType,
          ownerId: user.id,
          description: String(body.description || 'SIDEQUEST Organization').slice(0, 300),
        })
        .returning();
      await db.insert(organizationMembers).values({
        organizationId: createdOrg.id,
        userId: user.id,
        role: ownerRole,
        permissions: ['manage_servers', 'manage_issues', 'manage_team'],
      });
      await recordAuditLog({
        actorUserId: user.id,
        organizationId: createdOrg.id,
        action: 'ORGANIZATION_CREATED',
        targetType: 'organization',
        targetId: String(createdOrg.id),
        metadata: { organizationType: orgType, ownerRole },
      });
      return NextResponse.json({ organization: createdOrg, ownerRole }, { status: 201 });
    }

    if (body.action === 'invite_org_member') {
      const organizationId = parsePositiveInt(body.organizationId);
      const handle = String(body.handle || '').replace(/^@/, '').trim().toLowerCase();
      const rawRole = String(body.role || 'Server Staff').trim();
      const role = (ORG_TEAM_ROLES as readonly string[]).includes(rawRole) ? rawRole : 'Server Staff';
      if (!organizationId || !handle) {
        return NextResponse.json({ error: 'Valid organizationId and handle required' }, { status: 400 });
      }
      const [org] = await db.select().from(organizations).where(eq(organizations.id, organizationId)).limit(1);
      if (!org || org.ownerId !== user.id) {
        return NextResponse.json({ error: 'Only the organization owner can invite team members' }, { status: 403 });
      }
      const [targetUser] = await db.select().from(users).where(eq(users.handle, handle)).limit(1);
      if (!targetUser) {
        return NextResponse.json({ error: `User @${handle} not found` }, { status: 404 });
      }
      const existingMember = await db
        .select()
        .from(organizationMembers)
        .where(
          and(
            eq(organizationMembers.organizationId, organizationId),
            eq(organizationMembers.userId, targetUser.id)
          )
        )
        .limit(1);
      if (existingMember.length > 0) {
        const [updatedMember] = await db
          .update(organizationMembers)
          .set({ role })
          .where(eq(organizationMembers.id, existingMember[0].id))
          .returning();
        if (targetUser.id !== user.id) {
          await db.insert(notifications).values({
            userId: targetUser.id,
            type: 'organization_role',
            title: `${org.name} role updated: ${role}`,
            body: `${user.displayName} updated your organization role to ${role}.`,
            linkPath: '/servers',
          });
        }
        return NextResponse.json({ member: updatedMember, updated: true });
      }
      const entitlement = await resolveWorkspaceEntitlement({
        workspaceType: 'organization',
        workspaceId: organizationId,
        actorUserId: user.id,
      }).catch(() => null);
      const memberLimit = entitlement
        ? entitlement.seatLimit
        : (({ free: 1, pro: 6, enterprise: 30 } as Record<string, number>)[org.plan] ?? 1);
      const planLabel = entitlement ? entitlement.planId.toUpperCase() : org.plan.toUpperCase();
      const currentMembers = await db
        .select({ id: organizationMembers.id })
        .from(organizationMembers)
        .where(eq(organizationMembers.organizationId, organizationId));
      if (currentMembers.length >= memberLimit) {
        return NextResponse.json(
          {
            error: `Organization plan (${planLabel}) allows up to ${memberLimit} team seats. Upgrade in Settings > Billing to invite more.`,
            quotaExceeded: true,
            metric: 'team_seats',
            upgradeUrl: '/billing',
          },
          { status: 402 }
        );
      }
      const seatQuota = await enforceQuotaGate({
        workspaceType: 'organization',
        workspaceId: organizationId,
        actorUserId: user.id,
        metric: 'team_seats',
        delta: 1,
        operationId: `org_seat_invite:${organizationId}:${targetUser.id}`,
        reason: `Invite @${targetUser.handle} as ${role}`,
        notifyUserId: org.ownerId,
        metadata: { organizationId, invitedUserId: targetUser.id, role },
      });
      if (!seatQuota.allowed) {
        return NextResponse.json(seatQuota.body, { status: seatQuota.status });
      }
      const [member] = await db
        .insert(organizationMembers)
        .values({ organizationId, userId: targetUser.id, role, permissions: ['manage_issues'] })
        .returning();
      if (targetUser.id !== user.id) {
        await db.insert(notifications).values({
          userId: targetUser.id,
          type: 'organization_invite',
          title: `Added to ${org.name}`,
          body: `${user.displayName} added you to ${org.name} as ${role}.`,
          linkPath: '/servers',
        });
      }
      await recordAuditLog({
        actorUserId: user.id,
        organizationId,
        action: 'ORG_MEMBER_ADDED',
        targetType: 'user',
        targetId: String(targetUser.id),
        metadata: { role },
      });
      return NextResponse.json({ member }, { status: 201 });
    }

    if (body.action === 'update_org_member_role') {
      const organizationId = parsePositiveInt(body.organizationId);
      const memberUserId = parsePositiveInt(body.userId ?? body.memberUserId);
      const rawRole = String(body.role || '').trim();
      if (!organizationId || !memberUserId || !(ORG_TEAM_ROLES as readonly string[]).includes(rawRole)) {
        return NextResponse.json({ error: 'Valid organizationId, userId, and valid org role required' }, { status: 400 });
      }
      const [org] = await db.select().from(organizations).where(eq(organizations.id, organizationId)).limit(1);
      if (!org || org.ownerId !== user.id) {
        return NextResponse.json({ error: 'Only the organization owner can change member roles' }, { status: 403 });
      }
      const [updatedMember] = await db
        .update(organizationMembers)
        .set({ role: rawRole })
        .where(and(eq(organizationMembers.organizationId, organizationId), eq(organizationMembers.userId, memberUserId)))
        .returning();
      if (!updatedMember) {
        return NextResponse.json({ error: 'Organization member not found' }, { status: 404 });
      }
      if (memberUserId !== user.id) {
        await db.insert(notifications).values({
          userId: memberUserId,
          type: 'organization_role',
          title: `${org.name} role updated: ${rawRole}`,
          body: `${user.displayName} updated your organization role to ${rawRole}.`,
          linkPath: '/servers',
        });
      }
      await recordAuditLog({
        actorUserId: user.id,
        organizationId,
        action: 'ORG_MEMBER_ROLE_UPDATED',
        targetType: 'user',
        targetId: String(memberUserId),
        metadata: { role: rawRole },
      });
      return NextResponse.json({ member: updatedMember });
    }

    if (body.action === 'remove_org_member') {
      const organizationId = parsePositiveInt(body.organizationId);
      const memberUserId = parsePositiveInt(body.userId ?? body.memberUserId);
      if (!organizationId || !memberUserId) {
        return NextResponse.json({ error: 'Valid organizationId and userId required' }, { status: 400 });
      }
      const [org] = await db.select().from(organizations).where(eq(organizations.id, organizationId)).limit(1);
      if (!org || org.ownerId !== user.id) {
        return NextResponse.json({ error: 'Only the organization owner can remove members' }, { status: 403 });
      }
      if (memberUserId === org.ownerId) {
        return NextResponse.json({ error: 'Organization owner cannot be removed from their own organization' }, { status: 400 });
      }
      const deletedRows = await db
        .delete(organizationMembers)
        .where(and(eq(organizationMembers.organizationId, organizationId), eq(organizationMembers.userId, memberUserId)))
        .returning({ id: organizationMembers.id });
      if (deletedRows.length > 0) {
        await releaseWorkspaceQuotaAtomic({
          workspaceType: 'organization',
          workspaceId: organizationId,
          actorUserId: user.id,
          metric: 'team_seats',
          delta: 1,
          operationId: `org_seat_remove:${organizationId}:${memberUserId}:${Date.now()}`,
          reason: `Removed member ${memberUserId} from organization ${organizationId}`,
        }).catch(() => {});
      }
      await recordAuditLog({
        actorUserId: user.id,
        organizationId,
        action: 'ORG_MEMBER_REMOVED',
        targetType: 'user',
        targetId: String(memberUserId),
      });
      return NextResponse.json({ removed: true });
    }

    if (body.action === 'leave_organization') {
      const organizationId = parsePositiveInt(body.organizationId);
      if (!organizationId) {
        return NextResponse.json({ error: 'Valid organizationId required' }, { status: 400 });
      }
      const [org] = await db.select().from(organizations).where(eq(organizations.id, organizationId)).limit(1);
      if (!org) {
        return NextResponse.json({ error: 'Organization not found' }, { status: 404 });
      }
      if (org.ownerId === user.id) {
        return NextResponse.json({ error: 'Organization owners cannot leave their own organization' }, { status: 400 });
      }
      const leftRows = await db
        .delete(organizationMembers)
        .where(and(eq(organizationMembers.organizationId, organizationId), eq(organizationMembers.userId, user.id)))
        .returning({ id: organizationMembers.id });
      if (leftRows.length > 0) {
        await releaseWorkspaceQuotaAtomic({
          workspaceType: 'organization',
          workspaceId: organizationId,
          actorUserId: user.id,
          metric: 'team_seats',
          delta: 1,
          operationId: `org_seat_leave:${organizationId}:${user.id}:${Date.now()}`,
          reason: `User ${user.id} left organization ${organizationId}`,
        }).catch(() => {});
      }
      return NextResponse.json({ left: true });
    }

    const serverId = parsePositiveInt(body.serverId);
    if (!serverId) {
      return NextResponse.json({ error: 'Valid serverId is required' }, { status: 400 });
    }

    const existing = await db.select().from(servers).where(eq(servers.id, serverId)).limit(1);
    if (existing.length === 0) {
      return NextResponse.json({ error: 'Server not found' }, { status: 404 });
    }

    if (body.action === 'regenerate_ingest_key') {
      if (existing[0].ownerId !== user.id) {
        return NextResponse.json({ error: 'Only the server owner can rotate ingest keys' }, { status: 403 });
      }
      await db
        .update(fivemServerKeys)
        .set({ status: 'revoked', revokedAt: new Date() })
        .where(and(eq(fivemServerKeys.serverId, serverId), eq(fivemServerKeys.status, 'active')));

      const generated = generatePrefixedSecret('sq_srv', 24);
      const maskedPrefix = `${generated.keyPrefix}...`;
      const [updatedSrv] = await db
        .update(servers)
        .set({ ingestKey: maskedPrefix })
        .where(eq(servers.id, serverId))
        .returning();

      const [keyRecord] = await db
        .insert(fivemServerKeys)
        .values({
          serverId,
          keyPrefix: generated.keyPrefix,
          keyHash: generated.keyHash,
          label: String(body.label || 'Rotated Server Key').slice(0, 60),
          status: 'active',
          createdByUserId: user.id,
        })
        .returning();

      await recordAuditLog({
        actorUserId: user.id,
        action: 'FIVEM_KEY_ROTATED',
        targetType: 'server',
        targetId: String(serverId),
        metadata: { keyPrefix: generated.keyPrefix },
      });

      return NextResponse.json({
        server: updatedSrv,
        plaintextKeyOnce: generated.plaintext,
        serverKey: {
          id: keyRecord.id,
          serverId: keyRecord.serverId,
          keyPrefix: keyRecord.keyPrefix,
          label: keyRecord.label,
          status: keyRecord.status,
          lastUsedAt: null,
          revokedAt: null,
          createdAt: keyRecord.createdAt,
        },
      });
    }

    if (body.action === 'revoke_ingest_key') {
      if (existing[0].ownerId !== user.id) {
        return NextResponse.json({ error: 'Only the server owner can revoke ingest keys' }, { status: 403 });
      }
      const keyId = body.keyId ? parsePositiveInt(body.keyId) : null;
      if (keyId) {
        await db
          .update(fivemServerKeys)
          .set({ status: 'revoked', revokedAt: new Date() })
          .where(and(eq(fivemServerKeys.id, keyId), eq(fivemServerKeys.serverId, serverId)));
      } else {
        await db
          .update(fivemServerKeys)
          .set({ status: 'revoked', revokedAt: new Date() })
          .where(and(eq(fivemServerKeys.serverId, serverId), eq(fivemServerKeys.status, 'active')));
      }
      const remainingActive = await db
        .select()
        .from(fivemServerKeys)
        .where(and(eq(fivemServerKeys.serverId, serverId), eq(fivemServerKeys.status, 'active')))
        .limit(1);
      const [updatedSrv] = await db
        .update(servers)
        .set({ ingestKey: remainingActive[0] ? `${remainingActive[0].keyPrefix}...` : null })
        .where(eq(servers.id, serverId))
        .returning();

      await recordAuditLog({
        actorUserId: user.id,
        action: 'FIVEM_KEY_REVOKED',
        targetType: 'server',
        targetId: String(serverId),
      });

      return NextResponse.json({ server: updatedSrv, revoked: true });
    }

    if (body.action === 'delete_server') {
      if (existing[0].ownerId !== user.id) {
        return NextResponse.json({ error: 'Only the server owner can delete this server' }, { status: 403 });
      }
      await db.delete(serverResources).where(eq(serverResources.serverId, serverId));
      await db.delete(fivemServerKeys).where(eq(fivemServerKeys.serverId, serverId));
      await db.delete(fivemHeartbeats).where(eq(fivemHeartbeats.serverId, serverId));
      await db.update(issues).set({ serverId: null }).where(eq(issues.serverId, serverId));
      await db.update(tickets).set({ serverId: null }).where(eq(tickets.serverId, serverId));
      await db.update(managedClients).set({ serverId: null }).where(eq(managedClients.serverId, serverId));
      await db.update(integrations).set({ serverId: null }).where(eq(integrations.serverId, serverId));
      await db.delete(servers).where(eq(servers.id, serverId));
      await releaseWorkspaceQuotaAtomic({
        workspaceType: existing[0].organizationId ? 'organization' : 'personal',
        workspaceId: existing[0].organizationId ?? existing[0].ownerId,
        actorUserId: user.id,
        metric: 'servers',
        delta: 1,
        operationId: `server_delete:${serverId}`,
        reason: `Deleted server "${existing[0].name.slice(0, 60)}"`,
      }).catch(() => {});
      await recordAuditLog({
        actorUserId: user.id,
        action: 'SERVER_DELETED',
        targetType: 'server',
        targetId: String(serverId),
        metadata: { name: existing[0].name },
      });
      return NextResponse.json({ deleted: true });
    }

    const authorized = await canManageServer(user.id, existing[0]);
    if (!authorized) {
      return NextResponse.json({ error: 'Only the server owner or organization staff can modify this server' }, { status: 403 });
    }

    if (body.action === 'batch_add_resources') {
      const rawItems = Array.isArray(body.resources) ? body.resources : [];
      if (rawItems.length === 0) {
        return NextResponse.json({ error: 'No resources supplied to import' }, { status: 400 });
      }
      const existingRegs = await db
        .select()
        .from(serverResources)
        .where(eq(serverResources.serverId, serverId));
      const existingNames = new Set(existingRegs.map((r) => r.resourceName.trim().toLowerCase()));
      const inserted = [];
      for (const item of rawItems.slice(0, 60)) {
        const resName = String(item?.resourceName || '').trim().slice(0, 80);
        if (!resName || existingNames.has(resName.toLowerCase())) continue;
        existingNames.add(resName.toLowerCase());
        const [reg] = await db
          .insert(serverResources)
          .values({
            serverId,
            resourceId: item?.resourceId ? parsePositiveInt(item.resourceId) : null,
            resourceName: resName,
            declaredVersion: String(item?.declaredVersion || '1.0.0').trim().slice(0, 32),
            framework: String(item?.framework || existing[0].framework || 'QBCore').slice(0, 40),
            installSource: 'server_cfg_import',
            status: 'active',
          })
          .returning();
        inserted.push(reg);
      }
      await recordAuditLog({
        actorUserId: user.id,
        action: 'SERVER_CFG_BATCH_IMPORTED',
        targetType: 'server',
        targetId: String(serverId),
        metadata: { importedCount: inserted.length },
      });
      return NextResponse.json({ importedCount: inserted.length, serverResources: inserted }, { status: 201 });
    }

    if (body.action === 'add_resource') {
      const resourceName = String(body.resourceName || '').trim();
      if (!resourceName) {
        return NextResponse.json({ error: 'resourceName is required' }, { status: 400 });
      }
      const declaredVersion =
        body.declaredVersion !== undefined ? String(body.declaredVersion).trim() : '1.0.0';
      if (!declaredVersion || !SEMVER_VALID_RE.test(declaredVersion)) {
        return NextResponse.json(
          { error: 'declaredVersion must be a valid semantic version (e.g. 1.0.0 or v2.4.1)' },
          { status: 400 }
        );
      }
      const [reg] = await db
        .insert(serverResources)
        .values({
          serverId,
          resourceId: body.resourceId ? parsePositiveInt(body.resourceId) : null,
          resourceName: resourceName.slice(0, 80),
          declaredVersion: declaredVersion.slice(0, 32),
          framework: String(body.framework || 'QBCore'),
          installSource: String(body.installSource || 'official_cfx'),
          status: 'active',
        })
        .returning();
      await emitPlatformEvent({
        eventType: 'ResourceVersionDetected',
        actorId: user.id,
        entityType: 'server_resource',
        entityId: String(reg.id),
        payload: { serverId, resourceName: reg.resourceName, declaredVersion: reg.declaredVersion },
      });
      return NextResponse.json({ serverResource: reg }, { status: 201 });
    }

    if (body.action === 'update_resource') {
      const regId = parsePositiveInt(body.serverResourceId || body.resourceRowId);
      if (!regId) return NextResponse.json({ error: 'Valid resource registration id required' }, { status: 400 });
      let nextDeclaredVersion: string | undefined;
      if (body.declaredVersion !== undefined) {
        const trimmed = String(body.declaredVersion).trim();
        if (!trimmed || !SEMVER_VALID_RE.test(trimmed)) {
          return NextResponse.json(
            { error: 'declaredVersion must be a valid semantic version (e.g. 1.0.0 or v2.4.1)' },
            { status: 400 }
          );
        }
        nextDeclaredVersion = trimmed.slice(0, 32);
      }
      const [updated] = await db
        .update(serverResources)
        .set({
          declaredVersion: nextDeclaredVersion,
          status: ['active', 'warning', 'outdated'].includes(body.status) ? body.status : undefined,
          lastUpdatedAt: new Date(),
        })
        .where(and(eq(serverResources.id, regId), eq(serverResources.serverId, serverId)))
        .returning();
      return NextResponse.json({ serverResource: updated });
    }

    if (body.action === 'remove_resource') {
      const regId = parsePositiveInt(body.serverResourceId || body.resourceRowId);
      if (!regId) return NextResponse.json({ error: 'Valid resource registration id required' }, { status: 400 });
      await db
        .delete(serverResources)
        .where(and(eq(serverResources.id, regId), eq(serverResources.serverId, serverId)));
      return NextResponse.json({ removed: true });
    }

    const nextDiscordUrl =
      body.discordUrl !== undefined
        ? body.discordUrl && String(body.discordUrl).trim()
          ? sanitizeHttpUrl(body.discordUrl, 300)
          : null
        : existing[0].discordUrl;
    const nextWebsiteUrl =
      body.websiteUrl !== undefined
        ? body.websiteUrl && String(body.websiteUrl).trim()
          ? sanitizeHttpUrl(body.websiteUrl, 300)
          : null
        : existing[0].websiteUrl;

    if (body.discordUrl && String(body.discordUrl).trim() && !nextDiscordUrl) {
      return NextResponse.json({ error: 'Discord URL must start with http:// or https://' }, { status: 400 });
    }
    if (body.websiteUrl && String(body.websiteUrl).trim() && !nextWebsiteUrl) {
      return NextResponse.json({ error: 'Website URL must start with http:// or https://' }, { status: 400 });
    }

    const allowedAvailability = ['operational', 'degraded', 'maintenance', 'offline'];
    if (body.availability !== undefined && !allowedAvailability.includes(String(body.availability))) {
      return NextResponse.json({ error: 'Invalid availability status' }, { status: 400 });
    }

    const [updated] = await db
      .update(servers)
      .set({
        availability: body.availability ? String(body.availability) : existing[0].availability,
        framework: typeof body.framework === 'string' && body.framework.trim() ? body.framework.trim().slice(0, 40) : existing[0].framework,
        artifactVersion: typeof body.artifactVersion === 'string' && body.artifactVersion.trim() ? body.artifactVersion.trim().slice(0, 24) : existing[0].artifactVersion,
        region: typeof body.region === 'string' && body.region.trim() ? body.region.trim().slice(0, 40) : existing[0].region,
        language: typeof body.language === 'string' && body.language.trim() ? body.language.trim().slice(0, 40) : existing[0].language,
        description: body.description !== undefined ? String(body.description).slice(0, 600) : existing[0].description,
        maintenanceNote: body.maintenanceNote !== undefined ? body.maintenanceNote : existing[0].maintenanceNote,
        discordUrl: nextDiscordUrl,
        websiteUrl: nextWebsiteUrl,
        cfxCode: body.cfxCode !== undefined ? (body.cfxCode || null) : existing[0].cfxCode,
        publicStatusEnabled:
          typeof body.publicStatusEnabled === 'boolean'
            ? body.publicStatusEnabled
            : existing[0].publicStatusEnabled,
        publicDiagnosticsOptIn:
          typeof body.publicDiagnosticsOptIn === 'boolean'
            ? body.publicDiagnosticsOptIn
            : existing[0].publicDiagnosticsOptIn,
        anonymousReportingEnabled:
          typeof body.anonymousReportingEnabled === 'boolean'
            ? body.anonymousReportingEnabled
            : existing[0].anonymousReportingEnabled,
        publicIssuesEnabled:
          typeof body.publicIssuesEnabled === 'boolean'
            ? body.publicIssuesEnabled
            : existing[0].publicIssuesEnabled,
        monitoringConnected:
          typeof body.monitoringConnected === 'boolean'
            ? body.monitoringConnected
            : existing[0].monitoringConnected,
        backupStatus: body.backupStatus ?? existing[0].backupStatus,
        reportCommand: body.reportCommand ?? existing[0].reportCommand,
        lastDiagnosticAt: body.monitoringConnected ? new Date() : existing[0].lastDiagnosticAt,
      })
      .where(eq(servers.id, serverId))
      .returning();

    if (body.availability && body.availability !== existing[0].availability) {
      if (body.availability !== 'operational') {
        await emitPlatformEvent({
          eventType: 'ServerIncidentCreated',
          actorId: user.id,
          entityType: 'server',
          entityId: String(serverId),
          payload: { availability: body.availability },
        });
      }
      await dispatchDiscordAutomationWebhook({
        userId: existing[0].ownerId,
        serverId,
        eventKey: 'server_status_change',
        title: `Server Status Updated: ${updated.name} → ${String(body.availability).toUpperCase()}`,
        description: updated.maintenanceNote || `Availability changed from ${existing[0].availability} to ${body.availability}.`,
        color: body.availability === 'operational' ? 1094469 : 16098851,
        fields: [
          { name: 'Region', value: updated.region, inline: true },
          { name: 'Framework', value: updated.framework, inline: true },
        ],
      });
    }

    await recordAuditLog({
      actorUserId: user.id,
      action: 'SERVER_UPDATED',
      targetType: 'server',
      targetId: String(serverId),
      metadata: { availability: updated.availability },
    });

    return NextResponse.json({ server: updated });
  } catch (err) {
    if (classifyDatabaseSetupError(err)) {
      return NextResponse.json(
        { error: 'Supabase PostgreSQL setup is pending.', setupRequired: true },
        { status: 503 }
      );
    }
    logRouteError('Update server failed', err);
    return NextResponse.json({ error: 'Failed to update server' }, { status: 500 });
  }
}
