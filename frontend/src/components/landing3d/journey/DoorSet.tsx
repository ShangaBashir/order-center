import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { lerp, smooth, type CamOut, type JourneyState } from './timeline';
import { glowTexture, parcelTexture, windowsTexture, type LogoTextures } from './textures';
import { Truck } from './Vehicles';

/**
 * Stage 5: the parcel is carried from the Order Center truck to a front door that
 * opens onto a warm hallway. The page then fades to its dark navy.
 */

const DOOR_W = 1.2;
const DOOR_H = 2.3;
const STEP = 0.3;

export function doorCamera(S: JourneyState, o: CamOut, portrait: boolean) {
  // a wide, slowly pushing shot: the lit doorway on one side, the whole truck at the kerb
  const k = smooth(S.p, 0.92, 0.99);
  if (portrait) {
    o.pos.set(lerp(12, 11, k), lerp(7, 6, k), lerp(70, 62, k));
    o.target.set(lerp(11.5, 10.5, k), lerp(3.2, 3.0, k), 3.5);
    o.fov = lerp(50, 48, k);
  } else {
    o.pos.set(lerp(10, 10, k), lerp(3.6, 3.2, k), lerp(34, 31.5, k));
    o.target.set(lerp(10.5, 10.5, k), lerp(2.4, 2.2, k), lerp(3.5, 2.5, k));
    o.fov = lerp(44, 42, k);
  }
  o.shake = 0;
  o.roll = 0;
}

export default function DoorSet({ S, logo }: { S: JourneyState; logo: LogoTextures }) {
  const root = useRef<THREE.Group>(null);
  const door = useRef<THREE.Group>(null);
  const parcel = useRef<THREE.Group>(null);
  const inside = useRef<THREE.PointLight>(null);
  const spill = useRef<THREE.Mesh>(null);
  const pTex = useMemo(() => parcelTexture(null), []);
  useEffect(() => {
    // draw the real logo onto the cardboard once it has loaded
    let alive = true;
    const img = new Image();
    img.onload = () => alive && pTex.redraw(img);
    img.src = '/logo.png';
    return () => {
      alive = false;
      pTex.texture.dispose();
    };
  }, [pTex]);
  const win = useMemo(() => windowsTexture(0.8, 21), []);
  const glow = useMemo(() => glowTexture('rgba(255,240,210,1)', 'rgba(255,170,80,0.35)'), []);
  const spillTex = useMemo(() => glowTexture('rgba(255,200,130,0.9)', 'rgba(255,160,70,0.3)'), []);
  const parcelMat = useMemo(() => new THREE.MeshStandardMaterial({ map: pTex.texture, roughness: 0.85 }), [pTex]);
  useFrame(() => {
    if (!root.current) return;
    root.current.visible = S.set === 'door';
    if (!root.current.visible) return;
    const p = S.p;
    const open = smooth(p, 0.945, 0.97);
    if (door.current) door.current.rotation.y = open * 1.35;
    if (inside.current) inside.current.intensity = 2 + open * 30;
    if (spill.current) (spill.current.material as THREE.MeshBasicMaterial).opacity = open * 0.9;
    if (parcel.current) {
      const c = smooth(p, 0.922, 0.958);
      const bob = Math.sin(c * Math.PI * 6) * 0.04 * (1 - c);
      const hand = smooth(p, 0.965, 0.985);
      parcel.current.position.set(lerp(5.5, 0.05, c), lerp(1.15, 1.05, c) + bob, lerp(5.2, 0.9, c) - hand * 0.9);
      parcel.current.rotation.y = lerp(0.5, 0.15, c);
    }
  });
  return (
    <group ref={root} visible={false}>
      {/* street + pavement */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[10, 0, 40]}>
        <planeGeometry args={[240, 120]} />
        <meshStandardMaterial color="#17181c" roughness={0.6} metalness={0.1} />
      </mesh>
      <mesh position={[0, 0.08, 2.6]}>
        <boxGeometry args={[80, 0.16, 5]} />
        <meshStandardMaterial color="#4a4842" roughness={0.9} />
      </mesh>
      {/* facade */}
      <group>
        <mesh position={[-(4 + DOOR_W / 2) / 2 - DOOR_W / 4, 3, -0.15]}>
          <boxGeometry args={[4 + DOOR_W / 2 - DOOR_W / 2, 6, 0.3]} />
          <meshStandardMaterial color="#c9b896" roughness={0.9} />
        </mesh>
        <mesh position={[(4 + DOOR_W / 2) / 2 + DOOR_W / 4, 3, -0.15]}>
          <boxGeometry args={[4 + DOOR_W / 2 - DOOR_W / 2, 6, 0.3]} />
          <meshStandardMaterial color="#c9b896" roughness={0.9} />
        </mesh>
        <mesh position={[0, (6 + DOOR_H + STEP) / 2, -0.15]}>
          <boxGeometry args={[DOOR_W + 0.02, 6 - DOOR_H - STEP, 0.3]} />
          <meshStandardMaterial color="#c9b896" roughness={0.9} />
        </mesh>
        {/* frame */}
        <mesh position={[0, STEP + DOOR_H + 0.08, 0.02]}>
          <boxGeometry args={[DOOR_W + 0.4, 0.16, 0.12]} />
          <meshStandardMaterial color="#711612" roughness={0.5} />
        </mesh>
        {[-1, 1].map((s) => (
          <mesh key={s} position={[s * (DOOR_W / 2 + 0.1), STEP + DOOR_H / 2, 0.02]}>
            <boxGeometry args={[0.16, DOOR_H, 0.12]} />
            <meshStandardMaterial color="#711612" roughness={0.5} />
          </mesh>
        ))}
        {/* windows */}
        {[-2.6, 2.6].map((x) => (
          <mesh key={x} position={[x, 1.9, 0.01]}>
            <planeGeometry args={[1.4, 1.5]} />
            <meshStandardMaterial color="#111" emissive="#ffffff" emissiveMap={win} emissiveIntensity={1.2} />
          </mesh>
        ))}
        {[-2.6, 0, 2.6].map((x) => (
          <mesh key={'u' + x} position={[x, 4.4, 0.01]}>
            <planeGeometry args={[1.3, 1.2]} />
            <meshStandardMaterial color="#111" emissive="#ffffff" emissiveMap={win} emissiveIntensity={x === 0 ? 0.2 : 0.9} />
          </mesh>
        ))}
      </group>
      {/* step */}
      <mesh position={[0, STEP / 2, 0.45]}>
        <boxGeometry args={[DOOR_W + 0.8, STEP, 0.9]} />
        <meshStandardMaterial color="#8d8a83" roughness={0.9} />
      </mesh>
      {/* hallway behind the door */}
      <mesh position={[0, STEP + DOOR_H / 2, -2.4]}>
        <planeGeometry args={[3, 3]} />
        <meshStandardMaterial color="#5a3a22" emissive="#ffb35c" emissiveIntensity={0.9} />
      </mesh>
      <mesh position={[-1.2, STEP + DOOR_H / 2, -1.3]} rotation={[0, Math.PI / 2, 0]}>
        <planeGeometry args={[2.4, 3]} />
        <meshStandardMaterial color="#6b4a30" emissive="#ff9e48" emissiveIntensity={0.35} />
      </mesh>
      <mesh position={[1.2, STEP + DOOR_H / 2, -1.3]} rotation={[0, -Math.PI / 2, 0]}>
        <planeGeometry args={[2.4, 3]} />
        <meshStandardMaterial color="#6b4a30" emissive="#ff9e48" emissiveIntensity={0.35} />
      </mesh>
      <pointLight ref={inside} position={[0, 1.9, -1.0]} color="#ffb766" intensity={2} distance={12} decay={1.5} />
      <mesh ref={spill} rotation={[-Math.PI / 2, 0, 0]} position={[0, STEP + 0.01, 0.9]}>
        <planeGeometry args={[2.6, 2.6]} />
        <meshBasicMaterial map={spillTex} transparent opacity={0} blending={THREE.AdditiveBlending} depthWrite={false} toneMapped={false} />
      </mesh>
      {/* door leaf, hinged on the left */}
      <group ref={door} position={[-DOOR_W / 2, STEP, -0.08]}>
        <mesh position={[DOOR_W / 2, DOOR_H / 2, 0]}>
          <boxGeometry args={[DOOR_W, DOOR_H, 0.07]} />
          <meshStandardMaterial color="#4a1e14" roughness={0.45} />
        </mesh>
        <mesh position={[DOOR_W - 0.15, DOOR_H / 2, 0.06]}>
          <sphereGeometry args={[0.045, 12, 12]} />
          <meshStandardMaterial color="#d4af37" metalness={0.9} roughness={0.2} />
        </mesh>
      </group>
      {/* lamp above the door */}
      <mesh position={[0, STEP + DOOR_H + 0.45, 0.12]}>
        <boxGeometry args={[0.22, 0.3, 0.18]} />
        <meshBasicMaterial color={new THREE.Color('#ffe2b0').multiplyScalar(2)} toneMapped={false} />
      </mesh>
      <sprite position={[0, STEP + DOOR_H + 0.45, 0.25]} scale={1.8}>
        <spriteMaterial map={glow} transparent blending={THREE.AdditiveBlending} depthWrite={false} toneMapped={false} />
      </sprite>
      <pointLight position={[0, STEP + DOOR_H + 0.4, 0.6]} color="#ffc27a" intensity={9} distance={9} decay={1.6} />
      {/* parcel with the real logo */}
      <group ref={parcel}>
        <mesh material={parcelMat}>
          <boxGeometry args={[0.6, 0.45, 0.45]} />
        </mesh>
      </group>
      {/* the Order Center truck at the kerb, cab towards the door, logo side to the camera */}
      <Truck logo={logo} quality={S.quality} position={[14.5, 0, 7.6]} rotation={[0, Math.PI / 2, 0]} />
      {/* warm porch / street light on the truck side, cool moon rim light from behind */}
      <pointLight position={[10, 7, 15]} color="#ffcf8f" intensity={140} distance={40} decay={1.5} />
      <pointLight position={[20, 6, 13]} color="#ffd9a8" intensity={90} distance={30} decay={1.5} />
      <directionalLight position={[10, 14, -12]} color="#9fb4ff" intensity={1.6} />
      <hemisphereLight color="#3a4a7a" groundColor="#2a1a10" intensity={0.6} />
      {/* street lamp beside the truck */}
      <mesh position={[25, 3, 4.6]}>
        <cylinderGeometry args={[0.08, 0.1, 6, 8]} />
        <meshStandardMaterial color="#2b2d33" metalness={0.6} roughness={0.4} />
      </mesh>
      <sprite position={[25, 6.1, 4.6]} scale={2.4}>
        <spriteMaterial map={glow} transparent blending={THREE.AdditiveBlending} depthWrite={false} toneMapped={false} />
      </sprite>
    </group>
  );
}
