import mongoose, { Schema, Document } from 'mongoose';

export type StampAssetType = 'stamp' | 'signature';

export interface IPlacementConfig {
  widthPx: number;
  offsetX: number;
  offsetY: number;
}

export interface IStampSignatureAsset {
  versionId: string;
  assetType: StampAssetType;
  mimeType: 'image/png' | 'image/webp';
  originalFilename: string;
  sizeBytes: number;
  widthPx: number;
  heightPx: number;
  sha256: string;
  /** Stored securely in private server storage & DB; never served via public URLs */
  dataBase64: string;
  uploadedBy: string;
  uploadedByName: string;
  uploadedAt: string;
  isActive: boolean;
}

export interface IStampSignatureSettingsState {
  key: string;
  activeStampVersionId: string | null;
  activeSignatureVersionId: string | null;
  stampConfig: IPlacementConfig;
  signatureConfig: IPlacementConfig;
  updatedBy: string;
  updatedAt: string;
}

export type StampAuditAction =
  | 'upload_stamp'
  | 'replace_stamp'
  | 'remove_stamp'
  | 'upload_signature'
  | 'replace_signature'
  | 'remove_signature'
  | 'update_layout'
  | 'apply_stamp'
  | 'remove_invoice_stamp'
  | 'apply_signature'
  | 'remove_invoice_signature'
  | 'auto_invalidated_on_edit';

export interface IStampSignatureAuditEntry {
  id: string;
  action: StampAuditAction;
  invoiceId?: string;
  revisionId?: string;
  assetType?: StampAssetType;
  versionId?: string | null;
  performedBy: string;
  performedByName: string;
  performedAt: string;
  details: string;
}

const StampSignatureAssetSchema = new Schema(
  {
    versionId: { type: String, required: true, unique: true, index: true },
    assetType: { type: String, enum: ['stamp', 'signature'], required: true, index: true },
    mimeType: { type: String, enum: ['image/png', 'image/webp'], required: true },
    originalFilename: { type: String, default: '' },
    sizeBytes: { type: Number, required: true },
    widthPx: { type: Number, default: 0 },
    heightPx: { type: Number, default: 0 },
    sha256: { type: String, required: true },
    dataBase64: { type: String, required: true },
    uploadedBy: { type: String, default: '' },
    uploadedByName: { type: String, default: '' },
    uploadedAt: { type: String, required: true },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true, collection: 'stamp_signature_assets' }
);

const StampSignatureConfigSchema = new Schema(
  {
    key: { type: String, required: true, unique: true, default: 'main' },
    activeStampVersionId: { type: String, default: null },
    activeSignatureVersionId: { type: String, default: null },
    stampConfig: {
      widthPx: { type: Number, default: 120 },
      offsetX: { type: Number, default: 168 },
      offsetY: { type: Number, default: -8 },
    },
    signatureConfig: {
      widthPx: { type: Number, default: 140 },
      offsetX: { type: Number, default: 0 },
      offsetY: { type: Number, default: 0 },
    },
    updatedBy: { type: String, default: '' },
    updatedAt: { type: String, default: '' },
  },
  { timestamps: true, collection: 'stamp_signature_config' }
);

const StampSignatureAuditSchema = new Schema(
  {
    id: { type: String, required: true, unique: true },
    action: { type: String, required: true, index: true },
    invoiceId: { type: String, default: '', index: true },
    revisionId: { type: String, default: '' },
    assetType: { type: String, enum: ['stamp', 'signature', null], default: null },
    versionId: { type: String, default: null },
    performedBy: { type: String, default: '' },
    performedByName: { type: String, default: '' },
    performedAt: { type: String, required: true, index: true },
    details: { type: String, default: '' },
  },
  { timestamps: true, collection: 'stamp_signature_audit' }
);

export const StampSignatureAssetModel = mongoose.model<IStampSignatureAsset & Document>(
  'StampSignatureAsset',
  StampSignatureAssetSchema
);

export const StampSignatureConfigModel = mongoose.model<IStampSignatureSettingsState & Document>(
  'StampSignatureConfig',
  StampSignatureConfigSchema
);

export const StampSignatureAuditModel = mongoose.model<IStampSignatureAuditEntry & Document>(
  'StampSignatureAudit',
  StampSignatureAuditSchema
);
