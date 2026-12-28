import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  authorize,
  claimWebhookDeliveryOnce,
  hasExplicitDeny,
  hasOrgPermission,
  isDisallowedIpOrHostname,
  isSafeExternalWebhookUrl,
  parsePositiveInt,
  pickAllowlistedFields,
  readBoundedRawBody,
  redactSensitiveFields,
  resolveRequestId,
  SecurityError,
  type SecurityActor,
} from '../src/lib/security/index.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const makeActor = (overrides: Partial<SecurityActor> = {}): SecurityActor => ({
  id: 10,
  uid: 'uid-10',
  handle: 'user10',
  roles: ['Player'],
  accountStatus: 'active',
  ...overrides,
});

test('AUTHZ-MATRIX-01: denies anonymous, restricted, and cross-tenant actors across all mutating actions', () => {
  const mutatingActions = [
    'create',
    'update',
    'delete',
    'manage',
    'operate',
    'read_secrets',
    'manage_billing',
    'manage_members',
    'invite',
    'export',
    'administer',
  ] as const;

  for (const action of mutatingActions) {
    const anon = authorize({ actor: null, action, resource: { kind: 'server', id: 1, ownerId: 99 } });
    assert.equal(anon.allowed, false);
    assert.equal(anon.httpStatus, 401);

    const suspended = authorize({
      actor: makeActor({ id: 99, accountStatus: 'suspended' }),
      action,
      resource: { kind: 'server', id: 1, ownerId: 99 },
    });
    assert.equal(suspended.allowed, false);
    assert.equal(suspended.httpStatus, 403);
    assert.equal(suspended.reason, 'account_restricted');

    const crossTenant = authorize({
      actor: makeActor({ id: 10 }),
      action,
      resource: { kind: 'server', id: 1, ownerId: 99, organizationId: 500 },
    });
    assert.equal(crossTenant.allowed, false);
    assert.equal(crossTenant.httpStatus, 403);
  }
});

test('AUTHZ-MATRIX-02: readonly roles can view org resource only and cannot mutate, read secrets, or manage billing', () => {
  for (const role of ['viewer', 'readonly', 'read_only', 'guest', 'member']) {
    const viewDecision = authorize({
      actor: makeActor(),
      action: 'view',
      resource: { kind: 'resource', id: 5, ownerId: 99, orgMembership: { role, permissions: ['*'] } },
    });
    assert.equal(viewDecision.allowed, true);

    for (const action of ['update', 'delete', 'manage', 'read_secrets', 'manage_billing', 'manage_members'] as const) {
      const denied = authorize({
        actor: makeActor(),
        action,
        resource: { kind: 'resource', id: 5, ownerId: 99, orgMembership: { role, permissions: ['*'] } },
      });
      assert.equal(denied.allowed, false, `${role} must not perform ${action}`);
      assert.equal(denied.httpStatus, 403);
    }
  }
});

test('AUTHZ-MATRIX-03: explicit deny entries override admin roles and wildcard permissions', () => {
  assert.equal(hasExplicitDeny(['deny:manage_servers'], 'manage_servers', 'manage_servers'), true);
  assert.equal(hasExplicitDeny(['!view_secrets'], 'read_secrets', 'view_secrets'), true);
  assert.equal(hasOrgPermission('admin', ['deny:manage_servers'], 'manage_servers'), false);
  assert.equal(hasOrgPermission('Developer', ['*', '!view_secrets'], 'view_secrets'), false);
  assert.equal(hasOrgPermission('owner', ['deny:*'], 'manage_org'), false);

  const denied = authorize({
    actor: makeActor(),
    action: 'read_secrets',
    resource: {
      kind: 'client',
      id: 7,
      ownerId: 99,
      orgMembership: { role: 'admin', permissions: ['!view_secrets'] },
    },
  });
  assert.equal(denied.allowed, false);
  assert.equal(denied.reason, 'explicit_deny');
});

test('AUTHZ-MATRIX-04: separates Server Staff, Asset Team Member, Manager secret access, and Platform Admin', () => {
  assert.equal(
    authorize({
      actor: makeActor(),
      action: 'manage_servers',
      resource: { kind: 'server', ownerId: 99, orgMembership: { role: 'Server Staff', permissions: [] } },
    }).allowed,
    false
  );
  assert.equal(
    authorize({
      actor: makeActor(),
      action: 'manage_issues',
      resource: { kind: 'ticket', ownerId: 99, orgMembership: { role: 'Server Staff', permissions: [] } },
    }).allowed,
    true
  );
  assert.equal(
    authorize({
      actor: makeActor(),
      action: 'read_secrets',
      resource: { kind: 'client', ownerId: 99, orgMembership: { role: 'manager', permissions: [] } },
    }).allowed,
    false
  );
  assert.equal(
    authorize({
      actor: makeActor({ roles: ['SIDEQUEST Administrator'] }),
      action: 'administer',
      resource: { kind: 'platform' },
    }).allowed,
    true
  );
  assert.equal(
    authorize({
      actor: makeActor({ roles: ['SIDEQUEST Moderator'] }),
      action: 'administer',
      resource: { kind: 'platform' },
    }).allowed,
    false
  );
});

test('SECRET-ACCESS-01: allowlist projection and recursive redaction strip credentials and license keys', () => {
  const row = {
    id: 1,
    name: 'Test Server',
    ingestKey: 'sq_ing_secret',
    agentWebhookUrl: 'https://example.com/hook',
    nested: {
      accessToken: 'tok_123',
      dsn: 'postgres://admin:pass@db.host/app',
      note: 'Bearer eyJhbGciOiJIUzI1NiJ9.abc.def SQDEV-SQD001-ABCDEF123456',
    },
  };
  const dto = pickAllowlistedFields(row, ['id', 'name']);
  assert.deepEqual(dto, { id: 1, name: 'Test Server' });

  const redacted = redactSensitiveFields(row) as Record<string, any>;
  assert.equal(redacted.ingestKey, '[REDACTED]');
  assert.equal(redacted.agentWebhookUrl, '[REDACTED]');
  assert.equal(redacted.nested.accessToken, '[REDACTED]');
  assert.equal(redacted.nested.dsn, '[REDACTED_DB_URL]');
  assert.ok(!redacted.nested.note.includes('eyJhbGci'));
  assert.ok(!redacted.nested.note.includes('SQDEV-'));
});

test('REQUEST-CONTEXT-01: resolves safe request IDs and enforces max byte limit on raw body', async () => {
  const safeId = resolveRequestId(new Request('https://example.com', { headers: { 'x-request-id': 'req_12345678' } }));
  assert.equal(safeId, 'req_12345678');

  const generated = resolveRequestId(new Request('https://example.com', { headers: { 'x-request-id': '<script>' } }));
  assert.match(generated, /^sq_[0-9a-f]{16}$/);

  const okBody = await readBoundedRawBody(
    new Request('https://example.com', { method: 'POST', body: '{"ok":true}' }),
    100
  );
  assert.equal(okBody, '{"ok":true}');

  await assert.rejects(
    () =>
      readBoundedRawBody(
        new Request('https://example.com', { method: 'POST', body: 'x'.repeat(200) }),
        100
      ),
    (err: unknown) => err instanceof SecurityError && err.httpStatus === 413
  );
});

test('WEBHOOK-DEDUP-01: claims first delivery and rejects replay duplicate', async () => {
  const id = `gh-test-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const first = await claimWebhookDeliveryOnce('github', id, 'release');
  assert.equal(first.claimed, true);
  assert.equal(first.duplicate, false);

  const replay = await claimWebhookDeliveryOnce('github', id, 'release');
  assert.equal(replay.claimed, false);
  assert.equal(replay.duplicate, true);
});

test('FUZZ-BOUNDARY-01: blocks obfuscated SSRF URLs and invalid numeric IDs', () => {
  const badHosts = [
    '127.0.0.1',
    '0177.0.0.1',
    '0x7f000001',
    '2130706433',
    '169.254.169.254',
    '10.0.0.5',
    '172.16.0.1',
    '192.168.1.10',
    '[::1]',
    '[::ffff:127.0.0.1]',
    '[fc00::1]',
    '[fe80::1]',
    '[64:ff9b::169.254.169.254]',
    'localhost',
    'svc.internal',
  ];
  for (const h of badHosts) {
    assert.equal(isDisallowedIpOrHostname(h), true, `Expected blocked host: ${h}`);
  }
  assert.equal(isSafeExternalWebhookUrl('http://user:pass@example.com/hook'), null);
  assert.equal(isSafeExternalWebhookUrl('javascript:alert(1)'), null);
  assert.equal(isSafeExternalWebhookUrl('file:///etc/passwd'), null);

  for (const bad of [0, -1, 1.5, NaN, Infinity, '', 'abc', '0', '-5', '1e5', '99999999999999999999']) {
    assert.equal(parsePositiveInt(bad), null, `Expected null for ${String(bad)}`);
  }
  assert.equal(parsePositiveInt(42), 42);
  assert.equal(parsePositiveInt('42'), 42);
});

test('REGRESSION-SECURITY-MASTER-01: verifies all newly discovered findings remain fixed', () => {
  const resourcesRoute = read('app/api/resources/route.ts');
  assert.equal(resourcesRoute.includes('scope.orgIds.has('), false);
  assert.equal(resourcesRoute.includes('manifestScope.orgIds.has('), false);
  assert.equal(resourcesRoute.includes("canUserActInOrg(callerForManifest.id, resRow.organizationId, 'manage_resources')"), true);
  assert.equal(resourcesRoute.includes("canUserActInOrg(user.id, resRow.organizationId, 'manage_resources')"), true);
  assert.equal(resourcesRoute.includes("canUserActInOrg(user.id, resCheck.organizationId, 'manage_resources')"), true);

  const activityRoute = read('app/api/activity/route.ts');
  assert.equal(activityRoute.includes('inArray(users.id, referencedUserIds)'), true);
  assert.equal(activityRoute.includes("where(eq(resources.visibility, 'public'))"), true);

  const authEmailRoute = read('app/api/auth/email/route.ts');
  assert.equal(authEmailRoute.includes("operation: 'auth_email'"), true);

  const qrRoute = read('app/api/smart-links/qr/route.ts');
  assert.equal(qrRoute.includes("default-src 'none'; sandbox"), true);

  const ghWebhook = read('app/api/integrations/github/webhook/route.ts');
  assert.equal(ghWebhook.includes('readBoundedRawBody('), true);
  assert.equal(ghWebhook.includes('claimWebhookDeliveryOnce('), true);
  assert.equal(ghWebhook.includes('writeDurableAuditLog('), true);

  const twitchWebhook = read('app/api/integrations/twitch/eventsub/route.ts');
  assert.equal(twitchWebhook.includes('readBoundedRawBody('), true);

  const authLib = read('src/lib/auth.ts');
  assert.equal(authLib.includes("byEmail[0].accountStatus === 'active'"), true);
  assert.equal(authLib.includes('isNull(users.supabaseUserId)'), true);
  assert.equal(authLib.includes('writeDurableAuditLog({'), true);
  assert.equal(authLib.includes("createHash('sha1')"), false);

  const fivemRes = read('src/lib/fivem-resource.ts');
  assert.equal(fivemRes.includes('innerHTML ='), false);

  const mig0022 = read('supabase/migrations/0022_security_hardening.sql');
  assert.match(mig0022, /CREATE OR REPLACE FUNCTION public\.is_sq_admin\(\)[\s\S]*SET search_path = public/i);
  assert.match(mig0022, /public\.webhook_deliveries ENABLE ROW LEVEL SECURITY/i);
  assert.match(mig0022, /public\.is_sq_org_resource_reader/i);
  assert.match(mig0022, /COALESCE\(c\.visibility, 'private'\)/i);
});
