import mongoose from 'mongoose';

const submittedFormSchema = new mongoose.Schema({
  price: { type: Number, required: true },
  weight: { type: Number, required: true },
  cbm: { type: Number, required: true },
  note: { type: String, default: '' },
  customerName: { type: String, default: '' },
  customerPhone: { type: String, default: '' },
  productTitle: { type: String, default: '' },
  quantity: { type: Number, default: 1 },
  trackingCode: { type: String, default: '' },
  amount: { type: Number, default: 0 },
  currency: { type: String, default: 'IQD' },
  deliveryAddress: { type: String, default: '' },
  completionNotes: { type: String, default: '' },
  proofImage: { type: String, default: '' },
}, { _id: false });

const activityLogSchema = new mongoose.Schema({
  action: { type: String, required: true },
  status: { type: String, required: true },
  actorId: { type: String, required: true },
  actorName: { type: String, required: true },
  actorRole: { type: String, required: true },
  note: { type: String, default: '' },
  timestamp: { type: Date, default: Date.now },
}, { _id: false });

const memberOrderSchema = new mongoose.Schema({
  orderCode: { type: String, required: true, unique: true },
  photo: { type: String, default: '' },
  link: { type: String, default: '' },
  note: { type: String, default: '' },
  contactName: { type: String, default: '' },
  contactPhone: { type: String, default: '' },
  socialMediaLink: { type: String, default: '' },
  assignedMemberId: { type: String, default: '', index: true },
  assignedMemberName: { type: String, default: '' },
  assignedMemberEmail: { type: String, default: '' },
  createdById: { type: String, required: true },
  createdByName: { type: String, required: true },
  createdByRole: { type: String, required: true },
  status: {
    type: String,
    enum: ['Pending', 'Accepted', 'Submitted', 'Completed', 'Cancelled'],
    default: 'Pending',
    index: true,
  },
  acceptedById: { type: String, default: '', index: true },
  acceptedByName: { type: String, default: '' },
  acceptedByEmail: { type: String, default: '' },
  acceptedAt: { type: Date },
  submittedForm: { type: submittedFormSchema, default: undefined },
  submittedAt: { type: Date },
  allowResubmit: { type: Boolean, default: false },
  reviewedById: { type: String, default: '' },
  reviewedByName: { type: String, default: '' },
  reviewedAt: { type: Date },
  completedAt: { type: Date },
  cancelledAt: { type: Date },
  cancellationReason: { type: String, default: '' },
  rewardAmount: { type: Number, default: 0 },
  rewardGranted: { type: Boolean, default: false },
  rewardMonth: { type: String, default: '' },
  activityLog: { type: [activityLogSchema], default: [] },
}, { timestamps: true });

export default mongoose.model('MemberOrder', memberOrderSchema);
