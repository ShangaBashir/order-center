import fs from 'fs';
import mongoose from 'mongoose';
import path from 'path';

export type MemberOrderStatus = 'Pending' | 'Accepted' | 'Submitted' | 'Completed' | 'Cancelled';

export interface MemberOrderSubmittedForm {
  price: number;
  weight: number;
  cbm: number;
  note?: string;
  customerName?: string;
  customerPhone?: string;
  productTitle?: string;
  quantity?: number;
  trackingCode?: string;
  amount?: number;
  currency?: string;
  deliveryAddress?: string;
  completionNotes?: string;
  proofImage?: string;
  supplierName?: string;
  supplierLink?: string;
  shippingInfo?: string;
  specifications?: string;
}

export interface MemberOrderEditHistoryEntry {
  id: string;
  target: 'request' | 'submission';
  orderId: string;
  orderCode: string;
  editedById: string;
  editedByName: string;
  editedByRole: string;
  modifiedFields: string[];
  previousValues: Record<string, any>;
  updatedValues: Record<string, any>;
  editedAt: string;
  note?: string;
}

export interface MemberOrderActivity {
  action: string;
  status: string;
  actorId: string;
  actorName: string;
  actorRole: string;
  note?: string;
  timestamp: string;
}

export interface MemberOrderVoiceInstruction {
  id: string;
  orderId: string;
  orderCode: string;
  filename: string;
  originalName: string;
  mimeType: string;
  extension: string;
  sizeBytes: number;
  durationSeconds: number;
  uploadedById: string;
  uploadedByName: string;
  uploadedByRole: string;
  createdAt: string;
  updatedAt: string;
}

export interface MemberOrderData {
  _id: string;
  orderCode: string;
  photo: string;
  additionalPhotos?: string[];
  productName?: string;
  specifications?: string;
  quantity?: number;
  link: string;
  note: string;
  contactName?: string;
  contactPhone?: string;
  socialMediaLink?: string;
  assignedMemberId: string;
  assignedMemberName: string;
  assignedMemberEmail: string;
  createdById: string;
  createdByName: string;
  createdByRole: string;
  status: MemberOrderStatus;
  acceptedById: string;
  acceptedByName: string;
  acceptedByEmail: string;
  acceptedAt?: string;
  submittedForm?: MemberOrderSubmittedForm;
  submittedAt?: string;
  allowResubmit: boolean;
  reviewedById: string;
  reviewedByName: string;
  reviewedAt?: string;
  completedAt?: string;
  cancelledAt?: string;
  cancellationReason: string;
  adminReleaseNote?: string;
  adminReleasedFromMemberId?: string;
  adminReleasedFromMemberName?: string;
  adminReleasedByName?: string;
  adminReleasedAt?: string;
  adminCancelCountsByMember?: Record<string, number>;
  reclaimedById?: string;
  reclaimedByName?: string;
  reclaimedByRole?: string;
  reclaimedAt?: string;
  reclaimedFromMemberId?: string;
  reclaimedFromMemberName?: string;
  reclaimNote?: string;
  isSold?: boolean;
  soldAt?: string;
  soldById?: string;
  soldByName?: string;
  soldRewardAmount?: number;
  rewardAmount: number;
  rewardGranted: boolean;
  rewardMonth: string;
  editVersion?: number;
  lastEditedAt?: string;
  lastEditedById?: string;
  lastEditedByName?: string;
  lastEditedByRole?: string;
  lastEditedTarget?: 'request' | 'submission' | '';
  requestUpdatedFlag?: boolean;
  requestUpdatedAt?: string;
  submissionUpdatedFlag?: boolean;
  submissionUpdatedAt?: string;
  responseReviewState?: 'none' | 'submitted' | 'reviewed' | 'updated';
  responseSubmittedAt?: string;
  responseUpdatedAt?: string;
  responseReviewedAt?: string | null;
  responseReviewedById?: string;
  responseReviewedByName?: string;
  editHistory?: MemberOrderEditHistoryEntry[];
  voiceInstructions?: MemberOrderVoiceInstruction[];
  activityLog: MemberOrderActivity[];
  createdAt: string;
  updatedAt: string;
}

export interface MemberRewardData {
  _id: string;
  orderId: string;
  orderCode: string;
  memberId: string;
  memberName: string;
  memberEmail: string;
  amount: number;
  currency: string;
  month: string;
  approvedById: string;
  approvedByName: string;
  approvedAt: string;
  createdAt: string;
}

export interface MemberTransactionData {
  _id: string;
  transactionId: string;
  clientRequestId?: string;
  memberId: string;
  memberName: string;
  memberEmail: string;
  type: 'Gift' | 'Cash Payment' | 'Manual Deduction';
  paymentMode: 'partial' | 'full' | '';
  amount: number;
  currency: string;
  note: string;
  balanceBefore: number;
  balanceAfter: number;
  adminId: string;
  adminName: string;
  createdAt: string;
  updatedAt: string;
}

export interface ChatParticipant {
  userId: string;
  name: string;
  email: string;
  role: string;
}

export interface ChatConversationData {
  _id: string;
  conversationKey: string;
  roomType?: 'general' | 'private_member' | 'direct';
  ownerMemberId?: string;
  participants: ChatParticipant[];
  participantIds: string[];
  lastMessageText: string;
  lastMessageAt: string;
  lastSenderId: string;
  unreadCounts: Record<string, number>;
  createdAt: string;
  updatedAt: string;
}

export interface ChatMessageData {
  _id: string;
  conversationId: string;
  senderId: string;
  senderName: string;
  senderEmail: string;
  senderRole: string;
  recipientId: string;
  messageType?: 'text' | 'audio';
  text: string;
  audioData?: string;
  audioDuration?: number;
  readBy: string[];
  createdAt: string;
}

export interface MemberAccountData {
  _id: string;
  name: string;
  email: string;
  password: string;
  phone: string;
  role: 'admin' | 'staff' | 'member' | 'admin_staff';
  jobTitle?: string;
  permissions?: Record<string, boolean>;
  isActive: boolean;
  lastLoginAt?: string;
  createdBy?: string;
  createdAt: string;
  updatedAt: string;
}

export interface MemberSettingsData {
  senderEmail: string;
  senderEmailVerified: boolean;
  rewardPerOrder: number;
  notifyOnTaskAccepted: boolean;
  notifyOnTaskResponseSubmitted: boolean;
  notifyOnTaskResponseUpdated: boolean;
  reminderCooldownMinutes?: number;
  pendingEmailVerification?: {
    email: string;
    code: string;
    expiresAt: string;
  } | null;
  updatedBy?: string;
  updatedAt: string;
}

class MemberStore {
  private accounts: MemberAccountData[] = [];
  private orders: MemberOrderData[] = [];
  private rewards: MemberRewardData[] = [];
  private transactions: MemberTransactionData[] = [];
  private conversations: ChatConversationData[] = [];
  private messages: ChatMessageData[] = [];
  private settings: MemberSettingsData;

  private dataDir = path.join(__dirname, '..', 'data');
  private accountsPath = path.join(this.dataDir, 'memberAccounts.json');
  private ordersPath = path.join(this.dataDir, 'memberOrders.json');
  private rewardsPath = path.join(this.dataDir, 'memberRewards.json');
  private transactionsPath = path.join(this.dataDir, 'memberTransactions.json');
  private conversationsPath = path.join(this.dataDir, 'chatConversations.json');
  private messagesPath = path.join(this.dataDir, 'chatMessages.json');
  private settingsPath = path.join(this.dataDir, 'memberSettings.json');

  constructor() {
    this.accounts = this.loadJson<MemberAccountData[]>(this.accountsPath, []);
    this.orders = this.loadJson<MemberOrderData[]>(this.ordersPath, []);
    this.rewards = this.loadJson<MemberRewardData[]>(this.rewardsPath, []);
    this.transactions = this.loadJson<MemberTransactionData[]>(this.transactionsPath, []);
    this.conversations = this.loadJson<ChatConversationData[]>(this.conversationsPath, []);
    this.messages = this.loadJson<ChatMessageData[]>(this.messagesPath, []);
    this.settings = this.loadJson<MemberSettingsData>(this.settingsPath, {
      senderEmail: 'Wazhamyassin98@gmail.com',
      senderEmailVerified: true,
      rewardPerOrder: 5000,
      notifyOnTaskAccepted: true,
      notifyOnTaskResponseSubmitted: true,
      notifyOnTaskResponseUpdated: true,
      reminderCooldownMinutes: 30,
      pendingEmailVerification: null,
      updatedBy: '',
      updatedAt: new Date().toISOString(),
    });
  }

  private loadJson<T>(filePath: string, fallback: T): T {
    try {
      if (fs.existsSync(filePath)) {
        const raw = fs.readFileSync(filePath, 'utf8');
        return JSON.parse(raw) as T;
      }
    } catch (err) {
      console.warn(`Could not read ${filePath}, starting empty:`, err);
    }
    return fallback;
  }

  private saveJson(filePath: string, data: unknown): void {
    // Local development without MongoDB only: with MongoDB connected nothing is written to disk
    if (mongoose.connection.readyState === 1) return;
    try {
      if (!fs.existsSync(this.dataDir)) {
        fs.mkdirSync(this.dataDir, { recursive: true });
      }
      fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
    } catch (err) {
      console.error(`Failed to save ${filePath}:`, err);
    }
  }

  // ---- Member & Staff Accounts (Separate from Website Customers) ----
  public getAllAccounts(): MemberAccountData[] {
    return [...this.accounts];
  }

  public findAccountById(id: string): MemberAccountData | null {
    if (!id) return null;
    return this.accounts.find(a => a._id === id) || null;
  }

  public findAccountByEmail(email: string): MemberAccountData | null {
    const clean = email.trim().toLowerCase();
    return this.accounts.find(a => a.email.toLowerCase() === clean) || null;
  }

  public addAccount(input: Omit<MemberAccountData, '_id' | 'createdAt' | 'updatedAt'>): MemberAccountData {
    const now = new Date().toISOString();
    const created: MemberAccountData = {
      ...input,
      _id: `macc_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      createdAt: now,
      updatedAt: now,
    };
    this.accounts.push(created);
    this.saveJson(this.accountsPath, this.accounts);
    return created;
  }

  public updateAccount(id: string, update: Partial<MemberAccountData>): MemberAccountData | null {
    const idx = this.accounts.findIndex(a => a._id === id);
    if (idx === -1) return null;
    this.accounts[idx] = {
      ...this.accounts[idx],
      ...update,
      updatedAt: new Date().toISOString(),
    };
    this.saveJson(this.accountsPath, this.accounts);
    return this.accounts[idx];
  }

  public deleteAccount(id: string): boolean {
    const idx = this.accounts.findIndex(a => a._id === id);
    if (idx === -1) return false;
    this.accounts.splice(idx, 1);
    this.saveJson(this.accountsPath, this.accounts);
    return true;
  }

  // ---- Member Orders ----
  public getAllOrders(): MemberOrderData[] {
    return [...this.orders].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }

  public getOrderById(id: string): MemberOrderData | null {
    return this.orders.find(o => o._id === id || o.orderCode === id) || null;
  }

  public createOrder(input: Omit<MemberOrderData, '_id' | 'orderCode' | 'createdAt' | 'updatedAt'>): MemberOrderData {
    const now = new Date().toISOString();
    const year = new Date().getFullYear();
    const seq = this.orders.length + 1;
    const orderCode = `MO-${year}-${String(seq).padStart(5, '0')}`;
    const existingCodes = new Set(this.orders.map(o => o.orderCode));
    let finalCode = orderCode;
    let counter = seq;
    while (existingCodes.has(finalCode)) {
      counter += 1;
      finalCode = `MO-${year}-${String(counter).padStart(5, '0')}`;
    }

    const created: MemberOrderData = {
      ...input,
      _id: `mord_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      orderCode: finalCode,
      createdAt: now,
      updatedAt: now,
    };
    this.orders.unshift(created);
    this.saveJson(this.ordersPath, this.orders);
    return created;
  }

  public updateOrder(id: string, updater: (order: MemberOrderData) => MemberOrderData): MemberOrderData | null {
    const idx = this.orders.findIndex(o => o._id === id || o.orderCode === id);
    if (idx === -1) return null;
    const updated = updater({ ...this.orders[idx] });
    updated.updatedAt = new Date().toISOString();
    this.orders[idx] = updated;
    this.saveJson(this.ordersPath, this.orders);
    return updated;
  }

  public deleteOrder(id: string): MemberOrderData | null {
    const idx = this.orders.findIndex(o => o._id === id || o.orderCode === id);
    if (idx === -1) return null;
    const [removed] = this.orders.splice(idx, 1);
    this.saveJson(this.ordersPath, this.orders);

    // Clean up any reward transaction linked to the deleted order
    const prevRewardCount = this.rewards.length;
    this.rewards = this.rewards.filter(r => r.orderId !== removed._id);
    if (this.rewards.length !== prevRewardCount) {
      this.saveJson(this.rewardsPath, this.rewards);
    }
    return removed;
  }

  // ---- Member Rewards ----
  public getAllRewards(): MemberRewardData[] {
    return [...this.rewards].sort((a, b) => new Date(b.approvedAt).getTime() - new Date(a.approvedAt).getTime());
  }

  public hasRewardForOrder(orderId: string): boolean {
    return this.rewards.some(r => r.orderId === orderId);
  }

  public addRewardOnce(input: Omit<MemberRewardData, '_id' | 'createdAt'>): MemberRewardData | null {
    if (this.hasRewardForOrder(input.orderId)) {
      return null;
    }
    const created: MemberRewardData = {
      ...input,
      _id: `mrwd_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      createdAt: new Date().toISOString(),
    };
    this.rewards.unshift(created);
    this.saveJson(this.rewardsPath, this.rewards);
    return created;
  }

  public updateCurrentMonthRewards(currentMonth: string, newAmount: number): { updatedRewards: number; updatedOrders: number } {
    const extractMonth = (iso?: string) => {
      const d = iso ? new Date(iso) : new Date();
      if (Number.isNaN(d.getTime())) return '';
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    };

    let updatedRewards = 0;
    this.rewards = this.rewards.map(r => {
      const m = r.month || extractMonth(r.approvedAt);
      if (m === currentMonth && r.amount !== newAmount) {
        updatedRewards += 1;
        return { ...r, amount: newAmount };
      }
      return r;
    });
    if (updatedRewards > 0) {
      this.saveJson(this.rewardsPath, this.rewards);
    }

    let updatedOrders = 0;
    const nowIso = new Date().toISOString();
    this.orders = this.orders.map(o => {
      if (o.status !== 'Completed') return o;
      const m = o.rewardMonth || extractMonth(o.completedAt || o.createdAt);
      if (m === currentMonth && o.rewardAmount !== newAmount) {
        updatedOrders += 1;
        return { ...o, rewardAmount: newAmount, updatedAt: nowIso };
      }
      return o;
    });
    if (updatedOrders > 0) {
      this.saveJson(this.ordersPath, this.orders);
    }

    return { updatedRewards, updatedOrders };
  }

  // ---- Member Financial Transactions (Gifts / Bonuses & Cash Payments) ----
  public getAllTransactions(): MemberTransactionData[] {
    return [...this.transactions].sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
  }

  public getTransactionsByMember(memberId: string): MemberTransactionData[] {
    return this.getAllTransactions().filter(t => String(t.memberId) === String(memberId));
  }

  public findTransactionByClientRequestId(clientRequestId: string): MemberTransactionData | null {
    if (!clientRequestId) return null;
    return this.transactions.find(t => t.clientRequestId === clientRequestId) || null;
  }

  public addTransaction(
    input: Omit<MemberTransactionData, '_id' | 'transactionId' | 'createdAt' | 'updatedAt'> & {
      transactionId?: string;
      createdAt?: string;
    }
  ): MemberTransactionData {
    const now = input.createdAt || new Date().toISOString();
    const year = new Date(now).getFullYear();
    const existingCount = this.transactions.length;
    let seq = existingCount + 1;
    let txId = input.transactionId || `MTX-${year}-${String(seq).padStart(5, '0')}`;
    while (this.transactions.some(t => t.transactionId === txId)) {
      seq += 1;
      txId = `MTX-${year}-${String(seq).padStart(5, '0')}`;
    }

    const record: MemberTransactionData = {
      ...input,
      _id: `mtx_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      transactionId: txId,
      createdAt: now,
      updatedAt: now,
    };
    this.transactions.unshift(record);
    this.saveJson(this.transactionsPath, this.transactions);
    return record;
  }

  // ---- Chat Conversations & Messages ----
  public getConversationsForUser(userId: string): ChatConversationData[] {
    return this.conversations
      .filter(c => c.participantIds.includes(userId))
      .sort((a, b) => {
        const tA = a.lastMessageAt ? new Date(a.lastMessageAt).getTime() : new Date(a.createdAt).getTime();
        const tB = b.lastMessageAt ? new Date(b.lastMessageAt).getTime() : new Date(b.createdAt).getTime();
        return tB - tA;
      });
  }

  public getConversationById(id: string): ChatConversationData | null {
    return this.conversations.find(c => c._id === id) || null;
  }

  public getAllConversations(): ChatConversationData[] {
    return [...this.conversations].sort((a, b) => {
      const tA = a.lastMessageAt ? new Date(a.lastMessageAt).getTime() : new Date(a.createdAt).getTime();
      const tB = b.lastMessageAt ? new Date(b.lastMessageAt).getTime() : new Date(b.createdAt).getTime();
      return tB - tA;
    });
  }

  public findOrCreateRoomByKey(
    conversationKey: string,
    roomType: 'general' | 'private_member' | 'direct',
    participants: ChatParticipant[],
    ownerMemberId = ''
  ): ChatConversationData {
    const existing = this.conversations.find(c => c.conversationKey === conversationKey);
    if (existing) {
      existing.participants = participants;
      existing.participantIds = participants.map(p => String(p.userId));
      existing.roomType = roomType;
      existing.ownerMemberId = ownerMemberId;
      this.saveJson(this.conversationsPath, this.conversations);
      return existing;
    }
    const now = new Date().toISOString();
    const unreadCounts: Record<string, number> = {};
    participants.forEach(p => { unreadCounts[String(p.userId)] = 0; });

    const created: ChatConversationData = {
      _id: `conv_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      conversationKey,
      roomType,
      ownerMemberId,
      participants,
      participantIds: participants.map(p => String(p.userId)),
      lastMessageText: '',
      lastMessageAt: now,
      lastSenderId: '',
      unreadCounts,
      createdAt: now,
      updatedAt: now,
    };
    this.conversations.unshift(created);
    this.saveJson(this.conversationsPath, this.conversations);
    return created;
  }

  public findOrCreateConversation(participants: ChatParticipant[]): ChatConversationData {
    const sortedIds = participants.map(p => String(p.userId)).sort();
    const conversationKey = sortedIds.join('__');
    const existing = this.conversations.find(c => c.conversationKey === conversationKey);
    if (existing) {
      // Keep participant names/emails fresh
      existing.participants = participants;
      this.saveJson(this.conversationsPath, this.conversations);
      return existing;
    }
    const now = new Date().toISOString();
    const unreadCounts: Record<string, number> = {};
    sortedIds.forEach(id => { unreadCounts[id] = 0; });

    const created: ChatConversationData = {
      _id: `conv_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      conversationKey,
      participants,
      participantIds: sortedIds,
      lastMessageText: '',
      lastMessageAt: now,
      lastSenderId: '',
      unreadCounts,
      createdAt: now,
      updatedAt: now,
    };
    this.conversations.unshift(created);
    this.saveJson(this.conversationsPath, this.conversations);
    return created;
  }

  public getMessagesForConversation(conversationId: string): ChatMessageData[] {
    return this.messages
      .filter(m => m.conversationId === conversationId)
      .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
  }

  public addMessage(input: Omit<ChatMessageData, '_id' | 'createdAt'>): { message: ChatMessageData; conversation: ChatConversationData | null } {
    const now = new Date().toISOString();
    const msg: ChatMessageData = {
      ...input,
      _id: `cmsg_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      createdAt: now,
    };
    this.messages.push(msg);
    this.saveJson(this.messagesPath, this.messages);

    const conv = this.conversations.find(c => c._id === input.conversationId) || null;
    if (conv) {
      conv.lastMessageText = input.messageType === 'audio' ? 'Voice message' : input.text;
      conv.lastMessageAt = now;
      conv.lastSenderId = input.senderId;
      conv.updatedAt = now;
      if (!conv.unreadCounts) conv.unreadCounts = {};
      if (conv.roomType === 'general') {
        conv.participantIds.forEach(pid => {
          if (pid !== input.senderId) {
            conv.unreadCounts[pid] = (conv.unreadCounts[pid] || 0) + 1;
          }
        });
      } else if (conv.roomType === 'private_member') {
        conv.participantIds.forEach(pid => {
          if (pid !== input.senderId) {
            conv.unreadCounts[pid] = (conv.unreadCounts[pid] || 0) + 1;
          }
        });
      } else {
        conv.unreadCounts[input.recipientId] = (conv.unreadCounts[input.recipientId] || 0) + 1;
      }
      conv.unreadCounts[input.senderId] = 0;
      this.saveJson(this.conversationsPath, this.conversations);
    }

    return { message: msg, conversation: conv };
  }

  public markConversationRead(conversationId: string, userId: string): ChatConversationData | null {
    const conv = this.conversations.find(c => c._id === conversationId) || null;
    if (!conv) return null;
    if (!conv.unreadCounts) conv.unreadCounts = {};
    conv.unreadCounts[userId] = 0;
    this.saveJson(this.conversationsPath, this.conversations);

    let changed = false;
    this.messages.forEach(m => {
      if (m.conversationId === conversationId && !m.readBy.includes(userId)) {
        m.readBy.push(userId);
        changed = true;
      }
    });
    if (changed) {
      this.saveJson(this.messagesPath, this.messages);
    }
    return conv;
  }

  public getSettings(): MemberSettingsData {
    return {
      senderEmail: this.settings.senderEmail || 'Wazhamyassin98@gmail.com',
      senderEmailVerified: this.settings.senderEmailVerified !== false,
      rewardPerOrder: Number.isFinite(Number(this.settings.rewardPerOrder))
        ? Number(this.settings.rewardPerOrder)
        : 5000,
      notifyOnTaskAccepted: this.settings.notifyOnTaskAccepted !== false,
      notifyOnTaskResponseSubmitted: this.settings.notifyOnTaskResponseSubmitted !== false,
      notifyOnTaskResponseUpdated: this.settings.notifyOnTaskResponseUpdated !== false,
      reminderCooldownMinutes: Number.isFinite(Number(this.settings.reminderCooldownMinutes)) && Number(this.settings.reminderCooldownMinutes) >= 1
        ? Math.min(1440, Math.round(Number(this.settings.reminderCooldownMinutes)))
        : 30,
      pendingEmailVerification: this.settings.pendingEmailVerification || null,
      updatedBy: this.settings.updatedBy || '',
      updatedAt: this.settings.updatedAt || new Date().toISOString(),
    };
  }

  public updateSettings(patch: Partial<MemberSettingsData>): MemberSettingsData {
    this.settings = {
      ...this.getSettings(),
      ...patch,
      updatedAt: new Date().toISOString(),
    };
    this.saveJson(this.settingsPath, this.settings);
    return this.getSettings();
  }
}

export const memberStore = new MemberStore();
