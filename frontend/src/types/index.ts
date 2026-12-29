// Language types
export type Language = 'en' | 'ku' | 'ar';
export type Direction = 'ltr' | 'rtl';

export interface LanguageConfig {
  code: Language;
  name: string;
  nativeName: string;
  dir: Direction;
  flag: string;
}

// Order Status Enum
export type OrderStatus =
  | 'Purchased'
  | 'Received in Warehouse'
  | 'Dispatched from Warehouse'
  | 'Arrived'
  | 'Done'
  | 'Canceled'
  | 'In Office'; // backwards compat

export const ALL_ORDER_STATUSES: OrderStatus[] = [
  'Purchased',
  'Received in Warehouse',
  'Dispatched from Warehouse',
  'Arrived',
  'Done',
  'Canceled'
];

export interface StatusHistoryItem {
  status: OrderStatus;
  date: string;
  note?: string;
}

export interface OrderAdditionalExpense {
  id: string;
  orderId: string;
  amountUsd: number;
  amountIqd: number;
  exchangeRate: number;
  sourceCurrency: 'USD' | 'IQD';
  note?: string;
  clientRequestId?: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface OrderExpenseAuditEntry {
  id: string;
  action: 'created' | 'updated' | 'deleted';
  expenseId: string;
  orderId: string;
  amountUsd: number;
  amountIqd: number;
  exchangeRate: number;
  sourceCurrency: 'USD' | 'IQD';
  note?: string;
  performedBy: string;
  performedAt: string;
}

export interface OrderProductItem {
  productName: string;
  productUrl?: string;
  productImage?: string;
  quantity: number;
  shippingWeightKg?: number;
  costPriceUsd: number;
  costPriceIqd: number;
  costExchangeRate?: number;
  costSourceCurrency?: 'USD' | 'IQD';
  sellingPriceUsd: number;
  sellingPriceIqd: number;
  sellingExchangeRate?: number;
  sellingSourceCurrency?: 'USD' | 'IQD';
  costShippingFeeUsd?: number;
  costShippingFeeIqd?: number;
  costShippingExchangeRate?: number;
  costShippingSourceCurrency?: 'USD' | 'IQD';
  sellShippingFeeUsd?: number;
  sellShippingFeeIqd?: number;
  sellShippingExchangeRate?: number;
  sellShippingSourceCurrency?: 'USD' | 'IQD';
  shippingFee: number;
  shippingFeeIqd: number;
  discountUsd: number;
  discountIqd: number;
  discountExchangeRate?: number;
  discountSourceCurrency?: 'USD' | 'IQD';
  totalPrice: number;
  totalPriceIqd: number;
}

export interface AdminOrder {
  _id?: string;
  orderId: string;
  customerId?: string;
  customerName: string;
  phone: string;
  email?: string;
  address: string;
  productName: string;
  productUrl?: string;
  productImage?: string;
  items?: OrderProductItem[];
  quantity: number;
  productPrice: number;
  shippingWeightKg?: number;
  shippingFee: number;
  shippingFeeIqd?: number;
  shippingExchangeRate?: number;
  shippingSourceCurrency?: 'USD' | 'IQD';
  // Cost Shipping Fee (Admin-only)
  costShippingFeeUsd?: number;
  costShippingFeeIqd?: number;
  costShippingExchangeRate?: number;
  costShippingSourceCurrency?: 'USD' | 'IQD';
  // Sell Shipping Fee
  sellShippingFeeUsd?: number;
  sellShippingFeeIqd?: number;
  sellShippingExchangeRate?: number;
  sellShippingSourceCurrency?: 'USD' | 'IQD';
  totalPrice: number;
  totalPriceIqd?: number;
  currency: string;
  // Product Cost Price (Admin-only)
  costPriceUsd?: number;
  costPriceIqd?: number;
  costExchangeRate?: number;
  costFullAmount?: boolean;
  costSourceCurrency?: 'USD' | 'IQD';
  // Product Selling Price
  sellingPriceUsd?: number;
  sellingPriceIqd?: number;
  sellingExchangeRate?: number;
  sellingFullAmount?: boolean;
  sellingSourceCurrency?: 'USD' | 'IQD';
  // Discount
  discountUsd?: number;
  discountIqd?: number;
  discountExchangeRate?: number;
  discountFullAmount?: boolean;
  discountSourceCurrency?: 'USD' | 'IQD';
  originCountry?: string;
  destinationCountry?: string;
  shippingMethod?: string;
  trackingNumber?: string;
  estimatedDelivery?: string;
  approximateDeliveryDate?: string;
  status: OrderStatus;
  statusHistory: StatusHistoryItem[];
  customerNote?: string;
  internalNote?: string;
  notes?: string;
  // USD->IQD rate used when the order was saved (older orders do not have it)
  exchangeRate?: number;
  // Set by the admin order list when the uploaded photo was left out (load the full order to see it)
  productImageOmitted?: boolean;
  // Admin-only Additional Expenses (excluded from customer views/invoices)
  additionalExpenses?: OrderAdditionalExpense[];
  additionalExpensesAudit?: OrderExpenseAuditEntry[];
  createdAt?: string;
  updatedAt?: string;
}

export interface PublicTrackingData {
  orderId: string;
  customerName?: string;
  productName: string;
  productImage?: string;
  quantity: number;
  currency: string;
  totalPrice: number;
  totalPriceIqd?: number;
  discountUsd?: number;
  discountIqd?: number;
  originCountry?: string;
  destinationCountry?: string;
  shippingMethod?: string;
  trackingNumber?: string;
  estimatedDelivery?: string;
  approximateDeliveryDate?: string;
  status: OrderStatus;
  statusHistory: StatusHistoryItem[];
  createdAt?: string;
  updatedAt?: string;
  matchedBy?: 'order' | 'invoice';
  invoiceId?: string;
  shipments?: PublicTrackingData[];
}

export interface AppUser {
  id: string;
  name: string;
  email: string;
  phone?: string;
  role: 'admin' | 'admin_staff' | 'staff' | 'member' | 'user' | 'customer' | string;
  jobTitle?: string;
  permissions?: Record<string, boolean>;
  isActive?: boolean;
  isCustomer?: boolean;
  customerId?: string;
}

export type AdminUser = AppUser;

// ─── Members Management, Orders, Chat & Rewards System ──────────────
export type DashboardRole = 'admin' | 'staff' | 'member';
export type MemberOrderStatus = 'Pending' | 'Accepted' | 'Submitted' | 'Completed' | 'Cancelled';
export type MemberResponseReviewState = 'none' | 'submitted' | 'reviewed' | 'updated';

export interface DashboardAccount {
  id: string;
  name: string;
  email: string;
  phone: string;
  role: DashboardRole;
  isActive: boolean;
  createdAt?: string;
}

export interface MemberOrderSubmittedForm {
  price: number | string;
  weight: number | string;
  cbm: number | string;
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

export interface MemberOrderEmailNotification {
  mode: 'smtp' | 'unconfigured' | 'failed' | 'no_recipients';
  senderEmail: string;
  sentCount: number;
  failedCount: number;
  recipients: string[];
  failedRecipients: Array<{ email: string; error: string }>;
  error?: string;
}

export interface MemberSettingsResponse {
  senderEmail: string;
  senderEmailVerified: boolean;
  rewardPerOrder: number;
  notifyOnTaskAccepted?: boolean;
  notifyOnTaskResponseSubmitted?: boolean;
  notifyOnTaskResponseUpdated?: boolean;
  reminderCooldownMinutes?: number;
  pendingVerificationEmail: string;
  smtpConfigured: boolean;
  updatedBy?: string;
  updatedAt?: string;
}

export interface MemberOrderNotificationLog {
  _id?: string;
  eventKey: string;
  orderId: string;
  orderCode: string;
  memberId: string;
  memberName: string;
  recipientPhone: string;
  channel: 'linked_whatsapp' | 'whatsapp_cloud' | 'none';
  status: 'pending' | 'queued' | 'sent' | 'delivered' | 'failed' | 'skipped';
  notificationType?: string;
  messageContent?: string;
  adminId?: string;
  adminName?: string;
  senderRole?: string;
  failureReason?: string;
  retryCount?: number;
  whatsappMessageId?: string;
  senderPhone?: string;
  errorCode?: string;
  errorMessage?: string;
  triggeredBy?: string;
  sentAt?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface MemberOrderReminderInfo {
  orderId: string;
  orderCode: string;
  eligible: boolean;
  member: {
    id: string;
    name: string;
    phone: string;
    phoneValid: boolean;
    phoneError: string;
  };
  productName: string;
  quantity: number;
  currentStatus?: string;
  assignedAt: string;
  elapsedTime: string;
  taskUrl: string;
  messagePreview: string;
  cooldownMinutes: number;
  cooldownRemainingSeconds: number;
  canSendNow: boolean;
  totalRemindersSent: number;
  lastReminderAt: string | null;
  lastReminderByName: string;
  history: MemberOrderNotificationLog[];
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

export interface PendingVoiceNote {
  tempId: string;
  blob: Blob;
  previewUrl: string;
  mimeType: string;
  filename: string;
  durationSeconds: number;
  sizeBytes: number;
}

export interface MemberOrder {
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
  createdById?: string;
  createdByName?: string;
  createdByRole?: string;
  status: MemberOrderStatus;
  acceptedById: string;
  acceptedByName: string;
  acceptedByEmail: string;
  acceptedAt?: string;
  submittedForm?: MemberOrderSubmittedForm;
  submittedAt?: string;
  allowResubmit: boolean;
  reviewedById?: string;
  reviewedByName?: string;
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
  responseReviewState?: MemberResponseReviewState;
  responseSubmittedAt?: string;
  responseUpdatedAt?: string;
  responseReviewedAt?: string | null;
  responseReviewedById?: string;
  responseReviewedByName?: string;
  editHistory?: MemberOrderEditHistoryEntry[];
  voiceInstructions?: MemberOrderVoiceInstruction[];
  isSold?: boolean;
  soldAt?: string;
  soldById?: string;
  soldByName?: string;
  soldRewardAmount?: number;
  rewardAmount: number;
  rewardGranted: boolean;
  rewardMonth: string;
  activityLog?: MemberOrderActivity[];
  emailNotification?: MemberOrderEmailNotification;
  createdAt: string;
  updatedAt: string;
}

export interface MonthlyEarningsEntry {
  month: string;
  completedOrders: number;
  earnings: number;
}

export type MemberFinancialTransactionType = 'Commission' | 'Gift' | 'Cash Payment' | 'Manual Deduction';

export interface MemberFinancialTransaction {
  transactionId: string;
  memberId: string;
  type: MemberFinancialTransactionType;
  paymentMode?: 'partial' | 'full';
  amount: number;
  currency: string;
  note: string;
  createdAt: string;
  adminId: string;
  adminName: string;
  orderCode?: string;
  balanceBefore?: number;
  balanceAfter?: number;
}

export interface MemberFinancialSummary {
  currency: string;
  totalCommissions: number;
  totalGifts: number;
  totalCashPaid: number;
  totalDeductions: number;
  availableBalance: number;
  transactions: MemberFinancialTransaction[];
}

export interface MemberDashboardResponse {
  role: 'member';
  currentMonth: string;
  selectedMonth: string;
  rewardPerOrder: number;
  stats: {
    totalAssigned: number;
    pending: number;
    accepted: number;
    submitted: number;
    completed: number;
    cancelled: number;
  };
  monthlyEarnings: MonthlyEarningsEntry;
  selectedMonthEarnings: MonthlyEarningsEntry;
  totalLifetimeEarnings: number;
  currency?: string;
  totalCommissions?: number;
  totalGifts?: number;
  totalCashPaid?: number;
  totalDeductions?: number;
  availableBalance?: number;
  transactions?: MemberFinancialTransaction[];
  earningsHistory: MonthlyEarningsEntry[];
  orders: MemberOrder[];
}

export interface MemberOverviewRow {
  memberId: string;
  name: string;
  email: string;
  phone: string;
  role?: 'member' | 'staff' | 'admin';
  isActive: boolean;
  totalOrders: number;
  pendingOrders: number;
  acceptedOrders: number;
  submittedOrders: number;
  completedOrders: number;
  cancelledOrders: number;
  monthlyCompletedOrders: number;
  monthlyEarnings?: number;
  totalEarnings?: number;
  currency?: string;
  totalCommissions?: number;
  totalGifts?: number;
  totalCashPaid?: number;
  totalDeductions?: number;
  availableBalance?: number;
  earningsHistory?: MonthlyEarningsEntry[];
}

export interface StaffPersonalFinanceSummary {
  monthlyEarnings: MonthlyEarningsEntry;
  selectedMonthEarnings: MonthlyEarningsEntry;
  totalLifetimeEarnings: number;
  currency: string;
  totalCommissions: number;
  totalGifts: number;
  totalCashPaid: number;
  totalDeductions: number;
  availableBalance: number;
  transactions: MemberFinancialTransaction[];
  earningsHistory: MonthlyEarningsEntry[];
}

export interface AdminMembersDashboardResponse {
  role: 'admin' | 'staff';
  currentMonth: string;
  selectedMonth: string;
  availableMonths: string[];
  rewardPerOrder: number;
  overallStats: {
    totalMembers: number;
    totalOrders: number;
    pendingOrders: number;
    acceptedOrders: number;
    submittedOrders: number;
    completedOrders: number;
    cancelledOrders: number;
    totalRewardsPaid?: number;
    totalGiftsPaid?: number;
    totalCashPaid?: number;
    totalDeductions?: number;
    totalAvailableBalance?: number;
  };
  membersOverview: MemberOverviewRow[];
  myFinance?: StaffPersonalFinanceSummary;
}

export interface MemberDetailResponse {
  member: DashboardAccount;
  currentMonth: string;
  selectedMonth: string;
  financialRestricted?: boolean;
  monthlyEarnings?: MonthlyEarningsEntry;
  totalEarnings?: number;
  currency?: string;
  totalCommissions?: number;
  totalGifts?: number;
  totalCashPaid?: number;
  totalDeductions?: number;
  availableBalance?: number;
  transactions?: MemberFinancialTransaction[];
  earningsHistory?: MonthlyEarningsEntry[];
  orders: MemberOrder[];
  allOrdersCount: number;
}

export interface ChatParticipant {
  userId: string;
  name: string;
  email: string;
  role: string;
}

export interface ChatConversation {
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

export interface ChatMessage {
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

export interface Customer {
  _id?: string;
  customerId: string;
  name: string;
  phone: string;
  secondaryPhone?: string;
  email?: string;
  address: string;
  notes?: string;
  accountPassword?: string;
  totalOrders?: number;
  totalSpent?: number;
  archived?: boolean;
  archivedAt?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface InvoiceItem {
  sourceOrderId?: string;
  productName: string;
  quantity: number;
  unitPriceUsd: number;
  unitPriceIqd: number;
  totalUsd: number;
  totalIqd: number;
  // Optional internal pricing fields for manually added invoice product rows (same mechanism as Add Order)
  shippingWeightKg?: number;
  costPriceUsd?: number;
  costPriceIqd?: number;
  costExchangeRate?: number;
  costSourceCurrency?: 'USD' | 'IQD';
  sellingPriceUsd?: number;
  sellingPriceIqd?: number;
  sellingExchangeRate?: number;
  sellingSourceCurrency?: 'USD' | 'IQD';
  costShippingFeeUsd?: number;
  costShippingFeeIqd?: number;
  costShippingExchangeRate?: number;
  costShippingSourceCurrency?: 'USD' | 'IQD';
  sellShippingFeeUsd?: number;
  sellShippingFeeIqd?: number;
  sellShippingExchangeRate?: number;
  sellShippingSourceCurrency?: 'USD' | 'IQD';
  shippingFee?: number;
  shippingFeeIqd?: number;
  discountUsd?: number;
  discountIqd?: number;
  discountExchangeRate?: number;
  discountSourceCurrency?: 'USD' | 'IQD';
}

export interface InvoicePaymentEntry {
  id: string;
  paymentType: 'partial' | 'full';
  amountUsd: number;
  amountIqd: number;
  exchangeRate: number;
  paidAt: string; // Real-time ISO date-time string
  adminNote: string; // Admin-only note (never shown on customer invoice)
}

export interface InvoiceRefundEntry {
  id: string;
  refundRef: string; // Sequential reference e.g. REF-2026-0001
  amountUsd: number;
  amountIqd: number;
  exchangeRate: number; // Manual USD/IQD exchange rate (internal Admin record only)
  reason: string; // Customer-visible refund reason (e.g. Missing Item)
  refundedAt: string; // Real-time ISO date-time string
  adminNote: string; // Admin-only note (never shown on customer invoice)
  adminId?: string;
  adminName?: string;
  clientRequestId?: string;
}

export type WhatsAppDeliveryStatus =
  | 'pending'
  | 'accepted'
  | 'sent'
  | 'delivered'
  | 'read'
  | 'failed';

export interface WhatsAppSendLog {
  _id?: string;
  invoiceId: string;
  invoiceDbId: string;
  customerId: string;
  customerName: string;
  recipientPhone: string;
  whatsappMessageId: string;
  mediaId: string;
  filename: string;
  messageType: 'document' | 'template';
  templateName: string;
  status: WhatsAppDeliveryStatus;
  errorCode: string;
  errorMessage: string;
  sentBy: string;
  sentAt: string;
  statusHistory: Array<{
    status: WhatsAppDeliveryStatus;
    timestamp: string;
    errorCode?: string;
    errorMessage?: string;
  }>;
}

export interface InvoiceApprovalPlacement {
  widthPx: number;
  offsetX: number;
  offsetY: number;
}

export interface InvoiceApproval {
  stampApplied: boolean;
  signatureApplied: boolean;
  stampVersionId: string | null;
  signatureVersionId: string | null;
  stampAppliedBy?: string;
  stampAppliedByName?: string;
  stampAppliedAt?: string | null;
  signatureAppliedBy?: string;
  signatureAppliedByName?: string;
  signatureAppliedAt?: string | null;
  revisionId?: string;
  stampPlacement?: InvoiceApprovalPlacement;
  signaturePlacement?: InvoiceApprovalPlacement;
  invalidatedDueToModification?: boolean;
  invalidatedAt?: string | null;
  invalidatedReason?: string;
  previousRevisionId?: string;
}

export interface InvoiceApprovalHistoryEntry {
  id: string;
  action:
    | 'apply_stamp'
    | 'remove_stamp'
    | 'apply_signature'
    | 'remove_signature'
    | 'auto_invalidated_on_edit';
  revisionId: string;
  previousRevisionId?: string;
  stampVersionId?: string | null;
  signatureVersionId?: string | null;
  performedBy: string;
  performedByName: string;
  performedAt: string;
  note?: string;
}

export interface ResolvedInvoiceApprovalAssets {
  stampDataUri: string | null;
  signatureDataUri: string | null;
  stampPlacement: InvoiceApprovalPlacement;
  signaturePlacement: InvoiceApprovalPlacement;
}

export interface StampSignatureAssetInfo {
  versionId: string;
  assetType: 'stamp' | 'signature';
  mimeType: 'image/png' | 'image/webp';
  originalFilename: string;
  sizeBytes: number;
  widthPx: number;
  heightPx: number;
  sha256: string;
  uploadedBy: string;
  uploadedByName: string;
  uploadedAt: string;
  isActive: boolean;
  dataUri: string;
}

export interface StampSignatureAuditEntry {
  id: string;
  action: string;
  invoiceId?: string;
  revisionId?: string;
  assetType?: 'stamp' | 'signature';
  versionId?: string | null;
  performedBy: string;
  performedByName: string;
  performedAt: string;
  details: string;
}

export interface StampSignatureSettingsView {
  config: {
    activeStampVersionId: string | null;
    activeSignatureVersionId: string | null;
    stampConfig: InvoiceApprovalPlacement;
    signatureConfig: InvoiceApprovalPlacement;
    updatedBy: string;
    updatedAt: string;
  };
  stamp: StampSignatureAssetInfo | null;
  signature: StampSignatureAssetInfo | null;
  auditLog: StampSignatureAuditEntry[];
}

export interface AdminInvoice {
  _id?: string;
  invoiceId: string; // 6-digit YYMMNN
  invoiceDate: string; // YYYY-MM-DD
  customerId?: string;
  customerName: string;
  customerPhone: string;
  customerAddress: string;
  exchangeRate: number;
  items: InvoiceItem[];
  subtotalUsd: number;
  subtotalIqd: number;
  discountUsd: number;
  discountIqd: number;
  advancePaymentUsd: number;
  advancePaymentIqd: number;
  remainingBalanceUsd: number;
  remainingBalanceIqd: number;
  paymentMode?: 'partial' | 'full';
  payments?: InvoicePaymentEntry[];
  refunds?: InvoiceRefundEntry[];
  totalRefundedUsd?: number;
  totalRefundedIqd?: number;
  notes: string;
  revisionId?: string;
  approval?: InvoiceApproval;
  approvalHistory?: InvoiceApprovalHistoryEntry[];
  lastWhatsAppStatus?: WhatsAppDeliveryStatus;
  lastWhatsAppSentAt?: string;
  lastWhatsAppMessageId?: string;
  lastWhatsAppError?: string;
  createdAt?: string;
  updatedAt?: string;
  /** Transient client hint when PUT /api/invoices/:id invalidated previous approval */
  _approvalInvalidated?: boolean;
  _serverMessage?: string;
}

// Legacy Tracking types
export interface TrackingStep {
  id: string;
  label: string;
  labelKu: string;
  labelAr: string;
  status: 'completed' | 'active' | 'pending';
  date?: string;
  description?: string;
}

export interface TrackingInfo {
  orderNumber: string;
  status: string;
  product: string;
  origin: string;
  destination: string;
  estimatedDelivery: string;
  lastUpdated: string;
  steps: TrackingStep[];
}

export interface SearchResult {
  id: string;
  type: 'service' | 'offer' | 'page' | 'info';
  title: string;
  description: string;
  url: string;
}

export interface Service {
  id: string;
  icon: string;
  title: string;
  titleKu: string;
  titleAr: string;
  description: string;
  descriptionKu: string;
  descriptionAr: string;
}

export interface Offer {
  id: string;
  title: string;
  description: string;
  discount: string;
  validity: string;
  tag: string;
  featured?: boolean;
  color?: string;
}

export interface ContactForm {
  fullName: string;
  email: string;
  phone: string;
  subject: string;
  message: string;
}

export type MultilingualText = {
  en: string;
  ku: string;
  ar: string;
};

export interface AboutStatItem {
  id: string;
  value: string;
  label: MultilingualText;
}

export interface WhatWeDoItem {
  id: string;
  icon: string;
  title: MultilingualText;
  description: MultilingualText;
  image?: string;
}

export interface ValueItem {
  id: string;
  icon: string;
  title: MultilingualText;
  description: MultilingualText;
  image?: string;
}

export interface ProcessStepItem {
  id: string;
  stepNumber: number;
  label: MultilingualText;
  description?: MultilingualText;
  icon: string;
  color?: string;
}

export interface AboutPictureItem {
  id: string;
  category: string;
  title: MultilingualText;
  imageUrl: string;
  caption?: MultilingualText;
}

export interface AboutPageContent {
  hero: {
    badge: MultilingualText;
    title: MultilingualText;
    description: MultilingualText;
    bannerImage: string;
    bannerImages?: string[];
    carouselInterval?: number;
  };
  whoWeAre: {
    label: MultilingualText;
    title: MultilingualText;
    paragraph1: MultilingualText;
    paragraph2: MultilingualText;
    cardTitle: MultilingualText;
    cardHighlight: MultilingualText;
    cardDescription: MultilingualText;
    image: string;
    stats: AboutStatItem[];
  };
  whatWeDo: {
    label: MultilingualText;
    title: MultilingualText;
    subtitle: MultilingualText;
    items: WhatWeDoItem[];
  };
  missionVision: {
    missionTitle: MultilingualText;
    missionDescription: MultilingualText;
    visionTitle: MultilingualText;
    visionDescription: MultilingualText;
  };
  values: {
    label: MultilingualText;
    title: MultilingualText;
    items: ValueItem[];
  };
  process: {
    label: MultilingualText;
    title: MultilingualText;
    subtitle: MultilingualText;
    items: ProcessStepItem[];
  };
  pictures: AboutPictureItem[];
  cta: {
    title: MultilingualText;
    subtitle: MultilingualText;
    primaryBtn: MultilingualText;
    secondaryBtn: MultilingualText;
  };
}

export interface GeneralWebsiteContent {
  companyName: MultilingualText;
  tagline: MultilingualText;
  footerDescription?: MultilingualText;
  phone: string;
  whatsapp: string;
  email: string;
  location: MultilingualText;
  secondaryPhone?: string;
  googleMapsUrl?: string;
}

// ─── Home Page Content ──────────────────────────────────────────────
export interface HomeFeatureItem {
  id: string;
  icon: string;
  title: MultilingualText;
  description: MultilingualText;
}

export interface HomeStepItem {
  id: string;
  stepNumber: string;
  title: MultilingualText;
  description: MultilingualText;
  icon: string;
}

export interface HomeStatItem {
  id: string;
  value: string;
  label: MultilingualText;
  icon?: string;
}

export interface GlobalWebsiteItem {
  id: string;
  name: string;
  abbr?: string;
  url: string;
  logo?: string;
  color?: string;
  bg?: string;
  border?: string;
}

export interface HomeGlobalWebsitesSection {
  label: MultilingualText;
  title: MultilingualText;
  subtitle: MultilingualText;
  bottomNote?: MultilingualText;
  items: GlobalWebsiteItem[];
}

export interface HomePageContent {
  hero: {
    badge: MultilingualText;
    title: MultilingualText;
    description: MultilingualText;
    primaryBtn: MultilingualText;
    secondaryBtn: MultilingualText;
    bannerImage: string;
    bannerImages?: string[];
    carouselInterval?: number;
  };
  features: {
    label: MultilingualText;
    title: MultilingualText;
    subtitle: MultilingualText;
    items: HomeFeatureItem[];
  };
  howItWorks: {
    label: MultilingualText;
    title: MultilingualText;
    subtitle: MultilingualText;
    items: HomeStepItem[];
  };
  globalWebsites?: HomeGlobalWebsitesSection;
  stats: {
    items: HomeStatItem[];
  };
  cta: {
    title: MultilingualText;
    subtitle: MultilingualText;
    primaryBtn: MultilingualText;
  };
}

// ─── Services Page Content ──────────────────────────────────────────
export interface ServiceCardItem {
  id: string;
  icon: string;
  title: MultilingualText;
  description: MultilingualText;
  tags: string[];
  featured?: boolean;
}

export interface ServiceAdvantageItem {
  id: string;
  icon: string;
  title: MultilingualText;
  description: MultilingualText;
}

export interface ServicesPageContent {
  hero: {
    badge: MultilingualText;
    title: MultilingualText;
    description: MultilingualText;
    bannerImage: string;
  };
  servicesList: {
    label: MultilingualText;
    title: MultilingualText;
    subtitle: MultilingualText;
    items: ServiceCardItem[];
  };
  whyChoose: {
    label: MultilingualText;
    title: MultilingualText;
    subtitle: MultilingualText;
    items: ServiceAdvantageItem[];
  };
  cta: {
    title: MultilingualText;
    subtitle: MultilingualText;
    primaryBtn: MultilingualText;
    secondaryBtn: MultilingualText;
  };
}

// ─── Offers Page Content ────────────────────────────────────────────
export interface FeaturedDealItem {
  id: string;
  badge: MultilingualText;
  title: MultilingualText;
  description: MultilingualText;
  discount: string;
  validUntil: MultilingualText;
  image?: string;
  code?: string;
}

export interface PartnerStoreDealItem {
  id: string;
  storeName: string;
  discount: string;
  code: string;
  category: MultilingualText;
  description: MultilingualText;
}

export interface OffersPageContent {
  hero: {
    badge: MultilingualText;
    title: MultilingualText;
    description: MultilingualText;
    bannerImage: string;
  };
  featuredDeals: {
    label: MultilingualText;
    title: MultilingualText;
    subtitle: MultilingualText;
    items: FeaturedDealItem[];
  };
  storeDeals: {
    label: MultilingualText;
    title: MultilingualText;
    subtitle: MultilingualText;
    items: PartnerStoreDealItem[];
  };
  cta: {
    title: MultilingualText;
    subtitle: MultilingualText;
    primaryBtn: MultilingualText;
  };
}

// ─── Contact Page Content ───────────────────────────────────────────
export interface OfficeLocationItem {
  id: string;
  city: MultilingualText;
  name: MultilingualText;
  address: MultilingualText;
  district?: MultilingualText;
  landmark?: MultilingualText;
  phone: string;
  workingHours: MultilingualText;
  mapCoordinates?: string;
  googleMapsUrl?: string;
}

export interface ContactFaqItem {
  id: string;
  question: MultilingualText;
  answer: MultilingualText;
}

export interface ContactPageContent {
  hero: {
    badge: MultilingualText;
    title: MultilingualText;
    description: MultilingualText;
    bannerImage: string;
  };
  directChannels: {
    phone: string;
    secondaryPhone?: string;
    whatsapp: string;
    email: string;
    workingHours: MultilingualText;
    supportNote: MultilingualText;
  };
  inquiryForm?: {
    badge?: MultilingualText;
    title?: MultilingualText;
    description?: MultilingualText;
    submitButtonText?: MultilingualText;
    successTitle?: MultilingualText;
    successMessage?: MultilingualText;
  };
  officeLocations: {
    label: MultilingualText;
    title: MultilingualText;
    description?: MultilingualText;
    items: OfficeLocationItem[];
  };
  faq: {
    label: MultilingualText;
    title: MultilingualText;
    subtitle: MultilingualText;
    items: ContactFaqItem[];
  };
  cta?: {
    title: MultilingualText;
    subtitle: MultilingualText;
    primaryBtn: MultilingualText;
  };
}

export interface ProductItem {
  id: string;
  title: MultilingualText;
  description: MultilingualText;
  price: number;
  originalPrice?: number;
  currency?: string;
  category: string;
  image: string;
  additionalImages?: string[];
  inStock: boolean;
  badge?: string;
  rating?: number;
  whatsappNumber?: string;
  externalUrl?: string;
  tags?: string[];
  createdAt?: string;
}

export interface ComingSoonFeatureItem {
  id: string;
  icon?: string;
  title: MultilingualText;
  description: MultilingualText;
}

export interface ProductsPageContent {
  hero: {
    badge: MultilingualText;
    title: MultilingualText;
    subtitle: MultilingualText;
    bannerImage?: string;
  };
  comingSoon: {
    badge: MultilingualText;
    title: MultilingualText;
    subtitle: MultilingualText;
    notice: MultilingualText;
    features?: ComingSoonFeatureItem[];
  };
  items: ProductItem[];
}

export interface WebsiteContent {
  home: HomePageContent;
  about: AboutPageContent;
  services: ServicesPageContent;
  offers: OffersPageContent;
  contact: ContactPageContent;
  general: GeneralWebsiteContent;
  products?: ProductsPageContent;
}

