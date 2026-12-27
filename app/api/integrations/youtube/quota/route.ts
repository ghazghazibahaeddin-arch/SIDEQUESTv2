import { NextRequest, NextResponse } from 'next/server';
import { classifyDatabaseSetupError, db, isDatabaseConfigured } from '@/src/db/index.ts';
import { youtubeQuotaLogs } from '@/src/db/schema.ts';
import { verifyBearerUser } from '@/src/lib/auth.ts';
import { logRouteError } from '@/src/lib/safe-log.ts';
import { and, desc, eq, sql } from 'drizzle-orm';

export const dynamic = 'force-dynamic';

const DAILY_QUOTA_BUDGET = 10_000;

export async function GET(req: NextRequest) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json({ error: 'Database setup pending.', setupRequired: true }, { status: 503 });
  }
  const user = await verifyBearerUser(req);
  if (!user) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  }
  const dayKey = new Date().toISOString().slice(0, 10);
  try {
    const [rows, totalsRows] = await Promise.all([
      db
        .select()
        .from(youtubeQuotaLogs)
        .where(eq(youtubeQuotaLogs.userId, user.id))
        .orderBy(desc(youtubeQuotaLogs.createdAt))
        .limit(50),
      db
        .select({
          usedToday: sql<number>`COALESCE(SUM(CASE WHEN ${youtubeQuotaLogs.cachedHit} = false THEN ${youtubeQuotaLogs.unitsUsed} ELSE 0 END), 0)::int`,
          cacheHitsToday: sql<number>`COALESCE(SUM(CASE WHEN ${youtubeQuotaLogs.cachedHit} = true THEN 1 ELSE 0 END), 0)::int`,
        })
        .from(youtubeQuotaLogs)
        .where(and(eq(youtubeQuotaLogs.userId, user.id), eq(youtubeQuotaLogs.dayKey, dayKey))),
    ]);

    const usedToday = Number(totalsRows[0]?.usedToday ?? 0);
    const cacheHitsToday = Number(totalsRows[0]?.cacheHitsToday ?? 0);
    const pct = Math.min(100, Math.round((usedToday / DAILY_QUOTA_BUDGET) * 100));

    return NextResponse.json({
      ok: true,
      dayKey,
      dailyBudget: DAILY_QUOTA_BUDGET,
      usedToday,
      remainingToday: Math.max(0, DAILY_QUOTA_BUDGET - usedToday),
      budgetPct: pct,
      alertLevel: pct >= 90 ? 'critical' : pct >= 70 ? 'warning' : 'healthy',
      cacheHitsToday,
      logs: rows,
      captionPolicy: {
        scrapingAllowed: false,
        permissionMode: 'youtube.readonly',
        classes: ['available_uploaded_srt_vtt', 'permission_missing', 'not_available'],
      },
      uploadWorkflow: {
        directUploadEnabled: false,
        mode: 'checklist_copy_open_studio',
        studioUrl: 'https://studio.youtube.com/',
      },
    });
  } catch (err) {
    if (classifyDatabaseSetupError(err)) {
      return NextResponse.json({
        ok: true,
        setupRequired: true,
        dayKey,
        dailyBudget: DAILY_QUOTA_BUDGET,
        usedToday: 0,
        remainingToday: DAILY_QUOTA_BUDGET,
        budgetPct: 0,
        alertLevel: 'healthy',
        cacheHitsToday: 0,
        logs: [],
        captionPolicy: {
          scrapingAllowed: false,
          permissionMode: 'youtube.readonly',
          classes: ['available_uploaded_srt_vtt', 'permission_missing', 'not_available'],
        },
        uploadWorkflow: {
          directUploadEnabled: false,
          mode: 'checklist_copy_open_studio',
          studioUrl: 'https://studio.youtube.com/',
        },
      });
    }
    logRouteError('YouTube quota GET failed', err);
    return NextResponse.json({ error: 'Failed to load quota logs' }, { status: 500 });
  }
}
