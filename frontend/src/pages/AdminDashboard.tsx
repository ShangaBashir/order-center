import { useAdminCards } from '../utils/useMediaQuery';
import React, { useState, useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ShoppingBag, Search, PlusCircle,
  Eye, TrendingUp, ChevronLeft, ChevronRight
} from 'lucide-react';
import { AdminLayout } from '../components/AdminLayout';
import { orderApi } from '../api';
import { AdminOrder, OrderStatus } from '../types';
import { OrderDetailsModal } from '../components/OrderDetailsModal';
import { formatDisplayDate, formatDateTime } from '../utils/formatters';
import { useRealtimeOrders } from '../utils/realtime';
import { getStatusBadgeClass, DASHBOARD_STATUSES } from '../utils/orderStatus';
import { LoadErrorBanner } from '../components/LoadErrorBanner';
import { Skeleton, SkeletonRegion } from '../components/skeleton';

const ITEMS_PER_PAGE = 10;

export const AdminDashboard: React.FC = () => {
  // Phones and tablets: order/customer cards instead of a wide table (status and actions always visible)
  const showCards = useAdminCards();
  const navigate = useNavigate();
  const [orders, setOrders] = useState<AdminOrder[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [currentPage, setCurrentPage] = useState(1);

  const [selectedOrder, setSelectedOrder] = useState<AdminOrder | null>(null);
  const selectedOrderIdRef = React.useRef<string | null>(null);
  useEffect(() => {
    selectedOrderIdRef.current = selectedOrder?.orderId || null;
  }, [selectedOrder]);

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const loadOrders = async () => {
    setLoading(true);
    try {
      const data = await orderApi.getOrders();
      setOrders(data);
      setLoadError(null);
    } catch (err: any) {
      // Keep the last loaded orders and say so, instead of showing 0 orders
      console.error('Failed to load orders', err);
      setLoadError(err?.message || 'Could not load orders.');
    } finally {
      setLoading(false);
    }
  };

  // The list leaves out uploaded photos: open details/edit with the full order
  const openFull = async (ord: AdminOrder, setter: React.Dispatch<React.SetStateAction<AdminOrder | null>>) => {
    setter(ord);
    try {
      const full = await orderApi.getOrder(ord.orderId);
      // Only fill in the full copy while this same order is still open (never reopen a closed
      // modal or replace another order the admin opened meanwhile)
      setter((prev: AdminOrder | null) => (prev && prev.orderId === ord.orderId ? full : prev) as any);
    } catch (e) {}
  };

  useEffect(() => {
    loadOrders();
  }, []);

  // Keep dashboard list and any open Order Details modal synchronized in real time
  useRealtimeOrders(async (event) => {
    try {
      const data = await orderApi.getOrders();
      setOrders(data);
    } catch (e) {}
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

  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, statusFilter]);

  // Stats calculation
  const totalOrders = orders.length;
  const countByStatus = (st: string) => orders.filter(o => o.status === st).length;
  const showNumbers = !loadError || orders.length > 0;
  // First load (nothing to show yet): skeletons with the final layout instead of 0s and empty lists
  const firstLoad = loading && orders.length === 0;

  // Filtered recent orders
  const filteredOrders = orders.filter(o => {
    const matchesSearch =
      o.orderId.toLowerCase().includes(searchQuery.toLowerCase()) ||
      o.customerName.toLowerCase().includes(searchQuery.toLowerCase()) ||
      o.productName.toLowerCase().includes(searchQuery.toLowerCase()) ||
      (o.trackingNumber && o.trackingNumber.toLowerCase().includes(searchQuery.toLowerCase()));

    const matchesStatus = statusFilter === 'ALL' || o.status === statusFilter;
    return matchesSearch && matchesStatus;
  });

  // Pagination calculation
  const totalFilteredOrders = filteredOrders.length;
  const totalPages = Math.ceil(totalFilteredOrders / ITEMS_PER_PAGE) || 1;
  const startIndex = (currentPage - 1) * ITEMS_PER_PAGE;
  const endIndex = Math.min(startIndex + ITEMS_PER_PAGE, totalFilteredOrders);
  const paginatedOrders = filteredOrders.slice(startIndex, endIndex);

  const handleStatusUpdate = async (orderId: string, status: OrderStatus, note?: string) => {
    await orderApi.updateOrderStatus(orderId, status, note);
    await loadOrders();
    if (selectedOrder && selectedOrder.orderId === orderId) {
      const updated = await orderApi.getOrder(orderId);
      setSelectedOrder(updated);
    }
  };

  const handleDeleteOrder = async (orderId: string) => {
    await orderApi.deleteOrder(orderId);
    await loadOrders();
  };

  const getStatusBadge = (status: OrderStatus) => getStatusBadgeClass(status);

  return (
    <AdminLayout title="Dashboard Overview">
      <div className="space-[#2C2C2C] space-y-8">
        
        {/* Top Quick Actions Bar */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="text-xl font-bold text-slate-800">Welcome Back, Admin</h2>
            <p className="text-xs text-slate-500 mt-0.5">Real-time overview of customer orders and logistics operations.</p>
          </div>

          <div className="flex items-center gap-3">
            <Link
              to="/admin/add-order"
              className="px-4 py-2.5 bg-[#711612] hover:bg-[#57100d] text-white text-xs font-bold uppercase tracking-wider rounded-md shadow flex items-center gap-2 border border-[#D4AF37]/30 transition"
            >
              <PlusCircle className="w-4 h-4" />
              <span>Create New Order</span>
            </Link>
          </div>
        </div>

        {loadError && <LoadErrorBanner message={loadError} onRetry={loadOrders} retrying={loading} />}

        {/* Statistics cards: total + one per status */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4" data-testid="status-cards" aria-busy={firstLoad || undefined}>
          <button
            type="button"
            onClick={() => setStatusFilter('ALL')}
            className={`text-left bg-white p-5 rounded-lg border shadow-sm hover:shadow-md transition ${statusFilter === 'ALL' ? 'border-[#711612] ring-1 ring-[#711612]' : 'border-slate-200'}`}
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-400 uppercase tracking-wider">Total Orders</span>
              <div className="p-2 rounded-md bg-slate-100 text-slate-700">
                <ShoppingBag className="w-4 h-4" />
              </div>
            </div>
            <div className="text-2xl font-bold text-slate-900 mt-3">{firstLoad ? <Skeleton className="h-8 w-14" /> : showNumbers ? totalOrders : '—'}</div>
            <div className="text-[11px] text-slate-500 mt-1 flex items-center gap-1 font-medium">
              <TrendingUp className="w-3 h-3 text-emerald-600" />
              <span>All registered orders</span>
            </div>
          </button>

          {DASHBOARD_STATUSES.map(({ status, hint }) => (
            <button
              key={status}
              type="button"
              data-status={status}
              onClick={() => setStatusFilter(statusFilter === status ? 'ALL' : status)}
              className={`text-left bg-white p-5 rounded-lg border shadow-sm hover:shadow-md transition ${statusFilter === status ? 'border-[#711612] ring-1 ring-[#711612]' : 'border-slate-200'}`}
            >
              <span className={`inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold border w-fit ${getStatusBadgeClass(status)}`}>
                {status}
              </span>
              <div className="text-2xl font-bold text-slate-900 mt-3">{firstLoad ? <Skeleton className="h-8 w-10" /> : showNumbers ? countByStatus(status) : '—'}</div>
              <div className="text-[11px] text-slate-500 mt-1">{hint}</div>
            </button>
          ))}
        </div>

        {/* Recent Orders Section */}
        <div className="bg-white rounded-lg border border-slate-200 shadow-sm overflow-hidden">
          
          {/* Filter & Search Header */}
          <div className="p-5 border-b border-slate-200 bg-slate-50/50 flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <h3 className="font-bold text-base text-slate-800">Recent Customer Orders</h3>
              <p className="text-xs text-slate-500">Search and filter active shipments</p>
            </div>

            <div className="flex flex-col sm:flex-row items-center gap-3">
              {/* Search input */}
              <div className="relative w-full sm:w-64">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={e => setSearchQuery(e.target.value)}
                  placeholder="Search"
                  className="w-full pl-9 pr-3 py-1.5 text-xs border border-slate-300 rounded-md focus:border-[#711612] bg-white"
                />
              </div>

              {/* Status Filter */}
              <select
                value={statusFilter}
                onChange={e => setStatusFilter(e.target.value)}
                className="w-full sm:w-auto text-xs border border-slate-300 rounded-md py-1.5 px-3 bg-white font-medium text-slate-700"
              >
                <option value="ALL">All Statuses</option>
                {DASHBOARD_STATUSES.map(({ status: st }) => (
                  <option key={st} value={st}>{firstLoad ? st : `${st} (${countByStatus(st)})`}</option>
                ))}
              </select>
            </div>
          </div>

          {/* Orders: cards below 1280px (status + View always visible), table from 1280px up */}
          {showCards ? (
          <div className="divide-y divide-slate-200" data-testid="dashboard-order-cards">
            {firstLoad ? (
              <SkeletonRegion name="dashboard-orders" className="divide-y divide-slate-200">
                {Array.from({ length: 6 }).map((_, i) => (
                  <div key={i} className="px-4 py-3 flex items-center gap-3" aria-hidden="true">
                    <div className="flex-1 min-w-0 space-y-1.5">
                      <div className="flex items-center gap-2">
                        <Skeleton className="h-3.5 w-20" />
                        <Skeleton className="h-4 w-24 rounded" />
                      </div>
                      <Skeleton className="h-3.5 w-36 max-w-full" />
                      <Skeleton className="h-3 w-48 max-w-full" />
                    </div>
                    <Skeleton className="h-10 w-16 rounded flex-shrink-0" />
                  </div>
                ))}
              </SkeletonRegion>
            ) : paginatedOrders.length === 0 ? (
              <div className="py-12 text-center text-slate-400 text-xs">
                {loadError ? 'Orders could not be loaded. Press Retry above.' : 'No orders match your search criteria.'}
              </div>
            ) : (
              paginatedOrders.map(ord => (
                <div key={ord.orderId} className="px-4 py-3 flex items-center gap-3">
                  {ord.productImage && (
                    <img
                      src={ord.productImage}
                      alt={ord.productName}
                      onClick={() => openFull(ord, setSelectedOrder)}
                      className="w-12 h-12 rounded-lg object-cover border border-slate-200 bg-white flex-shrink-0 shadow-xs cursor-pointer"
                    />
                  )}
                  <div className="flex-1 min-w-0 space-y-0.5">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-mono font-bold text-[#711612] text-xs whitespace-nowrap">{ord.orderId}</span>
                      <span className={`inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold border whitespace-nowrap ${getStatusBadge(ord.status)}`}>
                        {ord.status}
                      </span>
                    </div>
                    <div dir="auto" className="text-xs font-semibold text-slate-900 truncate text-left" title={ord.customerName}>{ord.customerName}</div>
                    <div dir="auto" className="text-[11px] text-slate-500 truncate text-left flex items-center gap-1.5" title={ord.productName}>
                      <span className="truncate">{ord.productName}</span>
                      {ord.items && ord.items.length > 1 && (
                        <span className="px-1.5 py-0.5 rounded-full text-[9px] font-bold bg-amber-50 text-[#711612] border border-[#D4AF37]/50 whitespace-nowrap flex-shrink-0">
                          {ord.items.length} products
                        </span>
                      )}
                    </div>
                  </div>
                  <button
                    onClick={() => openFull(ord, setSelectedOrder)}
                    className="min-h-[40px] px-3 bg-[#711612]/10 hover:bg-[#711612] text-[#711612] hover:text-white rounded font-semibold text-xs transition inline-flex items-center gap-1 flex-shrink-0"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    <span>View</span>
                  </button>
                </div>
              ))
            )}
          </div>
          ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-100/70 border-b border-slate-200 text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                  <th className="py-3.5 px-4">Order ID</th>
                  <th className="py-3.5 px-4">Customer</th>
                  <th className="py-3.5 px-4">Product</th>
                  <th className="py-3.5 px-4">Status</th>
                  <th className="py-3.5 px-4">Est. Delivery</th>
                  <th className="py-3.5 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-xs text-slate-700">
                {firstLoad ? (
                  Array.from({ length: ITEMS_PER_PAGE }).map((_, i) => (
                    <tr key={i} aria-hidden="true" data-skeleton="dashboard-orders">
                      <td className="py-3.5 px-4"><Skeleton className="h-3.5 w-20" /></td>
                      <td className="py-3.5 px-4"><Skeleton className="h-3.5 w-32" /><Skeleton className="h-2.5 w-20 mt-1.5" /></td>
                      <td className="py-3.5 px-4"><Skeleton className="h-3.5 w-40" /></td>
                      <td className="py-3.5 px-4"><Skeleton className="h-4 w-24 rounded" /><Skeleton className="h-2.5 w-28 mt-1" /></td>
                      <td className="py-3.5 px-4"><Skeleton className="h-3.5 w-20" /></td>
                      <td className="py-3.5 px-4"><Skeleton className="h-6 w-14 rounded ml-auto" /></td>
                    </tr>
                  ))
                ) : paginatedOrders.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-12 text-center text-slate-400">
                      {loadError ? 'Orders could not be loaded. Press Retry above.' : 'No orders match your search criteria.'}
                    </td>
                  </tr>
                ) : (
                  paginatedOrders.map(ord => (
                    <tr key={ord.orderId} className="hover:bg-slate-50/80 transition-colors">
                      <td className="py-3.5 px-4 font-mono font-bold text-[#711612]">
                        {ord.orderId}
                      </td>
                      <td className="py-3.5 px-4">
                        <div dir="auto" className="font-semibold text-slate-900 truncate max-w-[12rem] text-left" title={ord.customerName}>{ord.customerName}</div>
                        <div className="text-[10px] text-slate-400">{ord.phone}</div>
                      </td>
                      <td className="py-3.5 px-4 max-w-xs font-medium">
                        <div className="flex items-center gap-2.5 min-w-0">
                          {ord.productImage && (
                            <img
                              src={ord.productImage}
                              alt={ord.productName}
                              onClick={() => openFull(ord, setSelectedOrder)}
                              className="w-9 h-9 rounded-md object-cover border border-slate-200 bg-white flex-shrink-0 shadow-xs cursor-pointer"
                            />
                          )}
                          <span className="truncate">{ord.productName}</span>
                          {ord.items && ord.items.length > 1 && (
                            <span className="px-1.5 py-0.5 rounded-full text-[9px] font-bold bg-amber-50 text-[#711612] border border-[#D4AF37]/50 whitespace-nowrap flex-shrink-0">
                              {ord.items.length} products
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="flex flex-col gap-0.5">
                          <span className={`inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold border w-fit ${getStatusBadge(ord.status)}`}>
                            {ord.status}
                          </span>
                          <span className="text-[10px] text-slate-400 font-mono">
                            {formatDateTime(ord.updatedAt || ord.createdAt)}
                          </span>
                        </div>
                      </td>
                      <td className="py-3.5 px-4 font-medium text-slate-700">
                        {ord.estimatedDelivery ? formatDisplayDate(ord.estimatedDelivery) : '—'}
                      </td>
                      <td className="py-3.5 px-4 text-right">
                        <button
                          onClick={() => openFull(ord, setSelectedOrder)}
                          className="px-2.5 py-1 bg-[#711612]/10 hover:bg-[#711612] text-[#711612] hover:text-white rounded font-semibold text-[11px] transition inline-flex items-center gap-1"
                        >
                          <Eye className="w-3 h-3" />
                          <span>View</span>
                        </button>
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
            {firstLoad ? <Skeleton className="h-4 w-56" /> : <div>
              Showing <span className="font-bold text-slate-900">{totalFilteredOrders > 0 ? startIndex + 1 : 0}</span> to{' '}
              <span className="font-bold text-slate-900">{endIndex}</span> of{' '}
              <span className="font-bold text-[#711612] font-mono">{totalFilteredOrders}</span> Orders
              <span className="ml-2 text-slate-400">(Page {currentPage} of {totalPages})</span>
            </div>}

            <div className="flex items-center gap-1.5">
              <button
                onClick={() => setCurrentPage(p => Math.max(p - 1, 1))}
                disabled={currentPage === 1}
                className="px-2.5 py-1 rounded border border-slate-300 hover:bg-white text-slate-700 font-medium disabled:opacity-40 disabled:cursor-not-allowed transition flex items-center gap-1 text-[11px]"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                <span>Prev</span>
              </button>

              <div className="flex items-center gap-1 font-semibold">
                {Array.from({ length: totalPages }, (_, i) => i + 1).map(page => (
                  <button
                    key={page}
                    onClick={() => setCurrentPage(page)}
                    className={`w-6 h-6 rounded text-[11px] font-bold transition ${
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
                className="px-2.5 py-1 rounded border border-slate-300 hover:bg-white text-slate-700 font-medium disabled:opacity-40 disabled:cursor-not-allowed transition flex items-center gap-1 text-[11px]"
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
        onClose={() => setSelectedOrder(null)}
        onStatusUpdate={handleStatusUpdate}
        onEditOrder={ord => {
          setSelectedOrder(null);
          navigate(`/admin/orders/${encodeURIComponent(ord.orderId)}/edit`, { state: { order: ord } });
        }}
        onDeleteOrder={handleDeleteOrder}
      />
    </AdminLayout>
  );
};
