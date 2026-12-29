/**
 * Shared Sorani Kurdish formatting helpers for outgoing WhatsApp notifications.
 * Preserves factual identifiers, names, numbers, and URLs verbatim while ensuring
 * zero English/Arabic system-generated labels leak into Kurdish messages.
 */

export const KURDISH_COMPANY_NAME = 'ئۆردەر سەنتەر';

export function formatKurdishCurrency(raw?: string): string {
  const c = String(raw || 'IQD').trim().toUpperCase();
  if (c === 'IQD' || c === 'DINAR' || c === 'دینار') return 'دینار';
  if (c === 'USD' || c === '$' || c === 'DOLLAR' || c === 'دۆلار') return 'دۆلار';
  if (c === 'CNY' || c === 'RMB' || c === '¥' || c === 'YUAN') return 'یوان';
  if (c === 'EUR' || c === '€') return 'یۆرۆ';
  if (c === 'TRY' || c === 'TL') return 'لیرە';
  return String(raw || 'دینار').trim();
}

export function formatKurdishDateTime(raw?: string | Date): { date: string; time: string; dateTime: string } {
  const d = raw instanceof Date ? raw : raw ? new Date(raw) : new Date();
  const safeDate = isNaN(d.getTime()) ? new Date() : d;
  try {
    const date = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Baghdad',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(safeDate);
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Baghdad',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    }).formatToParts(safeDate);
    const hour = parts.find((p) => p.type === 'hour')?.value || '12';
    const minute = parts.find((p) => p.type === 'minute')?.value || '00';
    const dayPeriod = (parts.find((p) => p.type === 'dayPeriod')?.value || '').toUpperCase();
    const kuPeriod = dayPeriod === 'AM' ? 'بەیانی' : 'ئێوارە';
    const time = `${hour}:${minute} ${kuPeriod}`;
    return { date, time, dateTime: `${date} - ${time}` };
  } catch {
    const iso = safeDate.toISOString();
    const date = iso.slice(0, 10);
    const time = iso.slice(11, 16);
    return { date, time, dateTime: `${date} - ${time}` };
  }
}

export function formatKurdishRole(role?: string): string {
  const r = String(role || 'member').trim().toLowerCase();
  if (r === 'admin') return 'ئەدمین';
  if (r === 'admin_staff') return 'ستافی بەڕێوەبردن';
  if (r === 'staff') return 'ستاف';
  return 'میمبەر';
}

export function formatKurdishShippingMethod(raw?: string): string {
  const s = String(raw || '').trim();
  if (!s) return s;
  const lower = s.toLowerCase();
  if (lower === 'air' || lower === 'air freight' || lower === 'air shipping') return 'ئاسمانی';
  if (lower === 'express air') return 'ئاسمانی خێرا';
  if (lower === 'standard air') return 'ئاسمانی ئاسایی';
  if (lower === 'sea' || lower === 'sea freight' || lower === 'sea shipping') return 'دەریایی';
  if (lower === 'express cargo') return 'کارگۆی خێرا';
  if (lower === 'standard cargo') return 'کارگۆی ئاسایی';
  if (lower === 'land' || lower === 'ground') return 'وشکانی';
  return s;
}

export function formatKurdishOrderStatus(raw?: string): string {
  const s = String(raw || '').trim();
  const lower = s.toLowerCase();
  if (lower === 'purchased' || lower === 'pending') return 'کڕدرا';
  if (lower === 'received in warehouse' || lower === 'in office' || lower === 'in warehouse') {
    return 'گەیشتە کۆگا';
  }
  if (lower === 'dispatched from warehouse' || lower === 'dispatched' || lower === 'in transit' || lower === 'shipped') {
    return 'لە کۆگاوە نێردرا';
  }
  if (lower === 'arrived') return 'گەیشت';
  if (lower === 'done' || lower === 'delivered' || lower === 'completed') return 'تەواو بوو';
  if (lower === 'canceled' || lower === 'cancelled') return 'هەڵوەشێنرایەوە';
  return s;
}

export function formatKurdishElapsedTime(raw?: string | Date): string {
  const d = raw instanceof Date ? raw : raw ? new Date(raw) : null;
  if (!d || isNaN(d.getTime())) return '—';
  const diffMs = Math.max(0, Date.now() - d.getTime());
  const totalMinutes = Math.floor(diffMs / 60000);
  if (totalMinutes < 1) return 'کەمتر لە ١ خولەک';
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  const minutes = totalMinutes % 60;
  const parts: string[] = [];
  if (days > 0) parts.push(`${days} ڕۆژ`);
  if (hours > 0) parts.push(`${hours} کاتژمێر`);
  if (days === 0 && minutes > 0) parts.push(`${minutes} خولەک`);
  return parts.join(' و ');
}
