/**
 * Non-secret build fingerprint metadata for comparing workspace, GitHub commit,
 * and live deployed revisions without exposing environment secrets.
 */

export interface BuildFingerprint {
  service: string;
  version: string;
  buildId: string;
  commitSha: string;
  branch: string;
  buildTime: string;
  source: 'env' | 'runtime_fallback';
}

function cleanEnvValue(value: string | undefined, maxLen = 64): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  // Guard against accidentally exposing URLs, tokens, or multi-word secrets.
  if (trimmed.includes('://') || /\s/.test(trimmed)) return null;
  return trimmed.slice(0, maxLen);
}

export function getBuildFingerprint(): BuildFingerprint {
  const version = cleanEnvValue(process.env.NEXT_PUBLIC_APP_VERSION || process.env.npm_package_version, 32) || '0.1.0';
  const commitSha =
    cleanEnvValue(
      process.env.APP_COMMIT_SHA ||
        process.env.GIT_COMMIT_SHA ||
        process.env.GITHUB_SHA ||
        process.env.VERCEL_GIT_COMMIT_SHA,
      40
    ) || 'unknown';
  const buildId =
    cleanEnvValue(
      process.env.APP_BUILD_ID || process.env.K_REVISION || process.env.GITHUB_RUN_ID,
      64
    ) || (commitSha !== 'unknown' ? `sha-${commitSha.slice(0, 12)}` : 'untagged');
  const branch =
    cleanEnvValue(
      process.env.APP_GIT_BRANCH || process.env.GITHUB_REF_NAME || process.env.VERCEL_GIT_COMMIT_REF,
      64
    ) || 'unknown';
  const buildTime = cleanEnvValue(process.env.APP_BUILD_TIME, 40) || 'unknown';

  const fromEnv = commitSha !== 'unknown' || buildId !== 'untagged' || buildTime !== 'unknown';

  return {
    service: 'sidequest-network',
    version,
    buildId,
    commitSha,
    branch,
    buildTime,
    source: fromEnv ? 'env' : 'runtime_fallback',
  };
}

export function getPublicBuildFingerprint(): Pick<BuildFingerprint, 'service' | 'version' | 'buildId'> {
  const fp = getBuildFingerprint();
  return {
    service: fp.service,
    version: fp.version,
    buildId: fp.buildId,
  };
}
