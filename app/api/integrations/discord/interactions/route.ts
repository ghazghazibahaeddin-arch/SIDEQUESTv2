import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { db, isDatabaseConfigured } from '@/src/db/index.ts';
import { communities, communityEvents, fivemHeartbeats, fixVerifications, issues, servers } from '@/src/db/schema.ts';
import {
  isCommunityBoardPubliclyAccessible,
  PUBLIC_OPEN_ISSUE_EXCLUDED_STATUSES,
  resolveCommunityLinkedServerId,
  resolvePublicServerState,
} from '@/src/lib/community-board.ts';
import {
  evaluateSlashCommandAuthorization,
  SIDEQUEST_DISCORD_COMMANDS,
} from '@/src/lib/discord-commands.ts';
import {
  hasDiscordGuildManagerPermission,
  verifyDiscordInteractionSignature,
} from '@/src/lib/discord-interactions.ts';
import { resolveRequestOrigin } from '@/src/lib/oauth.ts';
import { readCleanSecretEnv } from '@/src/lib/secrets.ts';
import {
  claimWebhookDeliveryOnce,
  readBoundedRawBody,
  resolveRequestId,
  SecurityError,
  securityErrorResponse,
} from '@/src/lib/security/index.ts';
import { and, asc, desc, eq, gte, notInArray, sql } from 'drizzle-orm';

export const dynamic = 'force-dynamic';
const MAX_INTERACTION_BYTES = 256_000;
const EPHEMERAL_FLAG = 64;

interface DiscordOption {
  name?: string;
  value?: string | number | boolean;
  type?: number;
  options?: DiscordOption[];
}

function getOptionString(options: DiscordOption[] | undefined, key: string): string {
  if (!Array.isArray(options)) return '';
  const match = options.find((o) => String(o.name || '').toLowerCase() === key.toLowerCase());
  return match && match.value !== undefined && match.value !== null ? String(match.value).trim() : '';
}

function reply(content: string, ephemeral = true) {
  return NextResponse.json({
    type: 4,
    data: {
      content: content.slice(0, 1900),
      allowed_mentions: { parse: [] },
      ...(ephemeral ? { flags: EPHEMERAL_FLAG } : {}),
    },
  });
}

function replyWithBoardEmbed(params: {
  title: string;
  description: string;
  url: string;
  fields: Array<{ name: string; value: string; inline?: boolean }>;
}) {
  return NextResponse.json({
    type: 4,
    data: {
      content: '',
      embeds: [
        {
          title: params.title.slice(0, 256),
          description: params.description.slice(0, 3500),
          url: params.url,
          fields: params.fields.slice(0, 8).map((f) => ({
            name: f.name.slice(0, 256),
            value: f.value.slice(0, 900),
            inline: Boolean(f.inline),
          })),
        },
      ],
      allowed_mentions: { parse: [] },
    },
  });
}

export async function GET() {
  const configured = Boolean(readCleanSecretEnv('DISCORD_PUBLIC_KEY'));
  return NextResponse.json(
    {
      ok: true,
      interactionsConfigured: configured,
      verificationMethod: 'Ed25519 + 5m timestamp window + replay deduplication',
      commands: SIDEQUEST_DISCORD_COMMANDS.map((c) => ({
        command: `/${c.name} ${c.subcommand}`,
        description: c.descriptionEn,
        requiresManager: c.requiresManager,
      })),
    },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}

export async function POST(req: NextRequest) {
  const requestId = resolveRequestId(req);
  const publicKey = readCleanSecretEnv('DISCORD_PUBLIC_KEY');
  if (!publicKey) {
    return NextResponse.json(
      { error: 'DISCORD_PUBLIC_KEY is not configured on this server.' },
      { status: 503 }
    );
  }

  let rawBody: string;
  try {
    rawBody = await readBoundedRawBody(req, MAX_INTERACTION_BYTES, requestId);
  } catch (err) {
    if (err instanceof SecurityError) return securityErrorResponse(err, requestId);
    return NextResponse.json({ error: 'Unable to read request body.' }, { status: 400 });
  }

  const sigCheck = verifyDiscordInteractionSignature({
    publicKeyHex: publicKey,
    signatureHex: req.headers.get('x-signature-ed25519'),
    timestamp: req.headers.get('x-signature-timestamp'),
    rawBody,
  });
  if (!sigCheck.ok) {
    return NextResponse.json(
      { error: sigCheck.reason || 'Invalid request signature.' },
      { status: 401 }
    );
  }

  let payload: Record<string, unknown>;
  try {
    const parsed = JSON.parse(rawBody) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return NextResponse.json({ error: 'Invalid interaction payload.' }, { status: 400 });
    }
    payload = parsed as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'Malformed JSON body.' }, { status: 400 });
  }

  const type = Number(payload.type);

  // 1. Stateless Discord Developer Portal PING verification handshake
  if (type === 1) {
    return NextResponse.json({ type: 1 });
  }

  if (type !== 2) {
    return reply('Unsupported Discord interaction type.', true);
  }

  const data = (payload.data || {}) as { name?: string; options?: DiscordOption[] };
  const rootName = String(data.name || '').toLowerCase();
  const topOpt = Array.isArray(data.options) ? data.options[0] : undefined;
  const subcommand =
    rootName === 'sq' && topOpt?.type === 1
      ? String(topOpt.name || '').toLowerCase()
      : rootName === 'sq'
        ? String(topOpt?.name || 'status').toLowerCase()
        : rootName;
  const subOptions = topOpt?.type === 1 ? topOpt.options : data.options;

  const member = (payload.member || {}) as {
    permissions?: string;
    user?: { id?: string; username?: string };
  };
  const isGuildManager = hasDiscordGuildManagerPermission(member.permissions);
  const authz = evaluateSlashCommandAuthorization({ subcommand, isGuildManager });
  if (!authz.allowed) {
    return reply(authz.reason || 'Unauthorized command.', true);
  }

  // Deduplicate mutating/command interactions against retries/replays
  const interactionId = String(payload.id || '').trim();
  if (interactionId) {
    const dedup = await claimWebhookDeliveryOnce('discord_interaction', interactionId, `sq:${subcommand}`);
    if (dedup.backend === 'error') {
      return NextResponse.json({ error: 'Interaction deduplication store unavailable.' }, { status: 503 });
    }
    if (dedup.duplicate) {
      return reply('Duplicate interaction ignored.', true);
    }
  }

  const origin = resolveRequestOrigin(req);
  const guildId = String(payload.guild_id || '').trim();

  if (subcommand === 'connect') {
    return reply(
      `Connect this Discord guild inside SIDEQUEST Integrations Center:\n${origin}/integrations`,
      true
    );
  }
  if (subcommand === 'link') {
    return reply(
      `Create or manage allowlisted Smart Links for this guild:\n${origin}/links`,
      true
    );
  }

  if (!isDatabaseConfigured()) {
    return reply('SIDEQUEST database is not configured on this environment.', true);
  }

  // Resolve linked community by Discord guild_id stored in discord_config JSONB
  let linkedCommunity: typeof communities.$inferSelect | null = null;
  if (guildId && /^\d{10,30}$/.test(guildId)) {
    const matched = await db
      .select()
      .from(communities)
      .where(sql`${communities.discordConfig}->>'guildId' = ${guildId}`)
      .limit(1);
    linkedCommunity = matched[0] || null;
  }

  if (subcommand === 'status') {
    if (!linkedCommunity) {
      return reply(
        `This Discord server is not yet linked to a SIDEQUEST community. An administrator can connect it at ${origin}/integrations`,
        true
      );
    }
    const mappedServerId = resolveCommunityLinkedServerId(
      linkedCommunity.discordConfig as Record<string, unknown> | null
    );
    if (!mappedServerId) {
      return reply(
        `Community **${linkedCommunity.name}** does not have an explicitly linked FiveM server yet. Choose \`linkedServerId\` at ${origin}/integrations (never auto-selects the first server).`,
        true
      );
    }
    const [srv] = await db
      .select({
        id: servers.id,
        name: servers.name,
        availability: servers.availability,
        framework: servers.framework,
        artifactVersion: servers.artifactVersion,
      })
      .from(servers)
      .where(and(eq(servers.id, mappedServerId), eq(servers.ownerId, linkedCommunity.ownerId)))
      .limit(1);
    if (!srv) {
      return reply(`The explicitly linked FiveM server for **${linkedCommunity.name}** is unavailable or not owned by this community.`, true);
    }
    const recentHbs = await db
      .select()
      .from(fivemHeartbeats)
      .where(eq(fivemHeartbeats.serverId, srv.id))
      .orderBy(desc(fivemHeartbeats.receivedAt))
      .limit(5);
    const latestRealHb =
      recentHbs.find((hb) => {
        const meta = hb.metadata && typeof hb.metadata === 'object' ? (hb.metadata as Record<string, unknown>) : {};
        return meta.authSource !== 'owner_diagnostic' && meta.source !== 'owner_diagnostic';
      }) || null;
    const runtimeState = resolvePublicServerState(
      latestRealHb
        ? {
            receivedAt: latestRealHb.receivedAt,
            status: latestRealHb.status,
            errorMessage: latestRealHb.errorMessage,
            metadata: latestRealHb.metadata,
          }
        : null
    );
    return reply(
      `**${linkedCommunity.name}** · Server: **${srv.name}**\nState: \`${runtimeState.state}\` (${runtimeState.label}) · Framework: \`${srv.framework}\` · Artifact: \`${srv.artifactVersion}\``,
      false
    );
  }

  if (subcommand === 'board') {
    if (!isCommunityBoardPubliclyAccessible(linkedCommunity)) {
      return reply('This public Community Trust Board is disabled or not configured.', true);
    }
    const linkedServerId = resolveCommunityLinkedServerId(
      linkedCommunity!.discordConfig as Record<string, unknown> | null
    );
    if (!linkedServerId) {
      return reply(
        'Choose the FiveM server linked to this Discord community in SIDEQUEST Integrations (never auto-selects your first server).',
        true
      );
    }
    const [srv] = await db
      .select()
      .from(servers)
      .where(
        and(
          eq(servers.id, linkedServerId),
          eq(servers.publicStatusEnabled, true),
          eq(servers.isDemoData, false)
        )
      )
      .limit(1);
    if (!srv) {
      return reply('The linked server is unavailable or private.', true);
    }

    const recentHeartbeats = await db
      .select()
      .from(fivemHeartbeats)
      .where(eq(fivemHeartbeats.serverId, srv.id))
      .orderBy(desc(fivemHeartbeats.receivedAt))
      .limit(5);
    const latestRealHeartbeat =
      recentHeartbeats.find((hb) => {
        const meta = hb.metadata && typeof hb.metadata === 'object' ? (hb.metadata as Record<string, unknown>) : {};
        return meta.authSource !== 'owner_diagnostic' && meta.source !== 'owner_diagnostic';
      }) || null;

    const serverState = resolvePublicServerState(
      latestRealHeartbeat
        ? {
            receivedAt: latestRealHeartbeat.receivedAt,
            status: latestRealHeartbeat.status,
            errorMessage: latestRealHeartbeat.errorMessage,
            metadata: latestRealHeartbeat.metadata,
          }
        : null
    );

    const publicIssues = await db
      .select({
        referenceCode: issues.referenceCode,
        title: issues.title,
        status: issues.status,
      })
      .from(issues)
      .where(
        and(
          eq(issues.serverId, srv.id),
          eq(issues.isPublic, true),
          notInArray(issues.status, [...PUBLIC_OPEN_ISSUE_EXCLUDED_STATUSES])
        )
      )
      .orderBy(desc(issues.createdAt))
      .limit(3);

    const [{ verifiedCount }] = await db
      .select({ verifiedCount: sql<number>`count(distinct ${fixVerifications.issueId})::int` })
      .from(fixVerifications)
      .where(
        and(
          eq(fixVerifications.serverId, srv.id),
          eq(fixVerifications.verificationType, 'player_confirmed')
        )
      );

    const boardUrl = `${origin}/community/${linkedCommunity!.slug}/board`;
    const fields: Array<{ name: string; value: string; inline?: boolean }> = [
      { name: 'FXServer', value: serverState.state, inline: true },
      {
        name: 'Last heartbeat',
        value: serverState.ageSeconds === null ? 'Unknown' : `${serverState.ageSeconds}s ago`,
        inline: true,
      },
      { name: 'Player Verified Fixes', value: `${verifiedCount}`, inline: true },
      {
        name: 'FIXLOOP',
        value:
          publicIssues.length > 0
            ? publicIssues.map((i) => `• ${i.referenceCode}: ${i.title.slice(0, 60)} (${i.status})`).join('\n')
            : 'No open public reports.',
      },
      { name: 'Board', value: boardUrl },
    ];

    if (serverState.state === 'ONLINE' && latestRealHeartbeat) {
      fields.splice(2, 0, {
        name: 'Players (last sample)',
        value: `${latestRealHeartbeat.playerCount}/${latestRealHeartbeat.maxPlayers}`,
        inline: true,
      });
    }

    return replyWithBoardEmbed({
      title: `${linkedCommunity!.name} — Community Trust Board`,
      description: `${srv.name} · ${serverState.label}`,
      url: boardUrl,
      fields,
    });
  }

  if (subcommand === 'issue') {
    const code = getOptionString(subOptions, 'code').toUpperCase();
    if (!/^SQ-\d{1,8}$/.test(code)) {
      return reply('Provide a valid public FIXLOOP reference code (for example `SQ-1024`).', true);
    }
    const [iss] = await db
      .select({ referenceCode: issues.referenceCode, title: issues.title, status: issues.status, priority: issues.priority })
      .from(issues)
      .where(and(eq(issues.referenceCode, code), eq(issues.isPublic, true)))
      .limit(1);
    if (!iss) {
      return reply(`No public FIXLOOP issue found for \`${code}\`.`, true);
    }
    return reply(
      `**${iss.referenceCode}** — ${iss.title}\nStatus: \`${iss.status}\` · Priority: \`${iss.priority}\`\n${origin}/fixloop?issue=${encodeURIComponent(iss.referenceCode)}`,
      true
    );
  }

  if (subcommand === 'fixloop') {
    const recent = await db
      .select({ referenceCode: issues.referenceCode, status: issues.status })
      .from(issues)
      .where(
        and(
          eq(issues.isPublic, true),
          notInArray(issues.status, [...PUBLIC_OPEN_ISSUE_EXCLUDED_STATUSES])
        )
      )
      .orderBy(desc(issues.createdAt))
      .limit(5);
    if (recent.length === 0) {
      return reply(`No open public FIXLOOP issues right now. Browse all at ${origin}/fixloop`, false);
    }
    const lines = recent.map((r) => `• \`${r.referenceCode}\` — ${r.status}`).join('\n');
    return reply(`**Open Public FIXLOOP Incidents**\n${lines}\n${origin}/fixloop`, false);
  }

  if (subcommand === 'event') {
    if (!linkedCommunity) {
      return reply(`Link this guild first at ${origin}/integrations`, true);
    }
    if (linkedCommunity.visibility !== 'public') {
      return reply(`Events for **${linkedCommunity.name}** are private. Manage them at ${origin}/communities`, true);
    }
    const upcoming = await db
      .select({ id: communityEvents.id, title: communityEvents.title, startsAt: communityEvents.startsAt })
      .from(communityEvents)
      .where(
        and(
          eq(communityEvents.communityId, linkedCommunity.id),
          eq(communityEvents.isPublished, true),
          eq(communityEvents.isDemoData, false),
          gte(communityEvents.startsAt, new Date())
        )
      )
      .orderBy(asc(communityEvents.startsAt))
      .limit(1);
    if (upcoming.length === 0) {
      return reply(`No upcoming public events scheduled for **${linkedCommunity.name}**.`, true);
    }
    return reply(
      `**Upcoming Event — ${linkedCommunity.name}**\n${upcoming[0].title}\nStarts: ${upcoming[0].startsAt.toISOString()}\nRSVP: ${origin}/communities?community=${linkedCommunity.id}&event=${upcoming[0].id}`,
      false
    );
  }

  if (subcommand === 'creator') {
    return reply(`Creator directory shortcut (not live-filtered by guild): ${origin}/creators`, false);
  }

  if (subcommand === 'report') {
    if (!linkedCommunity) {
      return reply(
        `This Discord server is not linked to SIDEQUEST yet, so no FIXLOOP report was created. Ask an admin to link it at ${origin}/integrations`,
        true
      );
    }
    const summary = getOptionString(subOptions, 'summary') || getOptionString(subOptions, 'message');
    if (summary.length < 6) {
      return reply('Provide a short bug summary (at least 6 characters).', true);
    }
    const mappedReportServerId = resolveCommunityLinkedServerId(
      linkedCommunity.discordConfig as Record<string, unknown> | null
    );
    const srvRows = mappedReportServerId
      ? await db
          .select({ id: servers.id })
          .from(servers)
          .where(and(eq(servers.id, mappedReportServerId), eq(servers.ownerId, linkedCommunity.ownerId)))
          .limit(1)
      : [];
    const srv = srvRows[0];
    const refCode = `SQ-${crypto.randomInt(100000, 999999)}`;
    const trackingToken = crypto.randomBytes(16).toString('hex');
    const reporterLabel = String(member.user?.username || 'Discord User').slice(0, 64);
    const [created] = await db
      .insert(issues)
      .values({
        referenceCode: refCode,
        trackingToken,
        serverId: srv?.id ?? null,
        category: 'Discord Report',
        title: summary.slice(0, 140),
        description: `Submitted via Discord /sq report by ${reporterLabel} (guild ${guildId}).`,
        status: 'New',
        priority: 'medium',
        isPublic: false,
        reporterLabel,
      })
      .returning({ referenceCode: issues.referenceCode });
    return reply(
      `Report submitted privately to FIXLOOP triage as \`${created.referenceCode}\` for **${linkedCommunity.name}**.`,
      true
    );
  }

  return reply('Command handled.', true);
}
