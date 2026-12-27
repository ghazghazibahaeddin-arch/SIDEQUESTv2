import {
  buildResult,
  countBySeverity,
  splitLines,
  uniqueStrings,
  type ToolFinding,
  type ToolRunnerSpec,
} from './types.ts';

const SAMPLE_SQL_OXMYSQL = `CREATE TABLE player_orders (
  id INT AUTO_INCREMENT PRIMARY KEY,
  citizenid VARCHAR(50),
  total INT,
  payload TEXT
);

local rows = MySQL.Sync.fetchAll('SELECT * FROM player_orders WHERE citizenid = "' .. cid .. '"')
MySQL.query('DELETE FROM player_orders')
MySQL.update('UPDATE player_orders SET total = ' .. amount .. ' WHERE id = ' .. id)`;

function runOxmysqlEngineeringLab(input: string) {
  const lines = splitLines(input);
  const findings: ToolFinding[] = [];
  let queries = 0;

  lines.forEach((raw, idx) => {
    const lineNo = idx + 1;
    if (/MySQL\.(?:Sync|Async)\./.test(raw)) {
      queries++;
      findings.push({
        id: `SQL-LEG-${lineNo}`,
        severity: 'high',
        line: lineNo,
        rule: 'legacy-mysql-api',
        title: 'Legacy MySQL.Sync / MySQL.Async call detected',
        message: 'Deprecated mysql-async syntax increases hitch risk and lacks modern oxmysql promise ergonomics.',
        fix: 'Replace with `MySQL.query.await`, `MySQL.scalar.await`, `MySQL.single.await`, or `MySQL.update.await`.',
      });
    }
    if (/SELECT\s+\*\s+FROM/i.test(raw)) {
      queries++;
      findings.push({
        id: `SQL-STAR-${lineNo}`,
        severity: 'low',
        line: lineNo,
        rule: 'select-star',
        title: 'SELECT * retrieves unnecessary columns',
        message: 'Explicit column lists cut network/memory overhead and prevent schema breakages.',
        fix: 'Select only the exact columns needed (e.g. `SELECT id, total FROM ...`).',
      });
    }
    if (/(?:SELECT|INSERT|UPDATE|DELETE)[^'"\n]*['"]\s*\.\./i.test(raw)) {
      findings.push({
        id: `SQL-INJ-${lineNo}`,
        severity: 'critical',
        line: lineNo,
        rule: 'sql-string-concat',
        title: 'SQL injection risk via Lua string concatenation',
        message: 'Building SQL statements with `..` lets attackers inject arbitrary SQL clauses.',
        fix: 'Use parameterized `?` placeholders: `MySQL.query("... WHERE id = ?", { id })`.',
      });
    }
    if (/\b(?:UPDATE|DELETE)\s+(?:FROM\s+)?[a-zA-Z0-9_`]+\b/i.test(raw) && !/\bWHERE\b/i.test(raw)) {
      findings.push({
        id: `SQL-NOWHERE-${lineNo}`,
        severity: 'critical',
        line: lineNo,
        rule: 'dml-missing-where',
        title: 'UPDATE/DELETE statement missing WHERE clause',
        message: 'Executing UPDATE or DELETE without WHERE modifies or wipes every row in the table.',
        fix: 'Add a scoped `WHERE` predicate (or use `TRUNCATE` explicitly only in disposable test scripts).',
      });
    }
  });

  if (findings.length === 0) {
    findings.push({
      id: 'SQL-PASS',
      severity: 'pass',
      rule: 'oxmysql-clean',
      title: 'SQL & oxmysql patterns passed baseline checks',
      message: 'No string concatenation, legacy mysql-async calls, or missing WHERE clauses were found.',
    });
  }

  return buildResult(
    `oxmysql audit scanned ${lines.length} line(s): ${findings.filter((f) => f.severity === 'critical').length} critical SQL issue(s).`,
    findings,
    [
      { label: 'Query Hits', value: queries, tone: 'neutral' },
      { label: 'Critical Issues', value: countBySeverity(findings).critical, tone: countBySeverity(findings).critical > 0 ? 'bad' : 'good' },
      { label: 'Legacy Calls', value: findings.filter((f) => f.rule === 'legacy-mysql-api').length, tone: findings.some((f) => f.rule === 'legacy-mysql-api') ? 'warn' : 'good' },
    ],
    [
      'Always use parameterized `?` or `@named` placeholders in oxmysql calls.',
      'Prefer `MySQL.single.await` / `MySQL.scalar.await` when fetching one row or value.',
    ]
  );
}

function parseTableColumns(sql: string): Map<string, Map<string, string>> {
  const map = new Map<string, Map<string, string>>();
  const regex = /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?`?([A-Za-z0-9_]+)`?\s*\(([\s\S]*?)\);/gi;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(sql)) !== null) {
    const table = match[1].toLowerCase();
    const cols = new Map<string, string>();
    match[2].split('\n').forEach((line) => {
      const cleaned = line.trim().replace(/,$/, '');
      if (!cleaned || /^(PRIMARY|UNIQUE|KEY|INDEX|CONSTRAINT|FOREIGN)/i.test(cleaned)) return;
      const col = cleaned.match(/^`?([A-Za-z0-9_]+)`?\s+(.+)$/);
      if (col) {
        const colName = col[1].toLowerCase();
        const colDef = col[2].trim();
        cols.set(colName, colDef);
      }
    });
    map.set(table, cols);
  }
  return map;
}

const SAMPLE_SCHEMA_OLD = `CREATE TABLE players (
  id INT PRIMARY KEY,
  citizenid VARCHAR(50),
  money TEXT
);
CREATE TABLE legacy_logs (
  id INT PRIMARY KEY,
  msg TEXT
);`;

const SAMPLE_SCHEMA_NEW = `CREATE TABLE players (
  id INT PRIMARY KEY,
  citizenid VARCHAR(50),
  money JSON,
  last_seen TIMESTAMP
);
CREATE TABLE audit_events (
  id INT PRIMARY KEY,
  action VARCHAR(64)
);`;

function runSchemaMigrationDiff(input: string, secondary?: string) {
  const oldTables = parseTableColumns(input);
  const newTables = parseTableColumns(secondary || '');
  const findings: ToolFinding[] = [];
  const migSql: string[] = ['-- Draft migration diff (review column types, nullability, and defaults before applying)'];

  if (newTables.size === 0) {
    findings.push({
      id: 'DIFF-NO-TARGET',
      severity: 'info',
      rule: 'missing-target-schema',
      title: 'Provide both Current Schema and Target Schema',
      message: 'Paste CREATE TABLE statements in the secondary input to generate an exact ALTER/CREATE diff.',
    });
  } else {
    for (const [tbl, cols] of newTables.entries()) {
      if (!oldTables.has(tbl)) {
        findings.push({
          id: `DIFF-ADD-TBL-${tbl}`,
          severity: 'info',
          rule: 'table-added',
          title: `New table: ${tbl}`,
          message: `Adds table "${tbl}" with ${cols.size} column(s).`,
        });
        migSql.push(
          `CREATE TABLE IF NOT EXISTS \`${tbl}\` (${Array.from(cols.entries())
            .map(([c, def]) => `\`${c}\` ${def || 'TEXT /* TODO: verify type */'}`)
            .join(', ')});`
        );
      } else {
        const oldCols = oldTables.get(tbl)!;
        for (const [c, def] of cols.entries()) {
          if (!oldCols.has(c)) {
            findings.push({
              id: `DIFF-ADD-COL-${tbl}-${c}`,
              severity: 'low',
              rule: 'column-added',
              title: `Add column ${tbl}.${c}`,
              message: `Additive column migration (${def || 'type unspecified'}). Review nullability/default before running.`,
            });
            migSql.push(`ALTER TABLE \`${tbl}\` ADD COLUMN IF NOT EXISTS \`${c}\` ${def || 'TEXT /* TODO: verify type */'};`);
          } else {
            const oldDef = oldCols.get(c)!;
            if (oldDef.toLowerCase() !== def.toLowerCase()) {
              findings.push({
                id: `DIFF-TYPE-COL-${tbl}-${c}`,
                severity: 'medium',
                rule: 'column-type-changed',
                title: `Column definition changed: ${tbl}.${c}`,
                message: `Changed from "${oldDef}" to "${def}". Verify data conversion safety.`,
                fix: 'Test backfill/cast logic against a staging clone before altering in production.',
              });
              migSql.push(`-- REVIEW BEFORE RUNNING: ALTER TABLE \`${tbl}\` MODIFY COLUMN \`${c}\` ${def};`);
            }
          }
        }
        for (const c of oldCols.keys()) {
          if (!cols.has(c)) {
            findings.push({
              id: `DIFF-DROP-COL-${tbl}-${c}`,
              severity: 'high',
              rule: 'column-removed',
              title: `Breaking: drop column ${tbl}.${c}`,
              message: 'Dropping a column permanently destroys stored player data.',
              fix: 'Back up the table first and confirm no active resources read this column.',
            });
            migSql.push(`-- REVIEW BEFORE RUNNING: ALTER TABLE \`${tbl}\` DROP COLUMN \`${c}\`;`);
          }
        }
      }
    }
    for (const tbl of oldTables.keys()) {
      if (!newTables.has(tbl)) {
        findings.push({
          id: `DIFF-DROP-TBL-${tbl}`,
          severity: 'critical',
          rule: 'table-removed',
          title: `Destructive: table "${tbl}" removed from target schema`,
          message: 'Dropping tables in production risks irreversible data loss.',
          fix: 'Rename to `_archived` during a transition period before dropping.',
        });
        migSql.push(`-- REVIEW BEFORE RUNNING: RENAME TABLE \`${tbl}\` TO \`${tbl}_archived\`;`);
      }
    }
  }

  return buildResult(
    `Compared ${oldTables.size} current table(s) vs ${newTables.size} target table(s): ${findings.length} diff item(s).`,
    findings,
    [
      { label: 'Old Tables', value: oldTables.size, tone: 'neutral' },
      { label: 'New Tables', value: newTables.size, tone: 'neutral' },
      { label: 'Breaking Changes', value: findings.filter((f) => f.severity === 'critical' || f.severity === 'high').length, tone: findings.some((f) => f.severity === 'critical') ? 'bad' : 'good' },
    ],
    [
      'Run additive column/table migrations before deploying code that writes to them.',
      'Comment out destructive DROP statements until backups are verified.',
    ],
    {
      label: 'Generated SQL Migration Script',
      filename: 'schema_migration_diff.sql',
      output: migSql.join('\n'),
    }
  );
}

const SAMPLE_INDEX_SQL = `SELECT * FROM player_vehicles WHERE citizenid = ? AND garage = ? ORDER BY id DESC;
SELECT id, name FROM bank_logs WHERE citizenid = ? ORDER BY created_at DESC LIMIT 20;
SELECT * FROM player_vehicles WHERE plate = ?;
SELECT COUNT(*) FROM invoices WHERE status = ? AND receiver_id = ?;`;

function runIndexOpportunityAdvisor(input: string) {
  const statements = input.split(';').map((s) => s.trim()).filter(Boolean);
  const findings: ToolFinding[] = [];
  const tableCols = new Map<string, Set<string>>();

  statements.forEach((stmt, idx) => {
    const tblMatch = stmt.match(/FROM\s+`?([A-Za-z0-9_]+)`?/i);
    if (!tblMatch) return;
    const table = tblMatch[1];
    const whereMatch = stmt.match(/WHERE\s+([\s\S]*?)(?:ORDER\s+BY|GROUP\s+BY|LIMIT|$)/i);
    const cols: string[] = [];
    if (whereMatch) {
      const colMatches = whereMatch[1].matchAll(/`?([A-Za-z0-9_]+)`?\s*(?:=|!=|<>|<|>|<=|>=|IN|LIKE)/gi);
      for (const m of colMatches) {
        if (!/^(AND|OR|NOT)$/i.test(m[1])) cols.push(m[1].toLowerCase());
      }
    }
    const orderMatch = stmt.match(/ORDER\s+BY\s+`?([A-Za-z0-9_]+)`?/i);
    if (orderMatch) cols.push(orderMatch[1].toLowerCase());
    const uniq = uniqueStrings(cols);
    if (uniq.length > 0) {
      const set = tableCols.get(table) || new Set<string>();
      uniq.forEach((c) => set.add(c));
      tableCols.set(table, set);
      findings.push({
        id: `IDX-${idx + 1}`,
        severity: uniq.length >= 2 ? 'medium' : 'low',
        rule: 'composite-index-opportunity',
        title: `Index candidate on \`${table}\` (${uniq.join(', ')})`,
        message: `Query filters/sorts on ${uniq.join(', ')}. Without a matching index, MySQL may perform full table scans.`,
        fix: `CREATE INDEX \`idx_${table}_${uniq.slice(0, 3).join('_')}\` ON \`${table}\` (${uniq.slice(0, 3).map((c) => `\`${c}\``).join(', ')});`,
      });
    }
  });

  const ddl = Array.from(tableCols.entries()).map(([tbl, cols]) => {
    const list = Array.from(cols).slice(0, 3);
    return `CREATE INDEX IF NOT EXISTS \`idx_${tbl}_${list.join('_')}\` ON \`${tbl}\` (${list.map((c) => `\`${c}\``).join(', ')});`;
  });

  if (findings.length === 0) {
    findings.push({
      id: 'IDX-NONE',
      severity: 'info',
      rule: 'no-where-clauses',
      title: 'No WHERE/ORDER BY predicates detected',
      message: 'Paste representative SELECT queries to identify index candidates.',
    });
  }

  return buildResult(
    `Identified ${ddl.length} index DDL recommendation(s) across ${statements.length} SQL statement(s).`,
    findings,
    [
      { label: 'Queries Analyzed', value: statements.length, tone: 'neutral' },
      { label: 'Tables Indexed', value: ddl.length, tone: 'good' },
      { label: 'Index Candidates', value: findings.filter((f) => f.rule === 'composite-index-opportunity').length, tone: 'warn' },
    ],
    [
      'Put equality predicates (`citizenid = ?`) before range/sort columns (`created_at`) in composite indexes.',
      'Validate every new index with `EXPLAIN ANALYZE` on realistic row counts.',
    ],
    {
      label: 'Recommended Index DDL',
      filename: 'recommended_indexes.sql',
      output: ddl.length > 0 ? ddl.join('\n') : '-- No index DDL needed',
    }
  );
}

const SAMPLE_MYSQL_ASYNC_LUA = `local result = MySQL.Sync.fetchAll('SELECT * FROM users WHERE identifier = @id', { ['@id'] = id })
local money = MySQL.Sync.fetchScalar('SELECT money FROM users WHERE id = @id', { ['@id'] = id })
MySQL.Async.execute('UPDATE users SET money = @m WHERE id = @id', { ['@m'] = 500, ['@id'] = id }, function(rows)
    print('updated', rows)
end)
MySQL.Async.insert('INSERT INTO logs (msg) VALUES (@msg)', { ['@msg'] = 'hi' })`;

function runMysqlAsyncToOxmysql(input: string) {
  const mappings: Array<[RegExp, string, string]> = [
    [/MySQL\.Sync\.fetchAll\s*\(/g, 'MySQL.query.await(', 'Sync.fetchAll -> query.await'],
    [/MySQL\.Sync\.fetchScalar\s*\(/g, 'MySQL.scalar.await(', 'Sync.fetchScalar -> scalar.await'],
    [/MySQL\.Sync\.execute\s*\(/g, 'MySQL.update.await(', 'Sync.execute -> update.await'],
    [/MySQL\.Sync\.insert\s*\(/g, 'MySQL.insert.await(', 'Sync.insert -> insert.await'],
    [/MySQL\.Async\.fetchAll\s*\(/g, 'MySQL.query(', 'Async.fetchAll -> query'],
    [/MySQL\.Async\.fetchScalar\s*\(/g, 'MySQL.scalar(', 'Async.fetchScalar -> scalar'],
    [/MySQL\.Async\.execute\s*\(/g, 'MySQL.update(', 'Async.execute -> update'],
    [/MySQL\.Async\.insert\s*\(/g, 'MySQL.insert(', 'Async.insert -> insert'],
  ];

  let converted = input;
  const findings: ToolFinding[] = [];
  let replacements = 0;

  for (const [regex, replacement, label] of mappings) {
    const hits = input.match(regex);
    if (hits) {
      replacements += hits.length;
      converted = converted.replace(regex, replacement);
      findings.push({
        id: `OX-${label.replace(/[^a-z0-9]/gi, '')}`,
        severity: 'low',
        rule: 'oxmysql-rewrite',
        title: `Converted ${hits.length}x ${label}`,
        message: 'Rewrote legacy mysql-async API call to modern oxmysql syntax.',
      });
    }
  }

  if (replacements === 0) {
    findings.push({
      id: 'OX-PASS',
      severity: 'pass',
      rule: 'already-oxmysql',
      title: 'No legacy mysql-async calls detected',
      message: 'Code already appears free of `MySQL.Sync.*` and `MySQL.Async.*` calls.',
    });
  }

  return buildResult(
    `Converted ${replacements} legacy mysql-async call(s) to oxmysql equivalents.`,
    findings,
    [
      { label: 'Calls Rewritten', value: replacements, tone: replacements > 0 ? 'good' : 'neutral' },
      { label: 'Action', value: replacements > 0 ? 'Swap fxmanifest dep' : 'Ready', tone: 'good' },
    ],
    [
      'Update `fxmanifest.lua` to use `@oxmysql/lib/MySQL.lua` instead of `@mysql-async/lib/MySQL.lua`.',
      'Consider converting `@named` params to positional `?` placeholders for cleaner queries.',
    ],
    {
      label: 'Converted oxmysql Lua',
      filename: 'converted_oxmysql.lua',
      output: converted,
    },
    replacements > 0 ? 92 : 100
  );
}

const SAMPLE_JSON_COLUMN_SQL = `CREATE TABLE player_data (
  id INT PRIMARY KEY,
  inventory LONGTEXT NOT NULL,
  metadata TEXT,
  settings JSON DEFAULT '{}',
  coords VARCHAR(255)
);`;

function runJsonColumnValidator(input: string) {
  const lines = splitLines(input);
  const findings: ToolFinding[] = [];
  let jsonCandidates = 0;

  lines.forEach((raw, idx) => {
    const lineNo = idx + 1;
    const jsonLike = raw.match(/`?([A-Za-z0-9_]*(?:json|meta|metadata|inventory|mods|props|settings|data|skin|charinfo|job|gang|payload|config)[A-Za-z0-9_]*)`?\s+(LONGTEXT|MEDIUMTEXT|TEXT|VARCHAR\(\d+\)|JSON)/i);
    if (!jsonLike) return;
    jsonCandidates++;
    const [, col, type] = jsonLike;
    if (/TEXT|VARCHAR/i.test(type)) {
      findings.push({
        id: `JSON-TYPE-${lineNo}`,
        severity: 'medium',
        line: lineNo,
        rule: 'text-for-json',
        title: `Column "${col}" stores JSON-like data as ${type}`,
        message: 'Text columns allow malformed JSON inserts and block native `JSON_EXTRACT` indexing.',
        fix: `Migrate \`${col}\` to \`JSON\` (MySQL 8+) or add a \`CHECK (JSON_VALID(\`${col}\`))\` constraint (MariaDB).`,
      });
    }
    if (/JSON/i.test(type) && /DEFAULT\s+['"]/i.test(raw)) {
      findings.push({
        id: `JSON-DEF-${lineNo}`,
        severity: 'high',
        line: lineNo,
        rule: 'mysql-json-literal-default',
        title: `Column "${col}" uses quoted DEFAULT literal on JSON column`,
        message: 'MySQL 8 rejects `DEFAULT \'{}\'` unless wrapped in an expression `DEFAULT (JSON_OBJECT())`.',
        fix: 'Use `DEFAULT (JSON_OBJECT())` or allow NULL and initialize in application code.',
      });
    }
  });

  if (findings.length === 0) {
    findings.push({
      id: 'JSON-PASS',
      severity: 'pass',
      rule: 'json-columns-ok',
      title: 'No risky JSON column definitions detected',
      message: `Reviewed ${jsonCandidates} JSON-like column(s).`,
    });
  }

  return buildResult(
    `Reviewed ${jsonCandidates} JSON-like column(s): ${findings.filter((f) => f.severity !== 'pass').length} schema issue(s).`,
    findings,
    [
      { label: 'JSON Candidates', value: jsonCandidates, tone: 'neutral' },
      { label: 'Issues Found', value: findings.filter((f) => f.severity !== 'pass').length, tone: findings.some((f) => f.severity !== 'pass') ? 'warn' : 'good' },
    ],
    [
      'Always validate JSON payloads in Lua/server before persisting to the database.',
      'Use generated virtual columns + indexes for hot JSON fields instead of scanning blobs.',
    ]
  );
}

const SAMPLE_TX_LUA = `MySQL.update('UPDATE accounts SET balance = balance - ? WHERE id = ?', { amt, fromId })
MySQL.update('UPDATE accounts SET balance = balance + ? WHERE id = ?', { amt, toId })
MySQL.insert('INSERT INTO transfers (from_id, to_id, amount) VALUES (?, ?, ?)', { fromId, toId, amt })`;

function runTransactionSafetyReviewer(input: string) {
  const lines = splitLines(input);
  const findings: ToolFinding[] = [];
  const dmlLines: number[] = [];

  lines.forEach((raw, idx) => {
    if (/MySQL\.(?:update|insert|query|prepare)|UPDATE\s+|INSERT\s+|DELETE\s+/i.test(raw)) {
      dmlLines.push(idx + 1);
    }
  });

  const hasTx = /MySQL\.transaction|BEGIN\s+TRANSACTION|START\s+TRANSACTION|COMMIT|ROLLBACK/i.test(input);
  if (dmlLines.length >= 2 && !hasTx) {
    findings.push({
      id: 'TX-MISSING',
      severity: 'critical',
      line: dmlLines[0],
      rule: 'multi-write-no-tx',
      title: `${dmlLines.length} consecutive DB writes without a transaction`,
      message: 'If the 2nd or 3rd write fails (deadlock, timeout, crash), data is left half-updated and inconsistent.',
      fix: 'Wrap all related writes inside `MySQL.transaction.await({ { query = ..., values = ... }, ... })`.',
    });
  }
  if (/SELECT\s+.*balance|SELECT\s+.*money/i.test(input) && !/FOR\s+UPDATE/i.test(input)) {
    findings.push({
      id: 'TX-LOCK',
      severity: 'high',
      rule: 'read-modify-write-no-lock',
      title: 'Balance read-modify-write lacks row locking or conditional WHERE',
      message: 'Concurrent requests can both read the old balance and spend it twice.',
      fix: 'Use atomic conditional updates: `UPDATE accounts SET balance = balance - ? WHERE id = ? AND balance >= ?`.',
    });
  }
  if (hasTx && !/ROLLBACK|pcall|transaction\.await/i.test(input)) {
    findings.push({
      id: 'TX-ROLLBACK',
      severity: 'medium',
      rule: 'tx-no-rollback-path',
      title: 'Transaction block lacks explicit rollback/error check',
      message: 'Ensure failures revert all changes and report an error back to the caller.',
    });
  }

  if (findings.length === 0) {
    findings.push({
      id: 'TX-PASS',
      severity: 'pass',
      rule: 'tx-safe',
      title: 'Transaction safety checks passed',
      message: 'No unwrapped multi-write blocks or unsafe read-modify-write sequences found.',
    });
  }

  return buildResult(
    `Reviewed ${dmlLines.length} write operation(s): transaction wrapper ${hasTx ? 'present' : 'MISSING'}.`,
    findings,
    [
      { label: 'DB Writes', value: dmlLines.length, tone: 'neutral' },
      { label: 'Transaction Wrapped', value: hasTx ? 'Yes' : 'No', tone: hasTx ? 'good' : dmlLines.length >= 2 ? 'bad' : 'neutral' },
    ],
    [
      'Prefer `MySQL.transaction.await(...)` for multi-step economy, garage, or inventory transfers.',
      'Check `affectedRows == 1` after conditional debits before issuing credits.',
    ],
    {
      label: 'oxmysql Transaction Template',
      filename: 'safe_transaction.lua',
      output: `local success = MySQL.transaction.await({\n    { query = 'UPDATE accounts SET balance = balance - ? WHERE id = ? AND balance >= ?', values = { amt, fromId, amt } },\n    { query = 'UPDATE accounts SET balance = balance + ? WHERE id = ?', values = { amt, toId } },\n    { query = 'INSERT INTO transfers (from_id, to_id, amount) VALUES (?, ?, ?)', values = { fromId, toId, amt } },\n})\nif not success then return false end`,
    }
  );
}

const SAMPLE_SEED_SQL = `INSERT INTO jobs (name, label) VALUES ('police', 'Police');
INSERT INTO job_grades (job_name, grade, salary) VALUES ('police', 0, 150);
INSERT IGNORE INTO items (name, label) VALUES ('water', 'Water Bottle');
INSERT INTO settings (k, v) VALUES ('tax_rate', '5') ON DUPLICATE KEY UPDATE v = VALUES(v);`;

function runIdempotentSeedChecker(input: string) {
  const statements = input.split(';').map((s) => s.trim()).filter(Boolean);
  const findings: ToolFinding[] = [];
  let safe = 0;

  statements.forEach((stmt, idx) => {
    if (!/^INSERT\b/i.test(stmt)) return;
    const isIdempotent = /INSERT\s+IGNORE|ON\s+DUPLICATE\s+KEY\s+UPDATE|ON\s+CONFLICT\s*\(/i.test(stmt);
    if (isIdempotent) {
      safe++;
    } else {
      findings.push({
        id: `SEED-${idx + 1}`,
        severity: 'medium',
        rule: 'non-idempotent-insert',
        title: `Non-idempotent INSERT statement #${idx + 1}`,
        message: 'Re-running this seed file will throw duplicate-key errors or create duplicate rows.',
        fix: 'Use `INSERT IGNORE`, `ON DUPLICATE KEY UPDATE`, or Postgres `ON CONFLICT DO NOTHING`.',
      });
    }
  });

  if (findings.length === 0) {
    findings.push({
      id: 'SEED-PASS',
      severity: 'pass',
      rule: 'all-idempotent',
      title: `All ${safe} INSERT seed statement(s) are idempotent`,
      message: 'This seed file can be safely re-applied without duplicate row failures.',
    });
  }

  return buildResult(
    `Checked ${statements.length} seed statement(s): ${safe} idempotent, ${findings.filter((f) => f.rule === 'non-idempotent-insert').length} non-idempotent.`,
    findings,
    [
      { label: 'Statements', value: statements.length, tone: 'neutral' },
      { label: 'Idempotent', value: safe, tone: 'good' },
      { label: 'Unsafe Repeats', value: findings.filter((f) => f.rule === 'non-idempotent-insert').length, tone: findings.some((f) => f.rule === 'non-idempotent-insert') ? 'warn' : 'good' },
    ],
    ['Ensure every seed script uses unique keys and conflict handling so CI/staging replays stay clean.'],
    {
      label: 'Idempotent Seed Conversion',
      filename: 'idempotent_seed.sql',
      output: input.replace(/\bINSERT\s+INTO\b/gi, 'INSERT IGNORE INTO'),
    }
  );
}

const SAMPLE_NAMING_SQL = `CREATE TABLE PlayerVehicles (id INT PRIMARY KEY, CitizenId VARCHAR(50), createdAt DATETIME);
CREATE TABLE tbl_logs (id INT PRIMARY KEY, Message TEXT);
CREATE TABLE gang-members (id INT PRIMARY KEY, rank_id INT);`;

function runTableNamingStandardizer(input: string) {
  const findings: ToolFinding[] = [];
  const renameMap: string[] = [];
  const tables = Array.from(input.matchAll(/CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?`?([A-Za-z0-9_-]+)`?/gi));

  tables.forEach((m, idx) => {
    const name = m[1];
    const clean = name
      .replace(/^tbl_/i, '')
      .replace(/-/g, '_')
      .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
      .toLowerCase();

    if (name !== clean) {
      findings.push({
        id: `NAME-${idx + 1}`,
        severity: 'low',
        rule: 'non-snake-case-table',
        title: `Table "${name}" deviates from snake_case standard`,
        message: 'Mixed-case, hyphenated, or `tbl_`-prefixed names break cross-OS MySQL portability.',
        fix: `Rename to \`${clean}\`.`,
      });
      renameMap.push(`RENAME TABLE \`${name}\` TO \`${clean}\`;`);
    }
  });

  if (findings.length === 0) {
    findings.push({
      id: 'NAME-PASS',
      severity: 'pass',
      rule: 'naming-standard',
      title: `All ${tables.length} table name(s) follow lowercase snake_case`,
      message: 'Schema naming is portable across Linux and Windows MySQL deployments.',
    });
  }

  return buildResult(
    `Checked ${tables.length} table name(s): ${renameMap.length} standardization rename(s) suggested.`,
    findings,
    [
      { label: 'Tables Checked', value: tables.length, tone: 'neutral' },
      { label: 'Renames Needed', value: renameMap.length, tone: renameMap.length > 0 ? 'warn' : 'good' },
    ],
    ['Standardize on lowercase plural `snake_case` tables to avoid Linux case-sensitivity bugs.'],
    {
      label: 'Standardization Rename SQL',
      filename: 'rename_tables.sql',
      output: renameMap.length > 0 ? renameMap.join('\n') : '-- All table names already comply.',
    }
  );
}

const SAMPLE_BACKUP_CONFIG = `host=127.0.0.1
database=fivem_prod
schedule=daily
retention_days=7
compression=gzip
offsite=false
restore_test_last=never`;

function runBackupRestoreVerifier(input: string) {
  const kv = new Map<string, string>();
  splitLines(input).forEach((line) => {
    const m = line.match(/^([A-Za-z0-9_]+)\s*[:=]\s*(.+)$/);
    if (m) kv.set(m[1].trim().toLowerCase(), m[2].trim());
  });

  const findings: ToolFinding[] = [];
  const retention = Number(kv.get('retention_days') || 0);
  const offsite = (kv.get('offsite') || 'false').toLowerCase() === 'true';
  const lastRestore = (kv.get('restore_test_last') || 'never').toLowerCase();
  const schedule = (kv.get('schedule') || '').toLowerCase();

  if (!schedule || schedule === 'none' || schedule === 'manual') {
    findings.push({ id: 'BKP-SCHED', severity: 'critical', rule: 'no-auto-backup', title: 'Automated backup schedule missing', message: 'Manual backups fail when incidents happen.', fix: 'Schedule automated hourly/daily dumps with systemd timer or cron.' });
  }
  if (retention < 14) {
    findings.push({ id: 'BKP-RET', severity: 'medium', rule: 'short-retention', title: `Short retention (${retention} days)`, message: 'Silent data corruption often goes unnoticed longer than 7 days.', fix: 'Keep at least 14–30 daily snapshots plus monthly archives.' });
  }
  if (!offsite) {
    findings.push({ id: 'BKP-OFFSITE', severity: 'high', rule: 'no-offsite-copy', title: 'No off-site / object storage replica', message: 'Local disk failure or ransomware wipes both live DB and backups simultaneously.', fix: 'Replicate encrypted dumps to S3/R2/B2 in a separate region.' });
  }
  if (lastRestore === 'never') {
    findings.push({ id: 'BKP-TEST', severity: 'high', rule: 'untested-restore', title: 'Backup restore has never been verified', message: 'An untested backup cannot be trusted during a real outage.', fix: 'Run a monthly automated restore test into a scratch database and verify row counts.' });
  }

  return buildResult(
    `Backup readiness check evaluated ${kv.size} setting(s): ${findings.length} gap(s) found.`,
    findings.length > 0 ? findings : [{ id: 'BKP-PASS', severity: 'pass', title: 'Backup policy passed readiness checks', message: 'Automated schedule, retention, offsite replication, and restore testing are all enabled.' }],
    [
      { label: 'Retention Days', value: retention || 'unset', tone: retention >= 14 ? 'good' : 'warn' },
      { label: 'Off-site Copy', value: offsite ? 'Enabled' : 'Missing', tone: offsite ? 'good' : 'bad' },
      { label: 'Restore Verified', value: lastRestore === 'never' ? 'Never' : lastRestore, tone: lastRestore === 'never' ? 'bad' : 'good' },
    ],
    ['Test restoring your latest dump into a clean staging database once a month.'],
    {
      label: 'Automated Backup & Verify Script',
      filename: 'verify_backup.sh',
      output: `#!/usr/bin/env bash\nset -euo pipefail\nSTAMP=$(date +%Y%m%d_%H%M%S)\nDUMP="backup_\${STAMP}.sql.gz"\nmysqldump --single-transaction --routines "\${DB_NAME}" | gzip > "\${DUMP}"\nsha256sum "\${DUMP}" > "\${DUMP}.sha256"\necho "Created \${DUMP} — test restore into staging DB before deleting old backups."\n`,
    }
  );
}

const SAMPLE_RETENTION_SQL = `table: audit_logs, rows_per_day: 45000, keep_days: 30
table: economy_tx, rows_per_day: 12000, keep_days: 90
table: chat_messages, rows_per_day: 80000, keep_days: 14`;

function runRetentionCleanupPlanner(input: string) {
  const findings: ToolFinding[] = [];
  const cleanupSql: string[] = ['-- Batched retention cleanup plan'];
  let totalEstRows = 0;

  splitLines(input).forEach((line, idx) => {
    const m = line.match(/table:\s*([A-Za-z0-9_]+)\s*,\s*rows_per_day:\s*(\d+)\s*,\s*keep_days:\s*(\d+)/i);
    if (!m) return;
    const [, table, rpdRaw, keepRaw] = m;
    const rpd = Number(rpdRaw);
    const keep = Number(keepRaw);
    const steadyRows = rpd * keep;
    totalEstRows += steadyRows;

    if (steadyRows > 1_000_000) {
      findings.push({
        id: `RET-${idx + 1}`,
        severity: 'medium',
        rule: 'high-row-volume',
        title: `Table "${table}" reaches ~${steadyRows.toLocaleString()} rows in retention window`,
        message: 'Single giant DELETE queries lock tables and cause FXServer hitches.',
        fix: 'Delete in batches of 5,000 rows or partition by month.',
      });
    }
    cleanupSql.push(`-- ${table}: steady state ~${steadyRows.toLocaleString()} rows (keep ${keep}d)\nDELETE FROM \`${table}\` WHERE \`created_at\` < NOW() - INTERVAL ${keep} DAY LIMIT 5000;`);
  });

  if (cleanupSql.length === 1) {
    findings.push({
      id: 'RET-NONE',
      severity: 'info',
      rule: 'no-table-specs',
      title: 'No retention table specs matched',
      message: 'Use format: `table: audit_logs, rows_per_day: 45000, keep_days: 30`.',
    });
  } else if (findings.length === 0) {
    findings.push({
      id: 'RET-PASS',
      severity: 'pass',
      rule: 'healthy-volume',
      title: 'All retention tables remain under 1M steady-state rows',
      message: 'Still run cleanup queries in batched LIMIT chunks during low-traffic hours.',
    });
  }

  return buildResult(
    `Estimated steady-state log footprint: ${totalEstRows.toLocaleString()} total row(s).`,
    findings,
    [
      { label: 'Est. Total Rows', value: totalEstRows.toLocaleString(), tone: totalEstRows > 3_000_000 ? 'warn' : 'good' },
      { label: 'Tables Planned', value: cleanupSql.length - 1, tone: 'neutral' },
    ],
    ['Add an index on `created_at` before running rolling DELETE jobs.'],
    {
      label: 'Batched Retention SQL',
      filename: 'retention_cleanup.sql',
      output: cleanupSql.join('\n\n'),
    }
  );
}

export const SQL_DB_RUNNERS: ToolRunnerSpec[] = [
  {
    productId: 'SQD-041',
    slug: 'sql-oxmysql-engineering-lab',
    categoryId: 'sql-db',
    inputLabel: 'SQL Schema & oxmysql Lua',
    inputLabelAr: 'مخطط SQL وكود oxmysql',
    inputPlaceholder: 'Paste CREATE TABLE or MySQL.* Lua queries...',
    sampleInput: SAMPLE_SQL_OXMYSQL,
    run: runOxmysqlEngineeringLab,
  },
  {
    productId: 'SQD-042',
    slug: 'schema-migration-diff-tool',
    categoryId: 'sql-db',
    inputLabel: 'Current SQL Schema',
    inputLabelAr: 'مخطط SQL الحالي',
    inputPlaceholder: 'Paste current CREATE TABLE statements...',
    secondaryInputLabel: 'Target SQL Schema',
    secondaryInputLabelAr: 'مخطط SQL الجديد المستهدف',
    secondaryPlaceholder: 'Paste target CREATE TABLE statements...',
    sampleInput: SAMPLE_SCHEMA_OLD,
    sampleSecondaryInput: SAMPLE_SCHEMA_NEW,
    run: runSchemaMigrationDiff,
  },
  {
    productId: 'SQD-043',
    slug: 'index-opportunity-advisor',
    categoryId: 'sql-db',
    inputLabel: 'Hot SQL SELECT Queries',
    inputLabelAr: 'استعلامات SQL الأكثر استخداماً',
    inputPlaceholder: 'Paste SELECT queries separated by semicolons...',
    sampleInput: SAMPLE_INDEX_SQL,
    run: runIndexOpportunityAdvisor,
  },
  {
    productId: 'SQD-044',
    slug: 'mysql-async-to-oxmysql-tool',
    categoryId: 'sql-db',
    inputLabel: 'Legacy mysql-async Lua',
    inputLabelAr: 'كود mysql-async القديم',
    inputPlaceholder: 'Paste MySQL.Sync.* / MySQL.Async.* calls...',
    sampleInput: SAMPLE_MYSQL_ASYNC_LUA,
    run: runMysqlAsyncToOxmysql,
  },
  {
    productId: 'SQD-045',
    slug: 'json-column-validator',
    categoryId: 'sql-db',
    inputLabel: 'CREATE TABLE SQL Definitions',
    inputLabelAr: 'تعريفات الجداول SQL',
    inputPlaceholder: 'Paste CREATE TABLE definitions with JSON/TEXT columns...',
    sampleInput: SAMPLE_JSON_COLUMN_SQL,
    run: runJsonColumnValidator,
  },
  {
    productId: 'SQD-046',
    slug: 'transaction-safety-reviewer',
    categoryId: 'sql-db',
    inputLabel: 'Multi-Step DB Write Lua',
    inputLabelAr: 'كود الكتابة المتعددة في قاعدة البيانات',
    inputPlaceholder: 'Paste consecutive MySQL.update / insert calls...',
    sampleInput: SAMPLE_TX_LUA,
    run: runTransactionSafetyReviewer,
  },
  {
    productId: 'SQD-047',
    slug: 'idempotent-seed-checker',
    categoryId: 'sql-db',
    inputLabel: 'SQL Seed File Contents',
    inputLabelAr: 'محتوى ملف Seed بصيغة SQL',
    inputPlaceholder: 'Paste INSERT statements...',
    sampleInput: SAMPLE_SEED_SQL,
    run: runIdempotentSeedChecker,
  },
  {
    productId: 'SQD-048',
    slug: 'table-naming-standardizer',
    categoryId: 'sql-db',
    inputLabel: 'CREATE TABLE DDL',
    inputLabelAr: 'أوامر إنشاء الجداول DDL',
    inputPlaceholder: 'Paste CREATE TABLE statements...',
    sampleInput: SAMPLE_NAMING_SQL,
    run: runTableNamingStandardizer,
  },
  {
    productId: 'SQD-049',
    slug: 'backup-restore-verifier',
    categoryId: 'sql-db',
    inputLabel: 'Backup Policy Key-Value Config',
    inputLabelAr: 'إعدادات سياسة النسخ الاحتياطي',
    inputPlaceholder: 'schedule=daily\nretention_days=14\noffsite=true...',
    sampleInput: SAMPLE_BACKUP_CONFIG,
    run: runBackupRestoreVerifier,
  },
  {
    productId: 'SQD-050',
    slug: 'retention-cleanup-planner',
    categoryId: 'sql-db',
    inputLabel: 'Table Growth Estimates',
    inputLabelAr: 'تقديرات نمو الجداول اليومي',
    inputPlaceholder: 'table: audit_logs, rows_per_day: 45000, keep_days: 30',
    sampleInput: SAMPLE_RETENTION_SQL,
    run: runRetentionCleanupPlanner,
  },
];
