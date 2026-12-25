import path from 'node:path';
import type { StudioProjectFile } from '../fivem-studio/types.ts';
import { parseFxManifest } from '../fivem-studio/analyzer.ts';
import type { CodeProtectionReport, FileProtectionEntry } from './types.ts';

function globMatches(pattern: string, candidatePath: string): boolean {
  const normP = pattern.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
  const normC = candidatePath.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
  if (normP === normC) return true;
  if (!normP.includes('*')) return false;
  const rx = '^' + normP.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*\*/g, '.*').replace(/\*/g, '[^/]*') + '$';
  return new RegExp(rx).test(normC);
}

const SECRET_RULES: { rule: string; re: RegExp }[] = [
  { rule: 'WHOP_API_KEY_LITERAL', re: /\bWHOP_API_KEY\s*=\s*['"][^'"]{8,}['"]/i },
  { rule: 'HARDCODED_DISCORD_WEBHOOK', re: /https:\/\/(?:ptb\.|canary\.)?discord(?:app)?\.com\/api\/webhooks\/\d+\/[A-Za-z0-9_-]{20,}/i },
  { rule: 'PRIVATE_KEY_HEADER', re: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/ },
  { rule: 'DB_CONNECTION_STRING', re: /\bpostgres(?:ql)?:\/\/[^/\s]+:[^@\s]+@/i },
  { rule: 'API_KEY_PREFIX', re: /\b(?:sk_live_|whsec_|ghp_[A-Za-z0-9]{20,}|AIza[A-Za-z0-9_-]{30,})/ },
];

/**
 * Classifies every file inside a FiveM resource honestly against official
 * Cfx.re Asset Escrow support boundaries.
 *
 * - Supports: Lua (with lua54 'yes'), YFT, YDD, YDR.
 * - Does NOT support: NUI (HTML/CSS/JS/images/audio), config files in escrow_ignore, SQL, docs.
 * - Never claims obfuscation is encryption or grants a fake "Fully Protected" badge.
 */
export function buildCodeProtectionReport(files: StudioProjectFile[]): CodeProtectionReport {
  const manifest = parseFxManifest(files);
  const lua54Enabled = manifest.lua54?.toLowerCase() === 'yes';

  const entries: FileProtectionEntry[] = [];
  const secretFindings: { file: string; line: number; rule: string }[] = [];

  for (const file of files) {
    const cleanPath = file.path.replace(/\\/g, '/').replace(/^\/+/, '');
    const ext = path.posix.extname(cleanPath).toLowerCase();
    const base = path.posix.basename(cleanPath).toLowerCase();
    const isIgnored = manifest.escrowIgnore.some((pat) => globMatches(pat, cleanPath));

    // Secret scan (applies to every text file)
    const lines = file.content.split(/\r?\n/);
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      if (line.trim().startsWith('--')) continue;
      for (const sr of SECRET_RULES) {
        if (sr.re.test(line)) {
          secretFindings.push({ file: cleanPath, line: i + 1, rule: sr.rule });
        }
      }
    }

    if (isIgnored) {
      entries.push({
        path: cleanPath,
        extension: ext,
        classification: 'escrow_ignored_editable',
        entersAssetEscrow: false,
        reason: 'Listed in escrow_ignore so server owners can customize settings or documentation.',
      });
    } else if (base === 'fxmanifest.lua' || base === '__resource.lua') {
      entries.push({
        path: cleanPath,
        extension: ext,
        classification: 'unencrypted_config_or_data',
        entersAssetEscrow: false,
        reason: 'Manifest file must remain readable by FXServer.',
      });
    } else if (ext === '.lua') {
      entries.push({
        path: cleanPath,
        extension: ext,
        classification: lua54Enabled ? 'escrow_supported_lua' : 'unsupported_runtime',
        entersAssetEscrow: lua54Enabled,
        reason: lua54Enabled
          ? "Lua 5.4 script eligible for Cfx.re Asset Escrow encryption (when uploaded via official Cfx Portal)."
          : "Missing lua54 'yes' in fxmanifest.lua — verify Cfx Asset Escrow compatibility before packaging.",
      });
    } else if (ext === '.yft' || ext === '.ydd' || ext === '.ydr') {
      entries.push({
        path: cleanPath,
        extension: ext,
        classification: 'escrow_supported_model',
        entersAssetEscrow: true,
        reason: `${ext.toUpperCase()} streaming asset format is supported by Cfx.re Asset Escrow.`,
      });
    } else if (['.html', '.htm', '.css', '.js', '.mjs', '.json', '.png', '.jpg', '.jpeg', '.svg', '.webp', '.ogg', '.mp3', '.woff2'].includes(ext)) {
      entries.push({
        path: cleanPath,
        extension: ext,
        classification: 'unencrypted_nui',
        entersAssetEscrow: false,
        reason: 'NUI / browser-executed assets are NOT supported by Cfx.re Asset Escrow and remain unencrypted.',
      });
    } else if (ext === '.md' || ext === '.txt' || base === 'license' || base === 'changelog') {
      entries.push({
        path: cleanPath,
        extension: ext,
        classification: 'unencrypted_docs',
        entersAssetEscrow: false,
        reason: 'Documentation remains unencrypted for installation and support.',
      });
    } else if (ext === '.sql') {
      entries.push({
        path: cleanPath,
        extension: ext,
        classification: 'unencrypted_config_or_data',
        entersAssetEscrow: false,
        reason: 'SQL migration files remain readable so admins can inspect and run schemas safely.',
      });
    } else {
      entries.push({
        path: cleanPath,
        extension: ext,
        classification: 'other_unencrypted',
        entersAssetEscrow: false,
        reason: 'File type is outside standard Cfx.re Asset Escrow encryption list.',
      });
    }
  }

  const escrowEligibleCount = entries.filter((e) => e.entersAssetEscrow).length;
  const ignoredEditableCount = entries.filter((e) => e.classification === 'escrow_ignored_editable').length;
  const nuiUnencryptedCount = entries.filter((e) => e.classification === 'unencrypted_nui').length;
  const unencryptedCount = entries.length - escrowEligibleCount;

  const overallProtectionLevel: CodeProtectionReport['overallProtectionLevel'] =
    secretFindings.length > 0
      ? 'secret_leak_detected'
      : escrowEligibleCount > 0
      ? 'escrow_candidate_partial'
      : 'unencrypted_only';

  const badgeLabel: CodeProtectionReport['badgeLabel'] =
    secretFindings.length > 0
      ? 'Action Required: Secret Found'
      : escrowEligibleCount > 0
      ? 'Escrow Eligible (Partial)'
      : 'Unencrypted / Config Only';

  const notes = [
    'Cfx.re Asset Escrow encryption happens ONLY inside the official Cfx.re Portal — static analysis cannot encrypt files locally.',
    'Obfuscation is NOT encryption and never guarantees unbreakable protection.',
    'NUI/HTML/CSS/JS files are never encrypted by Asset Escrow; place zero secrets in client or NUI code.',
    'No WHOP_API_KEY, database credentials, webhook URLs, or signing secrets may ever be shipped inside resource files.',
  ];

  return {
    overallProtectionLevel,
    badgeLabel,
    neverClaimFullyUnbreakable: true,
    escrowEligibleCount,
    unencryptedCount,
    ignoredEditableCount,
    nuiUnencryptedCount,
    secretFindings,
    files: entries,
    notes,
    legacySupportNote: 'Legacy GTA V (FiveM) uses standard cerulean fxmanifest.lua and Cfx Asset Escrow rules; verify build artifact before distribution.',
    enhancedSupportNote: 'GTA V Enhanced compatibility must be verified separately in official Cfx documentation and live staging builds — never assumed.',
  };
}
