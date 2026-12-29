import mongoose from 'mongoose';

export interface IInvoiceItem {
  sourceOrderId?: string;
  productName: string;
  quantity: number;
  unitPriceUsd: number;
  unitPriceIqd: number;
  totalUsd: number;
  totalIqd: number;
  // Optional internal pricing fields for manually added invoice product rows (same mechanism as Add Order)
  shippingWeightKg?: number;
  costPriceUsd?: number;
  costPriceIqd?: number;
  costExchangeRate?: number;
  costSourceCurrency?: 'USD' | 'IQD';
  sellingPriceUsd?: number;
  sellingPriceIqd?: number;
  sellingExchangeRate?: number;
  sellingSourceCurrency?: 'USD' | 'IQD';
  costShippingFeeUsd?: number;
  costShippingFeeIqd?: number;
  costShippingExchangeRate?: number;
  costShippingSourceCurrency?: 'USD' | 'IQD';
  sellShippingFeeUsd?: number;
  sellShippingFeeIqd?: number;
  sellShippingExchangeRate?: number;
  sellShippingSourceCurrency?: 'USD' | 'IQD';
  shippingFee?: number;
  shippingFeeIqd?: number;
  discountUsd?: number;
  discountIqd?: number;
  discountExchangeRate?: number;
  discountSourceCurrency?: 'USD' | 'IQD';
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

export interface IInvoiceRefundEntry {
  id: string;
  refundRef: string; // Sequential reference e.g. REF-2026-0001
  amountUsd: number;
  amountIqd: number;
  exchangeRate: number; // Manual USD/IQD exchange rate (internal Admin record only)
  reason: string; // Customer-visible refund reason (e.g. Missing Item)
  refundedAt: string; // ISO date-time string
  adminNote: string; // Internal admin-only note (never shown on customer A4 invoice)
  adminId?: string;
  adminName?: string;
  clientRequestId?: string;
}

export interface IInvoiceApprovalPlacement {
  widthPx: number;
  offsetX: number;
  offsetY: number;
}

export interface IInvoiceApproval {
  stampApplied: boolean;
  signatureApplied: boolean;
  stampVersionId: string | null;
  signatureVersionId: string | null;
  stampAppliedBy?: string;
  stampAppliedByName?: string;
  stampAppliedAt?: string | null;
  signatureAppliedBy?: string;
  signatureAppliedByName?: string;
  signatureAppliedAt?: string | null;
  revisionId?: string;
  stampPlacement?: IInvoiceApprovalPlacement;
  signaturePlacement?: IInvoiceApprovalPlacement;
  invalidatedDueToModification?: boolean;
  invalidatedAt?: string | null;
  invalidatedReason?: string;
  previousRevisionId?: string;
}

export interface IInvoiceApprovalHistoryEntry {
  id: string;
  action:
    | 'apply_stamp'
    | 'remove_stamp'
    | 'apply_signature'
    | 'remove_signature'
    | 'auto_invalidated_on_edit';
  revisionId: string;
  previousRevisionId?: string;
  stampVersionId?: string | null;
  signatureVersionId?: string | null;
  performedBy: string;
  performedByName: string;
  performedAt: string;
  note?: string;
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
  refunds?: IInvoiceRefundEntry[];
  totalRefundedUsd?: number;
  totalRefundedIqd?: number;
  pdfShareToken?: string;
  notes: string;
  revisionId?: string;
  approval?: IInvoiceApproval;
  approvalHistory?: IInvoiceApprovalHistoryEntry[];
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
    shippingWeightKg: { type: Number, min: 0 },
    costPriceUsd: { type: Number, min: 0 },
    costPriceIqd: { type: Number, min: 0 },
    costExchangeRate: { type: Number, min: 1 },
    costSourceCurrency: { type: String, enum: ['USD', 'IQD'] },
    sellingPriceUsd: { type: Number, min: 0 },
    sellingPriceIqd: { type: Number, min: 0 },
    sellingExchangeRate: { type: Number, min: 1 },
    sellingSourceCurrency: { type: String, enum: ['USD', 'IQD'] },
    costShippingFeeUsd: { type: Number, min: 0 },
    costShippingFeeIqd: { type: Number, min: 0 },
    costShippingExchangeRate: { type: Number, min: 1 },
    costShippingSourceCurrency: { type: String, enum: ['USD', 'IQD'] },
    sellShippingFeeUsd: { type: Number, min: 0 },
    sellShippingFeeIqd: { type: Number, min: 0 },
    sellShippingExchangeRate: { type: Number, min: 1 },
    sellShippingSourceCurrency: { type: String, enum: ['USD', 'IQD'] },
    shippingFee: { type: Number, min: 0 },
    shippingFeeIqd: { type: Number, min: 0 },
    discountUsd: { type: Number, min: 0 },
    discountIqd: { type: Number, min: 0 },
    discountExchangeRate: { type: Number, min: 1 },
    discountSourceCurrency: { type: String, enum: ['USD', 'IQD'] },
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
    paymentMethod: { type: String, default: '', trim: true },
    recordedBy: { type: String, default: '', trim: true },
    adminNote: { type: String, default: '', trim: true },
  },
  { _id: false }
);

const invoiceRefundEntrySchema = new mongoose.Schema(
  {
    id: { type: String, required: true, trim: true },
    refundRef: { type: String, required: true, trim: true },
    amountUsd: { type: Number, required: true, min: 0.01 },
    amountIqd: { type: Number, required: true, min: 0, default: 0 },
    exchangeRate: { type: Number, required: true, min: 1, default: 1500 },
    reason: { type: String, required: true, trim: true },
    refundedAt: { type: String, required: true, trim: true },
    adminNote: { type: String, default: '', trim: true },
    adminId: { type: String, default: '', trim: true },
    adminName: { type: String, default: '', trim: true },
    clientRequestId: { type: String, default: '', trim: true },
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
    refunds: { type: [invoiceRefundEntrySchema], default: [] },
    totalRefundedUsd: { type: Number, default: 0, min: 0 },
    totalRefundedIqd: { type: Number, default: 0, min: 0 },
    pdfShareToken: { type: String, default: '', index: true },
    notes: { type: String, default: '' },
    revisionId: { type: String, default: '' },
    approval: {
      stampApplied: { type: Boolean, default: false },
      signatureApplied: { type: Boolean, default: false },
      stampVersionId: { type: String, default: null },
      signatureVersionId: { type: String, default: null },
      stampAppliedBy: { type: String, default: '' },
      stampAppliedByName: { type: String, default: '' },
      stampAppliedAt: { type: String, default: null },
      signatureAppliedBy: { type: String, default: '' },
      signatureAppliedByName: { type: String, default: '' },
      signatureAppliedAt: { type: String, default: null },
      revisionId: { type: String, default: '' },
      stampPlacement: {
        widthPx: { type: Number },
        offsetX: { type: Number },
        offsetY: { type: Number },
      },
      signaturePlacement: {
        widthPx: { type: Number },
        offsetX: { type: Number },
        offsetY: { type: Number },
      },
      invalidatedDueToModification: { type: Boolean, default: false },
      invalidatedAt: { type: String, default: null },
      invalidatedReason: { type: String, default: '' },
      previousRevisionId: { type: String, default: '' },
    },
    approvalHistory: {
      type: [
        new mongoose.Schema(
          {
            id: { type: String, required: true },
            action: { type: String, required: true },
            revisionId: { type: String, default: '' },
            previousRevisionId: { type: String, default: '' },
            stampVersionId: { type: String, default: null },
            signatureVersionId: { type: String, default: null },
            performedBy: { type: String, default: '' },
            performedByName: { type: String, default: '' },
            performedAt: { type: String, required: true },
            note: { type: String, default: '' },
          },
          { _id: false }
        ),
      ],
      default: [],
    },
  },
  { timestamps: true }
);

export default mongoose.model<IInvoice & mongoose.Document>('Invoice', invoiceSchema);
