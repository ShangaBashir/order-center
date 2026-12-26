import mongoose from 'mongoose';

export interface IStatusHistory {
  status: string;
  date: Date;
  note?: string;
}

export interface IOrderAdditionalExpense {
  id: string;
  orderId: string;
  amountUsd: number;
  amountIqd: number;
  exchangeRate: number;
  sourceCurrency: 'USD' | 'IQD';
  note?: string;
  clientRequestId?: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface IOrderExpenseAuditEntry {
  id: string;
  action: 'created' | 'updated' | 'deleted';
  expenseId: string;
  orderId: string;
  amountUsd: number;
  amountIqd: number;
  exchangeRate: number;
  sourceCurrency: 'USD' | 'IQD';
  note?: string;
  performedBy: string;
  performedAt: string;
}

export interface IOrderProductItem {
  productName: string;
  productUrl?: string;
  productImage?: string;
  quantity: number;
  shippingWeightKg?: number;
  costPriceUsd: number;
  costPriceIqd: number;
  costExchangeRate?: number;
  costSourceCurrency?: 'USD' | 'IQD';
  sellingPriceUsd: number;
  sellingPriceIqd: number;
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
  shippingFee: number;
  shippingFeeIqd: number;
  discountUsd: number;
  discountIqd: number;
  discountExchangeRate?: number;
  discountSourceCurrency?: 'USD' | 'IQD';
  totalPrice: number;
  totalPriceIqd: number;
}

export interface IOrder {
  _id?: string;
  orderId: string;
  customerId?: string;
  clientRequestId?: string;
  customerName: string;
  phone: string;
  email?: string;
  address: string;
  productName: string;
  productUrl?: string;
  productImage?: string;
  items?: IOrderProductItem[];
  quantity: number;
  productPrice: number;
  shippingWeightKg?: number;
  shippingFee: number;
  shippingFeeIqd?: number;
  shippingExchangeRate?: number;
  shippingSourceCurrency?: 'USD' | 'IQD';
  // Cost Shipping Fee (Admin-only)
  costShippingFeeUsd?: number;
  costShippingFeeIqd?: number;
  costShippingExchangeRate?: number;
  costShippingSourceCurrency?: 'USD' | 'IQD';
  // Sell Shipping Fee
  sellShippingFeeUsd?: number;
  sellShippingFeeIqd?: number;
  sellShippingExchangeRate?: number;
  sellShippingSourceCurrency?: 'USD' | 'IQD';
  totalPrice: number;
  totalPriceIqd?: number;
  currency: string;
  // Independent dual-currency monetary sections
  costPriceUsd?: number;
  costPriceIqd?: number;
  costExchangeRate?: number;
  costFullAmount?: boolean;
  costSourceCurrency?: 'USD' | 'IQD';
  sellingPriceUsd?: number;
  sellingPriceIqd?: number;
  sellingExchangeRate?: number;
  sellingFullAmount?: boolean;
  sellingSourceCurrency?: 'USD' | 'IQD';
  discountUsd?: number;
  discountIqd?: number;
  discountExchangeRate?: number;
  discountFullAmount?: boolean;
  discountSourceCurrency?: 'USD' | 'IQD';
  originCountry?: string;
  destinationCountry?: string;
  shippingMethod?: string;
  trackingNumber?: string;
  estimatedDelivery?: string;
  approximateDeliveryDate?: string;
  status: string;
  statusHistory: IStatusHistory[];
  customerNote?: string;
  internalNote?: string;
  notes?: string;
  exchangeRate?: number;
  // Admin-only Additional Expenses (NEVER exposed to customers, customer invoices, or WhatsApp)
  additionalExpenses?: IOrderAdditionalExpense[];
  additionalExpensesAudit?: IOrderExpenseAuditEntry[];
  createdAt?: Date;
  updatedAt?: Date;
}

const statusHistorySchema = new mongoose.Schema({
  status: { type: String, required: true },
  date: { type: Date, default: Date.now },
  note: { type: String, default: '' },
}, { _id: false });

const orderAdditionalExpenseSchema = new mongoose.Schema({
  id: { type: String, required: true },
  orderId: { type: String, required: true },
  amountUsd: { type: Number, required: true, min: 0 },
  amountIqd: { type: Number, required: true, min: 0 },
  exchangeRate: { type: Number, required: true, min: 1 },
  sourceCurrency: { type: String, enum: ['USD', 'IQD'], default: 'USD' },
  note: { type: String, default: '' },
  clientRequestId: { type: String, default: '' },
  createdBy: { type: String, default: 'admin' },
  createdAt: { type: String, required: true },
  updatedAt: { type: String, required: true },
}, { _id: false });

const orderExpenseAuditSchema = new mongoose.Schema({
  id: { type: String, required: true },
  action: { type: String, enum: ['created', 'updated', 'deleted'], required: true },
  expenseId: { type: String, required: true },
  orderId: { type: String, required: true },
  amountUsd: { type: Number, required: true, min: 0 },
  amountIqd: { type: Number, required: true, min: 0 },
  exchangeRate: { type: Number, required: true, min: 1 },
  sourceCurrency: { type: String, enum: ['USD', 'IQD'], default: 'USD' },
  note: { type: String, default: '' },
  performedBy: { type: String, default: 'admin' },
  performedAt: { type: String, required: true },
}, { _id: false });

const orderProductItemSchema = new mongoose.Schema({
  productName: { type: String, required: true, trim: true },
  productUrl: { type: String, default: '' },
  productImage: { type: String, default: '' },
  quantity: { type: Number, default: 1, min: 1 },
  shippingWeightKg: { type: Number, default: 0, min: 0 },
  costPriceUsd: { type: Number, default: 0, min: 0 },
  costPriceIqd: { type: Number, default: 0, min: 0 },
  costExchangeRate: { type: Number, min: 1 },
  costSourceCurrency: { type: String, enum: ['USD', 'IQD'], default: 'USD' },
  sellingPriceUsd: { type: Number, default: 0, min: 0 },
  sellingPriceIqd: { type: Number, default: 0, min: 0 },
  sellingExchangeRate: { type: Number, min: 1 },
  sellingSourceCurrency: { type: String, enum: ['USD', 'IQD'], default: 'USD' },
  costShippingFeeUsd: { type: Number, default: 0, min: 0 },
  costShippingFeeIqd: { type: Number, default: 0, min: 0 },
  costShippingExchangeRate: { type: Number, min: 1 },
  costShippingSourceCurrency: { type: String, enum: ['USD', 'IQD'], default: 'USD' },
  sellShippingFeeUsd: { type: Number, default: 0, min: 0 },
  sellShippingFeeIqd: { type: Number, default: 0, min: 0 },
  sellShippingExchangeRate: { type: Number, min: 1 },
  sellShippingSourceCurrency: { type: String, enum: ['USD', 'IQD'], default: 'USD' },
  shippingFee: { type: Number, default: 0, min: 0 },
  shippingFeeIqd: { type: Number, default: 0, min: 0 },
  discountUsd: { type: Number, default: 0, min: 0 },
  discountIqd: { type: Number, default: 0, min: 0 },
  discountExchangeRate: { type: Number, min: 1 },
  discountSourceCurrency: { type: String, enum: ['USD', 'IQD'], default: 'USD' },
  totalPrice: { type: Number, default: 0, min: 0 },
  totalPriceIqd: { type: Number, default: 0, min: 0 },
}, { _id: false });

const orderSchema = new mongoose.Schema({
  orderId: { type: String, required: true, unique: true, index: true },
  customerId: { type: String, default: '', index: true },
  // Set by the admin form so a repeated submission returns the first order instead of a duplicate
  // Unique + sparse: two parallel submissions of the same form cannot both be saved (orders without it are not indexed)
  clientRequestId: { type: String, index: { unique: true, sparse: true } },
  customerName: { type: String, required: true },
  phone: { type: String, required: true },
  email: { type: String, default: '' },
  address: { type: String, required: true },
  productName: { type: String, required: true },
  productUrl: { type: String, default: '' },
  productImage: { type: String, default: '' },
  items: { type: [orderProductItemSchema], default: undefined },
  quantity: { type: Number, default: 1 },
  productPrice: { type: Number, required: true, default: 0, min: 0 },
  shippingWeightKg: { type: Number, default: 0, min: 0 },
  shippingFee: { type: Number, default: 0, min: 0 },
  shippingFeeIqd: { type: Number, default: 0, min: 0 },
  shippingExchangeRate: { type: Number, min: 1 },
  shippingSourceCurrency: { type: String, enum: ['USD', 'IQD'], default: 'USD' },
  // Cost Shipping Fee (Admin-only)
  costShippingFeeUsd: { type: Number, default: 0, min: 0 },
  costShippingFeeIqd: { type: Number, default: 0, min: 0 },
  costShippingExchangeRate: { type: Number, min: 1 },
  costShippingSourceCurrency: { type: String, enum: ['USD', 'IQD'], default: 'USD' },
  // Sell Shipping Fee
  sellShippingFeeUsd: { type: Number, default: 0, min: 0 },
  sellShippingFeeIqd: { type: Number, default: 0, min: 0 },
  sellShippingExchangeRate: { type: Number, min: 1 },
  sellShippingSourceCurrency: { type: String, enum: ['USD', 'IQD'], default: 'USD' },
  totalPrice: { type: Number, required: true, default: 0, min: 0 },
  totalPriceIqd: { type: Number, default: 0, min: 0 },
  currency: { type: String, default: 'USD' },
  // Product Cost Price (Admin-only)
  costPriceUsd: { type: Number, default: 0, min: 0 },
  costPriceIqd: { type: Number, default: 0, min: 0 },
  costExchangeRate: { type: Number, min: 1 },
  costFullAmount: { type: Boolean, default: true },
  costSourceCurrency: { type: String, enum: ['USD', 'IQD'], default: 'USD' },
  // Product Selling Price
  sellingPriceUsd: { type: Number, default: 0, min: 0 },
  sellingPriceIqd: { type: Number, default: 0, min: 0 },
  sellingExchangeRate: { type: Number, min: 1 },
  sellingFullAmount: { type: Boolean, default: true },
  sellingSourceCurrency: { type: String, enum: ['USD', 'IQD'], default: 'USD' },
  // Discount
  discountUsd: { type: Number, default: 0, min: 0 },
  discountIqd: { type: Number, default: 0, min: 0 },
  discountExchangeRate: { type: Number, min: 1 },
  discountFullAmount: { type: Boolean, default: true },
  discountSourceCurrency: { type: String, enum: ['USD', 'IQD'], default: 'USD' },
  originCountry: { type: String, default: '' },
  destinationCountry: { type: String, default: '' },
  shippingMethod: { type: String, default: '' },
  trackingNumber: { type: String, default: '' },
  estimatedDelivery: { type: String, default: '' },
  approximateDeliveryDate: { type: String, default: '' },
  status: {
    type: String,
    enum: [
      'Purchased',
      'Received in Warehouse',
      'In Office',
      'Dispatched from Warehouse',
      'Arrived',
      'Done',
      'Canceled'
    ],
    default: 'Purchased'
  },
  statusHistory: [statusHistorySchema],
  customerNote: { type: String, default: '' },
  internalNote: { type: String, default: '' },
  notes: { type: String, default: '' },
  // USD->IQD rate used when the order was saved (optional; older orders do not have it)
  exchangeRate: { type: Number, min: 1 },
  // Admin-only Additional Expenses (isolated from customer-facing invoices & APIs)
  additionalExpenses: { type: [orderAdditionalExpenseSchema], default: [] },
  additionalExpensesAudit: { type: [orderExpenseAuditSchema], default: [] },
}, { timestamps: true });

export default mongoose.model<IOrder & mongoose.Document>('Order', orderSchema);
