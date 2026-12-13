import crypto from 'crypto';

const ALGO = 'aes-256-gcm';

function getVaultKey(): Buffer {
  const secret = process.env.JWT_SECRET || 'supersecretjwtkey';
  return crypto.createHash('sha256').update(`ordercenter-pw-vault:${secret}`).digest();
}

export function encryptCustomerPassword(plain?: string): string {
  const value = String(plain || '');
  if (!value) return '';
  try {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv(ALGO, getVaultKey(), iv);
    const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
  } catch (err) {
    console.error('Failed to encrypt customer password:', err);
    return '';
  }
}

export function decryptCustomerPassword(enc?: string): string {
  const raw = String(enc || '').trim();
  if (!raw) return '';
  const parts = raw.split(':');
  if (parts.length !== 3) return '';
  try {
    const iv = Buffer.from(parts[0], 'hex');
    const tag = Buffer.from(parts[1], 'hex');
    const data = Buffer.from(parts[2], 'hex');
    const decipher = crypto.createDecipheriv(ALGO, getVaultKey(), iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  } catch {
    return '';
  }
}
