import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { classifyDatabaseSetupError, db, isDatabaseConfigured } from '@/src/db/index.ts';
import {
  integrations,
  obsConnections,
  obsControlCommands,
  obsStreamSessions,
} from '@/src/db/schema.ts';
import { findBridgeByBearer } from '@/src/lib/obs-bridge-auth.ts';
import { sanitizeObsTelemetry } from '@/src/lib/obs-streaming.ts';
import { checkEndpointRateLimit, extractClientIp, rateLimitHeaders } from '@/src/lib/rate-limit.ts';
import { resolveRequestOrigin } from '@/src/lib/oauth.ts';
import { enforceQuotaGate } from '@/src/lib/billing/quota-store.ts';
import { parseJsonBody } from '@/src/lib/validation.ts';
import { and, desc, eq, gte, lt } from 'drizzle-orm';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(
      { error: 'Supabase PostgreSQL setup is pending.', setupRequired: true },
      { status: 503 }
    );
  }
  try {
    const conn = await findBridgeByBearer(req);
    if (!conn) {
      return NextResponse.json({ error: 'Invalid or disconnected OBS Bridge token' }, { status: 401 });
    }

    const rl = await checkEndpointRateLimit({
      operation: 'obs_sync',
      ip: extractClientIp(req),
      userId: conn.userId,
      deviceKey: `obs:${conn.id}`,
      maxRequests: 120,
      ipMaxRequests: 240,
      windowMs: 60_000,
      sensitivity: 'standard',
    });
    if (!rl.allowed) {
      return NextResponse.json(
        { error: 'Rate limit exceeded' },
        { status: 429, headers: rateLimitHeaders(rl) }
      );
    }

    const body = await parseJsonBody(req);
    if (!body) {
      return NextResponse.json({ error: 'Invalid JSON payload' }, { status: 400 });
    }
    const obsConnected = Boolean(body.obsConnected);
    const obsWebsocketVersion = String(body.obsWebsocketVersion || '5.x').slice(0, 32);
    const currentScene = String(body.currentScene || '').slice(0, 120);
    const scenes = Array.isArray(body.scenes)
      ? body.scenes.slice(0, 60).map((s: unknown) => String(s).slice(0, 100))
      : conn.scenes;
    const isStreaming = Boolean(body.isStreaming);
    const isRecording = Boolean(body.isRecording);
    const lastError = body.lastError ? String(body.lastError).slice(0, 240) : null;
    const nextStatus = obsConnected ? 'connected' : lastError ? 'error' : 'pending';
    const origin = resolveRequestOrigin(req);

    const telemetry = body.telemetry ? sanitizeObsTelemetry(body.telemetry) : conn.telemetry;

    const [updated] = await db
      .update(obsConnections)
      .set({
        obsConnected,
        obsWebsocketVersion,
        currentScene,
        scenes,
        isStreaming,
        isRecording,
        telemetry,
        lastError,
        status: nextStatus,
        lastHeartbeatAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(obsConnections.id, conn.id))
      .returning();

    // Serialize live session lifecycle per connection using a FOR UPDATE lock to prevent duplicate live sessions
    const toNonNeg = (v: unknown) => {
      const n = Number(v ?? 0);
      return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
    };
    const droppedNow =
      toNonNeg(telemetry?.outputSkippedFrames) + toNonNeg(telemetry?.renderSkippedFrames);

    const quotaBlocked: { status: number; body: Record<string, unknown> } | null = await db.transaction(async (tx) => {
      await tx
        .select({ id: obsConnections.id })
        .from(obsConnections)
        .where(eq(obsConnections.id, conn.id))
        .for('update');

      const [liveSession] = await tx
        .select()
        .from(obsStreamSessions)
        .where(and(eq(obsStreamSessions.connectionId, conn.id), eq(obsStreamSessions.status, 'live')))
        .orderBy(desc(obsStreamSessions.startedAt))
        .limit(1);

      if (obsConnected && isStreaming) {
        const fpsSample =
          typeof telemetry?.fps === 'number' && Number.isFinite(telemetry.fps) && telemetry.fps > 0
            ? telemetry.fps
            : null;
        const cpuSample =
          typeof telemetry?.cpuUsage === 'number' && Number.isFinite(telemetry.cpuUsage) && telemetry.cpuUsage >= 0
            ? telemetry.cpuUsage
            : null;
        const bitrateSample = toNonNeg(telemetry?.streamBitrateKbps);

        if (liveSession) {
          const scenesSet = new Set(liveSession.scenesUsed || []);
          if (currentScene) scenesSet.add(currentScene);
          const prevFps = Number(liveSession.avgFps || 0) || 0;
          const prevFpsCount = Math.max(0, Number(liveSession.fpsSampleCount || (prevFps > 0 ? 1 : 0)));
          const prevFpsSum = Number(liveSession.fpsSampleSum || (prevFps > 0 ? prevFps * prevFpsCount : 0));
          const nextFpsCount = fpsSample !== null ? prevFpsCount + 1 : prevFpsCount;
          const nextFpsSum = fpsSample !== null ? prevFpsSum + fpsSample : prevFpsSum;
          const nextFps =
            nextFpsCount > 0 ? Math.round((nextFpsSum / nextFpsCount) * 10) / 10 : prevFps;

          const prevCpu = Number(liveSession.peakCpuUsage || 0) || 0;
          const nextCpu = cpuSample !== null ? Math.max(prevCpu, cpuSample) : prevCpu;

          const prevBitrate = Number(liveSession.avgBitrateKbps || 0) || 0;
          const prevBitrateCount = Math.max(0, Number(liveSession.bitrateSampleCount || (prevBitrate > 0 ? 1 : 0)));
          const prevBitrateSum = Number(liveSession.bitrateSampleSum || (prevBitrate > 0 ? prevBitrate * prevBitrateCount : 0));
          const nextBitrateCount = bitrateSample > 0 ? prevBitrateCount + 1 : prevBitrateCount;
          const nextBitrateSum = bitrateSample > 0 ? prevBitrateSum + bitrateSample : prevBitrateSum;
          const nextBitrate =
            nextBitrateCount > 0 ? Math.round(nextBitrateSum / nextBitrateCount) : prevBitrate;

          const elapsedSec = Math.max(
            liveSession.durationSec,
            toNonNeg(telemetry?.streamDurationSec),
            Math.round((Date.now() - new Date(liveSession.startedAt).getTime()) / 1000)
          );
          await tx
            .update(obsStreamSessions)
            .set({
              durationSec: elapsedSec,
              avgFps: String(nextFps),
              fpsSampleSum: nextFpsSum,
              fpsSampleCount: nextFpsCount,
              avgBitrateKbps: nextBitrate,
              bitrateSampleSum: nextBitrateSum,
              bitrateSampleCount: nextBitrateCount,
              peakDroppedFrames: Math.max(liveSession.peakDroppedFrames, droppedNow),
              peakCpuUsage: String(nextCpu),
              scenesUsed: Array.from(scenesSet).slice(0, 40),
              updatedAt: new Date(),
            })
            .where(eq(obsStreamSessions.id, liveSession.id));
        } else {
          // Item #29: Use a true persistent UUID per distinct OBS stream session
          const sessionUuid =
            typeof body?.sessionId === 'string' && /^[A-Za-z0-9_-]{8,80}$/.test(body.sessionId.trim())
              ? body.sessionId.trim()
              : crypto.randomUUID();
          const obsQuota = await enforceQuotaGate({
            workspaceType: 'personal',
            workspaceId: conn.userId,
            actorUserId: conn.userId,
            metric: 'obs_sessions',
            delta: 1,
            operationId: `obs_session:${conn.id}:${sessionUuid}`,
            reason: `Start OBS Bridge live session on ${conn.deviceName}`,
            notifyUserId: conn.userId,
            metadata: { connectionId: conn.id, sessionUuid },
          });
          if (!obsQuota.allowed) {
            return { status: obsQuota.status, body: obsQuota.body as Record<string, unknown> };
          } else {
            try {
              await tx.insert(obsStreamSessions).values({
                userId: conn.userId,
                connectionId: conn.id,
                sessionUuid,
                status: 'live',
                durationSec: toNonNeg(telemetry?.streamDurationSec),
                avgFps: String(fpsSample ?? 0),
                fpsSampleSum: fpsSample ?? 0,
                fpsSampleCount: fpsSample !== null ? 1 : 0,
                avgBitrateKbps: bitrateSample,
                bitrateSampleSum: bitrateSample,
                bitrateSampleCount: bitrateSample > 0 ? 1 : 0,
                peakDroppedFrames: droppedNow,
                peakCpuUsage: String(cpuSample ?? 0),
                scenesUsed: currentScene ? [currentScene] : [],
              });
            } catch (insertErr) {
              const code =
                (insertErr as { code?: string; cause?: { code?: string } })?.code ||
                (insertErr as { cause?: { code?: string } })?.cause?.code;
              if (code !== '23505') throw insertErr;
            }
          }
        }
      } else if (liveSession && (!isStreaming || !obsConnected)) {
        const now = new Date();
        const elapsedSec = Math.max(
          liveSession.durationSec,
          Math.round((now.getTime() - new Date(liveSession.startedAt).getTime()) / 1000)
        );
        await tx
          .update(obsStreamSessions)
          .set({
            status: 'ended',
            endedAt: now,
            durationSec: elapsedSec,
            updatedAt: now,
          })
          .where(eq(obsStreamSessions.id, liveSession.id));
      }
      return null;
    });

    // Apply execution outcomes reported back by the desktop Bridge
    if (Array.isArray(body.commandResults)) {
      for (const item of body.commandResults.slice(0, 10)) {
        const cmdId = Number(item?.commandId);
        if (!Number.isInteger(cmdId) || cmdId <= 0) continue;
        const nextCmdStatus = item?.status === 'executed' ? 'executed' : 'failed';
        await db
          .update(obsControlCommands)
          .set({
            status: nextCmdStatus,
            resultMessage: String(item?.message || '').slice(0, 240),
            executedAt: new Date(),
          })
          .where(
            and(
              eq(obsControlCommands.id, cmdId),
              eq(obsControlCommands.connectionId, conn.id),
              eq(obsControlCommands.status, 'pending')
            )
          );
      }
    }

    // Expire stale commands older than 60s
    const cutoff = new Date(Date.now() - 60_000);
    await db
      .update(obsControlCommands)
      .set({ status: 'expired', resultMessage: 'Command expired before Bridge sync.' })
      .where(
        and(
          eq(obsControlCommands.connectionId, conn.id),
          eq(obsControlCommands.status, 'pending'),
          lt(obsControlCommands.createdAt, cutoff)
        )
      );

    const pendingCommands = obsConnected
      ? await db
          .select({
            id: obsControlCommands.id,
            commandType: obsControlCommands.commandType,
            payload: obsControlCommands.payload,
            createdAt: obsControlCommands.createdAt,
          })
          .from(obsControlCommands)
          .where(
            and(
              eq(obsControlCommands.connectionId, conn.id),
              eq(obsControlCommands.status, 'pending'),
              gte(obsControlCommands.createdAt, cutoff)
            )
          )
          .orderBy(obsControlCommands.createdAt)
          .limit(5)
      : [];

    const effectiveError = quotaBlocked
      ? String(quotaBlocked.body?.error || 'OBS session quota exceeded').slice(0, 240)
      : lastError;

    await db
      .update(integrations)
      .set({
        status: nextStatus,
        lastSyncAt: new Date(),
        lastError: effectiveError,
        config: {
          platform: updated.platform,
          bridgeVersion: updated.bridgeVersion,
          currentScene,
          sceneCount: String(scenes.length),
          obsConnected: String(obsConnected),
          overlayUrl: updated.tokenRevokedAt ? '' : `${origin}/overlay/obs/${updated.overlayToken}`,
        },
      })
      .where(and(eq(integrations.userId, updated.userId), eq(integrations.provider, 'OBS Studio Bridge')));

    if (quotaBlocked) {
      return NextResponse.json(
        {
          ...quotaBlocked.body,
          syncProcessed: true,
          overlayUrl: updated.tokenRevokedAt ? null : `${origin}/overlay/obs/${updated.overlayToken}`,
          pendingCommands,
        },
        { status: quotaBlocked.status }
      );
    }

    return NextResponse.json({
      ok: true,
      status: updated.status,
      obsConnected: updated.obsConnected,
      currentScene: updated.currentScene,
      overlayUrl: updated.tokenRevokedAt ? null : `${origin}/overlay/obs/${updated.overlayToken}`,
      overlaySettings: updated.overlaySettings,
      controlPermissions: updated.controlPermissions,
      pendingCommands,
    });
  } catch (err) {
    if (classifyDatabaseSetupError(err)) {
      return NextResponse.json(
        { error: 'Supabase PostgreSQL setup is pending.', setupRequired: true },
        { status: 503 }
      );
    }
    console.error('OBS sync POST error:', err);
    return NextResponse.json({ error: 'Failed to process OBS sync' }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(
      { error: 'Supabase PostgreSQL setup is pending.', setupRequired: true },
      { status: 503 }
    );
  }
  try {
    const conn = await findBridgeByBearer(req);
    if (!conn) {
      return NextResponse.json({ error: 'Invalid or already disconnected bridge token' }, { status: 401 });
    }

    const now = new Date();
    await db
      .update(obsConnections)
      .set({
        status: 'disconnected',
        obsConnected: false,
        isStreaming: false,
        isRecording: false,
        tokenRevokedAt: now,
        updatedAt: now,
      })
      .where(eq(obsConnections.id, conn.id));

    await db
      .update(obsStreamSessions)
      .set({ status: 'ended', endedAt: now })
      .where(and(eq(obsStreamSessions.connectionId, conn.id), eq(obsStreamSessions.status, 'live')));

    await db
      .update(integrations)
      .set({ status: 'disconnected', lastError: null })
      .where(and(eq(integrations.userId, conn.userId), eq(integrations.provider, 'OBS Studio Bridge')));

    return NextResponse.json({ ok: true, disconnected: true });
  } catch (err) {
    if (classifyDatabaseSetupError(err)) {
      return NextResponse.json(
        { error: 'Supabase PostgreSQL setup is pending.', setupRequired: true },
        { status: 503 }
      );
    }
    console.error('OBS sync DELETE error:', err);
    return NextResponse.json({ error: 'Failed to disconnect OBS Bridge' }, { status: 500 });
  }
}
