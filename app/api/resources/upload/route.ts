import { NextRequest, NextResponse } from 'next/server';
import { and, eq, or } from 'drizzle-orm';
import { classifyDatabaseSetupError, db, isDatabaseConfigured } from '@/src/db/index.ts';
import {
  fixVerifications,
  follows,
  issueHistory,
  issues,
  issueWatchers,
  notifications,
  resourceReleases,
  resources,
  serverResources,
  servers,
} from '@/src/db/schema.ts';
import { emitPlatformEvent, recordAuditLog, verifyBearerUser } from '@/src/lib/auth.ts';
import {
  AssetValidationError,
  MAX_ASSET_BYTES,
  removeStoredAsset,
  StorageConfigurationError,
  storeFiveMResourcePackage,
} from '@/src/lib/asset-storage.ts';
import { dispatchDiscordAutomationWebhook } from '@/src/lib/integrations.ts';
import { isGlobalModeratorOrAdmin } from '@/src/lib/issue-access.ts';
import { canManageResourceRow } from '@/src/lib/rbac.ts';
import {
  consumeWorkspaceQuotaAtomicWithTx,
  QuotaExceededError,
} from '@/src/lib/billing/quota-store.ts';
import { checkEndpointRateLimit, extractClientIp, rateLimitHeaders } from '@/src/lib/rate-limit.ts';
import { parsePositiveInt, SEMVER_VALID_RE } from '@/src/lib/validation.ts';
import { compareSemver } from '@/src/lib/semver.ts';

export const dynamic = 'force-dynamic';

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

  const limit = await checkEndpointRateLimit({
    operation: 'fivem_resource_upload',
    ip: extractClientIp(req),
    userId: user.id,
    maxRequests: 20,
    windowMs: 60_000,
    sensitivity: 'sensitive',
  });
  if (!limit.allowed) {
    return NextResponse.json(
      { error: 'Upload rate limit exceeded. Please wait before publishing another archive.' },
      { status: limit.backend === 'unavailable' ? 503 : 429, headers: rateLimitHeaders(limit) }
    );
  }

  let storedStoragePath: string | null = null;
  try {
    const form = await req.formData();
    const resourceId = parsePositiveInt(form.get('resourceId'));
    const version = String(form.get('version') || '').trim();
    const rawChannel = String(form.get('channel') || 'stable').trim();
    const channel = ['stable', 'beta', 'deprecated'].includes(rawChannel) ? rawChannel : 'stable';
    const releaseNotes = String(form.get('releaseNotes') || '').trim();
    const githubTag = String(form.get('githubTag') || '').trim() || null;
    const autoCloseIssues = String(form.get('autoCloseIssues') || 'true') !== 'false';
    const file = form.get('file');

    let linkedIssueIds: number[] = [];
    const rawLinked = form.get('linkedIssueIds');
    if (typeof rawLinked === 'string' && rawLinked.trim()) {
      try {
        const parsed = JSON.parse(rawLinked);
        if (Array.isArray(parsed)) {
          linkedIssueIds = parsed
            .map((id) => parsePositiveInt(id))
            .filter((n): n is number => n !== null);
        }
      } catch {
        linkedIssueIds = rawLinked
          .split(',')
          .map((s) => parsePositiveInt(s.trim()))
          .filter((n): n is number => n !== null);
      }
    }

    if (!resourceId || !version || !SEMVER_VALID_RE.test(version) || !releaseNotes) {
      return NextResponse.json(
        { error: 'Valid resourceId, semantic version (e.g. 1.0.1), and releaseNotes are required.' },
        { status: 400 }
      );
    }

    if (!(file instanceof File)) {
      return NextResponse.json(
        { error: 'A .zip FiveM resource package file is required.' },
        { status: 400 }
      );
    }
    if (file.size <= 0 || file.size > MAX_ASSET_BYTES) {
      return NextResponse.json(
        { error: 'Resource archive must be between 1 byte and 100 MB.' },
        { status: 400 }
      );
    }

    const [targetRes] = await db.select().from(resources).where(eq(resources.id, resourceId)).limit(1);
    if (!targetRes) {
      return NextResponse.json({ error: 'Resource not found' }, { status: 404 });
    }
    if (!(await canManageResourceRow(user.id, targetRes))) {
      return NextResponse.json(
        { error: 'Only the resource developer or organization team can publish release packages.' },
        { status: 403 }
      );
    }

    // SemVer immutability check before uploading archive
    const [existingRelease] = await db
      .select({ id: resourceReleases.id })
      .from(resourceReleases)
      .where(and(eq(resourceReleases.resourceId, resourceId), eq(resourceReleases.version, version)))
      .limit(1);
    if (existingRelease) {
      return NextResponse.json(
        {
          error: `Version v${version} already exists for ${targetRes.name}. Released packages are immutable — bump your SemVer.`,
        },
        { status: 409 }
      );
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    const stored = await storeFiveMResourcePackage({
      resourceId,
      userId: user.id,
      version,
      fileName: file.name || `${targetRes.slug}-${version}.zip`,
      mimeType: file.type || 'application/zip',
      buffer,
    });
    storedStoragePath = stored.storagePath;

    const wsType = targetRes.organizationId ? 'organization' : 'personal';
    const wsId = targetRes.organizationId ?? user.id;
    const releaseValues = {
      resourceId,
      version,
      channel,
      releaseNotes,
      linkedIssueIds,
      githubTag,
      packageFileName: stored.safeFileName,
      packageSizeBytes: stored.sizeBytes,
      packageSha256: stored.sha256,
      packageStoragePath: stored.storagePath,
      packageMimeType: stored.contentType,
      publishedByUserId: user.id,
    };

    let release: typeof resourceReleases.$inferSelect;
    try {
      release = await db.transaction(async (tx) => {
        const relOut = await consumeWorkspaceQuotaAtomicWithTx(tx, {
          workspaceType: wsType,
          workspaceId: wsId,
          actorUserId: user.id,
          metric: 'releases',
          delta: 1,
          operationId: `release_upload:${resourceId}:${version}`,
          reason: `Upload package ${targetRes.name} v${version}`,
          notifyUserId: targetRes.developerId,
          metadata: { resourceId, version, sizeBytes: stored.sizeBytes },
        });
        if (!relOut.decision.allowed) {
          throw new QuotaExceededError(relOut, 'releases');
        }

        const storageOut = await consumeWorkspaceQuotaAtomicWithTx(tx, {
          workspaceType: wsType,
          workspaceId: wsId,
          actorUserId: user.id,
          metric: 'storage_bytes',
          delta: Math.max(1, Math.trunc(stored.sizeBytes)),
          operationId: `release_storage:${resourceId}:${version}`,
          reason: `Store package ${targetRes.name} v${version} (${stored.sizeBytes} bytes)`,
          notifyUserId: targetRes.developerId,
          metadata: { resourceId, version, sizeBytes: stored.sizeBytes },
        });
        if (!storageOut.decision.allowed) {
          throw new QuotaExceededError(storageOut, 'storage_bytes');
        }

        const [created] = await tx.insert(resourceReleases).values(releaseValues).returning();
        const shouldPromoteCurrent =
          channel === 'stable' &&
          (!targetRes.currentVersion || compareSemver(version, targetRes.currentVersion) > 0);
        if (shouldPromoteCurrent) {
          await tx
            .update(resources)
            .set({
              currentVersion: version,
              releaseChannel: channel,
              updatedAt: new Date(),
            })
            .where(eq(resources.id, resourceId));
        }
        return created;
      });
      // Item #33: DB transaction committed! Never delete the stored blob if later side effects fail.
      storedStoragePath = null;
    } catch (txErr) {
      if (txErr instanceof QuotaExceededError) {
        await removeStoredAsset(stored.storagePath).catch(() => {});
        storedStoragePath = null;
        return NextResponse.json(txErr.payload, { status: txErr.status });
      }
      // Item #34: Never bypass quotas in production when migrations are missing — return 503 unless explicit staging flag is enabled.
      const allowStagingSchemaFallback =
        process.env.SIDEQUEST_ENV === 'staging' &&
        process.env.ALLOW_STAGING_SCHEMA_FALLBACK === 'true';
      if (classifyDatabaseSetupError(txErr) === 'schema_missing') {
        if (!allowStagingSchemaFallback) {
          await removeStoredAsset(stored.storagePath).catch(() => {});
          storedStoragePath = null;
          return NextResponse.json(
            {
              error: 'Quota schema migrations are required before uploading releases.',
              setupRequired: true,
            },
            { status: 503 }
          );
        }
        const [created] = await db.insert(resourceReleases).values(releaseValues).returning();
        const shouldPromoteCurrent =
          channel === 'stable' &&
          (!targetRes.currentVersion || compareSemver(version, targetRes.currentVersion) > 0);
        if (shouldPromoteCurrent) {
          await db
            .update(resources)
            .set({
              currentVersion: version,
              releaseChannel: channel,
              updatedAt: new Date(),
            })
            .where(eq(resources.id, resourceId));
        }
        release = created;
        storedStoragePath = null;
      } else {
        throw txErr;
      }
    }

    // Wrap post-commit side effects so transient failures never discard a committed release or its blob.
    let closedIssueCount = 0;
    try {
      const notifiedUserIds = new Set<number>([user.id]);

      const affectedRegs = await db
        .select()
        .from(serverResources)
        .where(or(eq(serverResources.resourceId, resourceId), eq(serverResources.resourceName, targetRes.name)));
    for (const reg of affectedRegs) {
      const [srv] = await db.select().from(servers).where(eq(servers.id, reg.serverId)).limit(1);
      if (srv && !notifiedUserIds.has(srv.ownerId)) {
        notifiedUserIds.add(srv.ownerId);
        await db.insert(notifications).values({
          userId: srv.ownerId,
          type: 'resource_release',
          title: `${targetRes.name} v${version} (${channel}) package released`,
          body: `${releaseNotes.slice(0, 120)} · Verified ZIP (${stored.safeFileName})`,
          linkPath: `/developers?resource=${resourceId}`,
        });
      }
    }

    const watchers = await db
      .select()
      .from(follows)
      .where(and(eq(follows.targetType, 'resource'), eq(follows.targetId, resourceId)));
    for (const w of watchers) {
      if (!notifiedUserIds.has(w.followerId)) {
        notifiedUserIds.add(w.followerId);
        await db.insert(notifications).values({
          userId: w.followerId,
          type: 'resource_release',
          title: `Watched resource ${targetRes.name} updated to v${version}`,
          body: releaseNotes.slice(0, 140),
          linkPath: `/developers?resource=${resourceId}`,
        });
      }
    }

    if (autoCloseIssues && linkedIssueIds.length > 0) {
      for (const issId of linkedIssueIds) {
        const [iss] = await db.select().from(issues).where(eq(issues.id, issId)).limit(1);
        if (!iss || iss.status === 'Resolved' || iss.status === 'Duplicate') continue;
        const matchesResource =
          iss.resourceId !== null
            ? iss.resourceId === resourceId
            : Boolean(
                (iss.resourceName &&
                  iss.resourceName.trim().toLowerCase() === targetRes.name.trim().toLowerCase()) ||
                  iss.assignedDeveloperId === user.id
              );
        if (!matchesResource && !isGlobalModeratorOrAdmin(user.roles)) {
          continue;
        }

        await db
          .update(issues)
          .set({
            status: 'Fix Released',
            fixVerificationState: 'fix_released',
            updatedAt: new Date(),
          })
          .where(eq(issues.id, iss.id));

        await db.insert(issueHistory).values({
          issueId: iss.id,
          actorUserId: user.id,
          actorLabel: user.displayName,
          fromStatus: iss.status,
          toStatus: 'Fix Released',
          note: `Fix package released in ${targetRes.name} v${version}`,
        });

        await db.insert(fixVerifications).values({
          issueId: iss.id,
          clusterId: iss.clusterId,
          verifierUserId: user.id,
          verifierRole: 'developer',
          serverId: iss.serverId,
          verificationType: 'fix_released',
          environment: `${targetRes.name} v${version} (${channel})`,
          notes: `Verified ZIP release (${stored.safeFileName}, SHA-256 ${stored.sha256.slice(0, 12)}…).`,
        });

        const watchers = await db
          .select({ userId: issueWatchers.userId })
          .from(issueWatchers)
          .where(eq(issueWatchers.issueId, iss.id));
        const recipients = new Set<number>(
          [
            ...(iss.reporterUserId ? [iss.reporterUserId] : []),
            ...watchers.map((v) => v.userId),
          ].filter((uid) => uid !== user.id)
        );
        for (const uid of recipients) {
          await db.insert(notifications).values({
            userId: uid,
            type: 'issue_update',
            title: `${iss.referenceCode} fix released in ${targetRes.name} v${version}`,
            body: `Update to v${version} and confirm if resolved.`,
            linkPath: `/fixloop?issue=${iss.referenceCode}`,
          });
        }
        closedIssueCount += 1;
      }
    }

    await recordAuditLog({
      actorUserId: user.id,
      action: 'FIVEM_RESOURCE_PACKAGE_UPLOADED',
      targetType: 'resource_release',
      targetId: String(release.id),
      metadata: {
        resourceId,
        version,
        channel,
        fileName: stored.safeFileName,
        sizeBytes: stored.sizeBytes,
        sha256: stored.sha256,
        manifestPath: stored.manifestPath,
        backend: stored.backend,
      },
    });

    await emitPlatformEvent({
      eventType: 'FixReleased',
      actorId: user.id,
      entityType: 'resource',
      entityId: String(resourceId),
      payload: { version, channel, closedIssueCount, hasPackage: true },
    });

    await dispatchDiscordAutomationWebhook({
      userId: user.id,
      eventKey: 'github_release_synced',
      title: `${targetRes.name} v${version} (${channel}) Package Published`,
      description: `${releaseNotes.slice(0, 260)}\nArchive: \`${stored.safeFileName}\` (${stored.entryCount} entries)`,
      color: 1094469,
    });
    } catch (postCommitErr) {
      console.error('Resource release post-commit side effect error (release retained):', postCommitErr);
    }

    const { packageStoragePath: _omitted, ...safeRelease } = release;
    return NextResponse.json(
      {
        ok: true,
        release: { ...safeRelease, hasPackage: true },
        validation: {
          manifestPath: stored.manifestPath,
          entryCount: stored.entryCount,
          sha256: stored.sha256,
          sizeBytes: stored.sizeBytes,
          backend: stored.backend,
        },
        closedIssueCount,
      },
      { status: 201 }
    );
  } catch (err: any) {
    if (storedStoragePath) {
      await removeStoredAsset(storedStoragePath);
    }
    if (err && typeof err === 'object' && err.code === '23505') {
      return NextResponse.json(
        { error: 'Conflict: that release version already exists for this resource.' },
        { status: 409 }
      );
    }
    if (err instanceof AssetValidationError) {
      return NextResponse.json({ error: err.message }, { status: 400 });
    }
    if (err instanceof StorageConfigurationError) {
      return NextResponse.json({ error: err.message, setupRequired: true }, { status: 503 });
    }
    if (classifyDatabaseSetupError(err)) {
      return NextResponse.json(
        { error: 'Supabase PostgreSQL setup is pending.', setupRequired: true },
        { status: 503 }
      );
    }
    console.error('FiveM resource package upload error:', err);
    return NextResponse.json({ error: 'Failed to publish FiveM resource package' }, { status: 500 });
  }
}
