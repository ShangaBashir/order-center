import { Component, Suspense, useEffect, useLayoutEffect, useMemo, useState, type ReactNode } from 'react';
import { useGLTF } from '@react-three/drei';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { useLogo } from './shared';

/**
 * The real Order Center cargo plane (Boeing 757-200PF, /models/plane.glb):
 * nose toward +X, ~47 m long, Y up. Only used when the file really exists
 * (HEAD check, so a missing file never produces a console error); otherwise,
 * while loading, or on any load error the procedural jet (`fallback`) is shown.
 */

export type EngineSpot = [number, number, number];

/** Length (in scene units) the model is scaled to: matches the procedural jet. */
const TARGET_LEN = 4.4;

const availability = new Map<string, Promise<boolean>>();

/** true only if `url` is served as a real binary file (not the SPA's index.html fallback). */
function checkAvailable(url: string): Promise<boolean> {
  let p = availability.get(url);
  if (!p) {
    p = fetch(url, { method: 'HEAD', cache: 'no-cache' })
      .then((r) => {
        if (!r.ok) return false;
        const type = (r.headers.get('content-type') || '').toLowerCase();
        return !type.includes('text/html');
      })
      .catch(() => false);
    availability.set(url, p);
  }
  return p;
}

function useAvailable(url: string) {
  const [ok, setOk] = useState<boolean | null>(null);
  useEffect(() => {
    let alive = true;
    checkAvailable(url).then((v) => alive && setOk(v));
    return () => {
      alive = false;
    };
  }, [url]);
  return ok;
}

class LoadBoundary extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch() {
    /* fall back to the procedural jet */
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

/** 4:3 canvas (the tail_logo panels' UV aspect) with the gold wordmark centred, so it is not stretched. */
function tailTexture(src: THREE.Texture, wordAspect: number) {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 384;
  const x = c.getContext('2d')!;
  const w = c.width * 0.96;
  const h = Math.min(c.height * 0.8, w / wordAspect);
  const ww = h * wordAspect;
  x.drawImage(src.image as CanvasImageSource, (c.width - ww) / 2, (c.height - h) / 2, ww, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  t.flipY = true; // the tail_logo panels use v = 0 at the bottom (checked in screenshots)
  return t;
}

function Model({
  url,
  onEngines,
  onBounds,
}: {
  url: string;
  onEngines?: (e: EngineSpot[]) => void;
  onBounds?: (b: THREE.Box3) => void;
}) {
  const gltf = useGLTF(url, false, true);
  const logo = useLogo();

  // one normalized clone per mount: centered, scaled to TARGET_LEN, gear hidden (in flight)
  const { root, tailLogos, fans, localBox } = useMemo(() => {
    const scene = gltf.scene.clone(true);
    const tails: THREE.Mesh[] = [];
    const fanNodes: THREE.Object3D[] = [];
    scene.traverse((o) => {
      const n = o.name.toLowerCase();
      if (n.startsWith('gear')) o.visible = false;
      if (n.startsWith('tail_logo') && (o as THREE.Mesh).isMesh) tails.push(o as THREE.Mesh);
      if (/^engine_[lr]_fan/.test(n)) fanNodes.push(o);
    });
    scene.updateMatrixWorld(true);
    // bounds of the visible parts only (gear is retracted in flight)
    const box = new THREE.Box3();
    scene.traverseVisible((o) => {
      if ((o as THREE.Mesh).isMesh) box.expandByObject(o);
    });
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    const s = TARGET_LEN / Math.max(1e-3, size.x);
    const wrap = new THREE.Group();
    scene.position.sub(center);
    wrap.add(scene);
    wrap.scale.setScalar(s);
    const local = new THREE.Box3(size.clone().multiplyScalar(-s / 2), size.clone().multiplyScalar(s / 2));
    return { root: wrap, tailLogos: tails, fans: fanNodes, localBox: local };
  }, [gltf.scene]);

  // the real logo on the tail (gold wordmark: the fin is a dark/red surface)
  useEffect(() => {
    if (!logo) return;
    const tex = tailTexture(logo.gold, logo.wordAspect);
    const mats = tailLogos.map((m) => {
      const mat = new THREE.MeshStandardMaterial({
        map: tex,
        transparent: true,
        metalness: 0.7,
        roughness: 0.3,
        polygonOffset: true,
        polygonOffsetFactor: -2,
      });
      m.material = mat;
      return mat;
    });
    return () => {
      mats.forEach((m) => m.dispose());
      tex.dispose();
    };
  }, [logo, tailLogos]);

  useLayoutEffect(() => {
    onBounds?.(localBox);
  }, [localBox, onBounds]);

  useFrame((_, dt) => {
    for (const f of fans) f.rotation.x += Math.min(dt, 0.1) * 9;
  });

  // engine positions (plane-local, after normalization) for the contrails
  useLayoutEffect(() => {
    if (!onEngines) return;
    root.updateMatrixWorld(true);
    const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
    const spots: EngineSpot[] = [];
    root.traverse((o) => {
      const n = o.name.toLowerCase();
      if (/engine|nacelle/.test(n) && (o as THREE.Mesh).isMesh) {
        const b = new THREE.Box3().setFromObject(o);
        const c = b.getCenter(new THREE.Vector3()).applyMatrix4(inv).multiplyScalar(root.scale.x);
        if (!spots.some((p) => Math.hypot(p[0] - c.x, p[1] - c.y, p[2] - c.z) < 0.15)) spots.push([c.x, c.y, c.z]);
      }
    });
    // 757: two underwing engines; sensible default if the file has no engine names
    onEngines(spots.length >= 2 ? spots.slice(0, 4) : [
      [0.55, -0.32, 0.68],
      [0.55, -0.32, -0.68],
    ]);
  }, [root, onEngines]);

  return <primitive object={root} />;
}

export default function CargoPlaneGLB({
  quality,
  fallback,
  onEngines,
  onBounds,
}: {
  quality: 'high' | 'low';
  fallback: ReactNode;
  onEngines?: (e: EngineSpot[]) => void;
  onBounds?: (b: THREE.Box3) => void;
}) {
  const lowOk = useAvailable('/models/plane-low.glb');
  const highOk = useAvailable('/models/plane.glb');
  // low quality prefers the light file, but uses the full one if only that exists (and vice versa)
  const url =
    quality === 'low'
      ? lowOk ? '/models/plane-low.glb' : highOk ? '/models/plane.glb' : null
      : highOk ? '/models/plane.glb' : lowOk ? '/models/plane-low.glb' : null;
  const decided = quality === 'low' ? lowOk !== null && (lowOk || highOk !== null) : highOk !== null && (highOk || lowOk !== null);
  if (!decided || !url) return <>{fallback}</>;
  return (
    <LoadBoundary fallback={fallback}>
      <Suspense fallback={fallback}>
        <Model url={url} onEngines={onEngines} onBounds={onBounds} />
      </Suspense>
    </LoadBoundary>
  );
}
