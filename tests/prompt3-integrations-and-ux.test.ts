import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  defaultCaptionsForLanguage,
  formatSrtFromCues,
  normalizeSrtTimestamp,
  sanitizeClipCues,
  srtTimestampToMs,
} from '@/src/lib/clips';
import { aggregateDistributionStatus } from '@/src/lib/distribution';
import { DISCORD_BOT_PERMISSION_DISCLOSURE } from '@/src/lib/discord-commands';

const ROOT = process.cwd();
const readSource = (relPath: string) => fs.readFileSync(path.join(ROOT, relPath), 'utf8');

describe('Prompt 3 — Integrations, Scripts, Growth, FIXLOOP & Clips (Items 41–100)', () => {
  it('#42: OBS Bridge buffers unacknowledged command results until server ACKs res.ok', () => {
    const src = readSource('packages/sidequest-obs-bridge/src/main.js');
    assert.ok(src.includes('pendingCommandResults'));
    assert.ok(src.includes('pendingCommandResults.delete(id)'));
    assert.ok(src.includes('rememberCommandId(id)'));
  });

  it('#43/#65: ObsStudioPanel surfaces Twitch stale flag clearly', () => {
    const src = readSource('src/components/ObsStudioPanel.tsx');
    assert.ok(src.includes("twitchIntg.config?.stale === 'true'"));
    assert.ok(src.includes('Stale — refresh failed'));
  });

  it('#44/#45: Blender route enforces asset_projects quota and blender-auth supports requiredScope', () => {
    const authSrc = readSource('src/lib/blender-auth.ts');
    assert.ok(authSrc.includes('requiredScope'));
    assert.ok(authSrc.includes('grantedScopes'));

    const routeSrc = readSource('app/api/integrations/blender/route.ts');
    assert.ok(routeSrc.includes('enforceQuotaGate'));
    assert.ok(routeSrc.includes("metric: 'asset_projects'"));

    const pySrc = readSource('packages/sidequest-blender-extension/api_client.py');
    assert.ok(pySrc.includes('organization_id'));
  });

  it('#47/#48/#55: FiveM route separates owner diagnostic pings from live heartbeats, reports truncation, and deduplicates reportRequestId', () => {
    const lua = readSource('packages/sidequest/server.lua');
    assert.ok(lua.includes('truncated = resourcesTruncated'));
    assert.ok(lua.includes('totalResourceCount = totalResources'));
    assert.ok(lua.includes('reportRequestId'));

    const api = readSource('app/api/integrations/fivem/route.ts');
    assert.ok(api.includes("owner_diagnostic"));
    assert.ok(api.includes('reportedResourceCount'));
    assert.ok(api.includes('body.reportRequestId'));
  });

  it('#49/#50/#51/#52: Wave 1 resource READMEs reconcile free MIT repo status vs inactive commercial Tebex listing', () => {
    for (const slug of ['sq_event_guard', 'sq_inventory_audit', 'sq_startup_planner']) {
      const md = readSource(`packages/sidequest-resources/${slug}/README.md`);
      assert.ok(md.includes('Free Open-Source (MIT'), `${slug} should match MIT repo status`);
      assert.ok(md.includes('NOT active'), `${slug} should state Tebex/Escrow is not active`);
      assert.ok(md.includes('NOT TESTED'), `${slug} should state FXServer boot is NOT TESTED`);
    }
  });

  it('#56/#57/#58/#59/#60/#61: Discord webhooks strictly scope serverId, /sq commands harden mapping/filtering, and drop unused MANAGE_ROLES', () => {
    const intg = readSource('src/lib/integrations.ts');
    assert.ok(intg.includes('c.serverId === null && c.userId === params.userId'));

    const inter = readSource('app/api/integrations/discord/interactions/route.ts');
    assert.ok(inter.includes('mappedServerId'));
    assert.ok(inter.includes('notInArray(issues.status, [...PUBLIC_OPEN_ISSUE_EXCLUDED_STATUSES])'));
    assert.ok(inter.includes('RSVP:'));
    assert.ok(inter.includes('not live-filtered by guild'));

    assert.equal(
      DISCORD_BOT_PERMISSION_DISCLOSURE.some((p) => p.bit.includes('MANAGE_ROLES')),
      false
    );
  });

  it('#63/#64: Twitch announce_live checks live state and EventSub reclaim refreshes receivedAt', () => {
    const syncSrc = readSource('app/api/integrations/twitch/sync/route.ts');
    assert.ok(syncSrc.includes('TWITCH_NOT_LIVE'));
    assert.ok(syncSrc.includes('TWITCH_STATE_STALE'));
    assert.ok(syncSrc.includes('isVerifiedFreshLive'));

    const esSrc = readSource('app/api/integrations/twitch/eventsub/route.ts');
    assert.ok(esSrc.includes('receivedAt: now'));
    assert.ok(esSrc.includes('eq(twitchEventSubEvents.leaseGeneration, existing.leaseGeneration)'));
    assert.ok(esSrc.includes('eq(twitchEventSubEvents.leaseOwner, leaseOwner)'));
  });

  it('#66/#67: YouTube GET logs real quota units and supports explicit connectionId selection', () => {
    const src = readSource('app/api/integrations/youtube/route.ts');
    assert.ok(src.includes('youtubeQuotaLogs'));
    assert.ok(src.includes("logYoutubeQuotaUsage('channels.list', 1)"));
    assert.ok(src.includes("logYoutubeQuotaUsage('search.list', 100)"));
    assert.ok(src.includes("req.nextUrl.searchParams.get('connectionId')"));
  });

  it('#69/#71/#73: GitHub webhook checks state_reason and status route supports per-connectionId disconnect', () => {
    const gh = readSource('app/api/integrations/github/webhook/route.ts');
    assert.ok(gh.includes('state_reason'));
    assert.ok(gh.includes("closedReason === 'not_planned'"));
    assert.ok(gh.includes('Pending reporter confirmation'));

    const status = readSource('app/api/integrations/status/route.ts');
    assert.ok(status.includes('const connectionId ='));
    assert.ok(status.includes('eq(integrations.id, connectionId)'));
  });

  it('#77/#80/#81/#82/#84: Context packager prioritizes key files, FIXLOOP avoids silent fallbacks, bio preserves linksJson, missing bio returns 404', () => {
    const studio = readSource('src/components/fivem-studio/FiveMStudioView.tsx');
    assert.ok(studio.includes("lower.endsWith('fxmanifest.lua')"));
    assert.ok(studio.includes('.slice(0, 16)'));

    const fixloop = readSource('src/components/FixloopView.tsx');
    assert.ok(fixloop.includes('return matched ? matched.id : null;'));
    assert.ok(!fixloop.includes("data.servers.find((s) => s.id === prefillServerId) || data.servers[0]"));

    const bio = readSource('app/api/growth/bio/route.ts');
    assert.ok(bio.includes('linksProvided ? safeLinks : existing.linksJson'));

    const page = readSource('app/creator/[slug]/page.tsx');
    assert.ok(page.includes('notFound()'));
  });

  it('#85/#86: distribution returns action_required when no failure occurs and UI removes fake sidequest_feed fallback', () => {
    assert.equal(
      aggregateDistributionStatus([
        { platform: 'youtube_checklist', status: 'Needs User Action', message: 'Copy manually' },
      ]),
      'action_required'
    );
    assert.equal(
      aggregateDistributionStatus([
        { platform: 'discord_webhook', status: 'Failed', message: 'Timeout' },
      ]),
      'failed'
    );
    assert.equal(
      aggregateDistributionStatus([
        { platform: 'sidequest_feed', status: 'Published', message: 'OK' },
      ]),
      'published'
    );

    const view = readSource('src/components/connect/DistributionCenterView.tsx');
    assert.ok(view.includes('dispatchError'));
    assert.ok(!view.includes("setResults([{ platform: 'sidequest_feed', status: 'Failed'"));
  });

  it('#92/#93: clips SRT removes fabricated Verified text and rejects malformed or inverted timestamps', () => {
    for (const lang of ['Arabic RTL', 'English Captions', 'Arabic & English Subtitles']) {
      const cues = defaultCaptionsForLanguage(lang, 'Test Clip');
      assert.ok(cues.every((c) => !/verified/i.test(c.text) && !c.text.includes('تم التحقق')));
    }

    assert.equal(normalizeSrtTimestamp('not-a-time'), null);
    assert.equal(normalizeSrtTimestamp('00:99:00,000'), null);
    assert.equal(normalizeSrtTimestamp('01:02.345'), '00:01:02,345');
    assert.equal(srtTimestampToMs('00:00:05,000'), 5000);

    const sanitized = sanitizeClipCues([
      { start: '00:00:05,000', end: '00:00:02,000', text: 'inverted' },
      { start: 'bad', end: '00:00:04,000', text: 'malformed' },
      { start: '00:00:01,000', end: '00:00:03,500', text: 'Valid cue' },
    ]);
    assert.equal(sanitized.length, 1);
    assert.equal(sanitized[0].text, 'Valid cue');

    const srt = formatSrtFromCues([
      { start: '00:00:05,000', end: '00:00:02,000', text: 'drop me' },
      { start: '00:00:01,000', end: '00:00:03,500', text: 'Keep me' },
    ]);
    assert.ok(srt.includes('Keep me'));
    assert.ok(!srt.includes('drop me'));
  });

  it('#99: ResourceCollectionView labels Wave 1 built count as NOT TESTED on FXServer and concepts as not for sale', () => {
    const src = readSource('src/components/fivem-studio/ResourceCollectionView.tsx');
    assert.ok(src.includes('FXServer NOT TESTED'));
    assert.ok(src.includes('Concepts Only (Not For Sale)'));
  });
});
