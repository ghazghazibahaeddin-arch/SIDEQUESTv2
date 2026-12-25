import type { NavSection } from '../types/platform';

export type ActivityCategory =
  | 'all'
  | 'issues'
  | 'releases'
  | 'social'
  | 'servers'
  | 'campaigns';

export interface ActivityFeedItem {
  id: string;
  category: Exclude<ActivityCategory, 'all'>;
  eventType: string;
  title: string;
  summary: string;
  actorLabel: string;
  entityType: string;
  entityId: string;
  tabTarget: NavSection;
  href?: string;
  statusBadge?: string;
  createdAt: string;
}

export function normalizeActivityItems(
  items: ActivityFeedItem[],
  options?: {
    category?: ActivityCategory;
    query?: string;
    limit?: number;
  }
): {
  items: ActivityFeedItem[];
  counts: Record<ActivityCategory, number>;
} {
  const dedupedMap = new Map<string, ActivityFeedItem>();
  for (const item of items) {
    if (!dedupedMap.has(item.id)) {
      dedupedMap.set(item.id, item);
    }
  }

  const sorted = Array.from(dedupedMap.values()).sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );

  const counts: Record<ActivityCategory, number> = {
    all: sorted.length,
    issues: 0,
    releases: 0,
    social: 0,
    servers: 0,
    campaigns: 0,
  };

  for (const item of sorted) {
    counts[item.category] = (counts[item.category] || 0) + 1;
  }

  const category = options?.category || 'all';
  const q = (options?.query || '').trim().toLowerCase();
  const limit = Math.min(80, Math.max(1, options?.limit || 30));

  const filtered = sorted.filter((item) => {
    if (category !== 'all' && item.category !== category) return false;
    if (q) {
      const hay = `${item.title} ${item.summary} ${item.actorLabel} ${item.entityType} ${item.statusBadge || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  return {
    items: filtered.slice(0, limit),
    counts,
  };
}

export function formatRelativeTimestamp(isoDate: string, referenceNowMs: number): string {
  const ts = new Date(isoDate).getTime();
  if (!Number.isFinite(ts)) return isoDate;
  const diffSec = Math.max(0, Math.floor((referenceNowMs - ts) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 30) return `${diffDay}d ago`;
  return new Date(ts).toLocaleDateString();
}
