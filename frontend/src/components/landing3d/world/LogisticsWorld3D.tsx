import { Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import Ground, { AOBlob, PALETTES, roundedPolyline, type Palette } from './Ground';
import WorldCamera from './WorldCamera';
import Hotspots, { type WorldCard } from './Hotspots';
import { DRONE_ROUTES, FOOTPRINTS, PLACEMENTS, TRUCK_ROUTES, treePositions, type V2, type V3, type ZoneId } from './layout';
import { Airport, CityBlock, Customs, Hills, OfficeTower, PlaneParked, Seaport, Trees, Truck, Warehouse, assetsReady } from './assets';

/**
 * Explorable isometric 3D logistics world (Emons-style daylight diorama + CDEK sorting centre
 * + VeloHub floating data cards). Renders its own <Canvas> that fills its parent
 * (the parent must be position: relative / have a size).
 *
 * Zones: air, customs, warehouse, sea, delivery. Scroll `progress` (0..1, or `progressRef`) tours them
 * in that order; `zone` jumps straight to one. Hotspot clicks call onHotspot(id).
 * The page decides whether this section shows at all (feature switch lives with the page).
 */

export type { ZoneId } from './layout';
export type { WorldCard } from './Hotspots';

export type LogisticsWorld3DProps = {
  progressRef?: React.MutableRefObject<number>;
  progress?: number;
  className?: string;
  quality?: 'high' | 'low';
  dir?: 'ltr' | 'rtl';
  zone?: ZoneId;
  onZoneChange?: (z: ZoneId) => void;
  onHotspot?: (id: string) => void;
  /** VeloHub-style glass cards; values must come from the page (real data only). */
  cards?: WorldCard[];
  /** Translated hotspot tooltips, by hotspot id. */
  hotspotLabels?: Record<string, string>;
  /** 'warm' (default, slightly warm daylight) or 'soft' (blue-grey shadows). */
  palette?: Palette;
};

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
  const [r, setR] = useState(() => {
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
    const on = () => setR(mq.matches);
    mq.addEventListener?.('change', on);
    return () => mq.removeEventListener?.('change', on);
  }, []);
  return r;
}

type AssetKey = 'airport' | 'seaport' | 'customs' | 'warehouse' | 'office' | 'city' | 'trees' | 'hills' | 'truck' | 'plane';
const ready = (k: AssetKey) => (assetsReady as Record<string, boolean | undefined>)[k] !== false;

/** Simple box shown while an asset is not ready yet. */
function Placeholder({ k }: { k: keyof typeof PLACEMENTS }) {
  const f = FOOTPRINTS[k];
  return (
    <mesh position={[0, f.height / 2, 0]} castShadow receiveShadow>
      <boxGeometry args={[f.size[0] * 0.8, f.height, f.size[1] * 0.8]} />
      <meshStandardMaterial color="#f7f7f5" roughness={0.9} />
    </mesh>
  );
}

function Place({ k, readyKey, children, blob = 0.5 }: { k: keyof typeof PLACEMENTS; readyKey: AssetKey; children: ReactNode; blob?: number }) {
  const p = PLACEMENTS[k];
  return (
    <group position={p}>
      {blob > 0 && <AOBlob position={[0, 0, 0]} size={FOOTPRINTS[k].size} strength={blob} />}
      <Suspense fallback={<Placeholder k={k} />}>{ready(readyKey) ? children : <Placeholder k={k} />}</Suspense>
    </group>
  );
}

/** Closed right-hand-lane loop along a centre line: out on the right lane, back on the other. */
function laneLoop(pts: V2[], lane = 2): THREE.Vector3[] {
  const off = (line: V2[]) => {
    const r = roundedPolyline(line, 9, 6);
    const out: THREE.Vector3[] = [];
    for (let i = 0; i < r.length; i++) {
      const a = r[Math.max(0, i - 1)];
      const b = r[Math.min(r.length - 1, i + 1)];
      let dx = b[0] - a[0];
      let dz = b[1] - a[1];
      const l = Math.hypot(dx, dz) || 1;
      dx /= l;
      dz /= l;
      // right of the travel direction (Y up): (-dz, dx)
      out.push(new THREE.Vector3(r[i][0] - dz * lane, 0.1, r[i][1] + dx * lane));
    }
    return out;
  };
  const go = off(pts);
  const back = off(pts.slice().reverse());
  // drop near-duplicates where the loop turns around
  return [...go, ...back].filter((p, i, arr) => i === 0 || p.distanceToSquared(arr[i - 1]) > 0.5);
}

function Trucks({ count, quality }: { count: number; quality: 'high' | 'low' }) {
  const routes = useMemo(
    () =>
      TRUCK_ROUTES.slice(0, count).map((r) => ({
        path: laneLoop(r.pts),
        speed: r.speed,
        offset: r.offset,
      })),
    [count],
  );
  if (!ready('truck')) return null;
  return (
    <group>
      {routes.map((r, i) => (
        <Suspense key={i} fallback={null}>
          <Truck path={r.path} speed={r.speed} offset={r.offset} quality={quality} />
        </Suspense>
      ))}
    </group>
  );
}

/** Small quad-copter flying between the warehouse and the city (ping-pong arc). */
function Drone({ from, to, height, speed, offset, animate }: { from: V3; to: V3; height: number; speed: number; offset: number; animate: boolean }) {
  const ref = useRef<THREE.Group>(null);
  const rotors = useRef<THREE.Group>(null);
  const a = useMemo(() => new THREE.Vector3(...from), [from]);
  const b = useMemo(() => new THREE.Vector3(...to), [to]);
  const p = useRef(new THREE.Vector3());
  const q = useRef(new THREE.Vector3());
  const at = (time: number, out: THREE.Vector3) => {
    const s = 0.5 - 0.5 * Math.cos(2 * Math.PI * (time * speed + offset));
    out.lerpVectors(a, b, s);
    out.y += Math.sin(Math.PI * s) * height;
    return out;
  };
  useFrame((state) => {
    const t = animate ? state.clock.elapsedTime : 4;
    at(t, p.current);
    at(t + 0.15, q.current);
    const g = ref.current;
    if (!g) return;
    g.position.copy(p.current);
    q.current.y = p.current.y;
    if (q.current.distanceToSquared(p.current) > 1e-4) g.lookAt(q.current);
    if (rotors.current) rotors.current.children.forEach((c, i) => (c.rotation.y = t * 40 + i));
  });
  return (
    <group ref={ref} scale={1.6}>
      <mesh castShadow>
        <boxGeometry args={[1.4, 0.45, 1.4]} />
        <meshStandardMaterial color="#ffffff" roughness={0.5} />
      </mesh>
      <mesh position={[0, -0.55, 0]} castShadow>
        <boxGeometry args={[0.8, 0.6, 0.8]} />
        <meshStandardMaterial color="#c9a06a" roughness={0.8} />
      </mesh>
      <mesh position={[0, 0.3, 0]}>
        <boxGeometry args={[0.5, 0.12, 0.5]} />
        <meshStandardMaterial color="#711612" />
      </mesh>
      <group ref={rotors}>
        {[
          [1, 1],
          [1, -1],
          [-1, 1],
          [-1, -1],
        ].map(([x, z], i) => (
          <group key={i} position={[x * 1.05, 0.32, z * 1.05]}>
            <mesh rotation-z={0}>
              <boxGeometry args={[1.3, 0.04, 0.14]} />
              <meshStandardMaterial color="#3b3f46" />
            </mesh>
          </group>
        ))}
      </group>
      {[
        [1, 1],
        [1, -1],
        [-1, 1],
        [-1, -1],
      ].map(([x, z], i) => (
        <mesh key={i} position={[x * 0.75, 0.05, z * 0.75]} rotation-y={Math.PI / 4}>
          <boxGeometry args={[0.9, 0.12, 0.12]} />
          <meshStandardMaterial color="#e6e6e6" />
        </mesh>
      ))}
    </group>
  );
}

/** Sun + sky light. The shadow camera covers the whole map, and follows the camera target lightly. */
function Lights({ palette, shadows }: { palette: Palette; shadows: boolean }) {
  const p = PALETTES[palette];
  const sun = useRef<THREE.DirectionalLight>(null);
  const { scene } = useThree();
  useEffect(() => {
    const s = sun.current;
    if (!s) return;
    s.target.position.set(0, 0, 0);
    scene.add(s.target);
    return () => {
      scene.remove(s.target);
    };
  }, [scene]);
  return (
    <>
      <hemisphereLight args={[p.sky, p.groundLight, palette === 'soft' ? 1.25 : 1.15]} />
      <ambientLight intensity={palette === 'soft' ? 0.25 : 0.18} color={palette === 'soft' ? '#c9d6e6' : '#fff4e6'} />
      <directionalLight
        ref={sun}
        position={[170, 260, 140]}
        intensity={palette === 'soft' ? 1.9 : 2.2}
        color={p.sun}
        castShadow={shadows}
        shadow-mapSize-width={2048}
        shadow-mapSize-height={2048}
        shadow-camera-left={-260}
        shadow-camera-right={260}
        shadow-camera-top={220}
        shadow-camera-bottom={-220}
        shadow-camera-near={50}
        shadow-camera-far={700}
        shadow-bias={-0.0004}
        shadow-normalBias={0.6}
        shadow-radius={6}
      />
      {/* faint cool fill from the opposite side keeps shadow sides from going flat grey */}
      <directionalLight position={[-160, 120, -120]} intensity={0.35} color={palette === 'soft' ? '#b8c8de' : '#dfe6f0'} />
    </>
  );
}

function World({
  quality,
  animate,
  palette,
  buildingsRef,
}: {
  quality: 'high' | 'low';
  animate: boolean;
  palette: Palette;
  buildingsRef: React.RefObject<THREE.Group>;
}) {
  const high = quality === 'high';
  const trees = useMemo(() => treePositions(high ? 260 : 110), [high]);
  return (
    <group>
      <Ground palette={palette} animate={animate} />
      {ready('hills') && (
        <Suspense fallback={null}>
          <Hills quality={quality} />
        </Suspense>
      )}
      <group ref={buildingsRef}>
        <Place k="airport" readyKey="airport" blob={0}>
          <Airport quality={quality} />
        </Place>
        <Place k="plane" readyKey="plane" blob={0.35}>
          <PlaneParked quality={quality} />
        </Place>
        <Place k="seaport" readyKey="seaport" blob={0}>
          <Seaport quality={quality} />
        </Place>
        <Place k="customs" readyKey="customs" blob={0.45}>
          <Customs quality={quality} />
        </Place>
        <Place k="warehouse" readyKey="warehouse" blob={0.55}>
          <Warehouse quality={quality} />
        </Place>
        <Place k="office" readyKey="office" blob={0.6}>
          <OfficeTower quality={quality} />
        </Place>
        <Place k="city" readyKey="city" blob={0.35}>
          <CityBlock quality={quality} />
        </Place>
      </group>
      {ready('trees') && (
        <Suspense fallback={null}>
          <Trees positions={trees} quality={quality} />
        </Suspense>
      )}
      <Trucks count={high ? 6 : 4} quality={quality} />
      {high && DRONE_ROUTES.map((d, i) => <Drone key={i} {...d} animate={animate} />)}
    </group>
  );
}

/** Renders one frame on demand when the loop is paused but props change. */
function Invalidate({ deps }: { deps: unknown[] }) {
  const invalidate = useThree((s) => s.invalidate);
  useEffect(() => {
    invalidate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  // reduced motion renders on demand: a scroll (progressRef) or resize needs a fresh frame
  useEffect(() => {
    const on = () => invalidate();
    window.addEventListener('scroll', on, { passive: true });
    window.addEventListener('resize', on);
    return () => {
      window.removeEventListener('scroll', on);
      window.removeEventListener('resize', on);
    };
  }, [invalidate]);
  return null;
}

export default function LogisticsWorld3D({
  progressRef,
  progress,
  className = '',
  quality,
  dir = 'ltr',
  zone,
  onZoneChange,
  onHotspot,
  cards,
  hotspotLabels,
  palette = 'warm',
}: LogisticsWorld3DProps) {
  const wrap = useRef<HTMLDivElement>(null);
  const buildingsRef = useRef<THREE.Group>(null);
  const occluders = useMemo(() => [buildingsRef as React.RefObject<THREE.Object3D>], []);
  const [q] = useState<'high' | 'low'>(() => quality ?? (typeof window === 'undefined' ? 'low' : autoQuality()));
  const qual = quality ?? q;
  const high = qual === 'high';
  const reduced = useReducedMotion();
  const [onScreen, setOnScreen] = useState(true);
  const [tabVisible, setTabVisible] = useState(() => typeof document === 'undefined' || document.visibilityState !== 'hidden');
  const [activeZone, setActiveZone] = useState<ZoneId>(zone ?? 'air');
  const [interactive] = useState(() => {
    try {
      return window.matchMedia('(pointer: fine)').matches && !window.matchMedia('(max-width: 768px)').matches;
    } catch {
      return false;
    }
  });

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

  const onZoneRef = useRef(onZoneChange);
  onZoneRef.current = onZoneChange;

  const running = onScreen && tabVisible;
  const frameloop = !running ? 'never' : reduced ? 'demand' : 'always';
  const pal = PALETTES[palette];

  return (
    <div ref={wrap} className={`absolute inset-0 overflow-hidden ${className}`} style={{ background: pal.bg }}>
      <Canvas
        style={{ position: 'absolute', inset: 0 }}
        frameloop={frameloop}
        shadows={high ? { type: THREE.PCFSoftShadowMap } : false}
        dpr={high ? [1, 1.75] : [1, 1.25]}
        gl={{
          antialias: high,
          powerPreference: 'high-performance',
          alpha: false,
          stencil: false,
        }}
        camera={{ fov: 30, near: 5, far: 2400, position: [300, 300, 300] }}
        onCreated={({ gl }) => {
          // Neutral keeps whites white (Emons look) while still rolling off highlights
          gl.toneMapping = THREE.NeutralToneMapping;
          gl.toneMappingExposure = 0.92;
          gl.setClearColor(pal.bg);
        }}
      >
        <color attach="background" args={[pal.bg]} />
        <fog attach="fog" args={[pal.bg, 520, 1500]} />
        <Lights palette={palette} shadows={high} />
        <World quality={qual} animate={!reduced} palette={palette} buildingsRef={buildingsRef} />
        <WorldCamera
          progressRef={progressRef}
          progress={progress}
          zone={zone}
          dir={dir}
          animate={!reduced}
          interactive={interactive}
          onZone={(z) => {
            setActiveZone(z);
            onZoneRef.current?.(z);
          }}
        />
        <Hotspots zone={activeZone} onHotspot={onHotspot} cards={cards} labels={hotspotLabels} occluders={occluders} />
        <Invalidate deps={[zone, progress, activeZone]} />
      </Canvas>
    </div>
  );
}
