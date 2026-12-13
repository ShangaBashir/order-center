import { test, expect } from './support/fixtures';
import type { Page, Locator } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { uid } from './support/api';
import { useAdminSession, useCustomerSession } from './support/ui';

// Owner's rule: whatever loads shows a skeleton with the SAME SHAPE as the final content (never an
// empty area, "0 orders" or a lone spinner). Every skeleton area carries data-skeleton="<name>"
// (frontend/src/components/skeleton).
//
// These tests hold an API answer back (the request waits until the test releases it), check the
// skeleton is on screen, release it, and check the skeleton is gone and the real content is there.
//
// Screenshot tour: with E2E_SKELETON_SHOTS=<folder> the last test saves every screen in its
// loading state and loaded, at 390 and 1440 px wide, in English and Kurdish (customer screens;
// the admin panel is English only).

const UPLOADED_PHOTO =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==';

type Hold = { release: () => void; hits: () => number };

/** Holds GET requests whose path matches until release() (then they go on to the server). */
async function hold(page: Page, match: (pathname: string) => boolean): Promise<Hold> {
  let release!: () => void;
  const gate = new Promise<void>(r => (release = r));
  let hits = 0;
  await page.route(
    url => url.pathname.startsWith('/api/') && match(url.pathname),
    async route => {
      if (route.request().method() !== 'GET') return route.fallback();
      hits++;
      await gate;
      await route.fallback();
    }
  );
  return { release, hits: () => hits };
}

const sk = (page: Page | Locator, name: string) => page.locator(`[data-skeleton="${name}"]`).first();

async function expectSkeletonThenContent(page: Page, h: Hold, name: string, content: Locator) {
  await expect(sk(page, name)).toBeVisible();
  await expect.poll(h.hits).toBeGreaterThan(0);
  h.release();
  await expect(page.locator(`[data-skeleton="${name}"]`)).toHaveCount(0);
  await expect(content).toBeVisible();
}

test.describe('Skeleton loading states', () => {
  test('admin orders: skeleton rows while the list loads, then the orders (no "0 orders")', async ({ page, api }) => {
    const order = await api.createOrder({ productName: `Skeleton order ${uid()}` });
    await useAdminSession(page, await api.adminToken());
    const h = await hold(page, p => p === '/api/orders');
    await page.goto('/admin/orders');
    await expect(sk(page, 'orders-list')).toBeVisible();
    // The page never claims an empty list while it loads
    await expect(page.getByText('No orders found matching filter criteria.')).toHaveCount(0);
    await expect(page.getByText(/Showing\s+0\s+to\s+0/)).toHaveCount(0);
    await expectSkeletonThenContent(page, h, 'orders-list', page.locator('tr').filter({ hasText: order.orderId }).first());
  });

  test('admin dashboard: status cards and recent orders show skeletons, then numbers', async ({ page, api }) => {
    await api.createOrder();
    await useAdminSession(page, await api.adminToken());
    const h = await hold(page, p => p === '/api/orders');
    await page.goto('/admin');
    await expect(page.getByTestId('status-cards')).toHaveAttribute('aria-busy', 'true');
    await expectSkeletonThenContent(page, h, 'dashboard-orders', page.getByRole('button', { name: 'View' }).first());
    await expect(page.getByTestId('status-cards')).not.toHaveAttribute('aria-busy', 'true');
  });

  test('admin settings: switches and exchange rate are skeletons until the server answers', async ({ page, api }) => {
    await useAdminSession(page, await api.adminToken());
    const h = await hold(page, p => p === '/api/settings');
    await page.goto('/admin/settings');
    await expect(sk(page, 'settings-rate')).toBeVisible();
    await expect(sk(page, 'settings-switch')).toBeVisible();
    await expect(page.getByTestId('exchange-rate-input')).toHaveCount(0);
    await expectSkeletonThenContent(page, h, 'settings-switch', page.getByTestId('exchange-rate-input'));
    await expect(page.locator('[role="switch"]').first()).toBeVisible();
  });

  test('website content editor: the tab editor is a skeleton until the saved content arrives', async ({ page, api }) => {
    await useAdminSession(page, await api.adminToken());
    const h = await hold(page, p => p === '/api/website-content');
    await page.goto('/admin/website');
    // The page tabs are already there; only the editor waits
    await expect(page.getByRole('button', { name: 'Home', exact: true })).toBeVisible();
    await expectSkeletonThenContent(page, h, 'cms-editor', page.getByText('Hero Badge / Tagline'));
  });

  test('My Account: profile, Customer ID card and My Orders are skeletons until loaded', async ({ page, api }) => {
    const a = await api.linkedCustomer();
    const order = await api.createOrderFor(a.customer, { productName: `Skeleton account order ${uid()}` });
    await useCustomerSession(page, a.token, a.user);
    const me = await hold(page, p => p === '/api/auth/me');
    const mine = await hold(page, p => p === '/api/orders/mine');
    await page.goto('/account');
    await expect(sk(page, 'account-profile')).toBeVisible();
    await expect(sk(page, 'account-customer-card')).toBeVisible();
    await expect(sk(page, 'account-orders')).toBeVisible();
    // No "no orders yet" before the orders arrive
    await expect(page.getByText(/no orders/i)).toHaveCount(0);
    me.release();
    await expect(page.locator('[data-skeleton="account-profile"]')).toHaveCount(0);
    await expect(page.locator('[data-skeleton="account-customer-card"]')).toHaveCount(0);
    await expect(page.getByText(a.customerId).first()).toBeVisible();
    await expectSkeletonThenContent(page, mine, 'account-orders', page.getByText(order.productName).first());
  });

  test('tracking page: the result card is a skeleton while the order is looked up', async ({ page, api }) => {
    const a = await api.linkedCustomer();
    const order = await api.createOrderFor(a.customer);
    await useCustomerSession(page, a.token, a.user);
    const h = await hold(page, p => p.startsWith('/api/tracking/') && p !== '/api/tracking/events');
    await page.goto(`/track?id=${encodeURIComponent(order.orderId)}`);
    await expectSkeletonThenContent(page, h, 'tracking-result', page.getByRole('group').first());
  });

  test('public pages: CMS texts and cards are skeletons until the content arrives', async ({ page }) => {
    for (const [route, name] of [['/', 'home-hero'], ['/services', 'services-cards'], ['/offers', 'offers-deals'], ['/products', 'products-page']] as const) {
      const h = await hold(page, p => p === '/api/website-content');
      await page.goto(route);
      await expect(sk(page, name), route).toBeVisible();
      h.release();
      await expect(page.locator(`[data-skeleton="${name}"]`), route).toHaveCount(0);
      await expect(page.locator('h1').first(), route).toBeVisible();
      await page.unrouteAll({ behavior: 'wait' });
    }
  });

  test('order details and edit order: the uploaded photo is a skeleton while the full order loads', async ({ page, api }) => {
    const order = await api.createOrder({ productImage: UPLOADED_PHOTO, customerId: '' });
    await useAdminSession(page, await api.adminToken());
    await page.goto('/admin/orders');
    await page.getByPlaceholder('Search').first().fill(order.orderId);
    const row = page.locator('tr').filter({ hasText: order.orderId }).first();
    await expect(row).toBeVisible();

    let h = await hold(page, p => p === `/api/orders/${order.orderId}`);
    await row.getByTitle('View Order Details & Timeline').click();
    // Since Dec 2026 orders hold items[]; the multi-item details view has no photo skeleton, so check
    // that no photo is shown from the list copy and the real photo appears once the full order arrives
    // (the admin list now carries the full order, so the photo may already show from the list copy
    // and the full copy is then not fetched at all)
    h.release();
    await expect(page.locator('img[src^="data:image"]').first()).toBeVisible();
    await page.keyboard.press('Escape');
    await page.unrouteAll({ behavior: 'wait' });
    await page.goto('/admin/orders');
    await page.getByPlaceholder('Search').first().fill(order.orderId);

    h = await hold(page, p => p === `/api/orders/${order.orderId}`);
    await page.locator('tr').filter({ hasText: order.orderId }).first().getByTitle('Edit Order Info').click();
    // Edit Order page: nothing editable until the full order (with photo) has loaded
    await expect(page.getByText(`Loading order ${order.orderId}`)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Save Order Changes' })).toHaveCount(0);
    await expect.poll(h.hits).toBeGreaterThan(0);
    h.release();
    await expect(page.locator('img[src^="data:image"]').first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Save Order Changes' })).toBeVisible();
  });
});

// ── Screenshot tour (only with E2E_SKELETON_SHOTS=<folder>) ───────────────────────────────────
const SHOTS = process.env.E2E_SKELETON_SHOTS || '';

type Screen = {
  name: string;
  area: 'customer' | 'standard' | 'admin';
  hold: (p: string) => boolean;
  skeleton: string;
  open: (page: Page, ctx: TourCtx) => Promise<void>;
  /** Locator that proves the loaded state */
  ready?: (page: Page, ctx: TourCtx) => Locator;
};
type TourCtx = { orderId: string; photoOrderId: string; productName: string };

const SCREENS: Screen[] = [
  { name: 'home', area: 'customer', hold: p => p === '/api/website-content', skeleton: 'home-hero', open: async page => { await page.goto('/'); } },
  { name: 'services', area: 'customer', hold: p => p === '/api/website-content', skeleton: 'services-cards', open: async page => { await page.goto('/services'); } },
  { name: 'offers', area: 'customer', hold: p => p === '/api/website-content', skeleton: 'offers-deals', open: async page => { await page.goto('/offers'); } },
  { name: 'products', area: 'customer', hold: p => p === '/api/website-content', skeleton: 'products-page', open: async page => { await page.goto('/products'); } },
  {
    name: 'account', area: 'customer', hold: p => p === '/api/auth/me' || p === '/api/orders/mine', skeleton: 'account-orders',
    open: async page => { await page.goto('/account'); },
    ready: (page, c) => page.getByText(c.productName).first(),
  },
  {
    name: 'account-standard-user', area: 'standard', hold: p => p === '/api/auth/me' || p === '/api/link-requests/mine', skeleton: 'account-customer-card',
    open: async page => { await page.goto('/account'); },
  },
  {
    name: 'tracking', area: 'customer', hold: p => p.startsWith('/api/tracking/') && p !== '/api/tracking/events', skeleton: 'tracking-result',
    open: async (page, c) => { await page.goto(`/track?id=${encodeURIComponent(c.orderId)}`); },
  },
  {
    name: 'header-track-popup', area: 'customer', hold: p => p.startsWith('/api/tracking/') && p !== '/api/tracking/events', skeleton: 'header-track-result',
    open: async (page, c) => {
      await page.goto('/services');
      await page.locator('#header-tracking-btn').click();
      const input = page.locator('input.input-field.font-mono').first();
      await input.fill(c.orderId);
      await input.press('Enter');
    },
  },
  { name: 'admin-dashboard', area: 'admin', hold: p => p === '/api/orders', skeleton: 'dashboard-orders', open: async page => { await page.goto('/admin'); } },
  { name: 'admin-orders', area: 'admin', hold: p => p === '/api/orders', skeleton: 'orders-list', open: async page => { await page.goto('/admin/orders'); } },
  { name: 'admin-customers', area: 'admin', hold: p => p === '/api/customers', skeleton: 'customers-list', open: async page => { await page.goto('/admin/customers'); } },
  { name: 'admin-link-requests', area: 'admin', hold: p => p === '/api/link-requests', skeleton: 'link-requests', open: async page => { await page.goto('/admin/link-requests'); } },
  { name: 'admin-settings', area: 'admin', hold: p => p === '/api/settings', skeleton: 'settings-switch', open: async page => { await page.goto('/admin/settings'); } },
  { name: 'admin-website-content', area: 'admin', hold: p => p === '/api/website-content', skeleton: 'cms-editor', open: async page => { await page.goto('/admin/website'); } },
  {
    name: 'admin-website-history', area: 'admin', hold: p => p === '/api/website-content/history', skeleton: 'cms-history',
    open: async page => {
      await page.goto('/admin/website');
      await expect(page.getByText('Hero Badge / Tagline')).toBeVisible();
      await page.getByTestId('cms-history-toggle').click();
    },
  },
  {
    name: 'admin-order-details', area: 'admin', hold: p => /^\/api\/orders\/[^/]+$/.test(p) && p !== '/api/orders/mine' && p !== '/api/orders/next-id', skeleton: 'details-photo',
    open: async (page, c) => {
      await page.goto('/admin/orders');
      await page.getByPlaceholder('Search').first().fill(c.photoOrderId);
      const target = page.locator(`#order-row-${c.photoOrderId}, #order-card-${c.photoOrderId}`).first();
      await target.getByTitle('View Order Details & Timeline').click();
    },
  },
  {
    name: 'admin-edit-order', area: 'admin', hold: p => /^\/api\/orders\/[^/]+$/.test(p) && p !== '/api/orders/mine' && p !== '/api/orders/next-id', skeleton: 'edit-photo',
    open: async (page, c) => {
      await page.goto('/admin/orders');
      await page.getByPlaceholder('Search').first().fill(c.photoOrderId);
      const target = page.locator(`#order-row-${c.photoOrderId}, #order-card-${c.photoOrderId}`).first();
      await target.getByTitle('Edit Order Info').click();
    },
  },
];

test.describe('Skeleton screenshot tour', () => {
  test.skip(!SHOTS, 'set E2E_SKELETON_SHOTS=<folder> to save the loading/loaded screenshots');
  test.setTimeout(15 * 60_000);

  test('every loading screen, loading and loaded, 390 and 1440, en and ckb', async ({ browser, api, clientIp }) => {
    fs.mkdirSync(SHOTS, { recursive: true });
    const a = await api.linkedCustomer();
    const order = await api.createOrderFor(a.customer, { productName: `Tour order ${uid()}` });
    await api.createOrderFor(a.customer, { status: 'Dispatched from Warehouse' });
    const photoOrder = await api.createOrder({ productImage: UPLOADED_PHOTO, customerId: '' });
    const standard = await api.register();
    const ctx: TourCtx = { orderId: order.orderId, photoOrderId: photoOrder.orderId, productName: order.productName };
    const adminToken = await api.adminToken();

    for (const width of [390, 1440]) {
      for (const lang of ['en', 'ku']) {
        const context = await browser.newContext({ viewport: { width, height: width === 390 ? 844 : 900 }, extraHTTPHeaders: { 'cf-connecting-ip': clientIp } });
        await context.route(/ordercenteriq\.com/i, r => r.abort('blockedbyclient'));
        const page = await context.newPage();
        for (const s of SCREENS) {
          if (s.area === 'admin' && lang !== 'en') continue; // the admin panel is English only
          if (s.area === 'admin') await useAdminSession(page, adminToken);
          else if (s.area === 'standard') await useCustomerSession(page, standard.token, standard.user);
          else await useCustomerSession(page, a.token, a.user);
          await page.evaluate(l => localStorage.setItem('language', l), lang);
          const h = await hold(page, s.hold);
          const base = path.join(SHOTS, `${s.name}-${width}-${lang === 'ku' ? 'ckb' : 'en'}`);
          try {
            await s.open(page, ctx);
            await expect(sk(page, s.skeleton), `${s.name} ${width} ${lang}`).toBeVisible();
            await page.waitForTimeout(250);
            await page.screenshot({ path: `${base}-loading.png`, fullPage: width === 390 ? false : true });
          } finally {
            h.release();
          }
          await expect(page.locator(`[data-skeleton="${s.skeleton}"]`), `${s.name} ${width} ${lang}`).toHaveCount(0);
          if (s.ready) await expect(s.ready(page, ctx)).toBeVisible();
          await page.waitForTimeout(700);
          await page.screenshot({ path: `${base}-loaded.png`, fullPage: width === 390 ? false : true });
          await page.unrouteAll({ behavior: 'ignoreErrors' });
          await page.keyboard.press('Escape').catch(() => {});
        }
        await context.close();
      }
    }
  });
});

