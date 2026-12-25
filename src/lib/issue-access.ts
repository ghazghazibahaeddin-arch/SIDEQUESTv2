import type { PlatformUser } from '@/src/types/platform.ts';
import { SEMVER_VALID_RE } from './semver.ts';

export const SEMVER_OPTIONAL_REGEX = SEMVER_VALID_RE;

export interface IssueValidationResult {
  valid: boolean;
  fieldErrors: Partial<
    Record<'title' | 'description' | 'resourceVersion' | 'evidenceUrls' | 'publicPublishConsent', string>
  >;
}

export function validateIssueSubmission(input: {
  title: string;
  description: string;
  resourceVersion?: string;
  evidenceUrls?: string[];
  isPublic?: boolean;
  publicPublishConsent?: boolean;
}): IssueValidationResult {
  const fieldErrors: IssueValidationResult['fieldErrors'] = {};
  const title = (input.title || '').trim();
  const description = (input.description || '').trim();
  const version = (input.resourceVersion || '').trim();

  if (!title) {
    fieldErrors.title = 'Issue title is required (minimum 5 characters).';
  } else if (title.length < 5) {
    fieldErrors.title = 'Issue title must be at least 5 characters.';
  } else if (title.length > 140) {
    fieldErrors.title = 'Issue title must be 140 characters or fewer.';
  }

  if (!description) {
    fieldErrors.description = 'Description is required (minimum 15 characters).';
  } else if (description.length < 15) {
    fieldErrors.description = 'Description must be at least 15 characters so staff can reproduce the issue.';
  } else if (description.length > 3000) {
    fieldErrors.description = 'Description must be 3000 characters or fewer.';
  }

  if (version && !SEMVER_OPTIONAL_REGEX.test(version)) {
    fieldErrors.resourceVersion = 'Use semantic version format like 1.0.0 or v1.2.0 (or leave blank).';
  }

  if (input.isPublic === true && input.publicPublishConsent !== true) {
    fieldErrors.publicPublishConsent =
      'Public visibility requires explicit confirmation that no private IPs, secrets, or player PII are included.';
  }

  return {
    valid: Object.keys(fieldErrors).length === 0,
    fieldErrors,
  };
}

export interface IssueAccessScope {
  ownedServerIds: Set<number>;
  ownedResourceIds: Set<number>;
  managedAssetIds?: Set<number>;
  accessibleAssetIds?: Set<number>;
}

export function isGlobalModeratorOrAdmin(roles: string[] | undefined | null): boolean {
  if (!Array.isArray(roles)) return false;
  return roles.some((r) => r === 'SIDEQUEST Moderator' || r === 'SIDEQUEST Administrator');
}

/**
 * Strictly scopes private FIXLOOP issues so an unrelated signed-in user who simply holds
 * "Developer" or "Server Owner" cannot read or triage another server/resource's private reports.
 */
export function canUserAccessIssue(
  user: Pick<PlatformUser, 'id' | 'roles'> | null,
  issue: {
    isPublic: boolean;
    serverId: number | null;
    resourceId: number | null;
    assetProjectId?: number | null;
    reporterUserId: number | null;
    assignedStaffId: number | null;
    assignedDeveloperId: number | null;
  },
  scope: IssueAccessScope
): boolean {
  if (issue.isPublic) return true;
  if (!user) return false;
  if (isGlobalModeratorOrAdmin(user.roles)) return true;
  if (issue.reporterUserId === user.id) return true;
  if (issue.assignedStaffId === user.id || issue.assignedDeveloperId === user.id) return true;
  if (issue.serverId !== null && scope.ownedServerIds.has(issue.serverId)) return true;
  if (issue.resourceId !== null && scope.ownedResourceIds.has(issue.resourceId)) return true;
  if (
    issue.assetProjectId != null &&
    (scope.accessibleAssetIds?.has(issue.assetProjectId) || scope.managedAssetIds?.has(issue.assetProjectId))
  ) {
    return true;
  }
  return false;
}

export function canUserViewPrivateIssueComment(
  user: Pick<PlatformUser, 'id' | 'roles'> | null,
  comment: { visibility: string; authorUserId: number | null },
  issue: {
    serverId: number | null;
    resourceId: number | null;
    assetProjectId?: number | null;
    reporterUserId: number | null;
    assignedStaffId: number | null;
    assignedDeveloperId: number | null;
  },
  scope: IssueAccessScope
): boolean {
  if (comment.visibility === 'public') return true;
  if (!user) return false;
  if (comment.authorUserId === user.id) return true;
  if (isGlobalModeratorOrAdmin(user.roles)) return true;
  if (issue.assignedStaffId === user.id || issue.assignedDeveloperId === user.id) return true;
  if (issue.serverId !== null && scope.ownedServerIds.has(issue.serverId)) return true;
  if (issue.resourceId !== null && scope.ownedResourceIds.has(issue.resourceId)) return true;
  if (
    issue.assetProjectId != null &&
    (scope.accessibleAssetIds?.has(issue.assetProjectId) || scope.managedAssetIds?.has(issue.assetProjectId))
  ) {
    return true;
  }
  return false;
}

export function canUserTriageIssue(
  user: Pick<PlatformUser, 'id' | 'roles'> | null,
  issue: {
    isPublic: boolean;
    serverId: number | null;
    resourceId: number | null;
    assetProjectId?: number | null;
    reporterUserId: number | null;
    assignedStaffId: number | null;
    assignedDeveloperId: number | null;
  },
  scope: IssueAccessScope
): boolean {
  if (!user) return false;
  if (isGlobalModeratorOrAdmin(user.roles)) return true;
  if (issue.reporterUserId === user.id) return true;
  if (issue.assignedStaffId === user.id || issue.assignedDeveloperId === user.id) return true;
  if (issue.serverId !== null && scope.ownedServerIds.has(issue.serverId)) return true;
  if (issue.resourceId !== null && scope.ownedResourceIds.has(issue.resourceId)) return true;
  if (issue.assetProjectId != null && scope.managedAssetIds?.has(issue.assetProjectId)) return true;
  // Unlinked public community issues can be triaged by verified server staff/developers/3D artists
  if (
    issue.isPublic &&
    issue.serverId === null &&
    issue.resourceId === null &&
    (issue.assetProjectId === null || issue.assetProjectId === undefined)
  ) {
    return user.roles.some((r) =>
      [
        'Server Owner',
        'Server Administrator',
        'Server Staff',
        'Developer',
        'Developer Team Member',
        '3D Artist',
        'Asset Team Member',
      ].includes(r)
    );
  }
  return false;
}
