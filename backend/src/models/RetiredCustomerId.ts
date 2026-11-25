import mongoose from 'mongoose';

// Customer IDs of deleted customers. New Customer IDs are never taken from this list, so an old ID
// (printed on labels, saved in a customer's account, written on old orders) never points to someone else.
const retiredCustomerIdSchema = new mongoose.Schema({
  customerId: { type: String, required: true, unique: true },
  name: { type: String, default: '' },
  deletedBy: { type: String, default: '' },
}, { timestamps: true, collection: 'retiredcustomerids' });

export default mongoose.model('RetiredCustomerId', retiredCustomerIdSchema);
