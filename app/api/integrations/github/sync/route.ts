import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/src/db/index.ts';
import {
  fixVerifications,
  integrations,
  issueHistory,
  issues,
  issueVotes,
  notifications,
  resources,
  resourceReleases,
  serverResources,
  servers,
} from '@/src/db/schema.ts';
import { verifyBearerUser, recordAuditLog, type DbUser } from '@/src/lib/auth.ts';
import { decryptSecret } from '@/src/lib/crypto-vault.ts';
import {
  buildGitHubApiHeaders,
  canMutateGithubRepo,
  extractFixloopCodesFromText,
  fetchGitHubAppInstallationsForUser,
  getGitHubAppConfig,
  isSemVerTag,
  mintGitHubAppInstallationToken,
  normalizeGitHubSemVerTag,
  type GitHubRepoPermissions,
  type GitHubRepoSummary,
} from '@/src/lib/github.ts';
import { dispatchDiscordAutomationWebhook } from '@/src/lib/integrations.ts';
import { normalizeRepoSlug } from '@/src/lib/integration-utils.ts';
import { canUserTriageIssue, type IssueAccessScope } from '@/src/lib/issue-access.ts';
import { checkEndpointRateLimit, extractClientIp, rateLimitHeaders } from '@/src/lib/rate-limit.ts';
import { canManageResourceRow, resolveUserAccessScope } from '@/src/lib/rbac.ts';
import { parseJsonBody, parsePositiveInt } from '@/src/lib/validation.ts';
import { and, eq, inArray } from 'drizzle-orm';

export const dynamic = 'force-dynamic';

async function canTriageGithubIssue(user: DbUser, issueRow: typeof issues.$inferSelect): Promise<boolean> {
  const accessScope = await resolveUserAccessScope(user.id);
  const scope: IssueAccessScope = {
    ownedServerIds: accessScope.ownedServerIds,
    ownedResourceIds: accessScope.ownedResourceIds,
  };
  return canUserTriageIssue(user, issueRow, scope);
}

export async function GET(req: NextRequest) {
  const user = await verifyBearerUser(req);
  if (!user) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  }
  const rlGet = await checkEndpointRateLimit({
    operation: 'github_sync_get',
    ip: extractClientIp(req),
    userId: user.id,
    maxRequests: 40,
    ipMaxRequests: 80,
    windowMs: 60_000,
    sensitivity: 'standard',
  });
  if (!rlGet.allowed) {
    return NextResponse.json({ error: 'Rate limit exceeded.' }, { status: 429, headers: rateLimitHeaders(rlGet) });
  }

  try {
    const [ghInt] = await db
      .select()
      .from(integrations)
      .where(and(eq(integrations.userId, user.id), eq(integrations.provider, 'GitHub OAuth')))
      .limit(1);

    if (!ghInt || ghInt.status !== 'connected' || !ghInt.accessToken) {
      return NextResponse.json(
        { error: 'Connect GitHub OAuth first to load your repositories.' },
        { status: 400 }
      );
    }

    let decryptedToken = '';
    try {
      decryptedToken = decryptSecret(ghInt.accessToken);
    } catch {
      return NextResponse.json(
        { error: 'Stored GitHub OAuth token could not be decrypted. Please reconnect GitHub OAuth.' },
        { status: 400 }
      );
    }
    const res = await fetch(
      'https://api.github.com/user/repos?sort=updated&per_page=30&affiliation=owner,collaborator,organization_member',
      { headers: buildGitHubApiHeaders(decryptedToken), signal: AbortSignal.timeout(8000) }
    );
    if (!res.ok) {
      const txt = await res.text();
      await db
        .update(integrations)
        .set({
          status: res.status === 401 ? 'expired' : 'error',
          lastError: `GitHub API ${res.status}: ${txt.slice(0, 120)}`,
        })
        .where(eq(integrations.id, ghInt.id));
      return NextResponse.json(
        { error: `GitHub API returned ${res.status}. Reconnect GitHub OAuth.` },
        { status: 400 }
      );
    }

    const rawRepos = (await res.json().catch(() => null)) as
      | {
          id: number;
          full_name: string;
          private: boolean;
          stargazers_count: number;
          open_issues_count: number;
          html_url: string;
          default_branch: string;
          permissions?: Partial<GitHubRepoPermissions>;
        }[]
      | null;
    if (!Array.isArray(rawRepos)) {
      return NextResponse.json(
        { error: 'GitHub API returned an unexpected response while listing repositories.' },
        { status: 502 }
      );
    }

    const appData = await fetchGitHubAppInstallationsForUser(decryptedToken);
    const appCfg = getGitHubAppConfig();
    const repoMap = new Map<string, GitHubRepoSummary>();

    for (const r of rawRepos) {
      const permissions: GitHubRepoPermissions = {
        admin: Boolean(r.permissions?.admin),
        maintain: Boolean(r.permissions?.maintain),
        push: Boolean(r.permissions?.push),
        pull: r.permissions?.pull !== false,
      };
      repoMap.set(r.full_name.toLowerCase(), {
        id: r.id,
        fullName: r.full_name,
        isPrivate: Boolean(r.private),
        stars: r.stargazers_count,
        openIssues: r.open_issues_count,
        htmlUrl: r.html_url,
        defaultBranch: r.default_branch,
        permissions,
        canWrite: canMutateGithubRepo(permissions),
        source: 'oauth',
        installationId: null,
      });
    }

    for (const appRepo of appData.repos) {
      const key = appRepo.fullName.toLowerCase();
      const existing = repoMap.get(key);
      repoMap.set(key, {
        ...appRepo,
        permissions: existing
          ? {
              admin: existing.permissions.admin || appRepo.permissions.admin,
              maintain: existing.permissions.maintain || appRepo.permissions.maintain,
              push: existing.permissions.push || appRepo.permissions.push,
              pull: existing.permissions.pull || appRepo.permissions.pull,
            }
          : appRepo.permissions,
        canWrite: Boolean(existing?.canWrite || appRepo.canWrite),
        source: 'github_app',
        installationId: appRepo.installationId,
      });
    }

    const repos = Array.from(repoMap.values());

    await db
      .update(integrations)
      .set({
        lastSyncAt: new Date(),
        lastError: null,
        config: {
          ...ghInt.config,
          repoCount: String(repos.length),
          githubAppInstallations: String(appData.installations.length),
        },
      })
      .where(eq(integrations.id, ghInt.id));

    return NextResponse.json({
      ok: true,
      username: ghInt.providerUsername,
      githubAppConfigured: appCfg.configured,
      githubAppSlug: appCfg.slug || null,
      githubApp: {
        configured: appCfg.configured,
        slug: appCfg.slug || null,
        installUrl: appCfg.slug
          ? `https://github.com/apps/${encodeURIComponent(appCfg.slug)}/installations/new`
          : null,
      },
      installations: appData.installations,
      repos,
    });
  } catch (err) {
    console.error('GitHub repos GET error:', err);
    return NextResponse.json({ error: 'Failed to list GitHub repositories' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const user = await verifyBearerUser(req);
  if (!user) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  }
  const rlPost = await checkEndpointRateLimit({
    operation: 'github_sync_post',
    ip: extractClientIp(req),
    userId: user.id,
    maxRequests: 25,
    ipMaxRequests: 50,
    windowMs: 60_000,
    sensitivity: 'standard',
  });
  if (!rlPost.allowed) {
    return NextResponse.json({ error: 'Rate limit exceeded.' }, { status: 429, headers: rateLimitHeaders(rlPost) });
  }

  try {
    const body = await parseJsonBody(req);
    if (!body) {
      return NextResponse.json({ error: 'Invalid JSON payload' }, { status: 400 });
    }
    const action = String(body.action || 'sync_repo');

    const [ghInt] = await db
      .select()
      .from(integrations)
      .where(and(eq(integrations.userId, user.id), eq(integrations.provider, 'GitHub OAuth')))
      .limit(1);

    let userToken: string | null = null;
    if (ghInt?.accessToken && ghInt.status === 'connected') {
      try {
        userToken = decryptSecret(ghInt.accessToken);
      } catch {
        return NextResponse.json(
          { error: 'Stored GitHub OAuth token could not be decrypted. Please reconnect GitHub OAuth.' },
          { status: 400 }
        );
      }
    }
    const headers = buildGitHubApiHeaders(userToken);

    // 1. Link & verify an existing GitHub Issue URL onto a FIXLOOP issue
    if (action === 'link_issue') {
      const issueId = parsePositiveInt(body.issueId);
      const githubIssueUrl = String(body.githubIssueUrl || '').trim();
      if (!issueId) {
        return NextResponse.json({ error: 'Valid issueId is required.' }, { status: 400 });
      }
      const match = githubIssueUrl.match(
        /^https:\/\/github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)\/issues\/(\d+)(?:[/?#]|$)/i
      );
      if (!match) {
        return NextResponse.json(
          { error: 'Enter a valid GitHub issue URL (https://github.com/owner/repo/issues/123).' },
          { status: 400 }
        );
      }

      const [issueRow] = await db.select().from(issues).where(eq(issues.id, issueId)).limit(1);
      if (!issueRow) {
        return NextResponse.json({ error: 'FIXLOOP issue not found' }, { status: 404 });
      }
      if (!(await canTriageGithubIssue(user, issueRow))) {
        return NextResponse.json(
          { error: 'Unauthorized: only developers, staff, server owners, or the reporter can link GitHub issues.' },
          { status: 403 }
        );
      }

      const rawSlug = match[1];
      const issueNum = match[2];
      const repoSlug = normalizeRepoSlug(rawSlug);
      if (!repoSlug) {
        return NextResponse.json(
          { error: 'Enter a valid GitHub issue URL (https://github.com/owner/repo/issues/123).' },
          { status: 400 }
        );
      }
      const ghRes = await fetch(`https://api.github.com/repos/${repoSlug}/issues/${issueNum}`, {
        headers,
        signal: AbortSignal.timeout(8000),
      });
      const ghJson = (await ghRes.json().catch(() => ({}))) as Record<string, unknown>;
      if (!ghRes.ok || !ghJson.html_url) {
        return NextResponse.json(
          {
            error: String(
              ghJson.message || `Could not verify GitHub issue #${issueNum} in ${repoSlug} (HTTP ${ghRes.status}).`
            ),
          },
          { status: ghRes.status === 404 ? 404 : 400 }
        );
      }

      const nextStatus =
        ghJson.state === 'closed' && !['Resolved', "Won't Fix", 'Duplicate', 'Fix Released'].includes(issueRow.status)
          ? 'Fix Released'
          : issueRow.status;

      const canonicalUrl = String(ghJson.html_url);
      const [updatedIssue] = await db
        .update(issues)
        .set({
          githubIssueUrl: canonicalUrl,
          status: nextStatus,
          updatedAt: new Date(),
        })
        .where(eq(issues.id, issueId))
        .returning();

      await db.insert(issueHistory).values({
        issueId,
        actorUserId: user.id,
        actorLabel: user.displayName,
        fromStatus: issueRow.status,
        toStatus: updatedIssue.status,
        note: `Linked & verified GitHub Issue #${issueNum} in ${repoSlug} (${String(ghJson.state || 'open')}).`,
      });

      await recordAuditLog({
        actorUserId: user.id,
        action: 'GITHUB_ISSUE_LINKED',
        targetType: 'issue',
        targetId: issueRow.referenceCode,
        metadata: { repo: repoSlug, githubIssueUrl: canonicalUrl, state: ghJson.state },
      });

      return NextResponse.json({
        ok: true,
        issue: updatedIssue,
        githubState: ghJson.state,
        githubTitle: ghJson.title,
      });
    }

    // 2. Escalate a FIXLOOP issue into a new GitHub Issue
    if (action === 'create_issue') {
      const issueId = parsePositiveInt(body.issueId);
      const repoSlug = normalizeRepoSlug(String(body.githubRepo || ''));
      if (!issueId || !repoSlug) {
        return NextResponse.json(
          { error: 'Valid issueId and GitHub repository (owner/repo) are required.' },
          { status: 400 }
        );
      }
      if (!userToken) {
        return NextResponse.json(
          { error: 'Connect GitHub OAuth first so SIDEQUEST can authorize issue creation on your repository.' },
          { status: 400 }
        );
      }

      const [issueRow] = await db.select().from(issues).where(eq(issues.id, issueId)).limit(1);
      if (!issueRow) {
        return NextResponse.json({ error: 'FIXLOOP issue not found' }, { status: 404 });
      }
      if (!(await canTriageGithubIssue(user, issueRow))) {
        return NextResponse.json(
          { error: 'Unauthorized: only developers, staff, server owners, or the reporter can escalate to GitHub.' },
          { status: 403 }
        );
      }

      const ghTitle = `[${issueRow.referenceCode}] ${issueRow.title}`.slice(0, 240);
      const ghBody = [
        `Escalated from **SIDEQUEST NETWORK FIXLOOP** (${issueRow.referenceCode})`,
        '',
        `- **Priority:** ${issueRow.priority}`,
        `- **Category:** ${issueRow.category}`,
        `- **Resource:** ${issueRow.resourceName || 'N/A'} ${issueRow.resourceVersion ? `v${issueRow.resourceVersion}` : ''}`,
        `- **Framework / Artifact:** ${issueRow.framework || 'N/A'} / ${issueRow.fivemArtifact || 'N/A'}`,
        '',
        '### Description',
        issueRow.description,
        issueRow.reproductionSteps ? `\n### Reproduction Steps\n${issueRow.reproductionSteps}` : '',
        issueRow.errorSignature ? `\n### Error Signature\n\`\`\`\n${issueRow.errorSignature}\n\`\`\`` : '',
      ]
        .filter(Boolean)
        .join('\n');

      const createRes = await fetch(`https://api.github.com/repos/${repoSlug}/issues`, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(8000),
        body: JSON.stringify({
          title: ghTitle,
          body: ghBody,
          labels: ['sidequest-fixloop', issueRow.priority].filter(Boolean),
        }),
      });

      const createJson = (await createRes.json().catch(() => ({}))) as Record<string, unknown>;
      if (!createRes.ok || !createJson.html_url) {
        return NextResponse.json(
          { error: String(createJson.message || `GitHub issue creation failed (${createRes.status})`) },
          { status: createRes.status === 403 ? 403 : 400 }
        );
      }

      const [updatedIssue] = await db
        .update(issues)
        .set({
          githubIssueUrl: String(createJson.html_url),
          status: issueRow.status === 'New' ? 'Assigned to Developer' : issueRow.status,
          updatedAt: new Date(),
        })
        .where(eq(issues.id, issueId))
        .returning();

      await db.insert(issueHistory).values({
        issueId,
        actorUserId: user.id,
        actorLabel: user.displayName,
        fromStatus: issueRow.status,
        toStatus: updatedIssue.status,
        note: `Escalated to GitHub Issue #${createJson.number} in ${repoSlug}`,
      });

      await recordAuditLog({
        actorUserId: user.id,
        action: 'GITHUB_ISSUE_ESCALATED',
        targetType: 'issue',
        targetId: issueRow.referenceCode,
        metadata: { repo: repoSlug, githubIssueUrl: createJson.html_url, number: createJson.number },
      });

      await dispatchDiscordAutomationWebhook({
        userId: user.id,
        serverId: issueRow.serverId,
        eventKey: 'fixloop_critical',
        title: `Escalated ${issueRow.referenceCode} → GitHub #${createJson.number}`,
        description: `${issueRow.title}\nGitHub: ${createJson.html_url}`,
        url: String(createJson.html_url),
        color: 2469867,
      });

      return NextResponse.json({
        ok: true,
        issue: updatedIssue,
        githubIssue: {
          number: createJson.number,
          state: createJson.state,
          htmlUrl: createJson.html_url,
        },
      });
    }

    // 3. Live Sync of an already-linked GitHub Issue URL
    if (action === 'sync_issue_status') {
      const issueId = parsePositiveInt(body.issueId);
      if (!issueId) {
        return NextResponse.json({ error: 'Valid issueId required' }, { status: 400 });
      }
      const [issueRow] = await db.select().from(issues).where(eq(issues.id, issueId)).limit(1);
      if (!issueRow || !issueRow.githubIssueUrl) {
        return NextResponse.json({ error: 'No linked GitHub issue URL found on this report.' }, { status: 400 });
      }
      if (!(await canTriageGithubIssue(user, issueRow))) {
        return NextResponse.json(
          { error: 'Unauthorized to sync GitHub status for this issue.' },
          { status: 403 }
        );
      }
      const match = issueRow.githubIssueUrl.match(
        /^https:\/\/github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)\/issues\/(\d+)(?:[/?#]|$)/i
      );
      if (!match) {
        return NextResponse.json({ error: 'Linked URL is not a standard GitHub issue URL.' }, { status: 400 });
      }
      const rawSlug = match[1];
      const issueNum = match[2];
      const repoSlug = normalizeRepoSlug(rawSlug);
      if (!repoSlug) {
        return NextResponse.json({ error: 'Linked URL is not a standard GitHub issue URL.' }, { status: 400 });
      }
      const ghRes = await fetch(`https://api.github.com/repos/${repoSlug}/issues/${issueNum}`, {
        headers,
        signal: AbortSignal.timeout(8000),
      });
      const ghJson = (await ghRes.json().catch(() => ({}))) as Record<string, unknown>;
      if (!ghRes.ok) {
        return NextResponse.json(
          { error: String(ghJson.message || `GitHub returned ${ghRes.status}`) },
          { status: ghRes.status === 403 ? 403 : 400 }
        );
      }

      const nextStatus =
        ghJson.state === 'closed' && !['Resolved', "Won't Fix", 'Duplicate', 'Fix Released'].includes(issueRow.status)
          ? 'Fix Released'
          : issueRow.status;

      const [updatedIssue] = await db
        .update(issues)
        .set({ status: nextStatus, updatedAt: new Date() })
        .where(eq(issues.id, issueId))
        .returning();

      if (nextStatus !== issueRow.status) {
        await db.insert(issueHistory).values({
          issueId,
          actorUserId: user.id,
          actorLabel: 'GitHub Sync',
          fromStatus: issueRow.status,
          toStatus: nextStatus,
          note: `GitHub issue #${issueNum} is ${ghJson.state} — synced status to ${nextStatus}.`,
        });
      }

      return NextResponse.json({
        ok: true,
        issue: updatedIssue,
        githubState: ghJson.state,
        githubTitle: ghJson.title,
        githubUpdatedAt: ghJson.updated_at,
      });
    }

    // 4. Bind repository to a SIDEQUEST Resource + sync Releases, SemVer Tags, Issues, FIXLOOP fixes & server alerts
    const resourceId =
      body.resourceId !== undefined && body.resourceId !== null && String(body.resourceId).trim() !== ''
        ? parsePositiveInt(body.resourceId)
        : null;
    if (
      body.resourceId !== undefined &&
      body.resourceId !== null &&
      String(body.resourceId).trim() !== '' &&
      !resourceId
    ) {
      return NextResponse.json({ error: 'Valid resourceId required' }, { status: 400 });
    }
    const repoSlug = normalizeRepoSlug(String(body.githubRepo || ''));

    if (!repoSlug) {
      return NextResponse.json(
        { error: 'Enter a valid GitHub repository (owner/repo or https://github.com/owner/repo).' },
        { status: 400 }
      );
    }

    if (!userToken) {
      return NextResponse.json(
        { error: 'Connect GitHub OAuth before binding or syncing a repository.' },
        { status: 401 }
      );
    }

    if (resourceId) {
      const [resCheck] = await db.select().from(resources).where(eq(resources.id, resourceId)).limit(1);
      if (!resCheck) {
        return NextResponse.json({ error: 'Resource not found' }, { status: 404 });
      }
      if (!(await canManageResourceRow(user.id, resCheck))) {
        return NextResponse.json(
          { error: 'Only the resource developer or organization team can bind a GitHub repository.' },
          { status: 403 }
        );
      }
    }

    // Check GitHub App installation coverage first (scoped org access) alongside OAuth user repo permissions
    let effectiveToken = userToken;
    let verifiedViaApp = false;
    const appData = await fetchGitHubAppInstallationsForUser(userToken);
    const appMatchedRepo = appData.repos.find(
      (r) => r.fullName.toLowerCase() === repoSlug.toLowerCase()
    );
    if (appMatchedRepo?.installationId && appMatchedRepo.canWrite) {
      const minted = await mintGitHubAppInstallationToken(appMatchedRepo.installationId);
      if (minted.token) {
        effectiveToken = minted.token;
        verifiedViaApp = true;
      }
    }
    const effectiveHeaders = buildGitHubApiHeaders(effectiveToken);

    const repoRes = await fetch(`https://api.github.com/repos/${repoSlug}`, {
      headers: effectiveHeaders,
      signal: AbortSignal.timeout(8000),
    });
    const repoJson = (await repoRes.json().catch(() => ({}))) as {
      full_name?: string;
      description?: string;
      stargazers_count?: number;
      open_issues_count?: number;
      default_branch?: string;
      html_url?: string;
      message?: string;
      permissions?: Partial<GitHubRepoPermissions>;
    };

    if (!repoRes.ok) {
      if (!verifiedViaApp && repoRes.status === 401 && ghInt) {
        await db
          .update(integrations)
          .set({ status: 'expired', lastError: 'GitHub OAuth token rejected (HTTP 401)' })
          .where(eq(integrations.id, ghInt.id));
      }
      return NextResponse.json(
        {
          error:
            repoJson.message ||
            `GitHub returned ${repoRes.status} for ${repoSlug}. Ensure you have access or authorize the GitHub App.`,
        },
        { status: repoRes.status === 404 ? 404 : repoRes.status === 403 ? 403 : 400 }
      );
    }

    // Enforce write/maintainer permission (block read-only public forks / unowned repos)
    const hasOAuthWrite = canMutateGithubRepo(repoJson.permissions);
    if (!verifiedViaApp && !hasOAuthWrite) {
      return NextResponse.json(
        {
          error: `Unauthorized repository access: your GitHub account has read-only permission on ${repoSlug}. Write (push/maintain/admin) access or a verified GitHub App installation is required to link or release.`,
        },
        { status: 403 }
      );
    }

    const [releasesRes, tagsRes, issuesRes] = await Promise.all([
      fetch(`https://api.github.com/repos/${repoSlug}/releases?per_page=5`, { headers: effectiveHeaders, signal: AbortSignal.timeout(8000) }),
      fetch(`https://api.github.com/repos/${repoSlug}/tags?per_page=10`, { headers: effectiveHeaders, signal: AbortSignal.timeout(8000) }),
      fetch(`https://api.github.com/repos/${repoSlug}/issues?state=open&per_page=8`, { headers: effectiveHeaders, signal: AbortSignal.timeout(8000) }),
    ]);

    const partialFailures: { endpoint: string; status: number }[] = [];
    if (!releasesRes.ok) partialFailures.push({ endpoint: 'releases', status: releasesRes.status });
    if (!tagsRes.ok) partialFailures.push({ endpoint: 'tags', status: tagsRes.status });
    if (!issuesRes.ok) partialFailures.push({ endpoint: 'issues', status: issuesRes.status });

    const releasesRaw = releasesRes.ok ? await releasesRes.json().catch(() => []) : [];
    const tagsRaw = tagsRes.ok ? await tagsRes.json().catch(() => []) : [];
    const openIssuesRaw = issuesRes.ok ? await issuesRes.json().catch(() => []) : [];

    const releasesList = Array.isArray(releasesRaw) ? releasesRaw : [];
    const latestRelease = releasesList[0] || null;
    const tags = (Array.isArray(tagsRaw) ? tagsRaw : []).map((t: { name?: string }) => {
      const rawTag = String(t.name || '');
      return {
        name: rawTag,
        semver: normalizeGitHubSemVerTag(rawTag),
        isSemVer: isSemVerTag(rawTag),
      };
    });

    const openIssues = Array.isArray(openIssuesRaw)
      ? openIssuesRaw
          .filter((i: { pull_request?: unknown }) => !i.pull_request)
          .slice(0, 8)
          .map((i: { number: number; title: string; html_url: string; state: string }) => ({
            number: i.number,
            title: i.title,
            url: i.html_url,
            state: i.state,
          }))
      : [];

    let updatedResource = null;
    let importedRelease = null;
    const fixedIssueCodes: string[] = [];
    let notifiedServerOwners = 0;

    if (resourceId) {
      const [resRow] = await db.select().from(resources).where(eq(resources.id, resourceId)).limit(1);
      if (resRow) {
        const latestTag = latestRelease?.tag_name
          ? String(latestRelease.tag_name)
          : tags[0]?.name || null;
        const tagVersion = latestTag ? normalizeGitHubSemVerTag(latestTag) : resRow.currentVersion;

        const [updated] = await db
          .update(resources)
          .set({
            githubRepo: repoSlug,
            githubLinked: true,
            currentVersion: tagVersion || resRow.currentVersion,
            documentationUrl: resRow.documentationUrl || String(repoJson.html_url || ''),
            updatedAt: new Date(),
          })
          .where(eq(resources.id, resourceId))
          .returning();
        updatedResource = updated;

        if (latestRelease?.tag_name) {
          const existingRel = await db
            .select()
            .from(resourceReleases)
            .where(
              and(
                eq(resourceReleases.resourceId, resourceId),
                eq(resourceReleases.githubTag, String(latestRelease.tag_name))
              )
            )
            .limit(1);

          const releaseNotesText = String(
            latestRelease.body || latestRelease.name || 'Synced from GitHub Release'
          ).slice(0, 2000);

          if (existingRel.length === 0) {
            const [relRow] = await db
              .insert(resourceReleases)
              .values({
                resourceId,
                version: tagVersion || String(latestRelease.tag_name),
                channel: latestRelease.prerelease ? 'beta' : 'stable',
                releaseNotes: releaseNotesText,
                githubTag: String(latestRelease.tag_name),
                publishedByUserId: user.id,
              })
              .returning();
            importedRelease = relRow;

            await dispatchDiscordAutomationWebhook({
              userId: user.id,
              eventKey: 'github_release_synced',
              title: `${updated.name} ${latestRelease.tag_name} synced from GitHub`,
              description: relRow.releaseNotes.slice(0, 300),
              url: String(latestRelease.html_url || repoJson.html_url || ''),
              color: 1094469,
            });
          }

          // Cross-link SQ-... codes in GitHub Release notes + explicit resolvedIssueIds into FIXLOOP
          const parsedCodes = extractFixloopCodesFromText(
            `${latestRelease.name || ''}\n${releaseNotesText}`
          );
          const explicitIssueIds = Array.isArray(body.resolvedIssueIds)
            ? body.resolvedIssueIds
                .map((id: unknown) => parsePositiveInt(id))
                .filter((id: number | null): id is number => id !== null)
            : [];

          if (parsedCodes.length > 0 || explicitIssueIds.length > 0) {
            const candidateIssues = await db
              .select()
              .from(issues)
              .where(eq(issues.resourceId, resourceId));
            const openForFix = candidateIssues.filter(
              (iss) =>
                !['Fix Released', 'Resolved', "Won't Fix", 'Duplicate'].includes(iss.status) &&
                (parsedCodes.includes(iss.referenceCode.toUpperCase()) || explicitIssueIds.includes(iss.id))
            );
            for (const iss of openForFix) {
              await db
                .update(issues)
                .set({
                  status: 'Fix Released',
                  fixVerificationState: 'fix_released',
                  updatedAt: new Date(),
                })
                .where(eq(issues.id, iss.id));

              await db.insert(issueHistory).values({
                issueId: iss.id,
                actorUserId: user.id,
                actorLabel: 'GitHub Release Sync',
                fromStatus: iss.status,
                toStatus: 'Fix Released',
                note: `Referenced in GitHub release ${latestRelease.tag_name} (${repoSlug}).`,
              });

              await db.insert(fixVerifications).values({
                issueId: iss.id,
                clusterId: iss.clusterId,
                verifierUserId: user.id,
                verifierRole: 'developer',
                serverId: iss.serverId,
                verificationType: 'fix_released',
                environment: `${updated.name} v${tagVersion}`,
                notes: `Auto-linked via GitHub Release ${latestRelease.tag_name}`,
              });

              const watchers = await db
                .select({ userId: issueVotes.userId })
                .from(issueVotes)
                .where(and(eq(issueVotes.issueId, iss.id), eq(issueVotes.watchUpdates, true)));
              const fixNotifyIds = new Set<number>();
              if (iss.reporterUserId && iss.reporterUserId !== user.id) {
                fixNotifyIds.add(iss.reporterUserId);
              }
              for (const w of watchers) {
                if (w.userId !== user.id) fixNotifyIds.add(w.userId);
              }
              if (fixNotifyIds.size > 0) {
                await db.insert(notifications).values(
                  Array.from(fixNotifyIds).map((uid) => ({
                    userId: uid,
                    type: 'issue_update',
                    title: `${iss.referenceCode} Fix Released (${updated.name} v${tagVersion})`,
                    body: `Referenced in GitHub release ${latestRelease.tag_name}. Confirm whether this fixes your issue in FIXLOOP.`,
                    linkPath: `/fixloop?issue=${iss.referenceCode}`,
                  }))
                );
              }

              fixedIssueCodes.push(iss.referenceCode);
            }
          }

          // Notify owners of FiveM servers running this resource when a new release is imported
          if (importedRelease) {
            const srvLinks = await db
              .select()
              .from(serverResources)
              .where(eq(serverResources.resourceId, resourceId));
            const serverIds = Array.from(new Set(srvLinks.map((sr) => sr.serverId)));
            if (serverIds.length > 0) {
              const runningServers = await db
                .select()
                .from(servers)
                .where(inArray(servers.id, serverIds));
              const ownerIds = Array.from(
                new Set(runningServers.map((s) => s.ownerId).filter((id) => id !== user.id))
              );
              for (const ownerId of ownerIds) {
                await db.insert(notifications).values({
                  userId: ownerId,
                  type: 'github_release',
                  title: `New FiveM Release: ${updated.name} v${tagVersion}`,
                  body: `GitHub release ${latestRelease.tag_name} was synced from ${repoSlug}.${
                    fixedIssueCodes.length > 0 ? ` Fixes: ${fixedIssueCodes.join(', ')}.` : ''
                  }`,
                  linkPath: '/servers',
                });
                notifiedServerOwners += 1;
              }
            }
          }
        }
      }
    }

    await recordAuditLog({
      actorUserId: user.id,
      action: 'GITHUB_REPO_SYNCED',
      targetType: 'resource',
      targetId: String(resourceId || repoSlug),
      metadata: {
        repo: repoSlug,
        stars: repoJson.stargazers_count,
        latestTag: latestRelease?.tag_name || null,
        verifiedViaApp,
        fixedIssueCodes,
        partialFailures,
      },
    });

    return NextResponse.json({
      ok: true,
      authSource: verifiedViaApp ? 'github_app' : 'oauth',
      repo: {
        fullName: repoJson.full_name,
        description: repoJson.description,
        stars: repoJson.stargazers_count,
        openIssuesCount: repoJson.open_issues_count,
        defaultBranch: repoJson.default_branch,
        htmlUrl: repoJson.html_url,
        canWrite: verifiedViaApp || hasOAuthWrite,
      },
      latestRelease: latestRelease
        ? {
            tagName: latestRelease.tag_name,
            name: latestRelease.name,
            publishedAt: latestRelease.published_at,
            htmlUrl: latestRelease.html_url,
          }
        : null,
      tags,
      openIssues,
      resource: updatedResource,
      importedRelease,
      fixedIssueCodes,
      notifiedServerOwners,
      partialFailures,
      partialSync: partialFailures.length > 0,
    });
  } catch (err) {
    console.error('GitHub sync POST error:', err);
    return NextResponse.json({ error: 'Failed to sync GitHub repository' }, { status: 500 });
  }
}
