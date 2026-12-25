import { NextRequest, NextResponse } from 'next/server';
import { classifyDatabaseSetupError, db, isDatabaseConfigured } from '@/src/db/index.ts';
import {
  obsAutomationRules,
  obsClipMarkers,
  obsConnections,
  obsProductionProfiles,
  obsProductionTasks,
} from '@/src/db/schema.ts';
import { recordAuditLog, verifyBearerUser } from '@/src/lib/auth.ts';
import { parseJsonBody, parsePositiveInt, sanitizeHttpUrl } from '@/src/lib/validation.ts';
import { logRouteError } from '@/src/lib/safe-log.ts';
import { and, desc, eq } from 'drizzle-orm';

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
    const [profiles, rules, markers, tasks] = await Promise.all([
      db.select().from(obsProductionProfiles).where(eq(obsProductionProfiles.userId, user.id)).orderBy(desc(obsProductionProfiles.createdAt)),
      db.select().from(obsAutomationRules).where(eq(obsAutomationRules.userId, user.id)).orderBy(desc(obsAutomationRules.createdAt)),
      db.select().from(obsClipMarkers).where(eq(obsClipMarkers.userId, user.id)).orderBy(desc(obsClipMarkers.createdAt)),
      db.select().from(obsProductionTasks).where(eq(obsProductionTasks.userId, user.id)).orderBy(desc(obsProductionTasks.createdAt)),
    ]);
    return NextResponse.json({ ok: true, profiles, rules, markers, tasks });
  } catch (err) {
    if (classifyDatabaseSetupError(err)) {
      return NextResponse.json({ ok: true, setupRequired: true, profiles: [], rules: [], markers: [], tasks: [] });
    }
    logRouteError('OBS extras GET failed', err);
    return NextResponse.json({ error: 'Failed to load OBS studio data' }, { status: 500 });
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
    if (action === 'create_profile') {
      const name = String(body.name || '').trim().slice(0, 80);
      if (name.length < 2) return NextResponse.json({ error: 'Profile name is required.' }, { status: 400 });
      let connectionId: number | null = null;
      if (body.connectionId !== undefined && body.connectionId !== null && String(body.connectionId).trim() !== '') {
        connectionId = parsePositiveInt(body.connectionId);
        if (!connectionId) {
          return NextResponse.json({ error: 'Valid connectionId required.' }, { status: 400 });
        }
        const [ownedConn] = await db
          .select({ id: obsConnections.id })
          .from(obsConnections)
          .where(and(eq(obsConnections.id, connectionId), eq(obsConnections.userId, user.id)))
          .limit(1);
        if (!ownedConn) {
          return NextResponse.json({ error: 'OBS connection not found or unauthorized.' }, { status: 404 });
        }
      }
      const [created] = await db.insert(obsProductionProfiles).values({
        userId: user.id,
        connectionId,
        name,
        presetType: String(body.presetType || 'fivem_rp').slice(0, 40),
        targetPlatform: String(body.targetPlatform || 'twitch').slice(0, 40),
        resolution: String(body.resolution || '1920x1080').slice(0, 20),
        fps: Math.max(24, Math.min(120, Number(body.fps || 60) || 60)),
        bitrateKbps: Math.max(1000, Math.min(25000, Number(body.bitrateKbps || 6000) || 6000)),
        defaultScene: String(body.defaultScene || '').slice(0, 80),
        notes: String(body.notes || '').slice(0, 400),
      }).returning();
      await recordAuditLog({ actorUserId: user.id, action: 'OBS_PROFILE_CREATED', targetType: 'obs_profile', targetId: String(created.id) });
      return NextResponse.json({ ok: true, profile: created }, { status: 201 });
    }

    if (action === 'create_rule') {
      const name = String(body.name || '').trim().slice(0, 80);
      const triggerEvent = String(body.triggerEvent || 'stream_started').slice(0, 60);
      const actionType = String(body.actionType || 'notify_discord').slice(0, 60);
      if (name.length < 2) return NextResponse.json({ error: 'Rule name is required.' }, { status: 400 });
      const [created] = await db.insert(obsAutomationRules).values({
        userId: user.id,
        name,
        triggerEvent,
        actionType,
        actionTarget: String(body.actionTarget || '').slice(0, 120),
        cooldownSec: Math.max(5, Math.min(3600, Number(body.cooldownSec || 30) || 30)),
        enabled: body.enabled !== false,
      }).returning();
      return NextResponse.json({ ok: true, rule: created }, { status: 201 });
    }

    if (action === 'toggle_rule') {
      const id = parsePositiveInt(body.id);
      if (!id) return NextResponse.json({ error: 'Valid rule id required.' }, { status: 400 });
      const [updated] = await db.update(obsAutomationRules)
        .set({ enabled: Boolean(body.enabled) })
        .where(and(eq(obsAutomationRules.id, id), eq(obsAutomationRules.userId, user.id)))
        .returning();
      if (!updated) {
        return NextResponse.json({ error: 'Rule not found or unauthorized.' }, { status: 404 });
      }
      return NextResponse.json({ ok: true, rule: updated });
    }

    if (action === 'create_marker') {
      const title = String(body.title || '').trim().slice(0, 120);
      const allowedKinds = new Set(['recording_marker', 'twitch_clip', 'youtube_timestamp', 'draft']);
      const markerKind = allowedKinds.has(String(body.markerKind)) ? String(body.markerKind) : 'recording_marker';
      if (title.length < 2) return NextResponse.json({ error: 'Marker title is required.' }, { status: 400 });
      const safeSourceUrl = body.sourceUrl ? sanitizeHttpUrl(body.sourceUrl, 300) : null;
      const [created] = await db.insert(obsClipMarkers).values({
        userId: user.id,
        markerKind,
        title,
        timestampSec: Math.max(0, Math.min(86400, Number(body.timestampSec || 0) || 0)),
        sourceUrl: safeSourceUrl,
        notes: String(body.notes || '').slice(0, 400),
      }).returning();
      return NextResponse.json({ ok: true, marker: created }, { status: 201 });
    }

    if (action === 'create_task') {
      const title = String(body.title || '').trim().slice(0, 140);
      if (title.length < 2) return NextResponse.json({ error: 'Task title is required.' }, { status: 400 });
      const [created] = await db.insert(obsProductionTasks).values({
        userId: user.id,
        title,
        assigneeLabel: String(body.assigneeLabel || '').slice(0, 60),
        priority: ['low', 'normal', 'high'].includes(String(body.priority)) ? String(body.priority) : 'normal',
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
      const [updated] = await db.update(obsProductionTasks)
        .set({ status })
        .where(and(eq(obsProductionTasks.id, id), eq(obsProductionTasks.userId, user.id)))
        .returning();
      if (!updated) {
        return NextResponse.json({ error: 'Task not found or unauthorized.' }, { status: 404 });
      }
      return NextResponse.json({ ok: true, task: updated });
    }

    if (action === 'delete_item') {
      const id = parsePositiveInt(body.id);
      const entity = String(body.entity || '');
      if (!id) return NextResponse.json({ error: 'Valid id required.' }, { status: 400 });
      let deletedRows: { id: number }[] = [];
      if (entity === 'profile') {
        deletedRows = await db.delete(obsProductionProfiles).where(and(eq(obsProductionProfiles.id, id), eq(obsProductionProfiles.userId, user.id))).returning({ id: obsProductionProfiles.id });
      } else if (entity === 'rule') {
        deletedRows = await db.delete(obsAutomationRules).where(and(eq(obsAutomationRules.id, id), eq(obsAutomationRules.userId, user.id))).returning({ id: obsAutomationRules.id });
      } else if (entity === 'marker') {
        deletedRows = await db.delete(obsClipMarkers).where(and(eq(obsClipMarkers.id, id), eq(obsClipMarkers.userId, user.id))).returning({ id: obsClipMarkers.id });
      } else if (entity === 'task') {
        deletedRows = await db.delete(obsProductionTasks).where(and(eq(obsProductionTasks.id, id), eq(obsProductionTasks.userId, user.id))).returning({ id: obsProductionTasks.id });
      } else {
        return NextResponse.json({ error: 'Unknown entity' }, { status: 400 });
      }
      if (deletedRows.length === 0) {
        return NextResponse.json({ error: 'Item not found or unauthorized.' }, { status: 404 });
      }
      return NextResponse.json({ ok: true, deletedId: id });
    }

    return NextResponse.json({ error: 'Unsupported action' }, { status: 400 });
  } catch (err) {
    if (classifyDatabaseSetupError(err)) {
      return NextResponse.json({ error: 'Run migration 0017_connect_growth_studio.sql first.', setupRequired: true }, { status: 503 });
    }
    logRouteError('OBS extras POST failed', err);
    return NextResponse.json({ error: 'OBS studio action failed' }, { status: 500 });
  }
}
