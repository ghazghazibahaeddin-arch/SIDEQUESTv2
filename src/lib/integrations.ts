import { db } from '@/src/db/index.ts';
import { integrations } from '@/src/db/schema.ts';
import { recordAuditLog } from './auth.ts';
import { logRouteError } from './safe-log.ts';
import { getProviderCredentials, getProviderMeta, type OAuthProviderId } from './oauth.ts';
import { decryptSecret, encryptSecret } from './crypto-vault.ts';
import {
  isValidDiscordWebhookUrl,
  parseAutomationRules,
  type AutomationEventKey,
} from './integration-utils.ts';
import { resolveAndVerifyExternalUrl } from './validation.ts';
import { and, eq, or } from 'drizzle-orm';

export type IntegrationRow = typeof integrations.$inferSelect;

/**
 * Ensures an OAuth2 access token (Discord or Twitch) is valid and refreshes it via refresh_token
 * when expired or within a 60-second buffer. Encrypts and persists refreshed credentials to PostgreSQL.
 */
export async function ensureValidOAuthAccessToken(
  row: IntegrationRow,
  provider: Extract<OAuthProviderId, 'discord' | 'twitch'>,
  forceRefresh = false
): Promise<{ accessToken: string | null; refreshed: boolean; error?: string }> {
  const currentAccess = row.accessToken ? decryptSecret(row.accessToken) : '';
  const currentRefresh = row.refreshToken ? decryptSecret(row.refreshToken) : '';

  if (!currentAccess) {
    return { accessToken: null, refreshed: false, error: `Missing ${provider} access token.` };
  }

  const expiresSoon =
    Boolean(row.tokenExpiresAt) &&
    new Date(row.tokenExpiresAt!).getTime() - Date.now() < 60 * 1000;

  if (!forceRefresh && !expiresSoon) {
    return { accessToken: currentAccess, refreshed: false };
  }

  if (!currentRefresh) {
    if (forceRefresh) {
      await db
        .update(integrations)
        .set({
          status: 'expired',
          lastError: `OAuth2 session expired and no refresh token is stored for ${provider}.`,
        })
        .where(eq(integrations.id, row.id));
      return { accessToken: null, refreshed: false, error: `No refresh token stored for ${provider}. Reconnect OAuth2.` };
    }
    return { accessToken: currentAccess, refreshed: false };
  }

  const meta = getProviderMeta(provider)!;
  const creds = getProviderCredentials(provider);
  if (!creds.configured) {
    return { accessToken: currentAccess, refreshed: false, error: `${meta.label} credentials not configured.` };
  }

  try {
    const tokenRes = await fetch(meta.tokenUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      signal: AbortSignal.timeout(8000),
      body: new URLSearchParams({
        client_id: creds.clientId,
        client_secret: creds.clientSecret,
        grant_type: 'refresh_token',
        refresh_token: currentRefresh,
      }),
    });
    const tokenJson = await tokenRes.json().catch(() => ({}));

    if (!tokenRes.ok || !tokenJson.access_token) {
      const msg = String(tokenJson.error_description || tokenJson.message || tokenJson.error || `HTTP ${tokenRes.status}`);
      const isExpiredError =
        tokenRes.status === 400 ||
        tokenRes.status === 401 ||
        /invalid_grant|invalid_token|expired|revoked/i.test(msg);
      await db
        .update(integrations)
        .set({
          status: isExpiredError ? 'expired' : 'error',
          lastError: `Token refresh failed: ${msg.slice(0, 140)}`,
        })
        .where(eq(integrations.id, row.id));
      return { accessToken: null, refreshed: false, error: msg };
    }

    const nextExpiresAt =
      typeof tokenJson.expires_in === 'number'
        ? new Date(Date.now() + tokenJson.expires_in * 1000)
        : row.tokenExpiresAt;

    const freshAccess = String(tokenJson.access_token);
    const freshRefresh = tokenJson.refresh_token ? String(tokenJson.refresh_token) : currentRefresh;

    await db
      .update(integrations)
      .set({
        accessToken: encryptSecret(freshAccess),
        refreshToken: freshRefresh ? encryptSecret(freshRefresh) : row.refreshToken,
        tokenExpiresAt: nextExpiresAt,
        status: 'connected',
        lastError: null,
        lastSyncAt: new Date(),
      })
      .where(eq(integrations.id, row.id));

    return { accessToken: freshAccess, refreshed: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Network error refreshing OAuth token';
    return { accessToken: null, refreshed: false, error: msg };
  }
}

/**
 * Dispatches real outbound Discord Webhook notifications whenever matching automation rules are enabled.
 * Non-fatal by design: updates integration telemetry & audit logs without failing the primary API request.
 */
export async function dispatchDiscordAutomationWebhook(params: {
  userId?: number | null;
  serverId?: number | null;
  eventKey: AutomationEventKey;
  title: string;
  description: string;
  color?: number;
  url?: string;
  fields?: { name: string; value: string; inline?: boolean }[];
}): Promise<{ delivered: boolean; skippedReason?: string; status?: number }> {
  try {
    const conditions = [];
    if (params.serverId) conditions.push(eq(integrations.serverId, params.serverId));
    if (params.userId) conditions.push(eq(integrations.userId, params.userId));
    if (conditions.length === 0) {
      return { delivered: false, skippedReason: 'no_target_scope' };
    }

    const candidates = await db
      .select()
      .from(integrations)
      .where(
        and(
          eq(integrations.provider, 'Discord Webhook'),
          eq(integrations.status, 'connected'),
          conditions.length === 1 ? conditions[0] : or(...conditions)
        )
      )
      .limit(10);

    const hookRow = params.serverId
      ? candidates.find((c) => c.serverId === params.serverId && c.accessToken) ||
        (params.userId
          ? candidates.find((c) => c.serverId === null && c.userId === params.userId && c.accessToken)
          : undefined)
      : candidates.find((c) => c.userId === params.userId && c.serverId === null && c.accessToken) ||
        candidates.find((c) => c.userId === params.userId && c.accessToken);

    const webhookUrl = hookRow?.accessToken ? decryptSecret(hookRow.accessToken) : '';
    if (!hookRow || !webhookUrl || !isValidDiscordWebhookUrl(webhookUrl)) {
      return { delivered: false, skippedReason: 'no_connected_webhook' };
    }
    const verifiedWebhookUrl = await resolveAndVerifyExternalUrl(webhookUrl, 400);
    if (!verifiedWebhookUrl) {
      return { delivered: false, skippedReason: 'ssrf_blocked' };
    }

    const rules = parseAutomationRules(hookRow.config);
    if (!rules[params.eventKey]) {
      return { delivered: false, skippedReason: `rule_${params.eventKey}_disabled` };
    }

    const embed: Record<string, unknown> = {
      title: params.title.slice(0, 200),
      description: params.description.slice(0, 1200),
      color: params.color ?? 3899382,
      timestamp: new Date().toISOString(),
      footer: { text: `SIDEQUEST NETWORK · ${params.eventKey}` },
    };
    if (params.url) embed.url = params.url;
    if (params.fields && params.fields.length > 0) {
      embed.fields = params.fields.slice(0, 6).map((f) => ({
        name: f.name.slice(0, 100),
        value: f.value.slice(0, 400),
        inline: Boolean(f.inline),
      }));
    }

    const res = await fetch(verifiedWebhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
      body: JSON.stringify({
        username: 'SIDEQUEST NETWORK',
        embeds: [embed],
      }),
    });

    const ok = res.ok;
    await db
      .update(integrations)
      .set({
        lastSyncAt: ok ? new Date() : hookRow.lastSyncAt,
        lastError: ok ? null : `Webhook delivery HTTP ${res.status}`,
      })
      .where(eq(integrations.id, hookRow.id));

    await recordAuditLog({
      actorUserId: params.userId ?? hookRow.userId,
      action: ok ? 'DISCORD_AUTOMATION_SENT' : 'DISCORD_AUTOMATION_FAILED',
      targetType: 'integration',
      targetId: params.eventKey,
      metadata: {
        httpStatus: res.status,
        serverId: params.serverId ?? null,
        title: params.title.slice(0, 100),
      },
    });

    return { delivered: ok, status: res.status };
  } catch (err) {
    logRouteError('Discord automation webhook dispatch failed', err);
    return { delivered: false, skippedReason: 'dispatch_exception' };
  }
}
