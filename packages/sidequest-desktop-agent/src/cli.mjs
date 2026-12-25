#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { verifyLicenseWithBackend } from './license-client.mjs';

const args = process.argv.slice(2);
const cmd = args[0] || '--help';

function detectFxServerBinary(hintDir) {
  const candidates = [
    hintDir,
    'C:\\FXServer\\FXServer.exe',
    'C:\\FiveM\\server\\FXServer.exe',
    '/opt/fxserver/run.sh',
  ].filter(Boolean);
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return null;
}

function scanDirectory(targetDir) {
  const abs = path.resolve(targetDir);
  if (!fs.existsSync(abs)) {
    throw new Error(`Directory not found: ${abs}`);
  }
  const files = [];
  for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    if (!/\.(lua|md|sql|json|html|css|js)$/i.test(entry.name) && entry.name.toUpperCase() !== 'LICENSE') continue;
    const content = fs.readFileSync(path.join(abs, entry.name), 'utf8');
    files.push({ path: entry.name, content });
  }
  const hasManifest = files.some((f) => f.path.toLowerCase() === 'fxmanifest.lua');
  const waitZeroHits = [];
  const riskHits = [];

  for (const f of files) {
    if (!f.path.toLowerCase().endsWith('.lua')) continue;
    f.content.split(/\r?\n/).forEach((line, idx) => {
      if (line.trim().startsWith('--')) return;
      if (/\b(?:Citizen\.)?Wait\s*\(\s*0\s*\)/.test(line)) {
        waitZeroHits.push({ file: f.path, line: idx + 1 });
      }
      if (/\b(?:loadstring|os\.execute|io\.popen)\s*\(/.test(line)) {
        riskHits.push({ file: f.path, line: idx + 1, rule: 'DANGEROUS_EXEC' });
      }
    });
  }

  return {
    scannedDir: abs,
    filesCount: files.length,
    hasManifest,
    waitZeroHits,
    riskHits,
    fxServerDetected: detectFxServerBinary(process.env.FXSERVER_BIN || ''),
    note: 'Read-only local scan. Never modifies FXServer files and never loads remote code into resources.',
  };
}

async function main() {
  if (cmd === '--help' || cmd === '-h') {
    console.log([
      'SIDEQUEST Desktop Agent v1.0.0-alpha.1 (Windows-first)',
      'Commands:',
      '  scan <dir>                      Read-only local manifest, Lua performance, and security scan',
      '  detect-fxserver [path]          Detect local FXServer binary',
      '  verify-license <url> <id> <key> Verify Developer Product license via SIDEQUEST backend',
    ].join('\n'));
    return;
  }

  if (cmd === 'scan') {
    const dir = args[1] || '.';
    console.log(JSON.stringify(scanDirectory(dir), null, 2));
    return;
  }

  if (cmd === 'detect-fxserver') {
    const found = detectFxServerBinary(args[1] || process.env.FXSERVER_BIN || '');
    console.log(JSON.stringify({ fxServerFound: Boolean(found), path: found }, null, 2));
    return;
  }

  if (cmd === 'verify-license') {
    const [, backendUrl, productId, licenseKey] = args;
    if (!backendUrl || !productId || !licenseKey) {
      console.error('Usage: verify-license <backendUrl> <productId> <licenseKey>');
      process.exitCode = 1;
      return;
    }
    const result = await verifyLicenseWithBackend({ backendUrl, productId, licenseKey });
    console.log(JSON.stringify(result, null, 2));
    if (!result.valid) process.exitCode = 1;
    return;
  }

  console.error(`Unknown command: ${cmd}`);
  process.exitCode = 1;
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});
