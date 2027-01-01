export type OrgAction =
  | 'manage_org'
  | 'manage_servers'
  | 'manage_resources'
  | 'manage_assets'
  | 'manage_issues'
  | 'manage_team'
  | 'manage_clients'
  | 'manage_plans'
  | 'run_operations'
  | 'manage_communities'
  | 'view_secrets';

const READONLY_ORG_ROLES = new Set([
  'viewer',
  'readonly',
  'read_only',
  'guest',
  'member',
]);

const ORG_ADMIN_ROLES = new Set([
  'owner',
  'admin',
  'manager',
  'Enterprise Organization Owner',
]);

const ORG_ROLE_ACTIONS: Record<string, ReadonlySet<OrgAction>> = {
  owner: new Set<OrgAction>([
    'manage_org',
    'manage_servers',
    'manage_resources',
    'manage_assets',
    'manage_issues',
    'manage_team',
    'manage_clients',
    'manage_plans',
    'run_operations',
    'manage_communities',
    'view_secrets',
  ]),
  admin: new Set<OrgAction>([
    'manage_org',
    'manage_servers',
    'manage_resources',
    'manage_assets',
    'manage_issues',
    'manage_team',
    'manage_clients',
    'manage_plans',
    'run_operations',
    'manage_communities',
    'view_secrets',
  ]),
  manager: new Set<OrgAction>([
    'manage_servers',
    'manage_resources',
    'manage_assets',
    'manage_issues',
    'manage_team',
    'manage_clients',
    'manage_plans',
    'run_operations',
    'manage_communities',
  ]),
  'Enterprise Organization Owner': new Set<OrgAction>([
    'manage_org',
    'manage_servers',
    'manage_resources',
    'manage_assets',
    'manage_issues',
    'manage_team',
    'manage_clients',
    'manage_plans',
    'run_operations',
    'manage_communities',
    'view_secrets',
  ]),
  'Server Owner': new Set<OrgAction>([
    'manage_org',
    'manage_servers',
    'manage_issues',
    'manage_team',
    'view_secrets',
  ]),
  'Server Administrator': new Set<OrgAction>([
    'manage_servers',
    'manage_issues',
    'manage_team',
    'view_secrets',
  ]),
  'Server Staff': new Set<OrgAction>(['manage_issues']),
  Developer: new Set<OrgAction>(['manage_resources', 'manage_issues', 'manage_team', 'view_secrets']),
  'Developer Team Member': new Set<OrgAction>(['manage_resources', 'manage_issues']),
  '3D Artist': new Set<OrgAction>(['manage_assets', 'manage_issues', 'manage_team']),
  'Asset Team Member': new Set<OrgAction>(['manage_assets']),
  'Community Owner': new Set<OrgAction>(['manage_communities', 'manage_issues', 'manage_team']),
  'Community Moderator': new Set<OrgAction>(['manage_communities', 'manage_issues']),
  'Managed Provider': new Set<OrgAction>([
    'manage_org',
    'manage_clients',
    'manage_plans',
    'run_operations',
    'manage_team',
    'view_secrets',
  ]),
  'Provider Support Agent': new Set<OrgAction>(['run_operations', 'manage_issues']),
};

/**
 * Pure action-based organization RBAC check shared between API routes and client UI.
 * - Explicitly denies viewer/readonly/read_only/guest/member roles.
 * - Respects explicit deny:* / deny:<action> overrides before role allowlists.
 * - When `action` is omitted, returns true only for roles holding at least one mutating action.
 */
export function hasOrgPermission(
  role: string | null | undefined,
  permissions: string[] | null | undefined,
  action?: OrgAction
): boolean {
  const cleanRole = String(role || '').trim();
  const lower = cleanRole.toLowerCase();
  if (!cleanRole || READONLY_ORG_ROLES.has(lower)) {
    return false;
  }
  const perms = Array.isArray(permissions)
    ? new Set(permissions.map((p) => String(p || '').trim().toLowerCase()).filter(Boolean))
    : new Set<string>();

  if (perms.has('deny:*') || perms.has('!*')) {
    return false;
  }
  if (action && (perms.has(`deny:${action.toLowerCase()}`) || perms.has(`!${action.toLowerCase()}`))) {
    return false;
  }

  if (ORG_ADMIN_ROLES.has(cleanRole)) {
    return action === 'view_secrets' ? cleanRole !== 'manager' || perms.has('view_secrets') : true;
  }
  if (action) {
    if (perms.has(action.toLowerCase()) || perms.has('manage_org') || perms.has('*')) {
      return action === 'view_secrets'
        ? perms.has('view_secrets') || perms.has('manage_secrets') || perms.has('*')
        : true;
    }
    const allowed = ORG_ROLE_ACTIONS[cleanRole];
    return Boolean(allowed && allowed.has(action));
  }
  const allowed = ORG_ROLE_ACTIONS[cleanRole];
  return Boolean((allowed && allowed.size > 0) || perms.size > 0);
}

/**
 * Pure client-side helper evaluating whether the signed-in user can perform `action`
 * inside `organizationId` using the bootstrap organizations and organizationMembers arrays.
 */
export function canUserActInOrgClient(
  params: {
    userId: number | null | undefined;
    organizations: ReadonlyArray<{ id: number; ownerId: number }>;
    organizationMembers: ReadonlyArray<{
      organizationId: number;
      userId: number;
      role: string;
      permissions?: string[] | null;
    }>;
  },
  organizationId: number | null | undefined,
  action: OrgAction
): boolean {
  if (!params.userId || !organizationId) return false;
  const org = params.organizations.find((o) => o.id === organizationId);
  if (org && org.ownerId === params.userId) return true;
  const mem = params.organizationMembers.find(
    (m) => m.organizationId === organizationId && m.userId === params.userId
  );
  if (!mem) return false;
  return hasOrgPermission(mem.role, mem.permissions, action);
}
