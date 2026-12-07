import crypto from 'node:crypto';
import { test, expect } from './support/fixtures';
import { useAdminSession } from './support/ui';
import { Api, uid, word } from './support/api';

// Members portal (Shanga, 2026-12-06): staff / member accounts, member orders, rewards, chat.
// Switches: Admin -> Settings -> Website sections -> "Members portal" (membersPortal) and
// "Members chat" (membersChat), both default ON.

const PORTAL_ROUTES = [
  { method: 'GET', url: '/api/members/users' },
  { method: 'GET', url: '/api/member-orders/dashboard' },
  { method: 'GET', url: '/api/member-orders' },
  { method: 'GET', url: '/api/member-orders/settings' },
  { method: 'GET', url: '/api/member-chat/conversations' },
  { method: 'GET', url: '/api/member-chat/general' },
  { method: 'GET', url: '/api/member-chat/contacts' },
  { method: 'GET', url: '/api/member-chat/events' },
];

async function setFlags(api: Api, flags: Record<string, boolean>) {
  const r = await api.admin('PUT', '/api/settings', { featureFlags: flags });
  expect(r.status, `PUT /api/settings: ${JSON.stringify(r.body)}`).toBe(200);
  for (const [k, v] of Object.entries(flags)) expect(r.body.featureFlags[k]).toBe(v);
}

async function createPortalAccount(api: Api, role: 'member' | 'staff') {
  const email = `${role}.${uid(8).toLowerCase()}@test.local`;
  const password = `Pass-${uid(10)}`;
  const created = await api.admin('POST', '/api/members/users', { name: `${word()} ${role}`, email, password, role });
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  const login = await api.call('POST', '/api/auth/login', { data: { email, password, portal: 'dashboard' } });
  expect(login.status, JSON.stringify(login.body)).toBe(200);
  return { id: created.body.id as string, email, password, token: login.body.token as string };
}

const b64url = (buf: Buffer | string) => Buffer.from(buf).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');

test.describe('Members portal', () => {
  test.afterEach(async ({ api }) => {
    await setFlags(api, { membersPortal: true, membersChat: true });
  });

  test('portal routes answer 401 without login and refuse forged or demo tokens', async ({ api }) => {
    const forged = `${b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))}.${b64url(JSON.stringify({ id: 'admin_1', role: 'admin', portal: 'dashboard' }))}.${b64url(crypto.randomBytes(32))}`;
    for (const r of PORTAL_ROUTES) {
      const none = await api.call(r.method, r.url);
      expect(none.status, `${r.method} ${r.url} without login`).toBe(401);
      const fake = await api.call(r.method, r.url, { token: forged });
      expect(fake.status, `${r.method} ${r.url} forged token`).toBe(401);
      const demo = await api.call(r.method, r.url, { token: 'demo_admin_jwt_token' });
      expect([401, 403], `${r.method} ${r.url} demo token`).toContain(demo.status);
    }
  });

  test('website customers get no portal access, also when they use a member email', async ({ api }) => {
    const member = await createPortalAccount(api, 'member');
    // A website account registered with the same email as the portal member
    const customer = await api.register({ email: member.email });
    for (const r of PORTAL_ROUTES) {
      const res = await api.call(r.method, r.url, { token: customer.token });
      expect(res.status, `${r.method} ${r.url} as customer`).toBe(403);
    }
    // A portal token cannot use the website customer routes
    const link = await api.call('POST', '/api/auth/link-customer', { token: member.token, data: { customerId: 'ABCD-123456' } });
    expect(link.status).toBe(403);
    // And it is not an admin
    const customers = await api.call('GET', '/api/customers', { token: member.token });
    expect(customers.status).toBe(403);
  });

  test('a member only sees their own data; other members and staff data stay hidden', async ({ api }) => {
    const a = await createPortalAccount(api, 'member');
    const b = await createPortalAccount(api, 'member');
    const staff = await createPortalAccount(api, 'staff');

    // Order assigned to member A only
    const created = await api.call('POST', '/api/member-orders', {
      token: staff.token,
      data: { photo: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', link: 'https://example.test/item', note: `secret ${uid()}`, assignedMemberId: a.id, contactName: 'Hidden Contact', contactPhone: '07701112233' },
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const orderId = String(created.body._id || created.body.order?._id || created.body.id || '');

    const listA = await api.call('GET', '/api/member-orders', { token: a.token });
    expect(listA.status).toBe(200);
    const seenByA = listA.body.find((o: any) => String(o._id) === orderId || o.orderCode === created.body.orderCode);
    expect(seenByA, 'member A sees the order assigned to them').toBeTruthy();
    expect(seenByA.contactPhone, 'members do not get the customer contact phone').toBeUndefined();

    const listB = await api.call('GET', '/api/member-orders', { token: b.token });
    expect(listB.status).toBe(200);
    expect(listB.body.some((o: any) => o.orderCode === created.body.orderCode), 'member B does not see A\'s order').toBe(false);

    // B cannot accept A's order, cannot read other accounts or another member's details
    const accept = await api.call('POST', `/api/member-orders/${created.body.orderCode}/accept`, { token: b.token });
    expect(accept.status).toBe(403);
    expect((await api.call('GET', '/api/members/users', { token: b.token })).status).toBe(403);
    expect((await api.call('GET', `/api/member-orders/members/${a.id}`, { token: b.token })).status).toBe(403);

    // Members get no phone numbers of the staff in their contact list, and no password hashes anywhere
    const contacts = await api.call('GET', '/api/member-chat/contacts', { token: b.token });
    expect(contacts.status).toBe(200);
    expect(contacts.body.every((c: any) => c.phone === undefined && c.password === undefined)).toBe(true);
    const users = await api.admin('GET', '/api/members/users');
    expect(JSON.stringify(users.body)).not.toMatch(/\$2[aby]\$/);

    // Member B cannot read A's private chat with staff
    const myA = await api.call('GET', '/api/member-chat/my-chats', { token: a.token });
    expect(myA.status).toBe(200);
    const convA = myA.body.activeConversation?._id;
    expect(convA).toBeTruthy();
    const readByB = await api.call('GET', `/api/member-chat/conversations/${convA}/messages`, { token: b.token });
    expect(readByB.status).toBe(403);
  });

  test('a removed portal account loses access at once', async ({ api }) => {
    const m = await createPortalAccount(api, 'member');
    expect((await api.call('GET', '/api/member-orders/dashboard', { token: m.token })).status).toBe(200);
    const del = await api.admin('DELETE', `/api/members/users/${m.id}`);
    expect(del.status).toBe(200);
    expect((await api.call('GET', '/api/member-orders/dashboard', { token: m.token })).status).toBe(401);
  });

  test('switches off: 403 FEATURE_DISABLED, no sign-in, menu hidden, deep link shows "not available"', async ({ api, page, guard }) => {
    const m = await createPortalAccount(api, 'member');

    await setFlags(api, { membersChat: false });
    const chat = await api.call('GET', '/api/member-chat/conversations', { token: m.token });
    expect(chat.status).toBe(403);
    expect(chat.body.code).toBe('FEATURE_DISABLED');
    expect((await api.call('GET', '/api/member-orders/dashboard', { token: m.token })).status).toBe(200);

    await setFlags(api, { membersPortal: false });
    for (const r of PORTAL_ROUTES.filter(r => !r.url.includes('member-chat/') || r.url.endsWith('/events'))) {
      const res = await api.admin(r.method, r.url);
      expect(res.status, `${r.method} ${r.url} switched off`).toBe(403);
      expect(res.body.code).toBe('FEATURE_DISABLED');
    }
    const login = await api.call('POST', '/api/auth/login', { data: { email: m.email, password: m.password, portal: 'dashboard' } });
    expect(login.status).toBe(403);
    expect(login.body.code).toBe('FEATURE_DISABLED');

    guard.allowHttp(403);
    await useAdminSession(page, await api.adminToken());
    await page.goto('/admin');
    await expect(page.getByRole('link', { name: 'Orders' }).first()).toBeVisible();
    await expect(page.getByRole('link', { name: /^Members/ })).toHaveCount(0);
    await page.goto('/admin/members/orders');
    await expect(page.getByTestId('feature-unavailable')).toBeVisible();
  });

  test('pages render for admin and member (en + ku, 1440 and 390)', async ({ api, page, browser, guard }) => {
    const m = await createPortalAccount(api, 'member');
    guard.allowHttp(403);
    await useAdminSession(page, await api.adminToken());
    for (const tab of ['dashboard', 'orders', 'chat', 'settings']) {
      await page.goto(`/admin/members/${tab}`);
      await expect(page.getByRole('button', { name: 'Dashboard' }).first()).toBeVisible();
      await expect(page.getByTestId('feature-unavailable')).toHaveCount(0);
      await page.waitForTimeout(500);
    }

    // Member signs in through the dashboard login and lands on the Members portal
    for (const [lang, width] of [['en', 1440], ['ku', 390]] as const) {
      const ctx = await browser.newContext({ viewport: { width, height: 900 } });
      await ctx.route(/ordercenteriq\.com/i, route => route.abort('blockedbyclient'));
      const p = await ctx.newPage();
      const errors: string[] = [];
      p.on('console', msg => { if (msg.type() === 'error' && !/status of 40[13]/.test(msg.text())) errors.push(msg.text()); });
      p.on('pageerror', e => errors.push(e.message));
      await p.goto('/admin/login');
      await p.evaluate(l => localStorage.setItem('language', l), lang);
      await p.reload();
      await p.locator('input[type="text"]').first().fill(m.email);
      await p.locator('input[type="password"]').first().fill(m.password);
      await p.locator('button[type="submit"]').click();
      await p.waitForURL(/\/admin\/members\/dashboard/);
      await expect(p.getByRole('button', { name: 'Orders' }).first()).toBeVisible();
      await expect(p.getByRole('button', { name: 'Members Settings' })).toHaveCount(0);
      // A member opening an admin page is sent back to the portal
      await p.goto('/admin/customers');
      await p.waitForURL(/\/admin\/members/);
      expect(errors, `console errors (${lang} ${width})`).toEqual([]);
      await ctx.close();
    }
  });
});
