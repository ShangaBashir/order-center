import React, { Suspense, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, MessageCircle, Radar, ChevronDown } from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import Hero3DFallback from '../landing3d/Hero3DFallback';
import type { LandingContent } from './useLandingContent';

const Hero3DScene = React.lazy(() => import('../landing3d/Hero3DScene'));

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

export default function LandingHero({ data }: { data: LandingContent }) {
  const { t, direction } = useLanguage();
  const quality = useSceneQuality();
  const heroStats = data.stats.slice(0, 4);

  return (
    <section className="relative isolate flex min-h-[100svh] flex-col overflow-hidden bg-[#04060c]">
      {/* 3D scene, behind everything */}
      <div data-testid="hero-3d" className="absolute inset-0 -z-20" aria-hidden>
        <SceneBoundary fallback={<Hero3DFallback className="h-full w-full" />}>
          <Suspense fallback={<Hero3DFallback className="h-full w-full" />}>
            <Hero3DScene className="h-full w-full" quality={quality} dir={direction} />
          </Suspense>
        </SceneBoundary>
      </div>

      {/* Readability veils */}
      <div className="pointer-events-none absolute inset-0 -z-10" aria-hidden>
        <div className="absolute inset-0 bg-gradient-to-b from-[#04060c]/70 via-transparent to-[#05070d]" />
        <div className="absolute inset-0 bg-gradient-to-r from-[#04060c]/85 via-[#04060c]/35 to-transparent rtl:bg-gradient-to-l" />
        <div className="absolute -bottom-40 start-[-10%] h-[520px] w-[520px] rounded-full bg-[#711612]/30 blur-[120px]" />
      </div>

      <div className="mx-auto flex w-full max-w-7xl flex-1 flex-col justify-center px-4 pb-10 pt-32 sm:px-6 lg:px-8 lg:pt-36">
        <div className="max-w-5xl">
          <span className="ln-rise inline-flex items-center gap-2 rounded-full border border-[#d4af37]/30 bg-[#d4af37]/10 px-4 py-2 text-xs font-semibold text-[#f0d27a] sm:text-sm">
            <span className="ln-dot-pulse h-2 w-2 rounded-full bg-[#d4af37]" aria-hidden />
            {t('landing.hero.badge')}
          </span>

          <h1 className="ln-display ln-rise mt-6 text-[clamp(2.9rem,10.5vw,7.5rem)] rtl:text-[clamp(2.3rem,8.5vw,5.5rem)] text-white" style={{ ['--ln-delay' as string]: '120ms' } as React.CSSProperties}>
            <span className="block">{t('landing.hero.title1')}</span>
            <span className="ln-gold-text block">{t('landing.hero.title2')}</span>
          </h1>

          <p className="ln-rise mt-6 max-w-xl text-base leading-relaxed text-white/75 sm:text-lg" style={{ ['--ln-delay' as string]: '240ms' } as React.CSSProperties}>
            {t('landing.hero.sub')}
          </p>

          <div className="ln-rise mt-9 flex flex-col gap-3 sm:flex-row sm:flex-wrap" style={{ ['--ln-delay' as string]: '360ms' } as React.CSSProperties}>
            <a href={data.whatsappHref} target="_blank" rel="noopener noreferrer" className="ln-btn ln-btn-primary">
              <MessageCircle className="h-5 w-5" aria-hidden />
              {t('landing.hero.cta1')}
              <ArrowRight className="ln-flip h-4 w-4" aria-hidden />
            </a>
            <Link to="/tracking" className="ln-btn ln-btn-ghost">
              <Radar className="h-5 w-5" aria-hidden />
              {t('landing.hero.cta2')}
            </Link>
          </div>
        </div>
      </div>

      {/* Stats row: only the real numbers from the website content */}
      {heroStats.length > 0 && (
        <div className="relative mx-auto w-full max-w-7xl px-4 pb-8 sm:px-6 lg:px-8">
          <dl className={`ln-glass ln-rise grid grid-cols-2 overflow-hidden rounded-2xl ${heroStats.length >= 4 ? 'md:grid-cols-4' : heroStats.length === 3 ? 'md:grid-cols-3' : ''}`} style={{ ['--ln-delay' as string]: '480ms' } as React.CSSProperties}>
            {heroStats.map((s, i) => (
              <div
                key={s.id}
                className={`flex flex-col gap-1 px-4 py-4 sm:px-6 sm:py-5 ${i % 2 === 1 ? 'border-s border-white/10' : ''} ${i >= 2 ? 'border-t border-white/10 md:border-t-0' : ''} ${i === 2 ? 'md:border-s' : ''}`}
              >
                <dt className="order-2 text-xs font-medium text-white/60 sm:text-sm">{s.label}</dt>
                <dd className="ln-display order-1 text-3xl text-white sm:text-4xl">
                  <bdi dir="ltr">{s.value}</bdi>
                </dd>
              </div>
            ))}
          </dl>
        </div>
      )}

      <a href="#journey" className="mx-auto mb-5 hidden min-h-[44px] flex-col items-center gap-1 text-[11px] font-medium uppercase tracking-[0.2em] text-white/45 hover:text-white/80 md:flex">
        {t('landing.hero.scroll')}
        <ChevronDown className="h-4 w-4 animate-bounce" aria-hidden />
      </a>
    </section>
  );
}
