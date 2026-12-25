import { NextRequest, NextResponse } from 'next/server';
import crypto from 'node:crypto';
import { isDatabaseConfigured } from '@/src/db/index.ts';
import { verifyBearerUser } from '@/src/lib/auth.ts';
import { getGitHubAppConfig, verifyGitHubAppConnection } from '@/src/lib/github.ts';
import { isModeratorRole } from '@/src/lib/rbac.ts';
import {
  buildOAuthAuthorizeUrl,
  buildOAuthNonceCookieOptions,
  encodeSignedState,
  getOAuthRedirectUri,
  getProviderCallbackUrls,
  getProviderCredentials,
  getProviderHealthStatus,
  getProviderMeta,
  OAUTH_NONCE_COOKIE_NAME,
  resolveRequestOrigin,
  type OAuthProviderId,
} from '@/src/lib/oauth.ts';
import { checkEndpointRateLimit, extractClientIp, rateLimitHeaders } from '@/src/lib/rate-limit.ts';
import {
  getIntegrationEncryptionSecret,
  getSecretConfigurationStatus,
  getSessionSigningSecret,
  readCleanSecretEnv,
  SecretConfigurationError,
} from '@/src/lib/secrets.ts';

export const dynamic = 'force-dynamic';

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ provider: string }> }
) {
  const { provider: rawProvider } = await context.params;
  const origin = resolveRequestOrigin(req);
  const ip = extractClientIp(req);

  const rl = await checkEndpointRateLimit({
    operation: `oauth_url_${rawProvider === 'status' ? 'status' : 'init'}`,
    ip,
    maxRequests: rawProvider === 'status' ? 120 : 60,
    ipMaxRequests: rawProvider === 'status' ? 120 : 60,
    windowMs: 60_000,
    sensitivity: 'standard',
  });
  if (!rl.allowed) {
    return NextResponse.json(
      { error: 'Too many OAuth initialization requests. Please wait a moment.' },
      { status: 429, headers: rateLimitHeaders(rl) }
    );
  }

  const secretStatus = getSecretConfigurationStatus();
  const missingSecrets = [
    ...(!secretStatus.sessionSecretConfigured ? ['SESSION_SECRET'] : []),
    ...(!secretStatus.integrationEncryptionKeyConfigured ? ['INTEGRATION_ENCRYPTION_KEY'] : []),
  ];

  const caller = await verifyBearerUser(req);
  const isAdminCaller = Boolean(caller && isModeratorRole(caller.roles));

  if (rawProvider === 'status') {
    const discordStatus = getProviderHealthStatus('discord', origin);
    const githubStatus = getProviderHealthStatus('github', origin);
    const twitchStatus = getProviderHealthStatus('twitch', origin);

    if (!caller) {
      return NextResponse.json({
        authenticated: false,
        secretsConfigured: missingSecrets.length === 0,
        providers: {
          discord: { configured: discordStatus.configured, label: discordStatus.label },
          github: { configured: githubStatus.configured, label: githubStatus.label },
          twitch: { configured: twitchStatus.configured, label: twitchStatus.label },
        },
      });
    }

    const githubApp = getGitHubAppConfig();
    const discordBotTokenSet = Boolean(readCleanSecretEnv('DISCORD_BOT_TOKEN'));
    const discordBotClientIdSet = Boolean(
      readCleanSecretEnv('DISCORD_BOT_CLIENT_ID') || readCleanSecretEnv('DISCORD_CLIENT_ID')
    );
    const discordBotMissing = [
      ...(!discordBotTokenSet ? ['DISCORD_BOT_TOKEN'] : []),
      ...(!discordBotClientIdSet ? ['DISCORD_BOT_CLIENT_ID'] : []),
    ];
    const verifyGithubApp = isAdminCaller && req.nextUrl.searchParams.get('verifyGithubApp') === '1';
    const githubAppVerification = verifyGithubApp ? await verifyGitHubAppConnection() : undefined;

    const stripSensitiveProviderFields = (st: ReturnType<typeof getProviderHealthStatus>) =>
      isAdminCaller
        ? st
        : {
            configured: st.configured,
            label: st.label,
            callbackUrls: st.callbackUrls,
          };

    return NextResponse.json({
      authenticated: true,
      origin,
      secretsConfigured: missingSecrets.length === 0,
      ...(isAdminCaller
        ? {
            strictSecretsRequired: secretStatus.strict,
            missingSecrets,
          }
        : {}),
      providers: {
        discord: stripSensitiveProviderFields(discordStatus),
        github: stripSensitiveProviderFields(githubStatus),
        twitch: stripSensitiveProviderFields(twitchStatus),
      },
      discordBot: {
        configured: discordBotTokenSet && discordBotClientIdSet,
        clientIdConfigured: discordBotClientIdSet,
        ...(isAdminCaller ? { missingEnvVars: discordBotMissing } : {}),
      },
      githubApp: {
        configured: githubApp.configured,
        slug: githubApp.slug || null,
        slugValid: githubApp.slugValid,
        keyValid: githubApp.keyValid,
        webhookSecretConfigured: Boolean(readCleanSecretEnv('GITHUB_WEBHOOK_SECRET')),
        ...(isAdminCaller
          ? {
              slugError: githubApp.slugError || null,
              keyError: githubApp.keyError || null,
              webhookUrl: `${origin}/api/integrations/github/webhook`,
              missingEnvVars: githubApp.missingEnvVars,
              ...(githubAppVerification ? { liveVerification: githubAppVerification } : {}),
            }
          : {}),
      },
    });
  }

  const meta = getProviderMeta(rawProvider);
  if (!meta) {
    return NextResponse.json({ error: `Unsupported OAuth provider: ${rawProvider}` }, { status: 400 });
  }
  const provider = rawProvider as OAuthProviderId;

  if (req.nextUrl.searchParams.get('status') === '1') {
    const st = getProviderHealthStatus(provider, origin);
    return NextResponse.json(
      isAdminCaller
        ? st
        : {
            configured: st.configured,
            label: st.label,
            ...(caller ? { callbackUrls: st.callbackUrls } : {}),
          }
    );
  }

  const mode = req.nextUrl.searchParams.get('mode') === 'connect' ? 'connect' : 'signin';
  const currentUser = caller;
  if (mode === 'connect' && !currentUser) {
    return NextResponse.json({ error: 'Sign in first before linking an integration.' }, { status: 401 });
  }

  const redirectUri = getOAuthRedirectUri(origin, provider);
  const creds = getProviderCredentials(provider);

  if (!creds.configured) {
    return NextResponse.json(
      {
        configured: false,
        provider,
        label: meta.label,
        ...(isAdminCaller
          ? {
              missingEnvVars: creds.missingEnvVars,
              callbackUrls: getProviderCallbackUrls(provider),
              error: `${meta.label} requires ${creds.missingEnvVars.join(' & ')} in environment secrets.`,
            }
          : {
              error: `${meta.label} sign-in is not yet configured on this environment.`,
            }),
      },
      { status: 400 }
    );
  }

  if (!isDatabaseConfigured()) {
    return NextResponse.json(
      {
        configured: false,
        provider,
        label: meta.label,
        ...(isAdminCaller
          ? {
              missingEnvVars: ['DATABASE_URL'],
              callbackUrls: getProviderCallbackUrls(provider),
              error: 'Supabase PostgreSQL (DATABASE_URL) is not configured in environment Secrets.',
            }
          : {
              error: 'Database service is currently pending setup.',
            }),
      },
      { status: 503 }
    );
  }

  const rolesRaw = req.nextUrl.searchParams.get('roles');
  const workspaceRaw = req.nextUrl.searchParams.get('workspace') || undefined;
  const displayNameRaw = req.nextUrl.searchParams.get('displayName') || undefined;
  const handleRaw = req.nextUrl.searchParams.get('handle') || undefined;
  const frameworksRaw = req.nextUrl.searchParams.get('frameworks');
  const languagesRaw = req.nextUrl.searchParams.get('languages');
  const starterWorkspaceName = req.nextUrl.searchParams.get('starterWorkspaceName') || undefined;
  const localeRaw = req.nextUrl.searchParams.get('locale');

  const missingSecretNames: string[] = [];
  let firstSecretErr: SecretConfigurationError | null = null;
  for (const checkFn of [getSessionSigningSecret, getIntegrationEncryptionSecret]) {
    try {
      checkFn();
    } catch (err) {
      if (err instanceof SecretConfigurationError) {
        if (!firstSecretErr) firstSecretErr = err;
        if (!missingSecretNames.includes(err.secretName)) {
          missingSecretNames.push(err.secretName);
        }
      } else {
        throw err;
      }
    }
  }
  if (missingSecretNames.length > 0) {
    console.error('OAuth state signing unavailable:', firstSecretErr?.message || missingSecretNames.join(', '));
    return NextResponse.json(
      {
        configured: false,
        provider,
        ...(isAdminCaller
          ? {
              missingEnvVars: missingSecretNames,
              callbackUrls: getProviderCallbackUrls(provider),
              error: `${firstSecretErr?.message || 'OAuth signing/encryption secrets are not configured.'} Configure ${missingSecretNames.join(' & ')} in environment secrets.`,
            }
          : {
              error: 'OAuth sign-in is temporarily unavailable on this environment.',
            }),
      },
      { status: 503 }
    );
  }

  const nonce = crypto.randomBytes(32).toString('hex');
  let state: string;
  try {
    state = encodeSignedState({
      provider,
      mode,
      userId: currentUser?.id,
      origin,
      roles: rolesRaw ? rolesRaw.split(',').map((s) => s.trim()).filter(Boolean) : undefined,
      activeWorkspace: workspaceRaw,
      displayName: displayNameRaw,
      handle: handleRaw,
      frameworks: frameworksRaw ? frameworksRaw.split(',').map((s) => s.trim()).filter(Boolean) : undefined,
      languages: languagesRaw ? languagesRaw.split(',').map((s) => s.trim()).filter(Boolean) : undefined,
      starterWorkspaceName: starterWorkspaceName?.trim() || undefined,
      locale: localeRaw === 'ar' ? 'ar' : localeRaw === 'en' ? 'en' : undefined,
      exp: Date.now() + 10 * 60 * 1000,
      nonce,
    });
  } catch (err) {
    console.error('OAuth state signing unavailable:', err);
    if (err instanceof SecretConfigurationError) {
      return NextResponse.json(
        {
          configured: false,
          provider,
          missingEnvVars: [err.secretName],
          callbackUrls: getProviderCallbackUrls(provider),
          error: `${err.message} Configure ${err.secretName} in environment secrets.`,
        },
        { status: 503 }
      );
    }
    return NextResponse.json(
      { error: 'OAuth session signing is not configured on this environment.' },
      { status: 503 }
    );
  }

  const url = buildOAuthAuthorizeUrl({
    provider,
    clientId: creds.clientId,
    redirectUri,
    state,
  });

  const response = NextResponse.json({
    configured: true,
    provider,
    redirectUri,
    callbackUrls: getProviderCallbackUrls(provider),
    url,
  });
  response.cookies.set(
    OAUTH_NONCE_COOKIE_NAME,
    nonce,
    buildOAuthNonceCookieOptions(origin.startsWith('https://'), 600)
  );
  return response;
}
