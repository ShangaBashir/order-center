import { Router, Response } from 'express';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import MemberAccount from '../models/MemberAccount';
import AdminTask from '../models/AdminTask';
import { memberStore } from '../memberStore';
import { adminTaskStore, AdminTaskPriority, AdminTaskStatus } from '../adminTaskStore';
import {
  ADMIN_STAFF_PERMISSION_CATEGORIES,
  ADMIN_STAFF_PERMISSION_DEFINITIONS,
  ALL_TRUE_ADMIN_STAFF_PERMISSIONS,
  DEFAULT_ADMIN_STAFF_PERMISSIONS,
  hasAnyPermission,
  normalizeAdminStaffPermissions,
} from '../constants/adminStaffPermissions';
import {
  adminOnly,
  authMiddleware,
  AuthRequest,
  getEffectiveRole,
  requireAdminOrPermission,
} from '../middleware/auth';

const router = Router();
const isDbConnected = () => mongoose.connection.readyState === 1;
const ADMIN_EMAIL = (process.env.ADMIN_EMAIL || 'admin@ordercenter.iq').trim().toLowerCase();

const VALID_PRIORITIES: AdminTaskPriority[] = ['Low', 'Normal', 'High', 'Urgent'];
const VALID_TASK_STATUSES: AdminTaskStatus[] = ['Pending', 'In Progress', 'Completed', 'Cancelled'];

function normalizeStaffPhone(raw?: string): { valid: boolean; formatted: string; message?: string } {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return { valid: true, formatted: '' };
  let digits = trimmed.replace(/\D/g, '');
  if (digits.startsWith('964')) digits = digits.slice(3);
  if (digits.startsWith('7') && digits.length === 10) digits = '0' + digits;
  if (!/^07\d{9}$/.test(digits)) {
    return {
      valid: false,
      formatted: trimmed,
      message: 'Phone number must start with +964 07 and contain 11 digits (e.g. +964 0770 156 6233).',
    };
  }
  return {
    valid: true,
    formatted: `+964 ${digits.slice(0, 4)} ${digits.slice(4, 7)} ${digits.slice(7)}`,
  };
}

function serializeAdminStaff(acc: any, taskCounts?: { assigned: number; inProgress: number; pending: number; completed: number }) {
  return {
    id: String(acc._id || acc.id),
    name: String(acc.name || ''),
    email: String(acc.email || '').toLowerCase(),
    phone: String(acc.phone || ''),
    jobTitle: String(acc.jobTitle || ''),
    role: 'admin_staff' as const,
    classificationLabel: 'Administrative Staff',
    isActive: acc.isActive !== false,
    permissions: normalizeAdminStaffPermissions(acc.permissions),
    lastLoginAt: acc.lastLoginAt ? new Date(acc.lastLoginAt).toISOString() : null,
    createdAt: acc.createdAt ? new Date(acc.createdAt).toISOString() : null,
    taskStats: taskCounts || { assigned: 0, inProgress: 0, pending: 0, completed: 0 },
  };
}

async function loadAllAdminStaffRaw(): Promise<any[]> {
  if (isDbConnected()) {
    return MemberAccount.find({ role: 'admin_staff' }).select('-password').sort({ createdAt: -1 }).lean();
  }
  return memberStore.getAllAccounts().filter((a) => a.role === 'admin_staff');
}

async function loadAllAdminTasksRaw(): Promise<any[]> {
  if (isDbConnected()) {
    return AdminTask.find().sort({ createdAt: -1 }).lean();
  }
  return adminTaskStore.getAllTasks();
}

function recordAudit(entry: {
  staffId: string;
  staffName: string;
  action: string;
  actorId: string;
  actorName: string;
  actorRole: string;
  note: string;
}) {
  adminTaskStore.addAudit(entry);
}

// GET /api/staff/permissions/definitions - Canonical categorized permissions catalog
router.get('/permissions/definitions', authMiddleware, (req: AuthRequest, res: Response) => {
  const role = getEffectiveRole(req.user);
  if (role !== 'admin' && role !== 'admin_staff') {
    return res.status(403).json({ message: 'Administrative access required.' });
  }
  return res.json({
    categories: ADMIN_STAFF_PERMISSION_CATEGORIES,
    definitions: ADMIN_STAFF_PERMISSION_DEFINITIONS,
    defaults: DEFAULT_ADMIN_STAFF_PERMISSIONS,
  });
});

// GET /api/staff/me/permissions - Live permissions of the signed-in admin or administrative staff
router.get('/me/permissions', authMiddleware, (req: AuthRequest, res: Response) => {
  const role = getEffectiveRole(req.user);
  if (role === 'admin' || req.user?.id === 'admin_1') {
    return res.json({
      role: 'admin',
      classificationLabel: 'Main Admin',
      permissions: ALL_TRUE_ADMIN_STAFF_PERMISSIONS,
    });
  }
  if (role === 'admin_staff') {
    return res.json({
      role: 'admin_staff',
      classificationLabel: 'Administrative Staff',
      jobTitle: req.user?.jobTitle || '',
      permissions: normalizeAdminStaffPermissions(req.user?.permissions),
    });
  }
  return res.json({ role, permissions: {} });
});

// GET /api/staff/me/tasks - Internal administrative tasks for the signed-in Administrative Staff member
router.get('/me/tasks', requireAdminOrPermission('tasks.view', 'tasks.manage'), async (req: AuthRequest, res: Response) => {
  try {
    const role = getEffectiveRole(req.user);
    const userId = String(req.user?.id || '');
    const allTasks = await loadAllAdminTasksRaw();
    const canViewAll = role === 'admin' || hasAnyPermission(req.user?.permissions, ['tasks.manage']);
    const visible = canViewAll ? allTasks : allTasks.filter((t) => String(t.assignedStaffId) === userId);
    return res.json({ tasks: visible });
  } catch (err: any) {
    return res.status(500).json({ message: 'Failed to load internal tasks: ' + err.message });
  }
});

// PATCH /api/staff/me/tasks/:id/status - Update status on an assigned internal administrative task
router.patch('/me/tasks/:id/status', requireAdminOrPermission('tasks.view', 'tasks.manage'), async (req: AuthRequest, res: Response) => {
  try {
    const taskId = String(req.params.id || '').trim();
    const nextStatus = String(req.body?.status || '').trim() as AdminTaskStatus;
    const note = String(req.body?.note || '').trim().slice(0, 500);
    if (!VALID_TASK_STATUSES.includes(nextStatus)) {
      return res.status(400).json({ message: 'Invalid task status.' });
    }

    const role = getEffectiveRole(req.user);
    const userId = String(req.user?.id || '');
    const userName = String(req.user?.name || req.user?.email || 'Staff');
    const canManageAll = role === 'admin' || hasAnyPermission(req.user?.permissions, ['tasks.manage']);

    const existing: any = isDbConnected() && mongoose.Types.ObjectId.isValid(taskId)
      ? await AdminTask.findById(taskId).lean()
      : adminTaskStore.findTaskById(taskId);
    if (!existing) {
      return res.status(404).json({ message: 'Internal task not found.' });
    }
    if (!canManageAll && String(existing.assignedStaffId) !== userId) {
      return res.status(403).json({ message: 'You can only update tasks assigned to you.' });
    }

    const nowIso = new Date().toISOString();
    const logEntry = {
      action: 'TASK_STATUS_UPDATED',
      status: nextStatus,
      actorId: userId,
      actorName: userName,
      actorRole: role,
      note: note || `Status changed from ${existing.status} to ${nextStatus}`,
      timestamp: nowIso,
    };

    let updated: any;
    if (isDbConnected() && mongoose.Types.ObjectId.isValid(taskId)) {
      updated = await AdminTask.findByIdAndUpdate(
        taskId,
        {
          $set: { status: nextStatus, completedAt: nextStatus === 'Completed' ? new Date(nowIso) : null },
          $push: { activityLog: logEntry },
        },
        { new: true }
      ).lean();
    } else {
      updated = adminTaskStore.updateTask(taskId, (t) => ({
        ...t,
        status: nextStatus,
        completedAt: nextStatus === 'Completed' ? nowIso : null,
        activityLog: [...(t.activityLog || []), logEntry],
      }));
    }

    recordAudit({
      staffId: String(existing.assignedStaffId),
      staffName: String(existing.assignedStaffName || ''),
      action: 'TASK_STATUS_UPDATED',
      actorId: userId,
      actorName: userName,
      actorRole: role,
      note: `${existing.taskCode}: ${existing.status} → ${nextStatus}${note ? ` (${note})` : ''}`,
    });

    return res.json({ message: `Task status updated to ${nextStatus}.`, task: updated });
  } catch (err: any) {
    return res.status(500).json({ message: 'Failed to update task status: ' + err.message });
  }
});

// ── MAIN ADMIN ONLY MANAGEMENT ENDPOINTS ─────────────────────────────────

// GET /api/staff - List all Administrative Staff accounts ONLY (excludes procurement members & staff)
router.get('/', adminOnly, async (_req: AuthRequest, res: Response) => {
  try {
    const [staffList, tasks] = await Promise.all([loadAllAdminStaffRaw(), loadAllAdminTasksRaw()]);
    const list = staffList.map((s) => {
      const sid = String(s._id || s.id);
      const stats = { assigned: 0, pending: 0, inProgress: 0, completed: 0 };
      for (const task of tasks) {
        if (String(task.assignedStaffId || '') !== sid) continue;
        stats.assigned += 1;
        if (task.status === 'Pending') stats.pending += 1;
        else if (task.status === 'In Progress') stats.inProgress += 1;
        else if (task.status === 'Completed') stats.completed += 1;
      }
      return serializeAdminStaff(s, stats);
    });
    return res.json({
      staff: list,
      categories: ADMIN_STAFF_PERMISSION_CATEGORIES,
      definitions: ADMIN_STAFF_PERMISSION_DEFINITIONS,
    });
  } catch (err: any) {
    return res.status(500).json({ message: 'Failed to load administrative staff accounts: ' + err.message });
  }
});

// POST /api/staff - Create a new Administrative Staff account (NO member profile / NO balance / NO procurement role)
router.post('/', adminOnly, async (req: AuthRequest, res: Response) => {
  try {
    const { name, email, password, phone, jobTitle, permissions } = req.body || {};
    const cleanName = String(name || '').trim();
    const cleanEmail = String(email || '').trim().toLowerCase();
    const cleanTitle = String(jobTitle || '').trim().slice(0, 80);

    if (!cleanName || !cleanEmail || !password) {
      return res.status(400).json({ message: 'Full name, email, and password are required.' });
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      return res.status(400).json({ message: 'Please enter a valid email address.' });
    }
    if (cleanEmail === ADMIN_EMAIL || cleanEmail === 'admin@ordercenter.iq') {
      return res.status(400).json({ message: 'The primary system Admin email cannot be reused.' });
    }
    if (String(password).length < 6) {
      return res.status(400).json({ message: 'Password must be at least 6 characters long.' });
    }

    const phoneCheck = normalizeStaffPhone(phone);
    if (!phoneCheck.valid) {
      return res.status(400).json({ message: phoneCheck.message });
    }

    const existing = isDbConnected()
      ? await MemberAccount.findOne({ email: cleanEmail }).lean()
      : memberStore.findAccountByEmail(cleanEmail);
    if (existing) {
      return res.status(409).json({ message: 'An account with this email address already exists.' });
    }

    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash(String(password), salt);
    const safePerms = normalizeAdminStaffPermissions(permissions);

    let created: any;
    if (isDbConnected()) {
      created = (
        await new MemberAccount({
          name: cleanName,
          email: cleanEmail,
          password: hashedPassword,
          phone: phoneCheck.formatted,
          jobTitle: cleanTitle,
          role: 'admin_staff',
          permissions: safePerms,
          isActive: true,
          createdBy: req.user?.id || 'admin_1',
        }).save()
      ).toObject();
    } else {
      created = memberStore.addAccount({
        name: cleanName,
        email: cleanEmail,
        password: hashedPassword,
        phone: phoneCheck.formatted,
        jobTitle: cleanTitle,
        role: 'admin_staff',
        permissions: safePerms,
        isActive: true,
        createdBy: req.user?.id || 'admin_1',
      });
    }

    const enabledCount = Object.values(safePerms).filter(Boolean).length;
    recordAudit({
      staffId: String(created._id),
      staffName: cleanName,
      action: 'STAFF_CREATED',
      actorId: String(req.user?.id || 'admin_1'),
      actorName: String(req.user?.name || 'OrderCenter Admin'),
      actorRole: 'admin',
      note: `Created Administrative Staff account (${cleanTitle || 'No job title'}) with ${enabledCount} permissions enabled.`,
    });

    return res.status(201).json({
      message: `Administrative Staff account for ${cleanName} created successfully.`,
      staff: serializeAdminStaff(created),
    });
  } catch (err: any) {
    return res.status(500).json({ message: 'Failed to create Administrative Staff account: ' + err.message });
  }
});

// PATCH /api/staff/:id - Update Administrative Staff details, status, password, and/or permissions
router.patch('/:id', adminOnly, async (req: AuthRequest, res: Response) => {
  try {
    const targetId = String(req.params.id || '').trim();
    if (!targetId || targetId === 'admin_1') {
      return res.status(403).json({ message: 'The primary system Admin account cannot be modified here.' });
    }

    const existing: any = isDbConnected() && mongoose.Types.ObjectId.isValid(targetId)
      ? await MemberAccount.findById(targetId).lean()
      : memberStore.findAccountById(targetId);

    if (!existing || existing.role !== 'admin_staff') {
      return res.status(404).json({ message: 'Administrative Staff account not found.' });
    }

    const updates: Record<string, any> = {};
    const auditNotes: string[] = [];

    if (req.body?.name !== undefined) {
      const n = String(req.body.name || '').trim();
      if (!n) return res.status(400).json({ message: 'Staff name cannot be empty.' });
      if (n !== existing.name) auditNotes.push(`Name updated to "${n}"`);
      updates.name = n;
    }
    if (req.body?.jobTitle !== undefined) {
      const jt = String(req.body.jobTitle || '').trim().slice(0, 80);
      if (jt !== String(existing.jobTitle || '')) {
        auditNotes.push(`Job title changed from "${existing.jobTitle || '—'}" to "${jt || '—'}" (permissions unchanged unless explicitly updated)`);
      }
      updates.jobTitle = jt;
    }
    if (req.body?.email !== undefined) {
      const nextEmail = String(req.body.email || '').trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(nextEmail)) {
        return res.status(400).json({ message: 'Please enter a valid email address.' });
      }
      if (nextEmail === ADMIN_EMAIL || nextEmail === 'admin@ordercenter.iq') {
        return res.status(400).json({ message: 'The primary system Admin email cannot be used.' });
      }
      if (nextEmail !== String(existing.email || '').toLowerCase()) {
        const dup = isDbConnected()
          ? await MemberAccount.findOne({ email: nextEmail }).lean()
          : memberStore.findAccountByEmail(nextEmail);
        if (dup && String(dup._id) !== targetId) {
          return res.status(409).json({ message: 'Another account already uses this email address.' });
        }
        auditNotes.push(`Email changed to ${nextEmail}`);
      }
      updates.email = nextEmail;
    }
    if (req.body?.phone !== undefined) {
      const phoneCheck = normalizeStaffPhone(req.body.phone);
      if (!phoneCheck.valid) return res.status(400).json({ message: phoneCheck.message });
      if (phoneCheck.formatted !== String(existing.phone || '')) auditNotes.push('Phone updated');
      updates.phone = phoneCheck.formatted;
    }
    if (req.body?.isActive !== undefined) {
      const nextActive = Boolean(req.body.isActive);
      if (nextActive !== (existing.isActive !== false)) {
        auditNotes.push(nextActive ? 'Account reactivated' : 'Account suspended');
      }
      updates.isActive = nextActive;
    }
    if (req.body?.permissions !== undefined) {
      const prevPerms = normalizeAdminStaffPermissions(existing.permissions);
      const nextPerms = normalizeAdminStaffPermissions(req.body.permissions);
      const granted = Object.keys(nextPerms).filter((k) => nextPerms[k] && !prevPerms[k]);
      const revoked = Object.keys(nextPerms).filter((k) => !nextPerms[k] && prevPerms[k]);
      if (granted.length) auditNotes.push(`Granted permissions: ${granted.join(', ')}`);
      if (revoked.length) auditNotes.push(`Revoked permissions: ${revoked.join(', ')}`);
      updates.permissions = nextPerms;
    }
    if (req.body?.password && String(req.body.password).length > 0) {
      if (String(req.body.password).length < 6) {
        return res.status(400).json({ message: 'Password must be at least 6 characters long.' });
      }
      const salt = await bcrypt.genSalt(10);
      updates.password = await bcrypt.hash(String(req.body.password), salt);
      auditNotes.push('Password reset by Main Admin');
    }

    const updated: any = isDbConnected() && mongoose.Types.ObjectId.isValid(targetId)
      ? await MemberAccount.findByIdAndUpdate(targetId, { $set: updates }, { new: true }).select('-password').lean()
      : memberStore.updateAccount(targetId, updates);

    if (!updated) return res.status(404).json({ message: 'Administrative Staff account not found.' });

    if (auditNotes.length > 0) {
      recordAudit({
        staffId: targetId,
        staffName: String(updated.name),
        action: 'STAFF_UPDATED',
        actorId: String(req.user?.id || 'admin_1'),
        actorName: String(req.user?.name || 'OrderCenter Admin'),
        actorRole: 'admin',
        note: auditNotes.join(' · '),
      });
    }

    return res.json({
      message: 'Administrative Staff account updated successfully.',
      staff: serializeAdminStaff(updated),
    });
  } catch (err: any) {
    return res.status(500).json({ message: 'Failed to update Administrative Staff account: ' + err.message });
  }
});

// PUT /api/staff/:id/permissions - Update custom permissions for an Administrative Staff account
router.put('/:id/permissions', adminOnly, async (req: AuthRequest, res: Response) => {
  try {
    const targetId = String(req.params.id || '').trim();
    const existing: any = isDbConnected() && mongoose.Types.ObjectId.isValid(targetId)
      ? await MemberAccount.findById(targetId).lean()
      : memberStore.findAccountById(targetId);

    if (!existing || existing.role !== 'admin_staff') {
      return res.status(404).json({ message: 'Administrative Staff account not found.' });
    }

    const prevPerms = normalizeAdminStaffPermissions(existing.permissions);
    const permissions = normalizeAdminStaffPermissions(req.body?.permissions);
    const updated: any = isDbConnected() && mongoose.Types.ObjectId.isValid(targetId)
      ? await MemberAccount.findByIdAndUpdate(targetId, { $set: { permissions } }, { new: true }).select('-password').lean()
      : memberStore.updateAccount(targetId, { permissions });

    const granted = Object.keys(permissions).filter((k) => permissions[k] && !prevPerms[k]);
    const revoked = Object.keys(permissions).filter((k) => !permissions[k] && prevPerms[k]);
    if (granted.length || revoked.length) {
      const parts: string[] = [];
      if (granted.length) parts.push(`Granted: ${granted.join(', ')}`);
      if (revoked.length) parts.push(`Revoked: ${revoked.join(', ')}`);
      recordAudit({
        staffId: targetId,
        staffName: String(updated.name),
        action: 'PERMISSIONS_UPDATED',
        actorId: String(req.user?.id || 'admin_1'),
        actorName: String(req.user?.name || 'OrderCenter Admin'),
        actorRole: 'admin',
        note: parts.join(' · '),
      });
    }

    return res.json({
      message: `Permissions updated for ${updated.name}.`,
      staff: serializeAdminStaff(updated),
    });
  } catch (err: any) {
    return res.status(500).json({ message: 'Failed to update permissions: ' + err.message });
  }
});

// DELETE /api/staff/:id - Delete an Administrative Staff account (preserves internal task & audit history)
router.delete('/:id', adminOnly, async (req: AuthRequest, res: Response) => {
  try {
    const targetId = String(req.params.id || '').trim();
    if (!targetId || targetId === 'admin_1') {
      return res.status(403).json({ message: 'Cannot delete the primary Admin account.' });
    }
    const existing: any = isDbConnected() && mongoose.Types.ObjectId.isValid(targetId)
      ? await MemberAccount.findById(targetId).lean()
      : memberStore.findAccountById(targetId);
    if (!existing || existing.role !== 'admin_staff') {
      return res.status(404).json({ message: 'Administrative Staff account not found.' });
    }
    if (isDbConnected() && mongoose.Types.ObjectId.isValid(targetId)) {
      await MemberAccount.findByIdAndDelete(targetId);
    } else {
      memberStore.deleteAccount(targetId);
    }
    recordAudit({
      staffId: targetId,
      staffName: String(existing.name),
      action: 'STAFF_DELETED',
      actorId: String(req.user?.id || 'admin_1'),
      actorName: String(req.user?.name || 'OrderCenter Admin'),
      actorRole: 'admin',
      note: `Removed Administrative Staff account (${existing.email}).`,
    });
    return res.json({ message: 'Administrative Staff account deleted successfully.' });
  } catch (err: any) {
    return res.status(500).json({ message: 'Failed to delete Administrative Staff account: ' + err.message });
  }
});

// GET /api/staff/tasks - Internal Administrative Tasks (SEPARATE from Members/procurement orders)
router.get('/tasks', adminOnly, async (_req: AuthRequest, res: Response) => {
  try {
    const tasks = await loadAllAdminTasksRaw();
    return res.json({ tasks });
  } catch (err: any) {
    return res.status(500).json({ message: 'Failed to load internal administrative tasks: ' + err.message });
  }
});

// POST /api/staff/tasks - Assign a new Internal Administrative Task to an Administrative Staff account
router.post('/tasks', adminOnly, async (req: AuthRequest, res: Response) => {
  try {
    const { staffId, title, productName, description, note, priority, dueDate } = req.body || {};
    const cleanStaffId = String(staffId || '').trim();
    const cleanTitle = String(title || productName || '').trim();
    const cleanDesc = String(description || note || '').trim();
    const cleanPriority = VALID_PRIORITIES.includes(priority) ? (priority as AdminTaskPriority) : 'Normal';
    const cleanDue = String(dueDate || '').trim();

    if (!cleanStaffId) {
      return res.status(400).json({ message: 'Please select an Administrative Staff member.' });
    }
    if (!cleanTitle) {
      return res.status(400).json({ message: 'Task title is required.' });
    }

    const staffAcc: any = isDbConnected() && mongoose.Types.ObjectId.isValid(cleanStaffId)
      ? await MemberAccount.findById(cleanStaffId).lean()
      : memberStore.findAccountById(cleanStaffId);

    if (!staffAcc || staffAcc.role !== 'admin_staff') {
      return res.status(404).json({ message: 'Selected Administrative Staff account was not found.' });
    }
    if (staffAcc.isActive === false) {
      return res.status(400).json({ message: 'Cannot assign an internal task to a suspended account.' });
    }

    const nowIso = new Date().toISOString();
    const actorId = String(req.user?.id || 'admin_1');
    const actorName = String(req.user?.name || 'OrderCenter Admin');

    const logEntry = {
      action: 'INTERNAL_TASK_ASSIGNED',
      status: 'Pending',
      actorId,
      actorName,
      actorRole: 'admin',
      note: `Assigned internal task to ${staffAcc.name}`,
      timestamp: nowIso,
    };

    let created: any;
    if (isDbConnected()) {
      const existing = await AdminTask.countDocuments();
      const year = new Date().getFullYear();
      let code = `AT-${year}-${String(existing + 1).padStart(4, '0')}`;
      if (await AdminTask.exists({ taskCode: code })) {
        code = `AT-${year}-${Date.now().toString().slice(-5)}`;
      }
      created = (
        await new AdminTask({
          taskCode: code,
          title: cleanTitle,
          description: cleanDesc,
          priority: cleanPriority,
          status: 'Pending',
          dueDate: cleanDue,
          assignedStaffId: String(staffAcc._id),
          assignedStaffName: staffAcc.name,
          assignedStaffEmail: staffAcc.email,
          createdById: actorId,
          createdByName: actorName,
          activityLog: [logEntry],
        }).save()
      ).toObject();
    } else {
      created = adminTaskStore.createTask({
        title: cleanTitle,
        description: cleanDesc,
        priority: cleanPriority,
        status: 'Pending',
        dueDate: cleanDue,
        assignedStaffId: String(staffAcc._id),
        assignedStaffName: staffAcc.name,
        assignedStaffEmail: staffAcc.email,
        createdById: actorId,
        createdByName: actorName,
        completedAt: null,
        activityLog: [logEntry],
      });
    }

    recordAudit({
      staffId: String(staffAcc._id),
      staffName: staffAcc.name,
      action: 'INTERNAL_TASK_ASSIGNED',
      actorId,
      actorName,
      actorRole: 'admin',
      note: `${created.taskCode}: ${cleanTitle} (${cleanPriority})`,
    });

    return res.status(201).json({
      message: `Internal task ${created.taskCode} assigned to ${staffAcc.name}.`,
      task: created,
    });
  } catch (err: any) {
    return res.status(500).json({ message: 'Failed to assign internal task: ' + err.message });
  }
});

// DELETE /api/staff/tasks/:id - Remove an internal administrative task (Main Admin ONLY)
router.delete('/tasks/:id', adminOnly, async (req: AuthRequest, res: Response) => {
  try {
    const taskId = String(req.params.id || '').trim();
    const removed = isDbConnected() && mongoose.Types.ObjectId.isValid(taskId)
      ? await AdminTask.findByIdAndDelete(taskId).lean()
      : adminTaskStore.deleteTask(taskId);
    if (!removed) return res.status(404).json({ message: 'Internal task not found.' });
    return res.json({ message: 'Internal task deleted.' });
  } catch (err: any) {
    return res.status(500).json({ message: 'Failed to delete internal task: ' + err.message });
  }
});

// GET /api/staff/activity-log - Administrative Staff account, permission & internal task activity log
router.get('/activity-log', adminOnly, async (req: AuthRequest, res: Response) => {
  try {
    const filterStaffId = String(req.query.staffId || '').trim();
    const limit = Math.max(1, Math.min(200, Number(req.query.limit) || 100));
    const entries = adminTaskStore.getAuditLogs(filterStaffId || undefined, limit).map((a) => ({
      id: a._id,
      staffId: a.staffId,
      staffName: a.staffName,
      action: a.action,
      actorId: a.actorId,
      actorName: a.actorName,
      actorRole: a.actorRole,
      note: a.note,
      timestamp: a.timestamp,
    }));
    return res.json({ logs: entries });
  } catch (err: any) {
    return res.status(500).json({ message: 'Failed to load administrative staff activity log: ' + err.message });
  }
});

export default router;
