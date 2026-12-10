import { Router, Request, Response } from 'express';
import { adminOnly, AuthRequest } from '../middleware/auth';
import { FEATURE_FLAG_DEFAULTS, getSettings, saveSettings, normalizeShippingMethods } from '../utils/featureFlags';

const router = Router();

// GET /api/settings/public - what every page needs: section switches, exchange rate, and shipping methods
router.get('/public', async (req: Request, res: Response) => {
  try {
    const s = await getSettings();
    res.set('Cache-Control', 'no-store');
    return res.json({
      featureFlags: s.featureFlags,
      exchangeRate: { usdToIqd: s.exchangeRate.usdToIqd, updatedAt: s.exchangeRate.updatedAt },
      shippingMethods: s.shippingMethods,
    });
  } catch (err) {
    return res.status(500).json({ message: 'Could not load site settings.' });
  }
});

// GET /api/settings/shipping-methods - admin list of shipping methods
router.get('/shipping-methods', adminOnly, async (req: AuthRequest, res: Response) => {
  try {
    const s = await getSettings(true);
    return res.json({ shippingMethods: s.shippingMethods });
  } catch (err) {
    return res.status(500).json({ message: 'Could not load shipping methods.' });
  }
});

// POST /api/settings/shipping-methods - admin adds a new shipping method
router.post('/shipping-methods', adminOnly, async (req: AuthRequest, res: Response) => {
  try {
    const rawName = typeof req.body?.name === 'string' ? req.body.name.trim().replace(/\s+/g, ' ') : '';
    if (!rawName) {
      return res.status(400).json({ message: 'Shipping method name is required.' });
    }
    if (rawName.length > 80) {
      return res.status(400).json({ message: 'Shipping method name must be 80 characters or fewer.' });
    }
    const current = (await getSettings(true)).shippingMethods;
    if (current.some(m => m.toLowerCase() === rawName.toLowerCase())) {
      return res.status(409).json({ message: `Shipping method "${rawName}" already exists.` });
    }
    if (current.length >= 100) {
      return res.status(400).json({ message: 'Maximum of 100 shipping methods reached.' });
    }
    const updated = await saveSettings({
      shippingMethods: [...current, rawName],
      updatedBy: req.user?.email || req.user?.id || '',
    });
    return res.status(201).json({
      message: `Shipping method "${rawName}" added.`,
      added: rawName,
      shippingMethods: updated.shippingMethods,
    });
  } catch (err: any) {
    console.error('Add shipping method failed:', err?.message || err);
    return res.status(500).json({ message: 'Could not add shipping method.' });
  }
});

// DELETE /api/settings/shipping-methods/:name - admin removes an existing shipping method
router.delete('/shipping-methods/:name', adminOnly, async (req: AuthRequest, res: Response) => {
  try {
    const target = decodeURIComponent(req.params.name || '').trim();
    if (!target) {
      return res.status(400).json({ message: 'Shipping method name is required.' });
    }
    const current = (await getSettings(true)).shippingMethods;
    const matchIndex = current.findIndex(m => m.toLowerCase() === target.toLowerCase());
    if (matchIndex === -1) {
      return res.status(404).json({ message: `Shipping method "${target}" was not found.` });
    }
    const removed = current[matchIndex];
    const nextList = current.filter((_, idx) => idx !== matchIndex);
    const updated = await saveSettings({
      shippingMethods: nextList,
      updatedBy: req.user?.email || req.user?.id || '',
    });
    return res.json({
      message: `Shipping method "${removed}" removed.`,
      removed,
      shippingMethods: updated.shippingMethods,
    });
  } catch (err: any) {
    console.error('Remove shipping method failed:', err?.message || err);
    return res.status(500).json({ message: 'Could not remove shipping method.' });
  }
});

// GET /api/settings - admin view (includes who changed the rate and whether anything was saved yet)
router.get('/', adminOnly, async (req: AuthRequest, res: Response) => {
  try {
    const s = await getSettings(true);
    return res.json({ ...s, defaults: FEATURE_FLAG_DEFAULTS });
  } catch (err) {
    return res.status(500).json({ message: 'Could not load settings.' });
  }
});

// PUT /api/settings - admin saves switches, exchange rate, and/or shipping methods. Only the fields sent change.
router.put('/', adminOnly, async (req: AuthRequest, res: Response) => {
  try {
    const body = req.body || {};
    const patch: {
      featureFlags?: Record<string, boolean>;
      usdToIqd?: number;
      shippingMethods?: string[];
      updatedBy?: string;
    } = {
      updatedBy: req.user?.email || req.user?.id || '',
    };

    if (body.featureFlags !== undefined) {
      if (typeof body.featureFlags !== 'object' || body.featureFlags === null || Array.isArray(body.featureFlags)) {
        return res.status(400).json({ message: 'featureFlags must be an object of on/off values.' });
      }
      const flags: Record<string, boolean> = {};
      for (const [name, on] of Object.entries(body.featureFlags)) {
        if (!(name in FEATURE_FLAG_DEFAULTS)) {
          return res.status(400).json({ message: `Unknown website section "${name}".` });
        }
        if (typeof on !== 'boolean') {
          return res.status(400).json({ message: `The switch "${name}" must be on or off.` });
        }
        flags[name] = on;
      }
      patch.featureFlags = flags;
    }

    const rawRate = body.exchangeRate?.usdToIqd ?? body.usdToIqd;
    if (rawRate !== undefined) {
      const rate = Number(rawRate);
      if (!Number.isFinite(rate) || rate < 1 || rate > 1000000) {
        return res.status(400).json({ message: 'Exchange rate must be a number between 1 and 1,000,000 IQD per USD.' });
      }
      patch.usdToIqd = rate;
    }

    if (body.shippingMethods !== undefined) {
      if (!Array.isArray(body.shippingMethods)) {
        return res.status(400).json({ message: 'shippingMethods must be an array of strings.' });
      }
      const normalized = normalizeShippingMethods(body.shippingMethods);
      if (normalized.length > 100) {
        return res.status(400).json({ message: 'Maximum of 100 shipping methods allowed.' });
      }
      patch.shippingMethods = normalized;
    }

    const s = await saveSettings(patch);
    return res.json({ message: 'Settings saved.', ...s, defaults: FEATURE_FLAG_DEFAULTS });
  } catch (err: any) {
    console.error('Settings save failed:', err?.message || err);
    return res.status(500).json({ message: 'Settings could not be saved. Please try again.' });
  }
});

export default router;
