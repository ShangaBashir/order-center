import React, { useEffect, useState } from 'react';
import { Save, CheckCircle2, DollarSign, Calculator, Database, Download, AlertCircle, RefreshCw, ToggleRight, Truck } from 'lucide-react';
import { AdminLayout } from '../components/AdminLayout';
import { ShippingMethodManagerPanel } from '../components/ShippingMethodManager';
import { CompanyStampSignatureSettings } from '../components/CompanyStampSignatureSettings';
import { useAuth } from '../context/AuthContext';
import { useSettings } from '../context/SettingsContext';
import { useFeatureFlags, FEATURE_FLAGS } from '../context/FeatureFlagsContext';
import { settingsApi, AdminSiteSettings } from '../api';
import axios from 'axios';
import { Skeleton, SkeletonRegion } from '../components/skeleton';

// The rate this browser used before the rate was stored on the server (read only, never written)
const OLD_LOCAL_RATE_KEY = 'ordercenter_setting_iqd_rate';

export const AdminSettings: React.FC = () => {
  const { user } = useAuth();
  const isSuperAdmin = (user?.role || '').toLowerCase() === 'admin';
  const { usdToIqdRate, saveSettings, idPrefix, defaultCurrency } = useSettings();
  const { flags, apply } = useFeatureFlags();

  const [rateInput, setRateInput] = useState<number>(usdToIqdRate);
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savingRate, setSavingRate] = useState(false);
  const [serverSettings, setServerSettings] = useState<AdminSiteSettings | null>(null);
  const [settingsLoadError, setSettingsLoadError] = useState<string | null>(null);
  const [flagSaving, setFlagSaving] = useState<string | null>(null);
  const [flagError, setFlagError] = useState<string | null>(null);
  const [rateTouched, setRateTouched] = useState(false);

  let oldLocalRate = 0;
  try { oldLocalRate = parseFloat(localStorage.getItem(OLD_LOCAL_RATE_KEY) || '') || 0; } catch (e) {}

  const loadServerSettings = async () => {
    setSettingsLoadError(null);
    try {
      const s = await settingsApi.getAdmin();
      setServerSettings(s);
      apply({ featureFlags: s.featureFlags, exchangeRate: { usdToIqd: s.exchangeRate.usdToIqd }, shippingMethods: s.shippingMethods });
      if (!rateTouched) setRateInput(s.exchangeRate.usdToIqd);
    } catch (err: any) {
      setSettingsLoadError(err?.message || 'Could not load settings.');
    }
  };

  useEffect(() => {
    loadServerSettings();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const toggleFlag = async (name: string, on: boolean) => {
    setFlagSaving(name);
    setFlagError(null);
    try {
      const s = await settingsApi.save({ featureFlags: { [name]: on } });
      setServerSettings(s);
      apply({ featureFlags: s.featureFlags });
    } catch (err: any) {
      setFlagError(err?.message || 'The switch could not be saved.');
    } finally {
      setFlagSaving(null);
    }
  };
  const [isBackingUp, setIsBackingUp] = useState(false);
  const [backupSuccess, setBackupSuccess] = useState<string | null>(null);
  const [backupError, setBackupError] = useState<string | null>(null);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const validRate = Number(rateInput);
    if (!(validRate >= 1)) {
      setSaveError('Please enter an exchange rate of at least 1 IQD per USD.');
      return;
    }
    setSavingRate(true);
    setSaveError(null);
    try {
      await saveSettings(validRate, idPrefix, defaultCurrency);
      setRateTouched(false);
      await loadServerSettings();
      setSaved(true);
      setTimeout(() => setSaved(false), 3000);
    } catch (err: any) {
      setSaveError(err?.message || 'The exchange rate could not be saved. Please try again.');
    } finally {
      setSavingRate(false);
    }
  };

  const handleDownloadBackup = async () => {
    try {
      setIsBackingUp(true);
      setBackupError(null);
      setBackupSuccess(null);

      // Attempt fetch from backend
      // Admin-only endpoint: send the admin token, and use the same API base as the rest of the app
      const apiBase = import.meta.env.VITE_API_URL || 'http://localhost:5000/api';
      const token = localStorage.getItem('ordercenter_admin_token');
      const res = await axios.get(`${apiBase}/backup`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {}
      });
      const backupData = res.data.backup || res.data;

      const jsonStr = JSON.stringify(backupData, null, 2);
      const blob = new Blob([jsonStr], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const dateStr = new Date().toISOString().replace(/[:.]/g, '-');
      a.href = url;
      a.download = `ordercenter_full_backup_${dateStr}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);

      const countMsg = `${backupData.ordersCount || 0} orders and ${backupData.customersCount || 0} customers`;
      setBackupSuccess(`Backup generated & downloaded successfully! (${countMsg})`);
      setTimeout(() => setBackupSuccess(null), 5000);
    } catch (err: any) {
      console.error('Backup error:', err);
      setBackupError(err?.response?.data?.message || err?.response?.data?.error || 'Backup failed. Please sign in again as admin and retry.');
    } finally {
      setIsBackingUp(false);
    }
  };

  // Until the server's settings arrive: skeletons for the rate, the preview and each switch
  const settingsLoading = !serverSettings && !settingsLoadError;

  const sampleUsd = 100;
  const sampleIqd = Math.round(sampleUsd * (Number(rateInput) || 1500));

  return (
    <AdminLayout title="Admin Settings">
      <div className="max-w-3xl mx-auto space-y-6">
        <div>
          <h2 className="text-xl font-bold text-slate-800">System & Admin Settings</h2>
          <p className="text-xs text-slate-500">Configure USD to IQD exchange rates, billing rules, and manage data backups.</p>
        </div>

        {saveError && (
          <div role="alert" className="p-4 bg-red-50 border border-red-300 text-red-800 text-xs font-bold rounded-md flex items-center gap-2 shadow-sm">
            <AlertCircle className="w-5 h-5 text-red-600" />
            <span>{saveError}</span>
          </div>
        )}
        {settingsLoadError && (
          <div role="alert" className="p-4 bg-red-50 border border-red-300 text-red-800 text-xs font-bold rounded-md flex items-center justify-between gap-2 shadow-sm">
            <span className="flex items-center gap-2"><AlertCircle className="w-5 h-5 text-red-600" />Settings could not be loaded from the server. {settingsLoadError}</span>
            <button type="button" onClick={loadServerSettings} className="underline">Retry</button>
          </div>
        )}

        {saved && (
          <div className="p-4 bg-emerald-50 border border-emerald-300 text-emerald-800 text-xs font-bold rounded-md flex items-center gap-2 shadow-sm animate-fade-in">
            <CheckCircle2 className="w-5 h-5 text-emerald-600" />
            <span>Exchange rate saved on the server. Every device now uses it.</span>
          </div>
        )}

        {/* CURRENCY & EXCHANGE RATE FORM */}
        <form onSubmit={handleSave} className="bg-white rounded-lg border border-slate-200 shadow-sm p-6 space-y-6">
          <div className="space-y-4">
            <h3 className="text-sm font-bold text-[#711612] uppercase tracking-wider flex items-center gap-2 border-b pb-2">
              <DollarSign className="w-4 h-4 text-[#D4AF37]" />
              <span>Currency & Exchange Rate (USD / IQD)</span>
            </h3>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-5 text-xs">
              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  Exchange Rate (1 USD = ? IQD) *
                </label>
                {settingsLoading ? (
                  <SkeletonRegion name="settings-rate">
                    <Skeleton className="h-[46px] w-full rounded-md" />
                  </SkeletonRegion>
                ) : <div className="relative">
                  <input
                    type="number"
                    step="1"
                    min="1"
                    required
                    value={rateInput}
                    data-testid="exchange-rate-input"
                    onChange={e => { setRateTouched(true); setRateInput(parseFloat(e.target.value) || 0); }}
                    className="w-full text-base font-bold text-slate-900 border-slate-300 rounded-md py-2.5 px-3 border shadow-sm focus:border-[#711612] focus:ring-[#711612]"
                  />
                  <span className="absolute right-3 top-1/2 -translate-y-1/2 font-bold text-xs text-slate-400">IQD</span>
                </div>}
                <p className="text-[11px] text-slate-400 mt-1">
                  Saved on the server: every device and page uses this rate. New and edited orders also keep the rate used.
                </p>
                {serverSettings?.exchangeRate?.updatedAt && (
                  <p className="text-[11px] text-slate-500 mt-1" data-testid="rate-updated">
                    Last changed {new Date(serverSettings.exchangeRate.updatedAt).toLocaleString()}{serverSettings.exchangeRate.updatedBy ? ` by ${serverSettings.exchangeRate.updatedBy}` : ''}.
                  </p>
                )}
                {serverSettings && !serverSettings.exchangeRate.updatedAt && oldLocalRate > 0 && oldLocalRate !== serverSettings.exchangeRate.usdToIqd && (
                  <div className="mt-2 p-2.5 rounded-md bg-amber-50 border border-amber-300 text-amber-900 text-[11px]" data-testid="old-local-rate-note">
                    This browser used a rate of <b>{oldLocalRate.toLocaleString()}</b> (saved only on this device before).
                    The server has no rate saved yet and uses {serverSettings.exchangeRate.usdToIqd.toLocaleString()}.
                    <button type="button" className="ml-1 font-bold underline" onClick={() => { setRateTouched(true); setRateInput(oldLocalRate); }}>
                      Use {oldLocalRate.toLocaleString()}
                    </button>{' '}then press Save to share it with every device.
                  </div>
                )}
              </div>

              {/* Live Preview Box */}
              <div className="bg-[#EBEAE8]/70 p-4 rounded-md border border-slate-200 flex flex-col justify-center space-y-1.5">
                <div className="flex items-center gap-1.5 text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                  <Calculator className="w-3.5 h-3.5 text-[#711612]" />
                  <span>Live Conversion Preview</span>
                </div>
                {settingsLoading ? (
                  <>
                    <Skeleton className="h-6 w-56 max-w-full" />
                    <Skeleton className="h-3 w-36" />
                  </>
                ) : (
                  <>
                    <div className="text-sm font-bold text-slate-800">
                      ${sampleUsd}.00 USD = <span className="text-[#711612] text-base">{sampleIqd.toLocaleString()} IQD</span>
                    </div>
                    <div className="text-[10px] text-slate-400">Rate: 1 USD = {rateInput} IQD</div>
                  </>
                )}
              </div>
            </div>
          </div>

          {/* SAVE BUTTON */}
          <div className="pt-4 border-t border-slate-200 flex justify-end">
            <button
              type="submit"
              disabled={savingRate || settingsLoading}
              data-testid="save-rate"
              className="px-6 py-2.5 bg-[#711612] hover:bg-[#57100d] text-white text-xs font-bold uppercase tracking-wider rounded-md shadow flex items-center gap-2 border border-[#D4AF37]/30 transition disabled:opacity-60"
            >
              {savingRate ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
              <span>{savingRate ? 'Saving...' : 'Save System Settings'}</span>
            </button>
          </div>
        </form>

        {/* SHIPPING METHODS MANAGEMENT */}
        <div className="bg-white rounded-lg border border-slate-200 shadow-sm p-6 space-y-4" data-testid="shipping-methods-settings">
          <div className="border-b pb-2">
            <h3 className="text-sm font-bold text-[#711612] uppercase tracking-wider flex items-center gap-2">
              <Truck className="w-4 h-4 text-[#D4AF37]" />
              <span>Shipping Methods</span>
            </h3>
            <p className="text-[11px] text-slate-500 mt-1">
              Add or remove shipping methods available in the Add Order and Edit Order forms. Changes apply immediately.
            </p>
          </div>
          <ShippingMethodManagerPanel />
        </div>

        {/* COMPANY STAMP & AUTHORIZED SIGNATURE (MAIN / SUPER ADMIN ONLY) */}
        {isSuperAdmin && <CompanyStampSignatureSettings />}

        {/* WEBSITE SECTIONS: owner on/off switches, no new release needed */}
        <div className="bg-white rounded-lg border border-slate-200 shadow-sm p-6 space-y-4" data-testid="website-sections">
          <div className="border-b pb-2">
            <h3 className="text-sm font-bold text-[#711612] uppercase tracking-wider flex items-center gap-2">
              <ToggleRight className="w-4 h-4 text-[#D4AF37]" />
              <span>Website sections</span>
            </h3>
            <p className="text-[11px] text-slate-500 mt-1">Switch a section off to hide it for everyone straight away. The page closes up with no gap; links to it show "not available".</p>
          </div>
          {flagError && (
            <div role="alert" className="p-3 bg-red-50 border border-red-300 text-red-800 text-xs font-bold rounded-md">{flagError}</div>
          )}
          <ul className="divide-y divide-slate-100">
            {FEATURE_FLAGS.map(f => {
              const on = serverSettings ? !!serverSettings.featureFlags[f.name] : !!flags[f.name];
              const busy = flagSaving === f.name;
              return (
                <li key={f.name} className="py-3 flex items-start justify-between gap-4" data-flag={f.name}>
                  <div className="min-w-0">
                    <div className="text-sm font-bold text-slate-800">{f.label.en}</div>
                    <div className="text-[11px] text-slate-600 mt-0.5">{f.hides.en}</div>
                    <div className="text-[11px] text-slate-500 mt-0.5" dir="rtl" lang="ckb">{f.label.ku}: {f.hides.ku}</div>
                    <div className="text-[11px] text-slate-500 mt-0.5" dir="rtl" lang="ar">{f.label.ar}: {f.hides.ar}</div>
                    <div className="text-[10px] text-slate-400 font-mono mt-0.5">{f.name}</div>
                  </div>
                  {settingsLoading ? (
                    <span data-skeleton="settings-switch" aria-busy="true" className="-my-2 h-10 w-14 flex-shrink-0 inline-flex items-center justify-center">
                      <Skeleton className="h-6 w-11 rounded-full" />
                    </span>
                  ) : <button
                    type="button"
                    role="switch"
                    aria-checked={on}
                    aria-label={`${f.label.en}: ${on ? 'on' : 'off'}`}
                    disabled={busy || !serverSettings}
                    onClick={() => toggleFlag(f.name, !on)}
                    data-testid={`flag-${f.name}`}
                    className="group -my-2 h-10 w-14 flex-shrink-0 inline-flex items-center justify-center rounded-full disabled:opacity-50"
                  >
                    {/* 40px tap area around the 24px switch */}
                    <span className={`relative inline-flex h-6 w-11 items-center rounded-full transition ${on ? 'bg-emerald-600' : 'bg-slate-300'}`}>
                      <span className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition ${on ? 'translate-x-5' : 'translate-x-0.5'}`} />
                    </span>
                  </button>}
                </li>
              );
            })}
          </ul>
        </div>

        {/* SYSTEM BACKUP & DATA RECOVERY CARD */}
        <div className="bg-white rounded-lg border border-slate-200 shadow-sm p-6 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between pb-3 border-b border-slate-200 gap-3">
            <div className="flex items-center gap-3">
              <div className="p-2.5 bg-emerald-50 text-emerald-700 rounded-lg border border-emerald-200">
                <Database className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-slate-900 uppercase tracking-wider flex items-center gap-2">
                  <span>System Backup & Data Recovery</span>
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Download a full backup of all customer orders, client records, and website content into a secure JSON snapshot.
                </p>
              </div>
            </div>
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-xs font-bold w-fit">
              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
              Live Database Active
            </span>
          </div>

          {backupSuccess && (
            <div className="p-4 bg-emerald-50 border border-emerald-300 text-emerald-800 text-xs font-bold rounded-md flex items-center gap-2 shadow-sm animate-fade-in">
              <CheckCircle2 className="w-5 h-5 text-emerald-600 flex-shrink-0" />
              <span>{backupSuccess}</span>
            </div>
          )}

          {backupError && (
            <div className="p-4 bg-red-50 border border-red-300 text-red-800 text-xs font-bold rounded-md flex items-center gap-2 shadow-sm animate-fade-in">
              <AlertCircle className="w-5 h-5 text-red-600 flex-shrink-0" />
              <span>{backupError}</span>
            </div>
          )}

          <div className="bg-gradient-to-br from-emerald-50/60 to-teal-50/30 p-5 rounded-xl border border-emerald-200/80 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="font-bold text-sm text-slate-900 flex items-center gap-2">
                <Download className="w-4 h-4 text-emerald-600" />
                <span>Export Full System Backup (JSON)</span>
              </div>
              <p className="text-xs text-slate-600 max-w-md leading-relaxed">
                Creates an immediate offline backup containing all recent orders, tracking histories, customer profiles, and custom website CMS configuration.
              </p>
            </div>

            <button
              type="button"
              disabled={isBackingUp}
              onClick={handleDownloadBackup}
              className="px-5 py-3 bg-emerald-600 hover:bg-emerald-700 active:scale-[0.99] text-white text-xs font-bold uppercase tracking-wider rounded-lg shadow-md shadow-emerald-700/20 transition flex items-center justify-center gap-2 disabled:opacity-50 flex-shrink-0"
            >
              {isBackingUp ? (
                <>
                  <RefreshCw className="w-4 h-4 animate-spin" />
                  <span>Generating Backup...</span>
                </>
              ) : (
                <>
                  <Download className="w-4 h-4" />
                  <span>Backup All Data</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </AdminLayout>
  );
};
