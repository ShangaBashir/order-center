// Eastern Arabic (٠-٩) and Persian/Kurdish (۰-۹) digits become 0-9, so a number typed on an
// Arabic or Kurdish keyboard is kept instead of being stripped as "not a digit".
export const normalizeDigits = (val?: string): string =>
  (val || '').replace(/[\u0660-\u0669]/g, d => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, d => String(d.charCodeAt(0) - 0x06F0));

export const formatPhoneNumber = (val?: string): string => {
  if (!val) return '';
  let digits = normalizeDigits(val).replace(/\D/g, '');
  // Iraqi numbers typed with the country code (+964 770..., 00964 770..., 964 770...) become 0770...,
  // otherwise the cut to 11 digits below dropped the end of the number (+964 770 123 4567 -> 9647 701 2345)
  if (digits.startsWith('00964')) digits = '0' + digits.slice(5);
  else if (digits.startsWith('964') && digits.length >= 12) digits = '0' + digits.slice(3);
  digits = digits.slice(0, 11);
  if (!digits) return '';
  if (digits.length <= 4) return digits;
  if (digits.length <= 7) return `${digits.slice(0, 4)} ${digits.slice(4)}`;
  return `${digits.slice(0, 4)} ${digits.slice(4, 7)} ${digits.slice(7)}`;
};

/**
 * Customer-facing price: the order's own amount in the order's own currency,
 * with NO conversion to another currency (owner: "don't show IQD here").
 * Admin screens keep their own USD + IQD formatting.
 */
export const formatOrderPrice = (amount?: number, currency?: string): string => {
  const value = Number(amount) || 0;
  const code = (currency || 'USD').toUpperCase().trim();
  if (code === 'IQD') {
    return `${Math.round(value).toLocaleString('en-US')} IQD`;
  }
  const fixed = value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (code === 'USD' || code === '$') return `$${fixed}`;
  return `${fixed} ${code}`;
};

export const formatDisplayDate =(val?: string): string => {
  if (!val) return 'Pending';
  const trimmed = val.trim();
  const timestamp = Date.parse(trimmed);
  if (!isNaN(timestamp)) {
    const d = new Date(timestamp);
    return d.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric'
    });
  }
  return trimmed;
};


export const formatDateTime = (val?: string | Date): string => {
  if (!val) return '—';
  try {
    const d = typeof val === 'string' ? new Date(val) : val;
    if (isNaN(d.getTime())) return String(val);
    const datePart = d.toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric'
    });
    const timePart = d.toLocaleTimeString('en-US', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: true
    });
    return `${datePart} • ${timePart}`;
  } catch (e) {
    return String(val);
  }
};

export const formatIsoDateTime = (val?: string | Date): string => {
  if (!val) return '—';
  try {
    const d = typeof val === 'string' ? new Date(val) : val;
    if (isNaN(d.getTime())) return String(val);
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    const hh = String(d.getHours()).padStart(2, '0');
    const min = String(d.getMinutes()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd} ${hh}:${min}`;
  } catch (e) {
    return String(val);
  }
};
