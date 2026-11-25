import React from 'react';
import { useLanguage } from '../../context/LanguageContext';

/**
 * Skeleton loading kit. Owner's rule: whatever loads shows a placeholder with the SAME SHAPE as the
 * final content (never an empty area, a lone spinner or "0 orders" before the data arrives).
 *
 * Styling lives in index.css (.oc-skel): warm grey blocks in the site's palette, a shimmer that runs
 * in the reading direction (follows dir="rtl"), and no animation with prefers-reduced-motion.
 *
 * Every loading area is wrapped in <SkeletonRegion>, which marks it aria-busy, gives screen readers one
 * "Loading…" line and carries data-skeleton="<name>" so tests can find it.
 */

export type SkeletonTone = 'light' | 'dark' | 'gold';

export interface SkeletonProps {
  className?: string;
  style?: React.CSSProperties;
  tone?: SkeletonTone;
  /** inline-block instead of block (for pills inside a line of text) */
  inline?: boolean;
}

const toneClass = (tone?: SkeletonTone) => (tone === 'dark' ? ' oc-skel--dark' : tone === 'gold' ? ' oc-skel--gold' : '');

/** One grey block. Give it the width/height/rounding of the thing it stands for. */
export const Skeleton: React.FC<SkeletonProps> = ({ className = '', style, tone, inline }) => (
  <span
    aria-hidden="true"
    className={`oc-skel${toneClass(tone)}${inline ? ' oc-skel--inline' : ''} ${className}`}
    style={style}
  />
);

/** Lines of text. The last line is shorter, like a real paragraph. `lineClassName` sets the height. */
export const SkeletonText: React.FC<{
  lines?: number;
  className?: string;
  lineClassName?: string;
  lastWidth?: string;
  tone?: SkeletonTone;
  gapClassName?: string;
}> = ({ lines = 1, className = '', lineClassName = 'h-3', lastWidth = '60%', tone, gapClassName = 'space-y-2' }) => (
  <span aria-hidden="true" className={`block ${gapClassName} ${className}`}>
    {Array.from({ length: lines }).map((_, i) => (
      <Skeleton
        key={i}
        tone={tone}
        className={lineClassName}
        style={{ width: lines > 1 && i === lines - 1 ? lastWidth : '100%' }}
      />
    ))}
  </span>
);

export const SkeletonCircle: React.FC<{ className?: string; tone?: SkeletonTone }> = ({ className = 'w-10 h-10', tone }) => (
  <Skeleton tone={tone} className={`rounded-full flex-shrink-0 ${className}`} />
);

/** A white card frame (border + padding like the site's cards) holding skeleton parts. */
export const SkeletonCard: React.FC<{ className?: string; children?: React.ReactNode }> = ({
  className = 'rounded-2xl bg-white p-5 border border-slate-200 shadow-sm',
  children,
}) => (
  <div aria-hidden="true" className={className}>
    {children}
  </div>
);

/** A table row with one block per cell. `widths` sets each cell's bar width (e.g. ['70%', '40%']). */
export const SkeletonTableRow: React.FC<{
  columns: number;
  widths?: string[];
  cellClassName?: string;
  barClassName?: string;
  rowClassName?: string;
}> = ({ columns, widths = [], cellClassName = 'px-4 py-3', barClassName = 'h-3.5', rowClassName = 'border-b border-slate-100' }) => (
  <tr aria-hidden="true" className={rowClassName} data-skeleton-row="">
    {Array.from({ length: columns }).map((_, i) => (
      <td key={i} className={cellClassName}>
        <Skeleton className={barClassName} style={{ width: widths[i] || '70%' }} />
      </td>
    ))}
  </tr>
);

/** A stat tile: small label, big number, optional icon box. */
export const SkeletonStat: React.FC<{ className?: string; icon?: boolean }> = ({
  className = 'bg-white p-4 rounded-xl border border-slate-200 shadow-sm',
  icon = true,
}) => (
  <div aria-hidden="true" className={className}>
    <div className="flex items-center justify-between gap-3">
      <div className="flex-1 space-y-2">
        <Skeleton className="h-3 w-20" />
        <Skeleton className="h-6 w-12" />
      </div>
      {icon && <Skeleton className="w-10 h-10 rounded-lg flex-shrink-0" />}
    </div>
  </div>
);

/** A switch row: title + one-line description on one side, the toggle on the other. */
export const SkeletonSwitchRow: React.FC<{ className?: string }> = ({ className = 'flex items-center justify-between gap-4 py-3' }) => (
  <div aria-hidden="true" className={className}>
    <div className="flex-1 space-y-1.5">
      <Skeleton className="h-3.5 w-40 max-w-full" />
      <Skeleton className="h-3 w-64 max-w-full" />
    </div>
    <Skeleton className="w-11 h-6 rounded-full flex-shrink-0" />
  </div>
);

/** The customer order progress stepper: summary line, 5 round steps on a track, 5 labels. */
export const SkeletonStepper: React.FC<{ variant?: 'compact' | 'full' }> = ({ variant = 'compact' }) => {
  const isFull = variant === 'full';
  const node = isFull ? 'w-10 h-10 sm:w-11 sm:h-11' : 'w-8 h-8 sm:w-9 sm:h-9';
  return (
    <div aria-hidden="true" className={`w-full ${isFull ? 'space-y-5' : 'space-y-3'}`}>
      <div className="flex items-center gap-2 h-5">
        <Skeleton className="w-2 h-2 rounded-full" />
        <Skeleton className="h-3 w-40 max-w-[70%]" />
      </div>
      <div>
        <div className="relative grid grid-cols-5 items-center">
          <span
            className={`absolute top-1/2 -translate-y-1/2 ${isFull ? 'h-1.5' : 'h-1'} rounded-full bg-slate-200`}
            style={{ insetInlineStart: '10%', insetInlineEnd: '10%' }}
          />
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="relative flex justify-center z-10">
              <Skeleton className={`${node} rounded-full border-2 border-white`} />
            </div>
          ))}
        </div>
        <div className="grid grid-cols-5 mt-1.5">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="px-1.5 flex flex-col items-center gap-1">
              <Skeleton className="h-2.5 sm:h-3 w-full max-w-[64px]" />
              {isFull && <Skeleton className="hidden sm:block h-2.5 w-10" />}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};

/**
 * Wraps a loading area. Screen readers hear one "Loading…"; tests find it by data-skeleton.
 * `as` lets a table body (tbody) be the region.
 */
export const SkeletonRegion: React.FC<{
  name: string;
  className?: string;
  label?: string;
  children: React.ReactNode;
  as?: 'div' | 'tbody' | 'span' | 'section';
}> = ({ name, className, label, children, as = 'div' }) => {
  const { t } = useLanguage();
  const Tag = as as any;
  const text = label || t('skel.loading');
  if (as === 'tbody') {
    // A tbody can only hold rows; the label goes on the element itself
    return (
      <Tag data-skeleton={name} aria-busy="true" aria-label={text} className={className}>
        {children}
      </Tag>
    );
  }
  return (
    <Tag data-skeleton={name} role="status" aria-busy="true" aria-live="polite" className={className}>
      <span className="sr-only">{text}</span>
      {children}
    </Tag>
  );
};
