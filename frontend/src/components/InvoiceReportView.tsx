import React, { useCallback, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowLeft,
  FileBarChart2,
  Printer,
  Download,
  Wallet,
  ExternalLink,
  Loader2,
} from 'lucide-react';
import { AdminInvoice, AdminOrder, Customer, InvoiceItem, OrderAdditionalExpense, OrderProductItem } from '../types';
import { phoneKey } from '../utils/phoneKey';
import {
  DEFAULT_INVOICE_BUSINESS_INFO,
  InvoiceBusinessInfo,
} from './InvoiceDocument';
import { downloadInvoicePdf, printInvoiceElement } from '../utils/invoiceExport';
import { AdditionalExpensesPanel } from './AdditionalExpensesPanel';
import { useAuth } from '../context/AuthContext';
import { useRealtimeOrders, RealtimeOrderEvent } from '../utils/realtime';
import { orderApi } from '../api';

const itemHasManualPricing = (it: InvoiceItem): boolean =>
  !it.sourceOrderId &&
  (it.costPriceUsd !== undefined ||
    it.sellingPriceUsd !== undefined ||
    it.costShippingFeeUsd !== undefined ||
    it.sellShippingFeeUsd !== undefined ||
    it.discountUsd !== undefined ||
    it.shippingWeightKg !== undefined);

interface InvoiceReportViewProps {
  invoice: AdminInvoice;
  orders: AdminOrder[];
  customers: Customer[];
  defaultExchangeRate: number;
  businessInfo?: Partial<InvoiceBusinessInfo>;
  onBack: () => void;
  onOpenPayments: (invoice: AdminInvoice) => void;
  onOrderUpdated?: (updatedOrder: AdminOrder) => void;
}

const round2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;
const round6 = (n: number) => Math.round((Number(n) || 0) * 1_000_000) / 1_000_000;

const fmtUsd = (n: number) => {
  const num = round2(n);
  const abs = Math.abs(num).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return num < 0 ? `-$${abs}` : `$${abs}`;
};

const fmtUsdPrecise = (n: number) => {
  const num = Number(n) || 0;
  const abs = Math.abs(num);
  const s =
    Math.abs(abs - Math.round(abs * 100) / 100) < 1e-6
      ? abs.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
      : abs.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
  return num < 0 ? `-$${s}` : `$${s}`;
};

const fmtIqd = (n: number) => `${Math.round(Number(n) || 0).toLocaleString('en-US')} IQD`;

const fmtDateDDMMYYYY = (raw?: string): string => {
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

const fmtDateTime = (raw?: string): string => {
  if (!raw) return '—';
  const d = new Date(raw);
  if (isNaN(d.getTime())) return raw;
  return d.toLocaleString('en-GB', {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
};

const formatPhoneWithDashes = (phone: string): string =>
  (phone || '').trim().replace(/\s+/g, '-');

const hasRtlChars = (text: string): boolean =>
  /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/.test(text || '');

interface NormalizedOrderLine {
  productName: string;
  productUrl?: string;
  productImage?: string;
  quantity: number;
  shippingWeightKg: number;
  costPriceUsd: number;
  costPriceIqd: number;
  costExchangeRate: number;
  sellingPriceUsd: number;
  sellingPriceIqd: number;
  sellingExchangeRate: number;
  costShippingFeeUsd: number;
  costShippingFeeIqd: number;
  costShippingExchangeRate: number;
  sellShippingFeeUsd: number;
  sellShippingFeeIqd: number;
  sellShippingExchangeRate: number;
  discountUsd: number;
  discountIqd: number;
  discountExchangeRate: number;
  totalCostUsd: number;
  totalCostIqd: number;
  totalSellUsd: number;
  totalSellIqd: number;
  profitUsd: number;
  profitIqd: number;
}

const normalizeOrderLines = (ord: AdminOrder, fallbackRate: number): NormalizedOrderLine[] => {
  const baseRate = ord.exchangeRate || fallbackRate || 1500;

  const mapItem = (it: OrderProductItem): NormalizedOrderLine => {
    const qty = it.quantity && it.quantity > 0 ? it.quantity : 1;
    const costRate = it.costExchangeRate || baseRate;
    const sellRate = it.sellingExchangeRate || baseRate;
    const costShipRate = it.costShippingExchangeRate || baseRate;
    const sellShipRate = it.sellShippingExchangeRate || baseRate;
    const discRate = it.discountExchangeRate || baseRate;

    const costUsd = round2(it.costPriceUsd || 0);
    const costIqd = it.costPriceIqd ? Math.round(it.costPriceIqd) : Math.round(costUsd * costRate);
    const sellUsd = round2(it.sellingPriceUsd || 0);
    const sellIqd = it.sellingPriceIqd ? Math.round(it.sellingPriceIqd) : Math.round(sellUsd * sellRate);

    const costShipUsd = round2(it.costShippingFeeUsd || 0);
    const costShipIqd = it.costShippingFeeIqd ? Math.round(it.costShippingFeeIqd) : Math.round(costShipUsd * costShipRate);
    const sellShipUsd = round2(it.sellShippingFeeUsd ?? it.shippingFee ?? 0);
    const sellShipIqd =
      it.sellShippingFeeIqd !== undefined
        ? Math.round(it.sellShippingFeeIqd)
        : it.shippingFeeIqd
          ? Math.round(it.shippingFeeIqd)
          : Math.round(sellShipUsd * sellShipRate);

    const discUsd = round2(it.discountUsd || 0);
    const discIqd = it.discountIqd ? Math.round(it.discountIqd) : Math.round(discUsd * discRate);

    const totalCostUsd = round2(costUsd * qty + costShipUsd);
    const totalCostIqd = Math.round(costIqd * qty + costShipIqd);
    const totalSellUsd = Math.max(0, round2(sellUsd * qty + sellShipUsd - discUsd));
    const totalSellIqd = Math.max(0, Math.round(sellIqd * qty + sellShipIqd - discIqd));

    return {
      productName: it.productName || '—',
      productUrl: it.productUrl,
      productImage: it.productImage,
      quantity: qty,
      shippingWeightKg: Number(it.shippingWeightKg) || 0,
      costPriceUsd: costUsd,
      costPriceIqd: costIqd,
      costExchangeRate: costRate,
      sellingPriceUsd: sellUsd,
      sellingPriceIqd: sellIqd,
      sellingExchangeRate: sellRate,
      costShippingFeeUsd: costShipUsd,
      costShippingFeeIqd: costShipIqd,
      costShippingExchangeRate: costShipRate,
      sellShippingFeeUsd: sellShipUsd,
      sellShippingFeeIqd: sellShipIqd,
      sellShippingExchangeRate: sellShipRate,
      discountUsd: discUsd,
      discountIqd: discIqd,
      discountExchangeRate: discRate,
      totalCostUsd,
      totalCostIqd,
      totalSellUsd,
      totalSellIqd,
      profitUsd: round2(totalSellUsd - totalCostUsd),
      profitIqd: Math.round(totalSellIqd - totalCostIqd),
    };
  };

  if (Array.isArray(ord.items) && ord.items.length > 0) {
    return ord.items.map(mapItem);
  }

  const qty = ord.quantity && ord.quantity > 0 ? ord.quantity : 1;
  const costRate = ord.costExchangeRate || baseRate;
  const sellRate = ord.sellingExchangeRate || baseRate;
  const costShipRate = ord.costShippingExchangeRate || ord.shippingExchangeRate || baseRate;
  const sellShipRate = ord.sellShippingExchangeRate || ord.shippingExchangeRate || baseRate;
  const discRate = ord.discountExchangeRate || baseRate;

  const costUsd = round2(ord.costPriceUsd || 0);
  const costIqd = ord.costPriceIqd ? Math.round(ord.costPriceIqd) : Math.round(costUsd * costRate);
  const sellUsd = round2(ord.sellingPriceUsd ?? ord.productPrice ?? 0);
  const sellIqd = ord.sellingPriceIqd ? Math.round(ord.sellingPriceIqd) : Math.round(sellUsd * sellRate);

  const costShipUsd = round2(ord.costShippingFeeUsd || 0);
  const costShipIqd = ord.costShippingFeeIqd ? Math.round(ord.costShippingFeeIqd) : Math.round(costShipUsd * costShipRate);
  const sellShipUsd = round2(ord.sellShippingFeeUsd ?? ord.shippingFee ?? 0);
  const sellShipIqd =
    ord.sellShippingFeeIqd !== undefined
      ? Math.round(ord.sellShippingFeeIqd)
      : ord.shippingFeeIqd
        ? Math.round(ord.shippingFeeIqd)
        : Math.round(sellShipUsd * sellShipRate);

  const discUsd = round2(ord.discountUsd || 0);
  const discIqd = ord.discountIqd ? Math.round(ord.discountIqd) : Math.round(discUsd * discRate);

  const totalCostUsd = round2(costUsd * qty + costShipUsd);
  const totalCostIqd = Math.round(costIqd * qty + costShipIqd);
  const totalSellUsd = Math.max(0, round2(sellUsd * qty + sellShipUsd - discUsd));
  const totalSellIqd = Math.max(0, Math.round(sellIqd * qty + sellShipIqd - discIqd));

  return [
    {
      productName: ord.productName || '—',
      productUrl: ord.productUrl,
      productImage: ord.productImage,
      quantity: qty,
      shippingWeightKg: Number(ord.shippingWeightKg) || 0,
      costPriceUsd: costUsd,
      costPriceIqd: costIqd,
      costExchangeRate: costRate,
      sellingPriceUsd: sellUsd,
      sellingPriceIqd: sellIqd,
      sellingExchangeRate: sellRate,
      costShippingFeeUsd: costShipUsd,
      costShippingFeeIqd: costShipIqd,
      costShippingExchangeRate: costShipRate,
      sellShippingFeeUsd: sellShipUsd,
      sellShippingFeeIqd: sellShipIqd,
      sellShippingExchangeRate: sellShipRate,
      discountUsd: discUsd,
      discountIqd: discIqd,
      discountExchangeRate: discRate,
      totalCostUsd,
      totalCostIqd,
      totalSellUsd,
      totalSellIqd,
      profitUsd: round2(totalSellUsd - totalCostUsd),
      profitIqd: Math.round(totalSellIqd - totalCostIqd),
    },
  ];
};

const normalizeManualInvoiceLine = (it: InvoiceItem, fallbackRate: number): NormalizedOrderLine => {
  const qty = it.quantity && it.quantity > 0 ? it.quantity : 1;
  const weightKg = Number(it.shippingWeightKg) || 0;
  const weightMult = weightKg > 0 ? weightKg : 1;

  const costRate = it.costExchangeRate || fallbackRate;
  const sellRate = it.sellingExchangeRate || fallbackRate;
  const costShipRate = it.costShippingExchangeRate || fallbackRate;
  const sellShipRate = it.sellShippingExchangeRate || fallbackRate;
  const discRate = it.discountExchangeRate || fallbackRate;

  const costUsd = round2(it.costPriceUsd || 0);
  const costIqd = it.costPriceIqd ? Math.round(it.costPriceIqd) : Math.round(costUsd * costRate);
  const sellUsd = round2(it.sellingPriceUsd ?? it.unitPriceUsd ?? 0);
  const sellIqd =
    it.sellingPriceIqd !== undefined
      ? Math.round(it.sellingPriceIqd)
      : it.unitPriceIqd
        ? Math.round(it.unitPriceIqd)
        : Math.round(sellUsd * sellRate);

  const costShipUnitUsd = round2(it.costShippingFeeUsd || 0);
  const costShipUnitIqd = it.costShippingFeeIqd
    ? Math.round(it.costShippingFeeIqd)
    : Math.round(costShipUnitUsd * costShipRate);
  const costShipUsd = round2(weightMult * costShipUnitUsd);
  const costShipIqd = Math.round(weightMult * costShipUnitIqd);

  const sellShipUnitUsd = round2(it.sellShippingFeeUsd || 0);
  const sellShipUnitIqd = it.sellShippingFeeIqd
    ? Math.round(it.sellShippingFeeIqd)
    : Math.round(sellShipUnitUsd * sellShipRate);
  const sellShipUsd = it.shippingFee !== undefined ? round2(it.shippingFee) : round2(weightMult * sellShipUnitUsd);
  const sellShipIqd =
    it.shippingFeeIqd !== undefined ? Math.round(it.shippingFeeIqd) : Math.round(weightMult * sellShipUnitIqd);

  const discUsd = round2(it.discountUsd || 0);
  const discIqd = it.discountIqd ? Math.round(it.discountIqd) : Math.round(discUsd * discRate);

  const totalCostUsd = round2(costUsd * qty + costShipUsd);
  const totalCostIqd = Math.round(costIqd * qty + costShipIqd);
  const totalSellUsd = Math.max(0, round2(sellUsd * qty + sellShipUsd - discUsd));
  const totalSellIqd = Math.max(0, Math.round(sellIqd * qty + sellShipIqd - discIqd));

  return {
    productName: it.productName || '—',
    quantity: qty,
    shippingWeightKg: weightKg,
    costPriceUsd: costUsd,
    costPriceIqd: costIqd,
    costExchangeRate: costRate,
    sellingPriceUsd: sellUsd,
    sellingPriceIqd: sellIqd,
    sellingExchangeRate: sellRate,
    costShippingFeeUsd: costShipUsd,
    costShippingFeeIqd: costShipIqd,
    costShippingExchangeRate: costShipRate,
    sellShippingFeeUsd: sellShipUsd,
    sellShippingFeeIqd: sellShipIqd,
    sellShippingExchangeRate: sellShipRate,
    discountUsd: discUsd,
    discountIqd: discIqd,
    discountExchangeRate: discRate,
    totalCostUsd,
    totalCostIqd,
    totalSellUsd,
    totalSellIqd,
    profitUsd: round2(totalSellUsd - totalCostUsd),
    profitIqd: Math.round(totalSellIqd - totalCostIqd),
  };
};

interface ReportBlock {
  id: string;
  estimatedHeight: number;
  render: () => React.ReactNode;
}

interface ReportPage {
  blocks: ReportBlock[];
  usedHeight: number;
}

// Same 2-pass A4 paginator strategy as InvoiceDocument:
// bottom wave background stays on every page; signature/address/logo render ONLY on the last page.
const paginateReportBlocks = (blocks: ReportBlock[]): ReportPage[] => {
  const PAGE_1_WITH_FOOTER = 605;
  const PAGE_1_NO_FOOTER = 745;
  const PAGE_NEXT_NO_FOOTER = 885;
  const PAGE_NEXT_WITH_FOOTER = 755;

  const pack = (page1Max: number, pageNextMax: number): ReportPage[] => {
    const pages: ReportPage[] = [];
    let current: ReportPage = { blocks: [], usedHeight: 0 };
    let pageIdx = 0;

    for (const block of blocks) {
      const maxH = pageIdx === 0 ? page1Max : pageNextMax;
      if (current.usedHeight + block.estimatedHeight > maxH && current.blocks.length > 0) {
        pages.push(current);
        current = { blocks: [], usedHeight: 0 };
        pageIdx += 1;
      }
      current.blocks.push(block);
      current.usedHeight += block.estimatedHeight;
    }

    if (current.blocks.length > 0 || pages.length === 0) {
      pages.push(current);
    }
    return pages;
  };

  const singlePass = pack(PAGE_1_WITH_FOOTER, PAGE_NEXT_WITH_FOOTER);
  if (singlePass.length === 1) {
    return singlePass;
  }

  const multiPages = pack(PAGE_1_NO_FOOTER, PAGE_NEXT_NO_FOOTER);
  if (multiPages.length === 1) {
    return singlePass;
  }

  const last = multiPages[multiPages.length - 1];
  if (last.usedHeight > PAGE_NEXT_WITH_FOOTER) {
    const safePages = pack(PAGE_1_NO_FOOTER, PAGE_NEXT_WITH_FOOTER);
    return safePages.length === 1 ? singlePass : safePages;
  }

  return multiPages;
};

const estimateTextLines = (text: string, charsPerLine: number): number => {
  const trimmed = (text || '').trim();
  if (!trimmed) return 1;
  return trimmed
    .split(/\r?\n/)
    .reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / charsPerLine)), 0);
};

const INTER_FONT = "'NRT Kurdish', 'Inter', 'Noto Sans Arabic', 'Segoe UI', Arial, sans-serif";
const DOC_FONT = "'NRT Kurdish', 'Inter', 'Noto Sans Arabic', 'Segoe UI', Tahoma, sans-serif";

const sectionHeadingStyle: React.CSSProperties = {
  fontSize: '12px',
  fontWeight: 700,
  color: '#2c2c2c',
  letterSpacing: '0.35px',
  textTransform: 'uppercase',
  fontFamily: INTER_FONT,
  marginBottom: '8px',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: '10px',
};

const tableHeaderCellStyle: React.CSSProperties = {
  padding: '8px 6px',
  textAlign: 'center',
  verticalAlign: 'middle',
  lineHeight: '1.35',
  fontWeight: 700,
  fontSize: '10.5px',
  color: '#2c2c2c',
  borderLeft: '1px solid #cccccc',
  fontFamily: INTER_FONT,
};

const renderCostBreakdownTable = (
  lines: NormalizedOrderLine[],
  startIndex: number
): React.ReactNode => (
  <table
    dir="ltr"
    style={{
      width: '100%',
      borderCollapse: 'collapse',
      tableLayout: 'fixed',
      fontSize: '10px',
      fontFamily: INTER_FONT,
    }}
  >
    <thead>
      <tr style={{ backgroundColor: '#e6e6e6', color: '#2c2c2c' }}>
        <th style={{ ...tableHeaderCellStyle, width: '23%', textAlign: 'left', borderLeft: 'none', paddingLeft: '8px' }}>
          Product
        </th>
        <th style={{ ...tableHeaderCellStyle, width: '8%' }}>Qty / Kg</th>
        <th style={{ ...tableHeaderCellStyle, width: '15%' }}>Cost ($ / IQD)</th>
        <th style={{ ...tableHeaderCellStyle, width: '15%' }}>Sell ($ / IQD)</th>
        <th style={{ ...tableHeaderCellStyle, width: '14%' }}>Ship (Cost / Sell)</th>
        <th style={{ ...tableHeaderCellStyle, width: '11%' }}>Discount</th>
        <th style={{ ...tableHeaderCellStyle, width: '14%' }}>Profit</th>
      </tr>
    </thead>
    <tbody>
      {lines.map((line, idx) => {
        const globalIdx = startIndex + idx;
        return (
          <tr
            key={globalIdx}
            style={{
              backgroundColor: globalIdx % 2 === 0 ? '#ffffff' : '#f2f2f2',
              color: '#333333',
            }}
          >
            <td
              style={{
                padding: '7px 8px',
                verticalAlign: 'middle',
                textAlign: 'left',
                lineHeight: '1.35',
                wordBreak: 'break-word',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                {line.productImage && (
                  <img
                    src={line.productImage}
                    alt={line.productName}
                    crossOrigin="anonymous"
                    style={{
                      width: '26px',
                      height: '26px',
                      borderRadius: '3px',
                      objectFit: 'cover',
                      border: '1px solid #dedede',
                      flexShrink: 0,
                    }}
                  />
                )}
                <div style={{ minWidth: 0 }}>
                  <div
                    dir="auto"
                    style={{
                      fontWeight: 600,
                      color: '#222222',
                      fontFamily: DOC_FONT,
                      fontSize: '10.5px',
                    }}
                  >
                    {line.productName}
                  </div>
                </div>
              </div>
            </td>
            <td
              style={{
                padding: '7px 4px',
                textAlign: 'center',
                verticalAlign: 'middle',
                borderLeft: '1px solid #dedede',
                lineHeight: '1.35',
              }}
            >
              <div style={{ fontWeight: 700, color: '#222222' }}>×{line.quantity}</div>
              {line.shippingWeightKg > 0 && (
                <div style={{ fontSize: '9px', color: '#666666' }}>{line.shippingWeightKg} kg</div>
              )}
            </td>
            <td
              style={{
                padding: '7px 5px',
                textAlign: 'center',
                verticalAlign: 'middle',
                borderLeft: '1px solid #dedede',
                lineHeight: '1.3',
                wordBreak: 'break-word',
              }}
            >
              <div style={{ fontWeight: 700, color: '#7a1c24' }}>{fmtUsd(line.costPriceUsd)}</div>
              <div style={{ fontSize: '8.8px', color: '#555555' }}>{fmtIqd(line.costPriceIqd)}</div>
              <div style={{ fontSize: '8.2px', color: '#888888' }}>
                1$ = {line.costExchangeRate.toLocaleString('en-US')}
              </div>
            </td>
            <td
              style={{
                padding: '7px 5px',
                textAlign: 'center',
                verticalAlign: 'middle',
                borderLeft: '1px solid #dedede',
                lineHeight: '1.3',
                wordBreak: 'break-word',
              }}
            >
              <div style={{ fontWeight: 700, color: '#222222' }}>{fmtUsd(line.sellingPriceUsd)}</div>
              <div style={{ fontSize: '8.8px', color: '#555555' }}>{fmtIqd(line.sellingPriceIqd)}</div>
              <div style={{ fontSize: '8.2px', color: '#888888' }}>
                1$ = {line.sellingExchangeRate.toLocaleString('en-US')}
              </div>
            </td>
            <td
              style={{
                padding: '7px 5px',
                textAlign: 'center',
                verticalAlign: 'middle',
                borderLeft: '1px solid #dedede',
                lineHeight: '1.3',
                wordBreak: 'break-word',
              }}
            >
              <div style={{ fontSize: '9.2px', color: '#7a1c24', fontWeight: 600 }}>
                C: {fmtUsd(line.costShippingFeeUsd)}
              </div>
              <div style={{ fontSize: '9.2px', color: '#333333', fontWeight: 600 }}>
                S: {fmtUsd(line.sellShippingFeeUsd)}
              </div>
              {(line.costShippingFeeUsd > 0 || line.sellShippingFeeUsd > 0) && (
                <div style={{ fontSize: '8.2px', color: '#777777' }}>
                  {fmtIqd(line.sellShippingFeeIqd)}
                </div>
              )}
            </td>
            <td
              style={{
                padding: '7px 5px',
                textAlign: 'center',
                verticalAlign: 'middle',
                borderLeft: '1px solid #dedede',
                lineHeight: '1.3',
                wordBreak: 'break-word',
              }}
            >
              <div style={{ fontWeight: 600, color: '#9a3412' }}>{fmtUsd(line.discountUsd)}</div>
              <div style={{ fontSize: '8.5px', color: '#666666' }}>{fmtIqd(line.discountIqd)}</div>
            </td>
            <td
              style={{
                padding: '7px 5px',
                textAlign: 'center',
                verticalAlign: 'middle',
                borderLeft: '1px solid #dedede',
                lineHeight: '1.3',
                wordBreak: 'break-word',
              }}
            >
              <div
                style={{
                  fontWeight: 700,
                  color: line.profitUsd >= 0 ? '#166534' : '#b91c1c',
                }}
              >
                {fmtUsd(line.profitUsd)}
              </div>
              <div style={{ fontSize: '8.8px', color: '#555555' }}>{fmtIqd(line.profitIqd)}</div>
            </td>
          </tr>
        );
      })}
    </tbody>
  </table>
);

export const InvoiceReportView: React.FC<InvoiceReportViewProps> = ({
  invoice,
  orders,
  customers,
  defaultExchangeRate,
  businessInfo,
  onBack,
  onOpenPayments,
  onOrderUpdated,
}) => {
  const { user } = useAuth();
  const isSuperAdmin = (user?.role || '').toLowerCase() === 'admin';
  const reportDocRef = useRef<HTMLDivElement>(null);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [printingReport, setPrintingReport] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [orderOverrides, setOrderOverrides] = useState<Record<string, AdminOrder>>({});

  const effectiveOrders = useMemo(
    () => orders.map((o) => orderOverrides[o.orderId] || o),
    [orders, orderOverrides]
  );

  const handleOrderUpdated = useCallback(
    (updatedOrder: AdminOrder) => {
      if (!updatedOrder?.orderId) return;
      setOrderOverrides((prev) => ({
        ...prev,
        [updatedOrder.orderId]: updatedOrder,
      }));
      if (onOrderUpdated) {
        onOrderUpdated(updatedOrder);
      }
    },
    [onOrderUpdated]
  );

  const biz: InvoiceBusinessInfo = {
    ...DEFAULT_INVOICE_BUSINESS_INFO,
    ...businessInfo,
    phones:
      businessInfo?.phones && businessInfo.phones.length > 0
        ? businessInfo.phones
        : DEFAULT_INVOICE_BUSINESS_INFO.phones,
  };

  const phonesLine = biz.phones.map(formatPhoneWithDashes).join(' --- ');
  const displayDate = fmtDateDDMMYYYY(invoice.invoiceDate);
  const invoiceYear =
    /^(\d{4})/.exec(invoice.invoiceDate || '')?.[1] || String(new Date().getFullYear());
  const cleanAddress = (biz.addressKu || DEFAULT_INVOICE_BUSINESS_INFO.addressKu)
    .replace(/^ناونیشان\s*[/:\-]\s*/u, '')
    .trim();

  const baseRate = invoice.exchangeRate || defaultExchangeRate || 1500;

  // Match full Customer directory profile
  const matchedCustomer = useMemo(() => {
    const cidKey = (invoice.customerId || '').trim().toLowerCase();
    const pKey = phoneKey(invoice.customerPhone);
    const nKey = (invoice.customerName || '').trim().toLowerCase();

    return (
      customers.find((c) => cidKey && ((c.customerId || '').toLowerCase() === cidKey || c._id === invoice.customerId)) ||
      customers.find((c) => pKey.length >= 7 && (phoneKey(c.phone) === pKey || phoneKey(c.secondaryPhone) === pKey)) ||
      customers.find((c) => nKey && (c.name || '').trim().toLowerCase() === nKey) ||
      null
    );
  }, [customers, invoice]);

  // Match all Orders linked to this invoice (via item.sourceOrderId OR fallback match for legacy invoices)
  const linkedOrders = useMemo(() => {
    const foundMap = new Map<string, AdminOrder>();

    for (const item of invoice.items || []) {
      if (item.sourceOrderId) {
        const match = effectiveOrders.find((o) => o.orderId.toLowerCase() === item.sourceOrderId!.toLowerCase());
        if (match) {
          foundMap.set(match.orderId, match);
        }
      }
    }

    const cidKey = (invoice.customerId || matchedCustomer?.customerId || '').trim().toLowerCase();
    const pKey = phoneKey(invoice.customerPhone || matchedCustomer?.phone);
    const nKey = (invoice.customerName || '').trim().toLowerCase();

    const customerOrders = effectiveOrders.filter((ord) => {
      const ordCid = (ord.customerId || '').trim().toLowerCase();
      if (cidKey && ordCid && ordCid === cidKey) return true;
      const ordP = phoneKey(ord.phone);
      if (pKey.length >= 7 && ordP === pKey) return true;
      if (nKey && (ord.customerName || '').trim().toLowerCase() === nKey) return true;
      return false;
    });

    for (const item of invoice.items || []) {
      if (item.sourceOrderId || itemHasManualPricing(item)) continue;
      const itemName = (item.productName || '').trim().toLowerCase();
      if (!itemName) continue;
      const matched = customerOrders.find(
        (ord) =>
          (ord.productName || '').trim().toLowerCase() === itemName ||
          (Array.isArray(ord.items) && ord.items.some((sub) => (sub.productName || '').trim().toLowerCase() === itemName))
      );
      if (matched && !foundMap.has(matched.orderId)) {
        foundMap.set(matched.orderId, matched);
      }
    }

    return Array.from(foundMap.values());
  }, [invoice, effectiveOrders, matchedCustomer]);

  // Cross-device sync: when another Admin session adds/edits/deletes an additional expense on any linked order,
  // re-fetch that order's expenses through the authenticated Admin-only endpoint.
  useRealtimeOrders(
    useCallback(
      (event: RealtimeOrderEvent) => {
        if (!isSuperAdmin || event.type !== 'ORDER_UPDATED' || !event.orderId) return;
        const target = linkedOrders.find((o) => o.orderId.toLowerCase() === event.orderId.toLowerCase());
        if (!target) return;
        orderApi
          .getOrderExpenses(target.orderId)
          .then((res) => {
            handleOrderUpdated({
              ...target,
              additionalExpenses: res.expenses || [],
              additionalExpensesAudit: res.auditHistory || [],
            });
          })
          .catch(() => {
            // Ignore transient sync fetch errors
          });
      },
      [isSuperAdmin, linkedOrders, handleOrderUpdated]
    )
  );

  // Normalize manually added invoice items that carry Add-Order pricing details
  const manualPricingLines = useMemo<NormalizedOrderLine[]>(() => {
    return (invoice.items || [])
      .filter(itemHasManualPricing)
      .map((item) => normalizeManualInvoiceLine(item, baseRate));
  }, [invoice.items, baseRate]);

  // Aggregate financial totals across all linked orders and manually priced invoice items
  const orderFinancials = useMemo(() => {
    let productCostUsd = 0;
    let productCostIqd = 0;
    let shippingCostUsd = 0;
    let shippingCostIqd = 0;
    let productSellUsd = 0;
    let productSellIqd = 0;
    let shippingSellUsd = 0;
    let shippingSellIqd = 0;
    let orderDiscountUsd = 0;
    let orderDiscountIqd = 0;
    let totalWeightKg = 0;

    const accumulateLine = (l: NormalizedOrderLine) => {
      productCostUsd += l.costPriceUsd * l.quantity;
      productCostIqd += l.costPriceIqd * l.quantity;
      shippingCostUsd += l.costShippingFeeUsd;
      shippingCostIqd += l.costShippingFeeIqd;
      productSellUsd += l.sellingPriceUsd * l.quantity;
      productSellIqd += l.sellingPriceIqd * l.quantity;
      shippingSellUsd += l.sellShippingFeeUsd;
      shippingSellIqd += l.sellShippingFeeIqd;
      orderDiscountUsd += l.discountUsd;
      orderDiscountIqd += l.discountIqd;
      totalWeightKg += l.shippingWeightKg;
    };

    for (const ord of linkedOrders) {
      const lines = normalizeOrderLines(ord, baseRate);
      for (const l of lines) {
        accumulateLine(l);
      }
    }

    for (const ml of manualPricingLines) {
      accumulateLine(ml);
    }

    const totalCostUsd = round2(productCostUsd + shippingCostUsd);
    const totalCostIqd = Math.round(productCostIqd + shippingCostIqd);
    const totalOrderSellUsd = Math.max(0, round2(productSellUsd + shippingSellUsd - orderDiscountUsd));
    const totalOrderSellIqd = Math.max(0, Math.round(productSellIqd + shippingSellIqd - orderDiscountIqd));

    return {
      productCostUsd: round2(productCostUsd),
      productCostIqd: Math.round(productCostIqd),
      shippingCostUsd: round2(shippingCostUsd),
      shippingCostIqd: Math.round(shippingCostIqd),
      totalCostUsd,
      totalCostIqd,
      productSellUsd: round2(productSellUsd),
      productSellIqd: Math.round(productSellIqd),
      shippingSellUsd: round2(shippingSellUsd),
      shippingSellIqd: Math.round(shippingSellIqd),
      orderDiscountUsd: round2(orderDiscountUsd),
      orderDiscountIqd: Math.round(orderDiscountIqd),
      totalOrderSellUsd,
      totalOrderSellIqd,
      totalWeightKg: Math.round(totalWeightKg * 1000) / 1000,
    };
  }, [linkedOrders, manualPricingLines, baseRate]);

  const invoiceSubtotalUsd = round2(invoice.subtotalUsd || 0);
  const invoiceSubtotalIqd = invoice.subtotalIqd ? Math.round(invoice.subtotalIqd) : Math.round(invoiceSubtotalUsd * baseRate);
  const invoiceDiscountUsd = round2(invoice.discountUsd || 0);
  const invoiceDiscountIqd = invoice.discountIqd ? Math.round(invoice.discountIqd) : Math.round(invoiceDiscountUsd * baseRate);
  const invoiceNetUsd = Math.max(0, round2(invoiceSubtotalUsd - invoiceDiscountUsd));
  const invoiceNetIqd = Math.max(0, Math.round(invoiceSubtotalIqd - invoiceDiscountIqd));

  const payments = Array.isArray(invoice.payments) ? invoice.payments : [];
  const refunds = Array.isArray(invoice.refunds) ? invoice.refunds : [];
  const totalPaidUsd =
    payments.length > 0
      ? round2(payments.reduce((s, p) => s + (Number(p.amountUsd) || 0), 0))
      : round2(invoice.advancePaymentUsd || 0);
  const totalPaidIqd =
    payments.length > 0
      ? Math.round(payments.reduce((s, p) => s + (Number(p.amountIqd) || 0), 0))
      : Math.round(invoice.advancePaymentIqd || totalPaidUsd * baseRate);

  const totalRefundedUsd = round2(refunds.reduce((s, r) => s + (Number(r.amountUsd) || 0), 0));
  const totalRefundedIqd = Math.round(refunds.reduce((s, r) => s + (Number(r.amountIqd) || 0), 0));
  const netPaymentsRetainedUsd = Math.max(0, round2(totalPaidUsd - totalRefundedUsd));
  const netPaymentsRetainedIqd = Math.max(0, Math.round(totalPaidIqd - totalRefundedIqd));

  // Do NOT treat customer refunds as unpaid invoice debt
  const remainingUsd = Math.max(0, round2(invoiceNetUsd - totalPaidUsd));
  const remainingIqd = Math.max(0, Math.round(invoiceNetIqd - totalPaidIqd));
  const isPaid = remainingUsd <= 0 && (invoiceNetUsd > 0 || totalPaidUsd > 0);
  const collectedPercent =
    invoiceNetUsd > 0
      ? Math.min(100, Math.round((totalPaidUsd / invoiceNetUsd) * 100))
      : isPaid
        ? 100
        : 0;

  // Aggregate Additional Expenses independently in USD & IQD using each expense's saved values
  // (never re-converting combined totals with a single global rate, and never double-counting USD + IQD)
  const additionalExpenseTotals = useMemo(() => {
    let usd = 0;
    let iqd = 0;
    let count = 0;
    for (const ord of linkedOrders) {
      const list: OrderAdditionalExpense[] = Array.isArray(ord.additionalExpenses) ? ord.additionalExpenses : [];
      for (const exp of list) {
        usd += Number(exp.amountUsd) || 0;
        iqd += Number(exp.amountIqd) || 0;
        count += 1;
      }
    }
    return {
      totalUsd: round6(usd),
      totalUsdDisplay: round2(usd),
      totalIqd: Math.round(iqd),
      count,
    };
  }, [linkedOrders]);

  const actualTotalCostUsd = round6(orderFinancials.totalCostUsd + additionalExpenseTotals.totalUsd);
  const actualTotalCostIqd = Math.round(orderFinancials.totalCostIqd + additionalExpenseTotals.totalIqd);

  const hasCostBasis =
    linkedOrders.length > 0 || manualPricingLines.length > 0 || additionalExpenseTotals.count > 0;
  // Critical Accounting Rule:
  // Actual Total Cost = Original Cost + Total Additional Expenses (independently in USD & IQD)
  // Final Net Profit = Original Profit - Total Additional Expenses (minus customer refunds ONCE; supports negative profit)
  const netProfitUsd = round6(invoiceNetUsd - actualTotalCostUsd - totalRefundedUsd);
  const netProfitIqd = Math.round(invoiceNetIqd - actualTotalCostIqd - totalRefundedIqd);
  const adjustedRevenueUsd = Math.max(0, round2(invoiceNetUsd - totalRefundedUsd));
  const profitMarginPct =
    adjustedRevenueUsd > 0 && hasCostBasis ? Math.round((netProfitUsd / adjustedRevenueUsd) * 1000) / 10 : null;

  const adminPaymentNotes = payments.filter((p) => (p.adminNote || '').trim().length > 0);
  const resolvedCustomerId = invoice.customerId || matchedCustomer?.customerId || '—';
  const resolvedPhone = `${invoice.customerPhone || matchedCustomer?.phone || '—'}${
    matchedCustomer?.secondaryPhone ? ` / ${matchedCustomer.secondaryPhone}` : ''
  }`;
  const resolvedAddress = invoice.customerAddress || matchedCustomer?.address || '—';
  const resolvedEmail = matchedCustomer?.email || '—';

  const handlePrintReport = async () => {
    if (!reportDocRef.current || printingReport) return;
    setPrintingReport(true);
    try {
      await printInvoiceElement(reportDocRef.current, `Report #${invoice.invoiceId}`);
    } finally {
      setPrintingReport(false);
    }
  };

  const handleDownloadPdf = async () => {
    if (!reportDocRef.current || exportingPdf) return;
    setExportingPdf(true);
    setExportError(null);
    try {
      const safeCustomer = (invoice.customerName || 'customer')
        .replace(/[^\w\u0600-\u06FF-]+/g, '_')
        .slice(0, 32);
      await downloadInvoicePdf(reportDocRef.current, `Report_${invoice.invoiceId}_${safeCustomer}.pdf`);
    } catch (err: any) {
      setExportError(err?.message || 'Failed to download report PDF.');
    } finally {
      setExportingPdf(false);
    }
  };

  // Build ordered, cleanly paginated A4 report blocks using the exact same visual elements as InvoiceDocument
  const blocks = useMemo<ReportBlock[]>(() => {
    const list: ReportBlock[] = [];
    const items = invoice.items || [];

    // 1. Financial Summary Grid (exact #f2f2f2 invoice summary style + maroon left accent)
    list.push({
      id: 'financial-summary',
      estimatedHeight: 176,
      render: () => (
        <div dir="ltr" style={{ marginTop: '16px', fontFamily: INTER_FONT }}>
          <div style={sectionHeadingStyle}>
            <span>Financial Summary (Admin Report)</span>
            <span style={{ fontSize: '11px', fontWeight: 600, color: '#666666', textTransform: 'none' }}>
              1 USD = {baseRate.toLocaleString('en-US')} IQD
            </span>
          </div>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: '1fr 1fr',
              gap: '8px',
            }}
          >
            {/* Box 1: Net Sell Total */}
            <div
              style={{
                backgroundColor: '#f2f2f2',
                borderLeft: '3px solid #2c2c2c',
                padding: '9px 12px',
              }}
            >
              <div style={{ fontSize: '10px', fontWeight: 700, color: '#555555', textTransform: 'uppercase' }}>
                Invoice Net Sell Total
              </div>
              <div style={{ fontSize: '15px', fontWeight: 800, color: '#222222', marginTop: '3px', lineHeight: 1.2 }}>
                {fmtUsd(invoiceNetUsd)}
              </div>
              <div style={{ fontSize: '10.5px', color: '#555555', marginTop: '2px' }}>
                {fmtIqd(invoiceNetIqd)}
              </div>
            </div>

            {/* Box 2: Actual Total Cost (Original Cost + Additional Expenses) */}
            <div
              style={{
                backgroundColor: '#f2f2f2',
                borderLeft: '3px solid #7a1c24',
                padding: '9px 12px',
              }}
            >
              <div style={{ fontSize: '10px', fontWeight: 700, color: '#555555', textTransform: 'uppercase' }}>
                {additionalExpenseTotals.count > 0 ? 'Actual Total Cost (Incl. Add\'l Exp.)' : 'Total Cost (Orders & Manual)'}
              </div>
              <div style={{ fontSize: '15px', fontWeight: 800, color: '#7a1c24', marginTop: '3px', lineHeight: 1.2 }}>
                {fmtUsd(actualTotalCostUsd)}
              </div>
              <div style={{ fontSize: '10.2px', color: '#555555', marginTop: '2px', lineHeight: 1.35 }}>
                {fmtIqd(actualTotalCostIqd)} · Prod {fmtUsd(orderFinancials.productCostUsd)} / Ship{' '}
                {fmtUsd(orderFinancials.shippingCostUsd)}
                {additionalExpenseTotals.count > 0 && (
                  <div style={{ color: '#9a3412', fontWeight: 700 }}>
                    + Add&apos;l Expenses ({additionalExpenseTotals.count}): {fmtUsd(additionalExpenseTotals.totalUsd)} (
                    {fmtIqd(additionalExpenseTotals.totalIqd)})
                  </div>
                )}
              </div>
            </div>

            {/* Box 3: Paid, Refunds & Net Retained */}
            <div
              style={{
                backgroundColor: '#f2f2f2',
                borderLeft: '3px solid #166534',
                padding: '9px 12px',
              }}
            >
              <div style={{ fontSize: '10px', fontWeight: 700, color: '#555555', textTransform: 'uppercase' }}>
                {totalRefundedUsd > 0 ? 'Net Payments Retained' : 'Paid vs. Remaining'}
              </div>
              <div style={{ fontSize: '15px', fontWeight: 800, color: '#166534', marginTop: '3px', lineHeight: 1.2 }}>
                {fmtUsd(totalRefundedUsd > 0 ? netPaymentsRetainedUsd : totalPaidUsd)}
              </div>
              {totalRefundedUsd > 0 ? (
                <div style={{ fontSize: '10px', color: '#444444', fontWeight: 600, marginTop: '2px', lineHeight: 1.35 }}>
                  <div>
                    Paid: {fmtUsd(totalPaidUsd)} · <span style={{ color: '#b91c1c' }}>Refunded: −{fmtUsd(totalRefundedUsd)} ({fmtIqd(totalRefundedIqd)})</span>
                  </div>
                  <div style={{ color: remainingUsd > 0 ? '#7a1c24' : '#166534' }}>
                    {remainingUsd > 0
                      ? `Remaining Due: ${fmtUsd(remainingUsd)}`
                      : `Net Retained: ${fmtIqd(netPaymentsRetainedIqd)}`}
                  </div>
                </div>
              ) : (
                <div style={{ fontSize: '10.5px', color: remainingUsd > 0 ? '#7a1c24' : '#166534', fontWeight: 600, marginTop: '2px' }}>
                  {remainingUsd > 0
                    ? `Remaining: ${fmtUsd(remainingUsd)} (${fmtIqd(remainingIqd)})`
                    : `Fully Collected (${fmtIqd(totalPaidIqd)})`}
                </div>
              )}
            </div>

            {/* Box 4: Final Net Profit */}
            <div
              style={{
                backgroundColor: '#f2f2f2',
                borderLeft: `3px solid ${netProfitUsd >= 0 ? '#1e3a8a' : '#b91c1c'}`,
                padding: '9px 12px',
              }}
            >
              <div style={{ fontSize: '10px', fontWeight: 700, color: '#555555', textTransform: 'uppercase' }}>
                Final Net Profit (Admin)
                {additionalExpenseTotals.count > 0 ? ' · After Expenses' : ''}
                {totalRefundedUsd > 0 ? ' · After Refunds' : ''}
              </div>
              <div
                style={{
                  fontSize: '15px',
                  fontWeight: 800,
                  color: !hasCostBasis ? '#555555' : netProfitUsd >= 0 ? '#1e3a8a' : '#b91c1c',
                  marginTop: '3px',
                  lineHeight: 1.2,
                }}
              >
                {hasCostBasis ? fmtUsd(netProfitUsd) : 'N/A'}
              </div>
              <div style={{ fontSize: '10.5px', color: hasCostBasis && netProfitIqd < 0 ? '#b91c1c' : '#555555', marginTop: '2px' }}>
                {hasCostBasis
                  ? `${fmtIqd(netProfitIqd)}${profitMarginPct !== null ? ` · Margin ${profitMarginPct}%` : ''}`
                  : 'No cost basis linked'}
              </div>
            </div>
          </div>
        </div>
      ),
    });

    // 2. Invoice & Customer Metadata Strip
    list.push({
      id: 'metadata-overview',
      estimatedHeight: 86,
      render: () => (
        <div dir="ltr" style={{ marginTop: '12px', fontFamily: INTER_FONT }}>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(3, 1fr)',
              gap: '6px',
            }}
          >
            {[
              {
                label: 'Payment Mode',
                value: invoice.paymentMode === 'full' ? 'Full Payment' : 'Partial (Installments)',
              },
              { label: 'Customer ID', value: resolvedCustomerId },
              { label: 'Email', value: resolvedEmail },
              { label: 'Created At', value: fmtDateTime(invoice.createdAt) },
              { label: 'Last Updated', value: fmtDateTime(invoice.updatedAt) },
              {
                label: 'Linked Sources',
                value: [
                  linkedOrders.length > 0 ? `${linkedOrders.length} Order(s)` : '',
                  manualPricingLines.length > 0 ? `${manualPricingLines.length} Manual` : '',
                  orderFinancials.totalWeightKg > 0 ? `${orderFinancials.totalWeightKg} kg` : '',
                ]
                  .filter(Boolean)
                  .join(' · ') || 'Manual Items',
              },
            ].map((cell) => (
              <div
                key={cell.label}
                style={{
                  backgroundColor: '#f7f7f7',
                  border: '1px solid #e5e5e5',
                  padding: '6px 9px',
                  minWidth: 0,
                }}
              >
                <div style={{ fontSize: '9px', fontWeight: 700, color: '#777777', textTransform: 'uppercase' }}>
                  {cell.label}
                </div>
                <div
                  style={{
                    fontSize: '10.5px',
                    fontWeight: 600,
                    color: '#222222',
                    marginTop: '2px',
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                  }}
                  title={cell.value}
                >
                  {cell.value}
                </div>
              </div>
            ))}
          </div>
        </div>
      ),
    });

    // 3. Invoice Line Items Table (chunked in groups so long invoices paginate cleanly)
    const ITEM_CHUNK_SIZE = 7;
    if (items.length === 0) {
      list.push({
        id: 'invoice-items-empty',
        estimatedHeight: 90,
        render: () => (
          <div dir="ltr" style={{ marginTop: '14px', fontFamily: INTER_FONT }}>
            <div style={sectionHeadingStyle}>
              <span>Invoice Line Items (0)</span>
            </div>
            <div
              style={{
                backgroundColor: '#f7f7f7',
                border: '1px solid #e5e5e5',
                padding: '14px',
                textAlign: 'center',
                fontSize: '11.5px',
                color: '#777777',
              }}
            >
              No line items recorded on this invoice.
            </div>
          </div>
        ),
      });
    } else {
      for (let start = 0; start < items.length; start += ITEM_CHUNK_SIZE) {
        const chunk = items.slice(start, start + ITEM_CHUNK_SIZE);
        const isLastChunk = start + ITEM_CHUNK_SIZE >= items.length;
        const rowsHeight = chunk.reduce((sum, it) => {
          const lines = Math.max(1, Math.ceil((it.productName || '').length / 26));
          return sum + 24 + lines * 14;
        }, 0);

        list.push({
          id: `invoice-items-${start}`,
          estimatedHeight: 58 + rowsHeight + (isLastChunk ? 122 : 0),
          render: () => (
            <div dir="ltr" style={{ marginTop: '14px', fontFamily: INTER_FONT }}>
              <div style={sectionHeadingStyle}>
                <span>
                  Invoice Line Items ({items.length})
                  {start > 0 ? ' — Continued' : ''}
                </span>
                <span style={{ fontSize: '10.5px', fontWeight: 600, color: '#666666', textTransform: 'none' }}>
                  Rate: 1 USD = {baseRate.toLocaleString('en-US')} IQD
                </span>
              </div>

              <table
                dir="ltr"
                style={{
                  width: '100%',
                  borderCollapse: 'collapse',
                  tableLayout: 'fixed',
                  fontSize: '11px',
                }}
              >
                <thead>
                  <tr style={{ backgroundColor: '#e6e6e6', color: '#2c2c2c' }}>
                    <th style={{ ...tableHeaderCellStyle, width: '6%', borderLeft: 'none' }}>#</th>
                    <th style={{ ...tableHeaderCellStyle, width: '31%', textAlign: 'left', paddingLeft: '8px' }}>
                      Product Name
                    </th>
                    <th style={{ ...tableHeaderCellStyle, width: '14%' }}>Source</th>
                    <th style={{ ...tableHeaderCellStyle, width: '7%' }}>Qty</th>
                    <th style={{ ...tableHeaderCellStyle, width: '21%' }}>Unit ($ / IQD)</th>
                    <th style={{ ...tableHeaderCellStyle, width: '21%' }}>Total ($ / IQD)</th>
                  </tr>
                </thead>
                <tbody>
                  {chunk.map((item, idx) => {
                    const globalIdx = start + idx;
                    const unitIqd = item.unitPriceIqd || Math.round(item.unitPriceUsd * baseRate);
                    const totalIqd = item.totalIqd || Math.round(item.totalUsd * baseRate);
                    return (
                      <tr
                        key={globalIdx}
                        style={{
                          backgroundColor: globalIdx % 2 === 0 ? '#ffffff' : '#f2f2f2',
                          color: '#333333',
                        }}
                      >
                        <td
                          style={{
                            padding: '8px 4px',
                            textAlign: 'center',
                            verticalAlign: 'middle',
                            color: '#666666',
                            fontWeight: 600,
                          }}
                        >
                          {globalIdx + 1}
                        </td>
                        <td
                          dir="auto"
                          style={{
                            padding: '8px 8px',
                            textAlign: 'left',
                            verticalAlign: 'middle',
                            fontWeight: 600,
                            color: '#222222',
                            fontFamily: DOC_FONT,
                            lineHeight: '1.35',
                            wordBreak: 'break-word',
                            borderLeft: '1px solid #dedede',
                          }}
                        >
                          {item.productName}
                        </td>
                        <td
                          style={{
                            padding: '8px 5px',
                            textAlign: 'center',
                            verticalAlign: 'middle',
                            fontSize: '10px',
                            color: item.sourceOrderId ? '#222222' : '#777777',
                            fontWeight: item.sourceOrderId ? 600 : 500,
                            borderLeft: '1px solid #dedede',
                            wordBreak: 'break-word',
                          }}
                        >
                          {item.sourceOrderId || 'Manual'}
                        </td>
                        <td
                          style={{
                            padding: '8px 4px',
                            textAlign: 'center',
                            verticalAlign: 'middle',
                            fontWeight: 700,
                            borderLeft: '1px solid #dedede',
                          }}
                        >
                          {item.quantity}
                        </td>
                        <td
                          style={{
                            padding: '8px 6px',
                            textAlign: 'center',
                            verticalAlign: 'middle',
                            borderLeft: '1px solid #dedede',
                            lineHeight: '1.3',
                            wordBreak: 'break-word',
                          }}
                        >
                          <div style={{ fontWeight: 600, color: '#222222' }}>{fmtUsd(item.unitPriceUsd)}</div>
                          <div style={{ fontSize: '9.5px', color: '#666666' }}>{fmtIqd(unitIqd)}</div>
                        </td>
                        <td
                          style={{
                            padding: '8px 6px',
                            textAlign: 'center',
                            verticalAlign: 'middle',
                            borderLeft: '1px solid #dedede',
                            lineHeight: '1.3',
                            wordBreak: 'break-word',
                          }}
                        >
                          <div style={{ fontWeight: 700, color: '#222222' }}>{fmtUsd(item.totalUsd)}</div>
                          <div style={{ fontSize: '9.5px', color: '#555555' }}>{fmtIqd(totalIqd)}</div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>

              {/* Financial Breakdown Grid right below final chunk (matching InvoiceDocument #f2f2f2 grid) */}
              {isLastChunk && (
                <div
                  style={{
                    marginTop: '8px',
                    display: 'grid',
                    gridTemplateColumns: '1fr 1fr',
                    gap: '6px',
                  }}
                >
                  {[
                    { label: 'Subtotal:', usd: fmtUsd(invoiceSubtotalUsd), iqd: fmtIqd(invoiceSubtotalIqd), color: '#222222' },
                    { label: 'Discount:', usd: `-${fmtUsd(invoiceDiscountUsd)}`, iqd: `-${fmtIqd(invoiceDiscountIqd)}`, color: '#9a3412' },
                    { label: 'Net Payable:', usd: fmtUsd(invoiceNetUsd), iqd: fmtIqd(invoiceNetIqd), color: '#222222' },
                    { label: 'Total Paid:', usd: fmtUsd(totalPaidUsd), iqd: fmtIqd(totalPaidIqd), color: '#166534' },
                  ].map((row) => (
                    <div
                      key={row.label}
                      style={{
                        backgroundColor: '#f2f2f2',
                        padding: '6px 11px',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: '8px',
                      }}
                    >
                      <span style={{ fontSize: '11px', fontWeight: 600, color: '#444444' }}>{row.label}</span>
                      <div style={{ textAlign: 'right', lineHeight: 1.25 }}>
                        <div style={{ fontSize: '11.5px', fontWeight: 700, color: row.color }}>{row.usd}</div>
                        <div style={{ fontSize: '9.5px', color: '#666666' }}>{row.iqd}</div>
                      </div>
                    </div>
                  ))}
                  <div
                    style={{
                      gridColumn: '1 / -1',
                      backgroundColor: '#f2f2f2',
                      borderLeft: '3.5px solid #7a1c24',
                      padding: '7px 12px',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '8px',
                    }}
                  >
                    <span style={{ fontSize: '11.5px', fontWeight: 800, color: '#7a1c24' }}>Remaining Balance:</span>
                    <div style={{ textAlign: 'right', lineHeight: 1.25 }}>
                      <span style={{ fontSize: '12.5px', fontWeight: 800, color: '#7a1c24' }}>
                        {fmtUsd(remainingUsd)}
                      </span>
                      <span style={{ fontSize: '10px', fontWeight: 600, color: '#666666', marginLeft: '8px' }}>
                        ({fmtIqd(remainingIqd)})
                      </span>
                    </div>
                  </div>
                </div>
              )}
            </div>
          ),
        });
      }
    }

    // 4. Payment & Refund Trail + Admin Notes Card (chronological, with internal IQD & manual exchange rates)
    type ReportTrailItem =
      | { kind: 'payment'; sortTs: number; orderIdx: number; payNum: number; entry: (typeof payments)[number] }
      | { kind: 'refund'; sortTs: number; orderIdx: number; entry: (typeof refunds)[number] };

    const combinedReportTrail: ReportTrailItem[] = [
      ...payments.map((p, i) => ({
        kind: 'payment' as const,
        sortTs: new Date(p.paidAt || invoice.invoiceDate || 0).getTime() || 0,
        orderIdx: i,
        payNum: i + 1,
        entry: p,
      })),
      ...refunds.map((r, i) => ({
        kind: 'refund' as const,
        sortTs: new Date(r.refundedAt || invoice.invoiceDate || 0).getTime() || 0,
        orderIdx: 10000 + i,
        entry: r,
      })),
    ].sort((a, b) => (a.sortTs !== b.sortTs ? a.sortTs - b.sortTs : a.orderIdx - b.orderIdx));

    const PAYMENT_CHUNK_SIZE = 6;
    if (combinedReportTrail.length === 0) {
      list.push({
        id: 'payment-trail-empty',
        estimatedHeight: 96,
        render: () => (
          <div
            dir="ltr"
            style={{
              marginTop: '14px',
              backgroundColor: '#ffffff',
              border: '1px solid #dedede',
              borderLeft: '3.5px solid #7a1c24',
              padding: '13px 16px',
              fontFamily: INTER_FONT,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <div
                  style={{
                    width: '28px',
                    height: '28px',
                    borderRadius: '50%',
                    backgroundColor: '#7a1c24',
                    color: '#ffffff',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontSize: '12px',
                    fontWeight: 700,
                    flexShrink: 0,
                  }}
                >
                  0
                </div>
                <div>
                  <div style={{ fontSize: '12.5px', fontWeight: 700, color: '#222222' }}>
                    Payment trail · 0 entries
                  </div>
                  <div style={{ fontSize: '11px', color: '#777777', marginTop: '2px' }}>
                    {totalPaidUsd > 0
                      ? `Legacy advance payment recorded: ${fmtUsd(totalPaidUsd)} (${fmtIqd(totalPaidIqd)})`
                      : 'No payments recorded yet for this invoice.'}
                  </div>
                </div>
              </div>
              <div style={{ width: '140px', flexShrink: 0 }}>
                <div style={{ width: '100%', height: '5px', borderRadius: '999px', backgroundColor: '#e6e6e6', overflow: 'hidden' }}>
                  <div style={{ width: `${collectedPercent}%`, height: '100%', borderRadius: '999px', backgroundColor: '#7a1c24' }} />
                </div>
                <div style={{ fontSize: '10.5px', color: '#666666', textAlign: 'right', marginTop: '4px', fontWeight: 500 }}>
                  {collectedPercent}% collected
                </div>
              </div>
            </div>
          </div>
        ),
      });
    } else {
      for (let pStart = 0; pStart < combinedReportTrail.length; pStart += PAYMENT_CHUNK_SIZE) {
        const chunk = combinedReportTrail.slice(pStart, pStart + PAYMENT_CHUNK_SIZE);
        const entriesHeight = chunk.reduce((sum, item) => {
          const noteText = (item.entry.adminNote || '').trim();
          const baseH = item.kind === 'refund' ? 68 : 54;
          return sum + baseH + (noteText ? 22 * estimateTextLines(noteText, 74) : 0);
        }, 0);
        list.push({
          id: `payment-trail-${pStart}`,
          estimatedHeight: (pStart === 0 ? (refunds.length > 0 ? 124 : 74) : 36) + entriesHeight,
          render: () => (
            <div
              dir="ltr"
              style={{
                marginTop: '14px',
                backgroundColor: '#ffffff',
                border: '1px solid #dedede',
                borderLeft: '3.5px solid #7a1c24',
                padding: '13px 16px',
                fontFamily: INTER_FONT,
              }}
            >
              {pStart === 0 ? (
                <>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                      <div
                        style={{
                          width: '28px',
                          height: '28px',
                          borderRadius: '50%',
                          backgroundColor: '#7a1c24',
                          color: '#ffffff',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          fontSize: '12px',
                          fontWeight: 700,
                          flexShrink: 0,
                        }}
                      >
                        {combinedReportTrail.length}
                      </div>
                      <div>
                        <div style={{ fontSize: '12.5px', fontWeight: 700, color: '#222222' }}>
                          Payment &amp; Refund Trail (Admin) · {combinedReportTrail.length}{' '}
                          {combinedReportTrail.length === 1 ? 'entry' : 'entries'}
                        </div>
                        <div style={{ fontSize: '11px', color: '#777777', marginTop: '2px' }}>
                          {remainingUsd > 0 ? `${fmtUsd(remainingUsd)} still open` : 'Paid in full — $0.00 open'}
                        </div>
                      </div>
                    </div>
                    <div style={{ width: '140px', flexShrink: 0 }}>
                      <div style={{ width: '100%', height: '5px', borderRadius: '999px', backgroundColor: '#e6e6e6', overflow: 'hidden' }}>
                        <div style={{ width: `${collectedPercent}%`, height: '100%', borderRadius: '999px', backgroundColor: '#7a1c24' }} />
                      </div>
                      <div style={{ fontSize: '10.5px', color: '#666666', textAlign: 'right', marginTop: '4px', fontWeight: 500 }}>
                        {collectedPercent}% collected
                      </div>
                    </div>
                  </div>

                  {refunds.length > 0 && (
                    <div
                      style={{
                        marginTop: '10px',
                        display: 'grid',
                        gridTemplateColumns: 'repeat(4, 1fr)',
                        gap: '8px',
                        backgroundColor: '#fafafa',
                        border: '1px solid #ececec',
                        padding: '7px 10px',
                        borderRadius: '4px',
                      }}
                    >
                      <div>
                        <div style={{ fontSize: '9px', fontWeight: 700, color: '#777777', textTransform: 'uppercase' }}>
                          Payments Received
                        </div>
                        <div style={{ fontSize: '11.5px', fontWeight: 700, color: '#166534' }}>{fmtUsd(totalPaidUsd)}</div>
                        <div style={{ fontSize: '9px', color: '#666666' }}>{fmtIqd(totalPaidIqd)}</div>
                      </div>
                      <div style={{ borderLeft: '1px solid #e5e5e5', paddingLeft: '8px' }}>
                        <div style={{ fontSize: '9px', fontWeight: 700, color: '#777777', textTransform: 'uppercase' }}>
                          Customer Refunds
                        </div>
                        <div style={{ fontSize: '11.5px', fontWeight: 700, color: '#b91c1c' }}>−{fmtUsd(totalRefundedUsd)}</div>
                        <div style={{ fontSize: '9px', color: '#b91c1c' }}>−{fmtIqd(totalRefundedIqd)}</div>
                      </div>
                      <div style={{ borderLeft: '1px solid #e5e5e5', paddingLeft: '8px' }}>
                        <div style={{ fontSize: '9px', fontWeight: 700, color: '#777777', textTransform: 'uppercase' }}>
                          Net Retained
                        </div>
                        <div style={{ fontSize: '11.5px', fontWeight: 700, color: '#222222' }}>{fmtUsd(netPaymentsRetainedUsd)}</div>
                        <div style={{ fontSize: '9px', color: '#666666' }}>{fmtIqd(netPaymentsRetainedIqd)}</div>
                      </div>
                      <div style={{ borderLeft: '1px solid #e5e5e5', paddingLeft: '8px' }}>
                        <div style={{ fontSize: '9px', fontWeight: 700, color: '#777777', textTransform: 'uppercase' }}>
                          Remaining Due
                        </div>
                        <div style={{ fontSize: '11.5px', fontWeight: 700, color: remainingUsd > 0 ? '#7a1c24' : '#166534' }}>
                          {fmtUsd(remainingUsd)}
                        </div>
                        <div style={{ fontSize: '9px', color: '#666666' }}>{fmtIqd(remainingIqd)}</div>
                      </div>
                    </div>
                  )}
                </>
              ) : (
                <div style={{ fontSize: '11.5px', fontWeight: 700, color: '#222222', marginBottom: '6px' }}>
                  Payment &amp; Refund Trail (Continued)
                </div>
              )}

              <div style={{ marginTop: '10px', display: 'flex', flexDirection: 'column', gap: '9px' }}>
                {chunk.map((item, idx) => {
                  const globalIdx = pStart + idx;
                  if (item.kind === 'refund') {
                    const r = item.entry;
                    return (
                      <div
                        key={r.id || r.refundRef || globalIdx}
                        style={{
                          paddingTop: idx > 0 ? '8px' : 0,
                          borderTop: idx > 0 ? '1px solid #f0f0f0' : 'none',
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
                            <div
                              style={{
                                width: '22px',
                                height: '22px',
                                borderRadius: '50%',
                                border: '1px solid #fca5a5',
                                backgroundColor: '#fef2f2',
                                color: '#b91c1c',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                fontSize: '10.5px',
                                fontWeight: 700,
                                flexShrink: 0,
                              }}
                            >
                              {globalIdx + 1}
                            </div>
                            <div style={{ minWidth: 0 }}>
                              <div style={{ fontSize: '11.5px', fontWeight: 700, color: '#222222' }}>
                                {fmtDateTime(r.refundedAt)}
                              </div>
                              <div style={{ fontSize: '11px', color: '#444444', marginTop: '1px' }}>
                                <strong style={{ color: '#b91c1c' }}>−{fmtUsd(r.amountUsd)}</strong> ·{' '}
                                <span style={{ color: '#b91c1c' }}>−{fmtIqd(r.amountIqd)}</span> ·{' '}
                                <span style={{ color: '#777777' }}>
                                  1$ = {(r.exchangeRate || baseRate).toLocaleString('en-US')}
                                </span>
                              </div>
                              <div dir="auto" style={{ fontSize: '10.5px', color: '#555555', marginTop: '2px' }}>
                                <strong>Reason:</strong> {r.reason}
                              </div>
                            </div>
                          </div>

                          <div style={{ textAlign: 'right', flexShrink: 0 }}>
                            <span
                              style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                padding: '3px 8px',
                                fontSize: '10px',
                                fontWeight: 700,
                                letterSpacing: '0.4px',
                                textTransform: 'uppercase',
                                border: '1px solid #fca5a5',
                                backgroundColor: '#fef2f2',
                                color: '#b91c1c',
                                borderRadius: '3px',
                              }}
                            >
                              REFUND
                            </span>
                            <div style={{ fontSize: '10px', color: '#888888', marginTop: '3px' }}>{r.refundRef}</div>
                          </div>
                        </div>

                        {(r.adminNote || '').trim() && (
                          <div
                            dir="auto"
                            style={{
                              marginTop: '5px',
                              marginLeft: '32px',
                              backgroundColor: '#fef2f2',
                              border: '1px solid #fecaca',
                              padding: '5px 8px',
                              fontSize: '10.5px',
                              color: '#7f1d1d',
                              fontFamily: DOC_FONT,
                              whiteSpace: 'pre-wrap',
                              lineHeight: 1.4,
                            }}
                          >
                            <strong>Internal Refund Note:</strong> {r.adminNote}
                          </div>
                        )}
                      </div>
                    );
                  }

                  const p = item.entry;
                  const isFull = p.paymentType === 'full' || (isPaid && item.payNum === payments.length);
                  return (
                    <div
                      key={p.id || globalIdx}
                      style={{
                        paddingTop: idx > 0 ? '8px' : 0,
                        borderTop: idx > 0 ? '1px solid #f0f0f0' : 'none',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                          <div
                            style={{
                              width: '22px',
                              height: '22px',
                              borderRadius: '50%',
                              border: '1px solid #d4d4d4',
                              backgroundColor: '#ffffff',
                              color: '#555555',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              fontSize: '10.5px',
                              fontWeight: 600,
                              flexShrink: 0,
                            }}
                          >
                            {globalIdx + 1}
                          </div>
                          <div>
                            <div style={{ fontSize: '11.5px', fontWeight: 700, color: '#222222' }}>
                              {fmtDateTime(p.paidAt)}
                            </div>
                            <div style={{ fontSize: '11px', color: '#444444', marginTop: '1px' }}>
                              <strong style={{ color: '#166534' }}>{fmtUsd(p.amountUsd)}</strong> ·{' '}
                              {fmtIqd(p.amountIqd)} ·{' '}
                              <span style={{ color: '#777777' }}>
                                1$ = {(p.exchangeRate || baseRate).toLocaleString('en-US')}
                              </span>
                            </div>
                          </div>
                        </div>

                        <div style={{ textAlign: 'right', flexShrink: 0 }}>
                          <span
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              padding: '3px 8px',
                              fontSize: '10px',
                              fontWeight: 700,
                              letterSpacing: '0.4px',
                              textTransform: 'uppercase',
                              border: isFull ? '1px solid #86efac' : '1px solid #d4b072',
                              backgroundColor: isFull ? '#f0fdf4' : '#fdf9f0',
                              color: isFull ? '#166534' : '#9a6b24',
                              borderRadius: '3px',
                            }}
                          >
                            {isFull ? 'FULL' : 'PARTIAL'}
                          </span>
                          <div style={{ fontSize: '10px', color: '#888888', marginTop: '3px' }}>
                            PAY-{invoiceYear}-{invoice.invoiceId}
                            {payments.length > 1 ? `-${item.payNum}` : ''}
                          </div>
                        </div>
                      </div>

                      {(p.adminNote || '').trim() && (
                        <div
                          dir="auto"
                          style={{
                            marginTop: '5px',
                            marginLeft: '32px',
                            backgroundColor: '#fdf9f0',
                            border: '1px solid #ead5a8',
                            padding: '5px 8px',
                            fontSize: '10.5px',
                            color: '#6b420d',
                            fontFamily: DOC_FONT,
                            whiteSpace: 'pre-wrap',
                            lineHeight: 1.4,
                          }}
                        >
                          <strong>Admin Note:</strong> {p.adminNote}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          ),
        });
      }
    }

    // 5A. Manual Invoice Products Cost vs. Sell Breakdown
    const COST_CHUNK_SIZE = 5;
    if (manualPricingLines.length > 0) {
      const manCostUsd = round2(manualPricingLines.reduce((s, l) => s + l.totalCostUsd, 0));
      const manCostIqd = Math.round(manualPricingLines.reduce((s, l) => s + l.totalCostIqd, 0));
      const manSellUsd = round2(manualPricingLines.reduce((s, l) => s + l.totalSellUsd, 0));
      const manSellIqd = Math.round(manualPricingLines.reduce((s, l) => s + l.totalSellIqd, 0));
      const manProfitUsd = round2(manSellUsd - manCostUsd);
      const manProfitIqd = Math.round(manSellIqd - manCostIqd);

      for (let start = 0; start < manualPricingLines.length; start += COST_CHUNK_SIZE) {
        const chunk = manualPricingLines.slice(start, start + COST_CHUNK_SIZE);
        const isLast = start + COST_CHUNK_SIZE >= manualPricingLines.length;
        list.push({
          id: `manual-cost-${start}`,
          estimatedHeight: 64 + chunk.length * 48 + (isLast ? 62 : 0),
          render: () => (
            <div dir="ltr" style={{ marginTop: '14px', fontFamily: INTER_FONT }}>
              <div style={sectionHeadingStyle}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
                  <span
                    style={{
                      backgroundColor: '#7a1c24',
                      color: '#ffffff',
                      padding: '2px 8px',
                      fontSize: '10.5px',
                      fontWeight: 700,
                    }}
                  >
                    Manual Invoice Products ({manualPricingLines.length})
                  </span>
                  {start > 0 && <span style={{ fontSize: '10.5px', color: '#666666' }}>Continued</span>}
                </span>
              </div>

              {renderCostBreakdownTable(chunk, start)}

              {isLast && (
                <div
                  style={{
                    marginTop: '7px',
                    display: 'grid',
                    gridTemplateColumns: 'repeat(3, 1fr)',
                    gap: '6px',
                  }}
                >
                  <div style={{ backgroundColor: '#f2f2f2', padding: '6px 10px' }}>
                    <div style={{ fontSize: '9px', fontWeight: 700, color: '#666666', textTransform: 'uppercase' }}>
                      Manual Total Cost
                    </div>
                    <div style={{ fontSize: '11.5px', fontWeight: 800, color: '#7a1c24', marginTop: '2px' }}>
                      {fmtUsd(manCostUsd)}
                    </div>
                    <div style={{ fontSize: '9.5px', color: '#555555' }}>{fmtIqd(manCostIqd)}</div>
                  </div>
                  <div style={{ backgroundColor: '#f2f2f2', padding: '6px 10px' }}>
                    <div style={{ fontSize: '9px', fontWeight: 700, color: '#666666', textTransform: 'uppercase' }}>
                      Manual Total Sell
                    </div>
                    <div style={{ fontSize: '11.5px', fontWeight: 800, color: '#222222', marginTop: '2px' }}>
                      {fmtUsd(manSellUsd)}
                    </div>
                    <div style={{ fontSize: '9.5px', color: '#555555' }}>{fmtIqd(manSellIqd)}</div>
                  </div>
                  <div style={{ backgroundColor: '#f2f2f2', borderLeft: '3px solid #166534', padding: '6px 10px' }}>
                    <div style={{ fontSize: '9px', fontWeight: 700, color: '#166534', textTransform: 'uppercase' }}>
                      Manual Net Profit
                    </div>
                    <div
                      style={{
                        fontSize: '11.5px',
                        fontWeight: 800,
                        color: manProfitUsd >= 0 ? '#166534' : '#b91c1c',
                        marginTop: '2px',
                      }}
                    >
                      {fmtUsd(manProfitUsd)}
                    </div>
                    <div style={{ fontSize: '9.5px', color: '#555555' }}>{fmtIqd(manProfitIqd)}</div>
                  </div>
                </div>
              )}
            </div>
          ),
        });
      }
    }

    // 5B. Linked Orders — Full Cost vs. Sell, Additional Expenses, Profit, Notes & Status Timeline
    for (const ord of linkedOrders) {
      const lines = normalizeOrderLines(ord, baseRate);
      const ordBaseCostUsd = round6(lines.reduce((s, l) => s + l.totalCostUsd, 0));
      const ordBaseCostIqd = Math.round(lines.reduce((s, l) => s + l.totalCostIqd, 0));
      const ordExpenses: OrderAdditionalExpense[] = Array.isArray(ord.additionalExpenses)
        ? ord.additionalExpenses
        : [];
      const ordExpUsd = round6(ordExpenses.reduce((s, e) => s + (Number(e.amountUsd) || 0), 0));
      const ordExpIqd = Math.round(ordExpenses.reduce((s, e) => s + (Number(e.amountIqd) || 0), 0));
      const ordCostUsd = round6(ordBaseCostUsd + ordExpUsd);
      const ordCostIqd = Math.round(ordBaseCostIqd + ordExpIqd);
      const ordSellUsd = round2(lines.reduce((s, l) => s + l.totalSellUsd, 0));
      const ordSellIqd = Math.round(lines.reduce((s, l) => s + l.totalSellIqd, 0));
      const ordProfitUsd = round6(ordSellUsd - ordCostUsd);
      const ordProfitIqd = Math.round(ordSellIqd - ordCostIqd);

      for (let start = 0; start < lines.length; start += COST_CHUNK_SIZE) {
        const chunk = lines.slice(start, start + COST_CHUNK_SIZE);
        const isLast = start + COST_CHUNK_SIZE >= lines.length;
        const expSectionHeight = isLast && ordExpenses.length > 0 ? 46 + ordExpenses.length * 24 : 0;

        list.push({
          id: `order-${ord.orderId}-${start}`,
          estimatedHeight: 82 + chunk.length * 48 + (isLast ? 68 + expSectionHeight : 0),
          render: () => (
            <div dir="ltr" style={{ marginTop: '14px', fontFamily: INTER_FONT }}>
              {/* Order Header Bar */}
              <div
                style={{
                  backgroundColor: '#f2f2f2',
                  borderLeft: '3.5px solid #7a1c24',
                  padding: '7px 10px',
                  marginBottom: '6px',
                  display: 'flex',
                  flexWrap: 'wrap',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '6px',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                  <span
                    style={{
                      backgroundColor: '#7a1c24',
                      color: '#ffffff',
                      padding: '2px 7px',
                      fontSize: '10.5px',
                      fontWeight: 700,
                    }}
                  >
                    {ord.orderId}
                  </span>
                  <span
                    style={{
                      padding: '2px 7px',
                      fontSize: '10px',
                      fontWeight: 700,
                      border: '1px solid #d4b072',
                      backgroundColor: '#fdf9f0',
                      color: '#9a6b24',
                    }}
                  >
                    {ord.status}
                  </span>
                  {ord.shippingMethod && (
                    <span style={{ fontSize: '10px', color: '#444444', fontWeight: 600 }}>
                      {ord.shippingMethod}
                    </span>
                  )}
                  {(ord.originCountry || ord.destinationCountry) && (
                    <span style={{ fontSize: '10px', color: '#222222', fontWeight: 600 }}>
                      {ord.originCountry || '—'} → {ord.destinationCountry || '—'}
                    </span>
                  )}
                </div>
                <div style={{ fontSize: '9.5px', color: '#555555', display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                  {ord.trackingNumber && <span>Tracking: <strong>{ord.trackingNumber}</strong></span>}
                  {ord.estimatedDelivery && <span>ETA: <strong>{ord.estimatedDelivery}</strong></span>}
                  {ord.approximateDeliveryDate && <span>Close: <strong>{ord.approximateDeliveryDate}</strong></span>}
                  <span>Created: {fmtDateDDMMYYYY(ord.createdAt)}</span>
                </div>
              </div>

              {renderCostBreakdownTable(chunk, start)}

              {/* Internal Additional Expenses Breakdown (Admin Report & PDF Only — Never on Customer Invoice) */}
              {isLast && ordExpenses.length > 0 && (
                <div
                  style={{
                    marginTop: '7px',
                    border: '1px solid #fed7aa',
                    backgroundColor: '#fffbeb',
                    padding: '6px 8px',
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      fontSize: '9.5px',
                      fontWeight: 700,
                      color: '#9a3412',
                      textTransform: 'uppercase',
                      marginBottom: '4px',
                    }}
                  >
                    <span>Additional Expenses ({ordExpenses.length}) — Internal Only</span>
                    <span>
                      Total: {fmtUsd(ordExpUsd)} / {fmtIqd(ordExpIqd)}
                    </span>
                  </div>
                  <table
                    style={{
                      width: '100%',
                      borderCollapse: 'collapse',
                      fontSize: '9.5px',
                      backgroundColor: '#ffffff',
                    }}
                  >
                    <thead>
                      <tr style={{ backgroundColor: '#fef3c7', color: '#78350f', textAlign: 'left' }}>
                        <th style={{ padding: '3px 6px', border: '1px solid #fde68a', width: '32px' }}>#</th>
                        <th style={{ padding: '3px 6px', border: '1px solid #fde68a' }}>Expense ($)</th>
                        <th style={{ padding: '3px 6px', border: '1px solid #fde68a' }}>Expense (IQD)</th>
                        <th style={{ padding: '3px 6px', border: '1px solid #fde68a' }}>Applied Rate</th>
                        <th style={{ padding: '3px 6px', border: '1px solid #fde68a' }}>Note</th>
                      </tr>
                    </thead>
                    <tbody>
                      {ordExpenses.map((exp, eIdx) => (
                        <tr key={exp.id || eIdx}>
                          <td style={{ padding: '3px 6px', border: '1px solid #fde68a', fontWeight: 700, color: '#9a3412' }}>
                            #{eIdx + 1}
                          </td>
                          <td style={{ padding: '3px 6px', border: '1px solid #fde68a', fontWeight: 700, color: '#7a1c24' }}>
                            {fmtUsdPrecise(exp.amountUsd)}
                          </td>
                          <td style={{ padding: '3px 6px', border: '1px solid #fde68a', fontWeight: 700, color: '#222222' }}>
                            {fmtIqd(exp.amountIqd)}
                          </td>
                          <td style={{ padding: '3px 6px', border: '1px solid #fde68a', color: '#555555' }}>
                            1 USD = {Number(exp.exchangeRate || baseRate).toLocaleString('en-US')} IQD
                          </td>
                          <td
                            dir="auto"
                            style={{
                              padding: '3px 6px',
                              border: '1px solid #fde68a',
                              color: '#333333',
                              fontFamily: DOC_FONT,
                            }}
                          >
                            {exp.note || '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {isLast && (
                <div
                  style={{
                    marginTop: '7px',
                    display: 'grid',
                    gridTemplateColumns: ordExpenses.length > 0 ? 'repeat(4, 1fr)' : 'repeat(3, 1fr)',
                    gap: '6px',
                  }}
                >
                  <div style={{ backgroundColor: '#f2f2f2', padding: '6px 10px' }}>
                    <div style={{ fontSize: '9px', fontWeight: 700, color: '#666666', textTransform: 'uppercase' }}>
                      {ordExpenses.length > 0 ? 'Order Actual Cost' : 'Order Total Cost'}
                    </div>
                    <div style={{ fontSize: '11.5px', fontWeight: 800, color: '#7a1c24', marginTop: '2px' }}>
                      {fmtUsd(ordCostUsd)}
                    </div>
                    <div style={{ fontSize: '9.5px', color: '#555555' }}>{fmtIqd(ordCostIqd)}</div>
                  </div>
                  {ordExpenses.length > 0 && (
                    <div style={{ backgroundColor: '#fff7ed', borderLeft: '3px solid #c2410c', padding: '6px 10px' }}>
                      <div style={{ fontSize: '9px', fontWeight: 700, color: '#9a3412', textTransform: 'uppercase' }}>
                        Additional Expenses
                      </div>
                      <div style={{ fontSize: '11.5px', fontWeight: 800, color: '#c2410c', marginTop: '2px' }}>
                        {fmtUsd(ordExpUsd)}
                      </div>
                      <div style={{ fontSize: '9.5px', color: '#7c2d12' }}>{fmtIqd(ordExpIqd)}</div>
                    </div>
                  )}
                  <div style={{ backgroundColor: '#f2f2f2', padding: '6px 10px' }}>
                    <div style={{ fontSize: '9px', fontWeight: 700, color: '#666666', textTransform: 'uppercase' }}>
                      Order Total Sell
                    </div>
                    <div style={{ fontSize: '11.5px', fontWeight: 800, color: '#222222', marginTop: '2px' }}>
                      {fmtUsd(ordSellUsd)}
                    </div>
                    <div style={{ fontSize: '9.5px', color: '#555555' }}>{fmtIqd(ordSellIqd)}</div>
                  </div>
                  <div
                    style={{
                      backgroundColor: '#f2f2f2',
                      borderLeft: `3px solid ${ordProfitUsd >= 0 ? '#166534' : '#b91c1c'}`,
                      padding: '6px 10px',
                    }}
                  >
                    <div
                      style={{
                        fontSize: '9px',
                        fontWeight: 700,
                        color: ordProfitUsd >= 0 ? '#166534' : '#b91c1c',
                        textTransform: 'uppercase',
                      }}
                    >
                      Order Net Profit
                    </div>
                    <div
                      style={{
                        fontSize: '11.5px',
                        fontWeight: 800,
                        color: ordProfitUsd >= 0 ? '#166534' : '#b91c1c',
                        marginTop: '2px',
                      }}
                    >
                      {fmtUsd(ordProfitUsd)}
                    </div>
                    <div style={{ fontSize: '9.5px', color: ordProfitIqd < 0 ? '#b91c1c' : '#555555' }}>
                      {fmtIqd(ordProfitIqd)}
                    </div>
                  </div>
                </div>
              )}
            </div>
          ),
        });
      }

      // Order Notes + Status History block (compact)
      const custNote = (ord.customerNote || '').trim();
      const intNote = (ord.internalNote || ord.notes || '').trim();
      const statusHist = Array.isArray(ord.statusHistory) ? ord.statusHistory : [];
      if (custNote || intNote || statusHist.length > 0) {
        const noteLines = Math.max(
          custNote ? estimateTextLines(custNote, 40) : 0,
          intNote ? estimateTextLines(intNote, 40) : 0
        );
        const notesH = custNote || intNote ? 36 + noteLines * 15 : 0;
        const histH = statusHist.length > 0 ? 32 + statusHist.length * 19 : 0;

        list.push({
          id: `order-meta-${ord.orderId}`,
          estimatedHeight: 14 + notesH + histH,
          render: () => (
            <div dir="ltr" style={{ marginTop: '8px', fontFamily: INTER_FONT, display: 'flex', flexDirection: 'column', gap: '6px' }}>
              {(custNote || intNote) && (
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px' }}>
                  <div style={{ backgroundColor: '#f7f7f7', border: '1px solid #e5e5e5', padding: '7px 10px' }}>
                    <div style={{ fontSize: '9.5px', fontWeight: 700, color: '#444444', textTransform: 'uppercase', marginBottom: '3px' }}>
                      {ord.orderId} · Customer Note
                    </div>
                    <div dir="auto" style={{ fontSize: '10.5px', color: '#333333', fontFamily: DOC_FONT, whiteSpace: 'pre-wrap', lineHeight: 1.45 }}>
                      {custNote || 'No customer note'}
                    </div>
                  </div>
                  <div style={{ backgroundColor: '#fdf9f0', border: '1px solid #ead5a8', padding: '7px 10px' }}>
                    <div style={{ fontSize: '9.5px', fontWeight: 700, color: '#7a4b0b', textTransform: 'uppercase', marginBottom: '3px' }}>
                      {ord.orderId} · Internal Admin Note
                    </div>
                    <div dir="auto" style={{ fontSize: '10.5px', color: '#5c3807', fontFamily: DOC_FONT, whiteSpace: 'pre-wrap', lineHeight: 1.45 }}>
                      {intNote || 'No internal note'}
                    </div>
                  </div>
                </div>
              )}

              {statusHist.length > 0 && (
                <div style={{ backgroundColor: '#f7f7f7', border: '1px solid #e5e5e5', padding: '7px 10px' }}>
                  <div style={{ fontSize: '9.5px', fontWeight: 700, color: '#444444', textTransform: 'uppercase', marginBottom: '4px' }}>
                    {ord.orderId} · Status Timeline ({statusHist.length})
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '3px' }}>
                    {statusHist.map((st, sIdx) => (
                      <div
                        key={sIdx}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: '8px',
                          fontSize: '10px',
                          borderTop: sIdx > 0 ? '1px solid #eaeaea' : 'none',
                          paddingTop: sIdx > 0 ? '3px' : 0,
                        }}
                      >
                        <div>
                          <strong style={{ color: '#7a1c24' }}>{st.status}</strong>
                          {st.note && <span style={{ color: '#555555' }}> — {st.note}</span>}
                        </div>
                        <span style={{ color: '#777777', whiteSpace: 'nowrap' }}>{fmtDateTime(st.date)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ),
        });
      }
    }

    // 6. Consolidated Invoice & Admin Payment Notes (same #f7f7f7 invoice notes box style)
    const trimmedInvNotes = (invoice.notes || '').trim();
    if (trimmedInvNotes || adminPaymentNotes.length > 0) {
      const invNoteLines = trimmedInvNotes ? estimateTextLines(trimmedInvNotes, 42) : 1;
      const payNoteLines = adminPaymentNotes.reduce(
        (sum, p) => sum + 1 + estimateTextLines(p.adminNote || '', 40),
        0
      );
      const boxLines = Math.max(invNoteLines, payNoteLines, 1);

      list.push({
        id: 'notes-summary',
        estimatedHeight: 58 + boxLines * 17,
        render: () => {
          const invNotesIsRtl = hasRtlChars(trimmedInvNotes);
          return (
            <div dir="ltr" style={{ marginTop: '14px', fontFamily: INTER_FONT }}>
              <div style={sectionHeadingStyle}>
                <span>Invoice &amp; Admin Payment Notes</span>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                <div
                  style={{
                    backgroundColor: '#f7f7f7',
                    border: '1px solid #e5e5e5',
                    padding: '10px 12px',
                  }}
                >
                  <div style={{ fontSize: '10.5px', fontWeight: 700, color: '#333333', marginBottom: '5px' }}>
                    Invoice Notes (Shown on Invoice)
                  </div>
                  <div
                    dir={invNotesIsRtl ? 'rtl' : 'ltr'}
                    style={{
                      fontSize: '11px',
                      color: trimmedInvNotes ? '#444444' : '#888888',
                      fontFamily: DOC_FONT,
                      lineHeight: 1.55,
                      textAlign: invNotesIsRtl ? 'right' : 'left',
                      whiteSpace: 'pre-wrap',
                      wordBreak: 'break-word',
                    }}
                  >
                    {trimmedInvNotes || 'No invoice notes'}
                  </div>
                </div>

                <div
                  style={{
                    backgroundColor: '#fdf9f0',
                    border: '1px solid #ead5a8',
                    padding: '10px 12px',
                  }}
                >
                  <div style={{ fontSize: '10.5px', fontWeight: 700, color: '#7a4b0b', marginBottom: '5px' }}>
                    Admin Payment Notes (Internal Only)
                  </div>
                  {adminPaymentNotes.length === 0 ? (
                    <div style={{ fontSize: '11px', color: '#9a7b4f' }}>No admin payment notes recorded</div>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                      {adminPaymentNotes.map((p, idx) => (
                        <div
                          key={p.id || idx}
                          style={{
                            backgroundColor: '#ffffff',
                            border: '1px solid #ead5a8',
                            padding: '5px 8px',
                          }}
                        >
                          <div style={{ fontSize: '9.5px', fontWeight: 700, color: '#7a4b0b', display: 'flex', justifyContent: 'space-between', gap: '6px' }}>
                            <span>
                              {p.paymentType === 'full' ? 'Full Payment' : `Payment #${idx + 1}`} — {fmtUsd(p.amountUsd)}
                            </span>
                            <span>{fmtDateDDMMYYYY(p.paidAt)}</span>
                          </div>
                          <div dir="auto" style={{ fontSize: '10.5px', color: '#4a2c04', fontFamily: DOC_FONT, marginTop: '2px', whiteSpace: 'pre-wrap' }}>
                            {p.adminNote}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          );
        },
      });
    }

    return list;
  }, [
    invoice,
    baseRate,
    invoiceNetUsd,
    invoiceNetIqd,
    invoiceSubtotalUsd,
    invoiceSubtotalIqd,
    invoiceDiscountUsd,
    invoiceDiscountIqd,
    orderFinancials,
    additionalExpenseTotals,
    actualTotalCostUsd,
    actualTotalCostIqd,
    totalPaidUsd,
    totalPaidIqd,
    totalRefundedUsd,
    totalRefundedIqd,
    netPaymentsRetainedUsd,
    netPaymentsRetainedIqd,
    remainingUsd,
    remainingIqd,
    isPaid,
    collectedPercent,
    hasCostBasis,
    netProfitUsd,
    netProfitIqd,
    profitMarginPct,
    payments,
    adminPaymentNotes,
    linkedOrders,
    manualPricingLines,
    resolvedCustomerId,
    resolvedEmail,
    invoiceYear,
  ]);

  const pages = useMemo(() => paginateReportBlocks(blocks), [blocks]);

  return (
    <div className="space-y-5">
      {/* Top Action Toolbar (Admin Controls — Hidden When Printing) */}
      {exportError && (
        <div
          role="alert"
          className="p-3 bg-red-50 border border-red-200 text-red-800 text-xs font-semibold rounded-lg flex items-center justify-between gap-2 print:hidden"
        >
          <span>{exportError}</span>
          <button type="button" onClick={() => setExportError(null)} className="underline text-red-700 font-bold">
            Dismiss
          </button>
        </div>
      )}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white p-4 rounded-xl border border-slate-200 shadow-sm print:hidden">
        <div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <h2 className="text-lg font-bold text-slate-800 flex items-center gap-2">
              <FileBarChart2 className="w-5 h-5 text-[#711612]" />
              <span>Full Invoice &amp; Order Report</span>
            </h2>
            <span className="px-2.5 py-0.5 rounded-lg bg-amber-50 text-[#711612] border border-[#D4AF37]/50 text-xs font-mono font-extrabold">
              #{invoice.invoiceId}
            </span>
            <span
              className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${
                isPaid
                  ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
                  : totalPaidUsd > 0
                    ? 'bg-amber-100 text-amber-800 border-amber-200'
                    : 'bg-slate-100 text-slate-700 border-slate-200'
              }`}
            >
              {isPaid ? 'Paid in Full' : totalPaidUsd > 0 ? 'Partially Paid' : 'Unpaid'}
            </span>
            <span className="text-[11px] font-mono text-slate-400">
              A4 · {pages.length} {pages.length === 1 ? 'page' : 'pages'}
            </span>
          </div>
          <p className="text-xs text-slate-500 mt-1">
            Internal A4 report matching the invoice template — costs, selling prices, exchange rates, profit, payments, and notes.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <Link
            to={`/admin/customers?${invoice.customerId ? `customerId=${encodeURIComponent(invoice.customerId)}&` : ''}search=${encodeURIComponent(invoice.customerName)}&phone=${encodeURIComponent(invoice.customerPhone || '')}`}
            className="px-3 py-2 rounded-md bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-700 text-xs font-semibold flex items-center gap-1.5 transition"
          >
            <span>Customer Profile</span>
            <ExternalLink className="w-3.5 h-3.5" />
          </Link>
          <button
            type="button"
            onClick={() => onOpenPayments(invoice)}
            className="px-3 py-2 rounded-md bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-800 text-xs font-bold flex items-center gap-1.5 transition"
          >
            <Wallet className="w-4 h-4" />
            <span>Manage Payments</span>
          </button>
          <button
            type="button"
            onClick={handleDownloadPdf}
            disabled={exportingPdf}
            className="px-3.5 py-2 rounded-md bg-slate-800 hover:bg-slate-900 disabled:opacity-60 text-white text-xs font-bold flex items-center gap-1.5 shadow-sm transition"
          >
            {exportingPdf ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
            <span>{exportingPdf ? 'Exporting...' : 'Download PDF'}</span>
          </button>
          <button
            type="button"
            onClick={handlePrintReport}
            disabled={printingReport}
            className="px-3.5 py-2 rounded-md bg-[#711612] hover:bg-[#57100d] disabled:opacity-60 text-white text-xs font-bold flex items-center gap-1.5 shadow-sm transition"
          >
            {printingReport ? <Loader2 className="w-4 h-4 animate-spin" /> : <Printer className="w-4 h-4" />}
            <span>{printingReport ? 'Preparing...' : 'Print Report'}</span>
          </button>
          <button
            type="button"
            onClick={onBack}
            className="px-3 py-2 rounded-md bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 text-xs font-semibold flex items-center gap-1.5 transition"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back to Invoices</span>
          </button>
        </div>
      </div>

      {/* Super Admin Interactive Additional Expenses Panel (Dual-Currency + Independent Manual Rates; Print-Hidden) */}
      <AdditionalExpensesPanel
        linkedOrders={linkedOrders}
        defaultExchangeRate={baseRate}
        isSuperAdmin={isSuperAdmin}
        totalAdditionalExpensesUsd={additionalExpenseTotals.totalUsd}
        totalAdditionalExpensesIqd={additionalExpenseTotals.totalIqd}
        updatedNetProfitUsd={netProfitUsd}
        updatedNetProfitIqd={netProfitIqd}
        hasCostBasis={hasCostBasis}
        onOrderUpdated={handleOrderUpdated}
      />

      {/* Exact A4 Report Sheets (Same Design, Size A4 794x1123px, and Elements as InvoiceDocument) */}
      <div className="w-full overflow-x-auto pb-6">
        <div
          ref={reportDocRef}
          data-invoice-document="true"
          style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: '24px',
            minWidth: '794px',
          }}
        >
          {pages.map((page, pageIdx) => {
            const isFirstPage = pageIdx === 0;
            const isLastPage = pageIdx === pages.length - 1;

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
                  fontFamily: DOC_FONT,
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
                {/* FULL-PAGE WAVE BACKGROUND IMAGE (identical to InvoiceDocument — on every page) */}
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
                  {/* A. HEADER ON EVERY PAGE (exact match with InvoiceDocument) */}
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
                          fontFamily: INTER_FONT,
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

                    {isFirstPage ? (
                      <div
                        style={{
                          paddingTop: '14px',
                          fontSize: '13.5px',
                          fontWeight: 700,
                          color: '#222222',
                          fontFamily: INTER_FONT,
                          whiteSpace: 'nowrap',
                          letterSpacing: '0.2px',
                        }}
                      >
                        {phonesLine}
                      </div>
                    ) : (
                      <div
                        style={{
                          paddingTop: '14px',
                          fontSize: '12px',
                          fontWeight: 700,
                          color: '#555555',
                          fontFamily: INTER_FONT,
                          whiteSpace: 'nowrap',
                        }}
                      >
                        Report#{invoice.invoiceId} · Page {pageIdx + 1} / {pages.length}
                      </div>
                    )}
                  </div>

                  {/* B. CUSTOMER INFO & REPORT ID — ONLY ON PAGE 1 (exact match with InvoiceDocument) */}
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
                              fontFamily: INTER_FONT,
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
                              fontFamily: INTER_FONT,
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
                              fontFamily: INTER_FONT,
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
                              fontFamily: INTER_FONT,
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
                              fontFamily: INTER_FONT,
                            }}
                          >
                            {resolvedPhone}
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
                              fontFamily: INTER_FONT,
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
                            {resolvedAddress}
                          </div>
                        </div>
                      </div>

                      {/* Right: Report Badge & ID aligned with Address row */}
                      <div
                        style={{
                          paddingBottom: '5px',
                          textAlign: 'right',
                          fontFamily: INTER_FONT,
                          display: 'flex',
                          flexDirection: 'column',
                          alignItems: 'flex-end',
                          gap: '6px',
                        }}
                      >
                        <span
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            padding: '4px 10px',
                            fontSize: '10px',
                            fontWeight: 700,
                            letterSpacing: '0.5px',
                            textTransform: 'uppercase',
                            border: isPaid ? '1px solid #86efac' : '1px solid #d4b072',
                            backgroundColor: isPaid ? '#f0fdf4' : '#fdf9f0',
                            color: isPaid ? '#166534' : '#9a6b24',
                            borderRadius: '3px',
                          }}
                        >
                          {isPaid ? 'PAID IN FULL' : totalPaidUsd > 0 ? 'PARTIALLY PAID' : 'UNPAID'}
                        </span>
                        <div
                          style={{
                            fontSize: '11px',
                            fontWeight: 600,
                            color: '#666666',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          Internal Admin Report
                        </div>
                        <div
                          style={{
                            fontSize: '13.5px',
                            fontWeight: 700,
                            color: '#222222',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          Report#{invoice.invoiceId}
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Horizontal Divider (exact match with InvoiceDocument) */}
                  <div
                    style={{
                      marginTop: '14px',
                      height: '2px',
                      backgroundColor: '#222222',
                      width: '100%',
                    }}
                  />

                  {/* Body Content Wrapper: top-aligned on every page */}
                  <div
                    style={{
                      flex: 1,
                      display: 'flex',
                      flexDirection: 'column',
                      justifyContent: 'flex-start',
                    }}
                  >
                    {page.blocks.map((block) => (
                      <React.Fragment key={block.id}>{block.render()}</React.Fragment>
                    ))}
                  </div>
                </div>

                {/* FOOTER (Signature, Name, Address & Logo) — ONLY ON THE LAST PAGE; bottom wave stays on all pages */}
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
                    {/* Bottom-Left Signature Line + Name */}
                    <div
                      dir="ltr"
                      style={{
                        paddingLeft: '78px',
                        paddingBottom: '16px',
                      }}
                    >
                      <div style={{ width: '150px', textAlign: 'center' }}>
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
      </div>
    </div>
  );
};
