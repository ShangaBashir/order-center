import { APIRequestContext, expect } from '@playwright/test';

export const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL || 'admin@test.local';
export const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD || 'AdminPass123';

/** A real image on the test site itself, used as "photo link" so no outside site is contacted */
export const PHOTO_URL = `${process.env.E2E_BASE_URL || ''}/logo.png`;

const LETTERS ='BCDFGHJKLMNPRSTVWZ';
const VOWELS = 'AEIOU';

/** Short random id, letters and digits */
export const uid = (n = 6) => Math.random().toString(36).slice(2, 2 + n).toUpperCase().padEnd(n, 'X');

/** A pronounceable random word (letters only, so Customer ID prefixes are clean) */
export const word = (len = 6) => {
  let w = '';
  for (let i = 0; i < len; i++) {
    const set = i % 2 === 0 ? LETTERS : VOWELS;
    w += set[Math.floor(Math.random() * set.length)];
  }
  return w[0] + w.slice(1).toLowerCase();
};

/** A random full Iraqi mobile number, digits only (07XX XXX XXXX) */
export const phone = () => '07' + ['70', '50', '51', '71', '80'][Math.floor(Math.random() * 5)] + String(Math.floor(1000000 + Math.random() * 8999999));

export const digits = (s?: string) => String(s || '').replace(/\D/g, '');

/** A date N days from today as YYYY-MM-DD */
export const isoDate = (daysAhead: number) => {
  const d = new Date(Date.now() + daysAhead * 86400000);
  return d.toISOString().slice(0, 10);
};

export interface Resp<T = any> {
  status: number;
  body: T;
}

export interface Account {
  name: string;
  email: string;
  password: string;
  phone: string;
  token: string;
  user: any;
}

export interface LinkedCustomer extends Account {
  customerId: string;
  customer: any;
}

export const ORDER_STATUSES = [
  'Purchased',
  'Received in Warehouse',
  'Dispatched from Warehouse',
  'Arrived',
  'Done',
] as const;

/** Thin helper over the real HTTP API (same origin, through the /api proxy). */
export class Api {
  private adminTok = '';

  constructor(public readonly req: APIRequestContext) {}

  async call<T = any>(method: string, url: string, opts: { token?: string | null; data?: any; headers?: Record<string, string> } = {}): Promise<Resp<T>> {
    const headers: Record<string, string> = { ...(opts.headers || {}) };
    if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
    const res = await this.req.fetch(url, { method, headers, data: opts.data, failOnStatusCode: false });
    let body: any = null;
    const text = await res.text();
    try { body = JSON.parse(text); } catch { body = text; }
    return { status: res.status(), body };
  }

  async adminToken(): Promise<string> {
    if (this.adminTok) return this.adminTok;
    const r = await this.call('POST', '/api/auth/login', { data: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD } });
    expect(r.status, `admin API login: ${JSON.stringify(r.body)}`).toBe(200);
    this.adminTok = r.body.token;
    return this.adminTok;
  }

  async admin<T = any>(method: string, url: string, data?: any): Promise<Resp<T>> {
    return this.call<T>(method, url, { token: await this.adminToken(), data });
  }

  // ---- customers (admin) ----
  async createCustomer(fields: { name?: string; phone?: string; email?: string; address?: string; notes?: string } = {}) {
    const data = {
      name: fields.name || `${word(5)} ${word(6)}`,
      phone: fields.phone || phone(),
      email: fields.email ?? '',
      address: fields.address || `${word(6)} Street, Sulaymaniyah`,
      notes: fields.notes || '',
    };
    const r = await this.admin('POST', '/api/customers', data);
    expect(r.status, `create customer: ${JSON.stringify(r.body)}`).toBe(201);
    const customerId = r.body.customerId || r.body.customer?.customerId;
    expect(customerId, 'customer id returned').toBeTruthy();
    return { ...data, ...(r.body.customer || {}), customerId };
  }

  async listCustomers(): Promise<any[]> {
    const r = await this.admin('GET', '/api/customers');
    expect(r.status).toBe(200);
    return r.body;
  }

  // ---- orders (admin) ----
  async createOrder(fields: Record<string, any> = {}) {
    const data = {
      customerName: `${word(5)} ${word(6)}`,
      phone: phone(),
      email: '',
      address: `${word(6)} Road, Erbil`,
      productName: `E2E Product ${uid()}`,
      productUrl: `https://shop.example.test/item/${uid()}`,
      productImage: PHOTO_URL,
      quantity: 1,
      productPrice: 40,
      shippingFee: 10,
      currency: 'USD',
      originCountry: 'China',
      destinationCountry: 'Iraq',
      shippingMethod: 'Express Air',
      estimatedDelivery: isoDate(14),
      status: 'Purchased',
      ...fields,
    };
    const r = await this.admin('POST', '/api/orders', data);
    expect(r.status, `create order: ${JSON.stringify(r.body).slice(0, 300)}`).toBe(201);
    const orderId = r.body.orderId || r.body.order?.orderId;
    expect(orderId).toBeTruthy();
    return { ...data, ...(r.body.order || {}), orderId };
  }

  /** Order created for a customer: same name/phone/address and attached to the Customer ID */
  async createOrderFor(customer: { customerId: string; name: string; phone: string; address: string }, fields: Record<string, any> = {}) {
    return this.createOrder({
      customerId: customer.customerId,
      customerName: customer.name,
      phone: customer.phone,
      address: customer.address,
      ...fields,
    });
  }

  async allOrders(): Promise<any[]> {
    const r = await this.admin('GET', '/api/orders');
    expect(r.status).toBe(200);
    return r.body;
  }

  async getOrder(orderId: string) {
    return this.admin('GET', `/api/orders/${encodeURIComponent(orderId)}`);
  }

  // ---- accounts (public) ----
  async register(fields: { name?: string; email?: string; password?: string; phone?: string } = {}): Promise<Account> {
    const data = {
      name: fields.name || `${word(5)} ${word(6)}`,
      email: fields.email || `e2e.${uid(8).toLowerCase()}@example.test`,
      password: fields.password || `Pw-${uid(8)}`,
      phone: fields.phone || phone(),
      isCustomer: false,
    };
    const r = await this.call('POST', '/api/auth/register', { data });
    expect(r.status, `register: ${JSON.stringify(r.body)}`).toBe(201);
    return { name: data.name, email: data.email, password: data.password, phone: data.phone, token: r.body.token, user: r.body.user };
  }

  async login(email: string, password: string) {
    return this.call('POST', '/api/auth/login', { data: { email, password } });
  }

  async me(token: string) {
    return this.call('GET', '/api/auth/me', { token });
  }

  async link(token: string, customerId: string) {
    return this.call('POST', '/api/auth/link-customer', { token, data: { customerId } });
  }

  /**
   * The admin approves the pending link request of the account with this email (switch
   * customerLinkApproval ON). Returns the approve answer.
   */
  async approveLinkRequest(email: string) {
    const list = await this.admin('GET', '/api/link-requests?status=pending');
    const req = (list.body?.requests || []).find((r: any) => (r.user?.email || '').toLowerCase() === email.toLowerCase());
    if (!req) throw new Error(`No pending link request for ${email}: ${JSON.stringify(list.body)}`);
    return this.admin('POST', `/api/link-requests/${req.id}/approve`, { note: '' });
  }

  /**
   * Connects the Customer ID to the account. Direct link when the approval switch is OFF (200 + new
   * token); with the switch ON the link is a request (202 LINK_REQUEST_SENT): the admin approves it
   * through the API and the account signs in again for a fresh token.
   */
  async linkAndApprove(account: Account, customerId: string): Promise<{ token: string; user: any; viaApproval: boolean }> {
    const r = await this.link(account.token, customerId);
    if (r.status === 200 && r.body?.token) return { token: r.body.token, user: r.body.user, viaApproval: false };
    if (r.status !== 202 || r.body?.code !== 'LINK_REQUEST_SENT') {
      throw new Error(`Linking Customer ID ${customerId} failed (status ${r.status}): ${JSON.stringify(r.body)}`);
    }
    const approved = await this.approveLinkRequest(account.email);
    if (approved.status !== 200) throw new Error(`Approving the link request failed (${approved.status}): ${JSON.stringify(approved.body)}`);
    const login = await this.login(account.email, account.password);
    if (login.status !== 200 || (login.body?.user?.customerId || '').toUpperCase() !== customerId.toUpperCase()) {
      throw new Error(`After approval the account is not linked: ${JSON.stringify(login.body)}`);
    }
    return { token: login.body.token, user: login.body.user, viaApproval: true };
  }

  /**
   * A customer record (created by the admin) plus a website account with the same phone,
   * connected to it with the Customer ID (approved by the admin when approval is switched on).
   */
  async linkedCustomer(): Promise<LinkedCustomer> {
    const customer = await this.createCustomer();
    const account = await this.register({ name: customer.name, phone: customer.phone });
    const linked = await this.linkAndApprove(account, customer.customerId);
    return { ...account, token: linked.token, user: linked.user, customerId: customer.customerId, customer };
  }
}
