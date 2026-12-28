import { NextRequest, NextResponse } from 'next/server';
import { and, desc, eq } from 'drizzle-orm';
import { classifyDatabaseSetupError, db, isDatabaseConfigured } from '@/src/db/index.ts';
import {
  auditLogs,
  blenderSessions,
  integrations,
  obsConnections,
  policyConsents,
  users,
  youtubeConnections,
} from '@/src/db/schema.ts';
import { recordAuditLog, verifyBearerUser } from '@/src/lib/auth.ts';
import { revokeOAuthProviderToken, type OAuthProviderId } from '@/src/lib/oauth.ts';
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

    let acceptedVersion: string | null = null;
    let acceptedAtIso: string | null = null;
    try {
      const pcRows = await db
        .select({
          policyVersion: policyConsents.policyVersion,
          acceptedAt: policyConsents.acceptedAt,
        })
        .from(policyConsents)
        .where(eq(policyConsents.userId, user.id))
        .orderBy(desc(policyConsents.acceptedAt))
        .limit(1);
      if (pcRows[0]) {
        acceptedVersion = pcRows[0].policyVersion;
        acceptedAtIso = pcRows[0].acceptedAt.toISOString();
      }
    } catch (pcErr) {
      const pgCode =
        (pcErr as { code?: string; cause?: { code?: string } })?.code ||
        (pcErr as { cause?: { code?: string } })?.cause?.code;
      if (pgCode !== '42P01') throw pcErr;
    }

    if (!acceptedVersion) {
      const acceptedRow = latestAccept[0] || null;
      if (acceptedRow && typeof acceptedRow.metadata?.policyVersion === 'string') {
        acceptedVersion = acceptedRow.metadata.policyVersion;
        acceptedAtIso = acceptedRow.createdAt.toISOString();
      }
    }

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
      acceptance: acceptedVersion && acceptedAtIso
        ? {
            version: acceptedVersion,
            acceptedAt: acceptedAtIso,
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
      const acceptedAt = new Date();
      let persistedAtIso: string | null = null;
      let storeMode: 'policy_consents' | 'audit_logs_fallback' = 'policy_consents';
      try {
        const pcIns = await db
          .insert(policyConsents)
          .values({
            userId: user.id,
            policyVersion: CURRENT_POLICY_VERSION,
            privacyAccepted: true,
            termsAccepted: true,
            acceptedAt,
          })
          .returning({ id: policyConsents.id, acceptedAt: policyConsents.acceptedAt });
        if (pcIns[0]) {
          persistedAtIso = pcIns[0].acceptedAt.toISOString();
        }
      } catch (pcErr) {
        const pgCode =
          (pcErr as { code?: string; cause?: { code?: string } })?.code ||
          (pcErr as { cause?: { code?: string } })?.cause?.code;
        if (pgCode !== '42P01') throw pcErr;
        storeMode = 'audit_logs_fallback';
      }

      if (storeMode === 'audit_logs_fallback' || !persistedAtIso) {
        const inserted = await db
          .insert(auditLogs)
          .values({
            actorUserId: user.id,
            action: 'LEGAL_POLICY_ACCEPTED',
            targetType: 'user_policy_consent',
            targetId: String(user.id),
            metadata: {
              policyVersion: CURRENT_POLICY_VERSION,
              privacyAccepted: true,
              termsAccepted: true,
              acceptedAt: acceptedAt.toISOString(),
            },
          })
          .returning({ id: auditLogs.id, createdAt: auditLogs.createdAt });
        if (!inserted[0]) {
          return NextResponse.json(
            { error: 'Failed to persist policy consent. Please retry.' },
            { status: 500 }
          );
        }
        persistedAtIso = inserted[0].createdAt.toISOString();
      } else {
        await recordAuditLog({
          actorUserId: user.id,
          action: 'LEGAL_POLICY_ACCEPTED',
          targetType: 'user_policy_consent',
          targetId: String(user.id),
          metadata: {
            policyVersion: CURRENT_POLICY_VERSION,
            privacyAccepted: true,
            termsAccepted: true,
            acceptedAt: persistedAtIso,
            store: 'policy_consents',
          },
        });
      }

      return NextResponse.json({
        ok: true,
        store: storeMode,
        acceptance: {
          version: CURRENT_POLICY_VERSION,
          acceptedAt: persistedAtIso,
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
      let remoteRevoked: boolean | null = null;
      let warning: string | undefined;

      if (kind === 'integration') {
        const [existing] = await db
          .select({
            id: integrations.id,
            provider: integrations.provider,
            accessToken: integrations.accessToken,
            refreshToken: integrations.refreshToken,
          })
          .from(integrations)
          .where(and(eq(integrations.id, id), eq(integrations.userId, user.id)))
          .limit(1);
        if (!existing) {
          return NextResponse.json({ error: 'Connection not found for your account.' }, { status: 404 });
        }
        const providerLower = existing.provider.toLowerCase();
        if (providerLower === 'discord' || providerLower === 'github' || providerLower === 'twitch') {
          const tokenToRevoke = existing.accessToken || existing.refreshToken;
          const revokeRes = await revokeOAuthProviderToken(
            providerLower as OAuthProviderId,
            tokenToRevoke,
            true
          );
          if (revokeRes.skipped) {
            remoteRevoked = null;
          } else if (revokeRes.ok) {
            remoteRevoked = true;
          } else {
            remoteRevoked = false;
            warning =
              revokeRes.error ||
              `Local connection removed, but remote ${existing.provider} token revocation could not be confirmed.`;
          }
        }
        const deleted = await db
          .delete(integrations)
          .where(and(eq(integrations.id, id), eq(integrations.userId, user.id)))
          .returning({ id: integrations.id });
        if (!deleted[0]) {
          return NextResponse.json({ error: 'Connection not found for your account.' }, { status: 404 });
        }
      } else if (kind === 'youtube') {
        const deleted = await db
          .delete(youtubeConnections)
          .where(and(eq(youtubeConnections.id, id), eq(youtubeConnections.userId, user.id)))
          .returning({ id: youtubeConnections.id });
        if (!deleted[0]) {
          return NextResponse.json({ error: 'Connection not found for your account.' }, { status: 404 });
        }
        remoteRevoked = null;
        warning = 'Local YouTube connection removed. Revoke access in Google Account settings if desired.';
      } else if (kind === 'obs') {
        const deleted = await db
          .delete(obsConnections)
          .where(and(eq(obsConnections.id, id), eq(obsConnections.userId, user.id)))
          .returning({ id: obsConnections.id });
        if (!deleted[0]) {
          return NextResponse.json({ error: 'Connection not found for your account.' }, { status: 404 });
        }
      } else if (kind === 'blender') {
        const updated = await db
          .update(blenderSessions)
          .set({ status: 'revoked' })
          .where(and(eq(blenderSessions.id, id), eq(blenderSessions.userId, user.id)))
          .returning({ id: blenderSessions.id });
        if (!updated[0]) {
          return NextResponse.json({ error: 'Connection not found for your account.' }, { status: 404 });
        }
      } else {
        return NextResponse.json({ error: 'Unsupported connection type.' }, { status: 400 });
      }
      await recordAuditLog({
        actorUserId: user.id,
        action: 'PRIVACY_CONNECTION_REVOKED',
        targetType: kind,
        targetId: String(id),
        metadata: { kind, remoteRevoked },
      });
      return NextResponse.json({
        ok: true,
        localDeleted: true,
        remoteRevoked,
        ...(warning ? { warning } : {}),
      });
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
