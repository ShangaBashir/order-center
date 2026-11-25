import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, X, Link2, AlertTriangle, CheckCircle2, XCircle, RefreshCw } from 'lucide-react';
import { AdminLayout } from '../components/AdminLayout';
import { linkRequestApi, AdminLinkRequest } from '../api';
import { formatPhoneNumber, formatDateTime } from '../utils/formatters';
import { Skeleton, SkeletonRegion } from '../components/skeleton';

// Customer ID link requests (switch: customerLinkApproval). Approve connects the Customer ID to the
// account (same fields as the old direct link); Reject keeps the account unconnected.
type Tab = 'pending' | 'approved' | 'rejected';

const Signal: React.FC<{ label: string; ok: boolean }> = ({ label, ok }) => (
  <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold border ${
    ok ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-slate-100 text-slate-600 border-slate-200'
  }`}>
    {ok ? <CheckCircle2 className="w-3.5 h-3.5" /> : <XCircle className="w-3.5 h-3.5" />}
    {label}: {ok ? 'yes' : 'no'}
  </span>
);

export const AdminLinkRequests: React.FC = () => {
  const [tab, setTab] = useState<Tab>('pending');
  const [requests, setRequests] = useState<AdminLinkRequest[]>([]);
  const [enabled, setEnabled] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState('');
  // The tab whose list is on screen; switching tabs shows skeleton cards until that tab's list arrives
  const [loadedTab, setLoadedTab] = useState<Tab | null>(null);

  const load = useCallback(async (which: Tab) => {
    setLoading(true);
    setError('');
    try {
      const r = await linkRequestApi.list(which);
      setRequests(r.requests);
      setEnabled(r.enabled);
    } catch (e: any) {
      setError(e?.message || 'Could not load link requests.');
    } finally {
      setLoadedTab(which);
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(tab); }, [tab, load]);

  const decide = async (req: AdminLinkRequest, action: 'approve' | 'reject') => {
    setBusyId(req.id);
    setError('');
    setNotice('');
    try {
      const note = notes[req.id] || '';
      const r = action === 'approve' ? await linkRequestApi.approve(req.id, note) : await linkRequestApi.reject(req.id, note);
      setNotice(r.message);
      window.dispatchEvent(new Event('link-requests-changed'));
      await load(tab);
    } catch (e: any) {
      setError(e?.message || 'Something went wrong.');
    } finally {
      setBusyId('');
    }
  };

  return (
    <AdminLayout title="Link Requests">
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-900 font-display flex items-center gap-2">
              <Link2 className="w-6 h-6 text-[#711612]" /> Customer ID Link Requests
            </h1>
            <p className="text-xs text-slate-500 mt-1">
              Customers ask to connect a Customer ID to their account. Check the details, then approve or reject.
              The phone and email match is a hint only, not proof.
            </p>
          </div>
          <button
            onClick={() => load(tab)}
            className="inline-flex items-center gap-2 px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className="w-4 h-4" /> Refresh
          </button>
        </div>

        {!enabled && (
          <div className="p-3 rounded-xl border border-amber-300 bg-amber-50 text-xs text-amber-900 flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 flex-shrink-0 mt-0.5" />
            <span>
              Approval of Customer ID links is switched OFF (switch "customerLinkApproval"). Customers connect their ID directly
              when their phone or email matches. Requests that are still waiting can be handled here.
            </span>
          </div>
        )}

        <div className="flex gap-2">
          {(['pending', 'approved', 'rejected'] as Tab[]).map(t => (
            <button
              key={t}
              onClick={() => setTab(t)}
              className={`px-4 py-2 rounded-xl text-xs font-bold uppercase tracking-wider border transition ${
                tab === t ? 'bg-[#711612] text-white border-[#711612]' : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
              }`}
            >
              {t === 'pending' ? 'Waiting' : t === 'approved' ? 'Approved' : 'Rejected'}
            </button>
          ))}
        </div>

        {error && (
          <div id="link-requests-error" className="p-3 rounded-xl border border-red-200 bg-red-50 text-sm text-red-700">{error}</div>
        )}
        {notice && (
          <div id="link-requests-notice" className="p-3 rounded-xl border border-emerald-200 bg-emerald-50 text-sm text-emerald-800">{notice}</div>
        )}

        {loading && loadedTab !== tab ? (
          <SkeletonRegion name="link-requests" className="space-y-4">
            {Array.from({ length: 3 }).map((_, i) => (
              <div key={i} aria-hidden="true" className="bg-white rounded-xl border border-slate-200 shadow-sm p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Skeleton className="h-3 w-44" />
                  <Skeleton className="h-7 w-24 rounded-lg" />
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {[0, 1].map(j => (
                    <div key={j} className="rounded-lg border border-slate-200 p-3 space-y-2">
                      <Skeleton className="h-2.5 w-28" />
                      <Skeleton className="h-4 w-36" />
                      <Skeleton className="h-3.5 w-48 max-w-full" />
                      <Skeleton className="h-3.5 w-32" />
                    </div>
                  ))}
                </div>
                <div className="flex flex-wrap gap-2">
                  <Skeleton className="h-6 w-56 rounded-full" />
                  <Skeleton className="h-6 w-32 rounded-full" />
                </div>
                {tab === 'pending' && (
                  <div className="flex flex-col sm:flex-row gap-3 sm:items-center">
                    <Skeleton className="w-full sm:flex-1 h-9 rounded-xl" />
                    <div className="flex gap-2">
                      <Skeleton className="h-9 w-24 rounded-xl" />
                      <Skeleton className="h-9 w-28 rounded-xl" />
                    </div>
                  </div>
                )}
              </div>
            ))}
          </SkeletonRegion>
        ) : requests.length === 0 ? (
          <div className="py-12 text-center text-slate-500 text-sm font-semibold bg-white rounded-xl border border-slate-200">
            {tab === 'pending' ? 'No requests are waiting.' : 'No requests here yet.'}
          </div>
        ) : (
          <div className="space-y-4">
            {requests.map(req => (
              <div key={req.id} className="link-request-card bg-white rounded-xl border border-slate-200 shadow-sm p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs text-slate-500">
                    Sent {formatDateTime(req.createdAt)}
                    {req.decidedAt && <> · {req.status} {formatDateTime(req.decidedAt)} by {req.decidedBy}</>}
                  </div>
                  <span className="font-mono text-sm font-bold px-2.5 py-1 rounded-lg bg-amber-50 text-[#711612] border border-[#D4AF37]/40">
                    {req.requestedCustomerId}
                  </span>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="rounded-lg border border-slate-200 p-3 space-y-1">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Account that asks</div>
                    <div className="font-bold text-slate-900">{req.user.name || '—'}</div>
                    <div className="text-sm text-slate-700">{req.user.email}</div>
                    <div className="text-sm font-mono text-slate-700">{req.user.phone ? formatPhoneNumber(req.user.phone) : 'No phone'}</div>
                    {!req.user.exists && <div className="text-xs text-red-700 font-semibold">This account no longer exists.</div>}
                    {req.user.currentCustomerId && (
                      <div className="text-xs text-amber-800 font-semibold">
                        Already connected to {req.user.currentCustomerId}{req.status === 'pending' ? ' (approving replaces it)' : ''}.
                      </div>
                    )}
                  </div>
                  <div className="rounded-lg border border-slate-200 p-3 space-y-1">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Customer record</div>
                    {req.customer ? (
                      <>
                        <Link to={`/admin/customers?customerId=${encodeURIComponent(req.customer.customerId)}`} className="font-bold text-slate-900 hover:underline">
                          {req.customer.name}
                        </Link>
                        <div className="text-sm font-mono text-slate-700">{formatPhoneNumber(req.customer.phone)}</div>
                        {req.customer.secondaryPhone && <div className="text-sm font-mono text-slate-700">{formatPhoneNumber(req.customer.secondaryPhone)}</div>}
                        {req.customer.email && <div className="text-sm text-slate-700">{req.customer.email}</div>}
                        {req.customer.archived && <div className="text-xs text-amber-800 font-semibold">This customer is archived.</div>}
                      </>
                    ) : (
                      <div className="text-sm text-red-700 font-semibold">No customer has this Customer ID.</div>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap gap-2">
                  <Signal label="Phone matches the customer record" ok={req.phoneMatches} />
                  <Signal label="Email matches" ok={req.emailMatches} />
                </div>

                {req.status !== 'pending' && req.note && (
                  <div className="text-xs text-slate-600"><span className="font-semibold">Note:</span> {req.note}</div>
                )}

                {req.status === 'pending' && (
                  <div className="flex flex-col sm:flex-row gap-3 sm:items-center">
                    <input
                      type="text"
                      maxLength={500}
                      value={notes[req.id] || ''}
                      onChange={e => setNotes(n => ({ ...n, [req.id]: e.target.value }))}
                      placeholder="Note (optional, shown to the customer when rejected)"
                      className="flex-1 px-3 py-2 text-xs border border-slate-300 rounded-xl focus:border-[#711612] focus:ring-2 focus:ring-[#711612]/20"
                    />
                    <div className="flex gap-2">
                      <button
                        onClick={() => decide(req, 'reject')}
                        disabled={busyId === req.id}
                        className="link-reject inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-red-300 text-red-700 bg-white text-xs font-bold hover:bg-red-50 disabled:opacity-50"
                      >
                        <X className="w-4 h-4" /> Reject
                      </button>
                      <button
                        onClick={() => decide(req, 'approve')}
                        disabled={busyId === req.id || !req.customer || !req.user.exists}
                        title={!req.customer ? 'No customer has this Customer ID' : ''}
                        className="link-approve inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-gradient-to-r from-[#711612] to-[#8B1E1A] text-white text-xs font-bold disabled:opacity-40"
                      >
                        <Check className="w-4 h-4" /> Approve
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </AdminLayout>
  );
};
