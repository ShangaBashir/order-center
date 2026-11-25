import { useEffect, useRef } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Environment, Lightformer } from '@react-three/drei';
import * as THREE from 'three';
import Truck from './Truck';
import { City, ContainerYard, Lamps, Rain, Road, Sky } from './World';

/**
 * The heavy part of the hero (three.js + r3f + drei). Loaded with React.lazy from
 * Hero3DScene, so this chunk is only fetched on the page that shows the hero.
 */

export type NightRoadSceneProps = {
  quality: 'high' | 'low';
  dir: 'ltr' | 'rtl';
  running: boolean;
  animate: boolean;
  onReady: () => void;
  onFail: () => void;
};

const SPEED = 15; // m/s of the scrolling world

function CameraRig({ dir, animate }: { dir: 'ltr' | 'rtl'; animate: boolean }) {
  const { camera, size } = useThree();
  const pointer = useRef({ x: 0, y: 0 });
  const smooth = useRef({ x: 0, y: 0 });
  const scroll = useRef(0);

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      pointer.current.x = (e.clientX / window.innerWidth) * 2 - 1;
      pointer.current.y = (e.clientY / window.innerHeight) * 2 - 1;
    };
    const onScroll = () => {
      scroll.current = Math.min(1, window.scrollY / Math.max(1, window.innerHeight));
    };
    window.addEventListener('pointermove', onMove, { passive: true });
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('scroll', onScroll);
    };
  }, []);

  const target = useRef(new THREE.Vector3());
  useFrame((state, dt) => {
    const portrait = size.width / size.height < 0.9;
    const m = dir === 'rtl' ? -1 : 1;
    const k = 1 - Math.pow(0.04, Math.min(dt, 0.05));
    if (animate) {
      smooth.current.x += (pointer.current.x - smooth.current.x) * k;
      smooth.current.y += (pointer.current.y - smooth.current.y) * k;
    }
    const t = animate ? state.clock.elapsedTime : 0;
    const drift = Math.sin(t * 0.17) * 0.35;
    const px = smooth.current.x;
    const py = smooth.current.y;
    const s = scroll.current;
    if (portrait) {
      camera.position.set(m * (8.6 + drift * 0.5 + px * 0.4), 3.2 - py * 0.2 + s * 1.2, 30 + Math.cos(t * 0.13) * 0.3);
      // portrait: truck centred in the lower half, headline space above
      target.current.set(m * 1.2, 4.6 + s * 0.6, -2.5);
    } else {
      camera.position.set(m * (9.4 + drift + px * 1.0), 1.9 - py * 0.4 + s * 1.5, 17.5 + Math.cos(t * 0.13) * 0.4);
      // look to the text side of the truck so the truck sits on the opposite half
      target.current.set(m * -4.2, 2.6 + s * 0.5, -1.5);
    }
    camera.lookAt(target.current);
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

export default function NightRoadScene({ quality, dir, running, animate, onReady, onFail }: NightRoadSceneProps) {
  const high = quality === 'high';
  const frameloop = !running ? 'never' : animate ? 'always' : 'demand';
  return (
    <Canvas
      className="!absolute inset-0"
      style={{ position: 'absolute', inset: 0 }}
      frameloop={frameloop}
      dpr={high ? [1, 1.5] : [1, 1]}
      gl={{ antialias: high, powerPreference: 'high-performance', alpha: false, stencil: false }}
      camera={{ fov: 42, near: 0.5, far: 900, position: [9, 2, 15] }}
      onCreated={({ gl }) => {
        gl.toneMapping = THREE.ACESFilmicToneMapping;
        gl.toneMappingExposure = 1.05;
        gl.setClearColor('#05060a');
        gl.domElement.addEventListener('webglcontextlost', (e) => {
          e.preventDefault();
          onFail();
        });
      }}
    >
      <fogExp2 attach="fog" args={['#0d0809', high ? 0.011 : 0.013]} />
      <Sky />
      <hemisphereLight args={['#33405e', '#1a0d08', 0.3]} />
      {/* warm fill on the cab front from the next lamp ahead */}
      <pointLight position={[-3.5, 4.5, 11]} intensity={22} distance={10} decay={1.2} color="#ffb070" />
      <directionalLight position={[-12, 18, -20]} intensity={0.9} color="#ffb070" />
      <directionalLight position={[14, 8, 22]} intensity={0.35} color="#8fa6d8" />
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
      <Truck quality={quality} speed={SPEED} animate={animate} />
      {high && (
        // wet-road reflection: the truck and lamps drawn upside-down under the semi-transparent road
        <group scale={[1, -1, 1]}>
          <Truck quality={quality} speed={SPEED} animate={animate} mirror />
          <Lamps quality={quality} speed={SPEED} animate={animate} mirror />
        </group>
      )}
      {high && <Rain animate={animate} />}

      <CameraRig dir={dir} animate={animate} />
      <ReadySignal onReady={onReady} />
    </Canvas>
  );
}
