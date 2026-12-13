import { Router, Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import User from '../models/User';
import MemberAccount from '../models/MemberAccount';
import Customer from '../models/Customer';
import { memoryStore } from '../memoryStore';
import { memberStore } from '../memberStore';
import { sendPasswordResetEmail } from '../utils/mailer';
import { RateLimiter, getClientIp, sendTooManyRequests } from '../middleware/rateLimit';
import crypto from 'crypto';
import { RESERVED_ADMIN_EMAILS, isMemberPortalToken } from '../middleware/auth';
import mongoose from 'mongoose';
// Last 10 digits (0770..., +964 770..., Arabic-Indic digits all compare equal), shared with the order routes
import { phoneKey } from '../utils/orderAccess';
import { createLinkRequest, linkApprovalEnabled } from './linkRequests';
import { isFeatureOn, sendFeatureDisabled, FLAGS, FEATURE_FLAG_DEFAULTS } from '../utils/featureFlags';
import { decryptCustomerPassword, encryptCustomerPassword } from '../utils/passwordVault';

// Keeps any matching Customer record's accountPassword in sync with the customer's own login password
async function syncPasswordToMatchingCustomers(opts: { email?: string; customerId?: string; plainPassword: string }) {
  const plain = String(opts.plainPassword || '').trim();
  if (!plain) return;
  const cleanEmail = String(opts.email || '').trim().toLowerCase();
  const cleanCid = String(opts.customerId || '').trim().toLowerCase();
  if (!cleanEmail && !cleanCid) return;

  try {
    if (mongoose.connection.readyState === 1) {
      const clauses: any[] = [];
      if (cleanCid) clauses.push({ customerId: new RegExp(`^${cleanCid.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') });
      if (cleanEmail) clauses.push({ email: new RegExp(`^${cleanEmail.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') });
      if (clauses.length > 0) {
        await Customer.updateMany({ $or: clauses }, { $set: { accountPassword: plain } });
      }
    }
    const allCusts = memoryStore.getAllCustomers();
    for (const c of allCusts) {
      const cEmail = String(c.email || '').trim().toLowerCase();
      const cCid = String(c.customerId || '').trim().toLowerCase();
      if ((cleanCid && cCid === cleanCid) || (cleanEmail && cEmail === cleanEmail)) {
        memoryStore.updateCustomer(c.customerId || c._id, { accountPassword: plain });
      }
    }
  } catch (err) {
    console.error('Failed to sync password to matching customer records:', err);
  }
}

const router = Router();
// Read at use time (index.ts refuses to start in production without a real JWT_SECRET)
const jwtSecret = () => process.env.JWT_SECRET || 'supersecretjwtkey';

// Admin login comes from ADMIN_EMAIL / ADMIN_PASSWORD. The old demo login (admin123) only
// works in local development when no ADMIN_PASSWORD is set.
const ADMIN_EMAIL = (process.env.ADMIN_EMAIL || 'admin@ordercenter.iq').trim().toLowerCase();
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';
const DEMO_ADMIN_ALLOWED = !ADMIN_PASSWORD && process.env.NODE_ENV !== 'production';

const isAdminCredentials = (email: string, password: string) => {
  if (ADMIN_PASSWORD) {
    return email === ADMIN_EMAIL && password === ADMIN_PASSWORD;
  }
  return DEMO_ADMIN_ALLOWED &&
    (email === 'admin@ordercenter.iq' || email === 'admin@gmail.com' || email === 'admin') &&
    (password === 'admin123' || password === 'admin');
};

// Failed logins: 10 per IP per 15 minutes, 30 per account per hour (attacks spread over many IPs).
// A successful login clears only the failures of that IP + email pair.
const loginFailuresByIp = new RateLimiter(10, 15 * 60 * 1000);
const loginFailuresByEmail = new RateLimiter(30, 60 * 60 * 1000);
const signupsByIp = new RateLimiter(10, 60 * 60 * 1000);
// Customer ID linking: 10 failed attempts per account and 20 per IP per hour
const linkFailuresByUser = new RateLimiter(10, 60 * 60 * 1000);
const linkFailuresByIp = new RateLimiter(20, 60 * 60 * 1000);
// Password reset: 5 code requests per email and 10 per IP per 15 minutes;
// 5 wrong codes per email and 20 per IP per 15 minutes (the code is voided after 5 wrong tries)
const resetRequestsByEmail = new RateLimiter(5, 15 * 60 * 1000);
const resetRequestsByIp = new RateLimiter(10, 15 * 60 * 1000);
const resetFailuresByEmail = new RateLimiter(5, 15 * 60 * 1000);
const resetFailuresByIp = new RateLimiter(20, 15 * 60 * 1000);
// Daily cap: at most 20 wrong codes per email per 24 hours (a new code never resets these counters)
const resetFailuresByEmailDaily = new RateLimiter(20, 24 * 60 * 60 * 1000);

// Profile changes by the customer: 5 phone changes per account per day (the phone is used as
// ownership proof for /link-customer and order claims), 30 profile saves per IP per hour.
const phoneChangesByUser = new RateLimiter(5, 24 * 60 * 60 * 1000);
const profileSavesByIp = new RateLimiter(30, 60 * 60 * 1000);


// Same rule as the admin customer form (routes/customers.ts): a full number of at least 10 digits.
// Sign-up phone numbers are not verified by SMS; this only rejects incomplete numbers.
const PHONE_FORMAT_MESSAGE = 'Phone number must be a full phone number (at least 10-11 digits, e.g. 0770 156 6233).';
const isValidPhone = (phone: unknown) => {
  if (typeof phone !== 'string') return false;
  if (/[^\d\s+\-().]/.test(phone)) return false;
  const digits = phone.replace(/\D/g, '');
  return digits.length >= 10 && digits.length <= 15;
};

// The linked customer record, as the customer may see it (the link was ownership-checked)
const customerSummary = (c: any) => c ? {
  customerId: c.customerId,
  name: c.name,
  phone: c.phone || '',
  address: c.address || ''
} : null;

const findLinkedCustomer = async (customerId?: string) => {
  const id = (customerId || '').trim();
  if (!id) return null;
  if (mongoose.connection.readyState === 1) {
    try {
      return await Customer.findOne({ customerId: id }).lean();
    } catch (e) {
      return null;
    }
  }
  return memoryStore.findCustomerById(id);
};

const recordLoginFailure = (ip: string, email: string) => {
  loginFailuresByIp.hit(ip, email);
  loginFailuresByEmail.hit(email, ip);
};

// 1. POST /api/auth/login - User, Member, Staff & Admin Login
router.post('/login', async (req: Request, res: Response) => {
  try {
    const { email, password, portal } = req.body;

    if (!email || !password) {
      return res.status(400).json({ code: 'MISSING_FIELDS', message: 'Please enter email and password' });
    }

    const cleanEmail = email.trim().toLowerCase();
    const ip = getClientIp(req);

    // Checked before the password, so a blocked attempt reveals nothing
    const retryAfterMs = Math.max(loginFailuresByIp.retryAfterMs(ip), loginFailuresByEmail.retryAfterMs(cleanEmail));
    if (retryAfterMs > 0) {
      return sendTooManyRequests(res, retryAfterMs, 'login');
    }

    // Built-in admin account
    if (isAdminCredentials(cleanEmail, password)) {
      loginFailuresByIp.clear(ip, cleanEmail);
      loginFailuresByEmail.clear(cleanEmail, ip);
      const token = jwt.sign(
        { id: 'admin_1', role: 'admin', email: ADMIN_EMAIL, name: 'OrderCenter Admin', portal: 'dashboard' },
        jwtSecret(),
        { expiresIn: '7d' }
      );
      return res.json({
        token,
        user: { id: 'admin_1', name: 'OrderCenter Admin', email: ADMIN_EMAIL, role: 'admin' }
      });
    }

    // Dashboard login: check dedicated MemberAccount store first (completely separate from website customers)
    if (portal === 'dashboard') {
      let memberAcc: any = null;
      try {
        if (mongoose.connection.readyState === 1) {
          memberAcc = await MemberAccount.findOne({ email: cleanEmail });
        }
      } catch (e) {}
      if (!memberAcc && mongoose.connection.readyState !== 1) {
        memberAcc = memberStore.findAccountByEmail(cleanEmail);
      }

      if (memberAcc) {
        // Owner switch: Admin -> Settings -> Website sections -> "Members portal"
        if (!(await isFeatureOn(FLAGS.membersPortal, FEATURE_FLAG_DEFAULTS.membersPortal))) {
          return sendFeatureDisabled(res, FLAGS.membersPortal);
        }
        if (memberAcc.isActive === false) {
          return res.status(403).json({ message: 'Your account has been deactivated. Please contact an administrator.' });
        }
        const isMatch = await bcrypt.compare(password, memberAcc.password);
        if (!isMatch) {
          recordLoginFailure(ip, cleanEmail);
          return res.status(400).json({ message: 'Invalid email or password.' });
        }

        loginFailuresByIp.clear(ip, cleanEmail);
        loginFailuresByEmail.clear(cleanEmail, ip);

        const accId = String(memberAcc._id || memberAcc.id);
        const token = jwt.sign(
          {
            id: accId,
            role: memberAcc.role,
            email: memberAcc.email,
            name: memberAcc.name,
            portal: 'dashboard'
          },
          jwtSecret(),
          { expiresIn: '7d' }
        );

        return res.json({
          token,
          user: {
            id: accId,
            name: memberAcc.name,
            email: memberAcc.email,
            phone: memberAcc.phone || '',
            role: memberAcc.role
          }
        });
      }
    }


    // Accounts live in MongoDB. The in-memory demo users are only used when MongoDB is NOT
    // connected (local development); with MongoDB up they are never checked.
    const dbConnected = mongoose.connection.readyState === 1;
    let user: any = null;
    if (dbConnected) {
      try {
        user = await User.findOne({ email: cleanEmail });
      } catch (e) {}
    } else {
      user = memoryStore.findUserByEmail(cleanEmail);
    }

    if (!user) {
      recordLoginFailure(ip, cleanEmail);
      return res.status(400).json({ code: 'INVALID_CREDENTIALS', message: 'Invalid email or password.' });
    }

    if (user.isActive === false) {
      return res.status(403).json({ message: 'Your account has been deactivated. Please contact an administrator.' });
    }

    let isMatch = await bcrypt.compare(password, user.password);
    let matchedPlain = password;
    if (!isMatch && typeof password === 'string' && password.trim() !== password) {
      isMatch = await bcrypt.compare(password.trim(), user.password);
      if (isMatch) matchedPlain = password.trim();
    }
    if (!isMatch) {
      recordLoginFailure(ip, cleanEmail);
      return res.status(400).json({ code: 'INVALID_CREDENTIALS', message: 'Invalid email or password.' });
    }

    // For customer/user accounts: preserve their own password in encrypted vault & sync to matching Customer
    // so WhatsApp account detail templates always show their real password.
    const userRoleLower = String(user.role || 'user').toLowerCase();
    if (!['admin', 'staff', 'member'].includes(userRoleLower) && !user.savedPasswordEnc) {
      const enc = encryptCustomerPassword(matchedPlain);
      if (enc) {
        if (dbConnected) {
          try {
            await User.findByIdAndUpdate(user._id, { $set: { savedPasswordEnc: enc } });
          } catch {}
        } else {
          memoryStore.updateUser(user._id || cleanEmail, { savedPasswordEnc: enc });
        }
      }
      await syncPasswordToMatchingCustomers({
        email: cleanEmail,
        customerId: user.customerId || '',
        plainPassword: matchedPlain,
      });
    }

    loginFailuresByIp.clear(ip, cleanEmail);
    loginFailuresByEmail.clear(cleanEmail, ip);

    const userId = user._id || user.id;
    const token = jwt.sign(
      {
        id: userId,
        role: user.role || 'user',
        email: user.email,
        name: user.name,
        isCustomer: !!user.isCustomer,
        customerId: user.customerId || ''
      },
      jwtSecret(),
      { expiresIn: '7d' }
    );

    return res.json({
      token,
      user: {
        id: userId,
        name: user.name,
        email: user.email,
        phone: user.phone || '',
        role: user.role || 'user',
        isCustomer: !!user.isCustomer,
        customerId: user.customerId || ''
      }
    });
  } catch (err: any) {
    console.error('Login error:', err);
    return res.status(500).json({ code: 'SERVER_ERROR', message: 'Server error during authentication' });
  }
});

// 2. POST /api/auth/register - Register User / Customer
router.post('/register', async (req: Request, res: Response) => {
  try {
    const { name, email, password, phone, isCustomer } = req.body;

    if (!name || !email || !password || !phone || !phone.trim()) {
      return res.status(400).json({ code: 'MISSING_FIELDS', message: 'Full name, email address, phone number, and password are all required.' });
    }

    if (password.length < 6) {
      return res.status(400).json({ code: 'PASSWORD_TOO_SHORT', message: 'Password must be at least 6 characters' });
    }

    if (typeof name !== 'string' || name.trim().length > 80 || /[<>]/.test(name)) {
      return res.status(400).json({ code: 'NAME_INVALID', message: 'Full name must be at most 80 characters and cannot contain < or >.' });
    }

    if (!isValidPhone(phone)) {
      return res.status(400).json({ code: 'PHONE_INVALID', message: PHONE_FORMAT_MESSAGE });
    }

    // 10 sign-up attempts per IP per hour
    const ip = getClientIp(req);
    const retryAfterMs = signupsByIp.retryAfterMs(ip);
    if (retryAfterMs > 0) {
      return sendTooManyRequests(res, retryAfterMs, 'sign-up');
    }
    signupsByIp.hit(ip);

    const cleanEmail = email.trim().toLowerCase();
    // A Customer ID is never accepted from the sign-up form: it would let anyone attach another
    // customer's orders. Customers connect their ID afterwards via /link-customer, which verifies it.
    const cleanCustomerId = '';

    // The admin email can never be registered from the public sign-up form
    if (cleanEmail === ADMIN_EMAIL || cleanEmail === 'admin@ordercenter.iq' || cleanEmail === 'admin@gmail.com' ||
        cleanEmail === 'admin' || RESERVED_ADMIN_EMAILS.includes(cleanEmail)) {
      return res.status(400).json({ code: 'EMAIL_TAKEN', message: 'An account with this email address already exists' });
    }

    // Accounts live in MongoDB. The in-memory demo users are only used when MongoDB is NOT
    // connected (local development); with MongoDB up they are never checked or written.
    const dbConnected = mongoose.connection.readyState === 1;
    let existingUser: any = null;
    if (dbConnected) {
      // A failed lookup must not be read as "no such account"
      existingUser = await User.findOne({ email: cleanEmail });
    } else {
      existingUser = memoryStore.findUserByEmail(cleanEmail);
    }

    if (existingUser) {
      return res.status(400).json({ code: 'EMAIL_TAKEN', message: 'An account with this email address already exists' });
    }

    // Hash password + store encrypted copy for customer welcome WhatsApp templates
    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash(password, salt);
    const savedPasswordEnc = encryptCustomerPassword(password);

    // Public sign-up never creates admin accounts
    const userRole = isCustomer ? 'customer' : 'user';

    let createdUser: any = null;

    if (dbConnected) {
      try {
        const newUser = new User({
          name,
          email: cleanEmail,
          password: hashedPassword,
          savedPasswordEnc,
          phone: phone || '',
          role: userRole,
          isCustomer: !!isCustomer,
          customerId: cleanCustomerId
        });
        createdUser = await newUser.save();
      } catch (dbErr: any) {
        // Never fall back to the in-memory store while MongoDB is up: that account would vanish on restart
        if (dbErr?.code === 11000) {
          return res.status(400).json({ code: 'EMAIL_TAKEN', message: 'An account with this email address already exists' });
        }
        throw dbErr;
      }
    } else {
      // Local development without MongoDB only
      createdUser = memoryStore.addUser({
        name,
        email: cleanEmail,
        password: hashedPassword,
        savedPasswordEnc,
        phone: phone || '',
        role: userRole as any,
        isCustomer: !!isCustomer,
        customerId: cleanCustomerId
      });
    }

    // If a Customer record with this email already exists, keep its WhatsApp password synced to the customer's own password
    await syncPasswordToMatchingCustomers({
      email: cleanEmail,
      customerId: cleanCustomerId,
      plainPassword: password,
    });

    const userId = createdUser._id || createdUser.id;
    const token = jwt.sign(
      {
        id: userId,
        role: userRole,
        email: cleanEmail,
        name,
        isCustomer: !!isCustomer,
        customerId: cleanCustomerId
      },
      jwtSecret(),
      { expiresIn: '7d' }
    );

    return res.status(201).json({
      message: 'Account created successfully',
      token,
      user: {
        id: userId,
        name,
        email: cleanEmail,
        phone: phone || '',
        role: userRole,
        isCustomer: !!isCustomer,
        customerId: cleanCustomerId
      }
    });
  } catch (err: any) {
    console.error('Registration error:', err);
    return res.status(500).json({ code: 'SERVER_ERROR', message: 'Server error creating account' });
  }
});

// 3. GET /api/auth/me - Current User Info
router.get('/me', async (req: Request, res: Response) => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ message: 'Authorization token required' });
    }

    const token = authHeader.split(' ')[1];
    // Only a token that fails verification signs the visitor out (401). A database problem below
    // answers 500, so a short database hiccup does not sign every customer out.
    let decoded: any;
    try {
      decoded = jwt.verify(token, jwtSecret());
    } catch (e) {
      return res.status(401).json({ message: 'Invalid or expired token' });
    }

    if (decoded.portal === 'dashboard' || String(decoded.id || '').startsWith('macc_')) {
      let memberAcc: any = null;
      try {
        if (mongoose.connection.readyState === 1 && mongoose.Types.ObjectId.isValid(decoded.id)) {
          memberAcc = await MemberAccount.findById(decoded.id).select('-password');
        }
      } catch (e) {}
      if (!memberAcc && mongoose.connection.readyState !== 1) {
        memberAcc = memberStore.findAccountById(String(decoded.id || ''));
      }
      if (memberAcc && memberAcc.isActive === false) {
        return res.status(401).json({ message: 'Your account has been deactivated.' });
      }
      if (memberAcc) {
        return res.json({
          user: {
            id: String(memberAcc._id || memberAcc.id),
            name: memberAcc.name,
            email: memberAcc.email,
            phone: memberAcc.phone || '',
            role: memberAcc.role
          }
        });
      }
    }

    let user: any = null;
    try {
      user = await User.findById(decoded.id).select('-password');
    } catch (e: any) {
      // A token id that is not a database id (CastError) is fine; a real database error is not
      if (e?.name !== 'CastError' && mongoose.connection.readyState === 1) throw e;
    }

    if (!user) {
      user = memoryStore.findUserByEmail(decoded.email);
    }

    if (!user && decoded.role === 'admin' && decoded.id === 'admin_1') {
      // The admin login (ADMIN_EMAIL) has no database account
      return res.json({ user: { id: decoded.id, name: decoded.name, email: decoded.email, role: 'admin' } });
    }
    if (!user) {
      // The account no longer exists: the token's own customerId must not be trusted
      return res.status(401).json({ message: 'Account not found. Please sign in again.' });
    }

    // The customer record the account is linked to (address and the phone Order Center has on file)
    const linked = user.customerId ? await findLinkedCustomer(user.customerId) : null;

    return res.json({
      user: {
        id: user._id || user.id,
        name: user.name,
        email: user.email,
        phone: user.phone || '',
        role: user.role,
        isCustomer: user.isCustomer,
        customerId: user.customerId
      },
      customer: customerSummary(linked)
    });
  } catch (err: any) {
    console.error('GET /auth/me failed:', err?.message || err);
    return res.status(500).json({ message: 'Could not load the account right now. Please try again.' });
  }
});

// PUT /api/auth/profile - The signed-in user changes their own name and/or phone number.
// Only these two fields of the account are written. The account phone is used as ownership proof
// for /link-customer and order claims, so phone changes are limited to 5 per account per day.
router.put('/profile', async (req: Request, res: Response) => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ message: 'Authorization token required' });
    }
    let decoded: any;
    try {
      decoded = jwt.verify(authHeader.split(' ')[1], jwtSecret());
    } catch (e) {
      return res.status(401).json({ message: 'Invalid or expired token' });
    }

    // Members-portal accounts (staff, members) have no website customer profile
    if (isMemberPortalToken(decoded)) {
      return res.status(403).json({ message: 'This action is only for website customer accounts.' });
    }

    // Switch: Admin -> Settings -> Website sections -> customerProfileEdit
    if (!(await isFeatureOn('customerProfileEdit'))) {
      return sendFeatureDisabled(res, 'customerProfileEdit');
    }

    // The built-in admin login comes from server settings, it has no stored profile
    if (decoded.id === 'admin_1') {
      return res.status(400).json({ message: 'The admin account is managed in the server settings.' });
    }

    const ip = getClientIp(req);
    const ipRetry = profileSavesByIp.retryAfterMs(ip);
    if (ipRetry > 0) {
      return sendTooManyRequests(res, ipRetry, 'profile update');
    }

    const { name, phone } = req.body || {};
    const update: { name?: string; phone?: string } = {};

    if (name !== undefined) {
      if (typeof name !== 'string' || !name.trim()) {
        return res.status(400).json({ message: 'Please enter your full name.' });
      }
      // Same rule as sign-up: at most 80 characters, no < or > (the name goes into emails)
      if (name.trim().length > 80 || /[<>]/.test(name)) {
        return res.status(400).json({ message: 'Full name must be at most 80 characters and cannot contain < or >.' });
      }
      update.name = name.trim().replace(/\s+/g, ' ');
    }

    if (phone !== undefined) {
      if (!isValidPhone(phone)) {
        return res.status(400).json({ message: PHONE_FORMAT_MESSAGE });
      }
      update.phone = String(phone).trim();
    }

    if (!update.name && !update.phone) {
      return res.status(400).json({ message: 'Nothing to update.' });
    }

    // The account as stored on the server
    const dbConnected = mongoose.connection.readyState === 1;
    let account: any = null;
    if (dbConnected && mongoose.Types.ObjectId.isValid(String(decoded.id))) {
      account = await User.findById(decoded.id).lean();
    }
    const email = String(decoded.email || '').trim().toLowerCase();
    const memAccount = email ? memoryStore.findUserByEmail(email) : null;
    if (!account && !dbConnected) account = memAccount;
    if (!account) {
      return res.status(404).json({ message: 'Account not found. Please sign in again.' });
    }

    // Only a real change of the number counts toward the daily limit
    const phoneChanged = update.phone !== undefined && phoneKey(update.phone) !== phoneKey(account.phone);
    if (update.phone !== undefined && !phoneChanged) {
      if (update.phone === (account.phone || '')) delete update.phone;
    }
    if (phoneChanged) {
      const retry = phoneChangesByUser.retryAfterMs(String(decoded.id));
      if (retry > 0) {
        const hours = Math.ceil(retry / (60 * 60 * 1000));
        res.set('Retry-After', String(Math.ceil(retry / 1000)));
        return res.status(429).json({
          message: `You have changed your phone number too many times today. Please try again in ${hours} hour${hours === 1 ? '' : 's'}, or contact Order Center.`
        });
      }
    }
    profileSavesByIp.hit(ip);

    let saved: any = account;
    if (Object.keys(update).length > 0) {
      if (dbConnected && mongoose.Types.ObjectId.isValid(String(decoded.id))) {
        saved = await User.findByIdAndUpdate(decoded.id, { $set: update }, { new: true }).select('-password').lean();
        if (!saved) {
          return res.status(404).json({ message: 'Account not found. Please sign in again.' });
        }
      }
      // Keep the in-memory copy in step, as the other routes do
      const memSaved = memAccount ? memoryStore.updateUser(memAccount.email, update) : null;
      if (!dbConnected) saved = memSaved || saved;
      if (phoneChanged) phoneChangesByUser.hit(String(decoded.id));
    }

    const finalUser = {
      id: saved._id || saved.id || decoded.id,
      name: saved.name,
      email: saved.email,
      phone: saved.phone || '',
      role: saved.role || decoded.role || 'user',
      isCustomer: !!saved.isCustomer,
      customerId: saved.customerId || ''
    };

    // The token carries the name, so a fresh one is issued
    const token = jwt.sign(
      {
        id: finalUser.id,
        role: finalUser.role,
        email: finalUser.email,
        name: finalUser.name,
        isCustomer: finalUser.isCustomer,
        customerId: finalUser.customerId
      },
      jwtSecret(),
      { expiresIn: '7d' }
    );

    const linked = finalUser.customerId ? await findLinkedCustomer(finalUser.customerId) : null;

    return res.json({
      message: 'Your details have been saved.',
      token,
      user: finalUser,
      customer: customerSummary(linked)
    });
  } catch (err: any) {
    console.error('Profile update error:', err);
    return res.status(500).json({ message: 'Server error saving your details. Please try again.' });
  }
});

// 4. POST /api/auth/link-customer - Link Customer ID to user account
router.post('/link-customer', async (req: Request, res: Response) => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ message: 'Authorization token required' });
    }

    const token = authHeader.split(' ')[1];
    let decoded: any;
    try {
      decoded = jwt.verify(token, jwtSecret());
    } catch (e) {
      return res.status(401).json({ message: 'Invalid or expired token' });
    }

    // Members-portal accounts (staff, members) have no website customer profile
    if (isMemberPortalToken(decoded)) {
      return res.status(403).json({ message: 'This action is only for website customer accounts.' });
    }

    const { customerId } = req.body;
    if (!customerId || !customerId.trim()) {
      return res.status(400).json({ message: 'Customer ID is required' });
    }

    const cleanCustomerId = String(customerId).trim().toUpperCase();
    const ip = getClientIp(req);
    const userKey = String(decoded.id || decoded.email || '');

    const retryAfterMs = Math.max(linkFailuresByUser.retryAfterMs(userKey), linkFailuresByIp.retryAfterMs(ip));
    if (retryAfterMs > 0) {
      return sendTooManyRequests(res, retryAfterMs, 'Customer ID');
    }

    // Unknown IDs and IDs that do not belong to this account get the same answer,
    // so this cannot be used to find out which Customer IDs exist.
    const notLinked = () => {
      linkFailuresByUser.hit(userKey);
      linkFailuresByIp.hit(ip);
      return res.status(404).json({
        message: 'This Customer ID could not be connected to your account. Please check the ID, and make sure your account uses the same phone number or email address that Order Center has on file for you.'
      });
    };

    // Switch featureFlags.customerLinkApproval (default ON): the link becomes a request that an
    // admin approves on the Link requests page. Admin accounts still link directly.
    if (decoded.role !== 'admin' && await linkApprovalEnabled()) {
      if (cleanCustomerId.length > 64 || !/^[A-Z0-9-]+$/.test(cleanCustomerId)) {
        return res.status(400).json({ code: 'LINK_ID_INVALID', message: 'Please check the Customer ID. It has letters, digits and a dash, e.g. MHMM-7K3QX9.' });
      }
      return await createLinkRequest(req, res, decoded, cleanCustomerId);
    }

    if (cleanCustomerId.length > 64 || !/^[A-Z0-9-]+$/.test(cleanCustomerId)) {
      return notLinked();
    }

    // Verify Customer exists in MongoDB or memoryStore (exact match; the ID is validated above)
    let customer: any = null;
    try {
      customer = await Customer.findOne({
        customerId: { $regex: new RegExp(`^${cleanCustomerId}$`, 'i') }
      }).lean();
    } catch (e) {}

    if (!customer && mongoose.connection.readyState !== 1) {
      customer = memoryStore.findCustomerById(cleanCustomerId);
    }

    if (!customer) {
      return notLinked();
    }

    // Proof of ownership: the Customer ID alone is not enough (IDs are short and guessable, and
    // linking reveals the customer's phone, address and orders). The account's stored phone
    // (last 10 digits) or email must match the customer record Order Center created.
    let account: any = null;
    try {
      if (mongoose.Types.ObjectId.isValid(String(decoded.id))) {
        account = await User.findById(decoded.id).lean();
      }
    } catch (e) {}
    if (!account && decoded.email) {
      account = memoryStore.findUserByEmail(String(decoded.email).trim().toLowerCase());
    }
    if (!account) {
      return notLinked();
    }

    const accountPhone = phoneKey(account.phone);
    const accountEmail = (account.email || '').trim().toLowerCase();
    const customerPhones = [customer.phone, customer.secondaryPhone].map(phoneKey).filter(p => p.length >= 7);
    const customerEmail = (customer.email || '').trim().toLowerCase();
    const ownsCustomer =
      (accountPhone.length >= 7 && customerPhones.includes(accountPhone)) ||
      (!!accountEmail && !!customerEmail && accountEmail === customerEmail);

    if (decoded.role !== 'admin' && !ownsCustomer) {
      return notLinked();
    }
    linkFailuresByUser.clear(userKey);

    // Find and update the user in DB / memoryStore
    let updatedUser: any = null;
    try {
      updatedUser = await User.findByIdAndUpdate(
        decoded.id,
        {
          isCustomer: true,
          customerId: customer.customerId,
          role: decoded.role === 'admin' ? 'admin' : 'customer',
          // Only fill in a missing phone; never replace the account's own number (it proves claimed orders)
          ...(customer.phone && !account.phone ? { phone: customer.phone } : {})
        },
        { new: true }
      ).select('-password');
    } catch (e: any) {
      // With MongoDB connected a failed save is a failure, never a "linked!" that did not stick
      if (mongoose.connection.readyState === 1 && !(decoded.role === 'admin' && e?.name === 'CastError')) {
        console.error('Link customer: account update failed:', e?.message || e);
        return res.status(500).json({ message: 'The Customer ID could not be connected. Please try again.' });
      }
    }
    if (!updatedUser && mongoose.connection.readyState === 1 && decoded.role !== 'admin') {
      return res.status(500).json({ message: 'The Customer ID could not be connected. Please try again.' });
    }

    const memUser = memoryStore.updateUser(decoded.id || decoded.email, {
      isCustomer: true,
      customerId: customer.customerId,
      role: decoded.role === 'admin' ? 'admin' : 'customer',
      ...(customer.phone && !account.phone ? { phone: customer.phone } : {})
    });

    if (!updatedUser) updatedUser = memUser;

    // Sync the account's own password (if saved) onto the newly linked Customer record
    const linkedOwnPassword = decryptCustomerPassword(updatedUser?.savedPasswordEnc || account?.savedPasswordEnc);
    if (linkedOwnPassword && decoded.role !== 'admin') {
      await syncPasswordToMatchingCustomers({
        email: updatedUser?.email || decoded.email,
        customerId: customer.customerId,
        plainPassword: linkedOwnPassword,
      });
    }

    const finalUserId = updatedUser?._id || updatedUser?.id || decoded.id;
    const finalName = updatedUser?.name || decoded.name;
    const finalEmail = updatedUser?.email || decoded.email;
    const finalPhone = updatedUser?.phone || account.phone || customer.phone || '';
    const finalRole = decoded.role === 'admin' ? 'admin' : 'customer';

    // Issue updated token
    const newToken = jwt.sign(
      {
        id: finalUserId,
        name: finalName,
        email: finalEmail,
        role: finalRole,
        isCustomer: true,
        customerId: customer.customerId
      },
      jwtSecret(),
      { expiresIn: '7d' }
    );

    return res.json({
      message: 'Customer ID successfully linked!',
      token: newToken,
      user: {
        id: finalUserId,
        name: finalName,
        email: finalEmail,
        phone: finalPhone,
        role: finalRole,
        isCustomer: true,
        customerId: customer.customerId
      },
      customer: {
        id: customer._id || customer.customerId,
        customerId: customer.customerId,
        name: customer.name,
        phone: customer.phone,
        secondaryPhone: customer.secondaryPhone,
        email: customer.email,
        address: customer.address
      }
    });
  } catch (err: any) {
    console.error('Link customer error:', err);
    return res.status(500).json({ message: 'Server error linking customer.' });
  }
});

// 5. POST /api/auth/unlink-customer - Unlink Customer ID
router.post('/unlink-customer', async (req: Request, res: Response) => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ message: 'Authorization token required' });
    }

    const token = authHeader.split(' ')[1];
    let decoded: any;
    try {
      decoded = jwt.verify(token, jwtSecret());
    } catch (e) {
      return res.status(401).json({ message: 'Invalid or expired token' });
    }

    // Members-portal accounts (staff, members) have no website customer profile
    if (isMemberPortalToken(decoded)) {
      return res.status(403).json({ message: 'This action is only for website customer accounts.' });
    }

    let unlinked: any = null;
    try {
      unlinked = await User.findByIdAndUpdate(decoded.id, {
        isCustomer: false,
        customerId: '',
        role: decoded.role === 'admin' ? 'admin' : 'user'
      });
    } catch (e: any) {
      if (mongoose.connection.readyState === 1 && !(decoded.role === 'admin' && e?.name === 'CastError')) {
        console.error('Unlink customer: account update failed:', e?.message || e);
        return res.status(500).json({ message: 'The Customer ID could not be disconnected. Please try again.' });
      }
    }
    if (!unlinked && mongoose.connection.readyState === 1 && decoded.role !== 'admin') {
      return res.status(500).json({ message: 'The Customer ID could not be disconnected. Please try again.' });
    }

    memoryStore.updateUser(decoded.id || decoded.email, {
      isCustomer: false,
      customerId: '',
      role: decoded.role === 'admin' ? 'admin' : 'user'
    });

    const finalRole = decoded.role === 'admin' ? 'admin' : 'user';
    const newToken = jwt.sign(
      {
        id: decoded.id,
        name: decoded.name,
        email: decoded.email,
        role: finalRole,
        isCustomer: false,
        customerId: ''
      },
      jwtSecret(),
      { expiresIn: '7d' }
    );

    return res.json({
      message: 'Customer ID disconnected',
      token: newToken,
      user: {
        id: decoded.id,
        name: decoded.name,
        email: decoded.email,
        role: finalRole,
        isCustomer: false,
        customerId: ''
      }
    });
  } catch (err: any) {
    return res.status(500).json({ message: 'Failed to unlink customer ID' });
  }
});

// 6. POST /api/auth/forgot-password - Send 6-digit verification code to email
router.post('/forgot-password', async (req: Request, res: Response) => {
  try {
    const { email } = req.body;
    if (!email || !email.trim()) {
      return res.status(400).json({ code: 'MISSING_FIELDS', message: 'Please enter your email address' });
    }

    const cleanEmail = String(email).trim().toLowerCase();
    const ip = getClientIp(req);

    const retryAfterMs = Math.max(resetRequestsByEmail.retryAfterMs(cleanEmail), resetRequestsByIp.retryAfterMs(ip));
    if (retryAfterMs > 0) {
      return sendTooManyRequests(res, retryAfterMs, 'password reset');
    }
    resetRequestsByEmail.hit(cleanEmail);
    resetRequestsByIp.hit(ip);

    // Same answer whether or not the account exists, so this cannot be used to find registered emails
    const genericResponse = () => res.json({
      message: 'If an account exists for this email address, a 6-digit verification code has been sent to it.',
      email: cleanEmail,
      expiresInSeconds: 600
    });

    // Check if account exists
    let user: any = null;
    try {
      user = await User.findOne({ email: cleanEmail });
    } catch (e) {}

    if (!user && mongoose.connection.readyState !== 1) {
      user = memoryStore.findUserByEmail(cleanEmail);
    }

    // The built-in admin login comes from server settings and cannot be reset by email
    if (!user) {
      return genericResponse();
    }

    // A new code never clears earlier wrong guesses, so requesting codes cannot reset the guess limits

    // Generate 6-digit verification code (valid for 10 minutes) with a cryptographically secure RNG
    const verificationCode = crypto.randomInt(100000, 1000000).toString();
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000 + 5 * 1000); // 10 minutes + 5s network grace

    // Save code to MongoDB if connected
    try {
      await User.findOneAndUpdate(
        { email: cleanEmail },
        {
          resetPasswordCode: verificationCode,
          resetPasswordExpires: expiresAt
        }
      );
    } catch (e) {}

    // Save code to memoryStore
    memoryStore.updateUser(cleanEmail, {
      resetPasswordCode: verificationCode,
      resetPasswordExpires: expiresAt.toISOString()
    });

    // Send email from website email (Wazhamyassin98@gmail.com)
    const sent = await sendPasswordResetEmail(cleanEmail, user.name || 'Customer', verificationCode);
    if (!sent.success) {
      // The code could not be delivered: void it and say so instead of claiming it was sent
      try {
        await User.findOneAndUpdate({ email: cleanEmail }, { resetPasswordCode: '', resetPasswordExpires: null });
      } catch (e) {}
      memoryStore.updateUser(cleanEmail, { resetPasswordCode: '', resetPasswordExpires: undefined });
      return res.status(503).json({
        code: 'EMAIL_UNAVAILABLE',
        message: 'Password reset by email is not available right now. Please contact Order Center on WhatsApp.'
      });
    }

    return genericResponse();
  } catch (err: any) {
    console.error('Forgot password error:', err);
    return res.status(500).json({ message: 'Failed to process password reset request.' });
  }
});

// 7. POST /api/auth/reset-password - Verify code and set new password
router.post('/reset-password', async (req: Request, res: Response) => {
  try {
    const { email, code, newPassword } = req.body;

    if (!email || !email.trim() || !code || !code.trim() || !newPassword) {
      return res.status(400).json({ code: 'MISSING_FIELDS', message: 'Email, verification code, and new password are required' });
    }

    if (newPassword.length < 6) {
      return res.status(400).json({ code: 'PASSWORD_TOO_SHORT', message: 'New password must be at least 6 characters long' });
    }

    const cleanEmail = String(email).trim().toLowerCase();
    const cleanCode = String(code).trim();
    const ip = getClientIp(req);

    const retryAfterMs = Math.max(
      resetFailuresByEmail.retryAfterMs(cleanEmail),
      resetFailuresByEmailDaily.retryAfterMs(cleanEmail),
      resetFailuresByIp.retryAfterMs(ip)
    );
    if (retryAfterMs > 0) {
      return sendTooManyRequests(res, retryAfterMs, 'verification code');
    }

    const invalidCode = async () => {
      resetFailuresByEmail.hit(cleanEmail);
      resetFailuresByEmailDaily.hit(cleanEmail);
      resetFailuresByIp.hit(ip);
      // After 5 wrong codes (or 20 in a day) the current code is voided; the user must request a new one
      if (resetFailuresByEmail.retryAfterMs(cleanEmail) > 0 || resetFailuresByEmailDaily.retryAfterMs(cleanEmail) > 0) {
        try {
          await User.findOneAndUpdate({ email: cleanEmail }, { resetPasswordCode: '', resetPasswordExpires: null });
        } catch (e) {}
        memoryStore.updateUser(cleanEmail, { resetPasswordCode: '', resetPasswordExpires: undefined });
      }
      return res.status(400).json({ code: 'INVALID_CODE', message: 'Invalid verification code. Please check your email and try again.' });
    };

    // Find user
    let user: any = null;
    try {
      user = await User.findOne({ email: cleanEmail });
    } catch (e) {}

    // In-memory demo users only when MongoDB is not connected
    if (!user && mongoose.connection.readyState !== 1) {
      user = memoryStore.findUserByEmail(cleanEmail);
    }

    if (!user) {
      return invalidCode();
    }

    // Check code and expiration
    const savedCode = user.resetPasswordCode;
    const expiresTime = user.resetPasswordExpires ? new Date(user.resetPasswordExpires).getTime() : 0;

    if (!savedCode || savedCode.length !== cleanCode.length ||
        !crypto.timingSafeEqual(Buffer.from(savedCode), Buffer.from(cleanCode))) {
      return invalidCode();
    }

    if (Date.now() > expiresTime) {
      return res.status(400).json({ code: 'CODE_EXPIRED', message: 'Verification code has expired. Please request a new one.' });
    }

    // Hash new password + update encrypted vault copy
    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash(newPassword, salt);
    const savedPasswordEnc = encryptCustomerPassword(newPassword);

    // Update in MongoDB
    try {
      await User.findOneAndUpdate(
        { email: cleanEmail },
        {
          password: hashedPassword,
          savedPasswordEnc,
          resetPasswordCode: '',
          resetPasswordExpires: null
        }
      );
    } catch (e) {}

    // Update in memoryStore
    memoryStore.updateUser(cleanEmail, {
      password: hashedPassword,
      savedPasswordEnc,
      resetPasswordCode: '',
      resetPasswordExpires: undefined
    });

    await syncPasswordToMatchingCustomers({
      email: cleanEmail,
      customerId: user.customerId || '',
      plainPassword: newPassword,
    });

    return res.json({
      code: 'PASSWORD_RESET',
      message: 'Your password has been successfully reset! You can now sign in with your new password.'
    });
  } catch (err: any) {
    console.error('Reset password error:', err);
    return res.status(500).json({ message: 'Failed to reset password.' });
  }
});

export default router;
