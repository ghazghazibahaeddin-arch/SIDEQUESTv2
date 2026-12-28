import { NextRequest, NextResponse } from 'next/server';
import crypto from 'node:crypto';
import { classifyDatabaseSetupError, db, isDatabaseConfigured } from '@/src/db/index.ts';
import {
  integrations,
  obsConnections,
  obsOverlayPresets,
  obsPairingSessions,
} from '@/src/db/schema.ts';
import { recordAuditLog } from '@/src/lib/auth.ts';
import { generatePrefixedSecret } from '@/src/lib/crypto-vault.ts';
import { createDefaultOverlayElements } from '@/src/lib/obs-streaming.ts';
import { checkEndpointRateLimit, extractClientIp, rateLimitHeaders } from '@/src/lib/rate-limit.ts';
import { resolveRequestOrigin } from '@/src/lib/oauth.ts';
import { parseJsonBody } from '@/src/lib/validation.ts';
import { and, eq } from 'drizzle-orm';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  try {
    const rl = await checkEndpointRateLimit({
      operation: 'obs_pair',
      ip: extractClientIp(req),
      maxRequests: 15,
      windowMs: 5 * 60_000,
      sensitivity: 'sensitive',
    });
    if (!rl.allowed) {
      return NextResponse.json(
        {
          error:
            rl.backend === 'unavailable'
              ? 'Rate limiting service unavailable for OBS pairing.'
              : 'Too many pairing attempts. Wait a few minutes.',
        },
        {
          status: rl.backend === 'unavailable' ? 503 : 429,
          headers: rateLimitHeaders(rl),
        }
      );
    }

    if (!isDatabaseConfigured()) {
      return NextResponse.json(
        { error: 'Supabase PostgreSQL setup is pending.', setupRequired: true },
        { status: 503 }
      );
    }

    const body = await parseJsonBody(req);
    if (!body) {
      return NextResponse.json({ error: 'Invalid JSON payload' }, { status: 400 });
    }
    const pairingCode = String(body.pairingCode || '').trim().toUpperCase();
    const deviceId = String(body.deviceId || '').trim().slice(0, 96);
    const deviceName = String(body.deviceName || 'SIDEQUEST OBS Bridge').trim().slice(0, 64);
    const platform = String(body.platform || 'win32').trim().slice(0, 24);
    const bridgeVersion = String(body.bridgeVersion || '1.1.0').trim().slice(0, 24);

    if (!pairingCode || !deviceId) {
      return NextResponse.json(
        { error: 'pairingCode and deviceId are required.' },
        { status: 400 }
      );
    }

    const [pairing] = await db
      .select()
      .from(obsPairingSessions)
      .where(eq(obsPairingSessions.pairingCode, pairingCode))
      .limit(1);

    if (!pairing) {
      return NextResponse.json({ error: 'Invalid pairing code.' }, { status: 404 });
    }
    if (pairing.status !== 'pending') {
      return NextResponse.json({ error: 'Pairing code has already been used or expired.' }, { status: 400 });
    }
    if (new Date(pairing.expiresAt).getTime() <= Date.now()) {
      await db
        .update(obsPairingSessions)
        .set({ status: 'expired' })
        .where(eq(obsPairingSessions.id, pairing.id));
      return NextResponse.json({ error: 'Pairing code expired. Generate a new one in Creator Hub.' }, { status: 400 });
    }

    const existingDevice = await db
      .select()
      .from(obsConnections)
      .where(eq(obsConnections.deviceId, deviceId))
      .limit(1);

    if (existingDevice.length > 0 && existingDevice[0].userId !== pairing.userId) {
      return NextResponse.json(
        { error: 'This OBS Bridge deviceId is already paired with another account.' },
        { status: 409 }
      );
    }

    const bridgeSecret = generatePrefixedSecret('sq_obs', 28);
    const overlayToken = `obs_ovl_${crypto.randomBytes(18).toString('hex')}`;
    const origin = resolveRequestOrigin(req);

    const connection = await db.transaction(async (tx) => {
      const [claimedPairing] = await tx
        .update(obsPairingSessions)
        .set({ status: 'claimed', claimedAt: new Date() })
        .where(and(eq(obsPairingSessions.id, pairing.id), eq(obsPairingSessions.status, 'pending')))
        .returning({ id: obsPairingSessions.id });
      if (!claimedPairing) {
        return null;
      }

      let conn;
      if (existingDevice.length > 0) {
        const nextOverlayToken = existingDevice[0].tokenRevokedAt
          ? overlayToken
          : existingDevice[0].overlayToken;
        const [updated] = await tx
          .update(obsConnections)
          .set({
            userId: pairing.userId,
            deviceName,
            platform,
            bridgeVersion,
            bridgeTokenHash: bridgeSecret.keyHash,
            overlayToken: nextOverlayToken,
            tokenRevokedAt: null,
            obsConnected: false,
            status: 'pending',
            lastError: null,
            updatedAt: new Date(),
          })
          .where(and(eq(obsConnections.id, existingDevice[0].id), eq(obsConnections.userId, pairing.userId)))
          .returning();
        conn = updated;
      } else {
        const [inserted] = await tx
          .insert(obsConnections)
          .values({
            userId: pairing.userId,
            deviceId,
            deviceName,
            platform,
            bridgeVersion,
            bridgeTokenHash: bridgeSecret.keyHash,
            overlayToken,
            obsConnected: false,
            status: 'pending',
          })
          .returning();
        conn = inserted;
      }

      // Ensure at least one default Overlay Preset exists for this creator
      const existingPresets = await tx
        .select({ id: obsOverlayPresets.id })
        .from(obsOverlayPresets)
        .where(eq(obsOverlayPresets.userId, pairing.userId))
        .limit(1);

      if (existingPresets.length === 0) {
        const accentColor = conn.overlaySettings?.accentColor || '#3B82F6';
        const [defaultPreset] = await tx
          .insert(obsOverlayPresets)
          .values({
            userId: pairing.userId,
            connectionId: conn.id,
            name: 'Default Live Overlay',
            slug: `default-${crypto.randomBytes(2).toString('hex')}`,
            presetToken: `obs_pre_${crypto.randomBytes(18).toString('hex')}`,
            isActive: true,
            isRevoked: false,
            canvasWidth: 1920,
            canvasHeight: 1080,
            themeMode: 'transparent',
            accentColor,
            fontFamily: 'Inter',
            elements: createDefaultOverlayElements(accentColor) as unknown as Record<string, unknown>,
          })
          .returning();

        await tx
          .update(obsConnections)
          .set({ activePresetId: defaultPreset.id })
          .where(eq(obsConnections.id, conn.id));
      }

      const existingInt = await tx
        .select()
        .from(integrations)
        .where(and(eq(integrations.userId, pairing.userId), eq(integrations.provider, 'OBS Studio Bridge')))
        .limit(1);

      if (existingInt.length > 0) {
        await tx
          .update(integrations)
          .set({
            status: 'pending',
            providerAccountId: conn.deviceId,
            providerUsername: deviceName,
            config: { platform, bridgeVersion, overlayUrl: `${origin}/overlay/obs/${conn.overlayToken}` },
            lastError: null,
          })
          .where(eq(integrations.id, existingInt[0].id));
      } else {
        await tx.insert(integrations).values({
          userId: pairing.userId,
          provider: 'OBS Studio Bridge',
          status: 'pending',
          providerAccountId: conn.deviceId,
          providerUsername: deviceName,
          scopes: ['obs:scene_read', 'obs:overlay_read', 'obs:telemetry_read'],
          config: { platform, bridgeVersion, overlayUrl: `${origin}/overlay/obs/${conn.overlayToken}` },
          dataDisclosure:
            'Local OBS Bridge keeps WebSocket port 4455 strictly on 127.0.0.1 and never sends your OBS password to SIDEQUEST.',
        });
      }

      return conn;
    });

    if (!connection) {
      return NextResponse.json({ error: 'Pairing code has already been used or expired.' }, { status: 400 });
    }

    await recordAuditLog({
      actorUserId: pairing.userId,
      action: 'OBS_BRIDGE_PAIRED',
      targetType: 'obs_connection',
      targetId: String(connection.id),
      metadata: { deviceName, platform, bridgeVersion },
    });

    return NextResponse.json(
      {
        ok: true,
        connectionId: connection.id,
        deviceId: connection.deviceId,
        deviceName: connection.deviceName,
        bridgeToken: bridgeSecret.plaintext,
        overlayToken: connection.overlayToken,
        overlayUrl: `${origin}/overlay/obs/${connection.overlayToken}`,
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
    console.error('OBS pair POST error:', err);
    return NextResponse.json({ error: 'Failed to pair OBS Bridge device' }, { status: 500 });
  }
}
