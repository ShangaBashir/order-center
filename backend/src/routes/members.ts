import { Router, Response } from 'express';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import MemberAccount from '../models/MemberAccount';
import { memberStore } from '../memberStore';
import { AuthRequest, requireDashboardRoles, getEffectiveRole } from '../middleware/auth';

const router = Router();
const isDbConnected = () => mongoose.connection.readyState === 1;

export interface DashboardAccountInfo {
  id: string;
  name: string;
  email: string;
  phone: string;
  role: 'admin' | 'staff' | 'member';
  isActive: boolean;
  createdAt?: string;
}

const ADMIN_EMAIL = (process.env.ADMIN_EMAIL || 'admin@ordercenter.iq').trim().toLowerCase();

function normalizeAndValidateMemberPhone(raw?: string): { valid: boolean; formatted: string; message?: string } {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return { valid: true, formatted: '' };

  let digits = trimmed.replace(/\D/g, '');
  if (digits.startsWith('964')) {
    digits = digits.slice(3);
  }
  if (digits.startsWith('7') && digits.length === 10) {
    digits = '0' + digits;
  }
  if (!/^07\d{9}$/.test(digits)) {
    return {
      valid: false,
      formatted: trimmed,
      message: 'Phone number must start with +964 07 and contain 11 digits (e.g. +964 0700 000 0000).',
    };
  }
  return {
    valid: true,
    formatted: `+964 ${digits.slice(0, 4)} ${digits.slice(4, 7)} ${digits.slice(7)}`,
  };
}

export async function listDashboardAccounts(rolesFilter?: Array<'admin' | 'staff' | 'member'>): Promise<DashboardAccountInfo[]> {
  const byEmail = new Map<string, DashboardAccountInfo>();

  // Built-in primary admin account
  byEmail.set(ADMIN_EMAIL, {
    id: 'admin_1',
    name: 'OrderCenter Admin',
    email: ADMIN_EMAIL,
    phone: '',
    role: 'admin',
    isActive: true,
    createdAt: '2026-01-01T00:00:00.000Z',
  });

  if (isDbConnected()) {
    const dbAccounts = await MemberAccount.find().select('-password').lean();
    for (const u of dbAccounts as any[]) {
      const email = String(u.email || '').trim().toLowerCase();
      if (!email || email === ADMIN_EMAIL) continue;
      byEmail.set(email, {
        id: String(u._id),
        name: u.name,
        email,
        phone: u.phone || '',
        role: u.role as 'admin' | 'staff' | 'member',
        isActive: u.isActive !== false,
        createdAt: u.createdAt ? new Date(u.createdAt).toISOString() : undefined,
      });
    }
  } else {
    const memAccounts = memberStore.getAllAccounts();
    for (const u of memAccounts) {
      const email = String(u.email || '').trim().toLowerCase();
      if (!email || email === ADMIN_EMAIL) continue;
      byEmail.set(email, {
        id: String(u._id),
        name: u.name,
        email,
        phone: u.phone || '',
        role: u.role,
        isActive: u.isActive !== false,
        createdAt: u.createdAt,
      });
    }
  }

  let list = Array.from(byEmail.values());
  if (rolesFilter && rolesFilter.length > 0) {
    const set = new Set(rolesFilter);
    list = list.filter(u => set.has(u.role));
  }
  return list.sort((a, b) => a.name.localeCompare(b.name));
}

export async function findDashboardAccountById(id: string): Promise<DashboardAccountInfo | null> {
  const cleanId = String(id || '').trim();
  if (!cleanId) return null;
  const all = await listDashboardAccounts();
  return all.find(u => u.id === cleanId) || null;
}

// GET /api/members/users - List Members & Staff accounts (Admin & Staff only)
router.get('/users', requireDashboardRoles('admin', 'staff'), async (req: AuthRequest, res: Response) => {
  try {
    const roleQuery = String(req.query.role || '').trim().toLowerCase();
    const filter = roleQuery === 'member' || roleQuery === 'staff' || roleQuery === 'admin'
      ? [roleQuery as 'member' | 'staff' | 'admin']
      : undefined;
    const users = await listDashboardAccounts(filter);
    return res.json(users);
  } catch (err: any) {
    return res.status(500).json({ message: 'Failed to load accounts: ' + err.message });
  }
});

// POST /api/members/users - Create Member, Staff, or Admin in dedicated MemberAccount store
router.post('/users', requireDashboardRoles('admin', 'staff'), async (req: AuthRequest, res: Response) => {
  try {
    const actorRole = getEffectiveRole(req.user);
    const { name, email, password, phone, role } = req.body;

    if (!name || !String(name).trim() || !email || !String(email).trim() || !password) {
      return res.status(400).json({ message: 'Name, email, and password are required.' });
    }
    if (String(password).length < 6) {
      return res.status(400).json({ message: 'Password must be at least 6 characters long.' });
    }

    const targetRole = String(role || 'member').trim().toLowerCase();
    if (!['member', 'staff', 'admin'].includes(targetRole)) {
      return res.status(400).json({ message: 'Invalid role. Must be member, staff, or admin.' });
    }

    if (actorRole === 'staff' && targetRole !== 'member') {
      return res.status(403).json({ message: 'Staff can only create Member accounts and cannot create Admin or Staff accounts.' });
    }

    const cleanEmail = String(email).trim().toLowerCase();
    const cleanName = String(name).trim();
    const phoneCheck = normalizeAndValidateMemberPhone(phone);
    if (!phoneCheck.valid) {
      return res.status(400).json({ message: phoneCheck.message });
    }
    const cleanPhone = phoneCheck.formatted;

    // Only the built-in primary system admin email cannot be duplicated
    if (cleanEmail === ADMIN_EMAIL || cleanEmail === 'admin@ordercenter.iq') {
      return res.status(400).json({ message: 'This primary system Admin email cannot be duplicated.' });
    }

    let existing: any = null;
    if (isDbConnected()) {
      existing = await MemberAccount.findOne({ email: cleanEmail }).lean();
    } else {
      existing = memberStore.findAccountByEmail(cleanEmail);
    }

    if (existing) {
      return res.status(400).json({ message: 'A member or staff account with this email address already exists.' });
    }

    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash(String(password), salt);

    let created: any = null;
    if (isDbConnected()) {
      const doc = new MemberAccount({
        name: cleanName,
        email: cleanEmail,
        password: hashedPassword,
        phone: cleanPhone,
        role: targetRole,
        isActive: true,
        createdBy: req.user?.id || '',
      });
      created = await doc.save();
    } else {
      created = memberStore.addAccount({
        name: cleanName,
        email: cleanEmail,
        password: hashedPassword,
        phone: cleanPhone,
        role: targetRole as 'admin' | 'staff' | 'member',
        isActive: true,
        createdBy: req.user?.id || '',
      });
    }

    return res.status(201).json({
      id: String(created._id || created.id),
      name: created.name,
      email: created.email,
      phone: created.phone || '',
      role: created.role,
      isActive: created.isActive !== false,
      createdAt: created.createdAt,
    });
  } catch (err: any) {
    return res.status(500).json({ message: 'Failed to create account: ' + err.message });
  }
});

// PATCH /api/members/users/:id - Update account
router.patch('/users/:id', requireDashboardRoles('admin', 'staff'), async (req: AuthRequest, res: Response) => {
  try {
    const actorId = String(req.user?.id || '');
    const actorRole = getEffectiveRole(req.user);
    const targetId = String(req.params.id || '').trim();

    if (!targetId || targetId === 'admin_1') {
      return res.status(403).json({ message: 'The primary system Admin account cannot be modified here.' });
    }

    const targetAccount = await findDashboardAccountById(targetId);
    if (!targetAccount) {
      return res.status(404).json({ message: 'Account not found.' });
    }

    if (actorRole === 'staff') {
      if (targetAccount.id === actorId) {
        return res.status(403).json({ message: 'Staff cannot modify or change their own role.' });
      }
      if (targetAccount.role !== 'member') {
        return res.status(403).json({ message: 'Staff cannot manage Admin or Staff accounts.' });
      }
      if (req.body.role && String(req.body.role).toLowerCase() !== 'member') {
        return res.status(403).json({ message: 'Staff cannot change account roles to Staff or Admin.' });
      }
    }

    if (targetAccount.id === actorId && req.body.role && String(req.body.role).toLowerCase() !== actorRole) {
      return res.status(403).json({ message: 'You cannot change your own role.' });
    }
    if (targetAccount.id === actorId && req.body.isActive === false) {
      return res.status(403).json({ message: 'You cannot deactivate your own account.' });
    }

    const updates: Record<string, any> = {};
    if (req.body.name !== undefined && String(req.body.name).trim()) {
      updates.name = String(req.body.name).trim();
    }
    if (req.body.email !== undefined && String(req.body.email).trim()) {
      const nextEmail = String(req.body.email).trim().toLowerCase();
      if (nextEmail === ADMIN_EMAIL || nextEmail === 'admin@ordercenter.iq') {
        return res.status(400).json({ message: 'This primary system Admin email cannot be used.' });
      }
      if (nextEmail !== targetAccount.email.toLowerCase()) {
        let duplicate: any = null;
        if (isDbConnected()) {
          duplicate = await MemberAccount.findOne({ email: nextEmail }).lean();
        } else {
          duplicate = memberStore.findAccountByEmail(nextEmail);
        }
        if (duplicate && String(duplicate._id) !== targetId) {
          return res.status(400).json({ message: 'Another member or staff account already uses this email.' });
        }
      }
      updates.email = nextEmail;
    }
    if (req.body.phone !== undefined) {
      const phoneCheck = normalizeAndValidateMemberPhone(req.body.phone);
      if (!phoneCheck.valid) {
        return res.status(400).json({ message: phoneCheck.message });
      }
      updates.phone = phoneCheck.formatted;
    }
    if (req.body.role !== undefined && actorRole === 'admin') {
      const nextRole = String(req.body.role).trim().toLowerCase();
      if (!['member', 'staff', 'admin'].includes(nextRole)) {
        return res.status(400).json({ message: 'Invalid role.' });
      }
      updates.role = nextRole;
    }
    if (req.body.isActive !== undefined) {
      updates.isActive = Boolean(req.body.isActive);
    }
    if (req.body.password && String(req.body.password).length > 0) {
      if (String(req.body.password).length < 6) {
        return res.status(400).json({ message: 'Password must be at least 6 characters.' });
      }
      const salt = await bcrypt.genSalt(10);
      updates.password = await bcrypt.hash(String(req.body.password), salt);
    }

    let updated: any = null;
    if (isDbConnected() && mongoose.Types.ObjectId.isValid(targetId)) {
      updated = await MemberAccount.findByIdAndUpdate(targetId, updates, { new: true }).select('-password').lean();
    } else {
      updated = memberStore.updateAccount(targetId, updates);
    }

    if (!updated) {
      return res.status(404).json({ message: 'Account not found.' });
    }

    return res.json({
      id: String(updated._id || updated.id),
      name: updated.name,
      email: updated.email,
      phone: updated.phone || '',
      role: updated.role,
      isActive: updated.isActive !== false,
      createdAt: updated.createdAt,
    });
  } catch (err: any) {
    return res.status(500).json({ message: 'Failed to update account: ' + err.message });
  }
});

// DELETE /api/members/users/:id - Admin only
router.delete('/users/:id', requireDashboardRoles('admin'), async (req: AuthRequest, res: Response) => {
  try {
    const actorId = String(req.user?.id || '');
    const targetId = String(req.params.id || '').trim();

    if (!targetId || targetId === 'admin_1' || targetId === actorId) {
      return res.status(403).json({ message: 'Cannot delete the primary Admin or your own active account.' });
    }

    const targetAccount = await findDashboardAccountById(targetId);
    if (!targetAccount) {
      return res.status(404).json({ message: 'Account not found.' });
    }

    if (isDbConnected() && mongoose.Types.ObjectId.isValid(targetId)) {
      await MemberAccount.findByIdAndDelete(targetId);
    } else {
      memberStore.deleteAccount(targetId);
    }

    return res.json({ message: 'Account removed successfully.' });
  } catch (err: any) {
    return res.status(500).json({ message: 'Failed to delete account: ' + err.message });
  }
});

export default router;
