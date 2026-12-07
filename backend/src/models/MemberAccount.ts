import mongoose from 'mongoose';

const memberAccountSchema = new mongoose.Schema({
  name: { type: String, required: true },
  email: { type: String, required: true, unique: true },
  password: { type: String, required: true },
  phone: { type: String, default: '' },
  role: { type: String, enum: ['admin', 'staff', 'member'], default: 'member' },
  isActive: { type: Boolean, default: true },
  createdBy: { type: String, default: '' },
}, { timestamps: true });

export default mongoose.model('MemberAccount', memberAccountSchema);
