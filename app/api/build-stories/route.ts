import { randomBytes } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { and, desc, eq, inArray, or } from 'drizzle-orm';
import { classifyDatabaseSetupError, db, isDatabaseConfigured } from '@/src/db/index.ts';
import {
  assetCollaborators,
  assetProjects,
  blenderAssetVersions,
  creatorBuildStories,
  organizationMembers,
} from '@/src/db/schema.ts';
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
 * GET /api/build-stories — authenticated creator or project/org admin lists manageable Build Stories.
 */
export async function GET(req: NextRequest) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json({ error: 'Database not configured.', setupRequired: true }, { status: 503 });
  }
  const user = await verifyBearerUser(req);
  if (!user) return NextResponse.json({ error: 'Authentication required' }, { status: 401 });

  try {
    const isPlatformAdmin = user.roles.includes('super_admin') || user.roles.includes('admin');
    let whereClause = eq(creatorBuildStories.ownerUserId, user.id);

    if (!isPlatformAdmin) {
      const [collabRows, memberRows] = await Promise.all([
        db
          .select({ assetProjectId: assetCollaborators.assetProjectId })
          .from(assetCollaborators)
          .where(eq(assetCollaborators.userId, user.id)),
        db
          .select({ organizationId: organizationMembers.organizationId })
          .from(organizationMembers)
          .where(eq(organizationMembers.userId, user.id)),
      ]);
      const collabProjectIds = Array.from(new Set(collabRows.map((r) => r.assetProjectId)));
      const orgIds = Array.from(new Set(memberRows.map((r) => r.organizationId)));

      const projectFilters = [eq(assetProjects.ownerId, user.id)];
      if (collabProjectIds.length > 0) {
        projectFilters.push(inArray(assetProjects.id, collabProjectIds));
      }
      if (orgIds.length > 0) {
        projectFilters.push(inArray(assetProjects.organizationId, orgIds));
      }

      const candidateProjects = await db
        .select()
        .from(assetProjects)
        .where(projectFilters.length === 1 ? projectFilters[0] : or(...projectFilters));

      const manageableProjectIds: number[] = [];
      for (const proj of candidateProjects) {
        if (await canAdminAssetProject(user.id, proj, user.roles)) {
          manageableProjectIds.push(proj.id);
        }
      }

      if (manageableProjectIds.length > 0) {
        whereClause = or(
          eq(creatorBuildStories.ownerUserId, user.id),
          inArray(creatorBuildStories.assetProjectId, manageableProjectIds)
        )!;
      }
    }

    const baseQuery = db
      .select({
        id: creatorBuildStories.id,
        slug: creatorBuildStories.slug,
        ownerUserId: creatorBuildStories.ownerUserId,
        assetProjectId: creatorBuildStories.assetProjectId,
        assetVersionId: creatorBuildStories.assetVersionId,
        youtubeVideoId: creatorBuildStories.youtubeVideoId,
        youtubeVideoVerified: creatorBuildStories.youtubeVideoVerified,
        title: creatorBuildStories.title,
        summary: creatorBuildStories.summary,
        chapters: creatorBuildStories.chapters,
        license: creatorBuildStories.license,
        framework: creatorBuildStories.framework,
        status: creatorBuildStories.status,
        revokedAt: creatorBuildStories.revokedAt,
        unpublishedAt: creatorBuildStories.unpublishedAt,
        publishedAt: creatorBuildStories.publishedAt,
        updatedAt: creatorBuildStories.updatedAt,
      })
      .from(creatorBuildStories);

    const stories = await (isPlatformAdmin ? baseQuery : baseQuery.where(whereClause))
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
 * Uses atomic ON CONFLICT (asset_project_id, asset_version_id) upsert so concurrent saves never 500.
 * Persists canonical license and framework from the approved asset project in DB.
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

    // Canonical metadata sourced strictly from the approved Asset Project/Version (Item 32).
    const canonicalLicense = String(project.license || 'All Rights Reserved').slice(0, 80);
    const canonicalFramework = Array.isArray(project.compatibility?.fivemFrameworks)
      ? project.compatibility.fivemFrameworks.filter(Boolean).join(', ').slice(0, 120)
      : '';

    const candidateSlug = randomBytes(12).toString('base64url');
    const now = new Date();

    const [existingBefore] = await db
      .select({ id: creatorBuildStories.id })
      .from(creatorBuildStories)
      .where(
        and(
          eq(creatorBuildStories.assetProjectId, project.id),
          eq(creatorBuildStories.assetVersionId, version.id)
        )
      )
      .limit(1);

    // Atomic upsert prevents duplicate-key 500 under concurrent POST requests (Item 29).
    const [story] = await db
      .insert(creatorBuildStories)
      .values({
        slug: candidateSlug,
        ownerUserId: user.id,
        assetProjectId: project.id,
        assetVersionId: version.id,
        youtubeVideoId: videoId,
        youtubeVideoVerified: false, // Never infer ownership from a well-formed URL.
        title,
        summary,
        chapters,
        license: canonicalLicense,
        framework: canonicalFramework,
        status: 'published',
        revokedAt: null,
        unpublishedAt: null,
        publishedAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [creatorBuildStories.assetProjectId, creatorBuildStories.assetVersionId],
        // Item 118: Intentionally omit ownerUserId and slug so admin edits never hijack ownership or break links.
        set: {
          title,
          summary,
          chapters,
          license: canonicalLicense,
          framework: canonicalFramework,
          youtubeVideoId: videoId,
          youtubeVideoVerified: false,
          status: 'published',
          revokedAt: null,
          unpublishedAt: null,
          updatedAt: now,
        },
      })
      .returning();

    const updated = Boolean(existingBefore);
    return NextResponse.json(
      {
        ok: true,
        updated,
        story: {
          id: story.id,
          slug: story.slug,
          ownerUserId: story.ownerUserId,
          url: `${resolveRequestOrigin(req)}/build/${story.slug}`,
          assetProjectId: story.assetProjectId,
          assetVersionId: story.assetVersionId,
          license: story.license,
          framework: story.framework,
          status: story.status,
          version: version.version,
          youtubeVideoVerified: false,
        },
      },
      { status: updated ? 200 : 201 }
    );
  } catch (err) {
    const setupErr = classifyDatabaseSetupError(err);
    if (setupErr) return NextResponse.json(setupErr, { status: 503 });
    return NextResponse.json({ error: 'Failed to save Build Story' }, { status: 500 });
  }
}

/**
 * PATCH /api/build-stories — owner/admin lifecycle transition (unpublish / withdraw / revoke).
 */
export async function PATCH(req: NextRequest) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json({ error: 'Database not configured.', setupRequired: true }, { status: 503 });
  }
  const user = await verifyBearerUser(req);
  if (!user) return NextResponse.json({ error: 'Authentication required' }, { status: 401 });

  const body = await parseJsonBody(req);
  if (!body) return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });

  const storyId = Number(body.storyId || body.id);
  const action = String(body.action || '').trim().toLowerCase();
  if (!Number.isSafeInteger(storyId) || storyId <= 0) {
    return NextResponse.json({ error: 'Valid storyId is required' }, { status: 400 });
  }
  if (!['unpublish', 'withdraw', 'revoke'].includes(action)) {
    return NextResponse.json(
      { error: 'Unsupported action. Use unpublish, withdraw, or revoke.', code: 'UNKNOWN_ACTION' },
      { status: 400 }
    );
  }

  try {
    const [story] = await db
      .select()
      .from(creatorBuildStories)
      .where(eq(creatorBuildStories.id, storyId))
      .limit(1);
    if (!story) {
      return NextResponse.json({ error: 'Build Story not found' }, { status: 404 });
    }
    const [project] = await db
      .select()
      .from(assetProjects)
      .where(eq(assetProjects.id, story.assetProjectId))
      .limit(1);
    const allowed =
      story.ownerUserId === user.id ||
      (project ? await canAdminAssetProject(user.id, project, user.roles) : false);
    if (!allowed) {
      return NextResponse.json({ error: 'Project owner or admin permission required' }, { status: 403 });
    }

    const now = new Date();
    const isRevoke = action === 'revoke';
    const [updated] = await db
      .update(creatorBuildStories)
      .set({
        status: isRevoke ? 'revoked' : 'unpublished',
        revokedAt: isRevoke ? now : story.revokedAt,
        unpublishedAt: !isRevoke ? now : story.unpublishedAt,
        updatedAt: now,
      })
      .where(eq(creatorBuildStories.id, story.id))
      .returning();

    return NextResponse.json({
      ok: true,
      story: {
        id: updated.id,
        slug: updated.slug,
        status: updated.status,
        revokedAt: updated.revokedAt,
        unpublishedAt: updated.unpublishedAt,
      },
    });
  } catch (err) {
    const setupErr = classifyDatabaseSetupError(err);
    if (setupErr) return NextResponse.json(setupErr, { status: 503 });
    return NextResponse.json({ error: 'Failed to update Build Story' }, { status: 500 });
  }
}
