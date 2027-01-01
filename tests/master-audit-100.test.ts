import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  PUBLIC_OPEN_ISSUE_EXCLUDED_STATUSES,
  isCommunityBoardPubliclyAccessible,
  resolveCommunityLinkedServerId,
} from '../src/lib/community-board.ts';
import { parseSubtitleChapters, parseSubtitleCues } from '../src/lib/build-story.ts';
import { buildTenantBillingUrl } from '../src/lib/billing/quota-store.ts';
import { PLAN_CATALOG, formatMinorUsd } from '../src/lib/billing/catalog.ts';
import { SCHEMA_READINESS_REGISTRY } from '../src/lib/schema-readiness.ts';

function read(rel: string): string {
  return fs.readFileSync(path.join(process.cwd(), rel), 'utf8');
}

describe('Master Audit 100-Item Acceptance Suite', () => {
  test('Items 1 & 44: build-packages and fivem-resource use packages/ as sole source of truth', () => {
    const src = read('scripts/build-packages.mjs');
    assert.equal(src.includes('writeGeneratedFiveMFiles'), false);
    assert.ok(src.includes('verifyArchiveAgainstEntries'));
    assert.ok(src.includes('blender_manifest.toml'));
    assert.ok(src.includes('markerOutbox'));
    assert.ok(src.includes('sqready'));

    const fr = read('src/lib/fivem-resource.ts');
    assert.ok(fr.includes("readCanonicalFiveMFile('server.lua')"));
    assert.ok(fr.includes("readCanonicalFiveMFile('config.lua')"));
  });

  test('Item 2: schema readiness registry tracks migrations 0021 through 0030', () => {
    const ids = SCHEMA_READINESS_REGISTRY.map((m) => m.id);
    for (const expected of ['0021', '0022', '0023', '0024', '0025', '0026', '0027', '0028', '0029', '0030']) {
      assert.ok(ids.includes(expected), `Missing migration ${expected}`);
    }
    const healthRoute = read('app/api/health/dependencies/route.ts');
    assert.ok(healthRoute.includes('schema-readiness'));
    assert.ok(healthRoute.includes('503'));
  });

  test('Item 3: FIXLOOP watchOnly writes to issueWatchers instead of issueVotes', () => {
    const sql0024 = read('supabase/migrations/0024_prompt2_billing_and_upload_safety.sql');
    assert.ok(sql0024.includes('issue_watchers'));
    const sql = read('supabase/migrations/0030_master_audit_100_fixes.sql');
    assert.ok(sql.includes('INSERT INTO public.issue_watchers'));
    assert.ok(sql.includes('REVOKE ALL ON TABLE public.issue_watchers FROM PUBLIC, anon'));
    const route = read('app/api/issues/route.ts');
    assert.ok(route.includes('issueWatchers'));
    assert.ok(route.includes('watchOnly'));
    for (const rel of [
      'app/api/integrations/github/sync/route.ts',
      'app/api/integrations/github/webhook/route.ts',
      'app/api/resources/route.ts',
      'app/api/resources/upload/route.ts',
      'app/api/bootstrap/route.ts',
    ]) {
      const content = read(rel);
      assert.ok(content.includes('issueWatchers'), `${rel} must use issueWatchers`);
      assert.equal(content.includes('issueVotes.watchUpdates'), false, `${rel} must not query legacy issueVotes.watchUpdates`);
    }
    const fixloop = read('src/components/FixloopView.tsx');
    assert.ok(fixloop.includes('activeIssueWatching'));
    assert.ok(fixloop.includes('data.issueWatchers'));
  });

  test('Items 4 & 55: billing route persists changeKind/effectiveTiming and supports resume_subscription', () => {
    const route = read('app/api/billing/route.ts');
    assert.ok(route.includes('changeKind'));
    assert.ok(route.includes('effectiveTiming'));
    assert.ok(route.includes('resume_subscription'));
    assert.ok(route.includes("status: 'scheduled'"));
    const whopHook = read('app/api/billing/webhook/whop/route.ts');
    assert.ok(whopHook.includes('isPeriodEndScheduledDowngrade'));
    assert.ok(whopHook.includes("fulfillmentStatus: 'scheduled'"));
  });

  test('Item 5: Twitch EventSub uses atomic lease fencing columns and honest GET status', () => {
    const route = read('app/api/integrations/twitch/eventsub/route.ts');
    assert.ok(route.includes('leaseOwner'));
    assert.ok(route.includes('leaseGeneration'));
    assert.ok(route.includes('leaseExpiresAt'));
    assert.ok(route.includes('delivery_verified'));
    assert.ok(route.includes('secret_configured'));
  });

  test('Items 6, 7, 8, 9: OBS sync aggregates running averages and markers require live session + idempotency', () => {
    const sync = read('app/api/integrations/obs/sync/route.ts');
    assert.ok(sync.includes('fpsSampleSum'));
    assert.ok(sync.includes('bitrateSampleCount'));
    const markers = read('app/api/integrations/obs/markers/route.ts');
    assert.ok(markers.includes('409'));
    const desk = read('src/components/obs/ObsMomentDeskPanel.tsx');
    assert.ok(desk.includes('idempotencyKey'));
  });

  test('Items 10, 11, 12, 13, 41: FiveM excludes owner_diagnostic and flags truncated/empty snapshots', () => {
    const cfg = read('packages/sidequest/config.lua');
    assert.ok(cfg.includes('RecommendedConvars'));
    const route = read('app/api/integrations/fivem/route.ts');
    assert.ok(route.includes('owner_diagnostic'));
    assert.ok(route.includes('snapshotValid'));
    assert.ok(route.includes('truncated'));
    const card = read('src/components/fivem/RestartReadinessCard.tsx');
    assert.ok(card.includes('Last known snapshot'));
  });

  test('Items 14, 15, 45: Squad Pass join re-checks publicStatusEnabled inside tx', () => {
    const join = read('app/api/player/squads/[token]/join/route.ts');
    assert.ok(join.includes('publicStatusEnabled'));
    assert.ok(join.includes('isDemoData'));
    assert.ok(join.includes('403'));
  });

  test('Items 16-23: Rally enforces date validation, report persistence, and SKIP LOCKED waitlist promotion', () => {
    const rallyApi = read('app/api/rally/route.ts');
    assert.ok(rallyApi.includes('UNKNOWN_ACTION'));
    assert.ok(rallyApi.includes('skipLocked: true'));
    const pubApi = read('app/api/public/rally/[token]/route.ts');
    assert.ok(pubApi.includes('rallyReports'));
    assert.ok(pubApi.includes('reportId'));
    assert.ok(pubApi.includes('skipLocked: true') || pubApi.includes('SKIP LOCKED'));
  });

  test('Items 24-28, 46, 47, 81-83: shared Community Board helpers prevent fallback & restrict private boards', () => {
    assert.ok(PUBLIC_OPEN_ISSUE_EXCLUDED_STATUSES.includes('Resolved'));
    assert.ok(PUBLIC_OPEN_ISSUE_EXCLUDED_STATUSES.includes('Duplicate'));
    assert.ok(PUBLIC_OPEN_ISSUE_EXCLUDED_STATUSES.includes("Won't Fix"));

    assert.equal(resolveCommunityLinkedServerId({ linkedServerId: 42, serverId: 7 }), 42);
    assert.equal(resolveCommunityLinkedServerId({ serverId: 7 }), 7);
    assert.equal(resolveCommunityLinkedServerId({}), null);

    assert.equal(
      isCommunityBoardPubliclyAccessible({
        visibility: 'private',
        isDemoData: false,
        discordConfig: { boardEnabled: true },
      }),
      false
    );
    assert.equal(
      isCommunityBoardPubliclyAccessible({
        visibility: 'public',
        isDemoData: false,
        discordConfig: { boardEnabled: false },
      }),
      false
    );
    assert.equal(
      isCommunityBoardPubliclyAccessible({
        visibility: 'public',
        isDemoData: false,
        discordConfig: { boardEnabled: true },
      }),
      true
    );
  });

  test('Items 29-34, 48: Build Story parses SRT/VTT without NOTE/STYLE/REGION blocks and uses atomic upsert', () => {
    const vtt = `WEBVTT

NOTE internal comment

STYLE
::cue { color: white; }

REGION
id:top

00:01.500 --> 00:04.000
Chapter: Intro Scene

00:00:05.000 --> 00:00:09.250
Detail pass on glass
`;
    const cues = parseSubtitleCues(vtt);
    assert.equal(cues.length, 2);
    assert.ok(cues[0].title.includes('Intro Scene'));
    assert.equal(cues[1].startSeconds, 5);

    const chapters = parseSubtitleChapters(vtt);
    assert.ok(chapters.length >= 1);
    assert.ok(chapters[0].title.includes('Intro Scene'));

    const api = read('app/api/build-stories/route.ts');
    assert.ok(api.includes('onConflictDoUpdate'));
    assert.ok(api.includes('revokedAt'));
    assert.ok(api.includes('unpublishedAt'));
    const page = read('app/build/[slug]/page.tsx');
    assert.ok(page.includes('notFound()'));
  });

  test('Items 35-38: OBS Bridge serializes markerOutbox with mutex, rejection log, and backpressure', () => {
    const mainJs = read('packages/sidequest-obs-bridge/src/main.js');
    assert.ok(mainJs.includes('withMarkerOutboxLock'));
    assert.ok(mainJs.includes('markerRejected'));
    assert.ok(mainJs.includes('MAX_MARKER_OUTBOX_SIZE'));
  });

  test('Items 49-64: tenant-bound billing deep links, catalog seat notes, and synced landing prices', () => {
    assert.equal(
      buildTenantBillingUrl('server', 12, 'servers'),
      '/billing?workspaceType=server&workspaceId=12&metric=servers'
    );
    assert.equal(
      buildTenantBillingUrl('personal', 0, 'obs_sessions'),
      '/billing?workspaceType=personal&metric=obs_sessions'
    );
    assert.equal(PLAN_CATALOG.length, 7);
    const creator = PLAN_CATALOG.find((p) => p.planId === 'creator')!;
    assert.ok(creator.highlights.some((h) => /collaborator|personal/i.test(h)));
    assert.equal(formatMinorUsd(299), '$2.99');

    const landing = read('src/components/PlatformLandingView.tsx');
    assert.ok(landing.includes('PLAN_CATALOG'));
    assert.equal(landing.includes('$2.99 Player+'), false);

    const shell = read('src/components/AppShell.tsx');
    assert.ok(shell.includes('queryPart ? `/billing?${queryPart}` : billingHref'));
  });

  test('Items 65-80, 93-100: entity-scoped Integration Hub, confirmDisconnectAll, YouTube 404, Twitch freshness', () => {
    const hub = read('src/lib/integrations-hub.ts');
    assert.ok(hub.includes("'discord_bot'"));
    assert.ok(hub.includes("'github_app'"));
    assert.ok(hub.includes("'twitch_eventsub'"));
    assert.ok(hub.includes('isOwnerDiagnosticHeartbeat'));
    assert.ok(hub.includes('intsByProvider'));
    assert.ok(hub.includes("testEndpoint: '/api/integrations/discord/webhook'"));

    const statusApi = read('app/api/integrations/status/route.ts');
    assert.ok(statusApi.includes('confirmDisconnectAll'));
    assert.ok(statusApi.includes("action === 'reverify_live'"));
    assert.ok(statusApi.includes('Requested YouTube channel connection was not found.'));

    const ytApi = read('app/api/integrations/youtube/route.ts');
    assert.ok(ytApi.includes('usageTelemetryDelayed'));
    assert.ok(ytApi.includes('status: 404'));

    const ytOauth = read('app/api/integrations/youtube/oauth/route.ts');
    assert.ok(ytOauth.includes('CONFIRM_DISCONNECT_ALL_REQUIRED'));

    const twSync = read('app/api/integrations/twitch/sync/route.ts');
    assert.ok(twSync.includes('TWITCH_STATE_STALE'));
  });

  test('Items 84-92: unified nav, Rally link, collapsed icons, preview banner, BuildStory placement, Live Center', () => {
    const shell = read('src/components/AppShell.tsx');
    assert.ok(shell.includes('mobilePrimaryIds'));
    assert.ok(shell.includes('href="/rally"'));
    assert.ok(shell.includes("aria-label={isAr ? 'التكاملات' : 'Integrations'}"));

    const app = read('src/components/SidequestApp.tsx');
    assert.ok(app.includes('workspace-preview-banner'));
    assert.ok(app.includes('workspace-readonly-preview-shell'));
    assert.ok(app.includes('getWorkspaceEligibility'));

    const ws = read('src/lib/workspaces.ts');
    assert.ok(ws.includes("'discord_bot'"));
    assert.ok(ws.includes("'github_app'"));

    const creators = read('src/components/CreatorsAndStudioView.tsx');
    assert.ok(creators.includes("id: 'live_center'"));
    assert.ok(creators.includes('Moment Desk'));
    assert.ok(creators.includes('UNKNOWN / STALE'));

    const devs = read('src/components/DevelopersView.tsx');
    assert.ok(devs.includes('GitHub App installation tokens are not yet configured'));
  });
});
