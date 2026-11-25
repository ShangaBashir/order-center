import React from 'react';
import {
  ShoppingBag, Warehouse, Plane, MapPin, CheckCircle2, Check, XCircle, Clock,
} from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';
import { useFeature } from '../context/FeatureFlagsContext';
import { StatusHistoryItem } from '../types';
import { useLocalDates } from '../utils/localDates';

/**
 * Customer-facing order progress stepper (My Orders card + customer tracking result).
 * The admin screens keep using StatusTimeline; this component does not touch it.
 */

const STEP_ICONS = [ShoppingBag, Warehouse, Plane, MapPin, CheckCircle2];
const TOTAL_STEPS = STEP_ICONS.length;

/** Maps any stored status (including legacy names) to a step index 0..4, or -1 for canceled. */
export const getProgressStepIndex = (raw?: string): number => {
  const s = (raw || '').toLowerCase().trim();
  if (s === 'canceled' || s === 'cancelled') return -1;
  if (s === 'received in warehouse' || s === 'in office' || s === 'in warehouse') return 1;
  if (s === 'dispatched from warehouse' || s === 'dispatched' || s === 'in transit' || s === 'shipped') return 2;
  if (s === 'arrived') return 3;
  if (s === 'done' || s === 'delivered' || s === 'completed') return 4;
  return 0; // Purchased / Pending / unknown
};

interface OrderProgressStepperProps {
  status: string;
  statusHistory?: StatusHistoryItem[];
  /** compact = My Orders card; full = tracking result with dates per step */
  variant?: 'compact' | 'full';
  estimatedDelivery?: string;
}

export const OrderProgressStepper: React.FC<OrderProgressStepperProps> = ({
  status,
  statusHistory = [],
  variant = 'compact',
  estimatedDelivery,
}) => {
  const { t, direction } = useLanguage();
  const { date: formatDisplayDate, dateTime: formatDateTime } = useLocalDates();
  // Switch: Admin -> Settings -> Website sections -> orderProgressStepper (off: status badge only)
  const stepperOn = useFeature('orderProgressStepper');
  const isRtl = direction === 'rtl';
  const isFull = variant === 'full';

  const rawIndex = getProgressStepIndex(status);
  const isCanceled = rawIndex === -1;

  // For a canceled order, show how far it got before it was canceled.
  const reachedBeforeCancel = isCanceled
    ? statusHistory.reduce((max, h) => Math.max(max, getProgressStepIndex(h.status)), 0)
    : 0;
  const currentIndex = isCanceled ? reachedBeforeCancel : rawIndex;
  const isDone = !isCanceled && currentIndex === TOTAL_STEPS - 1;

  // Latest date per step from the history
  const stepDates: (string | undefined)[] = Array(TOTAL_STEPS).fill(undefined);
  let canceledDate: string | undefined;
  statusHistory.forEach((h) => {
    const idx = getProgressStepIndex(h.status);
    if (idx === -1) canceledDate = h.date;
    else stepDates[idx] = h.date;
  });

  const fullName = (i: number) => t(`progress.s${i + 1}`);
  // A step without a date: still to come, or never reached because the order was canceled
  const noDate = (i: number) => (isCanceled && i > currentIndex ? t('progress.notReached') : t('progress.pending'));

  if (!stepperOn) {
    const badgeClass = isCanceled
      ? 'bg-red-100 text-red-800 border-red-300'
      : isDone
        ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
        : 'bg-amber-100 text-amber-900 border-amber-300';
    return (
      <span data-testid="order-status-badge-only" className={`inline-flex items-center px-2.5 py-1 rounded-full text-xs font-bold border w-fit ${badgeClass}`}>
        {isCanceled ? t('progress.canceled') : fullName(currentIndex)}
      </span>
    );
  }
  const shortName = (i: number) => t(`progress.s${i + 1}.short`);

  const stepLine = t('progress.step')
    .replace('{n}', String(currentIndex + 1))
    .replace('{total}', String(TOTAL_STEPS));

  const fillPercent = (currentIndex / (TOTAL_STEPS - 1)) * 100;
  // The track runs between the centres of the first and last node (10% .. 90% of a 5-column grid).
  const trackStyle: React.CSSProperties = { insetInlineStart: '10%', insetInlineEnd: '10%' };
  const fillStyle: React.CSSProperties = { insetInlineStart: '10%', width: `${fillPercent * 0.8}%` };

  const nodeSize = isFull ? 'w-10 h-10 sm:w-11 sm:h-11' : 'w-8 h-8 sm:w-9 sm:h-9';
  const iconSize = isFull ? 'w-[18px] h-[18px] sm:w-5 sm:h-5' : 'w-4 h-4';

  const fillGradient = isCanceled
    ? 'bg-slate-300'
    : isRtl
    ? 'bg-gradient-to-l from-[#711612] to-[#D4AF37]'
    : 'bg-gradient-to-r from-[#711612] to-[#D4AF37]';

  return (
    <div
      dir={direction}
      className={`w-full ${isFull ? 'space-y-5' : 'space-y-3'}`}
      role="group"
      aria-label={t('progress.ariaLabel')}
    >
      {/* Readable summary line */}
      <div className="flex items-center justify-between gap-2 min-w-0">
        {isCanceled ? (
          <div className="flex items-center gap-1.5 text-rose-700 font-bold text-xs sm:text-sm min-w-0">
            <XCircle className="w-4 h-4 flex-shrink-0" />
            <span className="truncate">{t('progress.canceled')}</span>
          </div>
        ) : (
          <div className="flex items-center gap-1.5 text-xs sm:text-sm min-w-0">
            {isDone ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 flex-shrink-0" />
            ) : (
              <span className="relative flex w-2 h-2 flex-shrink-0">
                <span className="absolute inset-0 rounded-full bg-[#D4AF37] animate-soft-ring" />
                <span className="relative w-2 h-2 rounded-full bg-[#D4AF37]" />
              </span>
            )}
            <span className="text-slate-500 font-medium whitespace-nowrap">{stepLine}</span>
            <span className="text-slate-300">·</span>
            <span className={`font-bold truncate ${isDone ? 'text-emerald-700' : 'text-[#711612]'}`}>
              {fullName(currentIndex)}
            </span>
          </div>
        )}
        {isFull && !isCanceled && !isDone && estimatedDelivery && (
          <div className="hidden sm:flex items-center gap-1 text-[11px] text-slate-500 whitespace-nowrap">
            <Clock className="w-3.5 h-3.5 text-[#D4AF37]" />
            <span>{t('progress.eta')}:</span>
            <span className="font-bold text-slate-700"><bdi>{formatDisplayDate(estimatedDelivery)}</bdi></span>
          </div>
        )}
      </div>

      {/* Stepper */}
      <div>
        <div className="relative grid grid-cols-5 items-center">
          {/* Track */}
          <div
            className={`absolute top-1/2 -translate-y-1/2 ${isFull ? 'h-1.5' : 'h-1'} rounded-full bg-slate-200`}
            style={trackStyle}
            aria-hidden
          />
          {/* Filled part, up to the current step */}
          <div
            className={`absolute top-1/2 -translate-y-1/2 ${isFull ? 'h-1.5' : 'h-1'} rounded-full transition-all duration-700 ease-out ${fillGradient}`}
            style={fillStyle}
            aria-hidden
          />

          {STEP_ICONS.map((Icon, i) => {
            const completed = isCanceled ? i <= currentIndex : i < currentIndex || isDone;
            const current = !isCanceled && !isDone && i === currentIndex;

            let nodeClass = 'bg-white border-2 border-slate-200 text-slate-300';
            if (isCanceled && completed) nodeClass = 'bg-slate-400 border-2 border-slate-400 text-white';
            else if (isDone && i === TOTAL_STEPS - 1) nodeClass = 'bg-emerald-600 border-2 border-emerald-600 text-white shadow-md shadow-emerald-600/30';
            else if (completed) nodeClass = 'bg-[#711612] border-2 border-[#711612] text-[#D4AF37]';
            else if (current) nodeClass = 'bg-[#D4AF37] border-2 border-white text-white ring-2 ring-[#D4AF37]/50 shadow-md shadow-[#D4AF37]/40';

            return (
              <div key={i} className="relative flex justify-center z-10">
                <div className={`relative ${nodeSize}`}>
                  {current && (
                    <span className="absolute inset-0 rounded-full bg-[#D4AF37] animate-soft-ring" aria-hidden />
                  )}
                  <div
                    className={`relative ${nodeSize} rounded-full flex items-center justify-center transition-colors duration-500 ${nodeClass}`}
                    aria-current={current ? 'step' : undefined}
                    title={fullName(i)}
                  >
                    {completed && !(isDone && i === TOTAL_STEPS - 1) ? (
                      <Check className={iconSize} strokeWidth={3} />
                    ) : (
                      <Icon className={iconSize} />
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        {/* Labels: short on phones (never wrap), full names from sm up */}
        <div className="grid grid-cols-5 mt-1.5">
          {STEP_ICONS.map((_, i) => {
            const reached = isCanceled ? i <= currentIndex : i <= currentIndex;
            const current = !isCanceled && i === currentIndex;
            const color = current
              ? isDone
                ? 'text-emerald-700 font-bold'
                : 'text-[#711612] font-bold'
              : reached
              ? isCanceled
                ? 'text-slate-500 font-semibold'
                : 'text-slate-700 font-semibold'
              : 'text-slate-400 font-medium';
            return (
              <div key={i} className={`px-0.5 text-center leading-tight min-w-0 ${color}`}>
                <span className="block sm:hidden text-[9px] min-[400px]:text-[10px] tracking-tight whitespace-nowrap overflow-hidden text-ellipsis" title={fullName(i)}>
                  {shortName(i)}
                </span>
                <span className="hidden sm:block text-[11px] lg:text-xs">{fullName(i)}</span>
                {isFull && (
                  <span className="hidden sm:block mt-0.5 text-[10px] font-normal text-slate-400">
                    {stepDates[i] ? <bdi>{formatDisplayDate(stepDates[i])}</bdi> : noDate(i)}
                  </span>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {isCanceled && (
        <div className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] sm:text-xs text-rose-800">
          <XCircle className="w-4 h-4 flex-shrink-0 mt-px" />
          <div>
            <div>{t('progress.canceled.desc')}</div>
            {canceledDate && <div className="text-rose-600 mt-0.5"><bdi>{formatDateTime(canceledDate)}</bdi></div>}
          </div>
        </div>
      )}

      {isDone && isFull && (
        <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800 font-semibold">
          <CheckCircle2 className="w-4 h-4 flex-shrink-0" />
          <span>{t('progress.completed')}</span>
          {stepDates[TOTAL_STEPS - 1] && (
            <span className="font-normal text-emerald-700 ms-auto"><bdi>{formatDateTime(stepDates[TOTAL_STEPS - 1])}</bdi></span>
          )}
        </div>
      )}

      {/* Full variant on phones: dated milestone list (labels under the bar are short there) */}
      {isFull && (
        <ol className="sm:hidden space-y-0">
          {STEP_ICONS.map((Icon, i) => {
            const reached = i <= currentIndex;
            const current = !isCanceled && !isDone && i === currentIndex;
            return (
              <li key={i} className="flex items-center gap-3 py-2 border-b border-slate-100 last:border-b-0">
                <span
                  className={`w-7 h-7 rounded-full flex items-center justify-center flex-shrink-0 ${
                    current
                      ? 'bg-[#D4AF37] text-white'
                      : reached
                      ? isCanceled
                        ? 'bg-slate-400 text-white'
                        : 'bg-[#711612] text-[#D4AF37]'
                      : 'bg-slate-100 text-slate-300'
                  }`}
                >
                  {reached && !current ? <Check className="w-3.5 h-3.5" strokeWidth={3} /> : <Icon className="w-3.5 h-3.5" />}
                </span>
                <span className={`flex-1 min-w-0 text-xs ${current ? 'font-bold text-[#711612]' : reached ? 'font-semibold text-slate-800' : 'text-slate-400'}`}>
                  {fullName(i)}
                </span>
                <span className="text-[10px] text-slate-400 whitespace-nowrap">
                  {stepDates[i] ? <bdi>{formatDisplayDate(stepDates[i])}</bdi> : noDate(i)}
                </span>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
};

export default OrderProgressStepper;
