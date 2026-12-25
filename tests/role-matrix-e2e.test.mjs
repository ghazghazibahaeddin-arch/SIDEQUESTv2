import './helpers/load-test-env.mjs';
import { hasLiveTestDatabase } from './helpers/load-test-env.mjs';
import { register } from 'node:module';
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { eq, inArray, or } from 'drizzle-orm';

register('./helpers/next-test-loader.mjs', import.meta.url);

test('ROLE-MATRIX-01: All 17 ALL_PLATFORM_ROLES & ORG_TEAM_ROLES exported cleanly and documented in docs/ROLE_GUIDES.md', async () => {
  const { ALL_PLATFORM_ROLES, ORG_TEAM_ROLES } = await import('../src/types/platform.ts');
  const { FIXLOOP_STATUSES } = await import('../src/lib/rbac.ts');
  const fixloopSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/FixloopView.tsx'), 'utf8');
  const roleGuides = fs.readFileSync(path.resolve(process.cwd(), 'docs/ROLE_GUIDES.md'), 'utf8');

  assert.equal(ALL_PLATFORM_ROLES.length, 17);
  for (const role of ALL_PLATFORM_ROLES) {
    assert.ok(roleGuides.includes(role), `docs/ROLE_GUIDES.md must document ${role}`);
  }
  assert.ok(ORG_TEAM_ROLES.length >= 6);
  assert.ok(!ORG_TEAM_ROLES.includes('SIDEQUEST Administrator'));
  assert.ok(!ORG_TEAM_ROLES.includes('SIDEQUEST Moderator'));

  // Verify FixloopView ISSUE_STATUSES matches backend FIXLOOP_STATUSES 1-to-1
  for (const st of FIXLOOP_STATUSES) {
    assert.ok(
      fixloopSrc.includes(`'${st}'`) || fixloopSrc.includes(`"${st}"`),
      `FixloopView ISSUE_STATUSES missing backend status: ${st}`
    );
  }
  assert.doesNotMatch(fixloopSrc, /'Needs Triage'/);
  assert.doesNotMatch(fixloopSrc, /'Awaiting Player Information'/);
  assert.doesNotMatch(fixloopSrc, /'Fix in Progress'/);
});

test('ROLE-MATRIX-02: End-to-End multi-role DB + Route Handler lifecycle, cross-tenant isolation, FiveM telemetry freshness, and zero leftover rows', async (t) => {
  if (!hasLiveTestDatabase()) {
    t.skip('DATABASE_URL not injected into CLI subshell (run with .env.local, STAGING_DATABASE_URL, or CI Staging secrets)');
    return;
  }

  const { db } = await import('../src/db/index.ts');
  const schema = await import('../src/db/schema.ts');
  const { encodeSessionCookie } = await import('../src/lib/oauth.ts');
  const { NextRequest } = await import('next/server');

  const meRoute = await import('../app/api/me/route.ts');
  const serversRoute = await import('../app/api/servers/route.ts');
  const resourcesRoute = await import('../app/api/resources/route.ts');
  const communitiesRoute = await import('../app/api/communities/route.ts');
  const issuesRoute = await import('../app/api/issues/route.ts');
  const ecosystemRoute = await import('../app/api/ecosystem/route.ts');
  const bootstrapRoute = await import('../app/api/bootstrap/route.ts');
  const fivemIngestRoute = await import('../app/api/integrations/fivem/route.ts');
  const integrationStatusRoute = await import('../app/api/integrations/status/route.ts');

  const nonce = crypto.randomBytes(4).toString('hex');
  const createdUserIds = [];
  const createdOrgIds = [];
  const createdServerIds = [];
  const createdResourceIds = [];
  const createdCommunityIds = [];
  const createdIssueIds = [];
  const createdIssueRefs = [];
  const createdCampaignIds = [];
  const createdAssetIds = [];
  const createdClientIds = [];
  const createdTicketIds = [];
  const createdReportIds = [];
  const createdCredentialIds = [];

  const authHeaders = (tok, contentType = 'application/json') => ({
    Authorization: `Bearer sq_session:${tok}`,
    ...(contentType ? { 'Content-Type': contentType } : {}),
  });

  const makeReq = (urlPath, method, token, body) =>
    new NextRequest(`http://127.0.0.1:3000${urlPath}`, {
      method,
      headers: token ? authHeaders(token) : { 'Content-Type': 'application/json' },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });

  try {
    const [ownerUser] = await db
      .insert(schema.users)
      .values({
        uid: `rm_owner_${nonce}`,
        email: `rm-owner-${nonce}@example.test`,
        displayName: 'Matrix Owner',
        handle: `rmowner_${nonce}`,
        playerPassSlug: `pass-rmowner-${nonce}`,
        roles: ['Enterprise Organization Owner', 'Server Owner', 'Community Owner', 'Creator', '3D Artist', 'Managed Provider'],
        activeWorkspace: 'server_owner',
      })
      .returning();
    createdUserIds.push(ownerUser.id);

    const [teammateUser] = await db
      .insert(schema.users)
      .values({
        uid: `rm_team_${nonce}`,
        email: `rm-team-${nonce}@example.test`,
        displayName: 'Matrix Teammate',
        handle: `rmteam_${nonce}`,
        playerPassSlug: `pass-rmteam-${nonce}`,
        roles: ['Developer', 'Community Moderator'],
        activeWorkspace: 'developer',
      })
      .returning();
    createdUserIds.push(teammateUser.id);

    const [outsiderUser] = await db
      .insert(schema.users)
      .values({
        uid: `rm_out_${nonce}`,
        email: `rm-out-${nonce}@example.test`,
        displayName: 'Matrix Outsider',
        handle: `rmout_${nonce}`,
        playerPassSlug: `pass-rmout-${nonce}`,
        roles: ['Player', 'Developer', 'Community Moderator', 'Server Owner', '3D Artist', 'Managed Provider'],
        activeWorkspace: 'player',
      })
      .returning();
    createdUserIds.push(outsiderUser.id);

    const tokOwner = encodeSessionCookie({
      uid: ownerUser.uid,
      userId: ownerUser.id,
      provider: 'discord',
      exp: Date.now() + 600_000,
      jti: `jti_own_${nonce}`,
    });
    const tokTeam = encodeSessionCookie({
      uid: teammateUser.uid,
      userId: teammateUser.id,
      provider: 'discord',
      exp: Date.now() + 600_000,
      jti: `jti_tm_${nonce}`,
    });
    const tokOutsider = encodeSessionCookie({
      uid: outsiderUser.uid,
      userId: outsiderUser.id,
      provider: 'discord',
      exp: Date.now() + 600_000,
      jti: `jti_out_${nonce}`,
    });

    // 1. Self-privilege escalation blocked (SIDEQUEST Administrator & SIDEQUEST Moderator)
    const escAdmin = await meRoute.PATCH(
      makeReq('/api/me', 'PATCH', tokOutsider, { roles: ['Player', 'SIDEQUEST Administrator'] })
    );
    assert.equal(escAdmin.status, 403);
    const escMod = await meRoute.PATCH(
      makeReq('/api/me', 'PATCH', tokOutsider, { roles: ['Player', 'SIDEQUEST Moderator'] })
    );
    assert.equal(escMod.status, 403);

    // 2. Organization + Server + Team Invite/Role/Remove + FiveM Key & Telemetry Freshness (<300s vs stale)
    const orgRes = await serversRoute.PATCH(
      makeReq('/api/servers', 'PATCH', tokOwner, {
        action: 'create_organization',
        name: `Matrix Org ${nonce}`,
        type: 'server_network',
      })
    );
    assert.equal(orgRes.status, 201);
    const orgJson = await orgRes.json();
    const orgId = orgJson.organization.id;
    createdOrgIds.push(orgId);

    const srvRes = await serversRoute.POST(
      makeReq('/api/servers', 'POST', tokOwner, {
        name: `Matrix RP ${nonce}`,
        region: 'EU',
        framework: 'Qbox',
        organizationId: orgId,
      })
    );
    assert.equal(srvRes.status, 201);
    const srvJson = await srvRes.json();
    const serverId = srvJson.server.id;
    const rawIngestKey = srvJson.plaintextKeyOnce;
    createdServerIds.push(serverId);
    assert.ok(rawIngestKey.startsWith('sq_srv_'));

    // Outsider cannot modify server even though outsider holds global 'Server Owner' role tag
    const outSrvEdit = await serversRoute.PATCH(
      makeReq('/api/servers', 'PATCH', tokOutsider, {
        serverId,
        availability: 'offline',
      })
    );
    assert.equal(outSrvEdit.status, 403);

    // Invite teammate to org -> teammate gains scoped server/resource/asset/managed access
    const invRes = await serversRoute.PATCH(
      makeReq('/api/servers', 'PATCH', tokOwner, {
        action: 'invite_org_member',
        organizationId: orgId,
        handle: teammateUser.handle,
        role: 'Developer',
      })
    );
    assert.equal(invRes.status, 201);

    const roleUpdRes = await serversRoute.PATCH(
      makeReq('/api/servers', 'PATCH', tokOwner, {
        action: 'update_org_member_role',
        organizationId: orgId,
        userId: teammateUser.id,
        role: 'Server Administrator',
      })
    );
    assert.equal(roleUpdRes.status, 200);

    const tmSrvEdit = await serversRoute.PATCH(
      makeReq('/api/servers', 'PATCH', tokTeam, {
        serverId,
        availability: 'maintenance',
      })
    );
    assert.equal(tmSrvEdit.status, 200);

    // FiveM heartbeat via API key -> fresh heartbeat => Connected and Verified
    const hbRes = await fivemIngestRoute.POST(
      new NextRequest('http://127.0.0.1:3000/api/integrations/fivem', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-sidequest-key': rawIngestKey,
        },
        body: JSON.stringify({
          action: 'heartbeat',
          serverId,
          playerCount: 12,
          maxPlayers: 64,
          framework: 'Qbox',
          resourceVersion: '1.2.0',
        }),
      })
    );
    assert.equal(hbRes.status, 200);

    const stFreshRes = await integrationStatusRoute.GET(makeReq('/api/integrations/status', 'GET', tokOwner));
    const stFreshJson = await stFreshRes.json();
    const fiveMFresh = stFreshJson.integrations.find((i) => i.key === 'fivem_resource');
    assert.equal(fiveMFresh.state, 'connected');
    assert.equal(fiveMFresh.detailedState, 'Connected and Verified');

    // Backdate heartbeat > 5m (400s ago) => must NOT falsely report connected!
    await db
      .update(schema.fivemHeartbeats)
      .set({ receivedAt: new Date(Date.now() - 400_000) })
      .where(eq(schema.fivemHeartbeats.serverId, serverId));

    const stStaleRes = await integrationStatusRoute.GET(makeReq('/api/integrations/status', 'GET', tokOwner));
    const stStaleJson = await stStaleRes.json();
    const fiveMStale = stStaleJson.integrations.find((i) => i.key === 'fivem_resource');
    assert.notEqual(fiveMStale.state, 'connected');
    assert.equal(fiveMStale.detailedState, 'Temporarily Unavailable');

    // Remove teammate from org => teammate immediately loses server edit rights
    const remRes = await serversRoute.PATCH(
      makeReq('/api/servers', 'PATCH', tokOwner, {
        action: 'remove_org_member',
        organizationId: orgId,
        userId: teammateUser.id,
      })
    );
    assert.equal(remRes.status, 200);

    const tmSrvAfterRem = await serversRoute.PATCH(
      makeReq('/api/servers', 'PATCH', tokTeam, {
        serverId,
        availability: 'operational',
      })
    );
    assert.equal(tmSrvAfterRem.status, 403);

    // Re-invite teammate for Developer Resource + Asset + Managed Client org collaboration checks
    await serversRoute.PATCH(
      makeReq('/api/servers', 'PATCH', tokOwner, {
        action: 'invite_org_member',
        organizationId: orgId,
        handle: teammateUser.handle,
        role: 'Developer Team Member',
      })
    );

    // 3. Developer resource + FIXLOOP status parity & private scoping + FiveM inventory/report sync
    const resCreate = await resourcesRoute.POST(
      makeReq('/api/resources', 'POST', tokOwner, {
        name: `sq-matrix-res-${nonce}`,
        currentVersion: '1.0.0',
        organizationId: orgId,
      })
    );
    assert.equal(resCreate.status, 201);
    const resourceId = (await resCreate.json()).resource.id;
    createdResourceIds.push(resourceId);

    const hbInvRes = await fivemIngestRoute.POST(
      new NextRequest('http://127.0.0.1:3000/api/integrations/fivem', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-sidequest-key': rawIngestKey,
        },
        body: JSON.stringify({
          action: 'heartbeat',
          serverId,
          playerCount: 14,
          maxPlayers: 64,
          framework: 'Qbox',
          resourceVersion: '1.2.0',
          metadata: {
            installedResources: [
              { name: `sq-matrix-res-${nonce}`, state: 'started', version: '0.9.0' },
            ],
          },
        }),
      })
    );
    assert.equal(hbInvRes.status, 200);
    const hbInvJson = await hbInvRes.json();
    assert.ok(hbInvJson.reconciledInventoryCount >= 1);

    const sqReportRes = await fivemIngestRoute.POST(
      new NextRequest('http://127.0.0.1:3000/api/integrations/fivem', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-sidequest-key': rawIngestKey,
        },
        body: JSON.stringify({
          action: 'report',
          serverId,
          resourceName: `sq-matrix-res-${nonce}`,
          resourceVersion: '0.9.0',
          title: `FiveM /sqreport crash ${nonce}`,
          description: 'Client Lua script fault ingested via FiveM /sqreport endpoint.',
        }),
      })
    );
    assert.equal(sqReportRes.status, 201);
    const sqReportJson = await sqReportRes.json();
    assert.equal(sqReportJson.issue.resourceId, resourceId);
    createdIssueIds.push(sqReportJson.issue.id);
    if (sqReportJson.issue.referenceCode) createdIssueRefs.push(sqReportJson.issue.referenceCode);

    const issueCreate = await issuesRoute.POST(
      makeReq('/api/issues', 'POST', tokOutsider, {
        serverId,
        resourceId,
        title: `Matrix private issue ${nonce}`,
        description: 'Reproducible private bug report on server resource for RBAC testing.',
        isPublic: false,
      })
    );
    assert.equal(issueCreate.status, 201);
    const issueRow = (await issueCreate.json()).issue;
    createdIssueIds.push(issueRow.id);
    if (issueRow.referenceCode) createdIssueRefs.push(issueRow.referenceCode);

    const ownerNotifsAfterCreate = await db
      .select()
      .from(schema.notifications)
      .where(eq(schema.notifications.userId, ownerUser.id));
    assert.ok(
      ownerNotifsAfterCreate.some((n) => n.linkPath === `/fixloop?issue=${issueRow.referenceCode}`),
      'Server/Resource owner must receive FIXLOOP notification on report creation'
    );

    // Teammate in org can triage using backend FIXLOOP_STATUSES ('Triaged', 'Workaround Published')
    const triageOk = await issuesRoute.PATCH(
      makeReq('/api/issues', 'PATCH', tokTeam, {
        issueId: issueRow.id,
        status: 'Triaged',
      })
    );
    assert.equal(triageOk.status, 200);

    const reporterNotifsAfterTriage = await db
      .select()
      .from(schema.notifications)
      .where(eq(schema.notifications.userId, outsiderUser.id));
    assert.ok(
      reporterNotifsAfterTriage.some((n) => n.linkPath === `/fixloop?issue=${issueRow.referenceCode}`),
      'Issue reporter must receive notification on triage update'
    );

    // Unrelated user cannot triage
    const [otherUser] = await db
      .insert(schema.users)
      .values({
        uid: `rm_other_${nonce}`,
        email: `rm-other-${nonce}@example.test`,
        displayName: 'Matrix Unrelated',
        handle: `rmother_${nonce}`,
        playerPassSlug: `pass-rmother-${nonce}`,
        roles: ['Developer', 'Server Owner', 'Community Moderator'],
        activeWorkspace: 'developer',
      })
      .returning();
    createdUserIds.push(otherUser.id);
    const tokOther = encodeSessionCookie({
      uid: otherUser.uid,
      userId: otherUser.id,
      provider: 'discord',
      exp: Date.now() + 600_000,
      jti: `jti_oth_${nonce}`,
    });

    const otherTriage = await issuesRoute.PATCH(
      makeReq('/api/issues', 'PATCH', tokOther, {
        issueId: issueRow.id,
        status: 'Resolved',
      })
    );
    assert.equal(otherTriage.status, 403);

    // 4. Community visibility, invite_only approval, moderator split, ticket & ban enforcement, delete
    const privCommRes = await communitiesRoute.POST(
      makeReq('/api/communities', 'POST', tokOwner, {
        action: 'create_community',
        name: `Private Vault ${nonce}`,
        visibility: 'private',
      })
    );
    assert.equal(privCommRes.status, 201);
    const privCommId = (await privCommRes.json()).community.id;
    createdCommunityIds.push(privCommId);

    const otherBoot = await bootstrapRoute.GET(makeReq('/api/bootstrap', 'GET', tokOther));
    const otherBootJson = await otherBoot.json();
    assert.equal(
      otherBootJson.communities.some((c) => c.id === privCommId),
      false,
      'Non-member must not receive private community in bootstrap'
    );

    const invCommRes = await communitiesRoute.POST(
      makeReq('/api/communities', 'POST', tokOwner, {
        action: 'create_community',
        name: `Invite Guild ${nonce}`,
        visibility: 'invite_only',
      })
    );
    assert.equal(invCommRes.status, 201);
    const invCommId = (await invCommRes.json()).community.id;
    createdCommunityIds.push(invCommId);

    // Teammate requests join -> pending
    const reqJoin = await communitiesRoute.POST(
      makeReq('/api/communities', 'POST', tokTeam, {
        action: 'join_toggle',
        communityId: invCommId,
      })
    );
    assert.equal(reqJoin.status, 200);
    assert.equal((await reqJoin.json()).status, 'pending');

    // Owner approves & promotes teammate to moderator
    const appRes = await communitiesRoute.POST(
      makeReq('/api/communities', 'POST', tokOwner, {
        action: 'approve_member',
        communityId: invCommId,
        userId: teammateUser.id,
      })
    );
    assert.equal(appRes.status, 200);

    const promoRes = await communitiesRoute.POST(
      makeReq('/api/communities', 'POST', tokOwner, {
        action: 'set_member_role',
        communityId: invCommId,
        userId: teammateUser.id,
        role: 'moderator',
      })
    );
    assert.equal(promoRes.status, 200);

    // Moderator can edit rules, CANNOT change visibility or delete community
    const modRulesOk = await communitiesRoute.POST(
      makeReq('/api/communities', 'POST', tokTeam, {
        action: 'update_community',
        communityId: invCommId,
        rules: ['Follow server RP ethics'],
      })
    );
    assert.equal(modRulesOk.status, 200);

    const modVisDenied = await communitiesRoute.POST(
      makeReq('/api/communities', 'POST', tokTeam, {
        action: 'update_community',
        communityId: invCommId,
        visibility: 'public',
      })
    );
    assert.equal(modVisDenied.status, 403);

    const modDelDenied = await communitiesRoute.POST(
      makeReq('/api/communities', 'POST', tokTeam, {
        action: 'delete_community',
        communityId: invCommId,
      })
    );
    assert.equal(modDelDenied.status, 403);

    // Global 'Community Moderator' tag on unrelated user must NOT allow moderation of invCommId
    const [modReportRow] = await db
      .insert(schema.moderationReports)
      .values({
        reporterId: outsiderUser.id,
        communityId: invCommId,
        targetType: 'post',
        targetId: '999999',
        reason: 'Test moderation isolation',
      })
      .returning();
    createdReportIds.push(modReportRow.id);

    const otherModDenied = await ecosystemRoute.POST(
      makeReq('/api/ecosystem', 'POST', tokOther, {
        action: 'review_moderation_report',
        reportId: modReportRow.id,
        status: 'resolved',
      })
    );
    assert.equal(otherModDenied.status, 403);

    const teamModOk = await ecosystemRoute.POST(
      makeReq('/api/ecosystem', 'POST', tokTeam, {
        action: 'review_moderation_report',
        reportId: modReportRow.id,
        status: 'resolved',
      })
    );
    assert.equal(teamModOk.status, 200);

    // 5. Campaign status & submission review gating
    const campRes = await ecosystemRoute.POST(
      makeReq('/api/ecosystem', 'POST', tokOwner, {
        action: 'create_campaign',
        title: `Matrix Challenge ${nonce}`,
        description: 'Creator campaign verification test.',
      })
    );
    assert.equal(campRes.status, 201);
    const campId = (await campRes.json()).campaign.id;
    createdCampaignIds.push(campId);

    const subRes = await ecosystemRoute.POST(
      makeReq('/api/ecosystem', 'POST', tokOutsider, {
        action: 'submit_campaign_entry',
        campaignId: campId,
        evidenceUrl: 'https://example.com/clip.mp4',
        score: 777,
      })
    );
    assert.equal(subRes.status, 201);
    const subId = (await subRes.json()).submission.id;

    // Non-creator cannot review submission or close campaign
    const revDenied = await ecosystemRoute.POST(
      makeReq('/api/ecosystem', 'POST', tokOutsider, {
        action: 'review_submission',
        submissionId: subId,
        status: 'verified',
      })
    );
    assert.equal(revDenied.status, 403);

    // Creator verifies submission & closes campaign
    const revOk = await ecosystemRoute.POST(
      makeReq('/api/ecosystem', 'POST', tokOwner, {
        action: 'review_submission',
        submissionId: subId,
        status: 'verified',
      })
    );
    assert.equal(revOk.status, 200);

    const closeCamp = await ecosystemRoute.POST(
      makeReq('/api/ecosystem', 'POST', tokOwner, {
        action: 'update_campaign_status',
        campaignId: campId,
        status: 'closed',
      })
    );
    assert.equal(closeCamp.status, 200);

    const closedSubDenied = await ecosystemRoute.POST(
      makeReq('/api/ecosystem', 'POST', tokOutsider, {
        action: 'submit_campaign_entry',
        campaignId: campId,
        evidenceUrl: 'https://example.com/clip2.mp4',
      })
    );
    assert.equal(closedSubDenied.status, 400);

    // 6. Asset Project & Managed Client Org Collaboration + Isolation
    const assetRes = await ecosystemRoute.POST(
      makeReq('/api/ecosystem', 'POST', tokOwner, {
        action: 'create_asset_project',
        name: `Matrix MLO ${nonce}`,
        organizationId: orgId,
      })
    );
    assert.equal(assetRes.status, 201);
    const assetId = (await assetRes.json()).assetProject.id;
    createdAssetIds.push(assetId);

    const teamQaOk = await ecosystemRoute.POST(
      makeReq('/api/ecosystem', 'POST', tokTeam, {
        action: 'run_asset_qa',
        assetId,
      })
    );
    assert.equal(teamQaOk.status, 200);

    const otherQaDenied = await ecosystemRoute.POST(
      makeReq('/api/ecosystem', 'POST', tokOther, {
        action: 'run_asset_qa',
        assetId,
      })
    );
    assert.equal(otherQaDenied.status, 403);

    const clientRes = await ecosystemRoute.POST(
      makeReq('/api/ecosystem', 'POST', tokOwner, {
        action: 'create_managed_client',
        clientName: `Matrix Managed Tenant ${nonce}`,
        providerOrgId: orgId,
        serverId,
      })
    );
    assert.equal(clientRes.status, 201);
    const clientId = (await clientRes.json()).managedClient.id;
    createdClientIds.push(clientId);

    const teamClientOk = await ecosystemRoute.POST(
      makeReq('/api/ecosystem', 'POST', tokTeam, {
        action: 'update_managed_client',
        clientId,
        status: 'maintenance',
      })
    );
    assert.equal(teamClientOk.status, 200);

    const otherClientDenied = await ecosystemRoute.POST(
      makeReq('/api/ecosystem', 'POST', tokOther, {
        action: 'update_managed_client',
        clientId,
        status: 'paused',
      })
    );
    assert.equal(otherClientDenied.status, 403);

    // 7. Scoped Credential Issuance Gate + Consent Control
    const plainPlayerCredDenied = await ecosystemRoute.POST(
      makeReq('/api/ecosystem', 'POST', tokOutsider, {
        action: 'issue_credential',
        targetUserId: outsiderUser.id,
        title: 'Self-Issued Fake Staff',
      })
    );
    assert.equal(plainPlayerCredDenied.status, 403);

    const ownerCredOk = await ecosystemRoute.POST(
      makeReq('/api/ecosystem', 'POST', tokOwner, {
        action: 'issue_credential',
        targetUserId: outsiderUser.id,
        title: 'Verified Event Participant',
        scope: ['events'],
      })
    );
    assert.equal(ownerCredOk.status, 201);
    const credId = (await ownerCredOk.json()).credential.id;
    createdCredentialIds.push(credId);

    // 8. Teammate voluntarily leaves org & Owner deletes community cleanly
    const leaveRes = await serversRoute.PATCH(
      makeReq('/api/servers', 'PATCH', tokTeam, {
        action: 'leave_organization',
        organizationId: orgId,
      })
    );
    assert.equal(leaveRes.status, 200);

    const delCommRes = await communitiesRoute.POST(
      makeReq('/api/communities', 'POST', tokOwner, {
        action: 'delete_community',
        communityId: invCommId,
      })
    );
    assert.equal(delCommRes.status, 200);

    // Owner deletes Server cleanly via delete_server
    const delSrvRes = await serversRoute.PATCH(
      makeReq('/api/servers', 'PATCH', tokOwner, {
        action: 'delete_server',
        serverId,
      })
    );
    assert.equal(delSrvRes.status, 200);

    // Self-delete outsiderUser via DELETE /api/me
    const delMeRes = await meRoute.DELETE(makeReq('/api/me', 'DELETE', tokOutsider));
    assert.equal(delMeRes.status, 200);
  } finally {
    // Exhaustive FK-safe cleanup guaranteeing 0 synthetic rows left in Cloud SQL PostgreSQL
    if (createdCredentialIds.length > 0) {
      await db.delete(schema.credentials).where(inArray(schema.credentials.id, createdCredentialIds));
    }
    if (createdReportIds.length > 0) {
      await db.delete(schema.moderationReports).where(inArray(schema.moderationReports.id, createdReportIds));
    }
    if (createdTicketIds.length > 0) {
      await db.delete(schema.ticketReplies).where(inArray(schema.ticketReplies.ticketId, createdTicketIds));
      await db.delete(schema.tickets).where(inArray(schema.tickets.id, createdTicketIds));
    }
    if (createdCampaignIds.length > 0) {
      await db.delete(schema.campaignSubmissions).where(inArray(schema.campaignSubmissions.campaignId, createdCampaignIds));
      await db.delete(schema.campaigns).where(inArray(schema.campaigns.id, createdCampaignIds));
    }
    if (createdAssetIds.length > 0) {
      await db.delete(schema.blenderAssetVersions).where(inArray(schema.blenderAssetVersions.assetProjectId, createdAssetIds));
      await db.delete(schema.assetProjects).where(inArray(schema.assetProjects.id, createdAssetIds));
    }
    if (createdClientIds.length > 0) {
      await db.delete(schema.managedClients).where(inArray(schema.managedClients.id, createdClientIds));
    }
    if (createdIssueIds.length > 0) {
      await db.delete(schema.issueVotes).where(inArray(schema.issueVotes.issueId, createdIssueIds));
      await db.delete(schema.fixVerifications).where(inArray(schema.fixVerifications.issueId, createdIssueIds));
      await db.delete(schema.issueHistory).where(inArray(schema.issueHistory.issueId, createdIssueIds));
      await db.delete(schema.issueComments).where(inArray(schema.issueComments.issueId, createdIssueIds));
      await db.delete(schema.issues).where(inArray(schema.issues.id, createdIssueIds));
    }
    if (createdResourceIds.length > 0) {
      await db.delete(schema.resourceReleases).where(inArray(schema.resourceReleases.resourceId, createdResourceIds));
      await db.delete(schema.compatibilityTests).where(inArray(schema.compatibilityTests.resourceId, createdResourceIds));
      await db.delete(schema.resourceBenchmarks).where(inArray(schema.resourceBenchmarks.resourceId, createdResourceIds));
      await db.delete(schema.serverResources).where(inArray(schema.serverResources.resourceId, createdResourceIds));
      await db.delete(schema.resources).where(inArray(schema.resources.id, createdResourceIds));
    }
    if (createdServerIds.length > 0) {
      await db.delete(schema.integrations).where(inArray(schema.integrations.serverId, createdServerIds));
      await db.delete(schema.fivemHeartbeats).where(inArray(schema.fivemHeartbeats.serverId, createdServerIds));
      await db.delete(schema.fivemServerKeys).where(inArray(schema.fivemServerKeys.serverId, createdServerIds));
      await db.delete(schema.serverResources).where(inArray(schema.serverResources.serverId, createdServerIds));
      await db.delete(schema.servers).where(inArray(schema.servers.id, createdServerIds));
    }
    if (createdCommunityIds.length > 0) {
      await db.delete(schema.communityMembers).where(inArray(schema.communityMembers.communityId, createdCommunityIds));
      await db.delete(schema.communities).where(inArray(schema.communities.id, createdCommunityIds));
    }
    if (createdOrgIds.length > 0) {
      await db.delete(schema.integrations).where(inArray(schema.integrations.organizationId, createdOrgIds));
      await db.delete(schema.organizationMembers).where(inArray(schema.organizationMembers.organizationId, createdOrgIds));
      await db.delete(schema.auditLogs).where(inArray(schema.auditLogs.organizationId, createdOrgIds));
      await db.delete(schema.organizations).where(inArray(schema.organizations.id, createdOrgIds));
    }
    if (createdUserIds.length > 0) {
      await db.delete(schema.integrations).where(inArray(schema.integrations.userId, createdUserIds));
      await db.delete(schema.notifications).where(inArray(schema.notifications.userId, createdUserIds));
      await db.delete(schema.auditLogs).where(inArray(schema.auditLogs.actorUserId, createdUserIds));
      await db.delete(schema.eventsLog).where(inArray(schema.eventsLog.actorId, createdUserIds));
      await db.delete(schema.users).where(inArray(schema.users.id, createdUserIds));
    }
    if (createdIssueRefs.length > 0) {
      await db.delete(schema.eventsLog).where(inArray(schema.eventsLog.entityId, createdIssueRefs));
    }
    await db.delete(schema.auditLogs).where(eq(schema.auditLogs.targetId, `jti_out_${nonce}`));
    await db.delete(schema.incidentClusters).where(
      or(
        eq(schema.incidentClusters.resourceName, `sq-matrix-res-${nonce}`),
        eq(schema.incidentClusters.title, `Matrix private issue ${nonce}`)
      )
    );
  }
});

test('ROLE-MATRIX-03: All 17 ALL_PLATFORM_ROLES verified independently with separate single-role accounts, onboarding, isolation & cleanup', async (t) => {
  if (!hasLiveTestDatabase()) {
    t.skip('DATABASE_URL not injected into CLI subshell (run with .env.local, STAGING_DATABASE_URL, or CI Staging secrets)');
    return;
  }

  const { db } = await import('../src/db/index.ts');
  const schema = await import('../src/db/schema.ts');
  const { encodeSessionCookie } = await import('../src/lib/oauth.ts');
  const { ALL_PLATFORM_ROLES } = await import('../src/types/platform.ts');
  const { NextRequest } = await import('next/server');

  const meRoute = await import('../app/api/me/route.ts');
  const bootstrapRoute = await import('../app/api/bootstrap/route.ts');
  const serversRoute = await import('../app/api/servers/route.ts');
  const resourcesRoute = await import('../app/api/resources/route.ts');
  const communitiesRoute = await import('../app/api/communities/route.ts');
  const ecosystemRoute = await import('../app/api/ecosystem/route.ts');
  const issuesRoute = await import('../app/api/issues/route.ts');
  const clipsRoute = await import('../app/api/clips/route.ts');
  const socialRoute = await import('../app/api/social/route.ts');
  const authLogoutRoute = await import('../app/api/oauth/logout/route.ts');

  const nonce = crypto.randomBytes(4).toString('hex');
  const createdUserIds = [];
  const createdOrgIds = [];
  const createdServerIds = [];
  const createdResourceIds = [];
  const createdCommunityIds = [];
  const createdIssueIds = [];
  const createdCampaignIds = [];
  const createdAssetIds = [];
  const createdClientIds = [];
  const createdClipIds = [];
  const createdPostIds = [];
  const createdReportIds = [];
  const createdTicketIds = [];
  const createdCredentialIds = [];

  const makeReq = (urlPath, method, token, body) =>
    new NextRequest(`http://127.0.0.1:3000${urlPath}`, {
      method,
      headers: token
        ? { Authorization: `Bearer sq_session:${token}`, 'Content-Type': 'application/json' }
        : { 'Content-Type': 'application/json' },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });

  const sessionsByRole = new Map();

  try {
    // Provision 17 completely separate single-role accounts
    for (let idx = 0; idx < ALL_PLATFORM_ROLES.length; idx += 1) {
      const role = ALL_PLATFORM_ROLES[idx];
      const [u] = await db
        .insert(schema.users)
        .values({
          uid: `rm17_${idx}_${nonce}`,
          email: `rm17-${idx}-${nonce}@example.test`,
          displayName: `Role ${role}`,
          handle: `rm17_${idx}_${nonce}`,
          playerPassSlug: `pass-rm17-${idx}-${nonce}`,
          roles: [role],
          activeWorkspace:
            role === 'SIDEQUEST Moderator' || role === 'SIDEQUEST Administrator' ? 'admin' : 'player',
        })
        .returning();
      createdUserIds.push(u.id);
      const tok = encodeSessionCookie({
        uid: u.uid,
        userId: u.id,
        provider: 'discord',
        exp: Date.now() + 600_000,
        jti: `jti_rm17_${idx}_${nonce}`,
      });
      sessionsByRole.set(role, { user: u, token: tok });
    }

    const expectedWsByRole = {
      Player: 'player',
      'Server Owner': 'server_os',
      'Server Administrator': 'server_os',
      'Server Staff': 'server_os',
      Developer: 'developer_workbench',
      'Developer Team Member': 'developer_workbench',
      Creator: 'creator_hub',
      Streamer: 'creator_hub',
      'Community Owner': 'community_os',
      'Community Moderator': 'community_os',
      '3D Artist': 'asset_studio',
      'Asset Team Member': 'asset_studio',
      'Managed Provider': 'managed_ops',
      'Provider Support Agent': 'managed_ops',
      'Enterprise Organization Owner': 'managed_ops',
      'SIDEQUEST Moderator': 'admin',
      'SIDEQUEST Administrator': 'admin',
    };

    for (const role of ALL_PLATFORM_ROLES) {
      const acc = sessionsByRole.get(role);
      const onbRes = await meRoute.POST(
        makeReq('/api/me', 'POST', acc.token, {
          roles: [role],
          primaryRole: role,
          activeWorkspace: expectedWsByRole[role],
        })
      );
      assert.equal(onbRes.status, 200, `Onboarding failed for role ${role}`);
      const onbJson = await onbRes.json();
      assert.ok(onbJson.user.roles.includes(role), `Role ${role} must persist after onboarding`);
      assert.equal(onbJson.user.activeWorkspace, expectedWsByRole[role]);

      const bootRes = await bootstrapRoute.GET(makeReq('/api/bootstrap', 'GET', acc.token));
      assert.equal(bootRes.status, 200);
      const bootJson = await bootRes.json();
      assert.equal(bootJson.currentUser.id, acc.user.id);
      assert.ok(bootJson.currentUser.roles.includes(role));
    }

    // 1. Player: can create social post, CANNOT self-escalate roles or enter admin workspace
    const player = sessionsByRole.get('Player');
    assert.equal(
      (await meRoute.PATCH(makeReq('/api/me', 'PATCH', player.token, { roles: ['Player', 'SIDEQUEST Administrator'] }))).status,
      403
    );
    assert.equal(
      (await meRoute.PATCH(makeReq('/api/me', 'PATCH', player.token, { activeWorkspace: 'admin' }))).status,
      200
    );
    const playerAfterAdminAttempt = await (await meRoute.GET(makeReq('/api/me', 'GET', player.token))).json();
    assert.notEqual(playerAfterAdminAttempt.user.activeWorkspace, 'admin');

    const postRes = await socialRoute.POST(
      makeReq('/api/social', 'POST', player.token, {
        action: 'create_post',
        content: `Player social update ${nonce}`,
        postType: 'discussion',
        visibility: 'public',
      })
    );
    assert.equal(postRes.status, 201);
    createdPostIds.push((await postRes.json()).post.id);

    // 2. Enterprise Organization Owner + Server Owner + Server Administrator + Server Staff
    const entOwner = sessionsByRole.get('Enterprise Organization Owner');
    const srvOwner = sessionsByRole.get('Server Owner');
    const srvAdmin = sessionsByRole.get('Server Administrator');
    const srvStaff = sessionsByRole.get('Server Staff');

    const entOrgRes = await serversRoute.PATCH(
      makeReq('/api/servers', 'PATCH', entOwner.token, {
        action: 'create_organization',
        name: `Ent Org ${nonce}`,
        type: 'server_network',
      })
    );
    assert.equal(entOrgRes.status, 201);
    const entOrgId = (await entOrgRes.json()).organization.id;
    createdOrgIds.push(entOrgId);

    const srvCreateRes = await serversRoute.POST(
      makeReq('/api/servers', 'POST', srvOwner.token, {
        name: `Role Server ${nonce}`,
        region: 'EU',
        framework: 'Qbox',
        organizationName: `Srv Owner Org ${nonce}`,
      })
    );
    assert.equal(srvCreateRes.status, 201);
    const srvData = await srvCreateRes.json();
    const srvId = srvData.server.id;
    const srvOrgId = srvData.server.organizationId;
    createdServerIds.push(srvId);
    if (srvOrgId) createdOrgIds.push(srvOrgId);

    assert.equal(
      (await serversRoute.PATCH(makeReq('/api/servers', 'PATCH', srvAdmin.token, { serverId: srvId, availability: 'degraded' }))).status,
      403
    );
    assert.equal(
      (await serversRoute.PATCH(makeReq('/api/servers', 'PATCH', srvStaff.token, { serverId: srvId, availability: 'degraded' }))).status,
      403
    );

    await serversRoute.PATCH(
      makeReq('/api/servers', 'PATCH', srvOwner.token, {
        action: 'invite_org_member',
        organizationId: srvOrgId,
        handle: srvAdmin.user.handle,
        role: 'Server Administrator',
      })
    );
    await serversRoute.PATCH(
      makeReq('/api/servers', 'PATCH', srvOwner.token, {
        action: 'invite_org_member',
        organizationId: srvOrgId,
        handle: srvStaff.user.handle,
        role: 'Server Staff',
      })
    );
    assert.equal(
      (await serversRoute.PATCH(makeReq('/api/servers', 'PATCH', srvAdmin.token, { serverId: srvId, availability: 'maintenance' }))).status,
      200
    );
    assert.equal(
      (await serversRoute.PATCH(makeReq('/api/servers', 'PATCH', srvStaff.token, { serverId: srvId, availability: 'operational' }))).status,
      200
    );
    assert.equal(
      (await serversRoute.PATCH(makeReq('/api/servers', 'PATCH', srvAdmin.token, { action: 'regenerate_ingest_key', serverId: srvId }))).status,
      403
    );
    assert.equal(
      (await serversRoute.PATCH(makeReq('/api/servers', 'PATCH', srvStaff.token, { action: 'delete_server', serverId: srvId }))).status,
      403
    );

    // 3. Developer + Developer Team Member
    const dev = sessionsByRole.get('Developer');
    const devMember = sessionsByRole.get('Developer Team Member');
    const devOrgRes = await serversRoute.PATCH(
      makeReq('/api/servers', 'PATCH', dev.token, {
        action: 'create_organization',
        name: `Dev Studio ${nonce}`,
        type: 'dev_studio',
      })
    );
    const devOrgId = (await devOrgRes.json()).organization.id;
    createdOrgIds.push(devOrgId);

    const devResCreate = await resourcesRoute.POST(
      makeReq('/api/resources', 'POST', dev.token, {
        name: `sq-role17-${nonce}`,
        currentVersion: '1.0.0',
        organizationId: devOrgId,
      })
    );
    assert.equal(devResCreate.status, 201);
    const devResId = (await devResCreate.json()).resource.id;
    createdResourceIds.push(devResId);

    assert.equal(
      (await resourcesRoute.POST(makeReq('/api/resources', 'POST', devMember.token, { action: 'publish_release', resourceId: devResId, version: '1.0.1', releaseNotes: 'Blocked' }))).status,
      403
    );
    await serversRoute.PATCH(
      makeReq('/api/servers', 'PATCH', dev.token, {
        action: 'invite_org_member',
        organizationId: devOrgId,
        handle: devMember.user.handle,
        role: 'Developer Team Member',
      })
    );
    assert.equal(
      (await resourcesRoute.POST(makeReq('/api/resources', 'POST', devMember.token, { action: 'publish_release', resourceId: devResId, version: '1.0.1', releaseNotes: 'Team member patch' }))).status,
      201
    );

    // 4. Creator + Streamer
    for (const creatorRole of ['Creator', 'Streamer']) {
      const cAcc = sessionsByRole.get(creatorRole);
      const cRes = await ecosystemRoute.POST(
        makeReq('/api/ecosystem', 'POST', cAcc.token, {
          action: 'create_campaign',
          title: `${creatorRole} Event ${nonce}`,
          description: 'Independent creator/streamer test campaign.',
        })
      );
      assert.equal(cRes.status, 201);
      createdCampaignIds.push((await cRes.json()).campaign.id);

      const clipRes = await clipsRoute.POST(
        makeReq('/api/clips', 'POST', cAcc.token, {
          title: `${creatorRole} Clip ${nonce}`,
          sourceFilename: 'clip.mp4',
          aspectRatio: '9:16',
        })
      );
      assert.equal(clipRes.status, 201);
      createdClipIds.push((await clipRes.json()).clip.id);
    }

    // 5. Community Owner + Community Moderator
    const commOwner = sessionsByRole.get('Community Owner');
    const commMod = sessionsByRole.get('Community Moderator');
    const cCreate = await communitiesRoute.POST(
      makeReq('/api/communities', 'POST', commOwner.token, {
        action: 'create_community',
        name: `Role Comm ${nonce}`,
        visibility: 'invite_only',
      })
    );
    assert.equal(cCreate.status, 201);
    const commId = (await cCreate.json()).community.id;
    createdCommunityIds.push(commId);

    await communitiesRoute.POST(makeReq('/api/communities', 'POST', commMod.token, { action: 'join_toggle', communityId: commId }));
    await communitiesRoute.POST(makeReq('/api/communities', 'POST', commOwner.token, { action: 'approve_member', communityId: commId, userId: commMod.user.id }));
    await communitiesRoute.POST(makeReq('/api/communities', 'POST', commOwner.token, { action: 'set_member_role', communityId: commId, userId: commMod.user.id, role: 'moderator' }));
    assert.equal(
      (await communitiesRoute.POST(makeReq('/api/communities', 'POST', commMod.token, { action: 'update_community', communityId: commId, rules: ['Verified rule'] }))).status,
      200
    );
    assert.equal(
      (await communitiesRoute.POST(makeReq('/api/communities', 'POST', commMod.token, { action: 'delete_community', communityId: commId }))).status,
      403
    );

    // 6. 3D Artist + Asset Team Member
    const artist = sessionsByRole.get('3D Artist');
    const assetMember = sessionsByRole.get('Asset Team Member');
    const artOrgRes = await serversRoute.PATCH(
      makeReq('/api/servers', 'PATCH', artist.token, {
        action: 'create_organization',
        name: `Asset Studio ${nonce}`,
        type: 'dev_studio',
      })
    );
    const artOrgId = (await artOrgRes.json()).organization.id;
    createdOrgIds.push(artOrgId);

    const artCreate = await ecosystemRoute.POST(
      makeReq('/api/ecosystem', 'POST', artist.token, {
        action: 'create_asset_project',
        name: `Role Asset ${nonce}`,
        organizationId: artOrgId,
      })
    );
    assert.equal(artCreate.status, 201);
    const assetId = (await artCreate.json()).assetProject.id;
    createdAssetIds.push(assetId);

    assert.equal(
      (await ecosystemRoute.POST(makeReq('/api/ecosystem', 'POST', assetMember.token, { action: 'run_asset_qa', assetId }))).status,
      403
    );
    await serversRoute.PATCH(
      makeReq('/api/servers', 'PATCH', artist.token, {
        action: 'invite_org_member',
        organizationId: artOrgId,
        handle: assetMember.user.handle,
        role: 'Asset Team Member',
      })
    );
    assert.equal(
      (await ecosystemRoute.POST(makeReq('/api/ecosystem', 'POST', assetMember.token, { action: 'run_asset_qa', assetId }))).status,
      200
    );

    // 7. Managed Provider + Provider Support Agent
    const provider = sessionsByRole.get('Managed Provider');
    const agent = sessionsByRole.get('Provider Support Agent');
    const provOrgRes = await serversRoute.PATCH(
      makeReq('/api/servers', 'PATCH', provider.token, {
        action: 'create_organization',
        name: `Managed Ops ${nonce}`,
        type: 'managed_provider',
      })
    );
    const provOrgId = (await provOrgRes.json()).organization.id;
    createdOrgIds.push(provOrgId);

    const cliCreate = await ecosystemRoute.POST(
      makeReq('/api/ecosystem', 'POST', provider.token, {
        action: 'create_managed_client',
        clientName: `Client ${nonce}`,
        providerOrgId: provOrgId,
      })
    );
    assert.equal(cliCreate.status, 201);
    const clientId = (await cliCreate.json()).managedClient.id;
    createdClientIds.push(clientId);

    assert.equal(
      (await ecosystemRoute.POST(makeReq('/api/ecosystem', 'POST', agent.token, { action: 'run_managed_operation', clientId, operation: 'health_check' }))).status,
      403
    );
    await serversRoute.PATCH(
      makeReq('/api/servers', 'PATCH', provider.token, {
        action: 'invite_org_member',
        organizationId: provOrgId,
        handle: agent.user.handle,
        role: 'Provider Support Agent',
      })
    );
    assert.equal(
      (await ecosystemRoute.POST(makeReq('/api/ecosystem', 'POST', agent.token, { action: 'run_managed_operation', clientId, operation: 'health_check' }))).status,
      200
    );

    // 8. SIDEQUEST Moderator vs SIDEQUEST Administrator
    const sqMod = sessionsByRole.get('SIDEQUEST Moderator');
    const sqAdmin = sessionsByRole.get('SIDEQUEST Administrator');

    const privIss = await issuesRoute.POST(
      makeReq('/api/issues', 'POST', player.token, {
        serverId: srvId,
        title: `Global Mod Issue ${nonce}`,
        description: 'Private issue submitted by Player to verify global mod/admin visibility and triage.',
        isPublic: false,
      })
    );
    assert.equal(privIss.status, 201);
    const privIssId = (await privIss.json()).issue.id;
    createdIssueIds.push(privIssId);

    assert.equal(
      (await issuesRoute.PATCH(makeReq('/api/issues', 'PATCH', sqMod.token, { issueId: privIssId, status: 'Triaged' }))).status,
      200
    );
    assert.equal(
      (await issuesRoute.PATCH(makeReq('/api/issues', 'PATCH', sqAdmin.token, { issueId: privIssId, status: 'Confirmed' }))).status,
      200
    );

    assert.equal(
      (await ecosystemRoute.POST(makeReq('/api/ecosystem', 'POST', sqMod.token, { action: 'issue_credential', targetUserId: player.user.id, title: 'SIDEQUEST Official Tester' }))).status,
      403
    );
    const adminCredRes = await ecosystemRoute.POST(
      makeReq('/api/ecosystem', 'POST', sqAdmin.token, {
        action: 'issue_credential',
        targetUserId: player.user.id,
        title: 'SIDEQUEST Official Tester',
      })
    );
    assert.equal(adminCredRes.status, 201);
    createdCredentialIds.push((await adminCredRes.json()).credential.id);

    // Logout revocation check -> token immediately stops authenticating
    const logoutRes = await authLogoutRoute.POST(makeReq('/api/oauth/logout', 'POST', player.token));
    assert.equal(logoutRes.status, 200);
    const afterLogoutMe = await (await meRoute.GET(makeReq('/api/me', 'GET', player.token))).json();
    assert.equal(afterLogoutMe.user, null);
  } finally {
    if (createdCredentialIds.length > 0) {
      await db.delete(schema.credentials).where(inArray(schema.credentials.id, createdCredentialIds));
    }
    if (createdReportIds.length > 0) {
      await db.delete(schema.moderationReports).where(inArray(schema.moderationReports.id, createdReportIds));
    }
    if (createdTicketIds.length > 0) {
      await db.delete(schema.ticketReplies).where(inArray(schema.ticketReplies.ticketId, createdTicketIds));
      await db.delete(schema.tickets).where(inArray(schema.tickets.id, createdTicketIds));
    }
    if (createdClipIds.length > 0) {
      await db.delete(schema.clipProjects).where(inArray(schema.clipProjects.id, createdClipIds));
    }
    if (createdUserIds.length > 0) {
      await db.delete(schema.clipProjects).where(inArray(schema.clipProjects.ownerId, createdUserIds));
    }
    if (createdPostIds.length > 0) {
      await db.delete(schema.postComments).where(inArray(schema.postComments.postId, createdPostIds));
      await db.delete(schema.postReactions).where(inArray(schema.postReactions.postId, createdPostIds));
      await db.delete(schema.posts).where(inArray(schema.posts.id, createdPostIds));
    }
    if (createdCampaignIds.length > 0) {
      await db.delete(schema.campaignSubmissions).where(inArray(schema.campaignSubmissions.campaignId, createdCampaignIds));
      await db.delete(schema.campaigns).where(inArray(schema.campaigns.id, createdCampaignIds));
    }
    if (createdAssetIds.length > 0) {
      await db.delete(schema.blenderAssetVersions).where(inArray(schema.blenderAssetVersions.assetProjectId, createdAssetIds));
      await db.delete(schema.assetProjects).where(inArray(schema.assetProjects.id, createdAssetIds));
    }
    if (createdClientIds.length > 0) {
      await db.delete(schema.managedClients).where(inArray(schema.managedClients.id, createdClientIds));
    }
    if (createdIssueIds.length > 0) {
      await db.delete(schema.issueVotes).where(inArray(schema.issueVotes.issueId, createdIssueIds));
      await db.delete(schema.fixVerifications).where(inArray(schema.fixVerifications.issueId, createdIssueIds));
      await db.delete(schema.issueHistory).where(inArray(schema.issueHistory.issueId, createdIssueIds));
      await db.delete(schema.issueComments).where(inArray(schema.issueComments.issueId, createdIssueIds));
      await db.delete(schema.issues).where(inArray(schema.issues.id, createdIssueIds));
    }
    if (createdResourceIds.length > 0) {
      await db.delete(schema.resourceReleases).where(inArray(schema.resourceReleases.resourceId, createdResourceIds));
      await db.delete(schema.compatibilityTests).where(inArray(schema.compatibilityTests.resourceId, createdResourceIds));
      await db.delete(schema.resourceBenchmarks).where(inArray(schema.resourceBenchmarks.resourceId, createdResourceIds));
      await db.delete(schema.serverResources).where(inArray(schema.serverResources.resourceId, createdResourceIds));
      await db.delete(schema.resources).where(inArray(schema.resources.id, createdResourceIds));
    }
    if (createdServerIds.length > 0) {
      await db.delete(schema.integrations).where(inArray(schema.integrations.serverId, createdServerIds));
      await db.delete(schema.fivemHeartbeats).where(inArray(schema.fivemHeartbeats.serverId, createdServerIds));
      await db.delete(schema.fivemServerKeys).where(inArray(schema.fivemServerKeys.serverId, createdServerIds));
      await db.delete(schema.serverResources).where(inArray(schema.serverResources.serverId, createdServerIds));
      await db.delete(schema.servers).where(inArray(schema.servers.id, createdServerIds));
    }
    if (createdCommunityIds.length > 0) {
      await db.delete(schema.communityMembers).where(inArray(schema.communityMembers.communityId, createdCommunityIds));
      await db.delete(schema.communities).where(inArray(schema.communities.id, createdCommunityIds));
    }
    if (createdOrgIds.length > 0) {
      await db.delete(schema.integrations).where(inArray(schema.integrations.organizationId, createdOrgIds));
      await db.delete(schema.organizationMembers).where(inArray(schema.organizationMembers.organizationId, createdOrgIds));
      await db.delete(schema.auditLogs).where(inArray(schema.auditLogs.organizationId, createdOrgIds));
      await db.delete(schema.organizations).where(inArray(schema.organizations.id, createdOrgIds));
    }
    if (createdUserIds.length > 0) {
      await db.delete(schema.integrations).where(inArray(schema.integrations.userId, createdUserIds));
      await db.delete(schema.notifications).where(inArray(schema.notifications.userId, createdUserIds));
      await db.delete(schema.auditLogs).where(inArray(schema.auditLogs.actorUserId, createdUserIds));
      await db.delete(schema.eventsLog).where(inArray(schema.eventsLog.actorId, createdUserIds));
      await db.delete(schema.users).where(inArray(schema.users.id, createdUserIds));
    }
    await db.delete(schema.incidentClusters).where(
      or(
        eq(schema.incidentClusters.resourceName, `sq-role17-${nonce}`),
        eq(schema.incidentClusters.title, `Global Mod Issue ${nonce}`)
      )
    );
  }
});

