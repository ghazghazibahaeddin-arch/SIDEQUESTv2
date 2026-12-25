import { LUA_DEV_RUNNERS } from './lua-dev.ts';
import { MANIFEST_DEPS_RUNNERS } from './manifest-deps.ts';
import { FRAMEWORK_COMPAT_RUNNERS } from './framework-compat.ts';
import { SECURITY_ANALYSIS_RUNNERS } from './security-analysis.ts';
import { SQL_DB_RUNNERS } from './sql-db.ts';
import { PERFORMANCE_ANALYSIS_RUNNERS } from './performance-analysis.ts';
import { SERVER_DIAGNOSTICS_RUNNERS } from './server-diagnostics.ts';
import { FRAMEWORK_MIGRATION_RUNNERS } from './framework-migration.ts';
import { GITHUB_RELEASE_RUNNERS } from './github-release.ts';
import { AUTOMATED_TESTING_RUNNERS } from './automated-testing.ts';
import type { ToolRunResult, ToolRunnerMetadata, ToolRunnerSpec } from './types.ts';

export * from './types.ts';

export const ALL_TOOL_RUNNERS: ToolRunnerSpec[] = [
  ...LUA_DEV_RUNNERS,
  ...MANIFEST_DEPS_RUNNERS,
  ...FRAMEWORK_COMPAT_RUNNERS,
  ...SECURITY_ANALYSIS_RUNNERS,
  ...SQL_DB_RUNNERS,
  ...PERFORMANCE_ANALYSIS_RUNNERS,
  ...SERVER_DIAGNOSTICS_RUNNERS,
  ...FRAMEWORK_MIGRATION_RUNNERS,
  ...GITHUB_RELEASE_RUNNERS,
  ...AUTOMATED_TESTING_RUNNERS,
];

export const TOOL_RUNNER_MAP = new Map<string, ToolRunnerSpec>();
for (const runner of ALL_TOOL_RUNNERS) {
  TOOL_RUNNER_MAP.set(runner.productId.toLowerCase(), runner);
  TOOL_RUNNER_MAP.set(runner.slug.toLowerCase(), runner);
}

export function getToolRunner(idOrSlug: string | null | undefined): ToolRunnerSpec | undefined {
  if (!idOrSlug) return undefined;
  return TOOL_RUNNER_MAP.get(String(idOrSlug).trim().toLowerCase());
}

export function toRunnerMetadata(runner: ToolRunnerSpec): ToolRunnerMetadata {
  return {
    productId: runner.productId,
    slug: runner.slug,
    categoryId: runner.categoryId,
    inputLabel: runner.inputLabel,
    inputLabelAr: runner.inputLabelAr,
    inputPlaceholder: runner.inputPlaceholder,
    secondaryInputLabel: runner.secondaryInputLabel,
    secondaryInputLabelAr: runner.secondaryInputLabelAr,
    secondaryPlaceholder: runner.secondaryPlaceholder,
    sampleInput: runner.sampleInput,
    sampleSecondaryInput: runner.sampleSecondaryInput,
  };
}

export function getToolRunnerMetadata(idOrSlug: string | null | undefined): ToolRunnerMetadata | undefined {
  const runner = getToolRunner(idOrSlug);
  return runner ? toRunnerMetadata(runner) : undefined;
}

export function listToolRunnerMetadata(): ToolRunnerMetadata[] {
  return ALL_TOOL_RUNNERS.map(toRunnerMetadata);
}

export function runDeveloperTool(params: {
  productId?: string;
  slug?: string;
  input: string;
  secondaryInput?: string;
}): ToolRunResult {
  const runner = getToolRunner(params.productId || params.slug);
  if (!runner) {
    throw new Error(`Developer tool runner not found for "${params.productId || params.slug || ''}".`);
  }
  const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const safeInput = typeof params.input === 'string' ? params.input : '';
  const safeSecondary = typeof params.secondaryInput === 'string' ? params.secondaryInput : undefined;
  const output = runner.run(safeInput, safeSecondary);
  const endedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const executionMs = Math.max(0, Math.round((endedAt - startedAt) * 100) / 100);

  return {
    productId: runner.productId,
    slug: runner.slug,
    ok: true,
    executionMs,
    ...output,
  };
}
