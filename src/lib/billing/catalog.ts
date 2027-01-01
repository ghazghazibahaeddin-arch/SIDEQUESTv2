export type PlanId =
  | 'free'
  | 'player_plus'
  | 'creator'
  | 'community'
  | 'developer'
  | 'server'
  | 'business';

export type BillingWorkspaceScope = 'personal' | 'server' | 'organization' | 'community';

export type QuotaMetric =
  | 'servers'
  | 'resources'
  | 'releases'
  | 'downloads'
  | 'team_seats'
  | 'storage_bytes'
  | 'asset_projects'
  | 'campaigns'
  | 'obs_sessions'
  | 'communities'
  | 'community_members'
  | 'community_events'
  | 'tickets'
  | 'managed_ops'
  | 'api_calls';

export interface PlanQuotaLimits {
  servers: number;
  resources: number;
  releases: number;
  downloads: number;
  team_seats: number;
  storage_bytes: number;
  asset_projects: number;
  campaigns: number;
  obs_sessions: number;
  communities: number;
  community_members: number;
  community_events: number;
  tickets: number;
  managed_ops: number;
  api_calls: number;
}

export interface PlanDefinition {
  planId: PlanId;
  name: string;
  tagline: string;
  monthlyPriceMinor: number; // Server-authoritative integer USD cents. NEVER float.
  currency: 'USD';
  billingInterval: 'month';
  priceVersion: number;
  isFree: boolean;
  /** Default workspace scope when purchased directly. */
  workspaceScope: BillingWorkspaceScope;
  /** Additional workspace scopes allowed to hold this plan (e.g., business covers server/org/community providers). */
  allowedWorkspaceScopes: BillingWorkspaceScope[];
  /** Rank used for upgrade/comparison ordering and plan-gated resources. */
  rank: number;
  /** Whop env var holding the mapped variant/plan ID (`plan_...`). Null for `free`. */
  whopPlanEnvVar: string | null;
  /** Whether included quotas are PROVISIONAL until live production unit-cost telemetry is measured. */
  quotasProvisional: boolean;
  /** Conservative provisional monthly/capacity limits across real SIDEQUEST modules. */
  quotas: PlanQuotaLimits;
  /** Included user roles/categories under this plan. */
  includedRoles: string[];
  /** Concise human-readable feature highlights tied to real implemented modules. */
  highlights: string[];
}

export interface UserTypePlanMapping {
  userType: string;
  label: string;
  /** Primary plan (or plans for Player) used by this user type. */
  allowedPlanIds: PlanId[];
  defaultPlanId: PlanId;
  /** When true, this role occupies a seat inside the workspace owner's plan and MUST NOT buy a separate plan. */
  isSeatRole: boolean;
  /** Workspace scope owning the seat or subscription. */
  workspaceScope: BillingWorkspaceScope;
  /** Human-readable explanation shown in Billing UI. */
  billingNote: string;
}

export const CATALOG_PRICE_VERSION = 2;
export const WHOP_PRODUCT_NAME = 'SIDEQUEST NETWORK Membership';
export const WHOP_PRODUCT_ID_ENV_VAR = 'WHOP_PRODUCT_ID';

const MB = 1024 * 1024;
const GB = 1024 * MB;

/**
 * The EXACT 7 approved public launch plans.
 * No role-specific duplicate SKUs, no paid seat add-ons, and no top-up packages in v1.
 * All limits marked `quotasProvisional: true` are conservative starting points pending real telemetry.
 */
export const PLAN_CATALOG: ReadonlyArray<PlanDefinition> = [
  {
    planId: 'free',
    name: 'Free',
    tagline: 'Portable Player Pass, Discover, Social Hub, Messages, Notifications, and basic FIXLOOP.',
    monthlyPriceMinor: 0,
    currency: 'USD',
    billingInterval: 'month',
    priceVersion: CATALOG_PRICE_VERSION,
    isFree: true,
    workspaceScope: 'personal',
    allowedWorkspaceScopes: ['personal', 'community', 'organization', 'server'],
    rank: 0,
    whopPlanEnvVar: 'WHOP_PLAN_ID_FREE',
    quotasProvisional: true,
    quotas: {
      servers: 1,
      resources: 1,
      releases: 3,
      downloads: 50,
      team_seats: 1,
      storage_bytes: 100 * MB,
      asset_projects: 1,
      campaigns: 1,
      obs_sessions: 3,
      communities: 1,
      community_members: 50,
      community_events: 2,
      tickets: 5,
      managed_ops: 0,
      api_calls: 1000,
    },
    includedRoles: ['Player'],
    highlights: [
      'Player Pass, Discover & Social Hub',
      '1 personal seat (no team seat sharing)',
      'Messages & Notifications',
      '5 FIXLOOP reports/mo & 100 MB storage',
      'Public resource downloads',
    ],
  },
  {
    planId: 'player_plus',
    name: 'Player Plus',
    tagline: 'Expanded personal Player Pass limits, more FIXLOOP tracking, and extra downloads.',
    monthlyPriceMinor: 299,
    currency: 'USD',
    billingInterval: 'month',
    priceVersion: CATALOG_PRICE_VERSION,
    isFree: false,
    workspaceScope: 'personal',
    allowedWorkspaceScopes: ['personal'],
    rank: 1,
    whopPlanEnvVar: 'WHOP_PLAN_ID_PLAYER_PLUS',
    quotasProvisional: true,
    quotas: {
      servers: 1,
      resources: 2,
      releases: 6,
      downloads: 300,
      team_seats: 1,
      storage_bytes: 1 * GB,
      asset_projects: 1,
      campaigns: 2,
      obs_sessions: 5,
      communities: 1,
      community_members: 100,
      community_events: 3,
      tickets: 30,
      managed_ops: 0,
      api_calls: 5000,
    },
    includedRoles: ['Player'],
    highlights: [
      'Separate personal plan (coexists with workspace plans)',
      '1 personal seat (no team seat sharing)',
      '30 FIXLOOP reports/mo & 300 downloads/mo',
      '1 GB personal storage',
      '5,000 API calls/mo (planned metering)',
    ],
  },
  {
    planId: 'creator',
    name: 'Creator',
    tagline: 'For Creators and Streamers running campaigns, Clip Studio drafts, and OBS Bridge.',
    monthlyPriceMinor: 900,
    currency: 'USD',
    billingInterval: 'month',
    priceVersion: CATALOG_PRICE_VERSION,
    isFree: false,
    workspaceScope: 'personal',
    allowedWorkspaceScopes: ['personal'],
    rank: 2,
    whopPlanEnvVar: 'WHOP_PLAN_ID_CREATOR',
    quotasProvisional: true,
    quotas: {
      servers: 1,
      resources: 2,
      releases: 10,
      downloads: 500,
      team_seats: 2,
      storage_bytes: 5 * GB,
      asset_projects: 2,
      campaigns: 15,
      obs_sessions: 60,
      communities: 1,
      community_members: 250,
      community_events: 10,
      tickets: 50,
      managed_ops: 0,
      api_calls: 25000,
    },
    includedRoles: ['Creator', 'Streamer'],
    highlights: [
      'Creator Hub & 15 active campaigns/mo',
      '2 personal collaborator slots (owner + 1 helper)',
      '60 OBS Bridge sessions/mo',
      'Clip Studio framing guides & .srt export (no server MP4 render)',
      '5 GB storage & 25,000 API calls/mo (planned metering)',
    ],
  },
  {
    planId: 'community',
    name: 'Community',
    tagline: 'For Community Owners with included Community Moderator seats and event management.',
    monthlyPriceMinor: 1500,
    currency: 'USD',
    billingInterval: 'month',
    priceVersion: CATALOG_PRICE_VERSION,
    isFree: false,
    workspaceScope: 'community',
    allowedWorkspaceScopes: ['community'],
    rank: 3,
    whopPlanEnvVar: 'WHOP_PLAN_ID_COMMUNITY',
    quotasProvisional: true,
    quotas: {
      servers: 2,
      resources: 2,
      releases: 10,
      downloads: 500,
      team_seats: 8,
      storage_bytes: 5 * GB,
      asset_projects: 2,
      campaigns: 10,
      obs_sessions: 20,
      communities: 3,
      community_members: 1000,
      community_events: 40,
      tickets: 200,
      managed_ops: 0,
      api_calls: 40000,
    },
    includedRoles: ['Community Owner', 'Community Moderator (seat)'],
    highlights: [
      'Up to 3 communities & 1,000 members',
      '8 included team seats (Moderators do not pay separately)',
      '40 events/mo & 200 FIXLOOP tickets/mo',
      '5 GB storage & 40,000 API calls/mo (planned metering)',
    ],
  },
  {
    planId: 'developer',
    name: 'Developer',
    tagline: 'For Developers, 3D Artists, and their included team seats shipping releases & assets.',
    monthlyPriceMinor: 1900,
    currency: 'USD',
    billingInterval: 'month',
    priceVersion: CATALOG_PRICE_VERSION,
    isFree: false,
    workspaceScope: 'organization',
    allowedWorkspaceScopes: ['organization'],
    rank: 4,
    whopPlanEnvVar: 'WHOP_PLAN_ID_DEVELOPER',
    quotasProvisional: true,
    quotas: {
      servers: 2,
      resources: 20,
      releases: 150,
      downloads: 5000,
      team_seats: 6,
      storage_bytes: 15 * GB,
      asset_projects: 20,
      campaigns: 10,
      obs_sessions: 15,
      communities: 1,
      community_members: 250,
      community_events: 10,
      tickets: 150,
      managed_ops: 10,
      api_calls: 75000,
    },
    includedRoles: ['Developer', 'Developer Team Member (seat)', '3D Artist', 'Asset Team Member (seat)'],
    highlights: [
      'Developer Workbench: 20 resources & 150 releases/mo',
      '3D Asset Studio & Blender Extension: 20 projects',
      '6 included seats (Dev & Asset members free inside workspace)',
      '15 GB storage & 5,000 downloads/mo',
    ],
  },
  {
    planId: 'server',
    name: 'Server',
    tagline: 'For Server Owners operating FiveM servers with included Staff & Admin seats.',
    monthlyPriceMinor: 2900,
    currency: 'USD',
    billingInterval: 'month',
    priceVersion: CATALOG_PRICE_VERSION,
    isFree: false,
    workspaceScope: 'server',
    allowedWorkspaceScopes: ['server'],
    rank: 5,
    whopPlanEnvVar: 'WHOP_PLAN_ID_SERVER',
    quotasProvisional: true,
    quotas: {
      servers: 5,
      resources: 15,
      releases: 100,
      downloads: 5000,
      team_seats: 12,
      storage_bytes: 20 * GB,
      asset_projects: 10,
      campaigns: 15,
      obs_sessions: 30,
      communities: 2,
      community_members: 1000,
      community_events: 30,
      tickets: 400,
      managed_ops: 50,
      api_calls: 100000,
    },
    includedRoles: ['Server Owner', 'Server Staff (seat)', 'Server Administrator (seat)'],
    highlights: [
      'Server OS: up to 5 servers',
      '12 included seats (Staff & Server Admins free inside server)',
      '400 FIXLOOP tickets/mo & 50 Managed Agent ops/mo',
      '20 GB storage & 100,000 API calls/mo (planned metering)',
    ],
  },
  {
    planId: 'business',
    name: 'Business',
    tagline: 'For Managed Providers, Support Teams, and Enterprise Organization Owners.',
    monthlyPriceMinor: 9900,
    currency: 'USD',
    billingInterval: 'month',
    priceVersion: CATALOG_PRICE_VERSION,
    isFree: false,
    workspaceScope: 'organization',
    allowedWorkspaceScopes: ['organization', 'server', 'community'],
    rank: 6,
    whopPlanEnvVar: 'WHOP_PLAN_ID_BUSINESS',
    quotasProvisional: true,
    quotas: {
      servers: 25,
      resources: 100,
      releases: 500,
      downloads: 25000,
      team_seats: 30,
      storage_bytes: 100 * GB,
      asset_projects: 100,
      campaigns: 50,
      obs_sessions: 150,
      communities: 10,
      community_members: 5000,
      community_events: 150,
      tickets: 2000,
      managed_ops: 500,
      api_calls: 500000,
    },
    includedRoles: ['Managed Provider', 'Provider Support Agent (seat)', 'Enterprise Organization Owner'],
    highlights: [
      'Managed Hosting: 25 servers & 500 Managed Agent ops/mo',
      'Organizations & Teams: 30 included seats',
      '100 resources, 100 3D projects, 10 communities',
      '100 GB storage & 500,000 API calls/mo (planned metering)',
    ],
  },
];

export const PLAN_ID_SET = new Set<PlanId>(PLAN_CATALOG.map((p) => p.planId));

export const USER_TYPE_PLAN_MAPPING: ReadonlyArray<UserTypePlanMapping> = [
  {
    userType: 'Player',
    label: 'Player',
    allowedPlanIds: ['free', 'player_plus'],
    defaultPlanId: 'free',
    isSeatRole: false,
    workspaceScope: 'personal',
    billingNote: 'Uses Free or Player Plus as a personal plan (can coexist with any workspace plan).',
  },
  {
    userType: 'Server Owner',
    label: 'Server Owner',
    allowedPlanIds: ['free', 'server', 'business'],
    defaultPlanId: 'server',
    isSeatRole: false,
    workspaceScope: 'server',
    billingNote: 'Single Billing Owner for the server workspace; covers Staff and Server Admins.',
  },
  {
    userType: 'Server Staff',
    label: 'Server Staff',
    allowedPlanIds: ['server'],
    defaultPlanId: 'server',
    isSeatRole: true,
    workspaceScope: 'server',
    billingNote: 'Included seat inside the Server workspace plan. No separate subscription required.',
  },
  {
    userType: 'Server Administrator',
    label: 'Server Administrator',
    allowedPlanIds: ['server'],
    defaultPlanId: 'server',
    isSeatRole: true,
    workspaceScope: 'server',
    billingNote: 'Included seat inside the Server workspace plan. No separate subscription required.',
  },
  {
    userType: 'Developer',
    label: 'Developer',
    allowedPlanIds: ['free', 'developer', 'business'],
    defaultPlanId: 'developer',
    isSeatRole: false,
    workspaceScope: 'organization',
    billingNote: 'Single Billing Owner for the developer organization; covers Developer Team Members.',
  },
  {
    userType: 'Developer Team Member',
    label: 'Developer Team Member',
    allowedPlanIds: ['developer'],
    defaultPlanId: 'developer',
    isSeatRole: true,
    workspaceScope: 'organization',
    billingNote: 'Included seat inside the Developer workspace plan. No separate subscription required.',
  },
  {
    userType: 'Creator',
    label: 'Creator',
    allowedPlanIds: ['free', 'creator'],
    defaultPlanId: 'creator',
    isSeatRole: false,
    workspaceScope: 'personal',
    billingNote: 'Uses the Creator plan ($9/mo) for campaigns and Clip Studio drafts.',
  },
  {
    userType: 'Streamer',
    label: 'Streamer',
    allowedPlanIds: ['free', 'creator'],
    defaultPlanId: 'creator',
    isSeatRole: false,
    workspaceScope: 'personal',
    billingNote: 'Shares the Creator plan ($9/mo) with OBS Bridge session quotas.',
  },
  {
    userType: 'Community Owner',
    label: 'Community Owner',
    allowedPlanIds: ['free', 'community', 'business'],
    defaultPlanId: 'community',
    isSeatRole: false,
    workspaceScope: 'community',
    billingNote: 'Single Billing Owner for the community workspace; covers Community Moderators.',
  },
  {
    userType: 'Community Moderator',
    label: 'Community Moderator',
    allowedPlanIds: ['community'],
    defaultPlanId: 'community',
    isSeatRole: true,
    workspaceScope: 'community',
    billingNote: 'Included seat inside the Community workspace plan. No separate subscription required.',
  },
  {
    userType: '3D Artist',
    label: '3D Artist',
    allowedPlanIds: ['free', 'developer', 'business'],
    defaultPlanId: 'developer',
    isSeatRole: false,
    workspaceScope: 'organization',
    billingNote: 'Shares the Developer plan ($19/mo) covering 3D Asset Studio and Blender Extension.',
  },
  {
    userType: 'Asset Team Member',
    label: 'Asset Team Member',
    allowedPlanIds: ['developer'],
    defaultPlanId: 'developer',
    isSeatRole: true,
    workspaceScope: 'organization',
    billingNote: 'Included seat inside the Developer workspace plan. No separate subscription required.',
  },
  {
    userType: 'Managed Provider',
    label: 'Managed Provider',
    allowedPlanIds: ['free', 'business'],
    defaultPlanId: 'business',
    isSeatRole: false,
    workspaceScope: 'organization',
    billingNote: 'Single Billing Owner for the provider organization; starts Free or upgrades to Business ($99/mo) covering Support Agents.',
  },
  {
    userType: 'Provider Support Agent',
    label: 'Provider Support Agent',
    allowedPlanIds: ['business'],
    defaultPlanId: 'business',
    isSeatRole: true,
    workspaceScope: 'organization',
    billingNote: 'Included seat inside the Business workspace plan. No separate subscription required.',
  },
  {
    userType: 'Enterprise Organization Owner',
    label: 'Enterprise Organization Owner',
    allowedPlanIds: ['free', 'business'],
    defaultPlanId: 'business',
    isSeatRole: false,
    workspaceScope: 'organization',
    billingNote: 'Single Billing Owner for the enterprise organization; starts Free or upgrades to Business ($99/mo).',
  },
];

const PLAN_BY_ID = new Map<PlanId, PlanDefinition>(PLAN_CATALOG.map((p) => [p.planId, p]));
const MAPPING_BY_ROLE = new Map<string, UserTypePlanMapping>(
  USER_TYPE_PLAN_MAPPING.map((m) => [m.userType, m])
);

/**
 * Validates a WHOP_PRICES_JSON price override for a plan.
 * - Free plan is strictly immutable at 0.
 * - Paid plans must be positive integers within [50%, 200%] of canonical price unless allowPromo is true.
 */
export function parseWhopPriceOverrideMinor(
  rawJson: string | undefined,
  planId: PlanId,
  basePriceMinor: number,
  options?: { isFree?: boolean; allowPromo?: boolean }
): { ok: true; value: number | null } | { ok: false; reason: string } {
  const raw = String(rawJson || '').trim();
  if (!raw) return { ok: true, value: null };
  let parsed: Record<string, unknown>;
  try {
    const candidate = JSON.parse(raw);
    if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) {
      return { ok: false, reason: 'WHOP_PRICES_JSON must be a JSON object.' };
    }
    parsed = candidate as Record<string, unknown>;
  } catch {
    return { ok: false, reason: 'WHOP_PRICES_JSON contains malformed JSON.' };
  }
  if (!(planId in parsed)) return { ok: true, value: null };
  const val = parsed[planId];
  if (options?.isFree || planId === 'free') {
    if (val === 0) return { ok: true, value: 0 };
    return { ok: false, reason: 'Free plan price override must remain 0.' };
  }
  if (typeof val !== 'number' || !Number.isInteger(val) || val <= 0) {
    return { ok: false, reason: `Paid plan "${planId}" price override must be a positive integer (minor units).` };
  }
  if (!options?.allowPromo && basePriceMinor > 0) {
    const minAllowed = Math.ceil(basePriceMinor * 0.5);
    const maxAllowed = Math.floor(basePriceMinor * 2.0);
    if (val < minAllowed || val > maxAllowed) {
      return {
        ok: false,
        reason: `Paid plan "${planId}" override (${val}) is outside allowed bounds [${minAllowed}, ${maxAllowed}]. Set WHOP_ALLOW_PRICE_PROMO=true to permit promo pricing.`,
      };
    }
  }
  return { ok: true, value: val };
}

export function validateWhopPricesJsonEnv(
  rawJson: string | undefined = process.env.WHOP_PRICES_JSON,
  options?: { allowPromo?: boolean }
): { ok: true } | { ok: false; error: string } {
  const raw = String(rawJson || '').trim();
  if (!raw) return { ok: true };
  const allowPromo = options?.allowPromo ?? process.env.WHOP_ALLOW_PRICE_PROMO === 'true';
  let parsed: Record<string, unknown>;
  try {
    const candidate = JSON.parse(raw);
    if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) {
      return { ok: false, error: 'WHOP_PRICES_JSON must be a JSON object.' };
    }
    parsed = candidate as Record<string, unknown>;
  } catch {
    return { ok: false, error: 'WHOP_PRICES_JSON contains malformed JSON.' };
  }
  for (const key of Object.keys(parsed)) {
    const base = PLAN_BY_ID.get(key as PlanId);
    if (!base) {
      return { ok: false, error: `Unknown planId "${key}" in WHOP_PRICES_JSON.` };
    }
    const res = parseWhopPriceOverrideMinor(raw, base.planId, base.monthlyPriceMinor, {
      isFree: base.isFree,
      allowPromo,
    });
    if (!res.ok) {
      return { ok: false, error: res.reason };
    }
  }
  return { ok: true };
}

/**
 * Optional trusted server-side override via WHOP_PRICES_JSON (e.g. {"creator":900,"server":2900}).
 * NEVER read from client input or NEXT_PUBLIC_*.
 */
function getServerPriceOverrideMinor(planId: PlanId, base: PlanDefinition): number | null {
  const res = parseWhopPriceOverrideMinor(process.env.WHOP_PRICES_JSON, planId, base.monthlyPriceMinor, {
    isFree: base.isFree,
    allowPromo: process.env.WHOP_ALLOW_PRICE_PROMO === 'true',
  });
  return res.ok ? res.value : null;
}

export function isValidPlanId(value: unknown): value is PlanId {
  return typeof value === 'string' && PLAN_ID_SET.has(value as PlanId);
}

export function resolvePlanById(planId: string): PlanDefinition | null {
  const clean = String(planId || '').trim().toLowerCase();
  if (!isValidPlanId(clean)) return null;
  const base = PLAN_BY_ID.get(clean)!;
  const override = getServerPriceOverrideMinor(clean, base);
  if (override !== null && !base.isFree) {
    return { ...base, monthlyPriceMinor: override };
  }
  return base;
}

function cleanEnvValue(raw: string | undefined): string {
  let val = String(raw || '').trim();
  if (
    (val.startsWith('"') && val.endsWith('"') && val.length >= 2) ||
    (val.startsWith("'") && val.endsWith("'") && val.length >= 2)
  ) {
    val = val.slice(1, -1).trim();
  }
  return val;
}

export function getWhopProductId(): string | null {
  const value = cleanEnvValue(process.env[WHOP_PRODUCT_ID_ENV_VAR]);
  return value || null;
}

export function getWhopPlanIdForPlan(planId: PlanId): string | null {
  const plan = PLAN_BY_ID.get(planId);
  if (!plan || !plan.whopPlanEnvVar) return null;
  const value = cleanEnvValue(process.env[plan.whopPlanEnvVar]);
  return value || null;
}

export function resolvePlanIdFromWhopVariantId(variantId: string | null | undefined): PlanId | null {
  const clean = String(variantId || '').trim();
  if (!clean) return null;
  for (const plan of PLAN_CATALOG) {
    if (!plan.whopPlanEnvVar) continue;
    const configured = cleanEnvValue(process.env[plan.whopPlanEnvVar]);
    if (configured && configured === clean) {
      return plan.planId;
    }
  }
  return null;
}

export function isWorkspaceScopeAllowedForPlan(plan: PlanDefinition, scope: BillingWorkspaceScope): boolean {
  return plan.allowedWorkspaceScopes.includes(scope);
}

export function getRolePlanMapping(role: string): UserTypePlanMapping | null {
  return MAPPING_BY_ROLE.get(String(role || '').trim()) ?? null;
}

export type RoleAwarePricingMode = 'personal' | 'owner' | 'included_seat';

export interface RoleAwarePricingView {
  mode: RoleAwarePricingMode;
  headline: string;
  description: string;
  seatMessage: string | null;
  canCheckout: boolean;
  /** Exact server-approved plan IDs visible & selectable in this role/workspace context. */
  allowedPlanIds: PlanId[];
  /** Plan definitions strictly limited to the user's active role or selected workspace. */
  visiblePlans: PlanDefinition[];
}

const SEAT_COVERING_PLAN_BY_SCOPE: Record<Exclude<BillingWorkspaceScope, 'personal'>, PlanId> = {
  server: 'server',
  community: 'community',
  organization: 'developer',
};

/**
 * Computes the strict role-aware pricing view for a user & active workspace.
 * - Never dumps all 7 plans on every user.
 * - Included seat roles (Server Staff, Server Admin, Dev Team Member, Community Moderator,
 *   Asset Team Member, Provider Support Agent) receive `mode: 'included_seat'`, `canCheckout: false`,
 *   and ZERO independent checkout options for that workspace.
 * - Personal Player Plus / Creator coexists cleanly with independently owned workspace subscriptions.
 */
export function getRoleAwarePricingView(input: {
  roles: string[];
  workspaceScope: BillingWorkspaceScope;
  workspaceName?: string;
  isWorkspaceOwner: boolean;
  isSeatMember: boolean;
  workspaceActivePlanId?: PlanId | null;
}): RoleAwarePricingView {
  const roles = Array.from(new Set(input.roles.map((r) => String(r || '').trim()).filter(Boolean)));
  const roleMappings = roles
    .map((r) => MAPPING_BY_ROLE.get(r))
    .filter((m): m is UserTypePlanMapping => Boolean(m));

  const scopeName = input.workspaceName || input.workspaceScope;

  // 1. Non-personal workspace where caller is an invited member/staff/mod (NOT owner)
  if (input.workspaceScope !== 'personal' && !input.isWorkspaceOwner && input.isSeatMember) {
    const coveringPlan =
      input.workspaceActivePlanId && input.workspaceActivePlanId !== 'free'
        ? resolvePlanById(input.workspaceActivePlanId)
        : resolvePlanById(SEAT_COVERING_PLAN_BY_SCOPE[input.workspaceScope]);
    const matchingSeatRole =
      roleMappings.find((m) => m.isSeatRole && m.workspaceScope === input.workspaceScope)?.label ||
      'Team Member';
    return {
      mode: 'included_seat',
      headline: `Included in ${scopeName}`,
      description: `Your ${matchingSeatRole} access is covered by this workspace owner's subscription.`,
      seatMessage: `You do not need an independent subscription for your ${matchingSeatRole} role in ${scopeName}. Your seat is included inside the workspace's ${coveringPlan?.name || 'team'} plan.`,
      canCheckout: false,
      allowedPlanIds: [],
      visiblePlans: [],
    };
  }

  // 2. Personal scope: check if user holds ONLY seat roles (e.g., invited Staff/Mod viewing Personal Account)
  if (input.workspaceScope === 'personal') {
    const ownerOrPersonal = roleMappings.filter((m) => !m.isSeatRole);
    const hasOnlySeatRoles = roleMappings.length > 0 && ownerOrPersonal.length === 0;
    if (hasOnlySeatRoles) {
      const seatLabels = roleMappings.map((m) => m.label).join(', ');
      const playerPlusPrice = formatMinorUsd(resolvePlanById('player_plus')!.monthlyPriceMinor);
      return {
        mode: 'included_seat',
        headline: 'Workspace Seat Included',
        description: `Your ${seatLabels} access is covered by your workspace Billing Owner.`,
        seatMessage: `Your ${seatLabels} role is included inside your workspace subscription — no separate subscription is required for your team seat. Personal Player Plus (${playerPlusPrice}/mo) is optional if you want extra personal Player Pass limits.`,
        canCheckout: true,
        allowedPlanIds: ['free', 'player_plus'],
        visiblePlans: [resolvePlanById('free')!, resolvePlanById('player_plus')!],
      };
    }

    const allowed = new Set<PlanId>(['free']);
    const hasCreatorOrStreamer = ownerOrPersonal.some(
      (m) => m.userType === 'Creator' || m.userType === 'Streamer'
    );
    const hasPlayer = ownerOrPersonal.some((m) => m.userType === 'Player');

    if (hasCreatorOrStreamer) {
      allowed.add('creator');
    }
    if (hasPlayer || !hasCreatorOrStreamer) {
      allowed.add('player_plus');
    }

    const visiblePlans = PLAN_CATALOG.filter((p) => allowed.has(p.planId)).map(
      (p) => resolvePlanById(p.planId)!
    );
    const creatorPrice = formatMinorUsd(resolvePlanById('creator')!.monthlyPriceMinor);
    const playerPlusPrice = formatMinorUsd(resolvePlanById('player_plus')!.monthlyPriceMinor);
    return {
      mode: 'personal',
      headline: hasCreatorOrStreamer && !hasPlayer ? 'Creator & Streamer Plan' : 'Personal Plan Options',
      description:
        hasCreatorOrStreamer && !hasPlayer
          ? `Start on Free or upgrade to Creator (${creatorPrice}/mo) for campaigns, Clip Studio drafts, and OBS Bridge sessions.`
          : `Personal Player Plus (${playerPlusPrice}/mo) is independent and can coexist with any workspace subscription you own.`,
      seatMessage: null,
      canCheckout: true,
      allowedPlanIds: visiblePlans.map((p) => p.planId),
      visiblePlans,
    };
  }

  // 3. Non-personal workspace owned by the caller
  const allowed = new Set<PlanId>(['free']);
  if (input.workspaceScope === 'server') {
    const isBusinessRole = roleMappings.some(
      (m) => m.userType === 'Managed Provider' || m.userType === 'Enterprise Organization Owner'
    );
    allowed.add(isBusinessRole ? 'business' : 'server');
    if (input.workspaceActivePlanId === 'server' || input.workspaceActivePlanId === 'business') {
      allowed.add('business');
    }
  } else if (input.workspaceScope === 'community') {
    const isBusinessRole = roleMappings.some(
      (m) => m.userType === 'Managed Provider' || m.userType === 'Enterprise Organization Owner'
    );
    allowed.add(isBusinessRole ? 'business' : 'community');
    if (input.workspaceActivePlanId === 'community' || input.workspaceActivePlanId === 'business') {
      allowed.add('business');
    }
  } else if (input.workspaceScope === 'organization') {
    const isBusinessRole = roleMappings.some(
      (m) => m.userType === 'Managed Provider' || m.userType === 'Enterprise Organization Owner'
    );
    const isDevOrArtist = roleMappings.some(
      (m) => m.userType === 'Developer' || m.userType === '3D Artist'
    );
    if (isBusinessRole) allowed.add('business');
    if (isDevOrArtist || !isBusinessRole) allowed.add('developer');
    if (input.workspaceActivePlanId === 'developer' || input.workspaceActivePlanId === 'business') {
      allowed.add('business');
    }
  }

  const visiblePlans = PLAN_CATALOG.filter((p) => allowed.has(p.planId)).map(
    (p) => resolvePlanById(p.planId)!
  );
  return {
    mode: 'owner',
    headline: `Plan for ${scopeName}`,
    description:
      'One workspace subscription covers all invited team members, staff, admins, and moderators inside this workspace.',
    seatMessage: null,
    canCheckout: true,
    allowedPlanIds: visiblePlans.map((p) => p.planId),
    visiblePlans,
  };
}

/**
 * Returns ONLY the context-relevant plans for a user's roles and active workspace scope
 * so Billing UI avoids overwhelming users with unrelated plans.
 */
export function getRecommendedPlansForContext(input: {
  roles: string[];
  workspaceScope: BillingWorkspaceScope;
  isWorkspaceOwner?: boolean;
  isSeatMember?: boolean;
  workspaceActivePlanId?: PlanId | null;
  includeAll?: boolean;
}): PlanDefinition[] {
  if (input.includeAll) {
    return PLAN_CATALOG.map((p) => resolvePlanById(p.planId)!);
  }
  return getRoleAwarePricingView({
    roles: input.roles,
    workspaceScope: input.workspaceScope,
    isWorkspaceOwner: input.isWorkspaceOwner ?? true,
    isSeatMember: input.isSeatMember ?? false,
    workspaceActivePlanId: input.workspaceActivePlanId ?? null,
  }).visiblePlans;
}

/**
 * Maps legacy `starter` / `pro` / `business` tier labels or new 7-plan IDs
 * into a comparable numeric rank for resource plan gating.
 */
export function getPlanRank(planOrTier: string | null | undefined): number {
  const clean = String(planOrTier || '').trim().toLowerCase();
  if (isValidPlanId(clean)) return PLAN_BY_ID.get(clean)!.rank;
  if (clean === 'starter') return 0;
  if (clean === 'pro') return 4;
  return 0;
}

export function getQuotaLimitForPlan(planId: PlanId, metric: QuotaMetric): number {
  const plan = PLAN_BY_ID.get(planId) ?? PLAN_BY_ID.get('free')!;
  return plan.quotas[metric] ?? 0;
}

export function formatMinorUsd(amountMinor: number): string {
  const cents = Math.trunc(Number(amountMinor) || 0);
  if (cents === 0) return '$0';
  const dollars = Math.floor(cents / 100);
  const rem = Math.abs(cents % 100);
  return rem === 0 ? `$${dollars}` : `$${dollars}.${String(rem).padStart(2, '0')}`;
}

/**
 * Enforces non-negotiable workspace ownership & anti-duplication billing rules:
 * 1. Invited seat members (Staff, Admin, Mod, Team Members, Support Agents) NEVER pay separately.
 * 2. One workspace has ONE primary subscription (cannot buy duplicate active plan for same workspace).
 * 3. Personal `player_plus` / `creator` and workspace plans (`community` / `developer` / `server` / `business`)
 *    have distinct workspace scopes and may coexist independently on the same user account.
 */
export function evaluateWorkspaceBillingDedup(input: {
  callerIsWorkspaceOwner: boolean;
  callerIsInvitedSeatMember: boolean;
  existingWorkspaceSubscription: { planId: PlanId; status: string } | null;
  targetPlanId: PlanId;
}): {
  allowed: boolean;
  orderType: 'subscription' | 'upgrade' | 'downgrade' | 'lateral' | 'none';
  changeKind: 'new' | 'same_plan' | 'upgrade' | 'downgrade' | 'lateral' | 'blocked';
  reason:
    | 'new_subscription'
    | 'upgrade_existing'
    | 'downgrade_scheduled'
    | 'lateral_change'
    | 'covered_by_workspace_owner'
    | 'already_active_same_plan';
} {
  if (!input.callerIsWorkspaceOwner && input.callerIsInvitedSeatMember) {
    return {
      allowed: false,
      orderType: 'none',
      changeKind: 'blocked',
      reason: 'covered_by_workspace_owner',
    };
  }
  const existing = input.existingWorkspaceSubscription;
  if (
    existing &&
    (existing.status === 'active' || existing.status === 'trialing')
  ) {
    if (existing.planId === input.targetPlanId) {
      return {
        allowed: false,
        orderType: 'none',
        changeKind: 'same_plan',
        reason: 'already_active_same_plan',
      };
    }
    const existingRank = getPlanRank(existing.planId);
    const targetRank = getPlanRank(input.targetPlanId);
    const changeKind: 'upgrade' | 'downgrade' | 'lateral' =
      targetRank > existingRank ? 'upgrade' : targetRank < existingRank ? 'downgrade' : 'lateral';
    return {
      allowed: true,
      orderType: changeKind,
      changeKind,
      reason:
        changeKind === 'upgrade'
          ? 'upgrade_existing'
          : changeKind === 'downgrade'
          ? 'downgrade_scheduled'
          : 'lateral_change',
    };
  }
  return {
    allowed: true,
    orderType: 'subscription',
    changeKind: 'new',
    reason: 'new_subscription',
  };
}

/**
 * Server-safe public summary of the EXACT 7 launch plans + 15-role mapping.
 * Never exposes secret env var values; only reports whether each Whop plan mapping is configured.
 */
export function getPublicCatalogPayload() {
  return {
    priceVersion: CATALOG_PRICE_VERSION,
    whopProductName: WHOP_PRODUCT_NAME,
    whopProductConfigured: Boolean(getWhopProductId()),
    currency: 'USD' as const,
    billingInterval: 'month' as const,
    paidSeatAddonsEnabled: false,
    topupsEnabled: false,
    autoTopupEnabled: false,
    planCount: PLAN_CATALOG.length,
    plans: PLAN_CATALOG.map((p) => {
      const resolved = resolvePlanById(p.planId)!;
      return {
        planId: resolved.planId,
        name: resolved.name,
        tagline: resolved.tagline,
        monthlyPriceMinor: resolved.monthlyPriceMinor,
        monthlyPriceFormatted: formatMinorUsd(resolved.monthlyPriceMinor),
        currency: resolved.currency,
        billingInterval: resolved.billingInterval,
        isFree: resolved.isFree,
        workspaceScope: resolved.workspaceScope,
        allowedWorkspaceScopes: resolved.allowedWorkspaceScopes,
        rank: resolved.rank,
        whopPlanEnvVar: resolved.whopPlanEnvVar,
        whopConfigured: resolved.isFree
          ? true
          : Boolean(getWhopPlanIdForPlan(resolved.planId)),
        whopVariantMapped: Boolean(getWhopPlanIdForPlan(resolved.planId)),
        quotasProvisional: resolved.quotasProvisional,
        quotas: resolved.quotas,
        includedRoles: resolved.includedRoles,
        highlights: resolved.highlights,
      };
    }),
    roleMappings: USER_TYPE_PLAN_MAPPING,
  };
}
