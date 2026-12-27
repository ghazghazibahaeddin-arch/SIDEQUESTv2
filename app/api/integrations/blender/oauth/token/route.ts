import { NextRequest, NextResponse } from 'next/server';
import { classifyDatabaseSetupError, db, isDatabaseConfigured } from '@/src/db/index.ts';
import { blenderOauthCodes, blenderSessions, users } from '@/src/db/schema.ts';
import { recordAuditLog } from '@/src/lib/auth.ts';
import { generatePrefixedSecret, hashToken, verifyPkceS256 } from '@/src/lib/crypto-vault.ts';
import { checkEndpointRateLimit, extractClientIp, rateLimitHeaders } from '@/src/lib/rate-limit.ts';
import { parseJsonBody } from '@/src/lib/validation.ts';
import { and, eq, isNull } from 'drizzle-orm';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(
      { error: 'Supabase PostgreSQL setup is pending.', setupRequired: true },
      { status: 503 }
    );
  }
  try {
    const rl = await checkEndpointRateLimit({
      operation: 'blender_token',
      ip: extractClientIp(req),
      maxRequests: 20,
      windowMs: 5 * 60_000,
      sensitivity: 'sensitive',
    });
    if (!rl.allowed) {
      return NextResponse.json(
        {
          error:
            rl.backend === 'unavailable'
              ? 'Rate limiting service unavailable for sensitive token exchange.'
              : 'Rate limit exceeded',
        },
        {
          status: rl.backend === 'unavailable' ? 503 : 429,
          headers: rateLimitHeaders(rl),
        }
      );
    }

    const contentType = req.headers.get('content-type') || '';
    let body: Record<string, string> = {};
    if (contentType.includes('application/x-www-form-urlencoded')) {
      const form = await req.formData();
      for (const [k, v] of form.entries()) {
        body[k] = String(v);
      }
    } else {
      const parsed = await parseJsonBody<Record<string, string>>(req);
      if (!parsed) {
        return NextResponse.json({ error: 'Invalid JSON payload' }, { status: 400 });
      }
      body = parsed;
    }

    const code = String(body.code || '').trim();
    const codeVerifier = String(body.code_verifier || body.codeVerifier || '').trim();
    const redirectUri = String(body.redirect_uri || body.redirectUri || '').trim();
    const blenderVersion = String(body.blender_version || body.blenderVersion || '4.2').slice(0, 24);
    const machineLabel = String(body.machine_label || body.machineLabel || 'Blender Workstation').slice(0, 64);

    if (!code || !codeVerifier || !redirectUri) {
      return NextResponse.json(
        { error: 'code, code_verifier, and redirect_uri are required.' },
        { status: 400 }
      );
    }

    const codeHash = hashToken(code);
    const [codeRow] = await db
      .select()
      .from(blenderOauthCodes)
      .where(eq(blenderOauthCodes.codeHash, codeHash))
      .limit(1);

    if (!codeRow) {
      return NextResponse.json({ error: 'Invalid authorization code.' }, { status: 400 });
    }
    if (codeRow.usedAt) {
      return NextResponse.json({ error: 'Authorization code already consumed.' }, { status: 400 });
    }
    if (new Date(codeRow.expiresAt).getTime() <= Date.now()) {
      return NextResponse.json({ error: 'Authorization code expired.' }, { status: 400 });
    }
    if (codeRow.redirectUri !== redirectUri) {
      return NextResponse.json({ error: 'redirect_uri mismatch.' }, { status: 400 });
    }
    if (!verifyPkceS256(codeVerifier, codeRow.codeChallenge)) {
      return NextResponse.json({ error: 'PKCE code_verifier check failed.' }, { status: 400 });
    }

    const [userRow] = await db
      .select({
        id: users.id,
        displayName: users.displayName,
        handle: users.handle,
        accountStatus: users.accountStatus,
      })
      .from(users)
      .where(eq(users.id, codeRow.userId))
      .limit(1);
    if (!userRow || userRow.accountStatus !== 'active') {
      return NextResponse.json({ error: 'Account is not active.' }, { status: 403 });
    }

    const [consumedCode] = await db
      .update(blenderOauthCodes)
      .set({ usedAt: new Date() })
      .where(and(eq(blenderOauthCodes.id, codeRow.id), isNull(blenderOauthCodes.usedAt)))
      .returning({ id: blenderOauthCodes.id });
    if (!consumedCode) {
      return NextResponse.json({ error: 'Authorization code already consumed.' }, { status: 400 });
    }

    const tokenSecret = generatePrefixedSecret('sq_bld', 28);
    const expiresInSec = 30 * 24 * 60 * 60;
    const expiresAt = new Date(Date.now() + expiresInSec * 1000);
    const scopes = codeRow.scope.split(/\s+/).filter(Boolean);

    const [session] = await db
      .insert(blenderSessions)
      .values({
        userId: codeRow.userId,
        accessTokenHash: tokenSecret.keyHash,
        blenderVersion,
        machineLabel,
        scopes,
        status: 'active',
        expiresAt,
        lastSeenAt: new Date(),
      })
      .returning();

    const safeUserRow = {
      id: userRow.id,
      displayName: userRow.displayName,
      handle: userRow.handle,
    };

    await recordAuditLog({
      actorUserId: codeRow.userId,
      action: 'BLENDER_SESSION_AUTHORIZED',
      targetType: 'blender_session',
      targetId: String(session.id),
      metadata: { blenderVersion, machineLabel },
    });

    return NextResponse.json({
      ok: true,
      access_token: tokenSecret.plaintext,
      token_type: 'Bearer',
      expires_in: expiresInSec,
      scope: scopes.join(' '),
      sessionId: session.id,
      user: safeUserRow,
    });
  } catch (err) {
    if (classifyDatabaseSetupError(err)) {
      return NextResponse.json(
        { error: 'Supabase PostgreSQL setup is pending.', setupRequired: true },
        { status: 503 }
      );
    }
    console.error('Blender token POST error:', err);
    return NextResponse.json({ error: 'Failed to exchange Blender authorization code' }, { status: 500 });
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
    const auth = req.headers.get('authorization') || '';
    if (!auth.startsWith('Bearer sq_bld_')) {
      return NextResponse.json({ error: 'Blender bearer token required' }, { status: 401 });
    }
    const rawToken = auth.slice('Bearer '.length).trim();
    const tokenHash = hashToken(rawToken);
    const [updated] = await db
      .update(blenderSessions)
      .set({ status: 'revoked' })
      .where(eq(blenderSessions.accessTokenHash, tokenHash))
      .returning();

    if (!updated) {
      return NextResponse.json({ error: 'Session not found' }, { status: 404 });
    }

    await recordAuditLog({
      actorUserId: updated.userId,
      action: 'BLENDER_SESSION_REVOKED',
      targetType: 'blender_session',
      targetId: String(updated.id),
    });

    return NextResponse.json({ ok: true, revoked: true });
  } catch (err) {
    if (classifyDatabaseSetupError(err)) {
      return NextResponse.json(
        { error: 'Supabase PostgreSQL setup is pending.', setupRequired: true },
        { status: 503 }
      );
    }
    console.error('Blender token DELETE error:', err);
    return NextResponse.json({ error: 'Failed to revoke Blender session' }, { status: 500 });
  }
}
