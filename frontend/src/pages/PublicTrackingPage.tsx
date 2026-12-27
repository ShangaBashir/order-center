import React, { useState, useEffect, useCallback } from 'react';
import { useSearchParams, useNavigate, Link } from 'react-router-dom';
import {
  Search, Package, AlertCircle, ArrowLeft, Lock, Sparkles, XCircle
} from 'lucide-react';
import { orderApi } from '../api';
import { PublicTrackingData } from '../types';
import { StatusTimeline, normalizeStatus } from '../components/StatusTimeline';
import { useRealtimeTracking } from '../utils/realtime';
import { formatOrderPrice } from '../utils/formatters';
import { useLocalDates } from '../utils/localDates';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import { accessErrorText, isAccountFixable } from '../utils/accessError';
import { statusLabel, placeLabel } from '../utils/customerText';
import { Skeleton, SkeletonRegion, SkeletonStepper } from '../components/skeleton';

export const PublicTrackingPage: React.FC = () => {
  const navigate = useNavigate();
  const { user, isAuthenticated } = useAuth();
  const { t } = useLanguage();
  const { date: localDate, dateTime: localDateTime } = useLocalDates();
  const [searchParams, setSearchParams] = useSearchParams();
  const initialId = searchParams.get('id') || searchParams.get('q') || '';

  const isStandardUser = Boolean(isAuthenticated && user && user.role !== 'admin' && (!user.isCustomer || !user.customerId));

  const [orderIdInput, setOrderIdInput] = useState(initialId);
  const [trackingData, setTrackingData] = useState<PublicTrackingData | null>(null);
  const [selectedOrderId, setSelectedOrderId] = useState<string>('');
  const [loading, setLoading] = useState(false);
  // The error is kept as the server's answer (or a text key) and translated when shown, so the text
  // follows the visitor's language even if it changes after the error arrived.
  const [errorInfo, setErrorInfo] = useState<{ err?: any; key?: string } | null>(null);
  const setErrorMsg = (v: '' | { err?: any; key?: string }) => setErrorInfo(v ? v : null);
  const errorMsg = !errorInfo
    ? ''
    : errorInfo.key
      ? t(errorInfo.key)
      : (errorInfo.err?.status === 404 && !errorInfo.err?.code)
        ? t('track.notFound')
        : accessErrorText(errorInfo.err, t, t('track.notFound'));
  const [errorFixable, setErrorFixable] = useState(false);
  // The server asked for sign-in (401): show a "Sign in to track" button
  const [needsSignIn, setNeedsSignIn] = useState(false);
  // The Order ID of the last SUCCESSFUL search. Live updates and polling only follow this one,
  // never the half-typed text in the search box.
  const [trackedId, setTrackedId] = useState('');

  const handleGoBack = () => {
    if (window.history.state && window.history.state.idx > 0) {
      navigate(-1);
    } else {
      navigate('/');
    }
  };

  const fetchTracking = async (idToSearch: string) => {
    if (!idToSearch.trim()) return;
    setLoading(true);
    setErrorMsg('');
    setErrorFixable(false);
    setNeedsSignIn(false);
    setTrackingData(null);
    setSelectedOrderId('');
    setTrackedId('');
    try {
      const data = await orderApi.trackOrder(idToSearch.trim());
      setTrackingData(data);
      const firstOrderId = data?.shipments?.[0]?.orderId || data?.orderId || '';
      setSelectedOrderId(firstOrderId);
      setTrackedId(
        data?.matchedBy === 'invoice' && data?.invoiceId
          ? data.invoiceId
          : (data?.orderId || idToSearch.trim())
      );
      if (searchParams.get('id') !== idToSearch.trim()) {
        setSearchParams({ id: idToSearch.trim() }, { replace: true });
      }
    } catch (err: any) {
      setErrorMsg({ err });
      setErrorFixable(isAccountFixable(err));
      setNeedsSignIn(err?.status === 401 || err?.code === 'SIGN_IN_REQUIRED');
    } finally {
      setLoading(false);
    }
  };

  const fetchTrackingSilent = useCallback(async (idToSearch: string) => {
    if (!idToSearch.trim()) return;
    try {
      const data = await orderApi.trackOrder(idToSearch.trim());
      setTrackingData(data);
      setErrorMsg('');
    } catch (err: any) {
      if (err?.status === 401 || err?.code === 'SIGN_IN_REQUIRED') {
        // Signed out meanwhile: stop following the order and offer sign-in
        setTrackingData(null);
        setTrackedId('');
        setNeedsSignIn(true);
        setErrorMsg({ err });
      } else if (err?.status === 404 || (err.message && err.message.toLowerCase().includes('not found'))) {
        setErrorMsg({ key: 'track.notFound' });
      }
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t]);

  const activeLookupId = trackedId;
  const shipmentsList: PublicTrackingData[] = trackingData
    ? (trackingData.shipments && trackingData.shipments.length > 0 ? trackingData.shipments : [trackingData])
    : [];
  const activeShipment: PublicTrackingData | null =
    shipmentsList.find((s) => s.orderId === selectedOrderId) || shipmentsList[0] || null;
  const realtimeTargetIds = shipmentsList.length > 0
    ? shipmentsList.map((s) => s.orderId).filter(Boolean)
    : activeLookupId;

  // Real-time SSE / Broadcast listener (only for an order/invoice that was found)
  const { isLivePulse } = useRealtimeTracking(realtimeTargetIds, (event) => {
    if (!activeLookupId) return;
    if (event.type === 'ORDER_DELETED' && shipmentsList.length <= 1) {
      setErrorMsg({ key: 'track.deleted' });
      setTrackingData(null);
      setSelectedOrderId('');
      setTrackedId('');
    } else {
      fetchTrackingSilent(activeLookupId);
    }
  });

  // Live polling fallback every 3 seconds, only after a successful search
  useEffect(() => {
    if (!activeLookupId) return;
    const interval = setInterval(() => {
      fetchTrackingSilent(activeLookupId);
    }, 3000);
    return () => clearInterval(interval);
  }, [activeLookupId, fetchTrackingSilent]);

  useEffect(() => {
    if (initialId && initialId.trim()) {
      fetchTracking(initialId.trim());
    }
  }, []);

  const isCanceledOrder = !!activeShipment && normalizeStatus(activeShipment.status) === 'Canceled';

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    fetchTracking(orderIdInput);
  };

  return (
    <div className="min-h-screen bg-[#EBEAE8] text-[#2C2C2C] flex flex-col justify-between">
      <div>
        {/* Header Bar */}
        <header className="bg-[#711612] text-white py-6 px-4 sm:px-8 border-b border-[#D4AF37]/40 shadow-md">
          <div className="max-w-5xl mx-auto flex items-center justify-center">
            <Link to="/" className="flex items-center gap-3 hover:opacity-90 transition">
              <img src="/logo.png" alt="Order Center Logo" className="h-10 w-auto object-contain" />
              <div className="text-start">
                <div className="font-display font-bold text-white text-lg">Order Center</div>
                <div className="text-[10px] text-[#D4AF37] font-semibold tracking-wider uppercase">{t('track.brandSub')}</div>
              </div>
            </Link>
          </div>
        </header>

        {/* Main Content Area */}
        <main className="max-w-4xl mx-auto px-4 sm:px-6 py-8 space-y-6">
          {/* Back to Previous Page Link */}
          <div>
            <button
              onClick={handleGoBack}
              className="inline-flex items-center gap-2 min-h-[40px] text-xs font-bold text-slate-600 hover:text-[#711612] transition bg-white hover:bg-slate-50 px-3.5 py-2 rounded-xl border border-slate-200 shadow-sm"
            >
              <ArrowLeft className="w-4 h-4 text-[#711612] rtl:rotate-180" />
              <span>{t('track.back')}</span>
            </button>
          </div>
          
          {/* Standard User Notice */}
          {isStandardUser && (
            <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 shadow-sm">
              <div className="flex items-center gap-2.5">
                <Lock className="w-5 h-5 text-amber-700 flex-shrink-0" />
                <span>{t('track.standardNotice')}</span>
              </div>
              <Link
                to="/account"
                className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-1.5 rounded-xl bg-[#711612] text-amber-300 hover:text-white font-bold text-xs shadow-sm flex-shrink-0"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>{t('track.becomeCustomer')}</span>
              </Link>
            </div>
          )}

          {/* Tracking Search Card */}
          <div className="bg-white rounded-xl shadow-xl border border-slate-200 p-6 sm:p-8 space-y-6">
            <div className="text-center space-y-2">
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-[#711612]/10 text-[#711612]">
                <Package className="w-3.5 h-3.5" />
                {t('track.badge')}
              </span>
              <h1 className="text-2xl sm:text-3xl font-display font-extrabold text-[#711612]">
                {t('track.title')}
              </h1>
              <p className="text-xs sm:text-sm text-slate-500 max-w-md mx-auto">
                {t('track.desc')}
              </p>
            </div>

            <form onSubmit={handleSearch} className="max-w-xl mx-auto space-y-3">
              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1 text-center">
                  {t('track.label')}
                </label>
                <div className="relative">
                  {/* The ID is typed left-to-right in every language, so the icon stays on the left */}
                  <Search className="w-5 h-5 text-slate-400 absolute left-4 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    required
                    value={orderIdInput}
                    onChange={e => setOrderIdInput(e.target.value)}
                    placeholder={t('track.placeholder')}
                    dir="ltr"
                    className="w-full pl-12 pr-4 py-3 text-base border-2 border-slate-300 rounded-lg focus:border-[#711612] font-mono font-bold tracking-wide shadow-sm text-slate-900 placeholder:font-sans placeholder:font-normal placeholder:tracking-normal placeholder:text-sm"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={loading || !orderIdInput.trim()}
                className="w-full py-3.5 bg-[#711612] hover:bg-[#57100d] text-white text-sm font-bold uppercase tracking-wider rounded-lg shadow-lg transition-all duration-200 border border-[#D4AF37]/30 flex items-center justify-center gap-2 disabled:opacity-60"
              >
                {loading ? (
                  <span className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                ) : (
                  <>
                    <Search className="w-4 h-4" />
                    <span>{t('track.button')}</span>
                  </>
                )}
              </button>
            </form>
          </div>

          {/* Error Notice */}
          {errorMsg && (
            <div className="bg-red-50 border border-red-200 text-red-700 p-4 rounded-lg text-xs sm:text-sm font-semibold flex items-center gap-3">
              <AlertCircle className="w-5 h-5 text-red-500 flex-shrink-0" />
              <div className="space-y-1">
                <span className="block">{errorMsg}</span>
                {errorFixable && (
                  <Link to="/account" className="inline-flex items-center min-h-[40px] text-xs font-bold text-[#711612] underline">
                    {t('access.openAccount')}
                  </Link>
                )}
                {needsSignIn && (
                  <Link
                    to="/login"
                    data-testid="track-sign-in"
                    className="inline-flex items-center gap-1.5 mt-1 min-h-[40px] px-3.5 py-1.5 rounded-lg bg-[#711612] hover:bg-[#57100d] text-white text-xs font-bold shadow-sm"
                  >
                    <Lock className="w-3.5 h-3.5" />
                    <span>{t('track.signIn')}</span>
                  </Link>
                )}
              </div>
            </div>
          )}

          {/* While searching: the result card as a skeleton (banner, 4 detail boxes, stepper) */}
          {loading && !trackingData && (
            <SkeletonRegion name="tracking-result" className="bg-white rounded-xl shadow-xl border border-slate-200 overflow-hidden divide-y divide-slate-200">
              <div aria-hidden="true" className="bg-[#711612] p-6 sm:p-8 flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-[#D4AF37]/40">
                <div className="space-y-2.5 flex-1">
                  <Skeleton tone="dark" className="h-3 w-40" />
                  <Skeleton tone="dark" className="h-7 w-64 max-w-full" />
                  <Skeleton tone="dark" className="h-4 w-80 max-w-full" />
                </div>
                <Skeleton tone="dark" className="h-[92px] w-full sm:w-[200px] rounded-lg" />
              </div>
              <div aria-hidden="true" className="p-6 grid grid-cols-2 sm:grid-cols-4 gap-4 bg-slate-50/70">
                {[0, 1, 2, 3].map(i => (
                  <div key={i} className="bg-white p-3.5 rounded-md border border-slate-200 space-y-1.5">
                    <Skeleton className="h-2.5 w-16" />
                    <Skeleton className="h-3.5 w-24 max-w-full" />
                  </div>
                ))}
              </div>
              <div aria-hidden="true" className="p-6 sm:p-8 space-y-4">
                <div className="border-b pb-2"><Skeleton className="h-4 w-36" /></div>
                <SkeletonStepper variant="full" />
              </div>
            </SkeletonRegion>
          )}

          {/* Multi-shipment selector when tracked via an Invoice ID with multiple linked orders */}
          {trackingData && trackingData.matchedBy === 'invoice' && shipmentsList.length > 1 && (
            <div className="bg-white rounded-xl shadow-md border border-slate-200 p-4 space-y-3 animate-fade-in">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-bold text-[#711612] uppercase tracking-wider">
                  <Package className="w-4 h-4" />
                  <span>
                    {t('track.invoiceId')} <bdi dir="ltr">#{trackingData.invoiceId}</bdi> — {t('track.invoiceShipments')} ({shipmentsList.length})
                  </span>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {shipmentsList.map((shipment) => {
                  const isSelected = activeShipment?.orderId === shipment.orderId;
                  const shipmentCanceled = normalizeStatus(shipment.status) === 'Canceled';
                  return (
                    <button
                      key={shipment.orderId}
                      type="button"
                      onClick={() => setSelectedOrderId(shipment.orderId)}
                      className={`text-start p-3 rounded-lg border transition-all ${
                        isSelected
                          ? 'bg-[#711612] text-white border-[#711612] shadow-md ring-2 ring-[#D4AF37]/50'
                          : 'bg-slate-50 hover:bg-slate-100 text-slate-800 border-slate-200'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <span className={`text-[11px] font-mono font-bold ${isSelected ? 'text-[#D4AF37]' : 'text-[#711612]'}`}>
                          <bdi dir="ltr">{shipment.orderId}</bdi>
                        </span>
                        <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                          shipmentCanceled
                            ? (isSelected ? 'bg-red-500/80 text-white' : 'bg-red-100 text-red-700')
                            : (isSelected ? 'bg-white/20 text-white' : 'bg-[#711612]/10 text-[#711612]')
                        }`}>
                          {shipmentCanceled ? t('track.canceledStatus') : statusLabel(shipment.status, t)}
                        </span>
                      </div>
                      <div className={`text-xs font-semibold truncate ${isSelected ? 'text-white' : 'text-slate-700'}`}>
                        <bdi>{shipment.productName}</bdi>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Tracking Result View */}
          {activeShipment && (
            <div className="bg-white rounded-xl shadow-xl border border-slate-200 overflow-hidden divide-y divide-slate-200 animate-fade-in">
              
              {/* Header Info Banner */}
              <div className="bg-[#711612] text-white p-6 sm:p-8 flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-[#D4AF37]/40">
                <div>
                  <div className="flex flex-wrap items-center gap-2 mb-1">
                    <span className="text-xs uppercase tracking-wider text-[#D4AF37] font-bold">
                      {t('track.orderId')}: <bdi dir="ltr">{activeShipment.orderId}</bdi>
                    </span>
                    {trackingData?.matchedBy === 'invoice' && trackingData.invoiceId && (
                      <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold bg-[#D4AF37]/20 text-[#D4AF37] border border-[#D4AF37]/40">
                        {t('track.invoiceId')}: <bdi dir="ltr" className="ms-1">#{trackingData.invoiceId}</bdi>
                      </span>
                    )}
                  </div>
                  <h2 className="text-xl sm:text-2xl font-bold break-words"><bdi>{activeShipment.productName}</bdi></h2>
                  <div className="flex flex-wrap items-center gap-2.5 mt-2 text-xs text-white/80">
                    {activeShipment.customerName && (
                      <>
                        <span className="font-bold text-white bg-white/20 px-2.5 py-0.5 rounded-full border border-white/30">
                          {t('track.customer')}: <bdi>{activeShipment.customerName}</bdi>
                        </span>
                        <span>•</span>
                      </>
                    )}
                    <span>{t('track.quantity')}: {activeShipment.quantity}</span>
                    <span>•</span>
                    <span className="font-bold text-[#D4AF37]">{t('track.total')}: <bdi dir="ltr">{formatOrderPrice(activeShipment.totalPrice, activeShipment.currency)}</bdi></span>
                    {activeShipment.shippingMethod && (
                      <>
                        <span>•</span>
                        <span>{t('track.method')}: {placeLabel('method', activeShipment.shippingMethod, t)}</span>
                      </>
                    )}
                  </div>
                </div>

                {isCanceledOrder ? (
                  <div data-testid="track-status-canceled" className="p-4 rounded-lg border text-end sm:min-w-[200px] bg-red-950/40 border-red-300/60">
                    <div className="flex items-center justify-end gap-1.5 mb-1">
                      <XCircle className="w-3.5 h-3.5 text-red-200" />
                      <span className="text-[10px] text-white/70 uppercase tracking-wider">{t('track.currentStatus')}</span>
                    </div>
                    <span className="inline-block text-base sm:text-lg font-extrabold text-white bg-red-600 px-3 py-0.5 rounded-md mt-0.5">{t('track.canceledStatus')}</span>
                    <span className="text-[10px] text-white/60 block mt-1.5">
                      {t('track.updated')}: <bdi>{localDateTime(activeShipment.updatedAt || '')}</bdi>
                    </span>
                  </div>
                ) : (
                <div className={`p-4 rounded-lg border text-end sm:min-w-[200px] transition-all duration-300 ${
                  isLivePulse 
                    ? 'bg-emerald-500/30 border-emerald-400 ring-2 ring-emerald-400' 
                    : 'bg-white/10 backdrop-blur border-white/20'
                }`}>
                  <div className="flex items-center justify-end gap-1.5 mb-1">
                    <span className="relative flex h-2 w-2">
                      <span className="animate-ping absolute inline-flex h-full w-2 rounded-full bg-emerald-400 opacity-75"></span>
                      <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500"></span>
                    </span>
                    <span className="text-[10px] text-emerald-300 font-bold uppercase tracking-wider">
                      {t('track.live')}
                    </span>
                  </div>
                  <span className="text-[10px] text-white/70 uppercase tracking-wider block">{t('track.currentStatus')}</span>
                  <span className="text-base sm:text-lg font-extrabold text-[#D4AF37] block mt-0.5">{statusLabel(activeShipment.status, t)}</span>
                  <span className="text-[10px] text-white/60 block mt-1">
                    {t('track.updated')}: <bdi>{localDateTime(activeShipment.updatedAt || '')}</bdi>
                  </span>
                </div>
                )}
              </div>

              {/* Shipping Overview Cards */}
              <div className={`p-6 grid grid-cols-2 gap-4 bg-slate-50/70 ${isCanceledOrder ? 'sm:grid-cols-3' : 'sm:grid-cols-4'}`}>
                <div className={`bg-white p-3.5 rounded-md border border-slate-200 min-w-0 ${isCanceledOrder ? 'col-span-2 sm:col-span-1' : ''}`}>
                  <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">{t('track.customer')}</span>
                  <span dir="auto" className="text-xs font-bold text-slate-800 block mt-0.5 truncate text-start" title={activeShipment.customerName || t('track.na')}>{activeShipment.customerName || t('track.na')}</span>
                </div>
                <div className="bg-white p-3.5 rounded-md border border-slate-200">
                  <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">{t('track.origin')}</span>
                  <span className="text-xs font-bold text-slate-800 block mt-0.5">{placeLabel('country', activeShipment.originCountry, t)}</span>
                </div>
                <div className="bg-white p-3.5 rounded-md border border-slate-200">
                  <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">{t('track.destination')}</span>
                  <span className="text-xs font-bold text-slate-800 block mt-0.5">{placeLabel('country', activeShipment.destinationCountry, t)}</span>
                </div>
                {/* A canceled order will not be delivered: no estimated delivery */}
                {!isCanceledOrder && (
                  <div className="bg-white p-3.5 rounded-md border border-slate-200">
                    <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">{t('track.eta')}</span>
                    <span className="text-xs font-bold text-[#711612] block mt-0.5"><bdi>{localDate(activeShipment.estimatedDelivery)}</bdi></span>
                  </div>
                )}
              </div>

              {/* Visual Order Timeline */}
              <div className="p-6 sm:p-8 space-y-4">
                <h3 className="text-sm font-bold text-[#711612] uppercase tracking-wider border-b pb-2">
                  {t('track.timeline')}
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

            </div>
          )}

        </main>
      </div>

      {/* Footer */}
      <footer className="bg-[#2C2C2C] text-white/50 text-xs py-6 text-center border-t border-white/10 mt-12">
        <p>© {new Date().getFullYear()} Order Center. {t('track.brandSub')}. {t('track.rights')}</p>
      </footer>
    </div>
  );
};
