import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { request as pwRequest } from '@playwright/test';
import { MongoClient, BSON } from 'mongodb';

const EJSON = BSON.EJSON;
import { test, expect } from './support/fixtures';
import { ADMIN_PASSWORD, Api, uid } from './support/api';
import { useAdminSession, horizontalOverflow } from './support/ui';

// "Download all data" (Admin -> Data & backup, switch adminDataExport).
// The ZIP is compared with the throwaway in-memory test database (E2E_MONGO_URI, read only).

const MONGO_URI = process.env.E2E_MONGO_URI || '';
const SHOT_DIR = process.env.E2E_SHOT_DIR || '';

// A real 1x1 PNG, stored on the order as a data URL (as the photo upload in the admin form does)
const PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const PNG = Buffer.from(PNG_B64, 'base64');
const sha256 = (b: Buffer | string) => crypto.createHash('sha256').update(b).digest('hex');

/** Per collection: document count and a hash of all documents (canonical EJSON, sorted by _id) */
async function snapshot(): Promise<Record<string, { count: number; hash: string }>> {
  const client = await MongoClient.connect(MONGO_URI);
  try {
    const db = client.db();
    const out: Record<string, { count: number; hash: string }> = {};
    const names = (await db.listCollections({}, { nameOnly: false }).toArray())
      .filter((c: any) => (c.type || 'collection') === 'collection' && !c.name.startsWith('system.'))
      .map(c => c.name).sort();
    for (const name of names) {
      const docs = await db.collection(name).find({}, { sort: { _id: 1 } }).toArray();
      out[name] = { count: docs.length, hash: sha256(docs.map(d => EJSON.stringify(d, { relaxed: false })).join('\n')) };
    }
    return out;
  } finally {
    await client.close();
  }
}

async function exportToken(api: Api, password = ADMIN_PASSWORD) {
  return api.admin('POST', '/api/admin/export/token', { password });
}

async function setFlag(on: boolean) {
  const ctx = await pwRequest.newContext({ baseURL: process.env.E2E_BASE_URL, extraHTTPHeaders: { 'cf-connecting-ip': '10.253.7.' + (on ? 1 : 2) } });
  try {
    const r = await new Api(ctx).admin('PUT', '/api/settings', { featureFlags: { adminDataExport: on } });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.featureFlags.adminDataExport).toBe(on);
  } finally {
    await ctx.dispose();
  }
  // The server caches settings for up to 5 s
  await new Promise(r => setTimeout(r, 5500));
}

test.describe.serial('Download all data', () => {
  test.beforeAll(() => {
    expect(MONGO_URI, 'E2E_MONGO_URI is set by run.sh').toMatch(/127\.0\.0\.1|localhost/);
  });

  test('refuses without login, for customers and with a wrong password', async ({ api }) => {
    for (const url of ['/api/admin/export/summary', '/api/admin/export/full']) {
      expect((await api.call('GET', url)).status, `${url} without login`).toBe(401);
    }
    expect((await api.call('POST', '/api/admin/export/token', { data: { password: 'x' } })).status).toBe(401);

    const customer = await api.register();
    for (const url of ['/api/admin/export/summary', '/api/admin/export/full']) {
      expect((await api.call('GET', url, { token: customer.token })).status, `${url} as customer`).toBe(403);
    }
    expect((await api.call('POST', '/api/admin/export/token', { token: customer.token, data: { password: customer.password } })).status).toBe(403);

    const wrong = await exportToken(api, 'not-the-password');
    expect(wrong.status).toBe(400);
    expect(wrong.body.code).toBe('WRONG_PASSWORD');
    expect(wrong.body.exportToken).toBeUndefined();
    const empty = await exportToken(api, '');
    expect(empty.status).toBe(400);

    // The admin session alone is not enough: /full needs a valid token from the password step
    const noToken = await api.admin('GET', '/api/admin/export/full');
    expect(noToken.status).toBe(403);
    expect(noToken.body.code).toBe('EXPORT_TOKEN_INVALID');
    const fake = await api.call('GET', '/api/admin/export/full', { token: await api.adminToken(), headers: { 'X-Export-Token': 'f'.repeat(64) } });
    expect(fake.status).toBe(403);
  });

  test('the ZIP holds every collection, the order photo as a file, a correct manifest; the data is unchanged', async ({ api, request }, testInfo) => {
    // Some data in several collections, including an order with a photo stored as a data URL
    const customer = await api.createCustomer();
    const order = await api.createOrderFor(customer, { productImage: `data:image/png;base64,${PNG_B64}`, productName: `Export photo ${uid()}` });
    await api.register();

    const summary = await api.admin('GET', '/api/admin/export/summary');
    expect(summary.status).toBe(200);
    const tok = await exportToken(api);
    expect(tok.status, JSON.stringify(tok.body)).toBe(200);

    const before = await snapshot();
    expect(Object.keys(before)).toEqual(expect.arrayContaining(['orders', 'customers', 'users']));
    for (const c of summary.body.collections) expect(c.count, `summary count ${c.name}`).toBe(before[c.name]?.count);

    const res = await request.get('/api/admin/export/full', {
      headers: { Authorization: `Bearer ${await api.adminToken()}`, 'X-Export-Token': tok.body.exportToken },
    });
    expect(res.status()).toBe(200);
    expect(res.headers()['content-type']).toContain('application/zip');
    expect(res.headers()['content-disposition']).toMatch(/attachment; filename="order-center-full-export-\d{8}-\d{4}\.zip"/);
    const zip = await res.body();

    const after = await snapshot();
    expect(after, 'the export must not change any data').toEqual(before);

    // The token is single use
    const again = await request.get('/api/admin/export/full', {
      headers: { Authorization: `Bearer ${await api.adminToken()}`, 'X-Export-Token': tok.body.exportToken },
    });
    expect(again.status()).toBe(403);

    const dir = testInfo.outputPath('zip');
    fs.mkdirSync(dir, { recursive: true });
    const zipFile = path.join(dir, 'export.zip');
    fs.writeFileSync(zipFile, zip);
    execFileSync('unzip', ['-q', '-o', zipFile, '-d', path.join(dir, 'x')]);
    const root = path.join(dir, 'x');

    // Every collection with the same documents as the database
    for (const [name, snap] of Object.entries(before)) {
      const file = path.join(root, 'data', `${name}.json`);
      expect(fs.existsSync(file), `data/${name}.json`).toBe(true);
      const docs = EJSON.parse(fs.readFileSync(file, 'utf8'), { relaxed: false }) as any[];
      expect(docs.length, `${name} count`).toBe(snap.count);
      expect(sha256(docs.map(d => EJSON.stringify(d, { relaxed: false })).join('\n')), `${name} content`).toBe(snap.hash);
      expect(fs.existsSync(path.join(root, 'data', `${name}.indexes.json`))).toBe(true);
    }
    // Full backup: password hashes are included
    const users = EJSON.parse(fs.readFileSync(path.join(root, 'data', 'users.json'), 'utf8')) as any[];
    expect(users.length).toBeGreaterThan(0);
    expect(String(users[0].password || '')).toMatch(/^\$2[aby]\$/);

    // The order photo as a real image file, byte for byte
    const imgDir = path.join(root, 'images', 'orders', order.orderId);
    expect(fs.existsSync(imgDir), `images/orders/${order.orderId}/`).toBe(true);
    const img = fs.readdirSync(imgDir);
    // Since Dec 2026 an order also keeps its photo on items[0], so the same photo can appear twice
    expect(img).toContain('1.png');
    for (const f of img) expect(fs.readFileSync(path.join(imgDir, f)).equals(PNG), f).toBe(true);

    // Manifest: counts per collection, and sha256 + size of every file in the ZIP
    const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
    for (const [name, snap] of Object.entries(before)) {
      expect(manifest.collections.find((c: any) => c.name === name)?.count, `manifest ${name}`).toBe(snap.count);
    }
    expect(manifest.totals.documents).toBe(Object.values(before).reduce((s, c) => s + c.count, 0));
    expect(manifest.images.some((i: any) => i.path === `images/orders/${order.orderId}/1.png` && i.field === 'productImage')).toBe(true);
    const listed = new Set<string>();
    for (const f of manifest.files) {
      const buf = fs.readFileSync(path.join(root, f.path));
      expect(buf.length, `size ${f.path}`).toBe(f.size);
      expect(sha256(buf), `sha256 ${f.path}`).toBe(f.sha256);
      listed.add(f.path);
    }
    // Every file in the ZIP (except the manifest itself) is listed
    const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : [path.relative(root, path.join(d, e.name)).split(path.sep).join('/')]);
    expect(walk(root).filter(p => p !== 'manifest.json').sort()).toEqual([...listed].sort());

    const readme = fs.readFileSync(path.join(root, 'README.txt'), 'utf8');
    expect(readme).toContain('THIS FILE IS SENSITIVE');
    expect(readme).toContain('HOW TO RESTORE');
  });

  test('admin page: summary, wrong password message, download from the card', async ({ page, api, guard }) => {
    guard.allowHttp(400);
    await useAdminSession(page, await api.adminToken());
    await page.goto('/admin');
    await page.getByRole('link', { name: 'Data & backup' }).first().click();
    await expect(page).toHaveURL(/\/admin\/data$/);
    const card = page.getByTestId('data-export-card');
    await expect(card.getByRole('heading', { name: 'Download all data' })).toBeVisible();
    await expect(card.getByTestId('data-export-summary').locator('tr[data-collection="orders"]')).toBeVisible();

    await card.getByTestId('data-export-password').fill('wrong-password');
    await card.getByTestId('data-export-download').click();
    await expect(card.getByTestId('data-export-error')).toHaveText('The password is not correct.');

    await card.getByTestId('data-export-password').fill(ADMIN_PASSWORD);
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      card.getByTestId('data-export-download').click(),
    ]);
    expect(download.suggestedFilename()).toMatch(/^order-center-full-export-\d{8}-\d{4}\.zip$/);
    const file = await download.path();
    expect(fs.statSync(file!).size).toBeGreaterThan(1000);
    await expect(card.getByTestId('data-export-done')).toBeVisible();
    // Still signed in (a wrong password never ends the session)
    await expect(page).toHaveURL(/\/admin\/data$/);
  });

  test('card on desktop and phone, English and Kurdish', async ({ page, api }) => {
    await useAdminSession(page, await api.adminToken());
    for (const lang of ['en', 'ku']) {
      for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: width > 500 ? 900 : 844 });
        await page.evaluate(l => localStorage.setItem('language', l), lang);
        await page.goto('/admin/data');
        const card = page.getByTestId('data-export-card');
        await expect(card.getByTestId('data-export-summary')).toBeVisible();
        await expect(card).toHaveAttribute('dir', lang === 'en' ? 'ltr' : 'rtl');
        if (lang === 'ku') await expect(card.getByRole('heading', { name: 'داگرتنی هەموو زانیارییەکان' })).toBeVisible();
        const o = await horizontalOverflow(page);
        expect(o.overflow, `overflow ${lang} ${width}: ${o.culprits.join('; ')}`).toBe(0);
        if (SHOT_DIR) {
          fs.mkdirSync(SHOT_DIR, { recursive: true });
          await page.screenshot({ path: path.join(SHOT_DIR, `data-export-${lang}-${width}.png`), fullPage: true });
        }
      }
    }
    await page.evaluate(() => localStorage.setItem('language', 'en'));
  });

  test('switch off: endpoints answer 403 FEATURE_DISABLED, menu item and card are hidden', async ({ page, api }) => {
    await setFlag(false);
    try {
      for (const [method, url] of [['GET', '/api/admin/export/summary'], ['POST', '/api/admin/export/token'], ['GET', '/api/admin/export/full']]) {
        const r = await api.admin(method, url, method === 'POST' ? { password: ADMIN_PASSWORD } : undefined);
        expect(r.status, `${method} ${url}`).toBe(403);
        expect(r.body.code).toBe('FEATURE_DISABLED');
      }
      await useAdminSession(page, await api.adminToken());
      await page.goto('/admin');
      await expect(page.getByRole('link', { name: 'Settings' }).first()).toBeVisible();
      await expect(page.getByRole('link', { name: 'Data & backup' })).toHaveCount(0);
      await page.goto('/admin/data');
      await expect(page.getByTestId('feature-unavailable')).toBeVisible();
      await expect(page.getByTestId('data-export-card')).toHaveCount(0);
    } finally {
      await setFlag(true);
    }
    expect((await api.admin('GET', '/api/admin/export/summary')).status).toBe(200);
  });
});
