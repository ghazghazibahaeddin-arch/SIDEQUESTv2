import { NextRequest, NextResponse } from 'next/server';
import { isDatabaseConfigured } from '@/src/db/index.ts';
import { resolveObsOverlayPayload } from '@/src/lib/obs-overlay-data.ts';
import { checkEndpointRateLimit, extractClientIp, rateLimitHeaders } from '@/src/lib/rate-limit.ts';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ token: string }> }
) {
  const rl = await checkEndpointRateLimit({
    operation: 'obs_stream_open',
    ip: extractClientIp(req),
    maxRequests: 30,
    windowMs: 60_000,
    sensitivity: 'standard',
  });
  if (!rl.allowed) {
    return NextResponse.json(
      { error: 'Rate limit exceeded' },
      { status: 429, headers: rateLimitHeaders(rl) }
    );
  }
  if (!isDatabaseConfigured()) {
    return NextResponse.json(
      { error: 'Supabase PostgreSQL setup is pending.', setupRequired: true },
      { status: 503 }
    );
  }

  const { token } = await context.params;
  const presetQuery = req.nextUrl.searchParams.get('preset');
  const initial = await resolveObsOverlayPayload(token, presetQuery);
  if (!initial.ok) {
    return NextResponse.json({ error: initial.error }, { status: initial.status });
  }

  const encoder = new TextEncoder();
  let lastFingerprint = initial.fingerprint;
  let closed = false;
  let polling = false;
  let pollTimer: ReturnType<typeof setInterval> | null = null;
  let keepaliveTimer: ReturnType<typeof setInterval> | null = null;
  let maxLifetimeTimer: ReturnType<typeof setTimeout> | null = null;

  const cleanup = () => {
    if (closed) return;
    closed = true;
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    if (keepaliveTimer) {
      clearInterval(keepaliveTimer);
      keepaliveTimer = null;
    }
    if (maxLifetimeTimer) {
      clearTimeout(maxLifetimeTimer);
      maxLifetimeTimer = null;
    }
    req.signal.removeEventListener('abort', onAbort);
  };

  let activeController: ReadableStreamDefaultController<Uint8Array> | null = null;

  const closeStream = () => {
    cleanup();
    if (activeController) {
      try {
        activeController.close();
      } catch {}
      activeController = null;
    }
  };

  function onAbort() {
    closeStream();
  }

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      activeController = controller;

      const sendEvent = (event: string, data: unknown) => {
        if (closed) return;
        try {
          controller.enqueue(
            encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
          );
        } catch {
          closeStream();
        }
      };

      sendEvent('overlay', initial);

      pollTimer = setInterval(async () => {
        if (closed || polling) return;
        polling = true;
        try {
          const next = await resolveObsOverlayPayload(token, presetQuery);
          if (closed) return;
          if (!next.ok) {
            sendEvent('revoked', { error: next.error });
            closeStream();
            return;
          }
          if (next.fingerprint !== lastFingerprint) {
            lastFingerprint = next.fingerprint;
            sendEvent('overlay', next);
          }
        } catch {
          // Transient DB blip; retry next tick
        } finally {
          polling = false;
        }
      }, 2500);

      keepaliveTimer = setInterval(() => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(': keepalive\n\n'));
        } catch {
          closeStream();
        }
      }, 15000);

      // Recycle SSE streams every 30 minutes (EventSource reconnects automatically)
      maxLifetimeTimer = setTimeout(() => {
        closeStream();
      }, 30 * 60 * 1000);

      if (req.signal.aborted) {
        closeStream();
      } else {
        req.signal.addEventListener('abort', onAbort, { once: true });
      }
    },
    cancel() {
      cleanup();
      activeController = null;
    },
  });

  return new NextResponse(stream, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    },
  });
}
