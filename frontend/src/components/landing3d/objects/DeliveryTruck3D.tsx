import { Suspense, useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { useGLTF, useTexture } from '@react-three/drei';
import * as THREE from 'three';
import { BRAND, FitGroup, ObjectCanvas, StudioEnv, useScene, type ObjectProps } from './shared';
import { PortraitFrame } from '../portraitFit';

/**
 * Door delivery: the real truck model (public/models/truck.glb, meshopt) turning slowly with
 * scroll under studio night lighting, with the real company logo on both trailer sides
 * (trailer_side_L / trailer_side_R panels, 5.26:1, text reads correctly on both sides).
 */
const TRUCK_URL = '/models/truck.glb';
const TRUCK_LOW_URL = '/models/truck-low.glb';

function makePanelTexture(logo: HTMLImageElement) {
  const W = 1580;
  const H = 300;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d')!;
  g.fillStyle = '#711612';
  g.fillRect(0, 0, W, H);
  g.fillStyle = '#d4af37';
  g.fillRect(0, H - 18, W, 8);
  // real logo (round badge) on the left, company name beside it
  const s = H * 0.92; // logo fills most of the panel height
  g.save();
  g.beginPath();
  g.arc(30 + s / 2, H / 2, s / 2, 0, Math.PI * 2);
  g.fillStyle = '#ececec';
  g.fill();
  g.clip();
  const k = Math.min(s / logo.width, s / logo.height);
  g.drawImage(logo, 30 + (s - logo.width * k) / 2, H / 2 - (logo.height * k) / 2, logo.width * k, logo.height * k);
  g.restore();
  g.fillStyle = '#ffffff';
  g.font = '700 176px "Oswald", "Arial Narrow", Impact, sans-serif';
  g.textBaseline = 'middle';
  g.fillText("ORDER CENTER", 70 + s, H / 2 - 4, W - (70 + s) - 40);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function Truck({ low }: { low: boolean }) {
  const gltf = useGLTF(low ? TRUCK_LOW_URL : TRUCK_URL, false, true);
  const logo = useTexture('/logo.png') as THREE.Texture;
  const { progress, animate } = useScene();
  const spin = useRef<THREE.Group>(null);
  const { root, wheels } = useMemo(() => {
    const r = gltf.scene.clone(true);
    const panel = makePanelTexture(logo.image as HTMLImageElement);
    const w: THREE.Object3D[] = [];
    r.traverse((o) => {
      if (o.name.startsWith('wheel_')) w.push(o);
      const m = o as THREE.Mesh;
      if (m.isMesh && o.name.startsWith('trailer_side_')) {
        const mat = (m.material as THREE.MeshStandardMaterial).clone();
        mat.map = panel;
        mat.color.set('#ffffff');
        mat.roughness = 0.5;
        m.material = mat;
      }
    });
    // centre the 17.7 m rig on the origin (its origin is under the tractor rear axles)
    const box = new THREE.Box3().setFromObject(r);
    const c = box.getCenter(new THREE.Vector3());
    r.position.set(-c.x, -box.min.y, -c.z);
    return { root: r, wheels: w };
  }, [gltf, logo]);

  useFrame((state, dt) => {
    const p = progress.current;
    const t = animate ? state.clock.elapsedTime : 0;
    // a gentle turn that keeps the 3/4 front view (red cab and the logo side toward us)
    if (spin.current) spin.current.rotation.y = -0.3 + p * 0.6 + Math.sin(t * 0.3) * 0.03;
    if (animate) for (const w of wheels) w.rotation.z -= Math.min(dt, 0.05) * 3;
  });

  return (
    <group ref={spin} scale={0.3}>
      <primitive object={root} />
    </group>
  );
}

/** Points the camera at the truck (R3F cameras look down -Z by default). */
function Aim({ target }: { target: [number, number, number] }) {
  const camera = useThree((st) => st.camera);
  useEffect(() => {
    camera.lookAt(...target);
    camera.updateProjectionMatrix();
  }, [camera, target]);
  return null;
}

const AIM: [number, number, number] = [0, -0.55, 0];

export default function DeliveryTruck3D(props: ObjectProps) {
  const low = props.quality === 'low';
  const subject = useRef<THREE.Group>(null);
  return (
    <ObjectCanvas {...props} camera={{ position: [5.5, 2.4, 6.5], fov: 34 }}>
      <Aim target={AIM} />
      <StudioEnv intensity={0.55} />
      <hemisphereLight args={['#c9d6ff', '#120a18', 0.5]} />
      {/* key: warm, from the front-left above the cab */}
      <directionalLight position={[7, 6, 3]} intensity={2.6} color="#fff1dc" />
      {/* fill on the logo side */}
      <directionalLight position={[2, 3, 8]} intensity={1.2} color="#ffe2b8" />
      {/* rim: cool, from behind, outlines the roof and the trailer */}
      <directionalLight position={[-6, 4, -6]} intensity={1.1} color="#8ea2e8" />
      <pointLight position={[3, 0.5, 3]} intensity={5} distance={10} color={BRAND.gold} />
      {/* FitGroup keeps the whole rig (plus a margin) inside narrow frames */}
      <FitGroup baseAspect={1.35} strength={1}>
        <group position={[0, -1.2, 0]}>
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.01, 0]}>
            <circleGeometry args={[3.6, 64]} />
            <meshBasicMaterial color="#1a2238" transparent opacity={0.55} />
          </mesh>
          <group ref={subject}>
            <Suspense fallback={null}>
              <Truck low={low} />
            </Suspense>
          </group>
        </group>
      </FitGroup>
      <PortraitFrame subject={subject} />
    </ObjectCanvas>
  );
}
