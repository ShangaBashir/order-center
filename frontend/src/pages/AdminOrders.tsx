import { useAdminCards } from '../utils/useMediaQuery';
import React, { useState, useEffect } from 'react';
import { phoneKey } from '../utils/phoneKey';
import { Link, useSearchParams, useNavigate, useLocation } from 'react-router-dom';
import {
  Search, PlusCircle, Eye, Edit, Trash2, Filter, ArrowUpDown, ChevronLeft, ChevronRight, ExternalLink, UserCheck, X, CheckCircle2, AlertTriangle
} from 'lucide-react';
import { AdminLayout } from '../components/AdminLayout';
import { orderApi, customerApi } from '../api';
import { AdminOrder, Customer, OrderStatus } from '../types';
import { OrderDetailsModal } from '../components/OrderDetailsModal';
import { ConfirmModal } from '../components/ConfirmModal';
import { useSettings } from '../context/SettingsContext';
import { useAuth } from '../context/AuthContext';
import { hasUserPermission } from '../constants/adminStaffPermissions';
import { useRealtimeOrders, broadcastLocalOrderEvent } from '../utils/realtime';
import { formatDisplayDate, formatDateTime } from '../utils/formatters';
import { getStatusBadgeClass } from '../utils/orderStatus';
import { LoadErrorBanner } from '../components/LoadErrorBanner';
import { Skeleton, SkeletonRegion } from '../components/skeleton';
import { ImageIcon } from 'lucide-react';

const ITEMS_PER_PAGE = 9;

export const AdminOrders: React.FC = () => {
  // Phones and tablets: order/customer cards instead of a wide table (status and actions always visible)
  const showCards = useAdminCards();
  const { formatPriceWithIqd } = useSettings();
  const { user } = useAuth();
  const canEditOrders = hasUserPermission(user, ['orders.edit']);
  const canDeleteOrders = hasUserPermission(user, ['orders.delete']);
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const [orders, setOrders] = useState<AdminOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState(
    searchParams.get('search') || searchParams.get('customer') || searchParams.get('q') || ''
  );
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [sortBy, setSortBy] = useState<'date_desc' | 'date_asc' | 'price_desc' | 'price_asc'>('date_desc');
  const [currentPage, setCurrentPage] = useState(1);
  const [highlightedOrderId, setHighlightedOrderId] = useState<string | null>(null);
  const [createdNotice, setCreatedNotice] = useState<string | null>(null);

  // Customer-specific context when opened from a customer's profile or filtered link (?customerId=...)
  const activeCustomerIdParam = (searchParams.get('customerId') || '').trim();
  const [activeCustomer, setActiveCustomer] = useState<Customer | null>(null);
  const [activeCustomerError, setActiveCustomerError] = useState<string | null>(null);

  const [selectedOrder, setSelectedOrder] = useState<AdminOrder | null>(null);
  const selectedOrderIdRef = React.useRef<string | null>(null);
  useEffect(() => {
    selectedOrderIdRef.current = selectedOrder?.orderId || null;
  }, [selectedOrder]);
  const [deleteFirstConfirm, setDeleteFirstConfirm] = useState<AdminOrder | null>(null);
  const [deleteSecondConfirm, setDeleteSecondConfirm] = useState<AdminOrder | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const [loadError, setLoadError] = useState<string | null>(null);
  const [retrying, setRetrying] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const loadOrders = async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const data = await orderApi.getOrders();
      const seen = new Set<string>();
      const uniqueOrders = data.filter(ord => {
        const key = (ord.orderId || ord._id || '').trim().toLowerCase();
        if (!key || seen.has(key)) return false;
        seen.add(key);
        return true;
      });
      setOrders(uniqueOrders);
      setLoadError(null);
    } catch (err: any) {
      // Keep the orders already on screen and say the list is not up to date (never "0 orders")
      console.error('Error loading orders', err);
      setLoadError(err?.message || 'Could not load orders.');
    } finally {
      if (!silent) setLoading(false);
    }
  };

  // Loading with nothing on screen yet: skeleton cards/rows in the final layout (never "0 orders")
  const firstLoad = loading && orders.length === 0;

  const retryLoad = async () => {
    setRetrying(true);
    await loadOrders(orders.length > 0);
    setRetrying(false);
  };

  // The list leaves out uploaded photos: show details with the full order
  const openDetails = async (ord: AdminOrder) => {
    setSelectedOrder(ord);
    if (!ord.productImageOmitted) return;
    try {
      const full = await orderApi.getOrder(ord.orderId);
      setSelectedOrder(prev => (prev && prev.orderId === full.orderId ? full : prev));
    } catch (e) {}
  };

  useEffect(() => {
    loadOrders();
  }, []);

  // Reset pagination on filter/sort change
  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, statusFilter, sortBy, activeCustomerIdParam]);

  // Retrieve & validate customer context directly from database when ?customerId=... is present
  useEffect(() => {
    let cancelled = false;
    if (!activeCustomerIdParam) {
      setActiveCustomer(null);
      setActiveCustomerError(null);
      return;
    }
    setActiveCustomerError(null);
    customerApi
      .getCustomerById(activeCustomerIdParam)
      .then((cust) => {
        if (!cancelled) {
          setActiveCustomer(cust);
          setActiveCustomerError(null);
        }
      })
      .catch((err: any) => {
        if (!cancelled) {
          setActiveCustomer(null);
          setActiveCustomerError(
            err?.message || `Customer ID "${activeCustomerIdParam}" was not found or has been deleted.`
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, [activeCustomerIdParam]);

  // Synchronize URL query params (for jumping to customer orders or specific order)
  useEffect(() => {
    const q = searchParams.get('search') || searchParams.get('customer') || searchParams.get('q');
    if (q && q !== searchQuery) {
      setSearchQuery(q);
    }
    const targetOrderId = searchParams.get('orderId');
    if (targetOrderId && orders.length > 0) {
      const match = orders.find(
        o => o.orderId.toLowerCase() === targetOrderId.toLowerCase() || o._id === targetOrderId
      );
      if (match && (!selectedOrder || selectedOrder.orderId !== match.orderId)) {
        openDetails(match);
      }
    }
  }, [searchParams, orders]);

  // Highlight and scroll to an order right after returning from Edit Order or customer-specific Add Order
  useEffect(() => {
    const state = location.state as {
      updatedOrderId?: string;
      createdOrderId?: string;
      createdCustomerName?: string;
    } | null;
    const targetId = state?.createdOrderId || state?.updatedOrderId;
    if (!targetId) return;

    setCurrentPage(1);
    setHighlightedOrderId(targetId);
    if (state?.createdOrderId) {
      setCreatedNotice(
        `Order ${state.createdOrderId} created successfully${state.createdCustomerName ? ` for ${state.createdCustomerName}` : ''}.`
      );
      setTimeout(() => setCreatedNotice(null), 6000);
    }
    loadOrders(true);
    navigate(`${location.pathname}${location.search}`, { replace: true, state: null });

    const scrollTimer = setTimeout(() => {
      const row = document.getElementById(`order-row-${targetId}`);
      const el = row && row.offsetParent ? row : document.getElementById(`order-card-${targetId}`);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }, 200);

    const clearTimer = setTimeout(() => {
      setHighlightedOrderId(null);
    }, 5000);

    return () => {
      clearTimeout(scrollTimer);
      clearTimeout(clearTimer);
    };
  }, [location.state]);

  // Listen to realtime updates across browser tabs & backend SSE
  useRealtimeOrders(async (event) => {
    loadOrders(true);
    const openId = selectedOrderIdRef.current;
    if (openId) {
      if (event.type === 'ORDER_DELETED' && event.orderId?.toLowerCase() === openId.toLowerCase()) {
        setSelectedOrder(null);
      } else if (!event.orderId || event.orderId.toLowerCase() === openId.toLowerCase()) {
        try {
          const fresh = await orderApi.getOrder(openId);
          setSelectedOrder(prev => (prev && prev.orderId === fresh.orderId ? fresh : prev));
        } catch (e) {}
      }
    }
  });

  const handleOpenEdit = (ord: AdminOrder) => {
    setSelectedOrder(null);
    navigate(`/admin/orders/${encodeURIComponent(ord.orderId)}/edit`, {
      state: { order: ord },
    });
  };

  const handleCloseDetails = () => {
    setSelectedOrder(null);
    if (searchParams.has('orderId')) {
      const nextParams = new URLSearchParams(searchParams);
      nextParams.delete('orderId');
      setSearchParams(nextParams, { replace: true });
    }
  };

  const handleStatusUpdate = async (orderId: string, status: OrderStatus, note?: string) => {
    const updated = await orderApi.updateOrderStatus(orderId, status, note);
    broadcastLocalOrderEvent({ type: 'ORDER_STATUS_UPDATED', orderId: updated?.orderId || orderId, status: updated?.status || status });
    await loadOrders(true);
    if (selectedOrder && selectedOrder.orderId === orderId) {
      setSelectedOrder(updated || await orderApi.getOrder(orderId));
    }
  };

  const handleDeleteOrder = async (orderId: string) => {
    broadcastLocalOrderEvent({ type: 'ORDER_DELETED', orderId });
    setIsDeleting(true);
    setActionError(null);
    try {
      await orderApi.deleteOrder(orderId);
      await loadOrders(true);
    } catch (err: any) {
      setActionError(err?.message || 'The order could not be deleted.');
      await loadOrders(true);
    } finally {
      setIsDeleting(false);
      setDeleteSecondConfirm(null);
    }
  };

  // Filter & Sort logic
  // From Customers > "N Orders" or Profile: filter strictly by unique customerId (plus legacy unattached phone matches)
  const customerPhoneKeys = Array.from(
    new Set([
      ...(searchParams.get('phones') || '').split(',').map(k => k.trim()).filter(k => k.length >= 7),
      ...[activeCustomer?.phone, activeCustomer?.secondaryPhone].map(p => phoneKey(p || '')).filter(k => k.length >= 7),
    ])
  );
  const customerSearch = (searchParams.get('search') || '').toLowerCase().trim();
  const normalizedActiveCustomerId = (activeCustomer?.customerId || activeCustomerIdParam).trim().toUpperCase();

  const filteredOrders = orders.filter(o => {
    if (normalizedActiveCustomerId) {
      const ordCustId = (o.customerId || '').trim().toUpperCase();
      const matchesCustomer =
        ordCustId === normalizedActiveCustomerId ||
        (!ordCustId && customerPhoneKeys.length > 0 && customerPhoneKeys.includes(phoneKey(o.phone)));
      if (!matchesCustomer) return false;
    }

    const q = searchQuery.toLowerCase().trim();
    const matchesSearch =
      !q ||
      (customerPhoneKeys.length > 0 && q === customerSearch && !(o.customerId || '').trim() &&
        customerPhoneKeys.includes(phoneKey(o.phone))) ||
      (o.orderId || '').toLowerCase().includes(q) ||
      (o.customerId || '').toLowerCase().includes(q) ||
      (o.customerName || '').toLowerCase().includes(q) ||
      (o.phone || '').toLowerCase().includes(q) ||
      (o.trackingNumber || '').toLowerCase().includes(q) ||
      (o.productName || '').toLowerCase().includes(q);

    const matchesStatus = statusFilter === 'ALL' || o.status === statusFilter;
    return matchesSearch && matchesStatus;
  });

  const clearCustomerContextFilter = () => {
    const nextParams = new URLSearchParams(searchParams);
    nextParams.delete('customerId');
    nextParams.delete('phones');
    setSearchParams(nextParams, { replace: true });
    setActiveCustomer(null);
    setActiveCustomerError(null);
  };

  const addOrderTargetUrl =
    activeCustomerIdParam && !activeCustomerError
      ? `/admin/add-order?customerId=${encodeURIComponent(activeCustomer?.customerId || activeCustomerIdParam)}`
      : '/admin/add-order';

  const getOrderActivityTime = (ord: AdminOrder) => {
    const tUpdate = ord.updatedAt ? new Date(ord.updatedAt).getTime() : 0;
    const tCreate = ord.createdAt ? new Date(ord.createdAt).getTime() : 0;
    return Math.max(tUpdate, tCreate);
  };

  const sortedOrders = [...filteredOrders].sort((a, b) => {
    if (sortBy === 'date_desc') return getOrderActivityTime(b) - getOrderActivityTime(a);
    if (sortBy === 'date_asc') return getOrderActivityTime(a) - getOrderActivityTime(b);
    if (sortBy === 'price_desc') return b.totalPrice - a.totalPrice;
    if (sortBy === 'price_asc') return a.totalPrice - b.totalPrice;
    return 0;
  });

  // Pagination calculation
  const totalOrders = sortedOrders.length;
  const totalPages = Math.ceil(totalOrders / ITEMS_PER_PAGE) || 1;
  const startIndex = (currentPage - 1) * ITEMS_PER_PAGE;
  const endIndex = Math.min(startIndex + ITEMS_PER_PAGE, totalOrders);
  const paginatedOrders = sortedOrders.slice(startIndex, endIndex);

  const getStatusBadge = (status: string) => getStatusBadgeClass(status);

  return (
    <AdminLayout title="Order Management">
      <div className="space-y-6">
        
        {/* Header Bar */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="text-xl font-bold text-slate-800">
              {activeCustomer ? (
                <>Orders for {activeCustomer.name} ({totalOrders})</>
              ) : (
                <>All Customer Orders ({firstLoad ? <Skeleton inline className="h-4 w-8 align-[-2px]" /> : loadError && orders.length === 0 ? '—' : orders.length})</>
              )}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {activeCustomer
                ? `Filtered by Customer ID ${activeCustomer.customerId} • ${activeCustomer.phone}`
                : 'Manage, update status, and track order lifecycles.'}
            </p>
          </div>

          <div className="flex items-center gap-3">
            <Link
              to={addOrderTargetUrl}
              className="px-4 py-2.5 bg-[#711612] hover:bg-[#57100d] text-white text-xs font-bold uppercase tracking-wider rounded-md shadow flex items-center gap-2 border border-[#D4AF37]/30 transition"
            >
              <PlusCircle className="w-4 h-4" />
              <span>Add New Order</span>
            </Link>
          </div>
        </div>

        {/* Active Customer Filter Context Banner */}
        {activeCustomer && (
          <div className="p-3.5 rounded-xl bg-amber-50/80 border border-[#D4AF37]/50 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-sm">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-9 h-9 rounded-lg bg-[#711612] text-[#D4AF37] flex items-center justify-center flex-shrink-0">
                <UserCheck className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-bold text-slate-900 truncate">{activeCustomer.name}</span>
                  <span className="px-2 py-0.5 rounded-md bg-white border border-[#D4AF37]/50 text-[#711612] text-[11px] font-mono font-bold">
                    {activeCustomer.customerId}
                  </span>
                </div>
                <div className="text-xs text-slate-600 truncate">
                  {activeCustomer.phone}{activeCustomer.address ? ` • ${activeCustomer.address}` : ''}
                </div>
              </div>
            </div>
            <div className="flex items-center gap-2 flex-shrink-0">
              <button
                type="button"
                onClick={clearCustomerContextFilter}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 text-xs font-bold transition"
              >
                <X className="w-3.5 h-3.5" />
                <span>Show All Orders</span>
              </button>
            </div>
          </div>
        )}

        {activeCustomerError && (
          <div role="alert" className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-red-800 text-xs sm:text-sm flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-red-600 flex-shrink-0" />
              <span className="font-semibold">{activeCustomerError}</span>
            </div>
            <button
              type="button"
              onClick={clearCustomerContextFilter}
              className="text-xs font-bold underline flex-shrink-0"
            >
              Show All Orders
            </button>
          </div>
        )}

        {createdNotice && (
          <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs sm:text-sm font-semibold flex items-center justify-between gap-3 shadow-sm">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 flex-shrink-0" />
              <span>{createdNotice}</span>
            </div>
            <button type="button" onClick={() => setCreatedNotice(null)} className="text-xs font-bold underline">
              Dismiss
            </button>
          </div>
        )}

        {loadError && <LoadErrorBanner message={loadError} onRetry={retryLoad} retrying={retrying || loading} />}
        {actionError && (
          <div role="alert" className="p-3 bg-red-50 border border-red-300 text-red-800 text-sm rounded-md flex items-center justify-between gap-3">
            <span>{actionError}</span>
            <button type="button" onClick={() => setActionError(null)} className="text-xs font-bold underline">Dismiss</button>
          </div>
        )}

        {/* Filter and Search Toolbar */}
        <div className="bg-white p-4 rounded-lg border border-slate-200 shadow-sm flex flex-col md:flex-row items-center justify-between gap-4">
          
          {/* Search box */}
          <div className="relative w-full md:w-80">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              placeholder="Search"
              className="w-full pl-9 pr-3 py-2 text-xs border border-slate-300 rounded-md focus:border-[#711612] bg-white shadow-sm"
            />
          </div>

          {/* Controls */}
          <div className="flex flex-wrap items-center gap-3 w-full md:w-auto">
            {/* Filter by Status */}
            <div className="flex items-center gap-1.5 text-xs text-slate-600">
              <Filter className="w-3.5 h-3.5 text-slate-400" />
              <span>Status:</span>
              <select
                value={statusFilter}
                onChange={e => setStatusFilter(e.target.value)}
                className="text-xs border border-slate-300 rounded-md py-1.5 px-3 bg-white font-medium text-slate-700 shadow-sm"
              >
                <option value="ALL">{firstLoad ? 'All Statuses' : `All Statuses (${orders.length})`}</option>
                <optgroup label="── In-Progress Milestones ──">
                  <option value="Purchased">1. Purchased</option>
                  <option value="Received in Warehouse">2. Received in Warehouse</option>
                  <option value="Dispatched from Warehouse">3. Dispatched from Warehouse</option>
                  <option value="Arrived">4. Arrived</option>
                </optgroup>
                <optgroup label="── Final Resolutions ──">
                  <option value="Done">5. Done (Completed)</option>
                  <option value="Canceled">5. Canceled</option>
                </optgroup>
              </select>
            </div>

            {/* Sort */}
            <div className="flex items-center gap-1.5 text-xs text-slate-600">
              <ArrowUpDown className="w-3.5 h-3.5 text-slate-400" />
              <span>Sort:</span>
              <select
                value={sortBy}
                onChange={e => setSortBy(e.target.value as any)}
                className="text-xs border border-slate-300 rounded-md py-1.5 px-3 bg-white font-medium text-slate-700 shadow-sm"
              >
                <option value="date_desc">Newest First</option>
                <option value="date_asc">Oldest First</option>
                <option value="price_desc">Highest Price</option>
                <option value="price_asc">Lowest Price</option>
              </select>
            </div>
          </div>
        </div>

        {/* Complete Order Table (cards below 1280px, table from 1280px up) */}
        <div className="bg-white rounded-lg border border-slate-200 shadow-sm overflow-hidden">
          {/* Phone / tablet: one card per order, status and actions always visible */}
          {showCards ? (
          <div className="divide-y divide-slate-200" data-testid="orders-cards">
            {firstLoad ? (
              <SkeletonRegion name="orders-list" className="divide-y divide-slate-200">
                {Array.from({ length: 5 }).map((_, i) => (
                  <div key={i} className="p-4 space-y-2.5" aria-hidden="true">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 space-y-1.5">
                        <Skeleton className="h-4 w-24" />
                        <Skeleton className="h-4 w-40 max-w-full" />
                        <Skeleton className="h-3 w-28" />
                      </div>
                      <Skeleton className="h-6 w-28 rounded flex-shrink-0" />
                    </div>
                    <div className="flex items-center gap-2.5">
                      <Skeleton className="w-8 h-8 rounded-md flex-shrink-0" />
                      <Skeleton className="h-4 w-52 max-w-full" />
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <Skeleton className="h-4 w-44" />
                      <div className="flex items-center gap-2">
                        <Skeleton className="w-10 h-10 rounded" />
                        <Skeleton className="w-10 h-10 rounded" />
                        <Skeleton className="w-10 h-10 rounded" />
                      </div>
                    </div>
                  </div>
                ))}
              </SkeletonRegion>
            ) : paginatedOrders.length === 0 ? (
              <div className="py-12 text-center text-slate-400 text-sm">
                {loadError ? 'Orders could not be loaded. Press Retry above.' : 'No orders found matching filter criteria.'}
              </div>
            ) : (
              paginatedOrders.map(ord => (
                <div
                  key={ord.orderId}
                  id={`order-card-${ord.orderId}`}
                  data-testid="order-card"
                  className={`p-4 space-y-2.5 transition-all duration-500 ${
                    highlightedOrderId === ord.orderId ? 'bg-amber-100/90 ring-2 ring-amber-400/80' : ''
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-mono font-bold text-[#711612] text-sm whitespace-nowrap">{ord.orderId}</div>
                      <Link
                        to={`/admin/customers?search=${encodeURIComponent(ord.customerName)}&phone=${encodeURIComponent(ord.phone || '')}`}
                        dir="auto"
                        className="block font-bold text-slate-900 text-sm hover:text-[#711612] hover:underline truncate text-left"
                        title={ord.customerName}
                      >
                        {ord.customerName}
                      </Link>
                      {ord.phone && <div className="text-xs text-slate-400 font-mono">{ord.phone}</div>}
                    </div>
                    <span className={`inline-flex items-center px-2.5 py-1 rounded text-xs font-bold border whitespace-nowrap flex-shrink-0 ${getStatusBadge(ord.status)}`}>
                      {ord.status}
                    </span>
                  </div>
                  <div className="flex items-center gap-3 text-sm min-w-0">
                    {ord.productImage ? (
                      <img
                        src={ord.productImage}
                        alt={ord.productName}
                        onClick={() => openDetails(ord)}
                        className="w-12 h-12 sm:w-14 sm:h-14 rounded-lg object-cover border border-slate-200 bg-white flex-shrink-0 shadow-xs cursor-pointer"
                      />
                    ) : ord.productImageOmitted ? (
                      <span title="Uploaded photo: open the order to see it" className="w-12 h-12 sm:w-14 sm:h-14 rounded-lg border border-slate-200 bg-slate-50 flex items-center justify-center flex-shrink-0">
                        <ImageIcon className="w-5 h-5 text-slate-400" />
                      </span>
                    ) : null}
                    <span dir="auto" className="truncate font-medium text-slate-700 text-left" title={ord.productName}>{ord.productName}</span>
                    {ord.items && ord.items.length > 1 && (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-[#711612] border border-[#D4AF37]/50 whitespace-nowrap flex-shrink-0">
                        {ord.items.length} products
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs text-slate-500">
                      <span className="font-bold text-slate-800 text-sm">{formatPriceWithIqd(ord.totalPrice).combinedStr}</span>
                      {ord.estimatedDelivery && (
                        <>
                          <span className="mx-1.5">·</span>
                          <span>Est. {formatDisplayDate(ord.estimatedDelivery)}</span>
                        </>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => openDetails(ord)}
                        className="w-10 h-10 flex items-center justify-center rounded bg-slate-100 hover:bg-[#711612] text-slate-700 hover:text-white transition"
                        title="View Order Details & Timeline"
                        aria-label="View Order Details & Timeline"
                      >
                        <Eye className="w-4 h-4" />
                      </button>
                      {canEditOrders && (
                        <button
                          onClick={() => handleOpenEdit(ord)}
                          data-testid={`edit-order-card-${ord.orderId}`}
                          className="w-10 h-10 flex items-center justify-center rounded bg-slate-100 hover:bg-[#711612] text-[#711612] hover:text-white transition"
                          title="Edit Order Info"
                          aria-label="Edit Order Info"
                        >
                          <Edit className="w-4 h-4" />
                        </button>
                      )}
                      {canDeleteOrders && (
                        <button
                          onClick={() => setDeleteFirstConfirm(ord)}
                          data-testid={`delete-order-card-${ord.orderId}`}
                          className="w-10 h-10 flex items-center justify-center rounded bg-red-50 hover:bg-red-600 text-red-600 hover:text-white transition"
                          title="Delete Order"
                          aria-label="Delete Order"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>

          ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-100/70 border-b border-slate-200 text-xs font-bold text-slate-500 uppercase tracking-wider">
                  <th className="py-4 px-3">Order ID</th>
                  <th className="py-4 px-3">Customer</th>
                  <th className="py-4 px-3">Product</th>
                  <th className="py-4 px-3">Price</th>
                  <th className="py-4 px-3">Status</th>
                  {/* Wide screens only: on smaller desktops the date sits under the status, so the table fits */}
                  <th className="py-4 px-3 hidden 2xl:table-cell">Est. Delivery</th>
                  <th className="py-4 px-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-sm text-slate-700">
                {firstLoad ? (
                  Array.from({ length: ITEMS_PER_PAGE }).map((_, i) => (
                    <tr key={i} aria-hidden="true" data-skeleton="orders-list">
                      <td className="py-4 px-3"><Skeleton className="h-4 w-24" /></td>
                      <td className="py-4 px-3"><Skeleton className="h-4 w-32" /><Skeleton className="h-3 w-24 mt-1.5" /></td>
                      <td className="py-4 px-3"><div className="flex items-center gap-2.5"><Skeleton className="w-8 h-8 rounded-md flex-shrink-0" /><Skeleton className="h-4 w-36" /></div></td>
                      <td className="py-4 px-3"><Skeleton className="h-4 w-28" /></td>
                      <td className="py-4 px-3"><Skeleton className="h-6 w-28 rounded" /><Skeleton className="h-2.5 w-24 mt-1.5" /><Skeleton className="2xl:hidden h-3 w-20 mt-1.5" /></td>
                      <td className="py-4 px-3 hidden 2xl:table-cell"><Skeleton className="h-4 w-20" /></td>
                      <td className="py-4 px-3"><div className="flex items-center justify-end gap-2"><Skeleton className="w-10 h-10 rounded" /><Skeleton className="w-10 h-10 rounded" /><Skeleton className="w-10 h-10 rounded" /></div></td>
                    </tr>
                  ))
                ) : paginatedOrders.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-12 text-center text-slate-400">
                      {loadError ? 'Orders could not be loaded. Press Retry above.' : 'No orders found matching filter criteria.'}
                    </td>
                  </tr>
                ) : (
                  paginatedOrders.map(ord => (
                    <tr 
                      key={ord.orderId} 
                      id={`order-row-${ord.orderId}`}
                      className={`transition-all duration-500 ${
                        highlightedOrderId === ord.orderId
                          ? 'bg-amber-100/90 ring-2 ring-amber-400/80 shadow-md'
                          : 'hover:bg-slate-50/80'
                      }`}
                    >
                      <td className="py-4 px-3 font-mono font-bold text-[#711612] text-sm whitespace-nowrap">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span>{ord.orderId}</span>
                          {highlightedOrderId === ord.orderId && (
                            <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-[#711612] text-white animate-pulse tracking-wide uppercase">
                              Updated
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-4 px-3 max-w-[13rem]">
                        <Link
                          to={`/admin/customers?search=${encodeURIComponent(ord.customerName)}&phone=${encodeURIComponent(ord.phone || '')}`}
                          className="font-bold text-slate-900 text-sm hover:text-[#711612] hover:underline inline-flex items-center gap-1.5 group transition-colors max-w-full"
                          title={`View ${ord.customerName} in Customers Directory`}
                        >
                          <span dir="auto" className="truncate min-w-0 text-left">{ord.customerName}</span>
                          <ExternalLink className="w-3 h-3 text-[#711612] opacity-0 group-hover:opacity-100 transition-opacity" />
                        </Link>
                        <div className="text-xs text-slate-400 font-mono mt-0.5">{ord.phone}</div>
                      </td>
                      <td className="py-4 px-3 max-w-[14rem] font-medium text-sm">
                        <div className="flex items-center gap-3 min-w-0">
                          {ord.productImage ? (
                            <img
                              src={ord.productImage}
                              alt={ord.productName}
                              onClick={() => openDetails(ord)}
                              className="w-10 h-10 rounded-lg object-cover border border-slate-200 bg-white flex-shrink-0 shadow-xs cursor-pointer hover:ring-2 hover:ring-[#711612]/40 transition"
                            />
                          ) : ord.productImageOmitted ? (
                            <span title="Uploaded photo: open the order to see it" className="w-10 h-10 rounded-lg border border-slate-200 bg-slate-50 flex items-center justify-center flex-shrink-0">
                              <ImageIcon className="w-4 h-4 text-slate-400" />
                            </span>
                          ) : null}
                          <span className="truncate">{ord.productName}</span>
                          {ord.items && ord.items.length > 1 && (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-[#711612] border border-[#D4AF37]/50 whitespace-nowrap flex-shrink-0">
                              {ord.items.length} products
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-4 px-3 font-bold text-slate-800 text-sm">
                        {formatPriceWithIqd(ord.totalPrice).combinedStr}
                      </td>
                      <td className="py-4 px-3">
                        <div className="flex flex-col gap-1">
                          <span className={`inline-flex items-center px-2.5 py-1 rounded text-xs font-bold border w-fit ${getStatusBadge(ord.status)}`}>
                            {ord.status}
                          </span>
                          <span className="text-[10px] text-slate-500 font-mono font-medium">
                            {formatDateTime(ord.updatedAt || ord.createdAt || (ord.statusHistory && ord.statusHistory[ord.statusHistory.length - 1]?.date))}
                          </span>
                          {(ord.estimatedDelivery || ord.approximateDeliveryDate) && (
                            <span className="2xl:hidden text-[11px] text-slate-600 font-medium">
                              {ord.estimatedDelivery ? `Est. ${formatDisplayDate(ord.estimatedDelivery)}` : ''}
                              {ord.approximateDeliveryDate && (
                                <span className="text-amber-800 font-semibold">
                                  {ord.estimatedDelivery ? ' · ' : ''}Close: {formatDisplayDate(ord.approximateDeliveryDate)}
                                </span>
                              )}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-4 px-3 font-medium text-slate-700 text-sm hidden 2xl:table-cell">
                        <div>{ord.estimatedDelivery ? formatDisplayDate(ord.estimatedDelivery) : '—'}</div>
                        {ord.approximateDeliveryDate && (
                          <div className="text-[11px] text-amber-800 font-semibold mt-0.5">
                            Close: {formatDisplayDate(ord.approximateDeliveryDate)}
                          </div>
                        )}
                      </td>
                      <td className="py-4 px-3 text-right">
                        <div className="flex items-center justify-end gap-2">
                          <button
                            onClick={() => openDetails(ord)}
                            className="w-10 h-10 flex items-center justify-center rounded bg-slate-100 hover:bg-[#711612] text-slate-700 hover:text-white transition"
                            title="View Order Details & Timeline"
                          >
                            <Eye className="w-4 h-4" />
                          </button>
                          {canEditOrders && (
                            <button
                              onClick={() => handleOpenEdit(ord)}
                              data-testid={`edit-order-row-${ord.orderId}`}
                              className="w-10 h-10 flex items-center justify-center rounded bg-slate-100 hover:bg-[#711612] text-[#711612] hover:text-white transition"
                              title="Edit Order Info"
                            >
                              <Edit className="w-4 h-4" />
                            </button>
                          )}
                          {canDeleteOrders && (
                            <button
                              onClick={() => setDeleteFirstConfirm(ord)}
                              data-testid={`delete-order-row-${ord.orderId}`}
                              className="w-10 h-10 flex items-center justify-center rounded bg-red-50 hover:bg-red-600 text-red-600 hover:text-white transition"
                              title="Delete Order"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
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
              Showing <span className="font-bold text-slate-900">{totalOrders > 0 ? startIndex + 1 : 0}</span> to{' '}
              <span className="font-bold text-slate-900">{endIndex}</span> of{' '}
              <span className="font-bold text-[#711612] font-mono">{totalOrders}</span> Total Orders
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

      {/* Modals */}
      <OrderDetailsModal
        order={selectedOrder}
        onClose={handleCloseDetails}
        onStatusUpdate={handleStatusUpdate}
        onEditOrder={handleOpenEdit}
        onDeleteOrder={handleDeleteOrder}
      />

      <ConfirmModal
        isOpen={!!deleteFirstConfirm}
        title="Delete Order"
        message={deleteFirstConfirm ? `Are you sure you want to delete order ${deleteFirstConfirm.orderId}? This action cannot be undone.` : ''}
        confirmText="Yes, Delete Order"
        cancelText="Cancel"
        type="danger"
        onConfirm={() => {
          const target = deleteFirstConfirm;
          setDeleteFirstConfirm(null);
          setDeleteSecondConfirm(target);
        }}
        onCancel={() => setDeleteFirstConfirm(null)}
      />

      <ConfirmModal
        isOpen={!!deleteSecondConfirm}
        title="Final Confirmation Required"
        message={deleteSecondConfirm ? `PLEASE CONFIRM: Are you absolutely sure you want to permanently delete order ${deleteSecondConfirm.orderId}? All details for this order will be permanently removed.` : ''}
        confirmText="Permanently Delete Order"
        cancelText="Cancel"
        type="danger"
        isLoading={isDeleting}
        onConfirm={() => deleteSecondConfirm && handleDeleteOrder(deleteSecondConfirm.orderId)}
        onCancel={() => setDeleteSecondConfirm(null)}
      />
    </AdminLayout>
  );
};
