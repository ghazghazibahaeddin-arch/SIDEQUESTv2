import { randomBytes } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { and, desc, eq } from 'drizzle-orm';
import { classifyDatabaseSetupError, db, isDatabaseConfigured } from '@/src/db/index.ts';
import { assetProjects, blenderAssetVersions, creatorBuildStories } from '@/src/db/schema.ts';
import { verifyBearerUser } from '@/src/lib/auth.ts';
import {
  canPublishBuildStory,
  normalizeYoutubeVideoId,
  sanitizeChapters,
} from '@/src/lib/build-story.ts';
import { resolveRequestOrigin } from '@/src/lib/oauth.ts';
import { checkEndpointRateLimit, extractClientIp, rateLimitHeaders } from '@/src/lib/rate-limit.ts';
import { canAdminAssetProject } from '@/src/lib/rbac.ts';
import { parseJsonBody } from '@/src/lib/validation.ts';

export const dynamic = 'force-dynamic';

/**
 * GET /api/build-stories — authenticated creator lists their own Build Stories.
 */
export async function GET(req: NextRequest) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json({ error: 'Database not configured.', setupRequired: true }, { status: 503 });
  }
  const user = await verifyBearerUser(req);
  if (!user) return NextResponse.json({ error: 'Authentication required' }, { status: 401 });

  try {
    const stories = await db
      .select({
        id: creatorBuildStories.id,
        slug: creatorBuildStories.slug,
        assetProjectId: creatorBuildStories.assetProjectId,
        assetVersionId: creatorBuildStories.assetVersionId,
        youtubeVideoId: creatorBuildStories.youtubeVideoId,
        youtubeVideoVerified: creatorBuildStories.youtubeVideoVerified,
        title: creatorBuildStories.title,
        summary: creatorBuildStories.summary,
        chapters: creatorBuildStories.chapters,
        status: creatorBuildStories.status,
        publishedAt: creatorBuildStories.publishedAt,
        updatedAt: creatorBuildStories.updatedAt,
      })
      .from(creatorBuildStories)
      .where(eq(creatorBuildStories.ownerUserId, user.id))
      .orderBy(desc(creatorBuildStories.updatedAt))
      .limit(30);

    const origin = resolveRequestOrigin(req);
    return NextResponse.json({
      stories: stories.map((s) => ({ ...s, url: `${origin}/build/${s.slug}` })),
    });
  } catch (err) {
    const setupErr = classifyDatabaseSetupError(err);
    if (setupErr) return NextResponse.json(setupErr, { status: 503 });
    return NextResponse.json({ error: 'Failed to load build stories' }, { status: 500 });
  }
}

/**
 * POST /api/build-stories — creates or updates a Build Story for a strictly published & approved version.
 * Enforces:
 * - owner/admin publish authorization (canAdminAssetProject — narrower than general contributor upload)
 * - canPublishBuildStory(project, version) === true (else 409)
 * - canonical 11-char YouTube video ID only (youtubeVideoVerified always false until channel upload proof exists)
 * - unique (assetProjectId, assetVersionId) updates existing story instead of duplicating
 */
export async function POST(req: NextRequest) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json({ error: 'Database not configured.', setupRequired: true }, { status: 503 });
  }
  const user = await verifyBearerUser(req);
  if (!user) return NextResponse.json({ error: 'Authentication required' }, { status: 401 });

  const rl = await checkEndpointRateLimit({
    operation: 'build_story_create',
    ip: extractClientIp(req),
    userId: user.id,
    maxRequests: 20,
    windowMs: 60 * 60_000,
    sensitivity: 'standard',
  });
  if (!rl.allowed) {
    return NextResponse.json({ error: 'Rate limit exceeded' }, { status: 429, headers: rateLimitHeaders(rl) });
  }

  const body = await parseJsonBody(req);
  if (!body) return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });

  const projectId = Number(body.assetProjectId);
  const versionId = Number(body.assetVersionId);
  if (!Number.isSafeInteger(projectId) || projectId <= 0 || !Number.isSafeInteger(versionId) || versionId <= 0) {
    return NextResponse.json({ error: 'Valid project and version are required' }, { status: 400 });
  }

  try {
    const [project] = await db.select().from(assetProjects).where(eq(assetProjects.id, projectId)).limit(1);
    const [version] = await db
      .select()
      .from(blenderAssetVersions)
      .where(and(eq(blenderAssetVersions.id, versionId), eq(blenderAssetVersions.assetProjectId, projectId)))
      .limit(1);

    if (!project || !version) {
      return NextResponse.json({ error: 'Asset version not found' }, { status: 404 });
    }
    if (!(await canAdminAssetProject(user.id, project, user.roles))) {
      return NextResponse.json({ error: 'Project owner or admin publish permission required' }, { status: 403 });
    }
    if (!canPublishBuildStory(project, version)) {
      return NextResponse.json(
        { error: 'Only published and approved versions can have a public Build Story' },
        { status: 409 }
      );
    }

    const rawVideoInput = body.youtubeVideoId;
    const hasVideoInput = rawVideoInput !== undefined && rawVideoInput !== null && String(rawVideoInput).trim() !== '';
    const videoId = hasVideoInput ? normalizeYoutubeVideoId(rawVideoInput) : null;
    if (hasVideoInput && !videoId) {
      return NextResponse.json({ error: 'Invalid YouTube video link or 11-character ID' }, { status: 400 });
    }

    const title = String(body.title || project.name)
      .replace(/[\u0000-\u001F\u007F]/g, '')
      .trim()
      .slice(0, 140);
    if (title.length < 2) {
      return NextResponse.json({ error: 'Story title is too short' }, { status: 400 });
    }
    const summary = String(body.summary || '')
      .replace(/[\u0000-\u001F\u007F]/g, '')
      .trim()
      .slice(0, 1200);
    const chapters = sanitizeChapters(body.chapters);

    // Handle unique (asset_project_id, asset_version_id) cleanly: update existing story if present.
    const [existing] = await db
      .select()
      .from(creatorBuildStories)
      .where(
        and(
          eq(creatorBuildStories.assetProjectId, project.id),
          eq(creatorBuildStories.assetVersionId, version.id)
        )
      )
      .limit(1);

    if (existing) {
      const [updated] = await db
        .update(creatorBuildStories)
        .set({
          title,
          summary,
          chapters,
          youtubeVideoId: videoId,
          youtubeVideoVerified: false, // Never infer ownership from a well-formed URL.
          status: 'published',
          updatedAt: new Date(),
          publishedAt: existing.publishedAt || new Date(),
        })
        .where(eq(creatorBuildStories.id, existing.id))
        .returning();

      return NextResponse.json(
        {
          ok: true,
          updated: true,
          story: {
            slug: updated.slug,
            url: `${resolveRequestOrigin(req)}/build/${updated.slug}`,
            youtubeVideoVerified: false,
          },
        },
        { status: 200 }
      );
    }

    const slug = randomBytes(12).toString('base64url');
    const [story] = await db
      .insert(creatorBuildStories)
      .values({
        slug,
        ownerUserId: user.id,
        assetProjectId: project.id,
        assetVersionId: version.id,
        youtubeVideoId: videoId,
        youtubeVideoVerified: false, // Never infer ownership from a well-formed URL.
        title,
        summary,
        chapters,
        status: 'published',
        publishedAt: new Date(),
      })
      .returning();

    return NextResponse.json(
      {
        ok: true,
        story: {
          slug: story.slug,
          url: `${resolveRequestOrigin(req)}/build/${story.slug}`,
          youtubeVideoVerified: false,
        },
      },
      { status: 201 }
    );
  } catch (err) {
    const setupErr = classifyDatabaseSetupError(err);
    if (setupErr) return NextResponse.json(setupErr, { status: 503 });
    return NextResponse.json({ error: 'Failed to save Build Story' }, { status: 500 });
  }
}
