import { Suspense, useEffect, useMemo, useRef, type MutableRefObject } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Environment, Lightformer } from '@react-three/drei';
import * as THREE from 'three';
import { CONT_CZ, CONT_TOP } from './Truck';
import TruckModel from './TruckModel';
import Crane from './Crane';
import { clamp01, easeInOut, LIFT_END, LIFT_START, liftFor, ORBIT_END, ORBIT_START, seg, smooth, speedFor, story } from './story';
import { City, ContainerYard, Lamps, Rain, Road, Sky, TrafficTrails } from './World';

/**
 * The heavy part of the hero (three.js + r3f + drei). Loaded with React.lazy from
 * Hero3DScene, so this chunk is only fetched on the page that shows the hero.
 */

export type NightRoadSceneProps = {
  quality: 'high' | 'low';
  dir: 'ltr' | 'rtl';
  running: boolean;
  animate: boolean;
  /** scroll progress 0..1 through the pinned hero (read every frame) */
  progressRef: MutableRefObject<number>;
  onReady: () => void;
  onFail: () => void;
};

const SPEED = 15; // m/s of the scrolling world
const UP = new THREE.Vector3(0, 1, 0);

/** Damps the page progress into the shared story state (before everything else). */
function StoryDriver({ progressRef, animate }: { progressRef: MutableRefObject<number>; animate: boolean }) {
  const invalidate = useThree((s) => s.invalidate);
  const first = useRef(true);
  useEffect(() => {
    // reduced motion renders on demand: redraw when the page scrolls
    if (animate) return;
    const on = () => invalidate();
    window.addEventListener('scroll', on, { passive: true });
    return () => window.removeEventListener('scroll', on);
  }, [animate, invalidate]);
  useFrame((_, dt) => {
    const target = clamp01(Number.isFinite(progressRef.current) ? progressRef.current : 0);
    story.target = target;
    if (!animate || first.current) story.p = target;
    else {
      const k = 1 - Math.exp(-Math.min(dt, 0.1) * 3.2);
      story.p += (target - story.p) * k;
      if (Math.abs(target - story.p) < 1e-4) story.p = target;
    }
    first.current = false;
    story.speedK = speedFor(story.p);
  }, -10);
  return null;
}

function CameraRig({ dir, animate }: { dir: 'ltr' | 'rtl'; animate: boolean }) {
  const { camera, size } = useThree();
  const pointer = useRef({ x: 0, y: 0 });
  const smoothPtr = useRef({ x: 0, y: 0 });

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      pointer.current.x = (e.clientX / window.innerWidth) * 2 - 1;
      pointer.current.y = (e.clientY / window.innerHeight) * 2 - 1;
    };
    window.addEventListener('pointermove', onMove, { passive: true });
    return () => window.removeEventListener('pointermove', onMove);
  }, []);

  const v = useMemo(
    () => ({
      pos: new THREE.Vector3(),
      tgt: new THREE.Vector3(),
      t0: new THREE.Vector3(),
      c: new THREE.Vector3(),
      fwd: new THREE.Vector3(),
      right: new THREE.Vector3(),
    }),
    [],
  );

  useFrame((state, dt) => {
    const portrait = size.width / size.height < 0.9;
    const m = dir === 'rtl' ? -1 : 1;
    const k = 1 - Math.pow(0.04, Math.min(dt, 0.05));
    if (animate) {
      smoothPtr.current.x += (pointer.current.x - smoothPtr.current.x) * k;
      smoothPtr.current.y += (pointer.current.y - smoothPtr.current.y) * k;
    }
    const t = animate ? state.clock.elapsedTime : 0;
    const drift = Math.sin(t * 0.17) * 0.35;
    const p = story.p;
    const { pos, tgt, t0, c } = v;

    // --- 1. intro pose (cinematic front three-quarter view) ---
    // orbit centre: middle of the truck
    c.set(0, portrait ? 2.6 : 2.2, -1.5);
    // the truck is centred by the look target and then moved on screen with a lens shift
    // (projection offset), so the headline column stays clear: LTR x≈68%, RTL x≈32%;
    // phones: bottom 40% of the screen.
    let baseX: number, baseY: number, baseZ: number;
    if (portrait) {
      baseX = 13 + drift * 0.5;
      baseY = 3.4;
      baseZ = 26 + Math.cos(t * 0.13) * 0.3;
    } else {
      baseX = 8.2 + drift * 0.8;
      baseY = 2.3;
      baseZ = 12.5 + Math.cos(t * 0.13) * 0.4;
    }
    t0.copy(c);
    const dx = baseX;
    const dz = baseZ - c.z;
    const r0 = Math.hypot(dx, dz);
    const th0 = Math.atan2(dx, dz);

    // --- 2. full 360 orbit ---
    const o = easeInOut(seg(p, ORBIT_START, ORBIT_END));
    const lift = easeInOut(seg(p, LIFT_START, LIFT_END - 0.04));
    const theta = th0 + o * Math.PI * 2 + lift * 0.35;
    const bump = Math.sin(o * Math.PI);
    const rOrbit = r0 * (1 + (portrait ? 0.3 : 0.12) * bump);
    // --- 3. crane angle: closer and high above ---
    const r = rOrbit + ((portrait ? 22 : 15) - rOrbit) * lift;
    const y = baseY + bump * 3.2 + Math.sin(o * Math.PI * 2) * 0.8 + lift * ((portrait ? 30 : 22) - baseY);
    pos.set(c.x + m * Math.sin(theta) * r, y, c.z + Math.cos(theta) * r);

    // look target: text-side offset in the intro, truck centre in the orbit, container in the lift
    const w = smooth(seg(p, 0.06, 0.24));
    tgt.copy(t0).lerp(c, w);
    const L = liftFor(p);
    const contY = CONT_TOP - 1.35 + L.lift;
    tgt.lerp(v.fwd.set(0, Math.min(contY, CONT_TOP + 5), CONT_CZ), lift * 0.85);

    // --- 4. container flies away: camera follows it upward ---
    if (L.fly > 0) {
      // pull back and follow the container up into the sky, crane and city below
      const f = smooth(L.fly);
      const back = f * (portrait ? 34 : 26);
      v.right.set(pos.x - c.x, 0, pos.z - c.z).normalize();
      pos.addScaledVector(v.right, back);
      pos.y += L.lift * 0.45;
      tgt.lerp(v.fwd.set(0, contY, CONT_CZ + L.forward), smooth(Math.min(1, L.fly * 2.5)));
    }

    // small mouse parallax, in screen space
    v.fwd.copy(tgt).sub(pos).normalize();
    v.right.crossVectors(v.fwd, UP).normalize();
    const px = smoothPtr.current.x;
    const py = smoothPtr.current.y;
    pos.addScaledVector(v.right, px * (portrait ? 0.4 : 0.9));
    pos.y += -py * (portrait ? 0.2 : 0.4);
    if (pos.y < 0.6) pos.y = 0.6;
    camera.position.copy(pos);
    camera.lookAt(tgt);

    // lens shift: intro framing beside the headline, easing back to centre for the orbit
    const shiftK = 1 - w;
    const sx = (portrait ? m * 0.08 : m * 0.42) * shiftK;
    const sy = (portrait ? -0.52 : -0.08) * shiftK;
    const cam = camera as THREE.PerspectiveCamera;
    cam.updateProjectionMatrix();
    cam.projectionMatrix.elements[8] = -sx;
    cam.projectionMatrix.elements[9] = -sy;
    cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
  });
  return null;
}

function ReadySignal({ onReady }: { onReady: () => void }) {
  const frames = useRef(0);
  const done = useRef(false);
  const invalidate = useThree((s) => s.invalidate);
  useFrame(() => {
    frames.current += 1;
    if (!done.current && frames.current >= 2) {
      done.current = true;
      onReady();
    } else if (!done.current) {
      invalidate();
    }
  });
  return null;
}

export default function NightRoadScene({ quality, dir, running, animate, progressRef, onReady, onFail }: NightRoadSceneProps) {
  const high = quality === 'high';
  const frameloop = !running ? 'never' : animate ? 'always' : 'demand';
  return (
    <Canvas
      className="!absolute inset-0"
      style={{ position: 'absolute', inset: 0 }}
      frameloop={frameloop}
      dpr={high ? [1, 1.5] : [1, 1.25]}
      gl={{ antialias: high, powerPreference: 'high-performance', alpha: false, stencil: false }}
      camera={{ fov: 42, near: 0.5, far: 900, position: [9, 2, 15] }}
      onCreated={({ gl }) => {
        gl.toneMapping = THREE.ACESFilmicToneMapping;
        gl.toneMappingExposure = high ? 1.35 : 1.5;
        gl.setClearColor('#05060a');
        gl.domElement.addEventListener('webglcontextlost', (e) => {
          e.preventDefault();
          onFail();
        });
      }}
    >
      {/* depth fog: clear near the truck, the city fades into a warm haze */}
      <fog attach="fog" args={['#140a0a', 20, high ? 210 : 180]} />
      <Sky />
      <hemisphereLight args={['#4a5c88', '#1a0d08', 0.55]} />
      {/* warm fill on the cab front from the next lamp ahead */}
      <pointLight position={[-3.5, 4.5, 11]} intensity={70} distance={0} decay={2} color="#ffb070" />
      {/* key (warm, from the city glow behind), front fill, and a cool blue moonlight rim */}
      <directionalLight position={[-12, 18, -20]} intensity={1.6} color="#ffb070" />
      <directionalLight position={[14, 8, 22]} intensity={0.9} color="#a9bce6" />
      <directionalLight position={[18, 26, -30]} intensity={1.4} color="#7fa2ff" />
      <directionalLight position={[-20, 14, 26]} intensity={0.6} color="#9fb6ff" />
      <Environment resolution={high ? 256 : 64} frames={1}>
        <Lightformer form="rect" intensity={4} color="#ffae5c" position={[0, 9, -6]} scale={[16, 1.2, 1]} rotation-x={Math.PI / 2} />
        <Lightformer form="rect" intensity={2.5} color="#ff8a3a" position={[-12, 5, 0]} scale={[30, 2, 1]} rotation-y={Math.PI / 2} />
        <Lightformer form="rect" intensity={2} color="#ffd9a8" position={[12, 5, 0]} scale={[30, 2, 1]} rotation-y={-Math.PI / 2} />
        <Lightformer form="ring" intensity={1.2} color="#5a6a9a" position={[0, 12, 20]} scale={8} />
        <Lightformer form="rect" intensity={3} color="#ffc48a" position={[-6, 4, 22]} scale={[14, 3, 1]} />
        <Lightformer form="rect" intensity={1.5} color="#9fb4e0" position={[10, 7, 18]} scale={[6, 10, 1]} />
        <Lightformer form="rect" intensity={0.6} color="#2a1810" position={[0, -2, 0]} scale={[40, 40, 1]} rotation-x={-Math.PI / 2} />
      </Environment>

      <Road quality={quality} speed={SPEED} animate={animate} />
      <Lamps quality={quality} speed={SPEED} animate={animate} />
      <City quality={quality} />
      <ContainerYard />
      <Suspense fallback={null}>
        <TruckModel quality={quality} speed={SPEED} animate={animate} />
      </Suspense>
      <Crane quality={quality} />
      {high && (
        // wet-road reflection: the truck and lamps drawn upside-down under the semi-transparent road
        <group scale={[1, -1, 1]}>
          <Suspense fallback={null}>
            <TruckModel quality={quality} speed={SPEED} animate={animate} mirror />
          </Suspense>
          <Lamps quality={quality} speed={SPEED} animate={animate} mirror />
        </group>
      )}
      <TrafficTrails animate={animate} count={high ? 12 : 6} />
      {high && <Rain animate={animate} />}

      <StoryDriver progressRef={progressRef} animate={animate} />
      <CameraRig dir={dir} animate={animate} />
      <ReadySignal onReady={onReady} />
    </Canvas>
  );
}
