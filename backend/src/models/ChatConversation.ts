import mongoose from 'mongoose';

const participantSchema = new mongoose.Schema({
  userId: { type: String, required: true },
  name: { type: String, required: true },
  email: { type: String, required: true },
  role: { type: String, required: true },
}, { _id: false });

const chatConversationSchema = new mongoose.Schema({
  conversationKey: { type: String, required: true, unique: true },
  roomType: { type: String, enum: ['general', 'private_member', 'direct'], default: 'direct' },
  ownerMemberId: { type: String, default: '' },
  participants: { type: [participantSchema], default: [] },
  participantIds: { type: [String], index: true, default: [] },
  lastMessageText: { type: String, default: '' },
  lastMessageAt: { type: Date },
  lastSenderId: { type: String, default: '' },
  unreadCounts: { type: mongoose.Schema.Types.Mixed, default: {} },
}, { timestamps: true });

export default mongoose.model('ChatConversation', chatConversationSchema);
