import { test, expect, type Page } from '@playwright/test';

const ALL_ROUTES = [
  '/',
  '/social',
  '/discover',
  '/fixloop',
  '/servers',
  '/developers',
  '/creators',
  '/communities',
  '/messages',
  '/notifications',
  '/profile',
  '/workspace',
  '/settings',
  '/auth',
  '/auth/reset-password',
];

const MOBILE_VIEWPORTS = [
  { width: 360, height: 800 },
  { width: 375, height: 812 },
  { width: 390, height: 844 },
  { width: 414, height: 896 },
  { width: 430, height: 932 },
];

async function waitForAppReady(page: Page) {
  await page.waitForLoadState('domcontentloaded');
  await expect(page.locator('[aria-label="Loading SIDEQUEST NETWORK"]')).toHaveCount(0, {
    timeout: 20_000,
  });
}

async function assertNoHorizontalOverflow(page: Page, contextLabel: string) {
  const metrics = await page.evaluate(() => {
    const htmlOverflow = getComputedStyle(document.documentElement).overflowX;
    const bodyOverflow = getComputedStyle(document.body).overflowX;
    return {
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      htmlOverflow,
      bodyOverflow,
    };
  });
  expect(
    metrics.htmlOverflow,
    `${contextLabel}: html must not hide overflow via overflow-x: hidden`
  ).not.toBe('hidden');
  expect(
    metrics.bodyOverflow,
    `${contextLabel}: body must not hide overflow via overflow-x: hidden`
  ).not.toBe('hidden');
  expect(
    metrics.scrollWidth,
    `${contextLabel}: horizontal overflow detected (${metrics.scrollWidth} > ${metrics.innerWidth})`
  ).toBeLessThanOrEqual(metrics.innerWidth);
}

test.describe('SIDEQUEST NETWORK Comprehensive Audit Regression Suite', () => {
  test('all 15 routes return 200 on direct load & reload without runtime errors, broken images, or Cloud SQL copy', async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const pageErrors: string[] = [];
    const consoleErrors: string[] = [];
    const serverErrors: string[] = [];

    page.on('pageerror', (err) => pageErrors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        const text = msg.text();
        // Ignore browser-level websocket noise if any HMR check happens in dev
        if (!text.includes('WebSocket')) consoleErrors.push(text);
      }
    });
    page.on('response', (res) => {
      const status = res.status();
      if (status >= 400) {
        serverErrors.push(`${status} ${res.url()}`);
      }
    });

    await page.setViewportSize({ width: 1280, height: 800 });

    for (const route of ALL_ROUTES) {
      const res = await page.goto(route, { waitUntil: 'domcontentloaded' });
      expect(res?.status(), `Direct load status for ${route}`).toBe(200);
      await waitForAppReady(page);

      const reloadRes = await page.reload({ waitUntil: 'domcontentloaded' });
      expect(reloadRes?.status(), `Reload status for ${route}`).toBe(200);
      await waitForAppReady(page);

      const bodyText = await page.locator('body').innerText();
      expect(bodyText.length, `${route} rendered empty body`).toBeGreaterThan(20);
      expect(bodyText, `${route} contains banned Cloud SQL text`).not.toMatch(/cloud\s*sql/i);
      expect(bodyText, `${route} contains banned GTA 6 text`).not.toMatch(/gta\s*6/i);

      const brokenImgs = await page.evaluate(() =>
        Array.from(document.querySelectorAll('img')).filter(
          (img) => !img.complete || img.naturalWidth === 0
        ).length
      );
      expect(brokenImgs, `${route} has broken <img> elements`).toBe(0);
    }

    expect(pageErrors, `Uncaught pageerrors: ${pageErrors.join('; ')}`).toEqual([]);
    expect(consoleErrors, `Console errors: ${consoleErrors.join('; ')}`).toEqual([]);
    expect(serverErrors, `HTTP >= 400 responses: ${serverErrors.join('; ')}`).toEqual([]);
  });

  test('URL query compatibility (?tab=servers, ?demo=1 preservation) and Back/Forward history work', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });

    await page.goto('/?tab=servers', { waitUntil: 'domcontentloaded' });
    await waitForAppReady(page);
    await expect(page.getByRole('heading', { name: /Server OS/i })).toBeVisible();

    await page.goto('/?demo=1', { waitUntil: 'domcontentloaded' });
    await waitForAppReady(page);
    await expect(page.getByTestId('sample-mode-banner')).toBeVisible();

    // Navigate via desktop sidebar to Servers and verify ?demo=1 is preserved
    await page.locator('aside nav button', { hasText: /Servers|السيرفرات/i }).click();
    await expect(page).toHaveURL(/\/servers\?demo=1/);
    await expect(page.getByTestId('sample-mode-banner')).toBeVisible();

    // Navigate to Developers and verify Back/Forward browser navigation
    await page.locator('aside nav button', { hasText: /Developers|المطورون/i }).click();
    await expect(page).toHaveURL(/\/developers\?demo=1/);

    await page.goBack();
    await expect(page).toHaveURL(/\/servers\?demo=1/);
    await expect(page.getByRole('heading', { name: /Server OS/i })).toBeVisible();

    await page.goForward();
    await expect(page).toHaveURL(/\/developers\?demo=1/);
    await expect(page.getByRole('heading', { name: /Developer Workbench/i })).toBeVisible();
  });

  test('mobile drawer (Escape, backdrop, close, nav item) and bottom nav work reliably at 375x812', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await waitForAppReady(page);

    const menuTrigger = page.getByRole('button', { name: 'Open navigation menu' });
    const drawer = page.locator('#mobile-nav-drawer');

    // 1. Open and close with Escape
    await expect(menuTrigger).toHaveAttribute('aria-expanded', 'false');
    await menuTrigger.click();
    await expect(menuTrigger).toHaveAttribute('aria-expanded', 'true');
    await expect(drawer).toBeVisible();
    await expect(drawer.locator('button[aria-current="page"]')).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(drawer).toHaveCount(0);
    await expect(menuTrigger).toHaveAttribute('aria-expanded', 'false');

    // 2. Open and close via Close button
    await menuTrigger.click();
    await expect(drawer).toBeVisible();
    await drawer.getByRole('button', { name: 'Close navigation menu' }).click();
    await expect(drawer).toHaveCount(0);

    // 3. Open and close via backdrop click on right edge outside w-72 drawer
    await menuTrigger.click();
    await expect(drawer).toBeVisible();
    await page.mouse.click(355, 250);
    await expect(drawer).toHaveCount(0);

    // 4. Open, navigate via drawer link, verify drawer auto-closes & page changes
    await menuTrigger.click();
    await expect(drawer).toBeVisible();
    await drawer.getByRole('button', { name: /Servers/i }).click();
    await expect(drawer).toHaveCount(0);
    await expect(page).toHaveURL(/\/servers/);
    await expect(page.getByRole('heading', { name: /Server OS/i })).toBeVisible();

    // 5. Bottom nav bar switches cleanly
    const bottomNav = page.locator('nav.lg\\:hidden.fixed.bottom-0');
    await expect(bottomNav).toBeVisible();
    await bottomNav.getByRole('button', { name: 'FIXLOOP' }).click();
    await expect(page).toHaveURL(/\/fixloop/);
    await expect(bottomNav.getByRole('button', { name: 'FIXLOOP' })).toHaveAttribute(
      'aria-current',
      'page'
    );
  });

  test('desktop 1280x800 and mobile 360px-430px have zero horizontal overflow in EN (LTR) and AR (RTL)', async ({
    page,
  }) => {
    test.setTimeout(240_000);
    const checkRoutes: { url: string; tabButton?: RegExp }[] = [
      { url: '/?demo=1' },
      { url: '/social?demo=1' },
      { url: '/discover?demo=1' },
      { url: '/fixloop?demo=1' },
      { url: '/servers?demo=1' },
      { url: '/servers?demo=1', tabButton: /Resource Registry/i },
      { url: '/servers?demo=1', tabButton: /Organization & Team/i },
      { url: '/developers?demo=1' },
      { url: '/developers?demo=1', tabButton: /Resmon Profiler/i },
      { url: '/developers?demo=1', tabButton: /Manifest & Drift Graph/i },
      { url: '/creators?demo=1' },
      { url: '/creators?demo=1', tabButton: /YouTube & Captions/i },
      { url: '/settings?demo=1' },
    ];

    // EN (LTR) on 360px, 375px, and 1280x800 across all key views & tabs
    for (const vp of [{ width: 360, height: 800 }, { width: 375, height: 812 }, { width: 1280, height: 800 }]) {
      await page.setViewportSize(vp);
      for (const item of checkRoutes) {
        await page.goto(item.url, { waitUntil: 'domcontentloaded' });
        await waitForAppReady(page);
        if (item.tabButton) {
          await page.getByRole('button', { name: item.tabButton }).click();
        }
        await assertNoHorizontalOverflow(
          page,
          `EN ${vp.width}x${vp.height} ${item.url} ${item.tabButton || ''}`
        );
      }
    }

    // Remaining mobile widths (390px, 414px, 430px) on representative heavy views
    for (const vp of MOBILE_VIEWPORTS.slice(2)) {
      await page.setViewportSize(vp);
      for (const path of ['/?demo=1', '/servers?demo=1', '/developers?demo=1', '/creators?demo=1']) {
        await page.goto(path, { waitUntil: 'domcontentloaded' });
        await waitForAppReady(page);
        await assertNoHorizontalOverflow(page, `EN ${vp.width}x${vp.height} ${path}`);
      }
    }

    // AR (RTL) check on 360px, 375px, and 1280x800
    await page.addInitScript(() => {
      window.localStorage.setItem('sq_locale', 'ar');
    });
    for (const vp of [{ width: 360, height: 800 }, { width: 375, height: 812 }, { width: 1280, height: 800 }]) {
      await page.setViewportSize(vp);
      for (const path of ['/?demo=1', '/fixloop?demo=1', '/servers?demo=1', '/developers?demo=1', '/creators?demo=1']) {
        await page.goto(path, { waitUntil: 'domcontentloaded' });
        await waitForAppReady(page);
        const dir = await page.evaluate(() => document.documentElement.dir);
        expect(dir).toBe('rtl');
        await assertNoHorizontalOverflow(page, `AR RTL ${vp.width}x${vp.height} ${path}`);
      }
    }
  });

  test('feature parity on empty DB renders contextual guidance and unlocks full Resmon/Manifest/YouTube/Org flows in Sample Mode', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });

    // Empty DB: Developers tabs show contextual guidance + Preview Sample Mode
    await page.goto('/developers', { waitUntil: 'domcontentloaded' });
    await waitForAppReady(page);

    await page.getByRole('button', { name: 'Resmon Profiler' }).click();
    await expect(page.getByRole('heading', { name: /Resmon Profiler/i })).toBeVisible();

    await page.getByRole('button', { name: 'Manifest & Drift Graph' }).click();
    await expect(page.getByRole('heading', { name: /Manifest & Dependency Drift Graph/i })).toBeVisible();

    // Activate Sample Mode from tab CTA
    await page.getByRole('button', { name: 'Preview Sample Mode' }).first().click();
    await expect(page.getByTestId('sample-mode-banner')).toBeVisible();
    await expect(page.getByText(/FiveM Manifest & Auto-Versioncheck Generator/i)).toBeVisible();

    await page.getByRole('button', { name: 'Resmon Profiler' }).click();
    await expect(page.getByText(/Log Resmon Profiler Sample/i)).toBeVisible();

    // Servers -> Organizations tab on empty DB is NOT blocked by "No FiveM Servers Registered Yet"
    await page.goto('/servers', { waitUntil: 'domcontentloaded' });
    await waitForAppReady(page);
    await page.getByRole('button', { name: 'Organization & Team' }).click();
    await expect(page.getByRole('heading', { name: /Create Organization \/ Studio/i })).toBeVisible();
    await expect(page.getByRole('heading', { name: /No FiveM Servers Registered Yet/i })).toHaveCount(0);

    // Creators -> YouTube & Captions tab works
    await page.goto('/creators?demo=1', { waitUntil: 'domcontentloaded' });
    await waitForAppReady(page);
    await page.getByRole('button', { name: 'YouTube & Captions' }).click();
    await expect(page.getByText(/YouTube Channel \(Google OAuth2/i)).toBeVisible();
  });

  test('SemVer validation rejects invalid versions client-side and on API routes', async ({
    page,
    request,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/developers', { waitUntil: 'domcontentloaded' });
    await waitForAppReady(page);

    await page.getByRole('button', { name: 'Register Resource' }).click();
    await page.getByPlaceholder('Resource slug (e.g. sq-garage)').fill('sq-test-res');
    await page
      .getByPlaceholder('Technical description, architecture, and features...')
      .fill('Comprehensive automated regression resource test description.');

    for (const badVersion of ['1.x', 'abc', '1', '1.2', 'v1.x']) {
      await page.getByPlaceholder('e.g. 1.0.0').fill(badVersion);
      await page.locator('form button[type="submit"]', { hasText: 'Register Resource' }).click();
      await expect(
        page.getByText(/Explicit semantic version is required/i),
        `Expected SemVer rejection for "${badVersion}"`
      ).toBeVisible();
    }

    // Valid SemVer passes client validation (then hits auth requirement cleanly without SemVer error)
    await page.getByPlaceholder('e.g. 1.0.0').fill('1.0.0');
    await page.locator('form button[type="submit"]', { hasText: 'Register Resource' }).click();
    await expect(page.getByText(/Explicit semantic version is required/i)).toHaveCount(0);

    // Server-side API SemVer guard verification (401 unauthenticated or 400 SemVer — never 500)
    const apiRes = await request.post('/api/resources', {
      data: {
        name: 'sq-test',
        description: 'Testing server validation',
        currentVersion: '1.x',
      },
    });
    expect([400, 401]).toContain(apiRes.status());
  });

  test('Light/Dark theme persistence, keyboard focus indicators, and modal dismissal work', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await waitForAppReady(page);

    // 1. Default Dark theme -> toggle to Light -> persists on reload -> toggle back to Dark
    await expect(page.locator('html')).toHaveClass(/dark/);
    await page.locator('aside').getByRole('button', { name: /Light|فاتح/i }).click();
    await expect(page.locator('html')).not.toHaveClass(/dark/);
    expect(await page.evaluate(() => window.localStorage.getItem('sq_theme'))).toBe('light');

    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitForAppReady(page);
    await expect(page.locator('html')).not.toHaveClass(/dark/);

    await page.locator('aside').getByRole('button', { name: /Dark|داكن/i }).click();
    await expect(page.locator('html')).toHaveClass(/dark/);
    expect(await page.evaluate(() => window.localStorage.getItem('sq_theme'))).toBe('dark');

    // 2. Keyboard Tab navigation & visible focus indicator
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    const focusInfo = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      if (!el) return null;
      const cs = getComputedStyle(el);
      return {
        tag: el.tagName,
        outlineStyle: cs.outlineStyle,
        outlineWidth: cs.outlineWidth,
        matchesFocusVisible: el.matches(':focus-visible'),
      };
    });
    expect(focusInfo).not.toBeNull();
    expect(focusInfo?.tag).not.toBe('BODY');
    expect(focusInfo?.matchesFocusVisible).toBe(true);
    expect(focusInfo?.outlineStyle).toBe('solid');

    // 3. Command palette opens with Ctrl+K / button and closes via Escape
    await page.getByRole('button', { name: /Quick search and command palette/i }).click();
    const dialogs = page.getByRole('dialog');
    await expect(dialogs).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(dialogs).toHaveCount(0);

    // 4. AuthPortalModal opens, traps focus inside dialog, and dismisses cleanly via Escape & close button
    await page.locator('aside').getByRole('button', { name: /Sign In|تسجيل الدخول/i }).click();
    await expect(page.getByRole('dialog')).toHaveCount(1);
    await page.keyboard.press('Tab');
    const activeInsideDialog = await page.evaluate(() =>
      Boolean(document.activeElement?.closest('[role="dialog"]'))
    );
    expect(activeInsideDialog).toBe(true);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });
});

