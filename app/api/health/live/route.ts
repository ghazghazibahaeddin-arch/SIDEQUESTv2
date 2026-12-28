import { NextResponse } from 'next/server';
import { getPublicBuildFingerprint } from '@/src/lib/build-fingerprint.ts';

export const dynamic = 'force-dynamic';

/**
 * Lightweight liveness probe for container orchestrators / uptime checks.
 * Always responds 200 when the Node.js HTTP runtime is alive without querying external services.
 */
export async function GET() {
  const fp = getPublicBuildFingerprint();
  return NextResponse.json(
    {
      ok: true,
      status: 'live',
      service: fp.service,
      version: fp.version,
      buildId: fp.buildId,
      timestamp: new Date().toISOString(),
    },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}
