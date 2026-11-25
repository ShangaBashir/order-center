import React, { Suspense, useEffect, useRef, useState } from 'react';
import { ArrowRight, MessageCircle, Radar } from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import { openTrackingPopup } from '../TrackingModal';
import Hero3DFallback from '../landing3d/Hero3DFallback';
import type { LandingContent } from './useLandingContent';
import { Magnetic, Words } from './kit';
import { HeroSkeleton } from './Skeleton';
import { range, useCompact, useReducedMotion, useScrollProgress } from './motion';
import { usePhoneDesign } from './MobileSections';

type HeroSceneProps = {
  loading?: React.ReactNode;
  className?: string;
  quality?: 'high' | 'low';
  dir?: 'ltr' | 'rtl';
  progressRef?: React.MutableRefObject<number>;
  progress?: number;
};
// Hero3DScene reads progressRef (0..1) for its camera orbit and container lift.
const Hero3DScene = React.lazy(() => import('../landing3d/Hero3DScene')) as unknown as React.LazyExoticComponent<
  React.ComponentType<HeroSceneProps>
>;

// If WebGL or the 3D code fails, keep the still fallback instead of breaking the page.
class SceneBoundary extends React.Component<{ fallback: React.ReactNode; children: React.ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch() {}
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

function useSceneQuality(): 'high' | 'low' {
  const [q, setQ] = useState<'high' | 'low'>('high');
  useEffect(() => {
    const small = window.matchMedia('(max-width: 767px)').matches;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const cores = (navigator as Navigator & { hardwareConcurrency?: number }).hardwareConcurrency || 8;
    setQ(small || reduced || cores <= 4 ? 'low' : 'high');
  }, []);
  return q;
}

/** "From any store to your door": solid white words, the last half in gold (never outline over 3D). */
function NextLine({ text }: { text: string }) {
  const words = text.split(/\s+/).filter(Boolean);
  const cut = Math.ceil(words.length / 2);
  return (
    <p className="ln-display ln-balance max-w-5xl text-[clamp(2.4rem,7vw,7rem)] text-white rtl:text-[clamp(1.9rem,5vw,4.6rem)]">
      <span className="block">{words.slice(0, cut).join(' ')}</span>
      <span className="ln-gold-text block">{words.slice(cut).join(' ')}</span>
    </p>
  );
}

/**
 * Pinned hero: about 300vh of scroll (shorter on phones) drive the 3D camera orbit through
 * progressRef. The text is its own layer: the words rise in, then the block lifts and fades,
 * and the next line ("From any store to your door") takes over. Reduced motion: one still screen.
 */
export default function LandingHero({ data }: { data: LandingContent }) {
  const { t, direction } = useLanguage();
  const quality = useSceneQuality();
  const reduced = useReducedMotion();
  const compact = useCompact();
  const phone = usePhoneDesign();
  // phones (portrait, or sideways): one text layer at a time, no hand-off overlap with the journey
  const small = compact || phone;
  const section = useRef<HTMLElement>(null);
  const progressRef = useRef(0);
  const textLayer = useRef<HTMLDivElement>(null);
  const nextLayer = useRef<HTMLDivElement>(null);
  const cue = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const sceneLayer = useRef<HTMLDivElement>(null);

  useScrollProgress(
    section,
    (raw) => {
      // raw runs until the hero has fully left the screen. The story (0..0.9) plays while the hero
      // is pinned; its last part (container flying off, fade 0.9..1) plays while the hero slides out,
      // so the journey slides in under a moving scene instead of a plain navy block.
      const el = section.current;
      const pinShare = el ? Math.max(0.3, Math.min(0.95, (el.offsetHeight - window.innerHeight) / el.offsetHeight)) : 0.67;
      const p = raw <= pinShare ? (raw / pinShare) * 0.9 : 0.9 + ((raw - pinShare) / (1 - pinShare)) * 0.1;
      progressRef.current = p;
      // the text leaves fast and clean (no half-transparent double exposure over the truck)
      const out = range(p, 0.02, 0.18);
      if (textLayer.current && small && el) {
        // phones: no cross-fade over the 3D. The words scroll up and out with the finger, fully
        // opaque (like normal content), and are hidden once they have left the screen.
        const y = raw * el.offsetHeight;
        textLayer.current.style.transform = `translate3d(0, ${-y}px, 0)`;
        textLayer.current.style.opacity = '1';
        textLayer.current.style.filter = '';
        textLayer.current.style.visibility = y >= window.innerHeight ? 'hidden' : 'visible';
      } else if (textLayer.current) {
        textLayer.current.style.transform = `translate3d(0, ${-out * 16}vh, 0)`;
        textLayer.current.style.opacity = String(1 - out);
        textLayer.current.style.filter = out > 0.01 ? `blur(${out * 8}px)` : '';
        textLayer.current.style.visibility = out >= 1 ? 'hidden' : 'visible';
      }
      if (nextLayer.current) {
        const inn = range(p, 0.48, 0.66);
        // gone before the journey slides over the hero's last 30svh (no half-covered words)
        const leave = range(p, 0.78, 0.86);
        nextLayer.current.style.opacity = String(inn * (1 - leave));
        nextLayer.current.style.transform = `translate3d(0, ${(1 - inn) * 12 - leave * 10}vh, 0) scale(${0.94 + inn * 0.06})`;
      }
      if (cue.current) cue.current.style.opacity = String(1 - range(p, 0, 0.06));
      if (bar.current) bar.current.style.transform = `scaleX(${p})`;
      // the scene sinks a little and darkens at the very end, flowing into the next section
      if (sceneLayer.current) sceneLayer.current.style.transform = `scale(${1 + range(p, 0.85, 1) * 0.06})`;
    },
    { enabled: !reduced, start: 'top top', end: 'bottom top', deps: [compact, phone] }
  );

  // phones (phone design on): a shorter pin, the 3D still plays through but the next section comes sooner
  const height = reduced ? '100svh' : compact ? (phone ? '165svh' : '210svh') : '300svh';

  return (
    <section ref={section} className="ln-hero relative" style={{ height }} aria-label={t('landing.hero.badge')}>
      <div className={`${reduced ? 'relative' : 'sticky top-0'} h-[100svh] overflow-hidden bg-[#04060c]`}>
        {/* 3D scene, behind everything */}
        <div ref={sceneLayer} className="absolute inset-0 will-change-transform" style={{ zIndex: 0 }}>
          <div data-testid="hero-3d" className="absolute inset-0" aria-hidden>
            <SceneBoundary fallback={<Hero3DFallback className="h-full w-full" dir={direction} />}>
              <Suspense fallback={<HeroSkeleton />}>
                <Hero3DScene className="h-full w-full" quality={quality} dir={direction} progressRef={progressRef} loading={<HeroSkeleton />} />
              </Suspense>
            </SceneBoundary>
          </div>
        </div>

        {/* Readability veils */}
        <div className="pointer-events-none absolute inset-0" style={{ zIndex: 1 }} aria-hidden>
          <div className="absolute inset-0 bg-gradient-to-b from-[#04060c]/75 via-transparent to-[#05070d]" />
          <div className="absolute inset-0 bg-gradient-to-r from-[#04060c]/90 via-[#04060c]/30 to-transparent rtl:bg-gradient-to-l" />
        </div>

        {/* Text layer */}
        <div ref={textLayer} className="ln-hero-text relative flex h-full items-start will-change-transform md:items-center" style={{ zIndex: 2 }}>
          <div className="ln-hero-inner mx-auto w-full max-w-[1400px] px-5 pt-24 sm:px-8 md:pt-20 lg:px-12 lg:[&>*]:max-w-[46%]">
            <p className="ln-eyebrow is-in">
              <span className="ln-eyebrow-line" aria-hidden />
              {t('landing.hero.badge')}
            </p>
            <h1 className="ln-display ln-split ln-hero-title is-in mt-6 text-white">
              <span className="block">
                <Words text={t('landing.hero.title1')} base={150} step={90} />
              </span>
              <span className="ln-gold-words block">
                <Words text={t('landing.hero.title2')} base={420} step={90} />
              </span>
            </h1>
            <p className="ln-rise mt-5 max-w-lg text-base leading-relaxed text-white/75 sm:mt-7 sm:text-lg" style={{ ['--ln-delay' as string]: '800ms' } as React.CSSProperties}>
              {t('landing.hero.sub')}
            </p>
            <div className="ln-rise mt-9 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:gap-5" style={{ ['--ln-delay' as string]: '950ms' } as React.CSSProperties}>
              <Magnetic href={data.whatsappHref} target="_blank" rel="noopener noreferrer" className="ln-btn ln-btn-primary" data-testid="hero-whatsapp">
                <MessageCircle className="h-5 w-5" aria-hidden />
                {t('landing.hero.cta1')}
                <ArrowRight className="ln-flip h-4 w-4" aria-hidden />
              </Magnetic>
              {/* the same track-order popup as the top bar's "Track package" */}
              <button
                type="button"
                data-testid="hero-track-btn"
                onClick={openTrackingPopup}
                className="ln-link-line inline-flex min-h-[48px] items-center gap-2 self-start px-1 text-sm font-semibold uppercase tracking-[0.14em] text-white/85 rtl:tracking-normal"
              >
                <Radar className="h-4 w-4 text-[#d4af37]" aria-hidden />
                {t('landing.hero.cta2')}
              </button>
            </div>
          </div>
        </div>

        {/* The line that takes over while the truck turns */}
        {!reduced && !small && (
          <div ref={nextLayer} className="pointer-events-none absolute inset-0 flex items-end will-change-transform" style={{ zIndex: 2, opacity: 0 }} aria-hidden>
            {/* bottom veil so the line always reads over the 3D scene */}
            <div className="absolute inset-x-0 bottom-0 h-[45%] bg-gradient-to-t from-[#04060c]/85 to-transparent" />
            <div className="relative mx-auto w-full max-w-[1400px] px-5 pb-[12vh] sm:px-8 lg:px-12">
              <NextLine text={t('landing.hero.next')} />
            </div>
          </div>
        )}

        {/* Scroll cue + gold progress line */}
        {!reduced && (
          <>
            <div ref={cue} className="ln-hero-cue pointer-events-none absolute bottom-8 start-1/2 flex -translate-x-1/2 flex-col items-center gap-3 rtl:translate-x-1/2" style={{ zIndex: 3 }} aria-hidden>
              <span className="text-[10px] font-semibold uppercase tracking-[0.35em] text-white/50 rtl:tracking-normal">{t('landing.hero.scroll')}</span>
              <span className="ln-scroll-cue" />
            </div>
            <div className="absolute inset-x-0 bottom-0 h-[2px] bg-white/10" style={{ zIndex: 3 }} aria-hidden>
              <div ref={bar} className="ln-progress-bar h-full" style={{ transform: 'scaleX(0)' }} />
            </div>
          </>
        )}
      </div>
    </section>
  );
}
