import { useLayoutEffect, useMemo, useRef, type ReactNode } from 'react';
import { useFrame } from '@react-three/fiber';
import { RoundedBox, useTexture } from '@react-three/drei';
import * as THREE from 'three';
import { makeBeamPoolTexture, makeFlareStreakTexture, makeGlowTexture, makeLogoBadgeTexture, makeLogoGoldTexture, makeShadowTexture } from './textures';
import { liftFor, story } from './story';

export const LOGO_URL = `${import.meta.env.BASE_URL}logo.png`;

/**
 * Procedural cab-over semi-truck with a 40 ft ribbed container.
 * Units are metres, the truck faces +Z, the road is at y = 0.
 * Nothing is loaded from files.
 */

const WHEEL_R = 0.52;
const CAB_FRONT = 6.0;
const CONT_FRONT = 3.15;
const CONT_LEN = 12.2;
const CONT_W = 2.5;
const CONT_BOTTOM = 1.32;
const CONT_H = 2.7;
/** top of the container and its centre along the truck (used by the crane) */
export const CONT_TOP = CONT_BOTTOM + CONT_H;
export const CONT_CZ = CONT_FRONT - CONT_LEN / 2;

type Props = {
  quality: 'high' | 'low';
  speed: number;
  animate: boolean;
  mirror?: boolean;
  /** replaces the built-in tractor (cab, chassis, front axles), e.g. a loaded GLB model; the trailer and container stay */
  tractor?: ReactNode;
};

function useMaterials() {
  return useMemo(() => {
    const paint = new THREE.MeshPhysicalMaterial({
      color: '#8c1a14',
      metalness: 0.55,
      roughness: 0.28,
      clearcoat: 1,
      clearcoatRoughness: 0.08,
    });
    const container = new THREE.MeshStandardMaterial({ color: '#711612', metalness: 0.45, roughness: 0.42 });
    const containerDark = new THREE.MeshStandardMaterial({ color: '#4a0e0b', metalness: 0.4, roughness: 0.5 });
    const chrome = new THREE.MeshStandardMaterial({ color: '#d8d8dc', metalness: 1, roughness: 0.12 });
    const gold = new THREE.MeshStandardMaterial({ color: '#d4af37', metalness: 1, roughness: 0.22 });
    const black = new THREE.MeshStandardMaterial({ color: '#0d0d10', metalness: 0.3, roughness: 0.6 });
    const rubber = new THREE.MeshStandardMaterial({ color: '#111113', metalness: 0, roughness: 0.85 });
    const rim = new THREE.MeshStandardMaterial({ color: '#b9b9c0', metalness: 1, roughness: 0.25 });
    const glass = new THREE.MeshPhysicalMaterial({
      color: '#141b26',
      metalness: 0.85,
      roughness: 0.05,
      clearcoat: 1,
      clearcoatRoughness: 0,
    });
    const headlight = new THREE.MeshBasicMaterial({ color: new THREE.Color('#fff6e8').multiplyScalar(6), toneMapped: false });
    const amber = new THREE.MeshBasicMaterial({ color: new THREE.Color('#ffb347').multiplyScalar(4), toneMapped: false });
    const red = new THREE.MeshBasicMaterial({ color: new THREE.Color('#ff2a1a').multiplyScalar(3), toneMapped: false });
    return { paint, container, containerDark, chrome, gold, black, rubber, rim, glass, headlight, amber, red };
  }, []);
}

function Wheel({ z, x, dual, m, wheelsRef }: { z: number; x: number; dual?: boolean; m: ReturnType<typeof useMaterials>; wheelsRef: React.MutableRefObject<THREE.Object3D[]> }) {
  const side = Math.sign(x);
  return (
    <group position={[x, WHEEL_R, z]}>
      <group
        ref={(o) => {
          if (o && !wheelsRef.current.includes(o)) wheelsRef.current.push(o);
        }}
      >
        <mesh rotation={[0, 0, Math.PI / 2]} material={m.rubber}>
          <cylinderGeometry args={[WHEEL_R, WHEEL_R, dual ? 0.62 : 0.32, 28]} />
        </mesh>
        <mesh rotation={[0, 0, Math.PI / 2]} position={[side * (dual ? 0.315 : 0.165), 0, 0]} material={m.rim}>
          <cylinderGeometry args={[WHEEL_R * 0.58, WHEEL_R * 0.58, 0.02, 20]} />
        </mesh>
        <mesh rotation={[0, 0, Math.PI / 2]} position={[side * (dual ? 0.33 : 0.18), 0, 0]} material={m.chrome}>
          <cylinderGeometry args={[0.12, 0.16, 0.06, 12]} />
        </mesh>
        {/* lug pattern so rotation is visible */}
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <mesh
            key={i}
            position={[side * (dual ? 0.325 : 0.175), Math.cos((i / 6) * Math.PI * 2) * 0.21, Math.sin((i / 6) * Math.PI * 2) * 0.21]}
            material={m.black}
          >
            <boxGeometry args={[0.02, 0.05, 0.05]} />
          </mesh>
        ))}
      </group>
    </group>
  );
}

/** Vertical corrugation ribs on the container walls, instanced. */
function ContainerRibs({ m }: { m: ReturnType<typeof useMaterials> }) {
  const ref = useRef<THREE.InstancedMesh>(null);
  const spacing = 0.3;
  const perSide = Math.floor((CONT_LEN - 0.4) / spacing);
  const front = Math.floor((CONT_W - 0.3) / spacing);
  const count = perSide * 2 + front;
  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    const o = new THREE.Object3D();
    let i = 0;
    for (let s = -1; s <= 1; s += 2) {
      for (let k = 0; k < perSide; k++) {
        o.position.set(s * (CONT_W / 2 + 0.025), CONT_BOTTOM + CONT_H / 2, CONT_FRONT - 0.3 - k * spacing);
        o.rotation.set(0, 0, 0);
        o.scale.set(1, 1, 1);
        o.updateMatrix();
        mesh.setMatrixAt(i++, o.matrix);
      }
    }
    for (let k = 0; k < front; k++) {
      o.position.set(-CONT_W / 2 + 0.3 + k * spacing, CONT_BOTTOM + CONT_H / 2, CONT_FRONT + 0.025);
      o.rotation.set(0, Math.PI / 2, 0);
      o.updateMatrix();
      mesh.setMatrixAt(i++, o.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
  }, [perSide, front]);
  return (
    <instancedMesh ref={ref} args={[undefined, undefined, count]} material={m.container}>
      <boxGeometry args={[0.05, CONT_H - 0.16, 0.13]} />
    </instancedMesh>
  );
}

/** Additive cone used for visible headlight beams in the fog. */
function Beam({ position }: { position: [number, number, number] }) {
  const mat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        uniforms: { uColor: { value: new THREE.Color('#ffe6c0') } },
        vertexShader: /* glsl */ `
          varying float vY; varying vec3 vN; varying vec3 vV;
          void main(){
            vY = uv.y;
            vec4 mv = modelViewMatrix * vec4(position,1.0);
            vN = normalize(normalMatrix * normal);
            vV = normalize(-mv.xyz);
            gl_Position = projectionMatrix * mv;
          }`,
        fragmentShader: /* glsl */ `
          uniform vec3 uColor; varying float vY; varying vec3 vN; varying vec3 vV;
          void main(){
            float along = pow(vY, 2.2);
            float rim = pow(abs(dot(vN, vV)), 1.5);
            gl_FragColor = vec4(uColor * along * rim * 0.16, 1.0);
          }`,
      }),
    [],
  );
  // cone: tip at the lamp, opening forward (+Z) and slightly down
  return (
    <mesh position={position} rotation={[-Math.PI / 2 + 0.06, 0, 0]} material={mat}>
      <coneGeometry args={[1.9, 11, 24, 1, true]} />
    </mesh>
  );
}

export default function Truck({ quality, speed, animate, mirror = false, tractor }: Props) {
  const own = !tractor;
  const m = useMaterials();
  const wheels = useRef<THREE.Object3D[]>([]);
  const body = useRef<THREE.Group>(null);
  const logo = useTexture(LOGO_URL) as THREE.Texture;
  const lift = useRef<THREE.Group>(null);
  const flares = useRef<THREE.SpriteMaterial[]>([]);
  const glows = useRef<THREE.SpriteMaterial[]>([]);
  const tex = useMemo(
    () => ({
      logoBadge: makeLogoBadgeTexture(logo.image as HTMLImageElement),
      logoGold: makeLogoGoldTexture(logo.image as HTMLImageElement),
      flare: makeFlareStreakTexture(),
      glow: makeGlowTexture('rgba(255,250,240,1)', 'rgba(255,220,170,0.45)'),
      amberGlow: makeGlowTexture('rgba(255,200,120,1)', 'rgba(255,150,40,0.4)'),
      shadow: makeShadowTexture(),
      pool: makeBeamPoolTexture(),
    }),
    [logo],
  );
  const headTarget = useMemo(() => {
    const o = new THREE.Object3D();
    o.position.set(0, 0, CAB_FRONT + 22);
    return o;
  }, []);

  const tmp = useMemo(() => new THREE.Vector3(), []);
  useFrame((state, dt) => {
    const t = animate ? state.clock.elapsedTime : 0;
    const k = story.speedK;
    // container lifted by the crane, then flying away (scroll story)
    const L = liftFor(story.p);
    if (lift.current) {
      lift.current.position.set(0, CONT_TOP + L.lift, CONT_CZ + L.forward);
      const sway = L.raise * (1 - L.fly);
      lift.current.rotation.z = Math.sin(t * 1.7) * 0.05 * sway;
      lift.current.rotation.x = Math.sin(t * 1.1 + 1) * 0.025 * sway - L.fly * 0.35;
      lift.current.rotation.y = L.fly * 0.6;
    }
    // headlight flicker + anamorphic flare when the camera looks at the cab front
    const flick = animate ? 0.92 + Math.sin(t * 23) * 0.03 + Math.sin(t * 57.3) * 0.03 + (Math.sin(t * 3.1) > 0.985 ? -0.25 : 0) : 1;
    tmp.copy(state.camera.position);
    tmp.y -= 1.2;
    tmp.z -= CAB_FRONT;
    tmp.normalize();
    const facing = Math.max(0, tmp.z);
    for (const g of glows.current) if (g) g.opacity = 0.9 * flick;
    for (const f of flares.current) if (f) f.opacity = Math.pow(facing, 3) * 0.75 * flick;
    if (!animate) return;
    const d = Math.min(dt, 0.05);
    for (const w of wheels.current) w.rotation.x += (speed / WHEEL_R) * d * k;
    if (body.current) {
      // subtle suspension movement (still when stopped)
      body.current.position.y = (Math.sin(t * 7.3) * 0.006 + Math.sin(t * 2.1) * 0.008) * k;
      body.current.rotation.z = Math.sin(t * 1.3) * 0.0025 * k;
    }
  });

  const cabW = 2.5;
  const cabD = 2.35;
  const cabBottom = 0.78;
  const cabH = 2.95;
  const cabZ = CAB_FRONT - cabD / 2;
  const front = CAB_FRONT + 0.005;
  const wheelX = 1.05;

  return (
    <group>
      {/* contact shadow */}
      {!mirror && (
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.012, (CAB_FRONT + CONT_FRONT - CONT_LEN) / 2]}>
        <planeGeometry args={[3.6, CONT_LEN + 4.5]} />
        <meshBasicMaterial map={tex.shadow} transparent depthWrite={false} opacity={0.95} />
      </mesh>
      )}
      {/* headlight pool on the road */}
      {!mirror && (
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.015, CAB_FRONT + 7]}>
        <planeGeometry args={[7, 14]} />
        <meshBasicMaterial map={tex.pool} transparent depthWrite={false} blending={THREE.AdditiveBlending} opacity={0.28} />
      </mesh>
      )}

      {/* wheels (outside the suspension group so they stay on the road) */}
      {[-1, 1].map((s) => (
        <group key={s}>
          {own && <Wheel x={s * wheelX} z={CAB_FRONT - 0.85} m={m} wheelsRef={wheels} />}
          {own && <Wheel x={s * (wheelX - 0.12)} z={1.45} dual m={m} wheelsRef={wheels} />}
          {own && <Wheel x={s * (wheelX - 0.12)} z={0.25} dual m={m} wheelsRef={wheels} />}
          <Wheel x={s * (wheelX - 0.12)} z={CONT_FRONT - CONT_LEN + 2.6} dual m={m} wheelsRef={wheels} />
          <Wheel x={s * (wheelX - 0.12)} z={CONT_FRONT - CONT_LEN + 1.4} dual m={m} wheelsRef={wheels} />
        </group>
      ))}

      <group ref={body}>
        {own && (
          <>
        {/* ---------- chassis ---------- */}
        <mesh position={[0, 0.85, (CAB_FRONT + -0.6) / 2]} material={m.black}>
          <boxGeometry args={[1.0, 0.28, CAB_FRONT + 0.6]} />
        </mesh>
        {/* fuel tanks */}
        {[-1, 1].map((s) => (
          <mesh key={s} position={[s * 1.05, 0.88, 2.65]} rotation={[Math.PI / 2, 0, 0]} material={m.chrome}>
            <cylinderGeometry args={[0.3, 0.3, 1.05, 24]} />
          </mesh>
        ))}
          </>
        )}
        {/* trailer under-frame + side guards */}
        <mesh position={[0, CONT_BOTTOM - 0.12, CONT_FRONT - CONT_LEN / 2]} material={m.black}>
          <boxGeometry args={[CONT_W - 0.1, 0.24, CONT_LEN - 0.1]} />
        </mesh>
        {[-1, 1].map((s) => (
          <mesh key={s} position={[s * (CONT_W / 2 - 0.08), 0.68, CONT_FRONT - CONT_LEN / 2 + 1.5]} material={m.containerDark}>
            <boxGeometry args={[0.04, 0.42, 5.8]} />
          </mesh>
        ))}
        {tractor}
        {own && (
          <>
        {/* mud flaps */}
        {[-1, 1].map((s) => (
          <mesh key={s} position={[s * 0.95, 0.55, -0.55]} material={m.black}>
            <boxGeometry args={[0.55, 0.6, 0.03]} />
          </mesh>
        ))}

        {/* ---------- cab ---------- */}
        <RoundedBox args={[cabW, cabH, cabD]} radius={0.14} smoothness={4} position={[0, cabBottom + cabH / 2, cabZ]} material={m.paint} />
        {/* roof air deflector up to container height */}
        <mesh position={[0, cabBottom + cabH + 0.22, cabZ - 0.35]} rotation={[-0.32, 0, 0]} material={m.paint}>
          <boxGeometry args={[cabW - 0.12, 0.5, 1.55]} />
        </mesh>
        <mesh position={[0, cabBottom + cabH + 0.08, cabZ - 0.7]} material={m.paint}>
          <boxGeometry args={[cabW - 0.1, 0.3, 0.95]} />
        </mesh>
        {/* sun visor + amber roof markers */}
        <mesh position={[0, cabBottom + cabH - 0.08, CAB_FRONT + 0.1]} rotation={[0.25, 0, 0]} material={m.paint}>
          <boxGeometry args={[cabW - 0.05, 0.08, 0.32]} />
        </mesh>
        {[-0.9, -0.45, 0, 0.45, 0.9].map((x) => (
          <mesh key={x} position={[x, cabBottom + cabH - 0.04, CAB_FRONT + 0.22]} material={m.amber}>
            <boxGeometry args={[0.12, 0.05, 0.05]} />
          </mesh>
        ))}
        {/* windshield */}
        <mesh position={[0, cabBottom + 2.32, front + 0.002]} material={m.glass}>
          <planeGeometry args={[cabW - 0.32, 0.98]} />
        </mesh>
        <mesh position={[0, cabBottom + 2.32, front + 0.004]} material={m.black}>
          <boxGeometry args={[0.06, 0.98, 0.01]} />
        </mesh>
        {/* side windows */}
        {[-1, 1].map((s) => (
          <mesh key={s} position={[s * (cabW / 2 + 0.004), cabBottom + 2.3, CAB_FRONT - 0.62]} rotation={[0, s * Math.PI / 2, 0]} material={m.glass}>
            <planeGeometry args={[0.9, 0.85]} />
          </mesh>
        ))}
        {/* door seams + gold pin stripe */}
        {[-1, 1].map((s) => (
          <group key={s}>
            <mesh position={[s * (cabW / 2 + 0.006), cabBottom + 1.2, cabZ]} material={m.gold}>
              <boxGeometry args={[0.01, 0.05, cabD - 0.2]} />
            </mesh>
            <mesh position={[s * (cabW / 2 + 0.006), cabBottom + 1.3, CAB_FRONT - 1.4]} material={m.black}>
              <boxGeometry args={[0.012, 2.2, 0.02]} />
            </mesh>
          </group>
        ))}
        {/* grille */}
        <mesh position={[0, cabBottom + 1.12, front]} material={m.black}>
          <boxGeometry args={[1.7, 0.95, 0.03]} />
        </mesh>
        {[0, 1, 2, 3, 4].map((i) => (
          <mesh key={i} position={[0, cabBottom + 0.76 + i * 0.18, front + 0.03]} material={m.chrome}>
            <boxGeometry args={[1.66, 0.045, 0.04]} />
          </mesh>
        ))}
        {/* company logo: small round badge on the grille ... */}
        <mesh position={[0, cabBottom + 1.12, front + 0.065]}>
          <circleGeometry args={[0.36, 48]} />
          <meshStandardMaterial map={tex.logoBadge} transparent metalness={0.1} roughness={0.45} emissive="#ffffff" emissiveMap={tex.logoBadge} emissiveIntensity={0.18} />
        </mesh>
        {/* ... and on both cab doors (each faces outward, so the text always reads correctly) */}
        {[-1, 1].map((s) => (
          <mesh key={s} position={[s * (cabW / 2 + 0.012), cabBottom + 1.45, CAB_FRONT - 0.72]} rotation={[0, (s * Math.PI) / 2, 0]}>
            <circleGeometry args={[0.4, 48]} />
            <meshStandardMaterial map={tex.logoBadge} transparent metalness={0.1} roughness={0.45} emissive="#ffffff" emissiveMap={tex.logoBadge} emissiveIntensity={0.18} />
          </mesh>
        ))}
        {/* headlight clusters */}
        {[-1, 1].map((s) => (
          <group key={s} position={[s * 1.0, cabBottom + 0.38, front + 0.02]}>
            <mesh material={m.black}>
              <boxGeometry args={[0.48, 0.24, 0.05]} />
            </mesh>
            <mesh position={[-s * 0.07, 0, 0.03]} material={m.headlight}>
              <boxGeometry args={[0.26, 0.12, 0.02]} />
            </mesh>
            <mesh position={[s * 0.17, 0, 0.03]} material={m.amber}>
              <boxGeometry args={[0.08, 0.12, 0.02]} />
            </mesh>
            <sprite position={[-s * 0.07, 0, 0.25]} scale={[2.6, 2.6, 1]}>
              <spriteMaterial ref={(r: THREE.SpriteMaterial) => { glows.current[s > 0 ? 0 : 1] = r; }} map={tex.glow} transparent depthWrite={false} blending={THREE.AdditiveBlending} opacity={0.9} />
            </sprite>
            {!mirror && (
              <sprite position={[-s * 0.07, 0, 0.3]} scale={[9, 0.55, 1]}>
                <spriteMaterial ref={(r: THREE.SpriteMaterial) => { flares.current[s > 0 ? 0 : 1] = r; }} map={tex.flare} transparent depthWrite={false} blending={THREE.AdditiveBlending} opacity={0} />
              </sprite>
            )}
          </group>
        ))}
        {/* bumper */}
        <mesh position={[0, cabBottom - 0.02, front - 0.05]} material={m.black}>
          <boxGeometry args={[cabW + 0.02, 0.36, 0.22]} />
        </mesh>
        <mesh position={[0, cabBottom + 0.12, front + 0.07]} material={m.chrome}>
          <boxGeometry args={[cabW - 0.3, 0.04, 0.02]} />
        </mesh>
        {/* steps */}
        {[-1, 1].map((s) => (
          <mesh key={s} position={[s * (cabW / 2 - 0.05), 0.62, CAB_FRONT - 1.75]} material={m.chrome}>
            <boxGeometry args={[0.18, 0.04, 0.55]} />
          </mesh>
        ))}
        {/* mirrors */}
        {[-1, 1].map((s) => (
          <group key={s} position={[s * (cabW / 2 + 0.25), cabBottom + 2.2, CAB_FRONT - 0.05]}>
            <mesh position={[-s * 0.12, 0.3, 0]} rotation={[0, 0, s * 0.3]} material={m.black}>
              <boxGeometry args={[0.32, 0.04, 0.04]} />
            </mesh>
            <mesh material={m.black}>
              <boxGeometry args={[0.1, 0.55, 0.16]} />
            </mesh>
          </group>
        ))}
        {/* exhaust stacks */}
        {[-1, 1].map((s) => (
          <mesh key={s} position={[s * 1.12, cabBottom + cabH - 0.25, cabZ - cabD / 2 - 0.14]} material={m.chrome}>
            <cylinderGeometry args={[0.075, 0.075, 1.7, 16]} />
          </mesh>
        ))}

          </>
        )}
        {/* the container hangs from its roof centre so the crane can lift and swing it */}
        <group ref={lift} position={[0, CONT_TOP, CONT_CZ]}>
          <group position={[0, -CONT_TOP, -CONT_CZ]}>
            {/* ---------- container ---------- */}
            <mesh position={[0, CONT_BOTTOM + CONT_H / 2, CONT_FRONT - CONT_LEN / 2]} material={m.containerDark}>
              <boxGeometry args={[CONT_W, CONT_H, CONT_LEN]} />
            </mesh>
            <ContainerRibs m={m} />
            {/* top and bottom rails + corner posts */}
            {[CONT_BOTTOM + 0.06, CONT_BOTTOM + CONT_H - 0.06].map((y) =>
              [-1, 1].map((s) => (
                <mesh key={`${y}${s}`} position={[s * (CONT_W / 2 + 0.04), y, CONT_FRONT - CONT_LEN / 2]} material={m.container}>
                  <boxGeometry args={[0.08, 0.14, CONT_LEN]} />
                </mesh>
              )),
            )}
            {[CONT_FRONT - 0.06, CONT_FRONT - CONT_LEN + 0.06].map((z) =>
              [-1, 1].map((s) => (
                <mesh key={`${z}${s}`} position={[s * (CONT_W / 2 + 0.04), CONT_BOTTOM + CONT_H / 2, z]} material={m.containerDark}>
                  <boxGeometry args={[0.1, CONT_H + 0.02, 0.14]} />
                </mesh>
              )),
            )}
            {/* company logo, big round gold badge on both sides (each faces outward, so the text is never mirrored) */}
            {[-1, 1].map((s) => (
              <mesh
                key={s}
                position={[s * (CONT_W / 2 + 0.07), CONT_BOTTOM + CONT_H / 2, CONT_CZ]}
                rotation={[0, (s * Math.PI) / 2, 0]}
              >
                <circleGeometry args={[1.2, 64]} />
                <meshStandardMaterial map={tex.logoGold} transparent alphaTest={0.02} metalness={0.8} roughness={0.28} emissive="#d4af37" emissiveMap={tex.logoGold} emissiveIntensity={0.55} />
              </mesh>
            ))}
            {/* gold line along the container bottom */}
            {[-1, 1].map((s) => (
              <mesh key={s} position={[s * (CONT_W / 2 + 0.085), CONT_BOTTOM + 0.18, CONT_FRONT - CONT_LEN / 2]} material={m.gold}>
                <boxGeometry args={[0.01, 0.04, CONT_LEN - 0.4]} />
              </mesh>
            ))}
            {/* side marker lights */}
            {[-1, 1].map((s) =>
              [0, 1, 2, 3, 4].map((i) => (
                <mesh key={`${s}${i}`} position={[s * (CONT_W / 2 + 0.1), CONT_BOTTOM + 0.05, CONT_FRONT - 0.8 - i * 2.6]} material={i === 4 ? m.red : m.amber}>
                  <boxGeometry args={[0.03, 0.06, 0.12]} />
                </mesh>
              )),
            )}
          </group>
        </group>
      </group>

      {/* headlight beams + real lights */}
      {!mirror && [-1, 1].map((s) => (
        <Beam key={s} position={[s * 0.93, cabBottom + 0.38 - 0.25, front + 5.5]} />
      ))}
      <primitive object={headTarget} />
      {!mirror && quality === 'high' &&
        [-1, 1].map((s) => (
          <spotLight
            key={s}
            position={[s * 0.95, cabBottom + 0.4, front + 0.3]}
            target={headTarget}
            angle={0.42}
            penumbra={0.7}
            intensity={70}
            distance={45}
            decay={1.6}
            color="#ffeed8"
          />
        ))}
      {!mirror && quality === 'low' && <pointLight position={[0, 1, front + 4]} intensity={30} distance={14} color="#ffeed8" />}
    </group>
  );
}
