import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertCircle,
  Download,
  Eye,
  FileText,
  PenTool,
  Phone,
  Printer,
  RefreshCw,
  Stamp,
  User,
  X,
} from 'lucide-react';
import { invoiceApi, websiteContentApi } from '../api';
import { AdminInvoice, ResolvedInvoiceApprovalAssets } from '../types';
import {
  DEFAULT_INVOICE_BUSINESS_INFO,
  InvoiceBusinessInfo,
  InvoiceDocument,
} from './InvoiceDocument';
import { isSafariBrowser, printInvoiceElement } from '../utils/invoiceExport';
import { useRealtimeInvoices } from '../utils/realtime';

interface CustomerInvoicesSectionProps {
  customerId?: string;
  isAuthenticated: boolean;
  authLoading: boolean;
}

const fmtUsd = (n: number): string => {
  const num = Math.max(0, Number(n) || 0);
  return `$${num.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};

const getInvoiceMetrics = (inv: AdminInvoice) => {
  const subtotalUsd = Number(inv.subtotalUsd) || 0;
  const discountUsd = Number(inv.discountUsd) || 0;
  const netTotalUsd = Math.max(0, Math.round((subtotalUsd - discountUsd) * 100) / 100);
  const remainingUsd = Math.max(0, Math.round((Number(inv.remainingBalanceUsd) || 0) * 100) / 100);

  const recordedPayments = Array.isArray(inv.payments)
    ? inv.payments.filter((p) => (Number(p.amountUsd) || 0) > 0)
    : [];
  const totalPaidUsd =
    recordedPayments.length > 0
      ? Math.round(recordedPayments.reduce((s, p) => s + (Number(p.amountUsd) || 0), 0) * 100) / 100
      : Math.max(0, Math.round((Number(inv.advancePaymentUsd) || 0) * 100) / 100);

  const refundedFromEntries = Array.isArray(inv.refunds)
    ? inv.refunds.reduce((s, r) => s + (Number(r.amountUsd) || 0), 0)
    : 0;
  const totalRefundedUsd =
    refundedFromEntries > 0
      ? Math.round(refundedFromEntries * 100) / 100
      : Math.max(0, Math.round((Number(inv.totalRefundedUsd) || 0) * 100) / 100);

  const isPaid = remainingUsd <= 0 && (netTotalUsd > 0 || totalPaidUsd > 0);
  const isPartiallyPaid = !isPaid && totalPaidUsd > 0;
  const paymentStatus: 'Paid' | 'Partially Paid' | 'Unpaid' = isPaid
    ? 'Paid'
    : isPartiallyPaid
      ? 'Partially Paid'
      : 'Unpaid';

  const itemCount = Array.isArray(inv.items) ? inv.items.length : 0;

  return {
    subtotalUsd,
    discountUsd,
    netTotalUsd,
    remainingUsd,
    totalPaidUsd,
    totalRefundedUsd,
    paymentStatus,
    isPaid,
    itemCount,
    stampApplied: Boolean(inv.approval?.stampApplied),
    signatureApplied: Boolean(inv.approval?.signatureApplied),
  };
};

export const CustomerInvoicesSection: React.FC<CustomerInvoicesSectionProps> = ({
  customerId,
  isAuthenticated,
  authLoading,
}) => {
  const [invoices, setInvoices] = useState<AdminInvoice[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [businessInfo, setBusinessInfo] = useState<InvoiceBusinessInfo>(DEFAULT_INVOICE_BUSINESS_INFO);

  // Per-invoice independent busy states
  const [viewingIds, setViewingIds] = useState<Record<string, boolean>>({});
  const [printingIds, setPrintingIds] = useState<Record<string, boolean>>({});
  const [downloadingIds, setDownloadingIds] = useState<Record<string, boolean>>({});

  const printInFlightRef = useRef<Record<string, boolean>>({});
  const downloadInFlightRef = useRef<Record<string, boolean>>({});
  const previewRequestIdRef = useRef(0);
  const previewKeyRef = useRef<string | null>(null);
  const previewCacheRef = useRef<
    Record<string, { invoice: AdminInvoice; approvalAssets: ResolvedInvoiceApprovalAssets | null }>
  >({});

  // Safari direct-save fallback notice after async PDF download
  const [readyDownload, setReadyDownload] = useState<{
    invoiceId: string;
    filename: string;
    blobUrl: string;
  } | null>(null);
  const readyDownloadTimerRef = useRef<number | null>(null);

  // Portal-mounted Preview Modal & Print Container (kept 100% outside card DOM tree)
  const [previewInvoice, setPreviewInvoice] = useState<AdminInvoice | null>(null);
  const [previewAssets, setPreviewAssets] = useState<ResolvedInvoiceApprovalAssets | null>(null);
  const [previewRefreshing, setPreviewRefreshing] = useState(false);
  const previewSheetRef = useRef<HTMLDivElement>(null);

  const [directPrintInvoice, setDirectPrintInvoice] = useState<AdminInvoice | null>(null);
  const [directPrintAssets, setDirectPrintAssets] = useState<ResolvedInvoiceApprovalAssets | null>(null);
  const directPrintRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    return () => {
      if (readyDownloadTimerRef.current) window.clearTimeout(readyDownloadTimerRef.current);
    };
  }, []);

  const waitForNextFrames = () =>
    new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
    );

  const closePreviewModal = useCallback(() => {
    previewRequestIdRef.current += 1;
    previewKeyRef.current = null;
    setPreviewInvoice(null);
    setPreviewAssets(null);
    setPreviewRefreshing(false);
  }, []);

  // Load company branding matching AdminInvoices.tsx
  useEffect(() => {
    let cancelled = false;
    websiteContentApi
      .getContent()
      .then((content) => {
        if (cancelled || !content?.general) return;
        const g = content.general;
        const phones = [g.phone, g.secondaryPhone]
          .map((p) => (p || '').trim())
          .filter(Boolean);
        setBusinessInfo({
          companyNameEn: DEFAULT_INVOICE_BUSINESS_INFO.companyNameEn,
          companyNameKu: g.companyName?.ku || DEFAULT_INVOICE_BUSINESS_INFO.companyNameKu,
          descriptionKu: DEFAULT_INVOICE_BUSINESS_INFO.descriptionKu,
          phones: phones.length >= 2 ? phones : DEFAULT_INVOICE_BUSINESS_INFO.phones,
          email: g.email || DEFAULT_INVOICE_BUSINESS_INFO.email,
          addressKu: DEFAULT_INVOICE_BUSINESS_INFO.addressKu,
          logoUrl: '/invoice-logo.png',
        });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const fetchInvoices = useCallback(
    async (silent = false) => {
      if (authLoading || !isAuthenticated || !customerId) {
        setInvoices([]);
        previewCacheRef.current = {};
        return;
      }
      if (!silent) setLoading(true);
      try {
        const list = await invoiceApi.getMyInvoices();
        const nextList = Array.isArray(list) ? list : [];
        setInvoices(nextList);
        if (!silent) setError('');
      } catch (err: any) {
        if (!silent) {
          console.error('[CustomerInvoices] Failed to load invoices:', err);
          setError(err?.message || 'Could not load your invoices.');
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [authLoading, isAuthenticated, customerId]
  );

  const refreshOpenPreview = useCallback(
    async (targetKey?: string | null) => {
      const key = targetKey ?? previewKeyRef.current;
      if (!key) return;
      const reqId = ++previewRequestIdRef.current;
      setPreviewRefreshing(true);
      try {
        const data = await invoiceApi.getMyInvoicePreview(key);
        previewCacheRef.current[key] = {
          invoice: data.invoice,
          approvalAssets: data.approvalAssets || null,
        };
        if (previewRequestIdRef.current === reqId && previewKeyRef.current === key) {
          setPreviewInvoice(data.invoice);
          setPreviewAssets(data.approvalAssets || null);
        }
      } catch (err: any) {
        if (previewRequestIdRef.current === reqId && (err?.status === 404 || err?.status === 403)) {
          if (previewKeyRef.current === key) {
            closePreviewModal();
            setError('This invoice is no longer available.');
          }
        }
      } finally {
        if (previewRequestIdRef.current === reqId) setPreviewRefreshing(false);
      }
    },
    [closePreviewModal]
  );

  useEffect(() => {
    fetchInvoices(false);
  }, [fetchInvoices]);

  // Real-time synchronization via existing SSE stream (event-driven — zero polling DOM churn!)
  useRealtimeInvoices((event) => {
    if (!isAuthenticated || !customerId) return;
    fetchInvoices(true);
    const openKey = previewKeyRef.current;
    if (!openKey) return;
    if (
      event.type === 'INVOICE_DELETED' &&
      event.invoiceId &&
      (event.invoiceId === openKey || event.invoiceId === previewInvoice?.invoiceId)
    ) {
      closePreviewModal();
      setError('This invoice was removed by the administrator.');
      return;
    }
    refreshOpenPreview(openKey);
  });

  // Refresh silently only when returning to the browser tab
  useEffect(() => {
    if (authLoading || !isAuthenticated || !customerId) return;
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        fetchInvoices(true);
        if (previewKeyRef.current) refreshOpenPreview(previewKeyRef.current);
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [authLoading, isAuthenticated, customerId, fetchInvoices, refreshOpenPreview]);

  // Close preview on Escape
  useEffect(() => {
    if (!previewInvoice) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closePreviewModal();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [previewInvoice, closePreviewModal]);

  const handleViewInvoice = async (inv: AdminInvoice) => {
    const key = inv._id || inv.invoiceId;
    if (!key) {
      setError('Invoice identifier is missing. Please refresh and try again.');
      return;
    }
    setError('');
    const reqId = ++previewRequestIdRef.current;
    previewKeyRef.current = key;
    setViewingIds((prev) => ({ ...prev, [key]: true }));

    const cached = previewCacheRef.current[key] || previewCacheRef.current[inv.invoiceId];
    setPreviewInvoice(cached ? cached.invoice : inv);
    setPreviewAssets(cached ? cached.approvalAssets : null);
    setPreviewRefreshing(true);

    try {
      const data = await invoiceApi.getMyInvoicePreview(key);
      previewCacheRef.current[key] = {
        invoice: data.invoice,
        approvalAssets: data.approvalAssets || null,
      };
      if (data.invoice?.invoiceId && data.invoice.invoiceId !== key) {
        previewCacheRef.current[data.invoice.invoiceId] = previewCacheRef.current[key];
      }
      if (previewRequestIdRef.current === reqId) {
        setPreviewInvoice(data.invoice);
        setPreviewAssets(data.approvalAssets || null);
      }
    } catch (err: any) {
      console.error(`[CustomerInvoices] View Invoice failed for #${inv.invoiceId}:`, err);
      if (previewRequestIdRef.current === reqId) {
        if (err?.status === 404 || err?.status === 403 || err?.status === 401) {
          closePreviewModal();
        }
        setError(err?.message || 'Could not load invoice preview.');
      }
    } finally {
      if (previewRequestIdRef.current === reqId) setPreviewRefreshing(false);
      setViewingIds((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
    }
  };

  const handlePrintFromCard = async (inv: AdminInvoice) => {
    const key = inv._id || inv.invoiceId;
    if (!key || printInFlightRef.current[key]) return;
    setError('');
    printInFlightRef.current[key] = true;
    setPrintingIds((prev) => ({ ...prev, [key]: true }));
    try {
      let payload = previewCacheRef.current[key] || previewCacheRef.current[inv.invoiceId];
      if (!payload) {
        const data = await invoiceApi.getMyInvoicePreview(key);
        payload = { invoice: data.invoice, approvalAssets: data.approvalAssets || null };
        previewCacheRef.current[key] = payload;
        if (data.invoice?.invoiceId && data.invoice.invoiceId !== key) {
          previewCacheRef.current[data.invoice.invoiceId] = payload;
        }
      }
      setDirectPrintInvoice(payload.invoice);
      setDirectPrintAssets(payload.approvalAssets || null);
      await waitForNextFrames();
      if (!directPrintRef.current) await waitForNextFrames();
      if (!directPrintRef.current) {
        throw new Error('Invoice document could not be prepared for printing. Please try again.');
      }
      await printInvoiceElement(directPrintRef.current, `Invoice #${payload.invoice.invoiceId}`);
    } catch (err: any) {
      console.error(`[CustomerInvoices] Print Invoice failed for #${inv.invoiceId}:`, err);
      setError(err?.message || 'Could not prepare invoice for printing.');
    } finally {
      printInFlightRef.current[key] = false;
      setDirectPrintInvoice(null);
      setDirectPrintAssets(null);
      setPrintingIds((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
    }
  };

  const handlePrintFromPreview = async () => {
    if (!previewInvoice) return;
    const key = previewInvoice._id || previewInvoice.invoiceId;
    if (!key || printInFlightRef.current[key]) return;
    if (!previewSheetRef.current) {
      setError('Invoice preview is still loading. Please try again.');
      return;
    }
    setError('');
    printInFlightRef.current[key] = true;
    setPrintingIds((prev) => ({ ...prev, [key]: true }));
    try {
      await printInvoiceElement(previewSheetRef.current, `Invoice #${previewInvoice.invoiceId}`);
    } catch (err: any) {
      console.error(`[CustomerInvoices] Print from preview failed for #${previewInvoice.invoiceId}:`, err);
      setError(err?.message || 'Could not print invoice.');
    } finally {
      printInFlightRef.current[key] = false;
      setPrintingIds((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
    }
  };

  const handleDownloadPdf = async (inv: AdminInvoice) => {
    const key = inv._id || inv.invoiceId;
    if (!key || downloadInFlightRef.current[key]) return;
    setError('');
    downloadInFlightRef.current[key] = true;
    setDownloadingIds((prev) => ({ ...prev, [key]: true }));
    try {
      const result = await invoiceApi.downloadMyInvoicePdf(key, inv.invoiceId);
      if (isSafariBrowser() && result?.blobUrl) {
        if (readyDownloadTimerRef.current) window.clearTimeout(readyDownloadTimerRef.current);
        setReadyDownload({
          invoiceId: inv.invoiceId,
          filename: result.filename,
          blobUrl: result.blobUrl,
        });
        readyDownloadTimerRef.current = window.setTimeout(() => setReadyDownload(null), 55000);
      }
    } catch (err: any) {
      console.error(`[CustomerInvoices] Download PDF failed for #${inv.invoiceId}:`, err);
      setError(err?.message || 'Could not download invoice PDF.');
    } finally {
      downloadInFlightRef.current[key] = false;
      setDownloadingIds((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
    }
  };

  const previewModalNode =
    previewInvoice && typeof document !== 'undefined'
      ? createPortal(
          <div
            className="fixed inset-0 z-50 flex flex-col bg-black/75 backdrop-blur-sm"
            role="dialog"
            aria-modal="true"
            aria-label={`Invoice #${previewInvoice.invoiceId} Preview`}
            data-testid="customer-invoice-preview-modal"
            onClick={closePreviewModal}
          >
            <div
              className="bg-[#18181B] text-white px-4 sm:px-6 py-3.5 flex flex-wrap items-center justify-between gap-3 border-b border-white/10 shadow-lg"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center gap-3 min-w-0">
                <span
                  dir="ltr"
                  className="px-2.5 py-1 rounded bg-[#711612] border border-[#D4AF37]/50 font-mono font-bold text-xs text-[#D4AF37] whitespace-nowrap"
                >
                  #{previewInvoice.invoiceId}
                </span>
                <div className="min-w-0">
                  <div className="text-sm font-bold flex items-center gap-2 flex-wrap">
                    <span>Official Invoice Preview</span>
                    {previewInvoice.approval?.stampApplied && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-400/40 text-[10px] font-bold">
                        <Stamp className="w-3 h-3" />
                        <span>Stamped</span>
                      </span>
                    )}
                    {previewInvoice.approval?.signatureApplied && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-sky-500/20 text-sky-300 border border-sky-400/40 text-[10px] font-bold">
                        <PenTool className="w-3 h-3" />
                        <span>Signed</span>
                      </span>
                    )}
                    {previewRefreshing && <RefreshCw className="w-3.5 h-3.5 animate-spin text-[#D4AF37]" />}
                  </div>
                  <div className="text-[11px] text-slate-400 truncate">
                    {previewInvoice.customerName || 'Customer'} · {previewInvoice.invoiceDate}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  disabled={Boolean(printingIds[previewInvoice._id || previewInvoice.invoiceId])}
                  onClick={handlePrintFromPreview}
                  data-testid="customer-preview-print-btn"
                  className="min-h-[40px] px-4 py-2 rounded-md bg-white/10 hover:bg-white/20 text-white text-xs font-bold flex items-center gap-1.5 disabled:opacity-50"
                >
                  {printingIds[previewInvoice._id || previewInvoice.invoiceId] ? (
                    <RefreshCw className="w-4 h-4 animate-spin" />
                  ) : (
                    <Printer className="w-4 h-4" />
                  )}
                  <span>Print (A4)</span>
                </button>
                <button
                  type="button"
                  disabled={Boolean(downloadingIds[previewInvoice._id || previewInvoice.invoiceId])}
                  onClick={() => handleDownloadPdf(previewInvoice)}
                  data-testid="customer-preview-download-btn"
                  className="min-h-[40px] px-4 py-2 rounded-md bg-[#711612] hover:bg-[#8B1E1A] text-white text-xs font-bold border border-[#D4AF37]/40 shadow flex items-center gap-1.5 disabled:opacity-50"
                >
                  {downloadingIds[previewInvoice._id || previewInvoice.invoiceId] ? (
                    <RefreshCw className="w-4 h-4 animate-spin text-[#D4AF37]" />
                  ) : (
                    <Download className="w-4 h-4 text-[#D4AF37]" />
                  )}
                  <span>Download PDF</span>
                </button>
                <button
                  type="button"
                  onClick={closePreviewModal}
                  aria-label="Close Preview"
                  className="w-10 h-10 flex items-center justify-center rounded-md hover:bg-white/10 text-slate-300 hover:text-white"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div
              className="flex-1 overflow-auto p-3 sm:p-8 flex justify-start sm:justify-center items-start"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="min-w-fit">
                <InvoiceDocument
                  ref={previewSheetRef}
                  invoice={previewInvoice}
                  businessInfo={businessInfo}
                  approvalAssets={previewAssets}
                />
              </div>
            </div>
          </div>,
          document.body
        )
      : null;

  const directPrintNode =
    directPrintInvoice && typeof document !== 'undefined'
      ? createPortal(
          <div
            aria-hidden="true"
            style={{
              position: 'fixed',
              left: '-9999px',
              top: 0,
              width: '794px',
              opacity: 0.01,
              visibility: 'visible',
              pointerEvents: 'none',
              zIndex: -1,
            }}
          >
            <InvoiceDocument
              ref={directPrintRef}
              invoice={directPrintInvoice}
              businessInfo={businessInfo}
              approvalAssets={directPrintAssets}
            />
          </div>,
          document.body
        )
      : null;

  return (
    <section
      className="rounded-2xl bg-white p-5 sm:p-6 border border-slate-200 shadow-sm space-y-4 mt-5"
      data-testid="customer-my-invoices"
      aria-label="My Invoices"
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-100">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="p-2 rounded-xl bg-amber-50 text-[#711612] border border-[#D4AF37]/40 flex-shrink-0">
            <FileText className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2 flex-wrap">
              <span>My Invoices</span>
              <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-50 text-[#711612] border border-[#D4AF37]/40">
                {invoices.length}
              </span>
            </h3>
            <p className="text-[11px] text-slate-500">
              View, print, or download your official A4 invoices with company stamp &amp; signature when applied.
            </p>
          </div>
        </div>
      </div>

      {/* Error */}
      {error && (
        <div
          role="alert"
          className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-semibold flex items-center justify-between gap-2"
        >
          <span className="flex items-center gap-2 min-w-0">
            <AlertCircle className="w-4 h-4 flex-shrink-0" />
            <span className="break-words">{error}</span>
          </span>
          <button
            type="button"
            onClick={() => setError('')}
            aria-label="Dismiss error"
            className="p-1 rounded hover:bg-red-100 text-red-600 flex-shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Safari ready-to-save direct anchor bar */}
      {readyDownload && (
        <div
          role="status"
          data-testid="customer-invoice-ready-download"
          className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs font-semibold flex flex-wrap items-center justify-between gap-2"
        >
          <span>PDF ready for Invoice #{readyDownload.invoiceId}. If it did not save automatically:</span>
          <div className="flex items-center gap-2">
            <a
              href={readyDownload.blobUrl}
              download={readyDownload.filename}
              className="px-3 py-1.5 rounded-lg bg-[#711612] hover:bg-[#57100d] text-white font-bold inline-flex items-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5 text-[#D4AF37]" />
              <span>Save PDF</span>
            </a>
            <button
              type="button"
              onClick={() => setReadyDownload(null)}
              aria-label="Dismiss download notice"
              className="p-1 rounded hover:bg-emerald-100 text-emerald-700"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Cards (Clean standard DOM: NO overflow-hidden, NO card transition, NO grid->flex switching) */}
      {loading && invoices.length === 0 ? (
        <div className="py-8 text-center text-xs text-slate-500 flex items-center justify-center gap-2">
          <RefreshCw className="w-4 h-4 animate-spin text-[#711612]" />
          <span>Loading your invoices...</span>
        </div>
      ) : invoices.length === 0 ? (
        <div className="p-6 text-center bg-slate-50/70 rounded-xl border border-dashed border-slate-200 text-xs text-slate-500">
          No invoices have been issued for your account yet.
        </div>
      ) : (
        <div className="space-y-3.5">
          {invoices.map((inv) => {
            const invKey = inv._id || inv.invoiceId;
            const m = getInvoiceMetrics(inv);
            const isViewing = Boolean(viewingIds[invKey]);
            const isPrinting = Boolean(printingIds[invKey]);
            const isDownloading = Boolean(downloadingIds[invKey]);

            const paymentBadgeClass =
              m.paymentStatus === 'Paid'
                ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
                : m.paymentStatus === 'Partially Paid'
                  ? 'bg-amber-50 text-amber-800 border-amber-300'
                  : 'bg-rose-50 text-rose-800 border-rose-200';

            return (
              <article
                key={invKey}
                data-testid={`customer-invoice-card-${inv.invoiceId}`}
                className="rounded-xl border border-slate-200 bg-white shadow-sm"
              >
                {/* Top Row */}
                <div className="px-4 py-3 rounded-t-xl bg-[#FAF8F5] border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 flex-wrap">
                    <span
                      dir="ltr"
                      className="px-2.5 py-0.5 rounded bg-amber-50 border border-[#D4AF37]/60 text-[#711612] font-mono font-extrabold text-xs whitespace-nowrap"
                    >
                      #{inv.invoiceId}
                    </span>
                    <span dir="ltr" className="text-[11px] font-mono font-semibold text-slate-500 whitespace-nowrap">
                      {inv.invoiceDate}
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span
                      data-testid={`customer-invoice-payment-status-${inv.invoiceId}`}
                      className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[10px] font-bold border ${paymentBadgeClass}`}
                    >
                      {m.paymentStatus}
                    </span>
                    {m.totalRefundedUsd > 0 && (
                      <span
                        dir="ltr"
                        className="inline-flex items-center px-2 py-0.5 rounded-full bg-red-50 text-red-700 border border-red-200 text-[10px] font-bold font-mono"
                      >
                        Refund: −{fmtUsd(m.totalRefundedUsd)}
                      </span>
                    )}
                    <span
                      data-testid={`customer-invoice-stamp-status-${inv.invoiceId}`}
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[10px] font-bold ${
                        m.stampApplied
                          ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                          : 'bg-slate-50 text-slate-500 border-slate-200'
                      }`}
                    >
                      <Stamp className="w-3 h-3" />
                      <span>{m.stampApplied ? 'Stamped' : 'Not Stamped'}</span>
                    </span>
                    <span
                      data-testid={`customer-invoice-signature-status-${inv.invoiceId}`}
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[10px] font-bold ${
                        m.signatureApplied
                          ? 'bg-sky-50 text-sky-800 border-sky-200'
                          : 'bg-slate-50 text-slate-500 border-slate-200'
                      }`}
                    >
                      <PenTool className="w-3 h-3" />
                      <span>{m.signatureApplied ? 'Signed' : 'Not Signed'}</span>
                    </span>
                  </div>
                </div>

                {/* Body */}
                <div className="p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2 min-w-0">
                      <User className="w-3.5 h-3.5 text-[#711612] flex-shrink-0" />
                      <span dir="auto" className="font-bold text-slate-900 truncate">
                        {inv.customerName || '—'}
                      </span>
                    </div>
                    {inv.customerPhone && (
                      <div className="flex items-center gap-1.5 text-slate-600 font-mono text-[11px]" dir="ltr">
                        <Phone className="w-3 h-3 text-[#D4AF37] flex-shrink-0" />
                        <span>{inv.customerPhone}</span>
                      </div>
                    )}
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                    <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200/80">
                      <div className="text-[10px] uppercase tracking-wider font-semibold text-slate-500">
                        Total Amount
                      </div>
                      <div dir="ltr" className="text-sm font-extrabold text-slate-900 font-mono mt-0.5">
                        {fmtUsd(m.netTotalUsd)}
                      </div>
                      {m.discountUsd > 0 && (
                        <div dir="ltr" className="text-[10px] text-emerald-700 font-mono">
                          Subtotal {fmtUsd(m.subtotalUsd)} · −{fmtUsd(m.discountUsd)}
                        </div>
                      )}
                    </div>

                    <div
                      className={`p-2.5 rounded-lg border ${
                        m.isPaid ? 'bg-emerald-50/70 border-emerald-200/90' : 'bg-amber-50/60 border-[#D4AF37]/40'
                      }`}
                    >
                      <div className="text-[10px] uppercase tracking-wider font-semibold text-slate-500">
                        Remaining Balance
                      </div>
                      <div
                        dir="ltr"
                        className={`text-sm font-extrabold font-mono mt-0.5 ${
                          m.isPaid ? 'text-emerald-700' : 'text-[#711612]'
                        }`}
                      >
                        {fmtUsd(m.remainingUsd)}
                      </div>
                      {m.totalPaidUsd > 0 && (
                        <div dir="ltr" className="text-[10px] text-slate-600 font-mono">
                          Paid {fmtUsd(m.totalPaidUsd)}
                        </div>
                      )}
                    </div>

                    <div className="col-span-2 sm:col-span-1 p-2.5 rounded-lg bg-slate-50 border border-slate-200/80 flex sm:flex-col items-center sm:items-start justify-between">
                      <div className="text-[10px] uppercase tracking-wider font-semibold text-slate-500">
                        Items
                      </div>
                      <div className="text-sm font-bold text-slate-800 font-mono sm:mt-0.5">
                        {m.itemCount} {m.itemCount === 1 ? 'item' : 'items'}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Standard Flex Action Bar (Native Buttons in Normal Flow) */}
                <div className="px-4 py-3 rounded-b-xl bg-slate-50/80 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center sm:justify-end gap-2">
                  <button
                    type="button"
                    disabled={isViewing}
                    onClick={() => handleViewInvoice(inv)}
                    data-testid={`customer-view-invoice-${inv.invoiceId}`}
                    className="min-h-[40px] px-4 py-2 rounded-xl bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                  >
                    {isViewing ? (
                      <RefreshCw className="w-3.5 h-3.5 animate-spin text-[#711612]" />
                    ) : (
                      <Eye className="w-3.5 h-3.5 text-[#711612]" />
                    )}
                    <span>{isViewing ? 'Opening Invoice...' : 'View Invoice'}</span>
                  </button>

                  <button
                    type="button"
                    disabled={isPrinting}
                    onClick={() => handlePrintFromCard(inv)}
                    data-testid={`customer-print-invoice-${inv.invoiceId}`}
                    className="min-h-[40px] px-4 py-2 rounded-xl bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                  >
                    {isPrinting ? (
                      <RefreshCw className="w-3.5 h-3.5 animate-spin text-[#711612]" />
                    ) : (
                      <Printer className="w-3.5 h-3.5 text-[#711612]" />
                    )}
                    <span>{isPrinting ? 'Preparing Print...' : 'Print Invoice'}</span>
                  </button>

                  <button
                    type="button"
                    disabled={isDownloading}
                    onClick={() => handleDownloadPdf(inv)}
                    data-testid={`customer-download-invoice-${inv.invoiceId}`}
                    className="min-h-[40px] px-4 py-2 rounded-xl bg-[#711612] hover:bg-[#57100d] text-white border border-[#D4AF37]/40 text-xs font-bold inline-flex items-center justify-center gap-1.5 shadow-sm cursor-pointer disabled:opacity-60"
                  >
                    {isDownloading ? (
                      <RefreshCw className="w-3.5 h-3.5 animate-spin text-[#D4AF37]" />
                    ) : (
                      <Download className="w-3.5 h-3.5 text-[#D4AF37]" />
                    )}
                    <span>{isDownloading ? 'Downloading PDF...' : 'Download PDF'}</span>
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {previewModalNode}
      {directPrintNode}
    </section>
  );
};
