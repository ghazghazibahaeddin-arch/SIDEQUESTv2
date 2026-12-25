import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';

const ENV_FILES = ['.env.local', '.env.staging', '.env.test', '.env'];

for (const filename of ENV_FILES) {
  const fullPath = path.resolve(process.cwd(), filename);
  if (fs.existsSync(fullPath)) {
    dotenv.config({ path: fullPath, override: false, quiet: true });
  }
}

const DB_ENV_ALIASES = [
  'STAGING_DATABASE_URL',
  'SIDEQUEST_DATABASE_URL',
  'SUPABASE_POOLER_URL',
  'DATABASE_URL',
  'SUPABASE_DB_URL',
  'POSTGRES_URL',
];

function stripQuotes(raw) {
  let val = String(raw || '').trim();
  if (
    (val.startsWith('"') && val.endsWith('"') && val.length >= 2) ||
    (val.startsWith("'") && val.endsWith("'") && val.length >= 2)
  ) {
    val = val.slice(1, -1).trim();
  }
  return val;
}

export function resolveTestDatabaseUrl() {
  for (const key of DB_ENV_ALIASES) {
    const val = stripQuotes(process.env[key]);
    if (
      val &&
      /^postgres(?:ql)?:\/\//i.test(val) &&
      !val.includes('[YOUR-PASSWORD]') &&
      !val.includes('YOUR_PASSWORD')
    ) {
      if (!process.env.DATABASE_URL) {
        process.env.DATABASE_URL = val;
      }
      return val;
    }
  }
  return '';
}

resolveTestDatabaseUrl();

export function hasLiveTestDatabase() {
  return Boolean(resolveTestDatabaseUrl());
}
