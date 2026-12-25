import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { classifyDatabaseSetupError, db, isDatabaseConfigured } from '@/src/db/index.ts';
import { referralConversions, referralInvites } from '@/src/db/schema.ts';
import { recordAuditLog, verifyBearerUser } from '@/src/lib/auth.ts';
import { checkEndpointRateLimit, extractClientIp, rateLimitHeaders } from '@/src/lib/rate-limit.ts';
import { parseJsonBody, parsePositiveInt } from '@/src/lib/validation.ts';
import { logRouteError } from '@/src/lib/safe-log.ts';
import { and, desc, eq, sql } from 'drizzle-orm';

export const dynamic = 'force-dynamic';

export const INVITE_TYPES = [
  'platform_invite',
  'server_invite',
  'community_invite',
  'creator_invite',
  'developer_invite',
  'campaign_invite',
  'event_invite',
  'beta_tester_invite',
] as const;

export async function GET(req: NextRequest) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json({ error: 'Database setup pending.', setupRequired: true }, { status: 503 });
  }
  const user = await verifyBearerUser(req);
  if (!user) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  }
  try {
    const invites = await db
      .select()
      .from(referralInvites)
      .where(eq(referralInvites.ownerUserId, user.id))
      .orderBy(desc(referralInvites.createdAt));

    return NextResponse.json({
      ok: true,
      inviteTypes: INVITE_TYPES,
      invites,
      rewardsPolicy: 'Rewards apply only to verified real platform actions (account signup, server onboarding, FIXLOOP report). Zero rewards for fake views, likes, comments, or subscriptions.',
    });
  } catch (err) {
    if (classifyDatabaseSetupError(err)) {
      return NextResponse.json({
        ok: true,
        setupRequired: true,
        inviteTypes: INVITE_TYPES,
        invites: [],
        rewardsPolicy: 'Rewards apply only to verified real platform actions (account signup, server onboarding, FIXLOOP report). Zero rewards for fake views, likes, comments, or subscriptions.',
      });
    }
    logRouteError('Referrals GET failed', err);
    return NextResponse.json({ error: 'Failed to load referrals' }, { status: 500 });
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
  const rl = await checkEndpointRateLimit({
    operation: 'referrals_post',
    ip: extractClientIp(req),
    userId: user.id,
    maxRequests: 20,
    ipMaxRequests: 40,
    windowMs: 60_000,
    sensitivity: 'standard',
  });
  if (!rl.allowed) {
    return NextResponse.json({ error: 'Rate limit exceeded.' }, { status: 429, headers: rateLimitHeaders(rl) });
  }
  const body = await parseJsonBody(req);
  if (!body) return NextResponse.json({ error: 'Invalid JSON payload' }, { status: 400 });
  const action = String(body.action || 'create');

  try {
    if (action === 'deactivate') {
      const id = parsePositiveInt(body.id);
      if (!id) return NextResponse.json({ error: 'Valid id required' }, { status: 400 });
      const [updated] = await db
        .update(referralInvites)
        .set({ isActive: false })
        .where(and(eq(referralInvites.id, id), eq(referralInvites.ownerUserId, user.id)))
        .returning();
      return NextResponse.json({ ok: true, invite: updated });
    }

    if (action === 'record_conversion') {
      const code = String(body.code || '').trim().toUpperCase();
      const actionType = String(body.actionType || 'signup');
      const allowedActions = new Set(['signup', 'server_connected', 'fixloop_verified']);
      if (!code || !allowedActions.has(actionType)) {
        return NextResponse.json({ error: 'Valid invite code and allowed real actionType required.' }, { status: 400 });
      }
      const [invite] = await db.select().from(referralInvites).where(eq(referralInvites.code, code)).limit(1);
      if (!invite || !invite.isActive) return NextResponse.json({ error: 'Invite inactive or not found.' }, { status: 404 });
      if (invite.ownerUserId === user.id) {
        return NextResponse.json({ error: 'Self-referrals are blocked by abuse protection.' }, { status: 400 });
      }
      const dedupeKey = `${invite.id}:${user.id}:${actionType}`;
      const [dup] = await db.select({ id: referralConversions.id }).from(referralConversions).where(eq(referralConversions.dedupeKey, dedupeKey)).limit(1);
      if (dup) {
        return NextResponse.json({ ok: true, duplicate: true });
      }
      await db.insert(referralConversions).values({ inviteId: invite.id, referredUserId: user.id, actionType, dedupeKey });
      await db.update(referralInvites).set({ conversionsCount: sql`${referralInvites.conversionsCount} + 1` }).where(eq(referralInvites.id, invite.id));
      return NextResponse.json({ ok: true, recorded: true });
    }

    const label = String(body.label || '').trim().slice(0, 100);
    if (label.length < 2) return NextResponse.json({ error: 'Invite label is required.' }, { status: 400 });
    const inviteType = (INVITE_TYPES as readonly string[]).includes(String(body.inviteType))
      ? String(body.inviteType)
      : 'platform_invite';
    const code = `SQ-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

    const [created] = await db.insert(referralInvites).values({
      code,
      ownerUserId: user.id,
      workspaceId: String(body.workspaceId || 'player').slice(0, 40),
      inviteType,
      targetEntitySlug: body.targetEntitySlug ? String(body.targetEntitySlug).slice(0, 60) : null,
      label,
      maxUses: body.maxUses ? Math.max(1, Math.min(100_000, Number(body.maxUses) || 0)) : null,
    }).returning();

    await recordAuditLog({ actorUserId: user.id, action: 'REFERRAL_INVITE_CREATED', targetType: 'referral_invite', targetId: code });
    return NextResponse.json({ ok: true, invite: created }, { status: 201 });
  } catch (err) {
    if (classifyDatabaseSetupError(err)) {
      return NextResponse.json({ error: 'Run migration 0017_connect_growth_studio.sql first.', setupRequired: true }, { status: 503 });
    }
    logRouteError('Referrals POST failed', err);
    return NextResponse.json({ error: 'Failed to process referral action' }, { status: 500 });
  }
}
