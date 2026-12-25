import type {
  CampaignItem,
  CampaignSubmissionItem,
  ServerItem,
} from '../types/platform';

export interface DistributionSlice {
  label: string;
  value: number;
  color: string;
}

export interface TimelineBucket {
  key: string;
  label: string;
  issues: number;
  verifications: number;
  releasesAndPosts: number;
}

export interface GroupedBarRow {
  label: string;
  sublabel?: string;
  values: {
    key: string;
    label: string;
    value: number;
    color: string;
    unit?: string;
  }[];
}

const PALETTE = [
  '#2563EB', // blue-600
  '#10B981', // emerald-500
  '#F59E0B', // amber-500
  '#8B5CF6', // violet-500
  '#06B6D4', // cyan-500
  '#EF4444', // red-500
];

export function buildIssueStatusDistribution(issues: { status: string }[]): DistributionSlice[] {
  const groups: { label: string; statuses: string[]; color: string }[] = [
    { label: 'New & Triage', statuses: ['New', 'Needs Triage', 'Awaiting Player Information'], color: '#F59E0B' },
    { label: 'Investigating & Dev', statuses: ['Investigating', 'Assigned to Developer', 'Fix in Progress'], color: '#2563EB' },
    { label: 'Fix Released / Awaiting Verify', statuses: ['Fix Released', 'Awaiting Verification'], color: '#06B6D4' },
    { label: 'Resolved', statuses: ['Resolved'], color: '#10B981' },
    { label: 'Reopened / Closed Other', statuses: ['Reopened', 'Duplicate', "Won't Fix"], color: '#EF4444' },
  ];

  return groups
    .map((g) => ({
      label: g.label,
      value: issues.filter((i) => g.statuses.includes(i.status)).length,
      color: g.color,
    }))
    .filter((s) => s.value > 0);
}

export function buildIssuePriorityDistribution(issues: { priority: string }[]): DistributionSlice[] {
  const order = [
    { key: 'critical', label: 'Critical', color: '#DC2626' },
    { key: 'high', label: 'High', color: '#F59E0B' },
    { key: 'medium', label: 'Medium', color: '#2563EB' },
    { key: 'low', label: 'Low', color: '#10B981' },
  ];
  return order
    .map((o) => ({
      label: o.label,
      value: issues.filter((i) => i.priority.toLowerCase() === o.key).length,
      color: o.color,
    }))
    .filter((s) => s.value > 0);
}

export function buildCategoryBarRows(
  entries: [string, number][],
  seriesLabel: string,
  color = '#2563EB'
): GroupedBarRow[] {
  return entries.slice(0, 7).map(([label, value], idx) => ({
    label,
    values: [
      {
        key: seriesLabel,
        label: seriesLabel,
        value,
        color: color === 'palette' ? PALETTE[idx % PALETTE.length] : color,
      },
    ],
  }));
}

export function buildTimelineBuckets(params: {
  issues: { createdAt: string }[];
  verifications: { createdAt: string }[];
  releases: { createdAt: string }[];
  posts: { createdAt: string }[];
}): TimelineBucket[] {
  const map = new Map<string, TimelineBucket>();

  const touch = (iso: string) => {
    const dt = new Date(iso);
    if (Number.isNaN(dt.getTime())) return null;
    const key = dt.toISOString().slice(0, 10);
    if (!map.has(key)) {
      const label = dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
      map.set(key, { key, label, issues: 0, verifications: 0, releasesAndPosts: 0 });
    }
    return map.get(key)!;
  };

  for (const i of params.issues) {
    const b = touch(i.createdAt);
    if (b) b.issues += 1;
  }
  for (const v of params.verifications) {
    const b = touch(v.createdAt);
    if (b) b.verifications += 1;
  }
  for (const r of params.releases) {
    const b = touch(r.createdAt);
    if (b) b.releasesAndPosts += 1;
  }
  for (const p of params.posts) {
    const b = touch(p.createdAt);
    if (b) b.releasesAndPosts += 1;
  }

  return Array.from(map.values())
    .sort((a, b) => a.key.localeCompare(b.key))
    .slice(-10);
}

export function buildServerResourceComparisonRows(servers: ServerItem[]): GroupedBarRow[] {
  return servers.slice(0, 6).map((srv) => ({
    label: srv.name,
    sublabel: `${srv.framework} · ${srv.networkLatencyMs}ms`,
    values: [
      { key: 'cpu', label: 'CPU %', value: srv.cpuUsage, color: '#2563EB', unit: '%' },
      { key: 'mem', label: 'Memory %', value: srv.memoryUsage, color: '#06B6D4', unit: '%' },
      { key: 'disk', label: 'Disk %', value: srv.diskUsage, color: '#F59E0B', unit: '%' },
    ],
  }));
}

export function buildCampaignComparisonRows(
  campaigns: CampaignItem[],
  submissions: CampaignSubmissionItem[]
): GroupedBarRow[] {
  return campaigns.slice(0, 6).map((camp) => {
    const subs = submissions.filter((s) => s.campaignId === camp.id);
    const verified = subs.filter((s) => s.status === 'verified').length;
    return {
      label: camp.title,
      sublabel: camp.status,
      values: [
        { key: 'visits', label: 'Visits', value: camp.visitCount, color: '#2563EB' },
        { key: 'shares', label: 'Shares', value: camp.shareCount, color: '#8B5CF6' },
        { key: 'entries', label: 'Entries', value: subs.length, color: '#F59E0B' },
        { key: 'verified', label: 'Verified', value: verified, color: '#10B981' },
      ],
    };
  });
}

export function buildDeveloperResourceVelocityRows(params: {
  resources: { id: number; name: string; currentVersion: string }[];
  releases: { resourceId: number }[];
  compatibilityTests: { resourceId: number; status: string }[];
  issues: { resourceId: number | null; resourceName: string | null; status: string }[];
}): GroupedBarRow[] {
  return params.resources.slice(0, 6).map((res) => {
    const relCount = params.releases.filter((r) => r.resourceId === res.id).length;
    const passedCompat = params.compatibilityTests.filter(
      (t) => t.resourceId === res.id && t.status === 'Tested and Passed'
    ).length;
    const openIssues = params.issues.filter(
      (i) =>
        !['Resolved', "Won't Fix", 'Duplicate'].includes(i.status) &&
        (i.resourceId === res.id || (i.resourceName && i.resourceName.toLowerCase() === res.name.toLowerCase()))
    ).length;

    return {
      label: res.name,
      sublabel: `v${res.currentVersion}`,
      values: [
        { key: 'releases', label: 'Releases', value: relCount, color: '#2563EB' },
        { key: 'compat', label: 'Compat Passed', value: passedCompat, color: '#10B981' },
        { key: 'issues', label: 'Open Issues', value: openIssues, color: '#F59E0B' },
      ],
    };
  });
}
