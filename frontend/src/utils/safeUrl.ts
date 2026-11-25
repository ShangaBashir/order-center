// Only http/https links built from data are allowed in hrefs (blocks javascript:, data:, etc.)
export const safeUrl = (url?: string | null): string | undefined => {
  const value = (url || '').trim();
  if (!value) return undefined;
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.href : undefined;
  } catch {
    return undefined;
  }
};
