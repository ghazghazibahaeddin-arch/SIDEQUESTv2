import {
  buildResult,
  splitLines,
  stripLuaComments,
  type ToolFinding,
  type ToolRunnerSpec,
} from './types.ts';

const SAMPLE_RESMON_LUA = `CreateThread(function()
    while true do
        Wait(0)
        local ped = PlayerPedId()
        local coords = GetEntityCoords(ped)
        local dist = #(coords - Config.MarkerPos)
        DrawMarker(1, Config.MarkerPos.x, Config.MarkerPos.y, Config.MarkerPos.z, 0,0,0, 0,0,0, 1.0,1.0,1.0, 255,0,0, 100, false, false, 2)
        if dist < 2.0 and IsControlJustReleased(0, 38) then
            TriggerServerEvent('job:start')
        end
    end
end)`;

function runResmonPerfLab(input: string) {
  const lines = splitLines(input);
  const findings: ToolFinding[] = [];
  let wait0 = 0;
  let drawCalls = 0;
  let heavyNatives = 0;

  lines.forEach((raw, idx) => {
    const lineNo = idx + 1;
    const line = stripLuaComments(raw);
    if (/\b(?:Citizen\.)?Wait\s*\(\s*0\s*\)/.test(line)) {
      wait0++;
      findings.push({
        id: `PERF-W0-${lineNo}`,
        severity: 'high',
        line: lineNo,
        rule: 'unconditional-wait-zero',
        title: 'Wait(0) frame loop detected',
        message: 'Running every single frame adds constant client resmon cost (~0.05–0.30 ms per loop).',
        fix: 'Use an adaptive `local sleep = 1000` default and only drop to `sleep = 0` when the player is near the target.',
      });
    }
    if (/DrawMarker|DrawText3D|BeginTextCommandDisplayText/i.test(line)) {
      drawCalls++;
    }
    if (/GetGamePool|GetActivePlayers|GetEntityCoords\s*\(\s*PlayerPedId\(\)\s*\)/i.test(line)) {
      heavyNatives++;
      if (wait0 > 0) {
        findings.push({
          id: `PERF-NAT-${lineNo}`,
          severity: 'medium',
          line: lineNo,
          rule: 'heavy-native-in-tick',
          title: 'Repeated entity/pool lookup inside tight loop',
          message: 'Recomputing `PlayerPedId()` or scanning game pools every frame wastes CPU cycles.',
          fix: 'Cache `ped`/`coords` via `lib.cache` or refresh every 500–1000 ms outside the draw block.',
        });
      }
    }
  });

  const estMs = Number((wait0 * 0.08 + drawCalls * 0.05 + heavyNatives * 0.04).toFixed(2));
  if (findings.length === 0) {
    findings.push({
      id: 'PERF-PASS',
      severity: 'pass',
      rule: 'resmon-healthy',
      title: 'No hot Wait(0) loops detected',
      message: 'Script stays idle-friendly without frame-locked polling.',
    });
  }

  return buildResult(
    `Estimated client tick footprint: ~${estMs.toFixed(2)} ms (${wait0} Wait(0) loop(s), ${drawCalls} draw call(s)).`,
    findings,
    [
      { label: 'Est. Resmon', value: `${estMs.toFixed(2)} ms`, tone: estMs <= 0.05 ? 'good' : estMs <= 0.15 ? 'warn' : 'bad' },
      { label: 'Wait(0) Loops', value: wait0, tone: wait0 > 0 ? 'warn' : 'good' },
      { label: 'Draw Calls', value: drawCalls, tone: 'neutral' },
    ],
    [
      'Prefer `ox_target` / `ox_lib` zones over continuous `Wait(0)` distance checks.',
      'Cache `PlayerPedId()` instead of invoking it repeatedly per frame.',
    ]
  );
}

const SAMPLE_TICK_BASE = `my_garage: 0.04ms
my_hud: 0.08ms
my_jobs: 0.03ms
my_inventory: 0.06ms`;

const SAMPLE_TICK_NEW = `my_garage: 0.11ms
my_hud: 0.07ms
my_jobs: 0.09ms
my_inventory: 0.06ms`;

function parseResmonMap(txt: string): Map<string, number> {
  const m = new Map<string, number>();
  splitLines(txt).forEach((line) => {
    const match = line.match(/^\s*([A-Za-z0-9_.-]+)\s*[:=]\s*([\d.]+)\s*(?:ms)?/i);
    if (match) m.set(match[1], Number(match[2]));
  });
  return m;
}

function runTickRegressionComparator(input: string, secondary?: string) {
  const base = parseResmonMap(input);
  const curr = parseResmonMap(secondary || '');
  const findings: ToolFinding[] = [];
  let regressions = 0;

  for (const [res, after] of curr.entries()) {
    const before = base.get(res);
    if (before === undefined) continue;
    const delta = Number((after - before).toFixed(3));
    if (delta > 0.02) {
      regressions++;
      findings.push({
        id: `REG-${res}`,
        severity: delta >= 0.08 ? 'high' : 'medium',
        rule: 'tick-regression',
        title: `${res} regressed by +${delta.toFixed(2)} ms (${before.toFixed(2)} -> ${after.toFixed(2)} ms)`,
        message: 'Measurable resmon increase exceeds the 0.02 ms tolerance threshold.',
        fix: 'Inspect recent commits for new `Wait(0)` loops, NUI updates, or synchronous SQL calls.',
      });
    } else if (delta < -0.005) {
      findings.push({
        id: `IMP-${res}`,
        severity: 'pass',
        rule: 'tick-improved',
        title: `${res} improved by ${delta.toFixed(2)} ms (${before.toFixed(2)} -> ${after.toFixed(2)} ms)`,
        message: 'Performance optimization verified against baseline snapshot.',
      });
    }
  }

  if (curr.size === 0) {
    findings.push({ id: 'REG-INFO', severity: 'info', title: 'Add a second snapshot to compare', message: 'Provide `resource: 0.05ms` lines in both inputs to compute regressions.' });
  }

  return buildResult(
    `Compared ${curr.size} resource(s): ${regressions} tick regression(s) detected.`,
    findings,
    [
      { label: 'Compared Resources', value: curr.size, tone: 'neutral' },
      { label: 'Regressions', value: regressions, tone: regressions > 0 ? 'bad' : 'good' },
      { label: 'Total Base ms', value: Array.from(base.values()).reduce((a, b) => a + b, 0).toFixed(2), tone: 'neutral' },
      { label: 'Total New ms', value: Array.from(curr.values()).reduce((a, b) => a + b, 0).toFixed(2), tone: 'neutral' },
    ],
    ['Fail PR checks when any single resource jumps by more than +0.05 ms idle resmon.']
  );
}

const SAMPLE_NET_BW = `TriggerClientEvent('hud:syncCoords', -1, coords, heading, speed) -- 10hz
TriggerClientEvent('dispatch:alert', -1, fullAlertPayload) -- 1hz
TriggerServerEvent('voice:state', talking) -- 2hz`;

function runNetEventBandwidthEstimator(input: string) {
  const lines = splitLines(input);
  const findings: ToolFinding[] = [];
  let totalBroadcastKBps = 0;
  const assumedPlayers = 64;

  lines.forEach((raw, idx) => {
    const lineNo = idx + 1;
    const match = raw.match(/Trigger(Client|Server)Event\s*\(\s*['"]([^'"]+)['"]/);
    if (!match) return;
    const isBroadcast = /,\s*-1\s*[,)]/.test(raw);
    const hzMatch = raw.match(/(\d+(?:\.\d+)?)\s*hz/i);
    const hz = hzMatch ? Number(hzMatch[1]) : 1;
    const estBytes = 64 + match[2].length + (raw.length * 2);
    const kbps = (estBytes * hz * (isBroadcast ? assumedPlayers : 1)) / 1024;
    totalBroadcastKBps += kbps;

    if (isBroadcast && hz >= 5) {
      findings.push({
        id: `BW-${lineNo}`,
        severity: 'critical',
        line: lineNo,
        rule: 'high-freq-broadcast',
        title: `Global (-1) broadcast "${match[2]}" at ${hz} Hz (~${kbps.toFixed(1)} KB/s @ 64p)`,
        message: 'Broadcasting high-frequency events to all players scales quadratically (O(n^2)).',
        fix: 'Use OneSync state bags, target only nearby players, or throttle updates to 0.5–1 Hz.',
      });
    } else if (isBroadcast) {
      findings.push({
        id: `BW-GLOB-${lineNo}`,
        severity: 'medium',
        line: lineNo,
        rule: 'global-broadcast',
        title: `Global broadcast "${match[2]}" targets all ${assumedPlayers} slots (~${kbps.toFixed(1)} KB/s)`,
        message: 'Consider scoping delivery strictly to players in the same bucket or radius.',
      });
    }
  });

  if (findings.length === 0) {
    findings.push({ id: 'BW-PASS', severity: 'pass', title: 'Low network bandwidth profile', message: 'No high-frequency `-1` broadcasts detected.' });
  }

  return buildResult(
    `Estimated outbound load @ ${assumedPlayers} players: ~${totalBroadcastKBps.toFixed(1)} KB/s.`,
    findings,
    [
      { label: 'Est. Load (64p)', value: `${totalBroadcastKBps.toFixed(1)} KB/s`, tone: totalBroadcastKBps > 50 ? 'bad' : 'good' },
      { label: 'High-Freq Broadcasts', value: findings.filter((f) => f.rule === 'high-freq-broadcast').length, tone: findings.some((f) => f.rule === 'high-freq-broadcast') ? 'bad' : 'good' },
    ],
    ['Prefer `GlobalState` / entity state bags for shared replicated state instead of repeated `TriggerClientEvent(-1, ...)`.']
  );
}

const SAMPLE_NUI_BUDGET = `asset: ui/dist/app.js, size_kb: 920
asset: ui/dist/hero.png, size_kb: 2450
asset: ui/dist/icons.svg, size_kb: 340
SendNUIMessage rate: 60hz`;

function runNuiFrameBudgetAuditor(input: string) {
  const findings: ToolFinding[] = [];
  let totalKb = 0;
  let hz = 0;

  splitLines(input).forEach((line, idx) => {
    const asset = line.match(/asset:\s*([^,]+),\s*size_kb:\s*(\d+)/i);
    if (asset) {
      const kb = Number(asset[2]);
      totalKb += kb;
      if (kb > 500) {
        findings.push({
          id: `NUI-SZ-${idx + 1}`,
          severity: kb > 1500 ? 'high' : 'medium',
          line: idx + 1,
          rule: 'oversized-nui-asset',
          title: `Heavy NUI asset "${asset[1].trim()}" (${kb} KB)`,
          message: 'Large CEF bundles and images slow resource load and spike GPU memory.',
          fix: 'Compress images to WebP/AVIF, code-split JS bundles, and target < 500 KB per asset.',
        });
      }
    }
    const rate = line.match(/(\d+)\s*hz/i);
    if (rate) {
      hz = Number(rate[1]);
      if (hz > 15) {
        findings.push({
          id: `NUI-HZ-${idx + 1}`,
          severity: 'high',
          line: idx + 1,
          rule: 'high-sendnui-rate',
          title: `SendNUIMessage rate ${hz} Hz exceeds smooth CEF budget`,
          message: 'Serializing JSON to Chromium 60x/sec causes micro-stutters and frame drops.',
          fix: 'Throttle HUD pushes to 5–10 Hz or send only on value delta changes.',
        });
      }
    }
  });

  if (findings.length === 0) {
    findings.push({ id: 'NUI-BGT-PASS', severity: 'pass', title: 'NUI asset and message budgets look healthy', message: `Total assets: ${totalKb} KB.` });
  }

  return buildResult(
    `Total NUI bundle: ${totalKb.toLocaleString()} KB; push rate: ${hz || 'unspecified'} Hz.`,
    findings,
    [
      { label: 'Total NUI Size', value: `${totalKb} KB`, tone: totalKb > 2000 ? 'bad' : totalKb > 1000 ? 'warn' : 'good' },
      { label: 'Push Rate', value: hz ? `${hz} Hz` : 'N/A', tone: hz > 15 ? 'bad' : 'good' },
    ],
    ['Target under 1.5 MB total NUI footprint and push UI diffs only when values change.']
  );
}

const SAMPLE_PROFILER_JSON = JSON.stringify([
  { name: 'tick:my_hud', ms: 1.82 },
  { name: 'db:loadInventory', ms: 14.4 },
  { name: 'tick:my_garage', ms: 0.45 },
  { name: 'net:syncPlayers', ms: 6.2 },
], null, 2);

function runProfilerJsonVisualizer(input: string) {
  let entries: Array<{ name: string; ms: number }> = [];
  const findings: ToolFinding[] = [];
  try {
    const parsed = JSON.parse(input);
    const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.frames) ? parsed.frames : [];
    entries = list
      .map((x: Record<string, unknown>) => ({ name: String(x.name || x.label || 'frame'), ms: Number(x.ms || x.durationMs || 0) }))
      .filter((x: { ms: number }) => Number.isFinite(x.ms))
      .sort((a: { ms: number }, b: { ms: number }) => b.ms - a.ms);
  } catch {
    findings.push({ id: 'PROF-ERR', severity: 'high', rule: 'invalid-json', title: 'Invalid profiler JSON payload', message: 'Provide a JSON array of `{ "name": "...", "ms": 1.2 }` frames.' });
  }

  const maxMs = entries[0]?.ms || 1;
  const chart = entries.map((e) => {
    const bars = Math.max(1, Math.round((e.ms / maxMs) * 28));
    return `${e.name.padEnd(22)} | ${'█'.repeat(bars)} ${e.ms.toFixed(2)} ms`;
  });

  entries.filter((e) => e.ms >= 5).forEach((e, i) => {
    findings.push({
      id: `PROF-HOT-${i + 1}`,
      severity: e.ms >= 10 ? 'high' : 'medium',
      rule: 'slow-frame-span',
      title: `Slow span "${e.name}" took ${e.ms.toFixed(2)} ms`,
      message: 'Spans above 5 ms consume a major share of a 16.6 ms (60 FPS) or server tick budget.',
      fix: 'Move synchronous work off the hot path or cache expensive lookups.',
    });
  });

  if (entries.length > 0 && findings.length === 0) {
    findings.push({ id: 'PROF-PASS', severity: 'pass', title: 'All profiler spans under 5 ms', message: `Analyzed ${entries.length} spans.` });
  }

  return buildResult(
    `Ranked ${entries.length} profiler span(s). Top hotspot: ${entries[0] ? `${entries[0].name} (${entries[0].ms.toFixed(2)} ms)` : 'none'}.`,
    findings,
    [
      { label: 'Spans Parsed', value: entries.length, tone: 'neutral' },
      { label: 'Top Span', value: entries[0] ? `${entries[0].ms.toFixed(2)} ms` : '0 ms', tone: maxMs >= 10 ? 'bad' : 'good' },
      { label: 'Total ms', value: entries.reduce((s, e) => s + e.ms, 0).toFixed(2), tone: 'neutral' },
    ],
    ['Use FiveM `profiler record 500` and focus optimization on the top 3 spans first.'],
    {
      label: 'ASCII Hotspot Flame Summary',
      filename: 'profiler_ranking.txt',
      output: chart.join('\n') || 'No entries',
    }
  );
}

const SAMPLE_MEMLEAK_LUA = `local playerCache = {}
local spawnedProps = {}

RegisterNetEvent('job:init', function()
    local src = source
    playerCache[src] = { started = os.time(), data = {} }
    local obj = CreateObject(model, x, y, z, true, true, false)
    table.insert(spawnedProps, obj)
end)

AddEventHandler('my_event', function()
    CreateThread(function()
        while true do Wait(1000) end
    end)
end)`;

function runMemoryLeakDetector(input: string) {
  const findings: ToolFinding[] = [];
  const hasDroppedCleanup = /playerDropped/.test(input);
  const hasResourceStop = /onResourceStop/.test(input);
  const cachesBySrc = /\[\s*(?:src|source)\s*\]\s*=/.test(input);
  const createsEntities = /CreateObject|CreateVehicle|CreatePed|AddBlipForCoord/.test(input);
  const deletesEntities = /DeleteEntity|DeleteObject|DeleteVehicle|RemoveBlip/.test(input);
  const threadInEvent = /AddEventHandler[\s\S]{0,120}CreateThread\s*\(\s*function[\s\S]{0,120}while\s+true/.test(input);

  if (cachesBySrc && !hasDroppedCleanup) {
    findings.push({
      id: 'MEM-SRC',
      severity: 'high',
      rule: 'unbounded-player-cache',
      title: 'Per-player cache table missing playerDropped cleanup',
      message: 'Entries keyed by `source` accumulate forever as players join and leave over days of uptime.',
      fix: 'Add `AddEventHandler("playerDropped", function() playerCache[source] = nil end)`.',
    });
  }
  if (createsEntities && !deletesEntities && !hasResourceStop) {
    findings.push({
      id: 'MEM-ENT',
      severity: 'medium',
      rule: 'orphan-entities',
      title: 'Spawns entities/blips without DeleteEntity or onResourceStop cleanup',
      message: 'Restarts and repeated triggers leave orphaned world objects and eat entity pool slots.',
      fix: 'Track spawned handles and clean them up inside `onResourceStop`.',
    });
  }
  if (threadInEvent) {
    findings.push({
      id: 'MEM-THR',
      severity: 'critical',
      rule: 'infinite-thread-in-handler',
      title: 'Infinite while-true CreateThread spawned inside event handler',
      message: 'Every event invocation creates another permanent thread that never terminates.',
      fix: 'Add an exit flag/condition or consolidate into a single top-level worker thread.',
    });
  }

  if (findings.length === 0) {
    findings.push({ id: 'MEM-PASS', severity: 'pass', title: 'No obvious Lua memory leak patterns detected', message: 'Lifecycle cleanups look reasonable.' });
  }

  return buildResult(
    `Memory leak scan complete: ${findings.filter((f) => f.severity !== 'pass').length} retention risk(s) detected.`,
    findings,
    [
      { label: 'playerDropped Cleanup', value: hasDroppedCleanup ? 'Present' : 'Missing', tone: hasDroppedCleanup ? 'good' : 'warn' },
      { label: 'onResourceStop Cleanup', value: hasResourceStop ? 'Present' : 'Missing', tone: hasResourceStop ? 'good' : 'warn' },
      { label: 'Leak Risks', value: findings.filter((f) => f.severity !== 'pass').length, tone: findings.some((f) => f.severity === 'critical') ? 'bad' : 'good' },
    ],
    ['Every table indexed by `source` or `entity` must have a matching nil-assignment on disconnect/stop.']
  );
}

const SAMPLE_STARTUP_LOG = `[    0] Started resource oxmysql (124ms)
[  124] Started resource qb-core (410ms)
[  534] Started resource custom_cars_pack (4820ms)
[ 5354] Started resource city_mlo_bundle (3190ms)
[ 8544] Started resource my_jobs (95ms)`;

function runStartupBottleneckRanker(input: string) {
  const entries: Array<{ name: string; ms: number }> = [];
  const findings: ToolFinding[] = [];

  splitLines(input).forEach((line) => {
    const m = line.match(/Started resource\s+([A-Za-z0-9_.-]+)\s*\((\d+)\s*ms\)/i);
    if (m) entries.push({ name: m[1], ms: Number(m[2]) });
  });

  entries.sort((a, b) => b.ms - a.ms);
  const totalMs = entries.reduce((s, e) => s + e.ms, 0);

  entries.filter((e) => e.ms >= 1500).forEach((e, idx) => {
    findings.push({
      id: `BOOT-${idx + 1}`,
      severity: e.ms >= 4000 ? 'high' : 'medium',
      rule: 'slow-resource-start',
      title: `Slow startup: ${e.name} took ${(e.ms / 1000).toFixed(2)}s`,
      message: 'Heavy streaming assets or blocking DB migrations delay boot and reconnect times.',
      fix: 'Split oversized stream packs, optimize YTD/YDR textures, and defer non-critical init work.',
    });
  });

  if (entries.length === 0) {
    findings.push({ id: 'BOOT-NONE', severity: 'info', title: 'No resource startup timings matched', message: 'Paste log lines matching `Started resource <name> (<ms>ms)`.' });
  } else if (findings.length === 0) {
    findings.push({ id: 'BOOT-PASS', severity: 'pass', title: 'All resources booted under 1.5s', message: `Total boot time: ${(totalMs / 1000).toFixed(2)}s.` });
  }

  return buildResult(
    `Ranked ${entries.length} resource(s). Total boot time: ${(totalMs / 1000).toFixed(2)}s.`,
    findings,
    [
      { label: 'Resources', value: entries.length, tone: 'neutral' },
      { label: 'Total Boot', value: `${(totalMs / 1000).toFixed(2)}s`, tone: totalMs > 10000 ? 'warn' : 'good' },
      { label: 'Slowest', value: entries[0] ? `${entries[0].name} (${entries[0].ms}ms)` : 'N/A', tone: entries[0]?.ms >= 3000 ? 'bad' : 'good' },
    ],
    ['Audit stream folder sizes on the top 3 slowest-starting resources first.'],
    {
      label: 'Startup Time Ranking',
      filename: 'startup_ranking.txt',
      output: entries.map((e, i) => `${i + 1}. ${e.name} — ${e.ms} ms`).join('\n'),
    }
  );
}

const SAMPLE_DIST_LOOP = `CreateThread(function()
    while true do
        Wait(0)
        local pCoords = GetEntityCoords(PlayerPedId())
        for _, shop in pairs(Config.Shops) do
            local d = Vdist(pCoords.x, pCoords.y, pCoords.z, shop.x, shop.y, shop.z)
            if d < 15.0 then
                DrawMarker(1, shop.x, shop.y, shop.z, 0,0,0, 0,0,0, 1,1,1, 0,255,0, 100, false, false, 2)
            end
        end
    end
end)`;

function runDistanceLoopOptimizer(input: string) {
  const hasVdist = /\b(?:Vdist|GetDistanceBetweenCoords)\s*\(/.test(input);
  const hasWait0 = /\bWait\s*\(\s*0\s*\)/.test(input);
  const hasAdaptiveSleep = /\blocal\s+sleep\s*=/.test(input);
  const findings: ToolFinding[] = [];

  if (hasVdist) {
    findings.push({
      id: 'DIST-VDIST',
      severity: 'medium',
      rule: 'legacy-vdist',
      title: 'Uses Vdist() / GetDistanceBetweenCoords() native',
      message: 'Vector math `#(a - b)` runs natively inside Lua without native call overhead.',
      fix: 'Replace `Vdist(x1,y1,z1, x2,y2,z2)` with `#(vec3(x1,y1,z1) - vec3(x2,y2,z2))`.',
    });
  }
  if (hasWait0 && !hasAdaptiveSleep) {
    findings.push({
      id: 'DIST-SLEEP',
      severity: 'high',
      rule: 'fixed-wait-zero',
      title: 'Fixed Wait(0) without adaptive sleep backoff',
      message: 'Distance checks run at full frame rate even when the player is kilometers away.',
      fix: 'Start with `local sleep = 1000`, drop to `sleep = 0` only when within interaction range.',
    });
  }
  if (findings.length === 0) {
    findings.push({ id: 'DIST-PASS', severity: 'pass', title: 'Distance loop uses modern sleep/vector patterns', message: 'No fixed Wait(0) or legacy Vdist calls detected.' });
  }

  return buildResult(
    `Distance loop analysis: ${findings.filter((f) => f.severity !== 'pass').length} optimization(s) recommended.`,
    findings,
    [
      { label: 'Adaptive Sleep', value: hasAdaptiveSleep ? 'Yes' : 'No', tone: hasAdaptiveSleep ? 'good' : 'warn' },
      { label: 'Legacy Vdist', value: hasVdist ? 'Yes' : 'No', tone: hasVdist ? 'warn' : 'good' },
    ],
    ['Use `#(a - b)` for distance math and migrate static shop/marker zones to `ox_lib` `lib.zones` or `ox_target`.'],
    {
      label: 'Adaptive Sleep Rewrite Template',
      filename: 'adaptive_distance_loop.lua',
      output: `CreateThread(function()\n    while true do\n        local sleep = 1000\n        local pCoords = GetEntityCoords(PlayerPedId())\n        for i = 1, #Config.Shops do\n            local shop = Config.Shops[i]\n            local dist = #(pCoords - shop.coords)\n            if dist < 15.0 then\n                sleep = 0\n                DrawMarker(1, shop.coords.x, shop.coords.y, shop.coords.z, 0,0,0, 0,0,0, 1,1,1, 0,255,0, 100, false, false, 2)\n            end\n        end\n        Wait(sleep)\n    end\nend)`,
    }
  );
}

const SAMPLE_DB_FREQ = `for _, player in ipairs(players) do
    local rows = MySQL.query.await('SELECT * FROM player_stats WHERE id = ?', { player.id })
    MySQL.update('UPDATE player_stats SET seen = NOW() WHERE id = ?', { player.id })
end`;

function runDbQueryFrequencyProfiler(input: string) {
  const findings: ToolFinding[] = [];
  const hasLoop = /\b(?:for|while|repeat)\b/.test(input);
  const queryMatches = input.match(/MySQL\.[A-Za-z.]+/g) || [];
  const hasQueryInLoop = /\bfor\b[\s\S]{0,240}MySQL\./.test(input);

  if (hasQueryInLoop) {
    findings.push({
      id: 'DBFREQ-NPLUS1',
      severity: 'critical',
      rule: 'n-plus-one-query',
      title: 'N+1 database query pattern detected inside a loop',
      message: 'Executing SQL queries per player/item causes connection pool exhaustion under full server load.',
      fix: 'Batch reads with `WHERE id IN (?)` and batch writes with `MySQL.prepare` or a single transaction.',
    });
  } else if (queryMatches.length > 5) {
    findings.push({
      id: 'DBFREQ-MANY',
      severity: 'medium',
      rule: 'high-query-count',
      title: `${queryMatches.length} database calls in a single snippet`,
      message: 'Consider caching read-heavy config/metadata tables in memory with TTL.',
    });
  } else {
    findings.push({ id: 'DBFREQ-PASS', severity: 'pass', title: 'No N+1 DB loop detected', message: `Observed ${queryMatches.length} MySQL call(s).` });
  }

  return buildResult(
    `DB frequency audit found ${queryMatches.length} query call(s) (loop present: ${hasLoop ? 'yes' : 'no'}).`,
    findings,
    [
      { label: 'MySQL Calls', value: queryMatches.length, tone: 'neutral' },
      { label: 'N+1 Risk', value: hasQueryInLoop ? 'Detected' : 'None', tone: hasQueryInLoop ? 'bad' : 'good' },
    ],
    ['Replace per-iteration SELECTs with a single `IN (...)` query and in-memory map lookup.']
  );
}

const SAMPLE_PERF_BUDGET_CFG = `max_idle_ms: 0.05
max_active_ms: 0.25
max_nui_kb: 1500
max_startup_ms: 2000
actual_idle_ms: 0.08
actual_active_ms: 0.19
actual_nui_kb: 2100
actual_startup_ms: 1450`;

function runPerfBudgetCiGate(input: string) {
  const vals = new Map<string, number>();
  splitLines(input).forEach((line) => {
    const m = line.match(/^\s*([A-Za-z0-9_]+)\s*[:=]\s*([\d.]+)/);
    if (m) vals.set(m[1].toLowerCase(), Number(m[2]));
  });

  const checks: Array<[string, string, string]> = [
    ['actual_idle_ms', 'max_idle_ms', 'Idle Resmon (ms)'],
    ['actual_active_ms', 'max_active_ms', 'Active Resmon (ms)'],
    ['actual_nui_kb', 'max_nui_kb', 'NUI Bundle Size (KB)'],
    ['actual_startup_ms', 'max_startup_ms', 'Startup Time (ms)'],
  ];

  const findings: ToolFinding[] = [];
  let passed = 0;
  let failed = 0;

  for (const [actualKey, maxKey, label] of checks) {
    const actual = vals.get(actualKey);
    const max = vals.get(maxKey);
    if (actual === undefined || max === undefined) continue;
    if (actual <= max) {
      passed++;
      findings.push({ id: `GATE-OK-${actualKey}`, severity: 'pass', rule: 'budget-pass', title: `${label}: ${actual} <= ${max}`, message: 'Within CI performance budget.' });
    } else {
      failed++;
      findings.push({
        id: `GATE-FAIL-${actualKey}`,
        severity: 'high',
        rule: 'budget-exceeded',
        title: `CI GATE FAIL — ${label}: ${actual} exceeds max ${max}`,
        message: `Over budget by ${(actual - max).toFixed(2)}.`,
        fix: `Reduce ${label} below ${max} or justify an updated budget threshold in PR review.`,
      });
    }
  }

  return buildResult(
    `Perf budget CI gate: ${failed === 0 ? 'PASS' : 'BLOCKED'} (${passed} passed, ${failed} failed).`,
    findings.length > 0 ? findings : [{ id: 'GATE-EMPTY', severity: 'info', title: 'No budget keys matched', message: 'Provide `max_*` and `actual_*` key-value pairs.' }],
    [
      { label: 'Gate Decision', value: failed === 0 ? 'PASS' : 'FAIL', tone: failed === 0 ? 'good' : 'bad' },
      { label: 'Passed', value: passed, tone: 'good' },
      { label: 'Failed', value: failed, tone: failed > 0 ? 'bad' : 'good' },
    ],
    ['Commit `.perf-budget.json` alongside your GitHub Actions workflow to enforce limits on every PR.'],
    {
      label: 'Generated GitHub Budget Gate JSON',
      filename: 'perf-budget.json',
      output: JSON.stringify({ status: failed === 0 ? 'pass' : 'fail', passed, failed, budgets: Object.fromEntries(vals) }, null, 2),
    }
  );
}

export const PERFORMANCE_ANALYSIS_RUNNERS: ToolRunnerSpec[] = [
  { productId: 'SQD-051', slug: 'lua-resmon-performance-lab', categoryId: 'performance-analysis', inputLabel: 'Client Lua Loop Code', inputLabelAr: 'كود حلقات Lua على العميل', inputPlaceholder: 'Paste CreateThread / Wait loops...', sampleInput: SAMPLE_RESMON_LUA, run: runResmonPerfLab },
  { productId: 'SQD-052', slug: 'tick-regression-comparator', categoryId: 'performance-analysis', inputLabel: 'Baseline Resmon Snapshot', inputLabelAr: 'لقطة الأداء المرجعية', inputPlaceholder: 'resource: 0.04ms', secondaryInputLabel: 'New Resmon Snapshot', secondaryInputLabelAr: 'لقطة الأداء الجديدة', secondaryPlaceholder: 'resource: 0.09ms', sampleInput: SAMPLE_TICK_BASE, sampleSecondaryInput: SAMPLE_TICK_NEW, run: runTickRegressionComparator },
  { productId: 'SQD-053', slug: 'net-event-bandwidth-estimator', categoryId: 'performance-analysis', inputLabel: 'Network Trigger Lines', inputLabelAr: 'أوامر إرسال الشبكة', inputPlaceholder: 'Paste TriggerClientEvent / TriggerServerEvent lines...', sampleInput: SAMPLE_NET_BW, run: runNetEventBandwidthEstimator },
  { productId: 'SQD-054', slug: 'nui-frame-budget-auditor', categoryId: 'performance-analysis', inputLabel: 'NUI Asset Sizes & Push Rate', inputLabelAr: 'أحجام أصول NUI ومعدل التحديث', inputPlaceholder: 'asset: ui/app.js, size_kb: 420', sampleInput: SAMPLE_NUI_BUDGET, run: runNuiFrameBudgetAuditor },
  { productId: 'SQD-055', slug: 'profiler-json-visualizer', categoryId: 'performance-analysis', inputLabel: 'Profiler JSON Frames', inputLabelAr: 'بيانات Profiler بصيغة JSON', inputPlaceholder: '[{ "name": "tick:hud", "ms": 1.8 }]', sampleInput: SAMPLE_PROFILER_JSON, run: runProfilerJsonVisualizer },
  { productId: 'SQD-056', slug: 'memory-leak-pattern-detector', categoryId: 'performance-analysis', inputLabel: 'Lua Resource Lifecycle Code', inputLabelAr: 'كود دورة حياة المورد (Lua)', inputPlaceholder: 'Paste caches, CreateObject, CreateThread code...', sampleInput: SAMPLE_MEMLEAK_LUA, run: runMemoryLeakDetector },
  { productId: 'SQD-057', slug: 'startup-time-bottleneck-ranker', categoryId: 'performance-analysis', inputLabel: 'FXServer Boot Log', inputLabelAr: 'سجل إقلاع FXServer', inputPlaceholder: 'Started resource my_res (1200ms)', sampleInput: SAMPLE_STARTUP_LOG, run: runStartupBottleneckRanker },
  { productId: 'SQD-058', slug: 'distance-loop-optimizer', categoryId: 'performance-analysis', inputLabel: 'Distance Marker Loop Lua', inputLabelAr: 'كود حلقات المسافة والعلامات', inputPlaceholder: 'Paste Vdist / DrawMarker loops...', sampleInput: SAMPLE_DIST_LOOP, run: runDistanceLoopOptimizer },
  { productId: 'SQD-059', slug: 'db-query-frequency-profiler', categoryId: 'performance-analysis', inputLabel: 'Lua DB Loop Code', inputLabelAr: 'كود استعلامات قاعدة البيانات داخل الحلقات', inputPlaceholder: 'Paste MySQL.* calls...', sampleInput: SAMPLE_DB_FREQ, run: runDbQueryFrequencyProfiler },
  { productId: 'SQD-060', slug: 'perf-budget-ci-gate', categoryId: 'performance-analysis', inputLabel: 'Budget Thresholds & Measured Metrics', inputLabelAr: 'حدود الميزانية والقيم المقاسة', inputPlaceholder: 'max_idle_ms: 0.05\nactual_idle_ms: 0.08', sampleInput: SAMPLE_PERF_BUDGET_CFG, run: runPerfBudgetCiGate },
];
