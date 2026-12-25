import { NextRequest, NextResponse } from 'next/server';
import { classifyDatabaseSetupError, db, isDatabaseConfigured } from '@/src/db/index.ts';
import {
  distributionDeliveries,
  distributionPosts,
  integrations,
  posts,
  smartLinks,
} from '@/src/db/schema.ts';
import { recordAuditLog, verifyBearerUser } from '@/src/lib/auth.ts';
import { decryptSecret } from '@/src/lib/crypto-vault.ts';
import {
  aggregateDistributionStatus,
  DISTRIBUTION_PLATFORM_META,
  type DistributionDeliveryResult,
  type DistributionPlatform,
} from '@/src/lib/distribution.ts';
import { generateShortSlug, validateSafeRedirectUrl } from '@/src/lib/smart-links.ts';
import { parseJsonBody, resolveAndVerifyExternalUrl } from '@/src/lib/validation.ts';
import { logRouteError } from '@/src/lib/safe-log.ts';
import { and, desc, eq, inArray } from 'drizzle-orm';

export const dynamic = 'force-dynamic';

const VALID_PLATFORMS = new Set<string>(Object.keys(DISTRIBUTION_PLATFORM_META));

export async function GET(req: NextRequest) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json({ error: 'Database setup pending.', setupRequired: true }, { status: 503 });
  }
  const user = await verifyBearerUser(req);
  if (!user) return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  try {
    const history = await db
      .select()
      .from(distributionPosts)
      .where(eq(distributionPosts.authorUserId, user.id))
      .orderBy(desc(distributionPosts.createdAt))
      .limit(30);

    const postIds = history.map((h) => h.id);
    const deliveries = postIds.length
      ? await db
          .select()
          .from(distributionDeliveries)
          .where(inArray(distributionDeliveries.postId, postIds))
      : [];

    const enriched = history.map((h) => ({
      ...h,
      deliveries: deliveries.filter((d) => d.postId === h.id),
    }));

    return NextResponse.json({
      ok: true,
      platforms: DISTRIBUTION_PLATFORM_META,
      posts: enriched,
    });
  } catch (err) {
    if (classifyDatabaseSetupError(err)) {
      return NextResponse.json({ ok: true, setupRequired: true, platforms: DISTRIBUTION_PLATFORM_META, posts: [] });
    }
    logRouteError('Distribution GET failed', err);
    return NextResponse.json({ error: 'Failed to load distribution history' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json({ error: 'Database setup pending.', setupRequired: true }, { status: 503 });
  }
  const user = await verifyBearerUser(req);
  if (!user) return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  const body = await parseJsonBody(req);
  if (!body) return NextResponse.json({ error: 'Invalid JSON payload' }, { status: 400 });

  const title = String(body.title || '').trim().slice(0, 120);
  const content = String(body.body || '').trim().slice(0, 1800);
  const rawTargets = Array.isArray(body.targets) ? body.targets : [];
  const targets = Array.from(
    new Set(rawTargets.map((t) => String(t)).filter((t) => VALID_PLATFORMS.has(t)))
  ) as DistributionPlatform[];

  if (title.length < 3 || content.length < 5) {
    return NextResponse.json({ error: 'Title and message body are required.' }, { status: 400 });
  }
  if (targets.length === 0) {
    return NextResponse.json({ error: 'Select at least one target platform.' }, { status: 400 });
  }

  let safeShareUrl: string | null = null;
  if (body.shareUrl && String(body.shareUrl).trim()) {
    const check = validateSafeRedirectUrl(String(body.shareUrl));
    if (!check.ok) {
      return NextResponse.json({ error: `Share URL rejected: ${check.reason}` }, { status: 400 });
    }
    safeShareUrl = check.url;
  }

  const hashtags = Array.isArray(body.hashtags)
    ? body.hashtags.map((h) => String(h).trim().slice(0, 32)).filter(Boolean).slice(0, 8)
    : [];

  const deliveries: DistributionDeliveryResult[] = [];

  for (const target of targets) {
    if (target === 'sidequest_feed') {
      try {
        const [createdPost] = await db
          .insert(posts)
          .values({
            authorId: user.id,
            channel: 'Announcements',
            postType: 'announcement',
            title,
            content,
            mediaUrl: safeShareUrl,
            hashtags: hashtags.length ? hashtags : ['#SIDEQUEST'],
            visibility: 'public',
          })
          .returning();
        deliveries.push({
          platform: 'sidequest_feed',
          status: 'Published',
          message: `Published to SIDEQUEST Social Feed (#${createdPost.id}).`,
          externalId: String(createdPost.id),
        });
      } catch (e) {
        deliveries.push({
          platform: 'sidequest_feed',
          status: 'Failed',
          message: e instanceof Error ? e.message : 'Feed insert failed.',
        });
      }
      continue;
    }

    if (target === 'smart_link') {
      if (!safeShareUrl) {
        deliveries.push({
          platform: 'smart_link',
          status: 'Needs User Action',
          message: 'Provide an allowlisted Share URL to generate a Smart Link.',
        });
        continue;
      }
      try {
        const slug = generateShortSlug('dist');
        const [createdLink] = await db
          .insert(smartLinks)
          .values({
            slug,
            ownerUserId: user.id,
            workspaceId: String(body.workspaceId || 'creator_hub').slice(0, 40),
            linkType: 'custom',
            title,
            description: content.slice(0, 200),
            targetUrl: safeShareUrl,
          })
          .returning();
        deliveries.push({
          platform: 'smart_link',
          status: 'Published',
          message: `Created Smart Link /l/${createdLink.slug}`,
          externalUrl: `/l/${createdLink.slug}`,
          externalId: createdLink.slug,
        });
      } catch (e) {
        deliveries.push({
          platform: 'smart_link',
          status: 'Failed',
          message: e instanceof Error ? e.message : 'Smart Link table missing (run migration 0017).',
        });
      }
      continue;
    }

    if (target === 'discord_webhook') {
      const [hook] = await db
        .select()
        .from(integrations)
        .where(and(eq(integrations.userId, user.id), eq(integrations.provider, 'Discord Webhook')))
        .limit(1);
      if (!hook || hook.status !== 'connected' || !hook.accessToken) {
        deliveries.push({
          platform: 'discord_webhook',
          status: 'Permission Missing',
          message: 'No verified Discord Webhook connected. Configure one in Integrations Center.',
        });
        continue;
      }
      try {
        const url = decryptSecret(hook.accessToken);
        const verified = await resolveAndVerifyExternalUrl(url, 400);
        if (!verified) {
          deliveries.push({ platform: 'discord_webhook', status: 'Failed', message: 'Webhook URL failed validation.' });
          continue;
        }
        const res = await fetch(verified, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          redirect: 'error',
          signal: AbortSignal.timeout(8000),
          body: JSON.stringify({
            username: 'SIDEQUEST NETWORK',
            embeds: [{ title, description: `${content}${safeShareUrl ? `\n\n${safeShareUrl}` : ''}`, color: 3899382 }],
          }),
        });
        deliveries.push(
          res.ok
            ? { platform: 'discord_webhook', status: 'Published', message: `Discord Webhook accepted (HTTP ${res.status}).` }
            : { platform: 'discord_webhook', status: 'Failed', message: `Discord Webhook returned HTTP ${res.status}.` }
        );
      } catch (e) {
        deliveries.push({ platform: 'discord_webhook', status: 'Failed', message: e instanceof Error ? e.message : 'Webhook error.' });
      }
      continue;
    }

    if (target === 'discord_bot') {
      deliveries.push({
        platform: 'discord_bot',
        status: 'Needs User Action',
        message: 'Post directly to mapped bot channels inside Integrations → Discord Community Dashboard (requires Owner/Admin guild consent).',
      });
      continue;
    }

    if (target === 'twitch_live') {
      const [tw] = await db
        .select()
        .from(integrations)
        .where(and(eq(integrations.userId, user.id), eq(integrations.provider, 'Twitch OAuth')))
        .limit(1);
      if (!tw || tw.status !== 'connected') {
        deliveries.push({
          platform: 'twitch_live',
          status: 'Permission Missing',
          message: 'Connect Twitch OAuth2 first to generate verified channel links.',
        });
        continue;
      }
      const channelUrl = `https://twitch.tv/${encodeURIComponent(tw.providerUsername || '')}`;
      deliveries.push({
        platform: 'twitch_live',
        status: 'Needs User Action',
        message: `Verified Twitch channel ${channelUrl}. Stream state is never changed automatically by SIDEQUEST.`,
        externalUrl: channelUrl,
      });
      continue;
    }

    if (target === 'youtube_checklist') {
      deliveries.push({
        platform: 'youtube_checklist',
        status: 'Needs User Action',
        message: 'Direct YouTube upload is not enabled (least-privilege readonly). Copy this draft and open YouTube Studio to publish.',
        externalUrl: 'https://studio.youtube.com/',
      });
      continue;
    }
  }

  const overallStatus = aggregateDistributionStatus(deliveries);

  try {
    const [savedPost] = await db
      .insert(distributionPosts)
      .values({
        authorUserId: user.id,
        workspaceId: String(body.workspaceId || 'creator_hub').slice(0, 40),
        title,
        body: content,
        shareUrl: safeShareUrl,
        hashtags,
        targetPlatforms: targets,
        overallStatus,
      })
      .returning();

    for (const d of deliveries) {
      await db.insert(distributionDeliveries).values({
        postId: savedPost.id,
        platform: d.platform,
        status: d.status,
        message: d.message,
        externalUrl: d.externalUrl || null,
        externalId: d.externalId || null,
        deliveredAt: d.status === 'Published' ? new Date() : null,
      });
    }

    await recordAuditLog({
      actorUserId: user.id,
      action: 'DISTRIBUTION_DISPATCHED',
      targetType: 'distribution_post',
      targetId: String(savedPost.id),
      metadata: { overallStatus, targets },
    });

    return NextResponse.json({
      ok: true,
      post: savedPost,
      overallStatus,
      deliveries,
    });
  } catch (err) {
    if (classifyDatabaseSetupError(err)) {
      return NextResponse.json({
        ok: true,
        setupRequired: true,
        overallStatus,
        deliveries,
      });
    }
    logRouteError('Distribution POST failed', err);
    return NextResponse.json({ error: 'Failed to record distribution results' }, { status: 500 });
  }
}
