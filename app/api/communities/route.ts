import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { classifyDatabaseSetupError, db, isDatabaseConfigured } from '@/src/db/index.ts';
import {
  communities,
  communityEvents,
  communityMembers,
  eventRsvps,
  moderationReports,
  notifications,
  posts,
  resources,
  servers,
  ticketReplies,
  tickets,
  obsCreatorAlerts,
} from '@/src/db/schema.ts';
import { recordAuditLog, verifyBearerUser } from '@/src/lib/auth.ts';
import { canManageResourceRow, canManageServerRow, canModerateCommunity, resolveUserAccessScope } from '@/src/lib/rbac.ts';
import { isPublicCommunity } from '@/src/lib/resource-access-scope.ts';
import { parseJsonBody, parsePositiveInt, sanitizeHttpUrl } from '@/src/lib/validation.ts';
import {
  IdempotencyConflictError,
  QuotaExceededError,
  consumeWorkspaceQuotaAtomicWithTx,
  enforceQuotaGate,
  releaseWorkspaceQuotaAtomic,
} from '@/src/lib/billing/quota-store.ts';
import { logRouteError } from '@/src/lib/safe-log.ts';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json({
      communities: [],
      events: [],
      tickets: [],
      ticketReplies: [],
      communityMembers: [],
      setupRequired: true,
    });
  }

  try {
    const user = await verifyBearerUser(req);
    const [allCommunities, allEvents] = await Promise.all([
      db.select().from(communities).orderBy(desc(communities.memberCount)),
      db.select().from(communityEvents).orderBy(communityEvents.startsAt),
    ]);
    const publicCommunityIds = new Set(allCommunities.filter((c) => isPublicCommunity(c)).map((c) => c.id));
    if (!user) {
      return NextResponse.json({
        communities: allCommunities.filter((c) => isPublicCommunity(c)),
        events: allEvents.filter((ev) => ev.communityId === null || publicCommunityIds.has(ev.communityId)),
        tickets: [],
        ticketReplies: [],
        communityMembers: [],
      });
    }
    const [allTickets, allReplies, userMemberships, accessScope] = await Promise.all([
      db.select().from(tickets).orderBy(desc(tickets.createdAt)),
      db.select().from(ticketReplies).orderBy(ticketReplies.createdAt),
      db.select().from(communityMembers).where(eq(communityMembers.userId, user.id)),
      resolveUserAccessScope(user.id),
    ]);
    const isGlobalMod = user.roles.some((r) =>
      ['SIDEQUEST Moderator', 'SIDEQUEST Administrator'].includes(r)
    );
    const ownedCommIds = accessScope.moderatedCommunityIds;
    const ownedSrvIds = accessScope.ownedServerIds;
    const ownedResIds = accessScope.ownedResourceIds;
    const activeCommIds = new Set(userMemberships.filter((m) => m.status === 'active').map((m) => m.communityId));

    const visibleCommunities = allCommunities.filter(
      (c) =>
        isPublicCommunity(c) ||
        c.ownerId === user.id ||
        activeCommIds.has(c.id) ||
        isGlobalMod
    );
    const visibleCommIds = new Set(visibleCommunities.map((c) => c.id));
    const visibleEvents = allEvents.filter((ev) => ev.communityId === null || visibleCommIds.has(ev.communityId));

    const modCommArr = Array.from(ownedCommIds);
    const scopedMembers =
      modCommArr.length > 0
        ? await db.select().from(communityMembers).where(inArray(communityMembers.communityId, modCommArr))
        : [];

    const safeTickets = allTickets
      .filter(
        (tk) =>
          tk.requesterId === user.id ||
          tk.assignedToId === user.id ||
          (tk.communityId !== null && ownedCommIds.has(tk.communityId)) ||
          (tk.serverId !== null && ownedSrvIds.has(tk.serverId)) ||
          (tk.resourceId !== null && ownedResIds.has(tk.resourceId)) ||
          isGlobalMod
      )
      .map((tk) => {
        const canSeeNotes =
          isGlobalMod ||
          tk.assignedToId === user.id ||
          (tk.communityId !== null && ownedCommIds.has(tk.communityId)) ||
          (tk.serverId !== null && ownedSrvIds.has(tk.serverId)) ||
          (tk.resourceId !== null && ownedResIds.has(tk.resourceId));
        return { ...tk, staffNotes: canSeeNotes ? tk.staffNotes : null };
      });
    const safeTicketMap = new Map(safeTickets.map((t) => [t.id, t]));
    return NextResponse.json({
      communities: visibleCommunities,
      events: visibleEvents,
      communityMembers: scopedMembers,
      tickets: safeTickets,
      ticketReplies: allReplies.filter((r) => {
        const parent = safeTicketMap.get(r.ticketId);
        if (!parent) return false;
        if (!r.isStaffNote) return true;
        return (
          isGlobalMod ||
          r.authorId === user.id ||
          parent.assignedToId === user.id ||
          (parent.communityId !== null && ownedCommIds.has(parent.communityId)) ||
          (parent.serverId !== null && ownedSrvIds.has(parent.serverId)) ||
          (parent.resourceId !== null && ownedResIds.has(parent.resourceId))
        );
      }),
    });
  } catch (err) {
    if (classifyDatabaseSetupError(err)) {
      return NextResponse.json({
        communities: [],
        events: [],
        tickets: [],
        ticketReplies: [],
        communityMembers: [],
        setupRequired: true,
      });
    }
    logRouteError('Communities GET failed', err);
    return NextResponse.json({ error: 'Failed to load communities' }, { status: 500 });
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
    const body = await parseJsonBody<Record<string, any>>(req);
    if (!body) {
      return NextResponse.json({ error: 'Invalid JSON request body' }, { status: 400 });
    }
    const action = String(body.action || 'create_community');

    if (action === 'create_community') {
      const name = String(body.name || '').trim();
      if (!name) return NextResponse.json({ error: 'Community name required' }, { status: 400 });
      const slug = `${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 32)}-${Date.now().toString().slice(-4)}`;
      const commQuota = await enforceQuotaGate({
        workspaceType: 'personal',
        workspaceId: user.id,
        actorUserId: user.id,
        metric: 'communities',
        delta: 1,
        operationId: `community_create:${user.id}:${slug}`,
        reason: `Create community "${name.slice(0, 60)}"`,
        notifyUserId: user.id,
        metadata: { slug },
      });
      if (!commQuota.allowed) {
        return NextResponse.json(commQuota.body, { status: commQuota.status });
      }
      const [created] = await db
        .insert(communities)
        .values({
          name: name.slice(0, 80),
          slug,
          description: String(body.description || '').slice(0, 600),
          category: String(body.category || 'FiveM'),
          language: String(body.language || 'English'),
          visibility: ['public', 'private', 'invite_only'].includes(body.visibility)
            ? body.visibility
            : 'public',
          ownerId: user.id,
          rules: Array.isArray(body.rules)
            ? body.rules.map((r: unknown) => String(r).trim().slice(0, 140)).filter(Boolean).slice(0, 20)
            : ['Follow community guidelines.'],
          memberCount: 1,
        })
        .returning();

      await db.insert(communityMembers).values({
        communityId: created.id,
        userId: user.id,
        role: 'owner',
        status: 'active',
      });

      return NextResponse.json({ community: created }, { status: 201 });
    }

    if (action === 'join_toggle') {
      const communityId = parsePositiveInt(body.communityId);
      if (!communityId) return NextResponse.json({ error: 'Valid communityId required' }, { status: 400 });

      const txOutcome = await db.transaction(async (tx) => {
        const [comm] = await tx
          .select()
          .from(communities)
          .where(eq(communities.id, communityId))
          .for('update')
          .limit(1);
        if (!comm) {
          return { kind: 'not_found' as const };
        }
        const existing = await tx
          .select()
          .from(communityMembers)
          .where(
            and(
              eq(communityMembers.communityId, communityId),
              eq(communityMembers.userId, user.id)
            )
          )
          .for('update');

        if (existing.length > 0) {
          if (existing[0].status === 'banned') {
            return { kind: 'banned' as const };
          }
          await tx.delete(communityMembers).where(eq(communityMembers.id, existing[0].id));
          const wasActive = existing[0].status === 'active';
          if (wasActive) {
            await tx
              .update(communities)
              .set({ memberCount: sql`GREATEST(0, ${communities.memberCount} - 1)` })
              .where(eq(communities.id, communityId));
          }
          return { kind: 'left' as const, wasActive };
        }

        const status = comm.visibility === 'public' ? 'active' : 'pending';
        if (status === 'active') {
          const outcome = await consumeWorkspaceQuotaAtomicWithTx(tx, {
            workspaceType: 'community',
            workspaceId: communityId,
            actorUserId: comm.ownerId,
            metric: 'community_members',
            delta: 1,
            operationId: `comm_join:${communityId}:${user.id}:${Date.now()}`,
            reason: `Member joined community "${comm.name.slice(0, 60)}"`,
            notifyUserId: comm.ownerId,
            metadata: { communityId, userId: user.id },
          });
          if (!outcome.decision.allowed) {
            throw new QuotaExceededError(outcome, 'community_members');
          }
        }
        await tx.insert(communityMembers).values({
          communityId,
          userId: user.id,
          role: 'member',
          status,
        });
        if (status === 'active') {
          await tx
            .update(communities)
            .set({ memberCount: sql`${communities.memberCount} + 1` })
            .where(eq(communities.id, communityId));
        }
        return { kind: 'joined' as const, status };
      }).catch((err) => {
        if (err instanceof QuotaExceededError) {
          return { kind: 'quota' as const, status: err.status, payload: err.payload };
        }
        throw err;
      });

      if (txOutcome.kind === 'not_found') {
        return NextResponse.json({ error: 'Community not found' }, { status: 404 });
      }
      if (txOutcome.kind === 'banned') {
        return NextResponse.json(
          { error: 'You are banned from this community and cannot modify membership.' },
          { status: 403 }
        );
      }
      if (txOutcome.kind === 'quota') {
        return NextResponse.json(txOutcome.payload, { status: txOutcome.status });
      }
      if (txOutcome.kind === 'left') {
        if (txOutcome.wasActive) {
          await releaseWorkspaceQuotaAtomic({
            workspaceType: 'community',
            workspaceId: communityId,
            actorUserId: user.id,
            metric: 'community_members',
            delta: 1,
            operationId: `comm_leave:${communityId}:${user.id}:${Date.now()}`,
            reason: `User ${user.id} left community ${communityId}`,
          }).catch(() => {});
        }
        return NextResponse.json({ joined: false });
      }
      return NextResponse.json({ joined: true, status: txOutcome.status });
    }

    if (action === 'create_event') {
      const title = String(body.title || '').trim();
      if (!title) return NextResponse.json({ error: 'Event title required' }, { status: 400 });
      const communityId = body.communityId ? parsePositiveInt(body.communityId) : null;
      if (body.communityId && !communityId) {
        return NextResponse.json({ error: 'Invalid communityId' }, { status: 400 });
      }
      if (communityId) {
        const [comm] = await db.select({ id: communities.id, ownerId: communities.ownerId }).from(communities).where(eq(communities.id, communityId)).limit(1);
        if (!comm) {
          return NextResponse.json({ error: 'Community not found' }, { status: 404 });
        }
        if (comm.ownerId !== user.id) {
          const [mem] = await db
            .select({ id: communityMembers.id })
            .from(communityMembers)
            .where(
              and(
                eq(communityMembers.communityId, communityId),
                eq(communityMembers.userId, user.id),
                eq(communityMembers.status, 'active')
              )
            )
            .limit(1);
          if (!mem) {
            return NextResponse.json({ error: 'Join this community before scheduling events for it.' }, { status: 403 });
          }
        }
      }
      const parsedStart = body.startsAt ? new Date(body.startsAt) : new Date(Date.now() + 86400000);
      if (Number.isNaN(parsedStart.getTime())) {
        return NextResponse.json({ error: 'Invalid event start date' }, { status: 400 });
      }
      const eventType = String(body.eventType || 'Community Event').slice(0, 60);
      const description = String(body.description || '').slice(0, 2000);
      const locationOrLink = String(body.locationOrLink || 'SIDEQUEST').slice(0, 300);
      const canonicalPayload = JSON.stringify({
        creatorId: user.id,
        communityId,
        startsAt: parsedStart.toISOString(),
        title: title.slice(0, 100),
        eventType,
        description,
        locationOrLink,
      });
      const payloadHash = crypto.createHash('sha256').update(canonicalPayload).digest('hex');
      const rawIdemKey = req.headers.get('idempotency-key')?.trim() || '';
      const cleanIdemKey = /^[A-Za-z0-9._:-]{8,100}$/.test(rawIdemKey) ? rawIdemKey : '';
      const operationId = cleanIdemKey
        ? `community_event:${communityId ?? user.id}:${cleanIdemKey}`
        : `community_event:${communityId ?? user.id}:${payloadHash.slice(0, 40)}`;

      const eventTx = await db
        .transaction(async (tx) => {
          const outcome = await consumeWorkspaceQuotaAtomicWithTx(tx, {
            workspaceType: communityId ? 'community' : 'personal',
            workspaceId: communityId ?? user.id,
            actorUserId: user.id,
            metric: 'community_events',
            delta: 1,
            operationId,
            payloadHash,
            reason: `Create event "${title.slice(0, 60)}"`,
            notifyUserId: user.id,
            metadata: { communityId },
          });
          if (!outcome.decision.allowed) {
            throw new QuotaExceededError(outcome, 'community_events');
          }
          if (outcome.idempotentReplay) {
            const [existingEv] = await tx
              .select()
              .from(communityEvents)
              .where(
                and(
                  eq(communityEvents.creatorId, user.id),
                  eq(communityEvents.title, title.slice(0, 100)),
                  eq(communityEvents.startsAt, parsedStart)
                )
              )
              .limit(1);
            return { event: existingEv ?? null, replay: true };
          }
          const [ev] = await tx
            .insert(communityEvents)
            .values({
              communityId,
              creatorId: user.id,
              title: title.slice(0, 100),
              description,
              eventType,
              startsAt: parsedStart,
              locationOrLink,
              attendeeCount: 1,
            })
            .returning();
          await tx.insert(obsCreatorAlerts).values({
            creatorUserId: user.id,
            eventType: 'community_event',
            actorName: user.displayName,
            title: 'Upcoming Community Event',
            message: `${ev.title} (${ev.eventType}) scheduled for ${parsedStart.toLocaleDateString()}.`,
            metadata: { eventId: ev.id, communityId },
          });
          return { event: ev, replay: false };
        })
        .catch((err) => {
          if (err instanceof IdempotencyConflictError) {
            return { conflict: true as const, error: err.message };
          }
          if (err instanceof QuotaExceededError) {
            return { quota: true as const, status: err.status, payload: err.payload };
          }
          throw err;
        });

      if ('conflict' in eventTx) {
        return NextResponse.json({ error: eventTx.error, idempotencyConflict: true }, { status: 409 });
      }
      if ('quota' in eventTx) {
        return NextResponse.json(eventTx.payload, { status: eventTx.status });
      }
      return NextResponse.json(
        { event: eventTx.event, idempotentReplay: eventTx.replay },
        { status: eventTx.replay ? 200 : 201 }
      );
    }

    if (action === 'rsvp_event') {
      const eventId = parsePositiveInt(body.eventId);
      if (!eventId) return NextResponse.json({ error: 'Valid eventId required' }, { status: 400 });
      const [ev] = await db.select().from(communityEvents).where(eq(communityEvents.id, eventId)).limit(1);
      if (!ev) return NextResponse.json({ error: 'Event not found' }, { status: 404 });

      if (ev.communityId) {
        const [comm] = await db
          .select({ id: communities.id, ownerId: communities.ownerId, visibility: communities.visibility })
          .from(communities)
          .where(eq(communities.id, ev.communityId))
          .limit(1);
        const isGlobalMod = user.roles.some((r) =>
          ['SIDEQUEST Moderator', 'SIDEQUEST Administrator'].includes(r)
        );
        if ((!comm || !isPublicCommunity(comm)) && (!comm || comm.ownerId !== user.id) && !isGlobalMod) {
          const [mem] = await db
            .select({ id: communityMembers.id })
            .from(communityMembers)
            .where(
              and(
                eq(communityMembers.communityId, ev.communityId),
                eq(communityMembers.userId, user.id),
                eq(communityMembers.status, 'active')
              )
            )
            .limit(1);
          if (!mem) {
            return NextResponse.json(
              { error: 'Join this restricted community before RSVPing to its events.' },
              { status: 403 }
            );
          }
        }
      }

      const existingRsvp = await db
        .select()
        .from(eventRsvps)
        .where(and(eq(eventRsvps.eventId, eventId), eq(eventRsvps.userId, user.id)))
        .limit(1);

      let attending = false;
      if (existingRsvp.length > 0) {
        await db.delete(eventRsvps).where(eq(eventRsvps.id, existingRsvp[0].id));
        attending = false;
      } else {
        await db.insert(eventRsvps).values({ eventId, userId: user.id, status: 'attending' });
        attending = true;
      }

      const [updated] = await db
        .update(communityEvents)
        .set({
          attendeeCount: attending
            ? sql`${communityEvents.attendeeCount} + 1`
            : sql`GREATEST(0, ${communityEvents.attendeeCount} - 1)`,
        })
        .where(eq(communityEvents.id, eventId))
        .returning();

      if (attending) {
        await db.insert(obsCreatorAlerts).values({
          creatorUserId: ev.creatorId,
          eventType: 'community_event',
          actorName: user.displayName,
          title: 'Event RSVP Confirmed',
          message: `${user.displayName} RSVP'd to ${ev.title} (${updated.attendeeCount} attending).`,
          metadata: { eventId: ev.id, attendeeCount: updated.attendeeCount },
        });
        if (ev.creatorId !== user.id) {
          await db.insert(notifications).values({
            userId: ev.creatorId,
            type: 'event_rsvp',
            title: `New RSVP: ${ev.title}`,
            body: `${user.displayName} is attending (${updated.attendeeCount} total).`,
            linkPath: ev.communityId ? `/communities?community=${ev.communityId}` : '/communities',
          });
        }
      }

      return NextResponse.json({ event: updated, attending });
    }

    if (action === 'update_community') {
      const communityId = parsePositiveInt(body.communityId);
      if (!communityId) return NextResponse.json({ error: 'Valid communityId required' }, { status: 400 });
      const perm = await canModerateCommunity(user.id, communityId);
      if (!perm.exists || !perm.community) return NextResponse.json({ error: 'Community not found' }, { status: 404 });
      if (!perm.isModerator) {
        return NextResponse.json({ error: 'Only the community owner or active moderators can edit community settings' }, { status: 403 });
      }
      const comm = perm.community;
      if (
        !perm.isOwner &&
        (body.name !== undefined || body.visibility !== undefined || body.description !== undefined || body.category !== undefined || body.language !== undefined)
      ) {
        return NextResponse.json({ error: 'Only the community owner can change community name, visibility, or metadata' }, { status: 403 });
      }
      const nextVisibility =
        body.visibility !== undefined && ['public', 'private', 'invite_only'].includes(String(body.visibility))
          ? String(body.visibility)
          : comm.visibility;
      const nextName =
        typeof body.name === 'string' && body.name.trim()
          ? body.name.trim().slice(0, 80)
          : comm.name;

      let nextOnboardingConfig = comm.onboardingConfig;
      if (body.onboardingConfig !== undefined) {
        if (
          !body.onboardingConfig ||
          typeof body.onboardingConfig !== 'object' ||
          Array.isArray(body.onboardingConfig)
        ) {
          return NextResponse.json({ error: 'Invalid onboardingConfig object' }, { status: 400 });
        }
        const cfg = body.onboardingConfig as Record<string, unknown>;
        const rawAppUrl = cfg.applicationUrl !== undefined ? String(cfg.applicationUrl || '').trim() : undefined;
        let sanitizedAppUrl = String(comm.onboardingConfig.applicationUrl || '');
        if (rawAppUrl !== undefined) {
          if (!rawAppUrl) {
            sanitizedAppUrl = '';
          } else {
            const safeAppUrl = sanitizeHttpUrl(rawAppUrl, 300);
            if (!safeAppUrl) {
              return NextResponse.json(
                { error: 'Onboarding application URL must start with http:// or https://' },
                { status: 400 }
              );
            }
            sanitizedAppUrl = safeAppUrl;
          }
        }
        nextOnboardingConfig = {
          welcomeMessage:
            typeof cfg.welcomeMessage === 'string'
              ? cfg.welcomeMessage.trim().slice(0, 300)
              : comm.onboardingConfig.welcomeMessage,
          requireRules:
            typeof cfg.requireRules === 'boolean'
              ? cfg.requireRules
              : Boolean(comm.onboardingConfig.requireRules),
          collectLanguages:
            typeof cfg.collectLanguages === 'boolean'
              ? cfg.collectLanguages
              : Boolean(comm.onboardingConfig.collectLanguages),
          applicationUrl: sanitizedAppUrl,
        };
      }

      const [updated] = await db
        .update(communities)
        .set({
          name: perm.isOwner ? nextName : comm.name,
          description: perm.isOwner && typeof body.description === 'string' ? body.description.slice(0, 600) : comm.description,
          category: perm.isOwner && typeof body.category === 'string' && body.category.trim() ? body.category.trim().slice(0, 40) : comm.category,
          language: perm.isOwner && typeof body.language === 'string' && body.language.trim() ? body.language.trim().slice(0, 40) : comm.language,
          visibility: perm.isOwner ? nextVisibility : comm.visibility,
          rules: Array.isArray(body.rules)
            ? body.rules.map((r: unknown) => String(r).trim().slice(0, 140)).filter(Boolean).slice(0, 20)
            : comm.rules,
          channels: Array.isArray(body.channels)
            ? body.channels.map((c: unknown) => String(c).trim().slice(0, 40)).filter(Boolean).slice(0, 25)
            : comm.channels,
          onboardingConfig: nextOnboardingConfig,
        })
        .where(eq(communities.id, communityId))
        .returning();
      return NextResponse.json({ community: updated });
    }

    if (action === 'approve_member' || action === 'reject_member') {
      const communityId = parsePositiveInt(body.communityId);
      const targetUserId = parsePositiveInt(body.userId);
      if (!communityId || !targetUserId) {
        return NextResponse.json({ error: 'Valid communityId and userId required' }, { status: 400 });
      }
      const perm = await canModerateCommunity(user.id, communityId);
      if (!perm.exists) return NextResponse.json({ error: 'Community not found' }, { status: 404 });
      if (!perm.isModerator) {
        return NextResponse.json({ error: 'Only the community owner or active moderators can review join requests' }, { status: 403 });
      }
      const [mem] = await db
        .select()
        .from(communityMembers)
        .where(and(eq(communityMembers.communityId, communityId), eq(communityMembers.userId, targetUserId)))
        .limit(1);
      if (!mem) {
        return NextResponse.json({ error: 'Membership request not found' }, { status: 404 });
      }
      if (action === 'approve_member') {
        const [updated] = await db
          .update(communityMembers)
          .set({ status: 'active' })
          .where(eq(communityMembers.id, mem.id))
          .returning();
        if (mem.status !== 'active') {
          await db
            .update(communities)
            .set({ memberCount: sql`${communities.memberCount} + 1` })
            .where(eq(communities.id, communityId));
        }
        if (targetUserId !== user.id) {
          await db.insert(notifications).values({
            userId: targetUserId,
            type: 'community_membership',
            title: `Approved: ${perm.community?.name || 'Community'}`,
            body: 'Your community membership request has been approved.',
            linkPath: `/communities?community=${communityId}`,
          });
        }
        await recordAuditLog({
          actorUserId: user.id,
          action: 'COMMUNITY_MEMBER_APPROVED',
          targetType: 'community',
          targetId: String(communityId),
          metadata: { targetUserId },
        });
        return NextResponse.json({ member: updated });
      } else {
        await db.delete(communityMembers).where(eq(communityMembers.id, mem.id));
        if (mem.status === 'active') {
          await db
            .update(communities)
            .set({ memberCount: sql`GREATEST(0, ${communities.memberCount} - 1)` })
            .where(eq(communities.id, communityId));
        }
        if (targetUserId !== user.id) {
          await db.insert(notifications).values({
            userId: targetUserId,
            type: 'community_membership',
            title: `Membership Declined: ${perm.community?.name || 'Community'}`,
            body: 'Your community join request was declined by a moderator.',
            linkPath: '/communities',
          });
        }
        return NextResponse.json({ rejected: true });
      }
    }

    if (action === 'set_member_role') {
      const communityId = parsePositiveInt(body.communityId);
      const targetUserId = parsePositiveInt(body.userId);
      const role = ['moderator', 'member'].includes(String(body.role)) ? String(body.role) : '';
      if (!communityId || !targetUserId || !role) {
        return NextResponse.json({ error: 'Valid communityId, userId, and role (moderator/member) required' }, { status: 400 });
      }
      const perm = await canModerateCommunity(user.id, communityId);
      if (!perm.exists || !perm.community) return NextResponse.json({ error: 'Community not found' }, { status: 404 });
      if (!perm.isOwner) {
        return NextResponse.json({ error: 'Only the community owner can assign or revoke Community Moderator roles' }, { status: 403 });
      }
      if (targetUserId === perm.community.ownerId) {
        return NextResponse.json({ error: 'Owner role cannot be changed' }, { status: 400 });
      }
      const [updated] = await db
        .update(communityMembers)
        .set({ role })
        .where(and(eq(communityMembers.communityId, communityId), eq(communityMembers.userId, targetUserId)))
        .returning();
      if (!updated) return NextResponse.json({ error: 'Community member not found' }, { status: 404 });
      if (targetUserId !== user.id) {
        await db.insert(notifications).values({
          userId: targetUserId,
          type: 'community_role',
          title: `${perm.community.name}: Role updated to ${role}`,
          body: `${user.displayName} updated your community role to ${role}.`,
          linkPath: `/communities?community=${communityId}`,
        });
      }
      await recordAuditLog({
        actorUserId: user.id,
        action: 'COMMUNITY_MEMBER_ROLE_SET',
        targetType: 'community',
        targetId: String(communityId),
        metadata: { targetUserId, role },
      });
      return NextResponse.json({ member: updated });
    }

    if (action === 'moderate_member') {
      const communityId = parsePositiveInt(body.communityId);
      const targetUserId = parsePositiveInt(body.userId);
      const decision = ['kick', 'ban', 'unban'].includes(String(body.decision)) ? String(body.decision) : '';
      if (!communityId || !targetUserId || !decision) {
        return NextResponse.json({ error: 'Valid communityId, userId, and decision (kick/ban/unban) required' }, { status: 400 });
      }
      const perm = await canModerateCommunity(user.id, communityId);
      if (!perm.exists || !perm.community) return NextResponse.json({ error: 'Community not found' }, { status: 404 });
      if (!perm.isModerator) {
        return NextResponse.json({ error: 'Community moderation requires owner or active moderator status' }, { status: 403 });
      }
      if (targetUserId === perm.community.ownerId) {
        return NextResponse.json({ error: 'Community owner cannot be kicked or banned' }, { status: 400 });
      }
      const [mem] = await db
        .select()
        .from(communityMembers)
        .where(and(eq(communityMembers.communityId, communityId), eq(communityMembers.userId, targetUserId)))
        .limit(1);
      if (!mem) return NextResponse.json({ error: 'Member not found' }, { status: 404 });
      if (!perm.isOwner && ['owner', 'admin', 'moderator'].includes(mem.role)) {
        return NextResponse.json({ error: 'Only the community owner can kick or ban another moderator' }, { status: 403 });
      }
      if (decision === 'kick') {
        await db.delete(communityMembers).where(eq(communityMembers.id, mem.id));
        if (mem.status === 'active') {
          await db
            .update(communities)
            .set({ memberCount: sql`GREATEST(0, ${communities.memberCount} - 1)` })
            .where(eq(communities.id, communityId));
        }
        return NextResponse.json({ decision: 'kicked' });
      } else if (decision === 'ban') {
        const [updated] = await db
          .update(communityMembers)
          .set({ status: 'banned', role: 'member' })
          .where(eq(communityMembers.id, mem.id))
          .returning();
        if (mem.status === 'active') {
          await db
            .update(communities)
            .set({ memberCount: sql`GREATEST(0, ${communities.memberCount} - 1)` })
            .where(eq(communities.id, communityId));
        }
        return NextResponse.json({ member: updated, decision: 'banned' });
      } else {
        await db.delete(communityMembers).where(eq(communityMembers.id, mem.id));
        return NextResponse.json({ decision: 'unbanned' });
      }
    }

    if (action === 'delete_community') {
      const communityId = parsePositiveInt(body.communityId);
      if (!communityId) return NextResponse.json({ error: 'Valid communityId required' }, { status: 400 });
      const perm = await canModerateCommunity(user.id, communityId);
      if (!perm.exists || !perm.community) return NextResponse.json({ error: 'Community not found' }, { status: 404 });
      if (!perm.isOwner) {
        return NextResponse.json({ error: 'Only the community owner can delete this community' }, { status: 403 });
      }
      const evRows = await db.select({ id: communityEvents.id }).from(communityEvents).where(eq(communityEvents.communityId, communityId));
      if (evRows.length > 0) {
        await db.delete(eventRsvps).where(inArray(eventRsvps.eventId, evRows.map((e) => e.id)));
        await db.delete(communityEvents).where(eq(communityEvents.communityId, communityId));
      }
      await db.update(posts).set({ communityId: null }).where(eq(posts.communityId, communityId));
      await db.update(tickets).set({ communityId: null }).where(eq(tickets.communityId, communityId));
      await db.update(moderationReports).set({ communityId: null }).where(eq(moderationReports.communityId, communityId));
      await db.delete(communityMembers).where(eq(communityMembers.communityId, communityId));
      await db.delete(communities).where(eq(communities.id, communityId));
      return NextResponse.json({ deleted: true });
    }

    if (action === 'create_ticket') {
      const subject = String(body.subject || '').trim();
      const description = String(body.description || '').trim();
      if (!subject || !description) {
        return NextResponse.json({ error: 'Subject and description required' }, { status: 400 });
      }
      const communityId = body.communityId ? parsePositiveInt(body.communityId) : null;
      const serverId = body.serverId ? parsePositiveInt(body.serverId) : null;
      const resourceId = body.resourceId ? parsePositiveInt(body.resourceId) : null;
      if (body.communityId && !communityId) {
        return NextResponse.json({ error: 'Invalid communityId' }, { status: 400 });
      }
      if (body.serverId && !serverId) {
        return NextResponse.json({ error: 'Invalid serverId' }, { status: 400 });
      }
      if (body.resourceId && !resourceId) {
        return NextResponse.json({ error: 'Invalid resourceId' }, { status: 400 });
      }
      let commOwnerId: number | null = null;
      if (communityId) {
        const [commCheck] = await db
          .select({ id: communities.id, ownerId: communities.ownerId })
          .from(communities)
          .where(eq(communities.id, communityId))
          .limit(1);
        if (!commCheck) return NextResponse.json({ error: 'Community not found' }, { status: 404 });
        commOwnerId = commCheck.ownerId;
      }
      let srvOwnerId: number | null = null;
      if (serverId) {
        const [srvCheck] = await db
          .select({ id: servers.id, ownerId: servers.ownerId })
          .from(servers)
          .where(eq(servers.id, serverId))
          .limit(1);
        if (!srvCheck) return NextResponse.json({ error: 'Server not found' }, { status: 404 });
        srvOwnerId = srvCheck.ownerId;
      }
      let resDevId: number | null = null;
      if (resourceId) {
        const [resCheck] = await db
          .select({ id: resources.id, developerId: resources.developerId })
          .from(resources)
          .where(eq(resources.id, resourceId))
          .limit(1);
        if (!resCheck) return NextResponse.json({ error: 'Resource not found' }, { status: 404 });
        resDevId = resCheck.developerId;
      }
      const [ticket] = await db
        .insert(tickets)
        .values({
          communityId,
          serverId,
          resourceId,
          requesterId: user.id,
          category: String(body.category || 'general'),
          priority: String(body.priority || 'normal'),
          subject: subject.slice(0, 120),
          description: description.slice(0, 2000),
          status: 'open',
        })
        .returning();
      const ticketStaffRecipients = new Set<number>();
      if (commOwnerId && commOwnerId !== user.id) ticketStaffRecipients.add(commOwnerId);
      if (srvOwnerId && srvOwnerId !== user.id) ticketStaffRecipients.add(srvOwnerId);
      if (resDevId && resDevId !== user.id) ticketStaffRecipients.add(resDevId);
      if (ticketStaffRecipients.size > 0) {
        await db.insert(notifications).values(
          Array.from(ticketStaffRecipients).map((uid) => ({
            userId: uid,
            type: 'ticket_created',
            title: `New Support Ticket #${ticket.id}: ${ticket.subject}`,
            body: `Opened by ${user.displayName} (${ticket.priority}).`,
            linkPath:
              resourceId && !communityId
                ? `/developers?resource=${resourceId}`
                : communityId
                ? `/communities?community=${communityId}`
                : '/communities',
          }))
        );
      }
      return NextResponse.json({ ticket }, { status: 201 });
    }

    if (action === 'update_ticket') {
      const ticketId = parsePositiveInt(body.ticketId);
      if (!ticketId) return NextResponse.json({ error: 'Valid ticketId required' }, { status: 400 });
      const [tk] = await db.select().from(tickets).where(eq(tickets.id, ticketId)).limit(1);
      if (!tk) return NextResponse.json({ error: 'Ticket not found' }, { status: 404 });
      let isCommStaff = false;
      if (tk.communityId) {
        const [comm] = await db.select().from(communities).where(eq(communities.id, tk.communityId)).limit(1);
        isCommStaff = Boolean(comm && comm.ownerId === user.id);
        if (!isCommStaff) {
          const [mem] = await db
            .select({ role: communityMembers.role, status: communityMembers.status })
            .from(communityMembers)
            .where(and(eq(communityMembers.communityId, tk.communityId), eq(communityMembers.userId, user.id)))
            .limit(1);
          isCommStaff = Boolean(mem && mem.status === 'active' && ['owner', 'admin', 'moderator'].includes(mem.role));
        }
      }
      let isSrvOwner = false;
      if (tk.serverId) {
        const [srv] = await db.select().from(servers).where(eq(servers.id, tk.serverId)).limit(1);
        isSrvOwner = Boolean(srv && (await canManageServerRow(user.id, srv)));
      }
      let isResOwner = false;
      if (tk.resourceId) {
        const [resRow] = await db.select().from(resources).where(eq(resources.id, tk.resourceId)).limit(1);
        isResOwner = Boolean(resRow && (await canManageResourceRow(user.id, resRow)));
      }
      const isGlobalMod = user.roles.some((r) =>
        ['SIDEQUEST Moderator', 'SIDEQUEST Administrator'].includes(r)
      );
      const isPrivilegedStaff = isCommStaff || isSrvOwner || isResOwner || tk.assignedToId === user.id || isGlobalMod;
      if (!isPrivilegedStaff && tk.requesterId !== user.id) {
        return NextResponse.json({ error: 'Unauthorized to update this support ticket' }, { status: 403 });
      }
      if (!isPrivilegedStaff && (body.priority !== undefined || body.assignedToId !== undefined || body.staffNotes !== undefined)) {
        return NextResponse.json({ error: 'Only staff can modify ticket priority, assignment, or internal notes' }, { status: 403 });
      }
      const allowedRequesterStatus = ['open', 'closed'].includes(body.status) ? body.status : undefined;
      const [updated] = await db
        .update(tickets)
        .set({
          status: isPrivilegedStaff ? (body.status || undefined) : allowedRequesterStatus,
          priority: isPrivilegedStaff ? (body.priority || undefined) : undefined,
          assignedToId:
            isPrivilegedStaff && body.assignedToId !== undefined
              ? body.assignedToId
                ? parsePositiveInt(body.assignedToId)
                : null
              : undefined,
          staffNotes: isPrivilegedStaff && body.staffNotes !== undefined ? String(body.staffNotes) : undefined,
          updatedAt: new Date(),
        })
        .where(eq(tickets.id, ticketId))
        .returning();
      const ticketLinkPath =
        tk.resourceId && !tk.communityId
          ? `/developers?resource=${tk.resourceId}`
          : tk.communityId
          ? `/communities?community=${tk.communityId}`
          : '/communities';
      if (updated.status !== tk.status) {
        const notifyIds = new Set<number>();
        if (tk.requesterId !== user.id) notifyIds.add(tk.requesterId);
        if (updated.assignedToId && updated.assignedToId !== user.id) notifyIds.add(updated.assignedToId);
        if (notifyIds.size > 0) {
          await db.insert(notifications).values(
            Array.from(notifyIds).map((uid) => ({
              userId: uid,
              type: 'ticket_update',
              title: `Ticket #${tk.id} ${updated.status}: ${tk.subject}`,
              body: `Updated by ${user.displayName}.`,
              linkPath: ticketLinkPath,
            }))
          );
        }
      } else if (updated.assignedToId && updated.assignedToId !== tk.assignedToId && updated.assignedToId !== user.id) {
        await db.insert(notifications).values({
          userId: updated.assignedToId,
          type: 'ticket_assigned',
          title: `Assigned Support Ticket #${tk.id}`,
          body: tk.subject,
          linkPath: ticketLinkPath,
        });
      }
      return NextResponse.json({ ticket: updated });
    }

    if (action === 'reply_ticket') {
      const ticketId = parsePositiveInt(body.ticketId);
      const replyBody = String(body.body || '').trim();
      if (!ticketId || !replyBody) {
        return NextResponse.json({ error: 'Valid ticketId and reply body required' }, { status: 400 });
      }
      const [tk] = await db.select().from(tickets).where(eq(tickets.id, ticketId)).limit(1);
      if (!tk) {
        return NextResponse.json({ error: 'Ticket not found' }, { status: 404 });
      }
      let isCommStaff = false;
      let commOwnerId: number | null = null;
      if (tk.communityId) {
        const [comm] = await db.select().from(communities).where(eq(communities.id, tk.communityId)).limit(1);
        commOwnerId = comm?.ownerId ?? null;
        isCommStaff = Boolean(comm && comm.ownerId === user.id);
        if (!isCommStaff) {
          const [mem] = await db
            .select({ role: communityMembers.role, status: communityMembers.status })
            .from(communityMembers)
            .where(and(eq(communityMembers.communityId, tk.communityId), eq(communityMembers.userId, user.id)))
            .limit(1);
          isCommStaff = Boolean(mem && mem.status === 'active' && ['owner', 'admin', 'moderator'].includes(mem.role));
        }
      }
      let isSrvOwner = false;
      if (tk.serverId) {
        const [srv] = await db.select().from(servers).where(eq(servers.id, tk.serverId)).limit(1);
        isSrvOwner = Boolean(srv && (await canManageServerRow(user.id, srv)));
      }
      let isResOwner = false;
      let resDevId: number | null = null;
      if (tk.resourceId) {
        const [resRow] = await db.select().from(resources).where(eq(resources.id, tk.resourceId)).limit(1);
        resDevId = resRow?.developerId ?? null;
        isResOwner = Boolean(resRow && (await canManageResourceRow(user.id, resRow)));
      }
      const isGlobalMod = user.roles.some((r) =>
        ['SIDEQUEST Moderator', 'SIDEQUEST Administrator'].includes(r)
      );
      const isStaff = isCommStaff || isSrvOwner || isResOwner || tk.assignedToId === user.id || isGlobalMod;
      if (!isStaff && tk.requesterId !== user.id) {
        return NextResponse.json({ error: 'Unauthorized to reply to this support ticket' }, { status: 403 });
      }
      const [reply] = await db
        .insert(ticketReplies)
        .values({
          ticketId,
          authorId: user.id,
          authorLabel: user.displayName,
          body: replyBody.slice(0, 2000),
          isStaffNote: isStaff && Boolean(body.isStaffNote),
        })
        .returning();
      await db.update(tickets).set({ updatedAt: new Date() }).where(eq(tickets.id, ticketId));
      if (!reply.isStaffNote) {
        const replyNotifyIds = new Set<number>();
        if (tk.requesterId !== user.id) replyNotifyIds.add(tk.requesterId);
        if (tk.assignedToId && tk.assignedToId !== user.id) replyNotifyIds.add(tk.assignedToId);
        if (commOwnerId && commOwnerId !== user.id && tk.requesterId === user.id) {
          replyNotifyIds.add(commOwnerId);
        }
        if (resDevId && resDevId !== user.id && tk.requesterId === user.id) {
          replyNotifyIds.add(resDevId);
        }
        if (replyNotifyIds.size > 0) {
          const replyLinkPath =
            tk.resourceId && !tk.communityId
              ? `/developers?resource=${tk.resourceId}`
              : tk.communityId
              ? `/communities?community=${tk.communityId}`
              : '/communities';
          await db.insert(notifications).values(
            Array.from(replyNotifyIds).map((uid) => ({
              userId: uid,
              type: 'ticket_reply',
              title: `Reply on Ticket #${tk.id}: ${tk.subject}`,
              body: `${user.displayName}: ${reply.body.slice(0, 120)}`,
              linkPath: replyLinkPath,
            }))
          );
        }
      }
      return NextResponse.json({ reply }, { status: 201 });
    }

    if (action === 'edit_event') {
      const eventId = parsePositiveInt(body.eventId);
      if (!eventId) return NextResponse.json({ error: 'Valid eventId required' }, { status: 400 });
      const [ev] = await db.select().from(communityEvents).where(eq(communityEvents.id, eventId)).limit(1);
      if (!ev) return NextResponse.json({ error: 'Event not found' }, { status: 404 });
      const isGlobalMod = user.roles.some((r) => ['SIDEQUEST Moderator', 'SIDEQUEST Administrator'].includes(r));
      const commMod = ev.communityId ? (await canModerateCommunity(user.id, ev.communityId)).isModerator : false;
      if (ev.creatorId !== user.id && !commMod && !isGlobalMod) {
        return NextResponse.json({ error: 'Not authorized to edit this event' }, { status: 403 });
      }
      const nextStartsAt = body.startsAt ? new Date(String(body.startsAt)) : ev.startsAt;
      if (Number.isNaN(nextStartsAt.getTime())) {
        return NextResponse.json({ error: 'Invalid event start date' }, { status: 400 });
      }
      const nextTitle =
        typeof body.title === 'string' && body.title.trim() ? body.title.trim().slice(0, 120) : ev.title;
      const [updated] = await db
        .update(communityEvents)
        .set({
          title: nextTitle,
          description:
            typeof body.description === 'string' ? body.description.trim().slice(0, 1500) : ev.description,
          eventType:
            typeof body.eventType === 'string' && body.eventType.trim()
              ? body.eventType.trim().slice(0, 40)
              : ev.eventType,
          startsAt: nextStartsAt,
          locationOrLink:
            typeof body.locationOrLink === 'string'
              ? (sanitizeHttpUrl(body.locationOrLink, 300) || body.locationOrLink.trim().slice(0, 160))
              : ev.locationOrLink,
        })
        .where(eq(communityEvents.id, eventId))
        .returning();
      return NextResponse.json({ event: updated });
    }

    if (action === 'delete_event') {
      const eventId = parsePositiveInt(body.eventId);
      if (!eventId) return NextResponse.json({ error: 'Valid eventId required' }, { status: 400 });
      const [ev] = await db.select().from(communityEvents).where(eq(communityEvents.id, eventId)).limit(1);
      if (!ev) return NextResponse.json({ error: 'Event not found' }, { status: 404 });
      const isGlobalMod = user.roles.some((r) => ['SIDEQUEST Moderator', 'SIDEQUEST Administrator'].includes(r));
      const commMod = ev.communityId ? (await canModerateCommunity(user.id, ev.communityId)).isModerator : false;
      if (ev.creatorId !== user.id && !commMod && !isGlobalMod) {
        return NextResponse.json({ error: 'Not authorized to delete this event' }, { status: 403 });
      }
      await db.delete(eventRsvps).where(eq(eventRsvps.eventId, eventId));
      await db.delete(communityEvents).where(eq(communityEvents.id, eventId));
      await recordAuditLog({
        actorUserId: user.id,
        action: 'EVENT_DELETED',
        targetType: 'community_event',
        targetId: String(eventId),
      });
      return NextResponse.json({ deleted: true, eventId });
    }

    if (action === 'delete_ticket') {
      const ticketId = parsePositiveInt(body.ticketId);
      if (!ticketId) return NextResponse.json({ error: 'Valid ticketId required' }, { status: 400 });
      const [tk] = await db.select().from(tickets).where(eq(tickets.id, ticketId)).limit(1);
      if (!tk) return NextResponse.json({ error: 'Ticket not found' }, { status: 404 });
      const isGlobalMod = user.roles.some((r) => ['SIDEQUEST Moderator', 'SIDEQUEST Administrator'].includes(r));
      const commMod = tk.communityId ? (await canModerateCommunity(user.id, tk.communityId)).isModerator : false;
      let srvMgr = false;
      if (tk.serverId) {
        const [srvRow] = await db
          .select({ ownerId: servers.ownerId, organizationId: servers.organizationId })
          .from(servers)
          .where(eq(servers.id, tk.serverId))
          .limit(1);
        srvMgr = srvRow ? await canManageServerRow(user.id, srvRow) : false;
      }
      let resMgr = false;
      if (tk.resourceId) {
        const [resRow] = await db
          .select({ developerId: resources.developerId, organizationId: resources.organizationId })
          .from(resources)
          .where(eq(resources.id, tk.resourceId))
          .limit(1);
        resMgr = resRow ? await canManageResourceRow(user.id, resRow) : false;
      }
      const canDelete = tk.requesterId === user.id || commMod || srvMgr || resMgr || isGlobalMod;
      if (!canDelete) {
        return NextResponse.json({ error: 'Not authorized to delete this ticket' }, { status: 403 });
      }
      await db.delete(ticketReplies).where(eq(ticketReplies.ticketId, ticketId));
      await db.delete(tickets).where(eq(tickets.id, ticketId));
      await recordAuditLog({
        actorUserId: user.id,
        action: 'TICKET_DELETED',
        targetType: 'ticket',
        targetId: String(ticketId),
      });
      return NextResponse.json({ deleted: true, ticketId });
    }

    return NextResponse.json({ error: 'Unsupported action' }, { status: 400 });
  } catch (err) {
    if (classifyDatabaseSetupError(err)) {
      return NextResponse.json(
        { error: 'Supabase PostgreSQL setup is pending.', setupRequired: true },
        { status: 503 }
      );
    }
    logRouteError('Communities POST failed', err);
    return NextResponse.json({ error: 'Failed to process community action' }, { status: 500 });
  }
}
