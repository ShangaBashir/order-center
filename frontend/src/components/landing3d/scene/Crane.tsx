import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { makeGlowTexture } from './textures';
import { liftFor, story } from './story';
import { CONT_CZ, CONT_TOP } from './Truck';

/**
 * Rail-mounted gantry crane that spans the road. Hidden until the scroll story reaches
 * the lift phase; it then rolls in from ahead (the truck pulls in under it), lowers the
 * spreader onto the container and lifts it (the container itself moves in Truck.tsx).
 */

const GIRDER_Y = 19;
const LEG_X = 12.6;
const LEG_Z = 6.5;
const CABLE_X = [-0.9, 0.9];
const CABLE_Z = [-4.5, 4.5];

export default function Crane({ quality }: { quality: 'high' | 'low' }) {
  const root = useRef<THREE.Group>(null);
  const spreader = useRef<THREE.Group>(null);
  const cables = useRef<THREE.Mesh[]>([]);
  const beacon = useRef<THREE.SpriteMaterial>(null);

  const m = useMemo(
    () => ({
      steel: new THREE.MeshStandardMaterial({ color: '#d99a1e', metalness: 0.55, roughness: 0.42, emissive: '#3a2604', emissiveIntensity: 0.6 }),
      dark: new THREE.MeshStandardMaterial({ color: '#1a1b20', metalness: 0.7, roughness: 0.45 }),
      cable: new THREE.MeshStandardMaterial({ color: '#9aa0aa', metalness: 0.9, roughness: 0.3 }),
      lamp: new THREE.MeshBasicMaterial({ color: new THREE.Color('#fff2dc').multiplyScalar(4), toneMapped: false }),
      red: new THREE.MeshBasicMaterial({ color: new THREE.Color('#ff3020').multiplyScalar(4), toneMapped: false }),
    }),
    [],
  );
  const glow = useMemo(() => makeGlowTexture('rgba(255,244,225,1)', 'rgba(255,190,110,0.4)'), []);
  const redGlow = useMemo(() => makeGlowTexture('rgba(255,120,100,1)', 'rgba(255,40,20,0.4)'), []);
  const target = useMemo(() => {
    const o = new THREE.Object3D();
    o.position.set(0, 0, 0);
    return o;
  }, []);

  useFrame((state) => {
    const L = liftFor(story.p);
    const g = root.current;
    if (!g) return;
    g.visible = story.p > 0.58;
    if (!g.visible) return;
    // rolls in from ahead of the truck and stops right above the container
    g.position.set(0, 0, CONT_CZ + (1 - L.craneIn) * 120);
    // the spreader follows the container until the final flight, then stays up
    const lift = Math.min(L.lift, L.raise * 7);
    const sy = CONT_TOP + L.gap + lift + 0.18;
    if (spreader.current) {
      spreader.current.position.y = sy;
      const sway = L.raise * (1 - L.fly);
      const t = state.clock.elapsedTime;
      spreader.current.rotation.z = Math.sin(t * 1.7) * 0.05 * sway;
    }
    const top = GIRDER_Y - 0.9;
    const len = Math.max(0.1, top - sy - 0.2);
    for (const c of cables.current) {
      if (!c) continue;
      c.scale.y = len;
      c.position.y = sy + 0.2 + len / 2;
    }
    if (beacon.current) beacon.current.opacity = Math.sin(state.clock.elapsedTime * 4) > 0 ? 0.95 : 0.15;
  });

  return (
    <group ref={root} visible={false}>
      {/* four legs + sill beams on the rails */}
      {[-1, 1].map((sx) => (
        <group key={sx}>
          {[-1, 1].map((sz) => (
            <mesh key={sz} position={[sx * LEG_X, GIRDER_Y / 2, sz * LEG_Z]} rotation={[sz * -0.12, 0, 0]} material={m.steel}>
              <boxGeometry args={[0.7, GIRDER_Y + 0.4, 0.7]} />
            </mesh>
          ))}
          <mesh position={[sx * LEG_X, 0.5, 0]} material={m.steel}>
            <boxGeometry args={[1.1, 1.0, LEG_Z * 2 + 3]} />
          </mesh>
          <mesh position={[sx * LEG_X, GIRDER_Y * 0.55, 0]} material={m.steel}>
            <boxGeometry args={[0.45, 0.45, LEG_Z * 1.7]} />
          </mesh>
          {/* rail */}
          <mesh position={[sx * LEG_X, 0.03, -40]} material={m.dark}>
            <boxGeometry args={[0.25, 0.06, 200]} />
          </mesh>
        </group>
      ))}
      {/* twin girders across the road */}
      {[-1, 1].map((sz) => (
        <mesh key={sz} position={[0, GIRDER_Y, sz * 1.6]} material={m.steel}>
          <boxGeometry args={[LEG_X * 2 + 3.5, 1.3, 0.9]} />
        </mesh>
      ))}
      {[-1, 1].map((sx) => (
        <mesh key={sx} position={[sx * LEG_X, GIRDER_Y + 0.2, 0]} material={m.steel}>
          <boxGeometry args={[1.2, 1.6, LEG_Z * 2 + 1]} />
        </mesh>
      ))}
      {/* operator cab + trolley */}
      <mesh position={[0, GIRDER_Y + 0.95, 0]} material={m.steel}>
        <boxGeometry args={[3.2, 0.7, 4.4]} />
      </mesh>
      <mesh position={[-2.6, GIRDER_Y - 1.4, 1.6]} material={m.dark}>
        <boxGeometry args={[1.6, 1.5, 1.6]} />
      </mesh>
      <mesh position={[-2.6, GIRDER_Y - 1.3, 2.41]} material={m.lamp}>
        <planeGeometry args={[1.3, 0.6]} />
      </mesh>
      {/* floodlights under the girders */}
      {[-6, 6].map((x) => (
        <group key={x} position={[x, GIRDER_Y - 0.75, 0]}>
          <mesh material={m.lamp}>
            <boxGeometry args={[1.4, 0.08, 0.6]} />
          </mesh>
          <sprite scale={[6, 6, 1]}>
            <spriteMaterial map={glow} transparent depthWrite={false} blending={THREE.AdditiveBlending} opacity={0.7} />
          </sprite>
        </group>
      ))}
      {quality === 'high' && (
        <>
          <spotLight position={[0, GIRDER_Y - 1, 0]} target={target} angle={0.55} penumbra={0.8} intensity={260} distance={60} decay={1.5} color="#fff0d8" />
          <primitive object={target} />
        </>
      )}
      {quality === 'low' && <pointLight position={[0, GIRDER_Y - 3, 0]} intensity={90} distance={40} decay={1.4} color="#fff0d8" />}
      {/* red aircraft beacon on top */}
      <mesh position={[0, GIRDER_Y + 1.45, 0]} material={m.red}>
        <sphereGeometry args={[0.18, 12, 8]} />
      </mesh>
      <sprite position={[0, GIRDER_Y + 1.45, 0]} scale={[3, 3, 1]}>
        <spriteMaterial ref={beacon} map={redGlow} transparent depthWrite={false} blending={THREE.AdditiveBlending} opacity={0.9} />
      </sprite>
      {/* hoist cables */}
      {CABLE_X.map((x) =>
        CABLE_Z.map((z, j) => (
          <mesh
            key={`${x}${z}`}
            ref={(r) => {
              if (r) cables.current[(x > 0 ? 2 : 0) + j] = r;
            }}
            position={[x, 10, z]}
            material={m.cable}
          >
            <cylinderGeometry args={[0.035, 0.035, 1, 6]} />
          </mesh>
        )),
      )}
      {/* spreader frame that grips the container corners */}
      <group ref={spreader} position={[0, CONT_TOP + 9, 0]}>
        <mesh material={m.steel}>
          <boxGeometry args={[2.3, 0.36, 12.0]} />
        </mesh>
        <mesh position={[0, 0.3, 0]} material={m.dark}>
          <boxGeometry args={[1.4, 0.3, 9.6]} />
        </mesh>
        {[-1, 1].map((sx) =>
          [-1, 1].map((sz) => (
            <mesh key={`${sx}${sz}`} position={[sx * 1.1, -0.18, sz * 5.95]} material={m.dark}>
              <boxGeometry args={[0.3, 0.2, 0.3]} />
            </mesh>
          )),
        )}
      </group>
    </group>
  );
}
