import { NextRequest, NextResponse } from 'next/server';
import { classifyDatabaseSetupError, db, isDatabaseConfigured } from '@/src/db/index.ts';
import { servers } from '@/src/db/schema.ts';
import { verifyBearerUser } from '@/src/lib/auth.ts';
import { buildFiveMResourceZip } from '@/src/lib/fivem-resource.ts';
import { resolveRequestOrigin } from '@/src/lib/oauth.ts';
import { canManageServerRow } from '@/src/lib/rbac.ts';
import { eq } from 'drizzle-orm';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  try {
    const serverIdParam = req.nextUrl.searchParams.get('serverId');
    let serverId = 0;
    if (serverIdParam !== null && serverIdParam.trim() !== '') {
      serverId = Number(serverIdParam);
      if (!Number.isInteger(serverId) || serverId <= 0) {
        return NextResponse.json(
          { error: 'Invalid serverId. Sample Mode servers do not have a live FiveM resource bundle.' },
          { status: 400 }
        );
      }
    }

    const origin = resolveRequestOrigin(req);

    let serverSlug = 'your-fivem-server';
    let command = '/sqreport';
    let framework = 'auto';
    let resolvedServerId = 1;

    if (serverId > 0) {
      if (!isDatabaseConfigured()) {
        return NextResponse.json(
          { error: 'Supabase PostgreSQL setup is pending.', setupRequired: true },
          { status: 503 }
        );
      }
      const [srv] = await db.select().from(servers).where(eq(servers.id, serverId)).limit(1);
      if (!srv) {
        return NextResponse.json({ error: 'Server not found' }, { status: 404 });
      }
      if (srv.publicStatusEnabled === false) {
        const caller = await verifyBearerUser(req);
        const isAllowed = Boolean(
          caller &&
            (caller.roles.some((r) => r === 'SIDEQUEST Moderator' || r === 'SIDEQUEST Administrator') ||
              (await canManageServerRow(caller.id, srv)))
        );
        if (!isAllowed) {
          return NextResponse.json({ error: 'Server not found' }, { status: 404 });
        }
      }
      serverSlug = srv.slug;
      command = srv.reportCommand;
      framework = srv.framework;
      resolvedServerId = srv.id;
    }

    const zipBuffer = buildFiveMResourceZip({
      serverSlug,
      serverId: resolvedServerId,
      command,
      endpointUrl: origin,
      framework,
      ingestKey: null,
    });

    const safeSlug = serverSlug.replace(/[^a-zA-Z0-9._-]/g, '-').replace(/^-+|-+$/g, '').slice(0, 64) || 'fivem';
    const filename = serverId > 0 ? `sidequest-${safeSlug}.zip` : 'sidequest-fivem.zip';
    return new NextResponse(new Uint8Array(zipBuffer), {
      status: 200,
      headers: {
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Cache-Control': 'no-store',
      },
    });
  } catch (err) {
    if (classifyDatabaseSetupError(err)) {
      return NextResponse.json(
        { error: 'Supabase PostgreSQL setup is pending.', setupRequired: true },
        { status: 503 }
      );
    }
    console.error('FiveM download error:', err);
    return NextResponse.json({ error: 'Failed to generate FiveM resource archive' }, { status: 500 });
  }
}
