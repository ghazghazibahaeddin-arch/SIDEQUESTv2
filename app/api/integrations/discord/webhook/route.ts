import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/src/db/index.ts';
import { integrations, servers } from '@/src/db/schema.ts';
import { verifyBearerUser, recordAuditLog } from '@/src/lib/auth.ts';
import {
  isValidDiscordWebhookUrl,
  maskDiscordWebhookUrl,
  parseAutomationRules,
  serializeAutomationRules,
} from '@/src/lib/integration-utils.ts';
import { decryptSecret, encryptSecret } from '@/src/lib/crypto-vault.ts';
import { canManageServerRow } from '@/src/lib/rbac.ts';
import { checkEndpointRateLimit, extractClientIp, rateLimitHeaders } from '@/src/lib/rate-limit.ts';
import { parseJsonBody, parsePositiveInt, resolveAndVerifyExternalUrl } from '@/src/lib/validation.ts';
import { and, eq, isNull } from 'drizzle-orm';

export const dynamic = 'force-dynamic';

async function verifyWebhookServerAccess(userId: number, serverId: number): Promise<boolean> {
  const [srv] = await db.select().from(servers).where(eq(servers.id, serverId)).limit(1);
  if (!srv) return false;
  return canManageServerRow(userId, srv);
}

export async function POST(req: NextRequest) {
  const user = await verifyBearerUser(req);
  if (!user) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  }
  const rl = await checkEndpointRateLimit({
    operation: 'discord_webhook_post',
    ip: extractClientIp(req),
    userId: user.id,
    maxRequests: 30,
    ipMaxRequests: 60,
    windowMs: 60_000,
    sensitivity: 'standard',
  });
  if (!rl.allowed) {
    return NextResponse.json({ error: 'Rate limit exceeded.' }, { status: 429, headers: rateLimitHeaders(rl) });
  }

  try {
    const body = await parseJsonBody(req);
    if (!body) {
      return NextResponse.json({ error: 'Invalid JSON payload' }, { status: 400 });
    }
    const requestedServerId =
      body.serverId !== undefined && body.serverId !== null && body.serverId !== ''
        ? parsePositiveInt(body.serverId)
        : null;
    if (body.serverId !== undefined && body.serverId !== null && body.serverId !== '' && !requestedServerId) {
      return NextResponse.json({ error: 'Invalid serverId' }, { status: 400 });
    }
    const requestedIntegrationId = body.integrationId ? parsePositiveInt(body.integrationId) : null;

    const existing = requestedIntegrationId
      ? await db
          .select()
          .from(integrations)
          .where(
            and(
              eq(integrations.id, requestedIntegrationId),
              eq(integrations.userId, user.id),
              eq(integrations.provider, 'Discord Webhook')
            )
          )
          .limit(1)
      : await db
          .select()
          .from(integrations)
          .where(
            and(
              eq(integrations.userId, user.id),
              eq(integrations.provider, 'Discord Webhook'),
              requestedServerId ? eq(integrations.serverId, requestedServerId) : isNull(integrations.serverId)
            )
          )
          .limit(1);

    // Action 1: Update Automation Trigger Rules on existing webhook without requiring URL re-entry
    if (body.action === 'save_rules') {
      if (existing.length === 0) {
        return NextResponse.json(
          { error: 'Connect a Discord Webhook URL first before configuring automation rules.' },
          { status: 400 }
        );
      }
      const nextRules = serializeAutomationRules({
        ...parseAutomationRules(existing[0].config),
        ...(body.automationRules || {}),
      });
      const nextServerId =
        body.serverId !== undefined
          ? body.serverId
            ? parsePositiveInt(body.serverId)
            : null
          : existing[0].serverId;

      if (nextServerId !== null) {
        const allowed = await verifyWebhookServerAccess(user.id, nextServerId);
        if (!allowed) {
          return NextResponse.json(
            { error: 'Unauthorized: you can only bind Discord webhooks to servers you own or manage.' },
            { status: 403 }
          );
        }
      }

      const [updated] = await db
        .update(integrations)
        .set({
          serverId: nextServerId,
          config: { ...existing[0].config, ...nextRules },
        })
        .where(and(eq(integrations.id, existing[0].id), eq(integrations.userId, user.id)))
        .returning();

      await recordAuditLog({
        actorUserId: user.id,
        action: 'DISCORD_AUTOMATION_RULES_UPDATED',
        targetType: 'integration',
        targetId: 'Discord Webhook',
        metadata: nextRules,
      });

      return NextResponse.json({
        ok: true,
        integration: { ...updated, accessToken: undefined },
        rules: parseAutomationRules(updated.config),
      });
    }

    // Action 2: Test or Save Webhook URL
    const rawUrl = String(body.webhookUrl || '').trim();
    let webhookUrl = rawUrl;
    if (!rawUrl && body.useSavedWebhook && existing[0]?.accessToken) {
      try {
        webhookUrl = decryptSecret(existing[0].accessToken);
      } catch {
        return NextResponse.json(
          { error: 'Saved Discord Webhook URL could not be decrypted. Please re-enter the webhook URL.' },
          { status: 400 }
        );
      }
    }

    const serverId =
      body.serverId !== undefined
        ? body.serverId
          ? parsePositiveInt(body.serverId)
          : null
        : existing[0]?.serverId ?? null;

    if (serverId !== null) {
      const allowed = await verifyWebhookServerAccess(user.id, serverId);
      if (!allowed) {
        return NextResponse.json(
          { error: 'Unauthorized: you can only bind Discord webhooks to servers you own or manage.' },
          { status: 403 }
        );
      }
    }

    const title = String(body.title || 'SIDEQUEST NETWORK Integration Test').slice(0, 120);
    const description = String(
      body.description ||
        `Connected by @${user.handle}. Real FIXLOOP, FiveM /sqreport, GitHub releases, and Server OS updates will be dispatched to this webhook.`
    ).slice(0, 500);

    if (!isValidDiscordWebhookUrl(webhookUrl)) {
      return NextResponse.json(
        { error: 'Invalid Discord Webhook URL. Expected https://discord.com/api/webhooks/...' },
        { status: 400 }
      );
    }

    const verifiedWebhookUrl = await resolveAndVerifyExternalUrl(webhookUrl, 400);
    if (!verifiedWebhookUrl) {
      return NextResponse.json(
        { error: 'Discord Webhook URL must resolve to a valid public destination.' },
        { status: 400 }
      );
    }

    const discordRes = await fetch(verifiedWebhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
      body: JSON.stringify({
        username: 'SIDEQUEST NETWORK',
        embeds: [
          {
            title,
            description,
            color: 3899382,
            timestamp: new Date().toISOString(),
          },
        ],
      }),
    });

    const ok = discordRes.ok;
    const errorMsg = ok ? null : `Discord webhook returned HTTP ${discordRes.status}`;

    const maskedTarget = maskDiscordWebhookUrl(webhookUrl);
    const ruleConfig = serializeAutomationRules({
      ...parseAutomationRules(existing[0]?.config),
      ...(body.automationRules || {}),
    });

    const encryptedWebhookUrl = encryptSecret(webhookUrl);
    let savedRow;
    if (existing.length > 0) {
      const [updated] = await db
        .update(integrations)
        .set({
          serverId,
          status: ok ? 'connected' : 'error',
          accessToken: encryptedWebhookUrl,
          config: { ...existing[0].config, ...ruleConfig, target: maskedTarget },
          lastSyncAt: ok ? new Date() : existing[0].lastSyncAt,
          lastError: errorMsg,
        })
        .where(and(eq(integrations.id, existing[0].id), eq(integrations.userId, user.id)))
        .returning();
      savedRow = updated;
    } else {
      const [created] = await db
        .insert(integrations)
        .values({
          userId: user.id,
          serverId,
          provider: 'Discord Webhook',
          status: ok ? 'connected' : 'error',
          accessToken: encryptedWebhookUrl,
          scopes: ['webhook.incoming'],
          config: { ...ruleConfig, target: maskedTarget },
          lastSyncAt: ok ? new Date() : null,
          lastError: errorMsg,
          dataDisclosure:
            'Sends outbound FIXLOOP issue alerts, FiveM reports, GitHub releases, and Server OS status updates only to your configured webhook URL.',
        })
        .returning();
      savedRow = created;
    }

    await recordAuditLog({
      actorUserId: user.id,
      action: ok ? 'DISCORD_WEBHOOK_VERIFIED' : 'DISCORD_WEBHOOK_FAILED',
      targetType: 'integration',
      targetId: 'Discord Webhook',
      metadata: { status: discordRes.status },
    });

    if (!ok) {
      return NextResponse.json(
        { error: errorMsg, integration: { ...savedRow, accessToken: undefined } },
        { status: 400 }
      );
    }

    return NextResponse.json({
      ok: true,
      integration: { ...savedRow, accessToken: undefined },
    });
  } catch (err) {
    console.error('Discord webhook POST error:', err);
    return NextResponse.json({ error: 'Failed to dispatch Discord webhook' }, { status: 500 });
  }
}
