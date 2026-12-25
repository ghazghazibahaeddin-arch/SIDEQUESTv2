import { register } from 'node:module';
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

register('./helpers/next-test-loader.mjs', import.meta.url);

const ROOT = process.cwd();

test('Discord Community OS: canManageDiscordGuild enforces owner / Admin (0x8) / Manage Guild (0x20) and buildDiscordBotInviteUrl validates clientId', async () => {
  const {
    DISCORD_PERM_ADMINISTRATOR,
    DISCORD_PERM_MANAGE_GUILD,
    canManageDiscordGuild,
    buildDiscordBotInviteUrl,
  } = await import('../src/lib/integration-utils.ts');

  assert.equal(canManageDiscordGuild({ owner: true, permissions: '0' }), true);
  assert.equal(canManageDiscordGuild({ owner: false, permissions: String(DISCORD_PERM_ADMINISTRATOR) }), true);
  assert.equal(canManageDiscordGuild({ owner: false, permissions: String(DISCORD_PERM_MANAGE_GUILD) }), true);
  assert.equal(
    canManageDiscordGuild({ owner: false, permissions: String(DISCORD_PERM_ADMINISTRATOR | BigInt(0x800)) }),
    true
  );
  // Non-privileged member (VIEW_CHANNEL | SEND_MESSAGES = 0x400 | 0x800 = 3072)
  assert.equal(canManageDiscordGuild({ owner: false, permissions: '3072' }), false);
  assert.equal(canManageDiscordGuild({ owner: false, permissions: 'not-a-number' }), false);
  assert.equal(canManageDiscordGuild({}), false);

  assert.equal(buildDiscordBotInviteUrl({ clientId: 'invalid-id' }), null);
  const invite = buildDiscordBotInviteUrl({
    clientId: '123456789012345678',
    guildId: '987654321098765432',
  });
  assert.ok(invite);
  const parsed = new URL(invite);
  assert.equal(parsed.origin, 'https://discord.com');
  assert.equal(parsed.searchParams.get('client_id'), '123456789012345678');
  assert.equal(parsed.searchParams.get('guild_id'), '987654321098765432');
  assert.equal(parsed.searchParams.get('disable_guild_select'), 'true');
  assert.equal(parsed.searchParams.get('scope'), 'bot applications.commands');
});

test('GitHub Developer Workbench: RS256 App JWT, write permissions, SemVer tag normalization, and FIXLOOP code extraction', async () => {
  const {
    createGitHubAppJwt,
    canMutateGithubRepo,
    normalizeGitHubSemVerTag,
    isSemVerTag,
    extractFixloopCodesFromText,
    normalizePemPrivateKey,
    getGitHubAppConfig,
  } = await import('../src/lib/github.ts');
  const { readCleanSecretEnv } = await import('../src/lib/secrets.ts');
  const { getProviderCredentials } = await import('../src/lib/oauth.ts');
  const { getYoutubeCredentials } = await import('../src/lib/youtube.ts');

  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });

  // Verify PEM normalization across multi-line, escaped \\n, single-line space-collapsed, quotes, and base64
  const escapedPem = `"${privateKey.replace(/\n/g, '\\n')}"`;
  const singleLinePem = privateKey.replace(/\n+/g, ' ').trim();
  const base64Pem = Buffer.from(privateKey, 'utf8').toString('base64');
  for (const variant of [privateKey, escapedPem, singleLinePem, base64Pem]) {
    const normalized = normalizePemPrivateKey(variant);
    assert.ok(normalized.includes('-----BEGIN PRIVATE KEY-----'));
    assert.doesNotThrow(() => crypto.createPrivateKey(normalized));
  }

  const prevAppId = process.env.GITHUB_APP_ID;
  const prevAppKey = process.env.GITHUB_APP_PRIVATE_KEY;
  process.env.GITHUB_APP_ID = '"991234"';
  process.env.GITHUB_APP_PRIVATE_KEY = singleLinePem;
  try {
    const appCfg = getGitHubAppConfig();
    assert.equal(appCfg.configured, true);
    assert.equal(appCfg.keyValid, true);
    assert.equal(appCfg.appId, '991234');
  } finally {
    if (prevAppId === undefined) delete process.env.GITHUB_APP_ID;
    else process.env.GITHUB_APP_ID = prevAppId;
    if (prevAppKey === undefined) delete process.env.GITHUB_APP_PRIVATE_KEY;
    else process.env.GITHUB_APP_PRIVATE_KEY = prevAppKey;
  }

  // Verify readCleanSecretEnv strips quotes and rejects placeholders across OAuth & YouTube helpers
  const prevDiscId = process.env.DISCORD_CLIENT_ID;
  const prevDiscSec = process.env.DISCORD_CLIENT_SECRET;
  const prevYtId = process.env.GOOGLE_YOUTUBE_CLIENT_ID;
  process.env.DISCORD_CLIENT_ID = 'MY_DISCORD_CLIENT_ID';
  process.env.DISCORD_CLIENT_SECRET = 'placeholder_secret';
  process.env.GOOGLE_YOUTUBE_CLIENT_ID = '"yt-real-client-id"';
  try {
    assert.equal(readCleanSecretEnv('DISCORD_CLIENT_ID'), '');
    assert.equal(readCleanSecretEnv('GOOGLE_YOUTUBE_CLIENT_ID'), 'yt-real-client-id');
    assert.equal(getProviderCredentials('discord').configured, false);
    assert.equal(getYoutubeCredentials().clientId, 'yt-real-client-id');
  } finally {
    if (prevDiscId === undefined) delete process.env.DISCORD_CLIENT_ID;
    else process.env.DISCORD_CLIENT_ID = prevDiscId;
    if (prevDiscSec === undefined) delete process.env.DISCORD_CLIENT_SECRET;
    else process.env.DISCORD_CLIENT_SECRET = prevDiscSec;
    if (prevYtId === undefined) delete process.env.GOOGLE_YOUTUBE_CLIENT_ID;
    else process.env.GOOGLE_YOUTUBE_CLIENT_ID = prevYtId;
  }

  const jwt = createGitHubAppJwt({ appId: '991234', privateKey }, 1_750_000_000);
  assert.ok(jwt);
  const parts = jwt.split('.');
  assert.equal(parts.length, 3);
  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${parts[0]}.${parts[1]}`);
  verifier.end();
  const sig = Buffer.from(parts[2].replace(/-/g, '+').replace(/_/g, '/'), 'base64');
  assert.equal(verifier.verify(publicKey, sig), true);

  const payload = JSON.parse(Buffer.from(parts[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
  assert.equal(payload.iss, '991234');
  assert.equal(payload.iat, 1_750_000_000 - 60);
  assert.equal(payload.exp, 1_750_000_000 + 540);

  assert.equal(canMutateGithubRepo({ pull: true, push: false, maintain: false, admin: false }), false);
  assert.equal(canMutateGithubRepo({ pull: true, push: true }), true);
  assert.equal(canMutateGithubRepo({ maintain: true }), true);
  assert.equal(canMutateGithubRepo({ admin: true }), true);
  assert.equal(canMutateGithubRepo(null), false);

  assert.equal(normalizeGitHubSemVerTag('refs/tags/v2.4.1'), '2.4.1');
  assert.equal(isSemVerTag('v2.4.1-beta.1'), true);
  assert.equal(isSemVerTag('nightly-build'), false);

  assert.deepEqual(
    extractFixloopCodesFromText('Closes SQ-2041, fixes sq-9988 and verifies SQ-2041!'),
    ['SQ-2041', 'SQ-9988']
  );
});

test('YouTube & Twitch Media Linking: strict HTTPS allowlist & Clip Studio draft mapper', async () => {
  const { sanitizeFeaturedMediaLink, mapYoutubeVideoToClipStudioDraft } = await import(
    '../src/lib/integration-utils.ts'
  );

  const ytOk = sanitizeFeaturedMediaLink({
    provider: 'youtube',
    url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    title: 'Pursuit Highlight <script>',
    videoId: 'dQw4w9WgXcQ',
    linkedByUserId: 7,
  });
  assert.ok(ytOk);
  assert.equal(ytOk.provider, 'youtube');
  assert.equal(ytOk.mediaType, 'video');
  assert.equal(ytOk.title, 'Pursuit Highlight script');

  const twitchClipOk = sanitizeFeaturedMediaLink({
    provider: 'twitch',
    mediaType: 'clip',
    url: 'https://clips.twitch.tv/CleanVibrantFox',
    title: 'Drift Finals Clip',
    linkedByUserId: 7,
  });
  assert.ok(twitchClipOk);
  assert.equal(twitchClipOk.mediaType, 'clip');

  assert.equal(
    sanitizeFeaturedMediaLink({
      provider: 'youtube',
      url: 'javascript:alert(1)',
      linkedByUserId: 7,
    }),
    null
  );
  assert.equal(
    sanitizeFeaturedMediaLink({
      provider: 'twitch',
      url: 'http://twitch.tv/insecure',
      linkedByUserId: 7,
    }),
    null
  );
  assert.equal(
    sanitizeFeaturedMediaLink({
      provider: 'youtube',
      url: 'https://evil.example.com/watch?v=123',
      linkedByUserId: 7,
    }),
    null
  );

  const draft = mapYoutubeVideoToClipStudioDraft({
    videoId: 'abc_123XYZ',
    title: 'Heist Escape Run',
    channelTitle: 'ApexRP',
    durationSec: 40,
  });
  assert.equal(draft.sourceFilename, 'youtube:abc_123XYZ');
  assert.equal(draft.aspectRatio, '9:16');
  assert.equal(draft.captions.length, 2);
});

test('OAuth Revocation: revokeOAuthProviderToken calls real provider endpoints for Discord, Twitch, and GitHub', async () => {
  process.env.INTEGRATION_ENCRYPTION_KEY =
    process.env.INTEGRATION_ENCRYPTION_KEY ||
    'test_integration_secret_key_for_oauth_revocation_123456';
  process.env.DISCORD_CLIENT_ID = 'disc_client_1';
  process.env.DISCORD_CLIENT_SECRET = 'disc_secret_1';
  process.env.TWITCH_CLIENT_ID = 'twitch_client_1';
  process.env.TWITCH_CLIENT_SECRET = 'twitch_secret_1';
  process.env.GITHUB_CLIENT_ID = 'gh_client_1';
  process.env.GITHUB_CLIENT_SECRET = 'gh_secret_1';

  const { revokeOAuthProviderToken } = await import('../src/lib/oauth.ts');
  const { encryptSecret } = await import('../src/lib/crypto-vault.ts');

  const calls = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url: String(url), method: init.method || 'GET', body: String(init.body || '') });
    return new Response(null, { status: 204 });
  };

  try {
    const discToken = encryptSecret('discord_tok_abc');
    const twitchToken = encryptSecret('twitch_tok_xyz');
    const ghToken = encryptSecret('github_tok_123');

    const dRes = await revokeOAuthProviderToken('discord', discToken, true);
    const tRes = await revokeOAuthProviderToken('twitch', twitchToken, true);
    const gRes = await revokeOAuthProviderToken('github', ghToken, true);

    assert.equal(dRes.ok, true);
    assert.equal(tRes.ok, true);
    assert.equal(gRes.ok, true);

    assert.equal(calls[0].url, 'https://discord.com/api/oauth2/token/revoke');
    assert.match(calls[0].body, /token=discord_tok_abc/);
    assert.equal(calls[1].url, 'https://id.twitch.tv/oauth2/revoke');
    assert.match(calls[1].body, /token=twitch_tok_xyz/);
    assert.equal(calls[2].url, 'https://api.github.com/applications/gh_client_1/grant');
    assert.equal(calls[2].method, 'DELETE');
    assert.match(calls[2].body, /github_tok_123/);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Schema, migration, security invariants, and OBS isolation checks hold across codebase', () => {
  const schemaSrc = fs.readFileSync(path.join(ROOT, 'src/db/schema.ts'), 'utf8');
  const pgTables = schemaSrc.match(/\bpgTable\(/g) || [];
  assert.ok(pgTables.length >= 69, `Must preserve all 69+ PostgreSQL tables (found ${pgTables.length})`);
  assert.match(schemaSrc, /discordConfig:/);
  assert.match(schemaSrc, /featuredMedia:/);

  const migrationSql = fs.readFileSync(
    path.join(ROOT, 'supabase/migrations/0009_external_integrations_sync.sql'),
    'utf8'
  );
  assert.match(migrationSql, /ADD COLUMN IF NOT EXISTS discord_config/i);
  assert.match(migrationSql, /ADD COLUMN IF NOT EXISTS featured_media/i);

  const discordSync = fs.readFileSync(path.join(ROOT, 'app/api/integrations/discord/sync/route.ts'), 'utf8');
  assert.match(discordSync, /canManageDiscordGuild/);
  assert.match(discordSync, /status:\s*403/);
  assert.match(discordSync, /checkEndpointRateLimit/);

  const discordBot = fs.readFileSync(path.join(ROOT, 'app/api/integrations/discord/bot/route.ts'), 'utf8');
  assert.match(discordBot, /canModerateCommunity/);
  assert.match(discordBot, /canManageDiscordGuild/);
  assert.match(discordBot, /allowed_mentions:\s*\{\s*parse:\s*\[\]\s*\}/);

  const githubSync = fs.readFileSync(path.join(ROOT, 'app/api/integrations/github/sync/route.ts'), 'utf8');
  assert.match(githubSync, /canMutateGithubRepo/);
  assert.match(githubSync, /status:\s*403/);
  assert.match(githubSync, /Fix Released/);
  assert.match(githubSync, /serverResources/);
  assert.match(githubSync, /checkEndpointRateLimit/);

  const obsPanel = fs.readFileSync(path.join(ROOT, 'src/components/ObsStudioPanel.tsx'), 'utf8');
  assert.match(obsPanel, /127\.0\.0\.1/);
  assert.match(obsPanel, /Twitch Helix Stream Telemetry/);
});

test('Environment & Secret Hardening: strips wrapping quotes, rejects placeholders, and normalizes GitHub App PEM keys', async () => {
  const crypto = await import('node:crypto');
  const { readCleanSecretEnv, getSecretConfigurationStatus } = await import('../src/lib/secrets.ts');
  const { getProviderCredentials } = await import('../src/lib/oauth.ts');
  const { getYoutubeCredentials } = await import('../src/lib/youtube.ts');
  const { normalizePemPrivateKey, getGitHubAppConfig } = await import('../src/lib/github.ts');
  const { getDatabaseUrl } = await import('../src/db/index.ts');
  const { isCleanSupabaseUrl, isCleanSupabaseKey } = await import('../src/lib/supabase/config.ts');

  const snapshot = {
    DISCORD_CLIENT_ID: process.env.DISCORD_CLIENT_ID,
    DISCORD_CLIENT_SECRET: process.env.DISCORD_CLIENT_SECRET,
    GOOGLE_YOUTUBE_CLIENT_ID: process.env.GOOGLE_YOUTUBE_CLIENT_ID,
    GOOGLE_YOUTUBE_CLIENT_SECRET: process.env.GOOGLE_YOUTUBE_CLIENT_SECRET,
    GITHUB_APP_ID: process.env.GITHUB_APP_ID,
    GITHUB_APP_SLUG: process.env.GITHUB_APP_SLUG,
    GITHUB_APP_PRIVATE_KEY: process.env.GITHUB_APP_PRIVATE_KEY,
    GITHUB_APP_PRIVATE_KEY_BASE64: process.env.GITHUB_APP_PRIVATE_KEY_BASE64,
    DATABASE_URL: process.env.DATABASE_URL,
    SUPABASE_POOLER_URL: process.env.SUPABASE_POOLER_URL,
    SIDEQUEST_DATABASE_URL: process.env.SIDEQUEST_DATABASE_URL,
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    SUPABASE_SECRET_KEY: process.env.SUPABASE_SECRET_KEY,
    SESSION_SECRET: process.env.SESSION_SECRET,
    INTEGRATION_ENCRYPTION_KEY: process.env.INTEGRATION_ENCRYPTION_KEY,
  };

  try {
    // 1. Placeholders rejected and wrapping quotes stripped for OAuth + YouTube
    process.env.DISCORD_CLIENT_ID = '"your_discord_client_id"';
    process.env.DISCORD_CLIENT_SECRET = 'MY_DISCORD_CLIENT_SECRET';
    assert.equal(readCleanSecretEnv('DISCORD_CLIENT_ID'), '');
    assert.equal(getProviderCredentials('discord').configured, false);

    process.env.DISCORD_CLIENT_ID = '"123456"';
    assert.equal(readCleanSecretEnv('DISCORD_CLIENT_ID'), '');

    process.env.DISCORD_CLIENT_ID = '"123456789012345678"';
    process.env.DISCORD_CLIENT_SECRET = "'super_real_discord_secret_value'";
    const discordCreds = getProviderCredentials('discord');
    assert.equal(discordCreds.configured, true);
    assert.equal(discordCreds.clientId, '123456789012345678');
    assert.equal(discordCreds.clientSecret, 'super_real_discord_secret_value');

    process.env.GOOGLE_YOUTUBE_CLIENT_ID = '"yt-client-id.apps.googleusercontent.com"';
    process.env.GOOGLE_YOUTUBE_CLIENT_SECRET = "'yt-secret-xyz'";
    assert.equal(getYoutubeCredentials().oauthConfigured, true);
    assert.equal(getYoutubeCredentials().clientId, 'yt-client-id.apps.googleusercontent.com');

    // 2. Quoted DATABASE_URL & Supabase keys cleanly parsed
    process.env.DATABASE_URL = '"postgresql://postgres:strongpw@db.example.supabase.co:5432/postgres"';
    assert.equal(
      getDatabaseUrl(),
      'postgresql://postgres:strongpw@db.example.supabase.co:5432/postgres'
    );
    assert.equal(isCleanSupabaseUrl('"https://myproj.supabase.co/"'), 'https://myproj.supabase.co');
    assert.equal(
      isCleanSupabaseKey("'sb_publishable_valid_key_1234567890'"),
      'sb_publishable_valid_key_1234567890'
    );

    process.env.NEXT_PUBLIC_SUPABASE_URL = '"https://myproj.supabase.co"';
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = '"sb_publishable_valid_key_1234567890"';
    process.env.SUPABASE_SECRET_KEY = '"sb_secret_valid_key_1234567890abcdef"';
    process.env.SESSION_SECRET = `"${crypto.randomBytes(32).toString('hex')}"`;
    process.env.INTEGRATION_ENCRYPTION_KEY = `'${crypto.randomBytes(32).toString('hex')}'`;

    const secStatus = getSecretConfigurationStatus();
    assert.equal(secStatus.databaseUrlConfigured, true);
    assert.equal(secStatus.supabaseUrlConfigured, true);
    assert.equal(secStatus.supabasePublishableKeyConfigured, true);
    assert.equal(secStatus.supabaseSecretKeyConfigured, true);
    assert.equal(secStatus.sessionSecretConfigured, true);
    assert.equal(secStatus.integrationEncryptionKeyConfigured, true);

    // 3. GitHub App PEM normalization across multi-line, \n-escaped, single-line collapsed, and base64 forms
    const { privateKey: rsaPem } = crypto.generateKeyPairSync('rsa', {
      modulusLength: 2048,
      privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
      publicKeyEncoding: { type: 'pkcs1', format: 'pem' },
    });

    const escapedPem = `"${rsaPem.replace(/\n/g, '\\n')}"`;
    const collapsedPem = rsaPem.replace(/\r?\n/g, ' ').trim();
    const base64Pem = Buffer.from(rsaPem, 'utf8').toString('base64');

    for (const variant of [rsaPem, escapedPem, collapsedPem, base64Pem]) {
      const normalized = normalizePemPrivateKey(variant);
      assert.doesNotThrow(() => crypto.createPrivateKey(normalized));
    }

    process.env.GITHUB_APP_ID = '"2849105"';
    process.env.GITHUB_APP_SLUG = '"https://github.com/apps/SideQuest-App/installations/new"';
    process.env.GITHUB_APP_PRIVATE_KEY = collapsedPem;
    const ghCfg = getGitHubAppConfig();
    assert.equal(ghCfg.configured, true);
    assert.equal(ghCfg.keyValid, true);
    assert.equal(ghCfg.slugValid, true);
    assert.equal(ghCfg.slug, 'sidequest-app');
    assert.equal(ghCfg.appId, '2849105');

    process.env.GITHUB_APP_SLUG = 'https://github.com/user/some-repo';
    const badSlugCfg = getGitHubAppConfig();
    assert.equal(badSlugCfg.slugValid, false);
    assert.equal(badSlugCfg.slug, '');
    assert.ok(badSlugCfg.missingEnvVars.includes('GITHUB_APP_SLUG'));

    process.env.GITHUB_APP_SLUG = 'https://github.com/settings/apps/SideQuest-App';
    const settingsSlugCfg = getGitHubAppConfig();
    assert.equal(settingsSlugCfg.slugValid, true);
    assert.equal(settingsSlugCfg.slug, 'sidequest-app');

    // SUPABASE_POOLER_URL / SIDEQUEST_DATABASE_URL cleanly override stuck DATABASE_URL
    process.env.SUPABASE_POOLER_URL =
      'postgresql://postgres.proj:strongpw@aws-0-eu-central-1.pooler.supabase.com:5432/postgres';
    assert.equal(
      getDatabaseUrl(),
      'postgresql://postgres.proj:strongpw@aws-0-eu-central-1.pooler.supabase.com:5432/postgres'
    );
    delete process.env.SUPABASE_POOLER_URL;

    // DER-base64 & GITHUB_APP_PRIVATE_KEY_BASE64 fallback
    const derBase64 = crypto
      .createPrivateKey(rsaPem)
      .export({ type: 'pkcs1', format: 'der' })
      .toString('base64');
    assert.doesNotThrow(() => crypto.createPrivateKey(normalizePemPrivateKey(derBase64)));

    process.env.GITHUB_APP_PRIVATE_KEY = 'truncated-not-a-key';
    process.env.GITHUB_APP_PRIVATE_KEY_BASE64 = base64Pem;
    const b64FallbackCfg = getGitHubAppConfig();
    assert.equal(b64FallbackCfg.configured, true);
    assert.equal(b64FallbackCfg.keyValid, true);
    delete process.env.GITHUB_APP_PRIVATE_KEY_BASE64;

    process.env.GITHUB_APP_SLUG = 'sidequest-app';
    process.env.GITHUB_APP_ID = 'not-a-number';
    assert.equal(getGitHubAppConfig().configured, false);
  } finally {
    for (const [k, v] of Object.entries(snapshot)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

test('GitHub App webhook verifies X-Hub-Signature-256 strictly and accepts signed ping', async () => {
  const { verifyGitHubWebhookSignature } = await import('../src/lib/github.ts');
  const webhookRoute = await import('../app/api/integrations/github/webhook/route.ts');
  const { NextRequest } = await import('next/server');

  const secret = 'sq_test_github_webhook_secret_1234567890';
  const payload = JSON.stringify({ zen: 'Keep it logically awesome.', hook_id: 42 });
  const sig =
    'sha256=' + crypto.createHmac('sha256', secret).update(payload).digest('hex');

  assert.equal(verifyGitHubWebhookSignature(payload, sig, secret), true);
  assert.equal(verifyGitHubWebhookSignature(payload, 'sha256=' + '0'.repeat(64), secret), false);
  assert.equal(verifyGitHubWebhookSignature(payload, 'invalid', secret), false);
  assert.equal(verifyGitHubWebhookSignature(payload, sig, ''), false);

  const prevSecret = process.env.GITHUB_WEBHOOK_SECRET;
  const prevDb = process.env.DATABASE_URL;
  process.env.GITHUB_WEBHOOK_SECRET = secret;
  process.env.DATABASE_URL = 'postgresql://postgres:test@127.0.0.1:5432/postgres';
  try {
    const badRes = await webhookRoute.POST(
      new NextRequest('http://127.0.0.1:3000/api/integrations/github/webhook', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-github-event': 'ping',
          'x-hub-signature-256': 'sha256=' + 'f'.repeat(64),
        },
        body: payload,
      })
    );
    assert.equal(badRes.status, 401);

    const okRes = await webhookRoute.POST(
      new NextRequest('http://127.0.0.1:3000/api/integrations/github/webhook', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-github-event': 'ping',
          'x-github-delivery': 'deliv-1',
          'x-hub-signature-256': sig,
        },
        body: payload,
      })
    );
    assert.equal(okRes.status, 200);
    const okJson = await okRes.json();
    assert.equal(okJson.ok, true);
    assert.equal(okJson.event, 'ping');
  } finally {
    if (prevSecret === undefined) delete process.env.GITHUB_WEBHOOK_SECRET;
    else process.env.GITHUB_WEBHOOK_SECRET = prevSecret;
    if (prevDb === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = prevDb;
  }
});

test('GitHub App JWT generation produces cryptographically verifiable RS256 signatures for PKCS#1 and PKCS#8 keys', async () => {
  const { normalizePemPrivateKey, createGitHubAppJwt } = await import('../src/lib/github.ts');

  for (const type of ['pkcs1', 'pkcs8']) {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
    const rawPem = privateKey.export({ type, format: 'pem' }).toString();
    const quotedEscaped = `"${rawPem.replace(/\n/g, '\\n')}"`;
    const normalized = normalizePemPrivateKey(quotedEscaped);
    const jwt = createGitHubAppJwt({ appId: '1234567', privateKey: normalized });
    assert.ok(jwt);
    const parts = jwt.split('.');
    assert.equal(parts.length, 3);
    assert.equal(parts[0].length, 36);
    assert.equal(parts[1].length, 68);
    assert.equal(parts[2].length, 342);
    const verified = crypto.verify(
      'RSA-SHA256',
      Buffer.from(`${parts[0]}.${parts[1]}`),
      publicKey,
      Buffer.from(parts[2], 'base64url')
    );
    assert.equal(verified, true, `Expected RS256 verification to succeed for ${type}`);
  }
});

