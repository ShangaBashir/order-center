import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight, MessageCircle, Radar } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import { useFeature } from '../../context/FeatureFlagsContext';
import { openTrackingPopup } from '../TrackingModal';
import { SkelBox } from './Skeleton';
import Reveal from './Reveal';
import { Eyebrow, Object3D, RevealHeading, objectAvailable, type ObjectName } from './kit';
import { range, useCompact, useReducedMotion, useScrollProgress } from './motion';

// Phone versions (max-width 767px) of the /new sections. Desktop never renders these.
// Switches (Admin -> Settings -> Website sections):
//   newLandingPhoneDesign  phone layouts below (services carousel, journey panels, step cards, bottom-sheet menu)
//   newLandingActionBar    the sticky "Start an order / Track" bar at the bottom of the screen
// When a switch is off the older phone layout is used, so nothing is left as an empty gap.

const pad = (n: number) => String(n).padStart(2, '0');

/** A phone held sideways (short landscape screen): the pinned desktop sections do not fit there. */
const SHORT_LANDSCAPE = '(orientation: landscape) and (max-height: 500px)';
function useShortLandscape(): boolean {
  const [on, setOn] = useState(() => typeof window !== 'undefined' && !!window.matchMedia?.(SHORT_LANDSCAPE).matches);
  useEffect(() => {
    const m = window.matchMedia?.(SHORT_LANDSCAPE);
    if (!m) return;
    const fn = () => setOn(m.matches);
    fn();
    m.addEventListener?.('change', fn);
    return () => m.removeEventListener?.('change', fn);
  }, []);
  return on;
}

/** True on phones (portrait, or sideways with a short screen) with the phone design switched on. */
export function usePhoneDesign(): boolean {
  const compact = useCompact();
  const sideways = useShortLandscape();
  const on = useFeature('newLandingPhoneDesign');
  return (compact || sideways) && on;
}

// ── Sticky bottom action bar ──────────────────────────────────────────────────────────
/** "Start an order" (WhatsApp) + "Track package", fixed at the bottom on phones. Shown once the
 *  hero has scrolled away, hidden again over the explorable world, the final CTA and the footer
 *  (they have the same buttons) and while a menu or popup locks the page. */
export function MobileActionBar({ whatsappHref }: { whatsappHref: string }) {
  const { t } = useLanguage();
  const compact = useCompact();
  const on = useFeature('newLandingActionBar');
  const [past, setPast] = useState(false);
  const [locked, setLocked] = useState(false);
  const enabled = compact && on;

  useEffect(() => {
    if (!enabled) return;
    let raf = 0;
    let shownNow = false;
    let pending = 0;
    const check = () => {
      raf = 0;
      const vh = window.innerHeight;
      const hero = document.querySelector<HTMLElement>('.ln-hero');
      const heroEnd = hero ? hero.offsetTop + hero.offsetHeight - vh * 0.6 : vh;
      const end = document.querySelector<HTMLElement>('.ln-cta') || document.querySelector<HTMLElement>('footer');
      const endTop = end ? end.getBoundingClientRect().top : Infinity;
      // the explorable world has its own zone bar and "Start an order" at the bottom of the screen
      const world = document.getElementById('network');
      const wr = world ? world.getBoundingClientRect() : null;
      const overWorld = !!wr && wr.top < vh * 0.9 && wr.bottom > vh * 0.1;
      const next = window.scrollY > heroEnd && endTop > vh * 0.85 && !overWorld;
      // debounced: a state must hold for 200 ms, so section edges never make the bar blink
      window.clearTimeout(pending);
      if (next === shownNow) return;
      pending = window.setTimeout(() => {
        shownNow = next;
        setPast(next);
      }, 200);
    };
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(check);
    };
    check();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
      if (raf) cancelAnimationFrame(raf);
      window.clearTimeout(pending);
    };
  }, [enabled]);

  // the mobile menu (.ln-noscroll), the tracking and search popups (overflow hidden) lock the body
  useEffect(() => {
    if (!enabled) return;
    const b = document.body;
    const read = () => setLocked(b.classList.contains('ln-noscroll') || b.style.overflow === 'hidden');
    read();
    const mo = new MutationObserver(read);
    mo.observe(b, { attributes: true, attributeFilter: ['class', 'style'] });
    return () => mo.disconnect();
  }, [enabled]);

  if (!enabled) return null;
  const shown = past && !locked;
  return (
    <div
      data-testid="mobile-action-bar"
      className={`ln-action-bar ${shown ? 'is-shown' : ''}`}
      aria-hidden={!shown}
      ref={(el) => {
        if (el) el.toggleAttribute('inert', !shown);
      }}
    >
      <a href={whatsappHref} target="_blank" rel="noopener noreferrer" className="ln-btn ln-btn-primary ln-action-main" data-testid="mobile-bar-whatsapp" aria-label={t('landing.hero.cta1')}>
        <MessageCircle className="h-5 w-5 shrink-0" aria-hidden />
        {/* full label from 380px; narrower phones get the short word (never an ellipsis) */}
        <span className="ln-bar-long">{t('landing.hero.cta1')}</span>
        <span className="ln-bar-short">{t('landing.bar.order')}</span>
      </a>
      <button type="button" onClick={openTrackingPopup} className="ln-action-track" data-testid="mobile-bar-track" aria-label={t('landing.trackPackage')}>
        <Radar className="h-5 w-5 shrink-0" aria-hidden />
        <span>{t('landing.bar.track')}</span>
      </button>
    </div>
  );
}

// ── Services: swipeable card carousel ────────────────────────────────────────────────
export function ServicesCarousel({ items }: { items: { key: string; obj: ObjectName }[] }) {
  const { t, direction } = useLanguage();
  const reduced = useReducedMotion();
  const section = useRef<HTMLElement>(null);
  const track = useRef<HTMLOListElement>(null);
  const progress = useRef(0);
  const [active, setActive] = useState(0);

  // the objects animate gently while the section crosses the screen (vertical scroll only)
  useScrollProgress(section, (p) => (progress.current = 0.15 + range(p, 0, 1) * 0.55), {
    start: 'top bottom',
    end: 'bottom top',
    enabled: !reduced,
  });

  useEffect(() => {
    const el = track.current;
    if (!el) return;
    let raf = 0;
    const read = () => {
      raf = 0;
      const first = el.children[0] as HTMLElement | undefined;
      if (!first) return;
      const step = first.offsetWidth + 14;
      setActive(Math.max(0, Math.min(items.length - 1, Math.round(Math.abs(el.scrollLeft) / step))));
    };
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(read);
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      el.removeEventListener('scroll', onScroll);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [items.length, direction]);

  const goTo = (i: number) => {
    const el = track.current;
    const card = el?.children[i] as HTMLElement | undefined;
    if (!el || !card) return;
    const rtl = direction === 'rtl';
    const step = card.offsetWidth + 14;
    el.scrollTo({ left: (rtl ? -1 : 1) * i * step, behavior: reduced ? 'auto' : 'smooth' });
  };

  return (
    <section ref={section} id="services" className="ln-m-section relative scroll-mt-24">
      <div className="ln-m-pad">
        <Eyebrow>{t('landing.services.label')}</Eyebrow>
        <RevealHeading lines={[t('landing.services.title')]} className="ln-m-h2 ln-balance mt-4 text-white" />
      </div>
      <ol ref={track} className="ln-carousel mt-8" aria-label={t('landing.services.label')} data-testid="services-carousel">
        {items.map((s, i) => {
          const has = !!s.obj && objectAvailable(s.obj);
          return (
            <li key={s.key} className="ln-carousel-card" aria-current={i === active ? 'true' : undefined}>
              <div className="ln-m-visual">
                {has && Math.abs(i - active) <= 1 ? (
                  <Object3D name={s.obj} progressRef={progress} quality="low" dir={direction} className="absolute inset-0" />
                ) : has ? (
                  <SkelBox />
                ) : (
                  <span className="ln-display ln-stage-num absolute inset-0 flex items-center justify-center text-[9rem]" aria-hidden>
                    <bdi dir="ltr">{pad(i + 1)}</bdi>
                  </span>
                )}
                <span className="ln-m-visual-fade" aria-hidden />
              </div>
              <div className="px-5 pb-6 pt-5">
                <p className="ln-display text-base text-[#d4af37]">
                  <bdi dir="ltr">
                    {pad(i + 1)}
                    <span className="text-white/30"> / {pad(items.length)}</span>
                  </bdi>
                </p>
                <h3 className="ln-display ln-balance mt-2 text-[1.9rem] text-white rtl:text-[1.45rem]">{t(s.key)}</h3>
                <p className="mt-3 text-base leading-relaxed text-white/70">{t(`${s.key}.desc`)}</p>
              </div>
            </li>
          );
        })}
      </ol>
      <div className="ln-m-pad mt-5 flex items-center justify-between gap-4">
        <div className="flex items-center" role="group" aria-label={t('landing.services.label')}>
          {items.map((s, i) => (
            <button
              key={s.key}
              type="button"
              onClick={() => goTo(i)}
              aria-label={t(s.key)}
              aria-pressed={i === active}
              className="ln-dot-btn"
            >
              <span className={`ln-dot ${i === active ? 'is-on' : ''}`} />
            </button>
          ))}
        </div>
        <Link to="/services" className="ln-link-line inline-flex min-h-[44px] items-center gap-2 text-sm font-semibold uppercase tracking-[0.16em] text-[#f0d27a] rtl:tracking-normal">
          {t('landing.services.all')}
          <ArrowUpRight className="ln-flip h-4 w-4" aria-hidden />
        </Link>
      </div>
    </section>
  );
}

// ── Journey: the 3D on top (portrait frame, sticky), the six stages as full-width panels below ──
export function MobileJourney({ stages, onFail }: { stages: string[]; onFail: () => void }) {
  const { t, direction } = useLanguage();
  const section = useRef<HTMLElement>(null);
  const list = useRef<HTMLOListElement>(null);
  const progressRef = useRef(0);
  const fill = useRef<HTMLSpanElement>(null);
  const [stage, setStage] = useState(0);
  const stageRef = useRef(0);

  useScrollProgress(
    list,
    (p) => {
      progressRef.current = p;
      const s = Math.min(stages.length - 1, Math.floor(p * stages.length));
      if (s !== stageRef.current) {
        stageRef.current = s;
        setStage(s);
      }
      if (fill.current) fill.current.style.transform = `scaleX(${p})`;
    },
    { start: 'top 62%', end: 'bottom 62%', deps: [stages.length] }
  );

  return (
    <section ref={section} id="journey" className="ln-m-journey relative scroll-mt-24 bg-[#03050b]">
      <div className="ln-m-journey-stage">
        <Object3D
          name="FlightJourney3D"
          progressRef={progressRef}
          dir={direction}
          labels={{ destination: t('landing.journey.city') }}
          quality="low"
          className="absolute inset-0"
          onFail={onFail}
        />
        {/* top and bottom veils: the kicker and the counter read on dark, never on the 3D */}
        <div className="pointer-events-none absolute inset-x-0 top-0 h-24 bg-gradient-to-b from-[#03050b] to-transparent" aria-hidden />
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-[#03050b] to-transparent" aria-hidden />
        <div className="ln-m-pad relative flex items-start justify-between gap-4 pt-5">
          <p className="ln-eyebrow is-in">
            <span className="ln-eyebrow-line" aria-hidden />
            {t('landing.journey.kicker')}
          </p>
          <p className="ln-display shrink-0 text-base text-white/55" aria-hidden>
            <bdi dir="ltr">
              <span className="text-[#d4af37]">{pad(stage + 1)}</span> / {pad(stages.length)}
            </bdi>
          </p>
        </div>
        <div className="absolute inset-x-5 bottom-3 h-[2px] bg-white/15" aria-hidden>
          <span ref={fill} className="ln-progress-bar absolute inset-0" style={{ transform: 'scaleX(0)' }} />
        </div>
      </div>
      <ol ref={list} className="relative">
        {stages.map((k, i) => (
          <li key={k} className={`ln-m-panel ${i === stage ? 'is-active' : ''}`}>
            <span className="ln-display ln-stage-num block text-[4.5rem] leading-none" aria-hidden>
              <bdi dir="ltr">{pad(i + 1)}</bdi>
            </span>
            <h3 className="ln-display ln-balance mt-1 text-[2.1rem] text-white rtl:text-[1.6rem]">{t(k)}</h3>
            <p className="mt-3 text-base leading-relaxed text-white/70">{t(`${k}.desc`)}</p>
          </li>
        ))}
      </ol>
    </section>
  );
}

// ── How it works: vertical cards ─────────────────────────────────────────────────────
export function MobileHowCards({ steps }: { steps: { key: string; icon: LucideIcon }[] }) {
  const { t } = useLanguage();
  return (
    <section id="how" data-bg="#1d1520" className="ln-m-section bg-[#1d1520] relative scroll-mt-24">
      <div className="ln-m-pad">
        <Eyebrow>{t('landing.how.label')}</Eyebrow>
        <RevealHeading lines={[t('landing.how.title')]} className="ln-m-h2 ln-balance mt-4 text-white" />
        <ol className="mt-8 grid gap-4">
          {steps.map(({ key, icon: Icon }, i) => (
            <Reveal as="li" key={key} delay={i * 70}>
              <div className="ln-m-card">
                <div className="flex items-center justify-between">
                  <span className="ln-step-mark" aria-hidden>
                    <Icon className="ln-flip h-7 w-7" strokeWidth={1.5} />
                  </span>
                  <span className="ln-display ln-stage-num text-[4rem] leading-none" aria-hidden>
                    <bdi dir="ltr">{pad(i + 1)}</bdi>
                  </span>
                </div>
                <p className="mt-5 text-xs font-semibold uppercase tracking-[0.3em] text-[#d4af37] rtl:text-sm rtl:tracking-normal">
                  {t('landing.how.step')} <bdi dir="ltr">{i + 1}</bdi>
                </p>
                <h3 className="ln-display ln-balance mt-2 text-[1.75rem] text-white rtl:text-[1.4rem]">{t(key)}</h3>
                <p className="mt-2 text-base leading-relaxed text-white/70">{t(`${key}.desc`)}</p>
              </div>
            </Reveal>
          ))}
        </ol>
      </div>
    </section>
  );
}
