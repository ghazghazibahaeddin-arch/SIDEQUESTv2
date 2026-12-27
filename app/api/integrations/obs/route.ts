import { NextRequest, NextResponse } from 'next/server';
import crypto from 'node:crypto';
import { classifyDatabaseSetupError, db, isDatabaseConfigured } from '@/src/db/index.ts';
import {
  integrations,
  obsConnections,
  obsControlCommands,
  obsCreatorAlerts,
  obsOverlayPresets,
  obsPairingSessions,
  obsStreamSessions,
} from '@/src/db/schema.ts';
import { verifyBearerUser, recordAuditLog } from '@/src/lib/auth.ts';
import {
  ALLOWED_OBS_ALERT_EVENTS,
  createDefaultOverlayElements,
  sanitizeControlPermissions,
  sanitizeOverlayElements,
  validateObsCommandAgainstPermissions,
} from '@/src/lib/obs-streaming.ts';
import { resolveRequestOrigin } from '@/src/lib/oauth.ts';
import { parseJsonBody, parsePositiveInt } from '@/src/lib/validation.ts';
import { and, desc, eq, sql } from 'drizzle-orm';

export const dynamic = 'force-dynamic';

function slugifyPresetName(name: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  const suffix = crypto.randomBytes(2).toString('hex');
  return `${base || 'overlay'}-${suffix}`;
}

export async function GET(req: NextRequest) {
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
    const origin = resolveRequestOrigin(req);
    const [connections, pairings, presets, commands, sessions, alerts] = await Promise.all([
      db
        .select()
        .from(obsConnections)
        .where(eq(obsConnections.userId, user.id))
        .orderBy(desc(obsConnections.updatedAt)),
      db
        .select()
        .from(obsPairingSessions)
        .where(eq(obsPairingSessions.userId, user.id))
        .orderBy(desc(obsPairingSessions.createdAt))
        .limit(8),
      db
        .select()
        .from(obsOverlayPresets)
        .where(eq(obsOverlayPresets.userId, user.id))
        .orderBy(desc(obsOverlayPresets.updatedAt)),
      db
        .select()
        .from(obsControlCommands)
        .where(eq(obsControlCommands.userId, user.id))
        .orderBy(desc(obsControlCommands.createdAt))
        .limit(15),
      db
        .select()
        .from(obsStreamSessions)
        .where(eq(obsStreamSessions.userId, user.id))
        .orderBy(desc(obsStreamSessions.startedAt))
        .limit(15),
      db
        .select()
        .from(obsCreatorAlerts)
        .where(eq(obsCreatorAlerts.creatorUserId, user.id))
        .orderBy(desc(obsCreatorAlerts.triggeredAt))
        .limit(25),
    ]);

    const safeConnections = connections.map((c) => ({
      id: c.id,
      userId: c.userId,
      deviceId: c.deviceId,
      deviceName: c.deviceName,
      platform: c.platform,
      bridgeVersion: c.bridgeVersion,
      overlayToken: c.overlayToken,
      overlayUrl: c.tokenRevokedAt ? null : `${origin}/overlay/obs/${c.overlayToken}`,
      obsConnected: c.obsConnected,
      obsWebsocketVersion: c.obsWebsocketVersion,
      currentScene: c.currentScene,
      scenes: c.scenes,
      isStreaming: c.isStreaming,
      isRecording: c.isRecording,
      overlaySettings: c.overlaySettings,
      telemetry: c.telemetry,
      controlPermissions: c.controlPermissions,
      tokenRevokedAt: c.tokenRevokedAt,
      activePresetId: c.activePresetId,
      status: c.status,
      lastHeartbeatAt: c.lastHeartbeatAt,
      lastError: c.lastError,
      createdAt: c.createdAt,
      updatedAt: c.updatedAt,
    }));

    const safePresets = presets.map((p) => ({
      ...p,
      overlayUrl: p.isRevoked ? null : `${origin}/overlay/obs/${p.presetToken}`,
    }));

    return NextResponse.json({
      ok: true,
      connections: safeConnections,
      pairingSessions: pairings,
      presets: safePresets,
      commands,
      sessions,
      alerts,
    });
  } catch (err) {
    if (classifyDatabaseSetupError(err)) {
      return NextResponse.json(
        { error: 'Supabase PostgreSQL setup is pending.', setupRequired: true },
        { status: 503 }
      );
    }
    console.error('OBS GET error:', err);
    return NextResponse.json({ error: 'Failed to load OBS connections' }, { status: 500 });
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
    const action = String(body.action || '');
    const origin = resolveRequestOrigin(req);

    if (action === 'create_pairing') {
      const deviceName = String(body.deviceName || 'Creator Windows PC').trim().slice(0, 60) || 'Creator PC';
      await db
        .update(obsPairingSessions)
        .set({ status: 'expired' })
        .where(and(eq(obsPairingSessions.userId, user.id), eq(obsPairingSessions.status, 'pending')));

      const raw = crypto.randomBytes(4).toString('hex').toUpperCase();
      const pairingCode = `SQ-${raw.slice(0, 4)}-${raw.slice(4, 8)}`;
      const expiresAt = new Date(Date.now() + 10 * 60 * 1000);

      const [session] = await db
        .insert(obsPairingSessions)
        .values({
          userId: user.id,
          pairingCode,
          deviceName,
          status: 'pending',
          expiresAt,
        })
        .returning();

      await recordAuditLog({
        actorUserId: user.id,
        action: 'OBS_PAIRING_CODE_CREATED',
        targetType: 'obs_pairing',
        targetId: String(session.id),
        metadata: { deviceName },
      });

      return NextResponse.json({ ok: true, pairingSession: session }, { status: 201 });
    }

    // Preset CRUD (works even before pairing an OBS desktop bridge so creators can build overlays anytime)
    if (action === 'create_preset') {
      const name = String(body.name || 'Live Stream Overlay').trim().slice(0, 64) || 'Live Stream Overlay';
      const accentColor =
        typeof body.accentColor === 'string' && /^#[0-9A-Fa-f]{6}$/.test(body.accentColor)
          ? body.accentColor
          : '#3B82F6';
      const themeMode = ['transparent', 'dark', 'glass'].includes(String(body.themeMode || ''))
        ? String(body.themeMode)
        : 'transparent';
      const fontFamily = String(body.fontFamily || 'Inter').trim().slice(0, 40) || 'Inter';
      const elements = sanitizeOverlayElements(
        body.elements,
        accentColor,
        createDefaultOverlayElements(accentColor)
      );
      const connectionId = parsePositiveInt(body.connectionId) ?? null;
      if (connectionId) {
        const [ownedConn] = await db
          .select({ id: obsConnections.id })
          .from(obsConnections)
          .where(and(eq(obsConnections.id, connectionId), eq(obsConnections.userId, user.id)))
          .limit(1);
        if (!ownedConn) {
          return NextResponse.json({ error: 'Target OBS connection not found' }, { status: 404 });
        }
      }

      const presetToken = `obs_pre_${crypto.randomBytes(18).toString('hex')}`;
      const created = await db.transaction(async (tx) => {
        await tx.execute(sql`SELECT pg_advisory_xact_lock(71001, ${user.id})`);
        const existing = await tx
          .select({ id: obsOverlayPresets.id })
          .from(obsOverlayPresets)
          .where(eq(obsOverlayPresets.userId, user.id));
        const setActive = body.isActive === true || existing.length === 0;
        if (setActive && existing.length > 0) {
          await tx
            .update(obsOverlayPresets)
            .set({ isActive: false })
            .where(eq(obsOverlayPresets.userId, user.id));
        }

        const [row] = await tx
          .insert(obsOverlayPresets)
          .values({
            userId: user.id,
            connectionId,
            name,
            slug: slugifyPresetName(name),
            presetToken,
            isActive: setActive,
            isRevoked: false,
            canvasWidth: 1920,
            canvasHeight: 1080,
            themeMode,
            accentColor,
            fontFamily,
            elements: elements as unknown as Record<string, unknown>,
          })
          .returning();

        if (setActive) {
          await tx
            .update(obsConnections)
            .set({ activePresetId: row.id, updatedAt: new Date() })
            .where(eq(obsConnections.userId, user.id));
        }
        return row;
      });

      return NextResponse.json(
        {
          ok: true,
          preset: {
            ...created,
            overlayUrl: `${origin}/overlay/obs/${created.presetToken}`,
          },
        },
        { status: 201 }
      );
    }

    if (
      action === 'update_preset' ||
      action === 'delete_preset' ||
      action === 'activate_preset' ||
      action === 'rotate_preset_token' ||
      action === 'revoke_preset_token'
    ) {
      const presetId = parsePositiveInt(body.presetId);
      if (!presetId) {
        return NextResponse.json({ error: 'presetId is required' }, { status: 400 });
      }
      const [preset] = await db
        .select()
        .from(obsOverlayPresets)
        .where(and(eq(obsOverlayPresets.id, presetId), eq(obsOverlayPresets.userId, user.id)))
        .limit(1);
      if (!preset) {
        return NextResponse.json({ error: 'Overlay preset not found' }, { status: 404 });
      }

      if (action === 'delete_preset') {
        await db
          .update(obsConnections)
          .set({ activePresetId: null })
          .where(and(eq(obsConnections.userId, user.id), eq(obsConnections.activePresetId, preset.id)));
        await db.delete(obsOverlayPresets).where(eq(obsOverlayPresets.id, preset.id));
        return NextResponse.json({ ok: true, deletedPresetId: preset.id });
      }

      if (action === 'activate_preset') {
        const activated = await db.transaction(async (tx) => {
          await tx.execute(sql`SELECT pg_advisory_xact_lock(71001, ${user.id})`);
          await tx
            .update(obsOverlayPresets)
            .set({ isActive: false })
            .where(eq(obsOverlayPresets.userId, user.id));
          const [row] = await tx
            .update(obsOverlayPresets)
            .set({ isActive: true, updatedAt: new Date() })
            .where(and(eq(obsOverlayPresets.id, preset.id), eq(obsOverlayPresets.userId, user.id)))
            .returning();
          await tx
            .update(obsConnections)
            .set({ activePresetId: row.id, updatedAt: new Date() })
            .where(eq(obsConnections.userId, user.id));
          return row;
        });
        return NextResponse.json({
          ok: true,
          preset: {
            ...activated,
            overlayUrl: activated.isRevoked ? null : `${origin}/overlay/obs/${activated.presetToken}`,
          },
        });
      }

      if (action === 'rotate_preset_token') {
        const nextToken = `obs_pre_${crypto.randomBytes(18).toString('hex')}`;
        const [updated] = await db
          .update(obsOverlayPresets)
          .set({ presetToken: nextToken, isRevoked: false, updatedAt: new Date() })
          .where(eq(obsOverlayPresets.id, preset.id))
          .returning();
        await recordAuditLog({
          actorUserId: user.id,
          action: 'OBS_PRESET_TOKEN_ROTATED',
          targetType: 'obs_overlay_preset',
          targetId: String(preset.id),
        });
        return NextResponse.json({
          ok: true,
          preset: {
            ...updated,
            overlayUrl: `${origin}/overlay/obs/${updated.presetToken}`,
          },
        });
      }

      if (action === 'revoke_preset_token') {
        const [updated] = await db
          .update(obsOverlayPresets)
          .set({ isRevoked: true, updatedAt: new Date() })
          .where(eq(obsOverlayPresets.id, preset.id))
          .returning();
        await recordAuditLog({
          actorUserId: user.id,
          action: 'OBS_PRESET_TOKEN_REVOKED',
          targetType: 'obs_overlay_preset',
          targetId: String(preset.id),
        });
        return NextResponse.json({
          ok: true,
          preset: { ...updated, overlayUrl: null },
        });
      }

      // update_preset
      const accentColor =
        typeof body.accentColor === 'string' && /^#[0-9A-Fa-f]{6}$/.test(body.accentColor)
          ? body.accentColor
          : preset.accentColor;
      const currentDefaults = sanitizeOverlayElements(preset.elements, accentColor);
      const nextElements = body.elements
        ? sanitizeOverlayElements(body.elements, accentColor, currentDefaults)
        : currentDefaults;
      const nextName =
        typeof body.name === 'string' && body.name.trim()
          ? body.name.trim().slice(0, 64)
          : preset.name;
      const nextThemeMode =
        typeof body.themeMode === 'string' && ['transparent', 'dark', 'glass'].includes(body.themeMode)
          ? body.themeMode
          : preset.themeMode;
      const nextFont =
        typeof body.fontFamily === 'string' && body.fontFamily.trim()
          ? body.fontFamily.trim().slice(0, 40)
          : preset.fontFamily;

      const [updated] = await db
        .update(obsOverlayPresets)
        .set({
          name: nextName,
          themeMode: nextThemeMode,
          accentColor,
          fontFamily: nextFont,
          elements: nextElements as unknown as Record<string, unknown>,
          updatedAt: new Date(),
        })
        .where(eq(obsOverlayPresets.id, preset.id))
        .returning();

      return NextResponse.json({
        ok: true,
        preset: {
          ...updated,
          overlayUrl: updated.isRevoked ? null : `${origin}/overlay/obs/${updated.presetToken}`,
        },
      });
    }

    if (action === 'trigger_creator_alert') {
      const requestedType = String(body.eventType || 'creator_announcement');
      if (!(ALLOWED_OBS_ALERT_EVENTS as readonly string[]).includes(requestedType)) {
        return NextResponse.json({ error: 'Unsupported SIDEQUEST alert eventType' }, { status: 400 });
      }
      const title = String(body.title || 'Live Announcement').trim().slice(0, 80);
      const message = String(body.message || '').trim().slice(0, 200);
      if (!title || !message) {
        return NextResponse.json({ error: 'Alert title and message are required' }, { status: 400 });
      }
      const accentColor =
        typeof body.accentColor === 'string' && /^#[0-9A-Fa-f]{6}$/.test(body.accentColor)
          ? body.accentColor
          : '#3B82F6';

      const [created] = await db
        .insert(obsCreatorAlerts)
        .values({
          creatorUserId: user.id,
          eventType: requestedType,
          actorName: user.displayName,
          title,
          message,
          metadata: { source: 'creator_hub', accentColor },
        })
        .returning();

      return NextResponse.json({ ok: true, alert: created }, { status: 201 });
    }

    if (action === 'end_stream_session') {
      const sessionId = parsePositiveInt(body.sessionId);
      if (!sessionId) {
        return NextResponse.json({ error: 'sessionId is required' }, { status: 400 });
      }
      const [sess] = await db
        .select()
        .from(obsStreamSessions)
        .where(and(eq(obsStreamSessions.id, sessionId), eq(obsStreamSessions.userId, user.id)))
        .limit(1);
      if (!sess) {
        return NextResponse.json({ error: 'Stream session not found' }, { status: 404 });
      }
      const now = new Date();
      const elapsedSec = Math.max(
        sess.durationSec,
        Math.round((now.getTime() - new Date(sess.startedAt).getTime()) / 1000)
      );
      const [updated] = await db
        .update(obsStreamSessions)
        .set({ status: 'ended', endedAt: now, durationSec: elapsedSec })
        .where(eq(obsStreamSessions.id, sess.id))
        .returning();
      return NextResponse.json({ ok: true, session: updated });
    }

    const connectionId = parsePositiveInt(body.connectionId) ?? 0;
    const targetQuery = connectionId
      ? and(eq(obsConnections.id, connectionId), eq(obsConnections.userId, user.id))
      : eq(obsConnections.userId, user.id);

    const [conn] = await db
      .select()
      .from(obsConnections)
      .where(targetQuery)
      .orderBy(desc(obsConnections.updatedAt))
      .limit(1);

    if (!conn) {
      return NextResponse.json({ error: 'OBS Bridge connection not found' }, { status: 404 });
    }

    if (action === 'update_overlay_settings') {
      const nextSettings = {
        showChallengeAlerts:
          typeof body.showChallengeAlerts === 'boolean'
            ? body.showChallengeAlerts
            : conn.overlaySettings.showChallengeAlerts,
        showLeaderboard:
          typeof body.showLeaderboard === 'boolean'
            ? body.showLeaderboard
            : conn.overlaySettings.showLeaderboard,
        showSubmissionFeed:
          typeof body.showSubmissionFeed === 'boolean'
            ? body.showSubmissionFeed
            : conn.overlaySettings.showSubmissionFeed,
        campaignSlug:
          body.campaignSlug !== undefined
            ? body.campaignSlug
              ? String(body.campaignSlug).slice(0, 80)
              : null
            : conn.overlaySettings.campaignSlug,
        accentColor:
          typeof body.accentColor === 'string' && /^#[0-9A-Fa-f]{6}$/.test(body.accentColor)
            ? body.accentColor
            : conn.overlaySettings.accentColor,
      };

      const [updated] = await db
        .update(obsConnections)
        .set({ overlaySettings: nextSettings, updatedAt: new Date() })
        .where(eq(obsConnections.id, conn.id))
        .returning();

      return NextResponse.json({
        ok: true,
        connection: {
          ...updated,
          bridgeTokenHash: undefined,
          overlayUrl: updated.tokenRevokedAt ? null : `${origin}/overlay/obs/${updated.overlayToken}`,
        },
      });
    }

    if (action === 'update_control_permissions') {
      const nextPerms = sanitizeControlPermissions(body.controlPermissions ?? body, conn.controlPermissions);
      const [updated] = await db
        .update(obsConnections)
        .set({ controlPermissions: nextPerms, updatedAt: new Date() })
        .where(eq(obsConnections.id, conn.id))
        .returning();

      await recordAuditLog({
        actorUserId: user.id,
        action: 'OBS_CONTROL_PERMISSIONS_UPDATED',
        targetType: 'obs_connection',
        targetId: String(conn.id),
        metadata: nextPerms as unknown as Record<string, unknown>,
      });

      return NextResponse.json({
        ok: true,
        controlPermissions: updated.controlPermissions,
      });
    }

    if (action === 'queue_obs_command') {
      if (conn.status === 'disconnected') {
        return NextResponse.json(
          { error: 'OBS Bridge connection is disconnected. Reconnect the desktop Bridge first.' },
          { status: 400 }
        );
      }
      if (!conn.obsConnected) {
        return NextResponse.json(
          { error: 'OBS Studio is not currently connected to the local Bridge.' },
          { status: 400 }
        );
      }

      const commandType = String(body.commandType || '');
      const payload =
        body.payload && typeof body.payload === 'object' && !Array.isArray(body.payload)
          ? (body.payload as Record<string, unknown>)
          : {};

      const validation = validateObsCommandAgainstPermissions({
        commandType,
        payload,
        permissions: conn.controlPermissions,
        knownScenes: conn.scenes,
        knownSceneItems: conn.telemetry?.sceneItems || [],
      });

      if (!validation.allowed) {
        return NextResponse.json({ error: validation.reason }, { status: 403 });
      }

      const [queued] = await db
        .insert(obsControlCommands)
        .values({
          connectionId: conn.id,
          userId: user.id,
          commandType: validation.commandType,
          payload: validation.sanitizedPayload,
          status: 'pending',
        })
        .returning();

      await recordAuditLog({
        actorUserId: user.id,
        action: 'OBS_COMMAND_QUEUED',
        targetType: 'obs_control_command',
        targetId: String(queued.id),
        metadata: {
          commandType: validation.commandType,
          payload: validation.sanitizedPayload,
        },
      });

      return NextResponse.json({ ok: true, command: queued }, { status: 201 });
    }

    if (action === 'rotate_overlay_token') {
      const nextOverlayToken = `obs_ovl_${crypto.randomBytes(18).toString('hex')}`;
      const [updated] = await db
        .update(obsConnections)
        .set({ overlayToken: nextOverlayToken, tokenRevokedAt: null, updatedAt: new Date() })
        .where(eq(obsConnections.id, conn.id))
        .returning();

      await recordAuditLog({
        actorUserId: user.id,
        action: 'OBS_OVERLAY_TOKEN_ROTATED',
        targetType: 'obs_connection',
        targetId: String(conn.id),
      });

      return NextResponse.json({
        ok: true,
        overlayToken: updated.overlayToken,
        overlayUrl: `${origin}/overlay/obs/${updated.overlayToken}`,
      });
    }

    if (action === 'revoke_overlay_token') {
      const now = new Date();
      await db
        .update(obsConnections)
        .set({ tokenRevokedAt: now, updatedAt: now })
        .where(eq(obsConnections.id, conn.id));

      await recordAuditLog({
        actorUserId: user.id,
        action: 'OBS_OVERLAY_TOKEN_REVOKED',
        targetType: 'obs_connection',
        targetId: String(conn.id),
      });

      return NextResponse.json({
        ok: true,
        revoked: true,
        tokenRevokedAt: now.toISOString(),
      });
    }

    if (action === 'disconnect_device') {
      const [updated] = await db
        .update(obsConnections)
        .set({
          status: 'disconnected',
          obsConnected: false,
          isStreaming: false,
          isRecording: false,
          tokenRevokedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(obsConnections.id, conn.id))
        .returning();

      await db
        .update(integrations)
        .set({ status: 'disconnected', lastError: null })
        .where(and(eq(integrations.userId, user.id), eq(integrations.provider, 'OBS Studio Bridge')));

      await recordAuditLog({
        actorUserId: user.id,
        action: 'OBS_BRIDGE_DISCONNECTED',
        targetType: 'obs_connection',
        targetId: String(conn.id),
      });

      return NextResponse.json({ ok: true, disconnected: true, status: updated.status });
    }

    return NextResponse.json({ error: 'Unsupported OBS action' }, { status: 400 });
  } catch (err) {
    if (classifyDatabaseSetupError(err)) {
      return NextResponse.json(
        { error: 'Supabase PostgreSQL setup is pending.', setupRequired: true },
        { status: 503 }
      );
    }
    console.error('OBS POST error:', err);
    return NextResponse.json({ error: 'Failed to process OBS request' }, { status: 500 });
  }
}
