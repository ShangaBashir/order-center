import { Component, lazy, Suspense, useEffect, useRef, useState, type MutableRefObject, type ReactNode } from 'react';
import Hero3DFallback from './Hero3DFallback';
import { hasWebGL } from './webglSupport';

/**
 * Real-time 3D night-road hero (Order Center semi-truck).
 *
 * - Fills its parent (absolute inset-0). The parent must be position: relative.
 * - The three.js code is a separate lazy chunk, fetched only when this renders.
 * - Shows <Hero3DFallback> while loading, when WebGL is missing, or on any error.
 * - Pauses rendering when scrolled off-screen or when the tab is hidden.
 * - prefers-reduced-motion: renders one still frame, no animation.
 * - quality: 'high' (reflections, rain, more lights, DPR up to 1.5) or 'low'
 *   (no reflector, fewer lights, DPR <= 1.25). Default: auto (low on small/touch screens).
 * - Scroll story: pass `progressRef` (preferred, read every frame, no re-renders) or
 *   `progress` (0..1 through a pinned hero). 0-0.15 intro view, 0.15-0.65 full 360 orbit,
 *   0.65-0.85 gantry crane lifts the container, 0.85-1 it flies away and the view fades
 *   to `fadeColor`. With neither prop it stays on the intro view (idle drift).
 */

const loadScene = () => import('./scene/NightRoadScene');
const NightRoadScene = lazy(loadScene);

/** The 3D code (three.js, ~220 KB gzip) is only fetched and built once the page has loaded and
 *  the main thread is idle, so on slow phones the text, fonts and the still picture get the
 *  bandwidth and CPU first (good LCP, no blocked first paint); the canvas then fades in over the
 *  same-size picture (no layout shift). */
function useStartWhenIdle(): boolean {
  const [go, setGo] = useState(false);
  useEffect(() => {
    let idle = 0;
    let timer = 0;
    const w = window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number; cancelIdleCallback?: (id: number) => void };
    const kick = () => {
      if (w.requestIdleCallback) idle = w.requestIdleCallback(() => setGo(true), { timeout: 1500 });
      else timer = window.setTimeout(() => setGo(true), 300);
    };
    if (document.readyState === 'complete') kick();
    else window.addEventListener('load', kick, { once: true });
    return () => {
      window.removeEventListener('load', kick);
      if (idle && w.cancelIdleCallback) w.cancelIdleCallback(idle);
      window.clearTimeout(timer);
    };
  }, []);
  return go;
}

export type Hero3DSceneProps = {
  /** shown while the 3D scene loads (default: the drawn still) */
  loading?: ReactNode;
  className?: string;
  quality?: 'high' | 'low';
  dir?: 'ltr' | 'rtl';
  /** scroll progress 0..1 through the pinned hero */
  progress?: number;
  /** preferred over `progress`: a ref the page updates on scroll (no React re-renders) */
  progressRef?: MutableRefObject<number>;
  /** colour faded to at the very end of the story (the next section's background) */
  fadeColor?: string;
};

const fadeOf = (p: number) => {
  const x = Math.min(1, Math.max(0, (p - 0.96) / 0.04));
  return x * x * (3 - 2 * x);
};

function autoQuality(): 'high' | 'low' {
  try {
    const small = window.matchMedia('(max-width: 768px)').matches;
    const coarse = window.matchMedia('(pointer: coarse)').matches;
    const lowMem = typeof (navigator as Navigator & { deviceMemory?: number }).deviceMemory === 'number' && (navigator as Navigator & { deviceMemory?: number }).deviceMemory! < 4;
    return small || coarse || lowMem ? 'low' : 'high';
  } catch {
    return 'low';
  }
}

function usePrefersReducedMotion() {
  const [reduced, setReduced] = useState(() => {
    try {
      return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    } catch {
      return false;
    }
  });
  useEffect(() => {
    let mq: MediaQueryList;
    try {
      mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    } catch {
      return;
    }
    const on = () => setReduced(mq.matches);
    mq.addEventListener?.('change', on);
    return () => mq.removeEventListener?.('change', on);
  }, []);
  return reduced;
}

class SceneBoundary extends Component<{ onError: () => void; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch() {
    this.props.onError();
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

export default function Hero3DScene({ className = '', quality, dir = 'ltr', progress, progressRef, fadeColor = '#05070d', loading }: Hero3DSceneProps) {
  // one ref the scene reads every frame: the page's ref, or one fed from the `progress` prop
  const ownProgress = useRef(progress ?? 0);
  ownProgress.current = progress ?? 0;
  const pRef = progressRef ?? ownProgress;
  const fade = useRef<HTMLDivElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const [webgl] = useState(() => (typeof window === 'undefined' ? false : hasWebGL()));
  const [q] = useState<'high' | 'low'>(() => quality ?? (typeof window === 'undefined' ? 'low' : autoQuality()));
  const reduced = usePrefersReducedMotion();
  const [failed, setFailed] = useState(false);
  const [ready, setReady] = useState(false);
  // keep the static picture under the canvas until the fade-in has finished
  const [fallbackGone, setFallbackGone] = useState(false);
  const [onScreen, setOnScreen] = useState(true);
  const [tabVisible, setTabVisible] = useState(() => typeof document === 'undefined' || document.visibilityState !== 'hidden');

  const started = useStartWhenIdle();
  // far below the hero (two screens away) the canvas is unmounted to free its WebGL context
  const [near, setNear] = useState(true);
  // Unmounting the canvas forces its WebGL context lost, which NightRoadScene reports as a failure;
  // each mount gets a number so a loss from an old, intentionally unmounted canvas is ignored.
  const mountGen = useRef(0);
  useEffect(() => {
    const el = wrap.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(([e]) => setOnScreen(e.isIntersecting), { threshold: 0 });
    const enter = new IntersectionObserver(([e]) => e.isIntersecting && setNear(true), { rootMargin: '100% 0px' });
    const leave = new IntersectionObserver(
      ([e]) => {
        if (e.isIntersecting) return;
        mountGen.current++;
        setNear(false);
      },
      { rootMargin: '200% 0px' }
    );
    io.observe(el);
    enter.observe(el);
    leave.observe(el);
    return () => {
      io.disconnect();
      enter.disconnect();
      leave.disconnect();
    };
  }, []);
  useEffect(() => {
    if (near) return;
    setReady(false);
    setFallbackGone(false);
  }, [near]);
  useEffect(() => {
    const on = () => setTabVisible(document.visibilityState !== 'hidden');
    document.addEventListener('visibilitychange', on);
    return () => document.removeEventListener('visibilitychange', on);
  }, []);

  // navy fade at the end of the story (cheap rAF loop, only while visible)
  useEffect(() => {
    if (!onScreen || !tabVisible) return;
    let id = 0;
    let last = -1;
    const tick = () => {
      const f = fadeOf(pRef.current || 0);
      if (fade.current && Math.abs(f - last) > 0.002) {
        fade.current.style.opacity = String(f);
        last = f;
      }
      id = requestAnimationFrame(tick);
    };
    id = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(id);
  }, [onScreen, tabVisible, pRef]);

  const show3D = webgl && !failed && started && near;
  const failFor = (gen: number) => () => {
    if (gen === mountGen.current) setFailed(true);
  };
  const quality2 = quality ?? q;
  useEffect(() => {
    if (!ready) return;
    const t = window.setTimeout(() => setFallbackGone(true), 800);
    return () => window.clearTimeout(t);
  }, [ready]);

  return (
    <div ref={wrap} className={`absolute inset-0 overflow-hidden ${className}`} style={{ background: '#05060a' }}>
      {!show3D ? <Hero3DFallback dir={dir} /> : !fallbackGone && (loading ?? <Hero3DFallback dir={dir} />)}
      {show3D && (
        <SceneBoundary onError={() => setFailed(true)}>
          <Suspense fallback={null}>
            <div className="absolute inset-0" style={{ opacity: ready ? 1 : 0, transition: 'opacity 700ms ease' }}>
              <NightRoadScene
                quality={quality2}
                dir={dir}
                running={onScreen && tabVisible}
                animate={!reduced}
                progressRef={pRef}
                onReady={() => setReady(true)}
                onFail={failFor(mountGen.current)}
              />
            </div>
          </Suspense>
        </SceneBoundary>
      )}
      <div ref={fade} className="pointer-events-none absolute inset-0" style={{ background: fadeColor, opacity: 0 }} />
    </div>
  );
}
