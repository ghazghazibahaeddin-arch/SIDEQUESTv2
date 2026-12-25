import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  ALLOWED_OBS_ALERT_EVENTS,
  ALLOWED_OBS_CONTROL_COMMANDS,
  createDefaultOverlayElements,
  DEFAULT_OBS_CONTROL_PERMISSIONS,
  sanitizeControlPermissions,
  sanitizeObsTelemetry,
  sanitizeOverlayElements,
  validateObsCommandAgainstPermissions,
} from '../src/lib/obs-streaming.ts';

test('OBS Streaming: overlay elements sanitizer validates positions, width, toggles, and presets safely', () => {
  const defaults = createDefaultOverlayElements('#2563EB');
  assert.equal(defaults.leaderboard.enabled, true);
  assert.equal(defaults.alerts.enabled, true);
  assert.equal(defaults.alerts.soundPreset, 'chime');

  const sanitized = sanitizeOverlayElements(
    {
      leaderboard: { enabled: false, x: 999, y: -25, width: 9999 },
      alerts: { enabled: true, animation: 'bounce', soundPreset: 'invalid_sound', volume: 200 },
      announcements: { enabled: true, tickerText: '  Next Drop in 10m!  ', x: 5, y: 84 },
    },
    '#2563EB',
    defaults
  );

  assert.equal(sanitized.leaderboard.enabled, false);
  assert.equal(sanitized.leaderboard.x, 88);
  assert.equal(sanitized.leaderboard.y, 0);
  assert.equal(sanitized.leaderboard.width, 760);
  assert.equal(sanitized.alerts.animation, 'slide'); // fallback from unknown animation
  assert.equal(sanitized.alerts.soundPreset, 'chime'); // fallback from invalid preset
  assert.equal(sanitized.alerts.volume, 100);
  assert.equal(sanitized.announcements.enabled, true);
  assert.equal(sanitized.announcements.tickerText, 'Next Drop in 10m!');
});

test('OBS Streaming: control permissions default to opt-in false and enforce command allowlist', () => {
  assert.equal(DEFAULT_OBS_CONTROL_PERMISSIONS.allowSceneSwitch, false);
  assert.equal(DEFAULT_OBS_CONTROL_PERMISSIONS.allowSourceToggle, false);
  assert.equal(DEFAULT_OBS_CONTROL_PERMISSIONS.allowBrowserRefresh, false);

  const perms = sanitizeControlPermissions({
    allowSceneSwitch: true,
    allowSourceToggle: false,
    allowBrowserRefresh: false,
    allowedScenes: ['Gameplay', 'BRB'],
  });
  assert.equal(perms.allowSceneSwitch, true);

  assert.equal(
    validateObsCommandAgainstPermissions({
      commandType: 'switch_scene',
      payload: { sceneName: 'Gameplay' },
      permissions: perms,
      knownScenes: ['Gameplay', 'BRB'],
    }).allowed,
    true
  );
  assert.equal(
    validateObsCommandAgainstPermissions({
      commandType: 'switch_scene',
      payload: { sceneName: 'PrivateDesktop' },
      permissions: perms,
      knownScenes: ['Gameplay', 'BRB', 'PrivateDesktop'],
    }).allowed,
    false
  );
  assert.equal(
    validateObsCommandAgainstPermissions({
      commandType: 'set_source_visibility',
      payload: { sceneName: 'Gameplay', sceneItemId: 2, enabled: false },
      permissions: perms,
    }).allowed,
    false
  );
  assert.equal(
    validateObsCommandAgainstPermissions({
      commandType: 'arbitrary_shell',
      payload: {},
      permissions: perms,
    }).allowed,
    false
  );
  assert.deepEqual([...ALLOWED_OBS_CONTROL_COMMANDS], [
    'switch_scene',
    'set_source_visibility',
    'refresh_browser_source',
  ]);
});

test('OBS Streaming: telemetry sanitizer clamps metrics and strips unsafe values', () => {
  const telemetry = sanitizeObsTelemetry({
    fps: 59.94,
    cpuUsage: 14.23,
    memoryUsageMb: 1240,
    streamBitrateKbps: 6500,
    outputSkippedFrames: 3,
    outputTotalFrames: 18000,
    streamDurationSec: 420,
    sceneItems: [{ sceneName: 'Main', sceneItemId: 4, sourceName: 'Cam', inputKind: 'dshow_input', enabled: true }],
  });
  assert.equal(telemetry.fps, 59.9);
  assert.equal(telemetry.cpuUsage, 14.2);
  assert.equal(telemetry.memoryUsageMb, 1240);
  assert.equal(telemetry.streamBitrateKbps, 6500);
  assert.equal(telemetry.outputSkippedFrames, 3);
  assert.equal(telemetry.sceneItems.length, 1);
});

test('OBS Streaming: creator alerts never include fake Twitch/YouTube follower/sub/donation alerts', () => {
  for (const forbidden of ['fake_follow', 'twitch_sub', 'youtube_superchat', 'donation_goal']) {
    assert.equal(
      ALLOWED_OBS_ALERT_EVENTS.includes(forbidden),
      false,
      `Forbidden alert type ${forbidden} must not exist`
    );
  }
  assert.ok(ALLOWED_OBS_ALERT_EVENTS.includes('campaign_join'));
  assert.ok(ALLOWED_OBS_ALERT_EVENTS.includes('campaign_submission'));
  assert.ok(ALLOWED_OBS_ALERT_EVENTS.includes('submission_verified'));
  assert.ok(ALLOWED_OBS_ALERT_EVENTS.includes('achievement_unlocked'));
  assert.ok(ALLOWED_OBS_ALERT_EVENTS.includes('community_event'));
  assert.ok(ALLOWED_OBS_ALERT_EVENTS.includes('creator_announcement'));
});

test('OBS Streaming: bridge binds WebSocket strictly to localhost 127.0.0.1 and never exposes OBS password', () => {
  const obsBridgeSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'packages/sidequest-obs-bridge/src/obs-ws-v5.js'),
    'utf8'
  );
  const obsMainSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'packages/sidequest-obs-bridge/src/main.js'),
    'utf8'
  );
  const obsSyncSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'app/api/integrations/obs/sync/route.ts'),
    'utf8'
  );
  assert.match(obsBridgeSrc, /127\.0\.0\.1/);
  assert.match(obsMainSrc, /safeStorage/);
  assert.equal(obsSyncSrc.includes('obsPassword'), false);
  assert.match(obsSyncSrc, /tokenRevokedAt/);
});
