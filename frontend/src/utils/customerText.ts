// Small helpers for the customer screens' translated text (strings: context/customerStrings.ts)
import { getProgressStepIndex } from '../components/OrderProgressStepper';

/** Fills {name} placeholders: fmt(t('account.id'), { id: 'C-1' }) */
export const fmt = (text: string, vars: Record<string, string | number>): string =>
  Object.keys(vars).reduce((s, k) => s.split(`{${k}}`).join(String(vars[k])), text);

/** Translated label for a stored order status (badges, details). Unknown statuses fall back to step names. */
export const statusLabel = (status: string | undefined, t: (k: string) => string): string => {
  const idx = getProgressStepIndex(status);
  if (idx === -1) return t('status.canceled');
  // Step 0 is also the stepper's fallback for unknown names: only "Purchased" is translated as it
  if (idx === 0 && (status || '').toLowerCase().trim() !== 'purchased') return status || '';
  return t(`progress.s${idx + 1}`);
};

/** Country / shipping method names: translated when known, otherwise shown as typed by the admin. */
export const placeLabel = (kind: 'country' | 'method', value: string | undefined, t: (k: string) => string): string => {
  const v = (value || '').trim();
  if (!v) return '';
  const key = `${kind}.${v}`;
  const out = t(key);
  return out === key ? v : out;
};

/** Error text for an auth answer from the server: translated by its code, else the server's message. */
export const authErrorText = (err: any, t: (k: string) => string, fallbackKey = 'auth.err.generic'): string => {
  const code = err?.code;
  if (code) {
    const key = `auth.code.${code}`;
    const text = t(key);
    if (text !== key) return fmt(text, { minutes: err?.retryAfterMinutes || 15 });
  }
  // No answer from the server at all (offline or timed out)
  if (err && !err.status && !err.code && /No connection|took too long/i.test(err.message || '')) return t('auth.err.network');
  return err?.message || t(fallbackKey);
};

/** WhatsApp number in the international form wa.me needs: 0770 156 6233 -> 9647701566233 */
export const waNumber = (raw: string | undefined, fallback = '9647701566233'): string => {
  let d = (raw || '').replace(/\D/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  if (d.startsWith('0')) d = '964' + d.slice(1);
  return d.length >= 10 ? d : fallback;
};

/** Order Center support WhatsApp (same number the account page always used) */
export const SUPPORT_WHATSAPP = '9647701566233';
export const waLink = (text: string, number = SUPPORT_WHATSAPP) =>
  `https://wa.me/${number}?text=${encodeURIComponent(text)}`;
