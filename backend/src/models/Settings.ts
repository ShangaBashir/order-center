import mongoose, { Schema, Document } from 'mongoose';

// One settings document for the whole site: { key: 'main', featureFlags, exchangeRate }.
// It is created only when an admin saves settings; until then the defaults in
// utils/featureFlags.ts apply. Nothing rewrites it automatically.
export interface ISettingsDoc extends Document {
  key: string;
  featureFlags: Record<string, boolean>;
  exchangeRate?: { usdToIqd: number; updatedAt?: Date; updatedBy?: string };
  shippingMethods?: string[];
  updatedAt?: Date;
}

const SettingsSchema: Schema = new Schema(
  {
    key: { type: String, required: true, unique: true, default: 'main' },
    featureFlags: { type: Schema.Types.Mixed, default: {} },
    exchangeRate: {
      usdToIqd: { type: Number, min: 1 },
      updatedAt: { type: Date },
      updatedBy: { type: String, default: '' },
    },
    shippingMethods: {
      type: [String],
      default: undefined,
    },
  },
  { timestamps: true, minimize: false, collection: 'settings' }
);

export default mongoose.model<ISettingsDoc>('Settings', SettingsSchema);
