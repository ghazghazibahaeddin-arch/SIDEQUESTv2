import { NextRequest, NextResponse } from 'next/server';
import { checkEndpointRateLimit } from '@/src/lib/rate-limit';
import { parseJsonBody } from '@/src/lib/validation';
import {
  ALL_TOOL_RUNNERS,
  getToolRunner,
  getToolRunnerMetadata,
  listToolRunnerMetadata,
  runDeveloperTool,
} from '@/src/lib/dev-products/engine';

export const dynamic = 'force-dynamic';

const MAX_INPUT_CHARS = 200_000;

export async function GET(req: NextRequest) {
  const id = req.nextUrl.searchParams.get('id') || req.nextUrl.searchParams.get('slug');
  if (id) {
    const meta = getToolRunnerMetadata(id);
    if (!meta) {
      return NextResponse.json({ error: `Tool runner "${id}" not found.` }, { status: 404 });
    }
    return NextResponse.json({ ok: true, tool: meta });
  }
  return NextResponse.json({
    ok: true,
    total: ALL_TOOL_RUNNERS.length,
    tools: listToolRunnerMetadata(),
  });
}

export async function POST(req: NextRequest) {
  const ip =
    req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    req.headers.get('x-real-ip')?.trim() ||
    'unknown';
  const rl = await checkEndpointRateLimit({
    operation: 'dev_tool_run',
    ip,
    maxRequests: 60,
    windowMs: 60_000,
    sensitivity: 'standard',
  });
  if (!rl.allowed) {
    return NextResponse.json(
      { error: 'Rate limit exceeded. Please wait a moment before running more analyses.' },
      { status: 429 }
    );
  }

  const body = await parseJsonBody<{
    productId?: string;
    slug?: string;
    input?: unknown;
    secondaryInput?: unknown;
  }>(req);

  const key = (body?.productId || body?.slug || '').trim();
  if (!key) {
    return NextResponse.json(
      { error: 'Missing required field: productId (SQD-001..SQD-100) or slug.' },
      { status: 400 }
    );
  }

  const runner = getToolRunner(key);
  if (!runner) {
    return NextResponse.json(
      { error: `Developer tool "${key}" was not found.` },
      { status: 404 }
    );
  }

  const input = typeof body?.input === 'string' ? body.input : '';
  const secondaryInput = typeof body?.secondaryInput === 'string' ? body.secondaryInput : undefined;

  if (input.length > MAX_INPUT_CHARS || (secondaryInput && secondaryInput.length > MAX_INPUT_CHARS)) {
    return NextResponse.json(
      { error: `Input exceeds maximum allowed size (${MAX_INPUT_CHARS.toLocaleString()} characters).` },
      { status: 413 }
    );
  }

  try {
    const result = runDeveloperTool({
      productId: runner.productId,
      input,
      secondaryInput,
    });
    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Tool execution error.' },
      { status: 500 }
    );
  }
}
