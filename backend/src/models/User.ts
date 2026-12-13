
import mongoose from 'mongoose';

const userSchema = new mongoose.Schema({
  name: { type: String, required: true },
  email: { type: String, required: true, unique: true },
  password: { type: String, required: true },
  savedPasswordEnc: { type: String, default: '' },
  phone: { type: String, default: '' },
  role: { type: String, enum: ['user', 'admin', 'customer', 'staff', 'member'], default: 'user' },
  isActive: { type: Boolean, default: true },
  createdBy: { type: String, default: '' },
  isCustomer: { type: Boolean, default: false },
  customerId: { type: String, default: '' },
  resetPasswordCode: { type: String, default: '' },
  resetPasswordExpires: { type: Date },
  // Order IDs this account has claimed (see POST /api/orders/claim)
  claimedOrders: { type: [String], default: [] },
}, { timestamps: true });

export default mongoose.model('User', userSchema);
