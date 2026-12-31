import { NextRequest, NextResponse } from 'next/server';
import { and, eq, inArray, or, sql } from 'drizzle-orm';
import { classifyDatabaseSetupError, db, isDatabaseConfigured } from '@/src/db/index.ts';
import {
  resourceEntitlements,
  resourceReleases,
  resources,
} from '@/src/db/schema.ts';
import { recordAuditLog, verifyBearerUserIncludeRestricted } from '@/src/lib/auth.ts';
import {
  createShortLivedAssetDownloadUrl,
  loadPrivateAssetBuffer,
  sanitizeAssetFilename,
} from '@/src/lib/asset-storage.ts';
import { checkEndpointRateLimit, extractClientIp, rateLimitHeaders } from '@/src/lib/rate-limit.ts';
import { canUserActInOrg, getUserOrgIds } from '@/src/lib/rbac.ts';
import { resolveScopedDownloadPlan } from '@/src/lib/billing/entitlements.ts';
import { enforceQuotaGate } from '@/src/lib/billing/quota-store.ts';
import { evaluateResourceDownloadAccess } from '@/src/lib/resource-access.ts';

export const dynamic = 'force-dynamic';

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ releaseId: string }> }
) {
  try {
    const clientIp = extractClientIp(req);
    const limit = await checkEndpointRateLimit({
      operation: 'fivem_resource_download',
      ip: clientIp,
      maxRequests: 60,
      windowMs: 60_000,
      sensitivity: 'standard',
    });
    if (!limit.allowed) {
      return NextResponse.json(
        { error: 'Download rate limit exceeded.' },
        { status: limit.backend === 'unavailable' ? 503 : 429, headers: rateLimitHeaders(limit) }
      );
    }

    const { releaseId } = await context.params;
    const id = Number(releaseId);
    if (!Number.isInteger(id) || id <= 0) {
      return NextResponse.json({ error: 'Invalid release ID' }, { status: 400 });
    }
    if (!isDatabaseConfigured()) {
      return NextResponse.json(
        { error: 'Supabase PostgreSQL setup is pending.', setupRequired: true },
        { status: 503 }
      );
    }

    const [release] = await db
      .select()
      .from(resourceReleases)
      .where(eq(resourceReleases.id, id))
      .limit(1);

    if (!release) {
      return NextResponse.json({ error: 'Resource release not found' }, { status: 404 });
    }

    const [parentRes] = await db
      .select({
        id: resources.id,
        slug: resources.slug,
        developerId: resources.developerId,
        organizationId: resources.organizationId,
        visibility: resources.visibility,
        requiresEntitlement: resources.requiresEntitlement,
        priceMinor: resources.priceMinor,
        planTierRequired: resources.planTierRequired,
      })
      .from(resources)
      .where(eq(resources.id, release.resourceId))
      .limit(1);

    if (!parentRes) {
      return NextResponse.json({ error: 'Parent resource not found' }, { status: 404 });
    }

    // Resolve caller (including restricted status so suspended/banned accounts receive explicit 403)
    const caller = await verifyBearerUserIncludeRestricted(req);
    let isOrgMember = false;
    let entitlements: Array<{
      userId: number | null;
      organizationId: number | null;
      status: string;
      expiresAt: Date | null;
    }> = [];
    let activePlanTier: string | null = null;
    let coveringOrgIdForQuota: number | null = null;

    if (caller && caller.accountStatus === 'active') {
      if (parentRes.organizationId) {
        isOrgMember = await canUserActInOrg(caller.id, parentRes.organizationId, 'manage_resources');
      }

      const orgIds = Array.from(await getUserOrgIds(caller.id));
      const entCond =
        orgIds.length > 0
          ? or(eq(resourceEntitlements.userId, caller.id), inArray(resourceEntitlements.organizationId, orgIds))
          : eq(resourceEntitlements.userId, caller.id);

      const [entRows, scopedPlan] = await Promise.all([
        db
          .select({
            userId: resourceEntitlements.userId,
            organizationId: resourceEntitlements.organizationId,
            status: resourceEntitlements.status,
            expiresAt: resourceEntitlements.expiresAt,
          })
          .from(resourceEntitlements)
          .where(and(eq(resourceEntitlements.resourceId, parentRes.id), entCond)),
        parentRes.planTierRequired
          ? resolveScopedDownloadPlan({
              callerId: caller.id,
              resourceOrganizationId: parentRes.organizationId,
              activeOrgIds: orgIds,
            })
          : Promise.resolve({ planId: 'free' as const, source: 'free' as const, coveringOrgId: null }),
      ]);

      entitlements = entRows;
      activePlanTier = scopedPlan.planId;
      coveringOrgIdForQuota = scopedPlan.coveringOrgId;
    }

    const decision = evaluateResourceDownloadAccess({
      resource: parentRes,
      caller: caller
        ? {
            id: caller.id,
            roles: caller.roles,
            accountStatus: caller.accountStatus,
            isOrgMember,
          }
        : null,
      entitlements,
      activePlanTier,
    });

    if (!decision.allowed) {
      await recordAuditLog({
        actorUserId: caller?.id ?? null,
        organizationId: parentRes.organizationId,
        action: 'RESOURCE_DOWNLOAD_DENIED',
        targetType: 'resource_release',
        targetId: String(release.id),
        metadata: {
          resourceId: parentRes.id,
          visibility: parentRes.visibility,
          reason: decision.reason,
          httpStatus: decision.httpStatus,
        },
      });
      return NextResponse.json(
        {
          error: decision.message,
          reason: decision.reason,
          resourceId: parentRes.id,
          visibility: parentRes.visibility,
          requiresAuth: decision.httpStatus === 401,
          requiresEntitlement: decision.reason === 'entitlement_required' || decision.reason === 'entitlement_expired',
        },
        { status: decision.httpStatus, headers: { 'Cache-Control': 'private, no-store' } }
      );
    }

    if (!release.packageStoragePath) {
      return NextResponse.json(
        { error: 'This release has no uploaded SIDEQUEST archive package (external acquisition or changelog-only release).' },
        { status: 404 }
      );
    }

    const safeFileName = sanitizeAssetFilename(
      release.packageFileName || `${parentRes.slug || 'resource'}-${release.version}.zip`
    );

    // Pre-resolve delivery artifact BEFORE consuming download quota so storage misses never burn quota.
    const wantsSignedUrl =
      req.nextUrl.searchParams.get('mode') === 'signed-url' && release.packageStoragePath.startsWith('sb://');
    let signedUrl: string | null = null;
    let fileBuf: Buffer | null = null;
    if (wantsSignedUrl) {
      signedUrl = await createShortLivedAssetDownloadUrl({
        storagePath: release.packageStoragePath,
        downloadFileName: safeFileName,
      });
    }
    if (!signedUrl) {
      fileBuf = await loadPrivateAssetBuffer(release.packageStoragePath);
      if (!fileBuf) {
        return NextResponse.json(
          { error: 'Resource release archive could not be located in storage.' },
          { status: 404 }
        );
      }
    }

    if (caller && decision.reason !== 'resource_owner' && decision.reason !== 'platform_admin') {
      const rawIdemKey = req.headers.get('idempotency-key')?.trim() || '';
      const cleanIdemKey = /^[A-Za-z0-9._:-]{8,100}$/.test(rawIdemKey) ? rawIdemKey : '';
      const bucket = Math.floor(Date.now() / 60_000);
      const operationId = cleanIdemKey
        ? `dl:${caller.id}:${release.id}:${cleanIdemKey}`
        : `dl:${caller.id}:${release.id}:b${bucket}`;
      const quotaWorkspaceType =
        (decision.reason === 'organization_member' || decision.reason === 'subscription_plan') &&
        parentRes.organizationId &&
        (decision.reason === 'organization_member' || coveringOrgIdForQuota === parentRes.organizationId)
          ? 'organization'
          : 'personal';
      const quotaWorkspaceId =
        quotaWorkspaceType === 'organization' && parentRes.organizationId
          ? parentRes.organizationId
          : caller.id;
      const dlQuota = await enforceQuotaGate({
        workspaceType: quotaWorkspaceType,
        workspaceId: quotaWorkspaceId,
        actorUserId: caller.id,
        metric: 'downloads',
        delta: 1,
        operationId,
        reason: `Download release #${release.id}`,
        notifyUserId: caller.id,
        metadata: { releaseId: release.id, resourceId: parentRes.id, coveringTenant: quotaWorkspaceType },
      });
      if (!dlQuota.allowed) {
        return NextResponse.json(dlQuota.body, { status: dlQuota.status });
      }
    }

    const logAuthorizedDownload = async (deliveryMode: 'signed_url' | 'stream') => {
      await Promise.all([
        db
          .update(resourceReleases)
          .set({ downloadCount: sql`${resourceReleases.downloadCount} + 1` })
          .where(eq(resourceReleases.id, release.id)),
        db
          .update(resources)
          .set({ downloadCount: sql`${resources.downloadCount} + 1` })
          .where(eq(resources.id, release.resourceId)),
        recordAuditLog({
          actorUserId: caller?.id ?? null,
          organizationId: parentRes.organizationId,
          action: 'RESOURCE_DOWNLOADED',
          targetType: 'resource_release',
          targetId: String(release.id),
          metadata: {
            resourceId: parentRes.id,
            version: release.version,
            visibility: parentRes.visibility,
            accessReason: decision.reason,
            deliveryMode,
          },
        }),
      ]);
    };

    if (signedUrl) {
      await logAuthorizedDownload('signed_url');
      return NextResponse.json(
        {
          ok: true,
          signedUrl,
          expiresInSec: 120,
          fileName: safeFileName,
          sha256: release.packageSha256,
          sizeBytes: release.packageSizeBytes,
          accessReason: decision.reason,
        },
        { status: 200, headers: { 'Cache-Control': 'private, no-store' } }
      );
    }

    await logAuthorizedDownload('stream');

    return new NextResponse(new Uint8Array(fileBuf!), {
      status: 200,
      headers: {
        'Content-Type': release.packageMimeType || 'application/zip',
        'Content-Disposition': `attachment; filename="${safeFileName}"`,
        'X-Content-Type-Options': 'nosniff',
        'X-Content-Sha256': release.packageSha256 || '',
        'Cache-Control': 'private, no-store',
      },
    });
  } catch (err) {
    const setupReason = classifyDatabaseSetupError(err);
    if (setupReason) {
      return NextResponse.json(
        { error: 'Supabase PostgreSQL setup is pending.', setupRequired: true, reason: setupReason },
        { status: 503 }
      );
    }
    console.error('Resource download GET error:', err);
    return NextResponse.json({ error: 'Failed to download resource release package' }, { status: 500 });
  }
}
