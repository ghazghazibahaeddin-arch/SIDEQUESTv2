/**
 * SIDEQUEST Local FXServer Test Agent (Allowlisted Skeleton)
 * Never executes arbitrary shell commands or connects to production hosts.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const ALLOWED_AGENT_JOBS = new Set([
  'validate_manifest',
  'analyze_lua',
  'run_unit_tests',
  'start_fxserver_test',
  'stop_fxserver_test',
  'collect_logs',
  'inspect_database',
  'run_framework_tests',
]);

export function assertSafeAgentRequest(job) {
  if (!job || typeof job !== 'object') {
    throw new Error('Invalid test job payload.');
  }
  if (!ALLOWED_AGENT_JOBS.has(job.type)) {
    throw new Error(`Rejected non-allowlisted job type: ${String(job.type)}`);
  }
  const envName = String(job.environment || '').toLowerCase();
  if (envName === 'production' || envName === 'prod') {
    throw new Error('Refusing to run test agent job against production environment.');
  }
  return true;
}

export function hashResourceDirectory(dirPath) {
  const hash = crypto.createHash('sha256');
  const entries = fs.readdirSync(dirPath, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const full = path.join(dirPath, entry.name);
    hash.update(entry.name);
    hash.update(fs.readFileSync(full));
  }
  return hash.digest('hex');
}

export function redactSecretsFromLog(text) {
  return String(text || '')
    .replace(/https:\/\/(?:ptb\.|canary\.)?discord(?:app)?\.com\/api\/webhooks\/\d+\/[A-Za-z0-9_-]+/gi, '[REDACTED_WEBHOOK]')
    .replace(/\b(?:sk_live_|whsec_|ghp_|AIza)[A-Za-z0-9_-]{10,}\b/g, '[REDACTED_SECRET]');
}
