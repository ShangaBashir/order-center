import { Locator, Page, expect } from '@playwright/test';
import { ADMIN_EMAIL } from './api';

type Scope = Page | Locator;

const xpathString = (s: string) => (s.includes('"') ? `concat("${s.split('"').join('", \'"\', "')}")` : `"${s}"`);

/**
 * The form control that follows a label containing `labelText`. Most forms in this app use
 * <label> elements without htmlFor, so getByLabel does not work; this finds the first input,
 * select or textarea after the label in document order.
 */
export function field(scope: Scope, labelText: string): Locator {
  return scope
    .locator(`xpath=.//label[contains(normalize-space(.), ${xpathString(labelText)})]/following::*[self::input or self::select or self::textarea][1]`)
    .first();
}

/** Puts an admin session in the browser (same keys the admin login writes). */
export async function useAdminSession(page: Page, token: string) {
  await page.goto('/admin/login');
  await page.evaluate(([t, email]) => {
    localStorage.setItem('ordercenter_admin_token', t);
    localStorage.setItem('ordercenter_admin_user', JSON.stringify({ id: 'admin_1', name: 'OrderCenter Admin', email, role: 'admin' }));
  }, [token, ADMIN_EMAIL]);
}

/** Puts a website customer session in the browser (same keys the customer login writes). */
export async function useCustomerSession(page: Page, token: string, user: any) {
  await page.goto('/login');
  await page.evaluate(([t, u]) => {
    localStorage.setItem('ordercenter_user_token', t as string);
    localStorage.setItem('ordercenter_user_user', u as string);
  }, [token, JSON.stringify(user)]);
}

/** The admin orders table row for an order */
export function orderRow(page: Page, orderId: string): Locator {
  return page.locator('tr').filter({ hasText: orderId });
}

/** Opens the admin orders page and waits for the order's row */
export async function openAdminOrders(page: Page, orderId?: string) {
  await page.goto('/admin/orders');
  // The table's "Order ID" header (exposed as a plain cell, not a columnheader, in Chrome)
  await expect(page.locator('table').getByText(/^\s*order id\s*$/i).first()).toBeVisible();
  if (orderId) {
    const search = page.getByPlaceholder('Search');
    if (await search.count()) await search.first().fill(orderId);
    await expect(orderRow(page, orderId)).toHaveCount(1);
  }
}

/**
 * Opens Edit Order for an order from the admin orders table. Since Dec 2026 this is a full page
 * (/admin/orders/<id>/edit, the Add Order form in edit mode); returns the form.
 */
export async function openEditOrder(page: Page, orderId: string): Promise<Locator> {
  await openAdminOrders(page, orderId);
  await orderRow(page, orderId).getByTitle('Edit Order Info').click();
  await expect(page).toHaveURL(new RegExp(`/admin/orders/${orderId}/edit`));
  await expect(page.getByRole('heading', { name: 'Edit Customer Order' })).toBeVisible();
  const form = page.locator('form').filter({ has: page.getByRole('button', { name: 'Save Order Changes' }) });
  await expect(field(form, 'Product Name')).not.toHaveValue('');
  return form;
}

/** Saves the Edit Order page and waits for the server to accept the change */
export async function saveEditOrder(page: Page, form: Locator, orderId: string) {
  const saved = page.waitForResponse(r => r.request().method() === 'PUT' && r.url().includes(`/api/orders/${orderId}`));
  await form.getByRole('button', { name: 'Save Order Changes' }).click();
  const res = await saved;
  expect(res.status(), `PUT /api/orders/${orderId}`).toBe(200);
  await expect(page).toHaveURL(/\/admin\/orders\/?$/);
}

/**
 * A JPEG of at least `minBytes`, drawn as random noise in the browser so it does not compress.
 * Returns the raw bytes.
 */
export async function makeLargeJpeg(page: Page, minBytes: number): Promise<Buffer> {
  const b64 = await page.evaluate(async (min) => {
    const encode = (size: number) => new Promise<Blob>((resolve) => {
      const c = document.createElement('canvas');
      c.width = size;
      c.height = Math.round(size * 0.75);
      const ctx = c.getContext('2d')!;
      const img = ctx.createImageData(c.width, c.height);
      for (let i = 0; i < img.data.length; i += 4) {
        img.data[i] = Math.random() * 255;
        img.data[i + 1] = Math.random() * 255;
        img.data[i + 2] = Math.random() * 255;
        img.data[i + 3] = 255;
      }
      ctx.putImageData(img, 0, 0);
      c.toBlob(b => resolve(b!), 'image/jpeg', 0.92);
    });
    let size = 1800;
    let blob = await encode(size);
    while (blob.size < min && size < 6000) {
      size = Math.ceil(size * Math.sqrt((min * 1.08) / blob.size));
      blob = await encode(size);
    }
    const buf = new Uint8Array(await blob.arrayBuffer());
    let bin = '';
    for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
    return btoa(bin);
  }, minBytes);
  return Buffer.from(b64, 'base64');
}

/** Horizontal overflow of the current page: width beyond the viewport, plus the widest culprits */
export async function horizontalOverflow(page: Page) {
  return page.evaluate(() => {
    const vw = document.documentElement.clientWidth;
    const sw = Math.max(document.documentElement.scrollWidth, document.body.scrollWidth);
    const culprits: string[] = [];
    if (sw > vw + 1) {
      for (const el of Array.from(document.body.querySelectorAll<HTMLElement>('*'))) {
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) continue;
        if (r.right > vw + 1 || r.left < -1) {
          // Skip elements inside a container that scrolls or clips horizontally on purpose
          let p: HTMLElement | null = el.parentElement;
          let clipped = false;
          while (p && p !== document.body) {
            const ox = getComputedStyle(p).overflowX;
            if (ox === 'auto' || ox === 'scroll' || ox === 'hidden' || ox === 'clip') { clipped = true; break; }
            p = p.parentElement;
          }
          if (clipped) continue;
          const id = el.id ? `#${el.id}` : '';
          const cls = typeof el.className === 'string' && el.className ? `.${el.className.trim().split(/\s+/).slice(0, 3).join('.')}` : '';
          culprits.push(`${el.tagName.toLowerCase()}${id}${cls} right=${Math.round(r.right)} text="${(el.innerText || '').trim().slice(0, 40)}"`);
          if (culprits.length >= 5) break;
        }
      }
    }
    return { viewport: vw, scrollWidth: sw, overflow: Math.max(0, sw - vw), culprits };
  });
}
