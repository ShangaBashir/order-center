import { Router, Request, Response } from 'express';
import { adminOnly, AuthRequest } from '../middleware/auth';
import { FEATURE_FLAG_DEFAULTS, getSettings, saveSettings } from '../utils/featureFlags';

const router = Router();

// GET /api/settings/public - what every page needs: section switches and the exchange rate
router.get('/public', async (req: Request, res: Response) => {
  try {
    const s = await getSettings();
    res.set('Cache-Control', 'no-store');
    return res.json({ featureFlags: s.featureFlags, exchangeRate: { usdToIqd: s.exchangeRate.usdToIqd, updatedAt: s.exchangeRate.updatedAt } });
  } catch (err) {
    return res.status(500).json({ message: 'Could not load site settings.' });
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

// PUT /api/settings - admin saves switches and/or the exchange rate. Only the fields sent change.
router.put('/', adminOnly, async (req: AuthRequest, res: Response) => {
  try {
    const body = req.body || {};
    const patch: { featureFlags?: Record<string, boolean>; usdToIqd?: number; updatedBy?: string } = {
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

    const s = await saveSettings(patch);
    return res.json({ message: 'Settings saved.', ...s, defaults: FEATURE_FLAG_DEFAULTS });
  } catch (err: any) {
    console.error('Settings save failed:', err?.message || err);
    return res.status(500).json({ message: 'Settings could not be saved. Please try again.' });
  }
});

export default router;
