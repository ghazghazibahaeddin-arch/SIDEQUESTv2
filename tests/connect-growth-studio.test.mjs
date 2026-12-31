import test from 'node:test';
import assert from 'node:assert/strict';
import {
  validateSafeRedirectUrl,
  normalizeSlug,
  classifyDeviceClass,
  hashLinkPassword,
  verifyLinkPassword,
} from '../src/lib/smart-links.ts';
import {
  computeTwitchEventSubSignature,
  verifyTwitchEventSubRequest,
} from '../src/lib/twitch-eventsub.ts';
import { evaluateSlashCommandAuthorization } from '../src/lib/discord-commands.ts';
import { aggregateDistributionStatus } from '../src/lib/distribution.ts';
import { sanitizePublicResolutionText } from '../src/lib/resolutions-sanitize.ts';

test('Smart Link Safe Redirect allows safe internal & allowlisted HTTPS URLs', () => {
  assert.equal(validateSafeRedirectUrl('/server/los-santos').ok, true);
  assert.equal(validateSafeRedirectUrl('/resources/collection').ok, true);
  assert.equal(validateSafeRedirectUrl('https://discord.gg/abc123').ok, true);
  assert.equal(validateSafeRedirectUrl('https://www.twitch.tv/sidequest').ok, true);
  assert.equal(validateSafeRedirectUrl('https://youtu.be/dQw4w9WgXcQ').ok, true);
});

test('Smart Link Safe Redirect blocks open redirects, dangerous schemes & tokens', () => {
  assert.equal(validateSafeRedirectUrl('javascript:alert(1)').ok, false);
  assert.equal(validateSafeRedirectUrl('//evil.example.com/phish').ok, false);
  assert.equal(validateSafeRedirectUrl('http://discord.gg/insecure').ok, false);
  assert.equal(validateSafeRedirectUrl('https://evil-phishing.example/login').ok, false);
  assert.equal(validateSafeRedirectUrl('/server/rp?access_token=secret123').ok, false);
  assert.equal(validateSafeRedirectUrl('https://discord.com/api/x?api_key=abc').ok, false);
});

test('Smart Link password hashing & verification works cleanly', () => {
  const hash = hashLinkPassword('my-secret-pw');
  assert.equal(verifyLinkPassword('my-secret-pw', hash), true);
  assert.equal(verifyLinkPassword('wrong-pw', hash), false);
  assert.equal(normalizeSlug('  Hello World!! RP '), 'hello-world-rp');
  assert.equal(classifyDeviceClass('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0)'), 'mobile');
  assert.equal(classifyDeviceClass('Discordbot/2.0'), 'bot');
});

test('Twitch EventSub HMAC-SHA256 verification enforces signature & replay window', () => {
  const secret = 'test-eventsub-secret-12345';
  const msgId = 'msg-001';
  const ts = '2026-12-23T12:00:00Z';
  const nowMs = Date.parse('2026-12-23T12:02:00Z');
  const rawBody = JSON.stringify({ subscription: { type: 'stream.online' }, event: { broadcaster_user_id: '42' } });
  const sig = computeTwitchEventSubSignature({ secret, messageId: msgId, timestamp: ts, rawBody });

  assert.equal(
    verifyTwitchEventSubRequest({ secret, messageId: msgId, timestamp: ts, signature: sig, rawBody, nowMs }).ok,
    true
  );
  assert.equal(
    verifyTwitchEventSubRequest({ secret, messageId: msgId, timestamp: ts, signature: sig, rawBody: rawBody + ' ', nowMs }).ok,
    false
  );
  assert.equal(
    verifyTwitchEventSubRequest({ secret, messageId: msgId, timestamp: ts, signature: sig, rawBody, nowMs: nowMs + 20 * 60_000 }).ok,
    false
  );
});

test('Discord slash command authorization gates manager commands cleanly', () => {
  assert.equal(evaluateSlashCommandAuthorization({ subcommand: 'status', isGuildManager: false }).allowed, true);
  assert.equal(evaluateSlashCommandAuthorization({ subcommand: 'report', isGuildManager: false }).ephemeral, true);
  assert.equal(evaluateSlashCommandAuthorization({ subcommand: 'event', isGuildManager: false }).allowed, false);
  assert.equal(evaluateSlashCommandAuthorization({ subcommand: 'event', isGuildManager: true }).allowed, true);
  assert.equal(evaluateSlashCommandAuthorization({ subcommand: 'link', isGuildManager: false }).allowed, false);
  assert.equal(evaluateSlashCommandAuthorization({ subcommand: 'connect', isGuildManager: true }).allowed, true);
});

test('Distribution aggregator NEVER marks partial failure as published', () => {
  assert.equal(
    aggregateDistributionStatus([
      { platform: 'sidequest_feed', status: 'Published', message: 'ok' },
      { platform: 'discord_webhook', status: 'Failed', message: '500' },
    ]),
    'partial'
  );
  assert.equal(
    aggregateDistributionStatus([
      { platform: 'sidequest_feed', status: 'Published', message: 'ok' },
      { platform: 'smart_link', status: 'Published', message: 'ok' },
    ]),
    'published'
  );
  assert.equal(
    aggregateDistributionStatus([
      { platform: 'discord_webhook', status: 'Permission Missing', message: 'no hook' },
    ]),
    'action_required'
  );
});

test('Public FIXLOOP resolution sanitizer strips secrets, webhooks, IPs, emails, and user paths', () => {
  const dirty =
    'Error contacting https://discord.com/api/webhooks/12345/abcdefTOKEN from 192.168.1.5:30120 email admin@example.com path C:\\Users\\Baha\\server token Bearer eyJhbGciOiJIUzI1NiJ9';
  const clean = sanitizePublicResolutionText(dirty);
  assert.equal(clean.includes('abcdefTOKEN'), false);
  assert.equal(clean.includes('192.168.1.5'), false);
  assert.equal(clean.includes('admin@example.com'), false);
  assert.equal(clean.includes('Baha'), false);
  assert.equal(clean.includes('eyJhbGciOiJIUzI1NiJ9'), false);
});
