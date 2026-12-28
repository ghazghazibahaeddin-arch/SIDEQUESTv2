import { NextResponse } from 'next/server';
import { getPublicBuildFingerprint } from '@/src/lib/build-fingerprint.ts';

export const dynamic = 'force-dynamic';

/**
 * Non-secret version endpoint used by release checks to detect stale deployments
 * without exposing commit history, environment variables, or server internals.
 */
export async function GET() {
  const fp = getPublicBuildFingerprint();
  return NextResponse.json(
    {
      ok: true,
      service: fp.service,
      version: fp.version,
      buildId: fp.buildId,
      timestamp: new Date().toISOString(),
    },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}
