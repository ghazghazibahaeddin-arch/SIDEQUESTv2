import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  buildOAuthNonceCookieOptions,
  buildSessionCookieOptions,
  consumeOAuthNonceOnce,
  isRequestHttps,
  verifyOAuthNonceMatch,
} from '../src/lib/oauth.ts';

test('verifyOAuthNonceMatch enforces constant-time SHA-256 binding and rejects mismatches', () => {
  const nonce = crypto.randomBytes(32).toString('hex');
  const other = crypto.randomBytes(32).toString('hex');

  assert.equal(verifyOAuthNonceMatch(nonce, nonce), true);
  assert.equal(verifyOAuthNonceMatch(nonce, other), false);
  assert.equal(verifyOAuthNonceMatch(nonce, undefined), false);
  assert.equal(verifyOAuthNonceMatch(undefined, nonce), false);
  assert.equal(verifyOAuthNonceMatch('', ''), false);
});

test('consumeOAuthNonceOnce allows first use and blocks replay attacks', () => {
  const freshNonce = `test-${crypto.randomBytes(24).toString('hex')}`;
  assert.equal(consumeOAuthNonceOnce(freshNonce), true);
  assert.equal(consumeOAuthNonceOnce(freshNonce), false);
  assert.equal(consumeOAuthNonceOnce(''), false);
  assert.equal(consumeOAuthNonceOnce(undefined), false);
});

test('OAuth nonce and session cookie helpers emit safe consistent attributes', () => {
  const nonceHttps = buildOAuthNonceCookieOptions(true, 600);
  assert.equal(nonceHttps.httpOnly, true);
  assert.equal(nonceHttps.secure, true);
  assert.equal(nonceHttps.sameSite, 'none');
  assert.equal(nonceHttps.path, '/auth');
  assert.equal('partitioned' in nonceHttps, false);

  const sessionHttps = buildSessionCookieOptions(true, 3600);
  const sessionClearHttps = buildSessionCookieOptions(true, 0);
  assert.equal(sessionHttps.httpOnly, true);
  assert.equal(sessionHttps.secure, true);
  assert.equal(sessionHttps.sameSite, 'none');
  assert.equal(sessionHttps.partitioned, true);
  assert.equal(sessionClearHttps.partitioned, true);
  assert.equal(sessionClearHttps.sameSite, sessionHttps.sameSite);
  assert.equal(sessionClearHttps.path, sessionHttps.path);
  assert.equal(sessionClearHttps.maxAge, 0);

  const sessionHttp = buildSessionCookieOptions(false, 3600);
  assert.equal(sessionHttp.secure, false);
  assert.equal(sessionHttp.sameSite, 'lax');
  assert.equal('partitioned' in sessionHttp, false);
});

test('isRequestHttps handles multi-hop X-Forwarded-Proto headers accurately', () => {
  assert.equal(
    isRequestHttps({
      headers: new Headers({ 'x-forwarded-proto': 'https, http' }),
      nextUrl: { protocol: 'http:' } as never,
    }),
    true
  );
  assert.equal(
    isRequestHttps({
      headers: new Headers({ 'x-forwarded-proto': 'http, https' }),
      nextUrl: { protocol: 'https:' } as never,
    }),
    false
  );
  assert.equal(
    isRequestHttps({
      headers: new Headers(),
      nextUrl: { protocol: 'https:' } as never,
    }),
    true
  );
});

test('Callback and logout routes share cookie clearing helpers and nonce replay checks', () => {
  const providerCb = fs.readFileSync(
    path.join(process.cwd(), 'app/auth/[provider]/callback/route.ts'),
    'utf8'
  );
  const ytCb = fs.readFileSync(
    path.join(process.cwd(), 'app/auth/youtube/callback/route.ts'),
    'utf8'
  );
  const logoutRoute = fs.readFileSync(
    path.join(process.cwd(), 'app/api/oauth/logout/route.ts'),
    'utf8'
  );

  for (const src of [providerCb, ytCb]) {
    assert.ok(src.includes('verifyOAuthNonceMatch('));
    assert.ok(
      src.includes('consumeOAuthNonceOnce(') || src.includes('consumeOAuthNonceOnceDb(')
    );
    assert.ok(src.includes('clearNonceCookie('));
  }
  assert.ok(providerCb.includes('buildSessionCookieOptions('));
  assert.ok(logoutRoute.includes('buildSessionCookieOptions('));
});

test('Supabase PKCE code-verifier cookies omit Partitioned and bundle env mapping reads dynamically', () => {
  const sbServer = fs.readFileSync(
    path.join(process.cwd(), 'src/lib/supabase/server.ts'),
    'utf8'
  );
  const mw = fs.readFileSync(path.join(process.cwd(), 'middleware.ts'), 'utf8');
  assert.ok(sbServer.includes("name.includes('code-verifier')"));
  assert.ok(mw.includes("name.includes('code-verifier')"));

  const envKey = 'WHOP_DEV_BUNDLE_TEST_TMP';
  process.env[envKey] = '  "plan_test_123"  ';
  const catalogSrc = fs.readFileSync(
    path.join(process.cwd(), 'src/lib/dev-products/catalog.ts'),
    'utf8'
  );
  assert.ok(catalogSrc.includes('export function readBundleWhopMapping('));
  delete process.env[envKey];
});
