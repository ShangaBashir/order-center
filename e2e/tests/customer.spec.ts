import { test, expect } from './support/fixtures';
import { phone, uid, word, digits } from './support/api';
import { field, horizontalOverflow, useCustomerSession } from './support/ui';
import type { Locator, Page } from '@playwright/test';

/** The My Orders card of one order on the account page (deepest block holding the id and the stepper) */
function orderCard(page: Page, orderId: string): Locator {
  return page.locator('div').filter({ hasText: `#${orderId}` }).filter({ has: page.getByRole('group') }).last();
}

async function openAccount(page: Page) {
  await page.goto('/account');
  await expect(page.getByRole('heading', { name: 'My Account' })).toBeVisible();
}

/** Submits the customer login form */
async function signInUI(page: Page, email: string, password: string) {
  await page.goto('/login');
  await expect(page.getByRole('heading', { name: 'Sign In to Your Account' })).toBeVisible();
  await page.getByPlaceholder('Enter your email').fill(email);
  await page.getByPlaceholder('Enter your password').fill(password);
  await page.getByRole('button', { name: 'Sign In to Account' }).click();
}

async function trackUI(page: Page, orderId: string) {
  await page.goto('/track');
  await expect(page.getByRole('heading', { name: 'Track Your Order' })).toBeVisible();
  await page.getByPlaceholder(/HB-2026|Order ID/).first().fill(orderId);
  const answered = page.waitForResponse(r => r.url().includes(`/api/tracking/${orderId}`) || r.url().includes(`/api/orders/${orderId}`));
  await page.getByRole('button', { name: 'Track Order' }).click();
  return answered;
}

test.describe('Customer', () => {
  test('sign up creates an account and signs it in', async ({ page, api }) => {
    const name = `${word(5)} ${word(6)}`;
    const email = `signup.${uid(8).toLowerCase()}@example.test`;
    const password = `Pw-${uid(8)}`;
    const tel = phone();

    await page.goto('/login?mode=register');
    await expect(page.getByRole('heading', { name: 'Create an Account' })).toBeVisible();
    await page.getByPlaceholder('Enter your full name').fill(name);
    await page.getByPlaceholder('Enter your email').fill(email);
    await page.locator('input[type="tel"]').fill(tel);
    await page.getByPlaceholder('Enter your password').fill(password);
    const registered = page.waitForResponse(r => r.url().includes('/api/auth/register'));
    await page.locator('form button[type="submit"]').click();
    expect((await registered).status()).toBe(201);
    // The success note shows only briefly before the site opens the home page
    await expect(page).toHaveURL(/\/$/, { timeout: 10_000 });
    expect(await page.evaluate(() => localStorage.getItem('ordercenter_user_token'))).toBeTruthy();

    // Signed in: the account page shows the new profile
    await openAccount(page);
    await expect(page.getByText(email).first()).toBeVisible();
    await expect(page.getByText(name).first()).toBeVisible();

    // The account really exists on the server
    const login = await api.login(email, password);
    expect(login.status).toBe(200);
    expect(login.body.user.role).not.toBe('admin');
  });

  test('login and logout', async ({ page, api }) => {
    const acc = await api.register();
    await signInUI(page, acc.email, acc.password);
    // The "Welcome back" note shows only briefly before the site opens the home page
    await expect(page).toHaveURL(/\/$/, { timeout: 10_000 });
    expect(await page.evaluate(() => localStorage.getItem('ordercenter_user_token'))).toBeTruthy();

    await openAccount(page);
    await expect(page.getByText(acc.email).first()).toBeVisible();
    await page.getByRole('button', { name: 'Sign Out' }).first().click();
    await page.getByRole('button', { name: 'Yes, Sign Out' }).click();
    await expect.poll(() => page.evaluate(() => localStorage.getItem('ordercenter_user_token'))).toBeNull();

    // After logout the account page is not available any more
    await page.goto('/account');
    await expect(page.getByText(acc.email)).toHaveCount(0);
  });

  test('link a Customer ID (refused for a stranger, accepted for the owner)', async ({ page, api, guard }) => {
    guard.allowHttp(400, 403, 404);
    const customer = await api.createCustomer();
    const stranger = await api.createCustomer();
    const acc = await api.register({ name: customer.name, phone: customer.phone });
    await useCustomerSession(page, acc.token, acc.user);
    await openAccount(page);

    const openModal = async () => {
      await page.locator('#become-customer-btn').or(page.getByRole('button', { name: /Become a Customer/ })).first().click();
      await expect(page.getByRole('heading', { name: /Become a Verified Customer|Update Customer ID|Customer ID/ }).first()).toBeVisible();
    };

    // Someone else's Customer ID (different phone/email) must not connect
    await openModal();
    await field(page, 'Enter Customer ID').fill(stranger.customerId);
    await page.getByRole('button', { name: /Link & Activate Customer|Send request|Request/ }).first().click();
    await expect(page.getByText(/could not be connected|not found|does not match|not belong/i).first()).toBeVisible();
    expect((await api.me(acc.token)).body.user?.customerId || '').not.toBe(stranger.customerId);
    await page.getByRole('button', { name: 'Cancel' }).first().click();

    // Own Customer ID
    await openModal();
    await field(page, 'Enter Customer ID').fill(customer.customerId);
    await page.getByRole('button', { name: /Link & Activate Customer|Send request|Request/ }).first().click();
    const outcome = page.getByText(/Successfully connected|request (was )?sent|waiting for|pending|approval/i).first();
    await expect(outcome).toBeVisible();
    const text = (await outcome.innerText()).toLowerCase();
    if (/request|waiting|pending|approval/.test(text)) {
      // Admin-approval flow: the account must stay unlinked until an admin approves
      expect((await api.me(acc.token)).body.user?.customerId || '').toBe('');
      test.fixme(true, `Customer ID linking became an admin-approval request ("${text}"); approval steps are not automated yet.`);
      return;
    }

    await expect(page.getByText('Verified Customer').first()).toBeVisible();
    await page.reload();
    await expect(page.getByText(customer.customerId).first()).toBeVisible();
    const me = await api.login(acc.email, acc.password);
    expect(me.body.user.customerId).toBe(customer.customerId);
  });

  test('My Orders shows only my own orders', async ({ page, api }) => {
    const a = await api.linkedCustomer();
    const b = await api.linkedCustomer();
    const a1 = await api.createOrderFor(a.customer);
    const a2 = await api.createOrderFor(a.customer);
    const b1 = await api.createOrderFor(b.customer);

    await useCustomerSession(page, a.token, a.user);
    await openAccount(page);
    await expect(page.getByText(`#${a1.orderId}`)).toBeVisible();
    await expect(page.getByText(`#${a2.orderId}`)).toBeVisible();
    await expect(page.getByText(a1.productName).first()).toBeVisible();
    await expect(page.getByText(`#${b1.orderId}`)).toHaveCount(0);
    await expect(page.getByText(b1.productName)).toHaveCount(0);

    // Same answer from the API the page uses
    for (const url of ['/api/orders', '/api/orders/mine']) {
      const r = await api.call('GET', url, { token: a.token });
      if (r.status === 404) continue;
      expect(r.status, url).toBe(200);
      const ids = (r.body as any[]).map(o => o.orderId);
      expect(ids, `${url} must not list another customer's order`).not.toContain(b1.orderId);
      if (url === '/api/orders') expect(ids).toEqual(expect.arrayContaining([a1.orderId, a2.orderId]));
    }
  });

  test('progress stepper shows the right step for each status', async ({ page, api }) => {
    const a = await api.linkedCustomer();
    const expected: Record<string, RegExp> = {
      'Purchased': /Step 1 of 5/,
      'Received in Warehouse': /Step 2 of 5/,
      'Dispatched from Warehouse': /Step 3 of 5/,
      'Arrived': /Step 4 of 5/,
      'Done': /Step 5 of 5/,
      'Canceled': /canceled|cancelled/i,
    };
    const orders: Record<string, string> = {};
    for (const status of Object.keys(expected)) {
      orders[status] = (await api.createOrderFor(a.customer, { status, productName: `Stepper ${status} ${uid()}` })).orderId;
    }

    await useCustomerSession(page, a.token, a.user);
    await openAccount(page);
    for (const [status, re] of Object.entries(expected)) {
      const card = orderCard(page, orders[status]);
      await expect.soft(card, `card for ${status}`).toHaveCount(1);
      const stepper = card.getByRole('group').first();
      await expect.soft(stepper, `stepper for ${status}`).toContainText(re);
      if (status !== 'Canceled') {
        await expect.soft(stepper, `stepper names the ${status} step`).toContainText(status === 'Received in Warehouse' ? /Warehouse/ : status === 'Dispatched from Warehouse' ? /Dispatched/ : status);
        // Exactly one step is "current" until the order is done
        await expect.soft(stepper.locator('[aria-current="step"]')).toHaveCount(status === 'Done' ? 0 : 1);
      }
    }

    // The tracking result shows the same step
    await page.goto(`/track?q=${orders['Arrived']}`);
    await expect(page.getByRole('group').first()).toContainText(/Step 4 of 5/);
  });

  test('no IQD on customer views of USD orders', async ({ page, api }) => {
    const a = await api.linkedCustomer();
    const order = await api.createOrderFor(a.customer, { currency: 'USD', productPrice: 30, shippingFee: 5 });
    const iqd = /\bIQD\b|د\.ع/;

    await useCustomerSession(page, a.token, a.user);
    await openAccount(page);
    const card = orderCard(page, order.orderId);
    await expect(card).toContainText('$');
    await expect(card).not.toContainText(iqd);
    await expect(page.locator('main')).not.toContainText(iqd);

    await card.getByRole('button', { name: 'Details' }).click();
    await expect(page.locator('div.fixed').last()).toBeVisible();
    await expect(page.locator('div.fixed').last()).not.toContainText(iqd);
    await page.keyboard.press('Escape');

    await page.goto(`/track?q=${order.orderId}`);
    await expect(page.getByText(order.productName).first()).toBeVisible();
    await expect(page.locator('body')).not.toContainText(iqd);
  });

  test('track my own order', async ({ page, api }) => {
    const a = await api.linkedCustomer();
    const order = await api.createOrderFor(a.customer, { status: 'Dispatched from Warehouse' });
    await useCustomerSession(page, a.token, a.user);

    const res = await trackUI(page, order.orderId);
    expect(res.status()).toBe(200);
    await expect(page.getByText(order.productName).first()).toBeVisible();
    await expect(page.getByText(/Dispatched/).first()).toBeVisible();

    // Opening the tracking link directly works too
    await page.goto(`/track?q=${order.orderId}`);
    await expect(page.getByText(order.productName).first()).toBeVisible();
  });

  test("tracking another customer's order is refused (screen and API)", async ({ page, api, guard }) => {
    guard.allowHttp(403, 404);
    const a = await api.linkedCustomer();
    const b = await api.linkedCustomer();
    const theirs = await api.createOrderFor(b.customer, { productName: `Private Item ${uid()}` });
    await useCustomerSession(page, a.token, a.user);

    const res = await trackUI(page, theirs.orderId);
    expect([403, 404]).toContain(res.status());
    await expect(page.getByText(/access denied|not (be )?found|could not find|unable|does not belong|only view your own/i).first()).toBeVisible();
    await expect(page.getByText(theirs.productName)).toHaveCount(0);
    await expect(page.getByText(b.customer.address)).toHaveCount(0);

    const list = await api.call('GET', '/api/orders', { token: a.token });
    expect(list.status).toBe(200);
    expect((list.body as any[]).map(o => o.orderId)).not.toContain(theirs.orderId);
    for (const url of [`/api/orders/${theirs.orderId}`, `/api/tracking/${theirs.orderId}`]) {
      const r = await api.call('GET', url, { token: a.token });
      expect([403, 404], `${url} answered ${r.status}`).toContain(r.status);
      const raw = JSON.stringify(r.body);
      expect(raw).not.toContain(theirs.productName);
      expect(raw).not.toContain(digits(b.customer.phone));
    }
    // By tracking number as well
    const withTracking = await api.createOrderFor(b.customer, { trackingNumber: `TRK${uid(8)}` });
    const t = await api.call('GET', `/api/tracking/${withTracking.trackingNumber}`, { token: a.token });
    expect([403, 404]).toContain(t.status);
  });

  test('add an order to my account by Order ID', async ({ page, api, guard }) => {
    guard.allowHttp(404);
    // Customer record without email: the account is connected by its phone
    const customer = await api.createCustomer({ email: '' });
    const acc = await api.register({ name: customer.name, phone: customer.phone });
    const linked = await api.link(acc.token, customer.customerId);
    expect(linked.status).toBe(200);
    // An order placed with this account's email (other phone), not attached to any Customer ID
    const order = await api.createOrder({ customerName: customer.name, email: acc.email, phone: phone(), customerId: '' });
    expect((await api.getOrder(order.orderId)).body.customerId || '').toBe('');
    const stranger = await api.createOrder({ productName: `Not Mine ${uid()}` });

    await useCustomerSession(page, linked.body.token, linked.body.user);
    await openAccount(page);
    const claimForm = page.getByTestId('claim-form');
    const input = claimForm.getByRole('textbox');

    await expect(page.getByText(`#${order.orderId}`)).toHaveCount(0);
    await input.fill(stranger.orderId);
    await claimForm.getByRole('button', { name: /Add order/ }).click();
    await expect(claimForm).toContainText(/No order with this ID/i);
    await expect(page.getByText(`#${stranger.orderId}`)).toHaveCount(0);

    await input.fill(order.orderId);
    await claimForm.getByRole('button', { name: /Add order/ }).click();
    await expect(claimForm).toContainText(/Order added to your account|already in your account/);
    await expect(page.getByText(`#${order.orderId}`)).toBeVisible();

    await page.reload();
    await expect(page.getByText(`#${order.orderId}`)).toBeVisible();
    await expect(page.getByText(`#${stranger.orderId}`)).toHaveCount(0);
  });

  test('edit my name and phone in My Account (saved after reload)', async ({ page, api }) => {
    const acc = await api.register();
    await useCustomerSession(page, acc.token, acc.user);
    await openAccount(page);

    const newName = `${word(5)} ${word(7)}`;
    const newPhone = phone();
    await page.getByRole('button', { name: /Edit name \/ phone/ }).click();
    await page.locator('#profile-name').fill(newName);
    await page.locator('#profile-phone').fill(newPhone);
    const saved = page.waitForResponse(r => r.url().includes('/api/auth/profile'));
    await page.locator('#profile-save-btn').click();
    expect((await saved).status()).toBe(200);
    await expect(page.locator('#profile-success')).toBeVisible();

    await page.reload();
    await expect(page.getByText(newName).first()).toBeVisible();
    expect(digits(await page.locator('#account-phone').innerText())).toBe(newPhone);

    const me = await api.login(acc.email, acc.password);
    expect(me.body.user.name).toBe(newName);
    expect(digits(me.body.user.phone)).toBe(newPhone);
  });

  test('forgot password shows a clear message', async ({ page, api, guard }) => {
    // The test backend has no email (SMTP) settings, like a server whose mail is not set up. The
    // customer must still get a clear answer; a 503 for "email could not be sent" is accepted here.
    guard.allowHttp(400, 429, 503);
    guard.allow(/server error: 503 POST .*\/api\/auth\/forgot-password/);
    const acc = await api.register();
    await page.goto('/login');
    await page.getByRole('button', { name: 'Forgot Password?' }).click();
    await expect(page.getByRole('heading', { name: 'Reset Your Password' })).toBeVisible();
    await page.getByPlaceholder('e.g. name@example.com').fill(acc.email);
    const answered = page.waitForResponse(r => r.url().includes('/api/auth/forgot-password'));
    await page.getByRole('button', { name: /Send Verification Code/ }).click();
    const res = await answered;

    // The success or error banner (not the page subtitle, which also mentions the code)
    const message = page.getByText(/If an account exists|has been sent|was sent|could not|couldn't|cannot|try again|unavailable|not available/i).first();
    await expect(message).toBeVisible();
    const text = await message.innerText();
    expect(text, 'message is written for people, not a raw technical error').not.toMatch(/Request failed with status code|Network Error|undefined|\[object|Error:/i);
    expect([200, 503], `forgot-password answered ${res.status()} with "${text}"`).toContain(res.status());
    if (res.status() === 503) {
      test.info().annotations.push({ type: 'note', description: `No email server in the test stack: the server answered 503 and the screen said "${text}"` });
    }
  });

  test('switching en / ckb / ar sets the text direction (RTL for ckb and ar)', async ({ page }) => {
    await page.goto('/');
    const pick = async (nativeName: string) => {
      await page.getByTitle('Language').first().click();
      await page.getByRole('button', { name: nativeName, exact: true }).click();
    };
    await expect(page.locator('html')).toHaveAttribute('dir', /ltr|^$/);

    await pick('کوردی');
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    await expect(page.locator('html')).toHaveAttribute('lang', /^(ku|ckb)/);

    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');

    await pick('العربية');
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    await expect(page.locator('html')).toHaveAttribute('lang', /^ar/);

    await pick('English');
    await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
    await expect(page.locator('html')).toHaveAttribute('lang', /^en/);
  });

  test.describe('phone layout 390x844', () => {
    test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

    test('main pages have no horizontal overflow (en and ckb)', async ({ page, api }) => {
      const a = await api.linkedCustomer();
      await api.createOrderFor(a.customer, { productName: `A rather long product name for the phone layout check ${uid()}` });
      await useCustomerSession(page, a.token, a.user);
      const pages = ['/', '/about', '/services', '/offers', '/products', '/contact', '/login', '/track', '/account'];
      for (const lang of ['en', 'ku']) {
        await page.evaluate(l => localStorage.setItem('language', l), lang);
        for (const path of pages) {
          await page.goto(path);
          // Live-update streams keep the network busy, so wait briefly for content instead of "idle"
          await page.waitForLoadState('load');
          await page.waitForTimeout(800);
          const o = await horizontalOverflow(page);
          expect.soft(o.overflow, `${lang} ${path}: page is ${o.scrollWidth}px wide on a ${o.viewport}px screen. ${o.culprits.join(' | ')}`).toBeLessThanOrEqual(1);
        }
      }
    });
  });
});
