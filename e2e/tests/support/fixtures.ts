import { test as base, expect, APIRequestContext, BrowserContext, Page, request as pwRequest } from '@playwright/test';
import { Api } from './api';

const BASE_URL = process.env.E2E_BASE_URL || '';
const ORIGIN = BASE_URL ? new URL(BASE_URL).origin : '';

// Every test gets its own fake client IP (sent as CF-Connecting-IP, which the backend reads as the
// visitor IP). The backend rate limits logins, sign-ups and Customer ID links per IP; without this
// the suite would block itself after a few tests. Real traffic always has this header overwritten by
// Cloudflare, so this does not weaken anything on the live site.
const randomIp = () => `10.${1 + Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 255)}.${1 + Math.floor(Math.random() * 250)}`;

/**
 * Collects console errors, uncaught page errors, failed same-origin requests and 5xx responses.
 * A test fails at the end if anything was collected that the test did not explicitly allow.
 */
export class Guard {
  private allowed: RegExp[] = [];
  private seen: string[] = [];

  /** Allow messages matching these patterns (e.g. the 4xx a refused action is expected to log). */
  allow(...patterns: RegExp[]) {
    this.allowed.push(...patterns);
  }

  /** Allow the "Failed to load resource: ... status of 4xx" console lines browsers log for 4xx answers. */
  allowHttp(...codes: number[]) {
    for (const code of codes) this.allowed.push(new RegExp(`status of ${code}\\b`));
  }

  record(message: string) {
    this.seen.push(message);
  }

  problems() {
    return this.seen.filter(m => !this.allowed.some(re => re.test(m)));
  }
}

const sameOrigin = (url: string) => {
  try { return new URL(url).origin === ORIGIN; } catch { return false; }
};

const watched = new WeakSet<Page>();

function watchPage(page: Page, guard: Guard) {
  if (watched.has(page)) return;
  watched.add(page);
  page.on('console', msg => {
    if (msg.type() !== 'error') return;
    const where = msg.location()?.url || '';
    // Errors from third-party resources (fonts, external images) are not the app's own
    if (where && !sameOrigin(where) && !where.startsWith('blob:') && !where.startsWith('data:')) return;
    guard.record(`console.error: ${msg.text()}${where ? ` (at ${where})` : ''}`);
  });
  page.on('pageerror', err => guard.record(`uncaught page error: ${err.message}`));
  page.on('requestfailed', req => {
    if (!sameOrigin(req.url())) return;
    const err = req.failure()?.errorText || '';
    // Navigation away and closed live-update streams are aborted on purpose
    if (/ERR_ABORTED|NS_BINDING_ABORTED/i.test(err)) return;
    guard.record(`request failed: ${req.method()} ${req.url()} ${err}`);
  });
  page.on('response', res => {
    if (sameOrigin(res.url()) && res.status() >= 500) {
      guard.record(`server error: ${res.status()} ${res.request().method()} ${res.url()}`);
    }
  });
}

async function protectContext(context: BrowserContext, ip: string) {
  // Never let the browser reach the production site from a test
  await context.route(/ordercenteriq\.com/i, route => route.abort('blockedbyclient'));
  await context.route(
    url => url.origin === ORIGIN && url.pathname.startsWith('/api/') && url.pathname !== '/api/tracking/events',
    route => route.continue({ headers: { ...route.request().headers(), 'cf-connecting-ip': ip } })
  );
}

type Fixtures = {
  clientIp: string;
  guard: Guard;
  api: Api;
  apiRequest: APIRequestContext;
};

export const test = base.extend<Fixtures>({
  clientIp: async ({}, use) => {
    await use(randomIp());
  },

  guard: async ({}, use) => {
    await use(new Guard());
  },

  context: async ({ context, clientIp, guard }, use) => {
    await protectContext(context, clientIp);
    context.on('page', p => watchPage(p, guard));
    await use(context);
  },

  page: async ({ page, guard }, use, testInfo) => {
    watchPage(page, guard);
    await use(page);
    const problems = guard.problems();
    if (problems.length) {
      await testInfo.attach('console-and-network-problems', { body: problems.join('\n'), contentType: 'text/plain' });
    }
    expect(problems, 'Unexpected console errors or failed requests on the page').toEqual([]);
  },

  apiRequest: async ({ clientIp }, use) => {
    const ctx = await pwRequest.newContext({
      baseURL: BASE_URL,
      extraHTTPHeaders: { 'cf-connecting-ip': clientIp },
    });
    await use(ctx);
    await ctx.dispose();
  },

  api: async ({ apiRequest }, use) => {
    await use(new Api(apiRequest));
  },
});

export { expect };
