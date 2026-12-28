import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { db, isDatabaseConfigured } from '@/src/db/index.ts';
import { notifications, users } from '@/src/db/schema.ts';
import { getOrCreateUserFromSupabase, recordAuditLog } from '@/src/lib/auth.ts';
import { applyOnboardingToUser } from '@/src/lib/onboarding.ts';
import { resolveRequestOrigin } from '@/src/lib/oauth.ts';
import { createSupabaseServerClient, getSupabaseServerConfig } from '@/src/lib/supabase/server.ts';
import { parseJsonBody } from '@/src/lib/validation.ts';
import { checkEndpointRateLimit, extractClientIp, rateLimitHeaders } from '@/src/lib/security/index.ts';
import { eq, sql } from 'drizzle-orm';

export const dynamic = 'force-dynamic';

function isSupabaseRateLimitError(err: { status?: number; code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false;
  if (err.status === 429) return true;
  const code = (err.code || '').toLowerCase();
  if (code === 'over_request_rate_limit' || code === 'over_email_send_rate_limit') return true;
  return /rate limit|too many requests|for security purposes/i.test(err.message || '');
}

function supabaseAuthErrorResponse(
  err: { status?: number; code?: string; message?: string } | null | undefined,
  fallbackStatus = 400
) {
  if (isSupabaseRateLimitError(err)) {
    return NextResponse.json(
      { error: err?.message || 'Too many authentication attempts. Please wait before retrying.' },
      { status: 429, headers: { 'Retry-After': '60' } }
    );
  }
  return NextResponse.json({ error: err?.message || 'Authentication failed.' }, { status: fallbackStatus });
}

export async function POST(req: NextRequest) {
  const rl = await checkEndpointRateLimit({
    operation: 'auth_email',
    ip: extractClientIp(req),
    maxRequests: 20,
    windowMs: 60_000,
    sensitivity: 'sensitive',
  });
  if (!rl.allowed) {
    return NextResponse.json(
      { error: rl.backend === 'unavailable' ? 'Authentication rate limiter unavailable.' : 'Too many authentication attempts. Please wait before retrying.' },
      { status: rl.backend === 'unavailable' ? 503 : 429, headers: rateLimitHeaders(rl) }
    );
  }

  const body = await parseJsonBody<Record<string, unknown>>(req);
  if (!body) {
    return NextResponse.json({ error: 'Invalid JSON request body' }, { status: 400 });
  }

  const action =
    body.action === 'register' ||
    body.action === 'signin' ||
    body.action === 'reset_password' ||
    body.action === 'resend_confirmation'
      ? body.action
      : null;

  if (!action) {
    return NextResponse.json({ error: 'Unsupported auth action.' }, { status: 400 });
  }

  const rawEmail = typeof body.email === 'string' ? body.email.trim() : '';
  const emailLower = rawEmail.toLowerCase();
  if (!emailLower || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailLower)) {
    return NextResponse.json({ error: 'Enter a valid email address.' }, { status: 400 });
  }

  // Enforce privilege escalation guard BEFORE calling Supabase Auth
  if (action === 'register') {
    const reg = (body.registration && typeof body.registration === 'object'
      ? body.registration
      : body) as Record<string, unknown>;
    if (Array.isArray(reg.roles)) {
      const forbidden = reg.roles
        .map((r) => String(r))
        .filter((r) => r === 'SIDEQUEST Administrator' || r === 'SIDEQUEST Moderator');
      if (forbidden.length > 0) {
        return NextResponse.json(
          { error: 'Privileged platform roles cannot be self-assigned.' },
          { status: 403 }
        );
      }
    }
  }

  const password = typeof body.password === 'string' ? body.password : '';
  if ((action === 'signin' || action === 'register') && (password.length < 6 || password.length > 128)) {
    return NextResponse.json(
      { error: 'Password must be between 6 and 128 characters.' },
      { status: 400 }
    );
  }

  const sbConfig = getSupabaseServerConfig();
  if (!sbConfig.configured) {
    return NextResponse.json(
      {
        error: `Supabase Auth is not configured (${sbConfig.missingEnvVars.join(', ')}). Add your Supabase credentials in environment Secrets.`,
        missingEnvVars: sbConfig.missingEnvVars,
      },
      { status: 503 }
    );
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json(
      { error: 'Unable to initialize Supabase SSR client.', missingEnvVars: sbConfig.missingEnvVars },
      { status: 503 }
    );
  }

  if ((action === 'signin' || action === 'register') && !isDatabaseConfigured()) {
    return NextResponse.json(
      { error: 'Supabase PostgreSQL (DATABASE_URL) is not configured in environment Secrets.' },
      { status: 503 }
    );
  }

  const origin = resolveRequestOrigin(req);

  if (action === 'reset_password') {
    const { error } = await supabase.auth.resetPasswordForEmail(emailLower, {
      redirectTo: `${origin}/auth/supabase/callback?next=/auth/reset-password`,
    });
    if (error) {
      return supabaseAuthErrorResponse(error, 400);
    }
    return NextResponse.json({
      ok: true,
      message: `If an account exists for ${rawEmail}, a password reset link has been sent.`,
    });
  }

  if (action === 'resend_confirmation') {
    const { error } = await supabase.auth.resend({
      type: 'signup',
      email: emailLower,
      options: {
        emailRedirectTo: `${origin}/auth/supabase/callback`,
      },
    });
    if (error) {
      return supabaseAuthErrorResponse(error, 400);
    }
    return NextResponse.json({
      ok: true,
      message: `Confirmation email re-sent to ${rawEmail}. Check your inbox.`,
    });
  }

  if (action === 'signin') {
    const { data, error } = await supabase.auth.signInWithPassword({
      email: emailLower,
      password,
    });
    if (error || !data?.user) {
      if (isSupabaseRateLimitError(error)) {
        return supabaseAuthErrorResponse(error, 429);
      }
      const msg = error?.message || 'Invalid email or password.';
      const status = /confirm|verified/i.test(msg) ? 403 : 401;
      return NextResponse.json({ error: msg }, { status });
    }

    const pendingReg =
      data.user.user_metadata?.pending_registration &&
      typeof data.user.user_metadata.pending_registration === 'object'
        ? (data.user.user_metadata.pending_registration as Record<string, unknown>)
        : null;

    let dbUser;
    if (pendingReg) {
      const existingCheck = await db
        .select({ id: users.id })
        .from(users)
        .where(eq(users.supabaseUserId, data.user.id))
        .limit(1);
      if (existingCheck.length === 0) {
        const applied = await applyOnboardingToUser({ sbUser: data.user, reg: pendingReg });
        dbUser = applied.user;
      } else {
        dbUser = await getOrCreateUserFromSupabase(data.user);
      }
    } else {
      dbUser = await getOrCreateUserFromSupabase(data.user);
    }

    await recordAuditLog({
      actorUserId: dbUser.id,
      action: 'SUPABASE_EMAIL_SIGNIN',
      targetType: 'user',
      targetId: String(dbUser.id),
      metadata: { securityAlertsEnabled: Boolean(dbUser.twoFactorEnabled) },
    });

    if (dbUser.twoFactorEnabled) {
      await db.insert(notifications).values({
        userId: dbUser.id,
        type: 'security_alert',
        title: 'Security Notice: Password Sign-In Recorded',
        body: 'A password sign-in occurred on your SIDEQUEST account with Login Security Alerts enabled.',
        linkPath: '/settings',
      });
    }

    return NextResponse.json(
      {
        user: dbUser,
        accessToken: data.session?.access_token || null,
        refreshToken: data.session?.refresh_token || null,
      },
      { status: 200 }
    );
  }

  // action === 'register'
  const reg = (body.registration && typeof body.registration === 'object'
    ? body.registration
    : body) as Record<string, unknown>;

  if (typeof reg.handle === 'string' && reg.handle.trim()) {
    const cleaned = reg.handle
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_]+/g, '')
      .slice(0, 24);
    if (cleaned.length >= 3) {
      const handleTaken = await db
        .select({ id: users.id })
        .from(users)
        .where(eq(users.handle, cleaned))
        .limit(1);
      if (handleTaken.length > 0) {
        return NextResponse.json(
          { error: `Handle @${cleaned} is already taken. Choose another.` },
          { status: 409 }
        );
      }
    }
  }

  const displayName =
    typeof reg.displayName === 'string' && reg.displayName.trim()
      ? reg.displayName.trim().slice(0, 60)
      : rawEmail.split('@')[0].slice(0, 60) || 'SIDEQUEST Member';

  const safeReg = {
    ...reg,
    roles: Array.isArray(reg.roles)
      ? reg.roles
          .map(String)
          .filter((r) => r !== 'SIDEQUEST Administrator' && r !== 'SIDEQUEST Moderator')
      : ['Player'],
  };

  const { data, error } = await supabase.auth.signUp({
    email: emailLower,
    password,
    options: {
      emailRedirectTo: `${origin}/auth/supabase/callback`,
      data: {
        display_name: displayName,
        pending_registration: safeReg,
        legacy_nonce: crypto.randomBytes(4).toString('hex'),
      },
    },
  });

  if (error) {
    if (isSupabaseRateLimitError(error)) {
      return supabaseAuthErrorResponse(error, 429);
    }
    const status = /already registered|already exists/i.test(error.message) ? 409 : 400;
    return NextResponse.json({ error: error.message }, { status });
  }

  if (!data.user) {
    return NextResponse.json({ error: 'Unable to register Supabase user.' }, { status: 400 });
  }

  // If identities is empty, Supabase returns a redacted response for existing confirmed email
  if (Array.isArray(data.user.identities) && data.user.identities.length === 0) {
    return NextResponse.json(
      { error: 'An account with this email already exists. Sign in instead or reset your password.' },
      { status: 409 }
    );
  }

  // When email confirmation is enabled in Supabase, session is null until link is clicked
  if (!data.session) {
    return NextResponse.json(
      {
        ok: true,
        requiresEmailConfirmation: true,
        message: `Confirmation email sent to ${rawEmail}. Open the link in your inbox to activate your SIDEQUEST account.`,
      },
      { status: 201 }
    );
  }

  const existingEmailUser = await db
    .select({ id: users.id })
    .from(users)
    .where(sql`lower(${users.email}) = ${emailLower}`)
    .limit(1);

  const { user: dbUser, starterEntity } = await applyOnboardingToUser({
    sbUser: data.user,
    reg: safeReg,
  });

  await recordAuditLog({
    actorUserId: dbUser.id,
    action:
      existingEmailUser.length > 0
        ? 'SUPABASE_ACCOUNT_LINKED'
        : 'SUPABASE_EMAIL_REGISTERED',
    targetType: 'user',
    targetId: String(dbUser.id),
    metadata: { roles: dbUser.roles, activeWorkspace: dbUser.activeWorkspace },
  });

  return NextResponse.json(
    {
      ok: true,
      requiresEmailConfirmation: false,
      user: dbUser,
      accessToken: data.session.access_token,
      refreshToken: data.session.refresh_token,
      starterEntity,
    },
    { status: 201 }
  );
}
