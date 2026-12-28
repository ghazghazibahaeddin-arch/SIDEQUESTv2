import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

/**
 * Lightweight liveness probe for container orchestrators / uptime checks.
 * Always responds 200 when the Node.js HTTP runtime is alive without querying external services.
 */
export async function GET() {
  return NextResponse.json({
    ok: true,
    status: 'live',
    service: 'sidequest-network',
    timestamp: new Date().toISOString(),
  });
}
