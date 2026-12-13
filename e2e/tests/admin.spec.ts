import fs from 'node:fs';
import { test, expect } from './support/fixtures';
import { ADMIN_EMAIL, ADMIN_PASSWORD, PHOTO_URL, digits, isoDate, phone, uid, word } from './support/api';
import { field, makeLargeJpeg, openAdminOrders, openEditOrder, orderRow, saveEditOrder, useAdminSession } from './support/ui';
import type { Page } from '@playwright/test';

/** Fills the Add Order form for a customer from the directory and submits it; returns the server's answer */
async function createOrderViaUI(page: Page, customerId: string, product: { name: string; url: string }, photo: { link?: string; file?: Buffer }) {
  await page.goto('/admin/add-order');
  await expect(page.getByRole('heading', { name: 'Create New Customer Order' })).toBeVisible();

  const customerSelect = field(page, 'Select Customer from Directory');
  await expect(customerSelect.locator(`option[value="${customerId}"]`)).toHaveCount(1);
  await customerSelect.selectOption(customerId);
  await expect(field(page, 'Customer Name')).not.toHaveValue('');

  await field(page, 'Product Name').fill(product.name);
  await field(page, 'Product Link / URL').fill(product.url);

  if (photo.link) {
    await page.getByRole('button', { name: 'By Link' }).click();
    await page.getByPlaceholder(/Paste image web address/).fill(photo.link);
  } else if (photo.file) {
    await page.getByRole('button', { name: 'By Upload' }).click();
    await page.locator('input[type="file"]').setInputFiles({ name: 'big-product-photo.jpg', mimeType: 'image/jpeg', buffer: photo.file });
  }
  await expect(page.getByAltText('Product Preview')).toBeVisible({ timeout: 30_000 });

  await field(page, 'Quantity').fill('2');
  // Pricing form (Dec 2026): cost / selling price and cost / sell shipping fee, each in $ or IQD
  await page.getByLabel('Selling Price ($)').fill('25');
  await page.getByLabel('Sell Shipping Fee ($)').fill('5');
  await field(page, 'Origin Country').fill('China');
  await field(page, 'Destination Country').fill('Iraq');
  await page.locator('#add-shipping-method').selectOption('Express Air');
  await field(page, 'Estimated Delivery Date').fill(isoDate(10));

  const created = page.waitForResponse(r => r.request().method() === 'POST' && /\/api\/orders\/?$/.test(new URL(r.url()).pathname), { timeout: 60_000 });
  await page.getByRole('button', { name: /Generate Order & Save/ }).click();
  const res = await created;
  const body = await res.json().catch(() => ({}));
  expect(res.status(), `POST /api/orders answered ${res.status()}: ${JSON.stringify(body).slice(0, 200)}`).toBe(201);
  await expect(page.getByText('Order created successfully.')).toBeVisible();
  const orderId: string = body.orderId || body.order?.orderId;
  await expect(page.getByText(orderId, { exact: true }).first()).toBeVisible();
  return { orderId, body };
}

test.describe('Admin', () => {
  test('login with the right password opens the dashboard', async ({ page }) => {
    await page.goto('/admin/login');
    await expect(page.getByRole('heading', { name: 'Admin Portal' })).toBeVisible();
    await page.locator('form input[type="text"]').fill(ADMIN_EMAIL);
    await page.locator('form input[type="password"]').fill(ADMIN_PASSWORD);
    await page.getByRole('button', { name: /Login to Dashboard/ }).click();

    await expect(page).toHaveURL(/\/admin\/?$/);
    await expect(page.getByRole('link', { name: 'Orders', exact: true })).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem('ordercenter_admin_token'))).toBeTruthy();

    // The session survives a reload
    await page.reload();
    await expect(page).toHaveURL(/\/admin\/?$/);
    await expect(page.getByRole('link', { name: 'Customers', exact: true })).toBeVisible();
  });

  test('login with a wrong password is refused with a message', async ({ page, guard }) => {
    guard.allowHttp(400, 401);
    await page.goto('/admin/login');
    await page.locator('form input[type="text"]').fill(ADMIN_EMAIL);
    await page.locator('form input[type="password"]').fill('WrongPassword999');
    await page.getByRole('button', { name: /Login to Dashboard/ }).click();

    await expect(page.locator('form .text-red-600, form [role="alert"]').first()).toBeVisible();
    await expect(page.locator('form')).toContainText(/invalid|incorrect|wrong|failed/i);
    await expect(page).toHaveURL(/\/admin\/login/);
    expect(await page.evaluate(() => localStorage.getItem('ordercenter_admin_token'))).toBeNull();

    // Opening the dashboard directly still sends the visitor to the login page
    await page.goto('/admin');
    await expect(page).toHaveURL(/\/admin\/login/);
  });

  test('create a customer (phone validation, Customer ID assigned)', async ({ page, api }) => {
    await useAdminSession(page, await api.adminToken());
    await page.goto('/admin/add-customer');
    const name = `${word(5)} ${word(7)}`;
    const email = `cust.${uid(6).toLowerCase()}@example.test`;

    await page.locator('input[name="name"]').fill(name);
    await page.locator('input[name="phone"]').fill('0770 12');
    await page.locator('input[name="address"]').fill('Salim Street, Sulaymaniyah');
    await expect(page.getByText(/Must be a full phone number/)).toBeVisible();

    await page.getByRole('button', { name: /Save Customer/ }).click();
    await expect(page.getByText(/Phone number must be a full phone number/)).toBeVisible();
    expect((await api.listCustomers()).filter(c => c.name === name), 'short phone must not create a customer').toHaveLength(0);

    const good = phone();
    await page.locator('input[name="phone"]').fill(good);
    await expect(page.locator('input[name="phone"]')).toHaveValue(/^07\d\d \d{3} \d{4}$/);
    await page.locator('input[name="email"]').fill(email);
    const created = page.waitForResponse(r => r.request().method() === 'POST' && r.url().includes('/api/customers'));
    await page.getByRole('button', { name: /Save Customer/ }).click();
    expect((await created).status()).toBe(201);
    await expect(page.getByText('Customer Successfully Created!')).toBeVisible();

    const matches = (await api.listCustomers()).filter(c => c.name === name);
    expect(matches, 'customer stored exactly once').toHaveLength(1);
    expect(digits(matches[0].phone)).toBe(good);
    expect(matches[0].customerId).toMatch(/^[A-Z0-9-]{4,}$/);
    await expect(page.getByText(matches[0].customerId).first()).toBeVisible();

    // Redirects to the directory, which lists the new customer
    await expect(page).toHaveURL(/\/admin\/customers/, { timeout: 10_000 });
    await expect(page.getByText(name).first()).toBeVisible();
  });

  test('create an order with a photo link', async ({ page, api }) => {
    const customer = await api.createCustomer();
    await useAdminSession(page, await api.adminToken());
    const product = { name: `Link Photo Jacket ${uid()}`, url: `https://shop.example.test/p/${uid()}` };
    const { orderId } = await createOrderViaUI(page, customer.customerId, product, { link: PHOTO_URL });

    const r = await api.getOrder(orderId);
    expect(r.status).toBe(200);
    expect(r.body.productName).toBe(product.name);
    expect(r.body.productUrl).toBe(product.url);
    expect(r.body.productImage).toBe(PHOTO_URL);
    expect(r.body.customerId).toBe(customer.customerId);
    expect(r.body.quantity).toBe(2);
    expect(Number(r.body.totalPrice)).toBeCloseTo(55, 2);
    expect(r.body.status).toBe('Purchased');
  });

  test('create an order with an uploaded 5 MB JPEG', async ({ page, api }) => {
    const customer = await api.createCustomer();
    const jpeg = await makeLargeJpeg(page, 5 * 1024 * 1024);
    expect(jpeg.length, 'test photo size').toBeGreaterThanOrEqual(5 * 1024 * 1024);
    await useAdminSession(page, await api.adminToken());

    const product = { name: `Upload Photo Shoes ${uid()}`, url: `https://shop.example.test/p/${uid()}` };
    const { orderId } = await createOrderViaUI(page, customer.customerId, product, { file: jpeg });

    const r = await api.getOrder(orderId);
    expect(r.status).toBe(200);
    expect(String(r.body.productImage)).toMatch(/^data:image\//);
    expect(r.body.productName).toBe(product.name);

    // The order with its photo shows in the list and in the details
    await openAdminOrders(page, orderId);
    await orderRow(page, orderId).getByTitle('View Order Details & Timeline').click();
    await expect(page.getByRole('heading', { name: 'Order Details' })).toBeVisible();
    await expect(page.locator(`img[src^="data:image"]`).first()).toBeVisible();
  });

  test('order list after reload shows the new order, stored exactly once', async ({ page, api }) => {
    const customer = await api.createCustomer();
    await useAdminSession(page, await api.adminToken());
    const product = { name: `Once Only Watch ${uid()}`, url: `https://shop.example.test/p/${uid()}` };
    const { orderId } = await createOrderViaUI(page, customer.customerId, product, { link: PHOTO_URL });

    await page.getByRole('button', { name: 'Go to Orders Management' }).click();
    await expect(page).toHaveURL(/\/admin\/orders/);
    await page.reload();
    await openAdminOrders(page);
    await page.getByPlaceholder('Search').first().fill(product.name);
    await expect(page.locator('tr').filter({ hasText: product.name })).toHaveCount(1);
    await expect(orderRow(page, orderId)).toHaveCount(1);

    const all = await api.allOrders();
    expect(all.filter(o => o.orderId === orderId), 'same Order ID stored once').toHaveLength(1);
    expect(all.filter(o => o.productName === product.name), 'order not created twice').toHaveLength(1);
  });

  test('edit an order: every field is saved and still changed after reload', async ({ page, api }) => {
    // Not attached to a customer: since Dec 2026 an attached order always shows the customer's live
    // name/phone/address, so its own contact fields are checked on an unattached order
    const order = await api.createOrder({ customerId: '' });
    await useAdminSession(page, await api.adminToken());

    const next = {
      customerName: `${word(5)} ${word(6)}`,
      phone: phone(),
      email: `edit.${uid(5).toLowerCase()}@example.test`,
      address: `${word(6)} Avenue 12, Duhok`,
      productName: `Edited Product ${uid()}`,
      productUrl: `https://shop.example.test/edited/${uid()}`,
      productImage: `${PHOTO_URL}?v=${uid()}`,
      quantity: '3',
      productPrice: '19.5',
      shippingFee: '7',
      originCountry: 'Turkey',
      destinationCountry: 'Iraq (Kurdistan)',
      shippingMethod: 'Sea Freight',
      estimatedDelivery: isoDate(30),
      approximateDeliveryDate: isoDate(35),
      notes: `Edited note ${uid()}`,
      status: 'Received in Warehouse',
    };

    let modal = await openEditOrder(page, order.orderId);
    await field(modal, 'Customer Name').fill(next.customerName);
    await field(modal, 'Phone Number').fill(next.phone);
    await field(modal, 'Email Address').fill(next.email);
    await field(modal, 'Delivery Address').fill(next.address);
    await field(modal, 'Product Name').fill(next.productName);
    await field(modal, 'Product Link / URL').fill(next.productUrl);
    // The attached photo is replaced: Remove, then By Link
    await modal.getByRole('button', { name: 'Remove' }).first().click();
    await modal.getByRole('button', { name: 'By Link' }).click();
    await modal.getByPlaceholder(/Paste image web address/).fill(next.productImage);
    await field(modal, 'Quantity').fill(next.quantity);
    await modal.getByLabel('Selling Price ($)').fill(next.productPrice);
    await modal.getByLabel('Sell Shipping Fee ($)').fill(next.shippingFee);
    await modal.locator('select:has(option[value="Done"])').selectOption(next.status);
    await field(modal, 'Origin Country').fill(next.originCountry);
    await field(modal, 'Destination Country').fill(next.destinationCountry);
    await modal.locator('#add-shipping-method').selectOption(next.shippingMethod);
    await field(modal, 'Estimated Delivery Date').fill(next.estimatedDelivery);
    await field(modal, 'Approximate Close Date').fill(next.approximateDeliveryDate);
    await modal.locator('#add-internal-note').fill(next.notes);
    await saveEditOrder(page, modal, order.orderId);

    // Server copy
    const r = await api.getOrder(order.orderId);
    expect(r.status).toBe(200);
    const o = r.body;
    expect.soft(o.customerName).toBe(next.customerName);
    expect.soft(digits(o.phone)).toBe(next.phone);
    expect.soft(o.email).toBe(next.email);
    expect.soft(o.address).toBe(next.address);
    expect.soft(o.productName).toBe(next.productName);
    expect.soft(o.productUrl).toBe(next.productUrl);
    expect.soft(o.productImage).toBe(next.productImage);
    expect.soft(Number(o.quantity)).toBe(3);
    expect.soft(Number(o.productPrice)).toBeCloseTo(19.5, 2);
    expect.soft(Number(o.shippingFee)).toBeCloseTo(7, 2);
    expect.soft(Number(o.totalPrice)).toBeCloseTo(3 * 19.5 + 7, 2);
    expect.soft(o.originCountry).toBe(next.originCountry);
    expect.soft(o.destinationCountry).toBe(next.destinationCountry);
    expect.soft(o.shippingMethod).toBe(next.shippingMethod);
    expect.soft(o.estimatedDelivery).toBe(next.estimatedDelivery);
    expect.soft(o.approximateDeliveryDate).toBe(next.approximateDeliveryDate);
    expect.soft(o.notes).toBe(next.notes);
    expect.soft(o.status).toBe(next.status);

    // Screen after a full reload
    await page.reload();
    modal = await openEditOrder(page, order.orderId);
    await expect.soft(field(modal, 'Customer Name')).toHaveValue(next.customerName);
    await expect.soft(field(modal, 'Phone Number')).toHaveValue(/\d/);
    expect.soft(digits(await field(modal, 'Phone Number').inputValue())).toBe(next.phone);
    await expect.soft(field(modal, 'Email Address')).toHaveValue(next.email);
    await expect.soft(field(modal, 'Delivery Address')).toHaveValue(next.address);
    await expect.soft(field(modal, 'Product Name')).toHaveValue(next.productName);
    await expect.soft(field(modal, 'Product Link / URL')).toHaveValue(next.productUrl);
    await expect.soft(modal.getByText(next.productImage)).toBeVisible();
    await expect.soft(field(modal, 'Quantity')).toHaveValue(next.quantity);
    await expect.soft(modal.getByLabel('Selling Price ($)')).toHaveValue(/^19\.5/);
    await expect.soft(modal.getByLabel('Sell Shipping Fee ($)')).toHaveValue(/^7/);
    await expect.soft(modal.locator('select:has(option[value="Done"])')).toHaveValue(next.status);
    await expect.soft(field(modal, 'Origin Country')).toHaveValue(next.originCountry);
    await expect.soft(field(modal, 'Destination Country')).toHaveValue(next.destinationCountry);
    await expect.soft(modal.locator('#add-shipping-method')).toHaveValue(next.shippingMethod);
    await expect.soft(field(modal, 'Estimated Delivery Date')).toHaveValue(next.estimatedDelivery);
    await expect.soft(field(modal, 'Approximate Close Date')).toHaveValue(next.approximateDeliveryDate);
    await expect.soft(modal.locator('#add-internal-note')).toHaveValue(next.notes);
  });

  test('attach an order to a customer by Customer ID in Edit Order', async ({ page, api }) => {
    const customer = await api.createCustomer();
    // An older order with another phone, not attached to anyone
    const order = await api.createOrder({ customerName: customer.name, phone: phone(), customerId: '' });
    expect((await api.getOrder(order.orderId)).body.customerId || '').toBe('');
    await useAdminSession(page, await api.adminToken());

    let modal = await openEditOrder(page, order.orderId);
    const select = field(modal, 'Select Customer from Directory');
    await expect(select).toBeVisible();
    await expect(select).toHaveValue('');
    await select.selectOption(customer.customerId);
    await saveEditOrder(page, modal, order.orderId);

    expect((await api.getOrder(order.orderId)).body.customerId).toBe(customer.customerId);

    await page.reload();
    modal = await openEditOrder(page, order.orderId);
    await expect(field(modal, 'Select Customer from Directory')).toHaveValue(customer.customerId);
  });

  test('change status Purchased > Received > Dispatched > Arrived > Done, and Canceled, with history', async ({ page, api }) => {
    const customer = await api.createCustomer();
    const order = await api.createOrderFor(customer);
    const canceled = await api.createOrderFor(customer, { productName: `To Cancel ${uid()}` });
    await useAdminSession(page, await api.adminToken());

    const path = ['Received in Warehouse', 'Dispatched from Warehouse', 'Arrived', 'Done'];
    for (const status of path) {
      const modal = await openEditOrder(page, order.orderId);
      await modal.locator('select:has(option[value="Done"])').selectOption(status);
      await saveEditOrder(page, modal, order.orderId);
      expect((await api.getOrder(order.orderId)).body.status, `status after choosing ${status}`).toBe(status);
      await expect(orderRow(page, order.orderId)).toContainText(status);
    }

    const done = (await api.getOrder(order.orderId)).body;
    expect(done.statusHistory.map((h: any) => h.status), 'one history entry per step, in order').toEqual(['Purchased', ...path]);
    for (const h of done.statusHistory) expect(new Date(h.date).getTime()).not.toBeNaN();

    const modal = await openEditOrder(page, canceled.orderId);
    await modal.locator('select:has(option[value="Done"])').selectOption('Canceled');
    await saveEditOrder(page, modal, canceled.orderId);
    const c = (await api.getOrder(canceled.orderId)).body;
    expect(c.status).toBe('Canceled');
    expect(c.statusHistory.map((h: any) => h.status)).toEqual(['Purchased', 'Canceled']);

    // The admin timeline shows the history after a reload
    await page.reload();
    await openAdminOrders(page, order.orderId);
    await orderRow(page, order.orderId).getByTitle('View Order Details & Timeline').click();
    const details = page.locator('div.fixed').filter({ has: page.getByRole('heading', { name: 'Order Details' }) }).last();
    for (const status of ['Purchased', ...path]) {
      await expect(details.getByText(status, { exact: false }).first()).toBeVisible();
    }
  });

  test("edit a customer's phone: saved and still changed after reload", async ({ page, api }) => {
    const customer = await api.createCustomer();
    await useAdminSession(page, await api.adminToken());
    await page.goto('/admin/customers');
    await page.getByPlaceholder('Search').first().fill(customer.name);
    const row = page.locator('tr').filter({ hasText: customer.name });
    await expect(row).toHaveCount(1);
    await row.getByTitle('Edit Customer Info').click();

    const modal = page.locator('div.fixed').filter({ has: page.getByRole('heading', { name: 'Edit Customer Profile' }) }).last();
    const newPhone = phone();
    await field(modal, 'Phone Number').fill(newPhone);
    const saved = page.waitForResponse(r => r.request().method() === 'PUT' && r.url().includes('/api/customers/'));
    await modal.getByRole('button', { name: 'Save Changes' }).click();
    expect((await saved).status()).toBe(200);
    await expect(page.getByText(/Customer details updated/)).toBeVisible();

    const stored = (await api.listCustomers()).find(c => c.customerId === customer.customerId);
    expect(digits(stored?.phone)).toBe(newPhone);

    await page.reload();
    await page.getByPlaceholder('Search').first().fill(customer.name);
    const formatted = `${newPhone.slice(0, 4)} ${newPhone.slice(4, 7)} ${newPhone.slice(7)}`;
    await expect(page.locator('tr').filter({ hasText: customer.name })).toContainText(new RegExp(`${formatted}|${newPhone}`));
  });

  test('delete an order (two confirmations), gone after reload', async ({ page, api, guard }) => {
    guard.allowHttp(404);
    const order = await api.createOrder();
    await useAdminSession(page, await api.adminToken());
    await openAdminOrders(page, order.orderId);

    await orderRow(page, order.orderId).getByTitle('Delete Order').click();
    await page.getByRole('button', { name: 'Yes, Delete Order' }).click();
    const deleted = page.waitForResponse(r => r.request().method() === 'DELETE' && r.url().includes(`/api/orders/${order.orderId}`));
    await page.getByRole('button', { name: 'Permanently Delete Order' }).click();
    expect((await deleted).status()).toBe(200);
    await expect(orderRow(page, order.orderId)).toHaveCount(0);

    await page.reload();
    await openAdminOrders(page);
    await page.getByPlaceholder('Search').first().fill(order.orderId);
    await expect(orderRow(page, order.orderId)).toHaveCount(0);
    expect((await api.getOrder(order.orderId)).status).toBe(404);
  });

  test('website content: save shows on the public page, reset restores defaults', async ({ page, api }) => {
    await useAdminSession(page, await api.adminToken());
    await page.goto('/admin/website');
    const titleEn = field(page, 'Main Hero Title (Headline)');
    await expect(titleEn).toBeVisible({ timeout: 20_000 });
    const original = await titleEn.inputValue();
    const marker = `E2E Hero Title ${uid()}`;

    await titleEn.fill(marker);
    const saved = page.waitForResponse(r => r.request().method() === 'PUT' && /\/api\/website-content\/?$/.test(new URL(r.url()).pathname));
    await page.getByRole('button', { name: /^Save .*Changes/ }).first().click();
    expect((await saved).status()).toBe(200);
    await expect(page.getByText(/saved & published live/i)).toBeVisible();

    // Public home page shows the change (fresh visitor)
    const visitor = await page.context().browser()!.newContext();
    const pub = await visitor.newPage();
    await pub.goto(new URL('/', process.env.E2E_BASE_URL).toString());
    await expect(pub.getByText(marker).first()).toBeVisible();

    // Reset to factory defaults (typed confirmation)
    await page.reload();
    page.once('dialog', d => d.accept('RESET'));
    const historyToggle = page.getByTestId('cms-history-toggle');
    await expect(field(page, 'Main Hero Title (Headline)')).toBeVisible({ timeout: 20_000 });
    if (await historyToggle.count()) await historyToggle.click();
    const resetDone = page.waitForResponse(r => r.request().method() === 'POST' && r.url().includes('/api/website-content/reset'));
    await page.getByRole('button', { name: /Reset all to factory defaults|Reset/ }).first().click();
    expect((await resetDone).status()).toBe(200);
    await expect(page.getByText(/reset to factory defaults/i).first()).toBeVisible();

    const content = await api.call('GET', '/api/website-content');
    expect(content.body?.data?.home?.hero?.title?.en).not.toBe(marker);
    await pub.reload();
    await expect(pub.locator('body')).not.toContainText(marker);
    if (original && original !== marker) {
      await expect(pub.getByText(original).first()).toBeVisible();
    }
    await visitor.close();
  });

  test('backup download contains the orders and customers', async ({ page, api }) => {
    const customer = await api.createCustomer();
    const order = await api.createOrderFor(customer);
    await useAdminSession(page, await api.adminToken());
    await page.goto('/admin/settings');
    await expect(page.getByText('System Backup & Data Recovery')).toBeVisible();

    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: /Backup All Data|Download.*Backup|Export.*Backup/i }).first().click();
    const file = await download;
    expect(file.suggestedFilename()).toMatch(/backup.*\.json$/i);
    const saved = await file.path();
    const json = JSON.parse(fs.readFileSync(saved!, 'utf8'));
    const orders = json.orders || json.backup?.orders || [];
    const customers = json.customers || json.backup?.customers || [];
    expect(orders.some((o: any) => o.orderId === order.orderId), 'backup has the new order').toBe(true);
    expect(customers.some((c: any) => c.customerId === customer.customerId), 'backup has the new customer').toBe(true);
    await expect(page.getByText(/Backup generated & downloaded successfully/)).toBeVisible();

    // The server download endpoint answers as an attachment too
    const direct = await api.req.get('/api/backup/download', { headers: { Authorization: `Bearer ${await api.adminToken()}` } });
    expect(direct.status()).toBe(200);
    expect(direct.headers()['content-disposition'] || '').toMatch(/attachment/);
  });

  test('logout ends the admin session', async ({ page, api }) => {
    await useAdminSession(page, await api.adminToken());
    await page.goto('/admin');
    await page.getByRole('button', { name: 'Logout' }).first().click();
    await page.getByRole('button', { name: 'Yes, Log Out' }).click();
    await expect(page).toHaveURL(/\/admin\/login/);
    expect(await page.evaluate(() => localStorage.getItem('ordercenter_admin_token'))).toBeNull();

    await page.goto('/admin/orders');
    await expect(page).toHaveURL(/\/admin\/login/);
  });
});
