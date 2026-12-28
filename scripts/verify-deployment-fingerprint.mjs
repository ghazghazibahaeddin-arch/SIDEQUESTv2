#!/usr/bin/env node
/**
 * SIDEQUESTv2 — Read-Only Deployment Fingerprint Verifier
 *
 * Compares a live deployment's non-secret version/build fingerprint against the
 * expected build ID or commit SHA. Exits non-zero on stale or mismatched builds.
 * Never publishes or mutates remote systems.
 *
 * Usage:
 *   node scripts/verify-deployment-fingerprint.mjs --url https://networkofgta.ai.studio --expected-build <id> [--expected-sha <sha>] [--json]
 */

import { pathToFileURL } from 'node:url';

export function compareDeploymentFingerprint({ observed, expectedBuildId, expectedCommitSha }) {
  const reasons = [];
  if (!observed || observed.httpStatus !== 200) {
    reasons.push(`Version endpoint returned HTTP ${observed?.httpStatus ?? 0} (missing or stale deployment).`);
  }
  const observedBuildId = observed?.body?.buildId || null;
  const observedVersion = observed?.body?.version || null;
  const observedSha = observed?.body?.commitSha || null;

  if (expectedBuildId) {
    if (!observedBuildId || observedBuildId === 'untagged') {
      reasons.push(`Expected buildId "${expectedBuildId}", observed "${observedBuildId ?? 'missing'}".`);
    } else if (observedBuildId !== expectedBuildId) {
      reasons.push(`Stale/mismatched buildId: expected "${expectedBuildId}", observed "${observedBuildId}".`);
    }
  }
  if (expectedCommitSha) {
    if (!observedSha || observedSha === 'unknown') {
      // Allow matching sha-<prefix> buildId when full commitSha is redacted.
      const prefix = expectedCommitSha.slice(0, 12);
      if (observedBuildId !== `sha-${prefix}`) {
        reasons.push(`Expected commitSha "${expectedCommitSha}" (or buildId "sha-${prefix}"), observed commitSha="${observedSha ?? 'redacted'}" buildId="${observedBuildId ?? 'missing'}".`);
      }
    } else if (!observedSha.startsWith(expectedCommitSha) && !expectedCommitSha.startsWith(observedSha)) {
      reasons.push(`Mismatched commitSha: expected "${expectedCommitSha}", observed "${observedSha}".`);
    }
  }
  if (observed?.htmlBuildMarker && expectedBuildId && observed.htmlBuildMarker === 'oS27_mqugPCIlJAqpjETM' && expectedBuildId !== 'oS27_mqugPCIlJAqpjETM') {
    reasons.push('Observed known legacy build marker oS27_mqugPCIlJAqpjETM.');
  }

  return {
    ok: reasons.length === 0,
    status: reasons.length === 0 ? 'DEPLOYMENT_FINGERPRINT_MATCH' : 'STALE_OR_MISMATCHED_DEPLOYMENT',
    observedBuildId,
    observedVersion,
    observedSha,
    htmlBuildMarker: observed?.htmlBuildMarker || null,
    reasons,
  };
}

function parseArgs(argv) {
  const opts = { url: null, expectedBuildId: null, expectedCommitSha: null, json: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--url') opts.url = argv[++i];
    else if (a === '--expected-build') opts.expectedBuildId = argv[++i];
    else if (a === '--expected-sha') opts.expectedCommitSha = argv[++i];
    else if (a === '--json') opts.json = true;
  }
  return opts;
}

async function fetchObserved(baseUrl) {
  const cleanBase = baseUrl.replace(/\/+$/, '');
  const versionUrl = `${cleanBase}/api/version`;
  let httpStatus = 0;
  let body = null;
  try {
    const res = await fetch(versionUrl, { headers: { Accept: 'application/json' }, redirect: 'manual' });
    httpStatus = res.status;
    body = await res.json().catch(() => null);
  } catch (err) {
    return { httpStatus: 0, body: null, error: err instanceof Error ? err.message : 'fetch failed', htmlBuildMarker: null };
  }

  let htmlBuildMarker = null;
  try {
    const home = await fetch(`${cleanBase}/`, { headers: { Accept: 'text/html' }, redirect: 'manual' });
    const html = await home.text();
    const m =
      html.match(/\/_next\/static\/([A-Za-z0-9_-]{8,40})\/_(?:build|ssg)Manifest\.js/) ||
      html.match(/"b":"([A-Za-z0-9_-]{8,40})"/) ||
      html.match(/\\"b\\":\\"([A-Za-z0-9_-]{8,40})\\"/);
    if (m) htmlBuildMarker = m[1];
  } catch {
    htmlBuildMarker = null;
  }

  return { httpStatus, body, htmlBuildMarker };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (!opts.url) {
    console.error('Usage: node scripts/verify-deployment-fingerprint.mjs --url <https://...> [--expected-build <id>] [--expected-sha <sha>] [--json]');
    process.exit(2);
  }
  const observed = await fetchObserved(opts.url);
  const verdict = compareDeploymentFingerprint({
    observed,
    expectedBuildId: opts.expectedBuildId,
    expectedCommitSha: opts.expectedCommitSha,
  });
  if (opts.json) {
    console.log(JSON.stringify({ url: opts.url, ...verdict }, null, 2));
  } else {
    console.log(`[deployment-fingerprint] ${verdict.status} url=${opts.url} buildId=${verdict.observedBuildId ?? 'none'} version=${verdict.observedVersion ?? 'none'} htmlMarker=${verdict.htmlBuildMarker ?? 'none'}`);
    for (const r of verdict.reasons) console.error(`  - ${r}`);
  }
  process.exit(verdict.ok ? 0 : 1);
}

const isCli =
  typeof process.argv[1] === 'string' &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (isCli) {
  main().catch((err) => {
    console.error(`[deployment-fingerprint] ERROR: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(2);
  });
}
