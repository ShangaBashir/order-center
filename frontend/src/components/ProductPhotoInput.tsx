import React, { useState, useRef, useEffect } from 'react';
import { Upload, Link2, X, CheckCircle2, Image as ImageIcon } from 'lucide-react';
import { compressImageFile } from '../utils/imageCompress';

interface ProductPhotoInputProps {
  value: string;
  onChange: (val: string) => void;
  /** Told when an uploaded photo starts/stops being prepared (resized), so the form can wait */
  onProcessingChange?: (processing: boolean) => void;
  label?: string;
  required?: boolean;
}

export const ProductPhotoInput: React.FC<ProductPhotoInputProps> = ({
  value,
  onChange,
  onProcessingChange,
  label = 'Product Photo',
  required = true,
}) => {
  // Determine if current value is uploaded base64 data URL
  const isUploadedBase64 = value ? value.startsWith('data:image') : false;

  // Active mode: either 'link' or 'upload'
  const [mode, setMode] = useState<'link' | 'upload'>(() => {
    return isUploadedBase64 ? 'upload' : 'link';
  });

  const [dragActive, setDragActive] = useState(false);
  const [imageError, setImageError] = useState(false);
  const [imageLoaded, setImageLoaded] = useState<boolean>(() => isUploadedBase64);
  const [processing, setProcessing] = useState(false);
  const [uploadError, setUploadError] = useState('');
  const [linkInput, setLinkInput] = useState(() => (isUploadedBase64 ? '' : value || ''));
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Sync internal state when external value changes
  useEffect(() => {
    setImageError(false);
    if (value && value.startsWith('data:image')) {
      setMode('upload');
      setLinkInput('');
      setImageLoaded(true);
    } else if (value) {
      setMode('link');
      setLinkInput(value);
      setImageLoaded(false);
    } else {
      setLinkInput('');
      setImageLoaded(false);
    }
  }, [value]);

  const handleFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const file = files[0];
    setUploadError('');
    if (!file.type.startsWith('image/')) {
      setUploadError('Please select a valid image file (PNG, JPG, WEBP, or SVG).');
      return;
    }
    setProcessing(true);
    onProcessingChange?.(true);
    try {
      // Resize and compress in the browser so the order stays small enough to save
      const dataUrl = await compressImageFile(file);
      setImageError(false);
      onChange(dataUrl);
    } catch (err: any) {
      setUploadError(err?.message || 'Could not process this photo. Please try another photo or use a photo link.');
    } finally {
      setProcessing(false);
      onProcessingChange?.(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleLinkChange = (url: string) => {
    setImageError(false);
    setImageLoaded(false);
    setLinkInput(url);
    onChange(url.trim());
  };

  const handleClear = () => {
    setLinkInput('');
    setImageError(false);
    setImageLoaded(false);
    setUploadError('');
    onChange('');
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const hasPhoto = !!value && value.trim().length > 0;
  // Hide link input, upload dropzone, and toggle as soon as an uploaded image is attached
  // or a pasted/entered image link has loaded successfully.
  const photoConfirmed = hasPhoto && !imageError && (isUploadedBase64 || imageLoaded);

  return (
    <div className="sm:col-span-2 space-y-2.5">
      {/* Header with Mode Toggle (toggle & hint hide once photo is attached) */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <label className="block text-xs font-bold text-slate-700">
            {label}{' '}
            {required ? (
              <span className="text-red-500 font-bold">*</span>
            ) : (
              <span className="text-[10px] text-slate-400 font-normal">(Optional)</span>
            )}
          </label>
          {!photoConfirmed && (
            <span className="text-[11px] text-slate-500">
              Choose 1 option: provide a photo by web link or by uploading.
            </span>
          )}
        </div>

        {/* 2-Option Selector: By Link vs By Upload (hidden once photo is attached) */}
        {!photoConfirmed && (
          <div className="inline-flex p-1 bg-slate-100 rounded-lg border border-slate-200/80 self-start sm:self-auto">
            <button
              type="button"
              onClick={() => setMode('link')}
              className={`px-3 py-1 rounded-md text-xs font-bold flex items-center gap-1.5 transition-all ${
                mode === 'link'
                  ? 'bg-white text-[#711612] shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Link2 className="w-3.5 h-3.5" />
              <span>By Link</span>
            </button>
            <button
              type="button"
              onClick={() => setMode('upload')}
              className={`px-3 py-1 rounded-md text-xs font-bold flex items-center gap-1.5 transition-all ${
                mode === 'upload'
                  ? 'bg-white text-[#711612] shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Upload className="w-3.5 h-3.5" />
              <span>By Upload</span>
            </button>
          </div>
        )}
      </div>

      {/* Option 1: By Link (hidden once photo is attached) */}
      {!photoConfirmed && mode === 'link' && (
        <div className="space-y-1">
          <div className="relative">
            <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-400">
              <Link2 className="w-4 h-4" />
            </div>
            <input
              type="text"
              value={linkInput}
              onChange={(e) => handleLinkChange(e.target.value)}
              placeholder="Paste image web address (https://...)"
              className="w-full text-sm border border-slate-300 rounded-md py-2 pl-9 pr-9 focus:border-[#711612] focus:ring-1 focus:ring-[#711612]/30 shadow-sm font-mono text-xs placeholder:font-sans placeholder:text-slate-400"
            />
            {linkInput && (
              <button
                type="button"
                onClick={handleClear}
                className="absolute inset-y-0 right-0 pr-3 flex items-center text-slate-400 hover:text-red-500 transition-colors"
                title="Clear photo"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
          <p className="text-[11px] text-slate-400">
            Paste a direct URL to the product picture from the manufacturer or store.
          </p>
        </div>
      )}

      {/* Option 2: By Upload (hidden once photo is attached) */}
      {!photoConfirmed && mode === 'upload' && (
        <div>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => handleFiles(e.target.files)}
          />
          <div
            onClick={() => fileInputRef.current?.click()}
            onDragOver={(e) => {
              e.preventDefault();
              setDragActive(true);
            }}
            onDragLeave={() => setDragActive(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragActive(false);
              handleFiles(e.dataTransfer.files);
            }}
            className={`border-2 border-dashed rounded-xl p-4 text-center cursor-pointer transition-all ${
              dragActive
                ? 'border-[#711612] bg-[#711612]/5'
                : 'border-slate-300 hover:border-[#711612] bg-slate-50/70 hover:bg-slate-50'
            }`}
          >
            <div className="w-10 h-10 rounded-full bg-[#711612]/10 text-[#711612] flex items-center justify-center mx-auto mb-2">
              <Upload className="w-5 h-5" />
            </div>
            <p className="text-xs font-bold text-slate-700">
              {processing ? 'Preparing photo…' : 'Click to upload product photo or drag & drop'}
            </p>
            <p className="text-[11px] text-slate-400 mt-0.5">PNG, JPG, WEBP, or SVG. Large photos are resized automatically.</p>
          </div>
          {uploadError && (
            <p className="mt-1.5 text-[11px] font-semibold text-red-600">{uploadError}</p>
          )}
        </div>
      )}

      {/* Live Preview Card */}
      {hasPhoto && (
        <div className="flex flex-wrap sm:flex-nowrap items-center gap-3 p-3 bg-slate-50 rounded-xl border border-slate-200">
          <div className="w-16 h-16 rounded-lg overflow-hidden border border-slate-200 bg-white flex-shrink-0 flex items-center justify-center relative">
            {imageError ? (
              <div className="text-center p-1 text-[9px] text-red-500 font-bold flex flex-col items-center">
                <ImageIcon className="w-4 h-4 mb-0.5" />
                <span>Invalid Image</span>
              </div>
            ) : (
              <img
                src={value}
                alt="Product Preview"
                className="w-full h-full object-cover"
                onLoad={() => {
                  setImageError(false);
                  setImageLoaded(true);
                }}
                onError={() => {
                  setImageLoaded(false);
                  setImageError(true);
                }}
              />
            )}
          </div>

          <div className="flex-1 min-w-0">
            <div className="text-xs font-bold text-slate-800 flex items-center gap-1.5 flex-wrap">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 flex-shrink-0" />
              <span>Product photo attached</span>
              <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-slate-200/80 text-slate-700 uppercase">
                {isUploadedBase64 ? 'Uploaded File' : 'Web Link'}
              </span>
            </div>
            <p className="text-[11px] text-slate-500 truncate mt-0.5 font-mono">
              {isUploadedBase64 ? 'Image stored with order' : value}
            </p>
          </div>

          <button
            type="button"
            onClick={handleClear}
            className="px-3 py-1.5 text-xs font-bold text-red-600 hover:bg-red-50 border border-red-200 rounded-lg transition flex-shrink-0"
          >
            Remove
          </button>
        </div>
      )}
    </div>
  );
};
