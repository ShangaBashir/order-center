import React, { useMemo } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowLeft,
  FileBarChart2,
  Printer,
  Wallet,
  Package,
  User,
  Phone,
  MapPin,
  Mail,
  ExternalLink,
  DollarSign,
  TrendingUp,
  Clock,
  Lock,
  FileText,
  Truck,
  CheckCircle2,
  Scale,
  StickyNote,
} from 'lucide-react';
import { AdminInvoice, AdminOrder, Customer, OrderProductItem } from '../types';
import { phoneKey } from '../utils/phoneKey';

interface InvoiceReportViewProps {
  invoice: AdminInvoice;
  orders: AdminOrder[];
  customers: Customer[];
  defaultExchangeRate: number;
  onBack: () => void;
  onOpenPayments: (invoice: AdminInvoice) => void;
}

const round2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;

const fmtUsd = (n: number) => `$${round2(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const fmtIqd = (n: number) => `${Math.round(Number(n) || 0).toLocaleString('en-US')} IQD`;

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

export const InvoiceReportView: React.FC<InvoiceReportViewProps> = ({
  invoice,
  orders,
  customers,
  defaultExchangeRate,
  onBack,
  onOpenPayments,
}) => {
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
        const match = orders.find((o) => o.orderId.toLowerCase() === item.sourceOrderId!.toLowerCase());
        if (match) {
          foundMap.set(match.orderId, match);
        }
      }
    }

    // Also fallback-match any legacy invoice rows without sourceOrderId against this customer's orders
    const cidKey = (invoice.customerId || matchedCustomer?.customerId || '').trim().toLowerCase();
    const pKey = phoneKey(invoice.customerPhone || matchedCustomer?.phone);
    const nKey = (invoice.customerName || '').trim().toLowerCase();

    const customerOrders = orders.filter((ord) => {
      const ordCid = (ord.customerId || '').trim().toLowerCase();
      if (cidKey && ordCid && ordCid === cidKey) return true;
      const ordP = phoneKey(ord.phone);
      if (pKey.length >= 7 && ordP === pKey) return true;
      if (nKey && (ord.customerName || '').trim().toLowerCase() === nKey) return true;
      return false;
    });

    for (const item of invoice.items || []) {
      if (item.sourceOrderId) continue;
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
  }, [invoice, orders, matchedCustomer]);

  // Aggregate financial totals across all linked orders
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

    for (const ord of linkedOrders) {
      const lines = normalizeOrderLines(ord, baseRate);
      for (const l of lines) {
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
      }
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
  }, [linkedOrders, baseRate]);

  const invoiceSubtotalUsd = round2(invoice.subtotalUsd || 0);
  const invoiceSubtotalIqd = invoice.subtotalIqd ? Math.round(invoice.subtotalIqd) : Math.round(invoiceSubtotalUsd * baseRate);
  const invoiceDiscountUsd = round2(invoice.discountUsd || 0);
  const invoiceDiscountIqd = invoice.discountIqd ? Math.round(invoice.discountIqd) : Math.round(invoiceDiscountUsd * baseRate);
  const invoiceNetUsd = Math.max(0, round2(invoiceSubtotalUsd - invoiceDiscountUsd));
  const invoiceNetIqd = Math.max(0, Math.round(invoiceSubtotalIqd - invoiceDiscountIqd));

  const payments = Array.isArray(invoice.payments) ? invoice.payments : [];
  const totalPaidUsd =
    payments.length > 0
      ? round2(payments.reduce((s, p) => s + (Number(p.amountUsd) || 0), 0))
      : round2(invoice.advancePaymentUsd || 0);
  const totalPaidIqd =
    payments.length > 0
      ? Math.round(payments.reduce((s, p) => s + (Number(p.amountIqd) || 0), 0))
      : Math.round(invoice.advancePaymentIqd || totalPaidUsd * baseRate);

  const remainingUsd = Math.max(0, round2(invoiceNetUsd - totalPaidUsd));
  const remainingIqd = Math.max(0, Math.round(invoiceNetIqd - totalPaidIqd));
  const isPaid = remainingUsd <= 0 && (invoiceNetUsd > 0 || totalPaidUsd > 0);

  // Profit calculated against invoice net revenue (or linked order sell if no cost exists)
  const netProfitUsd = round2(invoiceNetUsd - orderFinancials.totalCostUsd);
  const netProfitIqd = Math.round(invoiceNetIqd - orderFinancials.totalCostIqd);
  const profitMarginPct =
    invoiceNetUsd > 0 && linkedOrders.length > 0 ? Math.round((netProfitUsd / invoiceNetUsd) * 1000) / 10 : null;

  const adminPaymentNotes = payments.filter((p) => (p.adminNote || '').trim().length > 0);

  return (
    <div className="space-y-6">
      {/* Top Action Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 print:hidden">
        <div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <h2 className="text-xl font-bold text-slate-800 flex items-center gap-2">
              <FileBarChart2 className="w-5 h-5 text-[#711612]" />
              <span>Full Invoice &amp; Order Report</span>
            </h2>
            <span className="px-2.5 py-1 rounded-lg bg-amber-50 text-[#711612] border border-[#D4AF37]/50 text-xs font-mono font-extrabold">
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
          </div>
          <p className="text-xs text-slate-500 mt-1">
            Complete internal admin report — all products, cost vs. sell pricing, USD exchange rates, payments, and all notes.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={() => onOpenPayments(invoice)}
            className="px-3.5 py-2 rounded-md bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-800 text-xs font-bold flex items-center gap-1.5 transition"
          >
            <Wallet className="w-4 h-4" />
            <span>Manage Payments</span>
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="px-3.5 py-2 rounded-md bg-[#711612] hover:bg-[#57100d] text-white text-xs font-bold flex items-center gap-1.5 shadow-sm transition"
          >
            <Printer className="w-4 h-4" />
            <span>Print Report</span>
          </button>
          <button
            type="button"
            onClick={onBack}
            className="px-3.5 py-2 rounded-md bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 text-xs font-semibold flex items-center gap-1.5 transition"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back to Invoices</span>
          </button>
        </div>
      </div>

      {/* 1. TOP FINANCIAL SUMMARY CARDS */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
            <DollarSign className="w-3.5 h-3.5 text-[#711612]" />
            <span>Invoice Net Sell Total</span>
          </div>
          <div className="mt-1.5 text-xl font-extrabold font-mono text-slate-900">{fmtUsd(invoiceNetUsd)}</div>
          <div className="text-xs font-mono text-slate-500 mt-0.5">{fmtIqd(invoiceNetIqd)}</div>
          <div className="mt-2 pt-2 border-t border-slate-100 text-[11px] text-slate-500 font-mono">
            1 USD = <strong className="text-slate-800">{baseRate.toLocaleString('en-US')} IQD</strong>
          </div>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
            <Package className="w-3.5 h-3.5 text-amber-600" />
            <span>Total Cost (Orders)</span>
          </div>
          <div className="mt-1.5 text-xl font-extrabold font-mono text-amber-800">
            {fmtUsd(orderFinancials.totalCostUsd)}
          </div>
          <div className="text-xs font-mono text-slate-500 mt-0.5">{fmtIqd(orderFinancials.totalCostIqd)}</div>
          <div className="mt-2 pt-2 border-t border-slate-100 text-[11px] text-slate-500">
            Prod: {fmtUsd(orderFinancials.productCostUsd)} · Ship: {fmtUsd(orderFinancials.shippingCostUsd)}
          </div>
        </div>

        <div className="bg-white rounded-xl border border-emerald-200 p-4 shadow-sm">
          <div className="text-[11px] font-bold uppercase tracking-wider text-emerald-700 flex items-center gap-1.5">
            <Wallet className="w-3.5 h-3.5 text-emerald-600" />
            <span>Paid vs. Remaining</span>
          </div>
          <div className="mt-1.5 text-xl font-extrabold font-mono text-emerald-700">{fmtUsd(totalPaidUsd)}</div>
          <div className="text-xs font-mono text-emerald-600/80 mt-0.5">{fmtIqd(totalPaidIqd)}</div>
          <div className="mt-2 pt-2 border-t border-emerald-100 text-[11px] font-bold">
            {remainingUsd > 0 ? (
              <span className="text-[#711612]">Left: {fmtUsd(remainingUsd)} ({fmtIqd(remainingIqd)})</span>
            ) : (
              <span className="text-emerald-700 flex items-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5" /> Fully Collected
              </span>
            )}
          </div>
        </div>

        <div className="bg-white rounded-xl border border-indigo-200 p-4 shadow-sm">
          <div className="text-[11px] font-bold uppercase tracking-wider text-indigo-700 flex items-center gap-1.5">
            <TrendingUp className="w-3.5 h-3.5 text-indigo-600" />
            <span>Net Profit (Admin)</span>
          </div>
          <div
            className={`mt-1.5 text-xl font-extrabold font-mono ${
              netProfitUsd >= 0 ? 'text-indigo-800' : 'text-red-600'
            }`}
          >
            {linkedOrders.length > 0 ? fmtUsd(netProfitUsd) : 'N/A'}
          </div>
          <div className="text-xs font-mono text-slate-500 mt-0.5">
            {linkedOrders.length > 0 ? fmtIqd(netProfitIqd) : 'No linked order costs'}
          </div>
          <div className="mt-2 pt-2 border-t border-indigo-100 text-[11px] text-slate-600">
            {profitMarginPct !== null ? (
              <>
                Margin: <strong className="text-indigo-800">{profitMarginPct}%</strong> · {linkedOrders.length}{' '}
                linked {linkedOrders.length === 1 ? 'order' : 'orders'}
              </>
            ) : (
              'Link an order to calculate profit'
            )}
          </div>
        </div>
      </div>

      {/* 2. INVOICE & CUSTOMER DETAILS */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Invoice Metadata */}
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
            <span className="text-xs font-extrabold uppercase tracking-wider text-[#711612] flex items-center gap-1.5">
              <FileText className="w-4 h-4" />
              <span>Invoice Overview</span>
            </span>
            <span className="text-xs font-mono font-bold text-slate-600">#{invoice.invoiceId}</span>
          </div>
          <div className="p-5 grid grid-cols-2 gap-y-3 gap-x-4 text-xs">
            <div>
              <div className="text-slate-400 font-semibold">Invoice ID</div>
              <div className="font-mono font-bold text-slate-900 mt-0.5">#{invoice.invoiceId}</div>
            </div>
            <div>
              <div className="text-slate-400 font-semibold">Invoice Date</div>
              <div className="font-mono font-bold text-slate-900 mt-0.5">{invoice.invoiceDate || '—'}</div>
            </div>
            <div>
              <div className="text-slate-400 font-semibold">Dollar Value ($ Rate)</div>
              <div className="font-mono font-bold text-[#711612] mt-0.5">
                1 USD = {baseRate.toLocaleString('en-US')} IQD
              </div>
            </div>
            <div>
              <div className="text-slate-400 font-semibold">Payment Type</div>
              <div className="font-bold text-slate-900 mt-0.5 capitalize">
                {invoice.paymentMode === 'full' ? 'Full Payment (One-Time)' : 'Partial Payment (Installments)'}
              </div>
            </div>
            <div>
              <div className="text-slate-400 font-semibold">Created At</div>
              <div className="font-mono text-slate-700 mt-0.5">{fmtDateTime(invoice.createdAt)}</div>
            </div>
            <div>
              <div className="text-slate-400 font-semibold">Last Updated</div>
              <div className="font-mono text-slate-700 mt-0.5">{fmtDateTime(invoice.updatedAt)}</div>
            </div>
          </div>
        </div>

        {/* Customer Metadata */}
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
            <span className="text-xs font-extrabold uppercase tracking-wider text-[#711612] flex items-center gap-1.5">
              <User className="w-4 h-4" />
              <span>Customer Information</span>
            </span>
            <Link
              to={`/admin/customers?${invoice.customerId ? `customerId=${encodeURIComponent(invoice.customerId)}&` : ''}search=${encodeURIComponent(invoice.customerName)}&phone=${encodeURIComponent(invoice.customerPhone || '')}`}
              className="text-[11px] font-bold text-[#711612] hover:underline inline-flex items-center gap-1 print:hidden"
            >
              <span>Open Customer Profile</span>
              <ExternalLink className="w-3 h-3" />
            </Link>
          </div>
          <div className="p-5 grid grid-cols-1 sm:grid-cols-2 gap-y-3 gap-x-4 text-xs">
            <div>
              <div className="text-slate-400 font-semibold">Customer Name</div>
              <div dir="auto" className="font-bold text-slate-900 mt-0.5">
                {invoice.customerName || '—'}
              </div>
            </div>
            <div>
              <div className="text-slate-400 font-semibold">Customer ID</div>
              <div className="font-mono font-bold text-slate-800 mt-0.5">
                {invoice.customerId || matchedCustomer?.customerId || '—'}
              </div>
            </div>
            <div>
              <div className="text-slate-400 font-semibold flex items-center gap-1">
                <Phone className="w-3 h-3" /> Phone
              </div>
              <div className="font-mono font-bold text-slate-800 mt-0.5">
                {invoice.customerPhone || matchedCustomer?.phone || '—'}
                {matchedCustomer?.secondaryPhone ? ` / ${matchedCustomer.secondaryPhone}` : ''}
              </div>
            </div>
            <div>
              <div className="text-slate-400 font-semibold flex items-center gap-1">
                <Mail className="w-3 h-3" /> Email
              </div>
              <div className="font-mono text-slate-700 mt-0.5 truncate">
                {matchedCustomer?.email || '—'}
              </div>
            </div>
            <div className="sm:col-span-2">
              <div className="text-slate-400 font-semibold flex items-center gap-1">
                <MapPin className="w-3 h-3" /> Address
              </div>
              <div dir="auto" className="text-slate-800 font-medium mt-0.5">
                {invoice.customerAddress || matchedCustomer?.address || '—'}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* 3. INVOICE PRODUCTS & BILLING BREAKDOWN */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
          <span className="text-xs font-extrabold uppercase tracking-wider text-[#711612]">
            Invoice Line Items ({(invoice.items || []).length})
          </span>
          <span className="text-[11px] font-mono text-slate-500">
            Rate: 1 USD = {baseRate.toLocaleString('en-US')} IQD
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-100/80 border-b border-slate-200 text-[11px] font-bold text-slate-600 uppercase">
                <th className="py-2.5 px-4">#</th>
                <th className="py-2.5 px-4">Product Name</th>
                <th className="py-2.5 px-4">Linked Order</th>
                <th className="py-2.5 px-4 text-center">Qty</th>
                <th className="py-2.5 px-4 text-right">Unit Price ($)</th>
                <th className="py-2.5 px-4 text-right">Unit Price (IQD)</th>
                <th className="py-2.5 px-4 text-right">Total ($)</th>
                <th className="py-2.5 px-4 text-right">Total (IQD)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {(invoice.items || []).map((item, idx) => (
                <tr key={idx} className={idx % 2 === 0 ? 'bg-white' : 'bg-slate-50/50'}>
                  <td className="py-2.5 px-4 font-mono text-slate-500">{idx + 1}</td>
                  <td dir="auto" className="py-2.5 px-4 font-semibold text-slate-900">
                    {item.productName}
                  </td>
                  <td className="py-2.5 px-4 font-mono text-slate-600">
                    {item.sourceOrderId ? (
                      <span className="px-2 py-0.5 rounded bg-slate-100 border border-slate-200 text-[11px]">
                        {item.sourceOrderId}
                      </span>
                    ) : (
                      <span className="text-slate-400">Manual</span>
                    )}
                  </td>
                  <td className="py-2.5 px-4 text-center font-mono font-bold">{item.quantity}</td>
                  <td className="py-2.5 px-4 text-right font-mono">{fmtUsd(item.unitPriceUsd)}</td>
                  <td className="py-2.5 px-4 text-right font-mono text-slate-600">
                    {fmtIqd(item.unitPriceIqd || Math.round(item.unitPriceUsd * baseRate))}
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono font-bold text-slate-900">
                    {fmtUsd(item.totalUsd)}
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono font-semibold text-slate-700">
                    {fmtIqd(item.totalIqd || Math.round(item.totalUsd * baseRate))}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot className="bg-slate-50 border-t-2 border-slate-200 font-mono text-xs">
              <tr>
                <td colSpan={6} className="py-2 px-4 text-right font-bold text-slate-600">
                  Subtotal:
                </td>
                <td className="py-2 px-4 text-right font-bold text-slate-900">{fmtUsd(invoiceSubtotalUsd)}</td>
                <td className="py-2 px-4 text-right font-semibold text-slate-700">{fmtIqd(invoiceSubtotalIqd)}</td>
              </tr>
              <tr>
                <td colSpan={6} className="py-2 px-4 text-right font-bold text-slate-600">
                  Discount:
                </td>
                <td className="py-2 px-4 text-right font-bold text-amber-700">-{fmtUsd(invoiceDiscountUsd)}</td>
                <td className="py-2 px-4 text-right font-semibold text-amber-700">-{fmtIqd(invoiceDiscountIqd)}</td>
              </tr>
              <tr>
                <td colSpan={6} className="py-2 px-4 text-right font-extrabold text-slate-800">
                  Net Payable:
                </td>
                <td className="py-2 px-4 text-right font-extrabold text-slate-900">{fmtUsd(invoiceNetUsd)}</td>
                <td className="py-2 px-4 text-right font-bold text-slate-800">{fmtIqd(invoiceNetIqd)}</td>
              </tr>
              <tr>
                <td colSpan={6} className="py-2 px-4 text-right font-bold text-emerald-700">
                  Total Paid:
                </td>
                <td className="py-2 px-4 text-right font-extrabold text-emerald-700">{fmtUsd(totalPaidUsd)}</td>
                <td className="py-2 px-4 text-right font-bold text-emerald-700">{fmtIqd(totalPaidIqd)}</td>
              </tr>
              <tr className="bg-amber-50/70">
                <td colSpan={6} className="py-2.5 px-4 text-right font-extrabold text-[#711612]">
                  Remaining Balance:
                </td>
                <td className="py-2.5 px-4 text-right font-extrabold text-[#711612]">{fmtUsd(remainingUsd)}</td>
                <td className="py-2.5 px-4 text-right font-bold text-[#711612]">{fmtIqd(remainingIqd)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>

      {/* 4. PAYMENT RECORDS & ADMIN PAYMENT NOTES */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between flex-wrap gap-2">
          <span className="text-xs font-extrabold uppercase tracking-wider text-[#711612] flex items-center gap-1.5">
            <Wallet className="w-4 h-4" />
            <span>Payment Records &amp; Admin Notes ({payments.length})</span>
          </span>
          <button
            type="button"
            onClick={() => onOpenPayments(invoice)}
            className="text-[11px] font-bold text-[#711612] hover:underline print:hidden"
          >
            + Add / Edit Payments
          </button>
        </div>

        {payments.length === 0 ? (
          <div className="p-5 text-xs text-slate-500 flex flex-wrap items-center justify-between gap-2">
            <div>
              {totalPaidUsd > 0 ? (
                <>
                  Legacy advance payment recorded: <strong className="font-mono text-slate-800">{fmtUsd(totalPaidUsd)}</strong>{' '}
                  (<span className="font-mono">{fmtIqd(totalPaidIqd)}</span>). Open Manage Payments to add timestamped installments or admin notes.
                </>
              ) : (
                'No payments recorded yet for this invoice.'
              )}
            </div>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-100/80 border-b border-slate-200 text-[11px] font-bold text-slate-600 uppercase">
                  <th className="py-2.5 px-4">#</th>
                  <th className="py-2.5 px-4">Type</th>
                  <th className="py-2.5 px-4">Date &amp; Time</th>
                  <th className="py-2.5 px-4 text-right">Amount ($)</th>
                  <th className="py-2.5 px-4 text-right">$ Value (Rate)</th>
                  <th className="py-2.5 px-4 text-right">Amount (IQD)</th>
                  <th className="py-2.5 px-4">Admin Note (Internal Only)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {payments.map((p, idx) => (
                  <tr key={p.id || idx} className={idx % 2 === 0 ? 'bg-white' : 'bg-slate-50/50'}>
                    <td className="py-2.5 px-4 font-mono font-bold text-slate-600">{idx + 1}</td>
                    <td className="py-2.5 px-4">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                          p.paymentType === 'full'
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'bg-amber-100 text-amber-800'
                        }`}
                      >
                        {p.paymentType === 'full' ? 'Full' : 'Partial'}
                      </span>
                    </td>
                    <td className="py-2.5 px-4 font-mono text-slate-700 whitespace-nowrap">
                      <span className="inline-flex items-center gap-1">
                        <Clock className="w-3 h-3 text-slate-400" />
                        {fmtDateTime(p.paidAt)}
                      </span>
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono font-bold text-emerald-700">
                      {fmtUsd(p.amountUsd)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono text-slate-600">
                      1$ = {(p.exchangeRate || baseRate).toLocaleString('en-US')}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono font-semibold text-slate-800">
                      {fmtIqd(p.amountIqd)}
                    </td>
                    <td dir="auto" className="py-2.5 px-4 text-slate-700 max-w-xs">
                      {p.adminNote ? (
                        <span className="inline-flex items-start gap-1 text-amber-950 bg-amber-50 px-2 py-1 rounded border border-amber-200/80">
                          <Lock className="w-3 h-3 text-amber-700 mt-0.5 flex-shrink-0" />
                          <span className="whitespace-pre-wrap">{p.adminNote}</span>
                        </span>
                      ) : (
                        <span className="text-slate-400 italic">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* 5. LINKED ORDERS — FULL DETAILS (COST, SELL, SHIPPING, WEIGHT, EXCHANGE RATES, PROFIT & NOTES) */}
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-extrabold uppercase tracking-wider text-[#711612] flex items-center gap-2">
            <Package className="w-4 h-4" />
            <span>Linked Order Details ({linkedOrders.length})</span>
          </h3>
          {orderFinancials.totalWeightKg > 0 && (
            <span className="text-xs font-mono font-bold text-slate-600 inline-flex items-center gap-1">
              <Scale className="w-3.5 h-3.5 text-slate-400" />
              Total Weight: {orderFinancials.totalWeightKg} kg
            </span>
          )}
        </div>

        {linkedOrders.length === 0 ? (
          <div className="bg-white rounded-xl border border-slate-200 p-6 text-xs text-slate-500 text-center">
            This invoice does not have linked orders from the Orders table (items were entered manually).
          </div>
        ) : (
          linkedOrders.map((ord) => {
            const lines = normalizeOrderLines(ord, baseRate);
            const ordCostUsd = round2(lines.reduce((s, l) => s + l.totalCostUsd, 0));
            const ordCostIqd = Math.round(lines.reduce((s, l) => s + l.totalCostIqd, 0));
            const ordSellUsd = round2(lines.reduce((s, l) => s + l.totalSellUsd, 0));
            const ordSellIqd = Math.round(lines.reduce((s, l) => s + l.totalSellIqd, 0));
            const ordProfitUsd = round2(ordSellUsd - ordCostUsd);
            const ordProfitIqd = Math.round(ordSellIqd - ordCostIqd);

            return (
              <div
                key={ord._id || ord.orderId}
                className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden divide-y divide-slate-200"
              >
                {/* Order Header */}
                <div className="px-5 py-4 bg-slate-50 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 flex-wrap">
                    <span className="px-2.5 py-1 rounded bg-[#711612] text-white font-mono text-xs font-extrabold">
                      {ord.orderId}
                    </span>
                    <span className="px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-200 text-[11px] font-bold">
                      {ord.status}
                    </span>
                    {ord.shippingMethod && (
                      <span className="text-xs text-slate-600 inline-flex items-center gap-1">
                        <Truck className="w-3.5 h-3.5 text-slate-400" />
                        {ord.shippingMethod}
                      </span>
                    )}
                    {(ord.originCountry || ord.destinationCountry) && (
                      <span className="text-xs font-semibold text-slate-700">
                        {ord.originCountry || '—'} → {ord.destinationCountry || '—'}
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] font-mono text-slate-500 flex items-center gap-3 flex-wrap">
                    {ord.trackingNumber && <span>Tracking: <strong>{ord.trackingNumber}</strong></span>}
                    {ord.estimatedDelivery && <span>Est. Delivery: <strong>{ord.estimatedDelivery}</strong></span>}
                    {ord.approximateDeliveryDate && <span>Close Date: <strong>{ord.approximateDeliveryDate}</strong></span>}
                    <span>Created: {fmtDateTime(ord.createdAt)}</span>
                  </div>
                </div>

                {/* Products Table inside Order (Cost vs Sell + Shipping + Exchange Rates) */}
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs min-w-[820px]">
                    <thead>
                      <tr className="bg-slate-100/70 border-b border-slate-200 text-[10px] font-bold text-slate-600 uppercase">
                        <th className="py-2.5 px-3">Product</th>
                        <th className="py-2.5 px-2 text-center">Qty / Kg</th>
                        <th className="py-2.5 px-3 text-right">Cost Price ($ / IQD / Rate)</th>
                        <th className="py-2.5 px-3 text-right">Sell Price ($ / IQD / Rate)</th>
                        <th className="py-2.5 px-3 text-right">Cost Ship ($ / IQD)</th>
                        <th className="py-2.5 px-3 text-right">Sell Ship ($ / IQD)</th>
                        <th className="py-2.5 px-3 text-right">Discount</th>
                        <th className="py-2.5 px-3 text-right">Profit</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {lines.map((line, lIdx) => (
                        <tr key={lIdx} className={lIdx % 2 === 0 ? 'bg-white' : 'bg-slate-50/40'}>
                          <td className="py-3 px-3">
                            <div className="flex items-center gap-2.5">
                              {line.productImage && (
                                <img
                                  src={line.productImage}
                                  alt={line.productName}
                                  className="w-10 h-10 rounded-md object-cover border border-slate-200 flex-shrink-0"
                                />
                              )}
                              <div className="min-w-0">
                                <div dir="auto" className="font-bold text-slate-900">
                                  {line.productName}
                                </div>
                                {line.productUrl && (
                                  <a
                                    href={line.productUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="text-[11px] text-[#711612] hover:underline inline-flex items-center gap-1 mt-0.5 max-w-[200px] truncate"
                                  >
                                    <span className="truncate">{line.productUrl}</span>
                                    <ExternalLink className="w-3 h-3 flex-shrink-0" />
                                  </a>
                                )}
                              </div>
                            </div>
                          </td>
                          <td className="py-3 px-2 text-center font-mono">
                            <div className="font-bold text-slate-900">×{line.quantity}</div>
                            {line.shippingWeightKg > 0 && (
                              <div className="text-[10px] text-slate-500">{line.shippingWeightKg} kg</div>
                            )}
                          </td>
                          <td className="py-3 px-3 text-right font-mono">
                            <div className="font-bold text-amber-800">{fmtUsd(line.costPriceUsd)}</div>
                            <div className="text-[10px] text-slate-500">{fmtIqd(line.costPriceIqd)}</div>
                            <div className="text-[10px] text-slate-400">
                              1$ = {line.costExchangeRate.toLocaleString('en-US')}
                            </div>
                          </td>
                          <td className="py-3 px-3 text-right font-mono">
                            <div className="font-bold text-slate-900">{fmtUsd(line.sellingPriceUsd)}</div>
                            <div className="text-[10px] text-slate-500">{fmtIqd(line.sellingPriceIqd)}</div>
                            <div className="text-[10px] text-slate-400">
                              1$ = {line.sellingExchangeRate.toLocaleString('en-US')}
                            </div>
                          </td>
                          <td className="py-3 px-3 text-right font-mono">
                            <div className="font-semibold text-amber-800">{fmtUsd(line.costShippingFeeUsd)}</div>
                            <div className="text-[10px] text-slate-500">{fmtIqd(line.costShippingFeeIqd)}</div>
                            {line.costShippingFeeUsd > 0 && (
                              <div className="text-[10px] text-slate-400">
                                1$ = {line.costShippingExchangeRate.toLocaleString('en-US')}
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-3 text-right font-mono">
                            <div className="font-semibold text-slate-800">{fmtUsd(line.sellShippingFeeUsd)}</div>
                            <div className="text-[10px] text-slate-500">{fmtIqd(line.sellShippingFeeIqd)}</div>
                            {line.sellShippingFeeUsd > 0 && (
                              <div className="text-[10px] text-slate-400">
                                1$ = {line.sellShippingExchangeRate.toLocaleString('en-US')}
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-3 text-right font-mono">
                            <div className="font-semibold text-rose-700">{fmtUsd(line.discountUsd)}</div>
                            <div className="text-[10px] text-slate-500">{fmtIqd(line.discountIqd)}</div>
                            {line.discountUsd > 0 && (
                              <div className="text-[10px] text-slate-400">
                                1$ = {line.discountExchangeRate.toLocaleString('en-US')}
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-3 text-right font-mono">
                            <div
                              className={`font-extrabold ${
                                line.profitUsd >= 0 ? 'text-emerald-700' : 'text-red-600'
                              }`}
                            >
                              {fmtUsd(line.profitUsd)}
                            </div>
                            <div className="text-[10px] text-slate-500">{fmtIqd(line.profitIqd)}</div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Order Subtotal + Notes + Status History */}
                <div className="p-4 sm:p-5 bg-slate-50/60 space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs font-mono">
                    <div className="bg-white border border-slate-200 rounded-lg p-3">
                      <div className="text-[10px] uppercase font-sans font-bold text-slate-400">Order Total Cost</div>
                      <div className="font-extrabold text-amber-800 mt-0.5">{fmtUsd(ordCostUsd)}</div>
                      <div className="text-[11px] text-slate-500">{fmtIqd(ordCostIqd)}</div>
                    </div>
                    <div className="bg-white border border-slate-200 rounded-lg p-3">
                      <div className="text-[10px] uppercase font-sans font-bold text-slate-400">Order Total Sell</div>
                      <div className="font-extrabold text-slate-900 mt-0.5">{fmtUsd(ordSellUsd)}</div>
                      <div className="text-[11px] text-slate-500">{fmtIqd(ordSellIqd)}</div>
                    </div>
                    <div className="bg-white border border-emerald-200 rounded-lg p-3">
                      <div className="text-[10px] uppercase font-sans font-bold text-emerald-700">Order Net Profit</div>
                      <div
                        className={`font-extrabold mt-0.5 ${
                          ordProfitUsd >= 0 ? 'text-emerald-700' : 'text-red-600'
                        }`}
                      >
                        {fmtUsd(ordProfitUsd)}
                      </div>
                      <div className="text-[11px] text-slate-500">{fmtIqd(ordProfitIqd)}</div>
                    </div>
                  </div>

                  {/* Order Notes */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                    <div className="bg-white border border-slate-200 rounded-lg p-3.5">
                      <div className="text-[11px] font-bold text-slate-600 uppercase mb-1 flex items-center gap-1.5">
                        <StickyNote className="w-3.5 h-3.5 text-slate-500" />
                        <span>Order Customer Note</span>
                      </div>
                      <div dir="auto" className="text-slate-800 whitespace-pre-wrap">
                        {(ord.customerNote || '').trim() || <span className="text-slate-400 italic">No customer note</span>}
                      </div>
                    </div>
                    <div className="bg-amber-50/60 border border-amber-200 rounded-lg p-3.5">
                      <div className="text-[11px] font-bold text-amber-900 uppercase mb-1 flex items-center gap-1.5">
                        <Lock className="w-3.5 h-3.5 text-amber-700" />
                        <span>Order Internal Admin Note</span>
                      </div>
                      <div dir="auto" className="text-amber-950 whitespace-pre-wrap">
                        {(ord.internalNote || ord.notes || '').trim() || (
                          <span className="text-amber-700/60 italic">No internal note</span>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Order Status History */}
                  {Array.isArray(ord.statusHistory) && ord.statusHistory.length > 0 && (
                    <div className="bg-white border border-slate-200 rounded-lg p-3.5">
                      <div className="text-[11px] font-bold text-slate-600 uppercase mb-2">
                        Order Status Timeline ({ord.statusHistory.length})
                      </div>
                      <div className="space-y-1.5">
                        {ord.statusHistory.map((st, sIdx) => (
                          <div key={sIdx} className="flex flex-wrap items-center justify-between gap-2 text-xs border-b border-slate-100 last:border-0 pb-1.5 last:pb-0">
                            <div className="flex items-center gap-2">
                              <span className="font-bold text-[#711612]">{st.status}</span>
                              {st.note && <span className="text-slate-600">— {st.note}</span>}
                            </div>
                            <span className="font-mono text-[11px] text-slate-400">{fmtDateTime(st.date)}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* 6. CONSOLIDATED NOTES SECTION */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200">
          <span className="text-xs font-extrabold uppercase tracking-wider text-[#711612] flex items-center gap-1.5">
            <StickyNote className="w-4 h-4" />
            <span>Invoice &amp; Payment Notes Summary</span>
          </span>
        </div>
        <div className="p-5 grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
          <div className="rounded-lg border border-slate-200 p-4 bg-slate-50/50">
            <div className="text-[11px] font-bold text-slate-600 uppercase mb-1.5">
              Invoice Notes (Shown on Invoice)
            </div>
            <div dir="auto" className="text-slate-800 whitespace-pre-wrap leading-relaxed">
              {(invoice.notes || '').trim() || <span className="text-slate-400 italic">No invoice notes</span>}
            </div>
          </div>

          <div className="rounded-lg border border-amber-200 p-4 bg-amber-50/50">
            <div className="text-[11px] font-bold text-amber-900 uppercase mb-1.5 flex items-center gap-1.5">
              <Lock className="w-3.5 h-3.5 text-amber-700" />
              <span>Admin Payment Notes (Internal Only)</span>
            </div>
            {adminPaymentNotes.length === 0 ? (
              <div className="text-amber-700/60 italic">No admin payment notes recorded</div>
            ) : (
              <div className="space-y-2">
                {adminPaymentNotes.map((p, idx) => (
                  <div key={p.id || idx} className="bg-white/80 rounded border border-amber-200/80 p-2.5">
                    <div className="flex items-center justify-between text-[10px] font-mono text-amber-800 mb-1">
                      <span className="font-bold">
                        {p.paymentType === 'full' ? 'Full Payment' : `Payment #${idx + 1}`} — {fmtUsd(p.amountUsd)}
                      </span>
                      <span>{fmtDateTime(p.paidAt)}</span>
                    </div>
                    <div dir="auto" className="text-amber-950 whitespace-pre-wrap">
                      {p.adminNote}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
