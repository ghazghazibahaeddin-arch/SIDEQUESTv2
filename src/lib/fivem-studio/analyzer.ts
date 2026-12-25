import type {
  CompatibilityDoctorReport,
  DependencyGraphEdge,
  DependencyGraphNode,
  EscrowEligibilityReport,
  FiveMFramework,
  ParsedManifest,
  ResourceFileKind,
  StaticDiagnostic,
  StudioProjectFile,
  VerificationStatus,
} from './types.ts';

function normalizePath(rawPath: string): string {
  return rawPath.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '').trim();
}

export function classifyResourceFile(filePath: string): ResourceFileKind {
  const p = normalizePath(filePath).toLowerCase();
  const base = p.split('/').pop() || p;
  if (base === 'fxmanifest.lua' || base === '__resource.lua') return 'manifest';
  if (p.includes('/locales/') || p.startsWith('locales/') || p.includes('locale')) return 'locale';
  if (p.startsWith('html/') || p.startsWith('ui/') || p.startsWith('web/') || /\.(html|css|js|ts|tsx|vue|svelte|png|svg|woff2?)$/.test(p)) {
    return 'nui';
  }
  if (p.endsWith('.sql')) return 'sql';
  if (p.endsWith('.md') || base === 'license' || base === 'changelog') return 'docs';
  if (p.includes('/tests/') || p.startsWith('tests/') || base.endsWith('_test.lua') || base.endsWith('.test.ts') || base.endsWith('.test.mjs')) {
    return 'test';
  }
  if (base.includes('config') || p.includes('/config/')) return 'config';
  if (p.includes('/client/') || p.startsWith('client/') || base.startsWith('client') || base.startsWith('cl_')) {
    return 'client';
  }
  if (p.includes('/server/') || p.startsWith('server/') || base.startsWith('server') || base.startsWith('sv_')) {
    return 'server';
  }
  if (p.includes('/shared/') || p.startsWith('shared/') || base.startsWith('shared') || base.startsWith('sh_')) {
    return 'shared';
  }
  return 'other';
}

function stripLuaComments(source: string): string {
  return source
    .replace(/--\[\[[\s\S]*?\]\]/g, '')
    .split(/\r?\n/)
    .map((line) => {
      let inSingle = false;
      let inDouble = false;
      for (let i = 0; i < line.length; i += 1) {
        const ch = line[i];
        const prev = i > 0 ? line[i - 1] : '';
        if (ch === "'" && !inDouble && prev !== '\\') inSingle = !inSingle;
        else if (ch === '"' && !inSingle && prev !== '\\') inDouble = !inDouble;
        else if (ch === '-' && line[i + 1] === '-' && !inSingle && !inDouble) {
          return line.slice(0, i);
        }
      }
      return line;
    })
    .join('\n');
}

function extractQuotedStrings(block: string): string[] {
  const out: string[] = [];
  const re = /['"]([^'"]+)['"]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(block)) !== null) {
    out.push(m[1].trim());
  }
  return out;
}

function extractManifestList(cleanManifest: string, singularKey: string, pluralKey: string): string[] {
  const values: string[] = [];
  const singularRe = new RegExp(`\\b${singularKey}\\s+['"]([^'"]+)['"]`, 'g');
  let sm: RegExpExecArray | null;
  while ((sm = singularRe.exec(cleanManifest)) !== null) {
    values.push(sm[1].trim());
  }
  const pluralRe = new RegExp(`\\b${pluralKey}\\s*\\{([\\s\\S]*?)\\}`, 'g');
  let pm: RegExpExecArray | null;
  while ((pm = pluralRe.exec(cleanManifest)) !== null) {
    values.push(...extractQuotedStrings(pm[1]));
  }
  return Array.from(new Set(values));
}

function extractManifestScalar(cleanManifest: string, key: string): string | null {
  const re = new RegExp(`\\b${key}\\s+['"]([^'"]+)['"]`);
  const match = cleanManifest.match(re);
  return match ? match[1].trim() : null;
}

export function parseFxManifest(files: StudioProjectFile[]): ParsedManifest {
  const manifestFile =
    files.find((f) => normalizePath(f.path).toLowerCase() === 'fxmanifest.lua') ||
    files.find((f) => normalizePath(f.path).toLowerCase().endsWith('/fxmanifest.lua')) ||
    files.find((f) => normalizePath(f.path).toLowerCase().endsWith('__resource.lua'));

  if (!manifestFile) {
    return {
      found: false,
      path: null,
      fxVersion: null,
      games: [],
      lua54: null,
      name: null,
      description: null,
      author: null,
      version: null,
      uiPage: null,
      clientScripts: [],
      serverScripts: [],
      sharedScripts: [],
      files: [],
      dependencies: [],
      exportsList: [],
      serverExportsList: [],
      escrowIgnore: [],
      parseWarnings: ['No fxmanifest.lua found in the analyzed resource files.'],
    };
  }

  const clean = stripLuaComments(manifestFile.content);
  const parseWarnings: string[] = [];
  if (manifestFile.path.toLowerCase().endsWith('__resource.lua')) {
    parseWarnings.push('Legacy __resource.lua detected. Migrate to fxmanifest.lua with a modern fx_version.');
  }

  const games = extractManifestList(clean, 'game', 'games');
  const dependencies = extractManifestList(clean, 'dependency', 'dependencies');

  return {
    found: true,
    path: normalizePath(manifestFile.path),
    fxVersion: extractManifestScalar(clean, 'fx_version'),
    games,
    lua54: extractManifestScalar(clean, 'lua54'),
    name: extractManifestScalar(clean, 'name'),
    description: extractManifestScalar(clean, 'description'),
    author: extractManifestScalar(clean, 'author'),
    version: extractManifestScalar(clean, 'version'),
    uiPage: extractManifestScalar(clean, 'ui_page'),
    clientScripts: extractManifestList(clean, 'client_script', 'client_scripts'),
    serverScripts: extractManifestList(clean, 'server_script', 'server_scripts'),
    sharedScripts: extractManifestList(clean, 'shared_script', 'shared_scripts'),
    files: extractManifestList(clean, 'file', 'files'),
    dependencies,
    exportsList: extractManifestList(clean, 'export', 'exports'),
    serverExportsList: extractManifestList(clean, 'server_export', 'server_exports'),
    escrowIgnore: extractManifestList(clean, 'escrow_ignore', 'escrow_ignore'),
    parseWarnings,
  };
}

function globMatches(pattern: string, candidatePath: string): boolean {
  const normPattern = normalizePath(pattern);
  const normCandidate = normalizePath(candidatePath);
  if (normPattern === normCandidate) return true;
  if (!normPattern.includes('*')) return false;
  const regexStr =
    '^' +
    normPattern
      .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
      .replace(/\*\*/g, '.*')
      .replace(/\*/g, '[^/]*') +
    '$';
  return new RegExp(regexStr).test(normCandidate);
}

function checkLuaStaticSyntax(filePath: string, content: string): StaticDiagnostic[] {
  const diagnostics: StaticDiagnostic[] = [];
  const lines = content.split(/\r?\n/);

  let parenDepth = 0;
  let braceDepth = 0;
  let bracketDepth = 0;
  let blockBalance = 0;
  let inBlockComment = false;

  for (let i = 0; i < lines.length; i += 1) {
    const rawLine = lines[i];
    const lineNo = i + 1;

    // Strip block comments and line comments carefully
    let line = '';
    for (let c = 0; c < rawLine.length; c += 1) {
      if (inBlockComment) {
        if (rawLine[c] === ']' && rawLine[c + 1] === ']') {
          inBlockComment = false;
          c += 1;
        }
        continue;
      }
      if (rawLine[c] === '-' && rawLine[c + 1] === '-') {
        if (rawLine[c + 2] === '[' && rawLine[c + 3] === '[') {
          inBlockComment = true;
          c += 3;
          continue;
        }
        break;
      }
      line += rawLine[c];
    }

    // Remove quoted strings before counting tokens
    const withoutStrings = line.replace(/'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"/g, '""');

    for (const ch of withoutStrings) {
      if (ch === '(') parenDepth += 1;
      else if (ch === ')') parenDepth -= 1;
      else if (ch === '{') braceDepth += 1;
      else if (ch === '}') braceDepth -= 1;
      else if (ch === '[') bracketDepth += 1;
      else if (ch === ']') bracketDepth -= 1;
    }

    if (parenDepth < 0 || braceDepth < 0 || bracketDepth < 0) {
      diagnostics.push({
        id: `syn-delim-${filePath}-${lineNo}`,
        code: 'LUA_UNBALANCED_CLOSER',
        severity: 'error',
        category: 'syntax',
        file: filePath,
        line: lineNo,
        message: 'Unexpected closing delimiter ), }, or ].',
        suggestion: 'Check matching opening delimiters earlier in this file.',
      });
      parenDepth = Math.max(0, parenDepth);
      braceDepth = Math.max(0, braceDepth);
      bracketDepth = Math.max(0, bracketDepth);
    }

    // Count Lua block openers / closers heuristically
    const openers = (withoutStrings.match(/\b(function|then|do|repeat)\b/g) || []).length;
    const elseifCount = (withoutStrings.match(/\belseif\b/g) || []).length;
    // 'elseif ... then' should not increase depth because it shares the 'if' block
    const endCount = (withoutStrings.match(/\b(end|until)\b/g) || []).length;
    // Handle 'for ... do' / 'while ... do' / 'if ... then' / 'function(...) ... end'
    blockBalance += Math.max(0, openers - elseifCount) - endCount;

    // Deprecated FiveM patterns
    if (/\bCitizen\.CreateThread\b/.test(withoutStrings) || /\bCitizen\.Wait\b/.test(withoutStrings)) {
      diagnostics.push({
        id: `dep-citizen-${filePath}-${lineNo}`,
        code: 'DEPRECATED_CITIZEN_PREFIX',
        severity: 'info',
        category: 'deprecated',
        file: filePath,
        line: lineNo,
        message: 'Legacy Citizen.CreateThread / Citizen.Wait prefix used.',
        suggestion: 'Prefer modern CreateThread() and Wait() globals in cerulean+ manifests.',
      });
    }

    if (/\bwhile\s+true\s+do\b/.test(withoutStrings) && !lines.slice(i, i + 8).join('\n').includes('Wait(')) {
      diagnostics.push({
        id: `perf-loop-${filePath}-${lineNo}`,
        code: 'HOT_LOOP_NO_WAIT',
        severity: 'warning',
        category: 'syntax',
        file: filePath,
        line: lineNo,
        message: 'Infinite loop detected without an obvious Wait() yield within the next 8 lines.',
        suggestion: 'Ensure every while true loop yields with Wait(...) to prevent freezing the client or server thread.',
      });
    }
  }

  if (parenDepth !== 0) {
    diagnostics.push({
      id: `syn-paren-eof-${filePath}`,
      code: 'LUA_UNCLOSED_PAREN',
      severity: 'error',
      category: 'syntax',
      file: filePath,
      line: lines.length,
      message: `Unbalanced parentheses at EOF (delta: ${parenDepth}).`,
      suggestion: 'Verify all opening "(" have a matching ")".',
    });
  }
  if (braceDepth !== 0) {
    diagnostics.push({
      id: `syn-brace-eof-${filePath}`,
      code: 'LUA_UNCLOSED_BRACE',
      severity: 'error',
      category: 'syntax',
      file: filePath,
      line: lines.length,
      message: `Unbalanced table braces at EOF (delta: ${braceDepth}).`,
      suggestion: 'Verify all opening "{" have a matching "}".',
    });
  }
  if (blockBalance !== 0) {
    diagnostics.push({
      id: `syn-block-eof-${filePath}`,
      code: 'LUA_UNBALANCED_BLOCK',
      severity: 'warning',
      category: 'syntax',
      file: filePath,
      line: lines.length,
      message: `Potential unbalanced Lua block keywords (function/then/do vs end/until, delta: ${blockBalance}).`,
      suggestion: 'Run luac or FXServer parser to verify exact block matching (static heuristic cannot model all string/macro forms).',
    });
  }

  return diagnostics;
}

const FRAMEWORK_PATTERNS: { framework: FiveMFramework; re: RegExp; label: string }[] = [
  { framework: 'Qbox', re: /exports\.qbx_core|qbx_core|GetResourceState\(['"]qbx_core['"]\)/, label: 'qbx_core export or state check' },
  { framework: 'QBCore', re: /exports\['qb-core'\]|qb-core|QBCore\.Functions|GetCoreObject/, label: 'QBCore export or API usage' },
  { framework: 'ESX', re: /es_extended|esx:getSharedObject|ESX\.GetPlayerFromId|exports\['es_extended'\]/, label: 'ESX export or API usage' },
];

export function detectFrameworks(files: StudioProjectFile[], manifest: ParsedManifest): {
  detectedFrameworks: FiveMFramework[];
  primaryFramework: FiveMFramework;
  signals: { framework: FiveMFramework; evidence: string; file: string; line: number }[];
} {
  const signals: { framework: FiveMFramework; evidence: string; file: string; line: number }[] = [];
  const counts = new Map<FiveMFramework, number>();

  for (const dep of manifest.dependencies) {
    const low = dep.toLowerCase();
    if (low === 'qbx_core') {
      signals.push({ framework: 'Qbox', evidence: `manifest dependency '${dep}'`, file: manifest.path || 'fxmanifest.lua', line: 1 });
      counts.set('Qbox', (counts.get('Qbox') || 0) + 3);
    } else if (low === 'qb-core') {
      signals.push({ framework: 'QBCore', evidence: `manifest dependency '${dep}'`, file: manifest.path || 'fxmanifest.lua', line: 1 });
      counts.set('QBCore', (counts.get('QBCore') || 0) + 3);
    } else if (low === 'es_extended') {
      signals.push({ framework: 'ESX', evidence: `manifest dependency '${dep}'`, file: manifest.path || 'fxmanifest.lua', line: 1 });
      counts.set('ESX', (counts.get('ESX') || 0) + 3);
    }
  }

  for (const file of files) {
    if (!file.path.toLowerCase().endsWith('.lua')) continue;
    const lines = file.content.split(/\r?\n/);
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      if (line.trim().startsWith('--')) continue;
      for (const pat of FRAMEWORK_PATTERNS) {
        if (pat.re.test(line)) {
          signals.push({
            framework: pat.framework,
            evidence: pat.label,
            file: normalizePath(file.path),
            line: i + 1,
          });
          counts.set(pat.framework, (counts.get(pat.framework) || 0) + 1);
        }
      }
    }
  }

  const detectedFrameworks = Array.from(counts.keys()).sort(
    (a, b) => (counts.get(b) || 0) - (counts.get(a) || 0)
  );

  if (detectedFrameworks.length === 0) {
    return {
      detectedFrameworks: ['Standalone'],
      primaryFramework: 'Standalone',
      signals,
    };
  }

  return {
    detectedFrameworks,
    primaryFramework: detectedFrameworks[0],
    signals: signals.slice(0, 40),
  };
}

function buildDependencyGraph(
  resourceName: string,
  manifest: ParsedManifest,
  files: StudioProjectFile[],
  missingFiles: string[]
): { nodes: DependencyGraphNode[]; edges: DependencyGraphEdge[]; circularDetected: boolean } {
  const nodesMap = new Map<string, DependencyGraphNode>();
  const edges: DependencyGraphEdge[] = [];

  nodesMap.set(resourceName, { id: resourceName, label: resourceName, kind: 'resource' });

  const addDepNode = (dep: string, relation: DependencyGraphEdge['relation']) => {
    const cleanDep = dep.replace(/^@/, '').split('/')[0].trim();
    if (!cleanDep) return;
    const low = cleanDep.toLowerCase();
    let kind: DependencyGraphNode['kind'] = 'external';
    if (['qb-core', 'qbx_core', 'es_extended', 'vrp', 'ox_core'].includes(low)) kind = 'framework';
    else if (['oxmysql', 'mysql-async', 'ghmattimysql'].includes(low)) kind = 'database';
    else if (['ox_lib', 'ox_inventory', 'ox_target', 'qb-target', 'qb-inventory'].includes(low)) kind = 'library';

    if (!nodesMap.has(cleanDep)) {
      nodesMap.set(cleanDep, { id: cleanDep, label: cleanDep, kind });
    }
    if (!edges.some((e) => e.from === resourceName && e.to === cleanDep && e.relation === relation)) {
      edges.push({ from: resourceName, to: cleanDep, relation });
    }
  };

  for (const dep of manifest.dependencies) {
    addDepNode(dep, 'depends_on');
  }

  for (const shared of manifest.sharedScripts) {
    if (shared.startsWith('@')) {
      addDepNode(shared, 'shares_script');
    }
  }

  for (const file of files) {
    if (!file.path.toLowerCase().endsWith('.lua')) continue;
    const exportMatches = file.content.matchAll(/exports(?:\['([^']+)'\]|\.([a-zA-Z0-9_]+))/g);
    for (const m of exportMatches) {
      const target = m[1] || m[2];
      if (target && target !== resourceName) {
        addDepNode(target, 'uses_api');
      }
    }
    if (/\bMySQL\./.test(file.content) && !nodesMap.has('oxmysql')) {
      addDepNode('oxmysql', 'uses_api');
    }
  }

  for (const missing of missingFiles.slice(0, 10)) {
    const id = `missing:${missing}`;
    nodesMap.set(id, { id, label: missing, kind: 'missing' });
    edges.push({ from: resourceName, to: id, relation: 'missing_ref' });
  }

  const circularDetected = edges.some((e) => e.from === e.to);

  return {
    nodes: Array.from(nodesMap.values()),
    edges,
    circularDetected,
  };
}

function buildEscrowReport(manifest: ParsedManifest, files: StudioProjectFile[]): EscrowEligibilityReport {
  const lua54Configured = manifest.lua54?.toLowerCase() === 'yes';
  const modernVersions = new Set(['cerulean', 'bodacious', 'adamant']);
  const fxVersionModern = Boolean(manifest.fxVersion && modernVersions.has(manifest.fxVersion.toLowerCase()));

  const eligibleFiles: string[] = [];
  const unencryptedNuiFiles: string[] = [];
  const ignoredFiles: string[] = [];

  for (const file of files) {
    const norm = normalizePath(file.path);
    const low = norm.toLowerCase();
    const isIgnored = manifest.escrowIgnore.some((pat) => globMatches(pat, norm));
    if (isIgnored) {
      ignoredFiles.push(norm);
      continue;
    }
    if (low === 'fxmanifest.lua' || low === '__resource.lua' || low.endsWith('.md') || low.endsWith('.sql')) {
      ignoredFiles.push(norm);
      continue;
    }
    if (/\.(html|css|js|mjs|json|png|jpg|jpeg|svg|webp|woff2?)$/.test(low)) {
      unencryptedNuiFiles.push(norm);
      continue;
    }
    if (low.endsWith('.lua')) {
      eligibleFiles.push(norm);
    }
  }

  const notes: string[] = [
    'Cfx.re Asset Escrow eligibility is assessed statically. Actual encryption happens ONLY inside the official Cfx.re Portal.',
  ];
  if (unencryptedNuiFiles.length > 0) {
    notes.push(
      `NUI/web assets (${unencryptedNuiFiles.length} file(s)) such as HTML/CSS/JS are NOT encrypted by Cfx Asset Escrow — never store secrets in client or NUI files.`
    );
  }
  if (!lua54Configured) {
    notes.push(
      "lua54 'yes' is not set in fxmanifest.lua. Check current Cfx.re Asset Escrow documentation before publishing if targeting escrow encryption."
    );
  }
  if (!fxVersionModern) {
    notes.push("fx_version should be set to 'cerulean' (or another modern supported manifest version).");
  }

  return {
    lua54Configured,
    fxVersionModern,
    eligibleFiles,
    unencryptedNuiFiles,
    ignoredFiles,
    notes,
    status: fxVersionModern ? (lua54Configured ? 'PASS' : 'NEEDS REVIEW') : 'NEEDS REVIEW',
  };
}

export function analyzeFiveMResource(
  rawFiles: StudioProjectFile[],
  fallbackResourceName = 'untitled_resource'
): CompatibilityDoctorReport {
  const files: StudioProjectFile[] = rawFiles.map((f) => ({
    path: normalizePath(f.path),
    content: f.content,
    kind: f.kind || classifyResourceFile(f.path),
    sizeBytes: f.sizeBytes ?? Buffer.byteLength(f.content, 'utf8'),
  }));

  const manifest = parseFxManifest(files);
  const resourceName = manifest.name || fallbackResourceName;
  const diagnostics: StaticDiagnostic[] = [];
  const filePaths = files.map((f) => f.path);

  if (!manifest.found) {
    diagnostics.push({
      id: 'man-missing',
      code: 'MANIFEST_MISSING',
      severity: 'error',
      category: 'manifest',
      file: null,
      line: null,
      message: 'fxmanifest.lua is missing.',
      suggestion: 'Add a valid fxmanifest.lua defining fx_version, game, scripts, and dependencies.',
    });
  } else {
    if (!manifest.fxVersion) {
      diagnostics.push({
        id: 'man-fx-version',
        code: 'MANIFEST_FX_VERSION_MISSING',
        severity: 'error',
        category: 'manifest',
        file: manifest.path,
        line: 1,
        message: 'fx_version is missing from fxmanifest.lua.',
        suggestion: "Add fx_version 'cerulean' at the top of fxmanifest.lua.",
      });
    }
    if (manifest.games.length === 0) {
      diagnostics.push({
        id: 'man-game-missing',
        code: 'MANIFEST_GAME_MISSING',
        severity: 'error',
        category: 'manifest',
        file: manifest.path,
        line: 1,
        message: 'game target is missing from fxmanifest.lua.',
        suggestion: "Add game 'gta5' to fxmanifest.lua.",
      });
    }
    if (!manifest.version) {
      diagnostics.push({
        id: 'man-version-missing',
        code: 'MANIFEST_VERSION_MISSING',
        severity: 'warning',
        category: 'manifest',
        file: manifest.path,
        line: 1,
        message: 'Resource version metadata is missing.',
        suggestion: "Add version '1.0.0' using SemVer for clean release tracking.",
      });
    }
    if (!manifest.lua54) {
      diagnostics.push({
        id: 'man-lua54-absent',
        code: 'MANIFEST_LUA54_NOT_DECLARED',
        severity: 'info',
        category: 'escrow',
        file: manifest.path,
        line: 1,
        message: 'lua54 directive is not explicitly set.',
        suggestion: "Evaluate adding lua54 'yes' if your resource targets Lua 5.4 or Asset Escrow; test compatibility in FXServer.",
      });
    }
    for (const pw of manifest.parseWarnings) {
      diagnostics.push({
        id: `man-warn-${diagnostics.length}`,
        code: 'MANIFEST_WARNING',
        severity: 'warning',
        category: 'manifest',
        file: manifest.path,
        line: 1,
        message: pw,
        suggestion: 'Update manifest metadata to modern FiveM standards.',
      });
    }
  }

  // Verify declared scripts/files exist in package
  const declaredRefs = [
    ...manifest.clientScripts,
    ...manifest.serverScripts,
    ...manifest.sharedScripts,
    ...manifest.files,
    ...(manifest.uiPage ? [manifest.uiPage] : []),
  ];
  const missingFiles: string[] = [];
  const referencedSet = new Set<string>();
  if (manifest.path) referencedSet.add(manifest.path);

  for (const ref of declaredRefs) {
    if (ref.startsWith('@')) continue; // external resource import (e.g. @ox_lib/init.lua)
    const matched = filePaths.filter((fp) => globMatches(ref, fp));
    if (matched.length === 0) {
      missingFiles.push(ref);
      diagnostics.push({
        id: `miss-${ref}`,
        code: 'MANIFEST_MISSING_FILE',
        severity: 'error',
        category: 'missing_file',
        file: manifest.path,
        line: null,
        message: `Manifest references '${ref}', but no matching file exists in the resource.`,
        suggestion: 'Create the missing file or remove the broken entry from fxmanifest.lua.',
      });
    } else {
      for (const m of matched) referencedSet.add(m);
    }
  }

  // Detect unreferenced Lua/NUI files
  const unreferencedFiles = files
    .filter((f) => {
      const k = f.kind || classifyResourceFile(f.path);
      return !referencedSet.has(f.path) && k !== 'docs' && k !== 'sql' && k !== 'test' && f.path !== manifest.path;
    })
    .map((f) => f.path);

  if (unreferencedFiles.length > 0 && manifest.found) {
    diagnostics.push({
      id: 'struct-unreferenced',
      code: 'UNREFERENCED_FILES',
      severity: 'info',
      category: 'structure',
      file: manifest.path,
      line: null,
      message: `${unreferencedFiles.length} file(s) are present but not referenced by fxmanifest.lua: ${unreferencedFiles.slice(0, 5).join(', ')}.`,
      suggestion: 'Reference them in client_scripts/server_scripts/shared_scripts/files or remove unused leftovers.',
    });
  }

  // Check Lua syntax per file
  for (const file of files) {
    if (file.path.toLowerCase().endsWith('.lua') && file.path !== manifest.path) {
      diagnostics.push(...checkLuaStaticSyntax(file.path, file.content));
    }
  }

  const fw = detectFrameworks(files, manifest);
  const dependencyGraph = buildDependencyGraph(resourceName, manifest, files, missingFiles);
  const escrow = buildEscrowReport(manifest, files);

  const errorCount = diagnostics.filter((d) => d.severity === 'error').length;
  const warningCount = diagnostics.filter((d) => d.severity === 'warning').length;
  const infoCount = diagnostics.filter((d) => d.severity === 'info').length;
  const totalBytes = files.reduce((acc, f) => acc + (f.sizeBytes || 0), 0);

  let overallStatus: VerificationStatus = 'PASS';
  if (errorCount > 0) overallStatus = 'FAIL';
  else if (warningCount > 0) overallStatus = 'NEEDS REVIEW';

  const checks: CompatibilityDoctorReport['checks'] = [
    {
      label: 'Manifest Structure (fxmanifest.lua)',
      status: manifest.found && manifest.fxVersion && manifest.games.length > 0 ? 'PASS' : 'FAIL',
      detail: manifest.found
        ? `fx_version=${manifest.fxVersion || 'missing'}, games=${manifest.games.join(',') || 'missing'}, lua54=${manifest.lua54 || 'unset'}`
        : 'fxmanifest.lua not found',
    },
    {
      label: 'Referenced Files Integrity',
      status: missingFiles.length === 0 && manifest.found ? 'PASS' : 'FAIL',
      detail:
        missingFiles.length === 0
          ? 'All declared manifest file entries match uploaded files.'
          : `${missingFiles.length} missing reference(s): ${missingFiles.slice(0, 4).join(', ')}`,
    },
    {
      label: 'Static Lua Sanity Check',
      status: diagnostics.some((d) => d.category === 'syntax' && d.severity === 'error')
        ? 'FAIL'
        : diagnostics.some((d) => d.category === 'syntax' && d.severity === 'warning')
        ? 'NEEDS REVIEW'
        : 'PASS',
      detail: 'Delimiter, block keyword, and loop-yield heuristic check (not a substitute for FXServer execution).',
    },
    {
      label: 'Framework Compatibility Hint',
      status: fw.detectedFrameworks.length > 0 ? 'PASS' : 'NEEDS REVIEW',
      detail: `Detected: ${fw.detectedFrameworks.join(', ')} (${fw.signals.length} evidence signal(s)).`,
    },
    {
      label: 'Cfx.re Asset Escrow Readiness (Static)',
      status: escrow.status,
      detail: `${escrow.eligibleFiles.length} Lua candidate(s), ${escrow.unencryptedNuiFiles.length} unencrypted NUI/web file(s).`,
    },
    {
      label: 'FXServer Boot & Runtime Test',
      status: 'NOT TESTED',
      detail: 'No FXServer runtime attached. Run via Local Test Agent before claiming Verified.',
    },
    {
      label: 'FiveM Client In-Game Test',
      status: 'NOT TESTED',
      detail: 'In-game NUI/gameplay/resmon testing requires a real FiveM Client session.',
    },
  ];

  return {
    resourceName,
    version: manifest.version,
    detectedFrameworks: fw.detectedFrameworks,
    primaryFramework: fw.primaryFramework,
    frameworkSignals: fw.signals,
    overallStatus,
    summary: {
      errors: errorCount,
      warnings: warningCount,
      info: infoCount,
      filesAnalyzed: files.length,
      totalBytes,
    },
    manifest,
    missingFiles,
    unreferencedFiles,
    diagnostics,
    dependencyGraph,
    escrow,
    checks,
    runtimeNotice:
      'Static analysis only. FXServer boot, live database migrations, OneSync synchronization, and FiveM Client gameplay are NOT verified by this scan.',
    analyzedAt: new Date().toISOString(),
  };
}
