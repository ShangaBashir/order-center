import mongoose from 'mongoose';

export type WhatsAppDeliveryStatus =
  | 'pending'
  | 'accepted'
  | 'sent'
  | 'delivered'
  | 'read'
  | 'failed';

export interface IWhatsAppStatusEvent {
  status: WhatsAppDeliveryStatus;
  timestamp: string;
  errorCode?: string;
  errorMessage?: string;
}

export interface IWhatsAppLog {
  _id?: string;
  invoiceId: string;
  invoiceDbId: string;
  customerId: string;
  customerName: string;
  recipientPhone: string;
  whatsappMessageId: string;
  mediaId: string;
  filename: string;
  messageType: 'document' | 'template';
  templateName: string;
  status: WhatsAppDeliveryStatus;
  errorCode: string;
  errorMessage: string;
  sentBy: string;
  sentAt: string;
  statusHistory: IWhatsAppStatusEvent[];
  createdAt?: Date | string;
  updatedAt?: Date | string;
}

const statusEventSchema = new mongoose.Schema(
  {
    status: {
      type: String,
      enum: ['pending', 'accepted', 'sent', 'delivered', 'read', 'failed'],
      required: true,
    },
    timestamp: { type: String, required: true },
    errorCode: { type: String, default: '' },
    errorMessage: { type: String, default: '' },
  },
  { _id: false }
);

const whatsAppLogSchema = new mongoose.Schema(
  {
    invoiceId: { type: String, required: true, index: true },
    invoiceDbId: { type: String, default: '', index: true },
    customerId: { type: String, default: '', index: true },
    customerName: { type: String, default: '' },
    recipientPhone: { type: String, required: true },
    whatsappMessageId: { type: String, default: '', index: true },
    mediaId: { type: String, default: '' },
    filename: { type: String, default: '' },
    messageType: { type: String, enum: ['document', 'template'], default: 'document' },
    templateName: { type: String, default: '' },
    status: {
      type: String,
      enum: ['pending', 'accepted', 'sent', 'delivered', 'read', 'failed'],
      default: 'pending',
      index: true,
    },
    errorCode: { type: String, default: '' },
    errorMessage: { type: String, default: '' },
    sentBy: { type: String, default: '' },
    sentAt: { type: String, required: true },
    statusHistory: { type: [statusEventSchema], default: [] },
  },
  { timestamps: true }
);

export default mongoose.model<IWhatsAppLog & mongoose.Document>('WhatsAppLog', whatsAppLogSchema);
