import { Component, lazy, Suspense, useEffect, useRef, useState, type MutableRefObject, type ReactNode } from 'react';

/**
 * "Like a real flight": a scroll-driven cinematic 3D journey of an Order Center
 * cargo jet, from a dusk airport to a front door in Sulaymaniyah.
 *
 * - Fills its parent (absolute inset-0); the parent must be position: relative.
 * - Driven only by progress 0..1 (progressRef for per-frame updates without React
 *   renders, or the progress prop); progress is damped inside. Progress is the
 *   page's: six equal stages, stage = floor(progress * 6), matching the captions.
 * - Stages (onStage): 0 airport, 1 takeoff, 2 above the clouds, 3 over the world,
 *   4 night landing in Sulaymaniyah, 5 delivery.
 * - labels: optional texts drawn in 3D, e.g. { destination: 'سلێمانی' } on the globe.
 * - three.js is a separate lazy chunk. Pauses when off-screen or the tab is hidden.
 * - prefers-reduced-motion: still key frames per stage, no camera shake.
 * - quality 'low' (auto on phones): fewer clouds/lights, no AA, DPR <= 1.25.
 * - Uses /models/plane.glb and /models/truck.glb when present, procedural otherwise.
 */

const FlightScene = lazy(() => import('./FlightScene'));

export type FlightJourney3DProps = {
  progressRef?: MutableRefObject<number>;
  progress?: number;
  className?: string;
  quality?: 'high' | 'low';
  dir?: 'ltr' | 'rtl';
  labels?: { [stage: string]: string };
  onStage?: (i: number) => void;
};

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
    const mem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
    return small || coarse || (typeof mem === 'number' && mem < 4) ? 'low' : 'high';
  } catch {
    return 'low';
  }
}

function useReducedMotion() {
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

class Boundary extends Component<{ onError: () => void; children: ReactNode }, { failed: boolean }> {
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

/** Static picture while loading / without WebGL: a dusk sky over a runway. */
function Fallback() {
  return (
    <div
      className="absolute inset-0"
      aria-hidden
      style={{
        background:
          'radial-gradient(120% 60% at 60% 70%, rgba(255,150,80,0.55) 0%, rgba(140,60,70,0.35) 35%, rgba(5,7,13,0) 70%), linear-gradient(180deg, #0a1122 0%, #2a1f3a 55%, #6b3a32 72%, #05070d 74%, #05070d 100%)',
      }}
    />
  );
}

export default function FlightJourney3D({ progressRef, progress, className = '', quality, dir = 'ltr', labels, onStage }: FlightJourney3DProps) {
  const wrap = useRef<HTMLDivElement>(null);
  const fadeRef = useRef<HTMLDivElement>(null);
  const [webgl] = useState(() => (typeof window === 'undefined' ? false : hasWebGL()));
  const [autoQ] = useState<'high' | 'low'>(() => (typeof window === 'undefined' ? 'low' : autoQuality()));
  const reduced = useReducedMotion();
  const [failed, setFailed] = useState(false);
  const [ready, setReady] = useState(false);
  const [onScreen, setOnScreen] = useState(true);
  const [tabVisible, setTabVisible] = useState(() => typeof document === 'undefined' || document.visibilityState !== 'hidden');
  const stageCb = useRef(onStage);
  stageCb.current = onStage;

  useEffect(() => {
    const el = wrap.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(([e]) => setOnScreen(e.isIntersecting), { rootMargin: '200px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  useEffect(() => {
    const on = () => setTabVisible(document.visibilityState !== 'hidden');
    document.addEventListener('visibilitychange', on);
    return () => document.removeEventListener('visibilitychange', on);
  }, []);

  const show3D = webgl && !failed;
  return (
    <div ref={wrap} className={`absolute inset-0 overflow-hidden ${className}`} style={{ background: '#05070d' }}>
      {(!show3D || !ready) && <Fallback />}
      {show3D && (
        <Boundary onError={() => setFailed(true)}>
          <Suspense fallback={null}>
            <div className="absolute inset-0" style={{ opacity: ready ? 1 : 0, transition: 'opacity 600ms ease' }}>
              <FlightScene
                progressRef={progressRef}
                progress={progress}
                quality={quality ?? autoQ}
                dir={dir}
                reduced={reduced}
                running={onScreen && tabVisible}
                labels={labels}
                onStage={(i) => stageCb.current?.(i)}
                onReady={() => setReady(true)}
                fadeRef={fadeRef}
              />
            </div>
          </Suspense>
        </Boundary>
      )}
      <div ref={fadeRef} className="pointer-events-none absolute inset-0" style={{ opacity: 0, background: '#05070d' }} />
    </div>
  );
}
