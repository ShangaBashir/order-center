import React from 'react';
import { AdminInvoice } from '../types';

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
  companyNameEn: 'Order Center',
  companyNameKu: 'ئۆردەر سەنتەر',
  descriptionKu: 'کڕین و هێنانەوەی کاڵاکانتان لە چین و وێبسایتە جیهانییەکان',
  phones: ['0770-156-6233', '0751-194-6651'],
  email: 'Wazhamyassin98@gmail.com',
  addressKu: 'سلێمانی - بەختیاری تازە - خوار زانکۆی پۆلەتەکنیکی سلێمانی - خوار فەلافیلۆ',
  logoUrl: '/logo.png',
};

interface InvoiceDocumentProps {
  invoice: AdminInvoice;
  businessInfo?: Partial<InvoiceBusinessInfo>;
}

const fmtUsdClean = (n: number): string => {
  const num = Number(n) || 0;
  const rounded = Math.round(num * 1000) / 1000;
  if (Number.isInteger(rounded)) return rounded.toLocaleString('en-US');
  return rounded.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 3 });
};

const fmtIqdClean = (n: number): string => Math.round(Number(n) || 0).toLocaleString('en-US');

const formatDateDDMMYYYY = (raw?: string): string => {
  const trimmed = (raw || '').trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (iso) return `${iso[3]}/${iso[2]}/${iso[1]}`;
  return trimmed || '—';
};

const formatPhoneWithDashes = (phone: string): string =>
  (phone || '').trim().replace(/\s+/g, '-');

export const InvoiceDocument = React.forwardRef<HTMLDivElement, InvoiceDocumentProps>(
  ({ invoice, businessInfo }, ref) => {
    const biz: InvoiceBusinessInfo = {
      ...DEFAULT_INVOICE_BUSINESS_INFO,
      ...businessInfo,
      phones:
        businessInfo?.phones && businessInfo.phones.length > 0
          ? businessInfo.phones
          : DEFAULT_INVOICE_BUSINESS_INFO.phones,
    };

    const items = invoice.items || [];
    const hasNotes = Boolean(invoice.notes && invoice.notes.trim().length > 0);

    const phonesLine = biz.phones.map(formatPhoneWithDashes).join(' --- ');
    const displayDate = formatDateDDMMYYYY(invoice.invoiceDate);
    const invoiceYear = (/^(\d{4})/.exec(invoice.invoiceDate || '')?.[1]) || String(new Date().getFullYear());

    const subtotalUsd = Number(invoice.subtotalUsd) || 0;
    const subtotalIqd = Math.round(Number(invoice.subtotalIqd) || 0);
    const discountUsd = Number(invoice.discountUsd) || 0;
    const discountIqd = Math.round(Number(invoice.discountIqd) || 0);
    const advanceUsd = Number(invoice.advancePaymentUsd) || 0;
    const advanceIqd = Math.round(Number(invoice.advancePaymentIqd) || 0);
    const remainingIqd = Math.max(0, Math.round(Number(invoice.remainingBalanceIqd) || 0));
    const remainingUsd = Math.max(0, Number(invoice.remainingBalanceUsd) || 0);

    const netTotalIqd = Math.max(0, subtotalIqd - discountIqd);
    const hasPayment = advanceIqd > 0 || advanceUsd > 0;
    const isPaid = remainingIqd <= 0 && remainingUsd <= 0;
    const collectedPercent =
      netTotalIqd > 0
        ? Math.min(100, Math.round((advanceIqd / netTotalIqd) * 100))
        : isPaid
          ? 100
          : 0;

    const cleanAddress = (biz.addressKu || DEFAULT_INVOICE_BUSINESS_INFO.addressKu)
      .replace(/^ناونیشان\s*[/:\-]\s*/u, '')
      .trim();

    return (
      <div
        ref={ref}
        data-invoice-sheet="true"
        dir="rtl"
        lang="ckb"
        style={{
          width: '794px', // Exact A4 width at 96dpi (210mm)
          minHeight: '1123px', // Exact A4 height at 96dpi (297mm)
          backgroundColor: '#ffffff',
          color: '#2b2b2b',
          fontFamily: "'Noto Sans Arabic', 'Inter', 'Segoe UI', Tahoma, sans-serif",
          position: 'relative',
          overflow: 'hidden',
          boxSizing: 'border-box',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          WebkitPrintColorAdjust: 'exact',
          printColorAdjust: 'exact',
        }}
      >
        {/* TOP SILKY LIGHT-GREY WAVE DECORATIONS */}
        <svg
          viewBox="0 0 794 220"
          preserveAspectRatio="none"
          aria-hidden="true"
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            width: '100%',
            height: '220px',
            pointerEvents: 'none',
            zIndex: 0,
          }}
        >
          <defs>
            <linearGradient id="topWaveGrad1" x1="0%" y1="0%" x2="100%" y2="80%">
              <stop offset="0%" stopColor="#ececec" stopOpacity="0.55" />
              <stop offset="55%" stopColor="#dcdcdc" stopOpacity="0.45" />
              <stop offset="100%" stopColor="#efefef" stopOpacity="0.7" />
            </linearGradient>
            <linearGradient id="topWaveGrad2" x1="15%" y1="0%" x2="100%" y2="60%">
              <stop offset="0%" stopColor="#ffffff" stopOpacity="0.1" />
              <stop offset="45%" stopColor="#d4d4d4" stopOpacity="0.45" />
              <stop offset="100%" stopColor="#e5e5e5" stopOpacity="0.75" />
            </linearGradient>
            <linearGradient id="topWaveGrad3" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#e4e4e4" stopOpacity="0.5" />
              <stop offset="60%" stopColor="#cfcfcf" stopOpacity="0.32" />
              <stop offset="100%" stopColor="#f5f5f5" stopOpacity="0.1" />
            </linearGradient>
          </defs>
          <path
            d="M0,0 L794,0 L794,185 C675,198 585,125 460,82 C325,36 160,65 0,40 Z"
            fill="url(#topWaveGrad1)"
          />
          <path
            d="M0,0 L794,0 L794,132 C665,155 565,86 430,48 C295,10 145,42 0,18 Z"
            fill="url(#topWaveGrad2)"
          />
          <path
            d="M0,18 C165,48 310,12 455,68 C580,116 685,134 794,95 L794,116 C680,152 570,132 445,84 C300,28 155,64 0,34 Z"
            fill="url(#topWaveGrad3)"
          />
          <path
            d="M0,48 C155,72 300,38 450,94 C585,144 685,172 794,142 L794,158 C680,188 575,160 442,108 C295,52 150,86 0,62 Z"
            fill="#e2e2e2"
            fillOpacity="0.4"
          />
        </svg>

        {/* MAIN CONTENT AREA */}
        <div
          style={{
            position: 'relative',
            zIndex: 1,
            padding: '44px 44px 20px 44px',
            flex: 1,
            display: 'flex',
            flexDirection: 'column',
          }}
        >
          {/* A. HEADER: Order Center + Kurdish Subtitle (Left) & Phones (Right) */}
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
            <div>
              <div
                style={{
                  fontSize: '43px',
                  fontWeight: 700,
                  color: '#2d2d2d',
                  lineHeight: 1.08,
                  letterSpacing: '-0.6px',
                  fontFamily: "'Inter', 'Segoe UI', Arial, sans-serif",
                }}
              >
                {biz.companyNameEn}
              </div>
              <div
                dir="rtl"
                style={{
                  fontSize: '12.5px',
                  fontWeight: 500,
                  color: '#444444',
                  marginTop: '9px',
                  textAlign: 'left',
                }}
              >
                {biz.descriptionKu}
              </div>
            </div>

            <div
              style={{
                paddingTop: '24px',
                fontSize: '13.5px',
                fontWeight: 700,
                color: '#222222',
                fontFamily: "'Inter', 'Segoe UI', Arial, sans-serif",
                whiteSpace: 'nowrap',
                letterSpacing: '0.2px',
              }}
            >
              {phonesLine}
            </div>
          </div>

          {/* B. CUSTOMER INFORMATION ROWS (Left) & INVOICE ID (Right) + DARK DIVIDER */}
          <div
            dir="ltr"
            style={{
              marginTop: '34px',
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
                    fontFamily: "'Inter', 'Segoe UI', Arial, sans-serif",
                  }}
                >
                  Name:
                </span>
                <div
                  dir="auto"
                  style={{
                    flex: 1,
                    backgroundColor: '#f2f2f2',
                    minHeight: '29px',
                    padding: '4px 10px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontSize: '13px',
                    fontWeight: 500,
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
                    color: '#2b2b2b',
                    fontFamily: "'Inter', 'Segoe UI', Arial, sans-serif",
                  }}
                >
                  Date:
                </span>
                <div
                  style={{
                    flex: 1,
                    backgroundColor: '#f2f2f2',
                    minHeight: '29px',
                    padding: '4px 10px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontSize: '13px',
                    fontWeight: 500,
                    color: '#333333',
                    fontFamily: "'Inter', 'Segoe UI', Arial, sans-serif",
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
                    color: '#2b2b2b',
                    fontFamily: "'Inter', 'Segoe UI', Arial, sans-serif",
                  }}
                >
                  Phone:
                </span>
                <div
                  style={{
                    flex: 1,
                    backgroundColor: '#f2f2f2',
                    minHeight: '29px',
                    padding: '4px 10px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontSize: '12px',
                    fontWeight: 700,
                    color: '#222222',
                    fontFamily: "'Inter', 'Segoe UI', Arial, sans-serif",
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
                    color: '#2b2b2b',
                    fontFamily: "'Inter', 'Segoe UI', Arial, sans-serif",
                  }}
                >
                  Address:
                </span>
                <div
                  dir="auto"
                  style={{
                    flex: 1,
                    backgroundColor: '#f2f2f2',
                    minHeight: '29px',
                    padding: '4px 10px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontSize: '13px',
                    fontWeight: 500,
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
                fontFamily: "'Inter', 'Segoe UI', Arial, sans-serif",
                whiteSpace: 'nowrap',
              }}
            >
              Invoice#{invoice.invoiceId}
            </div>
          </div>

          {/* Horizontal Divider */}
          <div
            style={{
              marginTop: '14px',
              height: '2px',
              backgroundColor: '#222222',
              width: '100%',
            }}
          />

          {/* C. PRODUCTS TABLE (Exact RTL column order matching reference) */}
          <div style={{ marginTop: '26px' }}>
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
                      width: '32%',
                      padding: '12px 10px',
                      textAlign: 'center',
                      fontWeight: 600,
                      borderLeft: '1px solid #cccccc',
                    }}
                  >
                    ناوی کاڵا
                  </th>
                  <th
                    style={{
                      width: '9%',
                      padding: '12px 6px',
                      textAlign: 'center',
                      fontWeight: 600,
                      borderLeft: '1px solid #cccccc',
                    }}
                  >
                    بڕ
                  </th>
                  <th
                    style={{
                      width: '15%',
                      padding: '12px 6px',
                      textAlign: 'center',
                      fontWeight: 600,
                      borderLeft: '1px solid #cccccc',
                    }}
                  >
                    نرخی تاک IQD
                  </th>
                  <th
                    style={{
                      width: '15%',
                      padding: '12px 6px',
                      textAlign: 'center',
                      fontWeight: 600,
                      borderLeft: '1px solid #cccccc',
                    }}
                  >
                    نرخی تاک USD
                  </th>
                  <th
                    style={{
                      width: '14.5%',
                      padding: '10px 6px',
                      textAlign: 'center',
                      fontWeight: 600,
                      lineHeight: 1.35,
                      borderLeft: '1px solid #cccccc',
                    }}
                  >
                    <div>کۆی گشتی</div>
                    <div>IQD</div>
                  </th>
                  <th
                    style={{
                      width: '14.5%',
                      padding: '10px 6px',
                      textAlign: 'center',
                      fontWeight: 600,
                      lineHeight: 1.35,
                    }}
                  >
                    <div>کۆی گشتی</div>
                    <div>USD</div>
                  </th>
                </tr>
              </thead>
              <tbody>
                {items.length === 0 ? (
                  <tr>
                    <td
                      colSpan={6}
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
                  items.map((item, idx) => (
                    <tr
                      key={idx}
                      style={{
                        backgroundColor: idx % 2 === 0 ? '#ffffff' : '#f2f2f2',
                        color: '#333333',
                      }}
                    >
                      <td
                        dir="auto"
                        style={{
                          padding: '11px 10px',
                          textAlign: 'center',
                          fontWeight: 500,
                          lineHeight: 1.45,
                          wordBreak: 'break-word',
                          borderLeft: '1px solid #dedede',
                        }}
                      >
                        {item.productName}
                      </td>
                      <td
                        style={{
                          padding: '11px 6px',
                          textAlign: 'center',
                          fontWeight: 500,
                          fontFamily: "'Inter', 'Segoe UI', Arial, sans-serif",
                          borderLeft: '1px solid #dedede',
                        }}
                      >
                        <bdi dir="ltr">{fmtUsdClean(item.quantity)}</bdi>
                      </td>
                      <td
                        style={{
                          padding: '11px 6px',
                          textAlign: 'center',
                          fontWeight: 500,
                          fontFamily: "'Inter', 'Segoe UI', Arial, sans-serif",
                          borderLeft: '1px solid #dedede',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        <bdi dir="ltr">{fmtIqdClean(item.unitPriceIqd)}</bdi>
                      </td>
                      <td
                        style={{
                          padding: '11px 6px',
                          textAlign: 'center',
                          fontWeight: 500,
                          fontFamily: "'Inter', 'Segoe UI', Arial, sans-serif",
                          borderLeft: '1px solid #dedede',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        <bdi dir="ltr">{fmtUsdClean(item.unitPriceUsd)}</bdi>
                      </td>
                      <td
                        style={{
                          padding: '11px 6px',
                          textAlign: 'center',
                          fontWeight: 500,
                          fontFamily: "'Inter', 'Segoe UI', Arial, sans-serif",
                          borderLeft: '1px solid #dedede',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        <bdi dir="ltr">{fmtIqdClean(item.totalIqd)}</bdi>
                      </td>
                      <td
                        style={{
                          padding: '11px 6px',
                          textAlign: 'center',
                          fontWeight: 500,
                          fontFamily: "'Inter', 'Segoe UI', Arial, sans-serif",
                          whiteSpace: 'nowrap',
                        }}
                      >
                        <bdi dir="ltr">{fmtUsdClean(item.totalUsd)}</bdi>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {/* D. FINANCIAL REPORT (ڕاپۆرتی کڕین:) — 3-col RTL grid matching reference */}
          <div style={{ marginTop: '24px' }} dir="rtl">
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
                gridTemplateColumns: '1fr 1fr 1fr',
                gap: '10px',
              }}
            >
              {/* Row 1, Col 1 (Rightmost): Total USD */}
              <div
                style={{
                  backgroundColor: '#f2f2f2',
                  padding: '8px 14px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '8px',
                  fontSize: '13px',
                  color: '#2c2c2c',
                }}
              >
                <span style={{ fontWeight: 500 }}>کۆی گشتی بە دۆلار:</span>
                <span
                  dir="ltr"
                  style={{
                    fontWeight: 600,
                    fontFamily: "'Inter', 'Segoe UI', Arial, sans-serif",
                  }}
                >
                  {fmtUsdClean(subtotalUsd)}
                </span>
              </div>

              {/* Row 1, Col 2 (Middle): Total IQD */}
              <div
                style={{
                  backgroundColor: '#f2f2f2',
                  padding: '8px 14px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '8px',
                  fontSize: '13px',
                  color: '#2c2c2c',
                }}
              >
                <span style={{ fontWeight: 500 }}>کۆی گشتی بە دینار:</span>
                <span
                  dir="ltr"
                  style={{
                    fontWeight: 600,
                    fontFamily: "'Inter', 'Segoe UI', Arial, sans-serif",
                  }}
                >
                  {fmtIqdClean(subtotalIqd)}
                </span>
              </div>

              {/* Row 1, Col 3 (Leftmost): Discount */}
              <div
                style={{
                  backgroundColor: '#f2f2f2',
                  padding: '8px 14px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '8px',
                  fontSize: '13px',
                  color: '#2c2c2c',
                }}
              >
                <span style={{ fontWeight: 500 }}>داشکاندن</span>
                <span
                  dir="ltr"
                  style={{
                    fontWeight: 600,
                    fontFamily: "'Inter', 'Segoe UI', Arial, sans-serif",
                  }}
                >
                  {discountIqd > 0
                    ? fmtIqdClean(discountIqd)
                    : discountUsd > 0
                      ? fmtUsdClean(discountUsd)
                      : '0'}
                </span>
              </div>

              {/* Row 2, Col 1 (Rightmost): Advance Payment */}
              <div
                style={{
                  backgroundColor: '#f2f2f2',
                  padding: '8px 14px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '8px',
                  fontSize: '13px',
                  color: '#2c2c2c',
                }}
              >
                <span style={{ fontWeight: 500 }}>بڕی پێشەکی:</span>
                <span
                  dir="ltr"
                  style={{
                    fontWeight: 600,
                    fontFamily: "'Inter', 'Segoe UI', Arial, sans-serif",
                  }}
                >
                  {fmtIqdClean(advanceIqd)}
                </span>
              </div>

              {/* Row 2, Col 2 (Middle): Remaining Balance */}
              <div
                style={{
                  backgroundColor: '#f2f2f2',
                  padding: '8px 14px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '8px',
                  fontSize: '13px',
                  color: '#2c2c2c',
                }}
              >
                <span style={{ fontWeight: 500 }}>بڕی ماوە:</span>
                <span
                  dir="ltr"
                  style={{
                    fontWeight: 600,
                    fontFamily: "'Inter', 'Segoe UI', Arial, sans-serif",
                  }}
                >
                  {fmtIqdClean(remainingIqd)}
                </span>
              </div>

              {/* Row 2, Col 3 (Leftmost): Empty space matching reference */}
              <div />
            </div>
          </div>

          {/* E. PAYMENT TRAIL CARD (Matching reference design) */}
          <div
            dir="ltr"
            style={{
              marginTop: '24px',
              backgroundColor: '#ffffff',
              border: '1px solid #dedede',
              borderLeft: '3.5px solid #7a1c24',
              padding: '16px 20px',
              fontFamily: "'Inter', 'Segoe UI', Arial, sans-serif",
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
                    flexShrink: 0,
                  }}
                >
                  {hasPayment ? 1 : 0}
                </div>
                <div>
                  <div style={{ fontSize: '13px', fontWeight: 700, color: '#222222', lineHeight: 1.3 }}>
                    Payment trail · {hasPayment ? '1 entry' : '0 entries'}
                  </div>
                  <div style={{ fontSize: '11.5px', color: '#777777', marginTop: '2px' }}>
                    {remainingIqd > 0
                      ? `${fmtIqdClean(remainingIqd)} IQD still open`
                      : 'Paid in full — 0 IQD open'}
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

            {/* Payment Entry Row (when advance payment > 0) */}
            {hasPayment && (
              <div
                style={{
                  marginTop: '18px',
                  display: 'flex',
                  alignItems: 'flex-start',
                  justifyContent: 'space-between',
                  gap: '16px',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'flex-start', gap: '12px' }}>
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
                      marginTop: '2px',
                      marginLeft: '3px',
                      flexShrink: 0,
                    }}
                  >
                    1
                  </div>
                  <div>
                    <div style={{ fontSize: '12.5px', fontWeight: 700, color: '#222222', lineHeight: 1.4 }}>
                      {displayDate}
                    </div>
                    <div style={{ fontSize: '12.5px', fontWeight: 700, color: '#222222', lineHeight: 1.4 }}>
                      {fmtIqdClean(advanceIqd)} IQD
                    </div>
                  </div>
                </div>

                <div style={{ textAlign: 'right' }}>
                  <span
                    style={{
                      display: 'inline-block',
                      padding: '2px 10px',
                      fontSize: '10.5px',
                      fontWeight: 700,
                      letterSpacing: '0.5px',
                      textTransform: 'uppercase',
                      border: isPaid ? '1px solid #86efac' : '1px solid #d4b072',
                      backgroundColor: isPaid ? '#f0fdf4' : '#fdf9f0',
                      color: isPaid ? '#166534' : '#9a6b24',
                      borderRadius: '2px',
                    }}
                  >
                    {isPaid ? 'PAID' : 'PARTIAL'}
                  </span>
                  <div style={{ fontSize: '11px', color: '#888888', marginTop: '6px' }}>
                    Cash · PAY-{invoiceYear}-{invoice.invoiceId}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* F. NOTES SECTION (Shown cleanly only when notes exist) */}
          {hasNotes && (
            <div
              dir="rtl"
              style={{
                marginTop: '16px',
                backgroundColor: '#f7f7f7',
                border: '1px solid #e5e5e5',
                padding: '10px 14px',
              }}
            >
              <div
                style={{
                  fontSize: '12px',
                  fontWeight: 700,
                  color: '#333333',
                  marginBottom: '4px',
                }}
              >
                تێبینی:
              </div>
              <div
                style={{
                  fontSize: '12px',
                  color: '#4b5563',
                  lineHeight: 1.65,
                  whiteSpace: 'pre-wrap',
                }}
              >
                {invoice.notes}
              </div>
            </div>
          )}
        </div>

        {/* G. FOOTER: Bottom Silky Waves + Bottom-Right Address & Circular Logo (No Signature Area) */}
        <div
          style={{
            position: 'relative',
            zIndex: 1,
            minHeight: '175px',
            marginTop: 'auto',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'flex-end',
          }}
        >
          {/* Bottom Silky Light-Grey Wave Decorations */}
          <svg
            viewBox="0 0 794 210"
            preserveAspectRatio="none"
            aria-hidden="true"
            style={{
              position: 'absolute',
              bottom: 0,
              left: 0,
              width: '100%',
              height: '210px',
              pointerEvents: 'none',
              zIndex: 0,
            }}
          >
            <defs>
              <linearGradient id="botWaveGrad1" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="#e8e8e8" stopOpacity="0.65" />
                <stop offset="55%" stopColor="#dedede" stopOpacity="0.35" />
                <stop offset="100%" stopColor="#f2f2f2" stopOpacity="0.5" />
              </linearGradient>
              <linearGradient id="botWaveGrad2" x1="0%" y1="20%" x2="90%" y2="100%">
                <stop offset="0%" stopColor="#d6d6d6" stopOpacity="0.45" />
                <stop offset="60%" stopColor="#eaeaea" stopOpacity="0.4" />
                <stop offset="100%" stopColor="#f7f7f7" stopOpacity="0.2" />
              </linearGradient>
            </defs>
            <path
              d="M0,45 C140,28 245,95 390,136 C535,176 665,148 794,162 L794,210 L0,210 Z"
              fill="url(#botWaveGrad1)"
            />
            <path
              d="M0,92 C145,78 260,136 420,168 C565,196 685,176 794,186 L794,210 L0,210 Z"
              fill="url(#botWaveGrad2)"
            />
            <path
              d="M0,66 C135,54 250,118 405,154 C548,186 670,166 794,174 L794,184 C668,176 542,196 398,164 C245,128 130,68 0,80 Z"
              fill="#dcdcdc"
              fillOpacity="0.45"
            />
          </svg>

          {/* Bottom-Right Address & Circular Order Center Logo */}
          <div
            dir="rtl"
            style={{
              position: 'relative',
              zIndex: 1,
              padding: '0 32px 24px 32px',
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
                width: '54px',
                height: '54px',
                borderRadius: '50%',
                objectFit: 'cover',
                flexShrink: 0,
                border: '1.5px solid #711612',
                backgroundColor: '#ffffff',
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
      </div>
    );
  }
);

InvoiceDocument.displayName = 'InvoiceDocument';
