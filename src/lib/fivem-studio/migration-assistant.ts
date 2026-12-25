import type {
  FiveMFramework,
  MigrationMapping,
  MigrationPlanReport,
  StudioProjectFile,
} from './types.ts';
import { detectFrameworks, parseFxManifest } from './analyzer.ts';

interface ConversionRule {
  from: FiveMFramework[];
  to: FiveMFramework;
  pattern: RegExp;
  fromLabel: string;
  toLabel: string;
  confidence: MigrationMapping['confidence'];
  note: string;
}

const CONVERSION_RULES: ConversionRule[] = [
  {
    from: ['QBCore'],
    to: 'Qbox',
    pattern: /local\s+QBCore\s*=\s*exports\['qb-core'\]:GetCoreObject\(\)/,
    fromLabel: "exports['qb-core']:GetCoreObject()",
    toLabel: '-- Use exports.qbx_core:* directly (no monolithic GetCoreObject)',
    confidence: 'high',
    note: 'Qbox recommends calling exports.qbx_core methods directly.',
  },
  {
    from: ['QBCore'],
    to: 'Qbox',
    pattern: /QBCore\.Functions\.GetPlayer\(([^)]+)\)/,
    fromLabel: 'QBCore.Functions.GetPlayer(src)',
    toLabel: 'exports.qbx_core:GetPlayer(src)',
    confidence: 'high',
    note: 'Verify player metadata/job field access for Qbox parity.',
  },
  {
    from: ['QBCore'],
    to: 'ESX',
    pattern: /QBCore\.Functions\.GetPlayer\(([^)]+)\)/,
    fromLabel: 'QBCore.Functions.GetPlayer(src)',
    toLabel: 'ESX.GetPlayerFromId(src)',
    confidence: 'high',
    note: 'ESX returns xPlayer with .identifier, .job, and .getAccount().',
  },
  {
    from: ['ESX'],
    to: 'QBCore',
    pattern: /ESX\.GetPlayerFromId\(([^)]+)\)/,
    fromLabel: 'ESX.GetPlayerFromId(src)',
    toLabel: 'QBCore.Functions.GetPlayer(src)',
    confidence: 'high',
    note: 'Map xPlayer.identifier -> Player.PlayerData.citizenid carefully.',
  },
  {
    from: ['ESX'],
    to: 'Qbox',
    pattern: /ESX\.GetPlayerFromId\(([^)]+)\)/,
    fromLabel: 'ESX.GetPlayerFromId(src)',
    toLabel: 'exports.qbx_core:GetPlayer(src)',
    confidence: 'high',
    note: 'Map ESX accounts/jobs to Qbox player schema.',
  },
  {
    from: ['QBCore', 'Qbox'],
    to: 'ESX',
    pattern: /Player\.Functions\.AddMoney\([^)]+\)/,
    fromLabel: 'Player.Functions.AddMoney(account, amount, reason)',
    toLabel: 'xPlayer.addAccountMoney(account, amount)',
    confidence: 'medium',
    note: 'Account name mapping required (e.g. cash -> money). Verify reason logging separately.',
  },
  {
    from: ['ESX'],
    to: 'QBCore',
    pattern: /xPlayer\.addAccountMoney\([^)]+\)/,
    fromLabel: 'xPlayer.addAccountMoney(account, amount)',
    toLabel: 'Player.Functions.AddMoney(account, amount, reason)',
    confidence: 'medium',
    note: 'Map ESX "money" to QBCore "cash" and enforce server-side validation.',
  },
  {
    from: ['QBCore', 'ESX'],
    to: 'Qbox',
    pattern: /lib\.callback|CreateCallback|RegisterServerCallback/,
    fromLabel: 'Legacy framework callback',
    toLabel: 'lib.callback.register / lib.callback.await (ox_lib)',
    confidence: 'manual',
    note: 'Audit return values and error paths when moving to ox_lib callbacks.',
  },
  {
    from: ['QBCore', 'Qbox', 'ESX'],
    to: 'Standalone',
    pattern: /(?:QBCore\.Functions|exports\.qbx_core|ESX\.GetPlayerFromId|es_extended|qb-core)/,
    fromLabel: 'Framework-coupled call',
    toLabel: 'Adapter interface (Bridge.GetIdentifier / Bridge.HasPermission / Bridge.Notify)',
    confidence: 'manual',
    note: 'Isolate framework-dependent logic behind a thin adapter layer so core logic runs standalone.',
  },
];

export function planFrameworkMigration(
  files: StudioProjectFile[],
  targetFramework: FiveMFramework
): MigrationPlanReport {
  const manifest = parseFxManifest(files);
  const detected = detectFrameworks(files, manifest);
  const sourceFramework = detected.primaryFramework;

  const mappings: MigrationMapping[] = [];
  const diffLines: string[] = [];

  for (const file of files) {
    if (!file.path.toLowerCase().endsWith('.lua')) continue;
    const lines = file.content.split(/\r?\n/);
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      if (line.trim().startsWith('--')) continue;
      for (const rule of CONVERSION_RULES) {
        if (rule.to !== targetFramework) continue;
        if (!rule.from.includes(sourceFramework) && sourceFramework !== 'Unknown') continue;
        if (rule.pattern.test(line)) {
          mappings.push({
            file: file.path,
            line: i + 1,
            fromPattern: rule.fromLabel,
            toPattern: rule.toLabel,
            confidence: rule.confidence,
            note: rule.note,
          });
          diffLines.push(`--- a/${file.path}:${i + 1}`);
          diffLines.push(`+++ b/${file.path}:${i + 1}`);
          diffLines.push(`- ${line.trim()}`);
          diffLines.push(`+ -- TODO [${rule.confidence}]: ${rule.toLabel}`);
        }
      }
    }
  }

  const dependenciesToAdd: string[] = [];
  const dependenciesToRemove: string[] = [];

  if (targetFramework === 'Qbox') {
    if (!manifest.dependencies.includes('qbx_core')) dependenciesToAdd.push('qbx_core');
    if (manifest.dependencies.includes('qb-core')) dependenciesToRemove.push('qb-core');
    if (manifest.dependencies.includes('es_extended')) dependenciesToRemove.push('es_extended');
  } else if (targetFramework === 'QBCore') {
    if (!manifest.dependencies.includes('qb-core')) dependenciesToAdd.push('qb-core');
    if (manifest.dependencies.includes('es_extended')) dependenciesToRemove.push('es_extended');
    if (manifest.dependencies.includes('qbx_core')) dependenciesToRemove.push('qbx_core');
  } else if (targetFramework === 'ESX') {
    if (!manifest.dependencies.includes('es_extended')) dependenciesToAdd.push('es_extended');
    if (manifest.dependencies.includes('qb-core')) dependenciesToRemove.push('qb-core');
    if (manifest.dependencies.includes('qbx_core')) dependenciesToRemove.push('qbx_core');
  } else if (targetFramework === 'Standalone') {
    for (const d of ['qb-core', 'qbx_core', 'es_extended']) {
      if (manifest.dependencies.includes(d)) dependenciesToRemove.push(d);
    }
  }

  const manualReviewChecklist = [
    `Verify identifier mapping between ${sourceFramework} and ${targetFramework} (license vs citizenid vs identifier).`,
    'Review SQL table schemas and column names (players vs users, inventory storage format).',
    'Verify job/gang/grade permission checks and ACE fallback rules.',
    'Review client/server callback signatures and error handling.',
    'Review inventory item names, weights, metadata, and notification exports.',
    'Run full staging FXServer boot and in-game regression test before switching production.',
  ];

  return {
    sourceFramework,
    targetFramework,
    readiness:
      sourceFramework === targetFramework
        ? 'PASS'
        : mappings.some((m) => m.confidence === 'manual')
        ? 'NEEDS REVIEW'
        : mappings.length > 0
        ? 'NEEDS REVIEW'
        : 'NEEDS REVIEW',
    mappings: mappings.slice(0, 120),
    manualReviewChecklist,
    dependenciesToAdd,
    dependenciesToRemove,
    diffPreview:
      diffLines.length > 0
        ? diffLines.slice(0, 120).join('\n')
        : `-- No automatic ${sourceFramework} -> ${targetFramework} call patterns detected. Manual review required.`,
    generatedAt: new Date().toISOString(),
  };
}
