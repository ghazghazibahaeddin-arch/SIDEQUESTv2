#!/usr/bin/env node
/**
 * SIDEQUEST NETWORK — Live Route & API Parity Verification Script
 * Usage: BASE_URL=http://127.0.0.1:3000 node scripts/verify-routes.mjs
 */

const BASE_URL = (process.env.BASE_URL || 'http://127.0.0.1:3000').replace(/\/+$/, '');

async function checkRoute({ name, path, expectedStatus = 200, validate }) {
  const url = `${BASE_URL}${path}`;
  try {
    const res = await fetch(url, {
      redirect: 'manual',
      headers: { Accept: 'application/json, text/html' },
    });
    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }

    if (res.status !== expectedStatus) {
      return {
        name,
        path,
        ok: false,
        status: res.status,
        detail: `Expected HTTP ${expectedStatus}, received ${res.status}`,
      };
    }

    if (validate) {
      const checkMsg = await validate({ status: res.status, text, json, headers: res.headers });
      if (checkMsg !== true) {
        return {
          name,
          path,
          ok: false,
          status: res.status,
          detail: typeof checkMsg === 'string' ? checkMsg : 'Validation failed',
        };
      }
    }

    return { name, path, ok: true, status: res.status, detail: 'OK' };
  } catch (err) {
    return {
      name,
      path,
      ok: false,
      status: 0,
      detail: err instanceof Error ? err.message : 'Network error',
    };
  }
}

async function main() {
  const checks = [
    {
      name: 'Home SSR (/)',
      path: '/',
      validate: ({ text }) =>
        text.includes('SIDEQUEST') || 'Home SSR HTML missing SIDEQUEST marker',
    },
    {
      name: 'Discover SSR (/discover)',
      path: '/discover',
      validate: ({ text }) =>
        text.includes('SIDEQUEST') || '/discover SSR HTML missing SIDEQUEST marker',
    },
    {
      name: 'Discover Filtered SSR (/discover?category=servers)',
      path: '/discover?category=servers',
      validate: ({ text }) =>
        text.includes('SIDEQUEST') || '/discover?category=servers SSR failed',
    },
    {
      name: 'FIXLOOP SSR (/fixloop)',
      path: '/fixloop',
      validate: ({ text }) =>
        text.includes('FIXLOOP') || '/fixloop SSR HTML missing FIXLOOP marker',
    },
    {
      name: 'Auth SSR (/auth)',
      path: '/auth',
      validate: ({ text }) =>
        text.includes('SIDEQUEST') || '/auth SSR HTML missing SIDEQUEST marker',
    },
    {
      name: 'Health API (/api/health)',
      path: '/api/health',
      validate: ({ json }) =>
        Boolean(json && typeof json === 'object' && json.ok === true) ||
        'Health endpoint did not return ok=true',
    },
    {
      name: 'Bootstrap API (/api/bootstrap)',
      path: '/api/bootstrap',
      validate: ({ json }) => {
        if (!json || !Array.isArray(json.issues) || !Array.isArray(json.foundingMembers)) {
          return 'Bootstrap missing issues or foundingMembers arrays';
        }
        const leakedPrivate = json.issues.some((i) => i.isPublic === false);
        if (leakedPrivate) return 'Anonymous bootstrap leaked private FIXLOOP issue';
        return true;
      },
    },
    {
      name: 'Search Category Browse API (/api/search?category=servers)',
      path: '/api/search?category=servers',
      validate: ({ json }) =>
        Boolean(json && Array.isArray(json.results) && Array.isArray(json.facets)) ||
        '/api/search missing results or facets',
    },
    {
      name: 'Issues Public List API (/api/issues)',
      path: '/api/issues',
      validate: ({ json }) => {
        if (!json || !Array.isArray(json.issues)) return '/api/issues missing issues array';
        const leakedPrivate = json.issues.some((i) => i.isPublic === false);
        if (leakedPrivate) return 'Anonymous /api/issues returned private issue';
        return true;
      },
    },
    {
      name: 'OAuth Callback Diagnostics API (/api/oauth/status/url)',
      path: '/api/oauth/status/url',
      validate: ({ json }) => {
        if (!json || typeof json.providers !== 'object' || !json.providers) {
          return 'OAuth provider diagnostics missing providers map';
        }
        for (const p of ['discord', 'github', 'twitch']) {
          if (typeof json.providers[p]?.configured !== 'boolean') {
            return `OAuth provider diagnostics missing configured flag for ${p}`;
          }
          if (json.authenticated === false && json.providers[p]?.callbackUrls) {
            return `Unauthenticated OAuth diagnostics leaked callbackUrls for ${p}`;
          }
        }
        return true;
      },
    },
    {
      name: 'YouTube OAuth Diagnostics API (/api/integrations/youtube/oauth)',
      path: '/api/integrations/youtube/oauth',
      validate: ({ json }) => {
        if (!json || typeof json.oauthConfigured !== 'boolean') {
          return 'YouTube OAuth diagnostics missing oauthConfigured flag';
        }
        if (
          !Array.isArray(json.scopes) ||
          !json.scopes.includes('https://www.googleapis.com/auth/youtube.readonly') ||
          json.scopes.some((s) => String(s).includes('force-ssl'))
        ) {
          return 'YouTube OAuth scopes must restrict to youtube.readonly without force-ssl';
        }
        if (json.callbackUrls && !json.callbackUrls?.production?.startsWith('https://networkofgta.ai.studio/')) {
          return 'YouTube OAuth diagnostics production redirect URI does not match https://networkofgta.ai.studio/';
        }
        return true;
      },
    },
    {
      name: 'Billing SSR (/billing)',
      path: '/billing',
      validate: ({ text }) =>
        text.includes('Billing') || '/billing SSR HTML missing Billing marker',
    },
    {
      name: 'Billing Catalog API (/api/billing/catalog)',
      path: '/api/billing/catalog',
      validate: ({ json }) =>
        Boolean(
          json &&
            json.ok === true &&
            Array.isArray(json.plans) &&
            json.plans.length === 7 &&
            Array.isArray(json.roleMappings) &&
            json.roleMappings.length === 15
        ) || 'Billing catalog must return 7 canonical plans and 15 roleMappings',
    },
    {
      name: 'Version Fingerprint API (/api/version)',
      path: '/api/version',
      validate: ({ json }) =>
        Boolean(json && json.ok === true && typeof json.buildId === 'string' && typeof json.version === 'string') ||
        '/api/version missing buildId or version',
    },
    {
      name: 'Liveness Probe API (/api/health/live)',
      path: '/api/health/live',
      validate: ({ json }) =>
        Boolean(json && json.ok === true && json.status === 'live' && typeof json.buildId === 'string') ||
        '/api/health/live missing live status or buildId',
    },
    {
      name: 'Dependencies Probe API (/api/health/dependencies)',
      path: '/api/health/dependencies',
      validate: ({ json }) =>
        Boolean(
          json &&
            json.ok === true &&
            json.dependencies?.migration0021?.ready === true &&
            json.dependencies?.migration0022?.ready === true
        ) || '/api/health/dependencies missing ready migrations 0021/0022',
    },
    {
      name: 'Discord Interactions Metadata (/api/integrations/discord/interactions)',
      path: '/api/integrations/discord/interactions',
      validate: ({ json }) =>
        Boolean(json && json.ok === true && typeof json.interactionsConfigured === 'boolean') ||
        '/api/integrations/discord/interactions missing interactionsConfigured flag',
    },
    {
      name: 'Twitch EventSub Metadata (/api/integrations/twitch/eventsub)',
      path: '/api/integrations/twitch/eventsub',
      validate: ({ json }) =>
        Boolean(json && typeof json === 'object') ||
        '/api/integrations/twitch/eventsub did not return JSON metadata',
    },
    {
      name: 'Billing Account Unauth Guard (GET /api/billing -> 401)',
      path: '/api/billing',
      expectedStatus: 401,
    },
    {
      name: 'Platform Admin Unauth Guard (GET /api/admin -> 401)',
      path: '/api/admin',
      expectedStatus: 401,
    },
    {
      name: 'FIXLOOP Validation Reject Empty Body (POST /api/issues -> 400)',
      path: '/api/issues',
      expectedStatus: 400,
    },
  ];

  const results = [];
  for (const c of checks) {
    if (c.path === '/api/issues' && c.expectedStatus === 400) {
      const res = await fetch(`${BASE_URL}${c.path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'ab', description: 'short', resourceVersion: 'bad!!', isPublic: true }),
      });
      const json = await res.json().catch(() => ({}));
      const ok =
        res.status === 400 &&
        Boolean(json?.fieldErrors?.title) &&
        Boolean(json?.fieldErrors?.description) &&
        Boolean(json?.fieldErrors?.resourceVersion) &&
        Boolean(json?.fieldErrors?.publicPublishConsent);
      results.push({
        name: c.name,
        path: c.path,
        ok,
        status: res.status,
        detail: ok ? 'OK' : `Expected 400 + fieldErrors, got ${res.status}: ${JSON.stringify(json)}`,
      });
      continue;
    }
    results.push(await checkRoute(c));
  }

  let failed = 0;
  for (const r of results) {
    const marker = r.ok ? 'PASS' : 'FAIL';
    console.log(`[${marker}] ${r.status} ${r.path} — ${r.name}${r.ok ? '' : ` (${r.detail})`}`);
    if (!r.ok) failed += 1;
  }

  if (failed > 0) {
    console.error(`\n${failed} route check(s) failed against ${BASE_URL}`);
    process.exit(1);
  }
  console.log(`\nAll ${results.length} route and API checks passed against ${BASE_URL}.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
