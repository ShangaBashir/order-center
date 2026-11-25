import { useEffect, useRef, useState, type RefObject } from 'react';
import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import Lenis from 'lenis';

// Motion helpers for the /new landing page. gsap and lenis are only imported from the landing
// page's own lazy chunk, never from the main bundle.

gsap.registerPlugin(ScrollTrigger);
export { gsap, ScrollTrigger };

function mq(query: string): boolean {
  try {
    return window.matchMedia(query).matches;
  } catch {
    return false;
  }
}

function useMedia(query: string): boolean {
  const [on, setOn] = useState(() => (typeof window === 'undefined' ? false : mq(query)));
  useEffect(() => {
    let m: MediaQueryList;
    try {
      m = window.matchMedia(query);
    } catch {
      return;
    }
    const fn = () => setOn(m.matches);
    fn();
    m.addEventListener?.('change', fn);
    return () => m.removeEventListener?.('change', fn);
  }, [query]);
  return on;
}

export const useReducedMotion = () => useMedia('(prefers-reduced-motion: reduce)');
/** Phones and small tablets: shorter pins, vertical stacks instead of horizontal scroll. */
export const useCompact = () => useMedia('(max-width: 767px)');
/** A real mouse: magnetic buttons and the cursor glow only make sense there. */
export const useFinePointer = () => useMedia('(hover: hover) and (pointer: fine)');

let lenisInstance: Lenis | null = null;
/** Smooth-scrolls to a page position (through Lenis when it runs). */
export function scrollToY(y: number) {
  if (lenisInstance) lenisInstance.scrollTo(y, { duration: 1.4 });
  else window.scrollTo({ top: y, behavior: 'smooth' });
}

/** Lenis smooth scrolling, driven by the GSAP ticker so ScrollTrigger stays in sync. */
export function useSmoothScroll(enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    const lenis = new Lenis({ duration: 1.15, anchors: { offset: -80 }, smoothWheel: true });
    lenisInstance = lenis;
    lenis.on('scroll', ScrollTrigger.update);
    const tick = (time: number) => lenis.raf(time * 1000);
    gsap.ticker.add(tick);
    gsap.ticker.lagSmoothing(0);
    return () => {
      gsap.ticker.remove(tick);
      gsap.ticker.lagSmoothing(500, 33);
      lenis.destroy();
      lenisInstance = null;
    };
  }, [enabled]);
}

/**
 * Calls onProgress(0..1) while the element scrolls between `start` and `end`
 * (ScrollTrigger positions). Returns nothing: write to refs or styles in the callback,
 * so scrolling never re-renders React.
 */
export function useScrollProgress(
  ref: RefObject<HTMLElement>,
  onProgress: (p: number) => void,
  opts: { start?: string; end?: string; enabled?: boolean; deps?: unknown[] } = {}
) {
  const cb = useRef(onProgress);
  cb.current = onProgress;
  const { start = 'top top', end = 'bottom bottom', enabled = true, deps = [] } = opts;
  useEffect(() => {
    const el = ref.current;
    if (!el || !enabled) return;
    const st = ScrollTrigger.create({
      trigger: el,
      start,
      end,
      invalidateOnRefresh: true,
      onUpdate: (self) => cb.current(self.progress),
      onRefresh: (self) => cb.current(self.progress),
    });
    cb.current(st.progress);
    return () => st.kill();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ref, start, end, enabled, ...deps]);
}

/** True once the element is within `margin` of the viewport (used to lazy-load 3D). */
export function useNearViewport(ref: RefObject<HTMLElement>, margin = '400px'): boolean {
  const [near, setNear] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || near) return;
    if (typeof IntersectionObserver === 'undefined') {
      setNear(true);
      return;
    }
    const io = new IntersectionObserver(([e]) => e.isIntersecting && setNear(true), { rootMargin: margin });
    io.observe(el);
    return () => io.disconnect();
  }, [ref, margin, near]);
  return near;
}

/** The element follows the cursor a little while it is near (desktop mouse only). */
export function useMagnetic<T extends HTMLElement>(strength = 0.35, enabled = true) {
  const ref = useRef<T>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || !enabled) return;
    const xTo = gsap.quickTo(el, 'x', { duration: 0.6, ease: 'power3.out' });
    const yTo = gsap.quickTo(el, 'y', { duration: 0.6, ease: 'power3.out' });
    const move = (e: PointerEvent) => {
      const r = el.getBoundingClientRect();
      xTo((e.clientX - (r.left + r.width / 2)) * strength);
      yTo((e.clientY - (r.top + r.height / 2)) * strength);
    };
    const leave = () => {
      xTo(0);
      yTo(0);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerleave', leave);
    return () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerleave', leave);
      gsap.set(el, { x: 0, y: 0 });
    };
  }, [strength, enabled]);
  return ref;
}

/** Refresh every ScrollTrigger after layout changes (CMS data arrived, language, fonts). */
export function useRefreshOn(deps: unknown[]) {
  useEffect(() => {
    const t = window.setTimeout(() => ScrollTrigger.refresh(), 120);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}

export const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
/** Maps p from [a, b] to [0, 1], clamped. */
export const range = (p: number, a: number, b: number) => clamp01((p - a) / (b - a));

/** Shared scroll velocity (px/s, smoothed), read by the marquee. */
export const scrollVelocity = { v: 0 };

/**
 * One place that wires the whole page's scroll motion from data attributes, so every section
 * moves with the same Lenis + ScrollTrigger clock:
 *  - data-speed="-30"   parallax layer, moves -30%..+30% of its own height across the viewport
 *  - data-drift="1"     drifts up and scales 0.88 -> 1 -> 1.04 as it crosses the viewport
 *  - data-curtain       the section slides up over the previous one with a clip-path curtain
 *  - data-bg="#0a1122"  the page background crossfades to this colour while the section is in view
 *  - data-skew          skews slightly with fast scrolling
 * Transforms and opacity only. Nothing runs with reduced motion.
 */
export function usePageMotion(rootRef: RefObject<HTMLElement>, enabled: boolean, deps: unknown[] = []) {
  useEffect(() => {
    const root = rootRef.current;
    if (!root || !enabled) return;
    const ctx = gsap.context(() => {
      root.querySelectorAll<HTMLElement>('[data-speed]').forEach((el) => {
        const s = parseFloat(el.dataset.speed || '0');
        if (!s) return;
        const trigger = (el.closest('[data-parallax-root]') as HTMLElement) || el.parentElement || el;
        gsap.fromTo(
          el,
          { yPercent: -s },
          { yPercent: s, ease: 'none', scrollTrigger: { trigger, start: 'top bottom', end: 'bottom top', scrub: true } }
        );
      });
      root.querySelectorAll<HTMLElement>('[data-drift]').forEach((el) => {
        gsap.fromTo(
          el,
          { y: 80, scale: 0.88 },
          { y: -60, scale: 1.04, ease: 'none', scrollTrigger: { trigger: el, start: 'top bottom', end: 'bottom top', scrub: true } }
        );
      });
      root.querySelectorAll<HTMLElement>('[data-curtain]').forEach((el) => {
        const r = el.dataset.curtain === 'square' ? '0px' : '28px';
        gsap.fromTo(
          el,
          { clipPath: `inset(9% 5% 0% 5% round ${r})` },
          { clipPath: 'inset(0% 0% 0% 0% round 0px)', ease: 'none', scrollTrigger: { trigger: el, start: 'top bottom', end: 'top 25%', scrub: true } }
        );
      });
      const bgEls = root.querySelectorAll<HTMLElement>('[data-bg]');
      bgEls.forEach((el) => {
        const to = el.dataset.bg!;
        ScrollTrigger.create({
          trigger: el,
          start: 'top 55%',
          end: 'bottom 55%',
          onToggle: (self) => {
            if (self.isActive) gsap.to(root, { backgroundColor: to, duration: 0.9, ease: 'power2.out', overwrite: 'auto' });
          },
        });
      });
      const skews = gsap.utils.toArray<HTMLElement>('[data-skew]', root);
      const skewTo = skews.map((el) => gsap.quickTo(el, 'skewY', { duration: 0.5, ease: 'power3.out' }));
      let settle = 0;
      ScrollTrigger.create({
        start: 0,
        end: 'max',
        onUpdate: (self) => {
          const v = self.getVelocity();
          scrollVelocity.v = v;
          const sk = gsap.utils.clamp(-3, 3, v / -900);
          skewTo.forEach((fn) => fn(sk));
          window.clearTimeout(settle);
          settle = window.setTimeout(() => {
            scrollVelocity.v = 0;
            skewTo.forEach((fn) => fn(0));
          }, 120);
        },
      });
    }, root);
    return () => {
      ctx.revert();
      gsap.set(root, { clearProps: 'backgroundColor' });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rootRef, enabled, ...deps]);
}
