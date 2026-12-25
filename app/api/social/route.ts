import { NextRequest, NextResponse } from 'next/server';
import { classifyDatabaseSetupError, db, isDatabaseConfigured } from '@/src/db/index.ts';
import {
  posts,
  postComments,
  postReactions,
  follows,
  friendships,
  communities,
  communityMembers,
  moderationReports,
  notifications,
  users,
} from '@/src/db/schema.ts';
import { verifyBearerUser, emitPlatformEvent } from '@/src/lib/auth.ts';
import { parseJsonBody, parsePositiveInt, sanitizeHttpUrl } from '@/src/lib/validation.ts';
import { logRouteError } from '@/src/lib/safe-log.ts';
import { servers, resources } from '@/src/db/schema.ts';
import { and, desc, eq, like, or, sql } from 'drizzle-orm';

export const dynamic = 'force-dynamic';

async function canUserAccessPost(
  userId: number,
  post: { authorId: number; visibility: string; communityId: number | null }
): Promise<boolean> {
  if (post.visibility === 'public' || post.authorId === userId) return true;
  if (post.visibility === 'friends') {
    const fr = await db
      .select({ id: friendships.id })
      .from(friendships)
      .where(
        and(
          eq(friendships.status, 'accepted'),
          or(
            and(eq(friendships.requesterId, userId), eq(friendships.addresseeId, post.authorId)),
            and(eq(friendships.requesterId, post.authorId), eq(friendships.addresseeId, userId))
          )
        )
      )
      .limit(1);
    return fr.length > 0;
  }
  if (post.visibility === 'community' && post.communityId) {
    const mem = await db
      .select({ id: communityMembers.id })
      .from(communityMembers)
      .where(
        and(
          eq(communityMembers.communityId, post.communityId),
          eq(communityMembers.userId, userId),
          eq(communityMembers.status, 'active')
        )
      )
      .limit(1);
    return mem.length > 0;
  }
  return false;
}

export async function GET(req: NextRequest) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json({
      posts: [],
      comments: [],
      userReactions: [],
      setupRequired: true,
    });
  }

  try {
    const user = await verifyBearerUser(req);
    const [allPosts, allComments] = await Promise.all([
      db.select().from(posts).orderBy(desc(posts.createdAt)),
      db.select().from(postComments).orderBy(postComments.createdAt),
    ]);

    let userReactions: (typeof postReactions.$inferSelect)[] = [];
    let userFriendships: (typeof friendships.$inferSelect)[] = [];
    let userCommMemberships: (typeof communityMembers.$inferSelect)[] = [];
    if (user) {
      [userReactions, userFriendships, userCommMemberships] = await Promise.all([
        db.select().from(postReactions).where(eq(postReactions.userId, user.id)),
        db
          .select()
          .from(friendships)
          .where(or(eq(friendships.requesterId, user.id), eq(friendships.addresseeId, user.id))),
        db.select().from(communityMembers).where(eq(communityMembers.userId, user.id)),
      ]);
    }

    const acceptedFriendIds = new Set(
      userFriendships
        .filter((f) => f.status === 'accepted')
        .map((f) => (f.requesterId === user?.id ? f.addresseeId : f.requesterId))
    );
    const activeCommIds = new Set(
      userCommMemberships.filter((m) => m.status === 'active').map((m) => m.communityId)
    );
    const blockedIds = new Set(user?.safetyPrefs?.blockedUserIds || []);
    const mutedIds = new Set(user?.safetyPrefs?.mutedUserIds || []);
    const hiddenIds = new Set(user?.safetyPrefs?.hiddenPostIds || []);

    const visiblePosts = allPosts.filter((p) => {
      if (blockedIds.has(p.authorId) || mutedIds.has(p.authorId) || hiddenIds.has(p.id)) {
        return false;
      }
      if (p.visibility === 'public') return true;
      if (!user) return false;
      if (p.authorId === user.id) return true;
      if (p.visibility === 'friends') return acceptedFriendIds.has(p.authorId);
      if (p.visibility === 'community' && p.communityId) return activeCommIds.has(p.communityId);
      return false;
    });
    const visiblePostIds = new Set(visiblePosts.map((p) => p.id));

    return NextResponse.json({
      posts: visiblePosts,
      comments: allComments.filter((c) => visiblePostIds.has(c.postId)),
      userReactions,
    });
  } catch (err) {
    if (classifyDatabaseSetupError(err)) {
      return NextResponse.json({
        posts: [],
        comments: [],
        userReactions: [],
        setupRequired: true,
      });
    }
    logRouteError('Social GET failed', err);
    return NextResponse.json({ error: 'Failed to load social feed' }, { status: 500 });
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
    const action = String(body.action || 'create_post');

    if (action === 'create_post') {
      const content = String(body.content || '').trim();
      if (!content) {
        return NextResponse.json({ error: 'Post content is required' }, { status: 400 });
      }
      const communityId = body.communityId ? parsePositiveInt(body.communityId) : null;
      if (body.communityId && !communityId) {
        return NextResponse.json({ error: 'Invalid communityId' }, { status: 400 });
      }
      const visibility = ['public', 'community', 'friends', 'private'].includes(body.visibility)
        ? body.visibility
        : 'public';
      if (visibility === 'community' && !communityId) {
        return NextResponse.json({ error: 'Community visibility requires selecting a community' }, { status: 400 });
      }
      if (communityId) {
        const [commRow] = await db.select({ id: communities.id, ownerId: communities.ownerId }).from(communities).where(eq(communities.id, communityId)).limit(1);
        if (!commRow) {
          return NextResponse.json({ error: 'Community not found' }, { status: 404 });
        }
        if (visibility === 'community' && commRow.ownerId !== user.id) {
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
            return NextResponse.json(
              { error: 'Join this community before publishing community-only posts.' },
              { status: 403 }
            );
          }
        }
      }
      const mediaUrl = body.mediaUrl ? sanitizeHttpUrl(body.mediaUrl, 500) : null;
      if (body.mediaUrl && String(body.mediaUrl).trim() && !mediaUrl) {
        return NextResponse.json({ error: 'Media URL must start with http:// or https://' }, { status: 400 });
      }
      const pollOptions = Array.isArray(body.pollOptions)
        ? body.pollOptions
            .filter((o: string) => typeof o === 'string' && o.trim())
            .slice(0, 5)
            .map((label: string, idx: number) => ({
              id: `opt_${idx + 1}`,
              label: label.trim().slice(0, 80),
              votes: 0,
            }))
        : [];

      const [created] = await db
        .insert(posts)
        .values({
          authorId: user.id,
          communityId,
          channel: body.channel ? String(body.channel).slice(0, 60) : 'General',
          postType: String(body.postType || 'discussion').slice(0, 40),
          title: String(body.title || '').slice(0, 140),
          content: content.slice(0, 4000),
          mediaUrl,
          hashtags: Array.isArray(body.hashtags) ? body.hashtags.slice(0, 8).map((h: unknown) => String(h).slice(0, 32)) : [],
          pollOptions,
          linkedEntityType: body.linkedEntityType ? String(body.linkedEntityType).slice(0, 40) : null,
          linkedEntityId: body.linkedEntityId ? String(body.linkedEntityId).slice(0, 60) : null,
          linkedEntityLabel: body.linkedEntityLabel ? String(body.linkedEntityLabel).slice(0, 100) : null,
          visibility,
        })
        .returning();

      await emitPlatformEvent({
        eventType: 'CommunityPostPublished',
        actorId: user.id,
        entityType: 'post',
        entityId: String(created.id),
        payload: { postType: created.postType, communityId: created.communityId },
      });

      return NextResponse.json({ post: created }, { status: 201 });
    }

    if (action === 'comment') {
      const postId = parsePositiveInt(body.postId);
      const content = String(body.content || '').trim();
      if (!postId || !content) {
        return NextResponse.json({ error: 'Valid postId and content required' }, { status: 400 });
      }
      const parentCommentId = body.parentCommentId ? parsePositiveInt(body.parentCommentId) : null;
      const [post] = await db.select().from(posts).where(eq(posts.id, postId)).limit(1);
      if (!post) {
        return NextResponse.json({ error: 'Post not found' }, { status: 404 });
      }
      if (!(await canUserAccessPost(user.id, post))) {
        return NextResponse.json({ error: 'You do not have access to this post' }, { status: 403 });
      }
      if (parentCommentId) {
        const [parentRow] = await db
          .select({ postId: postComments.postId })
          .from(postComments)
          .where(eq(postComments.id, parentCommentId))
          .limit(1);
        if (!parentRow || parentRow.postId !== postId) {
          return NextResponse.json({ error: 'Parent comment does not belong to this post' }, { status: 400 });
        }
      }
      const [comment] = await db
        .insert(postComments)
        .values({
          postId,
          parentCommentId,
          authorId: user.id,
          content: content.slice(0, 1500),
        })
        .returning();

      await db
        .update(posts)
        .set({ commentCount: sql`${posts.commentCount} + 1` })
        .where(eq(posts.id, postId));
      if (post.authorId !== user.id) {
        await db.insert(notifications).values({
          userId: post.authorId,
          type: 'comment',
          title: `${user.displayName} commented on your post`,
          body: content.slice(0, 120),
          linkPath: '/social',
        });
      }
      return NextResponse.json({ comment }, { status: 201 });
    }

    if (action === 'react') {
      const postId = parsePositiveInt(body.postId);
      const type = ['like', 'bookmark', 'repost'].includes(body.type) ? body.type : 'like';
      if (!postId) return NextResponse.json({ error: 'Valid postId required' }, { status: 400 });

      const existing = await db
        .select()
        .from(postReactions)
        .where(
          and(
            eq(postReactions.postId, postId),
            eq(postReactions.userId, user.id),
            eq(postReactions.type, type)
          )
        );

      const [post] = await db.select().from(posts).where(eq(posts.id, postId)).limit(1);
      if (!post) return NextResponse.json({ error: 'Post not found' }, { status: 404 });
      if (!(await canUserAccessPost(user.id, post))) {
        return NextResponse.json({ error: 'You do not have access to this post' }, { status: 403 });
      }

      if (existing.length > 0) {
        await db.delete(postReactions).where(eq(postReactions.id, existing[0].id));
        if (type === 'like') {
          await db
            .update(posts)
            .set({ reactionCount: sql`GREATEST(0, ${posts.reactionCount} - 1)` })
            .where(eq(posts.id, postId));
        } else if (type === 'repost') {
          await db
            .update(posts)
            .set({ repostCount: sql`GREATEST(0, ${posts.repostCount} - 1)` })
            .where(eq(posts.id, postId));
        }
        return NextResponse.json({ active: false, type });
      } else {
        await db.insert(postReactions).values({ postId, userId: user.id, type });
        if (type === 'like') {
          await db
            .update(posts)
            .set({ reactionCount: sql`${posts.reactionCount} + 1` })
            .where(eq(posts.id, postId));
        } else if (type === 'repost') {
          await db
            .update(posts)
            .set({ repostCount: sql`${posts.repostCount} + 1` })
            .where(eq(posts.id, postId));
        }
        return NextResponse.json({ active: true, type });
      }
    }

    if (action === 'vote_poll') {
      const postId = parsePositiveInt(body.postId);
      const optionId = String(body.optionId || '').trim();
      if (!postId || !optionId) {
        return NextResponse.json({ error: 'Valid postId and optionId required' }, { status: 400 });
      }
      const [postCheck] = await db.select().from(posts).where(eq(posts.id, postId)).limit(1);
      if (!postCheck) return NextResponse.json({ error: 'Post not found' }, { status: 404 });
      if (!(await canUserAccessPost(user.id, postCheck))) {
        return NextResponse.json({ error: 'You do not have access to this post' }, { status: 403 });
      }

      const txResult = await db.transaction(async (tx) => {
        const [post] = await tx.select().from(posts).where(eq(posts.id, postId)).limit(1);
        if (!post || !post.pollOptions.some((o) => o.id === optionId)) {
          return { invalidOption: true as const };
        }
        const existingVotes = await tx
          .select()
          .from(postReactions)
          .where(
            and(
              eq(postReactions.postId, postId),
              eq(postReactions.userId, user.id),
              like(postReactions.type, 'poll:%')
            )
          );
        const previousOptId = existingVotes[0]?.type.replace(/^poll:/, '') || null;
        if (previousOptId === optionId) {
          return { invalidOption: false as const, pollOptions: post.pollOptions };
        }
        const nextOpts = post.pollOptions.map((o) => {
          if (o.id === previousOptId) return { ...o, votes: Math.max(0, o.votes - 1) };
          if (o.id === optionId) return { ...o, votes: o.votes + 1 };
          return o;
        });
        if (existingVotes.length > 0) {
          await tx
            .update(postReactions)
            .set({ type: `poll:${optionId}` })
            .where(eq(postReactions.id, existingVotes[0].id));
        } else {
          await tx.insert(postReactions).values({
            postId,
            userId: user.id,
            type: `poll:${optionId}`,
          });
        }
        await tx.update(posts).set({ pollOptions: nextOpts }).where(eq(posts.id, postId));
        return { invalidOption: false as const, pollOptions: nextOpts };
      });

      if (txResult.invalidOption) {
        return NextResponse.json({ error: 'Poll option not found' }, { status: 400 });
      }
      return NextResponse.json({ pollOptions: txResult.pollOptions, votedOptionId: optionId });
    }

    if (action === 'follow') {
      const targetType = String(body.targetType || 'user');
      const targetId = parsePositiveInt(body.targetId);
      if (!targetId || !['user', 'server', 'resource', 'community'].includes(targetType)) {
        return NextResponse.json({ error: 'Valid targetType and targetId required' }, { status: 400 });
      }

      if (targetType === 'user') {
        const [targetUser] = await db.select().from(users).where(eq(users.id, targetId)).limit(1);
        if (!targetUser) return NextResponse.json({ error: 'Target user not found' }, { status: 404 });
        if (
          targetUser.safetyPrefs?.blockedUserIds?.includes(user.id) ||
          user.safetyPrefs?.blockedUserIds?.includes(targetId)
        ) {
          return NextResponse.json({ error: 'Unable to follow this user due to safety settings' }, { status: 403 });
        }
      } else if (targetType === 'server') {
        const [srv] = await db.select({ id: servers.id }).from(servers).where(eq(servers.id, targetId)).limit(1);
        if (!srv) return NextResponse.json({ error: 'Target server not found' }, { status: 404 });
      } else if (targetType === 'resource') {
        const [resRow] = await db.select({ id: resources.id }).from(resources).where(eq(resources.id, targetId)).limit(1);
        if (!resRow) return NextResponse.json({ error: 'Target resource not found' }, { status: 404 });
      } else if (targetType === 'community') {
        const [comm] = await db.select({ id: communities.id }).from(communities).where(eq(communities.id, targetId)).limit(1);
        if (!comm) return NextResponse.json({ error: 'Target community not found' }, { status: 404 });
      }

      const existing = await db
        .select()
        .from(follows)
        .where(
          and(
            eq(follows.followerId, user.id),
            eq(follows.targetType, targetType),
            eq(follows.targetId, targetId)
          )
        );
      if (existing.length > 0) {
        await db.delete(follows).where(eq(follows.id, existing[0].id));
        return NextResponse.json({ following: false });
      } else {
        await db.insert(follows).values({ followerId: user.id, targetType, targetId });
        if (targetType === 'user' && targetId !== user.id) {
          await db.insert(notifications).values({
            userId: targetId,
            type: 'follower',
            title: `${user.displayName} started following you`,
            body: `View @${user.handle} on SIDEQUEST NETWORK.`,
            linkPath: '/social',
          });
        }
        return NextResponse.json({ following: true });
      }
    }

    if (action === 'friend_request') {
      const addresseeId = parsePositiveInt(body.addresseeId);
      if (!addresseeId || addresseeId === user.id) {
        return NextResponse.json({ error: 'Invalid addressee' }, { status: 400 });
      }
      const [addressee] = await db.select().from(users).where(eq(users.id, addresseeId)).limit(1);
      if (!addressee) {
        return NextResponse.json({ error: 'Target user not found' }, { status: 404 });
      }
      if (
        addressee.safetyPrefs?.blockedUserIds?.includes(user.id) ||
        user.safetyPrefs?.blockedUserIds?.includes(addresseeId)
      ) {
        return NextResponse.json({ error: 'Unable to send friend request due to safety settings' }, { status: 403 });
      }
      const existing = await db
        .select()
        .from(friendships)
        .where(
          or(
            and(eq(friendships.requesterId, user.id), eq(friendships.addresseeId, addresseeId)),
            and(eq(friendships.requesterId, addresseeId), eq(friendships.addresseeId, user.id))
          )
        );
      if (existing.length > 0) {
        return NextResponse.json({ friendship: existing[0] });
      }
      const [created] = await db
        .insert(friendships)
        .values({ requesterId: user.id, addresseeId, status: 'pending' })
        .returning();
      await db.insert(notifications).values({
        userId: addresseeId,
        type: 'friend_request',
        title: `Friend request from ${user.displayName}`,
        body: `@${user.handle} wants to connect as friends.`,
        linkPath: '/social',
      });
      return NextResponse.json({ friendship: created }, { status: 201 });
    }

    if (action === 'friend_respond') {
      const friendshipId = parsePositiveInt(body.friendshipId);
      if (!friendshipId) {
        return NextResponse.json({ error: 'Valid friendshipId required' }, { status: 400 });
      }
      const status = ['accepted', 'declined', 'blocked'].includes(body.status) ? body.status : 'accepted';
      const [existingFriendship] = await db
        .select()
        .from(friendships)
        .where(eq(friendships.id, friendshipId))
        .limit(1);
      if (!existingFriendship) {
        return NextResponse.json({ error: 'Friend request not found' }, { status: 404 });
      }
      if (
        existingFriendship.addresseeId !== user.id &&
        !(status === 'blocked' && existingFriendship.requesterId === user.id)
      ) {
        return NextResponse.json({ error: 'Only the recipient can respond to this friend request' }, { status: 403 });
      }
      const [updated] = await db
        .update(friendships)
        .set({ status, updatedAt: new Date() })
        .where(eq(friendships.id, friendshipId))
        .returning();
      return NextResponse.json({ friendship: updated });
    }

    if (action === 'edit_post') {
      const postId = parsePositiveInt(body.postId);
      if (!postId) return NextResponse.json({ error: 'Valid postId required' }, { status: 400 });
      const [existing] = await db.select().from(posts).where(eq(posts.id, postId)).limit(1);
      if (!existing || existing.authorId !== user.id) {
        return NextResponse.json({ error: 'Only the post author can edit this post' }, { status: 403 });
      }
      const [updated] = await db
        .update(posts)
        .set({
          title: typeof body.title === 'string' ? body.title.slice(0, 140) : existing.title,
          content: typeof body.content === 'string' && body.content.trim() ? body.content.trim().slice(0, 4000) : existing.content,
          visibility: ['public', 'community', 'friends', 'private'].includes(body.visibility)
            ? body.visibility
            : existing.visibility,
          updatedAt: new Date(),
        })
        .where(eq(posts.id, postId))
        .returning();
      return NextResponse.json({ post: updated });
    }

    if (action === 'delete_post') {
      const postId = parsePositiveInt(body.postId);
      if (!postId) return NextResponse.json({ error: 'Valid postId required' }, { status: 400 });
      const [existing] = await db.select().from(posts).where(eq(posts.id, postId)).limit(1);
      const isGlobalMod = user.roles.some((r) => ['SIDEQUEST Moderator', 'SIDEQUEST Administrator'].includes(r));
      if (!existing || (existing.authorId !== user.id && !isGlobalMod)) {
        return NextResponse.json({ error: 'Only the post author or moderators can delete this post' }, { status: 403 });
      }
      await db.delete(postComments).where(eq(postComments.postId, postId));
      await db.delete(postReactions).where(eq(postReactions.postId, postId));
      await db.delete(posts).where(eq(posts.id, postId));
      return NextResponse.json({ deleted: true });
    }

    if (action === 'edit_comment') {
      const commentId = parsePositiveInt(body.commentId);
      const content = String(body.content || '').trim();
      if (!commentId || !content) {
        return NextResponse.json({ error: 'Valid commentId and content required' }, { status: 400 });
      }
      const [existing] = await db.select().from(postComments).where(eq(postComments.id, commentId)).limit(1);
      if (!existing) return NextResponse.json({ error: 'Comment not found' }, { status: 404 });
      if (existing.authorId !== user.id) {
        return NextResponse.json({ error: 'Only the comment author can edit this comment' }, { status: 403 });
      }
      const [updated] = await db
        .update(postComments)
        .set({ content: content.slice(0, 1500) })
        .where(eq(postComments.id, commentId))
        .returning();
      return NextResponse.json({ comment: updated });
    }

    if (action === 'delete_comment') {
      const commentId = parsePositiveInt(body.commentId);
      if (!commentId) return NextResponse.json({ error: 'Valid commentId required' }, { status: 400 });
      const [existing] = await db.select().from(postComments).where(eq(postComments.id, commentId)).limit(1);
      if (!existing) return NextResponse.json({ error: 'Comment not found' }, { status: 404 });
      const isGlobalMod = user.roles.some((r) => ['SIDEQUEST Moderator', 'SIDEQUEST Administrator'].includes(r));
      if (existing.authorId !== user.id && !isGlobalMod) {
        return NextResponse.json({ error: 'Only the comment author or moderators can delete this comment' }, { status: 403 });
      }
      const childReplies = await db
        .select({ id: postComments.id })
        .from(postComments)
        .where(eq(postComments.parentCommentId, commentId));
      await db.delete(postComments).where(eq(postComments.parentCommentId, commentId));
      await db.delete(postComments).where(eq(postComments.id, commentId));
      const removedCount = 1 + childReplies.length;
      await db
        .update(posts)
        .set({ commentCount: sql`GREATEST(0, ${posts.commentCount} - ${removedCount})` })
        .where(eq(posts.id, existing.postId));
      return NextResponse.json({ deleted: true, commentId, removedCount });
    }

    if (action === 'block_user' || action === 'mute_user' || action === 'hide_post') {
      const prefs = user.safetyPrefs || { blockedUserIds: [], mutedUserIds: [], hiddenPostIds: [] };
      const targetId = parsePositiveInt(body.targetId || body.targetUserId || body.postId);
      if (!targetId) return NextResponse.json({ error: 'Valid targetId required' }, { status: 400 });

      const removeMode = body.remove === true;
      const nextPrefs = {
        blockedUserIds: [...(prefs.blockedUserIds || [])],
        mutedUserIds: [...(prefs.mutedUserIds || [])],
        hiddenPostIds: [...(prefs.hiddenPostIds || [])],
      };

      if (action === 'block_user') {
        nextPrefs.blockedUserIds = removeMode
          ? nextPrefs.blockedUserIds.filter((id) => id !== targetId)
          : nextPrefs.blockedUserIds.includes(targetId)
          ? nextPrefs.blockedUserIds
          : [...nextPrefs.blockedUserIds, targetId];
      } else if (action === 'mute_user') {
        nextPrefs.mutedUserIds = removeMode
          ? nextPrefs.mutedUserIds.filter((id) => id !== targetId)
          : nextPrefs.mutedUserIds.includes(targetId)
          ? nextPrefs.mutedUserIds
          : [...nextPrefs.mutedUserIds, targetId];
      } else if (action === 'hide_post') {
        nextPrefs.hiddenPostIds = removeMode
          ? nextPrefs.hiddenPostIds.filter((id) => id !== targetId)
          : nextPrefs.hiddenPostIds.includes(targetId)
          ? nextPrefs.hiddenPostIds
          : [...nextPrefs.hiddenPostIds, targetId];
      }

      await db.update(users).set({ safetyPrefs: nextPrefs, updatedAt: new Date() }).where(eq(users.id, user.id));
      return NextResponse.json({ safetyPrefs: nextPrefs });
    }

    if (action === 'report_content') {
      const communityId = body.communityId ? parsePositiveInt(body.communityId) : null;
      const [report] = await db
        .insert(moderationReports)
        .values({
          reporterId: user.id,
          communityId,
          targetType: String(body.targetType || 'post').slice(0, 40),
          targetId: String(body.targetId || '').slice(0, 60),
          reason: String(body.reason || 'Abuse or spam').slice(0, 140),
          details: String(body.details || '').slice(0, 1000),
        })
        .returning();
      if (communityId) {
        const [comm] = await db
          .select({ ownerId: communities.ownerId, name: communities.name })
          .from(communities)
          .where(eq(communities.id, communityId))
          .limit(1);
        if (comm && comm.ownerId !== user.id) {
          await db.insert(notifications).values({
            userId: comm.ownerId,
            type: 'moderation_report',
            title: `Moderation Report in ${comm.name}`,
            body: `${report.targetType} reported: ${report.reason}`.slice(0, 160),
            linkPath: `/communities?community=${communityId}`,
          });
        }
      }
      return NextResponse.json({ report }, { status: 201 });
    }

    return NextResponse.json({ error: 'Unsupported action' }, { status: 400 });
  } catch (err) {
    if (classifyDatabaseSetupError(err)) {
      return NextResponse.json(
        { error: 'Supabase PostgreSQL setup is pending.', setupRequired: true },
        { status: 503 }
      );
    }
    logRouteError('Social POST failed', err);
    return NextResponse.json({ error: 'Failed to process social action' }, { status: 500 });
  }
}
