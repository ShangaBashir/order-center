import { useAdminCards } from '../utils/useMediaQuery';
import React, { useState, useEffect } from 'react';
import { phoneKey } from '../utils/phoneKey';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  Phone, Mail, MapPin, Search, UserPlus, Trash2, Hash, Tag, Eye, Edit3, X, Save,
  ShoppingBag, CheckCircle, ChevronLeft, ChevronRight, ExternalLink, ArrowRight, Package, AlertTriangle, RefreshCw, Lock
} from 'lucide-react';
import { AdminLayout } from '../components/AdminLayout';
import { customerApi, orderApi } from '../api';
import { Customer, AdminOrder } from '../types';
import { ConfirmModal } from '../components/ConfirmModal';
import { WhatsAppConnectModal, WhatsAppIcon } from '../components/WhatsAppConnectModal';
import { useSettings } from '../context/SettingsContext';
import { useFeature } from '../context/FeatureFlagsContext';
import { formatPhoneNumber } from '../utils/formatters';
import { Skeleton, SkeletonCircle, SkeletonRegion } from '../components/skeleton';

const ITEMS_PER_PAGE = 10;

const customerPhoneKeys = (c: { phone?: string; secondaryPhone?: string }) =>
  [phoneKey(c.phone), phoneKey(c.secondaryPhone)].filter(k => k.length >= 7);

export const AdminCustomers: React.FC = () => {
  // Switch: whatsappMessaging (off: the send-account-details WhatsApp buttons are hidden)
  const waOn = useFeature('whatsappMessaging');
  // Phones and tablets: order/customer cards instead of a wide table (status and actions always visible)
  const showCards = useAdminCards();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { formatPriceWithIqd } = useSettings();
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [orders, setOrders] = useState<AdminOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState(
    searchParams.get('search') || searchParams.get('customer') || searchParams.get('q') || searchParams.get('name') || ''
  );
  const [currentPage, setCurrentPage] = useState(1);
  
  // Modals state
  const [deleteConfirmCust, setDeleteConfirmCust] = useState<Customer | null>(null);
  const [secondConfirmCust, setSecondConfirmCust] = useState<Customer | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  // Errors and results are shown on the page (they were only written to the console before)
  const [pageError, setPageError] = useState('');
  const [pageNotice, setPageNotice] = useState('');
  // Delete refused because orders are attached: offer "archive" instead
  const [archiveOffer, setArchiveOffer] = useState<{ cust: Customer; message: string } | null>(null);
  const [isArchiving, setIsArchiving] = useState(false);

  const [viewCustomer, setViewCustomer] = useState<Customer | null>(null);

  const [editCustomer, setEditCustomer] = useState<Customer | null>(null);
  const [editForm, setEditForm] = useState({
    name: '',
    phone: '',
    secondaryPhone: '',
    email: '',
    address: '',
    notes: '',
    accountPassword: '',
  });
  const [isSaving, setIsSaving] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState('');
  const [editError, setEditError] = useState('');

  // WhatsApp customer welcome / account details sending state
  const [sendingWhatsAppIds, setSendingWhatsAppIds] = useState<Record<string, boolean>>({});
  const [showWaConnectModal, setShowWaConnectModal] = useState(false);
  const [pendingWaCustomer, setPendingWaCustomer] = useState<Customer | null>(null);

  const handleSendCustomerWhatsApp = async (cust: Customer) => {
    const key = cust._id || cust.customerId;
    if (!key || sendingWhatsAppIds[key]) return;

    setPageError('');
    setPageNotice('');
    setSendingWhatsAppIds((prev) => ({ ...prev, [key]: true }));

    try {
      const res = await customerApi.sendCustomerWhatsApp(cust.customerId || cust._id || '');
      if (res.accountPassword) {
        setCustomers((prev) =>
          prev.map((c) =>
            (c._id || c.customerId) === key || c.customerId === cust.customerId
              ? { ...c, accountPassword: res.accountPassword }
              : c
          )
        );
        if (viewCustomer && (viewCustomer._id === cust._id || viewCustomer.customerId === cust.customerId)) {
          setViewCustomer({ ...viewCustomer, accountPassword: res.accountPassword });
        }
      }
      setPageNotice(
        res.message ||
          `Customer details & password sent via WhatsApp to ${cust.name} (+${res.recipientPhone}).`
      );
    } catch (err: any) {
      if (err?.needsWhatsAppLink || err?.code === 'WHATSAPP_NOT_CONNECTED') {
        setPendingWaCustomer(cust);
        setShowWaConnectModal(true);
        return;
      }
      setPageError(err?.message || 'Could not send customer details via WhatsApp.');
    } finally {
      setSendingWhatsAppIds((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
    }
  };

  const loadCustomers = async () => {
    setLoading(true);
    try {
      const [custData, ordData] = await Promise.all([
        customerApi.getCustomers(),
        orderApi.getOrders()
      ]);
      setCustomers(custData);
      setOrders(ordData);
    } catch (err: any) {
      console.error('Error fetching customers:', err);
      setPageError(err?.message || 'Could not load customers. Please refresh the page.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadCustomers();
  }, []);

  // Sync URL query params (e.g. when linked from orders page)
  useEffect(() => {
    const q = searchParams.get('search') || searchParams.get('customer') || searchParams.get('q') || searchParams.get('name') || '';
    if (q && q !== searchQuery) {
      setSearchQuery(q);
    }

    const cid = searchParams.get('customerId') || searchParams.get('id');
    const cphone = searchParams.get('phone');

    if (customers.length > 0) {
      if (cid) {
        const match = customers.find(c => c.customerId?.toLowerCase() === cid.toLowerCase() || c._id === cid);
        if (match) setViewCustomer(match);
      } else if (q || cphone) {
        const cleanPhone = (cphone || '').replace(/\D/g, '');
        const cleanName = (q || '').trim().toLowerCase();
        const match = customers.find(c => {
          const p1 = (c.phone || '').replace(/\D/g, '');
          const p2 = (c.secondaryPhone || '').replace(/\D/g, '');
          if (cleanPhone && (p1 === cleanPhone || p2 === cleanPhone || (cleanPhone.length >= 8 && (p1.endsWith(cleanPhone) || cleanPhone.endsWith(p1))))) return true;
          if (cleanName && c.name?.toLowerCase().trim() === cleanName) return true;
          return false;
        });
        if (match) {
          setViewCustomer(match);
        }
      }
    }
  }, [searchParams, customers]);

  // Reset pagination on search change
  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery]);

  const handleDeleteCustomer = async (cust: Customer) => {
    setIsDeleting(true);
    setPageError('');
    setPageNotice('');
    try {
      const res = await customerApi.deleteCustomer(cust.customerId || cust._id || '');
      setPageNotice(res.message);
      if (viewCustomer && (viewCustomer.customerId === cust.customerId)) setViewCustomer(null);
      await loadCustomers();
    } catch (err: any) {
      if (err?.code === 'CUSTOMER_HAS_ORDERS') {
        setArchiveOffer({ cust, message: err.message });
      } else {
        console.error('Error deleting customer:', err);
        setPageError(err?.message || 'The customer could not be deleted.');
      }
    } finally {
      setIsDeleting(false);
      setSecondConfirmCust(null);
    }
  };

  const handleArchiveCustomer = async (cust: Customer, mode: 'archive' | 'unarchive') => {
    setIsArchiving(true);
    setPageError('');
    setPageNotice('');
    try {
      const res = await customerApi.deleteCustomer(cust.customerId || cust._id || '', mode);
      setPageNotice(res.message);
      await loadCustomers();
    } catch (err: any) {
      setPageError(err?.message || 'The customer could not be archived.');
    } finally {
      setIsArchiving(false);
      setArchiveOffer(null);
    }
  };

  const handleOpenEdit = (cust: Customer) => {
    setEditCustomer(cust);
    setEditForm({
      name: cust.name || '',
      phone: formatPhoneNumber(cust.phone || ''),
      secondaryPhone: formatPhoneNumber(cust.secondaryPhone || ''),
      email: cust.email || '',
      address: cust.address || '',
      notes: cust.notes || '',
      accountPassword: cust.accountPassword || '',
    });
    setSaveSuccess('');
    setEditError('');
  };

  const isEditDuplicatePhone = () => {
    const p1 = editForm.phone.replace(/\D/g, '');
    const p2 = editForm.secondaryPhone.replace(/\D/g, '');
    return !!(p1 && p2 && p1 === p2);
  };

  const isEditInvalidPrimaryPhone = () => {
    const p1 = editForm.phone.replace(/\D/g, '');
    return p1.length > 0 && p1.length < 10;
  };

  const isEditInvalidSecondaryPhone = () => {
    const p2 = editForm.secondaryPhone.replace(/\D/g, '');
    return p2.length > 0 && p2.length < 10;
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editCustomer) return;
    setEditError('');

    const cleanPhone = editForm.phone.replace(/\D/g, '');
    const cleanSecPhone = editForm.secondaryPhone.replace(/\D/g, '');

    if (!cleanPhone || cleanPhone.length < 10) {
      setEditError('Phone number must be a full phone number (at least 10-11 digits, e.g. 0770 156 6233).');
      return;
    }

    if (cleanSecPhone && cleanSecPhone.length < 10) {
      setEditError('Secondary phone number must be a full phone number (at least 10-11 digits).');
      return;
    }

    if (isEditDuplicatePhone()) {
      setEditError('Primary and secondary phone numbers cannot be the same.');
      return;
    }

    if (editForm.accountPassword.trim() && editForm.accountPassword.trim().length < 6) {
      setEditError('Account password must be at least 6 characters (or leave blank to keep existing).');
      return;
    }

    setIsSaving(true);
    try {
      const targetId = editCustomer._id || editCustomer.customerId;
      const result = await customerApi.updateCustomer(targetId, editForm);
      const syncedOrders = result?.updatedOrdersCount || 0;
      const syncedInvoices = result?.updatedInvoicesCount || 0;
      const syncParts: string[] = [];
      if (syncedOrders > 0) syncParts.push(`${syncedOrders} ${syncedOrders === 1 ? 'order' : 'orders'}`);
      if (syncedInvoices > 0) syncParts.push(`${syncedInvoices} ${syncedInvoices === 1 ? 'invoice' : 'invoices'}`);
      setSaveSuccess(
        syncParts.length > 0
          ? `Customer details updated and synced across ${syncParts.join(' & ')}!`
          : 'Customer details updated successfully!'
      );
      await loadCustomers();
      setTimeout(() => {
        setEditCustomer(null);
        setSaveSuccess('');
        setEditError('');
      }, syncParts.length > 0 ? 1600 : 1000);
    } catch (err: any) {
      console.error('Failed to update customer:', err);
      setEditError(err.message || 'Failed to update customer.');
    } finally {
      setIsSaving(false);
    }
  };

  // Orders of a customer: only orders attached to its Customer ID (no guessing by name or phone,
  // which mixed up customers with similar names)
  const getCustomerOrders = (cust: Customer | null): AdminOrder[] => {
    if (!cust) return [];
    // Attached by Customer ID, plus unattached orders with the customer's phone (same rule as the server)
    const id = (cust.customerId || '').trim().toUpperCase();
    const keys = customerPhoneKeys(cust);
    return orders.filter(o => {
      const oid = (o.customerId || '').trim().toUpperCase();
      if (oid) return !!id && oid === id;
      return keys.length > 0 && keys.includes(phoneKey(o.phone));
    });
  };

  const filteredCustomers = customers.filter(c => {
    const q = searchQuery.toLowerCase().trim();
    if (!q) return true;
    return (
      (c.customerId && c.customerId.toLowerCase().includes(q)) ||
      (c.name && c.name.toLowerCase().includes(q)) ||
      (c.phone && c.phone.toLowerCase().includes(q)) ||
      (c.secondaryPhone && c.secondaryPhone.toLowerCase().includes(q)) ||
      (c.email && c.email.toLowerCase().includes(q)) ||
      (c.address && c.address.toLowerCase().includes(q)) ||
      (c.notes && c.notes.toLowerCase().includes(q))
    );
  });

  // Pagination calculation
  const totalCustomers = filteredCustomers.length;
  const totalPages = Math.ceil(totalCustomers / ITEMS_PER_PAGE) || 1;
  const startIndex = (currentPage - 1) * ITEMS_PER_PAGE;
  const endIndex = Math.min(startIndex + ITEMS_PER_PAGE, totalCustomers);
  const paginatedCustomers = filteredCustomers.slice(startIndex, endIndex);
  // Nothing on screen yet: skeleton rows/cards (a reload after a save keeps the list on screen)
  const firstLoad = loading && customers.length === 0;

  return (
    <AdminLayout title="Customers Directory">
      <div className="space-y-6">
        
        {/* Header Title & Add Button */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-900 font-display">Customers Directory ({firstLoad ? <Skeleton inline className="h-5 w-8 align-[-2px]" /> : customers.length})</h1>
            <p className="text-xs text-slate-500 mt-1">
              Registered customers directory with auto-generated unique Customer IDs.
            </p>
          </div>

          <div className="flex items-center gap-3">
            <Link
              to="/admin/add-customer"
              className="inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-gradient-to-r from-[#711612] to-[#8B1E1A] text-white font-bold text-xs uppercase tracking-wider rounded-xl hover:from-[#8B1E1A] hover:to-[#711612] transition shadow-md border border-[#D4AF37]/30"
            >
              <UserPlus className="w-4 h-4 text-[#D4AF37]" />
              <span>+ Add Customer</span>
            </Link>
          </div>
        </div>

        {pageError && (
          <div id="customers-error" className="p-3 rounded-xl border border-red-200 bg-red-50 text-sm text-red-700 flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 flex-shrink-0 mt-0.5" />
            <span className="flex-1">{pageError}</span>
            <button onClick={() => setPageError('')} className="text-red-500 hover:text-red-700"><X className="w-4 h-4" /></button>
          </div>
        )}
        {pageNotice && (
          <div id="customers-notice" className="p-3 rounded-xl border border-emerald-200 bg-emerald-50 text-sm text-emerald-800 flex items-start gap-2">
            <CheckCircle className="w-4 h-4 flex-shrink-0 mt-0.5" />
            <span className="flex-1">{pageNotice}</span>
            <button onClick={() => setPageNotice('')} className="text-emerald-600 hover:text-emerald-800"><X className="w-4 h-4" /></button>
          </div>
        )}

        {/* Filter / Search Bar without white box wrapper */}
        <div className="flex items-center justify-end">
          <div className="relative w-full sm:w-80">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              placeholder="Search"
              className="w-full pl-9 pr-4 py-2 text-xs border border-slate-300 rounded-xl focus:border-[#711612] focus:ring-2 focus:ring-[#711612]/20 bg-white text-slate-800 shadow-sm"
            />
          </div>
        </div>

        {/* Table View Matching Orders Page (cards below 1280px, table from 1280px up) */}
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
          {showCards ? (
          <div className="divide-y divide-slate-200" data-testid="customer-cards">
            {firstLoad ? (
              <SkeletonRegion name="customers-list" className="divide-y divide-slate-200">
                {Array.from({ length: 5 }).map((_, i) => (
                  <div key={i} className="p-4 space-y-2.5" aria-hidden="true">
                    <div className="flex items-center gap-3">
                      <SkeletonCircle className="w-9 h-9" />
                      <div className="flex-1 space-y-1.5">
                        <Skeleton className="h-4 w-40 max-w-full" />
                        <Skeleton className="h-3 w-20" />
                      </div>
                    </div>
                    <div className="space-y-1.5">
                      <Skeleton className="h-3.5 w-32" />
                      <Skeleton className="h-3 w-44" />
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <Skeleton className="h-10 w-24 rounded-lg" />
                      <div className="flex items-center gap-2">
                        <Skeleton className="w-10 h-10 rounded-lg" />
                        <Skeleton className="w-10 h-10 rounded-lg" />
                        <Skeleton className="w-10 h-10 rounded-lg" />
                      </div>
                    </div>
                  </div>
                ))}
              </SkeletonRegion>
            ) : paginatedCustomers.length === 0 ? (
              <div className="py-12 text-center text-slate-400 text-sm font-semibold">No customer profiles match your search criteria.</div>
            ) : (
              paginatedCustomers.map(cust => {
                const count = Math.max(cust.totalOrders ?? 0, getCustomerOrders(cust).length);
                return (
                  <div key={cust._id || cust.customerId} className="p-4 space-y-2.5">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-9 h-9 rounded-full bg-gradient-to-br from-[#711612] to-[#8B1E1A] text-white font-extrabold flex items-center justify-center text-sm shadow-sm flex-shrink-0">
                        {cust.name ? cust.name.charAt(0).toUpperCase() : 'C'}
                      </div>
                      <div className="min-w-0 flex-1">
                        <button
                          type="button"
                          onClick={() => navigate(`/admin/customers/${encodeURIComponent(cust.customerId || cust._id || '')}`)}
                          dir="auto"
                          className="font-bold text-slate-900 hover:text-[#711612] hover:underline text-sm block truncate text-left max-w-full cursor-pointer"
                          title={`Open Customer Profile: ${cust.name}`}
                        >
                          {cust.name}
                        </button>
                        <span className="inline-flex items-center gap-1 text-xs font-mono font-bold text-[#711612] whitespace-nowrap">
                          <Hash className="w-3 h-3 text-[#D4AF37]" />{cust.customerId}
                        </span>
                      </div>
                      {cust.archived && (
                        <button
                          type="button"
                          disabled={isArchiving}
                          onClick={() => handleArchiveCustomer(cust, 'unarchive')}
                          className="customer-archived-badge min-h-[40px] px-2 rounded-full bg-slate-200 text-slate-700 text-[10px] font-bold uppercase tracking-wider flex-shrink-0"
                          title="Archived: tap to restore"
                        >
                          Archived · <span className="underline normal-case text-[#711612]">Restore</span>
                        </button>
                      )}
                    </div>
                    <div className="text-xs text-slate-600 space-y-0.5">
                      <a href={`tel:${cust.phone}`} className="block font-mono font-bold text-slate-900 hover:underline">{formatPhoneNumber(cust.phone)}</a>
                      {cust.email && <div className="truncate" title={cust.email}>{cust.email}</div>}
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          const keys = customerPhoneKeys(cust);
                          const phones = keys.length ? `&phones=${encodeURIComponent(keys.join(','))}` : '';
                          navigate(`/admin/orders?customerId=${encodeURIComponent(cust.customerId)}${phones}`);
                        }}
                        className="min-h-[40px] px-3 rounded-lg bg-slate-100 text-slate-900 text-xs font-mono font-bold border border-slate-200 inline-flex items-center gap-1.5"
                        title="Click to view all orders for this customer"
                      >
                        <span>{count} Orders</span>
                        <ExternalLink className="w-3 h-3 opacity-50" />
                      </button>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={!!sendingWhatsAppIds[cust._id || cust.customerId]}
                          onClick={() => handleSendCustomerWhatsApp(cust)}
                          style={waOn ? undefined : { display: 'none' }}
                          className="w-10 h-10 flex items-center justify-center rounded-lg bg-[#25D366]/15 hover:bg-[#25D366] text-[#128C7E] hover:text-white border border-[#25D366]/40 transition disabled:opacity-50"
                          title={
                            sendingWhatsAppIds[cust._id || cust.customerId]
                              ? 'Sending account details via WhatsApp...'
                              : `Send Welcome & Account Details via WhatsApp (${formatPhoneNumber(cust.phone)})`
                          }
                          aria-label="Send Account Details via WhatsApp"
                        >
                          {sendingWhatsAppIds[cust._id || cust.customerId] ? (
                            <RefreshCw className="w-4 h-4 animate-spin" />
                          ) : (
                            <WhatsAppIcon className="w-4 h-4" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => navigate(`/admin/customers/${encodeURIComponent(cust.customerId || cust._id || '')}`)}
                          className="w-10 h-10 flex items-center justify-center rounded-lg bg-slate-100 hover:bg-[#711612] text-slate-700 hover:text-white transition"
                          title="Open Customer Profile"
                          aria-label="Open Customer Profile"
                        >
                          <Eye className="w-4 h-4" />
                        </button>
                        <button onClick={() => handleOpenEdit(cust)} className="w-10 h-10 flex items-center justify-center rounded-lg bg-slate-100 hover:bg-[#711612] text-slate-700 hover:text-white transition" title="Edit Customer Info" aria-label="Edit Customer Info">
                          <Edit3 className="w-4 h-4" />
                        </button>
                        <button onClick={() => setDeleteConfirmCust(cust)} className="w-10 h-10 flex items-center justify-center rounded-lg bg-red-50 hover:bg-red-600 text-red-600 hover:text-white transition" title="Delete Customer" aria-label="Delete Customer">
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
          ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-100/80 border-b border-slate-200 text-xs font-extrabold text-slate-700 uppercase tracking-wider">
                  <th className="py-4 px-5">Customer ID</th>
                  <th className="py-4 px-5">Customer Name</th>
                  <th className="py-4 px-5">Phone</th>
                  <th className="py-4 px-5">Email</th>
                  <th className="py-4 px-5">Orders</th>
                  <th className="py-4 px-5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-sm text-slate-800">
                {firstLoad ? (
                  Array.from({ length: ITEMS_PER_PAGE }).map((_, i) => (
                    <tr key={i} aria-hidden="true" data-skeleton="customers-list">
                      <td className="py-4 px-5"><Skeleton className="h-7 w-24 rounded-lg" /></td>
                      <td className="py-4 px-5"><div className="flex items-center gap-3"><SkeletonCircle className="w-9 h-9" /><Skeleton className="h-4 w-36" /></div></td>
                      <td className="py-4 px-5"><Skeleton className="h-4 w-32" /></td>
                      <td className="py-4 px-5"><Skeleton className="h-4 w-40" /></td>
                      <td className="py-4 px-5"><Skeleton className="h-10 w-24 rounded-lg" /></td>
                      <td className="py-4 px-5"><div className="flex items-center justify-end gap-2"><Skeleton className="w-10 h-10 rounded-lg" /><Skeleton className="w-10 h-10 rounded-lg" /><Skeleton className="w-10 h-10 rounded-lg" /></div></td>
                    </tr>
                  ))
                ) : paginatedCustomers.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-12 text-center text-slate-400 text-sm font-semibold">
                      No customer profiles match your search criteria.
                    </td>
                  </tr>
                ) : (
                  paginatedCustomers.map(cust => (
                    <tr key={cust._id || cust.customerId} className="hover:bg-slate-50/80 transition-colors">
                      <td className="py-4 px-5">
                        <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-50 text-[#711612] border border-[#D4AF37]/40 text-xs font-mono font-bold whitespace-nowrap">
                          <Hash className="w-3.5 h-3.5 text-[#D4AF37]" />
                          <span>{cust.customerId}</span>
                        </div>
                      </td>
                      <td className="py-4 px-5">
                        <div className="flex items-center gap-3">
                          <div className="w-9 h-9 rounded-full bg-gradient-to-br from-[#711612] to-[#8B1E1A] text-white font-extrabold flex items-center justify-center text-sm shadow-sm flex-shrink-0">
                            {cust.name ? cust.name.charAt(0).toUpperCase() : 'C'}
                          </div>
                          <div className="min-w-0">
                            <button
                              type="button"
                              onClick={() => navigate(`/admin/customers/${encodeURIComponent(cust.customerId || cust._id || '')}`)}
                              dir="auto"
                              className="font-bold text-slate-900 hover:text-[#711612] hover:underline text-sm sm:text-base block leading-tight truncate max-w-[14rem] text-left cursor-pointer"
                              title={`Open Customer Profile: ${cust.name}`}
                            >
                              {cust.name}
                            </button>
                            {cust.archived && (
                              <span className="customer-archived-badge inline-flex items-center gap-1 mt-1 px-2 py-0.5 rounded-full bg-slate-200 text-slate-700 text-[10px] font-bold uppercase tracking-wider">
                                Archived
                                <button
                                  type="button"
                                  disabled={isArchiving}
                                  onClick={() => handleArchiveCustomer(cust, 'unarchive')}
                                  className="ml-1 underline normal-case font-semibold text-[#711612]"
                                >
                                  Restore
                                </button>
                              </span>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="py-4 px-5 font-mono font-bold text-slate-900 text-sm whitespace-nowrap">
                        <a href={`tel:${cust.phone}`} className="block hover:underline text-slate-900 font-bold">
                          {formatPhoneNumber(cust.phone)}
                        </a>
                        {cust.secondaryPhone && (
                          <a href={`tel:${cust.secondaryPhone}`} className="block hover:underline text-slate-900 font-bold mt-1">
                            {formatPhoneNumber(cust.secondaryPhone)}
                          </a>
                        )}
                      </td>
                      <td className="py-4 px-5 font-medium text-slate-800 text-sm truncate max-w-[220px]">
                        {cust.email || 'N/A'}
                      </td>
                      <td className="py-4 px-5 font-semibold text-slate-800">
                        {(() => {
                          const custOrds = getCustomerOrders(cust);
                          const count = Math.max(cust.totalOrders ?? 0, custOrds.length);
                          return (
                            <button
                              type="button"
                              onClick={() => {
                                const keys = customerPhoneKeys(cust);
                                const phones = keys.length ? `&phones=${encodeURIComponent(keys.join(','))}` : '';
                                navigate(`/admin/orders?customerId=${encodeURIComponent(cust.customerId)}${phones}`);
                              }}
                              className="whitespace-nowrap min-h-[40px] px-3 py-1 rounded-lg bg-slate-100 hover:bg-[#711612]/10 hover:border-[#711612]/30 text-slate-900 hover:text-[#711612] text-xs font-mono font-bold border border-slate-200 transition inline-flex items-center gap-1.5 group cursor-pointer"
                              title="Click to view all orders for this customer"
                            >
                              <span>{count} Orders</span>
                              <ExternalLink className="w-3 h-3 opacity-50 group-hover:opacity-100 transition" />
                            </button>
                          );
                        })()}
                      </td>
                      <td className="py-4 px-5 text-right">
                        <div className="flex items-center justify-end gap-2">
                          <button
                            type="button"
                            disabled={!!sendingWhatsAppIds[cust._id || cust.customerId]}
                            onClick={() => handleSendCustomerWhatsApp(cust)}
                            style={waOn ? undefined : { display: 'none' }}
                            className="w-10 h-10 flex items-center justify-center rounded-lg bg-[#25D366]/15 hover:bg-[#25D366] text-[#128C7E] hover:text-white border border-[#25D366]/40 transition disabled:opacity-50"
                            title={
                              sendingWhatsAppIds[cust._id || cust.customerId]
                                ? 'Sending account details via WhatsApp...'
                                : `Send Welcome & Account Details via WhatsApp (${formatPhoneNumber(cust.phone)})`
                            }
                            aria-label="Send Account Details via WhatsApp"
                          >
                            {sendingWhatsAppIds[cust._id || cust.customerId] ? (
                              <RefreshCw className="w-4 h-4 animate-spin" />
                            ) : (
                              <WhatsAppIcon className="w-4 h-4" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => navigate(`/admin/customers/${encodeURIComponent(cust.customerId || cust._id || '')}`)}
                            className="w-10 h-10 flex items-center justify-center rounded-lg bg-slate-100 hover:bg-[#711612] text-slate-700 hover:text-white transition"
                            title="Open Customer Profile"
                            aria-label="Open Customer Profile"
                          >
                            <Eye className="w-4 h-4" />
                          </button>
                          <button
                            onClick={() => handleOpenEdit(cust)}
                            className="w-10 h-10 flex items-center justify-center rounded-lg bg-slate-100 hover:bg-[#711612] text-slate-700 hover:text-white transition"
                            title="Edit Customer Info"
                          >
                            <Edit3 className="w-4 h-4" />
                          </button>
                          <button
                            onClick={() => setDeleteConfirmCust(cust)}
                            className="w-10 h-10 flex items-center justify-center rounded-lg bg-red-50 hover:bg-red-600 text-red-600 hover:text-white transition"
                            title="Delete Customer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          )}

          {/* Pagination Footer */}
          <div className="bg-slate-50 px-4 py-3 border-t border-slate-200 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-600">
            {firstLoad ? <Skeleton className="h-4 w-64" /> : <div>
              Showing <span className="font-bold text-slate-900">{totalCustomers > 0 ? startIndex + 1 : 0}</span> to{' '}
              <span className="font-bold text-slate-900">{endIndex}</span> of{' '}
              <span className="font-bold text-[#711612] font-mono">{totalCustomers}</span> Registered Customers
              <span className="ml-2 text-slate-400">(Page {currentPage} of {totalPages})</span>
            </div>}

            <div className="flex items-center gap-1.5">
              <button
                onClick={() => setCurrentPage(p => Math.max(p - 1, 1))}
                disabled={currentPage === 1}
                className="px-2.5 py-1.5 rounded-lg border border-slate-300 hover:bg-white text-slate-700 font-medium disabled:opacity-40 disabled:cursor-not-allowed transition flex items-center gap-1"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                <span>Prev</span>
              </button>

              <div className="flex items-center gap-1 font-semibold">
                {Array.from({ length: totalPages }, (_, i) => i + 1).map(page => (
                  <button
                    key={page}
                    onClick={() => setCurrentPage(page)}
                    className={`w-7 h-7 rounded-lg text-xs font-bold transition ${
                      currentPage === page
                        ? 'bg-[#711612] text-white shadow-sm'
                        : 'text-slate-600 hover:bg-slate-200 border border-slate-300'
                    }`}
                  >
                    {page}
                  </button>
                ))}
              </div>

              <button
                onClick={() => setCurrentPage(p => Math.min(p + 1, totalPages))}
                disabled={currentPage === totalPages || totalPages === 0}
                className="px-2.5 py-1.5 rounded-lg border border-slate-300 hover:bg-white text-slate-700 font-medium disabled:opacity-40 disabled:cursor-not-allowed transition flex items-center gap-1"
              >
                <span>Next</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* VIEW CUSTOMER DETAILS MODAL */}
      {viewCustomer && (
        <div 
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-fade-in"
          onClick={() => setViewCustomer(null)}
        >
          <div 
            className="bg-white rounded-2xl max-w-xl w-full shadow-2xl overflow-hidden border border-slate-200 transform transition-all max-h-[90vh] flex flex-col"
            onClick={e => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="p-6 bg-gradient-to-r from-[#711612] via-[#8B1E1A] to-[#57100D] text-white relative flex-shrink-0">
              <button
                onClick={() => setViewCustomer(null)}
                className="absolute top-4 right-4 p-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-white/80 hover:text-white transition"
              >
                <X className="w-5 h-5" />
              </button>

              <div className="flex items-center gap-4">
                <div className="w-14 h-14 rounded-2xl bg-white text-[#711612] font-extrabold text-2xl flex items-center justify-center shadow-lg border border-amber-300/40">
                  {viewCustomer.name ? viewCustomer.name.charAt(0).toUpperCase() : 'C'}
                </div>
                <div>
                  <h2 className="text-xl font-bold text-white font-display leading-snug">
                    {viewCustomer.name}
                  </h2>
                  <div className="inline-flex items-center gap-1 px-2.5 py-0.5 mt-1 rounded-md bg-[#D4AF37] text-slate-950 text-xs font-mono font-bold shadow-sm">
                    <Hash className="w-3.5 h-3.5" />
                    <span>{viewCustomer.customerId}</span>
                  </div>
                </div>
              </div>
            </div>

            {/* Modal Body */}
            <div className="p-6 space-y-5 overflow-y-auto flex-1">
              {/* Contact Info Card */}
              <div className="bg-slate-50 p-4 rounded-xl border border-slate-200 space-y-3 text-sm text-slate-700">
                <div className="flex items-start gap-3">
                  <Phone className="w-4 h-4 text-[#711612] flex-shrink-0 mt-1" />
                  <div className="flex-1">
                    <div className="text-[11px] text-slate-400 uppercase font-semibold">Phone Number</div>
                    <div className="space-y-1 mt-0.5">
                      <a href={`tel:${viewCustomer.phone}`} className="font-bold text-slate-900 font-mono text-base block hover:underline">
                        {formatPhoneNumber(viewCustomer.phone)}
                      </a>
                      {viewCustomer.secondaryPhone && (
                        <a href={`tel:${viewCustomer.secondaryPhone}`} className="font-bold text-slate-900 font-mono text-base block hover:underline">
                          {formatPhoneNumber(viewCustomer.secondaryPhone)}
                        </a>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-3 border-t border-slate-200/60 pt-2.5">
                  <Mail className="w-4 h-4 text-[#711612] flex-shrink-0" />
                  <div className="flex-1">
                    <div className="text-[11px] text-slate-400 uppercase font-semibold">Email Address</div>
                    <div className="font-medium text-slate-800">{viewCustomer.email || 'N/A'}</div>
                  </div>
                </div>

                <div className="flex items-center gap-3 border-t border-slate-200/60 pt-2.5">
                  <Lock className="w-4 h-4 text-[#711612] flex-shrink-0" />
                  <div className="flex-1">
                    <div className="text-[11px] text-slate-400 uppercase font-semibold">Account Password</div>
                    <div className="font-mono font-bold text-slate-800">
                      {viewCustomer.accountPassword || (
                        <span className="font-sans font-normal text-xs text-slate-400">
                          Auto-generated automatically when you click WhatsApp
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex items-start gap-3 border-t border-slate-200/60 pt-2.5">
                  <MapPin className="w-4 h-4 text-[#711612] flex-shrink-0 mt-0.5" />
                  <div className="flex-1">
                    <div className="text-[11px] text-slate-400 uppercase font-semibold">Delivery Address</div>
                    <div className="font-medium text-slate-800 leading-snug">{viewCustomer.address}</div>
                  </div>
                </div>
              </div>

              {/* Notes */}
              {viewCustomer.notes && (
                <div className="p-3.5 bg-amber-50 rounded-xl border border-amber-200 text-xs text-slate-800 flex items-start gap-2.5">
                  <Tag className="w-4 h-4 text-[#711612] flex-shrink-0 mt-0.5" />
                  <div>
                    <span className="font-bold text-[#711612] block text-[11px] uppercase tracking-wide">Customer Notes</span>
                    <p className="mt-0.5 text-slate-700">{viewCustomer.notes}</p>
                  </div>
                </div>
              )}

              {/* Activity Stats & Orders List */}
              {(() => {
                const custOrds = getCustomerOrders(viewCustomer);
                const totalCount = Math.max(viewCustomer.totalOrders ?? 0, custOrds.length);
                return (
                  <>
                    <div className="grid grid-cols-2 gap-3 pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          const cid = viewCustomer.customerId || viewCustomer._id || '';
                          const keys = customerPhoneKeys(viewCustomer);
                          const phones = keys.length ? `&phones=${encodeURIComponent(keys.join(','))}` : '';
                          setViewCustomer(null);
                          navigate(`/admin/orders?customerId=${encodeURIComponent(cid)}${phones}`);
                        }}
                        className="bg-slate-50 hover:bg-amber-50/70 p-3.5 rounded-xl border border-slate-200 hover:border-[#711612]/40 text-center transition group shadow-sm hover:shadow cursor-pointer block w-full text-left sm:text-center"
                        title="Click to view all orders for this customer in Orders page"
                      >
                        <div className="flex items-center justify-center gap-1.5 text-[#711612] mb-1">
                          <ShoppingBag className="w-5 h-5 group-hover:scale-110 transition-transform" />
                          <ExternalLink className="w-3.5 h-3.5 opacity-60 group-hover:opacity-100 transition-opacity" />
                        </div>
                        <div className="text-lg font-bold text-slate-900 font-mono text-center group-hover:text-[#711612]">
                          {totalCount}
                        </div>
                        <div className="text-[11px] text-slate-600 font-bold uppercase group-hover:text-[#711612] flex items-center justify-center gap-1">
                          <span>Total Orders</span>
                          <ArrowRight className="w-3 h-3 group-hover:translate-x-0.5 transition-transform" />
                        </div>
                        <div className="text-[10px] text-amber-800 font-semibold mt-0.5 text-center">Click to view all →</div>
                      </button>

                      <div className="bg-slate-50 p-3.5 rounded-xl border border-slate-200 text-center flex flex-col items-center justify-center">
                        <span className="text-base font-bold text-[#711612] block mb-1">$</span>
                        <div className="text-sm font-bold text-[#711612] font-mono">
                          {formatPriceWithIqd(viewCustomer.totalSpent || 0).combinedStr}
                        </div>
                        <div className="text-[11px] text-slate-500 font-medium uppercase mt-0.5">Total Spent</div>
                      </div>
                    </div>

                    {/* Customer Orders Section */}
                    <div className="space-y-3 pt-3 border-t border-slate-200">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <Package className="w-4 h-4 text-[#711612]" />
                          <span className="text-xs font-bold text-slate-800 uppercase tracking-wider">
                            Orders for {viewCustomer.name} ({custOrds.length})
                          </span>
                        </div>
                        {custOrds.length > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              const cid = viewCustomer.customerId || viewCustomer._id || '';
                              const keys = customerPhoneKeys(viewCustomer);
                              const phones = keys.length ? `&phones=${encodeURIComponent(keys.join(','))}` : '';
                              setViewCustomer(null);
                              navigate(`/admin/orders?customerId=${encodeURIComponent(cid)}${phones}`);
                            }}
                            className="text-xs font-bold text-[#711612] hover:underline flex items-center gap-1"
                          >
                            <span>View All in Orders</span>
                            <ArrowRight className="w-3 h-3" />
                          </button>
                        )}
                      </div>

                      {custOrds.length > 0 ? (
                        <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                          {custOrds.map(order => (
                            <div
                              key={order._id || order.orderId}
                              onClick={() => {
                                setViewCustomer(null);
                                navigate(`/admin/orders?orderId=${encodeURIComponent(order.orderId)}`);
                              }}
                              className="p-3 bg-white hover:bg-amber-50/50 rounded-xl border border-slate-200 hover:border-[#711612]/40 transition shadow-sm hover:shadow flex items-center justify-between gap-3 cursor-pointer group"
                              title={`Click to open order details for #${order.orderId}`}
                            >
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-2">
                                  <span className="font-mono font-bold text-xs text-[#711612] group-hover:underline">
                                    #{order.orderId}
                                  </span>
                                  <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                                    order.status === 'Arrived'
                                      ? 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                                      : order.status === 'In Office'
                                      ? 'bg-blue-100 text-blue-800 border border-blue-200'
                                      : 'bg-amber-100 text-amber-800 border border-amber-200'
                                  }`}>
                                    {order.status}
                                  </span>
                                </div>
                                <div className="text-xs font-semibold text-slate-800 truncate mt-1">
                                  {order.productName}
                                </div>
                                <div className="text-[11px] text-slate-400 mt-0.5">
                                  {order.createdAt ? new Date(order.createdAt).toLocaleDateString() : 'Recent'} • Qty: {order.quantity}
                                </div>
                              </div>

                              <div className="text-right flex-shrink-0 flex items-center gap-2.5">
                                <div className="text-xs font-bold text-slate-900 font-mono">
                                  {formatPriceWithIqd(order.totalPrice || 0).combinedStr}
                                </div>
                                <div className="p-1.5 rounded-lg bg-slate-100 group-hover:bg-[#711612] text-slate-600 group-hover:text-white transition">
                                  <Eye className="w-3.5 h-3.5" />
                                </div>
                              </div>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <div className="p-4 bg-slate-50 rounded-xl border border-dashed border-slate-200 text-center text-xs text-slate-500 space-y-1">
                          <p className="font-medium text-slate-700">No registered orders found for this customer.</p>
                          <button
                            type="button"
                            onClick={() => {
                              const cid = viewCustomer.customerId || viewCustomer._id || '';
                              setViewCustomer(null);
                              navigate(`/admin/add-order?customerId=${encodeURIComponent(cid)}`);
                            }}
                            className="text-xs font-bold text-[#711612] hover:underline"
                          >
                            + Create order for {viewCustomer.name}
                          </button>
                        </div>
                      )}
                    </div>
                  </>
                );
              })()}
            </div>

            {/* Modal Footer */}
            <div className="p-4 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => {
                  const cid = viewCustomer.customerId || viewCustomer._id || '';
                  setViewCustomer(null);
                  navigate(`/admin/add-order?customerId=${encodeURIComponent(cid)}`);
                }}
                className="px-4 py-2 rounded-xl text-xs font-bold text-white bg-[#711612] hover:bg-[#57100d] transition inline-flex items-center gap-1.5 shadow-sm border border-[#D4AF37]/30"
              >
                <ShoppingBag className="w-3.5 h-3.5" />
                <span>Add New Order</span>
              </button>
              <button
                type="button"
                disabled={!!sendingWhatsAppIds[viewCustomer._id || viewCustomer.customerId]}
                onClick={() => handleSendCustomerWhatsApp(viewCustomer)}
                style={waOn ? undefined : { display: 'none' }}
                className="px-4 py-2 rounded-xl text-xs font-bold text-white bg-[#25D366] hover:bg-[#1ebe5d] transition inline-flex items-center gap-1.5 disabled:opacity-50"
              >
                {sendingWhatsAppIds[viewCustomer._id || viewCustomer.customerId] ? (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <WhatsAppIcon className="w-3.5 h-3.5" />
                )}
                <span>Send Details via WhatsApp</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = viewCustomer;
                  setViewCustomer(null);
                  handleOpenEdit(target);
                }}
                className="px-4 py-2 rounded-xl text-xs font-bold text-amber-900 bg-amber-100 hover:bg-amber-200 transition inline-flex items-center gap-1.5"
              >
                <Edit3 className="w-3.5 h-3.5" />
                <span>Edit Profile</span>
              </button>
              <button
                type="button"
                onClick={() => setViewCustomer(null)}
                className="px-4 py-2 rounded-xl text-xs font-bold text-slate-700 bg-slate-200 hover:bg-slate-300 transition"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* EDIT CUSTOMER MODAL */}
      {editCustomer && (
        <div 
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-fade-in"
          onClick={() => setEditCustomer(null)}
        >
          <div 
            className="bg-white rounded-2xl max-w-lg w-full shadow-2xl overflow-hidden border border-slate-200 transform transition-all"
            onClick={e => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="p-5 bg-slate-900 text-white flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <Edit3 className="w-5 h-5 text-[#D4AF37]" />
                <h2 className="text-lg font-bold text-white font-display">Edit Customer Profile</h2>
                <span className="px-2 py-0.5 bg-amber-500/20 text-[#D4AF37] border border-[#D4AF37]/30 text-xs font-mono font-bold rounded">
                  {editCustomer.customerId}
                </span>
              </div>
              <button
                onClick={() => setEditCustomer(null)}
                className="p-1 rounded-lg hover:bg-white/10 text-slate-400 hover:text-white transition"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {saveSuccess ? (
              <div className="p-8 text-center space-y-3">
                <CheckCircle className="w-12 h-12 text-emerald-500 mx-auto animate-bounce" />
                <h3 className="text-lg font-bold text-slate-800">{saveSuccess}</h3>
              </div>
            ) : (
              <form onSubmit={handleSaveEdit} className="p-6 space-y-4">
                {editError && (
                  <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-red-700 text-xs font-semibold animate-fade-in flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 text-red-500 flex-shrink-0" />
                    <span>{editError}</span>
                  </div>
                )}

                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase mb-1">
                    Full Name <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={editForm.name}
                    onChange={e => setEditForm({ ...editForm, name: e.target.value })}
                    className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-xl focus:border-[#711612] focus:ring-2 focus:ring-[#711612]/20"
                    placeholder=""
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 uppercase mb-1">
                      Phone Number <span className="text-red-500">*</span>
                    </label>
                    <input
                      type="text"
                      required
                      value={editForm.phone}
                      onChange={e => setEditForm({ ...editForm, phone: formatPhoneNumber(e.target.value) })}
                      className={`w-full px-3.5 py-2 text-sm border rounded-xl focus:ring-2 focus:ring-[#711612]/20 font-mono ${
                        isEditDuplicatePhone() || isEditInvalidPrimaryPhone() ? 'border-red-500 bg-red-50/30' : 'border-slate-300 focus:border-[#711612]'
                      }`}
                      placeholder="0770 111 1111"
                    />
                    {isEditInvalidPrimaryPhone() && (
                      <p className="text-[11px] font-semibold text-red-600 mt-1">
                        ⚠️ Must be at least 10-11 digits.
                      </p>
                    )}
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-700 uppercase mb-1">
                      Email Address
                    </label>
                    <input
                      type="email"
                      value={editForm.email}
                      onChange={e => setEditForm({ ...editForm, email: e.target.value })}
                      className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-xl focus:border-[#711612] focus:ring-2 focus:ring-[#711612]/20"
                      placeholder=""
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase mb-1">
                    Second Phone Number <span className="text-xs font-normal text-slate-400">(Optional)</span>
                  </label>
                  <input
                    type="text"
                    value={editForm.secondaryPhone}
                    onChange={e => setEditForm({ ...editForm, secondaryPhone: formatPhoneNumber(e.target.value) })}
                    className={`w-full px-3.5 py-2 text-sm border rounded-xl focus:ring-2 focus:ring-[#711612]/20 font-mono ${
                      isEditDuplicatePhone() || isEditInvalidSecondaryPhone() ? 'border-red-500 bg-red-50/30' : 'border-slate-300 focus:border-[#711612]'
                    }`}
                    placeholder="0770 111 1111"
                  />
                  {isEditInvalidSecondaryPhone() && (
                    <p className="text-[11px] font-semibold text-red-600 mt-1">
                      ⚠️ Secondary phone must be at least 10-11 digits.
                    </p>
                  )}
                  {isEditDuplicatePhone() && (
                    <p className="text-xs font-semibold text-red-600 mt-1 flex items-center gap-1">
                      <span>⚠️ Primary and secondary phone numbers cannot be the same.</span>
                    </p>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase mb-1">
                    Delivery Address <span className="text-red-500">*</span>
                  </label>
                  <textarea
                    required
                    rows={2}
                    value={editForm.address}
                    onChange={e => setEditForm({ ...editForm, address: e.target.value })}
                    className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-xl focus:border-[#711612] focus:ring-2 focus:ring-[#711612]/20"
                    placeholder=""
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase mb-1">
                    Account Password <span className="text-xs font-normal text-slate-400 normal-case">(Optional — synced to login & WhatsApp)</span>
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={editForm.accountPassword}
                      onChange={e => setEditForm({ ...editForm, accountPassword: e.target.value })}
                      className="flex-1 px-3.5 py-2 text-sm font-mono border border-slate-300 rounded-xl focus:border-[#711612] focus:ring-2 focus:ring-[#711612]/20"
                      placeholder="Leave blank to keep existing password"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
                        let pw = 'OC';
                        for (let i = 0; i < 6; i++) pw += chars[Math.floor(Math.random() * chars.length)];
                        setEditForm({ ...editForm, accountPassword: pw });
                      }}
                      className="px-3 py-2 rounded-xl text-xs font-bold text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-300 inline-flex items-center gap-1 transition flex-shrink-0"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Generate</span>
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase mb-1">
                    Notes & Tags
                  </label>
                  <input
                    type="text"
                    value={editForm.notes}
                    onChange={e => setEditForm({ ...editForm, notes: e.target.value })}
                    className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-xl focus:border-[#711612] focus:ring-2 focus:ring-[#711612]/20"
                    placeholder="e.g. VIP Customer, Regular Buyer"
                  />
                </div>

                <div className="pt-3 border-t border-slate-200 flex items-center justify-end gap-3">
                  <button
                    type="button"
                    onClick={() => setEditCustomer(null)}
                    className="px-4 py-2.5 rounded-xl text-xs font-bold text-slate-600 bg-slate-100 hover:bg-slate-200 transition"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isSaving || isEditDuplicatePhone()}
                    className="px-5 py-2.5 rounded-xl text-xs font-bold text-white bg-gradient-to-r from-[#711612] to-[#8B1E1A] hover:from-[#8B1E1A] hover:to-[#711612] transition shadow flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {isSaving ? (
                      <>
                        <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                        <span>Saving...</span>
                      </>
                    ) : (
                      <>
                        <Save className="w-3.5 h-3.5 text-[#D4AF37]" />
                        <span>Save Changes</span>
                      </>
                    )}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* WhatsApp Connect Modal (if linked device is disconnected) */}
      <WhatsAppConnectModal
        isOpen={showWaConnectModal}
        pendingNote={
          pendingWaCustomer
            ? `After linking your phone, welcome & account details for ${pendingWaCustomer.name} (#${pendingWaCustomer.customerId}) will be sent automatically.`
            : undefined
        }
        onClose={() => {
          setShowWaConnectModal(false);
          setPendingWaCustomer(null);
        }}
        onConnected={() => {
          setShowWaConnectModal(false);
          const queued = pendingWaCustomer;
          setPendingWaCustomer(null);
          if (queued) {
            void handleSendCustomerWhatsApp(queued);
          }
        }}
      />

      {/* First Step Confirmation Modal for Delete */}
      <ConfirmModal
        isOpen={!!deleteConfirmCust}
        title="Delete Customer Profile"
        message={deleteConfirmCust ? `Are you sure you want to delete customer ${deleteConfirmCust.name} (${deleteConfirmCust.customerId})?` : ''}
        confirmText="Delete Customer"
        cancelText="Cancel"
        type="danger"
        onConfirm={() => {
          const target = deleteConfirmCust;
          setDeleteConfirmCust(null);
          setSecondConfirmCust(target);
        }}
        onCancel={() => setDeleteConfirmCust(null)}
      />

      {/* Second Step Final Confirmation Modal */}
      <ConfirmModal
        isOpen={!!secondConfirmCust}
        title="⚠️ Final Confirmation Required"
        message={secondConfirmCust ? `Are you REALLY sure you want to delete customer ${secondConfirmCust.name} (${secondConfirmCust.customerId})? This profile will be permanently deleted and accounts connected to this Customer ID will be disconnected. Customers with orders cannot be deleted (you can archive them instead). This action CANNOT be undone.` : ''}
        confirmText="Yes, Permanently Delete"
        cancelText="Cancel"
        type="danger"
        isLoading={isDeleting}
        onConfirm={() => secondConfirmCust && handleDeleteCustomer(secondConfirmCust)}
        onCancel={() => setSecondConfirmCust(null)}
      />

      {/* Delete refused (orders attached): archive instead */}
      <ConfirmModal
        isOpen={!!archiveOffer}
        title="Customer Has Orders"
        message={archiveOffer ? `${archiveOffer.message} Archiving keeps ${archiveOffer.cust.name} (${archiveOffer.cust.customerId}), the orders and the connected accounts, and marks the customer as archived.` : ''}
        confirmText="Archive Customer"
        cancelText="Keep as is"
        type="warning"
        isLoading={isArchiving}
        onConfirm={() => archiveOffer && handleArchiveCustomer(archiveOffer.cust, 'archive')}
        onCancel={() => setArchiveOffer(null)}
      />
    </AdminLayout>
  );
};


