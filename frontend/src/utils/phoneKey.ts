// Last 10 digits of a phone (Arabic-Indic and Persian digits read as 0-9), the same key the server
// uses, so 0770..., 964770..., +964 770... and ٠٧٧٠... compare equal.
export const phoneKey = (phone?: string | null): string =>
  String(phone || '')
    .replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x06f0))
    .replace(/\D/g, '')
    .slice(-10);
