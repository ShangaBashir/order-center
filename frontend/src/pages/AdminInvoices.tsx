import React, { useState, useEffect, useRef, useMemo } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  FileText, Plus, Trash2, Search, Eye, Edit, Printer, Download, Save, X, RefreshCw, CheckCircle2, AlertCircle, AlertTriangle, UserCheck, ArrowLeft, Package, ExternalLink, Wallet, FileBarChart2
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
import { downloadInvoicePdf, generateInvoicePdfBlob, printInvoiceElement, triggerBlobDownload } from '../utils/invoiceExport';
import { invoiceApi, customerApi, orderApi, websiteContentApi } from '../api';
import { AdminInvoice, AdminOrder, Customer, InvoiceItem } from '../types';
import { useSettings } from '../context/SettingsContext';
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

const makeEmptyRow = (): EditableProductRow => ({
  id: `row-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
  productName: '',
  quantity: '1',
  unitPriceUsd: '',
  unitPriceIqd: '',
  sourceCurrency: 'USD',
});

const sanitizeDecimal = (raw: string): string | null => {
  const trimmed = raw.trim();
  if (trimmed === '') return '';
  if (trimmed.startsWith('-')) return null;
  if (!/^\d*\.?\d*$/.test(trimmed)) return null;
  return trimmed;
};

const normalizeCustomerWhatsAppNumber = (rawPhone?: string): string | null => {
  let digits = (rawPhone || '').replace(/\D/g, '');
  if (!digits) return null;
  if (digits.startsWith('00')) digits = digits.slice(2);
  if (digits.startsWith('0') && digits.length >= 10) {
    digits = '964' + digits.slice(1);
  } else if (digits.length === 10 && digits.startsWith('7')) {
    digits = '964' + digits;
  }
  return digits.length >= 7 ? digits : null;
};

const isPublicHostedOrigin = (origin: string): boolean => {
  try {
    const u = new URL(origin);
    const host = u.hostname.toLowerCase();
    return host !== 'localhost' && host !== '127.0.0.1' && !host.startsWith('192.168.') && !host.startsWith('10.');
  } catch {
    return false;
  }
};

const buildInvoicePdfWhatsAppCaption = (inv: AdminInvoice, publicPdfUrl?: string): string => {
  if (publicPdfUrl) {
    return [
      `سڵاو بەڕێز ${inv.customerName}،`,
      `فایلی PDF ی پسوڵەی کڕینی ژمارە #${inv.invoiceId} لە ئۆردەر سەنتەر:`,
      publicPdfUrl,
    ].join('\n');
  }
  return '';
};

const WhatsAppIcon: React.FC<{ className?: string }> = ({ className = 'w-4 h-4' }) => (
  <svg viewBox="0 0 32 32" fill="currentColor" className={className} aria-hidden="true">
    <path d="M16.004 2.667C8.65 2.667 2.667 8.65 2.667 16c0 2.353.614 4.651 1.781 6.676L2.667 29.333l6.835-1.792A13.28 13.28 0 0 0 16.004 29.333C23.358 29.333 29.333 23.35 29.333 16S23.358 2.667 16.004 2.667zm0 24.426a11.08 11.08 0 0 1-5.647-1.547l-.405-.24-4.057 1.064 1.083-3.956-.264-.42a11.073 11.073 0 0 1-1.7-5.994c0-6.112 4.974-11.087 11.09-11.087 2.961 0 5.745 1.154 7.838 3.249a11.01 11.01 0 0 1 3.248 7.838c0 6.115-4.976 11.093-11.086 11.093zm6.085-8.308c-.334-.167-1.974-.974-2.28-1.085-.305-.111-.528-.167-.751.167-.222.333-.862 1.085-1.057 1.307-.194.222-.389.25-.722.083-.334-.167-1.409-.519-2.683-1.655-.992-.885-1.662-1.978-1.856-2.312-.195-.333-.021-.514.146-.68.15-.149.334-.389.5-.583.167-.195.223-.334.334-.556.111-.223.056-.417-.028-.584-.083-.167-.751-1.807-1.029-2.474-.271-.65-.546-.562-.751-.573l-.639-.011c-.223 0-.584.084-.89.417-.306.334-1.168 1.14-1.168 2.78 0 1.64 1.196 3.225 1.363 3.448.167.222 2.353 3.593 5.701 5.039.797.344 1.419.55 1.903.703.8.254 1.528.218 2.103.132.642-.096 1.974-.807 2.253-1.586.278-.779.278-1.446.195-1.586-.084-.139-.306-.222-.64-.389z" />
  </svg>
);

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
    })),
  });

interface PendingInvoiceNav {
  type: 'list' | 'route' | 'back';
  target?: string;
}

export const AdminInvoices: React.FC = () => {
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

  // Preview modal & delete modal
  const [previewInvoice, setPreviewInvoice] = useState<AdminInvoice | null>(null);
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

  // Export busy indicator & off-screen render target for direct row Print/PDF
  const [exportingKey, setExportingKey] = useState<string | null>(null);
  const [directExportInvoice, setDirectExportInvoice] = useState<AdminInvoice | null>(null);
  const previewSheetRef = useRef<HTMLDivElement | null>(null);
  const directExportRef = useRef<HTMLDivElement | null>(null);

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
          companyNameEn: g.companyName?.en || DEFAULT_INVOICE_BUSINESS_INFO.companyNameEn,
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
    const items: InvoiceItem[] = rows.map((r) => {
      const qty = parsePos(r.quantity);
      const uUsd = round2(parsePos(r.unitPriceUsd));
      const uIqd = Math.round(parsePos(r.unitPriceIqd));
      return {
        ...(r.sourceOrderId ? { sourceOrderId: r.sourceOrderId } : {}),
        productName: r.productName.trim(),
        quantity: qty,
        unitPriceUsd: uUsd,
        unitPriceIqd: uIqd,
        totalUsd: round2(qty * uUsd),
        totalIqd: Math.round(qty * uIqd),
      };
    });

    const subtotalUsd = round2(items.reduce((s, it) => s + it.totalUsd, 0));
    const subtotalIqd = Math.round(items.reduce((s, it) => s + it.totalIqd, 0));
    const discU = round2(parsePos(discountUsd));
    const discI = Math.round(parsePos(discountIqd));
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
    setRows([makeEmptyRow()]);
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
    const rate = String(usdToIqdRate || 1500);
    const initialRows = [makeEmptyRow()];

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
    const initialRate = String(inv.exchangeRate || usdToIqdRate || 1500);
    const initialDiscountU = inv.discountUsd ? String(inv.discountUsd) : '';
    const initialDiscountI = inv.discountIqd ? String(Math.round(inv.discountIqd)) : '';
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
            const matchedOrder =
              (it.sourceOrderId
                ? orders.find((o) => o.orderId.toLowerCase() === it.sourceOrderId!.toLowerCase())
                : null) ||
              candidateOrders.find(
                (o) =>
                  (o.productName || '').trim().toLowerCase() === (it.productName || '').trim().toLowerCase() &&
                  (o.quantity || 1) === (it.quantity ?? 1)
              ) ||
              null;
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

            return {
              id: `row-${Math.random().toString(36).slice(2, 9)}`,
              sourceOrderId: it.sourceOrderId || matchedOrder?.orderId,
              orderMeta: metaParts.length > 0 ? metaParts.join(' · ') : undefined,
              productName: it.productName || '',
              quantity: String(it.quantity ?? 1),
              unitPriceUsd: it.unitPriceUsd !== undefined ? String(it.unitPriceUsd) : '',
              unitPriceIqd: it.unitPriceIqd ? String(Math.round(it.unitPriceIqd)) : '',
              sourceCurrency: 'USD' as const,
            };
          })
        : [makeEmptyRow()];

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

    const hasNoDataYet =
      rows.length === 1 && !rows[0].productName.trim() && !rows[0].unitPriceUsd && !rows[0].unitPriceIqd;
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
      const nextRows = filtered.length > 0 ? filtered : [makeEmptyRow()];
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
    setRows(allRows.length > 0 ? allRows : [makeEmptyRow()]);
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
    const nextRows = remaining.length > 0 ? remaining : [makeEmptyRow()];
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

  const handleDiscountUsdChange = (raw: string) => {
    const clean = sanitizeDecimal(raw);
    if (clean === null) return;
    setDiscountUsd(clean);
    setDiscountIqd(clean === '' ? '' : String(Math.round(Number(clean) * effectiveRate)));
  };

  const handleAdvanceUsdChange = (raw: string) => {
    const clean = sanitizeDecimal(raw);
    if (clean === null) return;
    setAdvanceUsd(clean);
    setAdvanceIqd(clean === '' ? '' : String(Math.round(Number(clean) * effectiveRate)));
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
    }

    setSaving(true);
    try {
      const payload = computedDraftInvoice;
      if (editingInvoiceId) {
        const updated = await invoiceApi.updateInvoice(editingInvoiceId, payload);
        setInvoices((prev) =>
          prev.map((inv) => (inv._id === updated._id || inv._id === editingInvoiceId ? updated : inv))
        );
        setBannerSuccess(`Invoice #${updated.invoiceId} updated successfully.`);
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

  // Export directly from preview modal
  const handlePreviewDownloadPdf = async () => {
    if (!previewInvoice || !previewSheetRef.current) return;
    const key = `pdf-preview-${previewInvoice.invoiceId}`;
    setExportingKey(key);
    try {
      const safeCustomer = (previewInvoice.customerName || 'customer').replace(/[^\w\u0600-\u06FF-]+/g, '_').slice(0, 32);
      await downloadInvoicePdf(previewSheetRef.current, `Invoice_${previewInvoice.invoiceId}_${safeCustomer}.pdf`);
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

  // Send the actual PDF invoice via WhatsApp to the customer's WhatsApp number
  const handleSendInvoiceViaWhatsApp = async (inv: AdminInvoice, fromPreviewModal = false) => {
    setActionError(null);

    const matchedCust = customers.find(
      (c) =>
        (inv.customerId &&
          ((c.customerId || '').toLowerCase() === inv.customerId.toLowerCase() || c._id === inv.customerId)) ||
        (inv.customerName && (c.name || '').trim().toLowerCase() === inv.customerName.trim().toLowerCase())
    );
    const rawPhone = (inv.customerPhone || matchedCust?.phone || matchedCust?.secondaryPhone || '').trim();
    const waDigits = normalizeCustomerWhatsAppNumber(rawPhone);

    if (!waDigits) {
      setActionError(
        `No valid phone number found for ${inv.customerName || 'this customer'} (Invoice #${inv.invoiceId}). Please edit the customer profile to add a WhatsApp phone number.`
      );
      return;
    }

    const rowKey = inv._id || inv.invoiceId;
    const key = `wa-${rowKey}`;
    setExportingKey(key);

    // Check if device supports native PDF file sharing (mobile iOS / Android WhatsApp direct file attach)
    const supportsNativeFileShare =
      typeof navigator !== 'undefined' &&
      typeof navigator.share === 'function' &&
      typeof navigator.canShare === 'function';

    // On desktop browsers, open the tab synchronously during the click gesture so popup blockers never block WhatsApp
    let waTab: Window | null = null;
    if (!supportsNativeFileShare) {
      waTab = window.open('about:blank', '_blank');
      if (waTab) {
        waTab.document.write(
          '<!DOCTYPE html><html><body style="font-family:system-ui,sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;color:#334155;">Preparing PDF invoice for WhatsApp...</body></html>'
        );
      }
    }

    try {
      const safeCustomer = (inv.customerName || 'customer')
        .replace(/[^\w\u0600-\u06FF-]+/g, '_')
        .slice(0, 32);
      const filename = `Invoice_${inv.invoiceId}_${safeCustomer}.pdf`;

      let sourceEl: HTMLElement | null = null;
      if (fromPreviewModal && previewSheetRef.current) {
        sourceEl = previewSheetRef.current;
      } else {
        setDirectExportInvoice(inv);
        await new Promise((resolve) => setTimeout(resolve, 140));
        sourceEl = directExportRef.current;
      }

      if (!sourceEl) {
        if (waTab) waTab.close();
        throw new Error('Could not render invoice PDF.');
      }

      const { blob, filename: safeFile, base64 } = await generateInvoicePdfBlob(sourceEl, filename);
      const pdfFile = new File([blob], safeFile, { type: 'application/pdf' });

      // Upload PDF to backend (gives public shareable PDF URL & sends directly via WhatsApp Cloud API if configured)
      let publicPdfUrl: string | undefined;
      let sentViaCloudApi = false;
      try {
        const uploaded = await invoiceApi.uploadInvoicePdf(rowKey, {
          pdfBase64: base64,
          filename: safeFile,
          customerPhone: waDigits,
        });
        sentViaCloudApi = Boolean(uploaded.sentViaCloudApi);
        const apiOrigin =
          (import.meta.env.VITE_API_URL ? new URL(import.meta.env.VITE_API_URL, window.location.origin).origin : window.location.origin);
        if (uploaded.pdfPath && isPublicHostedOrigin(apiOrigin)) {
          publicPdfUrl = `${apiOrigin}${uploaded.pdfPath}`;
        }
      } catch {
        // Non-blocking: local download + WhatsApp handoff still proceeds smoothly
      }

      // 1. If server sent the PDF document directly via Meta WhatsApp Cloud API, we are done!
      if (sentViaCloudApi) {
        if (waTab) waTab.close();
        setBannerSuccess(`PDF invoice (${safeFile}) was sent directly to ${inv.customerName} (${rawPhone}) on WhatsApp!`);
        setTimeout(() => setBannerSuccess(null), 6000);
        return;
      }

      // 2. On mobile devices that support native file sharing, hand the actual PDF File directly to WhatsApp!
      if (supportsNativeFileShare && navigator.canShare({ files: [pdfFile] })) {
        try {
          await navigator.share({
            files: [pdfFile],
            title: `Invoice #${inv.invoiceId}`,
            text: `OrderCenter — پسوڵەی کڕین #${inv.invoiceId}`,
          });
          setBannerSuccess(`Shared ${safeFile} directly via mobile share sheet.`);
          setTimeout(() => setBannerSuccess(null), 5000);
          return;
        } catch (shareErr: any) {
          if (shareErr?.name === 'AbortError') return;
        }
      }

      // 3. Desktop browser: download the exact PDF file immediately AND open that customer's WhatsApp chat
      // (with direct PDF link when deployed publicly, or clean ready-to-attach chat on localhost — never a text-only list)
      triggerBlobDownload(blob, safeFile);

      const caption = buildInvoicePdfWhatsAppCaption(inv, publicPdfUrl);
      const waUrl = caption
        ? `https://wa.me/${waDigits}?text=${encodeURIComponent(caption)}`
        : `https://wa.me/${waDigits}`;

      if (waTab && !waTab.closed) {
        waTab.location.href = waUrl;
      } else {
        window.open(waUrl, '_blank', 'noopener,noreferrer');
      }

      setBannerSuccess(
        publicPdfUrl
          ? `PDF (${safeFile}) downloaded & WhatsApp opened for ${inv.customerName} (${rawPhone}) with direct PDF link — press Send or attach the downloaded PDF!`
          : `PDF (${safeFile}) downloaded & WhatsApp opened for ${inv.customerName} (${rawPhone}) — drag/attach the downloaded PDF in WhatsApp to send it!`
      );
      setTimeout(() => setBannerSuccess(null), 8000);
    } catch (err: any) {
      if (waTab && !waTab.closed) waTab.close();
      setActionError(err?.message || 'Could not prepare the PDF invoice for WhatsApp.');
    } finally {
      setExportingKey(null);
      if (!fromPreviewModal) {
        setDirectExportInvoice(null);
      }
    }
  };

  // Direct 1-click Print or Download PDF from any table row
  const handleDirectRowExport = async (inv: AdminInvoice, mode: 'print' | 'pdf') => {
    const key = `${mode}-${inv._id || inv.invoiceId}`;
    setExportingKey(key);
    setDirectExportInvoice(inv);
    // Allow React to mount the off-screen InvoiceDocument
    await new Promise((resolve) => setTimeout(resolve, 120));
    try {
      if (directExportRef.current) {
        if (mode === 'pdf') {
          const safeCustomer = (inv.customerName || 'customer').replace(/[^\w\u0600-\u06FF-]+/g, '_').slice(0, 32);
          await downloadInvoicePdf(directExportRef.current, `Invoice_${inv.invoiceId}_${safeCustomer}.pdf`);
        } else {
          await printInvoiceElement(directExportRef.current, `Invoice #${inv.invoiceId}`);
        }
      }
    } catch (err: any) {
      setActionError(err?.message || `Could not ${mode === 'pdf' ? 'download PDF' : 'print invoice'}.`);
    } finally {
      setExportingKey(null);
      setDirectExportInvoice(null);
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
          <div role="alert" className="p-3.5 bg-red-50 border border-red-300 text-red-800 text-xs font-bold rounded-lg flex items-center justify-between gap-2 shadow-sm">
            <span className="flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-red-600" />
              {actionError}
            </span>
            <button type="button" onClick={() => setActionError(null)} className="underline text-[11px]">
              Dismiss
            </button>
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

              <button
                type="button"
                data-testid="create-invoice-btn"
                onClick={openCreateForm}
                className="px-4 py-2.5 bg-[#711612] hover:bg-[#57100d] text-white text-xs font-bold uppercase tracking-wider rounded-md shadow flex items-center gap-2 border border-[#D4AF37]/30 transition self-start sm:self-auto"
              >
                <Plus className="w-4 h-4" />
                <span>Create New Invoice</span>
              </button>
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
                            </td>
                            <td className="py-3.5 px-4 text-right whitespace-nowrap">
                              <div className="flex items-center justify-end gap-1.5">
                                <button
                                  type="button"
                                  disabled={exportingKey === `wa-${rowKey}`}
                                  onClick={() => handleSendInvoiceViaWhatsApp(inv)}
                                  className="w-9 h-9 flex items-center justify-center rounded bg-[#25D366]/15 hover:bg-[#25D366] text-[#128C7E] hover:text-white border border-[#25D366]/40 transition disabled:opacity-50"
                                  title={
                                    inv.customerPhone
                                      ? `Send Invoice via WhatsApp (${inv.customerPhone})`
                                      : 'Send Invoice via WhatsApp'
                                  }
                                  aria-label="Send Invoice via WhatsApp"
                                  data-testid={`invoice-whatsapp-btn-${inv.invoiceId}`}
                                >
                                  {exportingKey === `wa-${rowKey}` ? (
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
            onBack={() => {
              setViewMode('list');
              setActiveSubPageInvoiceKey(null);
            }}
            onOpenPayments={(inv) => openPaymentsPage(inv)}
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
                    onClick={() => setRows((prev) => [...prev, makeEmptyRow()])}
                    className="px-3.5 py-1.5 bg-[#711612] hover:bg-[#57100d] text-white text-xs font-bold rounded-md shadow-sm flex items-center gap-1.5 transition"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add Product Row</span>
                  </button>
                </div>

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
                      {rows.map((row, idx) => {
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
              </div>

              {/* 3. FINANCIAL SUMMARY & NOTES */}
              <div className="p-6 grid grid-cols-1 lg:grid-cols-2 gap-6">
                {/* Notes */}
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

                {/* Financial Summary Inputs + Auto Totals */}
                <div className="bg-slate-50 border border-slate-200 rounded-lg p-4 space-y-3">
                  <div className="text-xs font-extrabold text-[#711612] uppercase tracking-wider border-b border-slate-200 pb-2">
                    Financial Summary
                  </div>

                  {/* Subtotal */}
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-600">Total (کۆی گشتی):</span>
                    <span className="font-mono font-bold text-slate-900">
                      ${computedDraftInvoice.subtotalUsd.toFixed(2)}
                    </span>
                  </div>

                  {/* Discount ($) */}
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">
                      Discount ($) — داشکاندن
                    </label>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={discountUsd}
                      onChange={(e) => handleDiscountUsdChange(e.target.value)}
                      placeholder="0.00"
                      className="w-full text-xs border border-slate-300 rounded py-1.5 px-2.5 font-mono bg-white focus:border-[#711612]"
                    />
                  </div>

                  {/* Advance Payment ($) */}
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">
                      Advance Payment ($) — بری پێشەکی
                    </label>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={advanceUsd}
                      onChange={(e) => handleAdvanceUsdChange(e.target.value)}
                      placeholder="0.00"
                      className="w-full text-xs border border-slate-300 rounded py-1.5 px-2.5 font-mono bg-white focus:border-[#711612]"
                    />
                  </div>

                  {/* Remaining Balance */}
                  <div className="pt-2 border-t border-slate-300 flex items-center justify-between">
                    <span className="text-xs font-extrabold text-slate-800">
                      Remaining Balance (بری ماوە):
                    </span>
                    <span className="text-sm font-mono font-extrabold text-[#711612]">
                      ${computedDraftInvoice.remainingBalanceUsd.toFixed(2)}
                    </span>
                  </div>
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
                <div className="text-sm font-bold">A4 Invoice Preview</div>
                <div className="text-[11px] text-slate-400">
                  {previewInvoice.customerName || 'Draft Invoice'} · {previewInvoice.invoiceDate}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                disabled={!!exportingKey}
                onClick={() => handleSendInvoiceViaWhatsApp(previewInvoice, true)}
                className="px-4 py-2 rounded-md bg-[#25D366] hover:bg-[#1ebe5d] text-white text-xs font-bold flex items-center gap-1.5 shadow transition disabled:opacity-50"
              >
                {exportingKey?.startsWith('wa-') ? (
                  <RefreshCw className="w-4 h-4 animate-spin" />
                ) : (
                  <WhatsAppIcon className="w-4 h-4" />
                )}
                <span>Send via WhatsApp</span>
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
