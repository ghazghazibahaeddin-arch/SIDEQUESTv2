export interface BuildStoryChapter {
  startSeconds: number;
  title: string;
}

export interface BuildStoryShareInput {
  title: string;
  storyUrl: string;
  license: string;
  compatibility: string[];
  chapters: BuildStoryChapter[];
}

export function canPublishBuildStory(
  project: { visibility: string; reviewStatus: string },
  version: { visibility: string; publishApproved: boolean; reviewStatus: string }
): boolean {
  return (
    project.visibility === 'public' &&
    project.reviewStatus === 'published' &&
    version.visibility === 'public' &&
    version.publishApproved === true &&
    version.reviewStatus === 'approved'
  );
}

/**
 * Accept only a canonical 11-char YouTube video identifier; never accept arbitrary iframe URLs.
 */
export function normalizeYoutubeVideoId(value: unknown): string | null {
  const raw = String(value ?? '').trim();
  if (/^[A-Za-z0-9_-]{11}$/.test(raw)) return raw;

  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    const host = url.hostname.toLowerCase().replace(/^www\./, '');
    if (host === 'youtu.be') {
      const id = url.pathname.split('/').filter(Boolean)[0] || '';
      return /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
    }
    if (host === 'youtube.com' || host === 'm.youtube.com') {
      const id = url.searchParams.get('v') || '';
      return /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
    }
  } catch {
    return null;
  }
  return null;
}

export function toYouTubeTimestamp(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return h > 0
    ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`
    : `${m}:${String(sec).padStart(2, '0')}`;
}

export function sanitizeChapters(raw: unknown): BuildStoryChapter[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((item) => {
      if (!item || typeof item !== 'object') return null;
      const obj = item as Record<string, unknown>;
      const startSeconds = Number(obj.startSeconds);
      const title = String(obj.title ?? '')
        .replace(/[\u0000-\u001F\u007F\r\n]/g, ' ')
        .trim()
        .slice(0, 70);
      if (!Number.isFinite(startSeconds) || startSeconds < 0 || !title) return null;
      return { startSeconds: Math.floor(startSeconds), title };
    })
    .filter((c): c is BuildStoryChapter => c !== null)
    .sort((a, b) => a.startSeconds - b.startSeconds)
    .slice(0, 30);
}

export interface SubtitleCue {
  startSeconds: number;
  title: string;
  explicitChapter: boolean;
}

/**
 * Full deterministic SRT/VTT cue parser supporting both HH:MM:SS[,.]mmm and MM:SS[,.]mmm.
 * Ignores WebVTT NOTE / STYLE / REGION metadata blocks.
 * Never claims AI or YouTube auto-generated chapters.
 */
export function parseSubtitleCues(content: string): SubtitleCue[] {
  const lines = String(content || '').split(/\r?\n/);
  const cues: SubtitleCue[] = [];
  const timeRegex = /^(?:(\d{1,2}):)?(\d{2}):(\d{2})[,.]\d{3}\s*-->/;
  let pendingStart: number | null = null;
  let inIgnoredBlock = false;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      if (pendingStart !== null) pendingStart = null;
      inIgnoredBlock = false;
      continue;
    }
    if (inIgnoredBlock) continue;
    if (/^(NOTE(\s|$)|STYLE$|REGION$)/.test(line)) {
      inIgnoredBlock = true;
      continue;
    }
    if (line.startsWith('WEBVTT') || /^\d+$/.test(line)) {
      continue;
    }
    const m = line.match(timeRegex);
    if (m) {
      const hours = m[1] ? Number(m[1]) : 0;
      const mins = Number(m[2]);
      const secs = Number(m[3]);
      if (Number.isFinite(hours) && Number.isFinite(mins) && Number.isFinite(secs)) {
        pendingStart = hours * 3600 + mins * 60 + secs;
      }
      continue;
    }
    if (pendingStart !== null) {
      const clean = line
        .replace(/<[^>]+>/g, '')
        .replace(/[\u0000-\u001F\u007F]/g, ' ')
        .trim()
        .slice(0, 70);
      if (clean) {
        const explicitChapter = /^(?:\[chapter\]|chapter\s*:|#\s)/i.test(clean);
        const normalizedTitle = clean.replace(/^(?:\[chapter\]|chapter\s*:|#\s)\s*/i, '').trim() || clean;
        cues.push({
          startSeconds: pendingStart,
          title: normalizedTitle.slice(0, 70),
          explicitChapter,
        });
      }
      pendingStart = null;
      if (cues.length >= 200) break;
    }
  }
  return cues;
}

/**
 * Proposes chapters from creator-uploaded SRT/VTT cues.
 * Prefers explicitly marked chapter cues ([chapter] / Chapter: / # );
 * otherwise returns spaced candidate cues (>=30s apart, capped at 30) for creator review.
 */
export function parseSubtitleChapters(content: string): BuildStoryChapter[] {
  const cues = parseSubtitleCues(content);
  const explicit = cues.filter((c) => c.explicitChapter);
  if (explicit.length > 0) {
    return explicit
      .slice(0, 30)
      .map(({ startSeconds, title }) => ({ startSeconds, title }));
  }
  const chapters: BuildStoryChapter[] = [];
  for (const cue of cues) {
    if (chapters.length === 0 || cue.startSeconds - chapters[chapters.length - 1].startSeconds >= 30) {
      chapters.push({ startSeconds: cue.startSeconds, title: cue.title });
    }
    if (chapters.length >= 30) break;
  }
  return chapters;
}

export function buildYoutubeDescription(input: BuildStoryShareInput): string {
  const safeTitle = input.title.replace(/[\u0000-\u001F]/g, '').slice(0, 140);
  const safeUrl = new URL(input.storyUrl);
  if (safeUrl.protocol !== 'https:' || !safeUrl.hostname) {
    throw new Error('Build Story URL must be HTTPS');
  }
  const compatibility = input.compatibility
    .map((x) => x.replace(/[\r\n]/g, ' ').slice(0, 80))
    .filter(Boolean)
    .slice(0, 8);
  const chapters = input.chapters
    .filter((c) => Number.isFinite(c.startSeconds) && c.startSeconds >= 0)
    .slice(0, 30)
    .map((c) => `${toYouTubeTimestamp(c.startSeconds)} ${c.title.replace(/[\r\n]/g, ' ').slice(0, 70)}`);

  return [
    `${safeTitle} — project files, release details and license:`,
    safeUrl.toString(),
    '',
    `License: ${input.license.slice(0, 80)}`,
    compatibility.length ? `Compatibility: ${compatibility.join(' · ')}` : '',
    chapters.length ? `\nChapters\n${chapters.join('\n')}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

export function buildPinnedComment(input: { title: string; storyUrl: string; version: string; license: string }): string {
  const safeUrl = new URL(input.storyUrl);
  if (safeUrl.protocol !== 'https:' || !safeUrl.hostname) {
    throw new Error('Build Story URL must be HTTPS');
  }
  const safeTitle = input.title.replace(/[\u0000-\u001F]/g, '').slice(0, 120);
  return `Build Story (${safeTitle} · v${input.version.slice(0, 24)} · ${input.license.slice(0, 40)}): ${safeUrl.toString()}`;
}

export async function shareBuildStory(url: string, title: string) {
  const safe = new URL(url, window.location.origin);
  if (safe.origin !== window.location.origin) {
    throw new Error('Only SIDEQUEST Build Story links can be shared here.');
  }
  if (navigator.share) {
    await navigator.share({ title, url: safe.toString() });
    return 'shared' as const;
  }
  await navigator.clipboard.writeText(safe.toString());
  return 'copied' as const;
}
