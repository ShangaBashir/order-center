import mongoose from 'mongoose';

const pendingVerificationSchema = new mongoose.Schema(
  {
    email: { type: String, required: true },
    code: { type: String, required: true },
    expiresAt: { type: Date, required: true },
  },
  { _id: false }
);

const memberSettingsSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, unique: true, default: 'default' },
    senderEmail: { type: String, required: true, default: 'Wazhamyassin98@gmail.com' },
    senderEmailVerified: { type: Boolean, default: true },
    rewardPerOrder: { type: Number, required: true, default: 5000 },
    notifyOnTaskAccepted: { type: Boolean, default: true },
    notifyOnTaskResponseSubmitted: { type: Boolean, default: true },
    notifyOnTaskResponseUpdated: { type: Boolean, default: true },
    reminderCooldownMinutes: { type: Number, default: 30, min: 1, max: 1440 },
    pendingEmailVerification: { type: pendingVerificationSchema, default: null },
    updatedBy: { type: String, default: '' },
  },
  { timestamps: true }
);

export default mongoose.model('MemberSettings', memberSettingsSchema);
