import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Package, X, ArrowRight, Clock, AlertCircle } from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';
import { useAuth } from '../context/AuthContext';
import { PublicTrackingData } from '../types';
import { orderApi } from '../api';
import { formatDisplayDate, formatDateTime } from '../utils/formatters';
import { StatusTimeline } from './StatusTimeline';
import { accessErrorText, isAccountFixable } from '../utils/accessError';
import { Skeleton, SkeletonRegion, SkeletonStepper } from './skeleton';

// The track-order popup (box icon in the site header, "Track package" on /new). One component,
// so the lookup, the access rules (the server decides; signed-in customers send their token)
// and the translated refusals are the same everywhere.

export const TRACKING_OPEN_EVENT = 'ordercenter:open-tracking';

/** Opens the tracking popup of whichever header is on screen (site header or /new top bar). */
export function openTrackingPopup() {
  window.dispatchEvent(new Event(TRACKING_OPEN_EVENT));
}

/** Listens for openTrackingPopup() calls; returns [open, setOpen]. */
export function useTrackingPopup() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const onOpen = () => setOpen(true);
    window.addEventListener(TRACKING_OPEN_EVENT, onOpen);
    return () => window.removeEventListener(TRACKING_OPEN_EVENT, onOpen);
  }, []);
  return [open, setOpen] as const;
}

/** Standard users (signed in, not a linked customer, not admin) cannot track orders. */
export function useIsStandardUser() {
  const { user, isAuthenticated } = useAuth();
  return Boolean(isAuthenticated && user && user.role !== 'admin' && (!user.isCustomer || !user.customerId));
}

export const TrackingModal: React.FC<{ open: boolean; onClose: () => void }> = ({ open, onClose }) =>
  open ? <TrackingModalBody onClose={onClose} /> : null;

// Mounted only while open, so closing always starts the next lookup fresh.
const TrackingModalBody: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const { t, direction } = useLanguage();
  const isStandardUser = useIsStandardUser();
  const [trackingNumber, setTrackingNumber] = useState('');
  const [trackingResult, setTrackingResult] = useState<null | 'found' | 'notfound'>(null);
  const [trackingLoading, setTrackingLoading] = useState(false);
  const [trackingData, setTrackingData] = useState<PublicTrackingData | null>(null);
  const [selectedOrderId, setSelectedOrderId] = useState('');
  const [trackingError, setTrackingError] = useState('');
  const [trackingFixable, setTrackingFixable] = useState(false);
  const trackingInputRef = useRef<HTMLInputElement>(null);

  // the latest onClose, so a parent re-render never re-runs the open/close effect below
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    const id = setTimeout(() => trackingInputRef.current?.focus(), 100);
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && closeRef.current();
    window.addEventListener('keydown', onKey);
    // Body scroll lock while the popup is open
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      clearTimeout(id);
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, []);

  const handleTrack = async () => {
    const q = trackingNumber.trim();
    if (!q) return;
    setTrackingLoading(true);
    setTrackingResult(null);
    setTrackingData(null);
    setSelectedOrderId('');
    setTrackingError('');
    setTrackingFixable(false);
    try {
      const data = await orderApi.trackOrder(q);
      setTrackingData(data);
      setSelectedOrderId(data?.shipments?.[0]?.orderId || data?.orderId || '');
      setTrackingResult('found');
    } catch (err: any) {
      setTrackingResult('notfound');
      setTrackingError(accessErrorText(err, t, 'Order or invoice not found. Please verify your Order ID, Tracking Number, or Invoice ID.'));
      setTrackingFixable(isAccountFixable(err));
    } finally {
      setTrackingLoading(false);
    }
  };

  const shipmentsList: PublicTrackingData[] = trackingData
    ? (trackingData.shipments && trackingData.shipments.length > 0 ? trackingData.shipments : [trackingData])
    : [];
  const activeShipment: PublicTrackingData | null =
    shipmentsList.find((s) => s.orderId === selectedOrderId) || shipmentsList[0] || null;

  const handleCloseTracking = onClose;

  return (
    <div className="overlay" onClick={handleCloseTracking} data-testid="tracking-popup">
      <div
        className="modal w-full max-w-4xl mx-4 max-h-[90vh] overflow-y-auto"
        role="dialog"
        aria-modal="true"
        aria-label={t('tracking.title')}
        // the landing page scrolls with Lenis: let this box scroll on its own
        data-lenis-prevent
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between p-5 border-b border-bg-dark">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-sm bg-brand/10 flex items-center justify-center">
              <Package className="w-4 h-4 text-brand" />
            </div>
            <h2 className="font-display font-bold text-charcoal text-lg">
              {t('tracking.title')}
            </h2>
          </div>
          <button
            type="button"
            onClick={handleCloseTracking}
            aria-label={t('acct.close')}
            className="p-1.5 hover:text-brand transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Tracking Input */}
        <div className="p-5 space-y-4">
          {isStandardUser && (
            <div className="p-3.5 rounded-sm bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-center justify-between gap-3">
              <span>
                You are signed in as a <strong>Standard User</strong>. Orders and live tracking are restricted to verified customers.
              </span>
              <Link
                to="/account"
                onClick={handleCloseTracking}
                className="text-brand font-bold underline hover:opacity-80 flex-shrink-0"
              >
                Become a Customer
              </Link>
            </div>
          )}
          <div className="flex gap-3">
            <input
              ref={trackingInputRef}
              type="text"
              value={trackingNumber}
              onChange={e => setTrackingNumber(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && handleTrack()}
              placeholder={t('tracking.placeholder')}
              className="input-field flex-1 font-mono font-medium"
              dir={direction}
            />
            <button
              onClick={handleTrack}
              disabled={trackingLoading || !trackingNumber.trim()}
              className="btn-primary whitespace-nowrap disabled:opacity-60 disabled:cursor-not-allowed"
            >
              {trackingLoading ? (
                <span className="flex items-center gap-2">
                  <span className="w-4 h-4 border-2 border-white/40 border-t-white rounded-full animate-spin" />
                  Tracking...
                </span>
              ) : t('tracking.btn')}
            </button>
          </div>

          {/* While tracking: the result as a skeleton (8 info boxes + the stepper) */}
          {trackingLoading && (
            <SkeletonRegion name="header-track-result" className="mt-5 space-y-4">
              <div aria-hidden="true" className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                {[0, 1, 2, 3, 4, 5, 6, 7].map(i => (
                  <div key={i} className={`p-3 rounded-sm bg-bg border border-bg-dark space-y-1.5 ${i === 3 ? 'sm:col-span-2' : ''}`}>
                    <Skeleton className="h-2.5 w-16" />
                    <Skeleton className="h-4 w-24 max-w-full" />
                  </div>
                ))}
              </div>
              <div aria-hidden="true" className="border border-bg-dark rounded-sm p-4 bg-white space-y-4">
                <Skeleton className="h-4 w-32" />
                <SkeletonStepper variant="full" />
              </div>
              <div aria-hidden="true" className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-2">
                <Skeleton className="h-3 w-40" />
                <Skeleton className="h-3 w-48" />
              </div>
            </SkeletonRegion>
          )}

          {/* Result: Not Found or Forbidden */}
          {trackingResult === 'notfound' && (
            <div className="mt-4 p-4 rounded-sm bg-red-50 border border-red-200 flex items-center gap-3">
              <AlertCircle className="w-5 h-5 text-red-500 flex-shrink-0" />
              <div>
                <p className="text-sm font-semibold text-red-700">{t('access.title')}</p>
                <p className="text-xs text-red-500">{trackingError || 'Please check your Order ID, Tracking Number, or Invoice ID and try again.'}</p>
                {trackingFixable && (
                  <Link
                    to="/account"
                    onClick={handleCloseTracking}
                    className="inline-block mt-2 text-xs font-bold text-brand underline"
                  >
                    {t('access.openAccount')}
                  </Link>
                )}
              </div>
            </div>
          )}

          {/* Result: Found */}
          {trackingResult === 'found' && activeShipment && (
            <div className="mt-5 animate-fade-in space-y-4">
              {/* Invoice badge & multi-shipment selector when tracked by Invoice ID */}
              {trackingData?.matchedBy === 'invoice' && trackingData.invoiceId && (
                <div className="p-3 rounded-sm bg-bg border border-bg-dark space-y-2">
                  <div className="flex items-center justify-between gap-2 text-xs font-bold text-brand">
                    <span>
                      {t('track.invoiceId')} <bdi dir="ltr">#{trackingData.invoiceId}</bdi>
                    </span>
                    {shipmentsList.length > 1 && (
                      <span className="text-[11px] font-semibold text-charcoal-lighter">
                        {shipmentsList.length} {t('track.invoiceShipments')}
                      </span>
                    )}
                  </div>
                  {shipmentsList.length > 1 && (
                    <div className="flex flex-wrap gap-2">
                      {shipmentsList.map((shipment) => {
                        const isSelected = activeShipment.orderId === shipment.orderId;
                        return (
                          <button
                            key={shipment.orderId}
                            type="button"
                            onClick={() => setSelectedOrderId(shipment.orderId)}
                            className={`px-2.5 py-1.5 rounded-sm text-xs font-mono font-bold border transition ${
                              isSelected
                                ? 'bg-brand text-white border-brand'
                                : 'bg-white text-charcoal border-bg-dark hover:border-brand'
                            }`}
                          >
                            {shipment.orderId}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* Order Info Grid */}
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                <div className="p-3 rounded-sm bg-bg border border-bg-dark">
                  <div className="text-[10px] font-semibold text-charcoal-lighter tracking-widest uppercase mb-1">
                    {t('tracking.order')}
                  </div>
                  <div className="text-sm font-bold font-mono text-brand truncate" title={activeShipment.orderId}>
                    {activeShipment.orderId}
                  </div>
                </div>

                <div className="p-3 rounded-sm bg-bg border border-bg-dark">
                  <div className="text-[10px] font-semibold text-charcoal-lighter tracking-widest uppercase mb-1">
                    Customer
                  </div>
                  <div className="text-sm font-semibold text-charcoal truncate" title={activeShipment.customerName || 'Customer'}>
                    {activeShipment.customerName || 'Customer'}
                  </div>
                </div>

                <div className="p-3 rounded-sm bg-bg border border-bg-dark">
                  <div className="text-[10px] font-semibold text-charcoal-lighter tracking-widest uppercase mb-1">
                    {t('tracking.status')}
                  </div>
                  <div className="text-sm font-bold text-gold-dark">
                    {activeShipment.status}
                  </div>
                </div>

                <div className="p-3 rounded-sm bg-bg border border-bg-dark sm:col-span-2">
                  <div className="text-[10px] font-semibold text-charcoal-lighter tracking-widest uppercase mb-1">
                    {t('tracking.product')}
                  </div>
                  <div className="text-sm font-semibold text-charcoal truncate" title={activeShipment.productName}>
                    {activeShipment.productName}
                    {activeShipment.quantity > 1 ? ` (x${activeShipment.quantity})` : ''}
                  </div>
                </div>

                <div className="p-3 rounded-sm bg-bg border border-bg-dark">
                  <div className="text-[10px] font-semibold text-charcoal-lighter tracking-widest uppercase mb-1">
                    {t('tracking.estimated')}
                  </div>
                  <div className="text-sm font-semibold text-brand">
                    {formatDisplayDate(activeShipment.estimatedDelivery)}
                  </div>
                </div>

                <div className="p-3 rounded-sm bg-bg border border-bg-dark">
                  <div className="text-[10px] font-semibold text-charcoal-lighter tracking-widest uppercase mb-1">
                    {t('tracking.origin')}
                  </div>
                  <div className="text-sm font-semibold text-charcoal">
                    {activeShipment.originCountry || 'China'}
                  </div>
                </div>

                <div className="p-3 rounded-sm bg-bg border border-bg-dark">
                  <div className="text-[10px] font-semibold text-charcoal-lighter tracking-widest uppercase mb-1">
                    {t('tracking.destination')}
                  </div>
                  <div className="text-sm font-semibold text-charcoal">
                    {activeShipment.destinationCountry || 'Iraq'}
                  </div>
                </div>

                <div className="p-3 rounded-sm bg-bg border border-bg-dark">
                  <div className="text-[10px] font-semibold text-charcoal-lighter tracking-widest uppercase mb-1">
                    Shipping Method
                  </div>
                  <div className="text-sm font-semibold text-charcoal">
                    {activeShipment.shippingMethod || 'Express Air'}
                  </div>
                </div>
              </div>

              {/* Real Status Timeline */}
              <div className="border border-bg-dark rounded-sm p-4 bg-white">
                <h3 className="text-sm font-semibold text-charcoal mb-4 flex items-center gap-2">
                  <Clock className="w-4 h-4 text-brand" />
                  Order Timeline
                </h3>
                <StatusTimeline
                  currentStatus={activeShipment.status}
                  statusHistory={activeShipment.statusHistory}
                  showNotes={true}
                  estimatedDelivery={activeShipment.estimatedDelivery}
                  createdAt={activeShipment.createdAt}
                  shippingMethod={activeShipment.shippingMethod}
                />
              </div>

              <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-2">
                <p className="text-xs text-charcoal-lighter">
                  {t('tracking.updated')}: {activeShipment.updatedAt ? formatDateTime(activeShipment.updatedAt) : 'Recently'}
                </p>
                <Link
                  to={`/tracking?id=${encodeURIComponent(
                    trackingData?.matchedBy === 'invoice' && trackingData.invoiceId
                      ? trackingData.invoiceId
                      : activeShipment.orderId
                  )}`}
                  onClick={handleCloseTracking}
                  className="inline-flex items-center gap-2 text-xs font-bold text-brand hover:text-brand-dark hover:underline transition"
                >
                  <span>View Full Live Tracking Page</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </Link>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default TrackingModal;
