import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  CreditCard,
  DollarSign,
  Plus,
  Trash2,
  Save,
  RefreshCw,
  Clock,
  Lock,
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  FileBarChart2,
  Wallet,
  Sparkles,
  Eye,
} from 'lucide-react';
import { AdminInvoice, InvoicePaymentEntry } from '../types';
import { invoiceApi } from '../api';
import { useNavigationGuard, useUnsavedChangesCheck } from '../context/NavigationGuardContext';

interface EditablePaymentRow {
  id: string;
  paymentType: 'partial' | 'full';
  amountUsd: string;
  amountIqd: string;
  exchangeRate: string;
  sourceCurrency: 'USD' | 'IQD';
  paidAt: string; // ISO string
  adminNote: string;
}

interface InvoicePaymentsViewProps {
  invoice: AdminInvoice;
  defaultExchangeRate: number;
  onBack: () => void;
  onSaved: (updatedInvoice: AdminInvoice) => void;
  onOpenReport: (invoice: AdminInvoice) => void;
  onViewInvoice: (invoice: AdminInvoice) => void;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

const parsePos = (raw: string): number => {
  const n = Number((raw || '').trim());
  return Number.isFinite(n) && n >= 0 ? n : 0;
};

const sanitizeDecimal = (raw: string): string | null => {
  const trimmed = raw.trim();
  if (trimmed === '') return '';
  if (trimmed.startsWith('-')) return null;
  if (!/^\d*\.?\d*$/.test(trimmed)) return null;
  return trimmed;
};

const toDatetimeLocalValue = (iso: string): string => {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return toDatetimeLocalValue(new Date().toISOString());
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const h = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${y}-${m}-${day}T${h}:${min}`;
};

const formatDisplayDateTime = (iso: string): string => {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso || '—';
  return d.toLocaleString('en-GB', {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
  });
};

const makePaymentRow = (
  paymentType: 'partial' | 'full',
  rate: number,
  prefillUsd?: number
): EditablePaymentRow => {
  const safeRate = rate >= 1 && rate <= 1000000 ? rate : 1500;
  const usdVal = prefillUsd !== undefined && prefillUsd > 0 ? round2(prefillUsd) : 0;
  return {
    id: `pay_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    paymentType,
    amountUsd: usdVal > 0 ? String(usdVal) : '',
    amountIqd: usdVal > 0 ? String(Math.round(usdVal * safeRate)) : '',
    exchangeRate: String(safeRate),
    sourceCurrency: 'USD',
    paidAt: new Date().toISOString(),
    adminNote: '',
  };
};

const buildInitialRows = (
  invoice: AdminInvoice,
  defaultRate: number
): { mode: 'partial' | 'full'; rows: EditablePaymentRow[] } => {
  const rate = invoice.exchangeRate || defaultRate || 1500;
  const netPayableUsd = Math.max(0, round2((invoice.subtotalUsd || 0) - (invoice.discountUsd || 0)));

  if (Array.isArray(invoice.payments) && invoice.payments.length > 0) {
    const mode: 'partial' | 'full' = invoice.paymentMode === 'full' ? 'full' : 'partial';
    const mapped: EditablePaymentRow[] = invoice.payments.map((p) => {
      const r = p.exchangeRate || rate;
      const u = round2(p.amountUsd || 0);
      const iqd = p.amountIqd !== undefined ? Math.round(p.amountIqd) : Math.round(u * r);
      return {
        id: p.id || `pay_${Math.random().toString(36).slice(2, 8)}`,
        paymentType: p.paymentType === 'full' ? 'full' : mode,
        amountUsd: u > 0 ? String(u) : '',
        amountIqd: iqd > 0 ? String(iqd) : '',
        exchangeRate: String(r),
        sourceCurrency: 'USD',
        paidAt: p.paidAt || new Date().toISOString(),
        adminNote: p.adminNote || '',
      };
    });
    return { mode, rows: mode === 'full' ? mapped.slice(0, 1) : mapped };
  }

  // Migrate legacy advancePaymentUsd into an initial entry so existing paid amounts are preserved
  const existingAdv = round2(invoice.advancePaymentUsd || 0);
  if (existingAdv > 0) {
    const isFull = netPayableUsd > 0 && existingAdv >= netPayableUsd;
    const mode: 'partial' | 'full' = isFull ? 'full' : 'partial';
    return {
      mode,
      rows: [
        {
          id: `pay_legacy_${Date.now().toString(36)}`,
          paymentType: mode,
          amountUsd: String(existingAdv),
          amountIqd: String(
            invoice.advancePaymentIqd && invoice.advancePaymentIqd > 0
              ? Math.round(invoice.advancePaymentIqd)
              : Math.round(existingAdv * rate)
          ),
          exchangeRate: String(rate),
          sourceCurrency: 'USD',
          paidAt: invoice.updatedAt || invoice.createdAt || new Date().toISOString(),
          adminNote: '',
        },
      ],
    };
  }

  return {
    mode: invoice.paymentMode === 'full' ? 'full' : 'partial',
    rows: [
      makePaymentRow(
        invoice.paymentMode === 'full' ? 'full' : 'partial',
        rate,
        invoice.paymentMode === 'full' ? netPayableUsd : undefined
      ),
    ],
  };
};

const serializePaymentState = (mode: 'partial' | 'full', rows: EditablePaymentRow[]) =>
  JSON.stringify({
    mode,
    rows: rows.map((r) => ({
      amountUsd: r.amountUsd,
      amountIqd: r.amountIqd,
      exchangeRate: r.exchangeRate,
      paidAt: r.paidAt,
      adminNote: r.adminNote,
    })),
  });

export const InvoicePaymentsView: React.FC<InvoicePaymentsViewProps> = ({
  invoice,
  defaultExchangeRate,
  onBack,
  onSaved,
  onOpenReport,
  onViewInvoice,
}) => {
  const navigate = useNavigate();
  const { registerGuard } = useNavigationGuard();

  const baseRate = invoice.exchangeRate || defaultExchangeRate || 1500;
  const netPayableUsd = Math.max(0, round2((invoice.subtotalUsd || 0) - (invoice.discountUsd || 0)));

  const initial = useMemo(() => buildInitialRows(invoice, baseRate), [invoice._id, invoice.invoiceId]);
  const [paymentMode, setPaymentMode] = useState<'partial' | 'full'>(initial.mode);
  const [rows, setRows] = useState<EditablePaymentRow[]>(initial.rows);
  const [initialSnapshot, setInitialSnapshot] = useState<string>(() =>
    serializePaymentState(initial.mode, initial.rows)
  );
  const [nowClock, setNowClock] = useState<string>(() => new Date().toISOString());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Unsaved changes guard modal state
  const [showUnsavedModal, setShowUnsavedModal] = useState(false);
  const [pendingNav, setPendingNav] = useState<{ type: 'back' | 'route' | 'report'; target?: string } | null>(null);
  const bypassGuardRef = useRef(false);

  // Real-time live clock
  useEffect(() => {
    const timer = setInterval(() => {
      setNowClock(new Date().toISOString());
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  const currentSnapshot = useMemo(() => serializePaymentState(paymentMode, rows), [paymentMode, rows]);
  const hasUnsavedChanges = currentSnapshot !== initialSnapshot;
  useUnsavedChangesCheck(hasUnsavedChanges);

  useEffect(() => {
    const unregister = registerGuard((targetPath: string) => {
      if (bypassGuardRef.current) return true;
      if (hasUnsavedChanges) {
        setPendingNav(targetPath === '/admin/invoices' ? { type: 'back' } : { type: 'route', target: targetPath });
        setShowUnsavedModal(true);
        return false;
      }
      return true;
    });
    return () => unregister();
  }, [hasUnsavedChanges, registerGuard]);

  const totalPaidUsd = useMemo(
    () => round2(rows.reduce((sum, r) => sum + parsePos(r.amountUsd), 0)),
    [rows]
  );

  const totalPaidIqd = useMemo(
    () => Math.round(rows.reduce((sum, r) => sum + parsePos(r.amountIqd), 0)),
    [rows]
  );

  const remainingUsd = Math.max(0, round2(netPayableUsd - totalPaidUsd));
  const remainingIqd = Math.round(remainingUsd * baseRate);
  const overpaidUsd = Math.max(0, round2(totalPaidUsd - netPayableUsd));
  const collectedPct =
    netPayableUsd > 0 ? Math.min(100, Math.round((totalPaidUsd / netPayableUsd) * 100)) : totalPaidUsd > 0 ? 100 : 0;
  const isPaidInFull = netPayableUsd > 0 ? remainingUsd <= 0 : totalPaidUsd > 0;

  const handleModeSwitch = (nextMode: 'partial' | 'full') => {
    if (nextMode === paymentMode) return;
    setError(null);
    setSuccessMsg(null);
    setPaymentMode(nextMode);

    if (nextMode === 'full') {
      // Full payment: single payment covering the full net payable amount at once
      const existingFirst = rows[0];
      const rateNum = Number(existingFirst?.exchangeRate || baseRate) || baseRate;
      const fullUsd = netPayableUsd > 0 ? netPayableUsd : parsePos(existingFirst?.amountUsd || '');
      setRows([
        {
          id: existingFirst?.id || `pay_${Date.now().toString(36)}`,
          paymentType: 'full',
          amountUsd: fullUsd > 0 ? String(fullUsd) : '',
          amountIqd: fullUsd > 0 ? String(Math.round(fullUsd * rateNum)) : '',
          exchangeRate: String(rateNum),
          sourceCurrency: 'USD',
          paidAt: new Date().toISOString(),
          adminNote: existingFirst?.adminNote || '',
        },
      ]);
    } else {
      // Partial payment: mark existing rows as partial so admin can add more based on money left
      setRows((prev) =>
        prev.length > 0
          ? prev.map((r) => ({ ...r, paymentType: 'partial' }))
          : [makePaymentRow('partial', baseRate)]
      );
    }
  };

  const handleUsdChange = (rowId: string, raw: string) => {
    const clean = sanitizeDecimal(raw);
    if (clean === null) return;
    setRows((prev) =>
      prev.map((r) => {
        if (r.id !== rowId) return r;
        const rate = Number(r.exchangeRate) >= 1 ? Number(r.exchangeRate) : baseRate;
        if (clean === '') {
          return { ...r, amountUsd: '', amountIqd: '', sourceCurrency: 'USD' };
        }
        return {
          ...r,
          amountUsd: clean,
          amountIqd: String(Math.round(Number(clean) * rate)),
          sourceCurrency: 'USD',
        };
      })
    );
  };

  const handleIqdChange = (rowId: string, raw: string) => {
    const clean = sanitizeDecimal(raw);
    if (clean === null) return;
    setRows((prev) =>
      prev.map((r) => {
        if (r.id !== rowId) return r;
        const rate = Number(r.exchangeRate) >= 1 ? Number(r.exchangeRate) : baseRate;
        if (clean === '') {
          return { ...r, amountUsd: '', amountIqd: '', sourceCurrency: 'IQD' };
        }
        return {
          ...r,
          amountIqd: clean,
          amountUsd: String(round2(Number(clean) / rate)),
          sourceCurrency: 'IQD',
        };
      })
    );
  };

  const handleRateChange = (rowId: string, raw: string) => {
    const clean = sanitizeDecimal(raw);
    if (clean === null) return;
    setRows((prev) =>
      prev.map((r) => {
        if (r.id !== rowId) return r;
        const nextRate = Number(clean);
        if (!Number.isFinite(nextRate) || nextRate < 1) {
          return { ...r, exchangeRate: clean };
        }
        if (r.sourceCurrency === 'IQD' && r.amountIqd !== '') {
          return {
            ...r,
            exchangeRate: clean,
            amountUsd: String(round2(Number(r.amountIqd) / nextRate)),
          };
        }
        if (r.amountUsd !== '') {
          return {
            ...r,
            exchangeRate: clean,
            amountIqd: String(Math.round(Number(r.amountUsd) * nextRate)),
          };
        }
        return { ...r, exchangeRate: clean };
      })
    );
  };

  const handleFillRemainingForRow = (rowId: string) => {
    const otherPaid = round2(
      rows.filter((r) => r.id !== rowId).reduce((s, r) => s + parsePos(r.amountUsd), 0)
    );
    const needed = Math.max(0, round2(netPayableUsd - otherPaid));
    if (needed <= 0) return;
    setRows((prev) =>
      prev.map((r) => {
        if (r.id !== rowId) return r;
        const rate = Number(r.exchangeRate) >= 1 ? Number(r.exchangeRate) : baseRate;
        return {
          ...r,
          amountUsd: String(needed),
          amountIqd: String(Math.round(needed * rate)),
          sourceCurrency: 'USD',
          paidAt: new Date().toISOString(),
        };
      })
    );
  };

  const handleAddPartialRow = () => {
    if (paymentMode !== 'partial' || remainingUsd <= 0) return;
    const lastRate = Number(rows[rows.length - 1]?.exchangeRate) || baseRate;
    setRows((prev) => [...prev, makePaymentRow('partial', lastRate)]);
  };

  const handleRemoveRow = (rowId: string) => {
    setRows((prev) => {
      const remaining = prev.filter((r) => r.id !== rowId);
      if (remaining.length > 0) return remaining;
      return [makePaymentRow(paymentMode, baseRate)];
    });
  };

  const persistPayments = async (): Promise<AdminInvoice | null> => {
    setError(null);
    setSuccessMsg(null);

    const activeRows = paymentMode === 'full' ? rows.slice(0, 1) : rows;
    const payloadEntries: InvoicePaymentEntry[] = [];

    for (let i = 0; i < activeRows.length; i++) {
      const r = activeRows[i];
      const u = round2(parsePos(r.amountUsd));
      const iqd = Math.round(parsePos(r.amountIqd));
      const rate = Number(r.exchangeRate);

      // Skip completely empty trailing rows with no amount and no note
      if (u === 0 && iqd === 0 && !r.adminNote.trim()) {
        continue;
      }

      if (!Number.isFinite(rate) || rate < 1 || rate > 1000000) {
        setError(`Payment #${i + 1}: Please enter a valid exchange rate (1 USD = IQD).`);
        return null;
      }

      payloadEntries.push({
        id: r.id,
        paymentType: paymentMode,
        amountUsd: u,
        amountIqd: iqd > 0 ? iqd : Math.round(u * rate),
        exchangeRate: rate,
        paidAt: r.paidAt || new Date().toISOString(),
        adminNote: r.adminNote.trim(),
      });
    }

    setSaving(true);
    try {
      const id = invoice._id || invoice.invoiceId;
      const updated = await invoiceApi.updateInvoicePayments(id, {
        paymentMode,
        payments: payloadEntries,
      });
      const rebuilt = buildInitialRows(updated, baseRate);
      setPaymentMode(rebuilt.mode);
      setRows(rebuilt.rows);
      setInitialSnapshot(serializePaymentState(rebuilt.mode, rebuilt.rows));
      setSuccessMsg('Payment records saved successfully.');
      onSaved(updated);
      return updated;
    } catch (err: any) {
      setError(err?.message || 'Could not save payments.');
      return null;
    } finally {
      setSaving(false);
    }
  };

  const handleSaveSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await persistPayments();
  };

  const executePendingNav = (
    nav: { type: 'back' | 'route' | 'report'; target?: string } | null,
    latestInvoice: AdminInvoice
  ) => {
    bypassGuardRef.current = true;
    setShowUnsavedModal(false);
    setPendingNav(null);
    if (nav?.type === 'route' && nav.target) {
      navigate(nav.target);
    } else if (nav?.type === 'report') {
      onOpenReport(latestInvoice);
    } else {
      onBack();
    }
    setTimeout(() => {
      bypassGuardRef.current = false;
    }, 100);
  };

  const requestBack = () => {
    if (hasUnsavedChanges) {
      setPendingNav({ type: 'back' });
      setShowUnsavedModal(true);
      return;
    }
    onBack();
  };

  const requestOpenReport = () => {
    if (hasUnsavedChanges) {
      setPendingNav({ type: 'report' });
      setShowUnsavedModal(true);
      return;
    }
    onOpenReport(invoice);
  };

  const livePreviewInvoice = useMemo<AdminInvoice>(() => {
    const activeRows = paymentMode === 'full' ? rows.slice(0, 1) : rows;
    const livePayments: InvoicePaymentEntry[] = activeRows
      .filter((r) => parsePos(r.amountUsd) > 0 || parsePos(r.amountIqd) > 0)
      .map((r) => {
        const rate = Number(r.exchangeRate) >= 1 ? Number(r.exchangeRate) : baseRate;
        const u = round2(parsePos(r.amountUsd));
        const iqd = Math.round(parsePos(r.amountIqd)) || Math.round(u * rate);
        return {
          id: r.id,
          paymentType: paymentMode,
          amountUsd: u,
          amountIqd: iqd,
          exchangeRate: rate,
          paidAt: r.paidAt || new Date().toISOString(),
          adminNote: r.adminNote.trim(),
        };
      });

    return {
      ...invoice,
      paymentMode,
      payments: livePayments,
      advancePaymentUsd: totalPaidUsd,
      advancePaymentIqd: totalPaidIqd,
      remainingBalanceUsd: remainingUsd,
      remainingBalanceIqd: remainingIqd,
    };
  }, [invoice, paymentMode, rows, baseRate, totalPaidUsd, totalPaidIqd, remainingUsd, remainingIqd]);

  return (
    <div className="space-y-6">
      {/* Top Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <h2 className="text-xl font-bold text-slate-800 flex items-center gap-2">
              <Wallet className="w-5 h-5 text-[#711612]" />
              <span>Invoice Payments</span>
            </h2>
            <span className="px-2.5 py-1 rounded-lg bg-amber-50 text-[#711612] border border-[#D4AF37]/50 text-xs font-mono font-extrabold">
              #{invoice.invoiceId}
            </span>
            <span className="text-sm font-semibold text-slate-600">— {invoice.customerName}</span>
            {hasUnsavedChanges && (
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-300 text-[11px] font-bold">
                <AlertTriangle className="w-3 h-3" />
                <span>Unsaved</span>
              </span>
            )}
          </div>
          <p className="text-xs text-slate-500 mt-1 flex items-center gap-1.5">
            <Clock className="w-3.5 h-3.5 text-slate-400" />
            <span>Real-time clock:</span>
            <span className="font-mono font-semibold text-slate-700">{formatDisplayDateTime(nowClock)}</span>
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            data-testid="payments-view-invoice-btn"
            onClick={() => onViewInvoice(livePreviewInvoice)}
            className="px-3.5 py-2 rounded-md bg-amber-50 hover:bg-amber-100 border border-[#D4AF37]/60 text-[#711612] text-xs font-bold flex items-center gap-1.5 transition"
          >
            <Eye className="w-4 h-4" />
            <span>View Invoice</span>
          </button>
          <button
            type="button"
            onClick={requestOpenReport}
            className="px-3.5 py-2 rounded-md bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 text-indigo-800 text-xs font-bold flex items-center gap-1.5 transition"
          >
            <FileBarChart2 className="w-4 h-4" />
            <span>View Full Report</span>
          </button>
          <button
            type="button"
            onClick={requestBack}
            className="px-3.5 py-2 rounded-md bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 text-xs font-semibold flex items-center gap-1.5 transition"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back to Invoices</span>
          </button>
        </div>
      </div>

      {/* Live Financial Progress Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
            Invoice Net Total
          </div>
          <div className="mt-1.5 text-2xl font-extrabold font-mono text-slate-900">
            ${netPayableUsd.toFixed(2)}
          </div>
          <div className="text-xs font-mono text-slate-500 mt-0.5">
            = {Math.round(netPayableUsd * baseRate).toLocaleString('en-US')} IQD
            <span className="text-[10px] text-slate-400 ml-1">(@ {baseRate.toLocaleString('en-US')})</span>
          </div>
          {invoice.discountUsd > 0 && (
            <div className="text-[11px] text-slate-400 mt-1">
              Subtotal ${(invoice.subtotalUsd || 0).toFixed(2)} − Discount ${(invoice.discountUsd || 0).toFixed(2)}
            </div>
          )}
        </div>

        <div className="bg-white rounded-xl border border-emerald-200 p-4 shadow-sm">
          <div className="text-[11px] font-bold uppercase tracking-wider text-emerald-700">
            Total Paid ({rows.filter((r) => parsePos(r.amountUsd) > 0).length}{' '}
            {rows.filter((r) => parsePos(r.amountUsd) > 0).length === 1 ? 'payment' : 'payments'})
          </div>
          <div className="mt-1.5 text-2xl font-extrabold font-mono text-emerald-700">
            ${totalPaidUsd.toFixed(2)}
          </div>
          <div className="text-xs font-mono text-emerald-600/80 mt-0.5">
            = {totalPaidIqd.toLocaleString('en-US')} IQD
          </div>
          <div className="mt-2.5 w-full h-2 bg-slate-100 rounded-full overflow-hidden">
            <div
              className="h-full bg-emerald-600 rounded-full transition-all duration-300"
              style={{ width: `${collectedPct}%` }}
            />
          </div>
          <div className="text-[11px] font-semibold text-emerald-700 mt-1">{collectedPct}% collected</div>
        </div>

        <div
          className={`rounded-xl border p-4 shadow-sm ${
            isPaidInFull
              ? 'bg-emerald-50/70 border-emerald-300'
              : 'bg-amber-50/60 border-[#D4AF37]/50'
          }`}
        >
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-600">
            Money Left (Remaining Balance)
          </div>
          <div
            className={`mt-1.5 text-2xl font-extrabold font-mono ${
              isPaidInFull ? 'text-emerald-700' : 'text-[#711612]'
            }`}
          >
            ${remainingUsd.toFixed(2)}
          </div>
          <div className="text-xs font-mono text-slate-600 mt-0.5">
            = {remainingIqd.toLocaleString('en-US')} IQD
          </div>
          {isPaidInFull ? (
            <div className="mt-2 inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-600 text-white text-[11px] font-bold">
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>Paid in Full</span>
            </div>
          ) : (
            <div className="mt-2 text-[11px] font-semibold text-[#711612]">
              Remaining balance open
            </div>
          )}
          {overpaidUsd > 0 && (
            <div className="mt-1 text-[11px] font-semibold text-amber-800">
              Note: Exceeds invoice total by ${overpaidUsd.toFixed(2)}
            </div>
          )}
        </div>
      </div>

      {/* Notifications */}
      {successMsg && (
        <div className="p-3.5 bg-emerald-50 border border-emerald-300 text-emerald-800 text-xs font-bold rounded-lg flex items-center justify-between gap-2">
          <span className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
            {successMsg}
          </span>
          <button type="button" onClick={() => setSuccessMsg(null)} className="underline text-[11px]">
            Dismiss
          </button>
        </div>
      )}
      {error && (
        <div role="alert" className="p-3.5 bg-red-50 border border-red-300 text-red-800 text-xs font-bold rounded-lg flex items-center justify-between gap-2">
          <span className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-red-600" />
            {error}
          </span>
          <button type="button" onClick={() => setError(null)} className="underline text-[11px]">
            Dismiss
          </button>
        </div>
      )}

      {/* Payment Type Selector + Payment Entries Form */}
      <form onSubmit={handleSaveSubmit} className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden divide-y divide-slate-200">
        {/* Step 1: Payment Type Toggle */}
        <div className="p-5 sm:p-6 space-y-3">
          <div className="text-xs font-extrabold text-[#711612] uppercase tracking-wider">
            1. Select Payment Type
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <button
              type="button"
              data-testid="payment-mode-partial"
              onClick={() => handleModeSwitch('partial')}
              className={`p-4 rounded-xl border-2 text-left transition flex items-start gap-3 ${
                paymentMode === 'partial'
                  ? 'border-[#711612] bg-[#711612]/5 shadow-sm'
                  : 'border-slate-200 hover:border-slate-300 bg-white'
              }`}
            >
              <div
                className={`w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0 ${
                  paymentMode === 'partial'
                    ? 'bg-[#711612] text-white'
                    : 'bg-slate-100 text-slate-500'
                }`}
              >
                <CreditCard className="w-5 h-5" />
              </div>
              <div>
                <div className="text-sm font-bold text-slate-900">1. Partial Payment (Installments)</div>
                <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
                  Customer pays in multiple times. Add more payment inputs as needed until the remaining balance reaches $0.00.
                </p>
              </div>
            </button>

            <button
              type="button"
              data-testid="payment-mode-full"
              onClick={() => handleModeSwitch('full')}
              className={`p-4 rounded-xl border-2 text-left transition flex items-start gap-3 ${
                paymentMode === 'full'
                  ? 'border-emerald-600 bg-emerald-50/60 shadow-sm'
                  : 'border-slate-200 hover:border-slate-300 bg-white'
              }`}
            >
              <div
                className={`w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0 ${
                  paymentMode === 'full'
                    ? 'bg-emerald-600 text-white'
                    : 'bg-slate-100 text-slate-500'
                }`}
              >
                <CheckCircle2 className="w-5 h-5" />
              </div>
              <div>
                <div className="text-sm font-bold text-slate-900">2. Full Payment (One-Time)</div>
                <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
                  Customer pays the entire invoice at once in a single payment. No additional payment inputs are needed.
                </p>
              </div>
            </button>
          </div>
        </div>

        {/* Step 2: Payment Inputs */}
        <div className="p-5 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-xs font-extrabold text-[#711612] uppercase tracking-wider">
                2. {paymentMode === 'full' ? 'Full Payment Details (Single Payment)' : `Partial Payment Installments (${rows.length})`}
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                Enter the USD ($) amount manually — the IQD equivalent updates automatically using the exchange rate.
              </p>
            </div>

            {paymentMode === 'partial' && (
              remainingUsd > 0 ? (
                <button
                  type="button"
                  data-testid="add-partial-payment-btn"
                  onClick={handleAddPartialRow}
                  className="px-3.5 py-2 bg-[#711612] hover:bg-[#57100d] text-white text-xs font-bold rounded-lg shadow-sm flex items-center gap-1.5 transition"
                >
                  <Plus className="w-4 h-4" />
                  <span>Add Another Payment (${remainingUsd.toFixed(2)} left)</span>
                </button>
              ) : (
                <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-100 text-emerald-800 border border-emerald-200 text-xs font-bold">
                  <CheckCircle2 className="w-4 h-4" />
                  <span>Paid in Full — No More Payments Needed</span>
                </span>
              )
            )}
          </div>

          <div className="space-y-4">
            {(paymentMode === 'full' ? rows.slice(0, 1) : rows).map((row, idx) => {
              const rowUsd = parsePos(row.amountUsd);
              const rowIqd = Math.round(parsePos(row.amountIqd));
              const rateVal = Number(row.exchangeRate) || baseRate;
              return (
                <div
                  key={row.id}
                  className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 sm:p-5 space-y-4"
                >
                  {/* Payment Row Header */}
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
                    <div className="flex items-center gap-2.5 flex-wrap">
                      <span className="w-7 h-7 rounded-full bg-[#711612] text-white text-xs font-extrabold flex items-center justify-center">
                        {idx + 1}
                      </span>
                      <span className="text-sm font-bold text-slate-800">
                        {paymentMode === 'full' ? 'Full Payment' : `Partial Payment #${idx + 1}`}
                      </span>
                      <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-white border border-slate-200 text-slate-600">
                        {formatDisplayDateTime(row.paidAt)}
                      </span>
                    </div>

                    <div className="flex items-center gap-2">
                      {paymentMode === 'partial' && remainingUsd > 0 && (
                        <button
                          type="button"
                          onClick={() => handleFillRemainingForRow(row.id)}
                          className="px-2.5 py-1 rounded-md bg-amber-50 hover:bg-amber-100 border border-[#D4AF37]/50 text-[#711612] text-[11px] font-bold flex items-center gap-1 transition"
                          title="Fill remaining balance into this payment"
                        >
                          <Sparkles className="w-3 h-3" />
                          <span>Fill Leftover</span>
                        </button>
                      )}
                      {paymentMode === 'partial' && (
                        <button
                          type="button"
                          onClick={() => handleRemoveRow(row.id)}
                          className="p-1.5 rounded-md text-red-500 hover:bg-red-50 transition"
                          title={rows.length > 1 ? 'Remove payment row' : 'Clear payment'}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Money Inputs: USD ($) + Exchange Rate + (= IQD) */}
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1">
                        Payment Amount ($) *
                      </label>
                      <div className="relative">
                        <DollarSign className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          inputMode="decimal"
                          value={row.amountUsd}
                          onChange={(e) => handleUsdChange(row.id, e.target.value)}
                          placeholder="0.00"
                          className="w-full pl-8 pr-3 py-2 text-sm font-mono font-bold border border-slate-300 rounded-lg bg-white focus:border-[#711612]"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1">
                        Exchange Rate (1 USD = IQD)
                      </label>
                      <input
                        type="text"
                        inputMode="decimal"
                        value={row.exchangeRate}
                        onChange={(e) => handleRateChange(row.id, e.target.value)}
                        placeholder="1500"
                        className="w-full px-3 py-2 text-sm font-mono font-semibold border border-slate-300 rounded-lg bg-white focus:border-[#711612]"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1">
                        = Equivalent in IQD
                      </label>
                      <div className="relative">
                        <input
                          type="text"
                          inputMode="decimal"
                          value={row.amountIqd}
                          onChange={(e) => handleIqdChange(row.id, e.target.value)}
                          placeholder="0"
                          className="w-full pl-3 pr-12 py-2 text-sm font-mono font-bold border border-slate-300 rounded-lg bg-white focus:border-[#711612]"
                        />
                        <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[11px] font-bold text-slate-400">
                          IQD
                        </span>
                      </div>
                      <div className="text-[11px] font-mono text-slate-500 mt-1">
                        ${rowUsd.toFixed(2)} × {rateVal.toLocaleString('en-US')} ={' '}
                        <strong className="text-slate-800">{rowIqd.toLocaleString('en-US')} IQD</strong>
                      </div>
                    </div>
                  </div>

                  {/* Real-Time Date & Time + Admin-Only Note */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1">
                        Date &amp; Time (Real-Time)
                      </label>
                      <div className="flex items-center gap-2">
                        <input
                          type="datetime-local"
                          value={toDatetimeLocalValue(row.paidAt)}
                          onChange={(e) => {
                            const val = e.target.value;
                            if (!val) return;
                            const d = new Date(val);
                            if (!isNaN(d.getTime())) {
                              setRows((prev) =>
                                prev.map((r) => (r.id === row.id ? { ...r, paidAt: d.toISOString() } : r))
                              );
                            }
                          }}
                          className="flex-1 px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg bg-white focus:border-[#711612]"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            setRows((prev) =>
                              prev.map((r) =>
                                r.id === row.id ? { ...r, paidAt: new Date().toISOString() } : r
                              )
                            )
                          }
                          className="px-3 py-2 rounded-lg bg-white border border-slate-300 hover:border-[#711612] text-slate-700 hover:text-[#711612] text-xs font-bold flex items-center gap-1 transition whitespace-nowrap"
                          title="Set to current real time"
                        >
                          <Clock className="w-3.5 h-3.5" />
                          <span>Now</span>
                        </button>
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1 flex items-center gap-1.5">
                        <Lock className="w-3.5 h-3.5 text-[#711612]" />
                        <span>Admin Note</span>
                        <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-amber-100 text-amber-900">
                          Admin Only — Hidden on Invoice
                        </span>
                      </label>
                      <textarea
                        rows={2}
                        dir="auto"
                        value={row.adminNote}
                        onChange={(e) =>
                          setRows((prev) =>
                            prev.map((r) => (r.id === row.id ? { ...r, adminNote: e.target.value } : r))
                          )
                        }
                        placeholder="Internal payment note (e.g. received via FIB / cash / who received it)..."
                        className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white focus:border-[#711612]"
                      />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Bottom Save Bar */}
        <div className="p-5 bg-slate-50 flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-slate-600">
            Admin payment notes are saved for the <strong>Full Report</strong> only and are{' '}
            <strong>never shown</strong> on the customer invoice.
          </div>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={requestBack}
              className="px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-200 rounded-md"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              data-testid="save-payments-btn"
              className="px-6 py-2.5 bg-[#711612] hover:bg-[#57100d] text-white text-xs font-bold uppercase tracking-wider rounded-md shadow flex items-center gap-2 border border-[#D4AF37]/30 transition disabled:opacity-60"
            >
              {saving ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
              <span>{saving ? 'Saving...' : 'Save Payments'}</span>
            </button>
          </div>
        </div>
      </form>

      {/* Unsaved Changes Modal */}
      {showUnsavedModal && (
        <div
          className="fixed inset-0 z-[9999] flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm animate-fade-in"
          role="dialog"
          aria-modal="true"
          onClick={() => {
            if (!saving) {
              setShowUnsavedModal(false);
              setPendingNav(null);
            }
          }}
        >
          <div
            className="bg-white rounded-3xl p-6 sm:p-7 max-w-md w-full shadow-2xl space-y-5 border border-slate-200/80"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-3.5">
              <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-amber-100 to-amber-200/60 text-amber-700 flex items-center justify-center flex-shrink-0 border border-amber-300/40">
                <AlertTriangle className="w-6 h-6 text-amber-700" />
              </div>
              <div>
                <h4 className="text-lg font-black text-slate-900 tracking-tight">Unsaved Payment Changes</h4>
                <p className="text-xs text-slate-500 font-medium">
                  Invoice #{invoice.invoiceId} has unsaved payment entries
                </p>
              </div>
            </div>

            <div className="bg-amber-50 border border-amber-200 p-4 rounded-2xl text-xs text-amber-950 font-semibold leading-relaxed">
              Do you want to save your payment changes before leaving this page, or leave without saving?
            </div>

            <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2.5 pt-1">
              <button
                type="button"
                disabled={saving}
                onClick={() => {
                  setShowUnsavedModal(false);
                  setPendingNav(null);
                }}
                className="px-4 py-2.5 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100 border border-slate-200 transition"
              >
                Stay on Page
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => executePendingNav(pendingNav, invoice)}
                className="px-4 py-2.5 rounded-xl text-xs font-bold text-rose-600 hover:bg-rose-50 border border-rose-200 transition"
              >
                Leave Without Saving
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={async () => {
                  const savedInv = await persistPayments();
                  if (savedInv) {
                    executePendingNav(pendingNav, savedInv);
                  } else {
                    setShowUnsavedModal(false);
                    setPendingNav(null);
                  }
                }}
                className="px-4 py-2.5 rounded-xl text-xs font-bold bg-gradient-to-r from-[#711612] to-[#8B1E1A] hover:from-[#5E120F] hover:to-[#711612] text-white transition shadow-md flex items-center justify-center gap-1.5"
              >
                {saving ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                <span>{saving ? 'Saving...' : 'Save & Leave'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
