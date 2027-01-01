'use client';

import React, { useMemo, useState } from 'react';
import {
  Activity,
  BarChart3,
  Bell,
  Bookmark,
  Calendar,
  Check,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  Layers,
  Megaphone,
  Plus,
  Radio,
  RefreshCw,
  Shield,
  Sliders,
  Trash2,
  Trophy,
  Tv,
  Volume2,
  Zap,
} from 'lucide-react';
import type {
  BootstrapPayload,
  CampaignItem,
  CampaignSubmissionItem,
  ObsConnectionSummary,
  ObsOverlayPresetSummary,
} from '../types/platform';
import { useAuth } from '../context/AuthContext';
import { copyTextToClipboard } from '../lib/clipboard';
import {
  ALLOWED_OBS_ALERT_EVENTS,
  createDefaultOverlayElements,
  DEFAULT_OBS_CONTROL_PERMISSIONS,
  sanitizeOverlayElements,
  type ObsAlertAnimation,
  type ObsAlertEventType,
  type ObsAlertSoundPreset,
  type ObsControlPermissions,
  type ObsOverlayElementsConfig,
} from '../lib/obs-streaming';

import { ObsProductionStudioExtras } from './studio/ObsProductionStudioExtras';
import { ObsMomentDeskPanel } from './obs/ObsMomentDeskPanel';

type ObsSubTab = 'bridge' | 'studio' | 'alerts' | 'moments' | 'production' | 'analytics';
type WidgetKey = keyof ObsOverlayElementsConfig;

const ALERT_EVENT_LABELS: Record<ObsAlertEventType, string> = {
  campaign_join: 'New Campaign Participant',
  campaign_submission: 'New Challenge Submission',
  submission_verified: 'Submission Verified',
  achievement_unlocked: 'Milestone Achievement (1000+ pts)',
  community_event: 'Community Event / RSVP',
  creator_announcement: 'Creator Live Announcement',
};

function previewAlertAudio(preset: ObsAlertSoundPreset, volumePct: number) {
  if (preset === 'silent' || volumePct <= 0 || typeof window === 'undefined') return;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return;
  try {
    const ctx = new AudioCtx();
    const vol = Math.max(0.03, Math.min(0.8, volumePct / 100));
    const note = (freq: number, offset: number, dur: number, type: OscillatorType = 'sine') => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, ctx.currentTime + offset);
      g.gain.setValueAtTime(0.001, ctx.currentTime + offset);
      g.gain.exponentialRampToValueAtTime(vol * 0.35, ctx.currentTime + offset + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + offset + dur);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(ctx.currentTime + offset);
      osc.stop(ctx.currentTime + offset + dur + 0.02);
    };
    if (preset === 'chime') {
      note(587.33, 0, 0.22);
      note(880, 0.14, 0.32);
    } else if (preset === 'pulse') {
      note(440, 0, 0.14, 'triangle');
      note(659.25, 0.16, 0.24, 'triangle');
    } else if (preset === 'fanfare') {
      note(523.25, 0, 0.15, 'triangle');
      note(659.25, 0.13, 0.15, 'triangle');
      note(783.99, 0.26, 0.18, 'triangle');
      note(1046.5, 0.4, 0.38);
    }
    setTimeout(() => ctx.close().catch(() => {}), 1400);
  } catch {}
}

export function ObsStudioPanel({
  data,
  activeCamp,
  verifiedLeaderboard,
  onRefresh,
  openAuthModal,
  pushToast,
  setFeedback,
  initialSubTab,
}: {
  data: BootstrapPayload;
  activeCamp: CampaignItem | null;
  verifiedLeaderboard: CampaignSubmissionItem[];
  onRefresh: () => Promise<void>;
  openAuthModal: (mode: 'signin' | 'register') => void;
  pushToast: (msg: string, variant?: 'success' | 'info' | 'error') => void;
  setFeedback: (msg: string | null) => void;
  initialSubTab?: ObsSubTab;
}) {
  const { apiFetch } = useAuth();
  const [subTab, setSubTab] = useState<ObsSubTab>(initialSubTab || 'bridge');
  const [prevInitialSubTab, setPrevInitialSubTab] = useState<ObsSubTab | undefined>(initialSubTab);

  if (initialSubTab !== prevInitialSubTab) {
    setPrevInitialSubTab(initialSubTab);
    if (initialSubTab) setSubTab(initialSubTab);
  }

  // Bridge & Pairing state
  const [obsDeviceName, setObsDeviceName] = useState('Creator Windows PC');
  const [obsPairingCode, setObsPairingCode] = useState<string | null>(null);
  const [obsBusy, setObsBusy] = useState(false);
  const [obsTesting, setObsTesting] = useState(false);
  const [obsTestResult, setObsTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [copiedUrlKey, setCopiedUrlKey] = useState<string | null>(null);

  const activeObsConn: ObsConnectionSummary | null = (data.obsConnections || [])[0] || null;
  const presets: ObsOverlayPresetSummary[] = useMemo(
    () => data.obsOverlayPresets || [],
    [data.obsOverlayPresets]
  );
  const commands = data.obsControlCommands || [];
  const sessions = data.obsStreamSessions || [];
  const alerts = data.obsCreatorAlerts || [];

  // Control permissions draft synced from active connection without cascading effect renders
  const permSyncKey = `${activeObsConn?.id || 0}:${activeObsConn?.updatedAt || ''}`;
  const basePerms = activeObsConn?.controlPermissions || DEFAULT_OBS_CONTROL_PERMISSIONS;
  const [permEdit, setPermEdit] = useState<{ key: string; value: ObsControlPermissions } | null>(null);
  const permDraft = permEdit && permEdit.key === permSyncKey ? permEdit.value : basePerms;
  const setPermDraft = (next: ObsControlPermissions) =>
    setPermEdit({ key: permSyncKey, value: next });

  // Overlay Studio preset selection & editor state
  const [pickedPresetId, setSelectedPresetId] = useState<number | null>(
    () => presets.find((p) => p.isActive)?.id || presets[0]?.id || null
  );
  const activePreset = useMemo(
    () =>
      (pickedPresetId !== null ? presets.find((p) => p.id === pickedPresetId) : null) ||
      presets.find((p) => p.isActive) ||
      presets[0] ||
      null,
    [presets, pickedPresetId]
  );
  const selectedPresetId = activePreset?.id ?? null;

  const [newPresetName, setNewPresetName] = useState('');
  const presetSyncKey = `${activePreset?.id || 0}:${activePreset?.updatedAt || ''}`;
  const basePresetFields = useMemo(
    () => ({
      name: activePreset?.name || 'Default Live Overlay',
      themeMode: activePreset?.themeMode || 'transparent',
      accentColor: activePreset?.accentColor || '#3B82F6',
      font: activePreset?.fontFamily || 'Inter',
      elements: sanitizeOverlayElements(
        activePreset?.elements,
        activePreset?.accentColor || '#3B82F6'
      ),
    }),
    [activePreset]
  );
  const [presetDraftState, setPresetDraftState] = useState<{
    key: string;
    name: string;
    themeMode: string;
    accentColor: string;
    font: string;
    elements: ObsOverlayElementsConfig;
  } | null>(null);
  const currentPresetDraft =
    presetDraftState && presetDraftState.key === presetSyncKey
      ? presetDraftState
      : { key: presetSyncKey, ...basePresetFields };
  const presetName = currentPresetDraft.name;
  const presetThemeMode = currentPresetDraft.themeMode;
  const presetAccentColor = currentPresetDraft.accentColor;
  const presetFont = currentPresetDraft.font;
  const elementsDraft = currentPresetDraft.elements;

  const setPresetName = (name: string) =>
    setPresetDraftState((prev) => ({
      ...(prev && prev.key === presetSyncKey ? prev : { key: presetSyncKey, ...basePresetFields }),
      name,
    }));
  const setPresetThemeMode = (themeMode: string) =>
    setPresetDraftState((prev) => ({
      ...(prev && prev.key === presetSyncKey ? prev : { key: presetSyncKey, ...basePresetFields }),
      themeMode,
    }));
  const setPresetAccentColor = (accentColor: string) =>
    setPresetDraftState((prev) => ({
      ...(prev && prev.key === presetSyncKey ? prev : { key: presetSyncKey, ...basePresetFields }),
      accentColor,
    }));
  const setPresetFont = (font: string) =>
    setPresetDraftState((prev) => ({
      ...(prev && prev.key === presetSyncKey ? prev : { key: presetSyncKey, ...basePresetFields }),
      font,
    }));
  const setElementsDraft = (
    updater:
      | ObsOverlayElementsConfig
      | ((prev: ObsOverlayElementsConfig) => ObsOverlayElementsConfig)
  ) =>
    setPresetDraftState((prev) => {
      const base =
        prev && prev.key === presetSyncKey ? prev : { key: presetSyncKey, ...basePresetFields };
      const nextElements = typeof updater === 'function' ? updater(base.elements) : updater;
      return { ...base, elements: nextElements };
    });

  const [selectedWidget, setSelectedWidget] = useState<WidgetKey>('campaign');

  // Alert broadcast & preview state
  const [alertTitle, setAlertTitle] = useState('Stream Milestone Live');
  const [alertMsg, setAlertMsg] = useState('Join our active SIDEQUEST campaign challenge now!');
  const [previewToastVisible, setPreviewToastVisible] = useState(false);

  const obsWindowsExeUrl = process.env.NEXT_PUBLIC_OBS_WINDOWS_INSTALLER_URL || '';
  const obsIsConnected = Boolean(
    activeObsConn &&
      activeObsConn.status !== 'disconnected' &&
      activeObsConn.obsConnected &&
      activeObsConn.lastHeartbeatAt
  );
  const obsLastSync = activeObsConn?.lastHeartbeatAt
    ? new Date(activeObsConn.lastHeartbeatAt).toLocaleString()
    : 'Never — awaiting OBS Bridge heartbeat';

  const copyUrlWithFeedback = async (url: string, key: string) => {
    const ok = await copyTextToClipboard(url);
    if (ok) {
      setCopiedUrlKey(key);
      setTimeout(() => setCopiedUrlKey(null), 1800);
    } else {
      pushToast('Unable to copy URL automatically.', 'error');
    }
  };

  const handleCreateObsPairing = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!data.currentUser) {
      openAuthModal('signin');
      return;
    }
    setObsBusy(true);
    setFeedback(null);
    try {
      const res = await apiFetch('/api/integrations/obs', {
        method: 'POST',
        body: JSON.stringify({ action: 'create_pairing', deviceName: obsDeviceName }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback(json.error || 'Could not create OBS pairing code.');
        return;
      }
      setObsPairingCode(json.pairingSession?.pairingCode || null);
      pushToast('Generated single-use 10-minute pairing code.', 'success');
      await onRefresh();
    } finally {
      setObsBusy(false);
    }
  };

  const handleTestObsConnection = async () => {
    if (!data.currentUser) {
      openAuthModal('signin');
      return;
    }
    setObsTesting(true);
    setObsTestResult(null);
    try {
      const res = await apiFetch('/api/integrations/status', {
        method: 'POST',
        body: JSON.stringify({ key: 'obs_bridge', action: 'test' }),
      });
      const json = await res.json().catch(() => ({}));
      const message = json.message || json.error || 'Unable to verify OBS Bridge heartbeat.';
      setObsTestResult({ ok: Boolean(res.ok && json.ok), message });
      setFeedback(message);
      await onRefresh();
    } finally {
      setObsTesting(false);
    }
  };

  const handleConnAction = async (
    action: 'rotate_overlay_token' | 'revoke_overlay_token' | 'disconnect_device',
    connectionId: number
  ) => {
    setObsBusy(true);
    setFeedback(null);
    try {
      const res = await apiFetch('/api/integrations/obs', {
        method: 'POST',
        body: JSON.stringify({ action, connectionId }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback(json.error || 'OBS action failed.');
        return;
      }
      const msgMap = {
        rotate_overlay_token: 'Connection Browser Source token rotated.',
        revoke_overlay_token: 'Connection Browser Source URL revoked immediately.',
        disconnect_device: 'OBS Desktop Bridge disconnected and session revoked.',
      };
      pushToast(msgMap[action], 'success');
      await onRefresh();
    } finally {
      setObsBusy(false);
    }
  };

  const handleSavePermissions = async () => {
    if (!activeObsConn) return;
    setObsBusy(true);
    setFeedback(null);
    try {
      const res = await apiFetch('/api/integrations/obs', {
        method: 'POST',
        body: JSON.stringify({
          action: 'update_control_permissions',
          connectionId: activeObsConn.id,
          controlPermissions: permDraft,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback(json.error || 'Could not save OBS control permissions.');
        return;
      }
      pushToast('OBS scene & source control permissions updated.', 'success');
      await onRefresh();
    } finally {
      setObsBusy(false);
    }
  };

  const handleQueueObsCommand = async (
    commandType: 'switch_scene' | 'set_source_visibility' | 'refresh_browser_source',
    payload: Record<string, unknown>
  ) => {
    if (!activeObsConn) return;
    setObsBusy(true);
    setFeedback(null);
    try {
      const res = await apiFetch('/api/integrations/obs', {
        method: 'POST',
        body: JSON.stringify({
          action: 'queue_obs_command',
          connectionId: activeObsConn.id,
          commandType,
          payload,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback(json.error || 'OBS control command rejected.');
        pushToast(json.error || 'OBS control command rejected.', 'error');
        return;
      }
      pushToast(`Queued ${commandType} for local OBS Bridge.`, 'info');
      await onRefresh();
    } finally {
      setObsBusy(false);
    }
  };

  const handleCreatePreset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!data.currentUser) {
      openAuthModal('signin');
      return;
    }
    const name = newPresetName.trim() || `Stream Preset ${presets.length + 1}`;
    setObsBusy(true);
    try {
      const res = await apiFetch('/api/integrations/obs', {
        method: 'POST',
        body: JSON.stringify({
          action: 'create_preset',
          name,
          connectionId: activeObsConn?.id ?? null,
          themeMode: presetThemeMode,
          accentColor: presetAccentColor,
          fontFamily: presetFont,
          elements: elementsDraft,
          isActive: presets.length === 0,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback(json.error || 'Failed to create overlay preset.');
        return;
      }
      setNewPresetName('');
      if (json.preset?.id) setSelectedPresetId(json.preset.id);
      pushToast(`Overlay preset "${name}" created.`, 'success');
      await onRefresh();
    } finally {
      setObsBusy(false);
    }
  };

  const handleSavePreset = async (extraAlertsOverride?: ObsOverlayElementsConfig) => {
    if (!data.currentUser) {
      openAuthModal('signin');
      return;
    }
    setObsBusy(true);
    try {
      const payloadElements = extraAlertsOverride || elementsDraft;
      if (!activePreset) {
        const res = await apiFetch('/api/integrations/obs', {
          method: 'POST',
          body: JSON.stringify({
            action: 'create_preset',
            name: presetName || 'Default Live Overlay',
            connectionId: activeObsConn?.id ?? null,
            themeMode: presetThemeMode,
            accentColor: presetAccentColor,
            fontFamily: presetFont,
            elements: payloadElements,
            isActive: true,
          }),
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) {
          setFeedback(json.error || 'Could not save overlay preset.');
          return;
        }
        if (json.preset?.id) setSelectedPresetId(json.preset.id);
      } else {
        const res = await apiFetch('/api/integrations/obs', {
          method: 'POST',
          body: JSON.stringify({
            action: 'update_preset',
            presetId: activePreset.id,
            name: presetName,
            themeMode: presetThemeMode,
            accentColor: presetAccentColor,
            fontFamily: presetFont,
            elements: payloadElements,
          }),
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) {
          setFeedback(json.error || 'Could not update overlay preset.');
          return;
        }
      }
      pushToast('Overlay Studio preset saved.', 'success');
      await onRefresh();
    } finally {
      setObsBusy(false);
    }
  };

  const handlePresetAction = async (
    action: 'activate_preset' | 'rotate_preset_token' | 'revoke_preset_token' | 'delete_preset',
    presetId: number
  ) => {
    setObsBusy(true);
    try {
      const res = await apiFetch('/api/integrations/obs', {
        method: 'POST',
        body: JSON.stringify({ action, presetId }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback(json.error || 'Preset action failed.');
        return;
      }
      pushToast(`Preset updated (${action.replace(/_/g, ' ')}).`, 'success');
      await onRefresh();
    } finally {
      setObsBusy(false);
    }
  };

  const handleTriggerAnnouncement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!data.currentUser) {
      openAuthModal('signin');
      return;
    }
    setObsBusy(true);
    try {
      const res = await apiFetch('/api/integrations/obs', {
        method: 'POST',
        body: JSON.stringify({
          action: 'trigger_creator_alert',
          eventType: 'creator_announcement',
          title: alertTitle,
          message: alertMsg,
          accentColor: elementsDraft.alerts.accentColor || presetAccentColor,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback(json.error || 'Could not broadcast alert.');
        return;
      }
      pushToast('Live SIDEQUEST announcement pushed to OBS Browser Source.', 'success');
      await onRefresh();
    } finally {
      setObsBusy(false);
    }
  };

  const handleEndSession = async (sessionId: number) => {
    setObsBusy(true);
    try {
      const res = await apiFetch('/api/integrations/obs', {
        method: 'POST',
        body: JSON.stringify({ action: 'end_stream_session', sessionId }),
      });
      if (res.ok) {
        pushToast('Stream session marked as ended.', 'info');
        await onRefresh();
      }
    } finally {
      setObsBusy(false);
    }
  };

  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const connOverlayUrl =
    activeObsConn && !activeObsConn.tokenRevokedAt
      ? `${origin}/overlay/obs/${activeObsConn.overlayToken}`
      : null;
  const presetOverlayUrl =
    activePreset && !activePreset.isRevoked
      ? `${origin}/overlay/obs/${activePreset.presetToken}`
      : null;

  const telemetry = activeObsConn?.telemetry;
  const creatorCommunities = data.communities.filter((c) => c.visibility !== 'private');
  const twitchIntg = data.integrations.find((i) => i.provider === 'Twitch OAuth');
  const ytConn = (data.youtubeConnections || []).find((c) => c.status !== 'disconnected') || null;

  return (
    <div className="space-y-6">
      {/* Sub-navigation bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: 'bridge', label: 'OBS Bridge & Scene Controls', icon: Tv },
              { id: 'studio', label: 'Creator Overlay Studio', icon: Layers },
              { id: 'alerts', label: 'Alerts Studio', icon: Bell },
              { id: 'moments', label: 'Moment Desk', icon: Bookmark },
              { id: 'production', label: 'Production Studio', icon: Sliders },
              { id: 'analytics', label: 'Streaming Analytics', icon: BarChart3 },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setSubTab(item.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap ${
                  subTab === item.id
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
        <div className="flex items-center gap-2 text-xs font-mono">
          <span
            className={`px-2 py-1 rounded border ${
              obsIsConnected
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-500'
                : 'border-amber-500/40 bg-amber-500/10 text-amber-500'
            }`}
          >
            {obsIsConnected ? 'OBS v5 CONNECTED' : activeObsConn ? activeObsConn.status.toUpperCase() : 'UNPAIRED'}
          </span>
        </div>
      </div>

      {/* SUBTAB 1: OBS BRIDGE, TELEMETRY & SCENE CONTROLS */}
      {subTab === 'bridge' && (
        <div className="space-y-6">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 space-y-5">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div>
                <h2 className="font-display text-base font-semibold flex items-center gap-2 text-slate-900 dark:text-white">
                  <Tv className="w-4 h-4 text-blue-500" />
                  <span>SIDEQUEST OBS Bridge — Localhost WebSocket v5</span>
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  Connects strictly locally on <span className="font-mono">127.0.0.1:4455</span>. Your OBS WebSocket password stays encrypted inside Windows DPAPI and is never sent to SIDEQUEST.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={obsTesting}
                  onClick={handleTestObsConnection}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-blue-500/40 text-blue-500 hover:bg-blue-500/10 text-xs font-medium disabled:opacity-50 whitespace-nowrap"
                >
                  <Shield className="w-3.5 h-3.5" />
                  <span>{obsTesting ? 'Checking...' : 'Test Connection'}</span>
                </button>
                {obsWindowsExeUrl && (
                  <a
                    href={obsWindowsExeUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Windows Installer (.exe)</span>
                  </a>
                )}
                <a
                  href="/api/integrations/obs/download"
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download Bridge (.zip)</span>
                </a>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
              <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17]">
                <span className="text-slate-500 block">Bridge Status</span>
                <span className={`font-mono font-semibold uppercase ${obsIsConnected ? 'text-emerald-500' : activeObsConn?.status === 'disconnected' ? 'text-rose-500' : 'text-amber-500'}`}>
                  {obsIsConnected ? 'Connected' : activeObsConn ? activeObsConn.status : obsPairingCode ? 'Pending Pairing' : 'Not Paired'}
                </span>
              </div>
              <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17]">
                <span className="text-slate-500 block">Active Scene</span>
                <span className="font-mono font-semibold text-slate-900 dark:text-white truncate block">
                  {activeObsConn?.currentScene || '—'}
                </span>
              </div>
              <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17]">
                <span className="text-slate-500 block">Stream / Rec</span>
                <span className="font-mono font-semibold text-slate-900 dark:text-white">
                  {activeObsConn?.isStreaming ? 'LIVE' : 'Stream Idle'} · {activeObsConn?.isRecording ? 'REC' : 'Rec Idle'}
                </span>
              </div>
              <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17]">
                <span className="text-slate-500 block">Last Heartbeat</span>
                <span className="font-mono text-[11px] text-slate-700 dark:text-slate-300 truncate block">{obsLastSync}</span>
              </div>
            </div>

            {obsTestResult && (
              <div
                className={`p-3 rounded-lg border text-xs ${
                  obsTestResult.ok
                    ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-300'
                    : 'border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-300'
                }`}
              >
                {obsTestResult.message}
              </div>
            )}

            <form
              onSubmit={handleCreateObsPairing}
              className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] flex flex-col sm:flex-row items-stretch sm:items-center gap-3 text-xs"
            >
              <input
                type="text"
                value={obsDeviceName}
                onChange={(e) => setObsDeviceName(e.target.value)}
                placeholder="Streaming PC label (e.g. Studio Windows 11)"
                className="flex-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] px-3 py-2"
              />
              <button
                type="submit"
                disabled={obsBusy}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-medium disabled:opacity-50 shrink-0 whitespace-nowrap"
              >
                <KeyRound className="w-3.5 h-3.5" />
                <span>Generate Pairing Code</span>
              </button>
            </form>

            {obsPairingCode && (
              <div className="p-4 rounded-xl border border-emerald-500/40 bg-emerald-500/10 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                <div>
                  <p className="font-semibold text-emerald-600 dark:text-emerald-300">
                    Single-Use OBS Pairing Code (expires in 10 minutes)
                  </p>
                  <p className="font-mono text-lg font-bold text-slate-900 dark:text-white mt-0.5">
                    {obsPairingCode}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => copyUrlWithFeedback(obsPairingCode, 'pairing')}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded bg-emerald-600 text-white font-medium w-fit whitespace-nowrap"
                >
                  <Copy className="w-3.5 h-3.5" />
                  <span>{copiedUrlKey === 'pairing' ? 'Copied' : 'Copy Code'}</span>
                </button>
              </div>
            )}

            {/* Live OBS Performance Strip */}
            {activeObsConn && (
              <div className="space-y-4 pt-2 border-t border-slate-200 dark:border-slate-800">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                    <Activity className="w-3.5 h-3.5 text-emerald-500" />
                    <span>Real-Time OBS Performance Telemetry</span>
                  </h3>
                  <div className="flex flex-wrap gap-2">
                    {connOverlayUrl ? (
                      <>
                        <button
                          type="button"
                          onClick={() => copyUrlWithFeedback(connOverlayUrl, 'conn-ovl')}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 text-xs"
                        >
                          {copiedUrlKey === 'conn-ovl' ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
                          <span>Copy Connection Overlay URL</span>
                        </button>
                        <button
                          type="button"
                          disabled={obsBusy}
                          onClick={() => handleConnAction('revoke_overlay_token', activeObsConn.id)}
                          className="px-2.5 py-1 rounded border border-rose-500/40 text-rose-500 text-xs"
                        >
                          Revoke URL
                        </button>
                      </>
                    ) : (
                      <span className="text-xs font-mono text-rose-500">Connection URL Revoked</span>
                    )}
                    <button
                      type="button"
                      disabled={obsBusy}
                      onClick={() => handleConnAction('rotate_overlay_token', activeObsConn.id)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-amber-500/40 text-amber-500 text-xs"
                    >
                      <RefreshCw className="w-3 h-3" />
                      <span>Rotate URL</span>
                    </button>
                    <button
                      type="button"
                      disabled={obsBusy}
                      onClick={() => handleConnAction('disconnect_device', activeObsConn.id)}
                      className="px-2.5 py-1 rounded border border-rose-500/40 text-rose-500 text-xs"
                    >
                      Disconnect Bridge
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs">
                  <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17]">
                    <span className="text-slate-500 block">FPS</span>
                    <span className="font-mono font-bold text-base tabular-nums">
                      {telemetry?.fps !== null && telemetry?.fps !== undefined ? telemetry.fps.toFixed(1) : '—'}
                    </span>
                  </div>
                  <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17]">
                    <span className="text-slate-500 block">CPU Usage</span>
                    <span className="font-mono font-bold text-base tabular-nums">
                      {telemetry?.cpuUsage !== null && telemetry?.cpuUsage !== undefined ? `${telemetry.cpuUsage.toFixed(1)}%` : '—'}
                    </span>
                  </div>
                  <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17]">
                    <span className="text-slate-500 block">Bitrate</span>
                    <span className="font-mono font-bold text-base tabular-nums">
                      {telemetry?.streamBitrateKbps !== null && telemetry?.streamBitrateKbps !== undefined ? `${telemetry.streamBitrateKbps} kbps` : '—'}
                    </span>
                  </div>
                  <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17]">
                    <span className="text-slate-500 block">Skipped Frames</span>
                    <span className="font-mono font-bold text-base tabular-nums">
                      {telemetry?.outputSkippedFrames !== null && telemetry?.outputSkippedFrames !== undefined
                        ? Number(telemetry.outputSkippedFrames) + Number(telemetry.renderSkippedFrames || 0)
                        : '—'}
                    </span>
                  </div>
                  <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17]">
                    <span className="text-slate-500 block">Stream Duration</span>
                    <span className="font-mono font-bold text-base tabular-nums">
                      {telemetry?.streamDurationSec ? `${Math.floor(telemetry.streamDurationSec / 60)}m ${telemetry.streamDurationSec % 60}s` : '—'}
                    </span>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Opt-in OBS Scene & Source Controls */}
          {activeObsConn && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 space-y-5 text-xs">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                    <Sliders className="w-4 h-4 text-blue-500" />
                    <span>OBS Scene &amp; Source Controls (Strict Opt-In Allowlist)</span>
                  </h3>
                  <p className="text-slate-500 mt-0.5">
                    Requires both permission enabled below AND the local opt-in checkbox checked inside your Windows OBS Bridge app.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={obsBusy}
                  onClick={handleSavePermissions}
                  className="px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-medium whitespace-nowrap shrink-0"
                >
                  Save Control Permissions
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17]">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={permDraft.allowSceneSwitch}
                    onChange={(e) => setPermDraft({ ...permDraft, allowSceneSwitch: e.target.checked })}
                  />
                  <span>Allow Scene Switching</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={permDraft.allowSourceToggle}
                    onChange={(e) => setPermDraft({ ...permDraft, allowSourceToggle: e.target.checked })}
                  />
                  <span>Allow Source Visibility Toggle</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={permDraft.allowBrowserRefresh}
                    onChange={(e) => setPermDraft({ ...permDraft, allowBrowserRefresh: e.target.checked })}
                  />
                  <span>Allow Browser Source Refresh</span>
                </label>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <p className="font-semibold text-slate-700 dark:text-slate-200">
                    Detected OBS Scenes ({activeObsConn.scenes.length})
                  </p>
                  {activeObsConn.scenes.length === 0 ? (
                    <p className="text-slate-500">Connect local OBS Studio to detect scenes.</p>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      {activeObsConn.scenes.map((scene) => {
                        const isActive = scene === activeObsConn.currentScene;
                        const isAllowlisted =
                          permDraft.allowedScenes.length === 0 || permDraft.allowedScenes.includes(scene);
                        return (
                          <button
                            key={scene}
                            type="button"
                            disabled={obsBusy || !activeObsConn.obsConnected || !permDraft.allowSceneSwitch || !isAllowlisted}
                            onClick={() => handleQueueObsCommand('switch_scene', { sceneName: scene })}
                            className={`px-3 py-1.5 rounded-lg border font-mono text-xs disabled:opacity-45 ${
                              isActive
                                ? 'border-emerald-500 bg-emerald-500/10 text-emerald-500 font-semibold'
                                : 'border-slate-200 dark:border-slate-700 hover:border-blue-500'
                            }`}
                          >
                            {scene} {isActive ? '(Live)' : ''}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                <div className="space-y-2">
                  <p className="font-semibold text-slate-700 dark:text-slate-200">
                    Active Scene Sources ({telemetry?.sceneItems?.length || 0})
                  </p>
                  {!telemetry?.sceneItems || telemetry.sceneItems.length === 0 ? (
                    <p className="text-slate-500">No active scene sources reported yet.</p>
                  ) : (
                    <div className="divide-y divide-slate-200 dark:divide-slate-800 rounded-lg border border-slate-200 dark:border-slate-800 max-h-48 overflow-y-auto">
                      {telemetry.sceneItems.map((item) => (
                        <div key={`${item.sceneName}-${item.sceneItemId}`} className="px-3 py-2 flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <p className="font-medium text-slate-900 dark:text-white truncate">{item.sourceName}</p>
                            <p className="font-mono text-[10px] text-slate-500">{item.inputKind || 'source'}</p>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            {item.inputKind === 'browser_source' && (
                              <button
                                type="button"
                                disabled={obsBusy || !permDraft.allowBrowserRefresh}
                                onClick={() =>
                                  handleQueueObsCommand('refresh_browser_source', {
                                    inputName: item.sourceName,
                                    sourceName: item.sourceName,
                                  })
                                }
                                className="inline-flex items-center gap-1 px-2 py-1 rounded border border-blue-500/40 text-blue-500 disabled:opacity-40"
                                title="Refresh Browser Source Cache"
                              >
                                <RefreshCw className="w-3 h-3" />
                                <span>Refresh</span>
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={obsBusy || !permDraft.allowSourceToggle}
                              onClick={() =>
                                handleQueueObsCommand('set_source_visibility', {
                                  sceneName: item.sceneName,
                                  sceneItemId: item.sceneItemId,
                                  sourceName: item.sourceName,
                                  enabled: !item.enabled,
                                })
                              }
                              className={`inline-flex items-center gap-1 px-2 py-1 rounded border disabled:opacity-40 ${
                                item.enabled
                                  ? 'border-emerald-500/40 text-emerald-500'
                                  : 'border-slate-300 dark:border-slate-700 text-slate-500'
                              }`}
                            >
                              {item.enabled ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
                              <span>{item.enabled ? 'Visible' : 'Hidden'}</span>
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {commands.length > 0 && (
                <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-1.5">
                  <p className="font-semibold text-slate-500">Recent Control Commands ({commands.length})</p>
                  <div className="space-y-1 max-h-32 overflow-y-auto">
                    {commands.slice(0, 6).map((cmd) => (
                      <div key={cmd.id} className="flex items-center justify-between font-mono text-[11px] px-2.5 py-1.5 rounded bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800">
                        <span className="truncate">
                          {cmd.commandType} · {cmd.resultMessage || 'Awaiting Bridge sync (5s)'}
                        </span>
                        <span
                          className={`uppercase shrink-0 ${
                            cmd.status === 'executed'
                              ? 'text-emerald-500'
                              : cmd.status === 'failed' || cmd.status === 'expired'
                              ? 'text-rose-500'
                              : 'text-amber-500'
                          }`}
                        >
                          {cmd.status}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Twitch Helix Read-Only Telemetry (Isolated from Localhost 127.0.0.1 OBS WebSocket v5) */}
          <div className="rounded-xl border border-purple-500/30 bg-white dark:bg-[#111827] p-5 space-y-2.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-display text-sm font-semibold text-slate-900 dark:text-white">
                <Radio className={`w-4 h-4 ${twitchIntg?.config?.streamLive === 'true' ? 'text-rose-500' : 'text-purple-500'}`} />
                <span>Twitch Helix Stream Telemetry (Read-Only)</span>
              </div>
              <span className="font-mono text-[11px] text-slate-500">
                Separated from local 127.0.0.1 OBS WebSocket v5
              </span>
            </div>
            {twitchIntg?.status === 'connected' ? (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-3 rounded-lg bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800">
                <div>
                  <span className="text-slate-500 block">Twitch Channel</span>
                  <a
                    href={`https://twitch.tv/${encodeURIComponent((twitchIntg.providerUsername || '').replace(/^@/, ''))}`}
                    target="_blank"
                    rel="noreferrer"
                    className="font-mono font-semibold text-purple-600 dark:text-purple-400 hover:underline"
                  >
                    @{twitchIntg.providerUsername}
                  </a>
                </div>
                <div>
                  <span className="text-slate-500 block">Helix Broadcast State</span>
                  <span className={`font-mono font-semibold ${twitchIntg.config?.stale === 'true' ? 'text-amber-500' : twitchIntg.config?.streamLive === 'true' ? 'text-rose-500' : 'text-slate-600 dark:text-slate-300'}`}>
                    {twitchIntg.config?.streamLive === 'true'
                      ? `LIVE · ${twitchIntg.config?.viewerCount || 0} viewers`
                      : 'Offline / Standby'}
                    {twitchIntg.config?.stale === 'true' ? ' (Stale — refresh failed)' : ''}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block">Category &amp; OBS Scene</span>
                  <span className="font-mono text-slate-700 dark:text-slate-200 truncate block">
                    {twitchIntg.config?.gameName || 'Grand Theft Auto V'} · OBS: {activeObsConn?.currentScene || 'Not paired'}
                  </span>
                </div>
              </div>
            ) : (
              <p className="text-slate-500">
                Connect Twitch OAuth in Creator Hub or Settings to compare Twitch Helix stream status alongside local OBS telemetry. OBS Bridge WebSocket credentials stay local on 127.0.0.1 and never touch Twitch tokens.
              </p>
            )}
          </div>

          {/* Setup Guide & Troubleshooting */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
            <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] space-y-1.5">
              <p className="font-semibold text-slate-900 dark:text-white">Windows &amp; OBS Studio 28+ Setup Guide</p>
              <ol className="list-decimal list-inside space-y-1 text-slate-600 dark:text-slate-300">
                <li>Open OBS Studio → <strong>Tools → WebSocket Server Settings</strong> → Enable server on port <span className="font-mono">4455</span> with a strong password.</li>
                <li>Install the Windows <span className="font-mono">.exe</span> OR extract <span className="font-mono">sidequest-obs-bridge.zip</span> and run <span className="font-mono">install-windows.ps1</span>.</li>
                <li>Generate a pairing code above, paste it + your SIDEQUEST URL into the Bridge, and connect local OBS (<span className="font-mono">127.0.0.1:4455</span>).</li>
                <li>Design an Overlay Preset in <strong>Creator Overlay Studio</strong> and add its URL in OBS under <strong>Sources → + → Browser</strong> (<span className="font-mono">1920×1080</span>).</li>
              </ol>
            </div>
            <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] space-y-1.5">
              <p className="font-semibold text-slate-900 dark:text-white">Security Guarantees</p>
              <ul className="list-disc list-inside space-y-1 text-slate-600 dark:text-slate-400">
                <li>Port <span className="font-mono">4455</span> is strictly bound to loopback (<span className="font-mono">127.0.0.1</span>) and never exposed over the internet.</li>
                <li>OBS WebSocket passwords are stored encrypted inside Windows DPAPI / AES-256-GCM locally and never transmitted to SIDEQUEST.</li>
                <li>Browser Source URLs are per-preset or per-connection revocable tokens (<span className="font-mono">obs_pre_*</span> / <span className="font-mono">obs_ovl_*</span>).</li>
              </ul>
            </div>
          </div>
        </div>
      )}

      {/* SUBTAB 2: CREATOR OVERLAY STUDIO (VISUAL 16:9 CANVAS + PRESETS) */}
      {subTab === 'studio' && (
        <div className="space-y-6 text-xs">
          {/* Preset Management Header */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                  <Layers className="w-4 h-4 text-blue-500" />
                  <span>Creator Overlay Studio — Multi-Preset OBS Browser Source Editor</span>
                </h2>
                <p className="text-slate-500 mt-0.5">
                  Customize widget positions, colors, and SIDEQUEST data bindings. Changes stream live to OBS over SSE with zero manual refresh.
                </p>
              </div>
              <form onSubmit={handleCreatePreset} className="flex items-center gap-2 shrink-0">
                <input
                  type="text"
                  value={newPresetName}
                  onChange={(e) => setNewPresetName(e.target.value)}
                  placeholder="New preset name..."
                  className="w-44 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-1.5"
                />
                <button
                  type="submit"
                  disabled={obsBusy}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-medium whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Create Preset</span>
                </button>
              </form>
            </div>

            {presets.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                {presets.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setSelectedPresetId(p.id)}
                    className={`px-3 py-1.5 rounded-lg border font-medium flex items-center gap-1.5 ${
                      activePreset?.id === p.id
                        ? 'border-blue-500 bg-blue-600/10 text-blue-500'
                        : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    <span>{p.name}</span>
                    {p.isActive && <span className="font-mono text-[10px] text-emerald-500">[ACTIVE]</span>}
                    {p.isRevoked && <span className="font-mono text-[10px] text-rose-500">[REVOKED]</span>}
                  </button>
                ))}
              </div>
            )}

            {activePreset && (
              <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="min-w-0">
                  <span className="font-semibold text-slate-700 dark:text-slate-200 block">
                    Preset OBS Browser Source URL ({activePreset.name})
                  </span>
                  <span className="font-mono text-[11px] text-slate-500 break-all">
                    {presetOverlayUrl || 'Preset URL is revoked — click Rotate URL to issue a new Browser Source token.'}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  {presetOverlayUrl && (
                    <>
                      <button
                        type="button"
                        onClick={() => copyUrlWithFeedback(presetOverlayUrl, `pre-${activePreset.id}`)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700"
                      >
                        {copiedUrlKey === `pre-${activePreset.id}` ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
                        <span>Copy URL</span>
                      </button>
                      <a
                        href={`/overlay/obs/${activePreset.presetToken}`}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-blue-600 text-white"
                      >
                        <span>Open Live</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    </>
                  )}
                  {!activePreset.isActive && (
                    <button
                      type="button"
                      disabled={obsBusy}
                      onClick={() => handlePresetAction('activate_preset', activePreset.id)}
                      className="px-2.5 py-1 rounded border border-emerald-500/40 text-emerald-500"
                    >
                      Set Default
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={obsBusy}
                    onClick={() => handlePresetAction('rotate_preset_token', activePreset.id)}
                    className="px-2.5 py-1 rounded border border-amber-500/40 text-amber-500"
                  >
                    Rotate URL
                  </button>
                  {!activePreset.isRevoked && (
                    <button
                      type="button"
                      disabled={obsBusy}
                      onClick={() => handlePresetAction('revoke_preset_token', activePreset.id)}
                      className="px-2.5 py-1 rounded border border-rose-500/40 text-rose-500"
                    >
                      Revoke
                    </button>
                  )}
                  {presets.length > 1 && (
                    <button
                      type="button"
                      disabled={obsBusy}
                      onClick={() => handlePresetAction('delete_preset', activePreset.id)}
                      className="p-1.5 rounded border border-rose-500/40 text-rose-500"
                      title="Delete Preset"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* 16:9 Live Preview Canvas + Element Inspector */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
            {/* Live Preview Canvas */}
            <div className="xl:col-span-7 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 space-y-3">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-900 dark:text-white">
                  16:9 Live Stage Preview (Click any widget to inspect/edit)
                </span>
                <span className="font-mono text-[11px] text-slate-500">1920 × 1080 · {presetThemeMode}</span>
              </div>

              <div
                className="relative w-full aspect-video rounded-lg border border-slate-700 overflow-hidden"
                style={{
                  backgroundImage:
                    'radial-gradient(circle at 20% 20%, rgba(59,130,246,0.16), transparent 55%), linear-gradient(135deg, #090D16 0%, #111827 100%)',
                }}
              >
                {/* Profile */}
                {elementsDraft.profile.enabled && (
                  <button
                    type="button"
                    onClick={() => setSelectedWidget('profile')}
                    className={`absolute text-left rounded-lg border p-2 transition-all ${selectedWidget === 'profile' ? 'ring-2 ring-blue-400' : ''}`}
                    style={{
                      left: `${elementsDraft.profile.x}%`,
                      top: `${elementsDraft.profile.y}%`,
                      width: `${Math.round((elementsDraft.profile.width / 1920) * 100)}%`,
                      minWidth: '130px',
                      backgroundColor: elementsDraft.profile.bgColor,
                      color: elementsDraft.profile.textColor,
                      borderColor: elementsDraft.profile.accentColor,
                    }}
                  >
                    <p className="text-[11px] font-bold truncate">{data.currentUser?.displayName || 'Creator'}</p>
                    <p className="text-[9px] font-mono opacity-75 truncate">{elementsDraft.profile.tagline}</p>
                  </button>
                )}

                {/* Campaign */}
                {elementsDraft.campaign.enabled && (
                  <button
                    type="button"
                    onClick={() => setSelectedWidget('campaign')}
                    className={`absolute text-left rounded-lg border p-2 space-y-1 transition-all ${selectedWidget === 'campaign' ? 'ring-2 ring-blue-400' : ''}`}
                    style={{
                      left: `${elementsDraft.campaign.x}%`,
                      top: `${elementsDraft.campaign.y}%`,
                      width: `${Math.round((elementsDraft.campaign.width / 1920) * 100)}%`,
                      minWidth: '145px',
                      backgroundColor: elementsDraft.campaign.bgColor,
                      color: elementsDraft.campaign.textColor,
                      borderColor: elementsDraft.campaign.accentColor,
                    }}
                  >
                    <p className="text-[9px] font-mono uppercase" style={{ color: elementsDraft.campaign.accentColor }}>
                      Campaign Progress
                    </p>
                    <p className="text-[11px] font-semibold truncate">{activeCamp?.title || 'Creator Challenge'}</p>
                    {elementsDraft.campaign.showProgressBar && (
                      <div className="w-full h-1.5 rounded bg-white/15 overflow-hidden">
                        <div className="h-full w-2/3" style={{ backgroundColor: elementsDraft.campaign.accentColor }} />
                      </div>
                    )}
                  </button>
                )}

                {/* Community Events */}
                {elementsDraft.communityEvents.enabled && (
                  <button
                    type="button"
                    onClick={() => setSelectedWidget('communityEvents')}
                    className={`absolute text-left rounded-lg border p-2 transition-all ${selectedWidget === 'communityEvents' ? 'ring-2 ring-blue-400' : ''}`}
                    style={{
                      left: `${elementsDraft.communityEvents.x}%`,
                      top: `${elementsDraft.communityEvents.y}%`,
                      width: `${Math.round((elementsDraft.communityEvents.width / 1920) * 100)}%`,
                      minWidth: '140px',
                      backgroundColor: elementsDraft.communityEvents.bgColor,
                      color: elementsDraft.communityEvents.textColor,
                      borderColor: elementsDraft.communityEvents.accentColor,
                    }}
                  >
                    <p className="text-[9px] font-mono uppercase flex items-center gap-1" style={{ color: elementsDraft.communityEvents.accentColor }}>
                      <Calendar className="w-2.5 h-2.5" />
                      Community Events
                    </p>
                    <p className="text-[10px] truncate">{data.events[0]?.title || 'Community Meetup & RSVP'}</p>
                  </button>
                )}

                {/* Leaderboard */}
                {elementsDraft.leaderboard.enabled && (
                  <button
                    type="button"
                    onClick={() => setSelectedWidget('leaderboard')}
                    className={`absolute text-left rounded-lg border p-2 space-y-0.5 transition-all ${selectedWidget === 'leaderboard' ? 'ring-2 ring-blue-400' : ''}`}
                    style={{
                      left: `${elementsDraft.leaderboard.x}%`,
                      top: `${elementsDraft.leaderboard.y}%`,
                      width: `${Math.round((elementsDraft.leaderboard.width / 1920) * 100)}%`,
                      minWidth: '140px',
                      backgroundColor: elementsDraft.leaderboard.bgColor,
                      color: elementsDraft.leaderboard.textColor,
                      borderColor: elementsDraft.leaderboard.accentColor,
                    }}
                  >
                    <p className="text-[9px] font-mono uppercase flex items-center gap-1" style={{ color: elementsDraft.leaderboard.accentColor }}>
                      <Trophy className="w-2.5 h-2.5" />
                      Leaderboard (Top {elementsDraft.leaderboard.maxRows})
                    </p>
                    <p className="text-[10px] font-mono truncate">
                      {verifiedLeaderboard[0] ? `#1 ${verifiedLeaderboard[0].participantName} (${verifiedLeaderboard[0].score} pts)` : '#1 Awaiting verified scores'}
                    </p>
                  </button>
                )}

                {/* Announcements */}
                {elementsDraft.announcements.enabled && (
                  <button
                    type="button"
                    onClick={() => setSelectedWidget('announcements')}
                    className={`absolute text-left rounded-lg border px-2.5 py-1.5 transition-all ${selectedWidget === 'announcements' ? 'ring-2 ring-blue-400' : ''}`}
                    style={{
                      left: `${elementsDraft.announcements.x}%`,
                      top: `${elementsDraft.announcements.y}%`,
                      width: `${Math.round((elementsDraft.announcements.width / 1920) * 100)}%`,
                      minWidth: '180px',
                      backgroundColor: elementsDraft.announcements.bgColor,
                      color: elementsDraft.announcements.textColor,
                      borderColor: elementsDraft.announcements.accentColor,
                    }}
                  >
                    <p className="text-[10px] truncate flex items-center gap-1">
                      <Megaphone className="w-2.5 h-2.5 shrink-0" style={{ color: elementsDraft.announcements.accentColor }} />
                      <span>{elementsDraft.announcements.tickerText || 'Latest SIDEQUEST announcement ticker'}</span>
                    </p>
                  </button>
                )}

                {/* Alerts Box Preview */}
                {elementsDraft.alerts.enabled && (
                  <button
                    type="button"
                    onClick={() => setSelectedWidget('alerts')}
                    className={`absolute text-left rounded-lg border p-2 transition-all ${selectedWidget === 'alerts' ? 'ring-2 ring-blue-400' : ''}`}
                    style={{
                      left: `${elementsDraft.alerts.x}%`,
                      top: `${elementsDraft.alerts.y}%`,
                      width: `${Math.round((elementsDraft.alerts.width / 1920) * 100)}%`,
                      minWidth: '150px',
                      backgroundColor: elementsDraft.alerts.bgColor,
                      color: elementsDraft.alerts.textColor,
                      borderColor: elementsDraft.alerts.accentColor,
                    }}
                  >
                    <p className="text-[9px] font-mono uppercase flex items-center gap-1" style={{ color: elementsDraft.alerts.accentColor }}>
                      <Bell className="w-2.5 h-2.5" />
                      Alert Zone ({elementsDraft.alerts.animation})
                    </p>
                    <p className="text-[10px] truncate">SIDEQUEST Live Alert Toast</p>
                  </button>
                )}
              </div>
            </div>

            {/* Widget & Theme Inspector */}
            <div className="xl:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-4">
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-500 mb-1">Preset Name</label>
                  <input
                    type="text"
                    value={presetName}
                    onChange={(e) => setPresetName(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-2.5 py-1.5"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-500 mb-1">Surface Theme</label>
                  <select
                    aria-label="Overlay Surface Theme"
                    value={presetThemeMode}
                    onChange={(e) => setPresetThemeMode(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-2.5 py-1.5"
                  >
                    <option value="transparent">Transparent Broadcast</option>
                    <option value="glass">Frosted Glass</option>
                    <option value="dark">High-Contrast Dark</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-500 mb-1">Brand Accent</label>
                  <input
                    type="color"
                    value={presetAccentColor}
                    onChange={(e) => setPresetAccentColor(e.target.value)}
                    className="w-full h-8 rounded border border-slate-200 dark:border-slate-800 bg-transparent cursor-pointer"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-500 mb-1">Font Family</label>
                  <select
                    aria-label="Overlay Font Family"
                    value={presetFont}
                    onChange={(e) => setPresetFont(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-2.5 py-1.5"
                  >
                    <option value="Inter">Inter (Clean Sans)</option>
                    <option value="Plus Jakarta Sans">Plus Jakarta Sans</option>
                    <option value="JetBrains Mono">JetBrains Mono</option>
                  </select>
                </div>
              </div>

              {/* Widget Selector */}
              <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-3">
                <div className="flex flex-wrap gap-1">
                  {(
                    [
                      ['profile', 'Profile'],
                      ['campaign', 'Campaign'],
                      ['communityEvents', 'Community'],
                      ['leaderboard', 'Leaderboard'],
                      ['announcements', 'Ticker'],
                      ['alerts', 'Alerts'],
                    ] as const
                  ).map(([k, lbl]) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => setSelectedWidget(k)}
                      className={`px-2.5 py-1 rounded text-[11px] font-medium ${
                        selectedWidget === k
                          ? 'bg-blue-600 text-white'
                          : 'bg-slate-100 dark:bg-[#0B0F17] text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>

                {(() => {
                  const box = elementsDraft[selectedWidget];
                  const updateBox = (patch: Partial<ObsOverlayElementsConfig[WidgetKey]>) => {
                    setElementsDraft((prev) => ({
                      ...prev,
                      [selectedWidget]: { ...prev[selectedWidget], ...patch },
                    }));
                  };
                  return (
                    <div className="space-y-3">
                      <label className="flex items-center gap-2 font-semibold cursor-pointer">
                        <input
                          type="checkbox"
                          checked={box.enabled}
                          onChange={(e) => updateBox({ enabled: e.target.checked })}
                        />
                        <span>Show {selectedWidget} widget in OBS</span>
                      </label>
                      <div className="grid grid-cols-3 gap-2">
                        <div>
                          <label className="block text-[10px] text-slate-500">X ({box.x}%)</label>
                          <input
                            type="range"
                            min={0}
                            max={85}
                            value={box.x}
                            onChange={(e) => updateBox({ x: Number(e.target.value) })}
                            className="w-full"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] text-slate-500">Y ({box.y}%)</label>
                          <input
                            type="range"
                            min={0}
                            max={85}
                            value={box.y}
                            onChange={(e) => updateBox({ y: Number(e.target.value) })}
                            className="w-full"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] text-slate-500">Width ({box.width}px)</label>
                          <input
                            type="range"
                            min={220}
                            max={740}
                            step={10}
                            value={box.width}
                            onChange={(e) => updateBox({ width: Number(e.target.value) })}
                            className="w-full"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-3 gap-2">
                        <div>
                          <label className="block text-[10px] text-slate-500">Background</label>
                          <input
                            type="color"
                            value={box.bgColor}
                            onChange={(e) => updateBox({ bgColor: e.target.value })}
                            className="w-full h-7 rounded border border-slate-700 bg-transparent"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] text-slate-500">Text</label>
                          <input
                            type="color"
                            value={box.textColor}
                            onChange={(e) => updateBox({ textColor: e.target.value })}
                            className="w-full h-7 rounded border border-slate-700 bg-transparent"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] text-slate-500">Accent</label>
                          <input
                            type="color"
                            value={box.accentColor || presetAccentColor}
                            onChange={(e) => updateBox({ accentColor: e.target.value })}
                            className="w-full h-7 rounded border border-slate-700 bg-transparent"
                          />
                        </div>
                      </div>

                      {selectedWidget === 'profile' && (
                        <div className="space-y-2 pt-1">
                          <input
                            type="text"
                            value={elementsDraft.profile.tagline}
                            onChange={(e) =>
                              setElementsDraft((prev) => ({
                                ...prev,
                                profile: { ...prev.profile, tagline: e.target.value },
                              }))
                            }
                            placeholder="Creator tagline..."
                            className="w-full rounded border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-2.5 py-1.5"
                          />
                          <div className="flex gap-4">
                            <label className="flex items-center gap-1.5 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={elementsDraft.profile.showAvatar}
                                onChange={(e) =>
                                  setElementsDraft((prev) => ({
                                    ...prev,
                                    profile: { ...prev.profile, showAvatar: e.target.checked },
                                  }))
                                }
                              />
                              <span>Show Avatar</span>
                            </label>
                            <label className="flex items-center gap-1.5 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={elementsDraft.profile.showHandle}
                                onChange={(e) =>
                                  setElementsDraft((prev) => ({
                                    ...prev,
                                    profile: { ...prev.profile, showHandle: e.target.checked },
                                  }))
                                }
                              />
                              <span>Show @Handle</span>
                            </label>
                          </div>
                        </div>
                      )}

                      {selectedWidget === 'campaign' && (
                        <div className="space-y-2 pt-1">
                          <select
                            aria-label="Select campaign widget target"
                            value={elementsDraft.campaign.campaignSlug || ''}
                            onChange={(e) =>
                              setElementsDraft((prev) => ({
                                ...prev,
                                campaign: { ...prev.campaign, campaignSlug: e.target.value || null },
                              }))
                            }
                            className="w-full rounded border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-2.5 py-1.5"
                          >
                            <option value="">Latest Active Campaign</option>
                            {data.campaigns.map((c) => (
                              <option key={c.id} value={c.slug}>{c.title}</option>
                            ))}
                          </select>
                          <div className="flex gap-4">
                            <label className="flex items-center gap-1.5 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={elementsDraft.campaign.showProgressBar}
                                onChange={(e) =>
                                  setElementsDraft((prev) => ({
                                    ...prev,
                                    campaign: { ...prev.campaign, showProgressBar: e.target.checked },
                                  }))
                                }
                              />
                              <span>Progress Bar</span>
                            </label>
                            <label className="flex items-center gap-1.5 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={elementsDraft.campaign.showParticipantCount}
                                onChange={(e) =>
                                  setElementsDraft((prev) => ({
                                    ...prev,
                                    campaign: { ...prev.campaign, showParticipantCount: e.target.checked },
                                  }))
                                }
                              />
                              <span>Participant Count</span>
                            </label>
                          </div>
                        </div>
                      )}

                      {selectedWidget === 'communityEvents' && (
                        <div className="space-y-2 pt-1">
                          <select
                            aria-label="Select community widget target"
                            value={elementsDraft.communityEvents.communityId ?? ''}
                            onChange={(e) =>
                              setElementsDraft((prev) => ({
                                ...prev,
                                communityEvents: {
                                  ...prev.communityEvents,
                                  communityId: e.target.value ? Number(e.target.value) : null,
                                },
                              }))
                            }
                            className="w-full rounded border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-2.5 py-1.5"
                          >
                            <option value="">Auto-Select Creator Community</option>
                            {creatorCommunities.map((cm) => (
                              <option key={cm.id} value={cm.id}>{cm.name}</option>
                            ))}
                          </select>
                          <div className="flex gap-4">
                            <label className="flex items-center gap-1.5 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={elementsDraft.communityEvents.showSchedule}
                                onChange={(e) =>
                                  setElementsDraft((prev) => ({
                                    ...prev,
                                    communityEvents: { ...prev.communityEvents, showSchedule: e.target.checked },
                                  }))
                                }
                              />
                              <span>Event Schedule</span>
                            </label>
                            <label className="flex items-center gap-1.5 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={elementsDraft.communityEvents.showRsvpCount}
                                onChange={(e) =>
                                  setElementsDraft((prev) => ({
                                    ...prev,
                                    communityEvents: { ...prev.communityEvents, showRsvpCount: e.target.checked },
                                  }))
                                }
                              />
                              <span>RSVP Counts</span>
                            </label>
                          </div>
                        </div>
                      )}

                      {selectedWidget === 'leaderboard' && (
                        <div className="space-y-2 pt-1">
                          <label className="block text-[10px] text-slate-500">
                            Max Rows ({elementsDraft.leaderboard.maxRows})
                          </label>
                          <input
                            type="range"
                            min={1}
                            max={10}
                            value={elementsDraft.leaderboard.maxRows}
                            onChange={(e) =>
                              setElementsDraft((prev) => ({
                                ...prev,
                                leaderboard: { ...prev.leaderboard, maxRows: Number(e.target.value) },
                              }))
                            }
                            className="w-full"
                          />
                          <label className="flex items-center gap-1.5 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={elementsDraft.leaderboard.showRecentSubmissions}
                              onChange={(e) =>
                                setElementsDraft((prev) => ({
                                  ...prev,
                                  leaderboard: { ...prev.leaderboard, showRecentSubmissions: e.target.checked },
                                }))
                              }
                            />
                            <span>Show Recent Submissions Feed</span>
                          </label>
                        </div>
                      )}

                      {selectedWidget === 'announcements' && (
                        <div className="space-y-2 pt-1">
                          <input
                            type="text"
                            value={elementsDraft.announcements.tickerText}
                            onChange={(e) =>
                              setElementsDraft((prev) => ({
                                ...prev,
                                announcements: { ...prev.announcements, tickerText: e.target.value },
                              }))
                            }
                            placeholder="Custom live ticker message (optional)..."
                            className="w-full rounded border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-2.5 py-1.5"
                          />
                          <label className="flex items-center gap-1.5 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={elementsDraft.announcements.showLatestCommunityPost}
                              onChange={(e) =>
                                setElementsDraft((prev) => ({
                                  ...prev,
                                  announcements: { ...prev.announcements, showLatestCommunityPost: e.target.checked },
                                }))
                              }
                            />
                            <span>Fallback to Latest Public Post</span>
                          </label>
                        </div>
                      )}
                    </div>
                  );
                })()}
              </div>

              <button
                type="button"
                disabled={obsBusy}
                onClick={() => handleSavePreset()}
                className="w-full py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-medium disabled:opacity-50"
              >
                {obsBusy ? 'Saving Overlay Preset...' : 'Save Overlay Studio Layout'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* SUBTAB 3: CREATOR ALERTS STUDIO */}
      {subTab === 'alerts' && (
        <div className="space-y-6 text-xs">
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-amber-700 dark:text-amber-300">
            <strong>Honest Alert Policy:</strong> SIDEQUEST alerts fire from real platform events (campaign joins, submissions, verified scores, achievements, community events, and creator announcements). Third-party Follower, Subscriber, or Donation alerts are never faked without real authorized provider OAuth/EventSub data.
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-4">
              <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                <Bell className="w-4 h-4 text-blue-500" />
                <span>Alert Triggers, Sound &amp; Animation</span>
              </h3>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {ALLOWED_OBS_ALERT_EVENTS.map((evType) => {
                  const checked = elementsDraft.alerts.enabledEvents.includes(evType);
                  return (
                    <label
                      key={evType}
                      className="flex items-center gap-2 p-2 rounded border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) => {
                          const nextEvents = e.target.checked
                            ? Array.from(new Set([...elementsDraft.alerts.enabledEvents, evType]))
                            : elementsDraft.alerts.enabledEvents.filter((x) => x !== evType);
                          setElementsDraft((prev) => ({
                            ...prev,
                            alerts: { ...prev.alerts, enabledEvents: nextEvents },
                          }));
                        }}
                      />
                      <span>{ALERT_EVENT_LABELS[evType]}</span>
                    </label>
                  );
                })}
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">Animation</label>
                  <select
                    aria-label="Alert animation style"
                    value={elementsDraft.alerts.animation}
                    onChange={(e) =>
                      setElementsDraft((prev) => ({
                        ...prev,
                        alerts: { ...prev.alerts, animation: e.target.value as ObsAlertAnimation },
                      }))
                    }
                    className="w-full rounded border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-2.5 py-1.5"
                  >
                    <option value="slide">Slide In</option>
                    <option value="pop">Pop Scale</option>
                    <option value="fade">Smooth Fade</option>
                    <option value="broadcast">Broadcast Ring</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">Sound Preset</label>
                  <select
                    aria-label="Alert sound preset"
                    value={elementsDraft.alerts.soundPreset}
                    onChange={(e) =>
                      setElementsDraft((prev) => ({
                        ...prev,
                        alerts: { ...prev.alerts, soundPreset: e.target.value as ObsAlertSoundPreset },
                      }))
                    }
                    className="w-full rounded border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-2.5 py-1.5"
                  >
                    <option value="chime">Crisp Chime</option>
                    <option value="pulse">Synth Pulse</option>
                    <option value="fanfare">Victory Fanfare</option>
                    <option value="silent">Silent (Visual Only)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">
                    Duration ({(elementsDraft.alerts.durationMs / 1000).toFixed(1)}s)
                  </label>
                  <input
                    type="range"
                    min={2000}
                    max={15000}
                    step={500}
                    value={elementsDraft.alerts.durationMs}
                    onChange={(e) =>
                      setElementsDraft((prev) => ({
                        ...prev,
                        alerts: { ...prev.alerts, durationMs: Number(e.target.value) },
                      }))
                    }
                    className="w-full mt-1"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={elementsDraft.alerts.soundEnabled}
                      onChange={(e) =>
                        setElementsDraft((prev) => ({
                          ...prev,
                          alerts: { ...prev.alerts, soundEnabled: e.target.checked },
                        }))
                      }
                    />
                    <span>Enable Sound</span>
                  </label>
                  <span className="font-mono text-slate-500">Vol: {elementsDraft.alerts.volume}%</span>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={elementsDraft.alerts.volume}
                    onChange={(e) =>
                      setElementsDraft((prev) => ({
                        ...prev,
                        alerts: { ...prev.alerts, volume: Number(e.target.value) },
                      }))
                    }
                    className="w-24"
                  />
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      if (elementsDraft.alerts.soundEnabled) {
                        previewAlertAudio(elementsDraft.alerts.soundPreset, elementsDraft.alerts.volume);
                      }
                      setPreviewToastVisible(true);
                      setTimeout(() => setPreviewToastVisible(false), 3000);
                    }}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700"
                  >
                    <Volume2 className="w-3.5 h-3.5" />
                    <span>Preview Alert</span>
                  </button>
                  <button
                    type="button"
                    disabled={obsBusy}
                    onClick={() => handleSavePreset()}
                    className="px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-medium"
                  >
                    Save Alert Rules
                  </button>
                </div>
              </div>

              {previewToastVisible && (
                <div className="p-3 rounded-lg border border-blue-500 bg-[#0B0F17] text-white flex items-center gap-2.5">
                  <Zap className="w-4 h-4 text-blue-400" />
                  <div>
                    <p className="font-mono text-[10px] uppercase text-blue-400">Preview Toast ({elementsDraft.alerts.animation})</p>
                    <p className="font-semibold">Audio &amp; visual animation preview active</p>
                  </div>
                </div>
              )}
            </div>

            <div className="lg:col-span-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-4">
              <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                <Megaphone className="w-4 h-4 text-emerald-500" />
                <span>Push Live Announcement to OBS Overlay</span>
              </h3>
              <form onSubmit={handleTriggerAnnouncement} className="space-y-2.5">
                <input
                  type="text"
                  required
                  value={alertTitle}
                  onChange={(e) => setAlertTitle(e.target.value)}
                  placeholder="Alert Headline"
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2"
                />
                <input
                  type="text"
                  required
                  value={alertMsg}
                  onChange={(e) => setAlertMsg(e.target.value)}
                  placeholder="Alert message to show on stream..."
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2"
                />
                <button
                  type="submit"
                  disabled={obsBusy}
                  className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-medium disabled:opacity-50"
                >
                  Trigger Live Overlay Alert
                </button>
              </form>

              <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-1.5">
                <p className="font-semibold text-slate-500">Recent Triggered Alerts ({alerts.length})</p>
                {alerts.length === 0 ? (
                  <p className="text-slate-500">No creator alerts recorded yet.</p>
                ) : (
                  <div className="space-y-1.5 max-h-52 overflow-y-auto">
                    {alerts.slice(0, 8).map((al) => (
                      <div key={al.id} className="p-2.5 rounded-lg bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="font-semibold text-slate-900 dark:text-white truncate">{al.title}</p>
                          <p className="text-slate-500 truncate">{al.message}</p>
                        </div>
                        <span className="font-mono text-[10px] text-blue-500 shrink-0">{al.eventType}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* SUBTAB 4: STREAMING ANALYTICS (STRICTLY SEPARATED PANELS) */}
      {subTab === 'analytics' && (
        <div className="space-y-6 text-xs">
          {/* Panel A: OBS Technical Telemetry Sessions */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-3">
            <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
              <Activity className="w-4 h-4 text-blue-500" />
              <span>1. OBS Studio Technical Session Telemetry ({sessions.length})</span>
            </h3>
            {sessions.length === 0 ? (
              <p className="text-slate-500">
                No OBS stream sessions recorded yet. Start streaming with SIDEQUEST OBS Bridge connected to log FPS, bitrate, dropped frames, and scene usage.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-start">
                  <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                    <tr>
                      <th className="py-2 pr-3 text-start">Started</th>
                      <th className="py-2 pr-3 text-start">Status</th>
                      <th className="py-2 pr-3 text-start">Duration</th>
                      <th className="py-2 pr-3 text-start">Avg FPS</th>
                      <th className="py-2 pr-3 text-start">Avg Bitrate</th>
                      <th className="py-2 pr-3 text-start">Dropped</th>
                      <th className="py-2 pr-3 text-start">Overlay Views / Joins</th>
                      <th className="py-2 text-end">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800 font-mono tabular-nums">
                    {sessions.map((s) => (
                      <tr key={s.id}>
                        <td className="py-2 pr-3">{new Date(s.startedAt).toLocaleString()}</td>
                        <td className={`py-2 pr-3 uppercase ${s.status === 'live' ? 'text-rose-500 font-semibold' : 'text-slate-400'}`}>
                          {s.status}
                        </td>
                        <td className="py-2 pr-3">{Math.floor(s.durationSec / 60)}m {s.durationSec % 60}s</td>
                        <td className="py-2 pr-3">{s.avgFps}</td>
                        <td className="py-2 pr-3">{s.avgBitrateKbps} kbps</td>
                        <td className="py-2 pr-3">{s.peakDroppedFrames}</td>
                        <td className="py-2 pr-3">
                          {s.overlayViewsCount} views · {s.campaignJoinsDuringStream} joins · {s.submissionsDuringStream} subs
                        </td>
                        <td className="py-2 text-end">
                          {s.status === 'live' && (
                            <button
                              type="button"
                              onClick={() => handleEndSession(s.id)}
                              className="px-2 py-0.5 rounded border border-amber-500/40 text-amber-500"
                            >
                              End Session
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Panel B: SIDEQUEST Campaign & Overlay Engagement */}
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-3">
              <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                <Trophy className="w-4 h-4 text-emerald-500" />
                <span>2. SIDEQUEST Live Campaign &amp; Overlay Impact</span>
              </h3>
              <div className="grid grid-cols-3 gap-2.5">
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800">
                  <span className="text-slate-500 block">Overlay Loads</span>
                  <span className="font-mono font-bold text-base tabular-nums">
                    {sessions.reduce((acc, s) => acc + s.overlayViewsCount, 0)}
                  </span>
                </div>
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800">
                  <span className="text-slate-500 block">In-Stream Joins</span>
                  <span className="font-mono font-bold text-base tabular-nums">
                    {sessions.reduce((acc, s) => acc + s.campaignJoinsDuringStream, 0)}
                  </span>
                </div>
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800">
                  <span className="text-slate-500 block">Verified Entries</span>
                  <span className="font-mono font-bold text-base tabular-nums text-emerald-500">
                    {verifiedLeaderboard.length}
                  </span>
                </div>
              </div>
            </div>

            {/* Panel C: Connected Provider OAuth Stats (Zero Fake Numbers) */}
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-3">
              <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                <Radio className="w-4 h-4 text-purple-500" />
                <span>3. External Streaming OAuth Stats (Twitch / YouTube)</span>
              </h3>
              <div className="space-y-2">
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                  <span>Twitch OAuth</span>
                  {twitchIntg?.status === 'connected' ? (
                    <span className="font-mono text-purple-400">
                      @{twitchIntg.providerUsername} · {twitchIntg.config?.streamLive === 'true' ? `LIVE (${twitchIntg.config?.viewerCount ?? 0} viewers)` : 'Offline'}
                    </span>
                  ) : (
                    <span className="font-mono text-slate-500">Not Connected (Connect in Campaigns tab)</span>
                  )}
                </div>
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                  <span>YouTube OAuth</span>
                  {ytConn?.status === 'connected' ? (
                    <span className="font-mono text-rose-400 tabular-nums">
                      {ytConn.channelTitle} · {ytConn.subscriberCount} subs · {ytConn.videoCount} videos
                    </span>
                  ) : (
                    <span className="font-mono text-slate-500">Not Connected (Connect in YouTube tab)</span>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {subTab === 'moments' && <ObsMomentDeskPanel pushToast={pushToast} />}
      {subTab === 'production' && <ObsProductionStudioExtras />}
    </div>
  );
}
