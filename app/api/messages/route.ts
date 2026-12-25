import { NextRequest, NextResponse } from 'next/server';
import { classifyDatabaseSetupError, db, isDatabaseConfigured } from '@/src/db/index.ts';
import {
  conversations,
  conversationMembers,
  messages,
  users,
  friendships,
  follows,
  notifications,
  moderationReports,
} from '@/src/db/schema.ts';
import { verifyBearerUser, emitPlatformEvent } from '@/src/lib/auth.ts';
import { parseJsonBody, parsePositiveInt, sanitizeHttpUrl } from '@/src/lib/validation.ts';
import { logRouteError } from '@/src/lib/safe-log.ts';
import { and, desc, eq, inArray, or } from 'drizzle-orm';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(
      { conversations: [], messages: [], members: [], setupRequired: true },
      { status: 503 }
    );
  }
  const user = await verifyBearerUser(req);
  if (!user) {
    return NextResponse.json({ conversations: [], messages: [], members: [] });
  }

  try {
    const memberships = await db
      .select()
      .from(conversationMembers)
      .where(eq(conversationMembers.userId, user.id));

    if (memberships.length === 0) {
      return NextResponse.json({ conversations: [], messages: [], members: [] });
    }

    const convIds = memberships.map((m) => m.conversationId);
    const [convs, allMembers, allMessages] = await Promise.all([
      db
        .select()
        .from(conversations)
        .where(inArray(conversations.id, convIds))
        .orderBy(desc(conversations.updatedAt)),
      db.select().from(conversationMembers).where(inArray(conversationMembers.conversationId, convIds)),
      db
        .select()
        .from(messages)
        .where(inArray(messages.conversationId, convIds))
        .orderBy(messages.createdAt),
    ]);

    return NextResponse.json({
      conversations: convs,
      members: allMembers,
      messages: allMessages,
    });
  } catch (err) {
    if (classifyDatabaseSetupError(err)) {
      return NextResponse.json(
        { conversations: [], messages: [], members: [], setupRequired: true },
        { status: 503 }
      );
    }
    logRouteError('Messages GET failed', err);
    return NextResponse.json({ error: 'Failed to load messages' }, { status: 500 });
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
    const body = await parseJsonBody(req);
    if (!body) {
      return NextResponse.json({ error: 'Invalid JSON payload' }, { status: 400 });
    }

    if (body.action === 'start_conversation') {
      const participantIds: number[] = Array.isArray(body.participantIds)
        ? Array.from(
            new Set(
              body.participantIds
                .map(parsePositiveInt)
                .filter((id: number | null): id is number => id !== null && id !== user.id)
            )
          )
        : [];
      if (participantIds.length === 0) {
        return NextResponse.json({ error: 'At least one valid recipient required' }, { status: 400 });
      }

      // Enforce recipient messagePrivacy controls & block lists
      for (const targetId of participantIds) {
        const [target] = await db.select().from(users).where(eq(users.id, targetId)).limit(1);
        if (!target) {
          return NextResponse.json({ error: 'Recipient account not found' }, { status: 404 });
        }
        if (
          target.safetyPrefs?.blockedUserIds?.includes(user.id) ||
          user.safetyPrefs?.blockedUserIds?.includes(targetId)
        ) {
          return NextResponse.json(
            { error: 'Unable to message this user due to privacy settings.' },
            { status: 403 }
          );
        }
        if (target.messagePrivacy === 'nobody') {
          return NextResponse.json(
            { error: `${target.displayName} does not accept direct messages.` },
            { status: 403 }
          );
        }
        if (target.messagePrivacy === 'friends') {
          const fr = await db
            .select()
            .from(friendships)
            .where(
              and(
                eq(friendships.status, 'accepted'),
                or(
                  and(eq(friendships.requesterId, user.id), eq(friendships.addresseeId, targetId)),
                  and(eq(friendships.requesterId, targetId), eq(friendships.addresseeId, user.id))
                )
              )
            );
          if (fr.length === 0) {
            return NextResponse.json(
              { error: `${target.displayName} only accepts messages from friends.` },
              { status: 403 }
            );
          }
        }
        if (target.messagePrivacy === 'followed') {
          const fl = await db
            .select()
            .from(follows)
            .where(
              and(
                eq(follows.followerId, targetId),
                eq(follows.targetType, 'user'),
                eq(follows.targetId, user.id)
              )
            );
          if (fl.length === 0) {
            return NextResponse.json(
              { error: `${target.displayName} only accepts messages from users they follow.` },
              { status: 403 }
            );
          }
        }
      }

      const isGroup = participantIds.length > 1 || Boolean(body.isGroup);
      const [conv] = await db
        .insert(conversations)
        .values({
          isGroup,
          title: isGroup ? String(body.title || 'Group Chat').slice(0, 80) : null,
          creatorId: user.id,
        })
        .returning();

      const now = new Date();
      const memberValues = [user.id, ...participantIds].map((uid) => ({
        conversationId: conv.id,
        userId: uid,
        lastReadAt: uid === user.id ? now : new Date(0),
      }));
      await db.insert(conversationMembers).values(memberValues);

      if (typeof body.initialMessage === 'string' && body.initialMessage.trim()) {
        await db.insert(messages).values({
          conversationId: conv.id,
          senderId: user.id,
          body: body.initialMessage.trim().slice(0, 2000),
        });
      }

      return NextResponse.json({ conversation: conv }, { status: 201 });
    }

    if (body.action === 'send_message') {
      const conversationId = parsePositiveInt(body.conversationId);
      const msgBody = String(body.body || '').trim();
      if (!conversationId || !msgBody) {
        return NextResponse.json({ error: 'Valid conversationId and message body required' }, { status: 400 });
      }

      const attachmentUrl = body.attachmentUrl ? sanitizeHttpUrl(body.attachmentUrl, 400) : null;
      if (body.attachmentUrl && String(body.attachmentUrl).trim() && !attachmentUrl) {
        return NextResponse.json({ error: 'Attachment link must start with http:// or https://' }, { status: 400 });
      }

      const allMembers = await db
        .select()
        .from(conversationMembers)
        .where(eq(conversationMembers.conversationId, conversationId));
      const callerMembership = allMembers.find((m) => m.userId === user.id);
      if (!callerMembership) {
        return NextResponse.json({ error: 'Not a member of this conversation' }, { status: 403 });
      }

      // Check block lists for direct 1:1 conversations
      const otherMemberIds = allMembers.filter((m) => m.userId !== user.id).map((m) => m.userId);
      if (otherMemberIds.length === 1) {
        const [recipient] = await db.select().from(users).where(eq(users.id, otherMemberIds[0])).limit(1);
        if (
          recipient?.safetyPrefs?.blockedUserIds?.includes(user.id) ||
          user.safetyPrefs?.blockedUserIds?.includes(otherMemberIds[0])
        ) {
          return NextResponse.json(
            { error: 'Unable to send message due to recipient privacy settings.' },
            { status: 403 }
          );
        }
      }

      let replyToId: number | null = null;
      if (body.replyToId !== undefined && body.replyToId !== null && String(body.replyToId).trim() !== '') {
        replyToId = parsePositiveInt(body.replyToId);
        if (!replyToId) {
          return NextResponse.json({ error: 'Invalid replyToId' }, { status: 400 });
        }
        const [parentMsg] = await db
          .select({ id: messages.id })
          .from(messages)
          .where(and(eq(messages.id, replyToId), eq(messages.conversationId, conversationId)))
          .limit(1);
        if (!parentMsg) {
          return NextResponse.json({ error: 'Replied-to message not found in this conversation' }, { status: 400 });
        }
      }
      const now = new Date();

      const [msg] = await db
        .insert(messages)
        .values({
          conversationId,
          senderId: user.id,
          replyToId,
          body: msgBody.slice(0, 2000),
          attachmentType: attachmentUrl ? 'link' : null,
          attachmentUrl,
        })
        .returning();

      await Promise.all([
        db.update(conversations).set({ updatedAt: now }).where(eq(conversations.id, conversationId)),
        db
          .update(conversationMembers)
          .set({ lastReadAt: now })
          .where(eq(conversationMembers.id, callerMembership.id)),
      ]);

      for (const m of allMembers) {
        if (m.userId !== user.id && !m.muted) {
          await db.insert(notifications).values({
            userId: m.userId,
            type: 'message',
            title: `New message from ${user.displayName}`,
            body: msgBody.slice(0, 100),
            linkPath: '/messages',
          });
        }
      }

      await emitPlatformEvent({
        eventType: 'MessageReceived',
        actorId: user.id,
        entityType: 'conversation',
        entityId: String(conversationId),
      });

      return NextResponse.json({ message: msg }, { status: 201 });
    }

    if (body.action === 'mark_all_read') {
      await db
        .update(conversationMembers)
        .set({ lastReadAt: new Date() })
        .where(eq(conversationMembers.userId, user.id));
      return NextResponse.json({ ok: true });
    }

    if (body.action === 'toggle_mute' || body.action === 'toggle_archive' || body.action === 'mark_read') {
      const conversationId = parsePositiveInt(body.conversationId);
      if (!conversationId) {
        return NextResponse.json({ error: 'Valid conversationId required' }, { status: 400 });
      }
      const [m] = await db
        .select()
        .from(conversationMembers)
        .where(
          and(
            eq(conversationMembers.conversationId, conversationId),
            eq(conversationMembers.userId, user.id)
          )
        );
      if (!m) return NextResponse.json({ error: 'Membership not found' }, { status: 404 });
      if (body.action === 'toggle_mute') {
        await db.update(conversationMembers).set({ muted: !m.muted }).where(eq(conversationMembers.id, m.id));
        return NextResponse.json({ muted: !m.muted });
      }
      if (body.action === 'toggle_archive') {
        await db.update(conversationMembers).set({ archived: !m.archived }).where(eq(conversationMembers.id, m.id));
        return NextResponse.json({ archived: !m.archived });
      }
      await db.update(conversationMembers).set({ lastReadAt: new Date() }).where(eq(conversationMembers.id, m.id));
      return NextResponse.json({ ok: true });
    }

    if (body.action === 'report_message') {
      const [rep] = await db
        .insert(moderationReports)
        .values({
          reporterId: user.id,
          targetType: 'message',
          targetId: String(body.messageId || body.conversationId || '').slice(0, 60),
          reason: String(body.reason || 'Abusive direct message').slice(0, 140),
          details: String(body.details || '').slice(0, 1000),
        })
        .returning();
      return NextResponse.json({ report: rep }, { status: 201 });
    }

    if (body.action === 'edit_message') {
      const messageId = parsePositiveInt(body.messageId);
      const nextBody = String(body.body || '').trim();
      if (!messageId || !nextBody) {
        return NextResponse.json({ error: 'Valid messageId and body required' }, { status: 400 });
      }
      const [existing] = await db.select().from(messages).where(eq(messages.id, messageId)).limit(1);
      if (!existing) return NextResponse.json({ error: 'Message not found' }, { status: 404 });
      if (existing.senderId !== user.id) {
        return NextResponse.json({ error: 'Only the sender can edit this message' }, { status: 403 });
      }
      const [membership] = await db
        .select({ id: conversationMembers.id })
        .from(conversationMembers)
        .where(
          and(
            eq(conversationMembers.conversationId, existing.conversationId),
            eq(conversationMembers.userId, user.id)
          )
        )
        .limit(1);
      if (!membership) {
        return NextResponse.json({ error: 'Not a member of this conversation' }, { status: 403 });
      }
      const [updated] = await db
        .update(messages)
        .set({ body: nextBody.slice(0, 2000) })
        .where(eq(messages.id, messageId))
        .returning();
      return NextResponse.json({ message: updated });
    }

    if (body.action === 'delete_message') {
      const messageId = parsePositiveInt(body.messageId);
      if (!messageId) {
        return NextResponse.json({ error: 'Valid messageId required' }, { status: 400 });
      }
      const [existing] = await db.select().from(messages).where(eq(messages.id, messageId)).limit(1);
      if (!existing) return NextResponse.json({ error: 'Message not found' }, { status: 404 });
      if (existing.senderId !== user.id) {
        return NextResponse.json({ error: 'Only the sender can delete this message' }, { status: 403 });
      }
      await db.update(messages).set({ replyToId: null }).where(eq(messages.replyToId, messageId));
      await db.delete(messages).where(eq(messages.id, messageId));
      return NextResponse.json({ deleted: true, messageId });
    }

    return NextResponse.json({ error: 'Unsupported action' }, { status: 400 });
  } catch (err) {
    if (classifyDatabaseSetupError(err)) {
      return NextResponse.json(
        { error: 'Supabase PostgreSQL setup is pending.', setupRequired: true },
        { status: 503 }
      );
    }
    logRouteError('Messages POST failed', err);
    return NextResponse.json({ error: 'Failed to process message action' }, { status: 500 });
  }
}
