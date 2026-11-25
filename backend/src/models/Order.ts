import mongoose from 'mongoose';

export interface IStatusHistory {
  status: string;
  date: Date;
  note?: string;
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
  quantity: number;
  productPrice: number;
  shippingFee: number;
  totalPrice: number;
  currency: string;
  originCountry: string;
  destinationCountry: string;
  shippingMethod: string;
  trackingNumber?: string;
  estimatedDelivery?: string;
  approximateDeliveryDate?: string;
  status: string;
  statusHistory: IStatusHistory[];
  notes?: string;
  exchangeRate?: number;
  createdAt?: Date;
  updatedAt?: Date;
}

const statusHistorySchema = new mongoose.Schema({
  status: { type: String, required: true },
  date: { type: Date, default: Date.now },
  note: { type: String, default: '' },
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
  quantity: { type: Number, default: 1 },
  productPrice: { type: Number, required: true, default: 0 },
  shippingFee: { type: Number, default: 0 },
  totalPrice: { type: Number, required: true, default: 0 },
  currency: { type: String, default: 'USD' },
  originCountry: { type: String, default: 'China' },
  destinationCountry: { type: String, default: 'Iraq' },
  shippingMethod: { type: String, default: 'Express Air' },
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
  notes: { type: String, default: '' },
  // USD->IQD rate used when the order was saved (optional; older orders do not have it)
  exchangeRate: { type: Number, min: 1 },
}, { timestamps: true });

export default mongoose.model<IOrder & mongoose.Document>('Order', orderSchema);
