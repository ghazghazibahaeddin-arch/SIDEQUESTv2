import { NextRequest, NextResponse } from 'next/server';
import { classifyDatabaseSetupError, db, isDatabaseConfigured } from '@/src/db/index.ts';
import { blenderOauthCodes } from '@/src/db/schema.ts';
import { verifyBearerUser, recordAuditLog } from '@/src/lib/auth.ts';
import { generatePrefixedSecret } from '@/src/lib/crypto-vault.ts';
import { parseJsonBody } from '@/src/lib/validation.ts';

export const dynamic = 'force-dynamic';

function isValidLoopbackUri(rawUri: string): boolean {
  try {
    const u = new URL(rawUri);
    return (
      u.protocol === 'http:' &&
      (u.hostname === '127.0.0.1' || u.hostname === 'localhost') &&
      Number(u.port) > 0
    );
  } catch {
    return false;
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
    return NextResponse.json({ error: 'Sign in to SIDEQUEST first to authorize Blender.' }, { status: 401 });
  }

  try {
    const body = await parseJsonBody(req);
    if (!body) {
      return NextResponse.json({ error: 'Invalid JSON payload' }, { status: 400 });
    }
    const redirectUri = String(body.redirectUri || '').trim();
    const codeChallenge = String(body.codeChallenge || '').trim();
    const method = String(body.codeChallengeMethod || 'S256').trim();
    const state = String(body.state || '').trim();
    const scope = String(body.scope || 'projects:read assets:write qa:write').trim().slice(0, 200);

    if (!isValidLoopbackUri(redirectUri)) {
      return NextResponse.json(
        { error: 'redirect_uri must be a valid local loopback http://127.0.0.1:<port>/callback URI.' },
        { status: 400 }
      );
    }
    if (!codeChallenge || codeChallenge.length < 43 || method !== 'S256') {
      return NextResponse.json(
        { error: 'Valid PKCE S256 code_challenge is required.' },
        { status: 400 }
      );
    }

    const generated = generatePrefixedSecret('sq_bcode', 24);
    const expiresAt = new Date(Date.now() + 5 * 60 * 1000);

    await db.insert(blenderOauthCodes).values({
      codeHash: generated.keyHash,
      userId: user.id,
      codeChallenge,
      codeChallengeMethod: 'S256',
      redirectUri,
      scope,
      expiresAt,
    });

    await recordAuditLog({
      actorUserId: user.id,
      action: 'BLENDER_PKCE_CODE_ISSUED',
      targetType: 'blender_oauth',
      targetId: user.handle,
      metadata: { scope },
    });

    const callbackUrl = new URL(redirectUri);
    callbackUrl.searchParams.set('code', generated.plaintext);
    if (state) callbackUrl.searchParams.set('state', state);

    return NextResponse.json({
      ok: true,
      redirectTo: callbackUrl.toString(),
    });
  } catch (err) {
    if (classifyDatabaseSetupError(err)) {
      return NextResponse.json(
        { error: 'Supabase PostgreSQL setup is pending.', setupRequired: true },
        { status: 503 }
      );
    }
    console.error('Blender authorize POST error:', err);
    return NextResponse.json({ error: 'Failed to issue Blender authorization code' }, { status: 500 });
  }
}
