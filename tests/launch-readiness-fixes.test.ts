import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

test('rate-limit.ts explicitly casts consume_rate_limit params to prevent PG 42725 overload ambiguity', () => {
  const src = fs.readFileSync(path.resolve(process.cwd(), 'src/lib/rate-limit.ts'), 'utf8');
  assert.match(src, /\$1::text/);
  assert.match(src, /\$2::text/);
  assert.match(src, /\$3::text/);
  assert.match(src, /\$4::text/);
  assert.match(src, /\$5::integer/);
  assert.match(src, /\$6::bigint/);
  assert.match(src, /Math\.trunc\(Math\.max\(1,\s*params\.maxRequests\)\)/);
  assert.match(src, /Math\.trunc\(Math\.max\(1000,\s*params\.windowMs\)\)/);
});

test('migration 0013 safely drops only the legacy integer-window consume_rate_limit overload', () => {
  const sql = fs.readFileSync(
    path.resolve(process.cwd(), 'supabase/migrations/0013_drop_legacy_rate_limit_overload.sql'),
    'utf8'
  );
  assert.match(
    sql,
    /DROP FUNCTION IF EXISTS public\.consume_rate_limit\(text, text, text, text, integer, integer\);/i
  );
  assert.equal(/integer, bigint/i.test(sql.replace(/--.*$/gm, '')), false);
});

test('communities rsvp_event enforces restricted (non-public) community membership guard', () => {
  const src = fs.readFileSync(path.resolve(process.cwd(), 'app/api/communities/route.ts'), 'utf8');
  assert.match(src, /Join this restricted community before RSVPing to its events\./);
  assert.match(src, /!isPublicCommunity\(comm\)/);
});

test('billing checkout redirectUrl uses proxy-aware resolveRequestOrigin fallback', () => {
  const src = fs.readFileSync(path.resolve(process.cwd(), 'app/api/billing/route.ts'), 'utf8');
  assert.match(src, /import \{ resolveRequestOrigin \} from '@\/src\/lib\/oauth\.ts';/);
  assert.match(src, /return resolveRequestOrigin\(req\);/);
});

test('oauth callback rejects connect mode without bound userId', () => {
  const src = fs.readFileSync(
    path.resolve(process.cwd(), 'app/auth/[provider]/callback/route.ts'),
    'utf8'
  );
  assert.match(src, /state\.mode === 'connect' && !targetUserId/);
});
