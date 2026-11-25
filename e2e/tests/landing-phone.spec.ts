import { test, expect } from './support/fixtures';
import { request as pwRequest } from '@playwright/test';
import type { Page } from '@playwright/test';
import { Api } from './support/api';

// The phone design of the new landing page (/new, max-width 767px), behind the switches
// newLandingPhoneDesign (services carousel, journey panels, step cards, bottom-sheet menu) and
// newLandingActionBar (sticky "Start an order / Track package" bar). Both default ON.
// With E2E_SHOTS_DIR set, it also saves screenshots through the whole page at 360, 390 and 430 px
// in English and Kurdish, plus landscape 844x390.

const SHOTS = process.env.E2E_SHOTS_DIR || '';
const WA = 'https://wa.me/9647701566233?text=';

async function setFlags(flags: Record<string, boolean>, ip: string) {
  const ctx = await pwRequest.newContext({ baseURL: process.env.E2E_BASE_URL, extraHTTPHeaders: { 'cf-connecting-ip': ip } });
  try {
    const r = await new Api(ctx).admin('PUT', '/api/settings', { featureFlags: flags });
    expect(r.status, `PUT /api/settings: ${JSON.stringify(r.body)}`).toBe(200);
  } finally {
    await ctx.dispose();
  }
}

async function openPhone(page: Page, width = 390, height = 844, lang = 'en') {
  await page.setViewportSize({ width, height });
  await page.context().route(/^https:\/\/(wa\.me|api\.whatsapp\.com|www\.google\.com\/maps)\//, r =>
    r.fulfill({ status: 200, contentType: 'text/html', body: '<html><body>external</body></html>' })
  );
  await page.addInitScript(l => localStorage.setItem('language', l), lang);
  await page.goto('/new');
  await expect(page.getByTestId('new-landing')).toBeVisible();
  await page.waitForTimeout(900);
}

/** Jumps to y and lets Lenis / ScrollTrigger settle */
async function scrollTo(page: Page, y: number, wait = 700) {
  await page.evaluate(v => window.scrollTo(0, v), y);
  await page.waitForTimeout(wait);
}

const bar = (page: Page) => page.getByTestId('mobile-action-bar');
const barShown = (page: Page) => bar(page).evaluate(el => el.classList.contains('is-shown'));

test.describe('New landing page on phones: action bar, carousel, bottom sheet', () => {
  test.beforeAll(async () => setFlags({ newLandingPage: true, newLandingPhoneDesign: true, newLandingActionBar: true }, '10.252.1.1'));
  test.afterAll(async () => setFlags({ newLandingPage: false, newLandingPhoneDesign: true, newLandingActionBar: true }, '10.252.1.2'));

  test('the action bar appears after the hero, opens WhatsApp and tracking, hides with the menu and at the end', async ({ page }) => {
    await openPhone(page);
    await expect(bar(page)).toHaveCount(1);
    expect(await barShown(page), 'hidden over the hero').toBe(false);

    const heroEnd = await page.evaluate(() => {
      const h = document.querySelector<HTMLElement>('.ln-hero')!;
      return h.offsetTop + h.offsetHeight;
    });
    await scrollTo(page, heroEnd + 200);
    await expect.poll(() => barShown(page)).toBe(true);
    const box = await bar(page).boundingBox();
    expect(Math.round(box!.y + box!.height), 'sits on the bottom edge').toBe(844);

    const wa = bar(page).getByTestId('mobile-bar-whatsapp');
    await expect(wa).toHaveText(/Start an order/);
    expect(await wa.getAttribute('href')).toBe(await page.getByTestId('hero-whatsapp').getAttribute('href'));
    expect((await wa.getAttribute('href'))!.startsWith(WA)).toBe(true);

    await bar(page).getByTestId('mobile-bar-track').click();
    await expect(page.getByTestId('tracking-popup')).toBeVisible();
    await expect.poll(() => barShown(page), { message: 'hidden while the popup is open' }).toBe(false);
    await page.keyboard.press('Escape');
    await expect.poll(() => barShown(page)).toBe(true);

    // the top bar hides while scrolling down: scroll up a little so it comes back
    await scrollTo(page, heroEnd + 100);
    await expect.poll(() => barShown(page)).toBe(true);
    await page.getByTestId('landing-menu-btn').click();
    await expect(page.getByTestId('landing-mobile-menu')).toBeVisible();
    await expect.poll(() => barShown(page), { message: 'hidden while the menu is open' }).toBe(false);
    await page.keyboard.press('Escape');

    // over the final CTA and the footer the bar goes away (they carry the same buttons)
    const footerTop = await page.evaluate(() => document.querySelector<HTMLElement>('footer')!.offsetTop);
    await scrollTo(page, footerTop);
    await expect.poll(() => barShown(page)).toBe(false);
  });

  test('services are a swipeable carousel with dots; the menu is a bottom sheet', async ({ page }) => {
    await openPhone(page);
    const car = page.getByTestId('services-carousel');
    await car.scrollIntoViewIfNeeded();
    await expect(car.locator('> li')).toHaveCount(4);
    const dots = page.locator('#services .ln-dot-btn');
    await expect(dots).toHaveCount(4);
    await expect(dots.nth(0)).toHaveAttribute('aria-pressed', 'true');
    await dots.nth(2).click();
    await expect(dots.nth(2)).toHaveAttribute('aria-pressed', 'true');
    // the next card peeks in at the edge
    const w = await car.evaluate(el => (el.children[0] as HTMLElement).offsetWidth);
    expect(w).toBeLessThan(390 * 0.9);
    await expect(page.locator('#services').getByRole('link', { name: /All services/ })).toHaveAttribute('href', '/services');

    await scrollTo(page, 0);
    await page.getByTestId('landing-menu-btn').click();
    const sheet = page.locator('.ln-sheet');
    await expect(sheet).toBeVisible();
    await page.waitForTimeout(500);
    const r = await sheet.boundingBox();
    expect(Math.round(r!.y + r!.height), 'anchored to the bottom').toBe(844);
    expect(Math.round(r!.width)).toBe(390);
    for (const name of ['Home', 'Services', 'How it works', 'About', 'Contact']) {
      const h = await sheet.getByRole('link', { name, exact: true }).evaluate(el => el.getBoundingClientRect().height);
      expect(h, name).toBeGreaterThanOrEqual(52);
    }
    const lang = await sheet.getByRole('button', { name: 'کوردی', exact: true }).evaluate(el => el.getBoundingClientRect().height);
    expect(lang).toBeGreaterThanOrEqual(52);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/phone-sheet-390-en.png` });
  });

  test('with the switches off the older phone layout comes back, with no bar and no gaps', async ({ page }) => {
    await setFlags({ newLandingPhoneDesign: false, newLandingActionBar: false }, '10.252.1.3');
    try {
      await openPhone(page);
      await expect(bar(page)).toHaveCount(0);
      await expect(page.getByTestId('services-carousel')).toHaveCount(0);
      await expect(page.locator('#services')).toHaveCount(1);
      await page.getByTestId('landing-menu-btn').click();
      await expect(page.getByTestId('landing-mobile-menu')).toBeVisible();
      await expect(page.locator('.ln-sheet')).toHaveCount(0);
    } finally {
      await setFlags({ newLandingPhoneDesign: true, newLandingActionBar: true }, '10.252.1.4');
    }
  });

  test('hero text on phones scrolls up and out fully opaque, never half-faded over the 3D (every 50 px)', async ({ page }) => {
    for (const [w, h] of [[360, 740], [390, 844]] as const) {
      for (const l of ['en', 'ku']) {
        await openPhone(page, w, h, l);
        let last = 0;
        for (let y = 0; y <= 400; y += 50) {
          await scrollTo(page, y, SHOTS ? 450 : 250);
          const st = await page.evaluate(() => {
            const t = document.querySelector<HTMLElement>('.ln-hero-text')!;
            const m = new DOMMatrix(getComputedStyle(t).transform);
            return { opacity: getComputedStyle(t).opacity, filter: t.style.filter, ty: m.m42 };
          });
          expect(st.opacity, `opacity at ${y}px`).toBe('1');
          expect(st.filter).toBe('');
          expect(st.ty, 'moves up, never down').toBeLessThanOrEqual(last + 1);
          last = st.ty;
          if (SHOTS) await page.screenshot({ path: `${SHOTS}/herotext-${w}-${l}-${String(y).padStart(3, '0')}.png` });
        }
      }
    }
  });

  test('hero -> journey hand-off on phones: one clean text layer at a time (screenshot every 100 px)', async ({ page }) => {
    for (const [w, h] of [[360, 740], [390, 844], [430, 932]] as const) {
      for (const l of ['en', 'ku']) {
        await openPhone(page, w, h, l);
        const { heroEnd, journeyTop } = await page.evaluate(() => {
          const hero = document.querySelector<HTMLElement>('.ln-hero')!;
          const j = document.getElementById('journey');
          return { heroEnd: hero.offsetTop + hero.offsetHeight, journeyTop: j ? j.getBoundingClientRect().top + scrollY : -1 };
        });
        // no overlap on phones: the journey (when present) starts where the hero ends
        if (journeyTop >= 0) expect(Math.abs(journeyTop - heroEnd), `journey overlaps the hero at ${w}`).toBeLessThanOrEqual(2);
        let i = 0;
        for (let y = Math.max(0, heroEnd - h * 1.3); y <= heroEnd + h * 0.3; y += 100, i++) {
          await scrollTo(page, y, SHOTS ? 500 : 150);
          // the hero's words are either fully shown or gone, never blurred, and the second line is not on phones
          const st = await page.evaluate(() => {
            const t = document.querySelector<HTMLElement>('.ln-hero-text');
            return { filter: t?.style.filter || '', next: document.querySelectorAll('.ln-hero [aria-hidden] .ln-gold-text').length };
          });
          expect(st.filter, 'no blur on phones').toBe('');
          expect(st.next, 'no second hero line on phones').toBe(0);
          if (SHOTS) await page.screenshot({ path: `${SHOTS}/handoff-${w}-${l}-${String(i).padStart(2, '0')}.png` });
        }
      }
    }
  });

  test('screenshots through the whole page (360 / 390 / 430, en + ckb, landscape)', async ({ page }) => {
    test.skip(!SHOTS, 'set E2E_SHOTS_DIR for screenshots');
    test.setTimeout(20 * 60_000);
    const runs: [number, number, string][] = [
      [360, 740, 'en'], [360, 740, 'ku'],
      [390, 844, 'en'], [390, 844, 'ku'],
      [430, 932, 'en'], [430, 932, 'ku'],
      [360, 740, 'ar'], [390, 844, 'ar'],
      [667, 375, 'en'], [667, 375, 'ar'],
      [844, 390, 'en'], [844, 390, 'ar'],
      [1024, 768, 'en'], [1024, 768, 'ar'],
      [1440, 900, 'en'], [1440, 900, 'ar'],
    ];
    const only = process.env.E2E_PHONE_SHOTS || '';
    for (const [w, h, l] of runs) {
      const tag = `${w}x${h}-${l}`;
      if (only && !only.split(',').includes(tag)) continue;
      await openPhone(page, w, h, l);
      const total = await page.evaluate(() => document.documentElement.scrollHeight);
      let i = 0;
      for (let y = 0; y < total - h / 2 && i < 60; y += Math.round(h * 0.85), i++) {
        await scrollTo(page, y, 900);
        await page.screenshot({ path: `${SHOTS}/phone-${tag}-${String(i).padStart(2, '0')}.png` });
      }
    }
  });
});
