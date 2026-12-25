export type VerificationStatus =
  | 'PASS'
  | 'FAIL'
  | 'BLOCKED'
  | 'NOT TESTED'
  | 'NEEDS REVIEW';

export type FiveMFramework = 'QBCore' | 'Qbox' | 'ESX' | 'Standalone' | 'Unknown';

export type ResourceFileKind =
  | 'manifest'
  | 'client'
  | 'server'
  | 'shared'
  | 'config'
  | 'locale'
  | 'nui'
  | 'sql'
  | 'docs'
  | 'test'
  | 'other';

export interface StudioProjectFile {
  path: string;
  content: string;
  kind?: ResourceFileKind;
  sizeBytes?: number;
}

export interface ParsedManifest {
  found: boolean;
  path: string | null;
  fxVersion: string | null;
  games: string[];
  lua54: string | null;
  name: string | null;
  description: string | null;
  author: string | null;
  version: string | null;
  uiPage: string | null;
  clientScripts: string[];
  serverScripts: string[];
  sharedScripts: string[];
  files: string[];
  dependencies: string[];
  exportsList: string[];
  serverExportsList: string[];
  escrowIgnore: string[];
  parseWarnings: string[];
}

export interface DependencyGraphNode {
  id: string;
  label: string;
  kind: 'resource' | 'framework' | 'library' | 'database' | 'external' | 'missing';
}

export interface DependencyGraphEdge {
  from: string;
  to: string;
  relation: 'depends_on' | 'uses_api' | 'shares_script' | 'missing_ref';
}

export interface StaticDiagnostic {
  id: string;
  code: string;
  severity: 'error' | 'warning' | 'info';
  category:
    | 'manifest'
    | 'syntax'
    | 'missing_file'
    | 'dependency'
    | 'deprecated'
    | 'escrow'
    | 'framework'
    | 'structure';
  file: string | null;
  line: number | null;
  message: string;
  suggestion: string;
}

export interface EscrowEligibilityReport {
  lua54Configured: boolean;
  fxVersionModern: boolean;
  eligibleFiles: string[];
  unencryptedNuiFiles: string[];
  ignoredFiles: string[];
  notes: string[];
  status: VerificationStatus;
}

export interface CompatibilityDoctorReport {
  resourceName: string;
  version: string | null;
  detectedFrameworks: FiveMFramework[];
  primaryFramework: FiveMFramework;
  frameworkSignals: { framework: FiveMFramework; evidence: string; file: string; line: number }[];
  overallStatus: VerificationStatus;
  summary: {
    errors: number;
    warnings: number;
    info: number;
    filesAnalyzed: number;
    totalBytes: number;
  };
  manifest: ParsedManifest;
  missingFiles: string[];
  unreferencedFiles: string[];
  diagnostics: StaticDiagnostic[];
  dependencyGraph: {
    nodes: DependencyGraphNode[];
    edges: DependencyGraphEdge[];
    circularDetected: boolean;
  };
  escrow: EscrowEligibilityReport;
  checks: {
    label: string;
    status: VerificationStatus;
    detail: string;
  }[];
  runtimeNotice: string;
  analyzedAt: string;
}

export type SecuritySeverity = 'Critical' | 'High' | 'Medium' | 'Low' | 'Informational';

export type SecurityConfidenceClass =
  | 'Confirmed Vulnerability'
  | 'Suspicious Pattern'
  | 'Missing Validation'
  | 'Potential Risk'
  | 'Manual Review Required';

export interface SecurityFinding {
  id: string;
  ruleId: string;
  title: string;
  severity: SecuritySeverity;
  confidenceClass: SecurityConfidenceClass;
  file: string;
  line: number;
  snippet: string;
  eventName: string | null;
  attackScenario: string;
  recommendedFix: string;
  requiresManualReview: boolean;
}

export interface EventInventoryItem {
  name: string;
  kind: 'RegisterNetEvent' | 'RegisterServerEvent' | 'TriggerServerEvent' | 'TriggerClientEvent' | 'AddEventHandler';
  file: string;
  line: number;
  side: 'client' | 'server' | 'shared' | 'unknown';
  hasSourceGuard: boolean;
  hasPermissionCheck: boolean;
  hasRateLimitHint: boolean;
}

export interface SecurityAuditReport {
  resourceName: string;
  overallRisk: SecuritySeverity | 'None Detected';
  status: VerificationStatus;
  counts: Record<SecuritySeverity, number>;
  events: EventInventoryItem[];
  findings: SecurityFinding[];
  limitations: string[];
  auditedAt: string;
}

export interface MigrationMapping {
  file: string;
  line: number;
  fromPattern: string;
  toPattern: string;
  confidence: 'high' | 'medium' | 'manual';
  note: string;
}

export interface MigrationPlanReport {
  sourceFramework: FiveMFramework;
  targetFramework: FiveMFramework;
  readiness: VerificationStatus;
  mappings: MigrationMapping[];
  manualReviewChecklist: string[];
  dependenciesToAdd: string[];
  dependenciesToRemove: string[];
  diffPreview: string;
  generatedAt: string;
}

export interface AIPatchChange {
  file: string;
  action: 'modify' | 'create' | 'review';
  unifiedDiff: string;
  updatedContent?: string;
  rationale: string;
}

export interface AIPatchProposal {
  id: string;
  mode: 'build' | 'repair' | 'security_fix' | 'migration' | 'explain';
  model: string;
  summary: string;
  explanation: string;
  proposedChanges: AIPatchChange[];
  testsRequired: string[];
  risks: string[];
  verificationStatus: 'NOT TESTED';
  createdAt: string;
}

export type TestJobType =
  | 'validate_manifest'
  | 'analyze_lua'
  | 'run_unit_tests'
  | 'start_fxserver_test'
  | 'stop_fxserver_test'
  | 'collect_logs'
  | 'inspect_database'
  | 'run_framework_tests';

export type TestJobStatus =
  | 'QUEUED'
  | 'PREPARING'
  | 'RUNNING'
  | 'PASSED'
  | 'FAILED'
  | 'BLOCKED'
  | 'CANCELLED';

export interface TestJobSpec {
  id: string;
  type: TestJobType;
  level: 1 | 2 | 3 | 4 | 5 | 6 | 7;
  label: string;
  status: TestJobStatus;
  requiresLocalAgent: boolean;
  detail: string;
  logs: string[];
  startedAt: string | null;
  completedAt: string | null;
}

export interface PerformanceSample {
  version: string;
  framework: FiveMFramework;
  playerCount: number | null;
  clientIdleMs: number | null;
  clientActiveMs: number | null;
  serverTickMs: number | null;
  memoryKb: number | null;
  sqlQueriesPerMin: number | null;
  source: 'fxserver_resmon' | 'none';
  recordedAt: string | null;
}

export type CollectionCategoryCode =
  | 'A'
  | 'B'
  | 'C'
  | 'D'
  | 'E'
  | 'F'
  | 'G'
  | 'H'
  | 'I'
  | 'J';

export interface ResourceCollectionItem {
  id: string;
  slug: string;
  code: string;
  name: string;
  nameAr: string;
  category: CollectionCategoryCode;
  categoryLabel: string;
  categoryLabelAr: string;
  summary: string;
  summaryAr: string;
  priceUsd: 0 | 15;
  pricingModel: 'free_open_source' | 'one_time_purchase';
  purchaseChannel: 'direct_open_source' | 'tebex_official';
  deliveryMethod: 'open_source_mit' | 'cfx_asset_escrow';
  stage: 'wave_1_built' | 'concept_researched';
  wave: 1 | 2 | 3 | 4 | 5 | 6;
  frameworks: FiveMFramework[];
  dependencies: string[];
  features: string[];
  securityHighlights: string[];
  escrowEligible: boolean;
  escrowNotes: string;
  tebexProductUrl: string | null;
  verification: {
    staticAnalysis: VerificationStatus;
    securityAudit: VerificationStatus;
    fxServerBoot: VerificationStatus;
    inGameTest: VerificationStatus;
    escrowPackaging: VerificationStatus;
    tebexListing: VerificationStatus;
  };
  changelog: { version: string; date: string; notes: string }[];
  repoPackagePath: string | null;
  includedFiles?: string[];
  supportChannel: string;
}

export interface StudioProjectSummary {
  id: number;
  name: string;
  slug: string;
  description: string;
  framework: FiveMFramework;
  version: string;
  githubBranch: string | null;
  buildStatus: VerificationStatus;
  fileCount: number;
  updatedAt: string;
}
