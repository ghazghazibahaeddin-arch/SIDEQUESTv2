import { NextRequest, NextResponse } from 'next/server';
import crypto from 'node:crypto';
import { classifyDatabaseSetupError, db, isDatabaseConfigured } from '@/src/db/index.ts';
import {
  campaigns,
  campaignSubmissions,
  assetProjects,
  assetCollaborators,
  assetReviews,
  resourceAssetLinks,
  issues,
  blenderAssetVersions,
  integrations,
  credentials,
  managedClients,
  managedHostingPlans,
  managedOperations,
  notifications,
  moderationReports,
  organizations,
  organizationMembers,
  communities,
  communityMembers,
  servers,
  resources,
  users,
  foundingMembers,
  obsCreatorAlerts,
  obsStreamSessions,
} from '@/src/db/schema.ts';
import { verifyBearerUser, recordAuditLog, emitPlatformEvent } from '@/src/lib/auth.ts';
import { revokeOAuthProviderToken } from '@/src/lib/oauth.ts';
import { logRouteError } from '@/src/lib/safe-log.ts';
import { isGlobalModeratorOrAdmin } from '@/src/lib/issue-access.ts';
import {
  ALLOWED_MANAGED_OPERATIONS,
  buildManagedWebhookSignature,
  deriveManagedAgentSecret,
  isClientPortalAllowedOperation,
  normalizeManagedOperation,
  sanitizeHostingCapabilities,
} from '@/src/lib/managed-agent.ts';
import {
  canAccessManagedClientPortal,
  canEditAssetMetadata,
  canManageAssetRow,
  canManageClientRow,
  canManageServerRow,
  canUserActInOrg,
  isPlatformAdmin,
  resolveUserAccessScope,
} from '@/src/lib/rbac.ts';
import { resolveWorkspaceEntitlement } from '@/src/lib/billing/entitlements.ts';
import { enforceQuotaGate } from '@/src/lib/billing/quota-store.ts';
import { SecretConfigurationError } from '@/src/lib/secrets.ts';
import {
  isSafeExternalWebhookUrl,
  parseJsonBody,
  parsePositiveInt,
  resolveAndVerifyExternalUrl,
  safePinnedFetch,
  sanitizeHttpUrl,
} from '@/src/lib/validation.ts';
import { and, desc, eq, sql } from 'drizzle-orm';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(
      { error: 'Supabase PostgreSQL setup is pending.', setupRequired: true },
      { status: 503 }
    );
  }
  const user = await verifyBearerUser(req);
  if (!user) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  }

  try {
    const body = await parseJsonBody<Record<string, any>>(req);
    if (!body) {
      return NextResponse.json({ error: 'Invalid JSON request body' }, { status: 400 });
    }
    const action = String(body.action || '');

    // Creator Hub: Campaign Builder
    if (action === 'create_campaign') {
      const title = String(body.title || '').trim();
      const description = String(body.description || '').trim();
      if (!title || !description) {
        return NextResponse.json({ error: 'Title and description required' }, { status: 400 });
      }
      const endDate = body.endDate ? new Date(body.endDate) : new Date(Date.now() + 7 * 86400000);
      if (Number.isNaN(endDate.getTime())) {
        return NextResponse.json({ error: 'Invalid campaign endDate' }, { status: 400 });
      }
      const slug = `${title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 32)}-${Date.now().toString().slice(-4)}`;
      const campQuota = await enforceQuotaGate({
        workspaceType: 'personal',
        workspaceId: user.id,
        actorUserId: user.id,
        metric: 'campaigns',
        delta: 1,
        operationId: `campaign_create:${user.id}:${slug}`,
        reason: `Create campaign "${title.slice(0, 60)}"`,
        notifyUserId: user.id,
        metadata: { slug },
      });
      if (!campQuota.allowed) {
        return NextResponse.json(campQuota.body, { status: campQuota.status });
      }
      const [campaign] = await db
        .insert(campaigns)
        .values({
          creatorId: user.id,
          title: title.slice(0, 120),
          slug,
          description: description.slice(0, 2000),
          rules: String(body.rules || '').slice(0, 2000),
          endDate,
          participationRequirements: String(body.participationRequirements || 'Open to all players').slice(0, 500),
          submissionRequirements: String(body.submissionRequirements || 'Evidence URL + notes').slice(0, 500),
          status: 'active',
        })
        .returning();
      return NextResponse.json({ campaign }, { status: 201 });
    }

    if (action === 'submit_campaign_entry') {
      const campaignId = parsePositiveInt(body.campaignId);
      const evidenceUrl = sanitizeHttpUrl(body.evidenceUrl, 500);
      if (!campaignId || !evidenceUrl) {
        return NextResponse.json({ error: 'Valid campaignId and http(s) evidenceUrl required' }, { status: 400 });
      }
      const rawScore = body.score !== undefined ? Number(body.score) : 100;
      if (!Number.isFinite(rawScore) || rawScore < 0) {
        return NextResponse.json({ error: 'Campaign entry score must be a finite non-negative number' }, { status: 400 });
      }
      const [camp] = await db.select().from(campaigns).where(eq(campaigns.id, campaignId)).limit(1);
      if (!camp) {
        return NextResponse.json({ error: 'Campaign not found' }, { status: 404 });
      }
      if (camp.status !== 'active') {
        return NextResponse.json({ error: 'This campaign is not accepting new submissions.' }, { status: 400 });
      }
      if (camp.endDate && new Date(camp.endDate).getTime() < Date.now()) {
        return NextResponse.json({ error: 'This campaign has ended and is no longer accepting submissions.' }, { status: 400 });
      }
      const priorByUser = await db
        .select({ id: campaignSubmissions.id })
        .from(campaignSubmissions)
        .where(
          and(
            eq(campaignSubmissions.campaignId, campaignId),
            eq(campaignSubmissions.participantUserId, user.id)
          )
        )
        .limit(1);
      const isFirstJoin = priorByUser.length === 0;

      const [sub] = await db
        .insert(campaignSubmissions)
        .values({
          campaignId,
          participantUserId: user.id,
          participantName: user.displayName,
          evidenceUrl,
          notes: String(body.notes || '').slice(0, 1000),
          score: Math.min(1_000_000, Math.trunc(rawScore)),
          status: 'pending',
        })
        .returning();

      await db.insert(obsCreatorAlerts).values({
        creatorUserId: camp.creatorId,
        eventType: isFirstJoin ? 'campaign_join' : 'campaign_submission',
        actorName: user.displayName,
        title: isFirstJoin ? 'New Campaign Participant' : 'New Campaign Submission',
        message: `${user.displayName} submitted an entry (${sub.score} pts) to ${camp.title}.`,
        metadata: { campaignId: camp.id, submissionId: sub.id, score: sub.score },
      });

      const [liveSess] = await db
        .select({ id: obsStreamSessions.id })
        .from(obsStreamSessions)
        .where(and(eq(obsStreamSessions.userId, camp.creatorId), eq(obsStreamSessions.status, 'live')))
        .orderBy(desc(obsStreamSessions.startedAt))
        .limit(1);
      if (liveSess) {
        await db
          .update(obsStreamSessions)
          .set({
            submissionsDuringStream: sql`${obsStreamSessions.submissionsDuringStream} + 1`,
            campaignJoinsDuringStream: isFirstJoin
              ? sql`${obsStreamSessions.campaignJoinsDuringStream} + 1`
              : obsStreamSessions.campaignJoinsDuringStream,
            updatedAt: new Date(),
          })
          .where(eq(obsStreamSessions.id, liveSess.id));
      }

      if (camp.creatorId !== user.id) {
        await db.insert(notifications).values({
          userId: camp.creatorId,
          type: 'campaign_submission',
          title: isFirstJoin ? `New join on ${camp.title}` : `New submission on ${camp.title}`,
          body: `${user.displayName} submitted an entry (${sub.score} pts).`,
          linkPath: `/campaigns/${camp.slug}`,
        });
      }

      return NextResponse.json({ submission: sub }, { status: 201 });
    }

    if (action === 'update_campaign_status') {
      const campaignId = parsePositiveInt(body.campaignId);
      const nextStatus = ['active', 'closed'].includes(String(body.status)) ? String(body.status) : '';
      if (!campaignId || !nextStatus) {
        return NextResponse.json({ error: 'Valid campaignId and status (active/closed) required' }, { status: 400 });
      }
      const [camp] = await db.select().from(campaigns).where(eq(campaigns.id, campaignId)).limit(1);
      if (!camp) return NextResponse.json({ error: 'Campaign not found' }, { status: 404 });
      if (camp.creatorId !== user.id && !isGlobalModeratorOrAdmin(user.roles)) {
        return NextResponse.json({ error: 'Only the campaign creator can update campaign status' }, { status: 403 });
      }
      const [updated] = await db
        .update(campaigns)
        .set({ status: nextStatus })
        .where(eq(campaigns.id, campaignId))
        .returning();
      return NextResponse.json({ campaign: updated });
    }

    if (action === 'review_submission') {
      const submissionId = parsePositiveInt(body.submissionId);
      if (!submissionId) return NextResponse.json({ error: 'Valid submissionId required' }, { status: 400 });
      const [sub] = await db.select().from(campaignSubmissions).where(eq(campaignSubmissions.id, submissionId)).limit(1);
      if (!sub) return NextResponse.json({ error: 'Submission not found' }, { status: 404 });
      const [camp] = await db.select().from(campaigns).where(eq(campaigns.id, sub.campaignId)).limit(1);
      if (!camp || (camp.creatorId !== user.id && !isGlobalModeratorOrAdmin(user.roles))) {
        return NextResponse.json({ error: 'Only the campaign creator can review submissions' }, { status: 403 });
      }
      const status =
        body.status === 'verified' || body.status === 'rejected' ? body.status : null;
      if (!status) {
        return NextResponse.json({ error: 'Status must be "verified" or "rejected"' }, { status: 400 });
      }
      const [updated] = await db
        .update(campaignSubmissions)
        .set({ status, reviewedBy: user.id })
        .where(eq(campaignSubmissions.id, submissionId))
        .returning();

      if (status === 'verified') {
        const isAchievement = updated.score >= 1000;
        await db.insert(obsCreatorAlerts).values({
          creatorUserId: camp.creatorId,
          eventType: isAchievement ? 'achievement_unlocked' : 'submission_verified',
          actorName: updated.participantName,
          title: isAchievement ? 'Milestone Achievement Unlocked' : 'Submission Verified',
          message: `${updated.participantName} verified ${updated.score} pts in ${camp.title}.`,
          metadata: { campaignId: camp.id, submissionId: updated.id, score: updated.score },
        });
        if (updated.participantUserId && updated.participantUserId !== user.id) {
          await db.insert(notifications).values({
            userId: updated.participantUserId,
            type: 'campaign_verified',
            title: `Entry verified in ${camp.title}`,
            body: `Your submission (${updated.score} pts) was verified by ${user.displayName}.`,
            linkPath: `/campaigns/${camp.slug}`,
          });
        }
      }

      return NextResponse.json({ submission: updated });
    }

    // 3D Creator Studio: Asset Project + Honest Metadata & Storage Check
    if (action === 'create_asset_project') {
      const name = String(body.name || '').trim();
      if (name.length < 2) return NextResponse.json({ error: 'Asset project name required (min 2 chars)' }, { status: 400 });
      const fileSizeMb = body.fileSizeMb !== undefined ? Number(body.fileSizeMb) : 0;
      const polyCount = body.polyCount !== undefined ? Number(body.polyCount) : 0;
      if (!Number.isFinite(fileSizeMb) || fileSizeMb < 0 || !Number.isFinite(polyCount) || polyCount < 0) {
        return NextResponse.json({ error: 'Asset file size and polygon count must be finite non-negative numbers' }, { status: 400 });
      }
      const organizationId = body.organizationId ? parsePositiveInt(body.organizationId) : null;
      if (body.organizationId && !organizationId) {
        return NextResponse.json({ error: 'Invalid organizationId' }, { status: 400 });
      }
      if (organizationId && !(await canUserActInOrg(user.id, organizationId, 'manage_assets'))) {
        return NextResponse.json({ error: 'Insufficient organization permissions to manage asset projects' }, { status: 403 });
      }
      const previewImages = Array.isArray(body.previewImages)
        ? body.previewImages
            .slice(0, 6)
            .map((u: unknown) => sanitizeHttpUrl(u, 400))
            .filter((u: string | null): u is string => Boolean(u))
        : [];
      const compatRaw =
        body.compatibility && typeof body.compatibility === 'object' && !Array.isArray(body.compatibility)
          ? (body.compatibility as Record<string, unknown>)
          : {};
      const fivemFrameworks = Array.isArray(compatRaw.fivemFrameworks)
        ? compatRaw.fivemFrameworks
            .map((v) => String(v).trim())
            .filter((v) => ['Standalone', 'QBCore', 'Qbox', 'ESX', 'vRP'].includes(v))
        : ['Standalone'];
      const slugBase = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 34) || 'asset';
      const slug = `${slugBase}-${Date.now().toString(36).slice(-5)}`;

      const assetQuota = await enforceQuotaGate({
        workspaceType: organizationId ? 'organization' : 'personal',
        workspaceId: organizationId ?? user.id,
        actorUserId: user.id,
        metric: 'asset_projects',
        delta: 1,
        operationId: `asset_create:${user.id}:${slug}`,
        reason: `Create 3D asset project "${name.slice(0, 60)}"`,
        notifyUserId: user.id,
        metadata: { slug, organizationId },
      });
      if (!assetQuota.allowed) {
        return NextResponse.json(assetQuota.body, { status: assetQuota.status });
      }

      const [asset] = await db
        .insert(assetProjects)
        .values({
          ownerId: user.id,
          organizationId,
          name: name.slice(0, 100),
          slug,
          description: String(body.description || '').trim().slice(0, 1600),
          assetType: String(body.assetType || 'MLO').slice(0, 40),
          softwareUsed: String(body.softwareUsed || 'Blender 4.2 + CodeWalker').slice(0, 60),
          currentVersion:
            typeof body.currentVersion === 'string' && body.currentVersion.trim()
              ? body.currentVersion.trim().slice(0, 32)
              : '0.1.0-draft',
          fileSizeMb: Math.round(fileSizeMb),
          polyCount: Math.trunc(polyCount),
          textureInfo: String(body.textureInfo || '1024px YTD').slice(0, 120),
          lodInfo: String(body.lodInfo || 'LOD0-LOD2 configured').slice(0, 120),
          collisionInfo: String(body.collisionInfo || 'Embedded static YBN').slice(0, 120),
          officialLink: sanitizeHttpUrl(body.officialLink, 300),
          license: String(body.license || 'Custom / Source-Available').trim().slice(0, 80) || 'Custom / Source-Available',
          compatibility: {
            fivemFrameworks: fivemFrameworks.length > 0 ? fivemFrameworks : ['Standalone'],
            blenderMinVersion: String(compatRaw.blenderMinVersion || '4.2').slice(0, 16),
            fivemArtifact: String(compatRaw.fivemArtifact || 'Latest Recommended').slice(0, 48),
            engines: ['FiveM', 'Blender'],
          },
          previewImages,
          visibility: 'private',
          reviewStatus: 'draft',
          pricingModel: 'free',
          qaSource: 'none',
          status: 'wip',
        })
        .returning();
      return NextResponse.json({ assetProject: asset }, { status: 201 });
    }

    if (action === 'run_asset_qa') {
      const assetId = parsePositiveInt(body.assetId);
      if (!assetId) return NextResponse.json({ error: 'Valid assetId required' }, { status: 400 });
      const [asset] = await db.select().from(assetProjects).where(eq(assetProjects.id, assetId)).limit(1);
      if (!asset) return NextResponse.json({ error: 'Asset project not found' }, { status: 404 });
      if (!(await canEditAssetMetadata(user.id, asset))) {
        return NextResponse.json({ error: 'Only the asset project owner, admin, or contributor can run metadata checks' }, { status: 403 });
      }

      const versions = await db
        .select({
          id: blenderAssetVersions.id,
          fileName: blenderAssetVersions.fileName,
          fileSizeBytes: blenderAssetVersions.fileSizeBytes,
          sha256: blenderAssetVersions.sha256,
        })
        .from(blenderAssetVersions)
        .where(eq(blenderAssetVersions.assetProjectId, asset.id));

      const hasStoredBinary = versions.some((v) => Boolean(v.sha256 && v.fileSizeBytes > 0));
      const errors: string[] = [];
      const warnings: string[] = [];
      const passedChecks: string[] = [];
      const fixes: string[] = [];

      if (!hasStoredBinary) {
        errors.push('No verified asset archive uploaded to private storage yet.');
        fixes.push('Upload a supported file (.blend, .glb, .gltf, .fbx, .obj, .zip, .ydr, .yft, .ytd) via Blender CONNECT or Studio Uploader.');
      } else {
        passedChecks.push(`Verified ${versions.length} stored version(s) with SHA-256 digest`);
      }

      if (asset.fileSizeMb > 100) {
        errors.push(`Declared file size (${asset.fileSizeMb} MB) exceeds the 100 MB upload limit.`);
        fixes.push('Reduce embedded texture resolution or compress archive below 100 MB.');
      } else {
        passedChecks.push(`Declared file size (${asset.fileSizeMb} MB) within 100 MB budget`);
      }

      if (asset.polyCount > 250000) {
        warnings.push(`Declared polygon count (${asset.polyCount}) exceeds 250k budget.`);
        fixes.push('Verify LOD levels inside Blender 4.2+ before publishing.');
      } else if (asset.polyCount > 0) {
        passedChecks.push(`Declared polygon count (${asset.polyCount}) within budget`);
      }

      if (asset.qaSource !== 'blender_bpy') {
        warnings.push('Mesh topology, UV layers, and texture resolutions have NOT been geometry-inspected (requires SIDEQUEST CONNECT inside Blender 4.2+).');
        fixes.push('Open your scene in Blender 4.2+ and click "Run Asset QA" in the SIDEQUEST panel for real bmesh/UV/texture verification.');
      }

      // Preserve existing Blender bpy checklist results if present; never fabricate geometric passes in browser!
      const nextChecklist = {
        ...asset.qaChecklist,
        fileIntegrity: hasStoredBinary ? 'metadata_verified' : 'needs_upload',
        missingFiles: asset.qaSource === 'blender_bpy' ? asset.qaChecklist.missingFiles : 'requires_blender_bpy',
        textureSizes: asset.qaSource === 'blender_bpy' ? asset.qaChecklist.textureSizes : 'requires_blender_bpy',
        polygonCount: asset.polyCount > 250000 ? 'warning' : asset.polyCount > 0 ? 'metadata_ok' : 'not_checked',
        lodValidation: asset.qaSource === 'blender_bpy' ? asset.qaChecklist.lodValidation : 'requires_blender_bpy',
        collisionValidation: asset.qaSource === 'blender_bpy' ? asset.qaChecklist.collisionValidation : 'requires_blender_bpy',
        materialValidation: asset.qaSource === 'blender_bpy' ? asset.qaChecklist.materialValidation : 'requires_blender_bpy',
        interiorPortals: asset.qaSource === 'blender_bpy' ? asset.qaChecklist.interiorPortals : 'not_checked',
      };

      const nextQaReport =
        asset.qaSource === 'blender_bpy' && asset.lastQaReport
          ? asset.lastQaReport
          : {
              qaSource: 'metadata_check' as const,
              passed: errors.length === 0,
              checkedAt: new Date().toISOString(),
              errors,
              warnings,
              passedChecks,
              fixes,
              metrics: {
                hasStoredBinary,
                storedVersionCount: versions.length,
                declaredFileSizeMb: asset.fileSizeMb,
                declaredPolyCount: asset.polyCount,
              },
            };

      const [updated] = await db
        .update(assetProjects)
        .set({
          qaChecklist: nextChecklist,
          qaSource: asset.qaSource === 'blender_bpy' ? 'blender_bpy' : 'metadata_check',
          lastQaReport: nextQaReport,
          updatedAt: new Date(),
        })
        .where(eq(assetProjects.id, assetId))
        .returning();

      return NextResponse.json({ assetProject: updated, qaReport: nextQaReport });
    }

    if (action === 'update_asset_project') {
      const assetId = parsePositiveInt(body.assetId);
      if (!assetId) return NextResponse.json({ error: 'Valid assetId required' }, { status: 400 });
      const [asset] = await db.select().from(assetProjects).where(eq(assetProjects.id, assetId)).limit(1);
      if (!asset) return NextResponse.json({ error: 'Asset project not found' }, { status: 404 });
      if (!(await canEditAssetMetadata(user.id, asset))) {
        return NextResponse.json({ error: 'Only the asset project owner, admin, or contributor can modify this project' }, { status: 403 });
      }
      // Prevent bypassing the Draft -> Review -> Approval workflow via generic update_asset_project
      if (body.status === 'published' || body.visibility === 'public') {
        return NextResponse.json(
          { error: 'Public publication requires reviewer approval through /api/integrations/blender (review_asset / publish_asset).' },
          { status: 400 }
        );
      }
      const allowedAssetStatuses = new Set(['wip', 'in_progress', 'qa_review', 'approved']);
      if (body.status !== undefined && (typeof body.status !== 'string' || !allowedAssetStatuses.has(body.status))) {
        return NextResponse.json({ error: 'Invalid asset project status' }, { status: 400 });
      }
      const [updated] = await db
        .update(assetProjects)
        .set({
          tasks: Array.isArray(body.tasks) ? body.tasks : asset.tasks,
          status: typeof body.status === 'string' ? body.status : asset.status,
          currentVersion: typeof body.currentVersion === 'string' ? body.currentVersion.slice(0, 32) : asset.currentVersion,
          updatedAt: new Date(),
        })
        .where(eq(assetProjects.id, assetId))
        .returning();
      return NextResponse.json({ assetProject: updated });
    }

    if (action === 'record_campaign_share') {
      const campaignId = parsePositiveInt(body.campaignId);
      if (!campaignId) return NextResponse.json({ error: 'Valid campaignId required' }, { status: 400 });
      const [updated] = await db
        .update(campaigns)
        .set({ shareCount: sql`${campaigns.shareCount} + 1` })
        .where(eq(campaigns.id, campaignId))
        .returning();
      if (!updated) return NextResponse.json({ error: 'Campaign not found' }, { status: 404 });
      return NextResponse.json({ campaign: updated });
    }

    // Managed FiveM Operations & Hosting Ecosystem
    if (action === 'register_managed_provider') {
      const name = String(body.name || '').trim();
      if (name.length < 2) {
        return NextResponse.json({ error: 'Provider organization name must be at least 2 characters' }, { status: 400 });
      }
      const capabilities = sanitizeHostingCapabilities(body.hostingCapabilities || {
        regions: Array.isArray(body.regions) ? body.regions : String(body.regions || '').split(','),
        slaTarget: body.slaTarget,
        supportHours: body.supportHours,
        websiteUrl: body.websiteUrl,
      });
      const supportUrl = body.supportUrl ? sanitizeHttpUrl(String(body.supportUrl), 240) : null;
      const slug = `${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 30) || 'host'}-${Date.now().toString().slice(-4)}`;
      const [createdOrg] = await db
        .insert(organizations)
        .values({
          name: name.slice(0, 80),
          slug,
          type: 'managed_provider',
          ownerId: user.id,
          description: String(body.description || 'Managed FiveM Infrastructure Provider').slice(0, 360),
          supportUrl,
          hostingCapabilities: capabilities,
        })
        .returning();
      await db.insert(organizationMembers).values({
        organizationId: createdOrg.id,
        userId: user.id,
        role: 'Managed Provider',
        permissions: ['manage_clients', 'manage_plans', 'run_operations'],
      });
      await recordAuditLog({
        actorUserId: user.id,
        organizationId: createdOrg.id,
        action: 'MANAGED_PROVIDER_REGISTERED',
        targetType: 'organization',
        targetId: String(createdOrg.id),
      });
      return NextResponse.json({ organization: createdOrg }, { status: 201 });
    }

    if (action === 'update_hosting_provider_profile') {
      const organizationId = parsePositiveInt(body.organizationId);
      if (!organizationId) return NextResponse.json({ error: 'Valid organizationId required' }, { status: 400 });
      const [org] = await db.select().from(organizations).where(eq(organizations.id, organizationId)).limit(1);
      if (!org || !(await canUserActInOrg(user.id, organizationId, 'manage_org'))) {
        return NextResponse.json({ error: 'Only provider organization staff with manage_org permission can update hosting profile' }, { status: 403 });
      }
      const nextCaps = sanitizeHostingCapabilities(body.hostingCapabilities || org.hostingCapabilities);
      const nextSupportUrl =
        body.supportUrl !== undefined
          ? body.supportUrl && String(body.supportUrl).trim()
            ? sanitizeHttpUrl(String(body.supportUrl), 240)
            : null
          : org.supportUrl;
      const [updated] = await db
        .update(organizations)
        .set({
          description:
            typeof body.description === 'string' ? body.description.trim().slice(0, 360) : org.description,
          supportUrl: nextSupportUrl,
          hostingCapabilities: nextCaps,
        })
        .where(eq(organizations.id, organizationId))
        .returning();
      await recordAuditLog({
        actorUserId: user.id,
        organizationId,
        action: 'MANAGED_PROVIDER_UPDATED',
        targetType: 'organization',
        targetId: String(organizationId),
      });
      return NextResponse.json({ organization: updated });
    }

    if (action === 'create_hosting_plan') {
      const name = String(body.name || '').trim();
      if (name.length < 2) return NextResponse.json({ error: 'Hosting plan name is required' }, { status: 400 });
      const providerOrgId = body.providerOrgId ? parsePositiveInt(body.providerOrgId) : null;
      if (providerOrgId && !(await canUserActInOrg(user.id, providerOrgId, 'manage_plans'))) {
        return NextResponse.json({ error: 'Not authorized to manage hosting plans for selected provider organization' }, { status: 403 });
      }
      const ramGb = Number(body.ramGb ?? 16);
      const storageGb = Number(body.storageGb ?? 120);
      if (!Number.isFinite(ramGb) || ramGb <= 0 || !Number.isFinite(storageGb) || storageGb <= 0) {
        return NextResponse.json({ error: 'RAM and SSD storage must be positive numbers' }, { status: 400 });
      }
      const features = Array.isArray(body.features)
        ? body.features.slice(0, 8).map((f: unknown) => String(f).trim().slice(0, 60)).filter(Boolean)
        : [];
      const [plan] = await db
        .insert(managedHostingPlans)
        .values({
          providerOrgId,
          ownerId: user.id,
          name: name.slice(0, 80),
          tier: ['starter', 'pro', 'enterprise', 'dedicated'].includes(String(body.tier))
            ? String(body.tier)
            : 'pro',
          cpuSpec: String(body.cpuSpec || '6 vCPU').slice(0, 40),
          ramGb: Math.trunc(ramGb),
          storageGb: Math.trunc(storageGb),
          backupFrequency: String(body.backupFrequency || 'Daily 04:00 UTC').slice(0, 60),
          monthlyLabel: String(body.monthlyLabel || 'Custom SLA').slice(0, 40),
          features,
          isActive: true,
        })
        .returning();
      await recordAuditLog({
        actorUserId: user.id,
        organizationId: providerOrgId,
        action: 'MANAGED_PLAN_CREATED',
        targetType: 'managed_hosting_plan',
        targetId: String(plan.id),
      });
      return NextResponse.json({ plan }, { status: 201 });
    }

    if (action === 'toggle_hosting_plan') {
      const planId = parsePositiveInt(body.planId);
      if (!planId) return NextResponse.json({ error: 'Valid planId required' }, { status: 400 });
      const [plan] = await db.select().from(managedHostingPlans).where(eq(managedHostingPlans.id, planId)).limit(1);
      if (!plan) return NextResponse.json({ error: 'Plan not found' }, { status: 404 });
      const authorized =
        plan.ownerId === user.id ||
        (plan.providerOrgId && (await canUserActInOrg(user.id, plan.providerOrgId, 'manage_plans')));
      if (!authorized) {
        return NextResponse.json({ error: 'Not authorized to modify this hosting plan' }, { status: 403 });
      }
      const [updated] = await db
        .update(managedHostingPlans)
        .set({ isActive: !plan.isActive })
        .where(eq(managedHostingPlans.id, planId))
        .returning();
      return NextResponse.json({ plan: updated });
    }

    if (action === 'create_managed_client') {
      const clientName = String(body.clientName || '').trim();
      if (!clientName) return NextResponse.json({ error: 'Client name required' }, { status: 400 });
      const webhookUrl = body.agentWebhookUrl ? isSafeExternalWebhookUrl(body.agentWebhookUrl, 400) : null;
      if (body.agentWebhookUrl && String(body.agentWebhookUrl).trim() && !webhookUrl) {
        return NextResponse.json(
          { error: 'Agent webhook URL must be a valid public http:// or https:// endpoint (localhost and private IPs are blocked).' },
          { status: 400 }
        );
      }
      const providerOrgId = body.providerOrgId ? parsePositiveInt(body.providerOrgId) : null;
      if (body.providerOrgId && !providerOrgId) {
        return NextResponse.json({ error: 'Invalid providerOrgId' }, { status: 400 });
      }
      if (providerOrgId && !(await canUserActInOrg(user.id, providerOrgId, 'manage_clients'))) {
        return NextResponse.json({ error: 'Insufficient organization permissions to manage hosting clients' }, { status: 403 });
      }
      const planId = body.planId ? parsePositiveInt(body.planId) : null;
      let chosenPlan: typeof managedHostingPlans.$inferSelect | null = null;
      if (planId) {
        const [p] = await db.select().from(managedHostingPlans).where(eq(managedHostingPlans.id, planId)).limit(1);
        if (!p) return NextResponse.json({ error: 'Selected hosting plan not found' }, { status: 404 });
        if (!p.isActive) {
          return NextResponse.json(
            { error: 'Selected hosting plan is archived/inactive. Activate it or choose another plan.' },
            { status: 400 }
          );
        }
        chosenPlan = p;
      }

      const ramGbAlloc = body.ramGbAlloc !== undefined ? Number(body.ramGbAlloc) : chosenPlan?.ramGb ?? 24;
      const storageGbAlloc = body.storageGbAlloc !== undefined ? Number(body.storageGbAlloc) : chosenPlan?.storageGb ?? 160;
      if (!Number.isFinite(ramGbAlloc) || ramGbAlloc <= 0 || !Number.isFinite(storageGbAlloc) || storageGbAlloc <= 0) {
        return NextResponse.json({ error: 'RAM and storage allocations must be finite positive numbers' }, { status: 400 });
      }

      let clientUserId: number | null = null;
      const rawClientHandle = String(body.clientHandle || '').replace(/^@/, '').trim().toLowerCase();
      if (rawClientHandle) {
        const [cu] = await db.select({ id: users.id }).from(users).where(eq(users.handle, rawClientHandle)).limit(1);
        if (!cu) {
          return NextResponse.json({ error: `Client user @${rawClientHandle} not found` }, { status: 404 });
        }
        clientUserId = cu.id;
      } else if (body.clientUserId !== undefined && body.clientUserId !== null && body.clientUserId !== '') {
        const parsedClientUid = parsePositiveInt(body.clientUserId);
        if (!parsedClientUid) {
          return NextResponse.json({ error: 'Invalid clientUserId' }, { status: 400 });
        }
        const [cu] = await db.select({ id: users.id }).from(users).where(eq(users.id, parsedClientUid)).limit(1);
        if (!cu) {
          return NextResponse.json({ error: 'Client user not found' }, { status: 404 });
        }
        clientUserId = cu.id;
      }

      const serverId = body.serverId ? parsePositiveInt(body.serverId) : null;
      if (body.serverId && !serverId) {
        return NextResponse.json({ error: 'Invalid serverId' }, { status: 400 });
      }
      if (serverId) {
        const [srvCheck] = await db.select().from(servers).where(eq(servers.id, serverId)).limit(1);
        if (!srvCheck) return NextResponse.json({ error: 'Server not found' }, { status: 404 });
        const canAttachServer =
          (await canManageServerRow(user.id, srvCheck)) ||
          Boolean(clientUserId && srvCheck.ownerId === clientUserId);
        if (!canAttachServer) {
          return NextResponse.json(
            { error: 'Linked server must belong to your organization or the assigned client user' },
            { status: 403 }
          );
        }
        if (!clientUserId) clientUserId = srvCheck.ownerId;
      }

      const [client] = await db
        .insert(managedClients)
        .values({
          providerOrgId,
          ownerId: user.id,
          clientUserId,
          clientName: clientName.slice(0, 100),
          serverId,
          planId: chosenPlan?.id || null,
          planName: String(body.planName || chosenPlan?.name || 'Managed FiveM Pro').slice(0, 80),
          cpuAlloc: String(body.cpuAlloc || chosenPlan?.cpuSpec || '6 vCPU').slice(0, 40),
          ramGbAlloc: Math.trunc(ramGbAlloc),
          storageGbAlloc: Math.trunc(storageGbAlloc),
          backupSchedule: String(body.backupSchedule || chosenPlan?.backupFrequency || 'Daily 04:00 UTC').slice(0, 80),
          agentWebhookUrl: webhookUrl,
        })
        .returning();

      if (clientUserId && clientUserId !== user.id) {
        await db.insert(notifications).values({
          userId: clientUserId,
          type: 'managed_hosting',
          title: `Managed Hosting onboarded: ${client.clientName}`,
          body: `Plan "${client.planName}" (${client.cpuAlloc} · ${client.ramGbAlloc}GB RAM) is now active in your Client Hosting Portal.`,
          linkPath: '/workspace?tab=managed',
        });
      }
      await recordAuditLog({
        actorUserId: user.id,
        organizationId: providerOrgId,
        action: 'MANAGED_CLIENT_CREATED',
        targetType: 'managed_client',
        targetId: String(client.id),
        metadata: { planName: client.planName, clientUserId, serverId },
      });
      return NextResponse.json({ managedClient: client }, { status: 201 });
    }

    if (action === 'update_managed_client') {
      const clientId = parsePositiveInt(body.clientId);
      if (!clientId) return NextResponse.json({ error: 'Valid clientId required' }, { status: 400 });
      const [client] = await db.select().from(managedClients).where(eq(managedClients.id, clientId)).limit(1);
      if (!client) return NextResponse.json({ error: 'Client not found' }, { status: 404 });
      if (!(await canManageClientRow(user.id, client))) {
        return NextResponse.json({ error: 'Only the managed client provider team can update configuration' }, { status: 403 });
      }
      const nextWebhook =
        body.agentWebhookUrl !== undefined
          ? body.agentWebhookUrl && String(body.agentWebhookUrl).trim()
            ? isSafeExternalWebhookUrl(body.agentWebhookUrl, 400)
            : null
          : client.agentWebhookUrl;
      if (body.agentWebhookUrl && String(body.agentWebhookUrl).trim() && !nextWebhook) {
        return NextResponse.json(
          { error: 'Agent webhook URL must be a valid public http:// or https:// endpoint (localhost and private IPs are blocked).' },
          { status: 400 }
        );
      }

      let nextPlanId = client.planId;
      let planOverride: typeof managedHostingPlans.$inferSelect | null = null;
      if (body.planId !== undefined) {
        if (body.planId === null || body.planId === '') {
          nextPlanId = null;
        } else {
          const pid = parsePositiveInt(body.planId);
          if (!pid) return NextResponse.json({ error: 'Invalid planId' }, { status: 400 });
          const [p] = await db.select().from(managedHostingPlans).where(eq(managedHostingPlans.id, pid)).limit(1);
          if (!p) return NextResponse.json({ error: 'Hosting plan not found' }, { status: 404 });
          if (!p.isActive) {
            return NextResponse.json(
              { error: 'Selected hosting plan is archived/inactive. Activate it or choose another plan.' },
              { status: 400 }
            );
          }
          planOverride = p;
          nextPlanId = p.id;
        }
      }

      let nextClientUserId = client.clientUserId;
      if (body.clientHandle !== undefined) {
        const cleanH = String(body.clientHandle || '').replace(/^@/, '').trim().toLowerCase();
        if (!cleanH) {
          nextClientUserId = null;
        } else {
          const [cu] = await db.select({ id: users.id }).from(users).where(eq(users.handle, cleanH)).limit(1);
          if (!cu) return NextResponse.json({ error: `User @${cleanH} not found` }, { status: 404 });
          nextClientUserId = cu.id;
        }
      }

      let nextRam = planOverride ? planOverride.ramGb : client.ramGbAlloc;
      if (body.ramGbAlloc !== undefined) {
        const parsedRam = Number(body.ramGbAlloc);
        if (!Number.isFinite(parsedRam) || parsedRam <= 0) {
          return NextResponse.json({ error: 'ramGbAlloc must be a positive number' }, { status: 400 });
        }
        nextRam = Math.trunc(parsedRam);
      }
      let nextStorage = planOverride ? planOverride.storageGb : client.storageGbAlloc;
      if (body.storageGbAlloc !== undefined) {
        const parsedStorage = Number(body.storageGbAlloc);
        if (!Number.isFinite(parsedStorage) || parsedStorage <= 0) {
          return NextResponse.json({ error: 'storageGbAlloc must be a positive number' }, { status: 400 });
        }
        nextStorage = Math.trunc(parsedStorage);
      }
      let nextServerId = client.serverId;
      if (body.serverId !== undefined) {
        if (body.serverId === null || body.serverId === '') {
          nextServerId = null;
        } else {
          const parsedSrv = parsePositiveInt(body.serverId);
          if (!parsedSrv) return NextResponse.json({ error: 'Invalid serverId' }, { status: 400 });
          const [srvCheck] = await db.select().from(servers).where(eq(servers.id, parsedSrv)).limit(1);
          const effectiveClientUser = nextClientUserId ?? client.clientUserId;
          const canAttachServer =
            srvCheck &&
            ((await canManageServerRow(user.id, srvCheck)) ||
              Boolean(effectiveClientUser && srvCheck.ownerId === effectiveClientUser));
          if (!canAttachServer) {
            return NextResponse.json({ error: 'Server not found or not authorized for tenant link' }, { status: 403 });
          }
          nextServerId = parsedSrv;
        }
      }

      const nextStatus =
        body.status !== undefined && ['active', 'maintenance', 'paused'].includes(String(body.status))
          ? String(body.status)
          : client.status;

      const [updated] = await db
        .update(managedClients)
        .set({
          clientUserId: nextClientUserId,
          planId: nextPlanId,
          backupSchedule: body.backupSchedule
            ? String(body.backupSchedule).slice(0, 80)
            : planOverride?.backupFrequency || client.backupSchedule,
          status: nextStatus,
          planName: body.planName
            ? String(body.planName).slice(0, 80)
            : planOverride?.name || client.planName,
          cpuAlloc: body.cpuAlloc
            ? String(body.cpuAlloc).slice(0, 40)
            : planOverride?.cpuSpec || client.cpuAlloc,
          ramGbAlloc: nextRam,
          storageGbAlloc: nextStorage,
          serverId: nextServerId,
          agentWebhookUrl: nextWebhook,
          maintenanceBanner:
            typeof body.maintenanceBanner === 'string'
              ? body.maintenanceBanner.trim().slice(0, 280)
              : client.maintenanceBanner,
        })
        .where(eq(managedClients.id, clientId))
        .returning();

      if (updated.clientUserId && updated.clientUserId !== user.id) {
        await db.insert(notifications).values({
          userId: updated.clientUserId,
          type: 'managed_hosting',
          title: `Managed Hosting updated: ${updated.clientName}`,
          body: `Status: ${updated.status} · Plan: ${updated.planName} · Backups: ${updated.backupSchedule}`,
          linkPath: '/workspace?tab=managed',
        });
      }

      await recordAuditLog({
        actorUserId: user.id,
        organizationId: client.providerOrgId,
        action: 'MANAGED_CLIENT_UPDATED',
        targetType: 'managed_client',
        targetId: String(clientId),
        metadata: { status: updated.status, backupSchedule: updated.backupSchedule, planName: updated.planName },
      });
      return NextResponse.json({ managedClient: updated });
    }

    if (action === 'get_managed_agent_secret') {
      const clientId = parsePositiveInt(body.clientId);
      if (!clientId) return NextResponse.json({ error: 'Valid clientId required' }, { status: 400 });
      const [client] = await db.select().from(managedClients).where(eq(managedClients.id, clientId)).limit(1);
      if (!client) return NextResponse.json({ error: 'Client not found' }, { status: 404 });
      if (!(await canManageClientRow(user.id, client))) {
        return NextResponse.json({ error: 'Only the managed client provider team can view agent secrets' }, { status: 403 });
      }
      const agentSecret = deriveManagedAgentSecret(client.id, client.ownerId);
      await recordAuditLog({
        actorUserId: user.id,
        organizationId: client.providerOrgId,
        action: 'MANAGED_AGENT_SECRET_VIEWED',
        targetType: 'managed_client',
        targetId: String(client.id),
      });
      return NextResponse.json({ ok: true, clientId: client.id, agentSecret });
    }

    if (action === 'run_managed_operation') {
      const clientId = parsePositiveInt(body.clientId);
      if (!clientId) return NextResponse.json({ error: 'Valid clientId required' }, { status: 400 });
      const operation = normalizeManagedOperation(body.operation || 'health_check');
      if (!operation) {
        return NextResponse.json(
          {
            error: `Unsupported managed operation. Allowed operations: ${ALLOWED_MANAGED_OPERATIONS.join(', ')}.`,
          },
          { status: 400 }
        );
      }
      const [client] = await db.select().from(managedClients).where(eq(managedClients.id, clientId)).limit(1);
      if (!client) return NextResponse.json({ error: 'Client not found' }, { status: 404 });

      const isProviderManager = await canManageClientRow(user.id, client);
      const isClientPortalMember = !isProviderManager && (await canAccessManagedClientPortal(user.id, client));
      if (!isProviderManager && !isClientPortalMember) {
        return NextResponse.json(
          { error: 'Only the assigned client owner or provider team can access tenant operations' },
          { status: 403 }
        );
      }
      if (isClientPortalMember && !isClientPortalAllowedOperation(operation)) {
        return NextResponse.json(
          { error: `Client Portal users can only request health_check, restart, or backup. "${operation}" requires provider staff access.` },
          { status: 403 }
        );
      }

      // Verify SSRF safety BEFORE consuming customer managed_ops quota (F1).
      const safeTargetUrl = client.agentWebhookUrl
        ? await resolveAndVerifyExternalUrl(client.agentWebhookUrl, 400)
        : null;
      if (client.agentWebhookUrl && !safeTargetUrl) {
        return NextResponse.json(
          { error: 'Configured agent webhook URL is blocked because it resolves to a local or private network address.' },
          { status: 400 }
        );
      }

      const deliveryId = crypto.randomUUID();
      const managedOpQuota = await enforceQuotaGate({
        workspaceType: client.providerOrgId ? 'organization' : 'personal',
        workspaceId: client.providerOrgId ?? client.ownerId,
        actorUserId: user.id,
        metric: 'managed_ops',
        delta: 1,
        operationId: `managed_op:${deliveryId}`,
        reason: `Run managed operation "${operation}" for ${client.clientName}`,
        notifyUserId: client.ownerId,
        metadata: { clientId: client.id, operation, deliveryId },
      });
      if (!managedOpQuota.allowed) {
        return NextResponse.json(managedOpQuota.body, { status: managedOpQuota.status });
      }
      let dispatched = false;
      let executionState: 'queued_local' | 'accepted_dry_run' | 'executed' | 'failed' = 'queued_local';
      let agentMode = 'unconfigured';
      let agentOutput = '';
      let errorMessage = '';
      let artifacts: Record<string, unknown>[] = [];
      let durationMs: number | null = null;
      let dispatchSummary = `${operation} queued locally (no agent webhook URL configured — not executed) @ ${new Date().toISOString()}`;

      const releaseTag = typeof body.releaseTag === 'string' ? body.releaseTag.trim().slice(0, 64) : undefined;
      const maintMessage = typeof body.message === 'string' ? body.message.trim().slice(0, 280) : undefined;
      const maintActive = body.active !== undefined ? Boolean(body.active) : undefined;

      if (safeTargetUrl) {
        const timestampSec = String(Math.floor(Date.now() / 1000));
        const rawBody = JSON.stringify({
          deliveryId,
          clientId: client.id,
          clientName: client.clientName,
          serverId: client.serverId,
          operation,
          ...(releaseTag ? { releaseTag } : {}),
          ...(maintMessage ? { message: maintMessage } : {}),
          ...(maintActive !== undefined ? { active: maintActive } : {}),
          triggeredBy: user.handle,
          timestamp: new Date().toISOString(),
        });
        const agentSecret = deriveManagedAgentSecret(client.id, client.ownerId);
        const signature = buildManagedWebhookSignature({
          secret: agentSecret,
          timestampSec,
          deliveryId,
          rawBody,
        });

        try {
          const agentRes = await safePinnedFetch(safeTargetUrl, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-Sidequest-Signature': signature,
              'X-Sidequest-Timestamp': timestampSec,
              'X-Sidequest-Delivery-Id': deliveryId,
              'X-Sidequest-Operation': operation,
            },
            timeoutMs: 15000,
            maxResponseBytes: 128_000,
            body: rawBody,
          });
          const agentJson = (await agentRes.json().catch(() => ({}))) as Record<string, unknown>;
          dispatched = agentRes.ok;
          agentMode = typeof agentJson.mode === 'string' ? agentJson.mode : agentRes.ok ? 'acknowledged' : 'error';
          agentOutput = typeof agentJson.output === 'string' ? agentJson.output.slice(0, 300) : '';
          errorMessage = typeof agentJson.error === 'string' ? agentJson.error.slice(0, 300) : '';
          artifacts = Array.isArray(agentJson.artifacts)
            ? (agentJson.artifacts.slice(0, 10) as Record<string, unknown>[])
            : [];
          durationMs = typeof agentJson.durationMs === 'number' ? Math.trunc(agentJson.durationMs) : null;

          if (!agentRes.ok) {
            executionState = 'failed';
            const errTxt = errorMessage || agentOutput || deliveryId.slice(0, 8);
            dispatchSummary = `${operation} [FAILED HTTP ${agentRes.status}] ${errTxt} @ ${new Date().toISOString()}`;
          } else if (agentJson.executed === true || agentJson.executionState === 'executed') {
            executionState = 'executed';
            dispatchSummary = `${operation} [EXECUTED · ${agentMode}] ${agentOutput || `delivery ${deliveryId.slice(0, 8)}`} @ ${new Date().toISOString()}`;
          } else {
            executionState = 'accepted_dry_run';
            dispatchSummary = `${operation} [ACCEPTED DRY-RUN · ${agentMode}] ${agentOutput || `delivery ${deliveryId.slice(0, 8)}`} @ ${new Date().toISOString()}`;
          }
        } catch (err) {
          executionState = 'failed';
          agentMode = 'unreachable';
          errorMessage = err instanceof Error ? err.message.slice(0, 280) : 'unreachable';
          dispatchSummary = `${operation} [FAILED] webhook error: ${errorMessage}`;
        }
      }

      const now = new Date();
      const [opLog] = await db
        .insert(managedOperations)
        .values({
          clientId: client.id,
          serverId: client.serverId,
          requestedByUserId: user.id,
          operation,
          deliveryId,
          executionState,
          executed: executionState === 'executed',
          agentMode,
          output: agentOutput || dispatchSummary,
          errorMessage,
          artifacts,
          durationMs,
          completedAt: executionState === 'queued_local' ? null : now,
        })
        .returning();

      const clientUpdates: Partial<typeof managedClients.$inferInsert> = {
        lastOperation: dispatchSummary,
      };
      if (operation === 'health_check' && executionState === 'executed') {
        clientUpdates.healthStatus = 'healthy';
        clientUpdates.lastHealthAt = now;
      } else if (operation === 'health_check' && executionState === 'failed') {
        clientUpdates.healthStatus = 'degraded';
        clientUpdates.lastHealthAt = now;
      }
      if (operation === 'backup') {
        clientUpdates.lastBackupAt = now;
        clientUpdates.lastBackupStatus =
          executionState === 'executed'
            ? agentOutput || 'Backup archive verified'
            : executionState === 'failed'
            ? `Failed: ${errorMessage || 'Check agent'}`
            : `Not executed (${executionState})`;
      }
      if (operation === 'maintenance_notice' && executionState === 'executed') {
        clientUpdates.maintenanceBanner =
          maintActive === false ? '' : maintMessage || 'Scheduled maintenance active';
        clientUpdates.status = maintActive === false ? 'active' : 'maintenance';
      }

      const [updated] = await db
        .update(managedClients)
        .set(clientUpdates)
        .where(eq(managedClients.id, clientId))
        .returning();

      const notifyUserIds = new Set<number>();
      if (client.ownerId !== user.id) notifyUserIds.add(client.ownerId);
      if (client.clientUserId && client.clientUserId !== user.id) notifyUserIds.add(client.clientUserId);
      for (const targetUid of notifyUserIds) {
        await db.insert(notifications).values({
          userId: targetUid,
          type: 'managed_operation',
          title: `${client.clientName}: ${operation} (${executionState})`,
          body: (agentOutput || dispatchSummary).slice(0, 220),
          linkPath: '/workspace?tab=managed',
        });
      }

      await recordAuditLog({
        actorUserId: user.id,
        organizationId: client.providerOrgId,
        action: 'MANAGED_OPERATION_DISPATCHED',
        targetType: 'managed_client',
        targetId: String(clientId),
        metadata: { operation, executionState, agentMode, dispatched, durationMs, operationLogId: opLog.id },
      });
      return NextResponse.json({
        managedClient: updated,
        operationLog: opLog,
        dispatchSummary,
        dispatched,
        executionState,
        executed: executionState === 'executed',
        agentMode,
        agentOutput,
        errorMessage,
        artifacts,
        durationMs,
      });
    }

    if (action === 'update_org_plan') {
      const organizationId = parsePositiveInt(body.organizationId);
      if (!organizationId) {
        return NextResponse.json({ error: 'Valid organizationId required' }, { status: 400 });
      }
      const plan =
        body.plan === 'free' || body.plan === 'pro' || body.plan === 'enterprise'
          ? body.plan
          : null;
      if (!plan) {
        return NextResponse.json(
          { error: 'Invalid plan. Allowed values: free, pro, enterprise.' },
          { status: 400 }
        );
      }
      const [org] = await db.select().from(organizations).where(eq(organizations.id, organizationId)).limit(1);
      if (!org) {
        return NextResponse.json({ error: 'Organization not found' }, { status: 404 });
      }
      const isStrictPlatformAdmin = isPlatformAdmin(user.roles);
      if (org.ownerId !== user.id && !isStrictPlatformAdmin) {
        return NextResponse.json({ error: 'Organization not found or unauthorized' }, { status: 403 });
      }
      const entitlement = await resolveWorkspaceEntitlement({
        workspaceType: 'organization',
        workspaceId: organizationId,
        actorUserId: user.id,
      }).catch(() => null);
      const effectiveCurrentPlan = entitlement ? entitlement.legacyOrgPlan : org.plan;
      const PLAN_RANK: Record<string, number> = { free: 0, pro: 1, enterprise: 2 };
      const currentRank = PLAN_RANK[effectiveCurrentPlan] ?? 0;
      const targetRank = PLAN_RANK[plan];
      // Prevent unverified free self-upgrades to paid tiers — only verified billing checkout or SIDEQUEST Administrator
      if (targetRank > currentRank && !isStrictPlatformAdmin) {
        return NextResponse.json(
          {
            error:
              'Paid plan upgrades require verified Whop billing checkout or SIDEQUEST Administrator activation.',
            billingRequired: true,
            billingUrl: '/billing',
          },
          { status: 402 }
        );
      }
      const [updated] = await db
        .update(organizations)
        .set({
          plan,
          whiteLabelEnabled: plan === 'enterprise',
        })
        .where(eq(organizations.id, organizationId))
        .returning();
      await recordAuditLog({
        actorUserId: user.id,
        organizationId,
        action: 'ORG_PLAN_UPDATED',
        targetType: 'organization',
        targetId: String(organizationId),
        metadata: { fromPlan: org.plan, toPlan: plan },
      });
      return NextResponse.json({ organization: updated });
    }

    if (action === 'register_founding_member') {
      const VALID_TIERS = new Set([
        'founding_server',
        'founding_developer',
        'founding_creator',
        'founding_community',
      ]);
      const programTier = String(body.programTier || '').trim();
      const entityName = String(body.entityName || '').trim();
      const summary = String(body.summary || '').trim().slice(0, 360);
      const rawWebsite = String(body.websiteOrLink || '').trim();
      const websiteOrLink = rawWebsite ? sanitizeHttpUrl(rawWebsite, 300) || '' : '';
      const contactHandle = String(body.contactHandle || user.handle).trim().slice(0, 80);

      if (!VALID_TIERS.has(programTier)) {
        return NextResponse.json({ error: 'Select a valid Founding Program tier.' }, { status: 400 });
      }
      if (entityName.length < 2) {
        return NextResponse.json({ error: 'Entity or studio name must be at least 2 characters.' }, { status: 400 });
      }
      if (rawWebsite && !websiteOrLink) {
        return NextResponse.json({ error: 'Website link must start with http:// or https://' }, { status: 400 });
      }

      const slugBase = entityName.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 32) || 'founding';
      const slug = `${slugBase}-${Date.now().toString().slice(-4)}`;
      const initialStatus = isGlobalModeratorOrAdmin(user.roles) ? 'approved' : 'pending_review';
      const [created] = await db
        .insert(foundingMembers)
        .values({
          userId: user.id,
          programTier,
          entityName: entityName.slice(0, 100),
          slug,
          summary,
          websiteOrLink,
          contactHandle,
          status: initialStatus,
        })
        .returning();

      await recordAuditLog({
        actorUserId: user.id,
        action: 'FOUNDING_MEMBER_ENROLLED',
        targetType: 'founding_member',
        targetId: String(created.id),
        metadata: { programTier, entityName: created.entityName, status: initialStatus },
      });

      return NextResponse.json({ foundingMember: created }, { status: 201 });
    }

    if (action === 'review_founding_member') {
      if (!isGlobalModeratorOrAdmin(user.roles)) {
        return NextResponse.json(
          { error: 'Only SIDEQUEST Moderators or Administrators can approve or reject Founding Program applications.' },
          { status: 403 }
        );
      }
      const foundingMemberId = parsePositiveInt(body.foundingMemberId);
      const nextStatus = ['approved', 'rejected'].includes(String(body.status)) ? String(body.status) : '';
      if (!foundingMemberId || !nextStatus) {
        return NextResponse.json({ error: 'Valid foundingMemberId and status (approved/rejected) required' }, { status: 400 });
      }
      const [entry] = await db
        .select()
        .from(foundingMembers)
        .where(eq(foundingMembers.id, foundingMemberId))
        .limit(1);
      if (!entry) {
        return NextResponse.json({ error: 'Founding Member application not found' }, { status: 404 });
      }
      const [updated] = await db
        .update(foundingMembers)
        .set({ status: nextStatus })
        .where(eq(foundingMembers.id, foundingMemberId))
        .returning();

      if (entry.userId && entry.userId !== user.id) {
        await db.insert(notifications).values({
          userId: entry.userId,
          type: 'founding_review',
          title:
            nextStatus === 'approved'
              ? `Founding Program Approved: ${entry.entityName}`
              : `Founding Program Update: ${entry.entityName}`,
          body:
            nextStatus === 'approved'
              ? 'Your entity is now listed in the public Founding Partners directory.'
              : String(body.note || 'Your Founding Program application was declined by a platform moderator.').slice(0, 200),
          linkPath: '/#founding',
        });
      }

      await recordAuditLog({
        actorUserId: user.id,
        action: `FOUNDING_MEMBER_${nextStatus.toUpperCase()}`,
        targetType: 'founding_member',
        targetId: String(foundingMemberId),
        metadata: { entityName: entry.entityName, status: nextStatus },
      });

      return NextResponse.json({ foundingMember: updated });
    }

    // User-scoped Integration Adapter Configuration (Never fakes live OAuth)
    if (action === 'configure_integration') {
      const provider = String(body.provider || '').trim();
      if (!provider) return NextResponse.json({ error: 'Provider required' }, { status: 400 });

      const safeConfig: Record<string, string> = {};
      if (!body.revoke && body.config && typeof body.config === 'object' && !Array.isArray(body.config)) {
        for (const [k, v] of Object.entries(body.config as Record<string, unknown>).slice(0, 20)) {
          const cleanKey = String(k).slice(0, 64);
          if (cleanKey) safeConfig[cleanKey] = String(v ?? '').slice(0, 300);
        }
      }

      const nextStatus = body.revoke ? 'disconnected' : 'configured_pending_auth';
      const existing = await db
        .select()
        .from(integrations)
        .where(and(eq(integrations.userId, user.id), eq(integrations.provider, provider)))
        .limit(1);

      if (body.revoke && existing.length > 0) {
        const oauthKeyMap: Record<string, 'discord' | 'github' | 'twitch' | undefined> = {
          'Discord OAuth2': 'discord',
          'GitHub OAuth': 'github',
          'Twitch OAuth': 'twitch',
        };
        const oauthProvider = oauthKeyMap[provider];
        if (oauthProvider) {
          await revokeOAuthProviderToken(oauthProvider, existing[0].accessToken, true);
          if (existing[0].refreshToken) {
            await revokeOAuthProviderToken(oauthProvider, existing[0].refreshToken, true);
          }
        }
      }

      let boundServerId: number | null = null;
      if (body.serverId !== undefined && body.serverId !== null && body.serverId !== '') {
        const parsedSrvId = parsePositiveInt(body.serverId);
        if (!parsedSrvId) {
          return NextResponse.json({ error: 'Invalid serverId' }, { status: 400 });
        }
        const [srvCheck] = await db.select().from(servers).where(eq(servers.id, parsedSrvId)).limit(1);
        if (!srvCheck || !(await canManageServerRow(user.id, srvCheck))) {
          return NextResponse.json(
            { error: 'Not authorized to bind integration to the selected server' },
            { status: 403 }
          );
        }
        boundServerId = parsedSrvId;
      }

      let resultRow;
      if (existing.length > 0) {
        const [updated] = await db
          .update(integrations)
          .set({
            status: nextStatus,
            providerAccountId: body.revoke ? null : existing[0].providerAccountId,
            providerUsername: body.revoke ? null : existing[0].providerUsername,
            accessToken: body.revoke ? null : existing[0].accessToken,
            refreshToken: body.revoke ? null : existing[0].refreshToken,
            scopes: Array.isArray(body.scopes) && body.scopes.length > 0 ? body.scopes : existing[0].scopes,
            config: body.revoke ? {} : Object.keys(safeConfig).length > 0 ? safeConfig : existing[0].config,
            lastError: body.revoke ? null : existing[0].lastError,
          })
          .where(eq(integrations.id, existing[0].id))
          .returning();
        resultRow = { ...updated, accessToken: undefined, refreshToken: undefined };
      } else {
        const [created] = await db
          .insert(integrations)
          .values({
            userId: user.id,
            serverId: boundServerId,
            provider,
            status: nextStatus,
            scopes: Array.isArray(body.scopes) ? body.scopes : [],
            config: safeConfig,
            dataDisclosure: String(
              body.dataDisclosure ||
                'Explicitly scoped adapter configuration. External live sync remains paused until official OAuth handshake is completed.'
            ),
          })
          .returning();
        resultRow = { ...created, accessToken: undefined, refreshToken: undefined };
      }

      await recordAuditLog({
        actorUserId: user.id,
        action: body.revoke ? 'INTEGRATION_REVOKED' : 'INTEGRATION_CONFIGURED',
        targetType: 'integration',
        targetId: provider,
      });

      return NextResponse.json({ integration: resultRow }, { status: 201 });
    }

    if (action === 'review_moderation_report') {
      const reportId = parsePositiveInt(body.reportId);
      if (!reportId) {
        return NextResponse.json({ error: 'Valid reportId required' }, { status: 400 });
      }
      const [report] = await db
        .select()
        .from(moderationReports)
        .where(eq(moderationReports.id, reportId))
        .limit(1);
      if (!report) {
        return NextResponse.json({ error: 'Moderation report not found' }, { status: 404 });
      }

      let isCommunityMod = false;
      if (report.communityId) {
        const [comm] = await db
          .select()
          .from(communities)
          .where(eq(communities.id, report.communityId))
          .limit(1);
        isCommunityMod = Boolean(comm && comm.ownerId === user.id);
        if (!isCommunityMod) {
          const [mem] = await db
            .select({ role: communityMembers.role, status: communityMembers.status })
            .from(communityMembers)
            .where(and(eq(communityMembers.communityId, report.communityId), eq(communityMembers.userId, user.id)))
            .limit(1);
          isCommunityMod = Boolean(mem && mem.status === 'active' && ['owner', 'admin', 'moderator'].includes(mem.role));
        }
      }
      const isGlobalMod = user.roles.some((r) =>
        ['SIDEQUEST Moderator', 'SIDEQUEST Administrator'].includes(r)
      );
      if (!isCommunityMod && !isGlobalMod) {
        return NextResponse.json(
          { error: 'Moderation review requires verified Community Moderator/Owner membership or Platform Moderator role.' },
          { status: 403 }
        );
      }

      const status =
        body.status === 'resolved' || body.status === 'dismissed' ? body.status : null;
      if (!status) {
        return NextResponse.json({ error: 'Status must be "resolved" or "dismissed"' }, { status: 400 });
      }
      const [updated] = await db
        .update(moderationReports)
        .set({
          status,
          reviewerId: user.id,
          resolutionNote: String(body.resolutionNote || `Reviewed by ${user.displayName}`).slice(0, 1000),
        })
        .where(eq(moderationReports.id, reportId))
        .returning();
      await recordAuditLog({
        actorUserId: user.id,
        action: 'MODERATION_REPORT_REVIEWED',
        targetType: 'moderation_report',
        targetId: String(reportId),
        metadata: {
          previousStatus: report.status,
          nextStatus: status,
          communityId: report.communityId,
          targetType: report.targetType,
          targetId: report.targetId,
          reviewerRoleScope: isGlobalMod ? 'platform_staff' : 'community_moderator',
          resolutionNote: updated.resolutionNote,
          at: new Date().toISOString(),
        },
      });
      if (report.reporterId !== user.id) {
        await db.insert(notifications).values({
          userId: report.reporterId,
          type: 'moderation_resolution',
          title: `Moderation Report ${status}`,
          body: updated.resolutionNote || `Your report was ${status} by ${user.displayName}.`,
          linkPath: report.communityId ? `/communities?community=${report.communityId}` : '/communities',
        });
      }
      return NextResponse.json({ report: updated });
    }

    // Player Pass Credential Consent & Issuance
    if (action === 'toggle_credential_consent') {
      const credentialId = parsePositiveInt(body.credentialId);
      if (!credentialId) {
        return NextResponse.json({ error: 'Valid credentialId required' }, { status: 400 });
      }
      const [cred] = await db.select().from(credentials).where(eq(credentials.id, credentialId)).limit(1);
      if (!cred || cred.userId !== user.id) {
        return NextResponse.json({ error: 'Credential not found or unauthorized' }, { status: 403 });
      }
      if (!body.revoke && cred.status === 'revoked') {
        return NextResponse.json({ error: 'Revoked credentials cannot be made visible again.' }, { status: 400 });
      }
      const nextStatus = body.revoke ? 'revoked' : cred.status;
      const nextVisible = body.revoke ? false : !cred.consentVisible;
      const [updated] = await db
        .update(credentials)
        .set({ consentVisible: nextVisible, status: nextStatus })
        .where(eq(credentials.id, credentialId))
        .returning();

      if (body.revoke) {
        await emitPlatformEvent({
          eventType: 'CredentialRevoked',
          actorId: user.id,
          entityType: 'credential',
          entityId: String(credentialId),
        });
      }
      return NextResponse.json({ credential: updated });
    }

    if (action === 'issue_credential') {
      const targetUserId = parsePositiveInt(body.targetUserId);
      const title = String(body.title || '').trim().slice(0, 120);
      if (!targetUserId || !title) {
        return NextResponse.json({ error: 'Valid targetUserId and credential title required' }, { status: 400 });
      }
      if (targetUserId === user.id) {
        return NextResponse.json(
          { error: 'Self-issuing verified credentials is not permitted.' },
          { status: 403 }
        );
      }

      const [targetUser] = await db
        .select({ id: users.id })
        .from(users)
        .where(eq(users.id, targetUserId))
        .limit(1);
      if (!targetUser) {
        return NextResponse.json({ error: 'Target user not found' }, { status: 404 });
      }

      const isGlobalMod = isGlobalModeratorOrAdmin(user.roles);
      const userScope = await resolveUserAccessScope(user.id);
      const ownsEcosystemScope =
        userScope.ownedServerIds.size > 0 ||
        userScope.moderatedCommunityIds.size > 0 ||
        userScope.orgIds.size > 0 ||
        userScope.ownedResourceIds.size > 0;

      if (!isGlobalMod && !ownsEcosystemScope) {
        return NextResponse.json(
          { error: 'Only platform moderators or owners of a registered server, community, organization, or resource can issue scoped credentials.' },
          { status: 403 }
        );
      }

      const isPlatformAdmin = user.roles.includes('SIDEQUEST Administrator');
      if (
        !isPlatformAdmin &&
        /\b(sidequest\s+official|sidequest\s+verified|platform\s+admin|administrator)\b/i.test(title)
      ) {
        return NextResponse.json(
          { error: 'Official SIDEQUEST platform titles can only be issued by platform administrators.' },
          { status: 403 }
        );
      }

      const [cred] = await db
        .insert(credentials)
        .values({
          userId: targetUserId,
          issuedByName: user.displayName,
          title,
          credentialType: String(body.credentialType || 'verified_contributor').slice(0, 60),
          scope: Array.isArray(body.scope)
            ? body.scope.slice(0, 8).map((s: unknown) => String(s).slice(0, 60))
            : ['Community Participation'],
          status: 'active',
          consentVisible: false,
        })
        .returning();

      await db.insert(notifications).values({
        userId: targetUserId,
        type: 'credential_issued',
        title: `Credential issued: ${title}`,
        body: 'Accept or manage visibility on your Player Pass.',
        linkPath: '/profile',
      });

      await emitPlatformEvent({
        eventType: 'CredentialIssued',
        actorId: user.id,
        entityType: 'credential',
        entityId: String(cred.id),
      });
      return NextResponse.json({ credential: cred }, { status: 201 });
    }

    if (action === 'mark_notifications_read') {
      const hasNotifId =
        body.notificationId !== undefined && body.notificationId !== null && body.notificationId !== '';
      const notifId = hasNotifId ? parsePositiveInt(body.notificationId) : null;
      if (hasNotifId && !notifId) {
        return NextResponse.json({ error: 'Invalid notificationId' }, { status: 400 });
      }
      if (notifId) {
        await db
          .update(notifications)
          .set({ isRead: true })
          .where(and(eq(notifications.id, notifId), eq(notifications.userId, user.id)));
      } else {
        await db
          .update(notifications)
          .set({ isRead: true })
          .where(eq(notifications.userId, user.id));
      }
      return NextResponse.json({ ok: true });
    }

    if (action === 'clear_read_notifications') {
      await db
        .delete(notifications)
        .where(and(eq(notifications.userId, user.id), eq(notifications.isRead, true)));
      return NextResponse.json({ ok: true });
    }

    if (action === 'delete_campaign') {
      const campaignId = parsePositiveInt(body.campaignId);
      if (!campaignId) return NextResponse.json({ error: 'Valid campaignId required' }, { status: 400 });
      const [existing] = await db.select().from(campaigns).where(eq(campaigns.id, campaignId)).limit(1);
      if (!existing) return NextResponse.json({ error: 'Campaign not found' }, { status: 404 });
      if (existing.creatorId !== user.id && !isGlobalModeratorOrAdmin(user.roles)) {
        return NextResponse.json(
          { error: 'Only the campaign creator or platform moderators can delete this campaign' },
          { status: 403 }
        );
      }
      await db.update(obsStreamSessions).set({ campaignId: null }).where(eq(obsStreamSessions.campaignId, campaignId));
      await db.delete(campaignSubmissions).where(eq(campaignSubmissions.campaignId, campaignId));
      await db.delete(campaigns).where(eq(campaigns.id, campaignId));
      await recordAuditLog({
        actorUserId: user.id,
        action: 'CAMPAIGN_DELETED',
        targetType: 'campaign',
        targetId: String(campaignId),
      });
      return NextResponse.json({ deleted: true, campaignId });
    }

    if (action === 'delete_asset_project') {
      const assetProjectId = parsePositiveInt(body.assetProjectId || body.projectId);
      if (!assetProjectId) return NextResponse.json({ error: 'Valid assetProjectId required' }, { status: 400 });
      const [existing] = await db
        .select()
        .from(assetProjects)
        .where(eq(assetProjects.id, assetProjectId))
        .limit(1);
      if (!existing) return NextResponse.json({ error: '3D asset project not found' }, { status: 404 });
      if (!(await canManageAssetRow(user.id, existing)) && !isGlobalModeratorOrAdmin(user.roles)) {
        return NextResponse.json(
          { error: 'Only the asset project owner or platform moderators can delete this project' },
          { status: 403 }
        );
      }
      await db.update(issues).set({ assetProjectId: null }).where(eq(issues.assetProjectId, assetProjectId));
      await db.delete(resourceAssetLinks).where(eq(resourceAssetLinks.assetProjectId, assetProjectId));
      await db.delete(assetReviews).where(eq(assetReviews.assetProjectId, assetProjectId));
      await db.delete(assetCollaborators).where(eq(assetCollaborators.assetProjectId, assetProjectId));
      await db.delete(blenderAssetVersions).where(eq(blenderAssetVersions.assetProjectId, assetProjectId));
      await db.delete(assetProjects).where(eq(assetProjects.id, assetProjectId));
      await recordAuditLog({
        actorUserId: user.id,
        action: 'ASSET_PROJECT_DELETED',
        targetType: 'asset_project',
        targetId: String(assetProjectId),
      });
      return NextResponse.json({ deleted: true, assetProjectId });
    }

    return NextResponse.json({ error: 'Unsupported action' }, { status: 400 });
  } catch (err) {
    if (err instanceof SecretConfigurationError) {
      return NextResponse.json(
        { error: 'Agent webhook signing secret key is not configured in this environment.' },
        { status: 503 }
      );
    }
    if (classifyDatabaseSetupError(err)) {
      return NextResponse.json(
        { error: 'Supabase PostgreSQL setup is pending.', setupRequired: true },
        { status: 503 }
      );
    }
    logRouteError('Ecosystem POST failed', err);
    return NextResponse.json({ error: 'Failed to process action' }, { status: 500 });
  }
}
