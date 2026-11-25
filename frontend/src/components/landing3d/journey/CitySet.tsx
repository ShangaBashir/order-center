import { Suspense, useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { Cloud, Clouds } from '@react-three/drei';
import * as THREE from 'three';
import { GEAR_H, TOUCH_P, TOUCH_Z, range, smooth, type JourneyState } from './timeline';
import { cloudSpriteDataUrl, glowTexture, smokeTexture, windowsTexture } from './textures';
import { fbm2, makeLightPoints, noise2, rng, updateLightPoints, type LightPoint } from './points';
import { Runway } from './AirSet';

/**
 * Stage 4: night descent into Sulaymaniyah - a valley of warm city lights ringed by
 * mountains, an approach light "rabbit", touchdown with a bounce and tyre smoke.
 */

const CX = 1150;
const CZ = -1500;
const RX = 2500;
const RZ = 2900;

export const MOON = new THREE.Vector3(0.35, 0.42, -1).normalize();

function valleyD(x: number, z: number) {
  return Math.hypot((x - CX) / RX, (z - CZ) / RZ);
}

export function terrainHeight(x: number, z: number) {
  const d = valleyD(x, z);
  let m = THREE.MathUtils.smoothstep(d, 0.92, 1.55);
  // keep the approach corridor open (the glide path comes in from +Z)
  if (z > 400) m *= THREE.MathUtils.lerp(1, THREE.MathUtils.smoothstep(Math.abs(x), 500, 1500), THREE.MathUtils.smoothstep(z, 400, 1400));
  const n = fbm2(x / 1500 + 7, z / 1500 + 3);
  const ridge = 1 - Math.abs(noise2(x / 900, z / 900) * 2 - 1);
  const big = THREE.MathUtils.smoothstep(d, 1.6, 3.2);
  return m * (380 + 900 * n + 380 * ridge) + big * 900 * n + (d < 1 ? (fbm2(x / 400, z / 400) - 0.5) * 6 * d : 0);
}

const skyVert = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = normalize(position);
    vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    gl_Position = p.xyww;
  }
`;
const skyFrag = /* glsl */ `
  uniform vec3 uMoon;
  varying vec3 vDir;
  float hash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
  void main() {
    vec3 d = normalize(vDir);
    float h = clamp(d.y, -0.1, 1.0);
    vec3 col = mix(vec3(0.10, 0.13, 0.24), vec3(0.012, 0.02, 0.05), pow(max(h, 0.0), 0.45));
    // city glow on the horizon
    col += vec3(0.35, 0.18, 0.06) * exp(-max(h, 0.0) * 18.0) * 0.35;
    float m = max(dot(d, normalize(uMoon)), 0.0);
    col += vec3(0.55, 0.62, 0.8) * pow(m, 60.0) * 0.5 + vec3(0.9, 0.95, 1.0) * smoothstep(0.99955, 0.9997, m) * 2.0;
    vec3 g = floor(d * 420.0);
    float s = hash(g);
    col += vec3(0.85, 0.9, 1.0) * step(0.9975, s) * smoothstep(0.02, 0.25, h) * 0.9;
    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

function cityLightList(quality: 'high' | 'low'): LightPoint[] {
  const r = rng(29);
  const L: LightPoint[] = [];
  const ang = 0.32;
  const ca = Math.cos(ang),
    sa = Math.sin(ang);
  const keep = quality === 'high' ? 1 : 0.4;
  const street = 95;
  const step = 24;
  const warm = ['#ffae4a', '#ffb85c', '#ffc777', '#ffe2b0', '#fff1d8'];
  for (let a = -3600; a <= 3600; a += street) {
    const avenue = Math.round(a / street) % 5 === 0;
    for (let b = -3600; b <= 3600; b += step) {
      for (const swap of [false, true]) {
        const u = swap ? b : a;
        const v = swap ? a : b;
        const x = CX + u * ca - v * sa + (r() - 0.5) * 6;
        const z = CZ + u * sa + v * ca + (r() - 0.5) * 6;
        const d = valleyD(x, z);
        if (d > 1.02) continue;
        if (x > -380 && x < 320 && z < 1100 && z > -3300) continue; // airport
        const dens = 1.1 - Math.pow(d, 1.6) + (noise2(x / 500, z / 500) - 0.5) * 0.6;
        if (r() > dens * keep) continue;
        L.push({ x, y: 1.5, z, color: avenue ? '#ffa13a' : warm[Math.floor(r() * warm.length)], size: avenue ? 9 : 5 + r() * 4 });
      }
    }
  }
  // villages and roads up the slopes
  for (let i = 0; i < 900 * keep; i++) {
    const t = r() * Math.PI * 2;
    const rr = 1.0 + r() * 0.4;
    const x = CX + Math.cos(t) * RX * rr,
      z = CZ + Math.sin(t) * RZ * rr;
    if (z > 300 && Math.abs(x) < 1500) continue;
    L.push({ x, y: terrainHeight(x, z) + 2, z, color: '#ffb35a', size: 7 });
  }
  return L;
}

function NightSky() {
  const mat = useMemo(
    () => new THREE.ShaderMaterial({ vertexShader: skyVert, fragmentShader: skyFrag, uniforms: { uMoon: { value: MOON.clone() } }, side: THREE.BackSide, depthWrite: false, fog: false }),
    [],
  );
  return (
    <mesh material={mat} renderOrder={-10} frustumCulled={false}>
      <sphereGeometry args={[30000, 32, 16]} />
    </mesh>
  );
}

function Terrain({ quality }: { quality: 'high' | 'low' }) {
  const geo = useMemo(() => {
    const seg = quality === 'high' ? 220 : 120;
    const g = new THREE.PlaneGeometry(24000, 24000, seg, seg);
    g.rotateX(-Math.PI / 2);
    g.translate(CX, 0, CZ);
    const p = g.getAttribute('position');
    const col = new Float32Array(p.count * 3);
    const lo = new THREE.Color('#151917'),
      hi = new THREE.Color('#2a3140'),
      snow = new THREE.Color('#7d889e');
    const c = new THREE.Color();
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i),
        z = p.getZ(i);
      const h = terrainHeight(x, z);
      p.setY(i, h - 0.4);
      c.copy(lo).lerp(hi, THREE.MathUtils.smoothstep(h, 50, 700)).lerp(snow, THREE.MathUtils.smoothstep(h, 1150, 1500) * 0.8);
      col.set([c.r, c.g, c.b], i * 3);
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.computeVertexNormals();
    return g;
  }, [quality]);
  useEffect(() => () => geo.dispose(), [geo]);
  return (
    <mesh geometry={geo}>
      <meshStandardMaterial vertexColors roughness={0.95} flatShading />
    </mesh>
  );
}

function NightClouds({ S }: { S: JourneyState }) {
  const url = useMemo(cloudSpriteDataUrl, []);
  const list = useMemo(() => {
    const r = rng(77);
    const n = S.quality === 'high' ? 30 : 12;
    const out: { pos: [number, number, number]; seed: number }[] = [];
    for (let i = 0; i < n; i++) {
      const z = 4800 + r() * 3600;
      out.push({ pos: [(r() - 0.5) * 2200 - 200, 330 + (r() - 0.5) * 40, z], seed: 300 + i });
    }
    for (let i = 0; i < 6; i++) out.push({ pos: [-260 + i * 25, 345, 6900 - i * 160], seed: 400 + i });
    return out;
  }, [S.quality]);
  const segs = S.quality === 'high' ? 16 : 9;
  return (
    <Clouds texture={url} limit={list.length * segs + 10} material={THREE.MeshLambertMaterial}>
      {list.map((c) => (
        <Cloud key={c.seed} seed={c.seed} position={c.pos} segments={segs} bounds={[180, 20, 180]} volume={130} growth={4} speed={S.reduced ? 0 : 0.06} fade={20} color="#9aa2bd" opacity={0.85} concentrate="inside" />
      ))}
    </Clouds>
  );
}

function TyreSmoke({ S }: { S: JourneyState }) {
  const tex = useMemo(smokeTexture, []);
  const puffs = useMemo(() => {
    const r = rng(3);
    return Array.from({ length: 16 }).map((_, i) => ({ x: (i % 2 ? 1 : -1) * (3.2 + r()), z: TOUCH_Z + 4 - Math.floor(i / 2) * 6, d: (Math.floor(i / 2) / 8) * 0.004, s: 0.7 + r() * 0.6, mat: new THREE.SpriteMaterial({ map: tex, color: '#c9ccd6', transparent: true, depthWrite: false, opacity: 0 }) }));
  }, [tex]);
  const refs = useRef<THREE.Sprite[]>([]);
  useFrame(() => {
    puffs.forEach((pf, i) => {
      const s = refs.current[i];
      if (!s) return;
      const age = range(S.p, TOUCH_P - 0.001 + pf.d, TOUCH_P + 0.03 + pf.d);
      s.visible = age > 0 && age < 1;
      s.position.set(pf.x + age * pf.x * 0.8, 0.8 + age * 3.5, pf.z - age * 4);
      s.scale.setScalar((1.5 + age * 9) * pf.s);
      pf.mat.opacity = Math.sin(Math.min(1, age * 5) * Math.PI * 0.5) * (1 - age) * 0.9;
    });
  });
  return (
    <group>
      {puffs.map((pf, i) => (
        <sprite key={i} ref={(s) => s && (refs.current[i] = s)} material={pf.mat} />
      ))}
    </group>
  );
}

export default function CitySet({ S }: { S: JourneyState }) {
  const root = useRef<THREE.Group>(null);
  const lights = useMemo(() => makeLightPoints(cityLightList(S.quality)), [S.quality]);
  useEffect(() => () => lights.geometry.dispose(), [lights]);
  const size = useThree((s) => s.size);
  const dpr = useThree((s) => s.viewport.dpr);
  const termTex = useMemo(() => {
    const t = windowsTexture(0.7, 33);
    t.wrapS = THREE.RepeatWrapping;
    t.repeat.set(5, 1);
    return t;
  }, []);
  const cityGlow = useMemo(() => glowTexture('rgba(255,150,60,0.55)', 'rgba(255,120,40,0.18)'), []);
  useFrame(() => {
    if (!root.current) return;
    root.current.visible = S.set === 'city';
    if (!root.current.visible) return;
    S.sunDir.copy(MOON);
    // city lights twinkle in through the haze as we break out of the clouds
    updateLightPoints(lights, size.height * dpr, S.t, 0.35 + 0.65 * smooth(S.p, 0.765, 0.8));
  });
  return (
    <group ref={root} visible={false}>
      <NightSky />
      <Terrain quality={S.quality} />
      <primitive object={lights} />
      <Runway approach S={S} />
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.01, -1400]}>
        <planeGeometry args={[700, 4400]} />
        <meshStandardMaterial color="#14161a" roughness={1} />
      </mesh>
      {/* warm light pollution over the valley */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[CX, 3, CZ]}>
        <planeGeometry args={[RX * 2.4, RZ * 2.4]} />
        <meshBasicMaterial map={cityGlow} transparent opacity={0.55} blending={THREE.AdditiveBlending} depthWrite={false} toneMapped={false} />
      </mesh>
      {/* terminal at the side of the runway */}
      <mesh position={[190, 8, -1200]}>
        <boxGeometry args={[40, 16, 220]} />
        <meshStandardMaterial color="#1c1f26" emissive="#ffffff" emissiveMap={termTex} emissiveIntensity={0.9} />
      </mesh>
      <TyreSmoke S={S} />
      <Suspense fallback={null}>
        <NightClouds S={S} />
      </Suspense>
      <group position={[0, GEAR_H, 0]} />
    </group>
  );
}
