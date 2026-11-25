import crypto from 'node:crypto';
import { test, expect } from './support/fixtures';
import { ADMIN_EMAIL, Api, uid } from './support/api';

/** Every admin-only endpoint, with real ids so a missing check would really change data */
function adminRoutes(orderId: string, customerId: string) {
  const order = { customerName: 'X', phone: '07701234567', address: 'X', productName: 'X', productUrl: 'https://x.test', productImage: 'https://x.test/x.jpg', quantity: 1, productPrice: 1 };
  return [
    { method: 'GET', url: '/api/orders/next-id' },
    { method: 'POST', url: '/api/orders', data: order },
    { method: 'PUT', url: `/api/orders/${orderId}`, data: { productName: 'Hacked' } },
    { method: 'PUT', url: `/api/orders/${orderId}/status`, data: { status: 'Canceled' } },
    { method: 'DELETE', url: `/api/orders/${orderId}` },
    { method: 'GET', url: '/api/customers' },
    { method: 'POST', url: '/api/customers', data: { name: 'X', phone: '07701234567', address: 'X' } },
    { method: 'PUT', url: `/api/customers/${customerId}`, data: { name: 'Hacked', phone: '07709999999', address: 'X' } },
    { method: 'DELETE', url: `/api/customers/${customerId}` },
    { method: 'PUT', url: '/api/website-content', data: { home: {} } },
    { method: 'POST', url: '/api/website-content/reset', data: { confirm: 'RESET' } },
    { method: 'GET', url: '/api/website-content/history', optional: true },
    { method: 'GET', url: '/api/backup' },
    { method: 'GET', url: '/api/backup/download' },
  ] as { method: string; url: string; data?: any; optional?: boolean }[];
}

/** Routes that exist on this build (optional ones are dropped when the admin gets 404) */
async function existingRoutes(api: Api, routes: ReturnType<typeof adminRoutes>) {
  const out = [];
  for (const r of routes) {
    if (r.optional) {
      const probe = await api.admin(r.method, r.url);
      if (probe.status === 404) continue;
    }
    out.push(r);
  }
  return out;
}

const b64url = (buf: Buffer | string) => Buffer.from(buf).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
const signHs256 = (payload: object, secret: string) => {
  const head = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = b64url(JSON.stringify({ ...payload, iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 3600 }));
  const sig = b64url(crypto.createHmac('sha256', secret).update(`${head}.${body}`).digest());
  return `${head}.${body}.${sig}`;
};

test.describe('Security', () => {
  test('every admin route answers 401 without a token and 403 with a customer token', async ({ api }) => {
    const customer = await api.createCustomer();
    const order = await api.createOrderFor(customer);
    const routes = await existingRoutes(api, adminRoutes(order.orderId, customer.customerId));
    const plainUser = await api.register();
    const linked = await api.linkedCustomer();

    for (const r of routes) {
      const none = await api.call(r.method, r.url, { data: r.data });
      expect.soft(none.status, `${r.method} ${r.url} without a token`).toBe(401);
      for (const [who, token] of [['standard user', plainUser.token], ['verified customer', linked.token]] as const) {
        const res = await api.call(r.method, r.url, { token, data: r.data });
        expect.soft(res.status, `${r.method} ${r.url} with a ${who} token`).toBe(403);
      }
    }

    // Nothing was changed by the refused calls
    const after = await api.getOrder(order.orderId);
    expect(after.status).toBe(200);
    expect(after.body.productName).toBe(order.productName);
    expect(after.body.status).toBe('Purchased');
    const stillThere = (await api.listCustomers()).find(c => c.customerId === customer.customerId);
    expect(stillThere?.name).toBe(customer.name);
  });

  test("the demo token 'demo_admin_jwt_token' and forged tokens are refused", async ({ api }) => {
    const customer = await api.createCustomer();
    const order = await api.createOrderFor(customer);
    const routes = await existingRoutes(api, adminRoutes(order.orderId, customer.customerId));
    const forgedDevSecret = signHs256({ id: 'admin_1', role: 'admin', email: ADMIN_EMAIL, name: 'Forged' }, 'supersecretjwtkey');
    const forgedNoSig = `${b64url(JSON.stringify({ alg: 'none', typ: 'JWT' }))}.${b64url(JSON.stringify({ id: 'admin_1', role: 'admin' }))}.`;

    for (const [label, token] of [['demo token', 'demo_admin_jwt_token'], ['token signed with the dev default secret', forgedDevSecret], ['unsigned token', forgedNoSig]] as const) {
      for (const r of routes) {
        const res = await api.call(r.method, r.url, { token, data: r.data });
        expect.soft([401, 403], `${r.method} ${r.url} with the ${label} answered ${res.status}`).toContain(res.status);
      }
      const orders = await api.call('GET', '/api/orders', { token });
      expect.soft([401, 403], `GET /api/orders with the ${label}`).toContain(orders.status);
      const one = await api.call('GET', `/api/orders/${order.orderId}`, { token });
      expect.soft([401, 403], `GET /api/orders/:id with the ${label}`).toContain(one.status);
      const track = await api.call('GET', `/api/tracking/${order.orderId}`, { token });
      expect.soft([401, 403], `GET /api/tracking/:id with the ${label}`).toContain(track.status);
    }
    expect((await api.getOrder(order.orderId)).body.productName).toBe(order.productName);
  });

  test('sign-up with a reserved admin email is refused (API and screen)', async ({ api, page, guard }) => {
    guard.allowHttp(400, 403, 409);
    const reserved = [ADMIN_EMAIL, `  ${ADMIN_EMAIL.toUpperCase()} `, 'admin@ordercenter.iq', 'shanga.bashir22@gmail.com'];
    for (const email of reserved) {
      const res = await api.call('POST', '/api/auth/register', {
        data: { name: 'Fake Admin', email, password: 'Sneaky-123456', phone: '07701234567', isCustomer: false },
      });
      expect.soft([400, 403, 409], `register ${JSON.stringify(email)} answered ${res.status}`).toContain(res.status);
      expect.soft(res.body?.token, `no token for ${email}`).toBeFalsy();
      const login = await api.login(email.trim().toLowerCase(), 'Sneaky-123456');
      expect.soft(login.body?.user?.role, `cannot log in as ${email} with the sign-up password`).not.toBe('admin');
      expect.soft(login.status).not.toBe(200);
    }

    // The sign-up form shows the refusal
    await page.goto('/login?mode=register');
    await page.getByPlaceholder('Enter your full name').fill('Fake Admin');
    await page.getByPlaceholder('Enter your email').fill(ADMIN_EMAIL);
    await page.locator('input[type="tel"]').fill('0770 123 4567');
    await page.getByPlaceholder('Enter your password').fill(`Sneaky-${uid()}`);
    await page.locator('form button[type="submit"]').click();
    await expect(page.getByText(/already exists|not allowed|reserved|cannot be used/i).first()).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem('ordercenter_user_token'))).toBeNull();
  });
});
