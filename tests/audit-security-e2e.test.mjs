import './helpers/load-test-env.mjs';
import { register } from 'node:module';
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { and, eq, inArray } from 'drizzle-orm';

register('./helpers/next-test-loader.mjs', import.meta.url);

const BASE_URL = process.env.TEST_BASE_URL || 'http://127.0.0.1:3000';

// ---------------------------------------------------------------------------
// 1. Unit Security & Regression PoCs
// ---------------------------------------------------------------------------

test('SEC-POC-01: oauth.ts explicit origin postMessage, XSS escaping, and host header anti-spoofing', async () => {
  const {
    encodeSessionCookie,
    decodeSessionCookie,
    renderOAuthCallbackHtml,
    resolveRequestOrigin,
  } = await import('../src/lib/oauth.ts');

  const payload = {
    uid: 'discord:999001',
    userId: 42,
    provider: 'discord',
    exp: Date.now() + 60_000,
    jti: crypto.randomBytes(12).toString('hex'),
  };
  const token = encodeSessionCookie(payload);
  const decoded = decodeSessionCookie(token);
  assert.ok(decoded);
  assert.equal(decoded.userId, 42);
  assert.equal(decoded.jti, payload.jti);

  // Tampering signature must fail verification
  const tampered = `${token.slice(0, -4)}AAAA`;
  assert.equal(decodeSessionCookie(tampered), null);

  // renderOAuthCallbackHtml must never broadcast with wildcard '*' and must escape XSS payloads
  const html = renderOAuthCallbackHtml({
    ok: false,
    provider: 'discord',
    mode: 'signin',
    error: '<script>alert(1)</script>',
    targetOrigin: 'https://networkofgta.ai.studio',
  });
  assert.ok(html.includes('var targetOrigin = "https://networkofgta.ai.studio";'));
  assert.ok(html.includes("new BroadcastChannel('sidequest_oauth_result')"));
  assert.doesNotMatch(html, /postMessage\([^,]+,\s*['"]\*['"]\)/);
  assert.doesNotMatch(html, /<script>alert\(1\)<\/script>/);
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));

  // Spoofed forwarded hosts with path/userinfo/backslash must fall back safely
  const spoofReq = {
    headers: new Headers({
      'x-forwarded-host': 'evil.com/@attacker.test',
      'x-forwarded-proto': 'https',
    }),
    nextUrl: { origin: 'https://networkofgta.ai.studio' },
  };
  const resolved = resolveRequestOrigin(spoofReq, 'https://networkofgta.ai.studio');
  assert.equal(resolved, 'https://networkofgta.ai.studio');

  // Container nginx forwards X-Forwarded-Proto: http for public Cloud Run hosts; must still resolve HTTPS
  const nginxHttpProtoReq = {
    headers: new Headers({
      host: 'localhost:3000',
      'x-forwarded-host': 'ais-dev-qw367as2f774t6grbo7pnw-441981771031.europe-west3.run.app',
      'x-forwarded-proto': 'http',
    }),
    nextUrl: { origin: 'http://localhost:3000' },
  };
  assert.equal(
    resolveRequestOrigin(nginxHttpProtoReq, 'MY_APP_URL'),
    'https://ais-dev-qw367as2f774t6grbo7pnw-441981771031.europe-west3.run.app'
  );

  // Custom platform domain Origin/Referer/clientOrigin overrides proxy-rewritten *.run.app host
  const customDomainOriginReq = {
    headers: new Headers({
      origin: 'https://networkofgta.ai.studio',
      'x-forwarded-host': 'ais-pre-qw367as2f774t6grbo7pnw-441981771031.europe-west3.run.app',
      'x-forwarded-proto': 'https',
    }),
    nextUrl: { origin: 'http://localhost:3000', searchParams: new URLSearchParams() },
  };
  assert.equal(resolveRequestOrigin(customDomainOriginReq, 'MY_APP_URL'), 'https://networkofgta.ai.studio');

  // www subdomain normalizes to canonical platform origin
  const wwwRefererReq = {
    headers: new Headers({
      referer: 'https://www.networkofgta.ai.studio/settings',
      'x-forwarded-host': 'ais-pre-qw367as2f774t6grbo7pnw-441981771031.europe-west3.run.app',
    }),
    nextUrl: { origin: 'http://localhost:3000', searchParams: new URLSearchParams() },
  };
  assert.equal(resolveRequestOrigin(wwwRefererReq, 'MY_APP_URL'), 'https://networkofgta.ai.studio');

  // Allowlisted clientOrigin query param works when proxy strips Origin/Referer, while untrusted clientOrigin/Origin is ignored
  const trustedClientParamReq = {
    headers: new Headers({
      host: 'localhost:3000',
      'x-forwarded-host': 'ais-pre-qw367as2f774t6grbo7pnw-441981771031.europe-west3.run.app',
    }),
    nextUrl: {
      origin: 'http://localhost:3000',
      searchParams: new URLSearchParams({ clientOrigin: 'https://networkofgta.ai.studio' }),
    },
  };
  assert.equal(resolveRequestOrigin(trustedClientParamReq, 'MY_APP_URL'), 'https://networkofgta.ai.studio');

  const untrustedHintReq = {
    headers: new Headers({
      origin: 'https://evil.example.com',
      referer: 'https://evil.example.com/phish',
      'x-forwarded-host': 'ais-pre-qw367as2f774t6grbo7pnw-441981771031.europe-west3.run.app',
    }),
    nextUrl: {
      origin: 'http://localhost:3000',
      searchParams: new URLSearchParams({ clientOrigin: 'https://evil.example.com' }),
    },
  };
  assert.equal(
    resolveRequestOrigin(untrustedHintReq, 'MY_APP_URL'),
    'https://ais-pre-qw367as2f774t6grbo7pnw-441981771031.europe-west3.run.app'
  );
});

test('SEC-POC-02: FiveM Lua config generation escapes embedded single quotes, newlines, and backslashes', async () => {
  const { generateFiveMResourceBundle } = await import('../src/lib/fivem-resource.ts');
  const bundle = generateFiveMResourceBundle({
    serverSlug: "evil' .. os.execute('id') .. '",
    serverId: 99,
    command: "sqreport'\nos.execute('whoami')\n--",
    endpointUrl: "https://networkofgta.ai.studio/api/'\n",
    ingestKey: "sq_live_test'\\secret",
    framework: 'auto',
  });

  // Ensure injected Lua code cannot break out of single-quoted string literals
  assert.ok(!bundle.configLua.includes("\nos.execute('whoami')"));
  assert.ok(bundle.configLua.includes("Config.ServerSlug = 'evil\\' .. os.execute(\\'id\\') .. \\''"));
  assert.ok(bundle.serverConfigLua.includes("sq_live_test\\'\\\\secret"));
});

test('SEC-POC-03: SSRF guard & safe JSON parser reject internal IPs, metadata endpoints, and malformed JSON', async () => {
  const { resolveAndVerifyExternalUrl, parseJsonBody } = await import('../src/lib/validation.ts');

  const ssrfTargets = [
    'http://127.0.0.1:8080/hook',
    'http://169.254.169.254/latest/meta-data/',
    'http://10.0.0.5/internal',
    'https://user:pass@example.com/hook',
    'ftp://example.com/file',
    'https://localhost/admin',
  ];

  for (const target of ssrfTargets) {
    const safeUrl = await resolveAndVerifyExternalUrl(target);
    assert.equal(safeUrl, null, `Expected SSRF block for ${target}`);
  }

  // parseJsonBody rejects malformed JSON and top-level arrays
  const badJsonReq = new Request('http://127.0.0.1:3000/api/test', {
    method: 'POST',
    body: '{bad',
    headers: { 'Content-Type': 'application/json' },
  });
  assert.equal(await parseJsonBody(badJsonReq), null);

  const arrayReq = new Request('http://127.0.0.1:3000/api/test', {
    method: 'POST',
    body: '[1,2,3]',
    headers: { 'Content-Type': 'application/json' },
  });
  assert.equal(await parseJsonBody(arrayReq), null);
});

test('SEC-POC-04: integrations-hub Discord OAuth scope precedence and Blender Python client SSRF/path-traversal guards', async () => {
  const { getProviderMeta } = await import('../src/lib/oauth.ts');
  const discordMeta = getProviderMeta('discord');
  assert.ok(discordMeta);
  assert.ok(Array.isArray(discordMeta.scopes) && discordMeta.scopes.length >= 3);
  const integrationsHubSrc = await import('node:fs').then((fs) =>
    fs.readFileSync('src/lib/integrations-hub.ts', 'utf8')
  );
  assert.ok(
    integrationsHubSrc.includes(
      "scopes: dOauth?.scopes?.length ? dOauth.scopes : discordCreds.configured ? ['identify', 'email', 'guilds'] : []"
    )
  );

  // Execute real Python unit assertions against packages/sidequest-blender-extension/api_client.py
  const pyOut = execFileSync(
    'python3',
    [
      '-c',
      `
import sys
sys.path.insert(0, "packages/sidequest-blender-extension")
import api_client

assert api_client.validate_sidequest_url("https://networkofgta.ai.studio") == "https://networkofgta.ai.studio"
assert api_client.validate_sidequest_url("http://127.0.0.1:3000/") == "http://127.0.0.1:3000/"

for bad in ["http://evil.example.com", "file:///etc/passwd", "javascript:alert(1)"]:
    raised = False
    try:
        api_client.validate_sidequest_url(bad)
    except RuntimeError:
        raised = True
    assert raised, f"Expected RuntimeError for {bad}"

assert api_client._sanitize_download_filename("../../etc/passwd") == "passwd"
assert api_client._sanitize_download_filename("my_asset v1.blend") == "my_asset_v1.blend"
assert "\\r" not in api_client._sanitize_header_token("foo\\r\\nInjected: bar")
print("BLENDER_PY_OK")
      `,
    ],
    { encoding: 'utf8' }
  );
  assert.match(pyOut, /BLENDER_PY_OK/);
});

// ---------------------------------------------------------------------------
// 2. Database-Backed In-Process Route Handler Security & Authorization E2E
// ---------------------------------------------------------------------------

test('SEC-E2E-05: Real DB + Route Handler multi-tenant isolation, RBAC, ban enforcement, session revocation, and malformed JSON', async (t) => {
  if (!process.env.DATABASE_URL) {
    t.skip('DATABASE_URL not configured in current environment');
    return;
  }
  const { db } = await import('../src/db/index.ts');
  const schema = await import('../src/db/schema.ts');
  const { encodeSessionCookie } = await import('../src/lib/oauth.ts');
  const { NextRequest } = await import('next/server');

  const bootstrapRoute = await import('../app/api/bootstrap/route.ts');
  const communitiesRoute = await import('../app/api/communities/route.ts');
  const issuesRoute = await import('../app/api/issues/route.ts');
  const serversRoute = await import('../app/api/servers/route.ts');
  const messagesRoute = await import('../app/api/messages/route.ts');
  const clipsRoute = await import('../app/api/clips/route.ts');
  const meRoute = await import('../app/api/me/route.ts');
  const logoutRoute = await import('../app/api/oauth/logout/route.ts');
  const ecosystemRoute = await import('../app/api/ecosystem/route.ts');
  const resourcesRoute = await import('../app/api/resources/route.ts');
  const socialRoute = await import('../app/api/social/route.ts');
  const statusRoute = await import('../app/api/integrations/status/route.ts');
  const obsRoute = await import('../app/api/integrations/obs/route.ts');
  const blenderRoute = await import('../app/api/integrations/blender/route.ts');

  const nonce = crypto.randomBytes(4).toString('hex');
  const createdUserIds = [];
  const createdCommunityIds = [];
  const createdIssueIds = [];
  const createdServerIds = [];
  const createdConvIds = [];
  const createdTicketIds = [];
  const createdClientIds = [];

  try {
    const [userA] = await db
      .insert(schema.users)
      .values({
        uid: `test_sec_a_${nonce}`,
        email: `sec-a-${nonce}@example.test`,
        displayName: 'Audit Owner A',
        handle: `audita_${nonce}`,
        playerPassSlug: `pass-audita-${nonce}`,
        roles: ['Server Owner', 'Developer'],
        activeWorkspace: 'server_owner',
      })
      .returning();
    createdUserIds.push(userA.id);

    const [userB] = await db
      .insert(schema.users)
      .values({
        uid: `test_sec_b_${nonce}`,
        email: `sec-b-${nonce}@example.test`,
        displayName: 'Audit Player B',
        handle: `auditb_${nonce}`,
        playerPassSlug: `pass-auditb-${nonce}`,
        roles: ['Player'],
        activeWorkspace: 'player',
      })
      .returning();
    createdUserIds.push(userB.id);

    const jtiA = `jti_a_${nonce}_${crypto.randomBytes(6).toString('hex')}`;
    const jtiB = `jti_b_${nonce}_${crypto.randomBytes(6).toString('hex')}`;
    const tokenA = encodeSessionCookie({
      uid: userA.uid,
      userId: userA.id,
      provider: 'discord',
      exp: Date.now() + 600_000,
      jti: jtiA,
    });
    const tokenB = encodeSessionCookie({
      uid: userB.uid,
      userId: userB.id,
      provider: 'discord',
      exp: Date.now() + 600_000,
      jti: jtiB,
    });

    const authHeaders = (tok, contentType = 'application/json') => ({
      Authorization: `Bearer sq_session:${tok}`,
      ...(contentType ? { 'Content-Type': contentType } : {}),
    });

    // A. Malformed JSON returns 400 across all protected & public JSON POST/PATCH endpoints
    const badJsonChecks = [
      [issuesRoute.POST, '/api/issues', 'POST', tokenA],
      [communitiesRoute.POST, '/api/communities', 'POST', tokenA],
      [ecosystemRoute.POST, '/api/ecosystem', 'POST', tokenA],
      [resourcesRoute.POST, '/api/resources', 'POST', tokenA],
      [socialRoute.POST, '/api/social', 'POST', tokenA],
      [messagesRoute.POST, '/api/messages', 'POST', tokenA],
      [serversRoute.POST, '/api/servers', 'POST', tokenA],
      [serversRoute.PATCH, '/api/servers', 'PATCH', tokenA],
      [meRoute.PATCH, '/api/me', 'PATCH', tokenA],
      [clipsRoute.POST, '/api/clips', 'POST', tokenA],
      [obsRoute.POST, '/api/integrations/obs', 'POST', tokenA],
      [blenderRoute.POST, '/api/integrations/blender', 'POST', tokenA],
      [statusRoute.POST, '/api/integrations/status', 'POST', tokenA],
    ];

    for (const [handler, urlPath, method, tok] of badJsonChecks) {
      const req = new NextRequest(`http://127.0.0.1:3000${urlPath}`, {
        method,
        headers: authHeaders(tok),
        body: '{invalid-json',
      });
      const res = await handler(req);
      assert.equal(res.status, 400, `Expected 400 for malformed JSON on ${method} ${urlPath}, got ${res.status}`);
    }

    // B. Seed private tenant entities owned by User A, verify User B cannot read them in /api/bootstrap
    const [privComm] = await db
      .insert(schema.communities)
      .values({
        name: `Private Audit Guild ${nonce}`,
        slug: `priv-guild-${nonce}`,
        description: 'Secret internal community',
        visibility: 'private',
        ownerId: userA.id,
        memberCount: 1,
      })
      .returning();
    createdCommunityIds.push(privComm.id);

    const [privTicket] = await db
      .insert(schema.tickets)
      .values({
        requesterId: userA.id,
        category: 'support',
        subject: `Secret Ticket ${nonce}`,
        description: 'Confidential staff ticket',
        staffNotes: 'TOP_SECRET_STAFF_NOTE',
        status: 'open',
      })
      .returning();
    createdTicketIds.push(privTicket.id);

    const [privManaged] = await db
      .insert(schema.managedClients)
      .values({
        ownerId: userA.id,
        clientName: `Secret Tenant ${nonce}`,
        agentWebhookUrl: 'https://example.com/secret-agent',
      })
      .returning();
    createdClientIds.push(privManaged.id);

    const [privIssue] = await db
      .insert(schema.issues)
      .values({
        referenceCode: `SQ-T${nonce.toUpperCase().slice(0, 4)}`,
        trackingToken: `trk_${nonce}_secret`,
        reporterUserId: userA.id,
        reporterLabel: userA.displayName,
        isPublic: false,
        category: 'Script Bug',
        title: `Private Issue ${nonce}`,
        description: 'Only User A and authorized triage staff should inspect this private report.',
      })
      .returning();
    createdIssueIds.push(privIssue.id);

    // User B fetches /api/bootstrap
    const bootResB = await bootstrapRoute.GET(
      new NextRequest('http://127.0.0.1:3000/api/bootstrap', {
        method: 'GET',
        headers: authHeaders(tokenB, ''),
      })
    );
    assert.equal(bootResB.status, 200);
    const bootB = await bootResB.json();
    assert.equal(bootB.communities.some((c) => c.id === privComm.id), false);
    assert.equal(bootB.tickets.some((t) => t.id === privTicket.id), false);
    assert.equal(bootB.managedClients.some((m) => m.id === privManaged.id), false);
    assert.equal(bootB.issues.some((i) => i.id === privIssue.id), false);
    assert.equal(JSON.stringify(bootB).includes('TOP_SECRET_STAFF_NOTE'), false);
    assert.equal(JSON.stringify(bootB).includes(`trk_${nonce}_secret`), false);

    // C. Banned community member cannot unban themselves via join_toggle (must return 403)
    const [pubComm] = await db
      .insert(schema.communities)
      .values({
        name: `Public Audit Guild ${nonce}`,
        slug: `pub-guild-${nonce}`,
        description: 'Public community for ban test',
        visibility: 'public',
        ownerId: userA.id,
        memberCount: 1,
      })
      .returning();
    createdCommunityIds.push(pubComm.id);

    await db.insert(schema.communityMembers).values({
      communityId: pubComm.id,
      userId: userB.id,
      role: 'member',
      status: 'banned',
    });

    const banToggleRes = await communitiesRoute.POST(
      new NextRequest('http://127.0.0.1:3000/api/communities', {
        method: 'POST',
        headers: authHeaders(tokenB),
        body: JSON.stringify({ action: 'join_toggle', communityId: pubComm.id }),
      })
    );
    assert.equal(banToggleRes.status, 403);

    // D. Unauthorized User B cannot modify User A's private issue (must return 403)
    const patchIssueRes = await issuesRoute.PATCH(
      new NextRequest('http://127.0.0.1:3000/api/issues', {
        method: 'PATCH',
        headers: authHeaders(tokenB),
        body: JSON.stringify({ issueId: privIssue.id, status: 'Resolved' }),
      })
    );
    assert.equal(patchIssueRes.status, 403);

    // E. Server availability allowlist check rejects invalid value with 400
    const [srvA] = await db
      .insert(schema.servers)
      .values({
        ownerId: userA.id,
        name: `Audit Server ${nonce}`,
        slug: `audit-srv-${nonce}`,
      })
      .returning();
    createdServerIds.push(srvA.id);

    const badAvailRes = await serversRoute.PATCH(
      new NextRequest('http://127.0.0.1:3000/api/servers', {
        method: 'PATCH',
        headers: authHeaders(tokenA),
        body: JSON.stringify({ serverId: srvA.id, availability: 'compromised' }),
      })
    );
    assert.equal(badAvailRes.status, 400);

    // F. Cross-conversation replyToId injection is rejected with 400 & mutual blocklist returns 403
    const [conv1] = await db
      .insert(schema.conversations)
      .values({ isGroup: false, creatorId: userA.id })
      .returning();
    const [conv2] = await db
      .insert(schema.conversations)
      .values({ isGroup: false, creatorId: userA.id })
      .returning();
    createdConvIds.push(conv1.id, conv2.id);

    await db.insert(schema.conversationMembers).values([
      { conversationId: conv1.id, userId: userA.id },
      { conversationId: conv1.id, userId: userB.id },
      { conversationId: conv2.id, userId: userA.id },
      { conversationId: conv2.id, userId: userB.id },
    ]);

    const [foreignMsg] = await db
      .insert(schema.messages)
      .values({
        conversationId: conv1.id,
        senderId: userA.id,
        body: 'Message inside conv1',
      })
      .returning();

    const crossReplyRes = await messagesRoute.POST(
      new NextRequest('http://127.0.0.1:3000/api/messages', {
        method: 'POST',
        headers: authHeaders(tokenA),
        body: JSON.stringify({
          action: 'send_message',
          conversationId: conv2.id,
          replyToId: foreignMsg.id,
          body: 'Cross conversation hijack attempt',
        }),
      })
    );
    assert.equal(crossReplyRes.status, 400);

    // Block User B on User A's safetyPrefs -> User B cannot send message in conv1
    await db
      .update(schema.users)
      .set({ safetyPrefs: { blockedUserIds: [userB.id], mutedUserIds: [], hiddenPostIds: [] } })
      .where(eq(schema.users.id, userA.id));

    const blockedMsgRes = await messagesRoute.POST(
      new NextRequest('http://127.0.0.1:3000/api/messages', {
        method: 'POST',
        headers: authHeaders(tokenB),
        body: JSON.stringify({
          action: 'send_message',
          conversationId: conv1.id,
          body: 'Blocked DM attempt',
        }),
      })
    );
    assert.equal(blockedMsgRes.status, 403);

    // G. Session JTI revocation on POST /api/oauth/logout immediately invalidates Bearer tokenB
    const logoutRes = await logoutRoute.POST(
      new NextRequest('http://127.0.0.1:3000/api/oauth/logout', {
        method: 'POST',
        headers: authHeaders(tokenB, ''),
      })
    );
    assert.equal(logoutRes.status, 200);

    const postLogoutMe = await meRoute.PATCH(
      new NextRequest('http://127.0.0.1:3000/api/me', {
        method: 'PATCH',
        headers: authHeaders(tokenB),
        body: JSON.stringify({ bio: 'Should be rejected after logout' }),
      })
    );
    assert.equal(postLogoutMe.status, 401);
  } finally {
    // Clean every test record cleanly so PostgreSQL returns to 0 test rows
    if (createdConvIds.length > 0) {
      await db.delete(schema.messages).where(inArray(schema.messages.conversationId, createdConvIds));
      await db.delete(schema.conversationMembers).where(inArray(schema.conversationMembers.conversationId, createdConvIds));
      await db.delete(schema.conversations).where(inArray(schema.conversations.id, createdConvIds));
    }
    if (createdIssueIds.length > 0) {
      await db.delete(schema.issueHistory).where(inArray(schema.issueHistory.issueId, createdIssueIds));
      await db.delete(schema.issueComments).where(inArray(schema.issueComments.issueId, createdIssueIds));
      await db.delete(schema.issues).where(inArray(schema.issues.id, createdIssueIds));
    }
    if (createdServerIds.length > 0) {
      await db.delete(schema.servers).where(inArray(schema.servers.id, createdServerIds));
    }
    if (createdCommunityIds.length > 0) {
      await db.delete(schema.communityMembers).where(inArray(schema.communityMembers.communityId, createdCommunityIds));
      await db.delete(schema.communities).where(inArray(schema.communities.id, createdCommunityIds));
    }
    if (createdTicketIds.length > 0) {
      await db.delete(schema.tickets).where(inArray(schema.tickets.id, createdTicketIds));
    }
    if (createdClientIds.length > 0) {
      await db.delete(schema.managedClients).where(inArray(schema.managedClients.id, createdClientIds));
    }
    if (createdUserIds.length > 0) {
      await db.delete(schema.authCredentials).where(inArray(schema.authCredentials.userId, createdUserIds));
      await db.delete(schema.auditLogs).where(inArray(schema.auditLogs.actorUserId, createdUserIds));
      await db.delete(schema.eventsLog).where(inArray(schema.eventsLog.actorId, createdUserIds));
      await db.delete(schema.users).where(inArray(schema.users.id, createdUserIds));
    }
  }
});

test('SEC-E2E-EMAIL: Supabase email auth privilege escalation guard, fail-closed 503 when unconfigured, and callback open-redirect guard', async () => {
  const { NextRequest } = await import('next/server');
  const emailAuthRoute = await import('../app/api/auth/email/route.ts');
  const callbackRoute = await import('../app/auth/supabase/callback/route.ts');

  const nonce = crypto.randomBytes(5).toString('hex');
  const testEmail = `sb-auth-${nonce}@example.test`;
  const testPassword = `SqPass_${nonce}_99`;

  // 1. Privileged role self-assignment during email registration is always blocked with 403
  const privRes = await emailAuthRoute.POST(
    new NextRequest('http://127.0.0.1:3000/api/auth/email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'register',
        email: testEmail,
        password: testPassword,
        registration: { roles: ['SIDEQUEST Administrator'] },
      }),
    })
  );
  assert.equal(privRes.status, 403);

  // 2. Callback rejects external / protocol-relative ?next= redirects (open-redirect guard)
  const cbRes = await callbackRoute.GET(
    new NextRequest('https://networkofgta.ai.studio/auth/supabase/callback?next=//evil.example.com')
  );
  const loc = cbRes.headers.get('location') || '';
  assert.equal(loc.includes('evil.example.com'), false);

  // 3. When Supabase Auth env vars are missing, email route fails closed with 503
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY) {
    const res503 = await emailAuthRoute.POST(
      new NextRequest('http://127.0.0.1:3000/api/auth/email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'register',
          email: testEmail,
          password: testPassword,
          registration: { displayName: `SB Auth ${nonce}`, roles: ['Developer'] },
        }),
      })
    );
    assert.equal(res503.status, 503);
  }
});

// ---------------------------------------------------------------------------
// 3. Live Local Staging HTTP E2E Checks (http://127.0.0.1:3000)
// ---------------------------------------------------------------------------

test('SEC-LIVE-06: Live Next.js HTTP staging health, fail-closed auth, OBS device takeover (409), FiveM telemetry NaN guard (400), and ZIP integrity', async (t) => {
  if (!process.env.DATABASE_URL) {
    t.skip('DATABASE_URL not configured in current environment');
    return;
  }
  let healthRes;
  try {
    healthRes = await fetch(`${BASE_URL}/api/health`, { signal: AbortSignal.timeout(4000) });
  } catch {
    t.skip(`Local server ${BASE_URL} not running during test invocation`);
    return;
  }

  assert.equal(healthRes.status, 200);
  const healthJson = await healthRes.json();
  assert.equal(healthJson.ok, true);
  assert.equal(healthJson.service, 'sidequest-network');

  // Unauthenticated access to private mutations returns 401
  const failClosedEndpoints = [
    ['/api/me', 'PATCH', { bio: 'x' }],
    ['/api/messages', 'POST', { action: 'create_conversation' }],
    ['/api/clips', 'POST', { title: 'x' }],
    ['/api/servers', 'POST', { name: 'x' }],
    ['/api/communities', 'POST', { action: 'create_community', name: 'x' }],
    ['/api/issues', 'PATCH', { issueId: 1, status: 'Resolved' }],
  ];
  for (const [pathUrl, method, body] of failClosedEndpoints) {
    const res = await fetch(`${BASE_URL}${pathUrl}`, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    assert.equal(res.status, 401, `Expected 401 on unauthenticated ${method} ${pathUrl}, got ${res.status}`);
  }

  // Live malformed JSON -> 400 on anonymous-capable POST endpoints
  for (const pathUrl of ['/api/issues', '/api/integrations/obs/pair']) {
    const badRes = await fetch(`${BASE_URL}${pathUrl}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{bad',
    });
    assert.equal(badRes.status, 400, `Expected 400 on malformed JSON ${pathUrl}`);
  }

  // Live HTTP ZIP downloads & verification of hardened contents
  for (const zipUrl of [
    '/downloads/sidequest-fivem.zip',
    '/downloads/sidequest-blender-extension.zip',
    '/api/integrations/fivem/download',
    '/api/integrations/blender/extension-download',
    '/api/integrations/obs/download',
  ]) {
    const res = await fetch(`${BASE_URL}${zipUrl}`);
    assert.equal(res.status, 200, `Expected 200 on ${zipUrl}, got ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    assert.equal(buf[0], 0x50, `Invalid ZIP header byte 0 on ${zipUrl}`);
    assert.equal(buf[1], 0x4b, `Invalid ZIP header byte 1 on ${zipUrl}`);
  }

  // Live HTTP OBS Bridge takeover protection (409) & FiveM NaN rejection (400) backed by PostgreSQL
  const { db } = await import('../src/db/index.ts');
  const schema = await import('../src/db/schema.ts');
  const { generatePrefixedSecret } = await import('../src/lib/crypto-vault.ts');

  const nonce = crypto.randomBytes(4).toString('hex');
  const tempUserIds = [];
  const tempServerIds = [];
  const tempCampaignIds = [];
  const tempDeviceId = `obs-dev-${nonce}`;

  try {
    const [u1] = await db
      .insert(schema.users)
      .values({
        uid: `live_u1_${nonce}`,
        email: `live1-${nonce}@example.test`,
        displayName: 'Live Audit 1',
        handle: `live1_${nonce}`,
        playerPassSlug: `pass-live1-${nonce}`,
      })
      .returning();
    const [u2] = await db
      .insert(schema.users)
      .values({
        uid: `live_u2_${nonce}`,
        email: `live2-${nonce}@example.test`,
        displayName: 'Live Audit 2',
        handle: `live2_${nonce}`,
        playerPassSlug: `pass-live2-${nonce}`,
      })
      .returning();
    tempUserIds.push(u1.id, u2.id);

    const code1 = `PAIR1${nonce.toUpperCase()}`;
    const code2 = `PAIR2${nonce.toUpperCase()}`;
    const future = new Date(Date.now() + 300_000);

    await db.insert(schema.obsPairingSessions).values([
      { userId: u1.id, pairingCode: code1, deviceName: 'OBS 1', status: 'pending', expiresAt: future },
      { userId: u2.id, pairingCode: code2, deviceName: 'OBS 2', status: 'pending', expiresAt: future },
    ]);

    const pair1 = await fetch(`${BASE_URL}/api/integrations/obs/pair`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pairingCode: code1, deviceId: tempDeviceId, deviceName: 'OBS 1' }),
    });
    assert.equal(pair1.status, 201);

    // Second user attempting to hijack existing deviceId must be rejected with 409 Conflict
    const pairHijack = await fetch(`${BASE_URL}/api/integrations/obs/pair`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pairingCode: code2, deviceId: tempDeviceId, deviceName: 'Hijacker OBS' }),
    });
    assert.equal(pairHijack.status, 409);

    // FiveM server API key + telemetry NaN guard & valid heartbeat
    const [srv] = await db
      .insert(schema.servers)
      .values({
        ownerId: u1.id,
        name: `Live FiveM ${nonce}`,
        slug: `live-fivem-${nonce}`,
      })
      .returning();
    tempServerIds.push(srv.id);

    const srvKey = generatePrefixedSecret('sq_live', 24);
    await db.insert(schema.fivemServerKeys).values({
      serverId: srv.id,
      keyPrefix: srvKey.keyPrefix,
      keyHash: srvKey.keyHash,
      label: 'Live Audit Key',
      status: 'active',
      createdByUserId: u1.id,
    });

    const badTelemetry = await fetch(`${BASE_URL}/api/integrations/fivem`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-sidequest-key': srvKey.plaintext,
      },
      body: JSON.stringify({
        action: 'heartbeat',
        playerCount: 'NaN',
        maxPlayers: 64,
      }),
    });
    assert.equal(badTelemetry.status, 400);

    const goodTelemetry = await fetch(`${BASE_URL}/api/integrations/fivem`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-sidequest-key': srvKey.plaintext,
      },
      body: JSON.stringify({
        action: 'heartbeat',
        playerCount: 12,
        maxPlayers: 64,
        uptimeSeconds: 300,
      }),
    });
    assert.equal(goodTelemetry.status, 200);

    // Atomic campaign visit increment check via SSR route
    const [camp] = await db
      .insert(schema.campaigns)
      .values({
        creatorId: u1.id,
        title: `Audit Campaign ${nonce}`,
        slug: `audit-camp-${nonce}`,
        description: 'Temporary campaign for SSR atomic visit count verification.',
        endDate: new Date(Date.now() + 86400_000),
      })
      .returning();
    tempCampaignIds.push(camp.id);

    const campRes = await fetch(`${BASE_URL}/campaigns/${camp.slug}`);
    assert.equal(campRes.status, 200);
    const [updatedCamp] = await db
      .select({ visitCount: schema.campaigns.visitCount })
      .from(schema.campaigns)
      .where(eq(schema.campaigns.id, camp.id));
    assert.equal(updatedCamp.visitCount, 1);
  } finally {
    if (tempUserIds.length > 0) {
      await db.delete(schema.integrations).where(inArray(schema.integrations.userId, tempUserIds));
    }
    if (tempCampaignIds.length > 0) {
      await db.delete(schema.campaigns).where(inArray(schema.campaigns.id, tempCampaignIds));
    }
    if (tempServerIds.length > 0) {
      await db.delete(schema.integrations).where(inArray(schema.integrations.serverId, tempServerIds));
      await db.delete(schema.serverResources).where(inArray(schema.serverResources.serverId, tempServerIds));
      await db.delete(schema.issues).where(inArray(schema.issues.serverId, tempServerIds));
      await db.delete(schema.fivemHeartbeats).where(inArray(schema.fivemHeartbeats.serverId, tempServerIds));
      await db.delete(schema.fivemServerKeys).where(inArray(schema.fivemServerKeys.serverId, tempServerIds));
      await db.delete(schema.servers).where(inArray(schema.servers.id, tempServerIds));
    }
    if (tempUserIds.length > 0) {
      await db.delete(schema.obsConnections).where(inArray(schema.obsConnections.userId, tempUserIds));
      await db.delete(schema.obsPairingSessions).where(inArray(schema.obsPairingSessions.userId, tempUserIds));
      await db.delete(schema.auditLogs).where(inArray(schema.auditLogs.actorUserId, tempUserIds));
      await db.delete(schema.eventsLog).where(inArray(schema.eventsLog.actorId, tempUserIds));
      await db.delete(schema.users).where(inArray(schema.users.id, tempUserIds));
    }
  }
});
