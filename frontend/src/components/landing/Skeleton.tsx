import type { CSSProperties } from 'react';

// One small skeleton for the /new page: shapes that match the final content while it loads.
// tone 'dark' for the night sections, 'light' for the daylight world. No animation with
// prefers-reduced-motion (see .ln-skel in landing.css).

type Tone = 'dark' | 'light';

/** A text- or number-shaped bar (inline-block, sized by className or style). */
export function SkelBar({ className = '', style, tone = 'dark' }: { className?: string; style?: CSSProperties; tone?: Tone }) {
  return <span className={`ln-skel ${tone === 'light' ? 'ln-skel-light' : ''} block ${className}`} style={style} aria-hidden />;
}

/** Fills its (positioned) parent: the loading state of a 3D slot or an image. */
export function SkelBox({ className = '', tone = 'dark', round = false }: { className?: string; tone?: Tone; round?: boolean }) {
  return (
    <div
      className={`ln-skel ${tone === 'light' ? 'ln-skel-light' : ''} absolute inset-0 ${round ? 'rounded-full' : ''} ${className}`}
      aria-hidden
    />
  );
}

/** Hero poster while the 3D road loads: dark night gradient and a faint, pulsing truck-shaped area
 *  where the truck will appear (right side; left side in RTL). Same size as the scene: no shift. */
export function HeroSkeleton() {
  return (
    <div className="ln-hero-skel absolute inset-0" aria-hidden>
      <div className="ln-hero-skel-truck">
        <span className="ln-hero-skel-cab" />
        <span className="ln-hero-skel-box" />
        <span className="ln-hero-skel-road" />
      </div>
    </div>
  );
}
