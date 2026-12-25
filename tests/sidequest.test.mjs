import test from 'node:test';
import assert from 'node:assert/strict';

test('FiveM /sqreport resource generator outputs valid cerulean fxmanifest and configurable command', async () => {
  const { generateFiveMResourceBundle } = await import('../src/lib/fivem-resource.ts');
  const bundle = generateFiveMResourceBundle({
    serverSlug: 'horizon-arabia-rp',
    serverId: 1,
    command: '/sqreport',
    endpointUrl: 'https://sidequest.example',
  });

  assert.match(bundle.fxmanifest, /fx_version 'cerulean'/);
  assert.match(bundle.configLua, /Config\.ReportCommand = 'sqreport'/);
  assert.match(bundle.configLua, /Config\.CollectRawIdentifiers = false/);
  assert.match(bundle.serverLua, /PerformHttpRequest/);
});

test('i18n dictionary provides both English and Arabic translations for core navigation', async () => {
  const { DICTIONARY, t } = await import('../src/lib/i18n.ts');
  const enKeys = Object.keys(DICTIONARY.en);
  for (const key of enKeys) {
    assert.ok(DICTIONARY.ar[key], `Missing Arabic translation for ${key}`);
  }
  assert.equal(t('ar', 'nav_home'), 'الرئيسية');
  assert.equal(t('en', 'nav_fixloop'), 'FIXLOOP');
});

test('Correlation similarity engine scores matching FiveM error signatures above unrelated text', async () => {
  const { jaccardSimilarity } = await import('../src/lib/correlation.ts');
  const high = jaccardSimilarity(
    'NUI:SetNuiFocus lock on trunk close cw-inventory-grid',
    'SetNuiFocus lock after closing vehicle trunk cw-inventory-grid'
  );
  const low = jaccardSimilarity(
    'NUI:SetNuiFocus lock on trunk close cw-inventory-grid',
    'Missing collision portal in Legion Square parking MLO'
  );
  assert.ok(high > 0.3, `Expected similarity > 0.3, got ${high}`);
  assert.ok(high > low, 'Matching signature must outscore unrelated error');
});

test('Platform types include all 17 ecosystem roles for unified multi-role identity', async () => {
  const { ALL_PLATFORM_ROLES } = await import('../src/types/platform.ts');
  assert.ok(ALL_PLATFORM_ROLES.includes('Player'));
  assert.ok(ALL_PLATFORM_ROLES.includes('Server Owner'));
  assert.ok(ALL_PLATFORM_ROLES.includes('Developer'));
  assert.ok(ALL_PLATFORM_ROLES.includes('3D Artist'));
  assert.ok(ALL_PLATFORM_ROLES.includes('Managed Provider'));
  assert.equal(ALL_PLATFORM_ROLES.length, 17);
});

test('Search relevance engine ranks exact primary matches higher and computes facets accurately', async () => {
  const { computeSearchRelevance, buildSearchFacets, matchesOptionalFilters } = await import('../src/lib/search.ts');
  const exact = computeSearchRelevance('Qbox', ['Qbox Core Server', 'qbox-server'], ['Arabic FiveM']);
  const partial = computeSearchRelevance('Qbox', ['Inventory Script'], ['Compatible with Qbox']);
  assert.ok(exact.score > partial.score, 'Exact primary match must outscore secondary match');

  const facets = buildSearchFacets([
    { entityType: 'Server', categoryKey: 'servers', id: 1, title: 'S1', subtitle: '', relevanceScore: 90, signals: [], tabTarget: 'servers' },
    { entityType: 'Server', categoryKey: 'servers', id: 2, title: 'S2', subtitle: '', relevanceScore: 80, signals: [], tabTarget: 'servers' },
    { entityType: 'Campaign', categoryKey: 'campaigns', id: 3, title: 'C1', subtitle: '', relevanceScore: 70, signals: [], tabTarget: 'creators' },
  ]);
  assert.equal(facets.find((f) => f.key === 'servers')?.count, 2);
  assert.equal(facets.find((f) => f.key === 'campaigns')?.count, 1);

  assert.equal(
    matchesOptionalFilters({ framework: 'Qbox', language: 'Arabic', status: 'operational' }, { framework: 'Qbox', language: 'Arabic' }),
    true
  );
  assert.equal(
    matchesOptionalFilters({ framework: 'ESX', language: 'English', status: 'operational' }, { framework: 'Qbox' }),
    false
  );
});

test('Activity Feed normalizer deduplicates, counts categories, and sorts newest-first', async () => {
  const { normalizeActivityItems } = await import('../src/lib/activity.ts');
  const { items, counts } = normalizeActivityItems([
    {
      id: 'a1',
      category: 'issues',
      eventType: 'issue_reported',
      title: 'Older issue',
      summary: 'Trunk NUI focus stuck',
      actorLabel: 'PlayerOne',
      entityType: 'Issue',
      entityId: '1',
      tabTarget: 'fixloop',
      createdAt: '2026-01-01T10:00:00.000Z',
    },
    {
      id: 'a1',
      category: 'issues',
      eventType: 'issue_reported',
      title: 'Older issue',
      summary: 'Duplicate ID should dedupe',
      actorLabel: 'PlayerOne',
      entityType: 'Issue',
      entityId: '1',
      tabTarget: 'fixloop',
      createdAt: '2026-01-01T10:00:00.000Z',
    },
    {
      id: 'a2',
      category: 'releases',
      eventType: 'resource_release',
      title: 'New release v2.5.0',
      summary: 'Fixes trunk close focus lock',
      actorLabel: 'DevUser',
      entityType: 'Release',
      entityId: '2',
      tabTarget: 'developers',
      createdAt: '2026-01-02T12:00:00.000Z',
    },
  ]);

  assert.equal(counts.all, 2);
  assert.equal(counts.issues, 1);
  assert.equal(counts.releases, 1);
  assert.equal(items[0].id, 'a2');
});

test('Analytics chart builders aggregate real issue statuses and server resource rows', async () => {
  const { buildIssueStatusDistribution, buildServerResourceComparisonRows } = await import('../src/lib/analytics.ts');
  const slices = buildIssueStatusDistribution([
    { status: 'New' },
    { status: 'Resolved' },
    { status: 'Resolved' },
  ]);
  assert.equal(slices.find((s) => s.label === 'Resolved')?.value, 2);
  assert.equal(slices.find((s) => s.label === 'New & Triage')?.value, 1);

  const srvRows = buildServerResourceComparisonRows([
    {
      id: 1,
      organizationId: null,
      ownerId: 1,
      name: 'Horizon Arabia RP',
      slug: 'horizon-arabia-rp',
      description: '',
      region: 'EU',
      language: 'Arabic',
      framework: 'Qbox',
      artifactVersion: '10482',
      availability: 'operational',
      publicStatusEnabled: true,
      publicDiagnosticsOptIn: true,
      discordUrl: null,
      websiteUrl: null,
      cfxCode: null,
      reportCommand: '/sqreport',
      anonymousReportingEnabled: true,
      publicIssuesEnabled: true,
      cpuUsage: 42,
      memoryUsage: 65,
      diskUsage: 38,
      networkLatencyMs: 28,
      uptimePercent: '99.9',
      backupStatus: 'daily',
      monitoringConnected: true,
      maintenanceNote: null,
      isDemoData: true,
      lastDiagnosticAt: null,
    },
  ]);
  assert.equal(srvRows.length, 1);
  assert.equal(srvRows[0].values[0].value, 42);
  assert.equal(srvRows[0].values[1].value, 65);
});

test('FiveM resource generator embeds private IngestKey, endpoint, and heartbeat thread', async () => {
  const { generateFiveMResourceBundle } = await import('../src/lib/fivem-resource.ts');
  const bundle = generateFiveMResourceBundle({
    serverSlug: 'al-nakhla-rp',
    serverId: 42,
    command: '/bug',
    endpointUrl: 'https://sidequest.example/',
    ingestKey: 'sqk_live_secret_12345',
  });

  assert.match(bundle.serverConfigLua, /ServerConfig\.IngestEndpoint = 'https:\/\/sidequest\.example\/api\/integrations\/fivem'/);
  assert.match(bundle.serverConfigLua, /ServerConfig\.IngestKey = 'sqk_live_secret_12345'/);
  assert.doesNotMatch(bundle.configLua, /sqk_live_secret_12345/);
  assert.match(bundle.serverLua, /action = 'heartbeat'/);
  assert.match(bundle.serverLua, /\['x-sidequest-key'\] = key/);
});

test('OAuth state & session tokens sign, verify, reject tampering, and build valid authorize URLs', async () => {
  const {
    encodeSignedState,
    decodeSignedState,
    encodeSessionCookie,
    decodeSessionCookie,
    buildOAuthAuthorizeUrl,
  } = await import('../src/lib/oauth.ts');

  const stateToken = encodeSignedState({
    provider: 'discord',
    mode: 'signin',
    origin: 'https://sidequest.example',
    roles: ['Server Owner', 'Player'],
    activeWorkspace: 'server_os',
    exp: Date.now() + 60_000,
    nonce: 'nonce-abc',
  });
  const decodedState = decodeSignedState(stateToken);
  assert.ok(decodedState);
  assert.equal(decodedState.provider, 'discord');
  assert.equal(decodedState.mode, 'signin');
  assert.deepEqual(decodedState.roles, ['Server Owner', 'Player']);

  // Tampered signature must fail
  assert.equal(decodeSignedState(`${stateToken}tampered`), null);

  const sessionToken = encodeSessionCookie({
    uid: 'discord:12345',
    userId: 9,
    provider: 'discord',
    exp: Date.now() + 60_000,
  });
  const decodedSession = decodeSessionCookie(sessionToken);
  assert.ok(decodedSession);
  assert.equal(decodedSession.userId, 9);
  assert.equal(decodeSessionCookie('invalid.token'), null);

  const authUrl = new URL(
    buildOAuthAuthorizeUrl({
      provider: 'github',
      clientId: 'gh_client_123',
      redirectUri: 'https://sidequest.example/auth/github/callback',
      state: stateToken,
    })
  );
  assert.equal(authUrl.origin, 'https://github.com');
  assert.equal(authUrl.searchParams.get('client_id'), 'gh_client_123');
  assert.equal(authUrl.searchParams.get('state'), stateToken);
});

test('Clip Studio SRT helper normalizes timestamps and formats dynamic bilingual SRT cues', async () => {
  const { normalizeSrtTimestamp, defaultCaptionsForLanguage, formatSrtFromCues } = await import('../src/lib/clips.ts');

  assert.equal(normalizeSrtTimestamp('00:01:12'), '00:01:12,000');
  assert.equal(normalizeSrtTimestamp('01:12.500'), '00:01:12,500');
  assert.equal(normalizeSrtTimestamp('invalid-ts'), '00:00:00,000');
  assert.equal(normalizeSrtTimestamp('00:01:12.500'), '00:01:12,500');

  const cues = defaultCaptionsForLanguage('Arabic & English Subtitles', 'Drift Run');
  assert.equal(cues.length, 2);
  const srt = formatSrtFromCues(cues);
  assert.match(srt, /1\n00:00:00,000 --> 00:00:04,500\nDrift Run \| لحظة مميزة/);
  assert.match(srt, /2\n00:00:04,500 --> 00:00:09,000/);
});

test('resolveRequestOrigin ignores MY_APP_URL placeholder and respects forwarded proxy host', async () => {
  const { resolveRequestOrigin, getProviderCallbackUrls, DEV_APP_URL } = await import('../src/lib/oauth.ts');
  const headers = new Headers({
    'x-forwarded-host': 'ais-pre-qw367as2f774t6grbo7pnw-441981771031.europe-west3.run.app',
    'x-forwarded-proto': 'https',
  });
  assert.equal(
    resolveRequestOrigin({ headers }, 'MY_APP_URL'),
    'https://ais-pre-qw367as2f774t6grbo7pnw-441981771031.europe-west3.run.app'
  );
  assert.equal(
    resolveRequestOrigin({ headers: new Headers(), nextUrl: { origin: DEV_APP_URL } }, ''),
    DEV_APP_URL
  );
  const urls = getProviderCallbackUrls('discord');
  assert.match(urls.development, /\/auth\/discord\/callback$/);
  assert.match(urls.shared, /\/auth\/discord\/callback$/);
});

test('Integration utilities validate webhooks, normalize GitHub slugs, parse automation rules, evaluate server stacks, and export FIXLOOP Markdown', async () => {
  const {
    normalizeRepoSlug,
    isValidDiscordWebhookUrl,
    maskDiscordWebhookUrl,
    parseAutomationRules,
    serializeAutomationRules,
    evaluateServerStackAdvisories,
    mapTwitchClipToStudioDraft,
    formatFixloopMarkdownReport,
  } = await import('../src/lib/integration-utils.ts');

  assert.equal(normalizeRepoSlug('https://github.com/Qbox-project/qbx_core.git'), 'Qbox-project/qbx_core');
  assert.equal(normalizeRepoSlug('owner/repo-name'), 'owner/repo-name');
  assert.equal(normalizeRepoSlug('invalid'), null);

  assert.equal(isValidDiscordWebhookUrl('https://discord.com/api/webhooks/123456789/abcdef_123456'), true);
  assert.equal(isValidDiscordWebhookUrl('https://example.com/webhooks/123'), false);
  assert.match(maskDiscordWebhookUrl('https://discord.com/api/webhooks/123456789/abcdef_123456'), /\/••••••••$/);

  const rules = parseAutomationRules(serializeAutomationRules({ twitch_go_live: true, fixloop_critical: false }));
  assert.equal(rules.twitch_go_live, true);
  assert.equal(rules.fixloop_critical, false);
  assert.equal(rules.server_status_change, true);

  const advisory = evaluateServerStackAdvisories({
    server: { id: 1, framework: 'Qbox', artifactVersion: '10482' },
    serverResources: [
      {
        id: 10,
        serverId: 1,
        resourceId: 5,
        resourceName: 'cw-inventory-grid',
        declaredVersion: '2.4.0',
        framework: 'Qbox',
        installSource: 'Verified',
        status: 'active',
      },
    ],
    resources: [
      {
        id: 5,
        developerId: 2,
        organizationId: null,
        name: 'cw-inventory-grid',
        slug: 'cw-inventory-grid',
        description: null,
        currentVersion: '2.5.0',
        releaseChannel: 'stable',
        frameworkCompatibility: ['Qbox'],
        artifactCompatibility: '10482',
        dependencies: [],
        requirements: null,
        installGuide: null,
        configGuide: null,
        officialAcquisitionUrl: null,
        documentationUrl: null,
        supportUrl: null,
        githubRepo: 'dev/cw-inventory-grid',
        githubLinked: true,
        isDemoData: false,
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    ],
    compatibilityTests: [
      {
        id: 1,
        resourceId: 5,
        testedByUserId: 2,
        serverId: 1,
        framework: 'Qbox',
        frameworkVersion: '1.0',
        fivemArtifact: '10482',
        databaseEngine: 'oxmysql',
        dependencies: [],
        testScenario: 'trunk test',
        checks: { startup: 'pass' },
        status: 'Tested and Passed',
        notes: null,
        testedAt: '2026-01-01T00:00:00.000Z',
      },
    ],
    issues: [],
  });
  assert.equal(advisory.warningCount, 1);
  assert.equal(advisory.rows[0].versionOutdated, true);

  const draft = mapTwitchClipToStudioDraft({
    id: 'clip1',
    title: 'Legion Drift',
    url: 'https://clips.twitch.tv/LegionDrift',
    broadcaster_name: 'KairoRP',
    duration: 42,
  });
  assert.equal(draft.endTime, '00:00:42');
  assert.equal(draft.captions.length, 2);

  const md = formatFixloopMarkdownReport({
    issue: {
      id: 99,
      referenceCode: 'FX-1099',
      trackingToken: 'trk_abc',
      serverId: 1,
      resourceId: 5,
      resourceName: 'cw-inventory-grid',
      resourceVersion: '2.4.0',
      framework: 'Qbox',
      fivemArtifact: '10482',
      clusterId: null,
      reporterUserId: 1,
      reporterLabel: 'Player',
      isAnonymous: false,
      isPublic: true,
      category: 'NUI',
      title: 'Trunk Focus Lock',
      description: 'Focus stays locked after trunk close.',
      reproductionSteps: '1. Open trunk\n2. Close trunk',
      mapLocation: null,
      errorSignature: 'SetNuiFocus lock',
      evidenceUrls: [],
      priority: 'high',
      status: 'Confirmed',
      assignedStaffId: null,
      assignedDeveloperId: null,
      duplicateOfIssueId: null,
      resolutionDeadline: null,
      githubIssueUrl: null,
      fixVerificationState: 'unverified',
      sourceChannel: 'web',
      isDemoData: false,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    },
  });
  assert.match(md, /# \[FX-1099\] Trunk Focus Lock/);
  assert.match(md, /SetNuiFocus lock/);
});

test('FiveM parser and developer toolkit functions parse traces, generate manifests, compile changelogs, detect resmon regression, track drift, and tally DB ledger', async () => {
  const {
    parseFivemConsoleError,
    generateFxManifestAndVersionCheck,
    compileKeepAChangelog,
    evaluateResmonRegression,
    evaluateDependencyDrift,
    computeContributionLedger,
  } = await import('../src/lib/fivem-parser.ts');

  const parsed = parseFivemConsoleError(
    '[script:cw-inventory-grid] SCRIPT ERROR: @cw-inventory-grid/client/nui.lua:142: Uncaught TypeError NUI focus lock on qbx_core'
  );
  assert.equal(parsed.resourceName, 'cw-inventory-grid');
  assert.equal(parsed.lineNumber, 142);
  assert.equal(parsed.frameworkHint, 'Qbox');
  assert.equal(parsed.suggestedCategory, 'UI and NUI problems');
  assert.equal(parsed.suggestedPriority, 'high');

  const manifest = generateFxManifestAndVersionCheck({
    name: 'cw-inventory-grid',
    slug: 'cw-inventory-grid',
    version: '2.5.0',
    dependencies: ['ox_lib', 'oxmysql'],
    manifestApiOrigin: 'https://sidequest.example/',
  });
  assert.match(manifest.fxmanifest, /lua54 'yes'/);
  assert.match(manifest.fxmanifest, /@ox_lib\/init\.lua/);
  assert.match(manifest.versionCheckLua, /\/api\/resources\?manifest=cw-inventory-grid/);

  const mdChangelog = compileKeepAChangelog({
    resourceName: 'cw-inventory-grid',
    version: '2.5.0',
    channel: 'stable',
    fixedIssues: [{ referenceCode: 'SQ-1041', title: 'Cursor stuck on trunk close', category: 'UI and NUI problems' }],
    breakingNote: 'Requires ox_lib >= 3.20',
  });
  assert.match(mdChangelog, /## \[2\.5\.0\]/);
  assert.match(mdChangelog, /\*\*SQ-1041\*\*/);
  assert.match(mdChangelog, /### Breaking Changes/);

  const regEval = evaluateResmonRegression([
    {
      releaseVersion: '2.5.0',
      framework: 'Qbox',
      playerCount: 64,
      clientIdleMs: '0.06',
      clientActiveMs: '0.18',
      serverTickMs: '0.04',
      sqlQueriesPerMin: 20,
      memoryKb: 2200,
    },
    {
      releaseVersion: '2.4.0',
      framework: 'Qbox',
      playerCount: 64,
      clientIdleMs: '0.02',
      clientActiveMs: '0.10',
      serverTickMs: '0.03',
      sqlQueriesPerMin: 18,
      memoryKb: 2000,
    },
  ]);
  assert.equal(regEval.status, 'regression');
  assert.equal(regEval.idleDeltaPercent, 200);

  const drift = evaluateDependencyDrift({
    resourceName: 'cw-inventory-grid',
    latestVersion: '2.5.0',
    serverResources: [
      { serverId: 1, resourceName: 'cw-inventory-grid', declaredVersion: '2.4.0', framework: 'Qbox' },
      { serverId: 2, resourceName: 'cw-inventory-grid', declaredVersion: '2.5.0', framework: 'QBCore' },
    ],
    servers: [
      { id: 1, name: 'Horizon Arabia' },
      { id: 2, name: 'Desert RP' },
    ],
  });
  assert.equal(drift.rows.length, 2);
  assert.equal(drift.outdatedCount, 1);

  const ledger = computeContributionLedger({
    userId: 7,
    issues: [
      { reporterUserId: 7, isAnonymous: false },
      { reporterUserId: 7, isAnonymous: true },
    ],
    fixVerifications: [{ verifierUserId: 7 }, { verifierUserId: 7 }],
    compatibilityTests: [{ testedByUserId: 7 }],
    benchmarks: [{ testedByUserId: 7 }],
    resources: [{ developerId: 7 }],
    credentials: [{ userId: 7, status: 'active' }],
    communityCount: 3,
  });
  assert.equal(ledger.issuesReported, 1);
  assert.equal(ledger.fixesVerified, 2);
  assert.equal(ledger.compatTestsRun, 1);
  assert.equal(ledger.resmonBenchmarksLogged, 1);
  assert.equal(ledger.resourcesMaintained, 1);
  assert.equal(ledger.totalVerifiedActions, 6);
});

test('OAuth state preserves registration preferences and renderOAuthCallbackHtml escapes HTML error payloads', async () => {
  const { encodeSignedState, decodeSignedState, renderOAuthCallbackHtml } = await import('../src/lib/oauth.ts');

  const signed = encodeSignedState({
    provider: 'github',
    mode: 'signin',
    origin: 'https://sidequest.example',
    roles: ['Server Owner', 'Developer'],
    activeWorkspace: 'server_os',
    displayName: 'Nadia Dev',
    handle: 'nadiadev',
    frameworks: ['Qbox', 'ox_lib'],
    languages: ['Arabic', 'English'],
    starterWorkspaceName: 'Oasis RP Dev',
    locale: 'ar',
    exp: Date.now() + 60_000,
    nonce: 'nonce-reg-1',
  });
  const parsed = decodeSignedState(signed);
  assert.ok(parsed);
  assert.deepEqual(parsed.frameworks, ['Qbox', 'ox_lib']);
  assert.deepEqual(parsed.languages, ['Arabic', 'English']);
  assert.equal(parsed.starterWorkspaceName, 'Oasis RP Dev');
  assert.equal(parsed.locale, 'ar');

  const html = renderOAuthCallbackHtml({
    ok: false,
    provider: 'discord',
    mode: 'signin',
    error: '<script>alert("xss")</script>',
  });
  assert.doesNotMatch(html, /<script>alert\("xss"\)<\/script>/);
  assert.match(html, /&lt;script&gt;alert\(&quot;xss&quot;\)&lt;\/script&gt;/);
});

test('Handle normalizer, hex color validator, portfolio link sanitizer, and FIXLOOP CSV exporter behave accurately', async () => {
  const {
    normalizeUserHandle,
    isValidHexColor,
    sanitizePortfolioLinks,
    formatFixloopCsvExport,
  } = await import('../src/lib/integration-utils.ts');

  assert.equal(normalizeUserHandle('@Kairo_RP'), 'kairo_rp');
  assert.equal(normalizeUserHandle('ab'), null);
  assert.equal(normalizeUserHandle('bad handle!'), null);

  assert.equal(isValidHexColor('#2563EB'), true);
  assert.equal(isValidHexColor('2563EB'), false);

  const sanitized = sanitizePortfolioLinks([
    { label: 'GitHub', url: 'https://github.com/sidequest' },
    { label: 'Bad JS', url: 'javascript:alert(1)' },
    { label: '', url: 'https://example.com' },
  ]);
  assert.equal(sanitized.length, 1);
  assert.equal(sanitized[0].label, 'GitHub');

  const csv = formatFixloopCsvExport([
    {
      id: 1,
      referenceCode: 'SQ-1041',
      trackingToken: 'trk_1',
      serverId: 1,
      resourceId: 1,
      resourceName: 'cw-inventory-grid',
      resourceVersion: '2.4.0',
      framework: 'Qbox',
      fivemArtifact: '10482',
      clusterId: null,
      reporterUserId: 1,
      reporterLabel: 'Kairo',
      isAnonymous: false,
      isPublic: true,
      category: 'UI and NUI problems',
      title: 'Cursor stuck, "trunk" close',
      description: 'desc',
      reproductionSteps: null,
      mapLocation: null,
      errorSignature: 'SetNuiFocus lock',
      evidenceUrls: [],
      priority: 'high',
      status: 'Investigating',
      assignedStaffId: null,
      assignedDeveloperId: null,
      duplicateOfIssueId: null,
      resolutionDeadline: null,
      githubIssueUrl: null,
      fixVerificationState: 'unverified',
      sourceChannel: 'web',
      isDemoData: false,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    },
  ]);
  assert.match(csv, /^referenceCode,status,priority/);
  assert.match(csv, /"Cursor stuck, ""trunk"" close"/);
});

test('crypto-vault encrypts/decrypts AES-256-GCM, verifies PKCE S256, and rejects tampered upload tokens', async () => {
  const {
    encryptSecret,
    decryptSecret,
    hashToken,
    generatePrefixedSecret,
    verifyPkceS256,
    createSignedUploadToken,
    verifySignedUploadToken,
  } = await import('../src/lib/crypto-vault.ts');
  const crypto = await import('node:crypto');

  const secret = 'ya29.real_refresh_token_sample_99182';
  const encrypted = encryptSecret(secret);
  assert.ok(encrypted.startsWith('enc:v1:'));
  assert.notEqual(encrypted, secret);
  assert.equal(decryptSecret(encrypted), secret);

  // Tampering with GCM tag must throw
  const parts = encrypted.split(':');
  parts[3] = 'AAAA' + parts[3].slice(4);
  assert.throws(() => decryptSecret(parts.join(':')));

  // Prefix secret + hash consistency
  const generated = generatePrefixedSecret('sq_srv', 16);
  assert.ok(generated.plaintext.startsWith('sq_srv_'));
  assert.equal(hashToken(generated.plaintext), generated.keyHash);

  // PKCE S256 verification
  const verifier = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk_valid_43plus';
  const challenge = crypto.default.createHash('sha256').update(verifier, 'ascii').digest('base64url');
  assert.equal(verifyPkceS256(verifier, challenge), true);
  assert.equal(verifyPkceS256(verifier + 'tamper', challenge), false);

  // Signed upload token roundtrip + tampering rejection
  const token = createSignedUploadToken({
    userId: 7,
    assetProjectId: 42,
    version: '1.4.0',
    exp: Date.now() + 60_000,
    nonce: 'abc123',
  });
  const verified = verifySignedUploadToken(token);
  assert.equal(verified?.userId, 7);
  assert.equal(verified?.assetProjectId, 42);
  assert.equal(verifySignedUploadToken(token + 'x'), null);
});

test('rate-limit enforces sliding window ceilings cleanly', async () => {
  const { checkRateLimit } = await import('../src/lib/rate-limit.ts');
  const key = `test-bucket-${Date.now()}`;
  const r1 = await checkRateLimit(key, 2, 10_000);
  const r2 = await checkRateLimit(key, 2, 10_000);
  const r3 = await checkRateLimit(key, 2, 10_000);
  assert.equal(r1.allowed, true);
  assert.equal(r1.remaining, 1);
  assert.equal(r2.allowed, true);
  assert.equal(r2.remaining, 0);
  assert.equal(r3.allowed, false);
  assert.ok(r3.retryAfterSeconds >= 1);
});

test('FiveM resource bundle keeps server secret out of shared/client/NUI files and produces valid PKZIP', async () => {
  const { generateFiveMResourceBundle, buildFiveMResourceZip } = await import('../src/lib/fivem-resource.ts');
  const secretKey = 'sq_srv_unit_test_secret_9876543210';
  const bundle = generateFiveMResourceBundle({
    serverSlug: 'los-santos-test',
    serverId: 99,
    command: '/sqreport',
    endpointUrl: 'https://sidequest.example.com/',
    ingestKey: secretKey,
    framework: 'auto',
  });

  // Secret MUST exist in server_config.lua & server.cfg snippet
  assert.ok(bundle.serverConfigLua.includes(secretKey));
  assert.ok(bundle.serverCfgSnippet.includes(secretKey));

  // Secret MUST NEVER leak into shared config, client script, or NUI assets
  assert.equal(bundle.configLua.includes(secretKey), false);
  assert.equal(bundle.clientLua.includes(secretKey), false);
  assert.equal(bundle.htmlIndex.includes(secretKey), false);
  assert.equal(bundle.htmlJs.includes(secretKey), false);
  assert.ok(bundle.fxmanifest.includes("server_scripts {"));
  assert.ok(bundle.fxmanifest.includes("'server_config.lua'"));

  const zipBuf = buildFiveMResourceZip({
    serverSlug: 'los-santos-test',
    serverId: 99,
    command: 'sqreport',
    endpointUrl: 'https://sidequest.example.com',
    ingestKey: secretKey,
  });
  assert.equal(zipBuf.subarray(0, 2).toString('utf8'), 'PK');
  assert.ok(zipBuf.includes(Buffer.from('sidequest/fxmanifest.lua', 'utf8')));
});

test('OBS WebSocket v5 computeObsAuthString matches official Base64(SHA256(Base64(SHA256(pass+salt))+challenge)) spec', async () => {
  const { createRequire } = await import('node:module');
  const crypto = await import('node:crypto');
  const require = createRequire(import.meta.url);
  const { computeObsAuthString } = require('../packages/sidequest-obs-bridge/src/obs-ws-v5.js');

  const password = 'mySecretPassword';
  const salt = 'lM2abcSalt==';
  const challenge = 'Xy9Challenge==';
  const expectedSecret = crypto.default.createHash('sha256').update(password + salt, 'utf8').digest('base64');
  const expectedAuth = crypto.default.createHash('sha256').update(expectedSecret + challenge, 'utf8').digest('base64');

  assert.equal(computeObsAuthString(password, salt, challenge), expectedAuth);
});

test('YouTube helpers parse SRT/WebVTT cues, search timestamps, extract IDs, and verify HMAC OAuth state', async () => {
  const {
    parseCaptionsToCues,
    searchTranscriptCues,
    extractYoutubeVideoId,
    encodeYoutubeState,
    decodeYoutubeState,
  } = await import('../src/lib/youtube.ts');

  assert.equal(extractYoutubeVideoId('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(extractYoutubeVideoId('https://youtu.be/dQw4w9WgXcQ?t=42'), 'dQw4w9WgXcQ');
  assert.equal(extractYoutubeVideoId('https://www.youtube.com/shorts/dQw4w9WgXcQ'), 'dQw4w9WgXcQ');

  const sampleVtt = `WEBVTT

00:00:04.200 --> 00:00:08.000
Welcome to the FiveM NUI debugging tutorial.

00:01:15.000 --> 00:01:20.500
Here is how we fix SetNuiFocus lockups cleanly.`;

  const cues = parseCaptionsToCues(sampleVtt);
  assert.equal(cues.length, 2);
  assert.equal(cues[1].startSec, 75);
  assert.equal(cues[1].timecode, '01:15');

  const hits = searchTranscriptCues(
    [{ videoId: 'dQw4w9WgXcQ', videoTitle: 'FiveM Guide', cues }],
    'setnuifocus'
  );
  assert.equal(hits.length, 1);
  assert.equal(hits[0].watchUrl, 'https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=75s');

  const stateToken = encodeYoutubeState({
    userId: 3,
    origin: 'https://sidequest.example.com',
    redirectUri: 'https://sidequest.example.com/auth/youtube/callback',
    exp: Date.now() + 60_000,
    nonce: 'yt_nonce',
  });
  const decoded = decodeYoutubeState(stateToken);
  assert.equal(decoded?.userId, 3);
  assert.equal(decodeYoutubeState(stateToken + 'tamper'), null);
});

test('Static package archives in public/downloads exist and have valid ZIP signatures', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const expectedFiles = [
    'public/downloads/sidequest-fivem.zip',
    'public/downloads/sidequest-obs-bridge.zip',
    'public/downloads/sidequest-blender-extension.zip',
  ];
  for (const rel of expectedFiles) {
    const abs = path.default.resolve(process.cwd(), rel);
    assert.ok(fs.default.existsSync(abs), `Missing static package: ${rel}`);
    const head = fs.default.readFileSync(abs).subarray(0, 2).toString('utf8');
    assert.equal(head, 'PK', `${rel} must be a valid PKZIP archive`);
  }
});

test('Multi-env OAuth origin, youtube.readonly exclusions, and FiveM serverCfgSnippet parity hold', async () => {
  const { resolveRequestOrigin, SHARED_APP_URL, DEV_APP_URL } = await import('../src/lib/oauth.ts');
  const { YOUTUBE_READONLY_AUTHORIZED_OPS, YOUTUBE_READONLY_EXCLUDED_OPS } = await import('../src/lib/youtube.ts');
  const { generateFiveMResourceBundle } = await import('../src/lib/fivem-resource.ts');

  const sharedHeaders = new Headers({
    'x-forwarded-host': new URL(SHARED_APP_URL).host,
    'x-forwarded-proto': 'https',
  });
  assert.equal(resolveRequestOrigin({ headers: sharedHeaders }, DEV_APP_URL), SHARED_APP_URL);

  assert.ok(YOUTUBE_READONLY_AUTHORIZED_OPS.some((s) => s.includes('channels.list')));
  assert.ok(YOUTUBE_READONLY_EXCLUDED_OPS.some((s) => s.includes('captions.download')));

  const bundle = generateFiveMResourceBundle({
    serverSlug: 'parity-srv',
    serverId: 77,
    command: '/sqreport',
    endpointUrl: DEV_APP_URL,
    ingestKey: null,
  });
  assert.match(bundle.serverCfgSnippet, /set sidequest_server_id 77/);
  assert.match(bundle.serverCfgSnippet, /PASTE_YOUR_ONE_TIME_SIDEQUEST_API_KEY_HERE/);
  assert.match(bundle.serverLua, /getServerId\(\)/);
});

test('auditServerCfg detects load-order violations, duplicates, matches catalog, and redacts secrets', async () => {
  const { auditServerCfg } = await import('../src/lib/fivem-parser.ts');

  const rawSecret = 'sq_srv_super_secret_token_998877';
  const cfg = `
sv_hostname "Horizon Arabia RP"
sv_maxclients 128
onesync on
sv_enforceGameBuild 3095
set sv_licenseKey cfxk_REAL_SECRET_KEY_123456
set sq_api_key ${rawSecret}
ensure ox_inventory
ensure ox_lib
ensure oxmysql
ensure ox_lib
`;

  const result = auditServerCfg(cfg, [
    { id: 10, name: 'ox_inventory', currentVersion: '2.41.0' },
  ]);

  assert.equal(result.hostname, 'Horizon Arabia RP');
  assert.equal(result.maxClients, 128);
  assert.equal(result.onesync, 'on');
  assert.equal(result.gameBuild, '3095');
  assert.equal(result.secretsRedactedCount, 2);

  // Raw secrets must never appear anywhere in the returned audit payload
  const serialized = JSON.stringify(result);
  assert.equal(serialized.includes('cfxk_REAL_SECRET_KEY_123456'), false);
  assert.equal(serialized.includes(rawSecret), false);

  assert.ok(result.warnings.some((w) => w.code === 'SECRET_EXPOSED_IN_PASTE'));
  assert.ok(result.warnings.some((w) => w.code === 'LOAD_ORDER_VIOLATION'));
  assert.ok(result.warnings.some((w) => w.code === 'DUPLICATE_ENSURE'));
  assert.ok(result.warnings.some((w) => w.code === 'SIDEQUEST_NOT_ENSURED'));

  const inv = result.resources.find((r) => r.name === 'ox_inventory');
  assert.equal(inv?.matchedResourceId, 10);
  assert.equal(inv?.matchedVersion, '2.41.0');
});

test('validation helpers parse positive integers, reject javascript URLs, and sanitize evidence lists', async () => {
  const {
    parsePositiveInt,
    sanitizeHttpUrl,
    isSafeImageDataUrl,
    sanitizeEvidenceList,
  } = await import('../src/lib/validation.ts');

  assert.equal(parsePositiveInt('42'), 42);
  assert.equal(parsePositiveInt(0), null);
  assert.equal(parsePositiveInt(-5), null);
  assert.equal(parsePositiveInt('42abc'), null);

  assert.equal(sanitizeHttpUrl('https://github.com/sidequest'), 'https://github.com/sidequest');
  assert.equal(sanitizeHttpUrl('javascript:alert(1)'), null);
  assert.equal(sanitizeHttpUrl('ftp://files.example.com'), null);

  const validImgData = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ==';
  assert.equal(isSafeImageDataUrl(validImgData), true);
  assert.equal(isSafeImageDataUrl('data:text/html;base64,PHNjcmlwdD4='), false);

  const cleaned = sanitizeEvidenceList([
    validImgData,
    'javascript:evil()',
    'https://cdn.example.com/clip.png',
    validImgData,
  ]);
  assert.deepEqual(cleaned, [validImgData, 'https://cdn.example.com/clip.png']);
});

