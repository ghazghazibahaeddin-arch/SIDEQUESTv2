import { GoogleGenAI } from '@google/genai';
import crypto from 'node:crypto';
import type {
  AIPatchChange,
  AIPatchProposal,
  FiveMFramework,
  StudioProjectFile,
} from './types.ts';

const DEFAULT_STUDIO_MODEL = 'gemini-helium';

const PATCH_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    summary: { type: 'string' },
    explanation: { type: 'string' },
    proposedChanges: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          file: { type: 'string' },
          action: { type: 'string', enum: ['modify', 'create', 'review'] },
          unifiedDiff: { type: 'string' },
          updatedContent: { type: 'string' },
          rationale: { type: 'string' },
        },
        required: ['file', 'action', 'unifiedDiff', 'rationale'],
      },
    },
    testsRequired: {
      type: 'array',
      items: { type: 'string' },
    },
    risks: {
      type: 'array',
      items: { type: 'string' },
    },
  },
  required: ['summary', 'explanation', 'proposedChanges', 'testsRequired', 'risks'],
};

export interface StudioAIRequest {
  mode: AIPatchProposal['mode'];
  prompt: string;
  framework: FiveMFramework;
  resourceName: string;
  files: StudioProjectFile[];
  diagnosticsSummary?: string;
}

export function isGeminiStudioConfigured(): boolean {
  return Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim().length > 10);
}

/**
 * Generates a reviewable FiveM code/repair/security patch draft using the
 * Gemini Interactions API (server-side only).
 *
 * Strictly throws when GEMINI_API_KEY is missing or the upstream request fails —
 * never fakes AI output or masks failures.
 */
export async function generateFiveMStudioPatch(req: StudioAIRequest): Promise<AIPatchProposal> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY_NOT_CONFIGURED');
  }

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  const fileContext = req.files
    .slice(0, 12)
    .map((f) => `### FILE: ${f.path}\n\`\`\`\n${f.content.slice(0, 4500)}\n\`\`\``)
    .join('\n\n');

  const systemInstruction = [
    'You are SIDEQUEST FiveM Engineering Assistant, a senior FiveM / FXServer / Lua 5.4 architect.',
    'Produce safe, defensive, reviewable code patch proposals ONLY — never claim the code is verified or tested in FXServer.',
    'Never generate cheats, exploit payloads, backdoors, obfuscation, or hardcoded secrets/webhooks.',
    'Always validate `source`, permissions/ACE/job, and input bounds on server events; use parameterized oxmysql queries.',
    'Never unconditionally claim Asset Escrow encrypts NUI/HTML/JS/CSS files.',
    'Return strict JSON matching the requested schema.',
  ].join(' ');

  const input = [
    `Mode: ${req.mode}`,
    `Resource: ${req.resourceName}`,
    `Target Framework: ${req.framework}`,
    req.diagnosticsSummary ? `Diagnostics Context:\n${req.diagnosticsSummary.slice(0, 3000)}` : '',
    `Developer Request:\n${req.prompt.trim().slice(0, 3000)}`,
    fileContext ? `Current Files:\n${fileContext}` : 'No existing files provided (new draft).',
  ]
    .filter(Boolean)
    .join('\n\n');

  const interaction = await ai.interactions.create({
    model: DEFAULT_STUDIO_MODEL,
    system_instruction: systemInstruction,
    input,
    response_format: PATCH_RESPONSE_SCHEMA,
    generation_config: {
      temperature: 0.25,
      max_output_tokens: 4096,
    },
    store: false,
  });

  const rawText = interaction.output_text;
  if (!rawText || typeof rawText !== 'string') {
    throw new Error('GEMINI_EMPTY_RESPONSE');
  }

  let parsed: {
    summary?: unknown;
    explanation?: unknown;
    proposedChanges?: unknown;
    testsRequired?: unknown;
    risks?: unknown;
  };
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error('GEMINI_INVALID_JSON_OUTPUT');
  }

  const proposedChanges: AIPatchChange[] = Array.isArray(parsed.proposedChanges)
    ? parsed.proposedChanges
        .filter((c): c is Record<string, unknown> => Boolean(c && typeof c === 'object'))
        .map((c) => ({
          file: String(c.file || 'server.lua').slice(0, 200),
          action:
            c.action === 'create' || c.action === 'review' || c.action === 'modify'
              ? c.action
              : 'review',
          unifiedDiff: String(c.unifiedDiff || ''),
          updatedContent: typeof c.updatedContent === 'string' ? c.updatedContent : undefined,
          rationale: String(c.rationale || ''),
        }))
    : [];

  return {
    id: `patch_${crypto.randomBytes(6).toString('hex')}`,
    mode: req.mode,
    model: DEFAULT_STUDIO_MODEL,
    summary: String(parsed.summary || 'Proposed FiveM draft patch'),
    explanation: String(parsed.explanation || ''),
    proposedChanges,
    testsRequired: Array.isArray(parsed.testsRequired)
      ? parsed.testsRequired.map((t) => String(t)).slice(0, 12)
      : ['Validate fxmanifest.lua', 'Boot inside staging FXServer', 'Verify in-game behavior'],
    risks: Array.isArray(parsed.risks)
      ? parsed.risks.map((r) => String(r)).slice(0, 12)
      : ['Unverified static AI draft — manual review required before applying.'],
    verificationStatus: 'NOT TESTED',
    createdAt: new Date().toISOString(),
  };
}
