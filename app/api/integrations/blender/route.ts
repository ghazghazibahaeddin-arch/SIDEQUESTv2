import { NextRequest, NextResponse } from 'next/server';
import crypto from 'node:crypto';
import { classifyDatabaseSetupError, db, isDatabaseConfigured } from '@/src/db/index.ts';
import {
  assetCollaborators,
  assetProjects,
  assetReviews,
  blenderAssetVersions,
  blenderSessions,
  notifications,
  resourceAssetLinks,
  resources,
  users,
} from '@/src/db/schema.ts';
import { recordAuditLog } from '@/src/lib/auth.ts';
import { authenticateBlenderOrWebUser } from '@/src/lib/blender-auth.ts';
import { createSignedUploadToken } from '@/src/lib/crypto-vault.ts';
import { resolveRequestOrigin } from '@/src/lib/oauth.ts';
import { enforceQuotaGate } from '@/src/lib/billing/quota-store.ts';
import {
  ASSET_COLLABORATOR_ROLES,
  canAdminAssetProject,
  canEditAssetMetadata,
  canReviewOrApproveAsset,
  canUploadAssetVersion,
  canUserActInOrg,
  resolveUserAccessScope,
  type AssetCollaboratorRole,
} from '@/src/lib/rbac.ts';
import { parseJsonBody, parsePositiveInt, sanitizeHttpUrl } from '@/src/lib/validation.ts';
import { and, desc, eq, inArray, or } from 'drizzle-orm';

export const dynamic = 'force-dynamic';

function buildAssetSlug(name: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 36);
  return `${base || 'asset'}-${Date.now().toString(36).slice(-5)}`;
}

function sanitizePreviewImages(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const item of raw.slice(0, 6)) {
    const safe = sanitizeHttpUrl(item, 400);
    if (safe && !out.includes(safe)) out.push(safe);
  }
  return out;
}

function normalizeCompatibility(raw: unknown) {
  const obj = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const allowedFrameworks = ['Standalone', 'QBCore', 'Qbox', 'ESX', 'vRP'];
  const fivemFrameworks = Array.isArray(obj.fivemFrameworks)
    ? obj.fivemFrameworks
        .map((v) => String(v).trim())
        .filter((v) => allowedFrameworks.includes(v))
        .slice(0, 6)
    : ['Standalone'];
  const engines = Array.isArray(obj.engines)
    ? obj.engines
        .map((v) => String(v).trim().slice(0, 32))
        .filter(Boolean)
        .slice(0, 6)
    : ['FiveM', 'Blender'];
  return {
    fivemFrameworks: fivemFrameworks.length > 0 ? fivemFrameworks : ['Standalone'],
    blenderMinVersion: String(obj.blenderMinVersion || '4.2').trim().slice(0, 16) || '4.2',
    fivemArtifact: String(obj.fivemArtifact || 'Latest Recommended').trim().slice(0, 48) || 'Latest Recommended',
    engines: engines.length > 0 ? engines : ['FiveM', 'Blender'],
  };
}

async function notifyAssetTeam(params: {
  assetProjectId: number;
  ownerId: number;
  actorUserId: number;
  type: string;
  title: string;
  body: string;
  linkPath?: string;
}) {
  const collabs = await db
    .select({ userId: assetCollaborators.userId })
    .from(assetCollaborators)
    .where(eq(assetCollaborators.assetProjectId, params.assetProjectId));
  const recipients = new Set<number>([params.ownerId, ...collabs.map((c) => c.userId)]);
  recipients.delete(params.actorUserId);
  if (recipients.size === 0) return;

  await db.insert(notifications).values(
    Array.from(recipients).map((uid) => ({
      userId: uid,
      type: params.type,
      title: params.title.slice(0, 120),
      body: params.body.slice(0, 220),
      linkPath: params.linkPath || '/workspace?tab=assets',
    }))
  );
}

async function notifyLinkedResourceDevelopers(params: {
  assetProjectId: number;
  actorUserId: number;
  title: string;
  body: string;
}) {
  const links = await db
    .select({ resourceId: resourceAssetLinks.resourceId })
    .from(resourceAssetLinks)
    .where(eq(resourceAssetLinks.assetProjectId, params.assetProjectId));
  if (links.length === 0) return;
  const resourceIds = Array.from(new Set(links.map((l) => l.resourceId)));
  const resRows = await db
    .select({ id: resources.id, developerId: resources.developerId })
    .from(resources)
    .where(inArray(resources.id, resourceIds));
  const devs = new Set<number>(resRows.map((r) => r.developerId));
  devs.delete(params.actorUserId);
  if (devs.size === 0) return;
  await db.insert(notifications).values(
    Array.from(devs).map((uid) => ({
      userId: uid,
      type: 'linked_asset_updated',
      title: params.title.slice(0, 120),
      body: params.body.slice(0, 220),
      linkPath: '/developers',
    }))
  );
}

export async function GET(req: NextRequest) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(
      { error: 'Supabase PostgreSQL setup is pending.', setupRequired: true },
      { status: 503 }
    );
  }
  const authResult = await authenticateBlenderOrWebUser(req);
  if (!authResult) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  }

  const { user } = authResult;
  try {
    const origin = resolveRequestOrigin(req);
    const scope = await resolveUserAccessScope(user.id);
    const accessibleIds = Array.from(scope.accessibleAssetIds);

    const [projects, sessions, versions, collaborators, reviews] = await Promise.all([
      accessibleIds.length > 0
        ? db
            .select()
            .from(assetProjects)
            .where(inArray(assetProjects.id, accessibleIds))
            .orderBy(desc(assetProjects.updatedAt))
        : Promise.resolve([]),
      db
        .select({
          id: blenderSessions.id,
          userId: blenderSessions.userId,
          blenderVersion: blenderSessions.blenderVersion,
          machineLabel: blenderSessions.machineLabel,
          scopes: blenderSessions.scopes,
          status: blenderSessions.status,
          expiresAt: blenderSessions.expiresAt,
          lastSeenAt: blenderSessions.lastSeenAt,
          createdAt: blenderSessions.createdAt,
        })
        .from(blenderSessions)
        .where(eq(blenderSessions.userId, user.id))
        .orderBy(desc(blenderSessions.createdAt)),
      db
        .select()
        .from(blenderAssetVersions)
        .where(
          or(
            eq(blenderAssetVersions.uploadedByUserId, user.id),
            ...(accessibleIds.length > 0
              ? [inArray(blenderAssetVersions.assetProjectId, accessibleIds)]
              : []),
            and(
              eq(blenderAssetVersions.visibility, 'public'),
              eq(blenderAssetVersions.publishApproved, true)
            )
          )
        )
        .orderBy(desc(blenderAssetVersions.createdAt))
        .limit(60),
      accessibleIds.length > 0
        ? db
            .select()
            .from(assetCollaborators)
            .where(inArray(assetCollaborators.assetProjectId, accessibleIds))
        : Promise.resolve([]),
      accessibleIds.length > 0
        ? db
            .select()
            .from(assetReviews)
            .where(inArray(assetReviews.assetProjectId, accessibleIds))
            .orderBy(desc(assetReviews.createdAt))
            .limit(80)
        : Promise.resolve([]),
    ]);

    return NextResponse.json({
      ok: true,
      user: { id: user.id, displayName: user.displayName, handle: user.handle },
      projects,
      sessions,
      collaborators,
      reviews,
      versions: versions.map((v) => ({
        ...v,
        storagePath: undefined,
        downloadUrl: `${origin}/api/integrations/blender/download/${v.id}`,
      })),
    });
  } catch (err) {
    if (classifyDatabaseSetupError(err)) {
      return NextResponse.json(
        { error: 'Supabase PostgreSQL setup is pending.', setupRequired: true },
        { status: 503 }
      );
    }
    console.error('Blender GET error:', err);
    return NextResponse.json({ error: 'Failed to load Blender Studio data' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(
      { error: 'Supabase PostgreSQL setup is pending.', setupRequired: true },
      { status: 503 }
    );
  }
  const authResult = await authenticateBlenderOrWebUser(req);
  if (!authResult) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  }
  const { user } = authResult;

  try {
    const body = await parseJsonBody<Record<string, any>>(req);
    if (!body) {
      return NextResponse.json({ error: 'Invalid JSON payload' }, { status: 400 });
    }
    const action = String(body.action || '');
    const origin = resolveRequestOrigin(req);

    if (action === 'create_project') {
      const name = String(body.name || '').trim().slice(0, 100);
      if (name.length < 2) {
        return NextResponse.json({ error: 'Project name must be at least 2 characters.' }, { status: 400 });
      }
      const rawPolyCount = Number(body.polyCount ?? 0);
      const rawFileSizeMb = Number(body.fileSizeMb ?? 0);
      if (!Number.isFinite(rawPolyCount) || rawPolyCount < 0 || !Number.isFinite(rawFileSizeMb) || rawFileSizeMb < 0) {
        return NextResponse.json({ error: 'polyCount and fileSizeMb must be non-negative finite numbers.' }, { status: 400 });
      }
      const organizationId = body.organizationId ? parsePositiveInt(body.organizationId) : null;
      if (body.organizationId && !organizationId) {
        return NextResponse.json({ error: 'Invalid organizationId' }, { status: 400 });
      }
      if (organizationId && !(await canUserActInOrg(user.id, organizationId, 'manage_assets'))) {
        return NextResponse.json({ error: 'Insufficient organization permissions to manage asset projects.' }, { status: 403 });
      }
      const quotaRes = await enforceQuotaGate({
        workspaceType: organizationId ? 'organization' : 'personal',
        workspaceId: organizationId || user.id,
        actorUserId: user.id,
        metric: 'asset_projects',
        delta: 1,
        operationId: `blender_project_create:${organizationId ? `org:${organizationId}` : `usr:${user.id}`}:${crypto.randomUUID()}`,
        reason: `Create 3D asset project ${name}`,
        notifyUserId: user.id,
        metadata: { organizationId, source: authResult.authMode },
      });
      if (!quotaRes.allowed) {
        return NextResponse.json(quotaRes.body, { status: quotaRes.status });
      }

      const [created] = await db
        .insert(assetProjects)
        .values({
          ownerId: user.id,
          organizationId,
          name,
          slug: buildAssetSlug(name),
          description: String(body.description || '').trim().slice(0, 1600),
          assetType: String(body.assetType || 'MLO').slice(0, 40),
          softwareUsed: String(body.softwareUsed || 'Blender 4.2 + CodeWalker').slice(0, 60),
          currentVersion: String(body.currentVersion || '1.0.0').slice(0, 24),
          polyCount: Math.round(rawPolyCount),
          fileSizeMb: Math.round(rawFileSizeMb),
          textureInfo: body.textureInfo ? String(body.textureInfo).slice(0, 120) : '',
          lodInfo: body.lodInfo ? String(body.lodInfo).slice(0, 120) : '',
          collisionInfo: body.collisionInfo ? String(body.collisionInfo).slice(0, 120) : '',
          officialLink: sanitizeHttpUrl(body.officialLink, 300),
          license: String(body.license || 'Custom / Source-Available').trim().slice(0, 80) || 'Custom / Source-Available',
          compatibility: normalizeCompatibility(body.compatibility),
          previewImages: sanitizePreviewImages(body.previewImages),
          visibility: 'private',
          reviewStatus: 'draft',
          pricingModel: 'free',
          qaSource: 'none',
          status: 'wip',
        })
        .returning();

      await recordAuditLog({
        actorUserId: user.id,
        action: 'BLENDER_PROJECT_CREATED',
        targetType: 'asset_project',
        targetId: String(created.id),
        metadata: { name: created.name, assetType: created.assetType },
      });

      return NextResponse.json({ ok: true, project: created }, { status: 201 });
    }

    if (action === 'update_project') {
      const projectId = parsePositiveInt(body.assetProjectId || body.projectId);
      if (!projectId) {
        return NextResponse.json({ error: 'Valid assetProjectId required' }, { status: 400 });
      }
      const [proj] = await db
        .select()
        .from(assetProjects)
        .where(eq(assetProjects.id, projectId))
        .limit(1);
      if (!proj || !(await canEditAssetMetadata(user.id, proj))) {
        return NextResponse.json({ error: 'Only project owners, admins, or contributors can update asset metadata.' }, { status: 403 });
      }

      const [updated] = await db
        .update(assetProjects)
        .set({
          name: typeof body.name === 'string' && body.name.trim().length >= 2 ? body.name.trim().slice(0, 100) : proj.name,
          description: body.description !== undefined ? String(body.description || '').trim().slice(0, 1600) : proj.description,
          assetType: typeof body.assetType === 'string' && body.assetType.trim() ? body.assetType.trim().slice(0, 40) : proj.assetType,
          softwareUsed: body.softwareUsed !== undefined ? String(body.softwareUsed || '').slice(0, 60) : proj.softwareUsed,
          textureInfo: body.textureInfo !== undefined ? String(body.textureInfo || '').slice(0, 120) : proj.textureInfo,
          lodInfo: body.lodInfo !== undefined ? String(body.lodInfo || '').slice(0, 120) : proj.lodInfo,
          collisionInfo: body.collisionInfo !== undefined ? String(body.collisionInfo || '').slice(0, 120) : proj.collisionInfo,
          officialLink: body.officialLink !== undefined ? sanitizeHttpUrl(body.officialLink, 300) : proj.officialLink,
          license: typeof body.license === 'string' && body.license.trim() ? body.license.trim().slice(0, 80) : proj.license,
          compatibility: body.compatibility !== undefined ? normalizeCompatibility(body.compatibility) : proj.compatibility,
          previewImages: body.previewImages !== undefined ? sanitizePreviewImages(body.previewImages) : proj.previewImages,
          tasks: Array.isArray(body.tasks) ? body.tasks : proj.tasks,
          updatedAt: new Date(),
        })
        .where(eq(assetProjects.id, proj.id))
        .returning();

      return NextResponse.json({ ok: true, project: updated });
    }

    if (action === 'submit_qa') {
      const projectId = parsePositiveInt(body.assetProjectId || body.projectId);
      if (!projectId) {
        return NextResponse.json({ error: 'Valid assetProjectId required' }, { status: 400 });
      }
      const [proj] = await db
        .select()
        .from(assetProjects)
        .where(eq(assetProjects.id, projectId))
        .limit(1);
      if (!proj || !(await canEditAssetMetadata(user.id, proj))) {
        return NextResponse.json({ error: 'Asset project not found or unauthorized' }, { status: 403 });
      }
      const qa = (body.qaSummary && typeof body.qaSummary === 'object' ? body.qaSummary : {}) as Record<string, unknown>;
      const toFinite = (val: unknown, fallback = 0) => {
        const num = Number(val);
        return Number.isFinite(num) && num >= 0 ? num : fallback;
      };
      const missingTextures = toFinite(qa.missingImagesCount, 0);
      const missingLibs = toFinite(qa.missingLibrariesCount, 0);
      const polyCount = Math.round(toFinite(qa.totalTriangles ?? qa.polyCount, proj.polyCount));
      const maxTex = Math.round(toFinite(qa.maxTextureResolution, 0));
      const blendSizeMb = toFinite(qa.blendFileSizeMb, proj.fileSizeMb);
      const materialCount = Math.round(toFinite(qa.materialCount, 0));
      const missingUvCount = toFinite(qa.meshesMissingUvCount, 0);
      const nonManifoldCount = toFinite(qa.nonManifoldEdgeCount, 0);
      const looseVertCount = toFinite(qa.looseVertexCount, 0);

      const errors = Array.isArray(qa.errors) ? qa.errors.map((e) => String(e).slice(0, 220)).slice(0, 20) : [];
      const warnings = Array.isArray(qa.warnings) ? qa.warnings.map((w) => String(w).slice(0, 220)).slice(0, 20) : [];
      const passedChecks = Array.isArray(qa.passed) ? qa.passed.map((p) => String(p).slice(0, 220)).slice(0, 20) : [];
      const fixes = Array.isArray(qa.fixes) ? qa.fixes.map((f) => String(f).slice(0, 240)).slice(0, 20) : [];

      const nextChecklist = {
        ...proj.qaChecklist,
        fileIntegrity: missingLibs === 0 && errors.length === 0 ? 'passed' : 'failed',
        missingFiles: missingTextures === 0 && missingLibs === 0 ? 'passed' : 'failed',
        textureSizes: maxTex > 4096 ? 'failed' : maxTex > 2048 ? 'warning' : maxTex > 0 ? 'passed' : 'not_checked',
        polygonCount: polyCount > 250000 ? 'warning' : polyCount > 0 ? 'passed' : 'not_checked',
        materialValidation: materialCount > 0 ? 'passed' : 'not_checked',
        lodValidation: nonManifoldCount > 0 || looseVertCount > 0 ? 'warning' : qa.checkedBmeshTopology ? 'passed' : proj.qaChecklist.lodValidation,
        collisionValidation: missingUvCount > 0 ? 'failed' : proj.qaChecklist.collisionValidation,
      };

      const qaReport = {
        qaSource: 'blender_bpy' as const,
        passed: errors.length === 0 && missingTextures === 0 && missingLibs === 0 && missingUvCount === 0,
        checkedAt: new Date().toISOString(),
        blenderVersion: typeof qa.blenderVersion === 'string' ? qa.blenderVersion.slice(0, 24) : '4.2.0',
        fileName: typeof qa.blendFileName === 'string' ? qa.blendFileName.slice(0, 120) : undefined,
        errors,
        warnings,
        passedChecks,
        fixes,
        metrics: {
          meshCount: toFinite(qa.meshCount, 0),
          totalTriangles: polyCount,
          totalVertices: toFinite(qa.totalVertices, 0),
          maxTextureResolution: maxTex,
          missingImagesCount: missingTextures,
          missingLibrariesCount: missingLibs,
          meshesMissingUvCount: missingUvCount,
          nonManifoldEdgeCount: nonManifoldCount,
          looseVertexCount: looseVertCount,
          checkedBmeshTopology: Boolean(qa.checkedBmeshTopology),
        },
      };

      const [updated] = await db
        .update(assetProjects)
        .set({
          polyCount,
          fileSizeMb: Math.round(blendSizeMb),
          textureInfo: maxTex > 0 ? `Max ${maxTex}px (${Number(qa.imageCount ?? 0)} images)` : proj.textureInfo,
          qaChecklist: nextChecklist,
          qaSource: 'blender_bpy',
          lastQaReport: qaReport,
          updatedAt: new Date(),
        })
        .where(eq(assetProjects.id, proj.id))
        .returning();

      return NextResponse.json({ ok: true, project: updated, qaReport });
    }

    if (action === 'request_upload_url') {
      const projectId = parsePositiveInt(body.assetProjectId || body.projectId);
      if (!projectId) {
        return NextResponse.json({ error: 'Valid assetProjectId required' }, { status: 400 });
      }
      const version = String(body.version || '1.0.0').trim().slice(0, 24) || '1.0.0';
      const [proj] = await db
        .select()
        .from(assetProjects)
        .where(eq(assetProjects.id, projectId))
        .limit(1);
      if (!proj || !(await canUploadAssetVersion(user.id, proj))) {
        return NextResponse.json({ error: 'Only project owners, admins, or contributors can upload asset versions.' }, { status: 403 });
      }
      const token = createSignedUploadToken({
        userId: user.id,
        assetProjectId: proj.id,
        version,
        exp: Date.now() + 10 * 60 * 1000,
        nonce: crypto.randomBytes(8).toString('hex'),
      });
      return NextResponse.json({
        ok: true,
        uploadUrl: `${origin}/api/integrations/blender/upload?token=${encodeURIComponent(token)}`,
        expiresInSec: 600,
      });
    }

    if (action === 'submit_for_review') {
      const projectId = parsePositiveInt(body.assetProjectId || body.projectId);
      if (!projectId) {
        return NextResponse.json({ error: 'Valid assetProjectId required' }, { status: 400 });
      }
      const [proj] = await db
        .select()
        .from(assetProjects)
        .where(eq(assetProjects.id, projectId))
        .limit(1);
      if (!proj || !(await canEditAssetMetadata(user.id, proj))) {
        return NextResponse.json({ error: 'Unauthorized to submit this asset for review.' }, { status: 403 });
      }

      const versionIdParam = body.versionId ? parsePositiveInt(body.versionId) : null;
      const versions = await db
        .select()
        .from(blenderAssetVersions)
        .where(eq(blenderAssetVersions.assetProjectId, proj.id))
        .orderBy(desc(blenderAssetVersions.createdAt));

      const targetVersion = versionIdParam
        ? versions.find((v) => v.id === versionIdParam)
        : versions.find((v) => v.isCurrent) || versions[0];

      if (!targetVersion) {
        return NextResponse.json(
          { error: 'Upload at least one verified asset file (.blend/.glb/.zip/.ydr/etc.) before submitting for review.' },
          { status: 400 }
        );
      }

      if (proj.lastQaReport && proj.lastQaReport.qaSource === 'blender_bpy' && proj.lastQaReport.passed === false) {
        return NextResponse.json(
          {
            error: `Blender QA reported blocking error(s): ${proj.lastQaReport.errors[0] || 'Resolve QA errors before submitting.'}`,
          },
          { status: 400 }
        );
      }

      const comment = String(body.comment || 'Submitted asset package for team QA & publication review.').trim().slice(0, 800);

      const [updatedVersion] = await db
        .update(blenderAssetVersions)
        .set({ reviewStatus: 'in_review' })
        .where(eq(blenderAssetVersions.id, targetVersion.id))
        .returning();

      const [updatedProject] = await db
        .update(assetProjects)
        .set({
          reviewStatus: 'in_review',
          status: proj.visibility === 'public' ? proj.status : 'qa_review',
          updatedAt: new Date(),
        })
        .where(eq(assetProjects.id, proj.id))
        .returning();

      const [reviewRow] = await db
        .insert(assetReviews)
        .values({
          assetProjectId: proj.id,
          versionId: targetVersion.id,
          authorId: user.id,
          decision: 'submitted_for_review',
          comment,
          qaSnapshot: proj.lastQaReport || {},
        })
        .returning();

      await notifyAssetTeam({
        assetProjectId: proj.id,
        ownerId: proj.ownerId,
        actorUserId: user.id,
        type: 'asset_review_requested',
        title: `Review requested: ${proj.name} v${targetVersion.version}`,
        body: comment,
      });

      await recordAuditLog({
        actorUserId: user.id,
        action: 'ASSET_SUBMITTED_FOR_REVIEW',
        targetType: 'asset_project',
        targetId: String(proj.id),
        metadata: { versionId: targetVersion.id, version: targetVersion.version },
      });

      return NextResponse.json({
        ok: true,
        project: updatedProject,
        version: { ...updatedVersion, storagePath: undefined },
        review: reviewRow,
      });
    }

    if (action === 'review_asset') {
      const projectId = parsePositiveInt(body.assetProjectId || body.projectId);
      if (!projectId) {
        return NextResponse.json({ error: 'Valid assetProjectId required' }, { status: 400 });
      }
      const [proj] = await db
        .select()
        .from(assetProjects)
        .where(eq(assetProjects.id, projectId))
        .limit(1);
      if (!proj) {
        return NextResponse.json({ error: 'Asset project not found' }, { status: 404 });
      }
      if (!(await canReviewOrApproveAsset(user.id, proj, user.roles))) {
        return NextResponse.json(
          { error: 'Only authorized reviewers, project admins, owners, or SIDEQUEST staff can submit review decisions.' },
          { status: 403 }
        );
      }

      const decision = String(body.decision || 'comment');
      if (!['comment', 'changes_requested', 'approved'].includes(decision)) {
        return NextResponse.json({ error: 'Decision must be comment, changes_requested, or approved.' }, { status: 400 });
      }
      const comment = String(body.comment || '').trim().slice(0, 1000);
      if (!comment && decision !== 'approved') {
        return NextResponse.json({ error: 'Review comment is required when requesting changes or commenting.' }, { status: 400 });
      }

      const versions = await db
        .select()
        .from(blenderAssetVersions)
        .where(eq(blenderAssetVersions.assetProjectId, proj.id))
        .orderBy(desc(blenderAssetVersions.createdAt));

      const versionIdParam = body.versionId ? parsePositiveInt(body.versionId) : null;
      const targetVersion = versionIdParam
        ? versions.find((v) => v.id === versionIdParam) || null
        : versions.find((v) => v.isCurrent) || versions[0] || null;

      if (decision === 'approved') {
        if (!targetVersion || !targetVersion.storagePath || !targetVersion.sha256) {
          return NextResponse.json(
            { error: 'Cannot approve an asset project without a verified uploaded package in storage.' },
            { status: 400 }
          );
        }
        if (proj.lastQaReport && proj.lastQaReport.qaSource === 'blender_bpy' && proj.lastQaReport.passed === false) {
          return NextResponse.json(
            { error: 'Cannot approve while Blender QA still reports unresolved blocking errors.' },
            { status: 400 }
          );
        }
      }

      let updatedVersion = targetVersion;
      if (targetVersion && (decision === 'changes_requested' || decision === 'approved')) {
        const [vUpd] = await db
          .update(blenderAssetVersions)
          .set({
            reviewStatus: decision,
            reviewedByUserId: user.id,
            reviewedAt: new Date(),
            reviewNote: comment,
          })
          .where(eq(blenderAssetVersions.id, targetVersion.id))
          .returning();
        updatedVersion = vUpd;
      }

      let updatedProject = proj;
      if (decision === 'changes_requested' || decision === 'approved') {
        const nextReviewStatus = decision;
        const nextStatus =
          proj.visibility === 'public'
            ? 'published'
            : decision === 'approved'
            ? 'approved'
            : 'in_progress';
        const [pUpd] = await db
          .update(assetProjects)
          .set({
            reviewStatus: nextReviewStatus,
            status: nextStatus,
            updatedAt: new Date(),
          })
          .where(eq(assetProjects.id, proj.id))
          .returning();
        updatedProject = pUpd;
      }

      const [reviewRow] = await db
        .insert(assetReviews)
        .values({
          assetProjectId: proj.id,
          versionId: targetVersion ? targetVersion.id : null,
          authorId: user.id,
          decision,
          comment: comment || `Approved v${targetVersion?.version || proj.currentVersion} for publishing.`,
          qaSnapshot: proj.lastQaReport || {},
        })
        .returning();

      await notifyAssetTeam({
        assetProjectId: proj.id,
        ownerId: proj.ownerId,
        actorUserId: user.id,
        type: 'asset_review_decision',
        title: `${proj.name}: ${decision.replace('_', ' ')}`,
        body: comment || `Review decision recorded by ${user.displayName}`,
      });

      await recordAuditLog({
        actorUserId: user.id,
        action: `ASSET_REVIEW_${decision.toUpperCase()}`,
        targetType: 'asset_project',
        targetId: String(proj.id),
        metadata: { versionId: targetVersion?.id ?? null, decision },
      });

      return NextResponse.json({
        ok: true,
        project: updatedProject,
        version: updatedVersion ? { ...updatedVersion, storagePath: undefined } : null,
        review: reviewRow,
      });
    }

    if (action === 'publish_asset' || action === 'unpublish_asset' || action === 'update_visibility') {
      const versionIdParam = body.versionId ? parsePositiveInt(body.versionId) : null;
      const projectIdParam = body.assetProjectId || body.projectId ? parsePositiveInt(body.assetProjectId || body.projectId) : null;

      let targetVersion: typeof blenderAssetVersions.$inferSelect | null = null;
      let proj: typeof assetProjects.$inferSelect | null = null;

      if (versionIdParam) {
        const [v] = await db
          .select()
          .from(blenderAssetVersions)
          .where(eq(blenderAssetVersions.id, versionIdParam))
          .limit(1);
        if (!v) return NextResponse.json({ error: 'Asset version not found' }, { status: 404 });
        targetVersion = v;
        const [p] = await db.select().from(assetProjects).where(eq(assetProjects.id, v.assetProjectId)).limit(1);
        proj = p || null;
      } else if (projectIdParam) {
        const [p] = await db.select().from(assetProjects).where(eq(assetProjects.id, projectIdParam)).limit(1);
        if (!p) return NextResponse.json({ error: 'Asset project not found' }, { status: 404 });
        proj = p;
        const versions = await db
          .select()
          .from(blenderAssetVersions)
          .where(eq(blenderAssetVersions.assetProjectId, p.id))
          .orderBy(desc(blenderAssetVersions.createdAt));
        targetVersion = versions.find((v) => v.isCurrent) || versions[0] || null;
      } else {
        return NextResponse.json({ error: 'Valid versionId or assetProjectId required' }, { status: 400 });
      }

      if (!proj) {
        return NextResponse.json({ error: 'Parent asset project not found' }, { status: 404 });
      }

      const wantsPublic =
        action === 'publish_asset'
          ? true
          : action === 'unpublish_asset'
          ? false
          : body.visibility === 'public';

      if (!(await canReviewOrApproveAsset(user.id, proj, user.roles))) {
        return NextResponse.json(
          { error: 'Only authorized reviewers, project admins, owners, or SIDEQUEST staff can change public release status.' },
          { status: 403 }
        );
      }

      if (wantsPublic) {
        if (!targetVersion || !targetVersion.storagePath || !targetVersion.sha256) {
          return NextResponse.json(
            { error: 'An asset cannot be published publicly until a verified asset package is uploaded to storage.' },
            { status: 400 }
          );
        }
        if (proj.lastQaReport && proj.lastQaReport.qaSource === 'blender_bpy' && proj.lastQaReport.passed === false) {
          return NextResponse.json(
            { error: 'Resolve blocking Blender QA errors before publishing publicly.' },
            { status: 400 }
          );
        }
        // Strictly enforce explicit approval: either version already approved in review OR caller passes publishApproved: true while holding reviewer/owner authority
        const explicitlyApproved =
          targetVersion.reviewStatus === 'approved' ||
          targetVersion.publishApproved === true ||
          body.publishApproved === true;
        if (!explicitlyApproved) {
          return NextResponse.json(
            { error: 'Asset must be explicitly approved (publishApproved=true or reviewStatus=approved) before becoming public.' },
            { status: 400 }
          );
        }

        const [updatedVer] = await db
          .update(blenderAssetVersions)
          .set({
            visibility: 'public',
            publishApproved: true,
            reviewStatus: 'approved',
            reviewedByUserId: targetVersion.reviewedByUserId || user.id,
            reviewedAt: targetVersion.reviewedAt || new Date(),
          })
          .where(eq(blenderAssetVersions.id, targetVersion.id))
          .returning();

        const [updatedProj] = await db
          .update(assetProjects)
          .set({
            visibility: 'public',
            reviewStatus: 'published',
            status: 'published',
            publishedVersionId: targetVersion.id,
            currentVersion: targetVersion.version,
            updatedAt: new Date(),
          })
          .where(eq(assetProjects.id, proj.id))
          .returning();

        await db.insert(assetReviews).values({
          assetProjectId: proj.id,
          versionId: targetVersion.id,
          authorId: user.id,
          decision: 'published',
          comment: String(body.comment || `Approved and published v${targetVersion.version} publicly.`).slice(0, 600),
          qaSnapshot: proj.lastQaReport || {},
        });

        await Promise.all([
          notifyAssetTeam({
            assetProjectId: proj.id,
            ownerId: proj.ownerId,
            actorUserId: user.id,
            type: 'asset_published',
            title: `${proj.name} v${targetVersion.version} is now Public`,
            body: `Approved by ${user.displayName} and listed in Artist Portfolio & 3D Discovery.`,
          }),
          notifyLinkedResourceDevelopers({
            assetProjectId: proj.id,
            actorUserId: user.id,
            title: `Linked 3D asset ${proj.name} updated to v${targetVersion.version}`,
            body: `Verified SHA-256 ${targetVersion.sha256.slice(0, 12)}... is ready for linked FiveM resources.`,
          }),
          recordAuditLog({
            actorUserId: user.id,
            action: 'BLENDER_ASSET_PUBLISHED',
            targetType: 'blender_asset_version',
            targetId: String(targetVersion.id),
            metadata: { projectId: proj.id, version: targetVersion.version },
          }),
        ]);

        return NextResponse.json({
          ok: true,
          project: updatedProj,
          version: { ...updatedVer, storagePath: undefined },
        });
      } else {
        let updatedVer = targetVersion;
        if (targetVersion) {
          const [vUpd] = await db
            .update(blenderAssetVersions)
            .set({ visibility: 'private', publishApproved: false })
            .where(eq(blenderAssetVersions.id, targetVersion.id))
            .returning();
          updatedVer = vUpd;
        }
        const [updatedProj] = await db
          .update(assetProjects)
          .set({
            visibility: 'private',
            reviewStatus: 'draft',
            status: 'wip',
            publishedVersionId: null,
            updatedAt: new Date(),
          })
          .where(eq(assetProjects.id, proj.id))
          .returning();

        await db.insert(assetReviews).values({
          assetProjectId: proj.id,
          versionId: targetVersion ? targetVersion.id : null,
          authorId: user.id,
          decision: 'unpublished',
          comment: String(body.comment || 'Returned asset to private draft state.').slice(0, 600),
          qaSnapshot: {},
        });

        await recordAuditLog({
          actorUserId: user.id,
          action: 'BLENDER_ASSET_UNPUBLISHED',
          targetType: 'asset_project',
          targetId: String(proj.id),
          metadata: { versionId: targetVersion?.id ?? null },
        });

        return NextResponse.json({
          ok: true,
          project: updatedProj,
          version: updatedVer ? { ...updatedVer, storagePath: undefined } : null,
        });
      }
    }

    if (action === 'restore_version') {
      const projectId = parsePositiveInt(body.assetProjectId || body.projectId);
      const sourceVersionId = parsePositiveInt(body.versionId);
      if (!projectId || !sourceVersionId) {
        return NextResponse.json({ error: 'Valid assetProjectId and versionId required' }, { status: 400 });
      }
      const [proj] = await db.select().from(assetProjects).where(eq(assetProjects.id, projectId)).limit(1);
      if (!proj || !(await canEditAssetMetadata(user.id, proj))) {
        return NextResponse.json({ error: 'Only project owners, admins, or contributors can restore earlier asset versions.' }, { status: 403 });
      }
      const [sourceVer] = await db
        .select()
        .from(blenderAssetVersions)
        .where(and(eq(blenderAssetVersions.id, sourceVersionId), eq(blenderAssetVersions.assetProjectId, proj.id)))
        .limit(1);
      if (!sourceVer || !sourceVer.storagePath || !sourceVer.sha256) {
        return NextResponse.json({ error: 'Target asset version or stored archive could not be found.' }, { status: 404 });
      }

      const restoreVersionTag =
        typeof body.newVersion === 'string' && body.newVersion.trim()
          ? body.newVersion.trim().slice(0, 24)
          : `${sourceVer.version.split('-r')[0]}-r${Date.now().toString().slice(-4)}`;

      const restoredVer = await db.transaction(async (tx) => {
        await tx
          .update(blenderAssetVersions)
          .set({ isCurrent: false })
          .where(eq(blenderAssetVersions.assetProjectId, proj.id));

        const [row] = await tx
          .insert(blenderAssetVersions)
          .values({
            assetProjectId: proj.id,
            uploadedByUserId: user.id,
            version: restoreVersionTag,
            releaseNotes: `Restored from v${sourceVer.version}${body.reason ? `: ${String(body.reason).trim().slice(0, 300)}` : ''}`,
            fileName: sourceVer.fileName,
            fileSizeBytes: sourceVer.fileSizeBytes,
            sha256: sourceVer.sha256,
            storagePath: sourceVer.storagePath,
            mimeType: sourceVer.mimeType,
            qaSummary: sourceVer.qaSummary,
            visibility: 'private',
            publishApproved: false,
            isCurrent: true,
            restoredFromVersionId: sourceVer.id,
            reviewStatus: 'draft',
            source: 'version_restore',
          })
          .returning();
        return row;
      });

      const sizeMb = Math.max(1, Math.round(sourceVer.fileSizeBytes / (1024 * 1024)));
      const [updatedProj] = await db
        .update(assetProjects)
        .set({
          currentVersion: restoredVer.version,
          fileSizeMb: sizeMb,
          reviewStatus: 'draft',
          updatedAt: new Date(),
        })
        .where(eq(assetProjects.id, proj.id))
        .returning();

      await db.insert(assetReviews).values({
        assetProjectId: proj.id,
        versionId: restoredVer.id,
        authorId: user.id,
        decision: 'restored',
        comment: `Restored v${sourceVer.version} as current working version v${restoredVer.version} (re-entered Draft before re-publishing).`,
        qaSnapshot: sourceVer.qaSummary || {},
      });

      await notifyAssetTeam({
        assetProjectId: proj.id,
        ownerId: proj.ownerId,
        actorUserId: user.id,
        type: 'asset_version_restored',
        title: `${proj.name} rolled back to v${sourceVer.version}`,
        body: `Created working version v${restoredVer.version} in Draft state.`,
      });

      await recordAuditLog({
        actorUserId: user.id,
        action: 'ASSET_VERSION_RESTORED',
        targetType: 'blender_asset_version',
        targetId: String(restoredVer.id),
        metadata: { projectId: proj.id, sourceVersionId: sourceVer.id, newVersion: restoredVer.version },
      });

      return NextResponse.json({
        ok: true,
        project: updatedProj,
        version: { ...restoredVer, storagePath: undefined },
      });
    }

    if (action === 'manage_collaborator') {
      const projectId = parsePositiveInt(body.assetProjectId || body.projectId);
      if (!projectId) {
        return NextResponse.json({ error: 'Valid assetProjectId required' }, { status: 400 });
      }
      const [proj] = await db.select().from(assetProjects).where(eq(assetProjects.id, projectId)).limit(1);
      if (!proj) {
        return NextResponse.json({ error: 'Asset project not found' }, { status: 404 });
      }
      if (!(await canAdminAssetProject(user.id, proj, user.roles))) {
        return NextResponse.json(
          { error: 'Only the project owner or an asset project admin can manage collaborators.' },
          { status: 403 }
        );
      }

      const operation = String(body.operation || 'add');
      let targetUserId = body.userId ? parsePositiveInt(body.userId) : null;
      if (!targetUserId && typeof body.handle === 'string' && body.handle.trim()) {
        const cleanHandle = body.handle.trim().replace(/^@+/, '').toLowerCase();
        const [uRow] = await db
          .select({ id: users.id, displayName: users.displayName })
          .from(users)
          .where(eq(users.handle, cleanHandle))
          .limit(1);
        if (!uRow) {
          return NextResponse.json({ error: `No member found with handle @${cleanHandle}` }, { status: 404 });
        }
        targetUserId = uRow.id;
      }

      if (!targetUserId) {
        return NextResponse.json({ error: 'Valid collaborator userId or @handle required' }, { status: 400 });
      }
      if (targetUserId === proj.ownerId) {
        return NextResponse.json({ error: 'Project owner role cannot be reassigned or removed.' }, { status: 400 });
      }

      if (operation === 'remove') {
        await db
          .delete(assetCollaborators)
          .where(
            and(
              eq(assetCollaborators.assetProjectId, proj.id),
              eq(assetCollaborators.userId, targetUserId)
            )
          );
        await recordAuditLog({
          actorUserId: user.id,
          action: 'ASSET_COLLABORATOR_REMOVED',
          targetType: 'asset_project',
          targetId: String(proj.id),
          metadata: { removedUserId: targetUserId },
        });
        return NextResponse.json({ ok: true, removedUserId: targetUserId });
      }

      const role = ASSET_COLLABORATOR_ROLES.includes(String(body.role) as AssetCollaboratorRole)
        ? (String(body.role) as AssetCollaboratorRole)
        : 'contributor';

      const [existingCollab] = await db
        .select()
        .from(assetCollaborators)
        .where(
          and(
            eq(assetCollaborators.assetProjectId, proj.id),
            eq(assetCollaborators.userId, targetUserId)
          )
        )
        .limit(1);

      let collaborator;
      if (existingCollab) {
        const [upd] = await db
          .update(assetCollaborators)
          .set({ role })
          .where(eq(assetCollaborators.id, existingCollab.id))
          .returning();
        collaborator = upd;
      } else {
        const [ins] = await db
          .insert(assetCollaborators)
          .values({
            assetProjectId: proj.id,
            userId: targetUserId,
            role,
            invitedByUserId: user.id,
          })
          .returning();
        collaborator = ins;
      }

      await db.insert(notifications).values({
        userId: targetUserId,
        type: 'asset_collaborator_added',
        title: `Added as ${role} on ${proj.name}`,
        body: `${user.displayName} granted you ${role} access in 3D Creator Studio.`,
        linkPath: '/workspace?tab=assets',
      });

      await recordAuditLog({
        actorUserId: user.id,
        action: 'ASSET_COLLABORATOR_UPDATED',
        targetType: 'asset_project',
        targetId: String(proj.id),
        metadata: { targetUserId, role },
      });

      return NextResponse.json({ ok: true, collaborator }, { status: existingCollab ? 200 : 201 });
    }

    if (action === 'revoke_session') {
      const sessionId = parsePositiveInt(body.sessionId);
      if (!sessionId) {
        return NextResponse.json({ error: 'Valid sessionId required' }, { status: 400 });
      }
      const [revoked] = await db
        .update(blenderSessions)
        .set({ status: 'revoked' })
        .where(and(eq(blenderSessions.id, sessionId), eq(blenderSessions.userId, user.id)))
        .returning({ id: blenderSessions.id });
      if (!revoked) {
        return NextResponse.json({ error: 'Blender session not found or unauthorized.' }, { status: 404 });
      }
      return NextResponse.json({ ok: true, revoked: true, sessionId: revoked.id });
    }

    return NextResponse.json({ error: 'Unsupported Blender integration action' }, { status: 400 });
  } catch (err) {
    if (classifyDatabaseSetupError(err)) {
      return NextResponse.json(
        { error: 'Supabase PostgreSQL setup is pending.', setupRequired: true },
        { status: 503 }
      );
    }
    console.error('Blender POST error:', err);
    return NextResponse.json({ error: 'Failed to process Blender request' }, { status: 500 });
  }
}
