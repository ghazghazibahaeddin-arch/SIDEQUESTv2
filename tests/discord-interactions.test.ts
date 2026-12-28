import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import { NextRequest } from 'next/server';
import {
  hasDiscordGuildManagerPermission,
  verifyDiscordInteractionSignature,
} from '../src/lib/discord-interactions.ts';
import * as interactionsRoute from '../app/api/integrations/discord/interactions/route.ts';

function generateDiscordKeyPair() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const spkiDer = publicKey.export({ format: 'der', type: 'spki' });
  const rawPubHex = spkiDer.subarray(spkiDer.length - 32).toString('hex');
  return { rawPubHex, privateKey };
}

function signBody(privateKey: crypto.KeyObject, timestamp: string, rawBody: string): string {
  const msg = Buffer.concat([Buffer.from(timestamp, 'utf8'), Buffer.from(rawBody, 'utf8')]);
  return crypto.sign(null, msg, privateKey).toString('hex');
}

test('DISCORD-INT-01: Ed25519 signature verifier accepts valid signature and rejects forged/stale/malformed', () => {
  const { rawPubHex, privateKey } = generateDiscordKeyPair();
  const body = JSON.stringify({ type: 1 });
  const nowSec = Math.floor(Date.now() / 1000);
  const ts = String(nowSec);
  const sig = signBody(privateKey, ts, body);

  assert.equal(
    verifyDiscordInteractionSignature({ publicKeyHex: rawPubHex, signatureHex: sig, timestamp: ts, rawBody: body }).ok,
    true
  );
  assert.equal(
    verifyDiscordInteractionSignature({ publicKeyHex: rawPubHex, signatureHex: '0'.repeat(128), timestamp: ts, rawBody: body }).ok,
    false
  );
  assert.equal(
    verifyDiscordInteractionSignature({
      publicKeyHex: rawPubHex,
      signatureHex: signBody(privateKey, String(nowSec - 600), body),
      timestamp: String(nowSec - 600),
      rawBody: body,
    }).ok,
    false
  );
  assert.equal(
    verifyDiscordInteractionSignature({ publicKeyHex: 'bad', signatureHex: sig, timestamp: ts, rawBody: body }).ok,
    false
  );
});

test('DISCORD-INT-02: guild manager bitfield allows ADMINISTRATOR (0x8) and MANAGE_GUILD (0x20) only', () => {
  assert.equal(hasDiscordGuildManagerPermission('0'), false);
  assert.equal(hasDiscordGuildManagerPermission('2048'), false);
  assert.equal(hasDiscordGuildManagerPermission('8'), true);
  assert.equal(hasDiscordGuildManagerPermission('32'), true);
  assert.equal(hasDiscordGuildManagerPermission('2147483647'), true);
  assert.equal(hasDiscordGuildManagerPermission('invalid'), false);
});

test('DISCORD-INT-03: route handles PING, fails closed without key, rejects bad sig, and enforces /sq RBAC', async () => {
  const prevKey = process.env.DISCORD_PUBLIC_KEY;
  try {
    delete process.env.DISCORD_PUBLIC_KEY;
    const missingRes = await interactionsRoute.POST(
      new NextRequest('https://networkofgta.ai.studio/api/integrations/discord/interactions', {
        method: 'POST',
        body: JSON.stringify({ type: 1 }),
      })
    );
    assert.equal(missingRes.status, 503);

    const { rawPubHex, privateKey } = generateDiscordKeyPair();
    process.env.DISCORD_PUBLIC_KEY = rawPubHex;
    const ts = String(Math.floor(Date.now() / 1000));

    // Invalid signature -> 401
    const badRes = await interactionsRoute.POST(
      new NextRequest('https://networkofgta.ai.studio/api/integrations/discord/interactions', {
        method: 'POST',
        headers: { 'x-signature-ed25519': 'a'.repeat(128), 'x-signature-timestamp': ts },
        body: JSON.stringify({ type: 1 }),
      })
    );
    assert.equal(badRes.status, 401);

    // Valid PING -> 200 { type: 1 }
    const pingBody = JSON.stringify({ type: 1 });
    const pingRes = await interactionsRoute.POST(
      new NextRequest('https://networkofgta.ai.studio/api/integrations/discord/interactions', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-signature-ed25519': signBody(privateKey, ts, pingBody),
          'x-signature-timestamp': ts,
        },
        body: pingBody,
      })
    );
    assert.equal(pingRes.status, 200);
    assert.deepEqual(await pingRes.json(), { type: 1 });

    // Non-manager player calling /sq event -> ephemeral unauthorized
    const playerCmdBody = JSON.stringify({
      id: `test-int-player-${Date.now()}`,
      type: 2,
      guild_id: '123456789012345678',
      member: { permissions: '2048', user: { id: '1', username: 'player' } },
      data: { name: 'sq', options: [{ name: 'event', type: 1 }] },
    });
    const playerRes = await interactionsRoute.POST(
      new NextRequest('https://networkofgta.ai.studio/api/integrations/discord/interactions', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-signature-ed25519': signBody(privateKey, ts, playerCmdBody),
          'x-signature-timestamp': ts,
        },
        body: playerCmdBody,
      })
    );
    assert.equal(playerRes.status, 200);
    const playerJson = await playerRes.json();
    assert.equal(playerJson.type, 4);
    assert.equal(playerJson.data.flags, 64);
    assert.match(playerJson.data.content, /Unauthorized/i);

    // Manager calling /sq connect -> allowed ephemeral link
    const mgrCmdBody = JSON.stringify({
      id: `test-int-mgr-${Date.now()}`,
      type: 2,
      guild_id: '123456789012345678',
      member: { permissions: '32', user: { id: '2', username: 'admin' } },
      data: { name: 'sq', options: [{ name: 'connect', type: 1 }] },
    });
    const mgrRes = await interactionsRoute.POST(
      new NextRequest('https://networkofgta.ai.studio/api/integrations/discord/interactions', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-signature-ed25519': signBody(privateKey, ts, mgrCmdBody),
          'x-signature-timestamp': ts,
        },
        body: mgrCmdBody,
      })
    );
    assert.equal(mgrRes.status, 200);
    const mgrJson = await mgrRes.json();
    assert.equal(mgrJson.type, 4);
    assert.match(mgrJson.data.content, /\/integrations/);
  } finally {
    if (prevKey === undefined) delete process.env.DISCORD_PUBLIC_KEY;
    else process.env.DISCORD_PUBLIC_KEY = prevKey;
  }
});
