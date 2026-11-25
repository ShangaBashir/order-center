import mongoose, { Schema, Document } from 'mongoose';

// One saved copy of the website content, taken just before a save, reset or restore replaced it,
// so a bad change can be undone from Admin -> Website Content -> Version history.
export interface IWebsiteContentHistoryDoc extends Document {
  contentKey: string;
  data: any;
  action: string; // what replaced this version: 'save' | 'reset' | 'restore'
  adminEmail: string;
  createdAt: Date;
}

const WebsiteContentHistorySchema: Schema = new Schema(
  {
    contentKey: { type: String, required: true, default: 'main_website_content', index: true },
    data: { type: Schema.Types.Mixed, required: true },
    action: { type: String, default: 'save' },
    adminEmail: { type: String, default: '' },
  },
  { timestamps: { createdAt: true, updatedAt: false }, collection: 'websitecontent_history', minimize: false }
);

export default mongoose.model<IWebsiteContentHistoryDoc>('WebsiteContentHistory', WebsiteContentHistorySchema);
