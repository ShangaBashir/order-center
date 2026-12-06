
import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import User from '../models/User';
import MemberAccount from '../models/MemberAccount';
import { memoryStore } from '../memoryStore';
import { memberStore } from '../memberStore';

export interface AuthRequest extends Request {
  user?: {
    id: string;
    role: string;
    email?: string;
    name?: string;
    isCustomer?: boolean;
    customerId?: string;
    isMemberAccount?: boolean;
  };
}

// Accounts with these emails get admin access. Public sign-up refuses them (routes/auth.ts),
// so nobody can create a new account with one of these addresses.
export const RESERVED_ADMIN_EMAILS = ['shanga.bashir22@gmail.com'];

export const getEffectiveRole = (user?: { id?: string; role?: string; email?: string; isMemberAccount?: boolean }): string => {
  const role = (user?.role || '').toLowerCase();
  const email = (user?.email || '').toLowerCase();
  if (user?.isMemberAccount || String(user?.id || '').startsWith('macc_')) {
    return role;
  }
  if (role === 'admin' || user?.id === 'admin_1' || RESERVED_ADMIN_EMAILS.includes(email)) {
    return 'admin';
  }
  return role;
};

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

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET || 'supersecretjwtkey') as { id: string, role: string, email?: string, name?: string };
    req.user = decoded;
    next();
  } catch (err) {
    res.status(401).json({ message: 'Token is not valid' });
  }
};

// Admin dashboard endpoints: a valid token is not enough, the account must be an admin
export const adminOnly = (req: AuthRequest, res: Response, next: NextFunction) => {
  authMiddleware(req, res, () => {
    const isAdmin = getEffectiveRole(req.user) === 'admin';

    if (!isAdmin) {
      return res.status(403).json({
        message: `Admin access required. Your active session is signed in as a standard user (${req.user?.email || 'user'}). Please sign in with the Admin account (admin@ordercenter.iq).`
      });
    }
    next();
  });
};

// Role-based access control for the Members Management System (admin, staff, member).
// Refreshes the user's live role and active status from storage so role changes or deactivations
// take effect immediately even before a JWT expires.
export const requireDashboardRoles = (...allowedRoles: Array<'admin' | 'staff' | 'member'>) => {
  return (req: AuthRequest, res: Response, next: NextFunction) => {
    authMiddleware(req, res, async () => {
      try {
        const userId = String(req.user?.id || '');
        const email = (req.user?.email || '').trim().toLowerCase();

        // Built-in primary admin_1
        if (userId === 'admin_1') {
          req.user = {
            ...req.user,
            id: 'admin_1',
            role: 'admin',
            email: email || 'admin@ordercenter.iq',
            name: req.user?.name || 'OrderCenter Admin'
          };
          if (!allowedRoles.includes('admin')) {
            return res.status(403).json({ message: 'You do not have permission to perform this action.' });
          }
          return next();
        }

        // First look up dedicated MemberAccount store (completely separate from website customers)
        let memberAcc: any = null;
        if (mongoose.connection.readyState === 1 && mongoose.Types.ObjectId.isValid(userId)) {
          memberAcc = await MemberAccount.findById(userId).select('-password').lean();
        }
        if (!memberAcc && userId) {
          memberAcc = memberStore.findAccountById(userId);
        }
        if (!memberAcc && email) {
          if (mongoose.connection.readyState === 1) {
            memberAcc = await MemberAccount.findOne({ email }).select('-password').lean();
          }
          if (!memberAcc) {
            memberAcc = memberStore.findAccountByEmail(email);
          }
        }

        if (memberAcc) {
          if (memberAcc.isActive === false) {
            return res.status(403).json({ message: 'Your account has been deactivated. Please contact an administrator.' });
          }
          const accRole = String(memberAcc.role || 'member').toLowerCase() as 'admin' | 'staff' | 'member';
          req.user = {
            ...req.user,
            id: String(memberAcc._id || userId),
            role: accRole,
            email: memberAcc.email,
            name: memberAcc.name,
            isMemberAccount: true
          };
          if (!allowedRoles.includes(accRole)) {
            return res.status(403).json({
              message: `Access denied. Required role: ${allowedRoles.join(' or ')}.`
            });
          }
          return next();
        }

        // Fallback for legacy admin accounts stored in User
        let liveUser: any = null;
        if (mongoose.connection.readyState === 1 && mongoose.Types.ObjectId.isValid(userId)) {
          liveUser = await User.findById(userId).select('-password').lean();
        }
        if (!liveUser && userId) {
          liveUser = memoryStore.findUserById(userId);
        }
        if (!liveUser && email) {
          if (mongoose.connection.readyState === 1) {
            liveUser = await User.findOne({ email }).select('-password').lean();
          }
          if (!liveUser) {
            liveUser = memoryStore.findUserByEmail(email);
          }
        }

        if (liveUser) {
          if (liveUser.isActive === false) {
            return res.status(403).json({ message: 'Your account has been deactivated. Please contact an administrator.' });
          }
          req.user = {
            ...req.user,
            id: String(liveUser._id || liveUser.id || userId),
            role: getEffectiveRole({ id: String(liveUser._id || userId), role: liveUser.role, email: liveUser.email }),
            email: liveUser.email,
            name: liveUser.name
          };
        }

        const effectiveRole = getEffectiveRole(req.user) as 'admin' | 'staff' | 'member';
        if (!allowedRoles.includes(effectiveRole)) {
          return res.status(403).json({
            message: `Access denied. Required role: ${allowedRoles.join(' or ')}.`
          });
        }
        next();
      } catch (err) {
        return res.status(500).json({ message: 'Authorization verification failed' });
      }
    });
  };
};
