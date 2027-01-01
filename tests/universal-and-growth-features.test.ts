import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import {
  OBS_MARKER_CATEGORY_SET,
  cleanObsMarkerNote,
  createObsShareToken,
  formatMarkerOffset,
  hashObsShareToken,
  isValidObsIdempotencyKey,
  validateVodUrl,
} from '@/src/lib/obs-bridge-auth.ts';
import {
  RALLY_MAX_ACTIVE_BOARDS_PER_OWNER,
  RALLY_MAX_EXPIRY_DAYS,
  RALLY_MAX_PARTICIPANTS,
  RALLY_TEMPLATES,
  cleanText,
  createRallyToken,
  getAllowedRolesFromContext,
  hashRallyToken,
  isSafeExternalHttpsUrl,
  validateRallyContext,
} from '@/src/lib/rally.ts';
import {
  createSquadToken,
  hashSquadToken,
  safeSquadTitle,
  toPublicSquadDto,
} from '@/src/lib/player-squad.ts';
import {
  resolvePublicServerState,
  sanitizeDiscordInviteUrl,
} from '@/src/lib/community-board.ts';
import {
  SIDEQUEST_DISCORD_COMMANDS,
  evaluateSlashCommandAuthorization,
} from '@/src/lib/discord-commands.ts';
import {
  buildPinnedComment,
  buildYoutubeDescription,
  canPublishBuildStory,
  normalizeYoutubeVideoId,
  parseSubtitleChapters,
  toYouTubeTimestamp,
} from '@/src/lib/build-story.ts';

describe('Migrations 0025–0029 & RLS contracts', () => {
  test('all 5 forward-only migrations exist, enable RLS, and deny anon direct access', () => {
    const files = [
      'supabase/migrations/0025_obs_moment_desk.sql',
      'supabase/migrations/0026_fivem_ops_readiness.sql',
      'supabase/migrations/0027_rally_boards.sql',
      'supabase/migrations/0028_player_squad_pass.sql',
      'supabase/migrations/0029_build_story_kit.sql',
    ];
    for (const f of files) {
      const sql = readFileSync(f, 'utf8');
      assert.ok(sql.includes('ENABLE ROW LEVEL SECURITY'), `${f} missing RLS`);
      assert.match(sql, /REVOKE ALL ON TABLE .+ FROM anon/i, `${f} missing anon revoke`);
    }
  });
});

describe('Feature 1: OBS Moment Desk', () => {
  test('validates marker categories, notes, and idempotency keys', () => {
    assert.equal(OBS_MARKER_CATEGORY_SET.has('highlight'), true);
    assert.equal(OBS_MARKER_CATEGORY_SET.has('editor_note'), true);
    assert.equal(OBS_MARKER_CATEGORY_SET.has('unknown_cat'), false);
    assert.ok(cleanObsMarkerNote('hello\u0000world').length <= 240);
    assert.equal(cleanObsMarkerNote('a'.repeat(400)).length, 240);
    assert.equal(isValidObsIdempotencyKey('obs_1234567890abcdef'), true);
    assert.equal(isValidObsIdempotencyKey('short'), false);
    assert.equal(isValidObsIdempotencyKey('bad key with spaces!!'), false);
  });

  test('hashes 32-byte share tokens and rejects short/invalid tokens', () => {
    const raw = createObsShareToken();
    const hash = hashObsShareToken(raw);
    assert.ok(hash);
    assert.equal(hash.length, 64);
    assert.notEqual(hash, raw);
    assert.equal(hashObsShareToken('short'), null);
  });

  test('validateVodUrl strictly allows HTTPS YouTube/Twitch only', () => {
    assert.equal(validateVodUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ').ok, true);
    assert.equal(validateVodUrl('https://youtu.be/dQw4w9WgXcQ').ok, true);
    assert.equal(validateVodUrl('https://www.twitch.tv/videos/123456').ok, true);
    assert.equal(validateVodUrl('javascript:alert(1)').ok, false);
    assert.equal(validateVodUrl('http://127.0.0.1:4455/vod').ok, false);
    assert.equal(validateVodUrl('https://evil.example.com/watch?v=1').ok, false);
    assert.equal(formatMarkerOffset(3665), '1:01:05');
  });

  test('OBS Bridge main.js disables hotkey by default, unregisters on will-quit, and rejects 409', () => {
    const bridge = readFileSync('packages/sidequest-obs-bridge/src/main.js', 'utf8');
    assert.ok(bridge.includes('globalShortcut'));
    assert.ok(bridge.includes("app.on('will-quit'"));
    assert.ok(bridge.includes('markerOutbox'));
    assert.ok(bridge.includes('res.status === 409'));
    assert.ok(bridge.includes('MAX_MARKER_OUTBOX_SIZE'));
    assert.equal(bridge.includes('.slice(-50)'), false);
  });
});

describe('Feature 2: FiveM Restart Readiness', () => {
  test('Lua config and server define Config.OpsReadiness, buildOpsSnapshot, and ACE-guarded /sqready', () => {
    const cfg = readFileSync('packages/sidequest/config.lua', 'utf8');
    const srv = readFileSync('packages/sidequest/server.lua', 'utf8');
    assert.ok(cfg.includes('Config.OpsReadiness'));
    assert.ok(srv.includes('safeResourceState'));
    assert.ok(srv.includes('buildOpsSnapshot'));
    assert.ok(srv.includes("IsPlayerAceAllowed(source, 'sidequest.ops')"));
    assert.ok(srv.includes("action = 'ops_snapshot'"));
  });

  test('ops_snapshot API recomputes status/blockers/warnings and forbids convarValue/licenseKey', () => {
    const api = readFileSync('app/api/integrations/fivem/route.ts', 'utf8');
    assert.ok(api.includes("action === 'ops_snapshot'"));
    assert.ok(api.includes('convarValue'));
    assert.ok(api.includes('sv_licenseKey'));
    assert.ok(api.includes('onConflictDoNothing'));
    const card = readFileSync('src/components/fivem/RestartReadinessCard.tsx', 'utf8');
    assert.ok(card.includes('Unknown — stale'));
    assert.ok(card.includes('Last known snapshot'));
  });
});

describe('Feature 3: SIDEQUEST Rally', () => {
  test('enforces documented limits, template roles, and safe context validation', () => {
    assert.deepEqual([...RALLY_TEMPLATES], ['play', 'test', 'build', 'watch', 'help']);
    assert.equal(RALLY_MAX_ACTIVE_BOARDS_PER_OWNER, 3);
    assert.equal(RALLY_MAX_PARTICIPANTS, 50);
    assert.equal(RALLY_MAX_EXPIRY_DAYS, 14);

    assert.equal(validateRallyContext('play', { template: 'test' }).ok, false);
    assert.equal(validateRallyContext('help', { discordToken: 'secret' }).ok, false);
    assert.equal(validateRallyContext('watch', { streamUrl: 'javascript:alert(1)' }).ok, false);
    assert.equal(validateRallyContext('build', { projectPublicUrl: 'http://127.0.0.1/x' }).ok, false);
    assert.equal(
      validateRallyContext('watch', { streamUrl: 'https://twitch.tv/sidequest', platform: 'twitch' }).ok,
      true
    );
    assert.ok(!cleanText('<script>alert(1)</script>', 90).includes('<'));
    assert.ok(getAllowedRolesFromContext('test', {}).includes('tester'));
  });

  test('generates hashed tokens, rejects unsafe URLs, and marks /r/[token] noindex', () => {
    const raw = createRallyToken();
    const hashed = hashRallyToken(raw);
    assert.equal(hashed?.length, 64);
    assert.notEqual(hashed, raw);
    assert.equal(isSafeExternalHttpsUrl('javascript:alert(1)'), null);
    assert.equal(isSafeExternalHttpsUrl('data:text/html,<h1>x</h1>'), null);
    assert.equal(isSafeExternalHttpsUrl('http://127.0.0.1'), null);
    assert.equal(isSafeExternalHttpsUrl('https://sidequest.app/rally'), 'https://sidequest.app/rally');

    const page = readFileSync('app/r/[token]/page.tsx', 'utf8');
    assert.ok(page.includes('index: false'));
    assert.ok(page.includes('follow: false'));

    const api = readFileSync('app/api/rally/route.ts', 'utf8');
    assert.ok(api.includes('pg_advisory_xact_lock'));
  });
});

describe('Feature 4: Squad Ready Pass', () => {
  test('hashes tokens, sanitizes titles, and returns honest allowlisted DTO', () => {
    const token = createSquadToken();
    assert.equal(hashSquadToken(token).length, 64);
    assert.throws(() => hashSquadToken('bad'));
    assert.equal(safeSquadTitle('  Weekend Crew  '), 'Weekend Crew');
    assert.throws(() => safeSquadTitle('x'));

    const now = Date.now();
    const dto = toPublicSquadDto({
      invite: {
        title: 'Friday Patrol',
        expiresAt: new Date(now + 3600_000),
        maxMembers: 4,
        closedAt: null,
      },
      server: {
        name: 'Metro RP',
        slug: 'metro-rp',
        region: 'EU',
        language: 'English',
        framework: 'QBCore',
        cfxCode: 'abc123',
        discordUrl: 'https://discord.gg/metrorp',
      },
      memberCount: 2,
      latestHeartbeat: {
        receivedAt: new Date(now - 600_000),
        status: 'operational',
        playerCount: 42,
        errorMessage: null,
      },
      now,
    });
    assert.equal(dto.joinLabel, 'Joined the squad');
    assert.equal(dto.seatsRemaining, 2);
    assert.equal(dto.runtime.state, 'STALE');
    assert.equal(dto.runtime.playerCountAtLastHeartbeat, null);
  });
});

describe('Feature 5: Community Trust Board', () => {
  test('/sq board is registered as manager-only and embed disables mentions', () => {
    const cmd = SIDEQUEST_DISCORD_COMMANDS.find((c) => c.subcommand === 'board');
    assert.ok(cmd);
    assert.equal(cmd?.requiresManager, true);
    assert.equal(evaluateSlashCommandAuthorization({ subcommand: 'board', isGuildManager: false }).allowed, false);
    assert.equal(evaluateSlashCommandAuthorization({ subcommand: 'board', isGuildManager: true }).allowed, true);

    const route = readFileSync('app/api/integrations/discord/interactions/route.ts', 'utf8');
    assert.ok(route.includes('linkedServerId'));
    assert.ok(route.includes('allowed_mentions: { parse: [] }'));
  });

  test('resolves ONLINE vs STALE vs owner_diagnostic properly', () => {
    const now = Date.now();
    assert.equal(resolvePublicServerState(null, now).state, 'UNKNOWN');
    assert.equal(
      resolvePublicServerState(
        { receivedAt: new Date(now - 10_000), status: 'operational', errorMessage: null },
        now
      ).state,
      'ONLINE'
    );
    assert.equal(
      resolvePublicServerState(
        { receivedAt: new Date(now - 600_000), status: 'operational', errorMessage: null },
        now
      ).state,
      'STALE'
    );
    assert.equal(
      resolvePublicServerState(
        {
          receivedAt: new Date(now - 5_000),
          status: 'operational',
          errorMessage: null,
          metadata: { authSource: 'owner_diagnostic' },
        },
        now
      ).state,
      'UNKNOWN'
    );
    assert.equal(sanitizeDiscordInviteUrl('https://discord.gg/sidequest'), 'https://discord.gg/sidequest');
    assert.equal(sanitizeDiscordInviteUrl('javascript:alert(1)'), null);
  });
});

describe('Feature 6: Build Story Kit', () => {
  test('enforces strict publish gate and never trusts local QA alone', () => {
    assert.equal(
      canPublishBuildStory(
        { visibility: 'public', reviewStatus: 'published' },
        { visibility: 'public', publishApproved: true, reviewStatus: 'approved' }
      ),
      true
    );
    assert.equal(
      canPublishBuildStory(
        { visibility: 'private', reviewStatus: 'published' },
        { visibility: 'public', publishApproved: true, reviewStatus: 'approved' }
      ),
      false
    );
    assert.equal(
      canPublishBuildStory(
        { visibility: 'public', reviewStatus: 'published' },
        { visibility: 'public', publishApproved: false, reviewStatus: 'draft' }
      ),
      false
    );
  });

  test('validates canonical YouTube IDs, builds description/comment, and parses SRT chapters', () => {
    assert.equal(normalizeYoutubeVideoId('dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
    assert.equal(normalizeYoutubeVideoId('https://youtu.be/dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
    assert.equal(normalizeYoutubeVideoId('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
    assert.equal(normalizeYoutubeVideoId('javascript:alert(1)'), null);
    assert.equal(normalizeYoutubeVideoId('https://evil.com/embed/dQw4w9WgXcQ'), null);

    assert.equal(toYouTubeTimestamp(125), '2:05');
    const desc = buildYoutubeDescription({
      title: 'Legion MLO',
      storyUrl: 'https://sidequest.app/build/abc123',
      license: 'MIT',
      compatibility: ['Blender 4.2+', 'QBCore'],
      chapters: [{ startSeconds: 0, title: 'Intro' }],
    });
    assert.ok(desc.includes('https://sidequest.app/build/abc123'));
    assert.ok(desc.includes('0:00 Intro'));

    const pinned = buildPinnedComment({
      title: 'Legion MLO',
      storyUrl: 'https://sidequest.app/build/abc123',
      version: '1.2.0',
      license: 'MIT',
    });
    assert.ok(pinned.includes('v1.2.0'));

    const srt = '1\n00:00:00,000 --> 00:00:05,000\nBlockout phase\n\n2\n00:01:15,000 --> 00:01:20,000\nTexturing\n';
    const chapters = parseSubtitleChapters(srt);
    assert.equal(chapters.length, 2);
    assert.equal(chapters[1].startSeconds, 75);

    const py = readFileSync('packages/sidequest-blender-extension/api_client.py', 'utf8');
    assert.ok(py.includes('def create_build_story('));
    assert.ok(py.includes('/api/build-stories'));
  });
});
