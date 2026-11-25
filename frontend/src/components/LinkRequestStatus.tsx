import React, { useState } from 'react';
import { Clock, XCircle } from 'lucide-react';
import { LinkRequestInfo } from '../api';
import { useLanguage } from '../context/LanguageContext';

// The customer's own Customer ID request: waiting (with Cancel) or not approved (with "Send a new request").
// Shown only while the switch customerLinkApproval is ON (the server sends no request otherwise).
export const LinkRequestStatus: React.FC<{
  request: LinkRequestInfo | null;
  onCancel: () => Promise<void>;
  onRetry: () => void;
  compact?: boolean;
}> = ({ request, onCancel, onRetry, compact }) => {
  const { t } = useLanguage();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!request || (request.status !== 'pending' && request.status !== 'rejected')) return null;
  const fill = (s: string) => s.replace('{id}', request.requestedCustomerId);

  if (request.status === 'pending') {
    return (
      <div id="link-request-pending" className={`rounded-xl border border-amber-300 bg-amber-50 ${compact ? 'p-3' : 'p-4'} text-start space-y-2`}>
        <div className="flex items-center gap-2 text-amber-900 text-xs font-bold">
          <Clock className="w-4 h-4 text-amber-600 flex-shrink-0" />
          <span>{t('link.pendingTitle')}</span>
          <span className="ms-auto font-mono text-[11px] px-2 py-0.5 rounded bg-white border border-amber-200">{request.requestedCustomerId}</span>
        </div>
        <p className="text-[11px] text-amber-900/80 leading-relaxed">{fill(t('link.pendingText'))}</p>
        {error && <p className="text-[11px] text-red-700">{error}</p>}
        <button
          type="button"
          id="link-request-cancel"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            setError('');
            try {
              await onCancel();
            } catch (e: any) {
              setError(e?.message || 'Error');
            } finally {
              setBusy(false);
            }
          }}
          className="min-h-[40px] px-3 py-1.5 rounded-lg border border-amber-300 bg-white text-amber-900 text-[11px] font-semibold hover:bg-amber-100 disabled:opacity-50"
        >
          {busy ? t('link.cancelling') : t('link.cancel')}
        </button>
      </div>
    );
  }

  return (
    <div id="link-request-rejected" className={`rounded-xl border border-red-200 bg-red-50 ${compact ? 'p-3' : 'p-4'} text-start space-y-2`}>
      <div className="flex items-center gap-2 text-red-800 text-xs font-bold">
        <XCircle className="w-4 h-4 text-red-600 flex-shrink-0" />
        <span>{t('link.rejectedTitle')}</span>
      </div>
      <p className="text-[11px] text-red-800/90 leading-relaxed">{fill(t('link.rejectedText'))}</p>
      {request.note && (
        <p className="text-[11px] text-red-900 leading-relaxed">
          <span className="font-semibold">{t('link.rejectedNote')}</span> {request.note}
        </p>
      )}
      <button
        type="button"
        onClick={onRetry}
        className="px-3 py-1.5 rounded-lg border border-red-200 bg-white text-red-800 text-[11px] font-semibold hover:bg-red-100"
      >
        {t('link.tryAgain')}
      </button>
    </div>
  );
};
