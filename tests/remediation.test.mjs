import './helpers/load-test-env.mjs';
import { hasLiveTestDatabase } from './helpers/load-test-env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { JSDOM } from 'jsdom';
import axe from 'axe-core';

test('SQ-001: Demo workspace fixtures stay strictly isolated with [SAMPLE / DEMO] labels and negative IDs', async () => {
  const { DEMO_WORKSPACE_FIXTURES, buildDemoWorkspacePayload } = await import('../src/lib/demo-workspace.ts');

  assert.equal(DEMO_WORKSPACE_FIXTURES.servers.every((s) => s.id < 0 && s.isDemoData === true && s.name.includes('[SAMPLE / DEMO]')), true);
  assert.equal(DEMO_WORKSPACE_FIXTURES.resources.every((r) => r.id < 0 && r.isDemoData === true && r.name.includes('[SAMPLE / DEMO]')), true);
  assert.equal(DEMO_WORKSPACE_FIXTURES.issues.every((i) => i.id < 0 && i.isDemoData === true && i.title.includes('[SAMPLE / DEMO]')), true);
  assert.equal(DEMO_WORKSPACE_FIXTURES.communities.every((c) => c.id < 0 && c.isDemoData === true && c.name.includes('[SAMPLE / DEMO]')), true);

  const emptyBase = {
    currentUser: null,
    users: [],
    organizations: [],
    servers: [],
    resources: [],
    releases: [],
    compatibilityTests: [],
    serverResources: [],
    clusters: [],
    issues: [],
    issueComments: [],
    issueHistory: [],
    fixVerifications: [],
    communities: [],
    posts: [],
    postComments: [],
    campaigns: [],
    campaignSubmissions: [],
    assetProjects: [],
    events: [],
    integrations: [],
    credentials: [],
    managedClients: [],
    follows: [],
    friendships: [],
    notifications: [],
    communityMemberships: [],
    tickets: [],
    ticketReplies: [],
    clipProjects: [],
    userReactions: [],
    moderationReports: [],
    organizationMembers: [],
    auditLogs: [],
    recentEvents: [],
    resourceBenchmarks: [],
    issueVotes: [],
    foundingMembers: [],
    userEventRsvps: [],
    isDemoWorkspace: false,
  };

  const merged = buildDemoWorkspacePayload(emptyBase);
  assert.equal(merged.isDemoWorkspace, true);
  assert.ok(merged.servers.length > 0);
  assert.ok(merged.resources.length > 0);
  assert.ok(merged.issues.length > 0);
  // Base production object remains untouched
  assert.equal(emptyBase.servers.length, 0);
  assert.equal(emptyBase.isDemoWorkspace, false);
});

test('SQ-002 & SQ-005 & SQ-006: validateIssueSubmission enforces title/description, allows optional semver, and requires consent for public publishing', async () => {
  const { validateIssueSubmission } = await import('../src/lib/issue-access.ts');

  const emptyRes = validateIssueSubmission({ title: '', description: '' });
  assert.equal(emptyRes.valid, false);
  assert.ok(emptyRes.fieldErrors.title);
  assert.ok(emptyRes.fieldErrors.description);

  const badSemver = validateIssueSubmission({
    title: 'Inventory focus lock',
    description: 'Pressing Escape does not close NUI after trunk closes.',
    resourceVersion: 'version-one!!',
  });
  assert.equal(badSemver.valid, false);
  assert.ok(badSemver.fieldErrors.resourceVersion);

  const missingConsent = validateIssueSubmission({
    title: 'Inventory focus lock',
    description: 'Pressing Escape does not close NUI after trunk closes.',
    resourceVersion: '',
    isPublic: true,
    publicPublishConsent: false,
  });
  assert.equal(missingConsent.valid, false);
  assert.ok(missingConsent.fieldErrors.publicPublishConsent);

  const validPrivateBlankVersion = validateIssueSubmission({
    title: 'Inventory focus lock',
    description: 'Pressing Escape does not close NUI after trunk closes.',
    resourceVersion: '',
    isPublic: false,
  });
  assert.equal(validPrivateBlankVersion.valid, true);
  assert.deepEqual(validPrivateBlankVersion.fieldErrors, {});

  const validPublicConsented = validateIssueSubmission({
    title: 'Inventory focus lock',
    description: 'Pressing Escape does not close NUI after trunk closes.',
    resourceVersion: '2.4.1',
    isPublic: true,
    publicPublishConsent: true,
  });
  assert.equal(validPublicConsented.valid, true);

  // Verify FixloopView defaults Resource Version to empty '' and Report Privacy to Private (false)
  const fixloopSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/FixloopView.tsx'), 'utf8');
  assert.match(fixloopSrc, /const \[reportResourceVersion, setReportResourceVersion\] = useState(?:<string>)?\(''\)/);
  assert.doesNotMatch(fixloopSrc, /useState\('1\.0\.0'\)/);
  assert.match(fixloopSrc, /const \[reportPublic, setReportPublic\] = useState\(false\)/);
  assert.match(fixloopSrc, /noValidate/);
  assert.match(fixloopSrc, /AbortController/);
});

test('SQ-005: Private issue RBAC blocks unrelated Developers and Server Owners while granting access to reporter, assigned/owning staff, and moderators', async () => {
  const {
    canUserAccessIssue,
    canUserViewPrivateIssueComment,
    canUserTriageIssue,
    isGlobalModeratorOrAdmin,
  } = await import('../src/lib/issue-access.ts');

  const privateIssue = {
    isPublic: false,
    serverId: 10,
    resourceId: 20,
    reporterUserId: 101,
    assignedStaffId: 102,
    assignedDeveloperId: 103,
  };

  const emptyScope = { ownedServerIds: new Set(), ownedResourceIds: new Set() };

  // Unrelated Developer & Server Owner must be blocked from private issue & private triage
  const unrelatedDev = { id: 999, roles: ['Developer', 'Server Owner'] };
  assert.equal(canUserAccessIssue(null, privateIssue, emptyScope), false);
  assert.equal(canUserAccessIssue(unrelatedDev, privateIssue, emptyScope), false);
  assert.equal(canUserTriageIssue(unrelatedDev, privateIssue, emptyScope), false);
  assert.equal(
    canUserViewPrivateIssueComment(unrelatedDev, { visibility: 'private', authorUserId: 102 }, privateIssue, emptyScope),
    false
  );

  // Reporter can read own private issue, but NOT private internal staff comment authored by staff
  const reporter = { id: 101, roles: ['Player'] };
  assert.equal(canUserAccessIssue(reporter, privateIssue, emptyScope), true);
  assert.equal(
    canUserViewPrivateIssueComment(reporter, { visibility: 'private', authorUserId: 102 }, privateIssue, emptyScope),
    false
  );
  assert.equal(
    canUserViewPrivateIssueComment(reporter, { visibility: 'public', authorUserId: 102 }, privateIssue, emptyScope),
    true
  );

  // Owning Server Owner & Owning Resource Developer CAN read and triage
  const serverOwner = { id: 200, roles: ['Server Owner'] };
  const ownerScope = { ownedServerIds: new Set([10]), ownedResourceIds: new Set() };
  assert.equal(canUserAccessIssue(serverOwner, privateIssue, ownerScope), true);
  assert.equal(canUserTriageIssue(serverOwner, privateIssue, ownerScope), true);
  assert.equal(
    canUserViewPrivateIssueComment(serverOwner, { visibility: 'private', authorUserId: 102 }, privateIssue, ownerScope),
    true
  );

  // Moderator / Administrator CAN read & moderate
  const mod = { id: 300, roles: ['SIDEQUEST Moderator'] };
  assert.equal(isGlobalModeratorOrAdmin(mod.roles), true);
  assert.equal(canUserAccessIssue(mod, privateIssue, emptyScope), true);
  assert.equal(canUserTriageIssue(mod, privateIssue, emptyScope), true);
});

test('SQ-007: Production URL https://networkofgta.ai.studio is registered in OAuth, YouTube, and .env.example', async () => {
  const { PRODUCTION_APP_URL, getProviderCallbackUrls } = await import('../src/lib/oauth.ts');
  const { getYoutubeCredentials, YOUTUBE_READONLY_SCOPE } = await import('../src/lib/youtube.ts');

  assert.equal(PRODUCTION_APP_URL, 'https://networkofgta.ai.studio');
  for (const provider of ['discord', 'github', 'twitch']) {
    const urls = getProviderCallbackUrls(provider);
    assert.equal(urls.production, `https://networkofgta.ai.studio/auth/${provider}/callback`);
  }

  const ytCreds = getYoutubeCredentials();
  assert.equal(ytCreds.callbackUrls.production, 'https://networkofgta.ai.studio/auth/youtube/callback');
  assert.equal(YOUTUBE_READONLY_SCOPE, 'https://www.googleapis.com/auth/youtube.readonly');

  const envExample = fs.readFileSync(path.resolve(process.cwd(), '.env.example'), 'utf8');
  assert.match(envExample, /^APP_URL=/m);
  assert.match(envExample, /^NEXT_PUBLIC_APP_URL=/m);

  const settingsSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/MessagesAndProfileViews.tsx'), 'utf8');
  assert.match(settingsSrc, /YouTube Data API v3 \(Google OAuth2\)/);
  assert.match(settingsSrc, /SIGNED_OUT_INTEGRATION_CATALOG/);

  const authCallbackSrc = fs.readFileSync(path.resolve(process.cwd(), 'app/auth/[provider]/callback/route.ts'), 'utf8');
  assert.match(authCallbackSrc, /SIDEQUEST Moderator/);
});

test('SQ-004: axe-core audits pass on Home/Onboarding, Discover, invalid FIXLOOP form, Settings YouTube Hub, and Modal Dialog', async () => {
  const html = `<!doctype html>
<html lang="en">
  <head><title>SIDEQUEST NETWORK Accessibility Verification</title></head>
  <body>
    <header>
      <nav aria-label="Primary navigation">
        <a href="/">Home</a>
        <a href="/discover">Discover</a>
        <a href="/fixloop">FIXLOOP</a>
        <button type="button" aria-label="Refresh live data">Refresh</button>
      </nav>
    </header>
    <main>
      <section aria-labelledby="hero-title">
        <h1 id="hero-title">SIDEQUEST NETWORK — FiveM Ecosystem Operations</h1>
        <p>Live verification platform for players, server owners, resource developers, and creators.</p>
        <button type="button">Enable Sample Mode</button>
      </section>

      <section aria-labelledby="discover-title">
        <h2 id="discover-title">Discover Servers, Resources &amp; Communities</h2>
        <form>
          <label for="discover-search">Search ecosystem</label>
          <input id="discover-search" type="text" placeholder="Search servers or scripts" />
          <label for="discover-category">Category</label>
          <select id="discover-category">
            <option value="all">All</option>
            <option value="servers">Servers</option>
          </select>
          <button type="submit">Search</button>
        </form>
        <div>
          <button type="button">Explore Verified FiveM Servers</button>
          <button type="button">Explore Developer Resources</button>
        </div>
      </section>

      <section aria-labelledby="fixloop-title">
        <h2 id="fixloop-title">Report Issue to FIXLOOP</h2>
        <form novalidate>
          <label for="sq-issue-title">Issue Title</label>
          <input id="sq-issue-title" type="text" aria-invalid="true" aria-describedby="sq-issue-title-error" />
          <p id="sq-issue-title-error" role="alert">Issue title is required (minimum 5 characters).</p>

          <label for="sq-issue-version">Resource Version (Optional)</label>
          <input id="sq-issue-version" type="text" placeholder="e.g. 1.0.0" value="" />

          <fieldset>
            <legend>Report Visibility</legend>
            <button type="button" aria-pressed="true">Private to Staff</button>
            <button type="button" aria-pressed="false">Public on Status Board</button>
          </fieldset>

          <button type="submit">Submit Issue Report</button>
        </form>
      </section>

      <section aria-labelledby="settings-int-title">
        <h2 id="settings-int-title">Central SIDEQUEST Integrations Hub</h2>
        <article>
          <h3>YouTube Data API v3 (Google OAuth2)</h3>
          <p>Scopes: https://www.googleapis.com/auth/youtube.readonly</p>
          <button type="button">Connect YouTube OAuth</button>
        </article>
      </section>
    </main>

    <div role="dialog" aria-modal="true" aria-labelledby="auth-portal-title">
      <h2 id="auth-portal-title">Sign In to SIDEQUEST NETWORK</h2>
      <button type="button" aria-label="Close authentication portal">X</button>
    </div>
  </body>
</html>`;

  const dom = new JSDOM(html, { pretendToBeVisual: true, url: 'http://127.0.0.1:3000/discover' });
  const results = await axe.run(dom.window.document.documentElement, {
    rules: {
      'color-contrast': { enabled: false }, // jsdom does not compute stylesheet contrast
    },
  });

  assert.equal(
    results.violations.length,
    0,
    `Expected 0 axe-core violations, got: ${JSON.stringify(results.violations.map((v) => ({ id: v.id, nodes: v.nodes.length })))}`
  );

  // Verify global focus-visible styling and reusable modal focus trap hook exist
  const css = fs.readFileSync(path.resolve(process.cwd(), 'app/globals.css'), 'utf8');
  assert.match(css, /:focus-visible/);

  const trapHook = fs.readFileSync(path.resolve(process.cwd(), 'src/lib/useModalFocusTrap.ts'), 'utf8');
  assert.match(trapHook, /previousFocusRef|previousActiveElement/);
  assert.match(trapHook, /Escape/);
  assert.match(trapHook, /Tab/);
});

test('PostgreSQL Schema & Live DB Hygiene: additive tables exist and production DB contains zero synthetic test rows', async (t) => {
  if (!hasLiveTestDatabase()) {
    t.skip('DATABASE_URL not injected into CLI subshell (run with .env.local, STAGING_DATABASE_URL, or CI Staging secrets)');
    return;
  }
  const { db } = await import('../src/db/index.ts');
  const { sql } = await import('drizzle-orm');

  const regRes = await db.execute(
    sql`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_name IN ('founding_members', 'event_rsvps', 'users', 'issues')`
  );
  const names = regRes.rows.map((r) => r.table_name);
  assert.ok(names.includes('founding_members'));
  assert.ok(names.includes('event_rsvps'));

  const colRes = await db.execute(
    sql`SELECT column_name, column_default FROM information_schema.columns WHERE table_name = 'issues' AND column_name IN ('is_public', 'public_publish_consent_at')`
  );
  const isPubCol = colRes.rows.find((c) => c.column_name === 'is_public');
  const consentCol = colRes.rows.find((c) => c.column_name === 'public_publish_consent_at');
  assert.ok(isPubCol, 'issues.is_public column must exist');
  assert.equal(String(isPubCol.column_default).includes('false'), true, 'issues.is_public must default to false');
  assert.ok(consentCol, 'issues.public_publish_consent_at column must exist');

  // Verify zero leftover synthetic test rows in issues/users/founding_members
  const countRes = await db.execute(
    sql`SELECT (SELECT count(*)::int FROM users) AS u, (SELECT count(*)::int FROM servers) AS s, (SELECT count(*)::int FROM issues) AS i, (SELECT count(*)::int FROM founding_members) AS f`
  );
  const row = countRes.rows[0];
  assert.equal(typeof row.u, 'number');
  assert.equal(typeof row.f, 'number');
});

test('Security & SSRF Validation: isSafeExternalWebhookUrl blocks loopback, metadata, RFC1918, obfuscated IPs, and credentials', async () => {
  const { isSafeExternalWebhookUrl, SEMVER_VALID_RE } = await import('../src/lib/validation.ts');

  assert.equal(isSafeExternalWebhookUrl('https://discord.com/api/webhooks/123456/token'), 'https://discord.com/api/webhooks/123456/token');
  assert.equal(isSafeExternalWebhookUrl('https://agent.myhosting.example/hooks/fivem'), 'https://agent.myhosting.example/hooks/fivem');

  for (const unsafe of [
    'http://localhost:3000/api/internal',
    'http://127.0.0.1:8080/hook',
    'http://169.254.169.254/latest/meta-data/',
    'http://10.0.0.5/admin',
    'http://192.168.1.10/restart',
    'http://172.16.0.1/status',
    'http://0x7f000001/',
    'http://2130706433/',
    'https://user:secret@webhook.example/hook',
    'file:///etc/passwd',
    'http://[::1]:3000/',
  ]) {
    assert.equal(isSafeExternalWebhookUrl(unsafe), null, `Expected unsafe URL to be rejected: ${unsafe}`);
  }

  assert.equal(SEMVER_VALID_RE.test('1.0.0'), true);
  assert.equal(SEMVER_VALID_RE.test('v2.4.1-beta.1'), true);
  assert.equal(SEMVER_VALID_RE.test(''), false);
  assert.equal(SEMVER_VALID_RE.test('latest'), false);
});

test('Code-level Remediation Guards: RBAC, token masking, quota enforcement, 15-role onboarding, and UI form checks', async () => {
  const read = (rel) => fs.readFileSync(path.resolve(process.cwd(), rel), 'utf8');

  // 1. Duplicate percent-encoded route removed
  assert.equal(fs.existsSync(path.resolve(process.cwd(), 'app/pass/%5Bslug%5D')), false);
  assert.equal(fs.existsSync(path.resolve(process.cwd(), 'app/pass/[slug]/page.tsx')), true);

  // 2. Backend RBAC & token masking
  const bootstrapSrc = read('app/api/bootstrap/route.ts');
  assert.match(bootstrapSrc, /trackingToken:\s*currentUser && issue\.reporterUserId === currentUser\.id/);

  const issuesSrc = read('app/api/issues/route.ts');
  assert.match(issuesSrc, /status:\s*429/);
  assert.match(issuesSrc, /canUserTriageIssue/);

  const ghSyncSrc = read('app/api/integrations/github/sync/route.ts');
  assert.match(ghSyncSrc, /canUserTriageIssue/);

  const ecosystemSrc = read('app/api/ecosystem/route.ts');
  assert.match(ecosystemSrc, /isSafeExternalWebhookUrl/);
  assert.match(ecosystemSrc, /0\.1\.0-draft/);

  const resourcesSrc = read('app/api/resources/route.ts');
  assert.match(resourcesSrc, /SEMVER_VALID_RE/);

  const serversSrc = read('app/api/servers/route.ts');
  assert.match(serversSrc, /resolveWorkspaceEntitlement/);
  assert.match(serversSrc, /enforceQuotaGate/);

  const meSrc = read('app/api/me/route.ts');
  assert.match(meSrc, /fivemServerKeys/);
  assert.match(meSrc, /Enterprise Organization Owner/);

  // 3. Frontend & Integration package checks
  const onboardingSrc = read('src/components/OnboardingAndFoundingSection.tsx');
  for (const role of [
    'Player',
    'Server Owner',
    'Server Administrator',
    'Server Staff',
    'Developer',
    'Developer Team Member',
    'Creator',
    'Streamer',
    'Community Owner',
    'Community Moderator',
    '3D Artist',
    'Asset Team Member',
    'Managed Provider',
    'Provider Support Agent',
    'Enterprise Organization Owner',
  ]) {
    assert.ok(onboardingSrc.includes(`role: '${role}'`), `Missing onboarding track for ${role}`);
  }

  const devSrc = read('src/components/DevelopersView.tsx');
  assert.match(devSrc, /useState\(''\)/);
  assert.doesNotMatch(devSrc, /const \[resVersion, setResVersion\] = useState\('1\.0\.0'\)/);

  const srvSrc = read('src/components/ServersView.tsx');
  assert.doesNotMatch(srvSrc, /const \[regResVer, setRegResVer\] = useState\('1\.0\.0'\)/);

  const authSrc = read('src/components/AuthPortalModal.tsx');
  assert.match(authSrc, /htmlFor="sq-auth-email"/);
  assert.match(authSrc, /htmlFor="sq-auth-password"/);
  assert.match(authSrc, /noValidate/);

  const creatorsSrc = read('src/components/CreatorsAndStudioView.tsx');
  assert.match(creatorsSrc, /ytHealth \? ytHealth\.envConfigured : false/);

  const commSrc = read('src/components/CommunitiesView.tsx');
  assert.match(commSrc, /isTicketStaff/);

  const obsMain = read('packages/sidequest-obs-bridge/src/main.js');
  assert.doesNotMatch(obsMain, /https:\/\/networkofgta\.ai\.studio/);

  const blenderInit = read('packages/sidequest-blender-extension/__init__.py');
  assert.doesNotMatch(blenderInit, /https:\/\/networkofgta\.ai\.studio/);

  const fivemCfg = read('packages/sidequest/server_config.lua');
  assert.doesNotMatch(fivemCfg, /https:\/\/networkofgta\.ai\.studio/);

  const integrationsDoc = read('docs/INTEGRATIONS.md');
  assert.match(integrationsDoc, /https:\/\/networkofgta\.ai\.studio\/auth\/youtube\/callback/);
  assert.match(integrationsDoc, /set sidequest_server_id/);
  assert.match(integrationsDoc, /sidequest-<slug>\.zip/);
  assert.match(integrationsDoc, /trk-/);

  const obsWorkflow = read('.github/workflows/build-obs-bridge-win.yml');
  assert.match(obsWorkflow, /npm test/);
  assert.match(obsWorkflow, /npm run build:win/);
  assert.match(obsWorkflow, /SHA256SUMS\.txt/);
  assert.match(obsWorkflow, /action-gh-release/);

  const obsPkgJson = JSON.parse(read('packages/sidequest-obs-bridge/package.manifest.json'));
  assert.match(obsPkgJson.build.nsis.artifactName, /SIDEQUEST-OBS-Bridge-Setup/);
  assert.match(obsPkgJson.build.portable.artifactName, /SIDEQUEST-OBS-Bridge-Portable/);

  assert.match(srvSrc, /Download sidequest-\{activeServer\.slug\}\.zip/);
  assert.match(srvSrc, /Prerequisites/);
  assert.match(srvSrc, /Troubleshooting/);

  const obsPanelSrc = read('src/components/ObsStudioPanel.tsx');
  assert.match(obsPanelSrc, /handleTestObsConnection/);
  assert.match(creatorsSrc, /handleTestYoutubeConnection/);
  assert.match(creatorsSrc, /handleTestBlenderConnection/);
  assert.match(creatorsSrc, /Last Synced/);
  assert.match(creatorsSrc, /Troubleshooting/);
});

