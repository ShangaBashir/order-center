import { test, expect } from './support/fixtures';
import { horizontalOverflow, useAdminSession } from './support/ui';
import { request as pwRequest } from '@playwright/test';
import type { Page } from '@playwright/test';
import { Api } from './support/api';

// The new 3D landing page at /new, behind the owner's switch "newLandingPage"
// (Admin -> Settings -> Website sections -> "New 3D landing page", default OFF).
//
// The page itself (frontend/src/pages/NewLandingPage.tsx) must render a root with
// data-testid="new-landing" and a 3D container with data-testid="hero-3d".

const FLAG = 'newLandingPage';

// Main bundle budget (bytes, minified, not gzipped). Measured on 2026-11-25: integration
// 1,056,208; with the /new route 1,062,549. The landing page and three.js live in their own
// chunk, so the main bundle must stay under this even after the landing page grows.
// Raised from 1,120,000 after the ckb/ar translations for the public, account and tracking pages were
// merged (about +62 KB of text). The checks below still make sure no three.js or landing code is in it.
const MAIN_BUNDLE_MAX_BYTES = 1_200_000;

async function setFlag(api: Api, on: boolean) {
  const r = await api.admin('PUT', '/api/settings', { featureFlags: { [FLAG]: on } });
  expect(r.status, `PUT /api/settings: ${JSON.stringify(r.body)}`).toBe(200);
  expect(r.body.featureFlags[FLAG]).toBe(on);
}

/** Script chunks the page loaded (paths under /assets/) */
function trackScripts(page: Page) {
  const urls: string[] = [];
  page.on('response', res => {
    if (res.request().resourceType() === 'script' && /\/assets\/.+\.js(\?|$)/.test(res.url())) urls.push(new URL(res.url()).pathname);
  });
  return urls;
}

async function expectNotAvailable(page: Page) {
  await expect(page.getByTestId('feature-unavailable')).toBeVisible();
  await expect(page.getByTestId('new-landing')).toHaveCount(0);
  await expect(page.getByTestId('new-landing-preview-badge')).toHaveCount(0);
  const home = page.getByTestId('feature-unavailable').getByRole('link');
  await expect(home).toHaveAttribute('href', '/');
}

async function expectNoOverflow(page: Page, label: string) {
  await page.waitForTimeout(800);
  const o = await horizontalOverflow(page);
  expect(o.overflow, `${label}: page is ${o.scrollWidth}px wide on a ${o.viewport}px screen. ${o.culprits.join(' | ')}`).toBeLessThanOrEqual(1);
}

test.describe.serial('New landing page (/new) behind the newLandingPage switch', () => {
  test.afterAll(async () => {
    // Leave the switch OFF (its default) for every other test
    const ctx = await pwRequest.newContext({ baseURL: process.env.E2E_BASE_URL, extraHTTPHeaders: { 'cf-connecting-ip': '10.250.250.250' } });
    try {
      await setFlag(new Api(ctx), false);
    } finally {
      await ctx.dispose();
    }
  });

  test('the switch is registered, OFF by default, and listed in Admin -> Settings', async ({ page, api }) => {
    const pub = await api.call('GET', '/api/settings/public');
    expect(pub.status).toBe(200);
    expect(pub.body.featureFlags[FLAG]).toBe(false);

    await useAdminSession(page, await api.adminToken());
    await page.goto('/admin/settings');
    await expect(page.getByText('New 3D landing page').first()).toBeVisible();
    await expect(page.getByText(/Shows the new 3D landing page at \/new/).first()).toBeVisible();
  });

  test('switch OFF: a visitor sees "not available" with a link home, also at 390 px', async ({ page, api }) => {
    await setFlag(api, false);
    const scripts = trackScripts(page);
    await page.goto('/new');
    await expectNotAvailable(page);
    // The landing page chunk is not even downloaded
    expect(scripts.filter(s => /NewLandingPage/i.test(s)), `scripts: ${scripts.join(', ')}`).toEqual([]);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await expectNotAvailable(page);
    await expectNoOverflow(page, 'not-available /new at 390');

    await page.getByTestId('feature-unavailable').getByRole('link').click();
    await expect(page).toHaveURL(/\/$/);
  });

  test('switch OFF: a signed-in admin sees the preview with the "not public yet" badge', async ({ page, api }) => {
    await setFlag(api, false);
    await useAdminSession(page, await api.adminToken());
    await page.goto('/new');
    await expect(page.getByTestId('new-landing')).toBeVisible();
    await expect(page.getByTestId('hero-3d').first()).toBeAttached();
    await expect(page.getByTestId('new-landing-preview-badge')).toHaveText(/Preview — not public yet/);
  });

  test('switch OFF: a hand-made admin entry without a real admin token does not unlock the preview', async ({ page, api, guard }) => {
    guard.allowHttp(401);
    await setFlag(api, false);
    await useAdminSession(page, 'not-a-real-token');
    await page.goto('/new');
    await expectNotAvailable(page);
  });

  test('switch ON: every visitor sees the page, with its own title and description, in en/ckb/ar', async ({ page, api }) => {
    await setFlag(api, true);
    const scripts = trackScripts(page);
    await page.goto('/new');
    await expect(page.getByTestId('new-landing')).toBeVisible();
    await expect(page.getByTestId('hero-3d').first()).toBeAttached();
    await expect(page.getByTestId('feature-unavailable')).toHaveCount(0);
    await expect(page.getByTestId('new-landing-preview-badge')).toHaveCount(0);
    // The page came as its own chunk
    expect(scripts.some(s => /NewLandingPage/i.test(s)), `scripts: ${scripts.join(', ')}`).toBe(true);

    await expect(page).toHaveTitle(/OrderCenter — Shop the world/);
    const desc = page.locator('meta[name="description"]');
    await expect(desc).toHaveAttribute('content', /OrderCenter buys, ships and delivers/);

    for (const [lang, title] of [['ku', /ئۆردەر سەنتەر/], ['ar', /أوردر سنتر/]] as const) {
      await page.evaluate(l => localStorage.setItem('language', l), lang);
      await page.reload();
      await expect(page.getByTestId('new-landing')).toBeVisible();
      await expect(page, `title in ${lang}`).toHaveTitle(title);
    }
    await page.evaluate(() => localStorage.setItem('language', 'en'));

    // Leaving /new puts the normal site title back
    await page.goto('/');
    await expect(page).toHaveTitle(/OrderCenter — Global Shopping & Shipping/);
  });

  test('switch ON: no horizontal overflow at 390 px (English and Kurdish)', async ({ page, api }) => {
    await setFlag(api, true);
    await page.setViewportSize({ width: 390, height: 844 });
    for (const lang of ['en', 'ku']) {
      await page.goto('/new');
      await page.evaluate(l => localStorage.setItem('language', l), lang);
      await page.reload();
      await expect(page.getByTestId('new-landing')).toBeVisible();
      await expectNoOverflow(page, `/new ${lang} at 390`);
    }
  });

  test('the home page does not load the landing page chunk, and the main bundle did not grow', async ({ page, request }) => {
    const scripts = trackScripts(page);
    await page.goto('/');
    await page.waitForLoadState('load');
    expect(scripts.filter(s => /NewLandingPage|three|Hero3D/i.test(s)), `scripts on /: ${scripts.join(', ')}`).toEqual([]);

    const html = await (await request.get('/')).text();
    const entry = html.match(/<script[^>]+type="module"[^>]+src="([^"]+\.js)"/)?.[1];
    expect(entry, 'main entry script in index.html').toBeTruthy();
    const main = await (await request.get(entry!)).text();
    const bytes = Buffer.byteLength(main);
    expect(bytes, `main bundle ${entry} is ${bytes} bytes`).toBeLessThanOrEqual(MAIN_BUNDLE_MAX_BYTES);
    // Neither three.js nor the landing page's own markup is in the main bundle
    expect(main.includes('WebGLRenderer'), 'three.js is in the main bundle').toBe(false);
    expect(/["']new-landing["']/.test(main), 'NewLandingPage is in the main bundle').toBe(false);
    expect(/["']hero-3d["']/.test(main), 'Hero3DScene is in the main bundle').toBe(false);
  });
});
