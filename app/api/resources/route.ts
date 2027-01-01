import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { compareSemver } from '@/src/lib/semver.ts';
import { classifyDatabaseSetupError, db, isDatabaseConfigured } from '@/src/db/index.ts';
import {
  assetProjects,
  blenderAssetVersions,
  resources,
  resourceAssetLinks,
  resourceReleases,
  compatibilityTests,
  serverResources,
  servers,
  notifications,
  issues,
  issueHistory,
  fixVerifications,
  issueWatchers,
  follows,
  resourceBenchmarks,
  tickets,
} from '@/src/db/schema.ts';
import { verifyBearerUser, emitPlatformEvent } from '@/src/lib/auth.ts';
import { dispatchDiscordAutomationWebhook } from '@/src/lib/integrations.ts';
import { parseJsonBody, parsePositiveInt, sanitizeHttpUrl, SEMVER_VALID_RE } from '@/src/lib/validation.ts';
import { logRouteError } from '@/src/lib/safe-log.ts';
import { isGlobalModeratorOrAdmin } from '@/src/lib/issue-access.ts';
import { isValidPlanId } from '@/src/lib/billing/catalog.ts';
import {
  consumeWorkspaceQuotaAtomicWithTx,
  IdempotencyConflictError,
  QuotaExceededError,
} from '@/src/lib/billing/quota-store.ts';
import { canManageResourceRow, canManageServerRow, canUserActInOrg, canViewAssetProject, resolveUserAccessScope } from '@/src/lib/rbac.ts';
import { evaluateResourceDownloadAccess } from '@/src/lib/resource-access.ts';
import {
  buildCallerResourceScopeContext,
  isOpenPublicResource,
  resolveResourceVisibilityAndAccess,
  sanitizeResourceForStorefront,
} from '@/src/lib/resource-access-scope.ts';
import { and, desc, eq, inArray, or } from 'drizzle-orm';

export const dynamic = 'force-dynamic';

function sanitizeReleaseForClient<T extends { packageStoragePath?: string | null }>(row: T) {
  const { packageStoragePath, ...rest } = row;
  return {
    ...rest,
    hasPackage: Boolean(packageStoragePath),
  };
}

function normalizeDependencySpecs(
  rawSpecs: unknown,
  fallbackDeps: unknown
): { specs: { name: string; version: string; required: boolean }[]; names: string[] } {
  const specs: { name: string; version: string; required: boolean }[] = [];
  const seen = new Set<string>();
  if (Array.isArray(rawSpecs)) {
    for (const item of rawSpecs.slice(0, 20)) {
      if (!item || typeof item !== 'object') continue;
      const obj = item as Record<string, unknown>;
      const name = String(obj.name || '').trim().slice(0, 64);
      if (!name || seen.has(name.toLowerCase())) continue;
      seen.add(name.toLowerCase());
      specs.push({
        name,
        version: String(obj.version || 'latest').trim().slice(0, 32) || 'latest',
        required: obj.required !== false,
      });
    }
  }
  if (specs.length === 0 && Array.isArray(fallbackDeps)) {
    for (const dep of fallbackDeps.slice(0, 20)) {
      const name = String(dep || '').trim().slice(0, 64);
      if (!name || seen.has(name.toLowerCase())) continue;
      seen.add(name.toLowerCase());
      specs.push({ name, version: 'latest', required: true });
    }
  }
  return { specs, names: specs.map((s) => s.name) };
}

const MAX_GUIDE_CHARS = 20_000;

function sanitizeGithubRepoField(raw: unknown): string | null {
  const s = String(raw || '').trim();
  if (!s) return null;
  if (/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(s)) return s.slice(0, 120);
  const ghUrl = sanitizeHttpUrl(s, 300);
  if (ghUrl && /^https:\/\/(?:www\.)?github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+(?:\/.*)?$/i.test(ghUrl)) {
    return ghUrl;
  }
  return null;
}

function normalizeImageUrls(rawUrls: unknown): string[] {
  if (!Array.isArray(rawUrls)) return [];
  const clean: string[] = [];
  for (const u of rawUrls.slice(0, 6)) {
    const safe = sanitizeHttpUrl(u, 300);
    if (safe) clean.push(safe);
  }
  return clean;
}

export async function GET(req: NextRequest) {
  const manifestSlug = req.nextUrl.searchParams.get('manifest')?.trim();
  if (!isDatabaseConfigured()) {
    if (manifestSlug) {
      return NextResponse.json(
        { error: 'Supabase PostgreSQL setup is pending.', setupRequired: true },
        { status: 503 }
      );
    }
    return NextResponse.json({
      resources: [],
      releases: [],
      compatibilityTests: [],
      benchmarks: [],
      setupRequired: true,
    });
  }

  try {
    if (manifestSlug) {
      const [resRow] = await db
        .select()
        .from(resources)
        .where(eq(resources.slug, manifestSlug))
        .limit(1);
      if (!resRow) {
        return NextResponse.json({ error: 'Resource manifest not found' }, { status: 404 });
      }
      const callerForManifest = await verifyBearerUser(req);
      const manifestScope = await resolveUserAccessScope(callerForManifest?.id);
      const manifestCtx = await buildCallerResourceScopeContext(
        callerForManifest
          ? { id: callerForManifest.id, roles: callerForManifest.roles, accountStatus: callerForManifest.accountStatus }
          : null,
        manifestScope.manageableOrgIds,
        manifestScope.manageableOrgIds
      );
      const canManageManifestOrg = Boolean(
        callerForManifest &&
          resRow.organizationId &&
          (await canUserActInOrg(callerForManifest.id, resRow.organizationId, 'manage_resources'))
      );
      const manifestDecision = evaluateResourceDownloadAccess({
        resource: resRow,
        caller: callerForManifest
          ? {
              id: callerForManifest.id,
              roles: callerForManifest.roles,
              accountStatus: callerForManifest.accountStatus,
              isOrgMember: canManageManifestOrg,
            }
          : null,
        entitlements: manifestCtx.entitlementsByResourceId.get(resRow.id) || [],
        activePlanTier: manifestCtx.activePlanTier,
      });
      if (!manifestDecision.allowed) {
        if (resRow.visibility === 'private') {
          return NextResponse.json({ error: 'Resource manifest not found' }, { status: 404 });
        }
        return NextResponse.json(
          {
            error: manifestDecision.message,
            reason: manifestDecision.reason,
            visibility: resRow.visibility,
            requiresAuth: manifestDecision.httpStatus === 401,
          },
          { status: manifestDecision.httpStatus }
        );
      }
      const releases = await db
        .select()
        .from(resourceReleases)
        .where(eq(resourceReleases.resourceId, resRow.id))
        .orderBy(desc(resourceReleases.createdAt))
        .limit(5);
      const latest = releases[0] || null;
      return NextResponse.json({
        name: resRow.name,
        slug: resRow.slug,
        category: resRow.category,
        license: resRow.license,
        visibility: resRow.visibility,
        priceMinor: resRow.priceMinor,
        priceCurrency: resRow.priceCurrency,
        latestVersion: resRow.currentVersion,
        channel: resRow.releaseChannel,
        artifactCompatibility: resRow.artifactCompatibility,
        frameworkCompatibility: resRow.frameworkCompatibility,
        dependencies: resRow.dependencies,
        dependencySpecs: resRow.dependencySpecs,
        downloadCount: resRow.downloadCount,
        githubRepo: resRow.githubRepo,
        latestRelease: latest
          ? {
              id: latest.id,
              version: latest.version,
              channel: latest.channel,
              releaseNotes: latest.releaseNotes,
              githubTag: latest.githubTag,
              hasPackage: Boolean(latest.packageStoragePath),
              packageFileName: latest.packageFileName,
              packageSizeBytes: latest.packageSizeBytes,
              packageSha256: latest.packageSha256,
              downloadUrl: latest.packageStoragePath ? `/api/resources/download/${latest.id}` : null,
              publishedAt: latest.createdAt,
            }
          : null,
      });
    }

    const caller = await verifyBearerUser(req);
    const scope = await resolveUserAccessScope(caller?.id);
    const isModCaller = Boolean(caller && isGlobalModeratorOrAdmin(caller.roles));
    const [allResources, allReleases, allTests, allBenchmarks, allAssetLinks, allAssets] = await Promise.all([
      db.select().from(resources).orderBy(desc(resources.updatedAt)),
      db.select().from(resourceReleases).orderBy(desc(resourceReleases.createdAt)),
      db.select().from(compatibilityTests).orderBy(desc(compatibilityTests.testedAt)),
      db.select().from(resourceBenchmarks).orderBy(desc(resourceBenchmarks.createdAt)),
      db.select().from(resourceAssetLinks).orderBy(desc(resourceAssetLinks.createdAt)),
      db.select({ id: assetProjects.id, visibility: assetProjects.visibility, reviewStatus: assetProjects.reviewStatus, status: assetProjects.status }).from(assetProjects),
    ]);
    const resourceScopeCtx = await buildCallerResourceScopeContext(
      caller ? { id: caller.id, roles: caller.roles, accountStatus: caller.accountStatus } : null,
      scope.orgIds,
      new Set()
    );
    const { visibleResourceIds, accessibleResourceIds } = resolveResourceVisibilityAndAccess(
      allResources,
      resourceScopeCtx
    );
    const visibleAssetIds = new Set(
      allAssets
        .filter(
          (a) =>
            (a.visibility === 'public' && (a.reviewStatus === 'published' || a.status === 'published')) ||
            (caller && (scope.accessibleAssetIds.has(a.id) || isModCaller))
        )
        .map((a) => a.id)
    );
    return NextResponse.json({
      resources: allResources
        .filter((r) => visibleResourceIds.has(r.id))
        .map((r) => sanitizeResourceForStorefront(r, accessibleResourceIds.has(r.id))),
      releases: allReleases
        .filter((r) => accessibleResourceIds.has(r.resourceId))
        .map(sanitizeReleaseForClient),
      compatibilityTests: allTests.filter((t) => accessibleResourceIds.has(t.resourceId)),
      benchmarks: allBenchmarks.filter((b) => accessibleResourceIds.has(b.resourceId)),
      resourceAssetLinks: allAssetLinks.filter(
        (l) => visibleAssetIds.has(l.assetProjectId) && accessibleResourceIds.has(l.resourceId)
      ),
    });
  } catch (err) {
    if (classifyDatabaseSetupError(err)) {
      if (manifestSlug) {
        return NextResponse.json(
          { error: 'Supabase PostgreSQL setup is pending.', setupRequired: true },
          { status: 503 }
        );
      }
      return NextResponse.json({
        resources: [],
        releases: [],
        compatibilityTests: [],
        benchmarks: [],
        setupRequired: true,
      });
    }
    logRouteError('Resources GET failed', err);
    return NextResponse.json({ error: 'Failed to load resources' }, { status: 500 });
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

    if (body.action === 'log_benchmark') {
      const resourceId = parsePositiveInt(body.resourceId);
      const releaseVersion = String(body.releaseVersion || '').trim();
      if (!resourceId || !releaseVersion || !SEMVER_VALID_RE.test(releaseVersion)) {
        return NextResponse.json(
          { error: 'Valid resourceId and semantic releaseVersion (e.g. 1.0.0) required' },
          { status: 400 }
        );
      }
      const playerCount = body.playerCount !== undefined ? Number(body.playerCount) : 0;
      const sqlQueriesPerMin = body.sqlQueriesPerMin !== undefined ? Number(body.sqlQueriesPerMin) : 0;
      const memoryKb = body.memoryKb !== undefined ? Number(body.memoryKb) : 0;
      const clientIdleMs = body.clientIdleMs !== undefined ? Number(body.clientIdleMs) : 0.01;
      const clientActiveMs = body.clientActiveMs !== undefined ? Number(body.clientActiveMs) : 0.03;
      const serverTickMs = body.serverTickMs !== undefined ? Number(body.serverTickMs) : 0.02;
      if (
        !Number.isFinite(playerCount) || playerCount < 0 ||
        !Number.isFinite(sqlQueriesPerMin) || sqlQueriesPerMin < 0 ||
        !Number.isFinite(memoryKb) || memoryKb < 0 ||
        !Number.isFinite(clientIdleMs) || clientIdleMs < 0 ||
        !Number.isFinite(clientActiveMs) || clientActiveMs < 0 ||
        !Number.isFinite(serverTickMs) || serverTickMs < 0
      ) {
        return NextResponse.json({ error: 'Benchmark metrics must be finite non-negative numbers' }, { status: 400 });
      }

      const [resRow] = await db.select().from(resources).where(eq(resources.id, resourceId)).limit(1);
      if (!resRow) return NextResponse.json({ error: 'Resource not found' }, { status: 404 });
      if (!isOpenPublicResource(resRow)) {
        const scope = await resolveUserAccessScope(user.id);
        const ctx = await buildCallerResourceScopeContext(
          { id: user.id, roles: user.roles, accountStatus: user.accountStatus },
          scope.manageableOrgIds,
          scope.manageableOrgIds
        );
        const canManageBenchOrg = Boolean(
          resRow.organizationId && (await canUserActInOrg(user.id, resRow.organizationId, 'manage_resources'))
        );
        const access = evaluateResourceDownloadAccess({
          resource: resRow,
          caller: {
            id: user.id,
            roles: user.roles,
            accountStatus: user.accountStatus,
            isOrgMember: canManageBenchOrg,
          },
          entitlements: ctx.entitlementsByResourceId.get(resRow.id) || [],
          activePlanTier: ctx.activePlanTier,
        });
        if (!access.allowed && !isGlobalModeratorOrAdmin(user.roles)) {
          return NextResponse.json(
            { error: 'You do not have permission to log benchmarks for this restricted resource.' },
            { status: 403 }
          );
        }
      }

      const [benchmark] = await db
        .insert(resourceBenchmarks)
        .values({
          resourceId,
          releaseVersion,
          testedByUserId: user.id,
          framework: String(body.framework || 'Qbox'),
          playerCount: Math.trunc(playerCount),
          clientIdleMs: clientIdleMs.toFixed(3).replace(/0+$/, '').replace(/\.$/, '') || '0.01',
          clientActiveMs: clientActiveMs.toFixed(3).replace(/0+$/, '').replace(/\.$/, '') || '0.03',
          serverTickMs: serverTickMs.toFixed(3).replace(/0+$/, '').replace(/\.$/, '') || '0.02',
          sqlQueriesPerMin: Math.trunc(sqlQueriesPerMin),
          memoryKb: Math.trunc(memoryKb),
          notes: String(body.notes || '').slice(0, 500),
        })
        .returning();

      await emitPlatformEvent({
        eventType: 'ResmonBenchmarkLogged',
        actorId: user.id,
        entityType: 'resource',
        entityId: String(resourceId),
        payload: {
          version: releaseVersion,
          clientIdleMs: benchmark.clientIdleMs,
          clientActiveMs: benchmark.clientActiveMs,
        },
      });

      return NextResponse.json({ benchmark }, { status: 201 });
    }

    if (body.action === 'link_asset') {
      const resourceId = parsePositiveInt(body.resourceId);
      const assetProjectId = parsePositiveInt(body.assetProjectId);
      const assetVersionId = body.assetVersionId ? parsePositiveInt(body.assetVersionId) : null;
      if (!resourceId || !assetProjectId) {
        return NextResponse.json({ error: 'Valid resourceId and assetProjectId required' }, { status: 400 });
      }
      if (body.assetVersionId && !assetVersionId) {
        return NextResponse.json({ error: 'Invalid assetVersionId' }, { status: 400 });
      }
      const [resRow] = await db.select().from(resources).where(eq(resources.id, resourceId)).limit(1);
      if (!resRow) return NextResponse.json({ error: 'Resource not found' }, { status: 404 });
      if (!(await canManageResourceRow(user.id, resRow))) {
        return NextResponse.json({ error: 'Only the resource maintainer can link 3D assets' }, { status: 403 });
      }
      const [assetRow] = await db.select().from(assetProjects).where(eq(assetProjects.id, assetProjectId)).limit(1);
      if (!assetRow || !(await canViewAssetProject(user.id, assetRow, user.roles))) {
        return NextResponse.json(
          { error: '3D Asset not found or must be published / shared with your team before linking' },
          { status: 404 }
        );
      }

      let resolvedVersionId = assetVersionId;
      if (assetVersionId) {
        const [ver] = await db
          .select({ id: blenderAssetVersions.id, assetProjectId: blenderAssetVersions.assetProjectId })
          .from(blenderAssetVersions)
          .where(and(eq(blenderAssetVersions.id, assetVersionId), eq(blenderAssetVersions.assetProjectId, assetRow.id)))
          .limit(1);
        if (!ver) {
          return NextResponse.json({ error: 'Pinned asset version does not belong to the selected 3D asset' }, { status: 400 });
        }
      } else if (assetRow.publishedVersionId) {
        resolvedVersionId = assetRow.publishedVersionId;
      }

      const validRelationships = ['required_mlo', 'prop_pack', 'texture_pack', 'vehicle_pack', 'optional_addon'];
      const relationship = validRelationships.includes(String(body.relationship))
        ? String(body.relationship)
        : 'required_mlo';
      const notes = String(body.notes || '').trim().slice(0, 300);

      const [existingLink] = await db
        .select()
        .from(resourceAssetLinks)
        .where(
          and(
            eq(resourceAssetLinks.resourceId, resourceId),
            eq(resourceAssetLinks.assetProjectId, assetProjectId)
          )
        )
        .limit(1);

      let link;
      if (existingLink) {
        const [upd] = await db
          .update(resourceAssetLinks)
          .set({
            assetVersionId: resolvedVersionId,
            relationship,
            notes,
            linkedByUserId: user.id,
          })
          .where(eq(resourceAssetLinks.id, existingLink.id))
          .returning();
        link = upd;
      } else {
        const [ins] = await db
          .insert(resourceAssetLinks)
          .values({
            resourceId,
            assetProjectId,
            assetVersionId: resolvedVersionId,
            linkedByUserId: user.id,
            relationship,
            notes,
          })
          .returning();
        link = ins;
      }

      if (assetRow.ownerId !== user.id) {
        await db.insert(notifications).values({
          userId: assetRow.ownerId,
          type: 'resource_asset_linked',
          title: `${resRow.name} linked your 3D asset "${assetRow.name}"`,
          body: `Dependency role: ${relationship.replace(/_/g, ' ')}`,
          linkPath: '/workspace?tab=assets',
        });
      }

      await emitPlatformEvent({
        eventType: 'ResourceAssetLinked',
        actorId: user.id,
        entityType: 'resource',
        entityId: String(resourceId),
        payload: { assetProjectId, assetVersionId: resolvedVersionId, relationship },
      });

      return NextResponse.json({ link }, { status: existingLink ? 200 : 201 });
    }

    if (body.action === 'unlink_asset') {
      const resourceId = parsePositiveInt(body.resourceId);
      const assetProjectId = parsePositiveInt(body.assetProjectId);
      if (!resourceId || !assetProjectId) {
        return NextResponse.json({ error: 'Valid resourceId and assetProjectId required' }, { status: 400 });
      }
      const [resRow] = await db.select().from(resources).where(eq(resources.id, resourceId)).limit(1);
      if (!resRow) return NextResponse.json({ error: 'Resource not found' }, { status: 404 });
      if (!(await canManageResourceRow(user.id, resRow))) {
        return NextResponse.json({ error: 'Only the resource maintainer can unlink 3D assets' }, { status: 403 });
      }
      await db
        .delete(resourceAssetLinks)
        .where(
          and(
            eq(resourceAssetLinks.resourceId, resourceId),
            eq(resourceAssetLinks.assetProjectId, assetProjectId)
          )
        );
      return NextResponse.json({ ok: true, resourceId, assetProjectId });
    }

    if (body.action === 'publish_release') {
      const resourceId = parsePositiveInt(body.resourceId);
      const version = String(body.version || '').trim();
      const channel = ['stable', 'beta', 'deprecated'].includes(body.channel) ? body.channel : 'stable';
      const releaseNotes = String(body.releaseNotes || '').trim();
      const linkedIssueIds: number[] = Array.isArray(body.linkedIssueIds)
        ? body.linkedIssueIds.map(parsePositiveInt).filter((n: number | null): n is number => n !== null)
        : [];
      const autoCloseIssues = body.autoCloseIssues !== false;

      if (!resourceId || !version || !SEMVER_VALID_RE.test(version) || !releaseNotes) {
        return NextResponse.json(
          { error: 'Valid resourceId, semantic version (e.g. 2.4.2), and releaseNotes required' },
          { status: 400 }
        );
      }

      const [targetRes] = await db.select().from(resources).where(eq(resources.id, resourceId)).limit(1);
      if (!targetRes) return NextResponse.json({ error: 'Resource not found' }, { status: 404 });
      if (!(await canManageResourceRow(user.id, targetRes))) {
        return NextResponse.json({ error: 'Only the resource developer or organization team can publish releases' }, { status: 403 });
      }

      const [existingRelease] = await db
        .select({ id: resourceReleases.id })
        .from(resourceReleases)
        .where(and(eq(resourceReleases.resourceId, resourceId), eq(resourceReleases.version, version)))
        .limit(1);
      if (existingRelease) {
        return NextResponse.json(
          { error: `Version v${version} already exists for ${targetRes.name}. Released versions are immutable; increment your SemVer.` },
          { status: 409 }
        );
      }

      const insertReleaseRow = async (txOrDb: typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0]) => {
        const [relRow] = await txOrDb
          .insert(resourceReleases)
          .values({
            resourceId,
            version,
            channel,
            releaseNotes,
            linkedIssueIds,
            githubTag: body.githubTag ? String(body.githubTag).slice(0, 64) : null,
            publishedByUserId: user.id,
          })
          .returning();

        const shouldPromoteCurrent =
          channel === 'stable' &&
          (!targetRes.currentVersion || compareSemver(version, targetRes.currentVersion) > 0);
        if (shouldPromoteCurrent) {
          await txOrDb
            .update(resources)
            .set({ currentVersion: version, releaseChannel: channel, updatedAt: new Date() })
            .where(eq(resources.id, resourceId));
        }
        return relRow;
      };

      let release: typeof resourceReleases.$inferSelect;
      try {
        release = await db.transaction(async (tx) => {
          const out = await consumeWorkspaceQuotaAtomicWithTx(tx, {
            workspaceType: targetRes.organizationId ? 'organization' : 'personal',
            workspaceId: targetRes.organizationId ?? user.id,
            actorUserId: user.id,
            metric: 'releases',
            delta: 1,
            operationId: `release_publish:${resourceId}:${version}`,
            reason: `Publish ${targetRes.name} v${version}`,
            notifyUserId: targetRes.developerId,
            metadata: { resourceId, version, channel },
          });
          if (!out.decision.allowed) {
            throw new QuotaExceededError(out, 'releases');
          }
          return insertReleaseRow(tx);
        });
      } catch (qErr) {
        if (qErr instanceof QuotaExceededError) {
          return NextResponse.json(qErr.payload, { status: qErr.status });
        }
        if (qErr instanceof IdempotencyConflictError) {
          return NextResponse.json({ error: qErr.message, idempotencyConflict: true }, { status: 409 });
        }
        if (classifyDatabaseSetupError(qErr) === 'schema_missing') {
          if (process.env.NODE_ENV === 'production') {
            return NextResponse.json(
              {
                error: 'Billing quota schema is not ready in production. Apply pending migrations before proceeding.',
                setupRequired: true,
              },
              { status: 503 }
            );
          }
          release = await insertReleaseRow(db);
        } else {
          throw qErr;
        }
      }

      const notifiedUserIds = new Set<number>([user.id]);

      // Notify affected server owners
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
            title: `${targetRes.name} v${version} (${channel}) released`,
            body: releaseNotes.slice(0, 140),
            linkPath: `/developers?resource=${resourceId}`,
          });
        }
      }

      // Notify users watching this resource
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

      // Auto-transition linked FIXLOOP issues belonging to this resource to Fix Released & notify reporters/voters
      let closedIssueCount = 0;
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
            note: `Fix released in ${targetRes.name} v${version}`,
          });

          await db.insert(fixVerifications).values({
            issueId: iss.id,
            clusterId: iss.clusterId,
            verifierUserId: user.id,
            verifierRole: 'developer',
            serverId: iss.serverId,
            verificationType: 'fix_released',
            environment: `${targetRes.name} v${version} (${channel})`,
            notes: `Automatically linked to release v${version}.`,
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
              body: `Confirm if the issue is resolved after updating to v${version}.`,
              linkPath: `/fixloop?issue=${iss.referenceCode}`,
            });
          }
          closedIssueCount += 1;
        }
      }

      await emitPlatformEvent({
        eventType: 'FixReleased',
        actorId: user.id,
        entityType: 'resource',
        entityId: String(resourceId),
        payload: { version, channel, closedIssueCount },
      });

      await dispatchDiscordAutomationWebhook({
        userId: user.id,
        eventKey: 'github_release_synced',
        title: `${targetRes.name} v${version} (${channel}) Published`,
        description: releaseNotes.slice(0, 350),
        color: 1094469,
      });

      return NextResponse.json({ release: sanitizeReleaseForClient(release), closedIssueCount }, { status: 201 });
    }

    if (body.action === 'update_resource') {
      const resourceId = parsePositiveInt(body.resourceId);
      if (!resourceId) return NextResponse.json({ error: 'Valid resourceId required' }, { status: 400 });
      const [existing] = await db.select().from(resources).where(eq(resources.id, resourceId)).limit(1);
      if (!existing) return NextResponse.json({ error: 'Resource not found' }, { status: 404 });
      if (!(await canManageResourceRow(user.id, existing))) {
        return NextResponse.json({ error: 'Only the resource developer or organization team can edit this resource' }, { status: 403 });
      }

      const depUpdate =
        body.dependencySpecs !== undefined || body.dependencies !== undefined
          ? normalizeDependencySpecs(body.dependencySpecs, body.dependencies ?? existing.dependencies)
          : null;

      const [updated] = await db
        .update(resources)
        .set({
          description: body.description !== undefined ? String(body.description).slice(0, 1500) : existing.description,
          category: body.category !== undefined ? String(body.category || 'Scripts').trim().slice(0, 40) : existing.category,
          license: body.license !== undefined ? String(body.license || 'MIT').trim().slice(0, 40) : existing.license,
          imageUrls: body.imageUrls !== undefined ? normalizeImageUrls(body.imageUrls) : existing.imageUrls,
          frameworkCompatibility: Array.isArray(body.frameworkCompatibility)
            ? body.frameworkCompatibility.map((f: unknown) => String(f).slice(0, 32)).slice(0, 8)
            : existing.frameworkCompatibility,
          artifactCompatibility:
            body.artifactCompatibility !== undefined
              ? String(body.artifactCompatibility || '').slice(0, 64)
              : existing.artifactCompatibility,
          dependencies: depUpdate ? depUpdate.names : existing.dependencies,
          dependencySpecs: depUpdate ? depUpdate.specs : existing.dependencySpecs,
          installGuide: body.installGuide !== undefined ? String(body.installGuide).slice(0, MAX_GUIDE_CHARS) : existing.installGuide,
          configGuide: body.configGuide !== undefined ? String(body.configGuide).slice(0, MAX_GUIDE_CHARS) : existing.configGuide,
          requirements: body.requirements !== undefined ? String(body.requirements).slice(0, MAX_GUIDE_CHARS) : existing.requirements,
          documentationUrl:
            body.documentationUrl !== undefined
              ? sanitizeHttpUrl(body.documentationUrl, 300)
              : existing.documentationUrl,
          supportUrl:
            body.supportUrl !== undefined
              ? sanitizeHttpUrl(body.supportUrl, 300)
              : existing.supportUrl,
          officialAcquisitionUrl:
            body.officialAcquisitionUrl !== undefined
              ? sanitizeHttpUrl(body.officialAcquisitionUrl, 300)
              : existing.officialAcquisitionUrl,
          githubRepo:
            body.githubRepo !== undefined ? sanitizeGithubRepoField(body.githubRepo) : existing.githubRepo,
          githubLinked: typeof body.githubLinked === 'boolean' ? body.githubLinked : existing.githubLinked,
          visibility:
            body.visibility === 'public' || body.visibility === 'private' || body.visibility === 'paid'
              ? body.visibility
              : existing.visibility,
          requiresEntitlement:
            typeof body.requiresEntitlement === 'boolean'
              ? body.requiresEntitlement
              : body.visibility === 'paid'
              ? true
              : existing.requiresEntitlement,
          priceMinor:
            body.priceMinor !== undefined && Number.isInteger(Number(body.priceMinor)) && Number(body.priceMinor) >= 0
              ? Number(body.priceMinor)
              : existing.priceMinor,
          priceCurrency:
            typeof body.priceCurrency === 'string' && /^[A-Z]{3}$/.test(body.priceCurrency.trim().toUpperCase())
              ? body.priceCurrency.trim().toUpperCase()
              : existing.priceCurrency,
          planTierRequired:
            typeof body.planTierRequired === 'string' &&
            (isValidPlanId(body.planTierRequired.trim().toLowerCase()) ||
              body.planTierRequired.trim().toLowerCase() === 'starter' ||
              body.planTierRequired.trim().toLowerCase() === 'pro')
              ? body.planTierRequired.trim().toLowerCase()
              : body.planTierRequired === null || body.planTierRequired === ''
              ? null
              : existing.planTierRequired,
          updatedAt: new Date(),
        })
        .where(eq(resources.id, resourceId))
        .returning();
      return NextResponse.json({ resource: updated });
    }

    if (body.action === 'delete_release') {
      const releaseId = parsePositiveInt(body.releaseId);
      if (!releaseId) return NextResponse.json({ error: 'Valid releaseId required' }, { status: 400 });
      const [rel] = await db
        .select()
        .from(resourceReleases)
        .where(eq(resourceReleases.id, releaseId))
        .limit(1);
      if (!rel) return NextResponse.json({ error: 'Release not found' }, { status: 404 });
      const [parent] = await db
        .select()
        .from(resources)
        .where(eq(resources.id, rel.resourceId))
        .limit(1);
      if (!parent) return NextResponse.json({ error: 'Parent resource not found' }, { status: 404 });
      if (!(await canManageResourceRow(user.id, parent)) && !isGlobalModeratorOrAdmin(user.roles)) {
        return NextResponse.json(
          { error: 'Only the resource developer or platform moderators can delete this release' },
          { status: 403 }
        );
      }
      await db.delete(resourceReleases).where(eq(resourceReleases.id, releaseId));
      return NextResponse.json({ deleted: true, releaseId });
    }

    if (body.action === 'delete_resource') {
      const resourceId = parsePositiveInt(body.resourceId);
      if (!resourceId) return NextResponse.json({ error: 'Valid resourceId required' }, { status: 400 });
      const [existing] = await db.select().from(resources).where(eq(resources.id, resourceId)).limit(1);
      if (!existing) return NextResponse.json({ error: 'Resource not found' }, { status: 404 });
      if (!(await canManageResourceRow(user.id, existing)) && !isGlobalModeratorOrAdmin(user.roles)) {
        return NextResponse.json(
          { error: 'Only the resource developer or platform moderators can delete this resource' },
          { status: 403 }
        );
      }
      await db.transaction(async (tx) => {
        await tx.update(issues).set({ resourceId: null }).where(eq(issues.resourceId, resourceId));
        await tx.update(tickets).set({ resourceId: null }).where(eq(tickets.resourceId, resourceId));
        await tx.delete(resourceAssetLinks).where(eq(resourceAssetLinks.resourceId, resourceId));
        await tx.delete(resourceBenchmarks).where(eq(resourceBenchmarks.resourceId, resourceId));
        await tx.delete(compatibilityTests).where(eq(compatibilityTests.resourceId, resourceId));
        await tx.delete(serverResources).where(eq(serverResources.resourceId, resourceId));
        await tx.delete(resourceReleases).where(eq(resourceReleases.resourceId, resourceId));
        await tx.delete(resources).where(eq(resources.id, resourceId));
      });
      return NextResponse.json({ deleted: true, resourceId });
    }

    if (body.action === 'run_compat_test') {
      const resourceId = parsePositiveInt(body.resourceId);
      if (!resourceId || !body.framework || !body.fivemArtifact || !body.testScenario) {
        return NextResponse.json({ error: 'Valid test environment fields are required' }, { status: 400 });
      }
      const [resCheck] = await db.select().from(resources).where(eq(resources.id, resourceId)).limit(1);
      if (!resCheck) {
        return NextResponse.json({ error: 'Resource not found' }, { status: 404 });
      }
      if (!isOpenPublicResource(resCheck)) {
        const scope = await resolveUserAccessScope(user.id);
        const ctx = await buildCallerResourceScopeContext(
          { id: user.id, roles: user.roles, accountStatus: user.accountStatus },
          scope.manageableOrgIds,
          scope.manageableOrgIds
        );
        const canManageCompatOrg = Boolean(
          resCheck.organizationId && (await canUserActInOrg(user.id, resCheck.organizationId, 'manage_resources'))
        );
        const access = evaluateResourceDownloadAccess({
          resource: resCheck,
          caller: {
            id: user.id,
            roles: user.roles,
            accountStatus: user.accountStatus,
            isOrgMember: canManageCompatOrg,
          },
          entitlements: ctx.entitlementsByResourceId.get(resCheck.id) || [],
          activePlanTier: ctx.activePlanTier,
        });
        if (!access.allowed && !isGlobalModeratorOrAdmin(user.roles)) {
          return NextResponse.json(
            { error: 'You do not have permission to submit compatibility tests for this restricted resource.' },
            { status: 403 }
          );
        }
      }
      const compatServerId = body.serverId ? parsePositiveInt(body.serverId) : null;
      if (body.serverId && !compatServerId) {
        return NextResponse.json({ error: 'Invalid serverId' }, { status: 400 });
      }
      if (compatServerId) {
        const [srvCheck] = await db.select().from(servers).where(eq(servers.id, compatServerId)).limit(1);
        if (!srvCheck) {
          return NextResponse.json({ error: 'Referenced FiveM server not found' }, { status: 404 });
        }
        const canRefServer =
          srvCheck.publicStatusEnabled === true ||
          isGlobalModeratorOrAdmin(user.roles) ||
          (await canManageServerRow(user.id, srvCheck));
        if (!canRefServer) {
          return NextResponse.json(
            { error: 'You do not have permission to attach compatibility tests to this private server.' },
            { status: 403 }
          );
        }
      }

      const [test] = await db
        .insert(compatibilityTests)
        .values({
          resourceId,
          testedByUserId: user.id,
          serverId: compatServerId,
          framework: String(body.framework),
          frameworkVersion: String(body.frameworkVersion || 'latest'),
          fivemArtifact: String(body.fivemArtifact),
          databaseEngine: String(body.databaseEngine || 'oxmysql / MariaDB 10.11'),
          dependencies: Array.isArray(body.dependencies) ? body.dependencies : [],
          testScenario: String(body.testScenario),
          checks: body.checks || {
            startupErrors: 'passed',
            missingDeps: 'passed',
            configErrors: 'passed',
            luaErrors: 'passed',
            nuiErrors: 'passed',
            dbConnection: 'passed',
            perfWarnings: 'passed',
          },
          status: [
            'Tested and Passed',
            'Tested with Warnings',
            'Failed',
            'Not Tested',
            'Inconclusive',
          ].includes(body.status)
            ? body.status
            : 'Tested and Passed',
          notes: String(body.notes || ''),
        })
        .returning();

      await emitPlatformEvent({
        eventType: 'CompatibilityTestCompleted',
        actorId: user.id,
        entityType: 'compatibility_test',
        entityId: String(test.id),
        payload: { resourceId, status: test.status, framework: test.framework },
      });

      return NextResponse.json({ test }, { status: 201 });
    }

    // Create new resource
    const name = String(body.name || '').trim();
    const currentVersion = String(body.currentVersion || '').trim();
    if (!name) {
      return NextResponse.json({ error: 'Resource name is required' }, { status: 400 });
    }
    if (!currentVersion || !SEMVER_VALID_RE.test(currentVersion)) {
      return NextResponse.json(
        { error: 'Explicit resource version is required in semantic format (e.g. 1.0.0 or 2.4.1).' },
        { status: 400 }
      );
    }
    const slug = `${name.toLowerCase().replace(/[^a-z0-9-]+/g, '-')}-${crypto.randomBytes(3).toString('hex')}`;

    let resolvedVisibility: 'public' | 'private' | 'paid' = 'private';
    if (body.visibility !== undefined && body.visibility !== null && String(body.visibility).trim() !== '') {
      const rawVis = String(body.visibility).trim().toLowerCase();
      if (rawVis !== 'public' && rawVis !== 'private' && rawVis !== 'paid') {
        return NextResponse.json(
          { error: 'Invalid visibility value. Use public, private, or paid.' },
          { status: 400 }
        );
      }
      resolvedVisibility = rawVis;
    }

    const organizationId = body.organizationId ? parsePositiveInt(body.organizationId) : null;
    if (body.organizationId && !organizationId) {
      return NextResponse.json({ error: 'Invalid organizationId' }, { status: 400 });
    }
    if (organizationId && !(await canUserActInOrg(user.id, organizationId, 'manage_resources'))) {
      return NextResponse.json({ error: 'Insufficient organization permissions to manage resources' }, { status: 403 });
    }

    const depInfo = normalizeDependencySpecs(body.dependencySpecs, body.dependencies ?? ['ox_lib']);
    const allowedFrameworks = Array.isArray(body.frameworkCompatibility)
      ? body.frameworkCompatibility
          .map((f: unknown) => String(f).trim())
          .filter((f: string) => ['QBCore', 'Qbox', 'ESX', 'Standalone', 'vRP'].includes(f))
      : ['QBCore'];
    const frameworkCompatibility = allowedFrameworks.length > 0 ? allowedFrameworks : ['QBCore'];

    const insertResourceRow = async (txOrDb: typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0]) => {
      const [row] = await txOrDb
        .insert(resources)
        .values({
          developerId: user.id,
          organizationId,
          name: name.slice(0, 80),
          slug,
          description: String(body.description || '').slice(0, 1500),
          category: String(body.category || 'Scripts').trim().slice(0, 40) || 'Scripts',
          license: String(body.license || 'MIT').trim().slice(0, 40) || 'MIT',
          imageUrls: normalizeImageUrls(body.imageUrls),
          currentVersion: currentVersion.slice(0, 32),
          releaseChannel: ['stable', 'beta'].includes(String(body.releaseChannel)) ? String(body.releaseChannel) : 'stable',
          frameworkCompatibility,
          artifactCompatibility: String(body.artifactCompatibility || '>= 9000').slice(0, 64),
          dependencies: depInfo.names,
          dependencySpecs: depInfo.specs,
          requirements: String(body.requirements || '').slice(0, MAX_GUIDE_CHARS),
          installGuide: String(body.installGuide || '').slice(0, MAX_GUIDE_CHARS),
          configGuide: String(body.configGuide || '').slice(0, MAX_GUIDE_CHARS),
          officialAcquisitionUrl: sanitizeHttpUrl(body.officialAcquisitionUrl, 300),
          documentationUrl: sanitizeHttpUrl(body.documentationUrl, 300),
          supportUrl: sanitizeHttpUrl(body.supportUrl, 300),
          githubRepo: sanitizeGithubRepoField(body.githubRepo),
          visibility: resolvedVisibility,
          requiresEntitlement: resolvedVisibility === 'paid' ? true : Boolean(body.requiresEntitlement),
          priceMinor:
            Number.isInteger(Number(body.priceMinor)) && Number(body.priceMinor) >= 0
              ? Number(body.priceMinor)
              : 0,
          priceCurrency:
            typeof body.priceCurrency === 'string' && /^[A-Z]{3}$/.test(body.priceCurrency.trim().toUpperCase())
              ? body.priceCurrency.trim().toUpperCase()
              : 'USD',
          planTierRequired:
            typeof body.planTierRequired === 'string' &&
            (isValidPlanId(body.planTierRequired.trim().toLowerCase()) ||
              body.planTierRequired.trim().toLowerCase() === 'starter' ||
              body.planTierRequired.trim().toLowerCase() === 'pro')
              ? body.planTierRequired.trim().toLowerCase()
              : null,
        })
        .returning();
      return row;
    };

    let created: typeof resources.$inferSelect;
    try {
      created = await db.transaction(async (tx) => {
        const out = await consumeWorkspaceQuotaAtomicWithTx(tx, {
          workspaceType: organizationId ? 'organization' : 'personal',
          workspaceId: organizationId ?? user.id,
          actorUserId: user.id,
          metric: 'resources',
          delta: 1,
          operationId: `resource_create:${user.id}:${slug}`,
          reason: `Create resource "${name.slice(0, 60)}"`,
          notifyUserId: user.id,
          metadata: { slug, organizationId },
        });
        if (!out.decision.allowed) {
          throw new QuotaExceededError(out, 'resources');
        }
        return insertResourceRow(tx);
      });
    } catch (qErr) {
      if (qErr instanceof QuotaExceededError) {
        return NextResponse.json(qErr.payload, { status: qErr.status });
      }
      if (qErr instanceof IdempotencyConflictError) {
        return NextResponse.json({ error: qErr.message, idempotencyConflict: true }, { status: 409 });
      }
      if (classifyDatabaseSetupError(qErr) === 'schema_missing') {
        if (process.env.NODE_ENV === 'production') {
          return NextResponse.json(
            {
              error: 'Billing quota schema is not ready in production. Apply pending migrations before proceeding.',
              setupRequired: true,
            },
            { status: 503 }
          );
        }
        created = await insertResourceRow(db);
      } else {
        throw qErr;
      }
    }

    return NextResponse.json({ resource: created }, { status: 201 });
  } catch (err: any) {
    if (err && typeof err === 'object' && err.code === '23505') {
      return NextResponse.json(
        { error: 'Conflict: that release version or resource slug already exists.' },
        { status: 409 }
      );
    }
    if (classifyDatabaseSetupError(err)) {
      return NextResponse.json(
        { error: 'Supabase PostgreSQL setup is pending.', setupRequired: true },
        { status: 503 }
      );
    }
    logRouteError('Resources POST failed', err);
    return NextResponse.json({ error: 'Failed to process resource action' }, { status: 500 });
  }
}
