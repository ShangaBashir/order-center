import mongoose, { Schema, Document } from 'mongoose';

export type MemberTransactionType = 'Gift' | 'Cash Payment' | 'Manual Deduction';
export type MemberCashPaymentMode = 'partial' | 'full' | '';

export interface IMemberTransaction extends Document {
  transactionId: string;
  clientRequestId?: string;
  memberId: string;
  memberName: string;
  memberEmail: string;
  type: MemberTransactionType;
  paymentMode: MemberCashPaymentMode;
  amount: number;
  currency: string;
  note: string;
  balanceBefore: number;
  balanceAfter: number;
  adminId: string;
  adminName: string;
  createdAt: Date;
  updatedAt: Date;
}

const MemberTransactionSchema: Schema = new Schema(
  {
    transactionId: { type: String, required: true, unique: true, index: true },
    clientRequestId: { type: String, unique: true, sparse: true, index: true },
    memberId: { type: String, required: true, index: true },
    memberName: { type: String, required: true },
    memberEmail: { type: String, default: '' },
    type: {
      type: String,
      enum: ['Gift', 'Cash Payment', 'Manual Deduction'],
      required: true,
      index: true,
    },
    paymentMode: {
      type: String,
      enum: ['partial', 'full', ''],
      default: '',
    },
    amount: { type: Number, required: true, min: 1 },
    currency: { type: String, default: 'IQD' },
    note: { type: String, default: '' },
    balanceBefore: { type: Number, required: true },
    balanceAfter: { type: Number, required: true },
    adminId: { type: String, required: true },
    adminName: { type: String, required: true },
  },
  { timestamps: true }
);

export default mongoose.model<IMemberTransaction>('MemberTransaction', MemberTransactionSchema);
