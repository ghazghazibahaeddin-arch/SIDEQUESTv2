import { NextRequest, NextResponse } from 'next/server';
import { and, desc, eq } from 'drizzle-orm';
import { classifyDatabaseSetupError, db, isDatabaseConfigured } from '@/src/db/index.ts';
import {
  auditLogs,
  blenderSessions,
  integrations,
  obsConnections,
  users,
  youtubeConnections,
} from '@/src/db/schema.ts';
import { recordAuditLog, verifyBearerUser } from '@/src/lib/auth.ts';
import { sanitizePlayerPassPrivacy } from '@/src/lib/player-pass.ts';
import { CURRENT_POLICY_VERSION } from '@/src/lib/legal.ts';
import { parseJsonBody, parsePositiveInt } from '@/src/lib/validation.ts';
import { logRouteError } from '@/src/lib/safe-log.ts';

export const dynamic = 'force-dynamic';

const VALID_MSG_PRIVACY = new Set(['everyone', 'friends', 'followed', 'nobody']);

export async function GET(req: NextRequest) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json({
      policyVersion: CURRENT_POLICY_VERSION,
      authenticated: false,
      setupRequired: true,
    });
  }

  const user = await verifyBearerUser(req);
  if (!user) {
    return NextResponse.json({
      policyVersion: CURRENT_POLICY_VERSION,
      authenticated: false,
      acceptance: null,
      privacy: null,
      connections: [],
    });
  }

  try {
    const [latestAccept, oauthRows, ytRows, obsRows, blenderRows] = await Promise.all([
      db
        .select({
          createdAt: auditLogs.createdAt,
          metadata: auditLogs.metadata,
        })
        .from(auditLogs)
        .where(
          and(
            eq(auditLogs.actorUserId, user.id),
            eq(auditLogs.action, 'LEGAL_POLICY_ACCEPTED')
          )
        )
        .orderBy(desc(auditLogs.createdAt))
        .limit(1),
      db
        .select({
          id: integrations.id,
          provider: integrations.provider,
          providerUsername: integrations.providerUsername,
          status: integrations.status,
          scopes: integrations.scopes,
        })
        .from(integrations)
        .where(eq(integrations.userId, user.id)),
      db
        .select({
          id: youtubeConnections.id,
          channelTitle: youtubeConnections.channelTitle,
          status: youtubeConnections.status,
        })
        .from(youtubeConnections)
        .where(eq(youtubeConnections.userId, user.id)),
      db
        .select({
          id: obsConnections.id,
          deviceName: obsConnections.deviceName,
          obsConnected: obsConnections.obsConnected,
        })
        .from(obsConnections)
        .where(eq(obsConnections.userId, user.id)),
      db
        .select({
          id: blenderSessions.id,
          machineLabel: blenderSessions.machineLabel,
          status: blenderSessions.status,
        })
        .from(blenderSessions)
        .where(eq(blenderSessions.userId, user.id)),
    ]);

    const acceptedRow = latestAccept[0] || null;
    const acceptedVersion =
      typeof acceptedRow?.metadata?.policyVersion === 'string'
        ? acceptedRow.metadata.policyVersion
        : null;

    const connections = [
      ...oauthRows.map((r) => ({
        kind: 'integration' as const,
        id: r.id,
        label: r.provider,
        detail: r.providerUsername || r.status,
        status: r.status,
      })),
      ...ytRows.map((r) => ({
        kind: 'youtube' as const,
        id: r.id,
        label: 'YouTube OAuth',
        detail: r.channelTitle,
        status: r.status,
      })),
      ...obsRows.map((r) => ({
        kind: 'obs' as const,
        id: r.id,
        label: 'OBS Bridge',
        detail: r.deviceName,
        status: r.obsConnected ? 'connected' : 'paired',
      })),
      ...blenderRows
        .filter((r) => r.status === 'active')
        .map((r) => ({
          kind: 'blender' as const,
          id: r.id,
          label: 'Blender Connect',
          detail: r.machineLabel,
          status: r.status,
        })),
    ];

    return NextResponse.json({
      policyVersion: CURRENT_POLICY_VERSION,
      authenticated: true,
      acceptance: acceptedRow
        ? {
            version: acceptedVersion,
            acceptedAt: acceptedRow.createdAt.toISOString(),
            current: acceptedVersion === CURRENT_POLICY_VERSION,
          }
        : null,
      privacy: {
        messagePrivacy: user.messagePrivacy || 'everyone',
        playerPassPublic: Boolean(user.playerPassPublic),
        playerPassPrivacy: user.playerPassPrivacy,
      },
      connections,
    });
  } catch (err) {
    if (classifyDatabaseSetupError(err)) {
      return NextResponse.json({ error: 'Database setup pending.', setupRequired: true }, { status: 503 });
    }
    logRouteError('Privacy GET failed', err);
    return NextResponse.json({ error: 'Failed to load privacy settings.' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json({ error: 'Database setup pending.', setupRequired: true }, { status: 503 });
  }
  const user = await verifyBearerUser(req);
  if (!user) {
    return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
  }

  try {
    const body = await parseJsonBody<Record<string, unknown>>(req);
    if (!body) {
      return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 });
    }
    const action = String(body.action || '').trim();

    if (action === 'accept_policies') {
      const privacyAccepted = body.privacyAccepted === true;
      const termsAccepted = body.termsAccepted === true;
      if (!privacyAccepted || !termsAccepted) {
        return NextResponse.json(
          { error: 'Both Privacy Policy and Terms & Policies must be accepted.' },
          { status: 400 }
        );
      }
      await recordAuditLog({
        actorUserId: user.id,
        action: 'LEGAL_POLICY_ACCEPTED',
        targetType: 'user_policy_consent',
        targetId: String(user.id),
        metadata: {
          policyVersion: CURRENT_POLICY_VERSION,
          privacyAccepted: true,
          termsAccepted: true,
        },
      });
      return NextResponse.json({
        ok: true,
        acceptance: {
          version: CURRENT_POLICY_VERSION,
          acceptedAt: new Date().toISOString(),
          current: true,
        },
      });
    }

    if (action === 'update_privacy') {
      const patch: Partial<typeof users.$inferInsert> = {
        updatedAt: new Date(),
      };
      if (typeof body.messagePrivacy === 'string' && VALID_MSG_PRIVACY.has(body.messagePrivacy)) {
        patch.messagePrivacy = body.messagePrivacy;
      }
      if (typeof body.playerPassPublic === 'boolean') {
        patch.playerPassPublic = body.playerPassPublic;
      }
      if (body.playerPassPrivacy && typeof body.playerPassPrivacy === 'object') {
        patch.playerPassPrivacy = sanitizePlayerPassPrivacy(
          body.playerPassPrivacy as Record<string, unknown>,
          user.playerPassPrivacy
        );
      }
      const [updated] = await db
        .update(users)
        .set(patch)
        .where(eq(users.id, user.id))
        .returning({
          messagePrivacy: users.messagePrivacy,
          playerPassPublic: users.playerPassPublic,
          playerPassPrivacy: users.playerPassPrivacy,
        });
      await recordAuditLog({
        actorUserId: user.id,
        action: 'PRIVACY_SETTINGS_UPDATED',
        targetType: 'user',
        targetId: String(user.id),
        metadata: {
          messagePrivacy: updated.messagePrivacy,
          playerPassPublic: updated.playerPassPublic,
        },
      });
      return NextResponse.json({ ok: true, privacy: updated });
    }

    if (action === 'disconnect_connection') {
      const kind = String(body.kind || '');
      const id = parsePositiveInt(body.id);
      if (!id) {
        return NextResponse.json({ error: 'Valid connection id is required.' }, { status: 400 });
      }
      if (kind === 'integration') {
        await db.delete(integrations).where(and(eq(integrations.id, id), eq(integrations.userId, user.id)));
      } else if (kind === 'youtube') {
        await db.delete(youtubeConnections).where(and(eq(youtubeConnections.id, id), eq(youtubeConnections.userId, user.id)));
      } else if (kind === 'obs') {
        await db.delete(obsConnections).where(and(eq(obsConnections.id, id), eq(obsConnections.userId, user.id)));
      } else if (kind === 'blender') {
        await db
          .update(blenderSessions)
          .set({ status: 'revoked' })
          .where(and(eq(blenderSessions.id, id), eq(blenderSessions.userId, user.id)));
      } else {
        return NextResponse.json({ error: 'Unsupported connection type.' }, { status: 400 });
      }
      await recordAuditLog({
        actorUserId: user.id,
        action: 'PRIVACY_CONNECTION_REVOKED',
        targetType: kind,
        targetId: String(id),
        metadata: { kind },
      });
      return NextResponse.json({ ok: true });
    }

    return NextResponse.json({ error: 'Unsupported privacy action.' }, { status: 400 });
  } catch (err) {
    if (classifyDatabaseSetupError(err)) {
      return NextResponse.json({ error: 'Database setup pending.', setupRequired: true }, { status: 503 });
    }
    logRouteError('Privacy POST failed', err);
    return NextResponse.json({ error: 'Failed to update privacy settings.' }, { status: 500 });
  }
}
