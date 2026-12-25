import { NextRequest, NextResponse } from 'next/server';
import { analyzeFiveMResource } from '@/src/lib/fivem-studio/analyzer';
import { auditFiveMResourceSecurity } from '@/src/lib/fivem-studio/security-auditor';
import { planFrameworkMigration } from '@/src/lib/fivem-studio/migration-assistant';
import { analyzePerformance } from '@/src/lib/fivem-studio/performance-lab';
import { analyzeSqlAndDatabase } from '@/src/lib/fivem-studio/sql-analyzer';
import { checkReleaseReadiness } from '@/src/lib/fivem-studio/release-checker';
import { extractSafeZipTextFiles } from '@/src/lib/fivem-studio/zip-inspector';
import { isWave1ResourceSlug, loadWave1ResourceFiles } from '@/src/lib/fivem-studio/wave1-loader';
import type { FiveMFramework, StudioProjectFile } from '@/src/lib/fivem-studio/types';
import { checkEndpointRateLimit, extractClientIp, rateLimitHeaders } from '@/src/lib/rate-limit';
import { parseJsonBody } from '@/src/lib/validation';

export const dynamic = 'force-dynamic';

const MAX_FILES_JSON = 120;
const MAX_TOTAL_JSON_BYTES = 4_000_000;
const ALLOWED_FRAMEWORKS = new Set<FiveMFramework>(['QBCore', 'Qbox', 'ESX', 'Standalone']);

export async function POST(req: NextRequest) {
  const rl = await checkEndpointRateLimit({
    operation: 'fivem_studio_analyze',
    ip: extractClientIp(req),
    maxRequests: 30,
    windowMs: 60_000,
    sensitivity: 'standard',
  });
  if (!rl.allowed) {
    return NextResponse.json(
      { error: rl.backend === 'unavailable' ? 'Rate limiting service unavailable.' : 'Rate limit exceeded. Please retry shortly.' },
      { status: rl.backend === 'unavailable' ? 503 : 429, headers: rateLimitHeaders(rl) }
    );
  }

  let files: StudioProjectFile[] = [];
  let resourceName = 'uploaded_resource';
  let targetFramework: FiveMFramework | null = null;
  let zipWarnings: string[] = [];
  let skippedBinaryCount = 0;

  let resmonLog = '';
  let extraSql = '';

  const contentType = (req.headers.get('content-type') || '').toLowerCase();

  try {
    if (contentType.includes('multipart/form-data')) {
      const form = await req.formData();
      const uploaded = form.get('file');
      const tfRaw = form.get('targetFramework');
      if (typeof tfRaw === 'string' && ALLOWED_FRAMEWORKS.has(tfRaw as FiveMFramework)) {
        targetFramework = tfRaw as FiveMFramework;
      }
      const rmRaw = form.get('resmonLog');
      if (typeof rmRaw === 'string') resmonLog = rmRaw.slice(0, 64_000);
      if (!(uploaded instanceof File)) {
        return NextResponse.json({ error: 'Missing ZIP file field named "file".' }, { status: 400 });
      }
      if (uploaded.size > 6_000_000) {
        return NextResponse.json({ error: 'ZIP file exceeds 6 MB limit.' }, { status: 413 });
      }
      resourceName = uploaded.name.replace(/\.zip$/i, '').replace(/[^a-zA-Z0-9_-]/g, '_') || 'uploaded_resource';
      const buf = Buffer.from(await uploaded.arrayBuffer());
      const inspected = extractSafeZipTextFiles(buf);
      files = inspected.files;
      skippedBinaryCount = inspected.skippedBinaryCount;
      zipWarnings = inspected.rejectedEntries;
    } else {
      const body = await parseJsonBody<{
        resourceName?: string;
        wave1Slug?: string;
        targetFramework?: string;
        resmonLog?: string;
        sqlContent?: string;
        files?: Array<{ path?: string; content?: string }>;
      }>(req);

      if (!body) {
        return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 });
      }

      if (typeof body.resmonLog === 'string') resmonLog = body.resmonLog.slice(0, 64_000);
      if (typeof body.sqlContent === 'string') extraSql = body.sqlContent.slice(0, 64_000);

      if (body.targetFramework && ALLOWED_FRAMEWORKS.has(body.targetFramework as FiveMFramework)) {
        targetFramework = body.targetFramework as FiveMFramework;
      }

      if (body.wave1Slug) {
        if (!isWave1ResourceSlug(body.wave1Slug)) {
          return NextResponse.json({ error: 'Unknown Wave 1 resource slug.' }, { status: 404 });
        }
        resourceName = body.wave1Slug;
        files = loadWave1ResourceFiles(body.wave1Slug);
      } else if (Array.isArray(body.files)) {
        if (body.files.length === 0) {
          return NextResponse.json({ error: 'Provide at least one file to analyze.' }, { status: 400 });
        }
        if (body.files.length > MAX_FILES_JSON) {
          return NextResponse.json({ error: `Maximum ${MAX_FILES_JSON} files allowed.` }, { status: 400 });
        }
        let totalBytes = 0;
        for (const item of body.files) {
          if (!item || typeof item.path !== 'string' || typeof item.content !== 'string') {
            return NextResponse.json({ error: 'Each file must include string path and content.' }, { status: 400 });
          }
          const b = Buffer.byteLength(item.content, 'utf8');
          totalBytes += b;
          if (totalBytes > MAX_TOTAL_JSON_BYTES) {
            return NextResponse.json({ error: 'Total payload exceeds 4 MB text limit.' }, { status: 413 });
          }
          files.push({ path: item.path, content: item.content, sizeBytes: b });
        }
        if (typeof body.resourceName === 'string' && body.resourceName.trim()) {
          resourceName = body.resourceName.trim().slice(0, 80);
        }
      } else {
        return NextResponse.json(
          { error: 'Provide either "files", "wave1Slug", or a multipart ZIP upload.' },
          { status: 400 }
        );
      }
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unable to parse uploaded resource.';
    return NextResponse.json({ error: msg }, { status: 400 });
  }

  if (files.length === 0) {
    return NextResponse.json({ error: 'No analyzable text files found in resource.' }, { status: 400 });
  }

  const compatibility = analyzeFiveMResource(files, resourceName);
  const security = auditFiveMResourceSecurity(files, compatibility.resourceName);
  const performance = analyzePerformance(files, resmonLog);
  const sql = analyzeSqlAndDatabase(files, extraSql);
  const release = checkReleaseReadiness(files);
  const migration = targetFramework
    ? planFrameworkMigration(files, targetFramework)
    : null;

  return NextResponse.json({
    compatibility,
    security,
    performance,
    sql,
    release,
    migration,
    uploadMeta: {
      filesCount: files.length,
      skippedBinaryCount,
      rejectedEntries: zipWarnings,
    },
    filesAnalyzed: files.map((f) => ({ path: f.path, sizeBytes: f.sizeBytes ?? 0 })),
  });
}
