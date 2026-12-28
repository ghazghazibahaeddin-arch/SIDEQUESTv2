import { NextRequest, NextResponse } from 'next/server';
import { and, desc, eq, or } from 'drizzle-orm';
import { classifyDatabaseSetupError, db, isDatabaseConfigured } from '@/src/db/index.ts';
import {
  communities,
  communityMembers,
  notifications,
  organizationMembers,
  organizations,
  servers,
  workspaceUpgradeRequests,
} from '@/src/db/schema.ts';
import { recordAuditLog, verifyBearerUser } from '@/src/lib/auth.ts';
import { resolvePlanById } from '@/src/lib/billing/catalog.ts';
import { logRouteError } from '@/src/lib/safe-log.ts';
import { parseJsonBody, parsePositiveInt } from '@/src/lib/validation.ts';

export const dynamic = 'force-dynamic';

const VALID_WS_TYPES = new Set(['server', 'community', 'organization']);

async function resolveWorkspaceAccess(
  userId: number,
  workspaceType: string,
  workspaceId: number
): Promise<{ exists: boolean; allowed: boolean; ownerId: number; name: string }> {
  if (workspaceType === 'server') {
    const [srv] = await db
      .select({ ownerId: servers.ownerId, organizationId: servers.organizationId, name: servers.name })
      .from(servers)
      .where(eq(servers.id, workspaceId))
      .limit(1);
    if (!srv) return { exists: false, allowed: false, ownerId: 0, name: '' };
    if (srv.ownerId === userId) return { exists: true, allowed: true, ownerId: srv.ownerId, name: srv.name };
    let isOrgSeat = false;
    if (srv.organizationId) {
      const [mem] = await db
        .select({ id: organizationMembers.id })
        .from(organizationMembers)
        .where(and(eq(organizationMembers.organizationId, srv.organizationId), eq(organizationMembers.userId, userId)))
        .limit(1);
      isOrgSeat = Boolean(mem);
    }
    return { exists: true, allowed: isOrgSeat, ownerId: srv.ownerId, name: srv.name };
  }
  if (workspaceType === 'community') {
    const [comm] = await db
      .select({ ownerId: communities.ownerId, name: communities.name })
      .from(communities)
      .where(eq(communities.id, workspaceId))
      .limit(1);
    if (!comm) return { exists: false, allowed: false, ownerId: 0, name: '' };
    if (comm.ownerId === userId) return { exists: true, allowed: true, ownerId: comm.ownerId, name: comm.name };
    const [cMem] = await db
      .select({ role: communityMembers.role, status: communityMembers.status })
      .from(communityMembers)
      .where(and(eq(communityMembers.communityId, workspaceId), eq(communityMembers.userId, userId)))
      .limit(1);
    const isModSeat = Boolean(cMem && cMem.status === 'active' && cMem.role === 'moderator');
    return { exists: true, allowed: isModSeat, ownerId: comm.ownerId, name: comm.name };
  }
  if (workspaceType === 'organization') {
    const [org] = await db
      .select({ ownerId: organizations.ownerId, name: organizations.name })
      .from(organizations)
      .where(eq(organizations.id, workspaceId))
      .limit(1);
    if (!org) return { exists: false, allowed: false, ownerId: 0, name: '' };
    if (org.ownerId === userId) return { exists: true, allowed: true, ownerId: org.ownerId, name: org.name };
    const [mem] = await db
      .select({ id: organizationMembers.id })
      .from(organizationMembers)
      .where(and(eq(organizationMembers.organizationId, workspaceId), eq(organizationMembers.userId, userId)))
      .limit(1);
    return { exists: true, allowed: Boolean(mem), ownerId: org.ownerId, name: org.name };
  }
  return { exists: false, allowed: false, ownerId: 0, name: '' };
}

export async function GET(req: NextRequest) {
  const user = await verifyBearerUser(req);
  if (!user) {
    return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
  }
  if (!isDatabaseConfigured()) {
    return NextResponse.json({ setupRequired: true, requests: [] }, { status: 200 });
  }
  try {
    const rows = await db
      .select()
      .from(workspaceUpgradeRequests)
      .where(
        or(
          eq(workspaceUpgradeRequests.ownerUserId, user.id),
          eq(workspaceUpgradeRequests.requesterUserId, user.id)
        )
      )
      .orderBy(desc(workspaceUpgradeRequests.createdAt))
      .limit(100);
    return NextResponse.json({ requests: rows });
  } catch (err) {
    const pgCode =
      (err as { code?: string; cause?: { code?: string } })?.code ||
      (err as { cause?: { code?: string } })?.cause?.code;
    if (pgCode === '42P01' || classifyDatabaseSetupError(err)) {
      return NextResponse.json({ setupRequired: true, migration: 'supabase/migrations/0021_go_fix_deep_hardening.sql', requests: [] }, { status: 200 });
    }
    logRouteError('Upgrade request GET failed', err);
    return NextResponse.json({ error: 'Failed to load upgrade requests.' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const user = await verifyBearerUser(req);
  if (!user) {
    return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
  }
  if (!isDatabaseConfigured()) {
    return NextResponse.json({ error: 'Database setup pending.', setupRequired: true }, { status: 503 });
  }
  const body = await parseJsonBody<Record<string, unknown>>(req);
  const workspaceType = String(body?.workspaceType || '').trim();
  const workspaceId = parsePositiveInt(body?.workspaceId);
  const targetPlanId = String(body?.targetPlanId || '').trim();
  const reason = typeof body?.reason === 'string' ? body.reason.trim().slice(0, 500) : '';

  if (!VALID_WS_TYPES.has(workspaceType) || !workspaceId) {
    return NextResponse.json({ error: 'Valid workspaceType (server|community|organization) and workspaceId are required.' }, { status: 400 });
  }
  const plan = resolvePlanById(targetPlanId);
  if (!plan || plan.planId === 'free') {
    return NextResponse.json({ error: 'Valid paid targetPlanId is required.' }, { status: 400 });
  }

  try {
    const ws = await resolveWorkspaceAccess(user.id, workspaceType, workspaceId);
    if (!ws.exists) {
      return NextResponse.json({ error: 'Workspace not found.' }, { status: 404 });
    }
    if (!ws.allowed) {
      return NextResponse.json({ error: 'You are not a member of this workspace.' }, { status: 403 });
    }

    const [created] = await db
      .insert(workspaceUpgradeRequests)
      .values({
        workspaceType,
        workspaceId,
        requesterUserId: user.id,
        ownerUserId: ws.ownerId,
        targetPlanId: plan.planId,
        reason,
        status: 'pending',
      })
      .returning();

    await db.insert(notifications).values({
      userId: ws.ownerId,
      type: 'billing_upgrade_request',
      title: `Upgrade requested for ${ws.name}`,
      body: `@${user.handle} requested upgrading ${workspaceType} "${ws.name}" to ${plan.name}${reason ? `: ${reason}` : '.'}`,
      linkPath: '/billing',
    });

    await recordAuditLog({
      actorUserId: user.id,
      action: 'WORKSPACE_UPGRADE_REQUESTED',
      targetType: workspaceType,
      targetId: String(workspaceId),
      metadata: { requestId: created.id, targetPlanId: plan.planId, ownerUserId: ws.ownerId },
    });

    return NextResponse.json({ ok: true, request: created }, { status: 201 });
  } catch (err) {
    const pgCode =
      (err as { code?: string; cause?: { code?: string } })?.code ||
      (err as { cause?: { code?: string } })?.cause?.code;
    if (pgCode === '42P01' || classifyDatabaseSetupError(err)) {
      return NextResponse.json(
        {
          error: 'Upgrade requests require migration 0021_go_fix_deep_hardening.sql to be applied.',
          setupRequired: true,
          migration: 'supabase/migrations/0021_go_fix_deep_hardening.sql',
        },
        { status: 503 }
      );
    }
    logRouteError('Upgrade request POST failed', err);
    return NextResponse.json({ error: 'Failed to submit upgrade request.' }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  const user = await verifyBearerUser(req);
  if (!user) {
    return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
  }
  if (!isDatabaseConfigured()) {
    return NextResponse.json({ error: 'Database setup pending.', setupRequired: true }, { status: 503 });
  }
  const body = await parseJsonBody<Record<string, unknown>>(req);
  const requestId = parsePositiveInt(body?.requestId);
  const decision = String(body?.decision || '').trim();
  if (!requestId || (decision !== 'approved' && decision !== 'declined')) {
    return NextResponse.json({ error: 'Valid requestId and decision (approved|declined) are required.' }, { status: 400 });
  }
  try {
    const [updated] = await db
      .update(workspaceUpgradeRequests)
      .set({
        status: decision,
        decidedByUserId: user.id,
        decidedAt: new Date(),
      })
      .where(
        and(
          eq(workspaceUpgradeRequests.id, requestId),
          eq(workspaceUpgradeRequests.ownerUserId, user.id),
          eq(workspaceUpgradeRequests.status, 'pending')
        )
      )
      .returning();
    if (!updated) {
      return NextResponse.json({ error: 'Pending upgrade request not found for your owned workspaces.' }, { status: 404 });
    }
    await db.insert(notifications).values({
      userId: updated.requesterUserId,
      type: 'billing_upgrade_decision',
      title: `Upgrade request ${decision}`,
      body: `The workspace owner ${decision} your request to upgrade ${updated.workspaceType} #${updated.workspaceId} to ${updated.targetPlanId}.`,
      linkPath: '/billing',
    });
    await recordAuditLog({
      actorUserId: user.id,
      action: `WORKSPACE_UPGRADE_REQUEST_${decision.toUpperCase()}`,
      targetType: updated.workspaceType,
      targetId: String(updated.workspaceId),
      metadata: { requestId: updated.id, targetPlanId: updated.targetPlanId },
    });
    return NextResponse.json({ ok: true, request: updated });
  } catch (err) {
    const pgCode =
      (err as { code?: string; cause?: { code?: string } })?.code ||
      (err as { cause?: { code?: string } })?.cause?.code;
    if (pgCode === '42P01' || classifyDatabaseSetupError(err)) {
      return NextResponse.json(
        { error: 'Upgrade requests require migration 0021_go_fix_deep_hardening.sql to be applied.', setupRequired: true },
        { status: 503 }
      );
    }
    logRouteError('Upgrade request PATCH failed', err);
    return NextResponse.json({ error: 'Failed to update upgrade request.' }, { status: 500 });
  }
}
