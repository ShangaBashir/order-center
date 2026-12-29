import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  CreditCard,
  Edit3,
  ExternalLink,
  Eye,
  FilePlus2,
  FileText,
  Mail,
  MapPin,
  Package,
  Phone,
  PlusCircle,
  RefreshCw,
  Search,
  ShoppingBag,
  Truck,
  User,
  Wallet,
  X,
} from 'lucide-react';
import { AdminLayout } from '../components/AdminLayout';
import { WhatsAppConnectModal, WhatsAppIcon } from '../components/WhatsAppConnectModal';
import {
  InvoiceRowActionButtons,
  InvoiceQuickAction,
  InvoiceActionPermissions,
} from '../components/InvoiceRowActionButtons';
import {
  EmbeddedInvoiceActionsHost,
  EmbeddedInvoiceActionRequest,
} from './AdminInvoices';
import { customerApi } from '../api';
import { useAuth } from '../context/AuthContext';
import { useFeature } from '../context/FeatureFlagsContext';
import { formatDateTime, formatPhoneNumber } from '../utils/formatters';
import type { AdminInvoice, AdminOrder, Customer } from '../types';

type ProfileTab = 'overview' | 'invoices' | 'orders' | 'payments';
type InvoiceFilter = 'all' | 'paid' | 'partial' | 'unpaid' | 'outstanding';

const r2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;
const fmtUsd = (n: number) => `$${(Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const fmtIqd = (n: number) => `${Math.round(Number(n) || 0).toLocaleString('en-US')} IQD`;

const invoiceStatusBadge = (st: string) => {
  if (st === 'paid') return 'bg-emerald-100 text-emerald-800 border-emerald-300';
  if (st === 'partial') return 'bg-amber-100 text-amber-800 border-amber-300';
  return 'bg-red-50 text-red-700 border-red-200';
};

const orderStatusBadge = (st: string) => {
  if (st === 'Done' || st === 'Arrived') return 'bg-emerald-100 text-emerald-800 border-emerald-300';
  if (st === 'Dispatched from Warehouse' || st === 'Received in Warehouse') return 'bg-blue-100 text-blue-800 border-blue-300';
  return 'bg-amber-100 text-amber-800 border-amber-300';
};

export const AdminCustomerProfilePage: React.FC = () => {
  const { customerId } = useParams<{ customerId: string }>();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { user } = useAuth();
  const waOn = useFeature('whatsappMessaging');
  const refundsOn = useFeature('invoiceRefunds');
  const isSuperAdmin = (user?.role || '').toLowerCase() === 'admin';
  const staffPerms: Record<string, boolean> = ((user as any)?.permissions || {}) as Record<string, boolean>;
  const invoiceActionPerms: InvoiceActionPermissions = useMemo(
    () => ({
      refund: isSuperAdmin || Boolean(staffPerms['payments.refund']),
      whatsapp: isSuperAdmin || Boolean(staffPerms['invoices.export']),
      payments: isSuperAdmin || Boolean(staffPerms['payments.view'] || staffPerms['payments.record']),
      report: isSuperAdmin || Boolean(staffPerms['invoices.view']),
      view: isSuperAdmin || Boolean(staffPerms['invoices.view']),
      edit: isSuperAdmin || Boolean(staffPerms['invoices.edit']),
      print: isSuperAdmin || Boolean(staffPerms['invoices.export']),
      pdf: isSuperAdmin || Boolean(staffPerms['invoices.export']),
      delete: isSuperAdmin || Boolean(staffPerms['invoices.delete']),
    }),
    [isSuperAdmin, staffPerms]
  );

  // Embedded direct Quick Actions host (reuses exact AdminInvoices modals, handlers & pipelines)
  const [embeddedAction, setEmbeddedAction] = useState<EmbeddedInvoiceActionRequest | null>(null);
  const embeddedNonceRef = useRef(0);
  const [invoiceBusy, setInvoiceBusy] = useState<{
    sendingWhatsAppIds: Record<string, boolean>;
    exportingKey: string | null;
  }>({ sendingWhatsAppIds: {}, exportingKey: null });

  const handleInvoiceQuickAction = useCallback((action: InvoiceQuickAction, invoice: AdminInvoice) => {
    embeddedNonceRef.current += 1;
    setEmbeddedAction({ invoice, action, nonce: embeddedNonceRef.current });
  }, []);

  const initialTab = (['overview', 'invoices', 'orders', 'payments'].includes(searchParams.get('tab') || '')
    ? searchParams.get('tab')
    : 'overview') as ProfileTab;

  const [tab, setTab] = useState<ProfileTab>(initialTab);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [customer, setCustomer] = useState<Customer | null>(null);
  const [perms, setPerms] = useState({
    canViewOrders: true,
    canViewInvoices: true,
    canViewPayments: true,
    canRecordPayments: false,
    canCreateOrders: false,
    canCreateInvoices: false,
    canEditCustomers: false,
  });
  const [summary, setSummary] = useState({
    totalOrders: 0,
    totalInvoices: 0,
    totalInvoiceUsd: 0,
    totalInvoiceIqd: 0,
    totalPaidUsd: 0,
    totalPaidIqd: 0,
    outstandingUsd: 0,
    outstandingIqd: 0,
    arrivedOrders: 0,
    inTransitOrders: 0,
  });
  const [orders, setOrders] = useState<AdminOrder[]>([]);
  const [invoices, setInvoices] = useState<any[]>([]);
  const [payments, setPayments] = useState<any[]>([]);

  // Invoices filters & multi-select
  const [invSearch, setInvSearch] = useState('');
  const [invFilter, setInvFilter] = useState<InvoiceFilter>('all');
  const [invDateFrom, setInvDateFrom] = useState('');
  const [invDateTo, setInvDateTo] = useState('');
  const [selectedInvIds, setSelectedInvIds] = useState<Set<string>>(new Set());

  // Orders filters
  const [ordSearch, setOrdSearch] = useState('');
  const [ordStatusFilter, setOrdStatusFilter] = useState('ALL');
  const [ordMethodFilter, setOrdMethodFilter] = useState('ALL');
  const [ordDateFrom, setOrdDateFrom] = useState('');
  const [ordDateTo, setOrdDateTo] = useState('');

  // Bulk payment modal
  const [showBulkModal, setShowBulkModal] = useState(false);
  const [bulkMethod, setBulkMethod] = useState('Cash');
  const [bulkNote, setBulkNote] = useState('');
  const [bulkDate, setBulkDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [bulkAllocations, setBulkAllocations] = useState<Record<string, { usd: string; iqd: string }>>({});
  const [bulkSubmitting, setBulkSubmitting] = useState(false);
  const [bulkError, setBulkError] = useState('');
  const [bulkConfirmStep, setBulkConfirmStep] = useState(false);
  const bulkReqIdRef = useRef('');

  // Edit Customer modal (reuses existing customerApi.updateCustomer)
  const [showEditModal, setShowEditModal] = useState(false);
  const [editForm, setEditForm] = useState({ name: '', phone: '', secondaryPhone: '', email: '', address: '', notes: '' });
  const [savingEdit, setSavingEdit] = useState(false);
  const [editError, setEditError] = useState('');

  // WhatsApp welcome details
  const [sendingWa, setSendingWa] = useState(false);
  const [showWaConnect, setShowWaConnect] = useState(false);

  const loadCenter = useCallback(async (silent = false) => {
    if (!customerId) return;
    if (!silent) setLoading(true);
    try {
      const data = await customerApi.getCustomerProfileCenter(customerId);
      setCustomer(data.customer);
      setPerms(data.permissions);
      setSummary(data.summary);
      setOrders(data.orders || []);
      setInvoices(data.invoices || []);
      setPayments(data.payments || []);
      if (silent) {
        const liveIds = new Set((data.invoices || []).map((inv: any) => String(inv.invoiceId)));
        setSelectedInvIds((prev) => {
          const next = new Set<string>();
          prev.forEach((id) => {
            if (liveIds.has(id)) next.add(id);
          });
          return next.size === prev.size ? prev : next;
        });
      }
      if (!silent) setError('');
    } catch (err: any) {
      if (!silent) setError(err?.message || 'Failed to load customer profile.');
    } finally {
      if (!silent) setLoading(false);
    }
  }, [customerId]);

  useEffect(() => {
    loadCenter(false);
  }, [loadCenter]);

  const switchTab = (next: ProfileTab) => {
    setTab(next);
    const params = new URLSearchParams(searchParams);
    params.set('tab', next);
    setSearchParams(params, { replace: true });
  };

  const showNotice = (msg: string) => {
    setNotice(msg);
    setTimeout(() => setNotice((prev) => (prev === msg ? '' : prev)), 4500);
  };

  // Filtered Invoices (default sorted newest -> oldest from backend)
  const filteredInvoices = useMemo(() => {
    const q = invSearch.trim().toLowerCase();
    return invoices.filter((inv) => {
      if (invFilter === 'paid' && inv.paymentStatus !== 'paid') return false;
      if (invFilter === 'partial' && inv.paymentStatus !== 'partial') return false;
      if (invFilter === 'unpaid' && inv.paymentStatus !== 'unpaid') return false;
      if (invFilter === 'outstanding' && Number(inv.remainingBalanceUsd || 0) <= 0.01 && Number(inv.remainingBalanceIqd || 0) <= 1) {
        return false;
      }
      const dStr = String(inv.invoiceDate || inv.createdAt || '').slice(0, 10);
      if (invDateFrom && dStr < invDateFrom) return false;
      if (invDateTo && dStr > invDateTo) return false;
      if (q) {
        const itemsHay = (inv.items || [])
          .map((it: any) => `${it.sourceOrderId || ''} ${it.productName || ''}`)
          .join(' ');
        const hay = `${inv.invoiceId || ''} ${itemsHay}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [invoices, invSearch, invFilter, invDateFrom, invDateTo]);

  // Selection summary (USD and IQD strictly separate!)
  const selectedInvoices = useMemo(
    () => invoices.filter((inv) => selectedInvIds.has(String(inv.invoiceId))),
    [invoices, selectedInvIds]
  );

  const selectionTotals = useMemo(() => {
    return selectedInvoices.reduce(
      (acc, inv) => ({
        count: acc.count + 1,
        totalUsd: r2(acc.totalUsd + (Number(inv.netTotalUsd) || 0)),
        totalIqd: Math.round(acc.totalIqd + (Number(inv.netTotalIqd) || 0)),
        paidUsd: r2(acc.paidUsd + (Number(inv.advancePaymentUsd) || 0)),
        paidIqd: Math.round(acc.paidIqd + (Number(inv.advancePaymentIqd) || 0)),
        remUsd: r2(acc.remUsd + Math.max(0, Number(inv.remainingBalanceUsd) || 0)),
        remIqd: Math.round(acc.remIqd + Math.max(0, Number(inv.remainingBalanceIqd) || 0)),
      }),
      { count: 0, totalUsd: 0, totalIqd: 0, paidUsd: 0, paidIqd: 0, remUsd: 0, remIqd: 0 }
    );
  }, [selectedInvoices]);

  const shippingMethods = useMemo(() => {
    const s = new Set<string>();
    orders.forEach((o) => {
      if (o.shippingMethod) s.add(o.shippingMethod);
    });
    return [...s];
  }, [orders]);

  // Filtered Orders (default sorted newest -> oldest from backend)
  const filteredOrders = useMemo(() => {
    const q = ordSearch.trim().toLowerCase();
    return orders.filter((o) => {
      if (ordStatusFilter !== 'ALL' && o.status !== ordStatusFilter) return false;
      if (ordMethodFilter !== 'ALL' && (o.shippingMethod || '') !== ordMethodFilter) return false;
      const dStr = String(o.createdAt || '').slice(0, 10);
      if (ordDateFrom && dStr < ordDateFrom) return false;
      if (ordDateTo && dStr > ordDateTo) return false;
      if (q) {
        const hay = `${o.orderId || ''} ${o.productName || ''} ${o.productUrl || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [orders, ordSearch, ordStatusFilter, ordMethodFilter, ordDateFrom, ordDateTo]);

  const toggleSelectInvoice = (invoiceId: string) => {
    setSelectedInvIds((prev) => {
      const next = new Set(prev);
      if (next.has(invoiceId)) next.delete(invoiceId);
      else next.add(invoiceId);
      return next;
    });
  };

  const toggleSelectAllFiltered = () => {
    const payable = filteredInvoices.filter(
      (i) => Number(i.remainingBalanceUsd || 0) > 0.01 || Number(i.remainingBalanceIqd || 0) > 1
    );
    const allSelected = payable.length > 0 && payable.every((i) => selectedInvIds.has(String(i.invoiceId)));
    setSelectedInvIds((prev) => {
      const next = new Set(prev);
      if (allSelected) payable.forEach((i) => next.delete(String(i.invoiceId)));
      else payable.forEach((i) => next.add(String(i.invoiceId)));
      return next;
    });
  };

  const openBulkPaymentModal = (sourceList?: any[]) => {
    const baseList = sourceList && sourceList.length > 0 ? sourceList : selectedInvoices;
    const payable = baseList.filter(
      (i) => Number(i.remainingBalanceUsd || 0) > 0.01 || Number(i.remainingBalanceIqd || 0) > 1
    );
    if (payable.length === 0) return;
    if (sourceList && sourceList.length > 0) {
      setSelectedInvIds(new Set(payable.map((inv) => String(inv.invoiceId))));
    }
    const init: Record<string, { usd: string; iqd: string }> = {};
    payable.forEach((inv) => {
      init[String(inv.invoiceId)] = {
        usd: String(r2(Number(inv.remainingBalanceUsd) || 0)),
        iqd: String(Math.round(Number(inv.remainingBalanceIqd) || 0)),
      };
    });
    setBulkAllocations(init);
    setBulkMethod('Cash');
    setBulkNote('');
    setBulkDate(new Date().toISOString().slice(0, 10));
    setBulkError('');
    setBulkConfirmStep(false);
    bulkReqIdRef.current = `bp_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    setShowBulkModal(true);
  };

  const bulkSummary = useMemo(() => {
    let usd = 0;
    let iqd = 0;
    Object.values(bulkAllocations).forEach((v) => {
      usd += Number(v.usd) || 0;
      iqd += Number(v.iqd) || 0;
    });
    return { usd: r2(usd), iqd: Math.round(iqd) };
  }, [bulkAllocations]);

  const handleConfirmBulkPayment = async () => {
    if (!customer || bulkSubmitting) return;
    setBulkError('');
    const allocations = Object.entries(bulkAllocations)
      .map(([invoiceId, val]) => ({
        invoiceId,
        amountUsd: Number(val.usd) || 0,
        amountIqd: Number(val.iqd) || 0,
      }))
      .filter((a) => a.amountUsd > 0 || a.amountIqd > 0);

    if (allocations.length === 0) {
      setBulkError('Enter a payment amount greater than zero for at least one invoice.');
      return;
    }

    // Client-side overpayment guard (also strictly enforced on backend)
    for (const a of allocations) {
      const inv = invoices.find((i) => String(i.invoiceId) === a.invoiceId);
      if (inv && a.amountUsd > Number(inv.remainingBalanceUsd || 0) + 0.01) {
        setBulkError(`Overpayment on Invoice #${a.invoiceId}: ${fmtUsd(a.amountUsd)} exceeds remaining ${fmtUsd(inv.remainingBalanceUsd)}.`);
        return;
      }
    }

    if (!bulkConfirmStep) {
      setBulkConfirmStep(true);
      return;
    }

    setBulkSubmitting(true);
    try {
      const res = await customerApi.recordCustomerBulkPayment(customer.customerId || customer._id || '', {
        allocations,
        clientRequestId: bulkReqIdRef.current,
        paymentMethod: bulkMethod,
        adminNote: bulkNote.trim(),
        paidAt: bulkDate ? new Date(`${bulkDate}T12:00:00.000Z`).toISOString() : undefined,
      });
      setShowBulkModal(false);
      setBulkConfirmStep(false);
      setSelectedInvIds(new Set());
      showNotice(res.message || 'Bulk payment recorded successfully.');
      await loadCenter(true);
    } catch (err: any) {
      setBulkError(err?.message || 'Bulk payment failed.');
      setBulkConfirmStep(false);
    } finally {
      setBulkSubmitting(false);
    }
  };

  const handleOpenEdit = () => {
    if (!customer) return;
    setEditForm({
      name: customer.name || '',
      phone: customer.phone || '',
      secondaryPhone: customer.secondaryPhone || '',
      email: customer.email || '',
      address: customer.address || '',
      notes: customer.notes || '',
    });
    setEditError('');
    setShowEditModal(true);
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customer || savingEdit) return;
    setSavingEdit(true);
    setEditError('');
    try {
      await customerApi.updateCustomer(customer.customerId || customer._id || '', {
        ...editForm,
      });
      setShowEditModal(false);
      showNotice('Customer profile updated.');
      await loadCenter(true);
    } catch (err: any) {
      setEditError(err?.message || 'Failed to update customer.');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleSendWaDetails = async () => {
    if (!customer || sendingWa) return;
    setSendingWa(true);
    setError('');
    try {
      const res = await customerApi.sendCustomerWhatsApp(customer.customerId || customer._id || '');
      showNotice(res.message || 'Customer details sent via WhatsApp.');
    } catch (err: any) {
      if (err?.needsWhatsAppLink || err?.code === 'WHATSAPP_NOT_CONNECTED') {
        setShowWaConnect(true);
      } else {
        setError(err?.message || 'Could not send WhatsApp message.');
      }
    } finally {
      setSendingWa(false);
    }
  };

  const canonicalCustId = customer?.customerId || customer?._id || customerId || '';

  return (
    <AdminLayout title={customer ? `${customer.name} — Customer Center` : 'Customer Profile'}>
      <div className="space-y-5 max-w-7xl mx-auto" data-testid="customer-profile-center">
        {/* Top Navigation & Actions Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link
            to="/admin/customers"
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-xs font-bold text-slate-700 shadow-xs transition"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back to Customers</span>
          </Link>

          {customer && (
            <div className="flex flex-wrap items-center gap-2">
              {perms.canCreateOrders && (
                <button
                  type="button"
                  onClick={() => navigate(`/admin/add-order?customerId=${encodeURIComponent(canonicalCustId)}`)}
                  data-testid="profile-new-order-btn"
                  className="px-4 py-2 rounded-xl bg-[#711612] hover:bg-[#57100d] text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-sm border border-[#D4AF37]/30 transition"
                >
                  <PlusCircle className="w-3.5 h-3.5 text-[#D4AF37]" />
                  <span>New Order</span>
                </button>
              )}
              {perms.canCreateInvoices && (
                <button
                  type="button"
                  onClick={() => navigate(`/admin/invoices?new=1&customerId=${encodeURIComponent(canonicalCustId)}`)}
                  data-testid="profile-new-invoice-btn"
                  className="px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-sm transition"
                >
                  <FilePlus2 className="w-3.5 h-3.5" />
                  <span>New Invoice</span>
                </button>
              )}
              {waOn && (
                <button
                  type="button"
                  disabled={sendingWa}
                  onClick={handleSendWaDetails}
                  className="px-3.5 py-2 rounded-xl bg-[#25D366] hover:bg-[#1ebe5d] text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50 transition"
                >
                  {sendingWa ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <WhatsAppIcon className="w-3.5 h-3.5" />}
                  <span>WhatsApp</span>
                </button>
              )}
              {perms.canEditCustomers && (
                <button
                  type="button"
                  onClick={handleOpenEdit}
                  className="px-3.5 py-2 rounded-xl bg-amber-100 hover:bg-amber-200 text-amber-900 text-xs font-bold inline-flex items-center gap-1.5 transition"
                >
                  <Edit3 className="w-3.5 h-3.5" />
                  <span>Edit Profile</span>
                </button>
              )}
            </div>
          )}
        </div>

        {error && (
          <div role="alert" className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-semibold flex items-center gap-2">
            <AlertCircle className="w-4 h-4 flex-shrink-0" />
            <span>{error}</span>
          </div>
        )}
        {notice && (
          <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 flex-shrink-0" />
            <span>{notice}</span>
          </div>
        )}

        {loading ? (
          <div className="bg-white rounded-2xl border border-slate-200 p-12 flex flex-col items-center gap-3 text-xs text-slate-500">
            <RefreshCw className="w-6 h-6 animate-spin text-[#711612]" />
            <span>Loading Customer Management Center...</span>
          </div>
        ) : !customer ? (
          <div className="bg-white rounded-2xl border border-slate-200 p-12 text-center text-sm font-bold text-slate-700">
            Customer not found.
          </div>
        ) : (
          <>
            {/* Customer Identity Banner */}
            <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-center gap-3.5">
                <div className="w-12 h-12 rounded-2xl bg-[#711612] text-[#D4AF37] flex items-center justify-center font-bold text-lg flex-shrink-0">
                  {customer.name?.charAt(0)?.toUpperCase() || 'C'}
                </div>
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-lg font-extrabold text-slate-900">{customer.name}</h2>
                    <span className="px-2 py-0.5 rounded bg-amber-50 border border-[#D4AF37]/40 text-[#711612] font-mono text-xs font-bold">
                      {customer.customerId}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500 mt-1">
                    <span dir="ltr" className="inline-flex items-center gap-1 font-mono">
                      <Phone className="w-3.5 h-3.5 text-slate-400" />
                      {formatPhoneNumber(customer.phone)}
                    </span>
                    {customer.email && (
                      <span className="inline-flex items-center gap-1">
                        <Mail className="w-3.5 h-3.5 text-slate-400" />
                        {customer.email}
                      </span>
                    )}
                    {customer.address && (
                      <span className="inline-flex items-center gap-1">
                        <MapPin className="w-3.5 h-3.5 text-slate-400" />
                        {customer.address}
                      </span>
                    )}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => loadCenter(false)}
                className="px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-600 inline-flex items-center gap-1.5 self-start sm:self-center"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Refresh</span>
              </button>
            </div>

            {/* Tabs */}
            <div className="flex items-center gap-1 sm:gap-2 overflow-x-auto bg-white border border-slate-200 rounded-2xl px-3 pt-2 pb-1.5 shadow-xs">
              {([
                { id: 'overview' as const, label: 'Overview', icon: User },
                ...(perms.canViewInvoices ? [{ id: 'invoices' as const, label: `Invoices (${summary.totalInvoices})`, icon: FileText }] : []),
                ...(perms.canViewOrders ? [{ id: 'orders' as const, label: `Orders (${summary.totalOrders})`, icon: ShoppingBag }] : []),
                ...(perms.canViewPayments ? [{ id: 'payments' as const, label: `Payments (${payments.length})`, icon: CreditCard }] : []),
              ]).map((t) => {
                const Icon = t.icon;
                const active = tab === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    data-testid={`profile-tab-${t.id}`}
                    onClick={() => switchTab(t.id)}
                    className={`px-3.5 py-2 text-xs sm:text-sm font-bold inline-flex items-center gap-1.5 border-b-2 whitespace-nowrap transition ${
                      active ? 'border-[#711612] text-[#711612]' : 'border-transparent text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    <Icon className="w-4 h-4" />
                    <span>{t.label}</span>
                  </button>
                );
              })}
            </div>

            {/* TAB 1: OVERVIEW */}
            {tab === 'overview' && (
              <div className="space-y-5" data-testid="profile-overview-panel">
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
                  <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs">
                    <div className="text-[11px] font-bold uppercase text-slate-400">Total Orders</div>
                    <div className="text-2xl font-extrabold text-slate-900 mt-1">{summary.totalOrders}</div>
                  </div>
                  <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs">
                    <div className="text-[11px] font-bold uppercase text-slate-400">Total Invoices</div>
                    <div className="text-2xl font-extrabold text-slate-900 mt-1">{summary.totalInvoices}</div>
                  </div>
                  <div className="bg-white rounded-2xl border border-emerald-200 p-4 shadow-xs">
                    <div className="text-[11px] font-bold uppercase text-emerald-700 flex items-center gap-1">
                      <Package className="w-3.5 h-3.5" /> Arrived Orders
                    </div>
                    <div className="text-2xl font-extrabold text-emerald-800 mt-1">{summary.arrivedOrders}</div>
                  </div>
                  <div className="bg-white rounded-2xl border border-blue-200 p-4 shadow-xs">
                    <div className="text-[11px] font-bold uppercase text-blue-700 flex items-center gap-1">
                      <Truck className="w-3.5 h-3.5" /> In Transit
                    </div>
                    <div className="text-2xl font-extrabold text-blue-800 mt-1">{summary.inTransitOrders}</div>
                  </div>
                </div>

                {perms.canViewInvoices && (
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs space-y-1">
                      <div className="text-xs font-bold uppercase text-slate-500">Total Invoice Amounts</div>
                      <div className="text-xl font-extrabold font-mono text-slate-900">{fmtUsd(summary.totalInvoiceUsd)}</div>
                      <div className="text-xs font-bold font-mono text-slate-500">{fmtIqd(summary.totalInvoiceIqd)}</div>
                    </div>
                    <div className="bg-emerald-50/70 rounded-2xl border border-emerald-200 p-5 shadow-xs space-y-1">
                      <div className="text-xs font-bold uppercase text-emerald-800">Total Payments Received</div>
                      <div className="text-xl font-extrabold font-mono text-emerald-900">{fmtUsd(summary.totalPaidUsd)}</div>
                      <div className="text-xs font-bold font-mono text-emerald-700">{fmtIqd(summary.totalPaidIqd)}</div>
                    </div>
                    <div className="bg-amber-50/70 rounded-2xl border border-amber-200 p-5 shadow-xs space-y-1">
                      <div className="text-xs font-bold uppercase text-[#711612]">Outstanding Balance</div>
                      <div className="text-xl font-extrabold font-mono text-[#711612]">{fmtUsd(summary.outstandingUsd)}</div>
                      <div className="text-xs font-bold font-mono text-amber-800">{fmtIqd(summary.outstandingIqd)}</div>
                    </div>
                  </div>
                )}

                {customer.notes && (
                  <div className="bg-white rounded-2xl border border-slate-200 p-5 text-xs">
                    <div className="font-bold uppercase text-slate-400 text-[10px] mb-1">Customer Notes</div>
                    <div dir="auto" className="text-slate-700 whitespace-pre-wrap">{customer.notes}</div>
                  </div>
                )}
              </div>
            )}

            {/* TAB 2: INVOICES */}
            {tab === 'invoices' && perms.canViewInvoices && (
              <div className="space-y-4" data-testid="profile-invoices-panel">
                <div className="bg-white rounded-2xl border border-slate-200 p-4 flex flex-col lg:flex-row lg:items-center gap-3">
                  <div className="relative flex-1">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={invSearch}
                      onChange={(e) => setInvSearch(e.target.value)}
                      placeholder="Search invoice #, order #, or product name..."
                      data-testid="profile-invoice-search"
                      className="w-full pl-9 pr-3 py-2 text-xs border border-slate-300 rounded-lg focus:border-[#711612]"
                    />
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={invFilter}
                      onChange={(e) => setInvFilter(e.target.value as InvoiceFilter)}
                      aria-label="Filter invoices"
                      className="px-3 py-2 text-xs font-semibold border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="all">All Invoices</option>
                      <option value="paid">Paid</option>
                      <option value="partial">Partially Paid</option>
                      <option value="unpaid">Unpaid</option>
                      <option value="outstanding">Outstanding Balance</option>
                    </select>
                    <input type="date" value={invDateFrom} onChange={(e) => setInvDateFrom(e.target.value)} aria-label="From date" className="px-2.5 py-2 text-xs border border-slate-300 rounded-lg" />
                    <input type="date" value={invDateTo} onChange={(e) => setInvDateTo(e.target.value)} aria-label="To date" className="px-2.5 py-2 text-xs border border-slate-300 rounded-lg" />
                    {perms.canRecordPayments &&
                      filteredInvoices.some(
                        (i) => Number(i.remainingBalanceUsd || 0) > 0.01 || Number(i.remainingBalanceIqd || 0) > 1
                      ) && (
                        <button
                          type="button"
                          onClick={() => openBulkPaymentModal(selectedInvoices.length > 0 ? undefined : filteredInvoices)}
                          data-testid="toolbar-bulk-payment-btn"
                          className="px-3.5 py-2 rounded-lg bg-[#711612] hover:bg-[#57100d] text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-sm border border-[#D4AF37]/40 transition whitespace-nowrap"
                          title="Record a payment across one or multiple unpaid invoices"
                        >
                          <Wallet className="w-3.5 h-3.5 text-[#D4AF37]" />
                          <span>Bulk Payment{selectedInvoices.length > 0 ? ` (${selectedInvoices.length})` : ''}</span>
                        </button>
                      )}
                  </div>
                </div>

                {/* Multi-select Summary Bar */}
                {selectedInvoices.length > 0 && (
                  <div
                    data-testid="bulk-selection-summary"
                    className="bg-[#711612] text-white rounded-2xl p-4 shadow-lg flex flex-col md:flex-row md:items-center justify-between gap-3 border border-[#D4AF37]/40"
                  >
                    <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs">
                      <span className="font-extrabold text-[#D4AF37]">{selectionTotals.count} selected</span>
                      <span>Total: <strong className="font-mono">{fmtUsd(selectionTotals.totalUsd)}</strong> / <strong className="font-mono">{fmtIqd(selectionTotals.totalIqd)}</strong></span>
                      <span>Paid: <strong className="font-mono">{fmtUsd(selectionTotals.paidUsd)}</strong> / <strong className="font-mono">{fmtIqd(selectionTotals.paidIqd)}</strong></span>
                      <span>Outstanding: <strong className="font-mono text-amber-200">{fmtUsd(selectionTotals.remUsd)}</strong> / <strong className="font-mono text-amber-200">{fmtIqd(selectionTotals.remIqd)}</strong></span>
                    </div>
                    <div className="flex items-center gap-2 flex-shrink-0">
                      <button type="button" onClick={() => setSelectedInvIds(new Set())} className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-bold">
                        Clear
                      </button>
                      {perms.canRecordPayments && (selectionTotals.remUsd > 0.01 || selectionTotals.remIqd > 1) && (
                        <button
                          type="button"
                          onClick={() => openBulkPaymentModal()}
                          data-testid="open-bulk-payment-btn"
                          className="px-4 py-1.5 rounded-lg bg-[#D4AF37] hover:bg-amber-400 text-[#1C1C1F] text-xs font-extrabold inline-flex items-center gap-1.5 transition"
                        >
                          <Wallet className="w-3.5 h-3.5" />
                          <span>Record Bulk Payment</span>
                        </button>
                      )}
                    </div>
                  </div>
                )}

                <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-xs">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs min-w-[760px]">
                      <thead className="bg-slate-50 border-b border-slate-200 text-[11px] uppercase text-slate-500">
                        <tr>
                          <th className="p-3 w-10">
                            <input
                              type="checkbox"
                              aria-label="Select all unpaid invoices"
                              onChange={toggleSelectAllFiltered}
                              checked={
                                filteredInvoices.some((i) => Number(i.remainingBalanceUsd || 0) > 0.01 || Number(i.remainingBalanceIqd || 0) > 1) &&
                                filteredInvoices
                                  .filter((i) => Number(i.remainingBalanceUsd || 0) > 0.01 || Number(i.remainingBalanceIqd || 0) > 1)
                                  .every((i) => selectedInvIds.has(String(i.invoiceId)))
                              }
                            />
                          </th>
                          <th className="p-3">Invoice #</th>
                          <th className="p-3">Date</th>
                          <th className="p-3">Status</th>
                          <th className="p-3 text-right">Total</th>
                          <th className="p-3 text-right">Paid</th>
                          <th className="p-3 text-right">Remaining</th>
                          <th className="p-3 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {filteredInvoices.length === 0 ? (
                          <tr>
                            <td colSpan={8} className="p-8 text-center text-slate-400">No invoices found for this customer.</td>
                          </tr>
                        ) : (
                          filteredInvoices.map((inv) => {
                            const id = String(inv.invoiceId);
                            const isChecked = selectedInvIds.has(id);
                            return (
                              <tr key={id} className={isChecked ? 'bg-amber-50/40' : 'hover:bg-slate-50/60'}>
                                <td className="p-3">
                                  <input
                                    type="checkbox"
                                    checked={isChecked}
                                    onChange={() => toggleSelectInvoice(id)}
                                    data-testid={`select-invoice-${id}`}
                                    aria-label={`Select invoice ${id}`}
                                  />
                                </td>
                                <td className="p-3 font-mono font-extrabold text-[#711612]">#{id}</td>
                                <td className="p-3 text-slate-600">{String(inv.invoiceDate || inv.createdAt || '').slice(0, 10)}</td>
                                <td className="p-3">
                                  <span className={`px-2 py-0.5 rounded-full border text-[10px] font-bold uppercase ${invoiceStatusBadge(inv.paymentStatus)}`}>
                                    {inv.paymentStatus}
                                  </span>
                                </td>
                                <td className="p-3 text-right font-mono">
                                  <div className="font-bold text-slate-900">{fmtUsd(inv.netTotalUsd)}</div>
                                  <div className="text-[10px] text-slate-500">{fmtIqd(inv.netTotalIqd)}</div>
                                </td>
                                <td className="p-3 text-right font-mono">
                                  <div className="font-semibold text-emerald-700">{fmtUsd(inv.advancePaymentUsd)}</div>
                                  <div className="text-[10px] text-emerald-600">{fmtIqd(inv.advancePaymentIqd)}</div>
                                </td>
                                <td className="p-3 text-right font-mono">
                                  <div className="font-bold text-[#711612]">{fmtUsd(inv.remainingBalanceUsd)}</div>
                                  <div className="text-[10px] text-amber-800">{fmtIqd(inv.remainingBalanceIqd)}</div>
                                </td>
                                <td className="p-3 text-right whitespace-nowrap">
                                  <InvoiceRowActionButtons
                                    invoice={inv as AdminInvoice}
                                    rowKey={String(inv._id || inv.invoiceId)}
                                    waOn={waOn}
                                    refundsOn={refundsOn}
                                    sendingWhatsApp={Boolean(invoiceBusy.sendingWhatsAppIds[String(inv._id || inv.invoiceId)])}
                                    exportingKey={invoiceBusy.exportingKey}
                                    permissions={invoiceActionPerms}
                                    onAction={handleInvoiceQuickAction}
                                  />
                                </td>
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}

            {/* TAB 3: ORDERS */}
            {tab === 'orders' && perms.canViewOrders && (
              <div className="space-y-4" data-testid="profile-orders-panel">
                <div className="bg-white rounded-2xl border border-slate-200 p-4 flex flex-col lg:flex-row lg:items-center gap-3">
                  <div className="relative flex-1">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={ordSearch}
                      onChange={(e) => setOrdSearch(e.target.value)}
                      placeholder="Search order #, product name, or link..."
                      data-testid="profile-order-search"
                      className="w-full pl-9 pr-3 py-2 text-xs border border-slate-300 rounded-lg focus:border-[#711612]"
                    />
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <select value={ordStatusFilter} onChange={(e) => setOrdStatusFilter(e.target.value)} className="px-3 py-2 text-xs font-semibold border border-slate-300 rounded-lg bg-white">
                      <option value="ALL">All Statuses</option>
                      <option value="Purchased">Purchased</option>
                      <option value="Received in Warehouse">Received in Warehouse</option>
                      <option value="Dispatched from Warehouse">Dispatched from Warehouse</option>
                      <option value="Arrived">Arrived</option>
                      <option value="Done">Done</option>
                    </select>
                    <select value={ordMethodFilter} onChange={(e) => setOrdMethodFilter(e.target.value)} className="px-3 py-2 text-xs font-semibold border border-slate-300 rounded-lg bg-white">
                      <option value="ALL">All Shipping Methods</option>
                      {shippingMethods.map((m) => <option key={m} value={m}>{m}</option>)}
                    </select>
                    <input type="date" value={ordDateFrom} onChange={(e) => setOrdDateFrom(e.target.value)} aria-label="From date" className="px-2.5 py-2 text-xs border border-slate-300 rounded-lg" />
                    <input type="date" value={ordDateTo} onChange={(e) => setOrdDateTo(e.target.value)} aria-label="To date" className="px-2.5 py-2 text-xs border border-slate-300 rounded-lg" />
                  </div>
                </div>

                {filteredOrders.length === 0 ? (
                  <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center text-xs text-slate-400">
                    No orders found for this customer.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {filteredOrders.map((ord) => (
                      <div key={ord.orderId} className="bg-white rounded-2xl border border-slate-200 p-4 flex items-center gap-3.5 shadow-xs hover:shadow-sm transition">
                        {ord.productImage ? (
                          <img src={ord.productImage} alt={ord.productName || ord.orderId} className="w-16 h-16 rounded-xl object-contain bg-slate-50 border flex-shrink-0" />
                        ) : (
                          <div className="w-16 h-16 rounded-xl bg-slate-100 flex items-center justify-center text-slate-400 flex-shrink-0">
                            <Package className="w-6 h-6" />
                          </div>
                        )}
                        <div className="flex-1 min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono font-extrabold text-xs text-[#711612]">{ord.orderId}</span>
                            <span className={`px-2 py-0.5 rounded-full border text-[10px] font-bold ${orderStatusBadge(ord.status)}`}>{ord.status}</span>
                          </div>
                          <div dir="auto" className="text-xs font-semibold text-slate-800 truncate">{ord.productName || '—'}</div>
                          <div className="text-[11px] text-slate-500 flex flex-wrap items-center gap-x-2">
                            <span>{String(ord.createdAt || '').slice(0, 10)}</span>
                            {ord.shippingMethod && <span>· {ord.shippingMethod}</span>}
                            {ord.productUrl && (
                              <a href={ord.productUrl} target="_blank" rel="noopener noreferrer" className="text-[#711612] inline-flex items-center gap-0.5 hover:underline">
                                <ExternalLink className="w-3 h-3" /> Link
                              </a>
                            )}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => navigate(`/admin/orders?orderId=${encodeURIComponent(ord.orderId)}`)}
                          className="p-2 rounded-xl border border-slate-200 hover:bg-[#711612] text-slate-600 hover:text-white transition flex-shrink-0"
                          title="Open Order"
                        >
                          <Eye className="w-4 h-4" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* TAB 4: PAYMENTS */}
            {tab === 'payments' && perms.canViewPayments && (
              <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-xs" data-testid="profile-payments-panel">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs min-w-[680px]">
                    <thead className="bg-slate-50 border-b border-slate-200 text-[11px] uppercase text-slate-500">
                      <tr>
                        <th className="p-3">Date</th>
                        <th className="p-3">Invoice</th>
                        <th className="p-3 text-right">Amount (USD)</th>
                        <th className="p-3 text-right">Amount (IQD)</th>
                        <th className="p-3">Method / Type</th>
                        <th className="p-3">Recorded By</th>
                        <th className="p-3">Notes</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {payments.length === 0 ? (
                        <tr>
                          <td colSpan={7} className="p-8 text-center text-slate-400">No payment records found for this customer.</td>
                        </tr>
                      ) : (
                        payments.map((p) => (
                          <tr key={`${p.invoiceId}_${p.paymentId}`} className="hover:bg-slate-50/60">
                            <td className="p-3 font-mono text-slate-600">{p.paidAt ? formatDateTime(p.paidAt) : '—'}</td>
                            <td className="p-3">
                              <button
                                type="button"
                                onClick={() => navigate(`/admin/invoices?search=${encodeURIComponent(p.invoiceId)}`)}
                                className="font-mono font-bold text-[#711612] hover:underline"
                              >
                                #{p.invoiceId}
                              </button>
                            </td>
                            <td className="p-3 text-right font-mono font-bold text-emerald-700">{fmtUsd(p.amountUsd)}</td>
                            <td className="p-3 text-right font-mono text-slate-600">{fmtIqd(p.amountIqd)}</td>
                            <td className="p-3 capitalize">{p.paymentMethod || 'Manual'} ({p.paymentType})</td>
                            <td className="p-3 text-slate-700">{p.recordedBy || '—'}</td>
                            <td className="p-3 text-slate-500 max-w-[200px] truncate">{p.adminNote || '—'}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {/* BULK PAYMENT MODAL */}
      {showBulkModal && (
        <div className="fixed inset-0 z-50 bg-black/65 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl overflow-hidden border border-slate-200 my-6" data-testid="bulk-payment-modal">
            <div className="bg-[#711612] text-white px-5 py-4 flex items-center justify-between border-b border-[#D4AF37]/40">
              <div className="flex items-center gap-2">
                <Wallet className="w-5 h-5 text-[#D4AF37]" />
                <h3 className="text-base font-bold">{bulkConfirmStep ? 'Confirm Bulk Payment' : 'Record Bulk Payment'}</h3>
              </div>
              <button type="button" disabled={bulkSubmitting} onClick={() => setShowBulkModal(false)} className="p-1 rounded hover:bg-white/10">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-5 space-y-4 text-xs max-h-[75vh] overflow-y-auto">
              {bulkError && (
                <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-700 font-semibold">{bulkError}</div>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Payment Date</label>
                  <input type="date" value={bulkDate} disabled={bulkConfirmStep} onChange={(e) => setBulkDate(e.target.value)} className="w-full px-3 py-2 border border-slate-300 rounded-lg" />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Payment Method</label>
                  <select value={bulkMethod} disabled={bulkConfirmStep} onChange={(e) => setBulkMethod(e.target.value)} className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white">
                    <option value="Cash">Cash</option>
                    <option value="Bank Transfer">Bank Transfer</option>
                    <option value="FIB">FIB</option>
                    <option value="FastPay">FastPay</option>
                    <option value="ZainCash">ZainCash</option>
                  </select>
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Note</label>
                  <input value={bulkNote} disabled={bulkConfirmStep} onChange={(e) => setBulkNote(e.target.value)} placeholder="Optional reference..." className="w-full px-3 py-2 border border-slate-300 rounded-lg" />
                </div>
              </div>

              <div className="border border-slate-200 rounded-xl overflow-hidden">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 border-b text-[10.5px] uppercase text-slate-500">
                    <tr>
                      <th className="p-2.5 text-left">Invoice</th>
                      <th className="p-2.5 text-right">Remaining</th>
                      <th className="p-2.5 text-right">Pay USD</th>
                      <th className="p-2.5 text-right">Pay IQD</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {Object.entries(bulkAllocations).map(([invId, val]) => {
                      const inv = invoices.find((i) => String(i.invoiceId) === invId);
                      const rate = Number(inv?.exchangeRate || 1500);
                      return (
                        <tr key={invId}>
                          <td className="p-2.5 font-mono font-bold text-[#711612]">#{invId}</td>
                          <td className="p-2.5 text-right font-mono text-slate-600">
                            <div>{fmtUsd(inv?.remainingBalanceUsd || 0)}</div>
                            <div className="text-[10px]">{fmtIqd(inv?.remainingBalanceIqd || 0)}</div>
                          </td>
                          <td className="p-2.5 text-right">
                            <input
                              type="number"
                              step="0.01"
                              min="0"
                              disabled={bulkConfirmStep}
                              value={val.usd}
                              onChange={(e) => {
                                const u = e.target.value;
                                setBulkAllocations((prev) => ({
                                  ...prev,
                                  [invId]: { usd: u, iqd: u ? String(Math.round(Number(u) * rate)) : '0' },
                                }));
                              }}
                              className="w-24 px-2 py-1 text-right font-mono border border-slate-300 rounded"
                            />
                          </td>
                          <td className="p-2.5 text-right">
                            <input
                              type="number"
                              step="1"
                              min="0"
                              disabled={bulkConfirmStep}
                              value={val.iqd}
                              onChange={(e) => {
                                const iq = e.target.value;
                                setBulkAllocations((prev) => ({
                                  ...prev,
                                  [invId]: { usd: iq ? String(r2(Number(iq) / rate)) : '0', iqd: iq },
                                }));
                              }}
                              className="w-28 px-2 py-1 text-right font-mono border border-slate-300 rounded"
                            />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-between font-bold text-emerald-900">
                <span>Total Allocation</span>
                <span className="font-mono">{fmtUsd(bulkSummary.usd)} / {fmtIqd(bulkSummary.iqd)}</span>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                {bulkConfirmStep && (
                  <button type="button" disabled={bulkSubmitting} onClick={() => setBulkConfirmStep(false)} className="px-4 py-2 rounded-lg border border-slate-300 font-bold text-slate-600">
                    Back
                  </button>
                )}
                <button type="button" disabled={bulkSubmitting} onClick={() => setShowBulkModal(false)} className="px-4 py-2 rounded-lg border border-slate-300 font-bold text-slate-600">
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={bulkSubmitting}
                  onClick={handleConfirmBulkPayment}
                  data-testid="confirm-bulk-payment-btn"
                  className="px-5 py-2 rounded-lg bg-[#711612] hover:bg-[#57100d] text-white font-bold disabled:opacity-50"
                >
                  {bulkSubmitting ? 'Recording...' : bulkConfirmStep ? 'Confirm & Save Payment' : 'Review & Confirm'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* EDIT CUSTOMER MODAL */}
      {showEditModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <form onSubmit={handleSaveEdit} className="bg-white rounded-2xl shadow-2xl w-full max-w-md overflow-hidden border border-slate-200">
            <div className="bg-slate-900 text-white px-5 py-4 flex items-center justify-between">
              <h3 className="text-sm font-bold">Edit Customer Profile</h3>
              <button type="button" onClick={() => setShowEditModal(false)} className="p-1 rounded hover:bg-white/10"><X className="w-4 h-4" /></button>
            </div>
            <div className="p-5 space-y-3 text-xs">
              {editError && <div className="p-2.5 rounded-lg bg-red-50 text-red-700 font-semibold">{editError}</div>}
              <div>
                <label className="block font-bold mb-1">Full Name *</label>
                <input required value={editForm.name} onChange={(e) => setEditForm((f) => ({ ...f, name: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-lg" />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold mb-1">Phone *</label>
                  <input required value={editForm.phone} onChange={(e) => setEditForm((f) => ({ ...f, phone: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono" />
                </div>
                <div>
                  <label className="block font-bold mb-1">Secondary Phone</label>
                  <input value={editForm.secondaryPhone} onChange={(e) => setEditForm((f) => ({ ...f, secondaryPhone: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono" />
                </div>
              </div>
              <div>
                <label className="block font-bold mb-1">Email</label>
                <input value={editForm.email} onChange={(e) => setEditForm((f) => ({ ...f, email: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-lg" />
              </div>
              <div>
                <label className="block font-bold mb-1">Address</label>
                <input value={editForm.address} onChange={(e) => setEditForm((f) => ({ ...f, address: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-lg" />
              </div>
              <div>
                <label className="block font-bold mb-1">Notes</label>
                <textarea rows={2} value={editForm.notes} onChange={(e) => setEditForm((f) => ({ ...f, notes: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-lg" />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setShowEditModal(false)} className="px-4 py-2 rounded-lg border border-slate-300 font-bold text-slate-600">Cancel</button>
                <button type="submit" disabled={savingEdit} className="px-5 py-2 rounded-lg bg-[#711612] text-white font-bold disabled:opacity-50">{savingEdit ? 'Saving...' : 'Save'}</button>
              </div>
            </div>
          </form>
        </div>
      )}

      <WhatsAppConnectModal
        isOpen={showWaConnect}
        onClose={() => setShowWaConnect(false)}
        onConnected={() => {
          setShowWaConnect(false);
          handleSendWaDetails();
        }}
      />

      {/* Shared Invoice Quick Actions host (exact same handlers, modals, PDF, WhatsApp & edit flows as Admin Invoices) */}
      <EmbeddedInvoiceActionsHost
        actionRequest={embeddedAction}
        onUpdated={() => {
          void loadCenter(true);
        }}
        onBusyChange={setInvoiceBusy}
      />
    </AdminLayout>
  );
};
