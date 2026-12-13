import mongoose from 'mongoose';

export type OrderNotificationStatus = 'pending' | 'sent' | 'failed';
export type OrderNotificationChannel = 'linked_whatsapp' | 'whatsapp_cloud' | 'none';

export interface IOrderStatusNotificationLog {
  _id?: string;
  eventId: string;
  orderId: string;
  orderDbId: string;
  customerId: string;
  customerName: string;
  recipientPhone: string;
  previousStatus: string;
  newStatus: string;
  channel: OrderNotificationChannel;
  status: OrderNotificationStatus;
  whatsappMessageId: string;
  senderPhone: string;
  templateName: string;
  errorCode: string;
  errorMessage: string;
  triggeredBy: string;
  statusUpdatedAt: string;
  sentAt: string;
  createdAt?: Date | string;
  updatedAt?: Date | string;
}

const orderStatusNotificationLogSchema = new mongoose.Schema(
  {
    eventId: { type: String, required: true, unique: true, index: true },
    orderId: { type: String, required: true, index: true },
    orderDbId: { type: String, default: '', index: true },
    customerId: { type: String, default: '', index: true },
    customerName: { type: String, default: '' },
    recipientPhone: { type: String, default: '' },
    previousStatus: { type: String, required: true },
    newStatus: { type: String, required: true },
    channel: {
      type: String,
      enum: ['linked_whatsapp', 'whatsapp_cloud', 'none'],
      default: 'none',
    },
    status: {
      type: String,
      enum: ['pending', 'sent', 'failed'],
      default: 'pending',
      index: true,
    },
    whatsappMessageId: { type: String, default: '' },
    senderPhone: { type: String, default: '' },
    templateName: { type: String, default: '' },
    errorCode: { type: String, default: '' },
    errorMessage: { type: String, default: '' },
    triggeredBy: { type: String, default: '' },
    statusUpdatedAt: { type: String, required: true },
    sentAt: { type: String, default: '' },
  },
  { timestamps: true }
);

export default mongoose.model<IOrderStatusNotificationLog & mongoose.Document>(
  'OrderStatusNotificationLog',
  orderStatusNotificationLogSchema
);
