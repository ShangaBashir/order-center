import mongoose from 'mongoose';
import { Response } from 'express';
import Settings from '../models/Settings';

// Every switchable website section, with its default. The owner turns them on and off in
// Admin -> Settings -> Website sections (stored in the `settings` collection, key 'main').
// A flag that was never saved uses this default.
export const FEATURE_FLAG_DEFAULTS: Record<string, boolean> = {
  customerLinkApproval: true,   // Admin approval of Customer ID links
  addOrderByOrderId: true,      // "Add order by Order ID" form in My Account (POST /api/orders/claim)
  customerProfileEdit: true,    // Edit name/phone in My Account (PUT /api/auth/profile)
  websiteContentHistory: true,  // Version history tab in the website CMS
  orderProgressStepper: true,   // Customer order progress stepper (off: status badge only)
  newLandingPage: false,        // New 3D landing page at /new (OFF until the owner switches it on; admins can preview)
  newLandingPhoneDesign: true,  // /new on phones: services carousel, journey panels, step cards, bottom-sheet menu (off: the older phone layout)
  newLandingActionBar: true,    // /new on phones: sticky "Start an order / Track" bar at the bottom (off: no bar)
  membersPortal: true,          // Members portal (Admin -> Members: staff/member accounts, member orders, rewards, chat). Off: /api/members*, /api/member-orders*, /api/member-chat* answer 403 FEATURE_DISABLED, portal accounts cannot sign in
  membersChat: true,            // Chat inside the Members portal (off: /api/member-chat/* answer 403 FEATURE_DISABLED, the Chat tab is hidden)
  adminDataExport: true,        // Admin -> Data & backup: "Download all data" ZIP (off: menu item hidden, /api/admin/export/* answer 403 FEATURE_DISABLED)
};

export const DEFAULT_USD_TO_IQD = 1500;

export interface SiteSettings {
  featureFlags: Record<string, boolean>;
  exchangeRate: { usdToIqd: number; updatedAt: Date | null; updatedBy: string };
  saved: boolean; // false while no admin has saved settings yet (defaults apply)
}

const CACHE_MS = 5000;
let cache: { value: SiteSettings; at: number } | null = null;

// Local development without MongoDB only: kept in server memory (never written to disk)
let memorySettings: { featureFlags: Record<string, boolean>; exchangeRate?: any } | null = null;

const mongoReady = () => mongoose.connection.readyState === 1;

const build = (doc: any): SiteSettings => {
  const saved: Record<string, any> = (doc && doc.featureFlags) || {};
  const featureFlags: Record<string, boolean> = {};
  for (const [name, def] of Object.entries(FEATURE_FLAG_DEFAULTS)) {
    featureFlags[name] = typeof saved[name] === 'boolean' ? saved[name] : def;
  }
  const rate = Number(doc?.exchangeRate?.usdToIqd);
  return {
    featureFlags,
    exchangeRate: {
      usdToIqd: rate > 0 ? rate : DEFAULT_USD_TO_IQD,
      updatedAt: doc?.exchangeRate?.updatedAt || null,
      updatedBy: doc?.exchangeRate?.updatedBy || '',
    },
    saved: !!doc,
  };
};

export async function getSettings(fresh = false): Promise<SiteSettings> {
  if (!fresh && cache && Date.now() - cache.at < CACHE_MS) return cache.value;
  let doc: any = null;
  if (mongoReady()) {
    doc = await Settings.findOne({ key: 'main' }).lean();
  } else {
    doc = memorySettings;
  }
  const value = build(doc);
  cache = { value, at: Date.now() };
  return value;
}

export function clearSettingsCache() {
  cache = null;
}

// Saves only the fields given. Creates the settings document the first time an admin saves.
export async function saveSettings(patch: {
  featureFlags?: Record<string, boolean>;
  usdToIqd?: number;
  updatedBy?: string;
}): Promise<SiteSettings> {
  const $set: Record<string, any> = {};
  if (patch.featureFlags) {
    for (const [name, on] of Object.entries(patch.featureFlags)) {
      $set[`featureFlags.${name}`] = on;
    }
  }
  if (patch.usdToIqd !== undefined) {
    $set['exchangeRate.usdToIqd'] = patch.usdToIqd;
    $set['exchangeRate.updatedAt'] = new Date();
    $set['exchangeRate.updatedBy'] = patch.updatedBy || '';
  }
  if (Object.keys($set).length > 0) {
    if (mongoReady()) {
      await Settings.updateOne(
        { key: 'main' },
        { $set, $setOnInsert: { key: 'main' } },
        { upsert: true, runValidators: true }
      );
    } else {
      const cur = memorySettings || { featureFlags: {} };
      memorySettings = {
        featureFlags: { ...cur.featureFlags, ...(patch.featureFlags || {}) },
        exchangeRate: patch.usdToIqd !== undefined
          ? { usdToIqd: patch.usdToIqd, updatedAt: new Date(), updatedBy: patch.updatedBy || '' }
          : cur.exchangeRate,
      };
    }
  }
  clearSettingsCache();
  return getSettings(true);
}

// True when the named feature is switched on. Unknown or unsaved flags use `defaultValue`
// (or the registered default). If the settings cannot be read, the default applies.
export async function isFeatureOn(name: string, defaultValue = true): Promise<boolean> {
  try {
    const s = await getSettings();
    if (name in s.featureFlags) return s.featureFlags[name];
    return defaultValue;
  } catch (e) {
    return name in FEATURE_FLAG_DEFAULTS ? FEATURE_FLAG_DEFAULTS[name] : defaultValue;
  }
}

// Standard refusal for a switched-off customer feature
export function sendFeatureDisabled(res: Response, name: string) {
  return res.status(403).json({
    code: 'FEATURE_DISABLED',
    feature: name,
    message: 'This feature is not available right now.',
  });
}

// Flag names used by the server (one list, so a typo cannot create a switch nobody can turn off)
export const FLAGS = {
  // Linking a Customer ID to an account needs admin approval (Admin -> Link requests).
  // OFF: linking works as before (the account's phone or email must match the customer record).
  customerLinkApproval: 'customerLinkApproval',
  addOrderByOrderId: 'addOrderByOrderId',
  customerProfileEdit: 'customerProfileEdit',
  websiteContentHistory: 'websiteContentHistory',
  orderProgressStepper: 'orderProgressStepper',
  newLandingPage: 'newLandingPage',
  membersPortal: 'membersPortal',
  membersChat: 'membersChat',
  adminDataExport: 'adminDataExport'
} as const;
