import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/src/db/index.ts';
import { youtubeTranscripts } from '@/src/db/schema.ts';
import { verifyBearerUser, recordAuditLog } from '@/src/lib/auth.ts';
import {
  extractYoutubeVideoId,
  parseCaptionsToCues,
  searchTranscriptCues,
} from '@/src/lib/youtube.ts';
import { parseJsonBody } from '@/src/lib/validation.ts';
import { checkEndpointRateLimit, extractClientIp, rateLimitHeaders } from '@/src/lib/rate-limit.ts';
import { and, desc, eq } from 'drizzle-orm';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const user = await verifyBearerUser(req);
  if (!user) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  }
  const rlGet = await checkEndpointRateLimit({
    operation: 'youtube_transcripts_get',
    ip: extractClientIp(req),
    userId: user.id,
    maxRequests: 60,
    ipMaxRequests: 120,
    windowMs: 60_000,
    sensitivity: 'standard',
  });
  if (!rlGet.allowed) {
    return NextResponse.json({ error: 'Rate limit exceeded.' }, { status: 429, headers: rateLimitHeaders(rlGet) });
  }

  const q = (req.nextUrl.searchParams.get('q') || '').trim().slice(0, 120);
  const videoIdFilter = (req.nextUrl.searchParams.get('videoId') || '').trim().slice(0, 32);

  const rows = await db
    .select()
    .from(youtubeTranscripts)
    .where(
      videoIdFilter
        ? and(eq(youtubeTranscripts.userId, user.id), eq(youtubeTranscripts.videoId, videoIdFilter))
        : eq(youtubeTranscripts.userId, user.id)
    )
    .orderBy(desc(youtubeTranscripts.createdAt))
    .limit(100);

  const matches = q ? searchTranscriptCues(rows, q) : [];
  return NextResponse.json({
    ok: true,
    transcripts: rows,
    matches,
  });
}

export async function POST(req: NextRequest) {
  const user = await verifyBearerUser(req);
  if (!user) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  }
  const rlPost = await checkEndpointRateLimit({
    operation: 'youtube_transcripts_post',
    ip: extractClientIp(req),
    userId: user.id,
    maxRequests: 25,
    ipMaxRequests: 50,
    windowMs: 60_000,
    sensitivity: 'standard',
  });
  if (!rlPost.allowed) {
    return NextResponse.json({ error: 'Rate limit exceeded.' }, { status: 429, headers: rateLimitHeaders(rlPost) });
  }

  try {
    const body = await parseJsonBody(req);
    if (!body) {
      return NextResponse.json({ error: 'Invalid JSON payload' }, { status: 400 });
    }
    const videoId = extractYoutubeVideoId(String(body.videoId || body.videoUrl || ''));
    if (!videoId) {
      return NextResponse.json(
        { error: 'Provide a valid 11-character YouTube Video ID or youtube.com/watch?v=... URL.' },
        { status: 400 }
      );
    }

    const videoTitle = String(body.videoTitle || `YouTube Video ${videoId}`).trim().slice(0, 140);
    const channelTitle = String(body.channelTitle || '').trim().slice(0, 80);
    const language = String(body.language || 'en').trim().slice(0, 12);
    const captionText = String(body.captionText || '').slice(0, 250_000);
    const sourceFormat = captionText.trimStart().toUpperCase().startsWith('WEBVTT') ? 'vtt' : 'srt';

    const cues = parseCaptionsToCues(captionText);
    if (cues.length === 0) {
      return NextResponse.json(
        { error: 'No valid SRT or WebVTT timestamp cues found. Paste or upload a real .srt / .vtt caption file.' },
        { status: 400 }
      );
    }

    const [created] = await db
      .insert(youtubeTranscripts)
      .values({
        userId: user.id,
        videoId,
        videoTitle,
        channelTitle,
        sourceFormat,
        language,
        cues,
      })
      .returning();

    await recordAuditLog({
      actorUserId: user.id,
      action: 'YOUTUBE_TRANSCRIPT_INDEXED',
      targetType: 'youtube_transcript',
      targetId: videoId,
      metadata: { cueCount: cues.length, sourceFormat },
    });

    return NextResponse.json({ ok: true, transcript: created, cueCount: cues.length }, { status: 201 });
  } catch (err) {
    console.error('YouTube transcript POST error:', err);
    return NextResponse.json({ error: 'Failed to index caption file' }, { status: 500 });
  }
}
