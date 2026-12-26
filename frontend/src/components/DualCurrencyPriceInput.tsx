import React from 'react';
import { Calculator } from 'lucide-react';

export interface MonetarySectionState {
  usd: string;
  iqd: string;
  exchangeRate: string;
  sourceCurrency: 'USD' | 'IQD';
}

export const roundUsd = (val: number, precision = 2): number => {
  const factor = Math.pow(10, precision);
  return Math.round(val * factor) / factor;
};

export const formatUsdValue = (val: number, precision = 2): string => {
  if (!Number.isFinite(val) || val <= 0) return val === 0 ? '0' : '';
  const rounded = roundUsd(val, precision);
  return String(rounded);
};

export const parseMonetaryNumber = (raw: string): number => {
  const trimmed = (raw || '').trim();
  if (!trimmed) return 0;
  const n = Number(trimmed);
  return Number.isFinite(n) && n >= 0 ? n : 0;
};

export const parseValidRate = (raw: string): number => {
  const n = Number((raw || '').trim());
  return Number.isFinite(n) && n >= 1 && n <= 1000000 ? n : 0;
};

export const createMonetaryState = (
  usd: number | undefined,
  iqd: number | undefined,
  exchangeRate: number,
  sourceCurrency: 'USD' | 'IQD' = 'USD',
  usdPrecision = 2
): MonetarySectionState => {
  const safeRate = Number.isFinite(exchangeRate) && exchangeRate >= 1 ? exchangeRate : 1500;
  const hasUsd = usd !== undefined && usd !== null && Number.isFinite(Number(usd)) && Number(usd) > 0;
  const hasIqd = iqd !== undefined && iqd !== null && Number.isFinite(Number(iqd)) && Number(iqd) > 0;

  let usdStr = '';
  let iqdStr = '';

  if (hasUsd && hasIqd) {
    usdStr = formatUsdValue(Number(usd), usdPrecision);
    iqdStr = String(Math.round(Number(iqd)));
  } else if (hasUsd) {
    usdStr = formatUsdValue(Number(usd), usdPrecision);
    iqdStr = String(Math.round(Number(usd) * safeRate));
  } else if (hasIqd) {
    iqdStr = String(Math.round(Number(iqd)));
    usdStr = formatUsdValue(Number(iqd) / safeRate, usdPrecision);
  }

  return {
    usd: usdStr,
    iqd: iqdStr,
    exchangeRate: String(safeRate),
    sourceCurrency: sourceCurrency === 'IQD' ? 'IQD' : 'USD',
  };
};

export const validateMonetarySection = (
  label: string,
  state: MonetarySectionState,
  requiredPositive = false
): string | null => {
  const rate = Number((state.exchangeRate || '').trim());
  if (!Number.isFinite(rate) || rate < 1 || rate > 1000000) {
    return `${label}: Please enter a valid exchange rate (between 1 and 1,000,000 IQD per USD).`;
  }

  const usdRaw = (state.usd || '').trim();
  const iqdRaw = (state.iqd || '').trim();

  if (usdRaw !== '') {
    const usdNum = Number(usdRaw);
    if (!Number.isFinite(usdNum) || usdNum < 0) {
      return `${label} ($): Please enter a valid non-negative amount.`;
    }
  }
  if (iqdRaw !== '') {
    const iqdNum = Number(iqdRaw);
    if (!Number.isFinite(iqdNum) || iqdNum < 0) {
      return `${label} (IQD): Please enter a valid non-negative amount.`;
    }
  }

  if (requiredPositive) {
    const usdNum = parseMonetaryNumber(usdRaw);
    const iqdNum = parseMonetaryNumber(iqdRaw);
    if (usdNum <= 0 && iqdNum <= 0) {
      return `${label}: Please enter a valid amount greater than 0.`;
    }
  }

  return null;
};

interface DualCurrencyPriceInputProps {
  idPrefix: string;
  sectionTitle: string;
  usdLabel: string;
  iqdLabel: string;
  value: MonetarySectionState;
  onChange: (next: MonetarySectionState) => void;
  required?: boolean;
  accentClass?: string;
  usdPrecision?: number;
}

export const DualCurrencyPriceInput: React.FC<DualCurrencyPriceInputProps> = ({
  idPrefix,
  sectionTitle,
  usdLabel,
  iqdLabel,
  value,
  onChange,
  required = false,
  accentClass = 'border-slate-200 bg-slate-50/60',
  usdPrecision = 2,
}) => {
  const rate = parseValidRate(value.exchangeRate);
  const rateInvalid = !rate;

  const sanitizeNumericInput = (raw: string): string | null => {
    const trimmed = raw.trim();
    if (trimmed === '') return '';
    if (trimmed.startsWith('-')) return null;
    if (!/^\d*\.?\d*$/.test(trimmed)) return null;
    return trimmed;
  };

  const handleUsdChange = (raw: string) => {
    const clean = sanitizeNumericInput(raw);
    if (clean === null) return;

    if (clean === '') {
      onChange({ ...value, usd: '', iqd: '', sourceCurrency: 'USD' });
      return;
    }

    const num = Number(clean);
    const nextIqd = Number.isFinite(num) && rate > 0 ? String(Math.round(num * rate)) : value.iqd;
    onChange({
      ...value,
      usd: clean,
      iqd: nextIqd,
      sourceCurrency: 'USD',
    });
  };

  const handleIqdChange = (raw: string) => {
    const clean = sanitizeNumericInput(raw);
    if (clean === null) return;

    if (clean === '') {
      onChange({ ...value, usd: '', iqd: '', sourceCurrency: 'IQD' });
      return;
    }

    const num = Number(clean);
    const nextUsd = Number.isFinite(num) && rate > 0 ? formatUsdValue(num / rate, usdPrecision) : value.usd;
    onChange({
      ...value,
      usd: nextUsd,
      iqd: clean,
      sourceCurrency: 'IQD',
    });
  };

  const handleRateChange = (raw: string) => {
    const clean = sanitizeNumericInput(raw);
    if (clean === null) return;

    const newRate = Number(clean);
    if (!Number.isFinite(newRate) || newRate < 1) {
      onChange({ ...value, exchangeRate: clean });
      return;
    }

    // Recalculate ONLY the secondary currency based on sourceCurrency (prevents loops)
    if (value.sourceCurrency === 'USD') {
      const nextIqd = value.usd.trim() !== '' ? String(Math.round(parseMonetaryNumber(value.usd) * newRate)) : '';
      onChange({ ...value, exchangeRate: clean, iqd: nextIqd });
    } else {
      const nextUsd = value.iqd.trim() !== '' ? formatUsdValue(parseMonetaryNumber(value.iqd) / newRate, usdPrecision) : '';
      onChange({ ...value, exchangeRate: clean, usd: nextUsd });
    }
  };

  return (
    <div
      data-testid={`${idPrefix}-section`}
      className={`sm:col-span-2 rounded-lg border p-4 space-y-3 shadow-2xs ${accentClass}`}
    >
      {/* Section Header + Independent Exchange Rate */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2 border-b border-slate-200/80">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-xs font-extrabold text-slate-800 uppercase tracking-wider">
            {sectionTitle}
            {required ? ' *' : ''}
          </span>
        </div>

        {/* Independent Exchange Rate Config */}
        <div className="flex items-center gap-1.5 text-xs">
          <Calculator className="w-3.5 h-3.5 text-[#711612] flex-shrink-0" />
          <label
            htmlFor={`${idPrefix}-rate`}
            className="text-[11px] font-semibold text-slate-600 whitespace-nowrap"
          >
            1 USD =
          </label>
          <input
            id={`${idPrefix}-rate`}
            data-testid={`${idPrefix}-rate`}
            type="text"
            inputMode="decimal"
            value={value.exchangeRate}
            onChange={(e) => handleRateChange(e.target.value)}
            placeholder="1500"
            className={`w-24 text-xs font-mono font-bold text-slate-800 bg-white border rounded-md py-1 px-2 focus:border-[#711612] focus:outline-none shadow-2xs ${
              rateInvalid ? 'border-red-400 ring-1 ring-red-200' : 'border-slate-300'
            }`}
          />
          <span className="text-[11px] font-bold text-slate-500">IQD</span>
        </div>
      </div>

      {rateInvalid && (
        <p className="text-[11px] font-semibold text-red-600">
          Enter a valid exchange rate (at least 1 IQD per USD) for automatic conversion.
        </p>
      )}

      {/* Dual Inputs: USD & IQD */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label
            htmlFor={`${idPrefix}-usd`}
            className="block text-xs font-bold text-slate-700 mb-1"
          >
            {usdLabel}
            {required ? ' *' : ''}
          </label>
          <div className="relative">
            <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-bold text-slate-400">
              $
            </span>
            <input
              id={`${idPrefix}-usd`}
              data-testid={`${idPrefix}-usd`}
              type="text"
              inputMode="decimal"
              value={value.usd}
              onChange={(e) => handleUsdChange(e.target.value)}
              placeholder="0.00"
              className="w-full text-sm border border-slate-300 rounded-md py-2 pl-7 pr-3 bg-white focus:border-[#711612] shadow-sm font-mono text-slate-900"
            />
          </div>
        </div>

        <div>
          <label
            htmlFor={`${idPrefix}-iqd`}
            className="block text-xs font-bold text-slate-700 mb-1"
          >
            {iqdLabel}
            {required ? ' *' : ''}
          </label>
          <div className="relative">
            <input
              id={`${idPrefix}-iqd`}
              data-testid={`${idPrefix}-iqd`}
              type="text"
              inputMode="decimal"
              value={value.iqd}
              onChange={(e) => handleIqdChange(e.target.value)}
              placeholder="0"
              className="w-full text-sm border border-slate-300 rounded-md py-2 pl-3 pr-12 bg-white focus:border-[#711612] shadow-sm font-mono text-slate-900"
            />
            <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[11px] font-bold text-slate-400">
              IQD
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};

interface ShippingFeeGroupProps {
  idPrefix: string;
  weightKg: string;
  onWeightKgChange: (next: string) => void;
  costShipping: MonetarySectionState;
  onCostShippingChange: (next: MonetarySectionState) => void;
  sellShipping: MonetarySectionState;
  onSellShippingChange: (next: MonetarySectionState) => void;
}

export const ShippingFeeGroup: React.FC<ShippingFeeGroupProps> = ({
  idPrefix,
  weightKg,
  onWeightKgChange,
  costShipping,
  onCostShippingChange,
  sellShipping,
  onSellShippingChange,
}) => {
  const handleWeightChange = (raw: string) => {
    const trimmed = raw.trim();
    if (trimmed === '') {
      onWeightKgChange('');
      return;
    }
    if (trimmed.startsWith('-')) return;
    // Accept integers and decimal values with "." (e.g. 0.5, 1.25, 2.5)
    if (!/^\d*\.?\d*$/.test(trimmed)) return;
    onWeightKgChange(trimmed);
  };

  return (
    <div
      data-testid={`${idPrefix}-group`}
      className="sm:col-span-2 rounded-lg border border-sky-200/90 bg-sky-50/30 p-4 space-y-3 shadow-2xs"
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2 border-b border-sky-200/70">
        <span className="text-xs font-extrabold text-slate-800 uppercase tracking-wider">
          Shipping Fee
        </span>
        <span className="text-[11px] text-slate-500">
          Enter weight in kg (supports decimals like 0.5, 1.25) and cost / sell shipping fees
        </span>
      </div>

      {/* 1. Quantity by Kilogram (above the 4 shipping fee inputs) */}
      <div>
        <label
          htmlFor={`${idPrefix}-weight-kg`}
          className="block text-xs font-bold text-slate-700 mb-1"
        >
          Quantity (kg)
        </label>
        <div className="relative sm:max-w-xs">
          <input
            id={`${idPrefix}-weight-kg`}
            data-testid={`${idPrefix}-weight-kg`}
            type="text"
            inputMode="decimal"
            value={weightKg}
            onChange={(e) => handleWeightChange(e.target.value)}
            placeholder="0.0"
            className="w-full text-sm border border-slate-300 rounded-md py-2 pl-3 pr-10 bg-white focus:border-[#711612] shadow-sm font-mono text-slate-900"
          />
          <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[11px] font-bold text-slate-400">
            kg
          </span>
        </div>
      </div>

      {/* 2. First 2 inputs: Cost Shipping Fee ($ and IQD) */}
      <DualCurrencyPriceInput
        idPrefix={`${idPrefix}-cost`}
        sectionTitle="Cost Shipping Fee"
        usdLabel="Cost Shipping Fee ($)"
        iqdLabel="Cost Shipping Fee (IQD)"
        value={costShipping}
        onChange={onCostShippingChange}
        accentClass="border-slate-200 bg-white"
      />

      {/* 3. Second 2 inputs: Sell Shipping Fee ($ and IQD) */}
      <DualCurrencyPriceInput
        idPrefix={`${idPrefix}-sell`}
        sectionTitle="Sell Shipping Fee"
        usdLabel="Sell Shipping Fee ($)"
        iqdLabel="Sell Shipping Fee (IQD)"
        value={sellShipping}
        onChange={onSellShippingChange}
        accentClass="border-sky-200 bg-white"
      />
    </div>
  );
};
