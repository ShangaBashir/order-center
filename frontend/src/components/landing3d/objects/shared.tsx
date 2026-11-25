import { Component, createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

/** Brand palette shared by every 3D object. */
export const BRAND = {
  red: '#711612',
  redBright: '#9c1f19',
  gold: '#d4af37',
  navy: '#0b1430',
  navyDeep: '#060b1c',
  white: '#f4f1ea',
} as const;

export type ObjectProps = {
  /** Section scroll progress 0..1, read every frame (preferred: no re-renders). */
  progressRef?: React.MutableRefObject<number>;
  /** Section scroll progress 0..1 (used when progressRef is not given). */
  progress?: number;
  className?: string;
  quality?: 'high' | 'low';
};

/* ------------------------------------------------------------------ */
/* Environment helpers                                                 */
/* ------------------------------------------------------------------ */

function hasWebGL(): boolean {
  try {
    const c = document.createElement('canvas');
    return !!(c.getContext('webgl2') || c.getContext('webgl'));
  } catch {
    return false;
  }
}

function isPhone(): boolean {
  try {
    return window.matchMedia('(max-width: 768px)').matches || window.matchMedia('(pointer: coarse)').matches;
  } catch {
    return false;
  }
}

function prefersReducedMotion(): boolean {
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

const clamp01 = (v: number) => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0);
export const smoothstep = (a: number, b: number, v: number) => {
  const t = clamp01((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};

/* ------------------------------------------------------------------ */
/* Progress + motion context                                           */
/* ------------------------------------------------------------------ */

type SceneCtx = {
  /** Smoothed progress 0..1, updated every frame. */
  progress: React.MutableRefObject<number>;
  /** Pointer position -1..1 (window based, so it works with pointer-events: none). */
  pointer: React.MutableRefObject<{ x: number; y: number }>;
  quality: 'high' | 'low';
  /** false when the user prefers reduced motion: idle animation is frozen. */
  animate: boolean;
};

const Ctx = createContext<SceneCtx | null>(null);

export function useScene(): SceneCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error('useScene outside ObjectCanvas');
  return c;
}

/** Elapsed time for idle animation (frozen at a nice moment under reduced motion). */
export function useIdleClock() {
  const { animate } = useScene();
  return (t: number) => (animate ? t : 1.3);
}

function ProgressDriver({
  source,
  out,
}: {
  source: () => number;
  out: React.MutableRefObject<number>;
}) {
  const first = useRef(true);
  useFrame((_, dt) => {
    const target = clamp01(source());
    if (first.current) {
      out.current = target;
      first.current = false;
      return;
    }
    // critically damped-ish follow, frame-rate independent
    const k = 1 - Math.exp(-Math.min(dt, 0.1) * 6);
    out.current += (target - out.current) * k;
    if (Math.abs(target - out.current) < 1e-4) out.current = target;
  });
  return null;
}

/** Scales its children down on narrow (portrait) canvases so nothing gets cut off. */
export function FitGroup({
  baseAspect = 1.5,
  strength = 0.85,
  children,
}: {
  baseAspect?: number;
  /** 1 = fit the width exactly; lower keeps objects bigger (edges may crop) on narrow screens. */
  strength?: number;
  children: ReactNode;
}) {
  const size = useThree((s) => s.size);
  const aspect = size.width / Math.max(1, size.height);
  const s = Math.min(1, Math.pow(aspect / baseAspect, strength));
  return <group scale={s}>{children}</group>;
}

/* ------------------------------------------------------------------ */
/* Error boundary                                                      */
/* ------------------------------------------------------------------ */

class Boundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch() {
    /* swallow: the section simply shows no 3D */
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

/* ------------------------------------------------------------------ */
/* ObjectCanvas: the shared <Canvas> wrapper                            */
/* ------------------------------------------------------------------ */

export function ObjectCanvas({
  progressRef,
  progress,
  className = '',
  quality,
  camera,
  children,
}: ObjectProps & {
  camera: { position: [number, number, number]; fov: number; near?: number; far?: number };
  children: ReactNode;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const [webgl] = useState(() => typeof window !== 'undefined' && hasWebGL());
  const [phone] = useState(() => typeof window !== 'undefined' && isPhone());
  const [animate] = useState(() => typeof window === 'undefined' || !prefersReducedMotion());
  const [visible, setVisible] = useState(true);
  const [tabVisible, setTabVisible] = useState(true);

  const q: 'high' | 'low' = quality ?? (phone ? 'low' : 'high');

  // latest prop value, read inside the render loop without re-rendering the scene
  const propProgress = useRef(progress ?? 0);
  propProgress.current = progress ?? 0;
  const smoothed = useRef(0);
  const pointer = useRef({ x: 0, y: 0 });

  useEffect(() => {
    const el = wrap.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(([e]) => setVisible(e.isIntersecting), { rootMargin: '120px' });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    const onVis = () => setTabVisible(document.visibilityState !== 'hidden');
    const onMove = (e: PointerEvent) => {
      pointer.current.x = (e.clientX / Math.max(1, window.innerWidth)) * 2 - 1;
      pointer.current.y = -((e.clientY / Math.max(1, window.innerHeight)) * 2 - 1);
    };
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('pointermove', onMove, { passive: true });
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('pointermove', onMove);
    };
  }, []);

  const ctx = useMemo<SceneCtx>(() => ({ progress: smoothed, pointer, quality: q, animate }), [q, animate]);
  const source = useMemo(
    () => () => (progressRef ? progressRef.current : propProgress.current),
    [progressRef],
  );

  if (!webgl) return null;
  const running = visible && tabVisible;

  return (
    <div ref={wrap} className={`absolute inset-0 ${className}`} style={{ pointerEvents: 'none' }}>
      <Boundary>
        <Canvas
          frameloop={running ? 'always' : 'never'}
          dpr={[1, phone ? 1.25 : 1.5]}
          gl={{ antialias: q === 'high', alpha: true, powerPreference: 'high-performance', preserveDrawingBuffer: false }}
          camera={{ near: 0.1, far: 200, ...camera }}
          style={{ position: 'absolute', inset: 0, background: 'transparent' }}
          onCreated={({ gl }) => {
            gl.setClearColor(0x000000, 0);
            gl.toneMapping = THREE.ACESFilmicToneMapping;
            gl.toneMappingExposure = 1.05;
          }}
        >
          <Ctx.Provider value={ctx}>
            <ProgressDriver source={source} out={smoothed} />
            <Boundary>{children}</Boundary>
          </Ctx.Provider>
        </Canvas>
      </Boundary>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Real company logo (/logo.png) as textures                            */
/* ------------------------------------------------------------------ */

export type LogoTextures = {
  /** The original logo (red wordmark in a light grey circle). For light surfaces. */
  original: THREE.Texture;
  /** Wordmark only, tinted gold, transparent background. For dark / red surfaces. */
  gold: THREE.Texture;
  /** Wordmark only, tinted white, transparent background. For dark / red surfaces. */
  white: THREE.Texture;
  /** Wordmark only, in the logo's own red, transparent background. For white surfaces. */
  red: THREE.Texture;
  /** width / height of the cropped wordmark textures. */
  wordAspect: number;
};

let logoPromise: Promise<LogoTextures> | null = null;

function loadLogo(): Promise<LogoTextures> {
  if (logoPromise) return logoPromise;
  logoPromise = new Promise<LogoTextures>((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      try {
        const W = img.naturalWidth || 800;
        const H = img.naturalHeight || 800;
        const src = document.createElement('canvas');
        src.width = W;
        src.height = H;
        const sctx = src.getContext('2d', { willReadFrequently: true })!;
        sctx.drawImage(img, 0, 0);
        const data = sctx.getImageData(0, 0, W, H);
        const d = data.data;

        // mask = how "red ink" a pixel is (grey circle and white corners -> 0)
        const mask = new Float32Array(W * H);
        let minX = W, minY = H, maxX = 0, maxY = 0;
        for (let i = 0; i < W * H; i++) {
          const r = d[i * 4], g = d[i * 4 + 1], b = d[i * 4 + 2], a = d[i * 4 + 3] / 255;
          const ink = Math.min(1, Math.max(0, (r - (g + b) / 2 - 18) / 70)) * a;
          // anti-aliased edges against the grey circle: also use darkness
          const dark = Math.min(1, Math.max(0, (215 - (r + g + b) / 3) / 120)) * a;
          const m = Math.max(ink, dark * 0.95);
          mask[i] = m;
          if (m > 0.35) {
            const x = i % W, y = (i / W) | 0;
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
          }
        }
        if (maxX <= minX) { minX = 0; minY = 0; maxX = W - 1; maxY = H - 1; }
        const pad = Math.round(W * 0.02);
        minX = Math.max(0, minX - pad); minY = Math.max(0, minY - pad);
        maxX = Math.min(W - 1, maxX + pad); maxY = Math.min(H - 1, maxY + pad);
        const cw = maxX - minX + 1, ch = maxY - minY + 1;

        const tinted = (hex: string) => {
          const c = new THREE.Color(hex);
          const cv = document.createElement('canvas');
          cv.width = cw;
          cv.height = ch;
          const cx = cv.getContext('2d')!;
          const out = cx.createImageData(cw, ch);
          for (let y = 0; y < ch; y++) {
            for (let x = 0; x < cw; x++) {
              const si = (y + minY) * W + (x + minX);
              const oi = (y * cw + x) * 4;
              out.data[oi] = Math.round(c.r * 255);
              out.data[oi + 1] = Math.round(c.g * 255);
              out.data[oi + 2] = Math.round(c.b * 255);
              out.data[oi + 3] = Math.round(mask[si] * 255);
            }
          }
          cx.putImageData(out, 0, 0);
          const t = new THREE.CanvasTexture(cv);
          t.colorSpace = THREE.SRGBColorSpace;
          t.anisotropy = 4;
          return t;
        };

        const original = new THREE.CanvasTexture(src);
        original.colorSpace = THREE.SRGBColorSpace;
        original.anisotropy = 4;
        resolve({ original, gold: tinted(BRAND.gold), white: tinted('#ffffff'), red: tinted('#7a1416'), wordAspect: cw / ch });
      } catch (e) {
        reject(e);
      }
    };
    img.onerror = () => {
      logoPromise = null;
      reject(new Error('logo failed to load'));
    };
    img.src = '/logo.png';
  });
  return logoPromise;
}

/** The real company logo as textures; null until loaded (or if it fails — then no logo is drawn). */
export function useLogo(): LogoTextures | null {
  const [logo, setLogo] = useState<LogoTextures | null>(null);
  const invalidate = useThree((s) => s.invalidate);
  useEffect(() => {
    let alive = true;
    loadLogo()
      .then((l) => {
        if (alive) {
          setLogo(l);
          invalidate();
        }
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [invalidate]);
  return logo;
}

/** Simple round soft-dot point material (for particles, dots, contrails). */
export function makeDotMaterial(color: string, size: number, opacity = 1, additive = true) {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    uniforms: {
      uColor: { value: new THREE.Color(color) },
      uSize: { value: size },
      uOpacity: { value: opacity },
      uScale: { value: 1 },
    },
    vertexShader: /* glsl */ `
      attribute float aAlpha;
      attribute float aSize;
      varying float vAlpha;
      uniform float uSize;
      uniform float uScale;
      void main() {
        vAlpha = aAlpha;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = uSize * aSize * uScale / -mv.z;
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uOpacity;
      varying float vAlpha;
      void main() {
        float d = length(gl_PointCoord - 0.5);
        float a = smoothstep(0.5, 0.0, d);
        gl_FragColor = vec4(uColor, a * vAlpha * uOpacity);
        #include <colorspace_fragment>
      }
    `,
  });
}

/** Keeps uScale in sync with the drawing-buffer height so point sizes look the same at any DPR. */
export function usePointScale(mat: THREE.ShaderMaterial) {
  const size = useThree((s) => s.size);
  const dpr = useThree((s) => s.viewport.dpr);
  useEffect(() => {
    mat.uniforms.uScale.value = (size.height * dpr) / 800;
  }, [mat, size.height, dpr]);
}

/** Procedural studio reflections (no downloaded HDR). */
export function StudioEnv({ intensity = 0.6 }: { intensity?: number }) {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  useEffect(() => {
    const pmrem = new THREE.PMREMGenerator(gl);
    const room = new RoomEnvironment();
    const rt = pmrem.fromScene(room, 0.04);
    scene.environment = rt.texture;
    (scene as THREE.Scene & { environmentIntensity?: number }).environmentIntensity = intensity;
    return () => {
      scene.environment = null;
      rt.dispose();
      pmrem.dispose();
      room.traverse((o) => {
        const m = o as THREE.Mesh;
        m.geometry?.dispose?.();
      });
    };
  }, [gl, scene, intensity]);
  return null;
}

/** Deterministic pseudo random generator (stable layouts between renders). */
export function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
