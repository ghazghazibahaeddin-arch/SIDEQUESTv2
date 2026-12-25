'use client';

import React, { useEffect, useRef, useState } from 'react';
import { safeReadJson } from '../lib/safe-json';
import { Bell, Calendar, Megaphone, Radio, Trophy, Users, Zap } from 'lucide-react';
import type { LiveOverlayPayload } from '../lib/obs-overlay-data';
import type { ObsAlertSoundPreset } from '../lib/obs-streaming';

function playAlertTone(preset: ObsAlertSoundPreset, volumePct: number) {
  if (preset === 'silent' || volumePct <= 0 || typeof window === 'undefined') return;
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return;

  try {
    const ctx = new AudioCtx();
    const gain = ctx.createGain();
    const vol = Math.max(0.02, Math.min(0.8, volumePct / 100));
    gain.gain.setValueAtTime(vol * 0.3, ctx.currentTime);
    gain.connect(ctx.destination);

    const scheduleNote = (freq: number, startOffset: number, dur: number, type: OscillatorType = 'sine') => {
      const osc = ctx.createOscillator();
      const noteGain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, ctx.currentTime + startOffset);
      noteGain.gain.setValueAtTime(0.001, ctx.currentTime + startOffset);
      noteGain.gain.exponentialRampToValueAtTime(vol * 0.35, ctx.currentTime + startOffset + 0.02);
      noteGain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + startOffset + dur);
      osc.connect(noteGain);
      noteGain.connect(ctx.destination);
      osc.start(ctx.currentTime + startOffset);
      osc.stop(ctx.currentTime + startOffset + dur + 0.02);
    };

    if (preset === 'chime') {
      scheduleNote(587.33, 0, 0.22, 'sine');
      scheduleNote(880.0, 0.14, 0.35, 'sine');
    } else if (preset === 'pulse') {
      scheduleNote(440.0, 0, 0.14, 'triangle');
      scheduleNote(659.25, 0.16, 0.24, 'triangle');
    } else if (preset === 'fanfare') {
      scheduleNote(523.25, 0, 0.15, 'triangle');
      scheduleNote(659.25, 0.13, 0.15, 'triangle');
      scheduleNote(783.99, 0.26, 0.18, 'triangle');
      scheduleNote(1046.5, 0.4, 0.42, 'sine');
    }

    setTimeout(() => {
      ctx.close().catch(() => {});
    }, 1500);
  } catch {
    // Browser autoplay policy may block Web Audio until user interacts in non-OBS preview tabs
  }
}

function getBoxSurfaceStyle(
  bgColor: string,
  textColor: string,
  accentColor: string | undefined,
  themeMode: string
): React.CSSProperties {
  const hex = bgColor || '#0B0F17';
  const r = parseInt(hex.slice(1, 3), 16) || 11;
  const g = parseInt(hex.slice(3, 5), 16) || 15;
  const b = parseInt(hex.slice(5, 7), 16) || 23;
  const alpha = themeMode === 'transparent' ? 0.78 : themeMode === 'glass' ? 0.65 : 0.94;
  return {
    backgroundColor: `rgba(${r}, ${g}, ${b}, ${alpha})`,
    color: textColor || '#F8FAFC',
    borderColor: `${accentColor || '#3B82F6'}55`,
    backdropFilter: themeMode === 'glass' ? 'blur(12px)' : 'blur(6px)',
  };
}

export default function ObsLiveOverlayClient({
  token,
  presetQuery,
  initialData,
}: {
  token: string;
  presetQuery?: string | null;
  initialData: LiveOverlayPayload | null;
}) {
  const [data, setData] = useState<LiveOverlayPayload | null>(initialData);
  const [revoked, setRevoked] = useState(!initialData);
  const [activeAlert, setActiveAlert] = useState<LiveOverlayPayload['alerts'][number] | null>(null);
  const lastAlertIdRef = useRef<number>(initialData?.alerts?.[0]?.id || 0);
  const alertTimerRef = useRef<number | null>(null);

  const qs = presetQuery ? `?preset=${encodeURIComponent(presetQuery)}` : '';

  useEffect(() => {
    let active = true;

    const handleNextPayload = (next: LiveOverlayPayload) => {
      if (!active) return;
      setData(next);
      setRevoked(false);

      const newestAlert = next.alerts?.[0];
      if (newestAlert && newestAlert.id > lastAlertIdRef.current) {
        lastAlertIdRef.current = newestAlert.id;
        if (next.elements.alerts.enabled) {
          setActiveAlert(newestAlert);
          if (next.elements.alerts.soundEnabled) {
            playAlertTone(next.elements.alerts.soundPreset, next.elements.alerts.volume);
          }
          if (alertTimerRef.current) window.clearTimeout(alertTimerRef.current);
          alertTimerRef.current = window.setTimeout(() => {
            if (active) setActiveAlert(null);
          }, next.elements.alerts.durationMs || 5500);
        }
      }
    };

    // Initial view ping (records one real overlay load if creator has an active live session)
    fetch(
      `/api/integrations/obs/overlay/${encodeURIComponent(token)}${qs ? `${qs}&countView=1` : '?countView=1'}`,
      { cache: 'no-store' }
    )
      .then(async (res) => {
        if (!active) return;
        if (res.status === 404) {
          setRevoked(true);
          setData(null);
          return;
        }
        if (res.ok) {
          const parsed = await safeReadJson<LiveOverlayPayload>(res);
          if (parsed.data) handleNextPayload(parsed.data);
        }
      })
      .catch(() => {});

    let es: EventSource | null = null;
    let sseConnected = false;
    if (typeof EventSource !== 'undefined') {
      es = new EventSource(`/api/integrations/obs/stream/${encodeURIComponent(token)}${qs}`);
      es.onopen = () => {
        sseConnected = true;
      };
      es.onerror = () => {
        sseConnected = false;
      };
      es.addEventListener('overlay', (ev) => {
        sseConnected = true;
        try {
          const parsed = JSON.parse((ev as MessageEvent).data) as LiveOverlayPayload;
          handleNextPayload(parsed);
        } catch {}
      });
      es.addEventListener('revoked', () => {
        if (!active) return;
        sseConnected = false;
        setRevoked(true);
        setData(null);
        es?.close();
      });
    }

    // Fallback polling only runs when SSE stream is disconnected or unsupported
    const pollTimer = window.setInterval(async () => {
      if (sseConnected) return;
      try {
        const res = await fetch(`/api/integrations/obs/overlay/${encodeURIComponent(token)}${qs}`, {
          cache: 'no-store',
        });
        if (!active) return;
        if (res.status === 404) {
          setRevoked(true);
          setData(null);
          return;
        }
        if (res.ok) {
          const parsed = await safeReadJson<LiveOverlayPayload>(res);
          if (parsed.data) handleNextPayload(parsed.data);
        }
      } catch {}
    }, 12000);

    return () => {
      active = false;
      es?.close();
      window.clearInterval(pollTimer);
      if (alertTimerRef.current) window.clearTimeout(alertTimerRef.current);
    };
  }, [token, qs]);

  if (revoked || !data) {
    return (
      <main className="min-h-screen bg-transparent p-6">
        <div className="max-w-sm rounded-xl bg-[#0B0F17]/90 border border-slate-700/80 p-4 text-xs font-mono text-slate-300">
          SIDEQUEST Overlay inactive or revoked. Generate or rotate a Browser Source URL in Creator Hub → OBS Studio &amp; Overlay.
        </div>
      </main>
    );
  }

  const { elements, themeMode } = data;
  const alertAnimClass =
    elements.alerts.animation === 'pop'
      ? 'scale-100 transition-transform duration-200'
      : elements.alerts.animation === 'fade'
      ? 'opacity-100 transition-opacity duration-300'
      : elements.alerts.animation === 'broadcast'
      ? 'ring-2 transition-all duration-200'
      : 'translate-y-0 transition-all duration-300';

  return (
    <main
      className="relative w-screen h-screen overflow-hidden bg-transparent select-none"
      style={{ fontFamily: data.fontFamily || 'Inter, system-ui, sans-serif' }}
    >
      {/* 1. Creator Profile Widget */}
      {elements.profile.enabled && (
        <section
          className="absolute rounded-xl border p-3.5 shadow-xl"
          style={{
            left: `${elements.profile.x}%`,
            top: `${elements.profile.y}%`,
            width: `${elements.profile.width}px`,
            maxWidth: '92vw',
            ...getBoxSurfaceStyle(
              elements.profile.bgColor,
              elements.profile.textColor,
              elements.profile.accentColor,
              themeMode
            ),
          }}
        >
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              {elements.profile.showAvatar && (
                <div
                  className="w-9 h-9 rounded-lg flex items-center justify-center text-xs font-bold text-white shrink-0"
                  style={{ backgroundColor: data.creator.avatarColor || elements.profile.accentColor }}
                >
                  {data.creator.displayName.slice(0, 2).toUpperCase()}
                </div>
              )}
              <div className="min-w-0">
                <p className="text-sm font-bold truncate">{data.creator.displayName}</p>
                {elements.profile.showHandle && (
                  <p className="text-[11px] font-mono opacity-75 truncate">
                    @{data.creator.handle}
                    {elements.profile.tagline ? ` · ${elements.profile.tagline}` : ''}
                  </p>
                )}
              </div>
            </div>
            <span
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-mono font-semibold uppercase shrink-0"
              style={{
                backgroundColor: data.obs.isStreaming ? 'rgba(225, 29, 72, 0.2)' : 'rgba(59, 130, 246, 0.16)',
                color: data.obs.isStreaming ? '#FDA4AF' : elements.profile.accentColor || '#60A5FA',
              }}
            >
              <Radio className="w-3 h-3" />
              {data.obs.isStreaming ? 'LIVE' : data.obs.connected ? 'OBS READY' : 'SIDEQUEST'}
            </span>
          </div>
          {data.connectedChannels.twitch.connected || data.connectedChannels.youtube.connected ? (
            <div className="mt-2 pt-2 border-t border-white/10 flex flex-wrap gap-3 text-[10px] font-mono opacity-80">
              {data.connectedChannels.twitch.connected && data.connectedChannels.twitch.username && (
                <span>Twitch: @{data.connectedChannels.twitch.username}</span>
              )}
              {data.connectedChannels.youtube.connected && data.connectedChannels.youtube.channelTitle && (
                <span>YouTube: {data.connectedChannels.youtube.channelTitle}</span>
              )}
            </div>
          ) : null}
        </section>
      )}

      {/* 2. Active Campaign & Challenge Progress Widget */}
      {elements.campaign.enabled && data.campaign && (
        <section
          className="absolute rounded-xl border p-3.5 shadow-xl space-y-2"
          style={{
            left: `${elements.campaign.x}%`,
            top: `${elements.campaign.y}%`,
            width: `${elements.campaign.width}px`,
            maxWidth: '92vw',
            ...getBoxSurfaceStyle(
              elements.campaign.bgColor,
              elements.campaign.textColor,
              elements.campaign.accentColor,
              themeMode
            ),
          }}
        >
          <div className="flex items-center justify-between gap-2 text-[10px] font-mono uppercase tracking-wider">
            <span className="flex items-center gap-1 font-semibold" style={{ color: elements.campaign.accentColor }}>
              <Zap className="w-3 h-3" />
              Active Challenge
            </span>
            <span className="opacity-70">{data.campaign.status}</span>
          </div>
          <p className="text-sm font-bold leading-snug">{data.campaign.title}</p>
          {elements.campaign.showProgressBar && (
            <div className="space-y-1">
              <div className="w-full h-2 rounded bg-white/10 overflow-hidden">
                <div
                  className="h-full transition-all duration-500"
                  style={{
                    width: `${data.campaign.progressPercent}%`,
                    backgroundColor: elements.campaign.accentColor || '#3B82F6',
                  }}
                />
              </div>
              <div className="flex items-center justify-between text-[10px] font-mono tabular-nums opacity-80">
                <span>{data.campaign.verifiedCount} verified entries</span>
                <span>{data.campaign.progressPercent}% goal</span>
              </div>
            </div>
          )}
          {elements.campaign.showParticipantCount && (
            <div className="flex items-center gap-3 text-[11px] font-mono tabular-nums opacity-85 pt-0.5">
              <span className="inline-flex items-center gap-1">
                <Users className="w-3 h-3" />
                {data.campaign.participantCount} participants
              </span>
              <span>· {data.campaign.submissionCount} total submissions</span>
            </div>
          )}
        </section>
      )}

      {/* 3. Community & Upcoming Events Widget */}
      {elements.communityEvents.enabled && (data.community || data.events.length > 0) && (
        <section
          className="absolute rounded-xl border p-3.5 shadow-xl space-y-2"
          style={{
            left: `${elements.communityEvents.x}%`,
            top: `${elements.communityEvents.y}%`,
            width: `${elements.communityEvents.width}px`,
            maxWidth: '92vw',
            ...getBoxSurfaceStyle(
              elements.communityEvents.bgColor,
              elements.communityEvents.textColor,
              elements.communityEvents.accentColor,
              themeMode
            ),
          }}
        >
          <div className="flex items-center justify-between gap-2 text-[10px] font-mono uppercase tracking-wider">
            <span className="flex items-center gap-1 font-semibold" style={{ color: elements.communityEvents.accentColor }}>
              <Calendar className="w-3 h-3" />
              {data.community ? data.community.name : 'Community Schedule'}
            </span>
            {data.community && (
              <span className="opacity-75 tabular-nums">{data.community.memberCount} members</span>
            )}
          </div>
          {elements.communityEvents.showSchedule && (
            data.events.length === 0 ? (
              <p className="text-xs opacity-70">No upcoming events scheduled.</p>
            ) : (
              <div className="space-y-1.5">
                {data.events.slice(0, 3).map((ev) => (
                  <div
                    key={ev.id}
                    className="flex items-center justify-between gap-2 text-xs rounded bg-white/5 px-2.5 py-1.5"
                  >
                    <div className="min-w-0">
                      <p className="font-semibold truncate">{ev.title}</p>
                      <p className="text-[10px] font-mono opacity-70">
                        {new Date(ev.startsAt).toLocaleDateString()} · {ev.eventType}
                      </p>
                    </div>
                    {elements.communityEvents.showRsvpCount && (
                      <span className="text-[10px] font-mono tabular-nums opacity-85 shrink-0">
                        {ev.attendeeCount} RSVP
                      </span>
                    )}
                  </div>
                ))}
              </div>
            )
          )}
        </section>
      )}

      {/* 4. Leaderboard & Recent Submissions Widget */}
      {elements.leaderboard.enabled && (
        <section
          className="absolute rounded-xl border p-3.5 shadow-xl space-y-2"
          style={{
            left: `${elements.leaderboard.x}%`,
            top: `${elements.leaderboard.y}%`,
            width: `${elements.leaderboard.width}px`,
            maxWidth: '92vw',
            ...getBoxSurfaceStyle(
              elements.leaderboard.bgColor,
              elements.leaderboard.textColor,
              elements.leaderboard.accentColor,
              themeMode
            ),
          }}
        >
          <div className="flex items-center gap-1.5 text-[10px] font-mono uppercase tracking-wider font-semibold" style={{ color: elements.leaderboard.accentColor }}>
            <Trophy className="w-3.5 h-3.5" />
            <span>Standings Leaderboard</span>
          </div>
          {data.leaderboard.length === 0 ? (
            <p className="text-xs opacity-70">Awaiting verified entries...</p>
          ) : (
            <div className="space-y-1">
              {data.leaderboard.map((row) => (
                <div
                  key={`${row.rank}-${row.participantName}`}
                  className="flex items-center justify-between text-xs font-mono tabular-nums bg-white/5 rounded px-2.5 py-1.5"
                >
                  <span className="truncate">
                    #{row.rank} {row.participantName}
                  </span>
                  <span className="font-semibold text-emerald-400 shrink-0">{row.score} pts</span>
                </div>
              ))}
            </div>
          )}
          {elements.leaderboard.showRecentSubmissions && data.recentSubmissions.length > 0 && (
            <div className="pt-1.5 border-t border-white/10 space-y-1">
              <p className="text-[10px] font-mono uppercase opacity-65">Latest Submissions</p>
              {data.recentSubmissions.slice(0, 3).map((sub) => (
                <div key={sub.id} className="flex items-center justify-between text-[11px] opacity-85">
                  <span className="truncate">{sub.participantName}</span>
                  <span className="font-mono text-[10px] uppercase opacity-75">{sub.status}</span>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* 5. Announcements & Ticker Widget */}
      {elements.announcements.enabled &&
        (data.announcement.tickerText || data.announcement.latestPostTitle) && (
          <section
            className="absolute rounded-xl border px-3.5 py-2.5 shadow-xl flex items-center gap-2.5"
            style={{
              left: `${elements.announcements.x}%`,
              top: `${elements.announcements.y}%`,
              width: `${elements.announcements.width}px`,
              maxWidth: '92vw',
              ...getBoxSurfaceStyle(
                elements.announcements.bgColor,
                elements.announcements.textColor,
                elements.announcements.accentColor,
                themeMode
              ),
            }}
          >
            <Megaphone
              className="w-4 h-4 shrink-0"
              style={{ color: elements.announcements.accentColor || '#3B82F6' }}
            />
            <div className="min-w-0 text-xs">
              {data.announcement.tickerText ? (
                <p className="font-medium truncate">{data.announcement.tickerText}</p>
              ) : (
                <p className="font-medium truncate">
                  <strong>{data.announcement.latestPostTitle}:</strong> {data.announcement.latestPostBody}
                </p>
              )}
            </div>
          </section>
        )}

      {/* 6. Live SIDEQUEST Event Alerts Toast */}
      {elements.alerts.enabled && activeAlert && (
        <section
          className={`absolute rounded-xl border p-4 shadow-2xl ${alertAnimClass}`}
          style={{
            left: `${elements.alerts.x}%`,
            top: `${elements.alerts.y}%`,
            width: `${elements.alerts.width}px`,
            maxWidth: '92vw',
            ...getBoxSurfaceStyle(
              elements.alerts.bgColor,
              elements.alerts.textColor,
              activeAlert.accentColor || elements.alerts.accentColor,
              themeMode
            ),
          }}
        >
          <div className="flex items-start gap-3">
            <div
              className="w-9 h-9 rounded-lg flex items-center justify-center shrink-0"
              style={{ backgroundColor: `${activeAlert.accentColor || elements.alerts.accentColor}26` }}
            >
              <Bell
                className="w-4 h-4"
                style={{ color: activeAlert.accentColor || elements.alerts.accentColor }}
              />
            </div>
            <div className="min-w-0">
              <p
                className="text-[10px] font-mono uppercase tracking-wider font-semibold"
                style={{ color: activeAlert.accentColor || elements.alerts.accentColor }}
              >
                {activeAlert.title}
              </p>
              <p className="text-sm font-bold leading-snug mt-0.5">{activeAlert.message}</p>
            </div>
          </div>
        </section>
      )}
    </main>
  );
}
