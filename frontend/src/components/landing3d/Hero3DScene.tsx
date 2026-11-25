import { Component, lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react';
import Hero3DFallback from './Hero3DFallback';

/**
 * Real-time 3D night-road hero (Order Center semi-truck).
 *
 * - Fills its parent (absolute inset-0). The parent must be position: relative.
 * - The three.js code is a separate lazy chunk, fetched only when this renders.
 * - Shows <Hero3DFallback> while loading, when WebGL is missing, or on any error.
 * - Pauses rendering when scrolled off-screen or when the tab is hidden.
 * - prefers-reduced-motion: renders one still frame, no animation.
 * - quality: 'high' (reflections, rain, more lights, DPR up to 1.5) or 'low'
 *   (no reflector, fewer lights, DPR 1). Default: auto (low on small/touch screens).
 */

const NightRoadScene = lazy(() => import('./scene/NightRoadScene'));

export type Hero3DSceneProps = { className?: string; quality?: 'high' | 'low'; dir?: 'ltr' | 'rtl' };

function hasWebGL(): boolean {
  try {
    const c = document.createElement('canvas');
    return !!(c.getContext('webgl2') || c.getContext('webgl'));
  } catch {
    return false;
  }
}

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

export default function Hero3DScene({ className = '', quality, dir = 'ltr' }: Hero3DSceneProps) {
  const wrap = useRef<HTMLDivElement>(null);
  const [webgl] = useState(() => (typeof window === 'undefined' ? false : hasWebGL()));
  const [q] = useState<'high' | 'low'>(() => quality ?? (typeof window === 'undefined' ? 'low' : autoQuality()));
  const reduced = usePrefersReducedMotion();
  const [failed, setFailed] = useState(false);
  const [ready, setReady] = useState(false);
  const [onScreen, setOnScreen] = useState(true);
  const [tabVisible, setTabVisible] = useState(() => typeof document === 'undefined' || document.visibilityState !== 'hidden');

  useEffect(() => {
    const el = wrap.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(([e]) => setOnScreen(e.isIntersecting), { threshold: 0 });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  useEffect(() => {
    const on = () => setTabVisible(document.visibilityState !== 'hidden');
    document.addEventListener('visibilitychange', on);
    return () => document.removeEventListener('visibilitychange', on);
  }, []);

  const show3D = webgl && !failed;
  const quality2 = quality ?? q;
  // keep the static picture under the canvas until the fade-in has finished
  const [fallbackGone, setFallbackGone] = useState(false);
  useEffect(() => {
    if (!ready) return;
    const t = window.setTimeout(() => setFallbackGone(true), 800);
    return () => window.clearTimeout(t);
  }, [ready]);

  return (
    <div ref={wrap} className={`absolute inset-0 overflow-hidden ${className}`} style={{ background: '#05060a' }}>
      {(!show3D || !fallbackGone) && <Hero3DFallback dir={dir} />}
      {show3D && (
        <SceneBoundary onError={() => setFailed(true)}>
          <Suspense fallback={null}>
            <div className="absolute inset-0" style={{ opacity: ready ? 1 : 0, transition: 'opacity 700ms ease' }}>
              <NightRoadScene
                quality={quality2}
                dir={dir}
                running={onScreen && tabVisible}
                animate={!reduced}
                onReady={() => setReady(true)}
                onFail={() => setFailed(true)}
              />
            </div>
          </Suspense>
        </SceneBoundary>
      )}
    </div>
  );
}
