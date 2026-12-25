import {
  buildResult,
  countBySeverity,
  splitLines,
  stripLuaComments,
  uniqueStrings,
  type ToolFinding,
  type ToolRunnerSpec,
} from './types.ts';

const SAMPLE_SECURE_EVENT_LUA = `RegisterNetEvent('bank:server:withdraw', function(amount, targetId)
    local src = source
    local Player = QBCore.Functions.GetPlayer(src)
    Player.Functions.RemoveMoney('bank', amount)
    TriggerClientEvent('bank:client:notify', targetId or src, 'Withdrew ' .. tostring(amount))
end)

RegisterNetEvent('shop:server:buyItem', function(itemName, price, count)
    local src = source
    local Player = QBCore.Functions.GetPlayer(src)
    if type(price) ~= 'number' then return end
    Player.Functions.RemoveMoney('cash', price * count)
    Player.Functions.AddItem(itemName, count)
end)

RegisterNetEvent('admin:server:giveVehicle', function(plate, model)
    local src = source
    TriggerClientEvent('admin:client:spawn', src, model, plate)
end)`;

function runSecureEventAuditor(input: string) {
  const lines = splitLines(input);
  const findings: ToolFinding[] = [];
  let eventCount = 0;
  let unguarded = 0;

  for (let i = 0; i < lines.length; i++) {
    const raw = stripLuaComments(lines[i]);
    const evMatch = raw.match(/Register(?:Net|Server)Event\s*\(\s*['"]([^'"]+)['"]/);
    if (!evMatch) continue;
    eventCount++;
    const eventName = evMatch[1];
    const lineNo = i + 1;
    const bodyLines: string[] = [];
    for (let j = i; j < Math.min(lines.length, i + 26); j++) {
      bodyLines.push(stripLuaComments(lines[j]));
      if (j > i && /^end\s*\)?/.test(lines[j].trim())) break;
    }
    const body = bodyLines.join('\n');

    const hasSource = /\blocal\s+src\s*=\s*source\b|\bsource\b/.test(body);
    const hasAce = /IsPlayerAceAllowed|HasPermission|hasPermission|isAdmin|Player\.PlayerData\.job/.test(body);
    const hasAmountValidation = /tonumber|type\s*\([^)]+\)\s*[=~]=\s*['"]number['"]|math\.floor|>\s*0|<=\s*/.test(body);
    const hasDistance = /#\s*\(|GetEntityCoords|dist(?:ance)?\s*</i.test(body);
    const hasEconomyMutation = /AddMoney|RemoveMoney|AddItem|RemoveItem|setAccountMoney|addInventoryItem|giveVehicle/i.test(body);
    const hasClientPrice = /,\s*price\s*[,)]|price\s*\*\s*/i.test(body);
    const hasAdminName = /admin|staff|kick|ban|revive|give|spawn|god|noclip/i.test(eventName);
    const hasTargetParam = /targetId|targetSrc|otherPlayer/i.test(body);
    const hasRateLimit = /cooldown|rateLimit|lastCall|GetGameTimer|os\.time/i.test(body);

    let eventRisk = 0;
    if (!hasSource) {
      eventRisk++;
      findings.push({
        id: `SEC-EVT-SRC-${lineNo}`,
        severity: 'high',
        line: lineNo,
        rule: 'missing-source-capture',
        title: `Event "${eventName}" does not capture source locally`,
        message: 'Using raw global `source` after an async yield (e.g. SQL or Wait) can cause spoofing or nil reference bugs.',
        fix: 'Add `local src = source` as the first line inside the handler.',
      });
    }
    if (hasAdminName && !hasAce) {
      eventRisk++;
      findings.push({
        id: `SEC-EVT-ACE-${lineNo}`,
        severity: 'critical',
        line: lineNo,
        rule: 'missing-admin-auth',
        title: `Privileged event "${eventName}" lacks server-side permission check`,
        message: 'Event name indicates admin/staff behavior, but no ACE, job, or permission check was found in the handler body.',
        fix: 'Guard the handler with `if not IsPlayerAceAllowed(src, "command.admin") then return end` (or framework permission check).',
      });
    }
    if (hasClientPrice) {
      eventRisk++;
      findings.push({
        id: `SEC-EVT-PRICE-${lineNo}`,
        severity: 'critical',
        line: lineNo,
        rule: 'client-supplied-price',
        title: `Event "${eventName}" trusts client-supplied price`,
        message: 'A malicious client can pass negative or zero prices to drain shops or mint currency.',
        fix: 'Look up canonical item prices from server-side `Config.Items[itemName].price` instead of accepting `price` from client args.',
      });
    }
    if (hasEconomyMutation && !hasAmountValidation) {
      eventRisk++;
      findings.push({
        id: `SEC-EVT-VAL-${lineNo}`,
        severity: 'high',
        line: lineNo,
        rule: 'unvalidated-economy-amount',
        title: `Event "${eventName}" mutates economy without strict numeric bounds`,
        message: 'Without checking `amount > 0`, `math.floor`, and an upper cap, NaN or negative values can invert deposits/withdrawals.',
        fix: 'Validate `local n = math.floor(tonumber(amount) or 0); if n <= 0 or n > MAX_AMOUNT then return end`.',
      });
    }
    if (hasTargetParam && !hasDistance && !hasAce) {
      eventRisk++;
      findings.push({
        id: `SEC-EVT-DIST-${lineNo}`,
        severity: 'medium',
        line: lineNo,
        rule: 'unbounded-target-player',
        title: `Event "${eventName}" accepts another player target without distance or auth check`,
        message: 'Attackers can spam or manipulate arbitrary online player IDs across the map.',
        fix: 'Verify target existence, proximity (`#(a - b) < 5.0`), or privileged role before acting on another player.',
      });
    }
    if (hasEconomyMutation && !hasRateLimit) {
      findings.push({
        id: `SEC-EVT-RATE-${lineNo}`,
        severity: 'low',
        line: lineNo,
        rule: 'no-event-cooldown',
        title: `Event "${eventName}" has no visible cooldown / rate limit`,
        message: 'Rapid client replay could trigger race conditions or DB saturation.',
        fix: 'Track per-`src` timestamp with `os.time()` or `GetGameTimer()` and reject bursts.',
      });
    }
    if (eventRisk > 0) unguarded++;
  }

  if (eventCount === 0) {
    findings.push({
      id: 'SEC-EVT-NONE',
      severity: 'info',
      rule: 'no-net-events',
      title: 'No RegisterNetEvent handlers detected',
      message: 'Paste server Lua code containing `RegisterNetEvent` or `RegisterServerEvent` handlers to audit.',
      fix: 'Include the server-side script containing your net events.',
    });
  } else if (findings.length === 0) {
    findings.push({
      id: 'SEC-EVT-PASS',
      severity: 'pass',
      rule: 'events-guarded',
      title: `All ${eventCount} net events passed baseline hardening checks`,
      message: 'No unguarded admin events, client-trusted prices, or unvalidated economy mutations were found.',
    });
  }

  const counts = countBySeverity(findings);
  return buildResult(
    `Audited ${eventCount} net event(s): ${unguarded} flagged with risk findings (${counts.critical} critical, ${counts.high} high).`,
    findings,
    [
      { label: 'Net Events', value: eventCount, tone: 'neutral' },
      { label: 'Unguarded Events', value: unguarded, tone: unguarded > 0 ? 'bad' : 'good' },
      { label: 'Critical Findings', value: counts.critical, tone: counts.critical > 0 ? 'bad' : 'good' },
      { label: 'High Findings', value: counts.high, tone: counts.high > 0 ? 'warn' : 'good' },
    ],
    [
      'Always derive prices, permissions, and rewards exclusively on the server.',
      'Capture `local src = source` synchronously at the top of every event handler.',
      'Clamp numeric arguments to finite positive integers with explicit caps.',
    ],
    {
      label: 'Server-Side Guard Template',
      filename: 'secure_event_guard.lua',
      output: `-- Drop-in helper for server-side FiveM event validation
local cooldowns = {}

local function isRateLimited(src, key, ms)
    local now = GetGameTimer()
    cooldowns[src] = cooldowns[src] or {}
    if cooldowns[src][key] and (now - cooldowns[src][key]) < ms then
        return true
    end
    cooldowns[src][key] = now
    return false
end

local function parsePositiveInt(raw, maxVal)
    local n = tonumber(raw)
    if not n or n ~= n or n == math.huge or n == -math.huge then return nil end
    n = math.floor(n)
    if n <= 0 or (maxVal and n > maxVal) then return nil end
    return n
end

AddEventHandler('playerDropped', function()
    cooldowns[source] = nil
end)`,
    }
  );
}

const SAMPLE_SECRET_INPUT = `DISCORD_WEBHOOK=https://discord.com/api/webhooks/123456789012345678/AbCdEfGhIjKlMnOpQrStUvWxYz1234567890
local apiKey = "sk_live_51H9xExampleSecretKeyValueDoNotCommit12345"
set sv_licenseKey "cfxk_1234567890abcdef1234567890abcdef_abcd"
set mysql_connection_string "mysql://root:SuperSecretPass99@127.0.0.1/fivem"
local steamKey = "0123456789ABCDEF0123456789ABCDEF"
local safeVar = GetConvar("my_webhook_url", "")`;

function runSecretLeakScanner(input: string) {
  const lines = splitLines(input);
  const findings: ToolFinding[] = [];
  const patterns: Array<{ rule: string; label: string; severity: ToolFinding['severity']; regex: RegExp; fix: string }> = [
    {
      rule: 'discord-webhook',
      label: 'Discord webhook URL exposed',
      severity: 'critical',
      regex: /https:\/\/(?:canary\.|ptb\.)?discord(?:app)?\.com\/api\/webhooks\/\d+\/[A-Za-z0-9_-]{16,}/i,
      fix: 'Rotate the webhook immediately and load it from a server-only convar (`GetConvar("discord_webhook", "")`) stored in untracked `secrets.cfg`.',
    },
    {
      rule: 'cfx-license-key',
      label: 'FiveM Cfx license key literal',
      severity: 'critical',
      regex: /cfxk_[A-Za-z0-9_]{16,}/i,
      fix: 'Revoke the key in Cfx Keymaster and inject `sv_licenseKey` via environment variable or untracked config.',
    },
    {
      rule: 'mysql-credentials',
      label: 'Database connection string with inline password',
      severity: 'critical',
      regex: /(?:mysql|postgres|postgresql|mongodb):\/\/[^:\s'"]+:[^@\s'"]+@[^\s'"]+/i,
      fix: 'Move credentials to untracked server secrets and avoid committing connection strings with passwords.',
    },
    {
      rule: 'stripe-or-api-secret',
      label: 'Live API secret key pattern',
      severity: 'critical',
      regex: /\b(?:sk_live_|sk_test_|ghp_|gho_|xoxb-|AIza)[A-Za-z0-9_-]{16,}/,
      fix: 'Revoke and rotate the API key immediately, then store it strictly in environment variables.',
    },
    {
      rule: 'aws-access-key',
      label: 'AWS access key ID detected',
      severity: 'critical',
      regex: /\bAKIA[0-9A-Z]{16}\b/,
      fix: 'Deactivate the IAM key and use scoped, environment-injected credentials.',
    },
    {
      rule: 'jwt-token',
      label: 'Hardcoded JWT bearer token',
      severity: 'high',
      regex: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/,
      fix: 'Remove hardcoded tokens and obtain short-lived tokens dynamically at runtime.',
    },
    {
      rule: 'hex-api-key',
      label: 'Possible hardcoded 32-char hex API key',
      severity: 'medium',
      regex: /(?:key|token|secret|password)\s*[:=]\s*['"][A-Fa-f0-9]{32,}['"]/i,
      fix: 'Confirm this is not a Steam Web API key or shared secret; move sensitive values to server convars.',
    },
    {
      rule: 'steam-web-key',
      label: 'Steam Web API key assignment',
      severity: 'high',
      regex: /steam_webApiKey\s+['"][A-Za-z0-9]{16,}['"]/i,
      fix: 'Inject `steam_webApiKey` from a private config excluded by `.gitignore`.',
    },
  ];

  const redactedLines = lines.map((line, idx) => {
    let out = line;
    for (const p of patterns) {
      if (p.regex.test(line)) {
        findings.push({
          id: `SEC-LEAK-${p.rule}-${idx + 1}`,
          severity: p.severity,
          line: idx + 1,
          rule: p.rule,
          title: p.label,
          message: `Sensitive pattern matched on line ${idx + 1}. Never commit raw secrets to Git or release ZIPs.`,
          fix: p.fix,
        });
        out = out.replace(p.regex, '<REDACTED_' + p.rule.toUpperCase().replace(/-/g, '_') + '>');
      }
    }
    return out;
  });

  if (findings.length === 0) {
    findings.push({
      id: 'SEC-LEAK-PASS',
      severity: 'pass',
      rule: 'no-secrets-detected',
      title: 'No hardcoded secret patterns detected',
      message: `Scanned ${lines.length} line(s) across 8 secret signatures (webhooks, Cfx keys, DB URLs, API tokens, JWTs).`,
    });
  }

  return buildResult(
    `Scanned ${lines.length} line(s): ${findings.filter((f) => f.severity !== 'pass').length} potential secret leak(s) detected.`,
    findings,
    [
      { label: 'Lines Scanned', value: lines.length, tone: 'neutral' },
      { label: 'Leaks Found', value: findings.filter((f) => f.severity !== 'pass').length, tone: findings.some((f) => f.severity === 'critical') ? 'bad' : 'good' },
      { label: 'Signatures Checked', value: patterns.length, tone: 'neutral' },
    ],
    [
      'Add `secrets.cfg`, `.env`, and `*.key` to `.gitignore` before pushing releases.',
      'Rotate any credential that has ever appeared in a public repository or ZIP artifact.',
    ],
    {
      label: 'Redacted Safe Preview & .gitignore',
      filename: 'redacted_preview.txt',
      output: `# Redacted output\n${redactedLines.join('\n')}\n\n# Recommended .gitignore entries\n.env\n.env.*\nsecrets.cfg\n*.pem\n*.key\n`,
    }
  );
}

const SAMPLE_TRUST_BOUNDARY = `-- client/main.lua
TriggerServerEvent('garage:server:storeVehicle', plate, props, damage)
TriggerServerEvent('inventory:server:giveItem', targetId, itemName, count)
TriggerServerEvent('jobs:server:claimBonus', 5000)

-- server/main.lua
RegisterNetEvent('garage:server:storeVehicle', function(plate, props)
    local src = source
    MySQL.update('UPDATE player_vehicles SET mods = ? WHERE plate = ?', { json.encode(props), plate })
end)

RegisterNetEvent('inventory:server:giveItem', function(targetId, itemName, count)
    local src = source
    exports.ox_inventory:AddItem(targetId, itemName, count)
end)`;

function runTrustBoundaryMapper(input: string) {
  const lines = splitLines(input);
  const triggered = new Map<string, { line: number; args: string }>();
  const handled = new Map<string, { line: number; params: string }>();

  lines.forEach((raw, idx) => {
    const line = stripLuaComments(raw);
    const trig = line.match(/TriggerServerEvent\s*\(\s*['"]([^'"]+)['"]\s*(?:,\s*([^)]*))?\)/);
    if (trig) triggered.set(trig[1], { line: idx + 1, args: (trig[2] || '').trim() });
    const hnd = line.match(/Register(?:Net|Server)Event\s*\(\s*['"]([^'"]+)['"](?:\s*,\s*function\s*\(([^)]*)\))?/);
    if (hnd) handled.set(hnd[1], { line: idx + 1, params: (hnd[2] || '').trim() });
  });

  const findings: ToolFinding[] = [];
  const rows: string[] = ['Event Name | Client Trigger | Server Handler | Untrusted Params | Status'];

  for (const [ev, t] of triggered.entries()) {
    const h = handled.get(ev);
    const argsList = t.args ? t.args.split(',').map((s) => s.trim()).filter(Boolean) : [];
    const suspicious = argsList.filter((a) => /^\d+$|price|amount|money|cash|bank|reward|bonus|rank|role|admin/i.test(a));

    if (!h) {
      findings.push({
        id: `TB-ORPHAN-${t.line}`,
        severity: 'medium',
        line: t.line,
        rule: 'unmatched-server-event',
        title: `Client triggers "${ev}" with no handler in snippet`,
        message: 'Event crosses the client->server trust boundary without a visible server-side listener in this input.',
        fix: 'Confirm the handler exists on the server and enforces strict authorization and validation.',
      });
    }
    if (suspicious.length > 0) {
      findings.push({
        id: `TB-ARG-${t.line}`,
        severity: 'high',
        line: t.line,
        rule: 'high-risk-boundary-arg',
        title: `High-risk client argument(s) sent to "${ev}": ${suspicious.join(', ')}`,
        message: 'Economic amounts, prices, rewards, or role values sent from the client are completely attacker-controlled.',
        fix: 'Compute these values server-side from session state and authoritative config tables.',
      });
    }
    rows.push(`${ev} | L${t.line} | ${h ? `L${h.line}` : 'MISSING'} | ${argsList.length} (${suspicious.join(';') || 'none'}) | ${suspicious.length > 0 ? 'HIGH RISK' : h ? 'REVIEW' : 'UNMATCHED'}`);
  }

  for (const [ev, h] of handled.entries()) {
    if (!triggered.has(ev)) {
      findings.push({
        id: `TB-SRV-${h.line}`,
        severity: 'info',
        line: h.line,
        rule: 'server-handler-only',
        title: `Server event "${ev}" exposed without client trigger in snippet`,
        message: `Remember that any RegisterNetEvent can be invoked directly by exploit clients with arbitrary arguments (${h.params || 'none'}).`,
        fix: 'Validate every parameter regardless of whether your client UI normally sends it.',
      });
      rows.push(`${ev} | EXTERNAL | L${h.line} | ${h.params || 'none'} | EXPOSED`);
    }
  }

  if (triggered.size === 0 && handled.size === 0) {
    findings.push({
      id: 'TB-NONE',
      severity: 'info',
      rule: 'no-boundary-events',
      title: 'No client-server event crossings found',
      message: 'Include `TriggerServerEvent` and/or `RegisterNetEvent` lines to map trust boundaries.',
    });
  }

  return buildResult(
    `Mapped ${triggered.size} client trigger(s) and ${handled.size} server handler(s) across the trust boundary.`,
    findings,
    [
      { label: 'Client Triggers', value: triggered.size, tone: 'neutral' },
      { label: 'Server Handlers', value: handled.size, tone: 'neutral' },
      { label: 'Unmatched Triggers', value: Array.from(triggered.keys()).filter((k) => !handled.has(k)).length, tone: 'warn' },
      { label: 'High-Risk Crossings', value: findings.filter((f) => f.severity === 'high').length, tone: findings.some((f) => f.severity === 'high') ? 'bad' : 'good' },
    ],
    [
      'Treat every parameter crossing from client to server as attacker-controlled.',
      'Re-verify ownership (e.g. `citizenid` matches vehicle `plate`) before running SQL updates.',
    ],
    {
      label: 'Trust Boundary Matrix',
      filename: 'trust_boundary_matrix.md',
      output: rows.join('\n'),
    }
  );
}

const SAMPLE_ACE_CFG = `add_ace group.admin command allow
add_ace builtin.everyone command.revive allow
add_ace group.moderator command.kick allow
add_ace group.admin command.quit allow
add_ace group.user command.dv allow
add_principal identifier.license:abcdef1234567890 group.admin
add_principal identifier.fivem:12345 group.superadmin`;

function runAcePolicyAuditor(input: string) {
  const lines = splitLines(input);
  const findings: ToolFinding[] = [];
  let allowCount = 0;
  let denyCount = 0;
  let principalCount = 0;

  lines.forEach((raw, idx) => {
    const lineNo = idx + 1;
    const line = raw.trim();
    if (!line || line.startsWith('#')) return;

    const ace = line.match(/^add_ace\s+(\S+)\s+(\S+)\s+(allow|deny)$/i);
    if (ace) {
      const [, principal, perm, action] = ace;
      if (action.toLowerCase() === 'allow') allowCount++;
      else denyCount++;

      if (principal.toLowerCase() === 'builtin.everyone' && action.toLowerCase() === 'allow') {
        findings.push({
          id: `ACE-EVERYONE-${lineNo}`,
          severity: perm === 'command' || /admin|ban|kick|revive|give|stop|start|quit|ensure/i.test(perm) ? 'critical' : 'high',
          line: lineNo,
          rule: 'everyone-allow-grant',
          title: `Overly broad grant to builtin.everyone: ${perm}`,
          message: `Every connected player receives "${perm}". Dangerous commands can crash or hijack the server.`,
          fix: `Restrict "${perm}" to a specific staff group such as \`group.moderator\` or \`group.admin\`.`,
        });
      }
      if (/group\.(user|member|player|default)/i.test(principal) && action.toLowerCase() === 'allow' && /command\.(dv|car|give|ban|kick|quit|stop|restart)/i.test(perm)) {
        findings.push({
          id: `ACE-USER-${lineNo}`,
          severity: 'high',
          line: lineNo,
          rule: 'low-role-admin-perm',
          title: `Default role "${principal}" granted elevated command "${perm}"`,
          message: 'Regular player groups should not hold server management or entity-deletion commands.',
          fix: 'Move this ACE rule to `group.mod` or `group.admin` and add an explicit `deny` fallback if needed.',
        });
      }
      if (perm.toLowerCase() === 'command' && action.toLowerCase() === 'allow' && !/group\.(owner|superadmin|admin)/i.test(principal)) {
        findings.push({
          id: `ACE-WILDCARD-${lineNo}`,
          severity: 'critical',
          line: lineNo,
          rule: 'wildcard-command-grant',
          title: `Wildcard "command" allow given to ${principal}`,
          message: 'Granting bare `command` allows executing any server console command including `stop`, `exec`, and `quit`.',
          fix: 'Enumerate specific allowed commands instead of granting wildcard `command allow`.',
        });
      }
      if (/command\.quit/i.test(perm) && action.toLowerCase() === 'allow') {
        findings.push({
          id: `ACE-QUIT-${lineNo}`,
          severity: 'medium',
          line: lineNo,
          rule: 'quit-command-exposed',
          title: `command.quit allowed for ${principal}`,
          message: 'Allowing in-game `quit` invites accidental or malicious full server shutdowns.',
          fix: 'Deny `command.quit` for in-game admin groups and manage restarts strictly via txAdmin.',
        });
      }
    }

    const prin = line.match(/^add_principal\s+(\S+)\s+(\S+)$/i);
    if (prin) {
      principalCount++;
      const [, subject, group] = prin;
      if (/^identifier\.steam:/i.test(subject)) {
        findings.push({
          id: `ACE-STEAM-${lineNo}`,
          severity: 'low',
          line: lineNo,
          rule: 'steam-identifier-principal',
          title: `Principal uses Steam identifier (${group})`,
          message: 'FiveM recommends `identifier.license` or `identifier.fivem` since Steam can be absent or spoofed on unauthenticated clients.',
          fix: 'Prefer `identifier.fivem:<id>` or `identifier.license:<hash>`.',
        });
      }
    }
  });

  if (allowCount === 0 && principalCount === 0) {
    findings.push({
      id: 'ACE-EMPTY',
      severity: 'info',
      rule: 'no-ace-rules',
      title: 'No add_ace or add_principal rules found',
      message: 'Paste your `server.cfg` or `permissions.cfg` ACE section to audit least-privilege compliance.',
    });
  } else if (denyCount === 0) {
    findings.push({
      id: 'ACE-NO-DENY',
      severity: 'low',
      rule: 'no-explicit-deny',
      title: 'Policy has zero explicit deny rules',
      message: 'Adding explicit `deny` overrides for `command.quit`, `command.stop`, and `command.exec` hardens staff groups.',
      fix: 'Add `add_ace group.admin command.quit deny` after your base allow rule.',
    });
  }

  return buildResult(
    `Audited ${allowCount} allow, ${denyCount} deny, and ${principalCount} principal rule(s).`,
    findings,
    [
      { label: 'Allow Rules', value: allowCount, tone: 'neutral' },
      { label: 'Deny Rules', value: denyCount, tone: denyCount > 0 ? 'good' : 'warn' },
      { label: 'Principals', value: principalCount, tone: 'neutral' },
      { label: 'Critical Issues', value: findings.filter((f) => f.severity === 'critical').length, tone: findings.some((f) => f.severity === 'critical') ? 'bad' : 'good' },
    ],
    [
      'Follow least-privilege: inherit `group.admin` from `group.moderator` and explicitly deny destructive commands.',
      'Prefer `identifier.fivem:` principals over legacy `steam:` identifiers.',
    ],
    {
      label: 'Hardened permissions.cfg Baseline',
      filename: 'permissions_hardened.cfg',
      output: `# Hardened ACE baseline\nadd_ace group.admin command.kick allow\nadd_ace group.admin command.ban allow\nadd_ace group.admin command.quit deny\nadd_ace group.admin command.stop deny\nadd_ace group.admin command.exec deny\nadd_ace group.moderator command.kick allow\nadd_principal group.admin group.moderator\n`,
    }
  );
}

const SAMPLE_NUI_JS = `window.addEventListener('message', (event) => {
  const data = event.data;
  if (data.action === 'showAlert') {
    document.getElementById('alert-box').innerHTML = data.html;
    document.title = data.title;
  }
  if (data.evalCode) {
    eval(data.evalCode);
  }
});

function submitOrder(item, qty) {
  fetch('https://my_shop/purchase', {
    method: 'POST',
    body: JSON.stringify({ item, qty })
  });
}

-- client.lua
RegisterNUICallback('purchase', function(data, cb)
    TriggerServerEvent('my_shop:server:buy', data.item, data.qty)
    cb('ok')
end)`;

function runNuiXssAuditor(input: string) {
  const lines = splitLines(input);
  const findings: ToolFinding[] = [];
  const sinks: Array<{ rule: string; severity: ToolFinding['severity']; title: string; regex: RegExp; fix: string }> = [
    { rule: 'inner-html-sink', severity: 'critical', title: 'Unsafe innerHTML / outerHTML assignment', regex: /\.(?:innerHTML|outerHTML)\s*=/, fix: 'Use `textContent` or framework-escaped JSX/template bindings instead of raw HTML injection.' },
    { rule: 'dangerously-set-html', severity: 'high', title: 'React dangerouslySetInnerHTML usage', regex: /dangerouslySetInnerHTML/, fix: 'Remove raw HTML injection or sanitize with DOMPurify allowlists before rendering.' },
    { rule: 'eval-sink', severity: 'critical', title: 'Dynamic eval() / new Function() execution', regex: /\beval\s*\(|new\s+Function\s*\(/, fix: 'Never evaluate NUI message data as code. Use an explicit action switch/map.' },
    { rule: 'document-write', severity: 'high', title: 'document.write() DOM sink', regex: /document\.write\s*\(/, fix: 'Use `document.createElement` and `textContent`.' },
    { rule: 'insert-adjacent-html', severity: 'high', title: 'insertAdjacentHTML() sink', regex: /insertAdjacentHTML\s*\(/, fix: 'Sanitize HTML or construct DOM nodes with `textContent`.' },
    { rule: 'unverified-origin', severity: 'low', title: 'NUI fetch missing Content-Type header', regex: /fetch\s*\(\s*['"]https:\/\/[^'"]+/, fix: 'Include `headers: { "Content-Type": "application/json; charset=UTF-8" }` and handle non-OK responses.' },
  ];

  let callbacks = 0;
  let messageListeners = 0;

  lines.forEach((line, idx) => {
    const lineNo = idx + 1;
    if (/addEventListener\s*\(\s*['"]message['"]/.test(line)) messageListeners++;
    if (/RegisterNUICallback\s*\(/.test(line)) {
      callbacks++;
      const block = lines.slice(idx, Math.min(lines.length, idx + 8)).join('\n');
      if (!/\bcb\s*\(/.test(block)) {
        findings.push({
          id: `NUI-CB-${lineNo}`,
          severity: 'medium',
          line: lineNo,
          rule: 'missing-nui-cb',
          title: 'RegisterNUICallback may miss cb(...) invocation',
          message: 'Failing to invoke `cb(...)` leaves the NUI fetch promise pending forever and leaks CEF memory.',
          fix: 'Always call `cb({ ok: true })` (or `{ ok: false }`) on every return path.',
        });
      }
      if (/TriggerServerEvent/.test(block) && !/type\s*\(|tonumber|if\s+data/.test(block)) {
        findings.push({
          id: `NUI-UNVAL-${lineNo}`,
          severity: 'medium',
          line: lineNo,
          rule: 'unvalidated-nui-forward',
          title: 'NUI callback forwards raw data straight to TriggerServerEvent',
          message: 'Validate shape and non-empty fields in Lua before forwarding, and still re-validate everything on the server.',
          fix: 'Check `if type(data) ~= "table" then return cb({ ok = false }) end` and validate field types.',
        });
      }
    }
    for (const s of sinks) {
      if (s.regex.test(line)) {
        findings.push({
          id: `NUI-${s.rule}-${lineNo}`,
          severity: s.severity,
          line: lineNo,
          rule: s.rule,
          title: s.title,
          message: `Matched unsafe sink on line ${lineNo}: \`${line.trim().slice(0, 72)}\``,
          fix: s.fix,
        });
      }
    }
  });

  if (findings.length === 0) {
    findings.push({
      id: 'NUI-PASS',
      severity: 'pass',
      rule: 'nui-clean',
      title: 'No dangerous NUI XSS or callback sinks detected',
      message: 'All inspected lines avoided innerHTML, eval, document.write, and missing cb() calls.',
    });
  }

  return buildResult(
    `Scanned ${lines.length} line(s) (${messageListeners} message listener, ${callbacks} NUI callback): ${findings.filter((f) => f.severity !== 'pass').length} issue(s).`,
    findings,
    [
      { label: 'Message Listeners', value: messageListeners, tone: 'neutral' },
      { label: 'NUI Callbacks', value: callbacks, tone: 'neutral' },
      { label: 'XSS / Eval Sinks', value: findings.filter((f) => f.severity === 'critical' || f.severity === 'high').length, tone: findings.some((f) => f.severity === 'critical') ? 'bad' : 'good' },
    ],
    [
      'Set a strict Content-Security-Policy meta tag in `index.html` (`script-src \'self\'`).',
      'Always render player names, chat messages, and item labels via `textContent`, never `innerHTML`.',
    ],
    {
      label: 'Recommended NUI CSP Meta Tag',
      filename: 'nui_csp.html',
      output: `<meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; connect-src 'self' https://*; object-src 'none'; base-uri 'self';" />`,
    }
  );
}

const SAMPLE_HTTP_LUA = `PerformHttpRequest('http://api.example.com/payout', function(status, body, headers)
    local data = json.decode(body)
    TriggerClientEvent('notify', -1, data.msg)
end, 'POST', json.encode({ player = src }))

PerformHttpRequest(GetConvar('webhook_url', ''), function(status, body)
    if status == 200 then print('Sent') end
end, 'POST', json.encode(payload), { ['Content-Type'] = 'application/json' })`;

function runHttpWebhookHardening(input: string) {
  const lines = splitLines(input);
  const findings: ToolFinding[] = [];
  let httpCalls = 0;

  for (let i = 0; i < lines.length; i++) {
    const raw = stripLuaComments(lines[i]);
    if (!/PerformHttpRequest\s*\(/.test(raw)) continue;
    httpCalls++;
    const lineNo = i + 1;
    const block = lines.slice(i, Math.min(lines.length, i + 10)).join('\n');

    if (/['"]http:\/\//i.test(raw)) {
      findings.push({
        id: `HTTP-TLS-${lineNo}`,
        severity: 'high',
        line: lineNo,
        rule: 'plaintext-http',
        title: 'Plaintext http:// endpoint used in PerformHttpRequest',
        message: 'Unencrypted HTTP exposes tokens, player data, and webhook payloads to interception and tampering.',
        fix: 'Upgrade the endpoint URL to `https://`.',
      });
    }
    if (!/status\s*[=~]=\s*2\d\d|err\s*[=~]=\s*2\d\d|statusCode\s*[=~]=\s*2\d\d|status\s*>=\s*200/i.test(block)) {
      findings.push({
        id: `HTTP-STATUS-${lineNo}`,
        severity: 'medium',
        line: lineNo,
        rule: 'missing-status-check',
        title: 'HTTP callback does not validate status code (e.g. 200/204)',
        message: 'Rate limits (429), server errors (5xx), or empty bodies will fail silently or crash `json.decode`.',
        fix: 'Check `if status < 200 or status >= 300 or not body then return end` before decoding.',
      });
    }
    if (/json\.decode\s*\(/.test(block) && !/pcall\s*\(\s*json\.decode/.test(block)) {
      findings.push({
        id: `HTTP-JSON-${lineNo}`,
        severity: 'medium',
        line: lineNo,
        rule: 'unguarded-json-decode',
        title: 'json.decode() called on remote HTTP body without pcall',
        message: 'An HTML error page or truncated response will throw an unhandled Lua exception.',
        fix: 'Wrap with `local ok, data = pcall(json.decode, body)` and verify `ok and type(data) == "table"`.',
      });
    }
    if (!/Content-Type/i.test(block) && /'POST'|\"POST\"|'PUT'|\"PUT\"/.test(block)) {
      findings.push({
        id: `HTTP-CT-${lineNo}`,
        severity: 'low',
        line: lineNo,
        rule: 'missing-content-type',
        title: 'POST/PUT request omits Content-Type header',
        message: 'Many webhooks (including Discord) reject JSON bodies without `application/json`.',
        fix: 'Pass `{ ["Content-Type"] = "application/json" }` as the 5th argument.',
      });
    }
    if (/url\s*=\s*data\.|PerformHttpRequest\s*\(\s*(?:url|arg|param|input)/i.test(raw)) {
      findings.push({
        id: `HTTP-SSRF-${lineNo}`,
        severity: 'critical',
        line: lineNo,
        rule: 'dynamic-url-ssrf',
        title: 'Dynamic URL passed to PerformHttpRequest (SSRF risk)',
        message: 'Allowing variable/user-controlled URLs lets attackers probe internal services (127.0.0.1, metadata endpoints).',
        fix: 'Restrict outbound URLs to an explicit HTTPS hostname allowlist.',
      });
    }
  }

  if (httpCalls === 0) {
    findings.push({
      id: 'HTTP-NONE',
      severity: 'info',
      rule: 'no-http-calls',
      title: 'No PerformHttpRequest calls detected',
      message: 'Paste server Lua code containing `PerformHttpRequest` to audit TLS, status checks, SSRF, and JSON parsing.',
    });
  } else if (findings.length === 0) {
    findings.push({
      id: 'HTTP-PASS',
      severity: 'pass',
      rule: 'http-hardened',
      title: `All ${httpCalls} HTTP request(s) look properly hardened`,
      message: 'HTTPS, status checks, and safe headers were detected.',
    });
  }

  return buildResult(
    `Inspected ${httpCalls} outbound HTTP call(s): ${findings.filter((f) => f.severity !== 'pass').length} hardening issue(s).`,
    findings,
    [
      { label: 'HTTP Calls', value: httpCalls, tone: 'neutral' },
      { label: 'TLS Issues', value: findings.filter((f) => f.rule === 'plaintext-http').length, tone: findings.some((f) => f.rule === 'plaintext-http') ? 'bad' : 'good' },
      { label: 'SSRF Risks', value: findings.filter((f) => f.rule === 'dynamic-url-ssrf').length, tone: findings.some((f) => f.rule === 'dynamic-url-ssrf') ? 'bad' : 'good' },
    ],
    [
      'Never embed Discord webhook URLs in client scripts; send them strictly from server-side code.',
      'Always wrap remote `json.decode` calls inside `pcall` and handle HTTP 429 retry-after headers.',
    ]
  );
}

const SAMPLE_RCE_LUA = `RegisterNetEvent('util:run', function(code)
    local fn = load(code)
    if fn then fn() end
end)

RegisterCommand('sh', function(src, args)
    os.execute(table.concat(args, ' '))
end)

local out = io.popen('ls -la')
assert(loadstring(remotePatch))()`;

function runRceBlocker(input: string) {
  const lines = splitLines(input);
  const findings: ToolFinding[] = [];
  const rules: Array<{ rule: string; severity: ToolFinding['severity']; title: string; regex: RegExp; fix: string }> = [
    { rule: 'lua-load-exec', severity: 'critical', title: 'Dynamic Lua execution via load() / loadstring()', regex: /\b(?:load|loadstring)\s*\(/, fix: 'Remove dynamic code compilation and use explicit command/handler dispatch tables.' },
    { rule: 'os-execute', severity: 'critical', title: 'Shell execution via os.execute()', regex: /\bos\.execute\s*\(/, fix: 'Never run OS shell commands from FiveM Lua. Replace with safe native APIs or isolated Node services.' },
    { rule: 'io-popen', severity: 'critical', title: 'Process spawn via io.popen()', regex: /\bio\.popen\s*\(/, fix: 'Remove `io.popen`; never pass player or network input to a shell.' },
    { rule: 'debug-lib', severity: 'high', title: 'Unsafe debug.* library manipulation', regex: /\bdebug\.(?:getupvalue|setupvalue|sethook|setfenv|getregistry)\s*\(/, fix: 'Avoid mutating Lua runtime internals in production resources.' },
    { rule: 'raw-exec-command', severity: 'high', title: 'Dynamic ExecuteCommand() invocation', regex: /\bExecuteCommand\s*\([^'"]/, fix: 'Ensure `ExecuteCommand` never concatenates player names, reasons, or arguments (command injection).' },
    { rule: 'file-write-dynamic', severity: 'high', title: 'Arbitrary file write via io.open(..., "w")', regex: /\bio\.open\s*\([^,]+,\s*['"][wa]/, fix: 'Use `SaveResourceFile` scoped strictly to the current resource with validated filenames (no `..`).' },
    { rule: 'require-dynamic', severity: 'medium', title: 'Dynamic module loading via non-literal require()', regex: /\brequire\s*\([^'"]/, fix: 'Pass only constant string literals to `require()`.' },
  ];

  lines.forEach((raw, idx) => {
    const line = stripLuaComments(raw);
    if (!line.trim()) return;
    for (const r of rules) {
      if (r.regex.test(line)) {
        findings.push({
          id: `RCE-${r.rule}-${idx + 1}`,
          severity: r.severity,
          line: idx + 1,
          rule: r.rule,
          title: r.title,
          message: `Matched dangerous execution primitive on line ${idx + 1}.`,
          fix: r.fix,
        });
      }
    }
  });

  if (findings.length === 0) {
    findings.push({
      id: 'RCE-PASS',
      severity: 'pass',
      rule: 'no-rce-primitives',
      title: 'Zero remote code execution primitives detected',
      message: `Checked ${lines.length} line(s) for load/loadstring, os.execute, io.popen, dynamic ExecuteCommand, and debug hooks.`,
    });
  }

  return buildResult(
    `RCE blocker scanned ${lines.length} line(s): ${findings.filter((f) => f.severity === 'critical').length} critical primitive(s) found.`,
    findings,
    [
      { label: 'Lines Scanned', value: lines.length, tone: 'neutral' },
      { label: 'Critical RCE Hits', value: findings.filter((f) => f.severity === 'critical').length, tone: findings.some((f) => f.severity === 'critical') ? 'bad' : 'good' },
      { label: 'High Risk Hits', value: findings.filter((f) => f.severity === 'high').length, tone: findings.some((f) => f.severity === 'high') ? 'warn' : 'good' },
    ],
    [
      'Block releases in CI whenever `load(`, `loadstring(`, `os.execute(`, or `io.popen(` appear in runtime code.',
      'Reject any third-party resource containing obfuscated Lua plus dynamic execution helpers.',
    ]
  );
}

const SAMPLE_RATELIMIT_LUA = `RegisterNetEvent('atm:server:withdraw', function(amount)
    local src = source
    Player.Functions.RemoveMoney('bank', amount)
end)

local lastClaim = {}
RegisterNetEvent('daily:server:claim', function()
    local src = source
    if lastClaim[src] and os.time() - lastClaim[src] < 60 then return end
    lastClaim[src] = os.time()
    Player.Functions.AddMoney('cash', 500)
end)

RegisterNetEvent('mysql:server:searchLogs', function(query)
    local src = source
    MySQL.query('SELECT * FROM logs WHERE message LIKE ?', { '%' .. query .. '%' })
end)`;

function runRateLimitCoverageChecker(input: string) {
  const lines = splitLines(input);
  const findings: ToolFinding[] = [];
  let total = 0;
  let covered = 0;

  for (let i = 0; i < lines.length; i++) {
    const raw = stripLuaComments(lines[i]);
    const ev = raw.match(/Register(?:Net|Server)Event\s*\(\s*['"]([^'"]+)['"]/);
    if (!ev) continue;
    total++;
    const body = lines.slice(i, Math.min(lines.length, i + 18)).join('\n');
    const hasLimiter = /cooldown|rateLimit|lastCall|lastClaim|lastUsed|bucket|throttle|GetGameTimer|os\.time/i.test(body);
    const isExpensive = /MySQL\.|AddMoney|RemoveMoney|AddItem|RemoveItem|PerformHttpRequest|TriggerClientEvent\s*\([^,]+,\s*-1/i.test(body);

    if (hasLimiter) {
      covered++;
    } else {
      findings.push({
        id: `RL-${i + 1}`,
        severity: isExpensive ? 'high' : 'medium',
        line: i + 1,
        rule: 'missing-rate-limit',
        title: `Event "${ev[1]}" lacks cooldown / rate limiting`,
        message: isExpensive
          ? 'This handler performs expensive DB/HTTP/economy/broadcast work and can be flooded by a modified client.'
          : 'Adding a per-player cooldown protects against accidental double-triggers and event spam.',
        fix: `Add a per-source timestamp guard using \`GetGameTimer()\` or \`os.time()\` and clean up on \`playerDropped\`.`,
      });
    }
  }

  const pct = total > 0 ? Math.round((covered / total) * 100) : 100;
  if (total === 0) {
    findings.push({
      id: 'RL-NONE',
      severity: 'info',
      rule: 'no-events',
      title: 'No RegisterNetEvent handlers found',
      message: 'Paste server Lua event handlers to calculate rate-limit coverage.',
    });
  } else if (covered === total) {
    findings.push({
      id: 'RL-PASS',
      severity: 'pass',
      rule: 'full-coverage',
      title: `100% rate-limit coverage across ${total} event(s)`,
      message: 'Every detected net event includes cooldown or throttling checks.',
    });
  }

  return buildResult(
    `Rate-limit coverage: ${covered}/${total} event(s) protected (${pct}%).`,
    findings,
    [
      { label: 'Coverage', value: `${pct}%`, tone: pct >= 80 ? 'good' : pct >= 50 ? 'warn' : 'bad' },
      { label: 'Protected', value: covered, tone: 'good' },
      { label: 'Unprotected', value: total - covered, tone: total - covered > 0 ? 'warn' : 'good' },
    ],
    [
      'Prioritize rate limits on SQL queries, Discord webhooks, economy mutations, and `-1` global broadcasts.',
      'Always delete `cooldowns[source] = nil` inside `playerDropped` to prevent memory leaks.',
    ],
    undefined,
    pct
  );
}

const SAMPLE_DUPE_LUA = `RegisterNetEvent('bank:server:transfer', function(targetId, amount)
    local src = source
    local sender = QBCore.Functions.GetPlayer(src)
    local target = QBCore.Functions.GetPlayer(targetId)
    target.Functions.AddMoney('bank', amount)
    Wait(500)
    sender.Functions.RemoveMoney('bank', amount)
end)

RegisterNetEvent('stash:server:deposit', function(item, count)
    local src = source
    exports.ox_inventory:AddItem('stash_1', item, count)
    if exports.ox_inventory:RemoveItem(src, item, count) then
        print('deposited')
    end
end)`;

function runEconomyDupeFinder(input: string) {
  const lines = splitLines(input);
  const findings: ToolFinding[] = [];

  for (let i = 0; i < lines.length; i++) {
    const raw = stripLuaComments(lines[i]);
    const ev = raw.match(/Register(?:Net|Server)Event\s*\(\s*['"]([^'"]+)['"]/);
    if (!ev) continue;
    const block = lines.slice(i, Math.min(lines.length, i + 25));
    const joined = block.join('\n');

    const addIdx = block.findIndex((l) => /AddMoney|AddItem|addInventoryItem|addAccountMoney/i.test(l));
    const remIdx = block.findIndex((l) => /RemoveMoney|RemoveItem|removeInventoryItem|removeAccountMoney/i.test(l));
    const waitIdx = block.findIndex((l) => /\bWait\s*\(|\bCitizen\.Wait\s*\(/i.test(l));

    if (addIdx !== -1 && remIdx !== -1 && addIdx < remIdx) {
      findings.push({
        id: `DUPE-ORDER-${i + 1}`,
        severity: 'critical',
        line: i + 1 + addIdx,
        rule: 'credit-before-debit',
        title: `Event "${ev[1]}" credits BEFORE debiting (classic dupe bug)`,
        message: 'If the player disconnects, lacks balance, or triggers a race condition after AddMoney/AddItem, value is duplicated.',
        fix: 'ALWAYS debit (`if not RemoveMoney(...) then return end` / `RemoveItem`) first, check the boolean return value, and only then credit the destination.',
      });
    }
    if (addIdx !== -1 && remIdx !== -1 && waitIdx !== -1 && Math.min(addIdx, remIdx) < waitIdx && waitIdx < Math.max(addIdx, remIdx)) {
      findings.push({
        id: `DUPE-WAIT-${i + 1}`,
        severity: 'critical',
        line: i + 1 + waitIdx,
        rule: 'yield-between-transfer',
        title: `Event "${ev[1]}" yields with Wait() between credit and debit`,
        message: 'Yielding inside an economy transfer opens a wide replay/disconnect duplication window.',
        fix: 'Remove `Wait()` between debit and credit, or guard with an atomic per-player transaction lock / SQL transaction.',
      });
    }
    if (/transfer|give|deposit|withdraw|sell|buy/i.test(ev[1]) && !/if\s+[^n]*Remove(?:Money|Item)|==\s*true/i.test(joined)) {
      findings.push({
        id: `DUPE-UNCHECKED-${i + 1}`,
        severity: 'high',
        line: i + 1,
        rule: 'unchecked-debit-return',
        title: `Event "${ev[1]}" does not verify debit success before rewarding`,
        message: 'When `RemoveItem`/`RemoveMoney` returns false (insufficient funds/items), execution continues and grants free value.',
        fix: 'Gate rewards with `if not Player.Functions.RemoveMoney(...) then return end`.',
      });
    }
    if (/amount|count|qty/i.test(joined) && !/math\.floor/.test(joined)) {
      findings.push({
        id: `DUPE-FLOAT-${i + 1}`,
        severity: 'medium',
        line: i + 1,
        rule: 'fractional-quantity',
        title: `Event "${ev[1]}" allows non-integer amount/count`,
        message: 'Floating-point quantities like `0.4` or `-1` can bypass item count checks or round favorably.',
        fix: 'Enforce `amount = math.floor(tonumber(amount) or 0); if amount <= 0 then return end`.',
      });
    }
  }

  if (findings.length === 0) {
    findings.push({
      id: 'DUPE-PASS',
      severity: 'pass',
      rule: 'no-dupe-patterns',
      title: 'No credit-before-debit or yield race dupe patterns detected',
      message: 'Keep using atomic debit-first checks and per-player mutex locks on high-value transfers.',
    });
  }

  return buildResult(
    `Economy dupe scan complete: ${findings.filter((f) => f.severity === 'critical').length} critical race/order defect(s).`,
    findings,
    [
      { label: 'Critical Dupe Risks', value: findings.filter((f) => f.severity === 'critical').length, tone: findings.some((f) => f.severity === 'critical') ? 'bad' : 'good' },
      { label: 'High Risks', value: findings.filter((f) => f.severity === 'high').length, tone: findings.some((f) => f.severity === 'high') ? 'warn' : 'good' },
      { label: 'Total Findings', value: findings.filter((f) => f.severity !== 'pass').length, tone: 'neutral' },
    ],
    [
      'Use debit -> verify return true -> credit -> audit log ordering on every transfer.',
      'Wrap multi-row SQL balance changes in `MySQL.transaction`.',
    ]
  );
}

const SAMPLE_PII_LOG = `print('Player joined:', json.encode(GetPlayerIdentifiers(src)))
console.log('User email:', user.email, 'IP:', GetPlayerEndpoint(src))
MySQL.insert('INSERT INTO logs (msg) VALUES (?)', { 'Auth token: ' .. token })
TriggerEvent('log:discord', 'Banned player john.doe@example.com from 192.168.1.45')
print('Safe summary: player dropped, reason timeout')`;

function runPrivacyPiiLogScanner(input: string) {
  const lines = splitLines(input);
  const findings: ToolFinding[] = [];
  const piiPatterns: Array<{ rule: string; severity: ToolFinding['severity']; title: string; regex: RegExp; fix: string }> = [
    { rule: 'ip-address-log', severity: 'high', title: 'Player IP address written to log/output', regex: /GetPlayerEndpoint\s*\(|\b(?:\d{1,3}\.){3}\d{1,3}\b/, fix: 'Never print or send player IP addresses to Discord webhooks or plain logs; store a salted hash only if strictly required.' },
    { rule: 'email-pii', severity: 'high', title: 'Email address or user.email logged', regex: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}|\.email\b/, fix: 'Mask emails (e.g. `j***@domain.com`) or log internal user IDs instead.' },
    { rule: 'full-identifiers-dump', severity: 'medium', title: 'Full player identifiers array dumped to log', regex: /GetPlayerIdentifiers\s*\(/, fix: 'Log only a non-sensitive display handle or hashed identifier rather than dumping IP/Steam/Discord/license arrays.' },
    { rule: 'token-logged', severity: 'critical', title: 'Auth token / password referenced inside log statement', regex: /(?:print|console\.log|logger|log:)\s*.*(?:token|password|secret|cookie|authorization)/i, fix: 'Strip credentials and bearer tokens before emitting structured log lines.' },
  ];

  lines.forEach((raw, idx) => {
    const lineNo = idx + 1;
    for (const p of piiPatterns) {
      if (p.regex.test(raw)) {
        findings.push({
          id: `PII-${p.rule}-${lineNo}`,
          severity: p.severity,
          line: lineNo,
          rule: p.rule,
          title: p.title,
          message: `Potential personal/sensitive data exposure detected on line ${lineNo}.`,
          fix: p.fix,
        });
      }
    }
  });

  if (findings.length === 0) {
    findings.push({
      id: 'PII-PASS',
      severity: 'pass',
      rule: 'no-pii-logged',
      title: 'No IP, email, token, or raw identifier leaks found in logs',
      message: `Inspected ${lines.length} line(s) for privacy/GDPR log hygiene.`,
    });
  }

  return buildResult(
    `Privacy/PII scan found ${findings.filter((f) => f.severity !== 'pass').length} log exposure(s) across ${lines.length} line(s).`,
    findings,
    [
      { label: 'Lines Scanned', value: lines.length, tone: 'neutral' },
      { label: 'PII Exposures', value: findings.filter((f) => f.severity !== 'pass').length, tone: findings.some((f) => f.severity !== 'pass') ? 'warn' : 'good' },
      { label: 'Critical Leaks', value: findings.filter((f) => f.severity === 'critical').length, tone: findings.some((f) => f.severity === 'critical') ? 'bad' : 'good' },
    ],
    [
      'Set explicit retention limits (e.g. 30 days) for moderation and telemetry logs.',
      'Exclude IP addresses and raw identifier dumps from third-party Discord webhook logs.',
    ]
  );
}

export const SECURITY_ANALYSIS_RUNNERS: ToolRunnerSpec[] = [
  {
    productId: 'SQD-031',
    slug: 'secure-event-auditor-pro',
    categoryId: 'security-analysis',
    inputLabel: 'Server Lua Event Code',
    inputLabelAr: 'كود أحداث Lua على السيرفر',
    inputPlaceholder: 'Paste RegisterNetEvent handlers...',
    sampleInput: SAMPLE_SECURE_EVENT_LUA,
    run: runSecureEventAuditor,
  },
  {
    productId: 'SQD-032',
    slug: 'secret-leak-preflight-scanner',
    categoryId: 'security-analysis',
    inputLabel: 'Config / Code / .env Snippet',
    inputLabelAr: 'مقطع الإعدادات أو الكود أو ملف .env',
    inputPlaceholder: 'Paste server.cfg, Lua, or JS files...',
    sampleInput: SAMPLE_SECRET_INPUT,
    run: runSecretLeakScanner,
  },
  {
    productId: 'SQD-033',
    slug: 'client-trust-boundary-mapper',
    categoryId: 'security-analysis',
    inputLabel: 'Combined Client & Server Lua',
    inputLabelAr: 'كود العميل والسيرفر المجمع (Lua)',
    inputPlaceholder: 'Paste TriggerServerEvent + RegisterNetEvent code...',
    sampleInput: SAMPLE_TRUST_BOUNDARY,
    run: runTrustBoundaryMapper,
  },
  {
    productId: 'SQD-034',
    slug: 'ace-permission-policy-auditor',
    categoryId: 'security-analysis',
    inputLabel: 'ACE Rules (server.cfg / permissions.cfg)',
    inputLabelAr: 'قواعد الصلاحيات ACE',
    inputPlaceholder: 'Paste add_ace / add_principal rules...',
    sampleInput: SAMPLE_ACE_CFG,
    run: runAcePolicyAuditor,
  },
  {
    productId: 'SQD-035',
    slug: 'nui-xss-callback-auditor',
    categoryId: 'security-analysis',
    inputLabel: 'NUI JS / HTML & Lua Callbacks',
    inputLabelAr: 'كود واجهة NUI ونداءات Callback',
    inputPlaceholder: 'Paste NUI JS message listeners and RegisterNUICallback...',
    sampleInput: SAMPLE_NUI_JS,
    run: runNuiXssAuditor,
  },
  {
    productId: 'SQD-036',
    slug: 'http-webhook-hardening-check',
    categoryId: 'security-analysis',
    inputLabel: 'Server HTTP / Webhook Lua',
    inputLabelAr: 'كود طلبات HTTP و الـ Webhooks',
    inputPlaceholder: 'Paste PerformHttpRequest snippets...',
    sampleInput: SAMPLE_HTTP_LUA,
    run: runHttpWebhookHardening,
  },
  {
    productId: 'SQD-037',
    slug: 'remote-code-exec-blocker',
    categoryId: 'security-analysis',
    inputLabel: 'Lua Source to Scan for RCE Primitives',
    inputLabelAr: 'كود Lua للفحص ضد التنفيذ عن بعد (RCE)',
    inputPlaceholder: 'Paste Lua source...',
    sampleInput: SAMPLE_RCE_LUA,
    run: runRceBlocker,
  },
  {
    productId: 'SQD-038',
    slug: 'ratelimit-coverage-checker',
    categoryId: 'security-analysis',
    inputLabel: 'Server Lua Event Handlers',
    inputLabelAr: 'معالجات أحداث السيرفر',
    inputPlaceholder: 'Paste RegisterNetEvent blocks...',
    sampleInput: SAMPLE_RATELIMIT_LUA,
    run: runRateLimitCoverageChecker,
  },
  {
    productId: 'SQD-039',
    slug: 'economy-dupe-pattern-finder',
    categoryId: 'security-analysis',
    inputLabel: 'Economy / Inventory Transfer Lua',
    inputLabelAr: 'كود التحويلات الاقتصادية والمخزون',
    inputPlaceholder: 'Paste AddMoney/RemoveMoney/AddItem handlers...',
    sampleInput: SAMPLE_DUPE_LUA,
    run: runEconomyDupeFinder,
  },
  {
    productId: 'SQD-040',
    slug: 'privacy-pii-log-scanner',
    categoryId: 'security-analysis',
    inputLabel: 'Logging / Webhook Output Code',
    inputLabelAr: 'كود السجلات وطباعة البيانات',
    inputPlaceholder: 'Paste print / console.log / webhook logging code...',
    sampleInput: SAMPLE_PII_LOG,
    run: runPrivacyPiiLogScanner,
  },
];

export { uniqueStrings };
