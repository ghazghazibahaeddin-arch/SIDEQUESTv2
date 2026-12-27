import { NextRequest, NextResponse } from 'next/server';
import { classifyDatabaseSetupError, db, isDatabaseConfigured } from '@/src/db/index.ts';
import { clipProjects } from '@/src/db/schema.ts';
import { verifyBearerUser } from '@/src/lib/auth.ts';
import { hasCreatorStudioAccess } from '@/src/lib/billing/entitlements.ts';
import {
  formatSrtFromCues,
  sanitizeClipCues,
} from '@/src/lib/clips.ts';
import { parseJsonBody, parsePositiveInt } from '@/src/lib/validation.ts';
import { and, desc, eq } from 'drizzle-orm';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json({ clips: [], setupRequired: true }, { status: 503 });
  }
  const user = await verifyBearerUser(req);
  if (!user) {
    return NextResponse.json({ clips: [] });
  }
  try {
    const rows = await db
      .select()
      .from(clipProjects)
      .where(eq(clipProjects.ownerId, user.id))
      .orderBy(desc(clipProjects.updatedAt));
    return NextResponse.json({ clips: rows });
  } catch (err) {
    if (classifyDatabaseSetupError(err)) {
      return NextResponse.json({ clips: [], setupRequired: true }, { status: 503 });
    }
    console.error('Clips GET error:', err);
    return NextResponse.json({ error: 'Failed to load clip projects' }, { status: 500 });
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
    const studioAccess = await hasCreatorStudioAccess(user);
    if (!studioAccess.allowed) {
      return NextResponse.json(
        { error: studioAccess.reason, upgradeRequired: true, requiredPlan: 'creator' },
        { status: 403 }
      );
    }
  } catch (err) {
    if (classifyDatabaseSetupError(err)) {
      return NextResponse.json(
        { error: 'Supabase PostgreSQL setup is pending.', setupRequired: true },
        { status: 503 }
      );
    }
    return NextResponse.json({ error: 'Unable to verify Clip Studio entitlement' }, { status: 503 });
  }

  try {
    const body = await parseJsonBody(req);
    if (!body) {
      return NextResponse.json({ error: 'Invalid JSON payload' }, { status: 400 });
    }
    const title = String(body.title || '').trim();
    if (!title) {
      return NextResponse.json({ error: 'Clip title is required' }, { status: 400 });
    }
    const subtitleLang = String(body.subtitleLang || 'Arabic & English Subtitles').trim().slice(0, 60);
    const captions = sanitizeClipCues(body.captions, subtitleLang, title);

    const [created] = await db
      .insert(clipProjects)
      .values({
        ownerId: user.id,
        title: title.slice(0, 120),
        sourceFilename: String(body.sourceFilename || '').trim().slice(0, 160),
        aspectRatio: String(body.aspectRatio || '9:16 Vertical Short').trim().slice(0, 48),
        startTime: String(body.startTime || '00:00:05').trim().slice(0, 24),
        endTime: String(body.endTime || '00:00:45').trim().slice(0, 24),
        subtitleLang,
        captions,
        status: ['draft', 'ready', 'exported'].includes(String(body.status)) ? String(body.status) : 'ready',
      })
      .returning();

    return NextResponse.json(
      { clip: created, srtContent: formatSrtFromCues(created.captions) },
      { status: 201 }
    );
  } catch (err) {
    if (classifyDatabaseSetupError(err)) {
      return NextResponse.json(
        { error: 'Supabase PostgreSQL setup is pending.', setupRequired: true },
        { status: 503 }
      );
    }
    console.error('Clips POST error:', err);
    return NextResponse.json({ error: 'Failed to save clip project' }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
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
    const body = await parseJsonBody(req);
    if (!body) {
      return NextResponse.json({ error: 'Invalid JSON payload' }, { status: 400 });
    }
    const clipId = parsePositiveInt(body.id);
    if (!clipId) return NextResponse.json({ error: 'Clip id required' }, { status: 400 });

    const [existing] = await db
      .select()
      .from(clipProjects)
      .where(and(eq(clipProjects.id, clipId), eq(clipProjects.ownerId, user.id)))
      .limit(1);
    if (!existing) {
      return NextResponse.json({ error: 'Clip project not found' }, { status: 404 });
    }

    const nextTitle =
      typeof body.title === 'string' && body.title.trim() ? body.title.trim().slice(0, 120) : existing.title;
    const nextSubtitleLang =
      typeof body.subtitleLang === 'string' && body.subtitleLang.trim()
        ? body.subtitleLang.trim().slice(0, 60)
        : existing.subtitleLang;

    const [updated] = await db
      .update(clipProjects)
      .set({
        title: nextTitle,
        sourceFilename:
          typeof body.sourceFilename === 'string' ? body.sourceFilename.trim().slice(0, 160) : existing.sourceFilename,
        aspectRatio:
          typeof body.aspectRatio === 'string' && body.aspectRatio.trim()
            ? body.aspectRatio.trim().slice(0, 48)
            : existing.aspectRatio,
        startTime:
          typeof body.startTime === 'string' && body.startTime.trim()
            ? body.startTime.trim().slice(0, 24)
            : existing.startTime,
        endTime:
          typeof body.endTime === 'string' && body.endTime.trim()
            ? body.endTime.trim().slice(0, 24)
            : existing.endTime,
        subtitleLang: nextSubtitleLang,
        captions: Array.isArray(body.captions)
          ? sanitizeClipCues(body.captions, nextSubtitleLang, nextTitle)
          : existing.captions,
        status: ['draft', 'ready', 'exported'].includes(String(body.status)) ? String(body.status) : existing.status,
        updatedAt: new Date(),
      })
      .where(eq(clipProjects.id, clipId))
      .returning();

    return NextResponse.json({
      clip: updated,
      srtContent: formatSrtFromCues(updated.captions),
    });
  } catch (err) {
    if (classifyDatabaseSetupError(err)) {
      return NextResponse.json(
        { error: 'Supabase PostgreSQL setup is pending.', setupRequired: true },
        { status: 503 }
      );
    }
    console.error('Clips PATCH error:', err);
    return NextResponse.json({ error: 'Failed to update clip project' }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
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
  const clipId = parsePositiveInt(req.nextUrl.searchParams.get('id'));
  if (!clipId) return NextResponse.json({ error: 'Clip id required' }, { status: 400 });

  try {
    await db
      .delete(clipProjects)
      .where(and(eq(clipProjects.id, clipId), eq(clipProjects.ownerId, user.id)));

    return NextResponse.json({ deleted: true });
  } catch (err) {
    if (classifyDatabaseSetupError(err)) {
      return NextResponse.json(
        { error: 'Supabase PostgreSQL setup is pending.', setupRequired: true },
        { status: 503 }
      );
    }
    console.error('Clips DELETE error:', err);
    return NextResponse.json({ error: 'Failed to delete clip project' }, { status: 500 });
  }
}
