'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Check, Copy, ExternalLink, Film, Share2 } from 'lucide-react';
import { useAuth } from '@/src/context/AuthContext';
import { copyTextToClipboard } from '@/src/lib/clipboard';
import {
  buildPinnedComment,
  buildYoutubeDescription,
  parseSubtitleChapters,
  shareBuildStory,
  type BuildStoryChapter,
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
  status: string;
}

export function BuildStoryKitPanel({
  pushToast,
}: {
  pushToast: (msg: string, variant?: 'success' | 'info' | 'error') => void;
}) {
  const { isAuthenticated, apiFetch } = useAuth();
  const [stories, setStories] = useState<StoryRow[]>([]);
  const [assetProjectId, setAssetProjectId] = useState('');
  const [assetVersionId, setAssetVersionId] = useState('');
  const [title, setTitle] = useState('');
  const [summary, setSummary] = useState('');
  const [youtubeVideoId, setYoutubeVideoId] = useState('');
  const [license, setLicense] = useState('Custom / Source-Available');
  const [compatibility, setCompatibility] = useState('Blender 4.2+, FiveM');
  const [chapters, setChapters] = useState<BuildStoryChapter[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [createdUrl, setCreatedUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState<'desc' | 'comment' | 'url' | null>(null);

  const loadStories = useCallback(async () => {
    if (!isAuthenticated) return;
    try {
      const res = await apiFetch('/api/build-stories');
      if (res.ok) {
        const json = await res.json().catch(() => ({}));
        setStories(json.stories || []);
      }
    } catch {
      // ignore transient load error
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
    const parsed = parseSubtitleChapters(text);
    setChapters(parsed);
    pushToast(`Loaded ${parsed.length} suggested chapter(s) from ${file.name}.`, 'info');
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setCreatedUrl(null);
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
      setCreatedUrl(json.story?.url || null);
      pushToast('Build Story published.', 'success');
      await loadStories();
    } finally {
      setBusy(false);
    }
  };

  const targetStoryUrl =
    createdUrl || stories[0]?.url || (typeof window !== 'undefined' ? `${window.location.origin}/build/example` : 'https://sidequest.app/build/example');

  const safeHttpsUrl = targetStoryUrl.startsWith('https://')
    ? targetStoryUrl
    : `https://${targetStoryUrl.replace(/^https?:\/\//, '')}`;

  let descriptionPreview = '';
  let pinnedCommentPreview = '';
  try {
    descriptionPreview = buildYoutubeDescription({
      title: title || stories[0]?.title || 'Blender Build Story',
      storyUrl: safeHttpsUrl,
      license,
      compatibility: compatibility
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
      chapters,
    });
    pinnedCommentPreview = buildPinnedComment({
      title: title || stories[0]?.title || 'Blender Build Story',
      storyUrl: safeHttpsUrl,
      version: assetVersionId || '1.0',
      license,
    });
  } catch {
    descriptionPreview = '';
    pinnedCommentPreview = '';
  }

  const copyBlock = async (text: string, key: 'desc' | 'comment' | 'url') => {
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
          SIDEQUEST لا ينشر أو يعدّل فيديو YouTube تلقائيًا بهذا الاتصال؛ صلاحية YouTube الحالية للقراءة فقط (`youtube.readonly`). Copy the generated description and pinned comment manually into YouTube Studio.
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
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <input
            type="text"
            value={license}
            onChange={(e) => setLicense(e.target.value)}
            placeholder="License label for template"
            className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2"
          />
          <input
            type="text"
            value={compatibility}
            onChange={(e) => setCompatibility(e.target.value)}
            placeholder="Compatibility (comma-separated)"
            className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F17] px-3 py-2"
          />
          <label className="inline-flex items-center justify-center px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800">
            <span>Import .srt / .vtt Chapters ({chapters.length})</span>
            <input type="file" accept=".srt,.vtt" onChange={(e) => void handleSubtitleFile(e)} className="hidden" />
          </label>
        </div>
        <button
          type="submit"
          disabled={busy}
          className="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-medium disabled:opacity-50"
        >
          {busy ? 'Publishing...' : 'Create / Update Build Story'}
        </button>
      </form>

      {createdUrl && (
        <div className="p-3 rounded-lg border border-emerald-500/40 bg-emerald-500/10 flex flex-wrap items-center justify-between gap-2">
          <span className="font-mono text-[11px] truncate text-emerald-700 dark:text-emerald-300">{createdUrl}</span>
          <div className="flex items-center gap-1.5">
            <a
              href={createdUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-emerald-500/40 text-emerald-600 dark:text-emerald-300"
            >
              <ExternalLink className="w-3 h-3" />
              <span>Open</span>
            </a>
            <button
              type="button"
              onClick={() => void shareBuildStory(createdUrl, title || 'Build Story').then((r) => pushToast(`Build Story ${r}.`, 'success')).catch(() => {})}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-600 text-white"
            >
              <Share2 className="w-3 h-3" />
              <span>Share</span>
            </button>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2 border-t border-slate-200 dark:border-slate-800">
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-slate-700 dark:text-slate-200">YouTube Description Template</span>
            <button
              type="button"
              onClick={() => void copyBlock(descriptionPreview, 'desc')}
              className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-300 dark:border-slate-700"
            >
              {copied === 'desc' ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
              <span>{copied === 'desc' ? 'Copied' : 'Copy description'}</span>
            </button>
          </div>
          <pre className="p-2.5 rounded-lg bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800 text-[11px] whitespace-pre-wrap font-mono max-h-36 overflow-y-auto">
            {descriptionPreview || 'Enter a title to preview description.'}
          </pre>
        </div>
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-slate-700 dark:text-slate-200">Pinned Comment Template</span>
            <button
              type="button"
              onClick={() => void copyBlock(pinnedCommentPreview, 'comment')}
              className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-300 dark:border-slate-700"
            >
              {copied === 'comment' ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
              <span>{copied === 'comment' ? 'Copied' : 'Copy pinned comment'}</span>
            </button>
          </div>
          <pre className="p-2.5 rounded-lg bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800 text-[11px] whitespace-pre-wrap font-mono">
            {pinnedCommentPreview || 'Enter a title to preview pinned comment.'}
          </pre>
        </div>
      </div>

      {stories.length > 0 && (
        <div className="space-y-1.5 pt-2 border-t border-slate-200 dark:border-slate-800">
          <p className="font-semibold text-slate-500">Your Build Stories ({stories.length})</p>
          {stories.map((s) => (
            <div key={s.id} className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800">
              <span className="truncate font-medium">
                {s.title} <span className="font-mono text-[10px] text-slate-500">[{s.status}]</span>
              </span>
              <a href={s.url} target="_blank" rel="noopener noreferrer" className="text-blue-500 hover:underline shrink-0">
                Open Story
              </a>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
