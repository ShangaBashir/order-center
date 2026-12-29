import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Bell,
  CheckCircle2,
  Clock,
  Phone,
  RefreshCw,
  Send,
  User,
  X,
} from 'lucide-react';
import { membersApi } from '../api/membersApi';
import { MemberOrder, MemberOrderReminderInfo } from '../types';
import { formatDateTime } from '../utils/formatters';

interface MemberOrderReminderModalProps {
  order: MemberOrder | null;
  onClose: () => void;
  onSent?: () => void;
}

export const MemberOrderReminderModal: React.FC<MemberOrderReminderModalProps> = ({
  order,
  onClose,
  onSent,
}) => {
  const [info, setInfo] = useState<MemberOrderReminderInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [customMessage, setCustomMessage] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const clientReqIdRef = useRef<string>('');

  useEffect(() => {
    if (!order) return;
    let active = true;
    setLoading(true);
    setError('');
    setSuccess('');
    setCustomMessage('');
    clientReqIdRef.current = `rem_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

    membersApi
      .getOrderReminderInfo(order._id || order.orderCode)
      .then((data) => {
        if (!active) return;
        setInfo(data);
      })
      .catch((err: any) => {
        if (!active) return;
        setError(err?.message || 'Failed to load reminder details.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [order]);

  const previewText = useMemo(() => {
    if (!info?.messagePreview) return '';
    const trimmed = customMessage.trim();
    if (!trimmed) return info.messagePreview;
    const marker = '\nPlease complete the task as soon as possible';
    const idx = info.messagePreview.indexOf(marker);
    const block = `\n*Message from Admin:*\n${trimmed}\n`;
    if (idx !== -1) {
      return info.messagePreview.slice(0, idx) + block + info.messagePreview.slice(idx);
    }
    return `${info.messagePreview}\n${block}`;
  }, [info, customMessage]);

  if (!order) return null;

  const handleSend = async () => {
    if (!info || sending || !info.canSendNow) return;
    setSending(true);
    setError('');
    setSuccess('');
    try {
      const res = await membersApi.sendOrderReminder(order._id || order.orderCode, {
        customMessage: customMessage.trim() || undefined,
        clientRequestId: clientReqIdRef.current,
      });
      setSuccess(res.message || 'Reminder sent via WhatsApp.');
      onSent?.();
      const refreshed = await membersApi.getOrderReminderInfo(order._id || order.orderCode).catch(() => null);
      if (refreshed) setInfo(refreshed);
    } catch (err: any) {
      setError(err?.message || 'Could not send WhatsApp reminder.');
      onSent?.();
    } finally {
      setSending(false);
    }
  };

  const cooldownMin = info?.cooldownRemainingSeconds
    ? Math.ceil(info.cooldownRemainingSeconds / 60)
    : 0;

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-black/65 backdrop-blur-sm overflow-y-auto"
      onClick={() => { if (!sending) onClose(); }}
      data-testid="member-order-reminder-modal"
    >
      <div
        className="bg-white rounded-2xl shadow-2xl w-full max-w-lg overflow-hidden border border-slate-200 my-6"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="bg-amber-50 border-b border-amber-200 px-5 py-3.5 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <span className="p-2 rounded-xl bg-amber-100 border border-amber-300 text-amber-700">
              <Bell className="w-4 h-4" />
            </span>
            <div>
              <h3 className="text-sm font-extrabold text-slate-900">Send Task Reminder</h3>
              <div className="text-[11px] font-mono font-bold text-[#711612]">{order.orderCode}</div>
            </div>
          </div>
          <button
            type="button"
            disabled={sending}
            onClick={onClose}
            aria-label="Close reminder dialog"
            className="p-1.5 rounded-lg text-slate-500 hover:bg-amber-100 disabled:opacity-50"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 text-xs max-h-[75vh] overflow-y-auto">
          {loading ? (
            <div className="py-10 flex flex-col items-center gap-2 text-slate-500">
              <RefreshCw className="w-5 h-5 animate-spin text-amber-600" />
              <span>Preparing reminder preview...</span>
            </div>
          ) : (
            <>
              {error && (
                <div role="alert" className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 font-semibold flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" />
                  <span>{error}</span>
                </div>
              )}

              {success && (
                <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 font-semibold flex items-start gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 flex-shrink-0 mt-0.5" />
                  <span>{success}</span>
                </div>
              )}

              {info && (
                <>
                  {/* Member & Task Summary */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                    <div className="flex items-center gap-2">
                      <User className="w-3.5 h-3.5 text-slate-400 flex-shrink-0" />
                      <div className="min-w-0">
                        <div className="text-[10px] uppercase font-bold text-slate-400">Member</div>
                        <div className="font-bold text-slate-900 truncate">{info.member.name}</div>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <Phone className="w-3.5 h-3.5 text-slate-400 flex-shrink-0" />
                      <div className="min-w-0">
                        <div className="text-[10px] uppercase font-bold text-slate-400">WhatsApp Number</div>
                        <div dir="ltr" className={`font-mono font-bold truncate ${info.member.phoneValid ? 'text-emerald-700' : 'text-red-600'}`}>
                          {info.member.phone || 'Not registered'}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <Clock className="w-3.5 h-3.5 text-amber-600 flex-shrink-0" />
                      <div className="min-w-0">
                        <div className="text-[10px] uppercase font-bold text-slate-400">Elapsed Time</div>
                        <div className="font-bold text-amber-800 truncate">{info.elapsedTime}</div>
                      </div>
                    </div>
                    <div className="min-w-0">
                      <div className="text-[10px] uppercase font-bold text-slate-400">Product</div>
                      <div dir="auto" className="font-semibold text-slate-800 truncate">
                        {info.productName || 'Order Request'}{info.quantity > 1 ? ` (Qty: ${info.quantity})` : ''}
                      </div>
                    </div>
                  </div>

                  {!info.member.phoneValid && (
                    <div className="p-2.5 rounded-lg bg-red-50 border border-red-200 text-red-700 font-semibold">
                      {info.member.phoneError || 'Valid WhatsApp number required.'}
                    </div>
                  )}

                  {cooldownMin > 0 && (
                    <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-300 text-amber-900 font-semibold">
                      Cooldown active ({info.cooldownMinutes} min policy). You can send another reminder in ~{cooldownMin} minute{cooldownMin === 1 ? '' : 's'}.
                    </div>
                  )}

                  {info.lastReminderAt && (
                    <div className="text-[11px] text-slate-500">
                      Reminders sent: <span className="font-bold text-slate-800">{info.totalRemindersSent}</span> · Last: {formatDateTime(info.lastReminderAt)}
                      {info.lastReminderByName ? ` by ${info.lastReminderByName}` : ''}
                    </div>
                  )}

                  {/* Optional Custom Message */}
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">
                      Optional Custom Message <span className="font-normal text-slate-400">(included in reminder)</span>
                    </label>
                    <textarea
                      rows={2}
                      maxLength={800}
                      value={customMessage}
                      onChange={(e) => setCustomMessage(e.target.value)}
                      placeholder="e.g., Please share supplier quote before 5 PM today..."
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:border-amber-500 focus:ring-1 focus:ring-amber-500"
                    />
                  </div>

                  {/* Live WhatsApp Message Preview */}
                  <div>
                    <div className="font-bold text-slate-700 mb-1">WhatsApp Message Preview</div>
                    <pre
                      dir="auto"
                      data-testid="reminder-message-preview"
                      className="p-3 rounded-xl bg-emerald-50/70 border border-emerald-200 text-[11px] text-slate-800 whitespace-pre-wrap font-sans leading-relaxed max-h-52 overflow-y-auto"
                    >
                      {previewText}
                    </pre>
                  </div>
                </>
              )}
            </>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
          <button
            type="button"
            disabled={sending}
            onClick={onClose}
            className="px-4 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-bold disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={loading || sending || !info?.canSendNow || Boolean(success)}
            onClick={handleSend}
            data-testid="confirm-send-reminder-btn"
            className="px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold shadow flex items-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed transition"
          >
            {sending ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
            <span>{sending ? 'Sending...' : success ? 'Sent' : 'Send Reminder'}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
