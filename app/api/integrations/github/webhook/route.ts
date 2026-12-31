import { NextRequest, NextResponse } from 'next/server';
import { db, isDatabaseConfigured } from '@/src/db/index.ts';
import {
  fixVerifications,
  issueHistory,
  issues,
  issueVotes,
  notifications,
  resourceReleases,
  resources,
  serverResources,
  servers,
} from '@/src/db/schema.ts';
import {
  claimWebhookDeliveryOnce,
  readBoundedRawBody,
  resolveRequestId,
  SecurityError,
  securityErrorResponse,
  writeDurableAuditLog,
} from '@/src/lib/security/index.ts';
import {
  extractFixloopCodesFromText,
  normalizeGitHubSemVerTag,
  verifyGitHubWebhookSignature,
} from '@/src/lib/github.ts';
import { normalizeRepoSlug } from '@/src/lib/integration-utils.ts';
import { readCleanSecretEnv } from '@/src/lib/secrets.ts';
import { and, eq, inArray, sql } from 'drizzle-orm';

export const dynamic = 'force-dynamic';
const MAX_GITHUB_WEBHOOK_BYTES = 1_000_000;

export async function POST(req: NextRequest) {
  const requestId = resolveRequestId(req);
  const webhookSecret = readCleanSecretEnv('GITHUB_WEBHOOK_SECRET');
  if (!webhookSecret) {
    return NextResponse.json(
      { error: 'GITHUB_WEBHOOK_SECRET is not configured on the server.' },
      { status: 503 }
    );
  }

  let rawBody: string;
  try {
    rawBody = await readBoundedRawBody(req, MAX_GITHUB_WEBHOOK_BYTES, requestId);
  } catch (err) {
    if (err instanceof SecurityError) return securityErrorResponse(err, requestId);
    return NextResponse.json({ error: 'Unable to read request body.' }, { status: 400 });
  }

  const sigHeader = req.headers.get('x-hub-signature-256');
  if (!verifyGitHubWebhookSignature(rawBody, sigHeader, webhookSecret)) {
    return NextResponse.json(
      { error: 'Invalid or missing X-Hub-Signature-256 webhook signature.' },
      { status: 401 }
    );
  }

  if (!isDatabaseConfigured()) {
    return NextResponse.json(
      { error: 'Supabase PostgreSQL is not configured.' },
      { status: 503 }
    );
  }

  let payload: Record<string, unknown>;
  try {
    const parsed = JSON.parse(rawBody) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return NextResponse.json({ error: 'GitHub webhook payload must be a JSON object.' }, { status: 400 });
    }
    payload = parsed as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'Malformed GitHub webhook JSON body.' }, { status: 400 });
  }

  const event = String(req.headers.get('x-github-event') || 'unknown').trim().toLowerCase();
  const deliveryId = String(req.headers.get('x-github-delivery') || '').trim();

  if (event === 'ping') {
    return NextResponse.json({
      ok: true,
      event: 'ping',
      zen: typeof payload.zen === 'string' ? payload.zen : 'SIDEQUEST GitHub App webhook ready.',
      deliveryId,
    });
  }

  if (deliveryId) {
    const dedup = await claimWebhookDeliveryOnce('github', deliveryId, event);
    if (dedup.backend === 'error') {
      return NextResponse.json({ error: 'Webhook deduplication store unavailable.' }, { status: 503 });
    }
    if (dedup.duplicate) {
      return NextResponse.json({ ok: true, duplicate: true, event, deliveryId }, { status: 200 });
    }
  }

  if (event === 'installation' || event === 'installation_repositories') {
    const inst = (payload.installation || {}) as { id?: number; account?: { login?: string } };
    try {
      await writeDurableAuditLog({
        actorUserId: null,
        action: `GITHUB_APP_${event.toUpperCase()}`,
        targetType: 'github_installation',
        targetId: String(inst.id || 'unknown'),
        requestId,
        metadata: {
          action: payload.action || null,
          account: inst.account?.login || null,
          deliveryId,
        },
      });
    } catch (err) {
      if (err instanceof SecurityError) return securityErrorResponse(err, requestId);
      return NextResponse.json({ error: 'Failed to persist audit record.' }, { status: 503 });
    }
    return NextResponse.json({ ok: true, event, action: payload.action || null, deliveryId });
  }

  const repoObj = (payload.repository || {}) as { full_name?: string; html_url?: string };
  const repoSlug = normalizeRepoSlug(String(repoObj.full_name || ''));

  if (event === 'release' && payload.action === 'published' && repoSlug) {
    const rel = (payload.release || {}) as {
      tag_name?: string;
      name?: string;
      body?: string;
      prerelease?: boolean;
      html_url?: string;
    };
    const rawTag = String(rel.tag_name || '').trim();
    if (!rawTag) {
      return NextResponse.json({ ok: true, event, skipped: 'missing_tag' });
    }
    const tagVersion = normalizeGitHubSemVerTag(rawTag);
    const matchingResources = await db
      .select()
      .from(resources)
      .where(sql`lower(${resources.githubRepo}) = ${repoSlug.toLowerCase()}`);

    let syncedResources = 0;
    let resolvedIssuesCount = 0;
    let notifiedOwnersCount = 0;

    for (const resRow of matchingResources) {
      await db
        .update(resources)
        .set({
          currentVersion: tagVersion || resRow.currentVersion,
          updatedAt: new Date(),
        })
        .where(eq(resources.id, resRow.id));

      const existingRel = await db
        .select()
        .from(resourceReleases)
        .where(and(eq(resourceReleases.resourceId, resRow.id), eq(resourceReleases.githubTag, rawTag)))
        .limit(1);

      const notes = String(rel.body || rel.name || 'Published via GitHub Webhook').slice(0, 2000);
      let createdRelease = false;
      if (existingRel.length === 0) {
        const insertedRel = await db
          .insert(resourceReleases)
          .values({
            resourceId: resRow.id,
            version: tagVersion || rawTag,
            channel: rel.prerelease ? 'beta' : 'stable',
            releaseNotes: notes,
            githubTag: rawTag,
            publishedByUserId: resRow.developerId,
          })
          .onConflictDoNothing()
          .returning({ id: resourceReleases.id });
        createdRelease = insertedRel.length > 0;
      }

      const codes = extractFixloopCodesFromText(`${rel.name || ''}\n${notes}`);
      if (codes.length > 0) {
        const resIssues = await db.select().from(issues).where(eq(issues.resourceId, resRow.id));
        const openMatches = resIssues.filter(
          (iss) =>
            codes.includes(iss.referenceCode.toUpperCase()) &&
            !['Fix Released', 'Resolved', "Won't Fix", 'Duplicate'].includes(iss.status)
        );
        for (const iss of openMatches) {
          await db
            .update(issues)
            .set({ status: 'Fix Released', fixVerificationState: 'fix_released', updatedAt: new Date() })
            .where(eq(issues.id, iss.id));
          await db.insert(issueHistory).values({
            issueId: iss.id,
            actorUserId: resRow.developerId,
            actorLabel: 'GitHub Webhook',
            fromStatus: iss.status,
            toStatus: 'Fix Released',
            note: `Auto-closed via GitHub Release webhook ${rawTag} (${repoSlug}).`,
          });
          await db.insert(fixVerifications).values({
            issueId: iss.id,
            clusterId: iss.clusterId,
            verifierUserId: resRow.developerId,
            verifierRole: 'developer',
            serverId: iss.serverId,
            verificationType: 'fix_released',
            environment: `${resRow.name} v${tagVersion}`,
            notes: `Webhook release ${rawTag}`,
          });
          const watchers = await db
            .select({ userId: issueVotes.userId })
            .from(issueVotes)
            .where(and(eq(issueVotes.issueId, iss.id), eq(issueVotes.watchUpdates, true)));
          const fixNotifyIds = new Set<number>();
          if (iss.reporterUserId && iss.reporterUserId !== resRow.developerId) {
            fixNotifyIds.add(iss.reporterUserId);
          }
          for (const w of watchers) {
            if (w.userId !== resRow.developerId) fixNotifyIds.add(w.userId);
          }
          if (fixNotifyIds.size > 0) {
            await db.insert(notifications).values(
              Array.from(fixNotifyIds).map((uid) => ({
                userId: uid,
                type: 'issue_update',
                title: `${iss.referenceCode} Fix Released (${resRow.name} v${tagVersion})`,
                body: `Referenced in GitHub release ${rawTag}. Confirm whether this fixes your issue in FIXLOOP.`,
                linkPath: `/fixloop?issue=${iss.referenceCode}`,
              }))
            );
          }
          resolvedIssuesCount += 1;
        }
      }

      if (createdRelease) {
        const links = await db
          .select()
          .from(serverResources)
          .where(eq(serverResources.resourceId, resRow.id));
        const serverIds = Array.from(new Set(links.map((l) => l.serverId)));
        if (serverIds.length > 0) {
          const running = await db.select().from(servers).where(inArray(servers.id, serverIds));
          const ownerIds = Array.from(new Set(running.map((s) => s.ownerId)));
          for (const ownerId of ownerIds) {
            await db.insert(notifications).values({
              userId: ownerId,
              type: 'github_release',
              title: `New FiveM Release: ${resRow.name} v${tagVersion}`,
              body: `GitHub release ${rawTag} was published for ${repoSlug}.`,
              linkPath: '/servers',
            });
            notifiedOwnersCount += 1;
          }
        }
      }
      syncedResources += 1;
    }

    return NextResponse.json({
      ok: true,
      event: 'release',
      repo: repoSlug,
      tag: rawTag,
      syncedResources,
      resolvedIssuesCount,
      notifiedOwnersCount,
    });
  }

  if (event === 'issues' && repoSlug) {
    const ghIssue = (payload.issue || {}) as {
      html_url?: string;
      number?: number;
      state?: string;
      state_reason?: string | null;
      title?: string;
    };
    const htmlUrl = String(ghIssue.html_url || '').trim();
    const expectedRepoPrefix = `https://github.com/${repoSlug.toLowerCase()}/`;
    let updatedCount = 0;
    if (htmlUrl && htmlUrl.toLowerCase().startsWith(expectedRepoPrefix)) {
      const linked = await db
        .select()
        .from(issues)
        .where(sql`lower(${issues.githubIssueUrl}) = ${htmlUrl.toLowerCase()}`);
      const closedReason = String(ghIssue.state_reason || '').toLowerCase();
      for (const iss of linked) {
        const nextStatus =
          ghIssue.state === 'closed' &&
          !['Resolved', "Won't Fix", 'Duplicate', 'Fix Released'].includes(iss.status)
            ? closedReason === 'not_planned'
              ? "Won't Fix"
              : closedReason === 'duplicate'
                ? 'Duplicate'
                : 'Fix Released'
            : ghIssue.state === 'open' && iss.status === 'Fix Released'
            ? 'Investigating'
            : iss.status;
        if (nextStatus !== iss.status) {
          await db
            .update(issues)
            .set({ status: nextStatus, updatedAt: new Date() })
            .where(eq(issues.id, iss.id));
          await db.insert(issueHistory).values({
            issueId: iss.id,
            actorUserId: null,
            actorLabel: 'GitHub Webhook',
            fromStatus: iss.status,
            toStatus: nextStatus,
            note: `GitHub issue #${ghIssue.number || ''} ${String(payload.action || ghIssue.state || 'updated')}${closedReason ? ` (${closedReason})` : ''}. ${nextStatus === 'Fix Released' ? 'Pending reporter confirmation (User Verified).' : ''}`.trim(),
          });
          updatedCount += 1;
        }
      }
    }
    return NextResponse.json({
      ok: true,
      event: 'issues',
      action: payload.action || null,
      repo: repoSlug,
      updatedCount,
    });
  }

  return NextResponse.json({ ok: true, event, action: payload.action || null, deliveryId });
}
