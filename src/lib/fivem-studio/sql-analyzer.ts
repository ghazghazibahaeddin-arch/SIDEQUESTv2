import type { StudioProjectFile, VerificationStatus } from './types.ts';

export interface SqlFinding {
  id: string;
  ruleId: string;
  severity: 'Critical' | 'High' | 'Medium' | 'Low';
  file: string;
  line: number;
  snippet: string;
  recommendation: string;
}

export interface SqlAnalysisReport {
  overallStatus: VerificationStatus;
  sqlFilesCount: number;
  luaQueryCalls: number;
  findings: SqlFinding[];
  analyzedAt: string;
}

/**
 * Real SQL & oxmysql engineering analyzer checking:
 * - Unparameterized Lua string concatenation inside MySQL/oxmysql calls
 * - SELECT * usage in runtime queries
 * - DROP/TRUNCATE without explicit safety guard
 * - DELETE/UPDATE missing WHERE clause in SQL scripts
 * - Legacy mysql-async usage instead of oxmysql
 */
export function analyzeSqlAndDatabase(
  files: StudioProjectFile[],
  extraSql = ''
): SqlAnalysisReport {
  const findings: SqlFinding[] = [];
  const targets: StudioProjectFile[] = extraSql.trim()
    ? [...files, { path: 'input.sql', content: extraSql }]
    : files;

  let sqlFilesCount = 0;
  let luaQueryCalls = 0;

  for (const file of targets) {
    const low = file.path.toLowerCase();
    const isSql = low.endsWith('.sql');
    const isLua = low.endsWith('.lua');
    if (!isSql && !isLua) continue;
    if (isSql) sqlFilesCount += 1;

    const lines = file.content.split(/\r?\n/);
    for (let i = 0; i < lines.length; i += 1) {
      const trimmed = lines[i].trim();
      if (isSql && trimmed.startsWith('--')) continue;
      if (isLua && trimmed.startsWith('--')) continue;

      if (isLua && /\bMySQL\.(?:Async|Sync|query|scalar|single|insert|update)\b/i.test(trimmed)) {
        luaQueryCalls += 1;
        if (/MySQL\.(?:Async|Sync)\./i.test(trimmed)) {
          findings.push({
            id: `sql-${file.path}-${i + 1}-legacy`,
            ruleId: 'LEGACY_MYSQL_ASYNC',
            severity: 'Medium',
            file: file.path,
            line: i + 1,
            snippet: trimmed.slice(0, 120),
            recommendation: 'Migrate deprecated mysql-async calls to parameterized oxmysql (MySQL.query / MySQL.single / MySQL.insert).',
          });
        }
        if (/\.\./.test(trimmed)) {
          findings.push({
            id: `sql-${file.path}-${i + 1}-concat`,
            ruleId: 'SQL_STRING_CONCATENATION',
            severity: 'Critical',
            file: file.path,
            line: i + 1,
            snippet: trimmed.slice(0, 120),
            recommendation: 'Replace string concatenation with parameterized placeholders (?) and a parameter array.',
          });
        }
      }

      if (/\bSELECT\s+\*\s+FROM\b/i.test(trimmed)) {
        findings.push({
          id: `sql-${file.path}-${i + 1}-select-star`,
          ruleId: 'SELECT_STAR_QUERY',
          severity: 'Low',
          file: file.path,
          line: i + 1,
          snippet: trimmed.slice(0, 120),
          recommendation: 'Specify only the required columns to reduce memory and network overhead.',
        });
      }

      if (isSql && /\b(?:DELETE\s+FROM|UPDATE\s+[a-zA-Z0-9_`]+)\b/i.test(trimmed) && !/\bWHERE\b/i.test(trimmed)) {
        findings.push({
          id: `sql-${file.path}-${i + 1}-no-where`,
          ruleId: 'MUTATION_MISSING_WHERE',
          severity: 'High',
          file: file.path,
          line: i + 1,
          snippet: trimmed.slice(0, 120),
          recommendation: 'Verify this migration/query explicitly intends to modify all rows or add a WHERE clause.',
        });
      }

      if (isSql && /\b(?:DROP\s+TABLE|TRUNCATE\s+TABLE)\b/i.test(trimmed) && !/\bIF\s+EXISTS\b/i.test(trimmed)) {
        findings.push({
          id: `sql-${file.path}-${i + 1}-destructive`,
          ruleId: 'DESTRUCTIVE_DDL_STATEMENT',
          severity: 'High',
          file: file.path,
          line: i + 1,
          snippet: trimmed.slice(0, 120),
          recommendation: 'Avoid destructive DROP/TRUNCATE in production migrations; prefer additive idempotent DDL.',
        });
      }
    }
  }

  const hasCritOrHigh = findings.some((f) => f.severity === 'Critical' || f.severity === 'High');
  return {
    overallStatus: hasCritOrHigh ? 'FAIL' : findings.length > 0 ? 'NEEDS REVIEW' : 'PASS',
    sqlFilesCount,
    luaQueryCalls,
    findings,
    analyzedAt: new Date().toISOString(),
  };
}
