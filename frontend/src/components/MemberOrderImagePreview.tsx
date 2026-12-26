import React from 'react';
import { Image as ImageIcon } from 'lucide-react';

export interface MemberOrderImagePreviewProps {
  src?: string | null;
  alt: string;
  onClick?: () => void;
  showEnlargeHint?: boolean;
  badgeText?: string;
  className?: string;
  emptyLabel?: string;
}

/**
 * Standardized 1:1 (Square) responsive Member Order image preview component.
 * Reference dimensions: 450×450px desktop reference, scaling proportionally to 100% of card width.
 * - Preserves original aspect ratio via `object-fit: contain; object-position: center;` (never `cover`).
 * - Never crops, stretches, distorts, or forces images to zoom.
 * - Centers portrait, landscape, square, and tall images on `#F5F6F8` so all cards in a row align identically.
 */
export const MemberOrderImagePreview: React.FC<MemberOrderImagePreviewProps> = ({
  src,
  alt,
  onClick,
  showEnlargeHint = true,
  badgeText,
  className = '',
  emptyLabel = 'No photo attached',
}) => {
  const containerStyle: React.CSSProperties = {
    position: 'relative',
    width: '100%',
    aspectRatio: '1 / 1',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#F5F6F8',
    overflow: 'hidden',
  };

  const imageStyle: React.CSSProperties = {
    display: 'block',
    width: '100%',
    height: '100%',
    objectFit: 'contain',
    objectPosition: 'center',
  };

  if (!src) {
    return (
      <div
        style={containerStyle}
        className={`border-b border-slate-200 text-slate-400 text-xs gap-1.5 ${className}`}
        data-testid="member-order-image-container"
      >
        <div className="flex flex-col items-center justify-center gap-1.5">
          <ImageIcon className="w-6 h-6 opacity-60" />
          <span>{emptyLabel}</span>
        </div>
      </div>
    );
  }

  return (
    <div
      style={containerStyle}
      className={`border-b border-slate-200 ${onClick ? 'cursor-pointer' : ''} ${className}`}
      onClick={onClick}
      data-testid="member-order-image-container"
    >
      <img
        src={src}
        alt={alt}
        style={imageStyle}
        loading="lazy"
        data-testid="member-order-image"
      />
      {badgeText && (
        <span className="absolute top-2 left-2 px-2 py-0.5 rounded bg-black/65 text-white text-[10px] font-bold pointer-events-none">
          {badgeText}
        </span>
      )}
      {showEnlargeHint && onClick && (
        <span className="absolute bottom-2 right-2 px-2 py-0.5 rounded bg-black/60 text-white text-[10px] font-semibold pointer-events-none">
          Click to enlarge
        </span>
      )}
    </div>
  );
};
