import React from 'react';
import { AlertCircle, RefreshCw } from 'lucide-react';

// Shown when a list could not be loaded, so an empty list is never mistaken for "no data"
export const LoadErrorBanner: React.FC<{ message: string; onRetry: () => void; retrying?: boolean }> = ({ message, onRetry, retrying }) => (
  <div role="alert" data-testid="load-error-banner" className="p-4 bg-red-50 border border-red-300 text-red-800 text-sm rounded-md flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-sm">
    <div className="flex items-start gap-2">
      <AlertCircle className="w-5 h-5 text-red-600 flex-shrink-0 mt-0.5" />
      <div>
        <div className="font-bold">Orders could not be loaded.</div>
        <div className="text-xs mt-0.5">{message} The numbers below are not up to date.</div>
      </div>
    </div>
    <button
      type="button"
      onClick={onRetry}
      disabled={retrying}
      className="px-4 py-2 bg-red-600 hover:bg-red-700 text-white text-xs font-bold rounded-md flex items-center justify-center gap-2 disabled:opacity-60 flex-shrink-0"
    >
      <RefreshCw className={`w-4 h-4 ${retrying ? 'animate-spin' : ''}`} />
      <span>{retrying ? 'Retrying...' : 'Retry'}</span>
    </button>
  </div>
);
