import type { StudioProjectFile, VerificationStatus } from './types.ts';

export interface PerformanceFinding {
  id: string;
  ruleId: string;
  severity: 'High' | 'Medium' | 'Low';
  file: string;
  line: number;
  snippet: string;
  impact: string;
  recommendation: string;
}

export interface ResmonEntry {
  resource: string;
  cpuMs: number;
  memoryMb: number | null;
  status: 'ok' | 'elevated' | 'critical';
}

export interface PerformanceLabReport {
  overallStatus: VerificationStatus;
  score: number;
  staticFindings: PerformanceFinding[];
  resmonEntries: ResmonEntry[];
  hotLoopsDetected: number;
  unthrottledWaits: number;
  heavyPoolScans: number;
  analyzedAt: string;
  runtimeNote: string;
}

/**
 * Analyzes Lua files for common FXServer tick/frame performance hazards
 * and optionally parses pasted FXServer `resmon` / profiler log output.
 */
export function analyzePerformance(
  files: StudioProjectFile[],
  resmonLog = ''
): PerformanceLabReport {
  const staticFindings: PerformanceFinding[] = [];
  let hotLoopsDetected = 0;
  let unthrottledWaits = 0;
  let heavyPoolScans = 0;

  for (const file of files) {
    if (!file.path.toLowerCase().endsWith('.lua')) continue;
    const lines = file.content.split(/\r?\n/);

    for (let i = 0; i < lines.length; i += 1) {
      const raw = lines[i];
      const trimmed = raw.trim();
      if (trimmed.startsWith('--')) continue;

      if (/\b(?:Citizen\.)?Wait\s*\(\s*0\s*\)/.test(trimmed)) {
        unthrottledWaits += 1;
        staticFindings.push({
          id: `perf-${file.path}-${i + 1}-wait0`,
          ruleId: 'UNTHROTTLED_WAIT_ZERO',
          severity: 'High',
          file: file.path,
          line: i + 1,
          snippet: trimmed.slice(0, 120),
          impact: 'Runs every single frame/tick, increasing idle client/server resmon time.',
          recommendation: 'Increase sleep duration (e.g., Wait(250)–Wait(1000)) when player is idle or out of range.',
        });
      }

      if (/\bwhile\s+true\s+do\b/.test(trimmed)) {
        const windowText = lines.slice(i, Math.min(lines.length, i + 15)).join('\n');
        hotLoopsDetected += 1;
        if (!/\b(?:Citizen\.)?Wait\s*\(/.test(windowText)) {
          staticFindings.push({
            id: `perf-${file.path}-${i + 1}-nowait`,
            ruleId: 'INFINITE_LOOP_MISSING_WAIT',
            severity: 'High',
            file: file.path,
            line: i + 1,
            snippet: trimmed.slice(0, 120),
            impact: 'Potentially freezes the Lua thread and crashes FXServer tick watchdog.',
            recommendation: 'Add Wait(...) inside every loop or convert to event-driven execution.',
          });
        }
      }

      if (/\bGetGamePool\s*\(/.test(trimmed)) {
        heavyPoolScans += 1;
        staticFindings.push({
          id: `perf-${file.path}-${i + 1}-pool`,
          ruleId: 'GAME_POOL_ENUMERATION',
          severity: 'Medium',
          file: file.path,
          line: i + 1,
          snippet: trimmed.slice(0, 120),
          impact: 'Enumerating all world entities is expensive if called frequently inside loops.',
          recommendation: 'Cache results or run strictly on low-frequency intervals (Wait(1000)+).',
        });
      }

      if (/\bTrigger(?:Server|Client)Event\s*\(/.test(trimmed)) {
        const prev = lines.slice(Math.max(0, i - 6), i).join('\n');
        if (/\bwhile\s+true\s+do\b|\bfor\s+.+\s+do\b/.test(prev) && /\bWait\s*\(\s*0\s*\)/.test(prev)) {
          staticFindings.push({
            id: `perf-${file.path}-${i + 1}-netflood`,
            ruleId: 'NET_EVENT_IN_HOT_LOOP',
            severity: 'High',
            file: file.path,
            line: i + 1,
            snippet: trimmed.slice(0, 120),
            impact: 'Sends excessive network messages every frame and saturates server bandwidth.',
            recommendation: 'Throttle network triggers using state diffs or cooldown timers.',
          });
        }
      }
    }
  }

  // Parse pasted resmon lines like: "my_resource   0.18 ms   4.2 MiB" or "sq_bridge: 0.01ms"
  const resmonEntries: ResmonEntry[] = [];
  if (resmonLog.trim()) {
    const lineRe = /^\s*([a-zA-Z0-9_.-]+)\s*[:|\t ]+\s*([0-9]+(?:\.[0-9]+)?)\s*ms(?:\s+([0-9]+(?:\.[0-9]+)?)\s*(?:mb|mib))?/i;
    for (const line of resmonLog.split(/\r?\n/)) {
      const m = line.match(lineRe);
      if (!m) continue;
      const cpuMs = Number(m[2]);
      const memoryMb = m[3] !== undefined ? Number(m[3]) : null;
      const status: ResmonEntry['status'] =
        cpuMs >= 0.5 ? 'critical' : cpuMs >= 0.15 ? 'elevated' : 'ok';
      resmonEntries.push({ resource: m[1], cpuMs, memoryMb, status });
    }
  }

  const highCount = staticFindings.filter((f) => f.severity === 'High').length;
  const medCount = staticFindings.filter((f) => f.severity === 'Medium').length;
  const critResmon = resmonEntries.filter((r) => r.status === 'critical').length;
  const penalty = highCount * 18 + medCount * 8 + critResmon * 20;
  const score = Math.max(0, 100 - penalty);

  const overallStatus: VerificationStatus =
    highCount > 0 || critResmon > 0
      ? 'NEEDS REVIEW'
      : staticFindings.length > 0
      ? 'NEEDS REVIEW'
      : 'PASS';

  return {
    overallStatus,
    score,
    staticFindings,
    resmonEntries,
    hotLoopsDetected,
    unthrottledWaits,
    heavyPoolScans,
    analyzedAt: new Date().toISOString(),
    runtimeNote:
      resmonEntries.length > 0
        ? `Parsed ${resmonEntries.length} resmon log sample(s) alongside static Lua tick analysis.`
        : 'Static Lua analysis only. Paste FXServer resmon output or connect Desktop Agent for live runtime metrics.',
  };
}
