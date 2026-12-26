import { test, expect } from './support/fixtures';
import { request as pwRequest } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { Api, uid } from './support/api';
import { useCustomerSession } from './support/ui';

// Every link and button of the new landing page (/new) does what the same thing does on the
// current site (Header.tsx, Footer.tsx, ContactPage): the shared track-order popup, the shared
// search, the account menu with the same session, the language switch, WhatsApp and tel links.
// Run at 1440 px (desktop top bar) and 390 px (phone: the mobile menu).

const FLAG = 'newLandingPage';
const WA = 'https://wa.me/9647701566233?text=';
const WA_TEXT = 'Hello Order Center, I would like to start an order.';
const SHOTS = process.env.E2E_SHOTS_DIR || '';

async function setFlag(api: Api, on: boolean) {
  const r = await api.admin('PUT', '/api/settings', { featureFlags: { [FLAG]: on } });
  expect(r.status, `PUT /api/settings: ${JSON.stringify(r.body)}`).toBe(200);
}

const SIZES = [
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'phone', width: 390, height: 844 },
] as const;

async function openNew(page: Page, width: number, height: number) {
  await page.setViewportSize({ width, height });
  // wa.me is a real outside site: answer it locally so a click can be followed without network
  await page.context().route(/^https:\/\/(wa\.me|api\.whatsapp\.com|www\.google\.com\/maps)\//, r =>
    r.fulfill({ status: 200, contentType: 'text/html', body: '<html><body>external</body></html>' })
  );
  await page.goto('/new');
  await expect(page.getByTestId('new-landing')).toBeVisible();
  await expect(page.getByTestId('landing-topbar')).toBeVisible();
}

const topbar = (page: Page) => page.getByTestId('landing-topbar');
const popup = (page: Page) => page.getByTestId('tracking-popup');

async function shot(page: Page, name: string) {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

/** Opens the phone menu and returns it */
async function openMenu(page: Page): Promise<Locator> {
  await page.getByTestId('landing-menu-btn').click();
  const menu = page.getByTestId('landing-mobile-menu');
  await expect(menu).toBeVisible();
  return menu;
}

async function expectTrackingPopup(page: Page) {
  await expect(popup(page)).toBeVisible();
  await expect(popup(page).getByRole('heading', { name: 'Track Your Order' })).toBeVisible();
  await expect(popup(page).getByPlaceholder(/Enter (your order or tracking number|Order ID, Tracking Number)/)).toBeFocused();
}

async function closePopupWithX(page: Page) {
  await popup(page).getByRole('button', { name: 'Close' }).click();
  await expect(popup(page)).toHaveCount(0);
}

/** The section's top lands just under the top bar after a nav click (smooth scroll) */
async function expectScrolledTo(page: Page, id: string) {
  // smooth scroll from above or below: wait until the top settles near the top bar
  await expect
    .poll(async () => Math.abs(await page.evaluate(i => Math.round(document.getElementById(i)!.getBoundingClientRect().top), id)), { timeout: 8000 })
    .toBeLessThan(200);
  expect(new URL(page.url()).pathname).toBe('/new');
}

test.describe.serial('New landing page: every link and button works like the current site', () => {
  test.beforeAll(async () => {
    const ctx = await pwRequest.newContext({ baseURL: process.env.E2E_BASE_URL, extraHTTPHeaders: { 'cf-connecting-ip': '10.251.1.1' } });
    try {
      await setFlag(new Api(ctx), true);
    } finally {
      await ctx.dispose();
    }
  });
  test.afterAll(async () => {
    const ctx = await pwRequest.newContext({ baseURL: process.env.E2E_BASE_URL, extraHTTPHeaders: { 'cf-connecting-ip': '10.251.1.2' } });
    try {
      await setFlag(new Api(ctx), false);
    } finally {
      await ctx.dispose();
    }
  });

  test('no link goes to "#" or nowhere, every button has a name, hash links have a target', async ({ page }) => {
    for (const s of SIZES) {
      await openNew(page, s.width, s.height);
      await page.waitForTimeout(1500);
      const bad = await page.evaluate(() => {
        const root = document.querySelector('[data-testid="new-landing"]')!;
        const out: string[] = [];
        root.querySelectorAll('a').forEach(a => {
          const h = a.getAttribute('href');
          if (h === null || h === '' || h === '#' || /^javascript:/i.test(h)) out.push(`link "${a.textContent?.trim()}" href=${h}`);
          else if (h.startsWith('#') && !document.getElementById(h.slice(1))) out.push(`link "${a.textContent?.trim()}" points to missing ${h}`);
        });
        root.querySelectorAll('button').forEach(b => {
          const name = (b.getAttribute('aria-label') || b.textContent || '').trim();
          if (!name) out.push(`button without a name: ${b.outerHTML.slice(0, 120)}`);
        });
        return out;
      });
      expect(bad, s.name).toEqual([]);
    }
  });

  for (const s of SIZES) {
    test(`${s.name}: nav links (Home, Services, How it works, About, Contact)`, async ({ page }) => {
      const phone = s.width < 1280;
      const nav = async () => (phone ? openMenu(page) : topbar(page).getByRole('navigation', { name: 'Main' }));

      for (const [name, path] of [['Home', '/'], ['About', '/about'], ['Contact', '/contact']] as const) {
        await openNew(page, s.width, s.height);
        await (await nav()).getByRole('link', { name, exact: true }).click();
        await expect(page).toHaveURL(new RegExp(`${path === '/' ? '/$' : path + '$'}`));
        if (path === '/about') await expect(page.locator('main')).toBeVisible();
      }

      for (const [name, id] of [['Services', 'services'], ['How it works', 'how']] as const) {
        await openNew(page, s.width, s.height);
        const n = await nav();
        await n.getByRole('link', { name, exact: true }).click();
        if (phone) await expect(page.getByTestId('landing-mobile-menu')).toHaveCount(0);
        await expectScrolledTo(page, id);
      }
    });

    test(`${s.name}: "Track package", hero "Track your order" and footer open the shared tracking popup`, async ({ page }) => {
      await openNew(page, s.width, s.height);
      await page.getByTestId('landing-track-btn').click();
      await expectTrackingPopup(page);
      await shot(page, `${s.name}-tracking-popup-en`);
      await closePopupWithX(page);

      await page.getByTestId('hero-track-btn').click();
      await expectTrackingPopup(page);
      await page.keyboard.press('Escape');
      await expect(popup(page)).toHaveCount(0);

      // Clicking outside the box closes it too
      await page.getByTestId('landing-track-btn').click();
      await expectTrackingPopup(page);
      await page.mouse.click(5, s.height - 5);
      await expect(popup(page)).toHaveCount(0);

      if (s.width < 1280) {
        const menu = await openMenu(page);
        await menu.getByRole('button', { name: 'Track package' }).click();
        await expect(page.getByTestId('landing-mobile-menu')).toHaveCount(0);
        await expectTrackingPopup(page);
        await closePopupWithX(page);
      }

      const footerBtn = page.getByTestId('footer-track-btn');
      await footerBtn.scrollIntoViewIfNeeded();
      await footerBtn.click();
      await expectTrackingPopup(page);
      await closePopupWithX(page);

      // Kurdish: the same popup, translated and right to left
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.waitForTimeout(600);
      if (s.width < 1280) {
        const menu = await openMenu(page);
        await menu.getByRole('button', { name: 'کوردی' }).click();
        await page.keyboard.press('Escape');
        await expect(page.getByTestId('landing-mobile-menu')).toHaveCount(0);
      } else {
        await topbar(page).getByRole('button', { name: 'کوردی' }).click();
      }
      await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
      await page.getByTestId('landing-track-btn').click();
      await expect(popup(page).getByRole('heading', { name: 'داواکاریەکەت شوێن بکەوە' })).toBeVisible();
      await shot(page, `${s.name}-tracking-popup-ckb`);
      await page.keyboard.press('Escape');
      await shot(page, `${s.name}-topbar-ckb`);
      if (s.width < 1280) {
        await openMenu(page);
        await shot(page, `${s.name}-mobile-menu-ckb`);
      }
    });

    test(`${s.name}: tracking my own order shows it; someone else's order is refused`, async ({ page, api, guard }) => {
      guard.allowHttp(403, 404);
      const a = await api.linkedCustomer();
      const b = await api.linkedCustomer();
      const mine = await api.createOrderFor(a.customer, { status: 'Dispatched from Warehouse', productName: `Mine ${uid()}` });
      const theirs = await api.createOrderFor(b.customer, { productName: `Private ${uid()}` });
      await useCustomerSession(page, a.token, a.user);
      await openNew(page, s.width, s.height);

      await page.getByTestId('landing-track-btn').click();
      await expectTrackingPopup(page);
      const box = popup(page);
      await box.getByPlaceholder(/Enter (your order or tracking number|Order ID, Tracking Number)/).fill(mine.orderId);
      const ok = page.waitForResponse(r => r.url().includes(`/${mine.orderId}`) && r.url().includes('/api/'));
      await box.getByRole('button', { name: 'Track Order' }).click();
      expect((await ok).status()).toBe(200);
      await expect(box.getByText(mine.productName).first()).toBeVisible();
      await expect(box.getByText(/Dispatched/).first()).toBeVisible();
      await expect(box.getByRole('link', { name: 'View Full Live Tracking Page' })).toHaveAttribute('href', `/tracking?id=${mine.orderId}`);
      await shot(page, `${s.name}-tracking-result`);

      await box.getByPlaceholder(/Enter (your order or tracking number|Order ID, Tracking Number)/).fill(theirs.orderId);
      const refused = page.waitForResponse(r => r.url().includes(`/${theirs.orderId}`) && r.url().includes('/api/'));
      await box.getByRole('button', { name: 'Track Order' }).click();
      expect([403, 404]).toContain((await refused).status());
      await expect(box.getByText(/access denied|not (be )?found|could not find|unable|does not belong|only view your own|can't|cannot/i).first()).toBeVisible();
      await expect(box.getByText(theirs.productName)).toHaveCount(0);
      await shot(page, `${s.name}-tracking-refused`);
    });

    test(`${s.name}: search finds a page and opens it`, async ({ page }) => {
      await openNew(page, s.width, s.height);
      if (s.width < 640) {
        const menu = await openMenu(page);
        await menu.getByRole('button', { name: 'Search' }).click();
      } else {
        await page.getByTestId('landing-search-btn').click();
      }
      const box = page.getByTestId('search-popup');
      await expect(box).toBeVisible();
      await box.getByPlaceholder(/search/i).fill('About');
      await box.getByRole('link', { name: /About Us/ }).click();
      await expect(page).toHaveURL(/\/about$/);
    });

    test(`${s.name}: language switch en / ckb / ar sets the same storage key and RTL`, async ({ page }) => {
      await openNew(page, s.width, s.height);
      const phone = s.width < 1280;
      for (const [label, code, dir] of [['کوردی', 'ku', 'rtl'], ['عربي', 'ar', 'rtl'], ['EN', 'en', 'ltr']] as const) {
        const scope = phone ? await openMenu(page) : topbar(page);
        await scope.getByRole('button', { name: label, exact: true }).click();
        await expect(page.locator('html')).toHaveAttribute('dir', dir);
        await expect(page.getByTestId('new-landing')).toHaveAttribute('dir', dir);
        expect(await page.evaluate(() => localStorage.getItem('language'))).toBe(code);
        if (phone) {
          await page.keyboard.press('Escape');
          await expect(page.getByTestId('landing-mobile-menu')).toHaveCount(0);
        }
      }
      // The choice is the site's: the home page opens in it too
      await (phone ? await openMenu(page) : topbar(page)).getByRole('button', { name: 'کوردی', exact: true }).click();
      await page.goto('/');
      await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
      await page.evaluate(() => localStorage.setItem('language', 'en'));
    });

    test(`${s.name}: account signed out offers Sign in / Create account`, async ({ page }) => {
      const phone = s.width < 640;
      for (const [name, url, heading] of [
        ['Sign In', /\/login$/, 'Sign In to Your Account'],
        ['Create Account', /\/register$/, 'Create an Account'],
      ] as const) {
        await openNew(page, s.width, s.height);
        if (phone) {
          const menu = await openMenu(page);
          await menu.getByRole('link', { name, exact: true }).click();
        } else {
          await page.getByTestId('landing-account-btn').click();
          await expect(page.getByTestId('landing-account-menu')).toBeVisible();
          await page.getByTestId('landing-account-menu').getByRole('menuitem', { name }).click();
        }
        await expect(page).toHaveURL(url);
        await expect(page.getByRole('heading', { name: heading })).toBeVisible();
      }
    });

    test(`${s.name}: account signed in shows the avatar, My Account and Sign out`, async ({ page, api }) => {
      const phone = s.width < 640;
      const a = await api.linkedCustomer();
      await useCustomerSession(page, a.token, a.user);
      await openNew(page, s.width, s.height);
      const initial = String(a.user.name || 'U').charAt(0).toUpperCase();

      if (phone) {
        const menu = await openMenu(page);
        await expect(menu.getByText(a.user.email)).toBeVisible();
        await shot(page, `${s.name}-mobile-menu-signed-in`);
        await menu.getByRole('link', { name: /My Account/ }).click();
      } else {
        await expect(page.getByTestId('landing-account-btn')).toHaveText(initial);
        await page.getByTestId('landing-account-btn').click();
        const m = page.getByTestId('landing-account-menu');
        await expect(m.getByText(a.user.email)).toBeVisible();
        await shot(page, `${s.name}-account-menu`);
        await m.getByRole('menuitem', { name: 'My Account' }).click();
      }
      await expect(page).toHaveURL(/\/account$/);
      await expect(page.getByRole('heading', { name: 'My Account' })).toBeVisible();

      await openNew(page, s.width, s.height);
      if (phone) {
        await (await openMenu(page)).getByRole('button', { name: 'Sign Out' }).click();
      } else {
        await page.getByTestId('landing-account-btn').click();
        await page.getByTestId('landing-account-menu').getByRole('menuitem', { name: 'Sign Out' }).click();
      }
      await page.getByRole('button', { name: 'Yes, Sign Out' }).click();
      await expect.poll(() => page.evaluate(() => localStorage.getItem('ordercenter_user_token'))).toBeNull();
      if (!phone) await expect(page.getByTestId('landing-account-btn')).toHaveAttribute('aria-label', 'Sign In');
      else await expect((await openMenu(page)).getByRole('link', { name: 'Sign In', exact: true })).toBeVisible();
    });

    test(`${s.name}: WhatsApp, Call us, footer phones, email, map and page links`, async ({ page }) => {
      await openNew(page, s.width, s.height);
      const root = page.getByTestId('new-landing');

      // Hero "Start an order" -> WhatsApp with the prefilled message (same number as ContactPage)
      const hero = page.getByTestId('hero-whatsapp');
      const href = await hero.getAttribute('href');
      expect(href?.startsWith(WA), String(href)).toBe(true);
      expect(decodeURIComponent(href!.slice(WA.length))).toBe(WA_TEXT);
      await expect(hero).toHaveAttribute('target', '_blank');
      const [wa] = await Promise.all([page.context().waitForEvent('page'), hero.click()]);
      await expect.poll(() => wa.url()).toContain('wa.me/9647701566233');
      await wa.close();

      // Every WhatsApp link on the page uses the same number and message
      const waLinks = await root.locator('a[href*="wa.me"]').evaluateAll(as => as.map(a => (a as HTMLAnchorElement).getAttribute('href')));
      expect(waLinks.length).toBeGreaterThanOrEqual(3);
      for (const h of waLinks) expect(h).toBe(href);

      // World zone card "Start an order" (when the 3D world section is on the page)
      const world = page.locator('#network');
      if (await world.count()) {
        // phones show the zone card as a collapsed chip: open it first
        const chip = world.locator('button[aria-expanded="false"]').first();
        if (await chip.count()) {
          await chip.scrollIntoViewIfNeeded();
          await chip.click();
        }
        await expect(world.getByRole('link', { name: 'Start an order' })).toHaveAttribute('href', href!);
      }

      // CTA "Order on WhatsApp" and "Call us"
      await expect(root.getByRole('link', { name: /Order on WhatsApp/ })).toHaveAttribute('href', href!);
      await expect(root.getByRole('link', { name: /Call us/ })).toHaveAttribute('href', 'tel:07701566233');

      // Footer: phones, WhatsApp, email, map
      const footer = page.locator('footer');
      await expect(footer.locator('a[href="tel:07701566233"]')).toHaveCount(1);
      await expect(footer.locator('a[href="tel:07511946651"]')).toHaveCount(1);
      await expect(footer.locator('a[href^="mailto:"]')).toHaveAttribute('href', 'mailto:Wazhamyassin98@gmail.com');
      await expect(footer.locator('a[href*="google.com/maps"]')).toHaveCount(1);

      // Services "All services" -> /services
      const all = root.getByRole('link', { name: /All services/ });
      await expect(all).toHaveAttribute('href', '/services');
      await all.evaluate(a => (a as HTMLElement).click());
      await expect(page).toHaveURL(/\/services$/);

      // Footer page links: the same pages as the site footer
      for (const [name, path] of [
        ['Home', /\/$/],
        ['About', /\/about$/],
        ['Contact', /\/contact$/],
        ['Offers', /\/offers$/],
        ['Products', /\/products$/],
        ['FAQ', /\/contact$/],
        ['Support', /\/contact$/],
      ] as const) {
        await openNew(page, s.width, s.height);
        const l = page.locator('footer').getByRole('link', { name, exact: true });
        await l.scrollIntoViewIfNeeded();
        await l.click();
        await expect(page, `footer ${name}`).toHaveURL(path);
      }
      for (const [name, id] of [['Services', 'services'], ['How it works', 'how']] as const) {
        await openNew(page, s.width, s.height);
        const l = page.locator('footer').getByRole('link', { name, exact: true });
        await l.scrollIntoViewIfNeeded();
        await l.click();
        await expectScrolledTo(page, id);
      }
    });
  }

  test('screenshots of the top bar and mobile menu in English', async ({ page }) => {
    await openNew(page, 1440, 900);
    await page.waitForTimeout(1200);
    await shot(page, 'desktop-topbar-en');
    await openNew(page, 390, 844);
    await page.waitForTimeout(1200);
    await shot(page, 'phone-topbar-en');
    await openMenu(page);
    await shot(page, 'phone-mobile-menu-en');
  });
});
