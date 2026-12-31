export interface ClipCaptionCue {
  start: string;
  end: string;
  text: string;
}

export function normalizeSrtTimestamp(raw: string): string | null {
  const trimmed = raw.trim().replace('.', ',');
  let normalized: string | null = null;
  if (/^\d{2}:\d{2}:\d{2},\d{3}$/.test(trimmed)) normalized = trimmed;
  else if (/^\d{2}:\d{2}:\d{2}$/.test(trimmed)) normalized = `${trimmed},000`;
  else if (/^\d{2}:\d{2},\d{3}$/.test(trimmed)) normalized = `00:${trimmed}`;
  else if (/^\d{2}:\d{2}$/.test(trimmed)) normalized = `00:${trimmed},000`;
  if (!normalized) return null;
  const match = normalized.match(/^(\d{2}):(\d{2}):(\d{2}),(\d{3})$/);
  if (!match) return null;
  const [, , mm, ss] = match;
  if (Number(mm) >= 60 || Number(ss) >= 60) return null;
  return normalized;
}

export function srtTimestampToMs(ts: string): number | null {
  const match = ts.match(/^(\d{2}):(\d{2}):(\d{2}),(\d{3})$/);
  if (!match) return null;
  const hh = Number(match[1]);
  const mm = Number(match[2]);
  const ss = Number(match[3]);
  const ms = Number(match[4]);
  if (mm >= 60 || ss >= 60) return null;
  return ((hh * 60 + mm) * 60 + ss) * 1000 + ms;
}

export function defaultCaptionsForLanguage(lang: string, title?: string): ClipCaptionCue[] {
  const clipName = (title || 'SIDEQUEST Clip Draft').trim();
  if (lang.includes('Arabic RTL')) {
    return [
      { start: '00:00:00,000', end: '00:00:04,500', text: `${clipName} — مسودة لقطة` },
      { start: '00:00:04,500', end: '00:00:09,000', text: 'أُنشئت كمسودة داخل SIDEQUEST Creator Hub (غير مُراجَعة)' },
    ];
  }
  if (lang.includes('English Captions')) {
    return [
      { start: '00:00:00,000', end: '00:00:04,500', text: `${clipName} — Clip Draft` },
      { start: '00:00:04,500', end: '00:00:09,000', text: 'Drafted in SIDEQUEST Creator Hub (review before publishing)' },
    ];
  }
  return [
    { start: '00:00:00,000', end: '00:00:04,500', text: `${clipName} | مسودة لقطة` },
    { start: '00:00:04,500', end: '00:00:09,000', text: 'SIDEQUEST NETWORK — Clip Draft (review before publishing)' },
  ];
}

export function sanitizeClipCues(
  raw: unknown,
  fallbackLang = 'Arabic & English Subtitles',
  fallbackTitle = 'SIDEQUEST Clip Draft'
): ClipCaptionCue[] {
  if (!Array.isArray(raw)) {
    return defaultCaptionsForLanguage(fallbackLang, fallbackTitle);
  }
  const sanitized: ClipCaptionCue[] = [];
  for (const item of raw.slice(0, 120)) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const start = normalizeSrtTimestamp(String(obj.start ?? ''));
    const end = normalizeSrtTimestamp(String(obj.end ?? ''));
    if (!start || !end) continue;
    const startMs = srtTimestampToMs(start);
    const endMs = srtTimestampToMs(end);
    if (startMs === null || endMs === null || endMs <= startMs) continue;
    const text = String(obj.text ?? '').replace(/[\r\n]+/g, ' ').trim().slice(0, 240);
    if (!text) continue;
    sanitized.push({ start, end, text });
  }
  return sanitized.length > 0 ? sanitized : defaultCaptionsForLanguage(fallbackLang, fallbackTitle);
}

export function formatSrtFromCues(cues: ClipCaptionCue[]): string {
  const safeCues = Array.isArray(cues) ? cues : [];
  let index = 0;
  const blocks: string[] = [];
  for (const cue of safeCues) {
    if (!cue || typeof cue.text !== 'string' || cue.text.trim().length === 0) continue;
    const start = normalizeSrtTimestamp(String(cue.start ?? ''));
    const end = normalizeSrtTimestamp(String(cue.end ?? ''));
    if (!start || !end) continue;
    const startMs = srtTimestampToMs(start);
    const endMs = srtTimestampToMs(end);
    if (startMs === null || endMs === null || endMs <= startMs) continue;
    index += 1;
    const text = cue.text.replace(/\r/g, '').trim();
    blocks.push(`${index}\n${start} --> ${end}\n${text}\n`);
  }
  return blocks.join('\n');
}
