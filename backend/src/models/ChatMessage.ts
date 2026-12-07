import mongoose from 'mongoose';

const chatMessageSchema = new mongoose.Schema({
  conversationId: { type: String, required: true, index: true },
  senderId: { type: String, required: true },
  senderName: { type: String, required: true },
  senderEmail: { type: String, required: true },
  senderRole: { type: String, required: true },
  recipientId: { type: String, default: '', index: true },
  messageType: { type: String, enum: ['text', 'audio'], default: 'text' },
  text: { type: String, default: '' },
  audioData: { type: String, default: '' },
  audioDuration: { type: Number, default: 0 },
  readBy: { type: [String], default: [] },
}, { timestamps: true });

export default mongoose.model('ChatMessage', chatMessageSchema);
