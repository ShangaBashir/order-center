import fs from 'fs';
import path from 'path';
import crypto from 'crypto';

// Secure private storage directory (NOT mounted via express.static).
// Automatically included in the existing Data & Backup ZIP exporter (`backend/src/routes/dataExport.ts` zips `./uploads`).
export const VOICE_UPLOAD_DIR = path.resolve(process.cwd(), 'uploads', 'voice-notes');

export const MAX_VOICE_DURATION_SECONDS = (() => {
  const n = Number(process.env.MAX_VOICE_DURATION_SECONDS || 300);
  return Number.isFinite(n) && n >= 10 ? Math.min(3600, Math.round(n)) : 300; // Default 5 minutes
})();

export const MAX_VOICE_FILE_SIZE_MB = (() => {
  const n = Number(process.env.MAX_VOICE_FILE_SIZE_MB || 20);
  return Number.isFinite(n) && n >= 1 ? Math.min(100, Math.round(n)) : 20; // Default 20 MB
})();

export const MAX_VOICE_SIZE_BYTES = MAX_VOICE_FILE_SIZE_MB * 1024 * 1024;

const ALLOWED_MIME_MAP: Record<string, string> = {
  'audio/webm': 'webm',
  'video/webm': 'webm',
  'audio/mp4': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/m4a': 'm4a',
  'audio/aac': 'aac',
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/ogg': 'ogg',
  'audio/opus': 'ogg',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/wave': 'wav',
  'audio/3gpp': '3gp',
  'audio/flac': 'flac',
  'video/mp4': 'm4a',
};

const EXT_TO_MIME: Record<string, string> = {
  '.webm': 'audio/webm',
  '.m4a': 'audio/mp4',
  '.mp4': 'audio/mp4',
  '.aac': 'audio/aac',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.opus': 'audio/ogg',
  '.wav': 'audio/wav',
  '.3gp': 'audio/3gpp',
  '.flac': 'audio/flac',
};

export const ALLOWED_VOICE_MIME_TYPES = Object.keys(ALLOWED_MIME_MAP);

export function ensureVoiceUploadDir(): void {
  if (!fs.existsSync(VOICE_UPLOAD_DIR)) {
    fs.mkdirSync(VOICE_UPLOAD_DIR, { recursive: true });
  }
}

export function normalizeVoiceMimeType(rawContentType?: string, originalName?: string): { mimeType: string; extension: string } | null {
  const baseType = String(rawContentType || '').split(';')[0].trim().toLowerCase();
  if (baseType && ALLOWED_MIME_MAP[baseType]) {
    const ext = ALLOWED_MIME_MAP[baseType];
    const cleanMime = baseType === 'video/webm' ? 'audio/webm' : baseType === 'video/mp4' ? 'audio/mp4' : baseType;
    return { mimeType: cleanMime, extension: ext };
  }
  // Fallback strictly by allowed audio extension when browsers send application/octet-stream
  if (originalName) {
    const ext = path.extname(String(originalName)).toLowerCase();
    if (ext && EXT_TO_MIME[ext]) {
      return { mimeType: EXT_TO_MIME[ext], extension: ext.slice(1) };
    }
  }
  return null;
}

export function buildSafeVoiceFilename(orderCode: string, extension: string): { noteId: string; filename: string } {
  const noteId = `vn_${Date.now()}_${crypto.randomBytes(6).toString('hex')}`;
  const safeCode = String(orderCode || 'order').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 32);
  const safeExt = String(extension || 'webm').replace(/[^a-z0-9]/gi, '').toLowerCase() || 'webm';
  const filename = `${safeCode}_${noteId}.${safeExt}`;
  return { noteId, filename };
}

export function resolveVoiceFilePath(filename: string): string | null {
  const base = path.basename(String(filename || '').trim());
  if (!base || base !== filename || base.includes('..')) return null;
  const resolved = path.resolve(VOICE_UPLOAD_DIR, base);
  if (!resolved.startsWith(VOICE_UPLOAD_DIR + path.sep)) return null;
  return resolved;
}

export function writeVoiceBuffer(filename: string, buffer: Buffer): string {
  ensureVoiceUploadDir();
  const fullPath = resolveVoiceFilePath(filename);
  if (!fullPath) {
    throw new Error('Invalid voice attachment filename.');
  }
  fs.writeFileSync(fullPath, buffer);
  return fullPath;
}

export function deleteVoiceFileSafe(filename?: string): void {
  if (!filename) return;
  try {
    const fullPath = resolveVoiceFilePath(filename);
    if (fullPath && fs.existsSync(fullPath)) {
      fs.unlinkSync(fullPath);
    }
  } catch (err) {
    console.warn('Could not delete voice note file:', filename, err);
  }
}
