import React, { useState, useEffect } from 'react';
import { Plus, Trash2, Truck, X, RefreshCw, AlertCircle, CheckCircle2 } from 'lucide-react';
import { useSettings } from '../context/SettingsContext';
import { ConfirmModal } from './ConfirmModal';

interface ShippingMethodManagerPanelProps {
  onAdded?: (name: string) => void;
  onRemoved?: (name: string) => void;
  compact?: boolean;
}

export const ShippingMethodManagerPanel: React.FC<ShippingMethodManagerPanelProps> = ({
  onAdded,
  onRemoved,
  compact = false,
}) => {
  const { shippingMethods, addShippingMethod, removeShippingMethod, refreshShippingMethods } = useSettings();
  const [newName, setNewName] = useState('');
  const [adding, setAdding] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  useEffect(() => {
    refreshShippingMethods().catch(() => {});
  }, [refreshShippingMethods]);

  const handleAdd = async () => {
    const trimmed = newName.trim().replace(/\s+/g, ' ');
    setError(null);
    setSuccess(null);
    if (!trimmed) {
      setError('Please enter a shipping method name.');
      return;
    }
    if (shippingMethods.some(m => m.toLowerCase() === trimmed.toLowerCase())) {
      setError(`"${trimmed}" is already in the list.`);
      return;
    }

    setAdding(true);
    try {
      await addShippingMethod(trimmed);
      setNewName('');
      setSuccess(`Added "${trimmed}".`);
      onAdded?.(trimmed);
      setTimeout(() => setSuccess(null), 3000);
    } catch (err: any) {
      setError(err?.message || 'Could not add shipping method.');
    } finally {
      setAdding(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!pendingDelete) return;
    const methodName = pendingDelete;
    setError(null);
    setSuccess(null);
    setDeleting(true);
    try {
      await removeShippingMethod(methodName);
      setPendingDelete(null);
      setSuccess(`Removed "${methodName}".`);
      onRemoved?.(methodName);
      setTimeout(() => setSuccess(null), 3000);
    } catch (err: any) {
      setError(err?.message || 'Could not remove shipping method.');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-4">
      {error && (
        <div role="alert" className="p-2.5 rounded-md bg-red-50 border border-red-200 text-red-700 text-xs font-semibold flex items-center gap-2">
          <AlertCircle className="w-4 h-4 flex-shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {success && (
        <div className="p-2.5 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 flex-shrink-0" />
          <span>{success}</span>
        </div>
      )}

      {/* Add new shipping method row (no nested <form> so it works safely alongside order forms) */}
      <div className="flex gap-2">
        <input
          type="text"
          data-testid="new-shipping-method-input"
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              handleAdd();
            }
          }}
          placeholder="e.g. Fast Air VIP, Sea Cargo, DHL Express"
          maxLength={80}
          className="flex-1 text-sm border border-slate-300 rounded-md py-2 px-3 bg-white focus:border-[#711612] shadow-sm"
        />
        <button
          type="button"
          data-testid="add-shipping-method-btn"
          disabled={adding || !newName.trim()}
          onClick={handleAdd}
          className="px-4 py-2 bg-[#711612] hover:bg-[#57100d] text-white text-xs font-bold rounded-md shadow flex items-center gap-1.5 transition disabled:opacity-50 whitespace-nowrap"
        >
          {adding ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
          <span>Add Method</span>
        </button>
      </div>

      {/* Existing methods list */}
      <div className={`border border-slate-200 rounded-lg divide-y divide-slate-100 bg-white overflow-y-auto ${compact ? 'max-h-60' : 'max-h-80'}`}>
        {shippingMethods.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-400">
            No shipping methods configured yet. Add one above to use it in orders.
          </div>
        ) : (
          shippingMethods.map((method) => (
            <div
              key={method}
              data-testid="shipping-method-item"
              className="px-3.5 py-2.5 flex items-center justify-between gap-3 hover:bg-slate-50/70 transition"
            >
              <div className="flex items-center gap-2 min-w-0">
                <Truck className="w-3.5 h-3.5 text-[#711612] flex-shrink-0" />
                <span className="text-sm font-medium text-slate-800 truncate">{method}</span>
              </div>
              <button
                type="button"
                disabled={deleting}
                onClick={() => setPendingDelete(method)}
                aria-label={`Remove ${method}`}
                title={`Remove ${method}`}
                className="px-2.5 py-1.5 rounded-md text-xs font-semibold text-red-600 hover:bg-red-50 border border-transparent hover:border-red-200 flex items-center gap-1 transition disabled:opacity-50"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Remove</span>
              </button>
            </div>
          ))
        )}
      </div>

      {/* Delete Confirmation Modal */}
      <div onClick={(e) => e.stopPropagation()}>
        <ConfirmModal
          isOpen={!!pendingDelete}
          title="Delete Shipping Method"
          message={
            pendingDelete
              ? `Are you sure you want to delete "${pendingDelete}"? It will be removed from the available shipping methods list.`
              : ''
          }
          confirmText="Yes, Delete"
          cancelText="Cancel"
          type="danger"
          isLoading={deleting}
          onConfirm={handleConfirmDelete}
          onCancel={() => {
            if (!deleting) setPendingDelete(null);
          }}
        />
      </div>
    </div>
  );
};

interface ShippingMethodManagerModalProps {
  isOpen: boolean;
  onClose: () => void;
  onAdded?: (name: string) => void;
  onRemoved?: (name: string) => void;
}

export const ShippingMethodManagerModal: React.FC<ShippingMethodManagerModalProps> = ({
  isOpen,
  onClose,
  onAdded,
  onRemoved,
}) => {
  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-fade-in"
      onClick={onClose}
    >
      <div
        className="relative bg-white rounded-lg shadow-2xl max-w-lg w-full overflow-hidden border border-slate-200"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="bg-[#711612] text-white px-5 py-4 flex items-center justify-between border-b border-[#D4AF37]/30">
          <div className="flex items-center gap-2.5">
            <Truck className="w-4 h-4 text-[#D4AF37]" />
            <div>
              <h3 className="font-bold text-sm">Manage Shipping Methods</h3>
              <p className="text-[11px] text-white/75">Changes reflect immediately in the Add Order form.</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="p-1.5 rounded hover:bg-white/10 text-white/80 hover:text-white transition"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 bg-slate-50/40">
          <ShippingMethodManagerPanel onAdded={onAdded} onRemoved={onRemoved} compact />
        </div>

        <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-bold bg-[#711612] hover:bg-[#57100d] text-white rounded-md shadow transition"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
