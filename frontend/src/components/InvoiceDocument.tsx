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
  descriptionKu: 'بۆ کڕین و گەیاندنی کاڵا لە هەموو ماڵپەڕە جیهانییەکانەوە',
  phones: ['0770 156 6233', '0751 194 6651'],
  email: 'Wazhamyassin98@gmail.com',
  addressKu: 'بەختیاری، نزیک خواردنی خێرای فەلافێلۆ، سلێمانی، عێراق',
  logoUrl: '/logo.png',
};

interface InvoiceDocumentProps {
  invoice: AdminInvoice;
  businessInfo?: Partial<InvoiceBusinessInfo>;
}

const fmtUsd = (n: number) => `$${(Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const fmtIqd = (n: number) => `${Math.round(Number(n) || 0).toLocaleString('en-US')} د.ع`;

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
          color: '#1f2937',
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
        {/* TOP SUBTLE LIGHT-GREY WAVE DECORATIONS */}
        <svg
          viewBox="0 0 794 148"
          preserveAspectRatio="none"
          aria-hidden="true"
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            width: '100%',
            height: '148px',
            pointerEvents: 'none',
            zIndex: 0,
          }}
        >
          <path
            d="M0,0 L794,0 L794,88 C670,136 535,54 385,96 C235,138 110,92 0,122 Z"
            fill="#f1f5f9"
          />
          <path
            d="M0,0 L794,0 L794,64 C655,108 510,32 350,74 C195,115 95,62 0,88 Z"
            fill="#e5e7eb"
            fillOpacity="0.65"
          />
          <path
            d="M0,0 L794,0 L794,38 C640,72 480,14 310,48 C165,78 75,36 0,56 Z"
            fill="#d1d5db"
            fillOpacity="0.45"
          />
        </svg>

        {/* MAIN CONTENT AREA */}
        <div
          style={{
            position: 'relative',
            zIndex: 1,
            padding: '28px 38px 24px 38px',
            flex: 1,
            display: 'flex',
            flexDirection: 'column',
          }}
        >
          {/* A. HEADER: Top-Left Business Logo/Name/Description & Top-Right Contact Phones */}
          <div
            dir="ltr"
            style={{
              display: 'flex',
              alignItems: 'flex-start',
              justifyContent: 'space-between',
              gap: '20px',
              paddingBottom: '22px',
              minHeight: '102px',
            }}
          >
            {/* Top-Left: Logo, Business Name & Kurdish Description */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '14px', maxWidth: '62%' }}>
              <img
                src={biz.logoUrl}
                alt={biz.companyNameEn}
                crossOrigin="anonymous"
                style={{
                  width: '62px',
                  height: '62px',
                  objectFit: 'contain',
                  flexShrink: 0,
                  borderRadius: '10px',
                  backgroundColor: '#ffffff',
                  padding: '4px',
                  border: '1px solid #e5e7eb',
                }}
              />
              <div>
                <div style={{ display: 'flex', alignItems: 'baseline', gap: '8px', flexWrap: 'wrap' }}>
                  <span
                    style={{
                      fontSize: '21px',
                      fontWeight: 800,
                      color: '#111827',
                      letterSpacing: '0.2px',
                      lineHeight: 1.2,
                    }}
                  >
                    {biz.companyNameEn}
                  </span>
                  <span
                    dir="rtl"
                    style={{
                      fontSize: '15px',
                      fontWeight: 700,
                      color: '#711612',
                      lineHeight: 1.2,
                    }}
                  >
                    {biz.companyNameKu}
                  </span>
                </div>
                <div
                  dir="rtl"
                  style={{
                    fontSize: '11.5px',
                    fontWeight: 500,
                    color: '#4b5563',
                    marginTop: '4px',
                    lineHeight: 1.5,
                    textAlign: 'left',
                  }}
                >
                  {biz.descriptionKu}
                </div>
              </div>
            </div>

            {/* Top-Right: Business Phone Numbers */}
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'flex-end',
                gap: '5px',
                paddingTop: '4px',
                flexShrink: 0,
              }}
            >
              <span
                dir="rtl"
                style={{
                  fontSize: '10.5px',
                  fontWeight: 700,
                  color: '#6b7280',
                  marginBottom: '2px',
                }}
              >
                ژمارەی پەیوەندی
              </span>
              {biz.phones.map((phone, i) => (
                <div
                  key={i}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '7px',
                    backgroundColor: 'rgba(255,255,255,0.88)',
                    border: '1px solid #e5e7eb',
                    borderRadius: '6px',
                    padding: '4px 10px',
                    fontSize: '12px',
                    fontWeight: 700,
                    color: '#1f2937',
                    fontFamily: "'Inter', monospace",
                    letterSpacing: '0.4px',
                  }}
                >
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#711612" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.127.96.361 1.903.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.907.339 1.85.573 2.81.7A2 2 0 0 1 22 16.92z" />
                  </svg>
                  <span>{phone}</span>
                </div>
              ))}
            </div>
          </div>

          {/* INVOICE TITLE BAR */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              marginTop: '4px',
              marginBottom: '16px',
            }}
          >
            <div
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '10px',
                padding: '5px 24px',
                borderRadius: '999px',
                backgroundColor: '#f3f4f6',
                border: '1px solid #e5e7eb',
              }}
            >
              <span style={{ fontSize: '15px', fontWeight: 800, color: '#111827' }}>
                پسوڵەی فرۆشتن
              </span>
              <span style={{ color: '#9ca3af', fontSize: '12px' }}>|</span>
              <span
                style={{
                  fontSize: '11.5px',
                  fontWeight: 700,
                  color: '#6b7280',
                  letterSpacing: '1.5px',
                  fontFamily: "'Inter', sans-serif",
                }}
              >
                INVOICE
              </span>
            </div>
          </div>

          {/* B. CUSTOMER INFORMATION SECTION + INVOICE ID ON RIGHT SIDE */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: '195px 1fr',
              gap: '16px',
              alignItems: 'stretch',
              paddingBottom: '16px',
              borderBottom: '1.5px solid #d1d5db',
            }}
          >
            {/* Right side (first column in RTL): Invoice ID & Date */}
            <div
              style={{
                backgroundColor: '#f3f4f6',
                border: '1px solid #e5e7eb',
                borderRadius: '8px',
                padding: '12px 14px',
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'center',
                gap: '10px',
              }}
            >
              <div>
                <div style={{ fontSize: '11px', fontWeight: 700, color: '#6b7280', marginBottom: '3px' }}>
                  ژمارەی پسوڵە
                </div>
                <div
                  dir="ltr"
                  style={{
                    fontSize: '20px',
                    fontWeight: 800,
                    color: '#711612',
                    fontFamily: "'Inter', monospace",
                    letterSpacing: '1.5px',
                    textAlign: 'right',
                    backgroundColor: '#ffffff',
                    border: '1px solid #e5e7eb',
                    borderRadius: '6px',
                    padding: '4px 10px',
                  }}
                >
                  #{invoice.invoiceId}
                </div>
              </div>

              <div>
                <div style={{ fontSize: '11px', fontWeight: 700, color: '#6b7280', marginBottom: '3px' }}>
                  بەروار
                </div>
                <div
                  dir="ltr"
                  style={{
                    fontSize: '12.5px',
                    fontWeight: 700,
                    color: '#1f2937',
                    fontFamily: "'Inter', monospace",
                    textAlign: 'right',
                    backgroundColor: '#ffffff',
                    border: '1px solid #e5e7eb',
                    borderRadius: '6px',
                    padding: '5px 10px',
                  }}
                >
                  {invoice.invoiceDate || '—'}
                </div>
              </div>
            </div>

            {/* Left/Main side (second column in RTL): Customer Details Rows */}
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
                gap: '8px',
              }}
            >
              {/* Row 1: Customer Name */}
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <span
                  style={{
                    width: '98px',
                    flexShrink: 0,
                    fontSize: '12px',
                    fontWeight: 700,
                    color: '#374151',
                  }}
                >
                  ناوی کڕیار:
                </span>
                <div
                  style={{
                    flex: 1,
                    backgroundColor: '#f3f4f6',
                    border: '1px solid #e5e7eb',
                    borderRadius: '6px',
                    padding: '6px 12px',
                    fontSize: '13px',
                    fontWeight: 700,
                    color: '#111827',
                    minHeight: '32px',
                  }}
                >
                  {invoice.customerName || '—'}
                </div>
              </div>

              {/* Row 2: Phone Number */}
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <span
                  style={{
                    width: '98px',
                    flexShrink: 0,
                    fontSize: '12px',
                    fontWeight: 700,
                    color: '#374151',
                  }}
                >
                  ژمارەی مۆبایل:
                </span>
                <div
                  dir="ltr"
                  style={{
                    flex: 1,
                    backgroundColor: '#f3f4f6',
                    border: '1px solid #e5e7eb',
                    borderRadius: '6px',
                    padding: '6px 12px',
                    fontSize: '12.5px',
                    fontWeight: 600,
                    color: '#1f2937',
                    fontFamily: "'Inter', monospace",
                    textAlign: 'right',
                    minHeight: '32px',
                  }}
                >
                  {invoice.customerPhone || '—'}
                </div>
              </div>

              {/* Row 3: Address */}
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <span
                  style={{
                    width: '98px',
                    flexShrink: 0,
                    fontSize: '12px',
                    fontWeight: 700,
                    color: '#374151',
                  }}
                >
                  ناونیشان:
                </span>
                <div
                  style={{
                    flex: 1,
                    backgroundColor: '#f3f4f6',
                    border: '1px solid #e5e7eb',
                    borderRadius: '6px',
                    padding: '6px 12px',
                    fontSize: '12.5px',
                    fontWeight: 500,
                    color: '#1f2937',
                    minHeight: '32px',
                  }}
                >
                  {invoice.customerAddress || '—'}
                </div>
              </div>
            </div>
          </div>

          {/* C. PRODUCTS TABLE (Kurdish RTL, 6 exact columns) */}
          <div style={{ marginTop: '18px' }}>
            <table
              style={{
                width: '100%',
                borderCollapse: 'collapse',
                fontSize: '12px',
                border: '1px solid #d1d5db',
              }}
            >
              <thead>
                <tr style={{ backgroundColor: '#e5e7eb', color: '#111827' }}>
                  <th
                    style={{
                      padding: '9px 10px',
                      textAlign: 'right',
                      fontWeight: 800,
                      border: '1px solid #d1d5db',
                      width: '32%',
                    }}
                  >
                    ناوی کاڵا
                  </th>
                  <th
                    style={{
                      padding: '9px 6px',
                      textAlign: 'center',
                      fontWeight: 800,
                      border: '1px solid #d1d5db',
                      width: '8%',
                    }}
                  >
                    ژ
                  </th>
                  <th
                    style={{
                      padding: '9px 8px',
                      textAlign: 'center',
                      fontWeight: 800,
                      border: '1px solid #d1d5db',
                      width: '15%',
                    }}
                  >
                    نرخی تاک بە دینار
                  </th>
                  <th
                    style={{
                      padding: '9px 8px',
                      textAlign: 'center',
                      fontWeight: 800,
                      border: '1px solid #d1d5db',
                      width: '15%',
                    }}
                  >
                    نرخی تاک بە دۆلار
                  </th>
                  <th
                    style={{
                      padding: '9px 8px',
                      textAlign: 'center',
                      fontWeight: 800,
                      border: '1px solid #d1d5db',
                      width: '15%',
                    }}
                  >
                    کۆی گشتی بە دینار
                  </th>
                  <th
                    style={{
                      padding: '9px 8px',
                      textAlign: 'center',
                      fontWeight: 800,
                      border: '1px solid #d1d5db',
                      width: '15%',
                    }}
                  >
                    کۆی گشتی بە دۆلار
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
                        border: '1px solid #e5e7eb',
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
                        backgroundColor: idx % 2 === 0 ? '#ffffff' : '#f9fafb',
                      }}
                    >
                      <td
                        style={{
                          padding: '8px 10px',
                          textAlign: 'right',
                          fontWeight: 600,
                          color: '#111827',
                          border: '1px solid #e5e7eb',
                          wordBreak: 'break-word',
                        }}
                      >
                        {item.productName}
                      </td>
                      <td
                        style={{
                          padding: '8px 6px',
                          textAlign: 'center',
                          fontWeight: 700,
                          color: '#374151',
                          border: '1px solid #e5e7eb',
                          fontFamily: "'Inter', monospace",
                        }}
                      >
                        <bdi dir="ltr">{item.quantity}</bdi>
                      </td>
                      <td
                        style={{
                          padding: '8px 6px',
                          textAlign: 'center',
                          color: '#374151',
                          border: '1px solid #e5e7eb',
                          fontFamily: "'Inter', 'Noto Sans Arabic', sans-serif",
                          whiteSpace: 'nowrap',
                        }}
                      >
                        <bdi dir="ltr">{fmtIqd(item.unitPriceIqd)}</bdi>
                      </td>
                      <td
                        style={{
                          padding: '8px 6px',
                          textAlign: 'center',
                          color: '#374151',
                          border: '1px solid #e5e7eb',
                          fontFamily: "'Inter', monospace",
                          whiteSpace: 'nowrap',
                        }}
                      >
                        <bdi dir="ltr">{fmtUsd(item.unitPriceUsd)}</bdi>
                      </td>
                      <td
                        style={{
                          padding: '8px 6px',
                          textAlign: 'center',
                          fontWeight: 700,
                          color: '#111827',
                          border: '1px solid #e5e7eb',
                          fontFamily: "'Inter', 'Noto Sans Arabic', sans-serif",
                          whiteSpace: 'nowrap',
                        }}
                      >
                        <bdi dir="ltr">{fmtIqd(item.totalIqd)}</bdi>
                      </td>
                      <td
                        style={{
                          padding: '8px 6px',
                          textAlign: 'center',
                          fontWeight: 700,
                          color: '#111827',
                          border: '1px solid #e5e7eb',
                          fontFamily: "'Inter', monospace",
                          whiteSpace: 'nowrap',
                        }}
                      >
                        <bdi dir="ltr">{fmtUsd(item.totalUsd)}</bdi>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {/* D. FINANCIAL SUMMARY / REPORT */}
          <div
            style={{
              marginTop: '18px',
              display: 'flex',
              justifyContent: 'flex-end',
            }}
          >
            <div
              style={{
                width: '370px',
                border: '1px solid #d1d5db',
                borderRadius: '8px',
                overflow: 'hidden',
                fontSize: '12.5px',
              }}
            >
              {/* Total USD */}
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  padding: '8px 14px',
                  backgroundColor: '#f9fafb',
                  borderBottom: '1px solid #e5e7eb',
                }}
              >
                <span style={{ fontWeight: 700, color: '#374151' }}>کۆی گشتی بە دۆلار:</span>
                <span dir="ltr" style={{ fontWeight: 800, color: '#111827', fontFamily: "'Inter', monospace" }}>
                  {fmtUsd(invoice.subtotalUsd)}
                </span>
              </div>

              {/* Total IQD */}
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  padding: '8px 14px',
                  backgroundColor: '#ffffff',
                  borderBottom: '1px solid #e5e7eb',
                }}
              >
                <span style={{ fontWeight: 700, color: '#374151' }}>کۆی گشتی بە دینار:</span>
                <span dir="ltr" style={{ fontWeight: 800, color: '#111827' }}>
                  {fmtIqd(invoice.subtotalIqd)}
                </span>
              </div>

              {/* Discount */}
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  padding: '8px 14px',
                  backgroundColor: '#f9fafb',
                  borderBottom: '1px solid #e5e7eb',
                }}
              >
                <span style={{ fontWeight: 700, color: '#374151' }}>داشکاندن:</span>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <span dir="ltr" style={{ fontWeight: 700, color: '#047857', fontFamily: "'Inter', monospace" }}>
                    {fmtUsd(invoice.discountUsd)}
                  </span>
                  <span style={{ color: '#9ca3af' }}>|</span>
                  <span dir="ltr" style={{ fontWeight: 600, color: '#047857', fontSize: '11.5px' }}>
                    {fmtIqd(invoice.discountIqd)}
                  </span>
                </div>
              </div>

              {/* Advance Payment */}
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  padding: '8px 14px',
                  backgroundColor: '#ffffff',
                  borderBottom: '1px solid #e5e7eb',
                }}
              >
                <span style={{ fontWeight: 700, color: '#374151' }}>بری پێشەکی:</span>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <span dir="ltr" style={{ fontWeight: 700, color: '#1f2937', fontFamily: "'Inter', monospace" }}>
                    {fmtUsd(invoice.advancePaymentUsd)}
                  </span>
                  <span style={{ color: '#9ca3af' }}>|</span>
                  <span dir="ltr" style={{ fontWeight: 600, color: '#4b5563', fontSize: '11.5px' }}>
                    {fmtIqd(invoice.advancePaymentIqd)}
                  </span>
                </div>
              </div>

              {/* Remaining Balance */}
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  padding: '10px 14px',
                  backgroundColor: '#e5e7eb',
                }}
              >
                <span style={{ fontWeight: 800, color: '#111827', fontSize: '13.5px' }}>بری ماوە:</span>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <span dir="ltr" style={{ fontWeight: 800, color: '#711612', fontSize: '14.5px', fontFamily: "'Inter', monospace" }}>
                    {fmtUsd(invoice.remainingBalanceUsd)}
                  </span>
                  <span style={{ color: '#6b7280' }}>|</span>
                  <span dir="ltr" style={{ fontWeight: 800, color: '#711612', fontSize: '12.5px' }}>
                    {fmtIqd(invoice.remainingBalanceIqd)}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* E. NOTES SECTION */}
          {hasNotes && (
            <div
              style={{
                marginTop: '18px',
                backgroundColor: '#f9fafb',
                border: '1px solid #e5e7eb',
                borderRadius: '8px',
                padding: '11px 14px',
              }}
            >
              <div
                style={{
                  fontSize: '12px',
                  fontWeight: 800,
                  color: '#374151',
                  marginBottom: '5px',
                }}
              >
                تێبینی:
              </div>
              <div
                style={{
                  fontSize: '12px',
                  color: '#4b5563',
                  lineHeight: 1.7,
                  whiteSpace: 'pre-wrap',
                }}
              >
                {invoice.notes}
              </div>
            </div>
          )}
        </div>

        {/* F. FOOTER: Bottom-Left Signature + Matching Subtle Waves + Business Address & Contact */}
        <div
          style={{
            position: 'relative',
            zIndex: 1,
            paddingTop: '24px',
            marginTop: 'auto',
          }}
        >
          {/* Matching Bottom Light-Grey Wave Decorations */}
          <svg
            viewBox="0 0 794 126"
            preserveAspectRatio="none"
            aria-hidden="true"
            style={{
              position: 'absolute',
              bottom: 0,
              left: 0,
              width: '100%',
              height: '126px',
              pointerEvents: 'none',
              zIndex: 0,
            }}
          >
            <path
              d="M0,36 C125,6 250,64 410,28 C565,-6 680,46 794,18 L794,126 L0,126 Z"
              fill="#f1f5f9"
            />
            <path
              d="M0,58 C145,26 285,84 445,48 C600,14 700,66 794,42 L794,126 L0,126 Z"
              fill="#e5e7eb"
              fillOpacity="0.65"
            />
            <path
              d="M0,84 C160,56 320,104 490,72 C625,48 715,88 794,72 L794,126 L0,126 Z"
              fill="#d1d5db"
              fillOpacity="0.45"
            />
          </svg>

          <div style={{ position: 'relative', zIndex: 1, padding: '0 38px 18px 38px' }}>
            {/* Signature Area at Bottom-Left */}
            <div
              dir="ltr"
              style={{
                display: 'flex',
                justifyContent: 'flex-start',
                marginBottom: '26px',
              }}
            >
              <div style={{ width: '210px', textAlign: 'center' }}>
                <div
                  dir="rtl"
                  style={{
                    fontSize: '12px',
                    fontWeight: 700,
                    color: '#4b5563',
                    marginBottom: '24px',
                  }}
                >
                  واژوو
                </div>
                <div
                  style={{
                    borderTop: '1.5px solid #9ca3af',
                    paddingTop: '6px',
                    fontSize: '12.5px',
                    fontWeight: 800,
                    color: '#111827',
                  }}
                >
                  {biz.companyNameKu} — {biz.companyNameEn}
                </div>
              </div>
            </div>

            {/* Business Address & Contact Info Along Bottom */}
            <div
              style={{
                borderTop: '1px solid #d1d5db',
                paddingTop: '10px',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: '4px',
                textAlign: 'center',
              }}
            >
              <div style={{ fontSize: '11.5px', fontWeight: 700, color: '#374151' }}>
                {biz.addressKu}
              </div>
              <div
                dir="ltr"
                style={{
                  fontSize: '11px',
                  fontWeight: 600,
                  color: '#4b5563',
                  fontFamily: "'Inter', monospace",
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexWrap: 'wrap',
                  gap: '10px',
                }}
              >
                <span>{biz.phones.join('  •  ')}</span>
                {biz.email && (
                  <>
                    <span>|</span>
                    <span>{biz.email}</span>
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }
);

InvoiceDocument.displayName = 'InvoiceDocument';
