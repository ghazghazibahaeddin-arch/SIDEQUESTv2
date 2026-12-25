import {
  buildResult,
  splitLines,
  uniqueStrings,
  type ToolFinding,
  type ToolRunnerSpec,
} from './types.ts';

const SAMPLE_BOOT_LOG = `[    0] [txAdmin] FXServer artifact 7290 starting
[  420] Couldn't find resource qb-target.
[  850] Error loading script server/main.lua in resource my_shop: attempt to index a nil value (global 'QBCore')
[ 1200] [script:oxmysql] Unable to establish a connection to the database (ECONNREFUSED)
[ 1600] Warning: server thread hitch warning: timer interval of 412 milliseconds
[ 2100] Started resource my_hud (88ms)`;

function runBootLogDoctor(input: string) {
  const lines = splitLines(input);
  const findings: ToolFinding[] = [];
  const rules: Array<{ rule: string; severity: ToolFinding['severity']; title: string; regex: RegExp; fix: string }> = [
    { rule: 'missing-resource', severity: 'high', title: 'Missing resource dependency on boot', regex: /Couldn't find resource\s+([A-Za-z0-9_.-]+)/i, fix: 'Ensure the resource folder exists in `resources/` and `ensure` it before dependents.' },
    { rule: 'lua-load-error', severity: 'critical', title: 'Lua runtime error during resource boot', regex: /Error loading script|SCRIPT ERROR:/i, fix: 'Check the referenced file/line and confirm framework exports load before this script.' },
    { rule: 'db-conn-refused', severity: 'critical', title: 'Database connection failure (ECONNREFUSED / Access denied)', regex: /ECONNREFUSED|Access denied for user|Unable to establish a connection/i, fix: 'Verify MariaDB/MySQL is running, credentials match `mysql_connection_string`, and firewall allows port 3306.' },
    { rule: 'hitch-warning', severity: 'medium', title: 'Server thread hitch warning (>150ms stall)', regex: /hitch warning.*(\d+)\s*milliseconds/i, fix: 'Profile startup queries and heavy loops; avoid synchronous blocking I/O on the main thread.' },
    { rule: 'license-key-invalid', severity: 'critical', title: 'Cfx license key invalid or missing', regex: /invalid license key|sv_licenseKey/i, fix: 'Set a valid Keymaster key in `secrets.cfg` and verify server outbound access.' },
    { rule: 'dependency-order', severity: 'high', title: 'Framework/export nil at load time', regex: /No such export|attempt to index a nil value.*(?:QBCore|ESX|exports)/i, fix: 'Declare `dependencies { ... }` in `fxmanifest.lua` and place core resources higher in `server.cfg`.' },
  ];

  lines.forEach((raw, idx) => {
    for (const r of rules) {
      if (r.regex.test(raw)) {
        findings.push({
          id: `BOOT-${r.rule}-${idx + 1}`,
          severity: r.severity,
          line: idx + 1,
          rule: r.rule,
          title: r.title,
          message: raw.trim().slice(0, 140),
          fix: r.fix,
        });
      }
    }
  });

  if (findings.length === 0) {
    findings.push({ id: 'BOOT-OK', severity: 'pass', title: 'No critical FXServer boot errors detected', message: `Inspected ${lines.length} log line(s).` });
  }

  return buildResult(
    `Diagnosed ${lines.length} boot log line(s): ${findings.filter((f) => f.severity === 'critical').length} critical blocker(s).`,
    findings,
    [
      { label: 'Lines Analyzed', value: lines.length, tone: 'neutral' },
      { label: 'Critical Blockers', value: findings.filter((f) => f.severity === 'critical').length, tone: findings.some((f) => f.severity === 'critical') ? 'bad' : 'good' },
      { label: 'Warnings', value: findings.filter((f) => f.severity === 'medium' || f.severity === 'high').length, tone: findings.some((f) => f.severity === 'high') ? 'warn' : 'good' },
    ],
    ['Fix boot blockers top-down: database -> license/networking -> dependency order -> script errors.']
  );
}

const SAMPLE_CRASH_STACK = `SCRIPT ERROR: @my_garage/server/main.lua:42: attempt to index a nil value
SCRIPT ERROR: @my_garage/server/main.lua:42: attempt to index a nil value
SCRIPT ERROR: @my_garage/server/main.lua:42: attempt to index a nil value
SCRIPT ERROR: @my_shop/client/ui.lua:18: bad argument #1 to 'tonumber'
Citizen::Exception: Access violation in gta-streaming-five.dll`;

function runCrashDumpStackGrouper(input: string) {
  const groups = new Map<string, { count: number; sample: string; severity: ToolFinding['severity'] }>();
  splitLines(input).forEach((raw) => {
    const line = raw.trim();
    if (!line) return;
    if (!/ERROR|Exception|Fatal|crash|violation|nil value/i.test(line)) return;
    const key = line.replace(/:\d+:/g, ':<line>:').replace(/0x[0-9a-f]+/gi, '0xADDR').slice(0, 96);
    const prev = groups.get(key);
    const sev: ToolFinding['severity'] = /Access violation|Fatal|Exception/i.test(line) ? 'critical' : 'high';
    if (prev) prev.count++;
    else groups.set(key, { count: 1, sample: line, severity: sev });
  });

  const sorted = Array.from(groups.values()).sort((a, b) => b.count - a.count);
  const findings: ToolFinding[] = sorted.map((g, i) => ({
    id: `CRASH-${i + 1}`,
    severity: g.severity,
    rule: 'grouped-stack-signature',
    title: `[${g.count}x] ${g.sample.slice(0, 88)}`,
    message: `Occurred ${g.count} time(s) with matching normalized stack signature.`,
    fix: g.severity === 'critical' ? 'Check recently added streaming/native assets and FXServer artifact stability.' : 'Add nil/type guards at the reported script line.',
  }));

  if (findings.length === 0) {
    findings.push({ id: 'CRASH-NONE', severity: 'pass', title: 'No crash or script error signatures matched', message: 'Paste console errors or crash dump excerpts to deduplicate them.' });
  }

  return buildResult(
    `Grouped ${sorted.reduce((s, g) => s + g.count, 0)} error occurrence(s) into ${sorted.length} unique signature(s).`,
    findings,
    [
      { label: 'Unique Signatures', value: sorted.length, tone: sorted.length > 0 ? 'warn' : 'good' },
      { label: 'Total Hits', value: sorted.reduce((s, g) => s + g.count, 0), tone: sorted.length > 0 ? 'bad' : 'good' },
    ],
    ['Triage the highest-count signature first to eliminate the majority of console noise quickly.']
  );
}

const SAMPLE_CONVAR_STAGING = `set sv_maxclients 16
set onesync on
set sv_enforceGameBuild 3095
set sv_scriptHookAllowed 1
set mysql_slow_query_warning 50`;

const SAMPLE_CONVAR_PROD = `set sv_maxclients 128
set onesync on
set sv_enforceGameBuild 3258
set sv_scriptHookAllowed 0
set sv_endpointprivacy true`;

function parseConvars(txt: string): Map<string, string> {
  const map = new Map<string, string>();
  splitLines(txt).forEach((line) => {
    const m = line.trim().match(/^set(?:r|s)?\s+([A-Za-z0-9_.-]+)\s+(.+)$/i);
    if (m) map.set(m[1], m[2].replace(/^['"]|['"]$/g, ''));
  });
  return map;
}

function runConvarDiffInspector(input: string, secondary?: string) {
  const a = parseConvars(input);
  const b = parseConvars(secondary || '');
  const keys = uniqueStrings([...a.keys(), ...b.keys()]);
  const findings: ToolFinding[] = [];
  const diffLines: string[] = [];

  for (const k of keys) {
    const va = a.get(k);
    const vb = b.get(k);
    if (va !== vb) {
      const risky = k === 'sv_scriptHookAllowed' && (va === '1' || vb === '1');
      findings.push({
        id: `CV-${k}`,
        severity: risky ? 'critical' : 'low',
        rule: 'convar-drift',
        title: `Convar drift: ${k}`,
        message: `Env A: ${va ?? '(unset)'}  |  Env B: ${vb ?? '(unset)'}`,
        fix: risky ? 'Always set `sv_scriptHookAllowed 0` in production.' : 'Confirm this difference is intentional across staging and production.',
      });
      diffLines.push(`${k}: ${va ?? '<unset>'} -> ${vb ?? '<unset>'}`);
    }
  }

  if (b.get('sv_endpointprivacy') !== 'true' && a.get('sv_endpointprivacy') !== 'true') {
    findings.push({ id: 'CV-PRIV', severity: 'medium', rule: 'endpoint-privacy-off', title: 'sv_endpointprivacy is not enabled', message: 'Enabling endpoint privacy protects player IP addresses from server-list scraping.', fix: 'Add `set sv_endpointprivacy true` to `server.cfg`.' });
  }

  return buildResult(
    `Compared ${keys.length} convar(s): ${diffLines.length} difference(s) detected.`,
    findings.length > 0 ? findings : [{ id: 'CV-PASS', severity: 'pass', title: 'Environments share identical convars', message: `Checked ${keys.length} keys.` }],
    [
      { label: 'Total Keys', value: keys.length, tone: 'neutral' },
      { label: 'Drifting Keys', value: diffLines.length, tone: diffLines.length > 0 ? 'warn' : 'good' },
    ],
    ['Commit a template `server.cfg.example` and keep environment overrides minimal and documented.'],
    {
      label: 'Convar Diff Summary',
      filename: 'convar_diff.txt',
      output: diffLines.join('\n') || 'No differences.',
    }
  );
}

const SAMPLE_HEALTH_INPUT = `server_name: Sunset RP
players_online: 84
max_clients: 128
avg_tick_ms: 11.4
db_pool_ms: 18
errors_last_hour: 4
uptime_hours: 72`;

function runResourceHealthReportGen(input: string) {
  const m = new Map<string, string>();
  splitLines(input).forEach((l) => {
    const kv = l.match(/^\s*([A-Za-z0-9_]+)\s*[:=]\s*(.+)$/);
    if (kv) m.set(kv[1].toLowerCase(), kv[2].trim());
  });
  const tick = Number(m.get('avg_tick_ms') || 0);
  const db = Number(m.get('db_pool_ms') || 0);
  const errs = Number(m.get('errors_last_hour') || 0);
  const findings: ToolFinding[] = [];

  if (tick > 20) findings.push({ id: 'HLTH-TICK', severity: 'high', title: `High average tick time (${tick} ms)`, message: 'Approaching server hitch territory.' });
  if (db > 50) findings.push({ id: 'HLTH-DB', severity: 'high', title: `Slow DB response (${db} ms)`, message: 'Inspect slow query logs and indexes.' });
  if (errs > 10) findings.push({ id: 'HLTH-ERR', severity: 'high', title: `Elevated error rate (${errs}/hr)`, message: 'Triage console stack traces immediately.' });
  if (findings.length === 0) findings.push({ id: 'HLTH-PASS', severity: 'pass', title: 'Server health telemetry within nominal ranges', message: `Tick ${tick} ms, DB ${db} ms, errors ${errs}/hr.` });

  const md = [
    `# Resource Health Report — ${m.get('server_name') || 'FXServer'}`,
    `- **Players:** ${m.get('players_online') || '?'} / ${m.get('max_clients') || '?'}`,
    `- **Avg Tick:** ${tick} ms`,
    `- **DB Latency:** ${db} ms`,
    `- **Errors (1h):** ${errs}`,
    `- **Uptime:** ${m.get('uptime_hours') || '?'} hrs`,
  ].join('\n');

  return buildResult(
    `Generated health report for ${m.get('server_name') || 'server'} (status: ${findings.some((f) => f.severity === 'high') ? 'DEGRADED' : 'HEALTHY'}).`,
    findings,
    [
      { label: 'Avg Tick', value: `${tick} ms`, tone: tick > 20 ? 'bad' : 'good' },
      { label: 'DB Latency', value: `${db} ms`, tone: db > 50 ? 'bad' : 'good' },
      { label: 'Errors / hr', value: errs, tone: errs > 10 ? 'bad' : 'good' },
    ],
    ['Archive weekly Markdown reports to spot slow performance regressions over time.'],
    { label: 'Markdown Health Report', filename: 'health_report.md', output: md }
  );
}

const SAMPLE_PORTS_CFG = `endpoint_add_tcp "0.0.0.0:30120"
endpoint_add_udp "0.0.0.0:30120"
mysql_port: 3306 (bound 0.0.0.0)
txadmin_port: 40120 (https: false)
rcon_password: "changeme"`;

function runPortTlsPreflight(input: string) {
  const findings: ToolFinding[] = [];
  if (/3306.*0\.0\.0\.0/i.test(input)) {
    findings.push({ id: 'PORT-DB', severity: 'critical', rule: 'public-mysql-port', title: 'MySQL port 3306 exposed on 0.0.0.0', message: 'Publicly exposed databases face immediate brute-force attacks.', fix: 'Bind MariaDB/MySQL to `127.0.0.1` or block TCP 3306 in firewall.' });
  }
  if (/txadmin.*https:\s*false/i.test(input)) {
    findings.push({ id: 'PORT-TX-TLS', severity: 'high', rule: 'txadmin-no-tls', title: 'txAdmin web panel missing HTTPS reverse proxy', message: 'Credentials and session cookies should never cross plaintext HTTP.', fix: 'Front txAdmin with Caddy/Nginx TLS or restrict access via WireGuard/SSH tunnel.' });
  }
  if (/rcon_password\s*[:=]\s*['"](?:changeme|admin|1234|password)/i.test(input)) {
    findings.push({ id: 'PORT-RCON', severity: 'critical', rule: 'weak-rcon-password', title: 'Weak or default rcon_password detected', message: 'Default RCON passwords allow immediate remote server takeover.', fix: 'Disable RCON unless required or use a 24+ char random secret.' });
  }
  if (!/30120/.test(input)) {
    findings.push({ id: 'PORT-30120', severity: 'medium', rule: 'missing-game-port', title: 'Standard FiveM port 30120 TCP+UDP not listed', message: 'Confirm both TCP and UDP 30120 are open for player connections.' });
  }
  if (findings.length === 0) {
    findings.push({ id: 'PORT-PASS', severity: 'pass', title: 'Port and TLS preflight checks passed', message: 'No exposed DB port, plaintext txAdmin, or weak RCON detected.' });
  }

  return buildResult(
    `Port/TLS preflight completed: ${findings.filter((f) => f.severity === 'critical').length} critical exposure(s).`,
    findings,
    [
      { label: 'Critical Exposures', value: findings.filter((f) => f.severity === 'critical').length, tone: findings.some((f) => f.severity === 'critical') ? 'bad' : 'good' },
      { label: 'Game Port 30120', value: /30120/.test(input) ? 'Declared' : 'Missing', tone: /30120/.test(input) ? 'good' : 'warn' },
    ],
    ['Expose only TCP+UDP 30120 publicly; keep MySQL/Redis/txAdmin behind localhost or VPN + TLS.']
  );
}

const SAMPLE_ARTIFACT = `current_artifact: 5848
recommended_artifact: 7290
game_build: 2802
recommended_game_build: 3258
os: linux`;

function runArtifactVersionTracker(input: string) {
  const getNum = (k: string) => {
    const m = input.match(new RegExp(`${k}\\s*[:=]\\s*(\\d+)`, 'i'));
    return m ? Number(m[1]) : 0;
  };
  const curr = getNum('current_artifact');
  const rec = getNum('recommended_artifact') || 7290;
  const build = getNum('game_build');
  const recBuild = getNum('recommended_game_build') || 3258;
  const gap = rec - curr;
  const findings: ToolFinding[] = [];

  if (curr > 0 && gap > 500) {
    findings.push({ id: 'ART-OLD', severity: 'high', rule: 'outdated-artifact', title: `FXServer artifact ${curr} is ${gap} builds behind (${rec})`, message: 'Old artifacts miss OneSync stability patches, security fixes, and Lua 5.4 fixes.', fix: `Upgrade artifact to recommended build ${rec} on staging first, then production.` });
  }
  if (build > 0 && build < recBuild) {
    findings.push({ id: 'ART-DLC', severity: 'low', rule: 'older-game-build', title: `Game build ${build} trails ${recBuild}`, message: 'Newer vehicles, props, and natives require updating `sv_enforceGameBuild`.' });
  }
  if (findings.length === 0) {
    findings.push({ id: 'ART-PASS', severity: 'pass', title: 'FXServer artifact and game build appear current', message: `Artifact ${curr || 'N/A'} vs recommended ${rec}.` });
  }

  return buildResult(
    `Artifact gap: ${gap > 0 ? gap : 0} build(s) behind target ${rec}.`,
    findings,
    [
      { label: 'Current Artifact', value: curr || 'N/A', tone: gap > 500 ? 'bad' : 'good' },
      { label: 'Target Artifact', value: rec, tone: 'neutral' },
      { label: 'Build Gap', value: Math.max(0, gap), tone: gap > 500 ? 'warn' : 'good' },
    ],
    ['Test every artifact bump on a staging server with full resource startup before rolling to live.']
  );
}

const SAMPLE_INCIDENT = `title: Inventory Duplication Outage
severity: SEV-1
started_at: 2026-12-20 21:10 UTC
resolved_at: 2026-12-20 21:55 UTC
root_cause: Missing debit-before-credit check in stash transfer event
impact: 14 players affected, rolled back 9 duplicated transactions
action_items: Add unit test, enforce transaction wrapper, deploy hotfix`;

function runIncidentPostmortemBuilder(input: string) {
  const m = new Map<string, string>();
  splitLines(input).forEach((l) => {
    const kv = l.match(/^\s*([A-Za-z0-9_]+)\s*[:=]\s*(.+)$/);
    if (kv) m.set(kv[1].toLowerCase(), kv[2].trim());
  });
  const missing = ['title', 'root_cause', 'impact', 'action_items'].filter((k) => !m.get(k));
  const findings: ToolFinding[] = missing.map((k) => ({ id: `PM-MISS-${k}`, severity: 'medium', title: `Postmortem missing "${k}" section`, message: 'Complete postmortems prevent repeat incidents.' }));
  if (findings.length === 0) {
    findings.push({ id: 'PM-PASS', severity: 'pass', title: 'All core postmortem sections populated', message: 'Ready to share with staff and engineering.' });
  }

  const md = [
    `# Postmortem: ${m.get('title') || 'Untitled Incident'}`,
    `**Severity:** ${m.get('severity') || 'SEV-2'} | **Window:** ${m.get('started_at') || '?'} -> ${m.get('resolved_at') || '?'}`,
    '',
    '## Impact',
    m.get('impact') || '_TBD_',
    '',
    '## Root Cause',
    m.get('root_cause') || '_TBD_',
    '',
    '## Follow-Up Action Items',
    ...(m.get('action_items') || 'TBD').split(',').map((s) => `- [ ] ${s.trim()}`),
  ].join('\n');

  return buildResult(
    `Generated blameless postmortem document (${missing.length} missing field(s)).`,
    findings,
    [
      { label: 'Severity', value: m.get('severity') || 'SEV-2', tone: 'warn' },
      { label: 'Fields Complete', value: `${4 - missing.length}/4`, tone: missing.length === 0 ? 'good' : 'warn' },
    ],
    ['Keep postmortems blameless and assign an owner + due date to every action item.'],
    { label: 'Postmortem Markdown', filename: 'incident_postmortem.md', output: md }
  );
}

const SAMPLE_QUEUE_LOG = `21:00:01 [queue] PlayerA connected (wait: 42s)
21:00:12 [queue] PlayerB connected (wait: 185s)
21:00:19 [queue] PlayerC dropped (timeout)
21:00:44 [queue] PlayerD connected (wait: 240s)
21:01:02 [queue] PlayerE dropped (cancelled)`;

function runQueueLoadLogAnalyzer(input: string) {
  const waits = Array.from(input.matchAll(/wait:\s*(\d+)\s*s/gi)).map((m) => Number(m[1]));
  const drops = (input.match(/dropped|timeout|failed|cancelled/gi) || []).length;
  const connected = (input.match(/connected/gi) || []).length;
  const avgWait = waits.length ? Math.round(waits.reduce((a, b) => a + b, 0) / waits.length) : 0;
  const maxWait = waits.length ? Math.max(...waits) : 0;
  const findings: ToolFinding[] = [];

  if (avgWait > 120) findings.push({ id: 'Q-WAIT', severity: 'medium', title: `High average queue wait (${avgWait}s)`, message: 'Long wait times increase player drop-off during peak hours.' });
  if (drops > connected && drops > 0) findings.push({ id: 'Q-DROP', severity: 'high', title: `Drop rate exceeds connects (${drops} drops vs ${connected} joins)`, message: 'Investigate deferral timeouts, Discord auth latency, or slot bottlenecks.' });
  if (findings.length === 0) findings.push({ id: 'Q-PASS', severity: 'pass', title: 'Queue load metrics look balanced', message: `Avg wait ${avgWait}s, ${connected} connects, ${drops} drops.` });

  return buildResult(
    `Analyzed queue log: avg wait ${avgWait}s, max ${maxWait}s, ${connected} connects, ${drops} drops.`,
    findings,
    [
      { label: 'Avg Wait', value: `${avgWait}s`, tone: avgWait > 120 ? 'warn' : 'good' },
      { label: 'Max Wait', value: `${maxWait}s`, tone: maxWait > 200 ? 'bad' : 'good' },
      { label: 'Connects', value: connected, tone: 'good' },
      { label: 'Drops', value: drops, tone: drops > connected ? 'bad' : 'neutral' },
    ],
    ['Ensure deferral callbacks update status every few seconds to prevent client connection timeouts.']
  );
}

const SAMPLE_TXADMIN_BKP = `backup_enabled: true
interval_hours: 24
keep_last: 5
includes_database: false
includes_server_cfg: true
includes_resources_custom: true`;

function runTxAdminBackupAudit(input: string) {
  const m = new Map<string, string>();
  splitLines(input).forEach((l) => {
    const kv = l.match(/^\s*([A-Za-z0-9_]+)\s*[:=]\s*(.+)$/);
    if (kv) m.set(kv[1].toLowerCase(), kv[2].trim().toLowerCase());
  });
  const findings: ToolFinding[] = [];
  if (m.get('backup_enabled') === 'false') findings.push({ id: 'TX-OFF', severity: 'critical', title: 'txAdmin backups disabled', message: 'Enable automated txAdmin snapshots immediately.' });
  if (m.get('includes_database') !== 'true') findings.push({ id: 'TX-DB', severity: 'critical', title: 'txAdmin backup excludes SQL database', message: 'Resource files without database dumps cannot recover player state.', fix: 'Add a scheduled `mysqldump` task alongside txAdmin backups.' });
  if (Number(m.get('interval_hours') || 99) > 12) findings.push({ id: 'TX-INT', severity: 'low', title: `Backup interval is ${m.get('interval_hours')}h (recommend <= 12h)`, message: 'Shorter intervals shrink your maximum possible data loss (RPO).' });
  if (findings.length === 0) findings.push({ id: 'TX-PASS', severity: 'pass', title: 'txAdmin backup audit passed', message: 'Schedule and coverage look complete.' });

  return buildResult(
    `txAdmin backup audit found ${findings.filter((f) => f.severity !== 'pass').length} gap(s).`,
    findings,
    [
      { label: 'DB Included', value: m.get('includes_database') === 'true' ? 'Yes' : 'No', tone: m.get('includes_database') === 'true' ? 'good' : 'bad' },
      { label: 'Interval', value: `${m.get('interval_hours') || '?'}h`, tone: Number(m.get('interval_hours') || 99) <= 12 ? 'good' : 'warn' },
    ],
    ['Pair txAdmin file backups with encrypted off-site MySQL dumps and quarterly restore drills.']
  );
}

const SAMPLE_RESTART_DEPS = `target: qb-core
ox_lib -> my_hud
qb-core -> qb-inventory, qb-garages, qb-policejob
qb-inventory -> my_shop, my_stash
qb-garages -> my_impound`;

function runResourceRestartImpactCalc(input: string) {
  const lines = splitLines(input);
  let target = '';
  const edges = new Map<string, string[]>();

  lines.forEach((raw) => {
    const t = raw.match(/^\s*target\s*:\s*([A-Za-z0-9_.-]+)/i);
    if (t) { target = t[1]; return; }
    const e = raw.match(/^\s*([A-Za-z0-9_.-]+)\s*->\s*(.+)$/);
    if (e) {
      edges.set(e[1].trim(), e[2].split(',').map((s) => s.trim()).filter(Boolean));
    }
  });

  const visited = new Set<string>();
  const queue = target ? [target] : [];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    for (const dep of edges.get(cur) || []) {
      if (!visited.has(dep)) {
        visited.add(dep);
        queue.push(dep);
      }
    }
  }

  const impacted = Array.from(visited);
  const findings: ToolFinding[] = impacted.length > 0
    ? [{
        id: 'IMP-BLAST',
        severity: impacted.length >= 4 ? 'high' : 'medium',
        rule: 'restart-blast-radius',
        title: `Restarting "${target}" cascades to ${impacted.length} dependent resource(s)`,
        message: `Affected: ${impacted.join(', ')}`,
        fix: 'Schedule live restarts during maintenance windows and restart dependents in reverse topological order.',
      }]
    : [{ id: 'IMP-PASS', severity: 'pass', title: `Zero downstream dependents impacted by "${target || 'target'}"`, message: 'Safe for isolated restart (verify state cleanup in `onResourceStop`).' }];

  return buildResult(
    `Blast radius for "${target || 'unset'}": ${impacted.length} downstream resource(s).`,
    findings,
    [
      { label: 'Target', value: target || 'None', tone: 'neutral' },
      { label: 'Impacted Count', value: impacted.length, tone: impacted.length >= 4 ? 'bad' : impacted.length > 0 ? 'warn' : 'good' },
    ],
    ['Always drain active player sessions or warn in-game before restarting core framework resources.'],
    {
      label: 'Ordered Safe Restart Commands',
      filename: 'restart_order.cfg',
      output: [...impacted.slice().reverse().map((r) => `stop ${r}`), `restart ${target}`, ...impacted.map((r) => `ensure ${r}`)].join('\n'),
    }
  );
}

export const SERVER_DIAGNOSTICS_RUNNERS: ToolRunnerSpec[] = [
  { productId: 'SQD-061', slug: 'fxserver-boot-log-doctor', categoryId: 'server-diagnostics', inputLabel: 'FXServer Boot Log', inputLabelAr: 'سجل إقلاع السيرفر FXServer', inputPlaceholder: 'Paste FXServer startup console log...', sampleInput: SAMPLE_BOOT_LOG, run: runBootLogDoctor },
  { productId: 'SQD-062', slug: 'crash-dump-stack-grouper', categoryId: 'server-diagnostics', inputLabel: 'Crash / Script Error Log', inputLabelAr: 'سجل الأعطال والأخطاء البرمجية', inputPlaceholder: 'Paste repeated SCRIPT ERROR / Exception lines...', sampleInput: SAMPLE_CRASH_STACK, run: runCrashDumpStackGrouper },
  { productId: 'SQD-063', slug: 'convar-diff-inspector', categoryId: 'server-diagnostics', inputLabel: 'Staging server.cfg Convars', inputLabelAr: 'متغيرات Staging', inputPlaceholder: 'set onesync on...', secondaryInputLabel: 'Production server.cfg Convars', secondaryInputLabelAr: 'متغيرات Production', secondaryPlaceholder: 'set onesync on...', sampleInput: SAMPLE_CONVAR_STAGING, sampleSecondaryInput: SAMPLE_CONVAR_PROD, run: runConvarDiffInspector },
  { productId: 'SQD-064', slug: 'resource-health-report-gen', categoryId: 'server-diagnostics', inputLabel: 'Server Health Metrics', inputLabelAr: 'قياسات صحة السيرفر', inputPlaceholder: 'server_name: ...\navg_tick_ms: 11.4', sampleInput: SAMPLE_HEALTH_INPUT, run: runResourceHealthReportGen },
  { productId: 'SQD-065', slug: 'port-tls-preflight-checker', categoryId: 'server-diagnostics', inputLabel: 'Port / TLS / Firewall Config', inputLabelAr: 'إعدادات المنافذ و TLS', inputPlaceholder: 'Paste endpoint_add_tcp/udp and port bindings...', sampleInput: SAMPLE_PORTS_CFG, run: runPortTlsPreflight },
  { productId: 'SQD-066', slug: 'artifact-version-tracker', categoryId: 'server-diagnostics', inputLabel: 'Current vs Recommended Artifact', inputLabelAr: 'إصدار Artifact الحالي والموصى به', inputPlaceholder: 'current_artifact: 5848\nrecommended_artifact: 7290', sampleInput: SAMPLE_ARTIFACT, run: runArtifactVersionTracker },
  { productId: 'SQD-067', slug: 'incident-postmortem-builder', categoryId: 'server-diagnostics', inputLabel: 'Incident Facts (key: value)', inputLabelAr: 'تفاصيل الحادثة', inputPlaceholder: 'title: ...\nroot_cause: ...', sampleInput: SAMPLE_INCIDENT, run: runIncidentPostmortemBuilder },
  { productId: 'SQD-068', slug: 'queue-load-log-analyzer', categoryId: 'server-diagnostics', inputLabel: 'Queue / Connect Log', inputLabelAr: 'سجل طابور الدخول والاتصالات', inputPlaceholder: 'Paste queue connect/drop lines...', sampleInput: SAMPLE_QUEUE_LOG, run: runQueueLoadLogAnalyzer },
  { productId: 'SQD-069', slug: 'txadmin-backup-audit', categoryId: 'server-diagnostics', inputLabel: 'txAdmin Backup Policy', inputLabelAr: 'إعدادات النسخ الاحتياطي في txAdmin', inputPlaceholder: 'backup_enabled: true\nincludes_database: false', sampleInput: SAMPLE_TXADMIN_BKP, run: runTxAdminBackupAudit },
  { productId: 'SQD-070', slug: 'resource-restart-impact-calc', categoryId: 'server-diagnostics', inputLabel: 'Resource Dependency Graph', inputLabelAr: 'رسم اعتماديات الموارد', inputPlaceholder: 'target: qb-core\nqb-core -> qb-inventory', sampleInput: SAMPLE_RESTART_DEPS, run: runResourceRestartImpactCalc },
];
