import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  X, ExternalLink, Truck, User, Package, Edit, Trash2, MessageSquare, Lock
} from 'lucide-react';
import { AdminOrder, OrderStatus } from '../types';
import { StatusTimeline } from './StatusTimeline';
import { useSettings } from '../context/SettingsContext';
import { useAuth } from '../context/AuthContext';
import { hasUserPermission } from '../constants/adminStaffPermissions';
import { formatDisplayDate, formatDateTime } from '../utils/formatters';

import { ConfirmModal } from './ConfirmModal';
import { safeUrl } from '../utils/safeUrl';
import { Skeleton, SkeletonRegion } from './skeleton';

interface OrderDetailsModalProps {
  order: AdminOrder | null;
  onClose: () => void;
  onStatusUpdate?: (orderId: string, status: OrderStatus, note?: string) => Promise<void>;
  onEditOrder: (order: AdminOrder) => void;
  onDeleteOrder: (orderId: string) => Promise<void>;
}

export const OrderDetailsModal: React.FC<OrderDetailsModalProps> = ({
  order,
  onClose,
  onEditOrder,
  onDeleteOrder
}) => {
  const { usdToIqdRate, formatPriceWithIqd } = useSettings();
  const { user } = useAuth();
  const canEditOrders = hasUserPermission(user, ['orders.edit']);
  const canDeleteOrders = hasUserPermission(user, ['orders.delete']);

  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [showSecondDeleteConfirm, setShowSecondDeleteConfirm] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);

  if (!order) return null;

  const getStatusBadge = (status: string) => {
    switch (status) {
      case 'Purchased':
        return 'bg-amber-100 text-amber-900 border-amber-300';
      case 'Received in Warehouse':
      case 'In Office':
        return 'bg-sky-100 text-sky-900 border-sky-300';
      case 'Dispatched from Warehouse':
        return 'bg-[#711612]/10 text-[#711612] border-[#711612]/30 font-bold';
      case 'Arrived':
        return 'bg-indigo-100 text-indigo-900 border-indigo-300';
      case 'Done':
        return 'bg-emerald-100 text-emerald-900 border-emerald-300';
      case 'Canceled':
        return 'bg-red-100 text-red-900 border-red-300';
      default:
        return 'bg-slate-100 text-slate-800 border-slate-300';
    }
  };

  const handleFirstDeleteClick = () => {
    setShowDeleteConfirm(true);
  };

  const handleProceedToSecondConfirm = () => {
    setShowDeleteConfirm(false);
    setShowSecondDeleteConfirm(true);
  };

  const handleDeleteConfirm = async () => {
    setIsDeleting(true);
    try {
      await onDeleteOrder(order.orderId);
      setShowSecondDeleteConfirm(false);
      onClose();
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm overflow-y-auto animate-fade-in">
      <div className="relative bg-white rounded-lg shadow-2xl max-w-4xl w-full my-8 overflow-hidden border border-slate-200">
        
        {/* Modal Header: on phones the actions get their own row; the close (X) button always stays visible */}
        <div className="relative bg-[#711612] text-white ps-4 pe-14 sm:ps-6 sm:pe-16 py-4 sm:py-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[#D4AF37]/30">
          <div className="flex items-center gap-3 min-w-0">
            <div className="p-2 bg-[#D4AF37]/20 text-[#D4AF37] rounded-md font-mono font-bold text-sm border border-[#D4AF37]/40 whitespace-nowrap">
              {order.orderId}
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-lg font-bold">Order Details</h2>
                <span className={`px-2.5 py-0.5 rounded text-xs font-bold border shadow-xs ${getStatusBadge(order.status)}`}>
                  {order.status}
                </span>
              </div>
              <p className="text-xs text-white/70">Created: {formatDateTime(order.createdAt || '')}</p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {canEditOrders && (
              <button
                onClick={() => onEditOrder(order)}
                data-testid="modal-edit-order-btn"
                className="min-h-[40px] px-3.5 py-2 rounded text-xs font-semibold bg-white/10 hover:bg-white/20 text-white flex items-center gap-1.5 transition"
              >
                <Edit className="w-3.5 h-3.5" />
                <span>Edit</span>
              </button>
            )}
            {canDeleteOrders && (
              <button
                onClick={handleFirstDeleteClick}
                data-testid="modal-delete-order-btn"
                className="min-h-[40px] px-3.5 py-2 rounded text-xs font-semibold bg-red-600/80 hover:bg-red-600 text-white flex items-center gap-1.5 transition"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Delete</span>
              </button>
            )}
          </div>
          <button
            onClick={onClose}
            aria-label="Close"
            title="Close"
            className="absolute top-3 end-3 sm:top-1/2 sm:-translate-y-1/2 w-10 h-10 flex items-center justify-center rounded-md hover:bg-white/10 text-white/80 hover:text-white transition"
          >
            <X className="w-6 h-6" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-6 sm:p-8 space-y-8 max-h-[80vh] overflow-y-auto bg-slate-50/50">

          {/* Quick Info Bar */}
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 p-4 rounded-lg bg-white border border-slate-200 shadow-sm">
            <div>
              <div className="text-[11px] text-slate-400 uppercase tracking-wider font-semibold">Current Status</div>
              <div className="mt-1">
                <span className={`inline-flex items-center px-2.5 py-0.5 rounded text-xs font-bold border ${getStatusBadge(order.status)}`}>
                  {order.status}
                </span>
              </div>
            </div>
            <div>
              <div className="text-[11px] text-slate-400 uppercase tracking-wider font-semibold">Total Price</div>
              <div className="text-sm font-bold text-slate-800 mt-0.5">{formatPriceWithIqd(order.totalPrice).combinedStr}</div>
            </div>
            <div>
              <div className="text-[11px] text-slate-400 uppercase tracking-wider font-semibold">Est. Delivery</div>
              <div className="text-sm font-semibold text-slate-700 mt-0.5">{order.estimatedDelivery ? formatDisplayDate(order.estimatedDelivery) : '—'}</div>
              {order.approximateDeliveryDate && (
                <div className="text-[11px] text-amber-800 font-semibold mt-0.5">
                  Close Date: {formatDisplayDate(order.approximateDeliveryDate)}
                </div>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">

            {/* CUSTOMER INFORMATION */}
            <div className="bg-white p-5 rounded-lg border border-slate-200 shadow-sm space-y-3">
              <div className="flex items-center justify-between border-b pb-2">
                <div className="flex items-center gap-2 text-[#711612] font-bold text-sm">
                  <User className="w-4 h-4" />
                  <span>CUSTOMER INFORMATION</span>
                </div>
                <Link
                  to={`/admin/customers?search=${encodeURIComponent(order.customerName)}&phone=${encodeURIComponent(order.phone || '')}`}
                  className="text-xs text-[#711612] hover:text-[#94201C] hover:underline font-bold inline-flex items-center gap-1 transition"
                  title="Open customer profile in Customers Directory"
                >
                  <span>View Customer Profile</span>
                  <ExternalLink className="w-3 h-3" />
                </Link>
              </div>
              <div className="text-sm space-y-2 text-slate-700">
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-slate-900">Name:</span>
                  <Link
                    to={`/admin/customers?search=${encodeURIComponent(order.customerName)}&phone=${encodeURIComponent(order.phone || '')}`}
                    className="font-bold text-[#711612] hover:text-[#94201C] hover:underline inline-flex items-center gap-1 group"
                    title={`View ${order.customerName} in Customers Directory`}
                  >
                    <span>{order.customerName}</span>
                    <ExternalLink className="w-3 h-3 opacity-60 group-hover:opacity-100" />
                  </Link>
                </div>
                <div><span className="font-semibold text-slate-900">Phone:</span> {order.phone}</div>
                <div><span className="font-semibold text-slate-900">Email:</span> {order.email || 'N/A'}</div>
                <div><span className="font-semibold text-slate-900">Delivery Address:</span> {order.address}</div>
              </div>
            </div>

            {/* SHIPPING INFORMATION */}
            <div className="bg-white p-5 rounded-lg border border-slate-200 shadow-sm space-y-3">
              <div className="flex items-center gap-2 border-b pb-2 text-[#711612] font-bold text-sm">
                <Truck className="w-4 h-4" />
                <span>SHIPPING INFORMATION</span>
              </div>
              <div className="text-sm space-y-2 text-slate-700">
                <div><span className="font-semibold text-slate-900">Origin:</span> {order.originCountry || '—'}</div>
                <div><span className="font-semibold text-slate-900">Destination:</span> {order.destinationCountry || '—'}</div>
                <div><span className="font-semibold text-slate-900">Shipping Method:</span> {order.shippingMethod || '—'}</div>
                <div><span className="font-semibold text-slate-900">Est. Delivery:</span> {order.estimatedDelivery ? formatDisplayDate(order.estimatedDelivery) : '—'}</div>
              </div>
            </div>
          </div>

          {/* PRODUCT INFORMATION */}
          <div className="bg-white p-5 rounded-lg border border-slate-200 shadow-sm space-y-4">
            <div className="flex items-center justify-between border-b pb-2 text-[#711612] font-bold text-sm">
              <div className="flex items-center gap-2">
                <Package className="w-4 h-4" />
                <span>
                  PRODUCT INFORMATION
                  {order.items && order.items.length > 1 ? ` (${order.items.length} PRODUCTS)` : ''}
                </span>
              </div>
              {(!order.items || order.items.length <= 1) && order.productUrl && (
                <a
                  href={safeUrl(order.productUrl)}
                  target="_blank"
                  rel="noreferrer"
                  className="text-xs text-[#711612] hover:underline flex items-center gap-1 font-semibold"
                >
                  <span>Open Supplier URL</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              )}
            </div>

            {order.items && order.items.length > 1 ? (
              <div className="space-y-4">
                {order.items.map((it, idx) => (
                  <div key={idx} className="p-4 rounded-lg border border-slate-200 bg-slate-50/50 space-y-3">
                    <div className="flex items-start gap-3">
                      {it.productImage && (
                        <div className="w-16 h-16 rounded-lg overflow-hidden border border-slate-200 bg-white flex-shrink-0 shadow-xs">
                          <img src={it.productImage} alt={it.productName} className="w-full h-full object-cover" />
                        </div>
                      )}
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="px-2 py-0.5 rounded bg-[#711612]/10 text-[#711612] text-[10px] font-bold uppercase">
                            Product #{idx + 1}
                          </span>
                          <h4 className="font-bold text-slate-900 text-sm">{it.productName}</h4>
                        </div>
                        {it.productUrl && (
                          <a
                            href={safeUrl(it.productUrl)}
                            target="_blank"
                            rel="noreferrer"
                            className="text-xs text-[#711612] hover:underline font-semibold inline-flex items-center gap-1 mt-1"
                          >
                            <span>View Store Product Link</span>
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        )}
                      </div>
                      <div className="text-right font-mono flex-shrink-0">
                        <div className="text-[10px] uppercase font-bold text-slate-400">Item Total</div>
                        <div className="text-sm font-extrabold text-[#711612]">${(it.totalPrice || 0).toFixed(2)}</div>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs">
                      <div className="bg-white p-2.5 rounded border border-slate-200">
                        <span className="text-slate-400 block text-[10px] font-semibold">Qty</span>
                        <span className="font-bold text-slate-800 font-mono">{it.quantity || 1}</span>
                      </div>
                      <div className="bg-white p-2.5 rounded border border-slate-200">
                        <span className="text-slate-400 block text-[10px] font-semibold">Cost Price</span>
                        <span className="font-bold text-slate-800 font-mono">${(it.costPriceUsd || 0).toFixed(2)}</span>
                      </div>
                      <div className="bg-amber-50/40 p-2.5 rounded border border-[#D4AF37]/40">
                        <span className="text-slate-500 block text-[10px] font-semibold">Selling Price</span>
                        <span className="font-bold text-slate-900 font-mono">${(it.sellingPriceUsd || 0).toFixed(2)}</span>
                      </div>
                      <div className="bg-sky-50/40 p-2.5 rounded border border-sky-200">
                        <span className="text-slate-500 block text-[10px] font-semibold">
                          Shipping{it.shippingWeightKg && it.shippingWeightKg > 0 ? ` (${it.shippingWeightKg} kg)` : ''}
                        </span>
                        <span className="font-bold text-slate-800 font-mono">${(it.shippingFee || 0).toFixed(2)}</span>
                      </div>
                      <div className="bg-emerald-50/40 p-2.5 rounded border border-emerald-200">
                        <span className="text-emerald-700 block text-[10px] font-semibold">Discount</span>
                        <span className="font-bold text-emerald-700 font-mono">-${(it.discountUsd || 0).toFixed(2)}</span>
                      </div>
                    </div>
                  </div>
                ))}

                <div className="p-3.5 rounded-lg border border-[#D4AF37]/60 bg-amber-50/50 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-extrabold text-[#711612] uppercase tracking-wider">
                    Order Grand Total ({order.quantity || 0} total qty)
                  </span>
                  <span className="font-extrabold text-[#711612] text-base font-mono">
                    {order.totalPriceIqd !== undefined && order.totalPriceIqd > 0
                      ? `$${(order.totalPrice || 0).toFixed(2)} (${order.totalPriceIqd.toLocaleString()} IQD)`
                      : formatPriceWithIqd(order.totalPrice || 0).combinedStr}
                  </span>
                </div>
              </div>
            ) : (
            <div className="space-y-3">
              <div className="flex items-start gap-4">
                {/* The list copy leaves out uploaded photos: a photo-sized skeleton until the full order arrives */}
                {!order.productImage && order.productImageOmitted && (
                  <SkeletonRegion name="details-photo" className="w-20 h-20 flex-shrink-0">
                    <Skeleton className="w-20 h-20 rounded-xl" />
                  </SkeletonRegion>
                )}
                {order.productImage && (
                  <div className="w-20 h-20 rounded-xl overflow-hidden border border-slate-200 bg-white flex-shrink-0 shadow-xs">
                    <img
                      src={order.productImage}
                      alt={order.productName}
                      className="w-full h-full object-cover"
                    />
                  </div>
                )}
                <div className="flex-1 min-w-0">
                  <h4 className="font-bold text-slate-900 text-base">{order.productName}</h4>
                  {order.productUrl && (
                    <a
                      href={safeUrl(order.productUrl)}
                      target="_blank"
                      rel="noreferrer"
                      className="text-xs text-[#711612] hover:underline font-semibold inline-flex items-center gap-1 mt-1"
                    >
                      <span>View Store Product Link</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                </div>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                <div className="bg-slate-50 p-3 rounded-lg border border-slate-200">
                  <span className="text-slate-400 block text-[11px] font-semibold">Quantity</span>
                  <span className="font-bold text-slate-800 text-sm mt-0.5 block font-mono">{order.quantity || 1}</span>
                </div>
                <div className="bg-slate-50 p-3 rounded-lg border border-slate-200">
                  <span className="text-slate-400 block text-[11px] font-semibold">Cost Price</span>
                  <span className="font-bold text-slate-800 text-xs mt-0.5 block font-mono">
                    ${(order.costPriceUsd || 0).toFixed(2)}
                  </span>
                  <span className="text-[11px] text-slate-600 block font-mono">
                    {(order.costPriceIqd ?? Math.round((order.costPriceUsd || 0) * (order.costExchangeRate || order.exchangeRate || usdToIqdRate))).toLocaleString()} IQD
                  </span>
                  {order.costExchangeRate ? (
                    <span className="text-[10px] text-slate-400 block mt-0.5">
                      1 USD = {order.costExchangeRate.toLocaleString()} IQD
                    </span>
                  ) : null}
                </div>
                <div className="bg-amber-50/40 p-3 rounded-lg border border-[#D4AF37]/40">
                  <span className="text-slate-500 block text-[11px] font-semibold">Selling Price</span>
                  <span className="font-bold text-slate-900 text-xs mt-0.5 block font-mono">
                    ${(order.sellingPriceUsd ?? order.productPrice ?? 0).toFixed(2)}
                  </span>
                  <span className="text-[11px] text-slate-700 block font-mono">
                    {(order.sellingPriceIqd ?? Math.round((order.sellingPriceUsd ?? order.productPrice ?? 0) * (order.sellingExchangeRate || order.exchangeRate || usdToIqdRate))).toLocaleString()} IQD
                  </span>
                  {order.sellingExchangeRate ? (
                    <span className="text-[10px] text-slate-500 block mt-0.5">
                      1 USD = {order.sellingExchangeRate.toLocaleString()} IQD
                    </span>
                  ) : null}
                </div>
                <div className="bg-emerald-50/40 p-3 rounded-lg border border-emerald-200">
                  <span className="text-emerald-700 block text-[11px] font-semibold">Discount</span>
                  <span className="font-bold text-emerald-700 text-xs mt-0.5 block font-mono">
                    -${(order.discountUsd || 0).toFixed(2)}
                  </span>
                  <span className="text-[11px] text-emerald-700/80 block font-mono">
                    -{(order.discountIqd ?? Math.round((order.discountUsd || 0) * (order.discountExchangeRate || order.exchangeRate || usdToIqdRate))).toLocaleString()} IQD
                  </span>
                  {order.discountExchangeRate ? (
                    <span className="text-[10px] text-slate-500 block mt-0.5">
                      1 USD = {order.discountExchangeRate.toLocaleString()} IQD
                    </span>
                  ) : null}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                <div className="bg-sky-50/40 p-3 rounded-lg border border-sky-200/80 space-y-0.5">
                  <span className="text-slate-500 block text-[11px] font-semibold">
                    Shipping Fee{order.shippingWeightKg && order.shippingWeightKg > 0 ? ` (${order.shippingWeightKg} kg)` : ''}
                  </span>
                  <span className="font-bold text-slate-800 text-xs block font-mono">
                    Sell: ${(order.shippingFee || 0).toFixed(2)} ({(order.shippingFeeIqd ?? Math.round((order.shippingFee || 0) * (order.sellShippingExchangeRate || order.shippingExchangeRate || order.exchangeRate || usdToIqdRate))).toLocaleString()} IQD)
                  </span>
                  {(order.costShippingFeeUsd || 0) > 0 && (() => {
                    const wMult = order.shippingWeightKg && order.shippingWeightKg > 0 ? order.shippingWeightKg : 1;
                    const costShipUsd = Math.round(wMult * (order.costShippingFeeUsd || 0) * 100) / 100;
                    const costShipIqd = Math.round(wMult * (order.costShippingFeeIqd ?? Math.round((order.costShippingFeeUsd || 0) * (order.costShippingExchangeRate || order.exchangeRate || usdToIqdRate))));
                    return (
                      <span className="text-[11px] text-slate-600 block font-mono">
                        Cost: ${costShipUsd.toFixed(2)} ({costShipIqd.toLocaleString()} IQD)
                      </span>
                    );
                  })()}
                </div>
                <div className="bg-slate-50 p-3 rounded-lg border border-slate-200">
                  <span className="text-slate-400 block text-[11px] font-semibold">Estimated Profit</span>
                  {(() => {
                    const q = order.quantity || 1;
                    const sellU = order.sellingPriceUsd ?? order.productPrice ?? 0;
                    const costU = order.costPriceUsd || 0;
                    const wMult = order.shippingWeightKg && order.shippingWeightKg > 0 ? order.shippingWeightKg : 1;
                    const shipSell = order.shippingFee || 0;
                    const shipCost = Math.round(wMult * (order.costShippingFeeUsd || 0) * 100) / 100;
                    const discU = order.discountUsd || 0;
                    const prof = Math.round((q * sellU + shipSell - q * costU - shipCost - discU) * 100) / 100;
                    return (
                      <span className={`font-bold text-sm mt-0.5 block font-mono ${prof >= 0 ? 'text-emerald-700' : 'text-red-600'}`}>
                        {prof >= 0 ? '+' : ''}${prof.toFixed(2)}
                      </span>
                    );
                  })()}
                </div>
                <div className="p-3 rounded-lg border border-[#D4AF37]/50 bg-amber-50/40">
                  <span className="text-slate-500 block text-[11px] font-semibold">Total Price</span>
                  <span className="font-extrabold text-[#711612] text-sm mt-0.5 block font-mono">
                    {order.totalPriceIqd !== undefined && order.totalPriceIqd > 0
                      ? `$${(order.totalPrice || 0).toFixed(2)} (${order.totalPriceIqd.toLocaleString()} IQD)`
                      : order.currency === 'IQD'
                        ? `${(order.totalPrice || 0).toLocaleString()} IQD ($${((order.totalPrice || 0) / (usdToIqdRate || 1500)).toFixed(2)})`
                        : formatPriceWithIqd(order.totalPrice || 0).combinedStr
                    }
                  </span>
                  {order.exchangeRate ? (
                    <span className="text-[10px] text-slate-500 block mt-0.5" data-testid="order-exchange-rate">
                      Rate saved with order: 1 USD = {order.exchangeRate.toLocaleString()} IQD
                    </span>
                  ) : null}
                </div>
              </div>
            </div>
            )}
          </div>


          {/* CUSTOMER NOTE & INTERNAL NOTE (Clearly Separated) */}
          {(order.customerNote || order.internalNote || order.notes) && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {order.customerNote && (
                <div className="bg-sky-50/70 p-4 rounded-lg border border-sky-200 shadow-sm space-y-1 text-slate-800 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-sky-900 uppercase tracking-wider inline-flex items-center gap-1.5">
                      <MessageSquare className="w-3.5 h-3.5 text-sky-600" />
                      Customer Note
                    </span>
                  </div>
                  <p className="whitespace-pre-wrap pt-1">{order.customerNote}</p>
                </div>
              )}

              {(order.internalNote || order.notes) && (
                <div className="bg-amber-50/60 p-4 rounded-lg border border-[#D4AF37]/40 shadow-sm space-y-1 text-slate-800 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-[#711612] uppercase tracking-wider inline-flex items-center gap-1.5">
                      <Lock className="w-3.5 h-3.5 text-[#711612]" />
                      Internal Note
                    </span>
                    <span className="text-[10px] font-semibold text-[#711612] bg-white/80 border border-[#D4AF37]/50 px-2 py-0.5 rounded-full">
                      Admin Only
                    </span>
                  </div>
                  <p className="whitespace-pre-wrap pt-1">{order.internalNote || order.notes}</p>
                </div>
              )}
            </div>
          )}

          {/* VISUAL STATUS TIMELINE */}
          <div className="bg-white p-5 rounded-lg border border-slate-200 shadow-sm space-y-4">
            <div className="text-[#711612] font-bold text-sm border-b pb-2">
              ORDER STATUS TIMELINE & HISTORY
            </div>
            <StatusTimeline
              currentStatus={order.status}
              statusHistory={order.statusHistory}
              showNotes={true}
              estimatedDelivery={order.estimatedDelivery}
              createdAt={order.createdAt}
              shippingMethod={order.shippingMethod}
            />
          </div>

        </div>
      </div>

      <ConfirmModal
        isOpen={showDeleteConfirm}
        title="Delete Order"
        message={`Are you sure you want to delete order ${order.orderId}? This action cannot be undone.`}
        confirmText="Yes, Delete Order"
        cancelText="Cancel"
        type="danger"
        onConfirm={handleProceedToSecondConfirm}
        onCancel={() => setShowDeleteConfirm(false)}
      />

      <ConfirmModal
        isOpen={showSecondDeleteConfirm}
        title="Final Confirmation Required"
        message={`PLEASE CONFIRM: Are you absolutely sure you want to permanently delete order ${order.orderId}? All details for this order will be permanently removed.`}
        confirmText="Permanently Delete Order"
        cancelText="Cancel"
        type="danger"
        isLoading={isDeleting}
        onConfirm={handleDeleteConfirm}
        onCancel={() => setShowSecondDeleteConfirm(false)}
      />
    </div>
  );
};
