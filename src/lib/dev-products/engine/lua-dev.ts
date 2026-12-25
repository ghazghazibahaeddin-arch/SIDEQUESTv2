import {
  buildResult,
  splitLines,
  stripLuaComments,
  uniqueStrings,
  type ToolFinding,
  type ToolRunnerSpec,
} from './types.ts';

const LUA_KEYWORDS = new Set([
  'and', 'break', 'do', 'else', 'elseif', 'end', 'false', 'for', 'function',
  'goto', 'if', 'in', 'local', 'nil', 'not', 'or', 'repeat', 'return',
  'then', 'true', 'until', 'while', 'self',
]);

const KNOWN_GLOBALS = new Set([
  'Config', 'Lang', 'Locale', 'QBCore', 'ESX', 'exports', 'lib', 'MySQL',
  'CreateThread', 'Citizen', 'RegisterNetEvent', 'AddEventHandler', 'TriggerEvent',
  'TriggerClientEvent', 'TriggerServerEvent', 'RegisterCommand', 'RegisterNUICallback',
  'SendNUIMessage', 'PerformHttpRequest', 'GetConvar', 'GetConvarInt', 'GetResourceState',
  'GetCurrentResourceName', 'GetPlayerPed', 'GetPlayerIdentifiers', 'GetEntityCoords',
  'SetEntityCoords', 'Wait', 'print', 'pairs', 'ipairs', 'next', 'type', 'tostring',
  'tonumber', 'string', 'table', 'math', 'os', 'io', 'json', 'pcall', 'xpcall',
  'error', 'assert', 'select', 'unpack', 'rawget', 'rawset', 'setmetatable', 'getmetatable',
  'vector2', 'vector3', 'vector4', 'quat', 'source', 'GlobalState', 'LocalPlayer',
  'Player', 'Entity', 'vec2', 'vec3', 'vec4', 'cache', 'require', 'load', 'loadstring',
]);

const SAMPLE_LUA = `local resourceName = GetCurrentResourceName()
Config = Config or {}
Config.Debug = true
Config.MaxDistance = 5.0
Config.RewardAmount = 250

local function formatLabel(name, amount)
    if not name or amount <= 0 then
        return "invalid"
    elseif amount > 10000 then
        return name .. " (capped)"
    end
    return string.format("%s: $%d", name, amount)
end

local function unusedHelper(val)
    return val * 2
end

accidentalGlobal = "should be local"
tempCount = 0

RegisterNetEvent('my_job:server:payout', function(amount)
    local src = source
    local list = { table.unpack({1, 2, 3}) }
    if Config.Debug then
        print(formatLabel("Player", amount or Config.RewardAmount))
    end
    local fuel = GetConvar("my_job_fuel_mode", "ox")
    local maxJobs = GetConvarInt("my_job_max_jobs", 3)
    tempCount = tempCount + 1
    if tempCount > maxJobs and fuel == "ox" then
        TriggerClientEvent('my_job:client:notify', src, 'Limit reached')
    end
end)

exports('GetMaxDistance', function()
    return Config.MaxDistance
end)`;

function runLuaHygiene(input: string) {
  const lines = splitLines(input);
  const findings: ToolFinding[] = [];
  const locals = new Set<string>();
  let globalAssigns = 0;
  let deprecatedHits = 0;
  let blockDepth = 0;

  lines.forEach((raw, idx) => {
    const lineNo = idx + 1;
    const line = stripLuaComments(raw).trim();
    if (!line) return;

    const localMatch = line.match(/^local\s+(?:function\s+)?([A-Za-z_]\w*)/);
    if (localMatch) locals.add(localMatch[1]);

    const assignMatch = line.match(/^([A-Za-z_]\w*)\s*=\s*(?!=)/);
    if (assignMatch) {
      const name = assignMatch[1];
      if (!locals.has(name) && !KNOWN_GLOBALS.has(name) && !LUA_KEYWORDS.has(name)) {
        globalAssigns++;
        findings.push({
          id: `LUA-GLB-${lineNo}`,
          severity: 'medium',
          line: lineNo,
          rule: 'implicit-global',
          title: `Implicit global assignment: ${name}`,
          message: `Variable "${name}" is assigned without a local declaration, polluting the shared Lua chunk environment.`,
          fix: `Prefix with "local ${name} = ..." or scope it inside Config / a module table.`,
        });
      }
    }

    if (/\bunpack\s*\(/.test(line) && !/table\.unpack\s*\(/.test(line)) {
      deprecatedHits++;
      findings.push({
        id: `LUA-54-${lineNo}`,
        severity: 'high',
        line: lineNo,
        rule: 'lua54-unpack',
        title: 'Legacy global unpack() call',
        message: 'Lua 5.4 removes global unpack() unless compat layers are present.',
        fix: 'Replace unpack(...) with table.unpack(...).',
      });
    }
    if (/\btable\.getn\s*\(/.test(line) || /\btable\.foreach\s*\(/.test(line)) {
      deprecatedHits++;
      findings.push({
        id: `LUA-54-TBL-${lineNo}`,
        severity: 'high',
        line: lineNo,
        rule: 'lua54-deprecated-table',
        title: 'Removed Lua 5.1 table helper detected',
        message: 'table.getn / table.foreach are removed in Lua 5.4.',
        fix: 'Use #tbl or a numeric/pairs loop instead.',
      });
    }
    if (/\bCitizen\.CreateThread\b/.test(line) || /\bCitizen\.Wait\b/.test(line)) {
      findings.push({
        id: `LUA-MOD-${lineNo}`,
        severity: 'low',
        line: lineNo,
        rule: 'modern-fiveM-alias',
        title: 'Verbose Citizen.* alias used',
        message: 'Modern FXServer Lua 5.4 exposes CreateThread and Wait globally.',
        fix: 'Use CreateThread(...) and Wait(...) for cleaner Lua 5.4 style.',
      });
    }
    if (/\bwhile\s+true\s+do\b/.test(line)) blockDepth++;
    if (/\bfunction\b/.test(line) && !/\bend\b/.test(line)) blockDepth++;
    if (/\bif\b.*\bthen\b/.test(line) && !/\bend\b/.test(line)) blockDepth++;
    if (/\bend\b/.test(line)) blockDepth = Math.max(0, blockDepth - 1);
  });

  if (blockDepth > 0) {
    findings.push({
      id: 'LUA-BLOCK-UNBALANCED',
      severity: 'high',
      rule: 'block-balance',
      title: `Possible unclosed Lua block (depth ${blockDepth})`,
      message: 'Heuristic block scanner detected more opening keywords (function/if/while) than closing "end" statements.',
      fix: 'Inspect the last unclosed function, if, or loop block before deploying.',
    });
  }
  if (findings.length === 0) {
    findings.push({
      id: 'LUA-CLEAN',
      severity: 'pass',
      title: 'Clean Lua 5.4 hygiene',
      message: 'No implicit globals, removed Lua 5.1 helpers, or unbalanced blocks detected.',
    });
  }

  return buildResult(
    `Scanned ${lines.length} Lua lines: ${globalAssigns} implicit globals, ${deprecatedHits} Lua 5.4 compatibility issues.`,
    findings,
    [
      { label: 'Lines', value: lines.length },
      { label: 'Bytes', value: input.length },
      { label: 'Implicit Globals', value: globalAssigns, tone: globalAssigns > 0 ? 'warn' : 'good' },
      { label: 'Lua 5.4 Issues', value: deprecatedHits, tone: deprecatedHits > 0 ? 'bad' : 'good' },
      { label: 'Locals Tracked', value: locals.size },
    ],
    [
      'Enable lua54 "yes" in fxmanifest.lua for faster runtime and integer math.',
      'Prefer local variables at file top and inside functions to reduce table lookups.',
    ]
  );
}

function runDeadCodeFinder(input: string) {
  const lines = splitLines(input);
  const declared: Array<{ name: string; line: number; kind: string }> = [];
  const fullNoComments = lines.map((l) => stripLuaComments(l)).join('\n');

  lines.forEach((raw, idx) => {
    const line = stripLuaComments(raw);
    const fnLocal = line.match(/\blocal\s+function\s+([A-Za-z_]\w*)\s*\(/);
    if (fnLocal) declared.push({ name: fnLocal[1], line: idx + 1, kind: 'local function' });
    const fnAssign = line.match(/\blocal\s+([A-Za-z_]\w*)\s*=\s*function\s*\(/);
    if (fnAssign) declared.push({ name: fnAssign[1], line: idx + 1, kind: 'local fn var' });
    const fnGlobal = line.match(/^\s*function\s+([A-Za-z_]\w*)\s*\(/);
    if (fnGlobal) declared.push({ name: fnGlobal[1], line: idx + 1, kind: 'global function' });
  });

  const findings: ToolFinding[] = [];
  const unused: string[] = [];
  for (const d of declared) {
    const re = new RegExp(`\\b${d.name}\\b`, 'g');
    const occurrences = (fullNoComments.match(re) || []).length;
    if (occurrences <= 1) {
      unused.push(d.name);
      findings.push({
        id: `DEAD-${d.line}-${d.name}`,
        severity: d.kind === 'global function' ? 'low' : 'medium',
        line: d.line,
        rule: 'unused-function',
        title: `Unreferenced ${d.kind}: ${d.name}`,
        message: `"${d.name}" appears only at its declaration site within the provided snippet.`,
        fix: `Remove "${d.name}" if unused, or export/reference it explicitly if called from another file.`,
      });
    }
  }

  const exportNames: string[] = [];
  for (const m of fullNoComments.matchAll(/exports\s*\(\s*['"]([^'"]+)['"]/g)) {
    exportNames.push(m[1]);
  }
  const dupExports = exportNames.filter((n, i) => exportNames.indexOf(n) !== i);
  for (const dep of uniqueStrings(dupExports)) {
    findings.push({
      id: `DUP-EXP-${dep}`,
      severity: 'high',
      rule: 'duplicate-export',
      title: `Duplicate export name: ${dep}`,
      message: `Export "${dep}" is registered more than once; the later definition silently overwrites the first.`,
      fix: 'Rename or consolidate the duplicate export registration.',
    });
  }

  if (findings.length === 0) {
    findings.push({
      id: 'DEAD-PASS',
      severity: 'pass',
      title: 'All declared functions appear referenced',
      message: `Checked ${declared.length} functions and ${exportNames.length} exports with zero dead symbols found.`,
    });
  }

  const patch = unused.length
    ? `-- Suggested dead-code cleanup checklist\n${unused.map((u) => `-- [ ] Verify cross-file callers before removing: ${u}()`).join('\n')}`
    : '-- No dead symbols detected in this snippet.';

  return buildResult(
    `Found ${unused.length} potentially unused functions out of ${declared.length} declarations and ${uniqueStrings(dupExports).length} duplicate exports.`,
    findings,
    [
      { label: 'Functions', value: declared.length },
      { label: 'Potentially Dead', value: unused.length, tone: unused.length > 0 ? 'warn' : 'good' },
      { label: 'Exports', value: exportNames.length },
      { label: 'Dup Exports', value: uniqueStrings(dupExports).length, tone: dupExports.length > 0 ? 'bad' : 'good' },
    ],
    ['Run across both client and server files before deleting global helpers.'],
    { output: patch, label: 'Cleanup Checklist', filename: 'dead-code-cleanup.lua' }
  );
}

function extractLocaleKeys(src: string): Map<string, string> {
  const map = new Map<string, string>();
  const lines = splitLines(src);
  for (const raw of lines) {
    const line = stripLuaComments(raw);
    const bracket = line.match(/\[\s*['"]([^'"]+)['"]\s*\]\s*=\s*['"]([^'"]*)['"]/);
    if (bracket) map.set(bracket[1], bracket[2]);
    else {
      const bare = line.match(/^\s*([A-Za-z_][\w.]*)\s*=\s*['"]([^'"]*)['"]/);
      if (bare) map.set(bare[1], bare[2]);
    }
  }
  return map;
}

function runLocaleDiff(input: string, secondary = '') {
  const primary = extractLocaleKeys(input);
  const target = extractLocaleKeys(secondary || '');
  const findings: ToolFinding[] = [];
  const missingInTarget: string[] = [];
  const extraInTarget: string[] = [];
  const emptyValues: string[] = [];
  const placeholderMismatch: string[] = [];

  for (const [k, v] of primary.entries()) {
    if (!v.trim()) emptyValues.push(k);
    if (secondary.trim() && !target.has(k)) {
      missingInTarget.push(k);
      findings.push({
        id: `LOC-MISS-${k}`,
        severity: 'high',
        rule: 'missing-locale-key',
        title: `Missing key in secondary locale: ${k}`,
        message: `Key "${k}" exists in primary ("${v.slice(0, 60)}") but is missing in secondary locale.`,
        fix: `Add ['${k}'] = '...' to the secondary locale table.`,
      });
    } else if (secondary.trim() && target.has(k)) {
      const pFmt = (v.match(/%[sdifq%]/g) || []).sort().join(',');
      const tFmt = ((target.get(k) || '').match(/%[sdifq%]/g) || []).sort().join(',');
      if (pFmt !== tFmt) {
        placeholderMismatch.push(k);
        findings.push({
          id: `LOC-FMT-${k}`,
          severity: 'high',
          rule: 'format-specifier-mismatch',
          title: `string.format placeholder mismatch: ${k}`,
          message: `Primary uses [${pFmt || 'none'}] while secondary uses [${tFmt || 'none'}]. Runtime formatting may crash.`,
          fix: 'Keep identical %s / %d / %f placeholders in both locales.',
        });
      }
    }
  }

  for (const k of target.keys()) {
    if (!primary.has(k)) {
      extraInTarget.push(k);
      findings.push({
        id: `LOC-EXTRA-${k}`,
        severity: 'medium',
        rule: 'extra-locale-key',
        title: `Orphan key in secondary locale: ${k}`,
        message: `Key "${k}" exists in secondary locale but not in primary.`,
        fix: 'Add it to the primary locale or remove it if obsolete.',
      });
    }
  }

  for (const k of emptyValues) {
    findings.push({
      id: `LOC-EMPTY-${k}`,
      severity: 'low',
      rule: 'empty-locale-value',
      title: `Empty translation value: ${k}`,
      message: `Key "${k}" maps to an empty string.`,
      fix: 'Provide user-facing copy or remove the unused key.',
    });
  }

  if (findings.length === 0) {
    findings.push({
      id: 'LOC-PASS',
      severity: 'pass',
      title: 'Locale parity verified',
      message: `Checked ${primary.size} primary keys against ${target.size} secondary keys with zero mismatches.`,
    });
  }

  const stubLines = missingInTarget.map((k) => `    ['${k}'] = '${(primary.get(k) || '').replace(/'/g, "\\'")}', -- TODO: translate`);
  const patch = stubLines.length
    ? `-- Missing secondary locale keys\nLocales['target'] = {\n${stubLines.join('\n')}\n}`
    : '-- Secondary locale already has 100% key parity.';

  return buildResult(
    `Primary: ${primary.size} keys, Secondary: ${target.size} keys — ${missingInTarget.length} missing, ${extraInTarget.length} extra, ${placeholderMismatch.length} placeholder mismatches.`,
    findings,
    [
      { label: 'Primary Keys', value: primary.size },
      { label: 'Secondary Keys', value: target.size },
      { label: 'Missing', value: missingInTarget.length, tone: missingInTarget.length > 0 ? 'bad' : 'good' },
      { label: 'Placeholder Drift', value: placeholderMismatch.length, tone: placeholderMismatch.length > 0 ? 'bad' : 'good' },
      { label: 'Empty Values', value: emptyValues.length, tone: emptyValues.length > 0 ? 'warn' : 'good' },
    ],
    ['Run format-specifier checks in CI to prevent string.format runtime errors.'],
    { output: patch, label: 'Missing Keys Lua Stub', filename: 'locale-missing-keys.lua' }
  );
}

function runConfigSchemaValidator(input: string) {
  const lines = splitLines(input);
  const findings: ToolFinding[] = [];
  const entries: Array<{ key: string; value: string; inferredType: string; line: number }> = [];

  lines.forEach((raw, idx) => {
    const line = stripLuaComments(raw).trim();
    const m = line.match(/^(?:Config\.)([A-Za-z_][\w.]*)\s*=\s*(.+)$/);
    if (!m) return;
    const key = m[1];
    const value = m[2].replace(/[,;]\s*$/, '').trim();
    let inferredType = 'unknown';
    if (value === 'true' || value === 'false') inferredType = 'boolean';
    else if (/^-?\d+(\.\d+)?$/.test(value)) inferredType = 'number';
    else if (/^['"].*['"]$/.test(value)) inferredType = 'string';
    else if (value.startsWith('{')) inferredType = 'table';
    else if (/^vec(?:tor)?[234]\(/.test(value)) inferredType = 'vector';

    entries.push({ key, value, inferredType, line: idx + 1 });

    if (value === 'nil') {
      findings.push({
        id: `CFG-NIL-${idx + 1}`,
        severity: 'medium',
        line: idx + 1,
        rule: 'config-nil',
        title: `Config.${key} is explicitly nil`,
        message: 'Leaving required configuration keys as nil causes runtime arithmetic or indexing failures.',
        fix: 'Provide a safe default value or document optionality.',
      });
    }
    if (/secret|token|password|webhook|api[_-]?key/i.test(key) && /^['"].{4,}['"]$/.test(value)) {
      findings.push({
        id: `CFG-SEC-${idx + 1}`,
        severity: 'critical',
        line: idx + 1,
        rule: 'config-secret',
        title: `Potential hardcoded secret in Config.${key}`,
        message: 'Secrets placed in shared Config tables are readable by all connected FiveM clients.',
        fix: 'Move secrets to server.cfg convars via GetConvar() in server-only Lua files.',
      });
    }
    if (/^Debug$/i.test(key) && value === 'true') {
      findings.push({
        id: `CFG-DBG-${idx + 1}`,
        severity: 'low',
        line: idx + 1,
        rule: 'config-debug-true',
        title: 'Config.Debug is enabled (true)',
        message: 'Production servers should default Debug mode to false to avoid console spam and info leaks.',
        fix: 'Set Config.Debug = false for release builds.',
      });
    }
    if (/price|cost|reward|amount|distance|timeout|cooldown/i.test(key) && inferredType === 'number' && Number(value) < 0) {
      findings.push({
        id: `CFG-NEG-${idx + 1}`,
        severity: 'high',
        line: idx + 1,
        rule: 'config-negative-number',
        title: `Negative numeric value for Config.${key}`,
        message: `Config.${key} = ${value} is negative and could invert payouts, timers, or checks.`,
        fix: 'Use a non-negative integer or float.',
      });
    }
  });

  if (entries.length === 0) {
    findings.push({
      id: 'CFG-NONE',
      severity: 'info',
      title: 'No Config.* assignments detected',
      message: 'Paste a config.lua snippet with Config.Key = value lines to generate a typed schema.',
    });
  } else if (findings.length === 0) {
    findings.push({
      id: 'CFG-PASS',
      severity: 'pass',
      title: 'Config table looks clean',
      message: `Validated ${entries.length} Config keys with no negative bounds, nil traps, or exposed secrets.`,
    });
  }

  const schemaJson = JSON.stringify(
    {
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      title: 'FiveM Resource Config',
      type: 'object',
      properties: Object.fromEntries(entries.map((e) => [e.key, { type: e.inferredType, default: e.value }])),
    },
    null,
    2
  );

  return buildResult(
    `Parsed ${entries.length} Config keys with ${findings.filter((f) => f.severity !== 'pass').length} advisory findings.`,
    findings,
    [
      { label: 'Config Keys', value: entries.length },
      { label: 'Secrets Flagged', value: findings.filter((f) => f.rule === 'config-secret').length, tone: findings.some((f) => f.rule === 'config-secret') ? 'bad' : 'good' },
      { label: 'Nil Keys', value: findings.filter((f) => f.rule === 'config-nil').length },
      { label: 'Types Inferred', value: uniqueStrings(entries.map((e) => e.inferredType)).length },
    ],
    ['Separate server-only secrets into server.cfg convars instead of shared config.lua.'],
    { output: schemaJson, label: 'Inferred JSON Schema', filename: 'config.schema.json' }
  );
}

function runDocCommentGenerator(input: string) {
  const lines = splitLines(input);
  const fns: Array<{ name: string; params: string[]; scope: string; line: number }> = [];
  const docOut: string[] = [];

  lines.forEach((raw, idx) => {
    const line = stripLuaComments(raw).trim();
    const m = line.match(/^(local\s+)?function\s+([A-Za-z_][\w.:]*)\s*\(([^)]*)\)/);
    if (m) {
      const scope = m[1] ? 'local' : 'global';
      const name = m[2];
      const params = m[3].split(',').map((s) => s.trim()).filter(Boolean);
      fns.push({ name, params, scope, line: idx + 1 });
      docOut.push(`--- ${name} (${scope}, line ${idx + 1})`);
      for (const p of params) {
        const guessedType = /id|src|source|count|amount|price|time|ms|index|dist/i.test(p)
          ? 'number'
          : /flag|enable|is|has|debug/i.test(p)
          ? 'boolean'
          : /list|tbl|data|cfg|opts|items|payload/i.test(p)
          ? 'table'
          : 'string|any';
        docOut.push(`---@param ${p} ${guessedType} # Describe ${p}`);
      }
      docOut.push(`---@return any # Document return value`);
      docOut.push(raw);
      docOut.push('');
    }
  });

  const md = [
    '# API Reference',
    '',
    ...fns.map((f) => `## \`${f.name}(${f.params.join(', ')})\`\n- **Scope:** ${f.scope}\n- **Line:** ${f.line}\n- **Parameters:** ${f.params.length ? f.params.map((p) => `\`${p}\``).join(', ') : 'none'}`),
  ].join('\n\n');

  const findings: ToolFinding[] = fns.length
    ? [
        {
          id: 'DOC-PASS',
          severity: 'pass',
          title: `Generated EmmyDoc annotations for ${fns.length} functions`,
          message: 'All function signatures include inferred @param types compatible with lua-language-server.',
        },
      ]
    : [
        {
          id: 'DOC-NONE',
          severity: 'info',
          title: 'No function declarations detected',
          message: 'Provide Lua code containing function or local function declarations.',
        },
      ];

  return buildResult(
    `Generated EmmyDoc stubs and Markdown API docs for ${fns.length} Lua functions.`,
    findings,
    [
      { label: 'Functions Documented', value: fns.length, tone: fns.length > 0 ? 'good' : 'neutral' },
      { label: 'Params Annotated', value: fns.reduce((a, b) => a + b.params.length, 0) },
      { label: 'Global APIs', value: fns.filter((f) => f.scope === 'global').length },
    ],
    ['Commit EmmyDoc annotations so VS Code LuaLS catches type mismatches before runtime.'],
    { output: `${docOut.join('\n')}\n--[[ MARKDOWN PREVIEW\n${md}\n]]`, label: 'EmmyDoc Annotated Lua + Markdown', filename: 'api-docs.lua' }
  );
}

function runEventContractGen(input: string) {
  const lines = splitLines(input);
  const events: Array<{ name: string; kind: string; args: string[]; line: number }> = [];
  const findings: ToolFinding[] = [];

  lines.forEach((raw, idx) => {
    const line = stripLuaComments(raw);
    const reg = line.match(/(RegisterNetEvent|AddEventHandler)\s*\(\s*['"]([^'"]+)['"](?:\s*,\s*function\s*\(([^)]*)\))?/);
    if (reg) {
      const args = (reg[3] || '').split(',').map((s) => s.trim()).filter(Boolean);
      events.push({ name: reg[2], kind: reg[1], args, line: idx + 1 });
      if (!/^[a-z0-9_]+:(?:server|client):[a-z0-9_]+$/i.test(reg[2]) && !reg[2].startsWith('onResource')) {
        findings.push({
          id: `EVT-NAME-${idx + 1}`,
          severity: 'low',
          line: idx + 1,
          rule: 'event-naming',
          title: `Non-namespaced event: ${reg[2]}`,
          message: 'Using resource:side:action prevents event collisions across scripts.',
          fix: `Rename "${reg[2]}" to "<resource>:server:<action>" or "<resource>:client:<action>".`,
        });
      }
      if (reg[1] === 'RegisterNetEvent' && args.length > 0 && !/type\s*\(|assert\s*\(|tonumber\s*\(/.test(input)) {
        findings.push({
          id: `EVT-VAL-${idx + 1}`,
          severity: 'high',
          line: idx + 1,
          rule: 'event-missing-validation',
          title: `Net event "${reg[2]}" lacks visible payload validation`,
          message: 'Untrusted client arguments should be type-checked and bounded before use.',
          fix: 'Add generated guard checks (type/range/source) at the top of the handler.',
        });
      }
    }
  });

  const guardCode = events
    .map((e) => {
      const checks = e.args.map((a) => `    assert(${a} ~= nil, 'Missing argument: ${a}')`).join('\n');
      return `-- Contract for ${e.name} (${e.kind}, line ${e.line})\nlocal function validate_${e.name.replace(/[^a-zA-Z0-9]/g, '_')}(${e.args.join(', ')})\n${checks || '    -- no arguments expected'}\n    return true\nend`;
    })
    .join('\n\n');

  if (!events.length) {
    findings.push({ id: 'EVT-EMPTY', severity: 'info', title: 'No event handlers found', message: 'Paste RegisterNetEvent or AddEventHandler code to generate contracts.' });
  } else if (!findings.length) {
    findings.push({ id: 'EVT-PASS', severity: 'pass', title: 'Event contracts clean', message: `Analyzed ${events.length} events.` });
  }

  return buildResult(
    `Generated payload contract validators for ${events.length} events.`,
    findings,
    [
      { label: 'Events Found', value: events.length },
      { label: 'Total Args', value: events.reduce((a, b) => a + b.args.length, 0) },
      { label: 'Net Events', value: events.filter((e) => e.kind === 'RegisterNetEvent').length },
    ],
    ['Share generated contracts between server and client so payload shapes never drift.'],
    { output: guardCode || '-- No events discovered', label: 'Generated Lua Contract Guards', filename: 'event-contracts.lua' }
  );
}

function runScaffoldCli(input: string) {
  const resName = (input.trim().split(/[\s,]+/)[0] || 'my_resource').replace(/[^a-zA-Z0-9_-]/g, '_').toLowerCase();
  const mode = /qbox|ox/i.test(input) ? 'qbox_ox' : /esx/i.test(input) ? 'esx' : 'standalone';
  const manifest = `fx_version 'cerulean'\ngame 'gta5'\nlua54 'yes'\n\nname '${resName}'\nauthor 'SIDEQUEST Developer'\nversion '1.0.0'\ndescription 'Production-ready ${mode} scaffold'\n\nshared_scripts {\n    ${mode === 'qbox_ox' ? "'@ox_lib/init.lua',\n    " : ''}'shared/config.lua',\n}\n\nclient_scripts {\n    'client/main.lua',\n}\n\nserver_scripts {\n    ${mode === 'qbox_ox' ? "'@oxmysql/lib/MySQL.lua',\n    " : ''}'server/main.lua',\n}\n`;
  const serverLua = `-- server/main.lua (${resName})\nlocal function isAllowed(src)\n    return src and src > 0\nend\n\nRegisterNetEvent('${resName}:server:action', function(payload)\n    local src = source\n    if not isAllowed(src) or type(payload) ~= 'table' then return end\n    TriggerClientEvent('${resName}:client:result', src, { ok = true })\nend)\n`;
  const clientLua = `-- client/main.lua (${resName})\nRegisterNetEvent('${resName}:client:result', function(data)\n    if Config.Debug then print('[${resName}] result', data and data.ok) end\nend)\n`;
  const configLua = `-- shared/config.lua (${resName})\nConfig = {}\nConfig.Debug = false\n`;
  const bundle = `=== fxmanifest.lua ===\n${manifest}\n=== shared/config.lua ===\n${configLua}\n=== server/main.lua ===\n${serverLua}\n=== client/main.lua ===\n${clientLua}`;

  return buildResult(
    `Generated complete ${mode} boilerplate scaffold for "${resName}" (4 files).`,
    [{ id: 'SCAF-PASS', severity: 'pass', title: 'Scaffold generated cleanly', message: `Includes Lua 5.4 fxmanifest, safe Config, validated server net event, and client listener for "${resName}".` }],
    [
      { label: 'Resource Name', value: resName },
      { label: 'Template', value: mode },
      { label: 'Files Generated', value: 4, tone: 'good' },
    ],
    ['Run the Security Auditor on your resource before shipping.'],
    { output: bundle, label: 'Multi-File Resource Scaffold', filename: `${resName}-scaffold.txt` },
    100
  );
}

function runComplexityHeatmap(input: string) {
  const lines = splitLines(input);
  const fns: Array<{ name: string; line: number; complexity: number; nesting: number }> = [];
  let current: { name: string; line: number; complexity: number; depth: number; maxDepth: number } | null = null;

  lines.forEach((raw, idx) => {
    const line = stripLuaComments(raw);
    const startFn = line.match(/\b(?:local\s+)?function\s*([A-Za-z_][\w.:]*)?\s*\(/);
    if (startFn && !current) {
      current = { name: startFn[1] || `anonymous@${idx + 1}`, line: idx + 1, complexity: 1, depth: 1, maxDepth: 1 };
      return;
    }
    if (current) {
      const branches = (line.match(/\b(if|elseif|for|while|repeat|and|or)\b/g) || []).length;
      current.complexity += branches;
      const opens = (line.match(/\b(if|for|while|repeat|function)\b/g) || []).length;
      const closes = (line.match(/\b(end|until)\b/g) || []).length;
      current.depth += opens - closes;
      if (current.depth > current.maxDepth) current.maxDepth = current.depth;
      if (current.depth <= 0) {
        fns.push({ name: current.name, line: current.line, complexity: current.complexity, nesting: current.maxDepth });
        current = null;
      }
    }
  });
  if (current) {
    const c = current as { name: string; line: number; complexity: number; maxDepth: number };
    fns.push({ name: c.name, line: c.line, complexity: c.complexity, nesting: c.maxDepth });
  }

  const findings: ToolFinding[] = [];
  for (const f of fns) {
    if (f.complexity >= 10) {
      findings.push({
        id: `CX-HIGH-${f.line}`,
        severity: 'high',
        line: f.line,
        rule: 'high-complexity',
        title: `High cyclomatic complexity (${f.complexity}) in ${f.name}`,
        message: `Function exceeds recommended complexity threshold of 10 (max nesting ${f.nesting}).`,
        fix: 'Extract guard clauses and sub-functions to make logic easier to test and maintain.',
      });
    } else if (f.complexity >= 6) {
      findings.push({
        id: `CX-MED-${f.line}`,
        severity: 'medium',
        line: f.line,
        rule: 'moderate-complexity',
        title: `Moderate complexity (${f.complexity}) in ${f.name}`,
        message: `Watch branching density (max nesting ${f.nesting}).`,
        fix: 'Use early returns to flatten nested if/elseif trees.',
      });
    }
  }
  if (!findings.length) {
    findings.push({ id: 'CX-PASS', severity: 'pass', title: 'Low cyclomatic complexity', message: `All ${fns.length} functions are well within maintainability limits.` });
  }
  const maxCx = fns.reduce((m, f) => Math.max(m, f.complexity), 0);
  const avgCx = fns.length ? (fns.reduce((s, f) => s + f.complexity, 0) / fns.length).toFixed(1) : '0';

  return buildResult(
    `Profiled ${fns.length} Lua functions — max complexity ${maxCx}, average ${avgCx}.`,
    findings,
    [
      { label: 'Functions', value: fns.length },
      { label: 'Max Complexity', value: maxCx, tone: maxCx >= 10 ? 'bad' : maxCx >= 6 ? 'warn' : 'good' },
      { label: 'Avg Complexity', value: avgCx },
      { label: 'Total Lines', value: lines.length },
    ],
    ['Keep FiveM handler functions under complexity 8 for clean debugging.']
  );
}

function runFormatPolicy(input: string) {
  const lines = splitLines(input);
  const findings: ToolFinding[] = [];
  let tabs = 0;
  let spaces = 0;
  let trailing = 0;
  let longLines = 0;
  let doubleSemi = 0;

  lines.forEach((raw, idx) => {
    const lineNo = idx + 1;
    if (/^\t+/.test(raw)) tabs++;
    else if (/^ {2,}/.test(raw)) spaces++;
    if (/[ \t]+$/.test(raw)) {
      trailing++;
      if (trailing <= 5) {
        findings.push({ id: `FMT-TRL-${lineNo}`, severity: 'low', line: lineNo, rule: 'trailing-whitespace', title: 'Trailing whitespace', message: 'Remove trailing spaces/tabs for clean diffs.' });
      }
    }
    if (raw.length > 120) {
      longLines++;
      if (longLines <= 5) {
        findings.push({ id: `FMT-LEN-${lineNo}`, severity: 'low', line: lineNo, rule: 'line-length', title: `Line exceeds 120 chars (${raw.length})`, message: 'Long lines hurt code review readability.' });
      }
    }
    if (/;;\s*$/.test(stripLuaComments(raw))) doubleSemi++;
  });

  if (tabs > 0 && spaces > 0) {
    findings.push({
      id: 'FMT-MIX-INDENT',
      severity: 'medium',
      rule: 'mixed-indentation',
      title: `Mixed tabs (${tabs}) and spaces (${spaces})`,
      message: 'Mixing indentation styles causes inconsistent diffs across editors.',
      fix: 'Standardize on 4 spaces or tabs via StyLua.',
    });
  }
  if (!findings.length) {
    findings.push({ id: 'FMT-PASS', severity: 'pass', title: 'Style policy passed', message: 'Consistent indentation, line lengths, and clean whitespace.' });
  }

  const stylua = `column_width = 120\nline_endings = "Unix"\nindent_type = "${tabs > spaces ? 'Tabs' : 'Spaces'}"\nindent_width = 4\nquote_style = "AutoPreferSingle"\n`;

  return buildResult(
    `Style audit: ${tabs} tab lines, ${spaces} space lines, ${trailing} trailing-ws lines, ${longLines} lines >120 chars.`,
    findings,
    [
      { label: 'Tab Lines', value: tabs },
      { label: 'Space Lines', value: spaces },
      { label: 'Trailing WS', value: trailing, tone: trailing > 0 ? 'warn' : 'good' },
      { label: 'Long Lines', value: longLines, tone: longLines > 0 ? 'warn' : 'good' },
      { label: 'Double ;;', value: doubleSemi },
    ],
    ['Commit the generated stylua.toml so every teammate formats identically.'],
    { output: stylua, label: 'Generated stylua.toml', filename: 'stylua.toml' }
  );
}

function runConvarWrapperGen(input: string) {
  const convars: Array<{ fn: string; name: string; defaultVal: string; type: string }> = [];
  const seen = new Set<string>();

  for (const m of input.matchAll(/\b(GetConvarInt|GetConvar)\s*\(\s*['"]([^'"]+)['"]\s*(?:,\s*([^)]+))?\)/g)) {
    const name = m[2];
    if (seen.has(name)) continue;
    seen.add(name);
    const isInt = m[1] === 'GetConvarInt';
    const def = (m[3] || (isInt ? '0' : "''")).trim();
    const isBool = !isInt && (def === "'true'" || def === '"true"' || def === "'false'" || def === '"false"');
    convars.push({ fn: m[1], name, defaultVal: def, type: isInt ? 'number' : isBool ? 'boolean' : 'string' });
  }

  const generated = [
    '-- Generated typed convar accessor module (server-only)',
    'local Convars = {}',
    '',
    ...convars.map((c) => {
      const key = c.name.replace(/[^a-zA-Z0-9_]/g, '_');
      if (c.type === 'number') {
        return `---@return number\nfunction Convars.get_${key}()\n    return GetConvarInt('${c.name}', ${c.defaultVal})\nend`;
      }
      if (c.type === 'boolean') {
        return `---@return boolean\nfunction Convars.get_${key}()\n    local v = GetConvar('${c.name}', ${c.defaultVal})\n    return v == 'true' or v == '1'\nend`;
      }
      return `---@return string\nfunction Convars.get_${key}()\n    return GetConvar('${c.name}', ${c.defaultVal})\nend`;
    }),
    '',
    'return Convars',
  ].join('\n');

  const findings: ToolFinding[] = convars.length
    ? [{ id: 'CV-PASS', severity: 'pass', title: `Generated ${convars.length} typed convar getters`, message: 'Centralizes defaults and prevents string/number comparison bugs.' }]
    : [{ id: 'CV-NONE', severity: 'info', title: 'No GetConvar calls found', message: 'Paste Lua code containing GetConvar(...) or GetConvarInt(...).' }];

  return buildResult(
    `Discovered ${convars.length} unique convars and generated typed Lua accessors.`,
    findings,
    [
      { label: 'Unique Convars', value: convars.length, tone: convars.length > 0 ? 'good' : 'neutral' },
      { label: 'Integers', value: convars.filter((c) => c.type === 'number').length },
      { label: 'Booleans', value: convars.filter((c) => c.type === 'boolean').length },
      { label: 'Strings', value: convars.filter((c) => c.type === 'string').length },
    ],
    ['Add matching setr/set entries to your server.cfg documentation.'],
    { output: generated, label: 'Typed Convars Module', filename: 'convars.lua' }
  );
}

export const LUA_DEV_RUNNERS: ToolRunnerSpec[] = [
  {
    productId: 'SQD-001',
    slug: 'lua-syntax-hygiene-cli',
    categoryId: 'lua-dev',
    inputLabel: 'Lua Source Code',
    inputLabelAr: 'كود Lua المصدري',
    inputPlaceholder: 'Paste Lua 5.4 client or server code...',
    sampleInput: SAMPLE_LUA,
    run: (input) => runLuaHygiene(input),
  },
  {
    productId: 'SQD-002',
    slug: 'lua-dead-code-finder',
    categoryId: 'lua-dev',
    inputLabel: 'Lua Source Code',
    inputLabelAr: 'كود Lua لفحص الدوال غير المستخدمة',
    inputPlaceholder: 'Paste Lua code with local/global functions and exports...',
    sampleInput: SAMPLE_LUA,
    run: (input) => runDeadCodeFinder(input),
  },
  {
    productId: 'SQD-003',
    slug: 'lua-locale-diff-studio',
    categoryId: 'lua-dev',
    inputLabel: 'Primary Locale Lua (e.g. en.lua)',
    inputLabelAr: 'ملف اللغة الأساسي (en.lua)',
    inputPlaceholder: "Locales['en'] = { ['welcome'] = 'Hello %s' }",
    secondaryInputLabel: 'Secondary Locale Lua (e.g. ar.lua)',
    secondaryInputLabelAr: 'ملف اللغة الثانوي (ar.lua)',
    secondaryPlaceholder: "Locales['ar'] = { ['welcome'] = 'مرحباً' }",
    sampleInput: `Locales['en'] = {\n    ['welcome'] = 'Welcome, %s!',\n    ['paid'] = 'You received $%d',\n    ['empty_key'] = '',\n}`,
    sampleSecondaryInput: `Locales['ar'] = {\n    ['welcome'] = 'مرحباً بك!',\n    ['old_key'] = 'قديم',\n}`,
    run: (input, secondary) => runLocaleDiff(input, secondary),
  },
  {
    productId: 'SQD-004',
    slug: 'lua-config-schema-validator',
    categoryId: 'lua-dev',
    inputLabel: 'config.lua Content',
    inputLabelAr: 'محتوى ملف config.lua',
    inputPlaceholder: 'Config.Debug = false\nConfig.MaxPlayers = 64',
    sampleInput: `Config = {}\nConfig.Debug = true\nConfig.MaxDistance = 5.0\nConfig.Payout = -100\nConfig.ApiToken = "hardcoded_secret_123"\nConfig.OptionalWebhook = nil`,
    run: (input) => runConfigSchemaValidator(input),
  },
  {
    productId: 'SQD-005',
    slug: 'lua-doc-comment-generator',
    categoryId: 'lua-dev',
    inputLabel: 'Lua Source Code',
    inputLabelAr: 'كود Lua لتوليد التوثيق',
    inputPlaceholder: 'Paste Lua functions to generate EmmyDoc annotations...',
    sampleInput: SAMPLE_LUA,
    run: (input) => runDocCommentGenerator(input),
  },
  {
    productId: 'SQD-006',
    slug: 'lua-event-contract-gen',
    categoryId: 'lua-dev',
    inputLabel: 'Lua Event Handlers',
    inputLabelAr: 'معالجات أحداث Lua',
    inputPlaceholder: "RegisterNetEvent('my_res:server:buy', function(item, amount) ... end)",
    sampleInput: SAMPLE_LUA,
    run: (input) => runEventContractGen(input),
  },
  {
    productId: 'SQD-007',
    slug: 'lua-refactor-snippet-vault',
    categoryId: 'lua-dev',
    inputLabel: 'Resource Name & Template (standalone / qbox_ox / esx)',
    inputLabelAr: 'اسم المورد والقالب (standalone / qbox_ox / esx)',
    inputPlaceholder: 'sq_delivery qbox_ox',
    sampleInput: 'sq_delivery qbox_ox',
    run: (input) => runScaffoldCli(input),
  },
  {
    productId: 'SQD-008',
    slug: 'lua-complexity-heatmap',
    categoryId: 'lua-dev',
    inputLabel: 'Lua Source Code',
    inputLabelAr: 'كود Lua لتحليل التعقيد',
    inputPlaceholder: 'Paste Lua code to compute cyclomatic complexity...',
    sampleInput: SAMPLE_LUA,
    run: (input) => runComplexityHeatmap(input),
  },
  {
    productId: 'SQD-009',
    slug: 'lua-format-policy-enforcer',
    categoryId: 'lua-dev',
    inputLabel: 'Lua Source Code',
    inputLabelAr: 'كود Lua لفحص التنسيق والأسلوب',
    inputPlaceholder: 'Paste Lua code to audit indentation, whitespace, and line width...',
    sampleInput: SAMPLE_LUA,
    run: (input) => runFormatPolicy(input),
  },
  {
    productId: 'SQD-010',
    slug: 'lua-convar-typed-wrapper-gen',
    categoryId: 'lua-dev',
    inputLabel: 'Lua Code with GetConvar / GetConvarInt',
    inputLabelAr: 'كود Lua يحتوي GetConvar / GetConvarInt',
    inputPlaceholder: "local mode = GetConvar('my_mode', 'ox')",
    sampleInput: SAMPLE_LUA,
    run: (input) => runConvarWrapperGen(input),
  },
];
