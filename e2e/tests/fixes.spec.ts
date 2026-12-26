import { test, expect } from './support/fixtures';
import { digits, phone, uid, word } from './support/api';
import { field, openAdminOrders, openEditOrder, orderRow, saveEditOrder, useAdminSession } from './support/ui';

// A tiny real PNG (1x1), stored the way an uploaded photo is stored: as a data URL
const UPLOADED_PHOTO =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==';

test.describe('Fixes', () => {
  test('edit an order whose uploaded photo fails to load: Save is blocked, the photo is never erased', async ({ page, api, guard }) => {
    const order = await api.createOrder({ productImage: UPLOADED_PHOTO, customerId: '' });
    expect((await api.getOrder(order.orderId)).body.productImage).toBe(UPLOADED_PHOTO);
    await useAdminSession(page, await api.adminToken());

    // The order's own photo request fails (the list leaves uploaded photos out)
    guard.allow(new RegExp(`request failed: GET .*/api/orders/${order.orderId}\\b`), /net::ERR_FAILED/);
    let failPhoto = true;
    await page.route(
      url => url.pathname === `/api/orders/${order.orderId}`,
      route => (failPhoto && route.request().method() === 'GET' ? route.abort('failed') : route.fallback())
    );

    // Edit Order is a full page since Dec 2026, and the admin list now carries the full order (photo
    // included). If the full copy cannot load the page uses the list copy, which has the photo; if the
    // list copy had no photo the form would not be shown at all (edit-order-load-failed).
    await openAdminOrders(page, order.orderId);
    await orderRow(page, order.orderId).getByTitle('Edit Order Info').click();
    await expect(page).toHaveURL(new RegExp(`/admin/orders/${order.orderId}/edit`));
    const failedBox = page.getByTestId('edit-order-load-failed');
    const photo = page.locator('form img[src^="data:image"]').first();
    await expect(failedBox.or(photo)).toBeVisible();
    const note = `Edited while photo failed ${uid()}`;
    await page.screenshot({ path: test.info().outputPath('photo-load-failed.png') });

    // What the old form sent in this case: an empty photo. The server keeps the stored photo.
    const r1 = await api.admin('PUT', `/api/orders/${order.orderId}`, { productImage: '', notes: 'api empty photo' });
    expect(r1.status).toBe(200);
    expect((await api.getOrder(order.orderId)).body.productImage).toBe(UPLOADED_PHOTO);
    // A form built from the list copy (productImageOmitted) never writes the photo either
    const r2 = await api.admin('PUT', `/api/orders/${order.orderId}`, { productImage: 'https://x.example.test/a.png', productImageOmitted: true });
    expect(r2.status).toBe(200);
    expect((await api.getOrder(order.orderId)).body.productImage).toBe(UPLOADED_PHOTO);

    // Retry loads the photo; saving then keeps it and saves the other change
    failPhoto = false;
    if (await failedBox.isVisible()) await page.getByRole('button', { name: 'Retry' }).click();
    await expect(failedBox).toBeHidden();
    const modal = page.locator('form').filter({ has: page.getByRole('button', { name: 'Save Order Changes' }) });
    await expect(modal.locator(`img[src^="data:image"]`).first()).toBeVisible();
    await modal.locator('#add-internal-note').fill(note);
    const sent = page.waitForRequest(r => r.method() === 'PUT' && r.url().includes(`/api/orders/${order.orderId}`));
    await saveEditOrder(page, modal, order.orderId);
    const body = (await sent).postDataJSON();
    expect(body.removePhoto, 'the photo is never removed').toBeFalsy();
    expect([undefined, UPLOADED_PHOTO], 'the photo is unchanged or not sent').toContain(body.productImage);

    const after = (await api.getOrder(order.orderId)).body;
    expect(after.productImage).toBe(UPLOADED_PHOTO);
    expect(after.notes).toBe(note);

    // Only an explicit removePhoto clears it
    const r3 = await api.admin('PUT', `/api/orders/${order.orderId}`, { removePhoto: true });
    expect(r3.status).toBe(200);
    expect((await api.getOrder(order.orderId)).body.productImage || '').toBe('');
  });

  test('an unattached order with the customer phone counts for the customer and blocks deleting it', async ({ page, api, guard }) => {
    guard.allowHttp(409);
    const custPhone = phone();
    // An older order, saved before the customer existed: no Customer ID, the phone in another format
    const formatted = `+964 ${custPhone.slice(1, 4)} ${custPhone.slice(4, 7)} ${custPhone.slice(7)}`;
    const order = await api.createOrder({ customerName: `${word(5)} ${word(6)}`, phone: formatted, customerId: '', productPrice: 30, shippingFee: 5 });
    const canceled = await api.createOrder({ phone: custPhone, customerId: '', productPrice: 100, shippingFee: 0, status: 'Canceled' });
    // An order attached to someone else with the same phone does not count
    const other = await api.createCustomer();
    await api.createOrderFor(other, { phone: custPhone });
    const customer = await api.createCustomer({ phone: custPhone });
    expect((await api.getOrder(order.orderId)).body.customerId || '').toBe('');

    const listed = (await api.listCustomers()).find(c => c.customerId === customer.customerId);
    expect(listed?.totalOrders).toBe(2);
    expect(Number(listed?.totalSpent)).toBeCloseTo(35, 2);

    // API delete is refused
    const del = await api.admin('DELETE', `/api/customers/${customer.customerId}`);
    expect(del.status).toBe(409);
    expect(del.body.code).toBe('CUSTOMER_HAS_ORDERS');

    // Screen: the count shows 2 orders, and "2 Orders" opens the orders list with both
    await useAdminSession(page, await api.adminToken());
    await page.goto('/admin/customers');
    await page.getByPlaceholder('Search').first().fill(customer.customerId);
    const row = page.locator('tr').filter({ hasText: customer.customerId });
    await expect(row).toHaveCount(1);
    await expect(row.getByRole('button', { name: /2 Orders/ })).toBeVisible();

    // Delete from the screen is refused and archive is offered
    await row.getByTitle('Delete Customer').click();
    await page.getByRole('button', { name: 'Delete Customer' }).last().click();
    const refused = page.waitForResponse(r => r.request().method() === 'DELETE' && r.url().includes(`/api/customers/`));
    await page.getByRole('button', { name: 'Yes, Permanently Delete' }).click();
    expect((await refused).status()).toBe(409);
    await expect(page.getByText(/cannot be deleted/).first()).toBeVisible();
    await page.screenshot({ path: test.info().outputPath('delete-refused.png') });
    expect((await api.listCustomers()).some(c => c.customerId === customer.customerId)).toBe(true);
    await page.keyboard.press('Escape');

    await page.goto('/admin/customers');
    await page.getByPlaceholder('Search').first().fill(customer.customerId);
    await page.locator('tr').filter({ hasText: customer.customerId }).getByRole('button', { name: /2 Orders/ }).click();
    await expect(page).toHaveURL(/\/admin\/orders\?search=/);
    await expect(orderRow(page, order.orderId)).toHaveCount(1);
    await expect(orderRow(page, canceled.orderId)).toHaveCount(1);
    await page.screenshot({ path: test.info().outputPath('customer-orders.png') });
  });

  test('orders search finds orders by Customer ID', async ({ page, api }) => {
    const customer = await api.createCustomer();
    const order = await api.createOrderFor(customer);
    await useAdminSession(page, await api.adminToken());
    await page.goto(`/admin/orders?search=${encodeURIComponent(customer.customerId)}`);
    await expect(orderRow(page, order.orderId)).toHaveCount(1);
  });

  test('an expired customer session on the homepage stays on the homepage; on My Account it asks to sign in', async ({ page, guard }) => {
    guard.allowHttp(401);
    const user = { id: 'x', name: 'Old Visitor', email: `old.${uid(6).toLowerCase()}@example.test`, role: 'user', phone: digits(phone()) };
    // A token the server refuses (bad signature), as an expired one is refused
    const badToken = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpZCI6IngiLCJyb2xlIjoidXNlciJ9.invalidsignature';
    const seed = async () => {
      await page.goto('/about');
      await page.evaluate(([t, u]) => {
        localStorage.setItem('ordercenter_user_token', t as string);
        localStorage.setItem('ordercenter_user_user', u as string);
      }, [badToken, JSON.stringify(user)]);
    };

    await seed();
    const me = page.waitForResponse(r => r.url().includes('/api/auth/me'));
    await page.goto('/');
    expect((await me).status()).toBe(401);
    await page.waitForTimeout(500);
    expect(new URL(page.url()).pathname).toBe('/');
    expect(await page.evaluate(() => localStorage.getItem('ordercenter_user_token'))).toBeNull();

    await seed();
    await page.goto('/account');
    await expect(page).toHaveURL(/\/login\?expired=1/);
  });
  test('dashboard: a slow full-order load does not reopen details or reset what the admin typed in Edit', async ({ page, api }) => {
    const order = await api.createOrder({ productImage: UPLOADED_PHOTO, customerId: '', productUrl: `www.shop.example.test/item/${uid()}` });
    await useAdminSession(page, await api.adminToken());
    // Every load of this order's full copy is slow
    await page.route(
      url => url.pathname === `/api/orders/${order.orderId}`,
      async route => {
        if (route.request().method() === 'GET') await new Promise(r => setTimeout(r, 1500));
        await route.fallback();
      }
    );
    await page.goto('/admin');
    const row = page.locator('tr').filter({ hasText: order.orderId });
    await expect(row).toHaveCount(1);
    await row.getByRole('button', { name: 'View' }).click();
    await expect(page.getByRole('heading', { name: 'Order Details' })).toBeVisible();
    // A product link typed without https:// still opens the shop
    await expect(page.getByRole('link', { name: 'Open Supplier URL' })).toHaveAttribute('href', `https://${order.productUrl}`);
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    // Edit Order is a full page since Dec 2026; the form appears once the full order (with photo) loaded
    await expect(page).toHaveURL(new RegExp(`/admin/orders/${order.orderId}/edit`));
    const modal = page.locator('form').filter({ has: page.getByRole('button', { name: 'Save Order Changes' }) });
    await expect(modal.locator(`img[src^="data:image"]`).first()).toBeVisible({ timeout: 15_000 });
    const note = `Typed after load ${uid()}`;
    await modal.locator('#add-internal-note').fill(note);
    // Any late slow load finishes: the details modal stays closed and the typed note stays
    await page.waitForTimeout(3500);
    await expect(page.getByRole('heading', { name: 'Order Details', exact: true })).toBeHidden();
    await expect(modal.locator('#add-internal-note')).toHaveValue(note);
    await expect(modal.locator(`img[src^="data:image"]`).first()).toBeVisible();
    await saveEditOrder(page, modal, order.orderId);
    const after = (await api.getOrder(order.orderId)).body;
    expect(after.notes).toBe(note);
    expect(after.productImage).toBe(UPLOADED_PHOTO);
  });
});
