import mongoose from 'mongoose';

export interface ICustomer {
  _id?: string;
  customerId: string;
  name: string;
  phone: string;
  secondaryPhone?: string;
  email?: string;
  address: string;
  notes?: string;
  accountPassword?: string;
  archived?: boolean;
  archivedAt?: Date;
  createdAt?: Date;
  updatedAt?: Date;
}

const customerSchema = new mongoose.Schema({
  customerId: { type: String, required: true, unique: true, index: true },
  name: { type: String, required: true },
  phone: { type: String, required: true },
  secondaryPhone: { type: String, default: '' },
  email: { type: String, default: '' },
  address: { type: String, required: true },
  notes: { type: String, default: '' },
  accountPassword: { type: String, default: '' },
  // Archived customers keep their orders and linked accounts; they are only marked as no longer active
  archived: { type: Boolean, default: false },
  archivedAt: { type: Date },
}, { timestamps: true });

export default mongoose.model<ICustomer & mongoose.Document>('Customer', customerSchema);
