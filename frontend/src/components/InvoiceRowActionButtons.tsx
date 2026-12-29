import React from 'react';
import {
  RotateCcw,
  RefreshCw,
  Wallet,
  FileBarChart2,
  Eye,
  Edit,
  Printer,
  Download,
  Trash2,
} from 'lucide-react';
import { WhatsAppIcon } from './WhatsAppConnectModal';
import { AdminInvoice } from '../types';

export type InvoiceQuickAction =
  | 'refund'
  | 'whatsapp'
  | 'payments'
  | 'report'
  | 'view'
  | 'edit'
  | 'print'
  | 'pdf'
  | 'delete';

export interface InvoiceActionPermissions {
  refund?: boolean;
  whatsapp?: boolean;
  payments?: boolean;
  report?: boolean;
  view?: boolean;
  edit?: boolean;
  print?: boolean;
  pdf?: boolean;
  delete?: boolean;
}

interface InvoiceRowActionButtonsProps {
  invoice: AdminInvoice;
  rowKey: string;
  waOn: boolean;
  refundsOn: boolean;
  sendingWhatsApp?: boolean;
  exportingKey?: string | null;
  permissions?: InvoiceActionPermissions;
  wrapOnMobile?: boolean;
  onAction: (action: InvoiceQuickAction, invoice: AdminInvoice) => void;
}

/**
 * Shared invoice row Quick Action buttons.
 * Single source of truth for both Admin Invoices and Admin Customer Center Invoices tab:
 * preserves exact icons, colors, sizes, order, tooltips, loading spinners, and permissions.
 */
export const InvoiceRowActionButtons: React.FC<InvoiceRowActionButtonsProps> = ({
  invoice: inv,
  rowKey,
  waOn,
  refundsOn,
  sendingWhatsApp = false,
  exportingKey = null,
  permissions,
  wrapOnMobile = false,
  onAction,
}) => {
  const can = {
    refund: permissions?.refund ?? true,
    whatsapp: permissions?.whatsapp ?? true,
    payments: permissions?.payments ?? true,
    report: permissions?.report ?? true,
    view: permissions?.view ?? true,
    edit: permissions?.edit ?? true,
    print: permissions?.print ?? true,
    pdf: permissions?.pdf ?? true,
    delete: permissions?.delete ?? true,
  };

  const stop = (e: React.MouseEvent, action: InvoiceQuickAction) => {
    e.stopPropagation();
    onAction(action, inv);
  };

  return (
    <div
      className={`flex items-center justify-end gap-1.5 ${
        wrapOnMobile ? 'flex-wrap sm:flex-nowrap' : ''
      }`}
    >
      {can.refund && (
        <button
          type="button"
          onClick={(e) => stop(e, 'refund')}
          style={refundsOn ? undefined : { display: 'none' }}
          className="w-9 h-9 flex-shrink-0 flex items-center justify-center rounded bg-rose-50 hover:bg-red-600 text-red-700 hover:text-white border border-red-200 transition"
          title="Record Customer Refund"
          aria-label="Record Customer Refund"
          data-testid={`invoice-refund-btn-${inv.invoiceId}`}
        >
          <RotateCcw className="w-4 h-4" />
        </button>
      )}
      {can.whatsapp && (
        <button
          type="button"
          disabled={sendingWhatsApp}
          onClick={(e) => stop(e, 'whatsapp')}
          style={waOn ? undefined : { display: 'none' }}
          className="w-9 h-9 flex-shrink-0 flex items-center justify-center rounded bg-[#25D366]/15 hover:bg-[#25D366] text-[#128C7E] hover:text-white border border-[#25D366]/40 transition disabled:opacity-50"
          title={
            sendingWhatsApp
              ? 'Sending PDF via WhatsApp...'
              : inv.customerPhone
                ? `Send PDF Invoice directly via WhatsApp (${inv.customerPhone})`
                : 'Send PDF Invoice directly via WhatsApp'
          }
          aria-label="Send PDF Invoice via WhatsApp"
          data-testid={`invoice-whatsapp-btn-${inv.invoiceId}`}
        >
          {sendingWhatsApp ? (
            <RefreshCw className="w-4 h-4 animate-spin" />
          ) : (
            <WhatsAppIcon className="w-4 h-4" />
          )}
        </button>
      )}
      {can.payments && (
        <button
          type="button"
          onClick={(e) => stop(e, 'payments')}
          className="w-9 h-9 flex-shrink-0 flex items-center justify-center rounded bg-emerald-50 hover:bg-emerald-600 text-emerald-700 hover:text-white border border-emerald-200 transition"
          title="Manage Payments (Partial / Full)"
          aria-label="Manage Payments"
          data-testid={`invoice-payments-btn-${inv.invoiceId}`}
        >
          <Wallet className="w-4 h-4" />
        </button>
      )}
      {can.report && (
        <button
          type="button"
          onClick={(e) => stop(e, 'report')}
          className="w-9 h-9 flex-shrink-0 flex items-center justify-center rounded bg-indigo-50 hover:bg-indigo-600 text-indigo-700 hover:text-white border border-indigo-200 transition"
          title="Full Invoice & Order Report"
          aria-label="Full Invoice & Order Report"
          data-testid={`invoice-report-btn-${inv.invoiceId}`}
        >
          <FileBarChart2 className="w-4 h-4" />
        </button>
      )}
      {can.view && (
        <button
          type="button"
          onClick={(e) => stop(e, 'view')}
          className="w-9 h-9 flex-shrink-0 flex items-center justify-center rounded bg-slate-100 hover:bg-[#711612] text-slate-700 hover:text-white transition"
          title="View Invoice"
          aria-label="View Invoice"
          data-testid={`invoice-view-btn-${inv.invoiceId}`}
        >
          <Eye className="w-4 h-4" />
        </button>
      )}
      {can.edit && (
        <button
          type="button"
          onClick={(e) => stop(e, 'edit')}
          className="w-9 h-9 flex-shrink-0 flex items-center justify-center rounded bg-slate-100 hover:bg-[#711612] text-[#711612] hover:text-white transition"
          title="Edit Invoice"
          aria-label="Edit Invoice"
          data-testid={`invoice-edit-btn-${inv.invoiceId}`}
        >
          <Edit className="w-4 h-4" />
        </button>
      )}
      {can.print && (
        <button
          type="button"
          disabled={exportingKey === `print-${rowKey}`}
          onClick={(e) => stop(e, 'print')}
          className="w-9 h-9 flex-shrink-0 flex items-center justify-center rounded bg-slate-100 hover:bg-slate-800 text-slate-700 hover:text-white transition disabled:opacity-50"
          title="Print Invoice (A4)"
          aria-label="Print Invoice"
          data-testid={`invoice-print-btn-${inv.invoiceId}`}
        >
          {exportingKey === `print-${rowKey}` ? (
            <RefreshCw className="w-4 h-4 animate-spin" />
          ) : (
            <Printer className="w-4 h-4" />
          )}
        </button>
      )}
      {can.pdf && (
        <button
          type="button"
          disabled={exportingKey === `pdf-${rowKey}`}
          onClick={(e) => stop(e, 'pdf')}
          className="w-9 h-9 flex-shrink-0 flex items-center justify-center rounded bg-amber-50 hover:bg-[#711612] text-[#711612] hover:text-white border border-[#D4AF37]/40 transition disabled:opacity-50"
          title="Download Invoice as PDF"
          aria-label="Download Invoice PDF"
          data-testid={`invoice-pdf-btn-${inv.invoiceId}`}
        >
          {exportingKey === `pdf-${rowKey}` ? (
            <RefreshCw className="w-4 h-4 animate-spin" />
          ) : (
            <Download className="w-4 h-4" />
          )}
        </button>
      )}
      {can.delete && (
        <button
          type="button"
          onClick={(e) => stop(e, 'delete')}
          className="w-9 h-9 flex-shrink-0 flex items-center justify-center rounded bg-red-50 hover:bg-red-600 text-red-600 hover:text-white transition"
          title="Delete Invoice"
          aria-label="Delete Invoice"
          data-testid={`invoice-delete-btn-${inv.invoiceId}`}
        >
          <Trash2 className="w-4 h-4" />
        </button>
      )}
    </div>
  );
};
