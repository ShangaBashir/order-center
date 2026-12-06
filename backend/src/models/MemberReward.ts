import mongoose from 'mongoose';

const memberRewardSchema = new mongoose.Schema({
  orderId: { type: String, required: true, unique: true },
  orderCode: { type: String, required: true },
  memberId: { type: String, required: true, index: true },
  memberName: { type: String, required: true },
  memberEmail: { type: String, required: true },
  amount: { type: Number, required: true, default: 5000 },
  currency: { type: String, default: 'IQD' },
  month: { type: String, required: true, index: true },
  approvedById: { type: String, required: true },
  approvedByName: { type: String, required: true },
  approvedAt: { type: Date, required: true, default: Date.now },
}, { timestamps: true });

export default mongoose.model('MemberReward', memberRewardSchema);
