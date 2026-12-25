import type { NavSection } from '../types/platform';

export type SearchCategory =
  | 'all'
  | 'servers'
  | 'resources'
  | 'issues'
  | 'communities'
  | 'people'
  | 'posts'
  | 'assets'
  | 'events'
  | 'campaigns';

export type SearchSort = 'relevance' | 'recent';

export interface SearchResultItem {
  entityType: string;
  categoryKey: Exclude<SearchCategory, 'all'>;
  id: number | string;
  title: string;
  subtitle: string;
  relevanceScore: number;
  signals: string[];
  tabTarget: NavSection;
  framework?: string;
  language?: string;
  status?: string;
  href?: string;
  createdAt?: string;
}

export interface SearchFacetCount {
  key: Exclude<SearchCategory, 'all'>;
  label: string;
  count: number;
}

const CATEGORY_LABELS: Record<Exclude<SearchCategory, 'all'>, string> = {
  servers: 'Servers',
  resources: 'Resources',
  issues: 'FIXLOOP Issues',
  communities: 'Communities',
  people: 'Developers & Creators',
  posts: 'Posts',
  assets: '3D / MLO Assets',
  events: 'Events',
  campaigns: 'Campaigns',
};

export function computeSearchRelevance(
  query: string,
  primaryFields: (string | null | undefined)[],
  secondaryFields: (string | null | undefined)[] = []
): { score: number; matchedSignals: string[] } {
  const cleanQuery = query.trim().toLowerCase();
  if (!cleanQuery) {
    return { score: 50, matchedSignals: ['Browse mode'] };
  }

  const terms = cleanQuery.split(/\s+/).filter((t) => t.length >= 2);
  if (terms.length === 0) {
    const singleTerm = cleanQuery;
    const combined = [...primaryFields, ...secondaryFields].filter(Boolean).join(' ').toLowerCase();
    if (combined.includes(singleTerm)) {
      return { score: 45, matchedSignals: [`Matches "${singleTerm}"`] };
    }
    return { score: 0, matchedSignals: [] };
  }

  const primaryText = primaryFields.filter(Boolean).join(' ').toLowerCase();
  const secondaryText = secondaryFields.filter(Boolean).join(' ').toLowerCase();
  const combined = `${primaryText} ${secondaryText}`.trim();

  let score = 0;
  const matchedSignals: string[] = [];

  if (primaryText.includes(cleanQuery)) {
    score += 45;
    matchedSignals.push('Exact title/identifier match');
  } else if (combined.includes(cleanQuery)) {
    score += 25;
    matchedSignals.push('Exact phrase match');
  }

  let matchedTermCount = 0;
  for (const term of terms) {
    if (primaryText.includes(term)) {
      score += 24;
      matchedTermCount++;
      matchedSignals.push(`Primary match "${term}"`);
    } else if (secondaryText.includes(term)) {
      score += 14;
      matchedTermCount++;
      matchedSignals.push(`Matches "${term}"`);
    }
  }

  if (matchedTermCount === 0) {
    return { score: 0, matchedSignals: [] };
  }

  if (matchedTermCount === terms.length && terms.length > 1) {
    score += 15;
    matchedSignals.push('All search terms present');
  }

  return {
    score: Math.min(100, score),
    matchedSignals: Array.from(new Set(matchedSignals)).slice(0, 4),
  };
}

export function buildSearchFacets(items: SearchResultItem[]): SearchFacetCount[] {
  const counts = new Map<Exclude<SearchCategory, 'all'>, number>();
  for (const item of items) {
    counts.set(item.categoryKey, (counts.get(item.categoryKey) || 0) + 1);
  }
  return (Object.keys(CATEGORY_LABELS) as Exclude<SearchCategory, 'all'>[])
    .map((key) => ({
      key,
      label: CATEGORY_LABELS[key],
      count: counts.get(key) || 0,
    }))
    .filter((f) => f.count > 0);
}

export function matchesOptionalFilters(
  item: {
    framework?: string;
    language?: string;
    status?: string;
    extraText?: string;
  },
  filters: {
    framework?: string;
    language?: string;
    status?: string;
  }
): boolean {
  if (filters.framework && filters.framework !== 'all') {
    const fwNeedle = filters.framework.toLowerCase();
    const hay = `${item.framework || ''} ${item.extraText || ''}`.toLowerCase();
    if (!hay.includes(fwNeedle)) return false;
  }
  if (filters.language && filters.language !== 'all') {
    const langNeedle = filters.language.toLowerCase();
    const hay = `${item.language || ''} ${item.extraText || ''}`.toLowerCase();
    if (!hay.includes(langNeedle)) return false;
  }
  if (filters.status && filters.status !== 'all') {
    const statusNeedle = filters.status.toLowerCase();
    const hay = `${item.status || ''}`.toLowerCase();
    if (!hay.includes(statusNeedle)) return false;
  }
  return true;
}
