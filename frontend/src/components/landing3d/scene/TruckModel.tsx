import { Component, Suspense, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useGLTF, useTexture } from '@react-three/drei';
import { useFrame } from '@react-three/fiber';
import { story } from './story';
import * as THREE from 'three';
import Truck, { LOGO_URL } from './Truck';
import { makeLogoBadgeTexture } from './textures';

/**
 * Swappable truck. If a real model exists at public/models/truck.glb it replaces the
 * procedural tractor (cab + chassis); the procedural trailer and the liftable container
 * with the company logo stay, so the scroll story (orbit, crane lift) works either way.
 * Without the file (checked with a HEAD request, so nothing errors in the console) or if
 * it fails to load, the procedural truck is used.
 *
 * Model conventions (normalised automatically): any scale, any of +Z / +X facing.
 * The longest horizontal side becomes the truck length; its front is placed at the cab
 * front. If the model drives backwards, set MODEL_FLIP to true. Export the tractor
 * (cab unit) only: the trailer and container are drawn here.
 */

export const TRUCK_GLB_URL = `${import.meta.env.BASE_URL}models/truck-tractor.glb`;
const MODEL_FLIP = false;
const CAB_FRONT = 6.0;
const TRACTOR_LEN = 6.7; // cab front to fifth wheel, metres

// Start loading the model and the logo once, at import time, so the hero does not rebuild
// its canvas textures again and again while it starts up.
useTexture.preload(LOGO_URL);
useGLTF.preload(TRUCK_GLB_URL, false, true);

/** Plain stand-in while the model loads (no textures, so nothing is decoded twice). */
function LoadingRig() {
  return (
    <mesh position={[0, 1.9, CAB_FRONT - 8]}>
      <boxGeometry args={[2.5, 3.8, 16]} />
      <meshStandardMaterial color="#1a1d26" roughness={0.8} />
    </mesh>
  );
}

type Props = { quality: 'high' | 'low'; speed: number; animate: boolean; mirror?: boolean };

let probe: Promise<boolean> | null = null;
function modelExists(): Promise<boolean> {
  if (!probe) {
    probe = fetch(TRUCK_GLB_URL, { method: 'HEAD' })
      .then((r) => {
        const type = r.headers.get('content-type') || '';
        // dev servers answer unknown paths with index.html (200 text/html)
        return r.ok && !type.includes('text/html');
      })
      .catch(() => false);
  }
  return probe;
}

class ModelBoundary extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch() {
    /* fall back to the procedural tractor */
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

function GlbTractor({ speed, animate }: { speed: number; animate: boolean }) {
  const gltf = useGLTF(TRUCK_GLB_URL, false, true);
  const logo = useTexture(LOGO_URL) as THREE.Texture;
  const badge = useMemo(() => makeLogoBadgeTexture(logo.image as HTMLImageElement), [logo]);
  const { object, halfW, height, wheels, scale } = useMemo(() => {
    const root = gltf.scene.clone(true);
    root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh) {
        mesh.castShadow = false;
        mesh.receiveShadow = false;
      }
    });
    const box = new THREE.Box3().setFromObject(root);
    const size = box.getSize(new THREE.Vector3());
    const holder = new THREE.Group();
    holder.add(root);
    // face +Z: if the model is longer along X, turn it
    if (size.x > size.z) root.rotation.y = -Math.PI / 2;
    if (MODEL_FLIP) root.rotation.y += Math.PI;
    root.updateMatrixWorld(true);
    const b2 = new THREE.Box3().setFromObject(root);
    const s2 = b2.getSize(new THREE.Vector3());
    const k = TRACTOR_LEN / Math.max(0.001, s2.z);
    holder.scale.setScalar(k);
    // bottom on the road, centred on x, front at the cab front
    holder.position.set(-((b2.min.x + b2.max.x) / 2) * k, -b2.min.y * k, CAB_FRONT - b2.max.z * k);
    const wheels: THREE.Object3D[] = [];
    root.traverse((o) => {
      if (o.name.startsWith('wheel_')) wheels.push(o);
    });
    return { object: holder, halfW: (s2.x * k) / 2, height: s2.y * k, wheels, scale: k };
  }, [gltf]);
  // README: spin wheel_* about local Z (axle), radius ~0.52 m model units; forward (+X) = negative Z rotation
  useFrame((_, dt) => {
    if (!animate) return;
    const d = Math.min(dt, 0.05);
    for (const w of wheels) w.rotation.z -= ((speed * story.speedK) / (0.52 * scale)) * d;
  });
  return (
    <group>
      <primitive object={object} />
      {/* company logo on both doors (each faces outward, never mirrored) */}
      {[-1, 1].map((s) => (
        <mesh key={s} position={[s * (halfW + 0.02), height * 0.42, CAB_FRONT - 0.9]} rotation={[0, (s * Math.PI) / 2, 0]}>
          <circleGeometry args={[Math.min(0.42, height * 0.13), 48]} />
          <meshStandardMaterial map={badge} transparent roughness={0.45} emissive="#ffffff" emissiveMap={badge} emissiveIntensity={0.18} />
        </mesh>
      ))}
    </group>
  );
}

export default function TruckModel(props: Props) {
  const [hasModel, setHasModel] = useState<boolean | null>(null);
  useEffect(() => {
    let live = true;
    modelExists().then((ok) => live && setHasModel(ok));
    return () => {
      live = false;
    };
  }, []);
  const procedural = <Truck {...props} />;
  if (hasModel === null) return <LoadingRig />;
  if (!hasModel) return procedural;
  return (
    <ModelBoundary fallback={procedural}>
      <Suspense fallback={<LoadingRig />}>
        <Truck {...props} tractor={<GlbTractor speed={props.speed} animate={props.animate} />} />
      </Suspense>
    </ModelBoundary>
  );
}
