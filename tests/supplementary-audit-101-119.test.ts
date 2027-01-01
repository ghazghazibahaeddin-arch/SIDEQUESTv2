import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { canPublishBuildStory } from '@/src/lib/build-story.ts';
import { canUserActInOrgClient, hasOrgPermission } from '@/src/lib/org-permissions.ts';
import {
  RALLY_TEMPLATE_META,
  getRallyGuestCookieName,
  hashRallyToken,
  resolveRallyRegistrationPhase,
} from '@/src/lib/rally.ts';

function read(path: string): string {
  return readFileSync(path, 'utf8');
}

function collectFiles(dir: string, acc: string[] = []): string[] {
  if (!existsSync(dir)) return acc;
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) collectFiles(full, acc);
    else if (full.endsWith('.ts') || full.endsWith('.tsx')) acc.push(full);
  }
  return acc;
}

describe('Supplementary Audit — Items 101 to 119', () => {
  it('Items 101-104: zero bare two-arg canUserActInOrg() calls remain in app/ and explicit actions are enforced', () => {
    const files = collectFiles('app');
    const bareCalls: string[] = [];
    for (const file of files) {
      const content = read(file);
      const regex = /canUserActInOrg\(\s*[^,()]+\s*,\s*[^,()]+\s*\)/g;
      const matches = content.match(regex);
      if (matches) {
        bareCalls.push(`${file}: ${matches.join(', ')}`);
      }
    }
    assert.deepEqual(bareCalls, [], `Found bare canUserActInOrg calls:\n${bareCalls.join('\n')}`);

    assert.ok(read('app/api/servers/route.ts').includes("'manage_servers'"));
    assert.ok(read('app/api/resources/route.ts').includes("'manage_resources'"));
    assert.ok(read('app/api/integrations/blender/route.ts').includes("'manage_assets'"));

    const ecosystem = read('app/api/ecosystem/route.ts');
    assert.ok(ecosystem.includes("'manage_assets'"));
    assert.ok(ecosystem.includes("'manage_org'"));
    assert.ok(ecosystem.includes("'manage_plans'"));
    assert.ok(ecosystem.includes("'manage_clients'"));
  });

  it('Items 101-108: shared RBAC matrix strictly separates org roles and client helper matches server policy', () => {
    assert.equal(hasOrgPermission('owner', [], 'manage_servers'), true);
    assert.equal(hasOrgPermission('admin', [], 'manage_plans'), true);
    assert.equal(hasOrgPermission('manager', [], 'manage_assets'), true);

    assert.equal(hasOrgPermission('Server Staff', [], 'manage_issues'), true);
    assert.equal(hasOrgPermission('Server Staff', [], 'manage_servers'), false);
    assert.equal(hasOrgPermission('Server Staff', [], 'manage_resources'), false);
    assert.equal(hasOrgPermission('Server Staff', [], 'manage_assets'), false);

    assert.equal(hasOrgPermission('Developer Team Member', [], 'manage_resources'), true);
    assert.equal(hasOrgPermission('Developer Team Member', [], 'manage_servers'), false);
    assert.equal(hasOrgPermission('Developer Team Member', [], 'manage_assets'), false);

    assert.equal(hasOrgPermission('3D Artist', [], 'manage_assets'), true);
    assert.equal(hasOrgPermission('3D Artist', [], 'manage_servers'), false);
    assert.equal(hasOrgPermission('3D Artist', [], 'manage_resources'), false);

    assert.equal(hasOrgPermission('Provider Support Agent', [], 'run_operations'), true);
    assert.equal(hasOrgPermission('Provider Support Agent', [], 'manage_org'), false);
    assert.equal(hasOrgPermission('Provider Support Agent', [], 'manage_plans'), false);
    assert.equal(hasOrgPermission('Provider Support Agent', [], 'manage_clients'), false);

    assert.equal(hasOrgPermission('viewer', ['manage_org'], 'manage_servers'), false);
    assert.equal(hasOrgPermission('owner', ['deny:manage_servers'], 'manage_servers'), false);
    assert.equal(hasOrgPermission('admin', ['deny:*'], 'manage_org'), false);

    const params = {
      userId: 42,
      organizations: [{ id: 1, ownerId: 99 }],
      organizationMembers: [
        { organizationId: 1, userId: 42, role: 'Server Staff', permissions: [] },
      ],
    };
    assert.equal(canUserActInOrgClient(params, 1, 'manage_issues'), true);
    assert.equal(canUserActInOrgClient(params, 1, 'manage_servers'), false);
    assert.equal(canUserActInOrgClient(params, 1, 'manage_resources'), false);
    assert.equal(canUserActInOrgClient(params, 1, 'manage_assets'), false);
    assert.equal(canUserActInOrgClient(params, 1, 'manage_plans'), false);
    assert.equal(canUserActInOrgClient(params, 1, 'manage_clients'), false);
  });

  it('Items 105-108: UI components use shared canUserActInOrgClient instead of raw membership checks', () => {
    assert.ok(read('src/components/ServersView.tsx').includes('canUserActInOrgClient('));
    assert.ok(read('src/components/DevelopersView.tsx').includes("'manage_resources'"));
    const creators = read('src/components/CreatorsAndStudioView.tsx');
    assert.ok(creators.includes("'manage_assets'"));
    assert.ok(!creators.includes('if (asset.organizationId && userOrgIds.has(asset.organizationId))'));
    const hosting = read('src/components/ManagedHostingPanel.tsx');
    assert.ok(hosting.includes("'manage_clients'"));
    assert.ok(hosting.includes("'manage_org'"));
    assert.ok(hosting.includes("'manage_plans'"));
    assert.ok(read('src/components/CommunitiesView.tsx').includes("'manage_servers'"));
  });

  it('Item 109: FiveM private bundle download allows org managers via canManageServerRow', () => {
    assert.ok(read('app/api/integrations/fivem/download/route.ts').includes('canManageServerRow'));
  });

  it('Item 110: Rally template CTAs use valid ?tab= deep links matching SidequestApp', () => {
    assert.equal(RALLY_TEMPLATE_META.play.ctaHref, '/?tab=discover');
    assert.equal(RALLY_TEMPLATE_META.test.ctaHref, '/?tab=fixloop');
    assert.equal(RALLY_TEMPLATE_META.build.ctaHref, '/?tab=creators');
    assert.equal(RALLY_TEMPLATE_META.watch.ctaHref, '/?tab=creators');
    assert.equal(RALLY_TEMPLATE_META.help.ctaHref, '/?tab=messages');
    for (const meta of Object.values(RALLY_TEMPLATE_META)) {
      assert.ok(!meta.ctaHref.includes('?view='), `Legacy ?view= link found: ${meta.ctaHref}`);
    }
  });

  it('Items 111-115: Rally SSR/API hydrate me independently, compute exact SQL counts, isolate per-board cookies, and enforce startsAt/expiresAt phases', () => {
    const page = read('app/r/[token]/page.tsx');
    const api = read('app/api/public/rally/[token]/route.ts');
    const client = read('src/components/rally/RallyBoardClient.tsx');

    assert.ok(page.includes('initialMe={initialMe}'));
    assert.ok(client.includes("credentials: 'include'"));
    assert.ok(client.includes('void refresh()'));

    assert.ok(page.includes("filter (where ${rallyParticipants.status} = 'joined')"));
    assert.ok(api.includes("filter (where ${rallyParticipants.status} = 'joined')"));
    assert.ok(api.includes('pagination:'));
    assert.ok(client.includes('loadMoreParticipants'));

    const now = Date.parse('2027-01-01T12:00:00Z');
    assert.deepEqual(
      resolveRallyRegistrationPhase('open', '2027-01-01T14:00:00Z', '2027-01-02T00:00:00Z', now),
      { effectiveStatus: 'open', phase: 'pre_registration', isPreRegistration: true }
    );
    assert.deepEqual(
      resolveRallyRegistrationPhase('open', '2027-01-01T10:00:00Z', '2027-01-02T00:00:00Z', now),
      { effectiveStatus: 'open', phase: 'live', isPreRegistration: false }
    );
    assert.deepEqual(
      resolveRallyRegistrationPhase('open', '2027-01-01T10:00:00Z', '2027-01-01T11:59:59Z', now),
      { effectiveStatus: 'expired', phase: 'expired', isPreRegistration: false }
    );
    assert.deepEqual(
      resolveRallyRegistrationPhase('closed', '2027-01-01T14:00:00Z', '2027-01-02T00:00:00Z', now),
      { effectiveStatus: 'closed', phase: 'closed', isPreRegistration: false }
    );
    assert.ok(client.includes('pre-registration is open before the start time'));

    const hashA = hashRallyToken('a'.repeat(43))!;
    const hashB = hashRallyToken('b'.repeat(43))!;
    assert.notEqual(getRallyGuestCookieName(hashA), getRallyGuestCookieName(hashB));
    assert.ok(api.includes('getRallyGuestCookieName(tokenHash)'));

    assert.ok(client.includes('resolveRallyRegistrationPhase'));
    assert.ok(client.includes("from '@/src/lib/rally-shared'"));
    assert.ok(!client.includes("from '@/src/lib/rally'"));
    assert.ok(client.includes('boundaryTimeout'));
  });

  it('Items 116-118: Build Story download link, parent project gate, and admin listing/ownership preservation', () => {
    const page = read('app/build/[slug]/page.tsx');
    assert.ok(page.includes('/api/integrations/blender/download/${version.id}'));
    assert.ok(!page.includes('/api/integrations/blender/assets/${project.id}/versions/${version.id}/download'));

    const dl = read('app/api/integrations/blender/download/[versionId]/route.ts');
    assert.ok(dl.includes('canPublishBuildStory(proj, ver)'));
    assert.equal(
      canPublishBuildStory(
        { visibility: 'private', reviewStatus: 'published' },
        { visibility: 'public', publishApproved: true, reviewStatus: 'approved' }
      ),
      false
    );
    assert.equal(
      canPublishBuildStory(
        { visibility: 'public', reviewStatus: 'draft' },
        { visibility: 'public', publishApproved: true, reviewStatus: 'approved' }
      ),
      false
    );
    assert.equal(
      canPublishBuildStory(
        { visibility: 'public', reviewStatus: 'published' },
        { visibility: 'public', publishApproved: true, reviewStatus: 'approved' }
      ),
      true
    );

    const storiesApi = read('app/api/build-stories/route.ts');
    assert.ok(storiesApi.includes('canAdminAssetProject(user.id, proj, user.roles)'));
    assert.ok(storiesApi.includes('ownerUserId: story.ownerUserId'));
    assert.ok(storiesApi.includes('Intentionally omit ownerUserId'));
  });

  it('Item 119: RestartReadinessCard resets cleanly on serverId switch and prevents race bleed', () => {
    const serversView = read('src/components/ServersView.tsx');
    assert.ok(serversView.includes('<RestartReadinessCard key={activeServer.id} serverId={activeServer.id} />'));

    const card = read('src/components/fivem/RestartReadinessCard.tsx');
    assert.ok(card.includes('new AbortController()'));
    assert.ok(card.includes('seq !== seqRef.current'));
    assert.ok(card.includes('Number(json.latestOpsSnapshot.serverId) === serverId'));
    assert.ok(card.includes('Number(latest.serverId) === serverId'));
  });
});
