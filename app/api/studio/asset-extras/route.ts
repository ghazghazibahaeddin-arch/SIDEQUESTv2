import { NextRequest, NextResponse } from 'next/server';
import { classifyDatabaseSetupError, db, isDatabaseConfigured } from '@/src/db/index.ts';
import { assetProjects, assetRequests, assetTasks, servers } from '@/src/db/schema.ts';
import { recordAuditLog, verifyBearerUser } from '@/src/lib/auth.ts';
import { canEditAssetMetadata, resolveUserAccessScope } from '@/src/lib/rbac.ts';
import { parseJsonBody, parsePositiveInt } from '@/src/lib/validation.ts';
import { logRouteError } from '@/src/lib/safe-log.ts';
import { desc, eq, inArray, or } from 'drizzle-orm';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json({ error: 'Database setup pending.', setupRequired: true }, { status: 503 });
  }
  const user = await verifyBearerUser(req);
  if (!user) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  }
  try {
    const scope = await resolveUserAccessScope(user.id);
    const accessibleIds = Array.from(scope.accessibleAssetIds);
    const taskFilter =
      accessibleIds.length > 0
        ? or(inArray(assetTasks.assetProjectId, accessibleIds), eq(assetTasks.createdByUserId, user.id))
        : eq(assetTasks.createdByUserId, user.id);
    const [requests, tasks] = await Promise.all([
      db.select().from(assetRequests).orderBy(desc(assetRequests.createdAt)).limit(50),
      db.select().from(assetTasks).where(taskFilter).orderBy(desc(assetTasks.createdAt)).limit(100),
    ]);
    return NextResponse.json({
      ok: true,
      requests,
      tasks,
      escrowDisclaimer: 'SIDEQUEST does NOT hold escrow funds for Server Asset Requests. Coordinate agreements directly with creators.',
    });
  } catch (err) {
    if (classifyDatabaseSetupError(err)) {
      return NextResponse.json({
        ok: true,
        setupRequired: true,
        requests: [],
        tasks: [],
        escrowDisclaimer: 'SIDEQUEST does NOT hold escrow funds for Server Asset Requests. Coordinate agreements directly with creators.',
      });
    }
    logRouteError('Asset extras GET failed', err);
    return NextResponse.json({ error: 'Failed to load asset requests and tasks' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json({ error: 'Database setup pending.', setupRequired: true }, { status: 503 });
  }
  const user = await verifyBearerUser(req);
  if (!user) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  }
  const body = await parseJsonBody(req);
  if (!body) {
    return NextResponse.json({ error: 'Invalid JSON payload' }, { status: 400 });
  }
  const action = String(body.action || '');

  try {
    if (action === 'create_request') {
      const title = String(body.title || '').trim().slice(0, 120);
      const brief = String(body.brief || '').trim().slice(0, 1500);
      if (title.length < 3 || brief.length < 10) {
        return NextResponse.json({ error: 'Title (3+ chars) and brief (10+ chars) are required.' }, { status: 400 });
      }
      let serverId: number | null = null;
      if (body.serverId !== undefined && body.serverId !== null && String(body.serverId).trim() !== '') {
        serverId = parsePositiveInt(body.serverId);
        if (!serverId) {
          return NextResponse.json({ error: 'Valid serverId is required.' }, { status: 400 });
        }
        const [srv] = await db.select({ id: servers.id }).from(servers).where(eq(servers.id, serverId)).limit(1);
        if (!srv) {
          return NextResponse.json({ error: 'Referenced server not found.' }, { status: 404 });
        }
      }
      const [created] = await db.insert(assetRequests).values({
        requesterUserId: user.id,
        serverId,
        title,
        assetType: String(body.assetType || 'MLO').slice(0, 32),
        framework: String(body.framework || 'Qbox').slice(0, 32),
        budgetNote: String(body.budgetNote || '').slice(0, 80),
        brief,
        status: 'open',
      }).returning();
      await recordAuditLog({ actorUserId: user.id, action: 'ASSET_REQUEST_CREATED', targetType: 'asset_request', targetId: String(created.id) });
      return NextResponse.json({ ok: true, request: created }, { status: 201 });
    }

    if (action === 'create_task') {
      const assetProjectId = parsePositiveInt(body.assetProjectId);
      const title = String(body.title || '').trim().slice(0, 140);
      if (!assetProjectId || title.length < 2) {
        return NextResponse.json({ error: 'Valid assetProjectId and task title required.' }, { status: 400 });
      }
      const [proj] = await db
        .select({ id: assetProjects.id, ownerId: assetProjects.ownerId, organizationId: assetProjects.organizationId })
        .from(assetProjects)
        .where(eq(assetProjects.id, assetProjectId))
        .limit(1);
      if (!proj) {
        return NextResponse.json({ error: 'Asset project not found.' }, { status: 404 });
      }
      if (!(await canEditAssetMetadata(user.id, proj))) {
        return NextResponse.json({ error: 'You do not have permission to add tasks to this asset project.' }, { status: 403 });
      }
      const [created] = await db.insert(assetTasks).values({
        assetProjectId,
        createdByUserId: user.id,
        title,
        assigneeLabel: String(body.assigneeLabel || '').slice(0, 60),
        status: 'todo',
      }).returning();
      return NextResponse.json({ ok: true, task: created }, { status: 201 });
    }

    if (action === 'update_task_status') {
      const id = parsePositiveInt(body.id);
      const status = String(body.status || 'todo');
      if (!id || !['todo', 'in_progress', 'done'].includes(status)) {
        return NextResponse.json({ error: 'Valid id and status required.' }, { status: 400 });
      }
      const [existing] = await db
        .select()
        .from(assetTasks)
        .where(eq(assetTasks.id, id))
        .limit(1);
      if (!existing) {
        return NextResponse.json({ error: 'Task not found.' }, { status: 404 });
      }
      let authorized = existing.createdByUserId === user.id;
      if (!authorized) {
        const [proj] = await db
          .select({ id: assetProjects.id, ownerId: assetProjects.ownerId, organizationId: assetProjects.organizationId })
          .from(assetProjects)
          .where(eq(assetProjects.id, existing.assetProjectId))
          .limit(1);
        if (proj) {
          authorized = await canEditAssetMetadata(user.id, proj);
        }
      }
      if (!authorized) {
        return NextResponse.json({ error: 'Not authorized to update this task.' }, { status: 403 });
      }
      const [updated] = await db.update(assetTasks)
        .set({ status })
        .where(eq(assetTasks.id, id))
        .returning();
      return NextResponse.json({ ok: true, task: updated });
    }

    return NextResponse.json({ error: 'Unsupported action' }, { status: 400 });
  } catch (err) {
    if (classifyDatabaseSetupError(err)) {
      return NextResponse.json({ error: 'Run migration 0017_connect_growth_studio.sql first.', setupRequired: true }, { status: 503 });
    }
    logRouteError('Asset extras POST failed', err);
    return NextResponse.json({ error: 'Failed to process asset studio action' }, { status: 500 });
  }
}
