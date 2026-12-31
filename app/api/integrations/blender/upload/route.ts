import { NextRequest, NextResponse } from 'next/server';
import path from 'node:path';
import { classifyDatabaseSetupError, db, isDatabaseConfigured } from '@/src/db/index.ts';
import {
  assetCollaborators,
  assetProjects,
  assetReviews,
  blenderAssetVersions,
  issues,
  notifications,
  users,
} from '@/src/db/schema.ts';
import {
  AssetValidationError,
  MAX_ASSET_BYTES,
  removeStoredAsset,
  StorageConfigurationError,
  storePrivateAsset,
} from '@/src/lib/asset-storage.ts';
import { recordAuditLog } from '@/src/lib/auth.ts';
import { authenticateBlenderOrWebUser } from '@/src/lib/blender-auth.ts';
import { verifySignedUploadToken } from '@/src/lib/crypto-vault.ts';
import { resolveRequestOrigin } from '@/src/lib/oauth.ts';
import { checkEndpointRateLimit, extractClientIp, rateLimitHeaders } from '@/src/lib/rate-limit.ts';
import { canUploadAssetVersion } from '@/src/lib/rbac.ts';
import { enforceQuotaGate } from '@/src/lib/billing/quota-store.ts';
import { SecretConfigurationError } from '@/src/lib/secrets.ts';
import { and, eq, ne, sql } from 'drizzle-orm';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(
      { error: 'Supabase PostgreSQL setup is pending.', setupRequired: true },
      { status: 503 }
    );
  }
  let uploadedStoragePath = '';
  try {
    const tokenParam = req.nextUrl.searchParams.get('token') || '';
    let userId = 0;
    let assetProjectId = 0;
    let version = '1.0.0';

    let grantNonce = '';
    let grantExp = 0;

    if (tokenParam) {
      const grant = verifySignedUploadToken(tokenParam);
      if (!grant) {
        return NextResponse.json({ error: 'Upload URL expired or signature invalid.' }, { status: 401 });
      }
      userId = grant.userId;
      assetProjectId = grant.assetProjectId;
      version = grant.version;
      grantNonce = String(grant.nonce || '').trim();
      grantExp = Number(grant.exp || 0);
      if (!grantNonce) {
        return NextResponse.json({ error: 'Upload grant is missing nonce.' }, { status: 401 });
      }
      const [grantUser] = await db
        .select({ id: users.id, accountStatus: users.accountStatus })
        .from(users)
        .where(eq(users.id, userId))
        .limit(1);
      if (!grantUser || grantUser.accountStatus !== 'active') {
        return NextResponse.json({ error: 'Account is not active.' }, { status: 403 });
      }
    } else {
      const auth = await authenticateBlenderOrWebUser(req);
      if (!auth) {
        return NextResponse.json({ error: 'Authentication or signed upload token required.' }, { status: 401 });
      }
      userId = auth.user.id;
    }

    const rl = await checkEndpointRateLimit({
      operation: 'blender_upload',
      ip: extractClientIp(req),
      userId,
      maxRequests: 15,
      ipMaxRequests: 30,
      windowMs: 10 * 60_000,
      sensitivity: 'sensitive',
    });
    if (!rl.allowed) {
      return NextResponse.json(
        {
          error:
            rl.backend === 'unavailable'
              ? 'Rate limiting service unavailable for asset uploads.'
              : 'Upload rate limit exceeded.',
        },
        {
          status: rl.backend === 'unavailable' ? 503 : 429,
          headers: rateLimitHeaders(rl),
        }
      );
    }

    const form = await req.formData();
    const fileEntry = form.get('file');
    if (!fileEntry || typeof fileEntry === 'string') {
      return NextResponse.json({ error: 'Multipart field "file" is required.' }, { status: 400 });
    }

    if (typeof fileEntry.size === 'number' && (fileEntry.size <= 0 || fileEntry.size > MAX_ASSET_BYTES)) {
      return NextResponse.json(
        { error: 'File must be between 1 byte and 100 MB.' },
        { status: 400 }
      );
    }

    if (!assetProjectId) {
      assetProjectId = Number(form.get('assetProjectId') || 0);
    }
    if (!Number.isInteger(assetProjectId) || assetProjectId <= 0) {
      return NextResponse.json({ error: 'Valid assetProjectId is required.' }, { status: 400 });
    }
    if (form.get('version')) {
      const requestedVersion = String(form.get('version')).trim().slice(0, 24);
      if (tokenParam && requestedVersion && requestedVersion !== version) {
        return NextResponse.json(
          { error: 'Uploaded version does not match signed upload token.' },
          { status: 400 }
        );
      }
      if (!tokenParam && requestedVersion) {
        version = requestedVersion;
      }
    }

    const [proj] = await db
      .select()
      .from(assetProjects)
      .where(eq(assetProjects.id, assetProjectId))
      .limit(1);

    if (!proj || !(await canUploadAssetVersion(userId, proj))) {
      return NextResponse.json(
        { error: 'Asset project not found or caller lacks contributor/owner upload permissions.' },
        { status: 403 }
      );
    }

    const arrBuf = await fileEntry.arrayBuffer();
    const buffer = Buffer.from(arrBuf);

    const stored = await storePrivateAsset({
      projectId: proj.id,
      userId,
      version,
      fileName: path.basename(String(fileEntry.name || 'asset.blend')),
      mimeType: fileEntry.type || 'application/octet-stream',
      buffer,
    });
    uploadedStoragePath = stored.storagePath;

    let qaSummary: Record<string, unknown> = {};
    const rawQa = form.get('qaSummary');
    if (typeof rawQa === 'string' && rawQa.trim()) {
      try {
        qaSummary = JSON.parse(rawQa);
      } catch {
        qaSummary = {};
      }
    }

    const releaseNotes = String(form.get('releaseNotes') || '').trim().slice(0, 1200);
    const source = String(form.get('source') || 'blender_extension').slice(0, 32);

    const storageQuota = await enforceQuotaGate({
      workspaceType: proj.organizationId ? 'organization' : 'personal',
      workspaceId: proj.organizationId ?? proj.ownerId,
      actorUserId: userId,
      metric: 'storage_bytes',
      delta: Math.max(1, Math.trunc(stored.sizeBytes)),
      operationId: `blender_upload:${proj.id}:${version}:${stored.sha256.slice(0, 16)}`,
      reason: `Upload 3D asset "${proj.name}" v${version} (${stored.sizeBytes} bytes)`,
      notifyUserId: proj.ownerId,
      metadata: { assetProjectId: proj.id, version, sha256: stored.sha256, sizeBytes: stored.sizeBytes },
    });
    if (!storageQuota.allowed) {
      await removeStoredAsset(stored.storagePath).catch(() => {});
      uploadedStoragePath = '';
      return NextResponse.json(storageQuota.body, { status: storageQuota.status });
    }

    let replayRejected = false;
    const sizeMb = Math.max(1, Math.round(stored.sizeBytes / (1024 * 1024)));
    const hasRealBlenderQa = qaSummary.inspectionKind === 'static_blender_bpy';
    const qaErrors = Array.isArray(qaSummary.errors) ? qaSummary.errors.map(String) : [];
    const qaWarnings = Array.isArray(qaSummary.warnings) ? qaSummary.warnings.map(String) : [];
    const qaPassed = Array.isArray(qaSummary.passed) ? qaSummary.passed.map(String) : [];
    const qaFixes = Array.isArray(qaSummary.fixes) ? qaSummary.fixes.map(String) : [];

    const created = await db.transaction(async (tx) => {
      // Lock the parent project row to serialize current-version flips across concurrent uploads
      await tx
        .select({ id: assetProjects.id })
        .from(assetProjects)
        .where(eq(assetProjects.id, proj.id))
        .for('update');

      if (grantNonce) {
        try {
          const nonceRes = await tx.execute(sql`
            INSERT INTO public.blender_upload_grants (nonce, user_id, asset_project_id, version, expires_at, consumed_at)
            VALUES (
              ${grantNonce},
              ${userId},
              ${proj.id},
              ${version},
              ${new Date(grantExp || Date.now() + 15 * 60_000)},
              NOW()
            )
            ON CONFLICT (nonce) DO NOTHING
            RETURNING nonce
          `);
          if (!nonceRes.rows?.[0]) {
            replayRejected = true;
            return null;
          }
        } catch (err) {
          if (classifyDatabaseSetupError(err) && process.env.NODE_ENV !== 'production') {
            // Allow local pre-0019 dev environments to run while failing closed in production.
          } else {
            throw err;
          }
        }
      }

      await tx
        .update(blenderAssetVersions)
        .set({ isCurrent: false })
        .where(eq(blenderAssetVersions.assetProjectId, proj.id));

      const [row] = await tx
        .insert(blenderAssetVersions)
        .values({
          assetProjectId: proj.id,
          uploadedByUserId: userId,
          version,
          releaseNotes,
          fileName: stored.safeFileName,
          fileSizeBytes: stored.sizeBytes,
          sha256: stored.sha256,
          storagePath: stored.storagePath,
          mimeType: stored.contentType,
          qaSummary,
          visibility: 'private',
          publishApproved: false,
          isCurrent: true,
          reviewStatus: 'draft',
          source,
        })
        .returning();

      await tx
        .update(assetProjects)
        .set({
          currentVersion: version,
          fileSizeMb: sizeMb,
          polyCount: hasRealBlenderQa ? Number(qaSummary.totalTriangles || 0) : 0,
          qaSource: hasRealBlenderQa ? 'blender_bpy' : 'none',
          lastQaReport: hasRealBlenderQa
            ? {
                qaSource: 'blender_bpy',
                attestationLevel: 'client_reported_unverified',
                artifactSha256: stored.sha256,
                passed: qaErrors.length === 0,
                checkedAt: new Date().toISOString(),
                blenderVersion: typeof qaSummary.blenderVersion === 'string' ? qaSummary.blenderVersion : '4.2.0',
                fileName: stored.safeFileName,
                errors: qaErrors,
                warnings: qaWarnings,
                passedChecks: qaPassed,
                fixes: qaFixes,
                metrics: qaSummary,
              }
            : null,
          // Keep existing public release intact while marking active draft review cycle clearly
          reviewStatus: proj.visibility === 'public' ? proj.reviewStatus : 'draft',
          status: proj.visibility === 'public' ? proj.status : 'wip',
          updatedAt: new Date(),
        })
        .where(eq(assetProjects.id, proj.id));

      return row;
    });
    // Item #35: DB transaction committed! Never delete the stored blob if subsequent reviews/notifications fail.
    if (!replayRejected && created) {
      uploadedStoragePath = '';
    }

    if (replayRejected || !created) {
      await removeStoredAsset(stored.storagePath).catch(() => {});
      uploadedStoragePath = '';
      return NextResponse.json(
        { error: 'Signed upload token has already been used.' },
        { status: 409 }
      );
    }

    try {
      await db.insert(assetReviews).values({
        assetProjectId: proj.id,
        versionId: created.id,
        authorId: userId,
        decision: 'version_uploaded',
        comment: releaseNotes || `Uploaded ${stored.safeFileName} (v${version}, SHA-256 ${stored.sha256.slice(0, 12)}...).`,
        qaSnapshot: qaSummary,
      });

      // Notify collaborators & open FIXLOOP asset issue reporters
      const collabs = await db
        .select({ userId: assetCollaborators.userId })
        .from(assetCollaborators)
        .where(eq(assetCollaborators.assetProjectId, proj.id));
      const notifyUsers = new Set<number>([proj.ownerId, ...collabs.map((c) => c.userId)]);
      notifyUsers.delete(userId);
      if (notifyUsers.size > 0) {
        await db.insert(notifications).values(
          Array.from(notifyUsers).map((uid) => ({
            userId: uid,
            type: 'asset_version_uploaded',
            title: `New asset version uploaded: ${proj.name} v${version}`,
            body: `${stored.safeFileName} stored privately (${stored.sha256.slice(0, 10)}...) — ready for review.`,
            linkPath: '/workspace?tab=assets',
          }))
        );
      }

      const openAssetIssues = await db
        .select({ id: issues.id, referenceCode: issues.referenceCode, reporterUserId: issues.reporterUserId })
        .from(issues)
        .where(and(eq(issues.assetProjectId, proj.id), ne(issues.status, 'Resolved')));
      const reporterIds = new Set<number>();
      for (const iss of openAssetIssues) {
        if (iss.reporterUserId && iss.reporterUserId !== userId) {
          reporterIds.add(iss.reporterUserId);
        }
      }
      if (reporterIds.size > 0) {
        await db.insert(notifications).values(
          Array.from(reporterIds).map((uid) => ({
            userId: uid,
            type: 'fixloop_asset_update',
            title: `${proj.name} uploaded v${version} for open FIXLOOP issue`,
            body: releaseNotes.slice(0, 140) || `New package ${stored.safeFileName} uploaded for verification.`,
            linkPath: '/fixloop',
          }))
        );
      }

      await recordAuditLog({
        actorUserId: userId,
        action: 'BLENDER_ASSET_UPLOADED',
        targetType: 'blender_asset_version',
        targetId: String(created.id),
        metadata: {
          projectId: proj.id,
          fileName: stored.safeFileName,
          sha256: stored.sha256,
          sizeBytes: stored.sizeBytes,
          storageBackend: stored.backend,
        },
      });
    } catch (postCommitErr) {
      console.error('Blender upload post-commit side effect error (version retained):', postCommitErr);
    }

    const origin = resolveRequestOrigin(req);
    return NextResponse.json(
      {
        ok: true,
        storageBackend: stored.backend,
        version: {
          ...created,
          storagePath: undefined,
          downloadUrl: `${origin}/api/integrations/blender/download/${created.id}`,
        },
        viewUrl: `${origin}/?tab=workspace`,
      },
      { status: 201 }
    );
  } catch (err) {
    if (uploadedStoragePath) {
      await removeStoredAsset(uploadedStoragePath);
    }
    if (err instanceof AssetValidationError) {
      return NextResponse.json({ error: err.message }, { status: 400 });
    }
    if (err instanceof StorageConfigurationError || err instanceof SecretConfigurationError) {
      return NextResponse.json({ error: err.message }, { status: 503 });
    }
    if (classifyDatabaseSetupError(err)) {
      return NextResponse.json(
        { error: 'Supabase PostgreSQL setup is pending.', setupRequired: true },
        { status: 503 }
      );
    }
    console.error('Blender upload POST error:', err);
    return NextResponse.json({ error: 'Asset upload failed' }, { status: 500 });
  }
}
