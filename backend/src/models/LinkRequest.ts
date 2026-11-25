import mongoose from 'mongoose';

// A signed-in user asks to connect a Customer ID to their account; an admin approves or rejects it.
const linkRequestSchema = new mongoose.Schema({
  userId: { type: String, required: true, index: true },
  email: { type: String, default: '' },
  name: { type: String, default: '' },
  phone: { type: String, default: '' },
  requestedCustomerId: { type: String, required: true },
  // Extra signal for the admin only (not proof): the account phone / email matched the customer record
  phoneMatches: { type: Boolean, default: false },
  emailMatches: { type: Boolean, default: false },
  status: { type: String, enum: ['pending', 'approved', 'rejected', 'cancelled'], default: 'pending', index: true },
  decidedAt: { type: Date },
  decidedBy: { type: String, default: '' },
  note: { type: String, default: '' },
}, { timestamps: true, collection: 'linkrequests' });

// At most one pending request per user (the database enforces it, also under parallel requests)
linkRequestSchema.index(
  { userId: 1 },
  { unique: true, partialFilterExpression: { status: 'pending' }, name: 'one_pending_per_user' }
);

export default mongoose.model('LinkRequest', linkRequestSchema);
