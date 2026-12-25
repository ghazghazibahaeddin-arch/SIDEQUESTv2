export interface ClipCaptionCue {
  start: string;
  end: string;
  text: string;
}

export function normalizeSrtTimestamp(raw: string): string {
  const trimmed = raw.trim().replace('.', ',');
  if (/^\d{2}:\d{2}:\d{2},\d{3}$/.test(trimmed)) return trimmed;
  if (/^\d{2}:\d{2}:\d{2}$/.test(trimmed)) return `${trimmed},000`;
  if (/^\d{2}:\d{2},\d{3}$/.test(trimmed)) return `00:${trimmed}`;
  if (/^\d{2}:\d{2}$/.test(trimmed)) return `00:${trimmed},000`;
  return '00:00:00,000';
}

export function defaultCaptionsForLanguage(lang: string, title?: string): ClipCaptionCue[] {
  const clipName = (title || 'SIDEQUEST Highlight').trim();
  if (lang.includes('Arabic RTL')) {
    return [
      { start: '00:00:00,000', end: '00:00:04,500', text: `${clipName} — لقطة مميزة` },
      { start: '00:00:04,500', end: '00:00:09,000', text: 'تم التحقق عبر شبكة SIDEQUEST NETWORK' },
    ];
  }
  if (lang.includes('English Captions')) {
    return [
      { start: '00:00:00,000', end: '00:00:04,500', text: `${clipName} — Verified Highlight` },
      { start: '00:00:04,500', end: '00:00:09,000', text: 'Recorded with SIDEQUEST Creator Hub' },
    ];
  }
  return [
    { start: '00:00:00,000', end: '00:00:04,500', text: `${clipName} | لحظة مميزة` },
    { start: '00:00:04,500', end: '00:00:09,000', text: 'SIDEQUEST NETWORK — Verified Creator Clip' },
  ];
}

export function sanitizeClipCues(
  raw: unknown,
  fallbackLang = 'Arabic & English Subtitles',
  fallbackTitle = 'SIDEQUEST Highlight'
): ClipCaptionCue[] {
  if (!Array.isArray(raw)) {
    return defaultCaptionsForLanguage(fallbackLang, fallbackTitle);
  }
  const sanitized: ClipCaptionCue[] = [];
  for (const item of raw.slice(0, 120)) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const start = normalizeSrtTimestamp(String(obj.start || '00:00:00,000'));
    const end = normalizeSrtTimestamp(String(obj.end || '00:00:04,500'));
    const text = String(obj.text ?? '').replace(/[\r\n]+/g, ' ').trim().slice(0, 240);
    if (!text) continue;
    sanitized.push({ start, end, text });
  }
  return sanitized.length > 0 ? sanitized : defaultCaptionsForLanguage(fallbackLang, fallbackTitle);
}

export function formatSrtFromCues(cues: ClipCaptionCue[]): string {
  const safeCues = Array.isArray(cues) ? cues : [];
  return safeCues
    .filter((cue) => cue && typeof cue.text === 'string' && cue.text.trim().length > 0)
    .map((cue, index) => {
      const start = normalizeSrtTimestamp(String(cue.start || '00:00:00,000'));
      const end = normalizeSrtTimestamp(String(cue.end || '00:00:04,500'));
      const text = cue.text.replace(/\r/g, '').trim();
      return `${index + 1}\n${start} --> ${end}\n${text}\n`;
    })
    .join('\n');
}
