import React, { useEffect, useRef, useState } from 'react';
import { AlertCircle, RefreshCw, X } from 'lucide-react';
import { whatsappApi, LinkedWhatsAppStatus } from '../api';

export const WhatsAppIcon: React.FC<{ className?: string }> = ({ className = 'w-4 h-4' }) => (
  <svg viewBox="0 0 32 32" fill="currentColor" className={className} aria-hidden="true">
    <path d="M16.004 2.667C8.65 2.667 2.667 8.65 2.667 16c0 2.353.614 4.651 1.781 6.676L2.667 29.333l6.835-1.792A13.28 13.28 0 0 0 16.004 29.333C23.358 29.333 29.333 23.35 29.333 16S23.358 2.667 16.004 2.667zm0 24.426a11.08 11.08 0 0 1-5.647-1.547l-.405-.24-4.057 1.064 1.083-3.956-.264-.42a11.073 11.073 0 0 1-1.7-5.994c0-6.112 4.974-11.087 11.09-11.087 2.961 0 5.745 1.154 7.838 3.249a11.01 11.01 0 0 1 3.248 7.838c0 6.115-4.976 11.093-11.086 11.093zm6.085-8.308c-.334-.167-1.974-.974-2.28-1.085-.305-.111-.528-.167-.751.167-.222.333-.862 1.085-1.057 1.307-.194.222-.389.25-.722.083-.334-.167-1.409-.519-2.683-1.655-.992-.885-1.662-1.978-1.856-2.312-.195-.333-.021-.514.146-.68.15-.149.334-.389.5-.583.167-.195.223-.334.334-.556.111-.223.056-.417-.028-.584-.083-.167-.751-1.807-1.029-2.474-.271-.65-.546-.562-.751-.573l-.639-.011c-.223 0-.584.084-.89.417-.306.334-1.168 1.14-1.168 2.78 0 1.64 1.196 3.225 1.363 3.448.167.222 2.353 3.593 5.701 5.039.797.344 1.419.55 1.903.703.8.254 1.528.218 2.103.132.642-.096 1.974-.807 2.253-1.586.278-.779.278-1.446.195-1.586-.084-.139-.306-.222-.64-.389z" />
  </svg>
);

interface WhatsAppConnectModalProps {
  isOpen: boolean;
  pendingNote?: string;
  onClose: () => void;
  onConnected: (status: LinkedWhatsAppStatus) => void;
}

export const WhatsAppConnectModal: React.FC<WhatsAppConnectModalProps> = ({
  isOpen,
  pendingNote,
  onClose,
  onConnected,
}) => {
  const [waStatus, setWaStatus] = useState<LinkedWhatsAppStatus | null>(null);
  const [mode, setMode] = useState<'qr' | 'pairing'>('qr');
  const [phoneInput, setPhoneInput] = useState('+964 751 194 6651');
  const [busy, setBusy] = useState(false);
  const [localError, setLocalError] = useState('');
  const notifiedRef = useRef(false);

  const startConnect = async (nextMode: 'qr' | 'pairing', forceNew = false) => {
    setMode(nextMode);
    setBusy(true);
    setLocalError('');
    try {
      const res = await whatsappApi.connect({
        mode: nextMode,
        phoneNumber: phoneInput,
        forceNew,
      });
      if (res?.linkedDevice) {
        setWaStatus(res.linkedDevice);
      }
    } catch (err: any) {
      setLocalError(err?.message || 'Could not start WhatsApp connection.');
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (!isOpen) {
      notifiedRef.current = false;
      return;
    }
    void startConnect('qr', false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const timer = setInterval(async () => {
      try {
        const res = await whatsappApi.getStatus();
        if (res?.linkedDevice) {
          setWaStatus(res.linkedDevice);
        }
      } catch {}
    }, 2000);
    return () => clearInterval(timer);
  }, [isOpen]);

  useEffect(() => {
    if (isOpen && waStatus?.connected && !notifiedRef.current) {
      notifiedRef.current = true;
      onConnected(waStatus);
    }
  }, [isOpen, waStatus, onConnected]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="bg-white rounded-2xl shadow-2xl border border-slate-200 max-w-md w-full p-6 space-y-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-xl bg-[#25D366]/15 text-[#128C7E] flex items-center justify-center border border-[#25D366]/30 flex-shrink-0">
              <WhatsAppIcon className="w-6 h-6" />
            </div>
            <div>
              <h4 className="text-base font-black text-slate-900">Connect Your WhatsApp</h4>
              <p className="text-xs text-slate-500">
                Link your number (+964 751 194 6651) to send messages directly.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {pendingNote && (
          <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 font-semibold">
            {pendingNote}
          </div>
        )}

        <div className="grid grid-cols-2 gap-1.5 p-1 bg-slate-100 rounded-xl text-xs font-bold">
          <button
            type="button"
            disabled={busy}
            onClick={() => startConnect('qr', false)}
            className={`py-2 px-3 rounded-lg transition ${
              mode === 'qr' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            Scan QR Code
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => startConnect('pairing', true)}
            className={`py-2 px-3 rounded-lg transition ${
              mode === 'pairing' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            Phone Pairing Code
          </button>
        </div>

        {mode === 'qr' ? (
          <div className="flex flex-col items-center justify-center space-y-3 py-2">
            {waStatus?.qrDataUrl ? (
              <div className="p-3 bg-white rounded-2xl border-2 border-[#25D366]/40 shadow-sm">
                <img src={waStatus.qrDataUrl} alt="WhatsApp Link QR Code" className="w-56 h-56 object-contain" />
              </div>
            ) : (
              <div className="w-56 h-56 rounded-2xl bg-slate-50 border border-dashed border-slate-300 flex flex-col items-center justify-center gap-2 text-slate-500 text-xs">
                <RefreshCw className="w-6 h-6 animate-spin text-[#128C7E]" />
                <span>Generating WhatsApp QR code...</span>
              </div>
            )}
            <ol className="text-xs text-slate-600 space-y-1 bg-slate-50 border border-slate-200 rounded-xl p-3.5 w-full list-decimal list-inside">
              <li>Open <strong>WhatsApp</strong> on your phone (<strong>+964 751 194 6651</strong>)</li>
              <li>Tap <strong>Menu (⋮)</strong> or <strong>Settings</strong> → <strong>Linked Devices</strong></li>
              <li>Tap <strong>Link a Device</strong> and scan the QR code above</li>
            </ol>
          </div>
        ) : (
          <div className="space-y-3 py-1">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Your WhatsApp Phone Number (with country code)
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={phoneInput}
                  onChange={(e) => setPhoneInput(e.target.value)}
                  placeholder="+964 751 194 6651"
                  className="flex-1 px-3 py-2 text-xs font-mono font-bold border border-slate-300 rounded-lg focus:border-[#128C7E] focus:ring-1 focus:ring-[#128C7E]"
                />
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => startConnect('pairing', true)}
                  className="px-3.5 py-2 bg-[#128C7E] hover:bg-[#0e7368] text-white text-xs font-bold rounded-lg transition disabled:opacity-50"
                >
                  {busy ? 'Loading...' : 'Get Code'}
                </button>
              </div>
            </div>
            {waStatus?.pairingCode ? (
              <div className="p-4 rounded-2xl bg-emerald-50 border-2 border-emerald-300 text-center space-y-1">
                <div className="text-[11px] font-bold uppercase tracking-wider text-emerald-700">
                  Enter this code on your phone
                </div>
                <div className="text-3xl font-mono font-black tracking-[0.25em] text-emerald-900 select-all">
                  {waStatus.pairingCode}
                </div>
              </div>
            ) : (
              <div className="p-5 rounded-xl bg-slate-50 border border-dashed border-slate-300 flex items-center justify-center gap-2 text-xs text-slate-500">
                <RefreshCw className="w-4 h-4 animate-spin text-[#128C7E]" />
                <span>Requesting 8-character pairing code from WhatsApp...</span>
              </div>
            )}
            <ol className="text-xs text-slate-600 space-y-1 bg-slate-50 border border-slate-200 rounded-xl p-3.5 list-decimal list-inside">
              <li>Open <strong>WhatsApp</strong> on your phone → <strong>Linked Devices</strong></li>
              <li>Tap <strong>Link a Device</strong> → <strong>Link with phone number instead</strong></li>
              <li>Enter the 8-character code shown above</li>
            </ol>
          </div>
        )}

        {(localError || waStatus?.lastError) && (
          <div className="p-2.5 rounded-lg bg-red-50 border border-red-200 text-[11px] font-semibold text-red-700 flex items-center gap-2">
            <AlertCircle className="w-4 h-4 flex-shrink-0" />
            <span>{localError || waStatus?.lastError}</span>
          </div>
        )}

        <div className="flex items-center justify-between pt-1">
          <button
            type="button"
            disabled={busy}
            onClick={() => startConnect(mode, true)}
            className="text-xs font-bold text-slate-500 hover:text-slate-800 inline-flex items-center gap-1.5"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
            <span>Refresh {mode === 'qr' ? 'QR Code' : 'Pairing Code'}</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg text-xs font-bold text-slate-600 hover:bg-slate-100 border border-slate-200"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
};
