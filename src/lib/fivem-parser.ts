export interface ParsedFivemLog {
  resourceName: string | null;
  filePath: string | null;
  lineNumber: number | null;
  errorSignature: string;
  suggestedCategory: string;
  suggestedPriority: 'low' | 'medium' | 'high' | 'critical';
  frameworkHint: string | null;
  cleanSummary: string;
}

export function parseFivemConsoleError(rawLog: string): ParsedFivemLog {
  const input = String(rawLog || '').trim();
  if (!input) {
    return {
      resourceName: null,
      filePath: null,
      lineNumber: null,
      errorSignature: '',
      suggestedCategory: 'Script errors',
      suggestedPriority: 'medium',
      frameworkHint: null,
      cleanSummary: '',
    };
  }

  // Common FiveM trace patterns:
  // [script:qb-inventory] SCRIPT ERROR: @qb-inventory/server/main.lua:412: attempt to index a nil value
  // ^1SCRIPT ERROR: @ox_lib/imports/callback/client.lua:89: ...
  // Error resuming coroutine: citizen:/scripting/lua/scheduler.lua:405
  // [ citizen-server-impl] ...
  const scriptTagMatch = input.match(/\[(?:script:)?([a-zA-Z0-9_-]{2,64})\]/);
  const atResourceMatch = input.match(/@([a-zA-Z0-9_-]{2,64})\/([^\s:]+):(\d+)/);
  const genericFileLineMatch = input.match(/([a-zA-Z0-9_./-]+\.(?:lua|js|ts|mjs|tsx)):(\d+)/i);

  const resourceName = atResourceMatch?.[1] || scriptTagMatch?.[1] || null;
  const filePath = atResourceMatch
    ? `${atResourceMatch[1]}/${atResourceMatch[2]}`
    : genericFileLineMatch?.[1] || null;
  const lineNumber = atResourceMatch
    ? Number(atResourceMatch[3])
    : genericFileLineMatch
    ? Number(genericFileLineMatch[2])
    : null;

  // Framework hint detection
  const lower = input.toLowerCase();
  let frameworkHint: string | null = null;
  if (lower.includes('qbx_core') || lower.includes('qbox')) frameworkHint = 'Qbox';
  else if (lower.includes('qb-core') || lower.includes('qbcore')) frameworkHint = 'QBCore';
  else if (lower.includes('es_extended') || lower.includes('esx')) frameworkHint = 'ESX';

  // Category classification
  let suggestedCategory = 'Script errors';
  if (lower.includes('nui') || lower.includes('cef') || lower.includes('uncaught typeerror') || lower.includes('react')) {
    suggestedCategory = 'UI and NUI problems';
  } else if (lower.includes('crash') || lower.includes('timed out') || lower.includes('pool size') || lower.includes('heap')) {
    suggestedCategory = 'Crashes and disconnections';
  } else if (lower.includes('hitch') || lower.includes('ms') && (lower.includes('tick') || lower.includes('resmon'))) {
    suggestedCategory = 'Performance problems';
  } else if (lower.includes('oxmysql') || lower.includes('mysql') || lower.includes('er_no_such_table')) {
    suggestedCategory = 'Resource malfunction';
  } else if (lower.includes('ybn') || lower.includes('ymap') || lower.includes('mlo')) {
    suggestedCategory = 'MLO issues';
  }

  // Priority classification
  let suggestedPriority: 'low' | 'medium' | 'high' | 'critical' = 'medium';
  if (
    lower.includes('crash') ||
    lower.includes('er_no_such_table') ||
    lower.includes('deadlock') ||
    lower.includes('fatal') ||
    lower.includes('server thread hitch')
  ) {
    suggestedPriority = 'critical';
  } else if (lower.includes('script error') || lower.includes('attempt to') || lower.includes('exception')) {
    suggestedPriority = 'high';
  }

  // Extract concise error signature
  const lines = input
    .split(/\r?\n/)
    .map((l) => l.replace(/\^\d/g, '').trim())
    .filter(Boolean);
  const errorLine =
    lines.find((l) => /error|exception|failed|attempt to|nil value|uncaught|hitch|crash/i.test(l)) ||
    lines[0] ||
    '';

  const normalizedSig = errorLine
    .replace(/\s+/g, ' ')
    .replace(/^.*?(SCRIPT ERROR:\s*)/i, '')
    .slice(0, 180);

  const cleanSummary = resourceName
    ? `${resourceName}${lineNumber ? `:${lineNumber}` : ''} — ${normalizedSig}`
    : normalizedSig;

  return {
    resourceName,
    filePath,
    lineNumber,
    errorSignature: normalizedSig,
    suggestedCategory,
    suggestedPriority,
    frameworkHint,
    cleanSummary: cleanSummary.slice(0, 140),
  };
}

export function generateFxManifestAndVersionCheck(params: {
  name: string;
  slug: string;
  version: string;
  description?: string | null;
  dependencies?: string[];
  manifestApiOrigin?: string;
}): { fxmanifest: string; versionCheckLua: string } {
  const safeName = params.name.trim() || 'sidequest_resource';
  const version = params.version.trim() || '1.0.0';
  const deps = (params.dependencies || []).filter(Boolean);
  const origin = (params.manifestApiOrigin || 'https://networkofgta.ai.studio').replace(/\/+$/, '');

  const depLines = deps.map((d) => `  '${d.replace(/'/g, '')}',`).join('\n');
  const usesOxLib = deps.some((d) => d.toLowerCase().includes('ox_lib'));

  const fxmanifest = [
    `fx_version 'cerulean'`,
    `game 'gta5'`,
    `lua54 'yes'`,
    ``,
    `name '${safeName.replace(/'/g, '')}'`,
    `version '${version.replace(/'/g, '')}'`,
    `description '${String(params.description || 'Verified FiveM Resource on SIDEQUEST NETWORK').replace(/'/g, '').slice(0, 120)}'`,
    ``,
    `shared_scripts {`,
    ...(usesOxLib ? [`  '@ox_lib/init.lua',`] : []),
    `  'config.lua',`,
    `}`,
    ``,
    `client_scripts {`,
    `  'client/*.lua',`,
    `}`,
    ``,
    `server_scripts {`,
    `  'server/versioncheck.lua',`,
    `  'server/*.lua',`,
    `}`,
    ...(deps.length > 0
      ? [
          ``,
          `dependencies {`,
          depLines,
          `}`,
        ]
      : []),
  ].join('\n');

  const versionCheckLua = [
    `-- Auto-generated SIDEQUEST NETWORK Version & Update Check (${safeName})`,
    `local RESOURCE_NAME = GetCurrentResourceName()`,
    `local CURRENT_VERSION = GetResourceMetadata(RESOURCE_NAME, 'version', 0) or '${version}'`,
    `local MANIFEST_URL = '${origin}/api/resources?manifest=${encodeURIComponent(params.slug)}'`,
    ``,
    `CreateThread(function()`,
    `  Wait(2500)`,
    `  PerformHttpRequest(MANIFEST_URL, function(statusCode, responseBody)`,
    `    if statusCode ~= 200 or not responseBody then`,
    `      print(('^3[%s] Version check skipped (HTTP %s)^7'):format(RESOURCE_NAME, tostring(statusCode)))`,
    `      return`,
    `    end`,
    `    local ok, payload = pcall(json.decode, responseBody)`,
    `    if not ok or type(payload) ~= 'table' or not payload.latestVersion then return end`,
    `    if payload.latestVersion ~= CURRENT_VERSION then`,
    `      print(('^3[%s] Update available: v%s (running v%s) · channel=%s^7'):format(`,
    `        RESOURCE_NAME, tostring(payload.latestVersion), CURRENT_VERSION, tostring(payload.channel or 'stable')`,
    `      ))`,
    `    else`,
    `      print(('^2[%s] Up to date (v%s)^7'):format(RESOURCE_NAME, CURRENT_VERSION))`,
    `    end`,
    `  end, 'GET', '', { ['Accept'] = 'application/json' })`,
    `end)`,
  ].join('\n');

  return { fxmanifest, versionCheckLua };
}

export function compileKeepAChangelog(params: {
  resourceName: string;
  version: string;
  channel: string;
  fixedIssues: { referenceCode: string; title: string; category: string }[];
  customAdditions?: string[];
  breakingNote?: string;
}): string {
  const dateStr = new Date().toISOString().slice(0, 10);
  const lines: string[] = [`## [${params.version}] - ${dateStr} (${params.channel})`];

  if (params.customAdditions && params.customAdditions.length > 0) {
    lines.push('', '### Added / Changed');
    for (const item of params.customAdditions) {
      if (item.trim()) lines.push(`- ${item.trim()}`);
    }
  }

  if (params.fixedIssues.length > 0) {
    lines.push('', '### Fixed');
    for (const iss of params.fixedIssues) {
      lines.push(`- **${iss.referenceCode}** (${iss.category}): ${iss.title}`);
    }
  }

  if (params.breakingNote && params.breakingNote.trim()) {
    lines.push('', '### Breaking Changes', `- ${params.breakingNote.trim()}`);
  }

  if (lines.length === 1) {
    lines.push('', '### Changed', `- Maintenance and compatibility release for ${params.resourceName}.`);
  }

  return lines.join('\n');
}

export interface ResmonBenchmarkSample {
  id?: number;
  releaseVersion: string;
  framework: string;
  playerCount: number;
  clientIdleMs: string;
  clientActiveMs: string;
  serverTickMs: string;
  sqlQueriesPerMin: number;
  memoryKb: number;
  createdAt?: string;
}

export interface ResmonEvaluation {
  latestIdleMs: number;
  latestActiveMs: number;
  latestServerMs: number;
  idleDeltaPercent: number | null;
  status: 'optimal' | 'warning' | 'regression';
  summary: string;
}

export function evaluateResmonRegression(samples: ResmonBenchmarkSample[]): ResmonEvaluation {
  if (samples.length === 0) {
    return {
      latestIdleMs: 0,
      latestActiveMs: 0,
      latestServerMs: 0,
      idleDeltaPercent: null,
      status: 'optimal',
      summary: 'No resmon benchmark samples recorded yet.',
    };
  }

  const latest = samples[0];
  const prev = samples[1];
  const latestIdle = parseFloat(latest.clientIdleMs) || 0;
  const latestActive = parseFloat(latest.clientActiveMs) || 0;
  const latestServer = parseFloat(latest.serverTickMs) || 0;

  let idleDeltaPercent: number | null = null;
  if (prev) {
    const prevIdle = parseFloat(prev.clientIdleMs) || 0;
    if (prevIdle > 0) {
      idleDeltaPercent = Math.round(((latestIdle - prevIdle) / prevIdle) * 100);
    } else if (latestIdle > 0) {
      idleDeltaPercent = 100;
    } else {
      idleDeltaPercent = 0;
    }
  }

  if (idleDeltaPercent !== null && idleDeltaPercent > 25 && latestIdle > 0.02) {
    return {
      latestIdleMs: latestIdle,
      latestActiveMs: latestActive,
      latestServerMs: latestServer,
      idleDeltaPercent,
      status: 'regression',
      summary: `Idle client resmon increased +${idleDeltaPercent}% vs v${prev?.releaseVersion} (${latestIdle.toFixed(2)}ms).`,
    };
  }

  if (latestIdle > 0.05 || latestActive > 0.25) {
    return {
      latestIdleMs: latestIdle,
      latestActiveMs: latestActive,
      latestServerMs: latestServer,
      idleDeltaPercent,
      status: 'warning',
      summary: `Resmon budget alert: idle=${latestIdle.toFixed(2)}ms, active=${latestActive.toFixed(2)}ms (target idle <= 0.05ms).`,
    };
  }

  return {
    latestIdleMs: latestIdle,
    latestActiveMs: latestActive,
    latestServerMs: latestServer,
    idleDeltaPercent,
    status: 'optimal',
    summary: `Resmon within FiveM target budget (idle ${latestIdle.toFixed(2)}ms / active ${latestActive.toFixed(2)}ms).`,
  };
}

export interface DependencyDriftRow {
  serverId: number;
  serverName: string;
  framework: string;
  declaredVersion: string;
  latestVersion: string;
  outdated: boolean;
}

export function evaluateDependencyDrift(params: {
  resourceName: string;
  latestVersion: string;
  serverResources: { serverId: number; resourceName: string; declaredVersion: string; framework: string }[];
  servers: { id: number; name: string }[];
}): { rows: DependencyDriftRow[]; outdatedCount: number } {
  const srvMap = new Map(params.servers.map((s) => [s.id, s.name]));
  const targetLower = params.resourceName.trim().toLowerCase();
  const rows: DependencyDriftRow[] = params.serverResources
    .filter((sr) => sr.resourceName.trim().toLowerCase() === targetLower)
    .map((sr) => ({
      serverId: sr.serverId,
      serverName: srvMap.get(sr.serverId) || `Server #${sr.serverId}`,
      framework: sr.framework,
      declaredVersion: sr.declaredVersion,
      latestVersion: params.latestVersion,
      outdated: sr.declaredVersion.trim() !== params.latestVersion.trim(),
    }));

  return {
    rows,
    outdatedCount: rows.filter((r) => r.outdated).length,
  };
}

export interface ContributionLedger {
  issuesReported: number;
  fixesVerified: number;
  compatTestsRun: number;
  resmonBenchmarksLogged: number;
  resourcesMaintained: number;
  activeCredentials: number;
  joinedCommunities: number;
  totalVerifiedActions: number;
}

export function computeContributionLedger(params: {
  userId: number;
  issues: { reporterUserId: number | null; isAnonymous?: boolean }[];
  fixVerifications: { verifierUserId?: number | null }[];
  compatibilityTests: { testedByUserId: number }[];
  benchmarks: { testedByUserId: number }[];
  resources: { developerId: number }[];
  credentials: { userId: number; status: string }[];
  communityCount: number;
}): ContributionLedger {
  const issuesReported = params.issues.filter(
    (i) => i.reporterUserId === params.userId && !i.isAnonymous
  ).length;
  const fixesVerified = params.fixVerifications.filter(
    (v) => v.verifierUserId === params.userId
  ).length;
  const compatTestsRun = params.compatibilityTests.filter(
    (t) => t.testedByUserId === params.userId
  ).length;
  const resmonBenchmarksLogged = params.benchmarks.filter(
    (b) => b.testedByUserId === params.userId
  ).length;
  const resourcesMaintained = params.resources.filter(
    (r) => r.developerId === params.userId
  ).length;
  const activeCredentials = params.credentials.filter(
    (c) => c.userId === params.userId && c.status === 'active'
  ).length;

  return {
    issuesReported,
    fixesVerified,
    compatTestsRun,
    resmonBenchmarksLogged,
    resourcesMaintained,
    activeCredentials,
    joinedCommunities: params.communityCount,
    totalVerifiedActions:
      issuesReported + fixesVerified + compatTestsRun + resmonBenchmarksLogged + resourcesMaintained,
  };
}

export interface ParsedCfgResource {
  name: string;
  directive: 'ensure' | 'start';
  orderIndex: number;
  lineNumber: number;
  matchedResourceId: number | null;
  matchedVersion: string | null;
  warning: string | null;
}

export interface ServerCfgAuditWarning {
  severity: 'critical' | 'warning' | 'info';
  code: string;
  message: string;
  lineNumber?: number;
}

export interface ServerCfgAuditResult {
  hostname: string | null;
  maxClients: number | null;
  onesync: string | null;
  gameBuild: string | null;
  resources: ParsedCfgResource[];
  stoppedResources: string[];
  warnings: ServerCfgAuditWarning[];
  secretsRedactedCount: number;
}

const CORE_DEPENDENCY_ORDER: { dep: string; dependents: RegExp; reason: string }[] = [
  {
    dep: 'oxmysql',
    dependents: /^(ox_lib|ox_inventory|ox_core|qb-core|qbx_core|es_extended|qb-|esx_)/i,
    reason: 'Database driver oxmysql should ensure before framework/inventory resources.',
  },
  {
    dep: 'ox_lib',
    dependents: /^(ox_inventory|ox_target|ox_fuel|ox_doorlock|qbx_)/i,
    reason: 'ox_lib provides shared callbacks/UI and must load before dependent scripts.',
  },
  {
    dep: 'qb-core',
    dependents: /^qb-(?!core$)/i,
    reason: 'qb-core must ensure before qb-* modules.',
  },
  {
    dep: 'qbx_core',
    dependents: /^qbx_(?!core$)/i,
    reason: 'qbx_core must ensure before qbx_* modules.',
  },
  {
    dep: 'es_extended',
    dependents: /^esx_/i,
    reason: 'es_extended must ensure before esx_* modules.',
  },
];

export function auditServerCfg(
  rawCfg: string,
  catalogResources: { id: number; name: string; currentVersion: string }[] = []
): ServerCfgAuditResult {
  const lines = String(rawCfg || '').split(/\r?\n/);
  const catalogByLower = new Map(
    catalogResources.map((r) => [r.name.trim().toLowerCase(), r])
  );

  let hostname: string | null = null;
  let maxClients: number | null = null;
  let onesync: string | null = null;
  let gameBuild: string | null = null;
  let secretsRedactedCount = 0;

  const resourcesOut: ParsedCfgResource[] = [];
  const stoppedResources: string[] = [];
  const warnings: ServerCfgAuditWarning[] = [];
  const seenOrder = new Map<string, number>();

  for (let i = 0; i < lines.length; i += 1) {
    const lineNum = i + 1;
    const rawLine = lines[i].trim();
    if (!rawLine || rawLine.startsWith('#') || rawLine.startsWith('//')) continue;

    // Strip inline comments unless inside quotes
    const clean = rawLine.replace(/\s+#.*$/, '').trim();
    if (!clean) continue;

    // Secret leak check (never return the secret value!)
    const secretMatch = clean.match(
      /^(?:setr?s?\s+)?(sv_licenseKey|steam_webApiKey|mysql_connection_string|rcon_password|sq_api_key)\s+(.+)$/i
    );
    if (secretMatch) {
      const val = secretMatch[2].trim().replace(/^["']|["']$/g, '');
      if (val && !/^(YOUR_|CHANGE_ME|REPLACE|xxx|<)/i.test(val) && val.length > 6) {
        secretsRedactedCount += 1;
        warnings.push({
          severity: 'critical',
          code: 'SECRET_EXPOSED_IN_PASTE',
          lineNumber: lineNum,
          message: `Sensitive key "${secretMatch[1]}" detected on line ${lineNum} — redacted and never stored. Rotate keys if pasted publicly.`,
        });
      }
      continue;
    }

    const hostMatch = clean.match(/^sv_hostname\s+["']?(.+?)["']?$/i);
    if (hostMatch) {
      hostname = hostMatch[1].trim().slice(0, 120);
      continue;
    }

    const maxMatch = clean.match(/^sv_maxclients\s+(\d+)/i);
    if (maxMatch) {
      maxClients = Number(maxMatch[1]);
      continue;
    }

    const onesyncMatch = clean.match(/^(?:set\s+)?onesync\s+([A-Za-z0-9_-]+)/i);
    if (onesyncMatch) {
      onesync = onesyncMatch[1].toLowerCase();
      continue;
    }

    const buildMatch = clean.match(/^(?:set\s+)?sv_enforceGameBuild\s+(\d+)/i);
    if (buildMatch) {
      gameBuild = buildMatch[1];
      continue;
    }

    const stopMatch = clean.match(/^stop\s+([A-Za-z0-9_.-]+)/i);
    if (stopMatch) {
      const stoppedName = stopMatch[1];
      stoppedResources.push(stoppedName);
      continue;
    }

    const resMatch = clean.match(/^(ensure|start)\s+([A-Za-z0-9_.-]+)/i);
    if (resMatch) {
      const directive = resMatch[1].toLowerCase() as 'ensure' | 'start';
      const name = resMatch[2];
      const lower = name.toLowerCase();
      let resWarning: string | null = null;

      if (seenOrder.has(lower)) {
        resWarning = `Duplicate ${directive} (first on index #${seenOrder.get(lower)! + 1})`;
        warnings.push({
          severity: 'warning',
          code: 'DUPLICATE_ENSURE',
          lineNumber: lineNum,
          message: `Resource "${name}" is ensured/started multiple times (line ${lineNum}).`,
        });
      } else {
        seenOrder.set(lower, resourcesOut.length);
      }

      // Skip bracketed folder tokens if somehow captured
      if (!name.startsWith('[')) {
        const match = catalogByLower.get(lower) || null;
        resourcesOut.push({
          name,
          directive,
          orderIndex: resourcesOut.length,
          lineNumber: lineNum,
          matchedResourceId: match?.id || null,
          matchedVersion: match?.currentVersion || null,
          warning: resWarning,
        });
      }
    }
  }

  // Load-order validation
  for (const rule of CORE_DEPENDENCY_ORDER) {
    const depIdx = seenOrder.get(rule.dep.toLowerCase());
    if (depIdx === undefined) continue;
    for (const r of resourcesOut) {
      if (rule.dependents.test(r.name) && r.orderIndex < depIdx) {
        const msg = `${r.name} (line ${r.lineNumber}) loads before ${rule.dep}. ${rule.reason}`;
        if (!r.warning) r.warning = msg;
        warnings.push({
          severity: 'critical',
          code: 'LOAD_ORDER_VIOLATION',
          lineNumber: r.lineNumber,
          message: msg,
        });
      }
    }
  }

  // Check if sidequest resource is ensured
  if (resourcesOut.length > 0 && !seenOrder.has('sidequest')) {
    warnings.push({
      severity: 'info',
      code: 'SIDEQUEST_NOT_ENSURED',
      message: 'Resource "sidequest" is not ensured in this config yet. Add "ensure sidequest" after installing sidequest-fivem.zip.',
    });
  }

  if (resourcesOut.length > 0 && onesync && onesync === 'off') {
    warnings.push({
      severity: 'warning',
      code: 'ONESYNC_OFF',
      message: 'OneSync is set to off; modern Qbox/QBCore/ox_* resources require onesync on.',
    });
  }

  return {
    hostname,
    maxClients,
    onesync,
    gameBuild,
    resources: resourcesOut,
    stoppedResources,
    warnings,
    secretsRedactedCount,
  };
}

