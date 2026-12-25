'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Bookmark, CheckSquare, Plus, Settings2, Trash2, Zap, ExternalLink } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';

interface ProfileRow { id: number; name: string; presetType: string; targetPlatform: string; resolution: string; fps: number; bitrateKbps: number; defaultScene: string; }
interface RuleRow { id: number; name: string; triggerEvent: string; actionType: string; actionTarget: string; cooldownSec: number; enabled: boolean; }
interface MarkerRow { id: number; markerKind: string; title: string; timestampSec: number; sourceUrl: string | null; notes: string; }
interface TaskRow { id: number; title: string; assigneeLabel: string; status: string; priority: string; }

export function ObsProductionStudioExtras() {
  const { locale, isAuthenticated, apiFetch } = useAuth();
  const isAr = locale === 'ar';

  const [profiles, setProfiles] = useState<ProfileRow[]>([]);
  const [rules, setRules] = useState<RuleRow[]>([]);
  const [markers, setMarkers] = useState<MarkerRow[]>([]);
  const [tasks, setTasks] = useState<TaskRow[]>([]);
  const [setupRequired, setSetupRequired] = useState(false);

  const [profileName, setProfileName] = useState('');
  const [profilePlatform, setProfilePlatform] = useState('twitch');
  const [ruleName, setRuleName] = useState('');
  const [ruleTrigger, setRuleTrigger] = useState('stream_started');
  const [ruleAction, setRuleAction] = useState('notify_discord');
  const [markerTitle, setMarkerTitle] = useState('');
  const [markerKind, setMarkerKind] = useState('recording_marker');
  const [markerSec, setMarkerSec] = useState('0');
  const [taskTitle, setTaskTitle] = useState('');

  const loadAll = useCallback(async () => {
    if (!isAuthenticated) return;
    const res = await apiFetch('/api/studio/obs-extras');
    if (res.ok) {
      const json = (await res.json()) as {
        setupRequired?: boolean;
        profiles?: ProfileRow[];
        rules?: RuleRow[];
        markers?: MarkerRow[];
        tasks?: TaskRow[];
      };
      setSetupRequired(Boolean(json.setupRequired));
      setProfiles(json.profiles || []);
      setRules(json.rules || []);
      setMarkers(json.markers || []);
      setTasks(json.tasks || []);
    }
  }, [apiFetch, isAuthenticated]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      void loadAll();
    }, 0);
    return () => window.clearTimeout(t);
  }, [loadAll]);

  const callAction = async (payload: Record<string, unknown>) => {
    const res = await apiFetch('/api/studio/obs-extras', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (res.ok) await loadAll();
  };

  return (
    <div dir={isAr ? 'rtl' : 'ltr'} className="space-y-6 text-xs">
      {/* Cross-Ecosystem Shortcuts */}
      <div className="rounded-xl border border-blue-500/30 bg-blue-500/[0.05] p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">
            {isAr ? 'SIDEQUEST OBS Production Studio' : 'SIDEQUEST OBS Production Studio'}
          </h3>
          <p className="text-slate-500 mt-0.5">
            {isAr
              ? 'ملفات الإنتاج، قواعد الأتمتة، علامات المقاطع (مفصولة عن لقطات Twitch)، ومهام الفريق — حالة OBS تبقى منفصلة تماماً عن حالة البث المباشر على Twitch/YouTube.'
              : 'Production Profiles, idempotent Automation Rules, distinct Clip Markers, and Team Tasks. Local OBS stream state stays strictly separate from Twitch/YouTube live state.'}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href="/integrations" className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-white dark:hover:bg-slate-800">
            <ExternalLink className="w-3 h-3" /> Integrations
          </Link>
          <Link href="/links" className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-white dark:hover:bg-slate-800">
            <ExternalLink className="w-3 h-3" /> Smart Links
          </Link>
          <Link href="/distribution" className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-white dark:hover:bg-slate-800">
            <ExternalLink className="w-3 h-3" /> Distribution
          </Link>
        </div>
      </div>

      {setupRequired && (
        <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-amber-800 dark:text-amber-200">
          Run <code>supabase/migrations/0017_connect_growth_studio.sql</code> on PostgreSQL to persist Production Profiles, Automation Rules, Clip Markers, and Team Tasks.
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Production Profiles */}
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-3">
          <h4 className="font-display text-sm font-semibold flex items-center gap-2">
            <Settings2 className="w-4 h-4 text-blue-500" />
            <span>{isAr ? 'ملفات الإنتاج (Production Profiles)' : 'Production Profiles'}</span>
          </h4>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              await callAction({ action: 'create_profile', name: profileName, targetPlatform: profilePlatform });
              setProfileName('');
            }}
            className="flex gap-2"
          >
            <input required value={profileName} onChange={(e) => setProfileName(e.target.value)} placeholder="FiveM RP 1080p60" className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent px-3 py-1.5" />
            <select value={profilePlatform} onChange={(e) => setProfilePlatform(e.target.value)} className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F17] px-2 py-1.5">
              <option value="twitch">Twitch</option>
              <option value="youtube">YouTube</option>
              <option value="recording">Local Record</option>
            </select>
            <button type="submit" className="px-3 py-1.5 rounded-lg bg-blue-600 text-white font-semibold"><Plus className="w-3.5 h-3.5" /></button>
          </form>
          <div className="space-y-1.5">
            {profiles.length === 0 && <p className="text-slate-500">{isAr ? 'لا توجد ملفات إنتاج بعد.' : 'No profiles yet.'}</p>}
            {profiles.map((p) => (
              <div key={p.id} className="flex items-center justify-between p-2.5 rounded-lg bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800">
                <div>
                  <p className="font-semibold">{p.name}</p>
                  <p className="font-mono text-[10px] text-slate-500">{p.targetPlatform} · {p.resolution}@{p.fps}fps · {p.bitrateKbps}kbps</p>
                </div>
                <button type="button" onClick={() => void callAction({ action: 'delete_item', entity: 'profile', id: p.id })} className="text-rose-500"><Trash2 className="w-3.5 h-3.5" /></button>
              </div>
            ))}
          </div>
        </section>

        {/* Idempotent Automation Rules */}
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-3">
          <h4 className="font-display text-sm font-semibold flex items-center gap-2">
            <Zap className="w-4 h-4 text-amber-500" />
            <span>{isAr ? 'قواعد الأتمتة (مع تهدئة Cooldown لمنع التكرار)' : 'Idempotent Event Automation Rules'}</span>
          </h4>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              await callAction({ action: 'create_rule', name: ruleName, triggerEvent: ruleTrigger, actionType: ruleAction, cooldownSec: 60 });
              setRuleName('');
            }}
            className="flex flex-wrap gap-2"
          >
            <input required value={ruleName} onChange={(e) => setRuleName(e.target.value)} placeholder="Notify Discord on Live" className="flex-1 min-w-[140px] rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent px-3 py-1.5" />
            <select value={ruleTrigger} onChange={(e) => setRuleTrigger(e.target.value)} className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F17] px-2 py-1.5">
              <option value="stream_started">stream_started</option>
              <option value="scene_changed">scene_changed</option>
              <option value="recording_saved">recording_saved</option>
              <option value="fixloop_alert">fixloop_alert</option>
            </select>
            <select value={ruleAction} onChange={(e) => setRuleAction(e.target.value)} className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F17] px-2 py-1.5">
              <option value="notify_discord">notify_discord</option>
              <option value="refresh_overlay">refresh_overlay</option>
              <option value="create_marker">create_marker</option>
            </select>
            <button type="submit" className="px-3 py-1.5 rounded-lg bg-amber-600 text-white font-semibold"><Plus className="w-3.5 h-3.5" /></button>
          </form>
          <div className="space-y-1.5">
            {rules.length === 0 && <p className="text-slate-500">{isAr ? 'لا توجد قواعد أتمتة بعد.' : 'No automation rules yet.'}</p>}
            {rules.map((r) => (
              <div key={r.id} className="flex items-center justify-between p-2.5 rounded-lg bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800">
                <div>
                  <p className="font-semibold">{r.name}</p>
                  <p className="font-mono text-[10px] text-slate-500">{r.triggerEvent} → {r.actionType} (cooldown {r.cooldownSec}s)</p>
                </div>
                <div className="flex items-center gap-2">
                  <button type="button" onClick={() => void callAction({ action: 'toggle_rule', id: r.id, enabled: !r.enabled })} className={`px-2 py-0.5 rounded font-mono text-[10px] border ${r.enabled ? 'border-emerald-500/40 text-emerald-500' : 'border-slate-400 text-slate-500'}`}>
                    {r.enabled ? 'ON' : 'OFF'}
                  </button>
                  <button type="button" onClick={() => void callAction({ action: 'delete_item', entity: 'rule', id: r.id })} className="text-rose-500"><Trash2 className="w-3.5 h-3.5" /></button>
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Distinct Clip Markers */}
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-3">
          <h4 className="font-display text-sm font-semibold flex items-center gap-2">
            <Bookmark className="w-4 h-4 text-purple-500" />
            <span>{isAr ? 'علامات المقاطع (تسجيل / Twitch / YouTube / مسودة)' : 'Clip Markers (4 Distinct Types)'}</span>
          </h4>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              await callAction({ action: 'create_marker', title: markerTitle, markerKind, timestampSec: Number(markerSec || 0) });
              setMarkerTitle('');
            }}
            className="flex flex-wrap gap-2"
          >
            <input required value={markerTitle} onChange={(e) => setMarkerTitle(e.target.value)} placeholder="Chase highlight" className="flex-1 min-w-[120px] rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent px-3 py-1.5" />
            <select value={markerKind} onChange={(e) => setMarkerKind(e.target.value)} className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F17] px-2 py-1.5">
              <option value="recording_marker">recording_marker</option>
              <option value="twitch_clip">twitch_clip</option>
              <option value="youtube_timestamp">youtube_timestamp</option>
              <option value="draft">draft</option>
            </select>
            <input type="number" min={0} value={markerSec} onChange={(e) => setMarkerSec(e.target.value)} placeholder="sec" className="w-20 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent px-2 py-1.5 font-mono" />
            <button type="submit" className="px-3 py-1.5 rounded-lg bg-purple-600 text-white font-semibold"><Plus className="w-3.5 h-3.5" /></button>
          </form>
          <div className="space-y-1.5">
            {markers.length === 0 && <p className="text-slate-500">{isAr ? 'لا توجد علامات مقاطع بعد.' : 'No markers yet.'}</p>}
            {markers.map((m) => (
              <div key={m.id} className="flex items-center justify-between p-2.5 rounded-lg bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800">
                <div>
                  <p className="font-semibold">{m.title}</p>
                  <p className="font-mono text-[10px] text-slate-500">{m.markerKind} · @{m.timestampSec}s</p>
                </div>
                <button type="button" onClick={() => void callAction({ action: 'delete_item', entity: 'marker', id: m.id })} className="text-rose-500"><Trash2 className="w-3.5 h-3.5" /></button>
              </div>
            ))}
          </div>
        </section>

        {/* Production Team Tasks */}
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-3">
          <h4 className="font-display text-sm font-semibold flex items-center gap-2">
            <CheckSquare className="w-4 h-4 text-emerald-500" />
            <span>{isAr ? 'مهام فريق الإنتاج (Production Tasks)' : 'Team Production Tasks'}</span>
          </h4>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              await callAction({ action: 'create_task', title: taskTitle });
              setTaskTitle('');
            }}
            className="flex gap-2"
          >
            <input required value={taskTitle} onChange={(e) => setTaskTitle(e.target.value)} placeholder="Check microphone gain before launch" className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent px-3 py-1.5" />
            <button type="submit" className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white font-semibold"><Plus className="w-3.5 h-3.5" /></button>
          </form>
          <div className="space-y-1.5">
            {tasks.length === 0 && <p className="text-slate-500">{isAr ? 'لا توجد مهام بعد.' : 'No tasks yet.'}</p>}
            {tasks.map((t) => (
              <div key={t.id} className="flex items-center justify-between p-2.5 rounded-lg bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800">
                <span className={t.status === 'done' ? 'line-through text-slate-500' : 'font-medium'}>{t.title}</span>
                <div className="flex items-center gap-1.5">
                  <select
                    value={t.status}
                    onChange={(e) => void callAction({ action: 'update_task_status', id: t.id, status: e.target.value })}
                    className="rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#111827] px-1.5 py-0.5 text-[10px] font-mono"
                  >
                    <option value="todo">todo</option>
                    <option value="in_progress">in_progress</option>
                    <option value="done">done</option>
                  </select>
                  <button type="button" onClick={() => void callAction({ action: 'delete_item', entity: 'task', id: t.id })} className="text-rose-500"><Trash2 className="w-3.5 h-3.5" /></button>
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
