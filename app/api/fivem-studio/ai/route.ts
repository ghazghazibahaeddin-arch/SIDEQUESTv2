import { NextRequest, NextResponse } from 'next/server';
import { verifyBearerUser } from '@/src/lib/auth';
import { checkEndpointRateLimit, extractClientIp, rateLimitHeaders } from '@/src/lib/rate-limit';
import { parseJsonBody } from '@/src/lib/validation';
import {
  generateFiveMStudioPatch,
  isGeminiStudioConfigured,
} from '@/src/lib/fivem-studio/gemini-client';
import type { AIPatchProposal, FiveMFramework, StudioProjectFile } from '@/src/lib/fivem-studio/types';

export const dynamic = 'force-dynamic';

const ALLOWED_MODES = new Set<AIPatchProposal['mode']>([
  'build',
  'repair',
  'security_fix',
  'migration',
  'explain',
]);

const ALLOWED_FRAMEWORKS = new Set<FiveMFramework>(['QBCore', 'Qbox', 'ESX', 'Standalone']);

export async function GET() {
  return NextResponse.json({
    configured: isGeminiStudioConfigured(),
    model: 'gemini-helium',
    apiMode: 'interactions_api_patch_draft_only',
    note: 'AI proposals are always returned as reviewable draft patches. They are never auto-applied or marked Verified without FXServer & human review.',
  });
}

export async function POST(req: NextRequest) {
  const user = await verifyBearerUser(req);
  if (!user) {
    return NextResponse.json({ error: 'Authentication required to use the AI Assistant.' }, { status: 401 });
  }

  const rl = await checkEndpointRateLimit({
    operation: 'fivem_studio_ai',
    ip: extractClientIp(req),
    userId: user.id,
    maxRequests: 12,
    windowMs: 60_000,
    sensitivity: 'sensitive',
  });
  if (!rl.allowed) {
    return NextResponse.json(
      {
        error:
          rl.backend === 'unavailable'
            ? 'Rate limiting service unavailable.'
            : 'AI rate limit exceeded. Please wait before sending another prompt.',
      },
      { status: rl.backend === 'unavailable' ? 503 : 429, headers: rateLimitHeaders(rl) }
    );
  }

  if (!isGeminiStudioConfigured()) {
    return NextResponse.json(
      {
        error: 'Gemini AI Assistant is not configured on this server (missing GEMINI_API_KEY).',
        configured: false,
      },
      { status: 503 }
    );
  }

  const body = await parseJsonBody<{
    mode?: string;
    prompt?: string;
    framework?: string;
    resourceName?: string;
    diagnosticsSummary?: string;
    files?: Array<{ path?: string; content?: string }>;
  }>(req);

  if (!body || typeof body.prompt !== 'string' || body.prompt.trim().length < 5) {
    return NextResponse.json(
      { error: 'Provide a descriptive prompt (at least 5 characters).' },
      { status: 400 }
    );
  }

  const mode: AIPatchProposal['mode'] =
    body.mode && ALLOWED_MODES.has(body.mode as AIPatchProposal['mode'])
      ? (body.mode as AIPatchProposal['mode'])
      : 'repair';

  const framework: FiveMFramework =
    body.framework && ALLOWED_FRAMEWORKS.has(body.framework as FiveMFramework)
      ? (body.framework as FiveMFramework)
      : 'Standalone';

  const files: StudioProjectFile[] = Array.isArray(body.files)
    ? body.files
        .filter((f): f is { path: string; content: string } => typeof f?.path === 'string' && typeof f?.content === 'string')
        .slice(0, 12)
        .map((f) => ({ path: f.path.slice(0, 200), content: f.content.slice(0, 6000) }))
    : [];

  try {
    const patch = await generateFiveMStudioPatch({
      mode,
      prompt: body.prompt,
      framework,
      resourceName: typeof body.resourceName === 'string' ? body.resourceName.slice(0, 80) : 'untitled_resource',
      files,
      diagnosticsSummary: typeof body.diagnosticsSummary === 'string' ? body.diagnosticsSummary : undefined,
    });
    return NextResponse.json({ patch });
  } catch (err) {
    const code = err instanceof Error ? err.message : 'AI_GENERATION_FAILED';
    return NextResponse.json(
      {
        error: 'Gemini Interactions API request failed.',
        code: code.slice(0, 80),
      },
      { status: 502 }
    );
  }
}
