// Only http/https links built from data are allowed in hrefs (blocks javascript:, data:, etc.).
// A link typed without a scheme (www.amazon.com/item) is opened as https://.
export const safeUrl = (url?: string | null): string | undefined => {
  let value = (url || '').trim();
  if (!value) return undefined;
  if (value.startsWith('//')) {
    value = `https:${value}`;
  } else if (!/^[a-z][a-z0-9+.-]*:(?!\d)/i.test(value)) {
    // No scheme given ("host:8080" is a port, not a scheme)
    value = `https://${value}`;
  }
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return undefined;
    if (!parsed.hostname) return undefined;
    return parsed.href;
  } catch {
    return undefined;
  }
};
