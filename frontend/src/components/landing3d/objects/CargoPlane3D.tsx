import { useCallback, useMemo, useRef, useState } from 'react';
import CargoPlaneGLB, { type EngineSpot } from './CargoPlaneGLB';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { isPortraitPhone } from '../portraitFit';
import {
  BRAND,
  ObjectCanvas,
  StudioEnv,
  makeDotMaterial,
  rng,
  smoothstep,
  useIdleClock,
  useLogo,
  usePointScale,
  useScene,
  type ObjectProps,
} from './shared';

/**
 * Sleek Order Center cargo jet. progress 0: hovering in a 3/4 view;
 * progress -> 1: takes off along a climbing, banking curve with contrails.
 * Nose points along local +x.
 */

/* ---------------- geometry (built once, shared) ---------------- */

const FUSE_PROFILE: [number, number][] = [
  [0.0, -2.2],
  [0.07, -2.17],
  [0.16, -1.95],
  [0.26, -1.55],
  [0.34, -1.05],
  [0.37, -0.5],
  [0.38, 0.2],
  [0.38, 1.25],
  [0.365, 1.55],
  [0.33, 1.78],
  [0.27, 1.96],
  [0.18, 2.1],
  [0.08, 2.18],
  [0.0, 2.21],
];

function lathe(scale: number, phiStart = 0, phiLength = Math.PI * 2, from = 0, to = FUSE_PROFILE.length, seg = 40) {
  const pts = FUSE_PROFILE.slice(from, to).map(([r, y]) => new THREE.Vector2(r * scale, y));
  const g = new THREE.LatheGeometry(pts, seg, phiStart, phiLength);
  g.rotateZ(-Math.PI / 2); // lathe axis y -> nose along +x; lathe +x -> world -y (belly)
  return g;
}

function sweptShape(pts: [number, number][], depth: number, bevel = 0.012) {
  const s = new THREE.Shape(pts.map(([a, b]) => new THREE.Vector2(a, b)));
  const g = new THREE.ExtrudeGeometry(s, {
    depth,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 2,
    curveSegments: 4,
  });
  g.translate(0, 0, -depth / 2);
  return g;
}

function buildGeometry(seg: number) {
  const fuselage = lathe(1, 0, Math.PI * 2, 0, FUSE_PROFILE.length, seg);
  // deep red belly + gold cheat lines (belly = phi around PI/2)
  const belly = lathe(1.006, Math.PI / 2 - 0.95, 1.9, 1, FUSE_PROFILE.length - 3, seg);
  const stripeA = lathe(1.01, Math.PI / 2 - 1.02, 0.06, 2, FUSE_PROFILE.length - 4, seg);
  const stripeB = lathe(1.01, Math.PI / 2 + 0.96, 0.06, 2, FUSE_PROFILE.length - 4, seg);
  // cockpit glazing near the nose, on the upper front (top = phi 3PI/2)
  const cockpit = new THREE.LatheGeometry(
    [new THREE.Vector2(0.352, 1.6), new THREE.Vector2(0.322, 1.8), new THREE.Vector2(0.27, 1.95)],
    16,
    (Math.PI * 3) / 2 - 0.75,
    1.5,
  );
  cockpit.rotateZ(-Math.PI / 2);

  // wing (shape in x/span, extruded thin, laid flat: shape y -> world z)
  const wing = sweptShape(
    [
      [0.62, 0.15],
      [-0.55, 2.45],
      [-0.86, 2.45],
      [-0.48, 0.15],
    ],
    0.05,
  );
  wing.rotateX(Math.PI / 2);
  const stab = sweptShape(
    [
      [-1.45, 0.05],
      [-1.95, 0.95],
      [-2.12, 0.95],
      [-1.98, 0.05],
    ],
    0.03,
    0.008,
  );
  stab.rotateX(Math.PI / 2);
  const fin = sweptShape(
    [
      [-1.28, 0.2],
      [-1.92, 1.32],
      [-2.2, 1.32],
      [-2.12, 0.12],
    ],
    0.05,
  );
  const winglet = sweptShape(
    [
      [-0.55, 0],
      [-0.78, 0.38],
      [-0.9, 0.38],
      [-0.86, 0],
    ],
    0.025,
    0.006,
  );

  const nacelle = new THREE.LatheGeometry(
    [
      new THREE.Vector2(0.0, -0.36),
      new THREE.Vector2(0.07, -0.34),
      new THREE.Vector2(0.1, -0.2),
      new THREE.Vector2(0.125, 0.05),
      new THREE.Vector2(0.13, 0.24),
      new THREE.Vector2(0.122, 0.3),
    ],
    24,
  );
  nacelle.rotateZ(-Math.PI / 2);
  const intake = new THREE.CircleGeometry(0.112, 24);
  intake.rotateY(Math.PI / 2);
  const lip = new THREE.TorusGeometry(0.12, 0.014, 8, 28);
  lip.rotateY(Math.PI / 2);
  const pylon = new THREE.BoxGeometry(0.34, 0.12, 0.03);

  return { fuselage, belly, stripeA, stripeB, cockpit, wing, stab, fin, winglet, nacelle, intake, lip, pylon };
}

/** Engine positions in plane-local space: [x, y, z]. */
function engineSpots(): [number, number, number][] {
  const spanX = (s: number) => 0.62 - (1.17 * (s - 0.15)) / 2.3;
  return [0.95, 1.65].flatMap((s) => [
    [spanX(s) + 0.18, -0.32, s] as [number, number, number],
    [spanX(s) + 0.18, -0.32, -s] as [number, number, number],
  ]);
}

/* ---------------- the aircraft model ---------------- */

function Aircraft() {
  const { quality } = useScene();
  const logo = useLogo();
  const geo = useMemo(() => buildGeometry(quality === 'high' ? 40 : 24), [quality]);
  const mats = useMemo(
    () => ({
      white: new THREE.MeshStandardMaterial({ color: '#f5f3ee', metalness: 0.25, roughness: 0.32 }),
      red: new THREE.MeshStandardMaterial({ color: BRAND.red, metalness: 0.3, roughness: 0.38, side: THREE.DoubleSide }),
      gold: new THREE.MeshStandardMaterial({ color: BRAND.gold, metalness: 0.85, roughness: 0.25, side: THREE.DoubleSide }),
      navy: new THREE.MeshStandardMaterial({ color: BRAND.navy, metalness: 0.5, roughness: 0.3 }),
      glass: new THREE.MeshStandardMaterial({ color: '#0a1022', metalness: 0.9, roughness: 0.08 }),
      wing: new THREE.MeshStandardMaterial({ color: '#e7e5e0', metalness: 0.35, roughness: 0.35, side: THREE.DoubleSide }),
      dark: new THREE.MeshBasicMaterial({ color: '#05070d' }),
    }),
    [],
  );
  const engines = useMemo(engineSpots, []);
  const wordH = 0.27;
  const wordW = logo ? wordH * logo.wordAspect : 0;

  return (
    <group>
      <mesh geometry={geo.fuselage} material={mats.white} />
      <mesh geometry={geo.belly} material={mats.red} />
      <mesh geometry={geo.stripeA} material={mats.gold} />
      <mesh geometry={geo.stripeB} material={mats.gold} />
      <mesh geometry={geo.cockpit} material={mats.glass} />

      {/* real company wordmark on both sides of the fuselage (each readable from its own side) */}
      {logo && (
        <>
          <mesh position={[0.3, 0.09, 0.376]}>
            <planeGeometry args={[wordW, wordH]} />
            <meshStandardMaterial map={logo.red} transparent metalness={0.1} roughness={0.5} polygonOffset polygonOffsetFactor={-2} />
          </mesh>
          <mesh position={[0.3, 0.09, -0.376]} rotation={[0, Math.PI, 0]}>
            <planeGeometry args={[wordW, wordH]} />
            <meshStandardMaterial map={logo.red} transparent metalness={0.1} roughness={0.5} polygonOffset polygonOffsetFactor={-2} />
          </mesh>
        </>
      )}

      {/* wings */}
      <group position={[0.1, -0.16, 0]}>
        <mesh geometry={geo.wing} material={mats.wing} rotation={[-0.06, 0, 0]} />
        <mesh geometry={geo.wing} material={mats.wing} rotation={[0.06, 0, 0]} scale={[1, 1, -1]} />
        <mesh geometry={geo.winglet} material={mats.red} position={[0.05, 0.13, 2.45]} />
        <mesh geometry={geo.winglet} material={mats.red} position={[0.05, 0.13, -2.45]} />
      </group>

      {/* engines */}
      {engines.map(([x, y, z], i) => (
        <group key={i} position={[x, y, z]}>
          <mesh geometry={geo.nacelle} material={mats.navy} />
          <mesh geometry={geo.lip} material={mats.gold} position={[0.3, 0, 0]} />
          <mesh geometry={geo.intake} material={mats.dark} position={[0.29, 0, 0]} />
          <mesh geometry={geo.pylon} material={mats.wing} position={[-0.02, 0.14, 0]} />
        </group>
      ))}

      {/* tail */}
      <mesh geometry={geo.stab} material={mats.wing} position={[0, 0.06, 0]} />
      <mesh geometry={geo.stab} material={mats.wing} position={[0, 0.06, 0]} scale={[1, 1, -1]} />
      <mesh geometry={geo.fin} material={mats.red} position={[0, 0.02, 0]} />
      {logo && (
        <>
          <mesh position={[-1.9, 0.82, 0.04]} rotation={[0, 0, 0]}>
            <planeGeometry args={[0.42, 0.42 / logo.wordAspect]} />
            <meshStandardMaterial map={logo.gold} transparent metalness={0.7} roughness={0.3} polygonOffset polygonOffsetFactor={-2} />
          </mesh>
          <mesh position={[-1.9, 0.82, -0.04]} rotation={[0, Math.PI, 0]}>
            <planeGeometry args={[0.42, 0.42 / logo.wordAspect]} />
            <meshStandardMaterial map={logo.gold} transparent metalness={0.7} roughness={0.3} polygonOffset polygonOffsetFactor={-2} />
          </mesh>
        </>
      )}
      {/* gold tip on the fin */}
      <mesh position={[-2.06, 1.335, 0]}>
        <boxGeometry args={[0.3, 0.03, 0.06]} />
        <primitive object={mats.gold} attach="material" />
      </mesh>
    </group>
  );
}

/* ---------------- flight path + contrails ---------------- */

const PATH = new THREE.CatmullRomCurve3(
  [
    new THREE.Vector3(-0.3, -0.25, 0.6),
    new THREE.Vector3(1.6, 0.35, -1.6),
    new THREE.Vector3(4.2, 1.1, -6),
    new THREE.Vector3(7.2, 2.0, -13),
  ],
  false,
  'centripetal',
);

const ease = (t: number) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);

const _t = new THREE.Vector3();
const _e = new THREE.Euler();

/** Pose of the aircraft for flight parameter s (0..1). */
function pose(s: number, pos: THREE.Vector3, quat: THREE.Quaternion, idle: number) {
  const u = Math.min(0.999, Math.max(0, s));
  PATH.getPointAt(u, pos);
  PATH.getTangentAt(u, _t).normalize();
  // the 3/4 hero angle at rest blends into following the path
  const k = smoothstep(0, 0.12, s);
  const yaw = THREE.MathUtils.lerp(0.38, Math.atan2(-_t.z, _t.x), k);
  const pitch = THREE.MathUtils.lerp(0.06, Math.atan2(_t.y, Math.hypot(_t.x, _t.z)), k);
  const bank = 0.42 * smoothstep(0.04, 0.4, s) * (1 - 0.6 * smoothstep(0.6, 1, s));
  _e.set(bank + 0.14 * (1 - k) + Math.sin(idle * 0.7) * 0.03 * (1 - k), yaw, pitch + Math.sin(idle * 0.9) * 0.015, 'YZX');
  quat.setFromEuler(_e);
  pos.y += Math.sin(idle * 1.1) * 0.07 * (1 - k);
}

const PLANE_SCALE = 0.88;
/** Bounds of the procedural jet in its own (unscaled) space. */
const PROCEDURAL_BOUNDS = new THREE.Box3(new THREE.Vector3(-2.2, -0.48, -2.5), new THREE.Vector3(2.21, 1.36, 2.5));

/** Share of the canvas width the plane spans at rest, and the safe margin it never leaves. */
// (the 3D box is wider than the silhouette at the 3/4 rest angle: 0.72 of box width ~= 0.55 of the panel)
const REST_WIDTH = 0.72;
const MARGIN = 0.08;
const PHONE_REST_WIDTH = 0.84;
const VIEW_DIR = new THREE.Vector3(0, -0.2, -1).normalize();

/**
 * Bounding-box camera framing: at rest the plane spans REST_WIDTH of the canvas width
 * (height-limited on very wide/flat boxes); during take-off the camera eases after the
 * plane just enough that its projected box always stays inside the MARGIN.
 */
class Framer {
  private corners = Array.from({ length: 8 }, () => new THREE.Vector3());
  private restPos = new THREE.Vector3();
  private restQ = new THREE.Quaternion();
  private restCenter = new THREE.Vector3();
  private center = new THREE.Vector3();
  private target = new THREE.Vector3();
  private right = new THREE.Vector3();
  private up = new THREE.Vector3();
  private v = new THREE.Vector3();

  private transformCorners(b: THREE.Box3, scale: number, pos: THREE.Vector3, q: THREE.Quaternion, outCenter: THREE.Vector3) {
    outCenter.set(0, 0, 0);
    for (let i = 0; i < 8; i++) {
      this.corners[i]
        .set(i & 1 ? b.max.x : b.min.x, i & 2 ? b.max.y : b.min.y, i & 4 ? b.max.z : b.min.z)
        .multiplyScalar(scale)
        .applyQuaternion(q)
        .add(pos);
      outCenter.add(this.corners[i]);
    }
    outCenter.multiplyScalar(1 / 8);
  }

  frame(
    cam: THREE.PerspectiveCamera,
    size: { width: number; height: number },
    b: THREE.Box3,
    scale: number,
    plane: THREE.Object3D,
    s: number,
    t: number,
    pointer: { x: number; y: number },
  ) {
    const aspect = size.width / Math.max(1, size.height);
    const tanV = Math.tan(THREE.MathUtils.degToRad(cam.fov / 2));
    const tanH = tanV * aspect;
    this.right.crossVectors(VIEW_DIR, THREE.Object3D.DEFAULT_UP).normalize();
    this.up.crossVectors(this.right, VIEW_DIR).normalize();

    // 1. distance from the rest pose (no idle bob, so the framing does not breathe)
    pose(0, this.restPos, this.restQ, 0);
    this.transformCorners(b, scale, this.restPos, this.restQ, this.restCenter);
    let ex = 0, ey = 0;
    for (const c of this.corners) {
      this.v.subVectors(c, this.restCenter);
      ex = Math.max(ex, Math.abs(this.v.dot(this.right)));
      ey = Math.max(ey, Math.abs(this.v.dot(this.up)));
    }
    const limit = 1 - MARGIN * 2;
    // portrait phones: the 4:5 card is narrow, so the box may span more of it (silhouette ~70%)
    const restWidth = isPortraitPhone(size) ? PHONE_REST_WIDTH : REST_WIDTH;
    const dist = Math.max(ex / (restWidth * tanH), ey / (limit * tanV), ex / (limit * tanH));

    // 2. look target eases from the rest centre toward the flying plane
    this.transformCorners(b, scale, plane.position, plane.quaternion, this.center);
    let follow = smoothstep(0.04, 0.85, s) * 0.6;
    for (let k = 0; k < 6; k++) {
      this.target.lerpVectors(this.restCenter, this.center, follow);
      this.place(cam, dist, pointer, t);
      if (this.fits(cam, limit) || follow >= 1) break;
      follow = Math.min(1, follow + 0.1);
    }
  }

  private place(cam: THREE.PerspectiveCamera, dist: number, pointer: { x: number; y: number }, t: number) {
    cam.position.copy(this.target).addScaledVector(VIEW_DIR, -dist);
    // gentle parallax + drift, proportional to the distance so it feels the same at any size
    cam.position.addScaledVector(this.right, (pointer.x * 0.035 + Math.sin(t * 0.2) * 0.01) * dist);
    cam.position.addScaledVector(this.up, pointer.y * 0.02 * dist);
    cam.lookAt(this.target);
    cam.updateMatrixWorld();
  }

  private fits(cam: THREE.PerspectiveCamera, limit: number) {
    for (const c of this.corners) {
      this.v.copy(c).project(cam);
      if (Math.abs(this.v.x) > limit || Math.abs(this.v.y) > limit) return false;
    }
    return true;
  }
}

function Flight() {
  const { progress, quality, pointer } = useScene();
  const clock = useIdleClock();
  const plane = useRef<THREE.Group>(null);
  const trailGeo = useRef<THREE.BufferGeometry>(null);
  const [engines, setEngines] = useState<EngineSpot[]>(engineSpots);
  const onEngines = useCallback((e: EngineSpot[]) => setEngines(e), []);
  // plane-local bounds of whatever model is shown (procedural jet until the GLB reports its own)
  const bounds = useRef(PROCEDURAL_BOUNDS.clone());
  const onBounds = useCallback((b: THREE.Box3) => {
    bounds.current.copy(b);
  }, []);
  const framer = useMemo(() => new Framer(), []);

  const SAMPLES = quality === 'high' ? 120 : 60;
  const trail = useMemo(() => {
    const count = engines.length * SAMPLES;
    const r = rng(7);
    return {
      count,
      pos: new Float32Array(count * 3),
      alpha: new Float32Array(count),
      size: new Float32Array(count),
      jitter: Array.from({ length: count }, () => new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5)),
    };
  }, [engines.length, SAMPLES]);
  const trailMat = useMemo(() => makeDotMaterial('#ffffff', 80, 0.55, false), []);
  usePointScale(trailMat);

  const tmpPos = useMemo(() => new THREE.Vector3(), []);
  const tmpQ = useMemo(() => new THREE.Quaternion(), []);
  const tmpV = useMemo(() => new THREE.Vector3(), []);

  useFrame((state) => {
    const t = clock(state.clock.elapsedTime);
    const s = ease(progress.current) * 0.97;
    const g = plane.current;
    if (g) {
      pose(s, g.position, g.quaternion, t);
      framer.frame(state.camera as THREE.PerspectiveCamera, state.size, bounds.current, PLANE_SCALE, g, s, t, pointer.current);
    }
    // contrails: sampled backwards along the path, widening and fading with age
    const geo = trailGeo.current;
    if (!geo) return;
    const len = Math.min(s, 0.3);
    let i = 0;
    for (let j = 0; j < SAMPLES; j++) {
      const age = j / (SAMPLES - 1); // 0 = at engine
      const ss = s - age * len;
      pose(ss, tmpPos, tmpQ, t);
      for (let e = 0; e < engines.length; e++, i++) {
        tmpV.set(engines[e][0] - 0.4, engines[e][1], engines[e][2]).applyQuaternion(tmpQ).add(tmpPos);
        const jit = trail.jitter[i];
        const spread = 0.015 + age * 0.22;
        trail.pos[i * 3] = tmpV.x + jit.x * spread;
        trail.pos[i * 3 + 1] = tmpV.y + jit.y * spread;
        trail.pos[i * 3 + 2] = tmpV.z + jit.z * spread;
        const fadeIn = smoothstep(0.0, 0.08, age);
        trail.alpha[i] = len > 0.005 ? fadeIn * (1 - age) * 0.8 : 0;
        trail.size[i] = 0.4 + age * 2.4;
      }
    }
    (geo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    (geo.attributes.aAlpha as THREE.BufferAttribute).needsUpdate = true;
    (geo.attributes.aSize as THREE.BufferAttribute).needsUpdate = true;
  });

  return (
    <>
      <group ref={plane} scale={PLANE_SCALE}>
        <CargoPlaneGLB quality={quality} fallback={<Aircraft />} onEngines={onEngines} onBounds={onBounds} />
      </group>
      <points key={engines.length} frustumCulled={false} material={trailMat}>
        <bufferGeometry ref={trailGeo}>
          <bufferAttribute attach="attributes-position" args={[trail.pos, 3]} />
          <bufferAttribute attach="attributes-aAlpha" args={[trail.alpha, 1]} />
          <bufferAttribute attach="attributes-aSize" args={[trail.size, 1]} />
        </bufferGeometry>
      </points>
    </>
  );
}

/** Soft cloud wisps drifting past, for a sense of speed. */
function Wisps() {
  const { progress, quality } = useScene();
  const clock = useIdleClock();
  const N = quality === 'high' ? 36 : 18;
  const data = useMemo(() => {
    const r = rng(3);
    const pos = new Float32Array(N * 3);
    const alpha = new Float32Array(N);
    const size = new Float32Array(N);
    const base = Array.from({ length: N }, () => [r() * 22 - 11, r() * 7 - 3.5, -r() * 14 - 2] as const);
    for (let i = 0; i < N; i++) {
      alpha[i] = 0.25 + r() * 0.35;
      size[i] = 6 + r() * 10;
    }
    return { pos, alpha, size, base };
  }, [N]);
  const mat = useMemo(() => makeDotMaterial('#c9d3ea', 40, 0.18, false), []);
  usePointScale(mat);
  const geo = useRef<THREE.BufferGeometry>(null);
  useFrame((state) => {
    const t = clock(state.clock.elapsedTime);
    const drift = t * 0.35 + progress.current * 14;
    for (let i = 0; i < N; i++) {
      const [x, y, z] = data.base[i];
      data.pos[i * 3] = ((((x - drift * (1 + i * 0.02)) % 22) + 33) % 22) - 11;
      data.pos[i * 3 + 1] = y;
      data.pos[i * 3 + 2] = z;
    }
    if (geo.current) (geo.current.attributes.position as THREE.BufferAttribute).needsUpdate = true;
  });
  return (
    <points frustumCulled={false} material={mat}>
      <bufferGeometry ref={geo}>
        <bufferAttribute attach="attributes-position" args={[data.pos, 3]} />
        <bufferAttribute attach="attributes-aAlpha" args={[data.alpha, 1]} />
        <bufferAttribute attach="attributes-aSize" args={[data.size, 1]} />
      </bufferGeometry>
    </points>
  );
}

export default function CargoPlane3D(props: ObjectProps) {
  return (
    <ObjectCanvas {...props} camera={{ position: [0, 2.1, 10.5], fov: 32 }}>
      <StudioEnv intensity={0.55} />
      <hemisphereLight args={['#dfe6ff', '#2a0d0b', 0.7]} />
      <directionalLight position={[4, 6, 5]} intensity={2.2} color="#fff6e6" />
      <directionalLight position={[-6, -1, -4]} intensity={1.1} color={BRAND.gold} />
      <Wisps />
      <Flight />
    </ObjectCanvas>
  );
}
