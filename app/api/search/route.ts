import { NextRequest, NextResponse } from 'next/server';
import { classifyDatabaseSetupError, db, isDatabaseConfigured } from '@/src/db/index.ts';
import {
  servers,
  resources,
  issues,
  communities,
  posts,
  users,
  assetProjects,
  communityEvents,
  campaigns,
} from '@/src/db/schema.ts';
import {
  buildSearchFacets,
  computeSearchRelevance,
  matchesOptionalFilters,
  type SearchCategory,
  type SearchResultItem,
  type SearchSort,
} from '@/src/lib/search.ts';
import { isPublicActiveCampaign } from '@/src/lib/resource-access-scope.ts';
import { checkEndpointRateLimit, extractClientIp } from '@/src/lib/rate-limit.ts';
import { parseJsonBodyResult } from '@/src/lib/validation.ts';
import { and, desc, eq, gte, ilike, lte, or } from 'drizzle-orm';

export const dynamic = 'force-dynamic';

const MAX_SEARCH_QUERY_LENGTH = 120;
const MAX_SEARCH_POST_BYTES = 16 * 1024;
const PUBLIC_SEARCH_CACHE_HEADERS = {
  'Cache-Control': 'public, max-age=15, stale-while-revalidate=30',
  Vary: 'Accept-Encoding',
};

async function executeSearch(params: {
  query: string;
  category: SearchCategory;
  framework: string;
  language: string;
  status: string;
  sort: SearchSort;
  limit: number;
  includeBrowseWhenEmpty: boolean;
}) {
  const q = params.query.trim();
  const escaped = q.replace(/[%_\\]/g, '\\$&');
  const pattern = `%${escaped}%`;
  const hasQuery = q.length > 0;
  const rowCap = hasQuery ? 120 : 80;

  if (!hasQuery && !params.includeBrowseWhenEmpty) {
    const [topServers, topResources] = await Promise.all([
      db
        .select({ framework: servers.framework, language: servers.language })
        .from(servers)
        .where(eq(servers.publicStatusEnabled, true))
        .orderBy(desc(servers.createdAt))
        .limit(12),
      db
        .select({ name: resources.name })
        .from(resources)
        .where(eq(resources.visibility, 'public'))
        .orderBy(desc(resources.updatedAt))
        .limit(6),
    ]);
    const trendingTags = Array.from(
      new Set([
        ...topServers.map((s) => s.framework),
        ...topResources.slice(0, 4).map((r) => r.name),
        ...topServers.map((s) => s.language),
        'MLO',
        'NUI',
      ])
    )
      .filter(Boolean)
      .slice(0, 8);

    return {
      query: '',
      filters: {
        type: params.category,
        framework: params.framework,
        language: params.language,
        status: params.status,
        sort: params.sort,
      },
      totalCount: 0,
      facets: [],
      trendingTags,
      results: [] as SearchResultItem[],
    };
  }

  const [
    allServers,
    allResources,
    allIssues,
    allCommunities,
    allPosts,
    allUsers,
    allAssets,
    allEvents,
    allCampaigns,
  ] = await Promise.all([
    db
      .select()
      .from(servers)
      .where(
        hasQuery
          ? and(
              eq(servers.publicStatusEnabled, true),
              or(
                ilike(servers.name, pattern),
                ilike(servers.slug, pattern),
                ilike(servers.framework, pattern),
                ilike(servers.description, pattern),
                ilike(servers.region, pattern),
                ilike(servers.language, pattern)
              )
            )
          : eq(servers.publicStatusEnabled, true)
      )
      .orderBy(desc(servers.createdAt))
      .limit(rowCap),
    db
      .select()
      .from(resources)
      .where(
        hasQuery
          ? and(
              eq(resources.visibility, 'public'),
              or(
                ilike(resources.name, pattern),
                ilike(resources.slug, pattern),
                ilike(resources.description, pattern),
                ilike(resources.category, pattern)
              )
            )
          : eq(resources.visibility, 'public')
      )
      .orderBy(desc(resources.updatedAt))
      .limit(rowCap),
    db
      .select()
      .from(issues)
      .where(
        hasQuery
          ? and(
              eq(issues.isPublic, true),
              or(
                ilike(issues.referenceCode, pattern),
                ilike(issues.title, pattern),
                ilike(issues.resourceName, pattern),
                ilike(issues.description, pattern),
                ilike(issues.category, pattern),
                ilike(issues.errorSignature, pattern)
              )
            )
          : eq(issues.isPublic, true)
      )
      .orderBy(desc(issues.createdAt))
      .limit(rowCap),
    db
      .select()
      .from(communities)
      .where(
        hasQuery
          ? and(
              eq(communities.visibility, 'public'),
              or(
                ilike(communities.name, pattern),
                ilike(communities.slug, pattern),
                ilike(communities.description, pattern),
                ilike(communities.category, pattern),
                ilike(communities.language, pattern)
              )
            )
          : eq(communities.visibility, 'public')
      )
      .orderBy(desc(communities.memberCount))
      .limit(rowCap),
    db
      .select()
      .from(posts)
      .where(
        hasQuery
          ? and(
              eq(posts.visibility, 'public'),
              or(
                ilike(posts.title, pattern),
                ilike(posts.content, pattern),
                ilike(posts.postType, pattern),
                ilike(posts.linkedEntityLabel, pattern)
              )
            )
          : eq(posts.visibility, 'public')
      )
      .orderBy(desc(posts.createdAt))
      .limit(rowCap),
    db
      .select({
        id: users.id,
        displayName: users.displayName,
        handle: users.handle,
        bio: users.bio,
        roles: users.roles,
        skills: users.skills,
        frameworks: users.frameworks,
        languages: users.languages,
        playerPassPublic: users.playerPassPublic,
        playerPassSlug: users.playerPassSlug,
        createdAt: users.createdAt,
      })
      .from(users)
      .where(
        hasQuery
          ? or(
              ilike(users.displayName, pattern),
              ilike(users.handle, pattern),
              ilike(users.bio, pattern)
            )
          : undefined
      )
      .orderBy(desc(users.createdAt))
      .limit(rowCap),
    db
      .select()
      .from(assetProjects)
      .where(
        hasQuery
          ? and(
              eq(assetProjects.visibility, 'public'),
              or(eq(assetProjects.reviewStatus, 'published'), eq(assetProjects.status, 'published')),
              or(
                ilike(assetProjects.name, pattern),
                ilike(assetProjects.assetType, pattern),
                ilike(assetProjects.description, pattern),
                ilike(assetProjects.license, pattern)
              )
            )
          : and(
              eq(assetProjects.visibility, 'public'),
              or(eq(assetProjects.reviewStatus, 'published'), eq(assetProjects.status, 'published'))
            )
      )
      .orderBy(desc(assetProjects.createdAt))
      .limit(rowCap),
    db
      .select()
      .from(communityEvents)
      .where(
        hasQuery
          ? or(
              ilike(communityEvents.title, pattern),
              ilike(communityEvents.eventType, pattern),
              ilike(communityEvents.description, pattern)
            )
          : undefined
      )
      .orderBy(desc(communityEvents.startsAt))
      .limit(rowCap),
    db
      .select()
      .from(campaigns)
      .where(
        hasQuery
          ? and(
              eq(campaigns.status, 'active'),
              lte(campaigns.startDate, new Date()),
              gte(campaigns.endDate, new Date()),
              or(
                ilike(campaigns.title, pattern),
                ilike(campaigns.slug, pattern),
                ilike(campaigns.description, pattern)
              )
            )
          : and(
              eq(campaigns.status, 'active'),
              lte(campaigns.startDate, new Date()),
              gte(campaigns.endDate, new Date())
            )
      )
      .orderBy(desc(campaigns.createdAt))
      .limit(rowCap),
  ]);

  const publicCommRows = await db
    .select({ id: communities.id })
    .from(communities)
    .where(eq(communities.visibility, 'public'));
  const publicCommunityIds = new Set(publicCommRows.map((c) => c.id));
  const publicServers = allServers;

  const trendingTags = Array.from(
    new Set([
      ...publicServers.map((s) => s.framework),
      ...allResources.slice(0, 4).map((r) => r.name),
      ...publicServers.map((s) => s.language),
      'MLO',
      'NUI',
    ])
  )
    .filter(Boolean)
    .slice(0, 8);

  if (!q && !params.includeBrowseWhenEmpty) {
    return {
      query: '',
      filters: {
        type: params.category,
        framework: params.framework,
        language: params.language,
        status: params.status,
        sort: params.sort,
      },
      totalCount: 0,
      facets: [],
      trendingTags,
      results: [] as SearchResultItem[],
    };
  }

  const allMatches: SearchResultItem[] = [];

  for (const s of publicServers) {
    if (
      !matchesOptionalFilters(
        {
          framework: s.framework,
          language: s.language,
          status: s.availability,
          extraText: `${s.region} ${s.description || ''}`,
        },
        params
      )
    ) {
      continue;
    }
    const rel = computeSearchRelevance(
      q,
      [s.name, s.slug, s.framework],
      [s.description, s.language, s.region, s.cfxCode]
    );
    if (rel.score > 0) {
      allMatches.push({
        entityType: 'Server',
        categoryKey: 'servers',
        id: s.id,
        title: s.name,
        subtitle: `${s.framework} · ${s.language} · ${s.region} · ${s.availability}`,
        relevanceScore: rel.score,
        signals: rel.matchedSignals,
        tabTarget: 'servers',
        framework: s.framework,
        language: s.language,
        status: s.availability,
        href: `/status/${s.slug}`,
        createdAt: s.createdAt.toISOString(),
      });
    }
  }

  for (const r of allResources) {
    const fwJoined = r.frameworkCompatibility.join(' / ');
    if (
      !matchesOptionalFilters(
        {
          framework: fwJoined,
          status: r.releaseChannel,
          extraText: r.description || '',
        },
        params
      )
    ) {
      continue;
    }
    const rel = computeSearchRelevance(
      q,
      [r.name, r.slug],
      [r.description, fwJoined, r.dependencies.join(' ')]
    );
    if (rel.score > 0) {
      allMatches.push({
        entityType: 'Resource',
        categoryKey: 'resources',
        id: r.id,
        title: `${r.name} v${r.currentVersion}`,
        subtitle: `${fwJoined || 'FiveM'} · ${r.releaseChannel}`,
        relevanceScore: rel.score,
        signals: rel.matchedSignals,
        tabTarget: 'developers',
        framework: fwJoined,
        status: r.releaseChannel,
        href: `/embed/resource/${r.slug}`,
        createdAt: r.updatedAt.toISOString(),
      });
    }
  }

  for (const i of allIssues.filter((x) => x.isPublic)) {
    if (
      !matchesOptionalFilters(
        {
          framework: i.framework || '',
          status: i.status,
          extraText: `${i.category} ${i.resourceName || ''}`,
        },
        params
      )
    ) {
      continue;
    }
    const rel = computeSearchRelevance(
      q,
      [i.referenceCode, i.title, i.resourceName],
      [i.description, i.category, i.framework, i.errorSignature]
    );
    if (rel.score > 0) {
      allMatches.push({
        entityType: 'FIXLOOP Issue',
        categoryKey: 'issues',
        id: i.id,
        title: `${i.referenceCode} — ${i.title}`,
        subtitle: `${i.status} · ${i.category}${i.framework ? ` · ${i.framework}` : ''}`,
        relevanceScore: rel.score,
        signals: rel.matchedSignals,
        tabTarget: 'fixloop',
        framework: i.framework || undefined,
        status: i.status,
        createdAt: i.createdAt.toISOString(),
      });
    }
  }

  for (const c of allCommunities) {
    if (c.visibility !== 'public') continue;
    if (
      !matchesOptionalFilters(
        {
          language: c.language,
          status: c.visibility,
          extraText: `${c.category} ${c.description || ''}`,
        },
        params
      )
    ) {
      continue;
    }
    const rel = computeSearchRelevance(
      q,
      [c.name, c.slug, c.category],
      [c.description, c.language]
    );
    if (rel.score > 0) {
      allMatches.push({
        entityType: 'Community',
        categoryKey: 'communities',
        id: c.id,
        title: c.name,
        subtitle: `${c.category} · ${c.language} · ${c.memberCount} members`,
        relevanceScore: rel.score,
        signals: rel.matchedSignals,
        tabTarget: 'communities',
        language: c.language,
        status: c.visibility,
        createdAt: c.createdAt.toISOString(),
      });
    }
  }

  for (const u of allUsers) {
    if (
      !matchesOptionalFilters(
        {
          framework: u.frameworks.join(' '),
          language: u.languages.join(' '),
          extraText: `${u.roles.join(' ')} ${u.skills.join(' ')}`,
        },
        params
      )
    ) {
      continue;
    }
    const rel = computeSearchRelevance(
      q,
      [u.displayName, u.handle],
      [u.bio, u.roles.join(' '), u.skills.join(' '), u.frameworks.join(' '), u.languages.join(' ')]
    );
    if (rel.score > 0) {
      allMatches.push({
        entityType: 'Member',
        categoryKey: 'people',
        id: u.id,
        title: `${u.displayName} (@${u.handle})`,
        subtitle: u.roles.slice(0, 3).join(' · '),
        relevanceScore: rel.score,
        signals: rel.matchedSignals,
        tabTarget: 'discover',
        framework: u.frameworks.join(', ') || undefined,
        language: u.languages.join(', ') || undefined,
        href: u.playerPassPublic ? `/pass/${u.playerPassSlug}` : undefined,
        createdAt: u.createdAt.toISOString(),
      });
    }
  }

  for (const p of allPosts.filter((x) => x.visibility === 'public')) {
    if (
      !matchesOptionalFilters(
        {
          extraText: `${p.postType} ${p.hashtags.join(' ')} ${p.content}`,
        },
        params
      )
    ) {
      continue;
    }
    const rel = computeSearchRelevance(
      q,
      [p.title, p.hashtags.join(' ')],
      [p.content, p.postType, p.linkedEntityLabel]
    );
    if (rel.score > 0) {
      allMatches.push({
        entityType: 'Post',
        categoryKey: 'posts',
        id: p.id,
        title: p.title || p.content.slice(0, 68),
        subtitle: `${p.postType.replace(/_/g, ' ')} · ${p.reactionCount} reactions`,
        relevanceScore: rel.score,
        signals: rel.matchedSignals,
        tabTarget: 'social',
        createdAt: p.createdAt.toISOString(),
      });
    }
  }

  for (const a of allAssets.filter(
    (asset) =>
      asset.visibility === 'public' &&
      (asset.reviewStatus === 'published' || asset.status === 'published')
  )) {
    const fwText = Array.isArray(a.compatibility?.fivemFrameworks)
      ? a.compatibility.fivemFrameworks.join(' ')
      : '';
    if (
      !matchesOptionalFilters(
        {
          status: a.reviewStatus || a.status,
          framework: fwText,
          extraText: `${a.assetType} ${a.license || ''} ${a.softwareUsed || ''}`,
        },
        params
      )
    ) {
      continue;
    }
    const rel = computeSearchRelevance(
      q,
      [a.name, a.assetType],
      [a.description, a.license, fwText, a.softwareUsed, a.textureInfo, a.lodInfo]
    );
    if (rel.score > 0) {
      allMatches.push({
        entityType: '3D / MLO Asset',
        categoryKey: 'assets',
        id: a.id,
        title: a.name,
        subtitle: `${a.assetType} · v${a.currentVersion} · ${a.license || 'Free'} · ${a.downloadCount || 0} downloads`,
        relevanceScore: rel.score,
        signals: rel.matchedSignals,
        tabTarget: 'discover',
        framework: fwText || undefined,
        status: a.reviewStatus || a.status,
        createdAt: a.createdAt.toISOString(),
      });
    }
  }

  for (const e of allEvents.filter((ev) => ev.communityId === null || publicCommunityIds.has(ev.communityId))) {
    if (
      !matchesOptionalFilters(
        {
          extraText: `${e.eventType} ${e.description || ''}`,
        },
        params
      )
    ) {
      continue;
    }
    const rel = computeSearchRelevance(
      q,
      [e.title, e.eventType],
      [e.description]
    );
    if (rel.score > 0) {
      allMatches.push({
        entityType: 'Event',
        categoryKey: 'events',
        id: e.id,
        title: e.title,
        subtitle: `${e.eventType} · ${e.attendeeCount} registered`,
        relevanceScore: rel.score,
        signals: rel.matchedSignals,
        tabTarget: 'communities',
        createdAt: e.createdAt.toISOString(),
      });
    }
  }

  for (const camp of allCampaigns.filter((c) => isPublicActiveCampaign(c))) {
    if (
      !matchesOptionalFilters(
        {
          status: camp.status,
          extraText: `${camp.description} ${camp.rules || ''}`,
        },
        params
      )
    ) {
      continue;
    }
    const rel = computeSearchRelevance(
      q,
      [camp.title, camp.slug],
      [camp.description, camp.rules, camp.participationRequirements]
    );
    if (rel.score > 0) {
      allMatches.push({
        entityType: 'Campaign',
        categoryKey: 'campaigns',
        id: camp.id,
        title: camp.title,
        subtitle: `${camp.status} · ${camp.visitCount} visits · ${camp.shareCount} shares`,
        relevanceScore: rel.score,
        signals: rel.matchedSignals,
        tabTarget: 'creators',
        status: camp.status,
        href: `/campaigns/${camp.slug}`,
        createdAt: camp.createdAt.toISOString(),
      });
    }
  }

  // Facets computed across all category matches before category slicing
  const facets = buildSearchFacets(allMatches);

  const filteredByType =
    params.category === 'all'
      ? allMatches
      : allMatches.filter((m) => m.categoryKey === params.category);

  filteredByType.sort((a, b) => {
    if (params.sort === 'recent') {
      return (
        new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime() ||
        b.relevanceScore - a.relevanceScore
      );
    }
    return (
      b.relevanceScore - a.relevanceScore ||
      new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime()
    );
  });

  return {
    query: q,
    filters: {
      category: params.category,
      type: params.category,
      framework: params.framework,
      language: params.language,
      status: params.status,
      sort: params.sort,
    },
    totalCount: filteredByType.length,
    facets,
    trendingTags,
    results: filteredByType.slice(0, params.limit),
  };
}

const SEARCH_CATEGORY_ALIASES: Record<string, SearchCategory> = {
  all: 'all',
  server: 'servers',
  servers: 'servers',
  resource: 'resources',
  resources: 'resources',
  issue: 'issues',
  issues: 'issues',
  community: 'communities',
  communities: 'communities',
  people: 'people',
  person: 'people',
  developer: 'people',
  developers: 'people',
  creator: 'people',
  creators: 'people',
  post: 'posts',
  posts: 'posts',
  asset: 'assets',
  assets: 'assets',
  event: 'events',
  events: 'events',
  campaign: 'campaigns',
  campaigns: 'campaigns',
};

function normalizeSearchCategory(raw: string | null | undefined): SearchCategory {
  const clean = (raw || 'all').trim().toLowerCase();
  return SEARCH_CATEGORY_ALIASES[clean] ?? 'all';
}

export async function GET(req: NextRequest) {
  const ip = extractClientIp(req);
  const rl = await checkEndpointRateLimit({
    operation: 'public_search',
    ip,
    maxRequests: 60,
    windowMs: 60_000,
    sensitivity: 'standard',
  });
  if (!rl.allowed) {
    return NextResponse.json(
      { error: 'Too many search requests. Please try again shortly.' },
      {
        status: 429,
        headers: {
          'Retry-After': String(rl.retryAfterSeconds),
          'Cache-Control': 'no-store',
        },
      }
    );
  }

  const sp = req.nextUrl.searchParams;
  const rawQuery = sp.get('q') || '';
  if (rawQuery.length > MAX_SEARCH_QUERY_LENGTH) {
    return NextResponse.json(
      { error: `Search query must be ${MAX_SEARCH_QUERY_LENGTH} characters or fewer.` },
      { status: 400, headers: { 'Cache-Control': 'no-store' } }
    );
  }
  const query = rawQuery.trim();
  const emptyFacets = { categories: {}, frameworks: [], languages: [], statuses: [] };

  if (!isDatabaseConfigured()) {
    return NextResponse.json(
      {
        results: [],
        facets: emptyFacets,
        trendingTags: ['Qbox', 'QBCore', 'ESX'],
        total: 0,
        query,
        setupRequired: true,
      },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  }

  try {
    const category = normalizeSearchCategory(sp.get('category') || sp.get('type'));
    const framework = (sp.get('framework') || 'all').slice(0, 64);
    const language = (sp.get('language') || 'all').slice(0, 32);
    const status = (sp.get('status') || 'all').slice(0, 32);
    const sort = (sp.get('sort') === 'recent' ? 'recent' : 'relevance') as SearchSort;
    const rawLimit = Number(sp.get('limit') || 40);
    const limit = Math.min(100, Math.max(1, Number.isFinite(rawLimit) ? Math.trunc(rawLimit) : 40));
    const includeBrowseWhenEmpty =
      sp.get('browse') === 'true' ||
      sp.get('facets') === 'true' ||
      category !== 'all' ||
      framework !== 'all' ||
      language !== 'all' ||
      status !== 'all';

    const payload = await executeSearch({
      query,
      category,
      framework,
      language,
      status,
      sort,
      limit,
      includeBrowseWhenEmpty,
    });

    return NextResponse.json(payload, { headers: PUBLIC_SEARCH_CACHE_HEADERS });
  } catch (err) {
    if (classifyDatabaseSetupError(err)) {
      return NextResponse.json(
        {
          results: [],
          facets: emptyFacets,
          trendingTags: ['Qbox', 'QBCore', 'ESX'],
          total: 0,
          query,
          setupRequired: true,
        },
        { headers: { 'Cache-Control': 'no-store' } }
      );
    }
    console.error('Search GET error:', err);
    return NextResponse.json(
      { error: 'Search failed' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}

export async function POST(req: NextRequest) {
  const ip = extractClientIp(req);
  const rl = await checkEndpointRateLimit({
    operation: 'public_search_post',
    ip,
    maxRequests: 45,
    windowMs: 60_000,
    sensitivity: 'standard',
  });
  if (!rl.allowed) {
    return NextResponse.json(
      { error: 'Too many search requests. Please try again shortly.' },
      {
        status: 429,
        headers: {
          'Retry-After': String(rl.retryAfterSeconds),
          'Cache-Control': 'no-store',
        },
      }
    );
  }

  const parsed = await parseJsonBodyResult<Record<string, unknown>>(req, {
    maxBytes: MAX_SEARCH_POST_BYTES,
  });
  if (!parsed.ok) {
    return NextResponse.json(
      { error: parsed.error },
      { status: parsed.status, headers: { 'Cache-Control': 'no-store' } }
    );
  }
  const body = parsed.data;
  const rawQuery = typeof body.query === 'string' ? body.query : typeof body.q === 'string' ? body.q : '';
  if (rawQuery.length > MAX_SEARCH_QUERY_LENGTH) {
    return NextResponse.json(
      { error: `Search query must be ${MAX_SEARCH_QUERY_LENGTH} characters or fewer.` },
      { status: 400, headers: { 'Cache-Control': 'no-store' } }
    );
  }
  const query = rawQuery.trim();
  const emptyFacets = { categories: {}, frameworks: [], languages: [], statuses: [] };

  if (!isDatabaseConfigured()) {
    return NextResponse.json(
      {
        results: [],
        facets: emptyFacets,
        trendingTags: ['Qbox', 'QBCore', 'ESX'],
        total: 0,
        query,
        setupRequired: true,
      },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  }

  try {
    const rawLimit = Number(body.limit || 40);
    const limit = Math.min(100, Math.max(1, Number.isFinite(rawLimit) ? Math.trunc(rawLimit) : 40));
    const payload = await executeSearch({
      query,
      category: normalizeSearchCategory(
        typeof body.category === 'string'
          ? body.category
          : typeof body.type === 'string'
          ? body.type
          : undefined
      ),
      framework: typeof body.framework === 'string' ? body.framework.slice(0, 64) : 'all',
      language: typeof body.language === 'string' ? body.language.slice(0, 32) : 'all',
      status: typeof body.status === 'string' ? body.status.slice(0, 32) : 'all',
      sort: body.sort === 'recent' ? 'recent' : 'relevance',
      limit,
      includeBrowseWhenEmpty: Boolean(body.browse ?? true),
    });
    return NextResponse.json(payload, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    if (classifyDatabaseSetupError(err)) {
      return NextResponse.json(
        {
          results: [],
          facets: emptyFacets,
          trendingTags: ['Qbox', 'QBCore', 'ESX'],
          total: 0,
          query,
          setupRequired: true,
        },
        { headers: { 'Cache-Control': 'no-store' } }
      );
    }
    console.error('Search POST error:', err);
    return NextResponse.json(
      { error: 'Structured search failed' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}
