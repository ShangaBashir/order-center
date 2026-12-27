import React, { useEffect, useRef, useState } from 'react';
import {
  Stamp,
  PenTool,
  Upload,
  Trash2,
  Save,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  ShieldCheck,
  History,
  ChevronDown,
  ChevronUp,
  RotateCcw,
} from 'lucide-react';
import { stampSignatureApi } from '../api';
import { InvoiceApprovalPlacement, StampSignatureSettingsView } from '../types';

const DEFAULT_STAMP_LAYOUT: InvoiceApprovalPlacement = { widthPx: 120, offsetX: 168, offsetY: -8 };
const DEFAULT_SIG_LAYOUT: InvoiceApprovalPlacement = { widthPx: 140, offsetX: 0, offsetY: 0 };

const MIN_SIZE_PCT = 25;
const MAX_SIZE_PCT = 200;
const widthToPercent = (widthPx: number, baseWidth: number): number =>
  Math.max(MIN_SIZE_PCT, Math.min(MAX_SIZE_PCT, Math.round((widthPx / baseWidth) * 100)));
const percentToWidth = (pct: number, baseWidth: number): number =>
  Math.round((Math.max(MIN_SIZE_PCT, Math.min(MAX_SIZE_PCT, pct)) * baseWidth) / 100);
const stampMaxHeightPx = (w: number): number => Math.min(260, Math.round(w * 1.17));
const sigMaxHeightPx = (w: number): number => Math.min(220, Math.round(w * 0.79));

const CHECKERBOARD_BG: React.CSSProperties = {
  backgroundImage:
    'linear-gradient(45deg, #f1f5f9 25%, transparent 25%), linear-gradient(-45deg, #f1f5f9 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #f1f5f9 75%), linear-gradient(-45deg, transparent 75%, #f1f5f9 75%)',
  backgroundSize: '16px 16px',
  backgroundPosition: '0 0, 0 8px, 8px -8px, -8px 0px',
  backgroundColor: '#ffffff',
};

const readFileAsDataUrl = (file: File): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Could not read the selected image file.'));
    reader.readAsDataURL(file);
  });

export const CompanyStampSignatureSettings: React.FC = () => {
  const [data, setData] = useState<StampSignatureSettingsView | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const [uploadingType, setUploadingType] = useState<'stamp' | 'signature' | null>(null);
  const [removingType, setRemovingType] = useState<'stamp' | 'signature' | null>(null);
  const [savingLayout, setSavingLayout] = useState(false);
  const [showAudit, setShowAudit] = useState(false);

  const [stampConfig, setStampConfig] = useState<InvoiceApprovalPlacement>(DEFAULT_STAMP_LAYOUT);
  const [signatureConfig, setSignatureConfig] = useState<InvoiceApprovalPlacement>(DEFAULT_SIG_LAYOUT);

  const stampInputRef = useRef<HTMLInputElement>(null);
  const sigInputRef = useRef<HTMLInputElement>(null);

  const flashSuccess = (msg: string) => {
    setSuccess(msg);
    setTimeout(() => setSuccess((prev) => (prev === msg ? null : prev)), 5000);
  };

  const loadSettings = async () => {
    setLoading(true);
    setError(null);
    try {
      const view = await stampSignatureApi.getSettings();
      setData(view);
      setStampConfig({ ...DEFAULT_STAMP_LAYOUT, ...(view.config?.stampConfig || {}) });
      setSignatureConfig({ ...DEFAULT_SIG_LAYOUT, ...(view.config?.signatureConfig || {}) });
    } catch (err: any) {
      setError(err?.message || 'Failed to load Company Stamp & Signature settings.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadSettings();
  }, []);

  const handleFileSelected = async (assetType: 'stamp' | 'signature', file?: File | null) => {
    if (!file) return;
    setError(null);
    const allowedMimes = ['image/png', 'image/webp'];
    const lowerName = (file.name || '').toLowerCase();
    const validExt = lowerName.endsWith('.png') || lowerName.endsWith('.webp');
    if (!allowedMimes.includes(file.type) && !validExt) {
      setError('Only transparent PNG (.png) and WebP (.webp) images are supported.');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setError('Image file must be 5 MB or smaller.');
      return;
    }

    setUploadingType(assetType);
    try {
      const dataUrl = await readFileAsDataUrl(file);
      const updated = await stampSignatureApi.uploadAsset(assetType, dataUrl, file.name);
      setData(updated);
      flashSuccess(updated.message || 'Image uploaded and stored securely.');
    } catch (err: any) {
      setError(err?.message || 'Upload failed. Please ensure the file is a valid PNG or WebP image.');
    } finally {
      setUploadingType(null);
      if (assetType === 'stamp' && stampInputRef.current) stampInputRef.current.value = '';
      if (assetType === 'signature' && sigInputRef.current) sigInputRef.current.value = '';
    }
  };

  const handleRemove = async (assetType: 'stamp' | 'signature') => {
    const label = assetType === 'stamp' ? 'Company Stamp' : 'Authorized Signature';
    if (
      !window.confirm(
        `Remove the active ${label}?\n\nPreviously stamped or signed invoices will keep their original historical image intact.`
      )
    ) {
      return;
    }
    setError(null);
    setRemovingType(assetType);
    try {
      const updated = await stampSignatureApi.removeAsset(assetType);
      setData(updated);
      flashSuccess(updated.message || `${label} removed from active defaults.`);
    } catch (err: any) {
      setError(err?.message || `Could not remove ${label}.`);
    } finally {
      setRemovingType(null);
    }
  };

  const handleSaveLayout = async () => {
    setError(null);
    if (stampOutOfBounds) {
      setError('Company Stamp size and position exceed the printable A4 width (794 px). Reduce the size or move X left before saving.');
      return;
    }
    if (sigOutOfBounds) {
      setError('Authorized Signature size and position exceed the printable A4 width (794 px). Reduce the size or move X left before saving.');
      return;
    }
    setSavingLayout(true);
    try {
      const updated = await stampSignatureApi.updateLayout({
        stampConfig,
        signatureConfig,
      });
      setData(updated);
      setStampConfig({ ...DEFAULT_STAMP_LAYOUT, ...(updated.config?.stampConfig || {}) });
      setSignatureConfig({ ...DEFAULT_SIG_LAYOUT, ...(updated.config?.signatureConfig || {}) });
      flashSuccess(updated.message || 'Default stamp & signature dimensions and positions saved.');
    } catch (err: any) {
      setError(err?.message || 'Could not save layout configuration.');
    } finally {
      setSavingLayout(false);
    }
  };

  const handleResetLayout = () => {
    setStampConfig({ ...DEFAULT_STAMP_LAYOUT });
    setSignatureConfig({ ...DEFAULT_SIG_LAYOUT });
  };

  const stampPercent = widthToPercent(stampConfig.widthPx, DEFAULT_STAMP_LAYOUT.widthPx);
  const sigPercent = widthToPercent(signatureConfig.widthPx, DEFAULT_SIG_LAYOUT.widthPx);
  const stampOutOfBounds = 78 + stampConfig.offsetX + stampConfig.widthPx > 794 || 78 + stampConfig.offsetX < 0;
  const sigOutOfBounds = 78 + signatureConfig.offsetX + signatureConfig.widthPx > 794 || 78 + signatureConfig.offsetX < 0;
  const hasLayoutWarning = stampOutOfBounds || sigOutOfBounds;
  const stampMaxH = stampMaxHeightPx(stampConfig.widthPx);
  const sigMaxH = sigMaxHeightPx(signatureConfig.widthPx);
  const previewHeight = Math.max(164, Math.min(280, Math.max(stampMaxH, sigMaxH) + 74));

  const stamp = data?.stamp || null;
  const signature = data?.signature || null;
  const auditLog = data?.auditLog || [];

  return (
    <div
      className="bg-white rounded-lg border border-slate-200 shadow-sm p-6 space-y-5"
      data-testid="company-stamp-signature-settings"
    >
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2 border-b pb-3">
        <div>
          <h3 className="text-sm font-bold text-[#711612] uppercase tracking-wider flex items-center gap-2">
            <Stamp className="w-4 h-4 text-[#D4AF37]" />
            <span>Company Stamp &amp; Signature</span>
          </h3>
          <p className="text-[11px] text-slate-500 mt-1">
            Upload your transparent PNG or WebP company stamp and authorized signature once. Stored in private server
            storage (never publicly exposed) and reusable on any invoice with one click.
          </p>
        </div>
        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-amber-50 text-[#711612] border border-[#D4AF37]/50 text-[10px] font-bold flex-shrink-0">
          <ShieldCheck className="w-3.5 h-3.5 text-[#D4AF37]" />
          <span>Super Admin Only</span>
        </span>
      </div>

      {error && (
        <div
          role="alert"
          className="p-3 bg-red-50 border border-red-200 text-red-800 text-xs font-semibold rounded-md flex items-center gap-2"
        >
          <AlertCircle className="w-4 h-4 text-red-600 flex-shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {success && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold rounded-md flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 flex-shrink-0" />
          <span>{success}</span>
        </div>
      )}

      {loading ? (
        <div className="py-8 flex items-center justify-center gap-2 text-xs text-slate-500">
          <RefreshCw className="w-4 h-4 animate-spin text-[#711612]" />
          <span>Loading Company Stamp &amp; Signature settings...</span>
        </div>
      ) : (
        <>
          {/* Two Independent Upload Cards */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* 1. Company Stamp Card */}
            <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-4 flex flex-col justify-between gap-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <div className="p-1.5 rounded-lg bg-[#711612]/10 text-[#711612]">
                    <Stamp className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="text-xs font-bold text-slate-800">Company Stamp Image</div>
                    <div className="text-[10px] text-slate-500">Transparent PNG or WebP (max 5 MB)</div>
                  </div>
                </div>
                {stamp && (
                  <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-bold">
                    Active
                  </span>
                )}
              </div>

              <div
                style={CHECKERBOARD_BG}
                className="h-36 rounded-lg border border-dashed border-slate-300 flex items-center justify-center p-3 overflow-hidden"
              >
                {stamp ? (
                  <img
                    src={stamp.dataUri}
                    alt="Company Stamp Preview"
                    className="max-h-full max-w-full object-contain"
                  />
                ) : (
                  <div className="text-center text-slate-400 text-xs">
                    <Stamp className="w-7 h-7 mx-auto mb-1 opacity-50" />
                    <div>No stamp uploaded yet</div>
                  </div>
                )}
              </div>

              {stamp && (
                <div className="text-[10px] text-slate-500 flex flex-wrap items-center justify-between gap-1 bg-white px-2.5 py-1.5 rounded border border-slate-200">
                  <span className="font-mono truncate max-w-[160px]" title={stamp.versionId}>
                    v: {stamp.versionId}
                  </span>
                  <span>
                    {stamp.widthPx}×{stamp.heightPx}px · {Math.max(1, Math.round(stamp.sizeBytes / 1024))} KB
                  </span>
                </div>
              )}

              <input
                ref={stampInputRef}
                type="file"
                accept="image/png,image/webp,.png,.webp"
                className="hidden"
                onChange={(e) => handleFileSelected('stamp', e.target.files?.[0])}
              />

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={uploadingType === 'stamp'}
                  onClick={() => stampInputRef.current?.click()}
                  data-testid="upload-stamp-btn"
                  className="flex-1 px-3 py-2 rounded-md bg-[#711612] hover:bg-[#57100d] text-white text-xs font-bold flex items-center justify-center gap-1.5 transition disabled:opacity-60"
                >
                  {uploadingType === 'stamp' ? (
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Upload className="w-3.5 h-3.5" />
                  )}
                  <span>{stamp ? 'Replace Stamp' : 'Upload Stamp'}</span>
                </button>
                {stamp && (
                  <button
                    type="button"
                    disabled={removingType === 'stamp'}
                    onClick={() => handleRemove('stamp')}
                    data-testid="remove-stamp-btn"
                    className="px-3 py-2 rounded-md bg-white hover:bg-red-50 text-red-700 border border-red-200 text-xs font-bold flex items-center gap-1 transition disabled:opacity-60"
                    title="Remove active stamp (historical invoices remain unchanged)"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Remove</span>
                  </button>
                )}
              </div>
            </div>

            {/* 2. Authorized Signature Card */}
            <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-4 flex flex-col justify-between gap-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <div className="p-1.5 rounded-lg bg-[#711612]/10 text-[#711612]">
                    <PenTool className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="text-xs font-bold text-slate-800">Authorized Signature Image</div>
                    <div className="text-[10px] text-slate-500">Transparent PNG or WebP (max 5 MB)</div>
                  </div>
                </div>
                {signature && (
                  <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-bold">
                    Active
                  </span>
                )}
              </div>

              <div
                style={CHECKERBOARD_BG}
                className="h-36 rounded-lg border border-dashed border-slate-300 flex items-center justify-center p-3 overflow-hidden"
              >
                {signature ? (
                  <img
                    src={signature.dataUri}
                    alt="Authorized Signature Preview"
                    className="max-h-full max-w-full object-contain"
                  />
                ) : (
                  <div className="text-center text-slate-400 text-xs">
                    <PenTool className="w-7 h-7 mx-auto mb-1 opacity-50" />
                    <div>No signature uploaded yet</div>
                  </div>
                )}
              </div>

              {signature && (
                <div className="text-[10px] text-slate-500 flex flex-wrap items-center justify-between gap-1 bg-white px-2.5 py-1.5 rounded border border-slate-200">
                  <span className="font-mono truncate max-w-[160px]" title={signature.versionId}>
                    v: {signature.versionId}
                  </span>
                  <span>
                    {signature.widthPx}×{signature.heightPx}px · {Math.max(1, Math.round(signature.sizeBytes / 1024))} KB
                  </span>
                </div>
              )}

              <input
                ref={sigInputRef}
                type="file"
                accept="image/png,image/webp,.png,.webp"
                className="hidden"
                onChange={(e) => handleFileSelected('signature', e.target.files?.[0])}
              />

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={uploadingType === 'signature'}
                  onClick={() => sigInputRef.current?.click()}
                  data-testid="upload-signature-btn"
                  className="flex-1 px-3 py-2 rounded-md bg-[#711612] hover:bg-[#57100d] text-white text-xs font-bold flex items-center justify-center gap-1.5 transition disabled:opacity-60"
                >
                  {uploadingType === 'signature' ? (
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Upload className="w-3.5 h-3.5" />
                  )}
                  <span>{signature ? 'Replace Signature' : 'Upload Signature'}</span>
                </button>
                {signature && (
                  <button
                    type="button"
                    disabled={removingType === 'signature'}
                    onClick={() => handleRemove('signature')}
                    data-testid="remove-signature-btn"
                    className="px-3 py-2 rounded-md bg-white hover:bg-red-50 text-red-700 border border-red-200 text-xs font-bold flex items-center gap-1 transition disabled:opacity-60"
                    title="Remove active signature (historical invoices remain unchanged)"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Remove</span>
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Default Dimensions & Placement Controls + Live Footer Preview */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/50 p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-xs font-bold text-slate-800">Default Size &amp; Invoice Footer Placement</div>
                <div className="text-[11px] text-slate-500">
                  Fine-tune how the stamp and signature sit on the final page of new approvals. Aspect ratios are always
                  locked.
                </div>
              </div>
              <button
                type="button"
                onClick={handleResetLayout}
                className="px-2.5 py-1.5 rounded-md bg-white hover:bg-slate-100 border border-slate-200 text-[11px] font-semibold text-slate-600 flex items-center gap-1"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Reset Defaults</span>
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
              {/* Company Stamp Size & Position */}
              <div className="bg-white rounded-lg border border-slate-200 p-3.5 space-y-3" data-testid="stamp-size-control">
                <div className="flex items-center justify-between gap-2">
                  <div className="font-bold text-slate-800 flex items-center gap-1.5">
                    <Stamp className="w-3.5 h-3.5 text-[#711612]" />
                    <span>Company Stamp Size</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span
                      data-testid="stamp-size-percent-badge"
                      className="px-2 py-0.5 rounded-full bg-amber-50 border border-[#D4AF37]/50 text-[#711612] font-mono font-bold text-[11px]"
                    >
                      {stampPercent}%
                    </span>
                    <button
                      type="button"
                      data-testid="reset-stamp-size-btn"
                      onClick={() => setStampConfig((p) => ({ ...p, widthPx: DEFAULT_STAMP_LAYOUT.widthPx }))}
                      className="px-2 py-0.5 rounded border border-slate-200 hover:bg-slate-100 text-[10px] font-semibold text-slate-600"
                    >
                      Reset
                    </button>
                  </div>
                </div>

                <div className="flex items-center gap-2.5">
                  <input
                    type="range"
                    min={MIN_SIZE_PCT}
                    max={MAX_SIZE_PCT}
                    step={1}
                    value={stampPercent}
                    data-testid="stamp-size-slider"
                    aria-label="Company Stamp Size percentage slider"
                    onChange={(e) =>
                      setStampConfig((p) => ({
                        ...p,
                        widthPx: percentToWidth(Number(e.target.value), DEFAULT_STAMP_LAYOUT.widthPx),
                      }))
                    }
                    className="flex-1 accent-[#711612] cursor-pointer"
                  />
                  <div className="flex items-center gap-1 flex-shrink-0">
                    <input
                      type="number"
                      min={MIN_SIZE_PCT}
                      max={MAX_SIZE_PCT}
                      step={1}
                      value={stampPercent}
                      data-testid="stamp-size-input"
                      aria-label="Company Stamp Size percentage"
                      onChange={(e) => {
                        const raw = Number(e.target.value);
                        if (!Number.isFinite(raw)) return;
                        setStampConfig((p) => ({
                          ...p,
                          widthPx: percentToWidth(raw, DEFAULT_STAMP_LAYOUT.widthPx),
                        }));
                      }}
                      className="w-16 rounded border border-slate-300 px-2 py-1 text-xs font-mono font-bold text-center"
                    />
                    <span className="text-[11px] font-bold text-slate-500">%</span>
                  </div>
                </div>
                <div className="text-[10px] text-slate-400">
                  Rendered width: <span className="font-mono font-semibold text-slate-600">{stampConfig.widthPx}px</span> (100% = {DEFAULT_STAMP_LAYOUT.widthPx}px · range {MIN_SIZE_PCT}%–{MAX_SIZE_PCT}%)
                </div>

                <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-100">
                  <label className="block">
                    <span className="text-[10px] font-semibold text-slate-500">Left X (px)</span>
                    <input
                      type="number"
                      min={-78}
                      max={520}
                      value={stampConfig.offsetX}
                      onChange={(e) => setStampConfig((p) => ({ ...p, offsetX: Number(e.target.value) || 0 }))}
                      className="mt-0.5 w-full rounded border border-slate-300 px-2 py-1 text-xs font-bold"
                    />
                  </label>
                  <label className="block">
                    <span className="text-[10px] font-semibold text-slate-500">Vertical Y (px)</span>
                    <input
                      type="number"
                      min={-90}
                      max={60}
                      value={stampConfig.offsetY}
                      onChange={(e) => setStampConfig((p) => ({ ...p, offsetY: Number(e.target.value) || 0 }))}
                      className="mt-0.5 w-full rounded border border-slate-300 px-2 py-1 text-xs font-bold"
                    />
                  </label>
                </div>
              </div>

              {/* Authorized Signature Size & Position */}
              <div className="bg-white rounded-lg border border-slate-200 p-3.5 space-y-3" data-testid="signature-size-control">
                <div className="flex items-center justify-between gap-2">
                  <div className="font-bold text-slate-800 flex items-center gap-1.5">
                    <PenTool className="w-3.5 h-3.5 text-[#711612]" />
                    <span>Authorized Signature Size</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span
                      data-testid="signature-size-percent-badge"
                      className="px-2 py-0.5 rounded-full bg-amber-50 border border-[#D4AF37]/50 text-[#711612] font-mono font-bold text-[11px]"
                    >
                      {sigPercent}%
                    </span>
                    <button
                      type="button"
                      data-testid="reset-signature-size-btn"
                      onClick={() => setSignatureConfig((p) => ({ ...p, widthPx: DEFAULT_SIG_LAYOUT.widthPx }))}
                      className="px-2 py-0.5 rounded border border-slate-200 hover:bg-slate-100 text-[10px] font-semibold text-slate-600"
                    >
                      Reset
                    </button>
                  </div>
                </div>

                <div className="flex items-center gap-2.5">
                  <input
                    type="range"
                    min={MIN_SIZE_PCT}
                    max={MAX_SIZE_PCT}
                    step={1}
                    value={sigPercent}
                    data-testid="signature-size-slider"
                    aria-label="Authorized Signature Size percentage slider"
                    onChange={(e) =>
                      setSignatureConfig((p) => ({
                        ...p,
                        widthPx: percentToWidth(Number(e.target.value), DEFAULT_SIG_LAYOUT.widthPx),
                      }))
                    }
                    className="flex-1 accent-[#711612] cursor-pointer"
                  />
                  <div className="flex items-center gap-1 flex-shrink-0">
                    <input
                      type="number"
                      min={MIN_SIZE_PCT}
                      max={MAX_SIZE_PCT}
                      step={1}
                      value={sigPercent}
                      data-testid="signature-size-input"
                      aria-label="Authorized Signature Size percentage"
                      onChange={(e) => {
                        const raw = Number(e.target.value);
                        if (!Number.isFinite(raw)) return;
                        setSignatureConfig((p) => ({
                          ...p,
                          widthPx: percentToWidth(raw, DEFAULT_SIG_LAYOUT.widthPx),
                        }));
                      }}
                      className="w-16 rounded border border-slate-300 px-2 py-1 text-xs font-mono font-bold text-center"
                    />
                    <span className="text-[11px] font-bold text-slate-500">%</span>
                  </div>
                </div>
                <div className="text-[10px] text-slate-400">
                  Rendered width: <span className="font-mono font-semibold text-slate-600">{signatureConfig.widthPx}px</span> (100% = {DEFAULT_SIG_LAYOUT.widthPx}px · range {MIN_SIZE_PCT}%–{MAX_SIZE_PCT}%)
                </div>

                <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-100">
                  <label className="block">
                    <span className="text-[10px] font-semibold text-slate-500">Left X (px)</span>
                    <input
                      type="number"
                      min={-78}
                      max={520}
                      value={signatureConfig.offsetX}
                      onChange={(e) => setSignatureConfig((p) => ({ ...p, offsetX: Number(e.target.value) || 0 }))}
                      className="mt-0.5 w-full rounded border border-slate-300 px-2 py-1 text-xs font-bold"
                    />
                  </label>
                  <label className="block">
                    <span className="text-[10px] font-semibold text-slate-500">Vertical Y (px)</span>
                    <input
                      type="number"
                      min={-90}
                      max={60}
                      value={signatureConfig.offsetY}
                      onChange={(e) => setSignatureConfig((p) => ({ ...p, offsetY: Number(e.target.value) || 0 }))}
                      className="mt-0.5 w-full rounded border border-slate-300 px-2 py-1 text-xs font-bold"
                    />
                  </label>
                </div>
              </div>
            </div>

            {hasLayoutWarning && (
              <div
                role="alert"
                className="p-3 rounded-lg bg-amber-50 border border-amber-300 text-amber-900 text-xs font-semibold flex items-center gap-2"
              >
                <AlertCircle className="w-4 h-4 text-amber-600 flex-shrink-0" />
                <span>
                  {stampOutOfBounds ? 'Company Stamp ' : 'Authorized Signature '}
                  exceeds the printable A4 area (794 px wide). Reduce the size or adjust Horizontal X before saving.
                </span>
              </div>
            )}

            {/* Live Scaled Invoice Footer Placement Preview */}
            <div className="space-y-1.5">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                Live Invoice Footer Preview (Final Page Signature Zone)
              </div>
              <div className="w-full overflow-x-auto rounded-lg border border-slate-300 bg-white">
                <div
                  dir="ltr"
                  style={{
                    width: '794px',
                    height: `${previewHeight}px`,
                    position: 'relative',
                    backgroundColor: '#ffffff',
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'flex-end',
                    overflow: 'hidden',
                  }}
                >
                  <div style={{ paddingLeft: '78px', paddingBottom: '16px', position: 'relative' }}>
                    <div style={{ position: 'relative', width: '150px', textAlign: 'center' }}>
                      {signature && (
                        <img
                          src={signature.dataUri}
                          data-testid="live-preview-signature"
                          alt="Signature placement preview"
                          style={{
                            position: 'absolute',
                            left: `${signatureConfig.offsetX}px`,
                            bottom: `${38 - signatureConfig.offsetY}px`,
                            width: `${signatureConfig.widthPx}px`,
                            maxWidth: 'none',
                            maxHeight: `${sigMaxH}px`,
                            height: 'auto',
                            objectFit: 'contain',
                            pointerEvents: 'none',
                            zIndex: 2,
                          }}
                        />
                      )}
                      {stamp && (
                        <img
                          src={stamp.dataUri}
                          data-testid="live-preview-stamp"
                          alt="Stamp placement preview"
                          style={{
                            position: 'absolute',
                            left: `${stampConfig.offsetX}px`,
                            bottom: `${16 - stampConfig.offsetY}px`,
                            width: `${stampConfig.widthPx}px`,
                            maxWidth: 'none',
                            maxHeight: `${stampMaxH}px`,
                            height: 'auto',
                            objectFit: 'contain',
                            pointerEvents: 'none',
                            zIndex: 2,
                          }}
                        />
                      )}
                      <div style={{ height: '32px' }} />
                      <div style={{ width: '100%', height: '1px', backgroundColor: '#777777' }} />
                      <div
                        dir="rtl"
                        style={{
                          marginTop: '8px',
                          fontSize: '15px',
                          fontWeight: 700,
                          color: '#2b2b2b',
                          lineHeight: 1.4,
                        }}
                      >
                        واژام یاسین قادر
                      </div>
                    </div>
                  </div>
                  <div
                    dir="rtl"
                    style={{
                      padding: '0 28px 14px 28px',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '12px',
                      borderTop: '1px dashed #e2e8f0',
                      paddingTop: '8px',
                    }}
                  >
                    <img
                      src="/invoice-logo.png"
                      alt="Order Center"
                      style={{ width: '40px', height: '40px', borderRadius: '50%', objectFit: 'contain' }}
                    />
                    <span className="text-[11px] text-slate-500">
                      ناونیشان/ سلێمانی - بەختیاری تازە - خوار زانکۆی پۆلەتەکنیکی سلێمانی - خوار فەلافیلۆ
                    </span>
                  </div>
                </div>
              </div>
            </div>

            <div className="flex justify-end">
              <button
                type="button"
                disabled={savingLayout || hasLayoutWarning}
                onClick={handleSaveLayout}
                data-testid="save-stamp-layout-btn"
                className="px-4 py-2 bg-[#711612] hover:bg-[#57100d] text-white text-xs font-bold rounded-md shadow flex items-center gap-1.5 transition disabled:opacity-60"
              >
                {savingLayout ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                <span>{savingLayout ? 'Saving Layout...' : 'Save Size & Position'}</span>
              </button>
            </div>
          </div>

          {/* Collapsible Security Audit Log */}
          <div className="border-t border-slate-200 pt-3">
            <button
              type="button"
              onClick={() => setShowAudit((v) => !v)}
              className="flex items-center justify-between w-full text-xs font-bold text-slate-600 hover:text-slate-900"
            >
              <span className="flex items-center gap-1.5">
                <History className="w-3.5 h-3.5 text-[#711612]" />
                <span>Stamp &amp; Signature Audit Log ({auditLog.length})</span>
              </span>
              {showAudit ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            </button>
            {showAudit && (
              <div className="mt-2 max-h-52 overflow-y-auto rounded-lg border border-slate-200 divide-y divide-slate-100 text-[11px]">
                {auditLog.length === 0 ? (
                  <div className="p-3 text-slate-400 text-center">No stamp or signature actions recorded yet.</div>
                ) : (
                  auditLog.map((entry) => (
                    <div key={entry.id} className="p-2.5 flex flex-wrap items-center justify-between gap-2 bg-white">
                      <div className="min-w-0">
                        <span className="font-bold text-slate-800">{entry.action.replace(/_/g, ' ')}</span>
                        {entry.invoiceId && (
                          <span className="ml-1.5 px-1.5 py-0.5 rounded bg-amber-50 text-[#711612] font-mono text-[10px] font-bold">
                            #{entry.invoiceId}
                          </span>
                        )}
                        <div className="text-slate-500 text-[10px] mt-0.5">{entry.details}</div>
                      </div>
                      <div className="text-right text-[10px] text-slate-400 flex-shrink-0">
                        <div>{entry.performedByName || entry.performedBy}</div>
                        <div>{new Date(entry.performedAt).toLocaleString()}</div>
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
};
