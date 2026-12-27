import { Router, Response } from 'express';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import Customer from '../models/Customer';
import Order from '../models/Order';
import { adminOnly, AuthRequest, requireAdminOrPermission } from '../middleware/auth';
import { memoryStore } from '../memoryStore';
import User from '../models/User';
import LinkRequest from '../models/LinkRequest';
import RetiredCustomerId from '../models/RetiredCustomerId';
import { syncCustomerAcrossInvoices } from './invoices';
import { newCustomerIdCandidate, isDuplicateKeyError } from '../utils/customerId';
import { phoneKey } from '../utils/orderAccess';
import { formatCustomerWhatsAppPhone } from '../services/whatsappCloudService';
import {
  buildCustomerWelcomeWhatsAppMessage,
  getLinkedWhatsAppStatus,
  isLinkedWhatsAppConnected,
  sendTextMessageViaLinkedWhatsApp,
} from '../services/whatsappWebService';
import { decryptCustomerPassword, encryptCustomerPassword } from '../utils/passwordVault';
import { isFeatureOn, sendFeatureDisabled } from '../utils/featureFlags';

const router = Router();
const isDbConnected = () => mongoose.connection.readyState === 1;
const inFlightCustomerWaSends = new Set<string>();
const recentCustomerWaSendAt = new Map<string, number>();
const CUSTOMER_WA_COOLDOWN_MS = 5000;

// Match a customer by Customer ID, or by database _id when the value is a valid ObjectId
// (a non-ObjectId string as _id makes MongoDB reject the whole query, so nothing was updated or deleted).
const customerIdFilter = (id: string) => {
  const clauses: any[] = [{ customerId: id }];
  if (mongoose.Types.ObjectId.isValid(id)) clauses.push({ _id: id });
  return { $or: clauses };
};

// The phone keys (last 10 digits) of a customer's phone and second phone
const customerPhoneKeys = (cust: any): string[] =>
  [phoneKey(cust?.phone), phoneKey(cust?.secondaryPhone)].filter(k => k.length >= 7);

// The orders of a customer: attached by Customer ID, plus orders not attached to any Customer ID
// whose phone matches the customer's phone or second phone (older orders were never attached).
export const ordersOfCustomer = (cust: any, orders: any[]): any[] => {
  const id = String(cust?.customerId || '').trim().toUpperCase();
  const keys = customerPhoneKeys(cust);
  return orders.filter(o => {
    const oid = String(o?.customerId || '').trim().toUpperCase();
    if (oid) return !!id && oid === id;
    return keys.length > 0 && keys.includes(phoneKey(o?.phone));
  });
};

const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const exactCi = (value: string) => new RegExp(`^${escapeRegex(value)}$`, 'i');

// A Customer ID that is free: not used by any customer (database and memory) and never used
// by a deleted customer. The unique index on customerId still guards against a race (see POST).
async function generateUniqueCustomerId(name?: string): Promise<string> {
  for (let attempt = 0; attempt < 20; attempt++) {
    const candidate = newCustomerIdCandidate(name);
    if (memoryStore.findCustomerById(candidate)) continue;
    if (isDbConnected()) {
      if (await Customer.exists({ customerId: exactCi(candidate) })) continue;
      if (await RetiredCustomerId.exists({ customerId: candidate })) continue;
    }
    return candidate;
  }
  throw new Error('Could not find a free Customer ID');
}

const normCustId = (v?: string) => String(v || '').trim().toUpperCase();

// Generates a readable 8-character password (e.g. OC7K4M9P) without confusing characters (0/O/1/I/l)
const PASSWORD_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function generateCustomerPassword(): string {
  const bytes = crypto.randomBytes(6);
  let suffix = '';
  for (let i = 0; i < 6; i++) {
    suffix += PASSWORD_ALPHABET[bytes[i] % PASSWORD_ALPHABET.length];
  }
  return `OC${suffix}`;
}

async function findExistingCustomerUser(email?: string, customerId?: string): Promise<any | null> {
  const cleanEmail = String(email || '').trim().toLowerCase();
  const cleanCid = String(customerId || '').trim();
  const isStaffOrAdmin = (u: any) => ['admin', 'staff', 'member'].includes(String(u?.role || '').toLowerCase());

  if (isDbConnected()) {
    if (cleanEmail) {
      const byEmail: any = await User.findOne({ email: cleanEmail });
      if (byEmail && !isStaffOrAdmin(byEmail)) return byEmail;
    }
    if (cleanCid) {
      const byCid: any = await User.findOne({ customerId: exactCi(cleanCid) });
      if (byCid && !isStaffOrAdmin(byCid)) return byCid;
    }
    return null;
  }

  if (cleanEmail) {
    const byEmail = memoryStore.findUserByEmail(cleanEmail);
    if (byEmail && !isStaffOrAdmin(byEmail)) return byEmail;
  }
  if (cleanCid) {
    const byCid = memoryStore.findUserByCustomerId(cleanCid);
    if (byCid && !isStaffOrAdmin(byCid)) return byCid;
  }
  return null;
}

/**
 * Automatically creates or updates the customer's website login account (User)
 * so the password sent via WhatsApp actually works on /login.
 * Never touches existing admin/staff/member accounts.
 */
async function provisionCustomerLoginAccount(params: {
  customerId: string;
  name: string;
  phone: string;
  email?: string;
  plainPassword: string;
  createdBy?: string;
  forcePasswordUpdate?: boolean;
}): Promise<{ provisioned: boolean; email: string }> {
  const cleanEmail = String(params.email || '').trim().toLowerCase();
  if (!cleanEmail || !params.plainPassword) {
    return { provisioned: false, email: cleanEmail };
  }

  try {
    const hashedPassword = await bcrypt.hash(params.plainPassword, 10);
    const savedPasswordEnc = encryptCustomerPassword(params.plainPassword);

    if (isDbConnected()) {
      const existingByEmail: any = await User.findOne({ email: cleanEmail });
      if (existingByEmail) {
        if (['admin', 'staff', 'member'].includes(String(existingByEmail.role || '').toLowerCase())) {
          return { provisioned: false, email: cleanEmail };
        }
        existingByEmail.name = params.name;
        existingByEmail.phone = params.phone;
        existingByEmail.isCustomer = true;
        existingByEmail.customerId = params.customerId;
        existingByEmail.role = 'customer';
        if (params.forcePasswordUpdate || !existingByEmail.password) {
          existingByEmail.password = hashedPassword;
          existingByEmail.savedPasswordEnc = savedPasswordEnc;
        }
        await existingByEmail.save();
        return { provisioned: true, email: cleanEmail };
      }

      const existingByCustId: any = params.customerId
        ? await User.findOne({ customerId: exactCi(params.customerId) })
        : null;
      if (existingByCustId && !['admin', 'staff', 'member'].includes(String(existingByCustId.role || '').toLowerCase())) {
        existingByCustId.name = params.name;
        existingByCustId.email = cleanEmail;
        existingByCustId.phone = params.phone;
        existingByCustId.isCustomer = true;
        existingByCustId.role = 'customer';
        if (params.forcePasswordUpdate || !existingByCustId.password) {
          existingByCustId.password = hashedPassword;
          existingByCustId.savedPasswordEnc = savedPasswordEnc;
        }
        await existingByCustId.save();
        return { provisioned: true, email: cleanEmail };
      }

      await new User({
        name: params.name,
        email: cleanEmail,
        password: hashedPassword,
        savedPasswordEnc,
        phone: params.phone,
        role: 'customer',
        isActive: true,
        createdBy: params.createdBy || 'admin',
        isCustomer: true,
        customerId: params.customerId,
      }).save();
      return { provisioned: true, email: cleanEmail };
    } else {
      const existing =
        memoryStore.findUserByEmail(cleanEmail) ||
        (params.customerId ? memoryStore.findUserByCustomerId(params.customerId) : null);
      if (existing) {
        if (['admin', 'staff', 'member'].includes(String(existing.role || '').toLowerCase())) {
          return { provisioned: false, email: cleanEmail };
        }
        memoryStore.updateUser(existing._id, {
          name: params.name,
          email: cleanEmail,
          phone: params.phone,
          isCustomer: true,
          customerId: params.customerId,
          role: 'customer',
          ...(params.forcePasswordUpdate || !existing.password
            ? { password: hashedPassword, savedPasswordEnc }
            : {}),
        });
        return { provisioned: true, email: cleanEmail };
      }

      memoryStore.addUser({
        name: params.name,
        email: cleanEmail,
        password: hashedPassword,
        savedPasswordEnc,
        phone: params.phone,
        role: 'customer',
        isActive: true,
        createdBy: params.createdBy || 'admin',
        isCustomer: true,
        customerId: params.customerId,
      });
      return { provisioned: true, email: cleanEmail };
    }
  } catch (err) {
    console.error('Failed to provision customer login account:', err);
    return { provisioned: false, email: cleanEmail };
  }
}

// 1. GET /api/customers - List all customers with aggregate order stats
router.get('/', requireAdminOrPermission('customers.view', 'customers.create', 'customers.edit', 'orders.create', 'orders.edit', 'invoices.create', 'invoices.edit'), async (req: AuthRequest, res: Response) => {
  try {
    // The database is the source of truth when connected; demo data only when it is offline
    let customersList: any[] = isDbConnected()
      ? await Customer.find().sort({ createdAt: -1 }).lean()
      : memoryStore.getAllCustomers();

    // Deduplicate by customerId / _id
    const seenCust = new Set<string>();
    customersList = customersList.filter(c => {
      const key = c.customerId || c._id;
      if (seenCust.has(key)) return false;
      seenCust.add(key);
      return true;
    });

    // Fetch order statistics
    const ordersList: any[] = isDbConnected()
      ? await Order.find().lean()
      : memoryStore.getAllOrders();

    // Orders attached to the customer's ID, plus unattached orders with the customer's phone
    // (never orders attached to another Customer ID). Canceled orders are counted as orders but
    // not in the total spent.
    const byCustomerId = new Map<string, any[]>();
    const byPhone = new Map<string, any[]>();
    for (const o of ordersList) {
      const key = normCustId(o.customerId);
      if (key) {
        if (!byCustomerId.has(key)) byCustomerId.set(key, []);
        byCustomerId.get(key)!.push(o);
      } else {
        const pk = phoneKey(o.phone);
        if (pk.length < 7) continue;
        if (!byPhone.has(pk)) byPhone.set(pk, []);
        byPhone.get(pk)!.push(o);
      }
    }
    const result = customersList.map(cust => {
      const attached = byCustomerId.get(normCustId(cust.customerId)) || [];
      const byPhoneOrders = new Set<any>();
      for (const k of customerPhoneKeys(cust)) for (const o of byPhone.get(k) || []) byPhoneOrders.add(o);
      const custOrders = [...attached, ...byPhoneOrders];
      const totalOrders = custOrders.length;
      const totalSpent = custOrders
        .filter(o => o.status !== 'Canceled')
        .reduce((sum, o) => sum + (Number(o.totalPrice) || 0), 0);

      return {
        ...cust,
        totalOrders,
        totalSpent
      };
    });

    res.json(result);
  } catch (err: any) {
    console.error('Error fetching customers:', err); res.status(500).json({ message: 'Error fetching customers' });
  }
});

// 1b. GET /api/customers/:id - Retrieve & validate a single customer by unique customerId or _id
router.get('/:id', requireAdminOrPermission('customers.view', 'customers.edit'), async (req: AuthRequest, res: Response) => {
  try {
    const rawId = decodeURIComponent(String(req.params.id || '')).trim();
    if (!rawId) {
      return res.status(400).json({ code: 'INVALID_CUSTOMER_ID', message: 'Customer ID is required.' });
    }

    let customer: any = null;
    if (isDbConnected()) {
      const escaped = rawId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const exactRegex = new RegExp(`^${escaped}$`, 'i');
      const orClauses: any[] = [{ customerId: exactRegex }];
      if (mongoose.Types.ObjectId.isValid(rawId)) {
        orClauses.push({ _id: rawId });
      }
      customer = await Customer.findOne({ $or: orClauses }).lean();
    } else {
      const all = memoryStore.getAllCustomers();
      const targetLower = rawId.toLowerCase();
      customer =
        all.find(
          (c: any) =>
            String(c.customerId || '').trim().toLowerCase() === targetLower ||
            String(c._id || '').trim().toLowerCase() === targetLower
        ) || null;
    }

    if (!customer) {
      return res.status(404).json({
        code: 'CUSTOMER_NOT_FOUND',
        message: `Customer "${rawId}" was not found or has been deleted.`,
      });
    }

    // Compute live order count and total spent using the same rule as GET /api/customers
    const ordersList: any[] = isDbConnected()
      ? await Order.find().lean()
      : memoryStore.getAllOrders();
    const custKey = normCustId(customer.customerId);
    const custPhones = customerPhoneKeys(customer);
    const custOrders = ordersList.filter((o: any) => {
      const oCustKey = normCustId(o.customerId);
      if (oCustKey) return oCustKey === custKey;
      const op = phoneKey(o.phone);
      return op.length >= 7 && custPhones.includes(op);
    });
    const totalOrders = custOrders.length;
    const totalSpent = custOrders
      .filter((o: any) => o.status !== 'Canceled')
      .reduce((sum: number, o: any) => sum + (Number(o.totalPrice) || 0), 0);

    return res.json({
      ...customer,
      totalOrders,
      totalSpent,
    });
  } catch (err: any) {
    console.error('Error fetching single customer:', err);
    return res.status(500).json({ message: 'Error fetching customer record.' });
  }
});

// 2. POST /api/customers - Create new customer
router.post('/', requireAdminOrPermission('customers.create'), async (req: AuthRequest, res: Response) => {
  try {
    const { name, phone, secondaryPhone, email, address, notes, accountPassword, password } = req.body;

    if (!name || !phone || !address) {
      return res.status(400).json({ message: 'Customer name, phone, and address are required' });
    }

    const rawPasswordInput = typeof accountPassword === 'string'
      ? accountPassword.trim()
      : typeof password === 'string'
        ? password.trim()
        : '';

    if (rawPasswordInput && rawPasswordInput.length < 6) {
      return res.status(400).json({ message: 'Customer password must be at least 6 characters (or leave blank to auto-generate).' });
    }

    // If this customer already signed up on the website with their own password, never replace it
    // unless the admin typed a new password. An earlier admin-issued password (readable copy) is reused.
    const existingSignedUpUser = email ? await findExistingCustomerUser(email, '') : null;
    const existingIssuedPassword = decryptCustomerPassword(existingSignedUpUser?.savedPasswordEnc);
    const userHasOwnPassword = Boolean(existingSignedUpUser?.password && !existingIssuedPassword);
    const keepExistingOwnPassword = Boolean(!rawPasswordInput && (existingIssuedPassword || userHasOwnPassword));
    const finalPassword = rawPasswordInput || existingIssuedPassword || (userHasOwnPassword ? '' : generateCustomerPassword());

    const cleanPhone = (phone || '').replace(/\D/g, '');
    const cleanSecondary = (secondaryPhone || '').replace(/\D/g, '');

    if (cleanPhone.length < 10) {
      return res.status(400).json({
        message: 'Phone number must be a full phone number (at least 10-11 digits, e.g. 0770 156 6233).'
      });
    }

    if (cleanSecondary && cleanSecondary.length < 10) {
      return res.status(400).json({
        message: 'Secondary phone number must be a full phone number (at least 10-11 digits).'
      });
    }

    if (cleanSecondary && cleanPhone && cleanPhone === cleanSecondary) {
      return res.status(400).json({ message: 'Primary and secondary phone numbers cannot be the same' });
    }

    const fields = {
      name,
      phone,
      secondaryPhone: secondaryPhone || '',
      email: email || '',
      address,
      notes: notes || '',
      accountPassword: finalPassword,
    };

    let customerId = '';
    let createdCustomer: any = null;
    if (isDbConnected()) {
      // Retry with a new ID when another save took the same one at the same moment (E11000).
      // Any other database error is reported as an error: never "saved" into the memory store only.
      for (let attempt = 0; attempt < 5 && !createdCustomer; attempt++) {
        customerId = await generateUniqueCustomerId(name);
        try {
          createdCustomer = await new Customer({ customerId, ...fields }).save();
        } catch (e: any) {
          if (isDuplicateKeyError(e)) continue;
          console.error('Customer save failed:', e);
          return res.status(500).json({ message: 'The customer could not be saved. Please try again.' });
        }
      }
      if (!createdCustomer) {
        return res.status(500).json({ message: 'The customer could not be saved (no free Customer ID). Please try again.' });
      }
      // Keep the memory copy in step (used by other routes as a cache)
      memoryStore.addCustomer({ customerId, ...fields });
    } else {
      // Local development without MongoDB only (production refuses API calls without the database)
      customerId = await generateUniqueCustomerId(name);
      createdCustomer = memoryStore.addCustomer({ customerId, ...fields });
    }

    // Automatically create/link the customer's website login account if an email is provided
    await provisionCustomerLoginAccount({
      customerId,
      name,
      phone,
      email: email || '',
      plainPassword: finalPassword,
      createdBy: req.user?.email || req.user?.id || 'admin',
      forcePasswordUpdate: !keepExistingOwnPassword,
    });

    res.status(201).json({
      message: 'Customer created successfully',
      customer: createdCustomer,
      customerId,
      accountPassword: finalPassword,
    });
  } catch (err: any) {
    console.error('Error creating customer:', err); res.status(500).json({ message: 'Error creating customer' });
  }
});

// 3. PUT /api/customers/:id - Update customer details
router.put('/:id', requireAdminOrPermission('customers.edit'), async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params;
    const { name, phone, secondaryPhone, email, address, notes, accountPassword, password } = req.body;

    const rawPasswordInput = typeof accountPassword === 'string'
      ? accountPassword.trim()
      : typeof password === 'string'
        ? password.trim()
        : '';

    if (rawPasswordInput && rawPasswordInput.length < 6) {
      return res.status(400).json({
        message: 'Customer password must be at least 6 characters (or leave blank to keep the existing password).'
      });
    }

    const cleanPhone = (phone || '').replace(/\D/g, '');
    const cleanSecondary = (secondaryPhone || '').replace(/\D/g, '');

    if (cleanPhone.length < 10) {
      return res.status(400).json({
        message: 'Phone number must be a full phone number (at least 10-11 digits, e.g. 0770 156 6233).'
      });
    }

    if (cleanSecondary && cleanSecondary.length < 10) {
      return res.status(400).json({
        message: 'Secondary phone number must be a full phone number (at least 10-11 digits).'
      });
    }

    if (cleanSecondary && cleanPhone && cleanPhone === cleanSecondary) {
      return res.status(400).json({ message: 'Primary and secondary phone numbers cannot be the same' });
    }

    // Capture previous customer record BEFORE updating so we can propagate changes to all linked records
    let prevCust: any = null;
    if (isDbConnected()) {
      try {
        prevCust = await Customer.findOne(customerIdFilter(id)).lean();
      } catch {}
    } else {
      prevCust = memoryStore.findCustomerById(id);
    }

    const updateDoc: Record<string, any> = {
      name,
      phone,
      secondaryPhone: secondaryPhone || '',
      email,
      address,
      notes,
    };
    if (rawPasswordInput) {
      updateDoc.accountPassword = rawPasswordInput;
    }

    let updatedCust: any = null;
    try {
      updatedCust = await Customer.findOneAndUpdate(
        customerIdFilter(id),
        updateDoc,
        { new: true }
      ).lean();
    } catch (e: any) {
      // A database error must not be reported as "saved" or as "not found"
      if (isDbConnected()) {
        console.error('Customer update failed:', e);
        return res.status(500).json({ message: 'The customer could not be saved. Please try again.' });
      }
    }

    const memUpdated = memoryStore.updateCustomer(id, updateDoc);
    if (!isDbConnected()) updatedCust = memUpdated;

    if (!updatedCust) {
      return res.status(404).json({ message: 'Customer not found' });
    }

    // Sync website login account if password was updated or email was added
    const effectivePassword = rawPasswordInput || String(updatedCust.accountPassword || '').trim();
    if (effectivePassword && updatedCust.email) {
      await provisionCustomerLoginAccount({
        customerId: updatedCust.customerId,
        name: updatedCust.name,
        phone: updatedCust.phone,
        email: updatedCust.email,
        plainPassword: effectivePassword,
        createdBy: req.user?.email || req.user?.id || 'admin',
        forcePasswordUpdate: Boolean(rawPasswordInput),
      });
    }

    // Propagate updated customer information everywhere it appears:
    // 1. All Orders belonging to this customer (by Customer ID or matching previous phone/name when unattached)
    // 2. All Invoices belonging to this customer
    // 3. Linked User accounts & Link Requests
    const syncPayload = {
      customerId: updatedCust.customerId,
      name: updatedCust.name,
      phone: updatedCust.phone,
      email: updatedCust.email || '',
      address: updatedCust.address,
    };

    let updatedOrdersCount = 0;
    let updatedInvoicesCount = 0;

    // Switch: Admin -> Settings -> Website sections -> customerProfileSync.
    // Off: only the customer record changes (orders keep their own delivery contact, as before).
    if (!(await isFeatureOn('customerProfileSync'))) {
      let ordersWithOtherPhone = 0;
      try {
        const newKey = phoneKey(updatedCust.phone);
        const custOrders: any[] = isDbConnected()
          ? await Order.find({ customerId: updatedCust.customerId }).select('phone').lean()
          : memoryStore.getAllOrders().filter(o => (o.customerId || '') === updatedCust.customerId);
        ordersWithOtherPhone = custOrders.filter(o => phoneKey(o.phone) !== newKey).length;
      } catch (e) {}
      return res.json({ message: 'Customer updated successfully', customer: updatedCust, ordersWithOtherPhone });
    }

    try {
      const memOrdersSynced = memoryStore.syncCustomerToOrders(prevCust, syncPayload);
      memoryStore.syncCustomerToUsers(syncPayload);

      if (isDbConnected()) {
        const idSetLower = new Set(
          [updatedCust.customerId, prevCust?.customerId, prevCust?._id]
            .map((v) => String(v || '').trim().toLowerCase())
            .filter(Boolean)
        );
        const oldPhones = new Set(
          [phoneKey(prevCust?.phone), phoneKey(prevCust?.secondaryPhone), phoneKey(updatedCust.phone)]
            .filter((k) => k.length >= 7)
        );
        const allOrders = await Order.find({}, { _id: 1, customerId: 1, phone: 1, customerName: 1 }).lean();
        const matchingOrderIds = allOrders
          .filter((o: any) => {
            const oid = String(o?.customerId || '').trim().toLowerCase();
            if (oid) return idSetLower.has(oid);
            // Orders without a Customer ID are matched by phone only (never by name: different
            // people can share a name)
            const op = phoneKey(o?.phone);
            return op.length >= 7 && oldPhones.has(op);
          })
          .map((o: any) => o._id);

        if (matchingOrderIds.length > 0) {
          const orderRes = await Order.updateMany(
            { _id: { $in: matchingOrderIds } },
            {
              $set: {
                customerId: updatedCust.customerId,
                customerName: updatedCust.name,
                phone: updatedCust.phone,
                email: updatedCust.email || '',
                address: updatedCust.address,
              },
            }
          );
          updatedOrdersCount = orderRes.modifiedCount || matchingOrderIds.length;
        }

        // Sync linked User accounts (name & phone) and LinkRequests
        if (updatedCust.customerId) {
          await User.updateMany(
            { customerId: exactCi(updatedCust.customerId) },
            { $set: { name: updatedCust.name, phone: updatedCust.phone } }
          );
          await LinkRequest.updateMany(
            { requestedCustomerId: exactCi(updatedCust.customerId) },
            { $set: { name: updatedCust.name, phone: updatedCust.phone, email: updatedCust.email || '' } }
          );
        }
      } else {
        updatedOrdersCount = memOrdersSynced;
      }

      updatedInvoicesCount = await syncCustomerAcrossInvoices(prevCust, syncPayload);
    } catch (syncErr) {
      console.error('Error propagating customer updates to orders/invoices:', syncErr);
    }

    res.json({
      message: 'Customer updated successfully across profile, orders, and invoices',
      customer: updatedCust,
      updatedOrdersCount,
      updatedInvoicesCount,
      ordersWithOtherPhone: 0,
    });
  } catch (err: any) {
    console.error('Error updating customer:', err); res.status(500).json({ message: 'Error updating customer' });
  }
});

// 4. DELETE /api/customers/:id            -> delete (refused with 409 while orders are attached)
//    DELETE /api/customers/:id?mode=archive -> archive instead: the customer, its orders and the
//    accounts linked to it all stay; the customer is only marked as archived.
router.delete('/:id', requireAdminOrPermission('customers.delete'), async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params;
    const mode = String(req.query.mode || req.body?.mode || 'delete').toLowerCase();
    const adminName = req.user?.email || req.user?.id || 'admin';

    // Find the customer first: a missing customer is a real 404, not "deleted successfully"
    let customer: any = null;
    if (isDbConnected()) {
      customer = await Customer.findOne(customerIdFilter(id)).lean();
    } else {
      customer = memoryStore.findCustomerById(id);
    }
    if (!customer) {
      return res.status(404).json({ code: 'CUSTOMER_NOT_FOUND', message: 'Customer not found. It may already have been deleted.' });
    }
    const custId = normCustId(customer.customerId);

    if (mode === 'archive') {
      const archivedAt = new Date();
      let updated: any = null;
      if (isDbConnected()) {
        updated = await Customer.findByIdAndUpdate(customer._id, { $set: { archived: true, archivedAt } }, { new: true }).lean();
      }
      const memUpdated = memoryStore.updateCustomer(customer.customerId, { archived: true, archivedAt: archivedAt.toISOString() } as any);
      if (!isDbConnected()) updated = memUpdated;
      if (!updated) return res.status(404).json({ code: 'CUSTOMER_NOT_FOUND', message: 'Customer not found.' });
      return res.json({ message: `Customer ${customer.customerId} archived. Orders and linked accounts are kept.`, customer: updated });
    }

    if (mode === 'unarchive') {
      let updated: any = null;
      if (isDbConnected()) {
        updated = await Customer.findByIdAndUpdate(customer._id, { $set: { archived: false }, $unset: { archivedAt: 1 } }, { new: true }).lean();
      }
      const memUpdated = memoryStore.updateCustomer(customer.customerId, { archived: false } as any);
      if (!isDbConnected()) updated = memUpdated;
      return res.json({ message: `Customer ${customer.customerId} is active again.`, customer: updated });
    }

    if (mode !== 'delete') {
      return res.status(400).json({ message: 'Unknown mode. Use delete or archive.' });
    }

    // Orders of this customer (attached to the Customer ID, or unattached with the customer's
    // phone): refuse, the admin can archive instead
    const candidateOrders: any[] = isDbConnected()
      ? await Order.find({
          $or: [
            { customerId: exactCi(custId) },
            { customerId: { $exists: false } },
            { customerId: null },
            { customerId: { $regex: /^\s*$/ } }
          ]
        }).select('customerId phone').lean()
      : memoryStore.getAllOrders();
    const orderCount = ordersOfCustomer(customer, candidateOrders).length;
    if (orderCount > 0) {
      return res.status(409).json({
        code: 'CUSTOMER_HAS_ORDERS',
        orderCount,
        message: `This customer has ${orderCount} order${orderCount === 1 ? '' : 's'} (by Customer ID or phone number), so it cannot be deleted. Archive the customer instead, or move the orders to another customer first.`
      });
    }

    let unlinkedAccounts = 0;
    if (isDbConnected()) {
      // Remember the ID so it is never given to a new customer
      try {
        await RetiredCustomerId.updateOne(
          { customerId: custId },
          { $setOnInsert: { customerId: custId, name: customer.name || '', deletedBy: adminName } },
          { upsert: true }
        );
      } catch (e: any) {
        if (!isDuplicateKeyError(e)) throw e;
      }
      const deleted = await Customer.deleteOne({ _id: customer._id });
      if (!deleted.deletedCount) {
        return res.status(404).json({ code: 'CUSTOMER_NOT_FOUND', message: 'Customer not found. It may already have been deleted.' });
      }
      // Accounts linked to the deleted ID lose access to it (role "customer" goes back to "user")
      const linkedFilter = { customerId: exactCi(custId) };
      const r1 = await User.updateMany({ ...linkedFilter, role: 'customer' }, { $set: { isCustomer: false, customerId: '', role: 'user' } });
      const r2 = await User.updateMany(linkedFilter, { $set: { isCustomer: false, customerId: '' } });
      unlinkedAccounts = (r1.modifiedCount || 0) + (r2.modifiedCount || 0);
    }
    memoryStore.deleteCustomer(customer.customerId);

    res.json({
      message: `Customer ${customer.customerId} deleted.` + (unlinkedAccounts ? ` ${unlinkedAccounts} account${unlinkedAccounts === 1 ? ' was' : 's were'} disconnected from this Customer ID.` : ''),
      unlinkedAccounts
    });
  } catch (err: any) {
    console.error('Error deleting customer:', err);
    res.status(500).json({ message: 'The customer could not be deleted because of a server error. Nothing was changed. Please try again.' });
  }
});

// 5. POST /api/customers/:id/send-whatsapp - Send welcome & account details to customer via linked WhatsApp
router.post('/:id/send-whatsapp', adminOnly, async (req: AuthRequest, res: Response) => {
  // Switch: Admin -> Settings -> Website sections -> whatsappMessaging
  if (!(await isFeatureOn('whatsappMessaging'))) return sendFeatureDisabled(res, 'whatsappMessaging');
  const rawId = String(req.params.id || '').trim();
  if (!rawId) {
    return res.status(400).json({ message: 'Customer ID is required.' });
  }

  let customer: any = null;
  try {
    if (isDbConnected()) {
      customer = await Customer.findOne(customerIdFilter(rawId)).lean();
    } else {
      customer = memoryStore.findCustomerById(rawId);
    }
  } catch (err) {
    console.error('Error loading customer for WhatsApp welcome:', err);
    return res.status(500).json({ message: 'Could not load customer record.' });
  }

  if (!customer) {
    return res.status(404).json({ code: 'CUSTOMER_NOT_FOUND', message: 'Customer not found.' });
  }

  const lockKey = String(customer._id || customer.customerId || rawId);
  if (inFlightCustomerWaSends.has(lockKey)) {
    return res.status(409).json({
      code: 'SEND_IN_PROGRESS',
      message: `Account details are already being sent to ${customer.name} via WhatsApp. Please wait a moment.`,
    });
  }

  const lastSent = recentCustomerWaSendAt.get(lockKey);
  if (lastSent && Date.now() - lastSent < CUSTOMER_WA_COOLDOWN_MS) {
    const waitSec = Math.ceil((CUSTOMER_WA_COOLDOWN_MS - (Date.now() - lastSent)) / 1000);
    return res.status(429).json({
      code: 'DUPLICATE_PREVENTED',
      message: `Message was just sent to ${customer.name}. Please wait ${waitSec}s before sending again.`,
    });
  }

  const rawPhone = String(customer.phone || customer.secondaryPhone || '').trim();
  const phoneResult = formatCustomerWhatsAppPhone(rawPhone);
  if (!phoneResult.ok) {
    return res.status(400).json({
      code: 'INVALID_CUSTOMER_PHONE',
      message: phoneResult.message,
    });
  }

  if (!isLinkedWhatsAppConnected()) {
    const linkedStatus = getLinkedWhatsAppStatus();
    return res.status(503).json({
      code: 'WHATSAPP_NOT_CONNECTED',
      needsWhatsAppLink: true,
      message: `Your WhatsApp (${linkedStatus.defaultSenderPhone}) is not connected yet. Connect your WhatsApp number first to send customer details.`,
    });
  }

  inFlightCustomerWaSends.add(lockKey);
  try {
    // 1. Check if this customer already has a website User account with their own saved password
    const existingUser = await findExistingCustomerUser(customer.email, customer.customerId);
    const ownSavedPassword = decryptCustomerPassword(existingUser?.savedPasswordEnc);

    let accountPassword = '';
    let shouldForceUpdateHash = false;
    // The customer set their own password (only a hash exists): never replace it, never send it
    const userHasOwnPassword = Boolean(existingUser?.password && !ownSavedPassword);

    if (userHasOwnPassword) {
      accountPassword = '';
    } else if (ownSavedPassword) {
      // Customer already signed up (or set/reset) their own password -> ALWAYS send their own password
      accountPassword = ownSavedPassword;
      // Double-check that the stored bcrypt hash matches their own password; re-sync if ever mismatched
      const hashMatches = existingUser?.password
        ? await bcrypt.compare(ownSavedPassword, existingUser.password).catch(() => false)
        : false;
      shouldForceUpdateHash = !hashMatches;
    } else {
      // No own saved password yet -> use Customer.accountPassword or generate a readable one,
      // and ALWAYS sync it into User.password + User.savedPasswordEnc so /login works 100%.
      accountPassword = String(customer.accountPassword || '').trim() || generateCustomerPassword();
      shouldForceUpdateHash = true;
    }

    // Persist synced accountPassword on the Customer record
    if (!userHasOwnPassword && String(customer.accountPassword || '').trim() !== accountPassword) {
      const custKey = customer.customerId || String(customer._id || rawId);
      if (isDbConnected()) {
        await Customer.findOneAndUpdate(
          customerIdFilter(custKey),
          { $set: { accountPassword } }
        );
      }
      memoryStore.updateCustomer(custKey, { accountPassword });
    }

    // Guarantee the website login account exists and its bcrypt hash matches accountPassword
    if (customer.email && !userHasOwnPassword) {
      await provisionCustomerLoginAccount({
        customerId: customer.customerId,
        name: customer.name,
        phone: customer.phone || customer.secondaryPhone || '',
        email: customer.email,
        plainPassword: accountPassword,
        createdBy: req.user?.email || req.user?.id || 'admin',
        forcePasswordUpdate: shouldForceUpdateHash,
      });
    }

    const messageText = buildCustomerWelcomeWhatsAppMessage({
      name: customer.name,
      customerId: customer.customerId,
      phone: customer.phone || customer.secondaryPhone,
      email: customer.email,
      password: userHasOwnPassword
        ? 'The password you chose (use "Forgot password" on the website if you need a new one)'
        : accountPassword,
    });

    const result = await sendTextMessageViaLinkedWhatsApp({
      recipientPhone: phoneResult.e164Digits,
      text: messageText,
    });

    if (!result.ok) {
      return res.status(result.code === 'RECIPIENT_NOT_ON_WHATSAPP' ? 400 : 502).json({
        code: result.code,
        needsWhatsAppLink: result.code === 'WHATSAPP_NOT_CONNECTED',
        message: result.message,
      });
    }

    recentCustomerWaSendAt.set(lockKey, Date.now());
    return res.json({
      ok: true,
      message: `Customer account details & password sent to ${customer.name} (+${phoneResult.e164Digits}) from ${result.senderPhone}.`,
      senderPhone: result.senderPhone,
      recipientPhone: phoneResult.e164Digits,
      whatsappMessageId: result.whatsappMessageId,
      accountPassword,
      sentMessageText: messageText,
    });
  } catch (err: any) {
    console.error('Unexpected error sending customer WhatsApp welcome:', err);
    return res.status(500).json({
      code: 'INTERNAL_ERROR',
      message: err?.message || 'Unexpected error while sending WhatsApp message.',
    });
  } finally {
    inFlightCustomerWaSends.delete(lockKey);
  }
});

export default router;
