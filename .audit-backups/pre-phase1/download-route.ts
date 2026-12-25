import { NextRequest, NextResponse } from 'next/server';
import { eq, sql } from 'drizzle-orm';
import { classifyDatabaseSetupError, db, isDatabaseConfigured } from '@/src/db/index.ts';
import { resourceReleases, resources } from '@/src/db/schema.ts';
import {
  createShortLivedAssetDownloadUrl,
  loadPrivateAssetBuffer,
  sanitizeAssetFilename,
} from '@/src/lib/asset-storage.ts';
import { checkEndpointRateLimit, extractClientIp, rateLimitHeaders } from '@/src/lib/rate-limit.ts';

export const dynamic = 'force-dynamic';

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ releaseId: string }> }
) {
  try {
    const limit = await checkEndpointRateLimit({
      operation: 'fivem_resource_download',
      ip: extractClientIp(req),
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
    if (!release.packageStoragePath) {
      return NextResponse.json(
        { error: 'This release has no uploaded SIDEQUEST archive package (external acquisition or changelog-only release).' },
        { status: 404 }
      );
    }

    const [parentRes] = await db
      .select({ id: resources.id, slug: resources.slug })
      .from(resources)
      .where(eq(resources.id, release.resourceId))
      .limit(1);

    const safeFileName = sanitizeAssetFilename(
      release.packageFileName || `${parentRes?.slug || 'resource'}-${release.version}.zip`
    );

    if (req.nextUrl.searchParams.get('mode') === 'signed-url' && release.packageStoragePath.startsWith('sb://')) {
      const signedUrl = await createShortLivedAssetDownloadUrl({
        storagePath: release.packageStoragePath,
        downloadFileName: safeFileName,
      });
      if (signedUrl) {
        await Promise.all([
          db
            .update(resourceReleases)
            .set({ downloadCount: sql`${resourceReleases.downloadCount} + 1` })
            .where(eq(resourceReleases.id, release.id)),
          db
            .update(resources)
            .set({ downloadCount: sql`${resources.downloadCount} + 1` })
            .where(eq(resources.id, release.resourceId)),
        ]);
        return NextResponse.json(
          {
            ok: true,
            signedUrl,
            expiresInSec: 120,
            fileName: safeFileName,
            sha256: release.packageSha256,
            sizeBytes: release.packageSizeBytes,
          },
          { status: 200, headers: { 'Cache-Control': 'private, no-store' } }
        );
      }
    }

    const fileBuf = await loadPrivateAssetBuffer(release.packageStoragePath);
    if (!fileBuf) {
      return NextResponse.json(
        { error: 'Resource release archive could not be located in storage.' },
        { status: 404 }
      );
    }

    await Promise.all([
      db
        .update(resourceReleases)
        .set({ downloadCount: sql`${resourceReleases.downloadCount} + 1` })
        .where(eq(resourceReleases.id, release.id)),
      db
        .update(resources)
        .set({ downloadCount: sql`${resources.downloadCount} + 1` })
        .where(eq(resources.id, release.resourceId)),
    ]);

    return new NextResponse(new Uint8Array(fileBuf), {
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
    console.error('FiveM resource download GET error:', err);
    return NextResponse.json({ error: 'Failed to download FiveM resource release package' }, { status: 500 });
  }
}
