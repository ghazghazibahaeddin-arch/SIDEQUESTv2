import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { evaluateResourceDownloadAccess } from '../src/lib/resource-access.ts';
import { isPlatformAdmin, isPlatformModeratorOnly, isModeratorRole, validateAdminRoleUpdate } from '../src/lib/rbac.ts';

test('SEC-DL-01: Anonymous caller allowed ONLY on public, free, non-entitlement resource', () => {
  const res = evaluateResourceDownloadAccess({
    resource: { id: 1, developerId: 10, organizationId: null, visibility: 'public', priceMinor: 0, requiresEntitlement: false },
    caller: null,
  });
  assert.equal(res.allowed, true);
  assert.equal(res.httpStatus, 200);
  assert.equal(res.reason, 'public_open');
});

test('SEC-DL-02: Anonymous caller rejected (401) on private or paid resources', () => {
  const priv = evaluateResourceDownloadAccess({
    resource: { id: 2, developerId: 10, organizationId: null, visibility: 'private', priceMinor: 0 },
    caller: null,
  });
  assert.equal(priv.allowed, false);
  assert.equal(priv.httpStatus, 401);

  const paid = evaluateResourceDownloadAccess({
    resource: { id: 3, developerId: 10, organizationId: null, visibility: 'paid', priceMinor: 1900 },
    caller: null,
  });
  assert.equal(paid.allowed, false);
  assert.equal(paid.httpStatus, 401);
});

test('SEC-DL-03: Authenticated unrelated user blocked (403) from private/paid release (IDOR)', () => {
  const priv = evaluateResourceDownloadAccess({
    resource: { id: 2, developerId: 10, organizationId: null, visibility: 'private' },
    caller: { id: 99, roles: ['Player'], accountStatus: 'active', isOrgMember: false },
  });
  assert.equal(priv.allowed, false);
  assert.equal(priv.httpStatus, 403);
  assert.equal(priv.reason, 'private_forbidden');

  const paid = evaluateResourceDownloadAccess({
    resource: { id: 3, developerId: 10, organizationId: null, visibility: 'paid', priceMinor: 1900, requiresEntitlement: true },
    caller: { id: 99, roles: ['Developer'], accountStatus: 'active', isOrgMember: false },
    entitlements: [],
  });
  assert.equal(paid.allowed, false);
  assert.equal(paid.httpStatus, 403);
  assert.equal(paid.reason, 'entitlement_required');
});

test('SEC-DL-04: Expired or revoked entitlement rejected (403)', () => {
  const expired = evaluateResourceDownloadAccess({
    resource: { id: 3, developerId: 10, organizationId: null, visibility: 'paid', priceMinor: 1900 },
    caller: { id: 42, roles: ['Server Owner'], accountStatus: 'active' },
    entitlements: [{ userId: 42, organizationId: null, status: 'active', expiresAt: new Date(Date.now() - 60_000) }],
  });
  assert.equal(expired.allowed, false);
  assert.equal(expired.httpStatus, 403);
  assert.equal(expired.reason, 'entitlement_expired');

  const revoked = evaluateResourceDownloadAccess({
    resource: { id: 3, developerId: 10, organizationId: null, visibility: 'paid', priceMinor: 1900 },
    caller: { id: 42, roles: ['Server Owner'], accountStatus: 'active' },
    entitlements: [{ userId: 42, organizationId: null, status: 'revoked', expiresAt: null }],
  });
  assert.equal(revoked.allowed, false);
  assert.equal(revoked.httpStatus, 403);
});

test('SEC-DL-05: Suspended or banned caller blocked even on public resource', () => {
  const suspended = evaluateResourceDownloadAccess({
    resource: { id: 1, developerId: 10, organizationId: null, visibility: 'public' },
    caller: { id: 10, roles: ['Developer'], accountStatus: 'suspended' },
  });
  assert.equal(suspended.allowed, false);
  assert.equal(suspended.httpStatus, 403);
  assert.equal(suspended.reason, 'account_restricted');
});

test('SEC-DL-06: Owner, org member, active entitlement holder, and SIDEQUEST Administrator allowed', () => {
  const owner = evaluateResourceDownloadAccess({
    resource: { id: 2, developerId: 10, organizationId: null, visibility: 'private' },
    caller: { id: 10, roles: ['Developer'], accountStatus: 'active' },
  });
  assert.equal(owner.allowed, true);
  assert.equal(owner.reason, 'resource_owner');

  const orgMem = evaluateResourceDownloadAccess({
    resource: { id: 2, developerId: 10, organizationId: 5, visibility: 'private' },
    caller: { id: 11, roles: ['Developer Team Member'], accountStatus: 'active', isOrgMember: true },
  });
  assert.equal(orgMem.allowed, true);
  assert.equal(orgMem.reason, 'organization_member');

  const entitled = evaluateResourceDownloadAccess({
    resource: { id: 3, developerId: 10, organizationId: null, visibility: 'paid', priceMinor: 1900 },
    caller: { id: 42, roles: ['Server Owner'], accountStatus: 'active' },
    entitlements: [{ userId: 42, organizationId: null, status: 'active', expiresAt: new Date(Date.now() + 86_400_000) }],
  });
  assert.equal(entitled.allowed, true);
  assert.equal(entitled.reason, 'active_entitlement');

  const admin = evaluateResourceDownloadAccess({
    resource: { id: 2, developerId: 10, organizationId: null, visibility: 'private' },
    caller: { id: 1, roles: ['SIDEQUEST Administrator'], accountStatus: 'active' },
  });
  assert.equal(admin.allowed, true);
  assert.equal(admin.reason, 'platform_admin');
});

test('SEC-RBAC-01: Strict separation between Administrator, Moderator, Enterprise Owner, and Community Moderator', () => {
  assert.equal(isPlatformAdmin(['SIDEQUEST Administrator']), true);
  assert.equal(isPlatformAdmin(['SIDEQUEST Moderator']), false);
  assert.equal(isPlatformAdmin(['Enterprise Organization Owner']), false);
  assert.equal(isPlatformAdmin(['Community Moderator']), false);

  assert.equal(isModeratorRole(['SIDEQUEST Moderator']), true);
  assert.equal(isModeratorRole(['Community Moderator']), false);
  assert.equal(isPlatformModeratorOnly(['SIDEQUEST Moderator']), true);
  assert.equal(isPlatformModeratorOnly(['SIDEQUEST Administrator']), false);
});

test('SEC-RBAC-02: Non-admin cannot assign roles or self-elevate to Administrator', () => {
  const modAttempt = validateAdminRoleUpdate({
    actorId: 2,
    actorRoles: ['SIDEQUEST Moderator'],
    targetUserId: 2,
    targetCurrentRoles: ['SIDEQUEST Moderator'],
    nextRoles: ['SIDEQUEST Moderator', 'SIDEQUEST Administrator'],
  });
  assert.equal(modAttempt.ok, false);
  assert.equal(modAttempt.status, 403);

  const entAttempt = validateAdminRoleUpdate({
    actorId: 3,
    actorRoles: ['Enterprise Organization Owner'],
    targetUserId: 4,
    targetCurrentRoles: ['Player'],
    nextRoles: ['SIDEQUEST Administrator'],
  });
  assert.equal(entAttempt.ok, false);
  assert.equal(entAttempt.status, 403);

  const adminSelfDemote = validateAdminRoleUpdate({
    actorId: 1,
    actorRoles: ['SIDEQUEST Administrator'],
    targetUserId: 1,
    targetCurrentRoles: ['SIDEQUEST Administrator'],
    nextRoles: ['Player'],
  });
  assert.equal(adminSelfDemote.ok, false);

  const validGrant = validateAdminRoleUpdate({
    actorId: 1,
    actorRoles: ['SIDEQUEST Administrator'],
    targetUserId: 4,
    targetCurrentRoles: ['Player'],
    nextRoles: ['Player', 'Developer'],
  });
  assert.equal(validGrant.ok, true);
});

test('SEC-MIG-01: Migration 0011 enables RLS on all 8 new tables and adds is_sq_admin()', () => {
  const sql = fs.readFileSync('supabase/migrations/0011_security_admin_billing_quotas.sql', 'utf8');
  for (const tbl of [
    'billing_catalog_items',
    'billing_subscriptions',
    'billing_orders',
    'billing_webhook_events',
    'billing_invoices',
    'resource_entitlements',
    'quota_balances',
    'usage_ledger',
  ]) {
    assert.match(sql, new RegExp(`ALTER TABLE public\\.${tbl} ENABLE ROW LEVEL SECURITY;`), `Missing RLS enable for ${tbl}`);
  }
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.is_sq_admin\(\)/);
  assert.match(sql, /account_status IN \('active', 'suspended', 'banned'\)/);
});
