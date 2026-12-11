import mongoose from 'mongoose';

export interface IInvoiceItem {
  sourceOrderId?: string;
  productName: string;
  quantity: number;
  unitPriceUsd: number;
  unitPriceIqd: number;
  totalUsd: number;
  totalIqd: number;
}

export interface IInvoicePaymentEntry {
  id: string;
  paymentType: 'partial' | 'full';
  amountUsd: number;
  amountIqd: number;
  exchangeRate: number;
  paidAt: string; // ISO date-time string
  adminNote: string; // Internal admin-only note (never shown on customer invoice)
}

export interface IInvoice {
  _id?: string;
  invoiceId: string; // 6 digits: YYMM + sequential invoice number starting from 01 (e.g. 261201, 261202)
  invoiceDate: string; // YYYY-MM-DD
  customerId?: string;
  customerName: string;
  customerPhone: string;
  customerAddress: string;
  exchangeRate: number;
  items: IInvoiceItem[];
  subtotalUsd: number;
  subtotalIqd: number;
  discountUsd: number;
  discountIqd: number;
  advancePaymentUsd: number;
  advancePaymentIqd: number;
  remainingBalanceUsd: number;
  remainingBalanceIqd: number;
  paymentMode?: 'partial' | 'full';
  payments?: IInvoicePaymentEntry[];
  pdfShareToken?: string;
  notes: string;
  createdAt?: Date | string;
  updatedAt?: Date | string;
}

const invoiceItemSchema = new mongoose.Schema(
  {
    sourceOrderId: { type: String, default: '', trim: true },
    productName: { type: String, required: true, trim: true },
    quantity: { type: Number, required: true, min: 0.001, default: 1 },
    unitPriceUsd: { type: Number, required: true, min: 0, default: 0 },
    unitPriceIqd: { type: Number, required: true, min: 0, default: 0 },
    totalUsd: { type: Number, required: true, min: 0, default: 0 },
    totalIqd: { type: Number, required: true, min: 0, default: 0 },
  },
  { _id: false }
);

const invoicePaymentEntrySchema = new mongoose.Schema(
  {
    id: { type: String, required: true, trim: true },
    paymentType: { type: String, enum: ['partial', 'full'], default: 'partial' },
    amountUsd: { type: Number, required: true, min: 0, default: 0 },
    amountIqd: { type: Number, required: true, min: 0, default: 0 },
    exchangeRate: { type: Number, required: true, min: 1, default: 1500 },
    paidAt: { type: String, required: true, trim: true },
    adminNote: { type: String, default: '', trim: true },
  },
  { _id: false }
);

const invoiceSchema = new mongoose.Schema(
  {
    // 6-digit YYMM + invoice sequence number (01, 02, 03...)
    invoiceId: { type: String, required: true, index: true },
    invoiceDate: { type: String, required: true },
    customerId: { type: String, default: '' },
    customerName: { type: String, required: true, trim: true },
    customerPhone: { type: String, default: '', trim: true },
    customerAddress: { type: String, default: '', trim: true },
    exchangeRate: { type: Number, required: true, min: 1, default: 1500 },
    items: { type: [invoiceItemSchema], default: [] },
    subtotalUsd: { type: Number, default: 0, min: 0 },
    subtotalIqd: { type: Number, default: 0, min: 0 },
    discountUsd: { type: Number, default: 0, min: 0 },
    discountIqd: { type: Number, default: 0, min: 0 },
    advancePaymentUsd: { type: Number, default: 0, min: 0 },
    advancePaymentIqd: { type: Number, default: 0, min: 0 },
    remainingBalanceUsd: { type: Number, default: 0 },
    remainingBalanceIqd: { type: Number, default: 0 },
    paymentMode: { type: String, enum: ['partial', 'full'], default: 'partial' },
    payments: { type: [invoicePaymentEntrySchema], default: [] },
    pdfShareToken: { type: String, default: '', index: true },
    notes: { type: String, default: '' },
  },
  { timestamps: true }
);

export default mongoose.model<IInvoice & mongoose.Document>('Invoice', invoiceSchema);
