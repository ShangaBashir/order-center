import mongoose, { Schema, Document } from 'mongoose';

export type MemberFinancialNotificationType =
  | 'COMMISSION'
  | 'GIFT'
  | 'DEDUCTION'
  | 'FULL_PAYMENT';

export type MemberFinancialNotificationStatus = 'pending' | 'sent' | 'failed' | 'skipped';
export type MemberFinancialNotificationChannel = 'linked_whatsapp' | 'whatsapp_cloud' | 'none';

export interface IMemberFinancialWhatsAppLog {
  _id?: string;
  eventKey: string;
  messageType: MemberFinancialNotificationType;
  transactionId: string;
  orderCode: string;
  memberId: string;
  memberName: string;
  recipientPhone: string;
  channel: MemberFinancialNotificationChannel;
  status: MemberFinancialNotificationStatus;
  whatsappMessageId: string;
  senderPhone: string;
  templateName: string;
  errorCode: string;
  errorMessage: string;
  triggeredBy: string;
  sentAt: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface IMemberFinancialWhatsAppLogDoc extends Omit<IMemberFinancialWhatsAppLog, '_id'>, Document {}

const MemberFinancialWhatsAppLogSchema = new Schema(
  {
    eventKey: { type: String, required: true, unique: true, index: true },
    messageType: {
      type: String,
      enum: ['COMMISSION', 'GIFT', 'DEDUCTION', 'FULL_PAYMENT'],
      required: true,
      index: true,
    },
    transactionId: { type: String, required: true, index: true },
    orderCode: { type: String, default: '' },
    memberId: { type: String, required: true, index: true },
    memberName: { type: String, default: '' },
    recipientPhone: { type: String, default: '' },
    channel: {
      type: String,
      enum: ['linked_whatsapp', 'whatsapp_cloud', 'none'],
      default: 'none',
    },
    status: {
      type: String,
      enum: ['pending', 'sent', 'failed', 'skipped'],
      default: 'pending',
      index: true,
    },
    whatsappMessageId: { type: String, default: '' },
    senderPhone: { type: String, default: '' },
    templateName: { type: String, default: '' },
    errorCode: { type: String, default: '' },
    errorMessage: { type: String, default: '' },
    triggeredBy: { type: String, default: '' },
    sentAt: { type: String, default: '' },
  },
  { timestamps: true }
);

export default mongoose.model<IMemberFinancialWhatsAppLogDoc>(
  'MemberFinancialWhatsAppLog',
  MemberFinancialWhatsAppLogSchema
);
