import mongoose from 'mongoose';

export type MemberOrderNotificationStatus = 'pending' | 'sent' | 'failed' | 'skipped';
export type MemberOrderNotificationChannel = 'linked_whatsapp' | 'whatsapp_cloud' | 'none';

export interface IMemberOrderWhatsAppLog {
  _id?: string;
  eventKey: string;
  orderId: string;
  orderCode: string;
  memberId: string;
  memberName: string;
  recipientPhone: string;
  channel: MemberOrderNotificationChannel;
  status: MemberOrderNotificationStatus;
  whatsappMessageId: string;
  senderPhone: string;
  templateName: string;
  errorCode: string;
  errorMessage: string;
  triggeredBy: string;
  sentAt: string;
  createdAt?: Date | string;
  updatedAt?: Date | string;
}

const memberOrderWhatsAppLogSchema = new mongoose.Schema(
  {
    eventKey: { type: String, required: true, unique: true, index: true },
    orderId: { type: String, required: true, index: true },
    orderCode: { type: String, required: true, index: true },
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

export default mongoose.model<IMemberOrderWhatsAppLog & mongoose.Document>(
  'MemberOrderWhatsAppLog',
  memberOrderWhatsAppLogSchema
);
