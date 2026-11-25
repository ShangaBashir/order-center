import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { lerp, smooth, type CamOut, type JourneyState } from './timeline';
import { glowTexture, litWindowTexture, parcelTexture, shopWindowTexture, type LogoTextures } from './textures';
import { NightSky } from './CitySet';
import { Truck } from './Vehicles';

/**
 * Stage 5: the parcel is carried from the Order Center truck to a front door that
 * opens onto a warm hallway. The page then fades to its dark navy.
 */

const DOOR_W = 1.2;
const DOOR_H = 2.3;
const STEP = 0.3;
/** the truck stands at an angle, cab towards the viewer, trailer backing into the depth */
const TRUCK_YAW = Math.PI / 2 + 0.62;
const TRUCK_POS = new THREE.Vector3(10.2, 0, 6.2);
const T_FWD = new THREE.Vector3(-Math.sin(TRUCK_YAW), 0, -Math.cos(TRUCK_YAW)); // cab direction
const T_LEFT = new THREE.Vector3(Math.sin(TRUCK_YAW - Math.PI / 2), 0, Math.cos(TRUCK_YAW - Math.PI / 2)); // logo side normal
const T_FRONT = TRUCK_POS.clone().addScaledVector(T_FWD, 8.75);
const truckPt = (along: number, side: number, y: number) => TRUCK_POS.clone().addScaledVector(T_FWD, along).addScaledVector(T_LEFT, side).setY(y);
const DOOR_MOON = new THREE.Vector3(0.75, 0.32, -1);
/** [x, z, width, length, colour] elongated reflections on the wet road */
const REFLECTIONS: [number, number, number, number, string][] = [
  [-3.4, 9.5, 1.2, 8, '#ffcf8a'],
  [-10.2, 9, 3.5, 7, '#ffd39a'],
  [0, 8, 1.4, 6, '#ffb766'],
  [1.5, 12, 1.0, 9, '#fff1d6'],
];

// what must be in frame: the doorway (with a bit of house) and the whole truck + trailer
const FIT_POINTS = [
  [-1.0, 0.3, 0.2],
  [-1.0, 3.0, 0.2],
  [1.0, 0.3, 0.6],
].map(([x, y, z]) => new THREE.Vector3(x, y, z));
for (const a of [-8.9, 8.9]) for (const sd of [-1.3, 1.3]) for (const y of [0, 4.1]) FIT_POINTS.push(truckPt(a, sd, y));
const FIT_CENTER = new THREE.Vector3(6, 2.0, 5);
const _fitCam = new THREE.PerspectiveCamera();
const _pt = new THREE.Vector3();

/**
 * Low, street-level 3/4 view: the red cab and the logo side of the trailer both
 * read, the lit doorway beside them. The camera distance is solved every frame so
 * the whole group fits the free part of the frame (47% of the width on desktop,
 * the Director's lens shift then moves it into the right 55% in LTR / left 55% in
 * RTL; on phones about 90% of the width in the lower half). Never mirrored for RTL.
 */
export function doorCamera(S: JourneyState, o: CamOut, portrait: boolean, aspect = 16 / 9) {
  const k = smooth(S.p, 0.92, 0.99);
  const dir = _pt.set(lerp(-0.5, -0.42, k), lerp(0.045, 0.04, k), 0.86).normalize();
  const fov = portrait ? 40 : 40;
  const spanX = portrait ? 1.84 : 1.0; // NDC units (2 = full width)
  const spanY = portrait ? 0.9 : 1.1;
  _fitCam.fov = fov;
  _fitCam.aspect = aspect;
  _fitCam.near = 0.3;
  _fitCam.far = 1000;
  _fitCam.updateProjectionMatrix();
  let dist = 40;
  const d = dir.clone();
  for (let it = 0; it < 5; it++) {
    _fitCam.position.copy(FIT_CENTER).addScaledVector(d, dist);
    _fitCam.lookAt(FIT_CENTER);
    _fitCam.updateMatrixWorld();
    let x0 = Infinity,
      x1 = -Infinity,
      y0 = Infinity,
      y1 = -Infinity;
    const v = new THREE.Vector3();
    for (const p of FIT_POINTS) {
      v.copy(p).project(_fitCam);
      x0 = Math.min(x0, v.x);
      x1 = Math.max(x1, v.x);
      y0 = Math.min(y0, v.y);
      y1 = Math.max(y1, v.y);
    }
    const r = Math.max((x1 - x0) / spanX, (y1 - y0) / spanY);
    dist *= 0.35 + 0.65 * r;
  }
  dist *= lerp(1.04, 1, k); // a slow push-in
  o.pos.copy(FIT_CENTER).addScaledVector(d, dist);
  o.target.copy(FIT_CENTER);
  o.fov = fov;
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
  const win = useMemo(litWindowTexture, []);
  const glow = useMemo(() => glowTexture('rgba(255,240,210,1)', 'rgba(255,170,80,0.35)'), []);
  const spillTex = useMemo(() => glowTexture('rgba(255,200,130,0.9)', 'rgba(255,160,70,0.3)'), []);
  const shopTex = useMemo(shopWindowTexture, []);
  const pool = useMemo(() => glowTexture('rgba(255,210,140,0.55)', 'rgba(255,170,80,0.18)'), []);
  const streak = useMemo(() => glowTexture('rgba(255,230,190,0.8)', 'rgba(255,170,80,0.2)'), []);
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
      parcel.current.position.set(lerp(T_FRONT.x + 0.5, 0.05, c), lerp(1.15, 1.05, c) + bob, lerp(5.2, 0.9, c) - hand * 0.9);
      parcel.current.rotation.y = lerp(0.5, 0.15, c);
    }
  });
  return (
    <group ref={root} visible={false}>
      <NightSky moon={DOOR_MOON} />
      {/* wet street: dark, a little glossy */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[10, 0, 40]}>
        <planeGeometry args={[260, 120]} />
        <meshStandardMaterial color="#0f1014" roughness={0.95} metalness={0} envMapIntensity={0.03} />
      </mesh>
      {/* lane markings */}
      {Array.from({ length: 14 }).map((_, i) => (
        <mesh key={'lm' + i} rotation={[-Math.PI / 2, 0, 0]} position={[-30 + i * 6, 0.015, 12.5]}>
          <planeGeometry args={[3, 0.18]} />
          <meshStandardMaterial color="#8d8a80" roughness={0.6} />
        </mesh>
      ))}
      {/* sidewalk + curb */}
      <mesh position={[5, 0.08, 2.6]}>
        <boxGeometry args={[80, 0.16, 5.2]} />
        <meshStandardMaterial color="#4b4943" roughness={0.85} />
      </mesh>
      <mesh position={[5, 0.11, 5.25]}>
        <boxGeometry args={[80, 0.22, 0.3]} />
        <meshStandardMaterial color="#8a877f" roughness={0.7} />
      </mesh>
      {/* light reflections on the wet road (streaks under the lights) */}
      {REFLECTIONS.map(([x, z, w, l, c], i) => (
        <mesh key={'r' + i} rotation={[-Math.PI / 2, 0, 0]} position={[x, 0.02, z]}>
          <planeGeometry args={[w, l]} />
          <meshBasicMaterial map={streak} color={c} transparent opacity={0.55} blending={THREE.AdditiveBlending} depthWrite={false} toneMapped={false} />
        </mesh>
      ))}
      {/* house facade with a cornice, sills and an awning */}
      <group>
        <mesh position={[-(4 + DOOR_W / 2) / 2 - DOOR_W / 4, 3, -0.15]}>
          <boxGeometry args={[4, 6, 0.3]} />
          <meshStandardMaterial color="#c9b896" roughness={0.9} />
        </mesh>
        <mesh position={[(4 + DOOR_W / 2) / 2 + DOOR_W / 4, 3, -0.15]}>
          <boxGeometry args={[4, 6, 0.3]} />
          <meshStandardMaterial color="#c9b896" roughness={0.9} />
        </mesh>
        <mesh position={[0, (6 + DOOR_H + STEP) / 2, -0.15]}>
          <boxGeometry args={[DOOR_W + 0.02, 6 - DOOR_H - STEP, 0.3]} />
          <meshStandardMaterial color="#c9b896" roughness={0.9} />
        </mesh>
        <mesh position={[0, 6.15, 0.05]}>
          <boxGeometry args={[9.6, 0.3, 0.7]} />
          <meshStandardMaterial color="#a8987a" roughness={0.8} />
        </mesh>
        <mesh position={[0, 0.35, 0.05]}>
          <boxGeometry args={[9.4, 0.7, 0.5]} />
          <meshStandardMaterial color="#8c7f66" roughness={0.9} />
        </mesh>
        {/* door awning */}
        <mesh position={[0, STEP + DOOR_H + 0.75, 0.55]} rotation={[0.35, 0, 0]}>
          <boxGeometry args={[2.2, 0.08, 1.2]} />
          <meshStandardMaterial color="#711612" roughness={0.5} />
        </mesh>
        {/* frame */}
        <mesh position={[0, STEP + DOOR_H + 0.08, 0.02]}>
          <boxGeometry args={[DOOR_W + 0.4, 0.16, 0.12]} />
          <meshStandardMaterial color="#711612" roughness={0.5} />
        </mesh>
        {[-1, 1].map((sd) => (
          <mesh key={sd} position={[sd * (DOOR_W / 2 + 0.1), STEP + DOOR_H / 2, 0.02]}>
            <boxGeometry args={[0.16, DOOR_H, 0.12]} />
            <meshStandardMaterial color="#711612" roughness={0.5} />
          </mesh>
        ))}
        {/* three lit windows, one dark */}
        {[
          [-2.6, 1.9, 1],
          [2.6, 1.9, 1],
          [0, 4.4, 1],
          [-2.6, 4.4, 0],
          [2.6, 4.4, 0],
        ].map(([x, y, lit]) => (
          <group key={x + ':' + y} position={[x, y, 0.01]}>
            <mesh>
              <planeGeometry args={[1.3, 1.3]} />
              {lit ? <meshStandardMaterial color="#111" emissive="#ffffff" emissiveMap={win} emissiveIntensity={1.1} /> : <meshStandardMaterial color="#1a1c22" roughness={0.25} metalness={0.5} />}
            </mesh>
            <mesh position={[0, -0.72, 0.08]}>
              <boxGeometry args={[1.6, 0.1, 0.22]} />
              <meshStandardMaterial color="#a8987a" />
            </mesh>
          </group>
        ))}
      </group>
      {/* neighbour: a taller building with a lit shop window */}
      <group position={[-10.6, 0, 0]}>
        <mesh position={[0, 4.6, -0.4]}>
          <boxGeometry args={[11, 9.2, 0.6]} />
          <meshStandardMaterial color="#6f5b4a" roughness={0.9} />
        </mesh>
        <mesh position={[0.4, 1.55, 0.0]}>
          <planeGeometry args={[7.2, 2.4]} />
          <meshStandardMaterial color="#2a1a10" emissive="#ffffff" emissiveMap={shopTex} emissiveIntensity={1.2} />
        </mesh>
        <mesh position={[0.4, 3.05, 0.25]}>
          <boxGeometry args={[7.8, 0.45, 0.5]} />
          <meshStandardMaterial color="#711612" emissive="#711612" emissiveIntensity={0.25} roughness={0.5} />
        </mesh>
        {[-3.4, 0, 3.4].map((x) => (
          <mesh key={x} position={[x, 6.2, 0.0]}>
            <planeGeometry args={[1.4, 1.6]} />
            {x === 0 ? <meshStandardMaterial color="#111" emissive="#ffffff" emissiveMap={win} emissiveIntensity={0.9} /> : <meshStandardMaterial color="#15171c" roughness={0.3} metalness={0.4} />}
          </mesh>
        ))}
        <pointLight position={[0.4, 1.6, 1.6]} color="#ffd39a" intensity={18} distance={9} decay={1.6} />
      </group>
      {/* plants beside the door */}
      {[-1.45, 1.45].map((x) => (
        <group key={'p' + x} position={[x, 0.16, 0.7]}>
          <mesh position={[0, 0.3, 0]}>
            <cylinderGeometry args={[0.3, 0.24, 0.6, 14]} />
            <meshStandardMaterial color="#3b2a22" roughness={0.8} />
          </mesh>
          <mesh position={[0, 0.95, 0]}>
            <sphereGeometry args={[0.5, 14, 10]} />
            <meshStandardMaterial color="#2f4a2a" roughness={0.9} />
          </mesh>
          <mesh position={[0.15, 1.35, 0.05]}>
            <sphereGeometry args={[0.32, 12, 8]} />
            <meshStandardMaterial color="#3d5c34" roughness={0.9} />
          </mesh>
        </group>
      ))}
      {/* street lamp with a pool of light */}
      <group position={[-3.4, 0.16, 4.6]}>
        <mesh position={[0, 2.6, 0]}>
          <cylinderGeometry args={[0.07, 0.1, 5.2, 8]} />
          <meshStandardMaterial color="#25272c" metalness={0.6} roughness={0.4} />
        </mesh>
        <mesh position={[0, 5.2, 0]}>
          <boxGeometry args={[0.36, 0.3, 0.36]} />
          <meshBasicMaterial color={new THREE.Color('#ffe2b0').multiplyScalar(2)} toneMapped={false} />
        </mesh>
        <sprite position={[0, 5.2, 0]} scale={2.2}>
          <spriteMaterial map={glow} transparent blending={THREE.AdditiveBlending} depthWrite={false} toneMapped={false} />
        </sprite>
        <spotLight position={[0, 5.1, 0]} color="#ffcf8a" intensity={120} distance={14} angle={0.85} penumbra={0.7} decay={1.5}>
          <object3D attach="target" position={[0, -5, 0]} />
        </spotLight>
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.02, 0]}>
          <planeGeometry args={[7, 7]} />
          <meshBasicMaterial map={pool} transparent opacity={0.7} blending={THREE.AdditiveBlending} depthWrite={false} toneMapped={false} />
        </mesh>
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
      <Truck logo={logo} quality={S.quality} position={TRUCK_POS.toArray()} rotation={[0, TRUCK_YAW, 0]} />
      {/* warm key light from the open door onto the cab's front-left */}
      <spotLight position={[0.5, 3.2, 1.6]} color="#ffcf8a" intensity={320} distance={26} angle={0.75} penumbra={0.8} decay={1.6}>
        <object3D attach="target" position={truckPt(7.5, 0.8, 1.6).toArray()} />
      </spotLight>
      <pointLight position={[3, 3.5, 11]} color="#ffcf8a" intensity={60} distance={16} decay={1.5} />
      {/* fill from the street lamp, cool rim light from behind the truck */}
      <pointLight position={[18, 6, 12]} color="#ffd9a8" intensity={70} distance={30} decay={1.5} />
      <directionalLight position={[12, 9, -14]} color="#6f8bff" intensity={1.4} />
      <hemisphereLight color="#2a3560" groundColor="#2a1a10" intensity={0.35} />
      {/* warm fill on the cab front and the logo side (the porch and the street lamp spill) */}
      <pointLight position={truckPt(13, 3.5, 3.2).toArray()} color="#ffcf8a" intensity={90} distance={18} decay={1.4} />
      <pointLight position={truckPt(0, 6, 4.5).toArray()} color="#ffd9a8" intensity={70} distance={16} decay={1.4} />
      {/* headlights on */}
      {[-0.9, 0.9].map((sd) => (
        <sprite key={sd} position={truckPt(8.95, sd, 1.05).toArray()} scale={1.6}>
          <spriteMaterial map={glow} color="#fff4dc" transparent blending={THREE.AdditiveBlending} depthWrite={false} toneMapped={false} />
        </sprite>
      ))}
      <spotLight position={truckPt(9.1, 0, 1.1).toArray()} color="#fff1d6" intensity={260} distance={40} angle={0.5} penumbra={0.5} decay={1.4}>
        <object3D attach="target" position={truckPt(30, 0, 0).toArray()} />
      </spotLight>

    </group>
  );
}
