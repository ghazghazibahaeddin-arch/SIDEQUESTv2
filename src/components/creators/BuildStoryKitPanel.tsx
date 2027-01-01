'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Check, Copy, ExternalLink, Film, Share2, ShieldOff, EyeOff } from 'lucide-react';
import { useAuth } from '@/src/context/AuthContext';
import { copyTextToClipboard } from '@/src/lib/clipboard';
import {
  buildPinnedComment,
  buildYoutubeDescription,
  parseSubtitleCues,
  shareBuildStory,
  type BuildStoryChapter,
  type SubtitleCue,
} from '@/src/lib/build-story';

interface StoryRow {
  id: number;
  slug: string;
  url: string;
  assetProjectId: number;
  assetVersionId: number;
  youtubeVideoId: string | null;
  youtubeVideoVerified: boolean;
  title: string;
  summary: string;
  license?: string;
  framework?: string;
  status: string;
}

export function BuildStoryKitPanel({
  pushToast,
}: {
  pushToast: (msg: string, variant?: 'success' | 'info' | 'error') => void;
}) {
  const { isAuthenticated, apiFetch } = useAuth();
  const [stories, setStories] = useState<StoryRow[]>([]);
  const [selectedSlug, setSelectedSlug] = useState<string | null>(null);
  const [assetProjectId, setAssetProjectId] = useState('');
  const [assetVersionId, setAssetVersionId] = useState('');
  const [title, setTitle] = useState('');
  const [summary, setSummary] = useState('');
  const [youtubeVideoId, setYoutubeVideoId] = useState('');
  const [candidateCues, setCandidateCues] = useState<SubtitleCue[]>([]);
  const [selectedCueIndices, setSelectedCueIndices] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<'desc' | 'comment' | 'url' | null>(null);

  const loadStories = useCallback(async () => {
    if (!isAuthenticated) return;
    try {
      const res = await apiFetch('/api/build-stories');
      if (!res.ok) {
        const json = await res.json().catch(() => ({}));
        setError(json.error || 'Could not load Build Stories.');
        return;
      }
      const json = await res.json().catch(() => ({}));
      setStories(json.stories || []);
    } catch {
      setError('Network error loading Build Stories.');
    }
  }, [apiFetch, isAuthenticated]);

  useEffect(() => {
    if (!isAuthenticated) return;
    const t = setTimeout(() => {
      void loadStories();
    }, 0);
    return () => clearTimeout(t);
  }, [loadStories, isAuthenticated]);

  const handleSubtitleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    const cues = parseSubtitleCues(text);
    setCandidateCues(cues);
    // Only auto-check cues explicitly marked as chapters (never blindly turn every cue into a chapter).
    const explicitIdx = cues
      .map((c, idx) => (c.explicitChapter ? idx : -1))
      .filter((idx) => idx >= 0)
      .slice(0, 30);
    setSelectedCueIndices(explicitIdx);
    pushToast(
      `Loaded ${cues.length} subtitle cue(s) from ${file.name}. Select the cues you want as YouTube chapters (${explicitIdx.length} pre-selected).`,
      'info'
    );
  };

  const toggleCue = (idx: number) => {
    setSelectedCueIndices((prev) =>
      prev.includes(idx) ? prev.filter((i) => i !== idx) : prev.length >= 30 ? prev : [...prev, idx].sort((a, b) => a - b)
    );
  };

  const chapters: BuildStoryChapter[] = selectedCueIndices
    .map((idx) => candidateCues[idx])
    .filter((c): c is SubtitleCue => Boolean(c))
    .map(({ startSeconds, title: cueTitle }) => ({ startSeconds, title: cueTitle }));

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await apiFetch('/api/build-stories', {
        method: 'POST',
        body: JSON.stringify({
          assetProjectId: Number(assetProjectId),
          assetVersionId: Number(assetVersionId),
          title,
          summary,
          youtubeVideoId: youtubeVideoId.trim() || null,
          chapters,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json.error || 'Could not publish Build Story.');
        return;
      }
      if (json.story?.slug) {
        setSelectedSlug(json.story.slug);
      }
      pushToast(json.updated ? 'Build Story updated.' : 'Build Story published.', 'success');
      await loadStories();
    } catch {
      setError('Network error saving Build Story. Please retry.');
    } finally {
      setBusy(false);
    }
  };

  const handleLifecycleAction = async (storyId: number, action: 'unpublish' | 'revoke') => {
    setBusy(true);
    setError(null);
    try {
      const res = await apiFetch('/api/build-stories', {
        method: 'PATCH',
        body: JSON.stringify({ storyId, action }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json.error || `Could not ${action} Build Story.`);
        return;
      }
      if (selectedSlug && json.story?.slug === selectedSlug) {
        setSelectedSlug(null);
      }
      pushToast(`Build Story ${action === 'revoke' ? 'revoked' : 'unpublished'}.`, 'info');
      await loadStories();
    } catch {
      setError(`Network error while trying to ${action} Build Story.`);
    } finally {
      setBusy(false);
    }
  };

  // Strict match: never fall back to /build/example or an unrelated stories[0] (Item 34).
  const activePublishedStory =
    selectedSlug ? stories.find((s) => s.slug === selectedSlug && s.status === 'published') || null : null;

  let descriptionPreview = '';
  let pinnedCommentPreview = '';
  if (activePublishedStory) {
    const safeHttpsUrl = activePublishedStory.url.startsWith('https://')
      ? activePublishedStory.url
      : activePublishedStory.url.startsWith('http://')
        ? activePublishedStory.url.replace(/^http:\/\//, 'https://')
        : '';
    if (safeHttpsUrl) {
      const canonicalLicense = activePublishedStory.license || 'All Rights Reserved';
      const canonicalFrameworks = activePublishedStory.framework
        ? activePublishedStory.framework
            .split(',')
            .map((x) => x.trim())
            .filter(Boolean)
        : [];
      try {
        descriptionPreview = buildYoutubeDescription({
          title: activePublishedStory.title,
          storyUrl: safeHttpsUrl,
          license: canonicalLicense,
          compatibility: canonicalFrameworks,
          chapters,
        });
        pinnedCommentPreview = buildPinnedComment({
          title: activePublishedStory.title,
          storyUrl: safeHttpsUrl,
          version: String(activePublishedStory.assetVersionId),
          license: canonicalLicense,
        });
      } catch {
        descriptionPreview = '';
        pinnedCommentPreview = '';
      }
    }
  }

  const copyBlock = async (text: string, key: 'desc' | 'comment' | 'url') => {
    if (!text) return;
    const ok = await copyTextToClipboard(text);
    if (ok) {
      setCopied(key);
      setTimeout(() => setCopied(null), 1600);
    }
  };

  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-4 text-xs">
      <div>
        <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white flex items-center gap-2">
          <Film className="w-4 h-4 text-rose-500" />
          <span>Build Story Kit — Blender Asset to YouTube Story Page</span>
        </h3>
        <p className="mt-1 p-2.5 rounded-lg border border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300">
          SIDEQUEST does not auto-post or edit YouTube videos (`youtube.readonly`). License and framework metadata are pulled canonically from the approved Asset Project record.
        </p>
      </div>

      {error && (
        <div className="p-2.5 rounded-lg border border-rose-500/40 bg-rose-500/10 text-rose-500">{error}</div>
      )}

      <form onSubmit={handleCreate} className="space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <input
            type="number"
            required
            min={1}
            value={assetProjectId}
            onChange={(e) => setAssetProjectId(e.target.value)}
            placeholder="Published Asset Project ID"
            className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2"
          />
          <input
            type="number"
            required
            min={1}
            value={assetVersionId}
            onChange={(e) => setAssetVersionId(e.target.value)}
            placeholder="Approved Version ID"
            className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2"
          />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <input
            type="text"
            required
            minLength={2}
            maxLength={140}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Build Story Title"
            className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2"
          />
          <input
            type="text"
            value={youtubeVideoId}
            onChange={(e) => setYoutubeVideoId(e.target.value)}
            placeholder="YouTube Video ID or URL (optional, creator-supplied)"
            className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2"
          />
        </div>
        <textarea
          rows={2}
          maxLength={1200}
          value={summary}
          onChange={(e) => setSummary(e.target.value)}
          placeholder="Short build summary (max 1200 chars)..."
          className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2"
        />
        <div className="flex flex-wrap items-center gap-2.5">
          <label className="inline-flex items-center justify-center px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800">
            <span>Import .srt / .vtt Subtitle Cues ({chapters.length} selected)</span>
            <input type="file" accept=".srt,.vtt" onChange={(e) => void handleSubtitleFile(e)} className="hidden" />
          </label>
          <button
            type="submit"
            disabled={busy}
            className="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-medium disabled:opacity-50"
          >
            {busy ? 'Publishing...' : 'Create / Update Build Story'}
          </button>
        </div>

        {candidateCues.length > 0 && (
          <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] max-h-40 overflow-y-auto space-y-1">
            <p className="font-semibold text-slate-500 mb-1">Choose cues to include as chapters (max 30):</p>
            {candidateCues.map((cue, idx) => (
              <label key={`${cue.startSeconds}-${idx}`} className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={selectedCueIndices.includes(idx)}
                  onChange={() => toggleCue(idx)}
                />
                <span className="font-mono text-blue-500 shrink-0">{cue.startSeconds}s</span>
                <span className="truncate">{cue.title}</span>
              </label>
            ))}
          </div>
        )}
      </form>

      {activePublishedStory ? (
        <>
          <div className="p-3 rounded-lg border border-emerald-500/40 bg-emerald-500/10 flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <span className="font-mono text-[11px] block truncate text-emerald-700 dark:text-emerald-300">
                {activePublishedStory.url}
              </span>
              <span className="text-[11px] text-slate-500">
                Canonical license: {activePublishedStory.license || 'All Rights Reserved'}
                {activePublishedStory.framework ? ` · Frameworks: ${activePublishedStory.framework}` : ''}
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <a
                href={activePublishedStory.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-emerald-500/40 text-emerald-600 dark:text-emerald-300"
              >
                <ExternalLink className="w-3 h-3" />
                <span>Open</span>
              </a>
              <button
                type="button"
                onClick={() =>
                  void shareBuildStory(activePublishedStory.url, activePublishedStory.title)
                    .then((r) => pushToast(`Build Story ${r}.`, 'success'))
                    .catch(() => {})
                }
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-600 text-white"
              >
                <Share2 className="w-3 h-3" />
                <span>Share</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2 border-t border-slate-200 dark:border-slate-800">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-700 dark:text-slate-200">YouTube Description Template</span>
                <button
                  type="button"
                  disabled={!descriptionPreview}
                  onClick={() => void copyBlock(descriptionPreview, 'desc')}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-300 dark:border-slate-700 disabled:opacity-50"
                >
                  {copied === 'desc' ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
                  <span>{copied === 'desc' ? 'Copied' : 'Copy description'}</span>
                </button>
              </div>
              <pre className="p-2.5 rounded-lg bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800 text-[11px] whitespace-pre-wrap font-mono max-h-36 overflow-y-auto">
                {descriptionPreview || 'Template unavailable — publish an HTTPS Build Story first.'}
              </pre>
            </div>
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-700 dark:text-slate-200">Pinned Comment Template</span>
                <button
                  type="button"
                  disabled={!pinnedCommentPreview}
                  onClick={() => void copyBlock(pinnedCommentPreview, 'comment')}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-300 dark:border-slate-700 disabled:opacity-50"
                >
                  {copied === 'comment' ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
                  <span>{copied === 'comment' ? 'Copied' : 'Copy pinned comment'}</span>
                </button>
              </div>
              <pre className="p-2.5 rounded-lg bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800 text-[11px] whitespace-pre-wrap font-mono">
                {pinnedCommentPreview || 'Template unavailable — publish an HTTPS Build Story first.'}
              </pre>
            </div>
          </div>
        </>
      ) : (
        <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] text-slate-500">
          Copy templates appear only after you publish or select a published Build Story below (placeholder links removed).
        </div>
      )}

      {stories.length > 0 && (
        <div className="space-y-1.5 pt-2 border-t border-slate-200 dark:border-slate-800">
          <p className="font-semibold text-slate-500">Your Build Stories ({stories.length})</p>
          {stories.map((s) => (
            <div
              key={s.id}
              className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800"
            >
              <button
                type="button"
                onClick={() => setSelectedSlug(s.status === 'published' ? s.slug : null)}
                className="truncate font-medium text-left hover:underline"
              >
                {s.title} <span className="font-mono text-[10px] text-slate-500">[{s.status}]</span>
              </button>
              <div className="flex items-center gap-2 shrink-0">
                {s.status === 'published' && (
                  <>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleLifecycleAction(s.id, 'unpublish')}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded border border-amber-500/40 text-amber-500"
                    >
                      <EyeOff className="w-3 h-3" />
                      <span>Unpublish</span>
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleLifecycleAction(s.id, 'revoke')}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded border border-rose-500/40 text-rose-500"
                    >
                      <ShieldOff className="w-3 h-3" />
                      <span>Revoke</span>
                    </button>
                    <a
                      href={s.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-blue-500 hover:underline"
                    >
                      Open Story
                    </a>
                  </>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
