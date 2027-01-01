import { NextRequest, NextResponse } from 'next/server';
import { classifyDatabaseSetupError, db, isDatabaseConfigured } from '@/src/db/index.ts';
import { assetProjects, blenderAssetVersions } from '@/src/db/schema.ts';
import {
  createShortLivedAssetDownloadUrl,
  loadPrivateAssetBuffer,
  sanitizeAssetFilename,
} from '@/src/lib/asset-storage.ts';
import { authenticateBlenderOrWebUser } from '@/src/lib/blender-auth.ts';
import { canPublishBuildStory } from '@/src/lib/build-story.ts';
import { canViewAssetProject } from '@/src/lib/rbac.ts';
import { eq, sql } from 'drizzle-orm';

export const dynamic = 'force-dynamic';

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ versionId: string }> }
) {
  try {
    const { versionId } = await context.params;
    const id = Number(versionId);
    if (!Number.isInteger(id) || id <= 0) {
      return NextResponse.json({ error: 'Invalid asset version ID' }, { status: 400 });
    }
    if (!isDatabaseConfigured()) {
      return NextResponse.json(
        { error: 'Supabase PostgreSQL setup is pending.', setupRequired: true },
        { status: 503 }
      );
    }

    const [ver] = await db
      .select()
      .from(blenderAssetVersions)
      .where(eq(blenderAssetVersions.id, id))
      .limit(1);

    if (!ver) {
      return NextResponse.json({ error: 'Asset version not found' }, { status: 404 });
    }

    const [proj] = await db
      .select()
      .from(assetProjects)
      .where(eq(assetProjects.id, ver.assetProjectId))
      .limit(1);

    if (!proj) {
      return NextResponse.json({ error: 'Parent asset project not found' }, { status: 404 });
    }

    const isPublicApproved = canPublishBuildStory(proj, ver);
    if (!isPublicApproved) {
      const auth = await authenticateBlenderOrWebUser(req);
      if (!auth) {
        return NextResponse.json({ error: 'Unauthorized to download private asset version' }, { status: 403 });
      }
      const authorized =
        auth.user.id === ver.uploadedByUserId ||
        (await canViewAssetProject(auth.user.id, proj, auth.user.roles));
      if (!authorized) {
        return NextResponse.json({ error: 'Unauthorized to download private asset version' }, { status: 403 });
      }
    }

    const safeFileName = sanitizeAssetFilename(ver.fileName);

    if (req.nextUrl.searchParams.get('mode') === 'signed-url' && ver.storagePath.startsWith('sb://')) {
      const signedUrl = await createShortLivedAssetDownloadUrl({
        storagePath: ver.storagePath,
        downloadFileName: safeFileName,
      });
      if (signedUrl) {
        await Promise.all([
          db
            .update(blenderAssetVersions)
            .set({ downloadCount: sql`${blenderAssetVersions.downloadCount} + 1` })
            .where(eq(blenderAssetVersions.id, ver.id)),
          db
            .update(assetProjects)
            .set({ downloadCount: sql`${assetProjects.downloadCount} + 1` })
            .where(eq(assetProjects.id, ver.assetProjectId)),
        ]);
        return NextResponse.json(
          {
            ok: true,
            signedUrl,
            expiresInSec: 120,
            fileName: safeFileName,
            sha256: ver.sha256,
          },
          { status: 200, headers: { 'Cache-Control': 'private, no-store' } }
        );
      }
    }

    const fileBuf = await loadPrivateAssetBuffer(ver.storagePath);
    if (!fileBuf) {
      return NextResponse.json(
        { error: 'Asset binary could not be located in object storage.' },
        { status: 404 }
      );
    }

    await Promise.all([
      db
        .update(blenderAssetVersions)
        .set({ downloadCount: sql`${blenderAssetVersions.downloadCount} + 1` })
        .where(eq(blenderAssetVersions.id, ver.id)),
      db
        .update(assetProjects)
        .set({ downloadCount: sql`${assetProjects.downloadCount} + 1` })
        .where(eq(assetProjects.id, ver.assetProjectId)),
    ]);

    return new NextResponse(new Uint8Array(fileBuf), {
      status: 200,
      headers: {
        'Content-Type': ver.mimeType || 'application/octet-stream',
        'Content-Disposition': `attachment; filename="${safeFileName}"`,
        'X-Content-Sha256': ver.sha256,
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
    console.error('Blender download GET error:', err);
    return NextResponse.json({ error: 'Failed to download asset version' }, { status: 500 });
  }
}
