import { useEffect, useMemo, useRef, type MutableRefObject } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Environment, Lightformer } from '@react-three/drei';
import * as THREE from 'three';
import {
  CLOUD_BASE,
  CLOUD_TOP,
  KEY_FRAMES,
  airCamera,
  cityCamera,
  lerp,
  makeState,
  planePose,
  setOf,
  smooth,
  stageOf,
  type CamOut,
  type JourneyState,
} from './timeline';
import { makeLogoTextures } from './textures';
import Plane from './Plane';
import AirSet from './AirSet';
import GlobeSet, { globeCamera } from './GlobeSet';
import CitySet from './CitySet';
import DoorSet, { doorCamera } from './DoorSet';

/**
 * The heavy part of the flight journey (three + r3f + drei), lazy-loaded by
 * FlightJourney3D. One Director runs first each frame: it damps the scroll
 * progress, poses the jet, drives the camera, the light rig, fog and the fades.
 */

export const NAVY = '#05070d';

export type FlightSceneProps = {
  progressRef?: MutableRefObject<number>;
  progress?: number;
  quality: 'high' | 'low';
  dir: 'ltr' | 'rtl';
  reduced: boolean;
  running: boolean;
  labels?: { [stage: string]: string };
  onStage?: (i: number) => void;
  onReady?: () => void;
  fadeRef: MutableRefObject<HTMLDivElement | null>;
};

/**
 * The page shows six equal caption stages (floor(progress * 6)); the flight script
 * has its own stage lengths. Map one onto the other so the 3D stage always matches
 * the caption on screen.
 */
const PAGE_STOPS = [0, 1 / 6, 2 / 6, 3 / 6, 4 / 6, 5 / 6, 1];
const FLIGHT_STOPS = [0, 0.12, 0.3, 0.55, 0.75, 0.92, 1];
export function pageToFlight(q: number) {
  const x = THREE.MathUtils.clamp(q, 0, 1);
  for (let i = 1; i < PAGE_STOPS.length; i++) {
    if (x <= PAGE_STOPS[i]) {
      const t = (x - PAGE_STOPS[i - 1]) / (PAGE_STOPS[i] - PAGE_STOPS[i - 1]);
      return FLIGHT_STOPS[i - 1] + t * (FLIGHT_STOPS[i] - FLIGHT_STOPS[i - 1]);
    }
  }
  return 1;
}

type Fade = { at: number; w: number; color: string };
const FADES: Fade[] = [
  { at: 0.55, w: 0.011, color: '#02040a' },
  { at: 0.75, w: 0.011, color: '#02040a' },
  { at: 0.92, w: 0.009, color: '#02040a' },
];

function Director({ S, props }: { S: JourneyState; props: FlightSceneProps }) {
  const { camera, scene, gl, size, invalidate } = useThree();
  const cam = camera as THREE.PerspectiveCamera;
  const o = useMemo<CamOut>(() => ({ pos: new THREE.Vector3(), target: new THREE.Vector3(), fov: 50, shake: 0, roll: 0 }), []);
  const sun = useRef<THREE.DirectionalLight>(null);
  const hemi = useRef<THREE.HemisphereLight>(null);
  const first = useRef(true);
  const lastStage = useRef(-1);
  const fog = useMemo(() => new THREE.Fog('#7d6a74', 300, 9000), []);
  const readyFrames = useRef(0);
  const c1 = useMemo(() => new THREE.Color(), []);
  const c2 = useMemo(() => new THREE.Color(), []);
  if (import.meta.env.DEV) (window as unknown as { __fj: unknown }).__fj = { scene, S, gl, camera };
  // fog must exist before the first render so every material compiles with it
  if (scene.fog !== fog) scene.fog = fog;
  useEffect(
    () => () => {
      scene.fog = null;
    },
    [scene],
  );

  // reduced motion runs on demand: re-render only when the key frame changes
  useEffect(() => {
    if (!props.reduced) return;
    let raf = 0;
    let last = -1;
    const tick = () => {
      const target = pageToFlight(props.progressRef?.current ?? props.progress ?? 0);
      const k = stageOf(target);
      if (k !== last) {
        last = k;
        invalidate();
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [props.reduced, props.progressRef, props.progress, invalidate]);

  useFrame((_st, dtRaw) => {
    const dt = Math.min(dtRaw, 1 / 20);
    let target = pageToFlight(THREE.MathUtils.clamp(props.progressRef?.current ?? props.progress ?? 0, 0, 1));
    if (S.reduced) target = KEY_FRAMES[stageOf(target)];
    if (first.current || S.reduced) S.p = target;
    else S.p += (target - S.p) * (1 - Math.exp(-dt * 3.2));
    if (Math.abs(target - S.p) < 1e-5) S.p = target;
    first.current = false;
    if (!S.reduced) S.t += dt;
    else S.t = 1.0;
    S.set = setOf(S.p);
    S.stage = stageOf(S.p);
    if (S.stage !== lastStage.current) {
      lastStage.current = S.stage;
      props.onStage?.(S.stage);
    }
    planePose(S);

    const portrait = size.width / size.height < 0.85;
    if (S.set === 'air') airCamera(S, o, portrait);
    else if (S.set === 'globe') globeCamera(S, o, portrait);
    else if (S.set === 'city') cityCamera(S, o, portrait);
    else doorCamera(S, o, portrait, size.width / size.height);
    if (import.meta.env.DEV) {
      const ov = (window as unknown as { __camOverride?: { pos: number[]; target: number[]; fov?: number } }).__camOverride;
      if (ov) {
        o.pos.fromArray(ov.pos);
        o.target.fromArray(ov.target);
        if (ov.fov) o.fov = ov.fov;
      }
    }
    // keep the jet in frame on narrow screens (and on the night approach)
    if (S.planeVisible && !(S.set === 'air' && S.p < 0.12)) {
      const k = portrait ? 0.85 : S.set === 'city' ? 0.3 : S.p < 0.33 ? 0.3 : 0;
      if (k > 0) o.target.lerp(S.planePos, k);
    }
    if (portrait) o.fov += S.set === 'globe' || S.set === 'door' ? 0 : 10;

    // handheld shake (never with reduced motion)
    const sh = S.reduced ? 0 : o.shake;
    const t = S.t;
    cam.position.copy(o.pos);
    cam.up.set(0, 1, 0);
    cam.lookAt(o.target);
    if (sh > 0) {
      cam.rotateX((Math.sin(t * 23.1) * 0.6 + Math.sin(t * 37.7) * 0.4) * 0.0035 * sh);
      cam.rotateY((Math.sin(t * 19.3) * 0.6 + Math.sin(t * 41.9) * 0.4) * 0.0035 * sh);
    }
    cam.rotateZ(o.roll + (sh > 0 ? Math.sin(t * 13.7) * 0.002 * sh : 0));
    // landscape: push the subject out of the caption column (left in LTR, right in RTL)
    // with a lens shift, never by mirroring the scene
    // the page caption takes the start-side 46%: keep the subject on the other side
    const shift = portrait ? 0 : S.set === 'air' ? (S.p >= 0.12 && S.p < 0.33 ? 0.06 : 0.2) : S.set === 'door' ? 0.25 : S.set === 'city' ? 0.15 : 0.1;
    // phones: the door scene sits in the lower part, under the caption
    const shiftY = S.set === 'door' ? (portrait ? 0.12 : 0.05) : 0;
    const offX = Math.round(-shift * size.width * S.m);
    const offY = Math.round(-shiftY * size.height);
    const vo = cam.view;
    const want = offX !== 0 || offY !== 0;
    const needView = want && (!vo || !vo.enabled || vo.offsetX !== offX || vo.offsetY !== offY || vo.fullWidth !== size.width || vo.fullHeight !== size.height);
    if (needView) cam.setViewOffset(size.width, size.height, offX, offY, size.width, size.height);
    else if (!want && vo && vo.enabled) cam.clearViewOffset();
    if (Math.abs(cam.fov - o.fov) > 0.01 || needView) {
      cam.fov = o.fov;
      cam.updateProjectionMatrix();
    }

    // light rig, fog, exposure per set
    const L = sun.current,
      H = hemi.current;
    const camY = cam.position.y;
    if (S.set === 'air') {
      const above = smooth(S.planePos.y, CLOUD_BASE, CLOUD_TOP + 120);
      const inCloud = smooth(camY, CLOUD_BASE - 30, CLOUD_BASE + 25) * (1 - smooth(camY, CLOUD_TOP - 20, CLOUD_TOP + 30));
      if (L) {
        L.color.set('#ff8f5a').lerp(c1.set('#ffd29a'), above);
        L.intensity = lerp(0.9, 3.2, above);
      }
      if (H) {
        H.color.set('#5e6796').lerp(c1.set('#a9c0e6'), above);
        H.groundColor.set('#3b2a26').lerp(c1.set('#e0b88c'), above);
        H.intensity = lerp(0.75, 1.0, above);
      }
      c1.set('#6c5f72').lerp(c2.set('#d8b893'), above);
      fog.color.copy(c1).lerp(c2.set('#c9c3c4'), inCloud);
      fog.near = lerp(lerp(40, 2500, above), 0, inCloud);
      fog.far = lerp(lerp(3600, 22000, above), 260, inCloud);
      scene.environmentIntensity = lerp(0.35, 0.9, above);
      gl.toneMappingExposure = lerp(1.0, 0.9, above);
    } else if (S.set === 'globe') {
      if (L) L.intensity = 0;
      if (H) H.intensity = 0.05;
      fog.near = 1e6;
      fog.far = 2e6;
      scene.environmentIntensity = 0;
      gl.toneMappingExposure = 1.0;
    } else if (S.set === 'city') {
      const inCloud = smooth(camY, 280, 320) * (1 - smooth(camY, 370, 400));
      if (L) {
        L.color.set('#9fb4ff');
        L.intensity = 0.55;
      }
      if (H) {
        H.color.set('#2c3866');
        H.groundColor.set('#3a2412');
        H.intensity = 0.5;
      }
      fog.color.set('#0c1222').lerp(c1.set('#4a5070'), inCloud);
      fog.near = lerp(900, 0, inCloud);
      fog.far = lerp(17000, 240, inCloud);
      scene.environmentIntensity = 0.22;
      gl.toneMappingExposure = 1.15;
    } else {
      if (L) {
        L.color.set('#8fa6ff');
        L.intensity = 0.35;
      }
      if (H) {
        H.color.set('#2a3458');
        H.groundColor.set('#1a120c');
        H.intensity = 0.35;
      }
      fog.color.set('#0a1024');
      fog.near = 50;
      fog.far = 230;
      scene.environmentIntensity = 0.15;
      gl.toneMappingExposure = 1.1;
    }
    if (L) {
      L.position.copy(o.target).addScaledVector(S.sunDir, 1000);
      L.target.position.copy(o.target);
      L.target.updateMatrixWorld();
    }
    scene.background = S.set === 'door' ? c2.set(NAVY) : S.set === 'globe' ? c2.set('#040a1c') : null;

    // fades between sets and out to the page navy at the end
    const el = props.fadeRef.current;
    if (el) {
      let a = 0;
      let color = NAVY;
      for (const f of FADES) {
        const d = Math.abs(S.p - f.at);
        if (d < f.w) {
          const k = 1 - d / f.w;
          if (k > a) {
            a = k;
            color = f.color;
          }
        }
      }
      const end = smooth(S.p, 0.988, 1);
      if (end > a) {
        a = end;
        color = NAVY;
      }
      a = Math.min(1, a * 1.15);
      el.style.opacity = a.toFixed(3);
      el.style.background = color;
    }
    if (readyFrames.current < 3) {
      readyFrames.current++;
      if (readyFrames.current === 3) props.onReady?.();
    }
  }, -2);

  return (
    <>
      <directionalLight ref={sun} intensity={1} />
      <hemisphereLight ref={hemi} intensity={0.6} />
    </>
  );
}

function Scene(props: FlightSceneProps) {
  const S = useMemo(() => makeState(props.quality, props.reduced, props.dir === 'rtl' ? -1 : 1), [props.quality, props.reduced, props.dir]);
  const logo = useMemo(() => makeLogoTextures('/logo.png'), []);
  useEffect(() => () => logo.dispose(), [logo]);
  return (
    <>
      <Director S={S} props={props} />
      <Environment resolution={64} frames={1}>
        <Lightformer form="rect" intensity={2.2} color="#ffd9a8" position={[0, 5, -9]} scale={[12, 3, 1]} />
        <Lightformer form="rect" intensity={1.2} color="#9fb8ff" position={[0, 8, 6]} scale={[14, 4, 1]} />
        <Lightformer form="rect" intensity={0.6} color="#d4af37" position={[-8, 1, 0]} rotation-y={Math.PI / 2} scale={[10, 2, 1]} />
        <Lightformer form="rect" intensity={0.5} color="#ffffff" position={[8, 1, 0]} rotation-y={-Math.PI / 2} scale={[10, 2, 1]} />
      </Environment>
      <AirSet S={S} logo={logo} />
      <GlobeSet S={S} labels={props.labels} />
      <CitySet S={S} />
      <DoorSet S={S} logo={logo} />
      <Plane S={S} logo={logo} />
    </>
  );
}

export default function FlightScene(props: FlightSceneProps) {
  const high = props.quality === 'high';
  return (
    <Canvas
      className="!absolute inset-0"
      style={{ position: 'absolute', inset: 0 }}
      dpr={high ? [1, 1.75] : [1, 1.25]}
      gl={{ antialias: high, powerPreference: 'high-performance', alpha: false }}
      camera={{ fov: 45, near: 0.3, far: 60000, position: [140, 10, 6] }}
      frameloop={!props.running ? 'never' : props.reduced ? 'demand' : 'always'}
      onCreated={({ gl }) => {
        gl.toneMapping = THREE.ACESFilmicToneMapping;
        gl.setClearColor(NAVY);
      }}
    >
      <Scene {...props} />
    </Canvas>
  );
}
