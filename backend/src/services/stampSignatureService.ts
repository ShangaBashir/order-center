/**
 * Secure Server-Side Company Stamp & Authorized Signature Service
 *
 * Security & Persistence Guarantees:
 * - Raw files live ONLY inside `backend/private_assets/stamp-signature/` (never exposed as static/public URLs)
 *   AND in MongoDB (`stamp_signature_assets`, `stamp_signature_config`, `stamp_signature_audit`).
 * - Strictly validates PNG & WebP magic bytes and file size (<= 5MB).
 * - Never stretches, crops, re-encodes, or recolors uploaded images (preserves transparency & exact bytes).
 * - Every upload creates a new immutable `versionId`; replacing or removing active defaults NEVER deletes
 *   previously issued versions so historical stamped/signed invoices remain permanently intact.
 * - Records a complete security audit log for every upload, removal, layout change, and invoice action.
 */
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import mongoose from 'mongoose';
import {
  IPlacementConfig,
  IStampSignatureAsset,
  IStampSignatureAuditEntry,
  IStampSignatureSettingsState,
  StampAssetType,
  StampAuditAction,
  StampSignatureAssetModel,
  StampSignatureAuditModel,
  StampSignatureConfigModel,
} from '../models/StampSignatureAsset';

const PRIVATE_DIR = path.join(__dirname, '../../private_assets/stamp-signature');
const FILES_DIR = path.join(PRIVATE_DIR, 'versions');
const MANIFEST_FILE = path.join(PRIVATE_DIR, 'manifest.json');
const AUDIT_FILE = path.join(PRIVATE_DIR, 'audit.json');

const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB

export const DEFAULT_STAMP_CONFIG: IPlacementConfig = {
  widthPx: 120,
  offsetX: 168,
  offsetY: -8,
};

export const DEFAULT_SIGNATURE_CONFIG: IPlacementConfig = {
  widthPx: 140,
  offsetX: 0,
  offsetY: 0,
};

interface LocalManifest {
  config: IStampSignatureSettingsState;
  assets: Record<string, Omit<IStampSignatureAsset, 'dataBase64'> & { filenameOnDisk: string }>;
}

const isDbConnected = () => mongoose.connection.readyState === 1;

function ensurePrivateDirs() {
  if (!fs.existsSync(PRIVATE_DIR)) fs.mkdirSync(PRIVATE_DIR, { recursive: true });
  if (!fs.existsSync(FILES_DIR)) fs.mkdirSync(FILES_DIR, { recursive: true });
}

function defaultSettingsState(): IStampSignatureSettingsState {
  return {
    key: 'main',
    activeStampVersionId: null,
    activeSignatureVersionId: null,
    stampConfig: { ...DEFAULT_STAMP_CONFIG },
    signatureConfig: { ...DEFAULT_SIGNATURE_CONFIG },
    updatedBy: '',
    updatedAt: '',
  };
}

function readLocalManifest(): LocalManifest {
  ensurePrivateDirs();
  try {
    if (fs.existsSync(MANIFEST_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(MANIFEST_FILE, 'utf-8'));
      return {
        config: {
          ...defaultSettingsState(),
          ...(parsed?.config || {}),
          stampConfig: { ...DEFAULT_STAMP_CONFIG, ...(parsed?.config?.stampConfig || {}) },
          signatureConfig: { ...DEFAULT_SIGNATURE_CONFIG, ...(parsed?.config?.signatureConfig || {}) },
        },
        assets: parsed?.assets && typeof parsed.assets === 'object' ? parsed.assets : {},
      };
    }
  } catch (e) {
    console.error('[StampSignature] Failed to read local manifest:', e);
  }
  return { config: defaultSettingsState(), assets: {} };
}

function writeLocalManifest(manifest: LocalManifest) {
  ensurePrivateDirs();
  fs.writeFileSync(MANIFEST_FILE, JSON.stringify(manifest, null, 2), 'utf-8');
}

function readLocalAudit(): IStampSignatureAuditEntry[] {
  ensurePrivateDirs();
  try {
    if (fs.existsSync(AUDIT_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(AUDIT_FILE, 'utf-8'));
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {}
  return [];
}

function writeLocalAudit(entries: IStampSignatureAuditEntry[]) {
  ensurePrivateDirs();
  fs.writeFileSync(AUDIT_FILE, JSON.stringify(entries.slice(0, 500), null, 2), 'utf-8');
}

/**
 * Validates raw PNG / WebP image buffers using actual file signatures (magic bytes)
 * and extracts natural pixel dimensions without re-encoding or altering a single byte.
 */
export function validateAndInspectTransparentImage(dataUrlOrBase64: string):
  | { ok: true; mimeType: 'image/png' | 'image/webp'; buffer: Buffer; base64: string; widthPx: number; heightPx: number }
  | { ok: false; message: string } {
  if (typeof dataUrlOrBase64 !== 'string' || !dataUrlOrBase64.trim()) {
    return { ok: false, message: 'Image data is required.' };
  }

  let declaredMime = '';
  let rawBase64 = dataUrlOrBase64.trim();
  const dataUrlMatch = /^data:(image\/[a-zA-Z0-9.+-]+);base64,([\s\S]+)$/i.exec(rawBase64);
  if (dataUrlMatch) {
    declaredMime = dataUrlMatch[1].toLowerCase();
    rawBase64 = dataUrlMatch[2].replace(/\s+/g, '');
  } else {
    rawBase64 = rawBase64.replace(/\s+/g, '');
  }

  if (declaredMime && declaredMime !== 'image/png' && declaredMime !== 'image/webp') {
    return { ok: false, message: 'Only transparent PNG and WebP images are supported.' };
  }

  let buffer: Buffer;
  try {
    buffer = Buffer.from(rawBase64, 'base64');
  } catch {
    return { ok: false, message: 'Invalid base64 image payload.' };
  }

  if (!buffer || buffer.length < 16) {
    return { ok: false, message: 'Uploaded file is empty or corrupted.' };
  }
  if (buffer.length > MAX_IMAGE_BYTES) {
    return { ok: false, message: 'Image file exceeds the 5 MB size limit.' };
  }

  // Check PNG magic bytes: 89 50 4E 47 0D 0A 1A 0A
  const isPng =
    buffer.length >= 24 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a;

  if (isPng) {
    const widthPx = buffer.readUInt32BE(16);
    const heightPx = buffer.readUInt32BE(20);
    if (widthPx < 1 || heightPx < 1 || widthPx > 12000 || heightPx > 12000) {
      return { ok: false, message: 'Invalid PNG image dimensions.' };
    }
    return {
      ok: true,
      mimeType: 'image/png',
      buffer,
      base64: buffer.toString('base64'),
      widthPx,
      heightPx,
    };
  }

  // Check WebP magic bytes: RIFF....WEBP
  const isWebp =
    buffer.length >= 30 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP';

  if (isWebp) {
    let widthPx = 0;
    let heightPx = 0;
    const chunkHeader = buffer.subarray(12, 16).toString('ascii');
    if (chunkHeader === 'VP8X' && buffer.length >= 30) {
      widthPx = 1 + buffer.readUIntLE(24, 3);
      heightPx = 1 + buffer.readUIntLE(27, 3);
    } else if (chunkHeader === 'VP8 ' && buffer.length >= 30) {
      widthPx = buffer.readUInt16LE(26) & 0x3fff;
      heightPx = buffer.readUInt16LE(28) & 0x3fff;
    } else if (chunkHeader === 'VP8L' && buffer.length >= 25) {
      const b0 = buffer[21];
      const b1 = buffer[22];
      const b2 = buffer[23];
      const b3 = buffer[24];
      widthPx = 1 + (((b1 & 0x3f) << 8) | b0);
      heightPx = 1 + (((b3 & 0x0f) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6));
    }
    return {
      ok: true,
      mimeType: 'image/webp',
      buffer,
      base64: buffer.toString('base64'),
      widthPx,
      heightPx,
    };
  }

  return { ok: false, message: 'Invalid image format. Only transparent PNG and WebP files are allowed.' };
}

export function sanitizePlacementConfig(
  raw: any,
  fallback: IPlacementConfig
): { ok: true; config: IPlacementConfig } | { ok: false; message: string } {
  const widthPx = raw?.widthPx !== undefined ? Number(raw.widthPx) : fallback.widthPx;
  const offsetX = raw?.offsetX !== undefined ? Number(raw.offsetX) : fallback.offsetX;
  const offsetY = raw?.offsetY !== undefined ? Number(raw.offsetY) : fallback.offsetY;

  if (!Number.isFinite(widthPx) || widthPx < 30 || widthPx > 280) {
    return { ok: false, message: 'Image width must be between 30 px and 280 px (25%–200% of default size).' };
  }
  if (!Number.isFinite(offsetX) || offsetX < -78 || offsetX > 520) {
    return { ok: false, message: 'Horizontal position (X) must keep the image inside the printable A4 area.' };
  }
  if (!Number.isFinite(offsetY) || offsetY < -90 || offsetY > 60) {
    return { ok: false, message: 'Vertical position (Y) must be between -90 px and 60 px.' };
  }
  if (78 + offsetX + widthPx > 794) {
    return {
      ok: false,
      message: 'Selected size and horizontal position exceed the printable A4 page width (794 px). Reduce the size or move X left.',
    };
  }

  return {
    ok: true,
    config: {
      widthPx: Math.round(widthPx),
      offsetX: Math.round(offsetX),
      offsetY: Math.round(offsetY),
    },
  };
}

export async function recordStampSignatureAudit(entry: Omit<IStampSignatureAuditEntry, 'id' | 'performedAt'> & { performedAt?: string }): Promise<IStampSignatureAuditEntry> {
  const full: IStampSignatureAuditEntry = {
    id: `SSAUD-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
    action: entry.action,
    invoiceId: entry.invoiceId || '',
    revisionId: entry.revisionId || '',
    assetType: entry.assetType,
    versionId: entry.versionId ?? null,
    performedBy: entry.performedBy || 'admin',
    performedByName: entry.performedByName || 'Admin',
    performedAt: entry.performedAt || new Date().toISOString(),
    details: entry.details || '',
  };

  if (isDbConnected()) {
    try {
      await new StampSignatureAuditModel(full).save();
    } catch (e) {
      console.error('[StampSignature] Audit DB save failed:', e);
    }
  }
  const local = readLocalAudit();
  writeLocalAudit([full, ...local]);
  return full;
}

export async function getStampSignatureAuditLog(limit = 50): Promise<IStampSignatureAuditEntry[]> {
  if (isDbConnected()) {
    try {
      const docs = await StampSignatureAuditModel.find().sort({ performedAt: -1 }).limit(limit).lean();
      return docs as unknown as IStampSignatureAuditEntry[];
    } catch {}
  }
  return readLocalAudit().slice(0, limit);
}

export async function getStampSignatureConfig(): Promise<IStampSignatureSettingsState> {
  if (isDbConnected()) {
    const doc: any = await StampSignatureConfigModel.findOne({ key: 'main' }).lean();
    if (doc) {
      return {
        key: 'main',
        activeStampVersionId: doc.activeStampVersionId || null,
        activeSignatureVersionId: doc.activeSignatureVersionId || null,
        stampConfig: { ...DEFAULT_STAMP_CONFIG, ...(doc.stampConfig || {}) },
        signatureConfig: { ...DEFAULT_SIGNATURE_CONFIG, ...(doc.signatureConfig || {}) },
        updatedBy: doc.updatedBy || '',
        updatedAt: doc.updatedAt || '',
      };
    }
  }
  return readLocalManifest().config;
}

async function saveStampSignatureConfig(next: IStampSignatureSettingsState): Promise<IStampSignatureSettingsState> {
  if (isDbConnected()) {
    await StampSignatureConfigModel.updateOne(
      { key: 'main' },
      { $set: next },
      { upsert: true }
    );
  }
  const manifest = readLocalManifest();
  manifest.config = next;
  writeLocalManifest(manifest);
  return next;
}

/**
 * Retrieves an exact historical or active versioned asset by `versionId` from private storage.
 */
export async function getStampSignatureAssetByVersion(versionId?: string | null): Promise<(Omit<IStampSignatureAsset, 'dataBase64'> & { dataUri: string }) | null> {
  const cleanId = String(versionId || '').trim();
  if (!cleanId) return null;

  // 1. Check MongoDB when connected
  if (isDbConnected()) {
    const doc: any = await StampSignatureAssetModel.findOne({ versionId: cleanId }).lean();
    if (doc && doc.dataBase64) {
      return {
        versionId: doc.versionId,
        assetType: doc.assetType,
        mimeType: doc.mimeType,
        originalFilename: doc.originalFilename || '',
        sizeBytes: doc.sizeBytes || 0,
        widthPx: doc.widthPx || 0,
        heightPx: doc.heightPx || 0,
        sha256: doc.sha256 || '',
        uploadedBy: doc.uploadedBy || '',
        uploadedByName: doc.uploadedByName || '',
        uploadedAt: doc.uploadedAt || '',
        isActive: Boolean(doc.isActive),
        dataUri: `data:${doc.mimeType};base64,${doc.dataBase64}`,
      };
    }
  }

  // 2. Check private server filesystem manifest (exact versionId, then identical SHA-256 content fallback)
  const manifest = readLocalManifest();
  let meta = manifest.assets[cleanId];
  if (!meta) {
    const hashMatch = /^(stamp|signature)_[a-z0-9]+_([a-f0-9]{8})$/i.exec(cleanId);
    if (hashMatch) {
      const [, wantedType, wantedHashPrefix] = hashMatch;
      meta = Object.values(manifest.assets).find(
        (a) =>
          a.assetType === wantedType &&
          String(a.sha256 || '').toLowerCase().startsWith(wantedHashPrefix.toLowerCase())
      ) as any;
    }
  }
  if (!meta) return null;
  const diskPath = path.join(FILES_DIR, meta.filenameOnDisk);
  if (!fs.existsSync(diskPath)) return null;
  const buf = fs.readFileSync(diskPath);
  const { filenameOnDisk: _ignored, ...rest } = meta;
  return {
    ...rest,
    dataUri: `data:${meta.mimeType};base64,${buf.toString('base64')}`,
  };
}

/**
 * Uploads a new Company Stamp or Authorized Signature image (PNG / WebP).
 * Stores a new immutable version and marks it as the active default; old versions remain preserved.
 */
export async function uploadStampSignatureAsset(params: {
  assetType: StampAssetType;
  dataUrl: string;
  originalFilename?: string;
  actorId: string;
  actorName: string;
}): Promise<{ ok: true; asset: Omit<IStampSignatureAsset, 'dataBase64'> & { dataUri: string }; replacedPrevious: boolean } | { ok: false; message: string }> {
  const inspected = validateAndInspectTransparentImage(params.dataUrl);
  if (!inspected.ok) return inspected;

  const sha256 = crypto.createHash('sha256').update(inspected.buffer).digest('hex');
  const nowIso = new Date().toISOString();
  const ext = inspected.mimeType === 'image/webp' ? 'webp' : 'png';
  const versionId = `${params.assetType}_${Date.now().toString(36)}_${sha256.slice(0, 8)}`;
  const filenameOnDisk = `${versionId}.${ext}`;

  const currentCfg = await getStampSignatureConfig();
  const previousVersionId =
    params.assetType === 'stamp' ? currentCfg.activeStampVersionId : currentCfg.activeSignatureVersionId;
  const replacedPrevious = Boolean(previousVersionId);

  // Persist raw binary bytes untouched into private server-side storage
  ensurePrivateDirs();
  fs.writeFileSync(path.join(FILES_DIR, filenameOnDisk), inspected.buffer);

  const assetDoc: IStampSignatureAsset = {
    versionId,
    assetType: params.assetType,
    mimeType: inspected.mimeType,
    originalFilename: String(params.originalFilename || `${params.assetType}.${ext}`).slice(0, 120),
    sizeBytes: inspected.buffer.length,
    widthPx: inspected.widthPx,
    heightPx: inspected.heightPx,
    sha256,
    dataBase64: inspected.base64,
    uploadedBy: params.actorId,
    uploadedByName: params.actorName,
    uploadedAt: nowIso,
    isActive: true,
  };

  if (isDbConnected()) {
    await StampSignatureAssetModel.updateMany(
      { assetType: params.assetType, isActive: true },
      { $set: { isActive: false } }
    );
    await new StampSignatureAssetModel(assetDoc).save();
  }

  const manifest = readLocalManifest();
  for (const existing of Object.values(manifest.assets)) {
    if (existing.assetType === params.assetType) {
      existing.isActive = false;
    }
  }
  const { dataBase64: _strip, ...metaWithoutB64 } = assetDoc;
  manifest.assets[versionId] = { ...metaWithoutB64, filenameOnDisk };
  writeLocalManifest(manifest);

  const nextCfg: IStampSignatureSettingsState = {
    ...currentCfg,
    activeStampVersionId: params.assetType === 'stamp' ? versionId : currentCfg.activeStampVersionId,
    activeSignatureVersionId: params.assetType === 'signature' ? versionId : currentCfg.activeSignatureVersionId,
    updatedBy: params.actorId,
    updatedAt: nowIso,
  };
  await saveStampSignatureConfig(nextCfg);

  const action: StampAuditAction =
    params.assetType === 'stamp'
      ? replacedPrevious
        ? 'replace_stamp'
        : 'upload_stamp'
      : replacedPrevious
        ? 'replace_signature'
        : 'upload_signature';

  await recordStampSignatureAudit({
    action,
    assetType: params.assetType,
    versionId,
    performedBy: params.actorId,
    performedByName: params.actorName,
    performedAt: nowIso,
    details: `${replacedPrevious ? 'Replaced' : 'Uploaded'} ${params.assetType} (${inspected.mimeType}, ${inspected.widthPx}x${inspected.heightPx}, ${Math.round(inspected.buffer.length / 1024)} KB)`,
  });

  return {
    ok: true,
    replacedPrevious,
    asset: {
      ...metaWithoutB64,
      dataUri: `data:${inspected.mimeType};base64,${inspected.base64}`,
    },
  };
}

/**
 * Removes (deactivates) the active default stamp or signature without deleting historical versions.
 */
export async function removeActiveStampSignatureAsset(params: {
  assetType: StampAssetType;
  actorId: string;
  actorName: string;
}): Promise<IStampSignatureSettingsState> {
  const nowIso = new Date().toISOString();
  const currentCfg = await getStampSignatureConfig();
  const previousVersionId =
    params.assetType === 'stamp' ? currentCfg.activeStampVersionId : currentCfg.activeSignatureVersionId;

  if (isDbConnected()) {
    await StampSignatureAssetModel.updateMany(
      { assetType: params.assetType, isActive: true },
      { $set: { isActive: false } }
    );
  }
  const manifest = readLocalManifest();
  for (const existing of Object.values(manifest.assets)) {
    if (existing.assetType === params.assetType) {
      existing.isActive = false;
    }
  }
  writeLocalManifest(manifest);

  const nextCfg: IStampSignatureSettingsState = {
    ...currentCfg,
    activeStampVersionId: params.assetType === 'stamp' ? null : currentCfg.activeStampVersionId,
    activeSignatureVersionId: params.assetType === 'signature' ? null : currentCfg.activeSignatureVersionId,
    updatedBy: params.actorId,
    updatedAt: nowIso,
  };
  await saveStampSignatureConfig(nextCfg);

  await recordStampSignatureAudit({
    action: params.assetType === 'stamp' ? 'remove_stamp' : 'remove_signature',
    assetType: params.assetType,
    versionId: previousVersionId,
    performedBy: params.actorId,
    performedByName: params.actorName,
    performedAt: nowIso,
    details: `Removed active default ${params.assetType} (historical versions preserved for issued invoices)`,
  });

  return nextCfg;
}

export async function updateStampSignatureLayout(params: {
  stampConfig?: Partial<IPlacementConfig>;
  signatureConfig?: Partial<IPlacementConfig>;
  actorId: string;
  actorName: string;
}): Promise<{ ok: true; config: IStampSignatureSettingsState } | { ok: false; message: string }> {
  const currentCfg = await getStampSignatureConfig();
  const nextStampRes = params.stampConfig
    ? sanitizePlacementConfig(params.stampConfig, currentCfg.stampConfig)
    : { ok: true as const, config: currentCfg.stampConfig };
  if (!nextStampRes.ok) return nextStampRes;

  const nextSigRes = params.signatureConfig
    ? sanitizePlacementConfig(params.signatureConfig, currentCfg.signatureConfig)
    : { ok: true as const, config: currentCfg.signatureConfig };
  if (!nextSigRes.ok) return nextSigRes;

  const nowIso = new Date().toISOString();
  const nextCfg: IStampSignatureSettingsState = {
    ...currentCfg,
    stampConfig: nextStampRes.config,
    signatureConfig: nextSigRes.config,
    updatedBy: params.actorId,
    updatedAt: nowIso,
  };
  await saveStampSignatureConfig(nextCfg);

  await recordStampSignatureAudit({
    action: 'update_layout',
    performedBy: params.actorId,
    performedByName: params.actorName,
    performedAt: nowIso,
    details: `Updated layout: stamp(${nextCfg.stampConfig.widthPx}px, x:${nextCfg.stampConfig.offsetX}, y:${nextCfg.stampConfig.offsetY}), signature(${nextCfg.signatureConfig.widthPx}px, x:${nextCfg.signatureConfig.offsetX}, y:${nextCfg.signatureConfig.offsetY})`,
  });

  return { ok: true, config: nextCfg };
}

/**
 * Returns complete Admin-only Settings payload (active assets with preview data URIs + layout + audit log).
 */
export async function getAdminStampSignatureSettingsView() {
  const config = await getStampSignatureConfig();
  const [stampAsset, signatureAsset, auditLog] = await Promise.all([
    config.activeStampVersionId ? getStampSignatureAssetByVersion(config.activeStampVersionId) : Promise.resolve(null),
    config.activeSignatureVersionId ? getStampSignatureAssetByVersion(config.activeSignatureVersionId) : Promise.resolve(null),
    getStampSignatureAuditLog(40),
  ]);

  return {
    config,
    stamp: stampAsset,
    signature: signatureAsset,
    auditLog,
  };
}

/**
 * Resolves the exact immutable historical image versions referenced by an invoice's approval record
 * (used by Admin Preview, PDF rendering, WhatsApp PDF generation, and Authorized Customer PDF downloads).
 */
export async function resolveInvoiceApprovalImages(approval?: {
  stampApplied?: boolean;
  signatureApplied?: boolean;
  stampVersionId?: string | null;
  signatureVersionId?: string | null;
  stampPlacement?: IPlacementConfig;
  signaturePlacement?: IPlacementConfig;
} | null): Promise<{
  stampDataUri: string | null;
  signatureDataUri: string | null;
  stampPlacement: IPlacementConfig;
  signaturePlacement: IPlacementConfig;
}> {
  const cfg = await getStampSignatureConfig();
  let stampDataUri: string | null = null;
  let signatureDataUri: string | null = null;

  if (approval?.stampApplied && approval.stampVersionId) {
    const asset = await getStampSignatureAssetByVersion(approval.stampVersionId);
    stampDataUri = asset?.dataUri || null;
  }
  if (approval?.signatureApplied && approval.signatureVersionId) {
    const asset = await getStampSignatureAssetByVersion(approval.signatureVersionId);
    signatureDataUri = asset?.dataUri || null;
  }

  return {
    stampDataUri,
    signatureDataUri,
    // Always respect the Main Admin's latest saved global size & placement settings across all invoice views,
    // prints, freshly generated PDFs, and WhatsApp PDFs (previously stored PDF files on disk remain untouched).
    stampPlacement: { ...DEFAULT_STAMP_CONFIG, ...(approval?.stampPlacement || {}), ...(cfg.stampConfig || {}) },
    signaturePlacement: { ...DEFAULT_SIGNATURE_CONFIG, ...(approval?.signaturePlacement || {}), ...(cfg.signatureConfig || {}) },
  };
}
