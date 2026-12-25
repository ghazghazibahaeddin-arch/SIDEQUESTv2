import { NextRequest, NextResponse } from 'next/server';
import { and, desc, eq } from 'drizzle-orm';
import { classifyDatabaseSetupError, db, isDatabaseConfigured } from '@/src/db/index';
import { fivemStudioFiles, fivemStudioProjects } from '@/src/db/schema';
import { verifyBearerUser } from '@/src/lib/auth';
import { checkEndpointRateLimit, extractClientIp, rateLimitHeaders } from '@/src/lib/rate-limit';
import { parseJsonBody } from '@/src/lib/validation';
import { classifyResourceFile } from '@/src/lib/fivem-studio/analyzer';

export const dynamic = 'force-dynamic';

function slugifyProject(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 48) || `resource_${Date.now()}`
  );
}

export async function GET(req: NextRequest) {
  const user = await verifyBearerUser(req);
  if (!user) {
    return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
  }
  if (!isDatabaseConfigured()) {
    return NextResponse.json(
      {
        error: 'Database is not configured.',
        setupRequired: true,
        migration: 'supabase/migrations/0014_fivem_studio.sql',
      },
      { status: 503 }
    );
  }

  try {
    const projects = await db
      .select()
      .from(fivemStudioProjects)
      .where(eq(fivemStudioProjects.ownerUserId, user.id))
      .orderBy(desc(fivemStudioProjects.updatedAt))
      .limit(50);

    return NextResponse.json({ projects });
  } catch (err) {
    const setupReason = classifyDatabaseSetupError(err);
    if (setupReason) {
      return NextResponse.json(
        {
          error: 'FiveM Studio database tables are not applied yet. Run supabase/migrations/0014_fivem_studio.sql on Staging.',
          setupRequired: true,
          setupReason,
          migration: 'supabase/migrations/0014_fivem_studio.sql',
          projects: [],
        },
        { status: 503 }
      );
    }
    return NextResponse.json({ error: 'Failed to load FiveM Studio projects.' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const user = await verifyBearerUser(req);
  if (!user) {
    return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
  }

  if (!isDatabaseConfigured()) {
    return NextResponse.json(
      {
        error: 'Database is not configured.',
        setupRequired: true,
        migration: 'supabase/migrations/0014_fivem_studio.sql',
      },
      { status: 503 }
    );
  }

  const rl = await checkEndpointRateLimit({
    operation: 'fivem_studio_projects_write',
    ip: extractClientIp(req),
    userId: user.id,
    maxRequests: 20,
    windowMs: 60_000,
    sensitivity: 'sensitive',
  });
  if (!rl.allowed) {
    return NextResponse.json(
      {
        error:
          rl.backend === 'unavailable'
            ? 'Rate limiting service unavailable.'
            : 'Rate limit exceeded.',
      },
      { status: rl.backend === 'unavailable' ? 503 : 429, headers: rateLimitHeaders(rl) }
    );
  }

  const body = await parseJsonBody<{
    name?: string;
    description?: string;
    framework?: string;
    version?: string;
    files?: Array<{ path?: string; content?: string }>;
  }>(req);

  if (!body || typeof body.name !== 'string' || body.name.trim().length < 2) {
    return NextResponse.json({ error: 'Project name is required (min 2 chars).' }, { status: 400 });
  }

  const name = body.name.trim().slice(0, 80);
  const slug = slugifyProject(name);
  const framework = ['QBCore', 'Qbox', 'ESX', 'Standalone'].includes(body.framework || '')
    ? (body.framework as string)
    : 'Standalone';
  const version = typeof body.version === 'string' && body.version.trim() ? body.version.trim().slice(0, 24) : '0.1.0';

  try {
    const existing = await db
      .select({ id: fivemStudioProjects.id })
      .from(fivemStudioProjects)
      .where(and(eq(fivemStudioProjects.ownerUserId, user.id), eq(fivemStudioProjects.slug, slug)))
      .limit(1);

    if (existing.length > 0) {
      return NextResponse.json({ error: 'You already have a Studio project with this slug.' }, { status: 409 });
    }

    const filesToInsert = Array.isArray(body.files)
      ? body.files
          .filter((f): f is { path: string; content: string } => typeof f?.path === 'string' && typeof f?.content === 'string')
          .slice(0, 60)
      : [
          {
            path: 'fxmanifest.lua',
            content: `fx_version 'cerulean'\ngame 'gta5'\nlua54 'yes'\n\nname '${slug}'\nversion '${version}'\n\nshared_script 'config.lua'\nserver_script 'server.lua'\nclient_script 'client.lua'\n`,
          },
          { path: 'config.lua', content: 'Config = {}\nConfig.Debug = false\n' },
          { path: 'server.lua', content: '-- Server-authoritative logic goes here\n' },
          { path: 'client.lua', content: '-- Client presentation logic goes here\n' },
        ];

    const sanitizedFiles = filesToInsert
      .map((f) => {
        const cleanPath = f.path
          .replace(/\\/g, '/')
          .split('/')
          .filter((seg) => seg && seg !== '.' && seg !== '..')
          .join('/')
          .slice(0, 200);
        if (!cleanPath) return null;
        return { cleanPath, content: f.content.slice(0, 200_000) };
      })
      .filter((x): x is { cleanPath: string; content: string } => x !== null);

    const created = await db.transaction(async (tx) => {
      const [proj] = await tx
        .insert(fivemStudioProjects)
        .values({
          ownerUserId: user.id,
          name,
          slug,
          description: typeof body.description === 'string' ? body.description.slice(0, 400) : '',
          framework,
          version,
          buildStatus: 'NOT TESTED',
        })
        .returning();

      if (sanitizedFiles.length > 0) {
        await tx.insert(fivemStudioFiles).values(
          sanitizedFiles.map((f) => ({
            projectId: proj.id,
            filePath: f.cleanPath,
            fileKind: classifyResourceFile(f.cleanPath),
            content: f.content,
            sizeBytes: Buffer.byteLength(f.content, 'utf8'),
            updatedByUserId: user.id,
          }))
        );
      }
      return proj;
    });

    return NextResponse.json({ project: created }, { status: 201 });
  } catch (err) {
    const setupReason = classifyDatabaseSetupError(err);
    if (setupReason) {
      return NextResponse.json(
        {
          error: 'Run supabase/migrations/0014_fivem_studio.sql on Staging to enable persistent Studio projects.',
          setupRequired: true,
          setupReason,
          migration: 'supabase/migrations/0014_fivem_studio.sql',
        },
        { status: 503 }
      );
    }
    return NextResponse.json({ error: 'Failed to create Studio project.' }, { status: 500 });
  }
}
