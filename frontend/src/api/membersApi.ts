import axios from 'axios';
import {
  DashboardAccount,
  MemberOrder,
  MemberOrderSubmittedForm,
  MemberDashboardResponse,
  AdminMembersDashboardResponse,
  MemberDetailResponse,
  MemberFinancialSummary,
  MemberFinancialTransaction,
  ChatConversation,
  ChatMessage,
  MemberSettingsResponse,
} from '../types';

const API_BASE_URL = import.meta.env.VITE_API_URL || '/api';

const memberHttp = axios.create({
  baseURL: API_BASE_URL,
  timeout: 15000,
  headers: {
    'Content-Type': 'application/json',
  },
});

memberHttp.interceptors.request.use((config) => {
  const token = localStorage.getItem('ordercenter_admin_token');
  if (token && config.headers) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

memberHttp.interceptors.response.use(
  (res) => res,
  (error) => {
    const status = error?.response?.status;
    const path = typeof window !== 'undefined' ? window.location.pathname : '';
    if (status === 401 && path.startsWith('/admin') && path !== '/admin/login') {
      localStorage.removeItem('ordercenter_admin_token');
      localStorage.removeItem('ordercenter_admin_user');
    }
    return Promise.reject(error);
  }
);

const extractError = (err: any, fallback: string) =>
  new Error(err?.response?.data?.message || err?.message || fallback);

export const membersApi = {
  // ---- User / Member / Staff Accounts ----
  async listUsers(role?: 'member' | 'staff' | 'admin'): Promise<DashboardAccount[]> {
    try {
      const res = await memberHttp.get<DashboardAccount[]>('/members/users', {
        params: role ? { role } : undefined,
      });
      return res.data;
    } catch (err) {
      throw extractError(err, 'Failed to fetch accounts');
    }
  },

  async createUser(payload: {
    name: string;
    email: string;
    password: string;
    phone?: string;
    role: 'member' | 'staff' | 'admin';
  }): Promise<DashboardAccount> {
    try {
      const res = await memberHttp.post<DashboardAccount>('/members/users', payload);
      return res.data;
    } catch (err) {
      throw extractError(err, 'Failed to create account');
    }
  },

  async updateUser(
    id: string,
    payload: {
      name?: string;
      email?: string;
      phone?: string;
      role?: 'member' | 'staff' | 'admin';
      isActive?: boolean;
      password?: string;
    }
  ): Promise<DashboardAccount> {
    try {
      const res = await memberHttp.patch<DashboardAccount>(`/members/users/${encodeURIComponent(id)}`, payload);
      return res.data;
    } catch (err) {
      throw extractError(err, 'Failed to update account');
    }
  },

  async deleteUser(id: string): Promise<void> {
    try {
      await memberHttp.delete(`/members/users/${encodeURIComponent(id)}`);
    } catch (err) {
      throw extractError(err, 'Failed to delete account');
    }
  },

  // ---- Members Dashboard & Earnings ----
  async getDashboard(month?: string): Promise<MemberDashboardResponse | AdminMembersDashboardResponse> {
    try {
      const res = await memberHttp.get('/member-orders/dashboard', {
        params: month ? { month } : undefined,
      });
      return res.data;
    } catch (err) {
      throw extractError(err, 'Failed to load members dashboard');
    }
  },

  async getMemberDetail(memberId: string, params?: { month?: string; status?: string }): Promise<MemberDetailResponse> {
    try {
      const res = await memberHttp.get<MemberDetailResponse>(`/member-orders/members/${encodeURIComponent(memberId)}`, {
        params,
      });
      return res.data;
    } catch (err) {
      throw extractError(err, 'Failed to load member details');
    }
  },

  async addMemberGift(
    memberId: string,
    payload: { amount: number; note: string; currency?: string; clientRequestId?: string }
  ): Promise<{
    duplicate?: boolean;
    message: string;
    transaction: MemberFinancialTransaction;
    financialSummary: MemberFinancialSummary;
  }> {
    try {
      const res = await memberHttp.post(
        `/member-orders/members/${encodeURIComponent(memberId)}/gift`,
        payload
      );
      return res.data;
    } catch (err) {
      throw extractError(err, 'Failed to add gift/bonus');
    }
  },

  async recordMemberCashPayment(
    memberId: string,
    payload: {
      mode: 'partial' | 'full';
      amount?: number;
      note?: string;
      currency?: string;
      clientRequestId?: string;
    }
  ): Promise<{
    duplicate?: boolean;
    message: string;
    transaction: MemberFinancialTransaction;
    financialSummary: MemberFinancialSummary;
  }> {
    try {
      const res = await memberHttp.post(
        `/member-orders/members/${encodeURIComponent(memberId)}/cash-payment`,
        payload
      );
      return res.data;
    } catch (err) {
      throw extractError(err, 'Failed to record cash payment');
    }
  },

  async deductMemberBalance(
    memberId: string,
    payload: {
      amount: number;
      note: string;
      currency?: string;
      clientRequestId?: string;
    }
  ): Promise<{
    duplicate?: boolean;
    message: string;
    transaction: MemberFinancialTransaction;
    financialSummary: MemberFinancialSummary;
  }> {
    try {
      const res = await memberHttp.post(
        `/member-orders/members/${encodeURIComponent(memberId)}/deduction`,
        payload
      );
      return res.data;
    } catch (err) {
      throw extractError(err, 'Failed to deduct balance');
    }
  },

  // ---- Member Orders ----
  async listOrders(params?: { status?: string; memberId?: string; month?: string; search?: string }): Promise<MemberOrder[]> {
    try {
      const res = await memberHttp.get<MemberOrder[]>('/member-orders', { params });
      return res.data;
    } catch (err) {
      throw extractError(err, 'Failed to load orders');
    }
  },

  async getOrder(id: string): Promise<MemberOrder> {
    try {
      const res = await memberHttp.get<MemberOrder>(`/member-orders/${encodeURIComponent(id)}`);
      return res.data;
    } catch (err) {
      throw extractError(err, 'Failed to load order details');
    }
  },

  async markOrderReviewed(id: string): Promise<{ message: string; order: MemberOrder }> {
    try {
      const res = await memberHttp.post<{ message: string; order: MemberOrder }>(
        `/member-orders/${encodeURIComponent(id)}/mark-reviewed`
      );
      return res.data;
    } catch (err) {
      throw extractError(err, 'Failed to mark response as reviewed');
    }
  },

  async createOrder(payload: {
    photo: string;
    additionalPhotos?: string[];
    productName?: string;
    specifications?: string;
    quantity?: number;
    link?: string;
    note: string;
    contactName?: string;
    contactPhone?: string;
    socialMediaLink?: string;
    assignedMemberId?: string;
  }): Promise<MemberOrder> {
    try {
      const res = await memberHttp.post<MemberOrder>('/member-orders', payload);
      return res.data;
    } catch (err) {
      throw extractError(err, 'Failed to create order');
    }
  },

  async editOrderRequest(
    id: string,
    payload: {
      photo?: string;
      additionalPhotos?: string[];
      productName?: string;
      specifications?: string;
      quantity?: number;
      link?: string;
      note?: string;
      contactName?: string;
      contactPhone?: string;
      socialMediaLink?: string;
      expectedVersion?: number;
      controlledCorrection?: boolean;
    }
  ): Promise<{
    message: string;
    noChanges?: boolean;
    modifiedFields?: string[];
    order: MemberOrder;
    notification?: any;
  }> {
    try {
      const res = await memberHttp.put(`/member-orders/${encodeURIComponent(id)}/request`, payload);
      return res.data;
    } catch (err: any) {
      const e: any = extractError(err, 'Failed to update order request');
      e.code = err?.response?.data?.code || '';
      e.status = err?.response?.status;
      throw e;
    }
  },

  async editMemberSubmission(
    id: string,
    payload: {
      price: number | string;
      weight: number | string;
      cbm: number | string;
      note?: string;
      supplierName?: string;
      supplierLink?: string;
      shippingInfo?: string;
      specifications?: string;
      proofImage?: string;
      expectedVersion?: number;
      controlledCorrection?: boolean;
    }
  ): Promise<{
    message: string;
    noChanges?: boolean;
    modifiedFields?: string[];
    order: MemberOrder;
    notification?: any;
  }> {
    try {
      const res = await memberHttp.put(`/member-orders/${encodeURIComponent(id)}/submission`, payload);
      return res.data;
    } catch (err: any) {
      const e: any = extractError(err, 'Failed to update member submission');
      e.code = err?.response?.data?.code || '';
      e.status = err?.response?.status;
      throw e;
    }
  },

  async getOrderEditHistory(id: string): Promise<{
    orderId: string;
    orderCode: string;
    editVersion: number;
    lastEditedAt: string | null;
    lastEditedByName: string;
    editHistory: import('../types').MemberOrderEditHistoryEntry[];
  }> {
    try {
      const res = await memberHttp.get(`/member-orders/${encodeURIComponent(id)}/edit-history`);
      return res.data;
    } catch (err) {
      throw extractError(err, 'Failed to load order edit history');
    }
  },

  async acceptOrder(id: string): Promise<MemberOrder> {
    try {
      const res = await memberHttp.post<MemberOrder>(`/member-orders/${encodeURIComponent(id)}/accept`);
      return res.data;
    } catch (err) {
      throw extractError(err, 'Failed to accept order');
    }
  },

  async releaseOrder(id: string, note?: string): Promise<MemberOrder> {
    try {
      const res = await memberHttp.post<MemberOrder>(
        `/member-orders/${encodeURIComponent(id)}/release`,
        note ? { note } : {}
      );
      return res.data;
    } catch (err) {
      throw extractError(err, 'Failed to cancel order acceptance');
    }
  },

  async reclaimOrder(
    id: string,
    payload: { note: string; targetMemberId?: string }
  ): Promise<MemberOrder> {
    try {
      const res = await memberHttp.post<MemberOrder>(
        `/member-orders/${encodeURIComponent(id)}/reclaim`,
        payload
      );
      return res.data;
    } catch (err) {
      throw extractError(err, 'Failed to reclaim order');
    }
  },

  async submitOrderForm(id: string, form: MemberOrderSubmittedForm): Promise<MemberOrder> {
    try {
      const res = await memberHttp.post<MemberOrder>(`/member-orders/${encodeURIComponent(id)}/submit`, form);
      return res.data;
    } catch (err) {
      throw extractError(err, 'Failed to submit order form');
    }
  },

  async allowResubmit(id: string, allow: boolean): Promise<MemberOrder> {
    try {
      const res = await memberHttp.patch<MemberOrder>(`/member-orders/${encodeURIComponent(id)}/allow-resubmit`, { allow });
      return res.data;
    } catch (err) {
      throw extractError(err, 'Failed to update edit permission');
    }
  },

  async completeOrder(id: string): Promise<MemberOrder> {
    try {
      const res = await memberHttp.post<MemberOrder>(`/member-orders/${encodeURIComponent(id)}/complete`);
      return res.data;
    } catch (err) {
      throw extractError(err, 'Failed to mark order as Done');
    }
  },

  async markOrderAsSold(id: string): Promise<MemberOrder> {
    try {
      const res = await memberHttp.post<MemberOrder>(`/member-orders/${encodeURIComponent(id)}/mark-sold`);
      return res.data;
    } catch (err) {
      throw extractError(err, 'Failed to mark order as Sold');
    }
  },

  async cancelOrder(id: string, reason?: string): Promise<MemberOrder> {
    try {
      const res = await memberHttp.post<MemberOrder>(`/member-orders/${encodeURIComponent(id)}/cancel`, { reason });
      return res.data;
    } catch (err) {
      throw extractError(err, 'Failed to cancel order');
    }
  },

  async deleteOrder(id: string): Promise<void> {
    try {
      await memberHttp.delete(`/member-orders/${encodeURIComponent(id)}`);
    } catch (err) {
      throw extractError(err, 'Failed to delete order');
    }
  },

  async getRewardRate(): Promise<{ rewardPerOrder: number }> {
    try {
      const res = await memberHttp.get<{ rewardPerOrder: number }>('/member-orders/reward-rate');
      return res.data;
    } catch (err) {
      throw extractError(err, 'Failed to fetch reward rate');
    }
  },

  async getSettings(): Promise<MemberSettingsResponse> {
    try {
      const res = await memberHttp.get<MemberSettingsResponse>('/member-orders/settings');
      return res.data;
    } catch (err) {
      throw extractError(err, 'Failed to load members settings');
    }
  },

  async requestEmailVerificationCode(email: string): Promise<{
    email: string;
    expiresAt: string;
    sentViaSmtp: boolean;
    message: string;
  }> {
    try {
      const res = await memberHttp.post('/member-orders/settings/email/request-code', { email });
      return res.data;
    } catch (err) {
      throw extractError(err, 'Failed to send verification code');
    }
  },

  async verifyEmailCode(email: string, code: string): Promise<{
    senderEmail: string;
    senderEmailVerified: boolean;
    rewardPerOrder: number;
    message: string;
  }> {
    try {
      const res = await memberHttp.post('/member-orders/settings/email/verify-code', { email, code });
      return res.data;
    } catch (err) {
      throw extractError(err, 'Failed to verify code');
    }
  },

  async updateRewardPerOrder(rewardPerOrder: number): Promise<{
    senderEmail: string;
    senderEmailVerified: boolean;
    rewardPerOrder: number;
    message: string;
  }> {
    try {
      const res = await memberHttp.put('/member-orders/settings/reward', { rewardPerOrder });
      return res.data;
    } catch (err) {
      throw extractError(err, 'Failed to update reward amount');
    }
  },

  async updateActivityNotificationSettings(payload: {
    notifyOnTaskAccepted?: boolean;
    notifyOnTaskResponseSubmitted?: boolean;
    notifyOnTaskResponseUpdated?: boolean;
  }): Promise<{
    notifyOnTaskAccepted: boolean;
    notifyOnTaskResponseSubmitted: boolean;
    notifyOnTaskResponseUpdated: boolean;
    message: string;
  }> {
    try {
      const res = await memberHttp.put('/member-orders/settings/activity-notifications', payload);
      return res.data;
    } catch (err) {
      throw extractError(err, 'Failed to update activity notification settings');
    }
  },

  async getActivityNotificationLogs(limit = 20): Promise<{ logs: any[] }> {
    try {
      const res = await memberHttp.get('/member-orders/activity-notification-logs', { params: { limit } });
      return res.data;
    } catch (err) {
      throw extractError(err, 'Failed to load activity notification logs');
    }
  },

  async updateReminderCooldown(reminderCooldownMinutes: number): Promise<{
    reminderCooldownMinutes: number;
    message: string;
  }> {
    try {
      const res = await memberHttp.put('/member-orders/settings/reminder-cooldown', {
        reminderCooldownMinutes,
      });
      return res.data;
    } catch (err) {
      throw extractError(err, 'Failed to update reminder cooldown');
    }
  },

  async getOrderReminderInfo(id: string): Promise<import('../types').MemberOrderReminderInfo> {
    try {
      const res = await memberHttp.get(`/member-orders/${encodeURIComponent(id)}/reminders`);
      return res.data;
    } catch (err) {
      throw extractError(err, 'Failed to load reminder details');
    }
  },

  async sendOrderReminder(
    id: string,
    payload: { customMessage?: string; clientRequestId?: string }
  ): Promise<{ message: string; result: any }> {
    try {
      const res = await memberHttp.post(`/member-orders/${encodeURIComponent(id)}/send-reminder`, payload);
      return res.data;
    } catch (err: any) {
      const e: any = extractError(err, 'Failed to send reminder');
      e.code = err?.response?.data?.code || '';
      e.status = err?.response?.status;
      e.cooldownRemainingSeconds = err?.response?.data?.cooldownRemainingSeconds;
      throw e;
    }
  },

  async retryOrderNotification(
    orderId: string,
    eventKey: string
  ): Promise<{ message: string; result: any }> {
    try {
      const res = await memberHttp.post(
        `/member-orders/${encodeURIComponent(orderId)}/notifications/${encodeURIComponent(eventKey)}/retry`
      );
      return res.data;
    } catch (err: any) {
      const e: any = extractError(err, 'Failed to retry notification');
      e.code = err?.response?.data?.code || '';
      e.status = err?.response?.status;
      throw e;
    }
  },

  // ---- Voice Instructions (Authenticated file storage, NEVER Base64 in DB) ----
  async uploadVoiceNote(
    orderId: string,
    blob: Blob,
    meta: { durationSeconds: number; filename: string; silent?: boolean }
  ): Promise<{ message: string; voiceNote: import('../types').MemberOrderVoiceInstruction; order: MemberOrder; notification?: any }> {
    try {
      const token = localStorage.getItem('ordercenter_admin_token');
      const url = `${API_BASE_URL}/member-orders/${encodeURIComponent(orderId)}/voice-notes${meta.silent ? '?silent=1' : ''}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          'Content-Type': blob.type || 'audio/webm',
          'X-Audio-Duration': String(meta.durationSeconds || 0),
          'X-Audio-Filename': encodeURIComponent(meta.filename || 'voice-note'),
        },
        body: blob,
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.message || `Upload failed (${res.status})`);
      return data;
    } catch (err: any) {
      throw new Error(err?.message || 'Failed to upload voice instruction');
    }
  },

  async replaceVoiceNote(
    orderId: string,
    noteId: string,
    blob: Blob,
    meta: { durationSeconds: number; filename: string }
  ): Promise<{ message: string; voiceNote: import('../types').MemberOrderVoiceInstruction; order: MemberOrder; notification?: any }> {
    try {
      const token = localStorage.getItem('ordercenter_admin_token');
      const url = `${API_BASE_URL}/member-orders/${encodeURIComponent(orderId)}/voice-notes/${encodeURIComponent(noteId)}`;
      const res = await fetch(url, {
        method: 'PUT',
        headers: {
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          'Content-Type': blob.type || 'audio/webm',
          'X-Audio-Duration': String(meta.durationSeconds || 0),
          'X-Audio-Filename': encodeURIComponent(meta.filename || 'voice-note'),
        },
        body: blob,
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.message || `Replace failed (${res.status})`);
      return data;
    } catch (err: any) {
      throw new Error(err?.message || 'Failed to replace voice instruction');
    }
  },

  async deleteVoiceNote(
    orderId: string,
    noteId: string
  ): Promise<{ message: string; order: MemberOrder; notification?: any }> {
    try {
      const res = await memberHttp.delete(
        `/member-orders/${encodeURIComponent(orderId)}/voice-notes/${encodeURIComponent(noteId)}`
      );
      return res.data;
    } catch (err) {
      throw extractError(err, 'Failed to remove voice instruction');
    }
  },

  async fetchVoiceNoteBlobUrl(
    orderId: string,
    noteId: string,
    signal?: AbortSignal
  ): Promise<{ blobUrl: string; mimeType: string }> {
    const token = localStorage.getItem('ordercenter_admin_token');
    const url = `${API_BASE_URL}/member-orders/${encodeURIComponent(orderId)}/voice-notes/${encodeURIComponent(noteId)}/audio`;
    const res = await fetch(url, {
      method: 'GET',
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      signal,
    });
    if (!res.ok) {
      const data = await res.json().catch(() => null);
      throw new Error(data?.message || `Could not load audio (${res.status})`);
    }
    const blob = await res.blob();
    return {
      blobUrl: URL.createObjectURL(blob),
      mimeType: blob.type || res.headers.get('Content-Type') || 'audio/webm',
    };
  },

  async saveSmtpSettings(payload: { smtpUser?: string; smtpPass: string }): Promise<{
    smtpConfigured: boolean;
    smtpUser: string;
    message: string;
  }> {
    try {
      const res = await memberHttp.put('/member-orders/settings/smtp', payload);
      return res.data;
    } catch (err) {
      throw extractError(err, 'Failed to verify Gmail SMTP');
    }
  },

  // ---- Member Chat ----
  async getGeneralChat(): Promise<{ conversation: ChatConversation; messages: ChatMessage[] }> {
    try {
      const res = await memberHttp.get<{ conversation: ChatConversation; messages: ChatMessage[] }>('/member-chat/general');
      return res.data;
    } catch (err) {
      throw extractError(err, 'Failed to load All Chat');
    }
  },

  async getMyChats(): Promise<{
    conversations: ChatConversation[];
    activeConversation: ChatConversation | null;
    messages: ChatMessage[];
  }> {
    try {
      const res = await memberHttp.get('/member-chat/my-chats');
      return res.data;
    } catch (err) {
      throw extractError(err, 'Failed to load My Chats');
    }
  },

  async listContacts(search?: string): Promise<DashboardAccount[]> {
    try {
      const res = await memberHttp.get<DashboardAccount[]>('/member-chat/contacts', {
        params: search ? { search } : undefined,
      });
      return res.data;
    } catch (err) {
      throw extractError(err, 'Failed to fetch chat contacts');
    }
  },

  async listConversations(scope: 'mine' | 'all' = 'mine'): Promise<ChatConversation[]> {
    try {
      const res = await memberHttp.get<ChatConversation[]>('/member-chat/conversations', {
        params: { scope },
      });
      return res.data;
    } catch (err) {
      throw extractError(err, 'Failed to fetch conversations');
    }
  },

  async openConversation(participantId: string): Promise<ChatConversation> {
    try {
      const res = await memberHttp.post<ChatConversation>('/member-chat/conversations', { participantId });
      return res.data;
    } catch (err) {
      throw extractError(err, 'Failed to open conversation');
    }
  },

  async getMessages(conversationId: string): Promise<ChatMessage[]> {
    try {
      const res = await memberHttp.get<ChatMessage[]>(`/member-chat/conversations/${encodeURIComponent(conversationId)}/messages`);
      return res.data;
    } catch (err) {
      throw extractError(err, 'Failed to load messages');
    }
  },

  async sendMessage(
    conversationId: string,
    payload: string | { text?: string; audioData?: string; audioDuration?: number }
  ): Promise<ChatMessage> {
    try {
      const body = typeof payload === 'string' ? { text: payload } : payload;
      const res = await memberHttp.post<ChatMessage>(
        `/member-chat/conversations/${encodeURIComponent(conversationId)}/messages`,
        body
      );
      return res.data;
    } catch (err) {
      throw extractError(err, 'Failed to send message');
    }
  },

  async markConversationRead(conversationId: string): Promise<void> {
    try {
      await memberHttp.post(`/member-chat/conversations/${encodeURIComponent(conversationId)}/read`);
    } catch {
      // Ignore non-critical read sync error
    }
  },
};
