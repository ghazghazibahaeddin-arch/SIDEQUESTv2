import { NextRequest, NextResponse } from 'next/server';
import type { EmailOtpType } from '@supabase/supabase-js';
import { getOrCreateUserFromSupabase, recordAuditLog } from '@/src/lib/auth.ts';
import { renderOAuthCallbackHtml, resolveRequestOrigin } from '@/src/lib/oauth.ts';
import { createSupabaseServerClient } from '@/src/lib/supabase/server.ts';
import { applyOnboardingToUser } from '@/src/lib/onboarding.ts';
import { logRouteError } from '@/src/lib/safe-log.ts';
import { classifyDatabaseSetupError, db, isDatabaseConfigured } from '@/src/db/index.ts';
import { users } from '@/src/db/schema.ts';
import { eq } from 'drizzle-orm';

export const dynamic = 'force-dynamic';

function sanitizeNextPath(raw: string | null): string {
  const val = (raw || '/').trim();
  if (!val.startsWith('/') || val.startsWith('//') || val.includes('\\')) {
    return '/';
  }
  return val;
}

export async function GET(req: NextRequest) {
  const origin = resolveRequestOrigin(req);
  const url = req.nextUrl;
  const code = url.searchParams.get('code');
  const tokenHash = url.searchParams.get('token_hash');
  const otpType = url.searchParams.get('type') as EmailOtpType | null;
  const errorParam = url.searchParams.get('error_description') || url.searchParams.get('error');
  const isPopup = url.searchParams.get('popup') === '1';
  const nextPath = sanitizeNextPath(url.searchParams.get('next'));

  const fail = (message: string, status = 400) => {
    if (isPopup) {
      return new NextResponse(
        renderOAuthCallbackHtml({
          ok: false,
          provider: 'google',
          mode: 'signin',
          error: message,
          targetOrigin: origin,
        }),
        { status, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
      );
    }
    const errRedirect = new URL('/auth', origin);
    errRedirect.searchParams.set('error', message);
    return NextResponse.redirect(errRedirect);
  };

  if (errorParam) {
    const normalizedErr = /provider is not enabled|unsupported provider/i.test(errorParam)
      ? 'This sign-in provider is disabled. Please use Email, GitHub, Discord, or Twitch.'
      : errorParam;
    return fail(normalizedErr);
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return fail('Supabase Auth environment variables are not configured.');
  }

  let verifiedUser = null;
  let verifiedSession: { access_token: string; refresh_token: string } | null = null;

  if (code) {
    const { data, error } = await supabase.auth.exchangeCodeForSession(code);
    if (error || !data?.user) {
      return fail(error?.message || 'Unable to verify Supabase sign-in code.');
    }
    verifiedUser = data.user;
    if (data.session?.access_token && data.session?.refresh_token) {
      verifiedSession = {
        access_token: data.session.access_token,
        refresh_token: data.session.refresh_token,
      };
    }
  } else if (tokenHash && otpType) {
    const { data, error } = await supabase.auth.verifyOtp({
      type: otpType,
      token_hash: tokenHash,
    });
    if (error || !data?.user) {
      return fail(error?.message || 'Verification link expired or invalid.');
    }
    verifiedUser = data.user;
    if (data.session?.access_token && data.session?.refresh_token) {
      verifiedSession = {
        access_token: data.session.access_token,
        refresh_token: data.session.refresh_token,
      };
    }
  } else {
    const [{ data: userData }, { data: sessionData }] = await Promise.all([
      supabase.auth.getUser(),
      supabase.auth.getSession(),
    ]);
    verifiedUser = userData?.user || null;
    if (sessionData?.session?.access_token && sessionData?.session?.refresh_token) {
      verifiedSession = {
        access_token: sessionData.session.access_token,
        refresh_token: sessionData.session.refresh_token,
      };
    }
  }

  if (verifiedUser) {
    if (!isDatabaseConfigured()) {
      return fail('Supabase PostgreSQL (DATABASE_URL) is not configured in environment Secrets.', 503);
    }
    try {
      const pendingReg =
        verifiedUser.user_metadata?.pending_registration &&
        typeof verifiedUser.user_metadata.pending_registration === 'object'
          ? (verifiedUser.user_metadata.pending_registration as Record<string, unknown>)
          : null;

      let dbUser;
      const existing = await db
        .select({ id: users.id })
        .from(users)
        .where(eq(users.supabaseUserId, verifiedUser.id))
        .limit(1);

      if (existing.length === 0 && pendingReg) {
        const applied = await applyOnboardingToUser({ sbUser: verifiedUser, reg: pendingReg });
        dbUser = applied.user;
      } else {
        dbUser = await getOrCreateUserFromSupabase(verifiedUser);
      }

      await recordAuditLog({
        actorUserId: dbUser.id,
        action: otpType === 'recovery' ? 'SUPABASE_PASSWORD_RECOVERY' : 'SUPABASE_CALLBACK_VERIFIED',
        targetType: 'user',
        targetId: String(dbUser.id),
      });
    } catch (err) {
      logRouteError('Supabase callback user sync failed', err);
      if (classifyDatabaseSetupError(err)) {
        return fail(
          'Supabase PostgreSQL setup is pending. Run database migrations before signing in.',
          503
        );
      }
      return fail(
        err instanceof Error ? err.message : 'Failed to synchronize your SIDEQUEST account with PostgreSQL.',
        500
      );
    }
  }

  if (isPopup) {
    return new NextResponse(
      renderOAuthCallbackHtml({
        ok: Boolean(verifiedUser),
        provider: 'google',
        mode: 'signin',
        accessToken: verifiedSession?.access_token,
        refreshToken: verifiedSession?.refresh_token,
        error: verifiedUser ? undefined : 'Authentication session not found.',
        targetOrigin: origin,
      }),
      { status: verifiedUser ? 200 : 400, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
    );
  }

  if (otpType === 'recovery') {
    return NextResponse.redirect(new URL('/auth/reset-password', origin));
  }

  return NextResponse.redirect(new URL(nextPath, origin));
}
