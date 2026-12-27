import React, { useState, useEffect, useRef, useMemo } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  FileText, Plus, Trash2, Search, Eye, Edit, Printer, Download, Save, X, RefreshCw, CheckCircle2, AlertCircle, AlertTriangle, UserCheck, ArrowLeft, Package, ExternalLink, Wallet, FileBarChart2, RotateCcw, Stamp, PenTool
} from 'lucide-react';
import { AdminLayout } from '../components/AdminLayout';
import { ConfirmModal } from '../components/ConfirmModal';
import {
  InvoiceDocument,
  InvoiceBusinessInfo,
  DEFAULT_INVOICE_BUSINESS_INFO,
} from '../components/InvoiceDocument';
import { InvoicePaymentsView } from '../components/InvoicePaymentsView';
import { InvoiceReportView } from '../components/InvoiceReportView';
import {
  DualCurrencyPriceInput,
  MonetarySectionState,
  createMonetaryState,
  parseMonetaryNumber,
  parseValidRate,
  roundUsd,
  validateMonetarySection,
} from '../components/DualCurrencyPriceInput';
import { downloadInvoicePdf, printInvoiceElement, serializeElementForPdf } from '../utils/invoiceExport';
import { invoiceApi, customerApi, orderApi, websiteContentApi, whatsappApi, LinkedWhatsAppStatus } from '../api';
import { AdminInvoice, AdminOrder, Customer, InvoiceItem, ResolvedInvoiceApprovalAssets } from '../types';
import { useAuth } from '../context/AuthContext';
import { useSettings } from '../context/SettingsContext';
import { useFeature } from '../context/FeatureFlagsContext';
import { FeatureUnavailable } from '../components/FeatureUnavailable';
import { useNavigationGuard, useUnsavedChangesCheck } from '../context/NavigationGuardContext';
import { formatPhoneNumber } from '../utils/formatters';
import { phoneKey } from '../utils/phoneKey';

interface EditableProductRow {
  id: string;
  sourceOrderId?: string;
  rowKind?: 'product' | 'shipping';
  orderMeta?: string;
  productName: string;
  quantity: string;
  unitPriceUsd: string;
  unitPriceIqd: string;
  sourceCurrency: 'USD' | 'IQD';
  // Manual product row pricing fields (reusing Add Order pricing mechanism)
  shippingWeightKg?: string;
  costSection?: MonetarySectionState;
  sellingSection?: MonetarySectionState;
  costShippingSection?: MonetarySectionState;
  sellShippingSection?: MonetarySectionState;
  discountSection?: MonetarySectionState;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

const parsePos = (raw: string): number => {
  const n = Number((raw || '').trim());
  return Number.isFinite(n) && n >= 0 ? n : 0;
};

const getTodayIso = (): string => {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
};

const getInvoiceYearMonthPrefix = (dateStr: string): string => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec((dateStr || '').trim());
  if (match) return `${match[1].slice(-2)}${match[2]}`;
  const d = new Date();
  return `${String(d.getFullYear()).slice(-2)}${String(d.getMonth() + 1).padStart(2, '0')}`;
};

const computeNextInvoiceId = (
  dateStr: string,
  existingInvoices: AdminInvoice[],
  editingOriginalInvoiceId?: string | null
): string => {
  const prefix = getInvoiceYearMonthPrefix(dateStr);
  if (editingOriginalInvoiceId && /^\d{6,}$/.test(editingOriginalInvoiceId.trim())) {
    return `${prefix}${editingOriginalInvoiceId.trim().slice(4)}`;
  }
  const usedSet = new Set(existingInvoices.map((inv) => String(inv.invoiceId || '')));
  let seq = existingInvoices.length + 1;
  let candidate = `${prefix}${String(seq).padStart(2, '0')}`;
  while (usedSet.has(candidate)) {
    seq += 1;
    candidate = `${prefix}${String(seq).padStart(2, '0')}`;
  }
  return candidate;
};

const orderToInvoiceRows = (ord: AdminOrder, fallbackRate: number): EditableProductRow[] => {
  const baseRate = ord.sellingExchangeRate || ord.exchangeRate || fallbackRate || 1500;
  const metaParts = [
    ord.orderId,
    ord.shippingMethod,
    ord.originCountry && ord.destinationCountry ? `${ord.originCountry} → ${ord.destinationCountry}` : '',
    ord.status,
  ].filter(Boolean);
  const metaStr = metaParts.join(' · ');

  if (Array.isArray(ord.items) && ord.items.length > 0) {
    return ord.items.map((it, idx) => {
      const qty = it.quantity && it.quantity > 0 ? it.quantity : 1;
      const rate = it.sellingExchangeRate || baseRate;
      const unitUsd = round2(it.sellingPriceUsd ?? 0);
      const unitIqd =
        it.sellingPriceIqd !== undefined && it.sellingPriceIqd > 0
          ? Math.round(it.sellingPriceIqd)
          : Math.round(unitUsd * rate);
      return {
        id: `row-${Date.now().toString(36)}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
        sourceOrderId: ord.orderId,
        rowKind: 'product',
        orderMeta: metaStr,
        productName: it.productName || '',
        quantity: String(qty),
        unitPriceUsd: String(unitUsd),
        unitPriceIqd: unitIqd > 0 ? String(unitIqd) : '0',
        sourceCurrency: it.sellingSourceCurrency === 'IQD' ? 'IQD' : 'USD',
      };
    });
  }

  const qty = ord.quantity && ord.quantity > 0 ? ord.quantity : 1;
  const rawUnitUsd = ord.sellingPriceUsd ?? ord.productPrice ?? 0;
  const unitUsd = rawUnitUsd > 0 ? round2(rawUnitUsd) : (ord.totalPrice > 0 ? round2(ord.totalPrice / qty) : 0);
  const unitIqd =
    ord.sellingPriceIqd !== undefined && ord.sellingPriceIqd > 0
      ? Math.round(ord.sellingPriceIqd)
      : Math.round(unitUsd * baseRate);

  return [
    {
      id: `row-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
      sourceOrderId: ord.orderId,
      rowKind: 'product',
      orderMeta: metaStr,
      productName: ord.productName || '',
      quantity: String(qty),
      unitPriceUsd: String(unitUsd),
      unitPriceIqd: unitIqd > 0 ? String(unitIqd) : '0',
      sourceCurrency: ord.sellingSourceCurrency === 'IQD' ? 'IQD' : 'USD',
    },
  ];
};

const rowMatchesOrder = (row: EditableProductRow, ord: AdminOrder): boolean => {
  if (row.sourceOrderId && ord.orderId) {
    return row.sourceOrderId.toLowerCase() === ord.orderId.toLowerCase();
  }
  if (!row.sourceOrderId) {
    const rowName = row.productName.trim().toLowerCase();
    const ordName = (ord.productName || '').trim().toLowerCase();
    if (rowName && ordName && rowName === ordName && parsePos(row.quantity) === (ord.quantity || 1)) {
      return true;
    }
  }
  return false;
};

const isOrderInRows = (ord: AdminOrder, currentRows: EditableProductRow[]): boolean =>
  currentRows.some((r) => rowMatchesOrder(r, ord));

const makeEmptyRow = (defaultRate = 1500): EditableProductRow => ({
  id: `row-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
  productName: '',
  quantity: '1',
  unitPriceUsd: '',
  unitPriceIqd: '',
  sourceCurrency: 'USD',
  shippingWeightKg: '',
  costSection: createMonetaryState(0, 0, defaultRate, 'USD'),
  sellingSection: createMonetaryState(0, 0, defaultRate, 'USD'),
  costShippingSection: createMonetaryState(0, 0, defaultRate, 'USD'),
  sellShippingSection: createMonetaryState(0, 0, defaultRate, 'USD'),
  discountSection: createMonetaryState(0, 0, defaultRate, 'USD'),
});

const itemHasManualPricing = (it: InvoiceItem): boolean =>
  !it.sourceOrderId &&
  (it.costPriceUsd !== undefined ||
    it.sellingPriceUsd !== undefined ||
    it.costShippingFeeUsd !== undefined ||
    it.sellShippingFeeUsd !== undefined ||
    it.discountUsd !== undefined ||
    it.shippingWeightKg !== undefined);

const isEmptyManualRow = (row: EditableProductRow): boolean =>
  !row.sourceOrderId &&
  !row.productName.trim() &&
  !row.unitPriceUsd &&
  !row.unitPriceIqd &&
  !(row.shippingWeightKg || '').trim() &&
  !(row.costSection?.usd || '').trim() &&
  !(row.costSection?.iqd || '').trim() &&
  !(row.sellingSection?.usd || '').trim() &&
  !(row.sellingSection?.iqd || '').trim() &&
  !(row.costShippingSection?.usd || '').trim() &&
  !(row.costShippingSection?.iqd || '').trim() &&
  !(row.sellShippingSection?.usd || '').trim() &&
  !(row.sellShippingSection?.iqd || '').trim() &&
  !(row.discountSection?.usd || '').trim() &&
  !(row.discountSection?.iqd || '').trim();

const computeManualRowTotals = (row: EditableProductRow, fallbackRate: number) => {
  const qty = parsePos(row.quantity);
  const weightKg = parseMonetaryNumber(row.shippingWeightKg || '');
  const weightMult = weightKg > 0 ? weightKg : 1;

  const costSec = row.costSection || createMonetaryState(0, 0, fallbackRate, 'USD');
  const sellSec = row.sellingSection || createMonetaryState(parsePos(row.unitPriceUsd), parsePos(row.unitPriceIqd), fallbackRate, 'USD');
  const costShipSec = row.costShippingSection || createMonetaryState(0, 0, fallbackRate, 'USD');
  const sellShipSec = row.sellShippingSection || createMonetaryState(0, 0, fallbackRate, 'USD');
  const discSec = row.discountSection || createMonetaryState(0, 0, fallbackRate, 'USD');

  const costUnitUsd = roundUsd(parseMonetaryNumber(costSec.usd));
  const costUnitIqd = Math.round(parseMonetaryNumber(costSec.iqd));
  const sellingUnitUsd = roundUsd(parseMonetaryNumber(sellSec.usd));
  const sellingUnitIqd = Math.round(parseMonetaryNumber(sellSec.iqd));

  const costShippingUnitUsd = roundUsd(parseMonetaryNumber(costShipSec.usd));
  const costShippingUnitIqd = Math.round(parseMonetaryNumber(costShipSec.iqd));
  const sellShippingUnitUsd = roundUsd(parseMonetaryNumber(sellShipSec.usd));
  const sellShippingUnitIqd = Math.round(parseMonetaryNumber(sellShipSec.iqd));

  const costShippingTotalUsd = roundUsd(weightMult * costShippingUnitUsd);
  const costShippingTotalIqd = Math.round(weightMult * costShippingUnitIqd);
  const shippingTotalUsd = roundUsd(weightMult * sellShippingUnitUsd);
  const shippingTotalIqd = Math.round(weightMult * sellShippingUnitIqd);

  const discountUsd = roundUsd(parseMonetaryNumber(discSec.usd));
  const discountIqd = Math.round(parseMonetaryNumber(discSec.iqd));

  const costTotalUsd = roundUsd(qty * costUnitUsd);
  const costTotalIqd = Math.round(qty * costUnitIqd);
  const sellingTotalUsd = roundUsd(qty * sellingUnitUsd);
  const sellingTotalIqd = Math.round(qty * sellingUnitIqd);

  const grossTotalUsd = roundUsd(sellingTotalUsd + shippingTotalUsd);
  const grossTotalIqd = Math.round(sellingTotalIqd + shippingTotalIqd);
  const totalPriceUsd = Math.max(0, roundUsd(grossTotalUsd - discountUsd));
  const totalPriceIqd = Math.max(0, Math.round(grossTotalIqd - discountIqd));

  const profitUsd = roundUsd(sellingTotalUsd + shippingTotalUsd - costTotalUsd - costShippingTotalUsd - discountUsd);
  const profitIqd = Math.round(sellingTotalIqd + shippingTotalIqd - costTotalIqd - costShippingTotalIqd - discountIqd);

  return {
    qty,
    weightKg,
    costUnitUsd,
    costUnitIqd,
    sellingUnitUsd,
    sellingUnitIqd,
    costShippingUnitUsd,
    costShippingUnitIqd,
    sellShippingUnitUsd,
    sellShippingUnitIqd,
    costShippingTotalUsd,
    costShippingTotalIqd,
    shippingTotalUsd,
    shippingTotalIqd,
    discountUsd,
    discountIqd,
    costTotalUsd,
    costTotalIqd,
    sellingTotalUsd,
    sellingTotalIqd,
    grossTotalUsd,
    grossTotalIqd,
    totalPriceUsd,
    totalPriceIqd,
    profitUsd,
    profitIqd,
  };
};

const sanitizeDecimal = (raw: string): string | null => {
  const trimmed = raw.trim();
  if (trimmed === '') return '';
  if (trimmed.startsWith('-')) return null;
  if (!/^\d*\.?\d*$/.test(trimmed)) return null;
  return trimmed;
};

const WhatsAppIcon: React.FC<{ className?: string }> = ({ className = 'w-4 h-4' }) => (
  <svg viewBox="0 0 32 32" fill="currentColor" className={className} aria-hidden="true">
    <path d="M16.004 2.667C8.65 2.667 2.667 8.65 2.667 16c0 2.353.614 4.651 1.781 6.676L2.667 29.333l6.835-1.792A13.28 13.28 0 0 0 16.004 29.333C23.358 29.333 29.333 23.35 29.333 16S23.358 2.667 16.004 2.667zm0 24.426a11.08 11.08 0 0 1-5.647-1.547l-.405-.24-4.057 1.064 1.083-3.956-.264-.42a11.073 11.073 0 0 1-1.7-5.994c0-6.112 4.974-11.087 11.09-11.087 2.961 0 5.745 1.154 7.838 3.249a11.01 11.01 0 0 1 3.248 7.838c0 6.115-4.976 11.093-11.086 11.093zm6.085-8.308c-.334-.167-1.974-.974-2.28-1.085-.305-.111-.528-.167-.751.167-.222.333-.862 1.085-1.057 1.307-.194.222-.389.25-.722.083-.334-.167-1.409-.519-2.683-1.655-.992-.885-1.662-1.978-1.856-2.312-.195-.333-.021-.514.146-.68.15-.149.334-.389.5-.583.167-.195.223-.334.334-.556.111-.223.056-.417-.028-.584-.083-.167-.751-1.807-1.029-2.474-.271-.65-.546-.562-.751-.573l-.639-.011c-.223 0-.584.084-.89.417-.306.334-1.168 1.14-1.168 2.78 0 1.64 1.196 3.225 1.363 3.448.167.222 2.353 3.593 5.701 5.039.797.344 1.419.55 1.903.703.8.254 1.528.218 2.103.132.642-.096 1.974-.807 2.253-1.586.278-.779.278-1.446.195-1.586-.084-.139-.306-.222-.64-.389z" />
  </svg>
);

const WHATSAPP_STATUS_META: Record<string, { label: string; className: string }> = {
  accepted: { label: 'WA Accepted', className: 'bg-sky-50 text-sky-700 border-sky-200' },
  sent: { label: 'WA Sent', className: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  delivered: { label: 'WA Delivered', className: 'bg-emerald-100 text-emerald-800 border-emerald-300' },
  read: { label: 'WA Read', className: 'bg-teal-100 text-teal-800 border-teal-300' },
  failed: { label: 'WA Failed', className: 'bg-red-50 text-red-700 border-red-200' },
};

interface InvoiceFormSnapshotState {
  customerName: string;
  invoiceDate: string;
  customerPhone: string;
  customerAddress: string;
  exchangeRateInput: string;
  discountUsd: string;
  advanceUsd: string;
  notes: string;
  rows: EditableProductRow[];
}

const serializeInvoiceForm = (s: InvoiceFormSnapshotState): string =>
  JSON.stringify({
    customerName: s.customerName,
    invoiceDate: s.invoiceDate,
    customerPhone: s.customerPhone,
    customerAddress: s.customerAddress,
    exchangeRateInput: s.exchangeRateInput,
    discountUsd: s.discountUsd,
    advanceUsd: s.advanceUsd,
    notes: s.notes,
    rows: s.rows.map((r) => ({
      sourceOrderId: r.sourceOrderId || '',
      productName: r.productName,
      quantity: r.quantity,
      unitPriceUsd: r.unitPriceUsd,
      shippingWeightKg: r.shippingWeightKg || '',
      costSection: r.costSection,
      sellingSection: r.sellingSection,
      costShippingSection: r.costShippingSection,
      sellShippingSection: r.sellShippingSection,
      discountSection: r.discountSection,
    })),
  });

interface PendingInvoiceNav {
  type: 'list' | 'route' | 'back';
  target?: string;
}

// Switch: Admin -> Settings -> Website sections -> adminInvoices
export const AdminInvoices: React.FC = () => {
  const on = useFeature('adminInvoices');
  if (!on) {
    return (
      <AdminLayout>
        <FeatureUnavailable backTo="/admin" />
      </AdminLayout>
    );
  }
  return <AdminInvoicesInner />;
};

const AdminInvoicesInner: React.FC = () => {
  const { user } = useAuth();
  const isSuperAdmin = (user?.role || '').toLowerCase() === 'admin';
  const waOn = useFeature('whatsappMessaging');
  const refundsOn = useFeature('invoiceRefunds');
  const { usdToIqdRate } = useSettings();
  const navigate = useNavigate();
  const { registerGuard } = useNavigationGuard();

  const [invoices, setInvoices] = useState<AdminInvoice[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [orders, setOrders] = useState<AdminOrder[]>([]);
  const [businessInfo, setBusinessInfo] = useState<InvoiceBusinessInfo>(DEFAULT_INVOICE_BUSINESS_INFO);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');

  // View state: 'list', 'form' (Create/Edit), 'payments' (Partial/Full Payment Manager), or 'report' (Full Report)
  const [viewMode, setViewMode] = useState<'list' | 'form' | 'payments' | 'report'>('list');
  const [activeSubPageInvoiceKey, setActiveSubPageInvoiceKey] = useState<string | null>(null);
  const [editingInvoiceId, setEditingInvoiceId] = useState<string | null>(null);
  const [editingOriginalInvoiceId, setEditingOriginalInvoiceId] = useState<string | null>(null);

  // Form fields
  const [selectedCustomerId, setSelectedCustomerId] = useState('');
  const [selectedOrderId, setSelectedOrderId] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [invoiceDate, setInvoiceDate] = useState(getTodayIso());
  const [customerPhone, setCustomerPhone] = useState('');
  const [customerAddress, setCustomerAddress] = useState('');
  const [exchangeRateInput, setExchangeRateInput] = useState(String(usdToIqdRate || 1500));
  const [rows, setRows] = useState<EditableProductRow[]>([makeEmptyRow()]);
  const [discountUsd, setDiscountUsd] = useState('');
  const [discountIqd, setDiscountIqd] = useState('');
  const [advanceUsd, setAdvanceUsd] = useState('');
  const [advanceIqd, setAdvanceIqd] = useState('');
  const [notes, setNotes] = useState('');

  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [bannerSuccess, setBannerSuccess] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  // Preview modal, stamp/signature state, refund modal & delete modal
  const [previewInvoice, setPreviewInvoice] = useState<AdminInvoice | null>(null);
  const [previewApprovalAssets, setPreviewApprovalAssets] = useState<ResolvedInvoiceApprovalAssets | null>(null);
  const [directExportApprovalAssets, setDirectExportApprovalAssets] = useState<ResolvedInvoiceApprovalAssets | null>(null);
  const [togglingApproval, setTogglingApproval] = useState<'stamp' | 'signature' | null>(null);
  const [previewApprovalError, setPreviewApprovalError] = useState<string | null>(null);
  const [previewApprovalNotice, setPreviewApprovalNotice] = useState<string | null>(null);
  const [refundTarget, setRefundTarget] = useState<AdminInvoice | null>(null);
  const [refundAmountUsd, setRefundAmountUsd] = useState('');
  const [refundAmountIqd, setRefundAmountIqd] = useState('');
  const [refundRateInput, setRefundRateInput] = useState('');
  const [refundSourceCurrency, setRefundSourceCurrency] = useState<'USD' | 'IQD'>('USD');
  const [refundReason, setRefundReason] = useState('');
  const [refundAdminNote, setRefundAdminNote] = useState('');
  const [refundError, setRefundError] = useState<string | null>(null);
  const [refundSubmitting, setRefundSubmitting] = useState(false);
  const [refundRequestId, setRefundRequestId] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<AdminInvoice | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Unsaved changes guard state
  const [initialFormSnapshot, setInitialFormSnapshot] = useState<string | null>(null);
  const [showUnsavedModal, setShowUnsavedModal] = useState(false);
  const [pendingNav, setPendingNav] = useState<PendingInvoiceNav | null>(null);
  const bypassGuardRef = useRef(false);

  const currentFormSnapshot = useMemo(
    () =>
      serializeInvoiceForm({
        customerName,
        invoiceDate,
        customerPhone,
        customerAddress,
        exchangeRateInput,
        discountUsd,
        advanceUsd,
        notes,
        rows,
      }),
    [customerName, invoiceDate, customerPhone, customerAddress, exchangeRateInput, discountUsd, advanceUsd, notes, rows]
  );

  const hasUnsavedChanges =
    viewMode === 'form' && initialFormSnapshot !== null && currentFormSnapshot !== initialFormSnapshot;

  useUnsavedChangesCheck(hasUnsavedChanges);

  // Guard sidebar route clicks while editing/creating an invoice with unsaved changes
  useEffect(() => {
    const unregister = registerGuard((targetPath: string) => {
      if (bypassGuardRef.current) return true;
      if (hasUnsavedChanges) {
        setPendingNav(
          targetPath === '/admin/invoices'
            ? { type: 'list' }
            : { type: 'route', target: targetPath }
        );
        setShowUnsavedModal(true);
        return false;
      }
      return true;
    });
    return () => {
      unregister();
    };
  }, [hasUnsavedChanges, registerGuard]);

  // Guard browser back/forward button while editing/creating an invoice with unsaved changes
  useEffect(() => {
    if (!hasUnsavedChanges) return;
    window.history.pushState({ invoiceUnsavedGuard: true }, '', window.location.href);

    const handlePopState = (e: PopStateEvent) => {
      if (bypassGuardRef.current) return;
      e.preventDefault();
      window.history.pushState({ invoiceUnsavedGuard: true }, '', window.location.href);
      setPendingNav({ type: 'back' });
      setShowUnsavedModal(true);
    };

    window.addEventListener('popstate', handlePopState);
    return () => {
      window.removeEventListener('popstate', handlePopState);
    };
  }, [hasUnsavedChanges]);

  // Warn before browser tab close / reload when there are unsaved invoice edits
  useEffect(() => {
    if (!hasUnsavedChanges) return;
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [hasUnsavedChanges]);

  // Export busy indicator, per-invoice WhatsApp send lock, retry target, & off-screen render target
  const [exportingKey, setExportingKey] = useState<string | null>(null);
  const [sendingWhatsAppIds, setSendingWhatsAppIds] = useState<Record<string, boolean>>({});
  const [failedWhatsAppRetry, setFailedWhatsAppRetry] = useState<{ invoice: AdminInvoice; message: string } | null>(null);
  const [directExportInvoice, setDirectExportInvoice] = useState<AdminInvoice | null>(null);
  const previewSheetRef = useRef<HTMLDivElement | null>(null);
  const directExportRef = useRef<HTMLDivElement | null>(null);
  const [lastAddedManualRowId, setLastAddedManualRowId] = useState<string | null>(null);
  const manualRowRefs = useRef<Record<string, HTMLDivElement | null>>({});

  const handleAddManualProductRow = () => {
    const nextRow = makeEmptyRow(effectiveRate);
    setRows((prev) => [...prev, nextRow]);
    setLastAddedManualRowId(nextRow.id);
  };

  // Smoothly scroll down to a newly added manual product row right after it renders (same as Add Order)
  useEffect(() => {
    if (!lastAddedManualRowId) return;
    const rafId = window.requestAnimationFrame(() => {
      const el = manualRowRefs.current[lastAddedManualRowId];
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
      setLastAddedManualRowId(null);
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [lastAddedManualRowId, rows]);

  // Linked WhatsApp sender (+964 751 194 6651) state & connection modal
  const [waStatus, setWaStatus] = useState<LinkedWhatsAppStatus | null>(null);
  const [showWaModal, setShowWaModal] = useState(false);
  const [waConnectMode, setWaConnectMode] = useState<'qr' | 'pairing'>('qr');
  const [waSenderPhoneInput, setWaSenderPhoneInput] = useState('+964 751 194 6651');
  const [waBusy, setWaBusy] = useState(false);
  const [pendingWhatsAppInvoice, setPendingWhatsAppInvoice] = useState<AdminInvoice | null>(null);
  const prevWaConnectedRef = useRef(false);

  const refreshWhatsAppStatus = async () => {
    if (!isSuperAdmin) return;
    try {
      const res = await whatsappApi.getStatus();
      if (res?.linkedDevice) {
        setWaStatus(res.linkedDevice);
      }
    } catch {}
  };

  useEffect(() => {
    if (!isSuperAdmin) return;
    refreshWhatsAppStatus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isSuperAdmin]);

  // Poll WhatsApp link status while the connection modal is open (or connecting)
  useEffect(() => {
    if (!isSuperAdmin) return;
    if (!showWaModal && waStatus?.state !== 'connecting') return;
    const timer = setInterval(() => {
      refreshWhatsAppStatus();
    }, 2000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isSuperAdmin, showWaModal, waStatus?.state]);

  // Auto-close modal & send any queued invoice the moment WhatsApp finishes connecting
  useEffect(() => {
    const isNowConnected = Boolean(waStatus?.connected);
    const wasConnected = prevWaConnectedRef.current;
    prevWaConnectedRef.current = isNowConnected;

    if (isNowConnected && !wasConnected) {
      if (showWaModal) {
        setShowWaModal(false);
        setBannerSuccess(
          `WhatsApp connected (${waStatus?.connectedPhone || waStatus?.defaultSenderPhone || '+9647511946651'}). Ready to send PDF invoices directly!`
        );
        setTimeout(() => setBannerSuccess(null), 5000);
      }
      if (pendingWhatsAppInvoice) {
        const queued = pendingWhatsAppInvoice;
        setPendingWhatsAppInvoice(null);
        void handleSendInvoiceViaWhatsApp(queued, true);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [waStatus?.connected]);

  const handleOpenWhatsAppModal = async (autoStartMode?: 'qr' | 'pairing', queuedInvoice?: AdminInvoice | null) => {
    if (queuedInvoice !== undefined) {
      setPendingWhatsAppInvoice(queuedInvoice);
    }
    const mode = autoStartMode || waConnectMode;
    setWaConnectMode(mode);
    setShowWaModal(true);
    setWaBusy(true);
    try {
      const res = await whatsappApi.connect({
        mode,
        phoneNumber: waSenderPhoneInput,
      });
      if (res?.linkedDevice) {
        setWaStatus(res.linkedDevice);
      }
    } catch (err: any) {
      setActionError(err?.message || 'Could not start WhatsApp connection.');
    } finally {
      setWaBusy(false);
    }
  };

  const handleSwitchWhatsAppMode = async (mode: 'qr' | 'pairing', forceNew = false) => {
    setWaConnectMode(mode);
    setWaBusy(true);
    try {
      const res = await whatsappApi.connect({
        mode,
        phoneNumber: waSenderPhoneInput,
        forceNew: forceNew || mode === 'pairing',
      });
      if (res?.linkedDevice) {
        setWaStatus(res.linkedDevice);
      }
    } catch (err: any) {
      setActionError(err?.message || 'Could not start WhatsApp linking.');
    } finally {
      setWaBusy(false);
    }
  };

  const handleDisconnectWhatsApp = async () => {
    setWaBusy(true);
    try {
      const res = await whatsappApi.disconnect(true);
      if (res?.linkedDevice) {
        setWaStatus(res.linkedDevice);
      }
      setBannerSuccess('WhatsApp disconnected. You can link your number again anytime.');
      setTimeout(() => setBannerSuccess(null), 4000);
    } catch (err: any) {
      setActionError(err?.message || 'Could not disconnect WhatsApp.');
    } finally {
      setWaBusy(false);
    }
  };

  const loadData = async () => {
    setLoading(true);
    try {
      const [invs, custs, ords, content] = await Promise.all([
        invoiceApi.getInvoices(),
        customerApi.getCustomers().catch(() => []),
        orderApi.getOrders().catch(() => []),
        websiteContentApi.getContent().catch(() => null),
      ]);
      setInvoices(invs);
      setCustomers(custs);
      setOrders(ords);
      if (content?.general) {
        const g = content.general;
        const phones = [g.phone, g.secondaryPhone]
          .map((p) => (p || '').trim())
          .filter(Boolean);
        setBusinessInfo({
          companyNameEn: DEFAULT_INVOICE_BUSINESS_INFO.companyNameEn,
          companyNameKu: g.companyName?.ku || DEFAULT_INVOICE_BUSINESS_INFO.companyNameKu,
          descriptionKu: DEFAULT_INVOICE_BUSINESS_INFO.descriptionKu,
          phones: phones.length >= 2 ? phones : DEFAULT_INVOICE_BUSINESS_INFO.phones,
          email: g.email || DEFAULT_INVOICE_BUSINESS_INFO.email,
          addressKu: DEFAULT_INVOICE_BUSINESS_INFO.addressKu,
          logoUrl: '/invoice-logo.png',
        });
      }
      setActionError(null);
    } catch (err: any) {
      setActionError(err?.message || 'Could not load invoices.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const effectiveRate = useMemo(() => {
    const r = Number(exchangeRateInput);
    return Number.isFinite(r) && r >= 1 && r <= 1000000 ? r : usdToIqdRate || 1500;
  }, [exchangeRateInput, usdToIqdRate]);

  const generatedInvoiceId = useMemo(
    () => computeNextInvoiceId(invoiceDate, invoices, editingOriginalInvoiceId),
    [invoiceDate, invoices, editingOriginalInvoiceId]
  );

  // Orders belonging to the currently selected customer
  const customerOrders = useMemo(() => {
    if (!selectedCustomerId) return [];
    const cust = customers.find(
      (c) =>
        (c.customerId || '').toLowerCase() === selectedCustomerId.toLowerCase() ||
        c._id === selectedCustomerId
    );
    if (!cust) return [];
    const custIdKey = (cust.customerId || '').trim().toLowerCase();
    const custPhones = [phoneKey(cust.phone), phoneKey(cust.secondaryPhone)].filter((k) => k.length >= 7);
    const custNameKey = (cust.name || '').trim().toLowerCase();

    return orders
      .filter((ord) => {
        const ordCid = (ord.customerId || '').trim().toLowerCase();
        if (custIdKey && ordCid && ordCid === custIdKey) return true;
        const ordPhoneKey = phoneKey(ord.phone);
        if (ordPhoneKey.length >= 7 && custPhones.includes(ordPhoneKey)) return true;
        if (custNameKey && (ord.customerName || '').trim().toLowerCase() === custNameKey) return true;
        return false;
      })
      .sort((a, b) => {
        const ta = new Date(a.updatedAt || a.createdAt || 0).getTime();
        const tb = new Date(b.updatedAt || b.createdAt || 0).getTime();
        return tb - ta;
      });
  }, [selectedCustomerId, customers, orders]);

  // Compute live invoice object from current form state (used both for saving and live A4 preview)
  const computedDraftInvoice = useMemo<AdminInvoice>(() => {
    let manualDiscountSumUsd = 0;
    let manualDiscountSumIqd = 0;

    const items: InvoiceItem[] = rows.map((r) => {
      if (r.sourceOrderId) {
        const qty = parsePos(r.quantity);
        const uUsd = round2(parsePos(r.unitPriceUsd));
        const uIqd = Math.round(parsePos(r.unitPriceIqd));
        return {
          sourceOrderId: r.sourceOrderId,
          productName: r.productName.trim(),
          quantity: qty,
          unitPriceUsd: uUsd,
          unitPriceIqd: uIqd,
          totalUsd: round2(qty * uUsd),
          totalIqd: Math.round(qty * uIqd),
        };
      }

      const calc = computeManualRowTotals(r, effectiveRate);
      const costRate = parseValidRate(r.costSection?.exchangeRate || '') || effectiveRate;
      const sellingRate = parseValidRate(r.sellingSection?.exchangeRate || '') || effectiveRate;
      const costShippingRate = parseValidRate(r.costShippingSection?.exchangeRate || '') || effectiveRate;
      const sellShippingRate = parseValidRate(r.sellShippingSection?.exchangeRate || '') || effectiveRate;
      const discountRate = parseValidRate(r.discountSection?.exchangeRate || '') || effectiveRate;

      manualDiscountSumUsd = round2(manualDiscountSumUsd + calc.discountUsd);
      manualDiscountSumIqd = Math.round(manualDiscountSumIqd + calc.discountIqd);

      return {
        productName: r.productName.trim(),
        quantity: calc.qty,
        unitPriceUsd: calc.sellingUnitUsd,
        unitPriceIqd: calc.sellingUnitIqd,
        totalUsd: calc.grossTotalUsd,
        totalIqd: calc.grossTotalIqd,
        shippingWeightKg: calc.weightKg,
        costPriceUsd: calc.costUnitUsd,
        costPriceIqd: calc.costUnitIqd,
        costExchangeRate: costRate,
        costSourceCurrency: r.costSection?.sourceCurrency || 'USD',
        sellingPriceUsd: calc.sellingUnitUsd,
        sellingPriceIqd: calc.sellingUnitIqd,
        sellingExchangeRate: sellingRate,
        sellingSourceCurrency: r.sellingSection?.sourceCurrency || 'USD',
        costShippingFeeUsd: calc.costShippingUnitUsd,
        costShippingFeeIqd: calc.costShippingUnitIqd,
        costShippingExchangeRate: costShippingRate,
        costShippingSourceCurrency: r.costShippingSection?.sourceCurrency || 'USD',
        sellShippingFeeUsd: calc.sellShippingUnitUsd,
        sellShippingFeeIqd: calc.sellShippingUnitIqd,
        sellShippingExchangeRate: sellShippingRate,
        sellShippingSourceCurrency: r.sellShippingSection?.sourceCurrency || 'USD',
        shippingFee: calc.shippingTotalUsd,
        shippingFeeIqd: calc.shippingTotalIqd,
        discountUsd: calc.discountUsd,
        discountIqd: calc.discountIqd,
        discountExchangeRate: discountRate,
        discountSourceCurrency: r.discountSection?.sourceCurrency || 'USD',
      };
    });

    const subtotalUsd = round2(items.reduce((s, it) => s + it.totalUsd, 0));
    const subtotalIqd = Math.round(items.reduce((s, it) => s + it.totalIqd, 0));
    const discU = round2(parsePos(discountUsd) + manualDiscountSumUsd);
    const discI = Math.round(parsePos(discountIqd) + manualDiscountSumIqd);
    const advU = round2(parsePos(advanceUsd));
    const advI = Math.round(parsePos(advanceIqd));

    const remainingBalanceUsd = Math.max(0, round2(subtotalUsd - discU - advU));
    const remainingBalanceIqd = Math.max(0, Math.round(subtotalIqd - discI - advI));

    return {
      _id: editingInvoiceId || undefined,
      invoiceId: generatedInvoiceId,
      invoiceDate,
      customerId: selectedCustomerId,
      customerName: customerName.trim(),
      customerPhone: customerPhone.trim(),
      customerAddress: customerAddress.trim(),
      exchangeRate: effectiveRate,
      items,
      subtotalUsd,
      subtotalIqd,
      discountUsd: discU,
      discountIqd: discI,
      advancePaymentUsd: advU,
      advancePaymentIqd: advI,
      remainingBalanceUsd,
      remainingBalanceIqd,
      notes: notes.trim(),
    };
  }, [
    editingInvoiceId,
    generatedInvoiceId,
    invoiceDate,
    selectedCustomerId,
    customerName,
    customerPhone,
    customerAddress,
    effectiveRate,
    rows,
    discountUsd,
    discountIqd,
    advanceUsd,
    advanceIqd,
    notes,
  ]);

  const resetForm = () => {
    setEditingInvoiceId(null);
    setEditingOriginalInvoiceId(null);
    setSelectedCustomerId('');
    setSelectedOrderId('');
    setCustomerName('');
    setInvoiceDate(getTodayIso());
    setCustomerPhone('');
    setCustomerAddress('');
    setExchangeRateInput(String(usdToIqdRate || 1500));
    setRows([makeEmptyRow(usdToIqdRate || 1500)]);
    setDiscountUsd('');
    setDiscountIqd('');
    setAdvanceUsd('');
    setAdvanceIqd('');
    setNotes('');
    setFormError(null);
    setInitialFormSnapshot(null);
  };

  const openCreateForm = () => {
    const today = getTodayIso();
    const numRate = usdToIqdRate || 1500;
    const rate = String(numRate);
    const initialRows = [makeEmptyRow(numRate)];

    setEditingInvoiceId(null);
    setEditingOriginalInvoiceId(null);
    setSelectedCustomerId('');
    setSelectedOrderId('');
    setCustomerName('');
    setInvoiceDate(today);
    setCustomerPhone('');
    setCustomerAddress('');
    setExchangeRateInput(rate);
    setRows(initialRows);
    setDiscountUsd('');
    setDiscountIqd('');
    setAdvanceUsd('');
    setAdvanceIqd('');
    setNotes('');
    setFormError(null);
    setInitialFormSnapshot(
      serializeInvoiceForm({
        customerName: '',
        invoiceDate: today,
        customerPhone: '',
        customerAddress: '',
        exchangeRateInput: rate,
        discountUsd: '',
        advanceUsd: '',
        notes: '',
        rows: initialRows,
      })
    );
    setViewMode('form');
    orderApi.getOrders().then(setOrders).catch(() => {});
  };

  const openEditForm = (inv: AdminInvoice) => {
    const initialDate = inv.invoiceDate || getTodayIso();
    const initialName = inv.customerName || '';
    const initialPhone = inv.customerPhone || '';
    const initialAddress = inv.customerAddress || '';
    const initialRateNum = inv.exchangeRate || usdToIqdRate || 1500;
    const initialRate = String(initialRateNum);
    const savedManualDiscU = round2(
      (inv.items || []).reduce((s, it) => s + (!it.sourceOrderId ? Number(it.discountUsd) || 0 : 0), 0)
    );
    const savedManualDiscI = Math.round(
      (inv.items || []).reduce((s, it) => s + (!it.sourceOrderId ? Number(it.discountIqd) || 0 : 0), 0)
    );
    const orderOnlyDiscU = Math.max(0, round2((inv.discountUsd || 0) - savedManualDiscU));
    const orderOnlyDiscI = Math.max(0, Math.round((inv.discountIqd || 0) - savedManualDiscI));
    const initialDiscountU = orderOnlyDiscU > 0 ? String(orderOnlyDiscU) : '';
    const initialDiscountI = orderOnlyDiscI > 0 ? String(orderOnlyDiscI) : '';
    const initialAdvanceU = inv.advancePaymentUsd ? String(inv.advancePaymentUsd) : '';
    const initialAdvanceI = inv.advancePaymentIqd ? String(Math.round(inv.advancePaymentIqd)) : '';
    const initialNotes = inv.notes || '';

    setEditingInvoiceId(inv._id || inv.invoiceId);
    setEditingOriginalInvoiceId(inv.invoiceId || null);
    setSelectedCustomerId(inv.customerId || '');
    setSelectedOrderId('');
    setCustomerName(initialName);
    setInvoiceDate(initialDate);
    setCustomerPhone(initialPhone);
    setCustomerAddress(initialAddress);
    setExchangeRateInput(initialRate);
    const invCustomerIdKey = (inv.customerId || '').trim().toLowerCase();
    const invPhoneKey = phoneKey(inv.customerPhone);
    const invNameKey = (inv.customerName || '').trim().toLowerCase();
    const candidateOrders = orders.filter((ord) => {
      const ordCid = (ord.customerId || '').trim().toLowerCase();
      if (invCustomerIdKey && ordCid && ordCid === invCustomerIdKey) return true;
      const ordP = phoneKey(ord.phone);
      if (invPhoneKey.length >= 7 && ordP === invPhoneKey) return true;
      if (invNameKey && (ord.customerName || '').trim().toLowerCase() === invNameKey) return true;
      return false;
    });

    const mappedRows: EditableProductRow[] =
      inv.items && inv.items.length > 0
        ? inv.items.map((it) => {
            const isExplicitManual = itemHasManualPricing(it);
            const matchedOrder =
              (it.sourceOrderId
                ? orders.find((o) => o.orderId.toLowerCase() === it.sourceOrderId!.toLowerCase())
                : null) ||
              (!isExplicitManual
                ? candidateOrders.find(
                    (o) =>
                      (o.productName || '').trim().toLowerCase() === (it.productName || '').trim().toLowerCase() &&
                      (o.quantity || 1) === (it.quantity ?? 1)
                  )
                : null) ||
              null;
            const resolvedOrderId = it.sourceOrderId || matchedOrder?.orderId;
            const metaParts = matchedOrder
              ? [
                  matchedOrder.orderId,
                  matchedOrder.shippingMethod,
                  matchedOrder.originCountry && matchedOrder.destinationCountry
                    ? `${matchedOrder.originCountry} → ${matchedOrder.destinationCountry}`
                    : '',
                  matchedOrder.status,
                ].filter(Boolean)
              : [];

            if (resolvedOrderId) {
              return {
                id: `row-${Math.random().toString(36).slice(2, 9)}`,
                sourceOrderId: resolvedOrderId,
                orderMeta: metaParts.length > 0 ? metaParts.join(' · ') : undefined,
                productName: it.productName || '',
                quantity: String(it.quantity ?? 1),
                unitPriceUsd: it.unitPriceUsd !== undefined ? String(it.unitPriceUsd) : '',
                unitPriceIqd: it.unitPriceIqd ? String(Math.round(it.unitPriceIqd)) : '',
                sourceCurrency: 'USD' as const,
              };
            }

            return {
              id: `row-${Math.random().toString(36).slice(2, 9)}`,
              productName: it.productName || '',
              quantity: String(it.quantity ?? 1),
              unitPriceUsd: it.unitPriceUsd !== undefined ? String(it.unitPriceUsd) : '',
              unitPriceIqd: it.unitPriceIqd ? String(Math.round(it.unitPriceIqd)) : '',
              sourceCurrency: it.sellingSourceCurrency === 'IQD' ? 'IQD' : 'USD',
              shippingWeightKg: it.shippingWeightKg && it.shippingWeightKg > 0 ? String(it.shippingWeightKg) : '',
              costSection: createMonetaryState(
                it.costPriceUsd ?? 0,
                it.costPriceIqd,
                it.costExchangeRate || initialRateNum,
                it.costSourceCurrency || 'USD'
              ),
              sellingSection: createMonetaryState(
                it.sellingPriceUsd ?? it.unitPriceUsd ?? 0,
                it.sellingPriceIqd ?? it.unitPriceIqd,
                it.sellingExchangeRate || initialRateNum,
                it.sellingSourceCurrency || 'USD'
              ),
              costShippingSection: createMonetaryState(
                it.costShippingFeeUsd ?? 0,
                it.costShippingFeeIqd,
                it.costShippingExchangeRate || initialRateNum,
                it.costShippingSourceCurrency || 'USD'
              ),
              sellShippingSection: createMonetaryState(
                it.sellShippingFeeUsd ?? it.shippingFee ?? 0,
                it.sellShippingFeeIqd ?? it.shippingFeeIqd,
                it.sellShippingExchangeRate || initialRateNum,
                it.sellShippingSourceCurrency || 'USD'
              ),
              discountSection: createMonetaryState(
                it.discountUsd ?? 0,
                it.discountIqd,
                it.discountExchangeRate || initialRateNum,
                it.discountSourceCurrency || 'USD'
              ),
            };
          })
        : [makeEmptyRow(initialRateNum)];

    setRows(mappedRows);
    setDiscountUsd(initialDiscountU);
    setDiscountIqd(initialDiscountI);
    setAdvanceUsd(initialAdvanceU);
    setAdvanceIqd(initialAdvanceI);
    setNotes(initialNotes);
    setFormError(null);
    setInitialFormSnapshot(
      serializeInvoiceForm({
        customerName: initialName,
        invoiceDate: initialDate,
        customerPhone: initialPhone,
        customerAddress: initialAddress,
        exchangeRateInput: initialRate,
        discountUsd: initialDiscountU,
        advanceUsd: initialAdvanceU,
        notes: initialNotes,
        rows: mappedRows,
      })
    );
    setViewMode('form');
    orderApi.getOrders().then(setOrders).catch(() => {});
  };

  const handleSelectDirectoryCustomer = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const id = e.target.value;
    setSelectedCustomerId(id);
    setSelectedOrderId('');
    if (!id) return;
    const found = customers.find(
      (c) => (c.customerId || '').toLowerCase() === id.toLowerCase() || c._id === id
    );
    if (found) {
      setCustomerName(found.name || '');
      setCustomerPhone(formatPhoneNumber(found.phone || ''));
      setCustomerAddress(found.address || '');
    }
  };

  const syncDiscountsFromOrderRows = (nextRows: EditableProductRow[], fallbackRate: number) => {
    const uniqueOrderIds = Array.from(
      new Set(nextRows.map((r) => r.sourceOrderId).filter((id): id is string => Boolean(id)))
    );
    if (uniqueOrderIds.length === 0) return;

    const matchedOrders = uniqueOrderIds
      .map((id) => customerOrders.find((o) => o.orderId === id) || orders.find((o) => o.orderId === id))
      .filter((o): o is AdminOrder => Boolean(o));

    const totalDiscUsd = round2(matchedOrders.reduce((s, o) => s + (o.discountUsd || 0), 0));
    const totalDiscIqd = Math.round(
      matchedOrders.reduce(
        (s, o) =>
          s +
          (o.discountIqd !== undefined && o.discountIqd > 0
            ? o.discountIqd
            : Math.round((o.discountUsd || 0) * (o.discountExchangeRate || o.exchangeRate || fallbackRate))),
        0
      )
    );

    if (totalDiscUsd > 0 || totalDiscIqd > 0) {
      setDiscountUsd(totalDiscUsd > 0 ? String(totalDiscUsd) : '');
      setDiscountIqd(totalDiscIqd > 0 ? String(totalDiscIqd) : '');
    }
  };

  const appendOrderToInvoice = (ord: AdminOrder) => {
    if (isOrderInRows(ord, rows)) return;

    const hasNoDataYet = rows.length === 1 && isEmptyManualRow(rows[0]);
    const orderRate = ord.sellingExchangeRate || ord.exchangeRate || effectiveRate;
    if (hasNoDataYet && orderRate >= 1 && orderRate <= 1000000) {
      setExchangeRateInput(String(orderRate));
    }

    const newRows = orderToInvoiceRows(ord, orderRate);
    const nextRows = hasNoDataYet ? newRows : [...rows, ...newRows];
    setRows(nextRows);
    syncDiscountsFromOrderRows(nextRows, orderRate);

    // Copy the order's exact customer note into the invoice notes
    const ordNote = (ord.customerNote || '').trim();
    if (ordNote) {
      setNotes((prev) => {
        const existingLines = prev
          .split('\n')
          .map((l) => l.trim())
          .filter(Boolean);
        if (existingLines.includes(ordNote)) return prev;
        return prev.trim() ? `${prev.trim()}\n${ordNote}` : ordNote;
      });
    }
  };

  // Selecting an order in the dropdown always appends it as a new row with all order info
  const handleSelectCustomerOrder = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const ordId = e.target.value;
    setSelectedOrderId('');
    if (!ordId) return;
    const ord = customerOrders.find((o) => o.orderId === ordId);
    if (!ord) return;
    appendOrderToInvoice(ord);
  };

  // Toggle / append another order of the selected customer into the product rows
  const handleToggleOrderRow = (ord: AdminOrder) => {
    const alreadyInRows = isOrderInRows(ord, rows);
    if (alreadyInRows) {
      const filtered = rows.filter((r) => !rowMatchesOrder(r, ord));
      const nextRows = filtered.length > 0 ? filtered : [makeEmptyRow(effectiveRate)];
      setRows(nextRows);
      if (nextRows.every((r) => !r.sourceOrderId)) {
        setDiscountUsd('');
        setDiscountIqd('');
      } else {
        syncDiscountsFromOrderRows(nextRows, effectiveRate);
      }
      const ordNote = (ord.customerNote || '').trim();
      if (ordNote) {
        const remainingIds = new Set(nextRows.map((r) => r.sourceOrderId).filter(Boolean));
        const stillUsed = customerOrders.some(
          (o) => remainingIds.has(o.orderId) && (o.customerNote || '').trim() === ordNote
        );
        if (!stillUsed) {
          setNotes((prev) =>
            prev
              .split('\n')
              .filter((line) => line.trim() !== ordNote)
              .join('\n')
          );
        }
      }
      setSelectedOrderId('');
      return;
    }
    appendOrderToInvoice(ord);
  };

  const handleFillAllCustomerOrders = () => {
    if (customerOrders.length === 0) return;
    const firstRate = customerOrders[0].sellingExchangeRate || customerOrders[0].exchangeRate || effectiveRate;
    if (firstRate >= 1 && firstRate <= 1000000) {
      setExchangeRateInput(String(firstRate));
    }
    const allRows = customerOrders.flatMap((ord) => orderToInvoiceRows(ord, firstRate));
    setRows(allRows.length > 0 ? allRows : [makeEmptyRow(firstRate)]);
    setSelectedOrderId('');
    syncDiscountsFromOrderRows(allRows, firstRate);

    const uniqueNotes = Array.from(
      new Set(customerOrders.map((o) => (o.customerNote || '').trim()).filter(Boolean))
    );
    if (uniqueNotes.length > 0) {
      setNotes(uniqueNotes.join('\n'));
    }
  };

  // Remove a row (or clear all written content if it is the only row so the empty row stays)
  const handleDeleteOrClearRow = (row: EditableProductRow) => {
    const remaining = rows.filter((r) => r.id !== row.id);
    const nextRows = remaining.length > 0 ? remaining : [makeEmptyRow(effectiveRate)];
    setRows(nextRows);

    if (row.sourceOrderId) {
      if (nextRows.every((r) => !r.sourceOrderId)) {
        setDiscountUsd('');
        setDiscountIqd('');
      } else {
        syncDiscountsFromOrderRows(nextRows, effectiveRate);
      }

      const removedOrder =
        customerOrders.find((o) => o.orderId === row.sourceOrderId) ||
        orders.find((o) => o.orderId === row.sourceOrderId);
      const ordNote = (removedOrder?.customerNote || '').trim();
      if (ordNote) {
        const remainingIds = new Set(nextRows.map((r) => r.sourceOrderId).filter(Boolean));
        const stillUsed = customerOrders.some(
          (o) => remainingIds.has(o.orderId) && (o.customerNote || '').trim() === ordNote
        );
        if (!stillUsed) {
          setNotes((prev) =>
            prev
              .split('\n')
              .filter((line) => line.trim() !== ordNote)
              .join('\n')
          );
        }
      }
    }
  };

  // Product row handler
  const handleRowUsdChange = (rowId: string, raw: string) => {
    const clean = sanitizeDecimal(raw);
    if (clean === null) return;
    setRows((prev) =>
      prev.map((r) => {
        if (r.id !== rowId) return r;
        if (clean === '') return { ...r, unitPriceUsd: '', unitPriceIqd: '', sourceCurrency: 'USD' };
        return {
          ...r,
          unitPriceUsd: clean,
          unitPriceIqd: String(Math.round(Number(clean) * effectiveRate)),
          sourceCurrency: 'USD',
        };
      })
    );
  };

  const saveInvoiceRecord = async (): Promise<boolean> => {
    setFormError(null);

    if (!customerName.trim()) {
      setFormError('Please enter the customer name.');
      return false;
    }
    if (rows.length === 0) {
      setFormError('Please add at least one product row.');
      return false;
    }
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      if (!r.productName.trim()) {
        setFormError(`Product #${i + 1}: Please enter a product name.`);
        return false;
      }
      if (parsePos(r.quantity) <= 0) {
        setFormError(`Product #${i + 1}: Quantity must be greater than 0.`);
        return false;
      }

      if (!r.sourceOrderId) {
        const prefix = `Product #${i + 1}: `;
        const costSec = r.costSection || createMonetaryState(0, 0, effectiveRate, 'USD');
        const sellSec = r.sellingSection || createMonetaryState(parsePos(r.unitPriceUsd), parsePos(r.unitPriceIqd), effectiveRate, 'USD');
        const discSec = r.discountSection || createMonetaryState(0, 0, effectiveRate, 'USD');

        const costErr = validateMonetarySection(`${prefix}Product Cost Price`, costSec, false);
        if (costErr) {
          setFormError(costErr);
          return false;
        }
        const sellErr = validateMonetarySection(`${prefix}Product Selling Price`, sellSec, true);
        if (sellErr) {
          setFormError(sellErr);
          return false;
        }
        const discErr = validateMonetarySection(`${prefix}Discount`, discSec, false);
        if (discErr) {
          setFormError(discErr);
          return false;
        }
        const calc = computeManualRowTotals(r, effectiveRate);
        if (calc.discountUsd > calc.grossTotalUsd + 0.01) {
          setFormError(`${prefix}Discount cannot exceed the product selling subtotal.`);
          return false;
        }
      }
    }

    setSaving(true);
    try {
      const payload = computedDraftInvoice;
      if (editingInvoiceId) {
        const updated = await invoiceApi.updateInvoice(editingInvoiceId, payload);
        setInvoices((prev) =>
          prev.map((inv) => (inv._id === updated._id || inv._id === editingInvoiceId ? updated : inv))
        );
        if (updated._approvalInvalidated) {
          setActionError(
            updated._serverMessage ||
              `Invoice #${updated.invoiceId} was updated. Because financial details changed, the previous stamp/signature approval was invalidated — please review and manually reapply Stamp / Sign.`
          );
          setBannerSuccess(null);
        } else {
          setBannerSuccess(`Invoice #${updated.invoiceId} updated successfully.`);
        }
      } else {
        const created = await invoiceApi.createInvoice(payload);
        setInvoices((prev) => [created, ...prev]);
        setBannerSuccess(`Invoice #${created.invoiceId} created successfully.`);
      }
      setTimeout(() => setBannerSuccess(null), 4000);
      return true;
    } catch (err: any) {
      setFormError(err?.message || 'Could not save invoice.');
      return false;
    } finally {
      setSaving(false);
    }
  };

  const handleSaveInvoice = async (e: React.FormEvent) => {
    e.preventDefault();
    const ok = await saveInvoiceRecord();
    if (ok) {
      setViewMode('list');
      resetForm();
    }
  };

  const executePendingNavigation = (nav: PendingInvoiceNav | null) => {
    bypassGuardRef.current = true;
    setShowUnsavedModal(false);
    setPendingNav(null);
    setViewMode('list');
    resetForm();

    if (nav?.type === 'route' && nav.target) {
      navigate(nav.target);
    } else if (nav?.type === 'back') {
      navigate(-2);
    }

    setTimeout(() => {
      bypassGuardRef.current = false;
    }, 100);
  };

  const handleRequestBackToList = () => {
    if (hasUnsavedChanges) {
      setPendingNav({ type: 'list' });
      setShowUnsavedModal(true);
      return;
    }
    setViewMode('list');
    resetForm();
  };

  const handleLeaveWithoutSaving = () => {
    executePendingNavigation(pendingNav);
  };

  const handleSaveAndLeave = async () => {
    const ok = await saveInvoiceRecord();
    if (!ok) {
      setShowUnsavedModal(false);
      setPendingNav(null);
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    executePendingNavigation(pendingNav);
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    const id = deleteTarget._id || deleteTarget.invoiceId;
    setDeleting(true);
    setActionError(null);
    try {
      await invoiceApi.deleteInvoice(id);
      setInvoices((prev) => prev.filter((inv) => (inv._id || inv.invoiceId) !== id));
      setDeleteTarget(null);
      setBannerSuccess(`Invoice #${deleteTarget.invoiceId} deleted.`);
      setTimeout(() => setBannerSuccess(null), 3500);
    } catch (err: any) {
      setActionError(err?.message || 'Could not delete invoice.');
    } finally {
      setDeleting(false);
    }
  };

  // Load versioned Stamp & Signature assets whenever the Preview Modal opens an approved invoice
  useEffect(() => {
    setPreviewApprovalError(null);
    setPreviewApprovalNotice(null);
    if (!previewInvoice || !previewInvoice._id) {
      setPreviewApprovalAssets(null);
      return;
    }
    const hasApplied = Boolean(
      previewInvoice.approval?.stampApplied || previewInvoice.approval?.signatureApplied
    );
    if (!hasApplied) {
      setPreviewApprovalAssets(null);
      return;
    }
    let cancelled = false;
    invoiceApi
      .getInvoiceApprovalAssets(previewInvoice._id || previewInvoice.invoiceId)
      .then((res) => {
        if (!cancelled) setPreviewApprovalAssets(res.approvalAssets || null);
      })
      .catch(() => {
        if (!cancelled) setPreviewApprovalAssets(null);
      });
    return () => {
      cancelled = true;
    };
  }, [
    previewInvoice?._id,
    previewInvoice?.invoiceId,
    previewInvoice?.approval?.stampApplied,
    previewInvoice?.approval?.signatureApplied,
    previewInvoice?.approval?.stampVersionId,
    previewInvoice?.approval?.signatureVersionId,
  ]);

  // Super Admin independent Stamp / Sign toggle with instant real-time preview update
  const handleToggleInvoiceApproval = async (kind: 'stamp' | 'signature') => {
    if (!isSuperAdmin || !previewInvoice || !previewInvoice._id || togglingApproval) return;
    const isCurrentlyApplied =
      kind === 'stamp'
        ? Boolean(previewInvoice.approval?.stampApplied)
        : Boolean(previewInvoice.approval?.signatureApplied);
    const action =
      kind === 'stamp'
        ? isCurrentlyApplied
          ? 'remove_stamp'
          : 'apply_stamp'
        : isCurrentlyApplied
          ? 'remove_signature'
          : 'apply_signature';

    setTogglingApproval(kind);
    setPreviewApprovalError(null);
    setPreviewApprovalNotice(null);
    try {
      const res = await invoiceApi.toggleInvoiceApproval(previewInvoice._id || previewInvoice.invoiceId, action);
      const updated = res.invoice;
      setPreviewInvoice(updated);
      setPreviewApprovalAssets(res.approvalAssets || null);
      setInvoices((prev) =>
        prev.map((inv) =>
          (inv._id && updated._id && inv._id === updated._id) || inv.invoiceId === updated.invoiceId
            ? { ...inv, ...updated }
            : inv
        )
      );
      setPreviewApprovalNotice(res.message);
      setTimeout(() => setPreviewApprovalNotice((prev) => (prev === res.message ? null : prev)), 4000);
    } catch (err: any) {
      setPreviewApprovalError(err?.message || `Could not update invoice ${kind}.`);
    } finally {
      setTogglingApproval(null);
    }
  };

  // Export directly from preview modal
  const handlePreviewDownloadPdf = async () => {
    if (!previewInvoice || !previewSheetRef.current) return;
    const key = `pdf-preview-${previewInvoice.invoiceId}`;
    setExportingKey(key);
    try {
      const safeCustomer = (previewInvoice.customerName || 'customer').replace(/[^\w\u0600-\u06FF-]+/g, '_').slice(0, 32);
      try {
        await downloadInvoicePdf(previewSheetRef.current, `Invoice_${previewInvoice.invoiceId}_${safeCustomer}.pdf`);
      } catch (renderErr) {
        if (previewInvoice._id || previewInvoice.invoiceId) {
          await invoiceApi.downloadAdminInvoicePdf(previewInvoice._id || previewInvoice.invoiceId, previewInvoice.invoiceId);
        } else {
          throw renderErr;
        }
      }
    } catch (err: any) {
      setActionError(err?.message || 'Failed to generate PDF.');
    } finally {
      setExportingKey(null);
    }
  };

  const handlePreviewPrint = async () => {
    if (!previewInvoice || !previewSheetRef.current) return;
    setExportingKey(`print-preview-${previewInvoice.invoiceId}`);
    try {
      await printInvoiceElement(previewSheetRef.current, `Invoice #${previewInvoice.invoiceId}`);
    } finally {
      setExportingKey(null);
    }
  };

  // One-click WhatsApp direct PDF invoice sender.
  // Renders the exact Kurdish A4 InvoiceDocument PDF (preserving perfect Kurdish HarfBuzz/BiDi text shaping)
  // and sends it directly to the customer's registered WhatsApp number via the backend.
  const handleSendInvoiceViaWhatsApp = async (inv: AdminInvoice, forceRetry = false) => {
    const rowKey = inv._id || inv.invoiceId;
    if (!rowKey || sendingWhatsAppIds[rowKey]) return;

    setActionError(null);
    setFailedWhatsAppRetry(null);
    setBannerSuccess(null);
    setSendingWhatsAppIds((prev) => ({ ...prev, [rowKey]: true }));

    let mountedOffscreen = false;
    try {
      // Capture exact rendered InvoiceDocument HTML and send directly to the unified backend
      // Chromium vector PDF engine (embedded Noto Sans Arabic + Inter, identical to Download PDF)
      let html: string | undefined;
      const safeCustomer = (inv.customerName || 'customer')
        .replace(/[^\w\u0600-\u06FF-]+/g, '_')
        .slice(0, 32);
      const filename = `Invoice_${inv.invoiceId}_${safeCustomer}.pdf`;
      try {
        let sourceEl: HTMLElement | null = null;
        if (previewInvoice && (previewInvoice._id === inv._id || previewInvoice.invoiceId === inv.invoiceId) && previewSheetRef.current) {
          sourceEl = previewSheetRef.current;
        } else {
          let resolvedAssets: ResolvedInvoiceApprovalAssets | null = null;
          if ((inv.approval?.stampApplied || inv.approval?.signatureApplied) && (inv._id || inv.invoiceId)) {
            try {
              const aRes = await invoiceApi.getInvoiceApprovalAssets(inv._id || inv.invoiceId);
              resolvedAssets = aRes.approvalAssets || null;
            } catch {}
          }
          setDirectExportApprovalAssets(resolvedAssets);
          setDirectExportInvoice(inv);
          mountedOffscreen = true;
          for (let attempt = 0; attempt < 10 && !directExportRef.current; attempt++) {
            await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
          }
          sourceEl = directExportRef.current;
        }

        if (sourceEl) {
          html = serializeElementForPdf(sourceEl);
        }
      } catch (renderErr) {
        console.warn('Could not serialize InvoiceDocument HTML; falling back to backend Chromium invoice builder:', renderErr);
      } finally {
        if (mountedOffscreen) {
          setDirectExportInvoice(null);
          setDirectExportApprovalAssets(null);
        }
      }

      const result = await invoiceApi.sendInvoiceWhatsApp(rowKey, { forceRetry, html, filename });

      setInvoices((prev) =>
        prev.map((item) =>
          (item._id || item.invoiceId) === rowKey || item.invoiceId === inv.invoiceId
            ? {
                ...item,
                lastWhatsAppStatus: (result.deliveryStatus as any) || 'accepted',
                lastWhatsAppSentAt: result.log?.sentAt || new Date().toISOString(),
                lastWhatsAppMessageId: result.whatsappMessageId || '',
                lastWhatsAppError: '',
              }
            : item
        )
      );

      setBannerSuccess(
        `Invoice PDF sent via WhatsApp${result.senderPhone ? ` from ${result.senderPhone}` : ''}! (${inv.customerName} · +${result.recipientPhone}${
          result.whatsappMessageId ? ` · ID: ${result.whatsappMessageId.slice(0, 14)}…` : ''
        })`
      );
      setTimeout(() => setBannerSuccess(null), 6500);
    } catch (err: any) {
      if (err?.needsWhatsAppLink || err?.code === 'WHATSAPP_NOT_CONNECTED' || err?.code === 'WHATSAPP_NOT_CONFIGURED') {
        void handleOpenWhatsAppModal('qr', inv);
        return;
      }
      const errMsg = err?.message || 'Failed to send invoice PDF via WhatsApp.';
      setActionError(errMsg);
      if (err?.retryable !== false) {
        setFailedWhatsAppRetry({ invoice: inv, message: errMsg });
      }
      setInvoices((prev) =>
        prev.map((item) =>
          (item._id || item.invoiceId) === rowKey || item.invoiceId === inv.invoiceId
            ? {
                ...item,
                lastWhatsAppStatus: 'failed',
                lastWhatsAppSentAt: err?.log?.sentAt || new Date().toISOString(),
                lastWhatsAppError: errMsg,
              }
            : item
        )
      );
    } finally {
      setSendingWhatsAppIds((prev) => {
        const next = { ...prev };
        delete next[rowKey];
        return next;
      });
    }
  };

  // Direct 1-click Print or Download PDF from any table row
  const handleDirectRowExport = async (inv: AdminInvoice, mode: 'print' | 'pdf') => {
    const key = `${mode}-${inv._id || inv.invoiceId}`;
    setExportingKey(key);
    let resolvedAssets: ResolvedInvoiceApprovalAssets | null = null;
    if ((inv.approval?.stampApplied || inv.approval?.signatureApplied) && (inv._id || inv.invoiceId)) {
      try {
        const aRes = await invoiceApi.getInvoiceApprovalAssets(inv._id || inv.invoiceId);
        resolvedAssets = aRes.approvalAssets || null;
      } catch {}
    }
    setDirectExportApprovalAssets(resolvedAssets);
    setDirectExportInvoice(inv);
    // Allow React to mount the off-screen InvoiceDocument with embedded stamp/signature images
    await new Promise((resolve) => setTimeout(resolve, 140));
    try {
      if (directExportRef.current) {
        if (mode === 'pdf') {
          const safeCustomer = (inv.customerName || 'customer').replace(/[^\w\u0600-\u06FF-]+/g, '_').slice(0, 32);
          try {
            await downloadInvoicePdf(directExportRef.current, `Invoice_${inv.invoiceId}_${safeCustomer}.pdf`);
          } catch (renderErr) {
            if (inv._id || inv.invoiceId) {
              await invoiceApi.downloadAdminInvoicePdf(inv._id || inv.invoiceId, inv.invoiceId);
            } else {
              throw renderErr;
            }
          }
        } else {
          await printInvoiceElement(directExportRef.current, `Invoice #${inv.invoiceId}`);
        }
      }
    } catch (err: any) {
      setActionError(err?.message || `Could not ${mode === 'pdf' ? 'download PDF' : 'print invoice'}.`);
    } finally {
      setExportingKey(null);
      setDirectExportInvoice(null);
      setDirectExportApprovalAssets(null);
    }
  };

  const filteredInvoices = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return invoices;
    return invoices.filter(
      (inv) =>
        (inv.invoiceId || '').toLowerCase().includes(q) ||
        (inv.customerName || '').toLowerCase().includes(q) ||
        (inv.customerPhone || '').toLowerCase().includes(q)
    );
  }, [invoices, searchQuery]);

  const activeSubPageInvoice = useMemo(() => {
    if (!activeSubPageInvoiceKey) return null;
    return (
      invoices.find(
        (inv) => (inv._id || inv.invoiceId) === activeSubPageInvoiceKey || inv.invoiceId === activeSubPageInvoiceKey
      ) || null
    );
  }, [invoices, activeSubPageInvoiceKey]);

  const openPaymentsPage = (inv: AdminInvoice) => {
    setActiveSubPageInvoiceKey(inv._id || inv.invoiceId);
    setViewMode('payments');
  };

  const openReportPage = (inv: AdminInvoice) => {
    setActiveSubPageInvoiceKey(inv._id || inv.invoiceId);
    setViewMode('report');
    orderApi.getOrders().then(setOrders).catch(() => {});
    customerApi.getCustomers().then(setCustomers).catch(() => {});
  };

  const handlePaymentsSaved = (updated: AdminInvoice) => {
    setInvoices((prev) =>
      prev.map((inv) =>
        inv._id === updated._id || inv.invoiceId === updated.invoiceId ? updated : inv
      )
    );
  };

  // ---- Customer Refund Modal Helpers ----
  const getInvoiceRefundSummary = (inv: AdminInvoice) => {
    const paidUsd =
      Array.isArray(inv.payments) && inv.payments.length > 0
        ? Math.round(inv.payments.reduce((s, p) => s + (Number(p.amountUsd) || 0), 0) * 100) / 100
        : Math.round((Number(inv.advancePaymentUsd) || 0) * 100) / 100;
    const refundedUsd =
      Array.isArray(inv.refunds) && inv.refunds.length > 0
        ? Math.round(inv.refunds.reduce((s, r) => s + (Number(r.amountUsd) || 0), 0) * 100) / 100
        : Math.round((Number(inv.totalRefundedUsd) || 0) * 100) / 100;
    const netRetainedUsd = Math.max(0, Math.round((paidUsd - refundedUsd) * 100) / 100);
    return { paidUsd, refundedUsd, netRetainedUsd };
  };

  const openRefundModal = (inv: AdminInvoice) => {
    const rate = inv.exchangeRate || usdToIqdRate || 1500;
    setRefundTarget(inv);
    setRefundAmountUsd('');
    setRefundAmountIqd('');
    setRefundRateInput(String(rate));
    setRefundSourceCurrency('USD');
    setRefundReason('');
    setRefundAdminNote('');
    setRefundError(null);
    setRefundSubmitting(false);
    setRefundRequestId(
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? `invref_${crypto.randomUUID()}`
        : `invref_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`
    );
  };

  const handleRefundUsdChange = (raw: string) => {
    const clean = sanitizeDecimal(raw);
    if (clean === null) return;
    setRefundError(null);
    setRefundSourceCurrency('USD');
    setRefundAmountUsd(clean);
    const rate = Number(refundRateInput) >= 1 ? Number(refundRateInput) : refundTarget?.exchangeRate || 1500;
    setRefundAmountIqd(clean === '' ? '' : String(Math.round(Number(clean) * rate)));
  };

  const handleRefundIqdChange = (raw: string) => {
    const clean = sanitizeDecimal(raw);
    if (clean === null) return;
    setRefundError(null);
    setRefundSourceCurrency('IQD');
    setRefundAmountIqd(clean);
    const rate = Number(refundRateInput) >= 1 ? Number(refundRateInput) : refundTarget?.exchangeRate || 1500;
    setRefundAmountUsd(clean === '' ? '' : String(Math.round((Number(clean) / rate) * 100) / 100));
  };

  const handleRefundRateChange = (raw: string) => {
    const clean = sanitizeDecimal(raw);
    if (clean === null) return;
    setRefundError(null);
    setRefundRateInput(clean);
    const nextRate = Number(clean);
    if (!Number.isFinite(nextRate) || nextRate < 1) return;
    if (refundSourceCurrency === 'IQD' && refundAmountIqd !== '') {
      setRefundAmountUsd(String(Math.round((Number(refundAmountIqd) / nextRate) * 100) / 100));
    } else if (refundAmountUsd !== '') {
      setRefundAmountIqd(String(Math.round(Number(refundAmountUsd) * nextRate)));
    }
  };

  const handleSubmitRefund = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!refundTarget || refundSubmitting) return;
    setRefundError(null);

    const { netRetainedUsd } = getInvoiceRefundSummary(refundTarget);
    const rate = Number(refundRateInput);
    if (!Number.isFinite(rate) || rate < 1 || rate > 1000000) {
      setRefundError('Please enter a valid manual USD/IQD exchange rate.');
      return;
    }
    const amtUsd = Math.round((Number(refundAmountUsd) || 0) * 100) / 100;
    const amtIqd = Math.round(Number(refundAmountIqd) || amtUsd * rate);
    if (!Number.isFinite(amtUsd) || amtUsd <= 0) {
      setRefundError('Refund amount must be greater than $0.00.');
      return;
    }
    if (amtUsd > netRetainedUsd + 0.005) {
      setRefundError(
        netRetainedUsd <= 0
          ? 'No net customer payments retained on this invoice. Record a customer payment first.'
          : `Refund amount ($${amtUsd.toFixed(2)}) cannot exceed Net Payments Retained ($${netRetainedUsd.toFixed(2)}).`
      );
      return;
    }
    if (!refundReason.trim()) {
      setRefundError('Please enter a refund reason (shown in the A4 Invoice Payment Trail).');
      return;
    }

    setRefundSubmitting(true);
    try {
      const res = await invoiceApi.recordInvoiceRefund(refundTarget._id || refundTarget.invoiceId, {
        amountUsd: amtUsd,
        amountIqd: amtIqd,
        exchangeRate: rate,
        reason: refundReason.trim(),
        adminNote: refundAdminNote.trim() || undefined,
        clientRequestId: refundRequestId,
      });
      handlePaymentsSaved(res.invoice);
      if (previewInvoice && (previewInvoice._id === res.invoice._id || previewInvoice.invoiceId === res.invoice.invoiceId)) {
        setPreviewInvoice(res.invoice);
      }
      setRefundTarget(null);
      setBannerSuccess(res.message);
      setTimeout(() => setBannerSuccess(null), 6000);
    } catch (err: any) {
      setRefundError(err?.message || 'Failed to record customer refund.');
    } finally {
      setRefundSubmitting(false);
    }
  };

  return (
    <AdminLayout title="Invoices">
      <div className="max-w-6xl mx-auto space-y-6">
        {/* Notifications */}
        {bannerSuccess && (
          <div className="p-3.5 bg-emerald-50 border border-emerald-300 text-emerald-800 text-xs font-bold rounded-lg flex items-center justify-between gap-2 shadow-sm">
            <span className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600" />
              {bannerSuccess}
            </span>
            <button type="button" onClick={() => setBannerSuccess(null)} className="underline text-[11px]">
              Dismiss
            </button>
          </div>
        )}
        {actionError && (
          <div role="alert" className="p-3.5 bg-red-50 border border-red-300 text-red-800 text-xs font-bold rounded-lg flex flex-wrap items-center justify-between gap-2 shadow-sm">
            <span className="flex items-center gap-2 min-w-0">
              <AlertCircle className="w-4 h-4 text-red-600 flex-shrink-0" />
              <span>{actionError}</span>
            </span>
            <div className="flex items-center gap-2 flex-shrink-0">
              {waOn && failedWhatsAppRetry && (
                <button
                  type="button"
                  disabled={!!sendingWhatsAppIds[failedWhatsAppRetry.invoice._id || failedWhatsAppRetry.invoice.invoiceId]}
                  onClick={() => handleSendInvoiceViaWhatsApp(failedWhatsAppRetry.invoice, true)}
                  className="px-3 py-1 rounded bg-red-600 hover:bg-red-700 text-white text-[11px] font-bold inline-flex items-center gap-1 transition disabled:opacity-50"
                >
                  <RefreshCw className="w-3 h-3" />
                  <span>Retry Send</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setActionError(null);
                  setFailedWhatsAppRetry(null);
                }}
                className="underline text-[11px]"
              >
                Dismiss
              </button>
            </div>
          </div>
        )}

        {/* ==================== LIST VIEW ==================== */}
        {viewMode === 'list' && (
          <>
            {/* Header Bar */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h2 className="text-xl font-bold text-slate-800">
                  Invoice Management ({invoices.length})
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Create, manage, preview, print, and download Kurdish A4 invoices in PDF format.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
                {!waOn ? null : waStatus?.connected ? (
                  <div className="inline-flex items-center gap-2 px-3 py-2 rounded-md bg-emerald-50 border border-emerald-300 text-emerald-800 text-xs font-bold shadow-sm">
                    <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                    <WhatsAppIcon className="w-3.5 h-3.5 text-[#128C7E]" />
                    <span>{waStatus.connectedPhone || waStatus.defaultSenderPhone}</span>
                    <button
                      type="button"
                      disabled={waBusy}
                      onClick={handleDisconnectWhatsApp}
                      className="ml-1 text-[10px] underline text-emerald-700 hover:text-red-700 disabled:opacity-50"
                      title="Disconnect linked WhatsApp number"
                    >
                      Disconnect
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={waBusy}
                    onClick={() => handleOpenWhatsAppModal('qr', null)}
                    className="px-3.5 py-2.5 bg-[#25D366] hover:bg-[#1ebe5d] text-white text-xs font-bold rounded-md shadow flex items-center gap-2 transition disabled:opacity-60"
                  >
                    <WhatsAppIcon className="w-4 h-4" />
                    <span>Connect WhatsApp (+964 751 194 6651)</span>
                  </button>
                )}

                <button
                  type="button"
                  data-testid="create-invoice-btn"
                  onClick={openCreateForm}
                  className="px-4 py-2.5 bg-[#711612] hover:bg-[#57100d] text-white text-xs font-bold uppercase tracking-wider rounded-md shadow flex items-center gap-2 border border-[#D4AF37]/30 transition"
                >
                  <Plus className="w-4 h-4" />
                  <span>Create New Invoice</span>
                </button>
              </div>
            </div>

            {/* Search Toolbar */}
            <div className="bg-white p-4 rounded-lg border border-slate-200 shadow-sm flex flex-col sm:flex-row items-center justify-between gap-3">
              <div className="relative w-full sm:w-96">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  data-testid="invoice-search-input"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search by Invoice ID (e.g. 261201) or Customer Name..."
                  className="w-full pl-9 pr-3 py-2 text-xs border border-slate-300 rounded-md focus:border-[#711612] bg-white shadow-sm"
                />
              </div>
              <div className="text-xs text-slate-500 font-medium">
                Showing <strong className="text-slate-800">{filteredInvoices.length}</strong> of{' '}
                <strong className="text-[#711612]">{invoices.length}</strong> invoices
              </div>
            </div>

            {/* Invoices Table */}
            <div className="bg-white rounded-lg border border-slate-200 shadow-sm overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-slate-100/80 border-b border-slate-200 text-xs font-bold text-slate-500 uppercase tracking-wider">
                      <th className="py-3.5 px-4">Invoice ID</th>
                      <th className="py-3.5 px-4">Customer Name</th>
                      <th className="py-3.5 px-4">Invoice Date</th>
                      <th className="py-3.5 px-4">Total Amount</th>
                      <th className="py-3.5 px-4">Remaining Balance</th>
                      <th className="py-3.5 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 text-sm text-slate-700">
                    {loading ? (
                      <tr>
                        <td colSpan={6} className="py-12 text-center text-slate-400 text-xs">
                          Loading invoices...
                        </td>
                      </tr>
                    ) : filteredInvoices.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-14 text-center space-y-2">
                          <FileText className="w-9 h-9 text-slate-300 mx-auto" />
                          <div className="text-sm font-semibold text-slate-500">
                            {searchQuery.trim()
                              ? 'No invoices match your search.'
                              : 'No invoices created yet.'}
                          </div>
                          {!searchQuery.trim() && (
                            <button
                              type="button"
                              onClick={openCreateForm}
                              className="mt-2 px-4 py-2 bg-[#711612] hover:bg-[#57100d] text-white text-xs font-bold rounded-md shadow inline-flex items-center gap-1.5"
                            >
                              <Plus className="w-3.5 h-3.5" />
                              <span>Create Your First Invoice</span>
                            </button>
                          )}
                        </td>
                      </tr>
                    ) : (
                      filteredInvoices.map((inv) => {
                        const rowKey = inv._id || inv.invoiceId;
                        const isPaid = inv.remainingBalanceUsd <= 0 && inv.remainingBalanceIqd <= 0;
                        return (
                          <tr key={rowKey} className="hover:bg-slate-50/80 transition">
                            <td className="py-3.5 px-4 font-mono font-extrabold text-[#711612] whitespace-nowrap">
                              <span className="px-2.5 py-1 rounded bg-amber-50 border border-[#D4AF37]/50 text-xs">
                                #{inv.invoiceId}
                              </span>
                              {inv.lastWhatsAppStatus && WHATSAPP_STATUS_META[inv.lastWhatsAppStatus] && (
                                <div className="mt-1">
                                  <span
                                    title={
                                      inv.lastWhatsAppError
                                        ? `${WHATSAPP_STATUS_META[inv.lastWhatsAppStatus].label}: ${inv.lastWhatsAppError}`
                                        : inv.lastWhatsAppMessageId
                                          ? `${WHATSAPP_STATUS_META[inv.lastWhatsAppStatus].label} (${inv.lastWhatsAppMessageId})`
                                          : WHATSAPP_STATUS_META[inv.lastWhatsAppStatus].label
                                    }
                                    className={`inline-block px-1.5 py-0.5 rounded border text-[10px] font-sans font-bold ${WHATSAPP_STATUS_META[inv.lastWhatsAppStatus].className}`}
                                  >
                                    {WHATSAPP_STATUS_META[inv.lastWhatsAppStatus].label}
                                  </span>
                                </div>
                              )}
                              {(inv.approval?.stampApplied || inv.approval?.signatureApplied || inv.approval?.invalidatedDueToModification) && (
                                <div className="mt-1 flex items-center gap-1 flex-wrap font-sans">
                                  {inv.approval?.stampApplied && (
                                    <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200 text-[9.5px] font-bold">
                                      <Stamp className="w-2.5 h-2.5" />
                                      <span>Stamped</span>
                                    </span>
                                  )}
                                  {inv.approval?.signatureApplied && (
                                    <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-800 border border-indigo-200 text-[9.5px] font-bold">
                                      <PenTool className="w-2.5 h-2.5" />
                                      <span>Signed</span>
                                    </span>
                                  )}
                                  {inv.approval?.invalidatedDueToModification && !inv.approval?.stampApplied && !inv.approval?.signatureApplied && (
                                    <span
                                      title={inv.approval.invalidatedReason || 'Modified after approval — re-approval required'}
                                      className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-300 text-[9.5px] font-bold"
                                    >
                                      <AlertTriangle className="w-2.5 h-2.5" />
                                      <span>Re-approve</span>
                                    </span>
                                  )}
                                </div>
                              )}
                            </td>
                            <td className="py-3.5 px-4 max-w-[14rem]">
                              <Link
                                to={`/admin/customers?${inv.customerId ? `customerId=${encodeURIComponent(inv.customerId)}&` : ''}search=${encodeURIComponent(inv.customerName)}&phone=${encodeURIComponent(inv.customerPhone || '')}`}
                                className="font-bold text-slate-900 text-sm hover:text-[#711612] hover:underline inline-flex items-center gap-1.5 group transition-colors max-w-full"
                                title={`View ${inv.customerName} in Customers Directory`}
                              >
                                <span dir="auto" className="truncate min-w-0 text-left">
                                  {inv.customerName}
                                </span>
                                <ExternalLink className="w-3 h-3 text-[#711612] opacity-0 group-hover:opacity-100 transition-opacity flex-shrink-0" />
                              </Link>
                              {inv.customerPhone && (
                                <div className="text-xs text-slate-400 font-mono mt-0.5">{inv.customerPhone}</div>
                              )}
                            </td>
                            <td className="py-3.5 px-4 font-mono text-xs text-slate-600 whitespace-nowrap">
                              {inv.invoiceDate}
                            </td>
                            <td className="py-3.5 px-4 whitespace-nowrap">
                              <div className="font-bold text-slate-900 font-mono text-xs">
                                ${(inv.subtotalUsd || 0).toFixed(2)}
                              </div>
                            </td>
                            <td className="py-3.5 px-4 whitespace-nowrap">
                              {isPaid ? (
                                <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-bold bg-emerald-100 text-emerald-800 border border-emerald-200">
                                  Paid ($0.00)
                                </span>
                              ) : (
                                <div className="font-extrabold text-[#711612] font-mono text-xs">
                                  ${(inv.remainingBalanceUsd || 0).toFixed(2)}
                                </div>
                              )}
                              {(() => {
                                const refUsd = getInvoiceRefundSummary(inv).refundedUsd;
                                return refUsd > 0 ? (
                                  <div className="mt-1">
                                    <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-red-50 text-red-700 border border-red-200 text-[10px] font-bold font-mono">
                                      Refund: −${refUsd.toFixed(2)}
                                    </span>
                                  </div>
                                ) : null;
                              })()}
                            </td>
                            <td className="py-3.5 px-4 text-right whitespace-nowrap">
                              <div className="flex items-center justify-end gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => openRefundModal(inv)}
                                  style={refundsOn ? undefined : { display: 'none' }}
                                  className="w-9 h-9 flex items-center justify-center rounded bg-rose-50 hover:bg-red-600 text-red-700 hover:text-white border border-red-200 transition"
                                  title="Record Customer Refund"
                                  aria-label="Record Customer Refund"
                                  data-testid={`invoice-refund-btn-${inv.invoiceId}`}
                                >
                                  <RotateCcw className="w-4 h-4" />
                                </button>
                                <button
                                  type="button"
                                  disabled={!!sendingWhatsAppIds[rowKey]}
                                  onClick={() => handleSendInvoiceViaWhatsApp(inv)}
                                  style={waOn ? undefined : { display: 'none' }}
                                  className="w-9 h-9 flex items-center justify-center rounded bg-[#25D366]/15 hover:bg-[#25D366] text-[#128C7E] hover:text-white border border-[#25D366]/40 transition disabled:opacity-50"
                                  title={
                                    sendingWhatsAppIds[rowKey]
                                      ? 'Sending PDF via WhatsApp...'
                                      : inv.customerPhone
                                        ? `Send PDF Invoice directly via WhatsApp (${inv.customerPhone})`
                                        : 'Send PDF Invoice directly via WhatsApp'
                                  }
                                  aria-label="Send PDF Invoice via WhatsApp"
                                  data-testid={`invoice-whatsapp-btn-${inv.invoiceId}`}
                                >
                                  {sendingWhatsAppIds[rowKey] ? (
                                    <RefreshCw className="w-4 h-4 animate-spin" />
                                  ) : (
                                    <WhatsAppIcon className="w-4 h-4" />
                                  )}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => openPaymentsPage(inv)}
                                  className="w-9 h-9 flex items-center justify-center rounded bg-emerald-50 hover:bg-emerald-600 text-emerald-700 hover:text-white border border-emerald-200 transition"
                                  title="Manage Payments (Partial / Full)"
                                  aria-label="Manage Payments"
                                  data-testid={`invoice-payments-btn-${inv.invoiceId}`}
                                >
                                  <Wallet className="w-4 h-4" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => openReportPage(inv)}
                                  className="w-9 h-9 flex items-center justify-center rounded bg-indigo-50 hover:bg-indigo-600 text-indigo-700 hover:text-white border border-indigo-200 transition"
                                  title="Full Invoice & Order Report"
                                  aria-label="Full Invoice & Order Report"
                                  data-testid={`invoice-report-btn-${inv.invoiceId}`}
                                >
                                  <FileBarChart2 className="w-4 h-4" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setPreviewInvoice(inv)}
                                  className="w-9 h-9 flex items-center justify-center rounded bg-slate-100 hover:bg-[#711612] text-slate-700 hover:text-white transition"
                                  title="View Invoice"
                                  aria-label="View Invoice"
                                >
                                  <Eye className="w-4 h-4" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => openEditForm(inv)}
                                  className="w-9 h-9 flex items-center justify-center rounded bg-slate-100 hover:bg-[#711612] text-[#711612] hover:text-white transition"
                                  title="Edit Invoice"
                                  aria-label="Edit Invoice"
                                >
                                  <Edit className="w-4 h-4" />
                                </button>
                                <button
                                  type="button"
                                  disabled={exportingKey === `print-${rowKey}`}
                                  onClick={() => handleDirectRowExport(inv, 'print')}
                                  className="w-9 h-9 flex items-center justify-center rounded bg-slate-100 hover:bg-slate-800 text-slate-700 hover:text-white transition disabled:opacity-50"
                                  title="Print Invoice (A4)"
                                  aria-label="Print Invoice"
                                >
                                  {exportingKey === `print-${rowKey}` ? (
                                    <RefreshCw className="w-4 h-4 animate-spin" />
                                  ) : (
                                    <Printer className="w-4 h-4" />
                                  )}
                                </button>
                                <button
                                  type="button"
                                  disabled={exportingKey === `pdf-${rowKey}`}
                                  onClick={() => handleDirectRowExport(inv, 'pdf')}
                                  className="w-9 h-9 flex items-center justify-center rounded bg-amber-50 hover:bg-[#711612] text-[#711612] hover:text-white border border-[#D4AF37]/40 transition disabled:opacity-50"
                                  title="Download Invoice as PDF"
                                  aria-label="Download Invoice PDF"
                                >
                                  {exportingKey === `pdf-${rowKey}` ? (
                                    <RefreshCw className="w-4 h-4 animate-spin" />
                                  ) : (
                                    <Download className="w-4 h-4" />
                                  )}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setDeleteTarget(inv)}
                                  className="w-9 h-9 flex items-center justify-center rounded bg-red-50 hover:bg-red-600 text-red-600 hover:text-white transition"
                                  title="Delete Invoice"
                                  aria-label="Delete Invoice"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        )}

        {/* ==================== PAYMENTS MANAGEMENT VIEW ==================== */}
        {viewMode === 'payments' && activeSubPageInvoice && (
          <InvoicePaymentsView
            invoice={activeSubPageInvoice}
            defaultExchangeRate={usdToIqdRate || 1500}
            onBack={() => {
              setViewMode('list');
              setActiveSubPageInvoiceKey(null);
            }}
            onSaved={handlePaymentsSaved}
            onOpenReport={(inv) => openReportPage(inv)}
            onViewInvoice={(inv) => setPreviewInvoice(inv)}
          />
        )}

        {/* ==================== FULL INVOICE & ORDER REPORT VIEW ==================== */}
        {viewMode === 'report' && activeSubPageInvoice && (
          <InvoiceReportView
            invoice={activeSubPageInvoice}
            orders={orders}
            customers={customers}
            defaultExchangeRate={usdToIqdRate || 1500}
            businessInfo={businessInfo}
            onBack={() => {
              setViewMode('list');
              setActiveSubPageInvoiceKey(null);
            }}
            onOpenPayments={(inv) => openPaymentsPage(inv)}
            onOrderUpdated={(updatedOrder) => {
              setOrders((prev) =>
                prev.map((o) => (o.orderId === updatedOrder.orderId ? { ...o, ...updatedOrder } : o))
              );
            }}
          />
        )}

        {/* ==================== CREATE / EDIT FORM VIEW ==================== */}
        {viewMode === 'form' && (
          <div className="space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-3 flex-wrap">
                  <h2 className="text-xl font-bold text-slate-800">
                    {editingInvoiceId ? 'Edit Invoice' : 'Create New Invoice'}
                  </h2>
                  <span
                    data-testid="generated-invoice-id"
                    className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-amber-50 text-[#711612] border border-[#D4AF37]/50 text-xs font-mono font-extrabold shadow-sm"
                  >
                    <FileText className="w-3.5 h-3.5 text-[#D4AF37]" />
                    <span>Invoice ID: #{generatedInvoiceId}</span>
                  </span>
                  {hasUnsavedChanges && (
                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-amber-100 text-amber-800 border border-amber-300 text-[11px] font-bold">
                      <AlertTriangle className="w-3 h-3" />
                      <span>Unsaved Changes</span>
                    </span>
                  )}
                </div>
                <p className="text-xs text-slate-500 mt-1">
                  Auto-generated 6-digit ID (YYMM + invoice sequence number starting from 01).
                </p>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  data-testid="preview-draft-btn"
                  onClick={() => setPreviewInvoice(computedDraftInvoice)}
                  className="px-3.5 py-2 rounded-md bg-amber-50 hover:bg-amber-100 border border-[#D4AF37]/60 text-[#711612] text-xs font-bold flex items-center gap-1.5 transition"
                >
                  <Eye className="w-4 h-4" />
                  <span>Preview A4 Invoice</span>
                </button>
                <button
                  type="button"
                  onClick={handleRequestBackToList}
                  className="px-3.5 py-2 rounded-md bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 text-xs font-semibold flex items-center gap-1.5 transition"
                >
                  <ArrowLeft className="w-4 h-4" />
                  <span>Back to Invoices</span>
                </button>
              </div>
            </div>

            <form
              onSubmit={handleSaveInvoice}
              className="bg-white rounded-lg border border-slate-200 shadow-sm overflow-hidden divide-y divide-slate-200"
            >
              {formError && (
                <div role="alert" className="p-4 bg-red-50 text-red-700 text-xs font-semibold">
                  {formError}
                </div>
              )}

              {/* 1. CUSTOMER INFORMATION */}
              <div className="p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[#711612] font-bold text-sm uppercase tracking-wider">
                    Customer Information
                  </span>
                </div>

                {/* Quick pick from Customers Directory + Customer's Orders */}
                {customers.length > 0 && (
                  <div className="bg-amber-50/70 p-3.5 rounded-xl border border-[#D4AF37]/40 space-y-3">
                    <div className="space-y-1.5">
                      <label className="text-xs font-bold text-[#711612] uppercase tracking-wider flex items-center gap-1.5">
                        <UserCheck className="w-3.5 h-3.5" />
                        <span>Quick Fill from Customer Directory (Optional)</span>
                      </label>
                      <select
                        data-testid="invoice-customer-select"
                        value={selectedCustomerId}
                        onChange={handleSelectDirectoryCustomer}
                        className="w-full text-sm border border-slate-300 rounded-lg py-2 px-3 bg-white font-medium text-slate-800 focus:border-[#711612]"
                      >
                        <option value="">-- Enter customer details manually --</option>
                        {customers.map((c) => (
                          <option key={c._id || c.customerId} value={c.customerId || c._id}>
                            {c.name} ({c.customerId}) - {formatPhoneNumber(c.phone)}
                          </option>
                        ))}
                      </select>
                    </div>

                    {selectedCustomerId && (
                      <div className="pt-2.5 border-t border-[#D4AF37]/30 space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <label
                            htmlFor="invoice-customer-order-select"
                            className="text-xs font-bold text-[#711612] uppercase tracking-wider flex items-center gap-1.5"
                          >
                            <Package className="w-3.5 h-3.5" />
                            <span>
                              Select Customer Order ({customerOrders.length}{' '}
                              {customerOrders.length === 1 ? 'Order' : 'Orders'})
                            </span>
                          </label>
                          {customerOrders.length > 1 && (
                            <button
                              type="button"
                              onClick={handleFillAllCustomerOrders}
                              className="px-2.5 py-1 rounded-md bg-[#711612] hover:bg-[#57100d] text-white text-[11px] font-bold transition shadow-xs"
                            >
                              Fill All {customerOrders.length} Orders
                            </button>
                          )}
                        </div>

                        {customerOrders.length === 0 ? (
                          <p className="text-xs text-slate-500 italic">
                            No existing orders found for this customer — you can enter product items manually below.
                          </p>
                        ) : (
                          <>
                            <select
                              id="invoice-customer-order-select"
                              data-testid="invoice-customer-order-select"
                              value={selectedOrderId}
                              onChange={handleSelectCustomerOrder}
                              className="w-full text-sm border border-slate-300 rounded-lg py-2 px-3 bg-white font-medium text-slate-800 focus:border-[#711612]"
                            >
                              <option value="">-- Select an order to add as a new row --</option>
                              {customerOrders.map((ord) => {
                                const hasMulti = Array.isArray(ord.items) && ord.items.length > 1;
                                const sellDisplay = hasMulti
                                  ? round2(ord.items!.reduce((s, it) => s + (it.quantity || 1) * (it.sellingPriceUsd || 0), 0))
                                  : round2(ord.sellingPriceUsd ?? ord.productPrice ?? 0);
                                const isAdded = isOrderInRows(ord, rows);
                                return (
                                  <option key={ord.orderId} value={ord.orderId} disabled={isAdded}>
                                    {isAdded ? '✓ [Added] ' : '+ '}
                                    {ord.orderId} — {ord.productName} (
                                    {hasMulti
                                      ? `${ord.items!.length} products · $${sellDisplay.toFixed(2)}`
                                      : `Qty: ${ord.quantity || 1} · $${sellDisplay.toFixed(2)}`}
                                    {' · '}
                                    {ord.status})
                                  </option>
                                );
                              })}
                            </select>

                            {customerOrders.length > 1 && (
                              <div className="flex flex-wrap gap-1.5 pt-0.5">
                                {customerOrders.map((ord) => {
                                  const isAdded = isOrderInRows(ord, rows);
                                  return (
                                    <button
                                      key={ord.orderId}
                                      type="button"
                                      onClick={() => handleToggleOrderRow(ord)}
                                      className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border transition inline-flex items-center gap-1 ${
                                        isAdded
                                          ? 'bg-[#711612] text-white border-[#711612]'
                                          : 'bg-white text-slate-700 border-slate-300 hover:border-[#711612] hover:text-[#711612]'
                                      }`}
                                      title={isAdded ? 'Click to remove this order from invoice' : 'Click to add this order to invoice'}
                                    >
                                      <span>{isAdded ? '✓' : '+'}</span>
                                      <span className="font-mono">{ord.orderId}</span>
                                      <span className="max-w-[140px] truncate">— {ord.productName}</span>
                                    </button>
                                  );
                                })}
                              </div>
                            )}
                          </>
                        )}
                      </div>
                    )}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">Customer Name *</label>
                    <input
                      type="text"
                      required
                      value={customerName}
                      onChange={(e) => setCustomerName(e.target.value)}
                      placeholder="Enter customer full name"
                      className="w-full text-sm border border-slate-300 rounded-md py-2 px-3 focus:border-[#711612] shadow-sm"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Invoice Date * <span className="text-[10px] font-mono text-[#711612]">(ID: #{generatedInvoiceId})</span>
                    </label>
                    <input
                      type="date"
                      required
                      value={invoiceDate}
                      onChange={(e) => setInvoiceDate(e.target.value)}
                      className="w-full text-sm border border-slate-300 rounded-md py-2 px-3 focus:border-[#711612] shadow-sm bg-white font-medium text-slate-800"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">Customer Phone Number</label>
                    <input
                      type="text"
                      value={customerPhone}
                      onChange={(e) => setCustomerPhone(formatPhoneNumber(e.target.value))}
                      placeholder="0770 000 0000"
                      className="w-full text-sm border border-slate-300 rounded-md py-2 px-3 focus:border-[#711612] shadow-sm font-mono"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">Customer Address</label>
                    <input
                      type="text"
                      value={customerAddress}
                      onChange={(e) => setCustomerAddress(e.target.value)}
                      placeholder="City, Street, Address"
                      className="w-full text-sm border border-slate-300 rounded-md py-2 px-3 focus:border-[#711612] shadow-sm"
                    />
                  </div>
                </div>
              </div>

              {/* 2. PRODUCT ROWS */}
              <div className="p-6 space-y-4">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="text-[#711612] font-bold text-sm uppercase tracking-wider">
                    Product Information ({rows.length} {rows.length === 1 ? 'Item' : 'Items'})
                  </span>
                  <button
                    type="button"
                    data-testid="add-invoice-row-btn"
                    onClick={handleAddManualProductRow}
                    className="px-3.5 py-1.5 bg-[#711612] hover:bg-[#57100d] text-white text-xs font-bold rounded-md shadow-sm flex items-center gap-1.5 transition"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add Product Row</span>
                  </button>
                </div>

                {/* Linked-Order Product Rows (existing table behavior completely preserved) */}
                {rows.some((r) => Boolean(r.sourceOrderId)) && (
                  <div className="overflow-x-auto border border-slate-200 rounded-lg">
                    <table className="w-full text-left border-collapse min-w-[540px]">
                      <thead>
                        <tr className="bg-slate-100 border-b border-slate-200 text-[11px] font-bold text-slate-600 uppercase">
                          <th className="py-2.5 px-3 w-[46%]">Product Name *</th>
                          <th className="py-2.5 px-2 w-[14%]">Qty *</th>
                          <th className="py-2.5 px-2 w-[18%]">Unit Price ($)</th>
                          <th className="py-2.5 px-2 w-[16%]">Total ($)</th>
                          <th className="py-2.5 px-2 w-[6%]"></th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 text-xs">
                        {rows
                          .filter((r) => Boolean(r.sourceOrderId))
                          .map((row, idx) => {
                            const qty = parsePos(row.quantity);
                            const rowTotalUsd = round2(qty * parsePos(row.unitPriceUsd));
                            return (
                              <tr key={row.id} className={idx % 2 === 0 ? 'bg-white' : 'bg-slate-50/50'}>
                                <td className="p-2">
                                  <input
                                    type="text"
                                    required
                                    value={row.productName}
                                    onChange={(e) =>
                                      setRows((prev) =>
                                        prev.map((r) => (r.id === row.id ? { ...r, productName: e.target.value } : r))
                                      )
                                    }
                                    placeholder="Product name..."
                                    className="w-full text-xs border border-slate-300 rounded py-1.5 px-2.5 focus:border-[#711612] bg-white"
                                  />
                                  {row.orderMeta && (
                                    <div className="text-[10px] text-slate-500 mt-1 px-0.5 truncate font-mono" title={row.orderMeta}>
                                      {row.orderMeta}
                                    </div>
                                  )}
                                </td>
                                <td className="p-2">
                                  <input
                                    type="text"
                                    inputMode="decimal"
                                    required
                                    value={row.quantity}
                                    onChange={(e) => {
                                      const clean = sanitizeDecimal(e.target.value);
                                      if (clean === null) return;
                                      setRows((prev) =>
                                        prev.map((r) => (r.id === row.id ? { ...r, quantity: clean } : r))
                                      );
                                    }}
                                    placeholder="1"
                                    className="w-full text-xs border border-slate-300 rounded py-1.5 px-2 font-mono text-center focus:border-[#711612] bg-white"
                                  />
                                </td>
                                <td className="p-2">
                                  <input
                                    type="text"
                                    inputMode="decimal"
                                    value={row.unitPriceUsd}
                                    onChange={(e) => handleRowUsdChange(row.id, e.target.value)}
                                    placeholder="0.00"
                                    className="w-full text-xs border border-slate-300 rounded py-1.5 px-2 font-mono focus:border-[#711612] bg-white"
                                  />
                                </td>
                                <td className="p-2 font-mono font-bold text-slate-800 whitespace-nowrap">
                                  ${rowTotalUsd.toFixed(2)}
                                </td>
                                <td className="p-2 text-center">
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteOrClearRow(row)}
                                    className="p-1.5 rounded text-red-500 hover:bg-red-50 transition"
                                    title={rows.length > 1 ? 'Remove row' : 'Clear row info'}
                                    aria-label={rows.length > 1 ? 'Remove row' : 'Clear row info'}
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </td>
                              </tr>
                            );
                          })}
                      </tbody>
                    </table>
                  </div>
                )}

                {/* Manually Added Product Rows (using exact Add Order pricing mechanism) */}
                {rows
                  .filter((r) => !r.sourceOrderId)
                  .map((row, manualIdx) => {
                    const costSec = row.costSection || createMonetaryState(0, 0, effectiveRate, 'USD');
                    const sellSec = row.sellingSection || createMonetaryState(parsePos(row.unitPriceUsd), parsePos(row.unitPriceIqd), effectiveRate, 'USD');
                    const discSec = row.discountSection || createMonetaryState(0, 0, effectiveRate, 'USD');
                    const calc = computeManualRowTotals(row, effectiveRate);

                    const updateManualRow = (patch: Partial<EditableProductRow>) => {
                      setRows((prev) => prev.map((r) => (r.id === row.id ? { ...r, ...patch } : r)));
                    };

                    return (
                      <div
                        key={row.id}
                        ref={(el) => {
                          manualRowRefs.current[row.id] = el;
                        }}
                        data-testid={`manual-invoice-product-${manualIdx}`}
                        className="rounded-lg border border-slate-200 bg-white p-4 space-y-4 shadow-2xs scroll-mt-20"
                      >
                        <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-200 flex-wrap">
                          <div className="flex items-center gap-2.5 flex-wrap">
                            <span className="text-xs font-extrabold text-[#711612] uppercase tracking-wider">
                              Manual Product #{manualIdx + 1}
                            </span>
                            <button
                              type="button"
                              data-testid={`add-invoice-row-btn-${manualIdx}`}
                              onClick={handleAddManualProductRow}
                              className="px-3 py-1 bg-[#711612] hover:bg-[#57100d] text-white text-[11px] font-bold rounded-md shadow-sm flex items-center gap-1 transition"
                            >
                              <Plus className="w-3.5 h-3.5" />
                              <span>Add Product Row</span>
                            </button>
                          </div>
                          <div className="flex items-center gap-3">
                            <span className="text-xs font-mono font-bold text-slate-800">
                              Total: ${calc.totalPriceUsd.toFixed(2)}
                            </span>
                            <button
                              type="button"
                              onClick={() => handleDeleteOrClearRow(row)}
                              className="p-1.5 rounded text-red-500 hover:bg-red-50 transition"
                              title={rows.length > 1 ? 'Remove row' : 'Clear row info'}
                              aria-label={rows.length > 1 ? 'Remove row' : 'Clear row info'}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                          <div>
                            <label className="block text-xs font-bold text-slate-700 mb-1">Product Name *</label>
                            <input
                              type="text"
                              required
                              value={row.productName}
                              onChange={(e) => updateManualRow({ productName: e.target.value })}
                              placeholder="Product name..."
                              className="w-full text-sm border border-slate-300 rounded-md py-2 px-3 focus:border-[#711612] shadow-sm bg-white"
                            />
                          </div>

                          <div>
                            <label className="block text-xs font-bold text-slate-700 mb-1">Quantity *</label>
                            <input
                              type="text"
                              inputMode="decimal"
                              required
                              value={row.quantity}
                              onChange={(e) => {
                                const clean = sanitizeDecimal(e.target.value);
                                if (clean === null) return;
                                updateManualRow({ quantity: clean });
                              }}
                              placeholder="1"
                              className="w-full text-sm border border-slate-300 rounded-md py-2 px-3 focus:border-[#711612] shadow-sm font-mono bg-white"
                            />
                          </div>

                          {/* Product Cost Price */}
                          <DualCurrencyPriceInput
                            idPrefix={`inv-cost-price-${manualIdx}`}
                            sectionTitle="Product Cost Price"
                            usdLabel="Product Cost Price ($)"
                            iqdLabel="Product Cost Price (IQD)"
                            value={costSec}
                            onChange={(next) => updateManualRow({ costSection: next })}
                            accentClass="border-slate-200 bg-slate-50/70"
                          />

                          {/* Product Selling Price */}
                          <DualCurrencyPriceInput
                            idPrefix={`inv-selling-price-${manualIdx}`}
                            sectionTitle="Product Selling Price"
                            usdLabel="Selling Price ($)"
                            iqdLabel="Selling Price (IQD)"
                            value={sellSec}
                            onChange={(next) =>
                              updateManualRow({
                                sellingSection: next,
                                unitPriceUsd: next.usd,
                                unitPriceIqd: next.iqd,
                                sourceCurrency: next.sourceCurrency,
                              })
                            }
                            required
                            accentClass="border-[#D4AF37]/50 bg-amber-50/30"
                          />

                          {/* Discount */}
                          <DualCurrencyPriceInput
                            idPrefix={`inv-discount-${manualIdx}`}
                            sectionTitle="Discount"
                            usdLabel="Discount ($)"
                            iqdLabel="Discount (IQD)"
                            value={discSec}
                            onChange={(next) => updateManualRow({ discountSection: next })}
                            accentClass="border-emerald-200/80 bg-emerald-50/30"
                          />

                          {/* Calculated Price Summary (Internal Admin Preview — matches Add Order) */}
                          <div className="sm:col-span-2 p-4 bg-[#EBEAE8]/80 border border-[#D4AF37]/50 rounded-md space-y-3 shadow-sm">
                            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 border-b border-slate-300/60 pb-2">
                              <div>
                                <span className="text-xs font-bold text-slate-700 block">
                                  Calculated Price Summary (Manual Product #{manualIdx + 1})
                                </span>
                                <span className="text-[10px] text-slate-500 block">
                                  Rates — Cost: {parseValidRate(costSec.exchangeRate).toLocaleString()} · Selling: {parseValidRate(sellSec.exchangeRate).toLocaleString()} · Discount: {parseValidRate(discSec.exchangeRate).toLocaleString()} IQD/USD
                                </span>
                              </div>
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2 text-xs">
                              <div className="bg-white/70 p-2.5 rounded border border-slate-200">
                                <span className="text-slate-500 block text-[11px] font-medium">Cost Subtotal ({calc.qty}x)</span>
                                <span className="font-bold text-slate-700 text-xs block font-mono">
                                  ${calc.costTotalUsd.toFixed(2)} ({calc.costTotalIqd.toLocaleString()} IQD)
                                </span>
                              </div>

                              <div className="bg-white/70 p-2.5 rounded border border-slate-200">
                                <span className="text-slate-500 block text-[11px] font-medium">Selling Subtotal ({calc.qty}x)</span>
                                <span className="font-bold text-slate-800 text-xs block font-mono">
                                  ${calc.sellingTotalUsd.toFixed(2)} ({calc.sellingTotalIqd.toLocaleString()} IQD)
                                </span>
                              </div>

                              <div className="bg-white/70 p-2.5 rounded border border-emerald-200">
                                <span className="text-emerald-700 block text-[11px] font-medium">Discount</span>
                                <span className="font-bold text-emerald-700 text-xs block font-mono">
                                  -${calc.discountUsd.toFixed(2)} (-{calc.discountIqd.toLocaleString()} IQD)
                                </span>
                              </div>

                              <div className="bg-white/70 p-2.5 rounded border border-slate-200">
                                <span className="text-slate-500 block text-[11px] font-medium">Estimated Profit</span>
                                <span className={`font-bold text-xs block font-mono ${calc.profitUsd >= 0 ? 'text-emerald-700' : 'text-red-600'}`}>
                                  {calc.profitUsd >= 0 ? '+' : ''}${calc.profitUsd.toFixed(2)} ({calc.profitIqd >= 0 ? '+' : ''}{calc.profitIqd.toLocaleString()} IQD)
                                </span>
                              </div>

                              <div className="bg-white/95 p-2.5 rounded border border-[#D4AF37]">
                                <span className="text-slate-600 block text-[11px] font-bold">Grand Total</span>
                                <span className="font-extrabold text-[#711612] text-sm block font-mono">
                                  ${calc.totalPriceUsd.toFixed(2)} ({calc.totalPriceIqd.toLocaleString()} IQD)
                                </span>
                              </div>
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })}
              </div>

              {/* 3. NOTES */}
              <div className="p-6">
                <div className="space-y-2">
                  <label htmlFor="invoice-notes" className="block text-xs font-bold text-slate-700">
                    Notes (تێبینی)
                  </label>
                  <textarea
                    id="invoice-notes"
                    rows={5}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="تێبینی بنووسە لێرە... / Add optional invoice notes..."
                    className="w-full text-sm border border-slate-300 rounded-md py-2.5 px-3 focus:border-[#711612] bg-white shadow-sm"
                    dir="auto"
                  />
                </div>
              </div>

              {/* Action Bar */}
              <div className="p-5 bg-slate-50 flex flex-wrap items-center justify-end gap-3">
                <button
                  type="button"
                  onClick={handleRequestBackToList}
                  className="px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-200 rounded-md"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewInvoice(computedDraftInvoice)}
                  className="px-4 py-2 text-xs font-bold text-[#711612] bg-amber-50 hover:bg-amber-100 border border-[#D4AF37]/60 rounded-md flex items-center gap-1.5 transition"
                >
                  <Eye className="w-4 h-4" />
                  <span>Preview A4</span>
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  data-testid="save-invoice-btn"
                  className="px-6 py-2.5 bg-[#711612] hover:bg-[#57100d] text-white text-xs font-bold uppercase tracking-wider rounded-md shadow flex items-center gap-2 border border-[#D4AF37]/30 transition disabled:opacity-60"
                >
                  {saving ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                  <span>{editingInvoiceId ? 'Update Invoice' : 'Save Invoice'}</span>
                </button>
              </div>
            </form>
          </div>
        )}
      </div>

      {/* ==================== A4 PREVIEW / PRINT / PDF MODAL ==================== */}
      {previewInvoice && (
        <div
          className="fixed inset-0 z-50 flex flex-col bg-black/75 backdrop-blur-sm animate-fade-in"
          onClick={() => setPreviewInvoice(null)}
        >
          {/* Top Modal Toolbar */}
          <div
            className="bg-[#18181B] text-white px-4 sm:px-6 py-3.5 flex flex-wrap items-center justify-between gap-3 border-b border-white/10 shadow-lg"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-3">
              <span className="px-2.5 py-1 rounded bg-[#711612] border border-[#D4AF37]/50 font-mono font-bold text-xs text-[#D4AF37]">
                #{previewInvoice.invoiceId}
              </span>
              <div>
                <div className="text-sm font-bold flex items-center gap-2 flex-wrap">
                  <span>A4 Invoice Preview</span>
                  {previewInvoice.approval?.stampApplied && (
                    <span
                      data-testid="preview-stamped-badge"
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-400/40 text-[10px] font-bold"
                    >
                      <Stamp className="w-3 h-3" />
                      <span>Stamped</span>
                    </span>
                  )}
                  {previewInvoice.approval?.signatureApplied && (
                    <span
                      data-testid="preview-signed-badge"
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-sky-500/20 text-sky-300 border border-sky-400/40 text-[10px] font-bold"
                    >
                      <PenTool className="w-3 h-3" />
                      <span>Signed</span>
                    </span>
                  )}
                </div>
                <div className="text-[11px] text-slate-400">
                  {previewInvoice.customerName || 'Draft Invoice'} · {previewInvoice.invoiceDate}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              {/* Super Admin Independent Stamp & Sign Buttons */}
              {isSuperAdmin && (
                <>
                  <button
                    type="button"
                    disabled={!previewInvoice._id || !!togglingApproval || !!exportingKey}
                    onClick={() => handleToggleInvoiceApproval('stamp')}
                    data-testid="invoice-preview-stamp-btn"
                    title={
                      !previewInvoice._id
                        ? 'Save the invoice first before applying Company Stamp'
                        : previewInvoice.approval?.stampApplied
                          ? 'Click to remove Company Stamp from this invoice'
                          : 'Apply Company Stamp to this invoice'
                    }
                    className={`px-3.5 py-2 rounded-md text-xs font-bold flex items-center gap-1.5 border shadow transition disabled:opacity-50 ${
                      previewInvoice.approval?.stampApplied
                        ? 'bg-emerald-600 hover:bg-emerald-700 text-white border-emerald-400/60'
                        : 'bg-white/10 hover:bg-white/20 text-white border-white/20'
                    }`}
                  >
                    {togglingApproval === 'stamp' ? (
                      <RefreshCw className="w-4 h-4 animate-spin" />
                    ) : (
                      <Stamp className="w-4 h-4" />
                    )}
                    <span>{previewInvoice.approval?.stampApplied ? 'Stamped ✓' : 'Stamp'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={!previewInvoice._id || !!togglingApproval || !!exportingKey}
                    onClick={() => handleToggleInvoiceApproval('signature')}
                    data-testid="invoice-preview-sign-btn"
                    title={
                      !previewInvoice._id
                        ? 'Save the invoice first before applying Authorized Signature'
                        : previewInvoice.approval?.signatureApplied
                          ? 'Click to remove Authorized Signature from this invoice'
                          : 'Apply Authorized Signature to this invoice'
                    }
                    className={`px-3.5 py-2 rounded-md text-xs font-bold flex items-center gap-1.5 border shadow transition disabled:opacity-50 ${
                      previewInvoice.approval?.signatureApplied
                        ? 'bg-sky-600 hover:bg-sky-700 text-white border-sky-400/60'
                        : 'bg-white/10 hover:bg-white/20 text-white border-white/20'
                    }`}
                  >
                    {togglingApproval === 'signature' ? (
                      <RefreshCw className="w-4 h-4 animate-spin" />
                    ) : (
                      <PenTool className="w-4 h-4" />
                    )}
                    <span>{previewInvoice.approval?.signatureApplied ? 'Signed ✓' : 'Sign'}</span>
                  </button>
                </>
              )}
              <button
                type="button"
                disabled={
                  !!exportingKey ||
                  !previewInvoice._id ||
                  !!sendingWhatsAppIds[previewInvoice._id || previewInvoice.invoiceId]
                }
                onClick={() => handleSendInvoiceViaWhatsApp(previewInvoice)}
                style={waOn ? undefined : { display: 'none' }}
                title={
                  !previewInvoice._id
                    ? 'Save the invoice first before sending via WhatsApp'
                    : 'Send PDF Invoice directly via WhatsApp'
                }
                className="px-4 py-2 rounded-md bg-[#25D366] hover:bg-[#1ebe5d] text-white text-xs font-bold flex items-center gap-1.5 shadow transition disabled:opacity-50"
              >
                {sendingWhatsAppIds[previewInvoice._id || previewInvoice.invoiceId] ? (
                  <RefreshCw className="w-4 h-4 animate-spin" />
                ) : (
                  <WhatsAppIcon className="w-4 h-4" />
                )}
                <span>
                  {sendingWhatsAppIds[previewInvoice._id || previewInvoice.invoiceId]
                    ? 'Sending PDF...'
                    : 'Send PDF via WhatsApp'}
                </span>
              </button>
              <button
                type="button"
                disabled={!!exportingKey}
                onClick={handlePreviewPrint}
                className="px-4 py-2 rounded-md bg-white/10 hover:bg-white/20 text-white text-xs font-bold flex items-center gap-1.5 transition disabled:opacity-50"
              >
                {exportingKey?.startsWith('print-preview') ? (
                  <RefreshCw className="w-4 h-4 animate-spin" />
                ) : (
                  <Printer className="w-4 h-4" />
                )}
                <span>Print (A4)</span>
              </button>
              <button
                type="button"
                disabled={!!exportingKey}
                onClick={handlePreviewDownloadPdf}
                className="px-4 py-2 rounded-md bg-[#711612] hover:bg-[#8B1E1A] text-white text-xs font-bold border border-[#D4AF37]/40 shadow flex items-center gap-1.5 transition disabled:opacity-50"
              >
                {exportingKey?.startsWith('pdf-preview') ? (
                  <RefreshCw className="w-4 h-4 animate-spin" />
                ) : (
                  <Download className="w-4 h-4 text-[#D4AF37]" />
                )}
                <span>Download PDF</span>
              </button>
              <button
                type="button"
                onClick={() => setPreviewInvoice(null)}
                aria-label="Close Preview"
                className="p-2 rounded-md hover:bg-white/10 text-slate-300 hover:text-white transition"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>

          {/* Approval status alerts inside Preview Modal (Never exported in PDF/Print) */}
          {(previewApprovalError ||
            previewApprovalNotice ||
            (previewInvoice.approval?.invalidatedDueToModification &&
              !previewInvoice.approval?.stampApplied &&
              !previewInvoice.approval?.signatureApplied)) && (
            <div
              className="px-4 sm:px-6 py-2.5 bg-slate-900 border-b border-white/10 flex flex-col gap-1.5"
              onClick={(e) => e.stopPropagation()}
            >
              {previewInvoice.approval?.invalidatedDueToModification &&
                !previewInvoice.approval?.stampApplied &&
                !previewInvoice.approval?.signatureApplied && (
                  <div className="flex items-center gap-2 text-xs font-semibold text-amber-300">
                    <AlertTriangle className="w-4 h-4 flex-shrink-0" />
                    <span>
                      {previewInvoice.approval.invalidatedReason ||
                        'Financial content was modified — previous stamp/signature approval was invalidated. Please review and manually reapply Stamp / Sign.'}
                    </span>
                  </div>
                )}
              {previewApprovalError && (
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold text-red-300">
                  <span className="flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 flex-shrink-0" />
                    <span>{previewApprovalError}</span>
                  </span>
                  <Link
                    to="/admin/settings"
                    className="underline text-amber-300 hover:text-amber-200 font-bold"
                    onClick={() => setPreviewInvoice(null)}
                  >
                    Open Stamp &amp; Signature Settings →
                  </Link>
                </div>
              )}
              {previewApprovalNotice && (
                <div className="flex items-center gap-2 text-xs font-semibold text-emerald-300">
                  <CheckCircle2 className="w-4 h-4 flex-shrink-0" />
                  <span>{previewApprovalNotice}</span>
                </div>
              )}
            </div>
          )}

          {/* Scrollable A4 Paper Canvas */}
          <div
            className="flex-1 overflow-auto p-4 sm:p-8 flex justify-center items-start"
            onClick={(e) => e.stopPropagation()}
          >
            <div>
              <InvoiceDocument
                ref={previewSheetRef}
                invoice={previewInvoice}
                businessInfo={businessInfo}
                approvalAssets={previewApprovalAssets}
              />
            </div>
          </div>
        </div>
      )}

      {/* Off-screen A4 render container for 1-click row Print & Download PDF */}
      {directExportInvoice && (
        <div
          aria-hidden="true"
          style={{
            position: 'fixed',
            left: '-10000px',
            top: 0,
            width: '794px',
            pointerEvents: 'none',
            zIndex: -1,
          }}
        >
          <InvoiceDocument
            ref={directExportRef}
            invoice={directExportInvoice}
            businessInfo={businessInfo}
            approvalAssets={directExportApprovalAssets}
          />
        </div>
      )}

      {/* Unsaved Changes Confirmation Modal */}
      {showUnsavedModal && (
        <div
          className="fixed inset-0 z-[9999] flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm animate-fade-in"
          role="dialog"
          aria-modal="true"
          data-testid="invoice-unsaved-modal"
          onClick={() => {
            if (!saving) {
              setShowUnsavedModal(false);
              setPendingNav(null);
            }
          }}
        >
          <div
            className="bg-white rounded-3xl p-6 sm:p-7 max-w-md w-full shadow-2xl space-y-5 border border-slate-200/80 relative animate-scale-up"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-3.5">
              <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-amber-100 to-amber-200/60 text-amber-700 flex items-center justify-center flex-shrink-0 shadow-inner border border-amber-300/40">
                <AlertTriangle className="w-6 h-6 text-amber-700" />
              </div>
              <div>
                <h4 className="text-lg font-black text-slate-900 tracking-tight">Unsaved Changes</h4>
                <p className="text-xs text-slate-500 font-medium">
                  {editingInvoiceId
                    ? `You have unsaved edits on Invoice #${generatedInvoiceId}`
                    : `You have unsaved data on this new invoice`}
                </p>
              </div>
            </div>

            <div className="bg-gradient-to-r from-amber-50/90 to-orange-50/50 border border-amber-200/80 p-4 rounded-2xl text-xs text-amber-950 font-semibold leading-relaxed">
              Do you want to save your invoice changes before leaving this page, or leave without saving?
            </div>

            <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2.5 pt-1">
              <button
                type="button"
                disabled={saving}
                onClick={() => {
                  setShowUnsavedModal(false);
                  setPendingNav(null);
                }}
                className="px-4 py-2.5 rounded-xl text-xs font-bold text-slate-600 hover:text-slate-900 hover:bg-slate-100 border border-slate-200 transition disabled:opacity-50"
              >
                Stay on Page
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={handleLeaveWithoutSaving}
                className="px-4 py-2.5 rounded-xl text-xs font-bold text-rose-600 hover:text-rose-700 hover:bg-rose-50 border border-rose-200 transition disabled:opacity-50"
              >
                Leave Without Saving
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={handleSaveAndLeave}
                className="px-4 py-2.5 rounded-xl text-xs font-bold bg-gradient-to-r from-[#711612] to-[#8B1E1A] hover:from-[#5E120F] hover:to-[#711612] text-white transition shadow-md shadow-[#711612]/30 flex items-center justify-center gap-1.5 disabled:opacity-60"
              >
                {saving ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                <span>
                  {saving
                    ? 'Saving...'
                    : editingInvoiceId
                      ? 'Update & Leave'
                      : 'Save & Leave'}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* WhatsApp Linked-Device Connection Modal (+964 751 194 6651) */}
      {showWaModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => {
            setShowWaModal(false);
            setPendingWhatsAppInvoice(null);
          }}
        >
          <div
            className="bg-white rounded-2xl shadow-2xl border border-slate-200 max-w-md w-full p-6 space-y-5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-xl bg-[#25D366]/15 text-[#128C7E] flex items-center justify-center border border-[#25D366]/30 flex-shrink-0">
                  <WhatsAppIcon className="w-6 h-6" />
                </div>
                <div>
                  <h4 className="text-base font-black text-slate-900">Connect Your WhatsApp</h4>
                  <p className="text-xs text-slate-500">
                    Link your number so PDF invoices send directly from your WhatsApp.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setShowWaModal(false);
                  setPendingWhatsAppInvoice(null);
                }}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {pendingWhatsAppInvoice && (
              <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 font-semibold">
                After linking your phone, Invoice <strong>#{pendingWhatsAppInvoice.invoiceId}</strong> ({pendingWhatsAppInvoice.customerName}) will be sent automatically.
              </div>
            )}

            {/* Mode Switch Tabs */}
            <div className="grid grid-cols-2 gap-1.5 p-1 bg-slate-100 rounded-xl text-xs font-bold">
              <button
                type="button"
                disabled={waBusy}
                onClick={() => handleSwitchWhatsAppMode('qr', false)}
                className={`py-2 px-3 rounded-lg transition ${
                  waConnectMode === 'qr'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                Scan QR Code
              </button>
              <button
                type="button"
                disabled={waBusy}
                onClick={() => handleSwitchWhatsAppMode('pairing', true)}
                className={`py-2 px-3 rounded-lg transition ${
                  waConnectMode === 'pairing'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                Phone Pairing Code
              </button>
            </div>

            {waConnectMode === 'qr' ? (
              <div className="flex flex-col items-center justify-center space-y-3 py-2">
                {waStatus?.qrDataUrl ? (
                  <div className="p-3 bg-white rounded-2xl border-2 border-[#25D366]/40 shadow-sm">
                    <img
                      src={waStatus.qrDataUrl}
                      alt="WhatsApp Link QR Code"
                      className="w-56 h-56 object-contain"
                    />
                  </div>
                ) : (
                  <div className="w-56 h-56 rounded-2xl bg-slate-50 border border-dashed border-slate-300 flex flex-col items-center justify-center gap-2 text-slate-500 text-xs">
                    <RefreshCw className="w-6 h-6 animate-spin text-[#128C7E]" />
                    <span>Generating WhatsApp QR code...</span>
                  </div>
                )}

                <ol className="text-xs text-slate-600 space-y-1 bg-slate-50 border border-slate-200 rounded-xl p-3.5 w-full list-decimal list-inside">
                  <li>Open <strong>WhatsApp</strong> on your phone (<strong>+964 751 194 6651</strong>)</li>
                  <li>Tap <strong>Menu (⋮)</strong> or <strong>Settings</strong> → <strong>Linked Devices</strong></li>
                  <li>Tap <strong>Link a Device</strong> and scan the QR code above</li>
                </ol>
              </div>
            ) : (
              <div className="space-y-3 py-1">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Your WhatsApp Phone Number (with country code)
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={waSenderPhoneInput}
                      onChange={(e) => setWaSenderPhoneInput(e.target.value)}
                      placeholder="+964 751 194 6651"
                      className="flex-1 px-3 py-2 text-xs font-mono font-bold border border-slate-300 rounded-lg focus:border-[#128C7E] focus:ring-1 focus:ring-[#128C7E]"
                    />
                    <button
                      type="button"
                      disabled={waBusy}
                      onClick={() => handleSwitchWhatsAppMode('pairing', true)}
                      className="px-3.5 py-2 bg-[#128C7E] hover:bg-[#0e7368] text-white text-xs font-bold rounded-lg transition disabled:opacity-50"
                    >
                      {waBusy ? 'Loading...' : 'Get Code'}
                    </button>
                  </div>
                </div>

                {waStatus?.pairingCode ? (
                  <div className="p-4 rounded-2xl bg-emerald-50 border-2 border-emerald-300 text-center space-y-1">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-emerald-700">
                      Enter this code on your phone
                    </div>
                    <div className="text-3xl font-mono font-black tracking-[0.25em] text-emerald-900 select-all">
                      {waStatus.pairingCode}
                    </div>
                  </div>
                ) : (
                  <div className="p-5 rounded-xl bg-slate-50 border border-dashed border-slate-300 flex items-center justify-center gap-2 text-xs text-slate-500">
                    <RefreshCw className="w-4 h-4 animate-spin text-[#128C7E]" />
                    <span>Requesting 8-character pairing code from WhatsApp...</span>
                  </div>
                )}

                <ol className="text-xs text-slate-600 space-y-1 bg-slate-50 border border-slate-200 rounded-xl p-3.5 list-decimal list-inside">
                  <li>Open <strong>WhatsApp</strong> on your phone → <strong>Linked Devices</strong></li>
                  <li>Tap <strong>Link a Device</strong> → <strong>Link with phone number instead</strong></li>
                  <li>Enter the 8-character code shown above</li>
                </ol>
              </div>
            )}

            {waStatus?.lastError && (
              <div className="p-2.5 rounded-lg bg-red-50 border border-red-200 text-[11px] font-semibold text-red-700 flex items-center gap-2">
                <AlertCircle className="w-4 h-4 flex-shrink-0" />
                <span>{waStatus.lastError}</span>
              </div>
            )}

            <div className="flex items-center justify-between pt-1">
              <button
                type="button"
                disabled={waBusy}
                onClick={() => handleSwitchWhatsAppMode(waConnectMode, true)}
                className="text-xs font-bold text-slate-500 hover:text-slate-800 inline-flex items-center gap-1.5"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${waBusy ? 'animate-spin' : ''}`} />
                <span>Refresh {waConnectMode === 'qr' ? 'QR Code' : 'Pairing Code'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowWaModal(false);
                  setPendingWhatsAppInvoice(null);
                }}
                className="px-4 py-2 rounded-lg text-xs font-bold text-slate-600 hover:bg-slate-100 border border-slate-200"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Record Customer Refund Modal */}
      {refundTarget && (() => {
        const { paidUsd, refundedUsd, netRetainedUsd } = getInvoiceRefundSummary(refundTarget);
        const existingRefs = Array.isArray(refundTarget.refunds) ? refundTarget.refunds : [];
        const previewRefundUsd = Math.round((Number(refundAmountUsd) || 0) * 100) / 100;
        const previewNetRetained = Math.max(0, Math.round((netRetainedUsd - previewRefundUsd) * 100) / 100);
        return (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/65 backdrop-blur-sm"
            onClick={() => { if (!refundSubmitting) setRefundTarget(null); }}
          >
            <div
              className="bg-white rounded-2xl max-w-lg w-full max-h-[92vh] overflow-y-auto shadow-2xl border border-slate-200"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="sticky top-0 z-10 bg-[#711612] text-white px-5 py-4 flex items-center justify-between border-b border-[#D4AF37]/40">
                <div className="flex items-center gap-2">
                  <RotateCcw className="w-5 h-5 text-[#D4AF37]" />
                  <div>
                    <h3 className="text-base font-display font-bold">Record Customer Refund</h3>
                    <p className="text-[11px] text-white/80">
                      Invoice #{refundTarget.invoiceId} · {refundTarget.customerName}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={refundSubmitting}
                  onClick={() => setRefundTarget(null)}
                  className="p-1.5 rounded-lg hover:bg-white/10 disabled:opacity-50"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <form onSubmit={handleSubmitRefund} className="p-5 space-y-4 text-xs">
                {/* Payment vs Refund Summary Strip */}
                <div className="grid grid-cols-3 gap-2.5 bg-slate-50 border border-slate-200 rounded-xl p-3">
                  <div>
                    <div className="text-[10px] font-bold uppercase text-slate-500">Total Paid</div>
                    <div className="text-sm font-extrabold text-emerald-700 font-mono mt-0.5">
                      ${paidUsd.toFixed(2)}
                    </div>
                  </div>
                  <div className="border-l border-slate-200 pl-2.5">
                    <div className="text-[10px] font-bold uppercase text-slate-500">Refunded</div>
                    <div className="text-sm font-extrabold text-red-700 font-mono mt-0.5">
                      −${refundedUsd.toFixed(2)}
                    </div>
                  </div>
                  <div className="border-l border-slate-200 pl-2.5">
                    <div className="text-[10px] font-bold uppercase text-slate-500">Net Retained</div>
                    <div className="text-sm font-extrabold text-slate-900 font-mono mt-0.5">
                      ${netRetainedUsd.toFixed(2)}
                    </div>
                  </div>
                </div>

                {refundError && (
                  <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-700 font-semibold flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 flex-shrink-0" />
                    <span>{refundError}</span>
                  </div>
                )}

                {netRetainedUsd <= 0 ? (
                  <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 font-medium">
                    No retained customer payments are available to refund on this invoice. Record a payment in{' '}
                    <strong>Manage Payments</strong> first.
                  </div>
                ) : (
                  <>
                    {/* Refund Amount in USD + Manual Exchange Rate + IQD (IQD & rate stay Admin-only) */}
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div>
                        <label className="block font-bold text-slate-700 mb-1">Refund Amount (USD) *</label>
                        <input
                          type="text"
                          inputMode="decimal"
                          required
                          placeholder="e.g. 15.00"
                          value={refundAmountUsd}
                          onChange={(e) => handleRefundUsdChange(e.target.value)}
                          className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono font-bold text-red-700 focus:border-[#711612] focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="block font-bold text-slate-700 mb-1">Exchange Rate (IQD/$) *</label>
                        <input
                          type="text"
                          inputMode="decimal"
                          required
                          placeholder="1500"
                          value={refundRateInput}
                          onChange={(e) => handleRefundRateChange(e.target.value)}
                          className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono font-bold text-slate-800 focus:border-[#711612] focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="block font-bold text-slate-700 mb-1">Internal IQD Amount</label>
                        <input
                          type="text"
                          inputMode="decimal"
                          placeholder="Auto IQD"
                          value={refundAmountIqd}
                          onChange={(e) => handleRefundIqdChange(e.target.value)}
                          className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono font-bold text-slate-700 bg-slate-50 focus:border-[#711612] focus:outline-none"
                        />
                      </div>
                    </div>
                    <p className="text-[10.5px] text-slate-500 -mt-2">
                      Customer-facing A4 invoices show USD only. Manual exchange rate and IQD amount are kept in internal Admin financial reports.
                    </p>

                    {/* Customer-Visible Refund Reason */}
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">Refund Reason (Shown on A4 Payment Trail) *</label>
                      <div className="flex flex-wrap gap-1.5 mb-2">
                        {['Missing Item', 'Damaged Item', 'Price Adjustment', 'Order Cancelled'].map((preset) => (
                          <button
                            key={preset}
                            type="button"
                            onClick={() => {
                              setRefundReason(preset);
                              setRefundError(null);
                            }}
                            className={`px-2 py-1 rounded-md text-[10.5px] font-bold border transition ${
                              refundReason === preset
                                ? 'bg-[#711612] text-white border-[#711612]'
                                : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                            }`}
                          >
                            {preset}
                          </button>
                        ))}
                      </div>
                      <input
                        type="text"
                        required
                        placeholder="e.g. Missing Item"
                        value={refundReason}
                        onChange={(e) => {
                          setRefundReason(e.target.value);
                          setRefundError(null);
                        }}
                        className="w-full px-3 py-2 border border-slate-300 rounded-lg text-slate-900 focus:border-[#711612] focus:outline-none"
                      />
                    </div>

                    {/* Internal Admin Note */}
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">
                        Internal Admin Note <span className="text-slate-400 font-normal">(Optional — hidden from customer invoice)</span>
                      </label>
                      <textarea
                        rows={2}
                        placeholder="Internal accounting note..."
                        value={refundAdminNote}
                        onChange={(e) => setRefundAdminNote(e.target.value)}
                        className="w-full px-3 py-2 border border-slate-300 rounded-lg text-slate-800 focus:border-[#711612] focus:outline-none"
                      />
                    </div>

                    {previewRefundUsd > 0 && previewRefundUsd <= netRetainedUsd + 0.005 && (
                      <div className="p-3 rounded-xl bg-red-50 border border-red-200 space-y-1 text-xs">
                        <div className="flex justify-between text-red-900">
                          <span>Refund to Record:</span>
                          <span className="font-mono font-extrabold">−${previewRefundUsd.toFixed(2)}</span>
                        </div>
                        <div className="flex justify-between text-slate-700">
                          <span>Net Payments Retained After Refund:</span>
                          <span className="font-mono font-bold">${previewNetRetained.toFixed(2)}</span>
                        </div>
                        <div className="flex justify-between text-slate-600 pt-1 border-t border-red-200 text-[11px]">
                          <span>Remaining Amount Due (Unchanged):</span>
                          <span className="font-mono font-bold">${(refundTarget.remainingBalanceUsd || 0).toFixed(2)}</span>
                        </div>
                      </div>
                    )}
                  </>
                )}

                {/* Existing Refunds on This Invoice */}
                {existingRefs.length > 0 && (
                  <div className="pt-2 border-t border-slate-200 space-y-2">
                    <div className="text-[11px] font-bold uppercase text-slate-500">
                      Recorded Refunds ({existingRefs.length})
                    </div>
                    <div className="space-y-1.5 max-h-36 overflow-y-auto">
                      {existingRefs.map((r) => (
                        <div
                          key={r.id || r.refundRef}
                          className="p-2.5 rounded-lg bg-red-50/70 border border-red-100 flex items-center justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <div className="font-bold text-red-700 font-mono">
                              −${Number(r.amountUsd || 0).toFixed(2)}{' '}
                              <span className="text-[10px] text-slate-500 font-normal">
                                ({Math.round(Number(r.amountIqd) || 0).toLocaleString()} IQD)
                              </span>
                            </div>
                            <div className="text-[11px] text-slate-700 truncate">Reason: {r.reason}</div>
                          </div>
                          <div className="text-right flex-shrink-0">
                            <span className="px-1.5 py-0.5 rounded bg-red-100 text-red-800 border border-red-200 text-[9.5px] font-bold">
                              REFUND
                            </span>
                            <div className="text-[10px] font-mono text-slate-500 mt-0.5">{r.refundRef}</div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                  <button
                    type="button"
                    disabled={refundSubmitting}
                    onClick={() => setRefundTarget(null)}
                    className="px-4 py-2 rounded-lg border border-slate-200 font-bold text-slate-600 hover:bg-slate-50 disabled:opacity-50"
                  >
                    Cancel
                  </button>
                  {netRetainedUsd > 0 && (
                    <button
                      type="submit"
                      disabled={refundSubmitting}
                      className="px-5 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white font-bold shadow flex items-center gap-2 disabled:opacity-50"
                    >
                      {refundSubmitting ? (
                        <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <RotateCcw className="w-3.5 h-3.5" />
                      )}
                      <span>{refundSubmitting ? 'Recording...' : 'Record Refund'}</span>
                    </button>
                  )}
                </div>
              </form>
            </div>
          </div>
        );
      })()}

      {/* Delete Confirmation Modal */}
      <ConfirmModal
        isOpen={!!deleteTarget}
        title="Delete Invoice"
        message={
          deleteTarget
            ? `Are you sure you want to permanently delete Invoice #${deleteTarget.invoiceId} for ${deleteTarget.customerName}?`
            : ''
        }
        confirmText="Yes, Delete Invoice"
        cancelText="Cancel"
        type="danger"
        isLoading={deleting}
        onConfirm={handleConfirmDelete}
        onCancel={() => {
          if (!deleting) setDeleteTarget(null);
        }}
      />
    </AdminLayout>
  );
};
