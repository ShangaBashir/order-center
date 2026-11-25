import { Suspense, useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { Cloud, Clouds, Sky } from '@react-three/drei';
import * as THREE from 'three';
import { APRON, CLOUD_BASE, CLOUD_TOP, GEAR_H, airPos, smooth, type JourneyState } from './timeline';
import { cloudSpriteDataUrl, glowTexture, runwayTexture, windowsTexture, type LogoTextures } from './textures';
import { makeLightPoints, rng, updateLightPoints, type LightPoint } from './points';
import { Container, Loader, Truck } from './Vehicles';

/* ------------------------------------------------------------------ */
/* Runway (shared by the departure airport and Sulaymaniyah)           */
/* ------------------------------------------------------------------ */

export const RWY_LEN = 3000;
export const RWY_W = 45;

export function runwayLightList(approach: boolean): LightPoint[] {
  const L: LightPoint[] = [];
  for (let z = 0; z >= -RWY_LEN; z -= 60) {
    const nearEnd = z < -RWY_LEN + 600;
    for (const x of [-RWY_W / 2 - 1.5, RWY_W / 2 + 1.5]) L.push({ x, y: 0.5, z, color: nearEnd ? '#ffcf6a' : '#fff3dc', size: 1.3 });
  }
  for (let z = -15; z >= -RWY_LEN; z -= 30) {
    const k = -z / RWY_LEN;
    L.push({ x: 0, y: 0.2, z, color: k > 0.9 ? (Math.round(z / 30) % 2 ? '#ff3a2a' : '#fff') : '#e8f0ff', size: 0.7 });
  }
  for (let x = -RWY_W / 2; x <= RWY_W / 2; x += 3) {
    L.push({ x, y: 0.4, z: 3, color: '#38ff7a', size: 1.0 });
    L.push({ x, y: 0.4, z: -RWY_LEN - 3, color: '#ff2a20', size: 1.0 });
  }
  // touchdown zone lights
  for (let z = -60; z >= -900; z -= 30) for (const x of [-9, -6, -3, 3, 6, 9]) L.push({ x, y: 0.2, z, color: '#fff6e6', size: 0.45 });
  if (approach) {
    // approach lighting system with the sequenced "rabbit"
    for (let i = 1; i <= 30; i++) {
      const z = i * 30;
      for (let x = -4; x <= 4; x += 2) L.push({ x, y: 1.2 + i * 0.05, z, color: '#fff7e8', size: 1.0 });
      L.push({ x: 0, y: 1.6 + i * 0.05, z, color: '#ffffff', size: 1.8, flash: 1 - i / 30 });
      if (i === 10) for (let x = -15; x <= 15; x += 2) L.push({ x, y: 1.8, z, color: '#fff7e8', size: 1.0 });
    }
    // PAPI: two white two red on the left
    [0, 1, 2, 3].forEach((i) => L.push({ x: -RWY_W / 2 - 15 - i * 9, y: 1.0, z: -320, color: i < 2 ? '#ffffff' : '#ff2a20', size: 1.6 }));
  }
  return L;
}

export function Runway({ approach, S }: { approach: boolean; S: JourneyState }) {
  const tex = useMemo(runwayTexture, []);
  const lights = useMemo(() => makeLightPoints(runwayLightList(approach)), [approach]);
  const size = useThree((s) => s.size);
  const dpr = useThree((s) => s.viewport.dpr);
  // light streaks: elongated emissive bars that stretch with speed during the takeoff roll
  const streak = useMemo(() => {
    const zs: number[] = [];
    for (let z = 0; z >= -1800; z -= 60) zs.push(z);
    const m = new THREE.InstancedMesh(new THREE.BoxGeometry(0.22, 0.22, 1), new THREE.MeshBasicMaterial({ color: new THREE.Color('#fff1d0').multiplyScalar(1.6), toneMapped: false, transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false }), zs.length * 2);
    m.userData.zs = zs;
    m.frustumCulled = false;
    return m;
  }, []);
  const lastLen = useRef(-1);
  const mtx = useMemo(() => new THREE.Matrix4(), []);
  useFrame(() => {
    updateLightPoints(lights, size.height * dpr, S.t);
    const len = approach ? 0.01 : Math.max(0.01, S.speed * S.speed * 26 * (1 - smooth(S.p, 0.25, 0.27)));
    if (Math.abs(len - lastLen.current) > 0.05) {
      lastLen.current = len;
      const zs = streak.userData.zs as number[];
      zs.forEach((z, i) => {
        mtx.makeScale(1, 1, len).setPosition(-RWY_W / 2 - 1.5, 0.5, z + len / 2);
        streak.setMatrixAt(i * 2, mtx);
        mtx.makeScale(1, 1, len).setPosition(RWY_W / 2 + 1.5, 0.5, z + len / 2);
        streak.setMatrixAt(i * 2 + 1, mtx);
      });
      streak.instanceMatrix.needsUpdate = true;
      streak.visible = len > 0.3;
    }
  });
  useEffect(() => () => {
    tex.dispose();
    lights.geometry.dispose();
  }, [tex, lights]);
  return (
    <group>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.03, -RWY_LEN / 2]}>
        <planeGeometry args={[RWY_W + 6, RWY_LEN + 20]} />
        <meshStandardMaterial map={tex} roughness={0.85} metalness={0.05} />
      </mesh>
      <primitive object={lights} />
      <primitive object={streak} />
    </group>
  );
}

/* ------------------------------------------------------------------ */
/* Airport                                                             */
/* ------------------------------------------------------------------ */

function taxiPoints(): LightPoint[] {
  const L: LightPoint[] = [];
  const tmp = new THREE.Vector3();
  for (let i = 0; i <= 60; i++) {
    const p = 0.12 + (i / 60) * 0.035;
    airPos(p, tmp);
    // offset left/right of the path by ~13 m using the local tangent
    const nxt = airPos(Math.min(0.155, p + 0.001), new THREE.Vector3());
    const dx = nxt.x - tmp.x,
      dz = nxt.z - tmp.z;
    const l = Math.hypot(dx, dz) || 1;
    const nx = -dz / l,
      nz = dx / l;
    if (i % 2 === 0) {
      L.push({ x: tmp.x + nx * 13, y: 0.4, z: tmp.z + nz * 13, color: '#3d7bff', size: 0.9 });
      L.push({ x: tmp.x - nx * 13, y: 0.4, z: tmp.z - nz * 13, color: '#3d7bff', size: 0.9 });
    }
    L.push({ x: tmp.x, y: 0.15, z: tmp.z, color: '#37ff8a', size: 0.45 });
  }
  // apron flood masts (sodium)
  for (const [x, z] of [
    [APRON.x - 45, APRON.z + 30],
    [APRON.x + 40, APRON.z + 60],
    [APRON.x - 70, APRON.z - 120],
    [APRON.x - 110, APRON.z - 120],
  ])
    for (let k = 0; k < 4; k++) L.push({ x: x + (k - 1.5) * 1.6, y: 26, z, color: '#ffc27a', size: 3.2 });
  // far city glow on the horizon
  const r = rng(17);
  for (let i = 0; i < 1400; i++) {
    const a = Math.PI * (0.15 + r() * 0.9);
    const d = 3500 + r() * 4500;
    L.push({ x: Math.cos(a) * d + 400, y: 2 + r() * 6, z: Math.sin(a) * d, color: r() < 0.7 ? '#ffb45a' : '#fff0d0', size: 3 + r() * 4 });
  }
  return L;
}

/** main-deck side cargo door, forward on the left of the parked jet */
const DOOR = new THREE.Vector3(APRON.x - 2.2, 0, APRON.z - 13);

function Airport({ S, logo }: { S: JourneyState; logo: LogoTextures }) {
  const pts = useMemo(() => makeLightPoints(taxiPoints()), []);
  const size = useThree((s) => s.size);
  const dpr = useThree((s) => s.viewport.dpr);
  const term = useMemo(() => windowsTexture(0.6, 5), []);
  const term2 = useMemo(() => windowsTexture(0.4, 9), []);
  const blob = useMemo(() => glowTexture('rgba(0,0,0,0.9)', 'rgba(0,0,0,0.4)'), []);
  const cont = useRef<THREE.Group>(null);
  const shadow = useRef<THREE.Mesh>(null);
  const truck = useRef<THREE.Group>(null);
  const loader = useRef<THREE.Group>(null);
  useEffect(() => () => pts.geometry.dispose(), [pts]);
  term.wrapS = term.wrapT = THREE.RepeatWrapping;
  term.repeat.set(6, 1);
  term2.wrapS = term2.wrapT = THREE.RepeatWrapping;
  term2.repeat.set(3, 1);
  const deckY = GEAR_H - 1.35;
  useFrame(() => {
    updateLightPoints(pts, size.height * dpr, S.t);
    if (loader.current) {
      // the loader backs away from the side cargo door once the container is aboard
      loader.current.position.x = DOOR.x - 6.4 - smooth(S.p, 0.1, 0.125) * 10;
      loader.current.visible = S.p < 0.2;
    }
    if (cont.current) {
      // container rides the loader into the open nose
      const k = smooth(S.p, 0.03, 0.095);
      cont.current.position.set(DOOR.x - 9 + k * 9.5, deckY + 0.05, DOOR.z);
      cont.current.visible = S.p < 0.11;
    }
    if (shadow.current) {
      const h = S.planePos.y - GEAR_H;
      shadow.current.position.set(S.planePos.x, 0.08, S.planePos.z + h * 0.3);
      const m = shadow.current.material as THREE.MeshBasicMaterial;
      m.opacity = 0.75 * Math.max(0, 1 - h / 60);
      shadow.current.visible = S.planeVisible && h < 60;
    }
    if (truck.current) {
      // the delivery truck drives away once the container is aboard
      const k = smooth(S.p, 0.085, 0.16);
      truck.current.position.set(APRON.x - 30 - k * 6, 0, APRON.z + 4 + k * 150);
    }
  });
  return (
    <group>
      {/* ground, apron, taxiway */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0, -4000]}>
        <planeGeometry args={[40000, 40000, 80, 80]} />
        <meshStandardMaterial color="#4b4740" emissive="#221d22" roughness={1} />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[APRON.x - 40, 0.02, APRON.z]}>
        <planeGeometry args={[230, 280]} />
        <meshStandardMaterial color="#4a4b4f" roughness={0.9} />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[35, 0.025, 20]}>
        <planeGeometry args={[90, 40]} />
        <meshStandardMaterial color="#38393c" roughness={0.9} />
      </mesh>
      <mesh ref={shadow} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[48, 48]} />
        <meshBasicMaterial map={blob} transparent depthWrite={false} opacity={0.7} />
      </mesh>
      <Runway approach={false} S={S} />
      <primitive object={pts} />
      {/* terminal + cargo sheds */}
      <mesh position={[APRON.x - 150, 9, APRON.z + 20]}>
        <boxGeometry args={[40, 18, 260]} />
        <meshStandardMaterial color="#2b2e35" emissive="#ffffff" emissiveMap={term} emissiveIntensity={1.1} map={term} roughness={0.6} />
      </mesh>
      <mesh position={[APRON.x - 150, 18.5, APRON.z + 20]}>
        <boxGeometry args={[44, 1.2, 264]} />
        <meshStandardMaterial color="#711612" roughness={0.5} />
      </mesh>
      <mesh position={[APRON.x - 120, 12, APRON.z - 190]}>
        <boxGeometry args={[70, 24, 90]} />
        <meshStandardMaterial color="#3a3e46" emissive="#ffffff" emissiveMap={term2} emissiveIntensity={0.7} roughness={0.7} />
      </mesh>
      {/* control tower */}
      <group position={[APRON.x - 90, 0, APRON.z - 330]}>
        <mesh position={[0, 22, 0]}>
          <cylinderGeometry args={[2.6, 3.4, 44, 16]} />
          <meshStandardMaterial color="#c9c5bc" roughness={0.6} />
        </mesh>
        <mesh position={[0, 46, 0]}>
          <cylinderGeometry args={[6.5, 5, 5, 12]} />
          <meshStandardMaterial color="#9fd3e8" emissive="#3aa3c9" emissiveIntensity={0.8} roughness={0.15} metalness={0.5} />
        </mesh>
        <mesh position={[0, 49, 0]}>
          <cylinderGeometry args={[7.2, 7.2, 1, 12]} />
          <meshStandardMaterial color="#2b2b2f" />
        </mesh>
      </group>
      {/* mast poles */}
      {[
        [APRON.x - 45, APRON.z + 30],
        [APRON.x + 40, APRON.z + 60],
        [APRON.x - 70, APRON.z - 120],
      ].map(([x, z]) => (
        <mesh key={x + ':' + z} position={[x, 13, z]}>
          <cylinderGeometry args={[0.3, 0.45, 26, 8]} />
          <meshStandardMaterial color="#6d7078" />
        </mesh>
      ))}
      {S.quality === 'high' && <pointLight position={[APRON.x - 45, 24, APRON.z + 30]} color="#ffb766" intensity={2600} distance={160} decay={1.6} />}
      <pointLight position={[APRON.x - 18, 16, APRON.z - 12]} color="#ffcf8f" intensity={260} distance={70} decay={1.6} />
      {/* loader + container at the nose */}
      <group ref={loader} position={[DOOR.x - 6.4, 0, DOOR.z]} rotation={[0, Math.PI / 2, 0]}>
        <Loader deckY={deckY} />
      </group>
      <group ref={cont}>
        <group scale={0.82}>
          <Container logo={logo} />
        </group>
      </group>
      <group ref={truck} rotation={[0, Math.PI, 0]}>
        <Truck logo={logo} quality={S.quality} />
      </group>
    </group>
  );
}

/* ------------------------------------------------------------------ */
/* Cloud deck                                                          */
/* ------------------------------------------------------------------ */

const TMP_C = new THREE.Color();

/* ------------------------------------------------------------------ */
/* Cloud sea: an endless sunlit deck under the cruising jet            */
/* ------------------------------------------------------------------ */

const seaVert = /* glsl */ `
  varying vec3 vW;
  void main() {
    vec4 w = modelMatrix * vec4(position, 1.0);
    vW = w.xyz;
    gl_Position = projectionMatrix * viewMatrix * w;
  }
`;
const seaFrag = /* glsl */ `
  uniform vec3 uSun;
  uniform vec3 uLit;
  uniform vec3 uShade;
  uniform vec3 uHaze;
  uniform float uTime;
  uniform float uBelow;
  uniform float uOpacity;
  varying vec3 vW;
  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
  }
  float fbm(vec2 p) { float s = 0.0, a = 0.5; for (int i = 0; i < 6; i++) { s += a * noise(p); p = p * 2.03 + 11.7; a *= 0.5; } return s; }
  void main() {
    vec2 p = vW.xz / 1400.0 + vec2(uTime * 0.004, 0.0);
    float d = fbm(p);
    float d2 = fbm(p + vec2(0.9, 0.4) * (0.02));   // offset towards the sun -> fake self-shadow
    float cov = smoothstep(0.36, 0.62, d);
    float shade = clamp((d - d2) * 9.0 + 0.55, 0.0, 1.0);
    vec3 col = mix(uShade, uLit, shade * (1.0 - uBelow) + uBelow * 0.3);
    col += uLit * pow(1.0 - cov, 2.0) * 0.15 * (1.0 - uBelow);
    float dist = length(vW.xz - cameraPosition.xz);
    float haze = smoothstep(2500.0, 26000.0, dist);
    col = mix(col, uHaze, haze);
    // gaps: the ground far below, lost in haze
    vec3 gap = mix(uShade * 0.55, uHaze, 0.55);
    col = mix(gap, col, mix(cov, 1.0, haze));
    float a = mix(mix(0.25, 0.85, 1.0 - uBelow), 1.0, max(cov, haze * 0.9)) * uOpacity;
    if (uBelow > 0.5) a = mix(cov, 1.0, haze * 0.9) * uOpacity;
    gl_FragColor = vec4(col, a);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

function CloudSea({ S }: { S: JourneyState }) {
  const mat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: seaVert,
        fragmentShader: seaFrag,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        uniforms: {
          uSun: { value: new THREE.Vector3() },
          uLit: { value: new THREE.Color() },
          uShade: { value: new THREE.Color() },
          uHaze: { value: new THREE.Color() },
          uTime: { value: 0 },
          uBelow: { value: 0 },
          uOpacity: { value: 1 },
        },
      }),
    [],
  );
  const ref = useRef<THREE.Mesh>(null);
  const camera = useThree((s) => s.camera);
  useFrame(() => {
    const m = ref.current;
    if (!m) return;
    m.position.set(camera.position.x, CLOUD_TOP - 25, camera.position.z);
    const above = smooth(camera.position.y, CLOUD_TOP - 25, CLOUD_TOP + 40);
    const u = mat.uniforms;
    u.uTime.value = S.t;
    u.uBelow.value = 1 - above;
    u.uSun.value.copy(S.sunDir);
    u.uLit.value.set('#9d8086').lerp(TMP_C.set('#fff0dc'), above);
    u.uShade.value.set('#5d4c58').lerp(TMP_C.set('#c99c86'), above);
    u.uHaze.value.set('#8a7280').lerp(TMP_C.set('#f2cfa8'), above);
    // seen from the runway it is a high broken ceiling, not a lid
    u.uOpacity.value = THREE.MathUtils.lerp(0.55, 1, above);
  });
  return (
    <mesh ref={ref} rotation={[-Math.PI / 2, 0, 0]} material={mat} renderOrder={-1} frustumCulled={false}>
      <planeGeometry args={[60000, 60000, 1, 1]} />
    </mesh>
  );
}

function CloudDeck({ S }: { S: JourneyState }) {
  const url = useMemo(cloudSpriteDataUrl, []);
  const list = useMemo(() => {
    const r = rng(42);
    const n = S.quality === 'high' ? 70 : 26;
    const out: { pos: [number, number, number]; seed: number; scale: number }[] = [];
    const tmp = new THREE.Vector3();
    for (let i = 0; i < n; i++) {
      const p = 0.3 + r() * 0.25;
      airPos(p, tmp);
      const side = (r() - 0.5) * 2;
      out.push({
        pos: [tmp.x + side * 1100, (CLOUD_BASE + CLOUD_TOP) / 2 + (r() - 0.5) * 50, tmp.z + (r() - 0.5) * 600],
        seed: i + 1,
        scale: 0.8 + r() * 0.7,
      });
    }
    // dense puffs right on the climb path so the jet really goes through them
    for (let i = 0; i < (S.quality === 'high' ? 10 : 5); i++) {
      airPos(0.318 + i * 0.006, tmp);
      out.push({ pos: [tmp.x + (r() - 0.5) * 80, tmp.y - 15 + (r() - 0.5) * 30, tmp.z], seed: 100 + i, scale: 0.7 });
    }
    return out;
  }, [S.quality]);
  const segs = S.quality === 'high' ? 18 : 10;
  const ref = useRef<THREE.Group>(null);
  const mats = useRef<THREE.MeshBasicMaterial[]>([]);
  const camera = useThree((st) => st.camera);
  useFrame(() => {
    if (!ref.current) return;
    // the sprite clouds only matter close to the deck (climbing through it)
    ref.current.visible = camera.position.y > 120;
    if (!mats.current.length)
      ref.current.traverse((o) => {
        const m = (o as THREE.Mesh).material as THREE.MeshBasicMaterial | undefined;
        if (m && (m as THREE.MeshBasicMaterial).isMeshBasicMaterial) mats.current.push(m);
      });
    // dusk pink-grey from below, golden white once the sun is back above the deck
    const above = smooth(S.planePos.y, CLOUD_BASE, CLOUD_TOP + 100);
    for (const m of mats.current) m.color.set('#b98f92').lerp(TMP_C.set('#ffe2c2'), above);
  });
  return (
    <Clouds ref={ref} texture={url} limit={list.length * segs + 10} material={THREE.MeshBasicMaterial}>
      {list.map((c) => (
        <Cloud key={c.seed} seed={c.seed} position={c.pos} segments={segs} bounds={[160 * c.scale, 22, 160 * c.scale]} volume={120 * c.scale} smallestVolume={0.4} growth={4} speed={S.reduced ? 0 : 0.08} fade={30} color="#ffffff" opacity={0.95} concentrate="inside" />
      ))}
    </Clouds>
  );
}

/* ------------------------------------------------------------------ */
/* Air set: dusk airport, the climb and cruise above the clouds        */
/* ------------------------------------------------------------------ */

export default function AirSet({ S, logo }: { S: JourneyState; logo: LogoTextures }) {
  const root = useRef<THREE.Group>(null);
  // three-stdlib Sky mesh
  const sky = useRef<THREE.Mesh>(null);
  const sun = useMemo(() => new THREE.Vector3(), []);
  useFrame(() => {
    if (!root.current) return;
    root.current.visible = S.set === 'air';
    if (!root.current.visible) return;
    // sun: just set on the ground (dusk), back above the horizon once above the deck
    const above = smooth(S.planePos.y, CLOUD_BASE, CLOUD_TOP + 120);
    const elev = THREE.MathUtils.lerp(0.5, 3.2, above) - smooth(S.p, 0.47, 0.55) * 2.5;
    const el = (elev * Math.PI) / 180;
    const az = 0.35 + smooth(S.p, 0.4, 0.55) * 0.5; // the left turn swings the sun across
    sun.set(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el));
    const m = sky.current?.material as THREE.ShaderMaterial | undefined;
    if (m?.uniforms) {
      m.uniforms.sunPosition.value.copy(sun);
      m.uniforms.turbidity.value = THREE.MathUtils.lerp(9, 4.5, above);
      m.uniforms.rayleigh.value = THREE.MathUtils.lerp(3.2, 1.6, above);
      m.uniforms.mieCoefficient.value = THREE.MathUtils.lerp(0.02, 0.006, above);
      m.uniforms.mieDirectionalG.value = THREE.MathUtils.lerp(0.95, 0.85, above);
    }
    S.sunDir.copy(sun);
  });
  return (
    <group ref={root}>
      <Sky ref={sky as never} distance={450000} sunPosition={[0, 0.01, -1]} turbidity={9} rayleigh={3} mieCoefficient={0.02} mieDirectionalG={0.95} />
      <Airport S={S} logo={logo} />
      <CloudSea S={S} />
      <Suspense fallback={null}>
        <CloudDeck S={S} />
      </Suspense>
    </group>
  );
}
