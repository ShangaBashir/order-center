import { Router, Request, Response } from 'express';
import mongoose from 'mongoose';
import { memoryStore } from '../memoryStore';
import WebsiteContentModel from '../models/WebsiteContent';
import WebsiteContentHistoryModel from '../models/WebsiteContentHistory';
import { adminOnly, AuthRequest, requireAdminOrPermission } from '../middleware/auth';
import { isFeatureOn, sendFeatureDisabled, FLAGS } from '../utils/featureFlags';

const router = Router();

const CONTENT_KEY = 'main_website_content';
const HISTORY_LIMIT = 20;
const IS_PRODUCTION = process.env.NODE_ENV === 'production';

// When MongoDB is connected it is the only source of truth: the memory store resets to defaults
// on every container recreate, so it must never be read from or merged into while Mongo is up.
const mongoReady = () => mongoose.connection.readyState === 1;

const isPlainObject = (v: any) => v !== null && typeof v === 'object' && !Array.isArray(v);

// Deep-merge `patch` into `base`: nested objects are merged key by key, so keys that are not sent
// keep their saved value. Arrays and plain values in the patch replace the saved value.
const deepMerge = (base: any, patch: any): any => {
  if (!isPlainObject(base) || !isPlainObject(patch)) return patch;
  const out: any = { ...base };
  for (const key of Object.keys(patch)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
    const value = patch[key];
    if (value === undefined) continue;
    out[key] = isPlainObject(value) && isPlainObject(base[key]) ? deepMerge(base[key], value) : value;
  }
  return out;
};

// Keep a copy of the version that is about to be replaced, then trim to the newest HISTORY_LIMIT.
const saveHistory = async (data: any, action: string, adminEmail: string) => {
  await WebsiteContentHistoryModel.create({ contentKey: CONTENT_KEY, data, action, adminEmail });
  const old = await WebsiteContentHistoryModel.find({ contentKey: CONTENT_KEY })
    .sort({ createdAt: -1, _id: -1 })
    .skip(HISTORY_LIMIT)
    .select('_id')
    .lean();
  if (old.length) {
    await WebsiteContentHistoryModel.deleteMany({ _id: { $in: old.map((d: any) => d._id) } });
  }
};

// Writes `data` as the live content, keeping the current version in the history first.
const replaceContent = async (data: any, action: string, adminEmail: string) => {
  const current = await WebsiteContentModel.findOne({ contentKey: CONTENT_KEY }).lean();
  if (current && current.data) {
    await saveHistory(current.data, action, adminEmail);
  }
  const saved = await WebsiteContentModel.findOneAndUpdate(
    { contentKey: CONTENT_KEY },
    { data },
    { upsert: true, new: true }
  ).lean();
  return saved?.data;
};

const adminEmailOf = (req: Request) => ((req as AuthRequest).user?.email || '').toLowerCase();

// GET /api/website-content - Retrieve current website dynamic content
router.get('/', async (req: Request, res: Response) => {
  try {
    if (mongoReady()) {
      const doc = await WebsiteContentModel.findOne({ contentKey: CONTENT_KEY }).lean();
      if (doc && doc.data) {
        return res.json({ success: true, data: doc.data });
      }
      // Nothing saved yet: serve the factory defaults (no write happens here)
      return res.json({ success: true, data: memoryStore.getDefaultWebsiteContentCopy(), isDefault: true });
    }
    if (IS_PRODUCTION) {
      return res.status(503).json({ success: false, message: 'Database is not connected' });
    }
    // Local development without Mongo
    return res.json({ success: true, data: memoryStore.getWebsiteContent() });
  } catch (error: any) {
    console.error('Error fetching website content:', error);
    return res.status(500).json({ success: false, message: 'Failed to fetch website content' });
  }
});

// Defensively filter out any completely blank list items before saving
const stripBlankItems = (incomingData: any) => {
  if (incomingData.services?.servicesList?.items) {
    incomingData.services.servicesList.items = incomingData.services.servicesList.items.filter(
      (s: any) => (s.title?.en?.trim() || s.title?.ku?.trim() || s.title?.ar?.trim()) &&
                  (s.description?.en?.trim() || s.description?.ku?.trim() || s.description?.ar?.trim())
    );
  }
  if (incomingData.services?.whyChoose?.items) {
    incomingData.services.whyChoose.items = incomingData.services.whyChoose.items.filter(
      (s: any) => s.title?.en?.trim() || s.title?.ku?.trim() || s.title?.ar?.trim()
    );
  }
  if (incomingData.home?.howItWorks?.items) {
    incomingData.home.howItWorks.items = incomingData.home.howItWorks.items.filter(
      (s: any) => s.stepNumber?.trim() || s.title?.en?.trim() || s.title?.ku?.trim()
    );
  }
  if (incomingData.home?.globalWebsites?.items) {
    incomingData.home.globalWebsites.items = incomingData.home.globalWebsites.items.filter(
      (s: any) => s.name?.trim() && s.url?.trim()
    );
  }
  if (incomingData.home?.features?.items) {
    incomingData.home.features.items = incomingData.home.features.items.filter(
      (s: any) => s.title?.en?.trim() || s.title?.ku?.trim() || s.title?.ar?.trim()
    );
  }
  if (incomingData.about?.whatWeDo?.items) {
    incomingData.about.whatWeDo.items = incomingData.about.whatWeDo.items.filter(
      (s: any) => s.title?.en?.trim() || s.title?.ku?.trim() || s.title?.ar?.trim()
    );
  }
  if (incomingData.about?.values?.items) {
    incomingData.about.values.items = incomingData.about.values.items.filter(
      (s: any) => s.title?.en?.trim() || s.title?.ku?.trim() || s.title?.ar?.trim()
    );
  }
  if (incomingData.about?.process?.items) {
    incomingData.about.process.items = incomingData.about.process.items.filter(
      (s: any) => s.label?.en?.trim() || s.label?.ku?.trim() || s.label?.ar?.trim()
    );
  }
  if (incomingData.offers?.featuredDeals?.items) {
    incomingData.offers.featuredDeals.items = incomingData.offers.featuredDeals.items.filter(
      (s: any) => s.title?.en?.trim() || s.discount?.trim()
    );
  }
  if (incomingData.offers?.storeDeals?.items) {
    incomingData.offers.storeDeals.items = incomingData.offers.storeDeals.items.filter(
      (s: any) => s.storeName?.trim() && s.code?.trim()
    );
  }
  if (incomingData.contact?.officeLocations?.items) {
    incomingData.contact.officeLocations.items = incomingData.contact.officeLocations.items.filter(
      (s: any) => s.city?.en?.trim() || s.address?.en?.trim()
    );
  }
  if (incomingData.contact?.faq?.items) {
    incomingData.contact.faq.items = incomingData.contact.faq.items.filter(
      (s: any) => s.question?.en?.trim() || s.question?.ku?.trim() || s.question?.ar?.trim()
    );
  }
  if (incomingData.products?.items) {
    incomingData.products.items = incomingData.products.items.filter(
      (p: any) => (p.title?.en?.trim() || p.title?.ku?.trim() || p.title?.ar?.trim()) &&
                  Number(p.price) > 0
    );
  }
};

// PUT /api/website-content - Update website content (partial: keys not sent stay unchanged)
router.put('/', requireAdminOrPermission('website.edit'), async (req: Request, res: Response) => {
  try {
    const incomingData = req.body;
    if (!isPlainObject(incomingData) || Object.keys(incomingData).length === 0) {
      return res.status(400).json({ success: false, message: 'Invalid payload' });
    }
    stripBlankItems(incomingData);

    if (mongoReady()) {
      // Merge into what is really saved in Mongo, never into the memory store
      const current = await WebsiteContentModel.findOne({ contentKey: CONTENT_KEY }).lean();
      const base = current && current.data ? current.data : memoryStore.getDefaultWebsiteContentCopy();
      const merged = deepMerge(base, incomingData);
      const saved = await replaceContent(merged, 'save', adminEmailOf(req));
      return res.json({ success: true, message: 'Website content updated successfully', data: saved });
    }

    if (IS_PRODUCTION) {
      return res.status(503).json({ success: false, message: 'Database is not connected; nothing was saved' });
    }
    // Local development without Mongo
    const updated = memoryStore.updateWebsiteContent(deepMerge(memoryStore.getWebsiteContent(), incomingData));
    return res.json({ success: true, message: 'Website content updated successfully (local dev store)', data: updated });
  } catch (error: any) {
    console.error('Error updating website content:', error);
    return res.status(500).json({ success: false, message: 'Failed to update website content' });
  }
});

// POST /api/website-content/reset - Reset to factory defaults. Needs { confirm: 'RESET' }.
router.post('/reset', requireAdminOrPermission('website.edit'), async (req: Request, res: Response) => {
  if (req.body?.confirm !== 'RESET') {
    return res.status(400).json({
      success: false,
      code: 'CONFIRMATION_REQUIRED',
      message: "Reset needs confirmation: send { confirm: 'RESET' }. Nothing was changed."
    });
  }
  try {
    if (mongoReady()) {
      const saved = await replaceContent(memoryStore.getDefaultWebsiteContentCopy(), 'reset', adminEmailOf(req));
      return res.json({ success: true, message: 'Content reset to factory defaults', data: saved });
    }
    if (IS_PRODUCTION) {
      return res.status(503).json({ success: false, message: 'Database is not connected; nothing was reset' });
    }
    const defaults = memoryStore.resetWebsiteContent();
    return res.json({ success: true, message: 'Content reset to factory defaults (local dev store)', data: defaults });
  } catch (error: any) {
    console.error('Error resetting website content:', error);
    return res.status(500).json({ success: false, message: 'Failed to reset content' });
  }
});

// GET /api/website-content/history - The saved previous versions, newest first (no content body)
router.get('/history', requireAdminOrPermission('website.view', 'website.edit'), async (req: Request, res: Response) => {
  // Switch: Admin -> Settings -> Website sections -> websiteContentHistory
  if (!(await isFeatureOn(FLAGS.websiteContentHistory))) {
    return sendFeatureDisabled(res, FLAGS.websiteContentHistory);
  }
  if (!mongoReady()) {
    return res.status(503).json({ success: false, message: 'Version history needs the database' });
  }
  try {
    const items = await WebsiteContentHistoryModel.find({ contentKey: CONTENT_KEY })
      .sort({ createdAt: -1, _id: -1 })
      .limit(HISTORY_LIMIT)
      .select('_id createdAt action adminEmail')
      .lean();
    return res.json({ success: true, data: items });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: 'Failed to load version history' });
  }
});

// POST /api/website-content/restore/:id - Make an old version live again (current one is kept in history)
router.post('/restore/:id', requireAdminOrPermission('website.edit'), async (req: Request, res: Response) => {
  // Switch: Admin -> Settings -> Website sections -> websiteContentHistory
  if (!(await isFeatureOn(FLAGS.websiteContentHistory))) {
    return sendFeatureDisabled(res, FLAGS.websiteContentHistory);
  }
  if (!mongoReady()) {
    return res.status(503).json({ success: false, message: 'Restore needs the database' });
  }
  if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
    return res.status(400).json({ success: false, message: 'Invalid version id' });
  }
  try {
    const version = await WebsiteContentHistoryModel.findOne({ _id: req.params.id, contentKey: CONTENT_KEY }).lean();
    if (!version || !version.data) {
      return res.status(404).json({ success: false, message: 'Version not found' });
    }
    const saved = await replaceContent(version.data, 'restore', adminEmailOf(req));
    return res.json({ success: true, message: 'Version restored', data: saved });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: 'Failed to restore version' });
  }
});

export default router;
