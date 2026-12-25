export type ObsAlertEventType =
  | 'campaign_join'
  | 'campaign_submission'
  | 'submission_verified'
  | 'achievement_unlocked'
  | 'community_event'
  | 'creator_announcement';

export type ObsAlertAnimation = 'slide' | 'pop' | 'fade' | 'broadcast';
export type ObsAlertSoundPreset = 'chime' | 'pulse' | 'fanfare' | 'silent';

export interface ObsOverlayWidgetBox {
  enabled: boolean;
  x: number; // % 0-90
  y: number; // % 0-90
  width: number; // px 220-720
  bgColor: string;
  textColor: string;
  accentColor?: string;
}

export interface ObsOverlayElementsConfig {
  profile: ObsOverlayWidgetBox & {
    showAvatar: boolean;
    showHandle: boolean;
    tagline: string;
  };
  campaign: ObsOverlayWidgetBox & {
    campaignSlug: string | null;
    showProgressBar: boolean;
    showParticipantCount: boolean;
  };
  communityEvents: ObsOverlayWidgetBox & {
    communityId: number | null;
    showSchedule: boolean;
    showRsvpCount: boolean;
  };
  announcements: ObsOverlayWidgetBox & {
    tickerText: string;
    showLatestCommunityPost: boolean;
  };
  leaderboard: ObsOverlayWidgetBox & {
    maxRows: number;
    showRecentSubmissions: boolean;
  };
  alerts: ObsOverlayWidgetBox & {
    durationMs: number;
    animation: ObsAlertAnimation;
    soundEnabled: boolean;
    soundPreset: ObsAlertSoundPreset;
    volume: number; // 0-100
    enabledEvents: ObsAlertEventType[];
  };
}

export interface ObsSceneItemSnapshot {
  sceneName: string;
  sceneItemId: number;
  sourceName: string;
  inputKind: string;
  enabled: boolean;
}

export interface ObsTelemetrySnapshot {
  fps: number | null;
  cpuUsage: number | null;
  memoryUsageMb: number | null;
  renderSkippedFrames: number | null;
  renderTotalFrames: number | null;
  outputSkippedFrames: number | null;
  outputTotalFrames: number | null;
  streamDurationSec: number | null;
  streamBitrateKbps: number | null;
  recordDurationSec: number | null;
  sceneItems: ObsSceneItemSnapshot[];
  reportedAt: string | null;
}

export interface ObsControlPermissions {
  allowSceneSwitch: boolean;
  allowSourceToggle: boolean;
  allowBrowserRefresh: boolean;
  allowedScenes: string[];
  allowedSources: string[];
}

export const ALLOWED_OBS_CONTROL_COMMANDS = [
  'switch_scene',
  'set_source_visibility',
  'refresh_browser_source',
] as const;

export type ObsControlCommandType = (typeof ALLOWED_OBS_CONTROL_COMMANDS)[number];

export const ALLOWED_OBS_ALERT_EVENTS: ObsAlertEventType[] = [
  'campaign_join',
  'campaign_submission',
  'submission_verified',
  'achievement_unlocked',
  'community_event',
  'creator_announcement',
];

export const DEFAULT_OBS_TELEMETRY: ObsTelemetrySnapshot = {
  fps: null,
  cpuUsage: null,
  memoryUsageMb: null,
  renderSkippedFrames: null,
  renderTotalFrames: null,
  outputSkippedFrames: null,
  outputTotalFrames: null,
  streamDurationSec: null,
  streamBitrateKbps: null,
  recordDurationSec: null,
  sceneItems: [],
  reportedAt: null,
};

export const DEFAULT_OBS_CONTROL_PERMISSIONS: ObsControlPermissions = {
  allowSceneSwitch: false,
  allowSourceToggle: false,
  allowBrowserRefresh: false,
  allowedScenes: [],
  allowedSources: [],
};

export function createDefaultOverlayElements(accentColor = '#3B82F6'): ObsOverlayElementsConfig {
  const safeAccent = /^#[0-9A-Fa-f]{6}$/.test(accentColor) ? accentColor : '#3B82F6';
  return {
    profile: {
      enabled: true,
      x: 3,
      y: 4,
      width: 340,
      bgColor: '#0B0F17',
      textColor: '#F8FAFC',
      accentColor: safeAccent,
      showAvatar: true,
      showHandle: true,
      tagline: 'SIDEQUEST LIVE STREAM',
    },
    campaign: {
      enabled: true,
      x: 3,
      y: 19,
      width: 360,
      bgColor: '#0F172A',
      textColor: '#F8FAFC',
      accentColor: safeAccent,
      campaignSlug: null,
      showProgressBar: true,
      showParticipantCount: true,
    },
    communityEvents: {
      enabled: true,
      x: 72,
      y: 4,
      width: 340,
      bgColor: '#0F172A',
      textColor: '#F8FAFC',
      accentColor: '#10B981',
      communityId: null,
      showSchedule: true,
      showRsvpCount: true,
    },
    announcements: {
      enabled: true,
      x: 3,
      y: 84,
      width: 560,
      bgColor: '#0B0F17',
      textColor: '#E2E8F0',
      accentColor: safeAccent,
      tickerText: '',
      showLatestCommunityPost: true,
    },
    leaderboard: {
      enabled: true,
      x: 72,
      y: 26,
      width: 340,
      bgColor: '#0B0F17',
      textColor: '#F8FAFC',
      accentColor: '#F59E0B',
      maxRows: 5,
      showRecentSubmissions: true,
    },
    alerts: {
      enabled: true,
      x: 34,
      y: 6,
      width: 420,
      bgColor: '#0B0F17',
      textColor: '#FFFFFF',
      accentColor: safeAccent,
      durationMs: 5500,
      animation: 'slide',
      soundEnabled: true,
      soundPreset: 'chime',
      volume: 65,
      enabledEvents: [
        'campaign_join',
        'campaign_submission',
        'submission_verified',
        'achievement_unlocked',
        'community_event',
        'creator_announcement',
      ],
    },
  };
}

function clampNum(value: unknown, min: number, max: number, fallback: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function safeHex(value: unknown, fallback: string): string {
  return typeof value === 'string' && /^#[0-9A-Fa-f]{6}$/.test(value.trim())
    ? value.trim()
    : fallback;
}

export function sanitizeOverlayElements(
  input: unknown,
  accentColor = '#3B82F6',
  base?: ObsOverlayElementsConfig
): ObsOverlayElementsConfig {
  const defaults = base || createDefaultOverlayElements(accentColor);
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return defaults;
  }
  const obj = input as Record<string, unknown>;

  const mergeBox = <T extends ObsOverlayWidgetBox>(
    raw: unknown,
    fallback: T
  ): ObsOverlayWidgetBox => {
    const r = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
    return {
      enabled: typeof r.enabled === 'boolean' ? r.enabled : fallback.enabled,
      x: clampNum(r.x, 0, 88, fallback.x),
      y: clampNum(r.y, 0, 88, fallback.y),
      width: clampNum(r.width, 220, 760, fallback.width),
      bgColor: safeHex(r.bgColor, fallback.bgColor),
      textColor: safeHex(r.textColor, fallback.textColor),
      accentColor: safeHex(r.accentColor, fallback.accentColor || accentColor),
    };
  };

  const pRaw = (obj.profile || {}) as Record<string, unknown>;
  const cRaw = (obj.campaign || {}) as Record<string, unknown>;
  const eRaw = (obj.communityEvents || {}) as Record<string, unknown>;
  const aRaw = (obj.announcements || {}) as Record<string, unknown>;
  const lRaw = (obj.leaderboard || {}) as Record<string, unknown>;
  const alRaw = (obj.alerts || {}) as Record<string, unknown>;

  const rawAnim = String(alRaw.animation || defaults.alerts.animation);
  const animation: ObsAlertAnimation =
    rawAnim === 'pop' || rawAnim === 'fade' || rawAnim === 'broadcast' ? rawAnim : 'slide';
  const rawSound = String(alRaw.soundPreset || defaults.alerts.soundPreset);
  const soundPreset: ObsAlertSoundPreset =
    rawSound === 'pulse' || rawSound === 'fanfare' || rawSound === 'silent' ? rawSound : 'chime';

  const enabledEvents = Array.isArray(alRaw.enabledEvents)
    ? alRaw.enabledEvents
        .map((v) => String(v))
        .filter((v): v is ObsAlertEventType =>
          (ALLOWED_OBS_ALERT_EVENTS as readonly string[]).includes(v)
        )
    : defaults.alerts.enabledEvents;

  const commIdParsed =
    eRaw.communityId === null || eRaw.communityId === ''
      ? null
      : Number.isInteger(Number(eRaw.communityId)) && Number(eRaw.communityId) > 0
      ? Number(eRaw.communityId)
      : defaults.communityEvents.communityId;

  return {
    profile: {
      ...mergeBox(obj.profile, defaults.profile),
      showAvatar: typeof pRaw.showAvatar === 'boolean' ? pRaw.showAvatar : defaults.profile.showAvatar,
      showHandle: typeof pRaw.showHandle === 'boolean' ? pRaw.showHandle : defaults.profile.showHandle,
      tagline:
        typeof pRaw.tagline === 'string'
          ? pRaw.tagline.trim().slice(0, 80)
          : defaults.profile.tagline,
    },
    campaign: {
      ...mergeBox(obj.campaign, defaults.campaign),
      campaignSlug:
        cRaw.campaignSlug === null || cRaw.campaignSlug === ''
          ? null
          : typeof cRaw.campaignSlug === 'string'
          ? cRaw.campaignSlug.trim().slice(0, 80)
          : defaults.campaign.campaignSlug,
      showProgressBar:
        typeof cRaw.showProgressBar === 'boolean'
          ? cRaw.showProgressBar
          : defaults.campaign.showProgressBar,
      showParticipantCount:
        typeof cRaw.showParticipantCount === 'boolean'
          ? cRaw.showParticipantCount
          : defaults.campaign.showParticipantCount,
    },
    communityEvents: {
      ...mergeBox(obj.communityEvents, defaults.communityEvents),
      communityId: commIdParsed,
      showSchedule:
        typeof eRaw.showSchedule === 'boolean'
          ? eRaw.showSchedule
          : defaults.communityEvents.showSchedule,
      showRsvpCount:
        typeof eRaw.showRsvpCount === 'boolean'
          ? eRaw.showRsvpCount
          : defaults.communityEvents.showRsvpCount,
    },
    announcements: {
      ...mergeBox(obj.announcements, defaults.announcements),
      tickerText:
        typeof aRaw.tickerText === 'string'
          ? aRaw.tickerText.trim().slice(0, 180)
          : defaults.announcements.tickerText,
      showLatestCommunityPost:
        typeof aRaw.showLatestCommunityPost === 'boolean'
          ? aRaw.showLatestCommunityPost
          : defaults.announcements.showLatestCommunityPost,
    },
    leaderboard: {
      ...mergeBox(obj.leaderboard, defaults.leaderboard),
      maxRows: clampNum(lRaw.maxRows, 1, 10, defaults.leaderboard.maxRows),
      showRecentSubmissions:
        typeof lRaw.showRecentSubmissions === 'boolean'
          ? lRaw.showRecentSubmissions
          : defaults.leaderboard.showRecentSubmissions,
    },
    alerts: {
      ...mergeBox(obj.alerts, defaults.alerts),
      durationMs: clampNum(alRaw.durationMs, 2000, 15000, defaults.alerts.durationMs),
      animation,
      soundEnabled:
        typeof alRaw.soundEnabled === 'boolean'
          ? alRaw.soundEnabled
          : defaults.alerts.soundEnabled,
      soundPreset,
      volume: clampNum(alRaw.volume, 0, 100, defaults.alerts.volume),
      enabledEvents,
    },
  };
}

export function sanitizeControlPermissions(
  input: unknown,
  current?: ObsControlPermissions
): ObsControlPermissions {
  const base = current || DEFAULT_OBS_CONTROL_PERMISSIONS;
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return base;
  }
  const obj = input as Record<string, unknown>;
  return {
    allowSceneSwitch:
      typeof obj.allowSceneSwitch === 'boolean' ? obj.allowSceneSwitch : base.allowSceneSwitch,
    allowSourceToggle:
      typeof obj.allowSourceToggle === 'boolean' ? obj.allowSourceToggle : base.allowSourceToggle,
    allowBrowserRefresh:
      typeof obj.allowBrowserRefresh === 'boolean'
        ? obj.allowBrowserRefresh
        : base.allowBrowserRefresh,
    allowedScenes: Array.isArray(obj.allowedScenes)
      ? obj.allowedScenes
          .slice(0, 40)
          .map((s) => String(s).trim().slice(0, 100))
          .filter(Boolean)
      : base.allowedScenes,
    allowedSources: Array.isArray(obj.allowedSources)
      ? obj.allowedSources
          .slice(0, 60)
          .map((s) => String(s).trim().slice(0, 100))
          .filter(Boolean)
      : base.allowedSources,
  };
}

export function sanitizeObsTelemetry(input: unknown): ObsTelemetrySnapshot {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ...DEFAULT_OBS_TELEMETRY };
  }
  const obj = input as Record<string, unknown>;
  const optFinite = (val: unknown, min: number, max: number, decimals = 1): number | null => {
    if (val === null || val === undefined || val === '') return null;
    const n = Number(val);
    if (!Number.isFinite(n)) return null;
    const clamped = Math.max(min, Math.min(max, n));
    const factor = Math.pow(10, decimals);
    return Math.round(clamped * factor) / factor;
  };
  const sceneItems: ObsSceneItemSnapshot[] = Array.isArray(obj.sceneItems)
    ? obj.sceneItems
        .slice(0, 80)
        .map((item) => {
          const r = item && typeof item === 'object' ? (item as Record<string, unknown>) : {};
          return {
            sceneName: String(r.sceneName || '').slice(0, 100),
            sceneItemId: Math.max(0, Math.trunc(Number(r.sceneItemId || 0))),
            sourceName: String(r.sourceName || '').slice(0, 100),
            inputKind: String(r.inputKind || '').slice(0, 64),
            enabled: Boolean(r.enabled),
          };
        })
        .filter((it) => it.sceneName && it.sourceName && it.sceneItemId > 0)
    : [];

  return {
    fps: optFinite(obj.fps, 0, 240, 1),
    cpuUsage: optFinite(obj.cpuUsage, 0, 100, 1),
    memoryUsageMb: optFinite(obj.memoryUsageMb, 0, 262144, 0),
    renderSkippedFrames: optFinite(obj.renderSkippedFrames, 0, 10_000_000, 0),
    renderTotalFrames: optFinite(obj.renderTotalFrames, 0, 100_000_000, 0),
    outputSkippedFrames: optFinite(obj.outputSkippedFrames, 0, 10_000_000, 0),
    outputTotalFrames: optFinite(obj.outputTotalFrames, 0, 100_000_000, 0),
    streamDurationSec: optFinite(obj.streamDurationSec, 0, 864_000, 0),
    streamBitrateKbps: optFinite(obj.streamBitrateKbps, 0, 100_000, 0),
    recordDurationSec: optFinite(obj.recordDurationSec, 0, 864_000, 0),
    sceneItems,
    reportedAt: new Date().toISOString(),
  };
}

export function validateObsCommandAgainstPermissions(params: {
  commandType: string;
  payload: Record<string, unknown>;
  permissions: ObsControlPermissions;
  knownScenes?: string[];
  knownSceneItems?: ObsSceneItemSnapshot[];
}): { allowed: true; commandType: ObsControlCommandType; sanitizedPayload: Record<string, unknown> } | { allowed: false; reason: string } {
  const { commandType, payload, permissions, knownScenes = [], knownSceneItems = [] } = params;

  if (commandType === 'switch_scene') {
    if (!permissions.allowSceneSwitch) {
      return { allowed: false, reason: 'Scene switching permission is disabled on this OBS connection.' };
    }
    const sceneName = String(payload.sceneName || '').trim().slice(0, 100);
    if (!sceneName) {
      return { allowed: false, reason: 'sceneName is required.' };
    }
    if (permissions.allowedScenes.length > 0 && !permissions.allowedScenes.includes(sceneName)) {
      return { allowed: false, reason: `Scene "${sceneName}" is not in the creator allowlist.` };
    }
    if (knownScenes.length > 0 && !knownScenes.includes(sceneName)) {
      return { allowed: false, reason: `Scene "${sceneName}" was not reported by local OBS.` };
    }
    return { allowed: true, commandType: 'switch_scene', sanitizedPayload: { sceneName } };
  }

  if (commandType === 'set_source_visibility') {
    if (!permissions.allowSourceToggle) {
      return { allowed: false, reason: 'Source visibility permission is disabled on this OBS connection.' };
    }
    const sceneName = String(payload.sceneName || '').trim().slice(0, 100);
    const sourceName = String(payload.sourceName || '').trim().slice(0, 100);
    const sceneItemId = Number(payload.sceneItemId);
    const enabled = Boolean(payload.enabled);
    if (!sceneName || !Number.isInteger(sceneItemId) || sceneItemId <= 0) {
      return { allowed: false, reason: 'Valid sceneName and sceneItemId are required.' };
    }
    if (
      permissions.allowedSources.length > 0 &&
      sourceName &&
      !permissions.allowedSources.includes(sourceName)
    ) {
      return { allowed: false, reason: `Source "${sourceName}" is not in the creator allowlist.` };
    }
    if (knownSceneItems.length > 0) {
      const matched = knownSceneItems.find(
        (it) => it.sceneName === sceneName && it.sceneItemId === sceneItemId
      );
      if (!matched) {
        return { allowed: false, reason: 'Target scene item was not found in current OBS telemetry.' };
      }
      if (
        permissions.allowedSources.length > 0 &&
        !permissions.allowedSources.includes(matched.sourceName)
      ) {
        return {
          allowed: false,
          reason: `Source "${matched.sourceName}" is not in the creator allowlist.`,
        };
      }
    }
    return {
      allowed: true,
      commandType: 'set_source_visibility',
      sanitizedPayload: { sceneName, sourceName, sceneItemId, enabled },
    };
  }

  if (commandType === 'refresh_browser_source') {
    if (!permissions.allowBrowserRefresh) {
      return { allowed: false, reason: 'Browser source refresh permission is disabled.' };
    }
    const inputName = String(payload.inputName || '').trim().slice(0, 100);
    if (!inputName) {
      return { allowed: false, reason: 'inputName is required.' };
    }
    if (permissions.allowedSources.length > 0 && !permissions.allowedSources.includes(inputName)) {
      return { allowed: false, reason: `Source "${inputName}" is not in the creator allowlist.` };
    }
    return { allowed: true, commandType: 'refresh_browser_source', sanitizedPayload: { inputName } };
  }

  return {
    allowed: false,
    reason: `Command "${commandType}" is outside the strict OBS control allowlist.`,
  };
}
