import mongoose from 'mongoose';

const adminTaskLogSchema = new mongoose.Schema(
  {
    action: { type: String, required: true },
    status: { type: String, default: '' },
    actorId: { type: String, required: true },
    actorName: { type: String, required: true },
    actorRole: { type: String, required: true },
    note: { type: String, default: '' },
    timestamp: { type: Date, default: Date.now },
  },
  { _id: false }
);

const adminTaskSchema = new mongoose.Schema(
  {
    taskCode: { type: String, required: true, unique: true },
    title: { type: String, required: true },
    description: { type: String, default: '' },
    priority: { type: String, enum: ['Low', 'Normal', 'High', 'Urgent'], default: 'Normal' },
    status: { type: String, enum: ['Pending', 'In Progress', 'Completed', 'Cancelled'], default: 'Pending' },
    dueDate: { type: String, default: '' },
    assignedStaffId: { type: String, required: true },
    assignedStaffName: { type: String, required: true },
    assignedStaffEmail: { type: String, default: '' },
    createdById: { type: String, required: true },
    createdByName: { type: String, required: true },
    completedAt: { type: Date, default: null },
    activityLog: { type: [adminTaskLogSchema], default: [] },
  },
  { timestamps: true }
);

export default mongoose.model('AdminTask', adminTaskSchema);
