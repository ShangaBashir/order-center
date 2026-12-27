
import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import User from '../models/User';
import MemberAccount from '../models/MemberAccount';
import { memoryStore } from '../memoryStore';
import { memberStore } from '../memberStore';
import { isFeatureOn, sendFeatureDisabled, FLAGS, FEATURE_FLAG_DEFAULTS } from '../utils/featureFlags';
import {
  ALL_TRUE_ADMIN_STAFF_PERMISSIONS,
  DEFAULT_ADMIN_STAFF_PERMISSIONS,
  hasAnyPermission,
  normalizeAdminStaffPermissions,
} from '../constants/adminStaffPermissions';

export interface AuthRequest extends Request {
  user?: {
    portal?: string;
    id: string;
    role: string;
    email?: string;
    name?: string;
    jobTitle?: string;
    isCustomer?: boolean;
    customerId?: string;
    isMemberAccount?: boolean;
    permissions?: Record<string, boolean>;
  };
}

export const DEFAULT_STAFF_PERMISSIONS: Record<string, boolean> = DEFAULT_ADMIN_STAFF_PERMISSIONS;

export function normalizeStaffPermissions(raw?: any): Record<string, boolean> {
  return normalizeAdminStaffPermissions(raw);
}

// Accounts with these emails get admin access. Public sign-up refuses them (routes/auth.ts),
// so nobody can create a new account with one of these addresses.
export const RESERVED_ADMIN_EMAILS = ['shanga.bashir22@gmail.com'];

export const getEffectiveRole = (user?: { id?: string; role?: string; email?: string; isMemberAccount?: boolean; portal?: string }): string => {
  const role = (user?.role || '').toLowerCase();
  const email = (user?.email || '').toLowerCase();
  // Members-portal accounts keep exactly their own role (never admin-by-email)
  if (user?.isMemberAccount || String(user?.id || '').startsWith('macc_') || (user?.portal === 'dashboard' && user?.id !== 'admin_1')) {
    return role;
  }
  if (role === 'admin' || user?.id === 'admin_1' || RESERVED_ADMIN_EMAILS.includes(email)) {
    return 'admin';
  }
  return role;
};

// A Members-portal account (MemberAccount) signs in with portal 'dashboard'. Its token is only
// trusted while the account still exists, is active and has the role the token claims, so a
// removed or deactivated account loses access at once (not when its 7-day token expires).
export const isMemberPortalToken = (user?: { id?: string; portal?: string } | null) =>
  !!user && user.id !== 'admin_1' && (user.portal === 'dashboard' || String(user.id || '').startsWith('macc_'));

async function loadLiveMemberAccount(userId: string): Promise<any | null> {
  if (!userId) return null;
  if (mongoose.connection.readyState === 1) {
    if (!mongoose.Types.ObjectId.isValid(userId)) return null;
    return await MemberAccount.findById(userId).select('-password').lean();
  }
  // Local development without MongoDB only
  return memberStore.findAccountById(userId);
}

// The token's user with the live role of its Members-portal account, or null when the account
// was removed or deactivated. Other tokens are returned unchanged.
export async function resolvePortalUser(user: any): Promise<any | null> {
  if (!isMemberPortalToken(user)) return user;
  const acc: any = await loadLiveMemberAccount(String(user.id || ''));
  if (!acc || acc.isActive === false) return null;
  return {
    ...user,
    id: String(acc._id || user.id),
    role: String(acc.role || 'member').toLowerCase(),
    email: acc.email,
    name: acc.name,
    jobTitle: acc.jobTitle || '',
    isMemberAccount: true,
    permissions:
      String(acc.role || '').toLowerCase() === 'admin'
        ? { ...ALL_TRUE_ADMIN_STAFF_PERMISSIONS }
        : String(acc.role || '').toLowerCase() === 'admin_staff'
          ? normalizeAdminStaffPermissions(acc.permissions)
          : {},
  };
}

export const authMiddleware = (req: AuthRequest, res: Response, next: NextFunction) => {
  const token = req.header('Authorization')?.split(' ')[1];
  if (!token) return res.status(401).json({ message: 'No token, authorization denied' });

  // Local development only: the demo admin token must never work in production,
  // where it would give anyone full admin access.
  if (token === 'demo_admin_jwt_token' && process.env.NODE_ENV !== 'production' && !process.env.ADMIN_PASSWORD) {
    req.user = {
      id: 'admin_1',
      role: 'admin',
      email: 'admin@ordercenter.iq',
      name: 'OrderCenter Admin'
    };
    return next();
  }

  let decoded: any;
  try {
    decoded = jwt.verify(token, process.env.JWT_SECRET || 'supersecretjwtkey') as { id: string, role: string, email?: string, name?: string };
  } catch (err) {
    return res.status(401).json({ message: 'Token is not valid' });
  }
  if (!isMemberPortalToken(decoded)) {
    req.user = decoded;
    return next();
  }
  // Members-portal token: role and status come from the live account
  resolvePortalUser(decoded)
    .then(live => {
      if (!live) return res.status(401).json({ message: 'Token is not valid' });
      req.user = live;
      next();
    })
    .catch(() => res.status(500).json({ message: 'Authorization verification failed' }));
};

// Admin dashboard endpoints: a valid token is not enough, the account must be an admin
export const adminOnly = (req: AuthRequest, res: Response, next: NextFunction) => {
  authMiddleware(req, res, async () => {
    const deny = () => res.status(403).json({
      message: `Admin access required. Your active session is signed in as a standard user (${req.user?.email || 'user'}). Please sign in with the Admin account (admin@ordercenter.iq).`
    });
    try {
      // Members-portal accounts: authMiddleware has already put the live role on req.user
      if (getEffectiveRole(req.user) !== 'admin') return deny();
      next();
    } catch (err) {
      return res.status(500).json({ message: 'Authorization verification failed' });
    }
  });
};

// Main Admin OR an active Administrative Staff account with at least one explicitly granted permission.
// Procurement Members & Procurement Staff ('member' / 'staff') and website customers are ALWAYS denied.
export const requireAdminOrPermission = (...requiredPermissions: string[]) => {
  return (req: AuthRequest, res: Response, next: NextFunction) => {
    authMiddleware(req, res, async () => {
      try {
        const role = getEffectiveRole(req.user);
        if (role === 'admin') {
          return next();
        }
        if (role === 'admin_staff') {
          const livePerms = normalizeAdminStaffPermissions(req.user?.permissions);
          if (requiredPermissions.length === 0 || hasAnyPermission(livePerms, requiredPermissions)) {
            return next();
          }
          return res.status(403).json({
            message: 'You do not have permission to perform this action. Contact the Main Admin to update your Administrative Staff permissions.',
          });
        }
        return res.status(403).json({
          message: 'Administrative access required.',
        });
      } catch (err) {
        return res.status(500).json({ message: 'Authorization verification failed' });
      }
    });
  };
};

// Role-based access control for the Members Management System (admin, staff, member).
// The role and active status are read live from storage on every request, so role changes or
// deactivations take effect immediately. Website customer accounts never get a portal role.
export const requireDashboardRoles = (...allowedRoles: Array<'admin' | 'staff' | 'member'>) => {
  return (req: AuthRequest, res: Response, next: NextFunction) => {
    authMiddleware(req, res, async () => {
      try {
        // Owner switch: Admin -> Settings -> Website sections -> "Members portal"
        if (!(await isFeatureOn(FLAGS.membersPortal, FEATURE_FLAG_DEFAULTS.membersPortal))) {
          return sendFeatureDisabled(res, FLAGS.membersPortal);
        }

        const userId = String(req.user?.id || '');

        // Built-in primary admin (ADMIN_EMAIL / ADMIN_PASSWORD)
        if (userId === 'admin_1') {
          req.user = { ...req.user!, id: 'admin_1', role: 'admin', name: req.user?.name || 'OrderCenter Admin' };
          if (!allowedRoles.includes('admin')) {
            return res.status(403).json({ message: 'You do not have permission to perform this action.' });
          }
          return next();
        }

        // Members-portal accounts: looked up by the id in the signed token only (never by email,
        // so a website account with the same email can never take over a portal account)
        if (isMemberPortalToken(req.user)) {
          const memberAcc: any = await loadLiveMemberAccount(userId);
          if (!memberAcc) {
            return res.status(401).json({ message: 'Token is not valid' });
          }
          if (memberAcc.isActive === false) {
            return res.status(403).json({ message: 'Your account has been deactivated. Please contact an administrator.' });
          }
          const accRole = String(memberAcc.role || 'member').toLowerCase() as 'admin' | 'staff' | 'member';
          req.user = {
            ...req.user!,
            id: String(memberAcc._id || userId),
            role: accRole,
            email: memberAcc.email,
            name: memberAcc.name,
            jobTitle: memberAcc.jobTitle || '',
            isMemberAccount: true,
            permissions:
              accRole === 'admin'
                ? { ...ALL_TRUE_ADMIN_STAFF_PERMISSIONS }
                : (accRole as string) === 'admin_staff'
                  ? normalizeAdminStaffPermissions(memberAcc.permissions)
                  : {},
          };
          if (!allowedRoles.includes(accRole)) {
            return res.status(403).json({ message: `Access denied. Required role: ${allowedRoles.join(' or ')}.` });
          }
          return next();
        }

        // Website accounts (User): only an admin account (role admin / reserved admin email) may
        // enter, read live by id. Customers are refused.
        let liveUser: any = null;
        if (mongoose.connection.readyState === 1) {
          if (mongoose.Types.ObjectId.isValid(userId)) {
            liveUser = await User.findById(userId).select('-password').lean();
          }
        } else {
          liveUser = memoryStore.findUserById(userId);
        }
        if (!liveUser) {
          return res.status(403).json({ message: `Access denied. Required role: ${allowedRoles.join(' or ')}.` });
        }
        if (liveUser.isActive === false) {
          return res.status(403).json({ message: 'Your account has been deactivated. Please contact an administrator.' });
        }
        const effectiveRole = getEffectiveRole({ id: String(liveUser._id || userId), role: liveUser.role, email: liveUser.email });
        req.user = { ...req.user!, id: String(liveUser._id || userId), role: effectiveRole, email: liveUser.email, name: liveUser.name };
        if (effectiveRole !== 'admin' || !allowedRoles.includes('admin')) {
          return res.status(403).json({ message: `Access denied. Required role: ${allowedRoles.join(' or ')}.` });
        }
        next();
      } catch (err) {
        return res.status(500).json({ message: 'Authorization verification failed' });
      }
    });
  };
};
