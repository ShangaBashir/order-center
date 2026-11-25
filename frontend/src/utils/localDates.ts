// Dates and order-history notes in the visitor's language (customer screens only; admin stays English).
// Kurdish and Arabic use their own month names but keep Latin digits so dates stay easy to read.
// Show the result inside <bdi> so it never mixes with the text around it.
import { useLanguage } from '../context/LanguageContext';
import { formatDisplayDate, formatDateTime } from './formatters';
import { fmt, statusLabel } from './customerText';

type T = (k: string) => string;

const parse = (val?: string | Date): Date | null => {
  if (!val) return null;
  const d = typeof val === 'string' ? new Date(Date.parse(val.trim())) : val;
  return isNaN(d.getTime()) ? null : d;
};

const monthName = (d: Date, t: T) => (t('date.months').split('|')[d.getMonth()] || String(d.getMonth() + 1));

export const localDate = (val: string | Date | undefined, language: string, t: T): string => {
  if (language === 'en') return val ? formatDisplayDate(typeof val === 'string' ? val : val.toISOString()) : t('progress.pending');
  if (!val) return t('progress.pending');
  const d = parse(val);
  if (!d) return String(val);
  return `${d.getDate()} ${monthName(d, t)} ${d.getFullYear()}`;
};

export const localDateTime = (val: string | Date | undefined, language: string, t: T): string => {
  if (language === 'en') return formatDateTime(val);
  const d = parse(val);
  if (!d) return val ? String(val) : '—';
  const h = d.getHours();
  const h12 = h % 12 === 0 ? 12 : h % 12;
  const time = `${String(h12).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')} ${h < 12 ? t('date.am') : t('date.pm')}`;
  return `${localDate(d, language, t)} • ${time}`;
};

// Notes the server writes itself (stored in English); anything an admin typed is shown as typed.
const KNOWN_NOTES: Record<string, string> = {
  'order created manually in admin dashboard': 'note.created',
  'order registered in admin dashboard': 'note.created',
  'order registered and payment verified by admin': 'note.registeredPaid',
};

export const historyNote = (note: string | undefined, t: T): string => {
  const raw = (note || '').trim();
  if (!raw) return '';
  const key = KNOWN_NOTES[raw.toLowerCase()];
  if (key) return t(key);
  const m = /^status updated to (.+)$/i.exec(raw);
  if (m) return fmt(t('note.statusUpdated'), { status: statusLabel(m[1].trim(), t) });
  return raw;
};

/** Bound to the current language: const { date, dateTime } = useLocalDates(); */
export const useLocalDates = () => {
  const { language, t } = useLanguage();
  return {
    date: (val?: string | Date) => localDate(val, language, t),
    dateTime: (val?: string | Date) => localDateTime(val, language, t),
  };
};
