import type {
  CompatibilityTestItem,
  IncidentClusterItem,
  IssueCommentItem,
  IssueItem,
  ResourceItem,
  ServerItem,
  ServerResourceItem,
} from '../types/platform.ts';

export type AutomationEventKey =
  | 'fixloop_critical'
  | 'fivem_ingame_report'
  | 'server_status_change'
  | 'github_release_synced'
  | 'twitch_go_live';

export const DEFAULT_AUTOMATION_RULES: Record<AutomationEventKey, boolean> = {
  fixloop_critical: true,
  fivem_ingame_report: true,
  server_status_change: true,
  github_release_synced: true,
  twitch_go_live: false,
};

export function parseAutomationRules(config?: Record<string, string> | null): Record<AutomationEventKey, boolean> {
  if (!config) return { ...DEFAULT_AUTOMATION_RULES };
  return {
    fixloop_critical: config.rule_fixloop_critical !== 'false',
    fivem_ingame_report: config.rule_fivem_ingame_report !== 'false',
    server_status_change: config.rule_server_status_change !== 'false',
    github_release_synced: config.rule_github_release_synced !== 'false',
    twitch_go_live: config.rule_twitch_go_live === 'true',
  };
}

export function serializeAutomationRules(rules: Partial<Record<AutomationEventKey, boolean>>): Record<string, string> {
  const merged = { ...DEFAULT_AUTOMATION_RULES, ...rules };
  return {
    rule_fixloop_critical: String(merged.fixloop_critical),
    rule_fivem_ingame_report: String(merged.fivem_ingame_report),
    rule_server_status_change: String(merged.server_status_change),
    rule_github_release_synced: String(merged.github_release_synced),
    rule_twitch_go_live: String(merged.twitch_go_live),
  };
}

export function normalizeRepoSlug(raw: string): string | null {
  const cleaned = raw
    .trim()
    .replace(/^https?:\/\/github\.com\//i, '')
    .replace(/\.git$/i, '')
    .replace(/^\/+|\/+$/g, '');
  const parts = cleaned.split('/').filter(Boolean);
  if (parts.length < 2) return null;
  if (
    parts[0] === '.' ||
    parts[0] === '..' ||
    parts[1] === '.' ||
    parts[1] === '..' ||
    !/^[A-Za-z0-9_.-]+$/.test(parts[0]) ||
    !/^[A-Za-z0-9_.-]+$/.test(parts[1])
  ) {
    return null;
  }
  return `${parts[0]}/${parts[1]}`;
}

export function isValidDiscordWebhookUrl(url: string): boolean {
  return /^https:\/\/(discord\.com|discordapp\.com|canary\.discord\.com|ptb\.discord\.com)\/api\/webhooks\/\d+\/[A-Za-z0-9_-]+$/.test(
    url.trim()
  );
}

export function maskDiscordWebhookUrl(url: string): string {
  return url.trim().replace(/\/[A-Za-z0-9_-]{8,}$/, '/••••••••');
}

export interface StackAdvisoryRow {
  serverResourceId: number;
  resourceName: string;
  declaredVersion: string;
  latestVersion: string | null;
  versionOutdated: boolean;
  frameworkMatch: boolean;
  latestCompatStatus: 'Tested and Passed' | 'Tested with Warnings' | 'Failed' | 'Untested';
  openIssueCount: number;
  advisoryLevel: 'healthy' | 'warning' | 'critical' | 'unknown';
  summary: string;
  linkedResourceId: number | null;
}

export interface ServerStackAdvisoryReport {
  serverId: number;
  healthScore: number;
  healthyCount: number;
  warningCount: number;
  criticalCount: number;
  rows: StackAdvisoryRow[];
}

export function evaluateServerStackAdvisories(params: {
  server: Pick<ServerItem, 'id' | 'framework' | 'artifactVersion'>;
  serverResources: ServerResourceItem[];
  resources: ResourceItem[];
  compatibilityTests: CompatibilityTestItem[];
  issues: IssueItem[];
}): ServerStackAdvisoryReport {
  const serverRegs = params.serverResources.filter((sr) => sr.serverId === params.server.id);
  const rows: StackAdvisoryRow[] = serverRegs.map((reg) => {
    const matchedResource = params.resources.find(
      (r) =>
        (reg.resourceId && r.id === reg.resourceId) ||
        r.name.toLowerCase() === reg.resourceName.toLowerCase()
    );

    const compatForResource = matchedResource
      ? params.compatibilityTests.filter((t) => t.resourceId === matchedResource.id)
      : [];
    const frameworkTest =
      compatForResource.find((t) => t.framework.toLowerCase() === params.server.framework.toLowerCase()) ||
      compatForResource[0];

    const latestCompatStatus: StackAdvisoryRow['latestCompatStatus'] = frameworkTest
      ? frameworkTest.status === 'Tested and Passed'
        ? 'Tested and Passed'
        : frameworkTest.status === 'Tested with Warnings'
        ? 'Tested with Warnings'
        : frameworkTest.status === 'Failed'
        ? 'Failed'
        : 'Untested'
      : 'Untested';

    const latestVersion = matchedResource?.currentVersion || null;
    const versionOutdated = Boolean(
      latestVersion &&
        reg.declaredVersion &&
        latestVersion.replace(/^v/i, '') !== reg.declaredVersion.replace(/^v/i, '')
    );

    const frameworkMatch = matchedResource
      ? matchedResource.frameworkCompatibility.some(
          (fw) =>
            fw.toLowerCase() === params.server.framework.toLowerCase() ||
            fw.toLowerCase() === 'standalone'
        )
      : true;

    const openIssueCount = params.issues.filter(
      (i) =>
        !['Resolved', "Won't Fix", 'Duplicate'].includes(i.status) &&
        ((i.resourceName && i.resourceName.toLowerCase() === reg.resourceName.toLowerCase()) ||
          (matchedResource && i.resourceId === matchedResource.id))
    ).length;

    let advisoryLevel: StackAdvisoryRow['advisoryLevel'] = 'healthy';
    const reasons: string[] = [];

    if (latestCompatStatus === 'Failed' || !frameworkMatch) {
      advisoryLevel = 'critical';
      if (latestCompatStatus === 'Failed') reasons.push('Compatibility check failed');
      if (!frameworkMatch) reasons.push(`Not listed for ${params.server.framework}`);
    } else if (latestCompatStatus === 'Tested with Warnings' || versionOutdated || openIssueCount >= 2) {
      advisoryLevel = 'warning';
      if (latestCompatStatus === 'Tested with Warnings') reasons.push('Compat test warnings');
      if (versionOutdated) reasons.push(`Installed v${reg.declaredVersion} vs latest v${latestVersion}`);
      if (openIssueCount >= 2) reasons.push(`${openIssueCount} open FIXLOOP issues`);
    } else if (latestCompatStatus === 'Untested' && !matchedResource) {
      advisoryLevel = 'unknown';
      reasons.push('Unlinked resource — run Compat Lab verification');
    } else if (openIssueCount === 1) {
      reasons.push('1 open FIXLOOP issue tracked');
    } else {
      reasons.push(`Verified on ${params.server.framework}`);
    }

    return {
      serverResourceId: reg.id,
      resourceName: reg.resourceName,
      declaredVersion: reg.declaredVersion,
      latestVersion,
      versionOutdated,
      frameworkMatch,
      latestCompatStatus,
      openIssueCount,
      advisoryLevel,
      summary: reasons.join(' · '),
      linkedResourceId: matchedResource?.id || null,
    };
  });

  const healthyCount = rows.filter((r) => r.advisoryLevel === 'healthy').length;
  const warningCount = rows.filter((r) => r.advisoryLevel === 'warning').length;
  const criticalCount = rows.filter((r) => r.advisoryLevel === 'critical').length;
  const total = rows.length || 1;
  const rawScore = Math.round(((healthyCount * 100 + warningCount * 60 + (rows.length - healthyCount - warningCount - criticalCount) * 75) / total));

  return {
    serverId: params.server.id,
    healthScore: rows.length === 0 ? 100 : Math.max(0, Math.min(100, rawScore)),
    healthyCount,
    warningCount,
    criticalCount,
    rows,
  };
}

export function formatSecondsToTimecode(totalSeconds: number): string {
  const sec = Math.max(0, Math.round(totalSeconds));
  const hrs = Math.floor(sec / 3600);
  const mins = Math.floor((sec % 3600) / 60);
  const rem = sec % 60;
  return [hrs, mins, rem].map((v) => String(v).padStart(2, '0')).join(':');
}

export function mapTwitchClipToStudioDraft(clip: {
  id: string;
  title: string;
  url: string;
  broadcaster_name?: string;
  duration?: number;
  game_id?: string;
}) {
  const durationSec = Math.max(5, Math.min(180, Math.round(clip.duration || 30)));
  const endTime = formatSecondsToTimecode(durationSec);
  const midTime = formatSecondsToTimecode(Math.floor(durationSec / 2));
  const broadcaster = clip.broadcaster_name || 'Creator';

  return {
    title: clip.title.slice(0, 110) || `Twitch Clip ${clip.id}`,
    sourceFilename: clip.url,
    aspectRatio: '9:16',
    startTime: '00:00:00',
    endTime,
    subtitleLang: 'en+ar',
    captions: [
      {
        start: '00:00:00',
        end: midTime,
        text: `${broadcaster}: ${clip.title}`.slice(0, 120),
      },
      {
        start: midTime,
        end: endTime,
        text: 'SIDEQUEST NETWORK · Verified FiveM Creator Clip',
      },
    ],
  };
}

export function formatFixloopMarkdownReport(params: {
  issue: IssueItem;
  server?: ServerItem | null;
  resource?: ResourceItem | null;
  cluster?: IncidentClusterItem | null;
  comments?: IssueCommentItem[];
}): string {
  const { issue, server, resource, cluster, comments = [] } = params;
  const lines: string[] = [
    `# [${issue.referenceCode}] ${issue.title}`,
    '',
    `- **Status:** ${issue.status}`,
    `- **Priority:** ${issue.priority.toUpperCase()}`,
    `- **Category:** ${issue.category}`,
    `- **Source:** ${issue.sourceChannel}`,
    `- **Tracking Token:** \`${issue.trackingToken}\``,
    `- **Created At:** ${issue.createdAt}`,
    '',
    '## Environment',
    `- **Server:** ${server ? `${server.name} (${server.region})` : 'Cross-Server / General'}`,
    `- **Resource:** ${issue.resourceName || resource?.name || 'N/A'} ${issue.resourceVersion ? `v${issue.resourceVersion}` : ''}`.trim(),
    `- **Framework:** ${issue.framework || server?.framework || 'N/A'}`,
    `- **FiveM Artifact:** ${issue.fivemArtifact || server?.artifactVersion || 'N/A'}`,
    issue.mapLocation ? `- **Map Location:** ${issue.mapLocation}` : '',
    '',
    '## Description',
    issue.description,
    '',
  ];

  if (issue.reproductionSteps) {
    lines.push('## Reproduction Steps', issue.reproductionSteps, '');
  }
  if (issue.errorSignature) {
    lines.push('## Error Signature', '```', issue.errorSignature, '```', '');
  }
  if (cluster) {
    lines.push(
      '## Correlated Network Cluster',
      `- **Cluster:** ${cluster.title}`,
      `- **Confidence:** ${cluster.confidenceScore}% (${cluster.reportCount} reports)`,
      `- **Fix Status:** ${cluster.fixStatus}`,
      cluster.knownWorkaround ? `- **Workaround:** ${cluster.knownWorkaround}` : '',
      ''
    );
  }
  if (comments.length > 0) {
    lines.push('## Public Discussion');
    for (const c of comments.slice(0, 6)) {
      lines.push(`- **${c.authorLabel}**: ${c.body}`);
    }
    lines.push('');
  }

  return lines.filter((l) => l !== '').join('\n');
}

export function normalizeUserHandle(raw: string): string | null {
  const cleaned = raw.trim().replace(/^@+/, '').toLowerCase();
  if (!/^[a-z0-9_]{3,24}$/.test(cleaned)) return null;
  return cleaned;
}

export function isValidHexColor(color: string): boolean {
  return /^#[0-9A-Fa-f]{6}$/.test(color.trim());
}

export function sanitizePortfolioLinks(raw: unknown): { label: string; url: string }[] {
  if (!Array.isArray(raw)) return [];
  const out: { label: string; url: string }[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const label = String(rec.label || '').trim().slice(0, 40);
    const url = String(rec.url || '').trim().slice(0, 300);
    if (!label || !/^https?:\/\/[^\s]+$/i.test(url)) continue;
    out.push({ label, url });
    if (out.length >= 6) break;
  }
  return out;
}

function escapeCsvCell(value: unknown): string {
  const str = String(value ?? '');
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function formatFixloopCsvExport(issues: IssueItem[]): string {
  const headers = [
    'referenceCode',
    'status',
    'priority',
    'category',
    'resourceName',
    'framework',
    'reporterLabel',
    'title',
    'errorSignature',
    'createdAt',
  ];
  const rows = [headers.join(',')];
  for (const issue of issues) {
    rows.push(
      [
        issue.referenceCode,
        issue.status,
        issue.priority,
        issue.category,
        issue.resourceName || '',
        issue.framework || '',
        issue.reporterLabel,
        issue.title,
        issue.errorSignature || '',
        issue.createdAt,
      ]
        .map(escapeCsvCell)
        .join(',')
    );
  }
  return rows.join('\n');
}

export const DISCORD_PERM_ADMINISTRATOR = BigInt(0x8);
export const DISCORD_PERM_MANAGE_GUILD = BigInt(0x20);

export function canManageDiscordGuild(guild: {
  owner?: boolean;
  permissions?: string | number | bigint | null;
}): boolean {
  if (guild?.owner === true) return true;
  if (guild?.permissions === undefined || guild?.permissions === null) return false;
  try {
    const raw = String(guild.permissions).trim();
    if (!/^\d+$/.test(raw)) return false;
    const perms = BigInt(raw);
    return (
      (perms & DISCORD_PERM_ADMINISTRATOR) === DISCORD_PERM_ADMINISTRATOR ||
      (perms & DISCORD_PERM_MANAGE_GUILD) === DISCORD_PERM_MANAGE_GUILD
    );
  } catch {
    return false;
  }
}

export function buildDiscordBotInviteUrl(params: {
  clientId: string;
  guildId?: string | null;
  permissionsBitmask?: string;
}): string | null {
  const clientId = String(params.clientId || '').trim();
  if (!/^\d{10,30}$/.test(clientId)) return null;
  const permissions = /^\d+$/.test(String(params.permissionsBitmask || ''))
    ? String(params.permissionsBitmask)
    : '268437504'; // Manage Roles + View Channels + Send Messages + Embed Links
  const url = new URL('https://discord.com/oauth2/authorize');
  url.searchParams.set('client_id', clientId);
  url.searchParams.set('scope', 'bot applications.commands');
  url.searchParams.set('permissions', permissions);
  if (params.guildId && /^\d{10,30}$/.test(String(params.guildId).trim())) {
    url.searchParams.set('guild_id', String(params.guildId).trim());
    url.searchParams.set('disable_guild_select', 'true');
  }
  return url.toString();
}

export function sanitizeFeaturedMediaLink(input: {
  provider: string;
  mediaType?: string;
  url: string;
  title?: string;
  videoId?: string | null;
  thumbnailUrl?: string | null;
  linkedByUserId: number;
}): {
  provider: 'youtube' | 'twitch';
  mediaType: 'video' | 'stream' | 'clip';
  url: string;
  title: string;
  videoId?: string;
  thumbnailUrl?: string;
  linkedByUserId: number;
  linkedAt: string;
} | null {
  const provider = input.provider === 'youtube' ? 'youtube' : input.provider === 'twitch' ? 'twitch' : null;
  if (!provider) return null;
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(String(input.url || '').trim());
  } catch {
    return null;
  }
  if (parsedUrl.protocol !== 'https:') return null;
  const host = parsedUrl.hostname.toLowerCase();
  const allowedHosts =
    provider === 'youtube'
      ? ['www.youtube.com', 'youtube.com', 'youtu.be', 'm.youtube.com']
      : ['www.twitch.tv', 'twitch.tv', 'clips.twitch.tv'];
  if (!allowedHosts.includes(host)) return null;

  let safeThumb: string | undefined;
  if (input.thumbnailUrl) {
    try {
      const thumbUrl = new URL(String(input.thumbnailUrl).trim());
      if (thumbUrl.protocol === 'https:') {
        safeThumb = thumbUrl.toString().slice(0, 400);
      }
    } catch {
      safeThumb = undefined;
    }
  }

  const mediaType: 'video' | 'stream' | 'clip' =
    provider === 'youtube'
      ? 'video'
      : input.mediaType === 'clip'
        ? 'clip'
        : 'stream';

  const cleanTitle = String(input.title || (provider === 'youtube' ? 'YouTube Showcase' : 'Twitch Showcase'))
    .replace(/[<>]/g, '')
    .trim()
    .slice(0, 140);

  return {
    provider,
    mediaType,
    url: parsedUrl.toString().slice(0, 400),
    title: cleanTitle || 'Featured Media',
    ...(input.videoId ? { videoId: String(input.videoId).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40) } : {}),
    ...(safeThumb ? { thumbnailUrl: safeThumb } : {}),
    linkedByUserId: input.linkedByUserId,
    linkedAt: new Date().toISOString(),
  };
}

export function mapYoutubeVideoToClipStudioDraft(video: {
  videoId: string;
  title: string;
  channelTitle?: string;
  durationSec?: number;
}) {
  const cleanId = String(video.videoId || 'youtube').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32) || 'youtube';
  const cleanTitle = String(video.title || 'YouTube Highlight').trim().slice(0, 100);
  const rawDuration = Number(video.durationSec ?? 45);
  const endSec = Math.min(90, Math.max(15, Number.isFinite(rawDuration) ? Math.round(rawDuration) : 45));
  const endMin = Math.floor(endSec / 60);
  const endRem = endSec % 60;
  return {
    title: `${cleanTitle} (Clip Studio)`,
    sourceFilename: `youtube:${cleanId}`,
    aspectRatio: '9:16' as const,
    startTime: '00:00',
    endTime: `${String(endMin).padStart(2, '0')}:${String(endRem).padStart(2, '0')}`,
    subtitleLang: 'en' as const,
    captions: [
      {
        start: '00:00',
        end: '00:04',
        text: cleanTitle,
      },
      {
        start: '00:04',
        end: '00:09',
        text: video.channelTitle
          ? `Imported from YouTube (${video.channelTitle})`
          : 'Imported from YouTube Creator Hub',
      },
    ],
  };
}


