import { NextRequest, NextResponse } from 'next/server';
import crypto from 'node:crypto';
import { analyzeFiveMResource } from '@/src/lib/fivem-studio/analyzer';
import { auditFiveMResourceSecurity } from '@/src/lib/fivem-studio/security-auditor';
import { isWave1ResourceSlug, loadWave1ResourceFiles } from '@/src/lib/fivem-studio/wave1-loader';
import type { StudioProjectFile, TestJobSpec, TestJobType } from '@/src/lib/fivem-studio/types';
import { parseJsonBody } from '@/src/lib/validation';
import { checkEndpointRateLimit, extractClientIp, rateLimitHeaders } from '@/src/lib/rate-limit';

export const dynamic = 'force-dynamic';

const ALLOWLISTED_JOBS: ReadonlyArray<{
  type: TestJobType;
  level: 1 | 2 | 3 | 4 | 5 | 6 | 7;
  label: string;
  requiresLocalAgent: boolean;
}> = [
  { type: 'validate_manifest', level: 1, label: 'Validate fxmanifest.lua & File References', requiresLocalAgent: false },
  { type: 'analyze_lua', level: 1, label: 'Static Lua Sanity & Security Event Audit', requiresLocalAgent: false },
  { type: 'run_unit_tests', level: 2, label: 'Isolated Unit Logic Checks', requiresLocalAgent: true },
  { type: 'start_fxserver_test', level: 3, label: 'Boot Isolated FXServer Test Instance', requiresLocalAgent: true },
  { type: 'collect_logs', level: 3, label: 'Collect FXServer Startup & Error Logs', requiresLocalAgent: true },
  { type: 'inspect_database', level: 4, label: 'Verify SQL Migrations on Staging DB', requiresLocalAgent: true },
  { type: 'run_framework_tests', level: 5, label: 'QBCore / Qbox / ESX Compatibility Matrix', requiresLocalAgent: true },
  { type: 'stop_fxserver_test', level: 3, label: 'Gracefully Stop FXServer Test Instance', requiresLocalAgent: true },
];

export async function GET() {
  return NextResponse.json({
    localAgentConnected: false,
    localAgentPackage: 'packages/sidequest-test-agent',
    allowlistedJobs: ALLOWLISTED_JOBS,
    notice:
      'Level 1 static checks execute directly in this server. Levels 2–7 require a connected Local Test Agent running an isolated FXServer binary — no fake runtime PASS results are emitted.',
  });
}

export async function POST(req: NextRequest) {
  const rl = await checkEndpointRateLimit({
    operation: 'fivem_studio_test_lab',
    ip: extractClientIp(req),
    maxRequests: 20,
    windowMs: 60_000,
    sensitivity: 'standard',
  });
  if (!rl.allowed) {
    return NextResponse.json(
      { error: rl.backend === 'unavailable' ? 'Rate limiting service unavailable.' : 'Rate limit exceeded.' },
      { status: rl.backend === 'unavailable' ? 503 : 429, headers: rateLimitHeaders(rl) }
    );
  }

  const body = await parseJsonBody<{
    wave1Slug?: string;
    resourceName?: string;
    files?: Array<{ path?: string; content?: string }>;
    requestedJobs?: string[];
  }>(req);

  if (!body) {
    return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 });
  }

  let files: StudioProjectFile[] = [];
  let resourceName = body.resourceName?.slice(0, 80) || 'resource';
  if (body.wave1Slug && isWave1ResourceSlug(body.wave1Slug)) {
    resourceName = body.wave1Slug;
    files = loadWave1ResourceFiles(body.wave1Slug);
  } else if (Array.isArray(body.files)) {
    let totalBytes = 0;
    for (const f of body.files.slice(0, 100)) {
      if (!f || typeof f.path !== 'string' || typeof f.content !== 'string') continue;
      const cleanPath = f.path
        .replace(/\\/g, '/')
        .split('/')
        .filter((seg) => seg && seg !== '.' && seg !== '..')
        .join('/')
        .slice(0, 200);
      if (!cleanPath) continue;
      const b = Buffer.byteLength(f.content, 'utf8');
      totalBytes += b;
      if (totalBytes > 4_000_000) {
        return NextResponse.json({ error: 'Total payload exceeds 4 MB text limit.' }, { status: 413 });
      }
      files.push({ path: cleanPath, content: f.content, sizeBytes: b });
    }
  }

  if (files.length === 0) {
    return NextResponse.json({ error: 'Provide files or a valid wave1Slug.' }, { status: 400 });
  }

  const hash = crypto
    .createHash('sha256')
    .update(files.map((f) => `${f.path}:${f.content}`).join('\n---\n'))
    .digest('hex')
    .slice(0, 16);

  const allowedSet = new Set(ALLOWLISTED_JOBS.map((j) => j.type));
  const selectedTypes = Array.isArray(body.requestedJobs)
    ? body.requestedJobs.filter((t): t is TestJobType => allowedSet.has(t as TestJobType))
    : ALLOWLISTED_JOBS.map((j) => j.type);

  const compat = analyzeFiveMResource(files, resourceName);
  const security = auditFiveMResourceSecurity(files, compat.resourceName);
  const now = new Date().toISOString();

  const jobs: TestJobSpec[] = ALLOWLISTED_JOBS.filter((j) => selectedTypes.includes(j.type)).map((spec) => {
    if (spec.type === 'validate_manifest') {
      const ok = compat.manifest.found && compat.missingFiles.length === 0 && Boolean(compat.manifest.fxVersion);
      return {
        id: `job_${spec.type}_${hash}`,
        ...spec,
        status: ok ? 'PASSED' : 'FAILED',
        detail: ok
          ? `fxmanifest.lua valid (fx_version=${compat.manifest.fxVersion}, version=${compat.manifest.version || 'unset'}).`
          : `Manifest issues found: ${compat.missingFiles.length} missing ref(s).`,
        logs: [
          `[Level 1] Hash ${hash} · Resource ${compat.resourceName}`,
          `[Level 1] Files scanned: ${compat.summary.filesAnalyzed}`,
          `[Level 1] Result: ${ok ? 'PASSED' : 'FAILED'}`,
        ],
        startedAt: now,
        completedAt: now,
      };
    }
    if (spec.type === 'analyze_lua') {
      const syntaxErrors = compat.diagnostics.filter((d) => d.category === 'syntax' && d.severity === 'error').length;
      const criticalSec = security.counts.Critical + security.counts.High;
      const passed = syntaxErrors === 0 && criticalSec === 0;
      return {
        id: `job_${spec.type}_${hash}`,
        ...spec,
        status: passed ? 'PASSED' : 'FAILED',
        detail: `Syntax errors: ${syntaxErrors} · Critical/High security findings: ${criticalSec} · Events cataloged: ${security.events.length}.`,
        logs: [
          `[Level 1] Static Lua syntax check: ${syntaxErrors} error(s)`,
          `[Level 1] Secure Event Audit: overallRisk=${security.overallRisk}`,
          `[Level 1] Result: ${passed ? 'PASSED' : 'FAILED'}`,
        ],
        startedAt: now,
        completedAt: now,
      };
    }
    // Levels 2-7 require an external Local Test Agent / FXServer runtime — NEVER fake PASS!
    return {
      id: `job_${spec.type}_${hash}`,
      ...spec,
      status: 'BLOCKED',
      detail: 'Blocked: No Local Test Agent connected with an isolated FXServer runtime. See packages/sidequest-test-agent/README.md.',
      logs: [`[Level ${spec.level}] BLOCKED — Waiting for external Local Test Agent.`],
      startedAt: null,
      completedAt: null,
    };
  });

  return NextResponse.json({
    resourceName: compat.resourceName,
    resourceHash: hash,
    localAgentConnected: false,
    jobs,
    executedAt: now,
  });
}
