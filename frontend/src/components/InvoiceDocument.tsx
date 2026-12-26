import React from 'react';
import { AdminInvoice, InvoiceItem, ResolvedInvoiceApprovalAssets } from '../types';

export interface InvoiceBusinessInfo {
  companyNameEn: string;
  companyNameKu: string;
  descriptionKu: string;
  phones: string[];
  email: string;
  addressKu: string;
  logoUrl: string;
}

export const DEFAULT_INVOICE_BUSINESS_INFO: InvoiceBusinessInfo = {
  companyNameEn: 'Order Center Company',
  companyNameKu: 'ئۆردەر سەنتەر',
  descriptionKu: 'کڕین و هێنانەوەی کاڵاکانتان لە چین و وێبسایتە جیهانییەکان',
  phones: ['0770-156-6233', '0751-194-6651'],
  email: 'Wazhamyassin98@gmail.com',
  addressKu: 'سلێمانی - بەختیاری تازە - خوار زانکۆی پۆلەتەکنیکی سلێمانی - خوار فەلافیلۆ',
  logoUrl: '/invoice-logo.png',
};

interface InvoiceDocumentProps {
  invoice: AdminInvoice;
  businessInfo?: Partial<InvoiceBusinessInfo>;
  approvalAssets?: ResolvedInvoiceApprovalAssets | null;
}

interface InvoicePageSlice {
  items: InvoiceItem[];
  itemStartIndex: number;
  showItemsTable: boolean;
  showSummary: boolean;
  showPaymentTrail: boolean;
  noteLines: string[];
  isContinuedNotes: boolean;
  usedHeight: number;
}

const fmtUsdFixed = (n: number): string => {
  const num = Math.round((Number(n) || 0) * 100) / 100;
  return num.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
};

const fmtUsdClean = (n: number): string => {
  const num = Number(n) || 0;
  const rounded = Math.round(num * 1000) / 1000;
  if (Number.isInteger(rounded)) return rounded.toLocaleString('en-US');
  return rounded.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 3 });
};

const formatDateDDMMYYYY = (raw?: string): string => {
  const trimmed = (raw || '').trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (iso) return `${iso[3]}/${iso[2]}/${iso[1]}`;
  const d = new Date(trimmed);
  if (!isNaN(d.getTime())) {
    const day = String(d.getDate()).padStart(2, '0');
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const year = d.getFullYear();
    return `${day}/${month}/${year}`;
  }
  return trimmed || '—';
};

const formatPhoneWithDashes = (phone: string): string =>
  (phone || '').trim().replace(/\s+/g, '-');

const hasRtlChars = (text: string): boolean => /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/.test(text || '');

// Preserve the user's exact paragraphs without slicing words mid-sentence;
// estimate visual line count per paragraph for clean A4 pagination while letting
// Chromium/HarfBuzz wrap RTL Kurdish lines naturally.
const splitNoteParagraphs = (rawNotes: string): string[] =>
  rawNotes.replace(/\r\n/g, '\n').split('\n');

const estimateNoteParagraphLines = (para: string, maxCharsPerLine = 68): number => {
  const trimmed = para.trim();
  if (!trimmed) return 1;
  return Math.max(1, Math.ceil(trimmed.length / maxCharsPerLine));
};

const estimateItemRowHeight = (item: InvoiceItem): number => {
  const nameLen = (item.productName || '').trim().length;
  const wrappedLines = Math.max(1, Math.ceil(nameLen / 28));
  return 22 + wrappedLines * 21;
};

// Paginate invoice blocks cleanly across full-page sheets (fits both A4 210x297mm and Letter 215.9x279.4mm without bottom clipping).
// Footer ONLY renders on the LAST page, so non-last pages use the full height cleanly.
const paginateInvoice = (
  items: InvoiceItem[],
  paymentEntryCount: number,
  refundEntryCount: number,
  rawNotes: string
): InvoicePageSlice[] => {
  const PAGE_1_WITH_FOOTER = 555;
  const PAGE_1_NO_FOOTER = 690;
  const PAGE_NEXT_NO_FOOTER = 835;
  const PAGE_NEXT_WITH_FOOTER = 695;

  const TABLE_TOP_MARGIN = 22;
  const TABLE_HEADER_H = 46;
  const SUMMARY_H = 138;
  const totalTrailEntries = paymentEntryCount + refundEntryCount;
  const refundSummaryH = refundEntryCount > 0 ? 64 : 0;
  const PAYMENT_TRAIL_H =
    totalTrailEntries > 0
      ? 92 + paymentEntryCount * 62 + refundEntryCount * 78 + refundSummaryH
      : 88;
  const NOTES_OVERHEAD_H = 54;
  const NOTE_LINE_H = 20;

  const runLayout = (page1Max: number, pageNextMax: number): InvoicePageSlice[] => {
    const pages: InvoicePageSlice[] = [];
    const createPage = (): InvoicePageSlice => ({
      items: [],
      itemStartIndex: 0,
      showItemsTable: false,
      showSummary: false,
      showPaymentTrail: false,
      noteLines: [],
      isContinuedNotes: false,
      usedHeight: 0,
    });

    let currentPage = createPage();
    let pageIndex = 0;

    const maxForCurrent = () => (pageIndex === 0 ? page1Max : pageNextMax);

    const pushAndStartNextPage = () => {
      pages.push(currentPage);
      currentPage = createPage();
      pageIndex += 1;
    };

    // 1. Paginate Product Rows
    if (items.length === 0) {
      currentPage.showItemsTable = true;
      currentPage.usedHeight += TABLE_TOP_MARGIN + TABLE_HEADER_H + 54;
    } else {
      let idx = 0;
      while (idx < items.length) {
        const rowH = estimateItemRowHeight(items[idx]);
        const tableHeaderCost = currentPage.showItemsTable ? 0 : TABLE_TOP_MARGIN + TABLE_HEADER_H;

        if (currentPage.usedHeight + tableHeaderCost + rowH > maxForCurrent() && currentPage.usedHeight > 0) {
          pushAndStartNextPage();
          continue;
        }

        if (!currentPage.showItemsTable) {
          currentPage.showItemsTable = true;
          currentPage.itemStartIndex = idx;
          currentPage.usedHeight += TABLE_TOP_MARGIN + TABLE_HEADER_H;
        }
        currentPage.items.push(items[idx]);
        currentPage.usedHeight += rowH;
        idx += 1;
      }
    }

    // 2. Place Financial Report (ڕاپۆرتی کڕین)
    if (currentPage.usedHeight + SUMMARY_H > maxForCurrent() && currentPage.usedHeight > 0) {
      pushAndStartNextPage();
    }
    currentPage.showSummary = true;
    currentPage.usedHeight += SUMMARY_H;

    // 3. Place Payment Trail Card — ALWAYS kept together on the same page with Notes
    const trimmedNotes = (rawNotes || '').trim();
    const allNoteParagraphs = trimmedNotes.length > 0 ? splitNoteParagraphs(trimmedNotes) : [];
    const totalEstimatedLines = allNoteParagraphs.reduce(
      (sum, p) => sum + estimateNoteParagraphLines(p),
      0
    );
    const totalNotesHeight =
      allNoteParagraphs.length > 0
        ? NOTES_OVERHEAD_H + totalEstimatedLines * (NOTE_LINE_H + 3) + allNoteParagraphs.length * 4
        : 0;
    const requiredNotesHeightForPair =
      allNoteParagraphs.length === 0
        ? 0
        : PAYMENT_TRAIL_H + totalNotesHeight <= PAGE_NEXT_WITH_FOOTER
          ? totalNotesHeight
          : NOTES_OVERHEAD_H + Math.min(totalEstimatedLines, 2) * (NOTE_LINE_H + 3);

    if (
      currentPage.usedHeight + PAYMENT_TRAIL_H + requiredNotesHeightForPair > maxForCurrent() &&
      currentPage.usedHeight > 0
    ) {
      pushAndStartNextPage();
    }
    currentPage.showPaymentTrail = true;
    currentPage.usedHeight += PAYMENT_TRAIL_H;

    // 4. Paginate Notes paragraphs across pages cleanly without breaking sentences mid-line
    if (allNoteParagraphs.length > 0) {
      let paraIdx = 0;
      let firstNotesChunk = true;

      while (paraIdx < allNoteParagraphs.length) {
        const available = maxForCurrent() - currentPage.usedHeight - NOTES_OVERHEAD_H;
        const firstParaH = estimateNoteParagraphLines(allNoteParagraphs[paraIdx]) * (NOTE_LINE_H + 3) + 4;

        if (available < firstParaH && currentPage.usedHeight > 0 && !firstNotesChunk) {
          pushAndStartNextPage();
          continue;
        }

        const chunk: string[] = [];
        let chunkH = 0;
        while (paraIdx < allNoteParagraphs.length) {
          const pH = estimateNoteParagraphLines(allNoteParagraphs[paraIdx]) * (NOTE_LINE_H + 3) + 4;
          if (chunk.length > 0 && chunkH + pH > available) break;
          chunk.push(allNoteParagraphs[paraIdx]);
          chunkH += pH;
          paraIdx += 1;
        }

        currentPage.noteLines = chunk;
        currentPage.isContinuedNotes = !firstNotesChunk;
        currentPage.usedHeight += NOTES_OVERHEAD_H + chunkH;
        firstNotesChunk = false;

        if (paraIdx < allNoteParagraphs.length) {
          pushAndStartNextPage();
        }
      }
    }

    pages.push(currentPage);
    return pages;
  };

  // Pass 1: check if everything fits cleanly on 1 single page WITH the footer
  const singlePass = runLayout(PAGE_1_WITH_FOOTER, PAGE_NEXT_WITH_FOOTER);
  if (singlePass.length === 1) {
    return singlePass;
  }

  // Pass 2: multi-page invoice — bottom wave design stays on every page, while signature/address/logo
  // render ONLY on the last page; ensure the final page leaves room for the footer.
  const multiPages = runLayout(PAGE_1_NO_FOOTER, PAGE_NEXT_NO_FOOTER);
  if (multiPages.length === 1) {
    return singlePass;
  }

  const lastPage = multiPages[multiPages.length - 1];
  if (lastPage.usedHeight > PAGE_NEXT_WITH_FOOTER) {
    const safePages = runLayout(PAGE_1_NO_FOOTER, PAGE_NEXT_WITH_FOOTER);
    return safePages.length === 1 ? singlePass : safePages;
  }

  return multiPages;
};

export const InvoiceDocument = React.forwardRef<HTMLDivElement, InvoiceDocumentProps>(
  ({ invoice, businessInfo, approvalAssets }, ref) => {
    const biz: InvoiceBusinessInfo = {
      ...DEFAULT_INVOICE_BUSINESS_INFO,
      ...businessInfo,
      phones:
        businessInfo?.phones && businessInfo.phones.length > 0
          ? businessInfo.phones
          : DEFAULT_INVOICE_BUSINESS_INFO.phones,
    };

    const items = invoice.items || [];

    const phonesLine = biz.phones.map(formatPhoneWithDashes).join(' --- ');
    const displayDate = formatDateDDMMYYYY(invoice.invoiceDate);
    const invoiceYear =
      /^(\d{4})/.exec(invoice.invoiceDate || '')?.[1] || String(new Date().getFullYear());

    const subtotalUsd = Number(invoice.subtotalUsd) || 0;
    const discountUsd = Number(invoice.discountUsd) || 0;
    const advanceUsd = Number(invoice.advancePaymentUsd) || 0;
    const advanceIqd = Math.round(Number(invoice.advancePaymentIqd) || 0);
    const remainingUsd = Math.max(0, Number(invoice.remainingBalanceUsd) || 0);

    const recordedPayments = Array.isArray(invoice.payments)
      ? invoice.payments.filter((p) => (Number(p.amountUsd) || 0) > 0)
      : [];
    const recordedRefunds = Array.isArray(invoice.refunds)
      ? invoice.refunds.filter((r) => (Number(r.amountUsd) || 0) > 0)
      : [];

    const totalPaymentsReceivedUsd =
      recordedPayments.length > 0
        ? Math.round(recordedPayments.reduce((s, p) => s + (Number(p.amountUsd) || 0), 0) * 100) / 100
        : advanceUsd;
    const totalCustomerRefundsUsd =
      Math.round(recordedRefunds.reduce((s, r) => s + (Number(r.amountUsd) || 0), 0) * 100) / 100;
    const netPaymentsRetainedUsd = Math.max(
      0,
      Math.round((totalPaymentsReceivedUsd - totalCustomerRefundsUsd) * 100) / 100
    );

    type TrailEntry =
      | {
          kind: 'payment';
          key: string;
          payNum: number;
          sortTs: number;
          orderIdx: number;
          dateLabel: string;
          amountUsd: number;
          isFullType: boolean;
        }
      | {
          kind: 'refund';
          key: string;
          sortTs: number;
          orderIdx: number;
          dateLabel: string;
          amountUsd: number;
          reason: string;
          refundRef: string;
        };

    const paymentTrailEntries: TrailEntry[] =
      recordedPayments.length > 0
        ? recordedPayments.map((p, idx) => ({
            kind: 'payment' as const,
            key: `pay_${p.id || idx}`,
            payNum: idx + 1,
            sortTs: new Date(p.paidAt || invoice.invoiceDate || 0).getTime() || 0,
            orderIdx: idx,
            dateLabel: formatDateDDMMYYYY(p.paidAt || invoice.invoiceDate),
            amountUsd: Number(p.amountUsd) || 0,
            isFullType: p.paymentType === 'full',
          }))
        : advanceUsd > 0 || advanceIqd > 0
          ? [
              {
                kind: 'payment' as const,
                key: 'pay_legacy_1',
                payNum: 1,
                sortTs: new Date(invoice.invoiceDate || 0).getTime() || 0,
                orderIdx: 0,
                dateLabel: displayDate,
                amountUsd: advanceUsd,
                isFullType: remainingUsd <= 0,
              },
            ]
          : [];

    const refundTrailEntries: TrailEntry[] = recordedRefunds.map((r, idx) => ({
      kind: 'refund' as const,
      key: `ref_${r.id || r.refundRef || idx}`,
      sortTs: new Date(r.refundedAt || invoice.invoiceDate || 0).getTime() || 0,
      orderIdx: 10000 + idx,
      dateLabel: formatDateDDMMYYYY(r.refundedAt || invoice.invoiceDate),
      amountUsd: Number(r.amountUsd) || 0,
      reason: String(r.reason || '').trim() || 'Customer Refund',
      refundRef: String(r.refundRef || `REF-${invoiceYear}-${String(idx + 1).padStart(4, '0')}`),
    }));

    const displayTrailEntries: TrailEntry[] = [...paymentTrailEntries, ...refundTrailEntries].sort((a, b) =>
      a.sortTs !== b.sortTs ? a.sortTs - b.sortTs : a.orderIdx - b.orderIdx
    );

    const netTotalUsd = Math.max(0, subtotalUsd - discountUsd);
    const hasTrailEntries = displayTrailEntries.length > 0;
    const hasRefunds = refundTrailEntries.length > 0;
    const isPaid = remainingUsd <= 0 && (netTotalUsd > 0 || totalPaymentsReceivedUsd > 0);
    const collectedPercent =
      netTotalUsd > 0
        ? Math.min(100, Math.round((totalPaymentsReceivedUsd / netTotalUsd) * 100))
        : isPaid
          ? 100
          : 0;

    const cleanAddress = (biz.addressKu || DEFAULT_INVOICE_BUSINESS_INFO.addressKu)
      .replace(/^ناونیشان\s*[/:\-]\s*/u, '')
      .trim();

    const pageSlices = paginateInvoice(
      items,
      paymentTrailEntries.length,
      refundTrailEntries.length,
      invoice.notes || ''
    );

    return (
      <div
        ref={ref}
        data-invoice-document="true"
        style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: '24px',
        }}
      >
        {pageSlices.map((slice, pageIdx) => {
          const isFirstPage = pageIdx === 0;
          const isLastPage = pageIdx === pageSlices.length - 1;
          return (
            <div
              key={pageIdx}
              data-invoice-sheet="true"
              data-invoice-page="true"
              dir="rtl"
              lang="ckb"
              style={{
                width: '794px', // Exact A4 width at 96dpi (210mm)
                height: '1123px', // Exact A4 height at 96dpi (297mm)
                minHeight: '1123px',
                maxHeight: '1123px',
                backgroundColor: '#ffffff',
                color: '#2b2b2b',
                fontFamily: "'NRT Kurdish', 'Inter', 'Noto Sans Arabic', 'Segoe UI', Tahoma, sans-serif",
                position: 'relative',
                overflow: 'hidden',
                boxSizing: 'border-box',
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
                boxShadow: '0 20px 45px rgba(15, 23, 42, 0.25)',
                border: '1px solid #cbd5e1',
                WebkitPrintColorAdjust: 'exact',
                printColorAdjust: 'exact',
              }}
            >
              {/* FULL-PAGE WAVE BACKGROUND IMAGE (edge-to-edge full page bleed) */}
              <img
                data-invoice-bg="true"
                src="/invoice-bg.png"
                alt=""
                aria-hidden="true"
                crossOrigin="anonymous"
                style={{
                  position: 'absolute',
                  top: '-1px',
                  left: '-1px',
                  width: 'calc(100% + 2px)',
                  height: 'calc(100% + 2px)',
                  maxWidth: 'none',
                  maxHeight: 'none',
                  objectFit: 'fill',
                  pointerEvents: 'none',
                  zIndex: 0,
                }}
              />

              {/* MAIN CONTENT AREA */}
              <div
                style={{
                  position: 'relative',
                  zIndex: 1,
                  padding: isLastPage ? '36px 44px 10px 44px' : '36px 44px 32px 44px',
                  flex: 1,
                  display: 'flex',
                  flexDirection: 'column',
                  minHeight: 0,
                }}
              >
                {/* A. HEADER ON EVERY PAGE (Phone numbers ONLY on Page 1) */}
                <div
                  dir="ltr"
                  style={{
                    display: 'flex',
                    alignItems: 'flex-start',
                    justifyContent: 'space-between',
                    gap: '20px',
                    paddingLeft: '24px',
                    paddingRight: '10px',
                  }}
                >
                  <div style={{ width: '337px' }}>
                    <div
                      style={{
                        fontSize: '31px',
                        fontWeight: 700,
                        color: '#2d2d2d',
                        lineHeight: 1.12,
                        letterSpacing: '-0.2px',
                        fontFamily: "'NRT Kurdish', 'Inter', 'Noto Sans Arabic', 'Segoe UI', Arial, sans-serif",
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {biz.companyNameEn}
                    </div>
                    <div
                      dir="rtl"
                      style={{
                        fontSize: '14.8px',
                        fontWeight: 500,
                        color: '#444444',
                        marginTop: '8px',
                        textAlign: 'left',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {biz.descriptionKu}
                    </div>
                  </div>

                  {isFirstPage && (
                    <div
                      style={{
                        paddingTop: '14px',
                        fontSize: '13.5px',
                        fontWeight: 700,
                        color: '#222222',
                        fontFamily: "'NRT Kurdish', 'Inter', 'Noto Sans Arabic', 'Segoe UI', Arial, sans-serif",
                        whiteSpace: 'nowrap',
                        letterSpacing: '0.2px',
                      }}
                    >
                      {phonesLine}
                    </div>
                  )}
                </div>

                {/* B. CUSTOMER INFO & INVOICE ID — ONLY ON PAGE 1 */}
                {isFirstPage && (
                  <div
                    dir="ltr"
                    style={{
                      marginTop: '20px',
                      display: 'flex',
                      alignItems: 'flex-end',
                      justifyContent: 'space-between',
                      gap: '20px',
                      paddingLeft: '36px',
                      paddingRight: '26px',
                    }}
                  >
                    {/* 4 Clean Label + Light-Grey Box Rows */}
                    <div
                      style={{
                        width: '325px',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '7px',
                      }}
                    >
                      {/* Name */}
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <span
                          style={{
                            width: '78px',
                            flexShrink: 0,
                            fontSize: '14px',
                            fontWeight: 700,
                            color: '#2b2b2b',
                            fontFamily: "'NRT Kurdish', 'Inter', 'Noto Sans Arabic', 'Segoe UI', Arial, sans-serif",
                          }}
                        >
                          Name:
                        </span>
                        <div
                          dir="auto"
                          style={{
                            flex: 1,
                            backgroundColor: '#f2f2f2',
                            minHeight: '30px',
                            padding: '5px 10px',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            fontSize: '13px',
                            fontWeight: 500,
                            lineHeight: '1.35',
                            color: '#333333',
                            textAlign: 'center',
                          }}
                        >
                          {invoice.customerName || '—'}
                        </div>
                      </div>

                      {/* Date */}
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <span
                          style={{
                            width: '78px',
                            flexShrink: 0,
                            fontSize: '14px',
                            fontWeight: 700,
                            lineHeight: '1.3',
                            color: '#2b2b2b',
                            fontFamily: "'NRT Kurdish', 'Inter', 'Noto Sans Arabic', 'Segoe UI', Arial, sans-serif",
                          }}
                        >
                          Date:
                        </span>
                        <div
                          style={{
                            flex: 1,
                            backgroundColor: '#f2f2f2',
                            minHeight: '30px',
                            padding: '5px 10px',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            fontSize: '13px',
                            fontWeight: 500,
                            lineHeight: '1.35',
                            color: '#333333',
                            fontFamily: "'NRT Kurdish', 'Inter', 'Noto Sans Arabic', 'Segoe UI', Arial, sans-serif",
                          }}
                        >
                          {displayDate}
                        </div>
                      </div>

                      {/* Phone */}
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <span
                          style={{
                            width: '78px',
                            flexShrink: 0,
                            fontSize: '14px',
                            fontWeight: 700,
                            lineHeight: '1.3',
                            color: '#2b2b2b',
                            fontFamily: "'NRT Kurdish', 'Inter', 'Noto Sans Arabic', 'Segoe UI', Arial, sans-serif",
                          }}
                        >
                          Phone:
                        </span>
                        <div
                          style={{
                            flex: 1,
                            backgroundColor: '#f2f2f2',
                            minHeight: '30px',
                            padding: '5px 10px',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            fontSize: '12.5px',
                            fontWeight: 700,
                            lineHeight: '1.35',
                            color: '#222222',
                            fontFamily: "'NRT Kurdish', 'Inter', 'Noto Sans Arabic', 'Segoe UI', Arial, sans-serif",
                          }}
                        >
                          {invoice.customerPhone || '—'}
                        </div>
                      </div>

                      {/* Address */}
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <span
                          style={{
                            width: '78px',
                            flexShrink: 0,
                            fontSize: '14px',
                            fontWeight: 700,
                            lineHeight: '1.3',
                            color: '#2b2b2b',
                            fontFamily: "'NRT Kurdish', 'Inter', 'Noto Sans Arabic', 'Segoe UI', Arial, sans-serif",
                          }}
                        >
                          Address:
                        </span>
                        <div
                          dir="auto"
                          style={{
                            flex: 1,
                            backgroundColor: '#f2f2f2',
                            minHeight: '30px',
                            padding: '5px 10px',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            fontSize: '13px',
                            fontWeight: 500,
                            lineHeight: '1.35',
                            color: '#333333',
                            textAlign: 'center',
                          }}
                        >
                          {invoice.customerAddress || '—'}
                        </div>
                      </div>
                    </div>

                    {/* Right: Invoice#XXXXXX aligned with Address row */}
                    <div
                      style={{
                        paddingBottom: '5px',
                        fontSize: '13.5px',
                        fontWeight: 700,
                        color: '#222222',
                        fontFamily: "'NRT Kurdish', 'Inter', 'Noto Sans Arabic', 'Segoe UI', Arial, sans-serif",
                        whiteSpace: 'nowrap',
                      }}
                    >
                      Invoice#{invoice.invoiceId}
                    </div>
                  </div>
                )}

                {/* Horizontal Divider */}
                <div
                  style={{
                    marginTop: '14px',
                    height: '2px',
                    backgroundColor: '#222222',
                    width: '100%',
                  }}
                />

                {/* Body content wrapper: top-aligned on every page */}
                <div
                  style={{
                    flex: 1,
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'flex-start',
                  }}
                >

                {/* C. PRODUCTS TABLE (Shown on pages containing product rows) */}
                {slice.showItemsTable && (
                  <div style={{ marginTop: '22px' }}>
                    <table
                      dir="rtl"
                      style={{
                        width: '100%',
                        borderCollapse: 'collapse',
                        tableLayout: 'fixed',
                        fontSize: '13px',
                      }}
                    >
                      <thead>
                        <tr style={{ backgroundColor: '#e6e6e6', color: '#2c2c2c' }}>
                          <th
                            style={{
                              width: '48%',
                              padding: '11px 10px',
                              textAlign: 'center',
                              verticalAlign: 'middle',
                              lineHeight: '1.4',
                              fontWeight: 600,
                              borderLeft: '1px solid #cccccc',
                            }}
                          >
                            ناوی کاڵا
                          </th>
                          <th
                            style={{
                              width: '12%',
                              padding: '11px 6px',
                              textAlign: 'center',
                              verticalAlign: 'middle',
                              lineHeight: '1.4',
                              fontWeight: 600,
                              borderLeft: '1px solid #cccccc',
                            }}
                          >
                            بڕ
                          </th>
                          <th
                            style={{
                              width: '20%',
                              padding: '11px 6px',
                              textAlign: 'center',
                              verticalAlign: 'middle',
                              lineHeight: '1.4',
                              fontWeight: 600,
                              borderLeft: '1px solid #cccccc',
                            }}
                          >
                            نرخی تاک
                          </th>
                          <th
                            style={{
                              width: '20%',
                              padding: '11px 6px',
                              textAlign: 'center',
                              verticalAlign: 'middle',
                              lineHeight: '1.4',
                              fontWeight: 600,
                            }}
                          >
                            کۆی گشتی
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {slice.items.length === 0 ? (
                          <tr>
                            <td
                              colSpan={4}
                              style={{
                                padding: '18px',
                                textAlign: 'center',
                                color: '#9ca3af',
                                backgroundColor: '#ffffff',
                              }}
                            >
                              هیچ کاڵایەک زیاد نەکراوە
                            </td>
                          </tr>
                        ) : (
                          slice.items.map((item, idx) => {
                            const globalIdx = slice.itemStartIndex + idx;
                            return (
                              <tr
                                key={globalIdx}
                                style={{
                                  backgroundColor: globalIdx % 2 === 0 ? '#ffffff' : '#f2f2f2',
                                  color: '#333333',
                                }}
                              >
                                <td
                                  dir="auto"
                                  style={{
                                    padding: '10px 10px',
                                    textAlign: 'center',
                                    verticalAlign: 'middle',
                                    fontWeight: 500,
                                    lineHeight: '1.45',
                                    wordBreak: 'break-word',
                                    borderLeft: '1px solid #dedede',
                                  }}
                                >
                                  {item.productName}
                                </td>
                                <td
                                  style={{
                                    padding: '10px 6px',
                                    textAlign: 'center',
                                    verticalAlign: 'middle',
                                    lineHeight: '1.4',
                                    fontWeight: 500,
                                    fontFamily: "'NRT Kurdish', 'Inter', 'Noto Sans Arabic', 'Segoe UI', Arial, sans-serif",
                                    borderLeft: '1px solid #dedede',
                                  }}
                                >
                                  <bdi dir="ltr">{fmtUsdClean(item.quantity)}</bdi>
                                </td>
                                <td
                                  style={{
                                    padding: '10px 6px',
                                    textAlign: 'center',
                                    verticalAlign: 'middle',
                                    lineHeight: '1.4',
                                    fontWeight: 500,
                                    fontFamily: "'NRT Kurdish', 'Inter', 'Noto Sans Arabic', 'Segoe UI', Arial, sans-serif",
                                    borderLeft: '1px solid #dedede',
                                    whiteSpace: 'nowrap',
                                  }}
                                >
                                  <bdi dir="ltr">{fmtUsdClean(item.unitPriceUsd)}</bdi>
                                </td>
                                <td
                                  style={{
                                    padding: '10px 6px',
                                    textAlign: 'center',
                                    verticalAlign: 'middle',
                                    lineHeight: '1.4',
                                    fontWeight: 500,
                                    fontFamily: "'NRT Kurdish', 'Inter', 'Noto Sans Arabic', 'Segoe UI', Arial, sans-serif",
                                    whiteSpace: 'nowrap',
                                  }}
                                >
                                  <bdi dir="ltr">{fmtUsdClean(item.totalUsd)}</bdi>
                                </td>
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>
                )}

                {/* D. FINANCIAL REPORT (ڕاپۆرتی کڕین:) */}
                {slice.showSummary && (
                  <div style={{ marginTop: '20px' }} dir="rtl">
                    <div
                      style={{
                        fontSize: '13px',
                        fontWeight: 600,
                        color: '#333333',
                        marginBottom: '10px',
                        textAlign: 'right',
                      }}
                    >
                      ڕاپۆرتی کڕین:
                    </div>

                    <div
                      style={{
                        display: 'grid',
                        gridTemplateColumns: '1fr 1fr',
                        gap: '10px',
                      }}
                    >
                      {/* Row 1, Right: Total USD */}
                      <div
                        style={{
                          backgroundColor: '#f2f2f2',
                          minHeight: '38px',
                          padding: '8px 14px',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: '8px',
                          fontSize: '13px',
                          lineHeight: '1.35',
                          color: '#2c2c2c',
                        }}
                      >
                        <span style={{ fontWeight: 500 }}>کۆی گشتی بە دۆلار:</span>
                        <span
                          dir="ltr"
                          style={{
                            fontWeight: 600,
                            fontFamily: "'NRT Kurdish', 'Inter', 'Noto Sans Arabic', 'Segoe UI', Arial, sans-serif",
                          }}
                        >
                          {fmtUsdClean(subtotalUsd)}
                        </span>
                      </div>

                      {/* Row 1, Left: Discount */}
                      <div
                        style={{
                          backgroundColor: '#f2f2f2',
                          minHeight: '38px',
                          padding: '8px 14px',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: '8px',
                          fontSize: '13px',
                          lineHeight: '1.35',
                          color: '#2c2c2c',
                        }}
                      >
                        <span style={{ fontWeight: 500 }}>داشکاندن</span>
                        <span
                          dir="ltr"
                          style={{
                            fontWeight: 600,
                            fontFamily: "'NRT Kurdish', 'Inter', 'Noto Sans Arabic', 'Segoe UI', Arial, sans-serif",
                          }}
                        >
                          {fmtUsdClean(discountUsd)}
                        </span>
                      </div>

                      {/* Row 2, Right: Advance Payment */}
                      <div
                        style={{
                          backgroundColor: '#f2f2f2',
                          minHeight: '38px',
                          padding: '8px 14px',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: '8px',
                          fontSize: '13px',
                          lineHeight: '1.35',
                          color: '#2c2c2c',
                        }}
                      >
                        <span style={{ fontWeight: 500 }}>بڕی پێشەکی:</span>
                        <span
                          dir="ltr"
                          style={{
                            fontWeight: 600,
                            fontFamily: "'NRT Kurdish', 'Inter', 'Noto Sans Arabic', 'Segoe UI', Arial, sans-serif",
                          }}
                        >
                          {fmtUsdClean(advanceUsd)}
                        </span>
                      </div>

                      {/* Row 2, Left: Remaining Balance */}
                      <div
                        style={{
                          backgroundColor: '#f2f2f2',
                          minHeight: '38px',
                          padding: '8px 14px',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: '8px',
                          fontSize: '13px',
                          lineHeight: '1.35',
                          color: '#2c2c2c',
                        }}
                      >
                        <span style={{ fontWeight: 500 }}>بڕی ماوە:</span>
                        <span
                          dir="ltr"
                          style={{
                            fontWeight: 600,
                            fontFamily: "'NRT Kurdish', 'Inter', 'Noto Sans Arabic', 'Segoe UI', Arial, sans-serif",
                          }}
                        >
                          {fmtUsdClean(remainingUsd)}
                        </span>
                      </div>
                    </div>
                  </div>
                )}

                {/* E. PAYMENT TRAIL CARD */}
                {slice.showPaymentTrail && (
                  <div
                    dir="ltr"
                    style={{
                      marginTop: '18px',
                      backgroundColor: '#ffffff',
                      border: '1px solid #dedede',
                      borderLeft: '3.5px solid #7a1c24',
                      padding: '15px 20px',
                      fontFamily: "'NRT Kurdish', 'Inter', 'Noto Sans Arabic', 'Segoe UI', Arial, sans-serif",
                    }}
                  >
                    {/* Payment Trail Header Row */}
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: '16px',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                        <div
                          style={{
                            width: '30px',
                            height: '30px',
                            borderRadius: '50%',
                            backgroundColor: '#7a1c24',
                            color: '#ffffff',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            fontSize: '12.5px',
                            fontWeight: 700,
                            lineHeight: '1',
                            flexShrink: 0,
                          }}
                        >
                          {displayTrailEntries.length}
                        </div>
                        <div>
                          <div style={{ fontSize: '13px', fontWeight: 700, color: '#222222', lineHeight: 1.3 }}>
                            Payment trail · {displayTrailEntries.length}{' '}
                            {displayTrailEntries.length === 1 ? 'entry' : 'entries'}
                          </div>
                          <div style={{ fontSize: '11.5px', color: '#777777', marginTop: '2px' }}>
                            {remainingUsd > 0
                              ? `$${fmtUsdClean(remainingUsd)} still open`
                              : 'Paid in full — $0 open'}
                          </div>
                        </div>
                      </div>

                      {/* Collection Progress Bar */}
                      <div style={{ width: '160px', flexShrink: 0 }}>
                        <div
                          style={{
                            width: '100%',
                            height: '5px',
                            borderRadius: '999px',
                            backgroundColor: '#e6e6e6',
                            overflow: 'hidden',
                          }}
                        >
                          <div
                            style={{
                              width: `${collectedPercent}%`,
                              height: '100%',
                              borderRadius: '999px',
                              backgroundColor: '#7a1c24',
                            }}
                          />
                        </div>
                        <div
                          style={{
                            fontSize: '11px',
                            color: '#666666',
                            textAlign: 'right',
                            marginTop: '6px',
                            fontWeight: 500,
                          }}
                        >
                          {collectedPercent}% collected
                        </div>
                      </div>
                    </div>

                    {/* Payment Trail Summary Strip (shown when customer refunds exist — USD ONLY) */}
                    {hasRefunds && (
                      <div
                        style={{
                          marginTop: '12px',
                          display: 'grid',
                          gridTemplateColumns: 'repeat(4, 1fr)',
                          gap: '8px',
                          backgroundColor: '#fafafa',
                          border: '1px solid #ececec',
                          padding: '8px 10px',
                          borderRadius: '4px',
                        }}
                      >
                        <div>
                          <div style={{ fontSize: '9.5px', fontWeight: 600, color: '#777777', textTransform: 'uppercase' }}>
                            Total Payments Received
                          </div>
                          <div style={{ fontSize: '12px', fontWeight: 700, color: '#166534', marginTop: '2px' }}>
                            ${fmtUsdFixed(totalPaymentsReceivedUsd)}
                          </div>
                        </div>
                        <div style={{ borderLeft: '1px solid #e5e5e5', paddingLeft: '8px' }}>
                          <div style={{ fontSize: '9.5px', fontWeight: 600, color: '#777777', textTransform: 'uppercase' }}>
                            Total Customer Refunds
                          </div>
                          <div style={{ fontSize: '12px', fontWeight: 700, color: '#b91c1c', marginTop: '2px' }}>
                            −${fmtUsdFixed(totalCustomerRefundsUsd)}
                          </div>
                        </div>
                        <div style={{ borderLeft: '1px solid #e5e5e5', paddingLeft: '8px' }}>
                          <div style={{ fontSize: '9.5px', fontWeight: 600, color: '#777777', textTransform: 'uppercase' }}>
                            Net Payments Retained
                          </div>
                          <div style={{ fontSize: '12px', fontWeight: 700, color: '#222222', marginTop: '2px' }}>
                            ${fmtUsdFixed(netPaymentsRetainedUsd)}
                          </div>
                        </div>
                        <div style={{ borderLeft: '1px solid #e5e5e5', paddingLeft: '8px' }}>
                          <div style={{ fontSize: '9.5px', fontWeight: 600, color: '#777777', textTransform: 'uppercase' }}>
                            Remaining Amount Due
                          </div>
                          <div
                            style={{
                              fontSize: '12px',
                              fontWeight: 700,
                              color: remainingUsd > 0 ? '#7a1c24' : '#166534',
                              marginTop: '2px',
                            }}
                          >
                            ${fmtUsdFixed(remainingUsd)}
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Chronological Payment & Refund Entries (USD ONLY; Admin notes & IQD exchange rates NEVER shown) */}
                    {hasTrailEntries && (
                      <div style={{ marginTop: '14px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
                        {displayTrailEntries.map((entry, eIdx) => {
                          if (entry.kind === 'refund') {
                            return (
                              <div
                                key={entry.key}
                                style={{
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'space-between',
                                  gap: '16px',
                                  paddingTop: eIdx > 0 ? '10px' : 0,
                                  borderTop: eIdx > 0 ? '1px solid #f0f0f0' : 'none',
                                }}
                              >
                                <div style={{ display: 'flex', alignItems: 'center', gap: '12px', minWidth: 0 }}>
                                  <div
                                    style={{
                                      width: '24px',
                                      height: '24px',
                                      borderRadius: '50%',
                                      border: '1px solid #fca5a5',
                                      backgroundColor: '#fef2f2',
                                      color: '#b91c1c',
                                      display: 'flex',
                                      alignItems: 'center',
                                      justifyContent: 'center',
                                      fontSize: '11px',
                                      fontWeight: 700,
                                      lineHeight: '1',
                                      marginLeft: '3px',
                                      flexShrink: 0,
                                    }}
                                  >
                                    {eIdx + 1}
                                  </div>
                                  <div style={{ minWidth: 0 }}>
                                    <div style={{ fontSize: '12.5px', fontWeight: 700, color: '#222222', lineHeight: 1.4 }}>
                                      {entry.dateLabel}
                                    </div>
                                    <div style={{ fontSize: '12.5px', fontWeight: 700, color: '#b91c1c', lineHeight: 1.4 }}>
                                      −${fmtUsdFixed(entry.amountUsd)}
                                    </div>
                                    <div
                                      dir="auto"
                                      style={{
                                        fontSize: '11px',
                                        color: '#666666',
                                        lineHeight: 1.35,
                                        marginTop: '2px',
                                        wordBreak: 'break-word',
                                      }}
                                    >
                                      Reason: {entry.reason}
                                    </div>
                                  </div>
                                </div>

                                <div style={{ textAlign: 'right', flexShrink: 0 }}>
                                  <span
                                    style={{
                                      display: 'inline-flex',
                                      alignItems: 'center',
                                      justifyContent: 'center',
                                      padding: '4px 10px',
                                      fontSize: '10.5px',
                                      fontWeight: 700,
                                      lineHeight: '1',
                                      letterSpacing: '0.5px',
                                      textTransform: 'uppercase',
                                      border: '1px solid #fca5a5',
                                      backgroundColor: '#fef2f2',
                                      color: '#b91c1c',
                                      borderRadius: '3px',
                                    }}
                                  >
                                    REFUND
                                  </span>
                                  <div style={{ fontSize: '11px', color: '#888888', marginTop: '5px', lineHeight: 1.3 }}>
                                    {entry.refundRef}
                                  </div>
                                </div>
                              </div>
                            );
                          }

                          const entryIsFinalPaid =
                            isPaid && (entry.payNum === paymentTrailEntries.length || entry.isFullType);
                          return (
                            <div
                              key={entry.key}
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                gap: '16px',
                                paddingTop: eIdx > 0 ? '10px' : 0,
                                borderTop: eIdx > 0 ? '1px solid #f0f0f0' : 'none',
                              }}
                            >
                              <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                                <div
                                  style={{
                                    width: '24px',
                                    height: '24px',
                                    borderRadius: '50%',
                                    border: '1px solid #d4d4d4',
                                    backgroundColor: '#ffffff',
                                    color: '#555555',
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    fontSize: '11px',
                                    fontWeight: 600,
                                    lineHeight: '1',
                                    marginLeft: '3px',
                                    flexShrink: 0,
                                  }}
                                >
                                  {eIdx + 1}
                                </div>
                                <div>
                                  <div style={{ fontSize: '12.5px', fontWeight: 700, color: '#222222', lineHeight: 1.4 }}>
                                    {entry.dateLabel}
                                  </div>
                                  <div style={{ fontSize: '12.5px', fontWeight: 700, color: '#222222', lineHeight: 1.4 }}>
                                    ${fmtUsdClean(entry.amountUsd)}
                                  </div>
                                </div>
                              </div>

                              <div style={{ textAlign: 'right', flexShrink: 0 }}>
                                <span
                                  style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    padding: '4px 10px',
                                    fontSize: '10.5px',
                                    fontWeight: 700,
                                    lineHeight: '1',
                                    letterSpacing: '0.5px',
                                    textTransform: 'uppercase',
                                    border: entryIsFinalPaid ? '1px solid #86efac' : '1px solid #d4b072',
                                    backgroundColor: entryIsFinalPaid ? '#f0fdf4' : '#fdf9f0',
                                    color: entryIsFinalPaid ? '#166534' : '#9a6b24',
                                    borderRadius: '3px',
                                  }}
                                >
                                  {entryIsFinalPaid ? 'PAID' : 'PARTIAL'}
                                </span>
                                <div style={{ fontSize: '11px', color: '#888888', marginTop: '5px', lineHeight: 1.3 }}>
                                  Cash · PAY-{invoiceYear}-{invoice.invoiceId}
                                  {paymentTrailEntries.length > 1 ? `-${entry.payNum}` : ''}
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

                {/* F. NOTES SECTION (Cleanly paginated across pages; full Unicode Kurdish Sorani RTL & BiDi) */}
                {slice.noteLines.length > 0 && (() => {
                  const notesText = slice.noteLines.join('\n');
                  const notesIsRtl = hasRtlChars(notesText);
                  return (
                    <div
                      dir="rtl"
                      style={{
                        marginTop: '14px',
                        backgroundColor: '#f7f7f7',
                        border: '1px solid #e5e5e5',
                        borderRadius: '4px',
                        padding: '12px 16px',
                        fontFamily: "'NRT Kurdish', 'Inter', 'Noto Sans Arabic', sans-serif",
                        letterSpacing: 0,
                      }}
                    >
                      <div
                        style={{
                          fontSize: '13px',
                          fontWeight: 700,
                          lineHeight: '1.5',
                          color: '#222222',
                          marginBottom: '6px',
                          textAlign: 'right',
                          letterSpacing: 0,
                          fontFamily: "'NRT Kurdish', 'Inter', 'Noto Sans Arabic', sans-serif",
                        }}
                      >
                        {slice.isContinuedNotes ? 'تێبینی (بەردەوامی):' : 'تێبینی:'}
                      </div>
                      <div
                        data-kurdish-notes="true"
                        dir={notesIsRtl ? 'rtl' : 'ltr'}
                        style={{
                          fontSize: '12.5px',
                          color: '#374151',
                          lineHeight: '1.85',
                          textAlign: notesIsRtl ? 'right' : 'left',
                          whiteSpace: 'pre-wrap',
                          wordBreak: 'break-word',
                          overflowWrap: 'break-word',
                          unicodeBidi: 'plaintext',
                          letterSpacing: 0,
                          fontFeatureSettings: '"kern" 1, "liga" 1, "calt" 1',
                          fontFamily: "'NRT Kurdish', 'Inter', 'Noto Sans Arabic', sans-serif",
                        }}
                      >
                        {notesText}
                      </div>
                    </div>
                  );
                })()}
                </div>
              </div>

              {/* G. FOOTER (Signature, Name, Address & Logo) — ONLY ON THE LAST PAGE; bottom wave design stays on all pages */}
              {isLastPage && (
                <div
                  style={{
                    position: 'relative',
                    zIndex: 1,
                    height: '156px',
                    flexShrink: 0,
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'flex-end',
                  }}
                >
                  {/* Bottom-Left Signature Line + Name + Authorized Electronic Signature & Company Stamp (Final Page Only) */}
                  <div
                    dir="ltr"
                    style={{
                      position: 'relative',
                      paddingLeft: '78px',
                      paddingBottom: '16px',
                    }}
                  >
                    <div style={{ position: 'relative', width: '150px', textAlign: 'center' }}>
                      {invoice.approval?.signatureApplied && approvalAssets?.signatureDataUri && (
                        <img
                          data-invoice-signature="true"
                          src={approvalAssets.signatureDataUri}
                          alt="Authorized Signature"
                          style={{
                            position: 'absolute',
                            left: `${approvalAssets.signaturePlacement?.offsetX ?? invoice.approval?.signaturePlacement?.offsetX ?? 0}px`,
                            bottom: `${38 - (approvalAssets.signaturePlacement?.offsetY ?? invoice.approval?.signaturePlacement?.offsetY ?? 0)}px`,
                            width: `${approvalAssets.signaturePlacement?.widthPx ?? invoice.approval?.signaturePlacement?.widthPx ?? 140}px`,
                            maxHeight: '110px',
                            height: 'auto',
                            objectFit: 'contain',
                            pointerEvents: 'none',
                            zIndex: 2,
                          }}
                        />
                      )}
                      {invoice.approval?.stampApplied && approvalAssets?.stampDataUri && (
                        <img
                          data-invoice-stamp="true"
                          src={approvalAssets.stampDataUri}
                          alt="Company Stamp"
                          style={{
                            position: 'absolute',
                            left: `${approvalAssets.stampPlacement?.offsetX ?? invoice.approval?.stampPlacement?.offsetX ?? 168}px`,
                            bottom: `${16 - (approvalAssets.stampPlacement?.offsetY ?? invoice.approval?.stampPlacement?.offsetY ?? -8)}px`,
                            width: `${approvalAssets.stampPlacement?.widthPx ?? invoice.approval?.stampPlacement?.widthPx ?? 120}px`,
                            maxHeight: '140px',
                            height: 'auto',
                            objectFit: 'contain',
                            pointerEvents: 'none',
                            zIndex: 2,
                          }}
                        />
                      )}
                      <div style={{ height: '32px' }} />
                      <div
                        style={{
                          width: '100%',
                          height: '1px',
                          backgroundColor: '#777777',
                        }}
                      />
                      <div
                        dir="rtl"
                        style={{
                          marginTop: '8px',
                          fontSize: '15px',
                          fontWeight: 700,
                          color: '#2b2b2b',
                          lineHeight: 1.4,
                        }}
                      >
                        واژام یاسین قادر
                      </div>
                    </div>
                  </div>

                  {/* Bottom-Right Address & Circular Maroon Order Center Logo */}
                  <div
                    dir="rtl"
                    style={{
                      position: 'relative',
                      zIndex: 1,
                      padding: '0 28px 20px 28px',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'flex-start',
                      gap: '14px',
                    }}
                  >
                    <img
                      src={biz.logoUrl}
                      alt={biz.companyNameKu}
                      crossOrigin="anonymous"
                      style={{
                        width: '56px',
                        height: '56px',
                        borderRadius: '50%',
                        objectFit: 'contain',
                        flexShrink: 0,
                      }}
                    />
                    <div
                      style={{
                        fontSize: '11.5px',
                        fontWeight: 500,
                        color: '#444444',
                        lineHeight: 1.5,
                      }}
                    >
                      ناونیشان/ {cleanAddress}
                    </div>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    );
  }
);

InvoiceDocument.displayName = 'InvoiceDocument';
