export interface MigrationRequirement {
  id: string;
  label: string;
  mandatory: boolean;
  tables: string[];
  columns: string[]; // "table.column"
  functions: string[]; // function names requiring search_path=public
}

export const SCHEMA_READINESS_REGISTRY: MigrationRequirement[] = [
  {
    id: '0021',
    label: 'Billing hardening, cancellations, upgrade requests, consents & account deletion',
    mandatory: true,
    tables: [
      'billing_membership_cancellations',
      'workspace_upgrade_requests',
      'policy_consents',
      'account_deletion_jobs',
    ],
    columns: [
      'billing_webhook_events.attempt_count',
      'billing_webhook_events.lease_owner',
      'billing_webhook_events.lease_expires_at',
      'billing_orders.fulfillment_status',
      'billing_orders.idempotency_key',
      'dev_product_licenses.encrypted_key_once',
      'dev_product_licenses.key_version',
    ],
    functions: [],
  },
  {
    id: '0022',
    label: 'Webhook delivery dedup & pinned SECURITY DEFINER search_path',
    mandatory: true,
    tables: ['webhook_deliveries'],
    columns: [],
    functions: ['is_sq_admin', 'is_sq_org_resource_reader'],
  },
  {
    id: '0023',
    label: 'Tenant context & security hardening',
    mandatory: true,
    tables: [],
    columns: ['billing_orders.workspace_type', 'billing_orders.workspace_id'],
    functions: [],
  },
  {
    id: '0024',
    label: 'FIXLOOP watchers, OBS telemetry counters, billing & Twitch EventSub lease fencing',
    mandatory: true,
    tables: ['issue_watchers'],
    columns: [
      'billing_webhook_events.lease_generation',
      'obs_stream_sessions.session_uuid',
      'obs_stream_sessions.fps_sample_sum',
      'obs_stream_sessions.fps_sample_count',
      'obs_stream_sessions.bitrate_sample_sum',
      'obs_stream_sessions.bitrate_sample_count',
      'twitch_eventsub_events.lease_owner',
      'twitch_eventsub_events.lease_generation',
      'twitch_eventsub_events.lease_expires_at',
    ],
    functions: [],
  },
  {
    id: '0025',
    label: 'OBS Moment Desk markers & revocable share links',
    mandatory: false,
    tables: ['obs_session_markers', 'obs_session_shares'],
    columns: [],
    functions: [],
  },
  {
    id: '0026',
    label: 'FiveM Restart Readiness snapshots',
    mandatory: false,
    tables: ['fivem_ops_snapshots'],
    columns: [],
    functions: [],
  },
  {
    id: '0027',
    label: 'SIDEQUEST Rally boards & participants',
    mandatory: false,
    tables: ['rally_boards', 'rally_participants'],
    columns: [],
    functions: [],
  },
  {
    id: '0028',
    label: 'Squad Ready Pass invites & members',
    mandatory: false,
    tables: ['player_squad_invites', 'player_squad_members'],
    columns: [],
    functions: [],
  },
  {
    id: '0029',
    label: 'Creator Build Story Kit',
    mandatory: false,
    tables: ['creator_build_stories'],
    columns: [],
    functions: [],
  },
  {
    id: '0030',
    label: 'Master audit fixes (rally_reports, snapshot completeness, changeKind, story revoke)',
    mandatory: false,
    tables: ['rally_reports'],
    columns: [
      'billing_orders.change_kind',
      'billing_orders.effective_timing',
      'billing_orders.effective_at',
      'fivem_ops_snapshots.snapshot_valid',
      'fivem_ops_snapshots.checks_expected',
      'fivem_ops_snapshots.checks_received',
      'fivem_ops_snapshots.truncated',
      'fivem_ops_snapshots.source_version',
      'rally_boards.template_version',
      'community_events.is_published',
      'creator_build_stories.revoked_at',
      'creator_build_stories.unpublished_at',
      'creator_build_stories.license',
      'creator_build_stories.framework',
    ],
    functions: [],
  },
];

export type ReadinessState = 'ready' | 'degraded' | 'blocked';

export function evaluateSchemaReadiness(params: {
  existingTables: Set<string>;
  existingColumns: Set<string>; // "table.column"
  pinnedFunctions: Set<string>;
}): {
  overall: ReadinessState;
  mandatoryReady: boolean;
  migrations: Record<string, { ready: boolean; mandatory: boolean; label: string; missingItems: string[] }>;
} {
  const migrations: Record<
    string,
    { ready: boolean; mandatory: boolean; label: string; missingItems: string[] }
  > = {};
  let mandatoryReady = true;
  let anyOptionalMissing = false;

  for (const req of SCHEMA_READINESS_REGISTRY) {
    const missingItems: string[] = [
      ...req.tables.filter((t) => !params.existingTables.has(t)).map((t) => `table:${t}`),
      ...req.columns.filter((c) => !params.existingColumns.has(c)).map((c) => `col:${c}`),
      ...req.functions.filter((f) => !params.pinnedFunctions.has(f)).map((f) => `fn:${f}(search_path=public)`),
    ];
    const ready = missingItems.length === 0;
    migrations[req.id] = { ready, mandatory: req.mandatory, label: req.label, missingItems };
    if (!ready) {
      if (req.mandatory) mandatoryReady = false;
      else anyOptionalMissing = true;
    }
  }

  const overall: ReadinessState = !mandatoryReady
    ? 'blocked'
    : anyOptionalMissing
      ? 'degraded'
      : 'ready';

  return { overall, mandatoryReady, migrations };
}
