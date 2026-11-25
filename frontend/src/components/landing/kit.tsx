import React, { Component, Suspense, lazy, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { SkelBox } from './Skeleton';
import { hasWebGL } from '../landing3d/webglSupport';
import { gsap, useFinePointer, useMagnetic, useReducedMotion } from './motion';

// Small building blocks shared by the landing sections.

/** Adds .is-in once the element enters the viewport (for CSS word / clip-path reveals). */
export function useInView<T extends HTMLElement>(threshold = 0.2): [RefObject<T>, boolean] {
  const ref = useRef<T>(null);
  const [inView, setInView] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (typeof IntersectionObserver === 'undefined') {
      setInView(true);
      return;
    }
    const io = new IntersectionObserver(
      ([e]) => {
        if (e.isIntersecting) {
          setInView(true);
          io.disconnect();
        }
      },
      { threshold, rootMargin: '0px 0px -8% 0px' }
    );
    io.observe(el);
    return () => io.disconnect();
  }, [threshold]);
  return [ref, inView];
}

/** Splits text into words that rise out of a mask one after another. */
export function Words({ text, base = 0, step = 70, className = '' }: { text: string; base?: number; step?: number; className?: string }) {
  const words = text.split(/\s+/).filter(Boolean);
  return (
    <>
      {words.map((w, i) => (
        <React.Fragment key={i}>
          <span className={`ln-word ${className}`}>
            <span className="ln-word-in" style={{ transitionDelay: `${base + i * step}ms`, animationDelay: `${base + i * step}ms` }}>
              {w}
            </span>
          </span>
          {i < words.length - 1 ? ' ' : null}
        </React.Fragment>
      ))}
    </>
  );
}

/** A heading whose words rise in when it scrolls into view. */
export function RevealHeading({
  as: Tag = 'h2',
  lines,
  className = '',
  goldLast = false,
}: {
  as?: 'h1' | 'h2' | 'h3';
  lines: string[];
  className?: string;
  goldLast?: boolean;
}) {
  const [ref, inView] = useInView<HTMLHeadingElement>(0.25);
  let count = 0;
  return React.createElement(
    Tag,
    { ref, className: `ln-display ln-split ${inView ? 'is-in' : ''} ${className}` },
    lines.map((l, i) => {
      const base = count * 60;
      count += l.split(/\s+/).length;
      return (
        <span key={i} className={`block ${goldLast && i === lines.length - 1 ? 'ln-gold-words' : ''}`}>
          <Words text={l} base={base} step={60} />
        </span>
      );
    })
  );
}

/** Gold eyebrow line + label. */
export function Eyebrow({ children, className = '' }: { children: ReactNode; className?: string }) {
  const [ref, inView] = useInView<HTMLParagraphElement>(0.3);
  return (
    <p ref={ref} className={`ln-eyebrow ${inView ? 'is-in' : ''} ${className}`}>
      <span className="ln-eyebrow-line" aria-hidden />
      {children}
    </p>
  );
}

/** Clip-path reveal (wipes open from the reading-start side). The observed box is the
 *  unclipped outer element: Chrome's IntersectionObserver ignores fully clipped targets. */
export function ClipReveal({ children, className = '', delay = 0 }: { children: ReactNode; className?: string; delay?: number }) {
  const [ref, inView] = useInView<HTMLDivElement>(0.15);
  return (
    <div ref={ref} className={`ln-clip-outer ${className}`}>
      <div className={`ln-clip ${inView ? 'is-in' : ''}`} style={{ transitionDelay: `${delay}ms` }}>
        {children}
      </div>
    </div>
  );
}

/** Counts a CMS value such as "12,500+" or "98%" up from zero when it enters the view. */
export function CountUp({ value }: { value: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const reduced = useReducedMotion();
  const parts = useMemo(() => {
    const m = value.match(/^(\D*?)(\d[\d,]*(?:\.\d+)?)(.*)$/);
    if (!m) return null;
    const raw = m[2];
    const decimals = raw.includes('.') ? raw.split('.')[1].length : 0;
    return { pre: m[1], num: parseFloat(raw.replace(/,/g, '')), post: m[3], commas: raw.includes(','), decimals };
  }, [value]);

  useEffect(() => {
    const el = ref.current;
    if (!el || !parts || reduced || typeof IntersectionObserver === 'undefined') return;
    const fmt = (n: number) => {
      const s = parts.decimals ? n.toFixed(parts.decimals) : Math.round(n).toString();
      const withCommas = parts.commas ? s.replace(/\B(?=(\d{3})+(?!\d))/g, ',') : s;
      return `${parts.pre}${withCommas}${parts.post}`;
    };
    el.textContent = fmt(0);
    const obj = { n: 0 };
    let tween: gsap.core.Tween | null = null;
    const io = new IntersectionObserver(
      ([e]) => {
        if (!e.isIntersecting) return;
        io.disconnect();
        tween = gsap.to(obj, { n: parts.num, duration: 2.2, ease: 'power3.out', onUpdate: () => (el.textContent = fmt(obj.n)) });
      },
      { threshold: 0.4 }
    );
    io.observe((el.closest('.ln-clip-outer') as HTMLElement) || el);
    return () => {
      io.disconnect();
      tween?.kill();
      el.textContent = value;
    };
  }, [parts, reduced, value]);

  return (
    <bdi dir="ltr" ref={ref}>
      {value}
    </bdi>
  );
}

/** A link that drifts toward the cursor (desktop mouse only). */
export function Magnetic({
  children,
  strength = 0.3,
  className = '',
  ...rest
}: React.AnchorHTMLAttributes<HTMLAnchorElement> & { strength?: number }) {
  const fine = useFinePointer();
  const reduced = useReducedMotion();
  const ref = useMagnetic<HTMLAnchorElement>(strength, fine && !reduced);
  return (
    <a ref={ref} className={className} {...rest}>
      {children}
    </a>
  );
}

/** Soft gold glow that follows the mouse across the page (desktop only). */
export function CursorGlow() {
  const fine = useFinePointer();
  const reduced = useReducedMotion();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || !fine || reduced) return;
    const xTo = gsap.quickTo(el, 'x', { duration: 0.9, ease: 'power3.out' });
    const yTo = gsap.quickTo(el, 'y', { duration: 0.9, ease: 'power3.out' });
    const move = (e: PointerEvent) => {
      el.style.opacity = '1';
      xTo(e.clientX);
      yTo(e.clientY);
    };
    window.addEventListener('pointermove', move, { passive: true });
    return () => window.removeEventListener('pointermove', move);
  }, [fine, reduced]);
  if (!fine || reduced) return null;
  return <div ref={ref} className="ln-cursor-glow" aria-hidden />;
}

// ── Lazy 3D objects ──────────────────────────────────────────────────────────────────
// The objects live in landing3d/objects/ (built separately). They are found with
// import.meta.glob so the page still builds when one is missing (that section then hides).
export type ObjectName = 'CargoPlane3D' | 'ContainerShip3D' | 'ParcelStorm3D' | 'RouteGlobe3D' | 'FlightJourney3D' | 'LogisticsWorld3D' | 'DeliveryTruck3D';
export type ObjectProps = {
  progressRef?: React.MutableRefObject<number>;
  progress?: number;
  className?: string;
  quality?: 'high' | 'low';
  dir?: 'ltr' | 'rtl';
  labels?: string[] | Record<string, string>;
  onStage?: (i: number) => void;
  zone?: string;
  onZoneChange?: (z: string) => void;
  onHotspot?: (id: string) => void;
};

const objectLoaders = {
  ...import.meta.glob<{ default: React.ComponentType<ObjectProps> }>('../landing3d/objects/*.tsx'),
  ...import.meta.glob<{ default: React.ComponentType<ObjectProps> }>('../landing3d/journey/FlightJourney3D.tsx'),
  ...import.meta.glob<{ default: React.ComponentType<ObjectProps> }>('../landing3d/world/LogisticsWorld3D.tsx'),
};
const lazyCache = new Map<string, React.LazyExoticComponent<React.ComponentType<ObjectProps>>>();
/** True when that 3D component's file exists in this build (sections whose 3D is not merged yet are hidden). */
export function hasObject(name: ObjectName) {
  return Boolean(objectLoaders[`../landing3d/objects/${name}.tsx`] || objectLoaders[`../landing3d/journey/${name}.tsx`] || objectLoaders[`../landing3d/world/${name}.tsx`]);
}

function lazyObject(name: ObjectName) {
  const loader = objectLoaders[`../landing3d/objects/${name}.tsx`] || objectLoaders[`../landing3d/journey/${name}.tsx`] || objectLoaders[`../landing3d/world/${name}.tsx`];
  if (!loader) return null;
  if (!lazyCache.has(name)) lazyCache.set(name, lazy(loader));
  return lazyCache.get(name)!;
}

class Boundary extends Component<{ onFail: () => void; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch() {
    this.props.onFail();
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}


/** True when this 3D object exists in the build and the browser has WebGL. Sections whose
 *  3D is not available do not render at all (no empty boxes, no drawn stand-ins). */
export function objectAvailable(name: ObjectName): boolean {
  return typeof window !== 'undefined' && !!lazyObject(name) && hasWebGL();
}

/** Tracks whether a 3D object is usable: false when missing, without WebGL, or after it failed. */
export function useObjectAvailable(name: ObjectName): [boolean, () => void] {
  const [failed, setFailed] = useState(false);
  return [!failed && objectAvailable(name), () => setFailed(true)];
}

/** Mount window for 3D canvases, with hysteresis: true once the box comes within one screen
 *  of the viewport (so the scene is built before it is seen), false again when it is more than
 *  two screens away, which unmounts the canvas and releases its WebGL context and GPU memory.
 *  Keeps the page at a few live contexts instead of one per section scrolled past. */
function useMountedNear(ref: RefObject<HTMLElement>): boolean {
  const [near, setNear] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (typeof IntersectionObserver === 'undefined') {
      setNear(true);
      return;
    }
    const enter = new IntersectionObserver(([e]) => e.isIntersecting && setNear(true), { rootMargin: '100% 0px' });
    const leave = new IntersectionObserver(([e]) => !e.isIntersecting && setNear(false), { rootMargin: '200% 0px' });
    enter.observe(el);
    leave.observe(el);
    return () => {
      enter.disconnect();
      leave.disconnect();
    };
  }, [ref]);
  return near;
}

/** Renders a 3D object only when it is near the viewport, with a subtle shimmer while it loads.
 *  Renders nothing when the object is missing or fails (onFail tells the section). */
export function Object3D({
  name,
  progressRef,
  quality,
  className = '',
  dir,
  labels,
  extra,
  onFail,
  tone = 'dark',
}: {
  name: ObjectName;
  progressRef?: React.MutableRefObject<number>;
  quality?: 'high' | 'low';
  className?: string;
  dir?: 'ltr' | 'rtl';
  labels?: string[] | Record<string, string>;
  /** Further props for that object (e.g. zone and callbacks for LogisticsWorld3D). */
  extra?: Partial<ObjectProps>;
  onFail?: () => void;
  /** skeleton colours while loading: the night sections or the daylight world */
  tone?: 'dark' | 'light';
}) {
  const box = useRef<HTMLDivElement>(null);
  const near = useMountedNear(box);
  const Comp = objectAvailable(name) ? lazyObject(name) : null;
  const [failed, setFailed] = useState(false);
  if (!Comp || failed) return null;
  const shimmer = <SkelBox tone={tone} />;
  return (
    // "relative absolute" would let Tailwind's order pick relative and collapse the box to 0 px high
    <div ref={box} className={`${/\b(absolute|fixed)\b/.test(className) ? '' : 'relative '}${className}`} aria-hidden>
      {near ? (
        <Boundary
          onFail={() => {
            setFailed(true);
            onFail?.();
          }}
        >
          <Suspense fallback={shimmer}>
            <Comp progressRef={progressRef} quality={quality} dir={dir} labels={labels} {...extra} className="absolute inset-0 h-full w-full" />
          </Suspense>
        </Boundary>
      ) : (
        shimmer
      )}
    </div>
  );
}
