import type { DbUser } from '../auth.ts';
import type { OrgAction } from '../rbac.ts';

export type SecurityAction =
  | 'view'
  | 'create'
  | 'update'
  | 'delete'
  | 'manage'
  | 'operate'
  | 'read_secrets'
  | 'manage_billing'
  | 'manage_members'
  | 'invite'
  | 'export'
  | 'administer'
  | OrgAction;

export type SecurityResourceKind =
  | 'organization'
  | 'server'
  | 'resource'
  | 'asset'
  | 'community'
  | 'ticket'
  | 'client'
  | 'license'
  | 'billing'
  | 'platform';

export interface SecurityActor {
  id: number;
  uid: string;
  handle: string;
  roles: string[];
  accountStatus: string;
}

export interface SecurityResourceRef {
  kind: SecurityResourceKind;
  id?: number | string | null;
  ownerId?: number | null;
  organizationId?: number | null;
  isPublic?: boolean;
  orgMembership?: {
    role: string | null;
    permissions: string[] | null;
    isOwner?: boolean;
  } | null;
}

export interface AuthzDecision {
  allowed: boolean;
  httpStatus: 200 | 401 | 403 | 404;
  reason:
    | 'platform_admin'
    | 'resource_owner'
    | 'org_permission_granted'
    | 'public_read'
    | 'auth_required'
    | 'account_restricted'
    | 'explicit_deny'
    | 'insufficient_role'
    | 'cross_tenant_denied';
}

export type SecurityErrorCode =
  | 'UNAUTHENTICATED'
  | 'FORBIDDEN'
  | 'ACCOUNT_RESTRICTED'
  | 'NOT_FOUND'
  | 'PAYLOAD_TOO_LARGE'
  | 'INVALID_INPUT'
  | 'RATE_LIMITED'
  | 'REPLAY_DETECTED'
  | 'AUDIT_PERSIST_FAILED'
  | 'CONFIG_MISSING'
  | 'CONFLICT';

export function toSecurityActor(user: DbUser): SecurityActor {
  return {
    id: user.id,
    uid: user.uid,
    handle: user.handle,
    roles: Array.isArray(user.roles) ? user.roles : [],
    accountStatus: user.accountStatus || 'unknown',
  };
}
