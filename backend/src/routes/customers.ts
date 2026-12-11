import { Router, Response } from 'express';
import mongoose from 'mongoose';
import Customer from '../models/Customer';
import Order from '../models/Order';
import { adminOnly, AuthRequest } from '../middleware/auth';
import { memoryStore } from '../memoryStore';
import User from '../models/User';
import LinkRequest from '../models/LinkRequest';
import RetiredCustomerId from '../models/RetiredCustomerId';
import { syncCustomerAcrossInvoices } from './invoices';
import { newCustomerIdCandidate, isDuplicateKeyError } from '../utils/customerId';
import { phoneKey } from '../utils/orderAccess';

const router = Router();
const isDbConnected = () => mongoose.connection.readyState === 1;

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

// 1. GET /api/customers - List all customers with aggregate order stats
router.get('/', adminOnly, async (req: AuthRequest, res: Response) => {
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

// 2. POST /api/customers - Create new customer
router.post('/', adminOnly, async (req: AuthRequest, res: Response) => {
  try {
    const { name, phone, secondaryPhone, email, address, notes } = req.body;

    if (!name || !phone || !address) {
      return res.status(400).json({ message: 'Customer name, phone, and address are required' });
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

    const fields = {
      name,
      phone,
      secondaryPhone: secondaryPhone || '',
      email: email || '',
      address,
      notes: notes || '',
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

    res.status(201).json({
      message: 'Customer created successfully',
      customer: createdCustomer,
      customerId
    });
  } catch (err: any) {
    console.error('Error creating customer:', err); res.status(500).json({ message: 'Error creating customer' });
  }
});

// 3. PUT /api/customers/:id - Update customer details
router.put('/:id', adminOnly, async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params;
    const { name, phone, secondaryPhone, email, address, notes } = req.body;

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

    let updatedCust: any = null;
    try {
      updatedCust = await Customer.findOneAndUpdate(
        customerIdFilter(id),
        { name, phone, secondaryPhone: secondaryPhone || '', email, address, notes },
        { new: true }
      ).lean();
    } catch (e: any) {
      // A database error must not be reported as "saved" or as "not found"
      if (isDbConnected()) {
        console.error('Customer update failed:', e);
        return res.status(500).json({ message: 'The customer could not be saved. Please try again.' });
      }
    }

    const memUpdated = memoryStore.updateCustomer(id, { name, phone, secondaryPhone: secondaryPhone || '', email, address, notes });
    if (!isDbConnected()) updatedCust = memUpdated;

    if (!updatedCust) {
      return res.status(404).json({ message: 'Customer not found' });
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
        const oldNameLower = String(prevCust?.name || '').trim().toLowerCase();

        const allOrders = await Order.find({}, { _id: 1, customerId: 1, phone: 1, customerName: 1 }).lean();
        const matchingOrderIds = allOrders
          .filter((o: any) => {
            const oid = String(o?.customerId || '').trim().toLowerCase();
            if (oid) return idSetLower.has(oid);
            const op = phoneKey(o?.phone);
            if (op.length >= 7 && oldPhones.has(op)) return true;
            const on = String(o?.customerName || '').trim().toLowerCase();
            return Boolean(oldNameLower && on === oldNameLower);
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
router.delete('/:id', adminOnly, async (req: AuthRequest, res: Response) => {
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

export default router;
