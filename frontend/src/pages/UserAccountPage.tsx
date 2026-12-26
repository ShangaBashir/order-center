import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import {
  User, Hash, Package, ShieldCheck,
  LogOut, ArrowRight, Check, Copy, Sparkles,
  Clock, Truck, AlertCircle, CheckCircle2,
  X, MapPin, Search, ExternalLink,
  MessageCircle, Lock, Plus, Pencil, FileText, Download, Stamp, PenTool
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { orderApi, linkRequestApi, invoiceApi, LinkRequestInfo } from '../api';
import { LinkRequestStatus } from '../components/LinkRequestStatus';
import { AdminInvoice, AdminOrder, Customer } from '../types';
import { formatPhoneNumber, formatOrderPrice, normalizeDigits } from '../utils/formatters';
import { useLocalDates, historyNote } from '../utils/localDates';
import { fmt, statusLabel, placeLabel, waLink } from '../utils/customerText';
import { OrderProgressStepper, getProgressStepIndex } from '../components/OrderProgressStepper';
import { LogoutModal } from '../components/LogoutModal';
import { useRealtimeOrders } from '../utils/realtime';
import { useLanguage } from '../context/LanguageContext';
import { accessErrorText } from '../utils/accessError';
import { safeUrl } from '../utils/safeUrl';
import { useFeature, useFeatureFlags } from '../context/FeatureFlagsContext';
import { Skeleton, SkeletonRegion, SkeletonStepper } from '../components/skeleton';

/** One My Orders card as a skeleton: id + status pill, photo + name + price, the stepper, dates + links. */
const OrderCardSkeleton: React.FC = () => (
  <div aria-hidden="true" className="p-4 rounded-xl border border-slate-200 bg-white space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex items-center gap-2">
        <Skeleton className="h-3.5 w-24" />
        <Skeleton className="h-5 w-20 rounded" />
      </div>
      <Skeleton className="h-5 w-24 rounded-full" />
    </div>
    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-1">
      <div className="flex items-center gap-2 min-w-0">
        <Skeleton className="w-10 h-10 rounded-lg flex-shrink-0" />
        <div className="space-y-1.5">
          <Skeleton className="h-3.5 w-44 max-w-full" />
          <Skeleton className="h-3 w-32" />
        </div>
      </div>
      <Skeleton className="h-4 w-20" />
    </div>
    <div className="pt-2"><SkeletonStepper variant="compact" /></div>
    <div className="flex flex-wrap items-center justify-between pt-2 border-t border-slate-100 gap-2">
      <Skeleton className="h-3 w-36" />
      <div className="flex items-center gap-3">
        <Skeleton className="h-3 w-12" />
        <Skeleton className="h-3 w-20" />
      </div>
    </div>
  </div>
);

/** The Customer ID side card / link-request status as a skeleton (same frame as the real card). */
const SideCardSkeleton: React.FC<{ verified: boolean }> = ({ verified }) => (
  <SkeletonRegion
    name="account-customer-card"
    className={verified
      ? 'rounded-2xl bg-gradient-to-br from-amber-50 via-white to-amber-100/40 p-5 border border-[#D4AF37]/60 shadow-sm space-y-4'
      : 'rounded-2xl bg-white p-5 border-2 border-dashed border-[#D4AF37]/70 shadow-sm space-y-4'}
  >
    <div aria-hidden="true" className="space-y-4">
      <div className="flex items-center justify-between">
        <Skeleton tone={verified ? 'gold' : undefined} className="h-3.5 w-28" />
        <Skeleton tone={verified ? 'gold' : undefined} className="h-5 w-16 rounded" />
      </div>
      {verified ? (
        <Skeleton tone="gold" className="h-[66px] w-full rounded-xl" />
      ) : (
        <div className="p-3.5 rounded-xl border border-slate-200 space-y-2">
          <Skeleton className="h-4 w-36" />
          <Skeleton className="h-3 w-full" />
          <Skeleton className="h-3 w-2/3" />
        </div>
      )}
      <div className="space-y-1.5">
        <Skeleton tone={verified ? 'gold' : undefined} className="h-3 w-full" />
        <Skeleton tone={verified ? 'gold' : undefined} className="h-3 w-3/4" />
      </div>
      <Skeleton tone={verified ? 'gold' : undefined} className="h-10 w-full rounded-xl" />
    </div>
  </SkeletonRegion>
);

export const UserAccountPage: React.FC = () => {
  const { user, isAuthenticated, logout, linkCustomerId, loading, updateCurrentUser } = useAuth();
  const { t } = useLanguage();
  const { date: formatDisplayDate, dateTime: formatDateTime } = useLocalDates();
  const navigate = useNavigate();

  const [orders, setOrders] = useState<AdminOrder[]>([]);
  const [loadingOrders, setLoadingOrders] = useState(true);
  const [myInvoices, setMyInvoices] = useState<AdminInvoice[]>([]);
  const [loadingInvoices, setLoadingInvoices] = useState(false);
  const [downloadingInvoiceId, setDownloadingInvoiceId] = useState<string | null>(null);
  const [invoiceDownloadError, setInvoiceDownloadError] = useState('');
  const [copiedId, setCopiedId] = useState(false);
  const [showLogoutModal, setShowLogoutModal] = useState(false);

  // "Add order by Order ID"
  const [claimId, setClaimId] = useState('');
  const [claiming, setClaiming] = useState(false);
  const [claimError, setClaimError] = useState('');
  const [claimSuccess, setClaimSuccess] = useState('');

  // Customer Linking Modal & State
  const [showBecomeCustomerModal, setShowBecomeCustomerModal] = useState(false);
  const [inputCustomerId, setInputCustomerId] = useState('');
  const [linkingLoading, setLinkingLoading] = useState(false);
  const [linkError, setLinkError] = useState('');
  const [linkSuccess, setLinkSuccess] = useState('');
  const [linkedCustomer, setLinkedCustomer] = useState<Customer | null>(null);
  // Customer ID request waiting for admin approval (switch customerLinkApproval)
  const [linkRequest, setLinkRequest] = useState<LinkRequestInfo | null>(null);
  const [linkApprovalOn, setLinkApprovalOn] = useState(false);
  // First answers from the server: until they arrive the account parts show skeletons (the saved
  // login can be out of date, e.g. a Customer ID connected on another device)
  const [meLoaded, setMeLoaded] = useState(false);
  const [linkRequestLoaded, setLinkRequestLoaded] = useState(false);

  // Orders Filter & Search: Support all 5 approved lifecycle statuses
  type CustomerOrderStatusTab = 'All' | 'Purchased' | 'Received in Warehouse' | 'Dispatched from Warehouse' | 'Arrived' | 'Done' | 'Canceled';
  const [statusFilter, setStatusFilter] = useState<CustomerOrderStatusTab>('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedOrderDetails, setSelectedOrderDetails] = useState<AdminOrder | null>(null);

  // Redirect if not logged in (wait until the saved login has been read)
  useEffect(() => {
    if (!loading && !isAuthenticated) {
      navigate('/login');
    }
  }, [loading, isAuthenticated, navigate]);

  // Load the account and the linked customer record fresh from the server. The saved login in
  // localStorage can be old (e.g. a phone changed since sign-in), so the screen never relies on it alone.
  // (The customers list is admin-only, so it cannot be used here.)
  const refreshFromServer = useCallback(async () => {
    try {
      const me = await orderApi.getMe();
      if (me?.user) {
        updateCurrentUser({ ...me.user });
      }
      setLinkedCustomer(me?.customer ? (me.customer as Customer) : null);
    } catch (e) {
      console.warn('Could not refresh account details:', e);
    } finally {
      setMeLoaded(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!loading && isAuthenticated) {
      refreshFromServer();
    }
  }, [loading, isAuthenticated, user?.customerId, refreshFromServer]);

  // Load authorized customer's own invoices for "My Invoices" PDF download
  useEffect(() => {
    if (loading || !isAuthenticated || !user?.customerId) {
      setMyInvoices([]);
      return;
    }
    let cancelled = false;
    setLoadingInvoices(true);
    invoiceApi
      .getMyInvoices()
      .then((list) => {
        if (!cancelled) setMyInvoices(Array.isArray(list) ? list : []);
      })
      .catch(() => {
        if (!cancelled) setMyInvoices([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingInvoices(false);
      });
    return () => {
      cancelled = true;
    };
  }, [loading, isAuthenticated, user?.customerId]);

  const handleDownloadMyInvoice = async (inv: AdminInvoice) => {
    const key = inv._id || inv.invoiceId;
    if (!key || downloadingInvoiceId) return;
    setDownloadingInvoiceId(key);
    setInvoiceDownloadError('');
    try {
      await invoiceApi.downloadMyInvoicePdf(key, inv.invoiceId);
    } catch (err: any) {
      setInvoiceDownloadError(err?.message || 'Could not download invoice PDF.');
    } finally {
      setDownloadingInvoiceId(null);
    }
  };

  // The own Customer ID request; while it waits, check every 15 seconds so an approval shows up
  const loadLinkRequest = useCallback(async () => {
    try {
      const r = await linkRequestApi.getMine();
      const req = r.enabled ? r.request : null;
      setLinkApprovalOn(!!r.enabled);
      setLinkRequest(req);
      if (req?.status === 'approved') refreshFromServer();
    } catch (e) {
      console.warn('Could not load the Customer ID request:', e);
    } finally {
      setLinkRequestLoaded(true);
    }
  }, [refreshFromServer]);

  useEffect(() => {
    if (loading || !isAuthenticated) return;
    loadLinkRequest();
  }, [loading, isAuthenticated, user?.customerId, loadLinkRequest]);

  useEffect(() => {
    if (linkRequest?.status !== 'pending') return;
    const interval = setInterval(loadLinkRequest, 15000);
    return () => clearInterval(interval);
  }, [linkRequest?.status, loadLinkRequest]);

  const cancelLinkRequest = async () => {
    await linkRequestApi.cancelMine();
    setLinkRequest(null);
  };

  const openLinkModal = () => {
    setShowBecomeCustomerModal(true);
    setLinkError('');
    setLinkSuccess('');
    setInputCustomerId('');
  };

  // Edit name and phone
  const [editingProfile, setEditingProfile] = useState(false);
  // Switches: Admin -> Settings -> Website sections -> customerProfileEdit / addOrderByOrderId
  const profileEditOn = useFeature('customerProfileEdit');
  const { reload: reloadFeatureFlags } = useFeatureFlags();
  const claimOn = useFeature('addOrderByOrderId');
  const [profileForm, setProfileForm] = useState({ name: '', phone: '' });
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileError, setProfileError] = useState('');
  const [profileSuccess, setProfileSuccess] = useState('');

  const openProfileEdit = () => {
    setProfileForm({ name: user?.name || '', phone: formatPhoneNumber(user?.phone || '') });
    setProfileError('');
    setProfileSuccess('');
    setEditingProfile(true);
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setProfileError('');
    setProfileSuccess('');

    const name = profileForm.name.trim();
    // Arabic / Persian digits typed on a phone keyboard count as normal digits
    const phone = normalizeDigits(profileForm.phone).trim();
    if (!name) {
      setProfileError(t('account.err.name'));
      return;
    }
    if (/[^\d\s+\-().]/.test(phone)) {
      setProfileError(t('account.err.phoneChars'));
      return;
    }
    const digits = phone.replace(/\D/g, '');
    if (digits.length < 10 || digits.length > 15) {
      setProfileError(t('account.err.phone'));
      return;
    }

    setProfileSaving(true);
    try {
      const res = await orderApi.updateProfile({ name, phone });
      updateCurrentUser(res.user, res.token);
      if (res.customer !== undefined) setLinkedCustomer(res.customer ? (res.customer as Customer) : null);
      setProfileSuccess(t('account.saved'));
      setEditingProfile(false);
    } catch (err: any) {
      // Switched off by the owner while this page was open: refresh the switches so the form closes
      if (err?.code === 'FEATURE_DISABLED') { setEditingProfile(false); reloadFeatureFlags(); }
      setProfileError(err?.message || t('account.err.save'));
    } finally {
      setProfileSaving(false);
    }
  };

  // Load user orders: ONLY for verified customers with an active Customer ID
  const fetchUserOrders = useCallback(async (silent = false) => {
    // Standard Users have NO access to orders or order statuses
    if (!user || !user.isCustomer || !user.customerId) {
      setOrders([]);
      setLoadingOrders(false);
      return;
    }

    try {
      if (!silent) setLoadingOrders(true);
      // The server applies the ownership rule (orders attached to this Customer ID, plus orders added
      // with "Add order by Order ID"); the page must not filter them again or added orders disappear.
      const userOrders = await orderApi.getMyOrders();
      setOrders(userOrders);
    } catch (err) {
      console.error('Failed to load user orders:', err);
    } finally {
      if (!silent) setLoadingOrders(false);
    }
  }, [user]);

  useEffect(() => {
    if (isAuthenticated && user?.isCustomer && user?.customerId) {
      fetchUserOrders(false);
    } else {
      setOrders([]);
      setLoadingOrders(false);
    }
  }, [isAuthenticated, user?.isCustomer, user?.customerId, fetchUserOrders]);

  // Real-time event listener for live order changes from admin dashboard (only for verified customers)
  useRealtimeOrders(() => {
    if (user?.isCustomer && user?.customerId) {
      fetchUserOrders(true);
    }
  });

  // Background fallback polling every 4 seconds for live updates (only for verified customers)
  useEffect(() => {
    if (!isAuthenticated || !user?.isCustomer || !user?.customerId) return;
    const interval = setInterval(() => {
      fetchUserOrders(true);
    }, 4000);
    return () => clearInterval(interval);
  }, [isAuthenticated, user?.isCustomer, user?.customerId, fetchUserOrders]);

  const handleCopyId = () => {
    if (user?.customerId) {
      navigator.clipboard.writeText(user.customerId);
      setCopiedId(true);
      setTimeout(() => setCopiedId(false), 2000);
    }
  };

  const handleClaimOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    const id = claimId.trim();
    if (claiming) return;
    if (!id) {
      setClaimError(t('access.CLAIM_EMPTY'));
      return;
    }
    try {
      setClaiming(true);
      setClaimError('');
      setClaimSuccess('');
      const res = await orderApi.claimOrder(id);
      setClaimSuccess(res?.message === 'This order is already in your account.' ? t('claim.already') : t('claim.added'));
      setClaimId('');
      await fetchUserOrders(true);
    } catch (err: any) {
      if (err?.code === 'FEATURE_DISABLED') reloadFeatureFlags();
      setClaimError(accessErrorText(err, t, t('account.claimError')));
    } finally {
      setClaiming(false);
    }
  };

  const handleConfirmLogout = () => {
    logout();
    setShowLogoutModal(false);
    navigate('/');
  };

  // Submit Customer ID
  const handleLinkCustomerSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanId = inputCustomerId.trim().toUpperCase();
    if (!cleanId) {
      setLinkError(t('acct.modal.empty'));
      return;
    }

    setLinkingLoading(true);
    setLinkError('');
    setLinkSuccess('');

    try {
      const res = await linkCustomerId(cleanId);
      if (!res.token) {
        // Approval switch ON: the request waits for Order Center
        if (res.request) setLinkRequest(res.request);
        setLinkSuccess(t('link.sent'));
        setTimeout(() => {
          setShowBecomeCustomerModal(false);
          setLinkSuccess('');
          setInputCustomerId('');
        }, 2500);
        return;
      }
      if (res.customer) {
        setLinkedCustomer(res.customer);
      }
      setLinkSuccess(fmt(t('acct.modal.linked'), { id: cleanId }));
      fetchUserOrders(true);

      setTimeout(() => {
        setShowBecomeCustomerModal(false);
        setLinkSuccess('');
        setInputCustomerId('');
      }, 1000);
    } catch (err: any) {
      if (err?.request) setLinkRequest(err.request);
      const key = err?.code ? `link.${err.code}` : '';
      const translated = key ? t(key) : '';
      setLinkError((translated && translated !== key ? translated : '') || err.message || fmt(t('acct.modal.notFound'), { id: cleanId }));
    } finally {
      setLinkingLoading(false);
    }
  };

  // Filtered & Searched Orders
  const filteredOrders = useMemo(() => {
    return orders.filter(ord => {
      // Status filter
      if (statusFilter !== 'All') {
        const s = (ord.status || '') as string;
        if (statusFilter === 'Purchased' && s !== 'Purchased') return false;
        if (statusFilter === 'Received in Warehouse' && s !== 'Received in Warehouse' && s !== 'In Office') return false;
        if (statusFilter === 'Dispatched from Warehouse' && s !== 'Dispatched from Warehouse') return false;
        if (statusFilter === 'Arrived' && s !== 'Arrived') return false;
        if (statusFilter === 'Done' && s !== 'Done') return false;
        if (statusFilter === 'Canceled' && getProgressStepIndex(s) !== -1) return false;
      }

      // Search query
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        const matchesOrderId = (ord.orderId || '').toLowerCase().includes(q);
        const matchesTracking = (ord.trackingNumber || '').toLowerCase().includes(q);
        const matchesProduct = (ord.productName || '').toLowerCase().includes(q);
        return matchesOrderId || matchesTracking || matchesProduct;
      }

      return true;
    });
  }, [orders, statusFilter, searchQuery]);

  // Status counts for all 5 lifecycle statuses
  const orderCounts = useMemo(() => {
    return {
      all: orders.length,
      purchased: orders.filter(o => o.status === 'Purchased').length,
      received: orders.filter(o => o.status === 'Received in Warehouse' || o.status === 'In Office').length,
      dispatched: orders.filter(o => o.status === 'Dispatched from Warehouse').length,
      arrived: orders.filter(o => o.status === 'Arrived').length,
      done: orders.filter(o => o.status === 'Done').length,
      canceled: orders.filter(o => getProgressStepIndex(o.status) === -1).length,
    };
  }, [orders]);

  if (!user) {
    // The saved login is still being read: the page frame as a skeleton (never a blank page)
    return loading ? (
      <div className="min-h-screen bg-[#F7F6F4] pt-28 pb-20 px-4 sm:px-6 lg:px-8">
        <SkeletonRegion name="account-page" className="max-w-5xl mx-auto space-y-6">
          <div aria-hidden="true" className="space-y-2"><Skeleton className="h-8 w-48" /><Skeleton className="h-3 w-64" /></div>
          <Skeleton className="h-[220px] sm:h-[190px] w-full rounded-3xl" />
          <div aria-hidden="true" className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <Skeleton className="h-64 rounded-2xl" />
            <Skeleton className="lg:col-span-2 h-64 rounded-2xl" />
          </div>
        </SkeletonRegion>
      </div>
    ) : null;
  }

  const userInitial = user.name ? user.name.charAt(0).toUpperCase() : 'U';
  const isVerifiedCustomer = Boolean(user.isCustomer && user.customerId);
  // Side card / link status: wait for the account refresh (and, for non-customers, the link request)
  const sideCardLoading = !meLoaded || (!isVerifiedCustomer && !linkRequestLoaded);


  const getCustomerBadgeClass = (status: string) => {
    const lower = (status || '').toLowerCase().trim();
    if (lower === 'purchased') return 'bg-amber-50 text-amber-800 border border-amber-200';
    if (lower === 'received in warehouse' || lower === 'in office') return 'bg-sky-50 text-sky-800 border border-sky-200';
    if (lower === 'dispatched from warehouse' || lower === 'dispatched' || lower === 'in transit') return 'bg-[#711612]/10 text-[#711612] border border-[#711612]/30 font-bold';
    if (lower === 'arrived') return 'bg-indigo-50 text-indigo-800 border border-indigo-200';
    if (lower === 'done' || lower === 'delivered' || lower === 'completed') return 'bg-emerald-50 text-emerald-800 border border-emerald-200';
    if (lower === 'canceled') return 'bg-rose-50 text-rose-800 border border-rose-200';
    return 'bg-slate-100 text-slate-700 border border-slate-200';
  };

  return (
    <div className="min-h-screen bg-[#F7F6F4] pt-28 pb-20 px-4 sm:px-6 lg:px-8">
      <div className="max-w-5xl mx-auto space-y-6">

        {/* ─── Page Title & Header ───────────────────────────────────── */}
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-2xl sm:text-3xl font-display font-bold text-slate-900 tracking-tight">
              {t('account.title')}
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              {t('account.subtitle')}
            </p>
          </div>

          <button
            onClick={() => setShowLogoutModal(true)}
            className="inline-flex items-center gap-2 min-h-[40px] px-3.5 py-1.5 rounded-xl border border-red-200 bg-red-50/80 hover:bg-red-100 text-red-700 text-xs font-bold transition shadow-sm"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>{t('account.signOut')}</span>
          </button>
        </div>

        {/* ─── Profile Header Banner ──────────────────────────────────── */}
        <div className="relative rounded-3xl bg-gradient-to-r from-[#711612] via-[#8B1E1A] to-[#57100D] text-white p-6 sm:p-8 shadow-xl overflow-hidden border border-[#D4AF37]/30">
          {/* Subtle Ambient Shapes */}
          <div className="absolute top-0 right-0 w-80 h-80 bg-[#D4AF37]/10 rounded-full blur-3xl pointer-events-none" />
          <div className="absolute -bottom-10 -left-10 w-60 h-60 bg-black/20 rounded-full blur-2xl pointer-events-none" />

          <div className="relative z-10 flex flex-col sm:flex-row items-center sm:items-start gap-6 text-center sm:text-start">
            {/* Avatar */}
            <div className="relative flex-shrink-0">
              <div className="w-20 h-20 sm:w-24 sm:h-24 rounded-2xl bg-gradient-to-br from-amber-400 to-[#D4AF37] p-1 shadow-lg shadow-black/30">
                <div className="w-full h-full rounded-[14px] bg-[#711612] flex items-center justify-center text-white text-3xl font-display font-black tracking-wider">
                  {userInitial}
                </div>
              </div>
              <div className="absolute -bottom-1 -right-1 w-6 h-6 rounded-full bg-emerald-500 border-2 border-white flex items-center justify-center shadow">
                <Check className="w-3.5 h-3.5 text-white stroke-[3]" />
              </div>
            </div>

            {/* User Meta */}
            {!meLoaded ? (
              <SkeletonRegion name="account-profile" className="flex-1 min-w-0 w-full">
                <div aria-hidden="true" className="flex flex-col items-center sm:items-start">
                  {/* Same wrapping as the real name + badge row (badge on its own line on phones) */}
                  <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2.5">
                    <Skeleton tone="dark" className="h-8 sm:h-9 w-48" />
                    <Skeleton tone="dark" className="h-7 w-36 rounded-full" />
                  </div>
                  <Skeleton tone="dark" className="h-4 w-56 max-w-full mt-2" />
                  <Skeleton tone="dark" className="h-3 w-32 mt-1.5" />
                  <div className="flex items-center gap-2.5 mt-4 pt-4 border-t border-white/15 w-full justify-center sm:justify-start">
                    <Skeleton tone="dark" className="h-10 w-36 rounded-xl" />
                  </div>
                </div>
              </SkeletonRegion>
            ) : (
            <div className="flex-1 min-w-0">
              <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2.5">
                <h1 className="text-2xl sm:text-3xl font-display font-bold text-white tracking-wide truncate">
                  {user.name}
                </h1>
                
                {/* Role / Customer Badge */}
                {user.role === 'admin' ? (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-[#D4AF37] text-black shadow-sm">
                    <ShieldCheck className="w-3.5 h-3.5" />
                    {t('account.admin')}
                  </span>
                ) : isVerifiedCustomer ? (
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-gradient-to-r from-amber-400/25 to-amber-500/30 text-amber-200 border border-amber-300/50 shadow-sm backdrop-blur-sm">
                    <Sparkles className="w-3.5 h-3.5 text-[#D4AF37] animate-pulse" />
                    {t('account.verified')}
                  </span>
                ) : (
                  <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-white/10 text-white/90">
                    {t('account.member')}
                  </span>
                )}
              </div>

              <p className="text-sm text-white/80 mt-1 truncate">
                {user.email}
              </p>

              {(user.phone || linkedCustomer?.phone) && (
                <p className="text-xs text-white/70 font-mono mt-0.5" dir="ltr">
                  {formatPhoneNumber(user.phone || linkedCustomer?.phone || '')}
                </p>
              )}

              {/* Quick actions inside banner */}
              <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2.5 mt-4 pt-4 border-t border-white/15">
                {/* Track Orders Button (ONLY for verified customers) */}
                {isVerifiedCustomer && (
                  <Link
                    to="/track"
                    className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-semibold backdrop-blur-sm transition border border-white/15 shadow-sm"
                  >
                    <Package className="w-3.5 h-3.5 text-[#D4AF37]" />
                    <span>{t('account.trackOrders')}</span>
                  </Link>
                )}

                {/* Become Customer Button (Banner shortcut if not linked) */}
                {!isVerifiedCustomer && linkRequest?.status === 'pending' ? (
                  <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-black/25 text-amber-200 text-xs font-semibold border border-amber-400/30">
                    <Clock className="w-3.5 h-3.5 text-[#D4AF37]" />
                    <span>{t('link.pendingTitle')}</span>
                  </div>
                ) : !isVerifiedCustomer ? (
                  <button
                    onClick={() => {
                      setShowBecomeCustomerModal(true);
                      setLinkError('');
                      setLinkSuccess('');
                      setInputCustomerId('');
                    }}
                    className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-1.5 rounded-xl bg-gradient-to-r from-amber-400 via-[#D4AF37] to-amber-400 hover:from-amber-300 hover:to-amber-400 text-slate-950 text-xs font-bold transition shadow-md border border-amber-300"
                  >
                    <Sparkles className="w-3.5 h-3.5 text-slate-950" />
                    <span>{t('acct.becomeCustomer')}</span>
                  </button>
                ) : (
                  <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-black/25 text-amber-200 text-xs font-mono border border-amber-400/30">
                    <Hash className="w-3.5 h-3.5 text-[#D4AF37]" />
                    <span>{fmt(t('account.id'), { id: user.customerId || '' })}</span>
                  </div>
                )}
              </div>
            </div>
            )}
          </div>
        </div>

        {/* ─── Grid: Customer Card + Account Information ──────────────── */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">

          {/* Left Column: Customer ID / Card */}
          {/* Tablets: the two side cards sit next to each other above the main column */}
          <div className="lg:col-span-1 space-y-6 md:space-y-0 md:grid md:grid-cols-2 md:gap-6 md:items-start lg:block lg:space-y-6">
            {sideCardLoading ? (
              <SideCardSkeleton verified={isVerifiedCustomer} />
            ) : isVerifiedCustomer ? (
              <div className="rounded-2xl bg-gradient-to-br from-amber-50 via-white to-amber-100/40 p-5 border border-[#D4AF37]/60 shadow-sm relative overflow-hidden space-y-4">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold text-amber-900 uppercase tracking-wider flex items-center gap-1.5">
                    <Hash className="w-3.5 h-3.5 text-[#D4AF37]" />
                    {t('acct.customerIdLabel')}
                  </span>
                  <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-[#711612] text-white flex items-center gap-1 shadow-sm">
                    <Check className="w-3 h-3 text-[#D4AF37]" />
                    {t('account.verifiedTag')}
                  </span>
                </div>

                <div className="p-3 bg-white rounded-xl border border-amber-200/80 shadow-inner flex items-center justify-between gap-2">
                  <span dir="ltr" className="text-base font-mono font-bold text-[#711612] tracking-wider select-all whitespace-nowrap">
                    {user.customerId}
                  </span>
                  <button
                    onClick={handleCopyId}
                    title={t('account.copyTitle')}
                    className="min-h-[40px] px-2 rounded-lg hover:bg-amber-50 text-slate-500 hover:text-[#711612] transition flex items-center gap-1 text-xs font-semibold flex-shrink-0"
                  >
                    {copiedId ? (
                      <>
                        <Check className="w-4 h-4 text-emerald-600" />
                        <span className="text-emerald-700 text-[10px]">{t('account.copied')}</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-4 h-4" />
                        <span className="text-[10px]">{t('account.copy')}</span>
                      </>
                    )}
                  </button>
                </div>

                {linkedCustomer?.address && (
                  <div className="p-3 bg-slate-50 rounded-xl border border-slate-200/70 text-[11px] text-slate-700 space-y-1">
                    <div className="text-[10px] font-bold text-slate-400 uppercase flex items-center gap-1">
                      <MapPin className="w-3 h-3 text-[#711612]" />
                      {t('account.savedAddress')}
                    </div>
                    <p className="line-clamp-2 text-slate-800 font-medium">
                      {linkedCustomer.address}
                    </p>
                  </div>
                )}

                <p className="text-[11px] text-slate-600 leading-relaxed">
                  {t('account.idHint')}
                </p>

                <div className="pt-2 border-t border-amber-200/60 flex items-center justify-end text-xs">
                  <span className="text-[10px] text-emerald-700 bg-emerald-100/80 px-2 py-0.5 rounded font-bold">
                    {t('account.activeCustomer')}
                  </span>
                </div>
              </div>
            ) : (
              <div className="rounded-2xl bg-white p-5 border-2 border-dashed border-[#D4AF37]/70 shadow-sm space-y-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 text-slate-700">
                    <User className="w-4 h-4 text-slate-400" />
                    <h3 className="text-xs font-bold uppercase tracking-wider">{t('acct.accountType')}</h3>
                  </div>
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-600">
                    {t('acct.standardUser')}
                  </span>
                </div>

                {linkRequest && (
                  <LinkRequestStatus request={linkRequest} onCancel={cancelLinkRequest} onRetry={openLinkModal} compact />
                )}

                <div className={`p-3.5 bg-gradient-to-br from-amber-50 to-orange-50/40 rounded-xl border border-amber-200/70 space-y-1.5 ${linkRequest?.status === 'pending' ? 'hidden' : ''}`}>
                  <div className="flex items-center gap-1.5 text-xs font-bold text-amber-950">
                    <Sparkles className="w-4 h-4 text-[#D4AF37]" />
                    <span>{t('acct.becomeCustomer')}</span>
                  </div>
                  <p className="text-[11px] text-amber-900/80 leading-relaxed">
                    {t('acct.becomeDesc')}
                  </p>
                </div>

                <button
                  id="become-customer-btn"
                  onClick={() => {
                    setShowBecomeCustomerModal(true);
                    setLinkError('');
                    setLinkSuccess('');
                    setInputCustomerId('');
                  }}
                  className={`${linkRequest?.status === 'pending' ? 'hidden' : 'inline-flex'} w-full min-h-[40px] items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-gradient-to-r from-[#711612] via-[#8B1E1A] to-[#711612] hover:from-[#5c110e] hover:to-[#711612] text-amber-300 hover:text-white font-bold text-xs shadow-md shadow-[#711612]/20 hover:shadow-lg transition-all duration-200 border border-[#D4AF37]/40 group`}
                >
                  <Sparkles className="w-4 h-4 text-[#D4AF37] group-hover:scale-110 transition-transform" />
                  <span>{t('acct.becomeCustomer')}</span>
                  <ArrowRight className="w-3.5 h-3.5 ms-0.5 rtl:rotate-180 group-hover:translate-x-0.5 rtl:group-hover:-translate-x-0.5 transition-transform" />
                </button>
              </div>
            )}

            {/* Quick Customer Support & WhatsApp Card */}
            <div className="rounded-2xl bg-white p-5 border border-slate-200 shadow-sm space-y-3">
              <div className="flex items-center gap-2 text-slate-800">
                <MessageCircle className="w-4 h-4 text-[#711612]" />
                <h3 className="text-xs font-bold uppercase tracking-wider">{t('account.helpdesk')}</h3>
              </div>
              <p className="text-[11px] text-slate-500 leading-relaxed">
                {t('account.helpdesk.desc')}
              </p>
              <a
                href={waLink(
                  isVerifiedCustomer
                    ? fmt(t('account.waOrder'), { id: user.customerId || '', name: user.name })
                    : fmt(t('account.waRegister'), { name: user.name })
                )}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center justify-center gap-2 w-full min-h-[40px] px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition shadow-sm"
              >
                <MessageCircle className="w-3.5 h-3.5" />
                <span>{t('account.whatsapp')}</span>
                <ExternalLink className="w-3 h-3 ms-auto opacity-70" />
              </a>
            </div>
          </div>

          {/* Right Column: Account Details & Recent Shipments */}
          <div className="lg:col-span-2 space-y-6 min-w-0">

            {/* Personal Details Card */}
            <div className="rounded-2xl bg-white p-6 border border-slate-200 shadow-sm space-y-4">
              <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                <h2 className="text-sm font-bold text-slate-900 uppercase tracking-wider flex items-center gap-2">
                  <User className="w-4 h-4 text-[#711612]" />
                  <span>{t('account.personal')}</span>
                </h2>
                {user.role !== 'admin' && profileEditOn && !editingProfile ? (
                  <button
                    id="edit-profile-btn"
                    type="button"
                    onClick={openProfileEdit}
                    className="inline-flex items-center gap-1.5 min-h-[40px] px-3 py-1 rounded-lg text-xs font-bold text-[#711612] border border-[#711612]/30 hover:bg-[#711612]/5 transition"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    <span>{t('account.edit')}</span>
                  </button>
                ) : (
                  <span className="text-[11px] text-emerald-600 bg-emerald-50 px-2.5 py-0.5 rounded-full font-semibold border border-emerald-200">
                    {t('account.active')}
                  </span>
                )}
              </div>

              {profileSuccess && !editingProfile && (
                <div id="profile-success" className="flex items-center gap-2 p-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold">
                  <CheckCircle2 className="w-4 h-4" />
                  <span>{profileSuccess}</span>
                </div>
              )}

              {editingProfile && profileEditOn && (
                <form id="profile-form" onSubmit={handleSaveProfile} className="space-y-3 p-4 rounded-xl border border-[#711612]/20 bg-amber-50/40">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="profile-name" className="block text-[11px] text-slate-500 uppercase font-semibold mb-1">{t('account.fullName')}</label>
                      <input
                        id="profile-name"
                        type="text"
                        value={profileForm.name}
                        maxLength={80}
                        onChange={e => setProfileForm({ ...profileForm, name: e.target.value })}
                        className="w-full text-sm border border-slate-300 rounded-lg py-2 px-3 bg-white focus:border-[#711612] focus:ring-2 focus:ring-[#711612]/20"
                      />
                    </div>
                    <div>
                      <label htmlFor="profile-phone" className="block text-[11px] text-slate-500 uppercase font-semibold mb-1">{t('account.phone')}</label>
                      <input
                        id="profile-phone"
                        type="tel"
                        inputMode="tel"
                        value={profileForm.phone}
                        placeholder="0770 123 4567"
                        dir="ltr"
                        onChange={e => setProfileForm({ ...profileForm, phone: normalizeDigits(e.target.value) })}
                        className="w-full text-sm font-mono border border-slate-300 rounded-lg py-2 px-3 bg-white focus:border-[#711612] focus:ring-2 focus:ring-[#711612]/20"
                      />
                    </div>
                  </div>
                  <p className="text-[11px] text-slate-500">
                    {t('account.phoneHint')}
                  </p>
                  {profileError && (
                    <div id="profile-error" role="alert" className="flex items-start gap-2 p-2.5 rounded-lg bg-red-50 border border-red-200 text-red-700 text-xs font-semibold">
                      <AlertCircle className="w-4 h-4 flex-shrink-0" />
                      <span>{profileError}</span>
                    </div>
                  )}
                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => { setEditingProfile(false); setProfileError(''); }}
                      className="min-h-[40px] px-3.5 py-2 rounded-lg text-xs font-bold text-slate-600 hover:bg-slate-100"
                    >
                      {t('account.cancel')}
                    </button>
                    <button
                      id="profile-save-btn"
                      type="submit"
                      disabled={profileSaving}
                      className="min-h-[40px] px-4 py-2 rounded-lg text-xs font-bold text-white bg-[#711612] hover:bg-[#5c110e] disabled:opacity-60"
                    >
                      {profileSaving ? t('account.saving') : t('account.save')}
                    </button>
                  </div>
                </form>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="p-3 bg-slate-50/80 rounded-xl border border-slate-100">
                  <div className="text-[11px] text-slate-400 uppercase font-semibold">{t('account.fullName')}</div>
                  <div className="text-sm font-bold text-slate-800 mt-0.5 truncate">{meLoaded ? user.name : <Skeleton className="h-4 my-0.5 w-32" />}</div>
                </div>

                <div className="p-3 bg-slate-50/80 rounded-xl border border-slate-100">
                  <div className="text-[11px] text-slate-400 uppercase font-semibold">{t('account.email')}</div>
                  <div className="text-sm font-bold text-slate-800 mt-0.5 truncate">{meLoaded ? user.email : <Skeleton className="h-4 my-0.5 w-44 max-w-full" />}</div>
                </div>

                <div className="p-3 bg-slate-50/80 rounded-xl border border-slate-100">
                  <div className="text-[11px] text-slate-400 uppercase font-semibold">{t('account.phone')}</div>
                  <div id="account-phone" className="text-sm font-bold text-slate-800 font-mono mt-0.5">
                    {!meLoaded ? <Skeleton className="h-4 my-0.5 w-28" /> : user.phone || linkedCustomer?.phone
                      ? <bdi dir="ltr">{formatPhoneNumber(user.phone || linkedCustomer?.phone || '')}</bdi>
                      : t('account.notSpecified')}
                  </div>
                  {linkedCustomer?.phone && user.phone &&
                    linkedCustomer.phone.replace(/\D/g, '').slice(-10) !== user.phone.replace(/\D/g, '').slice(-10) && (
                    <div id="onfile-phone" className="text-[11px] text-slate-500 mt-1">
                      {fmt(t('account.onFile'), { phone: '\u2066' + formatPhoneNumber(linkedCustomer.phone) + '\u2069' })}
                    </div>
                  )}
                </div>

                <div className="p-3 bg-slate-50/80 rounded-xl border border-slate-100">
                  <div className="text-[11px] text-slate-400 uppercase font-semibold">{t('account.role')}</div>
                  <div className="text-sm font-bold text-slate-800 mt-0.5">
                    {!meLoaded ? <Skeleton className="h-4 my-0.5 w-24" /> : isVerifiedCustomer
                      ? t('account.verified')
                      : t(`account.role.${user.role === 'admin' ? 'admin' : user.role === 'customer' ? 'customer' : 'user'}`)}
                  </div>
                </div>

                {linkedCustomer?.address && (
                  <div className="sm:col-span-2 p-3 bg-slate-50/80 rounded-xl border border-slate-100">
                    <div className="text-[11px] text-slate-400 uppercase font-semibold flex items-center gap-1">
                      <MapPin className="w-3 h-3 text-[#711612]" />
                      <span>{t('account.address')}</span>
                    </div>
                    <div className="text-xs font-medium text-slate-800 mt-0.5">
                      {linkedCustomer.address}
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* ─── ORDERS & INVOICES SECTION: Strictly for Verified Customers ─── */}
            {isVerifiedCustomer ? (
            <div>
            <div className="rounded-2xl bg-white p-6 border border-slate-200 shadow-sm space-y-4">
              {/* Header: Title + Search Bar + Track by Number */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100">
                <div className="flex items-center gap-2 min-w-0">
                  <Package className="w-4 h-4 text-[#711612]" />
                  <h2 className="text-sm font-bold text-slate-900 uppercase tracking-wider whitespace-nowrap">
                    {t('account.orders')}
                  </h2>
                  {loadingOrders ? (
                    <Skeleton className="h-5 w-7 rounded-full" />
                  ) : (
                    <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-700">
                      {orders.length}
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2.5 flex-wrap sm:flex-nowrap min-w-0">
                  {/* Order Search moved UP into header */}
                  <div className="relative w-full sm:w-48 lg:w-56 min-w-0">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder={t('account.searchOrders')}
                      className="w-full min-h-[40px] ps-8 pe-9 py-2.5 rounded-xl border border-slate-200 bg-slate-50 text-xs focus:bg-white focus:outline-none focus:border-[#711612]"
                    />
                    {searchQuery && (
                      <button
                        onClick={() => setSearchQuery('')}
                        aria-label={t('acct.close')}
                        className="absolute end-0.5 top-1/2 -translate-y-1/2 w-9 h-9 flex items-center justify-center text-slate-400 hover:text-slate-600 text-xs"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  <Link
                    to="/track"
                    className="min-h-[40px] text-xs font-bold text-[#711612] hover:underline flex items-center gap-1 whitespace-nowrap flex-shrink-0"
                  >
                    <span>{t('account.trackByNumber')}</span>
                    <ArrowRight className="w-3.5 h-3.5 rtl:rotate-180" />
                  </Link>
                </div>
              </div>

              {/* Status Filter Tabs: All fully visible with flex-wrap, no scrollbar */}
              <div className="flex flex-wrap items-center gap-2 pt-1">
                {([
                  { id: 'All', label: t('account.tab.all'), count: orderCounts.all },
                  { id: 'Purchased', label: t('progress.s1'), count: orderCounts.purchased },
                  { id: 'Received in Warehouse', label: t('progress.s2'), count: orderCounts.received },
                  { id: 'Dispatched from Warehouse', label: t('progress.s3'), count: orderCounts.dispatched },
                  { id: 'Arrived', label: t('progress.s4'), count: orderCounts.arrived },
                  { id: 'Done', label: t('progress.s5'), count: orderCounts.done },
                  // Shown only when there are canceled orders (or while it is the chosen filter)
                  ...(orderCounts.canceled > 0 || statusFilter === 'Canceled'
                    ? [{ id: 'Canceled', label: t('acct.tab.canceled'), count: orderCounts.canceled }]
                    : []),
                ]).map(tab => {
                  const isActive = statusFilter === tab.id;
                  return (
                    <button
                      key={tab.id}
                      onClick={() => setStatusFilter(tab.id as CustomerOrderStatusTab)}
                      data-testid={`order-tab-${tab.id}`}
                      className={`min-h-[40px] px-3 py-1.5 rounded-xl text-xs font-bold transition flex items-center gap-1.5 shadow-sm ${
                        isActive
                          ? 'bg-[#711612] text-white shadow-[#711612]/20'
                          : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                      }`}
                    >
                      <span>{tab.label}</span>
                      {loadingOrders ? (
                        <Skeleton inline tone={isActive ? 'dark' : undefined} className="h-3.5 w-4 rounded-full" />
                      ) : (
                        <span className={`px-1.5 py-0.2 rounded-full text-[10px] ${
                          isActive ? 'bg-white/20 text-white' : 'bg-slate-200 text-slate-600'
                        }`}>
                          {tab.count}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
              {/* Add order by Order ID (for orders not yet attached to this Customer ID) */}
              {claimOn && <form onSubmit={handleClaimOrder} className="space-y-2 p-3 rounded-xl bg-slate-50 border border-slate-200" data-testid="claim-form">
                <div>
                  <span className="block text-xs font-bold text-[#711612]">{t('claim.title')}</span>
                  <span className="block text-[11px] text-slate-500">{t('claim.hint')}</span>
                </div>
                <div className="flex flex-col sm:flex-row gap-2">
                  <div className="relative flex-1">
                    <Hash className="absolute start-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                    <input
                      type="text"
                      value={claimId}
                      onChange={e => {
                        setClaimId(e.target.value);
                        if (claimError) setClaimError('');
                        if (claimSuccess) setClaimSuccess('');
                      }}
                      placeholder={t('claim.placeholder')}
                      aria-label={t('claim.title')}
                      className="w-full ps-9 pe-4 py-2.5 text-sm border-slate-300 rounded-xl shadow-sm focus:border-[#711612] focus:ring-2 focus:ring-[#711612]/20 border font-mono transition bg-white placeholder:font-sans placeholder:text-xs"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={claiming || !claimId.trim()}
                    className="min-h-[40px] inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-gradient-to-r from-[#711612] to-[#8B1E1A] text-white text-xs font-bold shadow-sm disabled:opacity-60 disabled:cursor-not-allowed"
                  >
                    {claiming ? (
                      <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                    ) : (
                      <Plus className="w-3.5 h-3.5" />
                    )}
                    <span>{t('claim.button')}</span>
                  </button>
                </div>
                {claimError && (
                  <div className="p-2.5 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-semibold flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 text-red-600 flex-shrink-0" />
                    <span>{claimError}</span>
                  </div>
                )}
                {claimSuccess && (
                  <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs font-semibold flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 flex-shrink-0" />
                    <span>{claimSuccess}</span>
                  </div>
                )}
              </form>}

              {loadingOrders ? (
                <SkeletonRegion name="account-orders" label={t('account.loadingOrders')} className="space-y-3">
                  <OrderCardSkeleton />
                  <OrderCardSkeleton />
                  <OrderCardSkeleton />
                </SkeletonRegion>
              ) : filteredOrders.length > 0 ? (
                <div className="space-y-3">
                  {filteredOrders.map(order => {
                    return (
                      <div
                        key={order._id || order.orderId}
                        className="p-4 rounded-xl border border-slate-200 hover:border-[#711612]/30 hover:shadow-md transition bg-white space-y-3"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span dir="ltr" className="font-mono font-bold text-xs text-slate-900 whitespace-nowrap">
                              #{order.orderId}
                            </span>
                            {order.trackingNumber && (
                              <span className="text-[11px] font-mono text-slate-600 bg-slate-100 px-2 py-0.5 rounded border border-slate-200">
                                {order.trackingNumber}
                              </span>
                            )}
                          </div>

                          <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold ${getCustomerBadgeClass(order.status)}`}>
                            {statusLabel(order.status, t)}
                          </span>
                        </div>

                        {/* Product Info & Pricing */}
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between text-xs text-slate-600 gap-1 pt-1">
                          <div className="flex items-center gap-2 min-w-0">
                            {order.productImage ? (
                              <img
                                src={order.productImage}
                                alt={order.productName}
                                className="w-10 h-10 object-cover rounded-lg border border-slate-200 flex-shrink-0"
                              />
                            ) : (
                              <div className="w-10 h-10 rounded-lg bg-slate-100 border border-slate-200 flex items-center justify-center flex-shrink-0">
                                <Package className="w-5 h-5 text-slate-400" />
                              </div>
                            )}
                            <div className="min-w-0">
                              <span dir="auto" className="block text-start font-semibold text-slate-900 line-clamp-1" title={order.productName}>
                                {order.productName || t('account.orderPackage')}
                              </span>
                              <span className="block text-[11px] text-slate-500">
                                {fmt(t('account.qtyLine'), {
                                  qty: order.quantity || 1,
                                  from: placeLabel('country', order.originCountry || 'China', t),
                                  to: placeLabel('country', order.destinationCountry || 'Iraq', t),
                                })}
                              </span>
                            </div>
                          </div>

                          <span className="font-bold text-slate-900 text-sm sm:text-end">
                            <bdi dir="ltr">{formatOrderPrice(order.totalPrice, order.currency)}</bdi>
                          </span>
                        </div>

                        {/* Status Progress: shared customer stepper */}
                        <div className="pt-2">
                          <OrderProgressStepper status={order.status} statusHistory={order.statusHistory} variant="compact" />
                        </div>

                        {/* Bottom Actions with Dates */}
                        <div className="flex flex-wrap items-center justify-between pt-2 border-t border-slate-100 text-[11px] text-slate-400 gap-2">
                          <div className="flex items-center gap-3 flex-wrap">
                            <span className="flex items-center gap-1">
                              <Clock className="w-3 h-3" />
                              <span>{order.createdAt ? <bdi>{formatDateTime(order.createdAt)}</bdi> : t('account.recent')}</span>
                            </span>
                            {order.estimatedDelivery && getProgressStepIndex(order.status) !== -1 && (
                              <span className="flex items-center gap-1 text-slate-600 font-medium">
                                <span>{fmt(t('account.est'), { date: formatDisplayDate(order.estimatedDelivery) })}</span>
                                {order.approximateDeliveryDate && (
                                  <span className="text-[#711612] font-bold">
                                    ({fmt(t('account.close'), { date: formatDisplayDate(order.approximateDeliveryDate) })})
                                  </span>
                                )}
                              </span>
                            )}
                          </div>

                          <div className="flex items-center gap-3">
                            <button
                              onClick={() => setSelectedOrderDetails(order)}
                              className="min-h-[40px] px-1 font-semibold text-slate-600 hover:text-slate-900"
                            >
                              {t('account.details')}
                            </button>
                            <Link
                              to={`/track?q=${encodeURIComponent(order.trackingNumber || order.orderId)}`}
                              className="min-h-[40px] font-bold text-[#711612] hover:underline flex items-center gap-1"
                            >
                              <Truck className="w-3.5 h-3.5" />
                              <span>{t('account.trackLive')}</span>
                            </Link>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="p-8 text-center bg-slate-50/60 rounded-xl border border-dashed border-slate-200">
                  <Package className="w-10 h-10 text-slate-300 mx-auto mb-2" />
                  <h4 className="text-xs font-bold text-slate-700">
                    {searchQuery ? t('account.noMatch') : t('account.noOrders')}
                  </h4>
                  <p className="text-[11px] text-slate-500 mt-1 max-w-sm mx-auto">
                    {searchQuery
                      ? t('account.noMatch.desc')
                      : fmt(t('account.noOrders.desc'), { id: user.customerId || '' })}
                  </p>
                  <div className="mt-4 flex justify-center gap-3">
                    <Link
                      to="/track"
                      className="inline-flex items-center min-h-[40px] px-4 py-2 rounded-xl border border-slate-300 text-slate-700 text-xs font-semibold hover:bg-slate-100"
                    >
                      {t('account.trackByNumber')}
                    </Link>
                  </div>
                </div>
              )}
            </div>

            {/* AUTHORIZED CUSTOMER "MY INVOICES" SECTION — DOWNLOAD EXACT APPROVED PDF */}
            <div className="rounded-2xl bg-white p-5 sm:p-6 border border-slate-200 shadow-sm space-y-4 mt-5" data-testid="customer-my-invoices">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
                <div className="flex items-center gap-2">
                  <div className="p-2 rounded-xl bg-amber-50 text-[#711612] border border-[#D4AF37]/40">
                    <FileText className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">My Invoices ({myInvoices.length})</h3>
                    <p className="text-[11px] text-slate-500">
                      Download your official approved PDF invoices (including company stamp &amp; authorized signature when applied).
                    </p>
                  </div>
                </div>
              </div>

              {invoiceDownloadError && (
                <div className="p-2.5 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-semibold flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 flex-shrink-0" />
                  <span>{invoiceDownloadError}</span>
                </div>
              )}

              {loadingInvoices ? (
                <div className="py-6 text-center text-xs text-slate-500">Loading your invoices...</div>
              ) : myInvoices.length === 0 ? (
                <div className="p-6 text-center bg-slate-50/70 rounded-xl border border-dashed border-slate-200 text-xs text-slate-500">
                  No invoices have been issued for your account yet.
                </div>
              ) : (
                <div className="space-y-2.5">
                  {myInvoices.map((inv) => {
                    const invKey = inv._id || inv.invoiceId;
                    const netTotal = Math.max(0, (inv.subtotalUsd || 0) - (inv.discountUsd || 0));
                    const isPaid = (inv.remainingBalanceUsd || 0) <= 0 && (netTotal > 0 || (inv.advancePaymentUsd || 0) > 0);
                    return (
                      <div
                        key={invKey}
                        className="p-3.5 rounded-xl border border-slate-200 hover:border-[#711612]/30 transition bg-white flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                      >
                        <div className="space-y-1 min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span dir="ltr" className="px-2 py-0.5 rounded bg-amber-50 border border-[#D4AF37]/50 text-[#711612] font-mono font-extrabold text-xs">
                              #{inv.invoiceId}
                            </span>
                            <span className="text-[11px] font-mono text-slate-500">{inv.invoiceDate}</span>
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                isPaid
                                  ? 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                                  : 'bg-amber-50 text-amber-800 border border-amber-200'
                              }`}
                            >
                              {isPaid ? 'Paid' : `Due: $${(inv.remainingBalanceUsd || 0).toFixed(2)}`}
                            </span>
                            {inv.approval?.stampApplied && (
                              <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200 text-[10px] font-bold">
                                <Stamp className="w-3 h-3" />
                                <span>Stamped</span>
                              </span>
                            )}
                            {inv.approval?.signatureApplied && (
                              <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-sky-50 text-sky-800 border border-sky-200 text-[10px] font-bold">
                                <PenTool className="w-3 h-3" />
                                <span>Signed</span>
                              </span>
                            )}
                          </div>
                          <div className="text-xs text-slate-600">
                            <span>{inv.items?.length || 0} item(s)</span>
                            <span className="mx-1.5 text-slate-300">·</span>
                            <span className="font-bold text-slate-900" dir="ltr">Total: ${netTotal.toFixed(2)}</span>
                          </div>
                        </div>

                        <button
                          type="button"
                          disabled={downloadingInvoiceId === invKey}
                          onClick={() => handleDownloadMyInvoice(inv)}
                          data-testid={`customer-download-invoice-${inv.invoiceId}`}
                          className="min-h-[38px] px-4 py-2 rounded-xl bg-[#711612] hover:bg-[#57100d] text-white text-xs font-bold flex items-center justify-center gap-1.5 shadow-sm transition disabled:opacity-60 flex-shrink-0"
                        >
                          {downloadingInvoiceId === invKey ? (
                            <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                          ) : (
                            <Download className="w-3.5 h-3.5 text-[#D4AF37]" />
                          )}
                          <span>{downloadingInvoiceId === invKey ? 'Preparing PDF...' : 'Download PDF'}</span>
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
            </div>
            ) : (
              /* Standard User Card: Orders & Status Tracking Locked */
              <div className="rounded-2xl bg-white p-8 border border-slate-200 shadow-sm text-center space-y-4">
                <div className="w-14 h-14 mx-auto rounded-2xl bg-amber-50 border border-amber-200/80 flex items-center justify-center text-[#711612] shadow-sm">
                  <Lock className="w-7 h-7 text-[#711612]" />
                </div>
                <div className="max-w-md mx-auto space-y-1.5">
                  <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-slate-100 text-slate-700 mb-1">
                    <User className="w-3.5 h-3.5" />
                    <span>{t('acct.standardCard')}</span>
                  </div>
                  <h3 className="text-base font-bold text-slate-900">
                    {t('acct.lockedTitle')}
                  </h3>
                  <p className="text-xs text-slate-600 leading-relaxed">
                    {t('acct.lockedDesc1')}
                  </p>
                  <p className="text-xs text-slate-500 leading-relaxed">
                    {t('acct.lockedDesc2')}
                  </p>
                </div>

                {!linkRequestLoaded && (
                  <SkeletonRegion name="account-link-actions" className="pt-2 flex flex-col sm:flex-row items-center justify-center gap-3">
                    <Skeleton className="h-10 w-full sm:w-48 rounded-xl" />
                    <Skeleton className="h-10 w-full sm:w-44 rounded-xl" />
                  </SkeletonRegion>
                )}
                <div className={`pt-2 flex-col sm:flex-row items-center justify-center gap-3 ${linkRequest?.status === 'pending' || !linkRequestLoaded ? 'hidden' : 'flex'}`}>
                  <button
                    onClick={() => {
                      setShowBecomeCustomerModal(true);
                      setLinkError('');
                      setLinkSuccess('');
                      setInputCustomerId('');
                    }}
                    className="w-full sm:w-auto min-h-[40px] inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-gradient-to-r from-[#711612] via-[#8B1E1A] to-[#711612] hover:from-[#5a110e] hover:to-[#711612] text-amber-300 hover:text-white font-bold text-xs shadow-md transition border border-[#D4AF37]/40"
                  >
                    <Sparkles className="w-4 h-4 text-[#D4AF37]" />
                    <span>{t('acct.becomeCustomer')}</span>
                    <ArrowRight className="w-3.5 h-3.5 rtl:rotate-180" />
                  </button>

                  <a
                    href={waLink(fmt(t('account.waRegister'), { name: `${user.name} (${user.email})` }))}
                    target="_blank"
                    rel="noreferrer"
                    className="w-full sm:w-auto min-h-[40px] inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold transition"
                  >
                    <MessageCircle className="w-4 h-4 text-emerald-600" />
                    <span>{t('acct.requestId')}</span>
                  </a>
                </div>
              </div>
            )}

          </div>

        </div>

      </div>

      {/* ─── Modal: Become a Customer / Link Customer ID ────────────── */}
      {showBecomeCustomerModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-fade-in">
          <div className="relative max-w-md w-full bg-white rounded-2xl shadow-2xl overflow-hidden border border-slate-200">
            {/* Modal Header */}
            <div className="bg-gradient-to-r from-[#711612] via-[#8B1E1A] to-[#57100D] p-6 text-white border-b border-[#D4AF37]/30 relative">
              <button
                onClick={() => setShowBecomeCustomerModal(false)}
                aria-label={t('acct.close')}
                className="absolute top-3 end-3 w-10 h-10 flex items-center justify-center text-white/70 hover:text-white rounded-lg hover:bg-white/10 transition"
              >
                <X className="w-5 h-5" />
              </button>

              <div className="flex items-center gap-3">
                <div className="p-2.5 rounded-xl bg-white/10 border border-[#D4AF37]/40 text-[#D4AF37]">
                  <Sparkles className="w-6 h-6" />
                </div>
                <div>
                  <h3 className="text-lg font-bold font-display tracking-wide">
                    {isVerifiedCustomer ? t('acct.modal.titleUpdate') : t('acct.modal.titleBecome')}
                  </h3>
                  <p className="text-xs text-white/80 mt-0.5">
                    {t('acct.modal.sub')}
                  </p>
                </div>
              </div>
            </div>

            {/* Modal Form */}
            {linkRequest?.status === 'pending' && !linkSuccess ? (
              <div className="p-6 space-y-4">
                <LinkRequestStatus request={linkRequest} onCancel={cancelLinkRequest} onRetry={openLinkModal} />
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => setShowBecomeCustomerModal(false)}
                    className="min-h-[40px] px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-100 transition"
                  >
                    {t('acct.modal.ok')}
                  </button>
                </div>
              </div>
            ) : (
            <form onSubmit={handleLinkCustomerSubmit} className="p-6 space-y-4">
              {linkError && (
                <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-xs text-red-700 flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 text-red-600 flex-shrink-0 mt-0.5" />
                  <span>{linkError}</span>
                </div>
              )}

              {linkSuccess && (
                <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-xs text-emerald-800 flex items-start gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 flex-shrink-0 mt-0.5" />
                  <span>{linkSuccess}</span>
                </div>
              )}

              <div className="space-y-1.5">
                <label className="text-xs font-bold text-slate-700 block">
                  {t('acct.modal.enterId')}
                </label>
                <div className="relative">
                  <div className="absolute inset-y-0 start-0 ps-3 flex items-center pointer-events-none text-slate-400">
                    <Hash className="w-4 h-4" />
                  </div>
                  <input
                    type="text"
                    required
                    value={inputCustomerId}
                    onChange={(e) => setInputCustomerId(e.target.value.toUpperCase())}
                    placeholder=""
                    dir="ltr"
                    className="w-full ps-9 pe-4 rtl:text-right py-2.5 rounded-xl border border-slate-300 font-mono text-sm tracking-wider uppercase focus:outline-none focus:border-[#711612] focus:ring-2 focus:ring-[#711612]/20"
                  />
                </div>
                <p className="text-[11px] text-slate-500 leading-relaxed pt-1">
                  {linkApprovalOn
                    ? t('link.modalHint')
                    : t('acct.modal.hint')}
                </p>
              </div>

              {/* Helpful instructions / WhatsApp contact */}
              <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 text-xs text-slate-600 space-y-1">
                <div className="font-semibold text-slate-800 flex items-center gap-1">
                  <span>{t('acct.modal.noId')}</span>
                </div>
                <p className="text-[11px] text-slate-500 leading-relaxed">
                  {t('acct.modal.noIdDesc')}
                </p>
                <a
                  href={waLink(fmt(t('account.waRegister'), { name: `${user.name} (${user.email})` }))}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 min-h-[40px] text-[11px] font-bold text-[#711612] hover:underline"
                >
                  <MessageCircle className="w-3.5 h-3.5" />
                  <span>{t('acct.modal.requestWa')}</span>
                  <ArrowRight className="w-3 h-3 rtl:rotate-180" />
                </a>
              </div>

              {/* Action Buttons */}
              <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowBecomeCustomerModal(false)}
                  className="min-h-[40px] px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-100 transition"
                >
                  {t('account.cancel')}
                </button>
                <button
                  type="submit"
                  disabled={linkingLoading || !inputCustomerId.trim()}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-gradient-to-r from-[#711612] to-[#8B1E1A] hover:from-[#5a110e] hover:to-[#711612] text-amber-300 font-bold text-xs shadow-md transition disabled:opacity-50"
                >
                  {linkingLoading ? (
                    <>
                      <div className="w-3.5 h-3.5 border-2 border-amber-300 border-t-transparent rounded-full animate-spin" />
                      <span>{t('acct.modal.verifying')}</span>
                    </>
                  ) : (
                    <>
                      <Check className="w-4 h-4" />
                      <span>{linkApprovalOn ? t('link.submit') : t('acct.modal.link')}</span>
                    </>
                  )}
                </button>
              </div>
            </form>
            )}
          </div>
        </div>
      )}

      {/* ─── Modal: Single Order Details ─────────────────────────────── */}
      {selectedOrderDetails && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-fade-in">
          <div className="relative max-w-lg w-full bg-white rounded-2xl shadow-2xl overflow-hidden border border-slate-200">
            <div className="bg-[#711612] p-5 text-white flex items-center justify-between border-b border-[#D4AF37]/40">
              <div className="flex items-center gap-2">
                <Package className="w-5 h-5 text-[#D4AF37]" />
                <h3 className="font-bold text-base font-display">
                  {fmt(t('account.order'), { id: selectedOrderDetails.orderId })}
                </h3>
              </div>
              <button
                onClick={() => setSelectedOrderDetails(null)}
                aria-label={t('acct.close')}
                className="w-10 h-10 flex items-center justify-center flex-shrink-0 text-white/70 hover:text-white rounded-lg hover:bg-white/10"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-4 max-h-[80vh] overflow-y-auto">
              <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                <div>
                  <span className="text-[11px] text-slate-400 font-semibold uppercase">{t('account.status')}</span>
                  <div className="text-sm font-bold text-slate-900 mt-0.5">
                    {statusLabel(selectedOrderDetails.status, t)}
                  </div>
                </div>
                <div className="text-end">
                  <span className="text-[11px] text-slate-400 font-semibold uppercase">{t('account.totalPrice')}</span>
                  <div className="text-sm font-bold text-[#711612] mt-0.5">
                    <bdi dir="ltr">{formatOrderPrice(selectedOrderDetails.totalPrice, selectedOrderDetails.currency)}</bdi>
                  </div>
                </div>
              </div>

              <div className="pb-3 border-b border-slate-100">
                <OrderProgressStepper
                  status={selectedOrderDetails.status}
                  statusHistory={selectedOrderDetails.statusHistory}
                  variant="compact"
                />
              </div>

              <div>
                <span className="text-[11px] text-slate-400 font-semibold uppercase">{t('account.product')}</span>
                <p className="text-sm font-semibold text-slate-800 mt-0.5 break-words">
                  <bdi>{selectedOrderDetails.productName}</bdi>
                </p>
                {selectedOrderDetails.productUrl && (
                  <a
                    href={safeUrl(selectedOrderDetails.productUrl)}
                    target="_blank"
                    rel="noreferrer"
                    className="min-h-[40px] text-xs text-[#711612] hover:underline inline-flex items-center gap-1 font-medium"
                  >
                    <span>{t('account.viewProduct')}</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3 text-xs bg-slate-50 p-3.5 rounded-xl border border-slate-100">
                <div>
                  <span className="text-slate-400 uppercase text-[10px] font-semibold">{t('account.origin')}</span>
                  <p className="font-bold text-slate-700 mt-0.5">{placeLabel('country', selectedOrderDetails.originCountry || 'China', t)}</p>
                </div>
                <div>
                  <span className="text-slate-400 uppercase text-[10px] font-semibold">{t('account.destination')}</span>
                  <p className="font-bold text-slate-700 mt-0.5">{placeLabel('country', selectedOrderDetails.destinationCountry || 'Iraq', t)}</p>
                </div>
                <div>
                  <span className="text-slate-400 uppercase text-[10px] font-semibold">{t('account.shippingMethod')}</span>
                  <p className="font-bold text-slate-700 mt-0.5">{placeLabel('method', selectedOrderDetails.shippingMethod || 'Express Air', t)}</p>
                </div>
                <div>
                  <span className="text-slate-400 uppercase text-[10px] font-semibold">{t('account.estDelivery')}</span>
                  <p className="font-bold text-slate-700 mt-0.5">{getProgressStepIndex(selectedOrderDetails.status) === -1 ? '—' : selectedOrderDetails.estimatedDelivery ? <bdi>{formatDisplayDate(selectedOrderDetails.estimatedDelivery)}</bdi> : t('account.pending')}</p>
                  {selectedOrderDetails.approximateDeliveryDate && (
                    <p className="text-[10px] font-bold text-amber-800 mt-0.5">
                      {fmt(t('account.target'), { date: formatDisplayDate(selectedOrderDetails.approximateDeliveryDate) })}
                    </p>
                  )}
                </div>
              </div>

              {selectedOrderDetails.statusHistory && selectedOrderDetails.statusHistory.length > 0 && (
                <div className="space-y-2 pt-2 border-t border-slate-100">
                  <span className="text-[11px] font-bold text-slate-700 uppercase tracking-wider">
                    {t('account.timeline')}
                  </span>
                  <div className="space-y-2.5">
                    {selectedOrderDetails.statusHistory.map((step, idx) => (
                      <div key={idx} className="flex items-start gap-2.5 text-xs">
                        <div className="w-2 h-2 rounded-full bg-[#711612] mt-1.5 flex-shrink-0" />
                        <div>
                          <div className="font-bold text-slate-800">{statusLabel(step.status, t)}</div>
                          {step.note && <p className="text-[11px] text-slate-500"><bdi>{historyNote(step.note, t)}</bdi></p>}
                          <span className="text-[10px] text-slate-400">
                            <bdi>{formatDateTime(step.date)}</bdi>
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="pt-3 border-t border-slate-100 flex items-center justify-between">
                <Link
                  to={`/track?q=${encodeURIComponent(selectedOrderDetails.trackingNumber || selectedOrderDetails.orderId)}`}
                  className="inline-flex items-center gap-1.5 min-h-[40px] px-4 py-2 rounded-xl bg-[#711612] hover:bg-[#5a110e] text-white text-xs font-bold transition shadow-sm"
                >
                  <Truck className="w-3.5 h-3.5 text-[#D4AF37]" />
                  <span>{t('account.openTracking')}</span>
                </Link>
                <button
                  onClick={() => setSelectedOrderDetails(null)}
                  className="min-h-[40px] px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-100"
                >
                  {t('account.closeBtn')}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ─── Logout Confirmation Modal ───────────────────────────────── */}
      <LogoutModal
        isOpen={showLogoutModal}
        onClose={() => setShowLogoutModal(false)}
        onConfirm={handleConfirmLogout}
      />
    </div>
  );
};
