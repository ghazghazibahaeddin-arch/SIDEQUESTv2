import type { StudioProjectFile, VerificationStatus } from './types.ts';
import { parseFxManifest } from './analyzer.ts';

export interface ReleaseCheckItem {
  id: string;
  label: string;
  passed: boolean;
  detail: string;
}

export interface ReleaseReadinessReport {
  overallStatus: VerificationStatus;
  version: string | null;
  semverValid: boolean;
  checks: ReleaseCheckItem[];
  recommendedTag: string | null;
  checkedAt: string;
}

const SEMVER_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

export function checkReleaseReadiness(files: StudioProjectFile[]): ReleaseReadinessReport {
  const manifest = parseFxManifest(files);
  const paths = new Set(files.map((f) => f.path.toLowerCase()));
  const version = manifest.version || null;
  const semverValid = Boolean(version && SEMVER_RE.test(version));

  const checks: ReleaseCheckItem[] = [
    {
      id: 'fxmanifest',
      label: 'fxmanifest.lua present',
      passed: manifest.found,
      detail: manifest.found ? `Found ${manifest.path}` : 'Missing fxmanifest.lua.',
    },
    {
      id: 'semver',
      label: 'Valid SemVer version',
      passed: semverValid,
      detail: semverValid ? `Version ${version} is valid SemVer.` : `Invalid or missing version: ${version || 'none'}.`,
    },
    {
      id: 'readme',
      label: 'README.md documentation',
      passed: paths.has('readme.md'),
      detail: paths.has('readme.md') ? 'README.md found.' : 'Missing README.md installation guide.',
    },
    {
      id: 'license',
      label: 'Explicit LICENSE file',
      passed: paths.has('license') || paths.has('license.md') || paths.has('license.txt'),
      detail: paths.has('license') || paths.has('license.md')
        ? 'License file present.'
        : 'Add an explicit LICENSE (e.g., MIT) before releasing.',
    },
    {
      id: 'changelog',
      label: 'CHANGELOG.md present',
      passed: paths.has('changelog.md'),
      detail: paths.has('changelog.md') ? 'CHANGELOG.md found.' : 'Add CHANGELOG.md documenting release notes.',
    },
    {
      id: 'lua54',
      label: "lua54 'yes' enabled",
      passed: manifest.lua54?.toLowerCase() === 'yes',
      detail: manifest.lua54?.toLowerCase() === 'yes' ? 'Lua 5.4 runtime enabled.' : "Recommend setting lua54 'yes'.",
    },
  ];

  const failedCritical = checks.filter((c) => !c.passed).length;
  return {
    overallStatus: failedCritical === 0 ? 'PASS' : failedCritical <= 2 ? 'NEEDS REVIEW' : 'FAIL',
    version,
    semverValid,
    checks,
    recommendedTag: semverValid ? `v${version}` : null,
    checkedAt: new Date().toISOString(),
  };
}
