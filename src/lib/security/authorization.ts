import { hasOrgPermission, isPlatformAdmin, type OrgAction } from '../rbac.ts';
import type { AuthzDecision, SecurityAction, SecurityActor, SecurityResourceRef } from './types.ts';

const READONLY_ROLES = new Set(['viewer', 'readonly', 'read_only', 'guest', 'member']);

function mapToOrgAction(action: SecurityAction, kind: SecurityResourceRef['kind']): OrgAction | null {
  switch (action) {
    case 'manage_org':
    case 'manage_servers':
    case 'manage_resources':
    case 'manage_assets':
    case 'manage_issues':
    case 'manage_team':
    case 'manage_clients':
    case 'manage_plans':
    case 'run_operations':
    case 'manage_communities':
    case 'view_secrets':
      return action;
    case 'read_secrets':
      return 'view_secrets';
    case 'manage_billing':
      return 'manage_plans';
    case 'manage_members':
    case 'invite':
      return 'manage_team';
    case 'operate':
      return 'run_operations';
    case 'administer':
      return 'manage_org';
    case 'create':
    case 'update':
    case 'delete':
    case 'manage':
    case 'export':
      if (kind === 'server') return 'manage_servers';
      if (kind === 'resource') return 'manage_resources';
      if (kind === 'asset') return 'manage_assets';
      if (kind === 'community') return 'manage_communities';
      if (kind === 'client') return 'manage_clients';
      if (kind === 'ticket') return 'manage_issues';
      if (kind === 'billing') return 'manage_plans';
      return 'manage_org';
    case 'view':
      return null;
  }
}

/**
 * Checks whether an explicit deny entry (`deny:<action>` or `!<action>` or `deny:*`)
 * is present on a membership permissions list. Explicit denies always take precedence.
 */
export function hasExplicitDeny(
  permissions: string[] | null | undefined,
  action: SecurityAction,
  mappedOrgAction: OrgAction | null
): boolean {
  if (!Array.isArray(permissions) || permissions.length === 0) return false;
  const normalized = new Set(permissions.map((p) => String(p || '').trim().toLowerCase()).filter(Boolean));
  if (normalized.has('deny:*') || normalized.has('!*')) return true;
  const candidates = [action.toLowerCase()];
  if (mappedOrgAction) candidates.push(mappedOrgAction.toLowerCase());
  for (const c of candidates) {
    if (normalized.has(`deny:${c}`) || normalized.has(`!${c}`)) {
      return true;
    }
  }
  return false;
}

/**
 * Unified server-side authorization evaluator.
 * - Fails closed for anonymous or non-active accounts.
 * - Enforces explicit deny precedence before role/permission grants.
 * - Never equates organization membership with ownership or management rights.
 * - Strictly separates read_secrets, manage_billing, manage_members, and administer.
 */
export function authorize(input: {
  actor: SecurityActor | null;
  action: SecurityAction;
  resource: SecurityResourceRef;
}): AuthzDecision {
  const { actor, action, resource } = input;

  if (actor && actor.accountStatus !== 'active') {
    return { allowed: false, httpStatus: 403, reason: 'account_restricted' };
  }

  if (action === 'view' && resource.isPublic === true) {
    return { allowed: true, httpStatus: 200, reason: 'public_read' };
  }

  if (!actor) {
    return { allowed: false, httpStatus: 401, reason: 'auth_required' };
  }

  if (isPlatformAdmin(actor.roles)) {
    return { allowed: true, httpStatus: 200, reason: 'platform_admin' };
  }

  if (resource.kind === 'platform' || action === 'administer') {
    return { allowed: false, httpStatus: 403, reason: 'insufficient_role' };
  }

  if (resource.ownerId !== undefined && resource.ownerId !== null && resource.ownerId === actor.id) {
    return { allowed: true, httpStatus: 200, reason: 'resource_owner' };
  }

  if (resource.orgMembership) {
    const mapped = mapToOrgAction(action, resource.kind);
    const { role, permissions, isOwner } = resource.orgMembership;

    if (hasExplicitDeny(permissions, action, mapped)) {
      return { allowed: false, httpStatus: 403, reason: 'explicit_deny' };
    }

    if (isOwner) {
      return { allowed: true, httpStatus: 200, reason: 'resource_owner' };
    }

    const lowerRole = String(role || '').trim().toLowerCase();
    // Billing management and ownership-sensitive deletions require owner/admin/explicit grant
    if (action === 'manage_billing' && READONLY_ROLES.has(lowerRole)) {
      return { allowed: false, httpStatus: 403, reason: 'insufficient_role' };
    }

    if (action === 'view') {
      if (lowerRole && (READONLY_ROLES.has(lowerRole) || hasOrgPermission(role, permissions))) {
        return { allowed: true, httpStatus: 200, reason: 'org_permission_granted' };
      }
      return { allowed: false, httpStatus: 403, reason: 'insufficient_role' };
    }

    if (mapped && hasOrgPermission(role, permissions, mapped)) {
      return { allowed: true, httpStatus: 200, reason: 'org_permission_granted' };
    }

    return { allowed: false, httpStatus: 403, reason: 'insufficient_role' };
  }

  return { allowed: false, httpStatus: 403, reason: 'cross_tenant_denied' };
}
