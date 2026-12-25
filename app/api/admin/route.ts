import { NextRequest, NextResponse } from 'next/server';
import { and, desc, eq, ilike, or } from 'drizzle-orm';
import { classifyDatabaseSetupError, db, isDatabaseConfigured } from '@/src/db/index.ts';
import {
  auditLogs,
  moderationReports,
  organizations,
  resourceEntitlements,
  resources,
  users,
} from '@/src/db/schema.ts';
import { recordAuditLog, verifyBearerUser } from '@/src/lib/auth.ts';
import { isModeratorRole, isPlatformAdmin, validateAdminRoleUpdate } from '@/src/lib/rbac.ts';
import { parseJsonBody, parsePositiveInt } from '@/src/lib/validation.ts';
import { logRouteError } from '@/src/lib/safe-log.ts';

export const dynamic = 'force-dynamic';

const MODERATION_AUDIT_ACTIONS = [
  'MODERATION_REPORT_REVIEWED',
  'USER_SUSPENDED',
  'USER_BANNED',
  'USER_REACTIVATED',
  'RESOURCE_DOWNLOAD_DENIED',
  'POST_DELETED',
  'COMMENT_DELETED',
];

export async function GET(req: NextRequest) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(
      { error: 'Supabase PostgreSQL setup is pending.', setupRequired: true },
      { status: 503 }
    );
  }
  const actor = await verifyBearerUser(req);
  if (!actor) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  }
  const isAdmin = isPlatformAdmin(actor.roles);
  const isMod = isModeratorRole(actor.roles);
  if (!isMod) {
    return NextResponse.json(
      { error: 'Platform moderation or administrator role required.' },
      { status: 403 }
    );
  }

  const section = req.nextUrl.searchParams.get('section') || 'overview';
  const q = (req.nextUrl.searchParams.get('q') || '').trim().slice(0, 80);

  try {
    if (section === 'users') {
      if (!isAdmin) {
        return NextResponse.json(
          { error: 'Only a SIDEQUEST Administrator can browse and manage platform user accounts.' },
          { status: 403 }
        );
      }
      const userRows = await db
        .select({
          id: users.id,
          displayName: users.displayName,
          handle: users.handle,
          email: users.email,
          emailVerified: users.emailVerified,
          roles: users.roles,
          accountStatus: users.accountStatus,
          statusReason: users.statusReason,
          statusUpdatedAt: users.statusUpdatedAt,
          createdAt: users.createdAt,
        })
        .from(users)
        .where(
          q
            ? or(
                ilike(users.email, `%${q}%`),
                ilike(users.handle, `%${q}%`),
                ilike(users.displayName, `%${q}%`)
              )
            : undefined
        )
        .orderBy(desc(users.createdAt))
        .limit(100);
      return NextResponse.json({ users: userRows, isAdmin: true });
    }

    if (section === 'audit') {
      const actionFilter = (req.nextUrl.searchParams.get('action') || '').trim().slice(0, 80);
      const logs = await db
        .select()
        .from(auditLogs)
        .where(
          isAdmin
            ? actionFilter
              ? eq(auditLogs.action, actionFilter)
              : undefined
            : actionFilter
            ? eq(auditLogs.action, actionFilter)
            : undefined
        )
        .orderBy(desc(auditLogs.createdAt))
        .limit(200);
      const scopedLogs = isAdmin
        ? logs
        : logs.filter((l) => MODERATION_AUDIT_ACTIONS.includes(l.action) || l.actorUserId === actor.id);
      return NextResponse.json({
        auditLogs: scopedLogs,
        scope: isAdmin ? 'platform_full' : 'moderation_scoped',
      });
    }

    if (section === 'reports') {
      const reports = await db
        .select()
        .from(moderationReports)
        .orderBy(desc(moderationReports.createdAt))
        .limit(100);
      return NextResponse.json({ moderationReports: reports });
    }

    // overview
    const [reports, logs, userList, entList] = await Promise.all([
      db.select().from(moderationReports).orderBy(desc(moderationReports.createdAt)).limit(50),
      db.select().from(auditLogs).orderBy(desc(auditLogs.createdAt)).limit(100),
      isAdmin
        ? db
            .select({
              id: users.id,
              displayName: users.displayName,
              handle: users.handle,
              email: users.email,
              emailVerified: users.emailVerified,
              roles: users.roles,
              accountStatus: users.accountStatus,
              statusReason: users.statusReason,
              statusUpdatedAt: users.statusUpdatedAt,
              createdAt: users.createdAt,
            })
            .from(users)
            .orderBy(desc(users.createdAt))
            .limit(50)
        : Promise.resolve([]),
      isAdmin
        ? db
            .select()
            .from(resourceEntitlements)
            .orderBy(desc(resourceEntitlements.createdAt))
            .limit(50)
        : Promise.resolve([]),
    ]);

    return NextResponse.json({
      isAdmin,
      isModerator: isMod,
      auditScope: isAdmin ? 'platform_full' : 'moderation_scoped',
      moderationReports: reports,
      auditLogs: isAdmin
        ? logs
        : logs.filter((l) => MODERATION_AUDIT_ACTIONS.includes(l.action) || l.actorUserId === actor.id),
      users: userList,
      entitlements: entList,
    });
  } catch (err) {
    if (classifyDatabaseSetupError(err)) {
      return NextResponse.json(
        { error: 'Migration 0011 is pending on this database.', setupRequired: true },
        { status: 503 }
      );
    }
    logRouteError('Platform Admin GET failed', err);
    return NextResponse.json({ error: 'Failed to load admin console data' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(
      { error: 'Supabase PostgreSQL setup is pending.', setupRequired: true },
      { status: 503 }
    );
  }
  const actor = await verifyBearerUser(req);
  if (!actor) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  }
  if (!isPlatformAdmin(actor.roles)) {
    return NextResponse.json(
      { error: 'Only a SIDEQUEST Administrator can execute platform administration actions.' },
      { status: 403 }
    );
  }

  try {
    const body = await parseJsonBody<Record<string, any>>(req);
    if (!body) {
      return NextResponse.json({ error: 'Invalid JSON request body' }, { status: 400 });
    }
    const action = String(body.action || '').trim();

    if (action === 'suspend_user' || action === 'ban_user' || action === 'reactivate_user') {
      const targetUserId = parsePositiveInt(body.userId);
      if (!targetUserId) {
        return NextResponse.json({ error: 'Valid userId required' }, { status: 400 });
      }
      if (targetUserId === actor.id && action !== 'reactivate_user') {
        return NextResponse.json(
          { error: 'Administrators cannot suspend or ban their own account.' },
          { status: 400 }
        );
      }
      const reason = String(body.reason || '').trim().slice(0, 500);
      if (action !== 'reactivate_user' && reason.length < 5) {
        return NextResponse.json(
          { error: 'A moderation reason (at least 5 characters) is required.' },
          { status: 400 }
        );
      }
      const [target] = await db.select().from(users).where(eq(users.id, targetUserId)).limit(1);
      if (!target) {
        return NextResponse.json({ error: 'Target user not found' }, { status: 404 });
      }
      if (
        action !== 'reactivate_user' &&
        target.roles.includes('SIDEQUEST Administrator') &&
        target.id !== actor.id
      ) {
        return NextResponse.json(
          { error: 'Cannot suspend or ban another SIDEQUEST Administrator without revoking admin role first.' },
          { status: 403 }
        );
      }
      const nextStatus =
        action === 'suspend_user' ? 'suspended' : action === 'ban_user' ? 'banned' : 'active';
      const [updated] = await db
        .update(users)
        .set({
          accountStatus: nextStatus,
          statusReason: reason || 'Reactivated by platform administrator',
          statusUpdatedAt: new Date(),
          statusUpdatedByUserId: actor.id,
          updatedAt: new Date(),
        })
        .where(eq(users.id, targetUserId))
        .returning({
          id: users.id,
          displayName: users.displayName,
          handle: users.handle,
          email: users.email,
          roles: users.roles,
          accountStatus: users.accountStatus,
          statusReason: users.statusReason,
          statusUpdatedAt: users.statusUpdatedAt,
        });

      const auditAction =
        action === 'suspend_user'
          ? 'USER_SUSPENDED'
          : action === 'ban_user'
          ? 'USER_BANNED'
          : 'USER_REACTIVATED';

      await recordAuditLog({
        actorUserId: actor.id,
        action: auditAction,
        targetType: 'user',
        targetId: String(targetUserId),
        metadata: {
          previousStatus: target.accountStatus,
          nextStatus,
          reason: updated.statusReason,
          at: new Date().toISOString(),
        },
      });

      return NextResponse.json({ user: updated });
    }

    if (action === 'update_user_roles') {
      const targetUserId = parsePositiveInt(body.userId);
      if (!targetUserId) {
        return NextResponse.json({ error: 'Valid userId required' }, { status: 400 });
      }
      const [target] = await db.select().from(users).where(eq(users.id, targetUserId)).limit(1);
      if (!target) {
        return NextResponse.json({ error: 'Target user not found' }, { status: 404 });
      }
      const validation = validateAdminRoleUpdate({
        actorId: actor.id,
        actorRoles: actor.roles,
        targetUserId,
        targetCurrentRoles: target.roles,
        nextRoles: body.roles,
      });
      if (!validation.ok) {
        return NextResponse.json({ error: validation.error }, { status: validation.status });
      }
      const reason = String(body.reason || 'Role updated by administrator').trim().slice(0, 500);
      const [updated] = await db
        .update(users)
        .set({ roles: validation.roles, updatedAt: new Date() })
        .where(eq(users.id, targetUserId))
        .returning({
          id: users.id,
          displayName: users.displayName,
          handle: users.handle,
          email: users.email,
          roles: users.roles,
          accountStatus: users.accountStatus,
        });

      await recordAuditLog({
        actorUserId: actor.id,
        action: 'USER_ROLES_UPDATED',
        targetType: 'user',
        targetId: String(targetUserId),
        metadata: {
          previousRoles: target.roles,
          nextRoles: validation.roles,
          reason,
          at: new Date().toISOString(),
        },
      });

      return NextResponse.json({ user: updated });
    }

    if (action === 'grant_resource_entitlement') {
      const resourceId = parsePositiveInt(body.resourceId);
      const userId = body.userId ? parsePositiveInt(body.userId) : null;
      const organizationId = body.organizationId ? parsePositiveInt(body.organizationId) : null;
      if (!resourceId || (!userId && !organizationId)) {
        return NextResponse.json(
          { error: 'Valid resourceId and either userId or organizationId are required.' },
          { status: 400 }
        );
      }
      const [resCheck] = await db.select({ id: resources.id }).from(resources).where(eq(resources.id, resourceId)).limit(1);
      if (!resCheck) {
        return NextResponse.json({ error: 'Resource not found' }, { status: 404 });
      }
      if (userId) {
        const [uCheck] = await db.select({ id: users.id }).from(users).where(eq(users.id, userId)).limit(1);
        if (!uCheck) return NextResponse.json({ error: 'User not found' }, { status: 404 });
      }
      if (organizationId) {
        const [oCheck] = await db.select({ id: organizations.id }).from(organizations).where(eq(organizations.id, organizationId)).limit(1);
        if (!oCheck) return NextResponse.json({ error: 'Organization not found' }, { status: 404 });
      }
      const expiresAt = body.expiresAt ? new Date(String(body.expiresAt)) : null;
      if (expiresAt && Number.isNaN(expiresAt.getTime())) {
        return NextResponse.json({ error: 'Invalid expiresAt timestamp' }, { status: 400 });
      }
      const reason = String(body.reason || 'Granted by platform administrator').trim().slice(0, 500);
      const [ent] = await db
        .insert(resourceEntitlements)
        .values({
          resourceId,
          userId,
          organizationId,
          source: 'admin_grant',
          status: 'active',
          grantedByUserId: actor.id,
          reason,
          expiresAt,
        })
        .returning();

      await recordAuditLog({
        actorUserId: actor.id,
        organizationId,
        action: 'RESOURCE_ENTITLEMENT_GRANTED',
        targetType: 'resource_entitlement',
        targetId: String(ent.id),
        metadata: { resourceId, userId, organizationId, expiresAt: expiresAt?.toISOString() ?? null, reason },
      });

      return NextResponse.json({ entitlement: ent }, { status: 201 });
    }

    if (action === 'revoke_resource_entitlement') {
      const entitlementId = parsePositiveInt(body.entitlementId);
      if (!entitlementId) {
        return NextResponse.json({ error: 'Valid entitlementId required' }, { status: 400 });
      }
      const [existing] = await db
        .select()
        .from(resourceEntitlements)
        .where(eq(resourceEntitlements.id, entitlementId))
        .limit(1);
      if (!existing) {
        return NextResponse.json({ error: 'Entitlement not found' }, { status: 404 });
      }
      const [updated] = await db
        .update(resourceEntitlements)
        .set({ status: 'revoked', revokedAt: new Date() })
        .where(and(eq(resourceEntitlements.id, entitlementId)))
        .returning();
      await recordAuditLog({
        actorUserId: actor.id,
        organizationId: existing.organizationId,
        action: 'RESOURCE_ENTITLEMENT_REVOKED',
        targetType: 'resource_entitlement',
        targetId: String(entitlementId),
        metadata: { resourceId: existing.resourceId, userId: existing.userId, reason: String(body.reason || 'Revoked by administrator').slice(0, 500) },
      });
      return NextResponse.json({ entitlement: updated });
    }

    return NextResponse.json({ error: 'Unsupported admin action' }, { status: 400 });
  } catch (err) {
    if (classifyDatabaseSetupError(err)) {
      return NextResponse.json(
        { error: 'Migration 0011 is pending on this database.', setupRequired: true },
        { status: 503 }
      );
    }
    logRouteError('Platform Admin POST failed', err);
    return NextResponse.json({ error: 'Failed to execute admin action' }, { status: 500 });
  }
}
