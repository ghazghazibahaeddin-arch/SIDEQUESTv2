import {
  buildResult,
  splitLines,
  stripLuaComments,
  uniqueStrings,
  type ToolFinding,
  type ToolRunnerSpec,
} from './types.ts';

const SAMPLE_MANIFEST = `fx_version 'cerulean'
game 'gta5'
lua54 'yes'

name 'sq_garage'
author 'SIDEQUEST'
version '1.2.0'

ui_page 'html/index.html'

shared_scripts {
    '@ox_lib/init.lua',
    'shared/config.lua',
}

client_scripts {
    'client/main.lua',
}

server_scripts {
    '@oxmysql/lib/MySQL.lua',
    'server/main.lua',
}

files {
    'html/index.html',
    'html/app.js',
    'html/style.css',
}

dependencies {
    'ox_lib',
    'oxmysql',
}

escrow_ignore {
    'shared/config.lua',
    'locales/*.lua',
}`;

const SAMPLE_SERVER_CFG = `endpoint_add_tcp "0.0.0.0:30120"
ensure my_garage
ensure oxmysql
ensure qbx_core
ensure ox_lib
ensure mapmanager
ensure chat
ensure spawnmanager
ensure my_garage`;

function parseQuotedList(block: string): string[] {
  return [...block.matchAll(/['"]([^'"]+)['"]/g)].map((m) => m[1]);
}

function runManifestDoctor(input: string) {
  const findings: ToolFinding[] = [];
  const fxVer = input.match(/fx_version\s+['"]([^'"]+)['"]/i)?.[1] || null;
  const game = input.match(/game\s+['"]([^'"]+)['"]/i)?.[1] || null;
  const hasLua54 = /lua54\s+['"]yes['"]/i.test(input);
  const depsBlock = input.match(/dependencies\s*\{([\s\S]*?)\}/i)?.[1] || '';
  const deps = uniqueStrings([
    ...parseQuotedList(depsBlock),
    ...[...input.matchAll(/^\s*dependency\s+['"]([^'"]+)['"]/gim)].map((m) => m[1]),
  ]);

  if (!fxVer) {
    findings.push({ id: 'MAN-FXV', severity: 'critical', rule: 'missing-fxversion', title: 'Missing fx_version', message: 'fxmanifest.lua must declare fx_version.', fix: "Add fx_version 'cerulean' at the top." });
  } else if (fxVer === 'adamant' || fxVer === 'bodacious') {
    findings.push({ id: 'MAN-OLD-FXV', severity: 'medium', rule: 'old-fxversion', title: `Outdated fx_version '${fxVer}'`, message: 'Use cerulean for modern FiveM compatibility.', fix: "Upgrade to fx_version 'cerulean'." });
  }
  if (!game) findings.push({ id: 'MAN-GAME', severity: 'high', rule: 'missing-game', title: 'Missing game directive', message: "Specify game 'gta5'.", fix: "Add game 'gta5'." });
  if (!hasLua54) findings.push({ id: 'MAN-LUA54', severity: 'medium', rule: 'lua54-disabled', title: 'lua54 is not enabled', message: 'Enabling Lua 5.4 improves performance and unlocks modern syntax.', fix: "Add lua54 'yes'." });

  const refs = parseQuotedList(input).filter((r) => r.startsWith('@'));
  for (const ref of refs) {
    const depName = ref.slice(1).split('/')[0];
    if (depName && !deps.includes(depName)) {
      findings.push({
        id: `MAN-UNDECL-${depName}`,
        severity: 'high',
        rule: 'undeclared-dependency',
        title: `Undeclared @${depName} import`,
        message: `Manifest imports "${ref}" but "${depName}" is missing from dependencies { ... }.`,
        fix: `Add '${depName}' inside dependencies { ... }.`,
      });
    }
  }
  if (!findings.length) {
    findings.push({ id: 'MAN-PASS', severity: 'pass', title: 'Manifest health verified', message: `fx_version '${fxVer}', lua54 enabled, and all @ imports declared.` });
  }

  return buildResult(
    `Parsed fxmanifest (${fxVer || 'missing'}, lua54=${hasLua54 ? 'yes' : 'no'}, ${deps.length} dependencies).`,
    findings,
    [
      { label: 'fx_version', value: fxVer || 'missing', tone: fxVer === 'cerulean' ? 'good' : 'warn' },
      { label: 'lua54', value: hasLua54 ? 'yes' : 'no', tone: hasLua54 ? 'good' : 'warn' },
      { label: 'Dependencies', value: deps.length },
      { label: '@ Imports', value: refs.length },
    ],
    ['Always declare every @resource/... script dependency in dependencies { ... }.']
  );
}

function runServerCfgOrderOptimizer(input: string) {
  const lines = splitLines(input);
  const ensures: Array<{ name: string; line: number; raw: string }> = [];
  const findings: ToolFinding[] = [];
  const priority = new Map<string, number>([
    ['mapmanager', 1], ['chat', 2], ['spawnmanager', 3], ['sessionmanager', 4],
    ['oxmysql', 10], ['mysql-async', 10], ['ox_lib', 15], ['pma-voice', 18],
    ['es_extended', 20], ['qb-core', 20], ['qbx_core', 20],
    ['ox_target', 25], ['qb-target', 25], ['ox_inventory', 30], ['qb-inventory', 30],
  ]);

  lines.forEach((raw, idx) => {
    const m = raw.trim().match(/^(ensure|start)\s+([A-Za-z0-9_.\-\[\]]+)/i);
    if (m) ensures.push({ name: m[2], line: idx + 1, raw: raw.trim() });
  });

  const seen = new Set<string>();
  const dups: string[] = [];
  for (const e of ensures) {
    if (seen.has(e.name.toLowerCase())) {
      dups.push(e.name);
      findings.push({ id: `CFG-DUP-${e.line}`, severity: 'high', line: e.line, rule: 'duplicate-ensure', title: `Duplicate ensure: ${e.name}`, message: `"${e.name}" is started more than once.`, fix: 'Keep only one ensure entry per resource.' });
    }
    seen.add(e.name.toLowerCase());
  }

  let lastCoreIdx = -1;
  ensures.forEach((e, idx) => {
    const p = priority.get(e.name.toLowerCase()) ?? 50;
    if (p <= 20 && lastCoreIdx === -1) lastCoreIdx = idx;
    if (p <= 20 && idx > 0) {
      const earlierCustom = ensures.slice(0, idx).find((x) => (priority.get(x.name.toLowerCase()) ?? 50) >= 50);
      if (earlierCustom) {
        findings.push({
          id: `CFG-ORD-${e.line}`,
          severity: 'high',
          line: e.line,
          rule: 'load-order',
          title: `Core dependency "${e.name}" loaded after "${earlierCustom.name}"`,
          message: `"${earlierCustom.name}" may crash if it depends on "${e.name}".`,
          fix: `Move "ensure ${e.name}" above custom scripts.`,
        });
      }
    }
  });

  const uniqueEnsures = uniqueStrings(ensures.map((e) => e.name));
  const sorted = [...uniqueEnsures].sort((a, b) => (priority.get(a.toLowerCase()) ?? 50) - (priority.get(b.toLowerCase()) ?? 50));
  const out = `# Optimized server.cfg load order\n${sorted.map((s) => `ensure ${s}`).join('\n')}`;

  if (!findings.length) findings.push({ id: 'CFG-ORD-PASS', severity: 'pass', title: 'Load order verified', message: `${uniqueEnsures.length} unique resources are ordered properly.` });

  return buildResult(
    `Analyzed ${ensures.length} ensure directives: ${dups.length} duplicates, ${findings.filter((f) => f.rule === 'load-order').length} ordering issues.`,
    findings,
    [
      { label: 'Ensure Lines', value: ensures.length },
      { label: 'Duplicates', value: dups.length, tone: dups.length > 0 ? 'bad' : 'good' },
      { label: 'Order Issues', value: findings.filter((f) => f.rule === 'load-order').length, tone: findings.some((f) => f.rule === 'load-order') ? 'bad' : 'good' },
    ],
    ['Start order: base CFX -> oxmysql -> ox_lib -> core framework -> target/inventory -> custom scripts.'],
    { output: out, label: 'Optimized ensure Block', filename: 'server.order.cfg' }
  );
}

function runStreamBudgetAuditor(input: string) {
  const lines = splitLines(input).filter((l) => l.trim());
  const findings: ToolFinding[] = [];
  let totalMb = 0;
  let overBudget = 0;

  lines.forEach((raw, idx) => {
    const m = raw.trim().match(/^([^\s:]+(?:\.(?:ytd|ydr|yft|ybn|ymap|ytyp|ymf|awc|rpf)))\s*[:,\s]\s*([\d.]+)\s*(kb|mb|gb)?/i);
    if (!m) return;
    const file = m[1];
    const num = Number(m[2]);
    const unit = (m[3] || 'mb').toLowerCase();
    const mb = unit === 'gb' ? num * 1024 : unit === 'kb' ? num / 1024 : num;
    totalMb += mb;
    const limit = file.endsWith('.ytd') ? 16 : file.endsWith('.yft') || file.endsWith('.ydr') ? 12 : 16;
    if (mb > limit) {
      overBudget++;
      findings.push({
        id: `STR-${idx + 1}`,
        severity: mb > limit * 2 ? 'critical' : 'high',
        line: idx + 1,
        file,
        rule: 'oversized-stream-asset',
        title: `Oversized asset: ${file} (${mb.toFixed(1)} MB)`,
        message: `Exceeds FiveM physical memory budget guideline (${limit} MB). Causes texture loss & client stalls.`,
        fix: file.endsWith('.ytd') ? 'Resize textures to 1024x1024 or 512x512 and enable DXT5/BC7 mipmaps.' : 'Decimate LOD meshes and split large interior props.',
      });
    }
  });

  if (!findings.length) {
    findings.push({ id: 'STR-PASS', severity: 'pass', title: 'Streaming budget within safe limits', message: `Total streamed footprint: ${totalMb.toFixed(1)} MB across ${lines.length} entries.` });
  }

  return buildResult(
    `Audited ${lines.length} streaming entries totaling ${totalMb.toFixed(1)} MB (${overBudget} over budget).`,
    findings,
    [
      { label: 'Assets Listed', value: lines.length },
      { label: 'Total Size (MB)', value: totalMb.toFixed(1), tone: totalMb > 120 ? 'warn' : 'good' },
      { label: 'Over Budget', value: overBudget, tone: overBudget > 0 ? 'bad' : 'good' },
    ],
    ['Keep individual .ytd texture dictionaries under 16 MB for stable FiveM streaming.']
  );
}

function runExportDependencyMapper(input: string) {
  const provided = new Set<string>();
  const consumed: Array<{ resource: string; fn: string; line: number }> = [];
  splitLines(input).forEach((raw, idx) => {
    const line = stripLuaComments(raw);
    for (const m of line.matchAll(/exports\s*\(\s*['"]([^'"]+)['"]/g)) provided.add(m[1]);
    for (const m of line.matchAll(/exports\s*\[\s*['"]([^'"]+)['"]\s*\]\s*:\s*([A-Za-z_]\w*)/g)) {
      consumed.push({ resource: m[1], fn: m[2], line: idx + 1 });
    }
    for (const m of line.matchAll(/exports\.([A-Za-z0-9_-]+)\s*:\s*([A-Za-z_]\w*)/g)) {
      consumed.push({ resource: m[1], fn: m[2], line: idx + 1 });
    }
  });

  const externalDeps = uniqueStrings(consumed.map((c) => c.resource));
  const findings: ToolFinding[] = externalDeps.map((r) => ({
    id: `EXP-DEP-${r}`,
    severity: 'info',
    rule: 'external-export-dep',
    title: `External export dependency: ${r}`,
    message: `Called functions: ${uniqueStrings(consumed.filter((c) => c.resource === r).map((c) => c.fn)).join(', ')}. Ensure '${r}' is listed in fxmanifest dependencies.`,
  }));

  if (!findings.length) findings.push({ id: 'EXP-PASS', severity: 'pass', title: 'No external export coupling', message: `Exports provided: ${provided.size}.` });

  const graph = JSON.stringify(
    {
      providedExports: Array.from(provided),
      consumedByResource: Object.fromEntries(externalDeps.map((r) => [r, uniqueStrings(consumed.filter((c) => c.resource === r).map((c) => c.fn))])),
    },
    null,
    2
  );

  return buildResult(
    `Mapped ${provided.size} provided exports and ${consumed.length} calls across ${externalDeps.length} external resources.`,
    findings,
    [
      { label: 'Provided', value: provided.size },
      { label: 'External Calls', value: consumed.length },
      { label: 'External Resources', value: externalDeps.length },
    ],
    ['Wrap optional third-party export calls with GetResourceState(res) == "started".'],
    { output: graph, label: 'Export Dependency Graph JSON', filename: 'export-graph.json' }
  );
}

function runOrphanFileCleaner(input: string, secondary = '') {
  const manifestRefs = new Set(parseQuotedList(input).map((p) => p.replace(/^\.\//, '')));
  const diskFiles = splitLines(secondary).map((l) => l.trim().replace(/^\.\//, '')).filter(Boolean);
  const findings: ToolFinding[] = [];
  const orphans: string[] = [];

  for (const f of diskFiles) {
    if (f === 'fxmanifest.lua' || f.startsWith('.git') || /README|LICENSE/i.test(f)) continue;
    const matched = [...manifestRefs].some((ref) => ref === f || (ref.includes('*') && new RegExp('^' + ref.replace(/\./g, '\\.').replace(/\*/g, '.*') + '$').test(f)));
    if (!matched) {
      orphans.push(f);
      findings.push({
        id: `ORPH-${f}`,
        severity: 'low',
        file: f,
        rule: 'unreferenced-file',
        title: `Unreferenced file: ${f}`,
        message: 'Present on disk but not listed in fxmanifest.lua scripts/files.',
        fix: 'Remove unused files before packaging or add them to fxmanifest.lua.',
      });
    }
  }

  for (const ref of manifestRefs) {
    if (ref.startsWith('@') || ref.includes('*') || !ref.includes('.')) continue;
    if (diskFiles.length && !diskFiles.includes(ref)) {
      findings.push({
        id: `MISS-${ref}`,
        severity: 'high',
        file: ref,
        rule: 'missing-referenced-file',
        title: `Manifest references missing file: ${ref}`,
        message: 'File is declared in fxmanifest.lua but missing from file listing.',
        fix: 'Restore the missing file or remove the stale manifest entry.',
      });
    }
  }

  if (!findings.length) findings.push({ id: 'ORPH-PASS', severity: 'pass', title: 'Zero orphan or missing files', message: `All ${diskFiles.length} listed files match fxmanifest.lua.` });

  return buildResult(
    `Compared ${manifestRefs.size} manifest references against ${diskFiles.length} files: ${orphans.length} orphans.`,
    findings,
    [
      { label: 'Manifest Refs', value: manifestRefs.size },
      { label: 'Disk Files', value: diskFiles.length },
      { label: 'Orphans', value: orphans.length, tone: orphans.length > 0 ? 'warn' : 'good' },
    ],
    ['Run orphan cleanup before building release ZIPs to keep downloads lean.']
  );
}

function runEscrowBoundaryPlanner(input: string) {
  const refs = uniqueStrings(parseQuotedList(input).filter((s) => s.includes('.') || s.includes('/')));
  const mustIgnore: string[] = [];
  const escrowable: string[] = [];
  const findings: ToolFinding[] = [];

  for (const r of refs) {
    if (r.startsWith('@')) continue;
    if (/config|locale|install|\.sql$|\.json$|\.md$|html\/|web\/|nui\//i.test(r)) {
      mustIgnore.push(r);
    } else if (/\.lua$|\.ydr$|\.yft$|\.ytd$/i.test(r)) {
      escrowable.push(r);
    }
  }
  const hasIgnoreBlock = /escrow_ignore\s*\{/i.test(input);
  if (!hasIgnoreBlock) {
    findings.push({
      id: 'ESC-MISSING',
      severity: 'medium',
      rule: 'missing-escrow-ignore',
      title: 'Missing escrow_ignore block',
      message: 'Config, locale, SQL, and NUI files should be explicitly listed in escrow_ignore so buyers can configure the resource.',
      fix: 'Add the generated escrow_ignore block below.',
    });
  }
  if (!findings.length) findings.push({ id: 'ESC-PASS', severity: 'pass', title: 'Escrow boundary defined', message: `${mustIgnore.length} editable files and ${escrowable.length} protectable files classified.` });

  const block = `escrow_ignore {\n${mustIgnore.map((m) => `    '${m}',`).join('\n') || "    'shared/config.lua',"}\n}`;

  return buildResult(
    `Classified ${mustIgnore.length} open/editable files and ${escrowable.length} escrow-eligible files.`,
    findings,
    [
      { label: 'Must Ignore (Open)', value: mustIgnore.length },
      { label: 'Escrow Eligible', value: escrowable.length },
      { label: 'Has Block', value: hasIgnoreBlock ? 'yes' : 'no', tone: hasIgnoreBlock ? 'good' : 'warn' },
    ],
    ['Note: Official CFX Asset Escrow encryption requires authorized Tebex/Portal packaging.'],
    { output: block, label: 'Recommended escrow_ignore Block', filename: 'escrow_ignore.lua' }
  );
}

function runVersionPinChecker(input: string) {
  const lines = splitLines(input);
  const findings: ToolFinding[] = [];
  let unpinned = 0;

  lines.forEach((raw, idx) => {
    const line = raw.trim();
    if (!line || line.startsWith('#') || line.startsWith('--')) return;
    if (/(latest|main|master|\*|^\^|~)/i.test(line)) {
      unpinned++;
      findings.push({
        id: `PIN-${idx + 1}`,
        severity: 'medium',
        line: idx + 1,
        rule: 'floating-version',
        title: `Floating dependency ref: ${line.slice(0, 60)}`,
        message: 'Unpinned branches or wildcards can introduce silent breaking changes on update.',
        fix: 'Pin to an exact SemVer release tag (e.g. v3.24.0).',
      });
    }
  });
  if (!findings.length) findings.push({ id: 'PIN-PASS', severity: 'pass', title: 'All dependencies appear version-pinned', message: 'Zero floating branches or wildcards detected.' });

  return buildResult(
    `Checked ${lines.length} dependency lines: ${unpinned} floating/unpinned entries.`,
    findings,
    [
      { label: 'Lines Checked', value: lines.length },
      { label: 'Unpinned', value: unpinned, tone: unpinned > 0 ? 'warn' : 'good' },
    ],
    ['Pin critical core dependencies (oxmysql, ox_lib, qbx_core) to verified release tags.']
  );
}

function runDuplicateResourceDetector(input: string) {
  const lines = splitLines(input);
  const nameMap = new Map<string, number[]>();
  const eventMap = new Map<string, number[]>();
  lines.forEach((raw, idx) => {
    const r = raw.trim().match(/^(?:ensure|start)\s+([A-Za-z0-9_.\-]+)/i);
    if (r) nameMap.set(r[1].toLowerCase(), [...(nameMap.get(r[1].toLowerCase()) || []), idx + 1]);
    const e = raw.match(/RegisterNetEvent\s*\(\s*['"]([^'"]+)['"]/);
    if (e) eventMap.set(e[1], [...(eventMap.get(e[1]) || []), idx + 1]);
  });

  const findings: ToolFinding[] = [];
  for (const [name, ls] of nameMap) {
    if (ls.length > 1) findings.push({ id: `DUP-RES-${name}`, severity: 'critical', rule: 'duplicate-resource', title: `Duplicate resource: ${name}`, message: `Found on lines ${ls.join(', ')}.`, fix: 'Remove duplicate resource copies or ensure entries.' });
  }
  for (const [ev, ls] of eventMap) {
    if (ls.length > 1) findings.push({ id: `DUP-EVT-${ev}`, severity: 'high', rule: 'duplicate-event', title: `Colliding net event: ${ev}`, message: `Registered on lines ${ls.join(', ')}.`, fix: 'Namespace event names with resource prefix.' });
  }
  if (!findings.length) findings.push({ id: 'DUP-PASS', severity: 'pass', title: 'No collisions detected', message: `Checked ${nameMap.size} resources and ${eventMap.size} net events.` });

  return buildResult(
    `Scanned ${nameMap.size} resources and ${eventMap.size} events: ${findings.filter((f) => f.severity !== 'pass').length} collisions.`,
    findings,
    [
      { label: 'Resources', value: nameMap.size },
      { label: 'Events', value: eventMap.size },
      { label: 'Collisions', value: findings.filter((f) => f.severity !== 'pass').length, tone: findings.some((f) => f.severity !== 'pass') ? 'bad' : 'good' },
    ]
  );
}

function runNuiAssetAuditor(input: string) {
  const uiPage = input.match(/ui_page\s+['"]([^'"]+)['"]/i)?.[1] || null;
  const filesBlock = input.match(/files\s*\{([\s\S]*?)\}/i)?.[1] || '';
  const files = parseQuotedList(filesBlock);
  const findings: ToolFinding[] = [];

  if (!uiPage) {
    findings.push({ id: 'NUI-NONE', severity: 'info', title: 'No ui_page declared', message: 'This manifest does not declare a NUI page.' });
  } else {
    if (!files.some((f) => f === uiPage || (f.includes('*') && uiPage.startsWith(f.split('*')[0])))) {
      findings.push({ id: 'NUI-MISSING-PAGE', severity: 'critical', rule: 'ui-page-not-in-files', title: `ui_page "${uiPage}" not included in files { }`, message: 'FiveM clients will display a blank screen because ui_page is not packaged.', fix: `Add '${uiPage}' inside files { ... }.` });
    }
    if (/^https?:\/\//i.test(uiPage)) {
      findings.push({ id: 'NUI-REMOTE', severity: 'high', rule: 'remote-ui-page', title: 'Remote HTTP ui_page URL', message: 'Remote UI pages break offline and create supply-chain XSS risks.', fix: 'Bundle UI assets locally inside html/ or web/dist/.' });
    }
  }
  if (files.some((f) => !/\*/.test(f) && /\.(ts|tsx|scss|map)$/i.test(f))) {
    findings.push({ id: 'NUI-RAW-SRC', severity: 'medium', rule: 'raw-source-bundled', title: 'Raw TS/SCSS/sourcemap files in files { }', message: 'Ship compiled dist/ assets rather than raw source files.', fix: 'Point files { } to compiled .js/.css bundles only.' });
  }
  if (!findings.length) findings.push({ id: 'NUI-PASS', severity: 'pass', title: 'NUI manifest integrity verified', message: `ui_page "${uiPage}" and ${files.length} files look valid.` });

  return buildResult(
    `Audited ui_page (${uiPage || 'none'}) and ${files.length} NUI asset entries.`,
    findings,
    [
      { label: 'ui_page', value: uiPage || 'none' },
      { label: 'Files Entries', value: files.length },
      { label: 'Issues', value: findings.filter((f) => f.severity !== 'pass' && f.severity !== 'info').length, tone: findings.some((f) => f.severity === 'critical' || f.severity === 'high') ? 'bad' : 'good' },
    ]
  );
}

function runFxVersionUpgradeAdvisor(input: string) {
  const isLegacy = /__resource\.lua|resource_manifest_version/i.test(input);
  const convertedLines = splitLines(input)
    .map((line) => line.replace(/^\s*resource_manifest_version\s+['"][^'"]+['"].*$/, "fx_version 'cerulean'\ngame 'gta5'\nlua54 'yes'"))
    .map((line) => line.replace(/\bclient_script\b/, 'client_scripts').replace(/\bserver_script\b/, 'server_scripts'));

  const converted = isLegacy
    ? `-- Upgraded from legacy __resource.lua to fxmanifest.lua\n${convertedLines.join('\n')}`
    : input.includes("lua54 'yes'")
    ? input
    : `fx_version 'cerulean'\ngame 'gta5'\nlua54 'yes'\n\n${input}`;

  const findings: ToolFinding[] = isLegacy
    ? [{ id: 'UPG-LEGACY', severity: 'high', rule: 'legacy-resource-lua', title: 'Legacy __resource.lua manifest detected', message: 'Replace __resource.lua with fxmanifest.lua using fx_version cerulean and lua54 yes.', fix: 'Rename file to fxmanifest.lua and apply the generated upgrade.' }]
    : [{ id: 'UPG-PASS', severity: 'pass', title: 'Modern fxmanifest.lua format', message: 'Already uses modern fxmanifest conventions.' }];

  return buildResult(
    isLegacy ? 'Converted legacy __resource.lua directives to modern fxmanifest.lua.' : 'Manifest is already on modern fxmanifest format.',
    findings,
    [
      { label: 'Legacy Format', value: isLegacy ? 'yes' : 'no', tone: isLegacy ? 'warn' : 'good' },
      { label: 'Target fx_version', value: 'cerulean' },
      { label: 'Target lua54', value: 'yes' },
    ],
    ['Delete the old __resource.lua after renaming so FXServer does not read duplicate manifests.'],
    { output: converted, label: 'Upgraded fxmanifest.lua', filename: 'fxmanifest.lua' }
  );
}

export const MANIFEST_DEPS_RUNNERS: ToolRunnerSpec[] = [
  { productId: 'SQD-011', slug: 'fxmanifest-dependency-doctor', categoryId: 'manifest-deps', inputLabel: 'fxmanifest.lua', inputLabelAr: 'محتوى fxmanifest.lua', inputPlaceholder: "fx_version 'cerulean'...", sampleInput: SAMPLE_MANIFEST, run: (input) => runManifestDoctor(input) },
  { productId: 'SQD-012', slug: 'server-cfg-order-optimizer', categoryId: 'manifest-deps', inputLabel: 'server.cfg Ensure Block', inputLabelAr: 'سطور ensure في server.cfg', inputPlaceholder: 'ensure oxmysql\nensure ox_lib\nensure my_script', sampleInput: SAMPLE_SERVER_CFG, run: (input) => runServerCfgOrderOptimizer(input) },
  { productId: 'SQD-013', slug: 'stream-asset-budget-auditor', categoryId: 'manifest-deps', inputLabel: 'Stream Files & Sizes', inputLabelAr: 'قائمة ملفات stream وأحجامها', inputPlaceholder: 'car_txd.ytd: 24.5 MB\nprop_chair.ydr: 3.2 MB', sampleInput: `police_car.ytd: 24.8 MB\npolice_car.yft: 9.2 MB\ninterior_shell.ydr: 18.4 MB\nprop_desk.ydr: 1.5 MB\nsign_pack.ytd: 4800 KB`, run: (input) => runStreamBudgetAuditor(input) },
  { productId: 'SQD-014', slug: 'export-dependency-mapper', categoryId: 'manifest-deps', inputLabel: 'Lua Code with exports()', inputLabelAr: 'كود Lua يحتوي exports', inputPlaceholder: "exports['ox_inventory']:AddItem(...)", sampleInput: `exports('GetStatus', function() return true end)\nlocal inv = exports['ox_inventory']:GetItemCount(src, 'water')\nlocal core = exports.qbx_core:GetPlayer(src)`, run: (input) => runExportDependencyMapper(input) },
  { productId: 'SQD-015', slug: 'orphan-file-cleaner', categoryId: 'manifest-deps', inputLabel: 'fxmanifest.lua', inputLabelAr: 'محتوى fxmanifest.lua', inputPlaceholder: 'Paste fxmanifest.lua...', secondaryInputLabel: 'Disk File Listing (one per line)', secondaryInputLabelAr: 'قائمة الملفات الموجودة (ملف لكل سطر)', secondaryPlaceholder: 'shared/config.lua\nclient/main.lua\nold_backup.lua', sampleInput: SAMPLE_MANIFEST, sampleSecondaryInput: `fxmanifest.lua\nshared/config.lua\nclient/main.lua\nserver/main.lua\nhtml/index.html\nhtml/app.js\nhtml/style.css\nhtml/unused_old.js\nnotes.txt`, run: (input, secondary) => runOrphanFileCleaner(input, secondary) },
  { productId: 'SQD-016', slug: 'escrow-boundary-planner', categoryId: 'manifest-deps', inputLabel: 'fxmanifest.lua', inputLabelAr: 'محتوى fxmanifest.lua لتخطيط Escrow', inputPlaceholder: 'Paste fxmanifest.lua...', sampleInput: SAMPLE_MANIFEST.replace(/escrow_ignore[\s\S]*?\}/, ''), run: (input) => runEscrowBoundaryPlanner(input) },
  { productId: 'SQD-017', slug: 'version-pin-compliance-check', categoryId: 'manifest-deps', inputLabel: 'Dependency List', inputLabelAr: 'قائمة الاعتماديات والإصدارات', inputPlaceholder: 'ox_lib v3.24.0\noxmysql latest', sampleInput: `ox_lib v3.24.0\noxmysql latest\nqbx_core main\npma-voice ^6.0.0\nbob74_ipl v2.1.1`, run: (input) => runVersionPinChecker(input) },
  { productId: 'SQD-018', slug: 'duplicate-resource-detector', categoryId: 'manifest-deps', inputLabel: 'server.cfg / Net Events', inputLabelAr: 'محتوى server.cfg أو تسجيل الأحداث', inputPlaceholder: 'Paste ensure lines or RegisterNetEvent lines...', sampleInput: `${SAMPLE_SERVER_CFG}\nRegisterNetEvent('shop:server:buy')\nRegisterNetEvent('shop:server:buy')`, run: (input) => runDuplicateResourceDetector(input) },
  { productId: 'SQD-019', slug: 'nui-asset-reference-auditor', categoryId: 'manifest-deps', inputLabel: 'fxmanifest.lua with ui_page', inputLabelAr: 'محتوى fxmanifest.lua مع ui_page', inputPlaceholder: "ui_page 'html/index.html'...", sampleInput: SAMPLE_MANIFEST, run: (input) => runNuiAssetAuditor(input) },
  { productId: 'SQD-020', slug: 'fxversion-upgrade-advisor', categoryId: 'manifest-deps', inputLabel: '__resource.lua or fxmanifest.lua', inputLabelAr: 'محتوى __resource.lua القديم', inputPlaceholder: "resource_manifest_version '44febabe-d386-4d18-afbe-5e627f4af937'...", sampleInput: `resource_manifest_version '44febabe-d386-4d18-afbe-5e627f4af937'\nclient_script 'client.lua'\nserver_script 'server.lua'`, run: (input) => runFxVersionUpgradeAdvisor(input) },
];
