import React, { useState, useEffect, useRef, useMemo } from 'react';
import { Link } from 'react-router-dom';
import {
  FileText, Plus, Trash2, Search, Eye, Edit, Printer, Download, Save, X, RefreshCw, Calculator, CheckCircle2, AlertCircle, UserCheck, ArrowLeft, Package, ExternalLink
} from 'lucide-react';
import { AdminLayout } from '../components/AdminLayout';
import { ConfirmModal } from '../components/ConfirmModal';
import {
  InvoiceDocument,
  InvoiceBusinessInfo,
  DEFAULT_INVOICE_BUSINESS_INFO,
} from '../components/InvoiceDocument';
import { downloadInvoicePdf, printInvoiceElement } from '../utils/invoiceExport';
import { invoiceApi, customerApi, orderApi, websiteContentApi } from '../api';
import { AdminInvoice, AdminOrder, Customer, InvoiceItem } from '../types';
import { useSettings } from '../context/SettingsContext';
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
  const qty = ord.quantity && ord.quantity > 0 ? ord.quantity : 1;
  const rate = ord.sellingExchangeRate || ord.exchangeRate || fallbackRate || 1500;
  const rawUnitUsd = ord.sellingPriceUsd ?? ord.productPrice ?? 0;
  const unitUsd = rawUnitUsd > 0 ? round2(rawUnitUsd) : (ord.totalPrice > 0 ? round2(ord.totalPrice / qty) : 0);
  const unitIqd =
    ord.sellingPriceIqd !== undefined && ord.sellingPriceIqd > 0
      ? Math.round(ord.sellingPriceIqd)
      : Math.round(unitUsd * rate);

  const metaParts = [
    ord.orderId,
    ord.shippingMethod,
    ord.originCountry && ord.destinationCountry ? `${ord.originCountry} → ${ord.destinationCountry}` : '',
    ord.status,
  ].filter(Boolean);

  const rows: EditableProductRow[] = [
    {
      id: `row-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
      sourceOrderId: ord.orderId,
      rowKind: 'product',
      orderMeta: metaParts.join(' · '),
      productName: ord.productName || '',
      quantity: String(qty),
      unitPriceUsd: unitUsd > 0 ? String(unitUsd) : '',
      unitPriceIqd: unitIqd > 0 ? String(unitIqd) : '',
      sourceCurrency: ord.sellingSourceCurrency === 'IQD' ? 'IQD' : 'USD',
    },
  ];

  // Include shipping fee row automatically when the order has a shipping fee
  const totalShipUsd = round2(ord.shippingFee || 0);
  const sellUnitShipUsd = round2(ord.sellShippingFeeUsd || 0);
  const weightKg = ord.shippingWeightKg && ord.shippingWeightKg > 0 ? ord.shippingWeightKg : 0;
  const shipRate = ord.sellShippingExchangeRate || ord.shippingExchangeRate || rate;

  if (totalShipUsd > 0 || sellUnitShipUsd > 0) {
    const useWeight = weightKg > 0 && sellUnitShipUsd > 0;
    const shipQty = useWeight ? weightKg : 1;
    const shipUnitUsd = useWeight ? sellUnitShipUsd : (totalShipUsd > 0 ? totalShipUsd : sellUnitShipUsd);
    const shipUnitIqd = useWeight
      ? (ord.sellShippingFeeIqd && ord.sellShippingFeeIqd > 0
          ? Math.round(ord.sellShippingFeeIqd)
          : Math.round(shipUnitUsd * shipRate))
      : (ord.shippingFeeIqd && ord.shippingFeeIqd > 0
          ? Math.round(ord.shippingFeeIqd)
          : Math.round(shipUnitUsd * shipRate));

    rows.push({
      id: `row-ship-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
      sourceOrderId: ord.orderId,
      rowKind: 'shipping',
      orderMeta: `Shipping for ${ord.orderId}${ord.shippingMethod ? ` (${ord.shippingMethod})` : ''}`,
      productName: useWeight
        ? `Shipping — ${ord.productName} (${weightKg} kg)`
        : `Shipping — ${ord.productName}`,
      quantity: String(shipQty),
      unitPriceUsd: shipUnitUsd > 0 ? String(shipUnitUsd) : '',
      unitPriceIqd: shipUnitIqd > 0 ? String(shipUnitIqd) : '',
      sourceCurrency: ord.sellShippingSourceCurrency === 'IQD' ? 'IQD' : 'USD',
    });
  }

  return rows;
};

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

export const AdminInvoices: React.FC = () => {
  const { usdToIqdRate } = useSettings();

  const [invoices, setInvoices] = useState<AdminInvoice[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [orders, setOrders] = useState<AdminOrder[]>([]);
  const [businessInfo, setBusinessInfo] = useState<InvoiceBusinessInfo>(DEFAULT_INVOICE_BUSINESS_INFO);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');

  // View state: 'list' or 'form' (Create / Edit)
  const [viewMode, setViewMode] = useState<'list' | 'form'>('list');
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
  const [discountSource, setDiscountSource] = useState<'USD' | 'IQD'>('USD');
  const [advanceUsd, setAdvanceUsd] = useState('');
  const [advanceIqd, setAdvanceIqd] = useState('');
  const [advanceSource, setAdvanceSource] = useState<'USD' | 'IQD'>('USD');
  const [notes, setNotes] = useState('');

  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [bannerSuccess, setBannerSuccess] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  // Preview modal & delete modal
  const [previewInvoice, setPreviewInvoice] = useState<AdminInvoice | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<AdminInvoice | null>(null);
  const [deleting, setDeleting] = useState(false);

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
    setDiscountSource('USD');
    setAdvanceUsd('');
    setAdvanceIqd('');
    setAdvanceSource('USD');
    setNotes('');
    setFormError(null);
  };

  const openCreateForm = () => {
    resetForm();
    setViewMode('form');
    orderApi.getOrders().then(setOrders).catch(() => {});
  };

  const openEditForm = (inv: AdminInvoice) => {
    setEditingInvoiceId(inv._id || inv.invoiceId);
    setEditingOriginalInvoiceId(inv.invoiceId || null);
    setSelectedCustomerId(inv.customerId || '');
    setSelectedOrderId('');
    setCustomerName(inv.customerName || '');
    setInvoiceDate(inv.invoiceDate || getTodayIso());
    setCustomerPhone(inv.customerPhone || '');
    setCustomerAddress(inv.customerAddress || '');
    setExchangeRateInput(String(inv.exchangeRate || usdToIqdRate || 1500));
    setRows(
      inv.items && inv.items.length > 0
        ? inv.items.map((it) => ({
            id: `row-${Math.random().toString(36).slice(2, 9)}`,
            productName: it.productName || '',
            quantity: String(it.quantity ?? 1),
            unitPriceUsd: it.unitPriceUsd ? String(it.unitPriceUsd) : '',
            unitPriceIqd: it.unitPriceIqd ? String(Math.round(it.unitPriceIqd)) : '',
            sourceCurrency: 'USD',
          }))
        : [makeEmptyRow()]
    );
    setDiscountUsd(inv.discountUsd ? String(inv.discountUsd) : '');
    setDiscountIqd(inv.discountIqd ? String(Math.round(inv.discountIqd)) : '');
    setDiscountSource('USD');
    setAdvanceUsd(inv.advancePaymentUsd ? String(inv.advancePaymentUsd) : '');
    setAdvanceIqd(inv.advancePaymentIqd ? String(Math.round(inv.advancePaymentIqd)) : '');
    setAdvanceSource('USD');
    setNotes(inv.notes || '');
    setFormError(null);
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
      setDiscountSource('USD');
      setDiscountUsd(totalDiscUsd > 0 ? String(totalDiscUsd) : '');
      setDiscountIqd(totalDiscIqd > 0 ? String(totalDiscIqd) : '');
    }
  };

  const appendOrderToInvoice = (ord: AdminOrder) => {
    const alreadyInRows = rows.some((r) => r.sourceOrderId === ord.orderId);
    if (alreadyInRows) return;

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

    // Append order's customer note into invoice notes if present and not already included
    const ordNote = (ord.customerNote || '').trim();
    if (ordNote) {
      setNotes((prev) => {
        if (prev.includes(ordNote)) return prev;
        return prev.trim() ? `${prev.trim()}\n${ord.orderId}: ${ordNote}` : `${ord.orderId}: ${ordNote}`;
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
    const alreadyInRows = rows.some((r) => r.sourceOrderId === ord.orderId);
    if (alreadyInRows) {
      const filtered = rows.filter((r) => r.sourceOrderId !== ord.orderId);
      const nextRows = filtered.length > 0 ? filtered : [makeEmptyRow()];
      setRows(nextRows);
      if (nextRows.every((r) => !r.sourceOrderId)) {
        setDiscountUsd('');
        setDiscountIqd('');
      } else {
        syncDiscountsFromOrderRows(nextRows, effectiveRate);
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

    const combinedNotes = customerOrders
      .filter((o) => (o.customerNote || '').trim())
      .map((o) => `${o.orderId}: ${(o.customerNote || '').trim()}`)
      .join('\n');
    if (combinedNotes) {
      setNotes(combinedNotes);
    }
  };

  // Update invoice exchange rate and recalculate secondary currencies cleanly (no loops)
  const handleExchangeRateChange = (raw: string) => {
    const clean = sanitizeDecimal(raw);
    if (clean === null) return;
    setExchangeRateInput(clean);
    const newRate = Number(clean);
    if (!Number.isFinite(newRate) || newRate < 1) return;

    setRows((prev) =>
      prev.map((r) => {
        if (r.sourceCurrency === 'USD' && r.unitPriceUsd.trim() !== '') {
          return { ...r, unitPriceIqd: String(Math.round(parsePos(r.unitPriceUsd) * newRate)) };
        }
        if (r.sourceCurrency === 'IQD' && r.unitPriceIqd.trim() !== '') {
          return { ...r, unitPriceUsd: String(round2(parsePos(r.unitPriceIqd) / newRate)) };
        }
        return r;
      })
    );
    if (discountSource === 'USD' && discountUsd.trim() !== '') {
      setDiscountIqd(String(Math.round(parsePos(discountUsd) * newRate)));
    } else if (discountSource === 'IQD' && discountIqd.trim() !== '') {
      setDiscountUsd(String(round2(parsePos(discountIqd) / newRate)));
    }
    if (advanceSource === 'USD' && advanceUsd.trim() !== '') {
      setAdvanceIqd(String(Math.round(parsePos(advanceUsd) * newRate)));
    } else if (advanceSource === 'IQD' && advanceIqd.trim() !== '') {
      setAdvanceUsd(String(round2(parsePos(advanceIqd) / newRate)));
    }
  };

  // Product row handlers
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

  const handleRowIqdChange = (rowId: string, raw: string) => {
    const clean = sanitizeDecimal(raw);
    if (clean === null) return;
    setRows((prev) =>
      prev.map((r) => {
        if (r.id !== rowId) return r;
        if (clean === '') return { ...r, unitPriceUsd: '', unitPriceIqd: '', sourceCurrency: 'IQD' };
        return {
          ...r,
          unitPriceIqd: clean,
          unitPriceUsd: String(round2(Number(clean) / effectiveRate)),
          sourceCurrency: 'IQD',
        };
      })
    );
  };

  const handleDiscountUsdChange = (raw: string) => {
    const clean = sanitizeDecimal(raw);
    if (clean === null) return;
    setDiscountSource('USD');
    setDiscountUsd(clean);
    setDiscountIqd(clean === '' ? '' : String(Math.round(Number(clean) * effectiveRate)));
  };

  const handleDiscountIqdChange = (raw: string) => {
    const clean = sanitizeDecimal(raw);
    if (clean === null) return;
    setDiscountSource('IQD');
    setDiscountIqd(clean);
    setDiscountUsd(clean === '' ? '' : String(round2(Number(clean) / effectiveRate)));
  };

  const handleAdvanceUsdChange = (raw: string) => {
    const clean = sanitizeDecimal(raw);
    if (clean === null) return;
    setAdvanceSource('USD');
    setAdvanceUsd(clean);
    setAdvanceIqd(clean === '' ? '' : String(Math.round(Number(clean) * effectiveRate)));
  };

  const handleAdvanceIqdChange = (raw: string) => {
    const clean = sanitizeDecimal(raw);
    if (clean === null) return;
    setAdvanceSource('IQD');
    setAdvanceIqd(clean);
    setAdvanceUsd(clean === '' ? '' : String(round2(Number(clean) / effectiveRate)));
  };

  const handleSaveInvoice = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!customerName.trim()) {
      setFormError('Please enter the customer name.');
      return;
    }
    if (rows.length === 0) {
      setFormError('Please add at least one product row.');
      return;
    }
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      if (!r.productName.trim()) {
        setFormError(`Product #${i + 1}: Please enter a product name.`);
        return;
      }
      if (parsePos(r.quantity) <= 0) {
        setFormError(`Product #${i + 1}: Quantity must be greater than 0.`);
        return;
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
      setViewMode('list');
      resetForm();
      setTimeout(() => setBannerSuccess(null), 4000);
    } catch (err: any) {
      setFormError(err?.message || 'Could not save invoice.');
    } finally {
      setSaving(false);
    }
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
                              <div className="text-[11px] text-slate-500 font-mono">
                                {Math.round(inv.subtotalIqd || 0).toLocaleString()} IQD
                              </div>
                            </td>
                            <td className="py-3.5 px-4 whitespace-nowrap">
                              {isPaid ? (
                                <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-bold bg-emerald-100 text-emerald-800 border border-emerald-200">
                                  Paid ($0.00)
                                </span>
                              ) : (
                                <div>
                                  <div className="font-extrabold text-[#711612] font-mono text-xs">
                                    ${(inv.remainingBalanceUsd || 0).toFixed(2)}
                                  </div>
                                  <div className="text-[11px] text-slate-500 font-mono">
                                    {Math.round(inv.remainingBalanceIqd || 0).toLocaleString()} IQD
                                  </div>
                                </div>
                              )}
                            </td>
                            <td className="py-3.5 px-4 text-right whitespace-nowrap">
                              <div className="flex items-center justify-end gap-1.5">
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
                  onClick={() => {
                    setViewMode('list');
                    resetForm();
                  }}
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
                  <div className="flex items-center gap-1.5 text-xs">
                    <Calculator className="w-3.5 h-3.5 text-[#711612]" />
                    <label htmlFor="inv-rate" className="text-[11px] font-semibold text-slate-600">
                      Exchange Rate: 1 USD =
                    </label>
                    <input
                      id="inv-rate"
                      type="text"
                      inputMode="decimal"
                      value={exchangeRateInput}
                      onChange={(e) => handleExchangeRateChange(e.target.value)}
                      className="w-24 text-xs font-mono font-bold text-slate-800 bg-white border border-slate-300 rounded-md py-1 px-2 focus:border-[#711612]"
                    />
                    <span className="text-[11px] font-bold text-slate-500">IQD</span>
                  </div>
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
                                const unitUsd = ord.sellingPriceUsd ?? ord.productPrice ?? 0;
                                const shipUsd = ord.shippingFee || 0;
                                const isAdded = rows.some((r) => r.sourceOrderId === ord.orderId);
                                return (
                                  <option key={ord.orderId} value={ord.orderId} disabled={isAdded}>
                                    {isAdded ? '✓ [Added] ' : '+ '}
                                    {ord.orderId} — {ord.productName} (Qty: {ord.quantity || 1} · ${unitUsd.toFixed(2)}
                                    {shipUsd > 0 ? ` + Ship $${shipUsd.toFixed(2)}` : ''} · {ord.status})
                                  </option>
                                );
                              })}
                            </select>

                            {customerOrders.length > 1 && (
                              <div className="flex flex-wrap gap-1.5 pt-0.5">
                                {customerOrders.map((ord) => {
                                  const isAdded = rows.some((r) => r.sourceOrderId === ord.orderId);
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
                  <table className="w-full text-left border-collapse min-w-[780px]">
                    <thead>
                      <tr className="bg-slate-100 border-b border-slate-200 text-[11px] font-bold text-slate-600 uppercase">
                        <th className="py-2.5 px-3 w-[28%]">Product Name *</th>
                        <th className="py-2.5 px-2 w-[10%]">Qty *</th>
                        <th className="py-2.5 px-2 w-[15%]">Unit Price ($)</th>
                        <th className="py-2.5 px-2 w-[17%]">Unit Price (IQD)</th>
                        <th className="py-2.5 px-2 w-[13%]">Total ($)</th>
                        <th className="py-2.5 px-2 w-[13%]">Total (IQD)</th>
                        <th className="py-2.5 px-2 w-[4%]"></th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 text-xs">
                      {rows.map((row, idx) => {
                        const qty = parsePos(row.quantity);
                        const rowTotalUsd = round2(qty * parsePos(row.unitPriceUsd));
                        const rowTotalIqd = Math.round(qty * parsePos(row.unitPriceIqd));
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
                            <td className="p-2">
                              <input
                                type="text"
                                inputMode="decimal"
                                value={row.unitPriceIqd}
                                onChange={(e) => handleRowIqdChange(row.id, e.target.value)}
                                placeholder="0"
                                className="w-full text-xs border border-slate-300 rounded py-1.5 px-2 font-mono focus:border-[#711612] bg-white"
                              />
                            </td>
                            <td className="p-2 font-mono font-bold text-slate-800 whitespace-nowrap">
                              ${rowTotalUsd.toFixed(2)}
                            </td>
                            <td className="p-2 font-mono font-bold text-slate-700 whitespace-nowrap">
                              {rowTotalIqd.toLocaleString()}
                            </td>
                            <td className="p-2 text-center">
                              {rows.length > 1 && (
                                <button
                                  type="button"
                                  onClick={() => setRows((prev) => prev.filter((r) => r.id !== row.id))}
                                  className="p-1.5 rounded text-red-500 hover:bg-red-50 transition"
                                  title="Remove row"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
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
                      ${computedDraftInvoice.subtotalUsd.toFixed(2)} ({computedDraftInvoice.subtotalIqd.toLocaleString()} IQD)
                    </span>
                  </div>

                  {/* Discount */}
                  <div className="grid grid-cols-2 gap-2.5">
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
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">
                        Discount (IQD)
                      </label>
                      <input
                        type="text"
                        inputMode="decimal"
                        value={discountIqd}
                        onChange={(e) => handleDiscountIqdChange(e.target.value)}
                        placeholder="0"
                        className="w-full text-xs border border-slate-300 rounded py-1.5 px-2.5 font-mono bg-white focus:border-[#711612]"
                      />
                    </div>
                  </div>

                  {/* Advance Payment */}
                  <div className="grid grid-cols-2 gap-2.5">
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
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">
                        Advance Payment (IQD)
                      </label>
                      <input
                        type="text"
                        inputMode="decimal"
                        value={advanceIqd}
                        onChange={(e) => handleAdvanceIqdChange(e.target.value)}
                        placeholder="0"
                        className="w-full text-xs border border-slate-300 rounded py-1.5 px-2.5 font-mono bg-white focus:border-[#711612]"
                      />
                    </div>
                  </div>

                  {/* Remaining Balance */}
                  <div className="pt-2 border-t border-slate-300 flex items-center justify-between">
                    <span className="text-xs font-extrabold text-slate-800">
                      Remaining Balance (بری ماوە):
                    </span>
                    <span className="text-sm font-mono font-extrabold text-[#711612]">
                      ${computedDraftInvoice.remainingBalanceUsd.toFixed(2)} ({computedDraftInvoice.remainingBalanceIqd.toLocaleString()} IQD)
                    </span>
                  </div>
                </div>
              </div>

              {/* Action Bar */}
              <div className="p-5 bg-slate-50 flex flex-wrap items-center justify-end gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setViewMode('list');
                    resetForm();
                  }}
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
            <div className="shadow-2xl border border-slate-300 bg-white">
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
