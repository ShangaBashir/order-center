import { Component, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentType, type ReactNode } from 'react';
import * as THREE from 'three';
import { RoundedBox } from '@react-three/drei';
import type { ThreeElements } from '@react-three/fiber';

/* ------------------------------------------------------------------ */
/* Palette + materials                                                 */
/* ------------------------------------------------------------------ */

export const C = {
  white: '#f7f7f5',
  offWhite: '#eceae6',
  light: '#dcdcd8',
  grey: '#b9bbbd',
  mid: '#8c9094',
  dark: '#4a4f55',
  asphalt: '#5d6166',
  asphaltLight: '#7a7e83',
  concrete: '#d3d1cc',
  red: '#711612',
  redBright: '#9a201a',
  gold: '#d4af37',
  glass: '#9fb7c8',
  glassDark: '#5f7d92',
  warm: '#ffd9a0',
  mint: '#9ed8bf',
  mintDark: '#6fbf9e',
  trunk: '#a08a74',
  grass: '#d9eadf',
  water: '#8fbfd3',
  cardboard: '#c9a06a',
  cardboardLight: '#d8b582',
  black: '#2a2d31',
} as const;

export type Quality = 'high' | 'low';
export type AssetProps = ThreeElements['group'] & { quality?: Quality };

const matCache = new Map<string, THREE.MeshStandardMaterial>();
/** Shared soft matte material (cached per colour + options; never disposed). */
export function mat(color: string, opts: { rough?: number; metal?: number; emissive?: string; ei?: number; opacity?: number } = {}) {
  const key = `${color}|${opts.rough ?? 0.8}|${opts.metal ?? 0}|${opts.emissive ?? ''}|${opts.ei ?? 0}|${opts.opacity ?? 1}`;
  let m = matCache.get(key);
  if (!m) {
    m = new THREE.MeshStandardMaterial({
      color,
      roughness: opts.rough ?? 0.8,
      metalness: opts.metal ?? 0,
    });
    if (opts.emissive) {
      m.emissive = new THREE.Color(opts.emissive);
      m.emissiveIntensity = opts.ei ?? 1;
    }
    if (opts.opacity !== undefined && opts.opacity < 1) {
      m.transparent = true;
      m.opacity = opts.opacity;
      m.depthWrite = false;
    }
    matCache.set(key, m);
  }
  return m;
}
export const glassMat = () => mat(C.glass, { rough: 0.15, metal: 0.4 });
export const lightMat = (color: string = C.warm, ei = 1.2) => mat(color, { emissive: color, ei, rough: 0.5 });

/* ------------------------------------------------------------------ */
/* Primitives                                                          */
/* ------------------------------------------------------------------ */

type V3 = [number, number, number];

/** Box sitting with its centre at `p` (size `s`). Rounded (bevelled) when `r` is given and quality is high. */
export function B({ p, s, c, m, r, rot, q = 'high', cast = true }: { p: V3; s: V3; c?: string; m?: THREE.Material; r?: number; rot?: V3; q?: Quality; cast?: boolean }) {
  const material = m ?? mat(c ?? C.white);
  if (r && q === 'high') {
    return (
      <RoundedBox args={s} radius={Math.min(r, Math.min(...s) / 2 - 0.001)} smoothness={2} position={p} rotation={rot} material={material} castShadow={cast} receiveShadow />
    );
  }
  return (
    <mesh position={p} rotation={rot} material={material} castShadow={cast} receiveShadow>
      <boxGeometry args={s} />
    </mesh>
  );
}

/** Cylinder (vertical by default). */
export function Cyl({ p, r, h, c, m, rot, seg = 16, rTop }: { p: V3; r: number; h: number; c?: string; m?: THREE.Material; rot?: V3; seg?: number; rTop?: number }) {
  return (
    <mesh position={p} rotation={rot} material={m ?? mat(c ?? C.white)} castShadow receiveShadow>
      <cylinderGeometry args={[rTop ?? r, r, h, seg]} />
    </mesh>
  );
}

/** Flat ground decal (horizontal plane, slightly above y=0 to avoid z-fighting). */
export function Flat({ p, s, c, m, rotY = 0 }: { p: V3; s: [number, number]; c?: string; m?: THREE.Material; rotY?: number }) {
  return (
    <mesh position={p} rotation={[-Math.PI / 2, 0, rotY]} material={m ?? mat(c ?? C.concrete)} receiveShadow>
      <planeGeometry args={s} />
    </mesh>
  );
}

export type Inst = { p: V3; s?: V3; r?: V3; c?: string };

/** One draw call for many boxes (or any geometry). Colours per instance optional. */
export function Instanced({ items, geometry, material }: { items: Inst[]; geometry?: THREE.BufferGeometry; material?: THREE.Material }) {
  const ref = useRef<THREE.InstancedMesh>(null);
  const geo = useMemo(() => geometry ?? new THREE.BoxGeometry(1, 1, 1), [geometry]);
  const hasColor = items.some((i) => i.c);
  const material2 = useMemo(() => material ?? new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.8 }), [material]);
  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    const o = new THREE.Object3D();
    const col = new THREE.Color();
    items.forEach((it, i) => {
      o.position.set(...it.p);
      o.scale.set(...(it.s ?? [1, 1, 1]));
      o.rotation.set(...(it.r ?? [0, 0, 0]));
      o.updateMatrix();
      mesh.setMatrixAt(i, o.matrix);
      if (hasColor) mesh.setColorAt(i, col.set(it.c ?? '#ffffff'));
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [items, hasColor]);
  if (items.length === 0) return null;
  return <instancedMesh key={items.length} ref={ref} args={[geo, material2, items.length]} castShadow receiveShadow />;
}

/* ------------------------------------------------------------------ */
/* Textures: logo + text labels                                        */
/* ------------------------------------------------------------------ */

let logoTex: THREE.Texture | null = null;
/** The company logo (/logo.png) as a texture. Loaded once; a missing file just leaves it blank. */
export function getLogoTexture() {
  if (!logoTex) {
    logoTex = new THREE.TextureLoader().load('/logo.png', undefined, undefined, () => {});
    logoTex.colorSpace = THREE.SRGBColorSpace;
    logoTex.anisotropy = 4;
  }
  return logoTex;
}

/** The round logo on a plane facing +Z (rotate the parent to face elsewhere; never mirrored). */
export function Logo({ size = 4, position, rotation }: { size?: number; position?: V3; rotation?: V3 }) {
  const tex = getLogoTexture();
  return (
    <mesh position={position} rotation={rotation}>
      <planeGeometry args={[size, size * (817 / 798)]} />
      <meshStandardMaterial map={tex} transparent alphaTest={0.05} roughness={0.7} polygonOffset polygonOffsetFactor={-2} />
    </mesh>
  );
}

const labelCache = new Map<string, THREE.CanvasTexture>();
function hasRtl(s: string) {
  return /[֐-ࣿ]/.test(s);
}
/** Canvas texture with centred text (supports Arabic / Kurdish script). */
export function makeLabelTexture(text: string, opts: { bg?: string; fg?: string; w?: number; h?: number; weight?: number; border?: string } = {}) {
  const key = `${text}|${opts.bg}|${opts.fg}|${opts.w}|${opts.h}|${opts.border}`;
  const hit = labelCache.get(key);
  if (hit) return hit;
  const w = opts.w ?? 512;
  const h = opts.h ?? 128;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  if (ctx) {
    ctx.fillStyle = opts.bg ?? C.white;
    ctx.fillRect(0, 0, w, h);
    if (opts.border) {
      ctx.fillStyle = opts.border;
      ctx.fillRect(0, h - h * 0.08, w, h * 0.08);
    }
    ctx.fillStyle = opts.fg ?? C.red;
    const rtl = hasRtl(text);
    ctx.direction = rtl ? 'rtl' : 'ltr';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    let fs = h * 0.6;
    const family = rtl ? '"Noto Naskh Arabic", "Geeza Pro", "Noto Sans Arabic", Tahoma, sans-serif' : '"Inter", "Helvetica Neue", Arial, sans-serif';
    ctx.font = `${opts.weight ?? 700} ${fs}px ${family}`;
    const mw = ctx.measureText(text).width;
    if (mw > w * 0.88) {
      fs = (fs * w * 0.88) / mw;
      ctx.font = `${opts.weight ?? 700} ${fs}px ${family}`;
    }
    ctx.fillText(text, w / 2, h / 2 + (rtl ? fs * 0.08 : 0));
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  labelCache.set(key, t);
  return t;
}

/** A flat text sign facing +Z. */
export function Label({ text, width = 4, height = 1, position, rotation, bg, fg, border, emissive = 0.15 }: { text: string; width?: number; height?: number; position?: V3; rotation?: V3; bg?: string; fg?: string; border?: string; emissive?: number }) {
  const tex = useMemo(() => makeLabelTexture(text, { bg, fg, border, w: 512, h: Math.max(64, Math.round((512 * height) / width)) }), [text, bg, fg, border, width, height]);
  return (
    <mesh position={position} rotation={rotation}>
      <planeGeometry args={[width, height]} />
      <meshStandardMaterial map={tex} roughness={0.7} emissive="#ffffff" emissiveMap={tex} emissiveIntensity={emissive} polygonOffset polygonOffsetFactor={-2} />
    </mesh>
  );
}

/** A small post-mounted sign (signpost), e.g. Received / Checked / Shipped. */
export function SignPost({ text, position, rotation, color = C.red, height = 3, width = 3.6 }: { text: string; position?: V3; rotation?: V3; color?: string; height?: number; width?: number }) {
  const h = width * 0.28;
  return (
    <group position={position} rotation={rotation}>
      <Cyl p={[0, height / 2, 0]} r={0.08} h={height} c={C.mid} seg={8} />
      <B p={[0, 0.05, 0]} s={[0.6, 0.1, 0.6]} c={C.grey} />
      <B p={[0, height + h / 2, -0.04]} s={[width + 0.16, h + 0.16, 0.06]} c={color} />
      <Label text={text} width={width} height={h} position={[0, height + h / 2, 0.005]} bg={color} fg={C.white} emissive={0.3} />
      <Label text={text} width={width} height={h} position={[0, height + h / 2, -0.085]} rotation={[0, Math.PI, 0]} bg={color} fg={C.white} emissive={0.3} />
    </group>
  );
}

/* ------------------------------------------------------------------ */
/* Safety + model loading                                              */
/* ------------------------------------------------------------------ */

export class SafeBoundary extends Component<{ children: ReactNode; fallback?: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch() {
    /* swallow: an asset must never break the scene */
  }
  render() {
    return this.state.failed ? (this.props.fallback ?? null) : this.props.children;
  }
}

/** Wrap a component so any render error leaves an empty spot instead of crashing the canvas. */
export function safe<P extends object>(Inner: ComponentType<P>, name: string): ComponentType<P> {
  const Wrapped = (props: P) => (
    <SafeBoundary>
      <Inner {...props} />
    </SafeBoundary>
  );
  Wrapped.displayName = name;
  return Wrapped;
}

const headCache = new Map<string, Promise<boolean>>();
/** True once `url` is confirmed to be a real binary model (HEAD 200 and not the SPA's index.html). */
export function modelExists(url: string) {
  let p = headCache.get(url);
  if (!p) {
    p = fetch(url, { method: 'HEAD' })
      .then((r) => {
        const ct = r.headers.get('content-type') ?? '';
        return r.ok && !ct.includes('text/html');
      })
      .catch(() => false);
    headCache.set(url, p);
  }
  return p;
}

export function useModelAvailable(url: string | null) {
  const [ok, setOk] = useState(false);
  useEffect(() => {
    if (!url) return;
    let alive = true;
    modelExists(url).then((v) => alive && setOk(v));
    return () => {
      alive = false;
    };
  }, [url]);
  return ok;
}

/** Logo decal textures for the real models' decal panels (drawn once the logo image loads). */
const decalCache = new Map<string, THREE.CanvasTexture>();
export function getDecalTexture(kind: 'trailer' | 'tail') {
  const hit = decalCache.get(kind);
  if (hit) return hit;
  const [w, h, bg] = kind === 'trailer' ? [1052, 200, '#2a2a2e'] : [560, 420, C.red];
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  const draw = (img?: HTMLImageElement) => {
    const ctx = c.getContext('2d');
    if (!ctx) return;
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);
    if (kind === 'trailer') {
      ctx.fillStyle = C.gold;
      ctx.fillRect(0, h * 0.9, w, h * 0.03);
    }
    if (img) {
      const d = h * (kind === 'trailer' ? 0.84 : 0.86);
      const dw = d * (798 / 817);
      ctx.drawImage(img, (w - dw) / 2, (h - d) / 2 - (kind === 'trailer' ? h * 0.03 : 0), dw, d);
    }
    t.needsUpdate = true;
  };
  draw();
  const img = new Image();
  img.onload = () => draw(img);
  img.onerror = () => {};
  img.src = '/logo.png';
  decalCache.set(kind, t);
  return t;
}

/**
 * Prepare a loaded model (already +X forward, Y up, metres): clone, rest on y=0,
 * shadows on, logo textures on the decal panels (trailer_side_*, tail_logo_*).
 */
export function prepModel(src: THREE.Object3D) {
  const root = src.clone(true);
  const wrap = new THREE.Group();
  wrap.add(root);
  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root);
  if (isFinite(box.min.y)) root.position.y -= box.min.y;
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    m.castShadow = true;
    m.receiveShadow = true;
    const isTrailer = /^trailer_side/i.test(m.name) || /^trailer_side/i.test(m.parent?.name ?? '');
    const isTail = /^tail_logo/i.test(m.name) || /^tail_logo/i.test(m.parent?.name ?? '');
    if (isTrailer || isTail) {
      const mm = (m.material as THREE.MeshStandardMaterial).clone();
      mm.map = getDecalTexture(isTrailer ? 'trailer' : 'tail');
      mm.color.set('#ffffff');
      mm.needsUpdate = true;
      m.material = mm;
    }
  });
  return wrap;
}

/** A straight beam (square section) between two points. */
export function Beam({ a, b, t = 0.4, c, m }: { a: V3; b: V3; t?: number; c?: string; m?: THREE.Material }) {
  const { pos, quat, len } = useMemo(() => {
    const va = new THREE.Vector3(...a);
    const vb = new THREE.Vector3(...b);
    const d = vb.clone().sub(va);
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.clone().normalize());
    return { pos: va.add(vb).multiplyScalar(0.5), quat: q, len: d.length() };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [a.join(','), b.join(',')]);
  return (
    <mesh position={pos} quaternion={quat} material={m ?? mat(c ?? C.white)} castShadow>
      <boxGeometry args={[t, len, t]} />
    </mesh>
  );
}
