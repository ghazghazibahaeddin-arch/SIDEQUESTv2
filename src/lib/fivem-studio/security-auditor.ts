import type {
  EventInventoryItem,
  SecurityAuditReport,
  SecurityFinding,
  SecuritySeverity,
  StudioProjectFile,
  VerificationStatus,
} from './types.ts';
import { classifyResourceFile } from './analyzer.ts';

function isCommentLine(line: string): boolean {
  const t = line.trim();
  return t.startsWith('--') || t.startsWith('//') || t.startsWith('*');
}

function getNearbyWindow(lines: string[], idx: number, after = 24): string {
  return lines.slice(idx, Math.min(lines.length, idx + after)).join('\n');
}

const SEVERITY_RANK: Record<SecuritySeverity, number> = {
  Critical: 5,
  High: 4,
  Medium: 3,
  Low: 2,
  Informational: 1,
};

export function auditFiveMResourceSecurity(
  files: StudioProjectFile[],
  resourceName = 'untitled_resource'
): SecurityAuditReport {
  const findings: SecurityFinding[] = [];
  const events: EventInventoryItem[] = [];

  for (const file of files) {
    const filePath = file.path.replace(/\\/g, '/').replace(/^\/+/, '');
    const kind = file.kind || classifyResourceFile(filePath);
    const side: EventInventoryItem['side'] =
      kind === 'client' ? 'client' : kind === 'server' ? 'server' : kind === 'shared' ? 'shared' : 'unknown';

    const lines = file.content.split(/\r?\n/);

    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      const lineNo = i + 1;
      if (isCommentLine(line)) continue;

      // 1. Hardcoded Discord webhooks or secret tokens in ANY file (critical if client/shared/NUI)
      if (/https:\/\/(?:ptb\.|canary\.)?discord(?:app)?\.com\/api\/webhooks\/\d+\/[A-Za-z0-9_-]{20,}/i.test(line)) {
        const isClientSide = side === 'client' || side === 'shared' || kind === 'nui' || kind === 'config';
        findings.push({
          id: `sec-webhook-${filePath}-${lineNo}`,
          ruleId: 'HARDCODED_DISCORD_WEBHOOK',
          title: 'Hardcoded Discord webhook URL detected',
          severity: isClientSide ? 'Critical' : 'High',
          confidenceClass: 'Confirmed Vulnerability',
          file: filePath,
          line: lineNo,
          snippet: line.trim().slice(0, 140),
          eventName: null,
          attackScenario: isClientSide
            ? 'Any connected player can dump client/shared/NUI files and spam or hijack the Discord webhook URL.'
            : 'Webhook credentials committed to source control risk accidental leakage when sharing or packaging the resource.',
          recommendedFix: 'Move the webhook URL into a server-only convar (GetConvar("my_webhook", "")) outside client/shared/NUI files.',
          requiresManualReview: false,
        });
      }

      if (/\b(?:sk_live_|whsec_|ghp_[A-Za-z0-9]{20,}|AIza[A-Za-z0-9_-]{30,})/.test(line)) {
        findings.push({
          id: `sec-secret-${filePath}-${lineNo}`,
          ruleId: 'HARDCODED_API_SECRET',
          title: 'Possible hardcoded API key or secret token',
          severity: 'Critical',
          confidenceClass: 'Suspicious Pattern',
          file: filePath,
          line: lineNo,
          snippet: '[REDACTED POTENTIAL SECRET]',
          eventName: null,
          attackScenario: 'Exposed secrets allow unauthorized third parties to impersonate your service or incur billing charges.',
          recommendedFix: 'Rotate the secret immediately and load it exclusively from server convars or environment variables.',
          requiresManualReview: true,
        });
      }

      if (!filePath.toLowerCase().endsWith('.lua')) continue;

      // 2. Inventory & analyze FiveM network events
      const regNetMatch = line.match(/\b(RegisterNetEvent|RegisterServerEvent)\s*\(\s*['"]([^'"]+)['"]/);
      if (regNetMatch) {
        const eventKind = regNetMatch[1] as EventInventoryItem['kind'];
        const eventName = regNetMatch[2];
        const win = getNearbyWindow(lines, i, 35);
        const hasSourceGuard =
          /\blocal\s+src\s*=\s*source\b/.test(win) &&
          (/\bsrc\s*==\s*0\b|\bsrc\s*~=\s*0\b|\bGetPlayerName\s*\(\s*src\b|\btype\s*\(\s*src\b|\bsource\s*<=\s*0\b|\bsrc\s*>\s*0\b/.test(win));
        const hasPermissionCheck =
          /\bIsPlayerAceAllowed\b|\bhasPermission\b|\bjob\.name\b|\bgrade\b|\bisAdmin\b|\bHasGroup\b|\bcheckPermission\b|\bcanAccess\b/i.test(
            win
          );
        const hasRateLimitHint =
          /\bcooldown\b|\brateLimit\b|\blastCall\b|\bdebounce\b|\bcheckCooldown\b/i.test(win);

        events.push({
          name: eventName,
          kind: eventKind,
          file: filePath,
          line: lineNo,
          side,
          hasSourceGuard,
          hasPermissionCheck,
          hasRateLimitHint,
        });

        if (side === 'server') {
          if (/\b(?:money|bank|cash|pay|salary|reward|buy|purchase|give|additem|removeitem|withdraw|deposit|admin|ban|kick|setjob|delete)\b/i.test(eventName + '\n' + win)) {
            if (!hasSourceGuard) {
              findings.push({
                id: `sec-src-${filePath}-${lineNo}`,
                ruleId: 'MISSING_SOURCE_VALIDATION',
                title: `Sensitive server event '${eventName}' lacks explicit source guard`,
                severity: 'High',
                confidenceClass: 'Missing Validation',
                file: filePath,
                line: lineNo,
                snippet: line.trim().slice(0, 140),
                eventName,
                attackScenario: 'A spoofed or invalid source value could trigger server-side state changes without verifying an active player session.',
                recommendedFix: 'Capture `local src = source` immediately at the top of the handler and validate `if not src or src <= 0 or not GetPlayerName(src) then return end`.',
                requiresManualReview: true,
              });
            }
            if (!hasPermissionCheck && /\b(?:admin|ban|kick|setjob|delete|give|addmoney|additem|spawn)\b/i.test(eventName)) {
              findings.push({
                id: `sec-perm-${filePath}-${lineNo}`,
                ruleId: 'MISSING_PERMISSION_CHECK',
                title: `Privileged server event '${eventName}' lacks visible permission/ACE check`,
                severity: 'Critical',
                confidenceClass: 'Missing Validation',
                file: filePath,
                line: lineNo,
                snippet: line.trim().slice(0, 140),
                eventName,
                attackScenario: 'Any connected player can invoke this server event directly using an executor if no ACE, group, or job check runs server-side.',
                recommendedFix: 'Enforce IsPlayerAceAllowed(src, ...) or verify the player job/group strictly on the server before performing the action.',
                requiresManualReview: true,
              });
            }
            if (/\b(?:AddMoney|addAccountMoney|AddItem|addInventoryItem|SetMoney)\b/i.test(win)) {
              const trustsClientAmount = /\(\s*(?:amount|price|cost|reward|count|qty|quantity|money)\s*(?:,|\))/i.test(win);
              if (trustsClientAmount) {
                findings.push({
                  id: `sec-econ-${filePath}-${lineNo}`,
                  ruleId: 'CLIENT_TRUSTED_ECONOMY_PARAM',
                  title: `Server event '${eventName}' may trust client-supplied money/item amount`,
                  severity: 'Critical',
                  confidenceClass: 'Potential Risk',
                  file: filePath,
                  line: lineNo,
                  snippet: line.trim().slice(0, 140),
                  eventName,
                  attackScenario: 'Attackers can pass negative numbers, huge quantities, or manipulated prices to inflate economy balances or duplicate items.',
                  recommendedFix: 'Look up authoritative prices/rewards from server config/DB, enforce positive integer bounds, and verify balance server-side.',
                  requiresManualReview: true,
                });
              }
            }
            if (!hasRateLimitHint) {
              findings.push({
                id: `sec-rl-${filePath}-${lineNo}`,
                ruleId: 'MISSING_EVENT_COOLDOWN',
                severity: 'Medium',
                title: `Server event '${eventName}' has no visible cooldown/rate-limit guard`,
                confidenceClass: 'Potential Risk',
                file: filePath,
                line: lineNo,
                snippet: line.trim().slice(0, 140),
                eventName,
                attackScenario: 'Repeatedly triggering the event can overload database queries, spam logs, or exploit race conditions.',
                recommendedFix: 'Track per-player timestamps (`lastEventAt[src] = GetGameTimer()`) and reject calls inside the cooldown window.',
                requiresManualReview: true,
              });
            }
          }
        }
      }

      const trigServer = line.match(/\bTriggerServerEvent\s*\(\s*['"]([^'"]+)['"]/);
      if (trigServer) {
        events.push({
          name: trigServer[1],
          kind: 'TriggerServerEvent',
          file: filePath,
          line: lineNo,
          side,
          hasSourceGuard: false,
          hasPermissionCheck: false,
          hasRateLimitHint: false,
        });
      }

      const trigClient = line.match(/\bTriggerClientEvent\s*\(\s*['"]([^'"]+)['"]/);
      if (trigClient) {
        events.push({
          name: trigClient[1],
          kind: 'TriggerClientEvent',
          file: filePath,
          line: lineNo,
          side,
          hasSourceGuard: false,
          hasPermissionCheck: false,
          hasRateLimitHint: false,
        });
      }

      const addHandler = line.match(/\bAddEventHandler\s*\(\s*['"]([^'"]+)['"]/);
      if (addHandler) {
        events.push({
          name: addHandler[1],
          kind: 'AddEventHandler',
          file: filePath,
          line: lineNo,
          side,
          hasSourceGuard: false,
          hasPermissionCheck: false,
          hasRateLimitHint: false,
        });
      }

      // 3. Unparameterized SQL concatenation / string.format inside SQL queries
      if (
        /\bMySQL\.(?:query|execute|insert|update|single|scalar|prepare)/i.test(line) &&
        (/\.\./.test(line) || /string\.format\s*\(/i.test(line) || /:format\s*\(/i.test(line))
      ) {
        findings.push({
          id: `sec-sqli-${filePath}-${lineNo}`,
          ruleId: 'SQL_STRING_CONCATENATION',
          title: 'Potential SQL injection via dynamic query string',
          severity: 'Critical',
          confidenceClass: 'Suspicious Pattern',
          file: filePath,
          line: lineNo,
          snippet: line.trim().slice(0, 140),
          eventName: null,
          attackScenario: 'Unsanitized player input concatenated into SQL can expose, modify, or wipe database tables.',
          recommendedFix: 'Use parameterized placeholders (`?` or `@param`) with oxmysql: `MySQL.query("SELECT * FROM users WHERE identifier = ?", { identifier })`.',
          requiresManualReview: true,
        });
      }

      // 4. Dangerous dynamic execution helpers
      if (/\b(?:loadstring|os\.execute|io\.popen)\s*\(/.test(line)) {
        findings.push({
          id: `sec-exec-${filePath}-${lineNo}`,
          ruleId: 'DANGEROUS_DYNAMIC_EXEC',
          title: 'Dangerous dynamic execution function detected',
          severity: 'Critical',
          confidenceClass: 'Confirmed Vulnerability',
          file: filePath,
          line: lineNo,
          snippet: line.trim().slice(0, 140),
          eventName: null,
          attackScenario: 'Executing dynamic strings or shell commands risks full server compromise and backdoor behavior.',
          recommendedFix: 'Remove loadstring/os.execute/io.popen completely and replace with explicit static Lua logic.',
          requiresManualReview: true,
        });
      }

      // 5. Permissive TriggerClientEvent(-1, ...) broadcast hint
      if (/\bTriggerClientEvent\s*\([^,]+,\s*-1\b/.test(line) && /\b(?:notify|alert|sync|admin|ban|money|inv)\b/i.test(line)) {
        findings.push({
          id: `sec-bcast-${filePath}-${lineNo}`,
          ruleId: 'GLOBAL_CLIENT_BROADCAST',
          title: 'Global broadcast TriggerClientEvent(-1) may leak data or add network load',
          severity: 'Low',
          confidenceClass: 'Manual Review Required',
          file: filePath,
          line: lineNo,
          snippet: line.trim().slice(0, 140),
          eventName: trigClient ? trigClient[1] : null,
          attackScenario: 'Broadcasting player-specific state to all clients wastes bandwidth and may expose private server data.',
          recommendedFix: 'Target only the relevant player source or scoped recipients instead of -1 whenever possible.',
          requiresManualReview: true,
        });
      }
    }
  }

  // Sort by severity desc
  findings.sort((a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity]);

  const counts: Record<SecuritySeverity, number> = {
    Critical: 0,
    High: 0,
    Medium: 0,
    Low: 0,
    Informational: 0,
  };
  for (const f of findings) counts[f.severity] += 1;

  let overallRisk: SecurityAuditReport['overallRisk'] = 'None Detected';
  for (const sev of ['Critical', 'High', 'Medium', 'Low', 'Informational'] as SecuritySeverity[]) {
    if (counts[sev] > 0) {
      overallRisk = sev;
      break;
    }
  }

  let status: VerificationStatus = 'PASS';
  if (counts.Critical > 0 || counts.High > 0) status = 'FAIL';
  else if (counts.Medium > 0 || counts.Low > 0) status = 'NEEDS REVIEW';

  return {
    resourceName,
    overallRisk,
    status,
    counts,
    events,
    findings,
    limitations: [
      'Static pattern auditing reduces risk but CANNOT prove the absence of vulnerabilities or runtime exploits.',
      'Cross-file callback flows, encrypted/obfuscated Lua, and live database permissions require manual security review and staging testing.',
      'No exploit payloads or offensive scripts are generated by this auditor.',
    ],
    auditedAt: new Date().toISOString(),
  };
}
