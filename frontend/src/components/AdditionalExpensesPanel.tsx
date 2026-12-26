import React, { useState } from 'react';
import {
  Plus,
  Save,
  Edit3,
  Trash2,
  X,
  History,
  Receipt,
  AlertCircle,
  CheckCircle2,
  Loader2,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import {
  DualCurrencyPriceInput,
  MonetarySectionState,
  createMonetaryState,
  parseMonetaryNumber,
  parseValidRate,
  roundUsd,
  validateMonetarySection,
} from './DualCurrencyPriceInput';
import { AdminOrder, OrderAdditionalExpense, OrderExpenseAuditEntry } from '../types';
import { orderApi } from '../api';

interface AdditionalExpensesPanelProps {
  linkedOrders: AdminOrder[];
  defaultExchangeRate: number;
  isSuperAdmin: boolean;
  totalAdditionalExpensesUsd: number;
  totalAdditionalExpensesIqd: number;
  updatedNetProfitUsd: number;
  updatedNetProfitIqd: number;
  hasCostBasis: boolean;
  onOrderUpdated: (updatedOrder: AdminOrder) => void;
}

interface DraftExpenseCard {
  tempId: string;
  orderId: string;
  clientRequestId: string;
  monetary: MonetarySectionState;
  note: string;
  saving: boolean;
  error: string;
}

interface EditingExpenseState {
  expenseId: string;
  orderId: string;
  monetary: MonetarySectionState;
  note: string;
  saving: boolean;
  error: string;
}

const fmtUsd = (n: number) => {
  const num = roundUsd(Number(n) || 0, 2);
  const abs = Math.abs(num).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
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

const fmtDateTime = (iso?: string) => {
  if (!iso) return '—';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
};

export const AdditionalExpensesPanel: React.FC<AdditionalExpensesPanelProps> = ({
  linkedOrders,
  defaultExchangeRate,
  isSuperAdmin,
  totalAdditionalExpensesUsd,
  totalAdditionalExpensesIqd,
  updatedNetProfitUsd,
  updatedNetProfitIqd,
  hasCostBasis,
  onOrderUpdated,
}) => {
  const safeDefaultRate = defaultExchangeRate >= 1 ? defaultExchangeRate : 1500;
  const [drafts, setDrafts] = useState<DraftExpenseCard[]>([]);
  const [editing, setEditing] = useState<EditingExpenseState | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [panelError, setPanelError] = useState('');
  const [panelSuccess, setPanelSuccess] = useState('');
  const [showAudit, setShowAudit] = useState(false);

  if (!isSuperAdmin || linkedOrders.length === 0) {
    return null;
  }

  const allAuditEntries: OrderExpenseAuditEntry[] = linkedOrders
    .flatMap((ord) => (Array.isArray(ord.additionalExpensesAudit) ? ord.additionalExpensesAudit : []))
    .sort((a, b) => new Date(b.performedAt || 0).getTime() - new Date(a.performedAt || 0).getTime());

  const handleAddDraft = (orderId: string) => {
    setPanelError('');
    setPanelSuccess('');
    const rand = Math.random().toString(36).slice(2, 8);
    const tempId = `draft-${Date.now()}-${rand}`;
    setDrafts((prev) => [
      ...prev,
      {
        tempId,
        orderId,
        clientRequestId: `exp-req-${Date.now().toString(36)}-${rand}`,
        monetary: createMonetaryState(undefined, undefined, safeDefaultRate, 'USD', 4),
        note: '',
        saving: false,
        error: '',
      },
    ]);
  };

  const updateDraft = (tempId: string, updater: (d: DraftExpenseCard) => DraftExpenseCard) => {
    setDrafts((prev) => prev.map((d) => (d.tempId === tempId ? updater(d) : d)));
  };

  const removeDraft = (tempId: string) => {
    setDrafts((prev) => prev.filter((d) => d.tempId !== tempId));
  };

  const handleSaveDraft = async (draft: DraftExpenseCard) => {
    if (draft.saving) return;
    const valErr = validateMonetarySection('Additional Expense', draft.monetary, true);
    if (valErr) {
      updateDraft(draft.tempId, (d) => ({ ...d, error: valErr }));
      return;
    }

    const rate = parseValidRate(draft.monetary.exchangeRate);
    const usdNum = parseMonetaryNumber(draft.monetary.usd);
    const iqdNum = Math.round(parseMonetaryNumber(draft.monetary.iqd));

    updateDraft(draft.tempId, (d) => ({ ...d, saving: true, error: '' }));
    setPanelError('');
    setPanelSuccess('');
    try {
      const res = await orderApi.addOrderExpense(draft.orderId, {
        amountUsd: draft.monetary.sourceCurrency === 'USD' ? usdNum : Math.round((iqdNum / rate) * 1_000_000) / 1_000_000,
        amountIqd: draft.monetary.sourceCurrency === 'IQD' ? iqdNum : Math.round(usdNum * rate),
        exchangeRate: rate,
        sourceCurrency: draft.monetary.sourceCurrency,
        note: draft.note.trim(),
        clientRequestId: draft.clientRequestId,
      });
      if (res.order) onOrderUpdated(res.order);
      removeDraft(draft.tempId);
      setPanelSuccess(`Additional expense saved for ${draft.orderId}.`);
      setTimeout(() => setPanelSuccess(''), 4000);
    } catch (err: any) {
      updateDraft(draft.tempId, (d) => ({
        ...d,
        saving: false,
        error: err?.message || 'Failed to save additional expense.',
      }));
    }
  };

  const startEditExpense = (ord: AdminOrder, exp: OrderAdditionalExpense) => {
    setPanelError('');
    setPanelSuccess('');
    setEditing({
      expenseId: exp.id,
      orderId: ord.orderId,
      monetary: createMonetaryState(
        exp.amountUsd,
        exp.amountIqd,
        exp.exchangeRate || safeDefaultRate,
        exp.sourceCurrency || 'USD',
        4
      ),
      note: exp.note || '',
      saving: false,
      error: '',
    });
  };

  const handleSaveEdit = async () => {
    if (!editing || editing.saving) return;
    const valErr = validateMonetarySection('Additional Expense', editing.monetary, true);
    if (valErr) {
      setEditing((prev) => (prev ? { ...prev, error: valErr } : null));
      return;
    }

    const rate = parseValidRate(editing.monetary.exchangeRate);
    const usdNum = parseMonetaryNumber(editing.monetary.usd);
    const iqdNum = Math.round(parseMonetaryNumber(editing.monetary.iqd));

    setEditing((prev) => (prev ? { ...prev, saving: true, error: '' } : null));
    setPanelError('');
    setPanelSuccess('');
    try {
      const res = await orderApi.updateOrderExpense(editing.orderId, editing.expenseId, {
        amountUsd:
          editing.monetary.sourceCurrency === 'USD'
            ? usdNum
            : Math.round((iqdNum / rate) * 1_000_000) / 1_000_000,
        amountIqd: editing.monetary.sourceCurrency === 'IQD' ? iqdNum : Math.round(usdNum * rate),
        exchangeRate: rate,
        sourceCurrency: editing.monetary.sourceCurrency,
        note: editing.note.trim(),
      });
      if (res.order) onOrderUpdated(res.order);
      setEditing(null);
      setPanelSuccess(`Additional expense updated for ${editing.orderId}.`);
      setTimeout(() => setPanelSuccess(''), 4000);
    } catch (err: any) {
      setEditing((prev) =>
        prev ? { ...prev, saving: false, error: err?.message || 'Failed to update expense.' } : null
      );
    }
  };

  const handleDeleteExpense = async (orderId: string, exp: OrderAdditionalExpense) => {
    if (deletingId) return;
    setDeletingId(exp.id);
    setPanelError('');
    setPanelSuccess('');
    try {
      const res = await orderApi.deleteOrderExpense(orderId, exp.id);
      if (res.order) onOrderUpdated(res.order);
      if (editing?.expenseId === exp.id) setEditing(null);
      setPanelSuccess(`Additional expense deleted from ${orderId}.`);
      setTimeout(() => setPanelSuccess(''), 4000);
    } catch (err: any) {
      setPanelError(err?.message || 'Failed to delete additional expense.');
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4 sm:p-5 space-y-4 print:hidden">
      {/* Header + Combined Summary Strip */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-3 border-b border-slate-200">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <Receipt className="w-5 h-5 text-[#711612]" />
            <h3 className="text-base font-bold text-slate-800">
              Additional Expenses (Internal Admin Only)
            </h3>
            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-red-50 text-[#711612] border border-[#711612]/20 uppercase tracking-wider">
              Excluded from Customer Invoice
            </span>
          </div>
          <p className="text-xs text-slate-500 mt-1">
            Add dual-currency order expenses (USD &amp; IQD) with independent manual exchange rates. Updates actual cost and net profit automatically without changing customer selling prices.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="px-3 py-2 rounded-lg bg-amber-50 border border-[#D4AF37]/50 text-xs">
            <span className="text-[10px] font-bold uppercase text-slate-500 block">
              Total Additional Expenses
            </span>
            <span className="font-mono font-extrabold text-[#711612] text-sm">
              {fmtUsd(totalAdditionalExpensesUsd)}
            </span>
            <span className="text-[11px] font-mono text-slate-600 ml-1.5">
              ({fmtIqd(totalAdditionalExpensesIqd)})
            </span>
          </div>

          <div
            className={`px-3 py-2 rounded-lg border text-xs ${
              updatedNetProfitUsd >= 0
                ? 'bg-emerald-50/70 border-emerald-200'
                : 'bg-red-50 border-red-200'
            }`}
          >
            <span className="text-[10px] font-bold uppercase text-slate-500 block">
              Updated Net Profit
            </span>
            <span
              className={`font-mono font-extrabold text-sm ${
                !hasCostBasis
                  ? 'text-slate-600'
                  : updatedNetProfitUsd >= 0
                    ? 'text-emerald-800'
                    : 'text-red-700'
              }`}
            >
              {hasCostBasis ? fmtUsd(updatedNetProfitUsd) : 'N/A'}
            </span>
            {hasCostBasis && (
              <span className="text-[11px] font-mono text-slate-600 ml-1.5">
                ({fmtIqd(updatedNetProfitIqd)})
              </span>
            )}
          </div>
        </div>
      </div>

      {panelError && (
        <div role="alert" className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-700 text-xs font-semibold flex items-center gap-2">
          <AlertCircle className="w-4 h-4 flex-shrink-0" />
          <span>{panelError}</span>
        </div>
      )}
      {panelSuccess && (
        <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 flex-shrink-0" />
          <span>{panelSuccess}</span>
        </div>
      )}

      {/* Per-Order Additional Expenses Sections */}
      <div className="space-y-4">
        {linkedOrders.map((ord) => {
          const savedExpenses: OrderAdditionalExpense[] = Array.isArray(ord.additionalExpenses)
            ? ord.additionalExpenses
            : [];
          const orderDrafts = drafts.filter((d) => d.orderId === ord.orderId);
          const ordExpUsd = savedExpenses.reduce((s, e) => s + (Number(e.amountUsd) || 0), 0);
          const ordExpIqd = Math.round(savedExpenses.reduce((s, e) => s + (Number(e.amountIqd) || 0), 0));

          return (
            <div
              key={ord.orderId}
              className="rounded-xl border border-slate-200 bg-slate-50/60 p-4 space-y-3"
            >
              {/* Order Header + Plus (+) Button */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="px-2.5 py-0.5 rounded-md bg-[#711612] text-white text-xs font-mono font-bold">
                    {ord.orderId}
                  </span>
                  <span className="text-xs font-bold text-slate-800 truncate max-w-[260px]" title={ord.productName}>
                    {ord.productName}
                  </span>
                  <span className="text-[11px] font-mono text-slate-500">
                    ({savedExpenses.length} {savedExpenses.length === 1 ? 'expense' : 'expenses'} ·{' '}
                    <strong className="text-[#711612]">{fmtUsd(ordExpUsd)}</strong> / {fmtIqd(ordExpIqd)})
                  </span>
                </div>

                <button
                  type="button"
                  data-testid={`add-expense-btn-${ord.orderId}`}
                  onClick={() => handleAddDraft(ord.orderId)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#711612] hover:bg-[#57100d] text-white text-xs font-bold shadow-sm border border-[#D4AF37]/40 transition active:scale-95"
                  title={`Add additional expense to ${ord.orderId}`}
                >
                  <Plus className="w-4 h-4" />
                  <span>Add Expense</span>
                </button>
              </div>

              {/* Saved Expenses for this Order */}
              {savedExpenses.length > 0 && (
                <div className="space-y-2.5">
                  {savedExpenses.map((exp, idx) => {
                    const isEditingThis = editing?.expenseId === exp.id;
                    if (isEditingThis && editing) {
                      return (
                        <div
                          key={exp.id}
                          className="rounded-lg border-2 border-[#711612]/40 bg-white p-3.5 space-y-3 shadow-sm"
                        >
                          <DualCurrencyPriceInput
                            idPrefix={`edit-exp-${exp.id}`}
                            sectionTitle={`Expense #${idx + 1} (${ord.orderId})`}
                            usdLabel="Expense ($)"
                            iqdLabel="Expense (IQD)"
                            value={editing.monetary}
                            onChange={(next) =>
                              setEditing((prev) => (prev ? { ...prev, monetary: next, error: '' } : null))
                            }
                            required
                            usdPrecision={4}
                            accentClass="border-[#D4AF37]/50 bg-amber-50/30"
                          />

                          <div>
                            <label className="block text-xs font-bold text-slate-700 mb-1">
                              Note <span className="text-[10px] text-slate-400 font-normal">(Optional)</span>
                            </label>
                            <input
                              type="text"
                              value={editing.note}
                              onChange={(e) =>
                                setEditing((prev) => (prev ? { ...prev, note: e.target.value } : null))
                              }
                              placeholder="e.g. Taxi, Delivery, Customs handling..."
                              className="w-full text-xs border border-slate-300 rounded-md py-2 px-3 focus:border-[#711612] bg-white"
                            />
                          </div>

                          {editing.error && (
                            <p className="text-xs font-semibold text-red-600">{editing.error}</p>
                          )}

                          <div className="flex items-center justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => setEditing(null)}
                              disabled={editing.saving}
                              className="px-3 py-1.5 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold inline-flex items-center gap-1"
                            >
                              <X className="w-3.5 h-3.5" />
                              <span>Cancel</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleSaveEdit()}
                              disabled={editing.saving}
                              className="px-3.5 py-1.5 rounded-md bg-[#711612] hover:bg-[#57100d] text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-60"
                            >
                              {editing.saving ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Save className="w-3.5 h-3.5" />
                              )}
                              <span>Save</span>
                            </button>
                          </div>
                        </div>
                      );
                    }

                    return (
                      <div
                        key={exp.id}
                        className="rounded-lg border border-slate-200 bg-white p-3.5 shadow-2xs space-y-2"
                      >
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2 border-b border-slate-100">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-xs font-extrabold text-slate-800 uppercase tracking-wider">
                              Expense #{idx + 1}
                            </span>
                            <span className="text-[10px] font-mono text-slate-400">{exp.id}</span>
                          </div>
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-[11px] font-mono font-bold text-slate-600 bg-slate-100 px-2 py-0.5 rounded border border-slate-200">
                              1 USD = {(exp.exchangeRate || safeDefaultRate).toLocaleString('en-US')} IQD
                            </span>
                            <button
                              type="button"
                              onClick={() => startEditExpense(ord, exp)}
                              className="px-2.5 py-1 rounded-md bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 text-[11px] font-bold inline-flex items-center gap-1 transition"
                            >
                              <Edit3 className="w-3 h-3" />
                              <span>Edit</span>
                            </button>
                            <button
                              type="button"
                              disabled={deletingId === exp.id}
                              onClick={() => void handleDeleteExpense(ord.orderId, exp)}
                              className="px-2.5 py-1 rounded-md bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 text-[11px] font-bold inline-flex items-center gap-1 transition disabled:opacity-50"
                            >
                              {deletingId === exp.id ? (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              ) : (
                                <Trash2 className="w-3 h-3" />
                              )}
                              <span>Delete</span>
                            </button>
                          </div>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                          <div className="bg-slate-50 px-3 py-2 rounded-md border border-slate-200">
                            <span className="text-[10px] font-bold uppercase text-slate-400 block">
                              Expense ($)
                            </span>
                            <span className="font-mono font-extrabold text-[#711612] text-sm">
                              {fmtUsdPrecise(exp.amountUsd)}
                            </span>
                          </div>
                          <div className="bg-slate-50 px-3 py-2 rounded-md border border-slate-200">
                            <span className="text-[10px] font-bold uppercase text-slate-400 block">
                              Expense (IQD)
                            </span>
                            <span className="font-mono font-extrabold text-slate-800 text-sm">
                              {fmtIqd(exp.amountIqd)}
                            </span>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 pt-1">
                          <div dir="auto" className="text-slate-700">
                            <strong>Note:</strong> {exp.note ? exp.note : '—'}
                          </div>
                          <div className="text-[10px] text-slate-400">
                            By {exp.createdBy} · {fmtDateTime(exp.updatedAt || exp.createdAt)}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* New Unsaved Draft Expense Cards */}
              {orderDrafts.map((draft, dIdx) => {
                const displayNumber = savedExpenses.length + dIdx + 1;
                return (
                  <div
                    key={draft.tempId}
                    className="rounded-lg border-2 border-dashed border-[#D4AF37] bg-white p-3.5 space-y-3 shadow-sm"
                  >
                    <DualCurrencyPriceInput
                      idPrefix={`draft-exp-${draft.tempId}`}
                      sectionTitle={`Expense #${displayNumber} (${ord.orderId})`}
                      usdLabel="Expense ($)"
                      iqdLabel="Expense (IQD)"
                      value={draft.monetary}
                      onChange={(next) =>
                        updateDraft(draft.tempId, (d) => ({ ...d, monetary: next, error: '' }))
                      }
                      required
                      usdPrecision={4}
                      accentClass="border-[#D4AF37]/50 bg-amber-50/30"
                    />

                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1">
                        Note <span className="text-[10px] text-slate-400 font-normal">(Optional)</span>
                      </label>
                      <input
                        type="text"
                        value={draft.note}
                        onChange={(e) =>
                          updateDraft(draft.tempId, (d) => ({ ...d, note: e.target.value }))
                        }
                        placeholder="e.g. Taxi, Delivery, Customs handling..."
                        className="w-full text-xs border border-slate-300 rounded-md py-2 px-3 focus:border-[#711612] bg-white"
                      />
                    </div>

                    {draft.error && (
                      <p className="text-xs font-semibold text-red-600">{draft.error}</p>
                    )}

                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => removeDraft(draft.tempId)}
                        disabled={draft.saving}
                        className="px-3 py-1.5 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold inline-flex items-center gap-1"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Cancel</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleSaveDraft(draft)}
                        disabled={draft.saving}
                        className="px-4 py-1.5 rounded-md bg-[#711612] hover:bg-[#57100d] text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-sm disabled:opacity-60"
                      >
                        {draft.saving ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Save className="w-3.5 h-3.5" />
                        )}
                        <span>Save</span>
                      </button>
                    </div>
                  </div>
                );
              })}

              {savedExpenses.length === 0 && orderDrafts.length === 0 && (
                <div className="text-xs text-slate-400 italic">
                  No additional expenses recorded for {ord.orderId}. Click <strong>+ Add Expense</strong> to add one.
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Collapsible Audit History */}
      {allAuditEntries.length > 0 && (
        <div className="pt-2 border-t border-slate-200">
          <button
            type="button"
            onClick={() => setShowAudit((v) => !v)}
            className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-600 hover:text-[#711612] transition"
          >
            <History className="w-3.5 h-3.5" />
            <span>Additional Expenses Audit History ({allAuditEntries.length})</span>
            {showAudit ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>

          {showAudit && (
            <div className="mt-2.5 max-h-48 overflow-y-auto divide-y divide-slate-100 border border-slate-200 rounded-lg text-xs">
              {allAuditEntries.map((a) => (
                <div key={a.id} className="px-3 py-2 bg-slate-50/50 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span
                      className={`px-1.5 py-0.5 rounded text-[10px] font-bold uppercase ${
                        a.action === 'created'
                          ? 'bg-emerald-100 text-emerald-800'
                          : a.action === 'updated'
                            ? 'bg-amber-100 text-amber-800'
                            : 'bg-red-100 text-red-700'
                      }`}
                    >
                      {a.action}
                    </span>
                    <span className="font-mono font-bold text-slate-700">{a.orderId}</span>
                    <span className="font-mono font-bold text-[#711612]">
                      {fmtUsdPrecise(a.amountUsd)} / {fmtIqd(a.amountIqd)}
                    </span>
                    <span className="text-[11px] font-mono text-slate-500">
                      @ {a.exchangeRate.toLocaleString('en-US')}
                    </span>
                    {a.note && (
                      <span dir="auto" className="text-slate-600">
                        — {a.note}
                      </span>
                    )}
                  </div>
                  <span className="text-[10px] text-slate-400">
                    {a.performedBy} · {fmtDateTime(a.performedAt)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
