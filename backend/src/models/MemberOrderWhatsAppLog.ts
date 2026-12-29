import mongoose from 'mongoose';

export type MemberOrderNotificationStatus = 'pending' | 'queued' | 'sent' | 'delivered' | 'failed' | 'skipped';
export type MemberOrderNotificationChannel = 'linked_whatsapp' | 'whatsapp_cloud' | 'none';
export type MemberOrderNotificationType =
  | 'new_order'
  | 'task_reminder'
  | 'order_request_updated'
  | 'task_reassigned_new'
  | 'task_reassigned_previous'
  | 'submission_updated'
  | 'admin_activity';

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
  notificationType?: MemberOrderNotificationType | string;
  messageContent?: string;
  adminId?: string;
  adminName?: string;
  senderRole?: string;
  failureReason?: string;
  retryCount?: number;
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
      enum: ['pending', 'queued', 'sent', 'delivered', 'failed', 'skipped'],
      default: 'pending',
      index: true,
    },
    notificationType: { type: String, default: 'new_order', index: true },
    messageContent: { type: String, default: '' },
    adminId: { type: String, default: '' },
    adminName: { type: String, default: '' },
    senderRole: { type: String, default: '' },
    failureReason: { type: String, default: '' },
    retryCount: { type: Number, default: 0 },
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
