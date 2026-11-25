import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, ArrowUpRight, ChevronDown, DoorOpen, Link as LinkIcon, MessageCircle, Phone, Plane, Receipt } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import type { LandingContent } from './useLandingContent';
import { SkelBar, SkelBox } from './Skeleton';
import { ClipReveal, CountUp, Eyebrow, Magnetic, Object3D, RevealHeading, objectAvailable, useObjectAvailable, type ObjectName } from './kit';
import { range, scrollVelocity, useCompact, useReducedMotion, useRefreshOn, useScrollProgress, scrollToY } from './motion';
import { MobileHowCards, MobileJourney, ServicesCarousel, usePhoneDesign } from './MobileSections';

const pad = (n: number) => String(n).padStart(2, '0');

// ── 2. The order's journey: pinned flight, six stages ─────────────────────────────────
const STAGES = [1, 2, 3, 4, 5, 6].map((n) => `landing.journey.s${n}`);

export function FlightJourney() {
  const { t, direction } = useLanguage();
  const reduced = useReducedMotion();
  const compact = useCompact();
  const section = useRef<HTMLElement>(null);
  const progressRef = useRef(0);
  const fill = useRef<HTMLDivElement>(null);
  const plane = useRef<HTMLDivElement>(null);
  const [stage, setStage] = useState(0);
  const stageRef = useRef(0);
  const rtl = direction === 'rtl';
  const [available, markFailed] = useObjectAvailable('FlightJourney3D');
  const phone = usePhoneDesign();

  useScrollProgress(
    section,
    (p) => {
      progressRef.current = p;
      const s = Math.min(STAGES.length - 1, Math.floor(p * STAGES.length));
      if (s !== stageRef.current) {
        stageRef.current = s;
        setStage(s);
      }
      if (fill.current) fill.current.style.transform = `scaleX(${p})`;
      if (plane.current) plane.current.style.transform = `translate3d(${(rtl ? -p : p) * 100}%, 0, 0)`;
    },
    { enabled: !reduced && available && !phone, deps: [compact, rtl, available, phone] }
  );

  if (!available) return null;
  // phones: the 3D in a portrait frame on top, the stages as full-width panels below (no long pin)
  if (phone && !reduced) return <MobileJourney stages={STAGES} onFail={markFailed} />;
  if (reduced) {
    return (
      <section id="journey" className="relative scroll-mt-24 bg-[#060912] py-24">
        <div className="mx-auto max-w-[1400px] px-5 sm:px-8 lg:px-12">
          <Eyebrow>{t('landing.journey.kicker')}</Eyebrow>
          <ol className="mt-12 grid gap-x-10 gap-y-12 md:grid-cols-2 lg:grid-cols-3">
            {STAGES.map((k, i) => (
              <li key={k} className="border-t border-white/15 pt-6">
                <span className="ln-display text-5xl text-[#d4af37]">
                  <bdi dir="ltr">{pad(i + 1)}</bdi>
                </span>
                <h3 className="ln-display mt-4 text-3xl text-white">{t(k)}</h3>
                <p className="mt-3 text-white/65">{t(`${k}.desc`)}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>
    );
  }

  const labels = STAGES.map((k) => t(k));
  return (
    <section ref={section} id="journey" className="relative scroll-mt-24" style={{ height: compact ? '340svh' : '520svh' }}>
      <div className="sticky top-0 h-[100svh] overflow-hidden bg-[#03050b]">
        <Object3D
          name="FlightJourney3D"
          progressRef={progressRef}
          dir={direction}
          labels={{ destination: t('landing.journey.city') }}
          quality={compact ? 'low' : 'high'}
          className="absolute inset-0"
          onFail={markFailed}
        />
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-[#03050b] via-transparent to-[#03050b]/90" aria-hidden />
        {/* dark veil behind the captions: from the start edge, about half the width (mirrored in RTL) */}
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-r from-[#03050b]/80 via-transparent to-transparent rtl:bg-gradient-to-l sm:hidden" aria-hidden />
        <div className="pointer-events-none absolute inset-y-0 start-0 hidden w-[56%] bg-gradient-to-r from-[#03050b]/90 via-[#03050b]/60 to-transparent rtl:bg-gradient-to-l sm:block" aria-hidden />

        <div className="relative flex h-full flex-col justify-between px-5 pb-8 pt-28 sm:px-8 lg:px-12">
          <div className="mx-auto flex w-full max-w-[1400px] items-start justify-between gap-6">
            <p className="ln-eyebrow is-in">
              <span className="ln-eyebrow-line" aria-hidden />
              {t('landing.journey.kicker')}
            </p>
            <p className="ln-display shrink-0 whitespace-nowrap text-lg text-white/50" aria-hidden>
              <bdi dir="ltr">
                <span className="text-[#d4af37]">{pad(stage + 1)}</span> / {pad(STAGES.length)}
              </bdi>
            </p>
          </div>

          {/* Big caption for the current stage */}
          <div className="mx-auto w-full max-w-[1400px]" aria-live="polite">
            <div key={`${stage}-${direction}`} className="max-w-4xl sm:max-w-[46vw]">
              <span className="ln-display ln-stage-num block text-[clamp(4rem,13vw,11rem)] leading-none" aria-hidden>
                <bdi dir="ltr">{pad(stage + 1)}</bdi>
              </span>
              <h2 className="ln-display ln-split-anim text-[clamp(2.4rem,5.4vw,5.6rem)] rtl:text-[clamp(1.9rem,4.2vw,4rem)] text-white">
                {t(STAGES[stage])
                  .split(/\s+/)
                  .map((w, i) => (
                    <React.Fragment key={i}>
                      <span className="ln-word">
                        <span className="ln-word-in" style={{ animationDelay: `${i * 80}ms` }}>
                          {w}
                        </span>
                      </span>{' '}
                    </React.Fragment>
                  ))}
              </h2>
              <p className="ln-rise mt-4 max-w-md text-base text-white/70 sm:text-lg" style={{ ['--ln-delay' as string]: '250ms' } as React.CSSProperties}>
                {t(`${STAGES[stage]}.desc`)}
              </p>
            </div>
          </div>

          {/* Flight progress: a gold route with a small plane on it */}
          <div className="mx-auto w-full max-w-[1400px]" aria-hidden>
            <div className="relative h-8">
              <div className="absolute inset-x-0 top-1/2 h-px bg-white/15" />
              <div ref={fill} className="ln-progress-bar absolute inset-x-0 top-1/2 h-[2px] -translate-y-1/2" style={{ transform: 'scaleX(0)' }} />
              <div className="absolute inset-x-0 top-1/2 flex -translate-y-1/2 justify-between">
                {STAGES.map((k, i) => (
                  <span key={k} className={`h-2 w-2 rounded-full transition-colors duration-500 ${i <= stage ? 'bg-[#d4af37]' : 'bg-white/25'}`} />
                ))}
              </div>
              <div ref={plane} className="absolute inset-0 will-change-transform">
                <span className="absolute start-0 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full bg-[#d4af37] text-[#1b1405] shadow-[0_0_30px_rgba(212,175,55,0.6)] ltr:-translate-x-1/2 rtl:translate-x-1/2">
                  <Plane className="h-4 w-4" style={{ transform: rtl ? 'scaleX(-1) rotate(45deg)' : 'rotate(45deg)' }} />
                </span>
              </div>
            </div>
            <div className="mt-3 hidden justify-between text-[11px] font-semibold uppercase tracking-[0.18em] text-white/45 md:flex rtl:tracking-normal">
              {labels.map((l, i) => (
                <span key={l} className={i === stage ? 'text-[#f0d27a]' : ''}>
                  {l}
                </span>
              ))}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

// ── 3. Store names marquee (plain text, speeds up with scroll velocity) ──────────────
export function StoreMarquee({ data }: { data: LandingContent }) {
  const { t, direction } = useLanguage();
  const reduced = useReducedMotion();
  const track = useRef<HTMLDivElement>(null);
  const wrap = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = track.current;
    const box = wrap.current;
    if (!el || !box || reduced || data.stores.length === 0) return;
    let x = 0;
    let last = performance.now();
    let raf = 0;
    let visible = true;
    const io = new IntersectionObserver(([e]) => (visible = e.isIntersecting));
    io.observe(box);
    const sign = direction === 'rtl' ? 1 : -1;
    const loop = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      if (visible) {
        const half = el.scrollWidth / 2;
        const speed = 60 + Math.min(1400, Math.abs(scrollVelocity.v) * 0.45);
        x += sign * speed * dt;
        if (Math.abs(x) >= half) x = 0;
        el.style.transform = `translate3d(${x}px,0,0)`;
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      io.disconnect();
    };
  }, [reduced, data.stores.length, direction]);

  if (data.loaded && data.stores.length === 0) return null;
  const names = data.stores;
  if (!data.loaded) {
    return (
      <section className="relative overflow-hidden border-y border-white/10 bg-[#05070d] py-10 sm:py-14" aria-hidden>
        <div className="mx-auto mb-6 max-w-[1400px] px-5 sm:px-8 lg:px-12">
          <SkelBar className="h-3 w-36" />
        </div>
        <div className="flex gap-10 overflow-hidden px-5 sm:px-8 lg:px-12">
          {[18, 14, 22, 12, 16].map((w, i) => (
            <SkelBar key={i} className="h-[clamp(2.2rem,6vw,5.5rem)] shrink-0" style={{ width: `${w}rem` }} />
          ))}
        </div>
      </section>
    );
  }
  return (
    <section className="relative overflow-hidden border-y border-white/10 bg-[#05070d] py-10 sm:py-14" aria-label={t('landing.journey.stores')}>
      <div className="mx-auto mb-6 max-w-[1400px] px-5 sm:px-8 lg:px-12">
        <Eyebrow>{t('landing.journey.stores')}</Eyebrow>
      </div>
      <div ref={wrap} className="overflow-hidden" data-skew>
        {reduced ? (
          <ul className="flex flex-wrap gap-x-10 gap-y-3 px-5 sm:px-8 lg:px-12">
            {names.map((n) => (
              <li key={n} dir="ltr" className="ln-display text-4xl text-white/70">
                {n}
              </li>
            ))}
          </ul>
        ) : (
          <div ref={track} className="flex w-max will-change-transform" dir="ltr">
            {[0, 1].map((copy) => (
              <ul key={copy} className="flex shrink-0 items-center" aria-hidden={copy === 1}>
                {names.map((n, i) => (
                  <li key={`${copy}-${n}`} className="flex items-center">
                    <span className={`ln-display whitespace-nowrap px-6 text-[clamp(2.6rem,7vw,6.5rem)] sm:px-10 ${i % 2 ? 'ln-outline-text' : 'text-white'}`}>{n}</span>
                    <span className="h-3 w-3 rotate-45 bg-[#d4af37]" aria-hidden />
                  </li>
                ))}
              </ul>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

// ── 4. Stats: real CMS numbers, counted up, on parallax layers ───────────────────────
export function StatsSection({ data }: { data: LandingContent }) {
  const { t } = useLanguage();
  const reduced = useReducedMotion();
  const list = useRef<HTMLDListElement>(null);
  const fill = useRef<HTMLSpanElement>(null);
  // the connected-dots line draws down the rows as they scroll past
  useScrollProgress(
    list,
    (p) => {
      if (fill.current) fill.current.style.transform = `scaleY(${p})`;
    },
    { start: 'top 75%', end: 'bottom 55%', enabled: !reduced, deps: [data.stats.length] }
  );
  if (data.loaded && data.stats.length === 0) return null;
  const loading = !data.loaded;
  return (
    <section data-parallax-root data-bg="#0a1122" className="ln-after-hero relative overflow-hidden pb-24 pt-20 sm:pb-32 sm:pt-28">
      {/* background layers at different speeds (the rows themselves never move) */}
      <div className="pointer-events-none absolute inset-0" aria-hidden>
        <div data-speed="-30" className="ln-grid-bg absolute inset-[-20%_0] opacity-50 [mask-image:radial-gradient(ellipse_at_center,black,transparent_70%)]" />
        <div data-speed="20" className="absolute -end-40 top-1/4 h-[560px] w-[560px] rounded-full bg-[#711612]/35 blur-[140px]" />
        <div data-speed="-15" className="ln-display ln-outline-text ln-outline-faint absolute -start-[5%] top-[28%] whitespace-nowrap text-[22vw] leading-none" dir="ltr">
          ORDER CENTER
        </div>
      </div>
      <div className="relative mx-auto max-w-[1400px] px-5 sm:px-8 lg:px-12">
        <div className="grid gap-10 lg:grid-cols-12">
          <div className="lg:col-span-4">
            <Eyebrow>{t('landing.stats.label')}</Eyebrow>
            <RevealHeading lines={[t('landing.stats.title')]} className="ln-balance mt-5 text-[clamp(2.2rem,5vw,4.2rem)] rtl:text-[clamp(1.8rem,3.8vw,3rem)] text-white" />
          </div>
          <dl ref={list} className="relative ps-9 sm:ps-12 lg:col-span-8">
            <span className="absolute bottom-10 start-[7px] top-10 w-px bg-white/10" aria-hidden />
            <span ref={fill} className="ln-progress-bar-v absolute bottom-10 start-[6px] top-10 w-[3px]" style={{ transform: reduced ? 'none' : 'scaleY(0)' }} aria-hidden />
            {loading &&
              [0, 1, 2].map((i) => (
                <div key={`sk${i}`} className="relative border-t border-white/15 py-7 first:border-t-0 sm:py-9" aria-hidden>
                  <span className="absolute -start-9 top-1/2 h-[15px] w-[15px] -translate-y-1/2 rotate-45 border border-[#d4af37]/40 bg-[#0a1122] sm:-start-12" />
                  <div className="flex flex-col items-start gap-y-3 sm:flex-row sm:items-end sm:justify-between">
                    <SkelBar className="h-[clamp(3rem,8.5vw,7.6rem)] w-[min(62%,26rem)]" />
                    <SkelBar className="mb-2 h-5 w-40" />
                  </div>
                </div>
              ))}
            {data.stats.map((s, i) => (
              <div key={s.id} className="relative border-t border-white/15 py-7 first:border-t-0 sm:py-9">
                <span className="absolute -start-9 top-1/2 h-[15px] w-[15px] -translate-y-1/2 rotate-45 border border-[#d4af37] bg-[#0a1122] sm:-start-12" aria-hidden>
                  <span className="absolute inset-[3px] bg-[#d4af37]" />
                </span>
                <ClipReveal delay={i * 90}>
                  <div className="flex flex-col items-start gap-y-3 sm:flex-row sm:flex-wrap sm:items-end sm:justify-between sm:gap-x-8">
                    <dd className="ln-display ln-big-num order-1 text-[clamp(3.6rem,10vw,9rem)] text-white">
                      <CountUp value={s.value} />
                    </dd>
                    <dt className="order-2 flex min-w-0 items-baseline gap-3 whitespace-normal pb-2 text-base font-semibold text-white/80 sm:text-lg">
                      <span className="ln-display text-sm text-[#d4af37]">
                        <bdi dir="ltr">{pad(i + 1)}</bdi>
                      </span>
                      {s.label}
                    </dt>
                  </div>
                </ClipReveal>
              </div>
            ))}
          </dl>
        </div>
      </div>
    </section>
  );
}

// ── 5. Services: sticky scroll-telling with a 3D object per service ──────────────────
const SERVICES: { key: string; obj: ObjectName }[] = [
  { key: 'landing.services.1', obj: 'CargoPlane3D' },
  { key: 'landing.services.2', obj: 'ParcelStorm3D' },
  { key: 'landing.services.3', obj: 'RouteGlobe3D' },
  { key: 'landing.services.4', obj: 'DeliveryTruck3D' },
];

function ServiceVisual({ i, progressRef, quality }: { i: number; progressRef: React.MutableRefObject<number>; quality: 'high' | 'low' }) {
  const s = SERVICES[i];
  if (!s.obj) return null;
  return <Object3D name={s.obj} progressRef={progressRef} quality={quality} className="absolute inset-0" />;
}

/** Service title: number column + title column, so wrapped lines stay under the title. */
function ServiceTitle({ i, active, text }: { i: number; active: boolean; text: string }) {
  return (
    <h3 className="ln-display grid grid-cols-[2.4rem_1fr] items-start text-[clamp(1.9rem,3.5vw,4rem)] rtl:text-[clamp(1.5rem,2.6vw,2.8rem)]">
      <span className={`pt-[0.45em] text-base transition-colors duration-500 ${active ? 'text-[#d4af37]' : 'text-white/35'}`}>
        <bdi dir="ltr">{pad(i + 1)}</bdi>
      </span>
      <span key={active ? 'on' : 'off'} className={`ln-balance ${active ? 'ln-title-fill' : 'ln-outline-text ln-outline-dim'}`}>
        {text}
      </span>
    </h3>
  );
}

export function ServicesStory() {
  const { t } = useLanguage();
  const reduced = useReducedMotion();
  const compact = useCompact();
  const section = useRef<HTMLElement>(null);
  const refs = [useRef(0), useRef(0), useRef(0), useRef(0)];
  const [active, setActive] = useState(0);
  const activeRef = useRef(0);
  const line = useRef<HTMLDivElement>(null);
  const stageBox = useRef<HTMLDivElement>(null);
  const story = !reduced && !compact;
  const phone = usePhoneDesign();
  // Only real 3D objects are shown; a service without one keeps the last available object on screen
  const avail = SERVICES.map((s) => !!s.obj && objectAvailable(s.obj));
  const anyVisual = avail.some(Boolean);
  let shown = active;
  while (shown > 0 && !avail[shown]) shown--;
  if (!avail[shown]) shown = avail.findIndex(Boolean);
  // At most 2-3 WebGL canvases here: the shown object, the next one (already warm) and the one
  // that is still fading out (kept 800 ms, then unmounted so its context is released).
  const [leaving, setLeaving] = useState(-1);
  const lastShown = useRef(shown);
  useEffect(() => {
    if (lastShown.current === shown) return;
    setLeaving(lastShown.current);
    lastShown.current = shown;
    const t = window.setTimeout(() => setLeaving(-1), 800);
    return () => window.clearTimeout(t);
  }, [shown]);

  useScrollProgress(
    section,
    (p) => {
      const n = SERVICES.length;
      refs.forEach((r, i) => (r.current = range(p, i / n, (i + 1) / n)));
      const a = Math.min(n - 1, Math.floor(p * n));
      if (a !== activeRef.current) {
        activeRef.current = a;
        setActive(a);
      }
      if (line.current) line.current.style.transform = `scaleY(${p})`;
      if (stageBox.current) {
        const seg = range(p, a / n, (a + 1) / n);
        stageBox.current.style.transform = `translate3d(0, ${(0.5 - seg) * 30}px, 0) scale(${0.96 + Math.sin(seg * Math.PI) * 0.04})`;
      }
    },
    { enabled: story }
  );

  if (phone) return <ServicesCarousel items={SERVICES} />;
  if (!story) {
    return (
      <section id="services" className="relative scroll-mt-24 py-24">
        <div className="mx-auto max-w-[1400px] px-5 sm:px-8 lg:px-12">
          <Eyebrow>{t('landing.services.label')}</Eyebrow>
          <RevealHeading lines={[t('landing.services.title')]} className="mt-5 max-w-4xl text-[clamp(2.2rem,8vw,4.5rem)] rtl:text-[clamp(1.8rem,6vw,3.2rem)] text-white" />
          <ol className="mt-14 grid gap-14">
            {SERVICES.map((s, i) => (
              <li key={s.key}>
                {avail[i] && (
                  <ClipReveal className="mb-6">
                    <div className="relative h-[300px] overflow-hidden bg-[#070b16] sm:h-[380px]">
                      <ServiceVisual i={i} progressRef={refs[i]} quality="low" />
                    </div>
                  </ClipReveal>
                )}
                <div className="grid grid-cols-[2.4rem_1fr] border-t border-white/10 pt-6">
                  <span className="ln-display pt-1 text-xl text-[#d4af37]">
                    <bdi dir="ltr">{pad(i + 1)}</bdi>
                  </span>
                  <div>
                    <h3 className="ln-display ln-balance text-4xl text-white rtl:text-3xl">{t(s.key)}</h3>
                    <p className="mt-3 max-w-xl text-white/65">{t(`${s.key}.desc`)}</p>
                  </div>
                </div>
              </li>
            ))}
          </ol>
          {/* phones and reduced motion get the same "All services" link as the scroll story */}
          <Link to="/services" className="ln-link-line mt-12 inline-flex min-h-[44px] items-center gap-2 text-sm font-semibold uppercase tracking-[0.16em] text-[#f0d27a] rtl:tracking-normal">
            {t('landing.services.all')}
            <ArrowUpRight className="ln-flip h-4 w-4" aria-hidden />
          </Link>
        </div>
      </section>
    );
  }

  return (
    <section ref={section} id="services" data-bg="#120f1c" className="relative scroll-mt-24" style={{ height: `${SERVICES.length * 95}svh` }}>
      <div className="sticky top-0 flex h-[100svh] items-center overflow-hidden">
        <div className="mx-auto grid w-full max-w-[1400px] grid-cols-12 items-center gap-10 px-8 lg:px-12">
          <div className={`${anyVisual ? 'col-span-5' : 'col-span-7'} pt-16`}>
            <Eyebrow>{t('landing.services.label')}</Eyebrow>
            <div className="relative mt-10 ps-8">
              <div className="absolute inset-y-0 start-0 w-px bg-white/10" aria-hidden />
              <div ref={line} className="ln-progress-bar-v absolute inset-y-0 start-0 w-[2px]" style={{ transform: 'scaleY(0)' }} aria-hidden />
              <ol className="grid gap-3">
                {SERVICES.map((s, i) => (
                  <li key={s.key}>
                    <ServiceTitle i={i} active={i === active} text={t(s.key)} />
                  </li>
                ))}
              </ol>
              <p key={active} className="ln-rise mt-8 max-w-md text-lg leading-relaxed text-white/70">
                {t(`${SERVICES[active].key}.desc`)}
              </p>
              <Link to="/services" className="ln-link-line mt-8 inline-flex min-h-[44px] items-center gap-2 text-sm font-semibold uppercase tracking-[0.16em] text-[#f0d27a] rtl:tracking-normal">
                {t('landing.services.all')}
                <ArrowUpRight className="ln-flip h-4 w-4" aria-hidden />
              </Link>
            </div>
          </div>
          {anyVisual ? (
            <div className="col-span-7">
              <div ref={stageBox} className="relative aspect-[5/4] max-h-[78svh] w-full will-change-transform">
                <div className="ln-stage-frame absolute inset-0 overflow-hidden">
                  {SERVICES.map((s, i) =>
                    avail[i] && (i === shown || i === shown + 1 || i === leaving) ? (
                      <div
                        key={s.key}
                        className="absolute inset-0 transition-[opacity,transform] duration-700"
                        style={{ opacity: i === shown ? 1 : 0, transform: i === shown ? 'scale(1)' : 'scale(1.06)' }}
                      >
                        <ServiceVisual i={i} progressRef={refs[i]} quality="high" />
                      </div>
                    ) : null
                  )}
                </div>
              </div>
            </div>
          ) : (
            <div className="col-span-5 self-end pb-16" aria-hidden>
              <span key={active} className="ln-display ln-stage-num ln-rise block text-[clamp(10rem,22vw,20rem)]">
                <bdi dir="ltr">{pad(active + 1)}</bdi>
              </span>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

// ── 6. How it works: pinned horizontal scroll ────────────────────────────────────────
const STEPS: { key: string; icon: LucideIcon }[] = [
  { key: 'landing.how.1', icon: LinkIcon },
  { key: 'landing.how.2', icon: Receipt },
  { key: 'landing.how.3', icon: Plane },
  { key: 'landing.how.4', icon: DoorOpen },
];

/** Small brand mark per step: a gold-framed square tile with a red glow and the icon. */
function StepMark({ icon: Icon, n, large = false }: { icon: LucideIcon; n: number; large?: boolean }) {
  return (
    <span className={`ln-step-mark ${large ? 'ln-step-mark-lg' : ''}`} aria-hidden>
      <Icon className={`ln-flip ${large ? 'h-9 w-9' : 'h-7 w-7'}`} strokeWidth={1.5} />
      <span className="ln-step-mark-n">
        <bdi dir="ltr">{pad(n)}</bdi>
      </span>
    </span>
  );
}

export function HowItWorks() {
  const { t, direction } = useLanguage();
  const reduced = useReducedMotion();
  const compact = useCompact();
  const horizontal = !reduced && !compact;
  const phone = usePhoneDesign();
  const section = useRef<HTMLElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const last = useRef<HTMLElement>(null);
  const fill = useRef<HTMLDivElement>(null);
  const [distance, setDistance] = useState(0);
  const rtl = direction === 'rtl';

  // The track stops when the last step sits in the middle of the screen
  useLayoutEffect(() => {
    const el = track.current;
    if (!el || !horizontal) return;
    const measure = () => {
      const a = last.current;
      if (!a) return;
      // measured against the track itself, so the current translate does not matter
      const tr = el.getBoundingClientRect();
      const ar = a.getBoundingClientRect();
      const center = ar.left - tr.left + ar.width / 2;
      const fromStart = rtl ? tr.width - center : center;
      setDistance(Math.max(0, Math.round(fromStart - window.innerWidth / 2)));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    window.addEventListener('resize', measure);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [horizontal, rtl]);
  useRefreshOn([distance]);

  useScrollProgress(
    section,
    (p) => {
      if (horizontal && track.current) track.current.style.transform = `translate3d(${(rtl ? 1 : -1) * p * distance}px,0,0)`;
      if (fill.current) fill.current.style.transform = horizontal ? `scaleX(${p})` : `scaleY(${p})`;
    },
    horizontal ? { deps: [distance, rtl] } : { start: 'top 70%', end: 'bottom 70%', enabled: !reduced }
  );

  if (phone) return <MobileHowCards steps={STEPS} />;
  if (!horizontal) {
    return (
      <section ref={section} id="how" data-bg="#1d1520" className="ln-how-bg relative scroll-mt-24 py-24">
        <div className="mx-auto max-w-[1400px] px-5 sm:px-8">
          <Eyebrow>{t('landing.how.label')}</Eyebrow>
          <RevealHeading lines={[t('landing.how.title')]} className="ln-balance mt-5 text-[clamp(2rem,8vw,3rem)] rtl:text-[clamp(1.7rem,6.5vw,2.5rem)] text-white" />
          <ol className="relative mt-12 grid gap-12 ps-8">
            <span className="absolute inset-y-0 start-0 w-px bg-white/10" aria-hidden />
            <span ref={fill} className="ln-progress-bar-v absolute inset-y-0 start-0 w-[2px]" style={{ transform: reduced ? 'none' : 'scaleY(0)' }} aria-hidden />
            {STEPS.map((s, i) => (
              <li key={s.key} className="grid grid-cols-[auto_1fr] items-start gap-5">
                <StepMark icon={s.icon} n={i + 1} />
                <div>
                  <p className="text-xs font-semibold uppercase tracking-[0.3em] text-[#d4af37] rtl:tracking-normal">
                    {t('landing.how.step')} <bdi dir="ltr">{i + 1}</bdi>
                  </p>
                  <h3 className="ln-display ln-balance mt-2 text-3xl text-white">{t(s.key)}</h3>
                  <p className="mt-2 text-white/65">{t(`${s.key}.desc`)}</p>
                </div>
              </li>
            ))}
          </ol>
        </div>
      </section>
    );
  }

  return (
    <section ref={section} id="how" data-bg="#1d1520" className="ln-how-bg relative scroll-mt-24" style={{ height: `calc(100svh + ${distance}px)` }}>
      <div className="sticky top-0 flex h-[100svh] items-center overflow-hidden">
        <div ref={track} className="flex w-max items-center will-change-transform" style={{ paddingInlineStart: 'max(24px, 5vw)' }}>
          <div className="flex w-[min(40vw,560px)] shrink-0 flex-col justify-center pe-16">
            <Eyebrow>{t('landing.how.label')}</Eyebrow>
            <RevealHeading lines={[t('landing.how.title')]} className="ln-balance mt-6 text-[clamp(3rem,5.6vw,5.8rem)] rtl:text-[clamp(2.2rem,4vw,4rem)] text-white" />
          </div>
          <div className="relative flex pt-[6vh]">
            <div className="absolute inset-x-0 top-[calc(6vh+48px)] h-px bg-white/10" aria-hidden />
            <div ref={fill} className="ln-progress-bar absolute inset-x-0 top-[calc(6vh+47px)] h-[2px]" style={{ transform: 'scaleX(0)' }} aria-hidden />
            {STEPS.map((s, i) => (
              <article key={s.key} ref={i === STEPS.length - 1 ? last : undefined} className="relative w-[min(56vw,760px)] shrink-0 pe-[7vw]">
                <StepMark icon={s.icon} n={i + 1} large />
                <span className="ln-display ln-stage-num mt-[4vh] block text-[clamp(9rem,min(20vw,30vh),19rem)] leading-[0.8]" aria-hidden>
                  <bdi dir="ltr">{pad(i + 1)}</bdi>
                </span>
                <p className="mt-6 text-xs font-semibold uppercase tracking-[0.3em] text-[#d4af37] rtl:tracking-normal">
                  {t('landing.how.step')} <bdi dir="ltr">{i + 1}</bdi>
                </p>
                <h3 className="ln-display ln-balance mt-3 text-[clamp(2.2rem,3.8vw,4rem)] rtl:text-[clamp(1.8rem,2.8vw,3rem)] text-white">{t(s.key)}</h3>
                <p className="mt-4 max-w-md text-lg leading-relaxed text-white/65">{t(`${s.key}.desc`)}</p>
              </article>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

// ── 6b. Explore our network: the explorable logistics world (a light island) ─────────
export const ZONES = ['air', 'customs', 'warehouse', 'sea', 'delivery'] as const;
type Zone = (typeof ZONES)[number];

export function ExploreNetwork({ data }: { data: LandingContent }) {
  const { t, direction } = useLanguage();
  const reduced = useReducedMotion();
  const compact = useCompact();
  const section = useRef<HTMLElement>(null);
  const progressRef = useRef(0);
  const fill = useRef<HTMLDivElement>(null);
  const [zone, setZone] = useState<Zone>('air');
  const zoneRef = useRef<Zone>('air');
  const [available, markFailed] = useObjectAvailable('LogisticsWorld3D');
  // Phones: the info card is a small chip (zone + title) that expands on tap
  const [cardOpen, setCardOpen] = useState(false);
  const strip = useRef<HTMLUListElement>(null);
  // keep the active zone button visible in the phone strip (sideways only, never the page)
  useEffect(() => {
    const ul = strip.current;
    const btn = ul?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (!ul || !btn || ul.scrollWidth <= ul.clientWidth) return;
    const a = btn.getBoundingClientRect();
    const b = ul.getBoundingClientRect();
    ul.scrollBy({ left: a.left + a.width / 2 - (b.left + b.width / 2), behavior: 'smooth' });
  }, [zone]);
  const pinned = !reduced;
  const n = ZONES.length;

  const pick = (z: Zone) => {
    zoneRef.current = z;
    setZone(z);
  };

  useScrollProgress(
    section,
    (p) => {
      progressRef.current = p;
      // same rule as the world camera: zone i is centred at p = i/(n-1); switch half-way between stops
      const z = ZONES[Math.min(n - 1, Math.max(0, Math.round(p * (n - 1))))];
      if (z !== zoneRef.current) pick(z);
      if (fill.current) fill.current.style.transform = `scaleX(${p})`;
    },
    { enabled: pinned && available, deps: [compact, available] }
  );

  // Zone buttons scroll to that zone's part of the pinned section (or just switch when static)
  const goTo = (z: Zone) => {
    const el = section.current;
    pick(z);
    if (!el || !pinned) return;
    const top = el.getBoundingClientRect().top + window.scrollY;
    const span = el.offsetHeight - window.innerHeight;
    const i = ZONES.indexOf(z);
    scrollToY(top + span * (i / (n - 1)));
  };

  const extra = {
    zone,
    onZoneChange: (z: string) => (ZONES as readonly string[]).includes(z) && pick(z as Zone),
    onHotspot: (id: string) => {
      const z = ZONES.find((x) => id.startsWith(x));
      if (z) pick(z);
    },
  };

  if (!available) return null;
  return (
    <section
      ref={section}
      id="network"
      data-bg="#eef0f3"
      className="ln-light relative scroll-mt-24"
      style={{ height: pinned ? (compact ? '320svh' : '460svh') : undefined }}
    >
      <div className={`${pinned ? 'sticky top-0' : 'relative'} h-[100svh] min-h-[560px] overflow-hidden`}>
        <Object3D
          name="LogisticsWorld3D"
          progressRef={progressRef}
          dir={direction}
          quality={compact ? 'low' : 'high'}
          className="absolute inset-0"
          extra={extra}
          onFail={markFailed}
          tone="light"
        />

        {/* Title: a clean band with a soft light veil, so the 3D never sits under the words.
            Phones: a solid band above the scene (the camera pushes the world below it). */}
        <div
          className="ln-world-veil pointer-events-none absolute inset-x-0 top-0 h-[34%] lg:inset-x-auto lg:start-0 lg:h-[60%] lg:w-[66%]"
          aria-hidden
        />
        <div className="pointer-events-none relative mx-auto max-w-[1400px] px-5 pt-24 sm:px-8 lg:px-12 lg:pt-28">
          <Eyebrow>{t('landing.world.label')}</Eyebrow>
          <h2 className="ln-display mt-3 max-w-[34rem] text-[clamp(2.2rem,4.6vw,4.4rem)] rtl:text-[clamp(1.7rem,3.4vw,3.2rem)] text-[#0a1122]">{t('landing.world.title')}</h2>
        </div>

        {/* Info card + zone nav */}
        <div className="absolute inset-x-0 bottom-0 z-40 px-3 pb-3 sm:px-8 sm:pb-6 lg:px-12">
          <div className="mx-auto flex max-w-[1400px] flex-col gap-2 sm:gap-3 lg:flex-row lg:items-end lg:justify-between">
            {compact ? (
              <div className="ln-zone-card w-full" aria-live="polite">
                <button
                  type="button"
                  onClick={() => setCardOpen((o) => !o)}
                  aria-expanded={cardOpen}
                  className="flex min-h-[48px] w-full items-center gap-3 px-3 text-start"
                >
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center border border-[#9a201a]/40 font-serif text-sm font-bold italic text-[#9a201a]" aria-hidden>
                    i
                  </span>
                  <span className="min-w-0 flex-1 truncate">
                    <span className="text-[10px] font-bold uppercase tracking-[0.18em] text-[#9a201a] max-[399px]:hidden rtl:tracking-normal">
                      <bdi dir="ltr">{pad(ZONES.indexOf(zone) + 1)}</bdi> · {t(`landing.world.${zone}`)}
                    </span>
                    <span className="ln-display ms-2 text-lg text-[#0a1122]">{t(`landing.world.${zone}.title`)}</span>
                  </span>
                  <ChevronDown className={`h-4 w-4 shrink-0 text-[#0a1122]/60 transition-transform ${cardOpen ? 'rotate-180' : ''}`} aria-hidden />
                </button>
                {cardOpen && (
                  <div className="px-4 pb-3">
                    <p className="text-sm leading-relaxed text-[#0a1122]/75">{t(`landing.world.${zone}.text`)}</p>
                    <a href={data.whatsappHref} target="_blank" rel="noopener noreferrer" className="mt-1 inline-flex min-h-[44px] items-center gap-2 text-sm font-bold text-[#9a201a]">
                      {t('landing.hero.cta1')}
                      <ArrowRight className="ln-flip h-4 w-4" aria-hidden />
                    </a>
                  </div>
                )}
              </div>
            ) : (
              <div key={`${zone}-${direction}`} className="ln-zone-card ln-rise w-full max-w-sm p-5 sm:p-6" aria-live="polite">
                <p className="text-[11px] font-bold uppercase tracking-[0.25em] text-[#9a201a] rtl:tracking-normal">
                  <bdi dir="ltr">{pad(ZONES.indexOf(zone) + 1)}</bdi> · {t(`landing.world.${zone}`)}
                </p>
                <h3 className="ln-display mt-2 text-2xl text-[#0a1122] sm:text-3xl">{t(`landing.world.${zone}.title`)}</h3>
                <p className="mt-2 text-sm leading-relaxed text-[#0a1122]/70">{t(`landing.world.${zone}.text`)}</p>
                <a href={data.whatsappHref} target="_blank" rel="noopener noreferrer" className="ln-link-line mt-3 inline-flex min-h-[44px] items-center gap-2 text-sm font-bold text-[#9a201a]">
                  {t('landing.hero.cta1')}
                  <ArrowRight className="ln-flip h-4 w-4" aria-hidden />
                </a>
              </div>
            )}
            <nav aria-label={t('landing.world.label')} className="ln-zone-nav w-full lg:w-auto">
              <div className="relative">
                {pinned && <div ref={fill} className="ln-progress-bar absolute inset-x-0 top-0 z-10 h-[2px]" style={{ transform: 'scaleX(0)' }} aria-hidden />}
                {/* phones: one compact strip that scrolls sideways; desktop: five equal buttons */}
                <ul ref={strip} className="flex overflow-x-auto scroll-px-3 ps-3 pe-10 [mask-image:linear-gradient(to_right,black_88%,transparent)] [scrollbar-width:none] rtl:[mask-image:linear-gradient(to_left,black_88%,transparent)] sm:p-0 sm:grid sm:[mask-image:none] sm:grid-cols-5 sm:overflow-visible">
                  {ZONES.map((z, i) => (
                    <li key={z} className="shrink-0">
                      <button
                        type="button"
                        onClick={() => goTo(z)}
                        aria-pressed={zone === z}
                        className={`flex min-h-[44px] w-full items-center justify-center gap-1.5 whitespace-nowrap px-3.5 text-center transition-colors sm:min-h-[56px] sm:flex-col sm:gap-0.5 sm:px-2 lg:min-w-[112px] ${
                          zone === z ? 'text-[#9a201a]' : 'text-[#0a1122]/60 hover:text-[#0a1122]'
                        }`}
                      >
                        <span className="ln-display text-xs">
                          <bdi dir="ltr">{pad(i + 1)}</bdi>
                        </span>
                        <span className="text-[11px] font-bold uppercase sm:text-xs sm:tracking-[0.08em] rtl:tracking-normal">{t(`landing.world.${z}`)}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            </nav>
          </div>
        </div>
      </div>
    </section>
  );
}

// ── 7. Full-bleed container ship ─────────────────────────────────────────────────────
export function ShipSection() {
  const { t } = useLanguage();
  const compact = useCompact();
  const reduced = useReducedMotion();
  const section = useRef<HTMLElement>(null);
  const progressRef = useRef(0);
  const [available, markFailed] = useObjectAvailable('ContainerShip3D');
  useScrollProgress(section, (p) => (progressRef.current = p), { start: 'top bottom', end: 'bottom top', enabled: !reduced && available, deps: [available] });

  if (!available) return null;
  return (
    <section ref={section} data-curtain data-parallax-root data-bg="#03050a" className="relative isolate min-h-[100svh] overflow-hidden bg-[#03050a]">
      <Object3D
        name="ContainerShip3D"
        progressRef={progressRef}
        quality={compact ? 'low' : 'high'}
        className="ln-ship-canvas absolute inset-y-0 end-0 -z-10 w-full lg:w-[66%]"
        onFail={markFailed}
      />
      {/* desktop: the canvas fills the far 66%, so the ship sits right of the headline (RTL: left) */}
      <div className="pointer-events-none absolute inset-0 -z-10 bg-gradient-to-b from-[#03050a] via-transparent to-[#03050a]/80" aria-hidden />
      {/* veil behind the headline: the start side on desktop, the top on phones */}
      <div className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-[62%] bg-gradient-to-b from-[#03050a]/90 via-[#03050a]/65 to-transparent lg:inset-y-0 lg:end-auto lg:start-0 lg:h-auto lg:w-[50%] lg:bg-gradient-to-r lg:from-[#03050a] lg:via-[#03050a]/75 rtl:lg:bg-gradient-to-l" aria-hidden />
      {/* phones: a firm dark band behind the headline (the ship sits in the lower part) */}
      <div className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-[45%] bg-gradient-to-b from-[#03050a] via-[#03050a]/85 to-transparent sm:hidden" aria-hidden />
      <div className="flex min-h-[100svh] flex-col justify-start px-5 pb-16 pt-24 sm:px-8 lg:justify-center lg:px-12 lg:py-24">
        <div className="mx-auto w-full max-w-[1400px]">
          <Eyebrow>{t('landing.ship.label')}</Eyebrow>
          {/* text on open water at the start side; the ship sits in the other 60% */}
          <h2 className="ln-display mt-6 text-[clamp(2.6rem,5.6vw,5.8rem)] leading-[0.9] rtl:text-[clamp(2rem,4.2vw,4rem)] rtl:leading-[1.2] text-white lg:max-w-[45%]">
            <span data-speed="-10" className="block will-change-transform">
              {t('landing.ship.title1')}
            </span>
            <span data-speed="-4" className="ln-gold-text mt-2 block will-change-transform">
              {t('landing.ship.title2')}
            </span>
          </h2>
          <p data-speed="-2" className="mt-8 max-w-md text-lg text-white/80 will-change-transform lg:max-w-[38%]">
            {t('landing.ship.sub')}
          </p>
        </div>
      </div>
    </section>
  );
}

// ── 8. Why Order Center: editorial numbered rows ─────────────────────────────────────
const WHY = ['landing.why.1', 'landing.why.2', 'landing.why.3', 'landing.why.4'];

export function WhySection() {
  const { t } = useLanguage();
  return (
    <section data-bg="#05070d" className="relative py-24 sm:py-36">
      <div className="mx-auto grid max-w-[1400px] gap-12 px-5 sm:px-8 lg:grid-cols-12 lg:px-12">
        <div className="lg:col-span-5">
          <div className="lg:sticky lg:top-32">
            <Eyebrow>{t('landing.why.label')}</Eyebrow>
            <RevealHeading lines={[t('landing.why.title')]} className="mt-5 text-[clamp(2.4rem,5.6vw,5rem)] rtl:text-[clamp(1.9rem,4vw,3.5rem)] text-white" />
            <Link to="/about" className="ln-link-line mt-8 inline-flex min-h-[44px] items-center gap-2 text-sm font-semibold uppercase tracking-[0.16em] text-[#f0d27a] rtl:tracking-normal">
              {t('landing.nav.about')}
              <ArrowRight className="ln-flip h-4 w-4" aria-hidden />
            </Link>
          </div>
        </div>
        <ol className="lg:col-span-7">
          {WHY.map((k, i) => (
            <ClipReveal key={k} delay={i * 80} className="ln-why-row group border-t border-white/15 py-8 last:border-b sm:py-10">
              <div className="grid grid-cols-[auto_1fr] gap-x-6 sm:gap-x-10" data-skew>
                <span className="ln-display pt-1 text-xl text-[#d4af37]">
                  <bdi dir="ltr">{pad(i + 1)}</bdi>
                </span>
                <div>
                  <h3 className="ln-display text-[clamp(1.9rem,3.6vw,3.2rem)] rtl:text-[clamp(1.5rem,2.6vw,2.3rem)] text-white transition-colors duration-300 group-hover:text-[#f0d27a]">{t(k)}</h3>
                  <p className="mt-3 max-w-lg text-base leading-relaxed text-white/60">{t(`${k}.desc`)}</p>
                </div>
              </div>
            </ClipReveal>
          ))}
        </ol>
      </div>
    </section>
  );
}

// ── 9. CTA: the real logo as a big badge, a magnetic button, a light sweep ───────────
export function CtaFinale({ data }: { data: LandingContent }) {
  const { t } = useLanguage();
  const reduced = useReducedMotion();
  const section = useRef<HTMLElement>(null);
  const ring = useRef<HTMLDivElement>(null);
  const badge = useRef<HTMLDivElement>(null);
  const [logoReady, setLogoReady] = useState(false);
  // The logo itself never rotates: only the thin gold ring around it turns with scroll
  useScrollProgress(
    section,
    (p) => {
      if (ring.current) ring.current.style.transform = `rotate(${p * 220}deg)`;
      if (badge.current) badge.current.style.transform = `scale(${0.9 + range(p, 0, 0.5) * 0.1})`;
    },
    { start: 'top bottom', end: 'bottom top', enabled: !reduced }
  );

  return (
    <section ref={section} data-curtain="square" data-parallax-root data-bg="#05070d" className="ln-cta relative isolate overflow-hidden">
      <div className="ln-cta-glow pointer-events-none absolute inset-0 -z-10" aria-hidden />
      <div className="ln-sweep pointer-events-none absolute inset-0 -z-10" aria-hidden />
      <div className="ln-grain pointer-events-none absolute inset-0 -z-10" aria-hidden />
      <div className="mx-auto grid max-w-[1400px] items-center gap-14 px-5 py-24 sm:px-8 sm:py-32 lg:grid-cols-12 lg:px-12">
        <div className="lg:col-span-7">
          <Eyebrow className="!text-[#f0d27a]">{t('landing.cta.label')}</Eyebrow>
          <RevealHeading lines={[t('landing.cta.title')]} className="ln-balance mt-6 text-[clamp(2.6rem,7vw,7rem)] rtl:text-[clamp(2rem,5.2vw,4.8rem)] text-white" />
          <p className="mt-6 max-w-xl text-lg text-white/80">{t('landing.cta.sub')}</p>
          <div className="mt-12 flex flex-col items-start gap-8 sm:flex-row sm:items-center sm:gap-12">
            <Magnetic href={data.whatsappHref} target="_blank" rel="noopener noreferrer" strength={0.25} className="ln-btn ln-btn-gold !min-h-[60px] !px-8 text-base">
              <MessageCircle className="h-5 w-5" aria-hidden />
              {t('landing.cta.whatsapp')}
              <ArrowRight className="ln-flip h-4 w-4" aria-hidden />
            </Magnetic>
            <a href={data.telHref(data.phone)} className="ln-link-line inline-flex min-h-[48px] flex-col justify-center text-white">
              <span className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.25em] text-white/70 rtl:tracking-normal">
                <Phone className="h-4 w-4" aria-hidden />
                {t('landing.cta.call')}
              </span>
              <bdi dir="ltr" className="ln-display mt-1 text-4xl sm:text-5xl">
                {data.phone}
              </bdi>
            </a>
          </div>
        </div>
        <div className="flex justify-center lg:col-span-5 lg:justify-end">
          <div className="ln-logo-stage relative" data-speed="-6">
            <div className="ln-logo-halo absolute inset-[-14%] rounded-full" aria-hidden />
            <div ref={ring} className="ln-logo-ring absolute inset-[-9%] will-change-transform" aria-hidden>
              <svg viewBox="0 0 100 100" className="h-full w-full">
                <circle cx="50" cy="50" r="49" fill="none" stroke="rgba(240,210,122,0.55)" strokeWidth="0.35" strokeDasharray="0.6 1.6" />
                <circle cx="50" cy="50" r="49" fill="none" stroke="#d4af37" strokeWidth="0.6" strokeDasharray="22 286" strokeLinecap="round" />
                <rect x="48.6" y="-0.4" width="2.8" height="2.8" fill="#f0d27a" transform="rotate(45 50 1)" />
              </svg>
            </div>
            <div ref={badge} className="ln-logo-badge relative will-change-transform">
              {!logoReady && <SkelBox round />}
              <img
                src="/logo.png"
                alt="Order Center"
                width={798}
                height={817}
                loading="lazy"
                onLoad={() => setLogoReady(true)}
                ref={(el) => {
                  if (el?.complete && el.naturalWidth) setLogoReady(true);
                }}
                className="relative h-full w-full object-contain transition-opacity duration-500"
                style={{ opacity: logoReady ? 1 : 0 }}
              />
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
