import { Suspense, useMemo } from 'react';
import { useGLTF } from '@react-three/drei';
import * as THREE from 'three';
import { hazardTexture, type LogoTextures } from './textures';
import { ModelBoundary, useModelUrl } from './models';

/**
 * Ground vehicles. The delivery truck uses the owner's /models/truck.glb when it
 * exists (nose assumed +X, scaled to ~12 m long), otherwise a procedural box truck
 * in the brand livery. Local frame: forward = -Z.
 */

const RED = '#711612';
const GOLD = '#d4af37';

export function LogoPanel({ logo, w, h, position, rotation, variant = 'original' }: { logo: LogoTextures; w: number; h: number; position: [number, number, number]; rotation?: [number, number, number]; variant?: 'original' | 'gold' | 'white' }) {
  const mat = useMemo(
    () => new THREE.MeshStandardMaterial({ map: logo[variant], transparent: true, roughness: 0.45, metalness: variant === 'gold' ? 0.6 : 0.1, polygonOffset: true, polygonOffsetFactor: -2, depthWrite: false }),
    [logo, variant],
  );
  return (
    <mesh position={position} rotation={rotation} material={mat}>
      <planeGeometry args={[w, h]} />
    </mesh>
  );
}

function ProceduralTruck({ logo, lightsOn = 1 }: { logo: LogoTextures; lightsOn?: number }) {
  const body = useMemo(() => new THREE.MeshStandardMaterial({ color: '#f2efe8', roughness: 0.4, metalness: 0.2 }), []);
  const red = useMemo(() => new THREE.MeshStandardMaterial({ color: RED, roughness: 0.35, metalness: 0.3 }), []);
  const gold = useMemo(() => new THREE.MeshStandardMaterial({ color: GOLD, roughness: 0.3, metalness: 0.8 }), []);
  const dark = useMemo(() => new THREE.MeshStandardMaterial({ color: '#101216', roughness: 0.3, metalness: 0.5 }), []);
  const tyre = useMemo(() => new THREE.MeshStandardMaterial({ color: '#0c0c0c', roughness: 0.9 }), []);
  const lamp = useMemo(() => new THREE.MeshBasicMaterial({ color: new THREE.Color('#fff4dc').multiplyScalar(2 * lightsOn), toneMapped: false }), [lightsOn]);
  const tail = useMemo(() => new THREE.MeshBasicMaterial({ color: new THREE.Color('#ff2a1a').multiplyScalar(1.5), toneMapped: false }), []);
  return (
    <group>
      {/* cab */}
      <mesh position={[0, 1.75, -4.6]} material={red}>
        <boxGeometry args={[2.5, 2.4, 2.2]} />
      </mesh>
      <mesh position={[0, 2.25, -5.72]} material={dark}>
        <boxGeometry args={[2.3, 1.0, 0.05]} />
      </mesh>
      <mesh position={[0, 0.95, -5.72]} material={gold}>
        <boxGeometry args={[2.3, 0.18, 0.06]} />
      </mesh>
      {[-0.95, 0.95].map((x) => (
        <mesh key={x} position={[x, 0.95, -5.75]} material={lamp}>
          <boxGeometry args={[0.4, 0.25, 0.04]} />
        </mesh>
      ))}
      {/* box body */}
      <mesh position={[0, 2.15, 0.6]} material={body}>
        <boxGeometry args={[2.55, 3.1, 7.6]} />
      </mesh>
      <mesh position={[0, 0.72, 0.6]} material={red}>
        <boxGeometry args={[2.58, 0.25, 7.62]} />
      </mesh>
      {[-0.9, 0.9].map((x) => (
        <mesh key={'t' + x} position={[x, 0.95, 4.42]} material={tail}>
          <boxGeometry args={[0.3, 0.3, 0.04]} />
        </mesh>
      ))}
      <mesh position={[0, 0.5, 0.2]} material={dark}>
        <boxGeometry args={[2.2, 0.4, 10]} />
      </mesh>
      {[-4.4, 1.6, 3.2].map((z) =>
        [-1.1, 1.1].map((x) => (
          <mesh key={z + ':' + x} position={[x, 0.5, z]} rotation={[0, 0, Math.PI / 2]} material={tyre}>
            <cylinderGeometry args={[0.5, 0.5, 0.4, 14]} />
          </mesh>
        )),
      )}
      {/* logo on both sides and the back, each facing outwards */}
      <LogoPanel logo={logo} w={2.7} h={2.7} position={[1.29, 2.2, 0.6]} rotation={[0, Math.PI / 2, 0]} />
      <LogoPanel logo={logo} w={2.7} h={2.7} position={[-1.29, 2.2, 0.6]} rotation={[0, -Math.PI / 2, 0]} />
      <LogoPanel logo={logo} w={2.2} h={2.2} position={[0, 2.2, 4.42]} />
    </group>
  );
}

/** The owner's truck: +X front, 17.7 m hitched, origin on the ground. Logo on trailer_side_L/R. */
function GlbTruck({ url, logo }: { url: string; logo: LogoTextures }) {
  const gltf = useGLTF(url, false, true);
  const scene = useMemo(() => {
    const sc = gltf.scene.clone(true);
    sc.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh && /^trailer_side_[LR]/i.test(o.name)) {
        const m = (mesh.material as THREE.MeshStandardMaterial).clone();
        m.map = logo.trailer;
        m.color.set('#ffffff');
        mesh.material = m;
      }
    });
    const holder = new THREE.Group();
    holder.rotation.y = Math.PI / 2; // +X front -> -Z
    holder.position.z = -4.4; // centre the hitched rig (origin is under the tractor's rear axles)
    holder.add(sc);
    return holder;
  }, [gltf, logo]);
  return <primitive object={scene} />;
}

export function Truck({ logo, position, rotation, lightsOn, quality = 'high' }: { logo: LogoTextures; position?: [number, number, number]; rotation?: [number, number, number]; lightsOn?: number; quality?: 'high' | 'low' }) {
  const url = useModelUrl(quality === 'low' ? ['/models/truck-low.glb', '/models/truck.glb'] : ['/models/truck.glb']);
  const fallback = <ProceduralTruck logo={logo} lightsOn={lightsOn} />;
  return (
    <group position={position} rotation={rotation}>
      {url ? (
        <ModelBoundary fallback={fallback}>
          <Suspense fallback={fallback}>
            <GlbTruck url={url} logo={logo} />
          </Suspense>
        </ModelBoundary>
      ) : (
        fallback
      )}
    </group>
  );
}

/**
 * Main-deck loader: dark grey, hazard-striped platform raised on scissor arms.
 * Built at 0.6 scale; the platform top still lands exactly at y = deckY.
 */
export function Loader({ deckY }: { deckY: number }) {
  const S = 0.6;
  const top = deckY / S; // in the unscaled frame
  const grey = useMemo(() => new THREE.MeshStandardMaterial({ color: '#3b3e44', roughness: 0.55, metalness: 0.45 }), []);
  const dark = useMemo(() => new THREE.MeshStandardMaterial({ color: '#1c1e22', roughness: 0.6, metalness: 0.4 }), []);
  const rollers = useMemo(() => new THREE.MeshStandardMaterial({ color: '#8d9299', roughness: 0.3, metalness: 0.9 }), []);
  const hazard = useMemo(() => {
    const t = hazardTexture();
    t.repeat.set(10, 1);
    return new THREE.MeshStandardMaterial({ map: t, roughness: 0.6 });
  }, []);
  const hazardShort = useMemo(() => {
    const m = hazard.clone();
    m.map = hazard.map!.clone();
    m.map.repeat.set(3, 1);
    m.map.needsUpdate = true;
    return m;
  }, [hazard]);
  const lamp = useMemo(() => new THREE.MeshBasicMaterial({ color: new THREE.Color('#ffb347').multiplyScalar(2.5), toneMapped: false }), []);
  const arm = Math.hypot(top - 1.4, 8);
  const ang = Math.atan2(top - 1.4, 8);
  return (
    <group scale={S}>
      <mesh position={[0, 0.7, 0]} material={grey}>
        <boxGeometry args={[3.6, 0.8, 12]} />
      </mesh>
      {[-1.6, 1.6].map((x) =>
        [-1, 1].map((s) => (
          <mesh key={x + ':' + s} position={[x, (top + 1.1) / 2, 0]} rotation={[s * ang, 0, 0]} material={dark}>
            <boxGeometry args={[0.25, 0.3, arm]} />
          </mesh>
        )),
      )}
      <mesh position={[0, top - 0.3, 0]} material={grey}>
        <boxGeometry args={[3.8, 0.6, 12]} />
      </mesh>
      {/* hazard-striped edges of the platform */}
      {[-1.92, 1.92].map((x) => (
        <mesh key={'h' + x} position={[x, top - 0.3, 0]} rotation={[0, x > 0 ? Math.PI / 2 : -Math.PI / 2, 0]} material={hazard}>
          <planeGeometry args={[12, 0.6]} />
        </mesh>
      ))}
      {[-6.02, 6.02].map((z) => (
        <mesh key={'e' + z} position={[0, top - 0.3, z]} rotation={[0, z > 0 ? 0 : Math.PI, 0]} material={hazardShort}>
          <planeGeometry args={[3.8, 0.6]} />
        </mesh>
      ))}
      {Array.from({ length: 10 }).map((_, i) => (
        <mesh key={i} position={[0, top + 0.02, -5 + i * 1.1]} rotation={[0, 0, Math.PI / 2]} material={rollers}>
          <cylinderGeometry args={[0.08, 0.08, 3.2, 6]} />
        </mesh>
      ))}
      {[-1.7, 1.7].map((x) => (
        <mesh key={'r' + x} position={[x, top + 0.6, 0]} material={dark}>
          <boxGeometry args={[0.1, 0.1, 12]} />
        </mesh>
      ))}
      <mesh position={[1.75, 1.2, 5.6]} material={lamp}>
        <sphereGeometry args={[0.16, 8, 8]} />
      </mesh>
      {[-4.5, 4.5].map((z) =>
        [-1.5, 1.5].map((x) => (
          <mesh key={z + 'w' + x} position={[x, 0.45, z]} rotation={[0, 0, Math.PI / 2]} material={dark}>
            <cylinderGeometry args={[0.45, 0.45, 0.4, 12]} />
          </mesh>
        )),
      )}
    </group>
  );
}

/** Contoured cargo container (ULD) with the real logo on both sides. 3 x 2.8 x 3.2 m. */
export function Container({ logo }: { logo: LogoTextures }) {
  const shell = useMemo(() => new THREE.MeshStandardMaterial({ color: '#c9ccd2', roughness: 0.35, metalness: 0.75 }), []);
  const red = useMemo(() => new THREE.MeshStandardMaterial({ color: RED, roughness: 0.4, metalness: 0.3 }), []);
  const gold = useMemo(() => new THREE.MeshStandardMaterial({ color: GOLD, roughness: 0.25, metalness: 0.85 }), []);
  return (
    <group>
      <mesh position={[0, 1.4, 0]} material={shell}>
        <boxGeometry args={[3, 2.8, 3.2]} />
      </mesh>
      <mesh position={[0, 0.08, 0]} material={red}>
        <boxGeometry args={[3.1, 0.16, 3.3]} />
      </mesh>
      <mesh position={[0, 2.82, 0]} material={gold}>
        <boxGeometry args={[3.04, 0.06, 3.24]} />
      </mesh>
      <LogoPanel logo={logo} w={2.3} h={2.3} position={[1.51, 1.45, 0]} rotation={[0, Math.PI / 2, 0]} />
      <LogoPanel logo={logo} w={2.3} h={2.3} position={[-1.51, 1.45, 0]} rotation={[0, -Math.PI / 2, 0]} />
      <LogoPanel logo={logo} w={2.3} h={2.3} position={[0, 1.45, 1.61]} />
    </group>
  );
}
